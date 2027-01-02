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

function layoutSignature(pageModel) {
  const sc = scale * textZoom();
  const t = store.get('type', {});
  const cs = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const fontFamily = cs ? cs.getPropertyValue('--f-text').trim() || 'serif' : 'serif';
  return [
    pageModel?.cachedLayout || '',
    Math.round(innerWidth),
    Math.round(innerHeight),
    Math.round(sc * 100),
    t.size ?? 20,
    t.leading ?? 1.56,
    t.chars ?? 66,
    t.edge || 'even',
    fontFamily,
  ].join('|');
}

/** Build a picture box matching page.css .book.turned .plate (.sized) geometry. */
function buildPictureBox(b, { read, line, pageH }) {
  const picH = Math.max(line * 4, pageH - line * 3);
  const sized = b.width > 0 && b.height > 0;
  const isLeafPlate = b.kind === 'pdf-page' && Boolean(b.picture);
  const el = document.createElement('figure');
  el.style.cssText = `margin:${line}px 0;padding:0;text-align:center;text-align-last:center;text-indent:0;break-inside:avoid;--pic-h:${picH}px;`;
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
    cap.style.cssText = `font-size:var(--t-2, ${Math.round(read * 0.82)}px);line-height:var(--l-3, 1.35);font-style:italic;margin-top:var(--s-2, 8px);text-align:center;text-align-last:center;`;
    cap.textContent = String(b.caption);
    el.append(cap);
  }
  return el;
}

