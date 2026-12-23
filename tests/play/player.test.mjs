import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { gameFrame, openGame, startSite } from './helpers.mjs';

// Records every key it gets and cancels nothing, so a page that can scroll would scroll.
const keys = `<!doctype html><title>Keys</title><body style="margin:0;background:#123a56"><script>
window.keys = []; window.clicks = 0;
addEventListener('keydown', (e) => keys.push(e.key));
addEventListener('click', () => clicks++);
</script>`;
// Cancels every press, as many canvas games do.
const canceller = `<!doctype html><body><script>
window.keys = []; window.presses = 0;
for (const type of ['pointerdown', 'mousedown', 'touchstart']) addEventListener(type, (e) => { e.preventDefault(); presses++; }, { passive: false, capture: true });
addEventListener('keydown', (e) => keys.push(e.key));
</script>`;
const wanderer = `<!doctype html><title>Wanderer</title><a id="hash" href="#rules">rules</a> <a id="page" href="?level=2">level</a>
<div style="height:3000px"></div><p id="rules">rules</p><script>
window.hashes = 0; addEventListener('hashchange', () => hashes++);
</script>`;
const typing = `<!doctype html><input id="name" autofocus>`;

let site;
let context;
let page;
before(async () => {
  site = await startSite({ one: keys, two: canceller, wanderer, typing });
});
after(() => site?.close());
beforeEach(async () => {
  context = await site.visitor();
  page = await context.newPage();
});
afterEach(() => context.close());

test('fills the window, with the game\'s name as the tab title and nothing else added', async () => {
  await openGame(page, site, 'one');
  assert.equal(await page.title(), 'Game one');
  const frame = page.locator('iframe.game');
  assert.deepEqual(await frame.boundingBox(), { x: 0, y: 0, width: 1000, height: 700 });
  assert.equal(await frame.getAttribute('title'), 'Game one');
  for (const feature of ['autoplay', 'gamepad']) {
    assert.match(await frame.getAttribute('allow'), new RegExp(feature));
  }
  assert.equal(await frame.evaluate((el) => el.allowFullscreen), true);
  assert.equal(await frame.getAttribute('sandbox'), null); // a sandbox would block pointer lock
  // No instructions or tutorial: the back button is the only text the site shows.
  assert.equal((await page.locator('body').innerText()).trim(), 'Back to library');
});

test('arrow keys and space reach the game without a click, and the page stays put', async () => {
  await page.goto(site.url);
  await page.click('#one');
  const game = await gameFrame(page, 'one');
  const pressed = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageDown', 'End'];
  for (const key of pressed) await page.keyboard.press(key);
  assert.deepEqual(await game.evaluate(() => window.keys), pressed.map((key) => (key === 'Space' ? ' ' : key)));
  await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(() => [scrollX, scrollY, document.body.scrollTop]), [0, 0, 0]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
});

test('clicking back into the game returns the keyboard to it, even if the game cancels presses', async () => {
  const game = await openGame(page, site, 'two');
  await page.focus('#back');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'back');
  await page.mouse.click(500, 400);
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await game.evaluate(() => [window.presses, window.keys]), [1, ['ArrowUp']]);
});

test('a game\'s own text box keeps the keyboard', async () => {
  const game = await openGame(page, site, 'typing');
  await page.keyboard.type('Sam');
  assert.equal(await game.inputValue('#name'), 'Sam');
});

test('one press of the browser\'s Back returns to the library', async () => {
  await page.goto(site.url);
  const before = await page.evaluate(() => history.length);
  await page.click('#one');
  await gameFrame(page, 'one');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => history.length), before + 1);
  await page.goBack();
  assert.equal(await page.title(), 'Library');
});

