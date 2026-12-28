// Short whole-phrase opening and closing excerpts for a reading sitting.
// Read locally from the archive; never from front matter or a licence,
// never beyond the words actually read [from, to), and nothing at all when
// the book, chapter, or passage is private or gone.
import fs from 'node:fs/promises';
import { getTextById } from '../archive.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { getExclusions } from '../memory/privacy.mjs';

const CHARACTER = String.raw`(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]\p{M}*`;
const LETTERS = String.raw`(?:(?!${CHARACTER})[\p{L}\p{N}]\p{M}*)+`;
const KOREAN = String.raw`\p{Script=Han}{0,8}\p{Script=Hangul}[\p{Script=Hangul}\p{Script=Han}]*`;
const JOINT = `['’.,\\-‑\u200c\u200d־׳״]`;
const WORD = new RegExp(`${KOREAN}|${CHARACTER}|${LETTERS}(?:(?:${JOINT}|(?<=[א-ת]\\p{M}*)"(?=[א-ת]))${LETTERS})*`, 'gu');
const JOINED = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/;
let cutter = null;

function wordsAt(text) {
  const out = [];
  for (const m of text.matchAll(WORD)) {
    if (!JOINED.test(m[0])) { out.push({ word: m[0], at: m.index, end: m.index + m[0].length }); continue; }
    cutter ||= new Intl.Segmenter('th', { granularity: 'word' });
    for (const s of cutter.segment(m[0])) {
      if (s.isWordLike) out.push({ word: s.segment, at: m.index + s.index, end: m.index + s.index + s.segment.length });
    }
  }
  return out;
}

const SKIP_KINDS = new Set(['image', 'pdf-page', 'table']);
const HEADING_KINDS = new Set(['h', 'heading', 'chapter-marker']);
const textOf = b => Array.isArray(b?.lines)
  ? b.lines.map(l => (typeof l === 'string' ? l : l?.text || '')).join('\n')
  : String(b?.text || '');

const list = s => new Set(s.split(' '));
const DANGLING_END = list('a an the of to in on at by for with from as into onto upon than and or nor but yet so if that which who whom whose is am are was were be been being my thy his her its our your their this these those no not very more most');
const DANGLING_START = list('and or nor but yet so than of to for with by');

