import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { decide, readFacts } from '../../scripts/can-auto-publish.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/can-auto-publish.mjs', import.meta.url));
const REPO = 'someone/any-name';
const HEAD = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const MAIN = 'c'.repeat(40);

const file = (filename, status = 'added', more = {}) => ({ filename, status, sha: `id of ${filename}`, ...more });
const NEW_GAME = ['index.html', 'cover.svg', 'game.json'].map((name) => file(`games/cat-lander/${name}`));
const PATCH = ['index.html', 'game.json'].map((name) => file(`games/cat-lander/${name}`, 'modified'));

/** A pretend GitHub holding one good pull request, except for what a test changes. */
function github({ files = NEW_GAME, pull = {}, later = {}, reviews = [], run = {}, modes = {}, behind = 0, truncated = false } = {}) {
  const now = {
    number: 7,
    state: 'open',
    draft: false,
    mergeable: true,
    changed_files: files.length,
    head: { sha: HEAD, repo: { full_name: REPO } },
    base: { ref: 'main' },
    ...pull,
  };
  const present = files.filter(({ status }) => status !== 'removed');
  const tree = present.map(({ filename, sha }) => ({ path: filename, sha, mode: '100644', type: 'blob', ...modes[filename] }));
  const page = (items, query) => items.slice((query.get('page') - 1) * query.get('per_page'), query.get('page') * query.get('per_page'));
  return async (address) => {
    const { pathname, searchParams: query } = new URL(address, 'http://api/');
    switch (pathname) {
      case '/pulls': return page(query.get('base') === now.base.ref ? [{ number: 3, head: { sha: NEWER } }, now] : [], query);
      case '/pulls/7': return { ...now, ...later };
      case '/pulls/7/files': return page(files, query);
      case '/pulls/7/reviews': return page(reviews, query);
      case '/git/ref/heads/main': return { object: { sha: MAIN } };
      case `/git/trees/${HEAD}`: return { tree, truncated };
      case `/compare/${MAIN}...${HEAD}`: return { behind_by: behind };
      case '/actions/workflows/check.yml/runs':
        assert.equal(query.get('head_sha'), HEAD);
        return { workflow_runs: run ? [{ status: 'completed', conclusion: 'success', ...run }] : [] };
      default: throw new Error(`Unexpected request: ${address}`);
    }
  };
}

const judge = async (changes, more) => decide(await readFacts(github(changes), { repository: REPO, number: 7, head: HEAD, ...more }));

async function waits(changes, reason) {
  const result = await judge(changes);
  assert.equal(result.action, 'wait');
  assert.match(result.reasons.join(' '), reason);
}

test('a new game and a patch publish', async () => {
  assert.deepEqual(await judge(), { action: 'merge', reasons: [] });
  assert.equal((await judge({ files: PATCH })).action, 'merge');
  assert.equal((await judge({ files: [...NEW_GAME, file('games/dig2/game.json', 'modified')] })).action, 'merge');
});

