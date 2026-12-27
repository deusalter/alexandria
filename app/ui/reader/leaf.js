// Turning leaves for the Reader: an open book with a spine fold and paper edges, and a leaf that bends
// under the pointer, finger, wheel, swipe or keyboard, shows its back and the page beneath, throws its
// shadow into the fold, and settles cleanly at 60 fps even in a 20,000-word chapter.
import { h } from './set.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const EPS = 1e-6;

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
 * Exact conical/fold geometry for one turning leaf [0, W] x [0, H] hinged at the spine x = 0.
 * Corner C = (W, cornerY) is dragged to T = (tx, ty).
 * Returns clipped polygons, fold segment, exact rigid 2D transform mapping the reverse page onto the back,
 * and normalized curl parameters for lighting and shadows.
 */
export function solveFold(W, H, rawTx, rawTy, cornerY = H) {
  const cy = cornerY <= H / 2 ? 0 : H;
  const oy = H - cy; // opposite spine corner y
  // Constrain dragged corner to the two spine-hinge circles so the paper never detaches from the binding.
  let tx = rawTx;
  let ty = rawTy;
  const d1 = Math.hypot(tx, ty - cy);
  if (d1 > W) {
    const s = W / d1;
    tx *= s;
    ty = cy + (ty - cy) * s;
  }
  const maxD2 = Math.hypot(W, H);
  const d2 = Math.hypot(tx, ty - oy);
  if (d2 > maxD2) {
    const s = maxD2 / d2;
    tx *= s;
    ty = oy + (ty - oy) * s;
  }
  tx = clamp(tx, -W, W - 0.5);
  // Keep a small vertical offset when nearly collinear only if needed; allow flat horizontal turns cleanly.
  const dx = W - tx;
  const dy = cy - ty;
  const dist = Math.hypot(dx, dy);
  const nx = dist > EPS ? dx / dist : 1;
  const ny = dist > EPS ? dy / dist : 0;
  const mx = (W + tx) / 2;
  const my = (cy + ty) / 2;

  const rect = [[0, 0], [W, 0], [W, H], [0, H]];
  const frontPoly = clipHalfPlane(rect, mx, my, nx, ny, -1);
  const peeledPoly = clipHalfPlane(rect, mx, my, nx, ny, 1);

  const reflect = ([x, y]) => {
    const d = (x - mx) * nx + (y - my) * ny;
    return [x - 2 * d * nx, y - 2 * d * ny];
  };
  const backPoly = peeledPoly.map(reflect);

  // Exact rigid 2D transform (det = +1) mapping L1 [0, W]x[0, H] (spine at u = W) onto backPoly.
  const c0 = mx * nx + my * ny;
  const a = 2 * nx * nx - 1;
  const b = 2 * nx * ny;
  const c = -2 * nx * ny;
  const d = 1 - 2 * ny * ny;
  const e = (1 - 2 * nx * nx) * W + 2 * nx * c0;
  const f = -2 * nx * ny * W + 2 * ny * c0;

  // Fold line segment endpoints (intersection of fold line with rect).
  const onLine = peeledPoly.filter((p) => Math.abs((p[0] - mx) * nx + (p[1] - my) * ny) < 1.5);
  const foldA = onLine[0] || [mx, 0];
  const foldB = onLine[onLine.length - 1] || [mx, H];
  const progress = clamp((W - tx) / (2 * W), 0, 1);
  const curl = Math.sin(Math.PI * progress);
  const angle = Math.atan2(ny, nx); // normal direction (+n points toward outer edge C)

  return {
    tx, ty, cy, mx, my, nx, ny, angle, progress, curl,
    frontPoly, peeledPoly, backPoly, foldA, foldB,
    matrix: [a, b, c, d, e, f],
  };
}

const polyCSS = (pts) => (pts.length < 3 ? 'polygon(0 0, 0 0, 0 0)' : `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(', ')})`);

/** Copies canvas pixels inside cloned .opens artwork so theme openings appear intact on the turning leaf. */
function copyCanvases(src, dst) {
  const from = src.querySelectorAll('canvas');
  if (!from.length) return;
  const to = dst.querySelectorAll('canvas');
  for (let i = 0; i < from.length && i < to.length; i++) {
    const a = from[i], b = to[i];
    if (!a.width || !a.height) continue;
    b.width = a.width;
    b.height = a.height;
    try { b.getContext('2d')?.drawImage(a, 0, 0); } catch { /* tainted or bitmaprenderer */ }
  }
}

