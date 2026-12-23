// Builds dist/ from site/ and games/. See "Build output" in docs/CONTRACT.md.
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A problem the owner can fix, reported without a stack trace. */
export class BuildError extends Error {}

/**
 * Build the site. `root` holds site/ and games/ (either may be missing).
 * Every game is read before `out` is touched, so a bad game leaves the last build alone.
 * Returns the catalog that was written.
 */
export async function build({ root = ROOT, out = path.join(root, 'dist') } = {}) {
  const site = path.join(root, 'site');
  const games = await readGames(path.join(root, 'games'));

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  if (await isDirectory(site)) await cp(site, out, { recursive: true });

  for (const { slug, page, cover } of games) {
    const dir = path.join(out, 'games', slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), page);
    await writeFile(path.join(dir, 'cover.svg'), cover);
  }

  const catalog = { games: games.map(({ slug, details }) => ({ ...details, slug })).sort(compareGames) };
  await writeFile(path.join(out, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
  return catalog;
}

/** Featured ascending, then newest first, then title. Games without `featured` come last. */
export function compareGames(a, b) {
  const rank = (game) => game.featured ?? Number.MAX_VALUE;
  return (
    rank(a) - rank(b) ||
    b.added.localeCompare(a.added, 'en') ||
    a.title.localeCompare(b.title, 'en') ||
    a.slug.localeCompare(b.slug, 'en')
  );
}

/**
 * Return the page (a Buffer) with the storage script ahead of every other script.
 * The tag goes after whatever opens the page (doctype, comments, <html>, <head>), so
 * the doctype still counts and pages without a <head> work: browsers create one.
 */
export function addStorageScript(page, slug) {
  // latin1 maps each byte to one character, so the game's own bytes survive in any encoding.
  const html = page.toString('latin1');
  const at = endOfOpening(html);
  const tag = `<script src="../../storage-shim.js" data-game="${slug}"></script>`;
  return Buffer.from(html.slice(0, at) + tag + html.slice(at), 'latin1');
}

function endOfOpening(html) {
  const matchAt = (pattern, index) => {
    pattern.lastIndex = index;
    return pattern.exec(html)?.[0].length ?? 0;
  };
  let end = matchAt(/\xEF\xBB\xBF/y, 0); // UTF-8 byte order mark
  for (;;) {
    const start = end + matchAt(/[\t\n\f\r ]+/y, end);
    const length =
      matchAt(/<!--(?:-?>|[^]*?--!?>)/y, start) || // comment
      matchAt(/<(?:!(?!--)|\?)[^>]*>/y, start); // doctype or <?xml ?>
    if (length) {
      end = start + length;
      continue;
    }
    const name = matchAt(/<(?:html|head)(?=[\t\n\f\r />])/iy, start);
    if (!name) return end;
    // Step over attributes one by one: a quoted value may contain ">".
    let i = start + name;
    for (;;) {
      i += matchAt(/[\t\n\f\r /]+/y, i);
      if (html[i] === '>') break;
      const attribute = matchAt(
        /[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r >"'][^\t\n\f\r >]*)?)?/y,
        i,
      );
      if (!attribute) return end;
      i += attribute;
    }
    end = i + 1;
  }
}

async function readGames(dir) {
  if (!(await isDirectory(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const slugs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  return Promise.all(slugs.map((slug) => readGame(path.join(dir, slug), slug)));
}

async function readGame(dir, slug) {
  const fail = (problem) => {
    throw new BuildError(`games/${slug}: ${problem}`);
  };
  const read = async (file) => {
    try {
      return await readFile(path.join(dir, file));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return fail(`${file} is missing. Add it: every game needs index.html, cover.svg and game.json.`);
    }
  };

  if (!SLUG.test(slug)) {
    fail('the folder name is not a valid slug. Use lowercase words joined by hyphens, like "cat-lander".');
  }
  const [source, cover, json] = [await read('index.html'), await read('cover.svg'), await read('game.json')];

  if ((source[0] === 0xff && source[1] === 0xfe) || (source[0] === 0xfe && source[1] === 0xff)) {
    fail('index.html is saved as UTF-16. Save it as UTF-8.');
  }

  let details;
  try {
    details = JSON.parse(json.toString('utf8'));
  } catch (error) {
    fail(`game.json is not valid JSON (${error.message}). Correct it: look for a missing quote or an extra comma.`);
  }
  // Only what sorting relies on. `npm run check` validates the rest.
  if (typeof details?.title !== 'string') fail('game.json has no title. Add "title" as text.');
  if (!DATE.test(details.added)) fail('game.json has no valid "added" date. Write it as YYYY-MM-DD.');
  if (details.featured !== undefined && !Number.isFinite(details.featured)) {
    fail('"featured" in game.json is not a number. Use a number such as 1, or remove it.');
  }
  return { slug, details, cover, page: addStorageScript(source, slug) };
}

async function isDirectory(dir) {
  try {
    return (await stat(dir)).isDirectory();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { games } = await build();
    console.log(`Built dist/ with ${games.length} ${games.length === 1 ? 'game' : 'games'}.`);
  } catch (error) {
    if (!(error instanceof BuildError)) throw error;
    console.error(`Build failed. ${error.message}`);
    process.exitCode = 1;
  }
}
