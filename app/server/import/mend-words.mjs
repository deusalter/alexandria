// Mends words broken by scanning or conversion (`¬`, soft hyphens, line-end and hyphen-space breaks,
// cross-page broken words) and stray scan spaces before punctuation (while preserving French spacing,
// real hyphens, dashes, broken dialogue, poetry, plays, code and tables).
import hyphenEnUs from 'hyphen/en-us/index.js';
import { knowsHyphenated, knowsWord } from '../dictionary/english.mjs';
import { countTextWords, normalizeRanges, normalizeReadings } from './common.mjs';

const { hyphenateSync } = hyphenEnUs;

const KEEP_HYPHEN_PREFIXES = new Set([
  'self', 'non', 'anti', 'semi', 'ex', 'all', 'cross', 'vice', 'quasi', 'pseudo', 'counter', 'half', 'well', 'ill',
]);
const FRENCH_STOPWORDS = new Set([
  'le', 'la', 'les', 'de', 'des', 'du', 'un', 'une', 'et', 'dans', 'sur', 'pour', 'que', 'qui', 'ne', 'pas', 'est', 'sont', 'avec', 'mais', 'ce', 'cette', 'ces', 'nous', 'vous', 'aux', 'au',
]);
// Unambiguously French words (excluding English homographs like `on`, `son`, `comment`) for short texts without a Language header.
const FRENCH_SHORT_CUES = new Set([
  ...FRENCH_STOPWORDS,
  'bonjour', 'bonsoir', 'salut', 'merci', 'oui', 'non', 'pourquoi', 'quand', 'quoi',
  'allez', 'allons', 'faites', 'êtes', 'avez', 'suis', 'très', 'bien', 'tout', 'tous', 'toute', 'toutes',
  'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'sa', 'ses', 'notre', 'votre', 'leur', 'leurs',
  'je', 'tu', 'il', 'elle', 'ils', 'elles', 'moi', 'toi', 'lui', 'eux',
  'ici', 'là', 'alors', 'donc', 'aussi', 'déjà', 'jamais', 'toujours', 'encore', 'peut', 'faut',
]);
const FRENCH_DIACRITIC_RE = /[éèêëàâçùûôîœæ]/i;
const LEADING_ELISIONS = new Set([
  'round', 'cause', 'bout', 'em', 'tis', 'twas', 'twere', 'twill', 'twould', 'neath', 'gainst',
  'mid', 'midst', 'mong', 'mongst', 'fore', 'til', 'till', 'scuse', 'cello', 'plane', 'phone',
  'n', 's', 'd', 'll', 've', 're', 'm', 't', 'er', 'im', 'is', 'ave', 'ere', 'ouse', 'ead',
  'and', 'art', 'igh', 'old', 'ome', 'ope', 'orse', 'our', 'un', 'uns', 'fraid', 'spect', 'spose',
]);
const ENGLISH_STOPWORDS = new Set([
  'the', 'of', 'and', 'to', 'in', 'that', 'is', 'was', 'for', 'with', 'are', 'not', 'you', 'they', 'from', 'have', 'had', 'this', 'but',
]);
// Short two-letter words that could meet across broken dialogue ("do- or", "he- at", "be- at"):
// only join mid-line when TeX hyphenation actually allows a break between them ("in- to" -> "into").
const SHORT_GUARD_WORDS = new Set([
  'am', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it', 'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
]);
// Bound English suffixes that exist as archaic/dialect dictionary entries (`ing`, `ed`, `ment`, `ness`)
// so broken words like `Wait-<br/>ing` are not mistaken for two standalone dialogue words.
const BOUND_SUFFIXES = new Set([
  'ing', 'ings', 'ed', 'est', 'tion', 'tions', 'sion', 'sions', 'ment', 'ments', 'ness', 'ful', 'ible',
]);

const BARE_PAGE_NUM_RE = /^\s*(?:[-—–[\]().]*\s*\d{1,4}\s*[-—–[\]().]*|page\s+\d{1,4}|p\.\s*\d{1,4})\s*$/i;
const FAST_CANDIDATE_RE = /[\u00AC\u00AD]|\p{L}[-\u2010\u2011](?:[ \t]+\p{L}|[ \t]*$)|[ \t]{2,}|[ \t](?:[,;:?!]|\.(?!\.|[ \t]+\.))/u;

const PROSE_KINDS = new Set(['p', 'quote', 'h', 'letter']);

export function shouldSkipBook(workMeta) {
  if (!workMeta || typeof workMeta !== 'object') return true;
  if (workMeta.guide) return true;
  const kind = String(workMeta.kind || '').toLowerCase();
  return kind === 'poetry' || kind === 'drama';
}

export function isFrenchLanguage(lang) {
  const s = String(lang || '').trim().toLowerCase();
  return s === 'fr' || s === 'fra' || s === 'fre' || s.startsWith('fr-') || s.startsWith('fr_') || /^fran[çc]ais\b/.test(s) || /^french\b/.test(s);
}

export function isEnglishLanguage(lang) {
  const s = String(lang || '').trim().toLowerCase();
  if (!s || s === 'none' || s === 'und' || s === 'unknown') return null; // detect from book words
  return s === 'en' || s === 'eng' || s.startsWith('en-') || s.startsWith('en_') || /^english\b/.test(s);
}

/**
 * Apply non-overlapping sorted edits `[{ start, end, replace }]` to `text` and return
 * `{ text, mapOffset(pos, side) }` so every UTF-16 range or annotation offset maps cleanly.
 */
export function applyEdits(text, rawEdits) {
  if (!rawEdits || !rawEdits.length) {
    return { text, mapOffset: (pos) => pos };
  }
  const edits = rawEdits.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const kept = [];
  const deltas = [0];
  let cursor = 0;
  let out = '';
  for (const e of edits) {
    if (e.start < cursor || e.start > e.end || e.end > text.length) continue;
    out += text.slice(cursor, e.start) + e.replace;
    kept.push(e);
    deltas.push(deltas[deltas.length - 1] + (e.replace.length - (e.end - e.start)));
    cursor = e.end;
  }
  out += text.slice(cursor);

  const mapOffset = (pos, side = 'start') => {
    let lo = 0;
    let hi = kept.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (kept[mid].start < pos) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return pos;
    const e = kept[lo - 1];
    if (pos >= e.end) return pos + deltas[lo];
    const base = e.start + deltas[lo - 1];
    const newLen = e.replace.length;
    return side === 'end' ? base + newLen : base + Math.min(pos - e.start, newLen);
  };
  return { text: out, mapOffset };
}

