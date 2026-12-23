// Finds the plain addresses a script loads. It splits the code into words, strings and symbols,
// so nothing inside a comment, a template string or an ordinary string is mistaken for code.

// Runs of plain characters are matched in one step: pictures stored in strings can be many megabytes long.
const TOKEN = new RegExp(
  [
    /(?<skip>[\s\uFEFF]+|\/\/[^\n\r]*|\/\*[^]*?(?:\*\/|$)|<!--[^\n\r]*)/,
    /(?<word>[\p{ID_Start}$_#\\][\p{ID_Continue}$\u200c\u200d\\]*)/,
    /(?<number>\.?\d[\w.]*)/,
    /(?<string>"[^"\\\n\r]*(?:\\(?:\r\n|[^])[^"\\\n\r]*)*"?|'[^'\\\n\r]*(?:\\(?:\r\n|[^])[^'\\\n\r]*)*'?)/,
    /(?<symbol>[^])/,
  ].map((part) => part.source).join('|'),
  'uy',
);
const REGEX = /\/(?:\\[^\n\r]|\[(?:\\[^\n\r]|[^\]\\\n\r])*\]|[^/\\[\n\r])+\/[\p{ID_Continue}$]*/uy;
const TEMPLATE_TEXT = /[^\\`$]*(?:(?:\\[^]|\$(?!\{))[^\\`$]*)*(?:`|\$\{|\\?$)/uy;
// After these words a slash starts a regular expression; after other words it divides.
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'do', 'else', 'instanceof', 'yield', 'await']);

/** `[{ type: 'word' | 'number' | 'string' | 'symbol' | 'other', value }]` */
export function tokenize(code) {
  const tokens = [];
  const braces = []; // true where a "{" opened a ${...} inside a template string
  let at = 0;

  const templateText = () => {
    TEMPLATE_TEXT.lastIndex = at;
    const text = TEMPLATE_TEXT.exec(code)[0];
    at += text.length;
    if (text.endsWith('${')) {
      braces.push(true);
      tokens.push({ type: 'symbol', value: '(' }); // the code inside stands alone
    } else {
      tokens.push({ type: 'other', value: '' });
    }
  };

  while (at < code.length) {
    if (code[at] === '/' && code[at + 1] !== '/' && code[at + 1] !== '*' && startsRegex(tokens.at(-1))) {
      REGEX.lastIndex = at;
      const found = REGEX.exec(code);
      if (found) {
        at += found[0].length;
        tokens.push({ type: 'other', value: '' });
        continue;
      }
    }
    TOKEN.lastIndex = at;
    const { groups, 0: raw } = TOKEN.exec(code);
    at += raw.length;
    if (groups.skip !== undefined) continue;
    if (groups.string !== undefined) {
      tokens.push({ type: 'string', value: unescape(raw.slice(1, raw.at(-1) === raw[0] && raw.length > 1 ? -1 : undefined)) });
    } else if (groups.word !== undefined) {
      tokens.push({ type: 'word', value: raw });
    } else if (groups.number !== undefined) {
      tokens.push({ type: 'number', value: raw });
    } else if (raw === '`') {
      templateText();
    } else if (raw === '}' && braces.pop()) {
      templateText();
    } else {
      if (raw === '{') braces.push(false);
      tokens.push({ type: 'symbol', value: raw });
    }
  }
  return tokens;
}

function startsRegex(previous) {
  if (!previous) return true;
  if (previous.type === 'word') return BEFORE_REGEX.has(previous.value);
  return previous.type === 'symbol' && !')]}'.includes(previous.value);
}

const unescape = (text) =>
  text.replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\}|(\r\n|[^]))/gi, (all, x, u, long, other) => {
    const point = parseInt(x ?? u ?? long, 16);
    if (point <= 0x10ffff) return String.fromCodePoint(point);
    if (other === undefined) return all;
    return { n: '\n', r: '\r', t: '\t', '\n': '', '\r\n': '' }[other] ?? other;
  });

/**
 * `{ loads: [{ how, address }], indexedDB, serviceWorker }`. `how` is 'import', 'fetch', 'worker',
 * 'audio' or 'src'. Only an address written as one whole string counts: 'levels/' + n is skipped.
 */
export function scanScript(code) {
  const tokens = tokenize(code);
  const loads = [];
  const is = (index, value) => tokens[index]?.value === value && tokens[index].type !== 'string';
  const text = (index) => (tokens[index]?.type === 'string' ? tokens[index].value : undefined);
  const ends = (index) => tokens[index] === undefined || is(index, ')') || is(index, ',') || is(index, ';') || is(index, '}');
  const add = (how, index) => {
    if (text(index) !== undefined) loads.push({ how, address: text(index) });
  };
  let indexedDB = false;
  let serviceWorker = false;

  tokens.forEach((token, i) => {
    if (token.type === 'string') {
      if (token.value === 'indexedDB' && is(i - 1, '[')) indexedDB = true;
      return;
    }
    if (token.type !== 'word') return;
    const property = is(i - 1, '.');
    const argument = is(i + 1, '(') && ends(i + 3) ? i + 2 : -1;
    switch (token.value) {
      case 'import':
        if (property) break;
        add('import', i + 1);
        add('import', argument);
        break;
      case 'from':
        if (!property) add('import', i + 1);
        break;
      case 'fetch':
        if (!property || ['window', 'self', 'globalThis'].includes(tokens[i - 2]?.value)) add('fetch', argument);
        break;
      case 'importScripts':
        add('worker', argument);
        break;
      case 'Worker':
      case 'SharedWorker':
        if (is(i - 1, 'new')) add('worker', argument);
        break;
      case 'Audio':
        if (is(i - 1, 'new')) add('audio', argument);
        break;
      case 'src': {
        // A string with nothing after it on the next line also ends the statement.
        const next = tokens[i + 3];
        if (property && is(i + 1, '=') && (ends(i + 3) || next?.type === 'word')) add('src', i + 2);
        break;
      }
      case 'indexedDB':
        indexedDB = true;
        break;
      case 'serviceWorker':
        if (property) serviceWorker = true;
        break;
    }
  });
  return { loads, indexedDB, serviceWorker };
}
