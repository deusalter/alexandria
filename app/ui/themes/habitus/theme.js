/* Habitus — theme manifest, morphology engine, and slots. Ported from design/directions/02-tafel. */
import * as kit from '../../js/theme-kit.js';

const TAU = Math.PI * 2, PI = Math.PI;
const NS = 'http://www.w3.org/2000/svg';
const r1 = v => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function hash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = (typeof seed === 'string' ? hash(seed) : seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
};

/* ---------- Lightweight vector drawing accumulator (adapted from 02-tafel/js/morph.js) ---------- */
class Drawing {
  constructor() { this.items = []; this.x0 = 1e9; this.y0 = 1e9; this.x1 = -1e9; this.y1 = -1e9; }
  ext(x, y) { if (x < this.x0) this.x0 = x; if (x > this.x1) this.x1 = x; if (y < this.y0) this.y0 = y; if (y > this.y1) this.y1 = y; }
  add(cls, d) {
    const last = this.items[this.items.length - 1];
    if (last && last.c === cls) last.d.push(d); else this.items.push({ c: cls, d: [d] });
  }
  poly(cls, pts, close) {
    if (pts.length < 2) return;
    let d = 'M' + r1(pts[0][0]) + ' ' + r1(pts[0][1]);
    this.ext(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) { d += 'L' + r1(pts[i][0]) + ' ' + r1(pts[i][1]); this.ext(pts[i][0], pts[i][1]); }
    if (close) d += 'Z';
    this.add(cls, d);
  }
  line(cls, x1, y1, x2, y2) { this.poly(cls, [[x1, y1], [x2, y2]]); }
  circle(cls, x, y, r) {
    this.ext(x - r, y - r); this.ext(x + r, y + r);
    this.add(cls, 'M' + r1(x - r) + ' ' + r1(y) + 'a' + r1(r) + ' ' + r1(r) + ' 0 1 0 ' + r1(2 * r) + ' 0a' + r1(r) + ' ' + r1(r) + ' 0 1 0 ' + r1(-2 * r) + ' 0Z');
  }
  dot(cls, x, y) { this.ext(x, y); this.add(cls, 'M' + r1(x) + ' ' + r1(y) + 'h0'); }
  smooth(cls, pts, close) {
    const n = pts.length; if (n < 3) return this.poly(cls, pts, close);
    const P = i => close ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)];
    let d = 'M' + r1(pts[0][0]) + ' ' + r1(pts[0][1]);
    const last = close ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      d += 'C' + r1(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + r1(p1[1] + (p2[1] - p0[1]) / 6) + ' ' +
        r1(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + r1(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + r1(p2[0]) + ' ' + r1(p2[1]);
    }
    if (close) d += 'Z';
    for (const p of pts) this.ext(p[0], p[1]);
    this.add(cls, d);
  }
  svg(size) {
    const pad = 4;
    const x = this.x0 - pad, y = this.y0 - pad, w = Math.max(1, this.x1 - this.x0 + pad * 2), h = Math.max(1, this.y1 - this.y0 + pad * 2);
    const k = size ? size / Math.max(w, h) : 1;
    const attrs = size ? ` width="${Math.round(w * k)}" height="${Math.round(h * k)}"` : '';
    let inner = '';
    for (const it of this.items) inner += `<path class="${it.c}" d="${it.d.join('')}"/>`;
    return `<svg xmlns="${NS}" class="hb-morph" viewBox="${r1(x)} ${r1(y)} ${r1(w)} ${r1(h)}"${attrs} aria-hidden="true">${inner}</svg>`;
  }
}

const normAng = a => ((a % TAU) + TAU) % TAU;
function inkedAt(ph, complete, gap) {
  if (complete >= 0.995) return true;
  const half = (1 - complete) * PI;
  let d = Math.abs(normAng(ph - gap)); if (d > PI) d = TAU - d;
  return d > half;
}

function blade(D, a, b, w, o) {
  o = o || {};
  if (o.dotted) { D.poly('md', [a, b]); return; }
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  const px = (-dy / L) * w, py = (dx / L) * w;
  if (w < 0.7) D.poly('mk', [a, b]);
  else {
    D.poly('mgk', [[a[0] + px, a[1] + py], [a[0] + dx * 0.55 + px * 0.4, a[1] + dy * 0.55 + py * 0.4], b, [a[0] + dx * 0.55 - px * 0.4, a[1] + dy * 0.55 - py * 0.4], [a[0] - px, a[1] - py]], true);
    D.line('mh', a[0], a[1], a[0] + dx * 0.85, a[1] + dy * 0.85);
  }
  if (o.broken) D.circle('mh', b[0] + (dx / L) * 2.5, b[1] + (dy / L) * 2.5, 1.8);
}

