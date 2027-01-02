// Where a word may be broken at the end of a line. Neither Electron nor Edge does this by itself,
// and justified lines gape without it. The page is set with soft hyphens (U+00AD) at these places;
// they are never part of the book's text: offsets.js skips them and copying removes them.
export const SHY = '\u00AD';
/** Words as the browser gives them, with the letters and spaces they are written with (lines.js holds some lines together). */
export const asWritten = (s) => s.replaceAll(SHY, '').replaceAll('\u00A0', ' ');
const OF = '../vendor/hyph-utf8/', LOAD = { en: () => import('../vendor/hyphen/en-us.js') }; for (const id of ['da', 'de', 'el', 'es', 'fr', 'it', 'la', 'nl', 'pl', 'pt']) LOAD[id] = () => import(`${OF}${id}.js`);
const ready = new Map(), here = new Map();

const WORD = /[\p{L}\p{M}](?:[\p{L}\p{M}'’]*[\p{L}\p{M}])?/gu;   // without the quotation marks around it
const letters = (w) => { const s = /\p{M}/u.test(w) ? w.normalize('NFC') : w; let n = 0; for (const c of s) if (c !== "'" && c !== '’') n++; return n; };   // an accent written apart or an apostrophe is not one more letter
const MIN_WORD = 6, MIN_START = 2, MIN_END = 4, LONG = 9, INSIDE = 4;

// Liang's algorithm over a trie whose nodes are {letter: next}, a level index, or [next, level index].
function breaksIn(word, [levels, trie, exceptions]) {
  if (Object.hasOwn(exceptions, word)) return exceptions[word].filter((i) => i >= MIN_START && letters(word.slice(i)) >= MIN_END);
  const dotted = '.' + word + '.';
  const best = new Array(dotted.length + 1).fill(0);
  for (let from = 0; from < dotted.length; from++) {
    let node = trie;
    for (let i = from; i < dotted.length; i++) {
      const hit = node[dotted[i]];
      if (hit === undefined) break;
      const level = Array.isArray(hit) ? hit[1] : typeof hit === 'number' ? hit : -1;
      // A pattern that starts at the dot carries no level for the dot itself.
      if (level >= 0) levels[level].forEach((v, k) => { const at = from + k + (from === 0 ? 1 : 0); if (v > best[at]) best[at] = v; });
      if (typeof hit === 'number') break;
      node = Array.isArray(hit) ? hit[0] : hit;
    }
  }
  const out = [];
  for (let i = MIN_START; i <= word.length - MIN_END; i++) if ((best[i + 1] & 1) && letters(word.slice(i)) >= MIN_END) out.push(i);
  return out;
}

export function makeHyphenator(patterns, lang = 'en') {
  const seen = new Map();
  const breaks = (word) => {
    let b = seen.get(word);
    if (!b) {
      const one = word.normalize('NFC'); b = breaksIn(one.toLowerCase().replaceAll('’', "'"), patterns);
      // Written with its accents apart: the same places, and never between a letter and its accent.
      if (one !== word) { const at = new Set(b); b = [...word].reduce((n, c) => [...n, n.at(-1) + c.length], [0]).filter((i) => !/^\p{M}/u.test(word.slice(i)) && at.has(word.slice(0, i).normalize('NFC').length)); }
      seen.set(word, b);
    }
    return b;
  };
  // A capitalised word is most often a name: it is left whole unless it is long, and then broken well inside it.
  // In German every noun has a capital, and is broken like any other word, but not UNESCO.
  // A text that carries its own soft hyphens is left alone, or they could not be told apart from ours.
  // The last word is left whole too: half a word is a poor last line. goesOn: these are not the last words of the paragraph.
  const soften = (text, goesOn = false) => text.includes(SHY) ? text : text.replace(WORD, (w, at) => {
    const name = w[0] !== w[0].toLowerCase() && (lang !== 'de' || w === w.toUpperCase()), all = letters(w); if (all < (name ? LONG : MIN_WORD) || (!goesOn && text.length - at - w.length < 3)) return w;
    let b = breaks(w); if (name) b = b.filter((i) => { const n = letters(w.slice(0, i)); return n >= INSIDE && all - n >= INSIDE; }); if (!b.length) return w;
    let out = '', last = 0;
    for (const i of b) { out += w.slice(last, i) + SHY; last = i; }
    return out + w.slice(last);
  });
  return { breaks, soften };
}

const plain = { breaks: () => [], soften: (t) => t };
// The hyphenator for a language, or one that does nothing when we have no patterns for it.
export const keyOf = (lang) => String(lang || 'en').toLowerCase().split(/[-_]/)[0];
export function hyphenatorFor(lang) {
  const key = keyOf(lang);
  if (!LOAD[key]) return Promise.resolve(plain);
  if (!ready.has(key)) ready.set(key, LOAD[key]().then((m) => makeHyphenator(m.default, key), () => plain).then((hy) => { here.set(key, hy); return hy; }));
  return ready.get(key);
}
// The same without waiting, for one that was asked for before.
export const hyphenatorHere = (lang) => here.get(keyOf(lang)) || plain;