/** Shift all UTF-16 inline ranges (`em`, `strong`, `sc`, `u`, `mark`, `strike`, `_code`, `ruby`, `refs`) on a block. */
export function remapBlockRanges(block, mapOffset, newLength) {
  for (const key of ['em', 'strong', 'sc', 'u', 'mark', 'strike', '_code']) {
    if (!Array.isArray(block[key]) || !block[key].length) continue;
    const mapped = block[key].map(([s, e]) => [mapOffset(s, 'start'), mapOffset(e, 'end')]);
    const clean = normalizeRanges(mapped, newLength);
    if (clean.length) block[key] = clean;
    else delete block[key];
  }
  if (Array.isArray(block.ruby) && block.ruby.length) {
    const mapped = block.ruby.map(([s, e, r]) => [mapOffset(s, 'start'), mapOffset(e, 'end'), r]);
    const clean = normalizeReadings(mapped, newLength);
    if (clean.length) block.ruby = clean;
    else delete block.ruby;
  }
  if (Array.isArray(block.refs) && block.refs.length) {
    block.refs = block.refs.map((r) => ({
      ...r,
      at: Math.max(0, Math.min(newLength, mapOffset(r.at, 'start'))),
    }));
  }
  if (Array.isArray(block.pageBreaks) && block.pageBreaks.length) {
    block.pageBreaks = block.pageBreaks.map((pb) => ({
      ...pb,
      offset: Math.max(0, Math.min(newLength, mapOffset(pb.offset, 'start'))),
    }));
  }
}

function remapParallelRanges(container, idx, mapOffset, newLength) {
  for (const key of ['em', 'strong', 'sc', 'u', 'mark', 'strike', '_code']) {
    if (!Array.isArray(container[key]) || !Array.isArray(container[key][idx])) continue;
    const mapped = container[key][idx].map(([s, e]) => [mapOffset(s, 'start'), mapOffset(e, 'end')]);
    container[key][idx] = normalizeRanges(mapped, newLength);
  }
  if (Array.isArray(container.ruby) && Array.isArray(container.ruby[idx])) {
    const mapped = container.ruby[idx].map(([s, e, r]) => [mapOffset(s, 'start'), mapOffset(e, 'end'), r]);
    container.ruby[idx] = normalizeReadings(mapped, newLength);
  }
}

function createVocabBuilder() {
  const words = new Map();
  const hyphenated = new Map();
  let total = 0;

  const scan = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    // Strip broken fragments around ¬, soft hyphen, hyphen+space, or trailing block hyphen before counting intact words.
    let cleaned = raw;
    if (cleaned.includes('\u00AC') || cleaned.includes('\u00AD')) {
      cleaned = cleaned.replace(/(?<!\p{L})\p{L}+[\u00AC\u00AD](?:[ \t]*\r?\n[ \t]*|[ \t]*)\p{L}*/gu, ' ');
    }
    if (cleaned.includes('-') || cleaned.includes('\u2010') || cleaned.includes('\u2011')) {
      cleaned = cleaned.replace(/(?<!\p{L})\p{L}+[-\u2010\u2011][ \t]+\p{L}+/gu, ' ');
      const tailStart = Math.max(0, cleaned.length - 80);
      const tail = cleaned.slice(tailStart);
      if (/[-\u2010\u2011][ \t]*$/.test(tail)) {
        cleaned = cleaned.slice(0, tailStart) + tail.replace(/(?<!\p{L})\p{L}+[-\u2010\u2011][ \t]*$/u, ' ');
      }
    }
    const tokenRe = /\p{L}+(?:[-\u2010\u2011]\p{L}+)*/gu;
    let m;
    while ((m = tokenRe.exec(cleaned)) !== null) {
      const rawTok = m[0];
      if (rawTok.length < 2 || rawTok.length > 64) continue;
      const token = rawTok.toLowerCase();
      if (token.includes('-') || token.includes('\u2010') || token.includes('\u2011')) {
        const norm = token.replace(/[\u2010\u2011]/g, '-');
        hyphenated.set(norm, (hyphenated.get(norm) || 0) + 1);
      } else {
        words.set(token, (words.get(token) || 0) + 1);
        total++;
      }
    }
  };

  return {
    scanChapter(ch) {
      for (const b of ch.blocks || []) {
        if (b.kind === 'image' || b.kind === 'break' || b.kind === 'code') continue;
        scan(b.text);
        if (Array.isArray(b.paragraphs)) for (const p of b.paragraphs) scan(p);
      }
      for (const f of ch.footnotes || []) {
        for (const p of f.paragraphs || []) scan(p);
      }
    },
    finish() {
      const enStop = [...ENGLISH_STOPWORDS].reduce((s, w) => s + (words.get(w) || 0), 0);
      const frStop = [...FRENCH_STOPWORDS].reduce((s, w) => s + (words.get(w) || 0), 0);
      let detectedLang = total >= 12
        ? (frStop > enStop * 1.5 && frStop >= Math.max(3, total * 0.08) ? 'fr' : enStop > frStop * 1.5 && enStop >= Math.max(3, total * 0.08) ? 'en' : null)
        : null;
      if (!detectedLang && total >= 2 && total < 12 && enStop === 0) {
        const frCues = [...FRENCH_SHORT_CUES].reduce((s, w) => s + (words.get(w) || 0), 0);
        const hasFrDiacritic = [...words.keys()].some((w) => FRENCH_DIACRITIC_RE.test(w));
        if (frCues >= 2 || (frCues >= 1 && hasFrDiacritic)) detectedLang = 'fr';
      }
      const enCoreStop = ['the', 'of', 'and', 'to', 'in'].reduce((s, w) => s + (words.get(w) || 0), 0);
      const detectedEn = total >= 40 && enCoreStop > total * 0.08;
      return { words, hyphenated, detectedLang, detectedEn };
    },
  };
}

/** Build book-wide intact vocabulary and mid-line hyphenated compound counts, plus language fallback. */
export function buildBookVocabulary(chapters) {
  const b = createVocabBuilder();
  for (const ch of chapters) b.scanChapter(ch);
  return b.finish();
}

/** Yielding version of `buildBookVocabulary` for background mending of large books. */
export async function buildBookVocabularyAsync(chapters, yieldTurn = () => new Promise((r) => setImmediate(r))) {
  const b = createVocabBuilder();
  for (let i = 0; i < chapters.length; i++) {
    b.scanChapter(chapters[i]);
    if (i + 1 < chapters.length) await yieldTurn();
  }
  return b.finish();
}

function looksFrenchText(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const sample = raw.length > 2000 ? raw.slice(0, 2000) : raw;
  let en = 0;
  let fr = 0;
  let frCue = 0;
  let total = 0;
  const re = /\p{L}{2,}/gu;
  let m;
  while ((m = re.exec(sample)) !== null) {
    const w = m[0].toLowerCase();
    total++;
    if (FRENCH_STOPWORDS.has(w)) fr++;
    if (FRENCH_SHORT_CUES.has(w)) frCue++;
    if (ENGLISH_STOPWORDS.has(w)) en++;
  }
  if (total >= 6 && fr >= 2 && fr > en * 1.5) return true;
  if (total >= 2 && total < 6 && en === 0 && (frCue >= 2 || (frCue >= 1 && FRENCH_DIACRITIC_RE.test(sample)))) return true;
  return false;
}

