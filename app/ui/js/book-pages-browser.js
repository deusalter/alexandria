import { A, api } from './archive.js';
import { store } from './store.js';
import { buildBlockPositions, configureCounts, createBookPageModel } from './places/book-pages-count.js';
import { registerBookPageModel } from './found-headings.js';
import { hand } from './hand.js';
import { chosenFace } from './typefaces.js';
import { scale, textZoom } from './scale.js';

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
    } else if (b.picture || b.kind === 'fig' || b.kind === 'pdf-page') {
      el = document.createElement('div');
      el.style.cssText = `margin:${line}px 0;height:${Math.min(pageH * 0.65, 320)}px;break-inside:avoid;`;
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

configureCounts(id => {
  const t = store.get('type', {}), tune = hand.layout.tune || {};
  return [innerWidth, innerHeight, scale * textZoom(), tune.size ?? t.size ?? 20,
    tune.leading ?? t.leading ?? 1.56, tune.measure ?? t.chars ?? 66, t.edge || 'even',
    chosenFace(store, 'reading', id), document.documentElement.dataset.theme, !!t.ownChars, !!t.ownSize];
}, row => api('PUT', '/api/book-pages', row, { keepalive: true }));