/** Mirror reader/flow.js pictures() whole-line snap and shrink-to-fit pass on offscreen sized plates. */
function fitMeasurePlates(col, { line, pageH, measure, fold }) {
  const all = [...col.querySelectorAll(':scope > [data-sized-plate]')];
  if (!all.length) return;
  const L = pageH / line;
  const rtl = getComputedStyle(col).direction === 'rtl';
  const even = (h) => { const r = h % line; return r > 0.5 ? line - r : 0; };
  const picHBase = Math.max(line * 4, pageH - line * 3);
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
  const lines = ({ high, more, to }) => Math.round(((to ?? high) + more + even((to ?? high) + more)) / line);
  const look = () => {
    const c = col.getBoundingClientRect();
    const at = (r, y) => Math.round((rtl ? c.right - r.right : r.left - c.left) / (measure + fold) - 0.2) * L + (y - c.top) / line;
    return all.map((el) => {
      const up = [...(el.previousElementSibling?.getClientRects() || [])].at(-1);
      const r = el.getBoundingClientRect();
      return { above: up ? at(up, up.bottom) : 0, top: at(r, r.top), foot: at(r, r.bottom) };
    });
  };
  const fit = (f, room) => {
    if (lines({ ...f, to: null }) <= room) return null;
    const to = Math.floor(room) * line - f.more - 0.5;
    return to >= f.high * 0.55 && to >= line * 5 ? to : false;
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

/** Offscreen column measurement matching reader/book-pages.js for chapters not yet opened in the Reader. */
export function measureChapterBreaks(pageModel, chId, blocks) {
  if (!blocks?.length || blocks.length > 420 || typeof document === 'undefined') return null;
  const cacheKey = `${chId}|${layoutSignature(pageModel)}`;
  if (BREAKS_CACHE.has(cacheKey)) return BREAKS_CACHE.get(cacheKey);
  const chInfo = pageModel?.byId?.get(chId);
  const idx = chInfo ? chInfo.index : 0;
  const m = /^(sp|sg):(\d+)x(\d+):(\d+):(\d+):([^:]*)/.exec(pageModel?.cachedLayout || '');
  const sc = scale * textZoom();
  const t = store.get('type', {});
  const read = m ? +m[4] / 10 : (t.size ?? 20) * sc;
  const line = m ? +m[5] / 10 : read * (t.leading ?? 1.56);
  const edge = m ? (m[6] || 'even') : (t.edge || 'even');
  const measure = m ? +m[2] : Math.max(240, Math.round(Math.min((t.chars ?? 66) * read * 0.48, (innerWidth >= 1100 * sc ? innerWidth / 2 : innerWidth) - 96 * sc)));
  const pageH = m ? +m[3] : Math.max(240, Math.round(innerHeight - 120 * sc));
  const fold = 32;
  const cs = getComputedStyle(document.documentElement);
  const fontFamily = cs.getPropertyValue('--f-text').trim() || 'serif';
  const box = document.createElement('div');
  const col = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  box.style.cssText = 'position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;overflow:hidden;';
  box.style.width = measure + 'px';
  box.style.height = pageH + 'px';
  col.style.cssText = 'box-sizing:border-box;margin:0;padding:0;column-fill:auto;word-break:normal;overflow-wrap:break-word;';
  col.style.width = measure + 'px';
  col.style.height = pageH + 'px';
  col.style.columnWidth = measure + 'px';
  col.style.columnGap = fold + 'px';
  col.style.fontFamily = fontFamily;
  col.style.fontSize = read + 'px';
  col.style.lineHeight = line + 'px';
  col.style.textAlign = edge === 'ragged' ? 'start' : 'justify';
  col.style.hyphens = edge === 'ragged' ? 'none' : 'auto';
  const frag = document.createDocumentFragment();
  const head = document.createElement('div');
  const headLines = idx === 0 ? 7 : 5;
  const titleStr = chInfo?.label || '';
  const headH = Math.max(line * headLines, Math.round(line * (headLines + (titleStr.length > 36 ? 1 : 0))));
  head.style.cssText = `height:${headH}px;margin:0 0 ${line}px;break-inside:avoid;`;
  frag.append(head);
  const els = new Array(blocks.length).fill(null);
  let firstPara = true;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b || b.duplicateTitle) continue;
    const txt = Array.isArray(b.lines)
      ? b.lines.map(l => (typeof l === 'string' ? l : l?.text || '')).join('\n')
      : String(b.text || '');
    let el;
    if (b.kind === 'h') {
      el = document.createElement('div');
      el.style.cssText = `margin:${line}px 0 ${Math.round(line * 0.5)}px;font-weight:600;break-after:avoid;`;
      el.textContent = txt;
    } else if (b.kind === 'verse' || Array.isArray(b.lines)) {
      el = document.createElement('div');
      el.style.cssText = `margin:${Math.round(line * 0.5)}px 0;white-space:pre-wrap;`;
      el.textContent = txt;
    } else if (b.picture || b.kind === 'image' || b.kind === 'fig' || b.kind === 'pdf-page') {
      el = buildPictureBox(b, { read, line, pageH });
    } else {
      el = document.createElement('p');
      el.style.cssText = firstPara ? 'margin:0;text-indent:0;' : 'margin:0;text-indent:1.5em;';
      firstPara = false;
      el.textContent = txt;
    }
    els[i] = el;
    frag.append(el);
  }
  col.append(frag);
  box.append(col);
  document.body.append(box);
  try {
    fitMeasurePlates(col, { line, pageH, measure, fold });
    const stride = measure + fold;
    const ownPages = Math.max(1, Math.round((col.scrollWidth + fold) / stride));
    if (ownPages <= 1) {
      BREAKS_CACHE.set(cacheKey, []);
      trimCache(BREAKS_CACHE);
      return [];
    }
    const cRect = col.getBoundingClientRect();
    const colOf = r => Math.max(0, Math.min(ownPages - 1, Math.floor((r.left - cRect.left + 2) / stride)));
    const out = new Array(ownPages - 1).fill(null);
    let nextPage = 1;
    const range = document.createRange();
    for (let i = 0; i < els.length && nextPage < ownPages; i++) {
      const el = els[i];
      if (!el) continue;
      const rects = el.getClientRects();
      if (!rects.length) continue;
      const c0 = colOf(rects[0]);
      const c1 = colOf(rects[rects.length - 1]);
      while (nextPage < ownPages && c0 >= nextPage) { out[nextPage - 1] = [i, 0]; nextPage++; }
      const tn = el.firstChild;
      const textLen = tn && tn.nodeType === 3 ? tn.length : 0;
      while (nextPage < ownPages && c1 >= nextPage) {
        if (textLen <= 1) { out[nextPage - 1] = [i, 0]; nextPage++; continue; }
        let lo = 0, hi = textLen - 1, ans = textLen - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          range.setStart(tn, mid);
          range.setEnd(tn, mid + 1);
          const r = range.getClientRects()[0];
          if (r && colOf(r) >= nextPage) { ans = mid; hi = mid - 1; }
          else lo = mid + 1;
        }
        out[nextPage - 1] = [i, ans];
        nextPage++;
      }
    }
    while (nextPage < ownPages) { out[nextPage - 1] = [blocks.length, 0]; nextPage++; }
    BREAKS_CACHE.set(cacheKey, out);
    trimCache(BREAKS_CACHE);
    return out;
  } finally {
    box.remove();
  }
}