/* ---------- 1. Radiolarian (Spumellaria): novels, travel, history, letters, hypotheses ---------- */
function drawRadiolarian(p) {
  const D = new Drawing(), R = p.R || 28, rnd = rng(p.seed || 1);
  const n = clamp(p.n || 5, 3, 12), shells = clamp(p.shells || 1, 1, 4);
  const complete = p.complete == null ? 1 : clamp(p.complete, 0.05, 1), gap = -0.8;
  const phi0 = -PI / 2 + (p.turn ?? (rnd() - 0.5) * 0.35);
  // Every ray alike, or the longest along one line, or towards three or four sides. The body may be drawn out the same way,
  // and be scalloped, towards its rays or in between them.
  const long = p.spineLen == null ? 16 : p.spineLen, sides = p.sides || 0, along = a => (sides ? Math.pow(Math.abs(Math.cos(sides * (a - phi0) / 2)), 3) : 1);
  const spines = p.spines || Array.from({ length: n }, (_, i) => ({ len: long * lerp(p.rest ?? 1, 1, along(phi0 + (i / n) * TAU)) }));
  const bulge = p.bulge || 0, drawn = sides ? p.drawn || 0 : 0, limb = a => 1 + bulge * Math.cos(n * (a - phi0)) + drawn * Math.cos(sides * (a - phi0)), at = (a, rr) => [Math.cos(a) * rr * limb(a), Math.sin(a) * rr * limb(a)];
  const round = (cls, rr) => (bulge || drawn ? D.smooth(cls, Array.from({ length: 72 }, (_, i) => at((i / 72) * TAU, rr)), true) : D.circle(cls, 0, 0, rr));

  if (p.veil) D.circle('mf', 0, 0, R * 1.22);
  round('mg', R);

  // Tissue stain
  if (p.tissue > 0 || p.alive || p.humanMark) {
    const tr = R * (0.18 + 0.16 * clamp(p.tissue || 0.3, 0, 1));
    D.circle(p.blueTissue && !p.humanMark ? 'mb' : 'mt', 0, 0, tr);
    if (p.alive || p.humanMark) D.circle(p.blueTissue && !p.humanMark ? 'mb2' : 'mt2', 0, 0, tr * 0.44);
  }

  // Inner shells & radial beams
  const core = p.core || 0.64;
  for (let s = shells - 1; s >= 1; s--) round('mh', R * Math.pow(core, s));
  if (shells > 1) {
    const Ri = R * Math.pow(core, shells - 1);
    for (let i = 0; i < spines.length; i++) {
      const a = phi0 + (i / spines.length) * TAU;
      if (!spines[i].dotted) D.poly('mf', [at(a, Ri), at(a, R)]);
    }
  }

  // Concentric lattice pores
  const rings = clamp(p.rings || 3, 2, 5);
  for (let k = 1; k <= rings; k++) {
    const rr = (k / (rings + 0.5)) * R * 0.9;
    const m = n * Math.max(1, Math.round((k * 4) / n));
    const pr = clamp((R / (rings + 1)) * 0.34 * (p.pore || 1), 1.2, 4.2);
    for (let j = 0; j < m; j++) {
      const a = phi0 + ((j + (k % 2) * 0.5 + k * (p.twist || 0)) / m) * TAU;
      if (!inkedAt(a, complete, gap)) continue;
      D.circle(k === rings ? 'mf' : 'mh', ...at(a, rr), pr);
    }
  }

  // Outer limb: observed solid, unread/inferred dotted
  const N = bulge || drawn ? 96 : 64; let run = [], st = null;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * TAU, ink = inkedAt(a, complete, gap), pt = at(a, R);
    if (st !== null && ink !== st) { run.push(pt); D.poly(st ? 'mk' : 'md', run); run = []; }
    st = ink; run.push(pt);
  }
  D.poly(st ? 'mk' : 'md', run);

  // Spines
  for (let i = 0; i < spines.length; i++) {
    const s = spines[i], a = phi0 + (i / spines.length) * TAU;
    const dot = s.dotted || !inkedAt(a, complete, gap);
    const foot = R * limb(a), out = (b, rr) => [Math.cos(b) * rr, Math.sin(b) * rr], tip = foot + s.len, high = s.len > long * 0.7;
    if (p.tips === 'tent') for (const side of [-1, 1]) D.poly(dot ? 'md' : 'mk', [out(a + side * Math.min(0.2, 0.3 * TAU / n), R), out(a, tip)]);
    else blade(D, out(a, foot), out(a, tip), p.ray || 1.6, { dotted: dot, broken: s.broken });
    if (p.tips === 'fork' && high) D.poly(dot ? 'md' : 'mk', [out(a - 4 / tip, tip + 2.6), out(a, tip - 1), out(a + 4 / tip, tip + 2.6)]);
    if (p.tips === 'knob' && high) D.circle(dot ? 'mh' : 'mgk', ...out(a, tip + 1.8), 1.8);
  }
  // The short ones between two rays, the middle one the longest.
  const between = p.bySpines ? p.between || 1 : 0;
  for (let i = 0; i < n; i++) for (let k = 1; k <= between; k++) {
    const a = phi0 + ((i + k / (between + 1)) / n) * TAU, foot = R * limb(a), tip = foot + p.bySpines * Math.sin((k / (between + 1)) * PI);
    D.line(inkedAt(a, complete, gap) ? 'mh' : 'md', Math.cos(a) * foot, Math.sin(a) * foot, Math.cos(a) * tip, Math.sin(a) * tip);
  }
  if (p.broken) {
    const pts = [];
    for (let i = 0; i <= 5; i++) { const t = i / 5, rr = R * (1 - t * 0.78), a = 2.1 + (rnd() - 0.5) * 0.35; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
    D.poly('mgap', pts); D.poly('mk', pts);
  }
  if (p.pin) {
    const L = R * 1.65;
    D.line('mpin', -Math.cos(-0.5) * L, -Math.sin(-0.5) * L, Math.cos(-0.5) * L, Math.sin(-0.5) * L);
    D.circle('mpinh', -Math.cos(-0.5) * L, -Math.sin(-0.5) * L, 2.2);
  }
  return D;
}

