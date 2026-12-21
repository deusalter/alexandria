/* Legenda — bodies.js : Corpus libri. A body for every book, grown from its catalogue record.
 *
 * Each of the seven genera of her library has one body plan, and every countable part of a body
 * is a count of something true about that book:
 *   length of the body   pages (on a log scale)
 *   rings                times she has read it through
 *   scales, ribs, spots  her notes in her copy (one per ten, to a limit)
 *   blue pins            her notes carried into this archive (her ink, on the specimen)
 *   appendages a, b, c…  its figures (motifs), each lettered and named in the key
 *   specks of age        one per quarter-century since it was written
 *   the eye              open while she is reading it, shut when finished, crossed if abandoned
 *   colour               laid from the head as far as she has read: colouring-in means read
 * The plate is deadpan. Nothing is drawn because it is pretty.
 */
(function () {
  'use strict';
  const LG = window.LG, P = LG.Pencil, S = LG.Spec;
  const cl = LG.clamp, TAU = Math.PI * 2;
  const GEN = { novel: 'piscis', verse: 'vermis', essay: 'concha', phil: 'nux', nat: 'scarab', chart: 'raia', mem: 'nautilus' };
  const LATIN = {
    piscis: ['Piscis fabularis', 'a fish folded from a chart'],
    vermis: ['Vermis versificus', 'a worm of stanzas'],
    concha: ['Concha epistolaris', 'a shell that opens like a letter'],
    nux: ['Nux dubitans', 'a nut cut lengthways'],
    scarab: ['Scarabaeus annotatus', 'a beetle that walks on its figures'],
    raia: ['Raia cartographica', 'a ray made of a folded sheet'],
    nautilus: ['Nautilus memoriae', 'a shell of rooms'],
  };
  const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const say = (n) => (n <= 12 ? NUM[n] : String(n));

  function dataOf(w) {
    const lp = cl((Math.log(w.pages || 200) - Math.log(48)) / (Math.log(1400) - Math.log(48)), 0, 1);
    return {
      w, lp, pages: w.pages || 0, read: w.timesRead || 0, notes: w.annotationCount || 0, carried: w.annotationsInCorpus || 0,
      figs: (w.motifs || []).slice(0, 7), age: Math.max(1, Math.round((2026 - (w.year > 0 ? w.year : 2026 + w.year)) / 25)),
      progress: w.status === 'reference' ? 0.15 : w.progress || 0, status: w.status,
    };
  }

  /* ---------------------------------------------------------------- shared organs */
  function eye(K, x, y, r, status, C) {
    K.e(x, y, r, r, { fills: null, line: { w: 0.9 }, erase: true });
    if (status === 'finished') K.l([[x - r * 0.9, y], [x + r * 0.9, y - r * 0.08]], { w: 0.9 });
    else if (status === 'abandoned') { K.l([[x - r * 0.7, y - r * 0.7], [x + r * 0.7, y + r * 0.7]], { w: 0.7 }); K.l([[x - r * 0.7, y + r * 0.7], [x + r * 0.7, y - r * 0.7]], { w: 0.7 }); }
    else if (status === 'reference') K.p([[x - r * 0.5, y - r * 0.5], [x + r * 0.5, y - r * 0.5], [x + r * 0.5, y + r * 0.5], [x - r * 0.5, y + r * 0.5]], { smooth: false, fills: [K.F(C.ink, { a: 0.8, al: 0.9, gap: 1 })], line: { w: 0.6 } });
    else K.e(x + r * 0.15, y, r * 0.48, r * 0.48, { fills: [K.F(C.ink, { a: 0.8, al: 1, gap: 0.9 })], line: { w: 0.6 } });
  }
  /* her ink: a pin and a tiny flag of blue, where she has carried a note into the archive */
  function pins(K, pts, n, C) { // a stitch of blue ink, as a conservator marks a sheet
    const m = Math.min(n, 12);
    for (let i = 0; i < m; i++) {
      const a = pts[Math.floor(((i + 0.5) / m) * pts.length) % pts.length], q = 0.022;
      K.l([[a[0] - q, a[1] - q - 0.035], [a[0] + q, a[1] + q - 0.035]], { w: 0.9, color: C.blue, smooth: false });
      K.l([[a[0] - q, a[1] + q - 0.035], [a[0] + q, a[1] - q - 0.035]], { w: 0.9, color: C.blue, smooth: false });
    }
  }
  /* a fin folded from paper: a triangle with its pleats ruled in */
  function pfin(K, b1, b2, tip, color, n) {
    K.p([b1, tip, b2], { smooth: false, fills: [K.F(color, { a: Math.atan2(tip[1] - b1[1], tip[0] - b1[0]) + 1.4, al: 0.55 })], line: { w: 0.8 } });
    for (let k = 1; k < (n || 4); k++) { const t = k / (n || 4); K.l([[b1[0] + (b2[0] - b1[0]) * t, b1[1] + (b2[1] - b1[1]) * t], tip], { w: 0.45, alpha: 0.6, dash: k % 2 ? [3, 2] : null, smooth: false }); }
    return [(b1[0] + b2[0] + tip[0] * 2) / 4, (b1[1] + b2[1] + tip[1] * 2) / 4];
  }
  function specks(K, box, n, C) {
    const r = K.r;
    for (let i = 0; i < Math.min(n, 30); i++) K.dot(box[0] + r() * (box[2] - box[0]), box[1] + r() * (box[3] - box[1]), 0.008 + r() * 0.006, C.graphite, 0.75);
  }
  function fin(K, base, ang, len, wid, color, C) {
    const dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy, ny = dx;
    const p = (u, v) => [base[0] + dx * u * len + nx * v * wid, base[1] + dy * u * len + ny * v * wid];
    const pts = [p(0, -0.5), p(0.55, -0.42), p(1, -0.06), p(0.92, 0.18), p(0.4, 0.5), p(0, 0.5)];
    K.p(pts, { fills: [K.F(color, { a: ang + 1.2, al: 0.62 })], line: { w: 0.8 } });
    for (let k = 1; k <= 4; k++) K.l([p(0.05, -0.42 + k * 0.18), p(0.86, -0.1 + k * 0.05)], { w: 0.4, alpha: 0.55 });
    return p(0.7, 0.05);
  }

  /* ---------------------------------------------------------------- the seven plans (head on the left) */
  const plan = {};

  plan.piscis = function (K, d, C, col) { // a fish folded from a chart, as the old charts were folded into pockets
    const L = 0.8 + d.lp * 0.42, x0 = -L, x1 = L * 0.86;
    const top = (u) => 0.44 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.05)), 0.62) * (1 - 0.25 * u) + 0.02;
    const bot = (u) => -0.32 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.04)), 0.85);
    const N = 30, up = [], lo = [];
    for (let i = 0; i <= N; i++) { const u = i / N, x = x0 + (x1 - x0) * u; up.push([x, top(u)]); lo.push([x, bot(u)]); }
    const fins = d.figs.map((m, i) => {
      const u = 0.24 + (i / Math.max(1, d.figs.length)) * 0.6, onTop = i % 2 === 0, xa = x0 + (x1 - x0) * u, xb = xa + 0.16;
      const ya = onTop ? top(u) - 0.03 : bot(u) + 0.03, yb = onTop ? top(u + 0.07) - 0.03 : bot(u + 0.07) + 0.03;
      return pfin(K, [xa, ya], [xb, yb], [xa + 0.26 + (i % 3) * 0.04, ya + (onTop ? 1 : -1) * (0.22 + (i % 2) * 0.06)], i % 2 ? C.cerulean : C.lilac, 4);
    });
    // the tail: a fan of pleats
    const tl = [[x1 - 0.02, 0.06], [x1 + 0.4, 0.44], [x1 + 0.34, 0.15], [x1 + 0.46, 0], [x1 + 0.34, -0.15], [x1 + 0.42, -0.38], [x1 - 0.02, -0.05]];
    K.p(tl, { smooth: false, fills: [K.F(col, { a: 0.4, al: 0.5 })], line: { w: 1 } });
    [tl[1], tl[2], tl[3], tl[4], tl[5]].forEach((p, k) => K.l([[x1, 0], p], { w: 0.45, alpha: 0.6, dash: k % 2 ? [3, 2] : null, smooth: false }));
    // the hull is a chart folded in panels: mountain and valley, one fold for each hundred pages
    const nf = cl(Math.round(d.pages / 110), 3, 11), fx = [x0];
    for (let i = 1; i <= nf; i++) fx.push(x0 + (x1 - x0) * (i / (nf + 1)));
    fx.push(x1);
    const at = (arr, x) => { let best = arr[0]; for (const p of arr) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p; return best[1]; };
    for (let i = 0; i < fx.length - 1; i++) {
      const xa = fx[i], xb = fx[i + 1], U = up.filter((p) => p[0] >= xa - 1e-6 && p[0] <= xb + 1e-6), D = lo.filter((p) => p[0] >= xa - 1e-6 && p[0] <= xb + 1e-6).reverse();
      const pts = [[xa, at(up, xa)], ...U, [xb, at(up, xb)], [xb, at(lo, xb)], ...D, [xa, at(lo, xa)]];
      K.p(pts, { smooth: false, fills: [K.F(col, { a: i % 2 ? -1.05 : 0.7, al: i % 2 ? 0.72 : 0.5 }), K.F(C.lilac, { a: 0.2, al: i % 2 ? 0.45 : 0.15, g: { x0: 0, y0: -0.3, x1: 0, y1: 0.2, a0: 1, a1: 0 } })], line: { w: 0.55, dash: i % 2 ? [4, 3] : null } });
    }
    K.p([...up, ...lo.slice().reverse()], { fills: null, erase: false, line: { w: 1.35 } });
    // a window cut in the flank: inside, the leaves it is made of, one for every chapter-length of it
    const wx = x0 + (x1 - x0) * 0.56, wy = 0.03, wr = 0.17, wh = 0.15;
    const ow = S.ell(wx, wy, wr + 0.03, wh + 0.03, 36), iw = S.ell(wx, wy, wr, wh, 36).reverse();
    K.p([...ow, ow[0], iw[iw.length - 1], ...iw], { smooth: false, fills: [K.F(C.graphite, { a: 0.785, al: 0.45, gap: 1.2, wm: 0.4 })], line: { w: 0.7 } });
    K.p(S.ell(wx, wy, wr, wh, 36), { smooth: false, fills: [K.F(C.yolk, { a: 0.1, al: 0.25 })], line: { w: 0.6 } });
    const nl = cl(Math.round(d.pages / 60), 5, 16);
    for (let i = 0; i < nl; i++) { const y = wy - wh * 0.85 + (i / (nl - 1)) * wh * 1.7, h = Math.sqrt(Math.max(0, 1 - Math.pow((y - wy) / wh, 2))) * wr * 0.95; K.l([[wx - h, y], [wx, y - 0.01], [wx + h, y + 0.003]], { w: 0.45, alpha: 0.8 }); }
    // graticule printed on the skin
    [0.16, 0, -0.14].forEach((y) => { const pts = up.filter((p, i) => i > 3 && i < N - 2).map((p) => [p[0], y + Math.sin(p[0] * 3) * 0.015]); K.l(pts, { w: 0.4, alpha: 0.45 }); });
    // gill rings: times read
    const gx = x0 + 0.34;
    for (let k = 0; k < Math.min(d.read, 6); k++) K.l(S.ell(gx - k * 0.045, 0.02, 0.06 + k * 0.035, 0.2 + k * 0.025, 12, -1.1, 1.1), { w: 0.6, alpha: 0.8 });
    // scales along the back: notes in her copy
    const ns = cl(Math.round(d.notes / 10), 0, 26);
    for (let i = 0; i < ns; i++) { const u = 0.3 + (i / Math.max(1, ns)) * 0.62, x = x0 + (x1 - x0) * u, y = top(u) - 0.09 - (i % 2) * 0.06; K.l(S.ell(x, y, 0.035, 0.03, 6, Math.PI, TAU), { w: 0.5, alpha: 0.7 }); }
    eye(K, x0 + 0.16, 0.1, 0.055, d.status, C);
    K.l([[x0 + 0.02, -0.05], [x0 + 0.14, -0.1], [x0 + 0.26, -0.08]], { w: 0.7 });
    pins(K, up.slice(6, N - 4), d.carried, C);
    specks(K, [x0 + 0.3, -0.18, x1 - 0.1, 0.18], d.age, C);
    K.lab([wx - 0.08, wy - 0.06], [wx - 0.62, -0.6], 'a');
    K.lab([gx, 0.18], [x0 - 0.12, 0.46], 'b');
    fins.forEach((p, i) => K.lab(p, [p[0] + 0.08, p[1] + (i % 2 ? -0.22 : 0.2)], String.fromCharCode(99 + i)));
    return { box: [x0 - 0.2, -0.8, x1 + 0.5, 0.85], keyParts: ['the hull, ' + d.pages + ' pages long, folded ' + say(nf) + ' times; in the window its leaves, one for sixty pages', 'the gill rings: read ' + say(d.read) + ' time' + (d.read === 1 ? '' : 's') + ' through'], figFrom: 2, extra: 'scales on the back: her ' + d.notes + ' notes, one for ten' };
  };

  plan.vermis = function (K, d, C, col) { // a worm of stanzas
    const n = cl(Math.round(d.pages / 16), 8, 26), L = 0.8 + d.lp * 0.5;
    const path = []; for (let i = 0; i <= n; i++) { const u = i / n; path.push([-L + 2 * L * u, Math.sin(u * TAU * 1.1 + 0.4) * 0.22]); }
    const segs = [];
    for (let i = n; i >= 0; i--) { const u = i / n, r = 0.2 * (1 - 0.55 * u) + 0.03, p = path[i]; segs.push([p, r, i]); }
    segs.forEach(([p, r, i]) => {
      [1, -1].forEach((sd) => K.l([[p[0], p[1] - sd * r * 0.9], [p[0] - 0.03, p[1] - sd * (r + 0.09)]], { w: 0.55 }));
      const ringed = i > 0 && i % Math.max(2, Math.floor(n / Math.max(1, d.read))) === 0 && d.read > 0;
      K.e(p[0], p[1], r * 0.62, r, { fills: [K.F(ringed ? C.ink : col, { a: 0.95, al: ringed ? 0.5 : 0.62 }), K.F(C.lilac, { a: -0.4, al: 0.4, g: { cx: p[0], cy: p[1] + r * 0.5, r0: 0, r1: r * 1.4, a0: 0, a1: 1 } })], line: { w: 1 } });
    });
    const h = path[0];
    const gills = d.figs.map((m, i) => { const a = Math.PI * 0.5 + ((i - (d.figs.length - 1) / 2) * 0.34) + Math.PI * 0.35; return fin(K, [h[0] - 0.08, h[1] + 0.06], a, 0.3, 0.1, i % 2 ? C.cerulean : C.leaf, C); });
    eye(K, h[0] - 0.02, h[1] + 0.05, 0.045, d.status, C);
    pins(K, path.slice(2).map((p) => [p[0], p[1] + 0.16]), d.carried, C);
    specks(K, [-L, -0.2, L, 0.2], d.age, C);
    K.lab(path[Math.floor(n * 0.5)], [path[Math.floor(n * 0.5)][0], 0.72], 'a');
    gills.forEach((p, i) => K.lab(p, [p[0] - 0.12 - i * 0.04, p[1] + 0.16], String.fromCharCode(98 + i)));
    return { box: [-L - 0.4, -0.7, L + 0.2, 0.9], keyParts: ['the segments: ' + say(n) + ', one for every sixteen pages; dark bands: read ' + say(d.read) + ' time' + (d.read === 1 ? '' : 's') + ' through'], figFrom: 1 };
  };

  plan.concha = function (K, d, C, col) { // a bivalve that opens like a folded letter
    const nr = cl(Math.round(d.notes / 8), 6, 24), R = 0.62 + d.lp * 0.25, hx = 0, hy = -0.5;
    const rim = []; for (let i = 0; i <= nr * 2; i++) { const a = Math.PI * 0.08 + (Math.PI * 0.84 * i) / (nr * 2); const rr = R * (i % 2 ? 1 : 0.95); rim.push([hx + Math.cos(Math.PI - a) * rr * 1.15, hy + Math.sin(Math.PI - a) * rr]); }
    const tubes = d.figs.map((m, i) => { const k = Math.floor(((i + 0.5) / d.figs.length) * rim.length * 0.6 + rim.length * 0.2); const p = rim[k]; const a = Math.atan2(p[1] - hy, p[0] - hx); const pts = []; for (let j = 0; j <= 8; j++) pts.push([p[0] + Math.cos(a) * j * 0.04 + Math.sin(j) * 0.015, p[1] + Math.sin(a) * j * 0.04]); K.l(pts, { w: 0.9 }); K.e(pts[8][0], pts[8][1], 0.022, 0.03, { fills: [K.F(i % 2 ? C.cerulean : C.leaf, { a: 0.3, al: 0.9, gap: 1 })], line: { w: 0.6 } }); return pts[6]; });
    K.p([[hx, hy], ...rim], { smooth: false, fills: [K.F(col, { a: 1.2, al: 0.6 }), K.F(C.lilac, { a: -0.3, al: 0.45, g: { cx: hx, cy: hy, r0: 0, r1: R, a0: 1, a1: 0 } })], line: { w: 1.3 } });
    for (let i = 0; i <= nr * 2; i += 2) K.l([[hx, hy], rim[i]], { w: 0.45, alpha: 0.6 });
    for (let k = 1; k <= Math.min(d.read + 2, 8); k++) { const f = k / (Math.min(d.read + 2, 8) + 1); K.l(rim.map((p) => [hx + (p[0] - hx) * f, hy + (p[1] - hy) * f]), { w: 0.5, alpha: 0.65 }); }
    K.p([[hx - 0.16, hy], [hx + 0.16, hy], [hx + 0.12, hy - 0.08], [hx - 0.12, hy - 0.08]], { smooth: false, fills: [K.F(C.graphite, { a: 0.785, al: 0.5, gap: 1.2, wm: 0.4 })], line: { w: 0.8 } });
    eye(K, hx, hy + 0.1, 0.04, d.status, C);
    pins(K, rim.slice(4, -4), d.carried, C);
    specks(K, [-R * 0.8, hy + 0.1, R * 0.8, hy + R * 0.7], d.age, C);
    K.lab(rim[Math.floor(rim.length * 0.12)], [-R * 1.2, 0.3], 'a'); K.lab([hx + R * 0.35, hy + R * 0.3], [R * 1.25, -0.2], 'b');
    tubes.forEach((p, i) => K.lab(p, [p[0] + (p[0] < 0 ? -0.14 : 0.14), p[1] + 0.12], String.fromCharCode(99 + i)));
    return { box: [-R * 1.4, -0.7, R * 1.4, R + 0.1], keyParts: ['the ribs: her ' + d.notes + ' notes, one for eight', 'growth lines: read ' + say(d.read) + ' time' + (d.read === 1 ? '' : 's') + ' through, and two'], figFrom: 2 };
  };

  plan.nux = function (K, d, C, col) { // a nut cut lengthways: one chamber for each of its figures
    const L = 0.62 + d.lp * 0.3, H = 0.46;
    const husk = S.ell(0, 0, L, H, 40), kern = S.ell(0.03, 0, L * 0.82, H * 0.7, 40);
    K.p(husk, { fills: [K.F(col, { a: 0.9, al: 0.55 }), K.F(C.sepia, { a: -0.6, al: 0.3 })], line: { w: 1.3 } });
    const nc = Math.max(1, d.figs.length);
    K.p(kern, { fills: [K.F(C.yolk, { a: -0.3, al: 0.45 })], line: { w: 0.9 } });
    const cents = [];
    for (let i = 1; i < nc; i++) { const x = -L * 0.82 + 0.03 + (2 * L * 0.82 * i) / nc; const h = H * 0.7 * Math.sqrt(Math.max(0, 1 - Math.pow((x - 0.03) / (L * 0.82), 2))); K.l([[x, h], [x + 0.03, 0], [x, -h]], { w: 0.7 }); }
    for (let i = 0; i < nc; i++) cents.push([-L * 0.82 + 0.03 + (2 * L * 0.82 * (i + 0.5)) / nc, 0]);
    for (let k = 0; k < Math.min(d.read + 1, 6); k++) K.l(S.ell(0, 0, L * (0.86 + k * 0.025), H * (0.78 + k * 0.035), 30, 0.3, Math.PI - 0.3), { w: 0.4, alpha: 0.55 });
    // the sprout: a doubt that grew; leaves = times read
    const sp = S.quad([L * 0.95, 0.05], [L + 0.3, 0.2], [L + 0.24, 0.62], 12); K.l(sp, { w: 1.1, color: C.leaf });
    for (let k = 0; k < Math.min(Math.max(d.read, 1), 5); k++) S.leaf(K, S.along(sp, 0.3 + k * 0.16).p, 1.0 + (k % 2 ? -1.5 : 0.9), 0.18, 0.09, { color: C.leaf, al: 0.6, veins: 2 });
    eye(K, -L * 0.98, 0.0, 0.035, d.status, C);
    pins(K, husk.slice(8, 28), d.carried, C);
    specks(K, [-L, -H, L, H], d.age, C);
    K.lab([-L * 0.5, H * 0.95], [-L * 0.7, 0.8], 'a'); K.lab(sp[9], [L + 0.5, 0.6], 'b');
    cents.forEach((p, i) => K.lab(p, [p[0], -0.72 - (i % 2) * 0.08], String.fromCharCode(99 + i)));
    return { box: [-L - 0.2, -0.9, L + 0.6, 0.85], keyParts: ['the husk, ' + d.pages + ' pages', 'the sprout: its leaves, read ' + say(d.read) + ' time' + (d.read === 1 ? '' : 's') + ' through'], figFrom: 2, chambers: true };
  };

  plan.scarab = function (K, d, C, col) { // a beetle that walks on its figures
    const L = 0.62 + d.lp * 0.28;
    const legs = d.figs.map((m, i) => { const x = -L * 0.3 + (i / Math.max(1, d.figs.length - 1 || 1)) * L * 0.9, sd = i % 2 ? 1 : -1; const pts = [[x, sd * 0.2], [x + 0.08, sd * 0.42], [x + 0.2, sd * 0.5], [x + 0.26, sd * 0.66]]; K.l(pts, { w: 1.1, smooth: false }); K.l([pts[2], [pts[2][0] + 0.04, pts[2][1] + sd * 0.03]], { w: 0.6 }); return pts[3]; });
    const ab = S.ell(0.16, 0, L * 0.86, 0.36, 36), th = S.ell(-L * 0.78, 0, 0.18, 0.26, 24), hd = S.ell(-L * 1.02, 0, 0.1, 0.14, 18);
    K.l(S.quad([-L * 1.1, 0.06], [-L * 1.4, 0.3], [-L * 1.5, 0.22], 8), { w: 0.7 }); K.l(S.quad([-L * 1.1, -0.06], [-L * 1.4, -0.3], [-L * 1.5, -0.22], 8), { w: 0.7 });
    K.p(ab, { fills: [K.F(col, { a: 0.4, al: 0.66, curve: 0.2 }), K.F(C.lilac, { a: -0.8, al: 0.45, g: { cx: 0.2, cy: -0.2, r0: 0.05, r1: 0.6, a0: 0, a1: 1 } })], line: { w: 1.3 } });
    K.l([[-L * 0.6, 0], [L * 1.0, 0]], { w: 0.8 });
    K.p(th, { fills: [K.F(C.ink, { a: 0.9, al: 0.35 })], line: { w: 1.1 } }); K.p(hd, { fills: [K.F(C.ink, { a: 0.3, al: 0.45 })], line: { w: 1 } });
    const ns = cl(Math.round(d.notes / 12), 0, 24);
    for (let i = 0; i < ns; i++) { const u = (i + 0.5) / ns, sd = i % 2 ? 1 : -1; K.dot(-L * 0.4 + u * L * 1.3, sd * (0.1 + ((i * 7) % 5) * 0.04), 0.018, C.ink, 0.8); }
    for (let k = 0; k < Math.min(d.read, 5); k++) K.l([[-L * 0.5 + k * 0.05, 0.3 - k * 0.04], [L * 0.6, 0.32 - k * 0.05]], { w: 0.45, alpha: 0.6 });
    eye(K, -L * 1.03, 0.06, 0.03, d.status, C);
    pins(K, ab.slice(4, 16), d.carried, C);
    specks(K, [-L * 0.5, -0.3, L * 0.9, 0.3], d.age, C);
    K.lab([L * 0.8, 0.1], [L * 1.15, 0.42], 'a'); K.lab([-L * 0.78, 0.2], [-L * 1.0, 0.6], 'b');
    legs.forEach((p, i) => K.lab(p, [p[0] + 0.1, p[1] + (p[1] > 0 ? 0.12 : -0.12)], String.fromCharCode(99 + i)));
    return { box: [-L * 1.6, -0.9, L * 1.2, 0.9], keyParts: ['the wing-cases, ' + d.pages + ' pages; spots: her ' + d.notes + ' notes, one for twelve', 'the shield, striped: read ' + say(d.read) + ' time' + (d.read === 1 ? '' : 's') + ' through'], figFrom: 2 };
  };

  plan.raia = function (K, d, C, col) { // a ray made of a folded sheet, its tail a scale bar
    const W = 0.62 + d.lp * 0.3;
    const body = [[-W * 0.9, 0], [-W * 0.3, 0.42], [W * 0.1, 0.66], [W * 0.35, 0.34], [W * 0.7, 0.02], [W * 0.35, -0.32], [W * 0.1, -0.62], [-W * 0.3, -0.4]];
    const tail = []; const nt = cl(Math.round(d.pages / 100), 3, 14);
    K.l([[W * 0.68, 0.0], [W * 1.9, -0.06]], { w: 1.1, smooth: false });
    for (let i = 0; i <= nt; i++) { const x = W * 0.7 + (W * 1.2 * i) / nt; K.l([[x, -0.003 * i], [x, (i % 5 === 0 ? 0.06 : 0.035) - 0.003 * i]], { w: 0.6, smooth: false }); tail.push([x, 0]); }
    K.p(body, { fills: [K.F(col, { a: 0.6, al: 0.6 }), K.F(C.cerulean, { a: -0.7, al: 0.35 })], line: { w: 1.3 } });
    for (let i = -3; i <= 3; i++) K.l([[-W * 0.55 + i * 0.02, i * 0.1], [W * 0.55, i * 0.1 + 0.02]], { w: 0.4, alpha: 0.5 });
    for (let i = -3; i <= 3; i++) K.l([[i * 0.14, -0.5 + Math.abs(i) * 0.06], [i * 0.14 + 0.02, 0.5 - Math.abs(i) * 0.06]], { w: 0.4, alpha: 0.5 });
    K.l([[-W * 0.9, 0], [W * 0.7, 0.02]], { w: 0.6, dash: [5, 3] }); K.l([[W * 0.1, 0.66], [W * 0.1, -0.62]], { w: 0.6, dash: [5, 3] });
    const sp = d.figs.map((m, i) => { const x = -W * 0.2 + (i % 3) * 0.16, y = (i % 2 ? -1 : 1) * (0.16 + Math.floor(i / 2) * 0.08); K.e(x, y, 0.035, 0.03, { fills: [K.F(i % 2 ? C.leaf : C.yolk, { a: 0.3, al: 0.8 })], line: { w: 0.7 } }); return [x, y]; });
    for (let k = 0; k < Math.min(d.read, 5); k++) K.l(S.ell(-W * 0.62, 0, 0.08 + k * 0.035, 0.12 + k * 0.04, 10, -1.1, 1.1), { w: 0.5, alpha: 0.7 });
    eye(K, -W * 0.55, 0.12, 0.028, d.status, C); eye(K, -W * 0.55, -0.12, 0.028, d.status, C);
    pins(K, body.slice(1, 4), d.carried, C);
    specks(K, [-W * 0.4, -0.4, W * 0.4, 0.4], d.age, C);
    K.lab(tail[Math.floor(nt / 2)], [W * 1.3, 0.3], 'a'); K.lab([-W * 0.66, 0.2], [-W * 0.95, 0.5], 'b');
    sp.forEach((p, i) => K.lab(p, [p[0] + 0.3, p[1] + (p[1] > 0 ? 0.35 : -0.35)], String.fromCharCode(99 + i)));
    return { box: [-W - 0.1, -0.8, W * 2, 0.8], keyParts: ['the tail, a scale bar: ' + d.pages + ' pages, a tick for each hundred', 'the rings at the mouth: read ' + say(d.read) + ' time' + (d.read === 1 ? '' : 's') + ' through'], figFrom: 2 };
  };

  plan.nautilus = function (K, d, C, col) { // a shell of rooms, as the memory palaces were built
    const nc = cl(d.figs.length + d.read * 2 + 3, 6, 15), b = 0.19, R0 = 0.5 + d.lp * 0.18;
    const sp = (t) => { const r = R0 * Math.exp(b * (t - nc * 0.62)); return [Math.cos(t) * r * 1.0 - 0.05, Math.sin(t) * r]; };
    const T = nc * 0.62, outer = [], inner = [];
    for (let i = 0; i <= 60; i++) { const t = T - 2 * Math.PI * 1.25 + (2 * Math.PI * 1.25 * i) / 60; outer.push(sp(t)); inner.push(sp(t - 2 * Math.PI)); }
    K.p([...outer, ...inner.slice().reverse()], { smooth: true, fills: [K.F(col, { a: 0.7, al: 0.6 }), K.F(C.sepia, { a: -0.5, al: 0.3, g: { cx: 0, cy: 0, r0: 0, r1: R0, a0: 1, a1: 0 } })], line: { w: 1.3 } });
    for (let k = 1; k < nc; k++) { const t = T - (2 * Math.PI * 1.2 * k) / nc; const a = sp(t), c = sp(t - 2 * Math.PI); K.l([a, [(a[0] + c[0]) / 2 + 0.03, (a[1] + c[1]) / 2], c], { w: 0.7 }); }
    const mouth = sp(T);
    const tents = d.figs.map((m, i) => { const a0 = Math.atan2(mouth[1], mouth[0]) + 1.5 + i * 0.22; const pts = []; for (let j = 0; j <= 7; j++) pts.push([mouth[0] - 0.05 + Math.cos(a0) * j * 0.05, mouth[1] - 0.06 + Math.sin(a0) * j * 0.05 - j * j * 0.002]); K.l(pts, { w: 1.2, color: i % 2 ? C.lilac : C.rose }); return pts[5]; });
    eye(K, mouth[0] - 0.08, mouth[1] - 0.12, 0.035, d.status, C);
    pins(K, outer.slice(10, 50), d.carried, C);
    specks(K, [-R0, -R0, R0, R0], d.age, C);
    K.lab(outer[30], [outer[30][0] - 0.3, outer[30][1] + 0.3], 'a'); K.lab(sp(T - 1.2), [0.9, 0.5], 'b');
    tents.forEach((p, i) => K.lab(p, [p[0] + 0.12 + i * 0.03, p[1] - 0.14], String.fromCharCode(99 + i)));
    let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9; outer.forEach((p) => { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); by0 = Math.min(by0, p[1]); by1 = Math.max(by1, p[1]); });
    return { box: [bx0 - 0.25, by0 - 0.1, bx1 + 0.45, by1 + 0.15], keyParts: ['the shell', 'its rooms: ' + say(nc) + ', one for each figure, two for each reading, three for the building'], figFrom: 2 };
  };

  /* ---------------------------------------------------------------- the plate */
  function draw(w, width, height, opts) {
    opts = opts || {};
    const g = LG.genusOf ? LG.genusOf(w) : { id: 'novel', color: 'tomato' };
    const pl = GEN[g.id] || 'piscis', d = dataOf(w), C = P.pig();
    const col = C[g.color] || C.tomato;
    const c = document.createElement('canvas');
    const sh = P.sheet(c, width, height, opts);
    // measure first, then draw: every body is fitted to its plate by its own extent
    const b0 = plan[pl](S.Kit(0, 0, 1, 1), d, C, col).box;
    const s = Math.min((width * 0.9) / (b0[2] - b0[0]), (height * 0.86) / (b0[3] - b0[1]));
    const ox = width / 2 - ((b0[0] + b0[2]) / 2) * s, oy = height / 2 + ((b0[1] + b0[3]) / 2) * s;
    const K = S.Kit(ox, oy, s, LG.hash(w.id));
    const info = plan[pl](K, d, C, col);
    K.parts.forEach((p) => { if (p.line !== false && p.pts) { p.line = Object.assign({}, p.line || {}); p.line.w = (p.line.w || 1.15) * K.lw; if (p.line.dash) p.line.dash = p.line.dash.map((v) => v * K.lw); p.line.passes = p.line.passes || 3; } });
    // colouring-in means read: from the head, as far as she has read
    const frac = opts.outline ? 0 : d.progress;
    const bx = info.box, xr = ox + (bx[0] + (bx[2] - bx[0]) * frac) * s;
    if (frac <= 0) K.parts.forEach((p) => { if (p.fills && !p.keep) { p.fills = null; } });
    else if (frac < 1) K.parts.forEach((p) => { if (p.fills) p.upto = { x: xr }; });
    sh.render(K.parts, { seed: LG.hash(w.id) });
    S.letter(sh, K, { labels: opts.labels !== false, labelSize: width > 380 ? 14 : 12 });
    c.className = 'specimen body';
    c._info = info; c._d = d; c._plan = pl;
    return c;
  }

  /* the caption that says what each part counts */
  function key(w, info, pl) {
    const d = dataOf(w), A = LG.A;
    const parts = info.keyParts.map((t, i) => String.fromCharCode(97 + i) + ', ' + t);
    d.figs.forEach((m, i) => parts.push(String.fromCharCode(97 + (info.figFrom || 2) + i) + ', ' + (A.get(m) ? A.get(m).name.toLowerCase() : m)));
    const rest = [];
    if (info.extra) rest.push(info.extra);
    if (d.carried) rest.push('blue pins: ' + say(Math.min(d.carried, 12)) + ' of her notes carried into the archive' + (d.carried > 12 ? ' (of ' + d.carried + ')' : ''));
    rest.push('specks of age: ' + say(d.age) + ', one for each quarter-century');
    rest.push('the eye ' + ({ reading: 'open: she is reading it', rereading: 'open: she is reading it again', finished: 'shut: finished', abandoned: 'crossed: abandoned', reference: 'squared: consulted, never read through' }[d.status] || 'open'));
    rest.push(d.progress >= 1 ? 'coloured throughout: read to the end' : d.progress > 0 ? 'coloured from the head to ' + Math.round(d.progress * 100) + '%: as far as she has read' : 'left in outline: not read');
    return { latin: LATIN[pl][0], gloss: LATIN[pl][1], parts: parts.join('; ') + '.', rest: rest.join(' · ') + '.' };
  }

  /* a plate: the body, its Latin name, the key, and her note */
  function plate(w, width, height, opts) {
    opts = opts || {};
    const f = LG.el('figure', { class: 'bplate' });
    const cv = draw(w, width, height, opts);
    f.append(cv);
    const k = key(w, cv._info, cv._plan);
    const cap = LG.el('figcaption');
    const top = LG.el('div', { class: 'caps' });
    top.append('Pl. ', LG.Asemic.numeral((LG.A.works.indexOf(w) % 1296) + 1, 11), ' · corpus libri · ' + w.short);
    cap.append(top, LG.el('div', { class: 'latin', html: '<i>' + k.latin + '</i>' }));
    if (opts.brief) cap.append(LG.el('div', { class: 'cap', html: k.gloss + '. ' + k.parts }));
    else cap.append(LG.el('div', { class: 'cap', html: k.gloss + '. <b>' + k.parts + '</b> ' + k.rest }));
    f.append(cap);
    return f;
  }

  LG.Bodies = { draw, plate, key, dataOf, GEN, LATIN };
})();
