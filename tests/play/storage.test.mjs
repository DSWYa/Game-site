import assert from 'node:assert/strict';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openGame, startSite } from './helpers.mjs';

const GAMES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../games');
const blank = '<!doctype html><title>Blank</title><body></body>';
const events = `<!doctype html><script>
window.seen = [];
const note = (how) => (e) => seen.push([how, e.key, e.oldValue, e.newValue, e.storageArea === localStorage]);
addEventListener('storage', note('listener'), true);
window.onstorage = note('property');
</script>`;

let site;
before(async () => {
  site = await startSite({ one: blank, two: blank, events, other: blank });
});
after(() => site?.close());

async function withVisitor(run) {
  const context = await site.visitor();
  try {
    await run(context, await context.newPage());
  } finally {
    await context.close();
  }
}

// Two small games in the usual style: read the best score at start, save a better one.
const scoring = (version, points) => `<!doctype html><title>${version}</title><p id="best"></p><script>
let best = Number(localStorage.getItem('highscore')) || 0;
const show = () => { document.querySelector('#best').textContent = best; };
addEventListener('keydown', (e) => { if (e.key === ' ') { best += ${points}; localStorage.setItem('highscore', best); show(); } });
show();
</script>`;

test('two games saving "highscore" keep separate scores', async () => {
  await site.setGame('one', scoring('one', 10));
  await site.setGame('two', scoring('two', 7));
  await site.build();
  await withVisitor(async (context, page) => {
    await openGame(page, site, 'one');
    await page.keyboard.press('Space');
    let game = await openGame(page, site, 'two');
    assert.equal(await game.textContent('#best'), '0');
    await page.keyboard.press('Space');
    game = await openGame(page, site, 'one');
    assert.equal(await game.textContent('#best'), '10');
    game = await openGame(page, site, 'two');
    assert.equal(await game.textContent('#best'), '7');
    assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), {
      'game:one:highscore': '10',
      'game:two:highscore': '7',
    });
  });
});

test('a save survives a patch that replaces index.html', async () => {
  await site.setGame('one', scoring('before', 10));
  await site.build();
  await withVisitor(async (context, page) => {
    await openGame(page, site, 'one');
    await page.keyboard.press('Space');

    await site.setGame('one', scoring('after', 100), { updated: '2026-12-20', patchNote: 'Bigger scores.' });
    await site.build();

    const game = await openGame(page, site, 'one');
    assert.equal(await game.title(), 'after');
    assert.equal(await game.textContent('#best'), '10');
  });
});