/* ---------- 2. Nassellarian: essays, philosophy, theology, criticism ---------- */
function drawNassellarian(p) {
  const D = new Drawing(), segs = clamp(p.segs || 3, 2, 5), n = clamp(p.n || 4, 3, 8);
  const H = p.H || 56, Rmax = p.W || 20, grow = p.grow ?? 0.24, close = p.close || 0, splay = p.splay ?? 1, complete = p.complete == null ? 1 : clamp(p.complete, 0.08, 1);
  const bounds = [0]; let acc = 0; const wts = [];
  for (let i = 0; i < segs; i++) { const w = i === 0 ? 0.55 : 1 + i * grow; wts.push(w); acc += w; }
  let a2 = 0; for (let i = 0; i < segs; i++) { a2 += wts[i]; bounds.push(a2 / acc); }
  const prof = t => {
    let i = 0; while (i < segs - 1 && t > bounds[i + 1]) i++;
    const u = (t - bounds[i]) / (bounds[i + 1] - bounds[i]);
    const base = Rmax * (0.24 + 0.76 * Math.pow((i + 1) / segs, 0.72));
    const prev = i === 0 ? 0 : Rmax * (0.24 + 0.76 * Math.pow(i / segs, 0.72));
    if (i === 0) return base * Math.sqrt(Math.max(0, 1 - Math.pow(1 - u, 2))) + 0.5;
    return (lerp(prev * 0.9, base, Math.pow(u, 0.7)) + Math.sin(u * PI) * 0.14 * base) * (i === segs - 1 ? 1 - close * u * u : 1);
  };
  const foot = prof(1);
  const right = [], left = [];
  for (let i = 0; i <= 24; i++) { const t = i / 24, r = prof(t), y = (t - 0.5) * H; right.push([r, y, t]); left.push([-r, y, t]); }
  D.smooth('mg', right.map(q => [q[0], q[1]]).concat(left.slice().reverse().map(q => [q[0], q[1]])), true);

  if (p.tissue > 0 || p.alive) {
    D.circle('mt', 0, -H * 0.14, Rmax * 0.28);
    if (p.alive) D.circle('mt2', 0, -H * 0.16, Rmax * 0.12);
  }

  // Segment pore rows & strictures
  for (let s = 0; s < segs; s++) {
    const tMid = (bounds[s] + bounds[s + 1]) / 2;
    if (tMid <= complete) {
      const rr = prof(tMid), m = Math.max(3, Math.round(rr / 3.5));
      for (let j = 0; j < m; j++) {
        const x = lerp(-rr * 0.72, rr * 0.72, m === 1 ? 0.5 : j / (m - 1));
        D.circle('mh', x, (tMid - 0.5) * H, 1.8);
      }
    }
    if (s > 0) {
      const y = (bounds[s] - 0.5) * H, rr = prof(bounds[s]);
      D.smooth(bounds[s] <= complete ? 'mk' : 'md', [[-rr, y], [0, y + 2.5], [rr, y]]);
    }
  }

  // Sides (observed solid, unread dotted)
  for (const side of [right, left]) {
    const a = side.filter(q => q[2] <= complete + 0.03), b = side.filter(q => q[2] >= complete - 0.03);
    if (a.length > 1) D.smooth('mk', a.map(q => [q[0], q[1]]));
    if (b.length > 1 && complete < 0.995) D.poly('md', b.map(q => [q[0], q[1]]));
  }
  const yBot = H * 0.5;
  D.smooth(complete >= 0.99 ? 'mk' : 'md', [[-foot, yBot], [0, yBot + 3.5], [foot, yBot]]);

  // Apical horn & feet
  const horn = clamp(p.horn || 14, 5, 24);
  blade(D, [0, -H * 0.5], [horn * (p.lean ?? 0.1), -H * 0.5 - horn], 1.4);
  for (const side of p.horns > 1 ? [-1, 1].slice(0, p.horns - 1) : []) blade(D, [side * prof(0.05) * 0.8, -H * 0.46], [side * (prof(0.05) * 0.8 + horn * 0.55), -H * 0.46 - horn * 0.6], 1);
  const feetLen = clamp(p.feet || 14, 8, 22);
  for (let i = 0; i < n; i++) {
    const f = n === 1 ? 0 : -1 + (2 * i) / (n - 1);
    const bx = f * foot * 0.82;
    D.smooth(complete >= 0.99 ? 'mk' : 'md', [[bx, yBot + 1], [bx + f * feetLen * 0.25 * Math.abs(splay), yBot + feetLen * 0.55], [bx + f * feetLen * 0.55 * splay, yBot + feetLen]]);
  }
  return D;
}

