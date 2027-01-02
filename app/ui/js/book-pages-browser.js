import { A, api } from './archive.js';
import { store } from './store.js';
import {
  buildBlockPositions,
  cachedCount,
  chaptersOf,
  configureCounts,
  countKey,
  createBookPageModel,
  hasQuietSample,
  hasSettingCalibration,
  pageBoxOf,
  recordQuietSample,
} from './places/book-pages-count.js';
import { registerBookPageModel } from './found-headings.js';
import { hand } from './hand.js';
import { chosenFace, easier, family } from './typefaces.js';
import { fitScale, scale, textZoom } from './scale.js';
import { state } from './state.js';
import { fit } from '../reader/type.js';
import { shapeRawChapter } from '../reader/book.js';
import { measureChapterAsync, readyForMeasure } from '../reader/measure-chapter.js';

const POS_CACHE = new Map();
const BREAKS_CACHE = new Map();
const LOADING_CHAPTERS = new Map();
const MAX_CACHED_CHAPTERS = 160;

function trimCache(map) {
  while (map.size > MAX_CACHED_CHAPTERS) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function workOf(pageModel, chId) {
  if (pageModel?.workId) return A?.get?.(pageModel.workId) || null;
  const ch = chId ? A?.get?.(chId) : null;
  if (ch?.workId) return A.get(ch.workId) || null;
  const firstId = pageModel?.chapters?.[0]?.id;
  const first = firstId ? A?.get?.(firstId) : null;
  if (first?.workId) return A.get(first.workId) || null;
  return null;
}

function clampedType() {
  const t = store.get('type', {}), tune = hand.layout.tune || {};
  const clamped = fit({
    ...t,
    ...(tune.size != null ? { size: tune.size } : {}),
    ...(tune.leading != null ? { leading: tune.leading } : {}),
    ...(tune.measure != null ? { chars: tune.measure } : {}),
  });
  return {
    ...clamped,
    ownChars: Boolean(t?.ownChars),
    ownSize: Boolean(t?.ownSize),
    numbers: Boolean(t?.numbers),
  };
}

function layoutSignature(pageModel, workId = '') {
  const sc = scale * textZoom();
  const t = clampedType();
  const theme = typeof document !== 'undefined' ? (document.documentElement.dataset.theme || '') : '';
  const face = chosenFace(store, 'reading', workId);
  return [
    pageModel?.cachedLayout || '',
    Math.round(innerWidth),
    Math.round(innerHeight),
    Math.round(sc * 100),
    t.size,
    t.leading,
    t.chars,
    readingEdge(workId),
    t.ownChars ? 1 : 0,
    t.ownSize ? 1 : 0,
    t.numbers ? 1 : 0,
    face || '',
    theme,
  ].join('|');
}

function readerFaceCss(workId) {
  const cut = family(chosenFace(store, 'reading', workId));
  return cut ? cut + ',' : '';
}

function isPageCssLoaded() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('link[rel="stylesheet"][href*="page.css"]'));
}

function measureGeoOf(work, pageModel) {
  const box = pageBoxOf(work);
  const m = /^(sp|sg):(\d+)x(\d+):(\d+):(\d+):([^:]*)/.exec(pageModel?.cachedLayout || '');
  if (!m) return box;
  const spread = m[1] === 'sp';
  const measure = +m[2], pageH = +m[3], read = +m[4] / 10, line = +m[5] / 10, edge = m[6] || box.edge;
  if (spread === box.spread && measure === box.measure && pageH === box.pageH && Math.abs(read - box.read) < 0.1 && Math.abs(line - box.line) < 0.1 && edge === box.edge) {
    return box;
  }
  const avg = box.avgRatio * read;
  return {
    ...box,
    spread,
    measure,
    pageH,
    read,
    line,
    avg,
    edge,
    open: spread ? measure * 2 + box.fold : measure,
    letters: [box.face || '', read, avg, box.close].join(),
  };
}

/** Return cached exact breaks for one chapter at the current layout, if already measured. */
export function cachedChapterBreaks(pageModel, chId, work = null) {
  if (!chId) return null;
  if (pageModel?.cachedBreaks?.[chId]) return pageModel.cachedBreaks[chId];
  const w = work || workOf(pageModel, chId);
  const cacheKey = `${chId}|${layoutSignature(pageModel, w?.id || '')}`;
  return BREAKS_CACHE.has(cacheKey) ? BREAKS_CACHE.get(cacheKey) : null;
}

/**
 * Measure one chapter's exact page breaks using the shared Reader measurer (app/ui/reader/measure-chapter.js),
 * after ensuring Reader CSS, fonts, hyphenators, and line compositor are loaded.
 * Aborts immediately and writes nothing to cache if the caller leaves the page or the layout changes mid-job.
 */
