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
const ENGLISH_STOPWORDS = new Set([
  'the', 'of', 'and', 'to', 'in', 'that', 'is', 'was', 'for', 'with', 'are', 'not', 'you', 'they', 'from', 'have', 'had', 'this', 'but',
]);
// Short two-letter words that could meet across broken dialogue ("do- or", "he- at", "be- at"):
// only join mid-line when TeX hyphenation actually allows a break between them ("in- to" -> "into").
const SHORT_GUARD_WORDS = new Set([
  'am', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is', 'it', 'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
]);

const BARE_PAGE_NUM_RE = /^\s*(?:[-—–[\]().]*\s*\d{1,4}\s*[-—–[\]().]*|page\s+\d{1,4}|p\.\s*\d{1,4})\s*$/i;
const FAST_CANDIDATE_RE = /[\u00AC\u00AD]|\p{L}[-\u2010\u2011](?:[ \t]+\p{L}|[ \t]*$)|[ \t]{2,}|[ \t]+[,;:?!]|\d[ \t]+:[ \t]+\d/u;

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
  let cursor = 0;
  let out = '';
  for (const e of edits) {
    if (e.start < cursor || e.start > e.end || e.end > text.length) continue;
    out += text.slice(cursor, e.start) + e.replace;
    kept.push(e);
    cursor = e.end;
  }
  out += text.slice(cursor);

  const mapOffset = (pos, side = 'start') => {
    let delta = 0;
    for (const e of kept) {
      if (pos <= e.start) return pos + delta;
      const oldLen = e.end - e.start;
      const newLen = e.replace.length;
      if (pos >= e.end) {
        delta += newLen - oldLen;
      } else {
        // Strictly inside replaced span (e.start < pos < e.end)
        const base = e.start + delta;
        return side === 'end' ? base + newLen : base + Math.min(pos - e.start, newLen);
      }
    }
    return pos + delta;
  };
  return { text: out, mapOffset };
}

/** Shift all UTF-16 inline ranges (`em`, `strong`, `sc`, `strike`, `ruby`, `refs`) on a block. */
export function remapBlockRanges(block, mapOffset, newLength) {
  for (const key of ['em', 'strong', 'sc', 'strike']) {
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
  for (const key of ['em', 'strong', 'sc', 'strike']) {
    if (!Array.isArray(container[key]) || !Array.isArray(container[key][idx])) continue;
    const mapped = container[key][idx].map(([s, e]) => [mapOffset(s, 'start'), mapOffset(e, 'end')]);
    container[key][idx] = normalizeRanges(mapped, newLength);
  }
  if (Array.isArray(container.ruby) && Array.isArray(container.ruby[idx])) {
    const mapped = container.ruby[idx].map(([s, e, r]) => [mapOffset(s, 'start'), mapOffset(e, 'end'), r]);
    container.ruby[idx] = normalizeReadings(mapped, newLength);
  }
}

/** Build book-wide intact vocabulary and mid-line hyphenated compound counts, plus language fallback. */
export function buildBookVocabulary(chapters) {
  const words = new Map();
  const hyphenated = new Map();
  let total = 0;

  const scan = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    // Strip broken fragments around ¬, soft hyphen, hyphen+space, or trailing block hyphen before counting intact words.
    const cleaned = raw
      .replace(/\p{L}+[\u00AC\u00AD][ \t]*\p{L}*/gu, ' ')
      .replace(/\p{L}+[-\u2010\u2011][ \t]+\p{L}+/gu, ' ')
      .replace(/\p{L}+[-\u2010\u2011][ \t]*$/u, ' ');
    for (const m of cleaned.matchAll(/\p{L}+(?:[-\u2010\u2011]\p{L}+)*/gu)) {
      const token = m[0].toLowerCase().replace(/[\u2010\u2011]/g, '-');
      if (token.includes('-')) {
        hyphenated.set(token, (hyphenated.get(token) || 0) + 1);
      } else if (token.length >= 2) {
        words.set(token, (words.get(token) || 0) + 1);
        total++;
      }
    }
  };

  for (const ch of chapters) {
    for (const b of ch.blocks || []) {
      if (b.kind === 'image' || b.kind === 'break' || b.kind === 'code') continue;
      scan(b.text);
      if (Array.isArray(b.paragraphs)) for (const p of b.paragraphs) scan(p);
    }
    for (const f of ch.footnotes || []) {
      for (const p of f.paragraphs || []) scan(p);
    }
  }

  const enStop = [...ENGLISH_STOPWORDS].reduce((s, w) => s + (words.get(w) || 0), 0);
  const frStop = [...FRENCH_STOPWORDS].reduce((s, w) => s + (words.get(w) || 0), 0);
  const detectedLang = total >= 12
    ? (frStop > enStop * 1.5 && frStop >= Math.max(3, total * 0.08) ? 'fr' : enStop > frStop * 1.5 && enStop >= Math.max(3, total * 0.08) ? 'en' : null)
    : null;

  return { words, hyphenated, detectedLang };
}

