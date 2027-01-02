// Whole-book page numbering: exact for the active chapter, length-estimated for the rest,
// refined smoothly in idle slices (< 50ms, never while a leaf turns), cached per book + type + window,
// and monotonically anchored so the page under your eyes never jumps.
import { rangeOf } from './offsets.js';
import { hyphenatorHere } from './hyphenate.js';
import { fitOf } from '../js/script.js';

import { cachedCount, calibratedCpp as computeCalibratedCpp, charsPerPage, countKey, estimatePages, estimateWorkChapters, keepCount, lastCount } from '../js/places/book-pages-count.js';

const IDLE_DELAY = 2200;
const RESIZE_IDLE_DELAY = 350;
const SLICE_BUDGET_MS = 10;
const MAX_DOM_BLOCKS = 420;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export const formatPage = (n) => Number(n).toLocaleString('en-US');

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
export function createPageModel(chapters, { geoCpp = 1800, work = null } = {}) {
  const C = Math.max(1, chapters.length);
  const chars = chapters.map((c) => Math.max(1, Number(c.chars) || 1));
  const indexOf = new Map(chapters.map((c, i) => [c.id, i]));
  let baseCpp = Math.max(200, geoCpp);
  let exact = new Array(C).fill(null);
  let hint = new Array(C).fill(null);
  let shown = new Array(C).fill(1);
  let starts = new Array(C).fill(0);
  let total = C;
  let currentIdx = -1;
  let dirtyBefore = false;
  let backCap = null;
  let heldIdx = -1;
  let heldDirty = false;
  let workEst = null;

  function calibratedCpp() {
    return computeCalibratedCpp(chars, exact, baseCpp);
  }

  function refreshWorkEst() {
    if (!work) { workEst = null; return; }
    const est = estimateWorkChapters(work, { exact });
    workEst = est.length === C ? est : null;
  }

  function estimate(i, cpp = calibratedCpp()) {
    if (hint[i] != null) return hint[i];
    if (workEst && Number.isInteger(workEst[i]) && workEst[i] >= 1) return workEst[i];
    return estimatePages(chars[i], i, cpp);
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

  // Distribute a desired prefix sum across shown[0..end-1] without perturbing already-matching counts.
  function fitPrefix(end, wantSum) {
    if (end <= 0) return;
    const target = Math.max(end, Math.round(wantSum));
    let curSum = 0;
    for (let i = 0; i < end; i++) curSum += shown[i];
    if (curSum === target) return;
    const cpp = calibratedCpp();
    const raw = [];
    let rawSum = 0;
    for (let i = 0; i < end; i++) {
      const v = best(i, cpp);
      raw.push(v);
      rawSum += v;
    }
    if (rawSum === target) {
      for (let i = 0; i < end; i++) shown[i] = raw[i];
      return;
    }
    const next = raw.slice();
    let delta = target - rawSum;
    const unmeasured = [];
    const measured = [];
    for (let i = 0; i < end; i++) (exact[i] == null ? unmeasured : measured).push(i);
    const adjust = (indices) => {
      if (!indices.length || delta === 0) return;
      const step = delta > 0 ? 1 : -1;
      const sorted = indices.slice().sort((a, b) => next[b] - next[a]);
      let guard = Math.abs(delta) + sorted.length + 1;
      while (delta !== 0 && guard-- > 0) {
        let moved = false;
        for (const idx of sorted) {
          if (delta === 0) break;
          if (step < 0 && next[idx] <= 1) continue;
          next[idx] += step;
          delta -= step;
          moved = true;
        }
        if (!moved) break;
      }
    };
    adjust(unmeasured);
    adjust(measured);
    for (let i = 0; i < end; i++) shown[i] = next[i];
  }

  function reset({ cpp = baseCpp, cached = null, initialShown = null, keepIndex = -1 } = {}) {
    baseCpp = Number.isFinite(cpp) ? Math.max(200, cpp) : 1800;
    exact = new Array(C).fill(null);
    hint = new Array(C).fill(null);
    if (Array.isArray(cached) && cached.length === C) {
      for (let i = 0; i < C; i++) {
        const n = cached[i];
        if (Number.isInteger(n) && n >= 1) exact[i] = n;
      }
    }
    const cal = calibratedCpp();
    refreshWorkEst();
    const useInit = Array.isArray(initialShown) && initialShown.length === C;
    for (let i = 0; i < C; i++) {
      if (exact[i] != null) shown[i] = exact[i];
      else if (useInit && Number.isInteger(initialShown[i]) && initialShown[i] >= 1) shown[i] = initialShown[i];
      else shown[i] = best(i, cal);
    }
    currentIdx = keepIndex >= 0 && keepIndex < C ? keepIndex : -1;
    dirtyBefore = useInit && exact.some((v, i) => v == null || v !== shown[i]);
    backCap = null;
    heldIdx = -1;
    heldDirty = false;
    rebuildPrefix();
  }

  function applyCount(i, n, kind, isExact) {
    const prevExact = exact[i];
    if (isExact) {
      exact[i] = n;
      hint[i] = null;
      if (work && prevExact !== n && kind !== 'idle' && kind !== 'idle-hold') refreshWorkEst();
    } else if (exact[i] == null) {
      hint[i] = n;
    }

    if (kind === 'idle' || kind === 'idle-hold') {
      // Never move the active chapter's start page under the reader's eyes.
      if (currentIdx >= 0 && i < currentIdx) {
        dirtyBefore = true;
        return isExact ? prevExact !== n : false;
      }
      if (i === currentIdx) {
        if (kind === 'idle-hold') {
          if (shown[i] !== n) {
            dirtyBefore = true;
            heldIdx = i;
            heldDirty = true;
          }
          return isExact ? prevExact !== n : false;
        }
        const eff = backCap && backCap.idx === i ? Math.min(n, backCap.max) : n;
        if (shown[i] !== eff) { shown[i] = eff; rebuildPrefix(); return true; }
        return false;
      }
      // Chapters after currentIdx: record exact without mutating shown mid-sweep;
      // commitAfter() applies them once when counting finishes so totals never jitter while counting.
      return false;
    }

    if (kind === 'goto') {
      // Keep the prefix that locatePage() used so Go to page N lands on page N even while counting.
      const cal = calibratedCpp();
      currentIdx = i;
      backCap = null;
      if (heldIdx >= i) heldIdx = -1;
      shown[i] = n;
      for (let j = i + 1; j < C; j++) shown[j] = best(j, cal);
      dirtyBefore = false;
      for (let j = 0; j < i; j++) if (exact[j] == null || exact[j] !== shown[j]) { dirtyBefore = true; break; }
      if (!dirtyBefore && heldIdx < 0) heldDirty = false;
      rebuildPrefix();
      return true;
    }

    if (kind === 'open') {
      currentIdx = i;
      backCap = null;
      heldIdx = -1;
      heldDirty = false;
      if (exact.every((v) => v != null)) {
        for (let j = 0; j < C; j++) shown[j] = exact[j];
        dirtyBefore = false;
        rebuildPrefix();
        return true;
      }
      // Opening a book before all chapters are counted keeps other chapters at the shared estimate / last-seen count
      // so opening from Library or Book page never shifts the starting page or total on frame 0.
      if (isExact && shown[i] !== n) shown[i] = n;
      dirtyBefore = false;
      for (let j = 0; j < C; j++) if (exact[j] == null || exact[j] !== shown[j]) { dirtyBefore = true; break; }
      rebuildPrefix();
      return true;
    }

    if (kind === 'jump' || currentIdx < 0) {
      currentIdx = i;
      backCap = null;
      heldIdx = -1;
      heldDirty = false;
      if (exact.every((v) => v != null)) {
        for (let j = 0; j < C; j++) shown[j] = exact[j];
        dirtyBefore = false;
      } else {
        shown[i] = n;
        for (let j = 0; j < C; j++) if (exact[j] != null) shown[j] = exact[j];
        dirtyBefore = false;
        for (let j = 0; j < C; j++) if (exact[j] == null || exact[j] !== shown[j]) { dirtyBefore = true; break; }
      }
      rebuildPrefix();
      return true;
    }

    if (kind === 'step-forward' && i === currentIdx + 1) {
      // Previous chapter ended at starts[i]; next chapter opens at starts[i] + 1 (smooth +1, never jumps back).
      // Keep any held count behind currentIdx intact until a jump, mode/layout switch, or close so numbers never move backwards.
      const cal = calibratedCpp();
      currentIdx = i;
      backCap = null;
      if (heldIdx >= i) heldIdx = -1;
      shown[i] = n;
      for (let j = i + 1; j < C; j++) shown[j] = best(j, cal);
      dirtyBefore = false;
      for (let j = 0; j < i; j++) if (exact[j] == null || exact[j] !== shown[j]) { dirtyBefore = true; break; }
      if (!dirtyBefore && heldIdx < 0) heldDirty = false;
      rebuildPrefix();
      return true;
    }

    if (kind === 'step-back' && i === currentIdx - 1) {
      // Previous active chapter started at starts[currentIdx]; chapter i's last page MUST be starts[currentIdx] (-1).
      const prevStart = starts[currentIdx];
      const cal = calibratedCpp();
      if (heldIdx > i) shown[heldIdx] = best(heldIdx, cal);
      currentIdx = i;
      if (heldIdx >= i) heldIdx = -1;
      const wantStart = prevStart - n;
      if (i === 0) {
        // Chapter 0 starts at page 1. If a cold-open estimate placed chapter 1 earlier than chapter 0's real length,
        // cap shown[0] at prevStart so turning back never increases the page number (keeps ~ until reopen/jump).
        shown[0] = prevStart >= 1 ? Math.min(n, prevStart) : n;
        dirtyBefore = shown[0] !== n;
        backCap = shown[0] < n ? { idx: 0, max: shown[0] } : null;
      } else if (wantStart >= i) {
        shown[i] = n;
        backCap = null;
        fitPrefix(i, wantStart);
      } else {
        shown[i] = Math.max(1, prevStart - i);
        fitPrefix(i, i);
        dirtyBefore = true;
        backCap = shown[i] < n ? { idx: i, max: shown[i] } : null;
      }
      rebuildPrefix();
      return true;
    }

    // Active chapter re-measured in place (e.g. font/note settled): update its own count without shifting starts[i],
    // while preserving any backward-step cap or scrolled idle hold so repeated settlement callbacks never jump.
    currentIdx = i;
    if (heldIdx === i) return false;
    const eff = backCap && backCap.idx === i ? Math.min(n, backCap.max) : n;
    if (shown[i] !== eff) {
      shown[i] = eff;
      for (let j = i + 1; j < C; j++) if (exact[j] != null) shown[j] = exact[j];
      rebuildPrefix();
      return true;
    }
    return false;
  }

  // Record exact measured page count of chapter i.
  // kind: 'active' | 'step-forward' | 'step-back' | 'jump' | 'goto' | 'idle'.
  function record(idOrIdx, count, kind = 'idle') {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return false;
    return applyCount(i, Math.max(1, Math.round(count)), kind, true);
  }

  // Record a non-exact block-based estimate for a very large chapter without marking it measured/certain.
  function recordEstimate(idOrIdx, count, kind = 'idle') {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return false;
    const n = Math.max(1, Math.round(count));
    if (exact[i] != null) return applyCount(i, exact[i], kind, true);
    return applyCount(i, n, kind, false);
  }

  // Commit refined counts for chapters after currentIdx (e.g. when idle sweep finishes) without moving current page.
  function commitAfter() {
    if (work) refreshWorkEst();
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
    // Count chapters before you first (nearest first so stepping back is exact at once).
    for (let i = center - 1; i >= 0; i--) push(i);
    // Then chapters after you in reading order.
    for (let i = center + 1; i < C; i++) push(i);
    return out;
  }

  // Release any held active-chapter count (e.g. on closing or mode switch) so the measured count takes effect.
  function releaseHold() {
    if (heldIdx < 0) return false;
    const h = heldIdx;
    heldIdx = -1;
    const cal = calibratedCpp();
    const v = best(h, cal);
    if (shown[h] !== v) {
      shown[h] = v;
      dirtyBefore = false;
      const end = currentIdx >= 0 ? currentIdx : C;
      for (let j = 0; j < end; j++) if (exact[j] == null || exact[j] !== shown[j]) { dirtyBefore = true; break; }
      if (!dirtyBefore) heldDirty = false;
      rebuildPrefix();
      return true;
    }
    if (!dirtyBefore) heldDirty = false;
    return false;
  }

  // Snap shown counts to exact once all chapters are measured (called on jump, view change, open, or when reading catches up).
  function reconcileNow() {
    if (!exact.every((v) => v != null)) return false;
    let changed = false;
    for (let j = 0; j < C; j++) {
      if (shown[j] !== exact[j]) { shown[j] = exact[j]; changed = true; }
    }
    dirtyBefore = false;
    backCap = null;
    heldIdx = -1;
    heldDirty = false;
    if (changed) rebuildPrefix();
    return changed;
  }

  function trueStart(idOrIdx) {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return 1;
    let s = 0;
    for (let j = 0; j < i; j++) s += exact[j] ?? shown[j];
    return s + 1;
  }

  function trueChapterPages(idOrIdx) {
    const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
    if (i == null || i < 0 || i >= C) return 1;
    return exact[i] ?? shown[i];
  }

  function allShownMatchExact() {
    for (let i = 0; i < C; i++) if (exact[i] == null || shown[i] !== exact[i]) return false;
    return true;
  }

  reset({ cpp: baseCpp });

  return {
    reset,
    record,
    recordEstimate,
    commitAfter,
    releaseHold,
    reconcileNow,
    chapterStart,
    chapterPages,
    trueStart,
    trueChapterPages,
    locatePage,
    snapshot,
    unmeasuredIndices,
    exactOf: (idOrIdx) => {
      const i = typeof idOrIdx === 'number' ? idOrIdx : indexOf.get(idOrIdx);
      return i != null && i >= 0 && i < C ? exact[i] : null;
    },
    indexOf: (id) => indexOf.get(id) ?? -1,
    get total() { return total; },
    get trueTotal() { let s = 0; for (let i = 0; i < C; i++) s += exact[i] ?? shown[i]; return Math.max(1, s); },
    get currentIdx() { return currentIdx; },
    get heldIdx() { return heldIdx; },
    get heldDirty() { return heldDirty; },
    get dirtyBefore() { return dirtyBefore; },
    get exactCount() { let n = 0; for (let i = 0; i < C; i++) if (exact[i] != null) n++; return n; },
    get complete() { return exact.every((v) => v != null); },
    get certain() { return allShownMatchExact(); },
  };
}

/**
 * Browser controller wiring createPageModel to flow, archive cache, idle offscreen measurement,
 * and printed-page lookup (EPUB page-list / PDF pages).
 */
export function makeBookPages({ book, flow, faceId, isBusy, isPreviewing, onUpdate }) {
  const chapters = book.chapters;
  const textLength = () => chapters.reduce((s, c) => s + (c.chars || 1), 0);
  let contextKey, lastSaved;
  const model = createPageModel(chapters, { work: book.work });
  let dead = false;
  let totalChars = textLength();
  let currentKey = '';
  let lastChapterId = null;
  let lastTurned = null;
  let idleTimer = 0;
  let idleFast = false;
  let idleHandle = 0;
  let idleUsingRic = false;
  let idleChan = null;
  let removeBoxTimer = 0;
  let measuredTimer = 0;
  let measureBox = null;
  let refining = false;
  let refineGen = 0;
  let currentLongJob = null;
  let measuredSinceSave = 0;
  let estimatedInIdle = new Set();
  let seenPrintPages = Boolean(book.work.pageCount) || chapters.some((c) => c.page || c.pageLabel);
  let breaks = new Map();
  let breaksSig = new Map();
  let breaksMode = new Map();
  let displayFloor = 0;
  let displayCeil = Infinity;
  let lastShown = null;
  let pendingLayoutReconcile = false;

  function scrollerReady() {
    const sc = flow.scroller;
    if (sc && !sc.isConnected) return false;
    const g = flow.geo;
    return Boolean(g && g.W > 0 && g.H > 0);
  }

  function setMetrics() {
    return flow.geo?.setPage || flow.geo || null;
  }

  function layoutKey() {
    if (flow.scroller && !flow.scroller.isConnected) return '';
    if (!currentKey && !scrollerReady()) return '';
    const sp = setMetrics(), t = flow.type;
    if (!sp) return '';
    // Shared across Pages, Scrolled, and Full screen: one place, one set-page count at the present type.
    const mode = sp.spread ? 'sp' : 'sg';
    const hPx = Math.round(sp.pageH);
    const mPx = Math.round(sp.measure);
    const r = Math.round(sp.read * 10);
    const l = Math.round(sp.line * 10);
    const face = (faceId?.() || '').replace(/[:\s]+/g, '_');
    const theme = typeof document !== 'undefined' ? (document.documentElement.dataset.theme || '').replace(/[:\s]+/g, '_') : '';
    return `${mode}:${mPx}x${hPx}:${r}:${l}:${t.edge}:${face}:${theme}:${chapters.length}:${totalChars}`;
  }

  function writeCache(layout, { flushing = false } = {}) {
    if (!layout || layout !== currentKey || !contextKey || (!flushing && !scrollerReady())) return;
    const exact = model.snapshot();
    const pages = (model.complete && (model.certain || flushing)) ? exact.slice() : chapters.map((_, i) => model.chapterPages(i));
    const keptBreaks = breaks.size ? Object.fromEntries([...breaks.entries()].slice(-64)) : undefined;
    const stamp = JSON.stringify([pages, exact, keptBreaks || null]);
    if (stamp === lastSaved) return;
    lastSaved = stamp;
    keepCount({ id: book.work.id, key: contextKey, layout, pages, exact, ...(keptBreaks ? { breaks: keptBreaks } : {}) });
  }

  function columnBreaksOf(P) {
    const g = flow.geo;
    const blocks = P.chapter?.blocks;
    if (!g || !blocks?.length || !P.col?.isConnected) return null;
    const ownPages = Math.max(1, P.wordPages || P.pages || 1);
    if (ownPages <= 1) return [];
    const stride = g.measure + g.fold;
    const cRect = P.col.getBoundingClientRect();
    const scroll = P.col.scrollLeft;
    const rtl = getComputedStyle(P.col).direction === 'rtl';
    const colOf = (r) => {
      const from = rtl ? cRect.right - r.right - scroll : r.left - cRect.left + scroll;
      return clamp(Math.floor((from + 2) / stride) - (flow.leadOf?.(P) || 0), 0, ownPages - 1);
    };
    const out = new Array(ownPages - 1).fill(null);
    let nextPage = 1;
    for (let i = 0; i < blocks.length && nextPage < ownPages; i++) {
      const entry = P.blocks.get(blocks[i].id);
      const el = entry?.el;
      if (!el || entry.skipped) continue;
      const rects = el.getClientRects();
      if (!rects.length) continue;
      const c0 = colOf(rects[0]);
      const c1 = colOf(rects[rects.length - 1]);
      while (nextPage < ownPages && c0 >= nextPage) {
        out[nextPage - 1] = [i, 0];
        nextPage++;
      }
      const textLen = el._text ? el._text.length : 0;
      while (nextPage < ownPages && c1 >= nextPage) {
        if (textLen <= 1) {
          out[nextPage - 1] = [i, 0];
          nextPage++;
          continue;
        }
        let lo = 0, hi = textLen - 1, ans = textLen - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const r = rangeOf(el, mid, mid + 1)?.getClientRects()[0];
          if (r && colOf(r) >= nextPage) { ans = mid; hi = mid - 1; }
          else lo = mid + 1;
        }
        out[nextPage - 1] = [i, ans];
        nextPage++;
      }
    }
    while (nextPage < ownPages) {
      out[nextPage - 1] = [blocks.length, 0];
      nextPage++;
    }
    return out;
  }

  function scrolledBreaksOf(P) {
    const g = flow.geo;
    const blocks = P.chapter?.blocks;
    if (!g || !blocks?.length || !P.page?.isConnected) return null;
    const idx = model.indexOf(P.id);
    const chPages = idx >= 0 ? Math.max(1, model.chapterPages(idx)) : 1;
    if (chPages <= 1) return [];
    const endH = P.end?.isConnected ? P.end.offsetHeight + g.line * 3 : 0;
    const far = Math.max(0, P.page.offsetHeight - endH - g.H);
    if (far <= 0) return null;
    const out = new Array(chPages - 1).fill(null);
    let nextPage = 1;
    for (let i = 0; i < blocks.length && nextPage < chPages; i++) {
      const entry = P.blocks.get(blocks[i].id);
      const el = entry?.el;
      if (!el || entry.skipped) continue;
      const targetTop = Math.max(0, el.offsetTop - g.H * 0.28);
      const pg = Math.round(clamp(targetTop / far, 0, 1) * (chPages - 1));
      while (nextPage < chPages && pg >= nextPage) {
        out[nextPage - 1] = [i, 0];
        nextPage++;
      }
    }
    while (nextPage < chPages) {
      out[nextPage - 1] = [blocks.length, 0];
      nextPage++;
    }
    return out;
  }

  function capture(P = flow.active) {
    if (dead || !P?.page?.isConnected || !flow.geo || !scrollerReady() || P._chunked || P._scrollLazy || isPreviewing?.()) return;
    ensureLayout();
    if (!currentKey) return;
    const mode = flow.type.turned ? 't' : 's';
    // Never downgrade exact turned-page column breaks with scrolled estimates.
    if (mode === 's' && breaksMode.get(P.id) === 't') return;
    const sig = `${currentKey}|${mode}|${P.wordPages || P.pages || 1}|${P.col?.scrollWidth || 0}|${P.page?.offsetHeight || 0}`;
    if (breaksSig.get(P.id) === sig) return;
    const b = mode === 't' ? columnBreaksOf(P) : scrolledBreaksOf(P);
    if (!b) return;
    breaks.set(P.id, b);
    breaksSig.set(P.id, sig);
    breaksMode.set(P.id, mode);
    writeCache(currentKey);
  }

  function cancelIdle(deferCleanup = false) {
    refineGen++;
    clearTimeout(idleTimer);
    idleTimer = 0;
    idleFast = false;
    if (idleHandle) {
      if (idleUsingRic && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleHandle);
      else clearTimeout(idleHandle);
      idleHandle = 0;
    }
    if (idleChan) {
      idleChan.port1.onmessage = null;
      idleChan.port1.close();
      idleChan.port2.close();
      idleChan = null;
    }
    if (currentLongJob) {
      currentLongJob.stepper?.abort?.();
      currentLongJob = null;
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
    const sp = setMetrics(), t = flow.type;
    const activeCol = flow.active?.col;
    const activeBlk = activeCol?.querySelector('p.blk') || activeCol;
    const cs = activeBlk ? getComputedStyle(activeBlk) : null;
    const col = document.createElement('div');
    const box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    box.inert = true;
    const docLang = flow.active?.own?.lang || book.lang || 'en';
    const docDir = flow.active?.own?.dir || 'ltr';
    // Neutral offscreen container with strict containment and no .page/.book/.blk classes
    // so measuring idle chapters never invalidates theme or :has(.book) rules on the live chapter.
    box.style.cssText = 'position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;overflow:hidden;';
    box.style.width = sp.measure + 'px';
    box.style.height = sp.pageH + 'px';
    col.lang = docLang;
    col.dir = docDir;
    col.style.cssText = 'box-sizing:border-box;margin:0;padding:0;column-fill:auto;word-break:normal;overflow-wrap:break-word;text-align-last:start;widows:2;orphans:2;font-variant-ligatures:common-ligatures;font-variant-numeric:oldstyle-nums proportional-nums;text-rendering:optimizeLegibility;';
    col.style.width = sp.measure + 'px';
    col.style.height = sp.pageH + 'px';
    col.style.columnWidth = sp.measure + 'px';
    col.style.columnGap = sp.fold + 'px';
    col.style.fontFamily = cs?.fontFamily || 'serif';
    col.style.fontSize = sp.read + 'px';
    col.style.lineHeight = sp.line + 'px';
    col.style.fontWeight = cs?.fontWeight || '400';
    if (cs?.fontSizeAdjust && cs.fontSizeAdjust !== 'none') col.style.fontSizeAdjust = cs.fontSizeAdjust;
    if (cs?.fontOpticalSizing) col.style.fontOpticalSizing = cs.fontOpticalSizing;
    if (cs?.fontKerning) col.style.fontKerning = cs.fontKerning;
    if (cs?.fontVariantNumeric && cs.fontVariantNumeric !== 'normal') col.style.fontVariantNumeric = cs.fontVariantNumeric;
    if (cs?.fontFeatureSettings && cs.fontFeatureSettings !== 'normal') col.style.fontFeatureSettings = cs.fontFeatureSettings;
    if (cs?.fontVariationSettings && cs.fontVariationSettings !== 'normal') col.style.fontVariationSettings = cs.fontVariationSettings;
    col.style.letterSpacing = cs?.letterSpacing || 'normal';
    col.style.wordSpacing = t.edge === 'ragged' ? 'normal' : (typeof flow.geo?.close === 'number' ? flow.geo.close + 'em' : (cs?.wordSpacing || 'normal'));
    col.style.textAlign = t.edge === 'ragged' ? 'start' : 'justify';
    col.style.hyphens = t.edge === 'ragged' ? 'none' : 'manual';
    box.append(col);
    box._col = col;
    box._indent = (cs?.getPropertyValue('--indent') || '').trim() || '1.35em';
    document.body.append(box);
    measureBox = box;
    return box;
  }

  function buildMeasurePicture(b, sp) {
    const picH = Math.max(sp.line * 4, sp.pageH - sp.line * 3);
    const sized = b.width > 0 && b.height > 0;
    const isLeafPlate = b.kind === 'pdf-page' && Boolean(b.picture);
    const el = document.createElement('figure');
    el.style.cssText = `margin:${sp.line}px 0;padding:0;text-align:center;text-align-last:center;text-indent:0;break-inside:avoid;--pic-h:${picH}px;`;
    const inner = document.createElement('div');
    if (sized) {
      const picW = isLeafPlate ? b.width * 1.4 : b.width;
      const form = b.width / b.height;
      el.style.setProperty('--pic-w', picW + 'px');
      el.style.setProperty('--pic-form', form.toFixed(4));
      inner.style.cssText = 'display:inline-block;vertical-align:top;max-width:100%;max-height:var(--pic-h);width:min(100%, var(--pic-w), calc(var(--pic-h) * var(--pic-form)));aspect-ratio:var(--pic-form);';
      if (!isLeafPlate) el.dataset.sizedPlate = '1';
    } else {
      inner.style.cssText = `display:inline-block;vertical-align:top;width:100%;height:${Math.round(picH * 0.72)}px;`;
    }
    el.append(inner);
    if (b.caption) {
      const cap = document.createElement('figcaption');
      cap.style.cssText = `font-size:var(--t-2, ${Math.round(sp.read * 0.82)}px);line-height:var(--l-3, 1.35);font-style:italic;margin-top:var(--s-2, 8px);text-align:center;text-align-last:center;`;
      cap.textContent = String(b.caption);
      el.append(cap);
    }
    return el;
  }

  function fitMeasurePlates(col, sp) {
    const all = [...col.querySelectorAll(':scope > [data-sized-plate]')];
    if (!all.length) return;
    const L = sp.pageH / sp.line;
    const rtl = getComputedStyle(col).direction === 'rtl';
    const even = (h) => { const r = h % sp.line; return r > 0.5 ? sp.line - r : 0; };
    const picHBase = Math.max(sp.line * 4, sp.pageH - sp.line * 3);
    for (const el of all) {
      const img = el.firstElementChild;
      const high = img.getBoundingClientRect().height;
      const own = el.getBoundingClientRect().height;
      el._full = { high, more: own - high, to: null };
    }
    const draw = (el) => {
      const { high, more, to } = el._full;
      const pad = even((to ?? high) + more);
      el.style.setProperty('--pic-h', (to ?? picHBase) + 'px');
      el.style.paddingBlock = pad ? pad / 2 - 0.01 + 'px' : '';
    };
    const lines = ({ high, more, to }) => Math.round(((to ?? high) + more + even((to ?? high) + more)) / sp.line);
    const look = () => {
      const c = col.getBoundingClientRect();
      const at = (r, y) => Math.round((rtl ? c.right - r.right : r.left - c.left) / (sp.measure + sp.fold) - 0.2) * L + (y - c.top) / sp.line;
      return all.map((el) => {
        const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1);
        const r = el.getBoundingClientRect();
        return { above: up ? at(up, up.bottom) : 0, top: at(r, r.top), foot: at(r, r.bottom) };
      });
    };
    const fit = (f, room) => {
      if (lines({ ...f, to: null }) <= room) return null;
      const to = Math.floor(room) * sp.line - f.more - 0.5;
      return to >= f.high * 0.55 && to >= sp.line * 5 ? to : false;
    };
    const roomAt = (above) => L - (((above - 0.05) % L + L) % L + 0.05) - 1;
    all.forEach(draw);
    for (let round = 0; round < 5; round++) {
      const now = look();
      const i = now.findIndex((x, k) => {
        const f = all[k]._full;
        const want = fit(f, roomAt(x.above) + 0.1);
        const over = Math.floor(x.top / L + 0.01) > Math.floor((x.above - 0.05) / L);
        return want === false ? f.to != null : over || Math.abs((want ?? f.high) - (f.to ?? f.high)) > 1;
      });
      if (i < 0) return;
      let foot = null;
      for (let n = i; n < all.length; n++) {
        const f = all[n]._full;
        const above = foot == null ? now[n].above : foot + now[n].above - now[n - 1].foot;
        const to = fit(f, roomAt(above) + 0.1);
        f.to = to || null;
        foot = (to === false ? Math.ceil((above - 0.05) / L) * L : above + 1) + lines(f);
        draw(all[n]);
      }
    }
    const now = look();
    all.forEach((el, k) => {
      if (el._full.to != null && now[k].top % L < 0.1) { el._full.to = null; draw(el); }
    });
  }

  function estimateFromBlocks(idx, blocks, sp) {
    const linesPerPage = Math.max(6, Math.floor(sp.pageH / Math.max(1, sp.line)));
    const rawCpl = sp.measure / Math.max(1, sp.avg || 10);
    const cpl = Math.max(20, (rawCpl || Number(sp.shownChars) || 60) * (flow.type.edge === 'ragged' ? 0.88 : 0.96));
    const verseCpl = Math.max(20, (rawCpl || 60) - 4);
    const picH = Math.max(sp.line * 4, sp.pageH - sp.line * 3);
    let totalLines = idx === 0 ? Math.ceil(linesPerPage * 0.55) : Math.ceil(linesPerPage * 0.35);
    for (const b of blocks) {
      if (b.duplicateTitle) continue;
      if (b.page || b.pageLabel || b.pageBreaks?.length) seenPrintPages = true;
      if (b.kind === 'h') totalLines += 3;
      else if (b.kind === 'break') totalLines += 2;
      else if (b.kind === 'verse' || b.type === 'stanza' || Array.isArray(b.lines)) {
        const ls = Array.isArray(b.lines) ? b.lines : [{ text: b.text || '' }];
        let vl = 1;
        for (const l of ls) {
          const raw = typeof l === 'string' ? l : (l?.text || '');
          if (!raw.trim()) continue;
          const len = raw.length;
          vl += len > verseCpl ? Math.ceil(len / verseCpl) : 1;
        }
        totalLines += vl;
      } else if (b.picture || b.kind === 'image' || b.kind === 'fig' || b.kind === 'pdf-page') {
        if (b.width > 0 && b.height > 0) {
          const picW = b.kind === 'pdf-page' && b.picture ? b.width * 1.4 : b.width;
          const form = b.width / b.height;
          const imgH = Math.min(sp.measure, picW, picH * form) / form + (b.caption ? sp.line * 1.2 : 0);
          totalLines += imgH >= picH * 0.68 ? linesPerPage : Math.max(4, Math.ceil((imgH + sp.line * 2) / sp.line));
        } else {
          totalLines += Math.max(4, Math.round(linesPerPage * 0.72));
        }
      } else {
        totalLines += Math.max(1, Math.ceil((blockText(b).length + 3) / cpl));
      }
    }
    return Math.max(1, Math.ceil(totalLines / linesPerPage));
  }

  function createMeasureJob(idx, blocks) {
    const sp = setMetrics();
    if (!sp || !blocks) return null;
    if (blocks.length > MAX_DOM_BLOCKS) {
      return { idx, done: true, res: { count: estimateFromBlocks(idx, blocks, sp), exact: false } };
    }
    const box = ensureMeasureBox();
    const col = box._col;
    const ch = chapters[idx];
    const chLang = ch.lang || flow.active?.own?.lang || book.lang || 'en';
    const hy = flow.type.edge === 'ragged' ? null : hyphenatorHere(chLang);
    const soften = (s) => (hy ? hy.soften(s) : s);
    const indent = box._indent || '1.35em';
    const frag = document.createDocumentFragment();
    const padTop = Math.min(sp.line * 3, sp.pageH * 0.16);
    const title = ch.title || ch.label || '';
    const label = ch.label || '';
    const sameLbl = label && title && label.trim().toLowerCase() === title.trim().toLowerCase();
    const firstNonHead = blocks.findIndex((b) => !['h', 'image'].includes(b.kind || 'p'));
    const hasOwnOpeningPic = blocks.slice(0, firstNonHead < 0 ? 1 : firstNonHead).some((b) => b.kind === 'image');
    let head, snapHead = false;
    if (idx === 0 && !hasOwnOpeningPic) {
      head = document.createElement('div');
      const titleLines = title ? Math.max(1, Math.ceil(title.length / 24)) : 1;
      const rawHead = padTop + sp.line * (7.5 + titleLines) + sp.line * 2;
      const headH = Math.ceil(rawHead / Math.max(1, sp.line)) * sp.line;
      head.style.cssText = `height:${headH}px;margin:0;break-inside:avoid;`;
    } else {
      head = document.createElement('header');
      const caps = /\p{Lu}[^\p{L}]*\p{Lu}/u.test(title) && !/[\p{Ll}\p{Lo}]/u.test(title);
      const fit = fitOf(title);
      const titleFont = caps
        ? 'clamp(calc(30 * var(--u, 1px)), calc(var(--measure) * var(--fit, .1) / var(--title-face, .46) * .88), min(var(--title-most, calc(132 * var(--u, 1px))) * .7, var(--title-low, 100vh)))'
        : 'clamp(min(var(--title-least, calc(40 * var(--u, 1px))), var(--title-low, 100vh)), calc(var(--measure) * var(--fit, .1) / var(--title-face, .46)), min(var(--title-most, calc(132 * var(--u, 1px))), var(--title-low, 100vh)))';
      head.style.cssText = `--measure:${sp.measure}px;--page-h:${sp.pageH}px;--line:${sp.line}px;--title-low:${(sp.pageH * 0.19).toFixed(2)}px;--fit:${fit};padding-top:${padTop}px;margin:0 0 ${sp.line * 2}px;text-align:start;text-indent:0;break-inside:avoid;`;
      if (label && !sameLbl) {
        const lbl = document.createElement('div');
        lbl.style.cssText = `font-size:var(--t-3, ${Math.round(sp.read * 0.85)}px);line-height:var(--l-3, 1.35);margin:0 0 var(--s-2, 8px);`;
        lbl.textContent = label;
        head.append(lbl);
      }
      const h1 = document.createElement('div');
      h1.style.cssText = `font-family:var(--f-display, var(--f-text, serif));font-weight:var(--title-weight, normal);font-style:var(--title-style, normal);font-size:${titleFont};line-height:${caps ? 1.02 : 1};letter-spacing:${caps ? '0.045em' : '-0.012em'};margin:0;text-wrap:balance;`;
      h1.textContent = title || ' ';
      head.append(h1);
      snapHead = true;
    }
    frag.append(head);
    return {
      idx,
      ch,
      chLang,
      blocks,
      sp,
      col,
      hy,
      soften,
      indent,
      frag,
      head,
      snapHead,
      elsByIdx: new Array(blocks.length).fill(null),
      i: 0,
      noIndent: true,
      prevWasPara: false,
      phase: 'build',
      count: 1,
      breaksState: null,
      done: false,
      res: null,
    };
  }

  function stepMeasureJob(job, sliceStart) {
    const { blocks, sp, col, hy, soften, indent, frag, elsByIdx } = job;
    if (job.phase === 'build') {
      while (job.i < blocks.length) {
        const i = job.i++;
        const b = blocks[i];
        if (b.duplicateTitle) continue;
        if (b.page || b.pageLabel || b.pageBreaks?.length) seenPrintPages = true;
        let el = null;
        if (b.kind === 'h') {
          el = document.createElement('div');
          el.style.cssText = `margin:${Math.round(sp.line * 1.6)}px 0 ${Math.round(sp.line * 0.4)}px;font-weight:600;text-align:start;text-indent:0;break-after:avoid;`;
          el.textContent = blockText(b);
          job.noIndent = true; job.prevWasPara = false;
        } else if (b.kind === 'break') {
          el = document.createElement('div');
          el.style.cssText = `height:${sp.line * 2}px;`;
          job.noIndent = true; job.prevWasPara = false;
        } else if (b.kind === 'verse' || b.type === 'stanza' || Array.isArray(b.lines)) {
          const ls = Array.isArray(b.lines) ? b.lines : [{ text: b.text || '' }];
          el = document.createElement('div');
          const keep = ls.length <= 8 ? 'break-inside:avoid-column;' : 'break-inside:auto;';
          el.style.cssText = `margin:${job.prevWasPara ? sp.line : 0}px 0 ${sp.line}px;text-align:start;text-indent:0;${keep}`;
          for (const l of ls) {
            const lineEl = document.createElement('div');
            lineEl.style.cssText = 'padding-inline-start:2.4em;text-indent:-2.4em;';
            lineEl.textContent = typeof l === 'string' ? l : (l.text || '');
            el.append(lineEl);
          }
          job.noIndent = false; job.prevWasPara = false;
        } else if (b.picture || b.kind === 'image' || b.kind === 'fig' || b.kind === 'pdf-page') {
          el = buildMeasurePicture(b, sp);
          job.noIndent = true; job.prevWasPara = false;
        } else if (b.kind === 'table' || Array.isArray(b.rows)) {
          el = document.createElement('figure');
          el.style.cssText = `margin:${sp.line}px 0;text-indent:0;`;
          const tbl = document.createElement('table');
          tbl.style.cssText = 'width:100%;border-collapse:collapse;font-size:0.9em;line-height:1.4;';
          const addRows = (rows, tag) => {
            for (const r of rows || []) {
              const tr = document.createElement('tr');
              for (const c of r || []) {
                const cell = document.createElement(tag);
                cell.style.cssText = 'padding:0.25em 0.4em;text-align:start;vertical-align:top;';
                cell.textContent = String(c ?? '');
                tr.append(cell);
              }
              tbl.append(tr);
            }
          };
          addRows(b.headers, 'th');
          addRows(b.rows, 'td');
          el.append(tbl);
          job.noIndent = true; job.prevWasPara = false;
        } else if (b.kind === 'letter') {
          el = document.createElement('div');
          el.style.cssText = `margin:${sp.line}px 1.35em;text-indent:0;`;
          for (const ln of blockText(b).split('\n')) {
            const d = document.createElement('div');
            d.textContent = soften(ln) || '\u00a0';
            el.append(d);
          }
          job.noIndent = true; job.prevWasPara = false;
        } else if (b.kind === 'speech') {
          el = document.createElement('p');
          el.style.cssText = `margin:0 0 ${Math.round(sp.line * 0.25)}px;text-indent:-1.35em;padding-inline-start:1.35em;`;
          el.textContent = soften((b.speaker ? b.speaker + ' ' : '') + blockText(b));
          job.noIndent = false; job.prevWasPara = false;
        } else if (b.kind === 'quote') {
          el = document.createElement('p');
          el.style.cssText = `margin:${Math.round(sp.line * 0.5)}px 1.9em;font-size:0.94em;text-indent:0;`;
          el.textContent = soften(blockText(b));
          job.noIndent = false; job.prevWasPara = false;
        } else {
          el = document.createElement('p');
          el.style.cssText = job.noIndent ? 'margin:0;text-indent:0;' : `margin:0;text-indent:${indent};`;
          job.noIndent = false; job.prevWasPara = true;
          el.textContent = soften(blockText(b));
        }
        elsByIdx[i] = el;
        frag.append(el);
        if (performance.now() - sliceStart >= SLICE_BUDGET_MS) return false;
      }
      job.phase = 'layout';
      // Always give multi-column layout its own fresh slice if building already spent time in this one.
      if (performance.now() - sliceStart >= 4) return false;
    }

    if (job.phase === 'layout') {
      col.lang = job.chLang;
      col.replaceChildren(frag);
      if (job.snapHead) {
        const below = sp.line * 2;
        const r = (job.head.getBoundingClientRect().height + below) % sp.line;
        if (r) job.head.style.marginBottom = below + (r < 1 ? -r : sp.line - r) + 'px';
      }
      fitMeasurePlates(col, sp);
      const one = sp.measure + sp.fold;
      const count = Math.max(1, Math.round((col.scrollWidth + sp.fold) / one));
      job.count = count;
      if (count > 1 && !breaks.has(job.ch.id) && book.marks?.(job.ch.id, blocks)?.length) {
        const cRect = col.getBoundingClientRect();
        const rtl = getComputedStyle(col).direction === 'rtl';
        job.breaksState = {
          cRect,
          rtl,
          one,
          out: new Array(count - 1).fill(null),
          nextPage: 1,
          bi: 0,
        };
        job.phase = 'breaks';
        if (performance.now() - sliceStart >= SLICE_BUDGET_MS) return false;
      } else {
        job.done = true;
        job.res = { count, exact: true };
        return true;
      }
    }

    if (job.phase === 'breaks') {
      const st = job.breaksState;
      const count = job.count;
      const colOf = (r) => clamp(Math.floor(((st.rtl ? st.cRect.right - r.right : r.left - st.cRect.left) + 2) / st.one), 0, count - 1);
      while (st.bi < elsByIdx.length && st.nextPage < count) {
        const i = st.bi++;
        const el = elsByIdx[i];
        if (!el) continue;
        const rects = el.getClientRects();
        if (!rects.length) continue;
        const c0 = colOf(rects[0]);
        const c1 = colOf(rects[rects.length - 1]);
        while (st.nextPage < count && c0 >= st.nextPage) { st.out[st.nextPage - 1] = [i, 0]; st.nextPage++; }
        const textNode = el.firstChild;
        const rawText = blockText(blocks[i]);
        while (st.nextPage < count && c1 >= st.nextPage) {
          if (!textNode || textNode.nodeType !== 3 || textNode.length <= 1) { st.out[st.nextPage - 1] = [i, 0]; st.nextPage++; continue; }
          let lo = 0, hi = textNode.length - 1, ans = textNode.length - 1;
          const rng = document.createRange();
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            rng.setStart(textNode, mid);
            rng.setEnd(textNode, mid + 1);
            const r = rng.getClientRects()[0];
            if (r && colOf(r) >= st.nextPage) { ans = mid; hi = mid - 1; }
            else lo = mid + 1;
          }
          const rawOff = hy ? textNode.data.slice(0, ans).replaceAll('\u00AD', '').length : ans;
          st.out[st.nextPage - 1] = [i, Math.min(rawText.length, rawOff)];
          st.nextPage++;
        }
        if (performance.now() - sliceStart >= SLICE_BUDGET_MS) return false;
      }
      while (st.nextPage < count) { st.out[st.nextPage - 1] = [blocks.length, 0]; st.nextPage++; }
      breaks.set(job.ch.id, st.out);
      breaksMode.set(job.ch.id, 'i');
      job.done = true;
      job.res = { count, exact: true };
      return true;
    }

    return true;
  }

  // On facing pages, chapters counted on demand by reader/facing.js feed back here.
  function measured(textId, count) {
    if (dead || !scrollerReady() || isPreviewing?.()) return;
    ensureLayout();
    const idx = model.indexOf(textId);
    if (idx < 0 || model.exactOf(idx) === count) return;
    model.record(idx, count, idx === model.currentIdx ? 'active' : 'idle');
    // The opening chapter may have been guessed at while scrolled: what is set is what shows, before you as well.
    if (model.complete) {
      if (pendingLayoutReconcile || idx === 0) {
        pendingLayoutReconcile = false;
        displayFloor = 0;
        displayCeil = Infinity;
        model.reconcileNow();
      } else {
        model.commitAfter();
      }
      clearTimeout(measuredTimer); measuredTimer = 0;
      writeCache(currentKey);
      onUpdate?.();
      return;
    }
    clearTimeout(measuredTimer); measuredTimer = setTimeout(() => { if (!dead) { writeCache(currentKey); onUpdate?.(); } }, 300);
  }

  /** The pages of a chapter, where they have really been counted for the page as it is set now. */
  function countedPages(textId) {
    if (dead || !scrollerReady() || !currentKey || layoutKey() !== currentKey) return null;   // only asks: taking up a new layout is sync's
    const idx = model.indexOf(textId);
    return idx < 0 ? null : model.exactOf(idx) ?? null;
  }

  function hasIdleWork() {
    return model.unmeasuredIndices(model.currentIdx).some((i) => !estimatedInIdle.has(i));
  }

  function scheduleIdle(fast = false) {
    if (dead || refining || model.complete || !hasIdleWork()) return;
    if (idleTimer && idleFast && !fast) return;
    clearTimeout(idleTimer);
    idleFast = Boolean(fast);
    const delay = fast ? RESIZE_IDLE_DELAY : IDLE_DELAY;
    const wait = (ms) => {
      idleTimer = setTimeout(() => {
        idleTimer = 0;
        idleFast = false;
        if (dead || refining || model.complete || !hasIdleWork()) return;
        if (isBusy?.()) { wait(400); return; }
        if (typeof window.requestIdleCallback === 'function') {
          idleUsingRic = true;
          idleHandle = window.requestIdleCallback(() => {
            idleHandle = 0;
            if (!dead && !refining && !model.complete && hasIdleWork() && !isBusy?.()) startIdleRefine();
            else if (!dead && !refining && !model.complete && hasIdleWork()) wait(400);
          }, { timeout: fast ? 120 : 250 });
        } else {
          startIdleRefine();
        }
      }, ms);
    };
    wait(delay);
  }

  async function startIdleRefine() {
    const runKey = currentKey;
    const sc = flow.scroller;
    if (!runKey || dead || refining || model.complete || isBusy?.() || (sc && (!sc.isConnected || sc.clientWidth < 1 || sc.clientHeight < 1))) return;
    const myGen = ++refineGen;
    refining = true;
    measuredSinceSave = 0;
    try {
      await book.words();
      if (myGen !== refineGen || dead) return;
      if (flow.readyForMeasure) {
        const langs = [book.lang, ...chapters.map((c) => c.lang)];
        await flow.readyForMeasure(langs);
      }
    } catch {
      if (myGen === refineGen) refining = false;
      return;
    }
    if (myGen !== refineGen || dead || runKey !== currentKey || runKey !== layoutKey()) {
      if (myGen === refineGen) refining = false;
      return;
    }
    if (isBusy?.()) {
      refining = false;
      scheduleIdle(false);
      return;
    }
    const queue = model.unmeasuredIndices(model.currentIdx).filter((i) => !estimatedInIdle.has(i));
    if (!queue.length) { refining = false; return; }
    let longJob = null;
    let activeJob = null;

    const scheduleStep = (fn) => {
      idleUsingRic = false;
      if (typeof MessageChannel === 'function') {
        if (!idleChan) idleChan = new MessageChannel();
        idleChan.port1.onmessage = () => {
          if (idleChan) idleChan.port1.onmessage = null;
          fn({ timeRemaining: () => SLICE_BUDGET_MS });
        };
        idleChan.port2.postMessage(null);
      } else {
        idleHandle = setTimeout(() => fn({ timeRemaining: () => SLICE_BUDGET_MS }), 0);
      }
    };

    const recordIdleResult = (idx, res) => {
      if (res == null) return;
      const hold = idx === model.currentIdx && !flow.type.turned
        && (idx > 0 || (flow.progressOf?.(flow.active) || 0) > 0.01);
      const kind = hold ? 'idle-hold' : 'idle';
      if (res.exact) {
        model.record(idx, res.count, kind);
        measuredSinceSave++;
      } else {
        estimatedInIdle.add(idx);
        model.recordEstimate(idx, res.count, kind);
      }
    };

    const disturbed = () => myGen !== refineGen || dead || runKey !== currentKey || runKey !== layoutKey() || !scrollerReady();
    const runSlice = (deadline) => {
      idleHandle = 0;
      if (disturbed()) {
        if (myGen === refineGen) { longJob?.stepper?.abort?.(); currentLongJob = null; activeJob = null; longJob = null; refining = false; removeMeasureBox(); }
        return;
      }
      if (isBusy?.()) {
        // Never measure while a leaf is turning or the person is interacting.
        longJob?.stepper?.abort?.();
        currentLongJob = null;
        activeJob = null;
        longJob = null;
        refining = false;
        removeMeasureBox();
        scheduleIdle(false);
        return;
      }
      const sliceStart = performance.now();
      let didAny = false;
      while (longJob || activeJob || queue.length) {
        if (disturbed()) {
          longJob?.stepper?.abort?.();
          currentLongJob = null;
          activeJob = null;
          longJob = null;
          refining = false;
          removeMeasureBox();
          return;
        }
        if (didAny && (performance.now() - sliceStart >= SLICE_BUDGET_MS || (deadline?.timeRemaining?.() ?? 0) < 2)) break;
        if (longJob) {
          const stepRes = longJob.stepper.step(sliceStart, SLICE_BUDGET_MS);
          didAny = true;
          if (stepRes?.done) {
            if (stepRes.aborted || disturbed()) {
              longJob = null;
              currentLongJob = null;
              refining = false;
              removeMeasureBox();
              return;
            }
            if (stepRes.breaks && !breaks.has(longJob.chId)) {
              breaks.set(longJob.chId, stepRes.breaks);
              breaksMode.set(longJob.chId, 'i');
            }
            if (stepRes.exact && stepRes.count >= 1) recordIdleResult(longJob.idx, { count: stepRes.count, exact: true });
            longJob = null;
            currentLongJob = null;
          }
          if (performance.now() - sliceStart >= SLICE_BUDGET_MS) break;
          continue;
        }
        if (activeJob) {
          const finished = stepMeasureJob(activeJob, sliceStart);
          didAny = true;
          if (finished) {
            if (!disturbed()) recordIdleResult(activeJob.idx, activeJob.res);
            activeJob = null;
          }
          if (performance.now() - sliceStart >= SLICE_BUDGET_MS) break;
          continue;
        }
        const idx = queue.shift();
        const ch = chapters[idx];
        const blocks = book.blocksOf?.(ch.id);
        if (!blocks) continue;
        // Prefer exact count if flow already has this chapter mounted/measured.
        // While a chunked turned chapter is still measuring its slices in flow.js, leave its held estimate untouched.
        const mounted = flow.pageOf(ch.id);
        if (mounted?.page?.isConnected && flow.type.turned && mounted._chunked && !mounted._chunksComplete) continue;
        let res = null;
        if (mounted?.page?.isConnected && flow.type.turned && mounted.wordPages && (!mounted._chunked || mounted._chunksComplete)) {
          res = { count: mounted.wordPages, exact: true };
        } else if (flow.measureChapter && book.shapedOf) {
          const shaped = book.shapedOf(ch.id);
          if (shaped) {
            for (const b of shaped.blocks) {
              if (b.page || b.pageLabel || b.pageBreaks?.length) { seenPrintPages = true; break; }
            }
            const wantBreaks = !breaks.has(ch.id) && Boolean(shaped.marks?.length);
            if (flow.startMeasureChapter) {
              const job = flow.startMeasureChapter(shaped, { wantBreaks, isDead: disturbed });
              if (job) {
                if (job.done) {
                  if (job.aborted || disturbed()) { refining = false; removeMeasureBox(); return; }
                  if (job.breaks && !breaks.has(ch.id)) { breaks.set(ch.id, job.breaks); breaksMode.set(ch.id, 'i'); }
                  res = { count: job.count, exact: job.exact };
                } else {
                  longJob = { idx, chId: ch.id, stepper: job };
                  currentLongJob = longJob;
                  didAny = true;
                  continue;
                }
              }
            }
            if (res == null && !longJob) {
              res = flow.measureChapter(shaped, { wantBreaks, isDead: disturbed });
              if (res?.aborted || disturbed()) { refining = false; removeMeasureBox(); return; }
              if (res && res.breaks && !breaks.has(ch.id)) {
                breaks.set(ch.id, res.breaks);
                breaksMode.set(ch.id, 'i');
              }
            }
            if (res == null && !longJob && flow.startMeasureLong) {
              const job = flow.startMeasureLong(shaped, { isDead: disturbed });
              if (job) {
                if (job.done) {
                  if (job.aborted || disturbed()) { refining = false; removeMeasureBox(); return; }
                  res = { count: job.count, exact: job.exact };
                } else {
                  longJob = { idx, chId: ch.id, stepper: job };
                  currentLongJob = longJob;
                  didAny = true;
                  continue;
                }
              }
            }
          }
        }
        if (disturbed()) { refining = false; removeMeasureBox(); return; }
        if (res != null) {
          recordIdleResult(idx, res);
          didAny = true;
        } else {
          activeJob = createMeasureJob(idx, blocks);
          if (activeJob?.done) {
            if (!disturbed()) recordIdleResult(activeJob.idx, activeJob.res);
            activeJob = null;
            didAny = true;
          } else if (activeJob) {
            const finished = stepMeasureJob(activeJob, sliceStart);
            didAny = true;
            if (finished) {
              if (!disturbed()) recordIdleResult(activeJob.idx, activeJob.res);
              activeJob = null;
            }
          }
        }
        if (performance.now() - sliceStart >= SLICE_BUDGET_MS) break;
      }
      if (disturbed()) {
        longJob?.stepper?.abort?.();
        currentLongJob = null;
        activeJob = null;
        longJob = null;
        refining = false;
        removeMeasureBox();
        return;
      }
      if ((longJob || activeJob || queue.length) && measuredSinceSave >= 12) {
        writeCache(runKey);
        measuredSinceSave = 0;
      }
      if (longJob || activeJob || queue.length) {
        scheduleStep(runSlice);
      } else {
        refining = false;
        removeMeasureBox();
        if (pendingLayoutReconcile && model.complete) {
          pendingLayoutReconcile = false;
          displayFloor = 0;
          displayCeil = Infinity;
          model.reconcileNow();
        } else {
          model.commitAfter();
        }
        writeCache(runKey);
        onUpdate?.();
      }
    };

    scheduleStep(runSlice);
  }

  function ensureLayout() {
    if (isPreviewing?.()) return false;
    const sig = layoutKey();
    if (!sig || sig === currentKey) return false;
    const hadKey = Boolean(currentKey);
    cancelIdle();
    currentKey = sig;
    pendingLayoutReconcile = hadKey;
    estimatedInIdle = new Set();
    displayFloor = 0;
    displayCeil = Infinity;
    lastShown = null;
    const activeId = flow.active?.id || null;
    const activeIdx = activeId ? model.indexOf(activeId) : -1;
    contextKey = countKey(book.work);
    const row = cachedCount(book.work, chapters.length, sig);
    // On a cold open at an uncounted viewport, keep the last-seen count Library showed so frame 0 matches Library.
    // On a live layout change (type size, theme, reading face, window resize while reading), start from the new layout's estimate.
    const fallback = (row || hadKey) ? null : lastCount(book.work, chapters.length);
    breaks = new Map(Object.entries(row?.breaks || {}));
    breaksSig = new Map();
    breaksMode = new Map();
    lastSaved = row && JSON.stringify([row.pages, row.exact, row.breaks || null]);
    const cached = row?.exact;
    model.reset({ cpp: charsPerPage(book.work), cached, initialShown: fallback?.pages, keepIndex: activeIdx });
    return true;
  }

  function exactPagesOf(P) {
    if (!P) return { count: 1, exact: false };
    // What the Reader has really laid out in turned pages always wins for that chapter and is kept.
    if (flow.type.turned && P.page?.isConnected && (P.wordPages || P.pages)) {
      return { count: Math.max(1, P.wordPages || P.pages || 1), exact: !P._chunked || Boolean(P._chunksComplete) };
    }
    const idx = model.indexOf(P.id);
    const cached = idx >= 0 ? model.exactOf(idx) : null;
    if (cached != null) return { count: cached, exact: true };
    const sp = setMetrics();
    // Never create or style DOM synchronously on chapter open or mark in scrolled mode:
    // use line-aware block math immediately and refine offscreen during genuine idle time.
    if (idx >= 0 && sp && P.chapter?.blocks) {
      return { count: estimateFromBlocks(idx, P.chapter.blocks, sp), exact: false };
    }
    return { count: idx >= 0 ? model.chapterPages(idx) : 1, exact: false };
  }

  function detectPrintInPage(P) {
    if (seenPrintPages || !P?.chapter?.blocks) return;
    for (const b of P.chapter.blocks) {
      if (b.page || b.pageLabel || b.pageBreaks?.length) { seenPrintPages = true; return; }
    }
  }

  // Called when a chapter becomes active or is measured/settled.
  // reason: 'open' | 'step-forward' | 'step-back' | 'jump' | 'goto' | 'settle' | 'reflow'
  function sync(P = flow.active, reason = 'settle') {
    if (dead || !P || !flow.geo || !scrollerReady() || isPreviewing?.()) return;
    detectPrintInPage(P);
    const layoutChanged = ensureLayout();
    const idx = model.indexOf(P.id);
    if (idx < 0) return;
    const turned = Boolean(flow.type.turned);
    const modeChanged = lastTurned !== null && lastTurned !== turned;
    lastTurned = turned;
    const releaseMode = (modeChanged && (model.heldIdx >= 0 || model.heldDirty || model.dirtyBefore)) || (turned && model.heldIdx >= 0);
    const measured = exactPagesOf(P);
    let kind = 'active';
    if (reason === 'goto' && !layoutChanged) {
      kind = 'goto';
    } else if (reason === 'open' || lastChapterId == null) {
      kind = 'open';
    } else if (layoutChanged || releaseMode || reason === 'jump') {
      kind = 'jump';
    } else if (P.id !== lastChapterId) {
      const prevIdx = model.indexOf(lastChapterId);
      if (reason === 'step-forward' || idx === prevIdx + 1) kind = 'step-forward';
      else if (reason === 'step-back' || idx === prevIdx - 1) kind = 'step-back';
      else kind = 'jump';
    }
    if (kind === 'jump' || kind === 'open' || kind === 'goto') {
      displayFloor = 0;
      displayCeil = Infinity;
    }
    lastChapterId = P.id;
    const prevCached = model.exactCount;
    const prevExact = model.exactOf(idx);
    const prevTotal = model.total;
    const prevCertain = model.certain;
    const prevChunkComplete = P._chunked ? Boolean(P._chunksReportedComplete) : true;
    const nowChunkComplete = P._chunked ? Boolean(P._chunksComplete) : true;
    if (P._chunked) P._chunksReportedComplete = nowChunkComplete;
    if (measured.exact) {
      estimatedInIdle.delete(idx);
      model.record(idx, measured.count, kind);
    } else {
      model.recordEstimate(idx, measured.count, kind);
    }
    if ((kind === 'jump' || kind === 'open' || pendingLayoutReconcile) && model.complete) {
      pendingLayoutReconcile = false;
      displayFloor = 0;
      displayCeil = Infinity;
      model.reconcileNow();
    }
    if ((kind === 'step-forward' || kind === 'step-back') && model.complete && !model.certain) {
      noteMove(P, kind === 'step-forward' ? 1 : -1);
    }
    const reconciled = measured.exact && prevExact !== measured.count;
    const chunksJustCompleted = P._chunked && nowChunkComplete && !prevChunkComplete;
    if (P.chapter?.marks?.length) capture(P);
    if (model.exactCount !== prevCached || reconciled || layoutChanged || kind !== 'active') writeCache(currentKey);
    if (reconciled || layoutChanged || chunksJustCompleted || ((releaseMode || kind !== 'active') && (model.total !== prevTotal || model.certain !== prevCertain))) onUpdate?.();
    if (!model.complete) scheduleIdle(pendingLayoutReconcile);
  }

  function rawTruePage(P) {
    if (!P || !flow.geo) return 1;
    const idx = model.indexOf(P.id);
    if (idx < 0) return 1;
    const tStart = model.trueStart(idx) - 1;
    const tPages = Math.max(1, model.trueChapterPages(idx));
    const tTotal = model.trueTotal;
    if (flow.type.turned) {
      const ownPages = Math.max(1, P.wordPages || P.pages || 1);
      const sheetIdx = flow.sheetIndex ?? 0;
      if (flow.geo.spread) {
        const rawFirst = Math.min(sheetIdx * 2 + 1, ownPages);
        const rawSecond = sheetIdx * 2 + 2 <= ownPages ? sheetIdx * 2 + 2 : 0;
        const lf = mapLocal(rawFirst, ownPages, tPages);
        const ls = rawSecond ? mapLocal(rawSecond, ownPages, tPages) : 0;
        const first = tStart + lf, second = ls ? tStart + ls : 0;
        return second && second === tTotal ? tTotal : first;
      }
      return tStart + mapLocal(Math.min(sheetIdx + 1, ownPages), ownPages, tPages);
    }
    const prog = flow.progressOf ? flow.progressOf(P) : 0;
    return Math.min(tTotal, tStart + clamp(1 + Math.round(prog * (tPages - 1)), 1, tPages));
  }

  // Once every chapter is counted, move cleanly to the true count without ever going against reading direction or repeating.
  function noteMove(P = flow.active, dir = 0) {
    if (dead || !P || !flow.geo || !model.complete || (model.certain && displayFloor === 0 && displayCeil === Infinity)) return;
    if (!dir || !lastShown) return;
    const prevPage = lastShown.page;
    const tPage = rawTruePage(P);
    if (dir > 0) {
      if (tPage > prevPage) {
        displayFloor = 0;
        displayCeil = Infinity;
        model.reconcileNow();
        writeCache(currentKey);
        onUpdate?.();
      }
    } else if (dir < 0) {
      if (tPage < prevPage) {
        displayFloor = 0;
        displayCeil = Infinity;
        model.reconcileNow();
        writeCache(currentKey);
        onUpdate?.();
      }
    }
  }

  const mapLocal = (local, ownPages, shownPages) => {
    if (shownPages === ownPages || ownPages <= 1) return clamp(local, 1, shownPages);
    return clamp(1 + Math.round(((local - 1) / (ownPages - 1)) * (shownPages - 1)), 1, shownPages);
  };

  function position(P = flow.active) {
    const chunkPending = Boolean(flow.type.turned && P?._chunked && !P._chunksComplete);
    const heldWall = displayFloor > 0 || displayCeil < Infinity;
    const complete = model.complete && !chunkPending, certain = model.certain && !chunkPending && !heldWall;
    if (!P || !flow.geo) return { page: 1, total: 1, first: 1, second: 0, chapterPage: 1, chapterPages: 1, leftInChapter: 0, inEnd: false, complete, certain };
    ensureLayout();
    const idx = model.indexOf(P.id);
    if (idx < 0) return { page: 1, total: model.total, first: 1, second: 0, chapterPage: 1, chapterPages: 1, leftInChapter: 0, inEnd: false, complete, certain };
    const start = model.chapterStart(idx) - 1; // 0-based offset
    const total = model.total;
    const finishPos = (res) => {
      if (displayFloor > 0 && res.page < displayFloor) {
        res = { ...res, page: displayFloor, first: displayFloor, second: res.second ? Math.max(res.second, displayFloor + 1) : 0, certain: false };
      } else if (displayCeil < Infinity && res.page > displayCeil) {
        res = { ...res, page: displayCeil, first: displayCeil, second: res.second ? Math.min(res.second, displayCeil + 1) : 0, certain: false };
      }
      lastShown = { page: res.page, textId: P.id };
      return res;
    };
    if (flow.type.turned) {
      const ownPages = Math.max(1, P.wordPages || P.pages || 1);
      const shownPages = Math.max(1, model.chapterPages(idx));
      const wordsSheets = Math.max(1, (P.sheets || 1) - (P.tail || 0));
      const sheetIdx = flow.sheetIndex ?? 0;
      const inEnd = Boolean(P.tail > 0 && sheetIdx >= wordsSheets);
      if (inEnd) {
        return finishPos({ page: total, total, first: 0, second: 0, chapterPage: shownPages, chapterPages: shownPages, leftInChapter: 0, inEnd: true, complete, certain });
      }
      if (flow.geo.spread) {
        const lead = flow.leadOf?.(P) || 0, onLeft = sheetIdx * 2 + 1 - lead, onRight = onLeft + 1;   // a chapter may begin on a right page
        const rawFirst = onLeft >= 1 ? Math.min(onLeft, ownPages) : 1;
        const rawSecond = onLeft >= 1 && onRight <= ownPages ? onRight : 0;
        const localFirst = mapLocal(rawFirst, ownPages, shownPages);
        const localSecond = rawSecond ? mapLocal(rawSecond, ownPages, shownPages) : 0;
        const first = start + localFirst;
        // The right page may already be the next chapter’s first.
        const second = localSecond ? start + localSecond : flow.mate && flow.mate.id !== P.id && model.indexOf(flow.mate.id) > idx ? start + localFirst + 1 : 0;
        // On the final spread of the book where the right page is page N, report N of N.
        const current = second && second === total ? total : first;
        const leftInChapter = Math.max(0, shownPages - (localSecond || localFirst));
        return finishPos({ page: current, total, first, second, chapterPage: localFirst, chapterPages: shownPages, leftInChapter, inEnd: false, complete, certain });
      }
      const localFirst = mapLocal(Math.min(sheetIdx + 1, ownPages), ownPages, shownPages);
      const first = start + localFirst;
      const leftInChapter = Math.max(0, shownPages - localFirst);
      return finishPos({ page: first, total, first, second: 0, chapterPage: localFirst, chapterPages: shownPages, leftInChapter, inEnd: false, complete, certain });
    }
    // Scrolled mode: uses the same canonical set-page count at the present type.
    const chPages = Math.max(1, model.chapterPages(idx));
    const prog = flow.progressOf ? flow.progressOf(P) : 0;
    const localFirst = clamp(1 + Math.round(prog * (chPages - 1)), 1, chPages);
    const first = Math.min(total, start + localFirst);
    const leftInChapter = Math.max(0, chPages - localFirst);
    return finishPos({ page: first, total, first, second: 0, chapterPage: localFirst, chapterPages: chPages, leftInChapter, inEnd: false, complete, certain });
  }

  function folioPair(P, sheetIdx, spread, rtl) {
    if (!P) return ['', ''];
    ensureLayout();
    const idx = model.indexOf(P.id);
    const start = idx >= 0 ? model.chapterStart(idx) - 1 : 0;
    const ownPages = Math.max(1, P.wordPages || P.pages || 1);
    const shownPages = idx >= 0 ? Math.max(1, model.chapterPages(idx)) : ownPages;
    const wordsSheets = Math.max(1, (P.sheets || 1) - (P.tail || 0));
    if (P.tail > 0 && sheetIdx >= wordsSheets) return ['', ''];
    if (spread) {
      const a = sheetIdx * 2 + 1 - (flow.leadOf?.(P) || 0), c = a + 1;
      const first = a >= 1 && a <= ownPages ? formatPage(start + mapLocal(a, ownPages, shownPages)) : '';
      const second = c <= ownPages ? formatPage(start + mapLocal(c, ownPages, shownPages)) : '';
      return rtl ? [second, first] : [first, second];
    }
    const n = mapLocal(Math.min(sheetIdx + 1, ownPages), ownPages, shownPages);
    const label = formatPage(start + n);
    return rtl ? [label, ''] : ['', label];
  }

  function bedFolios(P, sheetIdx, spread, rtl, { printMode = false, chapterName = '' } = {}) {
    const empty = { leftNum: '', leftOf: '', leftCh: '', rightNum: '', rightOf: '', rightCh: '' };
    if (!P) return empty;
    const wordsSheets = Math.max(1, (P.sheets || 1) - (P.tail || 0));
    if (P.tail > 0 && sheetIdx >= wordsSheets) return empty;
    if (printMode) {
      const [fl, fr] = printFolioPair(P, sheetIdx, spread, rtl);
      const ofStr = book.work.pageCount ? ` of ${formatPage(book.work.pageCount)}` : '';
      const numeric = (s) => /^\d+$/.test(s);
      if (spread) {
        if (rtl) return { leftNum: fr, leftOf: fr && numeric(fr) ? ofStr : '', leftCh: '', rightNum: fl, rightOf: fl && !fr && numeric(fl) ? ofStr : '', rightCh: fl ? chapterName : '' };
        return { leftNum: fl, leftOf: fl && !fr && numeric(fl) ? ofStr : '', leftCh: fl ? chapterName : '', rightNum: fr, rightOf: fr && numeric(fr) ? ofStr : '', rightCh: '' };
      }
      if (rtl) return { leftNum: fl, leftOf: fl && numeric(fl) ? ofStr : '', leftCh: '', rightNum: '', rightOf: '', rightCh: chapterName };
      return { leftNum: '', leftOf: '', leftCh: chapterName, rightNum: fr, rightOf: fr && numeric(fr) ? ofStr : '', rightCh: '' };
    }
    ensureLayout();
    const idx = model.indexOf(P.id);
    const start = idx >= 0 ? model.chapterStart(idx) - 1 : 0;
    const ownPages = Math.max(1, P.wordPages || P.pages || 1);
    const shownPages = idx >= 0 ? Math.max(1, model.chapterPages(idx)) : ownPages;
    const certain = model.certain && !(flow.type.turned && P._chunked && !P._chunksComplete);
    const ofStr = ` of ${certain ? '' : '~'}${formatPage(model.total)}`;
    if (spread) {
      const a = sheetIdx * 2 + 1 - (flow.leadOf?.(P) || 0), c = a + 1;
      const p1 = a >= 1 && a <= ownPages ? formatPage(start + mapLocal(a, ownPages, shownPages)) : '';
      const p2 = c <= ownPages ? formatPage(start + mapLocal(c, ownPages, shownPages)) : '';
      if (rtl) return { leftNum: p2, leftOf: p2 ? ofStr : '', leftCh: '', rightNum: p1, rightOf: p1 && !p2 ? ofStr : '', rightCh: p1 ? chapterName : '' };
      return { leftNum: p1, leftOf: p1 && !p2 ? ofStr : '', leftCh: p1 ? chapterName : '', rightNum: p2, rightOf: p2 ? ofStr : '', rightCh: '' };
    }
    const p1 = formatPage(start + mapLocal(Math.min(sheetIdx + 1, ownPages), ownPages, shownPages));
    if (rtl) return { leftNum: p1, leftOf: ofStr, leftCh: '', rightNum: '', rightOf: '', rightCh: chapterName };
    return { leftNum: '', leftOf: '', leftCh: chapterName, rightNum: p1, rightOf: ofStr, rightCh: '' };
  }

  // Printed page helpers (EPUB page-list / PDF pages) — never mixed with digital page numbers.
  function printLabelAt(P, blockId, at = 0) {
    if (!P?.chapter?.blocks?.length) return '';
    let b = blockId ? P.blocks.get(blockId)?.b : P.chapter.blocks[0];
    if (!b && blockId && P._blockIndex?.has(blockId)) b = P.chapter.blocks[P._blockIndex.get(blockId)];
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
    const colOf = (r) => (P._chunked ? (P._chunkGlobalColStart || 0) : 0) + Math.max(0, Math.floor(((rtl ? cRect.right - r.right - scroll : r.left - cRect.left + scroll) + 2) / one));
    const colLabel = (targetCol) => {
      let label = '';
      for (const { b, el } of P.blocks.values()) {
        const r = el.getClientRects()[0];
        if (!r) continue;
        const ci = colOf(r);
        if (ci <= targetCol) {
          const l = b.pageLabel || (b.page ? String(b.page) : '');
          if (l) label = l;
          if (b.pageBreaks?.length && el._text) {
            for (const br of b.pageBreaks) {
              const off = clamp(br.offset || 0, 0, Math.max(0, el._text.length - 1));
              const brRect = rangeOf(el, off, Math.min(el._text.length, off + 1))?.getClientRects()[0];
              if (brRect && colOf(brRect) <= targetCol) {
                const bl = br.pageLabel || (br.page ? String(br.page) : '');
                if (bl) label = bl;
              }
            }
          }
        }
        if (ci > targetCol) break;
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
    return idx >= 0 ? formatPage(model.chapterStart(idx)) : '';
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
    if (chPages <= 1 || (!place.block && place.frac == null)) return formatPage(chStart);
    const P = flow.pageOf(place.textId);
    // A long chapter's pieces are counted in columns, the empty one before a chapter that begins on a right page among them: its pages are not.
    const lead = (P && flow.leadOf?.(P)) || 0;
    if (P?.page?.isConnected && flow.type.turned && P._chunked && place.block && P._headingPages?.has(place.block)) {
      const ownPages = Math.max(1, P.wordPages || P.pages || 1);
      const rawPage = clamp(P._headingPages.get(place.block) - lead, 1, ownPages);
      const mapped = mapLocal(rawPage, ownPages, chPages) - 1;
      return formatPage(chStart + clamp(mapped, 0, chPages - 1));
    }
    if (P?.page?.isConnected && place.block && P.blocks.has(place.block)) {
      const el = P.blocks.get(place.block).el;
      if (flow.type.turned && flow.geo) {
        const at = place.at ?? place.start ?? 0;
        const r = el._text ? rangeOf(el, at, Math.min(el._text.length, at + 1))?.getClientRects()[0] || el.getClientRects()[0] : el.getClientRects()[0];
        if (r) {
          const cRect = P.col.getBoundingClientRect();
          const rtl = getComputedStyle(P.col).direction === 'rtl';
          const from = rtl ? cRect.right - r.right - P.col.scrollLeft : r.left - cRect.left + P.col.scrollLeft;
          const col = Math.floor((from + 2) / (flow.geo.measure + flow.geo.fold));
          const localCol = Math.max(0, col - lead);
          if (P._chunked) {
            const ownPages = Math.max(1, P.wordPages || P.pages || 1);
            const rawPage = clamp((P._chunkGlobalColStart || 0) + col - lead + 1, 1, ownPages);   // only the first piece has the empty column in it
            const mapped = mapLocal(rawPage, ownPages, chPages) - 1;
            return formatPage(chStart + clamp(mapped, 0, chPages - 1));
          }
          const ownPages = Math.max(1, P.wordPages || P.pages || 1);
          const mapped = mapLocal(clamp(localCol + 1, 1, ownPages), ownPages, chPages) - 1;
          return formatPage(chStart + clamp(mapped, 0, chPages - 1));
        }
      } else if (flow.geo) {
        if (P._scrollLazy && P._bands?.length && place.frac != null) {
          return formatPage(chStart + Math.min(chPages - 1, Math.floor(clamp(place.frac, 0, 0.9999) * chPages)));
        }
        let targetTop = 0;
        const band = P._bands?.length ? el.closest('.blk-band') : null;
        if (band && P._blockIndex) {
          const bi = P._blockIndex.get(place.block);
          const rec = P._bands.find((x) => x.el === band);
          const span = rec ? Math.max(1, rec.end - rec.start) : 1;
          const fracIn = rec && bi != null ? clamp((bi - rec.start) / span, 0, 1) : 0;
          targetTop = Math.max(0, band.offsetTop + fracIn * band.offsetHeight - (place.was || place.at != null ? 0 : flow.geo.H * 0.28));
        } else {
          targetTop = Math.max(0, place.was || place.at != null ? el.offsetTop : el.offsetTop - flow.geo.H * 0.28);
        }
        const endH = P.end?.isConnected ? P.end.offsetHeight + flow.geo.line * 3 : 0;
        const far = Math.max(0, P.page.offsetHeight - endH - flow.geo.H);
        const pg = far > 0 ? Math.round(clamp(targetTop / far, 0, 1) * (chPages - 1)) : 0;
        return formatPage(chStart + clamp(pg, 0, chPages - 1));
      }
    }
    if (P?.page?.isConnected && flow.type.turned && P._chunked && place.block && P._chunks?.length) {
      const bi = P._blockIndex?.get(place.block);
      if (bi != null) {
        const blocks = P.chapter?.blocks || [];
        const ownPages = Math.max(1, P.wordPages || P.pages || 1);
        for (let i = 0; i < P._chunks.length; i++) {
          const c = P._chunks[i];
          const next = P._chunks[i + 1];
          const hi = next ? next.start : c.end;
          if (bi >= c.start && bi < hi) {
            const cStartPage = c.globalColStart + c.showStart;
            const cPages = Math.max(1, c.ownedPages || 1);
            const off = Math.max(0, Number(place.at ?? place.start) || 0);
            let beforeChars = 0, totalChars = 0;
            for (let k = c.start; k < hi; k++) {
              const len = blockText(blocks[k]).length;
              if (k < bi) beforeChars += len;
              else if (k === bi) beforeChars += Math.min(len, off);
              totalChars += len;
            }
            const inChunk = Math.min(cPages - 1, Math.floor(clamp(beforeChars / Math.max(1, totalChars), 0, 0.9999) * cPages));
            const rawPage = clamp(cStartPage + inChunk + 1 - lead, 1, ownPages);
            const mapped = mapLocal(rawPage, ownPages, chPages) - 1;
            return formatPage(chStart + clamp(mapped, 0, chPages - 1));
          }
        }
        const last = P._chunks.at(-1);
        const chainedEnd = last ? (last.globalColStart + (last.showEnd || last.ownedPages || 1)) : 0;
        const remPages = Math.max(1, ownPages + lead - chainedEnd);
        const fromIdx = last ? last.end : 0;
        let beforeChars = 0, totalChars = 0;
        for (let k = fromIdx; k < blocks.length; k++) {
          const len = blockText(blocks[k]).length;
          if (k < bi) beforeChars += len;
          totalChars += len;
        }
        const inRem = Math.min(remPages - 1, Math.floor(clamp(beforeChars / Math.max(1, totalChars), 0, 0.9999) * remPages));
        const rawPage = clamp(chainedEnd + inRem + 1 - lead, 1, ownPages);
        const mapped = mapLocal(rawPage, ownPages, chPages) - 1;
        return formatPage(chStart + clamp(mapped, 0, chPages - 1));
      }
    }
    const chBreaks = breaks.get(place.textId);
    if (Array.isArray(chBreaks) && place.block) {
      const blocks = book.blocksOf?.(place.textId);
      let blockIdx = blocks ? blocks.findIndex((b) => b?.id === place.block) : -1;
      if (blockIdx < 0) {
        const blkRaw = String(place.block).split(':')[1] || '';
        const blkNum = parseInt(blkRaw.replace(/^b/i, ''), 10);
        if (Number.isFinite(blkNum) && blkNum > 0) blockIdx = blkNum - 1;
      }
      if (blockIdx >= 0) {
        const off = Math.max(0, Number(place.at ?? place.start) || 0);
        let localCol = 0;
        for (let i = 0; i < chBreaks.length; i++) {
          const [bi, bo] = chBreaks[i];
          if (blockIdx > bi || (blockIdx === bi && off >= bo)) localCol = i + 1;
          else break;
        }
        return formatPage(chStart + clamp(localCol, 0, chPages - 1));
      }
    }
    const f = place.frac != null ? place.frac : book.blockFraction?.(place.textId, place.block, place.at ?? place.start ?? 0) ?? 0;
    return formatPage(chStart + Math.min(chPages - 1, Math.floor(clamp(f, 0, 0.9999) * chPages)));
  }

  function locatePage(pageNum) {
    ensureLayout();
    return model.locatePage(pageNum);
  }

  function pause(userActive = false) {
    const hadWork = Boolean(refining || idleHandle || idleTimer);
    cancelIdle(true);
    if (!dead && !model.complete && (hadWork || chapters.length > 1)) scheduleIdle(!userActive && pendingLayoutReconcile);
  }

  function reconcileOnLeave() {
    if (dead) return;
    if (flow.active && !flow.active._chunked && (flow.active.chapter?.blocks?.length || 0) <= MAX_DOM_BLOCKS) capture(flow.active);
    model.releaseHold();
    if (model.complete) {
      pendingLayoutReconcile = false;
      displayFloor = 0;
      displayCeil = Infinity;
      model.reconcileNow();
    }
    writeCache(currentKey, { flushing: true });
  }

  return {
    refreshText(P) {
      // OCR can replace a picture with words without changing the window or type.
      totalChars = textLength();
      sync(P, 'open');
    },
    sync,
    measured,
    countedPages,
    noteMove,
    capture,
    position,
    folioPair,
    bedFolios,
    printLabelAt,
    printFolioPair,
    chapterLabel,
    placeLabel,
    locatePage,
    hasPrintPages: () => seenPrintPages || Boolean(book.hasPrintPages?.()),
    get layout() { ensureLayout(); return currentKey; },
    get total() { ensureLayout(); return model.total; },
    get trueTotal() { ensureLayout(); return model.trueTotal; },
    get complete() { return model.complete; },
    get certain() { return model.certain && displayFloor === 0 && displayCeil === Infinity; },
    get exactCount() { return model.exactCount; },
    pause,
    reconcileOnLeave,
    destroy() {
      reconcileOnLeave();
      dead = true;
      cancelIdle(false);
    },
  };
}
