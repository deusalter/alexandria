// Short opening and closing snippets for The Line You Read.
// Read locally from the person's own books; nothing leaves the computer,
// nothing enters the corpus, and private or closed books yield no words at all.
import fs from 'node:fs/promises';
import { getTextById, getWorkTexts } from '../archive.mjs';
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
const textOf = b => Array.isArray(b?.lines)
  ? b.lines.map(l => (typeof l === 'string' ? l : l?.text || '')).join('\n')
  : String(b?.text || '');

// Function words that read as broken when left dangling at the cut edge of a snippet.
const DANGLING_END = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from',
  'as', 'into', 'onto', 'upon', 'than', 'and', 'or', 'nor', 'but', 'yet', 'so',
  'if', 'that', 'which', 'who', 'whom', 'whose', 'is', 'am', 'are', 'was', 'were',
  'be', 'been', 'being', 'my', 'thy', 'his', 'her', 'its', 'our', 'your', 'their',
  'this', 'these', 'those', 'no', 'not', 'very', 'more', 'most',
]);
const DANGLING_START = new Set([
  'and', 'or', 'nor', 'but', 'yet', 'so', 'than', 'of', 'to', 'for', 'with', 'by',
]);

const SENTENCE_END = /[.!?。！？]["”’')\]]*$/;
const CLAUSE_END = /[,;:—–，；：]["”’')\]]*$/;
const LEADING_LIST_MARK = /^(?:(?:\d{1,3}|[IVXLCDM]{1,6})[.):]\s+|[•·▪▸◦–—\-*§†‡]+\s+)+/;
const FRONT_OR_LICENCE_RE = /project gutenberg|gutenberg(?:-tm)?\s+(?:ebook|license|literary)|transcriber['’]?s note|distributed proofreading|all rights reserved|creative commons|table of contents|copyright\s+\d{4}/i;
const FRONT_OR_LICENCE_TITLE = /^(?:contents|table of contents|copyright|colophon|license|licence|preface|foreword|introduction|acknowledgments?|dedication|title page|half[- ]title|cover|illustrations|index|bibliography|appendix|about the|etymology|extracts|transcriber['’]?s note)$/i;

function isFrontOrLicenceChapter(chapter) {
  if (!chapter) return true;
  if (chapter.matter === 'front' || chapter.matter === 'back') return true;
  if (/-pre-\d+$|-end-\d+$/.test(chapter.id || '')) return true;
  if (FRONT_OR_LICENCE_TITLE.test(String(chapter.title || '').trim())) return true;
  return false;
}

function cleanPhrase(raw, keepSentenceEnd = true) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/^[”’"'»›)\]}\-—–,;:.!?…\s]+/, '');
  s = s.replace(LEADING_LIST_MARK, '');
  if (keepSentenceEnd) {
    s = s.replace(/[,;:\-—–(\[{"'“‘«‹\s]+$/, '');
  } else {
    s = s.replace(/[,;:\-—–.!?(\[{"'“‘«‹\s]+$/, '');
  }
  // Drop an unbalanced stray quote mark at either edge.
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

/**
 * Extract an opening phrase starting at fromIdx, cutting cleanly at a natural
 * sentence or clause end when one lies within a few words, and never ending on
 * a dangling article/preposition/conjunction.
 */
function takeOpening(blockText, starts, fromIdx, maxWords, maxChars) {
  if (!starts.length) return { text: '', start: 0, end: 0 };
  let lo = Math.max(0, Math.min(starts.length - 1, fromIdx));
  // Skip a leading list number or Roman numeral marker ("1.", "II.") so it does not consume a word slot.
  while (lo + 1 < starts.length && /^(?:\d{1,3}|[IVXLCDM]{1,6})$/.test(starts[lo].word) && /^[.):]/.test(punctAfter(blockText, starts, lo).trim())) {
    lo++;
  }
  const limit = Math.min(starts.length - 1, lo + maxWords + 2);

  let sentenceEnd = -1;
  let clauseEnd = -1;
  let fallback = lo;

  for (let i = lo; i <= limit; i++) {
    const count = i - lo + 1;
    const tail = punctAfter(blockText, starts, i);
    const sliceEnd = starts[i].end + (SENTENCE_END.test(tail.trim()) ? tail.trim().length : 0);
    const len = blockText.slice(starts[lo].at, sliceEnd).replace(/\s+/g, ' ').length;
    if (len > maxChars && count >= 3) break;
    if (count <= maxWords) fallback = i;

    const p = tail.trim();
    if (count >= 2 && SENTENCE_END.test(p)) {
      sentenceEnd = i;
      break;
    }
    if (count >= 2 && CLAUSE_END.test(p) && clauseEnd < 0) {
      clauseEnd = i;
    }
  }

  let endIdx = sentenceEnd >= 0 ? sentenceEnd : (clauseEnd >= 0 ? clauseEnd : fallback);

  // If no natural punctuation was found, avoid ending on a dangling function word.
  if (sentenceEnd < 0 && clauseEnd < 0) {
    while (endIdx > lo + 1 && DANGLING_END.has(starts[endIdx].word.toLowerCase())) {
      endIdx--;
    }
    // If stepping back made it tiny, try stepping 1 word forward to complete the noun.
    if (endIdx <= lo && endIdx + 1 < starts.length) endIdx++;
    while (endIdx + 1 < starts.length && endIdx - lo < maxWords + 1 && DANGLING_END.has(starts[endIdx].word.toLowerCase())) {
      endIdx++;
    }
  }

  const endTail = punctAfter(blockText, starts, endIdx).trim();
  const keepMark = SENTENCE_END.test(endTail) ? endTail.replace(/[”’"')\]\s]+$/, '') : '';
  const rawEnd = starts[endIdx].end + keepMark.length;
  const raw = blockText.slice(starts[lo].at, rawEnd);
  return { text: cleanPhrase(raw, true), start: starts[lo].at, end: starts[endIdx].end };
}

/**
 * Extract a closing phrase around toIdx, allowing a 1–3 word nudge forward to
 * finish a clause or sentence if toIdx stopped mid-phrase, and starting after
 * the nearest natural sentence/clause boundary behind it.
 */
function takeClosing(blockText, starts, toIdx, maxWords, maxChars) {
  if (!starts.length) return { text: '', start: 0, end: 0 };
  let hi = Math.max(0, Math.min(starts.length - 1, toIdx));

  // If stopping mid-phrase, look up to 3 words ahead for a sentence/clause end or noun completion.
  const aheadLimit = Math.min(starts.length - 1, hi + 3);
  let finishedAt = -1;
  for (let j = hi; j <= aheadLimit; j++) {
    const p = punctAfter(blockText, starts, j).trim();
    if (SENTENCE_END.test(p) || CLAUSE_END.test(p)) {
      finishedAt = j;
      break;
    }
  }
  if (finishedAt >= 0) {
    hi = finishedAt;
  } else {
    while (hi < aheadLimit && DANGLING_END.has(starts[hi].word.toLowerCase())) hi++;
    while (hi > 1 && DANGLING_END.has(starts[hi].word.toLowerCase())) hi--;
  }

  const backLimit = Math.max(0, hi - (maxWords + 2));
  let sentenceStart = -1;
  let clauseStart = -1;
  let fallback = hi;

  for (let i = hi; i >= backLimit; i--) {
    const count = hi - i + 1;
    const len = blockText.slice(starts[i].at, starts[hi].end).replace(/\s+/g, ' ').length;
    if (len > maxChars && count >= 3) break;
    if (count <= maxWords) fallback = i;

    if (count >= 2 && i > 0) {
      const prevP = punctBefore(blockText, starts, i).trim();
      if (SENTENCE_END.test(prevP)) {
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
    while (startIdx < hi - 1 && DANGLING_START.has(starts[startIdx].word.toLowerCase())) {
      startIdx++;
    }
  }

  const endTail = punctAfter(blockText, starts, hi).trim();
  const keepMark = SENTENCE_END.test(endTail) ? endTail.replace(/[”’"')\]\s]+$/, '') : '';
  const raw = blockText.slice(starts[startIdx].at, starts[hi].end + keepMark.length);
  return { text: cleanPhrase(raw, true), start: starts[startIdx].at, end: starts[hi].end };
}

function indexChapter(chapter) {
  const entries = [];
  let offset = 0;
  for (const b of chapter?.blocks || []) {
    if (!b || SKIP_KINDS.has(b.kind) || SKIP_KINDS.has(b.type)) continue;
    const text = textOf(b);
    const starts = wordsAt(text);
    if (!starts.length) continue;
    const skipSnippet = b.kind === 'h' || b.kind === 'heading' || b.type === 'heading' || FRONT_OR_LICENCE_RE.test(text);
    entries.push({ block: b, text, starts, offset, endOffset: offset + starts.length, skipSnippet });
    offset += starts.length;
  }
  return { entries, totalWords: offset };
}

function findEntry(entries, wordPos) {
  let lo = 0, hi = entries.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const e = entries[mid];
    if (wordPos < e.offset) hi = mid - 1;
    else if (wordPos >= e.endOffset) lo = mid + 1;
    else return e;
  }
  return null;
}

function pageAt(entry, localWordIdx) {
  const b = entry.block;
  const charAt = entry.starts[localWordIdx]?.at ?? 0;
  const breaks = Array.isArray(b.pageBreaks) ? b.pageBreaks : [];
  const hit = breaks.findLast(x => x.offset <= charAt) || b;
  const label = hit.pageLabel ?? hit.page;
  return label != null && label !== '' ? String(label) : null;
}

async function readBookMeta(root, workId) {
  if (!/^w-[a-zA-Z0-9_.:-]+$/.test(workId)) return null;
  try {
    const file = safeResolve(root, 'books', workId, 'meta.json');
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export async function readingLine(root, rows) {
  const snippets = {};
  const books = {};
  if (!rows.length) return { snippets, books };

  // Fail closed on privacy rules: if exclusions cannot be read, emit no text.
  let may = () => false;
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
    may = () => false;
  }

  const uniqueBooks = [...new Set(rows.map(r => r.book))];
  const bookLayouts = new Map();

  for (const workId of uniqueBooks) {
    const meta = await readBookMeta(root, workId);
    const missing = !meta;
    const closed = !missing && (!may(workId) || (Boolean(meta.scanned) && !meta.machineReading));
    let totalWords = 0;
    const chapterOffsets = new Map();
    if (!missing) {
      try {
        const list = await getWorkTexts(root, workId, { includeBlocks: false });
        for (const ch of list || []) {
          const w = Number.isFinite(ch?.words) && ch.words >= 0 ? ch.words : 0;
          chapterOffsets.set(ch.id, { start: totalWords, words: w, title: ch.title || ch.short || ch.label || '' });
          totalWords += w;
        }
      } catch {}
    }
    bookLayouts.set(workId, { missing, closed, totalWords, chapterOffsets });
    books[workId] = { missing, closed, totalWords, remainingWords: null };
  }

  for (const row of rows) {
    const layout = bookLayouts.get(row.book);
    if (!layout || layout.missing || !layout.totalWords) continue;
    const ch = layout.chapterOffsets.get(row.chapter);
    if (!ch) continue;
    const reached = ch.start + Math.min(ch.words || row.to, Math.max(row.to, row.from));
    const rem = Math.max(0, layout.totalWords - reached);
    books[row.book].remainingWords = rem;
    books[row.book].progress = Math.min(1, reached / layout.totalWords);
    books[row.book].lastChapter = row.chapter;
  }

  const chapterCache = new Map();
  async function loadIndexed(chapterId) {
    if (chapterCache.has(chapterId)) return chapterCache.get(chapterId);
    let chapter = null;
    try { chapter = await getTextById(root, chapterId); } catch {}
    const indexed = chapter ? { chapter, ...indexChapter(chapter) } : null;
    chapterCache.set(chapterId, indexed);
    return indexed;
  }

  for (const row of rows) {
    const layout = bookLayouts.get(row.book);
    if (!layout || layout.missing) {
      snippets[row.id] = { missing: true, closed: false };
      continue;
    }
    if (layout.closed || !may(row.chapter, row.book)) {
      snippets[row.id] = { closed: true };
      continue;
    }

    const chMeta = layout.chapterOffsets.get(row.chapter);
    let remainingAfter = null;
    if (chMeta && layout.totalWords > 0) {
      const reached = chMeta.start + Math.min(chMeta.words || row.to, Math.max(row.to, row.from));
      remainingAfter = Math.max(0, layout.totalWords - reached);
    }

    const indexed = await loadIndexed(row.chapter);
    if (!indexed || !indexed.entries.length || indexed.chapter.workId !== row.book || isFrontOrLicenceChapter(indexed.chapter)) {
      snippets[row.id] = {
        closed: false,
        chapterTitle: indexed?.chapter?.title || chMeta?.title || '',
        remainingWords: remainingAfter,
      };
      continue;
    }

    const fromPos = Math.max(0, Math.min(indexed.totalWords - 1, Math.floor(row.from)));
    const toPos = Math.max(fromPos, Math.min(indexed.totalWords - 1, Math.max(fromPos, Math.floor(row.to) - 1)));
    let startEntry = findEntry(indexed.entries, fromPos);
    let endEntry = findEntry(indexed.entries, toPos);

    // If a sitting starts on a chapter heading or licence block, step forward to the first real prose block.
    if (startEntry?.skipSnippet) {
      const si = indexed.entries.indexOf(startEntry);
      const prose = indexed.entries.slice(si + 1).find(e => !e.skipSnippet);
      if (prose) startEntry = prose;
    }
    if (endEntry?.skipSnippet) {
      const ei = indexed.entries.indexOf(endEntry);
      const prose = indexed.entries.slice(0, ei).findLast(e => !e.skipSnippet);
      if (prose) endEntry = prose;
    }

    if (!startEntry || startEntry.skipSnippet || !may(startEntry.block.id, row.chapter, row.book) || (endEntry && !may(endEntry.block.id, row.chapter, row.book))) {
      snippets[row.id] = { closed: !startEntry || !startEntry.skipSnippet };
      continue;
    }

    const localStart = Math.max(0, fromPos - startEntry.offset);
    const localEnd = endEntry ? Math.max(0, Math.min(endEntry.starts.length - 1, toPos - endEntry.offset)) : localStart;
    const openFull = takeOpening(startEntry.text, startEntry.starts, localStart, 6, 44);
    const openShort = takeOpening(startEntry.text, startEntry.starts, localStart, 4, 24);

    let closeFull = { text: '' };
    let closeShort = { text: '' };
    const spanWords = Math.max(0, toPos - fromPos);
    if (endEntry && spanWords > 8) {
      closeFull = takeClosing(endEntry.text, endEntry.starts, localEnd, 6, 44);
      closeShort = takeClosing(endEntry.text, endEntry.starts, localEnd, 4, 24);
      if (closeFull.text.toLowerCase() === openFull.text.toLowerCase()) closeFull = { text: '' };
      if (closeShort.text.toLowerCase() === openShort.text.toLowerCase()) closeShort = { text: '' };
    }

    let pageLabel = null;
    if (row.printed && startEntry && endEntry) {
      const a = pageAt(startEntry, localStart);
      const b = pageAt(endEntry, localEnd);
      if (a && b) pageLabel = a === b ? 'page ' + a : 'pages ' + a + ' to ' + b;
    }

    snippets[row.id] = {
      closed: false,
      open: openFull.text,
      close: closeFull.text,
      openShort: openShort.text,
      closeShort: closeShort.text,
      block: startEntry.block.id,
      start: openFull.start,
      end: openFull.end,
      chapterTitle: indexed.chapter.title || indexed.chapter.short || indexed.chapter.label || chMeta?.title || '',
      pageLabel,
      remainingWords: remainingAfter,
    };
  }

  return { snippets, books };
}
