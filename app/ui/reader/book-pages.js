// Whole-book page numbering: exact for the active chapter, length-estimated for the rest,
// refined smoothly in idle slices (< 50ms, never while a leaf turns), cached per book + type + window,
// and monotonically anchored so the page under your eyes never jumps.
import { h } from './set.js';
import { rangeOf } from './offsets.js';

const CACHE_PREFIX = 'ax.bookpages.v1.';
const CACHE_LIMIT = 4;
const IDLE_DELAY = 1500;
const SLICE_BUDGET_MS = 12;
const MAX_DOM_BLOCKS = 220;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function blockText(b) {
  if (!b) return '';
  if (Array.isArray(b.lines)) return b.lines.map((l) => (typeof l === 'string' ? l : l.text || '')).join('\n');
  return String(b.text || '');
}

/**
 * Pure monotonic state machine for whole-book chapter page counts.
 * Exported separately so unit tests can verify 80-chapter monotonicity, caching,
 * backward borders, and N-of-N last-page invariants directly without a browser.
 */
export function createPageModel(chapters, { geoCpp = 1800 } = {}) {
  const C = Math.max(1, chapters.length);
  const chars = chapters.map((c) => Math.max(1, Number(c.chars) || 1));
  const indexOf = new Map(chapters.map((c, i) => [c.id, i]));
  let baseCpp = Math.max(200, geoCpp);
  let exact = new Array(C).fill(null);
  let shown = new Array(C).fill(1);
  let starts = new Array(C).fill(0);
  let total = C;
  let currentIdx = -1;
  let dirtyBefore = false;

  function calibratedCpp() {
    let sumChars = 0, sumBody = 0;
    for (let i = 0; i < C; i++) {
      if (exact[i] != null && exact[i] >= 2) {
        sumChars += chars[i];
        sumBody += Math.max(0.5, exact[i] - (i === 0 ? 0.55 : 0.30));
      }
    }
    if (sumBody < 2) return baseCpp;
    const obs = clamp(sumChars / sumBody, baseCpp * 0.5, baseCpp * 1.8);
    const w = Math.min(1, sumBody / 12);
    return baseCpp * (1 - w) + obs * w;
  }

  function estimate(i, cpp = calibratedCpp()) {
    const head = (i === 0 ? 0.55 : 0.35) * cpp;
    return Math.max(1, Math.ceil((chars[i] + head) / cpp));
  }

  function best(i, cpp = calibratedCpp()) {
    return exact[i] != null ? exact[i] : estimate(i, cpp);
  }

  function rebuildPrefix() {
    let sum = 0;
    for (let i = 0; i < C; i++) {
      starts[i] = sum;
      sum += shown[i];
    }
    total = Math.max(1, sum);
  }

  // Distribute a desired prefix sum across shown[0..end-1] proportionally to best(), keeping each >= 1.
  function fitPrefix(end, wantSum) {
    if (end <= 0) return;
    const target = Math.max(end, Math.round(wantSum));
    const cpp = calibratedCpp();
    const raw = [];
    let rawSum = 0;
    for (let i = 0; i < end; i++) {
      const v = best(i, cpp);
      raw.push(v);
      rawSum += v;
    }
    const slack = target - end;
    let used = 0;
    const extra = raw.map((v) => {
      const share = rawSum > 0 ? Math.floor((v / rawSum) * slack) : 0;
      used += share;
      return share;
    });
    let rem = slack - used;
    // Spread any rounding remainder across the longest chapters first so no single chapter skews.
    const order = raw.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
    for (let k = 0; rem > 0 && k < order.length; k++, rem--) extra[order[k][1]]++;
    for (let i = 0; i < end; i++) shown[i] = 1 + extra[i];
  }

  function reset({ cpp = baseCpp, cached = null, keepIndex = -1 } = {}) {
    baseCpp = Number.isFinite(cpp) ? Math.max(200, cpp) : 1800;
    exact = new Array(C).fill(null);
    if (Array.isArray(cached) && cached.length === C) {
      for (let i = 0; i < C; i++) {
        const n = cached[i];
        if (Number.isInteger(n) && n >= 1) exact[i] = n;
      }
    }
    const cal = calibratedCpp();
    for (let i = 0; i < C; i++) shown[i] = best(i, cal);
    currentIdx = keepIndex >= 0 && keepIndex < C ? keepIndex : -1;
    dirtyBefore = false;
    rebuildPrefix();
  }

  // Record exact page count of chapter i.
  // kind: 'active' (reader is here), 'step-forward' (turned from i-1), 'step-back' (turned from i+1), 'jump' (Contents/Go-to/open), 'idle' (background).
  function record(idOrIdx, count, kind = 'idle') {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return false;
    const n = Math.max(1, Math.round(count));
    const prevExact = exact[i];
    exact[i] = n;

    if (kind === 'idle') {
      // Never move the active chapter's start page under the reader's eyes.
      if (currentIdx >= 0 && i < currentIdx) {
        dirtyBefore = true;
        return prevExact !== n;
      }
      if (i === currentIdx) {
        if (shown[i] !== n) { shown[i] = n; rebuildPrefix(); return true; }
        return false;
      }
      // Chapters after currentIdx: update shown[i] (does not move current page; refines total).
      if (shown[i] !== n) {
        shown[i] = n;
        rebuildPrefix();
        return true;
      }
      return false;
    }

    if (kind === 'jump' || currentIdx < 0) {
      currentIdx = i;
      const cal = calibratedCpp();
      for (let j = 0; j < C; j++) shown[j] = best(j, cal);
      dirtyBefore = false;
      rebuildPrefix();
      return true;
    }

    if (kind === 'step-forward' && i === currentIdx + 1) {
      // Previous chapter ended at starts[i]; next chapter opens at starts[i] + 1 (smooth +1, never jumps back or by 10).
      currentIdx = i;
      shown[i] = n;
      const cal = calibratedCpp();
      for (let j = i + 1; j < C; j++) shown[j] = best(j, cal);
      rebuildPrefix();
      return true;
    }

    if (kind === 'step-back' && i === currentIdx - 1) {
      // Previous active chapter started at starts[currentIdx]; chapter i's last page MUST be starts[currentIdx] (-1).
      const prevStart = starts[currentIdx];
      currentIdx = i;
      shown[i] = n;
      if (i === 0) {
        // Chapter 0 always starts at page 1.
        const cal = calibratedCpp();
        for (let j = 1; j < C; j++) shown[j] = best(j, cal);
        dirtyBefore = false;
      } else {
        const wantStart = prevStart - n;
        if (wantStart >= i) {
          fitPrefix(i, wantStart);
        } else {
          // Chapter i grew longer than the estimated prefix; commit exact counts cleanly.
          const cal = calibratedCpp();
          for (let j = 0; j < C; j++) shown[j] = best(j, cal);
          dirtyBefore = false;
        }
      }
      rebuildPrefix();
      return true;
    }

    // Active chapter re-measured in place (e.g. font/note settled): update its own count without shifting starts[i].
    currentIdx = i;
    if (shown[i] !== n) {
      shown[i] = n;
      const cal = calibratedCpp();
      if (i === 0) {
        for (let j = 1; j < C; j++) shown[j] = best(j, cal);
      } else {
        for (let j = i + 1; j < C; j++) shown[j] = best(j, cal);
      }
      rebuildPrefix();
      return true;
    }
    return false;
  }

  // Commit refined counts for chapters after currentIdx (e.g. when idle sweep finishes) without moving current page.
  function commitAfter() {
    const cal = calibratedCpp();
    let changed = false;
    const from = Math.max(0, currentIdx + 1);
    for (let j = from; j < C; j++) {
      const v = best(j, cal);
      if (shown[j] !== v) { shown[j] = v; changed = true; }
    }
    if (changed) rebuildPrefix();
    return changed;
  }

  function chapterStart(idOrIdx) {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return 1;
    return starts[i] + 1;
  }

  function chapterPages(idOrIdx) {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return 1;
    return shown[i];
  }

  function locatePage(pageNum) {
    const n = clamp(Math.round(Number(pageNum) || 1), 1, total);
    let lo = 0, hi = C - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] < n) lo = mid;
      else hi = mid - 1;
    }
    const localPage = clamp(n - starts[lo], 1, shown[lo]);
    return {
      index: lo,
      textId: chapters[lo].id,
      page: n,
      localPage,
      localPages: shown[lo],
      frac: shown[lo] > 1 ? (localPage - 1) / (shown[lo] - 1) : 0,
    };
  }

  function snapshot() {
    return exact.slice();
  }

  function unmeasuredIndices(nearIdx = 0) {
    const out = [];
    const seen = new Set();
    const push = (i) => {
      if (i >= 0 && i < C && exact[i] == null && !seen.has(i)) { seen.add(i); out.push(i); }
    };
    const center = clamp(nearIdx >= 0 ? nearIdx : 0, 0, C - 1);
    push(center);
    push(center + 1);
    push(center - 1);
    push(0);
    push(C - 1);
    for (let d = 2; d < C; d++) {
      push(center + d);
      push(center - d);
    }
    return out;
  }

  reset({ cpp: baseCpp });

  return {
    reset,
    record,
    commitAfter,
    chapterStart,
    chapterPages,
    locatePage,
    snapshot,
    unmeasuredIndices,
    indexOf: (id) => indexOf.get(id) ?? -1,
    get total() { return total; },
    get currentIdx() { return currentIdx; },
    get dirtyBefore() { return dirtyBefore; },
    get exactCount() { let n = 0; for (let i = 0; i < C; i++) if (exact[i] != null) n++; return n; },
    get complete() { return exact.every((v) => v != null); },
  };
}

