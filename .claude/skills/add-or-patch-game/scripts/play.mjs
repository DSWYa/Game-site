// Opens a game in Chromium, plays the steps given, and reports what it showed and saved.
//
//   node play.mjs <game.html> [--out <folder>] [--size 1280x720] [--before <older.html>] [--save key=value] [steps...]
//
// Steps: tap:Start (text on a button)  click:640,360  key:Enter  hold:ArrowRight:800
//        drag:100,200:300,200  type:hello  wait:1000  shot:name
// --before plays the older version first with the same steps, then opens the game with the saves it left.
// --save puts a save in place first (repeatable), for games where earning one takes real skill.
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string', default: '.' }, size: { type: 'string', default: '1280x720' }, before: { type: 'string' }, save: { type: 'string', multiple: true, default: [] } },
});
const [file, ...steps] = positionals;
const [width, height] = values.size.split('x').map(Number);
const STEPS = /^(?:(?:tap|key|type|shot):.+|(?:click):\d+,\d+|hold:.+:\d+|drag:\d+,\d+:\d+,\d+|wait:\d+)$/;
const wrong = steps.filter((step) => !STEPS.test(step));
if (!file || !width || !height || wrong.length) {
  console.error(wrong.length ? `Not a step: ${wrong.join(' ')}` : 'Use: node play.mjs <game.html> [--out <folder>] [--size 390x844] [--before <older.html>] [steps...]');
  process.exit(2);
}
await mkdir(values.out, { recursive: true });

// A made-up address, answered below. Nothing on this computer is served.
const HOME = 'http://localhost:9/game/index.html';
const PRIVATE = /^(?:localhost|.*\.(?:local|internal)|[\d.]+|\[.*\])$/;
const EMPTY = 'http://localhost:9/empty';
const show = (text, max) => String(text).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, max);

const browser = await chromium.launch();
const limit = setTimeout(async () => {
  console.error('Stopped after 90 seconds: the game stopped answering, or the steps take too long.');
  await Promise.race([browser.close(), new Promise((done) => setTimeout(done, 5000))]);
  process.exit(1);
}, 90_000);
const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 600, serviceWorkers: 'block', acceptDownloads: false });
context.setDefaultTimeout(8000);

async function run(label, html, actions) {
  const page = await context.newPage();
  const problems = new Set();
  page.on('pageerror', (error) => problems.add(`Error: ${show(error.message ?? error, 200)}`));
  page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? 'Player' : undefined).catch(() => {}));
  page.on('popup', (popup) => popup.close().catch(() => {}));
  await page.route('**/*', async (route) => {
    const address = new URL(route.request().url());
    if (address.href.split(/[?#]/)[0] === HOME) return route.fulfill({ contentType: 'text/html', body: html });
    if (address.pathname !== '/favicon.ico') problems.add(`Asked for ${show(address.href, 160)}`);
    return PRIVATE.test(address.hostname) || route.request().isNavigationRequest() ? route.abort() : route.continue();
  });
  const shot = async (name) => {
    const target = path.join(values.out, `${label}-${name.replace(/[^\w-]/g, '_')}.png`);
    await page.screenshot({ path: target });
    console.log(`  Picture: ${path.resolve(target)}`);
  };
  const saved = () => page.evaluate(() => ['localStorage', 'sessionStorage'].flatMap((area) =>
    Object.entries(window[area]).map(([key, value]) => `${area} ${key} = ${value}`)));

  console.log(`\n== ${label}`);
  await page.goto(HOME, { waitUntil: 'load', timeout: 20_000 });
  await page.waitForTimeout(1000);
  await shot('start');
  console.log(`  Words on screen: ${show(await page.evaluate(() => document.body.innerText), 500) || '(none; probably drawn on a canvas)'}`);
  const buttons = await page.evaluate(() => [...document.querySelectorAll('button, [role=button], a, input, select')].map((element) => {
    const box = element.getBoundingClientRect();
    return box.width && box.height ? `${element.innerText || element.value || element.ariaLabel || element.tagName} at ${Math.round(box.x + box.width / 2)},${Math.round(box.y + box.height / 2)}` : '';
  }).filter(Boolean));
  if (buttons.length) console.log(`  Buttons: ${show(buttons.slice(0, 15).join(' | '), 600)}`);

  for (const step of actions) {
    const [kind, ...rest] = step.split(':');
    const point = (text) => text.split(',').map(Number);
    try {
      if (kind === 'tap') await page.getByText(rest.join(':')).first().click();
      if (kind === 'click') await page.mouse.click(...point(rest[0]));
      if (kind === 'key') await page.keyboard.press(rest.join(':'));
      if (kind === 'type') await page.keyboard.type(rest.join(':'));
      if (kind === 'wait') await page.waitForTimeout(Number(rest[0]));
      if (kind === 'shot') await shot(rest[0]);
      if (kind === 'hold') {
        await page.keyboard.down(rest[0]);
        await page.waitForTimeout(Number(rest[1]));
        await page.keyboard.up(rest[0]);
      }
      if (kind === 'drag') {
        await page.mouse.move(...point(rest[0]));
        await page.mouse.down();
        await page.mouse.move(...point(rest[1]), { steps: 12 });
        await page.mouse.up();
      }
    } catch (error) {
      console.log(`  Step ${step} did not work: ${show(error.message.split('\n')[0], 160)}`);
    }
  }
  if (actions.length) {
    await page.waitForTimeout(300);
    await shot('end');
  }
  const kept = await saved();
  console.log(kept.length ? `  Saved:\n${kept.map((line) => `    ${show(line, 160)}`).join('\n')}` : '  Saved: nothing');
  problems.forEach((problem) => console.log(`  ${problem}`));
  if (!problems.size) console.log('  No errors.');
  await page.close();
}

async function plant(saves) {
  const page = await context.newPage();
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto(EMPTY);
  await page.evaluate((pairs) => pairs.forEach(([key, value]) => localStorage.setItem(key, value)),
    saves.map((pair) => [pair.split('=')[0], pair.split('=').slice(1).join('=')]));
  await page.close();
}

try {
  const html = await readFile(file);
  if (values.save.length) await plant(values.save);
  if (values.before) await run('before', await readFile(values.before), steps);
  await run(values.before ? 'after' : 'game', html, values.before ? [] : steps);
  if (values.before) console.log('\nThe "after" pictures and saves show what a returning player gets. Compare them with "before".');
} catch (error) {
  console.error(`Could not play it: ${/Timeout/.test(error.message) ? 'the game stopped answering. ' : ''}${show(error.message.split('\n')[0], 300)}`);
  process.exitCode = 1;
} finally {
  clearTimeout(limit);
  await browser.close();
}
