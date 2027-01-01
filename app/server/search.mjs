import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJob } from './read-jobs.mjs';
import { httpError } from './http.mjs';
import { alike, asPrinted, ASKING, begunDotted, bestIn, COMMON, dotted, elided, enough, fold, GOES_ON, holdsWhole, HOW, HYPHEN, inHebrew, isPhrase, isSmall, leads, loosely, mayPart, nearly, outgrown, PARTED, seek, telling, telltale, termsOf, UNSPACED } from '../ui/js/match.js';
import { anyForm, apart, bare, forIndex, nearForIndex } from './bare.mjs';
import { splitParagraphs } from './paragraphs.mjs';
import { asWritten, otherWords, vocabulary } from './search-instead.mjs';
import { given } from '../ui/desk/withheld.js';
import { createWaitingCopyChecker } from './sync/identical-hold.mjs';
import { displayHeadingTitle, isPageRangeTitle } from './book-headings.mjs';

// A read-only worker ranks against the snapshot it is given. It should
// never open the server's archive registry or start its dependencies.
async function withArchiveIndex(dir, fn) {
  const archive = await import('./archive.mjs');
  return archive.withArchiveIndex(dir, fn);
}

const MAX_QUERY_CHARS = 512;
const DEFAULT_LIMIT = 60;
const MAX_LIMIT = 200;
const DEFAULT_READING_LIMIT = 500;
const MAX_READING_LIMIT = 2000;
const DIVERSITY_WINDOW = 1200;
const SNIPPET_TARGET_CHARS = 92;

const DB_KIND_TO_CODE = {
  book: 1,
  note: 2,
  manuscript: 3,
  memory: 4,
  'note-doc': 5,
  agent: 6,
  summons: 7,
};

const CODE_TO_DB_KIND = ['', 'book', 'note', 'manuscript', 'memory', 'note-doc', 'agent', 'summons'];
const CODE_TO_PUBLIC_KIND = ['', 'passage', 'note', 'manuscript', 'memory', 'memory', 'agent', 'answer'];

const DB_TO_PUBLIC_KIND = {
  book: 'passage',
  note: 'note',
  manuscript: 'manuscript',
  memory: 'memory',
  'note-doc': 'memory',
  agent: 'agent',
  summons: 'answer',
};

const PUBLIC_KIND_ORDER = ['passage', 'note', 'manuscript', 'memory', 'agent', 'answer'];

function emptyCounts() {
  return { passage: 0, note: 0, manuscript: 0, memory: 0, agent: 0, answer: 0 };
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const NON_ASCII_RE = /[^\x00-\x7f]/;
const NEEDS_MAP_RE = /[^\x00-\x7f\u2013\u2014\u2018-\u201f]/;
const LATIN_CHAR_RE = /\p{Script=Latin}/u;
const COMBINING_MARK_RE = /\p{M}/u;
export const CJK_RE = UNSPACED;

const IN_WORD = '[\\p{L}\\p{N}\\p{M}]';
const NASAL = /^[ङञणनम]्$/;
const parted = (word) => [...word].join(HYPHEN);
/** These words one after another in normalized text, with `between` between them. grows: the last may go on. Where a
 *  script has no spaces they stand anywhere; in Arabic and Hebrew the small words set against the first are part of it.
 *  one: they were typed as one word, with a hyphen or without an apostrophe (`asPrinted`). */
function saying(words, { between = '[^\\p{L}\\p{N}\\p{M}]+', grows = false, one = null } = {}) {
  const said = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), begun = grows && begunDotted(words.at(-1));
  if (begun) said.push(`(?:${said.pop()}|${begun})`);
  if (words.some((w) => UNSPACED.test(w))) return `(${said.join('[^\\p{L}\\p{N}\\p{M}]*')})`;
  if (words.length === 1 && mayPart(words[0])) said[0] = parted(words[0]);
  if (one) said.splice(0, Infinity, asPrinted(one, grows));
  const before = leads(words.join(' ')), open = grows || GOES_ON.test(words.at(-1));
  return `(?<!${IN_WORD})(${before.length ? `(?:${before.join('|')})?` : ''}${said.join(between)}${open ? `${IN_WORD}*` : `(?!${IN_WORD})`})`;
}

const lower = new Map(); // a page has the same few thousand signs again and again
function normalizeCharLower(cluster) {
  let to = lower.get(cluster);
  if (to === undefined) { if (lower.size > 50000) lower.clear(); lower.set(cluster, (to = readCharLower(cluster))); }
  return to;
}
function readCharLower(cluster) {
  // Strip combining diacritics on Latin clusters (matching SQLite FTS5 unicode61) and what bare() takes from Greek,
  // Arabic, Hebrew and ё, composing the rest of the NFD sequences (Cyrillic и+̆ -> й, Kana か+゙ -> が) to NFC lowercase.
  if (LATIN_CHAR_RE.test(cluster)) {
    return apart([...cluster.normalize('NFD').replace(/[\u0300-\u036f]/g, '')].map(alike).join('').toLowerCase());
  }
  return bare(cluster.normalize('NFC')).toLowerCase();
}
/** The same, where the letter after it is known: हिन्दी is हिंदी. */
const normalizeCluster = (cluster, next) => (NASAL.test(cluster) ? dotted(cluster + next).slice(0, -next.length || undefined) : normalizeCharLower(cluster));

/**
 * Normalize text for accent- & curly-quote-insensitive matching while preserving exact UTF-16
 * offsets in the original string. Fast 1:1 path avoids per-char allocations for ASCII + curly quotes/dashes.
 */
function normalizeTextForMatch(str) {
  const raw = String(str || '');
  if (!NON_ASCII_RE.test(raw)) {
    return { norm: raw.toLowerCase(), ascii: true, mapStart: null, mapEnd: null };
  }
  if (!NEEDS_MAP_RE.test(raw)) {
    const norm = raw
      .replace(/[\u2018-\u201b]/g, "'")
      .replace(/[\u201c-\u201f]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .toLowerCase();
    return { norm, ascii: true, mapStart: null, mapEnd: null };
  }

  let norm = '';
  const mapStart = [];
  const mapEnd = [];

  for (let i = 0; i < raw.length; ) {
    const start = i;
    const cp = raw.codePointAt(i);
    let end = i + (cp > 0xffff ? 2 : 1);
    // Attach any following combining marks (NFD decomposed Latin, Cyrillic, Greek, Kana) to the base char.
    while (end < raw.length) {
      const ncp = raw.codePointAt(end);
      const nStep = ncp > 0xffff ? 2 : 1;
      const nch = raw.slice(end, end + nStep);
      if (!COMBINING_MARK_RE.test(nch) && nch !== '\uff9e' && nch !== '\uff9f') break;
      end += nStep;
    }

    if (end === start + 1 && cp < 128) {
      norm += cp >= 65 && cp <= 90 ? String.fromCharCode(cp + 32) : raw[start];
      mapStart.push(start);
      mapEnd.push(end);
      i = end;
      continue;
    }

    let cluster = raw.slice(start, end);
    if (cluster === '\u2018' || cluster === '\u2019' || cluster === '\u201a' || cluster === '\u201b') cluster = "'";
    else if (cluster === '\u201c' || cluster === '\u201d' || cluster === '\u201e' || cluster === '\u201f') cluster = '"';
    else if (cluster === '\u2013' || cluster === '\u2014') cluster = '-';

    const stripped = normalizeCluster(cluster, raw[end] || '');
    for (let k = 0; k < stripped.length; k++) {
      norm += stripped[k];
      mapStart.push(start);
      mapEnd.push(end);
    }
    i = end;
  }

  return { norm, ascii: false, mapStart, mapEnd };
}

function normalizeSimple(str) {
  const raw = String(str || '');
  if (!NON_ASCII_RE.test(raw)) return raw.toLowerCase();
  const mapped = raw
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .normalize('NFC');
  if (!NON_ASCII_RE.test(mapped)) return mapped.toLowerCase();
  let out = '';
  for (let i = 0; i < mapped.length; ) {
    const cp = mapped.codePointAt(i);
    let end = i + (cp > 0xffff ? 2 : 1);
    while (end < mapped.length) {
      const ncp = mapped.codePointAt(end);
      const nStep = ncp > 0xffff ? 2 : 1;
      const nch = mapped.slice(end, end + nStep);
      if (!COMBINING_MARK_RE.test(nch) && nch !== '\uff9e' && nch !== '\uff9f') break;
      end += nStep;
    }
    out += normalizeCluster(mapped.slice(i, end), mapped[end] || '');
    i = end;
  }
  return out;
}

function tokenizeWords(str) {
  const matches = normalizeSimple(str).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu);
  return matches || [];
}

/** How a phrase is looked for: { one, re }. one: it was typed as one word, and may be printed with a hyphen, an apostrophe or without. */
function asOne(typed, words, how = {}) {
  const word = normalizeSimple(typed).replace(/[\u2010\u2011]/g, '-').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
  const one = words.length > 1 ? word === words.join('-') && word : elided(words[0]) && words[0];
  return { one: one || null, re: new RegExp(saying(words, { ...how, one }), 'gu') };
}

/**
 * Parse arbitrary user search text into a safe SQLite FTS5 MATCH query and normalized match specs.
 * Never throws on unmatched quotes, wildcards, brackets, punctuation, or FTS operators (AND/OR/NOT).
 */
export function parseSearchQuery(rawQuery) {
  const clipped = inHebrew(String(rawQuery || ''))
    .slice(0, MAX_QUERY_CHARS)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .trim();

  if (!clipped) {
    return { raw: '', ftsMatch: '', phrases: [], terms: [], empty: true };
  }

  const phrases = [];
  const terms = [];
  let lastUnquotedKind = null;
  let i = 0;
  const n = clipped.length;

  while (i < n) {
    while (i < n && /\s/.test(clipped[i])) i++;
    if (i >= n) break;

    if (clipped[i] === '"') {
      const close = clipped.indexOf('"', i + 1);
      if (close !== -1) {
        const inside = clipped.slice(i + 1, close);
        const words = tokenizeWords(inside);
        if (words.length > 0) {
          phrases.push({
            words,
            text: words.join(' '),
            ...asOne(inside, words),
          });
          lastUnquotedKind = null;
        }
        i = close + 1;
        continue;
      }
      // Unmatched quote: treat remainder as normal words rather than failing
      i += 1;
      continue;
    }

    let j = i;
    while (j < n && !/\s/.test(clipped[j]) && clipped[j] !== '"') j++;
    const chunk = clipped.slice(i, j);
    const explicitPrefix = chunk.endsWith('*');
    const words = tokenizeWords(chunk);
    if (words.length > 1) {
      // Keep contractions (don't, we're) and hyphenated compounds (well-known) as an adjacent phrase
      // rather than loose terms so `don't` never highlights standalone `t` and `we're` never matches `We read`.
      const isHyphenCompound = chunk.includes('-');
      const between = isHyphenCompound ? undefined : '[^\\p{L}\\p{N}\\p{M}\\s]+';
      const allowPrefix = explicitPrefix && words[words.length - 1].length >= 2;
      phrases.push({
        words,
        text: words.join(' '),
        prefix: allowPrefix,
        compound: true,
        hyphen: isHyphenCompound,
        between,
        ...asOne(chunk, words, { between, grows: allowPrefix }),
      });
      lastUnquotedKind = 'compound';
    } else if (words.length === 1) {
      terms.push({
        word: words[0],
        prefix: explicitPrefix,
      });
      lastUnquotedKind = 'term';
    }
    i = j;
  }

  // Last unquoted word (or last piece of a trailing hyphenated compound like `well-kno`) matches as a prefix when length >= 2.
  // After an apostrophe (`O'Bri`) from the third letter on: what stands there in `we're` and `you'll` is shorter, and is a whole word.
  if (lastUnquotedKind === 'term' && terms.length > 0) {
    const last = terms[terms.length - 1];
    if (last.word.length >= 2) {
      last.prefix = true;
    }
  } else if (lastUnquotedKind === 'compound' && phrases.length > 0) {
    const lastPh = phrases[phrases.length - 1];
    if (lastPh.words[lastPh.words.length - 1].length >= (lastPh.hyphen ? 2 : 3) && !lastPh.prefix) {
      lastPh.prefix = true;
      lastPh.re = new RegExp(saying(lastPh.words, { between: lastPh.between, grows: true, one: lastPh.one }), 'gu');
    }
  }

  const last = lastUnquotedKind === 'term' ? terms.at(-1) : lastUnquotedKind === 'compound' ? phrases.at(-1) : null;
  // What is set against a word in Korean, Arabic or Hebrew needs more than its letters: such a word is a phrase of one.
  for (const t of terms.filter((t) => leads(t.word).length || GOES_ON.test(t.word) || (t.prefix && begunDotted(t.word)) || elided(t.word))) {
    phrases.push({ words: [t.word], text: t.word, prefix: t.prefix, term: true, ...asOne(t.word, [t.word], { grows: t.prefix }) });
  }
  if (phrases.some((ph) => ph.term)) terms.splice(0, Infinity, ...terms.filter((t) => !phrases.some((ph) => ph.term && ph.text === t.word)));

  if (phrases.length + terms.length === 0) {
    return { raw: clipped, ftsMatch: '', phrases: [], terms: [], empty: true };
  }

  const parsed = lookedFor(clipped, phrases, terms, Boolean(last?.prefix));
  // The same with every word at its end. "lit" is said by "little" too while it may still be growing, but where it stands itself comes first.
  const grows = !CJK_RE.test(clipped) && [...phrases, ...terms].some((x) => x.prefix);
  parsed.whole = !grows ? null : lookedFor(clipped,
    phrases.map((p) => (p.prefix ? { ...p, prefix: false, re: new RegExp(saying(p.words, { between: p.between, one: p.one }), 'gu') } : p)),
    terms.map((t) => (t.prefix ? { ...t, prefix: false } : t)), false);
  return parsed;
}