export async function measureChapterBreaksAsync(pageModel, chId, rawChapter, work = null, { isDead = null } = {}) {
  if (!chId || !rawChapter?.blocks?.length || typeof document === 'undefined' || !document.body) return null;
  const w = work || workOf(pageModel, chId) || (rawChapter.workId ? A?.get?.(rawChapter.workId) : null);
  const workId = w?.id || rawChapter.workId || '';
  const chInfo = pageModel?.byId?.get(chId);
  if (!POS_CACHE.has(chId)) {
    const pos = buildBlockPositions(rawChapter.blocks, { chapterIndex: chInfo?.index || 0 });
    if (pos) { POS_CACHE.set(chId, pos); trimCache(POS_CACHE); }
  }
  const startSig = layoutSignature(pageModel, workId);
  const startKey = w ? countKey(w) : '';
  const cacheKey = `${chId}|${startSig}`;
  if (BREAKS_CACHE.has(cacheKey)) return BREAKS_CACHE.get(cacheKey);
  const disturbed = () => Boolean(isDead?.())
    || layoutSignature(pageModel, workId) !== startSig
    || (w && countKey(w) !== startKey);
  if (disturbed()) return null;
  const shaped = shapeRawChapter(w, chId, rawChapter, { annotations: A?.annotationsOn?.(chId) || [] });
  const langs = [shaped.lang, ...(shaped.blocks || []).map((b) => b.lang)].filter(Boolean);
  await readyForMeasure(langs, { css: true });
  if (disturbed()) return null;
  // Re-probe font metrics now that page.css and web fonts are guaranteed loaded.
  FONT_METRICS_CACHE.clear();
  const mg = measureGeoOf(w, pageModel);
  const chList = pageModel?.chapters || [];
  const idx = chInfo ? chInfo.index : chList.findIndex((c) => c.id === chId);
  const t = clampedType();
  const res = await measureChapterAsync(shaped, mg, {
    wantBreaks: true,
    edge: mg.edge || readingEdge(workId),
    numbers: t.numbers,
    readerFace: readerFaceCss(workId),
    book: w,
    isFirst: idx === 0,
    isLast: chList.length > 0 && idx === chList.length - 1,
    info: chInfo ? { title: chInfo.label } : null,
    css: true,
    isDead: disturbed,
  });
  if (!res?.exact || res.aborted || disturbed()) return null;
  const out = Array.isArray(res.breaks) ? res.breaks : [];
  BREAKS_CACHE.set(cacheKey, out);
  trimCache(BREAKS_CACHE);
  return out;
}

/** Returns cached `{ blockPositions, breaksByChapter }` for one chapter once exact breaks are available. */
export function measuredChapterMaps(pageModel, chId, blocks = null) {
  if (!chId) return null;
  const w = workOf(pageModel, chId);
  const chInfo = pageModel?.byId?.get(chId);
  const src = blocks?.length ? blocks : A?.get?.(chId)?.blocks;
  if (src?.length && !POS_CACHE.has(chId)) {
    const pos = buildBlockPositions(src, { chapterIndex: chInfo?.index || 0 });
    if (pos) { POS_CACHE.set(chId, pos); trimCache(POS_CACHE); }
  }
  const hasCached = Boolean(pageModel?.cachedBreaks?.[chId]);
  const cacheKey = `${chId}|${layoutSignature(pageModel, w?.id || '')}`;
  const breaks = !hasCached ? (BREAKS_CACHE.get(cacheKey) ?? null) : null;
  if (!hasCached && breaks == null) return null;
  const pos = POS_CACHE.get(chId) || null;
  return {
    blockPositions: pos ? new Map([[chId, pos]]) : null,
    breaksByChapter: breaks != null ? new Map([[chId, breaks]]) : null,
  };
}

/** Loads a chapter's blocks if needed and measures exact Reader breaks asynchronously. */
export function ensureChapterMeasured(pageModel, chId, work = null, { isDead = null } = {}) {
  if (!chId || !pageModel?.hasPages || pageModel.cachedBreaks?.[chId]) return Promise.resolve(false);
  const w = work || workOf(pageModel, chId);
  const key = `${chId}|${layoutSignature(pageModel, w?.id || '')}`;
  if (BREAKS_CACHE.has(key)) return Promise.resolve(false);
  const waiter = isDead || (() => false);
  const existingJob = LOADING_CHAPTERS.get(key);
  if (existingJob) {
    existingJob.waiters.add(waiter);
    return existingJob.promise;
  }
  const waiters = new Set([waiter]);
  const allDead = () => [...waiters].every((fn) => fn());
  const existing = A?.get?.(chId);
  const fetchCh = existing?.blocks?.length
    ? Promise.resolve(existing)
    : api('GET', '/api/texts/' + encodeURIComponent(chId));
  const promise = fetchCh
    .then(async (ch) => {
      if (allDead() || !ch?.blocks?.length) return false;
      const b = await measureChapterBreaksAsync(pageModel, chId, ch, w, { isDead: allDead });
      return Array.isArray(b);
    })
    .catch(() => false)
    .finally(() => { LOADING_CHAPTERS.delete(key); });
  LOADING_CHAPTERS.set(key, { waiters, promise });
  return promise;
}