function makeDictionaryCache() {
  const wordCache = new Map();
  const hyphCache = new Map();
  const breakCache = new Map();
  return {
    word(w) {
      let hit = wordCache.get(w);
      if (hit === undefined) {
        hit = knowsWord(w);
        if (wordCache.size < 20000) wordCache.set(w, hit);
      }
      return hit;
    },
    hyphenated(h) {
      let hit = hyphCache.get(h);
      if (hit === undefined) {
        hit = knowsHyphenated(h);
        if (hyphCache.size < 10000) hyphCache.set(h, hit);
      }
      return hit;
    },
    hasSyllableBreak(joined, leftLen) {
      let breaks = breakCache.get(joined);
      if (breaks === undefined) {
        breaks = new Set();
        let at = 0;
        for (const p of hyphenateSync(joined).split('\u00AD')) {
          at += p.length;
          if (at < joined.length) breaks.add(at);
        }
        if (breakCache.size < 10000) breakCache.set(joined, breaks);
      }
      return breaks.has(leftLen);
    },
  };
}

function isLowercaseLeadingElision(text, pos, next) {
  if (!/^\p{Ll}/u.test(next)) return false;
  let k = pos - 1;
  while (k >= 0 && /[ \t]/.test(text[k])) k--;
  // Start-of-block or after dialogue-introducing punctuation (`, : ; . ! ? — – ( [ " “`) may open single-quoted speech.
  if (k < 0 || !/[\p{L}\p{N}]/u.test(text[k])) return false;
  const m = /^(\p{Ll}+)/u.exec(text.slice(pos + 1));
  if (!m) return false;
  if (LEADING_ELISIONS.has(m[1])) return true;
  const rest = text.slice(pos + 1 + m[1].length);
  return !/(?:^|[\p{L}\p{N}.!?,;:])['’](?=$|[\s.,;:!?)\]"”])/u.test(rest);
}

function advanceQuoteState(state, text, from, to) {
  const len = text ? text.length : 0;
  const end = Math.min(to, len);
  for (let pos = from; pos < end; pos++) {
    const ch = text[pos];
    if (ch === '"') { state.straightDouble++; continue; }
    if (ch === '“') { state.curlyDouble++; continue; }
    if (ch === '”') { state.curlyDouble = Math.max(0, state.curlyDouble - 1); continue; }
    if (ch === '‘') {
      const prev = pos > 0 ? text[pos - 1] : '';
      const next = pos + 1 < len ? text[pos + 1] : '';
      if ((!prev || /[\s(—–-]/.test(prev)) && !isLowercaseLeadingElision(text, pos, next)) state.curlySingle++;
      continue;
    }
    if (ch === '’' || ch === "'") {
      const prev = pos > 0 ? text[pos - 1] : '';
      const next = pos + 1 < len ? text[pos + 1] : '';
      // Plural or -s possessive (`boys' sake`, `James’ House`) is an apostrophe, never a closing quote.
      const isPluralPossessive =
        (prev === 's' || prev === 'S') &&
        pos >= 2 && /\p{L}/u.test(text[pos - 2]) &&
        (next === ' ' || next === '\t') &&
        pos + 2 < len && /\p{L}/u.test(text[pos + 2]);
      if (isPluralPossessive) continue;
      if (ch === '’') {
        if ((!next || /[\s.,;:!?)\]]/.test(next)) && !/\p{L}/u.test(next)) {
          state.curlySingle = Math.max(0, state.curlySingle - 1);
        }
      } else {
        const isOpen = (!prev || /[\s(—–-]/.test(prev)) && /\p{L}/u.test(next) && !isLowercaseLeadingElision(text, pos, next);
        const isClose = !isOpen && (!next || /[\s.,;:!?)\]]/.test(next)) && !/\p{L}/u.test(next);
        if (isOpen) state.straightSingle++;
        else if (isClose) state.straightSingle = Math.max(0, state.straightSingle - 1);
      }
    }
  }
}

function isQuoteStateOpen(state) {
  return (state.straightDouble % 2 === 1) || state.curlyDouble > 0 || state.curlySingle > 0 || state.straightSingle > 0;
}

function makeQuoteTracker(text) {
  const state = { straightDouble: 0, curlyDouble: 0, curlySingle: 0, straightSingle: 0 };
  let pos = 0;
  const len = text ? text.length : 0;
  return (limit) => {
    const end = Math.min(limit, len);
    if (end > pos) {
      advanceQuoteState(state, text, pos, end);
      pos = end;
    }
    return isQuoteStateOpen(state);
  };
}

/**
 * Decide whether a broken word (`left` + marker + `right`) should `'join'` (no hyphen),
 * `'hyphen'` (keep hyphen, close space), or `'leave'` (do nothing).
 */
