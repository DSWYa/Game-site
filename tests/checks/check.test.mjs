import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkGames, readOptions } from '../../scripts/check.mjs';
import { formatReport } from '../../scripts/lib/report.mjs';
import { cautions, COVER, game, NOW, problems, project, write } from './helpers.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** Check one game made with `changes`, and return its problems and warnings. */
async function checkOne(changes, slug = 'g') {
  const result = await checkGames({ root: await project(game(slug, changes)), now: NOW });
  for (const { problem, fix } of [...result.errors, ...result.warnings]) assert.ok(problem && fix);
  return { errors: problems(result, slug), warnings: cautions(result, slug) };
}

const clean = async (changes) => assert.deepEqual(await checkOne(changes), { errors: [], warnings: [] });
async function fails(changes, ...patterns) {
  const { errors } = await checkOne(changes);
  assert.equal(errors.length, patterns.length, errors.join('\n'));
  patterns.forEach((pattern, index) => assert.match(errors[index], pattern));
}
async function warns(changes, pattern) {
  const { errors, warnings } = await checkOne(changes);
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1, warnings.join('\n'));
  assert.match(warnings[0], pattern);
}

test('every game in this repo passes', async () => {
  const result = await checkGames({ root: REPO });
  assert.deepEqual(result.errors, []);
});

test('passes good games, and a site with none', async () => {
  await clean({});
  await clean({ featured: 1, updated: '2027-01-10', patchNote: 'Softer landings.' });
  assert.equal((await checkGames({ root: await project({}) })).ok, true);
});

test('fails when a file is missing', async () => {
  for (const [name, pattern] of [['index.html', /index\.html is missing/], ['cover.svg', /cover\.svg is missing/], ['game.json', /game\.json is missing/]]) {
    const result = await checkGames({ root: await project({ ...game('g'), [`games/g/${name}`]: null }), now: NOW });
    assert.match(problems(result, 'g').join(), pattern);
  }
});

test('fails on bad folder names, extra files, loose files and shortcuts', async () => {
  for (const slug of ['Cat', 'cat_lander', 'cat--lander', '-cat', 'cat lander']) {
    assert.match((await checkOne({}, slug)).errors.join(), /folder name/, slug);
  }
  const root = await project({ ...game('g'), 'games/g/sprite.png': 'x', 'games/loose.html': 'x', 'games/.gitkeep': '', 'games/g/.DS_Store': 'x' });
  await mkdir(path.join(root, 'games/linked'));
  await symlink('/etc/hostname', path.join(root, 'games/linked/index.html'));
  const result = await checkGames({ root, now: NOW });
  assert.match(problems(result, 'g').join(), /^There is an extra file, "sprite\.png"/);
  assert.match(problems(result, null).join(), /^"loose\.html" is loose/);
  assert.match(problems(result, 'linked')[0], /not an ordinary file/);
});

test('fails on wrong details', async () => {
  await fails({ title: undefined }, /"title".*missing/);
  await fails({ title: '  ' }, /"title".*empty/);
  await fails({ line: 'x'.repeat(91) }, /"line".*91 characters.*90/);
  await clean({ line: '\u{1F431}'.repeat(90) });
  await fails({ line: 'a\nb' }, /line break/);
  await fails({ genre: 'arcade' }, /"genre".*"arcade"/);
  for (const players of [undefined, null, 2, { min: 2, max: 1 }, { min: 0, max: 1 }, { min: 1, max: '2' }, { min: 1 }]) {
    await fails({ players }, /"players"/);
  }
  await fails({ color: 'navy' }, /"color".*not a colour code/);
  await fails({ color: '#ff9f7a' }, /too light/);
  await fails({ color: '#777777' }, /too light.*4\.4/); // 4.48 must not be shown as 4.5
  await clean({ color: '#767676' });
  for (const featured of [0, 1.5, '1', null]) await fails({ featured }, /"featured"/);
  await warns({ Featured: 1 }, /does not use: "Featured"/);
  const root = await project({ ...game('g'), 'games/g/game.json': '{ "title": "x", }' });
  assert.match(problems(await checkGames({ root }), 'g').join(), /not written correctly/);
  for (const json of ['null', '[]', '"x"']) {
    const bad = await project({ ...game('g'), 'games/g/game.json': json });
    assert.match(problems(await checkGames({ root: bad }), 'g').join(), /does not hold/);
  }
});