registerBookPageModel(createBookPageModel, {
  measuredMaps: measuredChapterMaps,
  ensureMeasured: ensureChapterMeasured,
});

const SAMPLE_TEXT = 'the whole of that afternoon was spent by the window, and when the light went nobody got up to find the lamp but they sat on ';
const FONT_METRICS_CACHE = new Map();
if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
  document.fonts.addEventListener('loadingdone', () => { FONT_METRICS_CACHE.clear(); });
}

function readerWidth() {
  if (typeof document === 'undefined') return innerWidth;
  const html = document.documentElement;
  if (html.dataset.nav === 'left' && Boolean(store.get('nav.keep.reader', false)) && innerWidth >= 900 * textZoom()) {
    const head = document.getElementById('head');
    const rw = head ? Math.round(head.getBoundingClientRect().width) : 0;
    if (rw >= 180 && rw < innerWidth - 300) return innerWidth - rw;
  }
  return innerWidth;
}

function readingEdge(workId) {
  const t = clampedType();
  const face = chosenFace(store, 'reading', workId);
  if (easier(face)) return store.get('face.alignment.' + face, 'ragged');
  return t.edge || 'even';
}

function readingFontFamily(workId) {
  if (typeof document === 'undefined') return 'serif';
  const cs = getComputedStyle(document.documentElement);
  const cut = family(chosenFace(store, 'reading', workId));
  const base = cs.getPropertyValue('--f-text').trim() || 'serif';
  return cut ? `${cut}, ${base}` : base;
}

/** Measure average char width ratio, justified word-spacing adjustment, and computed face matching reader/flow.js geometry(). */
function measureFontMetrics(workId) {
  if (typeof document === 'undefined' || !document.body) return { avgRatio: 0.455, close: 0, face: '' };
  fitScale();
  const t = clampedType();
  const read = Math.round(t.size * scale * textZoom() * 2) / 2;
  const cut = family(chosenFace(store, 'reading', workId));
  const theme = document.documentElement.dataset.theme || '';
  const hasCss = isPageCssLoaded() ? 1 : 0;
  const cacheKey = `${theme}|${cut || ''}|${read}|${hasCss}`;
  if (FONT_METRICS_CACHE.has(cacheKey)) return FONT_METRICS_CACHE.get(cacheKey);
  const probeStyle = 'position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0';
  const pSample = document.createElement('span');
  const pGap = document.createElement('span');
  const pTight = document.createElement('span');
  pSample.style.cssText = pGap.style.cssText = pTight.style.cssText = probeStyle;
  pSample.textContent = SAMPLE_TEXT;
  pGap.textContent = 'n n';
  pTight.textContent = 'nn';
  const col = document.createElement('div');
  col.className = 'column';
  col.style.cssText = `font-family:${readingFontFamily(workId)};font-size:${read}px;font-kerning:normal;font-variant-ligatures:common-ligatures;font-variant-numeric:oldstyle-nums proportional-nums;text-rendering:optimizeLegibility;`;
  col.append(pSample, pGap, pTight);
  const box = document.createElement('div');
  box.className = 'book even';
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = `position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:layout style;--read:${read}px;`;
  if (cut) box.style.setProperty('--reader-face', cut + ',');
  box.append(col);
  document.body.append(box);
  const w = pSample.getBoundingClientRect().width;
  const gapW = pGap.getBoundingClientRect().width - pTight.getBoundingClientRect().width;
  const face = getComputedStyle(pSample).fontFamily || '';
  box.remove();
  const avgRatio = w > 50 ? w / (SAMPLE_TEXT.length * Math.max(1, read)) : 0.455;
  const close = Math.max(-0.06, Math.min(0, 0.195 - gapW / Math.max(1, read)));
  const res = { avgRatio, close, face };
  if (document.fonts?.status === 'loaded') {
    FONT_METRICS_CACHE.set(cacheKey, res);
    if (FONT_METRICS_CACHE.size > 32) FONT_METRICS_CACHE.delete(FONT_METRICS_CACHE.keys().next().value);
  }
  return res;
}

function isMacLights() {
  if (typeof document === 'undefined') return false;
  const cl = document.documentElement.classList;
  return cl.contains('desktop-mac') && !cl.contains('desktop-fullscreen');
}

