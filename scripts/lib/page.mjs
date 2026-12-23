// The rules for what index.html may load.
import { scanPage } from './html.mjs';

const SITE = 'https://site.invalid/root/';
// The game's own files that get published. game.json does not.
const PUBLISHED = new Set(['index.html', 'cover.svg']);
const LIBRARY = new Set(['', 'index.html', 'play.html', 'play']);
/** Ends like a file name: "sprite.png", but not "/api/scores" or "v1.2". */
export const looksLikeFile = (address) => /\.[a-z][a-z0-9]{0,9}$/i.test(address.split(/[?#]/)[0]);

const PACK = 'Ask Claude to put everything inside the one HTML file, then upload it again.';
export const FIX_MISSING = `Each game must be a single HTML file. ${PACK}`;

export function checkPage(bytes, slug, { error, warn }) {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    error('index.html is saved in a text format the site cannot use (UTF-16).', 'Save it as UTF-8, or ask Claude for the file again.');
    return;
  }
  const page = scanPage(bytes.toString('utf8'));
  if (!page.elements) {
    error('index.html is empty or is not a web page.', 'Upload the game file again. It should start with <!doctype html>.');
    return;
  }
  if (page.cutOff) {
    error('index.html seems to be cut off: its last script never ends, so the game cannot start.', 'Get the complete file and upload it again.');
  }

  const home = new URL(`games/${slug}/index.html`, SITE);
  const base = page.base && URL.canParse(page.base, home) ? new URL(page.base, home) : home;
  const outside = new Set();
  for (const { how, address } of page.loads) {
    // Filled in by the game while it runs, so there is nothing to look for yet.
    if (/\{\{|\$\{|<%/.test(address) || address.startsWith('#')) continue;
    // import 'three' names a library, not a file.
    if (how === 'import' && !/^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(address)) continue;
    if (!URL.canParse(address, base)) continue;
    const url = new URL(address, base);

    if (url.protocol === 'file:' || /^[a-z]:$/.test(url.protocol)) {
      error(`The game looks for a file on somebody's own computer: ${address}`, FIX_MISSING);
    } else if (!/^https?:$/.test(url.protocol)) {
      continue; // data:, blob:, mailto:, javascript: and so on
    } else if (url.origin !== home.origin) {
      if (how === 'link') continue; // opens only when clicked
      if (url.protocol === 'http:' && ['script', 'style', 'import', 'frame'].includes(how)) {
        error(
          `The game loads something from an insecure address, which browsers block on the live site: ${address}`,
          /^(?:localhost|127\.)/.test(url.hostname) ? FIX_MISSING : 'Change "http://" to "https://" in that address, or ask Claude to.',
        );
      } else if (how !== 'extra') {
        outside.add(url.host);
      }
    } else {
      checkLocal(how, address, url, home, { error, warn });
    }
  }
  if (outside.size) {
    warn(
      `The game loads things from other websites: ${[...outside].sort().join(', ')}.`,
      `It works only while those websites do. To be safe, ask Claude to put everything inside the one HTML file.`,
    );
  }
  if (page.indexedDB) {
    warn(
      'The game mentions IndexedDB, a kind of saved data the site does not keep separate for each game.',
      'If it saves this way, two games could mix up their saves. Ask Claude to save with localStorage instead.',
    );
  }
  if (page.serviceWorker) {
    warn('The game uses a service worker, which needs a second file and will not work here.', 'Usually harmless. Ask Claude to remove it.');
  }
}

function checkLocal(how, address, url, home, { error, warn }) {
  const folder = home.pathname.slice(0, -'index.html'.length);
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch { /* Keep it as written. */ }
  if (path === folder || (path.startsWith(folder) && PUBLISHED.has(path.slice(folder.length)))) return;

  const root = new URL(SITE).pathname;
  if (how === 'link' && path.startsWith(root) && LIBRARY.has(path.slice(root.length))) return; // back to the library

  if (how === 'extra') {
    warn(`An icon or other optional file is missing: ${address}`, 'The game still works. Ask Claude to remove the link or put the file inside the game.');
  } else if (how === 'link' && !looksLikeFile(address)) {
    warn(`A link in the game leads to a page that is not there: ${address}`, 'Ask Claude to remove the link.');
  } else if (how === 'fetch' && !looksLikeFile(address)) {
    warn(`The game asks a server for "${address}", but this site has no server.`, 'Online features such as shared high scores will not work. Check that the game plays without them.');
  } else if (how !== 'src' || looksLikeFile(address)) {
    error(`The game needs a file that is not there: ${address}`, FIX_MISSING);
  }
}
