// sheet.js — the imposition. All eight signatures on one press sheet, eight-up, as coarse proofs.
// The top row is printed head-down, as it is on a real sheet that will be folded. Every page is drawn
// from the archive itself (not a screenshot), at a coarse cell; pointing at a page develops it.
// Rules hold even here: the book and the press print through the ordered screen, her marks print solid,
// machine marks print in their own screens, and her memory is the one page in continuous tone.
(function () {
  'use strict';
  const A = PP.A, h = PP.h;
  const SH = (PP.surfaces.sheet = {});
  let st = null;

  const SAY = {
    library: 'the shelf is one picture',
    reader: 'the page, fully resolved',
    studio: 'her measure, her ink',
    summon: 'a screen develops beside a passage',
    'human-memory': 'the hand alone, never screened',
    'agent-memory': 'one screen alone, graded',
    discovery: 'plates in register',
    graph: 'one pixel per thing',
  };

  /* ---------- a coarse proof: three separations on a grid of cells ---------- */
  // K (the book, the press): tone 0..1 through the ordered screen. H (her): solid where tone > 0.5.
  // M (machines): tone through the screen of the agent that made the mark.
  function Proof(w, hh, cell) {
    const cols = Math.ceil(w / cell), rows = Math.ceil(hh / cell);
    const K = new Float32Array(cols * rows), H = new Float32Array(cols * rows), M = new Float32Array(cols * rows), MS = new Uint8Array(cols * rows), L = new Uint8Array(cols * rows);
    const SCRS = ['dot', 'line', 'stipple'];
    const P = {
      w, hh, cell, cols, rows, K, H, M, MS, L,
      // rect in page px; layer 'k' | 'h' | 'cl' | 'cx' | 'ag' | 'hl'
      rect(layer, x, y, ww, h2, tone = 1) {
        const c0 = Math.max(0, Math.floor(x / cell)), c1 = Math.min(cols, Math.ceil((x + ww) / cell));
        const r0 = Math.max(0, Math.floor(y / cell)), r1 = Math.min(rows, Math.ceil((y + h2) / cell));
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) {
          const i = r * cols + c;
          if (layer === 'k') K[i] = Math.max(K[i], tone);
          else if (layer === 'h') H[i] = Math.max(H[i], tone);
          else if (layer === 'hl') L[i] = 1;
          else if (layer === 'b') L[i] = 2;
          else { M[i] = Math.max(M[i], tone); MS[i] = { cl: 0, cx: 1, ag: 2 }[layer]; }
        }
      },
      // ragged text lines: a block of bars of cap height, the last line short
      text(layer, x, y, ww, n, lh, tone = 0.62, seed = 1, indent = 0) {
        let s = seed * 9301 + 49297;
        const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
        for (let i = 0; i < n; i++) {
          const last = i === n - 1, ind = i === 0 ? indent : 0;
          const len = last ? 0.25 + rnd() * 0.45 : 0.86 + rnd() * 0.14;
          P.rect(layer, x + ind, y + i * lh + 2, (ww - ind) * len, Math.max(cell, Math.round(lh * 0.34)), tone);
        }
        return y + n * lh;
      },
      paint(canvas, ink) {
        const dpr = SCR.dpr(), u = SCR.u(), cd = Math.max(1, Math.round(cell * u));
        const g = canvas.getContext('2d');
        const bay = SCR.maps.bayer;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          let col = null;
          if (M[i] > 0) { const m = SCR.maps[SCRS[MS[i]]]; if (M[i] > m.t[(r % m.n) * m.n + (c % m.n)]) col = ink.m; }
          if (!col && H[i] > 0.5) col = ink.h;
          if (!col && L[i]) col = L[i] === 2 ? ink.hb : ink.hl;
          if (!col && K[i] > 0 && K[i] > bay.t[(r & 7) * 8 + (c & 7)]) col = ink.k;
          if (col) { g.fillStyle = col; g.fillRect(c * cd, r * cd, cd, cd); }
        }
        void dpr;
      },
    };
    return P;
  }

  /* ---------- the eight pages, drawn from the archive ---------- */
  const DRAW = {
    library(P, cv) {
      const { w, hh } = P, base = hh * 0.86, top = hh * 0.04, W = w * 0.96, x0 = w * 0.02;
      const works = A.works.slice().sort((a, b) => (a.acquired < b.acquired ? -1 : 1));
      const tot = works.reduce((s, b) => s + Math.max(5, b.spineMm), 0), sx = W / tot, sy = (base - top) / 330;
      let x = x0; const plates = [];
      works.forEach(b => {
        const pw = Math.max(2, Math.round(Math.max(5, b.spineMm) * sx)), ph = Math.round(b.heightMm * sy);
        const c = Math.max(P.cell, Math.round(PP.cellOf(b) * P.cell / 2));
        plates.push({ rect: [Math.round(x), Math.round(base - ph), pw - 1, ph], anchor: [Math.round(x), Math.round(base - ph)],
          world: [x / w * 2.3 * 0.9, 1 - ph / (base - top) * 0.62, (x + pw) / w * 2.3 * 0.9, 1], scene: 'coast', screen: 'bayer', cell: c, ink: PLATES.ink('--h') });
        x += pw;
      });
      PLATES.render(cv, plates);
      SCR.letter(P.title = P.title || document.createElement('canvas'), 'Library', { px: Math.round(hh * 0.12), cell: 2, ink: PLATES.ink('--h'), weight: 680 });
      cv.getContext('2d').drawImage(P.title, Math.round(x0 * SCR.dpr()), Math.round(hh * 0.02 * SCR.dpr()));
      P.rect('k', x0, base + 3, W, 1, 1);
      P.rect('h', x0, base + 8, W * 0.62, 2, 1);
      
    },
    reader(P, cv) {
      const { w, hh } = P, m = w * 0.3, mw = w * 0.42;
      // the column: the whale in her ink, the height of the page
      const cw = Math.round(w * 0.12), ch = Math.round(hh * 0.78);
      PLATES.render(cv, [{ rect: [0, Math.round(hh * 0.2), cw, ch], anchor: [0, 0], world: [0.70 - 0.54 * cw / ch, 0.12, 0.70 + 0.54 * cw / ch, 1.2], scene: 'whale', A: [0.62, 0.16, 0.90, 1.32], screen: 'bayer', cell: P.cell, ink: PLATES.ink('--h') }]);
      P.rect('h', 0, hh * 0.05, cw * 0.8, hh * 0.1, 1);
      P.rect('k', m, hh * 0.1, mw * 0.85, 10, 1);
      let y = P.text('k', m, hh * 0.3, mw, 9, 9.5, 0.62, 2);
      y = P.text('k', m, y + 3, mw, 12, 9.5, 0.62, 5, 8);
      P.text('k', m, y + 3, mw, 10, 9.5, 0.62, 9, 8);
      P.rect('hl', m + mw * 0.3, hh * 0.3 + 9.5 * 5 - 2, mw * 0.6, 7);
      P.rect('h', m, hh * 0.3 + 9.5 * 7 + 5, mw * 0.7, 1.5, 1);
      [0.33, 0.43, 0.62].forEach((t, i) => P.text('h', w * 0.15, hh * t, w * 0.13, 3 + (i % 2), 8, 1, 11 + i));
      P.rect('cx', w * 0.76, hh * 0.52, 7, 18, 0.95); P.text('k', w * 0.8, hh * 0.52, w * 0.15, 2, 9, 0.9, 4);
      P.rect('cl', w * 0.76, hh * 0.71, 7, 26, 0.8); P.text('k', w * 0.8, hh * 0.71, w * 0.15, 3, 9, 0.9, 7);
      P.rect('k', w * 0.965, 0, w * 0.03, hh, 0.35);
    },
    studio(P, cv) {
      const { w, hh } = P, m = w * 0.3, mw = w * 0.42;
      const cw = Math.round(w * 0.1), ch = Math.round(hh * 0.8);
      PLATES.render(cv, [{ rect: [0, Math.round(hh * 0.18), cw, ch], anchor: [0, 0], world: [0.86 - 0.5 * cw / ch, 0, 0.86 + 0.5 * cw / ch, 1], scene: 'coast', screen: 'bayer', cell: P.cell, ink: PLATES.ink('--h'), gain: 0.86, lift: 0.08 }]);
      P.rect('h', 0, hh * 0.05, cw, hh * 0.09, 1);
      const ms = A.get('ms-unlit');
      const n = ms.chapters.length, gw = mw / n;
      ms.chapters.forEach((c, i) => {
        const ht = c.status === 'revised' ? 14 : c.status === 'drafted' ? 8 : c.status === 'stalled' ? 4 : 1;
        P.rect('h', m + i * gw, hh * 0.09 - ht, gw - 2, ht, 1);
      });
      P.rect('b', m, hh * 0.18, mw * 0.8, 11, 1);
      P.text('h', m, hh * 0.22, mw, 2, 8, 1, 3);
      let y = P.text('b', m, hh * 0.31, mw, 11, 9.5, 1, 4);
      P.text('b', m, y + 3, mw, 14, 9.5, 1, 8, 8);
      [0.2, 0.3, 0.45].forEach((t, i) => P.text('h', w * 0.13, hh * t, w * 0.15, 2 + i, 8, 1, 21 + i));
      P.rect('cx', w * 0.76, hh * 0.32, 7, 18, 0.97); P.text('k', w * 0.8, hh * 0.32, w * 0.15, 2, 9, 0.9, 6);
      P.rect('h', w * 0.965, hh * 0.1, w * 0.03, hh * 0.85, 0); for (let yy = hh * 0.1; yy < hh * 0.95; yy += 3) P.rect('h', w * 0.965, yy, w * 0.025, 1, 1);
    },
    summon(P) {
      const { w, hh } = P, m = w * 0.3, mw = w * 0.42;
      let y = P.text('k', m, hh * 0.06, mw, 10, 9.5, 0.62, 31, 8);
      P.rect('k', m, y + 6, mw * 0.2, 1, 1);
      y = P.text('k', m + 10, y + 14, mw - 10, 14, 8.5, 0.62, 33, 0);
      P.rect('cl', m + 10, hh * 0.06 + 10 * 9.5 + 20 + 5, mw * 0.8, 2, 0.7);
      P.text('k', m, y + 10, mw, 10, 9.5, 0.62, 37, 8);
      const ax = w * 0.76, ay = hh * 0.3;
      P.rect('h', ax, ay, w * 0.18, 4, 1);
      P.rect('cl', ax, ay + 12, w * 0.2, 16, 0.55);
      P.text('k', ax, ay + 38, w * 0.2, 9, 9, 0.85, 41);
      P.rect('cl', ax, ay + 125, w * 0.2, 4, 0.9);
      [0, 1, 2].forEach(i => P.rect('k', ax + i * 26, ay + 138, 20, 7, 0.3));
      [0.2, 0.55].forEach((t, i) => P.text('h', w * 0.05, hh * t, w * 0.2, 3, 8, 1, 51 + i));
    },
    'human-memory'(P, cv) {
      const { w, hh } = P;
      const asp = w / (hh * 0.84);
      PLATES.render(cv, [
        { rect: [0, 0, w, Math.round(hh * 0.84)], world: [0.9 - asp * 0.335, 0.25, 0.9 + asp * 0.335, 0.92], scene: 'coast', screen: 'none', ink: PLATES.ink('--h'), gain: 0.7, lift: 0.16, seed: 5 },
        { rect: [Math.round(w * 0.3), Math.round(hh * 0.18), Math.round(w * 0.42), Math.round(hh * 0.26)], world: [0.3, 0.1, 1.1, 0.95], scene: 'rock', screen: 'none', ink: PLATES.ink('--hb'), seed: 3 },
        { rect: [Math.round(-w * 0.08), Math.round(hh * 0.22), Math.round(w * 0.3), Math.round(hh * 0.18)], world: [0.1, 0.2, 1.3, 0.95], scene: 'hut', screen: 'none', ink: PLATES.ink('--hb'), gain: 0.5, lift: 0.5 },
        { rect: [Math.round(w * 0.8), Math.round(hh * 0.22), Math.round(w * 0.3), Math.round(hh * 0.18)], world: [0.1, 0.1, 1.3, 0.95], scene: 'whiteout', screen: 'none', ink: PLATES.ink('--hb'), gain: 0.5, lift: 0.5, A: [0.5, 0.6, 0, 0] },
      ]);
      P.rect('h', w * 0.3, hh * 0.07, w * 0.3, 3, 1);
      P.rect('h', w * 0.3, hh * 0.11, w * 0.38, 10, 1);
      P.text('h', w * 0.3, hh * 0.48, w * 0.42, 7, 9, 1, 61);
      // the trace of her words through time
      const ys = []; for (let i = 0; i <= 80; i++) { const t = i / 80; ys.push(0.5 + 0.35 * Math.sin(t * 9) * Math.sin(t * 3.7 + 1) + (t > 0.85 ? (t - 0.85) * 4 : 0)); }
      ys.forEach((v, i) => P.rect('h', w * 0.06 + i * (w * 0.88 / 80), hh * 0.88 - v * 18, w * 0.88 / 80 + 1, 1.5, 1));
      P.rect('h', w * 0.06, hh * 0.9, w * 0.88, 1, 1);
    },
    'agent-memory'(P, cv) {
      const { w, hh } = P;
      PLATES.render(cv, [{ rect: [Math.round(w * 0.06), Math.round(hh * 0.06), Math.round(w * 0.26), Math.round(w * 0.26 * 0.78)], world: [0.34, 0, 1.04, 0.55], scene: 'whale', A: PLATES.WHALE.A, screen: 'dot', cell: P.cell * 2, ink: PLATES.ink('--m'), gain: 0.92 }]);
      P.rect('k', w * 0.07, hh * 0.06 + w * 0.26 * 0.78 - 6, w * 0.2, 14, 0.95);
      P.text('k', w * 0.06, hh * 0.08 + w * 0.26 * 0.78 + 14, w * 0.24, 9, 8.5, 0.62, 71);
      const confs = [0.9, 0.8, 0.7, 0.66, 0.55, 0.45, 0.3];
      confs.forEach((c, i) => {
        const y = hh * 0.08 + i * hh * 0.125;
        P.rect('k', w * 0.38, y - 6, w * 0.56, 1, 1);
        P.rect('cl', w * 0.38, y, w * 0.1, 22, c);
        P.text('k', w * 0.52, y, w * 0.42, 2, 9, c > 0.6 ? 0.9 : 0.5, 80 + i);
      });
      P.rect('h', w * 0.495, hh * 0.08, 2, 22, 1);
    },
    discovery(P, cv) {
      const { w, hh } = P;
      const bw = w * 0.88 / 5 * 1.22, by = Math.round(hh * 0.4), bh = Math.round(hh * 0.13);
      PLATES.render(cv, [['whale', '--k', 'bayer'], ['coast', '--h', 'none'], ['rock', '--h', 'none'], ['hut', '--k', 'none'], ['whiteout', '--m', 'dot']].map(([sc, ink, scr], i) =>
        ({ rect: [Math.round(w * 0.06 + i * (w * 0.88 - bw) / 4), by + (i % 2) * 2, Math.round(bw), bh], world: sc === 'whale' ? [0.34, 0, 1.04, 0.55] : [0.2, 0.2, 1.2, 0.9], scene: sc, A: sc === 'whale' ? PLATES.WHALE.A : undefined, screen: scr, cell: P.cell, ink: PLATES.ink(ink), gain: 0.8, lift: 0.1 })));
      for (let i = 0; i < 15; i++) { const x = w * 0.06 + i * w * 0.058; P.rect('k', x + 3, hh * 0.06, 1, 9, 1); P.rect('k', x - 1, hh * 0.06 + 4, 9, 1, 1); if (i % 4 === 1) P.rect('cl', x + 2, hh * 0.06 + 2, 9, 9, 0.6); }
      P.rect('cl', w * 0.06, hh * 0.17, w * 0.12, w * 0.12, 0.94);
      P.rect('k', w * 0.24, hh * 0.18, w * 0.4, 14, 0.95);
      P.text('k', w * 0.24, hh * 0.24, w * 0.4, 3, 10, 0.9, 91);
      P.text('k', w * 0.7, hh * 0.18, w * 0.25, 10, 8, 0.6, 93);
      const cols = [['h', 1], ['k', 0.9], ['h', 1], ['k', 0.9], ['k', 0.9]];
      cols.forEach(([l, t], i) => {
        const x = w * 0.06 + i * w * 0.18;
        P.rect('k', x, hh * 0.56, w * 0.16, 1, 1);
        P.text(l, x, hh * 0.6, w * 0.15, 2, 13, t, 101 + i);
        P.text('k', x, hh * 0.72, w * 0.15, 2, 8, 0.5, 111 + i);
      });
    },
    graph(P) {
      const { w, hh } = P;
      const G = PP.surfaces.graph.build();
      const [x0, y0, x1, y1] = G.bounds, s = Math.min(w / (x1 - x0), hh / (y1 - y0)) * 0.9;
      const ox = w / 2 - (x0 + x1) / 2 * s, oy = hh / 2 - (y0 + y1) / 2 * s;
      for (let i = 0; i < G.n; i += 1) {
        const p = G.t.nodeProvenance[i], x = ox + G.X[i] * s, y = oy + G.Y[i] * s;
        if (p >= 2) { if (i % 3) continue; P.rect(['cl', 'cx', 'ag'][p - 2], x, y, P.cell, P.cell, 0.6); }
        else P.rect(p === 0 ? 'k' : 'h', x, y, P.cell, P.cell, p === 0 ? 0.75 : (i % 2 ? 1 : 0));
      }
      // ropes: the heaviest pairs of grounds, as chains of squares
      G.ropes.slice(0, 14).forEach(rp => {
        const A0 = G.cl[rp.a], B0 = G.cl[rp.b], ax = ox + A0.x * s, ay = oy + A0.y * s, bx = ox + B0.x * s, by = oy + B0.y * s, L = Math.hypot(bx - ax, by - ay);
        const sz = Math.max(2, Math.min(4, Math.round(Math.log2(rp.n) * 0.6)));
        for (let d = 8; d < L - 8; d += sz + 4) P.rect('k', ax + (bx - ax) * d / L, ay + (by - ay) * d / L, sz, sz, 1);
      });
    },
  };

  /* ---------- mount ---------- */
  SH.mount = async function (host) {
    st = { host, pages: [] };
    const wrap = h('div', { class: 'imp' });
    const head = h('header', { class: 'imp-head' },
      h('div', { class: 'imp-t bit2' }, 'ALEXANDRIA', h('span', { class: 'q' }, ' · THE SHEET')),
      h('div', { class: 'imp-s' }, 'Everything Ines Varley has read, written, kept and been told, on one press sheet. Her own marks print solid; the books print through the press’s screen; the three machines print only in theirs.'),
      h('div', { class: 'imp-k bit q' }, '1–8 OR CLICK A PAGE · ESC RETURNS HERE · V NIGHT · P PROGRESSIVE'));
    const grid = h('div', { class: 'imp-grid' });
    PP.SURF.forEach(([id, name], i) => {
      const cv = h('canvas', { class: 'imp-cv' });
      const pg = h('a', { class: 'imp-pg' + (i < 4 ? ' head-down' : ''), href: '#' + id, 'data-s': id, 'data-st': `SIGNATURE ${i + 1} · ${name} · ${SAY[id].toUpperCase()} · KEY ${i + 1}` },
        h('div', { class: 'imp-frame' }, cv),
        h('div', { class: 'imp-cap' }, h('span', { class: 'bit' }, `${i + 1} ${name}`), h('span', { class: 'imp-say' }, SAY[id])));
      grid.append(pg);
      st.pages.push({ id, cv, pg, cell: 2 });
      pg.addEventListener('mouseenter', () => develop(st.pages[i]));
      pg.addEventListener('mouseleave', () => { st.pages[i].run = null; st.pages[i].cell = 2; draw(st.pages[i]); });
    });
    wrap.append(head, grid);
    host.append(wrap);
    await new Promise(r => requestAnimationFrame(r));
    st.pages.forEach(draw);
    st.ro = new ResizeObserver(() => { if (st) st.pages.forEach(draw); });
    st.ro.observe(grid);
    PP.coords('THE SHEET · EIGHT-UP · THE TOP ROW IS PRINTED HEAD-DOWN, AS ON A SHEET THAT WILL BE FOLDED');
  };
  SH.unmount = function () { if (st && st.ro) st.ro.disconnect(); st = null; };
  SH.onTheme = function () { if (st) st.pages.forEach(draw); };
  SH.onPlates = function () { if (st) st.pages.forEach(draw); };

  function draw(p) {
    if (!st) return;
    const fr = p.cv.parentNode, w = Math.floor(fr.clientWidth), hh = Math.floor(fr.clientHeight);
    if (w < 20 || hh < 20) return;
    PLATES.size(p.cv, w, hh);
    const g = p.cv.getContext('2d'); g.clearRect(0, 0, p.cv.width, p.cv.height);
    const P = Proof(w, hh, p.cell);
    const pl = PP.state.plates;
    DRAW[p.id](P, p.cv);
    if (!pl.k) { P.K.fill(0); if (/library|reader/.test(p.id)) g.clearRect(0, 0, p.cv.width, p.cv.height); }
    if (!pl.h) { P.H.fill(0); P.L.fill(0); }
    if (!(pl.claude || pl.codex || pl.antigravity)) P.M.fill(0);
    P.paint(p.cv, { k: PLATES.ink('--k'), h: PLATES.ink('--h'), m: PLATES.ink('--m'), hl: PLATES.ink('--hl'), hb: PLATES.ink('--hb') });
  }

  // pointing at a page develops it: the cell halves twelve times a second until the proof is fine
  async function develop(p) {
    const my = (p.run = {});
    for (const c of [1]) {
      await SCR.wait(1000 / 12);
      if (!st || p.run !== my) return;
      p.cell = c; draw(p);
    }
  }

  SH.keys = function (e, typing) {
    if (!st || typing) return false;
    if (e.key === 'Enter') { const a = document.querySelector('.imp-pg:hover'); if (a) { PP.go(a.getAttribute('href')); return true; } }
    return false;
  };
})();