export function decideJoin(left, right, { marker, isEnglish, bookWords, bookHyphenated, dict, beforeLeft = '', inOpenQuote = false }) {
  if (!left || !right) return 'leave';
  const l = left.toLowerCase();
  const r = right.toLowerCase();
  const joined = l + r;
  const compound = `${l}-${r}`;

  const leftAllCaps = left.length >= 2 && left === left.toUpperCase() && /\p{Lu}/u.test(left);
  const rightAllCaps = right.length >= 2 && right === right.toUpperCase() && /\p{Lu}/u.test(right);
  const rightCap = /^\p{Lu}/u.test(right);
  const rightLower = /^\p{Ll}/u.test(right);

  const bookWordCount = bookWords?.get(joined) || 0;
  const bookHyphenCount = bookHyphenated?.get(compound) || 0;
  const inBookJoined = bookWordCount > 0;
  const inBookHyphen = bookHyphenCount > 0;
  const inDictJoined = Boolean(isEnglish && dict.word(joined));
  const inDictHyphen = Boolean(isEnglish && dict.hyphenated(compound));

  if (marker === 'not' || marker === 'shy') {
    if (left.length < 1 || right.length < 1) return 'leave';
    // `¬` is also the logic negation sign: only join when a letter stands directly before it
    // and a lowercase letter follows (never `A ¬B`, `A¬B`, `¬ p`, or `p ∧ ¬ q`).
    if (marker === 'not') {
      if (!rightLower) return 'leave';
      if (inBookHyphen && !(inBookJoined && bookWordCount > bookHyphenCount)) return 'hyphen';
      if (inDictHyphen && !inBookJoined) return 'hyphen';
      return 'join';
    }
    if (inBookHyphen && !(inBookJoined && bookWordCount > bookHyphenCount)) return 'hyphen';
    if (inBookJoined || inDictJoined) return 'join';
    if (inDictHyphen) return 'hyphen';
    // Soft hyphen U+00AD between letters is certain even when no dictionary knows the word.
    if (rightLower || (leftAllCaps && rightAllCaps)) return 'join';
    return 'leave';
  }

  const isLine = marker === 'line-hyphen';

  // Capitalized right side (e.g. "Buda- Pesth", "non- Euclidean", or dialogue "Wait- John!").
  if (rightCap && !(leftAllCaps && rightAllCaps)) {
    if (inBookHyphen) return 'hyphen';
    if (isLine && KEEP_HYPHEN_PREFIXES.has(l)) return 'hyphen';
    return 'leave';
  }

  // Must continue lowercase (or matching ALL CAPS).
  if (!rightLower && !(leftAllCaps && rightAllCaps)) return 'leave';

  // Length guards against single-letter orphans ("a- way", "I- am", "he- a").
  if (right.length < 2) return 'leave';
  if (left.length < 2 && !(isLine && inBookJoined && !SHORT_GUARD_WORDS.has(l))) return 'leave';

  // Real hyphens stay: if the book itself writes this compound hyphenated, keep the hyphen.
  if (inBookHyphen && !(inBookJoined && bookWordCount > bookHyphenCount * 2)) {
    return 'hyphen';
  }
  // If the dictionary lists it with a hyphen ("well-known", "to-day", "long-lived", "twenty-five")
  // and the closed form does not appear in this book, keep the hyphen.
  if (inDictHyphen && !inBookJoined) {
    return 'hyphen';
  }

  // Guard broken dialogue / accidental merges when BOTH halves are already standalone real words
  // (e.g. `"Please stop-\nwatch the door!"`, `"No-\nwhere"`, `"So-\nme"`).
  // Only join two standalone words on a plain hyphen when the closed word appears elsewhere in this book,
  // it is not inside an open quote or at a clause/speech start, and TeX allows a syllable break there.
  const bothRealWords = isEnglish
    ? (dict.word(l) && dict.word(r) && !BOUND_SUFFIXES.has(r))
    : Boolean((bookWords?.get(l) || 0) > 0 && (bookWords?.get(r) || 0) > 0);
  if (bothRealWords) {
    if (inOpenQuote) return 'leave';
    const leftCap = /^\p{Lu}/u.test(left) && !leftAllCaps;
    const afterSpeechOrClause = /(?:^|["“‘'—–,;:!?])[ \t]*$/.test(beforeLeft);
    if (leftCap || afterSpeechOrClause) return 'leave';
    if (isEnglish) {
      const validBreak = typeof dict.hasSyllableBreak === 'function'
        ? dict.hasSyllableBreak(joined, left.length)
        : (() => {
            let at = 0;
            return hyphenateSync(joined).split('\u00AD').some((p) => (at += p.length) === left.length);
          })();
      if (!validBreak) return 'leave';
    }
  }

  // Confirmed solid word: mid-line "wait- ing" requires the whole word elsewhere in the book itself;
  // known line-end hyphens may also use the English dictionary.
  if (inBookJoined || (isLine && inDictJoined)) {
    return 'join';
  }
  return 'leave';
}

function mergeSortedSpans(a, b) {
  if (!b.length) return a;
  if (!a.length) return b;
  const out = new Array(a.length + b.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < b.length) {
    if (a[i][0] <= b[j][0]) out[k++] = a[i++];
    else out[k++] = b[j++];
  }
  while (i < a.length) out[k++] = a[i++];
  while (j < b.length) out[k++] = b[j++];
  return out;
}

function makeSpanChecker(sortedSpans) {
  let idx = 0;
  const n = sortedSpans.length;
  return (s, e) => {
    while (idx < n && sortedSpans[idx][1] <= s) idx++;
    return idx < n && sortedSpans[idx][0] < e;
  };
}

function findInlineMathSpans(text) {
  if (!text || (!text.includes('$') && !text.includes('\\(') && !text.includes('\\['))) return null;
  const spans = [];
  const re = /\$\$[\s\S]+?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g;
  let m;
  while ((m = re.exec(text)) !== null) spans.push([m.index, m.index + m[0].length]);
  return spans.length ? spans : null;
}

/**
 * Whether a single plain-text line uses runs of spaces or tabs to lay out columns
 * (e.g. `"Mary      12      Leeds"`, `"Chapter I     14"`), as opposed to an accidental double space in prose.
 */
export function hasColumnSpaces(line) {
  if (!line || typeof line !== 'string') return false;
  return /\S(?: {3,}|\t)\S/.test(line);
}

/**
 * Whether a line is letterspaced uppercase (e.g. `"M A R Y  A N N"`), where double spaces
 * separate words and must NOT be collapsed into single spaces (`"M A R Y A N N"` -> `"MARYANN"`).
 */
export function isLetterspacedCapsLine(line) {
  if (!line || typeof line !== 'string') return false;
  const s = line.replace(/[\u00a0\u2009\u200a\u202f]/g, ' ').trim();
  if (!s || !s.includes(' ')) return false;
  const parts = s.split(/ +/);
  return parts.length >= 3 && parts.every((p) => /^\p{Lu}$/u.test(p));
}

/**
 * Mend broken words and stray scan spaces inside a single prose string, returning
 * `{ text, edits, count, brokenWords, mapOffset }`.
 */
export function mendBlockText(text, { isEnglish, keepPunctSpace, keepColumnSpaces = false, bookWords, bookHyphenated, dict, lineHyphenAt = null, protectedRanges = null }) {
  if (!text || typeof text !== 'string') return { text: text || '', edits: [], count: 0, brokenWords: 0, mapOffset: (p) => p };

  const edits = [];
  let brokenWords = 0;
  let covered = []; // sorted, non-overlapping [start, end] of already-queued edits
  const mathSpans = findInlineMathSpans(text);
  const blockedSpans = protectedRanges?.length
    ? (mathSpans ? mergeSortedSpans(protectedRanges.slice().sort((a, b) => a[0] - b[0]), mathSpans) : protectedRanges.slice().sort((a, b) => a[0] - b[0]))
    : mathSpans;

  const runPass = (collect, { isBrokenWord = false } = {}) => {
    const overlaps = makeSpanChecker(covered);
    const protectedCheck = blockedSpans ? makeSpanChecker(blockedSpans) : null;
    const added = [];
    let lastEnd = -1;
    const pushEdit = (start, end, replace) => {
      if (start < lastEnd || overlaps(start, end) || (protectedCheck && protectedCheck(start, end))) return;
      lastEnd = end;
      added.push([start, end]);
      edits.push({ start, end, replace });
      if (isBrokenWord) brokenWords++;
    };
    collect(pushEdit);
    if (added.length) covered = mergeSortedSpans(covered, added);
  };

  // 1. Not-sign `¬` and surviving soft hyphen U+00AD between letters (with optional space or line end).
  if (text.includes('\u00AC') || text.includes('\u00AD')) {
    runPass((pushEdit) => {
      const softRe = /(?<!\p{L})(\p{L}+)([\u00AC\u00AD])(?:[ \t]*\r?\n[ \t]*|[ \t]*)(\p{L}+)/gu;
      let m;
      while ((m = softRe.exec(text)) !== null) {
        const left = m[1];
        const sign = m[2];
        const right = m[3];
        if (left.length + right.length > 64) continue;
        const sepStart = m.index + left.length;
        const sepEnd = m.index + m[0].length - right.length;
        const action = decideJoin(left, right, {
          marker: sign === '\u00AC' ? 'not' : 'shy',
          isEnglish,
          bookWords,
          bookHyphenated,
          dict,
        });
        if (action === 'join') pushEdit(sepStart, sepEnd, '');
        else if (action === 'hyphen') pushEdit(sepStart, sepEnd, '-');
      }
    }, { isBrokenWord: true });
  }

  // 2. Hyphen + space inside a line (never `-- `, never ` - `, allows second half of a compound like `to-mor- row`).
  if (text.includes('-') || text.includes('\u2010') || text.includes('\u2011')) {
    runPass((pushEdit) => {
      const hyphSpaceRe = /(?<![\p{L}\p{N}])(\p{L}+)([-\u2010\u2011])[ \t]+(\p{L}+)/gu;
      const quoteAt = makeQuoteTracker(text);
      let m;
      while ((m = hyphSpaceRe.exec(text)) !== null) {
        const left = m[1];
        const right = m[3];
        if (left.length + right.length > 64) continue;
        const sepStart = m.index + left.length;
        const sepEnd = m.index + m[0].length - right.length;
        const isLine = Boolean(lineHyphenAt && lineHyphenAt.has(sepStart));
        const beforeLeft = text.slice(Math.max(0, m.index - 4), m.index);
        const inOpenQuote = quoteAt(m.index);
        const action = decideJoin(left, right, {
          marker: isLine ? 'line-hyphen' : 'hyphen-space',
          isEnglish,
          bookWords,
          bookHyphenated,
          dict,
          beforeLeft,
          inOpenQuote,
        });
        if (action === 'join') pushEdit(sepStart, sepEnd, '');
        else if (action === 'hyphen') pushEdit(sepStart, sepEnd, '-');
      }
    }, { isBrokenWord: true });
  }

  // 3. Double/multiple horizontal spaces in prose (keep column runs in txt books and word gaps in letterspaced capitals like "M A R Y  A N N").
  if (text.includes('  ') || text.includes('\t')) {
    runPass((pushEdit) => {
      let offset = 0;
      for (const line of text.split('\n')) {
        if (!isLetterspacedCapsLine(line) && (!keepColumnSpaces || !hasColumnSpaces(line))) {
          const re = /[ \t]{2,}/g;
          let m;
          while ((m = re.exec(line)) !== null) {
            pushEdit(offset + m.index, offset + m.index + m[0].length, ' ');
          }
        }
        offset += line.length + 1;
      }
    });
  }

  // 4. Stray spaces before punctuation in languages that do not put spaces there (French keeps its own before `; : ? !`).
  if (/[ \t]\.(?!\.|[ \t]+\.)/.test(text)) {
    // Space(s) before a single sentence-final full stop (never touches ellipses `. . .` or `..`, decimals ` .5`,
    // or spaced letter/dot expressions like `a . b . c` or `A . B . C`).
    runPass((pushEdit) => {
      const re = /(?<=[\p{L}\p{N})\]]|["”’])([ \t]+)(?=\.(?!\.|[ \t]+\.)(?:$|[\r\n)\]"”’]|[ \t]+(?:$|[^\p{Ll}])))/gu;
      let m;
      while ((m = re.exec(text)) !== null) {
        const before = text.slice(0, m.index);
        const after = text.slice(m.index + m[1].length + 1);
        if (/(?:^|[\s(\["“‘])\p{L}$/u.test(before) && /^[ \t]+\p{L}(?=$|[\s.)\]"”’])/u.test(after)) continue;
        pushEdit(m.index, m.index + m[1].length, '');
      }
    });
  }
  if (/[ \t][,;:?!]/.test(text) && !text.includes('«') && !text.includes('»')) {
    const keepSpace = typeof keepPunctSpace === 'function' ? keepPunctSpace() : keepPunctSpace;
    if (!keepSpace) {
      // Space(s) before `, ; ? !` after letters, digits, or closing quotes/brackets.
      runPass((pushEdit) => {
        const re = /(?<=[\p{L}\p{N})\]]|["”’])([ \t]+)(?=[,;?!](?:$|[\s)\]"”’]))/gu;
        let m;
        while ((m = re.exec(text)) !== null) pushEdit(m.index, m.index + m[1].length, '');
      });
      // Space(s) before `:` after letters or closing quotes/brackets (not after bare digits, so ratios `1 : 100` stay).
      runPass((pushEdit) => {
        const re = /(?<=[\p{L})\]]|["”’])([ \t]+)(?=:(?:$|[\s)\]"”’]))/gu;
        let m;
        while ((m = re.exec(text)) !== null) pushEdit(m.index, m.index + m[1].length, '');
      });
      // Clock times with OCR spaces around colon: `7 : 30` -> `7:30` (never touches ratios like `1 : 100`).
      runPass((pushEdit) => {
        const re = /(?<=\b[0-2]?\d)([ \t]+:[ \t]+)(?=[0-5]\d\b)/g;
        let m;
        while ((m = re.exec(text)) !== null) pushEdit(m.index, m.index + m[1].length, ':');
      });
    }
  }

  if (!edits.length) return { text, edits: [], count: 0, brokenWords: 0, mapOffset: (p) => p };
  const { text: nextText, mapOffset } = applyEdits(text, edits);
  return { text: nextText, edits, count: edits.length, brokenWords, mapOffset };
}

