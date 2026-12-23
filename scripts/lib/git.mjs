// Reads games/ as it was where this work branched off, without touching the working tree.
import { execFile } from 'node:child_process';

function git(root, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['-C', root, ...args], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }));
      else resolve(stdout);
    });
    child.stdin.on('error', () => {}); // git may exit without reading it
    child.stdin.end(input);
  });
}

/** A base that cannot be read. `message` is the problem and `fix` the way out. */
export class BaseError extends Error {
  constructor(problem, fix) {
    super(problem);
    this.fix = fix;
  }
}

/**
 * Returns `{ commit, games }`: the merge base of `ref` and HEAD, and a Map from each slug there to
 * `{ page, details }`. `page` is the git id of index.html; `details` is the parsed game.json, or
 * null if it could not be parsed.
 */
export async function readBase(root, ref) {
  let tip;
  try {
    tip = (await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`])).trim();
  } catch (error) {
    if (error.code === 'ENOENT') throw new BaseError('Git is not installed, so patches cannot be compared.', 'Install Git and try again.');
    throw new BaseError(
      `There is no saved version called "${ref}" to compare with.${error.stderr?.trim() ? ` Git says: ${error.stderr.trim()}` : ''}`,
      'Check the name after --base. If it is a branch on GitHub, run "git fetch" first and use "origin/main".',
    );
  }

  let commit;
  try {
    commit = (await git(root, ['merge-base', tip, 'HEAD'])).split('\n')[0];
  } catch {
    throw new BaseError(
      `Could not find where this work branched off from "${ref}".`,
      'The history is probably incomplete. In GitHub Actions, set "fetch-depth: 0" on the checkout step; elsewhere, run "git fetch --unshallow".',
    );
  }

  const games = new Map();
  const files = new Map();
  for (const entry of (await git(root, ['ls-tree', '-r', '-z', commit, '--', './games/'])).split('\0').filter(Boolean)) {
    const [, id, name] = /^\d+ \w+ (\w+)\t([^]*)$/.exec(entry);
    const [, slug, file] = /^games\/([^/]+)\/(index\.html|game\.json)$/.exec(name) ?? [];
    if (slug) files.set(slug, { ...files.get(slug), [file]: id });
  }
  for (const [slug, ids] of files) {
    let details = null;
    if (ids['game.json']) {
      try {
        details = JSON.parse(await git(root, ['cat-file', 'blob', ids['game.json']]));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    games.set(slug, { page: ids['index.html'], details: details && typeof details === 'object' ? details : null });
  }
  return { commit, games };
}

/** Git's id for each file as it is on disk now, in order, after the repo's line-ending rules. */
export async function currentIds(root, paths) {
  if (!paths.length) return [];
  return (await git(root, ['hash-object', '--stdin-paths'], `${paths.join('\n')}\n`)).trim().split('\n');
}
