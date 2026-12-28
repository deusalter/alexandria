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

function cleanPhrase(raw, edge) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (edge === 'open') {
    s = s.replace(/^[”’"'»›)\]}\-—–,;:.!?…\s]+/, '');
    s = s.replace(/[,;:\-—–(\[{"'“‘«‹\s]+$/, '');
  } else {
    s = s.replace(/^[”’"'»›)\]}\-—–,;:.!?…\s]+/, '');
    s = s.replace(/[,;:\-—–(\[{"'“‘«‹\s]+$/, '');
  }
  return s.trim();
}

function takeWindow(blockText, starts, fromIdx, toIdx, maxWords, maxChars, fromEnd = false) {
  if (!starts.length) return { text: '', start: 0, end: 0 };
  const lo = Math.max(0, Math.min(starts.length - 1, fromIdx));
  const hi = Math.max(lo, Math.min(starts.length - 1, toIdx));
  if (fromEnd) {
    let a = hi, count = 1;
    while (a > lo && count < maxWords) {
      const candidate = blockText.slice(starts[a - 1].at, starts[hi].end).replace(/\s+/g, ' ');
      if (candidate.length > maxChars && count >= 2) break;
      a--;
      count++;
    }
    const raw = blockText.slice(starts[a].at, starts[hi].end);
    return { text: cleanPhrase(raw, 'close'), start: starts[a].at, end: starts[hi].end };
  }
  let b = lo, count = 1;
  while (b < hi && count < maxWords) {
    const candidate = blockText.slice(starts[lo].at, starts[b + 1].end).replace(/\s+/g, ' ');
    if (candidate.length > maxChars && count >= 2) break;
    b++;
    count++;
  }
  const raw = blockText.slice(starts[lo].at, starts[b].end);
  return { text: cleanPhrase(raw, 'open'), start: starts[lo].at, end: starts[b].end };
}

function indexChapter(chapter) {
  const entries = [];
  let offset = 0;
  for (const b of chapter?.blocks || []) {
    if (!b || SKIP_KINDS.has(b.kind) || SKIP_KINDS.has(b.type)) continue;
    const text = textOf(b);
    const starts = wordsAt(text);
    if (!starts.length) continue;
    entries.push({ block: b, text, starts, offset, endOffset: offset + starts.length });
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

  // Track the furthest/latest position in each book from the chronological rows.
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
    if (!indexed || !indexed.entries.length || indexed.chapter.workId !== row.book) {
      snippets[row.id] = {
        closed: false,
        chapterTitle: chMeta?.title || '',
        remainingWords: remainingAfter,
      };
      continue;
    }

    const fromPos = Math.max(0, Math.min(indexed.totalWords - 1, Math.floor(row.from)));
    const toPos = Math.max(fromPos, Math.min(indexed.totalWords - 1, Math.max(fromPos, Math.floor(row.to) - 1)));
    const startEntry = findEntry(indexed.entries, fromPos);
    const endEntry = findEntry(indexed.entries, toPos);

    if (!startEntry || !may(startEntry.block.id, row.chapter, row.book) || (endEntry && !may(endEntry.block.id, row.chapter, row.book))) {
      snippets[row.id] = { closed: true };
      continue;
    }

    const localStart = fromPos - startEntry.offset;
    const localEnd = endEntry ? toPos - endEntry.offset : localStart;
    const openFull = takeWindow(startEntry.text, startEntry.starts, localStart, startEntry.starts.length - 1, 5, 38, false);
    const openShort = takeWindow(startEntry.text, startEntry.starts, localStart, startEntry.starts.length - 1, 2, 16, false);

    let closeFull = { text: '' };
    let closeShort = { text: '' };
    const spanWords = Math.max(0, toPos - fromPos);
    if (endEntry && spanWords > 8) {
      closeFull = takeWindow(endEntry.text, endEntry.starts, 0, localEnd, 5, 38, true);
      closeShort = takeWindow(endEntry.text, endEntry.starts, 0, localEnd, 2, 16, true);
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