/** Assemble a chain of cross-block broken-word joins into `chain[0].block` in a single linear pass. */
function finalizeBrokenBlockChain(chain) {
  if (chain.length <= 1) return;
  const first = chain[0].block;
  const parts = [];
  const baseOffsets = [];
  const clampLens = [];
  let cursor = 0;

  for (let k = 0; k < chain.length; k++) {
    const raw = chain[k].block.text || '';
    baseOffsets.push(cursor);
    if (k + 1 < chain.length) {
      const { action, sepLen } = chain[k + 1];
      const trimmed = action === 'join'
        ? raw.slice(0, raw.length - sepLen)
        : (sepLen > 0 ? raw.slice(0, raw.length - sepLen) + '-' : raw + '-');
      parts.push(trimmed);
      clampLens.push(trimmed.length);
      cursor += trimmed.length;
    } else {
      parts.push(raw);
      clampLens.push(raw.length);
      cursor += raw.length;
    }
  }

  const fullText = parts.join('');
  for (const key of ['em', 'strong', 'sc', 'strike']) {
    const acc = [];
    for (let k = 0; k < chain.length; k++) {
      const list = chain[k].block[key];
      if (!Array.isArray(list) || !list.length) continue;
      const off = baseOffsets[k];
      const maxLocal = clampLens[k];
      for (const r of list) acc.push([off + Math.min(r[0], maxLocal), off + Math.min(r[1], maxLocal)]);
    }
    const merged = normalizeRanges(acc, fullText.length);
    if (merged.length) first[key] = merged;
    else delete first[key];
  }

  const rubyAcc = [];
  for (let k = 0; k < chain.length; k++) {
    const list = chain[k].block.ruby;
    if (!Array.isArray(list) || !list.length) continue;
    const off = baseOffsets[k];
    const maxLocal = clampLens[k];
    for (const r of list) rubyAcc.push([off + Math.min(r[0], maxLocal), off + Math.min(r[1], maxLocal), r[2]]);
  }
  const mergedRuby = normalizeReadings(rubyAcc, fullText.length);
  if (mergedRuby.length) first.ruby = mergedRuby;
  else delete first.ruby;

  const refs = [];
  const fnSet = new Set();
  const pbs = [];
  let prevEndPage = Array.isArray(first.pages) ? first.pages[1] : first.page;
  let lastEndPage = prevEndPage;

  for (let k = 0; k < chain.length; k++) {
    const blk = chain[k].block;
    const off = baseOffsets[k];
    const maxLocal = clampLens[k];
    if (Array.isArray(blk.refs)) {
      for (const r of blk.refs) refs.push({ ...r, at: off + Math.min(r.at, maxLocal) });
    }
    if (Array.isArray(blk.fn)) {
      for (const f of blk.fn) fnSet.add(f);
    }
    if (k === 0) {
      if (Array.isArray(blk.pageBreaks)) {
        for (const pb of blk.pageBreaks) pbs.push({ ...pb, offset: Math.min(pb.offset, maxLocal) });
      }
    } else if (first.page != null || blk.page != null) {
      const nextStartPage = Array.isArray(blk.pages) ? blk.pages[0] : blk.page;
      const nextEndPage = Array.isArray(blk.pages) ? blk.pages[1] : blk.page;
      if (nextStartPage != null && prevEndPage != null && nextStartPage !== prevEndPage) {
        pbs.push({ offset: off, page: nextStartPage, pageLabel: blk.pageLabel || String(nextStartPage) });
      }
      if (Array.isArray(blk.pageBreaks)) {
        for (const pb of blk.pageBreaks) pbs.push({ ...pb, offset: off + Math.min(pb.offset, maxLocal) });
      }
      if (nextEndPage != null) {
        prevEndPage = nextEndPage;
        lastEndPage = nextEndPage;
      }
    }
  }

  if (refs.length) first.refs = refs;
  if (fnSet.size) first.fn = [...fnSet];
  if (pbs.length) first.pageBreaks = pbs;
  if (first.page != null && lastEndPage != null && lastEndPage !== first.page) {
    first.pages = [first.page, lastEndPage];
  }

  first.text = fullText;
  first._endsSoftHyphen = Boolean(chain[chain.length - 1].block._endsSoftHyphen);
}

