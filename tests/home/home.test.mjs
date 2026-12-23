import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from '../../scripts/build.mjs';
import { serve } from '../../scripts/serve.mjs';

// The tests use their own games, so they survive the sample games being removed.
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const COVERS = path.join(REPO, 'docs/design/covers');
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const NOON = '2026-12-23T12:00:00Z';

const game = (title, genre, players, more) => ({
  title,
  line: `The line for ${title}.`,
  genre,
  players: { min: players[0], max: players[1] },
  color: '#27245c',
  added: '2026-01-01',
  ...more,
});
const GAMES = {
  cat: game('Cat Lander', 'Arcade', [1, 1], { featured: 1, color: '#27245c' }),
  golf: game('Pocket Golf', 'Sports', [1, 4], {
    featured: 2, color: '#14606d', updated: '2026-12-19', patchNote: 'Wider greens and a calmer ocean.',
  }),
  sushi: game('Sushi Stack', 'Puzzle', [1, 1], { featured: 3, color: '#a83440', added: '2026-12-18' }),
  bus: game('Night Bus', 'Racing', [1, 1], {
    featured: 4, color: '#123a56', added: '2026-12-12', updated: '2026-12-21', patchNote: 'Better brakes.',
  }),
  plane: game('Paper Planes', 'Arcade', [2, 2], { featured: 5, color: '#8b3560' }),
  kettle: game('Word Kettle', 'Puzzle', [1, 1], { featured: 6, color: '#1f4a99' }),
  goblin: game('Goblin Bank', 'Strategy', [1, 1], {
    featured: 7, color: '#4a2a62', updated: '2026-10-20', patchNote: 'Old news.',
  }),
  dig: game('Deep Dig', 'Arcade', [1, 1], { featured: 8, color: '#6b3423' }),
};

let browser;
let site;
let root;
before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'free-play-home-'));
  await cp(path.join(REPO, 'site'), path.join(root, 'site'), { recursive: true });
  for (const [slug, details] of Object.entries(GAMES)) {
    const dir = path.join(root, 'games', slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>Game</title>');
    await writeFile(path.join(dir, 'game.json'), JSON.stringify(details));
    await cp(path.join(COVERS, `${slug}.svg`), path.join(dir, 'cover.svg'));
  }
  const out = path.join(root, 'dist');
  await build({ root, out });
  site = await serve({ dir: out, port: 0 });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await site?.close();
  await rm(root, { recursive: true, force: true });
});

/** Open the homepage. `games` replaces the catalogue; `now` fixes the clock. */
async function open(t, { games, now = NOON, viewport = DESKTOP, path: address = '', setUp, waitUntil, ...options } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', timezoneId: 'UTC', ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  await page.clock.setFixedTime(new Date(now));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  if (games) await page.route('**/catalog.json', (route) => route.fulfill({ json: { games } }));
  await setUp?.(page);
  await page.goto(site.url + address, { waitUntil });
  return page;
}

const list = (count) =>
  Array.from({ length: count }, (_, i) => ({ ...Object.values(GAMES)[i % 8], slug: `g${i}`, title: `Game ${i}` }));
