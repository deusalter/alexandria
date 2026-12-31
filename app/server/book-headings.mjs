// Discovers real chapter headings inside books whose stored contents are only synthetic page ranges
// ("Pages 1-40", "Pages 41-80", ...) or a single entry. Never modifies any stored book file: the
// discovered headings live only in the rebuildable archive index cache.

import { wordCount } from './fs-atomic.mjs';

export const isPageRangeTitle = (name) =>
  /^(?:pages\s+(?:\d+|[ivxlcdm]+)\s*[-\u2010-\u2014]\s*(?:\d+|[ivxlcdm]+)|page\s+(?:\d+|[ivxlcdm]+))$/i.test(String(name || '').trim());

/** Extract plain text from one stored block without mutating it. */
export function blockPlainText(b) {
  if (!b) return '';
  if (Array.isArray(b.lines)) return b.lines.map((l) => (typeof l === 'string' ? l : l?.text || '')).join('\n');
  return String(b.text || '');
}

/** Whether a book's stored chapter list is eligible for heading discovery. */
export function needsHeadingDetection(work, chapters) {
  if (!Array.isArray(chapters) || !chapters.length) return false;
  if (work?.guide) return false;
  if (work?.scanned && !work?.machineReading) return false;
  if (chapters.length === 1) return true;
  return chapters.every((c) => isPageRangeTitle(c?.title || c?.short || c?.label || ''));
}

/** Collapse OCR letterspaced capitals ("C L A R A" -> "CLARA", "M A R Y  A N N" -> "MARY ANN"). */
export function collapseLetterspacing(raw) {
  const s = String(raw || '').replace(/[\u00a0\u2009\u200a\u202f]/g, ' ').trim();
  if (!s) return '';
  const groups = s.split(/ {2,}/);
  let singleTokens = 0;
  let allSingleUpper = true;
  for (const g of groups) {
    const parts = g.split(' ');
    if (!parts.length) { allSingleUpper = false; break; }
    for (const p of parts) {
      if (!/^\p{Lu}$/u.test(p)) { allSingleUpper = false; break; }
      singleTokens++;
    }
    if (!allSingleUpper) break;
  }
  if (allSingleUpper && singleTokens >= 3) {
    return groups.map((g) => g.replace(/ /g, '')).join(' ');
  }
  return s.replace(/\s+/g, ' ');
}

const normKey = (s) => collapseLetterspacing(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Roman numeral parser (uppercase only; excludes words like "MIX" / "CIVIL" by strict canonical form).
const ROMAN_RE = /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
const ROMAN_VAL = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
function parseRoman(s) {
  if (!s || !ROMAN_RE.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN_VAL[s[i]];
    const next = ROMAN_VAL[s[i + 1]] || 0;
    total += v < next ? -v : v;
  }
  return total >= 1 && total <= 400 ? total : null;
}

const NUMBER_WORDS = new Map([
  ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10],
  ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14], ['fifteen', 15], ['sixteen', 16], ['seventeen', 17], ['eighteen', 18], ['nineteen', 19], ['twenty', 20],
  ['thirty', 30], ['forty', 40], ['fifty', 50], ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90],
  ['first', 1], ['second', 2], ['third', 3], ['fourth', 4], ['fifth', 5], ['sixth', 6], ['seventh', 7], ['eighth', 8], ['ninth', 9], ['tenth', 10],
]);
function parseWordNumber(s) {
  const clean = s.toLowerCase().replace(/-/g, ' ').trim();
  if (NUMBER_WORDS.has(clean)) return NUMBER_WORDS.get(clean);
  const parts = clean.split(/\s+/);
  if (parts.length === 2 && NUMBER_WORDS.has(parts[0]) && NUMBER_WORDS.has(parts[1])) {
    const a = NUMBER_WORDS.get(parts[0]), b = NUMBER_WORDS.get(parts[1]);
    if (a >= 20 && a % 10 === 0 && b >= 1 && b <= 9) return a + b;
  }
  return null;
}

