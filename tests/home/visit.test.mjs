// One whole visit, across both pages, with no browser errors on the way.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from '../../scripts/build.mjs';
import { serve } from '../../scripts/serve.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
// Space scores a point; both games save under the same name.
const GAME = `<!doctype html><title>A game</title><body style="background:#123"><p id="score"></p><script>
let score = Number(localStorage.getItem('score')) || 0;
const show = () => { document.querySelector('#score').textContent = score; };
addEventListener('keydown', (e) => { if (e.key === ' ') { localStorage.setItem('score', ++score); show(); } });
show();
</script>`;
const GAMES = {
  cat: ['Cat Lander', 'Arcade', 1],
  sushi: ['Sushi Stack', 'Puzzle', 1],
  golf: ['Pocket Golf', 'Sports', 4],
  plane: ['Paper Planes', 'Arcade', 2],
};

let root;
let site;
let browser;
before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'free-play-visit-'));
  await cp(path.join(REPO, 'site'), path.join(root, 'site'), { recursive: true });
  for (const [slug, [title, genre, max]] of Object.entries(GAMES)) {
    const dir = path.join(root, 'games', slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), GAME);
    await cp(path.join(REPO, 'docs/design/covers', `${slug}.svg`), path.join(dir, 'cover.svg'));
    const featured = Object.keys(GAMES).indexOf(slug) + 1;
    await writeFile(
      path.join(dir, 'game.json'),
      JSON.stringify({ title, line: `${title}.`, genre, players: { min: 1, max }, color: '#27245c', added: '2026-01-01', featured }),
    );
  }
  await build({ root, out: path.join(root, 'dist') });
  site = await serve({ dir: path.join(root, 'dist'), port: 0 });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await site?.close();
  await rm(root, { recursive: true, force: true });
});

async function visit(t, options, { choose, play, leave }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  t.after(() => context.close());
  await context.route((url) => url.hostname !== 'localhost', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()));
  page.on('response', (response) => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));

  const title = (text) => page.waitForFunction((want) => document.getElementById('title')?.textContent === want, text);
  const game = async (slug) => {
    const frame = await (await page.waitForSelector('iframe.game')).contentFrame();
    await frame.waitForURL(`**/games/${slug}/index.html`);
    await frame.waitForSelector('#score');
    return () => frame.textContent('#score');
  };

  // Arrive, preview, search and filter.
  await page.goto(site.url);
  await title('Cat Lander');
  await choose(page, 'Pocket Golf');
  await title('Pocket Golf');
  await page.fill('#search', 'pl'); // "players", "planes"
  await page.selectOption('#players', 'more');
  assert.equal(await page.locator('.tile:visible').count(), 2);
  await choose(page, 'Paper Planes');
  await title('Paper Planes');

  // Play, and save a score.
  await play(page);
  let score = await game('plane');
  assert.equal(await page.title(), 'Paper Planes');
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  assert.equal(await score(), '2');

  // Go back: everything is as it was.
  await leave(page);
  await title('Paper Planes');
  assert.equal(page.url(), site.url);
  assert.equal(await page.inputValue('#search'), 'pl');
  assert.equal(await page.inputValue('#players'), 'more');
  assert.equal(await page.locator('.tile:visible').count(), 2);

  // Another game has its own score, and the first still has its own.
  await choose(page, 'Pocket Golf');
  await title('Pocket Golf');
  await play(page);
  score = await game('golf');
  assert.equal(await score(), '0');
  await page.goBack();
  await choose(page, 'Paper Planes');
  await title('Paper Planes');
  await play(page);
  score = await game('plane');
  assert.equal(await score(), '2');
  assert.deepEqual(problems, []);
}

const tile = (page, name) => page.locator(`.tile[aria-label="Play ${name}"]`);

test('a whole visit by mouse', (t) =>
  visit(t, {}, {
    choose: (page, name) => tile(page, name).hover(),
    play: (page) => page.click('#play'),
    leave: (page) => page.click('#back'),
  }));

test('a whole visit by touch', (t) =>
  visit(t, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, {
    choose: async (page, name) => {
      if ((await tile(page, name).getAttribute('aria-current')) === null) await tile(page, name).tap();
    },
    play: (page) => page.tap('#play'),
    leave: (page) => page.tap('#back'),
  }));

test('a whole visit by keyboard, with reduced motion', (t) =>
  visit(t, { reducedMotion: 'reduce' }, {
    choose: async (page, name) => {
      await page.focus('#play');
      await page.keyboard.press('Home');
      while (!(await page.locator('.tile:focus').getAttribute('aria-label')).endsWith(name)) await page.keyboard.press('ArrowRight');
    },
    play: (page) => page.keyboard.press('Enter'),
    leave: async (page) => {
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
    },
  }));
