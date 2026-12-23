// Builds the site into a temporary folder, opens every game in Chromium and plays it for a moment.
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { build, BuildError } from './build.mjs';
import { judge } from './lib/judge.mjs';
import { play, TIMING } from './lib/play.mjs';
import { count, formatReport, Report } from './lib/report.mjs';
import { serve } from './serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Build `root` and open its games, or only those in `slugs`.
 * `retry` gives a game that was slow or needed another website a second try. `timing` overrides parts
 * of TIMING in lib/play.mjs, and `onGame(slug, passed, ms)` hears of each result.
 *
 * Resolves to `{ ok, games, errors, warnings }`, shaped like checkGames's result.
 */
export async function smokeGames({ root = ROOT, slugs = [], workers = Math.min(4, availableParallelism()), retry = true, timing = {}, onGame = () => {} } = {}) {
  const limits = { ...TIMING, ...timing };
  const report = new Report();
  const out = await mkdtemp(path.join(tmpdir(), 'free-play-smoke-'));
  let server;
  const finish = (games) => ({ ok: report.ok, games, errors: report.errors, warnings: report.warnings });
  try {
    let all;
    try {
      all = (await build({ root, out })).games.map((game) => game.slug);
    } catch (error) {
      if (!(error instanceof BuildError)) throw error;
      report.error(null, `The site could not be put together. ${error.message}`, 'Correct that first. "npm run check" explains every problem with the files.');
      return finish([]);
    }
    for (const slug of slugs.filter((name) => !all.includes(name))) {
      report.error(slug, 'There is no game with this name.', `Use the name of its folder in games/. There are: ${all.join(', ') || 'none yet'}.`);
    }
    const games = all.filter((slug) => !slugs.length || slugs.includes(slug));
    if (!games.length) return finish(games);

    server = await serve({ dir: out, port: 0 });
    const site = server.url;

    /** Play one game, add what was found to `into`, and say whether another try could help. */
    const open = async (browser, slug, into) => {
      const folder = `${site}games/${slug}/`;
      const seen = await play(browser, `${folder}index.html`, site, limits);
      return judge(seen, {
        site,
        folder,
        seconds: Math.round(limits.blank / 1000),
        error: (problem, fix) => into.error(slug, problem, fix),
        warn: (problem, fix) => into.warn(slug, problem, fix),
      });
    };
    const settle = (slug, found, started) => {
      report.errors.push(...found.errors);
      report.warnings.push(...found.warnings);
      onGame(slug, found.ok, Date.now() - started);
    };

    const queue = [...games];
    const again = [];
    await Promise.all(
      Array.from({ length: Math.min(workers, games.length) }, async () => {
        while (queue.length) {
          const slug = queue.shift();
          const started = Date.now();
          const found = new Report();
          // A browser each, so a runaway game cannot slow down or take down the next one.
          const mayPass = await withBrowser((browser) => open(browser, slug, found));
          if (!found.ok && retry && mayPass) again.push({ slug, started });
          else settle(slug, found, started);
        }
      }),
    );
    // A busy computer or a slow website can look like a broken game, so those get a second try alone.
    for (const { slug, started } of again) {
      const found = new Report();
      await withBrowser((browser) => open(browser, slug, found));
      settle(slug, found, started);
    }
    return finish(games);
  } finally {
    await server?.close();
    await rm(out, { recursive: true, force: true });
  }
}

async function withBrowser(use) {
  const browser = await chromium.launch();
  try {
    return await use(browser);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const slugs = process.argv.slice(2);
  const started = Date.now();
  const result = await smokeGames({
    slugs,
    onGame: (slug, passed, ms) => console.log(`${passed ? 'ok    ' : 'FAILED'}  ${slug} (${(ms / 1000).toFixed(1)}s)`),
  });
  const heading = `\nOpened ${count(result.games.length, 'game')} in ${Math.round((Date.now() - started) / 1000)} seconds.`;
  (result.ok ? console.log : console.error)(formatReport(result, heading));
  if (!result.ok) process.exitCode = 1;
}
