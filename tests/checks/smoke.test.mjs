import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { before, test } from 'node:test';
import { smokeGames } from '../../scripts/smoke.mjs';
import { judge } from '../../scripts/lib/judge.mjs';
import { decodePng, isBlank } from '../../scripts/lib/png.mjs';
import { cautions, game, problems, project } from './helpers.mjs';

const canvas = (script) => ({
  page: `<!doctype html><title>Game</title><style>body{margin:0;background:#000}</style><canvas width="600" height="400"></canvas>
<script>const ctx = document.querySelector('canvas').getContext('2d');
const draw = () => { ctx.fillStyle = 'red'; ctx.fillRect(50, 50, 80, 80); };
${script}</script>`,
});
const LATE = 1_500;

// Each game is one situation. All are opened in a single run, because most of the time is waiting.
const GAMES = {
  // Good games, however odd
  good: canvas('draw();'),
  'slow-start': canvas(`setTimeout(draw, ${LATE});`),
  'waits-for-key': canvas("addEventListener('keydown', draw);"),
  'waits-for-click': canvas("addEventListener('click', draw);"),
  'tiny-text': { page: '<!doctype html><body style="background:#000;color:#777;font:12px sans-serif">Go' },
  webgl: { page: `<!doctype html><canvas></canvas><script>const g = document.querySelector('canvas').getContext('webgl');
    (function f() { g.clearColor(1, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT); requestAnimationFrame(f); })()</script>` },
  refused: canvas(`draw(); new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=').play();
    document.documentElement.requestFullscreen(); window.close();`),
  handled: canvas("draw(); const p = Promise.reject(new Error('dealt with')); setTimeout(() => p.catch(() => {}), 50);"),
  dialogs: canvas("alert('Welcome'); let name; while (!name) name = prompt('Name?'); if (!confirm('Ready?')) throw 1; draw();"),
  'reloads-on-key': canvas("draw(); addEventListener('keydown', () => location.reload());"),
  'reloads-once': { page: '<!doctype html><h1>Hi</h1><script>if (!sessionStorage.seen) { sessionStorage.seen = 1; location.reload(); }</script>' },
  popup: canvas("draw(); addEventListener('click', () => window.open('https://ads.example/'));"),
  'link-out': { page: '<!doctype html><h1>Hi</h1><a href="https://example.com/" style="position:fixed;inset:0">x</a>' },
  'has-server': canvas("draw(); fetch('/api/scores').then((r) => r.ok ? r.json() : []);"),
  'no-icon': { page: '<!doctype html><link rel="icon" href="favicon.ico"><link rel="manifest" href="manifest.json"><h1>Hi</h1>' },
  saves: canvas("history.pushState({}, '', '/level-1'); localStorage.setItem('a', 1); draw();"),
  'outside-font': { page: '<!doctype html><link rel="stylesheet" href="https://fonts.example.invalid/x.css"><h1>Hi</h1>' },
  'outside-optional': canvas("draw(); fetch('https://api.example.invalid/x').then((r) => r.json());"),
  // Broken games
  crashes: canvas('draw();\nplayer.move();'),
  'crashes-blank': canvas('player.move(); draw();'),
  'crashes-later': canvas("draw(); addEventListener('keydown', () => { throw new Error('bad key'); });"),
  'crashes-on-start': { page: '<!doctype html><button style="position:fixed;top:0;left:0">&#9654; Start game</button><script>document.querySelector("button").onclick = () => level.load();</script>' },
  'crashes-async': canvas("draw(); (async () => { null.x; })();"),
  blank: canvas(''),
  gradient: { page: '<!doctype html><body style="margin:0;height:100vh;background:linear-gradient(#000,#334)">' },
  'goes-blank': canvas("draw(); addEventListener('keydown', () => ctx.clearRect(0, 0, 600, 400));"),
  'missing-file': { page: '<!doctype html><h1>Hi</h1><img src="./sprite.png">' },
  'missing-in-code': canvas("draw(); const n = 1; fetch(`level${n}.json`);"),
  freezes: { page: '<!doctype html><h1>Hi</h1><script>while (true) {}</script>' },
  'freezes-later': canvas("draw(); addEventListener('keydown', () => { while (true) {} });"),
  'dialogs-forever': { page: '<!doctype html><h1>Hi</h1><script>while (true) alert(1);</script>' },
  reloads: { page: '<!doctype html><h1>Hi</h1><script>location.reload();</script>' },
  'reloads-slowly': { page: '<!doctype html><h1>Hi</h1><script>const t = Date.now(); while (Date.now() - t < 250);</script><script>location.reload();</script>' },
  leaves: canvas("draw(); location.href = 'https://example.com/';"),
  'replaces-itself': { page: '<!doctype html><h1>Hi</h1><script>location.href = URL.createObjectURL(new Blob(["<h1>Yo</h1>"], { type: "text/html" }));</script>' },
  'leaves-nowhere': canvas("draw(); location.href = 'level2.html';"),
  'outside-library': { page: '<!doctype html><h1>Hi</h1><script src="https://cdn.example.invalid/three.js"></script><script>new THREE.Scene();</script>' },
  'outside-module': { page: '<!doctype html><body><script type="module">import * as T from "https://cdn.example.invalid/three.js"; document.body.append("Hi");</script>' },
  'own-computer': canvas("draw(); fetch('http://localhost:1/levels').then((r) => r.json()).catch(() => {});"),
};