/* ---------- 3. Pennate Diatom: poetry, drama, scripture ---------- */
function drawPennate(p) {
  const D = new Drawing(), L = clamp(p.L || 38, 30, 44), W = clamp(p.W || 9, 6, 13);
  const shape = p.shape || 'navicula', complete = p.complete == null ? 1 : clamp(p.complete, 0.08, 1);
  const half = t => {
    const a = Math.abs(t);
    if (shape === 'pinnularia') return W * Math.pow(1 - Math.pow(a, 5), 0.5);
    if (shape === 'gomphonema') return W * Math.pow(1 - Math.pow(a, 2.4), 0.62) * (1 + 0.26 * t);
    if (shape === 'capitate') return W * (Math.pow(1 - Math.pow(a, 2.2), 0.7) * 0.88 + 0.22 * Math.exp(-Math.pow((a - 0.85) / 0.11, 2)));
    return W * Math.pow(1 - Math.pow(a, 2.1), 0.72);
  };
  const bend = t => (p.bend || 0) * Math.sin(t * PI * 0.5) * (1 - Math.abs(t) * 0.35) + (p.arc || 0) * (0.5 - t * t);   // some are drawn out into an S, some into a crescent
  const right = [], left = [];
  for (let i = 0; i <= 32; i++) { const t = -1 + (2 * i) / 32, h = half(t); right.push([bend(t) + h, t * L, t]); left.push([bend(t) - h, t * L, t]); }
  const outline = right.map(q => [q[0], q[1]]).concat(left.slice().reverse().map(q => [q[0], q[1]]));
  D.smooth('mg', outline, true);

  if (p.tissue > 0 || p.alive) {
    D.circle('mt', 0, 0, W * 0.36);
    if (p.alive) D.circle('mt2', 0, 0, W * 0.17);
  }

  const S = clamp(p.striae || 18, 10, 28), cut = -1 + 2 * complete;
  for (let i = 0; i < S; i++) {
    const t = -0.9 + (1.8 * (i + 0.5)) / S, w = half(t);
    if (w < 1.3 || Math.abs(t) < 0.06) continue;
    for (const sgn of [-1, 1]) {
      const cls = t > cut && complete < 0.995 ? 'md' : 'mh';
      if (cls === 'md' && i % 2 === 1) continue;
      D.line(cls, bend(t) + sgn * w * 0.9, t * L, bend(t) + sgn * w * (p.reach || 0.22), t * L);
    }
  }
  const seam = (from, to) => D.poly('mk', Array.from({ length: 9 }, (_, i) => { const t = lerp(from, to, i / 8); return [bend(t), t * L]; }));
  const eye = p.eye || 0.08; seam(-0.88, -eye); seam(eye, 0.88);
  for (const end of [-1, 1]) for (let i = 0; i < (p.bristles || 0); i++) {   // and some have bristles at both ends
    const a = p.bristles === 1 ? 0 : (i / (p.bristles - 1) - 0.5) * 1.3;
    D.line(end > cut && complete < 0.995 ? 'md' : 'mk', bend(end), end * L, bend(end) + Math.sin(a) * p.bristle, end * (L + Math.cos(a) * p.bristle));
  }
  if (complete >= 0.995) D.smooth('mk', outline, true);
  else {
    const up = q => q[2] <= cut + 0.05, down = q => q[2] >= cut - 0.05, a = right.filter(up), b = right.filter(down);
    if (a.length > 1) D.smooth('mk', left.filter(up).reverse().concat(a.slice(1)));
    if (b.length > 1) D.poly('md', b.concat(left.filter(down).reverse()));
  }
  return D;
}