const tile = (page, title) => page.locator(`.tile[aria-label^="Play ${title}"]`);
const heading = (page) => page.locator('#title').textContent();
const waitForTitle = (page, title) => page.waitForFunction((text) => document.getElementById('title').textContent === text, title);
const visible = (page) =>
  page.locator('.tile:visible').evaluateAll((tiles) => tiles.map((el) => el.getAttribute('aria-label').replace(/^Play |,.*$/g, '')));
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('arrives with the first game selected', async (t) => {
  const page = await open(t);
  await tile(page, 'Cat Lander').waitFor();
  assert.equal(await page.title(), 'Free Play');
  assert.ok(await page.locator('meta[name="description"]').getAttribute('content'));
  assert.match(await page.locator('link[rel="icon"]').getAttribute('href'), /^data:image\/svg\+xml,/);
  assert.equal(await heading(page), 'Cat Lander');
  assert.equal(await page.locator('#line').textContent(), 'The line for Cat Lander.');
  assert.equal(await page.locator('#genre').textContent(), 'Arcade');
  assert.equal(await page.locator('#player-count').textContent(), '1 player');
  assert.equal(await page.locator('.tile[aria-current]').count(), 1);
  assert.equal(await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(39, 36, 92)');
  assert.ok(await page.locator('#art img').evaluate((el) => el.decode().then(() => el.naturalWidth > 0)));
  assert.deepEqual(page.errors, []);
});

test('pointing at or tabbing to a tile previews it', async (t) => {
  const page = await open(t);
  await tile(page, 'Pocket Golf').hover();
  await waitForTitle(page, 'Pocket Golf');
  assert.equal(await page.locator('#player-count').textContent(), '1 to 4 players');
  assert.match(await page.locator('#art img').last().getAttribute('src'), /golf/);
  assert.equal(await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(20, 96, 109)');

  await page.locator('#play').focus();
  for (const title of ['Cat Lander', 'Pocket Golf', 'Sushi Stack']) {
    await page.keyboard.press('Tab');
    assert.equal(await heading(page), title);
  }
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
});

test('a tile, Play and the Enter key all open the player', async (t) => {
  const page = await open(t, {
    setUp: (p) => p.route('**/play.html*', (route) => route.fulfill({ contentType: 'text/html', body: 'player' })),
  });
  const address = (slug) => `${site.url}play.html?game=${slug}`;
  await tile(page, 'Sushi Stack').click();
  await page.waitForURL(address('sushi'));
  await page.goto(site.url);
  await page.locator('#play').click();
  await page.waitForURL(address('cat'));
  await page.goto(site.url);
  await tile(page, 'Night Bus').focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(address('bus'));
});

test('on touch, the first tap previews and Play starts the game', async (t) => {
  const page = await open(t, {
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
    setUp: (p) => p.route('**/play.html*', (route) => route.fulfill({ contentType: 'text/html', body: 'player' })),
  });
  await tile(page, 'Pocket Golf').tap();
  await waitForTitle(page, 'Pocket Golf');
  await page.waitForTimeout(150);
  assert.equal(page.url(), site.url);
  await page.locator('#play').tap();
  await page.waitForURL(`${site.url}play.html?game=golf`);
});

test('search and both filters work together by mouse', async (t) => {
  const page = await open(t);
  assert.deepEqual(await page.locator('.genre').allTextContents(), [
    'All games', 'Arcade', 'Puzzle', 'Racing', 'Sports', 'Strategy',
  ]);
  await page.getByRole('button', { name: 'Arcade' }).click();
  assert.deepEqual(await visible(page), ['Cat Lander', 'Paper Planes', 'Deep Dig']);
  assert.equal(await page.locator('.genre[aria-pressed="true"]').textContent(), 'Arcade');
  await page.locator('#players').selectOption('one');
  assert.deepEqual(await visible(page), ['Cat Lander', 'Deep Dig']);
  await page.locator('#search').fill('  DIG ');
  assert.deepEqual(await visible(page), ['Deep Dig']);
  assert.equal(await heading(page), 'Deep Dig');
  assert.equal(await page.locator('#count').textContent(), '1 game');

  await page.locator('#players').selectOption('more');
  assert.deepEqual(await visible(page), []);
  assert.ok(await page.locator('#preview').isHidden());
  assert.equal(await page.locator('#message-title').textContent(), 'No matches');
  assert.equal(
    await page.locator('#message-text').textContent(),
    'No games in Arcade for 2 or more players match “DIG”. Change your search, or show all games.',
  );
  await page.getByRole('button', { name: 'Show all games' }).click();
  assert.equal((await visible(page)).length, 8);
  assert.equal(await page.locator('#search').inputValue(), '');
  assert.equal(await page.locator('#players').inputValue(), 'any');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'All games');

  await page.locator('#players').selectOption('more');
  assert.deepEqual(await visible(page), ['Pocket Golf', 'Paper Planes']);
});

test('search and both filters work together by keyboard', async (t) => {
  const page = await open(t);
  await tile(page, 'Cat Lander').waitFor();
  const press = async (...keys) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  await press('Tab', 'Tab', 'Enter'); // Arcade
  assert.deepEqual(await visible(page), ['Cat Lander', 'Paper Planes', 'Deep Dig']);
  await press('Tab', 'Tab', 'Tab', 'Tab', 'Tab'); // past the other genres, to Players
  assert.equal(await page.evaluate(() => document.activeElement.id), 'players');
  await page.keyboard.type('2');
  assert.deepEqual(await visible(page), ['Paper Planes']);
  await press('Tab');
  await page.keyboard.type('planes');
  assert.deepEqual(await visible(page), ['Paper Planes']);
  await press('Enter');
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Play Paper Planes/);
});

