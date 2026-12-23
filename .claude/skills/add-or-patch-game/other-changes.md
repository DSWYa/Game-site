# Other changes

Start from the latest `main` as in step 1 of [SKILL.md](SKILL.md). Check and publish as in steps 4 and 5. The owner asking is the request to publish, so no extra confirmation is needed unless it says so here.

## Changing a game yourself

"Fix the jump in Cat Lander" is a patch you write. No "New game or patch?" is needed, because there is no file.

1. Play the live version and see the problem for yourself.
2. Change a copy outside the repo, as little as possible. Keep the names it saves under.
3. Play the copy, with `--before` for saves, and publish it as a patch (step 3b).
4. Give the owner the new file and say the next version should start from it. Otherwise their own copy would undo this fix.

## Undo a patch

An undo is a new patch that puts an older `index.html` back.

```sh
git rev-parse --is-shallow-repository   # if true: git fetch --unshallow origin
git log --first-parent --date=short --format='%h %ad %s' origin/main -- games/<slug>/index.html
git cat-file blob <commit>:games/<slug>/index.html > <temporary file>
```

The first commit listed is the live version; the second is the one before it. Restore that one, unless the owner describes another: then name the choices by date and note, and ask. If only one is listed, the game was never patched; say so.

Treat the temporary file as the upload in step 3b, with today as `updated` and a note such as "Back to the previous version while the new level is fixed." Keep the other details as they are now.

Run compare with `--with <slug>` too. The undone version's saves stay in players' browsers. Mention it only if the two versions save differently: progress made since the patch may be missing or look odd, and comes back if the patch does. If the older version breaks on newer saves, ask before publishing.

## Favourites and order

`featured` sets the order: 1 is first, then 2, and so on. Games without it follow, newest first. So "make X a favourite" gives X a number after the existing favourites, and "X first" makes it 1 and moves the others down. Number favourites 1, 2, 3 without gaps or repeats, changing only the games that must move. To drop a favourite, remove `featured` and close the gap.

Do not touch `updated` or `patchNote`. Reply with the new order.

## Title, line, genre, players, colour or cover

Change only what was asked in `game.json`, or redraw `cover.svg` with `docs/covers.md`. This is not a patch, so leave `updated` and `patchNote`. The folder name stays the same even when the title changes: it is the link people have shared and where their saves are kept. Say so if they wonder why the address has the old name.

## Remove a game

This breaks the game's link and hides players' saves, and it does not go live by itself.

1. Confirm on a card: "Remove Cat Lander from the site?" with "Remove it" and "Keep it". It can be brought back later.
2. Delete the game's folder, on a branch and in a pull request with nothing else in it, so other changes are not held up. Close any gap in the favourites here too.
3. Check with `npm run check -- --base origin/main --allow-removed=<slug>`. Smoke is not needed.
4. Give the owner the pull request link and say clearly: **you need to press Merge yourself; it is not removed until then.**

To bring a removed game back, restore its three files from git history with the same folder name and `added` date. Saves return with it, in browsers that still have them.