configureCounts(
  id => {
    fitScale();
    const t = clampedType();
    return [readerWidth(), innerHeight, scale * textZoom(), t.size,
      t.leading, t.chars, readingEdge(id),
      chosenFace(store, 'reading', id), document.documentElement.dataset.theme, t.ownChars, t.ownSize];
  },
  row => api('PUT', '/api/book-pages', row, { keepalive: true }),
  id => {
    const fm = measureFontMetrics(id);
    return { avgRatio: fm.avgRatio, close: fm.close, face: fm.face, macLights: isMacLights(), works: () => A.works };
  },
);

// Quiet background chapter sampling for unopened books when no peer book has been counted at this setting yet.
// Uses the same shared Reader measurer and never mutates a page count currently on screen.
let quietTimer = 0, quietIdle = 0, quietRunning = false;
const QUIET_INFLIGHT = new Set();

function pickSampleIndices(chapters) {
  const ranked = chapters
    .map((c, i) => ({ i, chars: c.chars || 0 }))
    .filter(x => x.chars >= 1200)
    .sort((a, b) => a.chars - b.chars);
  if (!ranked.length) return chapters.length ? [0] : [];
  const pick = [];
  const add = x => { if (x && !pick.includes(x.i)) pick.push(x.i); };
  add(ranked[Math.floor(ranked.length * 0.5)]);
  add(ranked[Math.floor(ranked.length * 0.8)]);
  add(ranked[Math.floor(ranked.length * 0.25)]);
  return pick.slice(0, 3);
}

/** Quietly sample 2–3 chapters of an unopened book in idle time when no peer calibration exists at this setting. */
export function scheduleQuietSample(w) {
  if (!w?.id || (w.scanned && !w.machineReading) || typeof document === 'undefined') return;
  if (state.route?.surface === 'reader') return;
  const chapters = chaptersOf(w);
  if (!chapters.length) return;
  if (cachedCount(w, chapters.length)) return;
  if (hasQuietSample(w)) return;
  const key = countKey(w);
  if (QUIET_INFLIGHT.has(key) || quietRunning) return;
  const shape = Array.isArray(w.pageShape) ? w.pageShape : null;
  const hasRichShape = Boolean(shape?.some(s => Array.isArray(s) && ((s[3] || 0) > 20 || (s[7] || 0) > 0 || (s[9] || 0) > 0)));
  if (hasSettingCalibration(w) && !hasRichShape) return;

  clearTimeout(quietTimer);
  if (quietIdle && typeof globalThis.cancelIdleCallback === 'function') { globalThis.cancelIdleCallback(quietIdle); quietIdle = 0; }
  quietTimer = setTimeout(() => {
    quietTimer = 0;
    const run = async () => {
      quietIdle = 0;
      if (quietRunning || state.route?.surface === 'reader') return;
      if (countKey(w) !== key || hasQuietSample(w)) return;
      quietRunning = true;
      QUIET_INFLIGHT.add(key);
      const startSig = layoutSignature(null, w.id);
      const disturbed = () => state.route?.surface === 'reader' || countKey(w) !== key || layoutSignature(null, w.id) !== startSig;
      try {
        await readyForMeasure([w.lang || w.language], { css: true });
        if (disturbed()) return;
        FONT_METRICS_CACHE.clear();
        const mg = pageBoxOf(w);
        const t = clampedType();
        const rf = readerFaceCss(w.id);
        const indices = pickSampleIndices(chapters);
        const measured = new Map();
        for (const idx of indices) {
          if (disturbed()) break;
          const ch = chapters[idx];
          if (!ch?.id) continue;
          const loaded = A?.get?.(ch.id)?.blocks?.length
            ? A.get(ch.id)
            : await api('GET', '/api/texts/' + encodeURIComponent(ch.id)).catch(() => null);
          if (disturbed() || !loaded?.blocks?.length || loaded.blocks.length >= 600) continue;
          const shaped = shapeRawChapter(w, ch.id, loaded, { annotations: A?.annotationsOn?.(ch.id) || [] });
          const res = await measureChapterAsync(shaped, mg, {
            wantBreaks: false,
            edge: mg.edge || readingEdge(w.id),
            numbers: t.numbers,
            readerFace: rf,
            book: w,
            isFirst: idx === 0,
            isLast: idx === chapters.length - 1,
            info: { title: ch.label },
            css: true,
            isDead: disturbed,
          });
          if (!disturbed() && res?.exact && !res.aborted && Number.isInteger(res.count) && res.count >= 1) measured.set(idx, res.count);
        }
        if (measured.size && !disturbed()) recordQuietSample(w, measured);
      } finally {
        QUIET_INFLIGHT.delete(key);
        quietRunning = false;
      }
    };
    if (typeof globalThis.requestIdleCallback === 'function') quietIdle = globalThis.requestIdleCallback(() => { run(); }, { timeout: 2500 });
    else run();
  }, 1400);
}
