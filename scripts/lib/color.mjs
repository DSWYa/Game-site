// WCAG contrast against white, for the panel colour behind white text.

const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (rgb) => 1.05 / (luminance(rgb) + 0.05);

/** Contrast ratio between `#rrggbb` and white, from 1 to 21. */
export const contrastWithWhite = (hex) => contrast(channels(hex));

/** The same colour, darkened just enough to reach `ratio` against white. */
export function darkenTo(hex, ratio) {
  let rgb = channels(hex);
  while (contrast(rgb) < ratio) rgb = rgb.map((value) => Math.floor(value * 0.97));
  return `#${rgb.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}