test('labels show for 14 local days, and New wins over Updated', async (t) => {
  const games = [{ ...GAMES.cat, slug: 'cat', added: '2026-12-01', updated: '2026-12-10', patchNote: 'Softer landings.' }];
  const cases = [
    ['2026-12-01T00:30:00', 'New'],
    ['2026-12-14T23:30:00', 'New'], // updated too, but New wins
    ['2026-12-15T00:30:00', 'Updated'],
    ['2026-12-23T23:30:00', 'Updated'],
    ['2026-12-24T00:30:00', ''],
  ];
  // The day changes at the visitor's midnight, well away from UTC on both sides.
  for (const [timezoneId, offset] of [['America/Phoenix', '-07:00'], ['Pacific/Kiritimati', '+14:00']]) {
    for (const [now, expected] of cases) {
      const page = await open(t, { games, timezoneId, now: now + offset });
      await tile(page, 'Cat Lander').waitFor();
      const where = `${now} in ${timezoneId}`;
      assert.equal(await page.locator('.tile .label').count(), expected ? 1 : 0, where);
      if (expected) assert.equal(await page.locator('.tile .label').textContent(), expected, where);
      assert.equal(await page.locator('#news').isVisible(), Boolean(expected), where);
      assert.equal(await page.locator('#label').textContent(), expected, where);
      assert.equal(await page.locator('#note').textContent(), expected === 'Updated' ? 'Softer landings.' : '', where);
      await page.context().close();
    }
  }
});

test('game details are inserted as text, never as HTML', async (t) => {
  const html = (name) => `<img src=x onerror="window.hacked='${name}'"><b>${name}</b>`;
  const bad = {
    slug: 'x"><script>window.hacked=1</script>',
    title: html('title'), line: html('line'), genre: 'Arcade', players: { min: 1, max: 1 },
    color: 'red;} body{display:none', added: '2026-01-01', updated: '2026-12-20', patchNote: html('note'),
  };
  const page = await open(t, { games: [bad] });
  await page.locator('#preview').waitFor();
  assert.equal(await heading(page), bad.title);
  assert.equal(await page.locator('#line').textContent(), bad.line);
  assert.equal(await page.locator('#note').textContent(), bad.patchNote);
  assert.equal(await page.locator('main b, main script, main img[onerror]').count(), 0);
  assert.equal(await page.locator('#play').getAttribute('href'), `play.html?game=${encodeURIComponent(bad.slug)}`);
  await page.locator('#search').fill('<b>zebra</b>');
  assert.ok((await page.locator('#message-text').textContent()).includes('“<b>zebra</b>”'));
  assert.equal(await page.locator('main b').count(), 0);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
});

test('one game: no arrows, and arrow keys stay put', async (t) => {
  for (const viewport of [DESKTOP, PHONE]) {
    const page = await open(t, { games: list(1), viewport });
    await tile(page, 'Game 0').waitFor();
    assert.equal(await page.locator('.more:visible').count(), 0);
    await page.keyboard.press('ArrowRight');
    assert.equal(await heading(page), 'Game 0');
    assert.ok(await noSideways(page));
  }
});

