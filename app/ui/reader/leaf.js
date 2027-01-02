// The open book and turning leaf for Reader pages: full-bleed paper sheet (or centered on ultrawide > 2.2:1),
// spine fold, outermost fore-edge stacks, outer-foot folios, and a real bending leaf that follows keyboard,
// pointer/touch drag from outer margins, and trackpad at 60 fps even in a 20,000-word chapter.
import { h } from './set.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const EPS = 1e-6;
const SVG = 'http://www.w3.org/2000/svg';
const WARM_SLICE_MS = 10;
export const LEAF_TIMING = Object.freeze({ duration: 350, maxDuration: 430 });
const SKIP_TARGET = 'a, button:not(.turner), input, textarea, select, [contenteditable], .note, .gloss, .fnote, .fnref, .selbar, .page-panel, .at-leaf, .type-line, .read-foot, .read-thread, .near-plate, .orig-pane';

/** Clips a convex polygon against half-plane (p - m) · n <= 0 (keepSide = -1) or >= 0 (keepSide = 1). */
function clipHalfPlane(poly, mx, my, nx, ny, keepSide) {
  const out = [];
  const len = poly.length;
  if (!len) return out;
  const dist = (p) => ((p[0] - mx) * nx + (p[1] - my) * ny) * keepSide;
  let prev = poly[len - 1];
  let prevD = dist(prev);
  for (let i = 0; i < len; i++) {
    const cur = poly[i];
    const curD = dist(cur);
    const curIn = curD >= -EPS;
    const prevIn = prevD >= -EPS;
    if (curIn !== prevIn) {
      const denom = prevD - curD;
      const t = Math.abs(denom) > EPS ? clamp(prevD / denom, 0, 1) : 0;
      out.push([prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t]);
    }
    if (curIn) out.push(cur);
    prev = cur;
    prevD = curD;
  }
  return out;
}

/**
 * Exact conical fold geometry for one turning leaf [0, W] x [0, H] hinged at the spine x = 0.
 * Corner C = (W, cornerY) moves to T = (tx, ty), constrained to the spine-hinge circles so paper never detaches.
 * Returns clipped polygons, rigid 2D matrix (det = +1) for the reverse page, and normalized curl lighting values.
 */
export function solveFold(W, H, rawTx, rawTy, cornerY = H) {
  const cy = cornerY <= H / 2 ? 0 : H;
  const oy = H - cy;
  let tx = rawTx, ty = rawTy;
  const d1 = Math.hypot(tx, ty - cy);
  if (d1 > W) { const s = W / d1; tx *= s; ty = cy + (ty - cy) * s; }
  const maxD2 = Math.hypot(W, H);
  const d2 = Math.hypot(tx, ty - oy);
  if (d2 > maxD2) { const s = maxD2 / d2; tx *= s; ty = oy + (ty - oy) * s; }
  tx = clamp(tx, -W, W - 0.5);

  const dx = W - tx, dy = cy - ty;
  const dist = Math.hypot(dx, dy);
  const nx = dist > EPS ? dx / dist : 1;
  const ny = dist > EPS ? dy / dist : 0;
  const mx = (W + tx) / 2, my = (cy + ty) / 2;

  const rect = [[0, 0], [W, 0], [W, H], [0, H]];
  const frontPoly = clipHalfPlane(rect, mx, my, nx, ny, -1);
  const peeledPoly = clipHalfPlane(rect, mx, my, nx, ny, 1);
  // Slight under-crease overlap avoids any 1px background seam between under-page and reverse leaf.
  const underPoly = clipHalfPlane(rect, mx - nx * 1.5, my - ny * 1.5, nx, ny, 1);
  const reflect = ([x, y]) => { const d = (x - mx) * nx + (y - my) * ny; return [x - 2 * d * nx, y - 2 * d * ny]; };
  const backPoly = peeledPoly.map(reflect);
  const crease = peeledPoly.filter(([x, y]) => Math.abs((x - mx) * nx + (y - my) * ny) < 0.05);

  const c0 = mx * nx + my * ny;
  const a = 2 * nx * nx - 1, b = 2 * nx * ny, c = -2 * nx * ny, d = 1 - 2 * ny * ny;
  const e = (1 - 2 * nx * nx) * W + 2 * nx * c0;
  const f = -2 * nx * ny * W + 2 * ny * c0;

  const progress = clamp((W - tx) / (2 * W), 0, 1);
  const curl = Math.sin(Math.PI * progress);
  const angle = Math.atan2(ny, nx);
  return { tx, ty, cy, mx, my, nx, ny, angle, progress, curl, frontPoly, peeledPoly, underPoly, backPoly, crease, matrix: [a, b, c, d, e, f] };
}

const polyCSS = (pts) => (pts.length < 3 ? 'polygon(0 0, 0 0, 0 0)' : `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(', ')})`);

function copyCanvases(src, dst) {
  const from = src.querySelectorAll('canvas'), to = dst.querySelectorAll('canvas');
  for (let i = 0; i < from.length && i < to.length; i++) {
    const a = from[i], b = to[i];
    if (!a.width || !a.height) continue;
    b.width = a.width; b.height = a.height;
    try { b.getContext('2d')?.drawImage(a, 0, 0); } catch {}
  }
}

function createColumnShell(col) {
  const copy = col.cloneNode(false);
  copy.removeAttribute('id');
  copy.removeAttribute('tabindex');
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.add('leaf-col');
  return copy;
}

function copyOneCanvas(src, dst) {
  if (!src.width || !src.height) return;
  dst.width = src.width; dst.height = src.height;
  try { dst.getContext('2d')?.drawImage(src, 0, 0); } catch {}
}

function cloneChildInto(srcChild, dst) {
  const c = srcChild.cloneNode(true);
  if (c.nodeType === 1) {
    c.removeAttribute('id'); c.removeAttribute('data-block'); c.removeAttribute('tabindex');
    for (const el of c.querySelectorAll('[id], [data-block], [tabindex]')) {
      el.removeAttribute('id'); el.removeAttribute('data-block'); el.removeAttribute('tabindex');
    }
    if (srcChild.tagName === 'CANVAS') copyOneCanvas(srcChild, c);
    else copyCanvases(srcChild, c);
  }
  dst.append(c);
}

function cloneColumn(col) {
  const copy = createColumnShell(col);
  for (const child of col.childNodes) cloneChildInto(child, copy);
  return copy;
}

function defaultFolioPair(P, sheetIdx, spread, rtl) {
  const total = P.pages || 1;
  if (spread) {
    const a = sheetIdx * 2 + 1, c = sheetIdx * 2 + 2;
    const first = a <= total ? String(a) : '';
    const second = c <= total ? String(c) : '';
    return rtl ? [second, first] : [first, second];
  }
  const n = String(Math.min(sheetIdx + 1, total));
  return rtl ? [n, ''] : ['', n];
}