test('the sample games keep separate high scores', async (t) => {
  const slugs = ['sample-cat-lander', 'sample-deep-dig'];
  try {
    for (const slug of slugs) await cp(path.join(GAMES, slug), path.join(site.root, 'games', slug), { recursive: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return t.skip('the sample games have been removed'); // expected once real games arrive
  }
  await site.build();
  await withVisitor(async (context, page) => {
    // setScore is the samples' own scoring function, so this is their own save code running.
    let game = await openGame(page, site, slugs[0]);
    await game.evaluate('setScore(5)');
    game = await openGame(page, site, slugs[1]);
    assert.equal(await game.textContent('#best'), '0');
    await game.evaluate('setScore(9)');
    game = await openGame(page, site, slugs[0]);
    assert.equal(await game.textContent('#best'), '5');
  });
});

/**
 * Everything a game might do to a storage object. Runs in the page and returns plain results.
 * One known difference is left out: Chromium's Object.keys() also lists a save called "getItem" or
 * another built-in name, though the object denies owning it. A stand-in cannot do both.
 */
function exercise(name) {
  'use strict';
  const s = window[name];
  const out = {};
  const attempt = (label, run) => {
    try {
      const value = run();
      out[label] = value === undefined ? 'undefined' : value;
    } catch (error) {
      out[label] = `threw ${error.name}`;
    }
  };
  const sorted = (list) => [...list].sort();
  const inLoop = () => {
    const names = [];
    for (const key in s) names.push(key);
    return sorted(names);
  };
  attempt('empty', () => [s.length, s.key(0), s.getItem('a'), Object.keys(s)]);
  attempt('missing property', () => s.a);
  attempt('setItem returns', () => s.setItem('a', 1));
  attempt('getItem', () => s.getItem('a'));
  attempt('null value', () => (s.setItem('n', null), s.getItem('n')));
  attempt('undefined value', () => (s.setItem('u', undefined), s.u));
  attempt('object value', () => ((s.o = { b: 1 }), s.o));
  attempt('number key', () => (s.setItem(7, 'seven'), [s[7], s.getItem('7')]));
  attempt('empty key and value', () => (s.setItem('', ''), [s.getItem(''), '' in s, s['']]));
  attempt('property set', () => ((s.score = 41), s.score++, [s.score, s.getItem('score')]));
  attempt('json', () => ((s.save = JSON.stringify({ level: 3 })), JSON.parse(s.save).level));
  attempt('in', () => ['a' in s, 'zzz' in s, 'getItem' in s, 'length' in s, 'toString' in s]);
  attempt('hasOwnProperty', () => [s.hasOwnProperty('a'), s.hasOwnProperty('zzz'), s.hasOwnProperty('getItem')]);
  attempt('length', () => s.length);
  attempt('key loop', () => sorted(Array.from({ length: s.length }, (_, i) => s.key(i))));
  attempt('key edges', () => [s.key(999), s.key(-1), typeof s.key('x'), s.key(0) === s.key(NaN)]);
  attempt('keys', () => sorted(Object.keys(s)));
  attempt('entries', () => sorted(Object.entries(s).map(String)));
  attempt('spread', () => ({ ...s }));
  attempt('stringify', () => JSON.parse(JSON.stringify(s)));
  attempt('for in', inLoop);
  attempt('descriptor', () => Object.getOwnPropertyDescriptor(s, 'a'));
  attempt('delete', () => [delete s.a, delete s.zzz, s.a, s.getItem('a')]);
  attempt('removeItem', () => (s.removeItem('n'), s.removeItem('zzz'), s.getItem('n')));
  attempt('defineProperty', () => (Object.defineProperty(s, 'd', { value: 5 }), s.d));
  attempt('defineProperty getter', () => Object.defineProperty(s, 'g', { get: () => 1 }) === s);
  attempt('built-in names', () => {
    s.setItem('getItem', 'x');
    return [typeof s.getItem, s.getItem('getItem'), s.getItem('length'), typeof s.length];
  });
  attempt('built-in names, listed', () => [
    s.hasOwnProperty('getItem'), Object.getOwnPropertyDescriptor(s, 'getItem'), Object.entries(s).filter(([k]) => k === 'getItem').map(([k, v]) => typeof v),
    JSON.parse(JSON.stringify(s)).getItem, delete s.getItem, s.getItem('getItem'),
  ]);
  attempt('assign length', () => { s.length = 5; });
  attempt('replace a method', () => {
    s.getItem = () => 'mine';
    const seen = [s.getItem('a'), Object.keys(s).includes('getItem'), Storage.prototype.getItem.call(s, 'getItem')];
    delete s.getItem;
    return [...seen, typeof s.getItem, s.getItem('getItem')];
  });
  attempt('few arguments', () => s.setItem('a'));
  attempt('no arguments', () => s.getItem());
  attempt('symbol value', () => s.setItem('a', Symbol('x')));
  attempt('symbol property', () => ((s[Symbol.for('x')] = 1), s[Symbol.for('x')]));
  attempt('detached method', () => (0, s.getItem)('a'));
  attempt('borrowed method', () => (Storage.prototype.setItem.call(s, 'b', 'borrowed'), s.b));
  attempt('bound method', () => s.getItem.bind(s)('b'));
  attempt('type', () => [s instanceof Storage, Object.prototype.toString.call(s), String(s), typeof s, s.constructor === Storage]);
  attempt('same object', () => window[name] === s);
  attempt('freeze', () => Object.freeze(s));
  attempt('replace', () => {
    window[name] = {};
  });
  attempt('extended', () => {
    Storage.prototype.setObject = function (key, value) { this.setItem(key, JSON.stringify(value)); };
    s.setObject('obj', [1, 2]);
    delete Storage.prototype.setObject;
    return s.obj;
  });
  attempt('wrapped', () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) { return `<${original.call(this, key)}>`; };
    const value = s.getItem('obj');
    Storage.prototype.getItem = original;
    return value;
  });
  attempt('unicode', () => ((s['\u{1F431} key'] = '\u{1F680}'), [s['\u{1F431} key'], Object.keys(s).includes('\u{1F431} key')]));
  attempt('clear', () => (s.clear(), [s.length, Object.keys(s), s.score]));
  return out;
}

