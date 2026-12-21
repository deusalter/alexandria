// main.js — Relief: the archive as landscape. Camera, semantic zoom, labels, interaction, ambient mode.
import { buildWorld, buildRoutes, buildStrata, KIND, KIND_NAMES, TYPE_NAMES, sampleE } from './layout.js';
import { createRenderer } from './gl.js';
import { createCamera } from './camera.js';
import { createLabels } from './labels.js';
import { fieldBook, quoteFor, lineSample, markSample, PROV_COL } from './text.js';

const A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
// with reduced motion the land does not rise on arrival and a flight is a quarter-second change of place
const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const NMAX = 20000;
const nAsked = parseInt(Q.get('n') || '5000', 10) || 5000;
const PARAM = {
  n: Math.max(500, Math.min(NMAX, nAsked)), capped: nAsked > NMAX, seed: parseInt(Q.get('seed') || '1', 10) || 1,
  zoom: Q.get('zoom'), focus: Q.get('focus'), select: Q.get('select'), ambient: Q.get('ambient') === '1',
  hud: Q.get('hud') === '1', intro: Q.get('intro') !== '0' && !REDUCED && !Q.get('zoom') && !Q.get('focus') && !Q.get('year') && !Q.get('select'),
  decor: Q.get('decor') !== '0', year: Q.get('year') ? +Q.get('year') : null, legend: Q.get('legend') === '1',
};
const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const PROV_WORD = ['a book', 'her hand', 'Claude', 'Codex', 'Antigravity'];
const BONE = [0.955, 0.93, 0.83];
const VERM = [0.80, 0.25, 0.09];
const ROAD = [0.12, 0.15, 0.36];     // the roads between massifs: indigo ink, cased in bone
// the years as rock: 2011 at the foot (oxblood), 2026 at the crowns (bone), every other layer a shade apart
export const STRATA_HEX = ['#4c2433', '#5d2a32', '#70322f', '#823c2b', '#934828', '#a25627', '#ae6529', '#b9762f', '#c28738', '#c99845', '#cfa857', '#d4b66c', '#d9c383', '#dfcf9b', '#e6dab3', '#ede4cb'];
const hexRGB = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
const KIND_STYLE = [0, 1, 2, 3, 4, 5, 6, 7, 8]; // pattern per kind (see gl.js)
const TYPE_SHAPE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const Y0 = 2011, Y1 = 2026;
const fmt = (n) => Math.round(n).toLocaleString('en-GB').replace(/,/g, ' ');

// ------------------------------------------------------------------ state
const S = {
  W: innerWidth, H: innerHeight, dpr: Math.min(devicePixelRatio || 1, 2),
  cx: 0, cy: 0, zoom: 1, logZ: 0, tLogZ: 0, vx: 0, vy: 0, anchor: null, dragging: false, fly: null,
  time: 0, decor: PARAM.decor, hud: PARAM.hud, legend: PARAM.legend, ambient: false,
  hover: -1, hoverMassif: -1, hoverRoute: -1, selected: -1, selMassif: -1,
  year: Y1 + 0.999, yearShown: -1, keys: new Set(), lastInput: 0,
  sun: [0, 0, 1], sunCol: [1, 1, 1], skyCol: [1, 1, 1], exag: 220, dim: 0, focusX: 0, focusY: 0, focusR: 0,
  levelW: [1, 0, 0, 0], I0: 0.05, hach: 0, flat: false, z0: 1,
  vl: 0, vt: 0, vr: 1, vb: 1, vcx: 0, vcy: 0, vw: 1, vh: 1,
  strataCols: new Float32Array(STRATA_HEX.flatMap((h, k) => hexRGB(h).map((v) => v * (k % 2 ? 1.035 : 0.975)))),
};
let W, R, L, C, z0 = 1, lastT = performance.now(), dirty = true, framesSinceBuild = 0;
const clock = () => S.time;

// ------------------------------------------------------------------ boot
async function boot() {
  try { await Promise.all(['600 20px "Cormorant Garamond"', '400 14px "EB Garamond"', 'italic 400 14px "EB Garamond"', '400 11px "IBM Plex Mono"', '500 12px "EB Garamond"'].map((f) => document.fonts.load(f))); } catch (e) { /* fonts are local; proceed */ }
  $('#load-n').textContent = fmt(PARAM.n);
  await new Promise((r) => setTimeout(r, 30));
  const tb = performance.now();
  W = buildWorld(A, { n: PARAM.n, seed: PARAM.seed });
  buildRoutes(W);
  buildStrata(W);
  W.ZS = 0.075 * Math.max(W.land.maxx - W.land.minx, W.land.maxy - W.land.miny);   // how tall the land stands when the eye leans
  prepareYears();
  R = createRenderer(canvas);
  if (!R) { $('#nogl').hidden = false; $('#loading').classList.add('gone'); return; }
  R.upload(W);
  C = createCamera(S, W);
  resize();
  L = createLabels($('#labels'), S); L.reserve('caption', $('#caption'));
  window.__relief = { W, S, R, C, get L() { return L; }, pickAt: (x, y) => pickAt(x, y), toWorld: (x, y) => toWorld(x, y), recP: (i) => recP(i), timings: W.timings, buildMs: performance.now() - tb };
  console.log(`[relief] n=${W.N} edges=${W.E} massifs=${W.C} summits=${W.heads.length} routes=${W.routes.length} lakes=${W.lakes.length} build ${(performance.now() - tb).toFixed(0)} ms`, JSON.stringify(W.timings));
  writeChrome();
  buildLegend();
  buildColumn();
  setView(...farView());
  if (PARAM.year) S.year = Math.max(Y0, Math.min(Y1 + 0.999, PARAM.year + 0.999));
  if (PARAM.intro) { S.introAt = 0; S.year = Y0 - 1; }
  R.splat(S.year); S.yearShown = S.year;
  if (PARAM.zoom || PARAM.focus || PARAM.select) applyViewParams();
  if (PARAM.ambient) startAmbient();
  if (PARAM.capped) flash(`You asked for ${fmt(nAsked)} records; the survey is capped at ${fmt(NMAX)} and shows ${fmt(W.N)}.`, 9);
  $('#loading').classList.add('gone');
  setTimeout(() => $('#loading').remove(), 1400);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ years: what existed when
function prepareYears() {
  // records by year per summit and massif, relations by year per route
  for (const h of W.heads) { h.byYear = new Uint32Array(17); for (const i of h.members) h.byYear[Math.max(0, W.year[i] - Y0) + 1]++; for (let k = 1; k < 17; k++) h.byYear[k] += h.byYear[k - 1]; }
  W.massifYear = W.massifs.map((m) => { const a = new Uint32Array(17); for (let i = 0; i < W.N; i++) if (W.cl[i] === m.c) a[Math.max(0, W.year[i] - Y0) + 1]++; for (let k = 1; k < 17; k++) a[k] += a[k - 1]; return a; });
  for (const r of W.routes) { r.byYear = new Uint32Array(17); for (const e of r.edges) r.byYear[Math.max(W.year[W.src[e]], W.year[W.dst[e]]) - Y0 + 1]++; for (let k = 1; k < 17; k++) r.byYear[k] += r.byYear[k - 1]; }
  W.yearTotals = new Uint32Array(17); for (let i = 0; i < W.N; i++) W.yearTotals[W.year[i] - Y0 + 1]++; for (let k = 1; k < 17; k++) W.yearTotals[k] += W.yearTotals[k - 1];
  // relations per massif
  W.massifRel = W.massifs.map(() => ({ within: 0, out: 0 }));
  for (let e = 0; e < W.E; e++) { const a = W.cl[W.src[e]], b = W.cl[W.dst[e]]; if (a === b) W.massifRel[a].within++; else { W.massifRel[a].out++; W.massifRel[b].out++; } }
  // tracks between summits (aggregated relations between the slopes of two summits)
  const tm = new Map();
  for (let e = 0; e < W.E; e++) {
    let a = W.headIndex[W.head[W.src[e]]], b = W.headIndex[W.head[W.dst[e]]]; if (a === b) continue; if (a > b) { const t = a; a = b; b = t; }
    const k = a * 100000 + b; let t = tm.get(k); if (!t) { t = { a, b, count: 0, kinds: new Uint16Array(9), edges: [] }; tm.set(k, t); } t.count++; t.kinds[W.ek[e]]++; t.edges.push(e);
  }
  W.tracks = [...tm.values()].filter((t) => t.count >= 2).sort((p, q) => q.count - p.count);
  W.tracksOfHead = W.heads.map(() => []); W.tracks.forEach((t, k) => { W.tracksOfHead[t.a].push(k); W.tracksOfHead[t.b].push(k); });
  W.routesOfMassif = W.massifs.map(() => []); W.routes.forEach((r, k) => { W.routesOfMassif[r.a].push(k); W.routesOfMassif[r.b].push(k); });
}
const yIdx = () => Math.max(0, Math.min(16, Math.floor(S.year) - Y0 + 1));

// ------------------------------------------------------------------ camera
// the map is a sheet with a margin: title above, honesty and keys below, the column of years on the right
const MARGIN = { l: 34, t: 58, r: 118, b: 54 };
function resize() {
  S.W = innerWidth; S.H = innerHeight; S.dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(S.W * S.dpr); canvas.height = Math.round(S.H * S.dpr);
  canvas.style.width = S.W + 'px'; canvas.style.height = S.H + 'px';
  S.vl = MARGIN.l; S.vt = MARGIN.t; S.vr = S.W - MARGIN.r; S.vb = S.H - MARGIN.b;
  S.vw = S.vr - S.vl; S.vh = S.vb - S.vt; S.vcx = (S.vl + S.vr) / 2; S.vcy = (S.vt + S.vb) / 2;
  document.documentElement.style.setProperty('--ml', MARGIN.l + 'px'); document.documentElement.style.setProperty('--mt', MARGIN.t + 'px');
  document.documentElement.style.setProperty('--mr', MARGIN.r + 'px'); document.documentElement.style.setProperty('--mb', MARGIN.b + 'px');
  if (W) { const ld = W.land, mg = 40 * W.u; z0 = Math.min(S.vw / (ld.maxx - ld.minx + 2 * mg), S.vh / (ld.maxy - ld.miny + 2 * mg)); S.z0 = z0; }
  dirty = true;
}
addEventListener('resize', () => { const rel = rel_(); resize(); setZoom(z0 * 2 ** rel); if (W) { buildColumn(); colGeom.yi = null; } });
const rel_ = () => Math.log2(S.zoom / z0);
const ZMIN = () => z0 * 0.92, ZMAX = () => z0 * 2 ** 5.0;
function farView() { const ld = W.land; return [(ld.minx + ld.maxx) / 2, (ld.miny + ld.maxy) / 2, z0]; }
function setView(x, y, z) { S.cx = x; S.cy = y; setZoom(z); S.vx = S.vy = 0; S.anchor = null; S.fly = null; dirty = true; C && C.update(0); }
function setZoom(z) { S.zoom = Math.max(ZMIN(), Math.min(ZMAX(), z)); S.logZ = S.tLogZ = Math.log(S.zoom); }
// screen ↔ world: through the eye, onto the ground
const toWorld = (sx, sy) => C.toGround(sx, sy);
const zOf = (e) => Math.max(e, W.seaLevel) * W.ZS * C.lift;
const groundE = (x, y) => sampleE(W, x, y);
function toScreen(wx, wy, e) { const p = C.project(wx, wy, zOf(e ?? groundE(wx, wy))); return p[2] > C.near ? p : [-9999, -9999, p[2], 1]; }
const inInner = (sx, sy, m = 0) => sx > S.vl - m && sx < S.vr + m && sy > S.vt - m && sy < S.vb + m;
function clampCam() {
  // the point looked at stays over the land (with a little sea around it)
  const ld = W.land, mg = 60 * W.u;
  if (C.pitch < 0.05) {
    const sh = W.sheet, hw = S.vw / 2 / S.zoom, hh = S.vh / 2 / S.zoom;
    const x0 = sh.minx + hw, x1 = sh.maxx - hw, y0 = sh.miny + hh, y1 = sh.maxy - hh;
    S.cx = x0 > x1 ? (sh.minx + sh.maxx) / 2 : Math.max(x0, Math.min(x1, S.cx));
    S.cy = y0 > y1 ? (sh.miny + sh.maxy) / 2 : Math.max(y0, Math.min(y1, S.cy));
  }
  S.cx = Math.max(ld.minx - mg, Math.min(ld.maxx + mg, S.cx)); S.cy = Math.max(ld.miny - mg, Math.min(ld.maxy + mg, S.cy));
}
function nearestRecord(wx, wy, maxD) {
  let best = -1, bd = maxD * maxD; const yi = Math.floor(S.year);
  W.grid.query(wx - maxD, wy - maxD, wx + maxD, wy + maxD, (i) => { if (W.year[i] > yi) return; const d = (W.x[i] - wx) ** 2 + (W.y[i] - wy) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault(); userInput();
  S.fly = null;
  const dz = -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016);
  S.tLogZ = Math.max(Math.log(ZMIN()), Math.min(Math.log(ZMAX()), S.tLogZ + dz));
  let w = toWorld(e.clientX, e.clientY);
  // zooming in over empty water: the anchor leans toward the nearest records, so you never fall into nothing
  if (dz > 0) {
    const near = nearestRecord(w[0], w[1], 60 / S.zoom);
    if (near < 0) { const r = nearestRecord(w[0], w[1], 900 / S.zoom); if (r >= 0) { w = [w[0] + (W.x[r] - w[0]) * 0.35, w[1] + (W.y[r] - w[1]) * 0.35]; } }
  }
  S.anchor = { sx: e.clientX, sy: e.clientY, w };
}, { passive: false });
let downAt = null, grab = null;
canvas.addEventListener('pointerdown', (e) => { userInput(); S.dragging = true; S.vx = S.vy = 0; S.fly = null; downAt = [e.clientX, e.clientY, performance.now()]; grab = { h: C.zT, w: C.toPlane(e.clientX, e.clientY, C.zT) }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('grab'); });
canvas.addEventListener('pointermove', (e) => {
  userInput(e);
  S.mx = e.clientX; S.my = e.clientY;
  if (!S.dragging) { S.hoverDirty = true; return; }
  // the ground you took hold of stays under the pointer
  const w2 = C.toPlane(e.clientX, e.clientY, grab.h);
  const dx = grab.w[0] - w2[0], dy = grab.w[1] - w2[1];
  S.cx += dx; S.cy += dy; S.anchor = null; C.update(0); clampCam();
  const dt = Math.max(1 / 240, S.frameDt || 1 / 60);
  S.vx += (dx / dt - S.vx) * 0.35; S.vy += (dy / dt - S.vy) * 0.35; dirty = true;
});
canvas.addEventListener('pointerup', (e) => {
  S.dragging = false; canvas.classList.remove('grab'); grab = null;
  if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 5 && performance.now() - downAt[2] < 500) { S.vx = S.vy = 0; clickAt(e.clientX, e.clientY); }
  downAt = null;
});
canvas.addEventListener('pointerleave', () => { S.mx = S.my = undefined; S.hoverDirty = true; });

