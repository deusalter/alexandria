export const formatPage = n => Math.max(1, Math.round(Number(n) || 1)).toLocaleString('en-US');

const cleanLabel = (raw, id) => {
  const s = String(raw || '').trim();
  return s && s !== id ? s : '';
};

/** Walk a possibly nested toc tree (entry.children), returning deduplicated entries in reading order and a textId -> label map. */
function walkToc(list, labels, flatToc, seenToc, parentLabel = '') {
  for (const t of list || []) {
    if (!t) continue;
    const lbl = cleanLabel(t.label, t.textId);
    if (t.textId) {
      if (lbl) {
        const prev = labels.get(t.textId);
        // Prefer a child label that refines its parent on the same textId (e.g. "Inferno: Canto I" under "INFERNO"),
        // while keeping a parent heading over a parenthetical subtitle like "(Supplied by ...)".
        const refines = prev && parentLabel && prev.toLowerCase() === parentLabel.toLowerCase() &&
          !/^\(/.test(lbl) && lbl.toLowerCase().startsWith(parentLabel.toLowerCase());
        if (!prev || refines) labels.set(t.textId, lbl);
      }
      if (!seenToc.has(t.textId)) {
        seenToc.add(t.textId);
        flatToc.push(t);
      }
    }
    if (Array.isArray(t.children) && t.children.length) {
      walkToc(t.children, labels, flatToc, seenToc, lbl || parentLabel);
    }
  }
}

/** Deduplicated chapter list in reading order from a work's pageChapters / nested toc (or anchorTexts). Never falls back to raw ids. */
export function chaptersOf(w) {
  const labels = new Map();
  const flatToc = [];
  const seenToc = new Set();
  walkToc(w.toc, labels, flatToc, seenToc);
  const extra = w._chapterHeadings || null;
  if (w.pageChapters?.length) {
    const out = [];
    for (const entry of w.pageChapters) {
      if (typeof entry === 'number') {
        const t = flatToc[entry];
        if (!t) continue;
        out.push({
          id: t.textId,
          chars: Math.max(0, Number(t.chars) || 0),
          label: cleanLabel(labels.get(t.textId) || t.label || extra?.[t.textId], t.textId),
        });
      } else if (Array.isArray(entry)) {
        const [id, chars, heading] = entry;
        if (!id) continue;
        out.push({
          id,
          chars: Math.max(0, Number(chars) || 0),
          label: cleanLabel(labels.get(id) || heading || extra?.[id], id),
        });
      }
    }
    return out;
  }
  const out = flatToc.map(t => ({
    id: t.textId,
    label: cleanLabel(labels.get(t.textId) || t.label || extra?.[t.textId], t.textId),
    chars: Math.max(0, Number(t.chars) || 0),
  }));
  if (!out.length && Array.isArray(w.anchorTexts)) {
    const seen = new Set();
    for (const id of w.anchorTexts) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: cleanLabel(extra?.[id], id), chars: 0 });
    }
  }
  return out;
}

// A port is per launch. The startup script supplies the archive's last measured layouts.
let settings = () => [1280, 800, 1, 20, 1.56, 66], save;
export function configureCounts(current, persist) { settings = current; save = persist; }

export function countKey(w) {
  let hash = 2166136261;
  for (const t of chaptersOf(w)) {
    const part = [t.id, t.chars].join('|');
    for (let i = 0; i < part.length; i++) hash = Math.imul(hash ^ part.charCodeAt(i), 16777619);
  }
  return JSON.stringify([hash, w.fingerprint, ...settings(w.id)]);
}

