import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from '../../scripts/build.mjs';
import { serve } from '../../scripts/serve.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LIBRARY = `<!doctype html><title>Library</title>
<a id="one" href="play.html?game=one">one</a> <a id="two" href="play.html?game=two">two</a>`;

/** A page of its own for each site: the real player, a stub library and the given games. */
export async function startSite(games) {
  const root = await mkdtemp(path.join(tmpdir(), 'free-play-player-'));
  const out = path.join(root, 'dist');
  for (const file of ['play.html', 'play.css', 'play.js', 'storage-shim.js']) {
    await cp(path.join(REPO, 'site', file), path.join(root, 'site', file));
  }
  await writeFile(path.join(root, 'site/index.html'), LIBRARY);
  const site = {
    root,
    out,
    async setGame(slug, html, details = {}) {
      const dir = path.join(root, 'games', slug);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'index.html'), html);
      await writeFile(path.join(dir, 'cover.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      await writeFile(
        path.join(dir, 'game.json'),
        JSON.stringify({ title: `Game ${slug}`, color: '#123a56', added: '2026-12-01', ...details }),
      );
    },
    build: () => build({ root, out }),
  };
  for (const [slug, html] of Object.entries(games)) await site.setGame(slug, html);
  await site.build();
  const server = await serve({ dir: out, port: 0 });
  const browser = await chromium.launch();
  return Object.assign(site, {
    url: server.url,
    /** A visitor with their own saves. Nothing outside the test site is reachable. */
    async visitor(options) {
      const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, ...options });
      await context.route((url) => url.hostname !== 'localhost', (route) => route.abort());
      return context;
    },
    async close() {
      await browser.close();
      await server.close();
      await rm(root, { recursive: true, force: true });
    },
  });
}

/** Open a game in the player and return its frame once loaded. */
export async function openGame(page, site, slug) {
  await page.goto(`${site.url}play.html?game=${slug}`);
  return gameFrame(page, slug);
}

export async function gameFrame(page, slug) {
  const element = await page.waitForSelector('iframe.game');
  const frame = await element.contentFrame();
  await frame.waitForURL(`**/games/${slug}/index.html*`);
  await frame.waitForLoadState('load');
  return frame;
}