function recordChapterMeasurement(pageModel, chId, blocks) {
  if (!chId || !Array.isArray(blocks) || !blocks.length) return false;
  const chInfo = pageModel?.byId?.get(chId);
  if (!POS_CACHE.has(chId)) {
    const pos = buildBlockPositions(blocks, { chapterIndex: chInfo?.index || 0 });
    if (pos) { POS_CACHE.set(chId, pos); trimCache(POS_CACHE); }
  }
  if (!pageModel?.cachedBreaks?.[chId]) {
    measureChapterBreaks(pageModel, chId, blocks);
  }
  return POS_CACHE.has(chId);
}

/** Returns cached `{ blockPositions, breaksByChapter }` for one chapter if already measured (or if `blocks` are loaded). */
export function measuredChapterMaps(pageModel, chId, blocks = null) {
  if (!chId) return null;
  const src = blocks?.length ? blocks : A?.get?.(chId)?.blocks;
  if (src?.length && (!POS_CACHE.has(chId) || (!pageModel?.cachedBreaks?.[chId] && !BREAKS_CACHE.has(`${chId}|${layoutSignature(pageModel)}`)))) {
    recordChapterMeasurement(pageModel, chId, src);
  }
  const pos = POS_CACHE.get(chId) || null;
  const breaks = !pageModel?.cachedBreaks?.[chId] ? (BREAKS_CACHE.get(`${chId}|${layoutSignature(pageModel)}`) ?? null) : null;
  if (!pos && breaks == null) return null;
  return {
    blockPositions: pos ? new Map([[chId, pos]]) : null,
    breaksByChapter: breaks != null ? new Map([[chId, breaks]]) : null,
  };
}