function updateCamera(dt) {
  if (S.fly) {
    const f = S.fly; f.t = Math.min(1, f.t + dt / f.T); const t = f.t, e = t * t * t * (t * (6 * t - 15) + 10);
    const p = f.path.at(e); S.cx = p.x; S.cy = p.y; S.zoom = S.vw / p.w; S.logZ = S.tLogZ = Math.log(S.zoom);
    if (f.t >= 1) { S.fly = null; f.done && f.done(); }
    dirty = true; C.update(dt); return;
  }
  const k = 1 - Math.exp(-dt / 0.11);
  if (Math.abs(S.tLogZ - S.logZ) > 1e-5) {
    S.logZ += (S.tLogZ - S.logZ) * k; S.zoom = Math.exp(S.logZ); dirty = true;
    if (S.anchor) { C.update(0); const w2 = C.toGround(S.anchor.sx, S.anchor.sy); S.cx += S.anchor.w[0] - w2[0]; S.cy += S.anchor.w[1] - w2[1]; }
  } else S.anchor = null;
  if (!S.dragging && (Math.abs(S.vx) + Math.abs(S.vy)) * S.zoom > 0.5) { S.cx += S.vx * dt; S.cy += S.vy * dt; const d = Math.exp(-dt / 0.32); S.vx *= d; S.vy *= d; dirty = true; }
  let kx = 0, ky = 0; if (S.keys.has('ArrowLeft')) kx--; if (S.keys.has('ArrowRight')) kx++; if (S.keys.has('ArrowUp')) ky--; if (S.keys.has('ArrowDown')) ky++;
  if (kx || ky) { S.cx += kx * dt * 620 / S.zoom; S.cy += ky * dt * 620 / S.zoom; dirty = true; }
  if (!S.ambient) clampCam();
  C.update(dt);
}
function flyTo(x, y, z, opts = {}) {
  z = Math.max(ZMIN(), Math.min(ZMAX(), z));
  const a = { x: S.cx, y: S.cy, w: S.vw / S.zoom }, b = { x, y, w: S.vw / z };
  const path = vanWijk(a, b, opts.rho || 1.25);
  S.fly = { path, t: 0, T: REDUCED ? 0.25 : (opts.T || Math.max(0.9, Math.min(4.5, path.length * 0.62 * (opts.slow || 1)))), done: opts.done };
  S.anchor = null; S.vx = S.vy = 0;
}
function vanWijk(a, b, rho) {
  const rho2 = rho * rho, rho4 = rho2 * rho2, dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  if (d2 < 1e-9) { const S0 = Math.log(b.w / a.w) / rho; return { length: Math.abs(S0), at: (t) => ({ x: a.x, y: a.y, w: a.w * Math.exp(rho * t * S0) }) }; }
  const d1 = Math.sqrt(d2), b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), S0 = (r1 - r0) / rho;
  return { length: Math.abs(S0), at: (t) => { const s = t * S0, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; } };
}
const MID_REL = 1.95, NEAR_REL = 4.4;
function flyToMassif(c, rel = MID_REL) { const m = W.massifs[c]; const R0 = W.R[c]; const z = Math.min(z0 * 2 ** rel, Math.min(S.W, S.H) * 0.42 / R0 * 1.0 + 0); flyTo(m.top.px, m.top.py, Math.max(z0 * 2 ** 1.2, z)); }
function flyToNode(i, rel = NEAR_REL, opts) { flyTo(W.x[i], W.y[i], Math.max(S.zoom, z0 * 2 ** rel), opts); }

// ------------------------------------------------------------------ semantic zoom
function bands() {
  const r = rel_();
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  S.rel = r;
  S.wFar = 1 - ss(0.75, 1.55, r);
  S.wMid = ss(0.75, 1.55, r) * (1 - ss(3.0, 3.7, r));
  S.wNear = ss(3.0, 3.7, r);
  S.levelW = [1, 0.55 + 0.45 * ss(0.35, 1.2, r), ss(1.6, 2.5, r), 0.6 * ss(3.6, 4.6, r)];
  S.hach = ss(2.6, 3.8, r);
  // the lettering changes register at one point, with a little hysteresis, never half-and-half
  if (S.mode !== 'mid' && r > 1.38) S.mode = 'mid'; else if (S.mode !== 'far' && r < 1.22) S.mode = 'far';
}

// ------------------------------------------------------------------ light: Imhof's — warm sun from the north-west, violet shade (the sun moves only in ambient, as decoration)
function updateLight() {
  let az, alt;
  if (S.decor && S.ambient) { const t = S.time / 200; az = -Math.PI * 0.75 + t * Math.PI * 2; alt = (34 + 16 * Math.sin(S.time / 200 * Math.PI * 2 * 1.5 + 1)) * Math.PI / 180; }
  else { az = -Math.PI * 0.75; alt = 40 * Math.PI / 180; }
  S.sun = [Math.cos(az) * Math.cos(alt), Math.sin(az) * Math.cos(alt), Math.sin(alt)];
  const low = 1 - Math.min(1, (alt * 180 / Math.PI - 18) / 32);
  const warm = S.decor && S.ambient ? low : 0.2;
  S.sunCol = [1.10, 1.03 - 0.06 * warm, 0.88 - 0.14 * warm];
  S.skyCol = [0.50 - 0.04 * warm, 0.46 - 0.04 * warm, 0.66];
}

