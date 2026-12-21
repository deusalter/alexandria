// core.js — the shared bench for every ornament engine.
// Deterministic randomness, path builders (d-strings usable by SVG and by Canvas Path2D alike),
// swelling strokes, a raster mask, marching squares, and `pen`: one drawing surface, three outputs
// (an <svg> element, a <canvas>, or a standalone SVG string). No dependencies.

export const TAU = Math.PI * 2;
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const smooth = t => t * t * (3 - 2 * t);
export const map = (x, a, b, c, d) => c + (d - c) * clamp((x - a) / (b - a));

// ---------------------------------------------------------------- determinism

export function hash(s, seed = 0) {
  s = String(s);
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
  return h >>> 0;
}

export function rng(seed) {
  let s = typeof seed === 'number' ? seed >>> 0 : hash(seed);
  const r = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.f = (lo = 0, hi = 1) => lo + (hi - lo) * r();
  r.i = (lo, hi) => Math.floor(lo + (hi - lo + 1) * r());
  r.pick = arr => arr[Math.floor(r() * arr.length)];
  r.bool = (p = 0.5) => r() < p;
  r.sign = () => (r() < 0.5 ? -1 : 1);
  r.gauss = () => { let u = 0; for (let i = 0; i < 4; i++) u += r(); return (u - 2) / 0.577; };
  return r;
}

export function noise(seed = 1) {
  const s = typeof seed === 'number' ? seed | 0 : hash(seed) | 0;
  const h = (x, y) => {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + s) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const n2 = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), xf), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), xf), yf) * 2 - 1;
  };
  n2.fbm = (x, y, oct = 4) => {
    let a = 0.5, f = 1, v = 0;
    for (let i = 0; i < oct; i++) { v += a * n2(x * f + i * 17.3, y * f - i * 9.1); a *= 0.5; f *= 2; }
    return v;
  };
  return n2;
}

// ---------------------------------------------------------------- path builders

export const f2 = n => (Math.round(n * 100) / 100);

export function dPoly(pts, closed = false) {
  if (!pts.length) return '';
  let d = 'M' + f2(pts[0][0]) + ' ' + f2(pts[0][1]);
  for (let i = 1; i < pts.length; i++) d += 'L' + f2(pts[i][0]) + ' ' + f2(pts[i][1]);
  return closed ? d + 'Z' : d;
}

// Catmull-Rom through the points, as cubic Béziers. `segs` omits the leading M (to chain).
export function curveSegs(pts, closed = false, t = 0.5) {
  const n = pts.length; let d = '';
  if (n < 2) return d;
  const P = i => (closed ? pts[(i + n) % n] : pts[i < 0 ? 0 : i >= n ? n - 1 : i]);
  const last = closed ? n : n - 1;
  const k = t / 3;
  for (let i = 0; i < last; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    d += 'C' + f2(p1[0] + (p2[0] - p0[0]) * k * 2) + ' ' + f2(p1[1] + (p2[1] - p0[1]) * k * 2) + ' ' +
      f2(p2[0] - (p3[0] - p1[0]) * k * 2) + ' ' + f2(p2[1] - (p3[1] - p1[1]) * k * 2) + ' ' + f2(p2[0]) + ' ' + f2(p2[1]);
  }
  return d;
}
export function dCurve(pts, closed = false, t = 0.5) {
  if (pts.length < 2) return '';
  if (pts.length === 2 && !closed) return dPoly(pts);
  return 'M' + f2(pts[0][0]) + ' ' + f2(pts[0][1]) + curveSegs(pts, closed, t) + (closed ? 'Z' : '');
}