/** Loads a chapter's blocks once if needed and measures its block positions and offscreen breaks for cold page parity. */
export function ensureChapterMeasured(pageModel, chId) {
  if (!chId || !pageModel?.hasPages || pageModel.cachedBreaks?.[chId]) return Promise.resolve(false);
  if (measuredChapterMaps(pageModel, chId)) return Promise.resolve(false);
  const key = `${chId}|${layoutSignature(pageModel)}`;
  if (LOADING_CHAPTERS.has(key)) return LOADING_CHAPTERS.get(key);
  const job = api('GET', '/api/texts/' + encodeURIComponent(chId))
    .then(ch => (ch?.blocks?.length ? recordChapterMeasurement(pageModel, chId, ch.blocks) : false))
    .catch(() => false)
    .finally(() => { LOADING_CHAPTERS.delete(key); });
  LOADING_CHAPTERS.set(key, job);
  return job;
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
  const t = store.get('type', {});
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

/** Measure average char width ratio and justified word-spacing adjustment matching reader/flow.js geometry(). */
function measureFontMetrics(workId) {
  if (typeof document === 'undefined' || !document.body) return { avgRatio: 0.455, close: 0 };
  fitScale();
  const t = store.get('type', {}), tune = hand.layout.tune || {};
  const size = tune.size ?? t.size ?? 20;
  const read = Math.round(size * scale * textZoom() * 2) / 2;
  const cut = family(chosenFace(store, 'reading', workId));
  const theme = document.documentElement.dataset.theme || '';
  const cacheKey = `${theme}|${cut || ''}|${read}`;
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
  box.remove();
  const avgRatio = w > 50 ? w / (SAMPLE_TEXT.length * Math.max(1, read)) : 0.455;
  const close = Math.max(-0.06, Math.min(0, 0.195 - gapW / Math.max(1, read)));
  const res = { avgRatio, close };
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
    const t = store.get('type', {}), tune = hand.layout.tune || {};
    return [readerWidth(), innerHeight, scale * textZoom(), tune.size ?? t.size ?? 20,
      tune.leading ?? t.leading ?? 1.56, tune.measure ?? t.chars ?? 66, readingEdge(id),
      chosenFace(store, 'reading', id), document.documentElement.dataset.theme, !!t.ownChars, !!t.ownSize];
  },
  row => api('PUT', '/api/book-pages', row, { keepalive: true }),
  id => {
    const fm = measureFontMetrics(id);
    return { avgRatio: fm.avgRatio, close: fm.close, macLights: isMacLights(), works: () => A.works };
  },
);

// Quiet background chapter sampling for unopened books when no peer book has been counted at this setting yet.
// Never mutates or redraws a page count currently on screen; results apply silently on the next open or selection.
let quietTimer = 0, quietIdle = 0, quietRunning = false;
const QUIET_INFLIGHT = new Set();

