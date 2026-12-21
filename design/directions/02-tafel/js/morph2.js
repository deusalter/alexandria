/* morph2.js — foraminifera (memories) and the siphonophore colony (manuscripts). Extends MORPH. */
(function () {
  'use strict';
  const M = window.MORPH, { Drawing, rng, blade, stipple, crescent, clamp, lerp, TAU } = M, PI = Math.PI;

  /* a globular chamber: lobed contour, pores as open rings where there is room, a crescent of shade */
  function chamber(D, c, spec, lod, seed, last, coil) {
    const dotted = spec.dotted, sq = c.squash || 1, pts = [], n = 40, rr = rng(seed);
    for (let j = 0; j < n; j++) { const a = (j / n) * TAU; pts.push([c.x + Math.cos(a) * c.r, c.y + Math.sin(a) * c.r * sq]); }
    D.smooth('mg', pts, true);
    if (spec.tissue) D.smooth(spec.tissue === 'blue' ? 'mb' : 'mt', pts.map((q) => [c.x + (q[0] - c.x) * 0.6, c.y + (q[1] - c.y) * 0.6]), true);
    if (dotted) { D.smooth(spec.blue ? 'mdb' : 'md', pts, true); return; }
    if (lod >= 2 && c.r > 5) {
      // cancellate wall: rings of pores following the sphere
      const rings = Math.max(2, Math.round(c.r / (lod >= 3 ? 2.6 : 3.6)));
      for (let k = 1; k <= rings; k++) {
        const th = (k / (rings + 0.6)) * (PI / 2), m = Math.max(5, Math.round(TAU * Math.sin(th) * rings * 0.95)), off = (k % 2) * (PI / m) + c.a;
        for (let j = 0; j < m; j++) {
          const ph = off + (j / m) * TAU, px = Math.sin(th) * Math.cos(ph), py = Math.sin(th) * Math.sin(ph), z = Math.cos(th);
          const pr = (c.r / rings) * 0.3;
          if (z < 0.2) continue;
          D.ellipse('mh', c.x + px * c.r * 0.98, c.y + py * c.r * 0.98 * sq, pr * z + 0.15, pr, ph);
        }
      }
    }
    if (lod >= 1) stipple(D, c.x, c.y, c.r * 0.93, Math.round(c.r * c.r * (lod >= 3 ? 2.2 : lod >= 2 ? 1.3 : 0.5)), (x, y, r) => crescent(1.7)(x, y, r), 'ms', seed + 3);
    D.smooth(spec.blue ? 'mkb' : 'mk', pts, true);
    if (spec.spines && lod >= 1) { // planktonic spines: hairlines that keep the test afloat
      const m = spec.spines;
      for (let j = 0; j < m; j++) { const a = c.a - 1.9 + (j / Math.max(1, m - 1)) * 3.8 + (rr() - 0.5) * 0.2, l = c.r * (0.7 + rr() * 0.7); D.line('mh', c.x + Math.cos(a) * c.r, c.y + Math.sin(a) * c.r * sq, c.x + Math.cos(a) * (c.r + l), c.y + Math.sin(a) * (c.r + l) * sq); }
    }
    if (last) { // the aperture, with its lip
      const a = c.a + (coil === 'spiral' ? 2.0 : coil === 'biserial' ? 0.2 * (c.side || 1) : 0), ax = c.x + Math.cos(a) * c.r * 0.72, ay = c.y + Math.sin(a) * c.r * 0.72 * sq;
      D.ellipse('mi', ax, ay, c.r * 0.26, c.r * 0.1, a + PI / 2);
      D.ellipse('mh', ax, ay, c.r * 0.33, c.r * 0.16, a + PI / 2);
    }
  }

  /* FORAMINIFER — p: chambers:[{size, dotted, blue, tissue, spines}], coil, lod, seed, broken */
  M.foram = function (p) {
    const D = new Drawing(), lod = p.lod == null ? 2 : p.lod, rnd = rng(p.seed || 9);
    const ch = p.chambers && p.chambers.length ? p.chambers : [{ size: 1 }], coil = p.coil || 'spiral', N = ch.length, base = p.base || 7, cells = [];
    const sz = (i) => 0.84 + 0.32 * Math.sqrt(clamp(ch[i].size, 0.05, 2.5));
    if (coil === 'spiral') {
      const g = 1.2, dA = 0.96; let d = base * 0.9;
      for (let i = 0; i < N; i++) { const a = -2.2 + i * dA; cells.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: d * 0.66 * sz(i), a, i }); d *= g; }
    } else if (coil === 'uniserial') {
      let y = 0, r = base * 0.62;
      for (let i = 0; i < N; i++) { const cr = r * sz(i); if (i) y += cr * 0.86; cells.push({ x: Math.sin(i * 0.5) * 1.2, y, r: cr, a: PI / 2, i, squash: 0.84 }); y += cr * 0.72; r *= 1.1; }
    } else if (coil === 'biserial') {
      let y = 0, r = base * 0.6;
      for (let i = 0; i < N; i++) { const cr = r * sz(i), side = i % 2 ? 1 : -1; cells.push({ x: side * cr * 0.6, y, r: cr, a: PI / 2 + side * 0.4, i, side, squash: 0.9 }); y += cr * 0.74; r *= 1.07; }
    } else if (coil === 'cluster') {
      let r = base * 0.62; cells.push({ x: 0, y: 0, r, a: 0, i: 0 });
      for (let i = 1; i < N; i++) { const pa = cells[Math.max(0, i - 1 - Math.floor(rnd() * 2))], an = rnd() * TAU, cr = r * sz(i); cells.push({ x: pa.x + Math.cos(an) * (pa.r + cr) * 0.66, y: pa.y + Math.sin(an) * (pa.r + cr) * 0.66, r: cr, a: an, i }); r *= 1.12; }
    } else if (coil === 'orb') {
      cells.push({ x: 0, y: 0, r: base * 1.7 * sz(0), a: -PI / 2, i: 0, orb: true });
    } else if (coil === 'flask') {
      cells.push({ x: 0, y: 0, r: base * 1.45, a: -PI / 2, i: 0, flask: true });
    }
    cells.forEach((c, idx) => {
      const spec = ch[c.i] || {}, last = idx === cells.length - 1;
      if (c.flask) { // a flask with a long neck and ribs: something spoken
        const pts = [], H = c.r * 3.1;
        for (let j = 0; j <= 18; j++) { const t = j / 18, w = c.r * (t < 0.5 ? Math.sin((t / 0.5) * PI * 0.5 + 0.42) : lerp(Math.sin(PI * 0.5 + 0.42), 0.13, Math.pow((t - 0.5) / 0.5, 0.55))); pts.push([c.x + w, c.y + c.r * 0.9 - t * H]); }
        const full = pts.concat(pts.slice().reverse().map((q) => [2 * c.x - q[0], q[1]]));
        D.smooth('mgk', full, true);
        const ribs = Math.max(3, Math.min(9, N + 2));
        for (let k = 0; k < ribs; k++) { const f = Math.cos(((k + 0.5) / ribs) * PI), col = []; for (let j = 1; j <= 17; j++) col.push([c.x + (pts[j][0] - c.x) * f, pts[j][1]]); D.smooth(f > 0.5 ? 'mk' : 'mh', col); }
        D.ellipse('mgk', c.x, pts[18][1], (pts[18][0] - c.x) * 2.1, 1.3, 0);
        if (lod >= 2) stipple(D, c.x + c.r * 0.3, c.y, c.r * 0.7, 260, crescent(1.6), 'ms', 5);
        return;
      }
      if (c.orb) spec.spines = spec.spines || 22;
      chamber(D, c, spec, lod, (p.seed || 9) * 1 + idx * 17, last && !c.orb, coil);
      D.mark('chamber', c.x, c.y, { i: c.i, r: c.r });
    });
    if (p.broken && cells.length) { const c = cells[cells.length - 1], pts = []; for (let i = 0; i <= 6; i++) pts.push([c.x - c.r * 1.05 + (i / 6) * c.r * 2.1, c.y + ((i % 2) - 0.5) * c.r * 0.34 + c.r * 0.3]); D.poly('mgap', pts); D.poly('mk', pts); }
    return D;
  };

  /* COLONY — a manuscript. The stem runs left to right and sags; every chapter is a polyp hanging from it.
     p: parts:[{zooids:[{size 0..1.6, state, tent (motifs), alive, beads, id, n}]}], lod, unit
     state: 'revised' (shaded) | 'drafted' (contour) | 'stalled' (tied off) | 'unwritten' (dotted, not observed) */
  M.colony = function (p) {
    const D = new Drawing(), lod = p.lod == null ? 2 : p.lod, U = p.unit || 30, parts = p.parts;
    const zs = []; let s = 2.6;
    parts.forEach((pt, pi) => { pt.s0 = s; pt.zooids.forEach((z) => { z.s = s; z.part = pi; zs.push(z); s += 1; }); pt.s1 = s - 1; s += 0.9; });
    const Stot = s - 0.9 + 0.4, sag = p.sag == null ? U * 2.1 : p.sag;
    const P = (t) => [t * U, Math.sin((t / Stot) * PI * 1.08 + 0.25) * sag - Math.pow(t / Stot, 2) * sag * 0.2];
    const firstUn = zs.findIndex((z) => z.state === 'unwritten'), sDot = firstUn < 0 ? Stot + 1 : zs[firstUn].s - 0.5;
    const stem = (off, a, b) => { const pts = []; for (let t = a; t < b; t += 0.25) { const q = P(t); pts.push([q[0], q[1] + off]); } const q = P(b); pts.push([q[0], q[1] + off]); return pts; };
    // tentacles hang behind everything
    zs.forEach((z, i) => {
      if (z.state === 'unwritten' || lod < 1) return;
      const b = P(z.s), len = U * (1.4 + 5.2 * clamp(z.size, 0.04, 1.6)), rr = rng(i * 97 + 13), sw = (rr() - 0.5) * U * 0.7, pts = [];
      for (let k = 0; k <= 16; k++) { const u = k / 16; pts.push([b[0] + U * 0.2 + Math.sin(u * PI * (1.1 + rr() * 0.02) + i) * U * 0.2 * u + sw * u * u, b[1] + U * 0.5 + u * len]); }
      D.smooth(z.state === 'stalled' ? 'mf' : 'mh', pts);
      if (lod >= 2) { const nT = clamp((z.tent || 1) * 2, 2, 14); for (let k = 1; k <= nT; k++) { const q = pts[Math.round((k / (nT + 1)) * 15) + 1], dir = k % 2 ? 1 : -1, l2 = U * 0.16 + (k % 3) * U * 0.05;
          D.smooth('mh', [[q[0], q[1]], [q[0] + dir * l2 * 0.8, q[1] + l2 * 0.5], [q[0] + dir * l2, q[1] + l2 * 1.3]]); D.ellipse('mi', q[0] + dir * l2, q[1] + l2 * 1.3 + 1.1, 0.75, 1.3, 0); } }
      D.mark('tip', pts[16][0], pts[16][1], i);
    });
    // the stem: a double line where written, dotted where not
    const sEnd = Stot;
    D.poly('mk', stem(-1.2, 0.5, Math.min(sDot, sEnd))); D.poly('mh', stem(1.2, 0.5, Math.min(sDot, sEnd)));
    if (sDot < sEnd) D.poly('md', stem(0, sDot, sEnd));
    // the float
    { const q = P(0.3), fx = q[0] - U * 0.2, fy = q[1] - U * 0.2, pts = [];
      for (let k = 0; k < 32; k++) { const a = (k / 32) * TAU, r0 = U * 0.5 * (1 + 0.2 * Math.cos(a + PI / 2)); pts.push([fx + Math.cos(a) * r0 * 0.74, fy + Math.sin(a) * r0 * 1.15]); }
      D.smooth('mgk', pts, true); D.ellipse('mh', fx, fy - U * 0.14, U * 0.17, U * 0.25, 0); D.ellipse('mh', fx, fy - U * 0.14, U * 0.09, U * 0.14, 0); D.circle('mi', fx, fy - U * 0.56, 1.1);
      if (lod >= 2) stipple(D, fx, fy, U * 0.5, 260, crescent(1.6), 'ms', 3);
      D.mark('float', fx, fy - U * 0.7, 0); }
    // swimming bells: one pair for every part of the book
    const nb = parts.length * 2;
    for (let b = 0; b < nb; b++) {
      const t = 0.75 + (b / nb) * 1.5, q = P(t), up = b % 2 === 0, w = U * 0.56, h = U * 0.6, cx = q[0], cy = q[1] + (up ? -1 : 1) * (h * 0.62 + 3);
      const sgn = up ? -1 : 1, pts = [];
      for (let k = 0; k <= 20; k++) { const a = (k / 20) * PI; pts.push([cx - Math.cos(a) * w * 0.5, cy + sgn * (Math.sin(a) * h * 0.72 - h * 0.2)]); }
      const closed = pts.concat([[cx + w * 0.32, cy - sgn * h * 0.3], [cx - w * 0.32, cy - sgn * h * 0.3]]);
      D.smooth('mgk', closed, true);
      D.smooth('mh', [[cx - w * 0.26, cy - sgn * h * 0.22], [cx - w * 0.3, cy + sgn * h * 0.14], [cx, cy + sgn * h * 0.36], [cx + w * 0.3, cy + sgn * h * 0.14], [cx + w * 0.26, cy - sgn * h * 0.22]]);
      if (lod >= 2) { for (let k = -2; k <= 2; k++) D.smooth('mf', [[cx + k * w * 0.11, cy - sgn * h * 0.26], [cx + k * w * 0.17, cy + sgn * h * 0.1], [cx + k * w * 0.08, cy + sgn * h * 0.46]]); stipple(D, cx, cy, w * 0.5, 80, crescent(1.6), 'ms', b + 40); }
    }
    // part marks on the stem
    parts.forEach((pt, pi) => { const q = P(pt.s0 - 0.62); D.mark('part', q[0], q[1], pi); if (pt.s0 - 0.62 < sDot) D.line('mk', q[0], q[1] - 5, q[0], q[1] + 5); else D.line('md', q[0], q[1] - 5, q[0], q[1] + 5); });
    // the persons of the colony
    zs.forEach((z, i) => {
      const b = P(z.s), len = U * (0.9 + 1.5 * Math.sqrt(clamp(z.size, 0.03, 1.6))), wid = U * (0.2 + 0.1 * Math.sqrt(clamp(z.size, 0.03, 1.6)));
      const lean = Math.sin(i * 1.7) * 0.07, cx = (u) => b[0] + Math.sin(lean) * u * len + Math.sin(u * 2.4 + i) * 0.8, cy = (u) => b[1] + 1 + u * len;
      const prof = (u) => u < 0.12 ? lerp(0.16, 0.3, u / 0.12) : u < 0.86 ? 0.3 + 0.7 * Math.pow(Math.sin(((u - 0.12) / 0.74) * PI), 0.8) * (0.72 + 0.28 * (u - 0.12) / 0.74) : lerp(0.52, 0.66, (u - 0.86) / 0.14);
      const L = [], R = [];
      for (let k = 0; k <= 18; k++) { const u = k / 18, w = wid * prof(u); L.push([cx(u) - w, cy(u)]); R.push([cx(u) + w, cy(u)]); }
      const body = L.concat(R.slice().reverse());
      D.mark('zooid', b[0], b[1], { i, id: z.id, n: z.n, len, bottom: cy(1) });
      if (z.state === 'unwritten') { D.smooth('md', body, true); return; }
      D.smooth('mg', body, true);
      if (z.alive) D.smooth('mt', body, true);
      else if (z.tissue) D.smooth('mt', body.map((q, k2) => [lerp(q[0], cx(0.5), 0.4), lerp(q[1], cy(0.5), 0.3)]), true);
      if (lod >= 2 && z.state === 'revised') { // revised = worked over: shaded
        const g = 1.3247179572447, r2 = rng(i * 31 + 5); let u = 0.3, v = 0.7; const cnt = Math.round(len * wid * 0.55);
        for (let k = 0; k < cnt; k++) { u = (u + 1 / g) % 1; v = (v + 1 / (g * g)) % 1; if (v < 0.45 || r2() > Math.pow((v - 0.45) / 0.55, 1.3)) continue; D.dot('ms', cx(u) + wid * prof(u) * (v * 2 - 1) * 0.92, cy(u)); }
      }
      if (lod >= 2 && z.state !== 'stalled') for (const f of [-0.42, 0.05, 0.5]) { const ln = []; for (let k = 2; k <= 16; k++) { const u = k / 18; ln.push([cx(u) + wid * prof(u) * f, cy(u)]); } D.smooth('mf', ln); }
      D.smooth('mk', body, true);
      D.ellipse('mgk', cx(1), cy(1), wid * 0.7, wid * 0.22, 0); // the mouth
      if (z.state === 'stalled') { // tied off with a red thread
        const yy = cy(0.13); D.line('mpin', cx(0.13) - wid * 0.6, yy - 1.5, cx(0.13) + wid * 0.6, yy + 1.5); D.line('mpin', cx(0.13) - wid * 0.6, yy + 2, cx(0.13) + wid * 0.6, yy + 5);
        D.smooth('mpin', [[cx(0.13) + wid * 0.6, yy + 1.5], [cx(0.13) + wid * 1.5, yy + 5], [cx(0.13) + wid * 1.3, yy + 11]]);
      }
      // a bract, hooding a finished person
      if (lod >= 1 && z.state === 'revised') { const o = (i % 2 ? 1 : -1); D.smooth('mh', [[b[0], b[1] - 1], [b[0] + o * U * 0.3, b[1] - U * 0.22], [b[0] + o * U * 0.5, b[1] + U * 0.2], [b[0] + o * U * 0.36, b[1] + U * 0.62], [b[0] + o * wid * 0.5, b[1] + U * 0.3]]); }
      // gonophores: one bead for each note kept on this chapter
      if (z.beads && lod >= 1) for (let k = 0; k < Math.min(z.beads, 7); k++) D.circle(z.beadCls || 'mgk', b[0] - U * 0.2 - (k % 2) * 3.2, b[1] + 5 + k * 3.1, 1.7);
    });
    D.zooids = zs; D.P = P; D.U = U;
    return D;
  };
})();