test('fails on bad dates, allowing for time zones', async () => {
  for (const added of [undefined, 'yesterday', '2026-02-30', '2026-1-5', '23/12/2026', 20261223]) await fails({ added }, /"added".*not a real date/);
  await clean({ added: '2027-01-20' });
  await clean({ added: '2027-01-21' }); // already tomorrow in Tokyo
  await fails({ added: '2027-01-22' }, /in the future/);
  await fails({ updated: '2027-02-01', patchNote: 'x' }, /"updated".*in the future/);
  await fails({ updated: '2026-12-22', patchNote: 'x' }, /earlier than "added"/);
  await fails({ updated: '2027-01-01' }, /not "patchNote"/);
  await fails({ patchNote: 'x' }, /not "updated"/);
  await fails({ updated: '2027-01-01', patchNote: 'x'.repeat(101) }, /"patchNote".*101/);
});

test('fails on covers that are the wrong size, broken or active', async () => {
  const cover = (inside, attributes = 'width="800" height="800" viewBox="0 0 800 800"') =>
    ({ cover: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${inside}</svg>` });
  await clean(cover('<path d="M0 0"/>', 'viewBox="0 0 800 800"'));
  await clean({ cover: `<?xml version="1.0" encoding="UTF-8"?>\n<!-- hi -->\n${COVER}\n` });
  await clean(cover('<defs><g id="a"/></defs><use xlink:href="#a"/><rect fill="url(#a)"/><image href="data:image/png;base64,AA=="/><text>W&amp;K</text>'));
  await fails(cover('', 'width="800" height="600" viewBox="0 0 800 600"'), /not 800 by 800/);
  await fails(cover('', 'width="800" height="800"'), /not 800 by 800/);
  await fails({ cover: COVER.replace(' xmlns="http://www.w3.org/2000/svg"', '') }, /not a complete SVG/);
  await fails(cover('<g>'), /would not show/);
  await fails(cover('<text>a & b</text>'), /&amp;/);
  await fails({ cover: COVER.slice(0, -6) }, /cut off/);
  await fails({ cover: '' }, /would not show/);
  for (const bad of [
    '<script>alert(1)</script>', '<x:script xmlns:x="http://www.w3.org/2000/svg"/>', '<rect onclick="x()"/>', '<foreignObject/>',
    '<a href="java&#10;script:alert(1)"/>', '<set attributeName="href" to="javascript:alert(1)"/>',
  ]) await fails(cover(bad), /script or other active code/);
  for (const bad of ['<image href="https://a.example/x.png"/>', '<image href="x.png"/>', '<style>@import "https://a.example/x.css";</style>', '<rect fill="url(https://a.example/#x)"/>']) {
    await fails(cover(bad), /outside the file/);
  }
  await fails({ cover: `<!DOCTYPE svg [<!ENTITY x "y">]>${COVER}` }, /special instructions/);
  await fails({ cover: `<?xml-stylesheet href="https://a.example/x.css"?>${COVER}` }, /special instructions/);
  await warns({ title: 'Cat Lander', ...cover('<text>Cat</text><text>LANDER!</text>') }, /title written on it/);
});

const page = (body) => ({ page: `<!doctype html><title>Game</title>${body}` });

test('fails when the game needs a file that is not there', async () => {
  for (const [body, name] of [
    ['<img src="./sprite.png">', './sprite.png'],
    ['<img src=sprite.png>', 'sprite.png'],
    ['<img srcset="a.png 1x, data.png 2x">', 'a.png'],
    ['<script src="/game.js"></script>', '/game.js'],
    ['<link rel="stylesheet" href="style.css?v=2">', 'style.css'],
    ['<audio><source src="Cover.svg"></audio>', 'Cover.svg'],
    ['<img src="game.json">', 'game.json'],
    ['<img src="C:\\Users\\me\\cat.png">', 'cat.png'],
    ['<img src="file:///home/me/cat.png">', 'cat.png'],
    ['<a href="level2.html">Next</a>', 'level2.html'],
    ['<style>body { background: url( "bg.png" ) }</style>', 'bg.png'],
    ['<div style="background:url(bg.png)"></div>', 'bg.png'],
    ['<style>@import "x.css";</style>', 'x.css'],
    ['<script>fetch("levels.json").then(go)</script>', 'levels.json'],
    ['<script>window.fetch("data/levels.json", {})</script>', 'data/levels.json'],
    ['<script type="module">import { a } from "./a.js";</script>', './a.js'],
    ['<script type="module">import "./a.js"</script>', './a.js'],
    ['<script>const m = await import(\'./a.js\')</script>', './a.js'],
    ['<script type="importmap">{"imports":{"three":"./three.js"}}</script>', './three.js'],
    ['<script>const i = new Image(); i.src = "cat.png"\ni.onload = go</script>', 'cat.png'],
    ['<script>new Audio("beep.mp3").play()</script>', 'beep.mp3'],
    ['<script>const a = `${(() => { fetch("in-template.json") })()}`</script>', 'in-template.json'],
    ['<script>const r = /["`]/g; fetch("after-regex.json")</script>', 'after-regex.json'],
  ]) {
    const { errors } = await checkOne(page(body));
    assert.ok(errors.length >= 1 && errors.every((error) => /file/.test(error)) && errors.join().includes(name), `${body}\n${errors.join('\n')}`);
  }
});