function stripTempFlags(builtTexts) {
  for (const { data } of builtTexts) {
    for (const b of data.blocks || []) {
      if ('_endsSoftHyphen' in b) delete b._endsSoftHyphen;
      if ('_lineHyphenAt' in b) delete b._lineHyphenAt;
      if ('_code' in b) delete b._code;
    }
    for (const fn of data.footnotes || []) {
      if (fn && '_code' in fn) delete fn._code;
    }
  }
}

function hasAnyCandidate(builtTexts) {
  for (const { data } of builtTexts) {
    if (data.form === 'verse') continue;
    for (const b of data.blocks || []) {
      if (!PROSE_KINDS.has(b.kind)) continue;
      if (b._endsSoftHyphen) return true;
      if (b.text && FAST_CANDIDATE_RE.test(b.text)) return true;
      if (Array.isArray(b.paragraphs) && b.paragraphs.some((p) => FAST_CANDIDATE_RE.test(p))) return true;
    }
    for (const f of data.footnotes || []) {
      if ((f.paragraphs || []).some((p) => FAST_CANDIDATE_RE.test(p))) return true;
    }
  }
  return false;
}

function updateTocChars(nodes, charsById) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (n && typeof n.textId === 'string' && charsById.has(n.textId)) {
      n.chars = charsById.get(n.textId);
    }
    if (Array.isArray(n?.children)) updateTocChars(n.children, charsById);
  }
}

