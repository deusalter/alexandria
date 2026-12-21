/* Legenda — asemic.js
 * A writing engine for four hands that cannot be read.
 *
 * The script is generated from real text. Each Latin letter selects a form of the same
 * class (x-height / narrow / wide / ascender / descender / capital), so a word keeps its
 * true outline; several letters share a form and forms change with position, so nothing
 * can be read back. A "hand" is a set of forms plus a pen (nib model, slant, joining).
 *
 * Units inside a glyph: 1 = x-height; baseline y = 0; y grows upward.
 * Output: SVG path data (a filled ribbon), usable in <path d> and in new Path2D(d).
 */
(function () {
  'use strict';
  const LG = window.LG;
  const J = 0.14; // height at which cursive forms join

  /* ------------------------------------------------------------------ geometry */

  function emitRun(run, out, dens) {
    const n = run.length;
    for (let i = 0; i < n - 1; i++) {
      const p0 = run[Math.max(0, i - 1)], p1 = run[i], p2 = run[i + 1], p3 = run[Math.min(n - 1, i + 2)];
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const k = Math.max(2, Math.min(10, Math.ceil(len * dens)));
      for (let s = out.length ? 1 : 0; s <= k; s++) {
        const t = s / k, t2 = t * t, t3 = t2 * t;
        if (n === 2) { out.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]); continue; }
        out.push([
          0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
          0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
        ]);
      }
    }
  }
  /* pts: [[x, y, corner?]] -> dense polyline. A corner (third value 1) breaks the curve. */
  function smoothStroke(pts, dens) {
    const out = [];
    let run = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      run.push(pts[i]);
      if (pts[i][2] || i === pts.length - 1) { emitRun(run, out, dens); run = [pts[i]]; }
    }
    return out;
  }

  const r1 = (v) => Math.round(v * 10) / 10;

  /* A pen dragged along a polyline (px, y down) -> closed ribbon path. */
  function ribbon(P, nib, u) {
    const n = P.length;
    if (n < 2) return '';
    const L = new Array(n), R = new Array(n);
    if (nib.type === 'broad') {
      const hw = nib.w * u * 0.5, ox = Math.cos(nib.angle) * hw, oy = -Math.sin(nib.angle) * hw;
      for (let i = 0; i < n; i++) { L[i] = [P[i][0] + ox, P[i][1] + oy]; R[i] = [P[i][0] - ox, P[i][1] - oy]; }
    } else {
      const hw = new Array(n), T = new Array(n);
      for (let i = 0; i < n; i++) {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1];
        const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
        T[i] = [tx, ty];
        if (nib.type === 'pointed') { const d = Math.max(0, ty); hw[i] = (nib.min + (nib.max - nib.min) * Math.pow(d, 1.4)) * u * 0.5; }
        else hw[i] = nib.w * u * 0.5;
      }
      if (nib.type === 'pointed') { // low-pass so pressure swells
        for (let pass = 0; pass < 2; pass++) for (let i = 1; i < n - 1; i++) hw[i] = (hw[i - 1] + 2 * hw[i] + hw[i + 1]) / 4;
        hw[0] *= 0.6; hw[n - 1] *= 0.5;
      }
      for (let i = 0; i < n; i++) { const ox = -T[i][1] * hw[i], oy = T[i][0] * hw[i]; L[i] = [P[i][0] + ox, P[i][1] + oy]; R[i] = [P[i][0] - ox, P[i][1] - oy]; }
    }
    let d = 'M' + r1(L[0][0]) + ' ' + r1(L[0][1]);
    for (let i = 1; i < n; i++) d += 'L' + r1(L[i][0]) + ' ' + r1(L[i][1]);
    for (let i = n - 1; i >= 0; i--) d += 'L' + r1(R[i][0]) + ' ' + r1(R[i][1]);
    return d + 'Z';
  }
  /* A ruled pen: every segment a rectangle with square ends, so corners stay square. */
  function squarePath(P, hw) {
    let d = '';
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const l = Math.hypot(tx, ty); if (l < 0.01) continue; tx /= l; ty /= l;
      const ox = -ty * hw, oy = tx * hw, ex = tx * hw, ey = ty * hw;
      d += 'M' + r1(a[0] - ex + ox) + ' ' + r1(a[1] - ey + oy) + 'L' + r1(b[0] + ex + ox) + ' ' + r1(b[1] + ey + oy) + 'L' + r1(b[0] + ex - ox) + ' ' + r1(b[1] + ey - oy) + 'L' + r1(a[0] - ex - ox) + ' ' + r1(a[1] - ey - oy) + 'Z';
    }
    return d;
  }
  function ringPath(cx, cy, r) {
    return 'M' + r1(cx - r) + ' ' + r1(cy) + 'a' + r1(r) + ' ' + r1(r) + ' 0 1 0 ' + r1(2 * r) + ' 0a' + r1(r) + ' ' + r1(r) + ' 0 1 0 ' + r1(-2 * r) + ' 0Z';
  }

  /* ------------------------------------------------------------------ the four hands */

  const NARROW = 'ijltfr', WIDE = 'mw', ASC = 'bdfhklt', DESC = 'gjpqy';

  /* -- ARCHIVE: the compiler's running hand. Broad nib, connected, thick and thin. */
  const archive = (function () {
    const F = {};
    const W = 0.98, Wn = 0.56, Ww = 1.5;
    const arch = (w, h) => [[0, J], [w * 0.2, h * 0.68], [w * 0.5, h], [w * 0.76, h * 0.78], [w * 0.74, 0.32], [w, J]];
    const cup = (w, h) => [[0, J], [w * 0.14, h * 0.98, 1], [w * 0.2, 0.42], [w * 0.45, 0.04], [w * 0.7, 0.42], [w * 0.76, h * 0.98, 1], [w * 0.8, 0.4], [w, J]];
    const under = (w) => [[0, J], [w * 0.3, 0.7], [w * 0.56, 1.0], [w * 0.74, 0.7], [w * 0.5, 0.1], [w * 0.26, -0.3], [w * 0.1, -0.08], [w * 0.36, 0.16], [w * 0.74, 0.1], [w, J]];
    const loop = (w) => [[0, J], [w * 0.5, 0.5], [w * 0.7, 0.86], [w * 0.46, 1.02], [w * 0.22, 0.66], [w * 0.4, 0.14], [w * 0.72, 0.03], [w, J]];
    const knot = (w) => [[0, J], [w * 0.3, 0.66], [w * 0.52, 1.0], [w * 0.7, 0.8], [w * 0.5, 0.52], [w * 0.28, 0.62], [w * 0.38, 0.86], [w * 0.62, 0.5], [w * 0.6, 0.1], [w, J]];
    const dip = (w) => [[0, J], [w * 0.24, 1.0, 1], [w * 0.3, 0.3], [w * 0.4, -0.22], [w * 0.6, -0.26], [w * 0.7, 0.0], [w, J]];
    const peak = (w) => [[0, J], [w * 0.34, 1.02, 1], [w * 0.5, 0.36], [w * 0.74, 0.66], [w * 0.6, 0.9], [w * 0.46, 0.62], [w * 0.74, 0.06], [w, J]];
    const hump = (w) => [[0, J], [w * 0.12, 0.7], [w * 0.32, 1], [w * 0.5, 0.6], [w * 0.4, 0.16], [w * 0.22, 0.3], [w * 0.5, 0.46], [w * 0.78, 0.2], [w, J]];
    const curl = (w) => [[0, J], [w * 0.5, 0.3], [w * 0.74, 0.7], [w * 0.56, 1.0], [w * 0.34, 0.86], [w * 0.4, 0.62], [w * 0.56, 0.7], [w * 0.5, 0.84], [w * 0.7, 0.4], [w * 0.74, 0.08], [w, J]];
    const tallLoop = (w, h) => [[0, J], [w * 0.52, 0.9], [w * 0.7, h * 0.82], [w * 0.52, h], [w * 0.3, h * 0.84], [w * 0.3, 0.5], [w * 0.5, 0.06], [w, J]];
    const stem = (w, h) => [[0, J], [w * 0.2, h * 0.5], [w * 0.3, h, 1], [w * 0.52, h * 0.92], [w * 0.34, h * 0.8, 1], [w * 0.32, 0.2], [w * 0.5, 0.03], [w, J]];
    const crook = (w, h) => [[0, J], [w * 0.4, 0.8], [w * 0.5, h * 0.8], [w * 0.3, h], [w * 0.06, h * 0.86], [w * 0.2, h * 0.7], [w * 0.4, h * 0.82, 1], [w * 0.42, 0.2], [w * 0.6, 0.03], [w, J]];
    const downLoop = (w, d) => [[w * 0.74, 0.96, 1], [w * 0.74, d * 0.5], [w * 0.56, d], [w * 0.3, d * 0.8], [w * 0.5, d * 0.24], [w, J]];
    const downHook = (w, d) => [[w * 0.7, 0.9, 1], [w * 0.66, d * 0.6], [w * 0.8, d], [w * 1.0, d * 0.8], [w * 0.9, d * 0.4], [w, J]];
    const join = (A, B, dx) => [...A.slice(0, -1), ...B.slice(1).map((p) => [p[0] + dx, p[1], p[2]])];
    F.a = { w: W * 0.9, s: [knot(W * 0.9)] };
    F.c = { w: W * 0.84, s: [dip(W * 0.84)] };
    F.e = { w: W * 0.9, s: [hump(W * 0.9)] };
    F.n = { w: W, s: [peak(W)] };
    F.o = { w: W, s: [under(W)] };
    F.s = { w: W * 0.8, s: [loop(W * 0.8)] };
    F.u = { w: W, s: [curl(W)] };
    F.v = { w: W * 0.84, s: [arch(W * 0.84, 1)], m: 'dot2' };
    F.x = { w: W, s: [cup(W, 1)], m: 'bar' };
    F.z = { w: W, s: [dip(W)], m: 'dot2' };
    F.i = { w: Wn, s: [[[0, J], [Wn * 0.5, 0.7], [Wn * 0.56, 1.0], [Wn * 0.3, 0.92], [Wn * 0.4, 0.3], [Wn, J]]] };
    F.r = { w: Wn * 1.1, s: [[[0, J], [Wn * 0.3, 1.0, 1], [Wn * 0.4, 0.3], [Wn * 0.5, -0.12], [Wn * 0.8, 0.0], [Wn * 1.1, J]]] };
    F.m = { w: Ww, s: [join(peak(Ww * 0.52), hump(Ww * 0.5), Ww * 0.5)] };
    F.w = { w: Ww, s: [join(curl(Ww * 0.52), dip(Ww * 0.5), Ww * 0.5)] };
    F.l = { w: Wn * 1.1, s: [stem(Wn * 1.1, 1.9)] };
    F.t = { w: Wn * 1.2, s: [crook(Wn * 1.2, 1.8)] };
    F.f = { w: Wn * 1.2, s: [[[0, J], [Wn * 0.6, 1.0], [Wn * 0.78, 1.7], [Wn * 0.56, 1.98], [Wn * 0.36, 1.6], [Wn * 0.4, 0.2], [Wn * 0.3, -0.5], [Wn * 0.5, -0.62], [Wn * 0.66, -0.1], [Wn * 1.2, J]]] };
    F.b = { w: W, s: [join(crook(W * 0.5, 1.9), hump(W * 0.6), W * 0.4)] };
    F.d = { w: W * 1.04, s: [join(knot(W * 0.6), stem(W * 0.5, 1.9), W * 0.54)] };
    F.h = { w: W * 1.04, s: [join(tallLoop(W * 0.5, 1.92), dip(W * 0.6), W * 0.44)] };
    F.k = { w: W, s: [join(stem(W * 0.5, 1.86), loop(W * 0.6), W * 0.4)], m: 'bar' };
    F.g = { w: W, s: [[...peak(W).slice(0, 5), ...downLoop(W, -0.95)]] };
    F.y = { w: W, s: [[...hump(W).slice(0, 4), ...downHook(W, -0.9)]] };
    F.p = { w: W, s: [[[0, J], [W * 0.2, 0.98, 1], [W * 0.22, -0.9, 1], [W * 0.26, 0.3], [W * 0.5, 1.0], [W * 0.76, 0.7], [W * 0.6, 0.12], [W * 0.36, 0.24], [W, J]]] };
    F.q = { w: W, s: [[...curl(W).slice(0, 8), ...downLoop(W, -0.86)]] };
    F.j = { w: Wn * 1.1, s: [[[0, J], [Wn * 0.36, 0.98, 1], [Wn * 0.42, -0.5], [Wn * 0.2, -0.94], [Wn * -0.1, -0.66], [Wn * 0.4, -0.12], [Wn * 1.1, J]]] };
    const cap = [
      (w) => [[[w * -0.1, 1.5], [w * 0.16, 2.02], [w * 0.56, 1.94], [w * 0.6, 1.4], [w * 0.2, 0.9], [w * 0.14, 0.36], [w * 0.42, 0.02], [w * 0.8, 0.2], [w, J]], [[w * 0.0, 1.16], [w * 0.7, 1.3]]],
      (w) => [[[w * 0.1, 0.5], [w * 0.0, 1.5], [w * 0.3, 2.04], [w * 0.62, 1.7], [w * 0.4, 1.18], [w * 0.2, 1.3], [w * 0.5, 0.7], [w * 0.42, 0.14], [w * 0.7, 0.02], [w, J]]],
      (w) => [[[w * 0.5, 2.02], [w * 0.14, 1.72], [w * 0.1, 0.5], [w * 0.4, 0.02], [w * 0.74, 0.3], [w * 0.7, 0.92], [w * 0.38, 1.1], [w * 0.5, 0.6], [w, J]], [[w * 0.42, 2.26], [w * 0.9, 2.1]]],
      (w) => [[[w * -0.06, 1.86], [w * 0.4, 2.02, 1], [w * 0.36, 0.3], [w * 0.5, 0.02], [w * 0.7, 0.5], [w * 0.74, 1.2], [w * 0.56, 1.5], [w * 0.4, 1.2], [w * 0.8, 0.3], [w, J]]],
    ];
    return {
      id: 'archive', connected: true, slant: 0.1, xh: 0.5, nib: { type: 'broad', angle: 0.62, w: 0.21 }, hair: 0.55,
      forms: F, caps: cap, capW: 1.36, jitter: 0.03, space: 0.5, track: 0, finalTail: true, fit: 0.9,
    };
  })();

  /* -- CLAUDE: the close reader. Small upright minims, disconnected, fine pointed pen. */
  const claude = (function () {
    const F = {};
    const M = (x, top, bot) => [[x - 0.09, top - 0.14], [x, top, 1], [x, bot + 0.02, 1], [x + 0.1, bot + 0.14]];
    const B = (x, top, bot) => [[x, top, 1], [x, bot]];
    const dia = (x, y, r) => [[x, y + r, 1], [x - r * 0.8, y, 1], [x, y - r, 1], [x + r * 0.8, y, 1], [x, y + r]];
    const W = 0.7, Wn = 0.4, Ww = 1.06, T = 2.12;
    F.a = { w: W, s: [M(0.14, 1, 0), [[0.14, 0.04, 1], [0.4, 0.1], [0.5, 0.4], [0.42, 0.64]]] };
    F.c = { w: W * 0.9, s: [[[0.5, 0.56, 1], [0.5, 1, 1], [0.14, 1, 1], [0.14, 0.0]]] };
    F.e = { w: W * 0.86, s: [dia(0.3, 0.5, 0.5)] };
    F.n = { w: W, s: [M(0.14, 1, 0), [[0.14, 0.84], [0.42, 1, 1], [0.44, -0.24], [0.3, -0.4]]] };
    F.o = { w: W * 0.9, s: [dia(0.3, 0.5, 0.5), [[0.3, 0.7, 1], [0.3, 0.3]]] };
    F.s = { w: W * 0.84, s: [[[0.5, 1, 1], [0.12, 0.56, 1], [0.5, 0.56, 1], [0.12, 0.0]]] };
    F.u = { w: W, s: [M(0.14, 1, 0), [[0.14, 0.06, 1], [0.44, 0.56]], B(0.44, 0.6, 0)] };
    F.v = { w: W * 0.8, s: [[[0.1, 1, 1], [0.46, 0.5, 1], [0.1, 0]]] };
    F.x = { w: W, s: [M(0.3, 1, 0), [[0.04, 0.6], [0.56, 0.66]]] };
    F.z = { w: W, s: [B(0.14, 1, 0), B(0.46, 1, 0), [[0.14, 0.04, 1], [0.46, 0.96]]] };
    F.i = { w: Wn, s: [M(0.16, 1, 0), [[0.16, 0.5, 1], [0.34, 0.6]]] };
    F.r = { w: Wn * 1.2, s: [M(0.14, 1, 0), [[0.14, 0.0], [0.44, 0.02]]] };
    F.m = { w: Ww, s: [B(0.14, 1, 0.16), [[0.14, 0.16], [0.28, 0.0], [0.42, 0.16, 1], [0.42, 1, 1], [0.42, 0.16], [0.56, 0.0], [0.7, 0.16, 1], [0.7, 1, 1], [0.7, 0.02, 1], [0.8, 0.14]]] };
    F.w = { w: Ww, s: [dia(0.26, 0.5, 0.5), dia(0.7, 0.5, 0.5)] };
    F.l = { w: Wn, s: [[[-0.04, T - 0.2], [0.16, T, 1], [0.16, 0.02, 1], [0.26, 0.14]]] };
    F.t = { w: Wn * 1.2, s: [M(0.16, T * 0.86, 0), [[0.16, 1.44], [0.46, 1.5]]] };
    F.f = { w: Wn * 1.2, s: [[[-0.02, T - 0.36], [0.1, T], [0.24, T - 0.2], [0.2, -0.3]]] };
    F.b = { w: W, s: [M(0.14, T, 0), [[0.14, 1.0, 1], [0.5, 0.5, 1], [0.14, 0.0]]] };
    F.d = { w: W, s: [[[0.46, 1.0, 1], [0.1, 0.5, 1], [0.46, 0.0]], M(0.46, T, 0)] };
    F.h = { w: W, s: [M(0.14, T, 0), [[0.14, 0.04], [0.44, 0.04]], B(0.44, 0.9, 0.04)] };
    F.k = { w: W * 0.8, s: [M(0.14, T, 0), M(0.34, T, 0)] };
    F.g = { w: W, s: [dia(0.3, 0.5, 0.5), [[0.3, 0.0, 1], [0.22, -0.5], [0.06, -0.86]]] };
    F.y = { w: W, s: [[[0.1, 1, 1], [0.46, 0.5, 1], [0.1, 0.0]], [[0.46, 0.5, 1], [0.46, -0.9]]] };
    F.p = { w: W, s: [[[0.48, 0.8], [0.4, 1, 1], [0.14, 1, 1], [0.14, -0.9]]] };
    F.q = { w: W, s: [dia(0.26, 0.5, 0.5), [[0.5, 1.0, 1], [0.5, -0.9]]] };
    F.j = { w: Wn, s: [[[0.06, 0.86], [0.16, 1, 1], [0.16, -0.9]], [[0.16, 0.1, 1], [0.34, 0.2]]] };
    const cap = [
      () => [B(0.1, T, 0.02), B(0.24, T, 0.02), [[0.0, T], [0.66, T]], [[0.0, 0.0], [0.36, 0.0]]],
      () => [B(0.1, T, 0.02), B(0.24, T, 0.02), [[0.24, T, 1], [0.62, 1.5, 1], [0.24, 1.0]], [[0.0, 0.0], [0.36, 0.0]]],
      () => [[[0.36, T, 1], [0.06, 1.06, 1], [0.36, 0.0, 1], [0.66, 1.06, 1], [0.36, T]], B(0.36, 1.5, 0.6)],
      () => [B(0.1, T, 0.02), B(0.24, T, 0.02), B(0.6, T, 0.02), [[0.24, 0.04, 1], [0.6, T - 0.04]]],
    ];
    return {
      id: 'claude', salt: 2, connected: false, slant: 0.02, xh: 0.47, nib: { type: 'pointed', min: 0.03, max: 0.14 }, hair: 0.35,
      forms: F, caps: cap, capW: 0.92, jitter: 0.012, space: 0.78, track: 0.11, fit: 0.96, narrow: 0.64, minim: true,
    };
  })();

  /* -- CODEX: the philologist-engineer. Forms hang from a ruled headline; tally bars. */
  const codex = (function () {
    const F = {};
    const W = 0.78, Wn = 0.42, Ww = 1.12, c = (pts) => pts.map((p) => [p[0], p[1], 1]);
    F.a = { w: W, s: [c([[0.14, 1], [0.14, 0.04], [0.52, 0.04], [0.52, 0.42]])] };
    F.c = { w: W * 0.9, s: [c([[0.14, 1], [0.14, 0.5], [0.5, 0.5], [0.5, 0.04]])] };
    F.e = { w: W, s: [c([[0.14, 1], [0.14, 0.36], [0.52, 0.36], [0.52, 1]])] };
    F.n = { w: W, s: [c([[0.14, 1], [0.14, 0.04], [0.54, 0.04]]), c([[0.38, 1], [0.38, 0.46]])] };
    F.o = { w: W, s: [c([[0.52, 1], [0.52, 0.6], [0.14, 0.6], [0.14, 0.04], [0.52, 0.04]])] };
    F.s = { w: W * 0.9, s: [c([[0.3, 1], [0.3, 0.04]]), c([[0.1, 0.42], [0.5, 0.42]])] };
    F.u = { w: W, s: [c([[0.14, 1], [0.14, 0.04], [0.54, 0.04], [0.54, 0.62], [0.34, 0.62], [0.34, 0.32]])] };
    F.v = { w: W * 0.9, s: [c([[0.14, 1], [0.14, 0.3]]), c([[0.44, 1], [0.44, 0.04], [0.14, 0.04]])] };
    F.x = { w: W, s: [c([[0.14, 1], [0.14, 0.04]]), c([[0.34, 1], [0.34, 0.04]]), c([[0.02, 0.34], [0.5, 0.64]])] };
    F.z = { w: W, s: [c([[0.14, 1], [0.14, 0.6], [0.5, 0.6], [0.5, 0.2], [0.14, 0.2], [0.14, 0.04]])] };
    F.i = { w: Wn, s: [c([[0.16, 1], [0.16, 0.34]])], m: 'sq' };
    F.r = { w: Wn * 1.2, s: [c([[0.16, 1], [0.16, 0.04]])] };
    F.m = { w: Ww, s: [c([[0.14, 1], [0.14, 0.1]]), c([[0.36, 1], [0.36, 0.1]]), c([[0.58, 1], [0.58, 0.1]]), c([[0.8, 1], [0.8, 0.1]]), c([[0.04, 0.26], [0.92, 0.66]])] };
    F.w = { w: Ww, s: [c([[0.14, 1], [0.14, 0.04], [0.44, 0.04], [0.44, 0.6]]), c([[0.66, 1], [0.66, 0.04], [0.92, 0.04]])] };
    F.l = { w: Wn, s: [c([[0.16, 1.6], [0.16, 0.04]])] };
    F.t = { w: Wn * 1.3, s: [c([[0.16, 1], [0.16, 1.5], [0.44, 1.5]]), c([[0.16, 1], [0.16, 0.04]])] };
    F.f = { w: Wn * 1.3, s: [c([[0.16, 1.62], [0.16, 0.04]]), c([[0.02, 1.34], [0.42, 1.34]])] };
    F.b = { w: W, s: [c([[0.14, 1.6], [0.14, 0.04], [0.52, 0.04], [0.52, 0.56], [0.14, 0.56]])] };
    F.d = { w: W, s: [c([[0.52, 1.6], [0.52, 0.04], [0.14, 0.04], [0.14, 0.56]])] };
    F.h = { w: W, s: [c([[0.14, 1.6], [0.14, 0.04]]), c([[0.5, 1], [0.5, 0.04]])] };
    F.k = { w: W, s: [c([[0.14, 1.6], [0.14, 0.04]]), c([[0.14, 0.52], [0.5, 0.52], [0.5, 0.04]])] };
    F.g = { w: W, s: [c([[0.14, 1], [0.14, 0.4], [0.5, 0.4]]), c([[0.5, 1], [0.5, -0.62], [0.14, -0.62]])] };
    F.y = { w: W, s: [c([[0.14, 1], [0.14, 0.4], [0.5, 0.4], [0.5, 1]]), c([[0.32, 0.4], [0.32, -0.7]])] };
    F.p = { w: W, s: [c([[0.14, 1], [0.14, -0.7]]), c([[0.14, 0.3], [0.52, 0.3], [0.52, 1]])] };
    F.q = { w: W, s: [c([[0.5, 1], [0.5, -0.7], [0.74, -0.7]]), c([[0.14, 1], [0.14, 0.3], [0.5, 0.3]])] };
    F.j = { w: Wn, s: [c([[0.16, 1], [0.16, -0.62], [-0.06, -0.62]])], m: 'sq' };
    const cap = [
      () => [c([[0.1, 1.7], [0.1, 0.04], [0.6, 0.04]]), c([[0.24, 1.7], [0.24, 0.3], [0.6, 0.3]]), c([[0.0, 1.7], [0.66, 1.7]])],
      () => [c([[0.1, 1.7], [0.1, 0.04]]), c([[0.24, 1.7], [0.24, 0.04]]), c([[0.24, 1.7], [0.62, 1.7], [0.62, 1.0]])],
      () => [c([[0.1, 1.7], [0.6, 1.7], [0.6, 0.04], [0.1, 0.04], [0.1, 1.3]]), c([[0.34, 1.0], [0.34, 0.5]])],
    ];
    return {
      id: 'codex', salt: 3, connected: false, slant: 0, xh: 0.48, nib: { type: 'mono', w: 0.085 }, hair: 0.3, fit: 0.9,
      forms: F, caps: cap, capW: 0.86, jitter: 0.008, space: 0.62, track: 0, headline: true, dens: 1, cell: 0.9,
    };
  })();

  /* -- ANTIGRAVITY: the associative researcher. Wide slanted loops; rings tethered above. */
  const antigravity = (function () {
    const F = {};
    const W = 1.06, Wn = 0.6, Ww = 1.6;
    const lasso = (w, h) => [[0, J], [w * 0.62, h * 0.62], [w * 0.74, h * 0.94], [w * 0.5, h], [w * 0.26, h * 0.6], [w * 0.5, 0.1], [w, J]];
    const wave = (w, h) => [[0, J], [w * 0.28, h * 0.92], [w * 0.52, h * 0.5], [w * 0.7, 0.04], [w, J]];
    const eight = (w) => [[0, J], [w * 0.5, 0.52], [w * 0.74, 0.92], [w * 0.52, 1.0], [w * 0.38, 0.74], [w * 0.62, 0.36], [w * 0.5, 0.04], [w * 0.28, 0.2], [w * 0.5, 0.4], [w, J]];
    const spiral = (w) => [[0, J], [w * 0.4, 0.92], [w * 0.72, 0.74], [w * 0.7, 0.3], [w * 0.42, 0.18], [w * 0.3, 0.46], [w * 0.46, 0.66], [w * 0.58, 0.48], [w * 0.5, 0.36], [w * 0.74, 0.06], [w, J]];
    const hop = (w) => [[0, J], [w * 0.2, 0.7], [w * 0.42, 1.04], [w * 0.6, 0.6], [w * 0.52, 0.3], [w * 0.4, 0.56], [w * 0.64, 0.8], [w * 0.82, 0.3], [w, J]];
    const swing = (w, d) => [[w * 0.6, 0.8], [w * 0.5, d * 0.5], [w * 0.2, d], [w * -0.14, d * 0.7], [w * 0.3, d * 0.16], [w, J]];
    F.a = { w: W, s: [lasso(W, 1)] };
    F.c = { w: W * 0.84, s: [wave(W * 0.84, 1)] };
    F.e = { w: W * 0.9, s: [lasso(W * 0.9, 0.82)] };
    F.n = { w: W, s: [hop(W)] };
    F.o = { w: W, s: [spiral(W)], m: 'ring' };
    F.s = { w: W * 0.84, s: [eight(W * 0.84)] };
    F.u = { w: W, s: [[[0, J], [W * 0.18, 0.96], [W * 0.3, 0.4], [W * 0.5, 0.04], [W * 0.7, 0.5], [W * 0.78, 1.0], [W * 0.86, 0.5], [W, J]]] };
    F.v = { w: W * 0.84, s: [wave(W * 0.84, 1.1)] };
    F.x = { w: W, s: [eight(W)], m: 'ring' };
    F.z = { w: W, s: [hop(W)], m: 'ring' };
    F.i = { w: Wn, s: [[[0, J], [Wn * 0.5, 1.0], [Wn * 0.56, 0.5], [Wn, J]]], m: 'ring' };
    F.r = { w: Wn * 1.1, s: [[[0, J], [Wn * 0.4, 0.9], [Wn * 0.8, 1.0], [Wn * 0.64, 0.6], [Wn * 1.1, J]]] };
    F.m = { w: Ww, s: [[...hop(Ww * 0.52).slice(0, -1), ...lasso(Ww * 0.5, 1).map((p) => [p[0] + Ww * 0.5, p[1]])]] };
    F.w = { w: Ww, s: [[...wave(Ww * 0.46, 1).slice(0, -1), ...spiral(Ww * 0.56).map((p) => [p[0] + Ww * 0.44, p[1]])]] };
    F.l = { w: Wn * 1.2, s: [lasso(Wn * 1.2, 2.0)] };
    F.t = { w: Wn * 1.2, s: [[[0, J], [Wn * 0.7, 1.7], [Wn * 0.62, 0.8], [Wn * 0.7, 0.1], [Wn * 1.2, J]], [[Wn * -0.3, 1.3], [Wn * 1.9, 1.52]]] };
    F.f = { w: Wn * 1.3, s: [[[0, J], [Wn * 0.8, 1.5], [Wn * 0.86, 1.96], [Wn * 0.56, 1.9], [Wn * 0.5, 0.4], [Wn * 0.2, -0.7], [Wn * 0.56, -0.4], [Wn * 1.3, J]]] };
    F.b = { w: W, s: [[...lasso(W * 0.56, 1.96).slice(0, -1), ...wave(W * 0.5, 0.9).map((p) => [p[0] + W * 0.5, p[1]])]] };
    F.d = { w: W * 1.06, s: [[...lasso(W * 0.7, 1).slice(0, -1), [W * 0.7, J], [W * 1.02, 1.96], [W * 0.84, 1.2], [W * 0.84, 0.2], [W * 1.06, J]]] };
    F.h = { w: W * 1.06, s: [[...lasso(W * 0.52, 2.04).slice(0, -1), ...hop(W * 0.56).map((p) => [p[0] + W * 0.5, p[1]])]] };
    F.k = { w: W, s: [[...lasso(W * 0.52, 1.9).slice(0, -1), ...eight(W * 0.5).map((p) => [p[0] + W * 0.5, p[1]])]], m: 'ring' };
    F.g = { w: W, s: [[...lasso(W, 1).slice(0, 5), ...swing(W, -1.0)]] };
    F.y = { w: W, s: [[...wave(W, 1).slice(0, 2), [W * 0.44, 0.3], ...swing(W, -0.9)]] };
    F.p = { w: W, s: [[[0, J], [W * 0.3, 1.0], [W * 0.14, -0.9], [W * 0.3, 0.2], [W * 0.56, 0.96], [W * 0.76, 0.56], [W * 0.5, 0.12], [W, J]]] };
    F.q = { w: W, s: [[...spiral(W).slice(0, 6), ...swing(W, -0.8)]] };
    F.j = { w: Wn * 1.1, s: [[[0, J], [Wn * 0.56, 1.0], [Wn * 0.4, -0.5], [Wn * -0.2, -0.9], [Wn * 0.3, -0.2], [Wn * 1.1, J]]], m: 'ring' };
    const cap = [
      (w) => [[[w * -0.2, 0.7], [w * 0.1, 1.9], [w * 0.6, 2.2], [w * 0.74, 1.6], [w * 0.3, 1.0], [w * 0.24, 0.3], [w * 0.6, 0.04], [w, J]]],
      (w) => [[[w * 0.3, 2.2], [w * 0.0, 1.5], [w * 0.3, 1.0], [w * 0.66, 1.5], [w * 0.5, 2.0], [w * 0.2, 1.2], [w * 0.4, 0.1], [w, J]]],
      (w) => [[[w * -0.3, 1.9], [w * 0.5, 2.1], [w * 1.3, 1.86]], [[w * 0.5, 2.1, 1], [w * 0.34, 0.6], [w * 0.5, 0.06], [w, J]]],
    ];
    return {
      id: 'antigravity', salt: 4, connected: true, slant: 0.62, xh: 0.4, nib: { type: 'pointed', min: 0.03, max: 0.1 }, hair: 0.42, fit: 0.86,
      forms: F, caps: cap, capW: 1.2, jitter: 0.05, space: 0.3, track: 0, rise: 0.05, finalTail: true, vary: true, bounce: 0.2,
    };
  })();

  const HANDS = { archive, claude, codex, antigravity };

  /* ------------------------------------------------------------------ writing a word */

  const cache = new Map();

  /* Splits "word," into core letters and trailing/leading punctuation. */
  function parts(tok) {
    const m = /^([^\p{L}\p{N}]*)([\p{L}\p{N}][\p{L}\p{N}’'\-]*[\p{L}\p{N}]|[\p{L}\p{N}])?(.*)$/u.exec(tok) || [];
    return { pre: m[1] || '', core: m[2] || '', post: m[3] || '' };
  }
  function baseLetter(ch) {
    const l = ch.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()[0];
    if (!l) return null;
    if (l >= 'a' && l <= 'z') return l;
    if (l >= '0' && l <= '9') return 'lkhbdftlkh'[+l];
    return 'aeoun'[l.charCodeAt(0) % 5];
  }

  /* ------------------------------------------------------------------ the grammar
   * The script is lossy and positional, so it cannot be read back:
   *  - letters fall into outline classes (x-height, ascender, descender, wide); inside a class
   *    each hand keeps only a few forms, so several letters share one;
   *  - a letter takes a different form at the start, in the middle and at the end of a word;
   *  - the commonest pairs of letters are written as one tied sign (a ligature with a tie above);
   *  - the commonest short words are logograms: one tall sign with a determinative mark below.
   * Because all of this is driven by the real text, the script has the statistics of a language:
   * the same word always looks the same, frequent words recur, lengths and outlines are true.
   */
  const LOGO = ['the', 'and', 'of', 'to', 'a', 'in', 'that', 'it', 'was', 'is', 'he', 'i', 'his', 'with', 'as', 'for', 'but', 'not'];
  const LIG = ['th', 'he', 'in', 'er', 'an', 're', 'on', 'en', 'at', 'nd', 'st', 'es', 'ou', 'ea', 'ing', 'ion'];
  const PERM = {}; 'etaoinshrdlucmfwypvbgkjqxz'.split('').forEach((c, i) => { PERM[c] = (i * 7 + 3) % 26; });
  const POOLS = { x: 'aceonsuvxzir', asc: 'bdhkltf', desc: 'gjpqy', wide: 'mw' };
  const classOf = (b) => (POOLS.asc.includes(b) ? 'asc' : POOLS.desc.includes(b) ? 'desc' : POOLS.wide.includes(b) ? 'wide' : 'x');
  function pool(hand, cls) {
    hand._pools = hand._pools || {};
    if (hand._pools[cls]) return hand._pools[cls];
    const salt = LG.hash(hand.id + cls);
    let letters = POOLS[cls].split('').filter((c) => hand.forms[c]);
    // keep only some forms of each class: the fold that makes the script lossy
    const keep = { x: 7, asc: 4, desc: 3, wide: 2 }[cls];
    letters = letters.map((c, i) => [c, (LG.hash(c + salt) % 1000)]).sort((a, b) => a[1] - b[1]).slice(0, keep).map((x) => x[0]);
    return (hand._pools[cls] = letters.map((c) => hand.forms[c]));
  }
  function formFor(hand, b, pos) {
    const P = pool(hand, classOf(b));
    return P[(PERM[b] + pos * 5 + (hand.salt || 0)) % P.length] || hand.forms.a;
  }
  function scaleForm(f, k) { return { w: f.w * k, s: f.s.map((st) => st.map((p) => [p[0] * k, p[1], p[2]])), m: f.m }; }
  function joinForms(hand, A, B) {
    const s = A.s.slice(1).concat(B.s.slice(1).map((st) => st.map((p) => [p[0] + A.w, p[1], p[2]])));
    const a0 = A.s[0], b0 = B.s[0].map((p) => [p[0] + A.w, p[1], p[2]]);
    const first = hand.connected ? [...a0.slice(0, -1), ...b0.slice(1)] : null;
    return { w: A.w + B.w, s: first ? [first, ...s] : [a0, b0, ...s] };
  }

  /* word -> { d, w } at a given size. opts.width: fit to this width (px). */
  function word(handId, tok, size, opts) {
    opts = opts || {};
    const hand = HANDS[handId] || archive;
    const variant = (opts.variant || 0) % 3;
    const key = handId + '|' + tok + '|' + size + '|' + (opts.width ? Math.round(opts.width) : 0) + '|' + variant;
    const hit = cache.get(key);
    if (hit) return hit;

    const u = size * hand.xh;
    const { pre, core, post } = parts(tok);
    const seed = LG.hash(tok + handId) + variant * 977;
    const strokes = []; // unit-space strokes, each [[x,y,c]]
    const rings = []; // [x, y, r] in unit space
    let pen = 0;
    const glyphs = [];
    const lower = core.toLowerCase();
    const li = LOGO.indexOf(lower);
    if (li >= 0) glyphs.push({ b: lower[0], logo: li, cap: core[0] !== lower[0] });
    else for (let i = 0; i < core.length; i++) {
      const ch = core[i];
      if (ch === '’' || ch === "'" || ch === '-') { glyphs.push({ apos: ch }); continue; }
      const b = baseLetter(ch);
      if (!b) continue;
      const isCap = ch !== ch.toLowerCase() && ch === ch.toUpperCase() && /\p{L}/u.test(ch);
      const tri = lower.slice(i, i + 3), bi = lower.slice(i, i + 2);
      const lig = !isCap && (LIG.includes(tri) ? tri : LIG.includes(bi) ? bi : null);
      if (lig && /^[a-z]+$/.test(lig) && i > 0) { glyphs.push({ b, lig }); i += lig.length - 1; continue; }
      glyphs.push({ b, cap: isCap });
    }
    const nG = glyphs.length;

    let main = null;
    glyphs.forEach((g, gi) => {
      if (g.apos) {
        if (g.apos === '-') strokes.push([[pen + 0.06, 0.48, 1], [pen + 0.34, 0.5]]);
        else strokes.push([[pen + 0.12, 1.5, 1], [pen + 0.06, 1.2]]);
        pen += g.apos === '-' ? 0.4 : 0.2;
        main = null;
        return;
      }
      const code = g.b.charCodeAt(0);
      const pos = gi === 0 ? 0 : gi === nG - 1 ? 2 : 1;
      let form, w;
      if (g.logo != null) { // a logogram: one tall sign, a determinative below it
        const cw = hand.capW * 1.05;
        form = { w: cw, s: hand.caps[(g.logo * 5 + 1) % hand.caps.length](cw), m: 'det' + (g.logo % 3) };
        w = cw;
      } else if (g.cap) { w = hand.capW; form = { w, s: hand.caps[(PERM[g.b] + 2) % hand.caps.length](w) }; }
      else if (g.lig) { // a tied pair: two forms pressed together, a tie over them
        const ls = g.lig.split('');
        let f = scaleForm(formFor(hand, ls[0], pos), 0.74);
        for (let k = 1; k < ls.length; k++) f = joinForms(hand, f, scaleForm(formFor(hand, ls[k], pos === 0 ? 1 : pos), 0.74));
        form = f; form.m = 'tie'; w = form.w;
      } else { form = formFor(hand, g.b, pos); w = form.w; }
      const last = gi === glyphs.length - 1, first = gi === 0;
      // rhythm: each hand moves differently along the line, not only shapes differently
      if (hand.vary && g.logo == null && !g.cap) { const m0 = form.m; form = scaleForm(form, 0.7 + (((code * 13 + gi * 7 + seed) % 9) / 9) * 0.72); form.m = m0; w = form.w; }
      if (hand.narrow && g.logo == null) { const m0 = form.m; form = scaleForm(form, hand.narrow); form.m = m0; w = form.w; }
      const off = hand.cell ? Math.max(0, (hand.cell - w) / 2) : 0;
      const rise = (hand.rise ? hand.rise * pen : 0) + (hand.bounce ? Math.sin(gi * 2.3 + (seed % 13)) * hand.bounce : 0);
      form.s.forEach((s, si) => {
        let pts = s.map((p) => [p[0] + pen + off, p[1] + rise, p[2]]);
        if (hand.connected && si === 0) {
          if (last && hand.finalTail && !g.cap) { // the pen leaves the word
            const e = pts[pts.length - 1], k = (code + core.length) % 3;
            pts = pts.slice(0, -1);
            if (k === 0) pts.push([e[0] - 0.04, 0.04 + rise], [e[0] + 0.3, 0.42 + rise]);
            else if (k === 1) pts.push([e[0] - 0.02, 0.02 + rise], [e[0] + 0.24, 0.06 + rise], [e[0] + 0.42, 0.3 + rise]);
            else pts.push([e[0], 0.06 + rise], [e[0] + 0.2, -0.16 + rise], [e[0] - 0.2, -0.3 + rise]);
          }
          if (main && !g.cap) { const lastP = main[main.length - 1]; if (Math.abs(lastP[0] - pts[0][0]) < 0.02) pts.shift(); main.push(...pts); }
          else { if (first && !g.cap) pts.unshift([pts[0][0] - 0.16, -0.02 + rise]); main = pts; strokes.push(main); }
        } else strokes.push(pts);
      });
      // marks above
      const mk = form.m || ((code * 7 + gi * 3 + core.length) % 9 === 0 && !g.cap ? 'bar' : null);
      let fy = 1; form.s.forEach((st) => st.forEach((p) => { if (p[1] > fy) fy = p[1]; }));
      const top = (fy > 1.3 ? 2.0 : 1.0) + rise;
      const cx = pen + off + w * 0.5;
      if (mk === 'tie') strokes.push([[pen + w * 0.12, top + 0.22, 1], [cx, top + 0.46], [pen + w * 0.88, top + 0.22]]);
      else if (mk === 'det0') strokes.push([[cx - 0.18, -0.36, 1], [cx + 0.2, -0.42]]);
      else if (mk === 'det1') rings.push([cx, -0.4, 0.09]);
      else if (mk === 'det2') strokes.push([[cx - 0.2, -0.3, 1], [cx - 0.06, -0.44, 1], [cx + 0.08, -0.3, 1], [cx + 0.22, -0.44]]);
      if (mk === 'dot') strokes.push([[cx - 0.02, top + 0.36, 1], [cx + 0.06, top + 0.3]]);
      else if (mk === 'dot2') strokes.push([[cx - 0.16, top + 0.34, 1], [cx - 0.08, top + 0.28]], [[cx + 0.1, top + 0.38, 1], [cx + 0.18, top + 0.32]]);
      else if (mk === 'bar') strokes.push([[cx - 0.2, top + 0.3], [cx + 0.2, top + 0.36]]);
      else if (mk === 'cross') strokes.push([[cx - 0.3, 1.12 + rise], [cx + 0.34, 1.22 + rise]]);
      else if (mk === 'sq') strokes.push([[cx - 0.07, -0.26, 1], [cx + 0.07, -0.26, 1], [cx + 0.07, -0.4, 1], [cx - 0.07, -0.4, 1], [cx - 0.07, -0.26, 1]]);
      else if (mk === 'ring') { const ry = top + 0.62 + ((code * 3 + gi) % 4) * 0.16; rings.push([cx + 0.12, ry, 0.13]); strokes.push([[cx + 0.02, top + 0.06], [cx + 0.1, ry - 0.14]]); }
      if (hand.cell) { pen += Math.max(hand.cell, w); if (gi < nG - 1) strokes.push([[pen, 1, 1], [pen, 1.24]]); }
      else pen += w + (hand.track || 0);
      if (hand.minim && gi < nG - 1 && gi % 2 === 1) { strokes.push([[pen + 0.03, -0.04, 1], [pen + 0.03, 0.74]]); pen += 0.2; }
      if (g.cap && hand.connected) main = null;
    });
    let coreW = Math.max(pen - (hand.track || 0), 0.2);
    if (hand.headline && glyphs.length) strokes.push([[-0.08, 1, 1], [coreW + 0.02, 1]]);

    // punctuation, before and after
    let x = coreW + 0.12;
    for (const p of post) {
      if (p === ',' || p === ';') { strokes.push([[x + 0.08, 0.1, 1], [x, -0.24]]); if (p === ';') strokes.push([[x + 0.04, 0.56, 1], [x + 0.1, 0.5]]); x += 0.22; }
      else if (p === '.' || p === ':') { if (hand.headline) strokes.push([[x, 0.16, 1], [x + 0.14, 0.16, 1], [x + 0.14, 0.02, 1], [x, 0.02, 1], [x, 0.16, 1]]); else rings.push([x + 0.1, 0.12, 0.085]); if (p === ':') strokes.push([[x + 0.04, 0.66, 1], [x + 0.14, 0.6]]); x += 0.26; }
      else if (p === '?' || p === '!') { strokes.push([[x + 0.04, 1.7], [x + 0.3, 1.5], [x + 0.1, 0.6]], [[x + 0.06, 0.14, 1], [x + 0.14, 0.06]]); x += 0.36; }
      else if (p === '”' || p === '’' || p === '"') { strokes.push([[x + 0.1, 1.62, 1], [x + 0.02, 1.3]], [[x + 0.26, 1.62, 1], [x + 0.18, 1.3]]); x += 0.3; }
      else if (p === '—' || p === '–') { strokes.push([[x, 0.5], [x + 0.9, 0.54]]); x += 0.94; }
      else if (p === ')' || p === ']') { strokes.push([[x, 1.5], [x + 0.14, 0.7], [x, -0.2]]); x += 0.2; }
      else x += 0.1;
    }
    let natural = x - 0.12;
    let shift = 0;
    for (const p of pre) {
      if (p === '“' || p === '‘' || p === '"') { strokes.push([[-0.3, 1.3, 1], [-0.22, 1.62]], [[-0.14, 1.3, 1], [-0.06, 1.62]]); shift = Math.max(shift, 0.36); }
      else if (p === '(' || p === '[') { strokes.push([[-0.1, 1.5], [-0.24, 0.7], [-0.1, -0.2]]); shift = Math.max(shift, 0.3); }
      else if (p === '—') { strokes.push([[-0.96, 0.5], [-0.06, 0.54]]); shift = Math.max(shift, 1.0); }
    }
    natural += shift;

    // fit to the width of the real word
    let fx = 1;
    if (opts.width) fx = LG.clamp((opts.width * (hand.fit || 0.94)) / (natural * u), 0.62, 1.5);
    const dens = (hand.dens || 9);
    const sl = hand.slant, jit = hand.jitter;
    let d = '';
    const place = (p) => {
      const ux = p[0] + shift, uy = p[1];
      const nx = LG.noise1(ux * 1.7, seed) * jit, ny = LG.noise1(ux * 1.3 + 40, seed) * jit * 1.4;
      return [(ux * fx + uy * sl + nx) * u, -(uy + ny) * u];
    };
    for (const s of strokes) {
      if (hand.nib.type === 'mono') { d += squarePath(s.map(place), hand.nib.w * u * 0.5); continue; }
      d += ribbon(smoothStroke(s, dens).map(place), hand.nib, u);
    }
    for (const r of rings) {
      const cx = ((r[0] + shift) * fx + r[1] * sl) * u, cy = -r[1] * u, rr = r[2] * u;
      d += ribbon(circlePts(cx, cy, rr), hand.nib.type === 'broad' ? hand.nib : { type: 'mono', w: 0.07 }, u);
    }
    const res = { d, w: natural * fx * u, hair: hand.hair * Math.max(0.6, Math.min(1.5, size / 20)) };
    cache.set(key, res);
    if (cache.size > 12000) cache.clear();
    return res;
  }
  function circlePts(cx, cy, r) { const o = []; for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 2 + 0.6; o.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return o; }

  /* A line of text as one path, words laid out at their natural widths. Returns { d, w }. */
  function line(handId, text, size, opts) {
    opts = opts || {};
    const hand = HANDS[handId] || archive;
    const toks = String(text).split(/\s+/).filter(Boolean);
    const sp = hand.space * size * hand.xh * 1.1;
    let x = 0, d = '';
    const max = opts.maxWidth || Infinity;
    for (let i = 0; i < toks.length; i++) {
      const wd = word(handId, toks[i], size, { variant: i });
      if (x + wd.w > max) break;
      d += translate(wd.d, x, 0);
      x += wd.w + sp;
    }
    return { d, w: Math.max(0, x - sp), hair: hand.hair * Math.max(0.6, Math.min(1.5, size / 20)) };
  }
  /* shift a path made only of absolute M/L and relative a commands */
  function translate(d, dx, dy) {
    if (!dx && !dy) return d;
    return d.replace(/([ML])(-?[\d.]+) (-?[\d.]+)/g, (m, c, x, y) => c + r1(+x + dx) + ' ' + r1(+y + dy));
  }

  /* Lay out a paragraph in a hand without the DOM. Returns { d, h, lines }. */
  function block(handId, text, size, width, opts) {
    opts = opts || {};
    const hand = HANDS[handId] || archive;
    const lead = (opts.leading || 1.5) * size;
    const sp = hand.space * size * hand.xh * 1.1;
    const toks = String(text).split(/\s+/).filter(Boolean);
    let x = opts.indent || 0, y = size, d = '', lines = 1;
    for (let i = 0; i < toks.length; i++) {
      const wd = word(handId, toks[i], size, { variant: i });
      if (x + wd.w > width && x > 0) { x = 0; y += lead; lines++; if (opts.maxLines && lines > opts.maxLines) { lines--; y -= lead; break; } }
      d += translate(wd.d, x, y);
      x += wd.w + sp;
    }
    return { d, h: y + size * 0.5, lines, hair: hand.hair * Math.max(0.6, Math.min(1.5, size / 20)) };
  }

  /* An <svg> element holding a line in a hand (for sigla, sealed captions, labels). */
  function svgLine(handId, text, size, opts) {
    opts = opts || {};
    const ln = line(handId, text, size, opts);
    const asc = size * 1.25, desc = size * 0.55;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'asemic hand-' + handId + (opts.class ? ' ' + opts.class : ''));
    svg.setAttribute('width', Math.ceil(ln.w + size * 0.5));
    svg.setAttribute('height', Math.ceil(asc + desc));
    svg.setAttribute('viewBox', '0 ' + -asc + ' ' + Math.ceil(ln.w + size * 0.5) + ' ' + Math.ceil(asc + desc));
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<path d="' + ln.d + '" stroke-width="' + ln.hair + '"/>';
    svg.style.verticalAlign = -desc + 'px';
    return svg;
  }
  function svgBlock(handId, text, size, width, opts) {
    const b = block(handId, text, size, width, opts);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'asemic hand-' + handId + ((opts && opts.class) ? ' ' + opts.class : ''));
    svg.setAttribute('width', Math.ceil(width)); svg.setAttribute('height', Math.ceil(b.h));
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<path d="' + b.d + '" stroke-width="' + b.hair + '"/>';
    return svg;
  }

  /* ------------------------------------------------------------------ veiling real text
   * veil(el, hand): every word of el is wrapped, measured, and covered by its asemic form,
   * drawn to exactly the width of the word, so the block keeps its true layout.
   * resolve(el): the words give way to type, in reading order.
   */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const descentCache = new Map();
  function baselineOffset(el) {
    const cs = getComputedStyle(el);
    const key = cs.fontFamily + '|' + cs.fontSize + '|' + cs.fontStyle + '|' + cs.fontWeight;
    if (descentCache.has(key)) return descentCache.get(key);
    const probe = document.createElement('span');
    probe.textContent = 'x';
    probe.style.cssText = 'position:relative;white-space:nowrap';
    const mark = document.createElement('span');
    mark.style.cssText = 'display:inline-block;width:1px;height:0;vertical-align:baseline';
    probe.append(mark);
    el.append(probe);
    const off = probe.getBoundingClientRect().bottom - mark.getBoundingClientRect().bottom;
    probe.remove();
    descentCache.set(key, off);
    return off;
  }

  function veil(el, handId, opts) {
    opts = opts || {};
    if (el.dataset.veiled) return;
    el.dataset.veiled = handId;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.no-veil, svg, .k, .pn, .lno, .fm') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    const spans = [];
    for (const t of texts) {
      if (!t.nodeValue.trim()) continue;
      const frag = document.createDocumentFragment();
      const bits = t.nodeValue.split(/(\s+)/);
      for (const b of bits) {
        if (!b) continue;
        if (/^\s+$/.test(b)) { frag.append(b); continue; }
        const s = document.createElement('span');
        s.className = 'aw';
        s.textContent = b;
        frag.append(s);
        spans.push(s);
      }
      t.parentNode.replaceChild(frag, t);
    }
    // measure, then write
    const widths = spans.map((s) => s.getBoundingClientRect().width);
    const sizes = new Map(), offs = new Map();
    spans.forEach((s, i) => {
      const par = s.parentElement;
      let size = sizes.get(par);
      if (size == null) { size = parseFloat(getComputedStyle(par).fontSize); sizes.set(par, size); offs.set(par, baselineOffset(par)); }
      const wd = word(handId, s.textContent, size, { width: widths[i], variant: i });
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'ag hand-' + handId);
      svg.setAttribute('aria-hidden', 'true');
      svg.style.bottom = offs.get(par) + 'px';
      svg.innerHTML = '<path d="' + wd.d + '" stroke-width="' + wd.hair + '"/>';
      s.append(svg);
      s.classList.add('v');
      if (opts.unwritten) s.classList.add('unw');
    });
    el._aw = spans;
    return spans;
  }

  function unveilNow(el) {
    const spans = el._aw || LG.$$('.aw', el);
    for (const s of spans) { const svg = s.querySelector('svg.ag'); if (svg) svg.remove(); s.replaceWith(document.createTextNode(s.textContent)); }
    el.normalize();
    delete el.dataset.veiled; el._aw = null;
  }

  /* resolve: rate = words per second. Returns a promise. */
  function resolve(el, opts) {
    opts = opts || {};
    const spans = (el._aw || []).filter((s) => s.classList.contains('v'));
    if (!spans.length) { if (el.dataset.veiled) unveilNow(el); return Promise.resolve(); }
    const rate = opts.rate || 40;
    if (LG.reduced() || opts.instant) { spans.forEach((s) => s.classList.remove('v')); unveilNow(el); return Promise.resolve(); }
    return new Promise((done) => {
      const t0 = performance.now(); let i = 0;
      function step(now) {
        const upto = Math.min(spans.length, Math.floor(((now - t0) / 1000) * rate) + 1);
        for (; i < upto; i++) { spans[i].classList.remove('v', 'unw'); spans[i].classList.add('r'); }
        if (i < spans.length) requestAnimationFrame(step);
        else if (opts.keepSpans) done();
        else setTimeout(() => { unveilNow(el); done(); }, 420);
      }
      requestAnimationFrame(step);
    });
  }

  /* write: the pen writes the hand, and a few words behind it the hand resolves.
   * Used for agents speaking. opts: rate (words/s), lag (words), onWord(i, n). */
  function write(el, opts) {
    opts = opts || {};
    const spans = el._aw || [];
    const rate = opts.rate || 12, lag = opts.lag == null ? 6 : opts.lag;
    if (LG.reduced() || opts.instant) { spans.forEach((s) => s.classList.remove('v', 'unw')); unveilNow(el); return Promise.resolve(); }
    let cancelled = false;
    const p = new Promise((done) => {
      const t0 = performance.now(); let wi = 0, ri = 0;
      function step(now) {
        if (cancelled) return done();
        const upto = Math.min(spans.length, Math.floor(((now - t0) / 1000) * rate) + 1);
        for (; wi < upto; wi++) { spans[wi].classList.remove('unw'); spans[wi].classList.add('wr'); if (opts.onWord) opts.onWord(wi, spans.length, spans[wi]); }
        const rupto = opts.hold ? 0 : Math.max(0, wi - lag);
        for (; ri < rupto; ri++) { spans[ri].classList.remove('v', 'wr'); spans[ri].classList.add('r'); }
        if (wi < spans.length) requestAnimationFrame(step);
        else if (opts.hold) done();
        else {
          const tail = () => { if (cancelled) return done(); if (ri < spans.length) { spans[ri].classList.remove('v', 'wr'); spans[ri].classList.add('r'); ri++; setTimeout(tail, 1000 / (rate * 1.6)); } else setTimeout(() => { if (!opts.keepSpans) unveilNow(el); done(); }, 420); };
          tail();
        }
      }
      requestAnimationFrame(step);
    });
    p.cancel = () => { cancelled = true; };
    return p;
  }

  /* ------------------------------------------------------------------ fathom numerals
   * Base 36. One digit = a stem; ticks to the left count sixes (0–5), ticks to the right
   * count ones (0–5). Zero is a bare stem with a ring at its foot. Most significant first.
   */
  function numeralPath(n, size) {
    n = Math.max(0, Math.floor(n));
    const digits = [];
    do { digits.unshift(n % 36); n = Math.floor(n / 36); } while (n > 0);
    const h = size, gap = size * 0.2, tick = size * 0.3, dw = tick * 2 + gap;
    let d = '', x = tick;
    const seg = (x1, y1, x2, y2) => 'M' + r1(x1) + ' ' + r1(y1) + 'L' + r1(x2) + ' ' + r1(y2);
    digits.forEach((v) => {
      const six = Math.floor(v / 6), one = v % 6;
      d += seg(x, 0, x, -h);
      if (v === 0) d += ringPath(x, 0.5 + size * 0.02, size * 0.11);
      for (let i = 0; i < six; i++) { const y = -h + (i + 0.5) * (h / 5.6); d += seg(x, y, x - tick, y + tick * 0.5); }
      for (let i = 0; i < one; i++) { const y = -h + (i + 0.5) * (h / 5.6); d += seg(x, y, x + tick, y - tick * 0.5); }
      x += dw;
    });
    return { d, w: x - gap - tick * 0.2 };
  }
  function numeral(n, size, opts) {
    opts = opts || {};
    size = size || 12;
    const p = numeralPath(n, size);
    const svg = document.createElementNS(SVGNS, 'svg');
    const pad = size * 0.3;
    svg.setAttribute('class', 'fnum' + (opts.class ? ' ' + opts.class : ''));
    svg.setAttribute('width', Math.ceil(p.w + pad)); svg.setAttribute('height', Math.ceil(size + pad * 2));
    svg.setAttribute('viewBox', -pad * 0.5 + ' ' + (-size - pad) + ' ' + Math.ceil(p.w + pad) + ' ' + Math.ceil(size + pad * 2));
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', String(n));
    svg.innerHTML = '<title>' + n + '</title><path d="' + p.d + '" fill="none" stroke-width="' + Math.max(1, size * 0.085) + '" stroke-linecap="round"/>';
    return svg;
  }

  LG.Asemic = { HANDS, word, line, block, svgLine, svgBlock, veil, resolve, write, unveilNow, numeral, numeralPath, translate };
})();