// ------------------------------------------------------------------ what is drawn (projected here, so lettering, picking and the GPU agree)
const LB = { arr: new Float32Array(14 * 8192), n: 0 };
const MB = { arr: new Float32Array(11 * 8192), n: 0 };
let BIAS = 0;
function projW(x, y, z) { return C.project(x, y, z + BIAS); }
// marks thin out toward the horizon when the eye leans (the near ground is the subject; the far is only where it goes)
const dfade = (zc) => (C.lift > 0.3 ? 1 - C.lift * Math.min(1, Math.max(0, (zc / C.dist - 1.7) / 1.6)) : 1);
const dfac = (zc) => (C.lift > 0.05 ? Math.max(0.6, Math.min(1.45, C.dist / Math.max(zc, 1e-3))) : 1);
function pushSeg(pa, pb, d0, w, style, param, c, a) {
  if (LB.n * 14 + 14 > LB.arr.length) { const n2 = new Float32Array(LB.arr.length * 2); n2.set(LB.arr); LB.arr = n2; }
  const o = LB.n++ * 14; const A_ = LB.arr;
  A_[o] = pa[0]; A_[o + 1] = pa[1]; A_[o + 2] = pb[0]; A_[o + 3] = pb[1]; A_[o + 4] = d0; A_[o + 5] = w * dfac((pa[2] + pb[2]) / 2); A_[o + 6] = style; A_[o + 7] = param;
  A_[o + 8] = c[0]; A_[o + 9] = c[1]; A_[o + 10] = c[2]; A_[o + 11] = a; A_[o + 12] = pa[3]; A_[o + 13] = pb[3];
}
// a polyline over the ground: world points [x, y, z]; segments behind the eye are cut at the near plane
function screenPolyline(pts) {
  const out = []; let prev = null, prevW = null;
  for (const q of pts) {
    const p = projW(q[0], q[1], q[2]);
    if (prev) {
      const nearZ = C.near * 1.05;
      if (prev[2] < nearZ && p[2] < nearZ) { out.push(null); }
      else if (prev[2] < nearZ || p[2] < nearZ) {
        const t = (nearZ - prev[2]) / (p[2] - prev[2]);
        const c = projW(prevW[0] + (q[0] - prevW[0]) * t, prevW[1] + (q[1] - prevW[1]) * t, prevW[2] + (q[2] - prevW[2]) * t);
        if (prev[2] < nearZ) { out.push(null, c, p); } else { out.push(c, null); }
      } else out.push(p);
    } else if (p[2] >= C.near * 1.05) out.push(p); else out.push(null);
    prev = p; prevW = q;
  }
  return out;
}
function pushPolyline(pts, w, style, param, c, a, halo) {
  const sp = screenPolyline(pts);
  const run = (wid, st, col, al) => {
    let d = 0;
    for (let k = 0; k < sp.length - 1; k++) {
      const pa = sp[k], pb = sp[k + 1]; if (!pa || !pb) continue;
      const L0 = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      if (!((pa[0] < -300 && pb[0] < -300) || (pa[0] > S.W + 300 && pb[0] > S.W + 300) || (pa[1] < -300 && pb[1] < -300) || (pa[1] > S.H + 300 && pb[1] > S.H + 300))) pushSeg(pa, pb, d, wid, st, param, col, al);
      d += L0;
    }
  };
  if (halo) run(w + halo, 0, BONE, a * 0.5);
  run(w, style, c, a);
}
function pushMarkP(p, size, shape, c, a, fill, ring = 0) {
  if (p[2] < C.near * 1.05) return;
  if (MB.n * 11 + 11 > MB.arr.length) { const n2 = new Float32Array(MB.arr.length * 2); n2.set(MB.arr); MB.arr = n2; }
  const o = MB.n++ * 11; const A_ = MB.arr;
  A_[o] = p[0]; A_[o + 1] = p[1]; A_[o + 2] = size * dfac(p[2]); A_[o + 3] = shape; A_[o + 4] = c[0]; A_[o + 5] = c[1]; A_[o + 6] = c[2]; A_[o + 7] = a * (ring ? 1 : dfade(p[2])); A_[o + 8] = fill; A_[o + 9] = ring; A_[o + 10] = p[3];
}
const recP = (i) => projW(W.x[i], W.y[i], zOf(W.er[i]));
const groundPts = (pts2) => pts2.map((p) => [p[0], p[1], zOf(groundE(p[0], p[1]))]);
// an individual relation drawn as a track: gentle curve, pattern by kind, colour and hollowness by hand
function edgeCurve(e) {
  const a = W.src[e], b = W.dst[e]; const ax = W.x[a], ay = W.y[a], bx = W.x[b], by = W.y[b];
  const dx = bx - ax, dy = by - ay, L0 = Math.hypot(dx, dy) || 1; const bend = 0.12 * (((e * 2654435761) >>> 0) % 2 ? 1 : -1);
  const mx = (ax + bx) / 2 - dy * bend, my = (ay + by) / 2 + dx * bend;
  const n = Math.max(3, Math.min(24, Math.ceil(L0 * S.zoom / 22))); const pts = [];
  // in the oblique view a long relation arcs a little above the land, so it reads as a thread between two places, not a road
  const lift = C.lift * Math.min(L0 * 0.08, W.ZS * 0.25);
  for (let k = 0; k <= n; k++) { const t = k / n, s = 1 - t; const x = s * s * ax + 2 * s * t * mx + t * t * bx, y = s * s * ay + 2 * s * t * my + t * t * by; const ze = k === 0 ? zOf(W.er[a]) : k === n ? zOf(W.er[b]) : zOf(groundE(x, y)); pts.push([x, y, ze + lift * 4 * s * t]); }
  return pts;
}
function pushEdge(e, alpha, wBoost = 0) {
  const kind = W.ek[e], pv = W.ep[e];
  const agent = pv >= 2;
  const w = (kind === KIND.bridges ? 2.0 : kind === KIND.contains || kind === KIND.wrote ? 1.9 : 1.6) + wBoost;
  let style = KIND_STYLE[kind];
  if (agent && kind !== KIND.inferred && kind !== KIND.bridges) style += 20;
  const width = agent && kind !== KIND.inferred ? w + 1.4 : w;
  pushPolyline(edgeCurve(e), width, style, W.conf[e], PROV_COL[pv], alpha, 1.8);
}