const EXPLICIT_HEAD_RE = /^(?:chapter|chap\.?|book|part|section|canto|letter|lecture|act|scene|stave|fytte|discourse|prologue|epilogue|interlude|afterword|preface|introduction|appendix)\b/i;
const CAPS_EXPLICIT_COMPAT_RE = /^(?:PROLOGUE|EPILOGUE|INTERLUDE|AFTERWORD|PREFACE|INTRODUCTION|CODA|FINALE|OVERTURE)$/;

// Closing punctuation that disqualifies a line from being a chapter heading.
const CLOSING_PUNCT_RE = /[.!?,;:\u2026\u2014\u2013"“”'‘’«»„)\]]$/;
const OPENING_QUOTE_OR_DASH_RE = /^["“”'‘’«»„\u2014\u2013-]/;
const SENTENCE_PUNCT_INSIDE_RE = /[!?]/;
const TERMINAL_PUNCT_RE = /[.!?\u2026"“”'‘’»)\]\u2014]\s*$/;
const SPEECH_INTRO_RE = /\b(?:shouted|yelled|cried|screamed|called|roared|bellowed|hollered|whispered|gasped|exclaimed|snapped|barked|wailed|muttered|pleaded|shrieked|shouting|yelling|crying|screaming|calling|roaring)\b[^.!?\n]{0,28}$/i;
const SPEECH_FOLLOW_RE = /^(?:he|she|they|it|someone|somebody)\s+(?:shouted|yelled|cried|screamed|called|roared|bellowed|said|replied|answered|whispered|gasped|repeated|added)\b/i;
const SIGN_INTRO_RE = /\b(?:read|reads|reading|printed|painted|carved|stamped|labeled|labelled|inscribed|chalked|scrawled|stenciled|stencilled|sign|board|placard|notice|label|tin|jar|canister|door|gate|wall|window|envelope|telegram|banner|poster)\b[^.!?\n]{0,45}[.:]?\s*$/i;
const STAGE_DIRECTION_RE = /^(?:\[(?:Enter|Exit|Exeunt|Aside|Re-enter|Curtain|Scene|Flourish|Alarum|Within)\b|\((?:Aside|Exit|Exeunt|Enter|To\s+[A-Z]|Within|Reading|Singing|Weeping)\b|(?:Enter|Re-enter|Exeunt)\s+[A-Z]|Exit\.?$|DRAMATIS PERSONAE\b)/i;
const DRAMATIC_EXPLICIT_RE = /^(?:ACT|SCENE)\b/i;

// Common shouted dialogue exclamations/commands that stand alone in capitals in fiction.
const SHOUTED_WORDS = new Set([
  'STOP', 'WAIT', 'HELP', 'NO', 'YES', 'RUN', 'FIRE', 'HEY', 'WHAT', 'WHY', 'WHO', 'WHERE', 'WHEN', 'HOW',
  'HELLO', 'PLEASE', 'LOOK', 'LISTEN', 'ENOUGH', 'QUIET', 'SILENCE', 'HUSH', 'COME', 'STAY', 'GO', 'HOLD',
  'NEVER', 'NOW', 'HERE', 'THERE', 'OUT', 'BACK', 'DOWN', 'UP', 'MOVE', 'DUCK', 'CAREFUL', 'HURRY', 'QUICK',
  'WATCH OUT', 'LOOK OUT', 'GET OUT', 'SHUT UP', 'COME ON', 'HOLD ON', 'STAND BACK', 'WAKE UP', 'GO AWAY',
  'LET GO', 'DROP IT', 'STOP IT', 'NO MORE', 'OH', 'AH', 'OH NO', 'MY GOD', 'GOOD GOD', 'DAMN', 'SORRY',
  'THANKS', 'GOODBYE', 'FAREWELL', 'BRAVO', 'DANGER', 'THIEF', 'MURDER', 'WATER', 'AGAIN', 'MORE', 'LESS',
]);

// Common standalone signs, notices, and canister/label words that appear in prose in ALL CAPS.
const SIGN_OR_LABEL_WORDS = new Set([
  'NOTICE', 'WARNING', 'CAUTION', 'CLOSED', 'OPEN', 'PRIVATE', 'WANTED', 'FOR SALE', 'TO LET', 'EXIT',
  'ENTRANCE', 'PUSH', 'PULL', 'RESERVED', 'SOLD', 'POISON', 'SALT', 'SUGAR', 'FLOUR', 'KEEP OUT',
  'NO SMOKING', 'NO TRESPASSING', 'OUT OF ORDER', 'CONFIDENTIAL', 'SECRET', 'URGENT', 'TELEGRAM',
]);

function median(nums) {
  if (!nums.length) return 0;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isFullStyled(runs, len) {
  if (!Array.isArray(runs) || !runs.length || len <= 0) return false;
  let covered = 0;
  for (const r of runs) {
    if (!Array.isArray(r) || r.length < 2) continue;
    const s = Math.max(0, r[0]), e = Math.min(len, r[1]);
    if (e > s) covered += e - s;
  }
  return covered >= len * 0.9;
}

/**
 * Pure detector: given `{ work, chapters }` where each chapter has `{ id, title, short, label, blocks }`,
 * returns an array of discovered chapter headings (or `[]` when ineligible or unconvincing).
 */
export function detectBookHeadings({ work = {}, chapters = [] } = {}) {
  if (!needsHeadingDetection(work, chapters)) return [];

  // Flatten all blocks in reading order while tracking exact per-chapter & whole-book offsets.
  const flat = [];
  let totalBookChars = 0;
  let totalBookWords = 0;

  for (let ci = 0; ci < chapters.length; ci++) {
    const ch = chapters[ci];
    const blocks = Array.isArray(ch.blocks) ? ch.blocks : [];
    let chTotalChars = 0;
    for (const b of blocks) chTotalChars += Math.max(1, blockPlainText(b).length);
    let chCharsBefore = 0;
    let prevPage = null;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      const text = blockPlainText(b);
      const trimmed = text.trim();
      const words = wordCount(trimmed);
      const chars = Math.max(1, text.length);
      const kind = String(b?.kind || b?.type || 'p').toLowerCase();
      const pageNum = typeof b?.page === 'number' && Number.isFinite(b.page) ? b.page : null;
      const pageLabel = b?.pageLabel ? String(b.pageLabel) : (pageNum != null ? String(pageNum) : '');
      const atPageTop = pageNum != null && pageNum !== prevPage;
      if (pageNum != null) prevPage = pageNum;

      flat.push({
        gi: flat.length,
        ci,
        bi,
        textId: ch.id,
        blockId: b?.id || `${ch.id}:${bi + 1}`,
        kind,
        b,
        text,
        trimmed,
        words,
        chars,
        frac: chTotalChars > 0 ? chCharsBefore / chTotalChars : 0,
        bookCharsBefore: totalBookChars,
        bookWordsBefore: totalBookWords,
        page: pageNum,
        pageLabel,
        atPageTop,
      });

      chCharsBefore += chars;
      totalBookChars += chars;
      totalBookWords += words;
    }
  }

  if (flat.length < 6 || totalBookWords < 250) return [];

  // Book title / author keys to reject running headers immediately.
  const runningDeny = new Set();
  for (const s of [work.title, work.short, work.author]) {
    const k = normKey(s);
    if (k && k.length >= 2) runningDeny.add(k);
    // Also strip subtitle after : or —
    const main = String(s || '').split(/[:—–]/)[0];
    const km = normKey(main);
    if (km && km.length >= 4) runningDeny.add(km);
  }

  // First pass: identify all raw candidate blocks.
  const rawCandidates = [];
  for (let i = 0; i < flat.length; i++) {
    const row = flat[i];
    if (!['p', 'para', 'h', 'heading', ''].includes(row.kind)) continue;
    if (row.b?.duplicateTitle) continue;
    const raw = row.trimmed;
    if (!raw || raw.includes('\n') || raw.length > 72) continue;
    if (OPENING_QUOTE_OR_DASH_RE.test(raw)) continue;
    if (SENTENCE_PUNCT_INSIDE_RE.test(raw)) continue;
    if (CLOSING_PUNCT_RE.test(raw)) continue;

    const prev = i > 0 ? flat[i - 1] : null;
    const next = i + 1 < flat.length ? flat[i + 1] : null;

    // Must not interrupt a broken sentence (classic OCR running header between split lines).
    const prevEndsMidSentence = Boolean(
      prev && prev.trimmed && !['h', 'heading', 'break', 'image', 'pdf-page'].includes(prev.kind) &&
      !TERMINAL_PUNCT_RE.test(prev.trimmed)
    );
    const nextStartsLower = Boolean(next && next.trimmed && /^\p{Ll}/u.test(next.trimmed));
    const interruptsSentence = prevEndsMidSentence && nextStartsLower;

    // Must not be introduced as shouted speech or sit in a tight dialogue exchange.
    const prevText = prev?.trimmed || '';
    const nextText = next?.trimmed || '';
    const speechContext = Boolean(
      /[:,—–-]\s*$/.test(prevText) ||
      SPEECH_INTRO_RE.test(prevText) ||
      SPEECH_FOLLOW_RE.test(nextText) ||
      (OPENING_QUOTE_OR_DASH_RE.test(prevText) && OPENING_QUOTE_OR_DASH_RE.test(nextText) && prevText.length < 180 && nextText.length < 180)
    );

    const collapsed = collapseLetterspacing(raw);
    const isSpacedCaps = collapsed !== raw.replace(/\s+/g, ' ');
    const words = collapsed.split(/\s+/).filter(Boolean);
    const letters = (collapsed.match(/\p{L}/gu) || []).length;
    const hasLower = /\p{Ll}/u.test(collapsed);
    const key = normKey(collapsed);
    const isStyledHeading = row.kind === 'h' || row.kind === 'heading' || isFullStyled(row.b?.strong, raw.length) || isFullStyled(row.b?.sc, raw.length);
    const signContext = !isStyledHeading && !isSpacedCaps && SIGN_INTRO_RE.test(prevText);

    // Check explicit heading labels ("CHAPTER I", "Chapter 2", "PART ONE", "PROLOGUE", ...).
    let kind = null;
    let subkind = null;
    let numVal = null;
    let title = collapsed;

    if (EXPLICIT_HEAD_RE.test(collapsed) && words.length <= 10 && collapsed.length <= 64) {
      kind = 'explicit';
    } else if (/^\d{1,3}$/.test(collapsed)) {
      const n = Number(collapsed);
      if (n >= 1 && n <= 300) {
        kind = 'numeral';
        subkind = 'arabic';
        numVal = n;
      }
    } else if (!hasLower && parseRoman(collapsed) != null) {
      kind = 'numeral';
      subkind = 'roman';
      numVal = parseRoman(collapsed);
    } else if (words.length <= 2 && parseWordNumber(collapsed) != null && (!hasLower || row.kind === 'h' || row.kind === 'heading' || isFullStyled(row.b?.strong, raw.length) || isFullStyled(row.b?.sc, raw.length))) {
      kind = 'numeral';
      subkind = 'word';
      numVal = parseWordNumber(collapsed);
    } else if (!hasLower && letters >= 2 && words.length >= 1 && words.length <= 5 && collapsed.length <= 48) {
      kind = 'caps';
    } else if ((row.kind === 'h' || row.kind === 'heading') && letters >= 2 && words.length <= 12 && collapsed.length <= 72) {
      kind = 'heading-block';
    } else if (
      (isFullStyled(row.b?.strong, raw.length) || isFullStyled(row.b?.sc, raw.length)) &&
      letters >= 2 && words.length >= 1 && words.length <= 6 && collapsed.length <= 48 && /^\p{Lu}/u.test(collapsed)
    ) {
      kind = 'styled-title';
    }

    if (!kind) continue;

    rawCandidates.push({
      ...row,
      candKind: kind,
      subkind,
      numVal,
      title,
      key,
      isSpacedCaps,
      isStyledHeading,
      interruptsSentence,
      speechContext,
      signContext,
      isShoutedWord: kind === 'caps' && SHOUTED_WORDS.has(collapsed.toUpperCase()),
      isSignWord: kind === 'caps' && !isStyledHeading && !isSpacedCaps && SIGN_OR_LABEL_WORDS.has(collapsed.toUpperCase()),
      capsCompatible: !hasLower && (kind === 'caps' || (kind === 'explicit' && CAPS_EXPLICIT_COMPAT_RE.test(collapsed.toUpperCase()))),
    });
  }

  if (rawCandidates.length < 3) return [];

  // Running-title detection across all occurrences of each normalized key.
  const byKey = new Map();
  for (const c of rawCandidates) {
    if (!c.key) continue;
    let arr = byKey.get(c.key);
    if (!arr) { arr = []; byKey.set(c.key, arr); }
    arr.push(c);
  }
  const runningKeys = new Set(runningDeny);
  for (const [k, list] of byKey) {
    if (runningKeys.has(k)) continue;
    if (list.length < 3) continue;
    const interruptCount = list.filter((c) => c.interruptsSentence).length;
    if (interruptCount >= 2 || interruptCount / list.length >= 0.25) {
      runningKeys.add(k);
      continue;
    }
    // Check printed page cadence when page metadata is present.
    const paged = list.filter((c) => c.page != null);
    if (paged.length >= 3) {
      const pageGaps = [];
      for (let i = 1; i < paged.length; i++) pageGaps.push(paged[i].page - paged[i - 1].page);
      const medPageGap = median(pageGaps);
      const topRatio = paged.filter((c) => c.atPageTop).length / paged.length;
      if (medPageGap <= 2.5 && (topRatio >= 0.5 || medPageGap <= 1.5)) {
        runningKeys.add(k);
        continue;
      }
    }
    // Even without page numbers, a header repeating every ~1 page (small uniform word/block gap) is a running title.
    if (list.length >= 4) {
      const wordGaps = [];
      const blockGaps = [];
      for (let i = 1; i < list.length; i++) {
        wordGaps.push(list[i].bookWordsBefore - list[i - 1].bookWordsBefore);
        blockGaps.push(list[i].gi - list[i - 1].gi);
      }
      const medWords = median(wordGaps);
      const medBlocks = median(blockGaps);
      if (medBlocks <= 2.5 || (medWords <= 240 && byKey.size <= 2)) {
        runningKeys.add(k);
      }
    }
  }

  /** Strip a printed Table-of-Contents / cast-list cluster in the opening 12% of the book. */
  function stripOpeningTocCluster(list) {
    if (list.length < 4) return list;
    const out = [];
    let i = 0;
    while (i < list.length) {
      const cur = list[i];
      if (cur.bookCharsBefore < totalBookChars * 0.12) {
        let j = i;
        while (j + 1 < list.length && list[j + 1].gi - list[j].gi <= 2 && list[j + 1].bookWordsBefore - list[j].bookWordsBefore < 25) {
          j++;
        }
        if (j - i >= 2) {
          i = j + 1;
          continue;
        }
      }
      out.push(cur);
      i++;
    }
    return out;
  }

  // Detect dramatic/play structure across the book (stage directions, drama metadata) so bare
  // ALL-CAPS play speaker cues ("HAMLET", "HORATIO") are never taken for chapters.
  const workKind = String(work?.kind || '').toLowerCase();
  let stageDirCount = 0;
  for (const row of flat) {
    if (row.trimmed && STAGE_DIRECTION_RE.test(row.trimmed)) stageDirCount++;
  }
  const looksLikePlay = workKind === 'drama' || workKind === 'play' || stageDirCount >= 2;

  /** Evaluate one candidate family for convincingness and return cleaned list or null. */
  function evaluateFamily(familyName, list) {
    if (familyName === 'caps' && looksLikePlay) return null;
    let items = list.filter((c) => !c.interruptsSentence && !c.speechContext && !runningKeys.has(c.key));
    if (familyName === 'caps') {
      items = items.filter((c) => !c.isShoutedWord && !c.isSignWord && !c.signContext);
    }
    items = stripOpeningTocCluster(items);
    if (items.length < 3) return null;
    // One identical string repeating across the whole book is a running title or ornament, never chapter headings.
    const distinctKeys = new Set(items.map((c) => c.key).filter(Boolean));
    if (distinctKeys.size < 2) return null;

    // Numeral families must be monotonically increasing and never printed page numbers.
    if (familyName.startsWith('numeral:')) {
      if (familyName === 'numeral:arabic') {
        const paged = items.filter((c) => c.page != null);
        if (paged.length >= 3) {
          const matchPage = paged.filter((c) => c.numVal === c.page || String(c.numVal) === c.pageLabel).length;
          if (matchPage / paged.length >= 0.4) return null;
        }
      }
      let goodSteps = 0;
      for (let i = 1; i < items.length; i++) {
        const d = items[i].numVal - items[i - 1].numVal;
        if (d >= 1 && d <= 3) goodSteps++;
      }
      if (items[0].numVal > 5) return null;
      if (goodSteps / (items.length - 1) < 0.8) return null;
    }

    // Measure prose sections between consecutive headings.
    const sectionWords = [];
    const sectionChars = [];
    const sectionBlocks = [];
    let totalSectionBlocks = 0;
    let verseSectionBlocks = 0;
    let zeroProseCount = 0;
    let shortCount = 0;

    for (let i = 0; i < items.length; i++) {
      const startGi = items[i].gi;
      const endGi = i + 1 < items.length ? items[i + 1].gi : flat.length;
      let w = 0, ch = 0, proseBlocks = 0;
      for (let g = startGi + 1; g < endGi; g++) {
        const row = flat[g];
        if (row.trimmed && !['image', 'pdf-page', 'break'].includes(row.kind)) {
          w += row.words;
          ch += row.chars;
          proseBlocks++;
          totalSectionBlocks++;
          if (row.kind === 'verse') verseSectionBlocks++;
        }
      }
      sectionWords.push(w);
      sectionChars.push(ch);
      sectionBlocks.push(proseBlocks);
      if (proseBlocks === 0 || w === 0) zeroProseCount++;
      if (w < 45 || ch < 220) shortCount++;
    }

    // Reject if too many sections are empty or shorter than a few lines.
    if (zeroProseCount >= 2) return null;
    if (items.length < 8 && shortCount >= 2) return null;
    if (shortCount / items.length > 0.2) return null;
    if (median(sectionWords) < 80) return null;

    // For bare ALL-CAPS lines, also reject play speeches (single-block or verse turns) and
    // incidental lone uppercase signs/labels scattered mid-page inside ordinary prose.
    if (familyName === 'caps') {
      if (median(sectionBlocks) <= 1) return null;
      if (totalSectionBlocks > 0 && verseSectionBlocks / totalSectionBlocks >= 0.4) return null;
      let dialogueAdj = 0;
      for (const c of items) {
        const prev = c.gi > 0 ? flat[c.gi - 1]?.trimmed || '' : '';
        const next = c.gi + 1 < flat.length ? flat[c.gi + 1]?.trimmed || '' : '';
        if (OPENING_QUOTE_OR_DASH_RE.test(prev) && OPENING_QUOTE_OR_DASH_RE.test(next)) dialogueAdj++;
      }
      if (dialogueAdj / items.length > 0.5) return null;

      // Guard against incidental unstyled ALL-CAPS words ("SALT", "NOTICE", "CLOSED") scattered mid-prose:
      // bare unstyled non-repeating ALL-CAPS lines must start near the book's front or sit at page tops.
      const hasStylingOrSpacing = items.some((c) => c.isStyledHeading || c.isSpacedCaps);
      const hasRepeats = distinctKeys.size < items.length;
      if (!hasStylingOrSpacing && !hasRepeats) {
        if (totalBookChars > 0 && items[0].bookCharsBefore > totalBookChars * 0.15) return null;
        const paged = items.filter((c) => c.page != null);
        if (paged.length >= 3 && paged.every((c) => !c.atPageTop)) return null;
      }
    }

    // Headings must span a real portion of the book, not just a short cluster.
    const spanChars = (items.at(-1).bookCharsBefore + sectionChars.at(-1)) - items[0].bookCharsBefore;
    if (totalBookChars > 0 && spanChars / totalBookChars < 0.25) return null;

    return { familyName, items, sectionWords, sectionChars };
  }

  // Group candidates into families of the same kind.
  const families = [
    ['explicit', rawCandidates.filter((c) => c.candKind === 'explicit')],
    ['numeral:roman', rawCandidates.filter((c) => c.candKind === 'numeral' && c.subkind === 'roman')],
    ['numeral:arabic', rawCandidates.filter((c) => c.candKind === 'numeral' && c.subkind === 'arabic')],
    ['numeral:word', rawCandidates.filter((c) => c.candKind === 'numeral' && c.subkind === 'word')],
    ['caps', rawCandidates.filter((c) => c.capsCompatible)],
    ['heading-block', rawCandidates.filter((c) => c.candKind === 'heading-block')],
    ['styled-title', rawCandidates.filter((c) => c.candKind === 'styled-title')],
  ];

  const valid = [];
  for (const [name, list] of families) {
    const res = evaluateFamily(name, list);
    if (res) valid.push(res);
  }
  if (!valid.length) return [];

  // Choose the strongest family: explicit & numeral take precedence unless caps clearly covers the book
  // (e.g. a novel with PROLOGUE + 50 character-name ALL-CAPS chapters + EPILOGUE).
  const priority = {
    explicit: 5,
    'numeral:roman': 4,
    'numeral:arabic': 4,
    'numeral:word': 3,
    caps: 3,
    'heading-block': 2,
    'styled-title': 1,
  };
  const hasDramaticExplicit = valid.some(
    (v) => v.familyName === 'explicit' && v.items.some((c) => DRAMATIC_EXPLICIT_RE.test(c.title))
  );
  valid.sort((a, b) => {
    // Dramatic ACT/SCENE explicit headings always beat bare ALL-CAPS speaker cues.
    if (hasDramaticExplicit) {
      if (a.familyName === 'explicit' && b.familyName === 'caps') return -1;
      if (b.familyName === 'explicit' && a.familyName === 'caps') return 1;
    }
    // If one family has substantially more chapters (>= 2x) covering the book, prefer it (e.g. caps over 3 explicit PROLOGUE/INTERLUDE/EPILOGUE).
    if (a.items.length >= b.items.length * 2 && a.familyName !== 'styled-title') return -1;
    if (b.items.length >= a.items.length * 2 && b.familyName !== 'styled-title') return 1;
    return (priority[b.familyName] || 0) - (priority[a.familyName] || 0) || b.items.length - a.items.length;
  });

  const best = valid[0];
  return best.items.map((c, i) => ({
    title: c.title,
    textId: c.textId,
    blockId: c.blockId,
    blockIndex: c.bi,
    frac: Number(c.frac.toFixed(6)),
    bookFrac: totalBookChars > 0 ? Number((c.bookCharsBefore / totalBookChars).toFixed(6)) : 0,
    chars: best.sectionChars[i] + c.chars,
    words: best.sectionWords[i] + c.words,
    wordOffset: c.bookWordsBefore,
    ...(c.page != null ? { page: c.page } : {}),
    ...(c.pageLabel ? { pageLabel: c.pageLabel } : {}),
  }));
}
