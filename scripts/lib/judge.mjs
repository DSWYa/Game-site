// Turns what happened while playing a game into problems and warnings.
import { FIX_MISSING, looksLikeFile } from './page.mjs';
import { clean } from './report.mjs';

const REPAIR = 'Copy this message to Claude and ask for a corrected file, then upload that.';
// Things browsers refuse or postpone, such as sound before a click or full screen. Players never notice.
const REFUSED = /^(?:NotAllowedError|AbortError|NotSupportedError|SecurityError|WrongDocumentError)\b|^TypeError: Permissions check failed/;
const HARMLESS = /^ResizeObserver loop /;
// This Chromium lacks some sound formats that people's browsers have.
const SOUND = /^EncodingError\b/;
const NETWORK = /Failed to fetch|NetworkError|Load failed|ERR_(?:NETWORK|FAILED)|dynamically imported module|^(?:Event|Uncaught \(in promise\))$/i;
// Without one of these a game may be unable to run. Without a font or a picture it still runs.
const ESSENTIAL = new Set(['script', 'fetch', 'xhr', 'document']);

/** Calls `error(problem, fix)` and `warn(problem, fix)`. Returns true if trying again could help. */
export function judge(seen, { site, folder, seconds, error, warn }) {
  const local = (address) => (address.startsWith(folder) ? address.slice(folder.length) : address.startsWith(site) ? `/${address.slice(site.length)}` : new URL(address).pathname);
  let failures = 0;
  const fail = (problem, fix) => {
    failures++;
    error(problem, fix);
  };

  for (const [address, type] of seen.missing) {
    const name = local(address);
    if (type === 'optional') {
      warn(`An icon or other optional file is missing: ${name}`, 'The game still works. Ask Claude to remove the link or put the file inside the game.');
    } else if ((type === 'fetch' || type === 'xhr') && !looksLikeFile(name)) {
      warn(`The game asks a server for "${name}", but this site has no server.`, 'Online features such as shared high scores will not work.');
    } else {
      fail(`The game needs a file that is not there: ${name}`, FIX_MISSING);
    }
  }

  // Unanswered requests only matter if the game is stuck without them.
  const stuck = seen.blank !== null || seen.stopped === 'frozen';
  const outside = new Map(seen.outside);
  if (stuck) for (const [address, type] of seen.waitingFor) if (!outside.has(address)) outside.set(address, { type, reason: 'no answer' });
  const hosts = [...new Set([...outside.keys()].map((address) => new URL(address).host))].sort().join(', ');
  const essential = [...outside.values()].some(({ type }) => ESSENTIAL.has(type));

  const crashes = [];
  for (const item of seen.exceptions.values()) {
    if (HARMLESS.test(item.text) || (item.rejected && REFUSED.test(item.text))) continue;
    if (item.rejected && SOUND.test(item.text)) {
      warn('The check could not play one of the game\'s sounds.', 'Play the game and listen. If the sound works there, ignore this.');
      continue;
    }
    if (item.rejected && outside.size && NETWORK.test(item.text)) continue; // covered by the outside website
    if (!crashes.some(({ text }) => text === item.text)) crashes.push(item);
  }

  const outsideAtFault = essential && (crashes.length > 0 || seen.blank !== null || seen.stopped === 'frozen');
  if (outsideAtFault) {
    const first = crashes[0] ? ` It then stopped with: "${clean(crashes[0].text)}".` : ' It then showed nothing.';
    fail(
      `The game could not be tested, because it depends on another website that could not be reached: ${hosts}.${first}`,
      'The game itself may be fine. Try again later. If it keeps happening, ask Claude to put everything from that website inside the one HTML file.',
    );
  } else {
    if (outside.size) {
      warn(`Something from another website could not be loaded: ${hosts}. The game still ran without it.`, 'Look at the game to see whether anything is missing, such as a font or a picture.');
    }
    for (const { text, line, played } of crashes.slice(0, 3)) {
      fail(`The game has an error ${played ? 'after a few keys and clicks' : 'as it starts'}: "${clean(text)}"${line ? ` (line ${line})` : ''}.`, REPAIR);
    }
  }

  if (seen.leaving) {
    fail(`The game tries to send the player to another page as it starts: ${clean(seen.leaving)}`, 'Ask Claude to remove that, so the game stays on its own page.');
  }

  if (seen.stopped && !outsideAtFault) {
    const [problem, fix] = {
      frozen: ['The game froze: it stopped responding.', 'Ask Claude to look for something that repeats forever or does too much at once, then upload the corrected file.'],
      crashed: ['The game crashed the browser tab. It probably uses too much memory.', 'Ask Claude to make the game lighter, then upload the corrected file.'],
      left: ['The game replaces its own page with another one, which breaks the site\'s "Back to library" button.', 'Ask Claude to keep everything on one page.'],
      dialogs: ['The game keeps opening message boxes without end.', 'Ask Claude to show messages inside the game instead.'],
      popups: ['The game keeps opening new windows.', 'Ask Claude to remove whatever opens new windows.'],
      reloads: ['The game keeps reloading itself without end.', 'Ask Claude to find what reloads the page and remove it.'],
    }[seen.stopped];
    fail(problem, fix);
  }

  if (seen.blank && !failures) {
    fail(
      seen.blank === 'start'
        ? `The screen stays blank. Nothing appeared after ${seconds} seconds, some key presses and a click.`
        : 'The screen goes blank after a few key presses and a click, and stays blank.',
      'Open the file on your computer. If it is blank there too, ask Claude to fix it. If it works there, ask Claude why it shows nothing in Chrome.',
    );
  }
  return outsideAtFault || seen.stopped === 'frozen' || (seen.blank !== null && !crashes.length);
}
