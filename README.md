# Free Play

AI-made games for friends and family: **https://dswya.github.io/free-play/**

Everything below is done by talking to Claude in a session on this repository. There are no commands to learn.

## Add a game

1. Attach the game's HTML file (or a zip holding it) in the chat.
2. Claude asks "New game or patch?". Choose **New game**.
3. Confirm the title, description, type and place in the row.

If the checks pass, it goes live by itself a few minutes later.

## Patch a game

1. Attach the new version of the file.
2. Choose **Patch** for that game.

Its link, cover and players' saves stay. The site shows an Updated label for two weeks, with a short note on what changed. Claude warns you first if the new version would lose players' progress.

## Undo a patch

Say "undo the last Lifeline patch". The earlier version goes back up as a new patch.

## Other changes

- "Make Lifeline my first favorite" changes the order of the row.
- "Remove Lifeline" opens a pull request that waits for you. The game stays up until you press **Merge**.
- Changes to the site itself also wait for you to press **Merge**.

## If something looks wrong

- **A new version is not showing:** wait a few minutes and reload the page.
- **It is still missing:** open **Pull requests**. A yellow "Auto-publish" note says what it is waiting for. A red cross means a check failed: ask Claude to look.
- **An issue called "The site could not be updated":** visitors still see the last working version. Ask Claude to look at it.

How it is built: [docs/CONTRACT.md](docs/CONTRACT.md).