/**
 * Browser controller wiring createPageModel to flow, localStorage cache, idle offscreen measurement,
 * and printed-page lookup (EPUB page-list / PDF pages).
 */
export function makeBookPages({ book, flow, faceId, local, isBusy, onUpdate }) {
  const chapters = book.chapters;
  const totalChars = chapters.reduce((s, c) => s + (c.chars || 1), 0);
  const cacheKey = CACHE_PREFIX + book.work.id;
  const model = createPageModel(chapters);
  let dead = false;
  let currentKey = '';
  let lastChapterId = null;
  let idleTimer = 0;
  let idleHandle = 0;
  let idleUsingRic = false;
  let removeBoxTimer = 0;
  let measureBox = null;
  let refining = false;
  let measuredSinceSave = 0;
  let seenPrintPages = Boolean(book.work.pageCount) || chapters.some((c) => c.page || c.pageLabel);

  function geoCpp() {
    const g = flow.geo, t = flow.type;
    if (!g) return 1800;
    const stepH = t.turned ? g.pageH : Math.max(g.line, g.H - g.line * 3);
    const lines = Math.max(6, Math.floor(stepH / Math.max(1, g.line)));
    const charsPerLine = Number(g.shownChars) || Number(g.chars) || (g.measure / Math.max(1, g.avg || 10)) || 60;
    const cpl = Math.max(20, charsPerLine * 0.78);
    const cpp = lines * cpl;
    return Number.isFinite(cpp) ? Math.max(200, cpp) : 1800;
  }

  function layoutKey() {
    const g = flow.geo, t = flow.type;
    if (!g) return '';
    const mode = t.turned ? (g.spread ? 'sp' : 'sg') : 'sc';
    const hPx = Math.round(t.turned ? g.pageH : g.H);
    const mPx = Math.round(g.measure);
    const r = Math.round(g.read * 10);
    const l = Math.round(g.line * 10);
    const face = (faceId?.() || '').replace(/[:\s]+/g, '_');
    return `${mode}:${mPx}x${hPx}:${r}:${l}:${t.edge}:${face}:${chapters.length}:${totalChars}`;
  }

  function readCache(sig) {
    if (!local || !sig) return null;
    try {
      const raw = local.getItem(cacheKey);
      if (!raw) return null;
      const data = JSON.parse(raw);
      const arr = data?.map?.[sig];
      return Array.isArray(arr) && arr.length === chapters.length ? arr : null;
    } catch { return null; }
  }

  function writeCache(sig) {
    if (!local || !sig) return;
    try {
      let data = { order: [], map: {} };
      try {
        const raw = local.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.order) && parsed.map) data = parsed;
        }
      } catch {}
      data.map[sig] = model.snapshot();
      data.order = [sig, ...data.order.filter((k) => k !== sig)].slice(0, CACHE_LIMIT);
      for (const k of Object.keys(data.map)) if (!data.order.includes(k)) delete data.map[k];
      local.setItem(cacheKey, JSON.stringify(data));
    } catch {}
  }

  function cancelIdle(deferCleanup = false) {
    clearTimeout(idleTimer);
    idleTimer = 0;
    if (idleHandle) {
      if (idleUsingRic && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleHandle);
      else clearTimeout(idleHandle);
      idleHandle = 0;
    }
    refining = false;
    if (deferCleanup) {
      clearTimeout(removeBoxTimer);
      removeBoxTimer = setTimeout(() => { removeBoxTimer = 0; if (!refining) removeMeasureBox(); }, 600);
    } else {
      removeMeasureBox();
    }
  }

  function removeMeasureBox() {
    clearTimeout(removeBoxTimer);
    removeBoxTimer = 0;
    if (measureBox) {
      measureBox.remove();
      measureBox = null;
    }
  }

  function ensureMeasureBox() {
    clearTimeout(removeBoxTimer);
    removeBoxTimer = 0;
    if (measureBox && measureBox.isConnected) return measureBox;
    const g = flow.geo, t = flow.type;
    const col = h('article', { class: 'column' });
    const box = h('section', { class: 'page reading reader book ' + (t.turned ? 'turned' : 'scrolled') + ' ' + t.edge, 'aria-hidden': 'true', inert: '' }, h('div', { class: 'reading-body' }, col));
    box.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;';
    box.style.setProperty('--read', g.read + 'px');
    box.style.setProperty('--line', g.line + 'px');
    box.style.setProperty('--measure', g.measure + 'px');
    box.style.setProperty('--fold', g.fold + 'px');
    box.style.setProperty('--page-h', g.pageH + 'px');
    box.style.setProperty('--open-w', g.measure + 'px');
    box.style.setProperty('--margin-w', '0px');
    const face = flow.active?.page?.closest('.page-run')?.style.getPropertyValue('--reader-face') || '';
    if (face) box.style.setProperty('--reader-face', face);
    if (t.turned) {
      box.style.width = g.measure + 'px';
      box.style.height = g.pageH + 'px';
      col.style.width = g.measure + 'px';
      col.style.height = g.pageH + 'px';
    } else {
      box.style.width = g.measure + 'px';
      box.style.height = 'auto';
      col.style.width = g.measure + 'px';
      col.style.height = 'auto';
    }
    box._col = col;
    document.body.append(box);
    measureBox = box;
    return box;
  }

  function measureBlocks(idx, blocks) {
    const g = flow.geo, t = flow.type;
    if (!g || !blocks) return null;
    if (blocks.length > MAX_DOM_BLOCKS) {
      // Very large chapter: analytical fallback keeps slice well below 50ms.
      const totalLen = blocks.reduce((s, b) => s + blockText(b).length, 0);
      const cpp = geoCpp();
      return Math.max(1, Math.ceil((totalLen + (idx === 0 ? 0.48 : 0.24) * cpp) / cpp));
    }
    const box = ensureMeasureBox();
    const col = box._col;
    const ch = chapters[idx];
    const frag = document.createDocumentFragment();
    const head = h('header', { class: 'text-head' });
    if (idx === 0 && book.work.title) {
      head.append(h('h1', { class: 'book-title' }, book.work.title));
      if (book.work.author) head.append(h('p', { class: 'book-rest' }, book.work.author));
    }
    if (ch.label) head.append(h('span', { class: 'chap' }, ch.label));
    if (ch.title) head.append(h('h2', { class: 'text-title' }, ch.title));
    frag.append(head);

    let firstPara = true;
    for (const b of blocks) {
      if (b.duplicateTitle) continue;
      if (b.page || b.pageLabel || b.pageBreaks?.length) seenPrintPages = true;
      if (b.kind === 'h') {
        frag.append(h('h3', { class: 'blk blk-h' }, blockText(b)));
      } else if (b.kind === 'verse' || Array.isArray(b.lines)) {
        const st = h('div', { class: 'blk stanza' });
        for (const l of (b.lines || [])) st.append(h('span', { class: 'line' }, typeof l === 'string' ? l : l.text || ''));
        frag.append(st);
      } else if (b.picture || b.kind === 'fig' || b.kind === 'pdf-page') {
        const fig = h('figure', { class: 'blk plate' });
        fig.style.height = Math.min(g.pageH * 0.65, 320) + 'px';
        frag.append(fig);
      } else {
        const cls = firstPara ? 'blk first' : 'blk';
        firstPara = false;
        frag.append(h('p', { class: cls }, blockText(b)));
      }
    }
    col.replaceChildren(frag);
    if (t.turned) {
      const one = g.measure + g.fold;
      const n = Math.max(1, Math.round((col.scrollWidth + g.fold) / one));
      return n;
    }
    const step = Math.max(g.line, g.H - g.line * 3);
    const far = Math.max(0, col.offsetHeight - g.H) / step;
    return 1 + Math.round(far);
  }

  function scheduleIdle() {
    if (dead || refining || model.complete || chapters.length <= 1) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = 0;
      if (dead || refining || model.complete) return;
      if (isBusy?.()) { scheduleIdle(); return; }
      if (typeof window.requestIdleCallback === 'function') {
        idleUsingRic = true;
        idleHandle = window.requestIdleCallback(() => {
          idleHandle = 0;
          if (!dead && !refining && !model.complete && !isBusy?.()) startIdleRefine();
        }, { timeout: 2500 });
      } else {
        startIdleRefine();
      }
    }, IDLE_DELAY);
  }

  async function startIdleRefine() {
    const runKey = currentKey;
    if (!runKey || dead || refining || model.complete) return;
    refining = true;
    measuredSinceSave = 0;
    try {
      await book.words();
    } catch {
      refining = false;
      return;
    }
    if (dead || runKey !== currentKey) { refining = false; return; }
    const queue = model.unmeasuredIndices(model.currentIdx);
    if (!queue.length) { refining = false; return; }

    const scheduleStep = (fn) => {
      if (typeof window.requestIdleCallback === 'function') {
        idleUsingRic = true;
        idleHandle = window.requestIdleCallback(fn, { timeout: 800 });
      } else {
        idleUsingRic = false;
        idleHandle = setTimeout(() => fn({ timeRemaining: () => SLICE_BUDGET_MS }), 24);
      }
    };

    const runSlice = (deadline) => {
      idleHandle = 0;
      if (dead || runKey !== currentKey) { refining = false; removeMeasureBox(); return; }
      if (isBusy?.()) {
        // Never measure while a leaf is turning or user is interacting.
        refining = false;
        removeMeasureBox();
        scheduleIdle();
        return;
      }
      const sliceStart = performance.now();
      let didAny = false;
      while (queue.length) {
        if (didAny && (performance.now() - sliceStart >= SLICE_BUDGET_MS || (deadline?.timeRemaining?.() ?? 0) < 4)) break;
        const idx = queue.shift();
        const ch = chapters[idx];
        const blocks = book.blocksOf?.(ch.id);
        if (!blocks) continue;
        // Prefer exact count if flow already has this chapter mounted/measured.
        const mounted = flow.pageOf(ch.id);
        let n = null;
        if (mounted?.page?.isConnected && flow.type.turned && mounted.wordPages) n = mounted.wordPages;
        else n = measureBlocks(idx, blocks);
        if (n != null) {
          model.record(idx, n, 'idle');
          measuredSinceSave++;
          didAny = true;
        }
        // Always yield after measuring at least one chapter so frames stay smooth (< 50ms).
        if (performance.now() - sliceStart >= 6) break;
      }
      if (measuredSinceSave >= 12 || !queue.length) {
        writeCache(runKey);
        measuredSinceSave = 0;
      }
      if (queue.length) {
        scheduleStep(runSlice);
      } else {
        refining = false;
        removeMeasureBox();
        if (model.commitAfter()) onUpdate?.();
        else onUpdate?.();
      }
    };

    scheduleStep(runSlice);
  }

  function ensureLayout() {
    const sig = layoutKey();
    if (!sig || sig === currentKey) return false;
    cancelIdle();
    currentKey = sig;
    const activeId = flow.active?.id || null;
    const activeIdx = activeId ? model.indexOf(activeId) : -1;
    const cached = readCache(sig);
    model.reset({ cpp: geoCpp(), cached, keepIndex: activeIdx });
    return true;
  }

  function exactPagesOf(P) {
    if (!P) return 1;
    if (flow.type.turned) return Math.max(1, P.wordPages || P.pages || 1);
    const g = flow.geo;
    if (!g || !P.page?.isConnected) return 1;
    const endH = P.end?.isConnected ? P.end.offsetHeight + g.line * 3 : 0;
    const hPx = Math.max(0, P.page.offsetHeight - endH);
    const step = Math.max(g.line, g.H - g.line * 3);
    return 1 + Math.round(Math.max(0, hPx - g.H) / step);
  }

  function detectPrintInPage(P) {
    if (seenPrintPages || !P?.chapter?.blocks) return;
    for (const b of P.chapter.blocks) {
      if (b.page || b.pageLabel || b.pageBreaks?.length) { seenPrintPages = true; return; }
    }
  }

  // Called when a chapter becomes active or is measured/settled.
  // reason: 'open' | 'step-forward' | 'step-back' | 'jump' | 'settle' | 'reflow'
  function sync(P = flow.active, reason = 'settle') {
    if (dead || !P || !flow.geo) return;
    detectPrintInPage(P);
    const layoutChanged = ensureLayout();
    const idx = model.indexOf(P.id);
    if (idx < 0) return;
    const n = exactPagesOf(P);
    let kind = 'active';
    if (layoutChanged || reason === 'jump' || reason === 'open' || lastChapterId == null) {
      kind = 'jump';
    } else if (P.id !== lastChapterId) {
      const prevIdx = model.indexOf(lastChapterId);
      if (reason === 'step-forward' || idx === prevIdx + 1) kind = 'step-forward';
      else if (reason === 'step-back' || idx === prevIdx - 1) kind = 'step-back';
      else kind = 'jump';
    }
    lastChapterId = P.id;
    const prevCached = model.exactCount;
    model.record(idx, n, kind);
    if (model.exactCount !== prevCached || layoutChanged) writeCache(currentKey);
    if (!model.complete) scheduleIdle();
  }

  function position(P = flow.active) {
    if (!P || !flow.geo) return { page: 1, total: 1, first: 1, second: 0, chapterPage: 1, chapterPages: 1, leftInChapter: 0, inEnd: false };
    ensureLayout();
    const idx = model.indexOf(P.id);
    if (idx < 0) return { page: 1, total: model.total, first: 1, second: 0, chapterPage: 1, chapterPages: 1, leftInChapter: 0, inEnd: false };
    const start = model.chapterStart(idx) - 1; // 0-based offset
    const total = model.total;
    if (flow.type.turned) {
      const ownPages = Math.max(1, P.wordPages || P.pages || 1);
      const wordsSheets = Math.max(1, (P.sheets || 1) - (P.tail || 0));
      const sheetIdx = flow.sheetIndex ?? 0;
      const inEnd = Boolean(P.tail > 0 && sheetIdx >= wordsSheets);
      if (inEnd) {
        return { page: total, total, first: 0, second: 0, chapterPage: ownPages, chapterPages: ownPages, leftInChapter: 0, inEnd: true };
      }
      if (flow.geo.spread) {
        const localFirst = Math.min(sheetIdx * 2 + 1, ownPages);
        const localSecond = sheetIdx * 2 + 2 <= ownPages ? sheetIdx * 2 + 2 : 0;
        const first = start + localFirst;
        const second = localSecond ? start + localSecond : 0;
        // On the final spread of the book where the right page is page N, report N of N.
        const current = second && second === total ? total : first;
        const leftInChapter = Math.max(0, ownPages - (localSecond || localFirst));
        return { page: current, total, first, second, chapterPage: localFirst, chapterPages: ownPages, leftInChapter, inEnd: false };
      }
      const localFirst = Math.min(sheetIdx + 1, ownPages);
      const first = start + localFirst;
      const leftInChapter = Math.max(0, ownPages - localFirst);
      return { page: first, total, first, second: 0, chapterPage: localFirst, chapterPages: ownPages, leftInChapter, inEnd: false };
    }
    // Scrolled mode
    const place = flow.place();
    const chPages = Math.max(1, place?.sheets || model.chapterPages(idx));
    const localFirst = clamp(place?.sheet || 1, 1, chPages);
    const first = Math.min(total, start + localFirst);
    const leftInChapter = Math.max(0, chPages - localFirst);
    return { page: first, total, first, second: 0, chapterPage: localFirst, chapterPages: chPages, leftInChapter, inEnd: false };
  }

  function folioPair(P, sheetIdx, spread, rtl) {
    if (!P) return ['', ''];
    ensureLayout();
    const idx = model.indexOf(P.id);
    const start = idx >= 0 ? model.chapterStart(idx) - 1 : 0;
    const ownPages = Math.max(1, P.wordPages || P.pages || 1);
    const wordsSheets = Math.max(1, (P.sheets || 1) - (P.tail || 0));
    if (P.tail > 0 && sheetIdx >= wordsSheets) return ['', ''];
    if (spread) {
      const a = sheetIdx * 2 + 1, c = sheetIdx * 2 + 2;
      const first = a <= ownPages ? String(start + a) : '';
      const second = c <= ownPages ? String(start + c) : '';
      return rtl ? [second, first] : [first, second];
    }
    const n = Math.min(sheetIdx + 1, ownPages);
    const label = String(start + n);
    return rtl ? [label, ''] : ['', label];
  }

  // Printed page helpers (EPUB page-list / PDF pages) — never mixed with digital page numbers.
  function printLabelAt(P, blockId, at = 0) {
    if (!P?.chapter?.blocks?.length) return '';
    const b = blockId ? P.blocks.get(blockId)?.b : P.chapter.blocks[0];
    if (!b) return '';
    const br = (b.pageBreaks || []).findLast((x) => (x.offset || 0) <= (at || 0));
    return String(br?.pageLabel || br?.page || b.pageLabel || b.page || '');
  }

  function printFolioPair(P, sheetIdx, spread, rtl) {
    if (!P?.col?.isConnected || !flow.geo) return ['', ''];
    const g = flow.geo;
    const wordsSheets = Math.max(1, (P.sheets || 1) - (P.tail || 0));
    if (P.tail > 0 && sheetIdx >= wordsSheets) return ['', ''];
    const one = g.measure + g.fold;
    const colStart = spread ? sheetIdx * 2 : sheetIdx;
    const cRect = P.col.getBoundingClientRect();
    const scroll = P.col.scrollLeft;
    const colLabel = (targetCol) => {
      let label = '';
      for (const { b, el } of P.blocks.values()) {
        const r = el.getClientRects()[0];
        if (!r) continue;
        const from = rtl ? cRect.right - r.right - scroll : r.left - cRect.left + scroll;
        const ci = Math.max(0, Math.floor((from + 2) / one));
        if (ci <= targetCol) {
          const l = b.pageLabel || (b.page ? String(b.page) : '');
          if (l) label = l;
        }
        if (ci === targetCol) break;
      }
      return label;
    };
    if (spread) {
      const first = colLabel(colStart);
      const second = colStart + 1 < (P.wordPages || P.pages || 1) ? colLabel(colStart + 1) : '';
      return rtl ? [second, first] : [first, second];
    }
    const label = colLabel(colStart);
    return rtl ? [label, ''] : ['', label];
  }

  function chapterLabel(textId, printMode = false) {
    if (printMode) {
      const ch = book.chapter(textId);
      const l = ch?.pageLabel || (ch?.page ? String(ch.page) : '') || book.blockPrintPage?.(textId, null, 0) || '';
      return l;
    }
    ensureLayout();
    const idx = model.indexOf(textId);
    return idx >= 0 ? String(model.chapterStart(idx)) : '';
  }

  function placeLabel(place, printMode = false) {
    if (!place?.textId) return '';
    if (printMode) {
      const P = flow.pageOf(place.textId);
      if (P) return printLabelAt(P, place.block, place.at ?? place.start ?? 0);
      return book.blockPrintPage?.(place.textId, place.block, place.at ?? place.start ?? 0) || chapterLabel(place.textId, true);
    }
    ensureLayout();
    const idx = model.indexOf(place.textId);
    if (idx < 0) return '';
    const chStart = model.chapterStart(idx);
    const chPages = model.chapterPages(idx);
    if (chPages <= 1 || (!place.block && place.frac == null)) return String(chStart);
    const P = flow.pageOf(place.textId);
    if (P?.page?.isConnected && place.block && P.blocks.has(place.block)) {
      const el = P.blocks.get(place.block).el;
      if (flow.type.turned && flow.geo) {
        const at = place.at ?? place.start ?? 0;
        const r = el._text ? rangeOf(el, at, Math.min(el._text.length, at + 1))?.getClientRects()[0] || el.getClientRects()[0] : el.getClientRects()[0];
        if (r) {
          const cRect = P.col.getBoundingClientRect();
          const rtl = getComputedStyle(P.col).direction === 'rtl';
          const from = rtl ? cRect.right - r.right - P.col.scrollLeft : r.left - cRect.left + P.col.scrollLeft;
          const ci = clamp(Math.floor((from + 2) / (flow.geo.measure + flow.geo.fold)), 0, chPages - 1);
          return String(chStart + ci);
        }
      } else if (flow.geo) {
        const step = Math.max(flow.geo.line, flow.geo.H - flow.geo.line * 3);
        const targetTop = Math.max(0, el.offsetTop - flow.geo.H * 0.28);
        const endH = P.end?.isConnected ? P.end.offsetHeight + flow.geo.line * 3 : 0;
        const far = Math.max(0, P.page.offsetHeight - endH - flow.geo.H);
        const pg = far > 0 ? Math.round(clamp(targetTop / far, 0, 1) * (far / step)) : 0;
        return String(chStart + clamp(pg, 0, chPages - 1));
      }
    }
    const f = place.frac != null ? place.frac : book.blockFraction?.(place.textId, place.block, place.at ?? place.start ?? 0) ?? 0;
    return String(chStart + Math.min(chPages - 1, Math.floor(clamp(f, 0, 0.9999) * chPages)));
  }

  function locatePage(pageNum) {
    ensureLayout();
    return model.locatePage(pageNum);
  }

  function pause() {
    const hadWork = Boolean(refining || idleHandle || idleTimer);
    cancelIdle(true);
    if (!dead && !model.complete && (hadWork || chapters.length > 1)) scheduleIdle();
  }

  return {
    sync,
    position,
    folioPair,
    printLabelAt,
    printFolioPair,
    chapterLabel,
    placeLabel,
    locatePage,
    hasPrintPages: () => seenPrintPages || Boolean(book.hasPrintPages?.()),
    get total() { ensureLayout(); return model.total; },
    get complete() { return model.complete; },
    get exactCount() { return model.exactCount; },
    pause,
    destroy() { dead = true; cancelIdle(false); },
  };
}