function buildScene() {
  LB.n = 0; MB.n = 0;
  BIAS = C.dist * 0.0025 + W.ZS * C.lift * 0.002;
  const yi = Math.floor(S.year), yk = yIdx();
  const [vx0, vy0, vx1, vy1] = C.footprint();
  S.foot = [vx0, vy0, vx1, vy1];
  const inView = (x, y, e) => { const p = toScreen(x, y, e); return inInner(p[0], p[1], 40); };
  const focusMassif = S.hoverMassif >= 0 ? S.hoverMassif : S.selMassif;
  const sel = S.selected, hov = S.hover;
  const nodeFocus = sel >= 0 ? sel : hov;

  // ---- routes between massifs (aggregated relations, over real passes)
  const routeA = Math.max(0.0, 1 - 0.55 * S.wNear);
  if (routeA > 0.01) {
    const order = W.routes.map((r, k) => k).filter((k) => W.routes[k].byYear[yk] > 0);
    const topK = new Set(order.slice().sort((p, q) => W.routes[q].byYear[yk] - W.routes[p].byYear[yk]).slice(0, S.wMid > 0.5 ? 60 : 30));
    const isHot = (k) => S.hoverRoute === k || (S.ambient && S.amb && S.amb.route === k);
    order.sort((p, q) => isHot(p) - isHot(q));
    for (const k of order) {
      const r = W.routes[k];
      const mine = focusMassif >= 0 && (r.a === focusMassif || r.b === focusMassif);
      const hot = isHot(k);
      if (!topK.has(k) && !mine && !hot) continue;
      const cnt = r.byYear[yk];
      let a = routeA * (focusMassif >= 0 && !mine ? 0.28 : 1) * (nodeFocus >= 0 ? 0.35 : 1) * (S.ambient && S.amb && S.amb.route >= 0 ? 0.3 : 1);
      if (hot) a = 1;
      const w = (0.8 + 0.85 * Math.log2(1 + cnt)) * (1 - 0.3 * S.wMid - 0.3 * S.wNear) * (hot ? (S.ambient ? 1.7 : 1.25) : 1);
      if (!r.p3 || r.p3lift !== C.lift) { r.p3 = r.pts.map((p, q) => [p[0], p[1], zOf(r.pe[q])]); r.p3lift = C.lift; }
      pushPolyline(r.p3, w + 2.6, 0, 0, BONE, a * 0.9, 0);
      pushPolyline(r.p3, w, r.kinds[KIND.bridges] >= 2 || r.kinds[KIND.bridges] / r.count > 0.12 ? 8 : 0, 0, ROAD, a, 0);
    }
  }
  // ---- tracks between summits (mid): relations between the slopes of two named summits
  if (S.wMid > 0.01 || S.wNear > 0.01) {
    const a0 = S.wMid * (nodeFocus >= 0 ? 0.25 : 1) * (1 - 0.6 * S.wNear) * (S.ambient && S.amb && S.amb.route >= 0 ? 0.35 : 1);
    let drawn = 0; const per = new Map();
    for (const t of W.tracks) {
      if (drawn > 30 || a0 < 0.02) break;
      const ha = W.heads[t.a], hb = W.heads[t.b];
      if (ha.cluster !== hb.cluster) continue;
      if (!inView(W.x[ha.node], W.y[ha.node], W.er[ha.node]) || !inView(W.x[hb.node], W.y[hb.node], W.er[hb.node])) continue;
      if ((per.get(t.a) || 0) >= 2 || (per.get(t.b) || 0) >= 2) continue;
      per.set(t.a, (per.get(t.a) || 0) + 1); per.set(t.b, (per.get(t.b) || 0) + 1);
      const pts = [[W.x[ha.node], W.y[ha.node]], [W.x[hb.node], W.y[hb.node]]];
      const mx = (pts[0][0] + pts[1][0]) / 2, my = (pts[0][1] + pts[1][1]) / 2, dx = pts[1][0] - pts[0][0], dy = pts[1][1] - pts[0][1];
      const c = [mx - dy * 0.08, my + dx * 0.08]; const poly = [];
      for (let q = 0; q <= 14; q++) { const tt = q / 14, s = 1 - tt; poly.push([s * s * pts[0][0] + 2 * s * tt * c[0] + tt * tt * pts[1][0], s * s * pts[0][1] + 2 * s * tt * c[1] + tt * tt * pts[1][1]]); }
      pushPolyline(groundPts(poly), 0.6 + 0.55 * Math.log2(t.count), 0, 0, [0.20, 0.10, 0.08], a0 * 0.75, 1.8);
      drawn++;
    }
  }
  // ---- individual relations (near): both ends in view
  if (S.wNear > 0.01 && nodeFocus < 0) {
    const vis = []; W.grid.query(vx0, vy0, vx1, vy1, (i) => { if (W.year[i] <= yi) { const p = recP(i); if (inInner(p[0], p[1], 10) && p[2] > C.near) vis.push(i); } });
    const inSet = new Uint8Array(W.N); for (const i of vis) inSet[i] = 1;
    const cand = []; const maxL = 0.42 * Math.min(S.vw, S.vh) / S.zoom;
    for (const i of vis) for (let q = W.off[i]; q < W.off[i + 1]; q++) { const j = W.adj[q]; if (j < i || !inSet[j]) continue; if (W.head[i] === j || W.head[j] === i) continue; const L0 = Math.hypot(W.x[j] - W.x[i], W.y[j] - W.y[i]); if (L0 > maxL) continue; cand.push([W.adjE[q], L0]); }
    cand.sort((p, q) => p[1] - q[1]);
    for (const [e] of cand.slice(0, 120)) pushEdge(e, S.wNear * 0.92);
  }
  // ---- the held or hovered record: at most 40 relations, the most telling first; those leaving the sheet are gathered at its edge
  S.ports = [];
  if (nodeFocus >= 0) {
    const list = relationsOf(nodeFocus).slice(0, 40);
    for (const [j, e] of list) pushEdge(e, 1, 0.4);
    S.drawnRel = list.length;
    gatherPorts(nodeFocus, list);
  }

  // ---- marks
  const markA = Math.max(S.wMid * 0.55, S.wNear);
  if (markA > 0.02) {
    W.grid.query(vx0, vy0, vx1, vy1, (i) => {
      if (W.year[i] > yi) return;
      const p = recP(i); if (!inInner(p[0], p[1], 20)) return;
      const isHead = W.head[i] === i;
      const near = S.wNear;
      const sz = (4.2 + 5.5 * Math.sqrt(W.deg[i] / 40)) * (0.55 + 0.45 * (1 - near)) + near * (8.5 + 6 * Math.sqrt(W.deg[i] / 40)) + (isHead ? 2 : 0);
      let a = isHead ? Math.max(S.wMid, near) : (S.wMid * (0.35 + 0.65 * Math.min(1, W.deg[i] / 30)) + near);
      if (nodeFocus >= 0 && i !== nodeFocus && !S.neigh.has(i)) a *= 0.45;
      const shape = near > 0.3 || isHead ? TYPE_SHAPE[W.type[i]] : 11;
      pushMarkP(p, Math.min(19, sz), shape, PROV_COL[W.prov[i]], Math.min(1, a), W.real[i], i === sel ? 1 : 0);
    });
  }
  // summits: a triangle on each true summit
  const INK = [0.13, 0.07, 0.06];
  for (const m of W.massifs) {
    if (W.massifYear[m.c][yk] === 0) continue;
    const t = m.top; const p = projW(t.px, t.py, zOf(t.e)); if (!inInner(p[0], p[1], 30)) continue;
    pushMarkP(p, 11 + 2 * S.wFar, 10, INK, 1, 1);
  }
  if (S.wMid + S.wNear > 0.02) for (const h of W.heads) {
    if (!h.peak || W.massifs[h.cluster].top === h || h.byYear[yk] === 0) continue;
    const p = projW(h.px, h.py, zOf(h.e)); if (!inInner(p[0], p[1], 30)) continue;
    pushMarkP(p, 9, 10, INK, Math.min(1, S.wMid + S.wNear), 1);
  }
  // decoration: the traveller in ambient mode
  if (S.decor && S.ambient && S.amb && S.amb.traveller) { const tv = S.amb.traveller; const p = projW(tv[0], tv[1], zOf(groundE(tv[0], tv[1]))); const pulse = 0.5 + 0.5 * Math.sin(S.time * 2.2); pushMarkP(p, 40 + 14 * pulse, 11, [0.98, 0.95, 0.86], 0.18, 0); pushMarkP(p, 21, 11, [0.98, 0.95, 0.86], 1, 0); pushMarkP(p, 12, 11, [0.12, 0.08, 0.05], 1, 0); }
  if (S.ambient && S.amb && S.amb.pinned >= 0 && S.amb.act === 'arrived') { const i = S.amb.pinned; pushMarkP(recP(i), 14, TYPE_SHAPE[W.type[i]], PROV_COL[W.prov[i]], 1, W.real[i], 1); }
  R.setLines(LB.arr, LB.n); R.setMarks(MB.arr, MB.n);
}
// relations whose far end is off the sheet: one port per destination massif, where they cross the neatline
function gatherPorts(f, list) {
  const pf = recP(f); const groups = new Map();
  if (pf[2] < C.near) return;
  for (const [j] of list) {
    const pj = recP(j);
    if (pj[2] > C.near && inInner(pj[0], pj[1], -6)) continue;
    // direction from the held record toward the other end, on screen (behind the eye: its ground direction)
    let dx = pj[0] - pf[0], dy = pj[1] - pf[1];
    if (pj[2] <= C.near) { const q = projW(W.x[f] + (W.x[j] - W.x[f]) * 0.02, W.y[f] + (W.y[j] - W.y[f]) * 0.02, zOf(W.er[f])); dx = q[0] - pf[0]; dy = q[1] - pf[1]; }
    const L0 = Math.hypot(dx, dy) || 1; dx /= L0; dy /= L0;
    // where the ray leaves the inner sheet
    const m = 10; let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (S.vr - m - pf[0]) / dx); if (dx < -1e-6) t = Math.min(t, (S.vl + m - pf[0]) / dx);
    if (dy > 1e-6) t = Math.min(t, (S.vb - m - pf[1]) / dy); if (dy < -1e-6) t = Math.min(t, (S.vt + m - pf[1]) / dy);
    if (!isFinite(t) || t < 0) continue;
    const c = W.cl[j]; let g = groups.get(c); if (!g) { g = { c, n: 0, x: 0, y: 0, real: 0 }; groups.set(c, g); }
    g.n++; g.x += pf[0] + dx * t; g.y += pf[1] + dy * t; g.real += W.real[j];
  }
  for (const g of groups.values()) { g.x /= g.n; g.y /= g.n; S.ports.push(g); }
}

// relations of a record, most telling first: discoveries, then other massifs, then agent inferences, then by the other's weight
function relationsOf(i) {
  const out = [];
  for (let q = W.off[i]; q < W.off[i + 1]; q++) out.push([W.adj[q], W.adjE[q]]);
  const score = ([j, e]) => (W.ek[e] === KIND.bridges ? 1e6 : 0) + (W.cl[j] !== W.cl[i] ? 1e5 : 0) + (W.real[j] ? 5e4 : 0) + (W.ek[e] === KIND.inferred ? 2e4 : 0) + W.deg[j];
  return out.sort((p, q) => score(q) - score(p));
}

// ------------------------------------------------------------------ picking and hover
function pickAt(sx, sy) {
  if (!inInner(sx, sy)) return {};
  const [wx, wy] = toWorld(sx, sy);
  const pz = projW(wx, wy, zOf(groundE(wx, wy)));
  const sc = Math.max(1e-3, C.scaleAt(pz[2]));                 // css px per world unit there
  // records (mid and near): nearest on screen within a few pixels
  if (S.wMid + S.wNear > 0.3) {
    const rpx = S.wNear > 0.3 ? 13 : 9, r = rpx * 2.5 / sc; let best = -1, bd = rpx * rpx; const yi = Math.floor(S.year);
    W.grid.query(wx - r, wy - r, wx + r, wy + r, (i) => { if (W.year[i] > yi) return; if (S.wNear < 0.3 && W.head[i] !== i && W.deg[i] < 8) return; const p = recP(i); const d = (p[0] - sx) ** 2 + (p[1] - sy) ** 2; if (d < bd) { bd = d; best = i; } });
    if (best >= 0) return { node: best };
  }
  // routes (far and mid): within 6 px of a drawn route, on screen
  let br = -1, brd = 6;
  if (S.wNear < 0.5) for (let k = 0; k < W.routes.length; k++) { const r = W.routes[k]; if (!routeVisible(k) || !r.p3) continue; let prev = null; for (const q of r.p3) { const p = projW(q[0], q[1], q[2]); if (prev && p[2] > C.near && prev[2] > C.near) { const d = segDist(sx, sy, prev, p); if (d < brd) { brd = d; br = k; } } prev = p; } }
  if (br >= 0) return { route: br };
  // massifs: the land you are over
  const i = nearestRecord(wx, wy, Math.min(220 / sc, 80));
  if (i >= 0 && S.wNear < 0.5) return { massif: W.cl[i] };
  return {};
}
function routeVisible(k) { return W.routes[k].byYear[yIdx()] > 0 && (S.routeTop ? S.routeTop.has(k) : true); }
function segDist(px, py, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1]; const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); }
function updateHover() {
  if (!S.hoverDirty) return; S.hoverDirty = false;
  if (S.mx === undefined || S.dragging || S.ambient) { setHover({}); return; }
  setHover(pickAt(S.mx, S.my));
}
function setHover(p) {
  const n = p.node ?? -1, m = p.massif ?? -1, r = p.route ?? -1;
  if (n === S.hover && m === S.hoverMassif && r === S.hoverRoute) return;
  S.hover = n; S.hoverMassif = m; S.hoverRoute = r; dirty = true;
  computeNeigh();
  canvas.style.cursor = n >= 0 || m >= 0 || r >= 0 ? 'pointer' : '';
  const tip = $('#tip');
  if (r >= 0) { tip.innerHTML = routeTip(W.routes[r]); tip.classList.add('on'); }
  else if (m >= 0) { tip.innerHTML = massifTip(m); tip.classList.add('on'); }
  else if (n >= 0 && S.selected < 0) { tip.innerHTML = nodeTip(n); tip.classList.add('on'); }
  else tip.classList.remove('on');
}
function computeNeigh() {
  const f = S.selected >= 0 ? S.selected : S.hover; S.neigh = new Set();
  if (f >= 0) for (const [j] of relationsOf(f).slice(0, 40)) S.neigh.add(j);
}
S.neigh = new Set();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function kindsLine(kinds, max = 4) { return [...kinds].map((c, k) => [c, k]).filter(([c]) => c > 0).sort((a, b) => b[0] - a[0]).slice(0, max).map(([c, k]) => `${fmt(c)} ${KIND_NAMES[k]}`).join(' · '); }
function routeTip(r) {
  const yk = yIdx(); const ma = W.massifs[r.a], mb = W.massifs[r.b];
  return `<b>${esc(ma.name)}</b> <i>to</i> <b>${esc(mb.name)}</b><span>${fmt(r.byYear[yk])} relations cross between them${r.pass ? ', over a pass at ' + Math.round(r.pass.e * 1000) : ''}</span><span class="k">${kindsLine(r.kinds)}${r.kinds[KIND.bridges] ? '' : ''}</span>`;
}
function massifTip(c) {
  const m = W.massifs[c], yk = yIdx(), rel = W.massifRel[c];
  return `<b>${esc(m.name)}</b><span>${fmt(W.massifYear[c][yk])} records · ${fmt(rel.within)} relations within, ${fmt(rel.out)} to other massifs</span><span class="k">${W.headsOf[c].filter((h) => h.peak).length} summits · click to walk in</span>`;
}
function nodeTip(i) {
  const n = W.g.nodes[i];
  return `<b class="${W.prov[i] >= 2 ? 'agent' : W.prov[i] === 1 ? 'human' : ''}">${esc(n.label)}</b><span>${TYPE_NAMES[W.type[i]]} · ${PROV_WORD[W.prov[i]]} · ${n.year} · ${fmt(W.deg[i])} relations</span><span class="k">${W.real[i] ? 'a real record — click to read it' : 'a generated record (plausible, not true)'}</span>`;
}

