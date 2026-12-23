# Free Play: build contract

Free Play is a static GitHub Pages site holding AI-made, single-file HTML games for friends and family, mostly on computers.
Every ticket builds against this page. **Do not change it inside a ticket**: if something here is wrong, stop and report it to the coordinator.

## Decisions already made

- Look: `docs/design/homepage-mockup.png`. Exact markup, colours, type and spacing: `docs/design/homepage-mockup.dc.html`. The screenshot still says "Save Point"; the site's name is **Free Play**.
- The mockup is a design reference written in a mockup format. Rebuild it as plain HTML, CSS and JavaScript; do not ship it or its `support.js`.
- Clicking a game goes straight into it, filling the window, with a small "Back to library" button. The site shows no instructions: each game has its own tutorial.
- Extras: search, genre filter, player filter. Nothing else (no accounts, analytics, favourites or random button).
- Plain HTML, CSS, JavaScript modules and Node 22 scripts. No framework or bundler. Playwright 1.63.0 is the only dev dependency.
- All URLs in the site are relative. The repo will be renamed at launch, so nothing may contain the repo name or a leading `/`.

## Files and owners

| Path | Purpose | Ticket |
| --- | --- | --- |
| `package.json`, `package-lock.json`, `.gitignore`, `scripts/build.mjs`, `scripts/serve.mjs`, `tests/build/**` | Tooling | Foundation |
| `games/sample-*/**` | Temporary sample games | Foundation, removed by Add games |
| `site/index.html`, `site/home.css`, `site/home.js`, `tests/home/**` | Homepage | Homepage |
| `site/play.html`, `site/play.css`, `site/play.js`, `site/storage-shim.js`, `tests/play/**` | Player | Player |
| `scripts/check.mjs`, `scripts/smoke.mjs`, `scripts/lib/**`, `tests/checks/**` | Game checks | Checks |
| `.github/workflows/**`, `scripts/can-auto-publish.mjs`, `tests/publish/**` | Automation | Publishing |
| `CLAUDE.md`, `.claude/skills/**`, `docs/covers.md` | Add and patch instructions | Skill |
| `games/<slug>/**` | Real games | Add games |
| `README.md` | Owner's guide | Launch |

A worker edits only its own paths. The exception is Site QA, which runs after Homepage and Player are merged and takes over `site/**`, `tests/home/**` and `tests/play/**`.

## A game

`games/<slug>/` holds exactly three files. The slug is lowercase words joined by hyphens and never changes, because it is the game's link and its save-data key.

- `index.html`: the game exactly as uploaded. Never edit it to suit the site; patches replace it whole.
- `cover.svg`: 800 by 800 illustrated cover, no title text, subject centred so it survives cropping.
- `game.json`:

```json
{
  "title": "Cat Lander",
  "line": "Bring the cat down gently. The moon has other plans.",
  "genre": "Arcade",
  "players": { "min": 1, "max": 1 },
  "color": "#27245c",
  "added": "2026-12-23",
  "featured": 1,
  "updated": "2027-01-10",
  "patchNote": "Softer landings and a new moon."
}
```

- `genre`: Arcade, Puzzle, Racing, Sports, Strategy, Adventure, Word, Card or Other.
- `line`: at most 90 characters. `patchNote`: at most 100 characters.
- `color`: dark, with at least 4.5:1 contrast against white.
- `featured` is optional: 1 is first. `updated` and `patchNote` are optional, but always appear together.
- Dates are `YYYY-MM-DD`.

## Commands

| Command | Does |
| --- | --- |
| `npm run build` | Writes `dist/` |
| `npm run serve` | Serves `dist/` under a subfolder, `http://localhost:4173/free-play/`, as GitHub Pages does |
| `npm test` | Runs every `tests/**/*.test.mjs` with `node --test` |
| `npm run check` | Validates every game's files and `game.json`. `npm run check -- --base <git ref>` also applies the patch rules |
| `npm run smoke` | Opens every built game in Chromium. `npm run smoke -- <slug> ...` opens only those |

Commands exit non-zero on failure and name the game, the problem and the fix in plain language.

## Build output

- `dist/` holds everything in `site/`, plus `games/<slug>/index.html` and `games/<slug>/cover.svg`.
- `dist/catalog.json` is `{ "games": [ ... ] }`: every `game.json` with its `slug` added. Order: featured games first (ascending), then the rest; ties go by `added` newest first, then title, then slug.
- In each built game page, the build puts `<script src="../../storage-shim.js" data-game="<slug>"></script>` ahead of every other script. The source file is untouched.

## Behaviour shared between pages

- Player address: `play.html?game=<slug>`. It loads `games/<slug>/index.html` in a full-window frame on the same origin.
- `storage-shim.js` gives each game its own private `localStorage` and `sessionStorage`, by prefixing keys with `game:<slug>:`. Without it, two games that both save `highscore` would overwrite each other. A patched game must still find its old saves.
- **New** shows for 14 days from `added`. **Updated** shows for 14 days from `updated`, with the patch note on the homepage preview. New wins if both apply.

## New game or patch

- **New**: adds a folder with all three files.
- **Patch**: replaces `index.html` and sets `updated` and `patchNote`. `added` and the slug never change. A second patch on the same day keeps the same `updated` date but needs a new note. Title, cover and other details change only when the owner asks.
- Both go live automatically once checks pass. Anything that touches files outside `games/`, or deletes or renames a game, waits for the owner. `check` fails on a removed game unless it is given `--allow-removed=<slug>`, which is only for removals the owner has approved.

## Working rules

- Finish with tests passing and every acceptance item checked. Look at your work in Chromium at 1440 by 900 and 390 by 844 when it is visual.
- Text contrast is at least 4.5:1, keyboard focus is visible, and motion stops under `prefers-reduced-motion`.
- The repo is public: no names, emails, keys or private details in any file or commit.
