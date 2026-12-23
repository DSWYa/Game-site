// When the back button shows and hides. In its own file because it waits a lot, and files run side by side.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { openGame, startSite } from './helpers.mjs';

// Records every key it gets and cancels nothing, so a page that can scroll would scroll.
const keys = `<!doctype html><title>Keys</title><body style="margin:0;background:#123a56"><script>
window.keys = []; window.clicks = 0;
addEventListener('keydown', (e) => keys.push(e.key));
addEventListener('click', () => clicks++);
</script>`;

let site;
let context;
let page;
before(async () => {
  site = await startSite({ one: keys });
});
after(() => site?.close());
beforeEach(async () => {
  context = await site.visitor();
  page = await context.newPage();
});
afterEach(() => context.close());

const opacity = () => page.locator('#back').evaluate((el) => Number(getComputedStyle(el).opacity));
const faded = () => page.waitForFunction(() => getComputedStyle(document.querySelector('#back')).opacity === '0');
const shown = () => page.waitForFunction(() => getComputedStyle(document.querySelector('#back')).opacity === '1', null, { timeout: 1500 });

test('the back button fades, and returns only when the mouse goes to its corner', async () => {
  const game = await openGame(page, site, 'one');
  assert.equal(await opacity(), 1);
  // Steering elsewhere neither keeps it up nor brings it back.
  const steer = async () => {
    for (let i = 0; i < 8; i++) await page.mouse.move(300 + i * 60, 60 + i * 70);
    await page.mouse.click(400, 300);
  };
  await page.mouse.move(900, 600);
  await steer();
  await faded();
  await steer();
  // Nor does dragging through the corner with the button held.
  await page.mouse.down();
  await page.mouse.move(80, 40, { steps: 4 });
  await page.mouse.move(700, 500, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  assert.equal(await opacity(), 0);

  await page.mouse.move(200, 90, { steps: 4 });
  await shown();
  const left = Date.now();
  await page.mouse.move(700, 500, { steps: 4 });
  await faded();
  assert.ok(Date.now() - left < 2000, 'it goes soon after the pointer leaves');

  // Quick clicks on something in the game's own corner all reach the game.
  const clicks = await game.evaluate(() => window.clicks);
  for (let i = 0; i < 4; i++) {
    await page.mouse.click(80 + i, 40);
    await page.waitForTimeout(120);
  }
  assert.equal(await game.evaluate(() => window.clicks), clicks + 4);
  // Once it has settled, a click on it goes back.
  await page.waitForTimeout(400);
  await page.mouse.click(80, 40);
  await page.waitForURL(`${site.url}index.html`);
});

test('a game that rewrites its own page after loading keeps its saves and the back button', async () => {
  const game = await openGame(page, site, 'one');
  await game.evaluate(() => {
    document.open();
    document.write('<!doctype html><title>Rewritten</title><p>New page</p><script>localStorage.score = 3</' + 'script>');
    document.close();
  });
  await game.getByText('New page').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('game:one:score')), '3');
  await faded();
  await page.mouse.move(200, 90);
  await page.mouse.move(100, 50);
  await shown();
});

test('steering with a locked pointer does not bring the back button up', async () => {
  const game = await openGame(page, site, 'one');
  await page.mouse.click(500, 400);
  await game.evaluate(() => document.body.requestPointerLock());
  await game.waitForFunction(() => document.pointerLockElement);
  await faded();
  await page.mouse.move(100, 60);
  await page.mouse.move(80, 40);
  await page.waitForTimeout(400);
  assert.equal(await opacity(), 0);
});

test('the back button is reachable by keyboard while faded', async () => {
  await openGame(page, site, 'one');
  await faded();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'back');
  await shown();
  await page.waitForTimeout(2700);
  assert.equal(await opacity(), 1, 'it stays while it has focus');
  await page.keyboard.press('Enter');
  await page.waitForURL(`${site.url}index.html`);
});

test('a touch in its corner, and nowhere else, brings the button back without pressing it', async () => {
  await context.close();
  context = await site.visitor({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  page = await context.newPage();
  const game = await openGame(page, site, 'one');
  await faded();
  await page.touchscreen.tap(200, 500);
  await page.waitForTimeout(100);
  assert.equal(await opacity(), 0);
  await game.evaluate(() => { window.clicks = 0; });
  const box = await page.locator('#back').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await shown();
  assert.equal(await game.evaluate(() => window.clicks), 1, 'the tap went to the game');
  assert.match(page.url(), /play\.html/);
  await page.waitForTimeout(400);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForURL(`${site.url}index.html`);
});

test('the back button does not animate under reduced motion', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGame(page, site, 'one');
  assert.equal(await page.locator('#back').evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
});
