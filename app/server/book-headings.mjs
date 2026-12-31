// Discovers real chapter headings inside books whose stored contents are only synthetic page ranges
// ("Pages 1-40", "Pages 41-80", ...) or a single entry. Never modifies any stored book file: the
// discovered headings live only in the rebuildable archive index cache.

import { wordCount } from './fs-atomic.mjs';

export const isPageRangeTitle = (name) =>
  /^(?:pages\s+(?:\d+|[ivxlcdm]+)\s*[-\u2010-\u2014]\s*(?:\d+|[ivxlcdm]+)|page\s+(?:\d+|[ivxlcdm]+))$/i.test(String(name || '').trim());

// Small surname/name prefixes written in mixed case before ALL-CAPS stems (e.g. "MacHERON", "McBRIDE", "DeVRIES", "LaRUE", "O'HARA").
const SMALL_PREFIX_CAPS_RE = /(?:^|(?<=\s))(?:Mac|Mc|O['’]|(?:De|La|Le|Da|Di|Du|Van|Von)\s?)(?=\p{Lu}{2,})/gu;

export function isAllCapsWithSmallPrefix(raw) {
  const s = String(raw || '').trim();
  if (!s || !/\p{Ll}/u.test(s)) return false;
  const stripped = s.replace(SMALL_PREFIX_CAPS_RE, '');
  return stripped !== s && !/\p{Ll}/u.test(stripped) && (stripped.match(/\p{Lu}/gu) || []).length >= 2;
}

/** Tone down shouting ALL-CAPS found headings ("MARA" -> "Mara", "MacHERON" -> "MacHeron", "APPENDIX" -> "Appendix") while preserving Roman numerals and mixed-case titles. */
export function displayHeadingTitle(raw) {
  let s = String(raw || '').trim();
  if (!s) return s;
  if (isAllCapsWithSmallPrefix(s)) {
    return s.replace(
      /(^|[\s])(Mac|Mc|O['’]|(?:De|La|Le|Da|Di|Du|Van|Von)\s?)(\p{Lu}{2,})|(\p{Lu}{2,})/gu,
      (m, lead, pref, stem, plain) => {
        if (pref && stem) {
          return (lead || '') + pref + stem.charAt(0) + stem.slice(1).toLowerCase();
        }
        if (plain) {
          if (plain.length <= 5 && parseRoman(plain) != null) return plain;
          return plain.charAt(0) + plain.slice(1).toLowerCase();
        }
        return m;
      }
    );
  }
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 3 && s === s.toUpperCase() && s !== s.toLowerCase()) {
    const MINOR = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
    const ROMAN = /^[IVXLCDM]+$/;
    s = s.replace(/[A-Za-z]+/g, (word, offset) => {
      if (ROMAN.test(word) && word.length <= 5 && parseRoman(word) != null) return word;
      const low = word.toLowerCase();
      if (offset > 0 && MINOR.has(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    });
  }
  return s;
}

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
  const isRange = (c) => isPageRangeTitle(c?.title || c?.short || c?.label || '');
  const firstRange = chapters.findIndex(isRange);
  const lastRange = chapters.findLastIndex(isRange);
  if (firstRange < 0) return false;
  // Every entry between the first and last page range must be a page range; entries before the
  // first range (book title, Cover, Front matter) or after the last (Notes, About the author) are allowed.
  for (let i = firstRange; i <= lastRange; i++) {
    if (!isRange(chapters[i])) return false;
  }
  const rangeCount = lastRange - firstRange + 1;
  const frontCount = firstRange;
  const backCount = chapters.length - 1 - lastRange;
  if (rangeCount >= 2) return frontCount <= 4 && backCount <= 4;
  return chapters.length <= 3;
}

/** Collapse OCR letterspaced capitals ("C L A R A" -> "CLARA", "M A R Y  A N N" -> "MARY ANN", "O  R  I  N" -> "ORIN", "Mac H E R O N" -> "MacHERON"). */
export function collapseLetterspacing(raw) {
  const s = String(raw || '').replace(/[\u00a0\u2009\u200a\u202f]/g, ' ').trim();
  if (!s) return '';
  const groups = s.split(/ {2,}/);
  let singleTokens = 0;
  let allSingleUpper = true;
  let maxGroupParts = 0;
  for (const g of groups) {
    const parts = g.split(' ');
    if (!parts.length) { allSingleUpper = false; break; }
    if (parts.length > maxGroupParts) maxGroupParts = parts.length;
    for (const p of parts) {
      if (!/^\p{Lu}$/u.test(p)) { allSingleUpper = false; break; }
      singleTokens++;
    }
    if (!allSingleUpper) break;
  }
  if (allSingleUpper && singleTokens >= 3) {
    // When every letter was separated by 2+ spaces ("O  R  I  N"), join into one word instead of 4 single letters.
    if (maxGroupParts === 1) return groups.join('');
    return groups.map((g) => g.replace(/ /g, '')).join(' ');
  }
  // Small prefix followed by letterspaced uppercase stem ("Mac H E R O N" -> "MacHERON", "O' H A R A" -> "O'HARA").
  const norm = s.replace(/\s+/g, ' ');
  const prefM = /^(Mac|Mc|De|La|Le|Da|Di|Du|Van|Von|O['’])\s+((?:\p{Lu}(?: |$)){2,})$/u.exec(norm);
  if (prefM) {
    return prefM[1] + prefM[2].replace(/ /g, '');
  }
  return norm;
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
const PART_DIVIDER_RE = /^(?:PART|BOOK)\s+(?:\d+|[IVXLCDM]+|[A-Z]+(?:-[A-Z]+)?)(?:\s*[:.\u2014\u2013-].*)?$/i;
const CAPS_EXPLICIT_COMPAT_RE = /^(?:PROLOGUE|EPILOGUE|PRELUDE|INTERLUDE|POSTLUDE|AFTERWORD|PREFACE|INTRODUCTION|FOREWORD|CODA|FINALE|OVERTURE|APPENDIX|(?:PART|BOOK)\s+(?:\d+|[IVXLCDM]+|[A-Z]+(?:-[A-Z]+)?))(?:\s*[:.\u2014\u2013-].*)?$/;
const DATE_COMPAT_EXPLICIT_RE = /^(?:PROLOGUE|EPILOGUE|AFTERWORD|PREFACE|INTRODUCTION|APPENDIX|NOTES|POSTSCRIPT|CODA)$/i;
const CLOSING_END_RE = /^(?:THE END|FINIS|FIN|END)$/i;
const IMPRINT_ANYWHERE_RE = /^(?:ISBN|ISSN|LCCN|©|ALL RIGHTS RESERVED|LIBRARY OF CONGRESS|THIS IS A WORK OF FICTION|NO PART OF THIS)\b/i;
const FRONT_IMPRINT_RE = /^(?:(?:COPYRIGHT|A NOVEL|A MEMOIR|DEDICATION|ACKNOWLEDGEMENTS?|ACKNOWLEDGMENTS?|PUBLISHER['’]S NOTE|ABOUT THE AUTHOR|ABOUT THE PUBLISHER|TABLE OF CONTENTS|CONTENTS)$|(?:AVAILABLE FROM|ALSO BY|BY THE SAME AUTHOR|PUBLISHED BY|PUBLISHED IN|FIRST PUBLISHED|FIRST PRINTED|FIRST EDITION|SECOND EDITION|THIRD EDITION|PRINTED IN|PRINTED AND BOUND|TYPESET BY|COVER DESIGN|JACKET DESIGN|DESIGNED BY|CATALOGUING|CATALOGING|A CATALOGUE RECORD|BRITISH LIBRARY|TRANSLATED (?:FROM|BY)|EDITED BY|ILLUSTRATED BY)\b)/i;
const IMPRINT_BODY_RE = /\b(?:ISBN|ISSN|copyright|all rights reserved|published by|first published|printed in|available from|publisher['’]s note|catalogue record|library of congress|work of fiction)\b|©/i;

const MONTH_SRC = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sep\\.?|Sept\\.?|Oct\\.?|Nov\\.?|Dec\\.?)';
const WDAY_SRC = '(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon\\.?|Tue\\.?|Tues\\.?|Wed\\.?|Thu\\.?|Thurs\\.?|Fri\\.?|Sat\\.?|Sun\\.?)';
const DATE_PATTERNS = [
  ['mdy', new RegExp(`^${MONTH_SRC}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,\\s*|\\s+)\\d{3,4}$`, 'i')],
  ['dmy', new RegExp(`^\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_SRC}(?:,?\\s+)\\d{3,4}$`, 'i')],
  ['wday-dm', new RegExp(`^${WDAY_SRC},?\\s+\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_SRC}(?:,?\\s+\\d{3,4})?$`, 'i')],
  ['wday-md', new RegExp(`^${WDAY_SRC},?\\s+${MONTH_SRC}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{3,4})?$`, 'i')],
  ['dm', new RegExp(`^\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_SRC}$`, 'i')],
  ['md', new RegExp(`^${MONTH_SRC}\\s+\\d{1,2}(?:st|nd|rd|th)?$`, 'i')],
];
function parseStandaloneDate(s) {
  for (const [shape, re] of DATE_PATTERNS) {
    if (re.test(s)) return shape;
  }
  return null;
}

// Closing punctuation that disqualifies a line from being a chapter heading.
const CLOSING_PUNCT_RE = /[.!?,;:\u2026\u2014\u2013"“”'‘’«»„)\]]$/;
const OPENING_QUOTE_OR_DASH_RE = /^["“”'‘’«»„\u2014\u2013-]/;
const SENTENCE_PUNCT_INSIDE_RE = /[!?]/;
const TERMINAL_PUNCT_RE = /[.!?\u2026"“”'‘’»)\]\u2014]\s*$/;
const SPEECH_INTRO_RE = /\b(?:shouted|yelled|cried|screamed|called|roared|bellowed|hollered|whispered|gasped|exclaimed|snapped|barked|wailed|muttered|pleaded|shrieked|shouting|yelling|crying|screaming|calling|roaring)\b[^.!?\n]{0,28}$/i;
const SPEECH_FOLLOW_RE = /^(?:he|she|they|it|someone|somebody)\s+(?:shouted|yelled|cried|screamed|called|roared|bellowed|said|replied|answered|whispered|gasped|repeated|added)\b/i;
const SIGN_INTRO_RE = /\b(?:read|reads|reading|printed|painted|carved|stamped|labeled|labelled|inscribed|chalked|scrawled|stenciled|stencilled|sign|board|placard|notice|label|tin|jar|canister|door|gate|wall|window|envelope|telegram|headline|banner|poster|newspaper)\b[^.!?\n]{0,45}[.:]?\s*$/i;
// Case-sensitive stage directions: bracketed/parenthesised (allowing optional italic _ / * wrappers)
// or short unbracketed Enter/Re-enter/Exeunt followed by a capitalised proper name (never lowercase "Enter the...").
const STAGE_DIRECTION_BRACKET_RE = /^(?:\[\s*[_*]?(?:Enter|Exit|Exeunt|Aside|Re-enter|Curtain|Scene|Flourish|Alarum|Within)\b|\(\s*[_*]?(?:Aside|Exit|Exeunt|Enter|To\s+\p{Lu}|Within|Reading|Singing|Weeping)\b)/u;
const STAGE_DIRECTION_PLAIN_RE = /^(?:(?:Enter|Re-enter|Exeunt)\s+(?!The\b|Any\b|All\b|Some\b|No\b|A\b|An\b|This\b|That\b|These\b|Those\b|My\b|Our\b|Your\b|His\b|Her\b|Their\b|Into\b|Here\b|There\b)\p{Lu}[\p{L}'’-]{1,}|(?:Exit|Exeunt)\.?$|DRAMATIS PERSONAE\b)/u;
const isStageDirection = (s) => {
  if (!s) return false;
  if (STAGE_DIRECTION_BRACKET_RE.test(s)) return true;
  return s.length <= 120 && STAGE_DIRECTION_PLAIN_RE.test(s);
};
const TELEGRAM_RE = /(?:\bSTOP\b.*\bSTOP\b|\bSTOP$)/;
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
    let prevPageKey = null;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      const text = blockPlainText(b);
      const trimmed = text.trim();
      const words = wordCount(trimmed);
      const chars = Math.max(1, text.length);
      const kind = String(b?.kind || b?.type || 'p').toLowerCase();
      const pageNum = typeof b?.page === 'number' && Number.isFinite(b.page) ? b.page : null;
      const pageLabel = b?.pageLabel ? String(b.pageLabel) : (pageNum != null ? String(pageNum) : '');
      const pageKey = pageNum != null ? String(pageNum) : pageLabel;
      const atPageTop = Boolean(pageKey && pageKey !== prevPageKey);
      if (pageKey) prevPageKey = pageKey;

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
    const speechDirected = Boolean(
      /[:,—–-]\s*$/.test(prevText) ||
      SPEECH_INTRO_RE.test(prevText) ||
      SPEECH_FOLLOW_RE.test(nextText)
    );
    const dialogueBetween = Boolean(
      OPENING_QUOTE_OR_DASH_RE.test(prevText) &&
      OPENING_QUOTE_OR_DASH_RE.test(nextText) &&
      prevText.length < 180 &&
      nextText.length < 180
    );
    const speechContext = speechDirected || dialogueBetween;

    const collapsed = collapseLetterspacing(raw);
    const inFrontOrBack = totalBookChars > 0 && (row.bookCharsBefore < totalBookChars * 0.12 || row.bookCharsBefore > totalBookChars * 0.92);
    if (IMPRINT_ANYWHERE_RE.test(collapsed)) continue;
    if (inFrontOrBack && FRONT_IMPRINT_RE.test(collapsed)) continue;
    if (CLOSING_END_RE.test(collapsed) && (row.bookCharsBefore >= totalBookChars * 0.6 || i >= flat.length - 10)) continue;
    const isSpacedCaps = collapsed !== raw.replace(/\s+/g, ' ');
    const words = collapsed.split(/\s+/).filter(Boolean);
    const letters = (collapsed.match(/\p{L}/gu) || []).length;
    const hasLower = /\p{Ll}/u.test(collapsed);
    const isPrefixedCaps = hasLower && isAllCapsWithSmallPrefix(collapsed);
    const key = normKey(collapsed);
    const isStyledHeading = row.kind === 'h' || row.kind === 'heading' || isFullStyled(row.b?.strong, raw.length) || isFullStyled(row.b?.sc, raw.length);
    const signContext = !isStyledHeading && !isSpacedCaps && SIGN_INTRO_RE.test(prevText);

    // Check explicit heading labels ("CHAPTER I", "Chapter 2", "PART ONE", "PROLOGUE", ...).
    let kind = null;
    let subkind = null;
    let numVal = null;
    let title = collapsed;
    const dateShape = parseStandaloneDate(collapsed);

    if (EXPLICIT_HEAD_RE.test(collapsed) && words.length <= 10 && collapsed.length <= 64) {
      kind = 'explicit';
    } else if (dateShape) {
      kind = 'date';
      subkind = dateShape;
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
    } else if ((!hasLower || isPrefixedCaps) && letters >= 2 && words.length >= 1 && words.length <= 5 && collapsed.length <= 48) {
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
      isPrefixedCaps,
      isSpacedCaps,
      isStyledHeading,
      interruptsSentence,
      speechDirected,
      dialogueBetween,
      speechContext,
      signContext,
      isShoutedWord: kind === 'caps' && SHOUTED_WORDS.has(collapsed.toUpperCase()),
      isSignWord: kind === 'caps' && !isStyledHeading && !isSpacedCaps && (SIGN_OR_LABEL_WORDS.has(collapsed.toUpperCase()) || (words.length >= 2 && TELEGRAM_RE.test(collapsed))),
      capsCompatible: (!hasLower || isPrefixedCaps) && (kind === 'caps' || (kind === 'explicit' && CAPS_EXPLICIT_COMPAT_RE.test(collapsed.toUpperCase()))),
      dateCompatibleExplicit: kind === 'explicit' && DATE_COMPAT_EXPLICIT_RE.test(collapsed),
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

  // Detect dramatic/play structure across the book (stage directions spread across the book, or drama metadata)
  // so bare ALL-CAPS play speaker cues ("HAMLET", "HORATIO") are never taken for chapters, while ordinary
  // prose ("Enter the...") or a short play scene inside a novel keeps its chapter list.
  const workKind = String(work?.kind || '').toLowerCase();
  let stageDirCount = 0;
  let firstStageGi = -1;
  let lastStageGi = -1;
  for (let i = 0; i < flat.length; i++) {
    const t = flat[i].trimmed;
    if (t && isStageDirection(t)) {
      stageDirCount++;
      if (firstStageGi < 0) firstStageGi = i;
      lastStageGi = i;
    }
  }
  const stageDirSpan = firstStageGi >= 0 && lastStageGi > firstStageGi && totalBookChars > 0
    ? (flat[lastStageGi].bookCharsBefore - flat[firstStageGi].bookCharsBefore) / totalBookChars
    : 0;
  const looksLikePlay = workKind === 'drama' || workKind === 'play'
    || (stageDirCount >= 2 && stageDirSpan >= 0.35);

  const isCompactPrefixSurname = (c) => c.isPrefixedCaps && !/\s/.test(c.title) && !/['’]s$/i.test(c.title);

  /** Evaluate one candidate family for convincingness and return cleaned list or null. */
  function evaluateFamily(familyName, list) {
    if (familyName === 'caps' && looksLikePlay) return null;
    if (familyName === 'caps') {
      // A play script without stage directions alternates bare ALL-CAPS speaker cues with single-block speeches
      // (median gap of 2 blocks between consecutive raw caps lines), even if running-title pruning would remove some speakers.
      const rawCaps = list.filter((c) => !c.interruptsSentence && !c.speechContext && !c.isShoutedWord && !c.isSignWord && !c.signContext && !PART_DIVIDER_RE.test(c.title));
      if (rawCaps.length >= 6) {
        const rawGaps = [];
        for (let i = 1; i < rawCaps.length; i++) rawGaps.push(rawCaps[i].gi - rawCaps[i - 1].gi);
        const rawDistinct = new Set(rawCaps.map((c) => c.key).filter(Boolean));
        if (median(rawGaps) <= 2 && rawDistinct.size < rawCaps.length) return null;
      }
    }
    let items = list.filter((c) => !c.interruptsSentence && !c.speechContext && !runningKeys.has(c.key));
    if (familyName === 'caps') {
      items = items.filter((c) => !c.isShoutedWord && !c.isSignWord && !c.signContext);
      // Small-prefix ALL-CAPS names ("MacHERON", "La BELLE", "De LUXE", "Le MONDE") only count
      // at the top of a page, when styled as a heading, or when that name is a heading elsewhere.
      const nonPrefixedKeys = new Set(items.filter((c) => !c.isPrefixedCaps).map((c) => c.key).filter(Boolean));
      const pageTopPrefixedKeys = new Set(items.filter((c) => c.isPrefixedCaps && (c.atPageTop || c.isStyledHeading)).map((c) => c.key).filter(Boolean));
      items = items.filter((c) => !c.isPrefixedCaps || c.atPageTop || c.isStyledHeading || nonPrefixedKeys.has(c.key) || pageTopPrefixedKeys.has(c.key));
      // Inside a caps-headed book that has real page-top, styled, letterspaced, or explicit headings,
      // drop stray unstyled, unspaced, once-only mid-page lines (e.g. four shop signs like "THE ANCHOR")
      // so mid-page signs neither appear as chapters nor cost the book its list.
      const keyCounts = new Map();
      for (const c of items) if (c.key) keyCounts.set(c.key, (keyCounts.get(c.key) || 0) + 1);
      const pagedItems = items.filter((c) => c.page != null);
      const markedCount = items.filter((c) => c.isStyledHeading || c.isSpacedCaps || c.atPageTop || c.candKind === 'explicit').length;
      if (pagedItems.length >= 3 && markedCount >= 3) {
        items = items.filter((c) => c.isStyledHeading || c.isSpacedCaps || c.atPageTop || c.candKind === 'explicit' || (keyCounts.get(c.key) || 0) >= 2);
      }
    }
    items = stripOpeningTocCluster(items);
    // Strip isolated imprint / publisher / frontmatter stubs before the first real chapter
    // (e.g. "HARBOUR PRESS" or "LONDON" over a short copyright block in the opening 10% of the book).
    if (familyName === 'caps' || familyName === 'heading-block' || familyName === 'styled-title') {
      const keyCounts = new Map();
      for (const c of items) if (c.key) keyCounts.set(c.key, (keyCounts.get(c.key) || 0) + 1);
      while (items.length >= 4 && items[0].bookCharsBefore < totalBookChars * 0.1) {
        const first = items[0];
        if (first.candKind === 'explicit' || (keyCounts.get(first.key) || 0) >= 2) break;
        const endGi = items[1].gi;
        let w = 0;
        let hasImprintBody = false;
        for (let g = first.gi + 1; g < endGi; g++) {
          const t = flat[g].trimmed;
          if (!t) continue;
          w += flat[g].words;
          if (IMPRINT_BODY_RE.test(t)) hasImprintBody = true;
        }
        if (w < 60 || (hasImprintBody && w < 220)) {
          items.shift();
        } else {
          break;
        }
      }
    }
    if (items.length < 3) return null;
    if (familyName.startsWith('date:')) {
      const dateOnly = items.filter((c) => c.candKind === 'date');
      if (dateOnly.length < 3) return null;
    }

    // Rescue headings standing alone at the top of a page between two lines of dialogue
    // when the same name already stands as a heading elsewhere in the book (or a compact
    // single-word small-prefix surname like "MacHERON" at the top of a page in a heading-block book,
    // never shop signs like "McCAFFERTY'S" or spaced phrases like "De LUXE").
    if (familyName === 'caps' || familyName === 'heading-block') {
      const knownKeys = new Set(items.map((c) => c.key).filter(Boolean));
      const itemGis = new Set(items.map((c) => c.gi));
      const rescuePool = familyName === 'heading-block' ? rawCandidates : list;
      const rescued = [];
      for (const c of rescuePool) {
        if (itemGis.has(c.gi)) continue;
        if (!c.atPageTop) continue;
        if (c.interruptsSentence || c.speechDirected || runningKeys.has(c.key) || c.isShoutedWord) continue;
        const knownHere = knownKeys.has(c.key);
        const allowInFamily = familyName === 'caps'
          ? (knownHere && c.dialogueBetween)
          : ((c.candKind === 'heading-block' && knownHere && c.dialogueBetween)
            || (c.candKind === 'caps' && !c.isSignWord && !c.signContext && (knownHere || isCompactPrefixSurname(c))));
        if (allowInFamily) {
          rescued.push(c);
          itemGis.add(c.gi);
        }
      }
      if (rescued.length) {
        items = [...items, ...rescued].sort((a, b) => a.gi - b.gi);
      }
    }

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
    // Structural part/book dividers ("PART ONE") sitting right before a chapter heading do not count as empty stubs.
    const sectionWords = [];
    const sectionChars = [];
    const sectionBlocks = [];
    const chapSectionWords = [];
    const chapSectionBlocks = [];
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
      const isPartDivider = familyName === 'caps'
        && PART_DIVIDER_RE.test(items[i].title)
        && i + 1 < items.length
        && !PART_DIVIDER_RE.test(items[i + 1].title);
      if (!isPartDivider) {
        chapSectionWords.push(w);
        chapSectionBlocks.push(proseBlocks);
        if (proseBlocks === 0 || w === 0) zeroProseCount++;
        if (w < 45 || ch < 220) shortCount++;
      }
    }

    const chapterCount = chapSectionWords.length;
    if (chapterCount < 3) return null;

    // Reject if too many sections are empty or shorter than a few lines.
    if (zeroProseCount >= 2) return null;
    if (familyName.startsWith('date:') && (zeroProseCount >= 1 || median(chapSectionWords) < 150)) return null;
    if (chapterCount < 8 && shortCount >= 2) return null;
    if (shortCount / chapterCount > 0.2) return null;
    if (median(chapSectionWords) < 80) return null;

    // Bare capitals are the weakest sign: capitals at the top of a page over prose count even when each
    // title is used once, whereas mid-page unstyled capitals (signs, notices, telegrams, headlines) never
    // start a chapter list by themselves.
    if (familyName === 'caps') {
      const hasStylingOrSpacing = items.some((c) => c.isStyledHeading || c.isSpacedCaps);
      const hasRepeats = distinctKeys.size < items.length;
      const paged = items.filter((c) => c.page != null);
      const pageTopCount = paged.filter((c) => c.atPageTop).length;
      const atPageTops = paged.length >= 3 && pageTopCount >= 3 && pageTopCount / paged.length >= 0.75;
      if (!hasStylingOrSpacing && !hasRepeats) {
        if (!atPageTops) return null;
        if (totalBookChars > 0 && items[0].bookCharsBefore > totalBookChars * 0.15) return null;
      }
      if (!hasStylingOrSpacing && totalBookWords >= 12000 && chapterCount < Math.max(4, Math.floor(totalBookWords / 8000))) return null;
      if (median(chapSectionBlocks) <= 1) return null;
      if (totalSectionBlocks > 0 && verseSectionBlocks / totalSectionBlocks >= 0.4) return null;
      let dialogueAdj = 0;
      for (const c of items) {
        const prev = c.gi > 0 ? flat[c.gi - 1]?.trimmed || '' : '';
        const next = c.gi + 1 < flat.length ? flat[c.gi + 1]?.trimmed || '' : '';
        if (OPENING_QUOTE_OR_DASH_RE.test(prev) && OPENING_QUOTE_OR_DASH_RE.test(next)) dialogueAdj++;
      }
      if (dialogueAdj / items.length > 0.5) return null;
    }

    // Headings must span a real portion of the book, not just a short cluster.
    const spanChars = (items.at(-1).bookCharsBefore + sectionChars.at(-1)) - items[0].bookCharsBefore;
    if (totalBookChars > 0 && spanChars / totalBookChars < 0.25) return null;

    return { familyName, items, sectionWords, sectionChars };
  }

  // Group candidates into families of the same kind.
  const dateShapes = [...new Set(rawCandidates.filter((c) => c.candKind === 'date').map((c) => c.subkind))];
  const dateFamilies = dateShapes.map((sh) => [
    `date:${sh}`,
    rawCandidates.filter((c) => (c.candKind === 'date' && c.subkind === sh) || c.dateCompatibleExplicit),
  ]);
  const families = [
    ['explicit', rawCandidates.filter((c) => c.candKind === 'explicit')],
    ['numeral:roman', rawCandidates.filter((c) => c.candKind === 'numeral' && c.subkind === 'roman')],
    ['numeral:arabic', rawCandidates.filter((c) => c.candKind === 'numeral' && c.subkind === 'arabic')],
    ['numeral:word', rawCandidates.filter((c) => c.candKind === 'numeral' && c.subkind === 'word')],
    ['heading-block', rawCandidates.filter((c) => c.candKind === 'heading-block')],
    ...dateFamilies,
    ['styled-title', rawCandidates.filter((c) => c.candKind === 'styled-title')],
    ['caps', rawCandidates.filter((c) => c.capsCompatible)],
  ];

  const valid = [];
  for (const [name, list] of families) {
    const res = evaluateFamily(name, list);
    if (res) valid.push(res);
  }
  if (!valid.length) return [];

  // Choose the strongest family: dramatic ACT/SCENE headings always beat bare capitals,
  // and another kind replaces a capitals list only when its own list is at least half as long
  // (so 3 dates, 3 letterheads, or I/II/III inside one chapter never replace 24 names).
  const isDateFamily = (name) => name.startsWith('date:');
  const priorityOf = (name) => {
    if (name === 'explicit') return 6;
    if (name === 'numeral:roman' || name === 'numeral:arabic') return 5;
    if (name === 'numeral:word') return 4;
    if (name === 'heading-block') return 3.5;
    if (isDateFamily(name)) return 3;
    if (name === 'styled-title') return 2;
    return 1; // caps: weakest sign when another family is at least half as long
  };
  const hasDramaticExplicit = valid.some(
    (v) => v.familyName === 'explicit' && v.items.some((c) => DRAMATIC_EXPLICIT_RE.test(c.title))
  );
  valid.sort((a, b) => {
    if (hasDramaticExplicit) {
      if (a.familyName === 'explicit' && b.familyName === 'caps') return -1;
      if (b.familyName === 'explicit' && a.familyName === 'caps') return 1;
    }
    if (a.familyName === 'caps' && b.familyName !== 'caps') {
      return b.items.length * 2 >= a.items.length ? 1 : -1;
    }
    if (b.familyName === 'caps' && a.familyName !== 'caps') {
      return a.items.length * 2 >= b.items.length ? -1 : 1;
    }
    if (isDateFamily(a.familyName) && !isDateFamily(b.familyName) && b.familyName !== 'styled-title') return 1;
    if (isDateFamily(b.familyName) && !isDateFamily(a.familyName) && a.familyName !== 'styled-title') return -1;
    if (a.items.length >= b.items.length * 2 && a.familyName !== 'styled-title' && !isDateFamily(a.familyName)) return -1;
    if (b.items.length >= a.items.length * 2 && b.familyName !== 'styled-title' && !isDateFamily(b.familyName)) return 1;
    return priorityOf(b.familyName) - priorityOf(a.familyName) || b.items.length - a.items.length;
  });

  const best = valid[0];
  // Keep one consistent case across all shown headings of a book: if headings in the book
  // use mixed/Title Case (e.g. "Orin", "Mara"), a spaced "O R I N" or prefixed "MacHERON"
  // takes the same case as the others ("Orin", "MacHeron").
  const isAllCapsLike = (t) => {
    const s = String(t || '').trim();
    if (!s) return false;
    if (isAllCapsWithSmallPrefix(s)) return true;
    const letters = s.replace(/[^A-Za-z]/g, '');
    return letters.length >= 2 && s === s.toUpperCase() && s !== s.toLowerCase();
  };
  const mixedByKey = new Map();
  let mixedCount = 0;
  for (const c of best.items) {
    if (!isAllCapsLike(c.title)) {
      mixedCount++;
      if (c.key && !mixedByKey.has(c.key)) mixedByKey.set(c.key, c.title);
    }
  }
  const mostlyMixed = mixedCount > 0 && mixedCount * 2 >= best.items.length;
  const canonicalTitle = (c) => {
    if (mixedByKey.has(c.key)) return mixedByKey.get(c.key);
    if (mostlyMixed && isAllCapsLike(c.title)) return displayHeadingTitle(c.title);
    return c.title;
  };

  const out = best.items.map((c, i) => ({
    title: canonicalTitle(c),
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

  // If frontmatter/imprint/title blocks precede the first real chapter, represent everything
  // before it as one opening entry carrying the book's own title (never as imprint-line chapters).
  if (best.items.length > 0 && best.items[0].gi > 0) {
    const firstGi = best.items[0].gi;
    let preChars = 0;
    let preWords = 0;
    for (let g = 0; g < firstGi; g++) {
      preChars += flat[g].chars;
      preWords += flat[g].words;
    }
    if (preChars > 0) {
      const f0 = flat[0];
      const openTitle = String(work.short || work.title || 'Opening').trim();
      out.unshift({
        title: openTitle,
        textId: f0.textId,
        blockId: f0.blockId,
        blockIndex: f0.bi,
        frac: 0,
        bookFrac: 0,
        chars: preChars,
        words: preWords,
        wordOffset: 0,
        opening: true,
        ...(f0.page != null ? { page: f0.page } : {}),
        ...(f0.pageLabel ? { pageLabel: f0.pageLabel } : {}),
      });
    }
  }

  return out;
}

function blockIdxFromId(blockId) {
  if (!blockId) return -1;
  const m = /:(\d+)$/.exec(String(blockId));
  return m ? Math.max(0, Number(m[1]) - 1) : -1;
}

function fallbackTitleOf(fallbackText, targetTextId = null) {
  if (fallbackText && typeof fallbackText === 'object' && targetTextId && fallbackText.id && fallbackText.id !== targetTextId) return '';
  const raw = typeof fallbackText === 'string'
    ? fallbackText
    : (fallbackText?.title || fallbackText?.short || fallbackText?.label || '');
  return String(raw || '').trim();
}

function tocTitleOf(work, textId) {
  if (!textId || !Array.isArray(work?.toc)) return '';
  const walk = (nodes) => {
    for (const n of nodes) {
      if (!n) continue;
      if (n.textId === textId) return String(n.title || n.short || n.label || '').trim();
      if (Array.isArray(n.children) && n.children.length) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return '';
  };
  return walk(work.toc);
}

function flattenTocIds(nodes, out, seen) {
  for (const n of nodes || []) {
    if (!n) continue;
    if (n.textId && !seen.has(n.textId)) { seen.add(n.textId); out.push(n.textId); }
    if (Array.isArray(n.children) && n.children.length) flattenTocIds(n.children, out, seen);
  }
}

function textOrderOf(work) {
  if (!work) return [];
  const tocIds = [], tocSeen = new Set();
  flattenTocIds(work.toc, tocIds, tocSeen);
  const pageIds = [];
  if (Array.isArray(work.pageChapters) && work.pageChapters.length) {
    const seen = new Set();
    for (const entry of work.pageChapters) {
      const id = typeof entry === 'number' ? tocIds[entry] : Array.isArray(entry) ? entry[0] : null;
      if (id && !seen.has(id)) { seen.add(id); pageIds.push(id); }
    }
  }
  const anchorIds = Array.isArray(work.anchorTexts) ? work.anchorTexts.filter(Boolean) : [];
  const textIds = Array.isArray(work.textIds) ? work.textIds.filter(Boolean) : [];
  let best = [];
  for (const cand of [textIds, anchorIds, pageIds, tocIds]) {
    if (cand.length > best.length) best = cand;
  }
  return best;
}

/** A named back-matter text standing after the last discovered heading (e.g. "Notes", "Appendix") keeps its own title. */
function trailingNamedTextTitle(work, textId, fallbackText, orderMap, list) {
  if (!textId || !list.length) return '';
  const ti = orderMap.get(textId);
  if (ti == null) return '';
  let lastHti = -1;
  for (const h of list) {
    const hti = orderMap.get(h.textId);
    if (hti != null && hti > lastHti) lastHti = hti;
  }
  if (lastHti < 0 || ti <= lastHti) return '';
  const stored = fallbackTitleOf(fallbackText, textId) || tocTitleOf(work, textId);
  if (!stored || isPageRangeTitle(stored)) return '';
  return stored;
}

/**
 * Turns a reading place (`{ textId, block, blockId, blockIndex, frac, bookFrac, book }`) into its chapter's name:
 * the discovered heading covering that place when the book has cached `foundHeadings`, otherwise
 * the stored chapter's own title/label. When `isExcluded(ref, meta)` is given, a heading whose
 * text or block is excluded by privacy rules is never returned.
 */
export function chapterNameAt(work, place, fallbackText = null, {
  display = true,
  skipOpening = false,
  textOrder = null,
  isExcluded = null,
} = {}) {
  const list = Array.isArray(work?.foundHeadings) && work.foundHeadings.length ? work.foundHeadings : [];
  if (list.length && place) {
    const allowed = (hd) => {
      if (!hd) return false;
      if (typeof isExcluded !== 'function') return true;
      if (hd.textId && isExcluded(hd.textId, { textId: hd.textId, kind: 'text' })) return false;
      if (hd.blockId && isExcluded(hd.blockId, { textId: hd.textId, kind: 'block' })) return false;
      return true;
    };
    const bid = place.block || place.blockId || null;
    const order = textOrder || textOrderOf(work);
    const orderMap = new Map(order.map((id, i) => [id, i]));
    const trailing = trailingNamedTextTitle(work, place.textId, fallbackText, orderMap, list);
    if (trailing) return trailing;
    let hd = null;
    if (place.textId && bid) {
      hd = list.find((h) => h.textId === place.textId && h.blockId === bid) || null;
    }
    if (!hd && place.textId) {
      const ti = orderMap.get(place.textId);
      let bi = Number.isInteger(place.blockIndex) ? place.blockIndex : blockIdxFromId(bid);
      if (bi < 0 && Number.isFinite(place.frac)) {
        const targetFrac = Math.max(0, Math.min(1, place.frac));
        for (const h of list) {
          const hti = orderMap.get(h.textId);
          const hFrac = Number.isFinite(h.frac) ? h.frac : 0;
          if (ti != null && hti != null) {
            if (hti < ti || (hti === ti && hFrac <= targetFrac + 1e-4)) hd = h;
            else if (hti > ti) break;
          } else if (h.textId === place.textId && hFrac <= targetFrac + 1e-4) {
            hd = h;
          }
        }
      } else {
        const targetBi = bi >= 0 ? bi : 0;
        for (const h of list) {
          const hti = orderMap.get(h.textId);
          const hbi = Number.isInteger(h.blockIndex) ? h.blockIndex : Math.max(0, blockIdxFromId(h.blockId));
          if (ti != null && hti != null) {
            if (hti < ti || (hti === ti && hbi <= targetBi)) hd = h;
            else if (hti > ti) break;
          } else if (h.textId === place.textId && hbi <= targetBi) {
            hd = h;
          }
        }
      }
    } else if (!hd && Number.isFinite(place.bookFrac ?? place.book)) {
      const f = Math.max(0, Math.min(1, place.bookFrac ?? place.book));
      hd = list.findLast((x) => (x.bookFrac ?? 0) <= f + 1e-4) || list[0];
    }
    if (hd && allowed(hd)) {
      if (skipOpening && hd.opening) return '';
      return display ? displayHeadingTitle(hd.title) : String(hd.title || '').trim();
    }
    return fallbackTitleOf(fallbackText, place.textId) || tocTitleOf(work, place.textId);
  }
  return fallbackTitleOf(fallbackText, place?.textId) || tocTitleOf(work, place?.textId);
}