function looksFrenchText(raw) {
  if (!raw || typeof raw !== 'string') return false;
  let en = 0;
  let fr = 0;
  let total = 0;
  for (const m of raw.toLowerCase().matchAll(/\p{L}{2,}/gu)) {
    total++;
    if (FRENCH_STOPWORDS.has(m[0])) fr++;
    if (ENGLISH_STOPWORDS.has(m[0])) en++;
  }
  return total >= 6 && fr >= 2 && fr > en * 1.5;
}

function makeDictionaryCache() {
  const wordCache = new Map();
  const hyphCache = new Map();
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
  };
}

const ELISION_AFTER_APOS_RE = /^(?:tis|twas|twere|twill|twould|em|cause|bout|round|til|gainst|midst|neath)\b/i;

function isInsideOpenQuote(textBefore) {
  if (!textBefore) return false;
  let straightDouble = 0;
  let curlyDouble = 0;
  let curlySingle = 0;
  let straightSingle = 0;
  for (let i = 0; i < textBefore.length; i++) {
    const ch = textBefore[i];
    const prev = i > 0 ? textBefore[i - 1] : '';
    const next = i + 1 < textBefore.length ? textBefore[i + 1] : '';
    if (ch === '"') straightDouble++;
    else if (ch === '“') curlyDouble++;
    else if (ch === '”') curlyDouble = Math.max(0, curlyDouble - 1);
    else if (ch === '‘' && (!prev || /[\s(—–-]/.test(prev))) {
      if (!ELISION_AFTER_APOS_RE.test(textBefore.slice(i + 1, i + 10))) curlySingle++;
    } else if (ch === '’' || ch === "'") {
      // Plural or -s possessive (`boys' sake`, `James’ House`) is an apostrophe, never a closing quote.
      const isPluralPossessive =
        /[sS]/.test(prev) &&
        i >= 2 && /\p{L}/u.test(textBefore[i - 2]) &&
        (next === ' ' || next === '\t') &&
        i + 2 < textBefore.length && /\p{L}/u.test(textBefore[i + 2]);
      if (isPluralPossessive) continue;
      if (ch === '’') {
        if ((!next || /[\s.,;:!?)\]]/.test(next)) && !/\p{L}/u.test(next)) {
          curlySingle = Math.max(0, curlySingle - 1);
        }
      } else {
        const isOpen = (!prev || /[\s(—–-]/.test(prev)) && /\p{L}/u.test(next) && !ELISION_AFTER_APOS_RE.test(textBefore.slice(i + 1, i + 10));
        const isClose = !isOpen && (!next || /[\s.,;:!?)\]]/.test(next)) && !/\p{L}/u.test(next);
        if (isOpen) straightSingle++;
        else if (isClose) straightSingle = Math.max(0, straightSingle - 1);
      }
    }
  }
  return (straightDouble % 2 === 1) || curlyDouble > 0 || curlySingle > 0 || straightSingle > 0;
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
    if (marker === 'not' && !rightLower && !(leftAllCaps && rightAllCaps) && !inBookJoined && !inDictJoined) {
      return 'leave';
    }
    if (inBookHyphen && !(inBookJoined && bookWordCount > bookHyphenCount)) return 'hyphen';
    if (inBookJoined || inDictJoined) return 'join';
    if (inDictHyphen) return 'hyphen';
    // Soft hyphen U+00AD is invisible by definition; `¬` is only joined when confirmed by book or word list.
    if (marker === 'shy' && (rightLower || (leftAllCaps && rightAllCaps))) return 'join';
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
    ? (dict.word(l) && dict.word(r))
    : Boolean((bookWords?.get(l) || 0) > 0 && (bookWords?.get(r) || 0) > 0);
  if (bothRealWords) {
    if (inOpenQuote) return 'leave';
    const leftCap = /^\p{Lu}/u.test(left) && !leftAllCaps;
    const afterSpeechOrClause = /(?:^|["“‘'—–,;:!?])[ \t]*$/.test(beforeLeft);
    if (leftCap || afterSpeechOrClause) return 'leave';
    if (isEnglish) {
      let at = 0;
      const validBreak = hyphenateSync(joined).split('\u00AD').some((p) => (at += p.length) === left.length);
      if (!validBreak) return 'leave';
    }
  }

  // Confirmed solid word (in the book itself or in the English dictionary).
  if (inBookJoined || inDictJoined) {
    return 'join';
  }
  return 'leave';
}

/**
 * Mend broken words and stray scan spaces inside a single prose string, returning
 * `{ text, edits, count, mapOffset }`.
 */
export function mendBlockText(text, { isEnglish, keepPunctSpace, bookWords, bookHyphenated, dict, lineHyphenAt = null }) {
  if (!text || typeof text !== 'string') return { text: text || '', edits: [], count: 0, mapOffset: (p) => p };

  const edits = [];
  const covered = []; // [start, end] of already-queued edits
  const overlaps = (s, e) => covered.some(([a, b]) => s < b && e > a);
  const pushEdit = (start, end, replace) => {
    if (overlaps(start, end)) return;
    covered.push([start, end]);
    edits.push({ start, end, replace });
  };

  // 1. Not-sign `¬` and surviving soft hyphen U+00AD between letters (with or without space).
  const softRe = /(\p{L}+)([\u00AC\u00AD])[ \t]*(\p{L}+)/gu;
  for (const m of text.matchAll(softRe)) {
    const left = m[1];
    const sign = m[2];
    const right = m[3];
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

  // 2. Hyphen + space inside a line (never `-- `, never ` - `, allows second half of a compound like `to-mor- row`).
  const hyphSpaceRe = /(?<![\p{L}\p{N}])(\p{L}+)([-\u2010\u2011])[ \t]+(\p{L}+)/gu;
  for (const m of text.matchAll(hyphSpaceRe)) {
    const left = m[1];
    const right = m[3];
    const sepStart = m.index + left.length;
    const sepEnd = m.index + m[0].length - right.length;
    const isLine = Boolean(lineHyphenAt && lineHyphenAt.has(sepStart));
    const beforeLeft = text.slice(Math.max(0, m.index - 4), m.index);
    const inOpenQuote = isInsideOpenQuote(text.slice(0, m.index));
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

  // 3. Double/multiple horizontal spaces in prose.
  for (const m of text.matchAll(/[ \t]{2,}/g)) {
    pushEdit(m.index, m.index + m[0].length, ' ');
  }

  // 4. Stray spaces before punctuation in languages that do not put spaces there (French keeps its own).
  const hasGuillemets = text.includes('«') || text.includes('»');
  if (!keepPunctSpace && !hasGuillemets) {
    // Space(s) before `, ; ? !` after letters, digits, or closing quotes/brackets.
    for (const m of text.matchAll(/(?<=[\p{L}\p{N})\]]|["”’])([ \t]+)(?=[,;?!](?:$|[\s)\]"”’]))/gu)) {
      pushEdit(m.index, m.index + m[1].length, '');
    }
    // Space(s) before `:` after letters or closing quotes/brackets (not after bare digits, so ratios `1 : 100` stay).
    for (const m of text.matchAll(/(?<=[\p{L})\]]|["”’])([ \t]+)(?=:(?:$|[\s)\]"”’]))/gu)) {
      pushEdit(m.index, m.index + m[1].length, '');
    }
    // Clock times with OCR spaces around colon: `7 : 30` -> `7:30` (never touches ratios like `1 : 100`).
    for (const m of text.matchAll(/(?<=\b[0-2]?\d)([ \t]+:[ \t]+)(?=[0-5]\d\b)/g)) {
      pushEdit(m.index, m.index + m[1].length, ':');
    }
  }

  if (!edits.length) return { text, edits: [], count: 0, mapOffset: (p) => p };
  const { text: nextText, mapOffset } = applyEdits(text, edits);
  return { text: nextText, edits, count: edits.length, mapOffset };
}