function clickAt(sx, sy) {
  const p = pickAt(sx, sy);
  if (p.node !== undefined) { select(p.node, false); return; }
  if (p.route !== undefined) { const r = W.routes[p.route]; if (r.pass) flyTo(r.pass.x, r.pass.y, Math.max(S.zoom, z0 * 2 ** 1.6)); return; }
  if (p.massif !== undefined) { if (S.wMid > 0.5 || S.wNear > 0.5) return; flyToMassif(p.massif); return; }
  if (S.selected >= 0) deselect();
}
function select(i, fly) {
  S.selected = i; S.selMassif = -1; computeNeigh(); dirty = true;
  $('#tip').classList.remove('on');
  openBook(i);
  if (fly) { const v = selectView(i); flyTo(v[0], v[1], v[2]); }
  S.focusX = W.x[i]; S.focusY = W.y[i];
}
// frame a selection: close enough to read its neighbours, far enough that most of its drawn relations end on screen; the field book takes the right side
function selectView(i) {
  const rel = relationsOf(i).slice(0, 40).map(([j]) => [Math.hypot(W.x[j] - W.x[i], W.y[j] - W.y[i]), j]).sort((p, q) => p[0] - q[0]);
  const keep = rel.slice(0, Math.max(1, Math.ceil(rel.length * 0.85)));
  let x0 = W.x[i], x1 = x0, y0 = W.y[i], y1 = y0;
  for (const [, j] of keep) { x0 = Math.min(x0, W.x[j]); x1 = Math.max(x1, W.x[j]); y0 = Math.min(y0, W.y[j]); y1 = Math.max(y1, W.y[j]); }
  const bookW = S.W > 900 ? 450 : 0, availW = S.vw - bookW - 140, availH = S.vh - 260;
  const z = Math.max(z0 * 2 ** 1.0, Math.min(z0 * 2 ** (NEAR_REL - 0.3), availW / Math.max(x1 - x0, 1), availH / Math.max(y1 - y0, 1)));
  let cx = (x0 + x1) / 2 + bookW / 2 / z, cy = (y0 + y1) / 2 + 10 / z;
  // the held record itself always sits well inside the free part of the screen
  const sx = (W.x[i] - cx) * z + S.vcx, sy = (W.y[i] - cy) * z + S.vcy;
  const tx = Math.max(S.vl + 140, Math.min(S.vr - bookW - 240, sx)), ty = Math.max(S.vt + 140, Math.min(S.vb - 200, sy));
  cx += (sx - tx) / z; cy += (sy - ty) / z;
  return [cx, cy, z];
}
function deselect() { S.selected = -1; computeNeigh(); closeBook(); dirty = true; }

// ------------------------------------------------------------------ the field book (detail)
function openBook(i) {
  const el = $('#book');
  el.innerHTML = fieldBook(W, i, relationsOf(i), { fmt, esc, PROV_WORD });
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
  el.querySelectorAll('[data-j]').forEach((li) => li.addEventListener('click', () => select(+li.dataset.j, true)));
  el.querySelectorAll('[data-m]').forEach((li) => li.addEventListener('click', () => { deselect(); flyToMassif(+li.dataset.m); }));
  L && L.reserve('book', el);
}
function closeBook() { const el = $('#book'); el.classList.remove('on'); L && L.reserve('book', null); setTimeout(() => { if (!el.classList.contains('on')) el.hidden = true; }, 350); }

// ------------------------------------------------------------------ labels for this frame
function labelSet() {
  const out = []; const yk = yIdx();
  const nodeFocus = S.selected >= 0 ? S.selected : S.hover;
  const far = S.mode !== 'mid';
  // seen: not hidden behind a hill, and (when the eye leans) not so far toward the horizon that the lettering would only crowd it
  const seen = (x, y, e) => { const z = zOf(e ?? groundE(x, y)); if (C.lift > 0.3 && projW(x, y, z)[2] / C.dist > 2.6) return false; return C.visible(x, y, z + BIAS); };
  // far: massif names with their spot height (records in the massif)
  if (far) for (const m of W.massifs) {
    const cnt = W.massifYear[m.c][yk]; if (!cnt) continue;
    const big = W.size[m.c];
    const fs = Math.round(Math.max(13, Math.min(26, 8.5 + 2.1 * Math.sqrt(big / 10))));
    out.push({ id: 'm' + m.c, kind: 'massif', x: m.top.px, y: m.top.py, e: m.top.e, html: [esc(m.name), fmt(cnt)], fs, pri: 1e6 + big, alpha: S.selected >= 0 ? 0.85 : 1 });
  }
  // mid and near: each massif's name set across its ground, the summits as works with their counts
  if (!far) {
    const arA = 1 - S.wNear;
    if (arA > 0.03) for (const m of W.massifs) { if (!W.massifYear[m.c][yk]) continue; const x = W.cx[m.c], y = W.cy[m.c] + W.R[m.c] * 0.55; if (!seen(x, y)) continue; out.push({ id: 'a' + m.c, kind: 'area', x, y, html: [esc(m.name)], pri: 1.2e5 + W.size[m.c], alpha: arA }); }
    for (const h of W.heads) {
      const cnt = h.byYear[yk]; if (!cnt) continue;
      const i = h.node; const x = h.peak ? h.px : W.x[i], y = h.peak ? h.py : W.y[i], e = h.peak ? h.e : W.er[i];
      if (!seen(x, y, e)) continue;
      out.push({ id: 'h' + i, kind: 'summit', x, y, e, node: i, peak: h.peak, html: [esc(short(W.g.nodes[i].label, 34)), fmt(cnt)], prov: W.prov[i], pri: 5e5 + cnt, alpha: 1 });
    }
    // passes on the main routes
    if (S.wMid > 0.05 && nodeFocus < 0) for (const k of (S.routeTop || [])) {
      const r = W.routes[k]; if (!r.pass || r.byYear[yk] < 6) continue;
      if (!seen(r.pass.x, r.pass.y, r.pass.e)) continue;
      out.push({ id: 'r' + k, kind: 'pass', x: r.pass.x, y: r.pass.y, e: r.pass.e, html: [fmt(r.byYear[yk])], pri: 3e5 + r.byYear[yk], alpha: 1 });
    }
    for (const lk of W.lakes) {
      if (S.wNear > 0.5 || (S.lakeK ?? 1) < 0.9) break;
      if (!seen(lk.dx, lk.dy, lk.level)) continue;
      out.push({ id: 'l' + lk.id, kind: 'lake', x: lk.dx, y: lk.dy, e: lk.level, html: [lakeName(lk)], pri: 2e5, alpha: 1 });
    }
  }
  // records: near, each set along the contour it lives on, with its own sentence if it has one
  if (S.wNear > 0.05 || nodeFocus >= 0) {
    const [vx0, vy0, vx1, vy1] = S.foot || C.footprint(); const yi = Math.floor(S.year);
    const rec = (i, pri, alpha, focus) => {
      const p = recP(i); if (!inInner(p[0], p[1], -4) || p[2] < C.near) return;
      const depth = p[2] / C.dist; if (!focus && C.lift > 0.3 && depth > 2.1) return;        // lettering stays in the foreground
      if (!seen(W.x[i], W.y[i], W.er[i])) return;
      const n = W.g.nodes[i]; const html = [esc(short(n.label, focus ? 60 : 46))];
      if (S.wNear > 0.5 && W.real[i] && (focus || depth < 1.5)) { const s = sentenceOf(n.ref); const head = n.label.replace(/[…\s]+$/, '').slice(0, 18).toLowerCase(); if (s && !s.toLowerCase().includes(head)) html.push(esc(s)); }
      out.push({ id: 'n' + i, kind: 'record', x: W.x[i], y: W.y[i], e: W.er[i], node: i, html, prov: W.prov[i], real: W.real[i], pri, alpha, focus, rot: S.wNear > 0.5 ? contourAngle(i) : 0 });
    };
    if (S.wNear > 0.05) W.grid.query(vx0, vy0, vx1, vy1, (i) => { if (W.year[i] > yi || W.head[i] === i) return; rec(i, (W.real[i] ? 2e4 : 0) + W.deg[i] * 10 + (S.neigh.has(i) ? 1e5 : 0), S.wNear, false); });
    if (nodeFocus >= 0) {
      for (const j of S.neigh) if (W.head[j] !== j || S.wMid + S.wNear < 0.3) rec(j, 1.5e5 + W.deg[j], 1, false);
      rec(nodeFocus, 9e6, 1, true);
    }
  }
  if (S.ambient && amb.act === 'arrived' && amb.pinned >= 0) { const i = amb.pinned; out.push({ id: 'n' + i, kind: 'record', x: W.x[i], y: W.y[i], e: W.er[i], node: i, html: [esc(short(W.g.nodes[i].label, 52))], prov: W.prov[i], real: W.real[i], pri: 9e6, alpha: 1, focus: true }); }
  if (S.selected >= 0) for (const it of out) { if (it.kind === 'massif' || it.node === S.selected) continue; if (S.neigh.has(it.node)) { it.pri *= 4; continue; } it.alpha *= it.kind === 'record' ? 0 : 0.3; }
  // ports: relations leaving the sheet, gathered by where they go
  for (const g of S.ports || []) out.push({ id: 'port' + g.c, kind: 'port', sx: g.x, sy: g.y, html: [esc(W.massifs[g.c].name), fmt(g.n)], pri: 8e6 + g.n, alpha: 1, side: g.x > S.vr - 30 ? 'r' : g.x < S.vl + 30 ? 'l' : g.y < S.vt + 30 ? 't' : 'b' });
  return out;
}
// the direction of the contour through a record, on screen (radians; kept within ±38° so it stays readable)
function contourAngle(i) {
  const x = W.x[i], y = W.y[i], h = 2 * W.u;
  const gx = groundE(x + h, y) - groundE(x - h, y), gy = groundE(x, y + h) - groundE(x, y - h);
  const gl = Math.hypot(gx, gy); if (gl < 1e-6) return 0;
  const tx = -gy / gl, ty = gx / gl, d = 6 * W.u;
  const a = toScreen(x - tx * d, y - ty * d), b = toScreen(x + tx * d, y + ty * d);
  let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
  return Math.max(-0.66, Math.min(0.66, ang));
}
// a record's own first sentence (real records only), short enough to set along a slope
const sentCache = new Map();
function sentenceOf(ref) {
  if (sentCache.has(ref)) return sentCache.get(ref);
  let s = null; const q = quoteFor(A, ref);
  if (q) { const t = q.text.replace(/<[^>]+>/g, ''); const m = t.match(/^(.{20,86}?[.!?;:])(\s|$)/); s = m ? m[1] : (t.length > 80 ? t.slice(0, 78).replace(/\s+\S*$/, '') + '…' : t); s = '“' + s + '”'; }
  sentCache.set(ref, s); return s;
}
// the routes on screen, as points every few pixels: lettering keeps off them where it can
function routeScreenPoints() {
  const pts = []; if (S.wNear > 0.7) return pts;
  for (const k of (S.routeTop || [])) {
    const r = W.routes[k]; if (!r.p3) continue; let prev = null;
    for (const q of r.p3) {
      const p = projW(q[0], q[1], q[2]);
      if (prev && p[2] > C.near && prev[2] > C.near) { const n = Math.max(1, Math.ceil(Math.hypot(p[0] - prev[0], p[1] - prev[1]) / 6)); for (let s = 0; s < n; s++) { const x = prev[0] + (p[0] - prev[0]) * s / n, y = prev[1] + (p[1] - prev[1]) * s / n; if (x > -10 && y > -10 && x < S.W + 10 && y < S.H + 10) pts.push(x, y); } }
      prev = p;
    }
  }
  return pts;
}
function lakeName(lk) { const a = W.massifs[lk.between[0]].name, b = W.massifs[lk.between[1]].name; return `the water between ${a} and ${b}`; }
const short = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/[\s,·—-]+\S*$/, '') + '…' : s);

