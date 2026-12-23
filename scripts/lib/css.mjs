/** Addresses a stylesheet loads, from url(...) and @import. Comments and ordinary text are skipped. */
export function cssAddresses(css) {
  const pattern =
    /\/\*[^]*?(?:\*\/|$)|(?:url\(\s*|@import\s+)(?:"([^"\\]*(?:\\[^][^"\\]*)*)"|'([^'\\]*(?:\\[^][^'\\]*)*)')|url\(\s*([^"')\s][^)]*)\)|"[^"\\\n]*(?:\\[^][^"\\\n]*)*"|'[^'\\\n]*(?:\\[^][^'\\\n]*)*'/gi;
  return [...css.matchAll(pattern)].map((match) => (match[1] ?? match[2] ?? match[3])?.trim()).filter(Boolean);
}