function measureSampleChapter(box, fontFamily, chInfo, idx, blocks) {
  if (!blocks?.length || blocks.length > 420 || typeof document === 'undefined' || !document.body) return null;
  const { read, line, measure, fold, pageH, edge } = box;
  const boxEl = document.createElement('div');
  const col = document.createElement('div');
  boxEl.setAttribute('aria-hidden', 'true');
  boxEl.inert = true;
  boxEl.style.cssText = 'position:fixed;left:-100000px;top:-100000px;visibility:hidden;pointer-events:none;contain:strict;z-index:-1;overflow:hidden;';
  boxEl.style.width = measure + 'px';
  boxEl.style.height = pageH + 'px';
  col.style.cssText = 'box-sizing:border-box;margin:0;padding:0;column-fill:auto;word-break:normal;overflow-wrap:break-word;text-align-last:start;widows:2;orphans:2;font-variant-ligatures:common-ligatures;font-variant-numeric:oldstyle-nums proportional-nums;text-rendering:optimizeLegibility;';
  col.style.width = measure + 'px';
  col.style.height = pageH + 'px';
  col.style.columnWidth = measure + 'px';
  col.style.columnGap = fold + 'px';
  col.style.fontFamily = fontFamily;
  col.style.fontSize = read + 'px';
  col.style.lineHeight = line + 'px';
  col.style.textAlign = edge === 'ragged' ? 'start' : 'justify';
  col.style.hyphens = edge === 'ragged' ? 'none' : 'manual';
  const frag = document.createDocumentFragment();
  const padTop = Math.min(line * 3, pageH * 0.16);
  const titleLines = chInfo?.label ? Math.max(1, Math.ceil(chInfo.label.length / 24)) : 1;
  const headH = Math.ceil((padTop + line * (idx === 0 ? 7.5 + titleLines : 2.5 + titleLines) + line * 2) / Math.max(1, line)) * line;
  const head = document.createElement('div');
  head.style.cssText = `height:${headH}px;margin:0;break-inside:avoid;`;
  frag.append(head);
  let noIndent = true, prevWasPara = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b || b.duplicateTitle) continue;
    let el;
    if (b.kind === 'h') {
      el = document.createElement('div');
      el.style.cssText = `margin:${Math.round(line * 1.6)}px 0 ${Math.round(line * 0.4)}px;font-weight:600;text-align:start;text-indent:0;break-after:avoid;`;
      el.textContent = String(b.text || '');
      noIndent = true; prevWasPara = false;
    } else if (b.kind === 'break') {
      el = document.createElement('div');
      el.style.cssText = `height:${line * 2}px;`;
      noIndent = true; prevWasPara = false;
    } else if (b.kind === 'verse' || b.type === 'stanza' || Array.isArray(b.lines)) {
      const ls = Array.isArray(b.lines) ? b.lines : [{ text: b.text || '' }];
      el = document.createElement('div');
      const keep = ls.length <= 8 ? 'break-inside:avoid-column;' : 'break-inside:auto;';
      el.style.cssText = `margin:${prevWasPara ? line : 0}px 0 ${line}px;text-align:start;text-indent:0;${keep}`;
      for (const l of ls) {
        const lineEl = document.createElement('div');
        lineEl.style.cssText = 'padding-inline-start:2.4em;text-indent:-2.4em;';
        lineEl.textContent = typeof l === 'string' ? l : (l?.text || '');
        el.append(lineEl);
      }
      noIndent = false; prevWasPara = false;
    } else if (b.picture || b.kind === 'image' || b.kind === 'fig' || b.kind === 'pdf-page') {
      el = buildPictureBox(b, { read, line, pageH });
      noIndent = true; prevWasPara = false;
    } else if (b.kind === 'quote') {
      el = document.createElement('p');
      el.style.cssText = `margin:${Math.round(line * 0.5)}px 1.9em;font-size:0.94em;text-indent:0;`;
      el.textContent = String(b.text || '');
      noIndent = false; prevWasPara = false;
    } else {
      el = document.createElement('p');
      el.style.cssText = noIndent ? 'margin:0;text-indent:0;' : 'margin:0;text-indent:1.35em;';
      el.textContent = String(b.text || '');
      noIndent = false; prevWasPara = true;
    }
    frag.append(el);
  }
  col.append(frag);
  boxEl.append(col);
  document.body.append(boxEl);
  try {
    fitMeasurePlates(col, { line, pageH, measure, fold });
    const one = measure + fold;
    return Math.max(1, Math.round((col.scrollWidth + fold) / one));
  } finally {
    boxEl.remove();
  }
}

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
  // Only run background sampling when no counted book exists at this setting yet, or this book has verse/pictures/tables.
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
      try {
        if (document.fonts?.ready) await document.fonts.ready;
        if (state.route?.surface === 'reader' || countKey(w) !== key) return;
        const box = pageBoxOf(w);
        const fontFamily = readingFontFamily(w.id);
        const indices = pickSampleIndices(chapters);
        const measured = new Map();
        for (const idx of indices) {
          if (state.route?.surface === 'reader' || countKey(w) !== key) break;
          const ch = chapters[idx];
          if (!ch?.id) continue;
          const loaded = A?.get?.(ch.id)?.blocks?.length
            ? A.get(ch.id)
            : await api('GET', '/api/texts/' + encodeURIComponent(ch.id)).catch(() => null);
          if (!loaded?.blocks?.length || loaded.blocks.length > 420) continue;
          const n = measureSampleChapter(box, fontFamily, ch, idx, loaded.blocks);
          if (Number.isInteger(n) && n >= 1) measured.set(idx, n);
        }
        if (measured.size && countKey(w) === key) recordQuietSample(w, measured);
      } finally {
        QUIET_INFLIGHT.delete(key);
        quietRunning = false;
      }
    };
    if (typeof globalThis.requestIdleCallback === 'function') quietIdle = globalThis.requestIdleCallback(() => { run(); }, { timeout: 2500 });
    else run();
  }, 1400);
}
