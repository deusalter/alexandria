/* Legenda — specimens.js
 * The plates. Every motif in Ines Varley's notes is a specimen: an impossible but specific
 * organism or instrument, drawn with the dry exactness of a nineteenth-century plate (habit,
 * section, lettered parts), whose parts are counts of real things in her archive.
 *
 * Rules of the manner:
 *  - no faces, no eyes, no cute legs. Strangeness comes from exact things joined wrongly
 *    (a lead-line that grows from a lily pad; a feather whose barbs are lines of writing).
 *  - real particulars wherever possible: the marks on a sounding line, hopper growth on halite,
 *    the chart symbol for a wreck, the levelling staff's E-pattern, the bench-mark arrow.
 *  - every countable part is a count, and the caption says of what.
 *
 * A specimen is a list of pencil PARTS (see pencil.js) plus lettered labels.
 */
(function () {
  'use strict';
  const LG = window.LG, P = LG.Pencil;
  const cl = LG.clamp, TAU = Math.PI * 2;

  /* ---------------------------------------------------------------- geometry, in unit space (y up) */
  function ell(cx, cy, rx, ry, n, a0, a1, rot) {
    const o = []; n = n || 32; a0 = a0 || 0; a1 = a1 == null ? TAU : a1; rot = rot || 0;
    const closed = Math.abs(a1 - a0 - TAU) < 1e-6;
    for (let i = 0; i < (closed ? n : n + 1); i++) {
      const a = a0 + ((a1 - a0) * i) / n, x = Math.cos(a) * rx, y = Math.sin(a) * ry;
      o.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
    }
    return o;
  }
  function quad(p0, p1, p2, n) { const o = []; n = n || 12; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; o.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]); } return o; }
  function cubic(p0, p1, p2, p3, n) { const o = []; n = n || 16; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; o.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]); } return o; }
  const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  /* a point on a polyline at fraction t, and the tangent there */
  function along(pts, t) {
    let L = 0; const seg = [];
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); L += l; }
    let d = cl(t, 0, 1) * L;
    for (let i = 0; i < seg.length; i++) {
      if (d <= seg[i] || i === seg.length - 1) { const k = seg[i] ? d / seg[i] : 0, a = pts[i], b = pts[i + 1]; const tx = (b[0] - a[0]) / (seg[i] || 1), ty = (b[1] - a[1]) / (seg[i] || 1); return { p: lerp2(a, b, cl(k, 0, 1)), t: [tx, ty], n: [-ty, tx] }; }
      d -= seg[i];
    }
    return { p: pts[pts.length - 1], t: [1, 0], n: [0, 1] };
  }
  /* bilinear point on a quad [a,b,c,d] = bottom-left, bottom-right, top-right, top-left */
  const onQuad = (q, u, v) => lerp2(lerp2(q[0], q[1], u), lerp2(q[3], q[2], u), v);

  /* ---------------------------------------------------------------- the kit */
  function Kit(cx, cy, s, seed) {
    const parts = [], labels = [], texts = [], r = LG.rng(seed);
    const t = (p) => [cx + p[0] * s, cy - p[1] * s];
    const g = (gr) => {
      if (!gr) return null;
      if (gr.r1 != null) { const c = t([gr.cx, gr.cy]); return { cx: c[0], cy: c[1], r0: (gr.r0 || 0) * s, r1: gr.r1 * s, a0: gr.a0, a1: gr.a1 }; }
      const a = t([gr.x0, gr.y0]), b = t([gr.x1, gr.y1]); return { x0: a[0], y0: a[1], x1: b[0], y1: b[1], a0: gr.a0, a1: gr.a1 };
    };
    const sz = cl(s / 90, 0.8, 1.4);
    const K = {
      parts, labels, texts, r, s, t,
      /* fill: f(color, angle, alpha, grad, gap) — kept for older callers */
      f: (color, angle, alpha, grad, gap) => ({ color, angle: angle == null ? -0.9 : angle, alpha: Math.min(1, (alpha == null ? 0.6 : alpha) * 1.22), grad: g(grad), gap: (gap || 2.3) * 0.84 * sz, w: 1.8 * cl(s / 90, 0.8, 1.45) }),
      /* fill with options: a angle, al alpha, g gradient (unit space), gap, wm width multiplier, curve (cross-contour bow) */
      F: (color, o) => { o = o || {}; return { color, angle: o.a == null ? -0.9 : o.a, alpha: Math.min(1, (o.al == null ? 0.6 : o.al) * 1.22), grad: g(o.g), gap: (o.gap || 2.3) * 0.84 * sz, w: 1.8 * cl(s / 90, 0.8, 1.45) * (o.wm || 1), curve: o.curve || 0 }; },
      p: (pts, o) => { o = o || {}; const part = Object.assign({ pts: pts.map(t), closed: true, smooth: o.smooth !== false }, o); parts.push(part); return part; },
      e: (x, y, rx, ry, o) => { o = o || {}; const c = t([x, y]); const part = Object.assign({ pts: P.ellipse(c[0], c[1], rx * s, ry * s, -(o.rot || 0), o.n || 16, o.wob == null ? 0.02 : o.wob, (seed + parts.length * 7) | 0), closed: true, smooth: true }, o); parts.push(part); return part; },
      l: (pts, o) => { o = o || {}; const part = { pts: pts.map(t), closed: false, smooth: o.smooth !== false, erase: false, line: Object.assign({}, o) }; parts.push(part); return part; },
      dot: (x, y, rad, color, alpha) => { const c = t([x, y]); parts.push({ dot: { x: c[0], y: c[1], r: rad * s, color, alpha }, erase: false, closed: false }); },
      glyph: (d, x, y, rot, color, o) => { o = o || {}; const c = t([x, y]); parts.push({ glyph: Object.assign({ d, x: c[0], y: c[1], rot: -(rot || 0), color }, o), erase: false, closed: false }); },
      /* a section face: graphite cross-hatch at 45°, as engravers mark a cut */
      cut: (pts, o) => { o = o || {}; return K.p(pts, Object.assign({ smooth: false, fills: [K.F(o.color || '#5b5966', { a: 0.785, al: 0.5, gap: 1.25, wm: 0.42 })], line: { w: 0.8 } }, o)); },
      /* a lettered part: leader from the part to a free place */
      lab: (at, to, letter) => labels.push({ at: t(at), to: t(to), letter }),
      txt: (at, text, o) => texts.push(Object.assign({ at: t(at), text }, o || {})),
      lw: cl(s / 80, 0.85, 2.1),
      sz,
    };
    return K;
  }

  /* leaf: from base along angle; returns the blade and draws midrib and veins */
  function leaf(K, base, ang, len, wid, o) {
    o = o || {};
    const dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy, ny = dx;
    const P0 = (u, v) => [base[0] + dx * u * len + nx * v * wid, base[1] + dy * u * len + ny * v * wid];
    const blade = [];
    const lobes = o.lobes || 0;
    for (let i = 0; i <= 14; i++) { const u = i / 14, w = Math.sin(Math.PI * Math.pow(u, 0.8)) * (lobes ? 0.75 + 0.25 * Math.cos(u * lobes * TAU) : 1); blade.push(P0(u, w * 0.5)); }
    for (let i = 13; i >= 1; i--) { const u = i / 14, w = Math.sin(Math.PI * Math.pow(u, 0.8)) * (lobes ? 0.75 + 0.25 * Math.cos(u * lobes * TAU + 1) : 1); blade.push(P0(u, -w * 0.5)); }
    const part = K.p(blade, { fills: o.fills === undefined ? [K.F(o.color || '#57ab48', { a: ang + 0.7, al: o.al || 0.7, g: o.g })] : o.fills, line: Object.assign({ w: 0.9 }, o.line || {}), erase: o.erase });
    K.l([P0(0, 0), P0(0.5, 0.02), P0(0.98, 0)], { w: 0.6, alpha: 0.7 });
    const nv = o.veins == null ? 4 : o.veins;
    for (let i = 1; i <= nv; i++) { const u = i / (nv + 1); [1, -1].forEach((sd) => K.l([P0(u, 0), P0(u + 0.12, sd * 0.32 * Math.sin(Math.PI * u))], { w: 0.45, alpha: 0.5 })); }
    return part;
  }

  const counts = {};
  function dataOf(id) {
    if (counts[id]) return counts[id];
    const A = LG.A, m = A.get(id), b = A.byMotif(id);
    return (counts[id] = { n1: b.passages.length + b.works.length, n2: b.annotations.length, n3: b.memories.length, n4: b.chapters.length, n5: b.discoveries.length, since: m ? m.since : 2011, name: m ? m.name : id, gloss: m ? m.gloss : '' });
  }

  /* ---------------------------------------------------------------- the morphology kit */
  const arche = {};

  /* CORPUS ALBUM — a white capsule whose inside is paper. (whiteness, snow, fog, silence) */
  arche.bulb = function (K, d, v, C) {
    const fog = v === 'fog';
    if (v === 'silence') { // a bell jar: nothing is heard in it
      K.p([...ell(0.02, 0.08, 1.0, 0.98, 30, 0, Math.PI), [-0.98, -0.62], [1.02, -0.62]], { smooth: false, erase: false, line: { w: 0.8, alpha: 0.7 } });
      K.l([[-0.7, 0.55], [-0.78, 0.2], [-0.8, -0.2]], { w: 0.5, alpha: 0.5, color: C.cerulean });
      K.e(0.02, -0.64, 1.08, 0.06, { erase: false, fills: [K.F(C.lilac, { a: 0.05, al: 0.5 })], line: { w: 0.9 } });
    }
    // radicles: memory entries
    const nr = cl(d.n3, 3, 9);
    for (let i = 0; i < nr; i++) {
      const x0 = -0.4 + (i / Math.max(1, nr - 1)) * 0.8, len = 0.38 + ((i * 7) % 5) * 0.06, bend = (i % 2 ? 1 : -1) * 0.12;
      const rt = quad([x0, -0.34], [x0 + bend, -0.34 - len * 0.6], [x0 + bend * 0.4, -0.34 - len], 10);
      K.l(rt, { w: 0.8 });
      for (let k = 2; k < 9; k += 2) { const a = along(rt, k / 10); K.l([a.p, [a.p[0] + a.n[0] * 0.04 * (k % 4 ? 1 : -1), a.p[1] + a.n[1] * 0.04 * (k % 4 ? 1 : -1) - 0.02]], { w: 0.35, alpha: 0.6 }); }
    }
    // bracts at the blunt end
    leaf(K, [-0.74, 0.12], 2.55, 0.42, 0.22, { color: C.cerulean, al: 0.55, veins: 3 });
    leaf(K, [-0.74, -0.02], 3.75, 0.38, 0.2, { color: C.cerulean, al: 0.45, veins: 3 });
    // the body: paper left white, shadowed in lilac at its rim
    const body = ell(0.02, 0.08, 0.8, 0.46, 44);
    K.p(body, {
      fills: [K.F(C.lilac, { a: 0.4, al: 0.72, curve: 0.22, g: { cx: -0.08, cy: 0.26, r0: 0.38, r1: 0.9, a0: 0, a1: 1 } }), K.F(C.cerulean, { a: -0.5, al: 0.32, g: { cx: 0.1, cy: 0.38, r0: 0.4, r1: 0.95, a0: 0, a1: 1 } })],
      line: fog ? { w: 1.2, dash: [5, 3] } : { w: 1.35 },
    });
    // growth lines on the skin
    for (let k = 1; k <= 3; k++) K.l(ell(0.02, 0.08, 0.8 - k * 0.012, 0.46 - k * 0.1, 30, Math.PI * 1.08, Math.PI * 1.92), { w: 0.45, alpha: 0.45 });
    // the window: a section through the skin, showing leaves of paper stacked inside
    const W = { cx: 0.34, cy: 0.07, rx: 0.27, ry: 0.3 };
    const outer = ell(W.cx, W.cy, W.rx + 0.045, W.ry + 0.045, 40), inner = ell(W.cx, W.cy, W.rx, W.ry, 40).reverse();
    K.p([...outer, outer[0], inner[inner.length - 1], ...inner], { smooth: false, fills: [K.F(C.graphite, { a: 0.785, al: 0.45, gap: 1.2, wm: 0.4 })], line: { w: 0.8 } });
    K.p(ell(W.cx, W.cy, W.rx, W.ry, 40), { smooth: false, fills: null, line: { w: 0.7 } });
    const ns = cl(d.n2, 5, 14);
    for (let i = 0; i < ns; i++) {
      const y = W.cy - W.ry * 0.86 + (i / (ns - 1)) * W.ry * 1.72, h = Math.sqrt(Math.max(0, 1 - Math.pow((y - W.cy) / W.ry, 2))) * W.rx * 0.96;
      K.l([[W.cx - h, y], [W.cx, y - 0.018], [W.cx + h, y + 0.004]], { w: 0.55, alpha: 0.75 });
      if (i % 3 === 1) K.l([[W.cx + h * 0.98, y], [W.cx + h * 0.98 + 0.012, y - 0.02]], { w: 0.4 });
    }
    if (v === 'snow') {
      [[-0.32, 0.78, 0.09], [0.08, 0.92, 0.07], [0.46, 0.74, 0.06], [0.8, 0.88, 0.045]].forEach((f, j) => {
        for (let a = 0; a < 6; a++) {
          const an = (a / 6) * TAU + j * 0.3, e = [f[0] + Math.cos(an) * f[2], f[1] + Math.sin(an) * f[2]];
          K.l([[f[0], f[1]], e], { w: 0.7, color: C.cerulean, smooth: false });
          const m = lerp2([f[0], f[1]], e, 0.6);
          [0.7, -0.7].forEach((sd) => K.l([m, [m[0] + Math.cos(an + sd) * f[2] * 0.35, m[1] + Math.sin(an + sd) * f[2] * 0.35]], { w: 0.5, color: C.cerulean, smooth: false }));
        }
      });
    }
    if (fog) for (let i = 0; i < 9; i++) { const y = -0.4 + i * 0.13; K.l([[-1.05 + (i % 3) * 0.1, y], [0.4, y + 0.01], [1.05 - (i % 2) * 0.12, y]], { w: 0.5, color: C.cerulean, alpha: 0.6 }); }
    K.lab([-0.2, 0.42], [-0.42, 0.78], 'a'); K.lab([0.42, 0.18], [0.78, 0.6], 'b'); K.lab([-0.98, 0.28], [-1.08, 0.58], 'c'); K.lab([-0.4, -0.66], [-0.82, -0.82], 'd');
  };

  /* CHART-LEAF — a leaf of drawing paper grown on a stalk, ruled and graticuled. (the blank, the unmapped, the lie, palimpsest) */
  arche.sheet = function (K, d, v, C) {
    const Q = [[-0.66, -0.5], [0.74, -0.6], [0.8, 0.84], [-0.58, 0.9]];
    // shadow on the ground
    K.p([[-0.6, -1.02], [0.86, -1.04], [1.04, -0.9], [-0.42, -0.88]], { smooth: false, line: false, erase: false, fills: [K.F(C.lilac, { a: 0.08, al: 0.5, g: { x0: -0.6, y0: -0.95, x1: 1.0, y1: -0.95, a0: 1, a1: 0.2 } })] });
    // stalk, node and stipules; roots are passages
    const stalk = cubic([-0.6, -0.48], [-0.66, -0.72], [-0.5, -0.84], [-0.56, -1.0], 12);
    K.l(stalk, { w: 1.5 });
    leaf(K, [-0.6, -0.7], 2.6, 0.3, 0.13, { color: C.leaf, al: 0.6, veins: 2 });
    leaf(K, [-0.6, -0.76], 0.25, 0.26, 0.12, { color: C.leaf, al: 0.55, veins: 2 });
    const nr = cl(d.n1, 2, 8);
    for (let i = 0; i < nr; i++) { const a = -0.8 + (i / Math.max(1, nr - 1)) * 1.6; K.l(quad([-0.56, -1.0], [-0.56 + a * 0.12, -1.06], [-0.56 + a * 0.24, -1.14 + Math.abs(a) * 0.04], 6), { w: 0.7 }); }
    // the sheet
    const edge = (a, b, sag) => { const m = lerp2(a, b, 0.5); return [a, [m[0] + sag[0], m[1] + sag[1]]]; };
    const sheet = [...edge(Q[0], Q[1], [0, 0.03]), ...edge(Q[1], Q[2], [-0.03, 0]), ...edge(Q[2], Q[3], [0, -0.02]), ...edge(Q[3], Q[0], [0.02, 0])];
    K.p(sheet, { smooth: false, fills: [K.F(C.lilac, { a: 1.2, al: 0.22, g: { x0: -0.6, y0: 0.9, x1: 0.8, y1: -0.6, a0: 0, a1: 1 } })], line: v === 'unmapped' ? { w: 1.2, dash: [5, 3] } : { w: 1.25 } });
    // neatline, double
    const inset = (k) => [onQuad(Q, k, k), onQuad(Q, 1 - k, k), onQuad(Q, 1 - k, 1 - k), onQuad(Q, k, 1 - k)];
    K.p(inset(0.06), { smooth: false, erase: false, line: v === 'unmapped' ? { w: 0.9, dash: [4, 3] } : { w: 1 } });
    K.p(inset(0.075), { smooth: false, erase: false, line: { w: 0.5, alpha: 0.7 } });
    // graticule
    for (let i = 1; i < 5; i++) { const u = 0.075 + (i / 5) * 0.85; K.l([onQuad(Q, u, 0.075), onQuad(Q, u + 0.01, 0.5), onQuad(Q, u, 0.925)], { w: 0.4, alpha: 0.42 }); K.l([onQuad(Q, 0.075, u), onQuad(Q, 0.5, u + 0.01), onQuad(Q, 0.925, u)], { w: 0.4, alpha: 0.42 }); }
    // a coast on the west edge; everything east of it is the blank
    if (v !== 'unmapped') {
      const coast = []; const rr = LG.rng(31);
      for (let i = 0; i <= 16; i++) { const vv = 0.075 + (i / 16) * 0.85; coast.push(onQuad(Q, 0.2 + Math.sin(i * 1.3) * 0.05 + (rr() - 0.5) * 0.04 + (i > 10 ? (i - 10) * 0.012 : 0), vv)); }
      const land = [onQuad(Q, 0.075, 0.075), ...coast, onQuad(Q, 0.075, 0.925)];
      K.p(land, { smooth: false, fills: [K.F(v === 'palimpsest' ? C.pink : C.yolk, { a: 0.9, al: 0.6 }), K.F(C.leaf, { a: -0.4, al: 0.25 })], line: false, erase: false });
      K.l(coast, { w: 1, smooth: true, color: v === 'palimpsest' ? C.rose : undefined });
      for (let i = 1; i < 16; i++) { const a = coast[i]; K.l([a, [a[0] - 0.05, a[1] + 0.006]], { w: 0.4, alpha: 0.6 }); }
      // soundings off the coast, as a chart has them, stopping where the survey stopped
      const sr = LG.rng(7);
      for (let i = 0; i < 9; i++) { const p = onQuad(Q, 0.3 + sr() * 0.16, 0.15 + i * 0.085); K.txt(p, String(3 + Math.round(sr() * 20)), { size: 7.5, italic: true, color: C.graphite }); }
      if (v === 'palimpsest') { const g2 = coast.map((p, i) => [p[0] + 0.16 + Math.sin(i) * 0.03, p[1] - 0.02]); K.l(g2, { w: 0.8, dash: [2, 3], color: C.rose, alpha: 0.7 }); }
    }
    if (v === 'lie') { const c = onQuad(Q, 0.64, 0.56); K.p(ell(c[0], c[1], 0.12, 0.07, 14).map((p, i) => [p[0] + Math.sin(i * 2.1) * 0.012, p[1]]), { fills: [K.F(C.yolk, { a: 0.9, al: 0.7 }), K.F(C.leaf, { a: -0.3, al: 0.4 })], line: { w: 0.9, dash: [3, 2] } }); K.txt([c[0] + 0.02, c[1] - 0.14], 'E.D.', { size: 9, italic: true, color: C.graphite }); }
    // the curl, showing the reverse
    K.p([Q[1], [0.52, -0.56], [0.7, -0.3]], { smooth: false, fills: [K.F(C.yolk, { a: 0.9, al: 0.9, gap: 1.6 }), K.F(C.orange, { a: -0.4, al: 0.25 })], line: { w: 1 } });
    K.lab(onQuad(Q, 0.94, 0.7), [1.02, 0.98], 'a'); K.lab(onQuad(Q, 0.6, 0.4), [0.98, 0.24], 'b'); K.lab([0.66, -0.42], [1.0, -0.36], 'c'); K.lab([-0.62, -0.88], [-0.96, -0.76], 'd');
  };

  /* HALITE CORAL — hopper cubes fruiting on a branched stalk. (salt, preservation) */
  arche.crystal = function (K, d, v, C) {
    const jar = v === 'jar';
    const cube = (x, y, a, k) => {
      const w = 0.87 * a;
      const top = [[x, y + a], [x + w, y + a * 0.5], [x, y], [x - w, y + a * 0.5]];
      const L = [[x - w, y + a * 0.5], [x, y], [x, y - a], [x - w, y - a * 0.5]];
      const R = [[x + w, y + a * 0.5], [x, y], [x, y - a], [x + w, y - a * 0.5]];
      K.p(L, { smooth: false, fills: [K.F(jar ? C.yolk : C.cerulean, { a: 1.45, al: 0.62 })], line: { w: 0.95 } });
      K.p(R, { smooth: false, fills: [K.F(jar ? C.orange : C.lilac, { a: -1.0, al: 0.8 }), K.F(C.lilac, { a: 0.3, al: 0.25 })], line: { w: 0.95 } });
      K.p(top, { smooth: false, fills: k % 3 === 0 ? [K.F(C.yolk, { a: 0.2, al: 0.25 })] : null, line: { w: 0.95 } });
      // hopper steps: each face falls inward in terraces
      if (a > 0.07) [0.62, 0.32].forEach((f) => {
        const c3 = [x, y + a * 0.5];
        K.p(top.map((p) => lerp2(c3, p, f)), { smooth: false, erase: false, line: { w: 0.5, alpha: 0.7 } });
        const cL = [x - w * 0.5, y - a * 0.0]; K.p(L.map((p) => lerp2(cL, p, f)), { smooth: false, erase: false, line: { w: 0.45, alpha: 0.55 } });
        const cR = [x + w * 0.5, y]; K.p(R.map((p) => lerp2(cR, p, f)), { smooth: false, erase: false, line: { w: 0.45, alpha: 0.55 } });
      });
    };
    // salt-pan ground
    K.p([...ell(0, -0.92, 0.9, 0.12, 28, Math.PI, TAU), [0.9, -0.92]], { smooth: false, fills: [K.F(C.lilac, { a: 0.05, al: 0.4 })], stip: { color: C.graphite, density: 0.05, r: 0.6, alpha: 0.6 }, line: { w: 0.9 } });
    // the branched stalk
    const n = cl(d.n1, 4, 11), tips = [];
    for (let i = 0; i < n; i++) { const a = -1.05 + (i / Math.max(1, n - 1)) * 2.1, rr = 0.48 + (i % 3) * 0.16; tips.push([Math.sin(a) * rr * 1.1, 0.02 + Math.cos(a) * rr * 0.95]); }
    tips.forEach((tp, i) => {
      const mid = [tp[0] * 0.35, -0.3 + tp[1] * 0.25];
      K.l(quad([0, -0.88], [mid[0] * 0.4, -0.5], mid, 8).concat(quad(mid, [tp[0] * 0.7, tp[1] * 0.6], tp, 8).slice(1)), { w: 1.4 - (i % 3) * 0.2, color: C.sepia });
    });
    tips.map((tp, i) => [tp[0], tp[1], 0.11 + ((i * 5) % 4) * 0.025, i]).sort((a, b) => b[1] - a[1]).forEach((c) => cube(c[0], c[1], c[2], c[3]));
    cube(-0.42, -0.86, 0.06, 1); cube(0.36, -0.9, 0.05, 2);
    // section of one cube: concentric squares of growth
    if (!jar) {
      const sx = 0.78, sy = -0.62, h = 0.13;
      for (let k = 0; k < 4; k++) { const e = h * (1 - k * 0.24); K.p([[sx - e, sy - e], [sx + e, sy - e], [sx + e, sy + e], [sx - e, sy + e]], { smooth: false, erase: k === 0, fills: k % 2 === 0 ? [K.F(C.cerulean, { a: 0.785, al: 0.4, gap: 1.6 })] : null, line: { w: 0.6 } }); }
      K.lab([sx + h, sy + h], [0.98, -0.28], 'c');
    }
    if (jar) {
      K.p([[-0.74, -0.94], [-0.76, 0.5], ...ell(0, 0.5, 0.76, 0.5, 20, Math.PI, 0).reverse().slice(1, -1), [0.76, 0.5], [0.74, -0.94]], { erase: false, smooth: false, line: { w: 0.9 } });
      K.l([[-0.6, 0.62], [-0.66, 0.2], [-0.66, -0.3]], { w: 0.5, alpha: 0.6, color: C.cerulean });
      K.l([[-0.74, -0.2], [0.74, -0.2]], { w: 0.7, color: C.cerulean, dash: [6, 3] });
    }
    K.lab(tips[0], [-1.0, 0.6], 'a'); K.lab([0, -0.6], [-0.86, -0.5], 'b');
  };

  /* PHAROS — a lighthouse grown as a jointed rush, its lantern a glazed bud. (lighthouses, signal, keepers, light) */
  arche.tower = function (K, d, v, C) {
    const y0 = -0.66, y1 = 0.36, hw = (y) => 0.17 - ((y - y0) / (y1 - y0)) * 0.065;
    // the beams: fine ruled light
    const Lc = [0, 0.52];
    const ray = (a0, a1, n, len, col) => { for (let i = 0; i < n; i++) { const a = a0 + ((a1 - a0) * i) / Math.max(1, n - 1); K.l([[Lc[0] + Math.cos(a) * 0.12, Lc[1] + Math.sin(a) * 0.12], [Lc[0] + Math.cos(a) * len, Lc[1] + Math.sin(a) * len]], { w: 0.55, color: col, alpha: 0.75, smooth: false }); } };
    const beam = (dir, a, b) => K.p([[Lc[0] + dir * 0.12, Lc[1]], [Lc[0] + dir * 1.05, Lc[1] + 0.16], [Lc[0] + dir * 1.05, Lc[1] - 0.12]], { smooth: false, line: false, erase: false, fills: [K.F(C.yolk, { a: dir * 0.06, al: 0.85, gap: 1.7, g: { x0: dir * 0.1, y0: Lc[1], x1: dir * 1.05, y1: Lc[1], a0: 1, a1: 0.05 } })] });
    if (v === 'light') { ray(0, TAU - 0.01, cl(d.n1, 12, 28), 0.98, C.orange); }
    else if (v === 'signal') { [[-0.2, -0.1], [-0.02, 0.06], [0.12, 0.2]].forEach((r2) => { ray(r2[0], r2[1], 4, 1.04, C.orange); ray(Math.PI - r2[1], Math.PI - r2[0], 4, 1.04, C.orange); }); }
    else { beam(1); beam(-1); ray(-0.11, 0.14, 7, 1.0, C.orange); ray(Math.PI - 0.14, Math.PI + 0.11, 7, 1.0, C.orange); }
    // water and the rock it grips
    for (let j = 0; j < 3; j++) { const pts = []; for (let i = 0; i <= 16; i++) pts.push([-1.0 + i * 0.125 + j * 0.05, -0.86 - j * 0.07 + (i % 2 ? 0.02 : -0.015)]); K.l(pts, { w: 0.7, color: C.cerulean, alpha: 0.85 - j * 0.2 }); }
    const rock = [[-0.42, -0.86], [-0.36, -0.7], [-0.2, -0.64], [0.04, -0.68], [0.22, -0.62], [0.38, -0.74], [0.44, -0.88]];
    K.p(rock, { smooth: false, fills: [K.F(C.lilac, { a: -0.7, al: 0.6 }), K.F(C.sepia, { a: 0.5, al: 0.25 })], stip: { color: C.graphite, density: 0.04, r: 0.6 }, line: { w: 1 } });
    // rhizome gripping the rock
    [[-0.14, -1], [0.14, 1], [-0.1, -0.5], [0.1, 0.6]].forEach((rt) => K.l(cubic([rt[0], y0], [rt[0] + rt[1] * 0.12, y0 - 0.02], [rt[0] + rt[1] * 0.28, -0.7], [rt[0] + rt[1] * 0.38, -0.86], 10), { w: 1 }));
    // the jointed stalk: banded internodes, toothed sheaths at each node
    const nb = cl(d.n4 + 3, 4, 8);
    for (let i = 0; i < nb; i++) {
      const a = y0 + ((y1 - y0) * i) / nb, b = y0 + ((y1 - y0) * (i + 1)) / nb;
      const red = i % 2 === 0;
      K.p([[-hw(a), a], [hw(a), a], [hw(b), b], [-hw(b), b]], { smooth: false, fills: red ? [K.F(C.tomato, { a: 0.0, al: 0.85, curve: 0.1, g: { x0: -0.17, y0: 0, x1: 0.17, y1: 0, a0: 1, a1: 0.4 } }), K.F(C.lilac, { a: 1.2, al: 0.22 })] : [K.F(C.lilac, { a: 0.0, al: 0.4, curve: 0.1, g: { x0: -0.15, y0: 0, x1: 0.15, y1: 0, a0: 0.1, a1: 1 } })], line: { w: 1 } });
      if (i > 0) { const tth = []; const w0 = hw(a) * 1.12; for (let k = 0; k <= 8; k++) { tth.push([-w0 + (k / 8) * 2 * w0, a + (k % 2 ? 0.05 : 0)]); } K.p([[-w0, a - 0.02], ...tth, [w0, a - 0.02]], { smooth: false, fills: [K.F(C.sepia, { a: 1.4, al: 0.45 })], line: { w: 0.7 } }); }
    }
    // a section through two internodes: the stair inside
    const sa = y0 + ((y1 - y0) * 1) / nb + 0.02, sb = y0 + ((y1 - y0) * 3) / nb - 0.02;
    const win = [[-hw(sa) * 0.82, sa], [-0.01, sa], [-0.01, sb], [-hw(sb) * 0.82, sb]];
    K.p(win, { smooth: false, fills: null, line: { w: 0.7 } });
    const st = []; for (let i = 0; i <= 18; i++) { const yy = sa + 0.015 + ((sb - sa - 0.03) * i) / 18, ww = hw(yy) * 0.74; st.push([i % 2 ? -0.03 : -ww, yy]); }
    K.l(st, { w: 0.5, smooth: false });
    K.cut([[-hw(sa), sa], [-hw(sa) * 0.82, sa], [-hw(sb) * 0.82, sb], [-hw(sb), sb]]);
    if (v === 'keeper') { const yy = (sa + sb) / 2 + 0.2; K.p([[0.03, yy], [0.08, yy], [0.08, yy + 0.07], [0.03, yy + 0.07]], { smooth: false, fills: [K.F(C.yolk, { a: 0.3, al: 1, gap: 1.2 })], line: { w: 0.7 } }); K.p([[-0.03, y0], [0.03, y0], [0.03, y0 + 0.1], [-0.03, y0 + 0.1]], { smooth: false, fills: [K.F(C.blue, { a: 0.1, al: 0.8 })], line: { w: 0.7 } }); }
    // gallery and railing
    K.e(0, y1 + 0.01, 0.17, 0.035, { n: 20, fills: [K.F(C.graphite, { a: 0.1, al: 0.3 })], line: { w: 0.9 } });
    for (let k = -3; k <= 3; k++) K.l([[k * 0.045, y1 + 0.02], [k * 0.045, y1 + 0.08]], { w: 0.5, smooth: false });
    K.l([[-0.15, y1 + 0.08], [0.15, y1 + 0.08]], { w: 0.6, smooth: false });
    // lantern: glazed, with diagonal astragals
    const lx = 0.095, la = y1 + 0.04, lb = y1 + 0.24;
    K.p([[-lx, la], [lx, la], [lx, lb], [-lx, lb]], { smooth: false, fills: [K.F(C.yolk, { a: 0.0, al: 0.75, curve: 0.08 })], line: { w: 1 } });
    for (let k = -1; k <= 1; k++) K.l([[k * lx * 0.5, la], [k * lx * 0.5, lb]], { w: 0.5, smooth: false });
    K.l([[-lx, la], [lx, lb]], { w: 0.35, smooth: false, alpha: 0.6 }); K.l([[lx, la], [-lx, lb]], { w: 0.35, smooth: false, alpha: 0.6 });
    K.p([...ell(0, lb, 0.11, 0.09, 14, 0, Math.PI)], { smooth: false, fills: [K.F(C.viridian, { a: 0.0, al: 0.55, curve: 0.12 })], line: { w: 1 } });
    K.e(0, lb + 0.12, 0.018, 0.018, { n: 8, fills: [K.F(C.graphite, { al: 0.8 })], line: { w: 0.6 } });
    K.l([[0, lb + 0.14], [0, lb + 0.22]], { w: 0.6 }); K.l([[0, lb + 0.2], [0.07, lb + 0.19]], { w: 0.6 });
    K.lab([lx, (la + lb) / 2], [0.5, 0.92], 'a'); K.lab([hw(0) * 1.1, 0.0], [0.56, -0.12], 'b'); K.lab([-hw(sa) * 0.6, (sa + sb) / 2], [-0.62, -0.24], 'c'); K.lab([0.3, -0.72], [0.74, -0.56], 'd');
  };

  /* LEAD-LINE LILY — a sounding line grown from a floating leaf; its lead is the fruit. (sounding, datum, subsidence, drowning) */
  arche.plumb = function (K, d, v, C) {
    const surf = 0.5, sag = v === 'subsidence' ? 0.2 : 0;
    const bedY = (x) => -0.52 - sag * Math.exp(-x * x * 4) + Math.sin(x * 7) * 0.02;
    const bed = []; for (let i = 0; i <= 20; i++) { const x = -1.0 + i * 0.1; bed.push([x, bedY(x)]); }
    const wave = []; for (let i = 0; i <= 20; i++) wave.push([-1.0 + i * 0.1, surf + (i % 2 ? 0.018 : -0.012)]);
    // water column
    K.p([...wave, ...bed.slice().reverse()], { smooth: false, line: false, erase: false, fills: [K.F(C.cerulean, { a: 0.0, al: 0.55, gap: 2.2, g: { x0: 0, y0: surf, x1: 0, y1: -0.6, a0: 0.25, a1: 1 } })] });
    // strata of the bed
    const layer = (top, depth, fills, stip) => { const lo = top.map((p, i) => [p[0], p[1] - depth + Math.sin(i * 1.7) * 0.012]); K.p([...top, ...lo.slice().reverse()], { smooth: false, erase: false, line: false, fills, stip }); K.l(lo, { w: 0.5, alpha: 0.6 }); return lo; };
    let lo = layer(bed, 0.14, [K.F(C.yolk, { a: 0.2, al: 0.45 }), K.F(C.sepia, { a: -0.5, al: 0.25 })], { color: C.graphite, density: 0.06, r: 0.55 });
    lo = layer(lo, 0.16, [K.F(C.lilac, { a: -0.8, al: 0.6 })], { color: C.graphite, density: 0.03, r: 0.7 });
    layer(lo, 0.2, [K.F(C.sepia, { a: 0.7, al: 0.5 }), K.F(C.lilac, { a: -0.3, al: 0.3 })]);
    K.l(bed, { w: 1.1 }); K.l(wave, { w: 1, color: C.cerulean });
    if (v === 'subsidence') { const old = bed.map((p) => [p[0], -0.52 + Math.sin(p[0] * 7) * 0.02]); K.l(old, { w: 0.8, dash: [4, 3] }); K.txt([0.62, -0.44], '1967', { size: 8, italic: true, color: C.graphite }); K.txt([0.12, -0.8], '2026', { size: 8, italic: true, color: C.graphite }); }
    if (v === 'datum') { K.l([[-1.0, 0.18], [1.0, 0.18]], { w: 0.8, dash: [8, 3, 2, 3], smooth: false }); const bx = -0.82; K.l([[bx - 0.08, 0.18], [bx + 0.08, 0.18]], { w: 1.4, smooth: false }); K.l([[bx, 0.18], [bx, 0.04]], { w: 1.4, smooth: false }); K.l([[bx - 0.06, 0.06], [bx, 0.18], [bx + 0.06, 0.06]], { w: 1.2, smooth: false }); K.txt([bx + 0.16, 0.24], 'O.D.', { size: 8.5, italic: true, color: C.graphite }); }
    // the float: a leaf on the surface, from which the line hangs
    const fl = ell(0, surf + 0.01, 0.34, 0.075, 28);
    K.p([[0, surf + 0.01], ...fl.slice(2, 27)], { fills: [K.F(C.leaf, { a: 0.3, al: 0.75, curve: 0.1 }), K.F(C.viridian, { a: -0.6, al: 0.3 })], line: { w: 1 } });
    for (let k = 0; k < 9; k++) { const a = 0.4 + (k / 8) * (TAU - 0.8); K.l([[0, surf + 0.01], [Math.cos(a) * 0.3, surf + 0.01 + Math.sin(a) * 0.066]], { w: 0.4, alpha: 0.55, smooth: false }); }
    leaf(K, [0.02, surf + 0.03], 1.2, 0.24, 0.09, { color: C.leaf, al: 0.6, veins: 2 });
    // the line, and its marks: passages
    const drop = v === 'drowning' ? -0.06 : bedY(0) + 0.16;
    K.l([[0, surf], [0.01, (surf + drop) / 2], [0, drop + 0.1]], { w: 0.9 });
    const MARKS = [['leather', 2], ['leather', 3], ['calico', 5], ['bunting', 7], ['leather-holed', 10], ['serge', 13], ['calico', 15], ['bunting', 17], ['knots', 20]];
    const nm = cl(d.n1, 3, 9);
    for (let i = 0; i < nm; i++) {
      const y = surf - 0.06 - ((i + 0.5) / nm) * (surf - drop - 0.2), k = MARKS[i][0];
      if (k === 'leather' || k === 'leather-holed') { const strips = k === 'leather' ? MARKS[i][1] : 3; for (let j = 0; j < strips; j++) K.p([[0, y + j * 0.012], [0.09 - j * 0.01, y - 0.02 + j * 0.012], [0.085 - j * 0.01, y - 0.035 + j * 0.012], [0, y - 0.015 + j * 0.012]], { smooth: false, fills: [K.F(C.sepia, { a: 0.4, al: 0.85, gap: 1.3 })], line: { w: 0.55 } }); if (k === 'leather-holed') K.dot(0.05, y - 0.005, 0.008, C.ink, 0.9); }
      else if (k === 'calico') K.p([[0, y], [0.07, y + 0.012], [0.07, y - 0.04], [0, y - 0.03]], { smooth: false, fills: null, line: { w: 0.6 } });
      else if (k === 'bunting') K.p([[0, y], [-0.1, y - 0.02], [0, y - 0.045]], { smooth: false, fills: [K.F(C.tomato, { a: 0.3, al: 0.9, gap: 1.3 })], line: { w: 0.6 } });
      else if (k === 'serge') K.p([[0, y], [-0.075, y + 0.01], [-0.075, y - 0.035], [0, y - 0.03]], { smooth: false, fills: [K.F(C.blue, { a: 0.3, al: 0.85, gap: 1.3 })], line: { w: 0.6 } });
      else { K.e(0, y, 0.012, 0.016, { n: 8, line: { w: 0.7 }, fills: null }); K.e(0, y - 0.04, 0.012, 0.016, { n: 8, line: { w: 0.7 }, fills: null }); }
      if (i % 2 === 0) K.txt([0.16, y - 0.025], String(MARKS[i][1]), { size: 7.5, italic: true, color: C.graphite });
    }
    // the lead: a bell of metal, cut open to show its arming
    const ly = drop;
    const bell = [[-0.035, ly + 0.12], [0.035, ly + 0.12], [0.07, ly - 0.1], [-0.07, ly - 0.1]];
    K.p(bell, { smooth: false, fills: [K.F(C.graphite, { a: 1.5, al: 0.7, curve: 0.08, g: { x0: -0.07, y0: 0, x1: 0.07, y1: 0, a0: 1, a1: 0.35 } }), K.F(C.cerulean, { a: 0.2, al: 0.2 })], line: { w: 1 } });
    K.e(0, ly + 0.13, 0.016, 0.016, { n: 8, line: { w: 0.7 }, fills: null });
    K.cut([[0, ly - 0.1], [0.07, ly - 0.1], [0.06, ly - 0.06], [0, ly - 0.06]]);
    K.p([[-0.06, ly - 0.1], [0, ly - 0.1], [0, ly - 0.06], [-0.055, ly - 0.06]], { smooth: false, fills: [K.F(C.yolk, { a: 0.2, al: 0.9, gap: 1.3 })], stip: { color: C.ink, density: 0.4, r: 0.5 }, line: { w: 0.7 } });
    if (v === 'drowning') for (let i = 0; i < 7; i++) K.e(0.05 + Math.sin(i * 2) * 0.04, ly + 0.2 + i * 0.07, 0.012 + i * 0.002, 0.012 + i * 0.002, { n: 8, fills: null, line: { w: 0.6, color: C.cerulean } });
    K.lab([0.3, surf + 0.02], [0.62, 0.86], 'a'); K.lab([0.06, surf - 0.2], [0.56, 0.36], 'b'); K.lab([0.07, ly], [0.5, ly + 0.08], 'c'); K.lab([-0.04, ly - 0.08], [-0.48, ly - 0.06], 'd');
  };

  /* MNEMONIC SHELL — a chambered spiral; every chamber a room with a door. (the art of memory, circle) */
  arche.shell = function (K, d, v, C) {
    const a0 = 0.068, b = 0.2, T = 13.6, R = (th) => a0 * Math.exp(b * th);
    const pt = (th, k) => [Math.cos(th) * R(th) * (k || 1) - 0.1, Math.sin(th) * R(th) * (k || 1) * 0.94 - 0.04];
    const inner = (th) => (th - TAU > 0 ? pt(th - TAU, 1) : [-0.1, -0.04]);
    const N = cl(d.n1 + d.n3, 7, 16), start = T - TAU * 1.6;
    const cols = [C.pink, C.yolk, C.cerulean, null, C.lilac, C.leaf, null];
    // outer whorl: the shell wall in section
    const outerW = [], innerW = [];
    for (let i = 0; i <= 40; i++) { const th = start + ((T - start) * i) / 40; outerW.push(pt(th, 1.07)); innerW.push(pt(th, 1)); }
    K.p([...outerW, ...innerW.slice().reverse()], { smooth: false, fills: [K.F(C.sepia, { a: 0.785, al: 0.5, gap: 1.3, wm: 0.5 })], line: { w: 1 } });
    for (let i = 0; i < N; i++) {
      const t0 = start + ((T - start) * i) / N, t1 = start + ((T - start) * (i + 1)) / N, tm = (t0 + t1) / 2;
      const pts = [pt(t0), pt((t0 + tm) / 2), pt(tm), pt((tm + t1) / 2), pt(t1), lerp2(pt(t1), inner(t1), 0.94), inner(t1), inner(tm), inner(t0), lerp2(pt(t0), inner(t0), 0.94)];
      const col = cols[i % cols.length];
      K.p(pts, { smooth: false, erase: false, fills: col ? [K.F(col, { a: tm + 1.2, al: 0.5, curve: 0.12 })] : null, line: false });
      // septum: a curved wall
      K.l([pt(t1), lerp2(lerp2(pt(t1), inner(t1), 0.5), pt(t1 - 0.12), 0.25), inner(t1)], { w: 0.95 });
      // the room's door, and its number
      const m = pt(tm), q = inner(tm), c = lerp2(m, q, 0.52), sz = 0.026 + i * 0.0055;
      K.p([[c[0] - sz * 0.5, c[1] - sz], [c[0] - sz * 0.5, c[1] + sz * 0.3], [c[0], c[1] + sz], [c[0] + sz * 0.5, c[1] + sz * 0.3], [c[0] + sz * 0.5, c[1] - sz]], { smooth: false, erase: false, fills: [K.F(C.ink, { a: 1.4, al: 0.75, gap: 1.1, wm: 0.5 })], line: { w: 0.6 } });
    }
    // siphuncle: the thread that runs through every room
    const sip = []; for (let i = 0; i <= 50; i++) { const th = start + ((T - start) * i) / 50; sip.push(lerp2(pt(th), inner(th), 0.82)); }
    K.l(sip, { w: 0.6, dash: [1.5, 2.5], color: C.tomato });
    const sp = []; for (let th = 0.4; th <= start; th += 0.3) sp.push(pt(th));
    K.l(sp, { w: 0.9 });
    // growth lines across the outer wall
    for (let i = 0; i < 26; i++) { const th = start + ((T - start) * i) / 26; K.l([pt(th, 1.0), pt(th + 0.02, 1.07)], { w: 0.4, alpha: 0.6, smooth: false }); }
    if (v === 'circle') K.l(ell(-0.1, -0.04, 0.98, 0.98, 60, 0, TAU * 0.98), { w: 0.6, dash: [2, 4] });
    K.lab(pt(T - 0.5, 1.07), [0.86, 0.72], 'a'); K.lab(lerp2(pt(T - 2), inner(T - 2), 0.52), [-0.92, 0.66], 'b'); K.lab(sip[30], [-0.9, -0.74], 'c');
  };

  /* CAPSULE OF FORGETTING — a poppy whose seeds are letters, and fall. (forgetting, ruin and dust, namelessness) */
  arche.poppy = function (K, d, v, C) {
    const cx = 0.02, cy = 0.34;
    // the stem
    const stem = cubic([-0.18, -1.0], [-0.2, -0.5], [0.04, -0.2], [cx, cy - 0.28], 16);
    K.l(stem, { w: 1.6 });
    // leaves: her annotations; lower ones fading
    const nl = cl(d.n2, 3, 6);
    for (let i = 0; i < nl; i++) {
      const a = along(stem, 0.12 + (i / nl) * 0.55), sd = i % 2 ? 1 : -1, fade = 1 - i / Math.max(1, nl - 1);
      leaf(K, a.p, sd > 0 ? 0.35 : Math.PI - 0.35, 0.42 - i * 0.03, 0.2, { lobes: 3, color: C.leaf, al: 0.25 + (1 - fade) * 0.55, fills: fade > 0.75 ? null : undefined, line: fade > 0.75 ? { w: 0.8, dash: [2.5, 2.5] } : { w: 0.9 }, veins: 3 });
    }
    // capsule: grey-green urn, ribbed
    const urn = [[cx - 0.06, cy - 0.28], [cx - 0.2, cy - 0.16], [cx - 0.25, cy + 0.04], [cx - 0.2, cy + 0.2], [cx - 0.12, cy + 0.26], [cx + 0.12, cy + 0.26], [cx + 0.2, cy + 0.2], [cx + 0.25, cy + 0.04], [cx + 0.2, cy - 0.16], [cx + 0.06, cy - 0.28]];
    K.p(urn, { fills: [K.F(C.leaf, { a: 0.0, al: 0.5, curve: 0.14 }), K.F(C.lilac, { a: 1.2, al: 0.4, g: { x0: cx - 0.25, y0: 0, x1: cx + 0.25, y1: 0, a0: 0.2, a1: 1 } })], line: { w: 1.2 } });
    for (let k = -3; k <= 3; k++) { const x = cx + k * 0.06; K.l([[cx + k * 0.016, cy - 0.27], [x * 1.05 - cx * 0.05, cy], [cx + k * 0.035, cy + 0.25]], { w: 0.45, alpha: 0.6 }); }
    // stigmatic disc with rays
    if (v !== 'ruin') {
      K.e(cx, cy + 0.29, 0.16, 0.045, { n: 22, wob: 0.06, fills: [K.F(C.lilac, { a: 0.1, al: 0.6 })], line: { w: 1 } });
      for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU; K.l([[cx, cy + 0.29], [cx + Math.cos(a) * 0.15, cy + 0.29 + Math.sin(a) * 0.04]], { w: 0.5, smooth: false }); }
    } else {
      K.l([[cx - 0.13, cy + 0.26], [cx - 0.08, cy + 0.32], [cx - 0.03, cy + 0.25], [cx + 0.03, cy + 0.33], [cx + 0.08, cy + 0.24], [cx + 0.13, cy + 0.3]], { w: 0.9, smooth: false });
    }
    // pores, and the seeds coming out of them: letters, which become specks as they fall
    for (let k = -2; k <= 2; k++) K.dot(cx + k * 0.05, cy + 0.22, 0.012, C.ink, 0.9);
    const n = cl(d.n3 * 2, 10, 30), H = LG.Asemic, rng = LG.rng(LG.hash(d.name));
    const words = (d.gloss || 'what the record leaves out').split(/\s+/);
    for (let i = 0; i < n; i++) {
      const tt = i / n, x = cx + 0.22 + tt * 0.5 + (rng() - 0.5) * 0.14, y = cy + 0.22 - tt * 1.25 + (rng() - 0.5) * 0.06;
      if (tt < 0.55 && v !== 'nameless') {
        const w = words[i % words.length].replace(/[^\p{L}]/gu, '').slice(0, 1 + Math.floor((1 - tt) * 4)) || 'e';
        const g = H.word('archive', w, Math.max(7, K.s * 0.085 * (1 - tt * 0.6)), { variant: i });
        K.glyph(g.d, x, y, (rng() - 0.5) * 1.6, C.graphite, { alpha: 0.85 - tt * 0.6, hair: g.hair * 0.6 });
      } else K.dot(x, y, 0.006 + rng() * 0.008 * (1 - tt), C.graphite, 0.75 - tt * 0.4);
    }
    // a section of the capsule: chambers and placentae
    const sx = -0.7, sy = -0.62, sr = 0.18;
    K.e(sx, sy, sr, sr, { n: 22, fills: [K.F(C.leaf, { a: 0.4, al: 0.3 })], line: { w: 0.9 } });
    for (let k = 0; k < 9; k++) { const a = (k / 9) * TAU; K.l([[sx + Math.cos(a) * sr * 0.18, sy + Math.sin(a) * sr * 0.18], [sx + Math.cos(a) * sr * 0.95, sy + Math.sin(a) * sr * 0.95]], { w: 0.5, smooth: false }); K.dot(sx + Math.cos(a + 0.35) * sr * 0.6, sy + Math.sin(a + 0.35) * sr * 0.6, 0.009, C.ink, 0.8); }
    K.lab([cx + 0.24, cy + 0.06], [0.7, 0.62], 'a'); K.lab([cx + 0.14, cy + 0.3], [-0.5, 0.8], 'b'); K.lab([cx + 0.55, cy - 0.45], [0.86, -0.3], 'c'); K.lab([sx - sr, sy], [-0.98, -0.3], 'd');
  };

  /* WRITTEN FEATHER — a quill whose barbs are lines of writing. (Theuth's gift, gloss, footnote, names, words not said at sea) */
  arche.quill = function (K, d, v, C) {
    const H = LG.Asemic;
    const ground = -0.78;
    const rach = cubic([0.22, -0.62], [0.24, -0.1], [0.02, 0.5], [-0.32, 0.98], 30);
    const vaneL = [], vaneR = [];
    for (let i = 0; i <= 20; i++) {
      const tt = 0.24 + (i / 20) * 0.76, a = along(rach, tt), w = Math.sin(Math.PI * Math.pow((i / 20), 0.7)) * 0.26;
      vaneL.push([a.p[0] + a.n[0] * w * 1.1 - a.t[0] * 0.05, a.p[1] + a.n[1] * w * 1.1 - a.t[1] * 0.05]);
      vaneR.push([a.p[0] - a.n[0] * w * 0.8 - a.t[0] * 0.04, a.p[1] - a.n[1] * w * 0.8 - a.t[1] * 0.04]);
    }
    const r0 = along(rach, 0.24).p, r1 = along(rach, 1).p;
    K.p([r0, ...vaneL, r1], { fills: [K.F(v === 'gloss' ? C.cerulean : C.pink, { a: 2.2, al: 0.42, g: { x0: 0.2, y0: -0.2, x1: -0.3, y1: 0.9, a0: 1, a1: 0.35 } })], line: { w: 0.9 } });
    K.p([r0, ...vaneR, r1], { fills: [K.F(C.lilac, { a: 0.8, al: 0.45 }), K.F(C.cerulean, { a: -0.4, al: 0.15 })], line: { w: 0.9 } });
    // the barbs: each a written word, set along the barb
    const words = ((d.gloss || '') + ' ' + d.name).split(/\s+/).filter(Boolean);
    const nb = cl(d.n1 + 6, 8, 16), size = Math.max(6.5, K.s * 0.075);
    for (let i = 0; i < nb; i++) {
      const tt = 0.28 + (i / nb) * 0.66;
      [1, -1].forEach((sd, k) => {
        const a = along(rach, tt), ang = Math.atan2(a.t[1], a.t[0]) + sd * 0.95;
        const x = a.p[0] + Math.cos(ang) * 0.02, y = a.p[1] + Math.sin(ang) * 0.02;
        const w = words[(i * 2 + k) % words.length];
        if (v === 'sea') { K.l([[x, y], [x + Math.cos(ang) * 0.18, y + Math.sin(ang) * 0.18]], { w: 0.5, dash: [1, 2.5], smooth: false }); return; }
        const wd = v === 'names' ? w.charAt(0).toUpperCase() + w.slice(1) : w;
        const g = H.word('archive', wd, size, { variant: i + k });
        const maxW = 0.22 * K.s * Math.sin(Math.PI * Math.pow((i + 1) / (nb + 1), 0.7)) * (sd > 0 ? 1.1 : 0.85);
        const sc = Math.min(1, maxW / Math.max(1, g.w));
        K.glyph(g.d, x, y, ang, C.graphite, { s: sc, alpha: 0.8, hair: g.hair * 0.5 });
      });
    }
    K.l(rach, { w: 1.4 });
    // calamus, hollow, cut to a nib
    const cal = [[0.22, -0.62], [0.215, -0.7], [0.2, ground + 0.02]];
    K.l(cal.map((p) => [p[0] - 0.018, p[1]]), { w: 0.9 }); K.l(cal.map((p) => [p[0] + 0.018, p[1]]), { w: 0.9 });
    K.p([[0.182, ground + 0.02], [0.218, ground + 0.02], [0.2, ground - 0.1]], { smooth: false, fills: [K.F(C.graphite, { a: 1.5, al: 0.5 })], line: { w: 0.8 } });
    K.l([[0.2, ground + 0.0], [0.2, ground - 0.08]], { w: 0.4, smooth: false });
    // her ink, leaving it
    K.p([[0.2, ground - 0.13], [0.215, ground - 0.17], [0.2, ground - 0.2], [0.185, ground - 0.17]], { fills: [K.F(C.blue, { a: 0.2, al: 1, gap: 1 })], line: false });
    K.l([[-1.0, ground - 0.24], [1.0, ground - 0.24]], { w: 0.8, smooth: false });
    if (v === 'footnote') { // the text's cellar: a smaller feather, inverted, under the line
      const fr = cubic([-0.4, ground - 0.3], [-0.38, ground - 0.42], [-0.5, ground - 0.5], [-0.66, ground - 0.56], 12);
      K.l(fr, { w: 1 });
      for (let i = 1; i < 8; i++) { const a = along(fr, i / 8); K.l([a.p, [a.p[0] + 0.05, a.p[1] - 0.07]], { w: 0.5 }); K.l([a.p, [a.p[0] - 0.06, a.p[1] - 0.02]], { w: 0.5 }); }
      K.txt([-0.86, ground - 0.42], '*', { size: 13, color: C.graphite });
    }
    if (v === 'gloss') { const g0 = along(rach, 0.7).p; K.l(cubic(g0, [g0[0] + 0.2, g0[1] + 0.05], [g0[0] + 0.4, g0[1] - 0.1], [g0[0] + 0.56, g0[1] - 0.04], 10), { w: 0.8, color: C.cerulean }); }
    K.lab(along(rach, 0.6).p, [0.66, 0.5], 'a'); K.lab(vaneL[14], [-0.86, 0.56], 'b'); K.lab([0.22, -0.66], [0.62, -0.5], 'c'); K.lab([0.2, ground - 0.17], [0.6, ground - 0.1], 'd');
  };

  /* INSULAR MEDUSA — an island in section, whose underside hangs sounding lines. (islands, tide, shore, wreck, doubt) */
  arche.island = function (K, d, v, C) {
    const wl = 0.0, doubt = v === 'doubt';
    // the bell beneath, and its arms: chapters
    const bell = ell(0, wl, 0.74, 0.42, 30, Math.PI, TAU);
    K.p([[-0.74, wl], ...bell, [0.74, wl]], { erase: false, fills: [K.F(C.cerulean, { a: 0.0, al: 0.4, curve: -0.12 }), K.F(C.lilac, { a: 1.3, al: 0.3 })], line: { w: 0.9, dash: doubt ? [3, 3] : null } });
    for (let k = 1; k < 8; k++) { const a = Math.PI + (k / 8) * Math.PI; K.l([[0, wl - 0.02], [Math.cos(a) * 0.7, wl + Math.sin(a) * 0.4]], { w: 0.4, alpha: 0.5, smooth: false }); }
    const na = cl(d.n4 + 2, 3, 7), rng = LG.rng(11);
    for (let i = 0; i < na; i++) {
      const x = -0.5 + (i / Math.max(1, na - 1)) * 1.0, top = wl - Math.sqrt(Math.max(0, 1 - (x * x) / (0.74 * 0.74))) * 0.42;
      const len = 0.28 + rng() * 0.32;
      K.l(cubic([x, top], [x + 0.05, top - len * 0.4], [x - 0.05, top - len * 0.7], [x + 0.02, top - len], 10), { w: 0.7, dash: [3, 2.5] });
      K.txt([x + 0.04, top - len - 0.06], String(9 + Math.round(rng() * 30)), { size: 7.5, italic: true, color: C.graphite });
    }
    // water
    for (let j = 0; j < 3; j++) { const pts = []; for (let i = 0; i <= 18; i++) pts.push([-1.05 + i * 0.12 + (j % 2) * 0.05, wl - j * 0.035 + (i % 2 ? 0.016 : -0.012)]); K.l(pts, { w: j === 0 ? 1 : 0.6, color: C.cerulean, alpha: 0.9 - j * 0.25 }); }
    // the island above: contoured, with its houses (chapters too)
    const mound = [[-0.7, wl], [-0.56, 0.12], [-0.3, 0.3], [0.02, 0.38], [0.34, 0.28], [0.58, 0.12], [0.74, wl]];
    K.p(mound, { fills: doubt ? null : [K.F(C.leaf, { a: -0.9, al: 0.7, g: { x0: -0.7, y0: 0.4, x1: 0.7, y1: 0, a0: 0.5, a1: 1 } }), K.F(C.yolk, { a: 0.4, al: 0.3 })], upto: v === 'shore' ? { x: K.t([0.0, 0])[0] } : null, line: doubt ? { dash: [4, 3], w: 1.1 } : { w: 1.2 } });
    [0.7, 0.45].forEach((f) => K.l(mound.slice(1, -1).map((p) => [p[0] * f + 0.02, wl + (p[1] - wl) * f + 0.06 * (1 - f) + 0.04]), { w: 0.45, alpha: 0.6 }));
    for (let i = 0; i < 14; i++) { const p = along(mound, 0.08 + i * 0.06).p; K.l([p, [p[0] * 0.93, p[1] - 0.05]], { w: 0.35, alpha: 0.5, smooth: false }); }
    const nh = cl(d.n4, 1, 4);
    for (let i = 0; i < nh; i++) {
      const x = -0.22 + i * 0.15, y = along(mound, 0.36 + i * 0.09).p[1] - 0.03;
      K.p([[x - 0.035, y], [x - 0.035, y + 0.06], [x, y + 0.1], [x + 0.035, y + 0.06], [x + 0.035, y]], { smooth: false, fills: doubt ? null : [K.F([C.tomato, C.yolk, C.pink, C.blue][i], { a: 0.4, al: 0.85, gap: 1.4 })], line: doubt ? { dash: [2, 2], w: 0.7 } : { w: 0.8 } });
      K.l([[x, y], [x, y + 0.028]], { w: 0.6, smooth: false });
    }
    if (doubt) { K.txt([0.42, 0.5], 'E.D.', { size: 10, italic: true, color: C.tomato }); K.txt([0.42, 0.38], '(P.D.)', { size: 8, italic: true, color: C.graphite }); }
    if (v === 'wreck') { const wx = 0.9; K.l([[wx - 0.14, wl + 0.02], [wx + 0.14, wl + 0.02]], { w: 1.2, smooth: false }); [-0.07, 0, 0.07].forEach((o) => K.l([[wx + o, wl - 0.04], [wx + o, wl + 0.09]], { w: 1, smooth: false })); }
    if (v === 'tide') { [[0.2, 'M.H.W.S.'], [-0.14, 'M.L.W.S.']].forEach((t) => { K.l([[-1.0, t[0]], [1.0, t[0]]], { w: 0.6, dash: [6, 3], color: C.cerulean, smooth: false }); K.txt([0.62, t[0] + 0.04], t[1], { size: 7, italic: true, color: C.graphite }); }); }
    K.lab([-0.4, 0.22], [-0.74, 0.62], 'a'); K.lab([0.3, -0.3], [0.86, -0.46], 'b'); K.lab([-0.5, -0.34], [-0.94, -0.6], 'c');
  };

  /* LEVEL ON JOINTED LEGS — a surveyor's level that walks, with its field books. (fathers, surveying) */
  arche.tripod = function (K, d, v, C) {
    const head = [0, 0.26];
    // legs: three, each in three articles, like an insect's; wood-coloured
    [[-0.66, -1.0, -1], [0.1, -1.04, 0], [0.7, -0.98, 1]].forEach((f, i) => {
      const k1 = [head[0] + f[2] * 0.22 + (f[2] === 0 ? 0.04 : 0), 0.0], k2 = [f[0] * 0.8 + f[2] * 0.06, -0.5], foot = [f[0], f[1]];
      [[head, k1], [k1, k2], [k2, foot]].forEach((sg, j) => {
        const a = sg[0], b = sg[1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L, w = 0.03 - j * 0.007;
        K.p([[a[0] + nx * w, a[1] + ny * w], [b[0] + nx * w * 0.8, b[1] + ny * w * 0.8], [b[0] - nx * w * 0.8, b[1] - ny * w * 0.8], [a[0] - nx * w, a[1] - ny * w]], { smooth: false, fills: [K.F(C.sepia, { a: Math.atan2(dy, dx) + 0.1, al: 0.6 }), K.F(C.orange, { a: 0.5, al: 0.18 })], line: { w: 0.9 } });
      });
      [k1, k2].forEach((k) => K.e(k[0], k[1], 0.026, 0.026, { n: 10, fills: [K.F(C.graphite, { al: 0.5 })], line: { w: 0.7 } }));
      K.l([[foot[0] - 0.05, foot[1] - 0.02], foot, [foot[0] + 0.04, foot[1] - 0.04]], { w: 0.8, smooth: false });
    });
    // field books stacked at the foot: memory entries
    const nb = cl(d.n3, 3, 9), cols = [C.tomato, C.leaf, C.yolk, C.blue, C.pink, C.cerulean];
    for (let i = 0; i < nb; i++) { const y = -1.04 + i * 0.05, x0 = -1.0 + (i % 2) * 0.02 + (i % 3) * 0.01; K.p([[x0, y], [x0 + 0.34, y], [x0 + 0.34, y + 0.045], [x0, y + 0.045]], { smooth: false, fills: [K.F(cols[i % cols.length], { a: 0.05, al: 0.8, gap: 1.5 })], line: { w: 0.7 } }); K.l([[x0 + 0.24, y + 0.012], [x0 + 0.31, y + 0.012]], { w: 0.4, smooth: false }); }
    // the tripod head and levelling screws
    K.p([[-0.2, 0.22], [0.2, 0.22], [0.16, 0.28], [-0.16, 0.28]], { smooth: false, fills: [K.F(C.graphite, { a: 0.0, al: 0.4 })], line: { w: 1 } });
    [-0.12, 0, 0.12].forEach((x) => { K.p([[x - 0.022, 0.28], [x + 0.022, 0.28], [x + 0.022, 0.33], [x - 0.022, 0.33]], { smooth: false, fills: [K.F(C.graphite, { a: 1.57, al: 0.6, gap: 1.1 })], line: { w: 0.6 } }); });
    K.p([[-0.24, 0.33], [0.24, 0.33], [0.24, 0.37], [-0.24, 0.37]], { smooth: false, fills: [K.F(C.yolk, { a: 0.1, al: 0.5 })], line: { w: 0.8 } });
    // telescope: a cylinder, hatched round
    const ty = 0.47, tr = 0.07;
    K.p([[-0.5, ty - tr * 0.8], [0.44, ty - tr], [0.44, ty + tr], [-0.5, ty + tr * 0.8]], { smooth: false, fills: [K.F(C.blue, { a: 1.5708, al: 0.75, curve: 0.25, g: { x0: 0, y0: ty + tr, x1: 0, y1: ty - tr, a0: 0.3, a1: 1 } }), K.F(C.lilac, { a: 0.2, al: 0.25 })], line: { w: 1.1 } });
    K.p([[0.44, ty - tr * 1.2], [0.66, ty - tr * 1.25], [0.66, ty + tr * 1.25], [0.44, ty + tr * 1.2]], { smooth: false, fills: [K.F(C.blue, { a: 1.5708, al: 0.5, curve: 0.25 })], line: { w: 1 } });
    K.e(0.66, ty, 0.02, tr * 1.25, { n: 14, fills: [K.F(C.cerulean, { a: 0.4, al: 0.6 })], line: { w: 0.8 } });
    K.p([[-0.62, ty - tr * 0.6], [-0.5, ty - tr * 0.7], [-0.5, ty + tr * 0.7], [-0.62, ty + tr * 0.6]], { smooth: false, fills: [K.F(C.graphite, { a: 1.5708, al: 0.7, gap: 1.2 })], line: { w: 0.9 } });
    for (let k = 0; k < 5; k++) K.l([[-0.6 + k * 0.022, ty - tr * 0.6], [-0.6 + k * 0.022, ty + tr * 0.6]], { w: 0.4, smooth: false });
    K.p([[-0.04, ty - tr], [0.04, ty - tr], [0.03, 0.37], [-0.03, 0.37]], { smooth: false, fills: [K.F(C.graphite, { a: 0.1, al: 0.5 })], line: { w: 0.8 } });
    // the bubble
    K.p([[-0.16, ty + tr], [0.16, ty + tr], [0.16, ty + tr + 0.05], [-0.16, ty + tr + 0.05]], { smooth: false, fills: [K.F(C.yolk, { a: 0.0, al: 0.85, gap: 1.3 })], line: { w: 0.8 } });
    K.e(0.01, ty + tr + 0.025, 0.04, 0.014, { n: 12, fills: null, line: { w: 0.7 } });
    [-0.05, 0.07].forEach((x) => K.l([[x, ty + tr], [x, ty + tr + 0.05]], { w: 0.4, smooth: false }));
    if (v === 'survey') { // the staff, with its E-pattern
      const sx = 0.86, b0 = -0.98, b1 = 0.86;
      K.p([[sx, b0], [sx + 0.1, b0], [sx + 0.1, b1], [sx, b1]], { smooth: false, fills: null, line: { w: 0.9 } });
      for (let k = 0; k < 9; k++) { const y = b0 + 0.04 + k * 0.2, col = k % 2 ? C.tomato : C.ink; [0, 0.04, 0.08].forEach((o) => K.p([[sx + 0.012, y + o], [sx + 0.05, y + o], [sx + 0.05, y + o + 0.02], [sx + 0.012, y + o + 0.02]], { smooth: false, erase: false, fills: [K.F(col, { a: 0, al: 0.9, gap: 1 })], line: false })); K.p([[sx + 0.012, y], [sx + 0.024, y], [sx + 0.024, y + 0.1], [sx + 0.012, y + 0.1]], { smooth: false, erase: false, fills: [K.F(col, { a: 1.57, al: 0.9, gap: 1 })], line: false }); }
      K.l([[0.66, ty], [sx, ty]], { w: 0.5, dash: [3, 3], smooth: false });
    }
    K.lab([0.3, ty + tr], [0.46, 0.86], 'a'); K.lab([0.0, ty + tr + 0.05], [-0.36, 0.86], 'b'); K.lab([0.3, -0.24], [0.62, -0.08], 'c'); K.lab([-0.7, -0.86], [-0.96, -0.62], 'd');
  };

  /* SHELF-LIST — a catalogue drawer whose cards open like petals and lose their writing from the back. (mothers, archive) */
  arche.shelf = function (K, d, v, C) {
    const arch = v === 'archive';
    const n = cl(d.n1 + d.n3, 7, 14);
    // cards, back to front, fanning up out of the drawer
    for (let i = n - 1; i >= 0; i--) {
      const tt = i / (n - 1), ang = (tt - 0.5) * 1.1, cx = (tt - 0.5) * 0.5, by = -0.1;
      const w = 0.36, h = 0.62 + (1 - Math.abs(tt - 0.5)) * 0.2;
      const rot = (p) => [cx + p[0] * Math.cos(ang) - p[1] * Math.sin(ang), by + p[0] * Math.sin(ang) + p[1] * Math.cos(ang)];
      const card = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]].map(rot);
      const gone = arch ? 0 : tt;
      K.p(card, { smooth: false, fills: gone < 0.35 ? [K.F(C.yolk, { a: ang + 0.4, al: 0.22 })] : null, line: gone > 0.72 ? { w: 0.7, dash: [2.5, 3], alpha: 0.6 } : { w: 0.85 } });
      // ruled lines and her mother's writing on them
      const lines = gone > 0.72 ? 0 : 6;
      for (let k = 0; k < lines; k++) {
        const y = h - 0.1 - k * 0.075, ink = gone < 0.5 || k < 2;
        K.l([rot([-w / 2 + 0.03, y]), rot([w / 2 - 0.03, y])], { w: 0.35, alpha: 0.5, smooth: false, color: C.tomato });
        if (ink) K.l([rot([-w / 2 + 0.04, y + 0.016]), rot([-w / 2 + 0.04 + (0.12 + ((i * 3 + k * 5) % 7) * 0.025) * (1 - gone * 0.6), y + 0.016])], { w: 0.9, smooth: false, color: C.blue, alpha: 0.85 - gone * 0.5 });
      }
      const hole = rot([0, 0.06]); K.e(hole[0], hole[1], 0.016, 0.016, { n: 8, fills: null, line: { w: 0.5 }, erase: false });
    }
    if (arch) { const g = [[0.2, -0.1], [0.42, 0.5], [0.52, 0.48], [0.5, 0.58], [0.34, 0.62]]; K.p(g, { smooth: false, fills: [K.F(C.tomato, { a: 0.2, al: 0.9 })], line: { w: 0.8 } }); }
    // the drawer, in oblique view
    const D = [[-0.62, -0.62], [0.62, -0.62], [0.62, -0.1], [-0.62, -0.1]];
    K.p([[-0.62, -0.1], [-0.42, 0.06], [0.82, 0.06], [0.62, -0.1]], { smooth: false, erase: false, fills: [K.F(C.lilac, { a: 0.2, al: 0.4 })], line: { w: 0.8 } });
    K.p([[0.62, -0.62], [0.82, -0.46], [0.82, 0.06], [0.62, -0.1]], { smooth: false, fills: [K.F(C.sepia, { a: 1.2, al: 0.7 }), K.F(C.lilac, { a: -0.3, al: 0.3 })], line: { w: 1 } });
    K.p(D, { smooth: false, fills: [K.F(C.sepia, { a: 0.1, al: 0.55, curve: 0.02 }), K.F(C.orange, { a: 1.2, al: 0.15 })], line: { w: 1.2 } });
    for (let k = 1; k < 5; k++) K.l([[-0.6, -0.62 + k * 0.1], [0.6, -0.62 + k * 0.105]], { w: 0.35, alpha: 0.4 });
    // label holder and pull
    K.p([[-0.16, -0.24], [0.16, -0.24], [0.16, -0.32], [-0.16, -0.32]], { smooth: false, fills: [K.F(C.yolk, { a: 0.0, al: 0.7 })], line: { w: 0.9 } });
    K.l([[-0.12, -0.28], [0.08, -0.28]], { w: 0.7, color: C.blue, smooth: false });
    K.e(0, -0.46, 0.06, 0.05, { n: 14, fills: null, line: { w: 1 } });
    K.lab([-0.2, 0.5], [-0.86, 0.68], 'a'); K.lab([0.3, 0.42], [0.86, 0.7], 'b'); K.lab([0.1, -0.28], [0.9, -0.78], 'c');
  };

  /* SELVA — a path that enters a wood, knots, and points back at itself. (losing the way) */
  arche.wood = function (K, d, v, C) {
    [[-0.62, 0.3, 0.34], [0.02, 0.52, 0.42], [0.62, 0.24, 0.36]].forEach((tr, i) => {
      K.p([[tr[0] - 0.05, -0.98], [tr[0] + 0.05, -0.98], [tr[0] + 0.035, tr[1] - 0.2], [tr[0] - 0.035, tr[1] - 0.2]], { smooth: false, fills: [K.F(C.sepia, { a: 1.57, al: 0.7, curve: 0.15 })], line: { w: 1 } });
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + i, rr2 = tr[2] * 0.55; K.e(tr[0] + Math.cos(a) * rr2, tr[1] + Math.sin(a) * rr2 * 0.8, tr[2] * 0.5, tr[2] * 0.42, { wob: 0.1, n: 14, fills: [K.F(C.leaf, { a: -0.8 + k * 0.3, al: 0.6, curve: 0.15 }), K.F(C.blue, { a: 0.6, al: 0.2 })], line: { w: 0.8 } }); }
    });
    K.l([[-1.05, -0.9], [-0.7, -0.84], [-0.3, -0.7], [0.1, -0.5], [0.3, -0.72], [0.0, -0.9], [-0.26, -0.7], [0.0, -0.44], [0.4, -0.5], [0.86, -0.78], [0.5, -1.0], [0.2, -0.86]], { w: 1.2, color: C.blue, dash: [5, 3] });
    K.l([[0.3, -0.8], [0.2, -0.86], [0.3, -0.95]], { w: 1.2, color: C.blue, smooth: false });
    K.lab([0.02, 0.6], [0.6, 0.94], 'a'); K.lab([0.0, -0.9], [-0.6, -1.04], 'b');
  };

  const MAP = {
    'm-whiteness': ['bulb'], 'm-snow': ['bulb', 'snow'], 'm-fog': ['bulb', 'fog'], 'm-silence': ['bulb', 'silence'],
    'm-blank': ['sheet'], 'm-unmapped': ['sheet', 'unmapped'], 'm-map-lie': ['sheet', 'lie'], 'm-palimpsest': ['sheet', 'palimpsest'],
    'm-salt': ['crystal'], 'm-preservation': ['crystal', 'jar'],
    'm-lighthouse': ['tower'], 'm-signal': ['tower', 'signal'], 'm-keeper': ['tower', 'keeper'], 'm-light': ['tower', 'light'],
    'm-sounding': ['plumb'], 'm-datum': ['plumb', 'datum'], 'm-subsidence': ['plumb', 'subsidence'], 'm-drowning': ['plumb', 'drowning'],
    'm-memory-art': ['shell'], 'm-circle': ['shell', 'circle'],
    'm-forgetting': ['poppy'], 'm-ruin': ['poppy', 'ruin'], 'm-namelessness': ['poppy', 'nameless'],
    'm-theuth': ['quill'], 'm-gloss': ['quill', 'gloss'], 'm-footnote': ['quill', 'footnote'], 'm-names': ['quill', 'names'], 'm-sea-names': ['quill', 'sea'],
    'm-islands': ['island'], 'm-tide': ['island', 'tide'], 'm-threshold': ['island', 'shore'], 'm-wreck': ['island', 'wreck'], 'm-doubt': ['island', 'doubt'],
    'm-fathers': ['tripod'], 'm-surveying': ['tripod', 'survey'], 'm-mothers': ['shelf'], 'm-archive': ['shelf', 'archive'], 'm-dark-wood': ['wood'],
  };

  /* the common names of the archetypes, and the names of their lettered parts */
  const NAMES = {
    bulb: ['Corpus albescens', ['the body, left white', 'a section, showing the leaves within', 'bract', 'radicle']],
    sheet: ['Folium chartaceum', ['neatline', 'the blank, graticuled', 'reverse, yolk', 'root']],
    crystal: ['Halitis corallina', ['hopper cube', 'stalk', 'section of a cube, showing growth']],
    tower: ['Pharos articulata', ['lantern, glazed', 'node and sheath', 'section, showing the stair', 'holdfast']],
    plumb: ['Bolis nymphaeoides', ['float', 'marks of the line', 'the lead', 'arming, tallow']],
    shell: ['Nautilus mnemonicus', ['wall in section', 'a room, with its door', 'siphuncle']],
    poppy: ['Papaver oblivionis', ['capsule', 'stigmatic disc', 'seeds, falling', 'section']],
    quill: ['Penna scriptoria', ['barb, written', 'vane', 'calamus', 'her ink']],
    island: ['Insula medusoides', ['the island', 'bell', 'arm, sounded']],
    tripod: ['Libella ambulans', ['telescope', 'bubble', 'leg, jointed', 'field books']],
    shelf: ['Catalogus deciduus', ['card, written', 'card, fading', 'label-holder']],
    wood: ['Selva oscura', ['canopy', 'the path, returning']],
  };

  /* parts for a motif specimen centred at (cx, cy), nominal half-height s */
  function motifKit(id, cx, cy, s, opts) {
    opts = opts || {};
    const m = MAP[id] || ['shell'], d = dataOf(id), C = P.pig();
    const K = Kit(cx, cy, s, LG.hash(id));
    arche[m[0]](K, d, m[1], C);
    K.parts.forEach((p) => {
      if (p.line !== false && p.pts) { p.line = Object.assign({}, p.line || {}); p.line.w = (p.line.w || 1.15) * K.lw; if (p.line.dash) p.line.dash = p.line.dash.map((v) => v * K.lw); p.line.passes = p.line.passes || 3; }
    });
    if (opts.outline) K.parts.forEach((p) => { p.fills = null; p.stip = null; });
    if (opts.frac != null && opts.frac < 1) { const y = cy + s * 1.15 - opts.frac * s * 2.3; K.parts.forEach((p) => { if (p.fills) p.upto = { y }; }); }
    return K;
  }
  function motifParts(id, cx, cy, s, opts) { return motifKit(id, cx, cy, s, opts).parts; }

  /* labels and small lettering, in the apparatus face */
  function letter(sh, K, opts) {
    opts = opts || {};
    const C = P.pig();
    sh.layer((c) => {
      c.textBaseline = 'middle';
      if (opts.labels !== false) K.labels.forEach((l) => {
        c.strokeStyle = C.graphite; c.lineWidth = 0.6; c.globalAlpha = 0.85;
        const dx = l.to[0] - l.at[0], dy = l.to[1] - l.at[1], L = Math.hypot(dx, dy) || 1;
        c.beginPath(); c.moveTo(l.at[0], l.at[1]); c.lineTo(l.to[0] - (dx / L) * 7, l.to[1] - (dy / L) * 7); c.stroke();
        c.fillStyle = C.graphite; c.beginPath(); c.arc(l.at[0], l.at[1], 1.3, 0, 6.3); c.fill();
        c.globalAlpha = 1; c.fillStyle = C.ink; c.font = 'italic 400 ' + (opts.labelSize || 13) + 'px "Bodoni Moda"'; c.textAlign = 'center';
        c.fillText(l.letter, l.to[0], l.to[1]);
      });
      K.texts.forEach((t) => { c.globalAlpha = 0.9; c.fillStyle = t.color || C.graphite; c.font = (t.italic ? 'italic ' : '') + '400 ' + (t.size || 9) * Math.max(0.85, K.sz * 0.9) + 'px "Bodoni Moda"'; c.textAlign = 'left'; c.fillText(t.text, t.at[0], t.at[1]); });
    }, { tooth: 0.08, mode: 'source-over' });
  }

  /* draw one motif specimen onto its own canvas; returns the canvas */
  function motifCanvas(id, size, opts) {
    opts = opts || {};
    const c = document.createElement('canvas');
    const sh = P.sheet(c, size, size * 1.12, opts);
    const K = motifKit(id, size / 2, size * 0.56, size * 0.4, opts);
    sh.render(K.parts, { seed: LG.hash(id) });
    letter(sh, K, { labels: opts.labels != null ? opts.labels : size >= 190, labelSize: size > 300 ? 14 : 12 });
    c.className = 'specimen';
    return c;
  }

  /* what each part of a specimen counts */
  const LEG = {
    bulb: [['leaves within', 'n2', 'of her annotations', 14], ['radicles', 'n3', 'memory entries', 9]],
    sheet: [['roots', 'n1', 'passages', 8]],
    crystal: [['cubes', 'n1', 'passages', 11]],
    tower: [['internodes', 'n4', 'of her chapters, and three for the building', 8]],
    plumb: [['marks on the line', 'n1', 'passages', 9]],
    shell: [['rooms', 'n13', 'passages and memory entries', 16]],
    poppy: [['leaves', 'n2', 'of her annotations', 6], ['seeds', 'n3', 'memory entries, twice', 30]],
    quill: [['pairs of barbs', 'n1', 'passages, and six', 16]],
    island: [['houses', 'n4', 'of her chapters', 4]],
    tripod: [['field books', 'n3', 'memory entries', 9]],
    shelf: [['cards', 'n13', 'passages and memory entries', 14]],
    wood: [],
  };
  const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  function legend(id) {
    const m = MAP[id] || ['shell'], d = dataOf(id);
    return (LEG[m[0]] || []).map((l) => { const n = l[1] === 'n13' ? d.n1 + d.n3 : d[l[1]]; return l[0] + ': ' + (n <= 12 ? NUM[n] : n) + ' ' + l[2] + (n > l[3] ? ' (' + NUM[Math.min(12, l[3])] + ' drawn)' : ''); });
  }
  function partsKey(id) { const m = MAP[id] || ['shell']; const nm = NAMES[m[0]]; return nm ? nm[1].map((p, i) => String.fromCharCode(97 + i) + ', ' + p).join('; ') : ''; }
  function binomial(id) { const m = MAP[id] || ['shell']; const nm = NAMES[m[0]]; if (!nm) return ''; return nm[0] + (m[1] ? ' var. ' + m[1] : ''); }

  /* a captioned figure: specimen, name, her gloss in her hand, and what its parts count */
  function figure(id, size, opts) {
    opts = opts || {};
    const A = LG.A, m = A.get(id);
    const f = LG.el('figure', { class: 'fig', 'data-motif': id });
    f.append(motifCanvas(id, size, opts));
    const cap = LG.el('figcaption');
    const top = LG.el('div', { class: 'caps' });
    top.append('Fig. ', LG.Asemic.numeral(A.motifs.indexOf(m) + 1, 11), ' · in her notes since ' + m.since);
    cap.append(top, LG.el('div', { class: 'fname', text: m.name }), LG.el('div', { class: 'binom', text: binomial(id) }), LG.el('div', { class: 'hand', text: m.gloss }));
    const lg = legend(id);
    cap.append(LG.el('div', { class: 'cap', text: partsKey(id) + '. ' + (lg.length ? lg.join(' · ') + '.' : '') }));
    f.append(cap);
    if (opts.link !== false) { f.style.cursor = 'pointer'; f.addEventListener('click', () => LG.go('graph/' + id)); }
    return f;
  }

  LG.Spec = { Kit, motifParts, motifKit, motifCanvas, letter, dataOf, MAP, NAMES, arche, legend, partsKey, binomial, figure, leaf, ell, quad, cubic, along, lerp2 };
})();
