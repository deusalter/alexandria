// Detects plain-paragraph chapter headings in books that lack semantic heading markup:
// 1. Printed Table of Contents witness (and suppresses bogus chapters from TOC lists themselves)
// 2. Repeated speaker/voice names in capitals (e.g., multi-voice novels with repeated speaker chapters)
// 3. Numbered plain headings (Roman/Arabic with or without title: "I. A SCANDAL IN BOHEMIA", "I", "1")
// 4. Standalone ALL-CAPS chapter titles before substantial prose sections
// Never touches poetry, plays, verse, or books that already have real chapter headings.
import { countTextWords, romanToInt } from './common.mjs';

const CONTENTS_HEAD_RE = /^(?:table\s+of\s+)?contents\.?$/i;
const SCENE_BREAK_RE = /^(?:\*(?:\s*\*){1,}|⁂|•(?:\s*•){1,}|—(?:\s*—){1,}|~(?:\s*~){1,}|§|\.(?:\s*\.){2,}|-{3,}|_{3,})$/;
const CLOSING_RE = /^(?:the\s+end|end|finis|fin|fin\.|the\s+end\.|epilogue\.?)$/i;
const FRONT_LABEL_RE = /^(?:contents|table of contents|list of illustrations|illustrations|index|preface|foreword|introduction|dedication|title page|copyright|page|chapter|part|book|volume)$/i;
const PLAY_UNIT_RE = /^(?:act|scene)\s+(?:\d{1,3}|[ivxlcdm]+)\b/i;
const STAGE_DIR_RE = /^(?:\[(?:enter|exit|exeunt|aside|to\s+|reading|re-enter)|(?:enter|exit|exeunt)\s+\p{Lu})/iu;
const NON_NAME_TITLE_WORDS = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'morning', 'afternoon', 'evening', 'night', 'midnight', 'noon', 'later', 'meanwhile', 'afterwards',
  'yes', 'no', 'well', 'now', 'here', 'there', 'wait', 'stop', 'look', 'listen', 'home', 'then', 'still', 'again',
]);

function normKey(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function compactKey(s) {
  return normKey(s).replace(/\s+/g, '');
}

function stripTocPageTrail(line) {
  let s = String(line || '').replace(/\s*(?:\.\s*){2,}\s*(?:\d{1,4}|[ivxlcdm]{1,6})?\s*$/i, '').trim();
  const trail = /^(.+?)\s+(?:\d{1,4}|[ivxlcdm]{1,6})\s*$/i.exec(s);
  if (trail && !/^(?:chapter|chap\.?|part|book|letter|act|scene|canto|stave|section|volume|vol\.?|lecture|sermon)$/i.test(trail[1].trim())) {
    s = trail[1].trim();
  }
  return s;
}

function closeMatch(a, b, maxDist = 1) {
  if (a === b) return true;
  if (!a || !b || a.length < 7 || b.length < 7 || Math.abs(a.length - b.length) > maxDist) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return false;
    prev = cur;
  }
  return prev[b.length] <= maxDist;
}