/* ---------- 4. Centric Diatom: natural history, cartography, art, journal, reference ---------- */
function drawCentric(p) {
  const D = new Drawing(), R = p.R || 28, n = clamp(p.n || 8, 6, 14);
  const complete = p.complete == null ? 1 : clamp(p.complete, 0.08, 1), rIn = R * (p.eye || 0.22), rOut = R * (p.rim || 0.85);
  // Round, or with three, four or five corners: the farther out, the plainer.
  const at = (a, rr) => { const q = rr * (1 + (p.lobe || 0) * (rr / R) * Math.cos((p.corners || 0) * (a + PI / 2))); return [Math.cos(a) * q, Math.sin(a) * q]; };
  const round = (cls, rr) => (p.corners ? D.smooth(cls, Array.from({ length: 40 }, (_, i) => at(i / 40 * TAU, rr)), true) : D.circle(cls, 0, 0, rr));
  const inkSec = i => (i + 0.5) / n <= complete + 1e-6;
  round('mg', R);
  if (p.tissue > 0 || p.alive) {
    D.circle('mt', 0, 0, rIn * 1.15);
    if (p.alive) D.circle('mt2', 0, 0, rIn * 0.52);
  }
  for (let i = 0; i < n; i++) {
    const a0 = -PI / 2 + (i / n) * TAU, a1 = -PI / 2 + ((i + 1) / n) * TAU, ink = inkSec(i);
    D.poly(ink ? 'mh' : 'md', [at(a0, rIn), at(a0, rOut)]);
    for (let k = 1; k <= (p.comb || 0); k++) { const a = lerp(a0, a1, k / (p.comb + 1)); D.poly(ink ? 'mh' : 'md', [at(a, rOut), at(a, R * 0.985)]); }
    if (!ink) continue;
    if (i % 2 === 0) {
      for (let k = 1; k <= 3; k++) {
        const rr = lerp(rIn * 1.2, rOut * 0.92, k / 3.4);
        D.circle('mh', ...at((a0 + a1) / 2, rr), 1.8);
      }
    } else {
      for (let k = 1; k <= 4; k++) {
        const rr = lerp(rIn * 1.15, rOut * 0.94, k / 4.4);
        D.dot('ms', ...at(lerp(a0, a1, 0.35), rr));
        D.dot('ms', ...at(lerp(a0, a1, 0.65), rr));
      }
    }
  }
  round('mh', rIn);
  round('mh', rOut);
  const N = 60; let run = [], st = null;
  for (let i = 0; i <= N; i++) {
    const a = -PI / 2 + (i / N) * TAU, ink = inkSec(Math.min(n - 1, Math.floor((i / N) * n))), pt = at(a, R);
    if (st !== null && ink !== st) { run.push(pt); D.poly(st ? 'mk' : 'md', run); run = []; }
    st = ink; run.push(pt);
  }
  D.poly(st ? 'mk' : 'md', run);
  const procs = clamp(p.processes || 0, 0, 8);
  for (let i = 0; i < procs; i++) {
    const a = -PI / 2 + ((i + 0.5) / procs) * TAU;
    D.circle('mgk', ...at(a, R + 1.5), 2);
  }
  return D;
}

/* ---------- 5. Siphonophore Colony: your manuscripts ---------- */
function drawColony(ms) {
  const D = new Drawing(), chs = ms.chapters || [], N = Math.max(1, chs.length);
  const W = 132, x0 = 18, sag = 11;
  const P = t => [x0 + t * W, Math.sin(t * PI * 1.05 + 0.15) * sag];
  const firstUn = chs.findIndex(c => c.status === 'unwritten');
  const tDot = firstUn < 0 ? 1.02 : firstUn / N;

  // Float & swimming bells
  const f0 = P(0);
  D.circle('mgk', f0[0] - 8, f0[1] - 2, 5.5);
  D.circle('mh', f0[0] - 8, f0[1] - 3, 2.2);
  const bells = clamp((ms.parts ? ms.parts.length : 2) * 2, 2, 6);
  for (let b = 0; b < bells; b++) {
    const bx = f0[0] - 1 + (b / bells) * 14, by = f0[1] + (b % 2 === 0 ? -7 : 7);
    D.circle('mgk', bx, by, 3.2);
  }

  // Double stem (observed) + dotted stem (unwritten)
  const stemPts = (a, b, dy) => {
    const pts = []; for (let i = 0; i <= 16; i++) { const q = P(lerp(a, b, i / 16)); pts.push([q[0], q[1] + dy]); } return pts;
  };
  D.poly('mk', stemPts(0.06, Math.min(1, tDot), -0.9));
  D.poly('mh', stemPts(0.06, Math.min(1, tDot), 0.9));
  if (tDot < 1) D.poly('md', stemPts(Math.max(0.06, tDot), 1, 0));

  // Zooid polyps: one per chapter
  chs.forEach((c, i) => {
    const t = 0.09 + (i / Math.max(1, N - 1)) * 0.91, q = P(t);
    const len = 8 + clamp((c.words || 0) / 260, 0, 18);
    const wid = 2.1;
    const body = [[q[0] - wid, q[1] + 2], [q[0] - wid * 1.15, q[1] + len * 0.65], [q[0], q[1] + len], [q[0] + wid * 1.15, q[1] + len * 0.65], [q[0] + wid, q[1] + 2]];
    if (c.status === 'unwritten') {
      D.poly('md', body, true);
    } else {
      D.line('mf', q[0], q[1] + len, q[0] + Math.sin(i * 1.7) * 3, q[1] + len + 6 + clamp((c.words || 0) / 450, 0, 10));
      D.poly('mgk', body, true);
      if (c.status === 'revised') D.circle('mt', q[0], q[1] + len * 0.45, wid * 0.7);
      if (c.status === 'stalled') {
        D.line('mpin', q[0] - 3.5, q[1] + 4, q[0] + 3.5, q[1] + 6.5);
        D.line('mpin', q[0] - 3.5, q[1] + 6.5, q[0] + 3.5, q[1] + 4);
      }
    }
  });
  return D;
}

/* ---------- Corpus -> specimen SVG cache ---------- */
const RAD = ['novel', 'travel', 'history of science', 'letters'];
const NAS = ['essays', 'philosophy', 'theology', 'criticism'];
const PEN = ['poetry', 'drama', 'scripture'];
const svgCache = new Map();

function daysAgo(iso, todayIso) {
  if (!iso) return 1e5;
  const t = new Date((todayIso || new Date().toLocaleDateString('sv')).slice(0, 10) + 'T12:00:00Z');
  const d = new Date(iso.slice(0, 10) + 'T12:00:00Z');
  return Math.round((t - d) / 864e5);
}