export function dCircle(x, y, r) {
  return 'M' + f2(x - r) + ' ' + f2(y) + 'a' + f2(r) + ' ' + f2(r) + ' 0 1 0 ' + f2(2 * r) + ' 0a' + f2(r) + ' ' + f2(r) + ' 0 1 0 ' + f2(-2 * r) + ' 0Z';
}
export function dEllipse(x, y, rx, ry, rot = 0) {
  const c = Math.cos(rot), s = Math.sin(rot), deg = f2(rot * 180 / Math.PI);
  const x0 = x - rx * c, y0 = y - rx * s, x1 = x + rx * c, y1 = y + rx * s;
  return 'M' + f2(x0) + ' ' + f2(y0) + 'A' + f2(rx) + ' ' + f2(ry) + ' ' + deg + ' 1 0 ' + f2(x1) + ' ' + f2(y1) +
    'A' + f2(rx) + ' ' + f2(ry) + ' ' + deg + ' 1 0 ' + f2(x0) + ' ' + f2(y0) + 'Z';
}
// Circular arc from angle a0 to a1 (radians, y down, increasing = clockwise on screen).
export function dArc(cx, cy, r, a0, a1, move = true) {
  const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
  const big = Math.abs(a1 - a0) > Math.PI ? 1 : 0, sw = a1 > a0 ? 1 : 0;
  return (move ? 'M' + f2(x0) + ' ' + f2(y0) : 'L' + f2(x0) + ' ' + f2(y0)) + 'A' + f2(r) + ' ' + f2(r) + ' 0 ' + big + ' ' + sw + ' ' + f2(x1) + ' ' + f2(y1);
}
export function dLine(x0, y0, x1, y1) { return 'M' + f2(x0) + ' ' + f2(y0) + 'L' + f2(x1) + ' ' + f2(y1); }
export function dRect(x, y, w, h) { return 'M' + f2(x) + ' ' + f2(y) + 'h' + f2(w) + 'v' + f2(h) + 'h' + f2(-w) + 'Z'; }
// Dots: stroke the result with a round cap; the stroke width is the dot's diameter.
export function dDots(pts) { let d = ''; for (const p of pts) d += 'M' + f2(p[0]) + ' ' + f2(p[1]) + 'h.01'; return d; }

// A stroke that swells: closed outline around a centre line. `w` is a number, an array of full
// widths per point, or a function (t in 0..1, i) -> full width. This is the burin line.
export function dSwell(pts, w, curved = true) {
  const n = pts.length; if (n < 2) return '';
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const wi = (typeof w === 'function' ? w(i / (n - 1), i) : Array.isArray(w) ? w[i] : w) / 2;
    L.push([pts[i][0] - dy * wi, pts[i][1] + dx * wi]);
    R.push([pts[i][0] + dy * wi, pts[i][1] - dx * wi]);
  }
  R.reverse();
  if (!curved || n < 3) return dPoly(L.concat(R), true);
  return 'M' + f2(L[0][0]) + ' ' + f2(L[0][1]) + curveSegs(L) + 'L' + f2(R[0][0]) + ' ' + f2(R[0][1]) + curveSegs(R) + 'Z';
}
// Common width profiles for dSwell.
export const taper = (w0, w1) => t => lerp(w0, w1, t);
export const belly = (w, min = 0) => t => min + (w - min) * Math.sin(Math.PI * t);
export const leaf = (w, peak = 0.35) => t => w * (t < peak ? Math.sin((t / peak) * Math.PI / 2) : Math.cos(((t - peak) / (1 - peak)) * Math.PI / 2));

