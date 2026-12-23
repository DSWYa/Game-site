/**
 * A small strict XML reader. Browsers show nothing at all for an SVG with a mistake in it.
 * Returns `{ elements: [{ name, attributes, text }], doctype, instructions }`, root first,
 * or throws an Error naming the mistake.
 */
export function parseXml(source) {
  const xml = source.replace(/^\uFEFF/, '');
  const pattern =
    /<!--(?:(?!--)[^])*-->|<!\[CDATA\[([^]*?)\]\]>|<\?([\w:.-]+)([^]*?)\?>|(<!DOCTYPE[^>[]*(?:\[[^]*?\]\s*)?>)|<\/([^\s<>/]+)\s*>|<([\p{L}_][\p{L}\p{N}_:.-]*)((?:\s+[^\s<>/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/uy;
  const elements = [];
  const instructions = [];
  const open = [];
  let doctype = false;

  while (pattern.lastIndex < xml.length) {
    const at = pattern.lastIndex;
    const match = pattern.exec(xml);
    const line = () => xml.slice(0, at).split('\n').length;
    if (!match) throw new Error(`the code on line ${line()} is not written correctly`);
    const [, cdata, instruction, instructionText, isDoctype, closing, opening, attributeText, selfClosing, text] = match;

    if (instruction !== undefined) {
      if (instruction.toLowerCase() === 'xml' && at !== 0) throw new Error('the <?xml ...?> line must come first');
      instructions.push({ name: instruction, text: instructionText });
    } else if (isDoctype) {
      doctype = true;
    } else if (closing !== undefined) {
      const expected = open.pop();
      if (expected?.name !== closing) throw new Error(`</${closing}> on line ${line()} does not match an opening tag`);
    } else if (opening !== undefined) {
      if (!open.length && elements.length) throw new Error('there is something after the closing </svg>');
      const attributes = {};
      for (const [, name, double, single] of attributeText.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        if (Object.hasOwn(attributes, name)) throw new Error(`"${name}" is written twice on line ${line()}`);
        attributes[name] = decode(double ?? single, line);
      }
      const element = { name: opening, attributes, text: '' };
      elements.push(element);
      if (!selfClosing) open.push(element);
    } else if (cdata !== undefined || text !== undefined) {
      const value = cdata ?? decode(text, line);
      if (open.length) open.at(-1).text += value;
      else if (value.trim()) throw new Error(`there is loose text on line ${line()}`);
    }
  }
  if (open.length) throw new Error(`<${open.at(-1).name}> is never closed, so the file may be cut off`);
  if (!elements.length) throw new Error('the file is empty');
  return { elements, doctype, instructions };
}

function decode(text, line) {
  return text.replace(/&(?:#x([0-9a-f]+);|#(\d+);|(amp|lt|gt|quot|apos);)?/gi, (all, hex, decimal, name) => {
    if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name] ?? bad();
    const point = hex ? parseInt(hex, 16) : decimal ? Number(decimal) : NaN;
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : bad();
  });
  function bad() {
    throw new Error(`the "&" on line ${line()} must be written as "&amp;"`);
  }
}
