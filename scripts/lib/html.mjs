// Finds everything a game page loads, without running it.
import { cssAddresses } from './css.mjs';
import { scanScript } from './js.mjs';

const ATTRIBUTES = /([^\s"'<>/=\0]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const TAG =
  /<!--(?:-?>|[^]*?(?:--!?>|$))|<(script|style|textarea|title|noscript)\b((?:"[^"]*"|'[^']*'|[^"'>])*)>([^]*?)(<\/\1(?=[\s/>])[^>]*>|$)|<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;
const JAVASCRIPT = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

const decode = (text) =>
  text
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));?/gi, (all, hex, decimal) => {
      const point = hex ? parseInt(hex, 16) : Number(decimal);
      return point <= 0x10ffff ? String.fromCodePoint(point) : all;
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

function readAttributes(source) {
  const attributes = {};
  for (const [, name, double, single, bare] of source.matchAll(ATTRIBUTES)) {
    attributes[name.toLowerCase()] ??= decode(double ?? single ?? bare ?? '').trim();
  }
  return attributes;
}

/**
 * `{ loads: [{ how, address }], base, cutOff, indexedDB, serviceWorker }`.
 * `how` is one of scanScript's, or 'script', 'style', 'media', 'frame', 'css', 'extra' or 'link'.
 */
export function scanPage(html) {
  const found = { loads: [], base: undefined, cutOff: false, indexedDB: false, serviceWorker: false, elements: 0 };
  const add = (how, address) => address && found.loads.push({ how, address });

  for (const match of html.matchAll(TAG)) {
    const [, rawName, rawAttributes, content, close, name = rawName, attributes = rawAttributes] = match;
    if (!name) continue; // a comment
    found.elements++;
    const tag = name.toLowerCase();
    const a = readAttributes(attributes);
    if (a.style) cssAddresses(a.style).forEach((address) => add('css', address));

    switch (tag) {
      case 'script':
        if (!close) found.cutOff = true;
        if (a.src !== undefined) {
          if (JAVASCRIPT.test(a.type ?? '')) add('script', a.src);
        } else if (JAVASCRIPT.test(a.type ?? '')) {
          const script = scanScript(content);
          found.loads.push(...script.loads);
          found.indexedDB ||= script.indexedDB;
          found.serviceWorker ||= script.serviceWorker;
        } else if (a.type?.toLowerCase() === 'importmap') {
          importMapAddresses(content).forEach((address) => add('import', address));
        }
        break;
      case 'style':
        cssAddresses(content).forEach((address) => add('css', address));
        break;
      case 'base':
        found.base ??= a.href;
        break;
      case 'link': {
        const rel = (a.rel ?? '').toLowerCase().split(/\s+/);
        if (rel.includes('stylesheet')) add('style', a.href);
        else if (rel.some((word) => /icon|manifest|preload|prefetch/.test(word))) add('extra', a.href);
        break;
      }
      case 'a':
      case 'area':
        add('link', a.href);
        break;
      case 'iframe':
      case 'frame':
      case 'embed':
        add('frame', a.src);
        break;
      case 'object':
        add('frame', a.data);
        break;
      case 'img':
      case 'audio':
      case 'video':
      case 'source':
      case 'track':
      case 'input':
        add('media', a.src);
        add('media', a.poster);
        // "small.png 1x, big.png 2x": addresses end at a space. Data addresses contain commas, so skip those.
        if (a.srcset && !/\bdata:/i.test(a.srcset)) {
          a.srcset.split(/,\s+/).forEach((part) => add('media', part.trim().split(/\s/)[0]));
        }
        break;
      case 'image':
      case 'use':
      case 'feimage':
        add('media', a.href ?? a['xlink:href']);
        break;
    }
  }
  return found;
}

function importMapAddresses(json) {
  try {
    const { imports = {}, scopes = {} } = JSON.parse(json);
    return [imports, ...Object.values(scopes)].flatMap((map) => Object.values(map)).filter((address) => typeof address === 'string');
  } catch {
    return []; // Smoke reports the broken page.
  }
}
