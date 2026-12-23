// Compares uploaded games with the games in this repo: which one each upload is probably a new version
// of, whether players' saves carry over, and private details worth a look before publishing.
//
//   node compare.mjs <upload.html> [more uploads...] [--with <slug>] [--root <repo>]
//
// Read-only. Uploads are untrusted: they are read as text and never run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { with: { type: 'string' }, root: { type: 'string', default: path.resolve(HERE, '../../../..') } },
});
if (!positionals.length) {
  console.error('Use: node compare.mjs <upload.html> [more uploads...] [--with <slug>]');
  process.exit(2);
}

/** Text from a game, made safe and short enough to print. */
const show = (text, max = 80) => {
  const plain = String(text).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max)}...` : plain;
};
const percent = (part) => `${Math.floor(part * 100)}%`;

function read(file) {
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  // Embedded pictures and sounds would swamp every search below.
  const code = text.replace(/(data:[\w/+.-]{1,60}(?:;[\w=.-]{1,60})*,)[\w+/=%-]{40,}/g, '$1');
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const title = (/<title[^>]{0,200}>([^<]{0,500})/i.exec(text)?.[1] ?? '')
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w{2,5}));/gi, (all, dec, hex, name) =>
      name ? entities[name.toLowerCase()] ?? all : String.fromCodePoint(parseInt(dec ?? hex, dec ? 10 : 16)));
  // Pieces of code between ; { } and line ends, so minified and tidy files both work.
  const pieces = new Set(code.split(/[;{}\n\r]+/).map((piece) => piece.replace(/\s+/g, ' ').trim()).filter((piece) => piece.length >= 8));
  return { bytes, code, title: show(title), pieces };
}

// ---- Which game is it? ----

const NOISE = /^(?:v?\d+|version|final|new|newest|latest|copy|patch|patched|update|updated|fix|fixed|game|index|html|sample|the|a)$/;
const words = (name) => name.toLowerCase().replace(/([a-z])v(\d)/g, '$1 v$2').split(/[^\p{L}\p{N}]+/u).filter((word) => word && !NOISE.test(word));
const sameName = (a, b) => words(a).length > 0 && words(a).join('') === words(b).join('');

function sharedCode(a, b) {
  let shared = 0;
  const total = (set) => [...set].reduce((sum, piece) => sum + rarity(piece), 0);
  for (const piece of a.pieces) if (b.pieces.has(piece)) shared += rarity(piece);
  // Against the smaller one, so a patch that doubles or halves a game still counts.
  return shared / (Math.min(total(a.pieces), total(b.pieces)) || 1);
}

function rank(upload, file, games) {
  return games.map((game) => {
    const code = sharedCode(upload, game);
    const title = sameName(upload.title, game.details.title ?? '') || sameName(upload.title, game.title);
    const name = sameName(path.parse(file).name, game.slug) || sameName(path.parse(file).name, game.details.title ?? '');
    return { game, code, title, name, score: code + (title ? 0.5 : 0) + (name ? 0.3 : 0) };
  }).filter(({ score }) => score >= 0.15).sort((a, b) => b.score - a.score);
}

const git = (...args) => execFileSync('git', ['-C', values.root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const blobId = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** Which past version of any game has these exact bytes? */
function pastVersion(bytes) {
  const id = blobId(bytes);
  try {
    let date;
    for (const line of git('log', '--no-renames', '--raw', '--no-abbrev', '--date=short', '--format=%ad', '--', 'games').split('\n')) {
      if (/^\d{4}-/.test(line)) date = line;
      const slug = line.includes(id) && /\tgames\/([^/]+)\/index\.html$/.exec(line)?.[1];
      if (slug) return { slug, date };
    }
  } catch { /* Not a git checkout. */ }
  return null;
}

// ---- Saves ----

const TEXT = /'([^'\\\n]{0,120})'|"([^"\\\n]{0,120})"|`([^`\\]{0,120})`/.source;
const NAME = /[\w$]{1,60}(?:\s?\??\.\s?[\w$]{1,60}){0,4}/.source;

/** Finds the names a game saves under. A "*" stands for a part worked out while the game runs. */
function saves(code) {
  const keys = new Map(); // key -> Set of 'local' and 'session'
  const unclear = new Set();
  const add = (key, area) => keys.set(key, (keys.get(key) ?? new Set()).add(area ?? 'local'));
  const text = (match, at) => (match[at] ?? match[at + 1] ?? match[at + 2] ?? '').replace(/\$\{[^}]*\}/g, '*');

  const use = (area, match, at, joined) => {
    if (match[at + 3] === undefined) return add(text(match, at) + (joined ? '*' : ''), area);
    const name = match[at + 3].split('.').at(-1).trim();
    const found = new Set();
    for (const hit of code.matchAll(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}['"]?\\s{0,5}[:=]\\s{0,5}(?:${TEXT})(\\s{0,5}\\+)?`, 'g'))) {
      found.add(text(hit, 1) + (hit[4] || joined ? '*' : ''));
    }
    if (found.size === 1) add([...found][0], area);
    else unclear.add(match[at + 3]);
  };
  const area = (text) => /(local|session)Storage/.exec(text ?? '')?.[1];

  for (const match of code.matchAll(new RegExp(`((?:local|session)Storage)?['"]?\\]?\\s{0,5}\\??\\.\\s{0,5}(?:getItem|setItem|removeItem)\\s{0,5}(?:\\?\\.)?\\(\\s{0,20}(?:${TEXT}|(${NAME}))\\s{0,5}(\\+)?`, 'g'))) {
    use(area(match[1]), match, 2, match[6]);
  }
  for (const match of code.matchAll(new RegExp(`\\b((?:local|session)Storage)\\s{0,5}\\[\\s{0,5}(?:${TEXT}|(${NAME}))\\s{0,5}(\\+)?`, 'g'))) {
    use(area(match[1]), match, 2, match[6]);
  }
  for (const [, where, key] of code.matchAll(/\b((?:local|session)Storage)\s{0,5}\.\s{0,5}([\w$]{1,60})/g)) {
    if (!/^(?:getItem|setItem|removeItem|clear|key|length|then|call|bind)$/.test(key)) add(key, area(where));
  }
  return { keys, unclear, clears: /Storage\s{0,5}\??\.\s{0,5}clear\s{0,5}\(/.test(code), any: /\b(?:local|session)Storage\b/.test(code) };
}

function describeSaves({ keys, unclear, any }) {
  const parts = [...keys].map(([key, areas]) => `"${show(key)}"${areas.has('session') ? ' (until the tab closes)' : ''}`);
  if (unclear.size) parts.push(`names worked out while running (${show([...unclear].join(', '), 120)}), so read that code yourself`);
  return parts.join(', ') || (any ? 'uses storage in a way this script cannot read, so read that code yourself' : 'nothing');
}

function compareSaves(old, now, code) {
  const covers = (key) => [...now.keys.keys()].some((other) => other === key || (other.endsWith('*') && other !== '*' && key.startsWith(other.slice(0, -1))));
  const lines = [`  Live version saves: ${describeSaves(old)}`, `  Upload saves:       ${describeSaves(now)}`];
  const gone = [...old.keys.keys()].filter((key) => !covers(key));
  for (const key of gone) {
    const mentioned = code.includes(key.replace(/\*.*$/, '') || '\0');
    lines.push(`  SAVE DROPPED: "${show(key)}"${mentioned ? ', though the name still appears in the upload. Read the code to be sure' : ''}`);
  }
  for (const [key, areas] of old.keys) {
    const later = now.keys.get(key);
    if (areas.has('local') && later && !later.has('local')) lines.push(`  SAVE DROPPED: "${show(key)}" now lasts only until the tab closes`);
  }
  if (now.clears && !old.clears) lines.push('  WARNING: the upload can clear all its saves (storage.clear). Read when it does that.');
  if (old.any && !now.any) lines.push('  SAVE DROPPED: the upload no longer saves anything');
  if (lines.length === 2) lines.push(old.unclear.size || now.unclear.size || (old.any && !old.keys.size) ? '  Not certain. Confirm with play.mjs --before.' : '  Same save names. The shape of the data could still differ: confirm with play.mjs --before.');
  return lines;
}

// ---- Private details ----

const mask = (text) => (text.length > 12 ? `${text.slice(0, 6)}...${text.slice(-3)}` : text);
const PRIVATE = [
  ['Email', /(?<![\w.+-])[\w.+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,4}(?!png\b|jpe?g\b|svg\b|gif\b|webp\b|js\b|mjs\b|css\b)[a-z]{2,12}\b/gi],
  ['Phone', /(?<![\w.+-])(?:\+\d{1,3}[ .-]?\(?\d{1,4}\)?(?:[ .-]?\d{2,4}){2,4}|\(\d{3}\) ?\d{3}[ .-]\d{4}|\d{3}-\d{3}-\d{4})(?![\w.])/g],
  ['Folder on a computer', /(?:[A-Z]:\\{1,2}Users\\{1,2}|\/Users\/|\/home\/)[\w.-]{1,60}/g],
  ['Key or password', /\b(?:sk-[\w-]{16,200}|AIza[\w-]{30,60}|gh[pousr]_\w{20,100}|github_pat_\w{20,100}|AKIA[A-Z0-9]{16}|xox[abpr]-[\w-]{10,200}|eyJ[\w-]{10,400}\.[\w-]{10,2000})|-----BEGIN [A-Z ]{0,30}PRIVATE KEY/g, mask],
  ['Key or password', /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token)['"]?\s{0,5}[:=]\s{0,5}['"][^'"\s]{8,200}['"]/gi, mask],
  ['Credit', /<meta\s[^>]{0,200}name=["']?author[^>]{0,200}>|(?:©|&copy;|\(c\)|copyright)[^<\n;]{2,60}|\b(?:made|created|written|designed) by [^<\n;.]{2,40}/gi],
];

function privateDetails(code) {
  const found = [];
  for (const [kind, pattern, tidy = (text) => text] of PRIVATE) {
    const hits = [...new Set((code.match(pattern) ?? []).map((hit) => tidy(show(hit, 200))))];
    if (hits.length) found.push(`  ${kind}: ${hits.slice(0, 5).join(' | ')}${hits.length > 5 ? ` and ${hits.length - 5} more` : ''}`);
  }
  return found;
}

// ---- Report ----

const folder = path.join(values.root, 'games');
const games = (existsSync(folder) ? readdirSync(folder, { withFileTypes: true }) : [])
  .filter((entry) => entry.isDirectory() && existsSync(path.join(folder, entry.name, 'index.html')))
  .map(({ name: slug }) => {
    let details = {};
    try { details = JSON.parse(readFileSync(path.join(folder, slug, 'game.json'), 'utf8')) ?? {}; } catch { /* check reports it. */ }
    return { slug, details, ...read(path.join(folder, slug, 'index.html')) };
  });
if (values.with && !games.some((game) => game.slug === values.with)) {
  console.error(`There is no game called "${values.with}". There are: ${games.map((game) => game.slug).join(', ') || 'none'}.`);
  process.exit(2);
}

const uses = new Map();
for (const game of games) for (const piece of game.pieces) uses.set(piece, (uses.get(piece) ?? 0) + 1);
const rarity = (piece) => 1 / (uses.get(piece) ?? 1) ** 2; // code that many games share says little

const uploads = [];
for (const file of positionals) {
  console.log(`\n== ${show(path.basename(file), 120)}`);
  if (!existsSync(file) || !statSync(file).isFile()) {
    console.log('  There is no such file.');
    process.exitCode = 1;
    continue;
  }
  const upload = read(file);
  console.log(`  Page title: ${upload.title || '(none)'}. ${Math.ceil(upload.bytes.length / 1024)} KB.`);
  if (!/<(?:!doctype html|html|head|body|script|canvas|title|div|meta)\b/i.test(upload.code)) console.log('  WARNING: this does not look like a web page.');

  for (const other of uploads) {
    if (other.bytes.equals(upload.bytes)) console.log(`  Same file as ${show(path.basename(other.file))}, attached twice.`);
    else if (sameName(other.title, upload.title) || sharedCode(upload, other) > 0.6) console.log(`  Looks like another version of the same game as ${show(path.basename(other.file))}. Ask which one to use.`);
  }
  uploads.push({ file, ...upload });

  const twin = games.find((game) => game.bytes.equals(upload.bytes));
  if (twin && (!values.with || twin.slug === values.with)) {
    console.log(`  IDENTICAL to the live ${twin.slug}. Nothing to publish.`);
    continue;
  }
  const past = pastVersion(upload.bytes);
  if (past) console.log(`  OLD VERSION: exactly the same as ${past.slug} was on ${past.date}. Publishing it would undo later patches.`);

  const ranked = rank(upload, file, games);
  const best = ranked[0];
  if (!best) console.log('  Matches: none. Probably a new game.');
  else {
    const strong = best.title || best.name || best.code >= 0.4;
    console.log(`  Matches, likeliest first${strong ? '' : ' (all weak: probably a new game)'}:`);
    for (const { game, code, title, name } of ranked.slice(0, 3)) {
      const exact = [game.details.title, game.title].some((other) => other?.trim().toLowerCase() === upload.title.toLowerCase());
      const why = [title && (exact ? 'same title' : 'almost the same title'), name && 'file name matches', `${percent(code)} shared code`].filter(Boolean);
      console.log(`    ${game.slug} ("${show(game.details.title ?? '')}"): ${why.join(', ')}`);
    }
  }

  const target = values.with ? games.find((game) => game.slug === values.with) : best?.game;
  if (target) {
    console.log(`  If it is a patch for ${target.slug}:`);
    const squash = (game) => game.bytes.toString('utf8').replace(/[\s\uFEFF]+/g, '');
    if (squash(target) === squash(upload)) console.log('  ONLY SPACING CHANGED: players would notice nothing.');
    compareSaves(saves(target.code), saves(upload.code), upload.code).forEach((line) => console.log(line));
  } else {
    console.log(`  Saves: ${describeSaves(saves(upload.code))}`);
  }

  const personal = privateDetails(upload.code);
  console.log(personal.length ? '  CHECK FOR PRIVATE DETAILS (this repo is public):' : '  Private details: none spotted. Names and addresses need your own eyes.');
  personal.forEach((line) => console.log(line));
}