const SENTENCE_END = /[.!?。！？]["”’')\]]*$/;
const CLAUSE_END = /[,;:—–，；：]["”’')\]]*$/;
const ABBREV = list('mr mrs ms dr st prof rev gen col capt sgt lt hon jr sr no vol ch fig p pp vs etc inc ltd co dept est approx');
const LEADING_LIST_MARK = /^(?:(?:\d{1,3}|[IVXLCDM]{1,6})[.):]\s+|[•·▪▸◦–—\-*§†‡]+\s+)+/;
const FRONT_OR_LICENCE_RE = /project gutenberg|gutenberg(?:-tm)?\s+(?:ebook|license|literary)|transcriber['’]?s?['’]?\s+note|distributed proofread|all rights reserved|creative commons|table of contents|permission is hereby granted,\s*free of charge|without warranty of any kind|redistribution and use in source and binary forms|no part of this (?:book|publication|work) may be reproduced|\bcopyright\s+(?:©\s*|\(c\)\s*)?\d{4}\b|\bisbn[-:\s]*[\dxX-]{10,}/i;
const FRONT_OR_LICENCE_TITLE = /^(?:contents|table of contents|copyright|colophon|license|licence|uncopyright|preface|foreword|introduction|introductory|acknowledgm?ents?|dedication|title page|half[- ]title|cover|frontispiece|illustrations|list of (?:illustrations|figures|tables)|index|bibliography|appendix|appendices|glossary|notes|endnotes|errata|imprint|credits|epigraph|to the reader|note to the reader|note on the text|etymology|extracts|afterword|postscript|dramatis personae|characters|also by|other editions|about the (?:author|publisher|book|edition|editor|translator)|about this edition|publication details|biographical (?:note|sketch))$/i;
const FRONT_OR_LICENCE_TITLE_PART = /\b(?:licen[cs]e|copyright|uncopyright|colophon|imprint|legal\s+notice|terms\s+of\s+(?:use|service)|public\s+domain\s+dedication|chronological\s+list|critical\s+opinions)\b|(?:publishers?|editors?|transcribers?|translators?|authors?|ebook\s+editors?)['’]?s?['’]?\s+notes?\b/i;
const STRONG_LICENCE_BODY_RE = /project gutenberg(?:-tm)?\s+(?:ebook|license|literary)|permission is hereby granted,\s*free of charge|without warranty of any kind|redistribution and use in source and binary forms|gnu general public license|apache license\b|creative commons\s+(?:attribution|public|zero|cc\b|licen[cs]e)|no part of this (?:book|publication|work) may be reproduced|all rights reserved|distributed proofread/i;
const SHORT_LEGAL_BODY_RE = /\bcopyright\s+(?:©\s*|\(c\)\s*)?\d{4}\b|\bisbn[-:\s]*[\dxX-]{10,}|published\s+by\b|first\s+published\b|this series of books will include\b/i;

const AUTHOR_BIO_TITLE_RE = /^(?:(?:a|the)\s+)?(?:(?:brief|short)\s+)?(?:life|biography|memoir|biographical\s+(?:sketch|note|notice|introduction))\s+of\s+(.+)$/i;

function isAuthorBiographyTitle(title, author) {
  if (!title || !author) return false;
  const m = AUTHOR_BIO_TITLE_RE.exec(title);
  if (!m) return false;
  const subject = m[1].toLowerCase();
  const parts = String(author).toLowerCase().match(/[\p{L}]{4,}/gu) || [];
  return parts.some(part => subject.includes(part));
}

export function isFrontOrLicenceChapter(chapter, meta = null) {
  if (!chapter || typeof chapter !== 'object') return true;
  if (chapter.matter === 'front' || chapter.matter === 'back') return true;
  if (/-pre-\d+$|-end-\d+$/.test(chapter.id || '')) return true;
  const title = String(chapter.title || '').replace(/\s+/g, ' ').trim();
  if (FRONT_OR_LICENCE_TITLE.test(title) || FRONT_OR_LICENCE_TITLE_PART.test(title)) return true;
  if (meta?.author && isAuthorBiographyTitle(title, meta.author)) return true;
  const ancestors = [
    ...(Array.isArray(chapter.tocAncestors) ? chapter.tocAncestors : []),
    ...(chapter.tocParentGroup ? [chapter.tocParentGroup] : []),
  ];
  for (const anc of ancestors) {
    const label = String(anc || '').replace(/\s+/g, ' ').trim();
    if (label && (FRONT_OR_LICENCE_TITLE.test(label) || FRONT_OR_LICENCE_TITLE_PART.test(label))) return true;
  }
  if (Array.isArray(chapter.blocks) && chapter.blocks.length) {
    const texts = [];
    let approxWords = 0;
    for (const b of chapter.blocks) {
      if (!b || SKIP_KINDS.has(b.kind) || SKIP_KINDS.has(b.type)) continue;
      const t = textOf(b).trim();
      if (!t) continue;
      approxWords += t.split(/\s+/).length;
      if (texts.length < 6) texts.push(t);
    }
    const sample = texts.join(' ');
    if (approxWords < 4500 && STRONG_LICENCE_BODY_RE.test(sample)) return true;
    if (approxWords < 1000 && SHORT_LEGAL_BODY_RE.test(sample)) return true;
  }
  return false;
}

function isSentenceEnd(starts, idx, tail) {
  if (!SENTENCE_END.test(tail)) return false;
  if (/[!?。！？]/.test(tail)) return true;
  const w = starts[idx]?.word || '';
  if (ABBREV.has(w.toLowerCase()) || /^[A-Za-z]$/.test(w)) return false;
  return true;
}

function cleanPhrase(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/^[”’"'»›)\]}\-—–,;:.!?…\s]+/, '');
  s = s.replace(LEADING_LIST_MARK, '');
  s = s.replace(/[,;:\-—–(\[{"'“‘«‹\s]+$/, '');
  if ((s.match(/[“"]/g) || []).length === 1 && /^[“"]/.test(s)) s = s.slice(1).trim();
  if ((s.match(/[”"]/g) || []).length === 1 && /[”"]$/.test(s)) s = s.slice(0, -1).trim();
  return s.trim();
}

function punctAfter(blockText, starts, idx) {
  const wEnd = starts[idx].end;
  const nextAt = idx + 1 < starts.length ? starts[idx + 1].at : blockText.length;
  return blockText.slice(wEnd, Math.min(nextAt, wEnd + 4));
}

function punctBefore(blockText, starts, idx) {
  const wAt = starts[idx].at;
  const prevEnd = idx > 0 ? starts[idx - 1].end : 0;
  return blockText.slice(Math.max(prevEnd, wAt - 4), wAt);
}

// Extract an opening whole phrase strictly within [loBound, hiBound].
function takeOpening(blockText, starts, loBound, hiBound, maxWords, maxChars) {
  if (!starts.length || loBound > hiBound) return null;
  let lo = Math.max(0, loBound);
  const hi = Math.min(starts.length - 1, hiBound);
  while (lo < hi && /^(?:\d{1,3}|[IVXLCDM]{1,6})$/.test(starts[lo].word) && /^[.):]/.test(punctAfter(blockText, starts, lo).trim())) {
    lo++;
  }
  const limit = Math.min(hi, lo + maxWords + 2);

  let sentenceEnd = -1;
  let clauseEnd = -1;
  let fallback = lo;

  for (let i = lo; i <= limit; i++) {
    const count = i - lo + 1;
    const tail = punctAfter(blockText, starts, i).trim();
    const stop = isSentenceEnd(starts, i, tail);
    const sliceEnd = starts[i].end + (stop ? tail.length : 0);
    const len = blockText.slice(starts[lo].at, sliceEnd).replace(/\s+/g, ' ').length;
    if (len > maxChars && count >= 3) break;
    if (count <= maxWords) fallback = i;

    if (count >= 2 && stop) {
      sentenceEnd = i;
      break;
    }
    if (count >= 2 && CLAUSE_END.test(tail) && clauseEnd < 0) {
      clauseEnd = i;
    }
  }

  let endIdx = sentenceEnd >= 0 ? sentenceEnd : (clauseEnd >= 0 ? clauseEnd : fallback);
  if (sentenceEnd < 0 && clauseEnd < 0) {
    while (endIdx > lo + 1 && DANGLING_END.has(starts[endIdx].word.toLowerCase())) endIdx--;
    while (endIdx < limit && endIdx - lo < maxWords + 1 && DANGLING_END.has(starts[endIdx].word.toLowerCase())) endIdx++;
    while (endIdx > lo && DANGLING_END.has(starts[endIdx].word.toLowerCase())) endIdx--;
  }

  const endTail = punctAfter(blockText, starts, endIdx).trim();
  const keepMark = isSentenceEnd(starts, endIdx, endTail) ? endTail.replace(/[”’"')\]\s]+$/, '') : '';
  const text = cleanPhrase(blockText.slice(starts[lo].at, starts[endIdx].end + keepMark.length));
  if (!text) return null;
  return { text, start: starts[lo].at, end: starts[endIdx].end, loIdx: lo, hiIdx: endIdx };
}

// Extract a closing whole phrase strictly within [loBound, hiBound] — never past what was read.
function takeClosing(blockText, starts, loBound, hiBound, maxWords, maxChars) {
  if (!starts.length || loBound > hiBound) return null;
  const lo = Math.max(0, loBound);
  let hi = Math.min(starts.length - 1, hiBound);

  // If the read edge landed mid-phrase on a dangling function word, step backward inside [lo, hi].
  while (hi > lo && DANGLING_END.has(starts[hi].word.toLowerCase())) hi--;

  const backLimit = Math.max(lo, hi - (maxWords + 2));
  let sentenceStart = -1;
  let clauseStart = -1;
  let fallback = hi;

  for (let i = hi; i >= backLimit; i--) {
    const count = hi - i + 1;
    const len = blockText.slice(starts[i].at, starts[hi].end).replace(/\s+/g, ' ').length;
    if (len > maxChars && count >= 3) break;
    if (count <= maxWords) fallback = i;

    if (count >= 2 && i > lo) {
      const prevP = punctBefore(blockText, starts, i).trim();
      if (isSentenceEnd(starts, i - 1, prevP)) {
        sentenceStart = i;
        break;
      }
      if (CLAUSE_END.test(prevP) && clauseStart < 0) {
        clauseStart = i;
      }
    } else if (i === 0 && count >= 2) {
      sentenceStart = 0;
      break;
    }
  }

  let startIdx = sentenceStart >= 0 ? sentenceStart : (clauseStart >= 0 ? clauseStart : fallback);
  if (sentenceStart < 0 && clauseStart < 0) {
    while (startIdx < hi - 1 && DANGLING_START.has(starts[startIdx].word.toLowerCase())) startIdx++;
  }

  const endTail = punctAfter(blockText, starts, hi).trim();
  const keepMark = isSentenceEnd(starts, hi, endTail) ? endTail.replace(/[”’"')\]\s]+$/, '') : '';
  const text = cleanPhrase(blockText.slice(starts[startIdx].at, starts[hi].end + keepMark.length));
  if (!text) return null;
  return { text, start: starts[startIdx].at, end: starts[hi].end, loIdx: startIdx, hiIdx: hi };
}

function indexChapter(chapter) {
  const entries = [];
  let offset = 0;
  for (const b of chapter?.blocks || []) {
    if (!b || SKIP_KINDS.has(b.kind) || SKIP_KINDS.has(b.type)) continue;
    const text = textOf(b);
    const starts = wordsAt(text);
    if (!starts.length) continue;
    const skip = HEADING_KINDS.has(b.kind) || HEADING_KINDS.has(b.type) || FRONT_OR_LICENCE_RE.test(text);
    entries.push({ block: b, text, starts, offset, endOffset: offset + starts.length, skip });
    offset += starts.length;
  }
  return { entries, totalWords: offset };
}

/**
 * Extract the opening and closing whole phrases for one sitting strictly inside
 * [from, to) of a loaded chapter. Returns null for front matter, licences,
 * out-of-range positions, or excluded blocks.
 */
export function extractPhrases(chapter, range, { maxWords = 6, maxChars = 44, mayBlock = () => true, meta = null } = {}) {
  if (!chapter || isFrontOrLicenceChapter(chapter, meta)) return null;
  const from = range?.from, to = range?.to;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) return null;

  const { entries, totalWords } = indexChapter(chapter);
  if (!entries.length || from >= totalWords) return null;

  const readStart = from;
  const readEnd = Math.min(to, totalWords) - 1; // inclusive last word index actually read
  if (readEnd < readStart) return null;

  // Only blocks overlapping [readStart, readEnd] that are real prose (never headings or licences).
  const inRange = entries.filter(e => !e.skip && e.endOffset > readStart && e.offset <= readEnd);
  if (!inRange.length) return null;

  const startEntry = inRange[0];
  const endEntry = inRange[inRange.length - 1];
  if (!mayBlock(startEntry.block.id) || !mayBlock(endEntry.block.id)) return null;

  const startLo = Math.max(0, readStart - startEntry.offset);
  const startHi = Math.min(startEntry.starts.length - 1, readEnd - startEntry.offset);
  const open = takeOpening(startEntry.text, startEntry.starts, startLo, startHi, maxWords, maxChars);
  if (!open) return null;

  const openEndGlobal = startEntry.offset + open.hiIdx;
  let closeText = '';
  if (readEnd - openEndGlobal >= 3) {
    const endLo = Math.max(0, Math.max(readStart, openEndGlobal + 1) - endEntry.offset);
    const endHi = Math.min(endEntry.starts.length - 1, readEnd - endEntry.offset);
    const close = takeClosing(endEntry.text, endEntry.starts, endLo, endHi, maxWords, maxChars);
    if (close && close.text.toLowerCase() !== open.text.toLowerCase()) {
      closeText = close.text;
    }
  }

  return {
    open: open.text,
    close: closeText,
    block: startEntry.block.id,
    start: open.start,
    end: open.end,
  };
}

async function readBookMeta(root, workId) {
  if (typeof workId !== 'string' || !/^w-[a-zA-Z0-9_.:-]+$/.test(workId)) return null;
  try {
    return JSON.parse(await fs.readFile(safeResolve(root, 'books', workId, 'meta.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Resolve short opening/closing whole phrases for a list of reading sittings.
 * Returns `{ [sittingId]: { open, close, block, start, end } }` containing ONLY
 * sittings whose book, chapter, and passages exist, are not private/excluded,
 * and are not front matter or licence text.
 */
export async function sittingPhrases(root, rows, opts = {}) {
  const out = {};
  if (!Array.isArray(rows) || !rows.length) return out;

  // Fail closed: if privacy rules cannot be read, return nothing at all.
  let may;
  try {
    const { items, allow } = await getExclusions(root);
    const shut = new Set(items.map(x => x.ref));
    const open = new Set(allow.map(x => x.ref));
    may = (...refs) => {
      for (const ref of refs) {
        if (!ref) continue;
        if (shut.has(ref)) return false;
        if (open.has(ref)) return true;
      }
      return true;
    };
  } catch {
    return out;
  }

  const metaCache = new Map();
  async function loadMeta(workId) {
    if (metaCache.has(workId)) return metaCache.get(workId);
    const meta = await readBookMeta(root, workId);
    metaCache.set(workId, meta);
    return meta;
  }

  const chapterCache = new Map();
  async function loadChapter(chapterId) {
    if (chapterCache.has(chapterId)) return chapterCache.get(chapterId);
    let chapter = null;
    try { chapter = await getTextById(root, chapterId); } catch {}
    chapterCache.set(chapterId, chapter);
    return chapter;
  }

  const frontEndCache = new Map();
  async function leadingFrontEnd(workId, meta) {
    if (frontEndCache.has(workId)) return frontEndCache.get(workId);
    const ids = (Array.isArray(meta?.textIds) ? meta.textIds : Array.isArray(meta?.texts) ? meta.texts : [])
      .map(x => (typeof x === 'string' ? x : x?.id))
      .filter(Boolean)
      .slice(0, 6);
    let lastFront = -1;
    let sawFront = false;
    for (let i = 0; i < ids.length; i++) {
      if (/-end-\d+$/.test(ids[i])) break;
      const ch = await loadChapter(ids[i]);
      if (ch && isFrontOrLicenceChapter(ch, meta)) {
        sawFront = true;
        lastFront = i;
      } else if (!sawFront) {
        break;
      }
    }
    const covered = new Set(lastFront >= 0 ? ids.slice(0, lastFront + 1) : []);
    frontEndCache.set(workId, covered);
    return covered;
  }

  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    const meta = await loadMeta(row.book);
    if (!meta || (meta.scanned && !meta.machineReading)) continue;
    if (!may(row.chapter, row.book)) continue;

    const leadingFront = await leadingFrontEnd(row.book, meta);
    if (leadingFront.has(row.chapter)) continue;

    const chapter = await loadChapter(row.chapter);
    if (!chapter || chapter.workId !== row.book) continue;

    const phrase = extractPhrases(chapter, row, {
      ...opts,
      meta,
      mayBlock: blockId => may(blockId, row.chapter, row.book),
    });
    if (phrase) out[row.id] = phrase;
  }

  return out;
}