export function pathLen(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; }
export function resample(pts, n) {
  const total = pathLen(pts); if (!total || n < 2) return pts.slice(0, 1).concat(pts.slice(-1));
  const out = [pts[0].slice()]; const step = total / (n - 1); let acc = 0, want = step;
  for (let i = 1; i < pts.length && out.length < n - 1; i++) {
    const a = pts[i - 1], b = pts[i]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (acc + l >= want && out.length < n - 1) { const t = (want - acc) / (l || 1); out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]); want += step; }
    acc += l;
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}
// Sample a Catmull-Rom spline through pts into a dense polyline.
export function spline(pts, per = 8, closed = false) {
  const n = pts.length; if (n < 3) return pts.map(p => p.slice());
  const P = i => (closed ? pts[(i + n) % n] : pts[i < 0 ? 0 : i >= n ? n - 1 : i]);
  const out = []; const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)]);
    }
  }
  if (!closed) out.push(pts[n - 1].slice());
  return out;
}
export function spiral(cx, cy, r0, r1, a0, turns, n = 40, ease = 1) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n, r = lerp(r0, r1, Math.pow(t, ease)), a = a0 + turns * TAU * t; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
export const rot = (p, a, cx = 0, cy = 0) => { const c = Math.cos(a), s = Math.sin(a), x = p[0] - cx, y = p[1] - cy; return [cx + x * c - y * s, cy + x * s + y * c]; };
export const polar = (cx, cy, r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];

// ---------------------------------------------------------------- raster mask

// A coarse boolean/byte grid: stamp shapes into it, then ask it questions. Used to keep growth out
// of text blocks, to clip hatching without clip-paths, and to make the pixel styles.
export class Mask {
  constructor(w, h, res = 1) {
    this.res = res; this.cols = Math.ceil(w / res) + 1; this.rows = Math.ceil(h / res) + 1;
    this.a = new Uint8Array(this.cols * this.rows);
  }
  set(i, j, v = 1) { if (i >= 0 && j >= 0 && i < this.cols && j < this.rows) this.a[j * this.cols + i] = v; }
  get(x, y) {
    const i = Math.round(x / this.res), j = Math.round(y / this.res);
    return i >= 0 && j >= 0 && i < this.cols && j < this.rows ? this.a[j * this.cols + i] : 0;
  }
  disc(x, y, r, v = 1) {
    const q = this.res, i0 = Math.floor((x - r) / q), i1 = Math.ceil((x + r) / q), j0 = Math.floor((y - r) / q), j1 = Math.ceil((y + r) / q);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const dx = i * q - x, dy = j * q - y; if (dx * dx + dy * dy <= r * r) this.set(i, j, v); }
    return this;
  }
  rect(x, y, w, h, v = 1) {
    const q = this.res;
    for (let j = Math.floor(y / q); j <= Math.ceil((y + h) / q); j++) for (let i = Math.floor(x / q); i <= Math.ceil((x + w) / q); i++) this.set(i, j, v);
    return this;
  }
  stroke(pts, r, v = 1) {
    for (let k = 1; k < pts.length; k++) {
      const ra = typeof r === 'function' ? r((k - 1) / (pts.length - 1)) : r, step = Math.max(this.res * 0.6, ra * 0.5);
      const a = pts[k - 1], b = pts[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(l / step));
      for (let s = 0; s <= n; s++) this.disc(lerp(a[0], b[0], s / n), lerp(a[1], b[1], s / n), ra, v);
    }
    return this;
  }
  poly(pts, v = 1) {
    const q = this.res; let y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    for (let j = Math.max(0, Math.floor(y0 / q)); j <= Math.min(this.rows - 1, Math.ceil(y1 / q)); j++) {
      const y = j * q + 0.001, xs = [];
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k], b = pts[(k + 1) % pts.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      }
      xs.sort((m, n) => m - n);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.ceil(xs[k] / q); i <= Math.floor(xs[k + 1] / q); i++) this.set(i, j, v);
    }
    return this;
  }
  // Horizontal runs of set cells as one d-string of rectangles (the pixel style).
  dRuns(v = 0, pad = 0) {
    const q = this.res; let d = '';
    for (let j = 0; j < this.rows; j++) {
      let i = 0;
      while (i < this.cols) {
        const on = c => (v ? this.a[j * this.cols + c] === v : this.a[j * this.cols + c] > 0);
        if (!on(i)) { i++; continue; }
        let k = i; while (k < this.cols && on(k)) k++;
        d += 'M' + f2((i - 0.5) * q + pad) + ' ' + f2((j - 0.5) * q + pad) + 'h' + f2((k - i) * q - pad * 2) + 'v' + f2(q - pad * 2) + 'h' + f2(-((k - i) * q - pad * 2)) + 'Z';
        i = k;
      }
    }
    return d;
  }
}

