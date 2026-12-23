// Draws one picture showing a cover at every size the site uses, beside the other games' covers.
//
//   node cover-sheet.mjs <cover.svg> <out.png>
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const [cover, out] = process.argv.slice(2);
if (!cover || !out) {
  console.error('Use: node cover-sheet.mjs <cover.svg> <out.png>');
  process.exit(2);
}
const games = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../games');
const others = (existsSync(games) ? readdirSync(games) : [])
  .map((slug) => path.join(games, slug, 'cover.svg'))
  .filter((file) => existsSync(file) && path.resolve(file) !== path.resolve(cover))
  .slice(0, 11);
// Shown as <img>, where a picture cannot run code or load anything.
const img = (file, style = '') => `<img style="${style}" src="data:image/svg+xml;base64,${readFileSync(file).toString('base64')}">`;
const box = (label, width, height, clip) =>
  `<figure><div style="width:${width}px;height:${height}px;clip-path:${clip}">${img(cover, 'width:100%;height:100%;object-fit:cover')}</div>${label}</figure>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1340, height: 960 } });
  await page.setContent(`<style>
    body { margin: 20px; background: #26232f; color: #fff; font: 15px system-ui; display: grid; grid-template-columns: 800px 1fr; gap: 20px }
    figure { margin: 0 0 14px } img { display: block } .row { grid-column: 1 / -1; display: flex; gap: 12px } .row img { width: 88px; height: 88px; border-radius: 16px }
  </style>
  <figure>${img(cover, 'width:800px')}</figure>
  <div>${box('Wide screen', 460, 374, 'ellipse(100% 130% at 100% 40%)')}${box('Short phone', 359, 190, 'ellipse(100% 78% at 100% 50%)')}${box('Tile, 124', 124, 124, 'inset(0 round 20px)')}${box('Tile, 88', 88, 88, 'inset(0 round 16px)')}</div>
  <div class="row">${img(cover)}${others.map((file) => img(file)).join('')}</div>`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: out, fullPage: true });
  console.log(`Picture: ${path.resolve(out)}`);
} finally {
  await browser.close();
}