export function charsPerPage(w) {
  const [width, height, scale, size, leading, chars, , , , ownChars, ownSize] = settings(w.id);
  const manualSize = Boolean(ownSize) || size !== 20;
  const manualWidth = Boolean(ownChars) || chars !== 66;
  const baseRead = Math.round(size * scale * 2) / 2;
  let read = baseRead;
  let line = Math.round(read * leading);
  const avgRatio = 0.455;
  let avg = avgRatio * read;
  const bW = width / Math.max(1, height) > 2.2 ? Math.round(height * 2.2) : width;
  const leafW = bW / 2;
  const minInner = Math.round(Math.max(36 * scale, Math.min(72 * scale, leafW * 0.075)));
  const minOuter = Math.round(Math.max(58 * scale, Math.min(130 * scale, leafW * 0.135)));
  const availCol = leafW - minInner - minOuter;
  let measure;
  if (availCol >= avg * 50) {
    if (!manualSize) {
      const targetChars = manualWidth ? Math.max(56, Math.min(72, chars)) : Math.max(60, Math.min(62, chars));
      const grown = Math.max(read, Math.min(Math.round(28 * scale), Math.round(((leafW * 0.64) / (60 * avgRatio)) * 2) / 2));
      if (grown > read + 0.25 && targetChars <= 72) {
        read = grown;
        line = Math.round(read * leading);
        avg = avgRatio * read;
      }
    }
    const cap = width >= 1500 && !manualWidth ? Math.round(leafW * 0.69) : availCol;
    const wantChars = manualWidth ? Math.max(56, Math.min(72, chars)) : Math.max(56, Math.min(60, chars));
    measure = Math.round(Math.min(avg * wantChars, cap, availCol));
  } else {
    const minSide = Math.round(Math.max(28 * scale, Math.min(120 * scale, bW * 0.09)));
    measure = Math.max(120, Math.round(Math.min(avg * chars, bW - 2 * minSide)));
  }
  const laptop = Math.max(0, Math.min(1, (1040 - height) / 110));
  const minTop = Math.round((54 - 12 * laptop) * scale);
  const baseTop = Math.round(Math.max(minTop, Math.min(92 * scale, height * (0.082 - 0.033 * laptop))));
  const baseBot = Math.round(Math.max(90 * scale, Math.min(132 * scale, height * (0.118 - 0.029 * laptop))));
  const pageH = Math.max(line * 8, Math.floor((height - baseTop - baseBot) / line) * line);
  const lines = Math.max(6, Math.floor(pageH / Math.max(1, line)));
  const perLine = Math.max(20, measure / Math.max(1, avg));
  return Math.max(200, lines * perLine * .82);
}

export function estimatePages(chars, i, cpp) {
  return Math.max(1, Math.ceil(Math.max(1, chars) / cpp + (i === 0 ? .55 : .35)));
}

export function calibratedCpp(chars, exact, baseCpp) {
  let sumChars = 0, sumBody = 0;
  for (let i = 0; i < chars.length; i++) {
    const n = exact[i];
    if (Number.isInteger(n) && n >= 2) {
      sumChars += Math.max(1, Number(chars[i]) || 1);
      sumBody += Math.max(0.5, n - (i === 0 ? 0.55 : 0.30));
    }
  }
  if (sumBody < 2) return baseCpp;
  const obs = Math.max(baseCpp * 0.5, Math.min(baseCpp * 1.8, sumChars / sumBody));
  const w = Math.min(1, sumBody / 12);
  return baseCpp * (1 - w) + obs * w;
}

export function lastCount(w, length) {
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  if (!Array.isArray(rows) || !w?.id) return null;
  const key = countKey(w);
  const exact = rows.find(r => r.id === w.id && r.key === key && r.pages.length === length);
  if (exact) return exact;
  return rows.find(r => r.id === w.id && r.pages.length === length) || null;
}

export function cachedCount(w, length, layout) {
  const key = countKey(w);
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS;
  if (!Array.isArray(rows) || !w?.id) return null;
  const exact = rows.find(r => r.id === w.id && r.key === key &&
    (!layout || layout === r.layout) && r.pages.length === length);
  if (exact || layout) return exact || null;
  return rows.find(r => r.id === w.id && r.pages.length === length) || null;
}

function cachedChunkHeadingPage(textId, blockId, expectedTotal) {
  if (!textId || !blockId) return 0;
  const cuts = globalThis.ALEXANDRIA_CHUNK_CUTS;
  if (!Array.isArray(cuts)) return 0;
  const prefix = `${textId}|`;
  let fallback = 0;
  for (const row of cuts) {
    if (!row || typeof row.key !== 'string' || !row.key.startsWith(prefix) || !Array.isArray(row.headingPages)) continue;
    const hit = row.headingPages.find(pair => Array.isArray(pair) && pair[0] === blockId && Number.isInteger(pair[1]) && pair[1] >= 1);
    if (!hit) continue;
    const last = Array.isArray(row.chunks) && row.chunks.at(-1);
    const rowTotal = last ? (last[5] + last[7]) : 0;
    if (expectedTotal && rowTotal === expectedTotal) return hit[1];
    if (!fallback) fallback = hit[1];
  }
  return fallback;
}