test('behaves exactly like the browser\'s own storage', async () => {
  await withVisitor(async (context, page) => {
    const game = await openGame(page, site, 'other');
    for (const name of ['localStorage', 'sessionStorage']) {
      const actual = await game.evaluate(exercise, name);
      const expected = await page.evaluate(exercise, name); // the player's page has no shim
      assert.ok(Object.keys(actual).length > 40);
      assert.deepEqual(actual, expected, name);
    }
  });
});

test('bare names, clear() and enumeration stay inside the game', async () => {
  await withVisitor(async (context, page) => {
    let game = await openGame(page, site, 'one');
    await page.evaluate(() => {
      localStorage.setItem('site-setting', 'keep');
      localStorage.setItem('game:other:save', 'keep');
      localStorage.setItem('game:one-more:save', 'keep');
      sessionStorage.setItem('game:other:save', 'keep');
    });
    const result = await game.evaluate(() => {
      /* global localStorage, sessionStorage */
      localStorage.mine = 1;
      sessionStorage.setItem('mine', 2);
      const seen = [Object.keys(localStorage), localStorage.length, sessionStorage.length, localStorage['game:other:save']];
      localStorage.clear();
      sessionStorage.clear();
      return seen;
    });
    assert.deepEqual(result, [['mine'], 1, 1, undefined]);
    assert.deepEqual(await page.evaluate(() => [{ ...localStorage }, { ...sessionStorage }]), [
      { 'site-setting': 'keep', 'game:other:save': 'keep', 'game:one-more:save': 'keep' },
      { 'game:other:save': 'keep' },
    ]);
  });
});

test('a full storage reports QuotaExceededError and keeps the old save', async () => {
  await withVisitor(async (context, page) => {
    const game = await openGame(page, site, 'other');
    const result = await game.evaluate(() => {
      localStorage.save = 'old';
      const errors = [];
      const big = 'x'.repeat(6 * 1024 * 1024);
      try { localStorage.setItem('save', big); } catch (error) { errors.push(error.name, error instanceof DOMException); }
      try { localStorage.save = big; } catch (error) { errors.push(error.name); }
      return [...errors, localStorage.save];
    });
    assert.deepEqual(result, ['QuotaExceededError', true, 'QuotaExceededError', 'old']);
  });
});

test('games still run when the browser blocks storage', async () => {
  await withVisitor(async (context, page) => {
    // A sandboxed frame is refused storage by the browser itself, as with blocked cookies.
    await page.goto(site.url);
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-scripts';
      frame.src = 'games/two/index.html';
      document.body.append(frame);
    });
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.waitForSelector('#best', { state: 'attached' });
    assert.equal(await frame.textContent('#best'), '0');
    assert.deepEqual(
      await frame.evaluate(() => {
        localStorage.a = 1;
        sessionStorage.b = 2;
        return [{ ...localStorage }, { ...sessionStorage }, localStorage.length, localStorage instanceof Storage];
      }),
      [{ a: '1' }, { b: '2' }, 1, true],
    );
  });
});

test('storage events show a game only its own saves', async () => {
  await withVisitor(async (context, page) => {
    const game = await openGame(page, site, 'events');
    const same = await openGame(await context.newPage(), site, 'events');
    const other = await openGame(await context.newPage(), site, 'other');
    await other.evaluate(() => { localStorage.secret = 1; });
    await same.evaluate(() => {
      localStorage.score = 1;
      localStorage.score = 2;
      localStorage.removeItem('score');
    });
    await game.waitForFunction(() => window.seen.length >= 6);
    const changes = [
      ['score', null, '1'],
      ['score', '1', '2'],
      ['score', '2', null],
    ];
    assert.deepEqual(
      await game.evaluate(() => window.seen),
      changes.flatMap((change) => [['listener', ...change, true], ['property', ...change, true]]),
    );
    // Events a game sends itself, a common way to update its own screen.
    assert.deepEqual(
      await same.evaluate(() => {
        window.seen = [];
        window.dispatchEvent(new StorageEvent('storage', { key: 'k', newValue: 'v', storageArea: localStorage }));
        return window.seen;
      }),
      [['listener', 'k', null, 'v', true], ['property', 'k', null, 'v', true]],
    );
  });
});