function median(nums) {
  if (!nums.length) return 0;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function endsParagraphCleanly(item) {
  if (!item) return true;
  if (item.kind === 'h' || item.kind === 'break' || item.kind === 'image' || item.kind === 'chapter-marker') return true;
  const t = item.text;
  if (!t || typeof t !== 'string') return true;
  let i = t.length - 1;
  while (i >= 0 && t.charCodeAt(i) <= 32) i--;
  if (i < 0) return true;
  return /[.!?…"”’)\]]/.test(t[i]);
}

/**
 * Locate a printed Table of Contents near the front of a flat item stream.
 * Returns `{ start, end, entries: [{ raw, key, compact }] }` or null.
 */
export function findPrintedToc(items) {
  const limit = Math.min(items.length, Math.max(80, Math.floor(items.length * 0.15)));
  let start = -1;
  for (let i = 0; i < limit; i++) {
    const it = items[i];
    if ((it.kind === 'p' || it.kind === 'h') && CONTENTS_HEAD_RE.test(String(it.text || '').trim())) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;

  const entries = [];
  let end = start;
  let firstKey = '';
  for (let i = start + 1; i < Math.min(items.length, start + 260); i++) {
    const it = items[i];
    if (it.kind === 'break' || it.kind === 'image') {
      end = i;
      continue;
    }
    const raw = String(it.text || '').trim();
    if (!raw) continue;
    // Skip column header like "PAGE" or running head "vni CONTENTS" / "CONTENTS ix"
    if (/^(?:page|chap(?:ter)?\.?|contents(?:\s+[ivxlcdm\d]+)?|[ivxlcdm\d]+\s+contents)$/i.test(raw)) {
      end = i;
      continue;
    }
    const words = countTextWords(raw);
    if (raw.length > 140 || words > 24) break;

    const cleaned = stripTocPageTrail(raw);
    const key = normKey(cleaned);
    const compact = compactKey(cleaned);
    if (!key) {
      end = i;
      continue;
    }
    // If we hit a repeat of the first entry after collecting >= 3 entries, the real body has begun!
    if (entries.length >= 3 && firstKey && (key === firstKey || compact === compactKey(firstKey))) {
      break;
    }
    if (!firstKey && !/^chapter\s+(?:1|i)\.?$/i.test(cleaned)) {
      firstKey = key;
    } else if (!firstKey) {
      firstKey = key;
    }
    entries.push({ raw: cleaned, key, compact, idx: i });
    end = i;
  }

  if (entries.length < 3) return null;
  // Guard against ordinary short paragraphs under a heading named "Contents":
  // require genuine TOC cues (trailing page numbers, leading chapter/number labels, or title-like lines without sentence punctuation).
  const tocLike = entries.filter((e) => {
    const orig = String(items[e.idx]?.text || '').trim();
    if (/(?:\.\s*){2,}\s*(?:\d{1,4}|[ivxlcdm]{1,6})?$/i.test(orig)) return true;
    if (/\s+(?:\d{1,4}|[ivxlcdm]{1,6})$/i.test(orig)) return true;
    if (/^(?:(?:chapter|chap\.?|part|book|letter|section)\s+)?(?:\d{1,3}|[ivxlcdm]{1,6})\b/i.test(e.raw)) return true;
    return !/[.!?…]$/.test(orig) && orig.length <= 80;
  }).length;
  if (tocLike / entries.length < 0.6) return null;
  return { start, end, entries };
}

/**
 * Demote explicit heading items inside a printed Table of Contents back to plain paragraphs so
 * a printed TOC ("Chapter I ... Chapter XXVII") never creates bogus empty chapters.
 */
export function demotePrintedTocHeadings(items) {
  const toc = findPrintedToc(items);
  if (!toc) return null;
  // Only demote when headings inside the TOC block are compact entries (no body prose between them).
  for (let i = toc.start + 1; i <= toc.end; i++) {
    if (items[i] && items[i].kind === 'p' && countTextWords(items[i].text || '') > 24) return null;
  }
  for (let i = toc.start + 1; i <= toc.end; i++) {
    if (items[i] && items[i].kind === 'h') {
      items[i] = { ...items[i], kind: 'p' };
      delete items[i].level;
    }
  }
  return toc;
}

/** Strategy 1: Use the printed Table of Contents as witness to promote matching body lines to headings. */
function promoteByPrintedToc(items, toc, titleKeys) {
  if (!toc || toc.entries.length < 3) return null;

  // Build O(1) lookup map of TOC entry keys (also without leading Roman/Arabic numeral prefix)
  const wanted = [];
  const exactMap = new Map();
  const addKey = (k, idx) => {
    if (!k) return;
    let list = exactMap.get(k);
    if (!list) {
      list = [];
      exactMap.set(k, list);
    }
    list.push(idx);
  };
  for (const e of toc.entries) {
    if (e.compact.length < 3) continue;
    if (titleKeys.has(e.compact)) continue;
    const strippedNum = e.raw.replace(/^(?:(?:chapter|part|book|letter)\s+)?(?:\d{1,3}|[ivxlcdm]{1,6})[.:)\-\s]+/i, '').trim();
    const bareCompact = strippedNum.length >= 4 ? compactKey(strippedNum) : '';
    const idx = wanted.length;
    wanted.push({ key: e.key, compact: e.compact, bareCompact });
    addKey(e.compact, idx);
    if (bareCompact && bareCompact !== e.compact) addKey(bareCompact, idx);
  }
  if (wanted.length < 3) return null;

  const matches = [];
  let cursor = 0;
  for (let i = toc.end + 1; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== 'p' && it.kind !== 'h') continue;
    if (!it.text || typeof it.text !== 'string' || it.text.length > 130) continue;
    const raw = it.text.trim();
    if (!raw || raw.length > 110) continue;
    // Running head with a page number at start/end is never a chapter opening
    if (/^\d{1,4}\s+\S/.test(raw) || /\S\s+\d{1,4}$/.test(raw)) continue;
    if (i > toc.end + 1 && !endsParagraphCleanly(items[i - 1])) continue;

    const c = compactKey(raw);
    if (c.length < 3 || titleKeys.has(c)) continue;

    // O(1) exact lookup first (preferring first entry at/after cursor), then bounded 1-edit window around cursor.
    let hit = -1;
    const exactHits = exactMap.get(c);
    if (exactHits) {
      for (const k of exactHits) {
        if (k >= cursor) { hit = k; break; }
      }
      if (hit < 0) hit = exactHits[0];
    }
    if (hit < 0 && raw.length <= 80) {
      const winEnd = Math.min(wanted.length, cursor + 4);
      for (let k = cursor; k < winEnd; k++) {
        if (closeMatch(c, wanted[k].compact, 1)) {
          hit = k;
          break;
        }
      }
    }
    if (hit >= 0) {
      matches.push(i);
      if (hit >= cursor) cursor = hit + 1;
    }
  }

  if (matches.length < 3) return null;
  const secWords = sectionWordCounts(items, matches);
  if (median(secWords) < 60) return null;
  // Filter out empty double-hits (e.g. a half-title immediately above the real chapter start)
  const kept = matches.filter((_, idx) => secWords[idx] >= 20 || idx === matches.length - 1);
  if (kept.length < 3) return null;
  return kept;
}

function sectionWordCounts(items, indices) {
  return indices.map((startIdx, k) => {
    const endIdx = k + 1 < indices.length ? indices[k + 1] : items.length;
    let words = 0;
    for (let j = startIdx + 1; j < endIdx; j++) {
      if (items[j].kind !== 'h' && items[j].kind !== 'break' && items[j].kind !== 'image') {
        words += countTextWords(items[j].text || '');
      }
    }
    return words;
  });
}

const EXPLICIT_UNIT_RE = /^(?:chapter|chap\.?|part|book|letter|canto|stave|section|act|scene|lecture|sermon)\s+(?:\d{1,3}|[ivxlcdm]+|[a-z]{3,12})\b/i;

function isNameHeadingCandidate(text, { allCapsOnly = false, titleKeys }) {
  if (!text || typeof text !== 'string' || text.length > 60) return false;
  const t = text.trim();
  if (!t || t.length < 2 || t.length > 42) return false;
  if (SCENE_BREAK_RE.test(t) || CLOSING_RE.test(t) || FRONT_LABEL_RE.test(t) || EXPLICIT_UNIT_RE.test(t)) return false;
  if (/\d/.test(t)) return false;
  if (/[.!?…:;]/.test(t)) return false;
  if (/["'“”‘’«»()[\]]/.test(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 4) return false;
  const c = compactKey(t);
  if (c.length < 2 || titleKeys.has(c)) return false;

  const isAllCaps = /\p{Lu}/u.test(t) && t === t.toUpperCase() && !/\p{Ll}/u.test(t);
  if (allCapsOnly) return isAllCaps;
  if (isAllCaps) return true;
  // Title-case name: 1..2 words, each capitalized with lowercase tail, excluding common non-name labels.
  if (words.length <= 2 && words.every((w) => /^\p{Lu}\p{Ll}{1,18}$/u.test(w)) && !NON_NAME_TITLE_WORDS.has(normKey(t))) {
    return true;
  }
  return false;
}

function looksLikePlayScript(items) {
  let playCues = 0;
  let stageDirs = 0;
  let actScenes = 0;
  for (const it of items) {
    if (!it.text || typeof it.text !== 'string') continue;
    const head = it.text.length > 120 ? it.text.slice(0, 120) : it.text;
    const raw = head.trim();
    if (!raw) continue;
    if ((it.kind === 'h' || it.kind === 'p') && it.text.length <= 50 && raw.length <= 40 && PLAY_UNIT_RE.test(raw)) {
      if (++actScenes >= 2) return true;
    }
    if (it.kind === 'p' && /^[A-Z][A-Z\s.'-]{1,24}:\s+\S/.test(raw)) {
      if (++playCues >= 6) return true;
    }
    if ((it.kind === 'p' || it.kind === 'quote') && STAGE_DIR_RE.test(raw)) {
      if (++stageDirs >= 4) return true;
    }
  }
  return false;
}

/**
 * Strategy 2: Repeated standalone speaker/voice names in capitals (or uniform Title Case) above prose.
 * Designed for multi-voice novels (e.g. 59 chapters named after 15 repeated speakers, including
 * single-appearance speakers and an occasional very short chapter).
 */
function promoteByRepeatedNames(items, startFrom, titleKeys) {
  const tryMode = (allCapsOnly) => {
    // Reject any candidate key that ever appears mid-sentence (a repeating running head, not a chapter name).
    const midSentenceKeys = new Set();
    const rawCands = [];
    for (let i = startFrom; i < items.length; i++) {
      const it = items[i];
      if (it.kind !== 'p' || !it.text || it.text.length > 60) continue;
      const raw = it.text.trim();
      if (!isNameHeadingCandidate(raw, { allCapsOnly, titleKeys })) continue;
      const key = normKey(raw);
      const prevClean = endsParagraphCleanly(items[i - 1]);
      const next = items[i + 1];
      const nextHead = next && typeof next.text === 'string' ? next.text.slice(0, 80).trimStart() : '';
      const nextStartsLower = Boolean(nextHead && /^\p{Ll}/u.test(nextHead));
      if (!prevClean || nextStartsLower) {
        midSentenceKeys.add(key);
        continue;
      }
      if (!next || (next.kind !== 'p' && next.kind !== 'quote')) continue;
      if (!nextHead || /^[\[(]/.test(nextHead)) continue;
      if (next.text.length <= 60 && isNameHeadingCandidate(next.text, { allCapsOnly, titleKeys })) continue;
      rawCands.push({ idx: i, key, raw });
    }

    const cands = rawCands.filter((c) => !midSentenceKeys.has(c.key));
    if (cands.length < (allCapsOnly ? 5 : 6)) return null;

    // Count how often each name repeats across the book.
    // Require >= 3 distinct names overall and >= 2 repeating names (prevents 1-2 alternating running heads).
    const freq = new Map();
    for (const c of cands) freq.set(c.key, (freq.get(c.key) || 0) + 1);
    const distinctNames = freq.size;
    const repeatingNames = [...freq.values()].filter((n) => n >= 2).length;
    const repeatingBlocks = cands.filter((c) => freq.get(c.key) >= 2).length;
    if (distinctNames < 3 || repeatingNames < (allCapsOnly ? 2 : 3) || repeatingBlocks / cands.length < 0.6) return null;

    // Guard against plays: novel chapters have substantial median prose between speaker headings.
    const secWords = sectionWordCounts(items, cands.map((c) => c.idx));
    const med = median(secWords);
    const substantive = secWords.filter((w) => w >= 40).length;
    if (med < (allCapsOnly ? 80 : 100) || substantive / secWords.length < 0.7) return null;

    return cands.map((c) => c.idx);
  };

  // Prefer ALL-CAPS speaker headings first; fall back to uniform Title-Case only if no ALL-CAPS pattern matched.
  return tryMode(true) || tryMode(false);
}

/** Parse a numbered plain heading: "I. A SCANDAL IN BOHEMIA", "1. Arrival", "II", "3". */
function parseNumberedPlainLine(raw) {
  if (!raw || typeof raw !== 'string' || raw.length > 110) return null;
  const t = raw.trim();
  if (!t || t.length > 90) return null;
  if (/[?!]$/.test(t)) return null;
  // Pattern A: Roman numeral + separator + title (e.g. "I. A SCANDAL IN BOHEMIA", "XII — THE COPPER BEECHES")
  const romanTitle = /^([IVXLCDM]{1,6})[.:)—–-]\s+(.{2,80})$/.exec(t);
  if (romanTitle) {
    const num = romanToInt(romanTitle[1]);
    const rest = romanTitle[2].trim();
    // Reject ordinary sentences ("I. I went to the store and bought bread.")
    if (num >= 1 && num <= 200 && countTextWords(rest) <= 12 && !/[.!?]$/.test(rest)) {
      const isCapsOrTitle = rest === rest.toUpperCase() || /^\p{Lu}/u.test(rest);
      if (isCapsOrTitle) return { style: 'roman-title', num };
    }
  }
  // Pattern B: Bare Roman numeral alone ("I", "II.", "III")
  const bareRoman = /^([IVXLCDM]{1,6})\.?$/.exec(t);
  if (bareRoman) {
    const num = romanToInt(bareRoman[1]);
    if (num >= 1 && num <= 200) return { style: 'bare-roman', num };
  }
  // Pattern C: Arabic number + separator + title ("1. The Arrival", "2 — The Storm")
  const arabicTitle = /^(\d{1,3})[.:)—–-]\s+(.{2,80})$/.exec(t);
  if (arabicTitle) {
    const num = Number(arabicTitle[1]);
    const rest = arabicTitle[2].trim();
    if (num >= 1 && num <= 200 && countTextWords(rest) <= 12 && !/[.!?]$/.test(rest) && /^\p{Lu}/u.test(rest)) {
      return { style: 'arabic-title', num };
    }
  }
  // Pattern D: Bare Arabic number alone ("1", "2", "3")
  const bareArabic = /^(\d{1,3})\.?$/.exec(t);
  if (bareArabic) {
    const num = Number(bareArabic[1]);
    if (num >= 1 && num <= 200) return { style: 'bare-arabic', num };
  }
  return null;
}

/** Strategy 3: Sequential numbered plain headings (starting at 1/I, counting sequentially). */
function promoteByNumberedLines(items, startFrom) {
  const byStyle = new Map();
  for (let i = startFrom; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== 'p') continue;
    if (!endsParagraphCleanly(items[i - 1])) continue;
    const parsed = parseNumberedPlainLine(it.text);
    if (!parsed) continue;
    const next = items[i + 1];
    if (!next || (next.kind !== 'p' && next.kind !== 'quote')) continue;
    if (!byStyle.has(parsed.style)) byStyle.set(parsed.style, []);
    byStyle.get(parsed.style).push({ idx: i, num: parsed.num });
  }

  for (const [, list] of byStyle) {
    // Build the longest strictly sequential chain starting at 1 (allowing part restarts at 1).
    const firstOne = list.findIndex((x) => x.num === 1);
    if (firstOne < 0) continue;
    const chain = [list[firstOne]];
    for (let k = firstOne + 1; k < list.length; k++) {
      const cur = list[k];
      const prev = chain.at(-1);
      if (cur.num === prev.num + 1 || cur.num === 1) {
        chain.push(cur);
      }
    }
    if (chain.length < 3) continue;
    const secWords = sectionWordCounts(items, chain.map((c) => c.idx));
    if (median(secWords) < 80 || secWords.filter((w) => w >= 30).length < chain.length * 0.8) continue;
    return chain.map((c) => c.idx);
  }
  return null;
}

/** Strategy 4: Standalone short ALL-CAPS chapter titles before substantial prose sections. */
function promoteByAllCapsTitles(items, startFrom, titleKeys) {
  const cands = [];
  for (let i = startFrom; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== 'p' || !it.text || it.text.length > 80) continue;
    const raw = it.text.trim();
    if (!raw || raw.length < 3 || raw.length > 60 || EXPLICIT_UNIT_RE.test(raw)) continue;
    if (SCENE_BREAK_RE.test(raw) || CLOSING_RE.test(raw) || FRONT_LABEL_RE.test(raw)) continue;
    if (/[.!?…]$/.test(raw) || /["“”‘’«»]/.test(raw) || /^\d+$/.test(raw)) continue;
    if (!/\p{Lu}{2,}/u.test(raw) || raw !== raw.toUpperCase() || /\p{Ll}/u.test(raw)) continue;
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length < 1 || words.length > 8) continue;
    if (titleKeys.has(compactKey(raw))) continue;
    if (!endsParagraphCleanly(items[i - 1])) continue;
    const next = items[i + 1];
    if (!next || (next.kind !== 'p' && next.kind !== 'quote')) continue;
    const nextHead = typeof next.text === 'string' ? next.text.slice(0, 32).trimStart() : '';
    if (!nextHead || /^[\[(]/.test(nextHead) || /^\p{Ll}/u.test(nextHead)) continue;
    cands.push(i);
  }
  if (cands.length < 3) return null;
  const secWords = sectionWordCounts(items, cands);
  if (median(secWords) < 150 || secWords.some((w) => w < 80)) return null;
  return cands;
}

/**
 * Promote plain-paragraph chapter headings in a flat stream of items (in place) when no multi-chapter
 * heading structure is already present. Returns `true` if headings were promoted.
 */
export function promotePlainChapterHeadings(items, { title = '', author = '', kind = '', level = 2 } = {}) {
  if (!Array.isArray(items) || items.length < 6) return false;
  const k = String(kind || '').toLowerCase();
  if (k === 'poetry' || k === 'drama') return false;

  // Never touch poetry, verse-dominated books, or play scripts.
  let verseBlocks = 0;
  let textBlocks = 0;
  for (const it of items) {
    if (it.kind === 'verse') { verseBlocks++; textBlocks++; }
    else if (it.kind === 'p' || it.kind === 'quote') textBlocks++;
  }
  if (textBlocks > 0 && verseBlocks / textBlocks >= 0.35) return false;
  if (looksLikePlayScript(items)) return false;

  // Never override a document that already has >= 3 real headings (outside a printed TOC).
  const toc = findPrintedToc(items);
  const startFrom = toc ? toc.end + 1 : 0;
  let existingHeads = 0;
  for (let i = startFrom; i < items.length; i++) {
    if (items[i].kind === 'h' && ++existingHeads >= 3) return false;
  }

  let totalWords = 0;
  for (const it of items) {
    if (it.kind === 'p' || it.kind === 'quote') {
      totalWords += countTextWords(it.text || '');
      if (totalWords >= 400) break;
    }
  }
  if (totalWords < 400) return false;

  const titleKeys = new Set();
  for (const s of [title, author]) {
    const c = compactKey(s);
    if (c.length >= 2) titleKeys.add(c);
  }

  const promoted =
    promoteByPrintedToc(items, toc, titleKeys) ||
    promoteByRepeatedNames(items, startFrom, titleKeys) ||
    promoteByNumberedLines(items, startFrom) ||
    promoteByAllCapsTitles(items, startFrom, titleKeys);

  if (!promoted || promoted.length < 3) return false;

  for (const idx of promoted) {
    Object.assign(items[idx], {
      kind: 'h',
      tag: level === 1 ? 'h1' : 'h2',
      level,
      begins: true,
      plain: true,
      em: [],
      strong: [],
      sc: [],
    });
  }
  return true;
}

/**
 * Same detection across an EPUB's extracted spine documents (`extractedDocs`), when the EPUB
 * lacks semantic chapter headings and has fewer than 3 TOC entries.
 */
export function promotePlainChaptersInEpubDocs(extractedDocs, { title = '', author = '', subjects = [], tocCount = 0 } = {}) {
  if (!Array.isArray(extractedDocs) || !extractedDocs.length) return false;
  if (tocCount >= 3) return false;
  const hay = [title, ...(subjects || [])].join(' ').toLowerCase();
  if (/\b(?:poetry|poems|verse|drama|plays?|traged(?:y|ies)|comed(?:y|ies))\b/.test(hay)) return false;

  const flat = extractedDocs.flatMap((d) => d.docData.items);
  return promotePlainChapterHeadings(flat, { title, author, level: 2 });
}
