// Opens one game in Chromium, plays it briefly and records what happened. Games are untrusted:
// nothing here waits on a game without a limit, and a game cannot leave its own page.
import { decodePng, isBlank } from './png.mjs';

export const TIMING = {
  total: 45_000, // longest one game may take
  answer: 15_000, // longest a game may leave the browser unable to respond
  blank: 20_000, // longest a game may show nothing before it counts as blank
  blankAfterPlay: 8_000, // the same, once it has shown something
  prod: [4_000, 9_000], // when to press keys on a game that shows nothing
  settle: 700,
};
const VIEWPORT = { width: 1280, height: 720 };
const LIMITS = { dialogs: 20, popups: 10, reloads: 8 };
const RELOADS = { quiet: 1_500, longest: 10_000 }; // milliseconds without a reload, and to wait for that
const KEYS = ['Enter', 'Space', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'w', 'a', 's', 'd'];

/** Ends play early with a verdict: 'frozen', 'crashed', 'left', 'dialogs', 'popups' or 'reloads'. */
class Stop extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function within(promise, ms, reason = 'frozen') {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Stop(reason)), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Play the game at `url`. `site` is the served root, ending in "/".
 * Resolves to `{ stopped, blank, exceptions, missing, outside, waitingFor, leaving }`; see judge.mjs.
 */
export async function play(browser, url, site, timing = TIMING) {
  const seen = {
    stopped: null, // a Stop reason
    blank: null, // 'start' or 'play'
    exceptions: new Map(), // id -> { text, line, rejected, played }
    missing: new Map(), // address -> resource type
    outside: new Map(), // address -> { type, reason }
    waitingFor: new Map(), // outside addresses with no answer yet -> type
    leaving: null, // address of a page the game tried to open by itself
  };
  const context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: false, serviceWorkers: 'block' });
  try {
    let stop;
    const stopped = new Promise((_, reject) => { stop = (reason) => reject(new Stop(reason)); });
    stopped.catch(() => {});
    const playing = visit({ context, url, site, seen, timing, stop });
    playing.catch(() => {}); // it may still fail after the race is over
    await within(Promise.race([playing, stopped]), timing.total);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    seen.stopped = error.reason;
  } finally {
    await within(context.close(), 5_000).catch(() => {});
  }
  return seen;
}

