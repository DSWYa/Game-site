// The homepage: loads catalog.json, previews one game at a time and filters the row.
// Game details always go in through textContent or attributes, never as HTML.

const GENRES = ['Arcade', 'Puzzle', 'Racing', 'Sports', 'Strategy', 'Adventure', 'Word', 'Card', 'Other'];
const LABEL_DAYS = 14;
const SLOW = 1500; // say so when the catalogue takes longer than this
const HOVER_DELAY = 70; // lets the pointer cross other tiles on its way to Play

const $ = (id) => document.getElementById(id);
const page = {
  art: $('art'),
  genres: $('genres'),
  tools: $('tools'),
  players: $('players'),
  search: $('search'),
  preview: $('preview'),
  play: $('play'),
  message: $('message'),
  action: $('message-action'),
  shelf: $('shelf'),
  tiles: $('tiles'),
  before: $('before'),
  after: $('after'),
  count: $('count'),
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let games = []; // catalogue entries, each with its `tile` and `label`
let shown = []; // the ones that match the filters
let selected = null;
let genre = null;
let saving;

/* Dates */

/** Whole days since a YYYY-MM-DD date in the visitor's own time zone, or NaN. */
function daysSince(date) {
  const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date ?? '') ?? [];
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - new Date(year, month - 1, day)) / 86_400_000); // rounded for clock changes
}

/** "New", "Updated" or "". A date can be one day ahead, where it is still yesterday. */
function labelFor(game) {
  const recent = (date) => daysSince(date) >= -1 && daysSince(date) < LABEL_DAYS;
  if (recent(game.added)) return 'New';
  return recent(game.updated) ? 'Updated' : '';
}

/* Words */

function playersText({ min, max }) {
  if (min !== max) return `${min} to ${max} players`;
  return max === 1 ? '1 player' : `${max} players`;
}

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Lets the CSS shrink a title until its longest word fits. */
function setTitle(element, text) {
  element.textContent = text;
  element.style.setProperty('--longest', Math.max(...text.split(/[\s-]+/).map((word) => word.length), 6));
}

/* Preview */

function select(game) {
  if (game === selected) return;
  selected?.tile.removeAttribute('aria-current');
  selected = game;
  savePlaceSoon();
  if (!game) return showArt(null);

  game.tile.setAttribute('aria-current', 'true');
  document.documentElement.style.setProperty('--game', game.color);
  showArt(game);
  setTitle($('title'), game.title);
  $('line').textContent = game.line;
  $('genre').textContent = game.genre;
  $('player-count').textContent = playersText(game.players);
  $('news').hidden = !game.label;
  $('label').textContent = game.label;
  $('note').textContent = game.label === 'Updated' ? game.patchNote : '';
  page.play.href = playerAddress(game);
  page.play.setAttribute('aria-label', `Play ${game.title}`);
}

function showArt(game) {
  if (!game) return page.art.replaceChildren();
  const image = new Image();
  image.alt = '';
  image.fetchPriority = 'high';
  image.src = coverAddress(game);
  // The last artwork stays until the next has arrived, so a slow cover never leaves a gap.
  const previous = [...page.art.children].findLast((art) => art.complete && art.naturalWidth);
  if (!previous) return page.art.replaceChildren(image);
  page.art.replaceChildren(previous, image);
  const finish = () => previous.remove();
  image.decode().then(() => {
    if (reducedMotion.matches || !image.isConnected) return finish();
    image.animate({ opacity: [0, 1] }, 250).finished.then(finish, finish);
  }, finish);
}

const playerAddress = (game) => `play.html?game=${encodeURIComponent(game.slug)}`;

const coverAddress = (game) => `games/${encodeURIComponent(game.slug)}/cover.svg`;

function showMessage(title, text, actionText, action) {
  select(null);
  setTitle($('message-title'), title);
  $('message-text').textContent = text;
  page.action.textContent = actionText;
  page.action.onclick = action;
  page.action.hidden = false;
  page.preview.hidden = true;
  page.message.hidden = false;
}

/* Filters */

