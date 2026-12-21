// graph.js — ring V, the Plain: a field of critical signs.
//
// Every page in the archive is one sort from the case of reference marks, chosen by what it is
// (¶ a work, § an author, † a passage, * her note, ‡ a scene, ※ a motif, ⁂ a memory, ÷ an
// agent's hypothesis — Origen's obelus, the sign of doubt — ☞ a discovery, an italic minuscule
// for a character) and inked by who made it: black the book, vermilion Ines, lapis Claude,
// malachite Codex, ochre Antigravity. A superior figure counts its rules (log₂ of the degree).
// A page that exists is printed at full strength; a page grown to fill the plain is printed at
// a third — it has no text behind it, and Enter on it says so.
//
// The plain is a forme of great letters: each cluster is set as its own initial, its records the
// sorts that fill the letter (see layout()). Size follows count; neighbours follow real relations.
//
// Honesty: only a rule is a relationship. A solid black hairline is asserted by a person or a
// book. A dotted rule in an agent's ink was inferred by that agent; its gaps widen with doubt.
// Far off, the rules between two clusters are gathered into one bundle whose weight is their
// count; nearer, a rule is drawn only when both its ends are in view, or when its page is under
// the hand (then at most forty, the rest listed). Motion is decoration and never draws a line.
(function () {
  'use strict';
  const { A, el } = App;
  const R = 100;                                 // world units for the corpus's unit layout
  const PROV = { book: 0, human: 1, claude: 2, codex: 3, antigravity: 4 };
  const FACE = ['g-book', 'g-h', 'g-cl', 'g-cx', 'g-ag'];
  // the case of sorts. Cells 0–15 signs, 16–25 superior figures, 26–51 italic minuscules
  const SIGNS = { work: '¶', author: '§', passage: '†', note: '*', scene: '‡', motif: '※', memory: '⁂', hypothesis: '÷', discovery: '☞', character: null };
  const SIGN_CELLS = ['¶', '§', '†', '*', '‡', '※', '⁂', '÷', '☞', '‖', '·'];
  const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  const ATL = 8, CELL = 96;
  let G = null, P = null, adj = null, deg = null, hubs = null, nReq = 0, order = 'degree';
  let gl = null, cv = null, prog = null, eprog = null, vaoN = null, vaoE = null, tex = null;
  let instN = 0, instE = 0, nEdges = 0, stBuf = null, hlBuf = null, stArr = null, stInst = null, supNode = null, hlArr = null;
  let posBuf = null, abBuf = null;
  let S = null, stage = null, raf = 0, layer = null;

  const Q = () => new URLSearchParams(location.search);

  // ── the plain, imposed ─────────────────────────────────────────────────────────
  function prepare() {
    const want = Math.max(200, Math.min(20000, +Q().get('n') || 4000));
    const ord = Q().get('order') === 'date' ? 'date' : 'degree';
    if (G && want === nReq && ord === order) return;
    nReq = want; order = ord; gl = null;
    G = A.makeGraph({ nodes: want, seed: 1 });
    const n = G.nodes.length;
    adj = Array.from({ length: n }, () => []);
    deg = new Int32Array(n);
    G.edges.forEach((e, i) => { adj[e.source].push(i); adj[e.target].push(i); deg[e.source]++; deg[e.target]++; });
    // the hub of each cluster: its most connected page
    hubs = G.clusters.map(c => { let b = -1; G.nodes.forEach(nd => { if (nd.cluster === c.index && (b < 0 || deg[nd.index] > deg[b])) b = nd.index; }); return b; });
    layout();
  }

  // ── the forme ──────────────────────────────────────────────────────────────────
  // The plain is a page of great letters. Each cluster is SET as its own initial, cut in the
  // heaviest Newsreader and stretched like wood type to fill its block of the forme; its records
  // are the sorts that fill the letter. The blocks are imposed as an ordered treemap: area by
  // count, and the order a chain of the strongest real relations, so that clusters that cite each
  // other stand side by side. Far off one reads the letters; nearer they dissolve into signs;
  // near, the real signs carry their names.
  const LETTER = '800 200px Newsreader';
  function letterOf(name) {
    const m = name.replace(/^(The|A|An)\s+/i, '').match(/[A-Za-z]/);
    return m ? m[0].toUpperCase() : '§';
  }
  // the chain: start at the largest; always append the cluster most bound to either end
  function chain(nc, W8, size) {
    const left = new Set([...Array(nc).keys()]);
    let first = 0; for (let i = 1; i < nc; i++) if (size[i] > size[first]) first = i;
    const seq = [first]; left.delete(first);
    while (left.size) {
      let best = -1, bw = -1, front = false;
      for (const j of left) {
        const wb = W8[seq[seq.length - 1] * nc + j], wf = W8[seq[0] * nc + j];
        if (wb > bw) { bw = wb; best = j; front = false; }
        if (wf > bw) { bw = wf; best = j; front = true; }
      }
      if (front) seq.unshift(best); else seq.push(best);
      left.delete(best);
    }
    return seq;
  }
  // the ordered treemap: cut the chain where the areas balance, across the longer side
  function impose(seq, area, r, out) {
    if (seq.length === 1) { out[seq[0]] = r; return; }
    const tot = seq.reduce((m, i) => m + area[i], 0);
    let acc = 0, k = 1, bestD = 1e9;
    for (let i = 0; i < seq.length - 1; i++) { acc += area[seq[i]]; const d = Math.abs(acc / tot - 0.5); if (d < bestD) { bestD = d; k = i + 1; } }
    const f = seq.slice(0, k).reduce((m, i) => m + area[i], 0) / tot;
    if (r.w >= r.h * 1.15) {
      impose(seq.slice(0, k), area, { x: r.x, y: r.y, w: r.w * f, h: r.h }, out);
      impose(seq.slice(k), area, { x: r.x + r.w * f, y: r.y, w: r.w * (1 - f), h: r.h }, out);
    } else {
      impose(seq.slice(0, k), area, { x: r.x, y: r.y, w: r.w, h: r.h * f }, out);
      impose(seq.slice(k), area, { x: r.x, y: r.y + r.h * f, w: r.w, h: r.h * (1 - f) }, out);
    }
  }
  // cut one letter to fill a block; return the mask and how it maps to the world
  const cut = document.createElement('canvas'), cx2 = cut.getContext('2d', { willReadFrequently: true });
  function letterMask(ch, box) {
    const px = Math.min(3, 420 / Math.max(box.w, box.h));
    const W = Math.max(8, Math.round(box.w * px)), H = Math.max(8, Math.round(box.h * px));
    cut.width = W; cut.height = H;
    cx2.font = LETTER;
    const m = cx2.measureText(ch);
    const gl0 = -m.actualBoundingBoxLeft, gr = m.actualBoundingBoxRight, ga = m.actualBoundingBoxAscent, gd = m.actualBoundingBoxDescent;
    const gw = gr - gl0, gh = ga + gd;
    let sx = W / gw, sy = H / gh;
    // wood type comes condensed and extended, within reason
    const k = sx / sy;
    if (k > 1.9) sx = sy * 1.9; else if (k < 0.5) sy = sx / 0.5;
    const ox = (W - gw * sx) / 2, oy = (H - gh * sy) / 2;
    cx2.clearRect(0, 0, W, H);
    cx2.setTransform(sx, 0, 0, sy, ox - gl0 * sx, oy + ga * sy);
    cx2.fillStyle = '#000'; cx2.fillText(ch, 0, 0);
    cx2.setTransform(1, 0, 0, 1, 0, 0);
    const d = cx2.getImageData(0, 0, W, H).data;
    const inside = (wx, wy) => { const i = Math.floor((wx - box.x) * px), j = Math.floor((wy - box.y) * px); return i >= 0 && j >= 0 && i < W && j < H && d[(j * W + i) * 4 + 3] > 120; };
    let cnt = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 120) cnt++;
    return { inside, area: cnt / (px * px) };
  }
  // a hexagonal screen of sorts inside the letter, as many as the cluster has records
  function screen(mask, box, n) {
    let sp = Math.sqrt(mask.area / Math.max(1, n)) * 1.02, pts = [];
    for (let tries = 0; tries < 14; tries++) {
      pts = [];
      const dy = sp * 0.866;
      for (let row = 0, y = box.y + dy * 0.5; y < box.y + box.h; row++, y += dy)
        for (let x = box.x + (row % 2 ? sp : sp * 0.5); x < box.x + box.w; x += sp)
          if (mask.inside(x, y)) pts.push([x, y]);
      if (pts.length >= n && pts.length <= n * 1.12) break;
      sp *= Math.sqrt(pts.length / n) * (pts.length < n ? 0.985 : 1.0);
    }
    // too many: drop evenly, so the letter keeps its whole shape
    if (pts.length > n) { const keep = []; const st = pts.length / n; for (let i = 0; i < n; i++) keep.push(pts[Math.floor(i * st)]); pts = keep; }
    while (pts.length < n) { const q = pts[pts.length % Math.max(1, pts.length)] || [box.x + box.w / 2, box.y + box.h / 2]; pts.push([q[0] + sp * 0.3, q[1] + sp * 0.3]); }
    return { pts, sp };
  }

  function layout() {
    const n = G.nodes.length, nc = G.clusters.length;
    P = new Float32Array(n * 2);
    G.spacing = new Float32Array(n);
    // the strength of the real relations between clusters
    const W8 = new Float32Array(nc * nc);
    G.edges.forEach(e => { const p = G.nodes[e.source].cluster, q = G.nodes[e.target].cluster; if (p !== q) { const w = e.confidence >= 1 ? 1 : 0.5; W8[p * nc + q] += w; W8[q * nc + p] += w; } });
    const size = G.clusters.map(c => G.nodes.reduce((m, nd) => m + (nd.cluster === c.index), 0));
    // the sheet: as wide as the window's plain, its area a fixed measure per record
    const ASPECT = 2.05, AREA = 34;
    const SH = Math.sqrt(n * AREA / ASPECT), SW = SH * ASPECT;
    const seq = chain(nc, W8, size);
    const blocks = [];
    impose(seq, size, { x: -SW / 2, y: -SH / 2, w: SW, h: SH }, blocks);
    const z0 = 1600 / SW;                                         // the far zoom, roughly
    const C = G.clusters.map((c, ci) => {
      const bl = blocks[ci];
      const gut = Math.max(1.2, Math.min(bl.w, bl.h) * 0.035);
      const capH = 22 / z0;                                       // the line its name stands on
      const box = { x: bl.x + gut, y: bl.y + gut, w: bl.w - gut * 2, h: bl.h - gut * 2 - capH };
      const ch = letterOf(c.name);
      const mask = letterMask(ch, box);
      const mem = G.nodes.filter(nd => nd.cluster === ci);
      const { pts, sp } = screen(mask, box, mem.length);
      // the hub stands where the letter is thickest; the rest by rules (or by date) outward from it
      let hp = 0, hb = -1;
      const probe = (x, y) => { let k = 0; for (let a2 = 0; a2 < 8; a2++) { const an = a2 * Math.PI / 4; for (const r of [1.2, 2.4]) if (mask.inside(x + Math.cos(an) * sp * r, y + Math.sin(an) * sp * r)) k++; } return k; };
      for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 400))) { const k = probe(pts[i][0], pts[i][1]); if (k > hb) { hb = k; hp = i; } }
      const hx = pts[hp][0], hy = pts[hp][1];
      pts.sort((p2, q2) => Math.hypot(p2[0] - hx, p2[1] - hy) - Math.hypot(q2[0] - hx, q2[1] - hy));
      const hub = hubs[ci];
      const rest = mem.filter(nd => nd.index !== hub);
      rest.sort(order === 'date' ? (p2, q2) => p2.year - q2.year || deg[q2.index] - deg[p2.index] : (p2, q2) => deg[q2.index] - deg[p2.index] || p2.year - q2.year);
      P[hub * 2] = pts[0][0]; P[hub * 2 + 1] = pts[0][1]; G.spacing[hub] = sp;
      // the most bound gather round the hub; the rest are distributed through the whole letter
      // (a golden stride through the screen), so that the real sorts ink every stroke of it
      const head = Math.min(rest.length, Math.max(6, Math.round(rest.length * 0.03)));
      const tail = pts.slice(1 + head).map((q, i) => [q, (i * 0.6180339887) % 1]).sort((u, v) => u[1] - v[1]).map(u => u[0]);
      const slot = pts.slice(1, 1 + head).concat(tail);
      rest.forEach((nd, k) => { const q = slot[k]; P[nd.index * 2] = q[0]; P[nd.index * 2 + 1] = q[1]; G.spacing[nd.index] = sp; });
      return { c, hub, ch, block: bl, box, sp, x: bl.x + bl.w / 2, y: bl.y + bl.h / 2, r: Math.min(bl.w, bl.h) / 2, lx: bl.x + gut, ly: bl.y + bl.h - gut };
    });
    G.C = C;
    G.initials = [];
    G.bounds = { x0: -SW / 2, y0: -SH / 2, x1: SW / 2, y1: SH / 2 };
  }

  // ── GL ─────────────────────────────────────────────────────────────────────────
  const VS_N = `#version 300 es
  layout(location=0) in vec2 corner;
  layout(location=1) in vec2 pos;
  layout(location=2) in vec4 g;      // cell, ink, size (world), real
  layout(location=3) in vec2 m;      // year, kind (0 sort, 1 superior figure)
  layout(location=4) in float state;
  uniform vec2 uCam; uniform float uZoom; uniform vec2 uView; uniform float uMin; uniform float uMax;
  out vec2 vUV; flat out float vInk; flat out float vA;
  uniform float uYear; uniform float uDim;
  void main(){
    vec2 s = (pos - uCam) * uZoom;
    float px = clamp(g.z * uZoom, uMin * (0.72 + 0.5 * g.w), uMax * g.z * 0.5);
    if (state > 0.5 && state < 1.5 || state > 3.5) px *= 1.55;
    px = min(px, 76.0);
    if (m.y > 0.5) { s += vec2(0.46, -0.40) * px; px *= 0.5; }
    vec2 p = s + (corner - 0.5) * px * 1.3;
    gl_Position = vec4(p.x / (uView.x * 0.5), -p.y / (uView.y * 0.5), 0.0, 1.0);
    float cell = g.x;
    vUV = (vec2(mod(cell, ${ATL}.0), floor(cell / ${ATL}.0)) + corner) / ${ATL}.0;
    vInk = g.y;
    float a = g.w > 0.5 ? 1.0 : 0.5;
    if (state > 2.5 && state < 3.5) a *= uDim;
    if (state > 0.5 && state < 3.5 && state != 3.0) a = max(a, 0.9);
    if (m.x > uYear) a *= 0.07;
    vA = a;
  }`;
  const FS_N = `#version 300 es
  precision highp float;
  in vec2 vUV; flat in float vInk; flat in float vA;
  uniform sampler2D uAtlas; uniform vec3 uInk[5];
  out vec4 o;
  void main(){
    float cov = texture(uAtlas, vUV).a;
    float a = cov * vA;
    if (a < .004) discard;
    vec3 col = uInk[int(vInk + 0.5)];
    o = vec4(col * a, a);
  }`;
  const SEG = 12;
  const VS_E = `#version 300 es
  layout(location=0) in vec2 seg;      // t along, side
  layout(location=1) in vec4 ab;
  layout(location=2) in vec4 meta;     // ink (0 asserted), confidence, width px, kind (0 rule, 1 bundle, 2 hub spoke)
  layout(location=3) in vec2 more;     // bend, year
  layout(location=4) in float hl;
  uniform vec2 uCam; uniform float uZoom; uniform vec2 uView; uniform float uDpr;
  uniform float uRuleA; uniform float uIntraA; uniform float uBundleA; uniform float uSpokeA; uniform float uHlA; uniform float uYear; uniform float uTruth;
  out float vAlong; flat out vec2 vMeta; flat out float vA;
  void main(){
    vec2 A = (ab.xy - uCam) * uZoom, B = (ab.zw - uCam) * uZoom;
    vec2 d = B - A; float L = max(length(d), 1e-3);
    vec2 n = vec2(-d.y, d.x) / L;
    vec2 C = (A + B) * 0.5 + n * L * more.x;
    float t = seg.x;
    vec2 P = mix(mix(A, C, t), mix(C, B, t), t);
    vec2 T = normalize(2.0 * (1.0 - t) * (C - A) + 2.0 * t * (B - C) + vec2(1e-5));
    vec2 N = vec2(-T.y, T.x);
    vec2 h = uView * 0.5 + 24.0;
    bool inA = abs(A.x) < h.x && abs(A.y) < h.y, inB = abs(B.x) < h.x && abs(B.y) < h.y;
    float a = 0.0;
    float k = meta.w;
    if (hl > 0.5) a = uHlA;
    else if (k > 0.5 && k < 1.5) a = uBundleA;
    else {
      if (inA && inB) a = k > 2.5 ? uIntraA : uRuleA;
      if (k > 1.5 && k < 2.5) a = max(a, uSpokeA);
    }
    if (more.y > uYear && k < 0.5) a = 0.0;
    float w = meta.z * (hl > 0.5 ? 1.35 : 1.0);
    vec2 s = P + N * seg.y * w;
    gl_Position = a > 0.002 ? vec4(s.x / (uView.x * 0.5), -s.y / (uView.y * 0.5), 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    vAlong = t * L * 1.06 * uDpr; vMeta = meta.xy; vA = a;
  }`;
  const FS_E = `#version 300 es
  precision highp float;
  in float vAlong; flat in vec2 vMeta; flat in float vA;
  uniform vec3 uInk[5]; uniform vec3 uBlack; uniform float uDpr;
  out vec4 o;
  void main(){
    int k = int(vMeta.x + 0.5);
    float a = vA;
    vec3 col = uBlack;
    if (k > 0) {
      // inferred: dots in the agent's ink; the gaps widen with its doubt
      col = uInk[k];
      float period = mix(4.0, 16.0, 1.0 - vMeta.y) * uDpr;
      float f = mod(vAlong, period);
      a *= 1.0 - smoothstep(1.4 * uDpr, 2.4 * uDpr, f);
      a = min(1.0, a * 1.7);
    }
    if (a < .003) discard;
    o = vec4(col * a, a);
  }`;

  function sh(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    p.u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const nm = info.name.replace(/\[0\]$/, ''); p.u[nm] = gl.getUniformLocation(p, info.name); }
    return p;
  }
  function attr(loc, buf, size, divisor) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, divisor);
  }
  function buffer(data, usage) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); return b; }

  // the case: every sort cast once, white on transparent, into a texture
  function atlas() {
    const c = document.createElement('canvas');
    c.width = c.height = ATL * CELL;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    const put = (ch, cell, font, dy) => {
      const cx = (cell % ATL + 0.5) * CELL, cy = (Math.floor(cell / ATL) + 0.5) * CELL;
      x.font = font; x.fillText(ch, cx, cy + CELL * (dy || 0.24));
    };
    SIGN_CELLS.forEach((ch, i) => put(ch, i, (ch === '☞' ? '400 62px "Noto Sans Symbols 2", "Noto Sans Symbols"' : ch === '*' ? '500 92px Newsreader' : ch === '※' || ch === '⁂' ? '400 64px "Noto Sans Symbols 2", Newsreader' : '700 74px Newsreader'), ch === '*' ? 0.42 : 0.24));
    for (let d = 0; d < 10; d++) put(String(d), 16 + d, 'italic 500 72px Newsreader', 0.26);
    for (let i = 0; i < 26; i++) put(String.fromCharCode(97 + i), 26 + i, 'italic 400 78px Newsreader', 0.18);
    return c;
  }
  const cellOf = (nd) => {
    const s = SIGNS[nd.type];
    if (s) return SIGN_CELLS.indexOf(s);
    const ch = (nd.label.replace(/^(the|a|an)\s+/i, '')[0] || 'a').toLowerCase();
    const k = ch.charCodeAt(0) - 97;
    return 26 + (k >= 0 && k < 26 ? k : 0);
  };

  function initGL() {
    if (gl) return;
    cv = document.getElementById('plain');
    gl = cv.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: true });
    if (!gl) throw new Error('no WebGL2 context');
    prog = program(VS_N, FS_N); eprog = program(VS_E, FS_E);
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    build();
  }
  function build() {
    const n = G.nodes.length;
    // sorts, then superior figures for every page with eight rules or more
    const sup = [];
    G.nodes.forEach((nd, i) => { if (deg[i] >= 8) sup.push(i); });
    supNode = sup;
    instN = n + sup.length;
    const pos = new Float32Array(instN * 2), gg = new Float32Array(instN * 4), mm = new Float32Array(instN * 2);
    const hubSet = new Set(hubs);
    G.nodes.forEach((nd, i) => {
      pos[i * 2] = P[i * 2]; pos[i * 2 + 1] = P[i * 2 + 1];
      // a sort is as big as the screen of its letter allows; the hub a size larger
      const big = hubSet.has(i) ? 1.8 : 1;
      gg[i * 4] = cellOf(nd); gg[i * 4 + 1] = PROV[nd.provenance] || 0; gg[i * 4 + 2] = G.spacing[i] * (1.35 + 0.35 * nd.weight) * big; gg[i * 4 + 3] = nd.ref ? 1 : 0;
      mm[i * 2] = nd.year; mm[i * 2 + 1] = 0;
    });
    sup.forEach((i, j) => {
      const k = n + j, nd = G.nodes[i];
      pos[k * 2] = P[i * 2]; pos[k * 2 + 1] = P[i * 2 + 1];
      gg[k * 4] = 16 + Math.min(9, Math.floor(Math.log2(deg[i]))); gg[k * 4 + 1] = PROV[nd.provenance] || 0; gg[k * 4 + 2] = gg[i * 4 + 2]; gg[k * 4 + 3] = gg[i * 4 + 3];
      mm[k * 2] = nd.year; mm[k * 2 + 1] = 1;
    });
    stArr = new Float32Array(n); stInst = new Float32Array(instN);
    vaoN = gl.createVertexArray(); gl.bindVertexArray(vaoN);
    attr(0, buffer(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])), 2, 0);
    posBuf = buffer(pos); attr(1, posBuf, 2, 1);
    attr(2, buffer(gg), 4, 1);
    attr(3, buffer(mm), 2, 1);
    stBuf = buffer(stInst, gl.DYNAMIC_DRAW); attr(4, stBuf, 1, 1);

    // rules, then the bundles between clusters
    const m = G.edges.length;
    const pair = new Map();
    G.edges.forEach(e => {
      const a = G.nodes[e.source].cluster, b = G.nodes[e.target].cluster;
      if (a === b) return;
      const inferred = e.confidence < 1 && PROV[e.provenance] >= 2;
      const key = Math.min(a, b) + ':' + Math.max(a, b) + ':' + (inferred ? 'i' : 's');
      let p = pair.get(key);
      if (!p) pair.set(key, p = { a: Math.min(a, b), b: Math.max(a, b), inferred, n: 0, by: [0, 0, 0, 0, 0], conf: 0 });
      p.n++; p.by[PROV[e.provenance] || 0]++; p.conf += e.confidence;
    });
    // only the bundles that carry weight: the forty heaviest, and never fewer than four rules
    const bundles = [...pair.values()].filter(p => p.n >= 4).sort((p, q) => q.n - p.n).slice(0, 40);
    G.bundles = bundles;
    instE = m + bundles.length;
    nEdges = m;
    const ab = new Float32Array(instE * 4), meta = new Float32Array(instE * 4), more = new Float32Array(instE * 2);
    const hubOf = new Set(hubs);
    G.edges.forEach((e, i) => {
      ab[i * 4] = P[e.source * 2]; ab[i * 4 + 1] = P[e.source * 2 + 1]; ab[i * 4 + 2] = P[e.target * 2]; ab[i * 4 + 3] = P[e.target * 2 + 1];
      const inferred = e.confidence < 1 && PROV[e.provenance] >= 2;
      const spoke = (hubOf.has(e.source) || hubOf.has(e.target)) && G.nodes[e.source].cluster === G.nodes[e.target].cluster;
      meta[i * 4] = inferred ? PROV[e.provenance] : 0; meta[i * 4 + 1] = e.confidence; meta[i * 4 + 2] = inferred ? 0.75 : 0.5; meta[i * 4 + 3] = spoke ? 2 : G.nodes[e.source].cluster === G.nodes[e.target].cluster ? 3 : 0;
      const hsh = ((e.source * 73856093) ^ (e.target * 19349663)) >>> 0;
      more[i * 2] = spoke ? 0.0 : ((hsh % 1000) / 1000 - 0.5) * 0.5; more[i * 2 + 1] = Math.max(G.nodes[e.source].year, G.nodes[e.target].year);
    });
    bundles.forEach((p, j) => {
      const i = m + j, ha = hubs[p.a], hb = hubs[p.b];
      ab[i * 4] = P[ha * 2]; ab[i * 4 + 1] = P[ha * 2 + 1]; ab[i * 4 + 2] = P[hb * 2]; ab[i * 4 + 3] = P[hb * 2 + 1];
      let ink = 0;
      if (p.inferred) { let bk = 2; for (let k = 2; k < 5; k++) if (p.by[k] > p.by[bk]) bk = k; ink = bk; }
      meta[i * 4] = ink; meta[i * 4 + 1] = p.inferred ? p.conf / p.n : 1; meta[i * 4 + 2] = 0.25 + Math.log2(p.n) * (p.inferred ? 0.18 : 0.14); meta[i * 4 + 3] = 1;
      more[i * 2] = p.inferred ? -0.16 : 0.12; more[i * 2 + 1] = 0;
    });
    hlArr = new Float32Array(instE);
    const segs = [];
    for (let s = 0; s <= SEG; s++) segs.push(s / SEG, -1, s / SEG, 1);
    vaoE = gl.createVertexArray(); gl.bindVertexArray(vaoE);
    attr(0, buffer(new Float32Array(segs)), 2, 0);
    abBuf = buffer(ab); attr(1, abBuf, 4, 1);
    attr(2, buffer(meta), 4, 1);
    attr(3, buffer(more), 2, 1);
    hlBuf = buffer(hlArr, gl.DYNAMIC_DRAW); attr(4, hlBuf, 1, 1);
    gl.bindVertexArray(null);
  }

  const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const PAL = {
    day: { ink: ['#1B1A17', '#B8321A', '#1F4E9C', '#1C6A4A', '#8C6408'], black: '#1B1A17' },
    night: { ink: ['#D9D2C2', '#E8735A', '#86A8EE', '#63BF97', '#D8AE4E'], black: '#E6DFCF' }
  };

  // zoom bands, relative to the whole plain in view
  const band = () => { const f = S.fitZ; return { far: f, mid: f * 3.2, near: f * 11 }; };
  function draw() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const W = innerWidth, H = innerHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    gl.viewport(0, 0, cv.width, cv.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const pal = App.night ? PAL.night : PAL.day;
    const inks = new Float32Array(pal.ink.flatMap(hex));
    const c = S.cam, z = c.z, b = band();
    const sm = (a, b2, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b2 - a))); return t * t * (3 - 2 * t); };
    const lit = S.hot >= 0 || S.ambient;
    gl.useProgram(eprog);
    gl.uniform2f(eprog.u.uCam, c.x, c.y); gl.uniform1f(eprog.u.uZoom, z); gl.uniform2f(eprog.u.uView, W, H); gl.uniform1f(eprog.u.uDpr, dpr);
    gl.uniform3fv(eprog.u.uInk, inks); gl.uniform3fv(eprog.u.uBlack, hex(pal.black));
    const ruleA = S.truth ? 0.3 : sm(b.far * 1.25, b.mid, z) * (0.1 + 0.12 * sm(b.mid, b.near * 1.2, z));
    gl.uniform1f(eprog.u.uRuleA, lit && !S.truth ? ruleA * 0.35 : ruleA);
    // inside an eddy the rules are many and short: they wait for a near view
    const intra = S.truth ? 0.2 : sm(b.mid * 1.3, b.near * 1.1, z) * 0.16;
    gl.uniform1f(eprog.u.uIntraA, lit && !S.truth ? intra * 0.35 : intra);
    gl.uniform1f(eprog.u.uBundleA, (1 - sm(b.far * 1.4, b.mid * 1.1, z)) * (lit ? 0.08 : S.truth ? 0.5 : 0.17));
    // the hub's own rules are inside its letter: they wait, like the others inside, for a nearer view
    gl.uniform1f(eprog.u.uSpokeA, sm(b.far * 1.5, b.mid, z) * (lit ? 0.04 : 0.1));
    gl.uniform1f(eprog.u.uHlA, S.hot >= 0 || S.ambient ? 0.9 : 0.32);
    gl.uniform1f(eprog.u.uYear, S.year);
    gl.bindVertexArray(vaoE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, instE);
    gl.useProgram(prog);
    gl.uniform2f(prog.u.uCam, c.x, c.y); gl.uniform1f(prog.u.uZoom, z); gl.uniform2f(prog.u.uView, W, H);
    gl.uniform1f(prog.u.uMin, 8.5); gl.uniform1f(prog.u.uMax, 30);
    gl.uniform3fv(prog.u.uInk, inks); gl.uniform1f(prog.u.uDim, 0.22); gl.uniform1f(prog.u.uYear, S.year);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(prog.u.uAtlas, 0);
    gl.bindVertexArray(vaoN);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instN);
    gl.bindVertexArray(null);
  }

  // ── state: what is under the hand, and its rules (never more than forty) ──────
  const MAXLIT = 40;
  function litOf(i) {
    if (i < 0) return [];
    const nb = (ei) => { const e = G.edges[ei]; return G.nodes[e.source === i ? e.target : e.source]; };
    return adj[i].slice().sort((a, b) => (nb(b).ref ? 1 : 0) - (nb(a).ref ? 1 : 0) || (G.edges[b].confidence >= 1) - (G.edges[a].confidence >= 1) || nb(b).weight - nb(a).weight);
  }
  function setHot(i, edges) {
    S.hot = i;
    stArr.fill(0); hlArr.fill(0);
    let lit = edges || (i >= 0 ? litOf(i) : S.cur >= 0 && !S.ambient ? litOf(S.cur) : []);
    S.litAll = lit.length;
    lit = lit.slice(0, MAXLIT);
    if (i >= 0) {
      stArr.fill(3);
      stArr[i] = 1;
      for (const ei of lit) { const e = G.edges[ei]; hlArr[ei] = 1; if (stArr[e.source] !== 1) stArr[e.source] = 2; if (stArr[e.target] !== 1) stArr[e.target] = 2; }
    } else for (const ei of lit) hlArr[ei] = 1;
    if (S.cur >= 0 && stArr[S.cur] !== 1) stArr[S.cur] = 4;
    push();
  }
  function push() {
    const n = G.nodes.length;
    stInst.set(stArr);
    for (let j = 0; j < supNode.length; j++) stInst[n + j] = stArr[supNode[j]];
    gl.bindBuffer(gl.ARRAY_BUFFER, stBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, stInst);
    gl.bindBuffer(gl.ARRAY_BUFFER, hlBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, hlArr);
  }

  // ── the type over the plain: initials, running heads, names, first words ──────
  const labelPool = [];
  function labels() {
    const c = S.cam, W = App.W, H = App.H, z = c.z, b = band();
    const sx = (x) => (x - c.x) * z + W / 2, sy = (y) => (y - c.y) * z + H / 2;
    // the great initials, under everything
    G.initials.forEach((t, i) => {
      const e = S.inits[i];
      const fs = t.size * z;
      e.style.fontSize = fs.toFixed(1) + 'px';
      e.style.width = fs.toFixed(1) + 'px';
      e.style.transform = 'translate(' + (sx(t.x) - fs * 0.5).toFixed(1) + 'px,' + (sy(t.y) - fs * 0.5).toFixed(1) + 'px)';
      e.style.opacity = Math.max(0, 1 - Math.max(0, z - b.mid) / (b.mid * 1.2)).toFixed(3);
    });
    // running heads at each hub: 18–24 px far off, growing slowly nearer; the smaller gives way.
    // The page's own furniture (head, foot, legend) is a fixed box no name may run into.
    const U = App.U, topY = U(66), footY = H - U(52), lgR = U(700), lgT = H - U(176);
    const clear = (x, y, w, h) => y - h > topY && y < footY && x - w / 2 > U(8) && x + w / 2 < W - U(8) && !(x - w / 2 < lgR && y > lgT) && !(x + w / 2 > W - U(360) && y > H - U(110));
    const boxes = [];
    S.headOrder.forEach((i) => { const cc = G.C[i];
      const h = S.heads[i];
      const x = sx(cc.lx), y = sy(cc.ly);
      const vis = x > -300 && x < W + 300 && y > -60 && y < H + 60;
      h.style.display = vis ? '' : 'none';
      if (!vis) return;
      const rank = Math.sqrt(cc.c.size / G.clusters[0].size);
      const bw = cc.block.w * z;
      let fs = Math.min(24, (13 + 7 * rank) * Math.pow(z / b.far, 0.18));
      const w0 = cc.c.name.length * fs * 0.74 + 8;
      if (w0 > bw * 0.98) fs = Math.max(13, fs * bw * 0.98 / w0);
      h.style.fontSize = fs.toFixed(1) + 'px';
      const w = cc.c.name.length * fs * 0.74 + 8;
      const ty = y;
      const hit = (yy) => boxes.some(r => Math.abs(r.x - (x + w / 2)) < (r.w + w) / 2 && Math.abs(r.y - yy) < (r.h + fs) / 2 + 2);
      if (hit(ty) || !clear(x + w / 2, ty, w, fs)) { h.style.display = 'none'; return; }
      boxes.push({ x: x + w / 2, y: ty, w, h: fs });
      h.style.transform = 'translate(' + x.toFixed(1) + 'px,' + ty.toFixed(1) + 'px) translate(0,-100%)';
      h.classList.toggle('dim', S.hot >= 0 && stArr[cc.hub] === 3);
    });
    // pages: the heaviest first, more of them nearer
    const thr = z < b.mid * 0.8 ? 2 : z < b.mid * 1.6 ? 0.8 : z < b.near * 0.6 ? 0.55 : z < b.near ? 0.3 : 0;
    const cand = [];
    const hubSet = S.hubSet;
    for (const nd of G.nodes) {
      const isHot = nd.index === S.hot || (S.hot >= 0 && stArr[nd.index] === 2 && nd.ref && z > b.mid);
      if (hubSet.has(nd.index) || !nd.ref) continue;   // a grown page stays a mark: it has no name of its own
      if (!isHot && (nd.weight < thr || (!nd.ref && z < b.near * 0.6))) continue;
      const px = sx(P[nd.index * 2]), py = sy(P[nd.index * 2 + 1]);
      if (px < -60 || py < -40 || px > W + 60 || py > H + 40) continue;
      cand.push(nd);
    }
    // a page that carries a cluster (32 rules or more), or the one she came from, is named large
    const major = (nd) => deg[nd.index] >= 32 || nd.index === S.cur;
    cand.sort((a, b2) => (b2.index === S.hot) - (a.index === S.hot) || major(b2) - major(a) || b2.weight - a.weight);
    const max = 90;
    let k = 0;
    const taken = [];
    for (const nd of cand) {
      if (k >= max) break;
      const x = sx(P[nd.index * 2]), y = sy(P[nd.index * 2 + 1]);
      const big = major(nd);
      const fs = big ? Math.max(17, Math.min(22, 13 + Math.log2(deg[nd.index] + 1))) : Math.max(13, Math.min(15, 9 + z * 0.02));
      // a passage is named by where it is in its work (the work is named by its own sort, nearby)
      const name = nd.type === 'passage' && nd.label.includes(' · ') ? nd.label.split(' · ').slice(1).join(' · ') : nd.label;
      const lw = Math.min(big ? 320 : 240, Math.max(60, name.length * fs * 0.5 + 8));
      // the sort as drawn: its size on screen, so the name stands clear below it, never under it
      const gpx = Math.min(76, Math.max(8.5, G.spacing[nd.index] * (1.35 + 0.35 * nd.weight) * (hubSet.has(nd.index) ? 1.8 : 1) * z)) * 0.8;
      // no two names on top of each other
      if (nd.index !== S.hot && !clear(x + lw / 2, y + fs, lw, fs)) continue;
      // where the name will actually stand (a major name stands up and to the right of its sort)
      const cxL = big ? x + gpx * 0.75 + lw / 2 : x, cyL = big ? y - gpx * 0.75 - fs * 0.5 : y + gpx * 0.55 + fs * 0.6;
      if (nd.index !== S.hot && taken.some(r => Math.abs(r.x - cxL) < (r.w + lw) / 2 + 4 && Math.abs(r.y - cyL) < (Math.max(fs, r.fs) * 1.3))) continue;
      taken.push({ x: cxL, y: cyL, w: lw, fs });
      let sp = labelPool[k];
      if (!sp) { sp = el('div', 'g-lab'); labelPool.push(sp); S.labHost.appendChild(sp); }
      if (sp.parentNode !== S.labHost) S.labHost.appendChild(sp);
      const deep = z > b.near * 1.6 && nd.ref ? excerpt(nd) : '';
      if (sp.dataset.i !== String(nd.index) || sp.dataset.d !== (deep ? '1' : '')) {
        sp.dataset.i = nd.index; sp.dataset.d = deep ? '1' : '';
        sp.className = 'g-lab ' + FACE[PROV[nd.provenance] || 0] + (nd.ref ? '' : ' syn');
        sp.textContent = name.length > 54 ? name.slice(0, 52) + '…' : name;
        if (deep) { const d = el('div', 'g-ex'); d.textContent = deep; sp.appendChild(d); }
      }
      sp.style.fontSize = fs + 'px';
      sp.style.width = lw + 'px';
      sp.classList.toggle('big', big);
      // a major name stands on its own ground, out of the crowd of sorts round it: right of its sort
      if (big) sp.style.transform = 'translate(' + (x + gpx * 0.75).toFixed(1) + 'px,' + (y - gpx * 0.75 - fs * 1.1).toFixed(1) + 'px)';
      else sp.style.transform = 'translate(' + (x - lw / 2).toFixed(1) + 'px,' + (y + gpx * 0.55 + 3).toFixed(1) + 'px)';
      sp.style.display = '';
      sp.classList.toggle('hot', nd.index === S.hot || stArr[nd.index] === 2);
      sp.classList.toggle('dim', S.hot >= 0 && stArr[nd.index] === 3);
      k++;
    }
    for (let j = k; j < labelPool.length; j++) labelPool[j].style.display = 'none';
  }

  // near enough, a real page shows its first words — in the face of its source
  const exc = new Map();
  function excerpt(nd, len) {
    const key = nd.index + ':' + (len || 120);
    if (exc.has(key)) return exc.get(key);
    let t = '';
    try { t = (A.textOf(nd.ref) || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim(); } catch (e) { t = ''; }
    const L = len || 120;
    if (t.length > L) t = t.slice(0, L - 2).replace(/\s\S*$/, '') + ' …';
    exc.set(key, t);
    return t;
  }

  // ── the camera ───────────────────────────────────────────────────────────────
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (!S) return;
    const c = S.cam, g = S.goal;
    if (S.ambient && !S.truth) ambientStep(t);
    if (S.pull && t > S.pull) { S.pull = 0; fitGoal(); S.slow = 1; }
    if (!S.drag) { g.x += S.vel.x; g.y += S.vel.y; S.vel.x *= 0.9; S.vel.y *= 0.9; }
    const k = S.ambient ? 0.018 : S.slow ? 0.035 : 0.16;
    c.x += (g.x - c.x) * k; c.y += (g.y - c.y) * k;
    c.z *= Math.pow(g.z / c.z, S.ambient ? 0.015 : S.slow ? 0.035 : 0.16);
    if (S.slow && Math.abs(Math.log(g.z / c.z)) < 0.01) S.slow = 0;
    draw();
    labels();
    if (S.hot >= 0) placeCard();
    S.frames++;
  }
  function fitZ() {
    const b = G.bounds;
    return Math.min(App.W / (b.x1 - b.x0), (App.H - App.U(236)) / (b.y1 - b.y0)) * 0.97;
  }
  function fitGoal() {
    const b = G.bounds;
    S.goal.x = (b.x0 + b.x1) / 2; S.goal.y = (b.y0 + b.y1) / 2 + App.U(48) / S.fitZ;
    S.goal.z = S.fitZ;
  }
  const toWorld = (mx, my) => ({ x: S.cam.x + (mx - App.W / 2) / S.cam.z, y: S.cam.y + (my - App.H / 2) / S.cam.z });
  function pick(mx, my) {
    const w = toWorld(mx, my), z = S.cam.z;
    let best = -1, bd = 1e9;
    const hubSet = S.hubSet;
    for (let i = 0; i < G.nodes.length; i++) {
      const r = Math.max(9, Math.min(40, (1.5 + G.nodes[i].weight) * (hubSet.has(i) ? 3.4 : 1) * z) * 0.6) / z;
      const dx = P[i * 2] - w.x, dy = P[i * 2 + 1] - w.y;
      const d = dx * dx + dy * dy;
      if (d < r * r && d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // the card for the page under the hand: set in its own face; its rules grouped, the rest listed
  function card(i, said) {
    const nd = G.nodes[i];
    const ed = adj[i].map(ei => G.edges[ei]);
    const asserted = ed.filter(e => !(e.confidence < 1 && PROV[e.provenance] >= 2)).length, inferred = ed.length - asserted;
    const byk = {};
    litOf(i).forEach((ei, j) => { const e = G.edges[ei]; const o = G.nodes[e.source === i ? e.target : e.source]; (byk[e.kind] = byk[e.kind] || { n: 0, shown: [], lit: 0 }).n++; if (j < MAXLIT) byk[e.kind].lit++; if (byk[e.kind].shown.length < 3 && o.ref) byk[e.kind].shown.push(o); });
    const kinds = Object.keys(byk).sort((a, b) => byk[b].n - byk[a].n).slice(0, 5);
    const rest = Math.max(0, ed.length - MAXLIT);
    S.card.className = 'g-card';
    S.card.innerHTML = '<div class="gc-t ' + FACE[PROV[nd.provenance] || 0] + (nd.ref ? '' : ' syn') + '">' + App.esc(nd.label) + '</div>' +
      '<div class="gc-m">' + nd.type + ' · ' + nd.year + ' · <i>' + App.esc(G.clusters[nd.cluster].name) + '</i> · ' + asserted + ' asserted, ' + inferred + ' inferred</div>' +
      (kinds.length ? '<div class="gc-k">' + kinds.map(k => '<div><b>' + App.esc(k) + '</b> ' + byk[k].n + (byk[k].shown.length ? ' — ' + byk[k].shown.map(o => '<span class="' + FACE[PROV[o.provenance] || 0] + '">' + App.esc(o.label.length > 34 ? o.label.slice(0, 32) + '…' : o.label) + '</span>').join(', ') : '') + '</div>').join('') + '</div>' : '') +
      (rest ? '<div class="gc-m">forty rules drawn; ' + rest + ' more are listed, not drawn</div>' : '') +
      '<div class="gc-o">' + (said || (nd.ref && App.hrefOf(nd.ref) ? '<kbd>Enter</kbd> or click: turn to the page' : nd.ref ? 'a thing in the archive' : '<kbd>Enter</kbd> grown in the idiom of the archive; no text behind it')) + '</div>';
  }
  function placeCard() {
    const i = S.hot, c = S.cam;
    const x = (P[i * 2] - c.x) * c.z + App.W / 2, y = (P[i * 2 + 1] - c.y) * c.z + App.H / 2;
    const w = S.card.offsetWidth, h = S.card.offsetHeight;
    let L = x + 26, T = y - h / 2;
    if (L + w > App.W - 20) L = x - 26 - w;
    T = Math.max(84, Math.min(App.H - 80 - h, T));
    S.card.style.transform = 'translate(' + L.toFixed(1) + 'px,' + T.toFixed(1) + 'px)';
  }
  function hover(i) {
    if (i === S.hot) return;
    setHot(i);
    if (i >= 0) { card(i); S.card.style.display = ''; } else S.card.style.display = 'none';
  }
  function open(i) {
    const nd = G.nodes[i];
    const href = nd.ref && App.hrefOf(nd.ref);
    if (href) {
      const c = S.cam, x = (P[i * 2] - c.x) * c.z + App.W / 2, y = (P[i * 2 + 1] - c.y) * c.z + App.H / 2;
      App.go(href, { left: x - 30, top: y - 20, width: 60, height: 40 });
      return;
    }
    // a grown page answers, rather than doing nothing
    if (S.hot !== i) hover(i);
    card(i, nd.ref ? 'This is in the archive but has no page of its own to open.' : '<b>Nothing to open.</b> This sort was grown to fill the plain in the archive’s idiom; no one wrote it. Its rules are drawn as the generator made them.');
    S.card.classList.add('said');
  }

  // ── ambient: the eye walks the plain, only along real rules, quoting what it finds ─
  function ambientStep(t) {
    if (t - S.eyeT < 5200) return;
    S.eyeT = t;
    let i = S.eye;
    if (i < 0) i = G.nodes.findIndex(n => n.ref === 'w-moby-dick');
    if (i < 0) i = hubs[0];
    const opts = adj[i].filter(ei => { const e = G.edges[ei]; const j = e.source === i ? e.target : e.source; return !S.seen.has(j); });
    const pool = opts.length ? opts : adj[i];
    pool.sort((a, b) => score(b, i) - score(a, i));
    const ei = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
    const e = G.edges[ei];
    const j = e.source === i ? e.target : e.source;
    S.seen.add(j); if (S.seen.size > 400) S.seen.clear();
    S.eye = j;
    setHot(-1, [ei]);
    stArr[j] = 1; stArr[i] = 2; push();
    S.goal.x = (P[i * 2] + P[j * 2]) / 2; S.goal.y = (P[i * 2 + 1] + P[j * 2 + 1]) / 2;
    const span = Math.hypot(P[i * 2] - P[j * 2], P[i * 2 + 1] - P[j * 2 + 1]);
    S.goal.z = Math.max(S.fitZ * 1.6, Math.min(S.fitZ * 9, App.W * 0.5 / Math.max(1, span)));
    const a = G.nodes[i], b = G.nodes[j];
    const inferred = e.confidence < 1 && PROV[e.provenance] >= 2;
    const who = inferred ? 'inferred by ' + A.agent(e.provenance).short + ', ' + e.confidence.toFixed(2) : e.kind + ', asserted by ' + (e.provenance === 'human' ? 'her' : 'the book');
    const q = (nd) => { const x = nd.ref ? excerpt(nd, 90) : ''; return '<span class="cap-n ' + FACE[PROV[nd.provenance] || 0] + '">' + App.esc(short(nd.label)) + '</span>' + (x ? '<span class="cap-q ' + FACE[PROV[nd.provenance] || 0] + '">“' + App.esc(x) + '”</span>' : '<span class="cap-q syn">grown, not written</span>'); };
    S.caption.innerHTML = '<div class="cap-a">' + q(a) + '</div><em class="' + (inferred ? 'dot c-' + App.V[e.provenance].k : '') + '">' + App.esc(who) + '</em><div class="cap-a">' + q(b) + '</div>';
  }
  const short = (s) => s.length > 48 ? s.slice(0, 46) + '…' : s;
  function score(ei, i) { const e = G.edges[ei]; const j = e.source === i ? e.target : e.source; const n = G.nodes[j]; return (n.ref ? 3 : 0) + n.weight + (G.nodes[i].cluster !== n.cluster ? 1.2 : 0) + Math.random(); }

  function setAmbient(on) {
    S.ambient = on;
    document.body.classList.toggle('ambient', on);
    if (on) { S.truth = false; S.eye = S.hot >= 0 ? S.hot : -1; S.eyeT = -1e9; S.seen = new Set(); S.card.style.display = 'none'; S.hot = -1; }
    else { setHot(-1); S.caption.innerHTML = ''; }
    legend(); direct();
  }
  function setTruth(on) {
    S.truth = on;
    if (on && S.ambient) setAmbient(false);
    S.vel.x = S.vel.y = 0;
    legend(); direct();
  }

  function legend() {
    S.legend.innerHTML =
      '<div class="lg-rule"><b>Only a rule is a relationship:</b> solid black, asserted by a person or a book; dotted in a glossator’s ink, inferred, the gaps widening with its doubt. A pale sort was grown to fill the plain and has no text behind it.</div>' +
      '<div class="lg-case"><span>¶</span> work <span>§</span> author <span>†</span> passage <span>*</span> note <span>‡</span> scene <span>※</span> motif <span>⁂</span> memory <span>÷</span> hypothesis <span>☞</span> discovery <span><i>a</i></span> character <span class="sup">⁵</span> thirty-two rules or more</div>' +
      '<div class="lg-ink"><span class="c-book">the book</span> <span class="c-h">Ines</span> <span class="c-cl">Claude</span> <span class="c-cx">Codex</span> <span class="c-ag">Antigravity</span>' + (S.truth ? ' &nbsp;— <b>H</b>: nothing moves; every rule is printed' : '') + '</div>';
  }
  function direct() {
    if (S.ambient) { App.direct([]); return; }
    App.direct([
      { k: 'drag', t: 'move' }, { k: 'wheel', t: 'nearer' }, { k: 'F', t: 'the whole plain', fn: () => { fitGoal(); } },
      { k: 'A', t: 'ambient', fn: () => setAmbient(true) }, { k: 'H', t: S.truth ? 'let it move' : 'only what is true', fn: () => setTruth(!S.truth) },
      { k: 'O', t: order === 'date' ? 'impose by rules' : 'impose by date', fn: () => reorder() },
      { k: '[', t: 'the library' }
    ]);
  }
  function reorder() {
    const q = Q(); q.set('order', order === 'date' ? 'degree' : 'date');
    history.replaceState(null, '', location.pathname + '?' + q.toString() + location.hash);
    App.route();
  }

  // where she came from, if the plain has a page for it
  function originOf(hash) {
    const p = (hash || '').slice(1).split('/');
    if (p[0] === 'reader' || p[0] === 'summon') { const t = p[1] || 't-moby-dick-42'; return p[2] && p[2][0] === '@' ? t + ':' + p[2].slice(1) : t; }
    if (p[0] === 'studio') return p[1] && p[2] ? p[1] + '/' + p[2] : 'ms-unlit/07';
    if (p[0] === 'human-memory') return p[1] || 'h-2019-03-17';
    if (p[0] === 'agent-memory') return p[2] || p[1] || 'claude';
    if (p[0] === 'discovery') return p[1] || 'd-01';
    return null;
  }
  // a reference that is not itself on the plain is found through its work or its text
  function nodeFor(ref) {
    if (!ref) return -1;
    let i = G.nodes.findIndex(n => n.ref === ref);
    if (i >= 0) return i;
    const t = A.get(ref.split(':')[0]);
    if (t && t.workId) i = G.nodes.findIndex(n => n.ref === t.workId);
    if (i < 0 && t && t.manuscriptId) i = G.nodes.findIndex(n => n.ref === t.manuscriptId);
    return i;
  }

  function enter(args, st) {
    stage = st;
    prepare();
    try { initGL(); } catch (err) { stage.appendChild(el('div', 'g-nogl f-app', 'The Plain needs WebGL2: ' + App.esc(err.message))); return; }
    const q = Q();
    const hud = q.get('hud') !== '0';
    document.body.classList.toggle('nohud', !hud);
    const host = el('div', 'g-host');
    const labs = el('div', 'g-labs');
    const heads = el('div', 'g-heads');
    host.appendChild(labs); host.appendChild(heads);
    stage.appendChild(host);
    if (!layer) { layer = el('div', 'g-initials'); document.body.insertBefore(layer, document.getElementById('plain')); }
    layer.innerHTML = '';
    S = { cam: { x: 0, y: 0, z: 10 }, goal: { x: 0, y: 0, z: 10 }, vel: { x: 0, y: 0 }, hot: -1, cur: -1, ambient: false, truth: false, eye: -1, eyeT: 0, seen: new Set(), labHost: labs, inits: [], heads: [], frames: 0, year: 2100, hubSet: new Set(hubs) };
    S.fitZ = fitZ();
    labelPool.length = 0;
    S.inits = G.initials.map(t => { const e = el('div', 'g-init', t.ch); layer.appendChild(e); return e; });
    S.heads = G.C.map(cc => { const h = el('div', 'g-hub', App.esc(cc.c.name)); heads.appendChild(h); return h; });
    S.headOrder = G.C.map((c, i) => i).sort((p, q) => G.C[q].c.size - G.C[p].c.size);
    S.card = el('div', 'g-card'); S.card.style.display = 'none'; host.appendChild(S.card);
    S.legend = el('div', 'g-legend'); host.appendChild(S.legend);
    S.caption = el('div', 'g-caption'); host.appendChild(S.caption);
    // the scrubber: the plain as it stood in a given year
    const yrs = G.stats.yearRange || [2011, 2026];
    S.scrub = el('div', 'g-scrub', '<span>' + yrs[0] + '</span><input type="range" min="' + yrs[0] + '" max="' + yrs[1] + '" value="' + yrs[1] + '" aria-label="the plain as it stood in"><span class="g-yr">' + yrs[1] + '</span>');
    host.appendChild(S.scrub);
    const rng = S.scrub.querySelector('input');
    rng.addEventListener('input', () => { S.year = +rng.value >= yrs[1] ? 2100 : +rng.value; S.scrub.querySelector('.g-yr').textContent = rng.value; });
    rng.addEventListener('pointerdown', (e) => e.stopPropagation());
    // where to open: a named focus, where she came from, or the whole plain
    fitGoal();
    S.cam.x = S.goal.x; S.cam.y = S.goal.y; S.cam.z = S.goal.z;
    const focus = q.get('focus');
    const fromPage = App.prevName && App.prevName !== 'graph' && App.prevName !== 'library' && args[0] !== 'all';
    const oi = focus ? nodeFor(focus) : fromPage ? nodeFor(originOf(App.lastPage)) : -1;
    const zq = q.get('zoom'), bz = band();
    if (oi >= 0) {
      S.cur = oi;
      S.goal.x = S.cam.x = P[oi * 2]; S.goal.y = S.cam.y = P[oi * 2 + 1];
      S.goal.z = S.cam.z = zq ? bz[zq] || bz.near : bz.near;
      // from a page: open on its sort, then pull back to the whole plain
      if (!focus && !zq) {
        S.pull = performance.now() + 1500;
        if (App.prevIsland) requestAnimationFrame(() => App.ghost(App.prevIsland, { left: App.W / 2 - 20, top: App.H / 2 - 20, width: 40, height: 40 }));
      }
    } else if (zq && bz[zq]) { S.goal.z = S.cam.z = bz[zq]; }
    setHot(-1);
    App.head('<b>The plain</b> &nbsp;·&nbsp; ' + G.nodes.length.toLocaleString('en') + ' pages · ' + G.edges.length.toLocaleString('en') + ' rules · ' + G.stats.real + ' real', '<span class="sc">ring v</span> &nbsp; every page in the archive, as a sort from the case of marks');
    App.foot(G.clusters.length + ' eddies · by ' + (order === 'date' ? 'date' : 'rules'), S.cur >= 0 ? '<span class="g-from">opened on where you came from</span>' : '');
    legend(); direct();
    bind();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    if (args[0] === 'ambient' || q.get('ambient') === '1') setAmbient(true);
    if (args[0] === 'truth') setTruth(true);
  }

  function bind() {
    let last = null, moved = 0;
    stage.onpointerdown = (e) => {
      if (e.button !== 0) return;
      S.drag = true; moved = 0; last = { x: e.clientX, y: e.clientY, t: performance.now() };
      S.vel.x = S.vel.y = 0; S.pull = 0; S.slow = 0;
      if (S.ambient) setAmbient(false);
      stage.setPointerCapture(e.pointerId);
    };
    stage.onpointermove = (e) => {
      if (S.drag && last) {
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4 && S.hot >= 0) hover(-1);               // the card does not ride along with a pan
        S.goal.x -= dx / S.cam.z; S.goal.y -= dy / S.cam.z;
        S.cam.x -= dx / S.cam.z; S.cam.y -= dy / S.cam.z;
        S.vel.x = -dx / S.cam.z * 0.6; S.vel.y = -dy / S.cam.z * 0.6;
        last = { x: e.clientX, y: e.clientY, t: performance.now() };
        return;
      }
      if (!S.ambient) hover(pick(e.clientX, e.clientY));
    };
    stage.onpointerup = (e) => {
      S.drag = false;
      if (!last) return;
      if (performance.now() - last.t > 80) { S.vel.x = S.vel.y = 0; }
      if (moved < 5) { const i = pick(e.clientX, e.clientY); if (i >= 0) open(i); }
    };
    stage.onwheel = (e) => {
      e.preventDefault();
      if (S.ambient) setAmbient(false);
      S.pull = 0; S.slow = 0;
      if (S.hot >= 0) hover(-1);
      const f = Math.exp(-e.deltaY * 0.0015);
      const nz = Math.max(S.fitZ * 0.5, Math.min(S.fitZ * 60, S.goal.z * f));
      const w = { x: S.goal.x + (e.clientX - App.W / 2) / S.goal.z, y: S.goal.y + (e.clientY - App.H / 2) / S.goal.z };
      S.goal.x = w.x - (e.clientX - App.W / 2) / nz; S.goal.y = w.y - (e.clientY - App.H / 2) / nz;
      S.goal.z = nz;
    };
    stage.onpointerleave = () => { if (!S.ambient) hover(-1); };
  }
  function key(e, typing) {
    if (typing || e.ctrlKey || e.metaKey || e.altKey || !S) return false;
    const k = e.key.toLowerCase();
    const step = 120 / S.goal.z;
    if (k === 'a') { setAmbient(!S.ambient); return true; }
    if (k === 'h') { setTruth(!S.truth); return true; }
    if (k === 'f') { S.pull = 0; fitGoal(); return true; }
    if (k === 'o') { reorder(); return true; }
    if (k === 'enter') { if (S.hot >= 0) open(S.hot); else if (S.cur >= 0) open(S.cur); return true; }
    if (S.ambient && (k.startsWith('arrow') || k === ' ')) { setAmbient(false); return true; }
    if (k === 'arrowleft') { S.goal.x -= step; return true; }
    if (k === 'arrowright') { S.goal.x += step; return true; }
    if (k === 'arrowup') { S.goal.y -= step; return true; }
    if (k === 'arrowdown') { S.goal.y += step; return true; }
    if (k === '+' || k === '=') { S.goal.z = Math.min(S.fitZ * 60, S.goal.z * 1.4); return true; }
    if (k === '-' || k === '_') { S.goal.z = Math.max(S.fitZ * 0.5, S.goal.z / 1.4); return true; }
    return false;
  }
  // Esc: let go of whatever is held — the drift, the card — and nothing else
  function escape() { if (!S) return; if (S.ambient) setAmbient(false); else if (S.hot >= 0) hover(-1); }
  function leave() {
    cancelAnimationFrame(raf); raf = 0;
    document.body.classList.remove('ambient', 'nohud');
    if (layer) layer.innerHTML = '';
    if (stage) { stage.onpointerdown = stage.onpointermove = stage.onpointerup = stage.onwheel = stage.onpointerleave = null; }
    S = null;
  }
  App.surfaces.graph = { enter, key, leave, escape, remake: () => App.route() };
  window.Plain = { state: () => S, nodes: () => G && G.nodes, pos: (i) => S && [(P[i * 2] - S.cam.x) * S.cam.z + App.W / 2, (P[i * 2 + 1] - S.cam.y) * S.cam.z + App.H / 2], hubs: () => hubs, find: (ref) => nodeFor(ref) };
})();