const CLOSE = 40; // so many words apart at most, words stand in one passage

/** What was typed as it is looked for: anywhere (`ftsMatch`), close together (`near`: those that tell, where there are several), and all in a row (`asTyped`). The last two are null where they say no more than the first. */
function lookedFor(clipped, phrases, terms, grows) {
  const all = [...phrases.map((p) => [p.one || p.words.join(' '), p.prefix]), ...terms.map((t) => [t.word, t.prefix])], tell = all.filter(([words]) => !isSmall(words));
  // One word alone is a row too where Korean, Arabic or Hebrew may set small words against it: without them it comes first.
  const cjk = CJK_RE.test(clipped), said = cjk ? [] : tokenizeWords(clipped.replace(/"/g, ' ')), more = leads(said.join(' ')).length > 0 || GOES_ON.test(said.at(-1) || '');
  const words = all.length > 1 || (more && !grows) ? said : null;
  return {
    raw: clipped,
    ftsMatch: all.map(([w, prefix]) => forIndex(w, prefix)).join(' AND '),
    near: cjk ? null : nearForIndex(tell.length > 1 ? tell : all, CLOSE),
    asTyped: words?.length ? {
      fts: forIndex(words.join(' '), grows, true),
      re: new RegExp(`(?<!${IN_WORD})${words.join('[^\\p{L}\\p{N}\\p{M}]+')}${grows ? `${IN_WORD}*` : `(?!${IN_WORD})`}`, 'gu'),
      first: words[0],
    } : null,
    phrases,
    terms,
    empty: false,
  };
}

function isWordCharAt(str, idx) {
  if (idx < 0 || idx >= str.length) return false;
  const c = str.charCodeAt(idx);
  if (c < 128) {
    return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || (c >= 65 && c <= 90);
  }
  return /[\p{L}\p{N}\p{M}]/u.test(str[idx]);
}

function textMatchesAllParsed(rawText, parsed) {
  if (!rawText) return false;
  const norm = normalizeSimple(rawText);
  if (!norm) return false;
  for (const ph of parsed.phrases) {
    if (!ph.term && norm.indexOf(ph.words[0]) === -1 && !(ph.words.length === 1 && ((mayPart(ph.words[0]) && PARTED.test(norm)) || (ph.one && norm.includes("'"))))) return false;
    ph.re.lastIndex = 0;
    if (!ph.re.test(norm)) return false;
  }
  for (const t of parsed.terms) {
    const w = t.word;
    const isCjk = CJK_RE.test(w);
    let pos = 0;
    let found = false;
    while ((pos = norm.indexOf(w, pos)) !== -1) {
      const beforeOk = isCjk || pos === 0 || !isWordCharAt(norm, pos - 1);
      const endPos = pos + w.length;
      const afterOk = isCjk || t.prefix || endPos >= norm.length || !isWordCharAt(norm, endPos);
      if (beforeOk && afterOk) {
        found = true;
        break;
      }
      pos += w.length;
    }
    if (!found) return false;
  }
  return true;
}

/** Where the words stand in a text. `met`, if given, is told which of them were found, and 'as typed' for all in a row. */
function findMatchRangesInText(rawText, parsed, met = null) {
  if (!rawText) return [];
  const { norm, ascii, mapStart, mapEnd } = normalizeTextForMatch(rawText);
  if (!norm) return [];

  const spans = [];

  const typed = parsed.asTyped;
  if (typed && norm.indexOf(typed.first) !== -1) {
    for (const m of norm.matchAll(typed.re)) {
      const nEnd = m.index + m[0].length - 1;
      if (ascii) spans.push({ start: m.index, end: nEnd + 1, isPhrase: true, asTyped: true });
      else if (nEnd < mapEnd.length) spans.push({ start: mapStart[m.index], end: mapEnd[nEnd], isPhrase: true, asTyped: true });
      met?.add('as typed');
      if (spans.length >= 50) break;
    }
  }

  // 1. Exact phrases (words separated by non-word runs)
  for (const ph of parsed.phrases) {
    // Fast pre-check: first word must appear in norm
    if (!ph.term && norm.indexOf(ph.words[0]) === -1 && !(ph.words.length === 1 && ((mayPart(ph.words[0]) && PARTED.test(norm)) || (ph.one && norm.includes("'"))))) continue;
    const re = ph.re, isPhrase = ph.words.length > 1, small = isSmall(ph.text); // Search sends every finished word in quotes
    re.lastIndex = 0;
    let m, some = 0;
    while ((m = re.exec(norm)) !== null) {
      const nStart = m.index;
      const nEnd = m.index + m[0].length - 1;
      met?.add(ph);
      if (ascii) {
        spans.push({ start: nStart, end: nEnd + 1, isPhrase, small });
      } else if (nStart < mapStart.length && nEnd < mapEnd.length) {
        spans.push({ start: mapStart[nStart], end: mapEnd[nEnd], isPhrase, small });
      }
      if (++some >= 200) break; // of each: a word that is everywhere leaves room for the others
    }
  }

  // 2. Individual terms (exact word or prefix; CJK/Kana match as unspaced substrings)
  for (const t of parsed.terms) {
    const w = t.word;
    const isCjk = CJK_RE.test(w), small = isSmall(w);
    let pos = 0, some = 0;
    while ((pos = norm.indexOf(w, pos)) !== -1) {
      const beforeOk = isCjk || pos === 0 || !isWordCharAt(norm, pos - 1);
      const endPos = pos + w.length;
      if (beforeOk) {
        let matchEnd = endPos;
        if (t.prefix && !isCjk) {
          while (matchEnd < norm.length && isWordCharAt(norm, matchEnd)) matchEnd++;
        }
        const afterOk = isCjk || t.prefix || matchEnd >= norm.length || !isWordCharAt(norm, matchEnd);
        if (afterOk) {
          met?.add(t);
          some++;
          if (ascii) {
            spans.push({ start: pos, end: matchEnd, isPhrase: false, small });
          } else if (pos < mapStart.length && matchEnd - 1 < mapEnd.length) {
            spans.push({ start: mapStart[pos], end: mapEnd[matchEnd - 1], isPhrase: false, small });
          }
        }
      }
      pos += w.length;
      if (some >= 400) break;
    }
    if (isCjk || !mayPart(w) || !PARTED.test(norm)) continue;
    for (const m of norm.matchAll(new RegExp(saying([w], { grows: t.prefix }), 'gu'))) {
      if (!PARTED.test(m[0])) continue; // it was found above
      const last = m.index + m[0].length - 1;
      met?.add(t);
      if (ascii) spans.push({ start: m.index, end: last + 1, isPhrase: false, small });
      else spans.push({ start: mapStart[m.index], end: mapEnd[last], isPhrase: false, small });
      if (++some >= 400) break;
    }
  }

  if (spans.length === 0) return [];
  if (spans.length === 1) return spans;
  spans.sort((a, b) => a.start - b.start || b.end - a.end);

  const merged = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = spans[i];
    if (cur.start <= prev.end) {
      if (cur.end > prev.end) prev.end = cur.end;
      prev.isPhrase = prev.isPhrase || cur.isPhrase;
      prev.small = prev.small && cur.small;
      prev.asTyped = prev.asTyped || cur.asTyped;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function buildSnippet(rawText, ranges, anchorRange = null, targetLen = SNIPPET_TARGET_CHARS) {
  const str = String(rawText || '');
  if (!str.trim()) return { snippet: [], snippetHtml: '' };

  const first = anchorRange || (ranges && ranges[0]) || null;
  if (!first) {
    const clipped = str.replace(/\s+/g, ' ').trim().slice(0, targetLen);
    const out = clipped ? [[clipped + (str.length > targetLen ? '…' : ''), false]] : [];
    return { snippet: out, snippetHtml: out.map(([s]) => escapeHtml(s)).join('') };
  }

  // An agent gets longer excerpts than a line on the screen holds; more of them stands before the match.
  const leadChars = targetLen === SNIPPET_TARGET_CHARS ? 26 : Math.floor(targetLen / 3);
  let winStart = Math.max(0, first.start - leadChars);
  if (winStart > 0) {
    const spaceAfter = str.indexOf(' ', winStart);
    if (spaceAfter !== -1 && spaceAfter < first.start) {
      winStart = spaceAfter + 1;
    }
  }
  let winEnd = Math.min(str.length, Math.max(first.end + 16, winStart + targetLen));
  if (winEnd < str.length) {
    const spaceBefore = str.lastIndexOf(' ', winEnd);
    if (spaceBefore > first.end && spaceBefore > winStart + 20) {
      winEnd = spaceBefore;
    }
  }

  const parts = [];
  if (winStart > 0) parts.push(['…', false]);

  let cursor = winStart;
  const visibleRanges = (ranges || []).filter((r) => r.end > winStart && r.start < winEnd);
  for (const r of visibleRanges) {
    const s = Math.max(winStart, r.start);
    const e = Math.min(winEnd, r.end);
    if (s > cursor) {
      parts.push([str.slice(cursor, s).replace(/[\r\n\t]+/g, ' '), false]);
    }
    if (e > s) {
      parts.push([str.slice(s, e).replace(/[\r\n\t]+/g, ' '), true]);
    }
    cursor = Math.max(cursor, e);
  }
  if (cursor < winEnd) {
    parts.push([str.slice(cursor, winEnd).replace(/[\r\n\t]+/g, ' '), false]);
  }
  if (winEnd < str.length) parts.push(['…', false]);

  const coalesced = [];
  for (const [seg, isMatch] of parts) {
    if (!seg) continue;
    if (coalesced.length > 0 && coalesced[coalesced.length - 1][1] === isMatch) {
      coalesced[coalesced.length - 1][0] += seg;
    } else {
      coalesced.push([seg, isMatch]);
    }
  }

  const snippetHtml = coalesced
    .map(([seg, isMatch]) => (isMatch ? `<mark>${escapeHtml(seg)}</mark>` : escapeHtml(seg)))
    .join('');

  return { snippet: coalesced, snippetHtml };
}

function normalizeKindCodes(rawKind) {
  if (!rawKind) return null;
  const list = Array.isArray(rawKind) ? rawKind : String(rawKind).split(',');
  const codes = new Set();
  for (const item of list) {
    const k = String(item || '').trim().toLowerCase();
    if (!k) continue;
    if (k === 'passage' || k === 'book' || k === 'books') codes.add(1);
    else if (k === 'note' || k === 'notes' || k === 'annotation' || k === 'annotations') codes.add(2);
    else if (k === 'manuscript' || k === 'manuscripts') codes.add(3);
    else if (k === 'memory' || k === 'memories') {
      codes.add(4);
      codes.add(5);
    } else if (k === 'note-doc' || k === 'linked-note' || k === 'linked-notes') {
      codes.add(5);
    } else if (k === 'agent' || k === 'agents') codes.add(6);
    else if (k === 'answer' || k === 'answers' || k === 'summon' || k === 'summons') codes.add(7);
  }
  return codes.size > 0 ? codes : null;
}

function blockPlainText(b) {
  if (!b) return '';
  if (Array.isArray(b.lines)) return b.lines.map((l) => (l && l.text) || '').join('\n');
  if (typeof b.text === 'string' && b.text) return b.text;
  const extra = [];
  if (b.caption) extra.push(String(b.caption));
  if (Array.isArray(b.headers) && b.headers.length) extra.push(b.headers.join(' '));
  if (Array.isArray(b.rows)) {
    for (const row of b.rows) if (Array.isArray(row)) extra.push(row.join(' '));
  }
  return extra.join(' ');
}

/** How many of the words that tell were found: "the" and its like say nothing of a passage. */
const tellsIn = (met) => [...met].filter((x) => typeof x === 'object' && !isSmall(x.word || x.text)).length;
/** How well a paragraph answers: as typed before all else, then by how many of the words that tell it has, then of the
 *  small ones, then by how often. However many small ones there are, they never stand for one that tells. */
function weigh(ranges, met) {
  const tell = tellsIn(met), words = [...met].filter((x) => typeof x === 'object').length, big = ranges.filter((r) => !r.small), of = big.length ? big : ranges;
  return (met.has('as typed') ? 1e9 : 0) + tell * 1e6 + (words - tell) * 1000 + Math.min(999, of.filter((r) => r.isPhrase).length * 10 + of.length);
}

function pickBestBlockInChapter(blocks, footnotes, parsed) {
  let best = null;
  const wantedUnits = parsed.phrases.length + parsed.terms.length, wanted = tellsIn(new Set([...parsed.phrases, ...parsed.terms]));
  const enough = (met) => (parsed.asTyped ? met.has('as typed') : met.size === wantedUnits), some = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const txt = blockPlainText(b);
    if (!txt) continue;
    const met = new Set();
    const ranges = findMatchRangesInText(txt, parsed, met);
    if (ranges.length === 0) continue;
    const score = weigh(ranges, met), here = { blockId: b.id, text: txt, ranges, score, tells: tellsIn(met), met };
    if (wanted > 1) some.push(here);
    if (!best || score > best.score) {
      best = here;
      if (enough(met)) return best; // no later paragraph says more
    }
  }
  if ((!best || parsed.asTyped || best.tells < wanted) && Array.isArray(footnotes)) {
    for (let i = 0; i < footnotes.length; i++) {
      const fn = footnotes[i];
      const txt = Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : '';
      if (!txt) continue;
      const met = new Set();
      const ranges = findMatchRangesInText(txt, parsed, met);
      if (ranges.length > 0 && (!best || ((met.has('as typed') || tellsIn(met) > best.tells) && weigh(ranges, met) > best.score))) {
        best = { blockId: fn.id, text: txt, ranges, score: weigh(ranges, met), tells: tellsIn(met), met };
        if (enough(met)) break;
      }
    }
  }
  // None has more than one of them: the one that is rarer here says more of the place.
  if (best && best.tells === 1 && wanted > 1) {
    const often = new Map(), tells = (x) => [...x.met].find((w) => typeof w === 'object' && !isSmall(w.word || w.text));
    for (const x of some) if (x.tells) often.set(tells(x), (often.get(tells(x)) || 0) + 1);
    for (const x of some) if (x.tells && often.get(tells(x)) < often.get(tells(best))) best = x;
  }
  if (best) best.lacks = best.tells < wanted || (wanted === 1 && [...best.met].filter((x) => typeof x === 'object').length < wantedUnits);
  return best;
}

/**
 * Interleave ranked hits so at most 2 consecutive hits come from the same book (`workIdx`)
 * whenever hits from other books or kinds are available.
 */
function interleaveByWork(rows) {
  if (rows.length <= 2) return rows;
  const out = [];
  const used = new Uint8Array(rows.length);
  let head = 0;
  let lastKey = 0;
  let runLen = 0;

  while (out.length < rows.length) {
    while (head < rows.length && used[head]) head++;
    if (head >= rows.length) break;

    let pickIdx = head;
    const firstKey = rows[head].kindCode === 1 && rows[head].workIdx > 0 ? rows[head].workIdx : 0;
    if (firstKey > 0 && firstKey === lastKey && runLen >= 2) {
      for (let j = head + 1; j < rows.length; j++) {
        if (rows[j].guide) break; // it stays after the others
        if (used[j]) continue;
        if (!(rows[j].kindCode === 1 && rows[j].workIdx === lastKey)) {
          pickIdx = j;
          break;
        }
      }
    }

    used[pickIdx] = 1;
    const chosen = rows[pickIdx];
    const key = chosen.kindCode === 1 && chosen.workIdx > 0 ? chosen.workIdx : 0;
    if (key > 0 && key === lastKey) {
      runLen += 1;
    } else {
      lastKey = key;
      runLen = key > 0 ? 1 : 0;
    }
    out.push(chosen);
  }
  return out;
}

function buildOpenRoute(hit) {
  switch (hit.kind) {
    case 'passage':
      if (hit.textId) return `#reader/${hit.textId}${hit.block ? `?at=${hit.block}` : ''}`;
      return hit.workId ? `#library/${hit.workId}` : '#library';
    case 'note':
      if (hit.textId) return `#reader/${hit.textId}?at=${hit.id}`;
      return hit.workId ? `#human-memory/notes/${hit.workId}` : '#human-memory/notes';
    case 'manuscript':
      if (hit.block === 'plan') {
        const parts = String(hit.textId || hit.id || '').split('/');
        const n = Number(String(parts[1] || '').split('@')[0]) || 1;
        return `#studio/${hit.workId || parts[0]}/home?ch=${n}`;
      }
      return `#studio/${hit.textId || hit.id}`;
    case 'memory':
      if (hit.subkind === 'note-doc') return `#human-memory/n/${String(hit.relPath || '').split('/').map(encodeURIComponent).join('/')}`;
      return `#human-memory/${hit.id}`;
    case 'agent':
      return null; // what agents keep for themselves has no page
    case 'answer':
      if (hit.block) return `#reader/${hit.textId || hit.block.split(':')[0]}?at=${hit.block}`;
      return '#human-memory';
    default:
      return '#library';
  }
}

function lineNumberAtOffset(text, offset) {
  if (!text || offset <= 0) return 1;
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Compact in-memory metadata lookup for search_docs keyed by ArchiveIndex revision.
 * Uses < 1 MB for 40,000 chapters so FTS5 queries never touch the large `search_docs.content` B-tree
 * during ranking or archive-wide counting.
 */
const readOnlyMetaCache = new Map();
function getSearchMetaCache(idx) {
  const rev = idx.getRevision();
  if (idx._searchMetaCache && idx._searchMetaCache.db === idx.db && idx._searchMetaCache.revision === rev) {
    return idx._searchMetaCache;
  }
  const roKey = idx.readOnly ? (idx.dbPath || idx.archiveDir || '') : '';
  if (roKey) {
    const cached = readOnlyMetaCache.get(roKey);
    if (cached && cached.revision === rev) return cached;
  }

  if (!idx.readOnly && !idx._searchMetaIndexEnsured) {
    try {
      idx.db.exec('CREATE INDEX IF NOT EXISTS idx_search_docs_meta ON search_docs(doc_id, kind, work_id, author)');
    } catch {
      // ignore if read-only or locked
    }
    idx._searchMetaIndexEnsured = true;
  }

  const stats = idx.db.prepare('SELECT COUNT(*) AS c, COALESCE(MAX(doc_id), 0) AS m FROM search_docs').get();
  const rowCount = Number(stats && stats.c) || 0;
  const maxDocId = Number(stats && stats.m) || 0;

  const workIdToIdx = new Map();
  const workIds = [''];
  const authorToIdx = new Map();
  const authorsNorm = [''];

  const internWork = (w) => {
    if (!w) return 0;
    let id = workIdToIdx.get(w);
    if (id === undefined) {
      id = workIds.length;
      workIds.push(w);
      workIdToIdx.set(w, id);
    }
    return id;
  };

  const internAuthor = (a) => {
    if (!a) return 0;
    let id = authorToIdx.get(a);
    if (id === undefined) {
      id = authorsNorm.length;
      authorsNorm.push(normalizeSimple(a));
      authorToIdx.set(a, id);
    }
    return id;
  };

  const dense = maxDocId <= Math.max(rowCount * 4, 200000);
  const kindCode = dense ? new Uint8Array(maxDocId + 1) : null;
  const workIdx = dense ? new Int32Array(maxDocId + 1) : null;
  const authorIdx = dense ? new Int32Array(maxDocId + 1) : null;
  const sparseMap = dense ? null : new Map();

  const rows = idx.db.prepare('SELECT doc_id, kind, work_id, author FROM search_docs').all();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const docId = r.doc_id;
    const kc = DB_KIND_TO_CODE[r.kind] || 1;
    const wi = internWork(r.work_id);
    const ai = internAuthor(r.author);
    if (dense) {
      kindCode[docId] = kc;
      workIdx[docId] = wi;
      authorIdx[docId] = ai;
    } else {
      sparseMap.set(docId, { kc, wi, ai });
    }
  }

  // The guide is about the app: what is found in it stands after what is found in your own.
  const guide = idx.db.prepare(`SELECT id FROM works WHERE instr(meta_json, '"guide":"') > 0`).get();

  const cache = {
    guideIdx: (guide && workIdToIdx.get(guide.id)) || 0,
    db: idx.db,
    revision: rev,
    dense,
    maxDocId,
    kindCode,
    workIdx,
    authorIdx,
    sparseMap,
    workIdToIdx,
    workIds,
    authorsNorm,
  };
  idx._searchMetaCache = cache;
  if (roKey) {
    readOnlyMetaCache.set(roKey, { ...cache, db: null });
    if (readOnlyMetaCache.size > 4) readOnlyMetaCache.delete(readOnlyMetaCache.keys().next().value);
  }
  return cache;
}

async function readChaptersParallel(idx, textIds) {
  const uniqueIds = [...new Set(textIds.filter(Boolean))];
  const map = new Map();
  if (uniqueIds.length === 0) return map;

  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = idx.db
    .prepare(
      `SELECT id, dir_name, file_name FROM texts
       WHERE id IN (${placeholders})
       ORDER BY dir_name ASC`
    )
    .all(...uniqueIds);

  // Keep the first dir_name match per text id (same deterministic rule as getTextById)
  const byId = new Map();
  for (const r of rows) {
    if (!byId.has(r.id)) byId.set(r.id, r);
  }

  await Promise.all(
    [...byId.values()].map(async (tRow) => {
      const filePath = path.join(idx.archiveDir, 'books', tRow.dir_name, 'text', tRow.file_name);
      try {
        const raw = JSON.parse(await fsp.readFile(filePath, 'utf8'));
        const blocks = Array.isArray(raw && raw.blocks)
          ? raw.blocks.map((b, bi) => {
              const bn = typeof b?.n === 'number' && Number.isFinite(b.n) ? b.n : bi + 1;
              return { ...b, n: bn, id: (b && typeof b.id === 'string' && b.id) || `${tRow.id}:${bn}` };
            })
          : [];
        const footnotes = Array.isArray(raw && raw.footnotes)
          ? raw.footnotes.map((fn, fi) => ({
              ...fn,
              id: (fn && typeof fn.id === 'string' && fn.id) || `${tRow.id}:fn${fi + 1}`,
            }))
          : [];
        map.set(tRow.id, { blocks, footnotes });
      } catch {
        map.set(tRow.id, null);
      }
    })
  );

  return map;
}

/** What a book says of itself, piece by piece: your note about it, what it is about, passages of it, and who wrote it. */
function wordsAbout(idx, row) {
  let work = null;
  try {
    work = JSON.parse(idx.db.prepare('SELECT meta_json FROM works WHERE id = ? LIMIT 1').get(row.entity_id)?.meta_json || 'null');
  } catch {
    // Its name is still there.
  }
  const words = (list) => list.filter((s) => typeof s === 'string' && s.trim());
  const subjects = words(work?.subjects || []).map((s) => s.replace(/\s+--\s+/g, ', ')); // a library writes “Whales -- Fiction”
  return [...words([work?.note]), ...subjects, ...words([...(work?.passages || []).map((p) => p?.text), row.author])];
}

function chapterBlockFrac(blocks, blockId, startOffset = 0, chapterIndex = 0) {
  if (!Array.isArray(blocks) || !blocks.length || !blockId) return { bi: -1, frac: null };
  const headWeight = chapterIndex === 0 ? 700 : 420;
  let total = headWeight;
  let bi = -1;
  let atWeight = 0;
  const off = Math.max(0, Number(startOffset) || 0);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b || b.duplicateTitle) continue;
    const len = blockPlainText(b).length;
    let w;
    if (b.kind === 'h') w = Math.max(180, len);
    else if (b.picture || b.kind === 'fig' || b.kind === 'pdf-page') w = 650;
    else if (Array.isArray(b.lines)) w = Math.max(80, b.lines.length * 55);
    else w = Math.max(1, len);
    if (bi < 0 && b.id === blockId) {
      bi = i;
      const charFrac = len > 0 ? Math.max(0, Math.min(1, off / len)) : 0;
      atWeight = total + w * charFrac;
    }
    total += w;
  }
  return { bi, frac: bi >= 0 && total > 0 ? Number((atWeight / total).toFixed(6)) : null };
}

/** Resolve which cached found heading covers `(textId, blockId)` for a book with synthetic page-range/single-entry contents. */
function foundHeadingForHit(idx, workId, textId, blockId, blocks = null, cache = null, startOffset = 0) {
  if (!idx?.db || !workId || !textId) return null;
  let info = cache?.get(workId);
  if (info === undefined) {
    let headings = null;
    if (typeof idx.getBookHeadings === 'function') {
      headings = idx.getBookHeadings(workId);
    } else {
      try {
        const row = idx.db
          .prepare('SELECT headings_json FROM book_headings WHERE work_id = ? ORDER BY dir_name ASC LIMIT 1')
          .get(workId);
        if (row?.headings_json) headings = JSON.parse(row.headings_json);
      } catch {
        headings = null;
      }
    }
    if (!Array.isArray(headings) || !headings.length) {
      info = null;
    } else {
      const textRows = idx.db
        .prepare('SELECT id, title, short FROM texts WHERE work_id = ? ORDER BY seq ASC, file_name ASC')
        .all(workId);
      const textOrder = new Map(textRows.map((r, i) => [r.id, i]));
      let lastHti = -1;
      for (const hd of headings) {
        const hti = textOrder.get(hd.textId);
        if (hti != null && hti > lastHti) lastHti = hti;
      }
      info = { headings, textRows, textOrder, lastHti };
    }
    cache?.set(workId, info);
  }
  if (!info) return null;
  const { headings, textRows, textOrder, lastHti } = info;
  const ti = textOrder.get(textId);
  if (ti == null) return null;
  const curText = textRows[ti];
  const storedTitle = String(curText?.title || curText?.short || '').trim();
  if (lastHti >= 0 && ti > lastHti && storedTitle && !isPageRangeTitle(storedTitle)) return null;
  let { bi, frac } = chapterBlockFrac(blocks, blockId, startOffset, ti);
  if (bi < 0 && blockId) {
    const m = /:b?(\d+)$/i.exec(String(blockId));
    if (m) bi = Math.max(0, Number(m[1]) - 1);
  }
  let best = null;
  for (const hd of headings) {
    const hti = textOrder.get(hd.textId);
    if (hti == null) continue;
    if (hti < ti || (hti === ti && (bi < 0 ? hd.blockIndex === 0 : hd.blockIndex <= bi))) {
      best = hd;
    } else if (hti > ti) {
      break;
    }
  }
  return best ? { heading: best, frac: frac != null ? frac : (best.textId === textId ? best.frac : null) } : null;
}

/** One find as it is told. `near`: the paragraph that nearly says it, where it is known. `lacking` is given those whose passage has not all that their chapter has. */
function hydrateHit(row, parsed, chapterMap, idx, near = null, lacking = null, headingCache = null) {
  const publicKind = DB_TO_PUBLIC_KIND[row.kind] || 'passage';
  const hit = {
    kind: publicKind,
    id: row.entity_id,
    title: row.title || row.entity_id,
  };
  if (row.subtitle) hit.subtitle = row.subtitle;
  if (row.work_id) hit.workId = row.work_id;
  if (row.text_id) hit.textId = row.text_id;
  if (row.author && (row.kind === 'book' || row.kind === 'note')) hit.author = row.author;
  if (row.author && (row.kind === 'agent' || row.kind === 'summons')) hit.agent = row.author;
  if (row.date) hit.date = row.date;

  if (row.kind === 'note-doc') {
    hit.subkind = 'note-doc';
    hit.relPath = row.entity_id.startsWith('note:') ? row.entity_id.slice(5) : row.entity_id;
    hit.folder = row.subtitle || '';
  }

  let matchText = row.content || '';
  let ranges = [];

  if (near) {
    hit.block = hit.blockId = near.block;
    matchText = near.text;
    ranges = findMatchRangesInText(matchText, parsed);
  } else if (row.kind === 'book' && row.text_id) {
    const chBody = chapterMap.get(row.text_id);
    if (chBody) {
      const bestBlk = pickBestBlockInChapter(chBody.blocks, chBody.footnotes, parsed);
      if (bestBlk) {
        hit.block = bestBlk.blockId;
        hit.blockId = bestBlk.blockId;
        matchText = bestBlk.text;
        ranges = bestBlk.ranges;
        if (bestBlk.lacks) lacking?.add(hit);
      } else {
        if (chBody.blocks.length > 0) {
          hit.block = chBody.blocks[0].id;
          hit.blockId = chBody.blocks[0].id;
          matchText = blockPlainText(chBody.blocks[0]);
        }
        for (const fallbackField of [row.title, row.subtitle, row.author]) {
          if (!fallbackField) continue;
          const fallbackRanges = findMatchRangesInText(fallbackField, parsed);
          if (fallbackRanges.length > 0) {
            matchText = fallbackField;
            ranges = fallbackRanges;
            break;
          }
        }
      }
    }
  } else if (row.kind === 'book') {
    let best = 0;
    matchText = row.title || '';
    for (const text of [...wordsAbout(idx, row), matchText]) {
      const met = new Set(), found = findMatchRangesInText(text || '', parsed, met), score = found.length ? weigh(found, met) : 0;
      if (score > best) [best, matchText, ranges] = [score, text, found];
    }
  } else if (row.kind === 'manuscript' && row.text_id) {
    const paragraphs = splitParagraphs(row.content || '');
    let bestPara = null;
    for (let pi = 0; pi < paragraphs.length; pi++) {
      const pText = paragraphs[pi];
      const met = new Set();
      const pRanges = findMatchRangesInText(pText, parsed, met);
      if (pRanges.length === 0) continue;
      const score = weigh(pRanges, met);
      if (!bestPara || score > bestPara.score) {
        bestPara = { blockId: `${row.text_id}:${pi + 1}`, text: pText, ranges: pRanges, score };
      }
    }
    if (bestPara) {
      if (row.block_id === 'plan') {
        hit.block = 'plan';
        hit.blockId = 'plan';
      } else {
        hit.block = bestPara.blockId;
        hit.blockId = bestPara.blockId;
      }
      matchText = bestPara.text;
      ranges = bestPara.ranges;
    } else {
      if (row.block_id === 'plan') {
        hit.block = 'plan';
        hit.blockId = 'plan';
      }
      ranges = findMatchRangesInText(matchText, parsed);
      if (ranges.length === 0 && row.title) {
        const titleRanges = findMatchRangesInText(row.title, parsed);
        if (titleRanges.length > 0) {
          matchText = row.title;
          ranges = titleRanges;
        }
      }
    }
  } else {
    if (row.block_id) {
      hit.block = row.block_id;
      hit.blockId = row.block_id;
    }
    ranges = findMatchRangesInText(matchText, parsed);
    if (ranges.length === 0 && row.title) {
      const titleRanges = findMatchRangesInText(row.title, parsed);
      if (titleRanges.length > 0) {
        matchText = row.title;
        ranges = titleRanges;
      }
    }
  }

  // The words as typed, where they stand so, or else where those that tell are closest together.
  const best = ranges.length > 1 && !ranges.some((r) => r.asTyped) && bestIn(fold(matchText), termsOf(parsed.raw));
  const main = ranges.find((r) => r.asTyped) || (best && ranges.find((r) => r.start <= best[0] && best[0] < r.end)) || ranges.find((r) => !r.small) || ranges[0];
  if (main) {
    hit.start = main.start;
    hit.end = main.end;
    if (row.kind === 'note-doc') {
      hit.line = lineNumberAtOffset(matchText, main.start);
    }
  } else {
    hit.start = 0;
    hit.end = 0;
  }

  const { snippet, snippetHtml } = buildSnippet(matchText, ranges, main);
  hit.snippet = snippet;
  hit.snippetHtml = snippetHtml;
  if (row.kind === 'book' && row.work_id && row.text_id) {
    const chBody = chapterMap.get(row.text_id);
    const resolved = foundHeadingForHit(idx, row.work_id, row.text_id, hit.blockId || hit.block, chBody?.blocks || null, headingCache, hit.start);
    if (resolved) {
      const disp = displayHeadingTitle(resolved.heading.title);
      hit.subtitle = disp;
      hit.foundHeading = disp;
      if (resolved.frac != null) hit.frac = resolved.frac;
      if (resolved.heading.pageLabel && resolved.heading.textId === row.text_id) hit.pageLabel = resolved.heading.pageLabel;
    } else if (Array.isArray(chBody?.blocks) && chBody.blocks.length && (hit.blockId || hit.block)) {
      const bid = hit.blockId || hit.block;
      const chIndex = headingCache?.get(row.work_id)?.textOrder?.get(row.text_id) ?? (chBody?.seq > 1 ? chBody.seq - 1 : 0);
      const { frac } = chapterBlockFrac(chBody.blocks, bid, hit.start, chIndex);
      if (frac != null) hit.frac = frac;
    }
  }
  hit.open = buildOpenRoute(hit);
  return hit;
}

/** What says it so (`fts`): in its text, or, if it is no chapter of a book, in its name. */
function saidSo(idx, fts, kindOf) {
  if (!fts) return new Set();
  try {
    const having = (columns) => idx.db.prepare('SELECT rowid FROM search_fts WHERE search_fts MATCH ?').all(`{${columns}} : (${fts})`).map((r) => r.rowid);
    return new Set([...having('content'), ...having('content title').filter((id) => kindOf(id) !== 1)]);
  } catch {
    return new Set();
  }
}

async function searchInReadingOrder(idx, parsed, { workId, manuscriptId, allowedKindCodes, authorFilter, limit, offset }) {
  const targetWorkId = manuscriptId || workId;
  const msRow = idx.db
    .prepare('SELECT id, title, dir_name FROM manuscripts WHERE id = ? ORDER BY dir_name ASC LIMIT 1')
    .get(targetWorkId);
  const isManuscript = Boolean(manuscriptId) || Boolean(msRow);
  const allHits = [];

  const scanAllCjk = CJK_RE.test(parsed.raw);

  if (isManuscript) {
    const allowMs = !allowedKindCodes || allowedKindCodes.has(DB_KIND_TO_CODE.manuscript);
    if (msRow && allowMs && !authorFilter) {
      let matchedTextIds;
      if (scanAllCjk) {
        matchedTextIds = null;
      } else {
        try {
          matchedTextIds = new Set(
            idx.db
              .prepare(
                `SELECT d.text_id FROM search_fts
                 JOIN search_docs d ON d.doc_id = search_fts.rowid
                 WHERE search_fts MATCH ? AND d.kind = 'manuscript' AND d.work_id = ? AND d.text_id IS NOT NULL`
              )
              .all(parsed.ftsMatch, msRow.id)
              .map((r) => r.text_id)
          );
        } catch {
          matchedTextIds = new Set();
        }
      }

      if (matchedTextIds === null || matchedTextIds.size > 0) {
        const chRows = idx.db
          .prepare('SELECT id, title, raw_text, seq FROM manuscript_chapters WHERE dir_name = ? ORDER BY seq ASC')
          .all(msRow.dir_name);
        for (const ch of chRows) {
          if (matchedTextIds !== null && !matchedTextIds.has(ch.id)) continue;
          const paragraphs = splitParagraphs(ch.raw_text || '');
          for (let pi = 0; pi < paragraphs.length; pi++) {
            const para = paragraphs[pi];
            const ranges = findMatchRangesInText(para, parsed);
            for (const r of ranges) {
              const blockId = `${ch.id}:${pi + 1}`;
              const { snippet, snippetHtml } = buildSnippet(para, ranges, r);
              allHits.push({
                kind: 'manuscript',
                id: ch.id,
                workId: msRow.id,
                textId: ch.id,
                block: blockId,
                blockId,
                title: `${msRow.title} · ${ch.title}`,
                subtitle: ch.title,
                start: r.start,
                end: r.end,
                snippet,
                snippetHtml,
                open: `#studio/${ch.id}`,
              });
            }
          }
        }
      }
    }
    const counts = emptyCounts();
    counts.manuscript = allHits.length;
    return {
      total: allHits.length,
      counts,
      hits: allHits.slice(offset, offset + limit),
    };
  }

  const wRow = idx.db
    .prepare('SELECT id, dir_name, short, author FROM works WHERE id = ? ORDER BY dir_name ASC LIMIT 1')
    .get(targetWorkId);
  const allowBook = !allowedKindCodes || allowedKindCodes.has(DB_KIND_TO_CODE.book);
  const authorOk = !authorFilter || (wRow && normalizeSimple(wRow.author || '').includes(authorFilter));
  if (wRow && allowBook && authorOk) {
    let matchedTextIds;
    if (scanAllCjk) {
      matchedTextIds = null;
    } else {
      try {
        matchedTextIds = new Set(
          idx.db
            .prepare(
              `SELECT d.text_id FROM search_fts
               JOIN search_docs d ON d.doc_id = search_fts.rowid
               WHERE search_fts MATCH ? AND d.kind = 'book' AND d.work_id = ? AND d.text_id IS NOT NULL`
            )
            .all(parsed.ftsMatch, wRow.id)
            .map((r) => r.text_id)
        );
      } catch {
        matchedTextIds = new Set();
      }
    }

    if (matchedTextIds === null || matchedTextIds.size > 0) {
      const chRows = idx.db
        .prepare('SELECT id, dir_name, file_name, short, title, seq FROM texts WHERE dir_name = ? ORDER BY seq ASC')
        .all(wRow.dir_name)
        .filter((ch) => matchedTextIds === null || matchedTextIds.has(ch.id));

      const chapterMap = await readChaptersParallel(
        idx,
        chRows.map((ch) => ch.id)
      );

      const headingCache = new Map();
      for (const ch of chRows) {
        const body = chapterMap.get(ch.id);
        if (!body) continue;
        for (const b of body.blocks) {
          const txt = blockPlainText(b);
          if (!txt) continue;
          const ranges = findMatchRangesInText(txt, parsed);
          if (!ranges.length) continue;
          const resolved = foundHeadingForHit(idx, wRow.id, ch.id, b.id, body.blocks, headingCache);
          const foundDisp = resolved ? displayHeadingTitle(resolved.heading.title) : '';
          const sub = foundDisp || ch.title;
          for (const r of ranges) {
            const { snippet, snippetHtml } = buildSnippet(txt, ranges, r);
            allHits.push({
              kind: 'passage',
              id: b.id,
              workId: wRow.id,
              textId: ch.id,
              block: b.id,
              blockId: b.id,
              author: wRow.author,
              title: `${wRow.short} · ${foundDisp || ch.short}`,
              subtitle: sub,
              ...(resolved ? { foundHeading: resolved.heading.title, ...(resolved.frac != null ? { frac: resolved.frac } : {}), ...(resolved.heading.pageLabel ? { pageLabel: resolved.heading.pageLabel } : {}) } : {}),
              start: r.start,
              end: r.end,
              snippet,
              snippetHtml,
              open: `#reader/${ch.id}?at=${b.id}`,
            });
          }
        }
        for (const fn of body.footnotes) {
          const txt = Array.isArray(fn.paragraphs) ? fn.paragraphs.join('\n\n') : '';
          if (!txt) continue;
          const ranges = findMatchRangesInText(txt, parsed);
          if (!ranges.length) continue;
          const resolved = foundHeadingForHit(idx, wRow.id, ch.id, fn.block, body.blocks, headingCache);
          const foundDisp = resolved ? displayHeadingTitle(resolved.heading.title) : '';
          const sub = foundDisp || ch.title;
          for (const r of ranges) {
            const { snippet, snippetHtml } = buildSnippet(txt, ranges, r);
            allHits.push({
              kind: 'passage',
              id: fn.id,
              workId: wRow.id,
              textId: ch.id,
              block: fn.id,
              blockId: fn.id,
              author: wRow.author,
              title: `${wRow.short} · ${foundDisp || ch.short}`,
              subtitle: sub,
              ...(resolved ? { foundHeading: resolved.heading.title, ...(resolved.frac != null ? { frac: resolved.frac } : {}), ...(resolved.heading.pageLabel ? { pageLabel: resolved.heading.pageLabel } : {}) } : {}),
              start: r.start,
              end: r.end,
              snippet,
              snippetHtml,
              open: `#reader/${ch.id}?at=${fn.id}`,
            });
          }
        }
      }
    }
  }

  const counts = emptyCounts();
  counts.passage = allHits.length;
  return {
    total: allHits.length,
    counts,
    hits: allHits.slice(offset, offset + limit),
  };
}

/** The chapters whose book's title or author has a typed word, while neither their own words nor a title of their
    own has any that tells. A title page, called as the book is, has no title of its own. */
function namedOnly(idx, parsed) {
  const token = (p, words) => forIndex(words, p.prefix);
  const all = [...parsed.phrases.map((p) => ({ said: token(p, p.one || p.words.join(' ')), common: p.words.length === 1 && COMMON.has(p.words[0]), one: { phrases: [p], terms: [] } })), ...parsed.terms.map((t) => ({ said: token(t, t.word), common: COMMON.has(t.word), one: { phrases: [], terms: [t] } }))];
  // "of" or "the" in a chapter says nothing about it, unless nothing else was typed.
  const telling = all.some((w) => !w.common) ? all.filter((w) => !w.common) : all;
  try {
    // CROSS JOIN: the text index first, or every chapter of the library is asked about one by one.
    const named = idx.db.prepare(`SELECT d.doc_id, d.title, d.subtitle, d.author FROM search_fts CROSS JOIN search_docs d ON d.doc_id = search_fts.rowid
      WHERE search_fts MATCH ? AND d.kind = 'book' AND d.text_id IS NOT NULL`).all(`{title author} : (${all.map((w) => w.said).join(' OR ')})`);
    if (!named.length) return new Set();
    const said = new Set(idx.db.prepare('SELECT rowid FROM search_fts WHERE search_fts MATCH ?').all(`{content} : (${telling.map((w) => w.said).join(' OR ')})`).map((r) => r.rowid));
    // Its own name counts where it has a word that the book's title and author do not.
    const has = (text, one) => findMatchRangesInText(text, one).length > 0;
    const itsOwn = (r) => telling.some((w) => has(r.subtitle || '', w.one) && !has(`${String(r.title).split(' · ')[0]} ${r.author || ''}`, w.one));
    return new Set(named.filter((r) => !said.has(r.doc_id) && !itsOwn(r)).map((r) => r.doc_id));
  } catch {
    return new Set();
  }
}

const NEAREST = 40; // chapters that are read to find those that nearly say it
/** Which of the words stand in the names of chapters: { docId: [whether, …] }. The names are read once while the archive stays as it is. */
function chapterNames(idx, words) {
  const revision = idx.getRevision(), had = idx._chapterNames;
  const all = had?.db === idx.db && had.revision === revision ? had.all : idx.db.prepare('SELECT id, title FROM texts').all().map((t) => [t.id, fold(t.title || '')]);
  idx._chapterNames = { db: idx.db, revision, all };
  const named = new Map();
  for (const [id, name] of all) { const has = words.map((w) => { w.rx.lastIndex = 0; return w.rx.test(name); }); if (has.includes(true)) named.set(id, has); }
  const ids = [...named.keys()].slice(0, 2000), of = new Map();
  if (ids.length) for (const r of idx.db.prepare(`SELECT doc_id, text_id FROM search_docs WHERE kind = 'book' AND text_id IN (${ids.map(() => '?').join(',')})`).all(...ids)) of.set(r.doc_id, named.get(r.text_id));
  return of;
}
/** A word of `loosely` as FTS5 is asked for it. */
const anyEnding = (w) => anyForm(w.forms);
/**
 * The chapters that answer what was typed as a question, though not each of its words is in them: "what does Thoreau say
 * about clothes". Best first, { docId: { at, text, block } }; `known` is false when some word stands nowhere in the archive.
 */
async function nearestChapters(idx, typed, meta, allowed) {
  const words = loosely(typed), none = { rows: new Map(), known: false };
  if (!words) return none;
  const having = idx.db.prepare('SELECT rowid FROM search_fts WHERE search_fts MATCH ?'), docs = (expr) => new Set(having.all(expr).map((r) => r.rowid)), sets = words.map((w) => docs(anyEnding(w)));
  const known = sets.every((s) => s.size > 0), kindOf = (id) => (meta.dense ? meta.kindCode[id] : meta.sparseMap.get(id)?.kc);
  const all = idx.db.prepare('SELECT COUNT(*) AS n FROM search_docs').get().n, tale = telltale(words, sets.map((s) => s.size), all);
  none.told = { counts: sets.map((s) => s.size), all };
  if (!tale) return { ...none, known };
  const held = new Map(), names = chapterNames(idx, words); // the text index has not what a chapter is called: one that is called so is read before others
  for (const set of [...sets, names.keys()]) for (const id of set) if (!held.has(id) && kindOf(id) === 1 && allowed(id)) {
    const has = sets.map((s, i) => s.has(id) || Boolean(names.get(id)?.[i]));
    if (enough(tale, has)) held.set(id, has.reduce((n, is, i) => n + (is ? tale.weight[i] * (names.get(id)?.[i] ? 1.5 : 1) : 0), 0));
  }
  if (!held.size) return { ...none, known };
  const rank = new Map(), heaviest = [...held.values()].sort((a, b) => b - a)[Math.min(held.size, NEAREST) - 1];
  // As many as are read, or fewer: the order among the rest is not asked for.
  if (held.size > NEAREST) idx.db.prepare('SELECT rowid FROM search_fts WHERE search_fts MATCH ? ORDER BY bm25(search_fts, 4.0, 2.0, 1.0), rowid').all(words.map(anyEnding).join(' OR ')).forEach((r, i) => rank.set(r.rowid, i));
  const some = [...held].filter(([, w]) => w >= heaviest).sort((a, b) => b[1] - a[1] || rank.get(a[0]) - rank.get(b[0]) || a[0] - b[0]).slice(0, NEAREST).map(([id]) => id);
  const rows = idx.db.prepare(`SELECT doc_id, text_id, title, subtitle, author FROM search_docs WHERE text_id IS NOT NULL AND doc_id IN (${some.map(() => '?').join(',')})`).all(...some);
  idx.checkCancelled?.();
  const bodies = await readChaptersParallel(idx, rows.map((r) => r.text_id)), found = [];
  idx.checkCancelled?.();
  for (const r of rows) {
    const body = bodies.get(r.text_id); if (!body) continue;
    const parts = [...body.blocks.map((b) => ({ block: b.id, text: blockPlainText(b) })), ...body.footnotes.map((f) => ({ block: f.id, text: Array.isArray(f.paragraphs) ? f.paragraphs.join('\n\n') : '' }))];
    const best = nearly(tale, fold(`${r.title} ${r.subtitle || ''} ${r.author || ''}`), parts.map((p) => fold(p.text)));
    if (best && best.at >= 0) found.push([r.doc_id, { ...parts[best.at], score: best.score }]);
  }
  return { rows: new Map(found.sort((a, b) => b[1].score - a[1].score || a[0] - b[0])), known, words, told: none.told };
}

/** How often a text says it: as often as the rarest of its words, and not at all when one of them is missing. */
function timesIn(folded, terms) {
  let least = Infinity;
  for (const t of terms) { let n = 0; for (let i = seek(folded, t); i >= 0 && n < 50; i = seek(folded, t, i + t.s.length)) n++; if (!n) return 0; least = Math.min(least, n); }
  return terms.length ? least : 0;
}
/**
 * Where in one book the words stand: every paragraph that has them all, or, when none has, that has one that tells.
 * at: [part of the book before it (0 to 1), paragraph, which chapter, how often], in the order of the book;
 * chapters: [where it begins, chapter, title].
 */
export async function placesIn(archiveDir, workId, q) {
  const parsed = parseSearchQuery(q), terms = termsOf(String(q || '').slice(0, MAX_QUERY_CHARS)), none = { at: [], chapters: [] };
  if (parsed.empty || !terms.length) return none;
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const book = idx.db.prepare('SELECT id, dir_name FROM works WHERE id = ? ORDER BY dir_name ASC LIMIT 1').get(workId); if (!book) return none;
    const all = idx.db.prepare('SELECT id, title, label, words, chars FROM texts WHERE dir_name = ? ORDER BY seq ASC').all(book.dir_name);
    const tell = telling(terms), asked = CJK_RE.test(parsed.raw) || /[ßæœ]/i.test(parsed.raw) ? null /* the index keeps these letters, and here they are read as plain ones: every chapter is read */ : [...new Set(tell.flatMap((t) => tokenizeWords(t.s)))].map((w) => forIndex(w, true)).join(' OR ');
    let said = null;
    if (asked) try { said = new Set(idx.db.prepare(`SELECT d.text_id FROM search_fts JOIN search_docs d ON d.doc_id = search_fts.rowid WHERE search_fts MATCH ? AND d.kind = 'book' AND d.work_id = ? AND d.text_id IS NOT NULL`).all(`{content} : (${asked})`, book.id).map((r) => r.text_id)); } catch { said = null; }
    const bodies = await readChaptersParallel(idx, all.map((c) => c.id).filter((id) => !said || said.has(id)));
    const size = all.map((c) => Math.max(1, c.chars || c.words * 6)), whole = size.reduce((a, b) => a + b, 0), found = [[], []]; let before = 0;
    const chapters = all.map((c, i) => { const from = before / whole; before += size[i]; return [+from.toFixed(5), c.id, c.title || c.label || '']; });
    all.forEach((c, i) => {
      const blocks = (bodies.get(c.id)?.blocks || []).map((b) => ({ id: b.id, text: blockPlainText(b) })), long = Math.max(1, blocks.reduce((n, b) => n + b.text.length + 1, 0)); let past = 0;
      for (const b of blocks) {
        const text = fold(b.text), at = () => +(chapters[i][0] + ((past + Math.max(0, Math.min(...tell.map((t) => seek(text, t)).filter((x) => x >= 0)))) / long) * (size[i] / whole)).toFixed(5), n = timesIn(text, terms);
        if (n) found[0].push([at(), b.id, i, n]); else if (!found[0].length && terms.length > 1 && tell.some((t) => seek(text, t) >= 0)) found[1].push([at(), b.id, i, 1]);
        past += b.text.length + 1;
      }
    });
    return { at: found[0].length ? found[0] : found[1], chapters };
  });
}

