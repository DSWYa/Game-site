import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { addStorageScript, build } from '../../scripts/build.mjs';
import { serve } from '../../scripts/serve.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const temporary = [];
after(() => Promise.all(temporary.map((dir) => rm(dir, { recursive: true, force: true }))));

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'free-play-'));
  temporary.push(dir);
  return dir;
}

/** Make a project from `{ 'path/in/project': contents }`. */
async function project(files) {
  const root = await tempDir();
  for (const [name, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), contents);
  }
  return root;
}

const game = (slug, details = {}, page = '<!doctype html><title>Game</title>') => ({
  [`games/${slug}/index.html`]: page,
  [`games/${slug}/cover.svg`]: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  [`games/${slug}/game.json`]: JSON.stringify({ title: slug, added: '2026-01-01', ...details }),
});

async function listFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

const TAG = '<script src="../../storage-shim.js" data-game="g"></script>';
const inject = (html) => addStorageScript(Buffer.from(html), 'g').toString();

test('works without site/ or games/', async () => {
  const root = await tempDir();
  await build({ root });
  assert.deepEqual(await listFiles(path.join(root, 'dist')), ['catalog.json']);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'dist/catalog.json'), 'utf8')), { games: [] });

  await mkdir(path.join(root, 'site'));
  await mkdir(path.join(root, 'games'));
  await build({ root });
  assert.deepEqual(await listFiles(path.join(root, 'dist')), ['catalog.json']);
});

test('dist/ holds the site and two files per game, and nothing stale', async () => {
  const root = await project({
    'site/index.html': 'home',
    'site/img/a.txt': 'nested',
    'dist/old.txt': 'stale',
    ...game('one'),
  });
  await build({ root });
  assert.deepEqual(await listFiles(path.join(root, 'dist')), [
    'catalog.json',
    'games/one/cover.svg',
    'games/one/index.html',
    'img/a.txt',
    'index.html',
  ]);
});

test('catalog.json keeps every detail, adds the slug and follows the contract order', async () => {
  const details = {
    title: 'Zed',
    line: 'A line.',
    genre: 'Arcade',
    players: { min: 1, max: 2 },
    color: '#111111',
    added: '2025-01-01',
    featured: 1,
    updated: '2026-01-01',
    patchNote: 'Better.',
  };
  const root = await project({
    ...game('a-old', { title: 'Old', added: '2025-12-31' }),
    ...game('b-same-day', { title: 'beta', added: '2026-02-01' }),
    ...game('c-same-day', { title: 'Alpha', added: '2026-02-01' }),
    ...game('d-tenth', { title: 'Tenth', added: '2026-03-01', featured: 10 }),
    ...game('e-second', { title: 'Second', added: '2024-01-01', featured: 2 }),
    ...game('f-first', details),
  });
  await build({ root });
  const { games } = JSON.parse(await readFile(path.join(root, 'dist/catalog.json'), 'utf8'));
  assert.deepEqual(games.map((entry) => entry.slug), [
    'f-first',
    'e-second',
    'd-tenth',
    'c-same-day',
    'b-same-day',
    'a-old',
  ]);
  assert.deepEqual(games[0], { ...details, slug: 'f-first' });
});

test('the storage script goes after the page opening and changes nothing else', () => {
  const cases = [
    ['<!doctype html><html lang="en"><head>', '<script>1</script></head></html>'],
    ['<!DOCTYPE html>\n<HTML>\n<HEAD data-a="x>y">', '\n<script>1</script>'],
    ['<!doctype html>', '\n<title>No head</title><script>1</script>'],
    ['<!doctype html><html>', '<body><script>1</script>'],
    ['<!-- <head><script>no</script> --><!doctype html>', '<script>1</script>'],
    ['<!doctype html><!--><html>', '<script>1</script>-->'],
    ['<html lang=en">', '<script src="a.js"></script>'],
    ['<!doctype html>', '<header>Not a head</header><script>1</script>'],
    ['\uFEFF<!doctype html>', '<script>1</script>'],
    ['', 'Just text <script>1</script>'],
    ['', ''],
  ];
  for (const [before, rest] of cases) assert.equal(inject(before + rest), before + TAG + rest);

  const bytes = Buffer.from([0x3c, 0x70, 0x3e, 0xa0, 0xff, 0x80]); // not valid UTF-8
  assert.deepEqual(addStorageScript(bytes, 'g'), Buffer.concat([Buffer.from(TAG), bytes]));
});