function workSVG(w, todayIso, size) {
  const key = ['w', w.id, size, w.annotationCount, w.lastOpened, w.progress, w.timesRead, w.status].join(':');
  if (svgCache.has(key)) return svgCache.get(key);
  const d = daysAgo(w.lastOpened, todayIso);
  const tissue = clamp(1 - d / 500, 0, 1), alive = d <= 21;
  const ann = Math.sqrt(clamp((w.annotationCount || 0) / 212, 0, 1));
  const seed = hash(w.id);
  const era = w.year < 1500 ? 0 : w.year < 1800 ? 1 : w.year < 1900 ? 2 : 3;
  const fine = clamp(Math.round(Math.log2(Math.max(64, w.pages || 200) / 120)), 0, 3);
  // What every book has: how many parts, and how long. A book of many chapters has many rays, a long one is large.
  // And what is its own: the build, drawn from its name. Two books of one kind are two creatures.
  const own = rng(seed ^ 0x51ab), of = (from, to) => from + own() * (to - from);
  const parts = Math.log2(1 + (kit.chapterCount(w) || (w.motifs || []).length || 1 + seed % 9)), long = clamp(((w.pages || 260) - 90) / 700, 0, 1);

  let D;
  if (RAD.includes(w.kind)) {
    const sides = [0, 2, 2, 3, 4][Math.floor(own() * 5)], out = own(), n = clamp(Math.round(2.4 + parts * 1.15), 3, 12);
    D = drawRadiolarian({
      sides, rest: of(0.1, 0.5), turn: sides ? of(-0.7, 0.7) : of(-0.2, 0.2), drawn: sides && of(0.06, 0.3) / (sides * 0.8 - 0.6),
      tips: ['', 'tent', 'fork', 'knob'][Math.floor(own() * 4)], ray: of(1, 2.8),
      bulge: out < 0.34 ? 0 : (out < 0.67 ? 1 : -1) * Math.min(0.1, of(0.3, 0.55) / n), core: of(0.42, 0.76), pore: of(0.6, 1.25), twist: of(-0.5, 0.5),
      n, shells: clamp(1 + Math.round(long * 2) + (w.timesRead || 0), 1, 4),
      spineLen: 6 + 5 * (1 - long) + 14 * ann, rings: 2 + Math.min(2, fine), complete: w.progress == null ? 1 : w.progress,
      veil: !!w.translator, broken: w.status === 'abandoned', tissue, alive,
      between: 1 + Math.floor(own() * 3), bySpines: ((w.anchorTexts && w.anchorTexts.length) ? 8 : (w.passages && w.passages.length) ? 4 : 0) * of(0.4, 1.2), seed, R: 19 + 9 * long,
    });
  } else if (NAS.includes(w.kind)) {
    D = drawNassellarian({
      segs: clamp(Math.round(1 + long * 3 + seed % 2), 2, 5), n: clamp(Math.round(2 + parts), 3, 8),
      H: of(42, 62), W: of(15, 25), grow: of(-0.08, 0.5), close: own() < 0.4 ? of(0.3, 0.62) : of(0, 0.12), splay: own() < 0.3 ? -of(0.3, 0.9) : of(0.5, 1.9), horns: 1 + Math.floor(own() * 3), lean: of(-0.35, 0.35),
      horn: 6 + 18 * ann, feet: 10 + 3 * (w.timesRead || 0) + 2.5 * own(), complete: w.progress == null ? 1 : w.progress, tissue, alive,
    });
  } else if (PEN.includes(w.kind)) {
    const way = own();
    D = drawPennate({
      striae: clamp(Math.round((w.pages || 120) / 12), 10, 26),
      shape: ['pinnularia', 'capitate', 'navicula', 'gomphonema'][era],
      W: 7 + 4 * long + 0.8 * own() + Math.min(2, (w.timesRead || 0) * 0.9), reach: of(0.12, 0.62), eye: of(0.06, 0.24), L: 34 + 7 * long,
      bend: way > 0.35 && way < 0.68 ? (own() < 0.5 ? -1 : 1) * of(4, 9) : 0, arc: way >= 0.68 ? (own() < 0.5 ? -1 : 1) * of(6, 15) : 0, bristles: Math.floor(own() * 4), bristle: of(4, 11),
      complete: w.progress == null ? 1 : w.progress, tissue, alive,
    });
  } else {
    const corners = [0, 0, 3, 4, 5][Math.floor(own() * 5)];
    D = drawCentric({
      corners, lobe: corners && of(0.6, 1.2) / (corners * corners - 1) * 0.95, eye: of(0.14, 0.36), rim: of(0.74, 0.9), comb: Math.floor(own() * 4),
      n: clamp(2 * Math.round(2 + parts), 6, 14), processes: Math.min(8, w.timesRead || 0),
      complete: w.progress == null ? 1 : w.progress, tissue, alive, R: 20 + 9 * long,
    });
  }
  const out = D.svg(size);
  svgCache.set(key, out);
  return out;
}