// ------------------------------------------------------------------ chrome
function writeChrome() {
  const st = W.g.stats;
  $('#t-sub').textContent = `${fmt(W.N)} records · ${fmt(W.E)} relations · ${W.C} massifs`;
  $('#honesty').innerHTML = 'Every height is a count of records and every layer of rock the year they were laid down; every line that ends on a mark is a relation someone made — the moving light, the grain, the air and the traveller are the surveyor’s hand, and <b>D</b> takes them away.';
}
function buildLegend() {
  const el = $('#legend');
  const sample = (k, pv) => lineSample(k, pv);
  const kinds = KIND_NAMES.map((k, i) => `<div class="row">${sample(i, i === KIND.inferred ? 2 : 1)}<span>${k}</span></div>`).join('');
  el.innerHTML = `
  <h3>How to read the relief</h3>
  <p><b>The rock is the years.</b> Each layer is a year, laid down from 2011 (oxblood, at the foot of every slope) to 2026 (bone, on the crowns). Ground of a given height takes the colour of the year in which its massif first stood that high: an old massif is banded all the way up, a young one is young to its foot, and a steep face with many bands grew through many years.</p>
  <div class="strata">${STRATA_HEX.map((h) => `<i style="background:${h}"></i>`).join('')}</div><div class="sy"><span>2011</span><span>2016</span><span>2021</span><span>2026</span></div>
  <p><b>Height</b> is where the records crowd: every record raises the ground by its relations (1 + ½·relations<sup>0.62</sup>), smoothed over a league, a furlong and a chain. Form lines are equal steps of √height; finer ones, and hachures on steep ground, appear as you come closer. Water lies where records are sparse. Closer still, the eye leans toward the horizon and the land stands up at its true proportions.</p>
  <p><span class="tri">△</span> <b>Spot heights</b> stand on true summits: the number is the records on that summit’s slopes (for a massif, all its records).</p>
  <div class="row">${routeSample()}<span><b>Routes</b> between massifs keep to high ground and cross at real passes; width = relations between them; ticked where a discovery (bridges) crosses.</span></div>
  <div class="row">${trackSample()}<span><b>Tracks</b> between two summits: width = relations between their slopes.</span></div>
  <h4>Relations, close up: pattern is the kind</h4>
  <div class="kinds">${kinds}</div>
  <h4>and colour is the hand</h4>
  <div class="hands">${['book', 'her own', 'Claude', 'Codex', 'Antigravity'].map((n, p) => `<div class="row">${lineSample(KIND.echoes, p)}<span>${n}${p >= 2 ? ' (open stroke)' : ''}</span></div>`).join('')}</div>
  <p class="small">An agent’s line is drawn open, so it reads in grey too; an inference is a chain of rings, sparser as its confidence falls.</p>
  <h4>Survey marks</h4>
  <div class="marks">${TYPE_NAMES.map((t, k) => `<span>${markSample(k, true)}${t}</span>`).join('')}</div>
  <p class="small">${markSample(2, true)} solid: a real record, with text behind it. ${markSample(2, false)} open: generated around the real ones; its name is plausible, not true.</p>
  <h4>Decoration (D)</h4>
  <p class="small">The light that crosses the land in ambient mode, the grain of the cut surface, the glint on the water, the air that pales the distance, the traveller. Nothing decorative is ever drawn as a line between two marks, and no layer or height moves when it goes.</p>
  <h4>Lettering</h4><p class="small">Every name reads the ground beneath it and is set in ink or in light, whichever stands further from it (at least 4.5:1); where neither does, it takes a halo. Relations that leave the sheet are gathered at its edge under the name of the massif they go to.</p>`;
}
function routeSample() { return `<svg class="ls" width="54" height="14"><line x1="3" y1="7" x2="51" y2="7" stroke="#f3eedb" stroke-width="7" stroke-linecap="round"/><line x1="3" y1="7" x2="51" y2="7" stroke="rgb(31,39,92)" stroke-width="4" stroke-linecap="round"/></svg>`; }
function trackSample() { return `<svg class="ls" width="54" height="14"><line x1="3" y1="7" x2="51" y2="7" stroke="#f3eedb" stroke-width="4.5" stroke-linecap="round" opacity=".8"/><line x1="3" y1="7" x2="51" y2="7" stroke="rgb(56,38,23)" stroke-width="2.2" stroke-linecap="round"/></svg>`; }
// ------------------------------------------------------------------ search
let results = [], rSel = 0, sIndex = null;
function openSearch() { const s = $('#search'); s.hidden = false; const inp = $('#search input'); inp.value = ''; renderResults(''); setTimeout(() => inp.focus(), 0); L.reserve('search', s); }
function closeSearch() { $('#search').hidden = true; $('#search input').blur(); L.reserve('search', null); }
function renderResults(q) {
  if (!sIndex) sIndex = W.g.nodes.map((n) => n.label.toLowerCase());
  q = q.trim().toLowerCase(); results = [];
  if (q) {
    for (const m of W.massifs) if (m.name.toLowerCase().includes(q)) results.push({ m: m.c });
    const hits = []; for (let i = 0; i < W.N; i++) { const p = sIndex[i].indexOf(q); if (p >= 0) hits.push([i, (W.real[i] ? 0 : 1e4) + (p === 0 ? 0 : 100) - W.deg[i] * 0.01]); }
    hits.sort((a, b) => a[1] - b[1]); for (const [i] of hits.slice(0, 9)) results.push({ n: i });
  }
  rSel = 0;
  $('#results').innerHTML = results.slice(0, 9).map((r, k) => r.m !== undefined ? `<li class="${k === 0 ? 'sel' : ''}" data-k="${k}"><span class="caps">${esc(W.massifs[r.m].name)}</span> <i>massif · ${fmt(W.size[r.m])} records</i></li>`
    : `<li class="${k === 0 ? 'sel' : ''}" data-k="${k}">${markSample(W.type[r.n], W.real[r.n])} ${esc(short(W.g.nodes[r.n].label, 54))} <i>${esc(W.massifs[W.cl[r.n]].name)}</i></li>`).join('') || (q ? '<li class="none">no place by that name</li>' : '<li class="none">a record, a work, a massif…</li>');
  $('#results').querySelectorAll('li[data-k]').forEach((li) => li.addEventListener('click', () => { rSel = +li.dataset.k; goResult(); }));
}
function goResult() { const r = results[rSel]; if (!r) return; closeSearch(); if (r.m !== undefined) { deselect(); flyToMassif(r.m); } else { select(r.n, true); } }
$('#search input').addEventListener('input', (e) => renderResults(e.target.value));
$('#search input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); goResult(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); rSel = Math.max(0, Math.min(results.length - 1, rSel + (e.key === 'ArrowDown' ? 1 : -1))); $('#results').querySelectorAll('li').forEach((li, k) => li.classList.toggle('sel', k === rSel)); }
  e.stopPropagation();
});

// ------------------------------------------------------------------ keys
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (S.ambient && !PARAM.ambientLock) { stopAmbient(); if (!['a', 'A'].includes(e.key)) return; }
  userInput();
  const k = e.key;
  if (k === '/') { e.preventDefault(); openSearch(); return; }
  if (k === 'Escape') { if (!$('#search').hidden) closeSearch(); else if (S.selected >= 0) deselect(); else if (S.legend) toggleLegend(); else flyTo(...farView()); return; }
  if (k === 'd' || k === 'D') { toggleDecor(); return; }
  if (k === 'l' || k === 'L') { toggleLegend(); return; }
  if (k === 'p' || k === 'P') { S.hud = !S.hud; $('#hud').hidden = !S.hud; return; }
  if (k === 'a' || k === 'A') { if (!S.ambient) startAmbient(); return; }
  if (k === '0' || k === 'Home') { flyTo(...farView()); return; }
  if (k === '+' || k === '=') { zoomBy(0.6); return; }
  if (k === '-' || k === '_') { zoomBy(-0.6); return; }
  if (k === 'Enter' && S.hover >= 0) { select(S.hover, true); return; }
  if (k === 'y' || k === 'Y') { replayYears(); return; }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) { S.keys.add(k); S.fly = null; e.preventDefault(); }
});
addEventListener('keyup', (e) => { S.keys.delete(e.key); });
function zoomBy(d) { S.fly = null; S.tLogZ = Math.max(Math.log(ZMIN()), Math.min(Math.log(ZMAX()), S.tLogZ + d)); S.anchor = { sx: S.vcx, sy: S.vcy, w: toWorld(S.vcx, S.vcy) }; }
function toggleDecor() {
  S.decor = !S.decor; document.body.classList.toggle('nodecor', !S.decor); dirty = true;
  flash(S.decor ? 'Decoration on: the grain of the land, the glint on the water, the air over the distance, and in ambient mode the moving sun and the traveller.' : 'Decoration off: grain, glint, air, moving sun and traveller removed. Not one layer or contour has moved; everything left is data.', 4.5);
}
function toggleLegend() { S.legend = !S.legend; $('#legend').classList.toggle('on', S.legend); L.reserve('legend', S.legend ? $('#legend') : null); }
let flashT = 0;
function flash(msg, secs = 3) { const el = $('#flash'); el.textContent = msg; el.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.remove('on'), secs * 1000); }

