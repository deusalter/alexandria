// Mends repeating running heads, repeating standalone page numbers, paragraphs cut in two by a page break,
// Latin presentation ligatures, and unambiguous single-reading OCR artifacts in newly imported prose books.
// Never alters poetry, plays, verse, tables, code, or ambiguous text.
import { lookup } from '../dictionary/english.mjs';
import { countTextWords, normalizeRanges, normalizeReadings } from './common.mjs';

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

function applyEdits(text, rawEdits) {
  if (!rawEdits || !rawEdits.length) return { text, mapOffset: (p) => p };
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
      if (pos >= e.end) delta += newLen - oldLen;
      else {
        const base = e.start + delta;
        return side === 'end' ? base + newLen : base + Math.min(pos - e.start, newLen);
      }
    }
    return pos + delta;
  };
  return { text: out, mapOffset };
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
  const s = String(raw || '').trim();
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
  const s = String(raw || '');
  if (s.length < 40) return null;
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

/** Collect confirmed repeating running-head cores across all chapters of the book. */
function detectRunningHeadCores(workMeta, chapters) {
  const knownTitles = new Set();
  for (const t of [workMeta.title, workMeta.short, workMeta.author]) {
    const c = normalizeHeadCore(t);
    if (c.length >= 4) knownTitles.add(c);
  }
  for (const ch of chapters) {
    const c = normalizeHeadCore(ch.title);
    if (c.length >= 4 && !STRUCTURAL_HEAD_RE.test(ch.title || '')) knownTitles.add(c);
  }

  // Group candidate cores (merging 1-edit OCR typos into their canonical core when >= 6 chars).
  const groups = []; // [{ core, count, numberedCount, distinctNums: Set, nonOpeningCount }]
  const findGroup = (core) => groups.find((g) => g.core === core || closeCore(g.core, core, 1));
  const record = (core, pageNum, isOpening) => {
    let g = findGroup(core);
    if (!g) {
      g = { core, count: 0, numberedCount: 0, distinctNums: new Set(), nonOpeningCount: 0 };
      groups.push(g);
    }
    g.count++;
    if (!isOpening) g.nonOpeningCount++;
    if (pageNum !== null) {
      g.numberedCount++;
      if (pageNum > 0) g.distinctNums.add(pageNum);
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

  const confirmed = [];
  for (const g of groups) {
    const matchesKnownTitle = [...knownTitles].some((t) => g.core === t || closeCore(g.core, t, 1));
    const hasIncreasingNums = g.distinctNums.size >= 3;
    const isConfirmed =
      (hasIncreasingNums && g.count >= 3) ||
      (matchesKnownTitle && g.count >= 3 && g.nonOpeningCount >= 2);
    if (isConfirmed) confirmed.push(g.core);
  }
  return confirmed;
}

function matchesConfirmedCore(core, confirmedCores) {
  return confirmedCores.some((c) => c === core || closeCore(c, core, 1));
}

/**
 * Decide which standalone numeric blocks are true repeating page numbers (strictly guarding
 * against numbered chapter titles or isolated years like `1908`).
 */
function findStandalonePageNumberBlocks(chapters, confirmedHeads = []) {
  const candidates = []; // [{ ch, bi, num, block, explicitLabel, isYear, splitsSentence }]
  for (const ch of chapters) {
    if (ch.form === 'verse') continue;
    const blocks = ch.blocks || [];
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if ((b.kind !== 'p' && b.kind !== 'h') || !b.text) continue;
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
        /(?:\p{L}|[,;]["”’]?)$/u.test(prev.text.trim()) &&
        /^\p{Ll}/u.test(next.text.trim())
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
    const runHasEvidence = runExplicit >= 2 || runSplits >= 1 || confirmedHeads.length > 0;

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

function mendInlineScanFaults(text, { isEnglish, bookWords, isDictWord, protectedRanges = null }) {
  if (!text || typeof text !== 'string') return { text: text || '', edits: [], count: 0, mapOffset: (p) => p };
  const edits = [];
  const covered = Array.isArray(protectedRanges) ? protectedRanges.map(([a, b]) => [a, b]) : [];
  const overlaps = (s, e) => covered.some(([a, b]) => s < b && e > a);
  const pushEdit = (start, end, replace) => {
    if (overlaps(start, end)) return;
    covered.push([start, end]);
    edits.push({ start, end, replace });
  };

  // 1. Latin presentation ligatures (ﬁ ﬂ ﬀ ﬃ ﬄ ﬅ ﬆ) -> plain letters.
  if (LIGATURE_RE.test(text)) {
    LIGATURE_RE.lastIndex = 0;
    for (const m of text.matchAll(LIGATURE_RE)) {
      pushEdit(m.index, m.index + 1, LIGATURE_MAP[m[0]]);
    }
  }

  // 2. Stray OCR caret inside a word (`w^hich` -> `which`, `Eur^ope` -> `Europe`) ONLY when uniquely a word.
  if (text.includes('^')) {
    for (const m of text.matchAll(/(?<![\p{L}\p{N}])(\p{L}+)\^(\p{L}+)(?![\p{L}\p{N}])/gu)) {
      if (isUniqueCaretWord(m[1], m[2], bookWords, isEnglish, isDictWord)) {
        const caretPos = m.index + m[1].length;
        pushEdit(caretPos, caretPos + 1, '');
      }
    }
  }

  // 3. English-only unambiguous OCR words (`tlie` -> `the`, `"1 don't"` -> `"I don't"`).
  if (isEnglish) {
    for (const m of text.matchAll(UNAMBIGUOUS_OCR_RE)) {
      const target = UNAMBIGUOUS_OCR_WORDS.get(m[1].toLowerCase());
      if (target) pushEdit(m.index, m.index + m[1].length, matchCase(m[1], target));
    }
    if (text.includes('1')) {
      for (const m of text.matchAll(PRONOUN_ONE_RE)) {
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

function shouldMergeCutParagraphs(prev, next) {
  if (!prev || !next || prev.kind !== next.kind) return false;
  if (prev.kind !== 'p' && prev.kind !== 'quote') return false;
  // Leave a soft-hyphenated paragraph split (`Wait\u00AD` / `ing`) to `mendBrokenWordsInBook` so no space is inserted inside the word.
  if (prev._endsSoftHyphen) return false;
  const a = (prev.text || '').trimEnd();
  const b = (next.text || '').trimStart();
  if (a.length < 30 || b.length < 4) return false;
  // Never merge ALL CAPS headings/bylines (including spaced caps) or author lines ("by Mary Shelley").
  if (a === a.toUpperCase() && /[A-Z]{3,}/.test(a.replace(/\s+/g, ''))) return false;
  if (/^by\s+\p{Lu}/u.test(b)) return false;
  // `prev` must clearly end mid-sentence (letter, comma, or semicolon; never `.!?…:—–)` or digits).
  if (!/(?:\p{L}|[,;]["”’]?)$/u.test(a)) return false;
  // `next` must begin with a lowercase letter (and not a list label like `a)` or `i.`).
  if (!/^\p{Ll}/u.test(b)) return false;
  if (/^(?:[a-z]|[ivx]{1,4})[.)]\s+/u.test(b)) return false;
  return true;
}

function mergeRangeList(a, b, offset) {
  const out = [];
  if (Array.isArray(a)) for (const r of a) out.push(r);
  if (Array.isArray(b)) for (const r of b) out.push([r[0] + offset, r[1] + offset, ...r.slice(2)]);
  return out;
}

function mergeParagraphPair(prev, next) {
  const sep = ' ';
  const offset = prev.text.length + sep.length;
  const fullText = prev.text + sep + next.text;

  for (const key of ['em', 'strong', 'sc', 'strike', '_code']) {
    const merged = normalizeRanges(mergeRangeList(prev[key], next[key], offset), fullText.length);
    if (merged.length) prev[key] = merged;
    else delete prev[key];
  }
  const mergedRuby = normalizeReadings(mergeRangeList(prev.ruby, next.ruby, offset), fullText.length);
  if (mergedRuby.length) prev.ruby = mergedRuby;
  else delete prev.ruby;

  const refs = [
    ...(Array.isArray(prev.refs) ? prev.refs : []),
    ...(Array.isArray(next.refs) ? next.refs.map((r) => ({ ...r, at: r.at + offset })) : []),
  ];
  if (refs.length) prev.refs = refs;
  const fns = [...new Set([...(prev.fn || []), ...(next.fn || [])])];
  if (fns.length) prev.fn = fns;

  if (prev.page != null || next.page != null) {
    const prevEndPage = Array.isArray(prev.pages) ? prev.pages[1] : prev.page;
    const nextStartPage = Array.isArray(next.pages) ? next.pages[0] : next.page;
    const nextEndPage = Array.isArray(next.pages) ? next.pages[1] : next.page;
    const pbs = Array.isArray(prev.pageBreaks) ? prev.pageBreaks.slice() : [];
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
  if (Array.isArray(next._lineHyphenAt) && next._lineHyphenAt.length) {
    prev._lineHyphenAt = [
      ...(Array.isArray(prev._lineHyphenAt) ? prev._lineHyphenAt : []),
      ...next._lineHyphenAt.map((pos) => pos + offset),
    ];
  }
}

function buildQuickVocab(chapters) {
  const words = new Map();
  let total = 0;
  for (const ch of chapters) {
    for (const b of ch.blocks || []) {
      if (b.kind === 'image' || b.kind === 'break' || b.kind === 'code') continue;
      for (const m of (b.text || '').toLowerCase().matchAll(/\p{L}{2,}/gu)) {
        words.set(m[0], (words.get(m[0]) || 0) + 1);
        total++;
      }
    }
  }
  const enStop = ['the', 'of', 'and', 'to', 'in'].reduce((s, w) => s + (words.get(w) || 0), 0);
  const detectedEn = total >= 40 && enStop > total * 0.08;
  return { words, detectedEn };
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
export function mendScanFaultsInBook(workMeta, builtTexts) {
  if (!Array.isArray(builtTexts) || !builtTexts.length || shouldSkipBook(workMeta)) {
    stripTempCodeRanges(builtTexts);
    return { changed: false, count: 0 };
  }

  const chapters = builtTexts.map((t) => t.data);
  const confirmedHeads = detectRunningHeadCores(workMeta, chapters);
  const pageNumBlocks = findStandalonePageNumberBlocks(chapters, confirmedHeads);

  // Lazy vocab + dictionary only if needed for inline OCR mends or language fallback.
  let vocab = null;
  let isDictWord = null;
  const ensureVocab = () => {
    if (!vocab) vocab = buildQuickVocab(chapters);
    if (!isDictWord) isDictWord = makeWordChecker();
  };

  const explicitEn = isEnglishLanguage(workMeta.language);
  let totalMends = 0;
  const changedChars = new Map();

  for (const ch of chapters) {
    if (ch.form === 'verse') continue;
    const blocks = ch.blocks || [];
    if (!blocks.length) continue;

    let chapChanged = false;
    let structureChanged = false;
    const oldIdToNewBlock = new Map();

    // Pass 1: Remove confirmed repeating running heads & page numbers, and strip prepended running heads.
    const kept = [];
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      const isOpening = bi === 0 || (bi === 1 && blocks[0]?.kind === 'h');
      const hasNotes = Boolean((b.fn && b.fn.length) || (b.refs && b.refs.length));

      if (!hasNotes && pageNumBlocks.has(b)) {
        totalMends++;
        chapChanged = true;
        structureChanged = true;
        continue;
      }

      if (!hasNotes && !isOpening && PROSE_KINDS.has(b.kind) && confirmedHeads.length) {
        const standalone = parseStandaloneHead(b.text);
        if (standalone && matchesConfirmedCore(standalone.core, confirmedHeads)) {
          totalMends++;
          chapChanged = true;
          structureChanged = true;
          continue;
        }
      }

      if (b.kind === 'p' && b.text && confirmedHeads.length) {
        const prep = parsePrependedHead(b.text);
        if (prep && matchesConfirmedCore(prep.core, confirmedHeads)) {
          const { text, mapOffset } = applyEdits(b.text, [{ start: 0, end: prep.prefixLen, replace: '' }]);
          b.text = text;
          remapBlockRanges(b, mapOffset, b.text.length);
          totalMends++;
          chapChanged = true;
        }
      }

      kept.push(b);
      oldIdToNewBlock.set(b.id, b);
    }

    // Pass 2: Rejoin paragraphs cut in two by a page break (mid-sentence end + lowercase start).
    const merged = [];
    for (let i = 0; i < kept.length; i++) {
      const cur = kept[i];
      const prev = merged.at(-1);
      if (prev && shouldMergeCutParagraphs(prev, cur)) {
        mergeParagraphPair(prev, cur);
        oldIdToNewBlock.set(cur.id, prev);
        totalMends++;
        chapChanged = true;
        structureChanged = true;
      } else {
        merged.push(cur);
      }
    }

    // Pass 3: Inline ligatures and unambiguous single-reading OCR faults.
    const chapLang = ch.lang || '';
    const chapExplicitEn = chapLang ? isEnglishLanguage(chapLang) : explicitEn;
    for (const b of merged) {
      if (!PROSE_KINDS.has(b.kind) || !b.text) continue;
      const needsScan = LIGATURE_RE.test(b.text) || b.text.includes('^') || b.text.includes('1') || UNAMBIGUOUS_OCR_RE.test(b.text);
      LIGATURE_RE.lastIndex = 0;
      UNAMBIGUOUS_OCR_RE.lastIndex = 0;
      if (!needsScan) continue;

      ensureVocab();
      const bLang = b.lang || '';
      const bExplicitEn = bLang ? isEnglishLanguage(bLang) : chapExplicitEn;
      const isEnglish = bExplicitEn !== null ? bExplicitEn : vocab.detectedEn;

      const res = mendInlineScanFaults(b.text, { isEnglish, bookWords: vocab.words, isDictWord, protectedRanges: b._code });
      if (res.count > 0) {
        b.text = res.text;
        remapBlockRanges(b, res.mapOffset, b.text.length);
        totalMends += res.count;
        chapChanged = true;
      }
    }

    // Also normalize ligatures / unambiguous OCR faults inside footnote paragraphs.
    for (const fn of ch.footnotes || []) {
      if (!Array.isArray(fn.paragraphs)) continue;
      for (let pi = 0; pi < fn.paragraphs.length; pi++) {
        const p = fn.paragraphs[pi];
        const needsScan = LIGATURE_RE.test(p) || p.includes('^') || p.includes('1') || UNAMBIGUOUS_OCR_RE.test(p);
        LIGATURE_RE.lastIndex = 0;
        UNAMBIGUOUS_OCR_RE.lastIndex = 0;
        if (!needsScan) continue;
        ensureVocab();
        const isEnglish = chapExplicitEn !== null ? chapExplicitEn : vocab.detectedEn;
        const res = mendInlineScanFaults(p, { isEnglish, bookWords: vocab.words, isDictWord, protectedRanges: fn._code?.[pi] });
        if (res.count > 0) {
          fn.paragraphs[pi] = res.text;
          remapParallelRanges(fn, pi, res.mapOffset, res.text.length);
          totalMends += res.count;
          chapChanged = true;
        }
      }
    }

    if (structureChanged) {
      const idRemap = new Map();
      for (let bi = 0; bi < merged.length; bi++) {
        const b = merged[bi];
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

  if (changedChars.size > 0 && Array.isArray(workMeta.toc)) {
    updateTocChars(workMeta.toc, changedChars);
  }
  stripTempCodeRanges(builtTexts);
  return { changed: totalMends > 0, count: totalMends };
}
