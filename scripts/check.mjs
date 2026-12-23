// Checks every game's files against docs/CONTRACT.md, without running the games.
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkCover } from './lib/cover.mjs';
import { earliestToday } from './lib/dates.mjs';
import { checkDetails } from './lib/details.mjs';
import { BaseError, currentIds, readBase } from './lib/git.mjs';
import { checkPage } from './lib/page.mjs';
import { clean, count, formatReport, Report } from './lib/report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILES = ['index.html', 'cover.svg', 'game.json'];
const IGNORED = new Set(['.DS_Store', '.gitkeep']);

/**
 * Check every game in `root`/games.
 *
 * With `base` (a git ref), also apply the patch rules against the point where HEAD branched off from
 * it. `allowRemoved` lists slugs the owner agreed to delete or rename, or is `true` for any.
 * `now` is for tests.
 *
 * Resolves to `{ ok, games, errors, warnings, changes }`. Errors and warnings are
 * `{ game, problem, fix }`, where `game` is a slug or null. `changes` is null without a readable
 * base, else lists of slugs: `{ added, patched, edited, removed }`.
 */
export async function checkGames({ root = ROOT, base, allowRemoved = [], now = new Date() } = {}) {
  const report = new Report();
  const games = await readGames(root, report);

  for (const game of games) {
    const say = {
      now,
      title: typeof game.details?.title === 'string' ? game.details.title : '',
      error: (problem, fix) => report.error(game.slug, problem, fix),
      warn: (problem, fix) => report.warn(game.slug, problem, fix),
    };
    if (game.details !== undefined) checkDetails(game.details, say);
    if (game.cover) checkCover(game.cover, say);
    if (game.page) checkPage(game.page, game.slug, say);
  }
  warnAboutTwins(games, report);

  let changes = null;
  if (base !== undefined) {
    try {
      changes = await checkChanges({ root, base, allowRemoved, now, games, report });
    } catch (error) {
      if (!(error instanceof BaseError)) throw error;
      report.error(null, error.message, error.fix);
    }
  }
  const { ok, errors, warnings } = report;
  return { ok, games: games.map((game) => game.slug), errors, warnings, changes };
}

async function readGames(root, report) {
  const folder = path.join(root, 'games');
  const games = [];
  for (const entry of await list(folder)) {
    const slug = entry.name;
    if (IGNORED.has(slug)) continue;
    if (!entry.isDirectory()) {
      report.error(null, `"${slug}" is loose inside games/, so it will not appear on the site.`, 'Put each game in its own folder inside games/, or remove this file.');
      continue;
    }
    if (!SLUG.test(slug)) {
      report.error(slug, 'The folder name cannot be used as a web address.', 'Use lowercase words joined by hyphens, like "cat-lander".');
    }
    const game = { slug };
    games.push(game);

    const present = new Map((await list(path.join(folder, slug))).map((file) => [file.name, file]));
    for (const name of FILES) {
      const file = path.join(folder, slug, name);
      const info = present.has(name) && (await lstat(file));
      present.delete(name);
      if (!info) {
        report.error(slug, `${name} is missing.`, MISSING[name]);
      } else if (!info.isFile()) {
        report.error(slug, `${name} is not an ordinary file.`, 'Replace it with the real file, not a folder or a shortcut.');
      } else {
        const bytes = await readFile(file);
        if (name === 'index.html') game.page = bytes;
        else if (name === 'cover.svg') game.cover = bytes;
        else {
          try {
            game.details = JSON.parse(bytes.toString('utf8'));
          } catch (error) {
            report.error(slug, `game.json is not written correctly (${error.message}).`, 'Look for a missing quote, a missing comma or an extra comma. Claude can correct it.');
          }
        }
      }
    }
    for (const name of present.keys()) {
      if (IGNORED.has(name)) continue;
      report.error(slug, `There is an extra file, "${name}", which will not be published.`, `A game folder holds only ${FILES.join(', ')}. Put anything the game needs inside index.html, then remove the extra file.`);
    }
  }
  return games;
}

const MISSING = {
  'index.html': 'Add the game itself, named index.html.',
  'cover.svg': 'Ask Claude to draw a cover for the game.',
  'game.json': 'Ask Claude to write the game\'s details: title, line, genre, players, colour and date.',
};

