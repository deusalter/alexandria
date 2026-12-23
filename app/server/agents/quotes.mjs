// Whether an agent's quotation really stands in the archive.
//
// A quotation counts as word for word after folding three things only: a run of spaces of any kind and
// line breaks is one space, and typographic quotation marks are the plain ' and ". Case, dashes,
// ellipses, hyphens, accents and every letter have to be the same.

const SPACE_RE = /[\s\u00a0\u200b\ufeff]/;
const SINGLE_RE = /[\u2018\u2019\u201a\u201b]/;
const DOUBLE_RE = /[\u201c\u201d\u201e\u201f]/;
// An accent may stand as a character of its own after its letter.
const WORD_RE = /[\p{L}\p{N}\p{M}]/u;
const DIGIT_RE = /\p{N}/u;
// can't, well-known, 1,000, 10:30, 1/2: these hold a word or a number together.
const IN_WORD_RE = /['\-\u2010\u2011]/;
const IN_NUMBER_RE = /[.,:/]/;
// Scripts written without spaces have no edge of a word to look for.
const UNSPACED_RE = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

export function foldQuote(text) {
  const src = String(text ?? '');
  let folded = '';
  const at = [];
  for (let i = 0; i < src.length; i++) {
    let ch = src[i];
    if (SPACE_RE.test(ch)) {
      if (folded.endsWith(' ')) continue;
      ch = ' ';
    } else if (SINGLE_RE.test(ch)) ch = "'";
    else if (DOUBLE_RE.test(ch)) ch = '"';
    folded += ch;
    at.push(i);
  }
  return { folded, at };
}

const isWord = (ch) => Boolean(ch) && WORD_RE.test(ch) && !UNSPACED_RE.test(ch);
const holds = (before, ch, after) => Boolean(ch) && (
  (IN_WORD_RE.test(ch) && isWord(before) && isWord(after)) ||
  (IN_NUMBER_RE.test(ch) && DIGIT_RE.test(before || '') && DIGIT_RE.test(after || '')));

/** Whether a cut before the character at `i` goes through a word or a number. */
function splitsWord(text, i) {
  const [a, b, c, d] = [text[i - 2], text[i - 1], text[i], text[i + 1]];
  if (isWord(b) && isWord(c)) return true;
  if (holds(b, c, d) || holds(a, b, c)) return true;
  // The minus belongs to its number.
  return /[-\u2212]/.test(b || '') && DIGIT_RE.test(c || '') && !isWord(a);
}

// What an agent was sent may hold a link whose name was kept from it: [[…]], [[…|words]] or [words](…). A quotation
// of that stands for the real link.
const KEPT = /(\[\[(?:…|\.\.\.)|\]\((?:…|\.\.\.)\))/;
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function withKept(wanted) {
  if (!KEPT.test(wanted)) return null;
  const parts = wanted.split(KEPT);
  return new RegExp(parts.map((part, i) => {
    if (i % 2 === 0) {
      // A link's words that only said the name were kept too: […](…).
      return parts[i + 1]?.startsWith('](') && part.endsWith('[…') ? literal(part.slice(0, -1)) + '[^[\\]]*?' : literal(part);
    }
    if (part.startsWith(']')) return '\\]\\((?:<[^<>\\n]*>|(?:[^()\\n]|\\([^()\\n]*\\))+)\\)';
    // With no words of yours left, the whole of the link is between the brackets.
    return parts[i + 1].startsWith(']]') ? '\\[\\[[^[\\]]*?' : '\\[\\[[^[\\]|]*?(?:\\\\(?=\\|))?';
  }).join(''), 'g');
}

const WORDS_RE = new RegExp(`${UNSPACED_RE.source}|(?:(?!${UNSPACED_RE.source})[\\p{L}\\p{N}])+`, 'gu');
const wordsOf = (text) => foldQuote(text).folded.toLowerCase().match(WORDS_RE) || [];
const runsOf = (words, n) => words.slice(0, Math.max(0, words.length - n + 1)).map((_, i) => words.slice(i, i + n).join(' '));

/**
 * Tells of an excerpt whether most of it stands in `text`. It may have been cut anywhere, and the text written on since,
 * so this looks for its runs of four words: single ones stand everywhere.
 */
export function excerptsOf(text) {
  const words = wordsOf(text);
  const sets = new Map();
  return (excerpt) => {
    const its = wordsOf(excerpt);
    if (!its.length) return false;
    const n = Math.min(4, its.length);
    if (!sets.has(n)) sets.set(n, new Set(runsOf(words, n)));
    const runs = runsOf(its, n);
    return runs.filter((run) => sets.get(n).has(run)).length * 2 > runs.length;
  };
}

/** `quote` in the words `text` has, or null when it is not there. */
export function realQuote(text, quote) {
  if (String(text).includes(quote)) return quote;
  return KEPT.test(quote) ? locateQuote(text, quote)?.quote ?? null : null;
}

/** A word or two prove nothing: "of the" stands in every book. */
export function isLongEnoughToQuote(quote) {
  const q = foldQuote(quote).folded.trim();
  if (UNSPACED_RE.test(q)) return q.replace(/\s/g, '').length >= 6;
  return q.split(' ').filter((w) => WORD_RE.test(w)).length >= 3 || q.replace(/[^\p{L}\p{N}\p{M}]/gu, '').length >= 16;
}

/**
 * Where `quote` stands in `text`: `{ start, end, quote }` in the text's own characters, with the
 * text's own words, or null.
 */
export function locateQuote(text, quote) {
  const src = String(text ?? '');
  const { folded, at } = foldQuote(src);
  const wanted = foldQuote(quote).folded.trim();
  if (!wanted) return null;
  const kept = withKept(wanted);
  const places = kept
    ? [...folded.matchAll(kept)].map((found) => [found.index, found.index + found[0].length])
    : [];
  for (let from = folded.indexOf(wanted); !kept && from !== -1; from = folded.indexOf(wanted, from + 1)) places.push([from, from + wanted.length]);
  for (const [from, to] of places) {
    if (splitsWord(folded, from) || splitsWord(folded, to)) continue;
    const start = at[from];
    const end = at[to - 1] + 1;
    return { start, end, quote: src.slice(start, end) };
  }
  return null;
}