function makeBrokenWordsRunner(workMeta, builtTexts, vocab, options = {}) {
  const { preserveBlockIds = false, canRemoveBlock = null, canMergeBlocks = null, report = null } = options || {};
  const dict = makeDictionaryCache();

  const bookExplicitEn = isEnglishLanguage(workMeta.language);
  // Plain-text importers default missing language metadata to "English"; vocabulary detection overrides that for French books.
  const bookIsFrench = isFrenchLanguage(workMeta.language) || vocab.detectedLang === 'fr';
  const bookIsEnglish = bookIsFrench ? false : (bookExplicitEn !== null ? bookExplicitEn : vocab.detectedLang === 'en');
  const keepColumnSpaces = ['txt', 'text'].includes(String(workMeta.sourceFormat || '').toLowerCase());

  let totalMends = 0;
  let totalBrokenWords = 0;
  const changedChars = new Map();
  const addExtraBrokenWords = (chId, n) => {
    if (!report || !n) return;
    if (!report.extraBrokenWords) report.extraBrokenWords = new Map();
    report.extraBrokenWords.set(chId, (report.extraBrokenWords.get(chId) || 0) + n);
  };

  function runChapter(ch) {
    if (ch.form === 'verse') return;
    const chapLang = ch.lang || '';
    const chapExplicitEn = chapLang ? isEnglishLanguage(chapLang) : null;
    const chapIsFrench = chapLang ? isFrenchLanguage(chapLang) : bookIsFrench;
    const chapIsEnglish = chapExplicitEn !== null ? chapExplicitEn : (chapLang ? false : bookIsEnglish);

    let chapChanged = false;
    const blocks = ch.blocks || [];

    // Pass 1: Within-block broken words and stray spaces.
    for (const b of blocks) {
      if (!PROSE_KINDS.has(b.kind)) continue;
      const bLang = b.lang || '';
      const bExplicitEn = bLang ? isEnglishLanguage(bLang) : null;
      const isEnglish = bExplicitEn !== null ? bExplicitEn : (bLang ? false : chapIsEnglish);

      if (b.text && FAST_CANDIDATE_RE.test(b.text)) {
        const keepPunctSpace = bLang ? isFrenchLanguage(bLang) : (chapIsFrench ? true : () => looksFrenchText(b.text));
        const lineHyphenAt = Array.isArray(b._lineHyphenAt) && b._lineHyphenAt.length ? new Set(b._lineHyphenAt) : null;
        const res = mendBlockText(b.text, {
          isEnglish,
          keepPunctSpace,
          keepColumnSpaces,
          bookWords: vocab.words,
          bookHyphenated: vocab.hyphenated,
          dict,
          lineHyphenAt,
          protectedRanges: Array.isArray(b._code) && b._code.length ? b._code : null,
        });
        if (res.count > 0) {
          b.text = res.text;
          remapBlockRanges(b, res.mapOffset, b.text.length);
          if (report) report.ops.push({ type: 'edit', chId: ch.id, blockId: b.id, edits: res.edits, ...(res.brokenWords ? { brokenWords: res.brokenWords } : {}) });
          totalMends += res.count;
          totalBrokenWords += res.brokenWords;
          chapChanged = true;
        }
      }

      if (b.kind === 'letter' && Array.isArray(b.paragraphs)) {
        for (let pi = 0; pi < b.paragraphs.length; pi++) {
          const pText = b.paragraphs[pi];
          if (!pText || !FAST_CANDIDATE_RE.test(pText)) continue;
          const keepPunctSpace = bLang ? isFrenchLanguage(bLang) : (chapIsFrench ? true : () => looksFrenchText(pText));
          const res = mendBlockText(pText, {
            isEnglish,
            keepPunctSpace,
            keepColumnSpaces,
            bookWords: vocab.words,
            bookHyphenated: vocab.hyphenated,
            dict,
          });
          if (res.count > 0) {
            b.paragraphs[pi] = res.text;
            totalMends += res.count;
            totalBrokenWords += res.brokenWords;
            addExtraBrokenWords(ch.id, res.brokenWords);
            chapChanged = true;
          }
        }
      }
    }

    // Also mend footnote paragraphs (preserving per-paragraph inline ranges and recording exact edits for Step back).
    for (const fn of ch.footnotes || []) {
      if (!Array.isArray(fn.paragraphs)) continue;
      const fnEdits = [];
      let origParaOffset = 0;
      for (let pi = 0; pi < fn.paragraphs.length; pi++) {
        const pText = fn.paragraphs[pi];
        const origLen = typeof pText === 'string' ? pText.length : 0;
        if (pText && FAST_CANDIDATE_RE.test(pText)) {
          const res = mendBlockText(pText, {
            isEnglish: chapIsEnglish,
            keepPunctSpace: chapIsFrench,
            keepColumnSpaces,
            bookWords: vocab.words,
            bookHyphenated: vocab.hyphenated,
            dict,
            protectedRanges: Array.isArray(fn._code?.[pi]) && fn._code[pi].length ? fn._code[pi] : null,
          });
          if (res.count > 0) {
            fn.paragraphs[pi] = res.text;
            remapParallelRanges(fn, pi, res.mapOffset, res.text.length);
            for (const ed of res.edits || []) {
              fnEdits.push({ start: origParaOffset + ed.start, end: origParaOffset + ed.end, replace: ed.replace });
            }
            totalMends += res.count;
            totalBrokenWords += res.brokenWords;
            addExtraBrokenWords(ch.id, res.brokenWords);
            chapChanged = true;
          }
        }
        origParaOffset += origLen + 1; // +1 for '\n' joining fn.paragraphs
      }
      if (fnEdits.length && report && fn.id) {
        if (!report.fnOpsByChapter) report.fnOpsByChapter = new Map();
        let chMap = report.fnOpsByChapter.get(ch.id);
        if (!chMap) { chMap = Object.create(null); report.fnOpsByChapter.set(ch.id, chMap); }
        if (!chMap[fn.id]) chMap[fn.id] = [];
        chMap[fn.id].push(fnEdits);
      }
    }

    // Pass 2: Cross-block broken words (across a page border or paragraph cut in two).
    const mergedBlocks = [];
    const oldIdToNewBlock = new Map();
    let anyMerged = false;

    for (let i = 0; i < blocks.length; i++) {
      const cur = blocks[i];
      mergedBlocks.push(cur);
      oldIdToNewBlock.set(cur.id, cur);

      if (cur.kind !== 'p' && cur.kind !== 'quote') continue;

      let chainLength = cur.text?.length || 0;
      const chain = [{ block: cur, action: null, sepLen: 0 }];
      let tailText = cur.text || '';
      let tailTruncated = tailText.length > 128;
      let tailCharBefore = tailTruncated ? tailText[tailText.length - 129] : '';
      if (tailTruncated) tailText = tailText.slice(-128);
      let curEndsSoft = Boolean(cur._endsSoftHyphen);

      const quoteState = { straightDouble: 0, curlyDouble: 0, curlySingle: 0, straightSingle: 0 };
      let quoteScannedCount = 0;

      while (i + 1 < blocks.length) {
        if (!tailText) break;
        let marker = null;
        let left = '';
        let leftStart = 0;
        let sepLen = 0;

        let endIdx = tailText.length - 1;
        while (endIdx >= 0 && (tailText[endIdx] === ' ' || tailText[endIdx] === '\t')) endIdx--;
        const lastCh = endIdx >= 0 ? tailText[endIdx] : '';

        if (lastCh === '\u00AC' || curEndsSoft || lastCh === '-' || lastCh === '\u2010' || lastCh === '\u2011') {
          if (lastCh === '\u00AC') {
            const notM = /(?<!\p{L})(\p{L}+)\u00AC[ \t]*$/u.exec(tailText);
            if (notM && !(notM.index === 0 && tailTruncated && /\p{L}/u.test(tailCharBefore))) {
              marker = 'not';
              left = notM[1];
              leftStart = notM.index;
              sepLen = tailText.length - (notM.index + left.length);
            }
          } else if (curEndsSoft) {
            const shyM = /(?<!\p{L})(\p{L}+)$/u.exec(tailText);
            if (shyM && !(shyM.index === 0 && tailTruncated && /\p{L}/u.test(tailCharBefore))) {
              marker = 'shy';
              left = shyM[1];
              leftStart = shyM.index;
              sepLen = 0;
            }
          } else {
            const hyphM = /(?<![\p{L}\p{N}])(\p{L}+)[-\u2010\u2011][ \t]*$/u.exec(tailText);
            if (hyphM && !(hyphM.index === 0 && tailTruncated && /[\p{L}\p{N}]/u.test(tailCharBefore))) {
              marker = 'line-hyphen';
              left = hyphM[1];
              leftStart = hyphM.index;
              sepLen = tailText.length - (hyphM.index + left.length);
            }
          }
        }
        if (!marker) break;

        // Check immediate next block, or skip one intervening bare standalone page number block.
        let nextIdx = i + 1;
        let skippedPageNum = null;
        if (
          i + 2 < blocks.length &&
          (blocks[i + 1].kind === 'p' || blocks[i + 1].kind === 'h') &&
          (blocks[i + 1].text || '').length <= 32 &&
          BARE_PAGE_NUM_RE.test(blocks[i + 1].text || '') &&
          !(blocks[i + 1].fn && blocks[i + 1].fn.length) &&
          !(blocks[i + 1].refs && blocks[i + 1].refs.length)
        ) {
          skippedPageNum = blocks[i + 1];
          nextIdx = i + 2;
        }

        const next = blocks[nextIdx];
        if (!next || next.kind !== cur.kind || !next.text) break;
        const rightM = /^(\p{L}{1,48})/u.exec(next.text.slice(0, 64));
        if (!rightM) break;

        const bLang = cur.lang || '';
        const bExplicitEn = bLang ? isEnglishLanguage(bLang) : null;
        const isEnglish = bExplicitEn !== null ? bExplicitEn : (bLang ? false : chapIsEnglish);

        const beforeLeft = tailText.slice(Math.max(0, leftStart - 4), leftStart);
        let inOpenQuote = false;
        if (marker === 'line-hyphen') {
          while (quoteScannedCount < chain.length) {
            const segText = chain[quoteScannedCount].block.text || '';
            advanceQuoteState(quoteState, segText, 0, segText.length);
            quoteScannedCount++;
          }
          inOpenQuote = isQuoteStateOpen(quoteState);
        }
        const action = decideJoin(left, rightM[1], {
          marker,
          isEnglish,
          bookWords: vocab.words,
          bookHyphenated: vocab.hyphenated,
          dict,
          beforeLeft,
          inOpenQuote,
        });
        if (action === 'leave') break;
        if (skippedPageNum && canRemoveBlock && !canRemoveBlock(skippedPageNum)) break;
        if (canMergeBlocks && !canMergeBlocks(cur, next)) break;

        if (report) {
          const clampPrev = chainLength - sepLen;
          const baseLen = clampPrev + (action === 'join' ? 0 : 1);
          chainLength = baseLen + next.text.length;
          if (skippedPageNum) {
            report.removed.add(skippedPageNum.id);
            report.ops.push({ type: 'remove', chId: ch.id, blockId: skippedPageNum.id });
          }
          report.ops.push({ type: 'merge', chId: ch.id, fromId: next.id, intoId: cur.id, offset: baseLen, clampPrev, joinedWord: action === 'join', brokenWords: 1 });
        }
        chain.push({ block: next, action, sepLen });
        oldIdToNewBlock.set(next.id, cur);
        if (skippedPageNum) oldIdToNewBlock.set(skippedPageNum.id, cur);

        const trimmedTail = action === 'join'
          ? tailText.slice(0, tailText.length - sepLen)
          : (sepLen > 0 ? tailText.slice(0, tailText.length - sepLen) + '-' : tailText + '-');
        const nextStr = next.text || '';
        if (nextStr.length > 128) {
          tailCharBefore = nextStr[nextStr.length - 129];
          tailText = nextStr.slice(-128);
          tailTruncated = true;
        } else {
          const combined = trimmedTail + nextStr;
          if (combined.length > 128) {
            tailCharBefore = combined[combined.length - 129];
            tailText = combined.slice(-128);
            tailTruncated = true;
          } else {
            tailText = combined;
          }
        }
        curEndsSoft = Boolean(next._endsSoftHyphen);
        i = nextIdx;
        totalMends++;
        totalBrokenWords++;
        anyMerged = true;
        chapChanged = true;
      }

      if (chain.length > 1) finalizeBrokenBlockChain(chain);
    }

    if (anyMerged) {
      const idRemap = new Map();
      for (let bi = 0; bi < mergedBlocks.length; bi++) {
        const b = mergedBlocks[bi];
        const newId = preserveBlockIds ? b.id : `${ch.id}:${bi + 1}`;
        idRemap.set(b.id, newId);
        b.n = bi + 1;
        b.id = newId;
      }
      for (const fn of ch.footnotes || []) {
        const target = oldIdToNewBlock.get(fn.block);
        if (target) fn.block = target.id;
        else if (idRemap.has(fn.block)) fn.block = idRemap.get(fn.block);
      }
      ch.blocks = mergedBlocks;
    }

    if (chapChanged) {
      ch.words =
        (ch.blocks || []).reduce((sum, b) => sum + countTextWords(b.text), 0) +
        (ch.footnotes || []).reduce((sum, f) => sum + countTextWords(f.paragraphs), 0);
      ch.chars =
        (ch.blocks || []).reduce((sum, b) => sum + (b.text ? b.text.length : 0), 0) +
        (ch.footnotes || []).reduce((sum, f) => sum + (f.paragraphs || []).reduce((ps, p) => ps + p.length, 0), 0);
      changedChars.set(ch.id, ch.chars);
    }
  }

  return {
    runChapter,
    finish() {
      stripTempFlags(builtTexts);
      if (changedChars.size > 0 && Array.isArray(workMeta.toc)) {
        updateTocChars(workMeta.toc, changedChars);
      }
      return { changed: totalMends > 0, count: totalMends, brokenWords: totalBrokenWords };
    },
  };
}