test('thirty games: arrows show there are more, and every game is reachable', async (t) => {
  for (const viewport of [DESKTOP, PHONE]) {
    const page = await open(t, { games: list(30), viewport });
    const [earlier, later] = [page.locator('#before'), page.locator('#after')];
    await later.waitFor();
    assert.ok(await earlier.isHidden());
    await later.click();
    await earlier.waitFor();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    assert.equal(await heading(page), 'Game 4');
    await page.keyboard.press('End');
    assert.equal(await heading(page), 'Game 29');
    await later.waitFor({ state: 'hidden' });
    // The selected tile is fully on screen and clear of the arrows.
    await page.keyboard.press('ArrowLeft');
    const box = await page.locator('.tile[aria-current]').boundingBox();
    const arrow = await earlier.boundingBox();
    assert.ok(box.x >= arrow.x + arrow.width && box.x + box.width <= viewport.width);
    await page.keyboard.press('Home');
    assert.equal(await heading(page), 'Game 0');
    await earlier.waitFor({ state: 'hidden' });
    assert.ok(await noSideways(page));
  }
});

test('no games yet, and a catalogue that fails then loads', async (t) => {
  const empty = await open(t, { games: [] });
  await empty.getByRole('button', { name: 'Check again' }).waitFor();
  assert.equal(await empty.locator('#message-title').textContent(), 'No games yet');
  assert.ok(await empty.locator('#tools').isHidden());

  for (const answer of [{ status: 500 }, { body: 'not json' }, { json: {} }]) {
    let working = false;
    const page = await open(t, {
      setUp: (p) => p.route('**/catalog.json', (route) => (working ? route.continue() : route.fulfill(answer))),
    });
    const button = page.getByRole('button', { name: 'Try again' });
    await button.click();
    await button.waitFor();
    assert.equal(await page.locator('#message-title').textContent(), 'Games did not load');
    working = true;
    await button.click();
    await waitForTitle(page, 'Cat Lander');
    assert.ok(await page.locator('#message').isHidden());
    assert.equal(await page.locator('.tile').count(), 8);
  }
});

test('never scrolls sideways, or away from the top on arrival', async (t) => {
  for (const [width, height] of [[1440, 900], [1280, 680], [1024, 768], [844, 390], [768, 1024], [390, 844], [320, 640]]) {
    const page = await open(t, { viewport: { width, height } });
    await tile(page, 'Cat Lander').waitFor();
    assert.ok(await noSideways(page), `${width} by ${height}`);
    assert.equal(await page.evaluate(() => scrollY), 0, `${width} by ${height}`);
  }
});