function mergeRangeList(a, b, offset) {
  const out = [];
  if (Array.isArray(a)) for (const r of a) out.push(r);
  if (Array.isArray(b)) for (const r of b) out.push([r[0] + offset, r[1] + offset, ...r.slice(2)]);
  return out;
}

/** Merge `next` block directly onto `prev` after a broken word across a page/paragraph split. */
function mergeBrokenBlocks(prev, next, action, sepLen) {
  const baseText = action === 'join'
    ? prev.text.slice(0, prev.text.length - sepLen)
    : (sepLen > 0 ? prev.text.slice(0, prev.text.length - sepLen) + '-' : prev.text + '-');
  const offset = baseText.length;
  const fullText = baseText + next.text;

  // Clamp ranges on `prev` if trailing separator was stripped.
  const clampPrev = (pos) => Math.min(pos, offset);
  for (const key of ['em', 'strong', 'sc', 'strike']) {
    const a = Array.isArray(prev[key]) ? prev[key].map(([s, e]) => [clampPrev(s), clampPrev(e)]) : [];
    const merged = normalizeRanges(mergeRangeList(a, next[key], offset), fullText.length);
    if (merged.length) prev[key] = merged;
    else delete prev[key];
  }
  const prevRuby = Array.isArray(prev.ruby) ? prev.ruby.map(([s, e, r]) => [clampPrev(s), clampPrev(e), r]) : [];
  const mergedRuby = normalizeReadings(mergeRangeList(prevRuby, next.ruby, offset), fullText.length);
  if (mergedRuby.length) prev.ruby = mergedRuby;
  else delete prev.ruby;

  const refs = [
    ...(Array.isArray(prev.refs) ? prev.refs.map((r) => ({ ...r, at: clampPrev(r.at) })) : []),
    ...(Array.isArray(next.refs) ? next.refs.map((r) => ({ ...r, at: r.at + offset })) : []),
  ];
  if (refs.length) prev.refs = refs;
  const fns = [...new Set([...(prev.fn || []), ...(next.fn || [])])];
  if (fns.length) prev.fn = fns;

  if (prev.page != null || next.page != null) {
    const prevEndPage = Array.isArray(prev.pages) ? prev.pages[1] : prev.page;
    const nextStartPage = Array.isArray(next.pages) ? next.pages[0] : next.page;
    const nextEndPage = Array.isArray(next.pages) ? next.pages[1] : next.page;
    const pbs = Array.isArray(prev.pageBreaks) ? prev.pageBreaks.map((pb) => ({ ...pb, offset: clampPrev(pb.offset) })) : [];
    if (nextStartPage != null && prevEndPage != null && nextStartPage !== prevEndPage) {
      pbs.push({ offset, page: nextStartPage, pageLabel: next.pageLabel || String(nextStartPage) });
    }
    if (Array.isArray(next.pageBreaks)) {
      for (const pb of next.pageBreaks) pbs.push({ ...pb, offset: pb.offset + offset });
    }
    if (pbs.length) prev.pageBreaks = pbs;
    if (prev.page != null && nextEndPage != null && nextEndPage !== prev.page) {
      prev.pages = [prev.page, nextEndPage];
    }
  }

  prev.text = fullText;
  prev._endsSoftHyphen = Boolean(next._endsSoftHyphen);
}

