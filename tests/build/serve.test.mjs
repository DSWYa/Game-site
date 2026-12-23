import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { serve } from '../../scripts/serve.mjs';

let root;
let server;
before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'free-play-'));
  const dist = path.join(root, 'dist');
  await mkdir(path.join(dist, 'games/one'), { recursive: true });
  await writeFile(path.join(root, 'secret.txt'), 'secret');
  await writeFile(path.join(dist, 'index.html'), 'home');
  await writeFile(path.join(dist, 'play.html'), 'player');
  await writeFile(path.join(dist, 'storage-shim.js'), '');
  await writeFile(path.join(dist, 'games/one/index.html'), 'game');
  await writeFile(path.join(dist, 'games/one/cover.svg'), '<svg/>');
  server = await serve({ dir: dist, port: 0 });
});
after(async () => {
  await server.close();
  await rm(root, { recursive: true, force: true });
});

// node:http sends the path as written; fetch would tidy up "..".
const get = (address) =>
  new Promise((resolve, reject) => {
    request({ host: 'localhost', port: server.port, path: address }, async (response) => {
      let body = '';
      for await (const chunk of response) body += chunk;
      resolve({ status: response.statusCode, headers: response.headers, body });
    })
      .on('error', reject)
      .end();
  });

test('serves the site under /free-play/', async () => {
  assert.match(server.url, /^http:\/\/localhost:\d+\/free-play\/$/);
  for (const [address, body, type] of [
    ['/free-play/', 'home', 'text/html; charset=utf-8'],
    ['/free-play/play.html?game=one', 'player', 'text/html; charset=utf-8'],
    ['/free-play/play?game=one', 'player', 'text/html; charset=utf-8'],
    ['/free-play/games/one/', 'game', 'text/html; charset=utf-8'],
    ['/free-play/games/one/cover.svg', '<svg/>', 'image/svg+xml'],
    ['/free-play/storage-shim.js', '', 'text/javascript; charset=utf-8'],
  ]) {
    const response = await get(address);
    assert.deepEqual([response.status, response.body, response.headers['content-type']], [200, body, type], address);
  }
});

test('links from the top level fail, as they would on GitHub Pages', async () => {
  for (const address of ['/', '/play.html', '/games/one/', '/free-playing/']) {
    assert.equal((await get(address)).status, 404, address);
  }
});

test('folders without a slash redirect and keep the query', async () => {
  for (const [from, to] of [
    ['/free-play', '/free-play/'],
    ['/free-play/games/one?a=1', '/free-play/games/one/?a=1'],
  ]) {
    const response = await get(from);
    assert.deepEqual([response.status, response.headers.location], [301, to]);
  }
});

test('missing files, bad addresses and files outside dist/ are refused', async () => {
  for (const [address, status] of [
    ['/free-play/nope.html', 404],
    ['/free-play/games/', 404],
    ['/free-play/play.html/', 404],
    ['/free-play/%', 400],
    ['/free-play/%00', 404],
    ['/free-play/../secret.txt', 404],
    ['/free-play/..%2fsecret.txt', 404],
  ]) {
    const response = await get(address);
    assert.equal(response.status, status, address);
    assert.ok(!response.body.includes('secret'), address);
  }
});
