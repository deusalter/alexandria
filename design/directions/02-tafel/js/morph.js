/* morph.js — the morphology engine of HABITUS.
   Every body is grown deterministically from parameters; nothing is drawn by hand and nothing is random
   beyond a seed taken from the id of the thing. A body is an ordered list of ink classes + SVG path data:

     mk  key-line contour            mh  hairline              mf  faint hairline (seen through glass)
     md  dotted = NOT OBSERVED / INFERRED (never the ink of evidence)
     ms  stipple (zero-length round-capped strokes)
     mg  ground fill (occludes)      mgk ground fill + key-line
     mt  tissue, arterial (carmine: touched by the human, alive)
     mb  tissue, venous (blue: an agent's inference)      mdb dotted blue      mi solid ink

   Generators: radiolarian, nassellarian, centric, pennate, foram, colony (siphonophore), chain (Chaetoceros).
*/
(function () {
  'use strict';
  const TAU = Math.PI * 2, PI = Math.PI;
  const r1 = (v) => Math.round(v * 10) / 10;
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

  /* ---------- the drawing ---------- */
  const INK_LEN = { mk: 1, mh: 1, mf: 1, mgk: 1, mm: 1 }; // classes that are inked in stroke by stroke
  class Drawing {
    constructor() { this.items = []; this.x0 = 1e9; this.y0 = 1e9; this.x1 = -1e9; this.y1 = -1e9; this.marks = []; }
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
    ellipse(cls, x, y, rx, ry, rot) {
      const pts = [], n = 28, c = Math.cos(rot || 0), s = Math.sin(rot || 0);
      for (let i = 0; i < n; i++) { const t = (i / n) * TAU, ex = Math.cos(t) * rx, ey = Math.sin(t) * ry; pts.push([x + ex * c - ey * s, y + ex * s + ey * c]); }
      this.smooth(cls, pts, true);
    }
    dot(cls, x, y) { this.ext(x, y); this.add(cls, 'M' + r1(x) + ' ' + r1(y) + 'h0'); }
    /* Catmull-Rom through pts → cubic béziers */
    smooth(cls, pts, close) {
      const n = pts.length; if (n < 3) return this.poly(cls, pts, close);
      const P = (i) => close ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)];
      let d = 'M' + r1(pts[0][0]) + ' ' + r1(pts[0][1]);
      const last = close ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
        const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
        const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
        d += 'C' + r1(c1x) + ' ' + r1(c1y) + ' ' + r1(c2x) + ' ' + r1(c2y) + ' ' + r1(p2[0]) + ' ' + r1(p2[1]);
      }
      if (close) d += 'Z';
      for (const p of pts) this.ext(p[0], p[1]);
      this.add(cls, d);
    }
    mark(name, x, y, data) { this.marks.push({ name, x, y, data }); }
    /* merge another drawing at an offset / scale / rotation (used by plates) — only translation is needed here */
    svg(opts) {
      opts = opts || {};
      const pad = opts.pad == null ? 4 : opts.pad;
      const x = this.x0 - pad, y = this.y0 - pad, w = this.x1 - this.x0 + pad * 2, h = this.y1 - this.y0 + pad * 2;
      let s = '<svg xmlns="http://www.w3.org/2000/svg" class="morph ' + (opts.cls || '') + '" viewBox="' + r1(x) + ' ' + r1(y) + ' ' + r1(w) + ' ' + r1(h) + '"' +
        (opts.attrs || '') + '>';
      s += this.inner();
      return s + '</svg>';
    }
    inner() {
      let s = '';
      for (const it of this.items) s += '<path class="' + it.c + '"' + (INK_LEN[it.c] ? ' pathLength="1"' : '') + ' d="' + it.d.join('') + '"/>';
      return s;
    }
    get w() { return this.x1 - this.x0; }
    get h() { return this.y1 - this.y0; }
  }

  /* ---------- 3-D helpers ---------- */
  function rot(p, ax, ay) {
    let x = p[0], y = p[1], z = p[2];
    let c = Math.cos(ax), s = Math.sin(ax);
    let y2 = y * c - z * s, z2 = y * s + z * c; y = y2; z = z2;
    c = Math.cos(ay); s = Math.sin(ay);
    let x2 = x * c + z * s; z2 = -x * s + z * c; x = x2; z = z2;
    return [x, y, z];
  }
  function rotInv(p, ax, ay) {
    let x = p[0], y = p[1], z = p[2];
    let c = Math.cos(-ay), s = Math.sin(-ay);
    let x2 = x * c + z * s, z2 = -x * s + z * c; x = x2; z = z2;
    c = Math.cos(-ax); s = Math.sin(-ax);
    let y2 = y * c - z * s; z2 = y * s + z * c; y = y2; z = z2;
    return [x, y, z];
  }
  const sph = (th, ph) => [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
  const normAng = (a) => ((a % TAU) + TAU) % TAU;

  /* is azimuth ph inside the inked (observed) part?  complete∈[0,1]; the open wedge is centred on `gap`. */
  function inkedAt(ph, complete, gap) {
    if (complete >= 0.995) return true;
    const half = (1 - complete) * PI;
    let d = Math.abs(normAng(ph - gap)); if (d > PI) d = TAU - d;
    return d > half;
  }

  /* lattice of pores on a sphere of radius R with n-fold symmetry about its pole */
  function shellLattice(D, R, o) {
    const n = o.n, rings = Math.max(4, o.rings | 0), dth = PI / rings, sides = o.sides || 6;
    const ax = o.ax, ay = o.ay, fill = (o.fill == null ? 1 : o.fill) * (sides >= 10 ? 0.9 : sides === 4 ? 1.08 : 1.02);
    for (let k = 0; k <= rings; k++) {
      const th = k * dth;
      const m = (k === 0 || k === rings) ? 1 : n * Math.max(1, Math.round((2 * rings * Math.sin(th)) / n));
      const off = (k % 2) * (PI / m) + (o.twist || 0) * k;
      const rho = fill * 0.5 * Math.min(dth, (TAU * Math.sin(th)) / m || dth) * (o.grade ? (0.72 + 0.28 * Math.sin(th)) : 1);
      for (let j = 0; j < m; j++) {
        const ph = off + (j / m) * TAU;
        if (o.complete != null && !inkedAt(ph, o.complete, o.gap) && k !== 0) continue;
        const c = sph(th, ph), cz = rot(c, ax, ay)[2];
        let cls = null;
        if (cz > 0.1) cls = o.front; else if (cz < -0.1) cls = o.back;
        if (!cls) continue;
        if (o.dots) { const q = rot(c, ax, ay); D.dot(cls, q[0] * R, -q[1] * R); continue; }
        const u = [Math.cos(th) * Math.cos(ph), Math.cos(th) * Math.sin(ph), -Math.sin(th)], v = [-Math.sin(ph), Math.cos(ph), 0];
        const cr = Math.cos(rho), sr = Math.sin(rho), pts = [], t0 = o.t0 == null ? PI / sides : o.t0;
        for (let i = 0; i < sides; i++) {
          const t = t0 + (i / sides) * TAU, ct = Math.cos(t) * (o.elong || 1), st = Math.sin(t);
          const q = rot([c[0] * cr + sr * (ct * u[0] + st * v[0]), c[1] * cr + sr * (ct * u[1] + st * v[1]), c[2] * cr + sr * (ct * u[2] + st * v[2])], ax, ay);
          pts.push([q[0] * R, -q[1] * R]);
        }
        // depth: pores turning away toward the limb fade to hairline
        const pc = (o.lip && cz > 0.1 && cz < 0.42) ? 'mf' : cls;
        if (sides >= 9) D.smooth(pc, pts, true); else D.poly(pc, pts, true);
        if (o.lip && cz > 0.32) lip(D, pts, o.lip);
      }
    }
  }
  /* the engraver's shadow lip: inside a hole lit from the upper left, the upper-left wall is in shade.
     Draw that half of the rim again in key-line, so every pore reads as a hole and every bar as material. */
  const LX = -0.62, LY = -0.78;
  function lip(D, pts, cls) {
    let cx = 0, cy = 0; for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= pts.length; cy /= pts.length;
    const n = pts.length, run = [];
    let start = -1;
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n], mx = (a[0] + b[0]) / 2 - cx, my = (a[1] + b[1]) / 2 - cy; if (mx * LX + my * LY <= 0) { start = (i + 1) % n; break; } }
    if (start < 0) return;
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n, a = pts[i], b = pts[(i + 1) % n], mx = (a[0] + b[0]) / 2 - cx, my = (a[1] + b[1]) / 2 - cy;
      if (mx * LX + my * LY > 0) { if (!run.length) run.push(a); run.push(b); }
      else if (run.length) break;
    }
    if (run.length > 1) D.smooth(cls === true ? 'mk' : cls, run);
  }
  /* a stained capsule: tissue drawn as the histologist sees it, a cloud of stained granules with a membrane, never a flat disc */
  function stain(D, cx, cy, r, o) {
    o = o || {};
    const blue = !!o.blue, lod = o.lod == null ? 2 : o.lod;
    if (lod < 2 || r < 3) { D.circle(blue ? 'mb' : 'mt', cx, cy, r); if (o.alive) D.circle(blue ? 'mb2' : 'mt2', cx, cy, r * 0.42); return; }
    D.circle('mg', cx, cy, r * 1.02);
    const g = 1.32471795724474602596, rnd = rng(o.seed || 17); let x = rnd(), y = rnd();
    const cnt = Math.round(r * r * (lod >= 3 ? 3.4 : 2.2));
    for (let i = 0; i < cnt; i++) {
      x = (x + 1 / g) % 1; y = (y + 1 / (g * g)) % 1;
      const px = x * 2 - 1, py = y * 2 - 1, rr = px * px + py * py; if (rr > 1) continue;
      const d = Math.sqrt(rr), dens = 0.18 + 0.82 * Math.pow(1 - d, 0.9) * (0.75 + 0.25 * (-(px * LX + py * LY) + 1) / 2);
      if (rnd() > dens) continue;
      D.dot(blue ? 'mbs' : 'mts', cx + px * r * 0.96, cy + py * r * 0.96);
    }
    D.circle(blue ? 'mbo' : 'mto', cx, cy, r);
    if (o.alive) { D.circle(blue ? 'mb2' : 'mt2', cx, cy, r * 0.34); D.circle('mgk2', cx - r * 0.1, cy - r * 0.12, r * 0.09); }
  }

  /* limb of a sphere, solid where observed and dotted where not */
  function limb(D, R, o) {
    const N = 144; let run = [], runInk = null;
    const flush = () => { if (run.length > 1) D.poly(runInk ? (o.cls || 'mk') : 'md', run); run = []; };
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * TAU, p = rotInv([Math.cos(a), Math.sin(a), 0], o.ax, o.ay);
      const ink = o.complete == null ? true : inkedAt(Math.atan2(p[1], p[0]), o.complete, o.gap);
      const pt = [Math.cos(a) * R, -Math.sin(a) * R];
      if (runInk !== null && ink !== runInk) { run.push(pt); flush(); }
      runInk = ink; run.push(pt);
    }
    flush();
  }

  /* a tapered blade from a to b (2-D), base half-width w */
  function blade(D, a, b, w, o) {
    o = o || {};
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, px = (-dy / L) * w, py = (dx / L) * w;
    if (o.dotted) { D.poly('md', [a, b]); return; }
    if (w < 0.55) { D.poly(o.thin || 'mk', [a, b]); }
    else {
      const ux = dx / L, uy = dy / L;
      if (o.pyramid) { // a three-sided pyramid where the spine leaves the shell: the base the radial beam stands on
        const bw = w * 2.7, ph = Math.min(L * 0.24, o.pyramid), apex = [a[0] + ux * ph, a[1] + uy * ph];
        const l0 = [a[0] + (-uy) * bw - ux * 1.2, a[1] + ux * bw - uy * 1.2], r0 = [a[0] - (-uy) * bw - ux * 1.2, a[1] - ux * bw - uy * 1.2];
        D.poly('mgk', [l0, apex, r0], true);
        const sh = (-uy) * LX + ux * LY > 0 ? -1 : 1; // the face turned from the light
        for (let k = 1; k <= 4; k++) { const t = k / 5, q = [a[0] + ux * ph * t, a[1] + uy * ph * t], ww = bw * (1 - t); D.line('mf', q[0], q[1], q[0] + sh * (-uy) * ww, q[1] + sh * ux * ww); }
        D.line('mh', a[0], a[1], apex[0], apex[1]);
        a = [a[0] + ux * ph * 0.7, a[1] + uy * ph * 0.7];
      }
      const ddx = b[0] - a[0], ddy = b[1] - a[1];
      D.poly(o.cls || 'mgk', [[a[0] + px, a[1] + py], [a[0] + ddx * 0.55 + px * 0.42, a[1] + ddy * 0.55 + py * 0.42], b, [a[0] + ddx * 0.55 - px * 0.42, a[1] + ddy * 0.55 - py * 0.42], [a[0] - px, a[1] - py]], true);
      D.poly('mh', [a, [a[0] + ddx * 0.9, a[1] + ddy * 0.9]]);
      if (o.hatch) { // the shaded blade: short transverse strokes on the side away from the light
        const sh = px * LX + py * LY > 0 ? -1 : 1, steps = Math.floor(Math.hypot(ddx, ddy) / 1.6);
        for (let k = 1; k < steps; k++) { const t = k / steps, q = [a[0] + ddx * t, a[1] + ddy * t], ww = (t < 0.55 ? lerp(1, 0.42, t / 0.55) : lerp(0.42, 0, (t - 0.55) / 0.45)) * 0.9; D.line('mf', q[0], q[1], q[0] + sh * px * ww, q[1] + sh * py * ww); }
      }
    }
    if (o.barbs) {
      const ux = dx / L, uy = dy / L;
      for (let i = 1; i <= o.barbs; i++) {
        const t = 0.18 + (0.62 * i) / (o.barbs + 1), bx = a[0] + dx * t, by = a[1] + dy * t, bl = (o.barbLen || w * 3) * (1 - t * 0.6);
        for (const sgn of [-1, 1]) {
          const ca = Math.cos(sgn * 0.95), sa = Math.sin(sgn * 0.95);
          D.poly('mh', [[bx, by], [bx + (ux * ca - uy * sa) * bl, by + (ux * sa + uy * ca) * bl]]);
        }
      }
    }
    if (o.broken) { // a snapped spine: a small open ring at the break
      D.circle('mh', b[0] + (dx / L) * 2.2, b[1] + (dy / L) * 2.2, 1.5);
    }
  }

  /* stipple a disc by a density function; R2 low-discrepancy sequence keeps dots evenly spaced */
  function stipple(D, cx, cy, R, count, dens, cls, seed) {
    const g = 1.32471795724474602596, a1 = 1 / g, a2 = 1 / (g * g), rnd = rng(seed || 7);
    let x = rnd(), y = rnd();
    for (let i = 0; i < count; i++) {
      x = (x + a1) % 1; y = (y + a2) % 1;
      const px = (x * 2 - 1), py = (y * 2 - 1), rr = px * px + py * py;
      if (rr > 1) continue;
      if (rnd() > dens(px, py, Math.sqrt(rr))) continue;
      D.dot(cls || 'ms', cx + px * R, cy + py * R);
    }
  }
  /* the shading every body shares: light from upper left, a crescent of stipple on the lower right limb */
  const crescent = (k) => (x, y, r) => { const t = x * 0.62 + y * 0.78; return t <= 0 ? 0 : Math.pow(t, 1.25) * Math.pow(r, 2.2) * (k || 1); };

  /* =====================================================================================
     RADIOLARIAN (Spumellaria): concentric latticed shells, n-fold about the pole, radial spines.
     p: n, shells, rings, spines:[len…] or spineLen, bySpines, polar, complete, gap, tissue, alive,
        sides, veil, broken, barbs, tilt:[ax,ay], lod, seed, dotsLattice, blueTissue, flatten
     ===================================================================================== */
  function radiolarian(p) {
    const D = new Drawing(), rnd = rng(p.seed || 1), lod = p.lod == null ? 2 : p.lod;
    const n = clamp(p.n | 0, 2, 16), R = p.R || 50, shells = clamp(p.shells || 1, 1, 5);
    const ax = p.tilt ? p.tilt[0] : 0.34 + rnd() * 0.22, ay = p.tilt ? p.tilt[1] : -0.26 - rnd() * 0.2;
    const complete = p.complete == null ? 1 : clamp(p.complete, 0, 1), gap = p.gap == null ? -0.9 : p.gap;
    const rings = p.rings || [5, 8, 11, 15][lod], sides = p.sides || 6;
    const sp = [];
    const lens = p.spines || Array.from({ length: n }, () => p.spineLen == null ? 30 : p.spineLen);
    const m = lens.length, phi0 = p.phi0 == null ? PI / 2 : p.phi0;
    for (let i = 0; i < m; i++) {
      const L = lens[i]; if (L == null) continue;
      const spec = typeof L === 'object' ? L : { len: L };
      sp.push(Object.assign({ th: PI / 2, ph: phi0 + (i / m) * TAU, main: true, i }, spec));
    }
    if (p.bySpines) for (let i = 0; i < n; i++) for (const th of [PI / 2 - 0.62, PI / 2 + 0.62])
      sp.push({ th, ph: phi0 + ((i + 0.5) / n) * TAU, len: p.bySpines, by: true });
    if (p.polar) { sp.push({ th: 0, ph: 0, len: p.polar, by: true }); sp.push({ th: PI, ph: 0, len: p.polar, by: true }); }
    for (const s of sp) { s.d = rot(sph(s.th, s.ph), ax, ay); }
    const drawSpine = (s) => {
      const k0 = R * (s.from || 1), a = [s.d[0] * k0, -s.d[1] * k0], b = [s.d[0] * (R + s.len), -s.d[1] * (R + s.len)];
      const w = (s.by ? 1.1 : (p.spineW || 2.1)) * (lod < 1 ? 0.7 : 1);
      const facing = s.d[2] > -0.35 && !s.by && lod >= 2;
      blade(D, a, b, w, { dotted: s.dotted, broken: s.broken, barbs: (!s.by && lod >= 2) ? (p.barbs || 0) : 0, barbLen: 4.2, pyramid: facing && !s.dotted ? R * 0.2 : 0, hatch: lod >= 3 && !s.by });
      if (s.main && !s.dotted) D.mark('spine', b[0], b[1], s.i);
      if (s.main && s.dotted) D.mark('spine', b[0], b[1], s.i);
    };
    // 1 — spines that point away
    for (const s of sp) if (s.d[2] < 0) drawSpine(s);
    // 2 — veil (a second, gossamer skin: a translator's)
    if (p.veil && lod >= 1) {
      const Rv = R * 1.2;
      shellLattice(D, Rv, { n, rings: Math.max(4, Math.round(rings * 0.55)), sides: 12, ax, ay, front: 'mf', back: null, fill: 0.9, complete, gap });
      limb(D, Rv, { ax, ay, cls: 'mf', complete: 1 });
    }
    // 3 — the body
    D.circle('mg', 0, 0, R); if (p.wash) D.circle('mbw', 0, 0, R);
    if (shells === 1 && lod >= 2 && !p.opaque) shellLattice(D, R, { n, rings, sides, ax, ay, front: null, back: 'mf', fill: 0.9, complete, gap, grade: true });
    // capsule: living tissue
    const tissueNow = () => {
      if (p.tissue > 0 || p.alive) stain(D, 0, 0, R * (0.16 + 0.2 * clamp(p.tissue || 0, 0, 1)), { blue: p.blueTissue, alive: p.alive, lod, seed: p.seed });
      if (p.humanMark) stain(D, 0, 0, R * 0.2, { lod, alive: true, seed: p.seed });
    };
    tissueNow();
    // inner (medullary) shells, innermost first so nearer skins overlay
    for (let s = shells - 1; s >= 1; s--) {
      const Rs = R * Math.pow(0.66, s) * (shells > 3 ? 1.06 : 1);
      if (lod >= 2) shellLattice(D, Rs, { n, rings: Math.max(4, Math.round(rings * (0.36 + 0.07 * (shells - s)))), sides: s % 2 ? 12 : sides, ax, ay, front: 'mm', back: null, fill: 0.86 });
      D.circle('mh', 0, 0, Rs);
    }
    // beams from the innermost shell to the cortex along the main axes
    if (shells > 1 && lod >= 1) {
      const Ri = R * Math.pow(0.66, shells - 1);
      for (const s of sp) if (s.main && !s.dotted && s.d[2] > -0.5) D.line('mh', s.d[0] * Ri, -s.d[1] * Ri, s.d[0] * R, -s.d[1] * R);
    }
    // cortical shell, front
    if (lod >= 1) shellLattice(D, R, { n, rings, sides, ax, ay, front: 'mh', back: null, fill: p.fill || 0.97, complete, gap, grade: true, dots: p.dotsLattice, elong: p.elong, twist: p.twist, lip: lod >= 2 && !p.dotsLattice ? (p.lipCls || true) : false });
    // dotted reconstruction inside the unobserved wedge
    if (complete < 0.995) {
      const half = (1 - complete) * PI, steps = Math.max(6, Math.round(half * 14));
      for (let k = 1; k < 6; k++) {
        const th = (k / 6) * (PI / 2) * 0.98, pts = [];
        for (let i = 0; i <= steps; i++) {
          const ph = gap - half + (i / steps) * half * 2, q = rot(sph(th, ph), ax, ay);
          if (q[2] > 0.02) pts.push([q[0] * R, -q[1] * R]);
        }
        D.poly('md', pts);
      }
    }
    limb(D, R, { ax, ay, complete, gap });
    if (p.broken) { // a fracture: the specimen was abandoned
      const a0 = p.broken === true ? 2.2 : p.broken, pts = [];
      for (let i = 0; i <= 7; i++) { const t = i / 7, rr = R * (1.0 - t * 0.78), a = a0 + (rnd() - 0.5) * 0.34 + t * 0.3; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
      D.poly('mgap', pts); D.poly('mk', pts);
    }
    if (lod >= 2 && !p.noStipple) { const cres = crescent(lod >= 3 ? 1.5 : 1.2); stipple(D, 0, 0, R * 0.985, lod >= 3 ? 5200 : 1800, (x, y, r) => { if (complete < 0.995) { const q = rotInv([x, -y, Math.sqrt(Math.max(0, 1 - r * r))], ax, ay); if (!inkedAt(Math.atan2(q[1], q[0]), complete, gap)) return 0; } return cres(x, y, r); }, 'ms', p.seed); }
    // 4 — spines that point toward us
    for (const s of sp) if (s.d[2] >= 0) drawSpine(s);
    if (p.pin) { // a dissecting needle through the body: rejected by the human
      const a = p.pin === true ? -0.5 : p.pin, L = R * 1.75;
      D.line('mpin', -Math.cos(a) * L, -Math.sin(a) * L, Math.cos(a) * L, Math.sin(a) * L);
      D.circle('mpinh', -Math.cos(a) * L, -Math.sin(a) * L, 2.2);
    }
    return D;
  }

  /* =====================================================================================
     NASSELLARIAN: a helmet of stacked segments on one axis, latticed, with apical horn and feet.
     p: segs, n (feet), rows, horn, feet, flare, complete, tissue, alive, lod, seed
     ===================================================================================== */
  function nassellarian(p) {
    const D = new Drawing(), rnd = rng(p.seed || 3), lod = p.lod == null ? 2 : p.lod;
    const segs = clamp(p.segs || 3, 1, 6), n = clamp(p.n || 3, 2, 12), pitch = p.pitch == null ? 0.3 : p.pitch;
    const H = p.H || 96, flare = p.flare == null ? 0.5 + rnd() * 0.3 : p.flare;
    const complete = p.complete == null ? 1 : p.complete;
    // profile: radius as a function of t∈[0,1] down the axis
    const bounds = [0]; let acc = 0; const wts = [];
    for (let i = 0; i < segs; i++) { const w = i === 0 ? 0.55 : 1 + i * 0.25; wts.push(w); acc += w; }
    let a2 = 0; for (let i = 0; i < segs; i++) { a2 += wts[i]; bounds.push(a2 / acc); }
    const Rmax = p.Rmax || 34;
    const prof = (t) => {
      let i = 0; while (i < segs - 1 && t > bounds[i + 1]) i++;
      const u = (t - bounds[i]) / (bounds[i + 1] - bounds[i]);
      const base = Rmax * (0.22 + (1 - 0.22) * Math.pow((i + 1) / segs, 0.9 - flare * 0.4));
      const prev = i === 0 ? 0 : Rmax * (0.22 + (1 - 0.22) * Math.pow(i / segs, 0.9 - flare * 0.4));
      const bulge = Math.sin(u * PI) * (i === 0 ? 0.0 : 0.16) * base;
      if (i === 0) return base * Math.sqrt(Math.max(0, 1 - Math.pow(1 - u, 2))) * 0.98 + 0.4;
      return lerp(prev * 0.93, base, Math.pow(u, 0.7)) + bulge;
    };
    const cp = Math.cos(pitch), spn = Math.sin(pitch);
    const proj = (t, ph) => { const r = prof(t), y = (t - 0.5) * H, x = r * Math.sin(ph), z = r * Math.cos(ph); return [x, y * cp - z * spn, z * cp + y * spn]; };
    const inked = (t) => t <= complete + 1e-6;
    // back rim of mouth
    const rimPts = (front) => { const pts = []; for (let i = 0; i <= 40; i++) { const ph = (front ? -PI / 2 : PI / 2) + (i / 40) * PI, q = proj(1, ph); pts.push([q[0], q[1]]); } return pts; };
    // feet (behind)
    const feet = [];
    for (let i = 0; i < n; i++) { const ph = (i / n) * TAU + 0.3; feet.push({ ph, z: Math.cos(ph) }); }
    const drawFoot = (f) => {
      const b = proj(1, f.ph), L = (p.feet == null ? 30 : p.feet), out = Math.sin(f.ph), pts = [];
      for (let i = 0; i <= 8; i++) { const u = i / 8; pts.push([b[0] + out * L * 0.55 * u * u + out * 2 * u, b[1] + L * u - f.z * spn * L * 0.4 * u]); }
      if (!inked(1)) { D.smooth('md', pts); return; }
      D.smooth('mk', pts);
      const pts2 = pts.map((q, i) => [q[0] + (1 - i / 8) * 1.6 * (out >= 0 ? -1 : 1), q[1]]); D.smooth('mh', pts2);
    };
    for (const f of feet) if (f.z < 0) drawFoot(f);
    // silhouette
    const sil = [];
    const N = 60;
    for (let i = 0; i <= N; i++) { const t = i / N, q = proj(t, PI / 2); sil.push([q[0], q[1], t]); }
    const left = sil.map((q) => [-q[0], q[1], q[2]]).reverse();
    const outline = sil.concat(rimPts(true).reverse().map((q) => [q[0], q[1], 1])).concat(left);
    D.smooth('mg', outline.map((q) => [q[0], q[1]]), true);
    D.poly('mf', rimPts(false));
    if (p.tissue > 0 || p.alive) {
      const q = proj(bounds[1] * 0.5 + 0.12, 0); D.ellipse('mt', 0, q[1] + 6, Rmax * 0.2 * (0.6 + (p.tissue || 0)), Rmax * 0.3 * (0.6 + (p.tissue || 0)), 0);
      if (p.alive) D.circle('mt2', 0, q[1] + 2, Rmax * 0.09);
    }
    // pores in rows
    const rowsPer = p.rows || [1, 2, 4, 6][lod];
    for (let s = 0; s < (lod >= 1 ? segs : 0); s++) {
      const t0 = bounds[s], t1 = bounds[s + 1], rows = s === 0 ? Math.max(1, rowsPer - 2) : rowsPer + (lod >= 2 ? s : 0);
      for (let r = 0; r < rows; r++) {
        const t = t0 + ((r + 0.5) / rows) * (t1 - t0), rad = prof(t), dh = ((t1 - t0) / rows) * H;
        const m = n * Math.max(1, Math.round((TAU * rad) / (dh * 1.0) / n)), off = (r % 2) * (PI / m);
        if (!inked(t)) continue;
        for (let j = 0; j < m; j++) {
          const ph = off + (j / m) * TAU; if (Math.cos(ph) < 0.14) continue;
          const pts = [], sidesN = p.sides || 6, ra = Math.min((PI * rad) / m, dh / 2) * 0.86;
          for (let i = 0; i < sidesN; i++) {
            const a = PI / sidesN + (i / sidesN) * TAU, dph = (Math.cos(a) * ra) / Math.max(rad, 1), dt = (Math.sin(a) * ra) / H;
            const q = proj(t + dt, ph + dph); pts.push([q[0], q[1]]);
          }
          if (sidesN >= 10) D.smooth('mh', pts, true); else D.poly('mh', pts, true);
        }
      }
    }
    // strictures and silhouette, solid where observed, dotted beyond
    for (let s = 1; s < segs; s++) {
      const pts = []; for (let i = 0; i <= 30; i++) { const q = proj(bounds[s], -PI / 2 + (i / 30) * PI); pts.push([q[0], q[1]]); }
      D.smooth(inked(bounds[s]) ? 'mk' : 'md', pts);
    }
    for (const side of [sil, sil.map((q) => [-q[0], q[1], q[2]])]) {
      const a = side.filter((q) => inked(q[2])), b = side.filter((q) => !inked(q[2]) || Math.abs(q[2] - complete) < 1 / N);
      if (a.length > 1) D.smooth('mk', a.map((q) => [q[0], q[1]]));
      if (b.length > 1 && complete < 0.995) D.poly('md', b.map((q) => [q[0], q[1]]));
    }
    D.smooth(inked(1) ? 'mk' : 'md', rimPts(true));
    // shading
    if (lod >= 2) {
      const g = 1.3247179572447, rr = rng((p.seed || 3) + 11); let sx = 0.5, sy = 0.5;
      const cnt = lod >= 3 ? 1500 : 600;
      for (let i = 0; i < cnt; i++) {
        sx = (sx + 1 / g) % 1; sy = (sy + 1 / (g * g)) % 1;
        const t = sy, ph = (sx - 0.5) * PI; if (!inked(t)) continue;
        const dens = Math.pow(Math.max(0, Math.sin(ph)), 2.4) * (0.45 + 0.55 * t);
        if (rr() > dens) continue;
        const q = proj(t, ph); D.dot('ms', q[0], q[1]);
      }
    }
    // apical horn
    const top = proj(0, 0), hl = p.horn == null ? 22 : p.horn;
    if (hl > 0) blade(D, [top[0], top[1] + 1], [top[0] + hl * 0.12, top[1] - hl], 1.8, { barbs: lod >= 2 ? 1 : 0, barbLen: 3.4 });
    for (const f of feet) if (f.z >= 0) drawFoot(f);
    return D;
  }

  /* =====================================================================================
     CENTRIC DIATOM: a circular valve read face-on. Sectors alternate raised / depressed.
     p: n (sectors), rings, variant 'actino'|'arachno'|'coscino', processes, tissue, alive, lod, complete
     ===================================================================================== */
  function centric(p) {
    const D = new Drawing(), lod = p.lod == null ? 2 : p.lod, R = p.R || 50, n = clamp(p.n || 6, 2, 24);
    const variant = p.variant || 'actino', rnd = rng(p.seed || 5), rot0 = p.rot == null ? -PI / 2 : p.rot;
    const complete = p.complete == null ? 1 : p.complete;
    const inkSector = (i) => (i + 0.5) / n <= complete + 1e-6;
    D.circle('mg', 0, 0, R);
    const rIn = R * (p.hub == null ? 0.2 : p.hub), rOut = R * 0.86;
    const tissueC = () => { if (p.tissue > 0 || p.alive) stain(D, 0, 0, rIn * (0.9 + 0.9 * (p.tissue || 0)), { blue: p.blueTissue, alive: p.alive, lod, seed: p.seed }); };
    if (variant === 'coscino') { if (lod >= 1) {
      // hexagonal areolae, shrinking to the margin
      const step = R / ([5, 8, 12, 17][lod]);
      for (let gy = -R; gy <= R; gy += step * 0.866) {
        const row = Math.round(gy / (step * 0.866));
        for (let gx = -R; gx <= R; gx += step) {
          const x = gx + (row % 2 ? step / 2 : 0), y = gy, rr = Math.hypot(x, y);
          if (rr > rOut - step * 0.3 || rr < rIn * 0.6) continue;
          const sec = Math.floor(normAng(Math.atan2(y, x) - rot0) / (TAU / n));
          if (!inkSector(sec)) continue;
          const pr = step * 0.43 * (1 - 0.35 * Math.pow(rr / rOut, 2)), pts = [];
          for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + PI / 6; pts.push([x + Math.cos(a) * pr, y + Math.sin(a) * pr]); }
          D.poly('mh', pts, true);
        }
      }
    } } else {
      const rings = p.rings || [3, 5, 8, 11][lod];
      for (let i = 0; i < n; i++) {
        const a0 = rot0 + (i / n) * TAU, a1 = rot0 + ((i + 1) / n) * TAU, ink = inkSector(i);
        // sector boundary
        D.line(ink ? 'mh' : 'md', Math.cos(a0) * rIn, Math.sin(a0) * rIn, Math.cos(a0) * rOut, Math.sin(a0) * rOut);
        if (!ink || lod === 0) continue;
        const raised = (i % 2 === 0) || variant === 'arachno';
        if (variant === 'arachno') {
          for (let k = 1; k < rings; k++) { const rr = lerp(rIn, rOut, k / rings), pts = []; for (let j = 0; j <= 6; j++) { const a = lerp(a0, a1, j / 6); pts.push([Math.cos(a) * rr * (1 - 0.035 * Math.sin((j / 6) * PI)), Math.sin(a) * rr * (1 - 0.035 * Math.sin((j / 6) * PI))]); } D.poly('mh', pts); }
          const sub = lod >= 2 ? 3 : 1;
          for (let j = 1; j <= sub; j++) { const a = lerp(a0, a1, j / (sub + 1)); D.line('mf', Math.cos(a) * lerp(rIn, rOut, 0.3), Math.sin(a) * lerp(rIn, rOut, 0.3), Math.cos(a) * rOut, Math.sin(a) * rOut); }
        } else {
          // rows of areolae radiating; raised sectors carry rings of open pores, depressed ones are stippled
          const rows = raised ? rings : rings * 2;
          for (let k = 0; k < rows; k++) {
            const rr = lerp(rIn * 1.25, rOut * 0.97, (k + 0.5) / rows), arc = (a1 - a0) * rr, m = Math.max(1, Math.floor(arc / (raised ? (rOut - rIn) / rings * 0.95 : (rOut - rIn) / rows * 1.05)));
            for (let j = 0; j < m; j++) {
              const a = a0 + ((j + 0.5 + (k % 2 ? 0.0 : 0)) / m) * (a1 - a0), x = Math.cos(a) * rr, y = Math.sin(a) * rr;
              if (raised) { if (lod >= 1) D.circle('mh', x, y, Math.min(arc / m, (rOut - rIn) / rings) * 0.36); else D.dot('ms', x, y); }
              else D.dot('ms', x, y);
            }
          }
        }
      }
    }
    // hub
    tissueC();
    D.circle('mh', 0, 0, rIn);
    if (lod >= 1) { const m = n; for (let i = 0; i < m; i++) { const a = rot0 + ((i + 0.5) / m) * TAU; D.circle('mh', Math.cos(a) * rIn * 0.6, Math.sin(a) * rIn * 0.6, rIn * 0.16); } }
    // margin: mantle with costae
    D.circle('mh', 0, 0, rOut);
    const costae = n * ([2, 4, 6, 8][lod]);
    for (let i = 0; i < costae; i++) {
      const a = rot0 + (i / costae) * TAU;
      if (!inkSector(Math.floor(normAng(a - rot0 + 1e-6) / (TAU / n)))) continue;
      D.line('mh', Math.cos(a) * rOut, Math.sin(a) * rOut, Math.cos(a) * R, Math.sin(a) * R);
    }
    // limb: solid where observed, dotted elsewhere
    { const N = 120; let run = [], st = null;
      for (let i = 0; i <= N; i++) { const a = rot0 + (i / N) * TAU, ink = inkSector(Math.min(n - 1, Math.floor((i / N) * n))); const pt = [Math.cos(a) * R, Math.sin(a) * R];
        if (st !== null && ink !== st) { run.push(pt); D.poly(st ? 'mk' : 'md', run); run = []; } st = ink; run.push(pt); }
      D.poly(st ? 'mk' : 'md', run); }
    // processes (ocelli) on the rim
    const procs = p.processes == null ? 0 : p.processes;
    for (let i = 0; i < procs; i++) { const a = rot0 + ((i + 0.5) / procs) * TAU; D.circle('mgk', Math.cos(a) * (R + 1.5), Math.sin(a) * (R + 1.5), 2.6); if (p.setae) blade(D, [Math.cos(a) * (R + 4), Math.sin(a) * (R + 4)], [Math.cos(a) * (R + 4 + p.setae), Math.sin(a) * (R + 4 + p.setae)], 0.4); }
    if (lod >= 2) stipple(D, 0, 0, R * 0.98, lod >= 3 ? 1500 : 500, crescent(0.5), 'ms', p.seed);
    return D;
  }

  /* =====================================================================================
     DISCOID (Stephoidea / Porodiscus): a flat lens of concentric chambered rings, seen a little
     obliquely, with n chambered arms. A journey or a history: rings are stages, arms are motifs.
     p: n (arms), rings, R, arm, complete, gap, tissue, alive, web (translator), lod, seed, tilt
     ===================================================================================== */
  function discoid(p) {
    const D = new Drawing(), lod = p.lod == null ? 2 : p.lod, rnd = rng(p.seed || 13), R = p.R || 46;
    const n = clamp(p.n | 0, 3, 12), rings = clamp(p.rings || 3, 2, 7);
    const ax = p.tilt ? p.tilt[0] : 0.62 + rnd() * 0.25, ay = p.tilt ? p.tilt[1] : 0.18 - rnd() * 0.36, spin = rnd() * TAU;
    const complete = p.complete == null ? 1 : clamp(p.complete, 0, 1), gap = p.gap == null ? -0.6 : p.gap;
    const P = (r, a, z) => { const q = rot([Math.cos(a) * r, Math.sin(a) * r, z || 0], ax, ay); return [q[0], -q[1], q[2]]; };
    const inked = (a) => inkedAt(a, complete, gap);
    const ring = (r, cls, a0, a1, z) => { const pts = [], N = Math.max(24, Math.round(r * 1.4)); for (let i = 0; i <= N; i++) { const a = a0 + (a1 - a0) * (i / N); const q = P(r, a, z); pts.push([q[0], q[1]]); } D.smooth(cls, pts); };
    const ringSplit = (r, clsIn, z) => { // solid where observed, dotted in the unread sector
      const N = 96; let run = [], st = null;
      for (let i = 0; i <= N; i++) { const a = (i / N) * TAU, ink = inked(a), q = P(r, a, z), pt = [q[0], q[1]]; if (st !== null && ink !== st) { run.push(pt); D.poly(st ? clsIn : 'md', run); run = []; } st = ink; run.push(pt); }
      D.poly(st ? clsIn : 'md', run);
    };
    const armA = (i) => spin + (i / n) * TAU, armLen = p.arm == null ? R * 0.7 : p.arm, aw = R * 0.075;
    const arm = (i) => {
      const a = armA(i), ink = inked(a), segs = Math.max(3, Math.round(armLen / (aw * 2.2)));
      const L = [], Rt = [];
      for (let k = 0; k <= segs; k++) { const t = k / segs, r = R * 0.98 + armLen * t, w = aw * (1 - 0.55 * t), da = w / r; const ql = P(r, a - da), qr = P(r, a + da); L.push([ql[0], ql[1]]); Rt.push([qr[0], qr[1]]); }
      const tip = P(R + armLen + aw * 3.2, a);
      const body = L.concat([[tip[0], tip[1]]]).concat(Rt.slice().reverse());
      if (!ink) { D.poly('md', body); return; }
      D.poly('mgk', body, true);
      for (let k = 1; k < segs; k++) D.line('mh', L[k][0], L[k][1], Rt[k][0], Rt[k][1]);
      if (lod >= 2) for (let k = 0; k < segs; k++) { const m = [(L[k][0] + Rt[k + 1][0]) / 2, (L[k][1] + Rt[k + 1][1]) / 2]; D.dot('ms', m[0] + (Rt[k][0] - L[k][0]) * 0.18, m[1] + (Rt[k][1] - L[k][1]) * 0.18); }
      D.line('mh', (L[segs][0] + Rt[segs][0]) / 2, (L[segs][1] + Rt[segs][1]) / 2, tip[0], tip[1]);
      D.mark('spine', tip[0], tip[1], i);
    };
    // the web between the arms (patagium): a translator's spongy veil, faint
    if (p.web && lod >= 1) for (let k = 1; k <= 3; k++) { const r = R + armLen * (0.22 + k * 0.2); for (let i = 0; i < n; i++) { const a0 = armA(i), a1 = armA(i + 1); if (!inked((a0 + a1) / 2)) continue; ring(r * (1 - 0.06 * Math.sin(k)), 'mf', a0 + 0.08, a1 - 0.08); } }
    // arms behind the disc first
    for (let i = 0; i < n; i++) if (P(1, armA(i))[2] < 0) arm(i);
    // the lens: two walls, the far one faint
    { const pts = []; for (let i = 0; i < 72; i++) { const q = P(R * 1.01, (i / 72) * TAU); pts.push([q[0], q[1]]); } D.smooth('mg', pts, true); }
    ring(R, 'mf', 0, TAU, -R * 0.09);
    // chambers ring by ring
    const rIn = R * 0.18;
    for (let k = 1; k <= rings; k++) {
      const r0 = lerp(rIn, R, (k - 1) / rings), r1 = lerp(rIn, R, k / rings), m = Math.max(n, Math.round((TAU * (r0 + r1) / 2) / ((r1 - r0) * 1.15) / n) * n);
      for (let j = 0; j < m; j++) {
        const a = spin + ((j + (k % 2) * 0.5) / m) * TAU, ink = inked(a);
        if (!ink) continue;
        const q0 = P(r0, a), q1 = P(r1, a); D.line('mh', q0[0], q0[1], q1[0], q1[1]);
        if (lod >= 2) { const am = a + Math.PI / m, rm = (r0 + r1) / 2, pr = Math.min((r1 - r0) * 0.3, (rm * TAU / m) * 0.28), pts = [];
          for (let s = 0; s < 10; s++) { const t = (s / 10) * TAU, q = P(rm + Math.cos(t) * pr, am + (Math.sin(t) * pr) / rm); pts.push([q[0], q[1]]); }
          D.smooth('mh', pts, true); if (lod >= 3 || r1 - r0 > 7) lip(D, pts, 'mk'); }
      }
      ringSplit(r1, k === rings ? 'mk' : 'mh');
      if (k === rings) ringSplit(r1 - Math.max(0.9, R * 0.02), 'mh');
    }
    // the central chamber
    { const pts = []; for (let i = 0; i < 24; i++) { const q = P(rIn, (i / 24) * TAU); pts.push([q[0], q[1]]); } D.smooth('mk', pts, true); }
    if (p.tissue > 0 || p.alive) stain(D, 0, 0, rIn * (0.8 + 0.5 * (p.tissue || 0)), { alive: p.alive, lod, seed: p.seed, blue: p.blueTissue });
    if (lod >= 2) stipple(D, 0, 0, R * 0.98, lod >= 3 ? 2600 : 900, (x, y, r) => { const t = x * 0.62 + y * 0.78; return t <= 0 ? 0 : 0.5 * Math.pow(t, 1.4); }, 'ms', p.seed);
    // arms toward us
    for (let i = 0; i < n; i++) if (P(1, armA(i))[2] >= 0) arm(i);
    return D;
  }

  /* =====================================================================================
     PENNATE DIATOM: a lanceolate valve, raphe down the middle, transverse striae — lines of a poem.
     p: striae, L, W, shape 'navicula'|'pinnularia'|'gomphonema'|'cymbella', complete, tissue, alive, lod
     ===================================================================================== */
  function pennate(p) {
    const D = new Drawing(), lod = p.lod == null ? 2 : p.lod, L = p.L || 70, W = p.W || 15, shape = p.shape || 'navicula';
    const complete = p.complete == null ? 1 : p.complete;
    const half = (t) => { // t ∈ [-1,1] along the apical axis → half width
      const a = Math.abs(t);
      if (shape === 'pinnularia') return W * Math.pow(1 - Math.pow(a, 6), 0.5) * (1 - 0.1 * Math.cos(t * PI * 2) * 0.5);
      if (shape === 'gomphonema') return W * Math.pow(1 - Math.pow(a, 2.6), 0.62) * (1 + 0.28 * t) * (1 + 0.1 * Math.cos(t * PI * 1.5));
      if (shape === 'capitate') return W * (Math.pow(1 - Math.pow(a, 2.2), 0.7) * 0.9 + 0.22 * Math.exp(-Math.pow((a - 0.86) / 0.1, 2)) * (a < 0.995 ? 1 : 0));
      return W * Math.pow(1 - Math.pow(a, 2.1), 0.72);
    };
    const N = 80, right = [], leftp = [];
    for (let i = 0; i <= N; i++) { const t = -1 + (2 * i) / N; right.push([half(t), t * L]); leftp.push([-half(t), t * L]); }
    const outline = right.concat(leftp.reverse());
    D.smooth('mg', outline, true);
    if (p.tissue > 0 || p.alive) { // two chloroplast plates either side of the raphe
      const k = 0.35 + 0.5 * (p.tissue || 0);
      for (const sgn of [-1, 1]) { const pts = []; for (let i = 0; i <= 20; i++) { const t = -k + (2 * k * i) / 20; pts.push([sgn * half(t) * 0.78, t * L]); } for (let i = 20; i >= 0; i--) { const t = -k + (2 * k * i) / 20; pts.push([sgn * half(t) * 0.3, t * L]); } D.smooth(p.blueTissue ? 'mb' : 'mt', pts, true); }
      if (p.alive) D.circle(p.blueTissue ? 'mb2' : 'mt2', 0, 0, W * 0.16);
    }
    // striae
    const S = p.striae || [7, 26, 44, 64][lod], cut = -1 + 2 * complete;
    for (let i = 0; i < S; i++) {
      const t = -0.94 + (1.88 * (i + 0.5)) / S, w = half(t); if (w < 1.2) continue;
      const stauros = Math.abs(t) < (p.stauros || 0.05); if (stauros) continue;
      const slant = (p.radiate == null ? 0.16 : p.radiate) * (t > 0 ? -1 : 1) * (1 - Math.abs(t)) * W * 0.5;
      for (const sgn of [-1, 1]) {
        const x0 = sgn * w * 0.94, x1 = sgn * w * (p.axial || 0.16), y0 = t * L, y1 = t * L + slant;
        if (t > cut && complete < 0.995) { if (i % 3 === 0) D.line('md', x0, y0, x1, y1); }
        else if (p.punctate && lod >= 2) { const m = Math.max(2, Math.round(Math.abs(x0 - x1) / 1.7)); for (let j = 0; j < m; j++) D.dot('ms', lerp(x0, x1, (j + 0.5) / m), lerp(y0, y1, (j + 0.5) / m)); }
        else D.line('mh', x0, y0, x1, y1);
      }
    }
    // raphe with central nodule and terminal fissures
    const g = L * 0.05;
    D.smooth('mk', [[0.6, -L * 0.9], [0.9, -L * 0.5], [0.4, -g * 1.6], [1.4, -g]]);
    D.smooth('mk', [[1.4, g], [0.4, g * 1.6], [0.9, L * 0.5], [0.6, L * 0.9]]);
    D.smooth('mh', [[0.6, -L * 0.9], [-0.6, -L * 0.94], [-1.8, -L * 0.9]]);
    D.smooth('mh', [[0.6, L * 0.9], [-0.6, L * 0.94], [-1.8, L * 0.9]]);
    // outline: observed solid, the rest dotted
    if (complete >= 0.995) D.smooth('mk', outline, true);
    else {
      const a = right.filter((q) => q[1] / L <= cut + 0.03), b = right.filter((q) => q[1] / L >= cut - 0.03);
      const la = a.map((q) => [-q[0], q[1]]), lb = b.map((q) => [-q[0], q[1]]);
      if (a.length > 1) D.smooth('mk', la.slice().reverse().concat(a.slice(1)));
      if (b.length > 1) D.poly('md', b.concat(lb.slice().reverse()));
    }
    if (lod >= 1 && complete >= 0.995) { const inner = outline.map((q) => [q[0] * 0.93, q[1] * 0.985]); D.smooth('mf', inner, true); }
    return D;
  }

  /* =====================================================================================
     CHAIN (after Chaetoceros): cells end to end, setae from the corners. A chapter: one cell per paragraph.
     Returned in pixel space so the reader can hang it beside the text as a living scroll.
     p: cells:[{len (0..), setae:[{cls, len}], buds, foot, state}], height, width
     ===================================================================================== */
  function chain(p) {
    const D = new Drawing(), cells = p.cells, Hh = p.height || 600, w = p.width || 9, gap = p.gap == null ? 3 : p.gap;
    const total = cells.reduce((s, c) => s + Math.max(c.len, 0.0001), 0), minH = p.minCell || 5;
    const avail = Hh - gap * (cells.length - 1) - minH * cells.length;
    let y = 0; const out = [];
    cells.forEach((c, i) => {
      const h = minH + (avail * Math.max(c.len, 0.0001)) / total, x0 = -w / 2, x1 = w / 2, rr = Math.min(2.6, h / 2.2);
      const d = 'M' + r1(x0 + rr) + ' ' + r1(y) + 'L' + r1(x1 - rr) + ' ' + r1(y) + 'Q' + r1(x1) + ' ' + r1(y) + ' ' + r1(x1) + ' ' + r1(y + rr) + 'L' + r1(x1) + ' ' + r1(y + h - rr) + 'Q' + r1(x1) + ' ' + r1(y + h) + ' ' + r1(x1 - rr) + ' ' + r1(y + h) + 'L' + r1(x0 + rr) + ' ' + r1(y + h) + 'Q' + r1(x0) + ' ' + r1(y + h) + ' ' + r1(x0) + ' ' + r1(y + h - rr) + 'L' + r1(x0) + ' ' + r1(y + rr) + 'Q' + r1(x0) + ' ' + r1(y) + ' ' + r1(x0 + rr) + ' ' + r1(y) + 'Z';
      out.push({ i, y, h, d, c });
      y += h + gap;
    });
    D.cells = out; D.width = w; D.height = y - gap;
    return D;
  }

  window.MORPH = { Drawing, rng, hash, radiolarian, nassellarian, centric, discoid, pennate, chain, blade, stipple, stain, lip, crescent, clamp, lerp, TAU, PI, r1 };
})();