// ------------------------------------------------------------------ the years: the land rising as the archive accreted
function replayYears(dur = 22) { S.yearAnim = { from: Y0 - 1, to: Y1 + 0.999, t: 0, T: dur }; }
// the column of years in the right margin: each year a layer of its colour, as thick as the records entered that year
let colGeom = null;
function buildColumn() {
  const st = $('#column .stack'); st.innerHTML = '';
  const H = st.clientHeight, n = Y1 - Y0 + 1, minH = 9;
  const per = []; for (let k = 0; k < n; k++) per.push(W.yearTotals[k + 1] - W.yearTotals[k]);
  const tot = per.reduce((a, b) => a + b, 0) || 1;
  const hs = per.map((c) => minH + (H - n * minH) * c / tot);
  let y = H; const geo = [];
  for (let k = 0; k < n; k++) {
    const top = y - hs[k];
    const b = document.createElement('div'); b.className = 'band'; b.style.top = top + 'px'; b.style.height = hs[k] + 'px'; b.style.background = STRATA_HEX[k];
    b.title = `${Y0 + k}: ${fmt(per[k])} records`; st.appendChild(b);
    geo.push({ k, top, bot: y, el: b, n: per[k] }); y = top;
  }
  // year names beside their layers, nudged apart where layers are thin
  const centers = geo.map((g) => (g.top + g.bot) / 2); const pos = centers.slice();
  for (let it = 0; it < 30; it++) { for (let k = 1; k < n; k++) { const gap = pos[k - 1] - pos[k]; if (gap < 14) { const d = (14 - gap) / 2; pos[k - 1] += d; pos[k] -= d; } } for (let k = 0; k < n; k++) pos[k] = Math.max(6, Math.min(H - 6, pos[k])); }
  geo.forEach((g, k) => { const l = document.createElement('div'); l.className = 'yl'; l.style.top = pos[k] + 'px'; l.textContent = Y0 + k; st.appendChild(l); g.lab = l; });
  const rule = document.createElement('div'); rule.className = 'now-rule'; st.appendChild(rule);
  colGeom = { geo, rule, H };
}
function updateScrub() {
  if (!colGeom) return;
  const yf = Math.max(Y0 - 1, Math.min(Y1 + 0.999, S.year)), k = Math.floor(yf) - Y0, f = yf - Math.floor(yf);
  let yy;
  if (k < 0) yy = colGeom.H; else { const g = colGeom.geo[Math.min(15, k)]; yy = g.bot - (g.bot - g.top) * (k > 15 ? 1 : Math.min(1, f + 0.001)); }
  colGeom.rule.style.top = yy.toFixed(1) + 'px';
  const yi = Math.floor(S.year);
  if (colGeom.yi !== yi) {
    colGeom.yi = yi;
    for (const g of colGeom.geo) { g.el.classList.toggle('future', Y0 + g.k > yi); g.lab.classList.toggle('now', Y0 + g.k === Math.min(Y1, yi)); }
    const yl = Math.max(Y0, Math.min(Y1, yi));
    $('#column .ft').textContent = `${yl} · ${fmt(W.yearTotals[Math.max(0, Math.min(16, yl - Y0 + 1))])} records`;
  }
}
let scrubbing = false;
function scrubTo(e) {
  const r = $('#column .stack').getBoundingClientRect(); const y = e.clientY - r.top;
  let yr = Y0 - 0.6;
  for (const g of colGeom.geo) if (y <= g.bot && y >= g.top) yr = Y0 + g.k + (g.bot - y) / (g.bot - g.top) * 0.999;
  if (y < 0) yr = Y1 + 0.999;
  S.year = Math.min(Y1 + 0.999, yr); S.yearAnim = null; dirty = true;
}
$('#column .stack').addEventListener('pointerdown', (e) => { scrubbing = true; e.currentTarget.setPointerCapture(e.pointerId); scrubTo(e); userInput(); });
$('#column .stack').addEventListener('pointermove', (e) => { if (scrubbing) scrubTo(e); });
$('#column .stack').addEventListener('pointerup', () => { scrubbing = false; });

// ------------------------------------------------------------------ ambient: a day crossing the land, the archive accreting, a traveller on real routes
const amb = { rnd: mulberry(PARAM.seed * 31 + 5) };
function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function startAmbient() {
  S.ambient = true; S.amb = amb; document.body.classList.add('ambient'); deselect(); setHover({});
  amb.started = S.time; amb.act = null; amb.legs = 0; amb.at = amb.at ?? 0; amb.traveller = null; amb.route = -1;
  amb.lastMove = performance.now();
  nextAct();
}
function stopAmbient() {
  if (!S.ambient) return; S.ambient = false; S.amb = null; document.body.classList.remove('ambient'); amb.traveller = null; amb.route = -1; amb.act = null;
  hideCaption(); S.year = Y1 + 0.999; S.yearAnim = null; dirty = true;
  if (S.fly) S.fly = null; S.tLogZ = S.logZ;
}
function userInput(e) {
  if (S.ambient && e && e.type === 'pointermove') { if (performance.now() - amb.lastMove < 600) return; stopAmbient(); return; }
  if (S.ambient && !e) stopAmbient();
}
function nextAct() {
  const a = amb;
  // the order: the land rises once; then journeys along real routes, pulling back to the whole sheet every fourth leg
  if (!a.didYears) { a.didYears = true; return actYears(); }
  if (a.legs > 0 && a.legs % 4 === 0 && !a.justWide) { a.justWide = true; return actWide(); }
  a.justWide = false; a.legs++;
  if (a.legs % 9 === 0) return actYears();
  return actJourney();
}
function actYears() {
  const a = amb; a.act = 'years'; a.route = -1; a.traveller = null;
  // the first rising is brisk (the land should be whole before the first walk); later ones are slow
  const first = !a.yearsRuns; a.yearsRuns = (a.yearsRuns || 0) + 1;
  flyTo(...farView(), { T: first ? 2.5 : 4 });
  S.yearAnim = { from: Y0 - 0.6, to: Y1 + 0.999, t: 0, T: first ? 12 : 28, done: () => { setTimeout(() => S.ambient && a.act === 'years' && nextAct(), first ? 1800 : 5000); } };
  showCaption(`<div class="q">The land as it stood, year by year: every record raises the ground where it is kept.</div><div class="who">2011 to 2026 · ${fmt(W.N)} records</div>`, 9, 3.5);
  a.yearCaps = new Set();
}
function actWide() {
  const a = amb; a.act = 'wide'; a.route = -1; a.traveller = null;
  flyTo(...farView(), { T: 6, done: () => { a.wideUntil = S.time + 12; } });
  const m = W.massifs[Math.floor(a.rnd() * W.C)];
  showCaption(`<div class="q">${esc(A.get(W.g.clusters[m.c].motif)?.gloss || m.name)}</div><div class="who">her gloss on ${esc(m.name)} · ${fmt(W.size[m.c])} records</div>`, 12, 2);
}
function actJourney() {
  const a = amb; a.act = 'journey'; a.pinned = -1;
  // from where we are, along one of this massif's real routes (weighted by its relations)
  const here = a.at ?? W.massifs[0].c;
  const opts = W.routesOfMassif[here].filter((k) => W.routes[k].count >= 3);
  const pool = opts.length ? opts : W.routes.slice(0, 20).map((r, k) => k);
  let tot = 0; for (const k of pool) tot += Math.sqrt(W.routes[k].count) * (k === a.lastRoute ? 0.1 : 1);
  let pick = a.rnd() * tot, k = pool[0]; for (const q of pool) { pick -= Math.sqrt(W.routes[q].count) * (q === a.lastRoute ? 0.1 : 1); if (pick <= 0) { k = q; break; } }
  a.lastRoute = k; a.route = k; dirty = true;
  const r = W.routes[k]; let pts = r.pts; let to = r.b;
  if (r.a !== here && r.b === here) { pts = pts.slice().reverse(); to = r.a; }
  // arc-length table
  const cum = [0]; for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
  a.path = { pts, cum, len: cum[cum.length - 1] }; a.to = to; a.from = r.a === to ? r.b : r.a; a.s = 0; a.passShown = false;
  const z = z0 * 2 ** 1.75;
  flyTo(pts[0][0], pts[0][1], z, { T: 5.5, done: () => { a.walking = true; } });
  a.walking = false; a.traveller = pts[0];
  showCaption(`<div class="q">From ${esc(W.massifs[a.from].name)} toward ${esc(W.massifs[to].name)}</div><div class="who">${fmt(r.count)} relations make this road · ${kindsLine(r.kinds, 3)}</div>`, 9, 1.2);
}
function ambientStep(dt) {
  const a = amb; if (!S.ambient) return;
  if (a.act === 'journey' && a.walking) {
    const speed = 42 * W.u; // chains per second
    a.s = Math.min(a.path.len, a.s + dt * speed);
    const p = pointAt(a.path, a.s); a.traveller = p; dirty = true;
    // the camera follows, a little ahead, breathing slightly
    const ahead = pointAt(a.path, Math.min(a.path.len, a.s + 60 * W.u));
    const tx = p[0] * 0.6 + ahead[0] * 0.4, ty = p[1] * 0.6 + ahead[1] * 0.4;
    const k = 1 - Math.exp(-dt / 1.4); S.cx += (tx - S.cx) * k; S.cy += (ty - S.cy) * k;
    const zt = z0 * 2 ** (1.75 + 0.12 * Math.sin(S.time * 0.07)); S.zoom += (zt - S.zoom) * (1 - Math.exp(-dt / 3)); S.logZ = S.tLogZ = Math.log(S.zoom);
    const r = W.routes[a.route];
    if (!a.passShown && r.pass && a.s > a.path.len * 0.42) {
      a.passShown = true;
      showCaption(`<div class="q">The pass between ${esc(W.massifs[r.a].name)} and ${esc(W.massifs[r.b].name)}</div><div class="who">the lowest ground on the way · ${fmt(r.count)} relations cross here${r.kinds[KIND.bridges] ? ' · ' + r.kinds[KIND.bridges] + ' of them discoveries' : ''}</div>`, 7, 0.6);
    }
    if (a.s >= a.path.len) { a.walking = false; a.at = a.to; arrive(); }
  }
  if (a.act === 'wide' && a.wideUntil && S.time > a.wideUntil) { a.wideUntil = 0; nextAct(); }
  if (a.act === 'arrived' && S.time > a.leaveAt) nextAct();
  // year captions during accretion
  if (a.act === 'years' && S.yearAnim) { const y = Math.floor(S.year); if (y >= Y0 && y <= Y1 && (a.yearsRuns === 1 ? (y - Y0) % 6 === 2 : (y - Y0) % 4 === 1) && !a.yearCaps.has(y)) { a.yearCaps.add(y); yearCaption(y); } }
  // the camera never stops: a slow drift when nothing else moves it
  if (!S.fly && !(a.act === 'journey' && a.walking)) {
    if (!a.base) a.base = { x: S.cx, y: S.cy, t0: S.time };
    const t = S.time - a.base.t0, vw = S.vw / S.zoom;
    S.cx = a.base.x + Math.sin(t * 0.045) * vw * 0.035; S.cy = a.base.y + Math.sin(t * 0.031) * vw * 0.02; dirty = true;
  } else a.base = null;
}
function pointAt(path, s) { const { pts, cum } = path; let q = 1; while (q < cum.length - 1 && cum[q] < s) q++; const t = (s - cum[q - 1]) / Math.max(1e-6, cum[q] - cum[q - 1]); return [pts[q - 1][0] + (pts[q][0] - pts[q - 1][0]) * t, pts[q - 1][1] + (pts[q][1] - pts[q - 1][1]) * t]; }
function arrive() {
  const a = amb; a.act = 'arrived'; a.traveller = null; a.route = -1; dirty = true;
  // a real record from this massif, read aloud quietly
  const c = a.at; const cand = [];
  for (let i = 0; i < W.N; i++) if (W.cl[i] === c && W.real[i]) cand.push(i);
  let q = null, i = -1;
  for (let tries = 0; tries < 12 && !q && cand.length; tries++) { i = cand[Math.floor(a.rnd() * cand.length)]; q = quoteFor(A, W.g.nodes[i].ref); }
  if (q && i >= 0) {
    flyTo(W.x[i], W.y[i], z0 * 2 ** 2.45, { T: 4.5 });
    a.pinned = i;
    showCaption(`<div class="q">${q.text}</div><div class="who">— ${esc(q.who)} · on the slopes of ${esc(W.massifs[c].name)}</div>`, 13, 3.6);
    a.leaveAt = S.time + 19;
  } else a.leaveAt = S.time + 4;
}
function yearCaption(y) {
  const items = A.timeline().filter((t) => t.date.startsWith(String(y)) && t.provenance === 'human');
  let q = null; const start = Math.floor(amb.rnd() * Math.max(1, items.length));
  for (let t = 0; t < items.length && !q; t++) q = quoteFor(A, items[(start + t) % items.length].id);
  let n = 0; for (let i = 0; i < W.N; i++) if (W.year[i] === y) n++;
  // the caption names the layer, not the moment: the land rises on past it, but the year stays where it was laid down
  const ORD = ['lowest', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'top'];
  const k = y - Y0, lay = k === 0 ? 'the lowest layer' : k === 15 ? 'the top layer' : `the ${ORD[k]} layer up`;
  showCaption(`<div class="yr"><i class="sw" style="background:${STRATA_HEX[k]}"></i>${y} <span class="lay">· ${lay}</span></div>` + (q ? `<div class="q">${q.text}</div><div class="who">— ${esc(q.who)}</div>` : `<div class="who">${fmt(n)} records entered that year; none of her own quoted here</div>`), 7.5, 0.2);
}
let capT = 0, capT2 = 0;
function showCaption(html, secs, delay = 0.8) {
  const el = $('#caption'); el.classList.remove('on'); clearTimeout(capT); clearTimeout(capT2);
  capT2 = setTimeout(() => { el.innerHTML = html; el.classList.add('on'); capT = setTimeout(() => el.classList.remove('on'), secs * 1000); }, delay * 1000);
}
function hideCaption() { $('#caption').classList.remove('on'); clearTimeout(capT); clearTimeout(capT2); }

