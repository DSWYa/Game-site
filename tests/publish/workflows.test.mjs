import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const FOLDER = new URL('../../.github/workflows/', import.meta.url);
const workflows = Object.fromEntries(
  await Promise.all((await readdir(FOLDER)).map(async (name) => [name, await readFile(new URL(name, FOLDER), 'utf8')])),
);

test('every action is pinned to a full commit, with its version beside it', () => {
  for (const [name, text] of Object.entries(workflows)) {
    for (const [, action] of text.matchAll(/\buses: (.+)/g)) {
      if (!action.startsWith('./')) assert.match(action, /^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${name}: ${action}`);
    }
  }
});

test('the workflows that run games can only read, and no checkout keeps its token', () => {
  for (const name of ['check.yml', 'check-site.yml']) {
    assert.match(workflows[name], /^permissions:\n  contents: read\n$/m);
    assert.doesNotMatch(workflows[name], /: write|secrets[.:]\w|github\.token/);
  }
  for (const [name, text] of Object.entries(workflows)) {
    assert.doesNotMatch(text, /pull_request_target/, name);
    const count = (pattern) => text.match(pattern)?.length ?? 0;
    assert.equal(count(/actions\/checkout@/g), count(/persist-credentials: false/g), name);
  }
});

test('the workflows that can write only ever check out main', () => {
  for (const name of ['auto-publish.yml', 'deploy.yml']) {
    const checkouts = workflows[name].split('actions/checkout@').slice(1);
    assert.ok(checkouts.length);
    for (const text of checkouts) assert.match(text, /^\S+ # \S+\n\s+with:\n\s+ref: main\n/, name);
  }
});

test('names that the workflows use to find each other match', () => {
  assert.match(workflows['check.yml'], /^name: Check$/m);
  assert.match(workflows['auto-publish.yml'], /workflows: \[Check\]/);
  for (const name of ['deploy.yml', 'auto-publish.yml']) {
    assert.ok(workflows['auto-publish.yml'].includes(`start ${name}`));
    assert.match(workflows[name], /^  workflow_dispatch:/m);
  }
});

test('a change to games opens only those games, so an old broken game cannot hold up a new one', () => {
  assert.match(workflows['check-site.yml'], /git diff --quiet HEAD\^1 HEAD -- \. ':\(exclude\)games'/);
  assert.match(workflows['check-site.yml'], /npm run smoke -- "\$\{games\[@\]\}"/);
});
