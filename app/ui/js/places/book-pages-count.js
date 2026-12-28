/* Whole-book page numbering shared with Reader (ax.bookpages.v1.<workId>).
   Reads exact measured per-chapter counts when the Reader has laid out this book,
   and otherwise uses the identical character+heading formula so every page number matches. */

const DEFAULT_CPP = 1800;

export const formatPage = n => Math.max(1, Math.round(Number(n) || 1)).toLocaleString('en-US');

/** Deduplicated chapter list in reading order from a work's toc (or anchorTexts). */
export function chaptersOf(w) {
  const seen = new Set();
  const out = [];
  for (const t of w.toc || []) {
    if (!t || !t.textId || seen.has(t.textId)) continue;
    seen.add(t.textId);
    out.push({
      id: t.textId,
      label: String(t.label || '').trim() || t.textId,
      chars: Math.max(0, Number(t.chars) || 0),
    });
  }
  if (!out.length && Array.isArray(w.anchorTexts)) {
    for (const id of w.anchorTexts) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: id, chars: 0 });
    }
  }
  return out;
}

/** Read cached exact chapter page counts written by the Reader, if present and matching chapter count. */
function readCachedPages(workId, chapterCount) {
  if (!workId || !chapterCount) return null;
  try {
    const raw = localStorage.getItem('ax.bookpages.v1.' + workId);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const sig = Array.isArray(data?.order) ? data.order[0] : null;
    const arr = sig && Array.isArray(data?.map?.[sig]) ? data.map[sig] : null;
    if (!arr || arr.length !== chapterCount) return null;
    if (!arr.every(n => Number.isFinite(n) && n >= 1)) return null;
    return arr.map(n => Math.round(n));
  } catch {
    return null;
  }
}

/** Compute exact cumulative-character midpoint fractions [0..1] for every block in a chapter. */
export function buildBlockPositions(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  let total = 0;
  const lens = blocks.map(b => {
    const len = Math.max(1, String(b.text || '').length);
    total += len;
    return len;
  });
  const byId = new Map();
  let acc = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b?.id) byId.set(b.id, (acc + lens[i] * 0.5) / Math.max(1, total));
    acc += lens[i];
  }
  return { total, byId };
}

/** Build a pure whole-book page model matching Reader's book-pages.js. */
export function createBookPageModel(w) {
  const chapters = chaptersOf(w);
  const scanOnly = !!(w.scanned && !w.machineReading);
  const cached = !scanOnly ? readCachedPages(w.id, chapters.length) : null;
  const rawPages = Number(w.pages);
  const hasExplicitPages = Number.isFinite(rawPages) && rawPages > 0;
  const hasChapterChars = chapters.some(c => c.chars > 0);
  const hasPages = Boolean(cached || hasChapterChars || hasExplicitPages);

  let counts;
  let complete = false;
  if (!hasPages) {
    counts = [];
  } else if (cached) {
    counts = cached;
    complete = true;
  } else if (scanOnly || !chapters.length || !hasChapterChars) {
    // Picture-only scan or metadata-only work: respect the work's own page count.
    const totalFallback = Math.max(1, Math.round(rawPages || 1));
    if (!chapters.length) {
      counts = [];
    } else {
      const per = totalFallback / chapters.length;
      counts = chapters.map((_, i) => Math.max(1, Math.round((i + 1) * per) - Math.round(i * per)));
    }
    complete = scanOnly && hasExplicitPages;
  } else {
    // Exact same length+heading fallback as reader/book-pages.js
    counts = chapters.map((c, i) => Math.max(1, Math.ceil((c.chars + (i === 0 ? 0.55 : 0.35) * DEFAULT_CPP) / DEFAULT_CPP)));
  }

  let acc = 0;
  const starts = [];
  for (let i = 0; i < counts.length; i++) {
    starts.push(acc + 1);
    acc += counts[i];
  }
  const total = hasPages ? Math.max(1, acc || Math.round(rawPages || 1)) : 0;

  const byId = new Map();
  const entries = chapters.map((c, i) => {
    const pages = counts[i] || 1;
    const startPage = starts[i] || 1;
    const f0 = total ? (startPage - 1) / total : 0;
    const f1 = total ? (startPage - 1 + pages) / total : 0;
    const item = { ...c, index: i, pages, startPage, f0, f1 };
    byId.set(c.id, item);
    return item;
  });

  const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));

  function chapterStart(idOrIdx) {
    const c = typeof idOrIdx === 'number' ? entries[idOrIdx] : byId.get(idOrIdx);
    return c ? c.startPage : 1;
  }

  function chapterPages(idOrIdx) {
    const c = typeof idOrIdx === 'number' ? entries[idOrIdx] : byId.get(idOrIdx);
    return c ? c.pages : 1;
  }

  function pageForFraction(frac) {
    if (!hasPages) return 0;
    const f = clamp01(frac);
    return Math.max(1, Math.min(total, Math.floor(f * (total - 0.0001)) + 1));
  }

  function chapterAtFraction(frac) {
    if (!entries.length) return null;
    const f = clamp01(frac);
    const page = pageForFraction(f);
    let lo = 0, hi = entries.length - 1, found = entries[0];
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = entries[mid];
      if (page >= c.startPage && page < c.startPage + c.pages) { found = c; break; }
      if (page < c.startPage) hi = mid - 1;
      else { found = c; lo = mid + 1; }
    }
    const span = Math.max(1e-6, found.f1 - found.f0);
    const within = clamp01((f - found.f0) / span);
    return { chapter: found, page, within };
  }

  function locateAnnotation(a, idx, allLen, { blockPositions = null, maxBlockByChapter = null } = {}) {
    const ch = a.textId ? byId.get(a.textId) : null;
    if (!ch) {
      const f = allLen > 1 ? idx / (allLen - 1) : 0.15;
      return { f, page: pageForFraction(f), chapter: null };
    }
    const exact = blockPositions?.get(ch.id)?.byId?.get(a.target);
    let within;
    if (typeof exact === 'number') {
      within = Math.max(0, Math.min(0.9999, exact));
    } else {
      const blkRaw = String(a.target || '').split(':')[1] || '';
      const blkNum = parseInt(blkRaw, 10);
      const seenMax = maxBlockByChapter?.get(ch.id) || 0;
      const estBlocks = Math.max(6, seenMax, Math.round((ch.chars || 1200) / 360));
      within = Number.isFinite(blkNum) && blkNum > 0
        ? Math.max(0.005, Math.min(0.995, (blkNum - 0.5) / estBlocks))
        : 0.25;
    }
    const f = ch.f0 + (ch.f1 - ch.f0) * within;
    const page = ch.startPage + Math.min(ch.pages - 1, Math.floor(within * ch.pages));
    return { f, page, chapter: ch };
  }

  return {
    chapters: entries,
    total,
    hasPages,
    complete,
    scanOnly,
    byId,
    formatPage,
    chapterStart,
    chapterPages,
    pageForFraction,
    chapterAtFraction,
    locateAnnotation,
  };
}