test('text has at least 4.5:1 contrast over every sample cover, and over plain white and black', async (t) => {
  const plain = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path fill="${fill}" d="M0 0h8v8H0z"/></svg>`;
  const games = [
    ...Object.entries(GAMES).map(([slug, details]) => ({ ...details, slug })),
    { ...GAMES.golf, slug: 'white', title: 'White' },
    { ...GAMES.golf, slug: 'black', title: 'Black' },
  ];
  for (const viewport of [DESKTOP, { width: 1024, height: 768 }, PHONE, { width: 844, height: 390 }, { width: 520, height: 420 }]) {
    const page = await open(t, {
      games,
      viewport,
      setUp: (p) =>
        p.route(/games\/(white|black)\//, (route) =>
          route.fulfill({ contentType: 'image/svg+xml', body: plain(route.request().url().includes('white') ? '#fff' : '#000') })),
    });
    for (const { title } of games) {
      await tile(page, title).focus();
      await page.waitForFunction(() => document.querySelectorAll('#art img').length === 1);
      await page.locator('#art img').evaluate((el) => el.decode());
      const texts = await page.evaluate(findText);
      // How many genres fit depends on the font, so look for what must always be there.
      const expected = [title, 'Play'];
      if (viewport.height >= 500) expected.push('Free Play', 'All games', 'players', 'search'); // else out of sight
      const found = texts.map(({ text }) => text.trim());
      for (const text of expected) assert.ok(found.includes(text), `${title}: "${text}" was not found in ${found.join(', ')}`);
      // Hide the text, then compare its colour with every pixel that was behind it.
      const hide = await page.addStyleTag({ content: '*, ::placeholder { color: transparent !important }' });
      const shot = (await page.screenshot()).toString('base64');
      await hide.evaluate((el) => el.remove());
      for (const { text, contrast } of await page.evaluate(measure, { texts, shot })) {
        assert.ok(contrast >= 4.5, `"${text}" is ${contrast.toFixed(2)}:1 over ${title} at ${viewport.width} wide`);
      }
    }
  }
});

/** In the page: every piece of visible text outside the row, plus the selected tile's label. */
function findText() {
  const found = [];
  const add = (text, color, { left, top, right, bottom }) => {
    const box = [Math.max(left, 0), Math.max(top, 0), Math.min(right, innerWidth), Math.min(bottom, innerHeight)].map(Math.round);
    if (box[2] > box[0] && box[3] > box[1]) found.push({ text, color, box });
  };
  for (const root of document.querySelectorAll('.brand, .genre, #preview, .tile[aria-current]')) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim() || !node.parentElement.checkVisibility()) continue;
      // Genres that scroll out of sight, or are fading out at the edge, come into view on a swipe.
      if (root.matches('.genre')) {
        const [row, button] = [root.parentElement, root].map((el) => el.getBoundingClientRect());
        if (button.right > row.right - 24 && getComputedStyle(root.parentElement).overflowX === 'auto') continue;
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) add(node.data, getComputedStyle(node.parentElement).color, rect);
    }
  }
  for (const field of document.querySelectorAll('#players, #search')) {
    const rect = field.getBoundingClientRect();
    const inner = { left: rect.left + 18, right: rect.right - 40, top: rect.top + 12, bottom: rect.bottom - 12 };
    add(field.id, getComputedStyle(field, field.id === 'search' ? '::placeholder' : null).color, inner);
  }
  return found;
}

/** In the page: the lowest contrast between each text's colour and the pixels behind it. */
async function measure({ texts, shot }) {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return texts.map(({ text, color, box: [left, top, right, bottom] }) => {
    const ink = luminance(color.match(/[\d.]+/g).slice(0, 3).map(Number));
    const { data } = context.getImageData(left, top, right - left, bottom - top);
    let contrast = Infinity;
    for (let i = 0; i < data.length; i += 4) {
      const behind = luminance([data[i], data[i + 1], data[i + 2]]);
      contrast = Math.min(contrast, (Math.max(ink, behind) + 0.05) / (Math.min(ink, behind) + 0.05));
    }
    return { text, contrast };
  });
}

test('coming back restores the search, filters, game and row', async (t) => {
  const page = await open(t, {
    games: list(30),
    viewport: { width: 1024, height: 768 },
    setUp: (p) => p.route('**/play.html*', (route) => route.fulfill({ contentType: 'text/html', body: 'player' })),
  });
  const place = () =>
    page.evaluate(() => ({
      genre: document.querySelector('.genre[aria-pressed="true"]').textContent,
      players: document.getElementById('players').value,
      search: document.getElementById('search').value,
      title: document.getElementById('title').textContent,
      left: document.getElementById('tiles').scrollLeft,
    }));
  await page.getByRole('button', { name: 'Arcade' }).click();
  await page.locator('#players').selectOption('one');
  await page.locator('#search').fill('game');
  await page.locator('#after').click(); // scroll the row away from the selected game
  await page.locator('#before').waitFor();
  const first = await place();
  assert.ok(first.left > 0);
  await page.locator('#play').click(); // at once, before any pause
  await page.waitForURL('**/play.html*');
  await page.goBack();
  await page.locator('.tile').first().waitFor();
  assert.deepEqual(await place(), first);
  assert.equal((await visible(page)).length, 7);

  await page.keyboard.press('End');
  const second = await place();
  assert.notEqual(second.title, first.title);
  await page.keyboard.press('Enter');
  await page.waitForURL('**/play.html*');
  await page.goBack();
  await page.locator('.tile').first().waitFor();
  assert.deepEqual(await place(), second);

  // A place that no longer makes sense is not an error.
  await page.evaluate(() => history.replaceState({ genre: 'Gone', players: 'any', search: '', game: 'gone', left: 0, top: 0 }, ''));
  await page.reload();
  await page.locator('.tile').first().waitFor();
  assert.equal(await heading(page), 'Game 0');
  assert.deepEqual(page.errors, []);
});

test('covers out of sight wait, and the artwork stays until the next has loaded', async (t) => {
  const covers = new Set();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const page = await open(t, {
    games: list(60),
    setUp: (p) =>
      p.route('**/cover.svg', async (route) => {
        covers.add(route.request().url());
        if (route.request().url().includes('/g1/')) await held;
        await route.fulfill({ path: path.join(COVERS, 'cat.svg') });
      }),
  });
  await page.locator('#art img').evaluate((el) => el.decode());
  assert.match([...covers][0], /\/g0\//);
  assert.ok(covers.size < 25, `${covers.size} of 60 covers loaded`);
  await page.locator('.tile').nth(1).focus();
  assert.deepEqual(
    await page.locator('#art img').evaluateAll((all) => all.map((el) => [el.getAttribute('src'), el.naturalWidth > 0])),
    [['games/g0/cover.svg', true], ['games/g1/cover.svg', false]],
  );
  release();
  await page.waitForFunction(() => document.querySelectorAll('#art img').length === 1);
  assert.match(await page.locator('#art img').getAttribute('src'), /g1/);
});

test('a slow catalogue or font: says so, and nothing jumps when the games arrive', async (t) => {
  await Promise.all([DESKTOP, PHONE].map(async (viewport) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const page = await open(t, {
      viewport,
      setUp: async (p) => {
        await p.addInitScript(() => {
          window.shift = 0;
          new PerformanceObserver((entries) => entries.getEntries().forEach(({ value }) => { window.shift += value; }))
            .observe({ type: 'layout-shift', buffered: true });
        });
        await p.unroute(/fonts\.(googleapis|gstatic)\.com/);
        await p.route(/fonts\.(googleapis|gstatic)\.com/, () => {}); // never answers
        await p.route('**/catalog.json', async (route) => { await held; await route.continue(); });
      },
      waitUntil: 'commit', // the font would hold up "load"
    });
    await page.getByRole('heading', { name: 'Loading games' }).waitFor();
    release();
    await waitForTitle(page, 'Cat Lander');
    await page.locator('#art img').evaluate((el) => el.decode());
    assert.ok(await page.locator('#message').isHidden());
    assert.ok((await page.evaluate(() => window.shift)) < 0.02);
  }));
});

test('a phone held sideways shows the row and Play without scrolling, and touch hides the arrows', async (t) => {
  for (const viewport of [{ width: 844, height: 390 }, { width: 667, height: 375 }, { width: 390, height: 664 }]) {
    const page = await open(t, { games: list(30), viewport, hasTouch: true, isMobile: true });
    await page.locator('.tile').first().waitFor();
    for (const at of [0, 1]) { // 1 has a patch note
      const current = page.locator('.tile').nth(at);
      await current.focus();
      for (const box of [await page.locator('#play').boundingBox(), await current.boundingBox()]) {
        // The patch note may take a line or two more, but the tiles must still show.
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height + at * 60, `Game ${at} at ${viewport.width}`);
      }
    }
    assert.equal(await page.locator('.more:visible').count(), 0);
  }
});

test('site files use relative addresses only', async () => {
  for (const file of ['index.html', 'home.css', 'home.js']) {
    const source = await readFile(path.join(REPO, 'site', file), 'utf8');
    assert.doesNotMatch(source, /(?:href|src)="\/|url\(["']?\/|fetch\(["'`]\//, file);
    assert.doesNotMatch(source, /game-site/i, file);
  }
});