function applyFilters() {
  const words = plain(page.search.value).split(/\s+/).filter(Boolean);
  const players = page.players.value;
  shown = games.filter(
    (game) =>
      (!genre || game.genre === genre) &&
      (players === 'any' || (players === 'one' ? game.players.min <= 1 : game.players.max >= 2)) &&
      words.every((word) => game.text.includes(word)),
  );
  for (const game of games) game.item.hidden = !shown.includes(game);
  for (const button of page.genres.children) {
    button.setAttribute('aria-pressed', String((button.value || null) === genre));
  }
  page.players.classList.toggle('active', players !== 'any');

  if (shown.length) {
    select(shown.includes(selected) ? selected : shown[0]);
    page.message.hidden = true;
    page.preview.hidden = false;
    reveal(selected);
    page.count.textContent = shown.length === 1 ? '1 game' : `${shown.length} games`;
  } else {
    page.count.textContent = '';
    showMessage('No matches', describeNoMatches(players), 'Show all games', () => {
      clearFilters();
      page.genres.firstElementChild.focus();
    });
  }
  updateMore();
  savePlaceSoon();
}

function describeNoMatches(players) {
  const search = page.search.value.trim();
  let text = 'No games';
  if (genre) text += ` in ${genre}`;
  if (players !== 'any') text += players === 'one' ? ' for 1 player' : ' for 2 or more players';
  if (search) text += ` match “${search}”`;
  return `${text}. Change ${search ? 'your search' : 'a filter'}, or show all games.`;
}

function clearFilters() {
  genre = null;
  page.players.value = 'any';
  page.search.value = '';
  applyFilters();
}

function genreButton(name, value) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'genre';
  button.value = value;
  button.textContent = name;
  button.addEventListener('click', () => {
    genre = value || null;
    applyFilters();
  });
  return button;
}

/* Row */

function addTile(game) {
  const tile = document.createElement('a');
  tile.className = 'tile';
  tile.href = playerAddress(game);
  tile.draggable = false;
  tile.setAttribute('aria-label', `Play ${game.title}${game.label && `, ${game.label.toLowerCase()}`}`);
  tile.style.setProperty('--tile-color', game.color);
  const image = new Image();
  image.loading = 'lazy'; // must be set before the address
  image.alt = '';
  image.src = coverAddress(game);
  tile.append(image);
  if (game.label) {
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = game.label;
    tile.append(label);
  }
  game.tile = tile;
  game.item = document.createElement('li');
  game.item.append(tile);
  page.tiles.append(game.item);
}

const gameAt = (target) => shown.find((game) => game.tile === target.closest?.('.tile'));

/** Scroll the row, never the page, until a tile is clear of the arrows. */
function reveal(game) {
  const row = page.tiles.getBoundingClientRect();
  const tile = game.tile.getBoundingClientRect();
  const clear = parseFloat(getComputedStyle(page.tiles).scrollPaddingLeft);
  const left = tile.left - row.left - clear;
  const right = tile.right - row.right + clear;
  if (left < 0) page.tiles.scrollBy({ left });
  else if (right > 0) page.tiles.scrollBy({ left: right });
}

function moveTo(game) {
  game.tile.focus(); // focusin selects it
  reveal(game);
}

/** Show an arrow, and fade the edge, on each side that has more games. */
function updateMore() {
  const { scrollLeft, scrollWidth, clientWidth } = page.tiles;
  const before = scrollLeft > 4;
  const after = scrollLeft + clientWidth < scrollWidth - 4;
  page.before.hidden = !before;
  page.after.hidden = !after;
  page.shelf.classList.toggle('has-before', before);
  page.shelf.classList.toggle('has-after', after);
}

