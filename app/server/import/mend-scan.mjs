// Mends repeating running heads, repeating standalone page numbers, paragraphs cut in two by a page break,
// Latin presentation ligatures, and unambiguous single-reading OCR artifacts in newly imported prose books.
// Never alters poetry, plays, verse, tables, code, or ambiguous text.
import { lookup } from '../dictionary/english.mjs';
import { countTextWords, normalizeRanges, normalizeReadings } from './common.mjs';
import { applyEdits, buildBookVocabulary } from './mend-words.mjs';

const PROSE_KINDS = new Set(['p', 'quote', 'h', 'letter']);
const LIGATURE_MAP = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\uFB05': 'st',
  '\uFB06': 'st',
};
const LIGATURE_RE = /[\uFB00-\uFB06]/g;

// Unambiguous English OCR `li` -> `h` words: none is an English word, and each has a single reading.
const UNAMBIGUOUS_OCR_WORDS = new Map([
  ['tlie', 'the'],
  ['tliat', 'that'],
  ['witli', 'with'],
  ['liis', 'his'],
  ['liad', 'had'],
  ['liave', 'have'],
  ['tliis', 'this'],
  ['tlien', 'then'],
  ['tliere', 'there'],
  ['wliich', 'which'],
  ['wlien', 'when'],
  ['wliere', 'where'],
]);
const UNAMBIGUOUS_OCR_RE = /\b(tlie|tliat|witli|liis|liad|liave|tliis|tlien|tliere|wliich|wlien|wliere)\b/gi;