test('does not mistake ordinary code for missing files', async () => {
  for (const body of [
    '<img src="data:image/png;base64,AA=="><img src="cover.svg"><img src=""><img>',
    '<a href="#top">x</a><a href="../../">Library</a><a href="../../index.html">x</a><a href="javascript:go()">x</a><a href="https://example.com/x.html">x</a>',
    '<!-- <img src="old.png"> <script src="old.js"></script> -->',
    '<script>// fetch("a.json")\n/* import "./b.js" */ let x = 1;</script>',
    '<script>const help = "use fetch(\'a.json\')"; const html = "<img src=\'x.png\'>";</script>',
    '<script>const t = `fetch("a.json") <img src="b.png">`; img.src = `c.png`;</script>',
    '<script>fetch("levels/" + n + ".json"); img.src = "img/" + name; fetch(`l/${n}.json`)</script>',
    '<script>img.src = "data:image/png;base64,AA=="; a.src = URL.createObjectURL(b); fetch("blob:x")</script>',
    '<script>const half = a / b; const s = "//"; const r = /fetch\\("x\\.json"\\)/; this.fetch("x.json"); player.src = "hero";</script>',
    '<style>/* url(old.png) */ @font-face { src: url(data:font/woff2;base64,AA==) } a::after { content: "url(x.png)" } svg { fill: url(#g) }</style>',
    '<script type="text/template"><img src="{{image}}"></script><script type="x-shader/x-vertex">#include "a.glsl"</script>',
    '<noscript><img src="pixel.gif"></noscript><img src="{{ photo }}">',
    '<textarea><img src="x.png"></textarea><p title="a > b">Array.from("abc")</p><script>Array.from("abc.def")</script>',
    '<svg><use href="#a"/><image href="data:image/png;base64,AA=="/></svg>',
  ]) {
    assert.deepEqual(await checkOne(page(body)), { errors: [], warnings: [] }, body);
  }
});

