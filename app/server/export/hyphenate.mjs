/**
 * TeX / Liang soft-hyphenation engine for print book typography.
 * Wraps the ISC-licensed `hyphen` Knuth-Liang pattern tables (`en-us` default,
 * and the Reader's tables for other languages) and inserts
 * Unicode soft hyphens (\u00AD) at genuine TeX syllable breaks while leaving
 * URLs, emails, short words, and ALL-CAPS acronyms untouched.
 */
import { hyphenatorFor } from '../../ui/reader/hyphenate.js';
import hyphenEnUs from 'hyphen/en-us/index.js';

const DEFAULT_HYPHENATE = hyphenEnUs.hyphenateSync;
const WORD_CACHE = new Map();
const MAX_CACHE_ENTRIES = 50000;

function filterBreaks(hyphenated, leftMin, rightMin) {
  if (!hyphenated.includes('\u00AD')) return hyphenated;
  const parts = hyphenated.split('\u00AD');
  const plainLen = hyphenated.length - (parts.length - 1);
  let out = parts[0];
  let offset = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    const rightRemain = plainLen - offset;
    if (offset >= leftMin && rightRemain >= rightMin) {
      out += '\u00AD' + parts[i];
    } else {
      out += parts[i];
    }
    offset += parts[i].length;
  }
  return out;
}

/**
 * Hyphenate a single alphabetic word using Knuth-Liang TeX US English patterns.
 */
export function hyphenateWord(word, { leftMin = 2, rightMin = 3, minLength = 6 } = {}) {
  if (!word || word.length < minLength) return word;
  // Skip ALL-CAPS acronyms and non-alphabetic tokens
  if (/^[A-Z]+$/.test(word)) return word;
  if (!/^[A-Za-z]+$/.test(word)) return word;

  const cacheKey = `${leftMin}:${rightMin}:${word}`;
  const cached = WORD_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  const raw = DEFAULT_HYPHENATE(word, { hyphenChar: '\u00AD', minWordLength: minLength });
  const result = filterBreaks(raw, leftMin, rightMin);

  if (WORD_CACHE.size >= MAX_CACHE_ENTRIES) WORD_CACHE.clear();
  WORD_CACHE.set(cacheKey, result);
  return result;
}

/**
 * Insert soft hyphens into plain text prose, leaving URLs, emails, numbers,
 * ALL-CAPS acronyms, and short words untouched.
 */
export function hyphenateText(text, options = {}) {
  const s = String(text ?? '');
  if (!s) return s;
  return s.replace(/https?:\/\/\S+|\bwww\.\S+|\S+@\S+|[A-Za-z]{6,}/gi, (token) => {
    if (/:\/\/|@|^www\./i.test(token)) return token;
    return hyphenateWord(token, options);
  });
}

/**
 * How the words of a book in this language are broken: English as above, others as the Reader breaks them. A language
 * without tables is left whole. The words come in pieces, as they stand between italics and note marks, so that none is
 * known to be the last; a word with a break of its own keeps that one.
 */
export async function hyphenateIn(lang) {
  if (/^en\b/i.test(lang || 'en')) return hyphenateText;
  const { soften } = await hyphenatorFor(lang);
  return (text) => String(text ?? '').split(/(https?:\/\/\S+|\bwww\.\S+|\S+@\S+|\S*\u00AD\S*)/i).map((part, i) => (i % 2 ? part : soften(part, true))).join('');
}