// ---------------------------------------------------------------- marching squares

// v: Float32Array (cols*rows). Returns polylines in grid coordinates (multiply by your cell size).
export function contours(v, cols, rows, level) {
  const segs = [], pts = new Map();
  const P = (key, i0, j0, i1, j1) => {
    if (!pts.has(key)) {
      const a = v[j0 * cols + i0], b = v[j1 * cols + i1], t = clamp((level - a) / ((b - a) || 1e-9));
      pts.set(key, [i0 + (i1 - i0) * t, j0 + (j1 - j0) * t]);
    }
    return key;
  };
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
    const a = v[j * cols + i] > level, b = v[j * cols + i + 1] > level, c = v[(j + 1) * cols + i + 1] > level, d = v[(j + 1) * cols + i] > level;
    const idx = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0);
    if (idx === 0 || idx === 15) continue;
    const T = () => P((j * cols + i) * 2, i, j, i + 1, j), B = () => P(((j + 1) * cols + i) * 2, i, j + 1, i + 1, j + 1);
    const Lf = () => P((j * cols + i) * 2 + 1, i, j, i, j + 1), Rt = () => P((j * cols + i + 1) * 2 + 1, i + 1, j, i + 1, j + 1);
    switch (idx) {
      case 1: case 14: segs.push([Lf(), T()]); break;
      case 2: case 13: segs.push([T(), Rt()]); break;
      case 3: case 12: segs.push([Lf(), Rt()]); break;
      case 4: case 11: segs.push([Rt(), B()]); break;
      case 6: case 9: segs.push([T(), B()]); break;
      case 7: case 8: segs.push([Lf(), B()]); break;
      case 5: segs.push([Lf(), T()], [Rt(), B()]); break;
      case 10: segs.push([T(), Rt()], [B(), Lf()]); break;
    }
  }
  const at = new Map();
  segs.forEach((s, k) => { for (const e of s) { if (!at.has(e)) at.set(e, []); at.get(e).push(k); } });
  const used = new Uint8Array(segs.length), lines = [];
  for (let k = 0; k < segs.length; k++) {
    if (used[k]) continue; used[k] = 1;
    const line = [segs[k][0], segs[k][1]];
    for (const dir of [1, 0]) {
      for (;;) {
        const end = dir ? line[line.length - 1] : line[0];
        const nx = (at.get(end) || []).find(q => !used[q]);
        if (nx === undefined) break; used[nx] = 1;
        const other = segs[nx][0] === end ? segs[nx][1] : segs[nx][0];
        if (dir) line.push(other); else line.unshift(other);
      }
    }
    lines.push(line.map(e => pts.get(e)));
  }
  return lines;
}

// ---------------------------------------------------------------- the pen

const FONTS = {
  serif: "'EB Garamond','Source Serif 4',Georgia,serif",
  fell: "'IM Fell DW Pica','EB Garamond',Georgia,serif",
  sc: "'IM Fell DW Pica SC','EB Garamond',Georgia,serif",
  caps: "'Cinzel','EB Garamond',Georgia,serif",
  mono: "'Departure Mono','IBM Plex Mono',monospace",
  sans: "'IBM Plex Sans','Inter',sans-serif",
};
export const GROUNDS = {
  light: { ink: '#1c1915', paper: '#f2ecdf', accent: '#a5392b' },
  dark: { ink: '#e7e0cd', paper: '#0b0c0e', accent: '#d98a5f' },
};
let UID = 0;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function mix(a, b, t) {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(lerp(v, pb[i], t)).toString(16).padStart(2, '0')).join('');
}