async function visit({ context, url, site, seen, timing, stop }) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const home = new URL(url);
  const counts = { dialogs: 0, popups: 0, reloads: 0 };
  const tally = (name) => { if (++counts[name] > LIMITS[name]) stop(name); };
  let played = false;
  const isHome = (address) => address.origin === home.origin && address.pathname === home.pathname;

  // The player page shows games in a frame, where these do nothing. Opened directly they could end the check.
  await context.addInitScript(() => { window.close = () => {}; window.print = () => {}; });

  page.on('crash', () => stop('crashed'));
  context.browser().once('disconnected', () => stop('crashed'));
  page.on('dialog', (dialog) => {
    dialog.accept(dialog.type() === 'prompt' ? dialog.defaultValue() || 'Player' : undefined).catch(() => {});
    tally('dialogs');
  });
  // Links and redirects are stopped below, but a game can also open a page it made itself.
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() && !/^(?:https?:|about:)/.test(frame.url())) stop('left');
  });
  context.on('page', (popup) => {
    popup.close().catch(() => {});
    tally('popups');
  });

  const isOptional = (request) => request.resourceType() === 'manifest' || /\.ico$|icon[^/]*$/i.test(new URL(request.url()).pathname);
  const isMissing = async (address) => {
    const response = await fetch(address, { method: 'HEAD', redirect: 'manual' }).catch(() => null);
    return response?.status === 404;
  };

  await context.route('**/*', async (route) => {
    try {
      const request = route.request();
      const address = new URL(request.url());
      if (request.isNavigationRequest()) {
        let frame = null;
        try { frame = request.frame(); } catch { /* A window that is still opening. */ }
        if (frame !== page.mainFrame() && !frame?.parentFrame()) return await route.abort();
        if (frame === page.mainFrame()) {
          if (isHome(address)) {
            tally('reloads');
            return await route.continue();
          }
          if (address.origin === home.origin && (await isMissing(address))) seen.missing.set(address.href, 'document');
          else if (!played) seen.leaving ??= address.href;
          return await route.fulfill({ status: 204 }); // the browser stays where it is
        }
      }
      if (address.origin === home.origin) return await route.continue();
      if (isPrivate(address.hostname)) {
        seen.outside.set(address.href, { type: request.resourceType(), reason: 'private' });
        return await route.abort('blockedbyclient');
      }
      seen.waitingFor.set(address.href, request.resourceType());
      await route.continue();
    } catch { /* The page went away while the request was being handled. */ }
  });

  page.on('response', (response) => {
    const request = response.request();
    const address = new URL(request.url());
    seen.waitingFor.delete(address.href);
    if (response.status() < 400) return;
    if (address.origin !== home.origin) {
      seen.outside.set(address.href, { type: request.resourceType(), reason: `error ${response.status()}` });
    } else if (address.href !== new URL('storage-shim.js', site).href && address.pathname !== '/favicon.ico') {
      seen.missing.set(address.href, isOptional(request) ? 'optional' : request.resourceType());
    }
  });
  page.on('requestfailed', (request) => {
    seen.waitingFor.delete(request.url());
    const reason = request.failure()?.errorText ?? '';
    if (reason === 'net::ERR_ABORTED' || !/^https?:/.test(request.url())) return; // cancelled by the game
    if (new URL(request.url()).origin !== home.origin && !seen.outside.has(request.url())) {
      seen.outside.set(request.url(), { type: request.resourceType(), reason });
    }
  });

  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails: details }) => {
    if (seen.exceptions.size >= 50) return;
    const { exception, text = '' } = details;
    seen.exceptions.set(details.exceptionId, {
      text: exception?.description?.split('\n')[0] || (exception?.value !== undefined ? String(exception.value) : text),
      line: details.url === url || details.url === '' ? details.lineNumber + 1 : null,
      rejected: text.includes('(in promise)'),
      played,
    });
  });
  // A promise that failed and was dealt with a moment later.
  cdp.on('Runtime.exceptionRevoked', ({ exceptionId }) => seen.exceptions.delete(exceptionId));
  await cdp.send('Runtime.enable');

  // While a page is reloading, commands to it can fail. That says nothing about the game.
  const unlessBusy = async (action, otherwise) => {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Stop) throw error;
      return otherwise;
    }
  };
  const answers = () => within(cdp.send('Runtime.evaluate', { expression: '1' }), timing.answer);
  let lost = 0; // time spent on pictures that never came
  const showsNothing = () => unlessBusy(async () => {
    await answers();
    let picture;
    try {
      picture = await within(cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }), timing.answer);
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      // Chromium sometimes loses a picture when the page reloads. The game froze only if it does not answer either.
      await answers();
      lost += timing.answer;
      return true;
    }
    return isBlank(decodePng(Buffer.from(picture.data, 'base64')));
  }, true);
  const press = (keys) => unlessBusy(async () => {
    played = true;
    await within(pressStart(page), timing.answer);
    await within(page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height / 2), timing.answer);
    for (const key of keys) {
      counts.reloads = 0; // "Press any key to restart" may reload each time
      await within(page.keyboard.press(key, { delay: 40 }), timing.answer);
      await sleep(40);
    }
  });
  /** Wait for something to look at, pressing keys now and then. False if nothing ever shows. */
  const waitForPicture = async (limit, prods) => {
    const start = Date.now() - lost;
    const left = [...prods];
    for (;;) {
      if (!(await showsNothing())) return true;
      const waited = Date.now() - start - lost;
      if (waited >= limit) return false;
      // After a crash nothing more is likely to appear.
      if (waited >= limit / 4 && [...seen.exceptions.values()].some((item) => !item.rejected)) return false;
      if (waited >= left[0]) {
        left.shift();
        await press(KEYS.slice(0, 2));
      }
      await sleep(400);
    }
  };

  /** A game may reload once, but not keep going. Slow computers reload slowly, so wait for it to stop. */
  const settle = async () => {
    await sleep(timing.settle);
    if (counts.reloads < 2) return;
    const start = Date.now();
    let count = counts.reloads;
    let quietSince = start;
    while (Date.now() - quietSince < RELOADS.quiet) {
      if (Date.now() - start > RELOADS.longest) throw new Stop('reloads');
      await sleep(100);
      if (counts.reloads !== count) {
        count = counts.reloads;
        quietSince = Date.now();
      }
    }
  };

  await unlessBusy(() => page.goto(url, { waitUntil: 'commit', timeout: timing.total }));
  if (!(await waitForPicture(timing.blank, timing.prod))) {
    seen.blank = 'start';
    return;
  }
  await settle();
  await press(KEYS);
  await settle();
  if (!(await waitForPicture(timing.blankAfterPlay, [timing.blankAfterPlay / 3]))) seen.blank = 'play';
}

/** Click whatever says something like "Start" or "Tap to play", if anything does. */
async function pressStart(page) {
  const label = page
    .getByText(/^\W*(?:start|play|begin|new game|go|tap|click|continue)\b.{0,16}$/i)
    .filter({ visible: true })
    .first();
  try {
    if (await label.count()) await label.click({ timeout: 1_000, noWaitAfter: true });
  } catch { /* It moved, was covered or was disabled. The click and the keys still follow. */ }
}

function isPrivate(host) {
  return (
    /^(?:localhost|.*\.(?:localhost|local|internal)|127\..*|10\..*|192\.168\..*|169\.254\..*|0\.0\.0\.0)$/.test(host) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith('[')
  );
}
