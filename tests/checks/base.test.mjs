import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { checkGames } from '../../scripts/check.mjs';
import { cautions, game, NOW, PAGE, problems, project, tempDir, write } from './helpers.mjs';

const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const git = (root, ...args) =>
  execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commit = (root) => {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'x');
};

const OLD = { updated: '2027-01-10', patchNote: 'First patch.' };
const NEW_PAGE = PAGE.replace('Game', 'Better game');

/** A repo with `files` on main and a branch checked out. */
async function repo(files) {
  const root = await project({ 'README.md': 'x', ...files });
  git(root, 'init', '-q', '-b', 'main');
  commit(root);
  git(root, 'checkout', '-q', '-b', 'work');
  return root;
}
const check = (root, options) => checkGames({ root, base: 'main', now: NOW, ...options });

/** Problems after changing game "g" from `before` to `after`. */
async function change(before, after) {
  const root = await repo(game('g', before));
  await write(root, game('g', after));
  const result = await check(root);
  return { errors: problems(result, 'g'), warnings: cautions(result, 'g'), changes: result.changes };
}
const one = (list, pattern) => {
  assert.equal(list.length, 1, list.join('\n'));
  assert.match(list[0], pattern);
};

test('accepts new games, patches and edited details', async () => {
  const root = await repo({ ...game('patched'), ...game('edited'), ...game('same') });
  await write(root, { ...game('patched', { page: NEW_PAGE, ...OLD }), ...game('edited', { line: 'New words.', color: '#123456' }), ...game('fresh') });
  const before = git(root, 'status', '--porcelain');
  const result = await check(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.changes, { added: ['fresh'], patched: ['patched'], edited: ['edited'], removed: [] });
  assert.equal(git(root, 'status', '--porcelain'), before);
  commit(root); // the same once committed
  assert.deepEqual((await check(root)).changes, result.changes);
});

test('works when the base has no games folder', async () => {
  const root = await repo({});
  await write(root, game('g'));
  const result = await check(root);
  assert.equal(result.ok, true);
  assert.deepEqual(result.changes.added, ['g']);
});

test('fails when a patch breaks the rules', async () => {
  one((await change({}, { page: NEW_PAGE })).errors, /no "updated" date/);
  one((await change({}, { page: NEW_PAGE, ...OLD, added: '2027-01-10' })).errors, /"added" changed/);
  one((await change({}, { added: '2027-01-10' })).errors, /"added" changed/);
  one((await change(OLD, { page: NEW_PAGE, ...OLD })).errors, /still 2027-01-10 and "patchNote" is the old one/);
  one((await change(OLD, { page: NEW_PAGE, updated: '2027-01-10', patchNote: 'Another.' })).errors, /still 2027-01-10/);
  one((await change(OLD, { page: NEW_PAGE, updated: '2027-01-09', patchNote: 'Another.' })).errors, /went back/);
  assert.deepEqual((await change(OLD, { page: NEW_PAGE, updated: '2027-01-19', patchNote: 'Another.' })).errors, []);
  one((await change(OLD, { page: NEW_PAGE, updated: '2027-01-19', patchNote: OLD.patchNote })).warnings, /same as for the last patch/);
});

test('allows a second patch on the same day only with a new note', async () => {
  const today = { updated: '2027-01-20', patchNote: 'Morning patch.' };
  assert.deepEqual((await change(today, { ...today, page: NEW_PAGE, patchNote: 'Evening patch.' })).errors, []);
  one((await change(today, { ...today, page: NEW_PAGE })).errors, /still 2027-01-20/);
});

test('warns when an update leaves the game file as it was', async () => {
  const { errors, warnings, changes } = await change({}, OLD);
  assert.deepEqual(errors, []);
  one(warnings, /index\.html is the same/);
  assert.deepEqual(changes.edited, ['g']);
});

test('fails when a game is deleted or renamed, unless allowed', async () => {
  const root = await repo({ ...game('cat'), ...game('dog', { page: NEW_PAGE }) });
  await rm(path.join(root, 'games/cat'), { recursive: true });
  await rename(path.join(root, 'games/dog'), path.join(root, 'games/puppy'));
  const result = await check(root);
  one(problems(result, 'cat'), /was deleted/);
  one(problems(result, 'dog'), /renamed to "puppy"/);
  assert.deepEqual(result.changes, { added: ['puppy'], patched: [], edited: [], removed: ['cat', 'dog'] });

  const partly = await check(root, { allowRemoved: ['cat'] });
  assert.deepEqual(partly.errors.map((item) => item.game), ['dog']);
  const allowed = await check(root, { allowRemoved: true });
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.changes.removed, ['cat', 'dog']);
});

test('compares with where the branch started, not with the latest main', async () => {
  const root = await repo(game('g'));
  await write(root, game('mine'));
  commit(root);
  git(root, 'checkout', '-q', 'main');
  await write(root, { ...game('theirs'), ...game('g', { page: NEW_PAGE, ...OLD }) });
  commit(root);
  git(root, 'checkout', '-q', 'work');
  const result = await check(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.changes, { added: ['mine'], patched: [], edited: [], removed: [] });
});

test('explains a base it cannot use', async () => {
  const root = await repo(game('g'));
  one(problems(await check(root, { base: '--all' }), null), /no saved version called "--all"/);

  await write(root, game('h'));
  commit(root);
  git(root, 'checkout', '-q', 'main');
  await write(root, game('i'));
  commit(root);
  const shallow = path.join(await tempDir(), 'clone');
  git(root, 'clone', '-q', '--depth=1', '--no-single-branch', `file://${root}`, shallow);
  const result = await check(shallow, { base: 'origin/work' });
  one(problems(result, null), /Could not find where/);
  assert.match(result.errors[0].fix, /fetch-depth: 0/);
  assert.equal(result.changes, null);
});