export function keepCount(row) {
  if (!save) return;
  const rows = globalThis.ALEXANDRIA_PAGE_COUNTS || [];
  globalThis.ALEXANDRIA_PAGE_COUNTS = [row, ...rows.filter(r => r.id !== row.id || r.key !== row.key)].slice(0, 256);
  save(row).catch(() => {}); // A missing cache is rebuilt on the next visit.
}

/** Compute block positions, indices, and weighted character spans for a chapter. */
export function buildBlockPositions(blocks, { chapterIndex = 0 } = {}) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  // Account for chapter opening heading space and non-prose blocks (verse, headings, pictures).
  const headWeight = chapterIndex === 0 ? 700 : 420;
  let total = headWeight;
  const rawLens = [];
  const weights = blocks.map(b => {
    if (!b || b.duplicateTitle) { rawLens.push(0); return 0; }
    const txt = Array.isArray(b.lines)
      ? b.lines.map(l => (typeof l === 'string' ? l : l?.text || '')).join('\n')
      : String(b.text || '');
    rawLens.push(txt.length);
    let w;
    if (b.kind === 'h') w = Math.max(180, txt.length);
    else if (b.picture || b.kind === 'fig' || b.kind === 'pdf-page') w = 650;
    else if (Array.isArray(b.lines)) w = Math.max(80, b.lines.length * 55);
    else w = Math.max(1, txt.length);
    total += w;
    return w;
  });
  const byId = new Map();
  const indexById = new Map();
  const spanById = new Map();
  let acc = headWeight;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b?.id) {
      indexById.set(b.id, i);
      byId.set(b.id, (acc + weights[i] * 0.5) / Math.max(1, total));
      spanById.set(b.id, { start: acc, weight: weights[i], chars: rawLens[i] });
    }
    acc += weights[i];
  }
  return { total, byId, indexById, spanById };
}