let result;
before(async () => {
  const root = await project(Object.assign({}, ...Object.entries(GAMES).map(([slug, changes]) => game(slug, changes))));
  result = await smokeGames({ root, workers: 6, retry: false, timing: { answer: 3_000, blank: 5_000, blankAfterPlay: 1_500, prod: [2_000], settle: 300 } });
});

const passes = (slug, ...warnings) =>
  test(`passes: ${slug}`, () => {
    assert.deepEqual(problems(result, slug), []);
    const found = cautions(result, slug);
    assert.equal(found.length, warnings.length, found.join('\n'));
    warnings.forEach((pattern, index) => assert.match(found[index], pattern));
  });
const fails = (slug, pattern) =>
  test(`fails: ${slug}`, () => {
    const found = problems(result, slug);
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], pattern);
  });

for (const slug of ['good', 'slow-start', 'waits-for-key', 'waits-for-click', 'tiny-text', 'webgl', 'refused', 'handled', 'dialogs', 'reloads-on-key', 'reloads-once', 'popup', 'link-out', 'saves']) passes(slug);
passes('has-server', /no server/);
passes('no-icon');
passes('outside-font', /another website.*fonts\.example\.invalid.*still ran/);
passes('outside-optional', /another website.*api\.example\.invalid.*still ran/);
passes('own-computer', /localhost:1/);

fails('crashes', /as it starts: "ReferenceError: player is not defined" \(line 5\)/);
fails('crashes-blank', /player is not defined/);
fails('crashes-later', /after a few keys and clicks: "Error: bad key"/);
fails('crashes-on-start', /after a few keys and clicks: "ReferenceError: level/);
fails('crashes-async', /TypeError/);
fails('blank', /stays blank/);
fails('gradient', /stays blank/);
fails('goes-blank', /goes blank after/);
fails('missing-file', /not there: sprite\.png/);
fails('missing-in-code', /not there: level1\.json/);
fails('freezes', /froze/);
fails('freezes-later', /froze/);
fails('dialogs-forever', /message boxes/);
fails('reloads', /reloading itself/);
fails('reloads-slowly', /reloading itself/);
fails('leaves', /another page.*example\.com/);
fails('replaces-itself', /replaces its own page/);
fails('leaves-nowhere', /not there: level2\.html/);
fails('outside-library', /another website that could not be reached: cdn\.example\.invalid.*THREE is not defined/);
fails('outside-module', /another website that could not be reached: cdn\.example\.invalid/);

test('blames an outside website that never answers, but only if the game is stuck', () => {
  const verdict = (changes) => {
    const errors = [];
    const again = judge(
      { stopped: null, blank: null, exceptions: new Map(), missing: new Map(), outside: new Map(), leaving: null, waitingFor: new Map([['https://slow.example/x.js', 'script']]), ...changes },
      { site: 'http://localhost/s/', folder: 'http://localhost/s/games/g/', seconds: 20, error: (problem) => errors.push(problem), warn: () => assert.fail() },
    );
    return { errors, again };
  };
  assert.deepEqual(verdict({}), { errors: [], again: false });
  const stuck = verdict({ blank: 'start' });
  assert.match(stuck.errors.join(), /could not be reached: slow\.example\. It then showed nothing/);
  assert.equal(stuck.again, true);
  assert.match(verdict({ stopped: 'crashed' }).errors.join(), /too much memory/);
});

test('tries a blank game twice but reports it once', async () => {
  const heard = [];
  const root = await project(game('g', { page: '<!doctype html><canvas></canvas>' }));
  const twice = await smokeGames({ root, timing: { blank: 500 }, onGame: (...args) => heard.push(args.slice(0, 2)) });
  assert.equal(twice.errors.length, 1);
  assert.deepEqual(heard, [['g', false]]);
});

test('opens only the games asked for, and names ones that do not exist', async () => {
  const root = await project({ ...game('one'), ...game('two') });
  const some = await smokeGames({ root, slugs: ['two', 'three'] });
  assert.deepEqual(some.games, ['two']);
  assert.match(problems(some, 'three')[0], /no game with this name/);
  assert.match(some.errors[0].fix, /one, two/);
});

test('explains when the site cannot be built, and passes with no games', async () => {
  const broken = await smokeGames({ root: await project({ 'games/g/index.html': 'x' }) });
  assert.match(problems(broken, null)[0], /cover\.svg is missing/);
  assert.equal((await smokeGames({ root: await project({}) })).ok, true);
});

test('reads every kind of PNG row', () => {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const header = Buffer.from([0, 0, 0, 2, 0, 0, 0, 5, 8, 2, 0, 0, 0]);
  // Rows of two pixels, each written with a different filter; every row decodes to 10 20 30, 40 50 60.
  const rows = [
    [0, 10, 20, 30, 40, 50, 60],
    [1, 10, 20, 30, 30, 30, 30],
    [2, 0, 0, 0, 0, 0, 0],
    [3, 5, 10, 15, 15, 15, 15],
    [4, 0, 0, 0, 0, 0, 0],
  ];
  const png = Buffer.concat([Buffer.alloc(8), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from(rows.flat()))), chunk('IEND', Buffer.alloc(0))]);
  const image = decodePng(png);
  assert.deepEqual([...image.pixels], Array(5).fill([10, 20, 30, 40, 50, 60]).flat());
  assert.equal(isBlank(image), true); // too few edges to be a picture
});
