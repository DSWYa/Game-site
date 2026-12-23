// The rules for cover.svg: a self-contained 800 by 800 picture that cannot run code.
import { cssAddresses } from './css.mjs';
import { parseXml } from './xml.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const ACTIVE = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'handler', 'listener']);
const REDRAW = 'Ask Claude to redraw the cover as one plain SVG picture.';

export function checkCover(bytes, { title, error, warn }) {
  let cover;
  try {
    cover = parseXml(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (problem) {
    const reason = problem instanceof TypeError ? 'it is not saved as UTF-8 text' : problem.message;
    error(`cover.svg would not show, because ${reason}.`, REDRAW);
    return;
  }
  const { elements, doctype, instructions } = cover;
  const root = elements[0];
  if (root.name !== 'svg' || root.attributes.xmlns !== SVG) {
    error('cover.svg is not a complete SVG picture, so browsers would not show it.', `It must start with <svg xmlns="${SVG}" ...>. ${REDRAW}`);
    return;
  }

  const { width, height, viewBox = '' } = root.attributes;
  const box = viewBox.trim().split(/[\s,]+/).map(Number);
  const side = (value) => value === undefined || value === '100%' || /^\s*800(?:\.0+)?(?:px)?\s*$/.test(value);
  if (!(side(width) && side(height) && box.length === 4 && box[2] === 800 && box[3] === 800)) {
    error('cover.svg is not 800 by 800.', 'Its first line needs width="800" height="800" viewBox="0 0 800 800", with the drawing made to fit.');
  }

  if (doctype || instructions.some(({ name, text }) => name !== 'xml' || /encoding\s*=\s*["'](?!utf-8["'])/i.test(text))) {
    error('cover.svg contains special instructions that a picture does not need and that could hide code.', 'Remove the <!DOCTYPE ...> and <?...?> lines.');
  }

  let active = false;
  let outside = false;
  const visit = (address) => {
    const start = address.replace(/[\s\p{Cc}]+/gu, '').toLowerCase();
    if (start && !start.startsWith('#') && !start.startsWith('data:image/') && !start.startsWith('data:font/')) outside = true;
  };
  for (const { name, attributes, text } of elements) {
    const local = name.split(':').at(-1).toLowerCase();
    if (ACTIVE.has(local)) active = true;
    if (local === 'style') cssAddresses(text).forEach(visit);
    for (const [key, value] of Object.entries(attributes)) {
      const attribute = key.split(':').at(-1).toLowerCase();
      if (attribute.startsWith('on') || /javascript:|vbscript:|data:text\//i.test(value.replace(/[\s\p{Cc}]+/gu, ''))) active = true;
      if ((attribute === 'href' && local !== 'a') || attribute === 'src') visit(value);
      else if (!key.startsWith('xmlns')) cssAddresses(value).forEach(visit);
    }
    if (local === 'text' && title && normal(allText(elements)).includes(normal(title))) {
      warn('cover.svg seems to have the title written on it. The site already shows the title.', 'Ask Claude to redraw the cover without the title.');
    }
  }
  if (active) error('cover.svg contains a script or other active code. Covers must be plain pictures.', REDRAW);
  if (outside) error('cover.svg uses a picture, font or style from outside the file, which browsers will not load in a cover.', REDRAW);
}

const allText = (elements) => elements.filter(({ name }) => /(?:^|:)(?:text|tspan|textPath)$/.test(name)).map(({ text }) => text).join('');
const normal = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || '\0';
