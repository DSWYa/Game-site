// Collects problems for check and smoke, and words them for someone who does not program.

export class Report {
  errors = [];
  warnings = [];

  /** `game` is a slug, or null for a problem that is not about one game. */
  error(game, problem, fix) {
    this.#add(this.errors, { game, problem, fix });
  }

  warn(game, problem, fix) {
    this.#add(this.warnings, { game, problem, fix });
  }

  #add(list, item) {
    if (!list.some((other) => other.game === item.game && other.problem === item.problem)) list.push(item);
  }

  get ok() {
    return this.errors.length === 0;
  }
}

/** One line of safe text: uploaded games choose their own error messages and file names. */
export function clean(value, max = 200) {
  const line = String(value)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ')
    // GitHub Actions obeys "##[...]" and "::command::" in a log.
    .replace(/##\[/g, '# [')
    .replace(/::/g, ': :')
    .trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

/** `result` is what checkGames or smokeGames returned; `heading` is its first line. */
export function formatReport(result, heading) {
  const lines = [heading];
  const names = new Set([...result.errors, ...result.warnings].map((item) => item.game));
  const failed = new Set(result.errors.map((item) => item.game));
  // Failures last, where they are seen first in a terminal.
  for (const game of [...names].sort((a, b) => failed.has(a) - failed.has(b))) {
    lines.push('', `${failed.has(game) ? 'FAILED ' : 'WARNING'}  ${game === null ? 'the site as a whole' : clean(game, 80)}`);
    for (const [label, list] of [['Problem', result.errors], ['Warning', result.warnings]]) {
      for (const item of list.filter((entry) => entry.game === game)) {
        lines.push(`  ${label}: ${clean(item.problem, 500)}`, `  ${label === 'Problem' ? 'Fix' : 'Advice'}: ${clean(item.fix, 500)}`);
      }
    }
  }
  const bad = [...failed].filter((game) => game !== null).length;
  lines.push(
    '',
    result.ok
      ? `Passed.${result.warnings.length ? ' The warnings above do not stop publishing.' : ''}`
      : bad
        ? `Failed: ${count(bad, 'game')} to fix.`
        : 'Failed.',
  );
  return lines.join('\n');
}

export const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