test('in a browser, the storage script runs before every script the game has', async () => {
  const script = '<script>(window.ran ??= []).push("game")</script>';
  const pages = {
    'with-head': `<!doctype html><html><head>${script}</head><body>${script}</body></html>`,
    'no-head': `<!doctype html><title>x</title>${script}`,
    'script-before-head': `<!doctype html><html>${script}<head></head></html>`,
    'body-only': `<!doctype html><body>${script}`,
    'bare-script': script,
    'comment-decoy': `<!doctype html><!-- <head> --><html lang="en"><head>${script}</head></html>`,
    'text-first': `Hello ${script}`,
  };
  const root = await project({
    'site/storage-shim.js': '(window.ran ??= []).push("shim:" + document.currentScript.dataset.game);',
    ...Object.assign({}, ...Object.entries(pages).map(([slug, page]) => game(slug, {}, page))),
  });
  await build({ root });
  const server = await serve({ dir: path.join(root, 'dist'), port: 0 });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const [slug, source] of Object.entries(pages)) {
      await page.goto(`${server.url}games/${slug}/`);
      const { ran, mode } = await page.evaluate(() => ({ ran: window.ran, mode: document.compatMode }));
      assert.equal(ran[0], `shim:${slug}`, slug);
      assert.ok(ran.length > 1 && ran.slice(1).every((name) => name === 'game'), slug);
      assert.equal(mode, source.startsWith('<!doctype') ? 'CSS1Compat' : 'BackCompat', slug);
    }
  } finally {
    await browser.close();
    await server.close();
  }
});

test("building the repo's own games leaves every source byte alone", { skip: !existsSync(path.join(REPO, 'games')) }, async () => {
  const root = await tempDir();
  await mkdir(path.join(root, 'games'));
  await cp(path.join(REPO, 'games'), path.join(root, 'games'), { recursive: true });
  const { games } = await build({ root });

  const files = await listFiles(path.join(REPO, 'games'));
  assert.deepEqual(await listFiles(path.join(root, 'games')), files);
  for (const file of files) {
    const original = await readFile(path.join(REPO, 'games', file));
    assert.deepEqual(await readFile(path.join(root, 'games', file)), original, file);
  }
  for (const { slug } of games) {
    const source = await readFile(path.join(REPO, 'games', slug, 'index.html'), 'latin1');
    const built = await readFile(path.join(root, 'dist/games', slug, 'index.html'), 'latin1');
    const tag = `<script src="../../storage-shim.js" data-game="${slug}"></script>`;
    assert.equal(built.replace(tag, ''), source, slug);
  }
});

test('a bad game stops the build with a plain message and keeps the last build', async () => {
  const cases = [
    [{ ...game('Bad_Name') }, /games\/Bad_Name: .*slug/],
    [{ 'games/empty/index.html': 'x' }, /games\/empty: cover\.svg is missing/],
    [{ ...game('broken'), 'games/broken/game.json': '{' }, /games\/broken: game\.json is not valid JSON/],
    [game('no-title', { title: undefined }), /games\/no-title: .*title/],
    [game('bad-date', { added: 'today' }), /games\/bad-date: .*YYYY-MM-DD/],
    [game('bad-rank', { featured: 'yes' }), /games\/bad-rank: "featured"/],
    [game('wide', {}, Buffer.from('\uFEFF<p>', 'utf16le')), /games\/wide: .*UTF-8/],
  ];
  for (const [files, message] of cases) {
    const root = await project({ 'dist/last.txt': 'last build', ...files });
    await assert.rejects(build({ root }), { message });
    assert.deepEqual(await listFiles(path.join(root, 'dist')), ['last.txt']);
  }
});

test('the build command exits non-zero without a stack trace', async () => {
  const root = await project(game('bad', { added: 'today' }));
  await cp(path.join(REPO, 'scripts/build.mjs'), path.join(root, 'scripts/build.mjs'));
  const result = await new Promise((resolve) => {
    execFile(process.execPath, [path.join(root, 'scripts/build.mjs')], (error, stdout, stderr) =>
      resolve({ code: error?.code, stderr }),
    );
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^Build failed\. games\/bad: .*\n$/);
});
