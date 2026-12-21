/* Zwischenraum — Tafel A, the atlas entire. WebGL2.
   Every cluster is a bounded board of cloth; every node is a small print pinned to it. No line is ever drawn.
   Position is data: inside a board each print is pinned next to what it is most joined to, spiralling out from
   the anchor print. Hold a print and exactly its real neighbours stay developed; everything else goes latent.
   Three arrangements of the same prints (after Warburg's Panel A), never blended: I Constellation, II
   Wanderstrasse (by year), III Descent (by voice). Changing arrangement re-pins every print, visibly. */
(function () {
  'use strict';
  const Z = window.Z, A = Z.A, h = Z.h, esc = Z.esc;
  const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
  const PROVS = ['book', 'human', 'claude', 'codex', 'antigravity'];
  const KINDS = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'];
  const C = 6;                                   // one cell, in "cm"
  /* print sizes by type, in cm: landscape for pages, portrait for books, a strip for an enlarged word */
  const SZ = { work: [3.3, 4.7], author: [3.1, 3.9], passage: [4.9, 3.5], note: [3.9, 2.9], memory: [4.5, 3.5], scene: [4.7, 3.5], character: [3.1, 3.9], motif: [5.0, 2.7], hypothesis: [4.7, 3.4], discovery: [5.1, 3.9] };
  let G = null;                                   // graph + layouts, built once

  let GN = 0;
  function build(n) {
    if (G && GN === n) return G;
    const g = A.makeGraph({ nodes: n, seed: 1 }), t = A.graphToTyped(g), N = g.nodes.length;
    const rnd = Z.rng(77);
    const span = new Uint8Array(N), jit = new Float32Array(N * 3), rank = new Int32Array(N), photo = new Int16Array(N).fill(-1);
    /* importance is the number of real relations: inside its board, a print's rank by degree sets its size */
    const byC = g.clusters.map(() => []); g.nodes.forEach((nd) => byC[nd.cluster].push(nd.index));
    byC.forEach((m) => m.sort((a, b) => g.nodes[b].degree - g.nodes[a].degree || g.nodes[b].weight - g.nodes[a].weight).forEach((i, r) => (rank[i] = r)));
    for (let i = 0; i < N; i++) {
      const d = g.nodes[i].degree, r = rank[i];
      const m = byC[g.nodes[i].cluster].length, big = Math.max(6, Math.round(Math.sqrt(m) * 0.62));
      span[i] = r === 0 ? big : r < 3 ? Math.max(3, Math.round(big * 0.58)) : r < 10 ? Math.max(2, Math.round(big * 0.36)) : d >= 16 ? 2 : 1;
      jit[i * 3] = (rnd() - 0.5) * 0.7; jit[i * 3 + 1] = (rnd() - 0.5) * 0.6; jit[i * 3 + 2] = rnd();
    }
    /* the photographs: each board's first three prints are real photographs, made here */
    const PH = []; byC.forEach((m, ci) => m.slice(0, 3).forEach((i) => { if (PH.length < SLOTS) { photo[i] = PH.length; PH.push({ i, ci, r: rank[i] }); } }));
    G = { g, t, N, span, jit, rank, photo, PH, layouts: {} }; GN = n;
    G.lines = lineation(g, N);
    G.layouts.I = layoutConstellation(G); G.layouts.II = layoutWander(G); G.layouts.III = layoutDescent(G);
    /* relations between boards: the counts that light a board when another is held */
    const nc = g.clusters.length; G.pair = new Uint32Array(nc * nc);
    g.edges.forEach((e) => { const a = g.nodes[e.source].cluster, b = g.nodes[e.target].cluster; if (a !== b) { G.pair[a * nc + b]++; G.pair[b * nc + a]++; } });
    return G;
  }
  /* the true lineation of each real record: its text wrapped at a print's measure (34 characters), one byte
     per line for its length. A grown print has no text and gets none: it is printed soft and grey. */
  const LROWS = 15;
  function lineation(g, N) {
    const out = new Uint8Array(N * 16);
    for (let i = 0; i < N; i++) {
      const ref = g.nodes[i].ref; if (!ref) continue;
      let tx = ''; try { tx = A.textOf(ref) || ''; } catch (e) { tx = ''; }
      if (!tx) { const it = A.get(ref); tx = (it && (it.note || it.claim || it.thesis || it.summary || it.premise || it.title || it.name)) || g.nodes[i].label; }
      const paras = String(tx).replace(/\*/g, '').split(/\n+/), lines = [];
      paras.forEach((p, pi) => { let cur = pi > 0 ? 3 : 0; p.split(/\s+/).filter(Boolean).forEach((w) => { if (cur && cur + 1 + w.length > 34) { lines.push(cur); cur = 0; } cur += (cur ? 1 : 0) + w.length; }); if (cur) lines.push(-cur); });
      const n = Math.min(LROWS, lines.length);
      for (let k = 0; k < n; k++) out[i * 16 + k] = Math.max(8, Math.min(255, Math.round(Math.abs(lines[k]) / 34 * 255)));
      out[i * 16 + 15] = n;
    }
    return out;
  }
  /* which photograph each board's problem calls for */
  const SCENE = { 'Whiteness': ['whiteout', {}], 'Salt': ['sea', { horizon: 0.5 }], 'Existence doubtful': ['chart', {}], 'The art of memory': ['register', {}], 'The blank on the map': ['chart', { blank: true }],
    'Archive, ledger, log': ['register', {}], 'Lighthouses': ['lens', {}], 'Names and naming': ['enlarge', { word: 'Names' }], 'Datum': ['levels', {}], 'Forgetting': ['blank', {}], 'Sounding': ['chart', {}],
    'Shipwreck': ['sea', { reef: true }], 'The footnote': ['enlarge', { word: '*' }], 'Surveying': ['levels', {}], 'Tides': ['tide', {}], 'Islands': ['chart', {}], 'Fathers': ['sea', { hut: true }],
    'Mothers': ['whiteout', { figure: false }], 'Fog and white-out': ['whiteout', {}], 'Theuth’s gift': ['enlarge', { word: 'letters' }], 'Preservation': ['register', {}], 'Ruin and dust': ['blank', {}],
    'Circle and horizon': ['sea', { still: true }], 'Snow and ice': ['whiteout', {}], 'Signal': ['lens', {}] };
  const SLOTS = 80, SW = 352, SHh = 264, SC = 10;   // a 10 x 8 sheet of 352 x 264 photographs
  function makePhoto(G, k) {
    const { i, ci } = G.PH[k], nd = G.g.nodes[i], ref = nd.ref, ty = ref ? A.typeOf(ref) : null, P = Z.plates, o = { dpr: 1 };
    try {
      if (ref && ty === 'work') { const w = A.get(ref), nb = Z.shelf && Z.shelf.neighbours(ref); const sp = P.spines([nb && nb.left, w, nb && nb.right].filter(Boolean), { k: 0.9, pad: 6, top: 14, grain: 0.1, vig: 0.4 }); return sp.canvas; }
      if (ref && ty !== 'motif' && ty !== 'discovery' && ty !== 'hypothesis') {
        const tx = (A.textOf(ref) || nd.label).replace(/\*/g, ''), ws = tx.split(/\s+/), q = ws.slice(0, Math.min(9, ws.length)).join(' ');
        const prov = A.provenanceOf ? A.provenanceOf(ref) : nd.provenance, kind = /human|ines/.test(prov) ? (ty === 'memory' && /letter/.test((A.get(ref) || {}).kind || '') ? 'corr' : 'ines') : 'book';
        return P.fragment({ kind, quote: q, after: ws.slice(9, 80).join(' '), w: SW, h: SHh, fs: 15, dpr: 1 });
      }
      if (ty === 'motif' && G.PH[k].r > 0) { const wd = nd.label.split(/[\s,·]+/).sort((a, b) => b.length - a.length)[0] || nd.label; return P.enlarge({ word: wd.toLowerCase(), w: SW, h: SHh, fs: wd.length > 8 ? 92 : 120, dx: 16, dy: SHh * 0.68, dpr: 1 }); }
      const sc = SCENE[G.g.clusters[ci].name] || ['sea', {}], seed = 3 + ci * 7 + k;
      if (sc[0] === 'enlarge') return P.enlarge({ word: sc[1].word, w: SW, h: SHh, fs: sc[1].word.length < 3 ? 260 : 120, dx: 18, dy: SHh * 0.7, dpr: 1 });
      return P.get(sc[0], Object.assign({ seed, dpr: 1 }, sc[1]), SW, SHh);
    } catch (e) { return null; }
  }
  const nb = (G, i) => { const o = G.t.adjOffsets, a = []; for (let k = o[i]; k < o[i + 1]; k++) a.push([G.t.adjNeighbors[k], G.t.adjEdges[k]]); return a; };
  function sizeOf(G, i, s) {
    const nd = G.g.nodes[i], ty = nd.type, d = SZ[ty] || [4, 3], k = s || G.span[i];
    if (G.photo[i] >= 0 && k > 1) { const w = k * C - 1.2; return [w, w * 0.75]; }
    const sc = k === 1 ? (nd.degree < 3 && !nd.ref ? 0.78 : 1) : k === 2 ? 2.05 : k === 3 ? 3.0 : k * 0.95;
    return [d[0] * sc, d[1] * sc];
  }

  /* ---------- I · Constellation: the wall of boards ---------- */
  function layoutConstellation(G) {
    const { g, N } = G, pos = new Float32Array(N * 2), size = new Float32Array(N * 2), boards = [];
    const members = g.clusters.map(() => []); g.nodes.forEach((n) => members[n.cluster].push(n.index));
    const placed = new Uint8Array(N);
    const specs = g.clusters.map((cl, ci) => {
      const m = members[ci]; let cells = 0; m.forEach((i) => (cells += G.span[i] * G.span[i]));
      const cols = Math.max(10, Math.ceil(Math.sqrt(cells * 1.3 * 4 / 3))), rows = Math.max(8, Math.ceil(cells * 1.3 / cols) + 1);
      return { ci, cl, m, cols, rows, w: cols * C + 2 * C, h: rows * C + 2.6 * C };
    });
    /* hang the boards in rows along the wall, keeping the seed layout's sense of left and right */
    const order = specs.slice().sort((a, b) => a.cl.y - b.cl.y), rowsOf = [], per = 7;
    for (let i = 0; i < order.length; i += per) rowsOf.push(order.slice(i, i + per).sort((a, b) => a.cl.x - b.cl.x));
    let y = 0; const gapX = 30, gapY = 46, rowW = rowsOf.map((r) => r.reduce((s, b) => s + b.w, 0) + gapX * (r.length - 1)), maxW = Math.max(...rowW);
    rowsOf.forEach((r, ri) => {
      let x = (maxW - rowW[ri]) / 2; const rh = Math.max(...r.map((b) => b.h));
      r.forEach((b) => { b.x = x; b.y = y; x += b.w + gapX; });
      y += rh + gapY;
    });
    specs.forEach((b, bi) => {
      /* the anchor print first, then breadth-first through what it is joined to: the good neighbour */
      const inC = new Set(b.m), seq = [], seen = new Set();
      const byW = b.m.slice().sort((p, q) => G.rank[p] - G.rank[q]);
      for (const s0 of byW) {
        if (seen.has(s0)) continue; const q = [s0]; seen.add(s0);
        while (q.length) { const i = q.shift(); seq.push(i); nb(G, i).map((x) => x[0]).filter((j) => inC.has(j) && !seen.has(j)).sort((p, r) => G.rank[p] - G.rank[r]).forEach((j) => { seen.add(j); q.push(j); }); }
      }
      const occ = new Uint8Array(b.cols * b.rows), mx = b.cols / 2, my = b.rows / 2, R = Z.rng(b.cl.id);
      const cells = []; for (let cy = 0; cy < b.rows; cy++) for (let cx = 0; cx < b.cols; cx++) { const dx = Math.abs(cx + 0.5 - mx) / (b.cols / b.rows), dy = Math.abs(cy + 0.5 - my); cells.push([cx, cy, Math.max(dx, dy) * 0.5 + Math.hypot(dx, dy) * 0.5 + R() * 1.8 + Math.sin(cx * 0.7 + b.ci) * Math.cos(cy * 0.6) * 1.2]); }
      cells.sort((p, q) => p[2] - q[2]);
      const free = (cx, cy, k) => { if (cx + k > b.cols || cy + k > b.rows) return false; for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) if (occ[(cy + yy) * b.cols + cx + xx]) return false; return true; };
      seq.forEach((i) => {
        let k = G.span[i];
        for (;;) {
          let at = null; for (const c of cells) { if (free(c[0] - (k > 1 ? (k / 2) | 0 : 0), c[1] - (k > 1 ? (k / 2) | 0 : 0), k)) { at = [c[0] - (k > 1 ? (k / 2) | 0 : 0), c[1] - (k > 1 ? (k / 2) | 0 : 0)]; break; } }
          if (!at && k > 1) { k--; continue; }
          if (!at) at = [0, 0];
          for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) occ[(at[1] + yy) * b.cols + at[0] + xx] = 1;
          const [w, hh] = sizeOf(G, i, k), j = G.jit;
          pos[i * 2] = b.x + C + at[0] * C + (k * C - w) / 2 + j[i * 3] * (k * C - w) * 0.8;
          pos[i * 2 + 1] = b.y + 1.6 * C + at[1] * C + (k * C - hh) / 2 + j[i * 3 + 1] * (k * C - hh) * 0.8;
          size[i * 2] = w; size[i * 2 + 1] = hh; placed[i] = 1; break;
        }
      });
      boards.push({ x: b.x, y: b.y, w: b.w, h: b.h, n: bi + 1, label: b.cl.name, sub: b.cl.keywords.slice(0, 3).join(', '), count: b.m.length, cluster: b.ci });
    });
    return { pos, size, boards, name: 'I', title: 'Constellation', what: 'by problem: one board to a cluster, each print pinned next to what it is joined to' };
  }

  /* ---------- II · Wanderstrasse: the route each motif travelled, year by year ---------- */
  function layoutWander(G) {
    const { g, N } = G, pos = new Float32Array(N * 2), size = new Float32Array(N * 2), boards = [];
    const Y0 = 2011, Y1 = 2026, ny = Y1 - Y0 + 1, nc = g.clusters.length;
    const cnt = Array.from({ length: nc }, () => new Array(ny).fill(0));
    g.nodes.forEach((n) => cnt[n.cluster][Z.clamp(n.year, Y0, Y1) - Y0]++);
    const kcols = []; for (let y = 0; y < ny; y++) { let m = 0; for (let c = 0; c < nc; c++) m = Math.max(m, cnt[c][y]); kcols.push(Math.max(2, Math.ceil(Math.sqrt(m * 1.6)))); }
    const ord = g.clusters.map((c, i) => i).sort((a, b) => { const fa = cnt[a].findIndex((v) => v > 0), fb = cnt[b].findIndex((v) => v > 0); return fa - fb || g.clusters[b].size - g.clusters[a].size; });
    const cw = 4.4, colX = []; let x = 0; for (let y = 0; y < ny; y++) { colX.push(x); x += kcols[y] * cw + 9; }
    const totalW = x; let yy = 0; const lab = 40;
    ord.forEach((ci, ri) => {
      let rows = 1; for (let y = 0; y < ny; y++) rows = Math.max(rows, Math.ceil(cnt[ci][y] / kcols[y]));
      const rh = rows * 3.6 + 7;
      const fill = new Array(ny).fill(0);
      g.nodes.filter((n) => n.cluster === ci).sort((a, b) => b.weight - a.weight).forEach((n) => {
        const y = Z.clamp(n.year, Y0, Y1) - Y0, k = fill[y]++, cx = k % kcols[y], cy = (k / kcols[y]) | 0, i = n.index;
        pos[i * 2] = lab + colX[y] + 4 + cx * cw; pos[i * 2 + 1] = yy + 3.5 + cy * 3.6; size[i * 2] = 3.6; size[i * 2 + 1] = 2.8;
      });
      boards.push({ x: lab - 2, y: yy, w: totalW + 4, h: rh, n: ri + 1, label: g.clusters[ci].name, sub: '', count: g.clusters[ci].size, cluster: ci, strip: true, cols: colX.map((c, i) => [lab + c, Y0 + i, kcols[i] * cw]) });
      yy += rh + 5;
    });
    return { pos, size, boards, name: 'II', title: 'Wanderstraße', what: 'by year: each motif a strip, left to right from 2011; the empty stretches are its dormancies', years: colX.map((c, i) => [lab + c + kcols[i] * cw / 2, Y0 + i]) };
  }

  /* ---------- III · Descent: by voice ---------- */
  function layoutDescent(G) {
    const { g, N } = G, pos = new Float32Array(N * 2), size = new Float32Array(N * 2), boards = [];
    const cols = 30, cw = 5.6, ch = 4.4; let x = 0;
    const names = { book: 'The books', human: 'Hers', claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
    PROVS.forEach((p, pi) => {
      const m = g.nodes.filter((n) => n.provenance === p).sort((a, b) => (a.cluster - b.cluster) || (a.year - b.year) || (b.weight - a.weight));
      /* each problem starts a fresh band, a finger's gap below the last; inside a band, oldest first */
      let k = 0, y = 12, cur = -1;
      m.forEach((n) => {
        if (n.cluster !== cur) { if (cur >= 0) { y += (k > 0 ? ch : 0) + 2.2; } cur = n.cluster; k = 0; }
        else if (k === cols) { y += ch; k = 0; }
        const i = n.index, [w, hh] = sizeOf(G, i, 1), sc = Math.min(1, (cw - 0.8) / w, (ch - 0.7) / hh);
        pos[i * 2] = x + 6 + k * cw; pos[i * 2 + 1] = y; size[i * 2] = w * sc; size[i * 2 + 1] = hh * sc; k++;
      });
      boards.push({ x, y: 0, w: cols * cw + 12, h: y + ch + 10, n: pi + 1, label: names[p], sub: m.length + ' prints', count: m.length, prov: p });
      x += cols * cw + 12 + 40;
    });
    return { pos, size, boards, name: 'III', title: 'Descent', what: 'by voice: the books, hers, and the three agents in their own columns, banded by problem and year' };
  }

  /* ---------- GL ---------- */
  const VS_PRINT = `#version 300 es
  precision highp float;
  layout(location=0) in vec2 corner;
  layout(location=1) in vec2 p0; layout(location=2) in vec2 p1;
  layout(location=3) in vec2 s0; layout(location=4) in vec2 s1;
  layout(location=5) in vec4 info;      // prov, type, seed, delay
  layout(location=6) in float lit;
  layout(location=7) in float photo;
  uniform vec2 u_cam; uniform float u_scale; uniform vec2 u_res; uniform float u_t;
  out vec2 v_uv; out vec4 v_info; out float v_lit; out vec2 v_px; out vec2 v_scr; out float v_photo; flat out int v_id;
  void main(){
    float d = info.w;
    float k = smoothstep(d * .55, d * .55 + .45, u_t);
    vec2 p = mix(p0, p1, k), s = mix(s0, s1, k);
    float lift = sin(k * 3.14159) * .9;            // a print lifted while it is re-pinned
    vec2 m = vec2(.6) + lift;                      // room for the shadow
    vec2 w = p - m * .5 + corner * (s + m);
    v_uv = (corner * (s + m) - m * .5) / s;
    vec2 sc = (w - u_cam) * u_scale + u_res * .5;
    v_scr = sc / u_res;
    gl_Position = vec4(sc.x / u_res.x * 2. - 1., 1. - sc.y / u_res.y * 2., 0., 1.);
    v_info = info; v_lit = lit; v_px = s * u_scale; v_photo = photo; v_id = gl_InstanceID;
  }`;
  const FS_PRINT = `#version 300 es
  precision highp float;
  in vec2 v_uv; in vec4 v_info; in float v_lit; in vec2 v_px; in vec2 v_scr; in float v_photo; flat in int v_id;
  uniform float u_time; uniform float u_grain; uniform vec2 u_lamp; uniform float u_day; uniform float u_ready;
  uniform sampler2D u_lines; uniform sampler2D u_photos; uniform float u_amb;
  out vec4 o;
  float lineLen(int r){ ivec2 c = ivec2((v_id % 256) * 4 + r / 4, v_id / 256); vec4 t = texelFetch(u_lines, c, 0); int k = r % 4; return k == 0 ? t.r : k == 1 ? t.g : k == 2 ? t.b : t.a; }
  float nLines(){ return floor(lineLen(15) * 255. + .5); }
  // the real lineation of a record: twelve rows to the print; a two-line note and a Melville paragraph differ
  float hq(float x){ return fract(sin(x * 91.17) * 43758.5453); }
  float realBars(vec2 uv, float px, float n){
    float rows = 12., r = uv.y * rows, ri = floor(r), f = fract(r);
    float len = ri < n && ri >= 0. ? lineLen(int(ri)) : 0.;
    float ink = smoothstep(.2, .32, f) * (1. - smoothstep(.62, .74, f)) * step(uv.x, len) * step(0., uv.x);
    /* close to, the bar breaks into words and letters: 34 characters to the measure, a space about every sixth */
    float near = clamp((px / rows - 12.) / 10., 0., 1.);
    float cx = uv.x * 34., ch = floor(cx), sp = step(.83, hq(ch * 1.7 + ri * 13.1 + float(v_id) * .37));
    float xh = smoothstep(.36, .42, f) * (1. - smoothstep(.62, .68, f));
    float asc = step(.72, hq(ch * 3.1 + ri)) * smoothstep(.22, .28, f) * (1. - smoothstep(.62, .68, f)) * step(.3, fract(cx)) * step(fract(cx), .55);
    float glyph = max(xh * (.55 + .45 * step(.25, fract(cx * 2.3 + hq(ch)))) * step(.08, fract(cx)) * step(fract(cx), .92), asc);
    float word = glyph * (1. - sp) * step(uv.x, len) * step(0., uv.x) * .82;
    ink = mix(ink, word, near);
    float avg = .42 * len;
    return mix(avg, ink, clamp((px / rows - 1.4) / 2.5, 0., 1.));
  }
  vec3 photoAt(vec2 iu){ float k = v_photo; vec2 cell = vec2(mod(k, ${SC}.), floor(k / ${SC}.)); vec2 tuv = (cell + clamp(iu, .002, .998)) * vec2(1. / ${SC}., 1. / 8.); vec3 c = texture(u_photos, tuv).rgb; return clamp((c - .52) * 1.45 + .5, 0., 1.); }
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float h1(float x){ return fract(sin(x * 91.17) * 43758.5453); }
  // lines of text seen as bars (the silhouette of a page); aa by pixel size
  float bars(vec2 uv, float rows, float seed, float px){
    float r = uv.y * rows, ri = floor(r), f = fract(r);
    float len = .55 + .45 * h1(ri + seed * 13.);
    if (ri == 0. && h1(seed) > .5) len *= .5;
    float ink = smoothstep(.18, .3, f) * (1. - smoothstep(.62, .74, f)) * step(uv.x, len);
    float avg = .44 * (.78);
    return mix(avg, ink, clamp((px / rows - 1.6) / 3., 0., 1.));
  }
  void main(){
    vec2 uv = v_uv; float prov = v_info.x, ty = v_info.y, seed = v_info.z;
    float inside = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);
    if (inside < .5) {                                    // the shadow of the print on the cloth
      vec2 q = uv - vec2(.04, .07); float sh = step(0., q.x) * step(q.x, 1.) * step(0., q.y) * step(q.y, 1.);
      if (sh < .5) discard; o = vec4(0., 0., 0., .5 * mix(.35, 1., v_lit)); return;
    }
    float px = min(v_px.x, v_px.y);
    float aspect = v_px.x / max(v_px.y, .001);
    vec3 col; float g = 0.;
    // the silver tone of this print
    float tone = .62 + .22 * h1(seed * 7.);
    if (prov < .5) {                                     // the book: matted positive
      float mb = .11; vec2 a = vec2(mb / aspect, mb);
      bool mat = uv.x < a.x || uv.x > 1. - a.x || uv.y < a.y || uv.y > 1. - a.y * 1.25;
      if (mat) col = vec3(.84, .8, .72);
      else {
        vec2 iu = (uv - a) / (1. - a * vec2(2., 2.25));
        float base = tone + .12 * (1. - length(iu - .5));
        if (ty < .5) {                                   // a work: spines on a shelf
          float sx = iu.x * 7., si = floor(sx);
          float v = .25 + .6 * h1(si + seed * 31.); float edge = smoothstep(0., .08, fract(sx)) * (1. - smoothstep(.92, 1., fract(sx)));
          float hgt = .55 + .4 * h1(si * 3. + seed);
          col = vec3(mix(.08, v * edge, step(1. - hgt, iu.y)));
        } else if (ty > 6.5 && ty < 7.5) {               // a motif: one word, enlarged until the grain shows
          float b = smoothstep(.3, .36, iu.y) * (1. - smoothstep(.66, .72, iu.y)) * step(.08, iu.x) * step(iu.x, .84);
          col = vec3(mix(base, .1, b * .9));
        } else if (ty > .5 && ty < 1.5) {                // an author: a portrait in a cartouche
          float r = length((iu - vec2(.5, .44)) * vec2(1., .82));
          col = vec3(mix(.82, .2 + .2 * h1(seed), smoothstep(.3, .27, r)));
        } else {
          float nl = nLines();
          float inkv = nl > 0. ? realBars(iu * vec2(1.04, 1.) - vec2(.02, 0.), v_px.y * .75, nl) : bars(iu, 7. + floor(h1(seed * 3.) * 4.), seed, v_px.y * .75);
          col = vec3(base - inkv * .55);
        }
        if (v_photo >= 0. && u_ready > .5) col = photoAt(iu);
      }
    } else if (prov < 1.5) {                             // hers: bare buff, graphite and ink
      vec3 paper = ty > 3.5 && ty < 4.5 ? vec3(.86, .82, .7) : vec3(.88, .82, .66);
      if (ty > 3.5 && ty < 4.5 && h1(seed * 5.) < .22) { // a photograph she kept: a horizon
        float hz = .45 + .15 * h1(seed * 9.); vec2 iu = uv;
        float sky = .7 + .2 * iu.y; float sea = .35 - (iu.y - hz) * .4;
        col = vec3(iu.y < hz ? sky : sea) * vec3(1., .98, .94);
        col = mix(vec3(.92, .9, .86), col, step(.06, uv.x) * step(uv.x, .94) * step(.07, uv.y) * step(uv.y, .82));
      } else if (ty > 4.5 && ty < 5.5) {                 // a scene: her typescript
        float inkv = bars(vec2((uv.x - .1) / .82, (uv.y - .14) / .76), 9., seed, v_px.y * .76);
        float inside2 = step(.1, uv.x) * step(.14, uv.y) * step(uv.y, .9);
        col = paper - inkv * inside2 * .5;
      } else {
        float wob = sin(uv.x * 13. + seed * 40. + floor(uv.y * 8.)) * .0045;
        float nl = nLines(); vec2 iu = vec2((uv.x - .09) / .84, (uv.y + wob - .12) / .78);
        float inkv = nl > 0. ? realBars(iu, v_px.y * .78, nl) : bars(iu, 6. + floor(h1(seed) * 3.), seed, v_px.y * .78);
        float inside2 = step(.09, uv.x) * step(.12, uv.y) * step(uv.y, .9);
        col = paper - inkv * inside2 * vec3(.5, .52, .56);
      }
      if (v_photo >= 0. && u_ready > .5) { vec2 iu = (uv - vec2(.045, .06)) / vec2(.91, .88); bool b = iu.x < 0. || iu.x > 1. || iu.y < 0. || iu.y > 1.; col = b ? vec3(.93, .91, .86) : photoAt(iu) * vec3(1., .97, .9); }
    } else {                                             // an agent: a negative, always
      // notch codes cut in the top edge, readable by touch: V, two squares, three half-rounds
      vec2 q = vec2(uv.x * aspect, uv.y);                // units of print height
      float cut = 0.;
      if (prov < 2.5) { float c = .2; cut = step(abs(q.x - c), .09 - q.y * .9) * step(q.y, .1); }
      else if (prov < 3.5) { cut = (step(abs(q.x - .14), .045) + step(abs(q.x - .26), .045)) * step(q.y, .1); }
      else { for (int i = 0; i < 3; i++) { vec2 c = vec2(.13 + float(i) * .12, 0.); cut += step(length((q - c) * vec2(1., 1.)), .05); } }
      if (cut > .5 && px > 9.) discard;
      vec3 tint = prov < 2.5 ? vec3(.86, .84, .89) : prov < 3.5 ? vec3(.8, .87, .9) : vec3(.9, .85, .71);
      float rb = .13;
      if (ty > 8.5) {                                     // a discovery: a panel within the print
        vec2 iu = (uv - vec2(.08, .18)) / vec2(.84, .72);
        float r = 0.; for (int i = 0; i < 4; i++) { float fi = float(i); vec2 c = vec2(h1(seed + fi), h1(seed * 2. + fi)) * .7 + .1; vec2 s = vec2(.14 + .1 * h1(fi + seed * 4.), .14); r += step(abs(iu.x - c.x), s.x) * step(abs(iu.y - c.y), s.y); }
        col = mix(vec3(.05), tint * .8, clamp(r, 0., 1.) * step(0., iu.x) * step(iu.x, 1.) * step(0., iu.y) * step(iu.y, 1.));
      } else {
        float nl = nLines(); vec2 iu = vec2((uv.x - .08) / .86, (uv.y - rb - .05) / .76);
        float inkv = nl > 0. ? realBars(iu, v_px.y * .76, nl) : bars(iu, 6. + floor(h1(seed) * 3.), seed, v_px.y * .76);
        float inside2 = step(.08, uv.x) * step(rb + .05, uv.y) * step(uv.y, .9);
        col = vec3(.035) + tint * inkv * inside2 * .78;
        col += tint * .12 * step(uv.y, rb) * step(.5, fract(uv.x * aspect * 9.)) * step(.04, uv.y) * step(uv.y, .08);   // edge printing
        if (v_photo >= 0. && u_ready > .5) { vec2 pu = (uv - vec2(.05, rb + .03)) / vec2(.9, .97 - rb - .03); if (pu.x > 0. && pu.x < 1. && pu.y > 0. && pu.y < 1.) col = (1. - photoAt(pu)) * tint * .92 + .02; }
      }
    }
    // a grown print (made by the generator, no record behind it) is a soft grey proof
    if (v_info.z > 19.5) { float l = dot(col, vec3(.333)); col = mix(vec3(l), col, .4) * .62 + .07; }
    // the latent state: everything not held fades to unexposed grey, still visible in the room
    vec3 latent = mix(vec3(.15 + u_amb * .04), vec3(.22 + u_amb * .04), dot(col, vec3(.33)));
    col = mix(latent, col, v_lit);
    // grain (decoration, declared): moves only when the room is allowed to
    g = (hash(gl_FragCoord.xy + floor(u_time * 24.) * u_grain) - .5) * .09;
    col += g * (.4 + col);
    // the lamp: a falloff, never a glow
    float L = 1. - .42 * smoothstep(.18, .95, length((v_scr - u_lamp) * vec2(1.4, 1.)));
    col *= mix(L, 1., u_day * .7);
    o = vec4(col, 1.);
  }`;
  const VS_BOARD = `#version 300 es
  precision highp float;
  layout(location=0) in vec2 corner; layout(location=1) in vec4 rect; layout(location=2) in float light;
  uniform vec2 u_cam; uniform float u_scale; uniform vec2 u_res;
  out vec2 v_w; out vec2 v_scr; out vec2 v_uv; out vec2 v_px; out float v_light;
  void main(){
    vec2 w = rect.xy + corner * rect.zw; v_w = w; v_uv = corner; v_px = rect.zw * u_scale; v_light = light;
    vec2 sc = (w - u_cam) * u_scale + u_res * .5; v_scr = sc / u_res;
    gl_Position = vec4(sc.x / u_res.x * 2. - 1., 1. - sc.y / u_res.y * 2., 0., 1.);
  }`;
  const FS_BOARD = `#version 300 es
  precision highp float;
  in vec2 v_w; in vec2 v_scr; in vec2 v_uv; in vec2 v_px; in float v_light;
  uniform float u_scale; uniform float u_alpha; uniform float u_amb; uniform vec2 u_lamp; uniform float u_day; uniform float u_time; uniform float u_grain;
  out vec4 o;
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  void main(){
    // hessian: a plain weave, faded out when it would alias
    vec2 t = v_w * 2.2; vec2 f = fract(t); vec2 i = floor(t);
    float over = mod(i.x + i.y, 2.);
    float th = over > .5 ? sin(f.x * 3.14159) * (.5 + .5 * sin(f.y * 3.14159)) : sin(f.y * 3.14159) * (.5 + .5 * sin(f.x * 3.14159));
    float slub = hash(vec2(i.x, 0.)) * .4 + hash(vec2(0., i.y)) * .4;
    float weave = mix(.5, th * (.7 + slub), clamp((u_scale * .45 - 1.) / 3., 0., 1.));
    vec3 cloth = u_day > .5 ? vec3(.8, .78, .74) - weave * .08 : vec3(.072, .069, .062) + weave * .05 + u_amb * .012;
    cloth += vec3(.26, .225, .17) * v_light * (1. - .6 * length(v_uv - .5));            // a board lit by how much it is related to the one held
    // the edge of the board: a batten
    vec2 e = min(v_uv, 1. - v_uv) * v_px; float edge = min(e.x, e.y);
    cloth = mix(u_day > .5 ? vec3(.55, .52, .46) : vec3(.15, .14, .125) + vec3(.35, .32, .26) * v_light, cloth, smoothstep(1., 2.5, edge));
    float L = 1. - .45 * smoothstep(.18, .95, length((v_scr - u_lamp) * vec2(1.4, 1.)));
    cloth *= mix(L, 1., u_day * .7);
    cloth += (hash(gl_FragCoord.xy + floor(u_time * 24.) * u_grain) - .5) * .02;
    o = vec4(cloth, u_alpha);
  }`;
  function sh(gl, type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  function prog(gl, vs, fs) { const p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } return { p, u }; }

  /* ---------- the view ---------- */
  Z.views.graph = (view, r) => {
    const n0 = Z.clamp(parseInt(r.q.n, 10) || 5000, 500, 20000), G = build(n0), { g, t, N } = G;
    const root = h('.atlas'), canvas = h('canvas.gl'), labels = h('.labels'), hud = h('.ahud'), card = h('.acard'), slip = h('.honesty'), cap = h('.acap');
    root.append(canvas, labels, h('.ascrim'), hud, card, slip, cap); view.append(root);
    if (r.q.hud === '0') root.classList.add('nohud');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: false });
    if (!gl) { root.append(h('p.furn', 'WebGL2 is not available here.')); return {}; }
    const P = prog(gl, VS_PRINT, FS_PRINT), B = prog(gl, VS_BOARD, FS_BOARD);
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    /* prints */
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const buf = (loc, n, data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, 1); return b; };
    let arr = ['I', 'II', 'III'].includes(r.q.arr) ? r.q.arr : 'I', L = G.layouts[arr];
    const bP0 = buf(1, 2, L.pos, gl.DYNAMIC_DRAW), bP1 = buf(2, 2, L.pos, gl.DYNAMIC_DRAW), bS0 = buf(3, 2, L.size, gl.DYNAMIC_DRAW), bS1 = buf(4, 2, L.size, gl.DYNAMIC_DRAW);
    const info = new Float32Array(N * 4); for (let i = 0; i < N; i++) { info[i * 4] = PROVS.indexOf(g.nodes[i].provenance); info[i * 4 + 1] = TYPES.indexOf(g.nodes[i].type); info[i * 4 + 2] = G.jit[i * 3 + 2] * 10 + (g.nodes[i].ref ? 0 : 20); info[i * 4 + 3] = 0; }
    const bInfo = buf(5, 4, info, gl.DYNAMIC_DRAW);
    const lit = new Float32Array(N).fill(1), litT = new Float32Array(N).fill(1), bLit = buf(6, 1, lit, gl.DYNAMIC_DRAW);
    const ph = new Float32Array(N).fill(-1), bPh = buf(7, 1, ph, gl.DYNAMIC_DRAW);
    /* the true lineation of every real record, 16 bytes a print, 256 prints to a row */
    const linesTex = gl.createTexture(), LH = Math.ceil(N / 256), lineData = new Uint8Array(1024 * LH * 4); lineData.set(G.lines);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, linesTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1024, LH, 0, gl.RGBA, gl.UNSIGNED_BYTE, lineData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    /* the photographs, developed one at a time after arrival, into one sheet */
    const photoTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, photoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, SW * SC, SHh * 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    let phNext = 0, phDirty = false; const phCanvas = document.createElement('canvas'); phCanvas.width = SW; phCanvas.height = SHh; const phx = phCanvas.getContext('2d');
    G.phDone = G.phDone || [];
    function developPhotos(budget) {
      const t0 = performance.now();
      while (phNext < G.PH.length && performance.now() - t0 < budget) {
        const k = phNext++; let c = G.phDone[k]; if (!c) { c = makePhoto(G, k); G.phDone[k] = c || false; }
        if (c) { phx.fillStyle = '#ddd'; phx.fillRect(0, 0, SW, SHh); const sc = Math.max(SW / c.width, SHh / c.height), w = c.width * sc, hh = c.height * sc; phx.drawImage(c, (SW - w) / 2, (SHh - hh) / 2, w, hh);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, photoTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, (k % SC) * SW, ((k / SC) | 0) * SHh, gl.RGBA, gl.UNSIGNED_BYTE, phCanvas);
          ph[G.PH[k].i] = k; phDirty = true; }
      }
      if (phDirty) { gl.bindTexture(gl.TEXTURE_2D, photoTex); gl.generateMipmap(gl.TEXTURE_2D); gl.bindBuffer(gl.ARRAY_BUFFER, bPh); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ph); phDirty = false; }
    }
    /* boards */
    const bvao = gl.createVertexArray(); gl.bindVertexArray(bvao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const bRect = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bRect); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 20, 0); gl.vertexAttribDivisor(1, 1); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16); gl.vertexAttribDivisor(2, 1);
    let boardsOld = null, boardsNew = L.boards;
    const NC = g.clusters.length, boardLight = new Float32Array(NC), boardLightT = new Float32Array(NC), boardCount = new Uint32Array(NC); let hoverBoard = -1;
    const rectsOf = (bs) => { const a = new Float32Array(bs.length * 5); bs.forEach((b, i) => { a[i * 5] = b.x; a[i * 5 + 1] = b.y; a[i * 5 + 2] = b.w; a[i * 5 + 3] = b.h; a[i * 5 + 4] = b.cluster != null ? boardLight[b.cluster] : 0; }); return a; };
    gl.bindVertexArray(null);

    /* camera: inertial */
    const cam = { x: 0, y: 0, s: 1, tx: 0, ty: 0, ts: 1, vx: 0, vy: 0 };
    const bounds = (Lx) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; Lx.boards.forEach((b) => { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }); return { x0, y0, x1, y1 }; };
    let W = 0, H = 0, dpr = 1;
    function fitCam(instant) { const b = bounds(L), top = 150, bot = 24, s = Math.min((W - 60) / (b.x1 - b.x0), (H - top - bot) / (b.y1 - b.y0 + 12)); cam.tx = (b.x0 + b.x1) / 2; cam.ty = (b.y0 + b.y1) / 2 - 6 - (top - bot) / 2 / s; cam.ts = s; if (instant) { cam.x = cam.tx; cam.y = cam.ty; cam.s = cam.ts; } }
    function resize() { const rr = root.getBoundingClientRect(), z = Z.zoom || 1; W = rr.width / z * z; H = rr.height; dpr = Math.min(2, window.devicePixelRatio || 1); W = root.clientWidth; H = root.clientHeight; canvas.width = Math.round(W * dpr * (Z.zoom || 1)); canvas.height = Math.round(H * dpr * (Z.zoom || 1)); }
    resize(); fitCam(true);

    /* state */
    let tr = { t: 1, from: null }, held = -1, hover = -1, ambient = !!r.q.ambient, still = false, time = 0, lamp = [0.46, 0.44], lampT = 0;
    const room = Z.state.lamp === 'day' ? 1 : 0;
    /* spatial hash for picking */
    let grid = null; const GS = 12;
    function buildGrid() { grid = new Map(); const p = L.pos, s = L.size; for (let i = 0; i < N; i++) { const x0 = Math.floor(p[i * 2] / GS), y0 = Math.floor(p[i * 2 + 1] / GS), x1 = Math.floor((p[i * 2] + s[i * 2]) / GS), y1 = Math.floor((p[i * 2 + 1] + s[i * 2 + 1]) / GS); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = x + ',' + y; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); } } }
    buildGrid();
    const toWorld = (sx, sy) => [(sx - W / 2) / cam.s + cam.x, (sy - H / 2) / cam.s + cam.y];
    function pick(sx, sy) { if (tr.t < 1) return -1; const [wx, wy] = toWorld(sx, sy), c = grid.get(Math.floor(wx / GS) + ',' + Math.floor(wy / GS)) || []; const p = L.pos, s = L.size; let best = -1, ba = 1e9; for (const i of c) { if (wx >= p[i * 2] && wx <= p[i * 2] + s[i * 2] && wy >= p[i * 2 + 1] && wy <= p[i * 2 + 1] + s[i * 2 + 1]) { const a = s[i * 2] * s[i * 2 + 1]; if (a < ba) { ba = a; best = i; } } } return best; }

    /* holding a print: exactly its real neighbours stay developed */
    let rels = [];
    function hold(i, fly) {
      held = i; rels = [];
      if (i < 0) { litT.fill(1); card.classList.remove('on'); lightBoards(null); where(); return; }
      litT.fill(0); litT[i] = 1;
      nb(G, i).forEach(([j, e]) => { const kind = KINDS[t.edgeKind[e]], conf = t.edgeConfidence[e], prov = PROVS[t.edgeProvenance[e]]; rels.push({ j, kind, conf, prov, st: (kind === 'inferred' ? conf : 1.2) + g.nodes[j].weight + (g.nodes[j].ref ? 0.3 : 0) }); });
      rels.sort((a, b) => b.st - a.st);
      /* a hub keeps its forty strongest developed; the rest stay half-lit, and the card lists them */
      rels.forEach((x, k) => { litT[x.j] = Math.max(litT[x.j], k < CAP ? (x.kind === 'inferred' ? 0.3 + 0.7 * x.conf : 1) : 0.4); });
      lightBoards(rels.map((x) => g.nodes[x.j].cluster), g.nodes[i].cluster);
      drawCard(); where();
      if (fly) { cam.tx = L.pos[i * 2] + L.size[i * 2] / 2; cam.ty = L.pos[i * 2 + 1] + L.size[i * 2 + 1] / 2; cam.ts = Math.max(cam.ts, 3.2); }
    }
    const CAP = 40;
    /* the counts between boards are never drawn: the boards a held print is joined to are lit, in proportion */
    function lightBoards(cls, own) {
      boardLightT.fill(0); boardCount.fill(0);
      if (cls) cls.forEach((c) => { if (c !== own) boardCount[c]++; });
      else if (hoverBoard >= 0) for (let c = 0; c < NC; c++) if (c !== hoverBoard) boardCount[c] = G.pair[hoverBoard * NC + c];
      let mx = 0; for (let c = 0; c < NC; c++) mx = Math.max(mx, boardCount[c]);
      if (mx) for (let c = 0; c < NC; c++) if (boardCount[c]) boardLightT[c] = 0.18 + 0.82 * Math.sqrt(boardCount[c] / mx);
    }
    /* every print answers Enter: a grown one by its nearest real neighbour */
    function answerFor(i) {
      const n = g.nodes[i], ro = routeFor(n.ref); if (ro) return { route: ro, j: i };
      const near = nb(G, i).map(([j, e]) => [j, (KINDS[t.edgeKind[e]] === 'inferred' ? t.edgeConfidence[e] : 1.2) + g.nodes[j].weight]).sort((a, b) => b[1] - a[1]);
      for (const [j] of near) { const r2 = routeFor(g.nodes[j].ref); if (r2) return { route: r2, j, via: true }; }
      let best = -1; for (let k = 0; k < N; k++) if (g.nodes[k].cluster === n.cluster && g.nodes[k].ref && routeFor(g.nodes[k].ref) && (best < 0 || g.nodes[k].weight > g.nodes[best].weight)) best = k;
      return best >= 0 ? { route: routeFor(g.nodes[best].ref), j: best, via: true } : null;
    }
    /* leaving: the camera falls into the print, and the print becomes the leaf on the table */
    let falling = false;
    function fall(i) {
      const a = answerFor(i); if (!a || falling) return;
      if (reduced) { Z.go(a.route); return; }
      falling = true; const j = a.j, pw = L.size[j * 2], phh = L.size[j * 2 + 1];
      cam.tx = L.pos[j * 2] + pw / 2; cam.ty = L.pos[j * 2 + 1] + phh / 2; cam.ts = Math.min(W / pw, H / phh) * 1.15; fallUntil = performance.now() + 640;
      card.classList.remove('on'); root.classList.add('falling');
      setTimeout(() => { if (/^reader\//.test(a.route)) Z.carry = { spine: 'atlas', rect: { left: 0, top: 0, width: innerWidth, height: innerHeight }, html: '<div class="carry-print"></div>', t: performance.now() }; Z.go(a.route); }, 600);
    }
    let fallUntil = 0, riseUntil = 0;
    function routeFor(ref) {
      if (!ref) return null; const ty = A.typeOf(ref), e = A.entry(ref); if (!e) return null;
      if (ty === 'block' || ty === 'footnote') return `reader/${e.parent}?at=${ref}`; if (ty === 'text') return 'reader/' + ref; if (ty === 'chapter') return 'studio/' + ref;
      if (ty === 'memory') return 'human-memory/' + ref; if (ty === 'discovery') return 'discovery/' + ref; if (ty === 'work') { const w = A.get(ref); return 'reader/' + ((w && w.anchorTexts && w.anchorTexts[0]) || ref); } if (ty === 'passage') return 'reader/' + ref;
      if (ty === 'hypothesis' || ty === 'interpretation') return `agent-memory/${e.item.agent}/${ref}`; if (ty === 'manuscript') return 'studio/' + A.get(ref).chapters[0].id; return null;
    }
    function drawCard() {
      const n = g.nodes[held], ag = Z.AGENTS[n.provenance], route = routeFor(n.ref);
      const by = {}; rels.forEach((x) => { (by[x.kind] = by[x.kind] || []).push(x); });
      const dest = {}; rels.forEach((x) => { const c = g.nodes[x.j].cluster; dest[c] = (dest[c] || 0) + 1; });
      const destLine = Object.entries(dest).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, v]) => `<span><b>${v}</b> ${esc(g.clusters[c].name)}</span>`).join('');
      const rest = rels.length > CAP ? `<p class="rest"><b>${CAP}</b> strongest developed; <b>${rels.length - CAP}</b> more stay half-lit: ${rels.slice(CAP, CAP + 6).map((x) => esc(g.nodes[x.j].label)).join(' · ')}${rels.length > CAP + 6 ? ' …' : ''}</p>` : '';
      const ans = n.ref ? null : answerFor(held);
      const kindLine = Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([k, v]) => `<span><b>${v.length}</b> ${k}</span>`).join('');
      const head = ag ? `<div class="frebate">${Z.notch(n.provenance)}<b>${ag.name}</b>${n.type}<span class="sp"></span>${n.year}</div>` : `<span class="typed d">${n.provenance === 'book' ? 'the book' : 'hers'} · ${n.type} · ${n.year}</span>`;
      card.className = 'acard on ' + (ag ? 'film' : n.provenance === 'book' ? 'print matted' : 'bare'); if (ag) card.dataset.agent = n.provenance; else delete card.dataset.agent;
      card.innerHTML = `${ag ? '' : '<i class="pinhead"></i>'}${head}<h3>${esc(n.label)}</h3><p class="cl">Board ${(L.boards.find((b) => b.cluster === n.cluster) || {}).n || ''} · ${esc(g.clusters[n.cluster].name)}${n.ref ? '' : ' · <i>grown</i>'}</p><p class="ks">${kindLine || 'joined to nothing'}</p>${destLine ? `<p class="ks dest"><span class="lbl">lit boards</span>${destLine}</p>` : ''}${rest}${n.ref ? '' : `<p class="grown">A grown print: no page stands behind it.${ans ? ` Enter opens its nearest real neighbour, <i>${esc(g.nodes[ans.j].label)}</i>.` : ''}</p>`}${route || ans ? `<button class="open"><kbd>⏎</kbd>${route ? 'fall into it' : 'open the neighbour'}</button>` : ''}<button class="rel"><kbd>Esc</kbd>let go</button>`;
      const o = Z.$('.open', card); if (o) o.onclick = () => fall(held);
      Z.$('.rel', card).onclick = () => hold(-1);
    }

    /* re-pinning to another arrangement */
    function setArr(a) {
      if (a === arr || tr.t < 1) return; const from = L; arr = a; L = G.layouts[a];
      gl.bindBuffer(gl.ARRAY_BUFFER, bP0); gl.bufferData(gl.ARRAY_BUFFER, from.pos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bS0); gl.bufferData(gl.ARRAY_BUFFER, from.size, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bP1); gl.bufferData(gl.ARRAY_BUFFER, L.pos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bS1); gl.bufferData(gl.ARRAY_BUFFER, L.size, gl.DYNAMIC_DRAW);
      /* each print is unpinned at its own moment: by its position along the wall it is leaving */
      const b = bounds(from); for (let i = 0; i < N; i++) info[i * 4 + 3] = Z.clamp((from.pos[i * 2] - b.x0) / (b.x1 - b.x0) * 0.75 + G.jit[i * 3 + 2] * 0.25, 0, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, bInfo); gl.bufferData(gl.ARRAY_BUFFER, info, gl.DYNAMIC_DRAW);
      boardsOld = from.boards; boardsNew = L.boards; tr = { t: 0, start: performance.now(), dur: 2600 };
      fitCam(false); buildGrid(); drawHud(); where(); if (held >= 0) hold(held);
      history.replaceState(null, '', '#graph' + (a !== 'I' ? '?arr=' + a : ''));
    }

    /* the HUD: arrangement, the honesty slip */
    function drawHud() {
      hud.innerHTML = `<div class="tn"><span class="furn">Tafel</span><span class="num">A</span><span class="furn sub">the atlas entire<br>${N.toLocaleString('en-GB')} prints · ${g.clusters.length} boards<br>${g.edges.length.toLocaleString('en-GB')} relations, none drawn</span></div>` +
        `<div class="arrs">${Object.values(G.layouts).map((x, i) => `<button data-a="${x.name}" class="${x.name === arr ? 'on' : ''}"><kbd>${i + 1}</kbd><b>${x.name}</b> ${x.title}</button>`).join('')}<p class="what typed">${esc(L.what)}</p></div>` +
        `<div class="mode"><button data-k="o"><kbd>O</kbd>ambient</button><button data-k="."><kbd>.</kbd>${still ? 'let the room move' : 'still the room'}</button><button data-k="0"><kbd>0</kbd>the whole wall</button></div>`;
      Z.$$('.arrs button', hud).forEach((b) => (b.onclick = () => setArr(b.dataset.a)));
      Z.$$('.mode button', hud).forEach((b) => (b.onclick = () => key(b.dataset.k)));
    }
    slip.innerHTML = `<i class="pinhead"></i><span class="d typed">the honesty rule · typed 14 XII 2026 · I.V.</span><p>No line is ever drawn: a relation is light and distance only, a sharp print is a real record and a soft grey proof was grown.</p><div class="two"><div><span class="furn">The room — decoration</span><span>the grain</span><span>the lamp’s slow drift</span><span>the lift of a print being re-pinned</span><span class="k"><kbd>.</kbd> stills all of it</span></div><div><span class="furn">The archive — relation</span><span>where a print is pinned</span><span>what stays developed when one is held</span><span>a lit board: how many relations run to it</span><span>film: an agent’s; thinner when less sure</span><span>a mat: the book’s · bare buff: hers</span></div></div>`;
    function where() { const n = held >= 0 ? g.nodes[held] : null; Z.setRebate(`Tafel <b>A</b> · the atlas entire · arrangement <b>${arr}</b> ${L.title}${n ? ` · holding <b>${esc(n.label)}</b> · ${rels.length} neighbours developed` : ''}${ambient ? ' · <i>ambient</i>' : ''}${still ? ' · room stilled' : ''}`); }
    drawHud(); where();

    /* labels: semantic zoom */
    const pool = []; let used = 0;
    const lab = (cls) => { let e = pool[used]; if (!e) { e = h('div'); labels.append(e); pool.push(e); } used++; e.className = cls; e.style.display = ''; return e; };
    function drawLabels() {
      used = 0; const s = cam.s, sx = (x) => (x - cam.x) * s + W / 2, sy = (y) => (y - cam.y) * s + H / 2;
      const bs = tr.t < 1 ? [] : L.boards;
      bs.forEach((b) => {
        const x = sx(b.x), y = sy(b.y); if (x > W || y > H || x + b.w * s < 0 || y + b.h * s < -60 || b.w * s < 70) return;
        const e = lab('blab' + (b.strip ? ' strip' : '')); e.style.transform = `translate(${x}px, ${y}px)`; e.style.maxWidth = b.strip ? '' : (b.w * s + 22) + 'px';
        const big = s < 1.4;
        e.innerHTML = b.strip ? `<span class="n typed">${b.n}</span><span class="t">${esc(b.label)}</span>` : `<span class="n typed">${b.n}</span><span class="t">${esc(b.label)}</span>${big && b.sub && b.w * s > 330 ? `<span class="s">${esc(b.sub)}</span>` : ''}`;
        e.style.fontSize = (b.strip ? Z.clamp(s * 3.2, 13, 16) : Z.clamp(s * 9, 15, 30)) + 'px';
        if (b.cluster != null && boardCount[b.cluster] && tr.t >= 1) { const c = lab('bcnt'); c.textContent = boardCount[b.cluster] + (boardCount[b.cluster] === 1 ? ' relation' : ' relations'); c.style.transform = `translate(${x + b.w * s}px, ${y + b.h * s}px) translate(-100%, -100%) rotate(.8deg)`; }
      });
      if (arr === 'II' && tr.t >= 1 && L.years) L.years.forEach(([x, y]) => { const e = lab('ylab typed'); e.textContent = y; e.style.transform = `translate(${sx(x)}px, ${Math.max(6, sy(-4))}px)`; });
      /* prints */
      const tier = s < 1.6 ? 0 : s < 4.2 ? 1 : 2, cap = tier === 0 ? 0 : tier === 1 ? 70 : 200;
      const want = [];
      if (held >= 0) { want.push([held, 'held']); rels.slice().sort((a, b) => g.nodes[b.j].weight - g.nodes[a.j].weight).slice(0, 26).forEach((x) => want.push([x.j, 'rel', x])); }
      if (cap && tr.t >= 1) {
        const [wx0, wy0] = toWorld(0, 0), [wx1, wy1] = toWorld(W, H), cand = [];
        for (let gy = Math.floor(wy0 / GS); gy <= Math.floor(wy1 / GS); gy++) for (let gx = Math.floor(wx0 / GS); gx <= Math.floor(wx1 / GS); gx++) { const c = grid.get(gx + ',' + gy); if (c) for (const i of c) cand.push(i); }
        const uniq = [...new Set(cand)].filter((i) => tier === 2 || g.nodes[i].weight > 0.42 || g.nodes[i].type === 'motif').sort((a, b) => g.nodes[b].weight - g.nodes[a].weight).slice(0, cap);
        uniq.forEach((i) => { if (held < 0 || litT[i] > 0) want.push([i, 'n']); });
      }
      const seen = new Set(), boxes = [];
      want.forEach(([i, k, rel]) => {
        if (seen.has(i)) return; seen.add(i);
        const p = tr.t < 1 ? null : L.pos; if (!p) return; const x = sx(p[i * 2]), y = sy(p[i * 2 + 1] + L.size[i * 2 + 1]);
        if (x < -200 || x > W + 20 || y < -20 || y > H + 30) return;
        if (k === 'n' && L.size[i * 2] * s < 90) return;
        const n = g.nodes[i], bw = Math.min(k === 'held' ? 320 : Math.max(90, L.size[i * 2] * s + 40), n.label.length * (k === 'held' ? 10 : 7.5)), bh = rel ? 44 : 34;
        if (k !== 'held' && boxes.some((b) => x < b[0] + b[2] && x + bw > b[0] && y < b[1] + b[3] && y + bh > b[1])) return; boxes.push([x, y, bw, bh]);
        const e = lab('nlab ' + k + ' p-' + n.provenance); e.style.fontSize = '';
        e.style.transform = `translate(${x}px, ${y + 3}px)`; e.style.maxWidth = (k === 'held' ? 320 : Math.max(k === 'rel' ? 150 : 90, L.size[i * 2] * s + 40)) + 'px';
        const hl = held >= 0 ? g.nodes[held].label : '', shown = k === 'rel' && hl.length > 6 && n.label.startsWith(hl) && n.label.length > hl.length + 2 ? '…' + n.label.slice(hl.length).replace(/^[\s·,:—-]+/, ' ') : n.label;
        e.innerHTML = `<span class="lt">${esc(shown)}</span>${rel ? `<span class="rk">${rel.kind}${rel.kind === 'inferred' ? ' · ' + rel.conf.toFixed(2) : ''}</span>` : ''}`;
      });
      for (let i = used; i < pool.length; i++) pool[i].style.display = 'none';
    }

    /* input */
    let drag = null, moved = false;
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, cx: cam.tx, cy: cam.ty, t: performance.now() }; moved = false; canvas.setPointerCapture(e.pointerId); if (ambient) stopAmbient(); });
    canvas.addEventListener('pointermove', (e) => {
      const rr = canvas.getBoundingClientRect(), z = Z.zoom || 1, mx = (e.clientX - rr.left) / z, my = (e.clientY - rr.top) / z;
      if (drag) { const dx = (e.clientX - drag.x) / z, dy = (e.clientY - drag.y) / z; if (Math.hypot(dx, dy) > 3) moved = true; cam.tx = drag.cx - dx / cam.s; cam.ty = drag.cy - dy / cam.s; cam.x = cam.tx; cam.y = cam.ty; return; }
      if (held < 0) { const [wx, wy] = toWorld(mx, my), bb = tr.t >= 1 ? L.boards.find((b) => b.cluster != null && wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) : null, hb = bb ? bb.cluster : -1; if (hb !== hoverBoard) { hoverBoard = hb; lightBoards(null); } }
      const i = pick(mx, my); if (i !== hover) { hover = i; canvas.style.cursor = i >= 0 ? 'pointer' : 'grab'; canvas.title = i >= 0 ? g.nodes[i].label : ''; }
    });
    canvas.addEventListener('pointerup', (e) => { const d = drag; drag = null; if (!d || moved) return; const rr = canvas.getBoundingClientRect(), z = Z.zoom || 1; const i = pick((e.clientX - rr.left) / z, (e.clientY - rr.top) / z); hold(i === held ? -1 : i); });
    canvas.addEventListener('dblclick', (e) => { const rr = canvas.getBoundingClientRect(), z = Z.zoom || 1; const i = pick((e.clientX - rr.left) / z, (e.clientY - rr.top) / z); if (i >= 0) fall(i); });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); const rr = canvas.getBoundingClientRect(), z = Z.zoom || 1, mx = (e.clientX - rr.left) / z, my = (e.clientY - rr.top) / z; const [wx, wy] = [(mx - W / 2) / cam.ts + cam.tx, (my - H / 2) / cam.ts + cam.ty]; const f = Math.exp(-e.deltaY * 0.0016); cam.ts = Z.clamp(cam.ts * f, 0.15, 26); cam.tx = wx - (mx - W / 2) / cam.ts; cam.ty = wy - (my - H / 2) / cam.ts; if (ambient) stopAmbient(); }, { passive: false });

    /* ambient: the wall observed. The camera drifts from board to board; now and then a hub is held,
       so what develops is always a real neighbourhood. */
    let amb = { next: 0, board: 0 };
    function startAmbient() { ambient = true; document.body.classList.add('ambient'); amb.next = 0; where(); }
    function stopAmbient() { cap.classList.remove('on'); ambient = false; document.body.classList.remove('ambient'); where(); }
    function ambientStep(now) {
      if (now < amb.next) return; amb.next = now + 9000;
      const bs = L.boards, b = bs[(amb.board++ * 7) % bs.length];
      const ids = []; for (let i = 0; i < N; i++) if (g.nodes[i].cluster === b.cluster && g.nodes[i].weight > 0.45) ids.push(i);
      const i = ids.length ? ids[(amb.board * 5) % ids.length] : -1;
      cam.tx = b.x + b.w / 2; cam.ty = b.y + b.h / 2; cam.ts = Math.min(W / (b.w + 60), H / (b.h + 80)) * 0.92; hold(i); caption(i, b);
    }

    function caption(i, b) {
      cap.classList.remove('on'); if (i < 0) return;
      const cand = [i].concat(rels.map((x) => x.j)).filter((j) => g.nodes[j].ref);
      let q = '', src = null;
      for (const j of cand) { let tx = ''; try { tx = String(A.textOf(g.nodes[j].ref) || ''); } catch (e) { tx = ''; } tx = tx.replace(/\s+/g, ' ').trim(); if (tx.length > 40) { q = tx.length > 170 ? tx.slice(0, tx.lastIndexOf(' ', 165)) + ' …' : tx; src = j; break; } }
      if (src == null) return;
      const sn = g.nodes[src], isShelf = A.typeOf(sn.ref) === 'work', who = isShelf ? 'her note on the shelf' : sn.provenance === 'book' ? 'the book' : sn.provenance === 'human' ? 'hers' : (Z.AGENTS[sn.provenance] || {}).name || sn.provenance;
      setTimeout(() => { cap.innerHTML = `<span class="furn">Board ${b.n} · ${esc(g.clusters[b.cluster].name)} · holding ${esc(g.nodes[i].label)} · ${rels.length} relations</span><q class="p-${isShelf ? 'human' : sn.provenance}">${esc(q)}</q><span class="src">${esc(sn.label)} · ${who}</span>`; cap.classList.add('on'); }, 1600);
    }
    function key(k) {
      if (k === '1' || k === '2' || k === '3') setArr(['I', 'II', 'III'][+k - 1]);
      else if (k === 'o') { ambient ? stopAmbient() : startAmbient(); }
      else if (k === '.') { still = !still; drawHud(); where(); }
      else if (k === '0') { fitCam(false); }
      else return false;
      return true;
    }
    const keys = (ev) => {
      if (Z.typing(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const k = ev.key;
      if (key(k.toLowerCase() === 'o' && !ev.shiftKey ? 'o' : k)) return true;
      if (k === 'Escape') { if (ambient) { stopAmbient(); return true; } if (held >= 0) { hold(-1); return true; } return false; }
      if (k === 'Enter' && held >= 0) { fall(held); return true; }
      const pan = 90 / cam.ts; if (k === 'ArrowLeft') { cam.tx -= pan; return true; } if (k === 'ArrowRight') { cam.tx += pan; return true; } if (k === 'ArrowUp') { cam.ty -= pan; return true; } if (k === 'ArrowDown') { cam.ty += pan; return true; }
      if (k === '+' || k === '=') { cam.ts = Math.min(26, cam.ts * 1.35); return true; } if (k === '-') { cam.ts = Math.max(0.15, cam.ts / 1.35); return true; }
      return false;
    };
    Z.keys.push(keys);

    /* focus on arrival (?focus=d-01): fly to it and hold it */
    if (r.q.focus) {
      const f = r.q.focus, en = A.entry(f), alt = en && en.item ? (en.item.workId || (en.parent && en.parent.id) || en.parent) : null;
      let i = g.nodes.findIndex((n) => n.id === f || n.ref === f); if (i < 0 && alt) i = g.nodes.findIndex((n) => n.ref === alt);
      if (i >= 0) { hold(i, true); cam.x = cam.tx; cam.y = cam.ty; cam.s = cam.ts;
        /* entering from where you were: the camera starts inside the print you were reading and pulls back */
        if (r.q.rise && !reduced) { const pw = L.size[i * 2]; cam.s = Math.min(26, W / pw * 1.1); cam.ts = 2.6; riseUntil = performance.now() + 2600; } }
    }
    if (r.q.zoom) {
      const zw = { far: 0, mid: 3, near: 9 }[r.q.zoom];
      if (zw === 0) fitCam(true);
      else if (zw) { if (held < 0) { const b = L.boards.reduce((a, x) => (x.w * x.h > a.w * a.h ? x : a)); cam.tx = cam.x = b.x + b.w / 2; cam.ty = cam.y = b.y + b.h / 2; } cam.ts = cam.s = zw; }
      else { cam.ts = cam.s = +r.q.zoom; if (r.q.x) { cam.tx = cam.x = +r.q.x; cam.ty = cam.y = +r.q.y; } }
    }
    if (ambient) startAmbient();

    /* frame */
    let raf = 0, last = performance.now(); const t0 = last;
    function frame(now) {
      raf = requestAnimationFrame(frame); const dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (!still) { time = (now - t0) / 1000; lampT += dt; }
      if (ambient) ambientStep(now);
      if (phNext < G.PH.length) developPhotos(10);
      const ease = 1 - Math.pow(now < fallUntil ? 0.0004 : now < riseUntil ? 0.12 : ambient ? 0.35 : 0.0009, dt);
      for (let c = 0; c < NC; c++) boardLight[c] += (boardLightT[c] - boardLight[c]) * (1 - Math.pow(0.004, dt));
      cam.x += (cam.tx - cam.x) * ease; cam.y += (cam.ty - cam.y) * ease; cam.s *= Math.pow(cam.ts / cam.s, ease);
      if (ambient) { cam.ts *= 1 + dt * 0.004; }
      if (tr.t < 1) { tr.t = Math.min(1, (now - tr.start) / tr.dur); if (tr.t >= 1) { boardsOld = null; gl.bindBuffer(gl.ARRAY_BUFFER, bP0); gl.bufferData(gl.ARRAY_BUFFER, L.pos, gl.DYNAMIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, bS0); gl.bufferData(gl.ARRAY_BUFFER, L.size, gl.DYNAMIC_DRAW); } }
      /* developing and going latent: 400 ms either way */
      let ch = false; const k = 1 - Math.pow(0.0005, dt); for (let i = 0; i < N; i++) { const d = litT[i] - lit[i]; if (Math.abs(d) > 0.002) { lit[i] += d * k; ch = true; } else if (d) { lit[i] = litT[i]; ch = true; } }
      if (ch) { gl.bindBuffer(gl.ARRAY_BUFFER, bLit); gl.bufferSubData(gl.ARRAY_BUFFER, 0, lit); }
      const lx = still ? lamp[0] : 0.46 + Math.sin(lampT * 0.07) * 0.12, ly = still ? lamp[1] : 0.44 + Math.cos(lampT * 0.053) * 0.08; lamp = [lx, ly];
      const day = Z.state.lamp === 'day' ? 1 : 0;
      gl.viewport(0, 0, canvas.width, canvas.height);
      if (day) gl.clearColor(0.72, 0.7, 0.66, 1); else gl.clearColor(0.03, 0.029, 0.027, 1);
      gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const setU = (Pr) => { gl.useProgram(Pr.p); gl.uniform2f(Pr.u.u_cam, cam.x, cam.y); gl.uniform1f(Pr.u.u_scale, cam.s); gl.uniform2f(Pr.u.u_res, W, H); gl.uniform2f(Pr.u.u_lamp, lx, ly); gl.uniform1f(Pr.u.u_day, day); if (Pr.u.u_time) gl.uniform1f(Pr.u.u_time, time); if (Pr.u.u_grain) gl.uniform1f(Pr.u.u_grain, still ? 0 : 1); if (Pr.u.u_amb) gl.uniform1f(Pr.u.u_amb, ambient ? 1 : 0); };
      /* boards: the old fade out as the new come up */
      setU(B); gl.bindVertexArray(bvao);
      const drawBoards = (bs, a) => { if (!bs || a <= 0.01) return; gl.bindBuffer(gl.ARRAY_BUFFER, bRect); gl.bufferData(gl.ARRAY_BUFFER, rectsOf(bs), gl.DYNAMIC_DRAW); gl.uniform1f(B.u.u_alpha, a); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, bs.length); };
      if (tr.t < 1) { drawBoards(boardsOld, 1 - Z.clamp(tr.t * 2.2, 0, 1)); drawBoards(boardsNew, Z.clamp(tr.t * 2 - 0.9, 0, 1)); } else drawBoards(boardsNew, 1);
      setU(P); gl.uniform1f(P.u.u_t, tr.t < 1 ? tr.t : 1); gl.uniform1i(P.u.u_lines, 0); gl.uniform1i(P.u.u_photos, 1); gl.uniform1f(P.u.u_ready, 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, linesTex); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, photoTex); gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
      gl.bindVertexArray(null);
      drawLabels();
    }
    raf = requestAnimationFrame(frame);
    const onR = () => { resize(); }; window.addEventListener('resize', onR);
    /* a discovery arriving here: the panel's board is found on the wall */
    return { unmount() { cancelAnimationFrame(raf); Z.keys = Z.keys.filter((x) => x !== keys); window.removeEventListener('resize', onR); document.body.classList.remove('ambient'); const ext = gl.getExtension('WEBGL_lose_context'); ext && ext.loseContext(); } };
  };
})();