// The writer's passage page contains only books. Other kinds contribute
// counts, never note text or permission badges. Temporary holds on notes
// belong to agent access, which always goes through findPassages below.
async function passageRules(dir) {
  try {
    const { getExclusions } = await import('./memory/privacy.mjs');
    const { items, allow } = await getExclusions(dir);
    return JSON.stringify([items, allow]);
  } catch {
    return '';
  }
}

/**
 * Full-text search over books, notes, manuscripts, memories, linked notes, agent memory, and agent replies.
 */
export async function searchArchive(archiveDir, opts = {}, snapshot = null) {
  const t0 = performance.now();
  const parsed = parseSearchQuery(opts.q);

  if (parsed.empty) {
    return {
      query: '',
      total: 0,
      tookMs: Math.round((performance.now() - t0) * 100) / 100,
      counts: emptyCounts(),
      hits: [],
    };
  }

  const order = String(opts.order || 'relevance').toLowerCase() === 'reading' ? 'reading' : 'relevance';
  const workId = typeof opts.workId === 'string' && opts.workId.trim()
    ? opts.workId.trim()
    : (typeof opts.work === 'string' && opts.work.trim() ? opts.work.trim() : null);
  const manuscriptId = typeof opts.manuscript === 'string' && opts.manuscript.trim()
    ? opts.manuscript.trim()
    : null;
  const authorFilter = typeof opts.author === 'string' && opts.author.trim()
    ? normalizeSimple(opts.author.trim())
    : null;
  const only = opts.kind === 'plan' ? "ref_key >= 'ms-plan:' AND ref_key < 'ms-plan;'" : ''; // the plans of chapters alone: a few pages, by their keys
  const allowedKindCodes = normalizeKindCodes(only ? 'manuscript' : opts.kind);

  const maxLim = order === 'reading' ? MAX_READING_LIMIT : MAX_LIMIT;
  const defLim = order === 'reading' ? DEFAULT_READING_LIMIT : DEFAULT_LIMIT;
  const rawLimit = Number(opts.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(maxLim, Math.trunc(rawLimit)) : defLim;
  const rawOffset = Number(opts.offset);
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.trunc(rawOffset) : 0;

  const rank = async idx => {
    if (order === 'reading' && (workId || manuscriptId)) {
      const res = await searchInReadingOrder(idx, parsed, {
        workId,
        manuscriptId,
        allowedKindCodes,
        authorFilter,
        limit,
        offset,
      });
      return {
        query: parsed.raw,
        total: res.total,
        tookMs: Math.round((performance.now() - t0) * 100) / 100,
        counts: res.counts,
        hits: res.hits,
      };
    }

    const meta = getSearchMetaCache(idx);
    idx.checkCancelled?.();

    const scopeWorkId = manuscriptId || workId;
    let scopeWorkIdx = -1;
    if (scopeWorkId) {
      const wi = meta.workIdToIdx.get(scopeWorkId);
      if (wi === undefined) {
        return {
          query: parsed.raw,
          total: 0,
          tookMs: Math.round((performance.now() - t0) * 100) / 100,
          counts: emptyCounts(),
          hits: [],
        };
      }
      scopeWorkIdx = wi;
    }

    let authorAllowed = null;
    if (authorFilter) {
      authorAllowed = new Uint8Array(meta.authorsNorm.length);
      let any = false;
      for (let i = 1; i < meta.authorsNorm.length; i++) {
        if (meta.authorsNorm[i].includes(authorFilter)) {
          authorAllowed[i] = 1;
          any = true;
        }
      }
      if (!any) {
        return {
          query: parsed.raw,
          total: 0,
          tookMs: Math.round((performance.now() - t0) * 100) / 100,
          counts: emptyCounts(),
          hits: [],
        };
      }
    }

    // Single pure-FTS5 query (no join into large search_docs table)
    let ftsRows;
    try {
      ftsRows = idx.db
        .prepare(
          `SELECT rowid AS doc_id, bm25(search_fts, 6.0, 2.5, 1.0) AS rank
           FROM search_fts
           WHERE search_fts MATCH ?${only && ` AND rowid IN (SELECT doc_id FROM search_docs WHERE ${only})`}
           ORDER BY rank ASC, rowid ASC`
        )
        .all(parsed.ftsMatch);
    } catch {
      return {
        query: parsed.raw,
        total: 0,
        tookMs: Math.round((performance.now() - t0) * 100) / 100,
        counts: emptyCounts(),
        hits: [],
      };
    }

    idx.checkCancelled?.();
    // For CJK/Japanese queries, always merge substring matches across CJK-bearing documents
    // (including full book chapters past the 520-char search_docs excerpt) so an exact hit
    // in one kind never hides unspaced substring hits anywhere in the archive.
    if (CJK_RE.test(parsed.raw)) {
      try {
        const cjkRows = idx.db
          .prepare('SELECT doc_id, kind, text_id, title, author, content FROM search_docs WHERE has_cjk = 1' + (only && ' AND ' + only) + ' ORDER BY doc_id ASC')
          .all();
        if (cjkRows.length > 0) {
          const seen = new Set(ftsRows.map((r) => r.doc_id));
          const bookCjkCandidates = [];
          for (const row of cjkRows) {
            if (seen.has(row.doc_id)) continue;
            const quickText = `${row.title || ''}\n${row.author || ''}\n${row.content || ''}`;
            if (textMatchesAllParsed(quickText, parsed)) {
              seen.add(row.doc_id);
              ftsRows.push({ doc_id: row.doc_id, rank: 0 });
            } else if (row.kind === 'book' && row.text_id) {
              bookCjkCandidates.push(row);
            }
          }
          if (bookCjkCandidates.length > 0) {
            const cjkChapterMap = await readChaptersParallel(
              idx,
              bookCjkCandidates.map((r) => r.text_id)
            );
            for (const row of bookCjkCandidates) {
              const body = cjkChapterMap.get(row.text_id);
              if (!body) continue;
              const parts = [row.title || '', row.author || ''];
              for (const b of body.blocks) {
                const txt = blockPlainText(b);
                if (txt) parts.push(txt);
              }
              for (const fn of body.footnotes) {
                const txt = Array.isArray(fn.paragraphs)
                  ? fn.paragraphs.join('\n')
                  : (typeof fn.text === 'string' ? fn.text : '');
                if (txt) parts.push(txt);
              }
              if (textMatchesAllParsed(parts.join('\n'), parsed)) {
                seen.add(row.doc_id);
                ftsRows.push({ doc_id: row.doc_id, rank: 0 });
              }
            }
          }
        }
      } catch {
        // ignore CJK scan failure
      }
    }

    // A chapter that has what you typed only in its book's title or author is not a passage that says it.
    const onlyNamed = workId || CJK_RE.test(parsed.raw) ? new Set() : namedOnly(idx, parsed); // within one book, its name hides nothing

    const counts = emptyCounts();
    let total = 0;
    const candidates = [];
    const deepIds = [];

    const { dense, maxDocId, kindCode, workIdx, authorIdx, sparseMap, guideIdx } = meta;
    const inGuide = (id) => guideIdx > 0 && (dense ? workIdx[id] : sparseMap.get(id)?.wi) === guideIdx;
    if (guideIdx) ftsRows = [...ftsRows.filter((r) => !inGuide(r.doc_id)), ...ftsRows.filter((r) => inGuide(r.doc_id))];

    // The words to the letter come before those where the last of them is only the beginning of a longer one, and in each half
    // the words in a row before those that are close together, and these before the same words scattered about, each part in
    // the order of its rank (HOW of ui/js/match.js, which says the same of what the page holds).
    const kindOf = (id) => (dense ? kindCode[id] : sparseMap.get(id)?.kc), one = parsed.phrases.length + parsed.terms.length < 2;
    // After the words in a row come the chapters that answer it as a question, whether or not they have each of its words.
    const near = opts.near && !scopeWorkId && (!allowedKindCodes || allowedKindCodes.has(1))
      ? await nearestChapters(idx, opts.near, meta, (id) => !inGuide(id) && (!authorAllowed || authorAllowed[dense ? authorIdx[id] : sparseMap.get(id)?.ai])) : null;
    let nearest = null;
    if (near?.rows.size) {
      const found = new Set(ftsRows.map((r) => r.doc_id)), nearFirst = [...near.rows.keys()], of = new Map(nearFirst.map((id, i) => [id, i]));
      for (const id of nearFirst) { onlyNamed.delete(id); if (!found.has(id)) ftsRows.push({ doc_id: id, rank: 0 }); }
      ftsRows = [...ftsRows].sort((a, b) => (of.get(a.doc_id) ?? Infinity) - (of.get(b.doc_id) ?? Infinity) || 0);
      const less = new Set(nearFirst.filter((id) => !found.has(id))); // these lack one of the words
      nearest = { rows: near.rows, more: less.size, less };
    }
    // Thousands of notes can match a common phrase that is in no book.
    // Count them below as usual, without ranking them for a passage page
    // that will have no hits. Include the nearest chapters in this test.
    const noPassage = snapshot && opts.kind === 'passage' && !ftsRows.some(r => kindOf(r.doc_id) === 1);
    const halves = noPassage ? [null, { row: new Set(), near: new Set() }] : [parsed.whole, parsed].map((half, i) => {
      const any = half && (i ? null : saidSo(idx, half.ftsMatch, kindOf)); // null: all of them
      return !half || any?.size === 0 ? null : { half, any, row: saidSo(idx, half.asTyped?.fts, kindOf), near: saidSo(idx, half.near, kindOf) };
    });
    const [whole, growing] = halves, phrase = Boolean(whole) && isPhrase(parsed.phrases.concat(parsed.terms).length > 1 ? tokenizeWords(parsed.raw.replace(/"/g, ' ')) : []);
    const saidHow = (id) => {
      if (whole?.row.has(id)) return HOW.row;
      if (phrase && growing.row.has(id)) return HOW.phrase;
      if (whole?.any.has(id)) return whole.near.has(id) ? HOW.near : HOW.apart;
      return growing.row.has(id) ? HOW.rowGrows : growing.near.has(id) ? HOW.nearGrows : HOW.apartGrows;
    };
    const inARow = (how) => how === HOW.row || how === HOW.phrase || how === HOW.rowGrows;
    // Where the last word stands itself somewhere, a row that ends in a longer one comes after the answers that have your
    // words to the letter, and before the rest. A last word of two or three letters begins too many others ("sin", "sinister"):
    // an answer that has only such a one waits among its like.
    const typedTerms = termsOf(opts.near || ''), answered = whole && nearest ? [...nearest.rows].map(([id, x]) => [id, fold(x.text)]) : [], idsWhere = (is) => new Set(answered.filter(([, text]) => is(text)).map(([id]) => id));
    const last = typedTerms.at(-1)?.s || '', longer = last.length < 4 ? idsWhere((text) => outgrown(text, typedTerms)) : new Set(), toTheLetter = idsWhere((text) => holdsWhole(text, telling(typedTerms)));
    const rowsGrow = [...growing.row].some((id) => saidHow(id) === HOW.rowGrows);
    const AT = { [HOW.row]: 0, [HOW.phrase]: 1, [HOW.near]: 5, [HOW.apart]: 6, [HOW.rowGrows]: whole && !nearest ? 8 : 3, [HOW.nearGrows]: 9, [HOW.apartGrows]: 10 }, GUIDE = 12;
    /** Where a find has its place among the others, and whether it is there as an answer. */
    const placeOf = (id) => {
      const how = saidHow(id), near = Boolean(nearest?.rows.has(id)) && how !== HOW.row && how !== HOW.phrase && !longer.has(id) && (how !== HOW.rowGrows || toTheLetter.has(id));
      return { how, near, at: one && inGuide(id) ? GUIDE : near ? (toTheLetter.has(id) || !rowsGrow ? 2 : 4) : AT[how] };
    };
    const inParts = (rows, idOf) => { const of = Array.from({ length: GUIDE + 1 }, () => []); for (const r of rows) of[placeOf(idOf(r)).at].push(r); return of; };
    if (whole || growing.row.size || growing.near.size || nearest) ftsRows = inParts(ftsRows, (r) => r.doc_id).flat();
    const mixed = (rows) => inParts(rows, (c) => c.docId).flatMap(interleaveByWork);

    for (let i = 0; i < ftsRows.length; i++) {
      const docId = ftsRows[i].doc_id;
      let kc;
      let wi;
      let ai;
      if (dense) {
        if (docId < 0 || docId > maxDocId) continue;
        kc = kindCode[docId];
        if (kc === 0) continue;
        wi = workIdx[docId];
        ai = authorIdx[docId];
      } else {
        const entry = sparseMap.get(docId);
        if (!entry) continue;
        kc = entry.kc;
        wi = entry.wi;
        ai = entry.ai;
      }

      if (scopeWorkIdx !== -1 && wi !== scopeWorkIdx) continue;
      if (onlyNamed.has(docId)) continue;
      if (authorAllowed && authorAllowed[ai] === 0) continue;

      const pub = CODE_TO_PUBLIC_KIND[kc] || 'passage';
      counts[pub] += 1;

      if (allowedKindCodes && !allowedKindCodes.has(kc)) continue;

      if (total < DIVERSITY_WINDOW) {
        if (offset < DIVERSITY_WINDOW) {
          candidates.push({ docId, kindCode: kc, workIdx: wi, guide: guideIdx > 0 && wi === guideIdx });
        }
      } else if (total >= offset && total < offset + limit) {
        deepIds.push(docId);
      }
      total += 1;
    }

    if (total === 0 || offset >= total) {
      return {
        query: parsed.raw,
        total,
        tookMs: Math.round((performance.now() - t0) * 100) / 100,
        counts,
        hits: [],
        ...(near?.told ? { told: near.told } : {}),
      };
    }

    let pageIds;
    if (offset >= DIVERSITY_WINDOW) {
      pageIds = deepIds;
    } else if (offset + limit <= DIVERSITY_WINDOW) {
      pageIds = mixed(candidates).slice(offset, offset + limit).map((c) => c.docId);
    } else {
      const head = mixed(candidates).slice(offset).map((c) => c.docId);
      pageIds = head.concat(deepIds.slice(0, Math.max(0, limit - head.length)));
    }

    if (pageIds.length === 0) {
      return {
        query: parsed.raw,
        total,
        tookMs: Math.round((performance.now() - t0) * 100) / 100,
        counts,
        hits: [],
      };
    }

    const placeholders = pageIds.map(() => '?').join(',');
    idx.checkCancelled?.();
    const fullRows = idx.db
      .prepare(
        `SELECT doc_id, kind, entity_id, work_id, text_id, block_id,
                author, title, subtitle, date,
                CASE WHEN kind = 'book' THEN '' ELSE content END AS content
         FROM search_docs
         WHERE doc_id IN (${placeholders})`
      )
      .all(...pageIds);
    const rowById = new Map(fullRows.map((r) => [r.doc_id, r]));
    const rawPageRows = pageIds.map((id) => rowById.get(id)).filter(Boolean);
    const pageRows = [];
    const isWaitingCopy = createWaitingCopyChecker(archiveDir);
    for (const r of rawPageRows) {
      if (r.kind === 'note-doc' && typeof r.entity_id === 'string' && r.entity_id.startsWith('note:')) {
        const noteRel = r.entity_id.slice(5);
        if (await isWaitingCopy(`memory/notes/${noteRel}`, { checkSiblings: true })) {
          total = Math.max(0, total - 1);
          counts.memory = Math.max(0, (counts.memory || 0) - 1);
          continue;
        }
      }
      pageRows.push(r);
    }

    const bookTextIds = pageRows
      .filter((r) => r.kind === 'book' && r.text_id)
      .map((r) => r.text_id);
    const chapterMap = await readChaptersParallel(idx, bookTextIds);

    idx.checkCancelled?.();
    const loose = nearest && { raw: opts.near, phrases: [], asTyped: null, terms: near.words.flatMap((w) => w.forms.map((f) => ({ word: apart(f.s), prefix: !f.whole }))) };
    // Words that are close together may still stand in two paragraphs: then the one that is shown has not all of them, and comes after those that have.
    const lacking = new Set(), headingCache = new Map(), told = pageRows.map((row) => {
      const { how, near, at } = placeOf(row.doc_id), less = nearest?.less.has(row.doc_id);
      if (near || less) return { at, hit: { ...hydrateHit(row, loose, chapterMap, idx, nearest.rows.get(row.doc_id), null, headingCache), near: true, ...(less ? { less: true } : {}) } };
      const form = how === HOW.row || how === HOW.near || how === HOW.apart ? whole?.half || parsed : parsed;
      const hit = hydrateHit(row, inARow(how) ? form : { ...form, asTyped: null }, chapterMap, idx, null, lacking, headingCache);
      return { hit: opts.near && (inARow(how) || (one && how === HOW.apart)) ? { ...hit, inARow: true } : hit, at: !lacking.has(hit) ? at : how <= HOW.apart ? 7 : 11 };
    });
    const hits = (one ? told : told.sort((a, b) => a.at - b.at)).map((x) => x.hit);

    return {
      query: parsed.raw,
      total,
      tookMs: Math.round((performance.now() - t0) * 100) / 100,
      counts,
      hits,
      exact: !one && Boolean((parsed.whole ? whole?.row : growing.row)?.size), answered: nearest ? { more: nearest.more, known: near.known } : null, ...(near?.told ? { told: near.told } : {}),
    };
  };
  if (snapshot) return rank(snapshot);
  const { getActiveArchiveIndex } = await import('./archive.mjs');
  return withArchiveIndex(archiveDir, async idx => {
    // Only the writer's passage search opts in. Access callbacks, agent
    // lookups, spelling suggestions and mutations stay on the server.
    const { signal, ...query } = opts;
    await idx.waitForSmallLibrary();
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted();
      await idx.sync();
      if (!signal || opts.kind !== 'passage' || order !== 'relevance' ||
          idx.inMemory || idx.readOnly || getActiveArchiveIndex(archiveDir) !== idx) return rank(idx);
      const rev = idx.getRevision();
      const rules = await passageRules(archiveDir);
      const result = await readJob(archiveDir, { kind: 'passages', file: idx.dbPath, dir: idx.archiveDir, query, rev }, { signal });
      if (idx.closed || getActiveArchiveIndex(archiveDir) !== idx) break;
      const current = await passageRules(archiveDir);
      signal.throwIfAborted();
      if (result && !idx.closed && current === rules && idx.getRevision() === rev) {
        return { ...result, tookMs: Math.round((performance.now() - t0) * 100) / 100 };
      }
    }
    throw httpError(503, 'The archive changed while searching.');
  });
}

// ---------- the words put right ----------
const HARDLY = 3; // fewer found than this, and words a letter from yours are looked for too
const allOf = (res) => Object.values(res.counts).reduce((n, x) => n + x, 0);

/** searchArchive, and where `typed` (your words as you typed them) found hardly anything, what the words a letter from
 *  them find instead: then `instead` says what was looked for. Found as typed, nothing more is done. */
export async function searchForgiving(archiveDir, opts = {}) {
  const once = async (more) => { const { exact, answered, ...res } = await searchArchive(archiveDir, { ...opts, ...more }); return { res, exact, answered }; };
  const { res, exact, answered } = await once();
  if (answered && !answered.known) res.guess = true; // one of your words stands nowhere
  const found = allOf(res) - (answered?.more || 0); // those that have each of the words
  // Your words stand there one after another, or an answer has words that are all known here: then they were right.
  if (!opts.typed || found >= HARDLY || exact || answered?.known || opts.workId || opts.work || opts.manuscript || opts.author || Number(opts.offset) > 0) return res;
  const other = await withArchiveIndex(archiveDir, async (idx) => {
    const count = (words) => {
      try { return idx.db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM search_fts WHERE search_fts MATCH ? LIMIT ?)').get(parseSearchQuery(words).ftsMatch, HARDLY).n; } catch { return 0; }
    };
    return otherWords(idx, opts.typed, found, { fold: (w) => bare(normalizeSimple(w)), count });
  });
  if (!other) return res;
  const { res: better, answered: also } = await once({ q: other.words, near: opts.near && other.words });
  if (allOf(better) - (also?.more || 0) <= found) return res;
  return { ...better, guess: false, instead: asWritten(other, better.hits, (w) => bare(normalizeSimple(w))).trim(), tookMs: Math.round((res.tookMs + better.tookMs) * 100) / 100 };
}

/** Reads the index's words before they are first wanted, once an answer is away: the first word put right is then as
 *  quick as the rest. */
export function readyWords(archiveDir) {
  setTimeout(() => withArchiveIndex(archiveDir, async (idx) => { if (!idx._words && !idx.isColdIndexing()) await vocabulary(idx); }).catch(() => {}), 20).unref();
}

// ---------- what an agent asks for ----------

const CHAPTERS_READ = 24;
const CHAPTERS_READ_IN_ONE_BOOK = 60;

/** The words a question is about. One in the plural finds the singular, and the beginning of a longer word. */
function wordsAskedFor(raw) {
  const all = [...new Set(tokenizeWords(raw))];
  const telling = all.filter((w) => !ASKING.has(w) && (w.length > 1 || CJK_RE.test(w)));
  return (telling.length > 0 ? telling : all).slice(0, 24).map((word) => {
    const stem = word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
    return { word, stem, prefix: word.length > 3 };
  });
}

const patternsOf = (words) => words.map(({ stem, prefix }) => (CJK_RE.test(stem)
  ? { test: (norm) => norm.includes(stem) }
  : new RegExp(saying([stem], { grows: prefix }), 'u')));

/** The same question for what is not in this index: its telling words, how well a text answers, and an excerpt of it. */
export function askedFor(q) {
  const words = wordsAskedFor(String(q || '').slice(0, MAX_QUERY_CHARS));
  const patterns = patternsOf(words);
  const phrase = normalizeSimple(q).trim();
  const even = words.map(() => 1);
  return {
    query: words.map((w) => w.word).join(' '),
    words: words.map((w, i) => ({ ...w, stands: (norm) => patterns[i].test(norm) })),
    score(text) {
      const norm = normalizeSimple(text);
      const found = patterns.filter((p) => p.test(norm)).length;
      return found === 0 ? 0 : found * 3 * (1 + 0.25 * (found - 1)) + (phrase.length > 3 && norm.includes(phrase) ? 6 : 0);
    },
    excerpt(text, chars = 260) {
      const norm = normalizeSimple(text);
      const at = locateFirst(String(text || ''), words, patterns, patterns.map((p) => p.test(norm)), even);
      return plainExcerpt(text, at, chars);
    },
  };
}
const plainExcerpt = (text, at, chars) => buildSnippet(text, at ? [at] : [], null, chars).snippet.map(([seg]) => seg).join('');

/**
 * The best `most` rows for these words, as if what is hidden from the agent were not in the index. The index ranks what
 * stands in the file. A word that stands only where it is hidden would lift its entry over the others, and so tell that
 * it is there: such a word is looked for by itself and counts only where it can be seen.
 *   words            [{ word, stands(norm) }], as `askedFor` gives them
 *   rowsFor(words)   rows, best first, for any of the words
 *   look             how many rows are read for a word that is hidden in some of them, before it counts as nowhere
 *   read(row)        { key, raw, sent } — the text as it is and as it leaves — or { key, same: true } where nothing is
 *                    hidden, or null for what may not be read, which takes no place
 */
export async function rowsAsSeen(words, { most, look = most * 5, rowsFor, read }) {
  const found = new Map();
  let open = words;
  const alone = [];
  again: while (open.length > 0) {
    found.clear();
    for (const row of rowsFor(open)) {
      const text = await read(row);
      if (!text) continue;
      let hidden = [];
      if (!text.same && text.sent !== text.raw) {
        const raw = normalizeSimple(text.raw);
        const sent = normalizeSimple(text.sent);
        hidden = open.filter((w) => w.stands(raw) && !w.stands(sent));
      }
      if (hidden.length > 0) {
        alone.push(...hidden);
        open = open.filter((w) => !hidden.includes(w));
        continue again;
      }
      found.set(text.key, row);
      if (found.size >= most) break;
    }
    break;
  }
  if (open.length === 0) found.clear();
  for (const w of alone) {
    let n = 0;
    let looked = 0;
    for (const row of rowsFor([w])) {
      const text = await read(row);
      if (!text) continue;
      if (text.same || w.stands(normalizeSimple(text.sent))) {
        found.set(text.key, row);
        n += 1;
      }
      looked += 1;
      if (n >= most || looked >= look) break;
    }
  }
  return [...found.values()];
}

/**
 * Passages for an agent, which asks in sentences: any of the words is enough, the rarer ones count for
 * more, and a chapter gives as many of its passages as answer. `mayRead(row)` is asked for every chapter
 * and entry before anything of it is read, and it is searched as `asSent(text, { beside, cut })` gives it: what
 * is hidden from the agent finds nothing either. It is left out when nothing is hidden. `isPrivate(id)` says it of a paragraph or a footnote of a chapter
 * that may be read; it is left out when there are none. `keptBack(id)` is told of one that would have answered.
 * Returns the best first.
 */
export async function findPassages(archiveDir, { q, kinds, workId = null, limit = 25, maxChapters = null, skipSync = false, mayRead = () => true, isPrivate = null, keptBack = () => {}, asSent = null, snippetChars = 260 }) {
  const { definitionsIn } = await import('./memory/closed-names.mjs');
  const raw = String(q || '').slice(0, MAX_QUERY_CHARS);
  const words = wordsAskedFor(raw);
  if (words.length === 0) return [];
  const cjk = CJK_RE.test(raw);
  const phrase = normalizeSimple(raw).trim();
  const allowedKindCodes = normalizeKindCodes(kinds);
  const patterns = patternsOf(words);

  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.waitForSmallLibrary();
    if (!skipSync) await idx.sync();
    const meta = getSearchMetaCache(idx);
    const scope = workId ? meta.workIdToIdx.get(workId) : -1;
    if (scope === undefined) return [];
    const of = (docId) => (meta.dense
      ? { kc: meta.kindCode[docId] || 0, wi: meta.workIdx[docId] }
      : (meta.sparseMap.get(docId) || { kc: 0, wi: 0 }));

    const rankedFor = (some) => {
      const ranked = idx.db
        .prepare('SELECT rowid AS id, bm25(search_fts, 4.0, 2.0, 1.0) AS rank FROM search_fts WHERE search_fts MATCH ? ORDER BY rank ASC, rowid ASC')
        .all(some.map(({ stem, prefix }) => forIndex(stem, prefix)).join(' OR '))
        .map((r) => r.id);
      if (some.some(({ stem }) => CJK_RE.test(stem))) {
        // No spaces stand between these words, so the index does not know them one by one.
        const seen = new Set(ranked);
        for (const r of idx.db.prepare('SELECT doc_id FROM search_docs WHERE has_cjk = 1 ORDER BY doc_id ASC').all()) if (!seen.has(r.doc_id)) ranked.push(r.doc_id);
      }
      return ranked;
    };

    const row = idx.db.prepare(`SELECT doc_id, ref_key, kind, entity_id, work_id, text_id, block_id, author, title, subtitle, date,
      CASE WHEN kind = 'book' THEN '' ELSE content END AS content FROM search_docs WHERE doc_id = ?`);
    const noteParts = idx.db.prepare("SELECT json_extract(data_json, '$.further') AS parts, json_extract(data_json, '$.unplacedBlocks') AS unplaced FROM annotations WHERE file_name = ? AND seq = ?");
    const mostChapters = Number.isInteger(maxChapters) && maxChapters > 0
      ? maxChapters
      : (cjk || workId ? CHAPTERS_READ_IN_ONE_BOOK : CHAPTERS_READ);
    /** What may be searched here: a file of the notes folder is searched with its links (memory/linked-notes.mjs). */
    const wanted = (id, book) => {
      const { kc, wi } = of(id);
      const kind = CODE_TO_DB_KIND[kc];
      return kc !== 0 && (scope === -1 || wi === scope) && (!allowedKindCodes || allowedKindCodes.has(kc))
        && kind !== 'note-doc' && (kind === 'book') === book;
    };
    const ranked = rankedFor(words);
    const asked = words.map((w, i) => ({ ...w, stands: (norm) => patterns[i].test(norm) }));
    const rowsOf = (book) => (some) => (some.length === words.length ? ranked : rankedFor(some)).filter((id) => wanted(id, book));
    const rows = new Map(); // a chapter or an entry is read once, as it leaves

    /** A chapter's paragraphs and footnotes. A footnote is as private as the paragraph it stands under. */
    const partsOf = (body) => [
      ...(body?.blocks || []).map((b) => ({ id: b.id, text: blockPlainText(b) })),
      ...(body?.footnotes || []).map((f) => ({ id: f.id, text: Array.isArray(f.paragraphs) ? f.paragraphs.join('\n') : f.text || '', under: typeof f.block === 'string' ? f.block : null })),
    ].map((part) => ({ ...part, raw: part.text, shut: Boolean(isPrivate && (isPrivate(part.id) || (part.under && isPrivate(part.under)))) }));
    const read = new Map(); // the parts of a chapter that was looked into, as they leave
    const chapters = (await rowsAsSeen(asked, {
      most: mostChapters,
      rowsFor: rowsOf(true),
      async read(id) {
        if (!rows.has(id)) {
          const r = row.get(id);
          let text = r?.text_id && mayRead(r) ? { key: id, row: r, same: true } : null;
          if (text && (isPrivate || asSent)) {
            const parts = partsOf((await readChaptersParallel(idx, [r.text_id])).get(r.text_id));
            read.set(r.text_id, parts);
            let sent = r;
            if (asSent) {
              const defined = definitionsIn(parts.map((p) => p.raw).join('\n\n')); // they hold in all its paragraphs
              for (const p of parts) p.text = asSent(p.raw, { beside: defined });
              sent = { ...r, title: asSent(r.title || '', { beside: defined }), subtitle: asSent(r.subtitle || '', { beside: defined }) };
            }
            const all = (x, some) => [x.title, x.subtitle, x.author, ...some].join(' ');
            const raw = all(r, parts.map((p) => p.raw));
            const seen = all(sent, parts.filter((p) => !p.shut).map((p) => p.text));
            if (seen !== raw) text = { key: id, row: sent, raw, sent: seen };
          }
          rows.set(id, text);
        }
        return rows.get(id);
      },
    })).map((id) => rows.get(id).row);
    const entries = (await rowsAsSeen(asked, {
      most: limit * 4,
      look: 1000, // they are all in the index, so it takes no time
      rowsFor: rowsOf(false),
      async read(id) {
        if (!rows.has(id)) {
          const r = row.get(id);
          if (r?.kind === 'note') {
            const key = /^note-row:(.+):(\d+)$/.exec(r.ref_key);
            const note = key && noteParts.get(key[1], Number(key[2]));
            if (note?.parts) r.further = JSON.parse(note.parts);
            if (note?.unplaced) r.unplacedBlocks = JSON.parse(note.unplaced);
          }
          if (!r || !mayRead(r)) rows.set(id, null);
          else {
            // What a [label] in a quotation points at stands in its chapter.
            const beside = asSent && r.kind === 'note' && r.text_id && /\[/.test(`${r.title} ${r.content}`) ? definitionsIn(partsOf((await readChaptersParallel(idx, [r.text_id])).get(r.text_id)).map((p) => p.raw).join('\n\n')) : '';
            // Agents ask here: a note to yourself is not among what they find, nor does it find what it stands in.
            const text = given(r.content || ''), open = { ...r, title: given(r.title || ''), subtitle: given(r.subtitle || ''), content: text };
            const sent = asSent ? { ...open, title: asSent(open.title, { beside: `${text}\n${beside}` }), subtitle: asSent(open.subtitle, { beside: `${text}\n${beside}` }), content: asSent(text, { beside, cut: r.kind === 'note' }) } : open;
            const all = (x) => `${x.title} ${x.subtitle} ${x.author} ${x.content}`;
            rows.set(id, { key: id, entry: sent, raw: all(r), sent: all(sent) });
          }
        }
        return rows.get(id);
      },
    })).map((id) => rows.get(id).entry);

    for (const [id, body] of await readChaptersParallel(idx, chapters.map((r) => r.text_id).filter((id) => !read.has(id)))) read.set(id, partsOf(body));
    const pieces = [];
    const names = new Map();
    const add = (r, ref, text, more = {}) => {
      if (!text) return;
      const norm = normalizeSimple(text);
      const has = patterns.map((p) => p.test(norm));
      if (has.includes(true)) pieces.push({ row: r, ref, text, has, whole: phrase.length > 3 && norm.includes(phrase), ...more });
    };
    const nameOf = (r) => {
      if (!names.has(r)) names.set(r, normalizeSimple(`${r.title} ${r.subtitle} ${r.author}`));
      return names.get(r);
    };
    for (const r of chapters) {
      const from = pieces.length;
      const all = read.get(r.text_id) || [];
      for (const p of all) if (p.shut && patterns.some((pattern) => pattern.test(normalizeSimple(p.text)))) keptBack(p.id);
      const parts = all.filter((p) => !p.shut);
      for (const p of parts) add(r, p.id, p.text, { under: p.under || null });
      const first = parts.find((p) => p.under === undefined && p.text.trim());
      // Asked for by its name alone, a chapter answers with how it begins.
      if (pieces.length === from && first && patterns.some((p) => p.test(nameOf(r)))) {
        pieces.push({ row: r, ref: first.id, text: first.text, has: patterns.map(() => false), whole: false });
      }
    }
    for (const r of entries) {
      const paragraphs = r.kind === 'manuscript' ? splitParagraphs(r.content) : [r.content];
      const from = pieces.length;
      for (const p of paragraphs) add(r, r.entity_id, p);
      if (pieces.length === from) add(r, r.entity_id, r.title);
    }

    const weight = words.map((_, i) => Math.sqrt(Math.log(1 + (pieces.length + 1) / (1 + pieces.reduce((n, p) => n + (p.has[i] ? 1 : 0), 0)))));
    for (const p of pieces) {
      const named = nameOf(p.row);
      const found = p.has.filter(Boolean).length;
      // A word the book is named after tells less than one that stands in the passage. Of two that say
      // the same, the shorter one says it more plainly.
      p.score = p.has.reduce((n, has, i) => n + (has ? weight[i] : patterns[i].test(named) ? weight[i] * 0.4 : 0), 0)
        * (1 + 0.4 * Math.max(0, found - 1)) + (p.whole ? 6 : 0) - Math.min(1, p.text.length / 4000) * 0.2;
    }
    // Of an entry that is one thing (a note, a day, a chapter of yours) only the best place is shown.
    const shown = new Set();
    const out = [];
    for (const p of pieces.sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref, 'en', { numeric: true }))) {
      if (shown.has(p.ref)) continue;
      shown.add(p.ref);
      out.push(p);
      if (out.length >= limit * 4) break;
    }
    const voice = idx.db.prepare('SELECT voice FROM memories WHERE id = ?');
    return out.map((p) => {
      const kind = DB_TO_PUBLIC_KIND[p.row.kind] || 'passage';
      const at = locateFirst(p.text, words, patterns, p.has, weight);
      return {
        kind, ref: p.ref, under: p.under || null, score: p.score,
        workId: p.row.work_id || null, textId: p.row.text_id || null, blockId: p.row.block_id || null,
        ...(p.row.kind === 'memory' ? { voice: voice.get(p.row.entity_id)?.voice || 'human' } : {}),
        title: p.row.title || '', subtitle: p.row.subtitle || '', date: p.row.date || '',
        snippet: plainExcerpt(p.text, at, snippetChars),
      };
    });
  });
}

/** Where the most telling word of a passage stands in it. */
function locateFirst(text, words, patterns, has, weight) {
  let best = -1;
  has.forEach((h, i) => { if (h && (best < 0 || weight[i] > weight[best])) best = i; });
  if (best < 0) return null;
  const { norm, ascii, mapStart, mapEnd } = normalizeTextForMatch(text);
  const { stem } = words[best];
  const start = patterns[best] instanceof RegExp ? norm.search(patterns[best]) : norm.indexOf(stem);
  if (start < 0) return null;
  const end = start + stem.length;
  return ascii ? { start, end } : { start: mapStart[start], end: mapEnd[end - 1] };
}

export { PUBLIC_KIND_ORDER, CODE_TO_DB_KIND };
