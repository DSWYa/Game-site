import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

const temporary = [];
after(() => Promise.all(temporary.map((dir) => rm(dir, { recursive: true, force: true }))));

export async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'free-play-checks-'));
  temporary.push(dir);
  return dir;
}

export async function write(root, files) {
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(root, name);
    await rm(file, { force: true });
    if (contents === null) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
}

export async function project(files) {
  const root = await tempDir();
  await write(root, files);
  return root;
}

export const NOW = new Date('2027-01-20T12:00:00Z');
export const COVER =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><rect width="800" height="800" fill="#123456"/></svg>';
export const PAGE = '<!doctype html><title>Game</title><h1>Game</h1><script>let score = 0;</script>';
export const DETAILS = {
  title: 'Cat Lander',
  line: 'Bring the cat down gently.',
  genre: 'Arcade',
  players: { min: 1, max: 1 },
  color: '#27245c',
  added: '2026-12-23',
};

/** The three files of a good game, with changes. A detail set to undefined is left out. */
export const game = (slug, { page = PAGE, cover = COVER, ...details } = {}) => ({
  [`games/${slug}/index.html`]: page,
  [`games/${slug}/cover.svg`]: cover,
  [`games/${slug}/game.json`]: JSON.stringify({ ...DETAILS, title: slug, ...details }, null, 2),
});

export const problems = (result, slug) => result.errors.filter((item) => item.game === slug).map((item) => item.problem);
export const cautions = (result, slug) => result.warnings.filter((item) => item.game === slug).map((item) => item.problem);