// pen(target, { width, height, ground:'light'|'dark', background:false, weight:1, size:px, ink, paper, accent })
// target: <svg>, <canvas>, CanvasRenderingContext2D, any other element (an <svg> is appended), or null (→ SVG string).
export function pen(target, o = {}) {
  const W = o.width || 100, H = o.height || 100;
  const g = GROUNDS[o.ground === 'dark' ? 'dark' : 'light'];
  const ink = o.ink || g.ink, paper = o.paper || g.paper, accent = o.accent || g.accent;
  const k = o.weight == null ? 1 : +o.weight;
  const px = W / (o.size || W);                      // viewBox units per rendered pixel
  const minW = (o.minPx == null ? 0.55 : o.minPx) * px;
  const root = { tf: null, items: [], open: new Map() };
  const stack = [root];
  const col = c => (c == null || c === 'ink' ? ink : c === 'paper' ? paper : c === 'accent' ? accent : typeof c === 'number' ? mix(paper, ink, c) : c);
  const layer = (kind, st) => {
    const cur = stack[stack.length - 1];
    const key = kind + '|' + st.w + '|' + st.color + '|' + st.o + '|' + (st.dash || '') + '|' + (st.cap || '') + '|' + (st.rule || '');
    let L = cur.open.get(key);
    if (!L) { L = { kind, st, d: [] }; cur.open.set(key, L); cur.items.push(L); }
    return L;
  };
  const P = {
    W, H, ink, paper, accent, dark: o.ground === 'dark', px, k, fonts: FONTS, lod: (o.size || W) < 40 ? 0 : (o.size || W) < 150 ? 1 : 2,
    col,
    // stroke a d-string. w in viewBox units (multiplied by the weight option, floored at ~half a device pixel)
    stroke(d, w = 1, s = {}) {
      if (!d) return P;
      layer('s', { w: f2(Math.max(w * k, s.exact ? 0 : minW)), color: col(s.color), o: s.o == null ? 1 : s.o, dash: s.dash, cap: s.cap }).d.push(d);
      return P;
    },
    fill(d, s = {}) {
      if (!d) return P;
      layer('f', { w: 0, color: col(s.color), o: s.o == null ? 1 : s.o, rule: s.rule }).d.push(d);
      return P;
    },
    dots(pts, diam = 1, s = {}) { return pts.length ? P.stroke(dDots(pts), diam, { ...s, cap: 'round', exact: !s.floor }) : P; },
    // start a new painting epoch: everything after this lies above everything before
    flush() { stack[stack.length - 1].open = new Map(); return P; },
    group(tf, fn) {
      const cur = stack[stack.length - 1]; const gr = { tf, items: [], open: new Map() };
      cur.items.push(gr); cur.open = new Map(); stack.push(gr); fn(P); stack.pop(); return P;
    },
    text(str, x, y, s = {}) {
      stack[stack.length - 1].items.push({ kind: 't', str: String(str), x, y, s: { size: 10, font: 'serif', anchor: 'middle', ...s, color: col(s.color) } });
      stack[stack.length - 1].open = new Map(); return P;
    },
    // text set on a circle, centred on angle `a` (radians; -PI/2 is the top). `inside` flips for the bottom half.
    textArc(str, cx, cy, r, a, s = {}) {
      stack[stack.length - 1].items.push({ kind: 'ta', str: String(str), cx, cy, r, a, s: { size: 10, font: 'serif', ...s, color: col(s.color) } });
      stack[stack.length - 1].open = new Map(); return P;
    },
    end() {
      if (target && (target.getContext || target.canvas)) return toCanvas(target);
      const body = (o.background ? `<rect width="${W}" height="${H}" fill="${paper}"/>` : '') + svgItems(root.items);
      const attrs = `viewBox="0 0 ${f2(W)} ${f2(H)}" fill="none" stroke-linecap="butt" stroke-linejoin="round"`;
      if (!target) return `<svg xmlns="http://www.w3.org/2000/svg" ${attrs} width="${f2(o.size || W)}" height="${f2((o.size || W) * H / W)}">${body}</svg>`;
      let svg = target;
      if (!(target instanceof SVGElement)) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); target.replaceChildren(svg); }
      svg.setAttribute('viewBox', `0 0 ${f2(W)} ${f2(H)}`); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke-linejoin', 'round');
      svg.innerHTML = body;
      return svg;
    },
  };

  const tfStr = t => (t.x || t.y ? `translate(${f2(t.x || 0)} ${f2(t.y || 0)})` : '') + (t.rot ? `rotate(${f2(t.rot * 180 / Math.PI)})` : '') + (t.scale != null ? `scale(${Array.isArray(t.scale) ? t.scale.map(f2).join(' ') : f2(t.scale)})` : '');
  const fontAttrs = s => `font-family="${FONTS[s.font] || s.font}" font-size="${f2(s.size)}"` + (s.italic ? ' font-style="italic"' : '') + (s.weight ? ` font-weight="${s.weight}"` : '') +
    (s.ls ? ` letter-spacing="${f2(s.ls)}"` : '') + (s.halo ? ` stroke="${paper}" stroke-width="${f2(s.halo)}" paint-order="stroke" stroke-linejoin="round"` : '') + ` fill="${s.color}"` + (s.o != null && s.o !== 1 ? ` fill-opacity="${s.o}"` : '') + (s.feat ? ` style="font-feature-settings:${s.feat}"` : '');
  function svgItems(items) {
    let out = '';
    for (const it of items) {
      if (it.items) {
        let cp = '';
        if (it.tf && it.tf.clip) { const cid = 'orn-clip-' + (++UID); out += `<clipPath id="${cid}"><path d="${it.tf.clip}"/></clipPath>`; cp = ` clip-path="url(#${cid})"`; }
        const tfs = it.tf ? tfStr(it.tf) : '';
        out += `<g${tfs ? ` transform="${tfs}"` : ''}${it.tf && it.tf.o != null ? ` opacity="${it.tf.o}"` : ''}${cp}>${svgItems(it.items)}</g>`; continue;
      }
      if (it.kind === 's') {
        const s = it.st;
        out += `<path d="${it.d.join('')}" stroke="${s.color}" stroke-width="${s.w}"` + (s.o !== 1 ? ` stroke-opacity="${s.o}"` : '') + (s.dash ? ` stroke-dasharray="${s.dash}"` : '') + ` stroke-linecap="${s.cap || 'round'}"/>`;
      } else if (it.kind === 'f') {
        const s = it.st;
        out += `<path d="${it.d.join('')}" fill="${s.color}"` + (s.o !== 1 ? ` fill-opacity="${s.o}"` : '') + (s.rule ? ` fill-rule="${s.rule}"` : '') + '/>';
      } else if (it.kind === 't') {
        const s = it.s;
        out += `<text x="${f2(it.x)}" y="${f2(it.y)}" text-anchor="${s.anchor}" ${fontAttrs(s)}` + (s.rot ? ` transform="rotate(${f2(s.rot * 180 / Math.PI)} ${f2(it.x)} ${f2(it.y)})"` : '') + `>${esc(it.str)}</text>`;
      } else if (it.kind === 'ta') {
        const s = it.s, id = 'orn-arc-' + (++UID), r = it.r, a = it.a;
        // a full circle starting opposite the text centre, so the middle of the string sits at `a`
        const sw = s.inside ? 0 : 1, a0 = a + Math.PI;
        const x0 = it.cx + r * Math.cos(a0), y0 = it.cy + r * Math.sin(a0), x1 = it.cx + r * Math.cos(a), y1 = it.cy + r * Math.sin(a);
        out += `<path id="${id}" d="M${f2(x0)} ${f2(y0)}A${f2(r)} ${f2(r)} 0 1 ${sw} ${f2(x1)} ${f2(y1)}A${f2(r)} ${f2(r)} 0 1 ${sw} ${f2(x0)} ${f2(y0)}"/>` +
          `<text ${fontAttrs(s)} text-anchor="middle"><textPath href="#${id}" startOffset="50%">${esc(it.str)}</textPath></text>`;
      }
    }
    return out;
  }

  function toCanvas(t) {
    const ctx = t.getContext ? t.getContext('2d') : t, cv = ctx.canvas;
    const sc = Math.min(cv.width / W, cv.height / H);
    ctx.save(); ctx.setTransform(sc, 0, 0, sc, (cv.width - W * sc) / 2, (cv.height - H * sc) / 2);
    if (o.background) { ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H); }
    ctx.lineJoin = 'round';
    const font = s => (s.italic ? 'italic ' : '') + (s.weight || 400) + ' ' + s.size + 'px ' + (FONTS[s.font] || s.font);
    const run = items => {
      for (const it of items) {
        if (it.items) {
          ctx.save(); const tf = it.tf || {};
          if (tf.clip) ctx.clip(new Path2D(tf.clip));
          ctx.translate(tf.x || 0, tf.y || 0); if (tf.rot) ctx.rotate(tf.rot);
          if (tf.scale != null) Array.isArray(tf.scale) ? ctx.scale(tf.scale[0], tf.scale[1]) : ctx.scale(tf.scale, tf.scale);
          if (tf.o != null) ctx.globalAlpha *= tf.o;
          run(it.items); ctx.restore(); continue;
        }
        const s = it.st || it.s; const ga = ctx.globalAlpha;
        ctx.globalAlpha = ga * (s.o == null ? 1 : s.o);
        if (it.kind === 's') {
          ctx.strokeStyle = s.color; ctx.lineWidth = s.w; ctx.lineCap = s.cap || 'round';
          ctx.setLineDash(s.dash ? String(s.dash).split(/[ ,]+/).map(Number) : []);
          ctx.stroke(new Path2D(it.d.join('')));
        } else if (it.kind === 'f') {
          ctx.fillStyle = s.color; ctx.fill(new Path2D(it.d.join('')), s.rule || 'nonzero');
        } else if (it.kind === 't') {
          ctx.save(); ctx.translate(it.x, it.y); if (s.rot) ctx.rotate(s.rot);
          ctx.font = font(s); ctx.fillStyle = s.color; ctx.textAlign = s.anchor === 'middle' ? 'center' : s.anchor === 'end' ? 'right' : 'left';
          if (s.ls && 'letterSpacing' in ctx) ctx.letterSpacing = s.ls + 'px';
          if (s.halo) { ctx.strokeStyle = paper; ctx.lineWidth = s.halo; ctx.lineJoin = 'round'; ctx.strokeText(it.str, 0, 0); }
          ctx.fillText(it.str, 0, 0); ctx.restore();
        } else if (it.kind === 'ta') {
          ctx.save(); ctx.font = font(s); ctx.fillStyle = s.color; ctx.textAlign = 'center';
          const chars = [...it.str], ws = chars.map(c => ctx.measureText(c).width + (s.ls || 0));
          const total = ws.reduce((a, b) => a + b, 0), dir = s.inside ? -1 : 1; let run0 = -total / 2;
          for (let i = 0; i < chars.length; i++) {
            const ang = it.a + dir * (run0 + ws[i] / 2) / it.r;
            ctx.save(); ctx.translate(it.cx + it.r * Math.cos(ang), it.cy + it.r * Math.sin(ang)); ctx.rotate(ang + dir * Math.PI / 2);
            ctx.fillText(chars[i], 0, 0); ctx.restore(); run0 += ws[i];
          }
          ctx.restore();
        }
        ctx.globalAlpha = ga;
      }
    };
    run(root.items); ctx.restore();
    return cv;
  }
  return P;
}

// Resolve the options every engine accepts, with the engine's own defaults underneath.
export function opts(options, defaults) { return { ground: 'light', weight: 1, background: false, seed: 0, ...defaults, ...(options || {}) }; }
