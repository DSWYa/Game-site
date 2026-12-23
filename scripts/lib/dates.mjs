const DAY = 24 * 60 * 60 * 1000;

/** True for a real calendar day written YYYY-MM-DD. */
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

const shift = (now, days) => new Date(now.getTime() + days * DAY).toISOString().slice(0, 10);

/** The latest day it can be anywhere on Earth at `now`: somewhere may already be on tomorrow's date. */
export const latestToday = (now) => shift(now, 1);

/** The earliest day it can still be anywhere on Earth at `now`. */
export const earliestToday = (now) => shift(now, -1);