test('anything besides game files waits', async (t) => {
  for (const name of [
    'site/home.js',
    '.github/workflows/check.yml',
    'games/readme.txt',
    'games/index.html',
    'games/cat-lander/sprite.png',
    'games/cat-lander/art/cover.svg',
    'games/Cat/index.html',
    'games/../index.html',
    'other/games/cat/index.html',
    'games/cat/index.html\n',
  ]) {
    await t.test(JSON.stringify(name), () => waits({ files: [...NEW_GAME, file(name)] }, /not one of a game's three files/));
  }
  const { reasons } = await judge({ files: [file('x\naction=merge')] });
  assert.doesNotMatch(reasons.join(), /\n/, 'a file name cannot add lines to the output');
});

test('deletions wait, for a whole game or one file', async () => {
  await waits({ files: NEW_GAME.map((entry) => ({ ...entry, status: 'removed' })) }, /deletes files of the game "cat-lander"/);
  await waits({ files: [...PATCH, file('games/dig/cover.svg', 'removed')] }, /deletes files of the game "dig"/);
});

test('renames wait, including into a game folder', async () => {
  await waits({ files: [file('games/puppy/index.html', 'renamed', { previous_filename: 'games/dog/index.html' })] }, /renames games\/dog\/index.html to games\/puppy\/index.html/);
  await waits({ files: [file('games/dog/index.html', 'renamed', { previous_filename: 'site/play.html' })] }, /renames site\/play.html/);
});

test('shortcuts, submodules and other odd entries wait', async (t) => {
  const page = 'games/cat-lander/index.html';
  for (const [name, entry] of Object.entries({
    symlink: { mode: '120000' },
    executable: { mode: '100755' },
    submodule: { mode: '160000', type: 'commit' },
    'different content': { sha: 'other' },
    missing: { path: 'elsewhere' },
  })) {
    await t.test(name, () => waits({ modes: { [page]: entry } }, /index.html is not an ordinary file/));
  }
  for (const status of ['changed', 'copied', 'something new']) {
    await t.test(status, () => waits({ files: [file(page, status)] }, /not an ordinary file/));
  }
});

test('every page of a long file list is read, and a cut-off list waits', async () => {
  const many = Array.from({ length: 250 }, (_, index) => file(`games/game-${index}/index.html`));
  assert.equal((await judge({ files: many })).action, 'merge');
  await waits({ files: [...many, file('site/home.js')] }, /site\/home.js/);
  await waits({ pull: { changed_files: 3001 } }, /too many files/);
  await waits({ truncated: true }, /too many files/);
  await waits({ files: [] }, /changes nothing/);
});

test('forks, drafts, other branches and closed pull requests wait', async () => {
  await waits({ pull: { head: { sha: HEAD, repo: { full_name: 'stranger/any-name' } } } }, /someone else's copy/);
  await waits({ pull: { head: { sha: HEAD, repo: null } } }, /someone else's copy/);
  await waits({ pull: { draft: true } }, /draft/);
  await waits({ pull: { base: { ref: 'other' } } }, /into "other"/);
  await waits({ pull: { state: 'closed' } }, /closed/);
  await waits({ pull: { mergeable: false } }, /clashes/);
  assert.equal((await judge({ pull: { mergeable: null } })).action, 'merge', 'GitHub has not worked it out yet');
});

test('changes that arrive after the checks wait, even while being judged', async () => {
  const moved = { head: { sha: NEWER, repo: { full_name: REPO } } };
  await waits({ pull: moved }, /New changes arrived/);
  await waits({ later: moved }, /New changes arrived/);
  await waits({ later: { draft: true } }, /draft/);
});

test('only a finished, passing check counts', async () => {
  await waits({ run: null }, /not finished/);
  await waits({ run: { status: 'in_progress', conclusion: null } }, /not finished/);
  for (const conclusion of ['failure', 'cancelled', 'skipped']) await waits({ run: { conclusion } }, /did not pass/);
});

test('a review asking for changes waits until that person approves or it is dismissed', async () => {
  const review = (state, id = 1) => ({ user: { id }, state });
  await waits({ reviews: [review('CHANGES_REQUESTED'), review('COMMENTED'), review('APPROVED', 2)] }, /asked for changes/);
  for (const state of ['APPROVED', 'DISMISSED']) {
    assert.equal((await judge({ reviews: [review('CHANGES_REQUESTED'), review(state)] })).action, 'merge');
  }
});

test('when main moved, it is checked again with exactly that main', async () => {
  assert.equal((await judge({ behind: 2 })).action, 'recheck');
  assert.equal((await judge({ behind: 2 }, { checkedMain: MAIN })).action, 'merge');
  assert.equal((await judge({ behind: 2 }, { checkedMain: NEWER })).action, 'recheck');
  await waits({ behind: 2, files: [file('site/home.js')] }, /site\/home.js/);
});

test('the pull request is found from the checked commit, or the commit from its number', async () => {
  const facts = await readFacts(github(), { repository: REPO, head: HEAD });
  assert.equal(facts.pull.number, 7);
  assert.equal((await readFacts(github(), { repository: REPO, number: 7 })).head, HEAD);
  assert.equal(await readFacts(github({ pull: { base: { ref: 'other' } } }), { repository: REPO, head: HEAD }), null);
});

test('the command writes its decision for the workflow, and fails if GitHub does', async (t) => {
  const get = github({ behind: 1 });
  let broken = false;
  const server = createServer(async (request, response) => {
    if (broken || request.headers.authorization !== 'Bearer secret') return response.writeHead(500).end();
    response.end(JSON.stringify(await get(request.url.replace(`/repos/${REPO}/`, ''))));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const folder = await mkdtemp(path.join(tmpdir(), 'free-play-publish-'));
  t.after(() => Promise.all([new Promise((resolve) => server.close(resolve)), rm(folder, { recursive: true })]));

  const output = path.join(folder, 'output');
  const env = { GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: REPO, GH_TOKEN: 'secret', GITHUB_OUTPUT: output, PULL: '', HEAD, CHECKED_MAIN: '' };
  const run = () => promisify(execFile)(process.execPath, [SCRIPT], { env });
  await run();
  const written = await readFile(output, 'utf8');
  assert.equal(written, `action=recheck\nreason=The site changed since the checks, so they run once more.\nnumber=7\nhead=${HEAD}\nmain=${MAIN}\n`);

  broken = true;
  await assert.rejects(run());
  assert.equal(await readFile(output, 'utf8'), written);
});