test('copes with large files', async () => {
  const data = 'A'.repeat(20_000_000);
  const started = Date.now();
  await clean(page(`<img src="data:image/png;base64,${data}"><style>a{content:"${data}";background:url(data:x,${data})}</style><script>const s = "${data}", q = '${data}', t = \`${data}\`;${'x=a/b;'.repeat(100_000)}</script>`));
  assert.ok(Date.now() - started < 10_000);
});

test('fails on a file that is empty, cut off or badly encoded', async () => {
  await fails({ page: '' }, /empty/);
  await fails({ page: 'not a game' }, /not a web page/);
  await fails({ page: '<!doctype html><canvas></canvas><script>let a = 1; function dr' }, /cut off/);
  await fails({ page: Buffer.from('\ufeff<!doctype html>', 'utf16le') }, /UTF-16/);
});

test('warns about other websites, IndexedDB and optional extras', async () => {
  await warns(page('<script src="https://cdn.example.com/three.js"></script><link href="//fonts.example.com/x.css" rel="stylesheet">'), /cdn\.example\.com, fonts\.example\.com/);
  await warns(page('<script type="module">import x from "https://esm.example/x"</script>'), /esm\.example/);
  await warns(page('<script type="importmap">{"imports":{"three":"https://cdn.example.com/three.js"}}</script><script type="module">import * as T from "three"</script>'), /cdn\.example\.com/);
  await warns(page('<script>window.indexedDB.open("x")</script>'), /IndexedDB/);
  await warns(page('<script>window["indexedDB"].open("x")</script>'), /IndexedDB/);
  await warns(page('<link rel="icon" href="favicon.ico">'), /optional file/);
  await warns(page('<script>fetch("/api/scores")</script>'), /no server/);
  await warns(page('<script>navigator.serviceWorker.register("sw.js")</script>'), /service worker/);
  await fails(page('<script src="http://cdn.example.com/x.js"></script>'), /insecure/);
});

test('warns when two games share a title', async () => {
  const result = await checkGames({ root: await project({ ...game('one', { title: 'Golf' }), ...game('two', { title: 'golf' }) }), now: NOW });
  assert.match(cautions(result, 'two').join(), /same title as "one"/);
});

test('reports in plain, safe text', () => {
  const text = formatReport({
    ok: false,
    errors: [{ game: 'g', problem: 'Bad\n::error::x ##[group]y', fix: 'Fix it.' }],
    warnings: [{ game: 'h', problem: 'Hm.', fix: 'Look.' }],
  }, 'Checked 2 games.');
  assert.equal(text, `Checked 2 games.

WARNING  h
  Warning: Hm.
  Advice: Look.

FAILED   g
  Problem: Bad : :error: :x # [group]y
  Fix: Fix it.

Failed: 1 game to fix.`);
});

test('reads its options and refuses ones it would ignore', () => {
  assert.deepEqual(readOptions([]), { base: undefined, allowRemoved: [] });
  assert.deepEqual(readOptions(['--base', 'main', '--allow-removed']), { base: 'main', allowRemoved: true });
  assert.deepEqual(readOptions(['--allow-removed=a,b', '--base=main']), { base: 'main', allowRemoved: ['a', 'b'] });
  assert.throws(() => readOptions(['--base', '']), /needs the name/);
  assert.throws(() => readOptions(['--bse', 'x']));
  assert.throws(() => readOptions([], { npm_config_base: 'true' }), /Put "--"/);
});

test('the command exits with 1 and explains', async () => {
  const run = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [path.join(REPO, 'scripts/check.mjs'), ...args], { cwd: REPO }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }));
  });
  const [good, bad] = await Promise.all([run(), run('--base', 'no-such-branch')]);
  assert.equal(good.code, 0);
  assert.match(good.stdout, /^Checked the files of \d+ games?\.[^]*Passed\./);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /no saved version called "no-such-branch"/);
});