function colonySVG(ms, size) {
  const key = 'ms:' + ms.id + ':' + size;
  if (svgCache.has(key)) return svgCache.get(key);
  const out = drawColony(ms).svg(size);
  svgCache.set(key, out);
  return out;
}

/* Deterministic cut-paper edge polygon per slip (from 02-tafel/js/slips.js) */
function cutOf(agent, key) {
  let h = hash(String(key || agent));
  const j = n => { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h % 1000) / 1000 * n).toFixed(1); };
  if (agent === 'codex') {
    const T = 36, top = [];
    for (let i = 0; i <= T; i++) top.push(((i / T) * 100).toFixed(2) + '% ' + (i % 2 ? '0px' : '3.2px'));
    return 'polygon(' + top.join(',') + ', calc(100% - ' + j(1.4) + 'px) calc(100% - ' + j(1.4) + 'px), ' + j(1.8) + 'px 100%)';
  }
  if (agent === 'antigravity') {
    return `polygon(${j(1.4)}px ${j(1.4)}px, calc(100% - 16px) 0px, 100% 16px, calc(100% - ${j(1.4)}px) 100%, 0px calc(100% - ${j(1.4)}px))`;
  }
  return `polygon(${j(2)}px ${j(2.2)}px, calc(54% + ${j(4)}px) ${j(1)}px, 100% ${j(1.5)}px, calc(100% - ${j(2)}px) calc(100% - ${j(1.5)}px), calc(38% - ${j(4)}px) 100%, 0px calc(100% - ${j(2)}px))`;
}

/* ==========================================================================
   THEME MANIFEST & SLOTS
   ========================================================================== */