function listen() {
  page.search.addEventListener('input', applyFilters);
  page.players.addEventListener('change', applyFilters);
  page.tools.addEventListener('submit', (event) => {
    event.preventDefault();
    if (shown.length) moveTo(selected);
  });
  page.search.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' || !shown.length) return;
    event.preventDefault();
    moveTo(selected);
  });

  // Hover. Tiles that scroll under a still pointer are ignored.
  let timer;
  let last = '';
  page.tiles.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const position = `${event.screenX},${event.screenY}`;
    if (position === last) return;
    last = position;
    clearTimeout(timer);
    const game = gameAt(event.target);
    if (game && game !== selected) {
      timer = setTimeout(() => shown.includes(game) && select(game), HOVER_DELAY);
    }
  });
  page.tiles.addEventListener('pointerleave', () => clearTimeout(timer));

  page.tiles.addEventListener('focusin', (event) => {
    const game = gameAt(event.target);
    if (!game) return;
    clearTimeout(timer);
    select(game);
    // Not on a mouse press: moving the tile then would lose the click.
    if (event.target.matches(':focus-visible')) reveal(game);
  });

  // Touch: the first tap previews. A tap also focuses, so note the selection as the finger lands.
  let firstTap = null;
  page.tiles.addEventListener('pointerdown', (event) => {
    const game = gameAt(event.target);
    firstTap = event.pointerType !== 'mouse' && game !== selected ? game : null;
  });
  page.tiles.addEventListener('click', (event) => {
    const game = gameAt(event.target);
    if (game && game === firstTap) {
      event.preventDefault();
      select(game);
      reveal(game);
    }
    firstTap = null;
  });

  // Arrow keys browse from the row, from Play, or straight after arriving.
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !shown.length) return;
    const { target } = event;
    if (target !== document.body && target !== page.play && !page.shelf.contains(target)) return;
    const at = shown.indexOf(selected);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: shown.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    firstTap = null;
    moveTo(shown[Math.min(Math.max(to, 0), shown.length - 1)]);
  });

  const scrollRow = (direction) => page.tiles.scrollBy({ left: direction * page.tiles.clientWidth * 0.75 });
  page.before.addEventListener('click', () => scrollRow(-1));
  page.after.addEventListener('click', () => scrollRow(1));
  page.tiles.addEventListener('scroll', updateMore, { passive: true });
  page.tiles.addEventListener('scroll', savePlaceSoon, { passive: true });
  addEventListener('scroll', savePlaceSoon, { passive: true });
  document.addEventListener('click', (event) => event.target.closest?.('a') && savePlace());
  new ResizeObserver(updateMore).observe(page.tiles);
}

/* Coming back: the filters, game and scroll position live in this page's history entry. */

function savePlace() {
  clearTimeout(saving);
  if (!games.length) return;
  const place = {
    genre,
    players: page.players.value,
    search: page.search.value,
    game: selected?.slug,
    left: page.tiles.scrollLeft,
    top: scrollY,
  };
  history.replaceState(place, '');
}

/** Browsers limit how often history can change, so wait for a pause. */
function savePlaceSoon() {
  clearTimeout(saving);
  saving = setTimeout(savePlace, 300);
}

function restorePlace(place) {
  if (!place) return applyFilters();
  const button = [...page.genres.children].find(({ value }) => value && value === place.genre);
  genre = button?.value ?? null;
  page.players.value = place.players;
  page.search.value = place.search;
  select(games.find(({ slug }) => slug === place.game) ?? null);
  applyFilters();
  page.tiles.scrollTo({ left: place.left, behavior: 'instant' });
  if (button) page.genres.scrollLeft = button.offsetLeft - page.genres.clientWidth / 3;
  scrollTo({ top: place.top, behavior: 'instant' });
}

/* Start */

async function load() {
  let catalog;
  const slow = setTimeout(() => {
    if (page.action.hidden) setTitle($('message-title'), 'Loading games');
  }, SLOW);
  try {
    const response = await fetch('catalog.json', { cache: 'no-cache', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`catalog.json answered ${response.status}`);
    ({ games: catalog } = await response.json());
    if (!Array.isArray(catalog)) throw new Error('catalog.json has no list of games');
  } catch (error) {
    console.error(error);
    showMessage('Games did not load', 'Check your internet connection, then try again.', 'Try again', retry);
    return;
  } finally {
    clearTimeout(slow);
  }
  if (!catalog.length) {
    showMessage('No games yet', 'The first one is on its way. Check again in a little while.', 'Check again', retry);
    return;
  }

  games = catalog.map((game) => ({
    ...game,
    label: labelFor(game),
    text: plain([game.title, game.genre, game.line, playersText(game.players)].join(' ')),
  }));
  games.forEach(addTile);
  const used = GENRES.filter((name) => games.some((game) => game.genre === name));
  page.genres.replaceChildren(genreButton('All games', ''), ...used.map((name) => genreButton(name, name)));
  page.genres.hidden = page.tools.hidden = false;
  restorePlace(history.state);
}

async function retry() {
  page.action.disabled = true;
  page.action.textContent = 'Checking';
  await load();
  page.action.disabled = false;
  (games.length ? page.play : page.action).focus();
}

listen();
load();