/**
 * Mend broken words and stray spaces across all chapters of a newly imported work (mutating `builtTexts`
 * and `workMeta.toc` char counts in place). Never touches poetry, plays, verse, tables, or code.
 */
export function mendBrokenWordsInBook(workMeta, builtTexts, options = {}) {
  if (!Array.isArray(builtTexts) || !builtTexts.length) return { changed: false, count: 0 };
  if (shouldSkipBook(workMeta) || !hasAnyCandidate(builtTexts)) {
    stripTempFlags(builtTexts);
    return { changed: false, count: 0 };
  }
  const chapters = builtTexts.map((t) => t.data);
  const vocab = options.vocab || (typeof options.getVocab === 'function' ? options.getVocab() : buildBookVocabulary(chapters));
  const runner = makeBrokenWordsRunner(workMeta, builtTexts, vocab, options);
  for (const ch of chapters) runner.runChapter(ch);
  return runner.finish();
}

/** Yielding version of `mendBrokenWordsInBook` for background mending so the event loop stays responsive. */
export async function mendBrokenWordsInBookAsync(workMeta, builtTexts, options = {}) {
  if (!Array.isArray(builtTexts) || !builtTexts.length) return { changed: false, count: 0 };
  if (shouldSkipBook(workMeta) || !hasAnyCandidate(builtTexts)) {
    stripTempFlags(builtTexts);
    return { changed: false, count: 0 };
  }
  const yieldTurn = options.yieldTurn || (() => new Promise((r) => setImmediate(r)));
  const chapters = builtTexts.map((t) => t.data);
  const vocab = options.vocab || (typeof options.getVocab === 'function' ? options.getVocab() : await buildBookVocabularyAsync(chapters, yieldTurn));
  const runner = makeBrokenWordsRunner(workMeta, builtTexts, vocab, options);
  for (let i = 0; i < chapters.length; i++) {
    runner.runChapter(chapters[i]);
    if (i + 1 < chapters.length) await yieldTurn();
  }
  return runner.finish();
}