// Preceding-context allowlist for OCR `1` -> pronoun `I`: only at start of block, after sentence/clause
// punctuation or opening quote/dash, or after a clause-introducer word (never months, prepositions, or labels).
// Only matches 1st-person-ONLY contractions/present verbs (never past tense `was`/`had` which are grammatical
// with a count like "Of the ten patients, 1 had a fever and 1 was unconscious"), plus `1 am` ONLY with
// unambiguous 1st-person adjectives/participles and no time cue nearby.
const PRONOUN_ONE_BEFORE_RE = /(?:^|[.!?,;"“'‘(—–-][ \t]*|(?:^|[\s“"‘'(—–-])(?:and|but|or|nor|yet|that|if|when|whenever|while|whilst|though|although|because|unless|whether|where|why|how|then|thus|hence|however|therefore|perhaps|maybe|alas|indeed)[ \t]+)$/i;
const NUM_COORD_BEFORE_RE = /(?:\b\d+\b|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\b)[ \t]*(?:,[ \t]*)?(?:and|or|&|to)[ \t]+(?:(?:also|even|only|just|maybe|perhaps|about|around)[ \t]+)?$/i;
const TIME_CUE_BEFORE_RE = /\b(?:between|midnight|noon|from|until|till|after|before|around|about|since|at|by|past|o['’]clock|[ap]\.?m\.?)\b|\d:\d\d/i;
const PRONOUN_ONE_RE = /(?<=^|[\s“"‘'(—–-])1(?=['’](?:m|ve|d|ll)\b|[ \t]+(?:have|haven['’]t|don['’]t|think|know|feel|hope|wish|fear|believe|suppose|hate|love|want|need|wonder|remember|promise|swear|confess|doubt|guess|beg|pray)\b|[ \t]+am[ \t]+(?:not|sure|glad|sorry|afraid|certain|ready|happy|sad|ill|sick|tired|alone|wrong|right|going|coming|trying|feeling|thinking|writing|looking|waiting|leaving|telling|asking|grateful|thankful|bound|forced|obliged|compelled|resolved|determined|convinced|persuaded|inclined|disposed|unable|able|willing|anxious|eager|curious|surprised|astonished|amazed|pleased|delighted|horrified|terrified|frightened|alarmed|distressed|troubled|worried)\b)/g;

const BARE_PAGE_NUM_RE = /^\s*(?:[-—–[\]().]*\s*(\d{1,4})\s*[-—–[\]().]*|(?:page|p\.)\s*(\d{1,4}))\s*$/i;
const STRUCTURAL_HEAD_RE = /^(?:chapter|chap\.?|part|book|letter|canto|stave|act|scene|section|prologue|epilogue|preface|foreword|introduction|appendix|contents|index)\b/i;

function shouldSkipBook(workMeta) {
  if (!workMeta || typeof workMeta !== 'object') return true;
  if (workMeta.guide) return true;
  const kind = String(workMeta.kind || '').toLowerCase();
  return kind === 'poetry' || kind === 'drama';
}

function isEnglishLanguage(lang) {
  const s = String(lang || '').trim().toLowerCase();
  if (!s || s === 'none' || s === 'und' || s === 'unknown') return null;
  return s === 'en' || s === 'eng' || s.startsWith('en-') || s.startsWith('en_') || /^english\b/.test(s);
}

function remapBlockRanges(block, mapOffset, newLength) {
  for (const key of ['em', 'strong', 'sc', 'strike', '_code']) {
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
    block.refs = block.refs.map((r) => ({ ...r, at: Math.max(0, Math.min(newLength, mapOffset(r.at, 'start'))) }));
  }
  if (Array.isArray(block.pageBreaks) && block.pageBreaks.length) {
    block.pageBreaks = block.pageBreaks.map((pb) => ({ ...pb, offset: Math.max(0, Math.min(newLength, mapOffset(pb.offset, 'start'))) }));
  }
  if (Array.isArray(block._lineHyphenAt) && block._lineHyphenAt.length) {
    block._lineHyphenAt = block._lineHyphenAt.map((pos) => Math.max(0, Math.min(newLength, mapOffset(pos, 'start'))));
  }
}

function remapParallelRanges(container, idx, mapOffset, newLength) {
  for (const key of ['em', 'strong', 'sc', 'strike', '_code']) {
    if (!Array.isArray(container[key]) || !Array.isArray(container[key][idx])) continue;
    container[key][idx] = normalizeRanges(container[key][idx].map(([s, e]) => [mapOffset(s, 'start'), mapOffset(e, 'end')]), newLength);
  }
  if (Array.isArray(container.ruby) && Array.isArray(container.ruby[idx])) {
    container.ruby[idx] = normalizeReadings(container.ruby[idx].map(([s, e, r]) => [mapOffset(s, 'start'), mapOffset(e, 'end'), r]), newLength);
  }
}

function makeWordChecker() {
  const cache = new Map();
  return (w) => {
    const k = w.toLowerCase();
    if (!k || /[-\s]/.test(k)) return false;
    let hit = cache.get(k);
    if (hit === undefined) {
      const entries = lookup(k);
      hit = entries.some((e) => e.word.toLowerCase() === k || (e.form && e.form.toLowerCase() === k));
      if (cache.size < 20000) cache.set(k, hit);
    }
    return hit;
  };
}

function matchCase(source, target) {
  if (source === source.toUpperCase() && /\p{Lu}/u.test(source)) return target.toUpperCase();
  if (/^\p{Lu}/u.test(source)) return target[0].toUpperCase() + target.slice(1);
  return target;
}

/** Normalize a running-head core into compact lowercase letters/digits (collapsing OCR spaced capitals like "D R ACUL A"). */
function normalizeHeadCore(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Edit distance capped at maxDist (for minor OCR glitches in running heads like "BARKER'S" vs "HARKER'S"). */
function closeCore(a, b, maxDist = 1) {
  if (a === b) return true;
  if (!a || !b || a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > maxDist) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return false;
    prev = cur;
  }
  return prev[b.length] <= maxDist;
}

/** Parse a standalone block as a running-head candidate: `{ core, pageNum, hasNum, isAllCaps }` or null. */
function parseStandaloneHead(raw) {
  if (!raw || typeof raw !== 'string' || raw.length > 85) return null;
  const s = raw.trim();
  if (!s || s.length > 75) return null;
  if (/^["'“‘«_].*["'”’»_]$/.test(s)) return null;
  if (STRUCTURAL_HEAD_RE.test(s)) return null;
  const collapsed = s.replace(/\b(?:[A-Z][ \t]+){2,}[A-Z]+\b/g, (m) => m.replace(/[ \t]+/g, ''));
  const isAllCaps = /[A-Z]{2,}/.test(collapsed) && collapsed === collapsed.toUpperCase();
  if (!isAllCaps && /[.!?]$/.test(collapsed)) return null;

  let pageNum = null;
  let body = collapsed;
  const leadM = /^(\d{1,4})[.,\s]+(.+)$/.exec(body);
  const trailM = /^(.+?)[.,\s]+(\d{1,4})$/.exec(body);
  if (leadM && leadM[2].trim().length >= 3) {
    pageNum = Number(leadM[1]);
    body = leadM[2].trim();
  } else if (trailM && trailM[1].trim().length >= 3) {
    pageNum = Number(trailM[2]);
    body = trailM[1].trim();
  } else {
    // OCR'd page number before an ALL CAPS running head (e.g. "lo DRACULA", "l6o SONS AND LOVERS")
    const ocrLeadM = /^(?:[lIoO0-9]{1,4})[ \t]+([A-Z][A-Z0-9\s'’.,-]{3,})$/.exec(body);
    if (ocrLeadM && /[A-Z]{3,}/.test(ocrLeadM[1])) {
      body = ocrLeadM[1].trim();
      pageNum = -1;
    }
  }
  const words = body.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 10) return null;
  const core = normalizeHeadCore(body);
  if (core.length < 4 || /^\d+$/.test(core)) return null;
  return { core, pageNum, hasNum: pageNum !== null, isAllCaps };
}

/**
 * Parse a prepended running head embedded at the start of a prose `<p>` block (common in IA page-per-file EPUBs):
 * e.g. `8 SONS AND LOVERS to help in the private school...`
 *      `2 D R ACUL A it had struck me...`
 *      `12 A STUDY IN SCARLET, “Why, man...`
 *      `THE YOUNG LIFE OF PAUL 69 But when William went...`
 * Returns `{ core, pageNum, prefixLen }` or null.
 */
function parsePrependedHead(raw) {
  if (!raw || typeof raw !== 'string' || raw.length < 40) return null;
  const c0 = raw.charCodeAt(0);
  // Fast reject unless first char is ASCII digit, uppercase letter, or OCR digit lookalike (`l`, `o`).
  if (!((c0 >= 48 && c0 <= 57) || (c0 >= 65 && c0 <= 90) || c0 === 108 || c0 === 111)) return null;
  const s = raw.length > 180 ? raw.slice(0, 180) : raw;
  // Pattern 1: leading page number (or OCR'd digits like `lo`, `l6o`) + ALL CAPS head (incl. spaced caps) + mixed-case prose
  const m1 = /^((?:\d{1,4}|[lIoO][0-9oO]{1,3})[ \t]+([A-Z][A-Z'’.-]*(?:[ \t]+[A-Z][A-Z'’.-]*){0,16})[,.:]?[ \t]+)(?=[a-z“"‘'(]|[A-Z][a-z])/.exec(s);
  if (m1) {
    const numTok = m1[1].split(/[ \t]+/)[0];
    const pageNum = /^\d+$/.test(numTok) ? Number(numTok) : -1;
    const core = normalizeHeadCore(m1[2]);
    if (core.length >= 4 && !STRUCTURAL_HEAD_RE.test(m1[2])) {
      return { core, pageNum, prefixLen: m1[1].length };
    }
  }
  // Pattern 2: ALL CAPS head + page number + mixed-case prose
  const m2 = /^(([A-Z][A-Z'’.-]*(?:[ \t]+[A-Z][A-Z'’.-]*){1,14})[,.:]?[ \t]+(\d{1,4})[ \t]+)(?=[a-z“"‘'(]|[A-Z][a-z])/.exec(s);
  if (m2) {
    const core = normalizeHeadCore(m2[2]);
    if (core.length >= 5 && !STRUCTURAL_HEAD_RE.test(m2[2])) {
      return { core, pageNum: Number(m2[3]), prefixLen: m2[1].length };
    }
  }
  return null;
}

/** Add a core and all of its 1-char deletions into a lookup map for O(L) edit-distance-1 matching. */
function indexOneDeletions(map, core, value) {
  const push = (k) => {
    let list = map.get(k);
    if (!list) {
      list = [];
      map.set(k, list);
    }
    if (list.length < 8 && !list.includes(value)) list.push(value);
  };
  push(core);
  if (core.length >= 6 && core.length <= 64) {
    for (let i = 0; i < core.length; i++) {
      push(core.slice(0, i) + core.slice(i + 1));
    }
  }
}

/** Find a 1-edit match for `core` in a 1-deletion index in O(core.length) time. */
function lookupCloseInIndex(map, core, getCore) {
  const tryKey = (k) => {
    const list = map.get(k);
    if (!list) return null;
    for (const item of list) {
      if (closeCore(getCore(item), core, 1)) return item;
    }
    return null;
  };
  const direct = tryKey(core);
  if (direct) return direct;
  if (core.length >= 6 && core.length <= 64) {
    for (let i = 0; i < core.length; i++) {
      const hit = tryKey(core.slice(0, i) + core.slice(i + 1));
      if (hit) return hit;
    }
  }
  return null;
}

/** Collect confirmed repeating running-head cores across all chapters of the book in strictly linear time. */
function detectRunningHeadCores(workMeta, chapters) {
  const knownTitles = new Set();
  for (const t of [workMeta.title, workMeta.short, workMeta.author]) {
    const c = normalizeHeadCore(t);
    if (c.length >= 4 && c.length <= 64) knownTitles.add(c);
  }
  for (const ch of chapters) {
    if (knownTitles.size >= 200) break;
    const c = normalizeHeadCore(ch.title);
    if (c.length >= 4 && c.length <= 64 && !STRUCTURAL_HEAD_RE.test(ch.title || '')) knownTitles.add(c);
  }

  // Pass 1 (O(N)): Count exact candidate cores in a Map.
  const exact = new Map(); // core -> { core, count, numberedCount, distinctNums: Set, nonOpeningCount }
  const record = (core, pageNum, isOpening) => {
    let g = exact.get(core);
    if (!g) {
      g = { core, count: 0, numberedCount: 0, distinctNums: new Set(), nonOpeningCount: 0 };
      exact.set(core, g);
    }
    g.count++;
    if (!isOpening) g.nonOpeningCount++;
    if (pageNum !== null) {
      g.numberedCount++;
      if (pageNum > 0 && g.distinctNums.size < 5) g.distinctNums.add(pageNum);
    }
  };

  for (const ch of chapters) {
    if (ch.form === 'verse') continue;
    const blocks = ch.blocks || [];
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (!PROSE_KINDS.has(b.kind) || !b.text) continue;
      if ((b.fn && b.fn.length) || (b.refs && b.refs.length)) continue;
      const isOpening = bi === 0 || (bi === 1 && blocks[0]?.kind === 'h');
      const standalone = parseStandaloneHead(b.text);
      if (standalone) {
        record(standalone.core, standalone.pageNum, isOpening);
        continue;
      }
      if (b.kind === 'p') {
        const prep = parsePrependedHead(b.text);
        if (prep) record(prep.core, prep.pageNum, false);
      }
    }
  }

  // Pass 2: Seed canonical groups from repeating cores (count >= 2) and known titles (capped to avoid quadratic work).
  const seeds = [];
  const seededCores = new Set();
  for (const g of exact.values()) {
    if (g.count >= 2 || knownTitles.has(g.core)) {
      seeds.push(g);
      seededCores.add(g.core);
    }
  }
  if (seeds.length > 200) {
    seeds.sort((a, b) => b.count - a.count);
    seeds.length = 200;
    seededCores.clear();
    for (const s of seeds) seededCores.add(s.core);
  } else {
    seeds.sort((a, b) => b.count - a.count);
  }
  for (const t of knownTitles) {
    if (seeds.length >= 250) break;
    if (!seededCores.has(t)) {
      seeds.push({ core: t, count: 0, numberedCount: 0, distinctNums: new Set(), nonOpeningCount: 0 });
      seededCores.add(t);
    }
  }
  if (!seeds.length) return { list: [], set: new Set(), delIndex: new Map() };

  const mergeInto = (dst, src) => {
    dst.count += src.count;
    dst.numberedCount += src.numberedCount;
    dst.nonOpeningCount += src.nonOpeningCount;
    for (const n of src.distinctNums) {
      if (dst.distinctNums.size >= 5) break;
      dst.distinctNums.add(n);
    }
  };

  // Merge 1-edit OCR variations among canonical seeds using a 1-deletion index.
  const groups = [];
  const seedDelIndex = new Map();
  const seedLengths = new Set();
  for (const s of seeds) {
    const existing = lookupCloseInIndex(seedDelIndex, s.core, (g) => g.core);
    if (existing) {
      mergeInto(existing, s);
    } else {
      const copy = {
        core: s.core,
        count: s.count,
        numberedCount: s.numberedCount,
        distinctNums: new Set(s.distinctNums),
        nonOpeningCount: s.nonOpeningCount,
      };
      groups.push(copy);
      indexOneDeletions(seedDelIndex, copy.core, copy);
      seedLengths.add(copy.core.length - 1);
      seedLengths.add(copy.core.length);
      seedLengths.add(copy.core.length + 1);
    }
  }

  // Fold any singleton 1-edit OCR variants (count === 1) into their matching seed group in O(L) each.
  for (const g of exact.values()) {
    if (seededCores.has(g.core)) continue;
    if (g.core.length < 6 || !seedLengths.has(g.core.length)) continue;
    const hit = lookupCloseInIndex(seedDelIndex, g.core, (x) => x.core);
    if (hit) mergeInto(hit, g);
  }

  const titleDelIndex = new Map();
  for (const t of knownTitles) indexOneDeletions(titleDelIndex, t, t);

  const confirmedList = [];
  const confirmedSet = new Set();
  const confirmedDelIndex = new Map();
  for (const g of groups) {
    if (confirmedList.length >= 50) break;
    const matchesKnownTitle = knownTitles.has(g.core) || Boolean(lookupCloseInIndex(titleDelIndex, g.core, (t) => t));
    const hasIncreasingNums = g.distinctNums.size >= 3;
    const isConfirmed =
      (hasIncreasingNums && g.count >= 3) ||
      (matchesKnownTitle && g.count >= 3 && g.nonOpeningCount >= 2);
    if (isConfirmed) {
      confirmedList.push(g.core);
      confirmedSet.add(g.core);
      indexOneDeletions(confirmedDelIndex, g.core, g.core);
    }
  }
  return { list: confirmedList, set: confirmedSet, delIndex: confirmedDelIndex };
}

function matchesConfirmedCore(core, confirmedHeads) {
  if (!confirmedHeads || !confirmedHeads.list.length) return false;
  if (confirmedHeads.set.has(core)) return true;
  return Boolean(lookupCloseInIndex(confirmedHeads.delIndex, core, (c) => c));
}

/**
 * Decide which standalone numeric blocks are true repeating page numbers (strictly guarding
 * against numbered chapter titles or isolated years like `1908`).
 */
function findStandalonePageNumberBlocks(chapters, confirmedHeads = null) {
  const hasConfirmedHeads = Boolean(confirmedHeads && confirmedHeads.list && confirmedHeads.list.length > 0);
  const candidates = []; // [{ ch, bi, num, block, explicitLabel, isYear, splitsSentence }]
  for (const ch of chapters) {
    if (ch.form === 'verse') continue;
    const blocks = ch.blocks || [];
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if ((b.kind !== 'p' && b.kind !== 'h') || !b.text || b.text.length > 32) continue;
      if (b.kind === 'h' && bi === 0) continue; // never strip a chapter's opening heading
      if ((b.fn && b.fn.length) || (b.refs && b.refs.length)) continue;
      const m = BARE_PAGE_NUM_RE.exec(b.text);
      if (!m) continue;
      const explicitLabel = Boolean(m[2]);
      const num = Number(m[1] || m[2]);
      if (!Number.isFinite(num) || num <= 0 || num > 3000) continue;
      const prev = blocks[bi - 1];
      const next = blocks[bi + 1];
      const splitsSentence = Boolean(
        prev && next && prev.kind === 'p' && next.kind === 'p' &&
        prev.text && next.text &&
        prev.text.length >= 25 &&
        /(?:\p{L}|[,;]["”’]?)\s*$/u.test(prev.text.slice(-32)) &&
        /^\s*\p{Ll}/u.test(next.text.slice(0, 16))
      );
      const isYear = !explicitLabel && num >= 1500 && num <= 2100;
      candidates.push({ ch, bi, num, block: b, explicitLabel, isYear, splitsSentence });
    }
  }

  if (candidates.length < 2) return new Set();

  // Partition candidates into contiguous increasing runs (`0 < diff <= 20`) so earlier page labels
  // (e.g. `Page 10`, `Page 11`) never lend pagination evidence to an unrelated chronology run (`1880`, `1890`, `1900`).
  const runs = [];
  let curRun = [candidates[0]];
  for (let i = 1; i < candidates.length; i++) {
    const diff = candidates[i].num - candidates[i - 1].num;
    if (diff > 0 && diff <= 20) {
      curRun.push(candidates[i]);
    } else {
      runs.push(curRun);
      curRun = [candidates[i]];
    }
  }
  runs.push(curRun);

  const confirmed = new Set();
  for (const run of runs) {
    const runExplicit = run.filter((c) => c.explicitLabel).length;
    const runSplits = run.filter((c) => c.splitsSentence && !c.isYear).length;
    const runMin = run[0].num;
    const runHasSequence = run.length >= 3;
    const runHasEvidence = runExplicit >= 2 || runSplits >= 1 || hasConfirmedHeads;

    for (const c of run) {
      if (c.explicitLabel && (runExplicit >= 2 || c.splitsSentence)) {
        confirmed.add(c.block);
      } else if (c.splitsSentence && (!c.isYear || (runHasSequence && runMin < 1000))) {
        confirmed.add(c.block);
      } else if (runHasSequence && runHasEvidence && (!c.isYear || runMin < 1000)) {
        confirmed.add(c.block);
      }
    }
  }
  return confirmed;
}

/** Check whether removing `^` from `left + '^' + right` yields the single valid word reading. */
function isUniqueCaretWord(left, right, bookWords, isEnglish, isDictWord) {
  const joined = (left + right).toLowerCase();
  if (joined.length < 4) return false;
  const known = (w) => (bookWords.get(w) || 0) > 0 || (isEnglish && isDictWord(w));
  if (!known(joined)) return false;
  // Verify no single-letter substitution `left + c + right` is also a valid word (uniqueness check).
  const l = left.toLowerCase();
  const r = right.toLowerCase();
  for (let code = 97; code <= 122; code++) {
    const alt = l + String.fromCharCode(code) + r;
    if (alt !== joined && known(alt)) return false;
  }
  return true;
}

function overlapsProtected(protectedRanges, s, e) {
  if (!protectedRanges || !protectedRanges.length) return false;
  let lo = 0;
  let hi = protectedRanges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (protectedRanges[mid][1] <= s) lo = mid + 1;
    else hi = mid;
  }
  return lo < protectedRanges.length && protectedRanges[lo][0] < e;
}

function mendInlineScanFaults(text, { isEnglish, bookWords, isDictWord, protectedRanges = null }) {
  if (!text || typeof text !== 'string') return { text: text || '', edits: [], count: 0, mapOffset: (p) => p };
  const edits = [];
  const pushEdit = (start, end, replace) => {
    if (overlapsProtected(protectedRanges, start, end)) return;
    edits.push({ start, end, replace });
  };

  // 1. Latin presentation ligatures (ﬁ ﬂ ﬀ ﬃ ﬄ ﬅ ﬆ) -> plain letters.
  if (LIGATURE_RE.test(text)) {
    LIGATURE_RE.lastIndex = 0;
    let m;
    while ((m = LIGATURE_RE.exec(text)) !== null) {
      pushEdit(m.index, m.index + 1, LIGATURE_MAP[m[0]]);
    }
  }

  // 2. Stray OCR caret inside a word (`w^hich` -> `which`, `Eur^ope` -> `Europe`) ONLY when uniquely a word.
  if (text.includes('^') && bookWords && isDictWord) {
    const caretRe = /(?<![\p{L}\p{N}])(\p{L}+)\^(\p{L}+)(?![\p{L}\p{N}])/gu;
    let m;
    while ((m = caretRe.exec(text)) !== null) {
      if (m[1].length + m[2].length > 48) continue;
      if (isUniqueCaretWord(m[1], m[2], bookWords, isEnglish, isDictWord)) {
        const caretPos = m.index + m[1].length;
        pushEdit(caretPos, caretPos + 1, '');
      }
    }
  }

  // 3. English-only unambiguous OCR words (`tlie` -> `the`, `"1 don't"` -> `"I don't"`).
  if (isEnglish) {
    UNAMBIGUOUS_OCR_RE.lastIndex = 0;
    let m;
    while ((m = UNAMBIGUOUS_OCR_RE.exec(text)) !== null) {
      const target = UNAMBIGUOUS_OCR_WORDS.get(m[1].toLowerCase());
      if (target) pushEdit(m.index, m.index + m[1].length, matchCase(m[1], target));
    }
    if (text.includes('1')) {
      PRONOUN_ONE_RE.lastIndex = 0;
      while ((m = PRONOUN_ONE_RE.exec(text)) !== null) {
        const before = text.slice(Math.max(0, m.index - 32), m.index);
        if (!PRONOUN_ONE_BEFORE_RE.test(before)) continue;
        const after = text.slice(m.index + 1, m.index + 8);
        if (!/^['’]/.test(after) && NUM_COORD_BEFORE_RE.test(before)) continue;
        if (/^[ \t]+am\b/.test(after)) {
          const wider = text.slice(Math.max(0, m.index - 40), m.index).replace(/^.*[.!?"“]/, '');
          if (TIME_CUE_BEFORE_RE.test(wider)) continue;
        }
        pushEdit(m.index, m.index + 1, 'I');
      }
    }
  }

  if (!edits.length) return { text, edits: [], count: 0, mapOffset: (p) => p };
  const { text: nextText, mapOffset } = applyEdits(text, edits);
  return { text: nextText, edits, count: edits.length, mapOffset };
}

function acrossPages(left, right) {
  const end = left.pages?.[1] ?? left.page, start = right.pages?.[0] ?? right.page;
  return (end != null && start != null && start !== end) ||
    right.pageBreaks?.some(p => p.offset === 0) || left.pageBreaks?.some(p => p.offset === left.text?.length);
}

// A writer may regularly break a thought across paragraphs. Count before
// changing any chapter, including short lines that would not be joined alone.
function rareBreaks(chapters) {
  let pairs = 0, cuts = 0;
  for (const ch of chapters) {
    if (ch.form === 'verse') continue;
    const blocks = ch.blocks || [];
    for (let i = 1; i < blocks.length; i++) {
      const a = blocks[i - 1], b = blocks[i];
      if (a.kind !== 'p' || b.kind !== 'p' || acrossPages(a, b)) continue;
      pairs++;
      if (shouldMergeCutParagraphs(a, b, { alreadyChained: true }) && ++cuts > 2) return false;
    }
  }
  return cuts > 0 && pairs >= 200 * cuts;
}

function shouldMergeCutParagraphs(prev, next, { alreadyChained = false } = {}) {
  if (!prev || !next || prev.kind !== next.kind) return false;
  if (prev.kind !== 'p' && prev.kind !== 'quote') return false;
  // Leave a soft-hyphenated paragraph split (`Wait\u00AD` / `ing`) to `mendBrokenWordsInBook` so no space is inserted inside the word.
  if (prev._endsSoftHyphen) return false;
  const rawA = prev.text || '';
  const rawB = next.text || '';
  if ((!alreadyChained && rawA.length < 30) || rawB.length < 4) return false;
  // Check edges first in O(1) before inspecting whole paragraphs.
  const bHead = rawB.slice(0, 32).trimStart();
  if (bHead.length < 4 || !/^\p{Ll}/u.test(bHead)) return false;
  if (/^by\s+\p{Lu}/u.test(bHead)) return false;
  if (/^(?:[a-z]|[ivx]{1,4})[.)]\s+/u.test(bHead)) return false;
  const aTail = rawA.slice(-32).trimEnd();
  if (!/(?:\p{L}|[,;]["”’]?)$/u.test(aTail)) return false;
  if (!alreadyChained) {
    if (rawA.trimEnd().length < 30) return false;
    // Never merge ALL CAPS headings/bylines (including spaced caps): exits at first lowercase letter in O(1).
    if (!/\p{Ll}/u.test(rawA) && /[A-Z]{3,}/.test(rawA.slice(0, 200).replace(/\s+/g, ''))) return false;
  }
  return true;
}

/** Assemble a chain of cut-paragraph joins into `chain[0]` in a single linear pass. */
function finalizeCutParagraphChain(chain) {
  if (chain.length <= 1) return;
  const first = chain[0];
  const parts = [];
  const offsets = [];
  let cursor = 0;

  for (let k = 0; k < chain.length; k++) {
    const t = chain[k].text || '';
    if (k > 0) cursor += 1; // single space separator
    offsets.push(cursor);
    parts.push(t);
    cursor += t.length;
  }

  const fullText = parts.join(' ');
  for (const key of ['em', 'strong', 'sc', 'strike', '_code']) {
    const acc = [];
    for (let k = 0; k < chain.length; k++) {
      const list = chain[k][key];
      if (!Array.isArray(list) || !list.length) continue;
      const off = offsets[k];
      for (const r of list) acc.push([r[0] + off, r[1] + off]);
    }
    const merged = normalizeRanges(acc, fullText.length);
    if (merged.length) first[key] = merged;
    else delete first[key];
  }

  const rubyAcc = [];
  for (let k = 0; k < chain.length; k++) {
    const list = chain[k].ruby;
    if (!Array.isArray(list) || !list.length) continue;
    const off = offsets[k];
    for (const r of list) rubyAcc.push([r[0] + off, r[1] + off, r[2]]);
  }
  const mergedRuby = normalizeReadings(rubyAcc, fullText.length);
  if (mergedRuby.length) first.ruby = mergedRuby;
  else delete first.ruby;

  const refs = [];
  const fnSet = new Set();
  const pbs = [];
  const lineHyphens = [];
  let prevEndPage = Array.isArray(first.pages) ? first.pages[1] : first.page;
  let lastEndPage = prevEndPage;

  for (let k = 0; k < chain.length; k++) {
    const blk = chain[k];
    const off = offsets[k];
    if (Array.isArray(blk.refs)) {
      for (const r of blk.refs) refs.push({ ...r, at: r.at + off });
    }
    if (Array.isArray(blk.fn)) {
      for (const f of blk.fn) fnSet.add(f);
    }
    if (Array.isArray(blk._lineHyphenAt)) {
      for (const pos of blk._lineHyphenAt) lineHyphens.push(pos + off);
    }
    if (k === 0) {
      if (Array.isArray(blk.pageBreaks)) {
        for (const pb of blk.pageBreaks) pbs.push(pb);
      }
    } else if (first.page != null || blk.page != null) {
      const nextStartPage = Array.isArray(blk.pages) ? blk.pages[0] : blk.page;
      const nextEndPage = Array.isArray(blk.pages) ? blk.pages[1] : blk.page;
      if (nextStartPage != null && prevEndPage != null && nextStartPage !== prevEndPage) {
        pbs.push({ offset: off, page: nextStartPage, pageLabel: blk.pageLabel || String(nextStartPage) });
      }
      if (Array.isArray(blk.pageBreaks)) {
        for (const pb of blk.pageBreaks) pbs.push({ ...pb, offset: pb.offset + off });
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
  first._endsSoftHyphen = Boolean(chain[chain.length - 1]._endsSoftHyphen);
  if (lineHyphens.length) first._lineHyphenAt = lineHyphens;
}

function updateTocChars(nodes, charsById) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (n && typeof n.textId === 'string' && charsById.has(n.textId)) n.chars = charsById.get(n.textId);
    if (Array.isArray(n?.children)) updateTocChars(n.children, charsById);
  }
}

function stripTempCodeRanges(builtTexts) {
  if (!Array.isArray(builtTexts)) return;
  for (const t of builtTexts) {
    const ch = t?.data;
    if (!ch) continue;
    for (const b of ch.blocks || []) if (b && '_code' in b) delete b._code;
    for (const fn of ch.footnotes || []) if (fn && '_code' in fn) delete fn._code;
  }
}

/**
 * Mend repeating running heads, repeating standalone page numbers, cut paragraphs, ligatures,
 * and unambiguous single-reading OCR faults across a newly imported book.
 */
function makeScanFaultsRunner(workMeta, builtTexts, options = {}) {
  const { preserveBlockIds = false, canRemoveBlock = null, canMergeBlocks = null, report = null, keepCodeRanges = false } = options || {};
  const chapters = builtTexts.map((t) => t.data);
  const confirmedHeads = detectRunningHeadCores(workMeta, chapters);
  const hasConfirmedHeads = confirmedHeads.list.length > 0;
  const pageNumBlocks = findStandalonePageNumberBlocks(chapters, confirmedHeads);
  const rare = rareBreaks(chapters);

  // Lazy shared vocab + dictionary only if needed for `^` carets or unknown-language fallback.
  let vocab = options.vocab || null;
  let isDictWord = null;
  const ensureVocab = () => {
    if (!vocab) vocab = typeof options.getVocab === 'function' ? options.getVocab() : buildBookVocabulary(chapters);
    if (!isDictWord) isDictWord = makeWordChecker();
  };

  const explicitEn = isEnglishLanguage(workMeta.language);
  let totalMends = 0;
  const changedChars = new Map();

  function runChapter(ch) {
    if (ch.form === 'verse') return;
    const blocks = ch.blocks || [];
    if (!blocks.length) return;

    let chapChanged = false;
    let structureChanged = false;
    const oldIdToNewBlock = new Map();

    // Pass 1: Remove confirmed repeating running heads & page numbers, and strip prepended running heads.
    const kept = [];
    const pageStarts = new Set();
    let afterMarker = false;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      const isOpening = bi === 0 || (bi === 1 && blocks[0]?.kind === 'h');
      const hasNotes = Boolean((b.fn && b.fn.length) || (b.refs && b.refs.length));

      if (!hasNotes && pageNumBlocks.has(b) && (!canRemoveBlock || canRemoveBlock(b))) {
        afterMarker = true;
        if (report) {
          report.removed.add(b.id);
          report.ops.push({ type: 'remove', chId: ch.id, blockId: b.id });
        }
        totalMends++;
        chapChanged = true;
        structureChanged = true;
        continue;
      }

      if (!hasNotes && !isOpening && PROSE_KINDS.has(b.kind) && hasConfirmedHeads) {
        const standalone = parseStandaloneHead(b.text);
        if (standalone && matchesConfirmedCore(standalone.core, confirmedHeads) && (!canRemoveBlock || canRemoveBlock(b))) {
          afterMarker = true;
          if (report) {
            report.removed.add(b.id);
            report.ops.push({ type: 'remove', chId: ch.id, blockId: b.id });
          }
          totalMends++;
          chapChanged = true;
          structureChanged = true;
          continue;
        }
      }

      if (b.kind === 'p' && b.text && hasConfirmedHeads) {
        const prep = parsePrependedHead(b.text);
        if (prep && matchesConfirmedCore(prep.core, confirmedHeads)) {
          afterMarker = true;
          const editList = [{ start: 0, end: prep.prefixLen, replace: '' }];
          const { text, mapOffset } = applyEdits(b.text, editList);
          b.text = text;
          remapBlockRanges(b, mapOffset, b.text.length);
          if (report) report.ops.push({ type: 'edit', chId: ch.id, blockId: b.id, edits: editList });
          totalMends++;
          chapChanged = true;
        }
      }

      if (afterMarker) pageStarts.add(b);
      afterMarker = false;
      kept.push(b);
      oldIdToNewBlock.set(b.id, b);
    }

    // Pass 2: Rejoin paragraphs cut in two by a page break (mid-sentence end + lowercase start).
    const merged = [];
    for (let i = 0; i < kept.length; i++) {
      const first = kept[i];
      const chain = [first];
      let chainLength = first.text?.length || 0;
      while (
        i + 1 < kept.length &&
        (pageStarts.has(kept[i + 1]) || acrossPages(kept[i], kept[i + 1]) ||
          (rare && kept[i].kind === 'p' && kept[i].text?.length >= 80 && kept[i + 1].text?.length >= 80)) &&
        (!canMergeBlocks || canMergeBlocks(first, kept[i + 1])) &&
        shouldMergeCutParagraphs(chain[chain.length - 1], kept[i + 1], { alreadyChained: chain.length > 1 })
      ) {
        const next = kept[++i];
        if (report) {
          report.ops.push({ type: 'merge', chId: ch.id, fromId: next.id, intoId: first.id, offset: chainLength + 1, clampPrev: chainLength });
          chainLength += 1 + next.text.length;
        }
        chain.push(next);
        oldIdToNewBlock.set(next.id, first);
        totalMends++;
        chapChanged = true;
        structureChanged = true;
      }
      if (chain.length > 1) finalizeCutParagraphChain(chain);
      merged.push(first);
    }

    // Pass 3: Inline ligatures and unambiguous single-reading OCR faults.
    const chapLang = ch.lang || '';
    const chapExplicitEn = chapLang ? isEnglishLanguage(chapLang) : explicitEn;
    for (const b of merged) {
      if (!PROSE_KINDS.has(b.kind) || !b.text) continue;
      const hasLig = LIGATURE_RE.test(b.text);
      LIGATURE_RE.lastIndex = 0;
      const hasCaret = b.text.includes('^');
      const hasOne = b.text.includes('1');
      const hasOcr = UNAMBIGUOUS_OCR_RE.test(b.text);
      UNAMBIGUOUS_OCR_RE.lastIndex = 0;
      if (!(hasLig || hasCaret || hasOne || hasOcr)) continue;

      const bLang = b.lang || '';
      const bExplicitEn = bLang ? isEnglishLanguage(bLang) : chapExplicitEn;
      if (!hasLig && !hasCaret && bExplicitEn === false) continue;
      if (hasCaret || bExplicitEn === null) ensureVocab();
      const isEnglish = bExplicitEn !== null ? bExplicitEn : vocab.detectedEn;

      const res = mendInlineScanFaults(b.text, {
        isEnglish,
        bookWords: vocab ? vocab.words : null,
        isDictWord,
        protectedRanges: b._code,
      });
      if (res.count > 0) {
        b.text = res.text;
        remapBlockRanges(b, res.mapOffset, b.text.length);
        if (report) report.ops.push({ type: 'edit', chId: ch.id, blockId: b.id, edits: res.edits });
        totalMends += res.count;
        chapChanged = true;
      }
    }

    // Also normalize ligatures / unambiguous OCR faults inside footnote paragraphs (recording exact edits for Step back).
    for (const fn of ch.footnotes || []) {
      if (!Array.isArray(fn.paragraphs)) continue;
      const fnEdits = [];
      let origParaOffset = 0;
      for (let pi = 0; pi < fn.paragraphs.length; pi++) {
        const p = fn.paragraphs[pi];
        const origLen = typeof p === 'string' ? p.length : 0;
        const hasLig = p ? LIGATURE_RE.test(p) : false;
        LIGATURE_RE.lastIndex = 0;
        const hasCaret = p ? p.includes('^') : false;
        const hasOne = p ? p.includes('1') : false;
        const hasOcr = p ? UNAMBIGUOUS_OCR_RE.test(p) : false;
        UNAMBIGUOUS_OCR_RE.lastIndex = 0;
        if ((hasLig || hasCaret || hasOne || hasOcr) && (hasLig || hasCaret || chapExplicitEn !== false)) {
          if (hasCaret || chapExplicitEn === null) ensureVocab();
          const isEnglish = chapExplicitEn !== null ? chapExplicitEn : vocab.detectedEn;
          const res = mendInlineScanFaults(p, {
            isEnglish,
            bookWords: vocab ? vocab.words : null,
            isDictWord,
            protectedRanges: fn._code?.[pi],
          });
          if (res.count > 0) {
            fn.paragraphs[pi] = res.text;
            remapParallelRanges(fn, pi, res.mapOffset, res.text.length);
            for (const ed of res.edits || []) {
              fnEdits.push({ start: origParaOffset + ed.start, end: origParaOffset + ed.end, replace: ed.replace });
            }
            totalMends += res.count;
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

    if (structureChanged) {
      const idRemap = new Map();
      for (let bi = 0; bi < merged.length; bi++) {
        const b = merged[bi];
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
      ch.blocks = merged;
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
    chapters,
    runChapter,
    finish() {
      if (changedChars.size > 0 && Array.isArray(workMeta.toc)) {
        updateTocChars(workMeta.toc, changedChars);
      }
      if (!keepCodeRanges) stripTempCodeRanges(builtTexts);
      return { changed: totalMends > 0, count: totalMends };
    },
  };
}

export function mendScanFaultsInBook(workMeta, builtTexts, options = {}) {
  if (!Array.isArray(builtTexts) || !builtTexts.length || shouldSkipBook(workMeta)) {
    if (!options?.keepCodeRanges) stripTempCodeRanges(builtTexts);
    return { changed: false, count: 0 };
  }
  const runner = makeScanFaultsRunner(workMeta, builtTexts, options);
  for (const ch of runner.chapters) runner.runChapter(ch);
  return runner.finish();
}

/** Yielding version of `mendScanFaultsInBook` for background mending so the event loop stays responsive. */
export async function mendScanFaultsInBookAsync(workMeta, builtTexts, options = {}) {
  if (!Array.isArray(builtTexts) || !builtTexts.length || shouldSkipBook(workMeta)) {
    if (!options?.keepCodeRanges) stripTempCodeRanges(builtTexts);
    return { changed: false, count: 0 };
  }
  const yieldTurn = options.yieldTurn || (() => new Promise((r) => setImmediate(r)));
  const runner = makeScanFaultsRunner(workMeta, builtTexts, options);
  for (let i = 0; i < runner.chapters.length; i++) {
    runner.runChapter(runner.chapters[i]);
    if (i + 1 < runner.chapters.length) await yieldTurn();
  }
  return runner.finish();
}