/** Build a pure whole-book page model matching Reader's book-pages.js. */
export function createBookPageModel(w) {
  const chapters = chaptersOf(w);
  const scanOnly = !!(w.scanned && !w.machineReading);
  const cached = !scanOnly ? cachedCount(w, chapters.length) : null;
  const rawPages = Number(w.pages);
  const hasExplicitPages = Number.isFinite(rawPages) && rawPages > 0;
  const hasChapterChars = chapters.some(c => c.chars > 0);
  const hasPages = Boolean(cached || hasChapterChars || hasExplicitPages);

  let counts;
  let exactCounts = [];
  let complete = false;
  if (!hasPages) {
    counts = [];
  } else if (cached) {
    const baseCpp = charsPerPage(w);
    const exact = Array.isArray(cached.exact) && cached.exact.length === chapters.length ? cached.exact : [];
    const savedPages = Array.isArray(cached.pages) && cached.pages.length === chapters.length ? cached.pages : [];
    const cal = calibratedCpp(chapters.map(c => c.chars), exact, baseCpp);
    exactCounts = exact;
    counts = chapters.map((c, i) => {
      const n = exact[i];
      if (Number.isInteger(n) && n >= 1) return n;
      const p = savedPages[i];
      if (Number.isInteger(p) && p >= 1) return p;
      return estimatePages(c.chars, i, cal);
    });
    complete = exact.length === chapters.length && exact.every(n => Number.isInteger(n) && n >= 1);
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
    if (complete) exactCounts = counts.slice();
  } else {
    // Exact same length+heading fallback as reader/book-pages.js
    const cpp = charsPerPage(w);
    counts = chapters.map((c, i) => estimatePages(c.chars, i, cpp));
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

  function isChapterStartExact(idOrIdx) {
    if (complete) return true;
    const c = typeof idOrIdx === 'number' ? entries[idOrIdx] : byId.get(idOrIdx);
    if (!c) return false;
    if (c.index === 0) return true;
    for (let i = 0; i < c.index; i++) {
      if (!(Number.isInteger(exactCounts[i]) && exactCounts[i] >= 1)) return false;
    }
    return true;
  }

  function isHeadingPageExact(hd) {
    if (complete) return true;
    if (!hd) return false;
    const ch = (hd.textId || hd.id) ? byId.get(hd.textId || hd.id) : null;
    if (!ch || !isChapterStartExact(ch.index)) return false;
    if (hd.opening) return true;
    if (hd.blockId) {
      if (cachedChunkHeadingPage(ch.id, hd.blockId, ch.pages) >= 1) return true;
      if (breakPageFor(ch.id, hd.blockId, 0) >= 1) return true;
    }
    return false;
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

  function locateAnnotation(a, idx, allLen, { blockPositions = null, maxBlockByChapter = null, breaksByChapter = null } = {}) {
    const ch = a.textId ? byId.get(a.textId) : null;
    if (!ch) {
      const f = allLen > 1 ? idx / (allLen - 1) : 0.15;
      return { f, page: pageForFraction(f), chapter: null };
    }
    const bp = blockPositions?.get(ch.id);
    const blkRaw = String(a.target || '').split(':')[1] || '';
    const blkNum = parseInt(blkRaw.replace(/^b/i, ''), 10);
    let blockIdx = bp?.indexById?.has(a.target) ? bp.indexById.get(a.target) : null;
    if (blockIdx == null && Number.isFinite(blkNum) && blkNum > 0) blockIdx = blkNum - 1;
    const off = Math.max(0, Number(a.start) || 0);

    // Prefer exact page-break boundaries recorded by the Reader (or measured offscreen at the same layout).
    const chBreaks = breaksByChapter?.get(ch.id) || cached?.breaks?.[ch.id];
    if (Array.isArray(chBreaks) && Number.isInteger(blockIdx) && blockIdx >= 0) {
      let localCol = 0;
      for (let i = 0; i < chBreaks.length; i++) {
        const [bi, bo] = chBreaks[i];
        if (blockIdx > bi || (blockIdx === bi && off >= bo)) localCol = i + 1;
        else break;
      }
      const localIdx = Math.min(ch.pages - 1, localCol);
      const page = ch.startPage + localIdx;
      // Place f inside this page's slice ordered by (blockIdx, off) so multiple notes on the same page stay in reading order.
      const prevBreak = localCol > 0 ? chBreaks[localCol - 1] : [0, 0];
      const nextBreak = localCol < chBreaks.length ? chBreaks[localCol] : null;
      let intra = 0.5;
      if (nextBreak) {
        const spanBlocks = Math.max(1, (nextBreak[0] - prevBreak[0]) * 1000 + (nextBreak[1] - prevBreak[1]));
        const curPos = Math.max(0, (blockIdx - prevBreak[0]) * 1000 + (off - prevBreak[1]));
        intra = Math.max(0.05, Math.min(0.95, curPos / spanBlocks));
      } else {
        const tailBlocks = Math.max(1, (bp?.indexById?.size || (blockIdx + 2)) - prevBreak[0]);
        intra = Math.max(0.05, Math.min(0.95, ((blockIdx - prevBreak[0]) + Math.min(0.9, off / 1000)) / tailBlocks));
      }
      const within = (localIdx + intra) / Math.max(1, ch.pages);
      const f = ch.f0 + (ch.f1 - ch.f0) * within;
      return { f, page, chapter: ch, exact: isChapterStartExact(ch.index) };
    }

    const span = bp?.spanById?.get(a.target);
    let within;
    if (span) {
      const charFrac = span.chars > 0 ? Math.max(0, Math.min(1, off / span.chars)) : 0.5;
      within = Math.max(0, Math.min(0.9999, (span.start + span.weight * charFrac) / Math.max(1, bp.total)));
    } else if (typeof bp?.byId?.get(a.target) === 'number') {
      within = Math.max(0, Math.min(0.9999, bp.byId.get(a.target)));
    } else {
      const seenMax = maxBlockByChapter?.get(ch.id) || 0;
      const estBlocks = Math.max(6, seenMax, Math.round((ch.chars || 1200) / 360));
      within = Number.isFinite(blkNum) && blkNum > 0
        ? Math.max(0.005, Math.min(0.995, (blkNum - 0.5) / estBlocks))
        : 0.25;
    }
    const f = ch.f0 + (ch.f1 - ch.f0) * within;
    const page = ch.startPage + Math.min(ch.pages - 1, Math.floor(within * ch.pages));
    return { f, page, chapter: ch, exact: complete };
  }

  function breakPageFor(textId, blockId, offset = 0) {
    const ch = textId ? byId.get(textId) : null;
    if (!ch || !blockId) return 0;
    const chBreaks = cached?.breaks?.[ch.id];
    if (!Array.isArray(chBreaks)) return 0;
    const blkRaw = String(blockId).split(':')[1] || '';
    const blkNum = parseInt(blkRaw.replace(/^b/i, ''), 10);
    if (!Number.isFinite(blkNum) || blkNum <= 0) return 0;
    const blockIdx = blkNum - 1;
    const off = Math.max(0, Number(offset) || 0);
    let localCol = 0;
    for (let i = 0; i < chBreaks.length; i++) {
      const [bi, bo] = chBreaks[i];
      if (blockIdx > bi || (blockIdx === bi && off >= bo)) localCol = i + 1;
      else break;
    }
    return ch.startPage + Math.min(ch.pages - 1, localCol);
  }

  function headingPage(hd) {
    if (!hasPages || !hd) return 1;
    const ch = hd.textId ? byId.get(hd.textId) : null;
    if (ch && hd.blockId) {
      const fromChunk = cachedChunkHeadingPage(ch.id, hd.blockId, ch.pages);
      if (fromChunk >= 1) return Math.min(total, ch.startPage + Math.min(ch.pages - 1, fromChunk - 1));
      const fromBreak = breakPageFor(ch.id, hd.blockId, 0);
      if (fromBreak >= 1) return Math.min(total, fromBreak);
    }
    if (ch) {
      const frac = Number.isFinite(hd.frac) ? clamp01(hd.frac) : 0;
      return ch.startPage + Math.min(ch.pages - 1, Math.floor(Math.min(0.9999, frac) * ch.pages));
    }
    return pageForFraction(Number.isFinite(hd.bookFrac) ? hd.bookFrac : 0);
  }

  function pageForPlace(place, fallbackProgress = 0) {
    if (!hasPages) return { page: 0, frac: clamp01(fallbackProgress), exact: false };
    if (place?.end) return { page: total, frac: 1, exact: complete };
    const ch = place?.textId ? byId.get(place.textId) : null;
    if (ch) {
      if (!place.block && !(place.at > 0)) {
        const page = Math.min(total, ch.startPage);
        return { page, frac: total > 1 ? (page - 1) / (total - 1) : 0, exact: isChapterStartExact(ch.index) };
      }
      if (place.block) {
        const fromBreak = breakPageFor(ch.id, place.block, place.at || 0);
        if (fromBreak >= 1) {
          const page = Math.min(total, fromBreak);
          return { page, frac: total > 1 ? (page - 1) / (total - 1) : 0, exact: isChapterStartExact(ch.index) };
        }
      }
      if (place.certain && Number.isInteger(place.page) && place.page >= ch.startPage && place.page < ch.startPage + ch.pages &&
        (!cached?.layout || !place.layout || place.layout === cached.layout)) {
        const page = Math.min(total, place.page);
        return { page, frac: total > 1 ? (page - 1) / (total - 1) : 0, exact: true };
      }
      let within = 0;
      if (typeof place.book === 'number' && Number.isFinite(place.book)) {
        let totalChars = 0, beforeChars = 0;
        for (const c of entries) {
          const len = Math.max(1, c.chars || 1);
          if (c.index < ch.index) beforeChars += len;
          totalChars += len;
        }
        const chShare = Math.max(1, ch.chars || 1) / Math.max(1, totalChars);
        within = clamp01((place.book - beforeChars / Math.max(1, totalChars)) / chShare);
      }
      const local = ch.pages > 1 ? Math.min(ch.pages - 1, Math.round(within * (ch.pages - 1))) : 0;
      const page = Math.min(total, ch.startPage + local);
      const frac = total > 1 ? (page - 1) / (total - 1) : clamp01(ch.f0 + (ch.f1 - ch.f0) * within);
      return { page, frac, exact: complete };
    }
    const f = clamp01(fallbackProgress);
    return { page: pageForFraction(f), frac: f, exact: complete };
  }

  return {
    key: countKey(w),
    chapters: entries,
    total,
    hasPages,
    complete,
    scanOnly,
    cachedLayout: cached?.layout || '',
    cachedBreaks: cached?.breaks || null,
    byId,
    formatPage,
    chapterStart,
    chapterPages,
    isChapterStartExact,
    isHeadingPageExact,
    breakPageFor,
    headingPage,
    pageForFraction,
    pageForPlace,
    chapterAtFraction,
    locateAnnotation,
  };
}

createBookPageModel.keyOf = (w) => {
  if (!w || typeof w !== 'object') return '';
  const key = countKey(w);
  const c = globalThis.ALEXANDRIA_PAGE_COUNTS?.find(r => r.id === w.id && r.key === key);
  return `${key}|${c ? `${c.pages.length}:${c.exact?.filter(Boolean).length || 0}` : ''}`;
};
createBookPageModel.globalKey = () => JSON.stringify([settings(''), globalThis.ALEXANDRIA_PAGE_COUNTS?.length || 0]);
