# Drawing covers

Covers should look like one set. Before drawing, look at `docs/design/covers/`, and play the game: draw its best moment, not its menu.

## The style

- **One characterful subject.** A cat in a lander, a goblin in a vault, a smug sushi stack. Pick the thing players will remember. If it can have a face or an attitude, give it one.
- **Flat, confident shapes.** Circles, ellipses, rounded rectangles and simple curves. No outlines, gradients, blur, texture or transparency. Overlap shapes to build form.
- **One light, from the upper left.** Each solid thing has two tones: its colour, and a darker version of the same hue covering roughly the right quarter to third, with a gently curved edge. Small details can be split down the middle. Use at most one highlight, a short pale stroke on the left.
- **It stands somewhere.** Put a flat, darker ellipse underneath, or let it sit on a hill, table or road. If it flies, a trail or horizon does that job.
- **A quiet backdrop.** One flat colour, one large simple form (hill, disc, ground band, skyline), and at most one small repeated motif (stars, waves, gems).
- **A limited palette.** One backdrop family, one strong subject colour that contrasts with it, and one or two accents. Usually 8 to 14 colours including the darker tones. The subject must be the brightest or most saturated thing. Avoid the main colour of the covers beside it in the row.
- **No title and no words.** Single letters as objects are fine, as in Word Kettle.

## The space

The canvas is 800 by 800, cropped differently in each place:

| Where | What is lost |
| --- | --- |
| Homepage, computer | A curve cuts up to 90 off the left side. Buttons cover the top 60 and tiles cover everything below about 600. Wide screens also lose about 75 at the top and bottom |
| Homepage, phone | Top and bottom: as little as y 190 to 610 is left on short phones, with a deeper curve on the left |
| Tile, 88 to 158 pixels | Nothing, but a label covers the top left corner |

- Keep the whole subject inside **x 150 to 700, y 110 to 650**.
- Keep the face, or whatever makes it recognisable, inside **x 200 to 650, y 200 to 560**.
- Fill the rest of the canvas to every edge with backdrop only. Do not round the corners; the site does.
- The subject should fill about half to three quarters of the width.
- For the tile, anything that matters needs to be at least 30 across, and strokes 10 or thicker. Thinner lines are decoration.

## The file

`npm run check` enforces the first three:

- `width="800" height="800" viewBox="0 0 800 800"`, saved as plain UTF-8 SVG.
- No scripts, animation handlers, `foreignObject`, `<!DOCTYPE>` or `<?xml?>` line.
- Nothing from outside the file: no linked images, fonts or styles.
- Write it by hand and keep it small. The first eight are 1 to 7 KB.

## Skeleton

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
  <!-- 1. Backdrop: one flat colour to every edge -->
  <rect width="800" height="800" fill="#27245c"/>
  <!-- 2. One large quiet form, and perhaps a small motif -->
  <circle cx="620" cy="170" r="80" fill="#3f8fd6"/>
  <path d="M0 640Q400 500 800 640V800H0z" fill="#d9d3ea"/>
  <!-- 3. Contact shadow: what it stands on, one step darker -->
  <ellipse cx="400" cy="645" rx="170" ry="22" fill="#9a8fc0"/>
  <!-- 4. Subject: the whole shape in its main colour -->
  <path d="M250 400a150 150 0 0 1 300 0v200q0 40-40 40H290q-40 0-40-40z" fill="#ff8a4c"/>
  <!-- 5. Shadow plane: the right side again, darker, with a curved inner edge -->
  <path d="M460 263a150 150 0 0 1 90 137v200q0 40-40 40h-50q40-190 0-377z" fill="#dd6530"/>
  <!-- 6. The face or key detail, inside x 200 to 650, y 200 to 560 -->
  <circle cx="345" cy="410" r="20" fill="#1b1a45"/>
  <circle cx="435" cy="410" r="20" fill="#1b1a45"/>
  <path d="M365 460q25 24 50 0" fill="none" stroke="#1b1a45" stroke-width="12" stroke-linecap="round"/>
  <!-- 7. One highlight, upper left -->
  <path d="M285 400q10-65 60-90" fill="none" stroke="#ffb98f" stroke-width="16" stroke-linecap="round"/>
</svg>
```

## The colour in game.json

`color` fills the page around the cover and sits behind white text. Take it from the cover: the backdrop if that is dark, otherwise a deep version of the backdrop or subject colour. It needs 4.5:1 contrast with white; check suggests a darker one if it fails. It should differ clearly from the cover's left edge unless both are the same dark colour.

## Before you finish

- [ ] It shows this game, not just its genre.
- [ ] The light comes from the upper left on everything, and the subject stands on something.
- [ ] The subject is inside the safe area, with backdrop to every edge.
- [ ] No title or words.
- [ ] `npm run check` passes with no cover errors.
- [ ] You looked at it at full size, cropped, and at 88 pixels beside the other covers. At 88 you can still tell what it is.

```sh
node .claude/skills/add-or-patch-game/scripts/cover-sheet.mjs games/<slug>/cover.svg <temporary folder>/sheet.png
```

Expect to redraw something after the first look: shapes that seemed fine as numbers often join up badly.

## When the owner sends their own picture

Their art comes before this style. Turn it into `cover.svg` like this:

- Crop to a square without the title, which the site already shows beside it. Keep the action in the middle, because the homepage cuts a curve from the left side.
- Shrink it to 800 by 800 at most. Pixel art goes down to its true size, with `image-rendering:pixelated` on the `<image>`. Aim for under 300 KB.
- Embed it: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800"><image width="800" height="800" href="data:image/png;base64,..."/></svg>`
- Take `color` from the picture's darkest large area, and look at it on the homepage and at 88px like any other cover. `games/lifeline/` is an example.