kit.registerTheme({
  id: 'habitus',
  name: 'Habitus',
  short: 'Habitus',
  origin: '02-tafel',
  tagline: 'Specimen bodies and pinned slips on stone.',
  conditions: ['day', 'night'],
  conditionNames: { day: 'bright field', night: 'dark field' },
  epithets: {
    library: 'Cabinet',
    reader: 'Leaf',
    studio: 'Bench',
    'human-memory': 'Core',
    discovery: 'Lieferung',
    graph: 'Haul',
  },
  outlines: true,
  swatch: { ground: '#DDDCD4', leaf: '#EFEEE8', ink: '#1D1C19', accent: '#BC0E32', chips: ['#DDDCD4', '#1D1C19', '#BC0E32'] },
  graph: 'planet',
  reading: 'The book is set in Old Standard TT on an inset leaf over lithographic stone. Your notes sit on the right in Special Elite with carmine marks, and your Bench drafts are set in Literata. Agents speak from the left on cut-paper determination slips pinned across the leaf edge: scissor-cut and hatched for Claude Code (IBM Plex Sans), torn and perforated for Codex (Commit Mono), and clipped Prussian cyanotype for Antigravity (Space Grotesk). Dotted edges mark inference; solid lines mark what was observed. In the Cabinet, each book and manuscript is grown as a deterministic specimen silhouette from its structure.',

  slots: {
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    /* ---------- 1. SHELF: THE CABINET (3 manuscript colonies + 89 work specimens) ---------- */
    // Every book is an organism grown from what it is: inked as far as you have read, more spines for more notes.
    shelf(el, ctx) {
      const today = new Date().toLocaleDateString('sv'), { h } = kit;
      kit.grid(el, ctx, {
        spine: { font: 'italic 400 "Old Standard TT"' },
        least: 124, most: 620, across: 14, down: 8, tall: w => w * .78 + 78,
        title: w => ({ wide: w - 16, high: 47, leading: 1.18, lines: 2 }),
        draw(w, b, { u, size: sizeOf, name }) {
          const mine = kit.A.manuscripts.find(m => m.id === w.id), size = Math.round(b.w * .7);
          const body = h('span', { class: 'hb-body', 'data-picture': true, style: { height: b.w * .78 + 'px' } }); if (!w.offered) body.innerHTML = mine ? colonySVG(mine, size) : workSVG(w, today, size);
          return [body, h('span', { class: 'hb-title', style: { fontSize: sizeOf(w) + 'px' } }, name(w)), h('span', { class: 'hb-author' }, mine ? '' : (w.authorSort || w.author || '').split(',')[0])];
        },
      });
    },

    ornament(el, ctx) {
      if (ctx.surface === 'graph') return;
      const l = document.createElement('div'); l.className = 'hb-edge-ticks left';
      const r = document.createElement('div'); r.className = 'hb-edge-ticks right';
      el.append(l, r);
    },

    /* ---------- 3. FURNITURE: INSET READING LEAF + CHAETOCEROS POLYP CHAIN ---------- */
    furniture(el, ctx) {
      const P = ctx.page;
      if (!P || !P.col || !P.right) return;
      const pageR = P.page.getBoundingClientRect();
      const colR = P.col.getBoundingClientRect();
      const rightR = P.right.getBoundingClientRect();
      const bodyR = P.body.getBoundingClientRect();

      // Inset flat cream reading leaf behind .column and .margin.right, extending slightly behind
      // the right edge of .margin.left so agent slips visibly straddle the leaf edge while clearing .pn.
      // .reading-body is zoomed by --ax-scale while .furniture is not, so scale padding by z and use bodyR.height.
      const z = parseFloat(getComputedStyle(P.body).zoom) || 1;
      const leftR = P.left ? P.left.getBoundingClientRect() : null;
      const leaf = document.createElement('div');
      leaf.className = 'hb-leaf';
      const realGutter = leftR ? Math.max(20 * z, colR.left - leftR.right) : (innerWidth <= 1500 ? 44 : 52) * z;
      const straddle = (innerWidth <= 1120 ? 8 : 12) * z;
      const rightPad = (innerWidth <= 1400 ? 12 : 26) * z;
      const chainReserve = innerWidth <= 1260 ? 8 : (innerWidth <= 1400 ? 40 : 56);
      // Two pages are one sheet, with a margin for the book's notes on both sides.
      const L = Math.max(8, leftR && P.body.closest('.spread') ? leftR.left - pageR.left - rightPad : colR.left - pageR.left - realGutter - straddle);
      const R = Math.min(pageR.width - chainReserve, rightR.right - pageR.left + rightPad);
      const T = Math.max(8, bodyR.top - pageR.top + 10 * z);
      Object.assign(leaf.style, {
        left: Math.round(L) + 'px',
        width: Math.round(Math.max(200, R - L)) + 'px',
        top: Math.round(T) + 'px',
        height: Math.round(bodyR.height + 48 * z) + 'px',
      });
      el.append(leaf);

      // Vertical Chaetoceros polyp chain down the outside right edge, tracking scroll progress
      const blocks = [...P.col.querySelectorAll('[data-block]')];
      if (!blocks.length) return;
      const count = Math.min(blocks.length, 36);
      const sample = blocks.slice(0, count);
      const Hh = Math.max(220, Math.min(innerHeight - 110, 680));
      const cw = 9, gap = 2.5, minH = 5;
      const lens = sample.map(b => Math.max(40, (b.textContent || '').length));
      const totalLen = lens.reduce((s, v) => s + v, 0) || 1;
      const avail = Math.max(20, Hh - gap * (count - 1) - minH * count);

      // Which blocks carry agent glosses (left) or your marks (right)?
      const agentBlocks = new Set();
      (P.items && P.items.left || []).forEach(it => {
        const b = it.anchor && it.anchor.closest ? it.anchor.closest('[data-block]') : null;
        if (b) agentBlocks.add(b.dataset.block);
      });

      const chain = svgEl('svg', { class: 'hb-chain', width: 38, height: Hh + 8, viewBox: `-20 0 38 ${Hh + 8}` });
      const cellEls = [];
      let y = 2;
      sample.forEach((b, i) => {
        const h = minH + (avail * lens[i]) / totalLen;
        const g = svgEl('g', { class: 'cell' });
        const rect = svgEl('rect', { class: 'cb', x: -cw / 2, y: r1(y), width: cw, height: r1(h) });
        g.append(rect);

        // Carmine setae on cells with your highlights/notes
        const marks = b.querySelectorAll('mark.hl').length;
        for (let k = 0; k < Math.min(marks, 3); k++) {
          const sy = y + h * (0.28 + k * 0.24);
          g.append(svgEl('path', { class: 'seta', d: `M${cw / 2},${r1(sy)} Q${cw / 2 + 5},${r1(sy + 1)} ${cw / 2 + 11},${r1(sy + 5)}` }));
        }

        // Dotted blue bud on cells with agent slips
        if (agentBlocks.has(b.dataset.block)) {
          const by = y + h * 0.5;
          g.append(svgEl('line', { class: 'stalk', x1: -cw / 2, y1: r1(by), x2: -cw / 2 - 5, y2: r1(by) }));
          g.append(svgEl('circle', { class: 'bud', cx: -cw / 2 - 7.5, cy: r1(by), r: 2.3 }));
        }

        // Paragraph numeral every 5 cells (hidden below 1360px to keep narrow stone edge clean)
        if (innerWidth > 1360 && (i === 0 || (i + 1) % 5 === 0)) {
          const tx = svgEl('text', { x: -cw / 2 - 4, y: r1(y + Math.min(h, 9)) });
          tx.textContent = String(i + 1);
          g.append(tx);
        }

        chain.append(g);
        cellEls.push(g);
        y += h + gap;
      });
      el.append(chain);

      const markActive = p => {
        const prog = clamp(p || 0, 0, 1);
        const idx = Math.min(cellEls.length - 1, Math.floor(prog * cellEls.length));
        const span = Math.max(1, Math.round(cellEls.length * 0.08));
        cellEls.forEach((g, i) => g.classList.toggle('on', i >= idx && i <= idx + span));
      };
      markActive(P.progress || 0);
      P.onProgress = p => markActive(p);
    },
  },

  /* ---------- DECORATE: deterministic cut-paper jitter + specimen figures in Core & Dark Field ---------- */
  decorate(main, ctx) {
    // Unique deterministic cut-paper silhouette per agent slip
    main.querySelectorAll('.mk-agent[data-agent]').forEach((el, idx) => {
      const aid = el.dataset.agent;
      const key = (el.textContent || '').slice(0, 48) + '#' + idx;
      el.style.setProperty('--hb-cut', cutOf(aid, key));
    });
  },
});
