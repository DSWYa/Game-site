// The rules for game.json. See "A game" in docs/CONTRACT.md.
import { contrastWithWhite, darkenTo } from './color.mjs';
import { isDate, latestToday } from './dates.mjs';

export const GENRES = ['Arcade', 'Puzzle', 'Racing', 'Sports', 'Strategy', 'Adventure', 'Word', 'Card', 'Other'];
const FIELDS = ['title', 'line', 'genre', 'players', 'color', 'added', 'featured', 'updated', 'patchNote'];
const CONTRAST = 4.5;

const length = (text) => [...text].length;
const show = (value) => (value === undefined ? 'missing' : JSON.stringify(value));

/** Calls `error(problem, fix)` and `warn(problem, fix)` for whatever is wrong with a parsed game.json. */
export function checkDetails(details, { now, error, warn }) {
  if (details === null || typeof details !== 'object' || Array.isArray(details)) {
    error('game.json does not hold a list of details.', 'It must start with { and end with }, like the example in docs/CONTRACT.md.');
    return;
  }

  const text = (name, max) => {
    const value = details[name];
    if (typeof value !== 'string' || !value.trim()) {
      error(`"${name}" in game.json is ${value === undefined ? 'missing' : 'empty or not text'}.`, `Add "${name}" as text in quotes.`);
    } else if (/\p{Cc}/u.test(value)) {
      error(`"${name}" in game.json contains a line break or a hidden character.`, `Write "${name}" on one line.`);
    } else if (max && length(value) > max) {
      error(`"${name}" in game.json is ${length(value)} characters long. The limit is ${max}.`, `Shorten "${name}" by at least ${length(value) - max}.`);
    }
  };

  const date = (name) => {
    const value = details[name];
    if (!isDate(value)) {
      error(`"${name}" in game.json is ${show(value)}, which is not a real date.`, 'Write it as year-month-day, like "2026-12-23".');
    } else if (value > latestToday(now)) {
      error(`"${name}" in game.json is ${value}, which is in the future.`, `Use today's date, or the day it really happened.`);
    } else {
      return true;
    }
    return false;
  };

  text('title');
  text('line', 90);

  if (!GENRES.includes(details.genre)) {
    error(`"genre" in game.json is ${show(details.genre)}, which is not one of the site's genres.`, `Use one of: ${GENRES.join(', ')}.`);
  }

  const { min, max } = details.players ?? {};
  if (!(Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min)) {
    error(
      '"players" in game.json is missing or does not make sense.',
      'Give the fewest and most players as whole numbers, like { "min": 1, "max": 2 }. The first cannot be larger than the second.',
    );
  }

  if (typeof details.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(details.color)) {
    error(`"color" in game.json is ${show(details.color)}, which is not a colour code.`, 'Write it as # and six digits or letters a to f, like "#27245c".');
  } else {
    const ratio = contrastWithWhite(details.color);
    if (ratio < CONTRAST) {
      error(
        `"color" ${details.color} is too light: white text on it is hard to read (contrast ${(Math.floor(ratio * 10) / 10).toFixed(1)}, needs ${CONTRAST}).`,
        `Use a darker colour, such as ${darkenTo(details.color, CONTRAST)}.`,
      );
    }
  }

  const added = date('added');

  if (details.featured !== undefined && !(Number.isInteger(details.featured) && details.featured >= 1)) {
    error(`"featured" in game.json is ${show(details.featured)}, which is not a place in the row.`, 'Use a whole number (1 comes first), or remove it.');
  }

  const patched = details.updated !== undefined;
  if (patched !== (details.patchNote !== undefined)) {
    error(
      `game.json has "${patched ? 'updated' : 'patchNote'}" but not "${patched ? 'patchNote' : 'updated'}". They always go together.`,
      patched ? 'Add "patchNote" saying what changed.' : 'Add "updated" with the date of the patch.',
    );
  }
  if (patched && date('updated') && added && details.updated < details.added) {
    error(`"updated" (${details.updated}) is earlier than "added" (${details.added}).`, 'Set "updated" to the date of the patch.');
  }
  if (details.patchNote !== undefined) text('patchNote', 100);

  for (const name of Object.keys(details)) {
    if (FIELDS.includes(name)) continue;
    const meant = FIELDS.find((field) => field.toLowerCase() === name.toLowerCase());
    warn(
      `game.json has a detail the site does not use: "${name}".`,
      meant ? `Did you mean "${meant}"? Capital letters matter.` : 'Check it for a spelling mistake, or remove it.',
    );
  }
}
