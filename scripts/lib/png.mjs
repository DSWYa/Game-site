import { inflateSync } from 'node:zlib';

/** Decode a browser screenshot (8-bit RGB or RGBA PNG, not interlaced) to `{ width, height, channels, pixels }`. */
export function decodePng(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || !channels || png[28] !== 0) throw new Error('Unsupported kind of PNG');

  const parts = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const data = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1);
    const row = y * stride;
    const filter = data[from];
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[row + x - channels] : 0;
      const up = y ? pixels[row + x - stride] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = y && x >= channels ? pixels[row + x - stride - channels] : 0;
        const toLeft = Math.abs(up - corner);
        const toUp = Math.abs(left - corner);
        const toCorner = Math.abs(left + up - 2 * corner);
        guess = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
      pixels[row + x] = data[from + 1 + x] + guess;
    }
  }
  return { width, height, channels, pixels };
}

const STEP = 8; // smallest colour change (of 255) that counts as an edge
const EDGES = 24; // a two-letter label has more edges than this

/**
 * True when a screenshot shows nothing: one flat colour, or a smooth gradient.
 * Counts sharp changes between neighbours, so a small "Press start" on black is not blank.
 */
export function isBlank({ width, height, channels, pixels }) {
  const stride = width * channels;
  let edges = 0;
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const at = y * stride + x * channels;
      for (let c = 0; c < 3; c++) {
        const value = pixels[at + c];
        if (Math.abs(value - pixels[at + c - channels]) >= STEP || Math.abs(value - pixels[at + c - stride]) >= STEP) {
          if (++edges > EDGES) return false;
          break;
        }
      }
    }
  }
  return true;
}