async function list(folder) {
  try {
    return (await readdir(folder, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

const sameTitle = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

function warnAboutTwins(games, report) {
  games.forEach((game, index) => {
    const twin = games.slice(0, index).find((other) => sameTitle(other.details?.title, game.details?.title));
    if (twin) report.warn(game.slug, `It has the same title as "${twin.slug}".`, 'If this is a new version of that game, publish it as a patch instead of a new game.');
  });
}

async function checkChanges({ root, base, allowRemoved, now, games, report }) {
  const before = (await readBase(root, base)).games;
  const withPage = games.filter((game) => game.page && SLUG.test(game.slug));
  const ids = await currentIds(root, withPage.map((game) => path.resolve(root, 'games', game.slug, 'index.html')));
  withPage.forEach((game, index) => { game.id = ids[index]; });

  const changes = { added: [], patched: [], edited: [], removed: [] };
  for (const game of games) {
    const old = before.get(game.slug);
    if (!old) {
      changes.added.push(game.slug);
      continue;
    }
    const patched = game.id !== undefined && game.id !== old.page;
    if (patched) changes.patched.push(game.slug);
    // Broken details are already reported, here or when the base was published.
    if (!old.details || !game.details || typeof game.details !== 'object') continue;
    if (!patched && JSON.stringify(old.details) !== JSON.stringify(game.details)) changes.edited.push(game.slug);
    comparePatch(old.details, game.details, patched, now, {
      error: (problem, fix) => report.error(game.slug, problem, fix),
      warn: (problem, fix) => report.warn(game.slug, problem, fix),
    });
  }

  for (const [slug, old] of before) {
    if (games.some((game) => game.slug === slug)) continue;
    changes.removed.push(slug);
    if (allowRemoved === true || allowRemoved.includes(slug)) continue;
    const renamed = games.find(
      (game) => !before.has(game.slug) && ((old.page && game.id === old.page) || sameTitle(game.details?.title, old.details?.title)),
    );
    report.error(
      slug,
      renamed
        ? `The game's folder was renamed to "${renamed.slug}". That breaks shared links and loses players' saves.`
        : 'The game was deleted. Its link and its players\' saves would stop working.',
      `${renamed ? `Rename it back to "${slug}"` : 'Put its folder back'}. If this is on purpose, the site's owner must approve it (npm run check -- --base <ref> --allow-removed=${slug}).`,
    );
  }
  return changes;
}

function comparePatch(old, details, patched, now, { error, warn }) {
  if (old.added !== undefined && details.added !== old.added) {
    error(`"added" changed from ${old.added} to ${details.added ?? 'nothing'}. It is the day the game first came out, so it never changes.`, `Set "added" back to "${old.added}".`);
  }
  const { updated, patchNote } = details;
  if (!patched) {
    if (updated !== undefined && updated !== old.updated) {
      warn('game.json says the game was updated, but index.html is the same as before.', 'If this is a patch, check that the new game file was really copied in.');
    }
    return;
  }
  if (updated === undefined || patchNote === undefined) {
    error(
      `The game file changed, but game.json has no ${updated === undefined ? '"updated" date' : '"patchNote"'}.`,
      'For a patch, set "updated" to today\'s date and "patchNote" to a short line about what changed.',
    );
    return;
  }
  if (old.updated === undefined) return;
  // A second patch on the same day cannot move the date, so a fresh note shows it was not forgotten.
  const sameDay = updated === old.updated && updated >= earliestToday(now) && patchNote !== old.patchNote;
  if (updated < old.updated) {
    error(`"updated" went back from ${old.updated} to ${updated}.`, `Set "updated" to today's date, and no earlier than ${old.updated}.`);
  } else if (updated === old.updated && !sameDay) {
    error(
      `The game file changed, but "updated" is still ${updated}${patchNote === old.patchNote ? ' and "patchNote" is the old one' : ''}.`,
      'Set "updated" to today\'s date and "patchNote" to what changed this time.',
    );
  } else if (patchNote === old.patchNote) {
    warn('"patchNote" is the same as for the last patch.', 'Say what changed this time.');
  }
}

const USAGE = 'Use: npm run check  or  npm run check -- --base origin/main  (add --allow-removed=<game> if the owner agreed to delete a game).';

/** Reads the command line. `--allow-removed` alone means any game; `--allow-removed=a,b` names them. */
export function readOptions(args, env = {}) {
  let removeAny = false;
  const rest = args.filter((arg) => {
    if (arg !== '--allow-removed') return true;
    removeAny = true;
    return false;
  });
  const { values } = parseArgs({ args: rest, options: { base: { type: 'string' }, 'allow-removed': { type: 'string', multiple: true } } });
  if (values.base !== undefined && !values.base.trim()) throw new Error('--base needs the name of a branch or commit after it.');
  // npm keeps "npm run check --base main" for itself, which would silently skip the patch rules.
  if (values.base === undefined && env.npm_config_base) throw new Error('Put "--" before --base, or it is ignored.');
  const named = (values['allow-removed'] ?? []).flatMap((value) => value.split(',')).map((slug) => slug.trim()).filter(Boolean);
  return { base: values.base, allowRemoved: removeAny || named };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let options;
  try {
    options = readOptions(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exitCode = 2;
  }
  if (options) {
    const result = await checkGames(options);
    const lines = [`Checked the files of ${count(result.games.length, 'game')}.`];
    if (result.changes) {
      const { added, patched, edited, removed } = result.changes;
      const parts = [['New', added], ['Patched', patched], ['Details edited', edited], ['Removed', removed]].filter(([, slugs]) => slugs.length);
      lines.push(parts.length ? parts.map(([label, slugs]) => `${label}: ${clean(slugs.join(', '), 1000)}.`).join(' ') : `No games changed since ${clean(options.base)}.`);
    }
    (result.ok ? console.log : console.error)(formatReport(result, lines.join('\n')));
    if (!result.ok) process.exitCode = 1;
  }
}