test('a game that moves around inside its frame adds no history', async () => {
  await site.setGame('one', wanderer);
  await site.build();
  try {
    await page.goto(site.url);
    await page.click('#one');
    const game = await gameFrame(page, 'one');
    const length = await page.evaluate(() => history.length);
    await game.click('#hash');
    await game.waitForFunction(() => window.hashes === 1 && location.hash === '#rules' && scrollY > 0);
    assert.equal(
      await game.evaluate(() => {
        location.hash = 'two';
        const now = location.hash;
        history.pushState({ level: 1 }, '', '#three');
        return `${now} ${location.hash} ${history.state.level}`;
      }),
      '#two #three 1',
    );
    await game.click('#page');
    await game.waitForURL('**/index.html?level=2');
    await game.waitForLoadState('load');
    await game.click('#hash');
    await game.waitForFunction(() => window.hashes === 1);
    assert.equal(await page.evaluate(() => history.length), length);
    await page.goBack();
    assert.equal(await page.title(), 'Library');
  } finally {
    await site.setGame('one', keys);
    await site.build();
  }
});

test('the back button steps back to the library, keeping its place', async () => {
  await page.goto(`${site.url}?from=here`);
  const length = await page.evaluate(() => history.length);
  await page.click('#one');
  await gameFrame(page, 'one');
  await page.click('#back');
  await page.waitForURL(`${site.url}?from=here`);
  assert.equal(await page.evaluate(() => history.length), length + 1);
});

test('the back button goes to the library when the player was opened directly', async () => {
  await openGame(page, site, 'one');
  await page.click('#back');
  await page.waitForURL(`${site.url}index.html`);
  assert.equal(await page.title(), 'Library');
});

test('anything not in the catalog is "not found", and is never loaded or shown', async () => {
  // A real folder the catalog does not list.
  await writeFile(path.join(site.out, 'games', 'secret.html'), 'secret');
  const requests = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  const bad = ['', '?game=', '?game=nope', '?game=../secret', '?game=one/../one', '?game=ONE', '?game=__proto__',
    `?game=${encodeURIComponent('<img src=x onerror=alert(1)>')}`, '?game=https://example.com/', '?game=javascript:alert(1)'];
  for (const query of bad) {
    await page.goto(`${site.url}play.html${query}`);
    await page.getByRole('heading', { name: 'Game not found' }).waitFor();
    assert.equal(await page.locator('iframe, img').count(), 0, query);
    assert.equal(await page.getByRole('button', { name: 'Try again' }).count(), 0);
  }
  assert.equal(requests.some((url) => url.includes('/games/')), false);
  assert.equal(await page.title(), 'Game not found | Free Play');
  await page.getByRole('link', { name: 'Back to library' }).click();
  await page.waitForURL(`${site.url}index.html`);
});

test('a catalog that will not load is a different problem, with a way to try again', async () => {
  let answer = (route) => route.abort();
  await page.route('**/catalog.json', (route) => answer(route));
  await page.goto(`${site.url}play.html?game=one`);
  const heading = page.getByRole('heading', { name: 'The game did not load' });
  await heading.waitFor();
  for (const response of [{ status: 500 }, { body: 'not json' }, { body: '{}' }]) {
    answer = (route) => route.fulfill(response);
    await page.reload();
    await heading.waitFor();
  }
  assert.equal(await page.getByRole('heading', { name: 'Game not found' }).count(), 0);
  answer = (route) => route.continue();
  await page.getByRole('button', { name: 'Try again' }).click();
  await gameFrame(page, 'one');
});

test('a game added since the catalog was last cached still opens', async () => {
  let games = [];
  let requests = 0;
  // Like GitHub Pages, this lets the browser keep every file for ten minutes.
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    let body;
    if (pathname === '/catalog.json') {
      requests++;
      body = JSON.stringify({ games });
    } else body = await readFile(path.join(site.out, pathname)).catch(() => '');
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(pathname)] ?? 'application/json';
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'max-age=600' }).end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = `http://localhost:${server.address().port}/play.html?game=one`;
    await page.goto(address);
    await page.getByRole('heading', { name: 'Game not found' }).waitFor();
    games = [{ slug: 'one', title: 'Game one', color: '#123a56' }];
    await page.goto('about:blank');
    await page.goto(address);
    await gameFrame(page, 'one');
    assert.equal(requests, 2);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
