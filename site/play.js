// Opens the game named in the address in a full-window frame. See docs/CONTRACT.md.
const IDLE = 2500; // the back button fades after this long
const LEAVE = 600; // or this long after the pointer moves away from it
const NEAR = 24; // pixels around the button that count as going for it
const ARM = 350; // a button that has just appeared ignores presses meant for the game under it

const $ = (id) => document.getElementById(id);
const back = $('back');
let frame;

$('retry').addEventListener('click', () => location.reload());
back.addEventListener('click', goBack);
start();

async function start() {
  const slug = new URLSearchParams(location.search).get('game');
  let games;
  try {
    const response = await fetch('catalog.json', { cache: 'no-cache', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`catalog.json: ${response.status}`);
    ({ games } = await response.json());
    if (!Array.isArray(games)) throw new Error('catalog.json has no games');
  } catch (error) {
    console.error(error);
    showMessage('The game did not load', 'Check your internet connection, then try again.', true);
    return;
  }
  const game = games.find((entry) => entry.slug === slug);
  if (game) play(game);
  else showMessage('Game not found', 'The link may be mistyped, or the game may have been taken down.');
}

function showMessage(title, text, canRetry = false) {
  document.title = `${title} | Free Play`;
  $('message-title').textContent = title;
  $('message-text').textContent = text;
  $('retry').hidden = !canRetry;
  back.hidden = true;
  $('message').hidden = false;
}

function play(game) {
  document.title = game.title;
  document.body.style.backgroundColor = game.color; // until the game paints

  frame = document.createElement('iframe');
  frame.className = 'game';
  frame.title = game.title;
  frame.allow = 'autoplay; gamepad; accelerometer; gyroscope; screen-wake-lock; clipboard-write';
  frame.allowFullscreen = true; // not in "allow" as well: browsers warn, and older ones only know this
  // storage-shim.js sends "gamestart" before any of the game's own code runs, on every load.
  // "load" repeats the work for pages that rewrite themselves, which drops listeners.
  frame.addEventListener('gamestart', attach);
  frame.addEventListener('load', attach);
  // Set before the frame joins the page: loading it then adds nothing to the browser's history.
  frame.src = `games/${game.slug}/index.html`;
  document.body.append(frame);
  frame.focus();

  document.addEventListener('pointermove', onPointer);
  document.addEventListener('pointerdown', onPointer);
  // If the page behind the game ends up with the keyboard, hand it back.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' && document.activeElement === document.body) focusGame();
  });
  back.addEventListener('blur', () => showBack());
  showBack();
  // Count the first showing from when the game appears, not from when it starts to download.
  frame.addEventListener('gamestart', () => showBack(), { once: true });
}

/** Listen inside the game's page, without ever changing what the game receives. */
function attach(event) {
  const game = frame.contentWindow;
  try {
    void game.document;
  } catch {
    return; // the game has left for another site
  }
  frame.style.backgroundColor = '#fff'; // what a page with no background of its own expects
  for (const type of ['pointermove', 'pointerdown']) {
    game.addEventListener(type, onPointer, { capture: true, passive: true });
  }
  // One press of the browser's Back must leave the game, so the game may not add history entries.
  game.History.prototype.pushState = function pushState(...args) {
    return this.replaceState(...args);
  };
  game.navigation?.addEventListener('navigate', replaceEntry);
  if (document.activeElement === back) return;
  focusGame();
  // Browsers skip "autofocus" when the frame already has the keyboard, so do it for them.
  if (event.type === 'load' && game.document.activeElement === game.document.body) {
    game.document.querySelector('[autofocus]')?.focus();
  }
}

function replaceEntry(event) {
  if (event.navigationType !== 'push' || !event.cancelable || event.formData || event.downloadRequest != null) return;
  event.preventDefault();
  this.navigate(event.destination.url, { history: 'replace' });
}

function focusGame() {
  frame.contentWindow.focus();
}

// The button shows once on opening. After that it comes back only when the pointer goes to its
// corner, or a finger taps there, so games steered by mouse or touch keep the whole window.
let lastPlace;
let wasNear = false;
function onPointer(event) {
  const press = event.type === 'pointerdown';
  if (press) {
    // Games often cancel presses, which would also stop the browser from moving focus.
    if (event.view !== window && document.activeElement !== frame) focusGame();
  } else {
    if (event.pointerType === 'touch') return; // a drag; the touch itself already counted
    if (event.buttons) return; // dragging or drawing, not going for the button
    if (event.view.document.pointerLockElement) return; // steering, with no pointer on screen
    // Browsers also report movement when the page moves under a still mouse.
    const place = `${event.screenX},${event.screenY}`;
    if (place === lastPlace) return;
    lastPlace = place;
  }
  const { right, bottom } = back.getBoundingClientRect();
  const near = event.clientX < right + NEAR && event.clientY < bottom + NEAR;
  if (near) showBack(press);
  else if (wasNear) hideAfter(LEAVE);
  wasNear = near;
}

let idleTimer;
let armTimer;
/** `press`: the game has just been pressed here, so give it time for another before taking over. */
function showBack(press = false) {
  if (!back.classList.contains('is-visible') || (press && !back.classList.contains('is-armed'))) {
    back.classList.add('is-visible');
    clearTimeout(armTimer);
    armTimer = setTimeout(() => back.classList.add('is-armed'), ARM);
  }
  hideAfter(IDLE);
}

function hideAfter(delay) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    clearTimeout(armTimer);
    back.classList.remove('is-visible', 'is-armed');
  }, delay);
}

/** Step back to the library the player came from, keeping its place. Otherwise follow the link. */
function goBack(event) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const library = new URL(back.href);
  const from = document.referrer && new URL(document.referrer);
  const fromLibrary =
    from && from.origin === library.origin && [library.pathname, new URL('.', library).pathname].includes(from.pathname);
  if (!fromLibrary || history.length < 2) return;
  event.preventDefault();
  history.back();
  // Still here: the step back was not to the library.
  const fallback = setTimeout(() => location.replace(library), 1000);
  addEventListener('pagehide', () => clearTimeout(fallback), { once: true });
}