// o: { active(), geo(), rtl(), turned(), sheet(), setSheet(n), to(P, n), calm(), bookProgress(), onStart(P), onFinish(P) }
export function makeLeaf(scroller, o) {
  let dead = false;
  let bed = null;
  let stage = null;
  let mirrorFor = null, mirrorSpread = null, mirrorDirty = true, mirrorReady = false;
  let warmId = 0, warmKind = '', warmGen = 0, prepainting = false;
  let activeTurn = null, lastTurnAt = -Infinity, rapidCount = 0;
  let drag = null, suppressClickUntil = 0;
  let cursorKey = '', cursorPrev = '', cursorNext = '';
  const stats = { duration: LEAF_TIMING.duration, maxDuration: LEAF_TIMING.maxDuration, lastDuration: 0, lastWatchdog: 0, initMs: 0, poseCount: 0, maxPoseMs: 0, poseLongTasks: 0, maxTaskMs: 0, longTasks: 0, warmSlices: 0, maxWarmSliceMs: 0 };
  function recordWarmSlice(ms) {
    const rounded = Math.round(ms * 100) / 100;
    stats.warmSlices++;
    if (rounded > stats.maxWarmSliceMs) stats.maxWarmSliceMs = rounded;
  }
  function recordTask(ms) {
    const rounded = Math.round(ms * 100) / 100;
    if (rounded > stats.maxTaskMs) stats.maxTaskMs = rounded;
    if (ms > 50) stats.longTasks++;
  }
  const host = () => scroller.parentElement || scroller;
  const hostEl = host();
  const folioPair = (P, sheetIdx, spread, rtl) => (o.folioPair ? o.folioPair(P, sheetIdx, spread, rtl) : defaultFolioPair(P, sheetIdx, spread, rtl));

  function themeCursors(el) {
    const root = document.documentElement;
    const theme = root.dataset.theme || 'mordant';
    const light = root.dataset.light || 'day';
    const key = `${theme}:${light}`;
    if (key === cursorKey && cursorPrev && cursorNext) return [cursorPrev, cursorNext];
    const ink = getComputedStyle(root).getPropertyValue('--ink').trim() || (light === 'night' ? '#E4DDD0' : '#24201C');
    const paper = getComputedStyle(el).backgroundColor || (light === 'night' ? '#1E1A16' : '#F3EDDD');
    const tech = /^(engine|proof|tacet|zwischenraum)$/.test(theme);
    const woven = /^(selvedge|brim)$/.test(theme);
    const path = tech
      ? 'M4.5 12h14.5M14 7.5L19 12l-5 4.5M4.5 9.5v5'
      : woven
        ? 'M5 12h14M13.5 7.5L19 12l-5.5 4.5M7 9.5L4.5 12 7 14.5'
        : 'M4.5 12h14.5M13.5 7.2c1.6 2 3.4 3.5 5.5 4.8-2.1 1.3-3.9 2.8-5.5 4.8';
    const sw = tech ? '1.25' : '1.4';
    const make = (flip) => {
      const g = flip ? ' transform="translate(24 0) scale(-1 1)"' : '';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"><g${g} stroke-linecap="round" stroke-linejoin="round"><path d="${path}" stroke="${paper}" stroke-width="3.4" opacity="0.78"/><path d="${path}" stroke="${ink}" stroke-width="${sw}"/></g></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, pointer`;
    };
    cursorKey = key;
    cursorPrev = make(true);
    cursorNext = make(false);
    return [cursorPrev, cursorNext];
  }

  function syncTurners(P, b, el, rtl) {
    const hEl = host();
    const prev = hEl.querySelector(':scope > .turner.prev');
    const next = hEl.querySelector(':scope > .turner.next');
    if (!prev || !next) return;
    if (!P || !b || !o.geo()?.fullBook) {
      prev.style.width = ''; prev.style.cursor = ''; prev.classList.remove('edge-off');
      next.style.width = ''; next.style.cursor = ''; next.classList.remove('edge-off');
      return;
    }
    const [cPrev, cNext] = themeCursors(el);
    const hw = b.hostW || b.w;
    const leftW = Math.max(24, Math.round(b.left + b.colX - 8));
    const rightW = Math.max(24, Math.round(hw - (b.left + b.colX + b.colW) - 8));
    const canLeft = o.canTurn ? o.canTurn(rtl ? 1 : -1) : true;
    const canRight = o.canTurn ? o.canTurn(rtl ? -1 : 1) : true;
    if (prev.style.width !== `${leftW}px`) prev.style.width = `${leftW}px`;
    if (next.style.width !== `${rightW}px`) next.style.width = `${rightW}px`;
    if (prev.style.cursor !== cPrev) prev.style.cursor = cPrev;
    if (next.style.cursor !== cNext) next.style.cursor = cNext;
    prev.classList.toggle('edge-off', !canLeft);
    next.classList.toggle('edge-off', !canRight);
  }

  let lastBox = null, lastBoxP = null, lastBoxGeo = null;
  function boxOf(P) {
    const g = o.geo();
    if (!P?.col || !g) return null;
    if (lastBox && lastBoxP === P && lastBoxGeo === g) return lastBox;
    const hr = host().getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    const cr = P.col.getBoundingClientRect();
    if (!cr.width || !cr.height) return null;
    const padOut = g.padOut ?? Math.round(32 * g.scale);
    const padTop = g.padTop ?? Math.round(32 * g.scale);
    const padBot = g.padBot ?? Math.round(48 * g.scale);
    if (g.edgeBook) {
      const colX = cr.left - sr.left, colY = cr.top - sr.top;
      lastBox = { left: 0, top: 0, w: hr.width, h: hr.height, hostW: hr.width, leafW: g.spread ? hr.width / 2 : hr.width, colX, colY, colW: cr.width, colH: cr.height, padOut, padTop, padBot, spread: g.spread, edge: true, scale: g.scale };
    } else {
      const left = cr.left - sr.left - padOut;
      const top = cr.top - sr.top - padTop;
      const w = cr.width + 2 * padOut;
      const hPx = cr.height + padTop + padBot;
      lastBox = { left, top, w, h: hPx, hostW: hr.width, leafW: g.spread ? w / 2 : w, colX: padOut, colY: padTop, colW: cr.width, colH: cr.height, padOut, padTop, padBot, spread: g.spread, edge: false, scale: g.scale };
    }
    lastBoxP = P; lastBoxGeo = g;
    return lastBox;
  }

  function ensureBed() {
    if (bed?.isConnected) return bed;
    const leftStack = h('div', { class: 'leaf-stack left' });
    const rightStack = h('div', { class: 'leaf-stack right' });
    const fold = h('div', { class: 'leaf-fold' });
    const makeFolio = (side) => {
      const num = h('span', { class: 'folio-num' });
      const of = h('span', { class: 'folio-of' });
      const ch = h('span', { class: 'folio-ch' });
      const f = h('span', { class: 'leaf-folio ' + side }, num, of, ch);
      f._num = num; f._of = of; f._ch = ch;
      return f;
    };
    const folioL = makeFolio('left');
    const folioR = makeFolio('right');
    bed = h('div', { class: 'leaf-bed', 'aria-hidden': 'true', hidden: true }, leftStack, fold, rightStack, folioL, folioR);
    bed._left = leftStack; bed._right = rightStack; bed._fold = fold; bed._folioL = folioL; bed._folioR = folioR;
    const hEl = host();
    if (hEl === scroller) scroller.append(bed);
    else hEl.insertBefore(bed, scroller);
    return bed;
  }

  function setFolio(el, num, of, ch) {
    if (el._num.textContent !== num) el._num.textContent = num;
    if (el._of.textContent !== of) el._of.textContent = of;
    if (el._ch.textContent !== ch) el._ch.textContent = ch;
    const hideNum = !num, hideOf = !of, hideCh = !ch, chOnly = !num && !!ch, hideEl = !num && !ch;
    if (el._num.hidden !== hideNum) el._num.hidden = hideNum;
    if (el._of.hidden !== hideOf) el._of.hidden = hideOf;
    if (el._ch.hidden !== hideCh) el._ch.hidden = hideCh;
    if (el.classList.contains('ch-only') !== chOnly) el.classList.toggle('ch-only', chOnly);
    if (el.hidden !== hideEl) el.hidden = hideEl;
  }

  function sync() {
    if (dead) return;
    const P = o.active();
    if (!o.turned() || !P?.page?.isConnected) {
      if (bed && !bed.hidden) bed.hidden = true;
      syncTurners(null, null, null, false);
      return;
    }
    const b = boxOf(P);
    if (!b) return;
    const el = ensureBed();
    const rtl = o.rtl();
    const folioY = Math.round(Math.max(58 * b.scale, b.padBot * 0.48));
    const foldW = o.geo().fold;
    const padOut = Math.round(b.padOut);
    const syncKey = `${b.edge ? 1 : 0}|${b.left}|${b.top}|${b.w}|${b.h}|${b.spread ? 1 : 0}|${rtl ? 1 : 0}|${foldW}|${padOut}|${folioY}`;
    if (el.hidden) el.hidden = false;
    if (el._syncKey !== syncKey) {
      el._syncKey = syncKey;
      el.classList.toggle('spread', b.spread);
      el.classList.toggle('single', !b.spread);
      el.classList.toggle('leaf-bleed', b.edge);
      el.classList.toggle('rtl', rtl);
      if (b.edge) {
        if (el.style.left) el.style.left = '';
        if (el.style.top) el.style.top = '';
        if (el.style.width) el.style.width = '';
        if (el.style.height) el.style.height = '';
      } else {
        Object.assign(el.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.w}px`, height: `${b.h}px` });
      }
      el.style.setProperty('--fold-w', `${foldW}px`);
      el.style.setProperty('--folio-x', `${padOut}px`);
      el.style.setProperty('--folio-y', `${folioY}px`);
    }

    const frac = clamp(o.bookProgress?.() ?? 0, 0, 1);
    const maxW = Math.round((b.edge ? 14 : 16) * b.scale);
    const lFrac = rtl ? 1 - frac : frac, rFrac = 1 - lFrac;
    const leftW = lFrac < 0.004 ? 0 : Math.max(2, Math.round(lFrac * maxW));
    const rightW = rFrac < 0.004 ? 0 : Math.max(2, Math.round(rFrac * maxW));
    const hideL = (!b.spread && !rtl) || leftW === 0;
    const hideR = (!b.spread && rtl) || rightW === 0;
    if (el._left.hidden !== hideL) el._left.hidden = hideL;
    if (el._right.hidden !== hideR) el._right.hidden = hideR;
    const leftPx = `${leftW}px`, rightPx = `${rightW}px`;
    if (el._left.style.width !== leftPx) el._left.style.width = leftPx;
    if (el._right.style.width !== rightPx) el._right.style.width = rightPx;

    const sheetIdx = o.sheet?.() ?? 0;
    if (o.bedFolios) {
      const bf = o.bedFolios(P, sheetIdx, b.spread, rtl);
      setFolio(el._folioL, bf.leftNum || '', bf.leftOf || '', bf.leftCh || '');
      setFolio(el._folioR, bf.rightNum || '', bf.rightOf || '', bf.rightCh || '');
    } else {
      const [fl, fr] = folioPair(P, sheetIdx, b.spread, rtl);
      setFolio(el._folioL, fl, '', '');
      setFolio(el._folioR, fr, '', '');
    }
    syncTurners(P, b, el, rtl);
  }

  // ---- GPU-composited turning stage & pre-warmed mirrors ----
  function copyPageVars(P, el) {
    const s = P.page.style;
    for (const k of ['--read', '--line', '--measure', '--margin-w', '--gutter', '--open-w', '--fold', '--page-h', '--close', '--sink', '--verse']) {
      const v = s.getPropertyValue(k);
      if (v) { if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v); }
      else if (el.style.getPropertyValue(k)) el.style.removeProperty(k);
    }
    const face = scroller.style.getPropertyValue('--reader-face');
    if (face) { if (el.style.getPropertyValue('--reader-face') !== face) el.style.setProperty('--reader-face', face); }
    else if (el.style.getPropertyValue('--reader-face')) el.style.removeProperty('--reader-face');
    if (el.lang !== P.page.lang) el.lang = P.page.lang;
    if (el.dir !== P.page.dir) el.dir = P.page.dir;
    for (const cls of ['spread', 'narrow', 'ragged', 'close', 'verse', 'numbered']) {
      el.classList.toggle(cls, P.page.classList.contains(cls));
    }
  }

  function elevateHost(on) {
    const m = document.getElementById('main');
    if (m) m.classList.toggle('leaf-elevated', Boolean(on));
    const hEl = host();
    if (hEl) hEl.style.overflow = on ? 'visible' : '';
  }

  function layoutStageBox(st, P, box, rtl) {
    const g = o.geo();
    const padOut = Math.round(box.padOut);
    const folioY = Math.round(Math.max(58 * box.scale, box.padBot * 0.48));
    const key = `${box.left},${box.top},${box.w},${box.h},${box.spread},${rtl},${g.fold},${padOut},${folioY},${box.colX},${box.colY},${box.colH}`;
    if (st._boxKey === key) return;
    st._boxKey = key;
    Object.assign(st.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.w}px`, height: `${box.h}px` });
    st.classList.toggle('single', !box.spread);
    st.classList.toggle('spread', box.spread);
    st.classList.toggle('rtl', rtl);
    const foldLeft = `calc(50% - ${g.fold / 2}px)`;
    st._underFold.style.width = `${g.fold}px`;
    st._underFold.style.left = foldLeft;
    st._spineBoost.style.width = `${g.fold}px`;
    st._spineBoost.style.left = foldLeft;
    st._underFolioL.style.left = `${padOut}px`;
    st._underFolioL.style.bottom = `${folioY}px`;
    st._underFolioR.style.right = `${padOut}px`;
    st._underFolioR.style.bottom = `${folioY}px`;
    st._backFolio.style.bottom = `${folioY}px`;
    st._backFolio._padOut = padOut;
    st._backLeaf.style.width = `${box.leafW}px`;
    st._backLeaf.style.height = `${box.h}px`;
    st._edgeSvg.setAttribute('viewBox', `0 0 ${box.w} ${box.h}`);
    const qw = Math.ceil(box.w / 4), qh = Math.ceil(box.h / 4), pad = 32;
    st._shadowSvg.setAttribute('viewBox', `${-pad} ${-pad} ${qw + pad * 2} ${qh + pad * 2}`);
    Object.assign(st._shadowSvg.style, {
      left: `${-pad * 4}px`, top: `${-pad * 4}px`,
      width: `${qw + pad * 2}px`, height: `${qh + pad * 2}px`,
      transform: 'scale(4)', transformOrigin: '0 0',
    });
    if (st._underCol) Object.assign(st._underCol.style, { left: `${box.colX}px`, top: `${box.colY}px`, height: `${box.colH}px` });
    if (st._backCol) Object.assign(st._backCol.style, { top: `${box.colY}px`, height: `${box.colH}px` });
    const diag = Math.round(Math.hypot(box.w, box.h) * 2.2);
    for (const sh of [st._underShade, st._frontShade, st._backShade]) {
      sh.style.width = '100px';
      sh.style.height = `${diag}px`;
    }
  }

  function ensureStageShell() {
    if (!stage?.isConnected) {
      const underFold = h('div', { class: 'leaf-fold leaf-under-fold' });
      const underFolioL = h('span', { class: 'leaf-folio left' });
      const underFolioR = h('span', { class: 'leaf-folio right' });
      const underShade = h('div', { class: 'leaf-shade leaf-under-shadow' });
      const underWrap = h('div', { class: 'leaf-layer leaf-under' }, underFold, underFolioL, underFolioR, underShade);
      const frontShade = h('div', { class: 'leaf-shade leaf-front-shadow' });
      const frontWrap = h('div', { class: 'leaf-layer leaf-front' }, frontShade);
      const spineBoost = h('div', { class: 'leaf-spine-boost' });
      const castWrap = h('div', { class: 'leaf-layer leaf-cast' }, spineBoost);
      const shadowSvg = document.createElementNS(SVG, 'svg');
      shadowSvg.setAttribute('class', 'leaf-shadow-svg');
      shadowSvg.setAttribute('aria-hidden', 'true');
      const shadowPoly = document.createElementNS(SVG, 'polygon');
      shadowPoly.setAttribute('class', 'leaf-shadow-poly');
      shadowSvg.append(shadowPoly);
      const backFolio = h('span', { class: 'leaf-folio' });
      const backLeaf = h('div', { class: 'leaf-back-leaf' }, backFolio);
      const backShade = h('div', { class: 'leaf-shade leaf-back-curl' });
      const backWrap = h('div', { class: 'leaf-layer leaf-back' }, backLeaf, backShade);
      const edgeSvg = document.createElementNS(SVG, 'svg');
      edgeSvg.setAttribute('class', 'leaf-edge-svg');
      edgeSvg.setAttribute('shape-rendering', 'geometricPrecision');
      edgeSvg.setAttribute('aria-hidden', 'true');
      const aaPoly = document.createElementNS(SVG, 'polygon');
      aaPoly.setAttribute('class', 'leaf-aa-poly');
      const edgePoly = document.createElementNS(SVG, 'polygon');
      edgePoly.setAttribute('class', 'leaf-edge-poly');
      const creaseLine = document.createElementNS(SVG, 'line');
      creaseLine.setAttribute('class', 'leaf-crease-line');
      edgeSvg.append(aaPoly, edgePoly, creaseLine);
      stage = h('div', { class: 'page reading reader book even leaf-stage leaf-turned', 'aria-hidden': 'true', inert: '' },
        underWrap, frontWrap, castWrap, shadowSvg, backWrap, edgeSvg);
      for (const sh of [underShade, frontShade, backShade]) {
        sh.style.width = '100px';
        sh.style.opacity = '0';
      }
      Object.assign(stage, {
        _under: underWrap, _underFold: underFold, _underFolioL: underFolioL, _underFolioR: underFolioR, _underShade: underShade,
        _front: frontWrap, _frontShade: frontShade, _spineBoost: spineBoost,
        _shadowSvg: shadowSvg, _shadowPoly: shadowPoly,
        _back: backWrap, _backLeaf: backLeaf, _backFolio: backFolio, _backShade: backShade,
        _edgeSvg: edgeSvg, _aaPoly: aaPoly, _edgePoly: edgePoly, _creaseLine: creaseLine,
        _underCol: null, _backCol: null, _frontCol: null,
      });
      const hEl = host();
      if (hEl === scroller) scroller.append(stage);
      else scroller.after(stage);
    }
    return stage;
  }

  function clearPrepaint() {
    if (!prepainting) return;
    prepainting = false;
    if (stage && !activeTurn) {
      stage._under.style.clipPath = '';
      stage._front.style.clipPath = '';
      stage._back.style.clipPath = '';
      stage._backLeaf.style.transform = '';
      for (const sh of [stage._underShade, stage._frontShade, stage._backShade]) {
        sh.style.opacity = '0';
        sh.style.transform = '';
      }
      stage._shadowPoly.setAttribute('points', '');
      stage._aaPoly.setAttribute('points', '');
      stage._edgePoly.setAttribute('points', '');
      stage._creaseLine.style.opacity = '0';
    }
  }

  function buildStage(P) {
    ensureStageShell();
    const g = o.geo();
    if (mirrorDirty || mirrorFor !== P.id || mirrorSpread !== g.spread || !stage._underCol) {
      copyPageVars(P, stage);
      stage._boxKey = '';
      stage._underCol?.remove(); stage._backCol?.remove(); stage._frontCol?.remove();
      stage._underCol = cloneColumn(P.col);
      stage._under.insertBefore(stage._underCol, stage._underFolioL);
      stage._backCol = cloneColumn(P.col);
      stage._backLeaf.insertBefore(stage._backCol, stage._backFolio);
      stage._frontCol = g.spread ? null : cloneColumn(P.col);
      mirrorFor = P.id; mirrorSpread = g.spread; mirrorDirty = false; mirrorReady = true;
    }
    return stage;
  }

  function cancelWarm() {
    warmGen++;
    clearPrepaint();
    if (!warmId) return;
    if (warmKind === 'ric' && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(warmId);
    else if (warmKind === 'raf') cancelAnimationFrame(warmId);
    else clearTimeout(warmId);
    warmId = 0; warmKind = '';
  }

  function scheduleWarm({ delay = 0 } = {}) {
    cancelWarm();
    if (dead || !o.turned() || o.calm()) return;
    const gen = warmGen;
    const stale = () => dead || gen !== warmGen || !o.turned() || o.calm() || activeTurn;
    const nextIdle = (fn) => {
      if (stale()) return;
      if (typeof globalThis.requestIdleCallback === 'function') {
        warmKind = 'ric';
        warmId = globalThis.requestIdleCallback(() => { warmId = 0; warmKind = ''; if (!stale()) fn(); }, { timeout: 80 });
      } else {
        warmKind = 'to';
        warmId = setTimeout(() => { warmId = 0; warmKind = ''; if (!stale()) fn(); }, 0);
      }
    };
    const nextFrame = (fn) => {
      if (stale()) return;
      warmKind = 'raf';
      warmId = requestAnimationFrame(() => { warmId = 0; warmKind = ''; if (!stale()) fn(); });
    };

    const prepaint = (P, box, rtl) => {
      if (stale() || !stage?.isConnected || !box) return;
      // Render one invisible pose at 0.001 opacity behind the text column while idle so Chromium uploads
      // the mirror tiles, clip-paths, shade gradients, and blur filter before the reader presses a key.
      prepainting = true;
      stage.classList.add('warm');
      const side = rtl ? 'left' : 'right';
      const diag = Math.round(Math.hypot(box.w, box.h) * 2.2);
      renderPose({ box, side, singleBack: false, cornerY: box.h, rtl, diag, warm: true }, box.leafW * 0.88, box.h * 0.94);
      nextFrame(() => nextFrame(() => {
        if (gen === warmGen && !activeTurn) clearPrepaint();
      }));
    };

    const start = () => {
      const P = o.active(), g = o.geo();
      const box = P?.page?.isConnected ? boxOf(P) : null;
      if (!box || !g) return;
      const rtl = o.rtl();
      const nextSheet = clamp(o.sheet() + 1, 0, Math.max(0, (P.sheets || 1) - 1));
      const destScroll = o.to(P, nextSheet);

      // Mirrors already built for this chapter/spread: only pre-scroll to the next spread and warm GPU tiles.
      if (!mirrorDirty && mirrorReady && mirrorFor === P.id && mirrorSpread === g.spread && stage?._underCol) {
        layoutStageBox(stage, P, box, rtl);
        stage._underCol.scrollLeft = destScroll;
        stage._backCol.style.left = `${box.colX}px`;
        stage._backCol.scrollLeft = destScroll;
        prepaint(P, box, rtl);
        return;
      }

      const st = ensureStageShell();
      copyPageVars(P, st);
      st._boxKey = '';
      layoutStageBox(st, P, box, rtl);
      const srcNodes = [...P.col.childNodes];
      const targets = [createColumnShell(P.col), createColumnShell(P.col), ...(g.spread ? [] : [createColumnShell(P.col)])];
      stats.warmSlices = 0;
      stats.maxWarmSliceMs = 0;
      let ti = 0, ni = 0;

      const stepClone = () => {
        if (stale() || o.active() !== P || o.geo() !== g) return;
        const sliceStart = performance.now();
        while (ti < targets.length) {
          const dst = targets[ti];
          while (ni < srcNodes.length) {
            cloneChildInto(srcNodes[ni++], dst);
            if (performance.now() - sliceStart >= WARM_SLICE_MS) {
              recordWarmSlice(performance.now() - sliceStart);
              nextIdle(stepClone);
              return;
            }
          }
          ti++;
          ni = 0;
        }
        recordWarmSlice(performance.now() - sliceStart);
        nextFrame(attachUnder);
      };

      const attachUnder = () => {
        if (stale() || o.active() !== P || o.geo() !== g) return;
        const sliceStart = performance.now();
        const curBox = boxOf(P);
        if (!curBox) return;
        st._underCol?.remove(); st._backCol?.remove(); st._frontCol?.remove();
        st._underCol = targets[0];
        st._underCol.classList.remove('leaf-col');
        Object.assign(st._underCol.style, { position: 'absolute', margin: '0', left: `${curBox.colX}px`, top: `${curBox.colY}px`, height: `${curBox.colH}px` });
        st._under.insertBefore(st._underCol, st._underFolioL);
        recordWarmSlice(performance.now() - sliceStart);
        nextFrame(attachBack);
      };

      const attachBack = () => {
        if (stale() || o.active() !== P || o.geo() !== g) return;
        const sliceStart = performance.now();
        const curBox = boxOf(P);
        if (!curBox) return;
        st._backCol = targets[1];
        st._backCol.classList.remove('leaf-col');
        Object.assign(st._backCol.style, { position: 'absolute', margin: '0', left: `${curBox.colX}px`, top: `${curBox.colY}px`, height: `${curBox.colH}px` });
        st._frontCol = targets[2] || null;
        st._backLeaf.insertBefore(st._backCol, st._backFolio);
        recordWarmSlice(performance.now() - sliceStart);
        nextFrame(positionMirrors);
      };

      const positionMirrors = () => {
        if (stale() || o.active() !== P || o.geo() !== g) return;
        const sliceStart = performance.now();
        const curBox = boxOf(P);
        if (!curBox) return;
        const curRtl = o.rtl();
        st._underCol.classList.add('leaf-col');
        st._backCol.classList.add('leaf-col');
        mirrorFor = P.id; mirrorSpread = g.spread; mirrorDirty = false; mirrorReady = true;
        layoutStageBox(st, P, curBox, curRtl);
        const ns = clamp(o.sheet() + 1, 0, Math.max(0, (P.sheets || 1) - 1));
        const ds = o.to(P, ns);
        st._underCol.scrollLeft = ds;
        st._backCol.style.left = `${curBox.colX}px`;
        st._backCol.scrollLeft = ds;
        recordWarmSlice(performance.now() - sliceStart);
        nextFrame(() => prepaint(P, curBox, curRtl));
      };
      nextIdle(stepClone);
    };

    // Wait until the page is still (after paint) before starting idle slices.
    if (delay > 0) {
      warmKind = 'to';
      warmId = setTimeout(() => { warmId = 0; warmKind = ''; nextFrame(() => nextFrame(start)); }, delay);
    } else {
      nextFrame(() => nextFrame(start));
    }
  }

  function clearStage() {
    cancelWarm();
    mirrorFor = null; mirrorDirty = true; mirrorReady = false;
    elevateHost(false);
    if (stage) {
      stage.classList.remove('active', 'warm', 'spread', 'single');
      stage._front?.classList.remove('single-back');
      stage._underCol?.remove(); stage._underCol = null;
      stage._backCol?.remove(); stage._backCol = null;
      stage._frontCol?.remove(); stage._frontCol = null;
      stage.remove();
      stage = null;
    }
  }

  function invalidate({ defer = false, delay = 0 } = {}) {
    lastBox = null;
    cancelWarm();
    mirrorDirty = true;
    mirrorReady = false;
    if (!activeTurn && stage) {
      stage.classList.remove('warm');
      // Detach stale clones immediately so resize/reflow never lays out three copies of a long chapter.
      stage._underCol?.remove(); stage._underCol = null;
      stage._backCol?.remove(); stage._backCol = null;
      stage._frontCol?.remove(); stage._frontCol = null;
    }
    if (o.turned()) { sync(); if (!defer) scheduleWarm({ delay }); }
    else { if (bed) bed.hidden = true; clearStage(); }
  }

  // ---- paint one pose of the turning leaf (GPU transform + clip-path + 4-vertex SVG shadow, zero layout reads) ----
  function renderPose(turn, rawTx, rawTy) {
    const poseStart = performance.now();
    const { box, side, singleBack, cornerY, rtl } = turn;
    const W = box.leafW, H = box.h;
    const fold = solveFold(W, H, rawTx, rawTy, cornerY);
    const { frontPoly, underPoly, backPoly, crease, mx, my, angle, curl, matrix } = fold;
    const spread = box.spread;
    const mapRight = spread ? side === 'right' : !rtl;
    const toStage = spread
      ? (mapRight ? ([x, y]) => [x + W, y] : ([x, y]) => [W - x, y])
      : (mapRight ? ([x, y]) => [x, y] : ([x, y]) => [W - x, y]);

    const frontS = frontPoly.map(toStage);
    const underS = underPoly.map(toStage);
    const backS = backPoly.map(toStage);

    const stageAngle = mapRight ? angle : Math.PI - angle;
    const deg = (stageAngle * 180) / Math.PI;
    const [smx, smy] = toStage([mx, my]);
    const curlW = clamp(W * 0.24 * (0.28 + 0.72 * curl), 18, 136);
    const st = stage;

    st._under.style.clipPath = singleBack ? 'polygon(0 0, 0 0, 0 0)' : polyCSS(underS);
    st._front.style.clipPath = polyCSS(frontS);
    st._back.style.clipPath = polyCSS(backS);

    // Lightweight quarter-scale SVG polygon shadow (zero text rasterization, < 0.5 ms per frame).
    const dropOffX = (mapRight ? -1 : 1) * (2 + curl * 12);
    const dropOffY = 2 + curl * 7;
    st._shadowPoly.setAttribute('points', backS.map(([x, y]) => `${((x + dropOffX) * 0.25).toFixed(1)},${((y + dropOffY) * 0.25).toFixed(1)}`).join(' '));
    st._shadowPoly.style.opacity = clamp(0.06 + curl * 0.28, 0, 0.36).toFixed(3);

    const backPts = backS.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const edgeOp = clamp(0.24 + curl * 0.76, 0, 1).toFixed(3);
    st._aaPoly.setAttribute('points', backPts);
    st._aaPoly.style.opacity = backS.length >= 3 ? '1' : '0';
    st._edgePoly.setAttribute('points', backPts);
    st._edgePoly.style.opacity = backS.length >= 3 ? edgeOp : '0';
    if (crease.length >= 2) {
      const [c1x, c1y] = toStage(crease[0]);
      const [c2x, c2y] = toStage(crease[crease.length - 1]);
      st._creaseLine.setAttribute('x1', c1x.toFixed(1));
      st._creaseLine.setAttribute('y1', c1y.toFixed(1));
      st._creaseLine.setAttribute('x2', c2x.toFixed(1));
      st._creaseLine.setAttribute('y2', c2y.toFixed(1));
      st._creaseLine.style.opacity = clamp(0.22 + curl * 0.72, 0, 0.92).toFixed(3);
    } else {
      st._creaseLine.style.opacity = '0';
    }

    const [a, b, c, d, e, f] = matrix;
    if (mapRight) {
      const txOff = spread ? e + W : e;
      st._backLeaf.style.transform = `matrix(${a.toFixed(5)}, ${b.toFixed(5)}, ${c.toFixed(5)}, ${d.toFixed(5)}, ${txOff.toFixed(2)}, ${f.toFixed(2)})`;
    } else {
      st._backLeaf.style.transform = `matrix(${a.toFixed(5)}, ${(-b).toFixed(5)}, ${(-c).toFixed(5)}, ${d.toFixed(5)}, ${(W - a * W - e).toFixed(2)}, ${(b * W + f).toFixed(2)})`;
    }

    const halfD = turn.diag / 2;
    const underW = curlW * 1.15;
    st._underShade.style.transform = `translate3d(${smx.toFixed(1)}px, ${(smy - halfD).toFixed(1)}px, 0) rotate(${deg.toFixed(2)}deg) scaleX(${(underW / 100).toFixed(3)})`;
    st._underShade.style.opacity = clamp(0.16 + curl * 0.84, 0, 1).toFixed(3);

    const frontW = curlW * 0.45;
    st._frontShade.style.transform = `translate3d(${smx.toFixed(1)}px, ${(smy - halfD).toFixed(1)}px, 0) rotate(${(deg + 180).toFixed(2)}deg) scaleX(${(frontW / 100).toFixed(3)})`;
    st._frontShade.style.opacity = clamp(curl * 0.68, 0, 0.8).toFixed(3);

    const backW = clamp(W * 0.48, 80, 300);
    st._backShade.style.transform = `translate3d(${smx.toFixed(1)}px, ${(smy - halfD).toFixed(1)}px, 0) rotate(${(deg + 180).toFixed(2)}deg) scaleX(${(backW / 100).toFixed(3)})`;
    st._backShade.style.opacity = clamp(0.3 + curl * 0.7, 0, 1).toFixed(3);

    st._spineBoost.style.opacity = spread ? clamp(curl * 0.78, 0, 1).toFixed(3) : '0';
    if (!turn.warm) {
      const poseMs = performance.now() - poseStart;
      stats.poseCount++;
      if (poseMs > stats.maxPoseMs) stats.maxPoseMs = Math.round(poseMs * 100) / 100;
      if (poseMs > 50) stats.poseLongTasks++;
    }
    return fold;
  }

  // The opening turned to may be half another chapter's: its page lies in the leaf's copies too.
  function layMates(st, P, toSheet, box, side) {
    for (const el of st.querySelectorAll('.leaf-mate')) el.remove();
    const m = box.spread && o.mate?.(P, toSheet); if (!m) return;
    const backLeft = side === 'right' ? box.colX : box.colX - box.leafW;
    for (const [into, before, left] of [[st._under, st._underFolioL, box.colX], [st._backLeaf, st._backFolio, backLeft]]) {
      const copy = cloneColumn(m.col); copy.classList.add('leaf-mate'); copy.dataset.half = m.half;
      Object.assign(copy.style, { position: 'absolute', margin: '0', left: `${left}px`, top: `${box.colY}px`, height: `${box.colH}px` });
      into.insertBefore(copy, before); copy.scrollLeft = m.left;
    }
  }

  function prepareTurn(P, fromSheet, toSheet, d, { cornerY, mode = 'anim', crossChapter = false } = {}) {
    cancelWarm();
    const box = boxOf(P);
    if (!box) return null;
    const rtl = o.rtl();
    const side = (d > 0) !== rtl ? 'right' : 'left';
    const singleBack = !box.spread && d < 0;
    const st = buildStage(P);
    layoutStageBox(st, P, box, rtl);
    st._front.classList.toggle('single-back', singleBack);

    const destScroll = crossChapter ? 0 : o.to(P, toSheet);
    if (singleBack) {
      if (st._frontCol && st._frontCol.parentNode !== st._front) st._front.prepend(st._frontCol);
      if (st._frontCol) {
        Object.assign(st._frontCol.style, { left: `${box.colX}px`, top: `${box.colY}px`, height: `${box.colH}px`, visibility: crossChapter ? 'hidden' : '' });
        if (!crossChapter) st._frontCol.scrollLeft = destScroll;
      }
      if (st._underCol) st._underCol.style.visibility = '';
    } else {
      if (st._frontCol?.parentNode) st._frontCol.remove();
      st._underCol.style.visibility = crossChapter ? 'hidden' : '';
      if (!crossChapter) st._underCol.scrollLeft = destScroll;
    }

    layMates(st, P, toSheet, box, side);

    const [ul, ur] = crossChapter ? ['', ''] : folioPair(P, toSheet, box.spread, rtl);
    if (st._underFolioL.textContent !== ul) st._underFolioL.textContent = ul;
    if (st._underFolioR.textContent !== ur) st._underFolioR.textContent = ur;
    st._underFolioL.hidden = !ul; st._underFolioR.hidden = !ur;

    const diag = Math.round(Math.hypot(box.w, box.h) * 2.2);

    if (box.spread) {
      if (st._backCol.classList.contains('leaf-bleed-through')) st._backCol.classList.remove('leaf-bleed-through');
      const backLeft = `${side === 'right' ? box.colX : box.colX - box.leafW}px`;
      if (st._backCol.style.left !== backLeft) st._backCol.style.left = backLeft;
      st._backCol.style.visibility = crossChapter ? 'hidden' : '';
      if (!crossChapter) st._backCol.scrollLeft = destScroll;
      const bf = side === 'right' ? ul : ur;
      const padOut = `${st._backFolio._padOut ?? Math.round(box.padOut)}px`;
      if (side === 'right') { st._backFolio.style.left = padOut; st._backFolio.style.right = 'auto'; }
      else { st._backFolio.style.left = 'auto'; st._backFolio.style.right = padOut; }
      if (st._backFolio.textContent !== bf) st._backFolio.textContent = bf;
      st._backFolio.hidden = !bf;
    } else {
      // Single page: faint mirrored print through the reverse of the turning paper.
      if (!st._backCol.classList.contains('leaf-bleed-through')) st._backCol.classList.add('leaf-bleed-through');
      const backLeft = `${box.colX}px`;
      if (st._backCol.style.left !== backLeft) st._backCol.style.left = backLeft;
      const hideBack = crossChapter && singleBack;
      st._backCol.style.visibility = hideBack ? 'hidden' : '';
      if (!hideBack) st._backCol.scrollLeft = o.to(P, singleBack ? toSheet : fromSheet);
      st._backFolio.hidden = true;
    }

    st.classList.add('active');
    if (mode !== 'peek') {
      elevateHost(true);
      o.onStart?.(P);
    }

    return {
      mode, P, fromSheet, toSheet, d, side, singleBack, crossChapter, rtl, box, diag,
      cornerY: cornerY ?? box.h, frame: 0, watchdog: 0, commit: true,
      tx: singleBack ? -box.leafW : box.leafW - 1,
      ty: cornerY ?? box.h,
    };
  }

  function teardownStage() {
    elevateHost(false);
    if (stage) {
      stage.classList.remove('active');
      stage._front.classList.remove('single-back');
      if (stage._frontCol?.parentNode) stage._frontCol.remove();
      if (stage._underCol) stage._underCol.style.visibility = '';
      if (stage._backCol) stage._backCol.style.visibility = '';
      if (stage._frontCol) stage._frontCol.style.visibility = '';
      for (const el of stage.querySelectorAll('.leaf-mate')) el.remove();
      stage._under.style.clipPath = '';
      stage._front.style.clipPath = '';
      stage._back.style.clipPath = '';
      stage._backLeaf.style.transform = '';
      for (const sh of [stage._underShade, stage._frontShade, stage._backShade]) {
        sh.style.opacity = '0';
        sh.style.transform = '';
      }
      stage._shadowPoly.setAttribute('points', '');
      stage._aaPoly.setAttribute('points', '');
      stage._edgePoly.setAttribute('points', '');
      stage._creaseLine.style.opacity = '0';
    }
  }

  function clearPeek() {
    if (activeTurn?.mode === 'peek') {
      activeTurn = null;
      teardownStage();
    }
  }

  function finishTurn(turn, commit) {
    if (!turn) return;
    cancelAnimationFrame(turn.frame);
    clearTimeout(turn.watchdog);
    if (activeTurn === turn) activeTurn = null;
    const { P, toSheet, crossChapter, d } = turn;
    if (commit && crossChapter) {
      teardownStage();
      o.onCrossChapter?.(d);
      return;
    }
    if (commit) {
      o.setSheet(toSheet);
      P.col.scrollLeft = o.to(P, toSheet);
    }
    if (o.onFinish) o.onFinish(P, commit);
    else sync();
    teardownStage();
    scheduleWarm();
  }

  /** Immediately lands any in-flight turn (e.g. on jump, resize, or rapid key press). */
  function arrive() {
    if (drag?.started) drag = null;
    if (!activeTurn) return;
    if (activeTurn.mode === 'peek') { clearPeek(); return; }
    const t = activeTurn;
    finishTurn(t, t.mode === 'anim' ? t.commit !== false : false);
  }

  function runArc(turn, { fromTx, fromTy, toTx, toTy, lift = 0, duration = LEAF_TIMING.duration, commit = true, taskStart = null }) {
    turn.mode = 'anim';
    turn.commit = commit;
    const t0 = performance.now();
    const ms = o.calm() ? 0 : duration;
    const watchdogMs = ms > 0 ? Math.min(LEAF_TIMING.maxDuration, ms + 70) : 0;
    stats.lastDuration = ms;
    stats.lastWatchdog = watchdogMs;
    stats.poseCount = 0;
    stats.maxPoseMs = 0;
    stats.poseLongTasks = 0;
    stats.maxTaskMs = 0;
    stats.longTasks = 0;
    const ease = (u) => 1 - (1 - u) ** 3;
    clearTimeout(turn.watchdog);
    if (ms > 0) {
      // On a busy computer, drop frames rather than delaying the turn: after half a second the new page stands there.
      turn.watchdog = setTimeout(() => {
        if (!dead && activeTurn === turn) {
          const cbStart = performance.now();
          finishTurn(turn, commit);
          recordTask(performance.now() - cbStart);
        }
      }, watchdogMs);
    }
    let first = true, lastPoseAt = 0;
    const step = () => {
      if (dead || activeTurn !== turn) return;
      const now = performance.now();
      const cbStart = first && taskStart != null ? taskStart : now;
      const u = ms ? clamp((now - t0) / ms, 0, 1) : 1;
      if (!first && u < 1 && lastPoseAt && now - lastPoseAt < 7.5) {
        turn.frame = requestAnimationFrame(step);
        return;
      }
      first = false;
      lastPoseAt = now;
      const k = ease(u);
      const tx = fromTx + (toTx - fromTx) * k;
      const arcSign = turn.cornerY <= turn.box.h / 2 ? 1 : -1;
      const ty = fromTy + (toTy - fromTy) * k + arcSign * lift * Math.sin(Math.PI * u);
      turn.tx = tx; turn.ty = ty;
      if (u < 1 || stats.poseCount === 0) renderPose(turn, tx, ty);
      if (u < 1) turn.frame = requestAnimationFrame(step);
      else finishTurn(turn, commit);
      recordTask(performance.now() - cbStart);
    };
    step();
  }

  /** Programmatic turn (arrow keys, Space, PageDown/Up, edge click). Never blocks rapid repeats. */
  function animate(P, fromSheet, toSheet, d, { build = false } = {}) {
    if (activeTurn) arrive();
    const now = performance.now();
    if (now - lastTurnAt < 420) rapidCount = Math.min(rapidCount + 1, 6);
    else rapidCount = 0;
    lastTurnAt = now;

    const initStart = performance.now();
    o.setSheet(toSheet);
    const ready = mirrorReady && !mirrorDirty && mirrorFor === P.id && mirrorSpread === o.geo()?.spread && Boolean(stage?._underCol);
    // Reduced motion, rapid burst (4+ consecutive presses within 420ms), or a press before idle warm finishes: switch at once without cloning on the press.
    if (o.calm() || rapidCount >= 3 || (!ready && !build)) {   // built on the press where the other chapter of the opening has just taken over
      stats.lastDuration = 0;
      stats.lastWatchdog = 0;
      stats.poseCount = 0;
      stats.maxPoseMs = 0;
      stats.poseLongTasks = 0;
      stats.maxTaskMs = 0;
      stats.longTasks = 0;
      o.onStart?.(P);
      P.col.scrollLeft = o.to(P, toSheet);
      if (o.onFinish) o.onFinish(P, true);
      else sync();
      scheduleWarm();
      const elapsed = performance.now() - initStart;
      stats.initMs = Math.round(elapsed * 100) / 100;
      recordTask(elapsed);
      return;
    }

    const turn = prepareTurn(P, fromSheet, toSheet, d, { mode: 'anim' });
    if (!turn) {
      P.col.scrollLeft = o.to(P, toSheet);
      o.onFinish?.(P, true);
      sync();
      stats.initMs = Math.round((performance.now() - initStart) * 100) / 100;
      return;
    }
    activeTurn = turn;
    const W = turn.box.leafW, H = turn.box.h;
    const lift = Math.min(H * 0.16, W * 0.24);
    const duration = rapidCount === 2 ? 130 : rapidCount === 1 ? 210 : LEAF_TIMING.duration;
    stats.initMs = Math.round((performance.now() - initStart) * 100) / 100;
    if (turn.singleBack) {
      runArc(turn, { fromTx: -W + 1, fromTy: H, toTx: W - 0.5, toTy: H, lift: lift * 0.85, duration, commit: true, taskStart: initStart });
    } else {
      runArc(turn, { fromTx: W - 1, fromTy: H, toTx: -W, toTy: H, lift, duration, commit: true, taskStart: initStart });
    }
  }

  // ---- interactive pointer / touch drag strictly from outer margins and corners (never steals text selection) ----
  function edgeZone(box, sx, sy, rtl) {
    if (sy < -16 || sy > box.h + 16 || sx < -24 || sx > box.w + 24) return null;
    // Never take hold inside the text column box so selecting text near the edge always works cleanly.
    const inTextX = sx > box.colX - 4 && sx < box.colX + box.colW + 4;
    const inTextY = sy > box.colY - 4 && sy < box.colY + box.colH + 4;
    if (inTextX && inTextY) return null;
    const cornerW = Math.min(130 * box.scale, box.leafW * 0.32);
    const cornerY = sy <= box.h / 2 ? 0 : box.h;
    if (sx >= box.colX + box.colW + 4 || (!inTextY && sx >= box.w - cornerW)) {
      return { side: 'right', d: rtl ? -1 : 1, cornerY };
    }
    if (sx <= box.colX - 4 || (!inTextY && sx <= cornerW)) {
      return { side: 'left', d: rtl ? 1 : -1, cornerY };
    }
    return null;
  }

  function toLeafCoords(box, side, sx, sy, rtl) {
    const W = box.leafW;
    if (box.spread) return side === 'right' ? [sx - W, sy] : [W - sx, sy];
    return !rtl ? [2 * sx - W, sy] : [W - 2 * sx, sy];
  }

  const onHostClick = (e) => {
    if (performance.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPointerDown = (e) => {
    if (dead || !o.turned() || o.calm() || e.button !== 0 || e.target.closest?.(SKIP_TARGET)) return;
    let P = o.active();
    const box = boxOf(P);
    if (!box) return;
    const hr = host().getBoundingClientRect();
    const sx = e.clientX - hr.left - box.left;
    const sy = e.clientY - hr.top - box.top;
    const rtl = o.rtl();
    const zone = edgeZone(box, sx, sy, rtl);
    if (!zone) return;
    if (o.cross?.(zone.d)) P = o.active();   // dragged on into the other chapter of this opening
    const fromSheet = o.sheet();
    const toSheet = fromSheet + zone.d;
    const crossChapter = toSheet < 0 || toSheet >= (P.sheets || 1);
    if (crossChapter && !o.canTurn?.(zone.d)) return;
    drag = {
      id: e.pointerId, P, box, zone, rtl, fromSheet, toSheet, crossChapter,
      startX: e.clientX, startY: e.clientY,
      lastX: e.clientX, lastT: performance.now(), vx: 0,
      started: false, turn: null,
    };
  };

  const onPointerMove = (e) => {
    if (dead || !o.turned()) return;
    if (drag && e.pointerId === drag.id) {
      const now = performance.now();
      const dt = Math.max(1, now - drag.lastT);
      const ivx = (e.clientX - drag.lastX) / dt;
      drag.vx = drag.vx * 0.55 + ivx * 0.45;
      drag.lastX = e.clientX;
      drag.lastT = now;

      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.started) {
        const inward = drag.zone.side === 'right' ? -dx : dx;
        if (Math.hypot(dx, dy) < 7) return;
        if (inward < 4 || Math.abs(dy) > Math.abs(dx) * 1.5) {
          drag = null;
          clearPeek();
          return;
        }
        clearPeek();
        arrive();
        drag.started = true;
        try { hostEl.setPointerCapture(e.pointerId); } catch {}
        getSelection()?.removeAllRanges();
        drag.turn = prepareTurn(drag.P, drag.fromSheet, drag.toSheet, drag.zone.d, { cornerY: drag.zone.cornerY, mode: 'drag', crossChapter: drag.crossChapter });
        if (!drag.turn) { drag = null; return; }
        activeTurn = drag.turn;
      }
      e.preventDefault();
      const hr = host().getBoundingClientRect();
      const sx = e.clientX - hr.left - drag.box.left;
      const sy = e.clientY - hr.top - drag.box.top;
      const [tx, ty] = toLeafCoords(drag.box, drag.zone.side, sx, sy, drag.rtl);
      drag.turn.tx = tx;
      drag.turn.ty = ty;
      renderPose(drag.turn, tx, ty);
      return;
    }

    // Subtle corner-curl invitation when hovering near the bottom outer margin corner (mouse only, not reduced motion).
    if (e.pointerType !== 'mouse' || e.buttons || o.calm() || (activeTurn && activeTurn.mode !== 'peek')) return;
    if (e.target.closest?.(SKIP_TARGET)) { clearPeek(); return; }
    const P = o.active();
    if (!P || !mirrorReady || mirrorDirty || mirrorFor !== P.id || mirrorSpread !== o.geo()?.spread) return;
    const box = boxOf(P);
    if (!box) { clearPeek(); return; }
    const hr = host().getBoundingClientRect();
    const sx = e.clientX - hr.left - box.left;
    const sy = e.clientY - hr.top - box.top;
    const cornerBand = Math.min(82 * box.scale, box.h * 0.16);
    const inBottom = sy >= box.h - cornerBand && sy <= box.h + 10;
    let side = null;
    if (inBottom && sx >= box.colX + box.colW + 4 && sx <= box.w + 16) side = 'right';
    else if (inBottom && sx >= -16 && sx <= box.colX - 4) side = 'left';
    if (!side) { clearPeek(); return; }
    const d = (side === 'right') !== o.rtl() ? 1 : -1;
    const fromSheet = o.sheet(), toSheet = fromSheet + d;
    const crossChapter = toSheet < 0 || toSheet >= (P.sheets || 1);
    if ((crossChapter && !o.canTurn?.(d)) || (!box.spread && d < 0)) { clearPeek(); return; }
    if (activeTurn?.mode === 'peek' && activeTurn.side !== side) clearPeek();
    if (!activeTurn) {
      const turn = prepareTurn(P, fromSheet, toSheet, d, { cornerY: box.h, mode: 'peek', crossChapter });
      if (!turn) return;
      activeTurn = turn;
    }
    const peek = Math.round(24 * box.scale);
    renderPose(activeTurn, box.leafW - peek, box.h - peek * 0.42);
  };

  const endDrag = (e, cancel = false) => {
    if (!drag || e.pointerId !== drag.id) return;
    const cur = drag;
    drag = null;
    try { hostEl.releasePointerCapture(e.pointerId); } catch {}
    if (!cur.started || !cur.turn) return;
    suppressClickUntil = performance.now() + 260;
    const turn = cur.turn;
    const W = turn.box.leafW;
    const stale = performance.now() - cur.lastT > 90;
    const inwardVel = stale ? 0 : (cur.zone.side === 'right' ? -cur.vx : cur.vx);
    // Let go before the middle -> falls back; past the middle (or fast inward flick) -> goes over.
    const pastMid = turn.singleBack ? turn.tx >= 0 : turn.tx <= 0;
    const flick = inwardVel > 0.85 && (turn.singleBack ? turn.tx > -W * 0.68 : turn.tx < W * 0.68);
    const commit = !cancel && (pastMid || flick);
    const endTx = turn.singleBack ? (commit ? W - 0.5 : -W) : (commit ? -W : W - 0.5);
    const rem = Math.abs(endTx - turn.tx) / Math.max(1, 2 * W);
    const duration = Math.round(clamp(120 + rem * 220, 120, 300));
    runArc(turn, { fromTx: turn.tx, fromTy: turn.ty, toTx: endTx, toTy: turn.cornerY, lift: 0, duration, commit });
  };

  const onPointerUp = (e) => endDrag(e, false);
  const onPointerCancel = (e) => endDrag(e, true);
  const onPointerLeave = () => { if (!drag) clearPeek(); };

  hostEl.addEventListener('click', onHostClick, true);
  hostEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  hostEl.addEventListener('pointerleave', onPointerLeave);

  /** Holds the turning leaf statically at progress u in (0, 1) along one turn arc (for screenshots/tests). */
  function pose(u, d = 1) {
    const P = o.active();
    if (!P || !o.turned()) return null;
    clearPeek();
    if (u <= 0 || u >= 1) {
      if (activeTurn) finishTurn(activeTurn, u >= 1);
      return null;
    }
    const fromSheet = o.sheet();
    const toSheet = clamp(fromSheet + d, 0, Math.max(0, (P.sheets || 1) - 1));
    if (toSheet === fromSheet) return null;
    if (!activeTurn || activeTurn.P !== P || activeTurn.d !== d) {
      if (activeTurn) finishTurn(activeTurn, false);
      activeTurn = prepareTurn(P, fromSheet, toSheet, d, { mode: 'pose' });
    }
    if (!activeTurn) return null;
    const W = activeTurn.box.leafW, H = activeTurn.box.h;
    const lift = Math.min(H * 0.16, W * 0.24);
    const tx = activeTurn.singleBack ? -W + 2 * W * u : W - 2 * W * u;
    const ty = H - lift * Math.sin(Math.PI * u);
    activeTurn.tx = tx; activeTurn.ty = ty;
    return renderPose(activeTurn, tx, ty);
  }

  return {
    sync,
    boxOf,
    animate,
    arrive,
    invalidate,
    pose,
    get busy() { return !!activeTurn && activeTurn.mode !== 'peek'; },
    get stats() { return { ...stats }; },
    destroy() {
      dead = true;
      cancelWarm();
      if (activeTurn) {
        cancelAnimationFrame(activeTurn.frame);
        clearTimeout(activeTurn.watchdog);
      }
      activeTurn = null;
      drag = null;
      hostEl.removeEventListener('click', onHostClick, true);
      hostEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      hostEl.removeEventListener('pointerleave', onPointerLeave);
      clearStage();
      bed?.remove();
      bed = null;
    },
  };
}