function stripTempFlags(builtTexts) {
  for (const { data } of builtTexts) {
    for (const b of data.blocks || []) {
      if ('_endsSoftHyphen' in b) delete b._endsSoftHyphen;
      if ('_lineHyphenAt' in b) delete b._lineHyphenAt;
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

/**
 * Mend broken words and stray spaces across all chapters of a newly imported work (mutating `builtTexts`
 * and `workMeta.toc` char counts in place). Never touches poetry, plays, verse, tables, or code.
 */
export function mendBrokenWordsInBook(workMeta, builtTexts) {
  if (!Array.isArray(builtTexts) || !builtTexts.length) return { changed: false, count: 0 };
  if (shouldSkipBook(workMeta) || !hasAnyCandidate(builtTexts)) {
    stripTempFlags(builtTexts);
    return { changed: false, count: 0 };
  }

  const chapters = builtTexts.map((t) => t.data);
  const vocab = buildBookVocabulary(chapters);
  const dict = makeDictionaryCache();

  const bookExplicitEn = isEnglishLanguage(workMeta.language);
  // Plain-text importers default missing language metadata to "English"; vocabulary detection overrides that for French books.
  const bookIsFrench = isFrenchLanguage(workMeta.language) || vocab.detectedLang === 'fr';
  const bookIsEnglish = bookIsFrench ? false : (bookExplicitEn !== null ? bookExplicitEn : vocab.detectedLang === 'en');

  let totalMends = 0;
  const changedChars = new Map();

  for (const ch of chapters) {
    if (ch.form === 'verse') continue;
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
      const keepPunctSpace = bLang ? isFrenchLanguage(bLang) : (chapIsFrench || looksFrenchText(b.text));

      if (b.text) {
        const lineHyphenAt = Array.isArray(b._lineHyphenAt) && b._lineHyphenAt.length ? new Set(b._lineHyphenAt) : null;
        const res = mendBlockText(b.text, {
          isEnglish,
          keepPunctSpace,
          bookWords: vocab.words,
          bookHyphenated: vocab.hyphenated,
          dict,
          lineHyphenAt,
        });
        if (res.count > 0) {
          b.text = res.text;
          remapBlockRanges(b, res.mapOffset, b.text.length);
          totalMends += res.count;
          chapChanged = true;
        }
      }

      if (b.kind === 'letter' && Array.isArray(b.paragraphs)) {
        for (let pi = 0; pi < b.paragraphs.length; pi++) {
          const res = mendBlockText(b.paragraphs[pi], {
            isEnglish,
            keepPunctSpace,
            bookWords: vocab.words,
            bookHyphenated: vocab.hyphenated,
            dict,
          });
          if (res.count > 0) {
            b.paragraphs[pi] = res.text;
            totalMends += res.count;
            chapChanged = true;
          }
        }
      }
    }

    // Also mend footnote paragraphs (preserving per-paragraph inline ranges).
    for (const fn of ch.footnotes || []) {
      if (!Array.isArray(fn.paragraphs)) continue;
      for (let pi = 0; pi < fn.paragraphs.length; pi++) {
        const res = mendBlockText(fn.paragraphs[pi], {
          isEnglish: chapIsEnglish,
          keepPunctSpace: chapIsFrench,
          bookWords: vocab.words,
          bookHyphenated: vocab.hyphenated,
          dict,
        });
        if (res.count > 0) {
          fn.paragraphs[pi] = res.text;
          remapParallelRanges(fn, pi, res.mapOffset, res.text.length);
          totalMends += res.count;
          chapChanged = true;
        }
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

      while (i + 1 < blocks.length) {
        const curText = cur.text || '';
        let marker = null;
        let left = '';
        let leftStart = 0;
        let sepLen = 0;

        const notM = /(\p{L}+)\u00AC[ \t]*$/u.exec(curText);
        if (notM) {
          marker = 'not';
          left = notM[1];
          leftStart = notM.index;
          sepLen = curText.length - (notM.index + left.length);
        } else if (cur._endsSoftHyphen) {
          const shyM = /(\p{L}+)$/u.exec(curText);
          if (shyM) {
            marker = 'shy';
            left = shyM[1];
            leftStart = shyM.index;
            sepLen = 0;
          }
        } else {
          const hyphM = /(?<![\p{L}\p{N}])(\p{L}+)[-\u2010\u2011][ \t]*$/u.exec(curText);
          if (hyphM) {
            marker = 'line-hyphen';
            left = hyphM[1];
            leftStart = hyphM.index;
            sepLen = curText.length - (hyphM.index + left.length);
          }
        }
        if (!marker) break;

        // Check immediate next block, or skip one intervening bare standalone page number block.
        let nextIdx = i + 1;
        let skippedPageNum = null;
        if (
          i + 2 < blocks.length &&
          (blocks[i + 1].kind === 'p' || blocks[i + 1].kind === 'h') &&
          BARE_PAGE_NUM_RE.test(blocks[i + 1].text || '') &&
          !(blocks[i + 1].fn && blocks[i + 1].fn.length) &&
          !(blocks[i + 1].refs && blocks[i + 1].refs.length)
        ) {
          skippedPageNum = blocks[i + 1];
          nextIdx = i + 2;
        }

        const next = blocks[nextIdx];
        if (!next || next.kind !== cur.kind) break;
        const rightM = /^(\p{L}+)/u.exec(next.text || '');
        if (!rightM) break;

        const bLang = cur.lang || '';
        const bExplicitEn = bLang ? isEnglishLanguage(bLang) : null;
        const isEnglish = bExplicitEn !== null ? bExplicitEn : (bLang ? false : chapIsEnglish);

        const beforeLeft = curText.slice(Math.max(0, leftStart - 4), leftStart);
        const inOpenQuote = isInsideOpenQuote(curText.slice(0, leftStart));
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

        mergeBrokenBlocks(cur, next, action, sepLen);
        oldIdToNewBlock.set(next.id, cur);
        if (skippedPageNum) oldIdToNewBlock.set(skippedPageNum.id, cur);
        i = nextIdx;
        totalMends++;
        anyMerged = true;
        chapChanged = true;
      }
    }

    if (anyMerged) {
      const idRemap = new Map();
      for (let bi = 0; bi < mergedBlocks.length; bi++) {
        const b = mergedBlocks[bi];
        const newId = `${ch.id}:${bi + 1}`;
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

  stripTempFlags(builtTexts);
  if (changedChars.size > 0 && Array.isArray(workMeta.toc)) {
    updateTocChars(workMeta.toc, changedChars);
  }
  return { changed: totalMends > 0, count: totalMends };
}