// ------------------------------------------------------------------ view parameters for capture
function applyViewParams() {
  let node = -1, massif = -1; const f = PARAM.focus;
  if (f) {
    const fl = f.toLowerCase();
    node = W.g.nodes.findIndex((n) => n.id === f || n.ref === f);
    if (node < 0) massif = W.massifs.findIndex((m) => m.name.toLowerCase() === fl || W.g.clusters[m.c].motif === f || W.g.clusters[m.c].id === f);
    if (node < 0 && massif < 0) { massif = W.massifs.findIndex((m) => m.name.toLowerCase().includes(fl)); }
    if (node < 0 && massif < 0) node = W.g.nodes.findIndex((n) => n.label.toLowerCase().includes(fl));
  }
  const z = PARAM.zoom;
  if (z === 'far' || (!z && f)) { if (!z && node >= 0) { setView(W.x[node], W.y[node], z0 * 2 ** NEAR_REL); } else if (!z && massif >= 0) { const m = W.massifs[massif]; setView(m.top.px, m.top.py, z0 * 2 ** MID_REL); } else setView(...farView()); }
  else if (z === 'mid') {
    if (node >= 0) setView(W.x[node], W.y[node], z0 * 2 ** MID_REL);
    else { const m = W.massifs[massif >= 0 ? massif : 0]; const zz = Math.max(z0 * 2 ** 1.5, Math.min(z0 * 2 ** 2.5, Math.min(S.W, S.H) * 0.44 / W.R[m.c])); setView(m.top.px, m.top.py, zz); }
  } else if (z === 'near') {
    if (node < 0) { node = W.g.nodes.findIndex((n) => n.ref === 'h-2019-03-17'); }
    if (node < 0 && massif >= 0) node = W.massifs[massif].top.node;
    setView(W.x[node], W.y[node], z0 * 2 ** NEAR_REL);
  }
  if (PARAM.select) { const i = W.g.nodes.findIndex((n) => n.id === PARAM.select || n.ref === PARAM.select); if (i >= 0) { select(i, false); const v = selectView(i); setView(v[0], v[1], v[2]); } }
  clampCam();
}

// ------------------------------------------------------------------ frame
const ft = new Float32Array(240); let fti = 0, hudT = 0, labelT = 0;
function frame(now) {
  const dtRaw = (now - lastT) / 1000; lastT = now; const dt = Math.min(0.05, Math.max(0.0005, dtRaw)); S.frameDt = dt;
  S.time += dt;
  ft[fti++ % 240] = dtRaw * 1000;
  // intro: the land rises from 2011 to today
  if (S.introAt !== undefined && S.introAt !== null) { S.introAt += dt; const t = Math.min(1, S.introAt / 3.0); const e = 1 - (1 - t) ** 2.2; S.year = Y0 - 1 + e * (Y1 + 0.999 - (Y0 - 1)); if (t >= 1) S.introAt = null; dirty = true; }
  if (S.yearAnim) { const y = S.yearAnim; y.t = Math.min(1, y.t + dt / y.T); const t = y.t; S.year = y.from + (y.to - y.from) * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2) ; if (t >= 1) { const d = y.done; S.yearAnim = null; d && d(); } dirty = true; }
  if (Math.abs(S.year - S.yearShown) > 1e-4) { R.splat(S.year); S.yearShown = S.year; dirty = true; }
  // the lakes stand in the basins of the land as it is now; while the years rise they are drained (the land then had other hollows)
  S.lakeK = Math.max(0, Math.min(1, (S.year - (Y1 - 0.4)) / 0.6));
  if (S.ambient) ambientStep(dt);
  updateCamera(dt);
  bands();
  updateLight();
  updateHover();
  // selection: the land beyond the held record recedes
  const dimT = S.selected >= 0 ? 0.32 : 0; S.dim += (dimT - S.dim) * (1 - Math.exp(-dt / 0.25));
  if (S.selected >= 0) { S.focusX = W.x[S.selected]; S.focusY = W.y[S.selected]; S.focusR = 0; }
  // top routes for this year (for picking and pass labels)
  const yk = yIdx();
  if (S.routeTopYear !== yk || S.routeTopMid !== (S.wMid > 0.5)) { S.routeTopYear = yk; S.routeTopMid = S.wMid > 0.5; S.routeTop = new Set(W.routes.map((r, k) => k).filter((k) => W.routes[k].byYear[yk] > 0).sort((p, q) => W.routes[q].byYear[yk] - W.routes[p].byYear[yk]).slice(0, S.wMid > 0.5 ? 60 : 30)); }
  if (dirty || S.ambient || ++framesSinceBuild > 30) { buildScene(); dirty = false; framesSinceBuild = 0; }
  S.exag = 260 * 2 ** (Math.max(0, S.rel - 1) * 0.45);
  S.I0 = 0.04;
  R.draw(S, C);
  // labels: which at ~8 Hz (choosing ink or light from the ground under them), where every frame
  labelT += dt;
  if (labelT > 0.12) { labelT = 0; const pr = R.probe(S, C); L.place(labelSet(), toScreen, routeScreenPoints(), pr); }
  L.position(toScreen);
  updateScrub();
  if (S.hud && (hudT += dt) > 0.25) { hudT = 0; hud(); }
  const tip = $('#tip'); if (tip.classList.contains('on') && S.mx !== undefined) tip.style.transform = `translate(${Math.min(S.W - 340, S.mx + 16)}px, ${Math.min(S.H - 90, S.my + 18)}px)`;
  requestAnimationFrame(frame);
}
function hud() {
  const arr = Array.from(ft).filter((v) => v > 0).sort((a, b) => a - b);
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length, p95 = arr[Math.floor(arr.length * 0.95)] || 0;
  $('#hud').textContent = `frame ${avg.toFixed(2)} ms (p95 ${p95.toFixed(2)})  ·  GPU ${R.timerExt ? R.gpuMs.toFixed(2) + ' ms' : 'n/a'}  ·  ${fmt(W.N)} records, ${fmt(W.E)} relations  ·  ${LB.n} track segments, ${MB.n} marks, ${L.count()} labels (lettering ${L.stats.n}: min ${L.stats.minRatio < 99 ? L.stats.minRatio.toFixed(1) : "–"}:1, haloed ${L.stats.haloed})  ·  ${S.W}×${S.H} @${S.dpr}  ·  zoom ${S.rel.toFixed(2)}`;
}

$('#hud').hidden = !S.hud;
if (S.legend) setTimeout(() => toggleLegend() || toggleLegend(), 0);
boot().catch((e) => { console.error(e); const el = $('#nogl'); el.hidden = false; el.textContent = 'The survey could not be drawn: ' + e.message; });
