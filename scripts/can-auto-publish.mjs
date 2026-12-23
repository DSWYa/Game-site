// Decides whether a pull request may go live without the owner. It only reads from GitHub and never
// merges anything. .github/workflows/auto-publish.yml runs the copy on main, so a pull request cannot
// change the rules it is judged by.
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const MAIN = 'main';
const CHECK = 'check.yml';
const GAME_FILE = /^games\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(?:index\.html|cover\.svg|game\.json)$/;

/**
 * Judge the facts from readFacts. Resolves to `{ action, reasons }`:
 * - `merge`: publish `facts.head` now.
 * - `recheck`: allowed, but main may have moved since the checks, so check the two together first.
 * - `wait`: leave it. `reasons` says why, in words for the owner.
 */
export function decide(facts) {
  const { repository, pull, head, files, tree, reviews, run, main, behind, checkedMain } = facts;
  const wait = (...reasons) => ({ action: 'wait', reasons });

  if (pull.state !== 'open') return wait('It is already closed.');
  if (pull.head.sha !== head) return wait('New changes arrived after these checks. They are being checked now.');

  const reasons = [];
  if (pull.head.repo?.full_name !== repository) reasons.push('It comes from someone else\'s copy of this site.');
  if (pull.base.ref !== MAIN) reasons.push(`It goes into "${clean(pull.base.ref)}" instead of ${MAIN}.`);
  if (pull.draft !== false) reasons.push('It is a draft. Mark it "Ready for review" to publish it.');
  if (changesRequested(reviews)) reasons.push('A review asked for changes.');
  reasons.push(...judgeFiles(pull, files, tree));
  if (reasons.length) return wait(...reasons);

  if (run?.status !== 'completed') return wait('The checks have not finished.');
  if (run.conclusion !== 'success') return wait('The checks did not pass.');
  if (pull.mergeable === false) return wait('It clashes with a newer change on the site. Ask Claude to bring it up to date.');

  // The checks saw this pull request together with main as it was then. If it already contains all of
  // today's main, that was the same content. Otherwise the pair needs checking again.
  if (behind === 0 || (checkedMain && checkedMain === main)) return { action: 'merge', reasons: [] };
  return { action: 'recheck', reasons: ['The site changed since the checks, so they run once more.'] };
}

function judgeFiles(pull, files, tree) {
  if (!files.length) return ['It changes nothing.'];
  // GitHub lists at most 3,000 files. Never judge part of a change.
  if (files.length !== pull.changed_files || tree.truncated !== false) return ['It changes too many files to check safely.'];

  const entries = new Map(tree.tree.map((entry) => [entry.path, entry]));
  const reasons = new Set();
  for (const file of files) {
    const name = clean(file.filename);
    const [, slug] = GAME_FILE.exec(file.filename) ?? [];
    if (file.status === 'removed') {
      reasons.add(slug ? `It deletes files of the game "${slug}".` : `It deletes ${name}.`);
    } else if (file.status === 'renamed' || file.previous_filename !== undefined) {
      reasons.add(`It renames ${clean(file.previous_filename)} to ${name}.`);
    } else if (!slug) {
      reasons.add(`It changes ${name}, which is not one of a game's three files.`);
    } else {
      const entry = entries.get(file.filename);
      const ordinary = entry?.type === 'blob' && entry.mode === '100644' && entry.sha === file.sha;
      if (!ordinary || (file.status !== 'added' && file.status !== 'modified')) reasons.add(`${name} is not an ordinary file.`);
    }
  }
  return [...reasons];
}

/** True if anyone's latest verdict is "Request changes". Plain comments do not replace a verdict. */
function changesRequested(reviews) {
  const verdicts = new Map();
  for (const { user, state } of reviews) {
    if (state !== 'COMMENTED' && state !== 'PENDING') verdicts.set(user?.id, state);
  }
  return [...verdicts.values()].includes('CHANGES_REQUESTED');
}

/** File and branch names come from the pull request, so keep them short and on one line. */
function clean(text) {
  const line = String(text).replace(/[^\x20-\x7e]/g, '?');
  return line.length > 80 ? `${line.slice(0, 77)}...` : line;
}

/**
 * Read everything `decide` needs. `get(path)` fetches JSON from this repository's part of the API.
 * `head` is the commit that was checked. `number` is found from it if missing, or gives it if known.
 * Resolves to null if no open pull request into main ends in that commit.
 */
export async function readFacts(get, { repository, number, head, checkedMain }) {
  if (!number) number = (await all(get, `pulls?state=open&base=${MAIN}`)).find((pull) => pull.head.sha === head)?.number;
  if (!number) return null;

  head ||= (await get(`pulls/${number}`)).head.sha;
  const main = (await get(`git/ref/heads/${MAIN}`)).object.sha;
  const [files, reviews, tree, runs, comparison] = await Promise.all([
    all(get, `pulls/${number}/files`),
    all(get, `pulls/${number}/reviews`),
    get(`git/trees/${head}?recursive=1`),
    get(`actions/workflows/${CHECK}/runs?event=pull_request&head_sha=${head}&per_page=1`),
    get(`compare/${main}...${head}?per_page=1`),
  ]);
  // Read last: if the head is still the checked one, the file list above belongs to it.
  const pull = await get(`pulls/${number}`);
  return { repository, pull, head, files, tree, reviews, run: runs.workflow_runs[0], main, behind: comparison.behind_by, checkedMain };
}

async function all(get, path) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

function connect({ GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN }) {
  return async (path) => {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${GH_TOKEN}`, 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
    return response.json();
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process;
  const facts = await readFacts(connect(env), {
    repository: env.GITHUB_REPOSITORY,
    number: env.PULL,
    head: env.HEAD,
    checkedMain: env.CHECKED_MAIN,
  });
  const { action, reasons } = facts ? decide(facts) : { action: 'wait', reasons: ['No open pull request ends in this commit.'] };
  const reason = reasons.join(' ');
  console.log(`${action}${reason && `: ${reason}`}`);
  if (env.GITHUB_OUTPUT) {
    const outputs = { action, reason, number: facts?.pull.number ?? '', head: facts?.head ?? '', main: facts?.main ?? '' };
    await appendFile(env.GITHUB_OUTPUT, Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`).join(''));
  }
}