/** Clones a chapter column for the turning mirror, stripped of IDs and interactive attributes. */
function cloneColumn(col) {
  const copy = col.cloneNode(true);
  copy.removeAttribute('id');
  copy.removeAttribute('tabindex');
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.add('leaf-col');
  for (const el of copy.querySelectorAll('[id], [data-block], [tabindex]')) {
    el.removeAttribute('id');
    el.removeAttribute('data-block');
    el.removeAttribute('tabindex');
  }
  copyCanvases(col, copy);
  return copy;
}

const SKIP_TARGET = '.margin, .note, .gloss, .fnote, .fnref, .plate img, .leaf-plate button, a, button, .selbar, .page-panel, .type-line, .read-foot, .read-thread, .ocr-crop, .ocr-notice, .near-plate, [contenteditable]';

// o: { active(), geo(), rtl(), sheet(), setSheet(n), to(P, n), near(id, d), open(id), commitChapter(Q, sheet), calm(), turned(), onStart(), onFinish(P), onBookProgress() }
export function makeLeaf(scroller, o) {
  let dead = false;
  let stage = null;       // DOM overlay for turning leaf (sibling of P.page in scroller)
  let bed = null;         // Open-book spine fold & fore-edge stack overlay
  let mirrorFor = null;   // chapter id whose mirrors are currently mounted in stage
  let mirrorSpread = null;
  let mirrorDirty = true;
  let mirrorJob = 0;
  let activeTurn = null;  // { mode: 'anim'|'drag'|'peek', ... }
  let lastTurnAt = 0;
  let rapidCount = 0;

  // ---- sheet box geometry relative to scroller ----
  function boxOf(P) {
    const g = o.geo();
    if (!P?.col || !g) return null;
    const sr = scroller.getBoundingClientRect();
    const cr = P.col.getBoundingClientRect();
    if (!cr.width || !cr.height) return null;
    const padX = Math.round(Math.min(34 * g.scale, g.narrow ? 12 * g.scale : g.gutter * 0.56));
    const padTop = Math.round(Math.min(24 * g.scale, Math.max(8 * g.scale, g.top * 0.55)));
    const padBot = Math.round(Math.min(24 * g.scale, Math.max(8 * g.scale, (sr.bottom - cr.bottom) * 0.35)));
    const left = cr.left - sr.left - padX;
    const top = cr.top - sr.top - padTop;
    const w = cr.width + 2 * padX;
    const hPx = cr.height + padTop + padBot;
    const leafW = g.spread ? w / 2 : w;
    return { left, top, w, h: hPx, leafW, padX, padTop, padBot, colW: cr.width, colH: cr.height, spread: g.spread, scale: g.scale };
  }

  // ---- open-book bed at rest (spine fold + stacked fore-edges) ----
  function ensureBed() {
    if (bed?.isConnected) return bed;
    const leftStack = h('div', { class: 'leaf-stack left' });
    const rightStack = h('div', { class: 'leaf-stack right' });
    const fold = h('div', { class: 'leaf-fold' });
    bed = h('div', { class: 'leaf-bed', 'aria-hidden': 'true', hidden: true }, leftStack, fold, rightStack);
    bed._left = leftStack;
    bed._right = rightStack;
    bed._fold = fold;
    scroller.append(bed);
    return bed;
  }

  function syncBed() {
    if (dead) return;
    const P = o.active();
    if (!o.turned() || !P?.page?.isConnected) {
      if (bed) bed.hidden = true;
      return;
    }
    const b = boxOf(P);
    if (!b) return;
    const el = ensureBed();
    el.hidden = false;
    el.classList.toggle('spread', b.spread);
    el.classList.toggle('single', !b.spread);
    el.classList.toggle('rtl', o.rtl());
    Object.assign(el.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.w}px`, height: `${b.h}px` });
    el.style.setProperty('--fold-w', `${o.geo().fold}px`);
    // Fore-edge page stack depth reflects how far through the book you have read.
    const frac = clamp(o.bookProgress?.() ?? 0.3, 0, 1);
    const maxW = Math.round(10 * b.scale), minW = Math.round(2 * b.scale);
    const lFrac = o.rtl() ? 1 - frac : frac;
    const rFrac = 1 - lFrac;
    el._left.style.width = `${Math.round(minW + (maxW - minW) * lFrac)}px`;
    el._right.style.width = `${Math.round(minW + (maxW - minW) * rFrac)}px`;
  }

  // ---- GPU-composited turning stage & pre-warmed mirrors ----
  function copyPageVars(P, el) {
    const s = P.page.style;
    for (const k of ['--read', '--line', '--measure', '--margin-w', '--gutter', '--open-w', '--fold', '--page-h', '--close', '--sink', '--verse']) {
      const v = s.getPropertyValue(k);
      if (v) el.style.setProperty(k, v); else el.style.removeProperty(k);
    }
    el.lang = P.page.lang;
    el.dir = P.page.dir;
    for (const cls of ['spread', 'narrow', 'ragged', 'close', 'verse', 'numbered']) {
      el.classList.toggle(cls, P.page.classList.contains(cls));
    }
  }

  function buildStage(P, destP = P) {
    if (!stage) {
      const underWrap = h('div', { class: 'leaf-layer leaf-under' });
      const underShade = h('div', { class: 'leaf-shade leaf-under-shadow' });
      const frontWrap = h('div', { class: 'leaf-layer leaf-front' });
      const frontShade = h('div', { class: 'leaf-shade leaf-front-shadow' });
      const castWrap = h('div', { class: 'leaf-layer leaf-cast' });
      const castShade = h('div', { class: 'leaf-shade leaf-cast-shadow' });
      const spineBoost = h('div', { class: 'leaf-spine-boost' });
      castWrap.append(spineBoost, castShade);
      const backDrop = h('div', { class: 'leaf-layer leaf-back-drop' });
      const backWrap = h('div', { class: 'leaf-layer leaf-back' });
      const backLeaf = h('div', { class: 'leaf-back-leaf' });
      const backShade = h('div', { class: 'leaf-shade leaf-back-curl' });
      backWrap.append(backLeaf, backShade);
      backDrop.append(backWrap);
      const SVG = 'http://www.w3.org/2000/svg';
      const edgeSvg = document.createElementNS(SVG, 'svg');
      edgeSvg.setAttribute('class', 'leaf-edge-svg');
      edgeSvg.setAttribute('aria-hidden', 'true');
      const edgePoly = document.createElementNS(SVG, 'polygon');
      edgePoly.setAttribute('class', 'leaf-edge-poly');
      edgeSvg.append(edgePoly);
      stage = h('div', { class: 'page reading reader book even leaf-stage leaf-turned', 'aria-hidden': 'true', inert: '' },
        underWrap, frontWrap, castWrap, backDrop, edgeSvg);
      stage._under = underWrap;
      stage._underShade = underShade;
      stage._front = frontWrap;
      stage._frontShade = frontShade;
      stage._cast = castWrap;
      stage._castShade = castShade;
      stage._spineBoost = spineBoost;
      stage._backDrop = backDrop;
      stage._back = backWrap;
      stage._backLeaf = backLeaf;
      stage._backShade = backShade;
      stage._edgeSvg = edgeSvg;
      stage._edgePoly = edgePoly;
      stage._underCol = null;
      stage._backCol = null;
      stage._frontCol = null;
      scroller.append(stage);
    }
    const g = o.geo();
    copyPageVars(destP, stage);
    const sameChapter = destP === P;
    const needRebuild = mirrorDirty || mirrorFor !== destP.id || mirrorSpread !== g.spread || !stage._underCol || !sameChapter;
    if (needRebuild) {
      stage._underCol?.remove();
      stage._backCol?.remove();
      stage._frontCol?.remove();
      stage._underCol = cloneColumn(destP.col);
      stage._under.replaceChildren(stage._underCol, stage._underShade);
      stage._front.replaceChildren(stage._frontShade);
      if (g.spread) {
        stage._backCol = cloneColumn(destP.col);
        stage._backLeaf.replaceChildren(stage._backCol);
        stage._frontCol = null;
      } else {
        stage._backCol = null;
        stage._backLeaf.replaceChildren();
        stage._frontCol = cloneColumn(destP.col);
      }
      mirrorFor = sameChapter ? P.id : null;
      mirrorSpread = g.spread;
      mirrorDirty = !sameChapter;
    }
    return stage;
  }

  function scheduleWarm() {
    clearTimeout(mirrorJob);
    if (dead || !o.turned()) return;
    mirrorJob = setTimeout(() => {
      if (dead || !o.turned() || activeTurn) return;
      const P = o.active();
      if (!P?.page?.isConnected || (!mirrorDirty && mirrorFor === P.id && mirrorSpread === o.geo().spread)) return;
      buildStage(P, P);
    }, 90);
  }

  function invalidate() {
    mirrorDirty = true;
    if (o.turned()) {
      syncBed();
      scheduleWarm();
    } else {
      clearStage();
    }
  }

  function clearStage() {
    clearTimeout(mirrorJob);
    mirrorFor = null;
    mirrorDirty = true;
    if (stage) {
      stage.classList.remove('active');
      stage._underCol?.remove(); stage._underCol = null;
      stage._backCol?.remove(); stage._backCol = null;
      stage._frontCol?.remove(); stage._frontCol = null;
      stage.remove();
      stage = null;
    }
    if (bed) bed.hidden = true;
  }

  // ---- paint one pose of a turning leaf (100% GPU transform + clip-path, 0 layout) ----
  function renderPose(turn, rawTx, rawTy) {
    const { box, side, singleBack, cornerY } = turn;
    const W = box.leafW, H = box.h;
    // In leaf-local coordinates, x = 0 is the spine and x = W is the outer edge.
    const fold = solveFold(W, H, rawTx, rawTy, cornerY);
    const { frontPoly, peeledPoly, backPoly, mx, my, angle, curl, matrix } = fold;
    const isRight = side === 'right';
    const spread = box.spread;

    // Map leaf-local point to stage coordinates.
    const toStage = spread
      ? (isRight ? ([x, y]) => [x + W, y] : ([x, y]) => [W - x, y])
      : (isRight ? ([x, y]) => [x, y] : ([x, y]) => [W - x, y]);

    const frontS = frontPoly.map(toStage);
    const peeledS = peeledPoly.map(toStage);
    const backS = backPoly.map(toStage);

    // Angle of the +normal (pointing from spine toward the lifted outer corner) in stage coordinates.
    const stageAngle = isRight ? angle : Math.PI - angle;
    const deg = (stageAngle * 180) / Math.PI;
    const [smx, smy] = toStage([mx, my]);
    const curlW = clamp(W * 0.25 * (0.28 + 0.72 * curl), 18, 138);
    const diag = Math.hypot(box.w, H) * 2.2;

    const st = stage;
    if (singleBack) {
      // Single-page backward turn: frontWrap reveals the arriving previous page growing from the spine;
      // P.col stays untouched underneath as the departing current page.
      st._under.style.clipPath = 'polygon(0 0, 0 0, 0 0)';
      st._front.style.clipPath = polyCSS(frontS);
    } else {
      st._under.style.clipPath = polyCSS(peeledS);
      st._front.style.clipPath = polyCSS(frontS);
    }
    st._back.style.clipPath = polyCSS(backS);
    // Exact-silhouette cast shadow from the lifted leaf onto the spread beneath.
    const dropBlur = Math.round(6 + curl * 26);
    const dropOffX = ((isRight ? -1 : 1) * (2 + curl * 14)).toFixed(1);
    const dropOffY = (2 + curl * 8).toFixed(1);
    st._backDrop.style.setProperty('--drop-x', `${dropOffX}px`);
    st._backDrop.style.setProperty('--drop-y', `${dropOffY}px`);
    st._backDrop.style.setProperty('--drop-blur', `${dropBlur}px`);
    st._backDrop.style.setProperty('--drop-a', clamp(0.08 + curl * 0.34, 0, 0.45).toFixed(3));
    st._edgeSvg.setAttribute('viewBox', `0 0 ${box.w} ${H}`);
    st._edgePoly.setAttribute('points', backS.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
    st._edgePoly.style.opacity = String(clamp(0.25 + curl * 0.75, 0, 1).toFixed(3));

    // Exact rigid 2D transform for the reverse side of the leaf (spread mode shows L1 or R_prev; single shows reverse paper).
    const [a, b, c, d, e, f] = matrix;
    if (isRight) {
      const txOff = spread ? e + W : e;
      st._backLeaf.style.transform = `matrix(${a.toFixed(5)}, ${b.toFixed(5)}, ${c.toFixed(5)}, ${d.toFixed(5)}, ${txOff.toFixed(2)}, ${f.toFixed(2)})`;
    } else {
      st._backLeaf.style.transform = `matrix(${a.toFixed(5)}, ${(-b).toFixed(5)}, ${(-c).toFixed(5)}, ${d.toFixed(5)}, ${(W - a * W - e).toFixed(2)}, ${(b * W + f).toFixed(2)})`;
    }

    // 1. Under-leaf shadow on uncovered next page (tucked along the fold line, fading along +n).
    const underW = Math.round(curlW * 1.15);
    st._underShade.style.width = `${underW}px`;
    st._underShade.style.height = `${diag}px`;
    st._underShade.style.transform = `translate3d(${smx.toFixed(1)}px, ${(smy - diag / 2).toFixed(1)}px, 0) rotate(${deg.toFixed(2)}deg)`;
    st._underShade.style.opacity = String(clamp(0.18 + curl * 0.82, 0, 1).toFixed(3));

    // 2. Front-of-leaf bend shadow just before the crease (along -n).
    const frontW = Math.round(curlW * 0.45);
    st._frontShade.style.width = `${frontW}px`;
    st._frontShade.style.height = `${diag}px`;
    st._frontShade.style.transform = `translate3d(${smx.toFixed(1)}px, ${(smy - diag / 2).toFixed(1)}px, 0) rotate(${(deg + 180).toFixed(2)}deg)`;
    st._frontShade.style.opacity = String(clamp(curl * 0.72, 0, 0.85).toFixed(3));

    // 3. 3D cylindrical curl lighting on the back of the turning leaf (along -n from crease across flap).
    const backW = Math.round(clamp(W * 0.52, 80, 320));
    st._backShade.style.width = `${backW}px`;
    st._backShade.style.height = `${diag}px`;
    st._backShade.style.transform = `translate3d(${smx.toFixed(1)}px, ${(smy - diag / 2).toFixed(1)}px, 0) rotate(${(deg + 180).toFixed(2)}deg)`;
    st._backShade.style.opacity = String(clamp(0.32 + curl * 0.68, 0, 1).toFixed(3));

    // 4. Cast shadow thrown by the lifted flap onto the stationary page and into the spine fold.
    const castW = Math.round(curlW * 1.35);
    // Project shadow along -n beyond the far edge of the lifted leaf.
    const [tipX, tipY] = toStage([fold.tx, fold.ty]);
    const dirX = Math.cos(stageAngle), dirY = Math.sin(stageAngle);
    const farDist = Math.max(0, (smx - tipX) * dirX + (smy - tipY) * dirY);
    const shX = smx - dirX * (farDist * 0.92);
    const shY = smy - dirY * (farDist * 0.92);
    st._castShade.style.width = `${castW}px`;
    st._castShade.style.height = `${diag}px`;
    st._castShade.style.transform = `translate3d(${shX.toFixed(1)}px, ${(shY - diag / 2).toFixed(1)}px, 0) rotate(${(deg + 180).toFixed(2)}deg)`;
    st._castShade.style.opacity = String(clamp(curl * 0.92, 0, 1).toFixed(3));

    // Dynamic spine fold darkening as the leaf arcs over the binding.
    st._spineBoost.style.opacity = spread ? String(clamp(curl * 0.85, 0, 1).toFixed(3)) : '0';

    return fold;
  }

  // ---- prepare stage for a specific turn ----
  function prepareTurn(P, destP, fromSheet, toSheet, d, { cornerY, mode = 'anim' } = {}) {
    const box = boxOf(P);
    if (!box) return null;
    const rtl = o.rtl();
    // Forward in LTR lifts the right leaf; forward in RTL lifts the left leaf.
    const side = (d > 0) !== rtl ? 'right' : 'left';
    const singleBack = !box.spread && d < 0;
    const st = buildStage(P, destP);

    Object.assign(st.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.w}px`, height: `${box.h}px` });
    st.style.setProperty('--leaf-w', `${box.leafW}px`);
    st.style.setProperty('--leaf-pad-x', `${box.padX}px`);
    st.style.setProperty('--leaf-pad-top', `${box.padTop}px`);
    st.classList.toggle('single', !box.spread);
    st.classList.toggle('spread', box.spread);
    st.classList.toggle('single-back', singleBack);

    const destScroll = o.to(destP, toSheet);
    if (singleBack) {
      // Single-page backward: frontWrap holds the arriving previous page; P.col stays as the current page beneath.
      if (st._frontCol && st._frontCol.parentNode !== st._front) st._front.prepend(st._frontCol);
      if (st._frontCol) {
        st._frontCol.style.left = `${box.padX}px`;
        st._frontCol.style.top = `${box.padTop}px`;
        st._frontCol.style.height = `${box.colH}px`;
        st._frontCol.scrollLeft = destScroll;
      }
    } else {
      st._frontCol?.remove();
      st._underCol.style.left = `${box.padX}px`;
      st._underCol.style.top = `${box.padTop}px`;
      st._underCol.style.height = `${box.colH}px`;
      st._underCol.scrollLeft = destScroll;
    }

    st._backLeaf.style.width = `${box.leafW}px`;
    st._backLeaf.style.height = `${box.h}px`;
    if (box.spread && st._backCol) {
      // Right leaf turning left carries L1 (left half of destP); left leaf turning right carries R_prev (right half of destP).
      st._backCol.style.left = `${side === 'right' ? box.padX : box.padX - box.leafW}px`;
      st._backCol.style.top = `${box.padTop}px`;
      st._backCol.style.height = `${box.colH}px`;
      st._backCol.scrollLeft = destScroll;
    }

    st.classList.add('active');
    if (mode !== 'peek') o.onStart?.(P);

    return {
      mode, P, destP, fromSheet, toSheet, d, side, singleBack, box,
      cornerY: cornerY ?? box.h,
      frame: 0,
      tx: singleBack ? -box.leafW : box.leafW - 1,
      ty: cornerY ?? box.h,
    };
  }

  function teardownStage() {
    if (stage) {
      stage.classList.remove('active', 'single-back');
      stage._frontCol?.remove();
      stage._under.style.clipPath = '';
      stage._front.style.clipPath = '';
      stage._back.style.clipPath = '';
      stage._backLeaf.style.transform = '';
    }
  }

  function finishTurn(turn, commit) {
    if (!turn) return;
    cancelAnimationFrame(turn.frame);
    if (activeTurn === turn) activeTurn = null;
    const { P, destP, toSheet, mode } = turn;
    if (commit) {
      if (destP !== P) {
        teardownStage();
        o.commitChapter(destP, toSheet);
        syncBed();
        invalidate();
        return;
      }
      o.setSheet(toSheet);
      P.col.scrollLeft = o.to(P, toSheet);
      teardownStage();
      o.onFinish?.(P);
      syncBed();
    } else {
      teardownStage();
      if (mode !== 'peek') o.onFinish?.(P);
    }
  }

  /** Immediately lands any in-flight turn (e.g. on jump, resize, rapid key press). */
  function arrive() {
    if (!activeTurn) return;
    const t = activeTurn;
    finishTurn(t, t.mode === 'anim' ? t.commit !== false : false);
  }

  /** Runs a smooth animated leaf turn from (startTx, startTy) to target (endTx, endTy). */
  function runArc(turn, { fromTx, fromTy, toTx, toTy, lift = 0, duration = 400, commit = true }) {
    turn.mode = 'anim';
    turn.commit = commit;
    const t0 = performance.now();
    const ms = o.calm() ? 0 : duration;
    const ease = (u) => 1 - (1 - u) ** 3;
    const step = (now) => {
      if (dead || activeTurn !== turn) return;
      const u = ms ? clamp((now - t0) / ms, 0, 1) : 1;
      const k = ease(u);
      const tx = fromTx + (toTx - fromTx) * k;
      const arcSign = turn.cornerY <= turn.box.h / 2 ? 1 : -1;
      const ty = fromTy + (toTy - fromTy) * k + arcSign * lift * Math.sin(Math.PI * u);
      turn.tx = tx;
      turn.ty = ty;
      renderPose(turn, tx, ty);
      if (u < 1) {
        turn.frame = requestAnimationFrame(step);
      } else {
        finishTurn(turn, commit);
      }
    };
    step(t0);
  }

  /** Programmatic turn (keys, edge click, wheel, swipe). Quick successive turns accelerate cleanly. */
  function animate(P, destP, fromSheet, toSheet, d) {
    if (activeTurn) {
      const was = activeTurn;
      finishTurn(was, was.mode === 'anim' ? was.commit !== false : false);
    }
    const now = performance.now();
    if (now - lastTurnAt < 480) rapidCount = Math.min(rapidCount + 1, 5);
    else rapidCount = 0;
    lastTurnAt = now;

    if (destP === P) o.setSheet(toSheet);
    if (o.calm()) {
      if (destP !== P) { o.commitChapter(destP, toSheet); syncBed(); invalidate(); return; }
      P.col.scrollLeft = o.to(P, toSheet);
      o.onFinish?.(P);
      syncBed();
      return;
    }

    const turn = prepareTurn(P, destP, fromSheet, toSheet, d, { mode: 'anim' });
    if (!turn) {
      if (destP !== P) o.commitChapter(destP, toSheet);
      else { P.col.scrollLeft = o.to(P, toSheet); o.onFinish?.(P); }
      return;
    }
    activeTurn = turn;
    const W = turn.box.leafW, H = turn.box.h;
    const lift = Math.min(H * 0.19, W * 0.30);
    // Single deliberate turn is lush (~420ms); rapid turns in a row snap crisp (~175ms).
    const duration = rapidCount >= 2 ? 175 : rapidCount === 1 ? 260 : 410;
    if (turn.singleBack) {
      runArc(turn, { fromTx: -W + 1, fromTy: H, toTx: W - 0.5, toTy: H, lift: lift * 0.85, duration, commit: true });
    } else {
      runArc(turn, { fromTx: W - 1, fromTy: H, toTx: -W, toTy: H, lift, duration, commit: true });
    }
  }

  // ---- resolve destination sheet/chapter for a turn direction d (+1 / -1) ----
  function resolveTarget(P, d) {
    const s = o.sheet();
    const next = s + d;
    if (next >= 0 && next < P.sheets) return { destP: P, toSheet: next };
    const id = o.near(P.id, d);
    if (!id) return null;
    const Q = o.pageOf(id);
    if (Q?.page) return { destP: Q, toSheet: d > 0 ? 0 : Math.max(0, (Q.sheets || 1) - 1) };
    return { asyncId: id, d };
  }

  // ---- interactive pointer / touch drag from corners and outer edges + hover corner peek ----
  let drag = null;
  const edgeZone = (box, x, y, rtl) => {
    const inY = y >= -12 && y <= box.h + 12;
    if (!inY) return null;
    const cornerBand = Math.min(130 * box.scale, box.h * 0.28);
    const inCornerY = y >= box.h - cornerBand || y <= cornerBand;
    const edgeW = inCornerY ? Math.min(110 * box.scale, box.leafW * 0.34) : Math.max(44 * box.scale, box.padX + 24 * box.scale);
    if (x >= box.w - edgeW && x <= box.w + 28) return { side: 'right', d: rtl ? -1 : 1, cornerY: y <= box.h / 2 ? 0 : box.h };
    if (x >= -28 && x <= edgeW) return { side: 'left', d: rtl ? 1 : -1, cornerY: y <= box.h / 2 ? 0 : box.h };
    return null;
  };

  function toLeafCoords(box, side, sx, sy) {
    const W = box.leafW;
    if (box.spread) return side === 'right' ? [sx - W, sy] : [W - sx, sy];
    return side === 'right' ? [sx, sy] : [W - sx, sy];
  }

  function clearPeek() {
    if (activeTurn?.mode === 'peek') {
      const t = activeTurn;
      activeTurn = null;
      teardownStage();
    }
  }

  const onPointerDown = (e) => {
    if (dead || !o.turned() || e.button !== 0 || e.target.closest?.(SKIP_TARGET)) return;
    const P = o.active();
    const box = boxOf(P);
    if (!box) return;
    const sr = scroller.getBoundingClientRect();
    const sx = e.clientX - sr.left - box.left;
    const sy = e.clientY - sr.top - box.top;
    const zone = edgeZone(box, sx, sy, o.rtl());
    if (!zone) return;
    const target = resolveTarget(P, zone.d);
    if (!target || target.asyncId) return;
    // Allow drag if pointer starts in the outer paper margin or corner; over inner prose require intentional horizontal drag.
    drag = {
      id: e.pointerId,
      P, target, box, zone,
      startX: e.clientX, startY: e.clientY,
      lastX: e.clientX, lastT: performance.now(), vx: 0,
      started: false,
      turn: null,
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
        if (inward < 4 || Math.abs(dy) > Math.abs(dx) * 1.4) {
          drag = null;
          clearPeek();
          return;
        }
        clearPeek();
        arrive();
        drag.started = true;
        try { scroller.setPointerCapture(e.pointerId); } catch {}
        getSelection()?.removeAllRanges();
        drag.turn = prepareTurn(drag.P, drag.target.destP, o.sheet(), drag.target.toSheet, drag.zone.d, { cornerY: drag.zone.cornerY, mode: 'drag' });
        if (!drag.turn) { drag = null; return; }
        activeTurn = drag.turn;
      }
      e.preventDefault();
      const sr = scroller.getBoundingClientRect();
      const sx = e.clientX - sr.left - drag.box.left;
      const sy = e.clientY - sr.top - drag.box.top;
      const [tx, ty] = toLeafCoords(drag.box, drag.zone.side, sx, sy);
      drag.turn.tx = tx;
      drag.turn.ty = ty;
      renderPose(drag.turn, tx, ty);
      return;
    }

    // Subtle corner-curl invitation when hovering near the bottom corner (mouse only, not reduced motion).
    if (e.pointerType !== 'mouse' || e.buttons || o.calm() || activeTurn?.mode === 'anim' || activeTurn?.mode === 'drag') return;
    if (e.target.closest?.(SKIP_TARGET)) { clearPeek(); return; }
    const P = o.active();
    const box = boxOf(P);
    if (!box) { clearPeek(); return; }
    const sr = scroller.getBoundingClientRect();
    const sx = e.clientX - sr.left - box.left;
    const sy = e.clientY - sr.top - box.top;
    const cSize = Math.min(78 * box.scale, box.leafW * 0.24);
    const bottomCorner = sy >= box.h - cSize && sy <= box.h + 10;
    let side = null;
    if (bottomCorner && sx >= box.w - cSize && sx <= box.w + 18) side = 'right';
    else if (bottomCorner && sx >= -18 && sx <= cSize) side = 'left';
    if (!side) { clearPeek(); return; }
    const d = (side === 'right') !== o.rtl() ? 1 : -1;
    const target = resolveTarget(P, d);
    if (!target || target.asyncId || (!box.spread && d < 0)) { clearPeek(); return; }
    if (activeTurn?.mode === 'peek' && activeTurn.side !== side) clearPeek();
    if (!activeTurn) {
      const turn = prepareTurn(P, target.destP, o.sheet(), target.toSheet, d, { cornerY: box.h, mode: 'peek' });
      if (!turn) return;
      activeTurn = turn;
    }
    const peek = Math.round(28 * box.scale);
    renderPose(activeTurn, box.leafW - peek, box.h - peek * 0.42);
  };

  const endDrag = (e, cancel = false) => {
    if (!drag || e.pointerId !== drag.id) return;
    const cur = drag;
    drag = null;
    try { scroller.releasePointerCapture(e.pointerId); } catch {}
    if (!cur.started || !cur.turn) return;
    const turn = cur.turn;
    const W = turn.box.leafW, H = turn.box.h;
    const progress = clamp((W - turn.tx) / (2 * W), 0, 1);
    const stale = performance.now() - cur.lastT > 90;
    const inwardVel = stale ? 0 : (cur.zone.side === 'right' ? -cur.vx : cur.vx);
    const commit = !cancel && (turn.singleBack
      ? (progress < 0.62 || (inwardVel < -0.55 && progress < 0.86))
      : (progress > 0.38 || (inwardVel > 0.55 && progress > 0.14)));
    const endTx = turn.singleBack ? (commit ? W - 0.5 : -W) : (commit ? -W : W - 0.5);
    const endTy = turn.cornerY;
    const rem = Math.abs(endTx - turn.tx) / (2 * W);
    const duration = Math.round(clamp(130 + rem * 230, 130, 320));
    runArc(turn, { fromTx: turn.tx, fromTy: turn.ty, toTx: endTx, toTy: endTy, lift: 0, duration, commit });
  };

  const onPointerLeave = () => { if (!drag) clearPeek(); };
  const onPointerUp = (e) => endDrag(e, false);
  const onPointerCancel = (e) => endDrag(e, true);

  scroller.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  scroller.addEventListener('pointerleave', onPointerLeave);

  /** Holds the turning leaf statically at normalized progress u in (0, 1) along one turn arc (for inspection/looks). */
  function pose(u, d = 1) {
    const P = o.active();
    if (!P || !o.turned()) return null;
    clearPeek();
    if (u <= 0 || u >= 1) {
      if (activeTurn) finishTurn(activeTurn, u >= 1);
      return null;
    }
    const target = resolveTarget(P, d);
    if (!target || target.asyncId) return null;
    if (!activeTurn || activeTurn.P !== P || activeTurn.d !== d) {
      if (activeTurn) finishTurn(activeTurn, false);
      activeTurn = prepareTurn(P, target.destP, o.sheet(), target.toSheet, d, { mode: 'drag' });
    }
    if (!activeTurn) return null;
    const W = activeTurn.box.leafW, H = activeTurn.box.h;
    const lift = Math.min(H * 0.19, W * 0.30);
    const tx = activeTurn.singleBack ? -W + 2 * W * u : W - 2 * W * u;
    const ty = H - lift * Math.sin(Math.PI * u);
    activeTurn.tx = tx;
    activeTurn.ty = ty;
    return renderPose(activeTurn, tx, ty);
  }

  return {
    animate,
    arrive,
    sync: syncBed,
    invalidate,
    pose,
    get busy() { return !!activeTurn && activeTurn.mode !== 'peek'; },
    destroy() {
      dead = true;
      if (activeTurn) cancelAnimationFrame(activeTurn.frame);
      activeTurn = null;
      drag = null;
      scroller.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      scroller.removeEventListener('pointerleave', onPointerLeave);
      clearStage();
      bed?.remove();
      bed = null;
    },
  };
}
