/* Habitus — theme manifest, morphology engine, and slots. Ported from design/directions/02-tafel. */
(function () {
  'use strict';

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
    const phi0 = -PI / 2 + (rnd() - 0.5) * 0.35;
    const spines = p.spines || Array.from({ length: n }, () => ({ len: p.spineLen == null ? 16 : p.spineLen }));

    if (p.veil) D.circle('mf', 0, 0, R * 1.22);
    D.circle('mg', 0, 0, R);

    // Tissue stain
    if (p.tissue > 0 || p.alive || p.humanMark) {
      const tr = R * (0.18 + 0.16 * clamp(p.tissue || 0.3, 0, 1));
      D.circle(p.blueTissue && !p.humanMark ? 'mb' : 'mt', 0, 0, tr);
      if (p.alive || p.humanMark) D.circle(p.blueTissue && !p.humanMark ? 'mb2' : 'mt2', 0, 0, tr * 0.44);
    }

    // Inner shells & radial beams
    for (let s = shells - 1; s >= 1; s--) D.circle('mh', 0, 0, R * Math.pow(0.64, s));
    if (shells > 1) {
      const Ri = R * Math.pow(0.64, shells - 1);
      for (let i = 0; i < spines.length; i++) {
        const a = phi0 + (i / spines.length) * TAU;
        if (!spines[i].dotted) D.line('mf', Math.cos(a) * Ri, Math.sin(a) * Ri, Math.cos(a) * R, Math.sin(a) * R);
      }
    }

    // Concentric lattice pores
    const rings = clamp(p.rings || 3, 2, 5);
    for (let k = 1; k <= rings; k++) {
      const rr = (k / (rings + 0.5)) * R * 0.9;
      const m = n * Math.max(1, Math.round((k * 4) / n));
      const pr = clamp((R / (rings + 1)) * 0.34, 1.4, 4.2);
      for (let j = 0; j < m; j++) {
        const a = phi0 + ((j + (k % 2) * 0.5) / m) * TAU;
        if (!inkedAt(a, complete, gap)) continue;
        D.circle(k === rings ? 'mf' : 'mh', Math.cos(a) * rr, Math.sin(a) * rr, pr);
      }
    }

    // Outer limb: observed solid, unread/inferred dotted
    const N = 64; let run = [], st = null;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * TAU, ink = inkedAt(a, complete, gap), pt = [Math.cos(a) * R, Math.sin(a) * R];
      if (st !== null && ink !== st) { run.push(pt); D.poly(st ? 'mk' : 'md', run); run = []; }
      st = ink; run.push(pt);
    }
    D.poly(st ? 'mk' : 'md', run);

    // Spines
    for (let i = 0; i < spines.length; i++) {
      const s = spines[i], a = phi0 + (i / spines.length) * TAU;
      const dot = s.dotted || !inkedAt(a, complete, gap);
      blade(D, [Math.cos(a) * R, Math.sin(a) * R], [Math.cos(a) * (R + s.len), Math.sin(a) * (R + s.len)], 1.6, { dotted: dot, broken: s.broken });
    }
    if (p.bySpines) {
      for (let i = 0; i < n; i++) {
        const a = phi0 + ((i + 0.5) / n) * TAU;
        D.line(inkedAt(a, complete, gap) ? 'mh' : 'md', Math.cos(a) * R, Math.sin(a) * R, Math.cos(a) * (R + p.bySpines), Math.sin(a) * (R + p.bySpines));
      }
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
    const H = 56, Rmax = 20, complete = p.complete == null ? 1 : clamp(p.complete, 0.08, 1);
    const bounds = [0]; let acc = 0; const wts = [];
    for (let i = 0; i < segs; i++) { const w = i === 0 ? 0.55 : 1 + i * 0.24; wts.push(w); acc += w; }
    let a2 = 0; for (let i = 0; i < segs; i++) { a2 += wts[i]; bounds.push(a2 / acc); }
    const prof = t => {
      let i = 0; while (i < segs - 1 && t > bounds[i + 1]) i++;
      const u = (t - bounds[i]) / (bounds[i + 1] - bounds[i]);
      const base = Rmax * (0.24 + 0.76 * Math.pow((i + 1) / segs, 0.72));
      const prev = i === 0 ? 0 : Rmax * (0.24 + 0.76 * Math.pow(i / segs, 0.72));
      if (i === 0) return base * Math.sqrt(Math.max(0, 1 - Math.pow(1 - u, 2))) + 0.5;
      return lerp(prev * 0.9, base, Math.pow(u, 0.7)) + Math.sin(u * PI) * 0.14 * base;
    };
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
    D.smooth(complete >= 0.99 ? 'mk' : 'md', [[-Rmax, yBot], [0, yBot + 3.5], [Rmax, yBot]]);

    // Apical horn & feet
    const horn = clamp(p.horn || 14, 5, 24);
    blade(D, [0, -H * 0.5], [horn * 0.1, -H * 0.5 - horn], 1.4);
    const feetLen = clamp(p.feet || 14, 8, 22);
    for (let i = 0; i < n; i++) {
      const f = n === 1 ? 0 : -1 + (2 * i) / (n - 1);
      const bx = f * Rmax * 0.82;
      D.smooth(complete >= 0.99 ? 'mk' : 'md', [[bx, yBot + 1], [bx + f * feetLen * 0.25, yBot + feetLen * 0.55], [bx + f * feetLen * 0.55, yBot + feetLen]]);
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
    const right = [], left = [];
    for (let i = 0; i <= 32; i++) { const t = -1 + (2 * i) / 32, h = half(t); right.push([h, t * L, t]); left.push([-h, t * L, t]); }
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
        D.line(cls, sgn * w * 0.9, t * L, sgn * w * 0.22, t * L);
      }
    }
    D.line('mk', 0, -L * 0.88, 0, -L * 0.08);
    D.line('mk', 0, L * 0.08, 0, L * 0.88);
    if (complete >= 0.995) D.smooth('mk', outline, true);
    else {
      const a = right.filter(q => q[2] <= cut + 0.05), b = right.filter(q => q[2] >= cut - 0.05);
      if (a.length > 1) D.smooth('mk', a.slice().reverse().map(q => [-q[0], q[1]]).concat(a.slice(1).map(q => [q[0], q[1]])));
      if (b.length > 1) D.poly('md', b.map(q => [q[0], q[1]]).concat(b.slice().reverse().map(q => [-q[0], q[1]])));
    }
    return D;
  }

  /* ---------- 4. Centric Diatom: natural history, cartography, art, journal, reference ---------- */
  function drawCentric(p) {
    const D = new Drawing(), R = p.R || 28, n = clamp(p.n || 8, 6, 14);
    const complete = p.complete == null ? 1 : clamp(p.complete, 0.08, 1), rIn = R * 0.22, rOut = R * 0.85;
    const inkSec = i => (i + 0.5) / n <= complete + 1e-6;
    D.circle('mg', 0, 0, R);
    if (p.tissue > 0 || p.alive) {
      D.circle('mt', 0, 0, rIn * 1.15);
      if (p.alive) D.circle('mt2', 0, 0, rIn * 0.52);
    }
    for (let i = 0; i < n; i++) {
      const a0 = -PI / 2 + (i / n) * TAU, a1 = -PI / 2 + ((i + 1) / n) * TAU, ink = inkSec(i);
      D.line(ink ? 'mh' : 'md', Math.cos(a0) * rIn, Math.sin(a0) * rIn, Math.cos(a0) * rOut, Math.sin(a0) * rOut);
      if (!ink) continue;
      if (i % 2 === 0) {
        for (let k = 1; k <= 3; k++) {
          const rr = lerp(rIn * 1.2, rOut * 0.92, k / 3.4);
          D.circle('mh', Math.cos((a0 + a1) / 2) * rr, Math.sin((a0 + a1) / 2) * rr, 1.8);
        }
      } else {
        for (let k = 1; k <= 4; k++) {
          const rr = lerp(rIn * 1.15, rOut * 0.94, k / 4.4);
          D.dot('ms', Math.cos(lerp(a0, a1, 0.35)) * rr, Math.sin(lerp(a0, a1, 0.35)) * rr);
          D.dot('ms', Math.cos(lerp(a0, a1, 0.65)) * rr, Math.sin(lerp(a0, a1, 0.65)) * rr);
        }
      }
    }
    D.circle('mh', 0, 0, rIn);
    D.circle('mh', 0, 0, rOut);
    const N = 60; let run = [], st = null;
    for (let i = 0; i <= N; i++) {
      const a = -PI / 2 + (i / N) * TAU, ink = inkSec(Math.min(n - 1, Math.floor((i / N) * n))), pt = [Math.cos(a) * R, Math.sin(a) * R];
      if (st !== null && ink !== st) { run.push(pt); D.poly(st ? 'mk' : 'md', run); run = []; }
      st = ink; run.push(pt);
    }
    D.poly(st ? 'mk' : 'md', run);
    const procs = clamp(p.processes || 0, 0, 8);
    for (let i = 0; i < procs; i++) {
      const a = -PI / 2 + ((i + 0.5) / procs) * TAU;
      D.circle('mgk', Math.cos(a) * (R + 1.5), Math.sin(a) * (R + 1.5), 2);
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

  /* ---------- 6. Foraminifer: your memory entries ---------- */
  function drawForam(m) {
    const D = new Drawing(), seed = hash(m.id || 'mem');
    const COIL = { journal: 'spiral', 'reading-log': 'spiral', letter: 'uniserial', 'letter-received': 'uniserial', email: 'uniserial', 'email-received': 'uniserial', postcard: 'uniserial', list: 'biserial', conversation: 'biserial', messages: 'biserial', dream: 'cluster', fragment: 'spiral', 'voice-note': 'flask', photo: 'orb' };
    const coil = COIL[m.kind] || 'spiral';
    const count = clamp(m.turns ? m.turns.length : (m.text ? m.text.length : 4), 2, 10);
    const cells = [];
    if (coil === 'uniserial') {
      let y = 0, r = 4.2;
      for (let i = 0; i < count; i++) { cells.push({ x: Math.sin(i * 0.7) * 1.5, y, r, blue: !!(m.turns && m.turns[i] && ['claude', 'codex', 'antigravity'].includes(m.turns[i].who)) }); y += r * 1.55; r *= 1.1; }
    } else if (coil === 'biserial') {
      let y = 0, r = 4.2;
      for (let i = 0; i < count; i++) { cells.push({ x: (i % 2 ? 1 : -1) * r * 0.65, y, r, blue: !!(m.turns && m.turns[i] && ['claude', 'codex', 'antigravity'].includes(m.turns[i].who)) }); y += r * 0.95; r *= 1.07; }
    } else if (coil === 'orb') {
      cells.push({ x: 0, y: 0, r: 16, spines: 16 });
    } else {
      let d = 5.5;
      for (let i = 0; i < count; i++) { const a = -2.1 + i * 0.95; cells.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: d * 0.56 }); d *= 1.18; }
    }
    cells.forEach((c, idx) => {
      D.circle('mg', c.x, c.y, c.r);
      D.circle(c.blue ? 'mkb' : 'mk', c.x, c.y, c.r);
      if (c.r > 6) {
        const rr = rng(seed + idx * 19);
        for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + rr(); D.circle('mh', c.x + Math.cos(a) * c.r * 0.52, c.y + Math.sin(a) * c.r * 0.52, 1.3); }
      }
      if (c.spines) for (let j = 0; j < c.spines; j++) { const a = (j / c.spines) * TAU; D.line('mh', Math.cos(a) * c.r, Math.sin(a) * c.r, Math.cos(a) * (c.r + 10), Math.sin(a) * (c.r + 10)); }
    });
    if (cells.length) {
      const last = cells[cells.length - 1];
      D.circle('mt', last.x, last.y, last.r * 0.34);
    }
    return D;
  }

  /* ---------- Corpus -> specimen SVG cache ---------- */
  const RAD = ['novel', 'travel', 'history of science', 'letters'];
  const NAS = ['essays', 'philosophy', 'theology', 'criticism'];
  const PEN = ['poetry', 'drama', 'scripture'];
  const svgCache = new Map();

  function daysAgo(iso, todayIso) {
    if (!iso) return 1e5;
    const t = new Date((todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10) + 'T12:00:00Z');
    const d = new Date(iso.slice(0, 10) + 'T12:00:00Z');
    return Math.round((t - d) / 864e5);
  }

  function workSVG(w, todayIso, size) {
    const key = 'w:' + w.id + ':' + size;
    if (svgCache.has(key)) return svgCache.get(key);
    const d = daysAgo(w.lastOpened, todayIso);
    const tissue = clamp(1 - d / 500, 0, 1), alive = d <= 21;
    const ann = Math.sqrt(clamp((w.annotationCount || 0) / 212, 0, 1));
    const seed = hash(w.id);
    const era = w.year < 1500 ? 0 : w.year < 1800 ? 1 : w.year < 1900 ? 2 : 3;
    const fine = clamp(Math.round(Math.log2(Math.max(64, w.pages || 200) / 120)), 0, 3);

    let D;
    if (RAD.includes(w.kind)) {
      D = drawRadiolarian({
        n: Math.max(3, (w.motifs || []).length), shells: clamp(1 + (w.timesRead || 0), 1, 4),
        spineLen: 5 + 22 * ann, rings: 2 + Math.min(2, fine), complete: w.progress == null ? 1 : w.progress,
        veil: !!w.translator, broken: w.status === 'abandoned', tissue, alive,
        bySpines: (w.anchorTexts && w.anchorTexts.length) ? 8 : (w.passages && w.passages.length) ? 4 : 0, seed, R: 24,
      });
    } else if (NAS.includes(w.kind)) {
      D = drawNassellarian({
        segs: clamp((w.subjects || []).length, 2, 5), n: clamp((w.motifs || []).length, 3, 7),
        horn: 6 + 18 * ann, feet: 10 + 3 * (w.timesRead || 0), complete: w.progress == null ? 1 : w.progress, tissue, alive,
      });
    } else if (PEN.includes(w.kind)) {
      D = drawPennate({
        striae: clamp(Math.round((w.pages || 120) / 12), 10, 26),
        shape: ['pinnularia', 'capitate', 'navicula', 'gomphonema'][era],
        W: 7 + Math.min(5, (w.timesRead || 0) * 0.9), L: 34 + 7 * ann,
        complete: w.progress == null ? 1 : w.progress, tissue, alive,
      });
    } else {
      D = drawCentric({
        n: clamp((w.motifs || []).length * 2, 6, 12), processes: Math.min(8, w.timesRead || 0),
        complete: w.progress == null ? 1 : w.progress, tissue, alive, R: 25,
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

  function agentItemSVG(aid, item, size) {
    const key = 'am:' + aid + ':' + (item ? item.id : 'self') + ':' + size;
    if (svgCache.has(key)) return svgCache.get(key);
    let D;
    if (!item || item.kind === 'self') {
      if (aid === 'claude') D = drawPennate({ striae: 16, L: 34, W: 7.5, shape: 'navicula' });
      else if (aid === 'codex') D = drawCentric({ n: 8, R: 26, processes: 6 });
      else D = drawRadiolarian({ n: 4, shells: 1, R: 18, spineLen: 16, rings: 2, seed: 11 });
    } else if (item.kind === 'hypothesis') {
      const ev = item.evidence || [];
      const spines = ev.map(e => ({ len: 14 + Math.min(10, Math.round((e.note || '').length / 30)), broken: e.weight < 0 }));
      while (spines.length < 3) spines.push({ len: 14, dotted: true });
      const conf = item.history && item.history.length ? item.history[item.history.length - 1].confidence : (item.confidence || 0.5);
      D = drawRadiolarian({
        n: spines.length, spines, shells: clamp((item.history || []).length, 1, 4),
        complete: clamp(conf, 0.08, 1), blueTissue: true, tissue: 0.35,
        pin: item.status === 'rejected-by-human', broken: item.status === 'abandoned',
        humanMark: item.status === 'confirmed-by-human', R: 24, rings: 3, seed: hash(item.id),
      });
    } else if (item.kind === 'interpretation') {
      D = drawPennate({ striae: 18, L: 36, W: 8, complete: item.confidence || 0.7 });
    } else if (item.kind === 'research') {
      D = drawNassellarian({ segs: clamp((item.findings || []).length, 2, 5), n: clamp((item.sources || []).length, 3, 7), horn: 14, feet: 12 });
    } else {
      D = drawCentric({ n: clamp(((item.revisions || []).length + 2) * 2, 6, 12), R: 25, processes: (item.revisions || []).length });
    }
    const out = D.svg(size);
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
  AX.theme({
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
      'agent-memory': 'Dark field',
      discovery: 'Lieferung',
      graph: 'Haul',
    },
    manuscriptsOnShelf: true,
    swatch: { ground: '#DDDCD4', leaf: '#EFEEE8', ink: '#1D1C19', accent: '#BC0E32', chips: ['#DDDCD4', '#1D1C19', '#BC0E32'] },
    graph: 'planet',
    reading: 'The book is set in Old Standard TT on an inset leaf over lithographic stone. Your notes sit on the right in Special Elite with carmine marks, and your Bench drafts are set in Literata. Agents speak from the left on cut-paper determination slips pinned across the leaf edge: scissor-cut and hatched for Claude Code (IBM Plex Sans), torn and perforated for Codex (Commit Mono), and clipped Prussian cyanotype for Antigravity (Space Grotesk). Dotted edges mark inference; solid lines mark what was observed. In the Cabinet, each book and manuscript is grown as a deterministic specimen silhouette from its structure.',

    slots: {
      /* ---------- 1. SHELF: THE CABINET (3 manuscript colonies + 89 work specimens) ---------- */
      shelf(el, ctx, AX) {
        const cab = document.createElement('div'); cab.className = 'hb-cabinet';
        const inner = document.createElement('div'); inner.className = 'hb-cabinet-in';
        const colRow = document.createElement('div'); colRow.className = 'hb-colonies';
        const grid = document.createElement('div'); grid.className = 'hb-plate-grid';
        const pager = document.createElement('div'); pager.className = 'hb-pager'; pager.setAttribute('role', 'navigation'); pager.setAttribute('aria-label', 'Cabinet plates'); pager.hidden = true;
        inner.append(colRow, grid); cab.append(inner, pager); el.append(cab);

        const todayIso = (AX.A.meta && AX.A.meta.today) || new Date().toISOString().slice(0, 10);
        const nodes = {};
        const workBtns = [];
        const workIdx = new Map();
        let fig = 0;

        // Your manuscripts as siphonophore colonies (always visible at head of cabinet)
        (AX.A.manuscripts || []).forEach(ms => {
          fig++;
          const btn = document.createElement('button');
          btn.className = 'hb-spec mine';
          btn.dataset.id = ms.id;
          btn.title = `${ms.title} — your manuscript (${ms.chapters.length} chapters)`;
          btn.innerHTML =
            `<span class="hb-spec-num">${fig}</span>` +
            `<span class="hb-spec-body">${colonySVG(ms, 146)}</span>` +
            `<span class="hb-spec-txt"><span class="hb-spec-title">${AX.esc(ms.title)}</span></span>`;
          btn.onclick = () => ctx.select(ms.id);
          btn.ondblclick = () => ctx.open(ms.id);
          colRow.append(btn);
          nodes[ms.id] = btn;
        });

        // All works as deterministic morphological silhouettes
        ctx.works.forEach((w, idx) => {
          fig++;
          const btn = document.createElement('button');
          btn.className = 'hb-spec';
          btn.dataset.id = w.id;
          btn.title = w.title + (w.author ? ' — ' + w.author : '');
          const surname = (w.authorSort || w.author || '').split(',')[0];
          btn.innerHTML =
            `<span class="hb-spec-num">${fig}</span>` +
            `<span class="hb-spec-body">${workSVG(w, todayIso, 66)}</span>` +
            `<span class="hb-spec-txt"><span class="hb-spec-title">${AX.esc(w.short || w.title)}</span>` +
            `<span class="hb-spec-sub">${AX.esc(surname)}</span></span>`;
          btn.onclick = () => ctx.select(w.id);
          btn.ondblclick = () => ctx.open(w.id);
          grid.append(btn);
          nodes[w.id] = btn;
          workBtns.push(btn);
          workIdx.set(w.id, idx);
        });

        const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
        let pages = [[0, workBtns.length]];
        let currentPage = 0;
        let lastSelected = null;
        let lastCtx = ctx;

        function pageOfWork(id) {
          if (!workIdx.has(id)) return -1;
          const idx = workIdx.get(id);
          for (let p = 0; p < pages.length; p++) {
            if (idx >= pages[p][0] && idx < pages[p][1]) return p;
          }
          return 0;
        }

        function renderPager() {
          pager.innerHTML = '';
          if (pages.length <= 1) {
            pager.hidden = true;
            return;
          }
          pager.hidden = false;
          const prev = document.createElement('button');
          prev.type = 'button';
          prev.className = 'hb-pg hb-pg-nav';
          prev.textContent = '‹';
          prev.title = 'Previous plate';
          prev.setAttribute('aria-label', 'Previous plate');
          prev.disabled = currentPage <= 0;
          prev.onclick = () => showPage(currentPage - 1);
          pager.append(prev);

          const matches = lastCtx && lastCtx.matches;
          pages.forEach(([s, e], p) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'hb-pg' + (p === currentPage ? ' on' : '');
            const rn = ROMAN[p] || String(p + 1);
            b.textContent = rn;
            b.title = `Plate ${rn} of ${pages.length}`;
            b.setAttribute('aria-label', `Plate ${rn} of ${pages.length}`);
            if (p === currentPage) b.setAttribute('aria-current', 'page');
            if (matches && matches.size) {
              let hit = false;
              for (let i = s; i < e; i++) {
                if (matches.has(workBtns[i].dataset.id)) { hit = true; break; }
              }
              if (hit) b.classList.add('has-match');
            }
            b.onclick = () => showPage(p);
            pager.append(b);
          });

          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'hb-pg hb-pg-nav';
          next.textContent = '›';
          next.title = 'Next plate';
          next.setAttribute('aria-label', 'Next plate');
          next.disabled = currentPage >= pages.length - 1;
          next.onclick = () => showPage(currentPage + 1);
          pager.append(next);
        }

        function showPage(p) {
          currentPage = clamp(p, 0, Math.max(0, pages.length - 1));
          const [start, end] = pages[currentPage] || [0, workBtns.length];
          for (let i = 0; i < workBtns.length; i++) {
            workBtns[i].classList.toggle('hb-off', i < start || i >= end);
          }
          renderPager();
        }

        function update(c) {
          lastCtx = c;
          for (const id in nodes) {
            const n = nodes[id];
            n.classList.toggle('on', id === c.selected);
            // The selected book is always shown at full strength, even when it does not match the Find.
            n.classList.toggle('dim', !!(c.matches && !c.matches.has(id)) && id !== c.selected);
          }
          if (c.selected !== lastSelected) {
            lastSelected = c.selected;
            const targetPage = pageOfWork(c.selected);
            if (targetPage >= 0 && targetPage !== currentPage) {
              showPage(targetPage);
              return;
            }
          }
          renderPager();
        }
        el._update = update;

        // Wheel turns plates gently when paged
        let wheelLock = 0;
        cab.addEventListener('wheel', e => {
          if (pages.length <= 1 || Math.abs(e.deltaY) < 6) return;
          e.preventDefault();
          const now = performance.now();
          if (now - wheelLock < 220) return;
          wheelLock = now;
          showPage(currentPage + (e.deltaY > 0 ? 1 : -1));
        }, { passive: false });

        // On large monitors (1920 and 2560), fit all 92 specimens cleanly without paging while scaling
        // toward --ax-scale. On smaller viewports (1024, 1280, 1600), pack exact whole rows into
        // lithographic plates so no specimen is ever sliced at the bottom edge.
        let lastFit = '';
        function fit() {
          const want = AX.scale || 1, H = cab.clientHeight, W = cab.clientWidth;
          const key = W + 'x' + H + 'x' + want;
          if (!H || key === lastFit) return; lastFit = key;
          const cs = getComputedStyle(cab);
          const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
          const availH = H - padY;

          // Unhide all works momentarily so measurements reflect true rendered row heights
          for (let i = 0; i < workBtns.length; i++) workBtns[i].classList.remove('hb-off');

          if (want > 1) {
            inner.classList.add('hb-big');
            pager.hidden = true;
            const measure = (cols, z) => {
              inner.style.setProperty('--hb-cols', cols);
              inner.style.setProperty('--hb-s', z);
              return (grid.offsetTop + grid.offsetHeight) * z;
            };
            let best = { z: 0, cols: 15 };
            for (const cols of [15, 16, 17, 18]) {
              let z = want;
              if (measure(cols, z) <= availH) {
                best = { z, cols };
                break;
              }
              if (measure(cols, 1) <= availH) {
                let lo = 1, hi = want;
                for (let k = 0; k < 10; k++) {
                  const mid = (lo + hi) / 2;
                  if (measure(cols, mid) <= availH) lo = mid; else hi = mid;
                }
                const zFit = Math.floor(lo * 1000) / 1000;
                if (zFit > best.z) best = { z: zFit, cols };
              }
            }
            if (best.z >= 1) {
              inner.style.setProperty('--hb-cols', best.cols);
              inner.style.setProperty('--hb-s', best.z);
              pages = [[0, workBtns.length]];
              showPage(0);
              return;
            }
          }

          // Whole-row plate packing for viewports where all 92 don't fit at once
          inner.classList.remove('hb-big');
          inner.style.setProperty('--hb-s', 1);
          const innerW = inner.clientWidth || (W - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
          const gcs = getComputedStyle(grid);
          const gapX = parseFloat(gcs.columnGap) || 5;
          const gapY = parseFloat(gcs.rowGap) || 4;
          const minCell = W <= 1360 ? 114 : 126;
          const cols = Math.max(6, Math.floor((innerW + gapX) / (minCell + gapX)));
          inner.style.setProperty('--hb-cols', cols);

          // Measure colonies + grid header offset, and reserve pager space if multiple plates are needed
          const colCS = getComputedStyle(colRow);
          const colUsed = colRow.offsetHeight + parseFloat(colCS.marginBottom);
          const totalGridH = grid.offsetHeight;
          const noPagerAvail = Math.floor(availH - colUsed - 2);

          if (totalGridH <= noPagerAvail) {
            pages = [[0, workBtns.length]];
            showPage(0);
            return;
          }

          // Measure exact pager height by ensuring it's laid out
          pager.hidden = false;
          if (!pager.childElementCount) {
            const probe = document.createElement('button');
            probe.className = 'hb-pg';
            probe.textContent = 'I';
            pager.append(probe);
          }
          const pcs = getComputedStyle(pager);
          const pagerUsed = pager.offsetHeight + parseFloat(pcs.marginTop);
          const gridAvailH = Math.max(100, Math.floor(availH - colUsed - pagerUsed - 2));

          const nextPages = [];
          const totalRows = Math.ceil(workBtns.length / cols);
          let pageStart = 0;
          let accH = 0;
          for (let r = 0; r < totalRows; r++) {
            const s = r * cols;
            const e = Math.min(workBtns.length, s + cols);
            // Every cell in a CSS Grid row stretches to the row height, so max(offsetHeight) is exact
            let rowH = 0;
            for (let i = s; i < e; i++) {
              const h = workBtns[i].offsetHeight;
              if (h > rowH) rowH = h;
            }
            const need = accH === 0 ? rowH : accH + gapY + rowH;
            if (accH > 0 && need > gridAvailH) {
              nextPages.push([pageStart, s]);
              pageStart = s;
              accH = rowH;
            } else {
              accH = need;
            }
          }
          if (pageStart < workBtns.length) nextPages.push([pageStart, workBtns.length]);
          pages = nextPages.length ? nextPages : [[0, workBtns.length]];

          const selPage = pageOfWork(lastCtx && lastCtx.selected);
          showPage(selPage >= 0 ? selPage : currentPage);
        }
        fit();
        if (document.fonts) document.fonts.ready.then(() => { lastFit = ''; fit(); });
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (el.isConnected) fit(); }).observe(cab);
        requestAnimationFrame(() => update(ctx));
      },

      /* ---------- 2. ORNAMENT: SUBTLE STAGE-MICROMETER OUTER EDGE TICKS ---------- */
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
        const L = Math.max(8, colR.left - pageR.left - realGutter - straddle);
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
    decorate(main, ctx, AX) {
      // Unique deterministic cut-paper silhouette per agent slip
      main.querySelectorAll('.mk-agent[data-agent]').forEach((el, idx) => {
        if (el.classList.contains('am-badge')) return;
        const aid = el.dataset.agent;
        const key = (el.textContent || '').slice(0, 48) + '#' + idx;
        el.style.setProperty('--hb-cut', cutOf(aid, key));
      });


      // Deterministic foraminifer figure in Your memory entry header
      if (ctx.surface === 'human-memory') {
        const entry = main.querySelector('.page.memory.you .entry');
        const r = AX.state.route || {};
        if (entry && !entry.querySelector('.hb-entry-fig') && (!r.arg || !r.arg.startsWith('notes'))) {
          const mid = r.arg && AX.A.get(r.arg) ? r.arg : ((entry.closest('.page').querySelector('.mem-index .mi.on') || {}).dataset || {}).id;
          const m = AX.A.get(mid);
          if (m && m.kind) {
            const fig = document.createElement('div');
            fig.className = 'hb-entry-fig';
            fig.setAttribute('aria-hidden', 'true');
            fig.innerHTML = drawForam(m).svg(88);
            entry.prepend(fig);
          }
        }
      }

      // Deterministic dark-field skeleton figure in Agents' memory header
      if (ctx.surface === 'agent-memory') {
        const entry = main.querySelector('.page.memory.agents .am-entry');
        if (entry && !entry.querySelector('.hb-entry-fig')) {
          const aid = entry.dataset.agent || 'claude';
          const r = AX.state.route || {};
          const itemId = ((r.arg || '').split('/')[1]) || 'self';
          const ag = AX.A.agent(aid);
          let item = null;
          if (ag && ag.memory && itemId !== 'self') {
            const m = ag.memory;
            item = m.hypotheses.find(x => x.id === itemId) && Object.assign({ kind: 'hypothesis' }, m.hypotheses.find(x => x.id === itemId))
              || m.understanding.find(x => x.id === itemId) && Object.assign({ kind: 'understanding' }, m.understanding.find(x => x.id === itemId))
              || m.interpretations.find(x => x.id === itemId) && Object.assign({ kind: 'interpretation' }, m.interpretations.find(x => x.id === itemId))
              || m.research.find(x => x.id === itemId) && Object.assign({ kind: 'research' }, m.research.find(x => x.id === itemId));
          }
          const fig = document.createElement('div');
          fig.className = 'hb-entry-fig';
          fig.setAttribute('aria-hidden', 'true');
          fig.innerHTML = agentItemSVG(aid, item, 88);
          entry.prepend(fig);
        }
      }
    },
  });
})();
