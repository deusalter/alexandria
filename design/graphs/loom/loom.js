// loom.js — the concordance loom: Alexandria's archive as a woven cloth.
import { weave, KIND, PROV, WK } from './layout.js';
import * as S from './shaders.js';

const A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
const NREQ = +(Q.get('n') || 5000);
const NODES = Math.max(500, Math.min(12000, NREQ));   // the archive's generator stops at 12,000; the chrome says so
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SEED = +(Q.get('seed') || 1);
const $ = (s) => document.querySelector(s);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * t * (t * (6 * t - 15) + 10);

// ------------------------------------------------------------------ palette
// sRGB hex → linear
const lin = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.pow(v / 255, 2.2)); };
const FIBRE = {
  // wefts: the dye names the kind of relation
  echoes: { hex: '#a5452f', name: 'madder', note: 'echoes — a resonance she marked' },
  cites: { hex: '#3b5e98', name: 'indigo', note: 'cites — points at a book or passage' },
  recalls: { hex: '#c9a843', name: 'weld', note: 'recalls — touches a memory' },
  drafts: { hex: '#a3315a', name: 'cochineal', note: 'drafts — feeds a chapter' },
  wrote: { hex: '#e8dfca', name: 'undyed silk', note: 'wrote — an author to a work' },
  contains: { hex: '#cfc4ae', name: 'linen', note: 'contains' },
  annotates: { hex: '#cfc4ae', name: 'linen', note: 'annotates' },
};
const PROVF = {
  book: { hex: '#e9dfc8', name: 'bleached linen', note: 'the book’s words' },
  human: { hex: '#d7a948', name: 'gold-wrapped silk', note: 'hers (and letters to her)' },
  claude: { hex: '#de7650', name: 'safflower', note: 'Claude’s' },
  codex: { hex: '#3f9f8a', name: 'verdigris', note: 'Codex’s' },
  antigravity: { hex: '#8c5bb4', name: 'logwood', note: 'Antigravity’s' },
};
const GOLD = '#d9a441', SILVER = '#8e9397';
// the dyes of the summary weave and the cords, by dye index (see layout.js)
const DYE_HEX = ['#d4c8ad', '#d4c8ad', '#d4c8ad', '#a5452f', '#3b5e98', '#c9a843', '#a3315a', '#de7650', '#d9a441', '#3f9f8a', '#8c5bb4', '#9aa0a5'];
const DYE_NAME = ['linen', '', '', 'madder', 'indigo', 'weld', 'cochineal', 'safflower', 'gold', 'verdigris', 'logwood', 'silver'];
const DYE_NOTE = ['wrote · contains · annotates', '', '', 'echoes', 'cites', 'recalls', 'drafts', 'inferred by Claude', 'bridges she made or sealed', 'inferred by Codex', 'inferred by Antigravity', 'bridges an agent proposed'];
// a dyer's sample book: one natural dye (and mordant) per motif region, ordered so neighbours differ
const DYES = [
  ['#a63a24', 'madder, alum'], ['#2b4672', 'indigo, deep vat'], ['#c9a227', 'weld'], ['#8e1f3f', 'cochineal'],
  ['#4f7aa6', 'woad'], ['#b8742c', 'onion skin'], ['#5a3264', 'logwood'], ['#4d6a3a', 'weld over indigo'],
  ['#c4776a', 'madder, weak bath'], ['#6b4a30', 'walnut hull'], ['#8aa6c1', 'indigo, pale dip'], ['#d3aa4c', 'fustic'],
  ['#7c2a43', 'lac'], ['#727040', 'weld, iron'], ['#cf8592', 'safflower pink'], ['#8a4a32', 'cutch'],
  ['#3a5f6a', 'indigo over fustic'], ['#b23a2e', 'kermes'], ['#6f6d66', 'oak gall'], ['#d98b2b', 'saffron'],
  ['#9c8a54', 'pomegranate rind'], ['#4c5563', 'woad, iron'], ['#d39568', 'madder, chalk'], ['#7a6a58', 'undyed brown wool'],
  ['#7a3a26', 'madder, iron'], ['#879471', 'sage'], ['#a65a7a', 'cochineal, tin'], ['#5f7f9f', 'indigo, second dip'],
];
const GROUNDS = {
  dark: { bg: '#0e0c0b', gWarp: '#3a312a', gWeft: '#362f29', selv: '#4a3d31', nat: ['#d6c9ab', '#8a6c4f', '#bcab8b', '#9d988a', '#a8906b', '#cbc3b1'], ms: '#2f4f85', nb: '#d9cdb2', motif: '#ead9a6', exposure: 1.25, ink: '#e7dcc4', ink2: '#9c917e' },
  linen: { bg: '#e7e0d1', gWarp: '#d9ceb4', gWeft: '#e2d8c1', selv: '#b9ab8c', nat: ['#7d6047', '#a58f6e', '#5e5246', '#8f8571', '#6e5a40', '#9a8466'], ms: '#26406f', nb: '#3a2f27', motif: '#3a2a22', exposure: 1.05, ink: '#2a231d', ink2: '#6f6455' },
};
let groundName = Q.get('ground') === 'linen' ? 'linen' : 'dark';

// ------------------------------------------------------------------ data
const tBuild = performance.now();
const graph = A.makeGraph({ nodes: NODES, seed: SEED });
const T = A.graphToTyped(graph);
const REALN = graph.stats.real;
graph.nodes.forEach((n, i) => { n.real = i < REALN; });   // real records come first; authors are real but have no ref
const tGraph = performance.now() - tBuild;
const LO = weave(A, graph, T, { timePull: +(Q.get('time') || 0.45) });
// each motif region is woven in the dye its name asks for (whiteness in bleached linen, signal in kermes…)
const MOTIF_DYE = {
  'm-whiteness': ['#e6dfcf', 'bleached linen'], 'm-salt': ['#8fa3a8', 'indigo, a faint dip'], 'm-doubt': ['#9a7fb0', 'logwood, faded'],
  'm-memory-art': ['#8e2a48', 'lac'], 'm-blank': ['#d3c39a', 'tussah, undyed'], 'm-archive': ['#6e4c31', 'walnut hull'],
  'm-lighthouse': ['#d98b2b', 'saffron'], 'm-names': ['#b8742c', 'onion skin'], 'm-datum': ['#7a7440', 'weld, iron'],
  'm-forgetting': ['#77736b', 'oak gall'], 'm-sounding': ['#2f4d7e', 'indigo, deep vat'], 'm-wreck': ['#8a4a32', 'cutch'],
  'm-footnote': ['#8aa6c1', 'indigo, pale'], 'm-surveying': ['#d3aa4c', 'fustic'], 'm-tide': ['#4f7aa6', 'woad'],
  'm-islands': ['#4d6a3a', 'weld over indigo'], 'm-fathers': ['#7a3a26', 'madder, iron'], 'm-mothers': ['#c4776a', 'madder, weak bath'],
  'm-fog': ['#9b988f', 'oak gall, pale'], 'm-theuth': ['#9e2246', 'cochineal'], 'm-preservation': ['#879471', 'sage'],
  'm-ruin': ['#9c8a54', 'pomegranate rind'], 'm-circle': ['#d39568', 'madder, chalk'], 'm-snow': ['#a9bfd3', 'indigo, palest'],
  'm-signal': ['#b8352a', 'kermes'], 'm-palimpsest': ['#a65a7a', 'cochineal, tin'], 'm-dark-wood': ['#3f5a3a', 'iron green'],
  'm-threshold': ['#5f7f9f', 'indigo, second dip'],
};
const dyeOfCluster = new Array(graph.clusters.length);
LO.bands.forEach((b, i) => (dyeOfCluster[b.cluster] = MOTIF_DYE[b.motif] || DYES[i % DYES.length]));
const N = graph.nodes.length;
const nodes = graph.nodes;
const TY = {}; graph.types.forEach((t, i) => (TY[t] = i));
const clusterNames = graph.clusters.map((c) => c.name);

const FRINGE = 7, REED = 9;
const cloth = { x0: 0, x1: LO.width, y0: LO.headTop, y1: LO.L + 1.0 };

// ------------------------------------------------------------------ GL
const canvas = $('#gl');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
if (!gl) { $('#fail').hidden = false; throw new Error('WebGL2 unavailable'); }
const extCBF = gl.getExtension('EXT_color_buffer_float');
const extTimer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
if (!extCBF) { $('#fail').hidden = false; $('#fail').textContent = 'This loom needs float render targets (EXT_color_buffer_float).'; throw new Error('no EXT_color_buffer_float'); }

function compile(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); console.error(log, src.split('\n').map((l, i) => i + 1 + ': ' + l).join('\n')); throw new Error(log); }
  return s;
}
function program(vs, fs) {
  const p = gl.createProgram(); gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}
const progGround = program(S.GROUND_VS, S.GROUND_FS);
const progWarp = program(S.WARP_VS, S.WARP_FS);
const progWeft = program(S.WEFT_VS, S.WEFT_FS);
const progKnot = program(S.KNOT_VS, S.KNOT_FS);
const progPost = program(S.GROUND_VS, S.POST_FS);

// focus texture: one byte per node
const FOCUS_W = 1024, FOCUS_H = Math.ceil(N / FOCUS_W);
const focusData = new Uint8Array(FOCUS_W * FOCUS_H);
const focusTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, focusTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, FOCUS_W, FOCUS_H, 0, gl.RED, gl.UNSIGNED_BYTE, focusData);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
let focusDirty = false;

// ---------- warp instances ----------
const pal = () => GROUNDS[groundName];
const warpBySlot = new Int32Array(LO.width + 2).fill(-1);
LO.warps.forEach((w, i) => (warpBySlot[w.x] = i));
const bandOfSlot = new Int16Array(LO.width + 2).fill(-1);
LO.bands.forEach((b, bi) => { for (let x = b.x0; x <= b.x1; x++) bandOfSlot[x] = bi; });
let warpVAO, warpCount, warpBuf;
const mixc = (a, b, t) => a.map((v, k) => v * (1 - t) + b[k] * t);
function warpColour(w) {
  const P = pal();
  const dye = lin(dyeOfCluster[w.cluster][0]);
  if (w.kind === WK.manuscript) return lin(P.ms);
  if (w.kind === WK.notebook) return mixc(dye, lin(P.nb), 0.45);
  if (w.kind === WK.motif) return mixc(dye, [0.02, 0.015, 0.01], 0.25);   // a heavier silk cord, deeper shade
  if (w.kind === WK.agent) return mixc(lin(PROVF[graph.provenances[w.prov]].hex), dye, 0.25);
  // linen takes a dye paler than wool: the warp is a lighter shade of its region's dye
  return mixc(dye, lin('#d8ccb0'), groundName === 'dark' ? 0.3 : 0.1);
}
// dye mask texture
const maskTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, maskTex);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, LO.width, LO.maskRows, 0, gl.RED, gl.UNSIGNED_BYTE, LO.mask);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
function buildWarps() {
  const data = [];
  const top = cloth.y0 - FRINGE, bot = cloth.y1 + REED;
  for (let x = 0; x < LO.width; x++) {
    const wi = warpBySlot[x];
    const selv = x < 3 || x >= LO.width - 3;
    if (wi >= 0) {
      const w = LO.warps[wi];
      const c = warpColour(w);
      const width = w.kind === WK.motif ? 0.86 : 0.64;
      data.push(x, w.y0, w.y1, width, ...c, w.kind, w.node, (x * 0.618) % 1, top + (x % 3) * 0.6, bot);
    } else {
      const c = lin(selv ? pal().selv : pal().gWarp);
      data.push(x, 0, -1, selv ? 0.8 : 0.56, ...c, selv ? WK.selvedge : WK.ground, -1, (x * 0.618) % 1, top + (x % 3) * 0.6 + (selv ? FRINGE : 0), bot);
    }
  }
  const arr = new Float32Array(data);
  warpCount = arr.length / 12;
  if (!warpVAO) { warpVAO = gl.createVertexArray(); warpBuf = gl.createBuffer(); }
  gl.bindVertexArray(warpVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, warpBuf); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
  for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i, 1); }
  gl.bindVertexArray(null);
}

// ---------- weft instances (grouped by step count so short passes use few vertices) ----------
const weftClasses = [];
const SMAX = 12;
const weftRec = LO.wefts;
function buildWefts() {
  const groups = [[], [], []];
  for (let i = 0; i < weftRec.length; i++) {
    const f = weftRec[i];
    const dx = f.x1 - f.x0, dy = Math.abs(f.y1 - f.y0);
    let S = 0;
    if (f.mode === 0 && dy > 0.15) S = Math.min(Math.max(1, Math.round(dx)), SMAX);
    if (f.mode === 0 && T.edgeKind[f.e] === KIND.bridges) S = SMAX;
    groups[f.mode === 3 ? 1 : S === 0 ? 0 : S <= 4 ? 1 : 2].push(i);
  }
  const Ks = [2, 7 * 4 + 2, 7 * SMAX + 2];
  groups.forEach((list, gi) => {
    const fdat = new Float32Array(list.length * 16), udat = new Uint32Array(list.length * 2);
    list.forEach((i, k) => {
      const f = weftRec[i], e = f.e;
      const kind = T.edgeKind[e], prov = T.edgeProvenance[e], conf = T.edgeConfidence[e];
      const wdt = kind === KIND.bridges ? (prov === PROV.human ? 0.46 : 0.22) : kind === KIND.wrote ? 0.3 : 0.44;
      // the pass carries the dye of the region it leaves (its source's motif)
      const src = T.edges[2 * e];
      const dye = lin(dyeOfCluster[T.nodeCluster[src]][0]);
      const back = 0;
      fdat.set([f.x0, f.y0, f.x1, f.y1, f.f0 || 0, f.f1 || 0, f.mode, kind, prov, conf, e, wdt, dye[0], dye[1], dye[2], back], k * 16);
      udat[k * 2] = f.a; udat[k * 2 + 1] = f.b;
    });
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const b1 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, fdat, gl.STATIC_DRAW);
    for (let a = 0; a < 3; a++) { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 64, a * 16); gl.vertexAttribDivisor(a, 1); }
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 64, 48); gl.vertexAttribDivisor(4, 1);
    const b2 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b2); gl.bufferData(gl.ARRAY_BUFFER, udat, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 2, gl.UNSIGNED_INT, 8, 0); gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
    // loops need more points than a straight pass
    const K = gi === 1 ? Math.max(Ks[1], 18) : Ks[gi];
    weftClasses.push({ vao, count: list.length, K: gi === 0 ? 2 : K });
  });
}
// ---------- cords: one per pair of regions, as thick as the relations it carries ----------
let cordVAO, cordCount = 0;
const cordWidth = (n) => Math.min(2.3, 0.26 + 0.11 * Math.sqrt(n));
function buildCords() {
  const C = LO.cords; cordCount = C.length;
  const fdat = new Float32Array(C.length * 16), udat = new Uint32Array(C.length * 2);
  C.forEach((c, k) => fdat.set([c.x0, c.y, c.x1, c.y, 0, 0, 4, c.d1, c.d1, c.d2, -1 - k, cordWidth(c.n), c.share, c.gold > 0 ? 1 : 0, c.silver > 0 ? 1 : 0, 0], k * 16));
  cordVAO = gl.createVertexArray(); gl.bindVertexArray(cordVAO);
  const b1 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, fdat, gl.STATIC_DRAW);
  for (let a = 0; a < 3; a++) { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 64, a * 16); gl.vertexAttribDivisor(a, 1); }
  gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 64, 48); gl.vertexAttribDivisor(4, 1);
  const b2 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b2); gl.bufferData(gl.ARRAY_BUFFER, udat, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 2, gl.UNSIGNED_INT, 8, 0); gl.vertexAttribDivisor(3, 1);
  gl.bindVertexArray(null);
}
// ---------- the summary weave as a texture: one texel per warp slot per row ----------
const brocTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, brocTex);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, LO.width, LO.brocRows, 0, gl.RGBA, gl.UNSIGNED_BYTE, LO.broc);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
const brocCTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, brocCTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, LO.brocCW, LO.brocCR, 0, gl.RGBA, gl.UNSIGNED_BYTE, LO.brocC);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
const dyeCols = new Float32Array(36); DYE_HEX.forEach((h, i) => dyeCols.set(lin(h), i * 3));

// ---------- knots ----------
let knotVAO, knotCount;
const knotNodes = [];
function knotColour(i) { return lin(PROVF[nodes[i].provenance] ? PROVF[nodes[i].provenance].hex : PROVF.book.hex); }
function buildKnots() {
  const data = [];
  knotNodes.length = 0;
  for (let i = 0; i < N; i++) {
    const ty = T.nodeType[i];
    const isW = LO.isWarpNode[i];
    const size = (isW ? 1.05 + 0.6 * nodes[i].weight : 0.5 + 0.75 * nodes[i].weight) * (nodes[i].real ? 1 : -0.9);
    data.push(LO.nx[i], LO.ny[i], size, isW ? 1 : ty, ...knotColour(i), i);
    knotNodes.push(i);
  }
  const arr = new Float32Array(data); knotCount = arr.length / 8;
  if (!knotVAO) knotVAO = gl.createVertexArray();
  gl.bindVertexArray(knotVAO);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
  for (let a = 0; a < 2; a++) { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 32, a * 16); gl.vertexAttribDivisor(a, 1); }
  gl.bindVertexArray(null);
}
buildWarps(); buildWefts(); buildCords(); buildKnots();
const emptyVAO = gl.createVertexArray();

// ---------- render targets ----------
let W = 0, H = 0, dpr = 1, rt = null;
const QUALITY = clamp(+(Q.get('q') || 1), 0.5, 2);
function makeRT(w, h) {
  if (rt) { gl.deleteFramebuffer(rt.msFB); gl.deleteFramebuffer(rt.fb); gl.deleteRenderbuffer(rt.cRB); gl.deleteRenderbuffer(rt.dRB); gl.deleteTexture(rt.cTex); gl.deleteTexture(rt.dTex); }
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  const msFB = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, msFB);
  const cRB = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, cRB); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA16F, w, h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, cRB);
  const dRB = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, dRB); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dRB);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const cTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, cTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cTex, 0);
  const dTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, dTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, dTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  rt = { msFB, fb, cRB, dRB, cTex, dTex, w, h, samples };
}
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2) * QUALITY;
  const cw = Math.round(innerWidth * dpr), ch = Math.round(innerHeight * dpr);
  if (cw === W && ch === H) return;
  W = cw; H = ch; canvas.width = W; canvas.height = H;
  makeRT(W, H);
}
resize();
addEventListener('resize', () => { resize(); labelsDirty = true; });

// ------------------------------------------------------------------ camera
const cam = { x: 0, y: 0, z: 1, logZ: 0, tLogZ: 0, vx: 0, vy: 0, anchor: null, drag: false, tilt: 0, tTilt: 0, fly: null };
const CSS = () => ({ w: innerWidth, h: innerHeight });
// zoom is stored as CSS px per world unit; GL uses device px
function fitView() {
  const { w, h } = CSS();
  const top = cloth.y0 - FRINGE - 1, bot = cloth.y1 + REED;
  const zx = (w - 230) / (cloth.x1 - cloth.x0 + 4), zy = (h - 190 - 160) / (bot - top);
  const z = Math.min(zx, zy);
  return { x: (cloth.x0 + cloth.x1) / 2, y: (top + bot) / 2 - 15 / z, z };
}
const ZMIN = () => fitView().z * 0.55;
let ZMAX = 160;
function setView(v) { cam.x = v.x; cam.y = v.y; cam.z = v.z; cam.logZ = cam.tLogZ = Math.log(v.z); cam.vx = cam.vy = 0; cam.anchor = null; }
setView(fitView());
const DEFAULT_VIEW = fitView();
function screenToWorld(sx, sy) {
  const { w, h } = CSS();
  const px = sx - w / 2, py = sy - h / 2;
  const sn = Math.sin(cam.tilt), cs = Math.cos(cam.tilt), D = 2.2 * h;
  const Y = py / (cs + py * sn / D);
  const wv = 1 - Y * sn / D;
  return [cam.x + px * wv / cam.z, cam.y + Y / cam.z];
}
function worldToScreen(x, y) {
  const { w, h } = CSS();
  const X = (x - cam.x) * cam.z, Y = (y - cam.y) * cam.z;
  const sn = Math.sin(cam.tilt), cs = Math.cos(cam.tilt), D = 2.2 * h;
  const wv = 1 - Y * sn / D;
  return [w / 2 + X / wv, h / 2 + Y * cs / wv, 1 / wv];
}
// van Wijk & Nuij smooth zoom-pan
function flyPath(a, b, rho = 1.25) {
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  if (d2 < 1e-10) { const S = Math.log(b.w / a.w) / rho; return { at: (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) }), length: Math.abs(S) }; }
  const d1 = Math.sqrt(d2);
  const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  return { at: (t) => { const s = t * S, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; }, length: Math.abs(S) };
}
function flyTo(x, y, z, opts = {}) {
  const { w } = CSS();
  const a = { x: cam.x, y: cam.y, w: w / cam.z }, b = { x, y, w: w / clamp(z, ZMIN(), ZMAX) };
  const path = flyPath(a, b, opts.rho || 1.25);
  const dur = opts.dur || clamp(path.length * 900 * 1.6, 700, 4200);
  cam.fly = { path, t0: now, dur, done: opts.done };
  cam.vx = cam.vy = 0; cam.anchor = null;
}
function updateCamera(dt) {
  if (cam.fly) {
    const t = clamp((now - cam.fly.t0) / cam.fly.dur, 0, 1);
    const p = cam.fly.path.at(smooth(t));
    const { w } = CSS();
    cam.x = p.x; cam.y = p.y; cam.z = w / p.w; cam.logZ = cam.tLogZ = Math.log(cam.z);
    if (t >= 1) { const d = cam.fly.done; cam.fly = null; d && d(); }
  } else {
    const k = 1 - Math.exp(-dt / 0.09);
    cam.logZ += (cam.tLogZ - cam.logZ) * k; cam.z = Math.exp(cam.logZ);
    if (cam.anchor) {
      const { w, h } = CSS();
      // keep the world point under the cursor fixed (exact for tilt 0, close otherwise)
      const [wx, wy] = screenToWorld(cam.anchor.sx, cam.anchor.sy);
      cam.x += cam.anchor.w[0] - wx; cam.y += cam.anchor.w[1] - wy;
      if (Math.abs(cam.tLogZ - cam.logZ) < 1e-4) cam.anchor = null;
      void w; void h;
    }
    if (!cam.drag) {
      cam.x += cam.vx * dt; cam.y += cam.vy * dt;
      const decay = Math.exp(-dt / 0.33); cam.vx *= decay; cam.vy *= decay;
    }
    // keyboard pan
    const sp = 520 / cam.z;
    if (panKey('ArrowLeft') || panKey('a')) cam.x -= sp * dt;
    if (panKey('ArrowRight') || panKey('d')) cam.x += sp * dt;
    if (panKey('ArrowUp') || panKey('w')) cam.y -= sp * dt;
    if (panKey('ArrowDown') || panKey('s')) cam.y += sp * dt;
  }
  // stay over the cloth
  const m = 40 / cam.z;
  cam.x = clamp(cam.x, cloth.x0 - m - 120 / cam.z, cloth.x1 + m + 120 / cam.z);
  cam.y = clamp(cam.y, cloth.y0 - FRINGE - 200 / cam.z, cloth.y1 + REED + 200 / cam.z);
  cam.tilt += (cam.tTilt - cam.tilt) * (1 - Math.exp(-dt / 0.35));
}

// ------------------------------------------------------------------ state
let now = performance.now(), tStart = now, last = now;
let deco = Q.get('deco') === '0' ? 0 : 1, decoT = deco;
// the fell: the cloth is woven above it. On arrival the cloth weaves itself down in a few seconds; in ambient mode it is woven year by year
let fell = (deco && !REDUCED && Q.get('ambient') !== '1') ? LO.headTop - 2 : cloth.y1;
let layE = -1, layX = 0;      // the relation the shuttle is laying, and how far across it has got
let indiv = 0, blockMix = 1;
let hover = -1, hoverWarp = -1, hoverCord = -1, selected = -1;
let pageOpen = false;
let focusOn = 0, pull = 0;
const keys = new Set();
let labelsDirty = true;
let ambient = Q.get('ambient') === '1';
let showHud = Q.get('hud') === '1';
let showLegend = Q.get('legend') === '1';
let lightAz = 0;
let kindMix = 0;
// the shuttle crosses the fell slowly; the reed beats each pick in (decoration)
let shuttleX = 0, beat = 0, shuttleDir = 1, shuttleT = 0;
const kindVisible = new Float32Array(9).fill(1);

// adjacency helpers
const neighbours = (i) => { const out = []; for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) out.push(T.adjNeighbors[k]); return out; };
const edgesOf = (i) => { const out = []; for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) out.push(T.adjEdges[k]); return out; };
let focusSet = [];
// A hub must stay readable: at most forty relations are drawn for the focus, chosen round-robin across
// groups of (kind, destination) so every group is represented; the rest are listed on its label.
const MAXREL = 40;
const KIND_ORDER = ['bridges', 'inferred', 'echoes', 'cites', 'recalls', 'drafts', 'wrote', 'annotates', 'contains'];
function planRelations(f) {
  const groups = new Map();
  for (let k = T.adjOffsets[f]; k < T.adjOffsets[f + 1]; k++) {
    const e = T.adjEdges[k], j = T.adjNeighbors[k];
    const kind = graph.edgeKinds[T.edgeKind[e]];
    const wj = LO.warps[LO.warpOf[j]];
    const dest = LO.isWarpNode[j] ? warpLabel(LO.warpOf[j]) : warpLabel(wj.group ?? LO.warpOf[j]);
    const key = kind + '|' + dest;
    if (!groups.has(key)) groups.set(key, { kind, dest, list: [] });
    groups.get(key).list.push({ e, j, out: T.edges[2 * e] === f });
  }
  const gs = [...groups.values()];
  for (const g of gs) g.list.sort((a, b) => (nodes[b.j].real ? 1 : 0) - (nodes[a.j].real ? 1 : 0) || nodes[b.j].degree - nodes[a.j].degree);
  gs.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.list.length - a.list.length);
  const shown = new Set(); let total = 0;
  for (const g of gs) { g.shown = 0; total += g.list.length; }
  for (let round = 0; shown.size < MAXREL; round++) {
    let any = false;
    for (const g of gs) { if (round < g.list.length && shown.size < MAXREL) { shown.add(g.list[round].j); g.shown++; any = true; } }
    if (!any) break;
  }
  return { groups: gs, shown, total };
}
let focusPlan = null;
function setFocus() {
  for (const i of focusSet) focusData[i] = 0;
  focusSet = [];
  const put = (i, v) => { if (focusData[i] < v) { focusData[i] = v; focusSet.push(i); } };
  const f = selected >= 0 ? selected : hover;
  focusPlan = null;
  if (f >= 0) {
    put(f, 255);
    focusPlan = planRelations(f);
    for (const j of focusPlan.shown) put(j, 150);
    for (const j of neighbours(f)) put(j, 90);
  }
  if (selected >= 0 && hover >= 0 && hover !== selected) put(hover, 140);
  focusDirty = true;
}

// ------------------------------------------------------------------ picking
const warpStations = LO.warps.map((w) => w.stations.map((i) => [LO.ny[i], i]).sort((a, b) => a[0] - b[0]));
function pick(sx, sy) {
  const [x, y] = screenToWorld(sx, sy);
  const r = Math.max(0.75, 7 / cam.z);
  let best = -1, bd = Infinity;
  for (let s = Math.floor(x - r - 0.5); s <= Math.ceil(x + r + 0.5); s++) {
    const wi = warpBySlot[s]; if (wi === undefined || wi < 0) continue;
    const list = warpStations[wi];
    // binary search near y
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (list[m][0] < y - r - 1) lo = m + 1; else hi = m; }
    for (let k = lo; k < list.length && list[k][0] <= y + r + 1; k++) {
      const i = list[k][1];
      const ox = T.nodeType[i] === TY.note ? 0.32 : 0;
      const d = Math.hypot(LO.nx[i] + ox - x, (LO.ny[i] - y) * 0.8);
      if (d < r && d < bd) { bd = d; best = i; }
    }
    const w = LO.warps[wi];
    if (w.node >= 0) { const d = Math.hypot(w.x - x, LO.ny[w.node] - y); if (d < r * 1.4 && d < bd) { bd = d; best = w.node; } }
  }
  let warp = -1;
  const s = Math.round(x);
  if (Math.abs(x - s) < Math.max(0.42, 3 / cam.z) && y > cloth.y0 - FRINGE && y < cloth.y1 + 2) warp = warpBySlot[s] ?? -1;
  if (best < 0 && warp >= 0 && LO.warps[warp].node >= 0 && y > LO.warps[warp].y0 - 1 && y < LO.warps[warp].y1 + 1) best = LO.warps[warp].node;
  let cord = -1;
  if (best < 0) {
    const r2 = Math.max(0.7, 5 / cam.z);
    let bd2 = Infinity;
    LO.cords.forEach((c, k) => { if (x < c.x0 - 0.5 || x > c.x1 + 0.5) return; const d = Math.abs(y - c.y) - cordWidth(c.n) * 0.5; if (d < r2 && d < bd2) { bd2 = d; cord = k; } });
    if (cord >= 0) warp = -1;
  }
  return { node: best, warp, cord };
}

// ------------------------------------------------------------------ input
let pointer = { x: -1, y: -1, down: null, moved: 0 };
canvas.addEventListener('wheel', (e) => {
  e.preventDefault(); wake();
  cam.fly = null;
  const dz = -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016);
  cam.tLogZ = clamp(cam.tLogZ + dz, Math.log(ZMIN()), Math.log(ZMAX));
  cam.anchor = { sx: e.clientX, sy: e.clientY, w: screenToWorld(e.clientX, e.clientY) };
}, { passive: false });
canvas.addEventListener('pointerdown', (e) => {
  wake(); cam.fly = null; cam.drag = true; cam.vx = cam.vy = 0; cam.anchor = null;
  pointer.down = { x: e.clientX, y: e.clientY }; pointer.moved = 0;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (ambient && (Math.abs(e.movementX) + Math.abs(e.movementY) > 2)) wake();
  pointer.x = e.clientX; pointer.y = e.clientY;
  if (cam.drag && pointer.down) {
    const [ax, ay] = screenToWorld(e.clientX - e.movementX, e.clientY - e.movementY);
    const [bx, by] = screenToWorld(e.clientX, e.clientY);
    const dx = ax - bx, dy = ay - by;
    cam.x += dx; cam.y += dy;
    pointer.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
    const dt = Math.max(1 / 240, lastDt);
    cam.vx += (dx / dt - cam.vx) * 0.35; cam.vy += (dy / dt - cam.vy) * 0.35;
  }
  hoverDirty = true;
});
canvas.addEventListener('pointerup', (e) => {
  cam.drag = false;
  if (pointer.down && pointer.moved < 5) { cam.vx = cam.vy = 0; const p = pick(e.clientX, e.clientY); select(p.node, true); }
  pointer.down = null;
});
canvas.addEventListener('pointerleave', () => { pointer.x = -1; hoverDirty = true; });
canvas.addEventListener('dblclick', (e) => { if (ambient) return; const p = pick(e.clientX, e.clientY); if (p.node >= 0) { select(p.node, false); openPage(p.node); } });
let hoverDirty = false;
function updateHover() {
  if (!hoverDirty) return; hoverDirty = false;
  let h = -1, hw = -1, hc = -1;
  if (pointer.x >= 0 && !cam.drag && !ambient && !pageOpen) { const p = pick(pointer.x, pointer.y); h = p.node; hw = p.warp; hc = p.cord; }
  if (h !== hover || hw !== hoverWarp || hc !== hoverCord) { hover = h; hoverWarp = hw; hoverCord = hc; setFocus(); updateTip(); }
}

function select(i, fly) {
  if (i === selected) { if (i >= 0 && fly) openCard(i); return; }
  selected = i; pullStart = now;
  setFocus();
  if (i >= 0) {
    openCard(i);
    if (fly) {
      const z = Math.max(cam.z, 14);
      if (cam.z < 6) flyTo(LO.nx[i] + 6, LO.ny[i], z);
    }
  } else closeCard();
  labelsDirty = true;
}
let pullStart = 0;

// Keys. A and D are both WASD pan keys and the brief's ambient / decoration toggles:
// a tap (released within 230 ms) toggles, holding pans. Shift+A / Shift+D always toggle.
const heldAt = new Map();
addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const k = e.key;
  if (ambient) { wake(); return; }
  if (k === '/') { e.preventDefault(); openSearch(); return; }
  if (pageOpen) { if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); closePage(); } return; }
  if (k === 'Enter') { const i = selected >= 0 ? selected : hover; if (i >= 0) { if (selected !== i) select(i, false); openPage(i); } return; }
  if (k === 'Escape') {
    if (cardOpen >= 0) closeCard();
    else if (selected >= 0) select(-1);
    else flyTo(DEFAULT_VIEW.x, DEFAULT_VIEW.y, DEFAULT_VIEW.z);
    return;
  }
  if (k === '0' || k === 'Home') { flyTo(DEFAULT_VIEW.x, DEFAULT_VIEW.y, DEFAULT_VIEW.z); return; }
  if (k === '+' || k === '=') { zoomKey(0.5); return; }
  if (k === '-' || k === '_') { zoomKey(-0.5); return; }
  if (k === 'D') { toggleDeco(); return; }
  if (k === 'A') { setAmbient(!ambient); return; }
  if (k === 'd' || k === 'a') { if (!e.repeat) heldAt.set(k, performance.now()); keys.add(k); return; }
  if (k === 'L' || k === 'l') { showLegend = !showLegend; $('#legend').classList.toggle('on', showLegend); return; }
  if (k === 'P' || k === 'p') { showHud = !showHud; $('#hud').classList.toggle('on', showHud); return; }
  if (k === 'T' || k === 't') { cam.tTilt = cam.tTilt > 0.01 ? 0 : 0.5; return; }
  if (k === 'G' || k === 'g') { setGround(groundName === 'dark' ? 'linen' : 'dark'); return; }
  keys.add(k);
});
addEventListener('keyup', (e) => {
  const k = e.key;
  if ((k === 'a' || k === 'd') && heldAt.has(k)) {
    const held = performance.now() - heldAt.get(k); heldAt.delete(k);
    if (held < 230 && document.activeElement?.tagName !== 'INPUT') { if (k === 'd') toggleDeco(); else if (!ambient) setAmbient(true); }
  }
  keys.delete(k); keys.delete(k.toLowerCase());
});
const panKey = (k) => keys.has(k) && (k !== 'a' && k !== 'd' || performance.now() - (heldAt.get(k) || 0) > 230);
function zoomKey(d) { cam.fly = null; cam.tLogZ = clamp(cam.tLogZ + d, Math.log(ZMIN()), Math.log(ZMAX)); cam.anchor = { sx: innerWidth / 2, sy: innerHeight / 2, w: screenToWorld(innerWidth / 2, innerHeight / 2) }; }

let decoMsgT = 0;
function toggleDeco() { deco = deco ? 0 : 1; if (!deco && !ambient) fell = cloth.y1; const ds = $('#decoState'); ds.textContent = deco ? 'decoration back on: ground, drape, light' : 'decoration off — every mark left is data'; clearTimeout(decoMsgT); if (deco) decoMsgT = setTimeout(() => { if (deco) ds.textContent = ''; }, 1800); document.body.classList.toggle('nodeco', !deco); labelsDirty = true; }
function setGround(name) { groundName = name; document.body.dataset.ground = name; buildWarps(); buildKnots(); labelsDirty = true; }
document.body.dataset.ground = groundName;

// ------------------------------------------------------------------ labels
const host = $('#labels');
const mast = $('#mast');
// region names: set in the roman of the label set, slanted over the head of the cloth at far zoom,
// and as a flat running head over the region in view at mid zoom
const bandEls = LO.bands.map((b) => {
  const el = document.createElement('div'); el.className = 'band';
  el.innerHTML = `<span class="bn">${b.name}</span>`;
  host.appendChild(el); return el;
});
const bandFlat = LO.bands.map((b) => {
  const el = document.createElement('div'); el.className = 'bandf';
  el.innerHTML = `<span>${b.name}</span>`;
  host.appendChild(el); return el;
});
// cord stubs at mid zoom carry their destination at the tip
const stubPool = [], stubShown = new Map();
const yearEls = LO.yearRows.map((r) => { const el = document.createElement('div'); el.className = 'year'; el.textContent = r.year; host.appendChild(el); return el; });
const warpPool = [], warpShown = new Map();
const nodePool = [], nodeShown = new Map();
const meas = document.createElement('canvas').getContext('2d');
const warpOrder = LO.warps.map((w, i) => i).filter((i) => LO.warps[i].part === undefined || LO.warps[i].part === 0)
  .sort((a, b) => warpPriority(b) - warpPriority(a));
function warpPriority(i) { const w = LO.warps[i]; return (w.node >= 0 ? nodes[w.node].degree : w.stations.length * 0.5) + (w.kind === WK.motif ? 40 : 0) + (w.kind === WK.manuscript ? 300 : 0); }
const stationOrder = [];
for (let i = 0; i < N; i++) if (!LO.isWarpNode[i]) stationOrder.push(i);
stationOrder.sort((a, b) => (nodes[b].degree + (nodes[b].real ? 6 : 0)) - (nodes[a].degree + (nodes[a].real ? 6 : 0)));
const shortLabel = (i) => { const s = nodes[i].label; return s.length > 64 ? s.slice(0, 62) + '…' : s; };
const warpLabel = (wi) => { const w = LO.warps[wi]; return w.node >= 0 ? nodes[w.node].label : w.label; };

function zoomBands() {
  const z = cam.z / DEFAULT_VIEW.z; // 1 = whole cloth
  const lz = Math.log2(z);
  return { far: 1 - smoothstep(1.2, 2.4, lz), mid: smoothstep(1.0, 2.0, lz), near: smoothstep(3.1, 4.0, lz), lz };
}
function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

let lastDeclutter = 0;
function updateLabels(force) {
  const { w: cw, h: ch } = CSS();
  const zb = zoomBands();
  host.style.setProperty('--far', zb.far.toFixed(3));
  mast.style.opacity = 1;   // the title and the honesty rule stay legible at every zoom (the scrim keeps labels from running under them)
  // cluster names: woven along the head of the cloth (sticky to the top of the window when the head scrolls away)
  const [, headSy] = worldToScreen(cam.x, cloth.y0 - FRINGE - 1);
  const topY = Math.max(headSy, 112);
  LO.bands.forEach((b, i) => {
    const [sx0] = worldToScreen(b.x0 - 0.5, cloth.y0); const [sx1] = worldToScreen(b.x1 + 0.5, cloth.y0);
    const el = bandEls[i];
    const wpx = sx1 - sx0;
    const vis = sx1 > -40 && sx0 < cw + 40 && wpx > 12;
    el.style.opacity = vis ? (1 - zb.mid).toFixed(3) : 0;
    el.style.transform = `translate3d(${Math.round((sx0 + sx1) / 2)}px, ${Math.round(topY - 6)}px, 0)`;
    // flat running head: centred on the part of the region that is in view
    const fl = bandFlat[i];
    const a = Math.max(sx0, 16), bb = Math.min(sx1, cw - 16);
    const fvis = bb - a > 110;
    fl.style.opacity = fvis ? (zb.mid * (1 - 0.6 * zb.near)).toFixed(3) : 0;
    if (fvis) fl.style.transform = `translate3d(${Math.round((a + bb) / 2)}px, 16px, 0)`;
  });
  updateStubs(zb, cw, ch);
  // year ruler along the left selvedge
  const [lx] = worldToScreen(cloth.x0 - 1.5, 0);
  const rulerX = Math.max(lx, 64);
  let lastYS = -1e9;
  LO.yearRows.forEach((r, i) => {
    const [, sy] = worldToScreen(cloth.x0, r.y);
    const el = yearEls[i];
    const show = sy > 120 && sy < ch - 40 && sy - lastYS > 15;
    if (show) lastYS = sy;
    el.style.opacity = show ? 1 : 0;
    el.style.transform = `translate3d(${Math.round(rulerX)}px, ${Math.round(sy)}px, 0)`;
  });
  // warp labels: the threading chart along the head, mid zoom and nearer
  const t = performance.now();
  if (!force && t - lastDeclutter < 110) { moveShown(); return; }
  lastDeclutter = t;
  const midA = zb.mid;
  const acceptedW = [];
  if (midA > 0.02) {
    const pxPerSlot = cam.z;
    const minGap = 15;
    const keep = new Set();
    const occ = [];
    const tryW = (wi) => {
      const w = LO.warps[wi];
      const [sx] = worldToScreen(w.x, cloth.y0);
      if (sx < 70 || sx > cw - 8) return;
      for (const o of occ) if (Math.abs(o - sx) < minGap) return;
      occ.push(sx); keep.add(wi);
    };
    for (const wi of warpShown.keys()) tryW(wi);
    let n = 0;
    for (const wi of warpOrder) { if (n++ > 4000 || occ.length > 120) break; if (!keep.has(wi)) tryW(wi); }
    for (const [wi, el] of warpShown) if (!keep.has(wi)) { el.classList.remove('on'); warpShown.delete(wi); warpPool.push(el); }
    for (const wi of keep) if (!warpShown.has(wi)) {
      const el = warpPool.pop() || host.appendChild(Object.assign(document.createElement('div'), { className: 'wl' }));
      const w = LO.warps[wi];
      el.textContent = warpLabel(wi);
      el.dataset.kind = ['work', 'ms', 'motif', 'nb', 'agent', '', ''][w.kind];
      warpShown.set(wi, el); requestAnimationFrame(() => el.classList.add('on'));
    }
    void pxPerSlot;
  } else {
    for (const [wi, el] of warpShown) { el.classList.remove('on'); warpPool.push(el); warpShown.delete(wi); }
  }
  // station labels at near zoom: decluttered rectangles, incumbents first
  const nearA = zb.near;
  if (nearA > 0.02 || selected >= 0) {
    const occ = [];
    const keep = new Set();
    const cell = 64; const grid = new Map();
    const fits = (x0, y0, x1, y1) => {
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) {
        const l = grid.get(gx * 4096 + gy); if (!l) continue;
        for (const r of l) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) return false;
      }
      return true;
    };
    const add = (r) => { occ.push(r); for (let gx = Math.floor(r[0] / cell); gx <= Math.floor(r[2] / cell); gx++) for (let gy = Math.floor(r[1] / cell); gy <= Math.floor(r[3] / cell); gy++) { const k = gx * 4096 + gy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(r); } };
    meas.font = '13px "EB Garamond"';
    const tryN = (i, must) => {
      const ox = T.nodeType[i] === TY.note ? 0.32 : 0;
      const [sx, sy] = worldToScreen(LO.nx[i] + ox, LO.ny[i]);
      if (sx < 40 || sx > cw - 40 || sy < 130 || sy > ch - 30) return;
      const lab = shortLabel(i);
      const wpx = meas.measureText(lab).width + 10;
      const r = [sx + 8, sy - 9, sx + 8 + wpx, sy + 9];
      if (!must && !fits(...r)) return;
      add(r); keep.add(i);
    };
    if (selected >= 0) { tryN(selected, true); for (const j of neighbours(selected)) if (keep.size < 40) tryN(j, false); }
    if (nearA > 0.02) {
      for (const i of nodeShown.keys()) if (!keep.has(i)) tryN(i, false);
      for (const i of stationOrder) { if (keep.size > 160) break; if (!keep.has(i)) tryN(i, false); }
    }
    for (const [i, el] of nodeShown) if (!keep.has(i)) { el.classList.remove('on'); nodeShown.delete(i); nodePool.push(el); }
    for (const i of keep) if (!nodeShown.has(i)) {
      const el = nodePool.pop() || host.appendChild(Object.assign(document.createElement('div'), { className: 'nl' }));
      el.textContent = shortLabel(i); el.dataset.prov = nodes[i].provenance;
      nodeShown.set(i, el); requestAnimationFrame(() => el.classList.add('on'));
    }
  } else {
    for (const [i, el] of nodeShown) { el.classList.remove('on'); nodePool.push(el); nodeShown.delete(i); }
  }
  moveShown();
}
function updateStubs(zb, cw, ch) {
  const a = zb.mid * (1 - zb.near);
  const keep = new Map();
  if (a > 0.05 && !ambient) {
    const stubW = 0.16 * innerWidth / cam.z;
    const occ = [];
    const cand = [];
    LO.cords.forEach((c, k) => {
      const [x0, y0] = worldToScreen(c.x0, c.y), [x1] = worldToScreen(c.x1, c.y);
      if (y0 < 70 || y0 > ch - 70) return;
      const in0 = x0 > 0 && x0 < cw, in1 = x1 > 0 && x1 < cw;
      if (in0 === in1) return;
      const right = in0;
      const [tx] = worldToScreen(right ? c.x0 + stubW : c.x1 - stubW, c.y);
      cand.push({ k, c, tx, ty: y0, right, dest: clusterNames[right ? (bandOfSlot[Math.round(c.x1)] >= 0 ? LO.bands[bandOfSlot[Math.round(c.x1)]].cluster : c.hi) : (bandOfSlot[Math.round(c.x0)] >= 0 ? LO.bands[bandOfSlot[Math.round(c.x0)]].cluster : c.lo)] });
    });
    cand.sort((p, q) => q.c.n - p.c.n);
    meas.font = 'italic 13px "EB Garamond"';
    for (const s of cand) {
      if (keep.size >= 28) break;
      const text = `${s.right ? '' : '← '}${s.dest} · ${s.c.n}${s.right ? ' →' : ''}`;
      const w = meas.measureText(text).width + 8;
      const r = s.right ? [s.tx + 4, s.ty - 9, s.tx + 4 + w, s.ty + 9] : [s.tx - 4 - w, s.ty - 9, s.tx - 4, s.ty + 9];
      if (r[0] < 8 || r[2] > cw - 8) continue;
      if (occ.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) continue;
      occ.push(r); keep.set(s.k, { text, x: r[0], y: r[1] });
    }
  }
  for (const [k, el] of stubShown) if (!keep.has(k)) { el.classList.remove('on'); stubShown.delete(k); stubPool.push(el); }
  for (const [k, v] of keep) {
    let el = stubShown.get(k);
    if (!el) { el = stubPool.pop() || host.appendChild(Object.assign(document.createElement('div'), { className: 'stub' })); stubShown.set(k, el); requestAnimationFrame(() => el.classList.add('on')); }
    if (el.textContent !== v.text) el.textContent = v.text;
    el.style.transform = `translate3d(${Math.round(v.x)}px, ${Math.round(v.y)}px, 0)`;
    el.style.setProperty('--a', a.toFixed(3));
  }
}
function moveShown() {
  const zb = zoomBands();
  const [, headSy] = worldToScreen(cam.x, cloth.y0 - FRINGE - 1);
  const ty = Math.max(headSy - 4, 110);
  for (const [wi, el] of warpShown) {
    const [sx] = worldToScreen(LO.warps[wi].x, cloth.y0);
    el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(ty)}px, 0) rotate(-90deg)`;
    el.style.setProperty('--a', zb.mid.toFixed(3));
  }
  for (const [i, el] of nodeShown) {
    const ox = T.nodeType[i] === TY.note ? 0.32 : 0;
    const [sx, sy] = worldToScreen(LO.nx[i] + ox, LO.ny[i]);
    el.style.transform = `translate3d(${Math.round(sx + 9)}px, ${Math.round(sy - 9)}px, 0)`;
    el.classList.toggle('sel', i === selected);
  }
  if (cardOpen >= 0) placeCard();
}

// ------------------------------------------------------------------ hover tip (a quiet line under the cursor)
const tip = $('#tip');
function kindsOf(i) { const c = {}; for (const e of edgesOf(i)) { const k = graph.edgeKinds[T.edgeKind[e]]; c[k] = (c[k] || 0) + 1; } return c; }
function cordText(c) {
  const parts = c.dyes.map((n, d) => [n, d]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).map(([n, d]) => `${n} ${DYE_NOTE[d]}`);
  return { title: `${clusterNames[c.lo]} · ${clusterNames[c.hi]}`, line: `a cord of ${c.n} relation${c.n > 1 ? 's' : ''} between two regions: ${parts.join(', ')}` };
}
function updateTip() {
  if (hover < 0 && hoverWarp < 0 && hoverCord < 0) { tip.classList.remove('on'); return; }
  let html = '';
  if (hover < 0 && hoverCord >= 0) {
    const t = cordText(LO.cords[hoverCord]);
    html = `<b>${esc(t.title)}</b><i>${esc(t.line)}</i>`;
  } else if (hover >= 0) {
    const n = nodes[hover];
    const wi = LO.warpOf[hover];
    const where = LO.isWarpNode[hover] ? (n.type === 'motif' ? 'motif cord' : 'warp') : 'knot on ' + warpLabel(LO.warps[wi].group ?? wi);
    html = `<b>${esc(n.label)}</b><i>${n.real ? '' : 'generated (no record behind it) · '}${n.type} ·${PROVF[n.provenance]?.note || n.provenance} · ${n.year} · ${where}</i>`;
  } else {
    html = `<b>${esc(warpLabel(LO.warps[hoverWarp].group ?? hoverWarp))}</b><i>${['a book', 'her manuscript', 'motif cord', 'her notebooks, in date order', 'an agent’s memory, in date order'][LO.warps[hoverWarp].kind]}</i>`;
  }
  tip.innerHTML = html; tip.classList.add('on');
}
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// ------------------------------------------------------------------ the sewn-in label (opened node)
const card = $('#card');
let cardOpen = -1;
function realText(ref) {
  if (!ref) return null;
  try {
    const item = A.get(ref);
    let text = A.textOf ? A.textOf(ref) : '';
    if (item && item.quote && (!text || text.length < 10)) text = item.quote;
    if (item && item.claim) text = item.claim;
    if (item && item.thesis) text = item.thesis;
    if (item && item.gloss && !text) text = item.gloss;
    return { item, text };
  } catch (e) { return null; }
}
function trimQuote(t, n = 420) {
  if (!t) return '';
  t = t.replace(/\*/g, '').replace(/\n{2,}/g, '\n');
  if (t.length <= n) return t;
  const cut = t.slice(0, n); const p = cut.lastIndexOf(' ');
  return cut.slice(0, p > 200 ? p : n) + ' …';
}
const AGENT = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
const kindHex = (k) => k === 'bridges' ? GOLD : k === 'inferred' ? PROVF.claude.hex : (FIBRE[k] || FIBRE.contains).hex;
// every relation as a lettered line: direction, the other end, whose hand made it, and (for an inference) how sure
function relLine(r) {
  const e = r.e, j = r.j;
  const pv = graph.provenances[T.edgeProvenance[e]];
  const inf = graph.edgeKinds[T.edgeKind[e]] === 'inferred';
  const hand = pv === 'book' ? '' : pv === 'human' ? '<span class="hand h">hers</span>' : `<span class="hand" data-p="${pv}">${AGENT[pv]}${inf ? ' · ' + T.edgeConfidence[e].toFixed(2) : ''}</span>`;
  const lab = nodes[j].label.length > 46 ? nodes[j].label.slice(0, 44) + '…' : nodes[j].label;
  return `<div class="rl"><span class="ar">${r.out ? '→' : '←'}</span><span class="ot${nodes[j].real ? '' : ' gen'}">${esc(lab)}</span>${hand}</div>`;
}
function relationLeaf(plan, LIM = 12, PER = 3) {
  const byKind = new Map();
  for (const g of plan.groups) { if (!byKind.has(g.kind)) byKind.set(g.kind, []); byKind.get(g.kind).push(g); }
  let html = '', n = 0;
  for (const [kind, gs] of byKind) {
    const tot = gs.reduce((s2, g) => s2 + g.list.length, 0);
    const implicit = kind === 'contains' || kind === 'annotates';
    html += `<div class="rk"><span class="sw" style="--c:${kindHex(kind)}"></span><span class="rkn">${kind}</span><span class="rkc">${tot}</span>${implicit ? '<span class="rki">carried by the warp</span>' : ''}</div>`;
    let m = 0; const left = new Set();
    for (const g of gs) for (const r of g.list) { if (n < LIM && m < PER) { html += relLine(r); n++; m++; } else left.add(g.dest); }
    if (tot > m) html += `<div class="rl more">and ${tot - m} more ${left.size > 1 ? `across ${left.size} warps` : `on ${esc([...left][0])}`}</div>`;
  }
  return html;
}
function openCard(i) {
  cardOpen = i;
  const n = nodes[i];
  const rt2 = realText(n.ref);
  const wi = LO.warpOf[i];
  const warpName = warpLabel(LO.warps[wi].group ?? wi);
  const pv = PROVF[n.provenance] || PROVF.book;
  const plan = planRelations(i);
  const kinds = relationLeaf(plan, 10, plan.groups.length > 6 ? 2 : 3);
  let body = '';
  if (rt2 && rt2.text) {
    body = `<blockquote>${esc(trimQuote(rt2.text))}</blockquote>`;
    const date = A.dateOf && A.dateOf(n.ref);
    const src = A.label ? A.label(n.ref) : n.ref;
    body += `<p class="src">${esc(src)}${date ? ' · ' + A.formatDate(date) : ''}</p>`;
    if (rt2.item && rt2.item.confidence !== undefined && typeof rt2.item.confidence === 'number') body += `<p class="src">${pv.note.replace(/’s$/, '')}’s confidence ${rt2.item.confidence.toFixed(2)}</p>`;
    if (rt2.item && rt2.item.status) body += `<p class="src">status: ${esc(rt2.item.status)}</p>`;
  } else if (n.real) {
    body = `<p class="src">${n.ref ? esc(A.label ? A.label(n.ref) : n.ref) : n.type === 'author' ? 'an author on the shelf' : 'in the archive'}</p>`;
  } else {
    body = `<p class="syn">A thread grown around the real archive: its label is plausible, there is no text behind it.</p>`;
  }
  card.innerHTML = `
    <div class="stitch"></div>
    <div class="kicker"><span class="fib" style="--c:${pv.hex}"></span>${n.type} · ${pv.note} · ${n.year}</div>
    <h2>${esc(n.label)}</h2>
    ${body}
    <div class="threads">${kinds || 'no relations'}</div>
    <p class="where">${LO.isWarpNode[i] ? 'its own warp' : 'knotted on'} — ${esc(warpName)} · ${clusterNames[n.cluster]}${plan.total > plan.shown.size ? ` · ${plan.shown.size} of ${plan.total} drawn in the cloth` : ''}</p>
    <p class="enter"><kbd>Enter</kbd> ${n.real ? 'open the page' : 'what this knot is'}</p>`;
  card.classList.add('on');
  card.dataset.prov = n.provenance;
  placeCard();
}
function placeCard() {
  if (cardOpen < 0) return;
  const i = cardOpen;
  const [sx, sy] = worldToScreen(LO.nx[i], LO.ny[i]);
  const { w, h } = CSS();
  const cwid = card.offsetWidth || 380, chei = card.offsetHeight || 240;
  let x = sx + 40, y = sy - chei * 0.3;
  if (x + cwid > w - 24) x = sx - 40 - cwid;
  x = clamp(x, 16, w - cwid - 16); y = clamp(y, 130, h - chei - 50);
  card.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) rotate(-0.6deg)`;
}
function closeCard() { cardOpen = -1; card.classList.remove('on'); }

// ------------------------------------------------------------------ the page: leave the cloth by falling into a leaf
// The sewn label opens into the page (a FLIP from the label's rectangle, 640 ms on the house's settle curve) while
// the camera dives at the knot. The ground is the paper study: laid stock for the library's books, wove for her own
// pages and the agents' notes. The text appears only once the paper has stopped; the way back is quicker (380 ms).
const pageEl = $('#page'), leaf = $('#page .leaf'), leafArt = $('#page article'), leafCv = $('#page canvas');
let paper = null, paperLoading = null, pageAnim = null, pageNode = -1, pageReturn = null;
function loadPaper() {
  if (paperLoading) return paperLoading;
  paperLoading = Promise.all([import('/design/studies/shaders/runtime.js'), import('/design/studies/shaders/studies/paper.js')])
    .then(([rt, st]) => { paper = rt.mount(leafCv, st.default, { ...st.default.presets.safe, paper: '#EFE7D4', ground: '#EFE7D4' }, { frozen: true, maxDpr: 1.5 }); })
    .catch((e) => { console.warn('[loom] paper study unavailable, plain leaf', e); });
  return paperLoading;
}
function pageHTML(i) {
  const n = nodes[i], pv = PROVF[n.provenance] || PROVF.book;
  const plan = planRelations(i);
  const wi = LO.warpOf[i];
  let h = `<div class="pk"><span class="fib" style="--c:${pv.hex}"></span>${n.type} · ${pv.note} · ${n.year}</div><h1>${esc(n.label)}</h1>`;
  if (n.real) {
    const rt2 = n.ref ? realText(n.ref) : null;
    const date = n.ref && A.dateOf && A.dateOf(n.ref);
    const src = n.ref ? (A.label ? A.label(n.ref) : n.ref) : (n.type === 'author' ? 'an author on the shelf' : '');
    h += `<p class="ps">${src && src !== n.label ? esc(src) + ' · ' : ''}${date ? A.formatDate(date) + ' · ' : ''}on ${esc(warpLabel(LO.warps[wi].group ?? wi))}</p>`;
    if (rt2 && rt2.text) h += `<div class="body">${esc(trimQuote(rt2.text, 3200))}</div>`;
    if (rt2 && rt2.item && typeof rt2.item.confidence === 'number') h += `<p class="ps">${pv.note.replace(/’s$/, '')}’s confidence ${rt2.item.confidence.toFixed(2)}${rt2.item.status ? ' · ' + esc(rt2.item.status) : ''}</p>`;
    h += `<h4>Its threads · ${plan.total}</h4><div class="rels">${relationLeaf(plan, 40, 8) || 'no relations'}</div>`;
  } else {
    // a generated knot answers honestly: what it is, and the real records it is tied to
    const realPlan = { groups: plan.groups.map((g) => ({ ...g, list: g.list.filter((r) => nodes[r.j].real) })).filter((g) => g.list.length), total: 0 };
    h += `<div class="body gen">There is no page behind this knot. It was generated to fill the archive out to ${N.toLocaleString()} threads, so the loom could be tested at scale: its label is plausible, its place ${LO.isWarpNode[i] ? 'as a warp in ' + esc(clusterNames[n.cluster]) : 'on ' + esc(warpLabel(LO.warps[wi].group ?? wi))} follows the real structure, but nobody wrote it. The loom ties it as a hollow, undyed loop so it can never be mistaken for a record.</div>`;
    h += realPlan.groups.length
      ? `<h4>The real records it is tied to</h4><div class="rels">${relationLeaf(realPlan, 24, 6)}</div>`
      : `<h4>It touches no real record</h4>`;
  }
  h += `<p class="pf"><kbd>Esc</kbd> back to the cloth</p>`;
  return h;
}
function openPage(i) {
  if (i < 0 || pageOpen) return;
  pageOpen = true; pageNode = i;
  loadPaper();
  leafArt.innerHTML = pageHTML(i); leafArt.scrollTop = 0;
  const W = innerWidth, H = innerHeight;
  const lw = Math.min(760, W * 0.88), lh = Math.min(H * 0.86, 980);
  const lx = (W - lw) / 2, ly = (H - lh) / 2;
  Object.assign(leaf.style, { left: lx + 'px', top: ly + 'px', width: lw + 'px', height: lh + 'px' });
  if (paper && paper.set) paper.set({ stock: nodes[i].provenance === 'book' ? 0 : 1 });
  const r = cardOpen >= 0 ? card.getBoundingClientRect() : (() => { const [sx, sy] = worldToScreen(LO.nx[i], LO.ny[i]); return { left: sx - 4, top: sy - 4, width: 8, height: 8 }; })();
  pageEl.classList.add('on'); document.body.classList.add('paging');
  pageReturn = { x: cam.x, y: cam.y, z: cam.z };
  if (pageAnim) pageAnim.cancel();
  const done = () => { if (pageOpen && pageNode === i) pageEl.classList.add('text'); };
  if (REDUCED) { leaf.style.transform = 'none'; done(); }
  else {
    const from = `translate(${r.left - lx}px, ${r.top - ly}px) scale(${r.width / lw}, ${r.height / lh})`;
    pageAnim = leaf.animate([{ transform: from, opacity: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 640, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' });
    pageAnim.onfinish = done;
    flyTo(LO.nx[i], LO.ny[i], Math.min(cam.z * 2.2, ZMAX), { dur: 640, rho: 0.6 });
  }
  hover = -1; hoverDirty = true;
}
function closePage(instant) {
  if (!pageOpen) return;
  pageOpen = false; pageEl.classList.remove('text');
  const fin = () => { if (!pageOpen) { pageEl.classList.remove('on'); document.body.classList.remove('paging'); if (cardOpen >= 0) placeCard(); } };
  if (pageAnim) pageAnim.cancel();
  if (instant || REDUCED) { pageAnim = null; fin(); return; }
  // the leaf falls back into the label (or the knot) it came from
  let r;
  if (cardOpen >= 0) { placeCard(); r = card.getBoundingClientRect(); }
  else { const [sx, sy] = worldToScreen(LO.nx[pageNode], LO.ny[pageNode]); r = { left: sx - 4, top: sy - 4, width: 8, height: 8 }; }
  const lx = parseFloat(leaf.style.left), ly = parseFloat(leaf.style.top), lw = parseFloat(leaf.style.width), lh = parseFloat(leaf.style.height);
  pageAnim = leaf.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${r.left - lx}px, ${r.top - ly}px) scale(${r.width / lw}, ${r.height / lh})`, opacity: 0.4 }], { duration: 380, easing: 'cubic-bezier(.55,0,.8,.4)', fill: 'both' });
  pageAnim.onfinish = fin;
  if (pageReturn) flyTo(pageReturn.x, pageReturn.y, pageReturn.z, { dur: 380, rho: 0.6 });
}
pageEl.querySelector('.veil').addEventListener('click', () => closePage());

// ------------------------------------------------------------------ search
const search = $('#search'), sInput = $('#search input'), sList = $('#search ol');
let sResults = [], sIdx = 0;
const searchIndex = nodes.map((n, i) => ({ i, s: (n.label + ' ' + (n.ref || '') + ' ' + clusterNames[n.cluster]).toLowerCase() }));
function openSearch() { search.classList.add('on'); sInput.value = ''; sList.innerHTML = ''; setTimeout(() => sInput.focus(), 10); }
function closeSearch() { search.classList.remove('on'); sInput.blur(); }
sInput.addEventListener('input', () => {
  const q = sInput.value.trim().toLowerCase();
  sResults = [];
  if (q.length >= 2) {
    for (const c of LO.bands) if (c.name.toLowerCase().includes(q)) sResults.push({ band: c });
    for (const r of searchIndex) { if (r.s.includes(q)) sResults.push({ i: r.i }); if (sResults.length > 60) break; }
    sResults.sort((a, b) => (b.band ? 1e6 : nodes[b.i].degree + (nodes[b.i].real ? 20 : 0)) - (a.band ? 1e6 : nodes[a.i].degree + (nodes[a.i].real ? 20 : 0)));
    sResults = sResults.slice(0, 7);
  }
  sIdx = 0; renderResults();
});
function renderResults() {
  sList.innerHTML = sResults.map((r, k) => r.band
    ? `<li class="${k === sIdx ? 'on' : ''}"><span class="t">${esc(r.band.name)}</span><span class="m">region</span></li>`
    : `<li class="${k === sIdx ? 'on' : ''}"><span class="fib" style="--c:${PROVF[nodes[r.i].provenance].hex}"></span><span class="t">${esc(shortLabel(r.i))}</span><span class="m">${nodes[r.i].type}</span></li>`).join('');
}
sInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeSearch(); e.stopPropagation(); return; }
  if (e.key === 'ArrowDown') { sIdx = Math.min(sResults.length - 1, sIdx + 1); renderResults(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { sIdx = Math.max(0, sIdx - 1); renderResults(); e.preventDefault(); }
  if (e.key === 'Enter') { const r = sResults[sIdx]; if (r) goTo(r); closeSearch(); }
});
sList.addEventListener('click', (e) => { const li = e.target.closest('li'); if (!li) return; const k = [...sList.children].indexOf(li); if (sResults[k]) goTo(sResults[k]); closeSearch(); });
function goTo(r) {
  if (r.band) { select(-1); const b = r.band; flyTo((b.x0 + b.x1) / 2, LO.L * 0.45, Math.min(innerWidth / (b.x1 - b.x0 + 30), 9)); return; }
  const i = r.i; selected = -1; select(i, false);
  flyTo(LO.nx[i] + 8, LO.ny[i] + 2, 26);
}

// ------------------------------------------------------------------ legend (a weaving draft)
function buildLegend() {
  const row = (hex, name, note, cls = '') => `<li class="${cls}"><span class="swatch ${cls}" style="--c:${hex}"></span><span class="nm">${name}</span><span class="nt">${note}</span></li>`;
  $('#legend .wefts').innerHTML = ['echoes', 'cites', 'recalls', 'drafts'].map((k) => row(FIBRE[k].hex, FIBRE[k].name, FIBRE[k].note)).join('')
    + row(PROVF.claude.hex, 'ikat', 'inferred by an agent — dyed in its colour; the less sure, the more the dye bleeds and breaks', 'ikat')
    + row(GOLD, 'gold-wrapped float', 'bridges — a long-range discovery she made or sealed; silver when an agent proposed it', 'gold')
    + row(DYE_HEX[11], 'couched cord', 'every relation between two regions, plied in its two commonest dyes; thickness is the count, gold or silver stitches if it carries bridges. Cut to a stub, named at its tip, when one end is off screen', 'gold')
    + row(DYE_HEX[3], 'summary weave', 'far and mid: each block of four warps by four rows is brocaded in the dyes of the relations that pass there; the fuller the block, the more of them', 'blk');
  $('#legend .knots').innerHTML = Object.entries(PROVF).map(([k, v]) => row(v.hex, v.name, v.note, 'knot')).join('') + row('#9a9184', 'hollow loop', 'a generated knot — no record behind it; Enter says so', 'knot hollow');
  $('#legend .stats').textContent = `${N.toLocaleString()} knots · ${T.edgeKind.length.toLocaleString()} relations: ${LO.wefts.length.toLocaleString()} wefts woven, ${LO.implicit.toLocaleString()} carried by the warps themselves · ${LO.warps.length} warps`;
}
buildLegend();

// ------------------------------------------------------------------ ambient: the loom weaves the archive, year by year
// The fell starts at the head of an empty cloth. It advances season by season; every so often the camera goes down
// to the fell and follows the shuttle as it lays one real relation from knot to knot, and the caption names what it
// carries (with real words from the record). Then it stands back to see the pattern grown so far. At the end the
// whole cloth is shown, then it is taken off the loom (the fell runs back up) and the weaving begins again.
const ambientState = { leg: null, caption: null, k: 0, lays: 0 };
const fellOf = (f) => Math.max(f.y0, f.y1);
const textCache = new Map();
const wordsOf = (i) => { if (!nodes[i].ref) return null; if (!textCache.has(i)) textCache.set(i, realText(nodes[i].ref)?.text || null); return textCache.get(i); };
// relations the shuttle can carry: both ends are real records, the pass is short enough to follow, and one end has words
const layable = [];
weftRec.forEach((f, i) => {
  if (f.mode === 2 || f.mode === 3) return;
  const span = f.x1 - f.x0;
  if (span < 3 || span > 60 || !nodes[f.a].ref || !nodes[f.b].ref) return;
  layable.push(i);
});
layable.sort((a, b) => fellOf(weftRec[a]) - fellOf(weftRec[b]));
const FELL0 = -0.5;
let rngA = (SEED * 9301 + 49297) % 233280;
const rnd = () => (rngA = (rngA * 9301 + 49297) % 233280) / 233280;
function setAmbient(on) {
  ambient = on; document.body.classList.toggle('ambient', on);
  if (on) {
    select(-1); closeSearch(); if (pageOpen) closePage(true);
    ambientStarted = performance.now();
    ambientState.leg = null; ambientState.k = 0; ambientState.lays = 0;
    fell = FELL0;
  } else { hideCaption(); cam.fly = null; layE = -1; }
}
function wake() { if (ambient && now - ambientStarted > 1200) setAmbient(false); }
let ambientStarted = 0;
const yearAt = (y) => { let yr = LO.yearRows.length ? LO.yearRows[0].year : 2011; for (const r of LO.yearRows) if (r.y <= y) yr = r.year; return yr; };
function nextLay() {
  // the first carriable relation that lies just below the fell, a little way on (skipping a few keeps it moving)
  let lo = 0, hi = layable.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fellOf(weftRec[layable[m]]) <= fell + 0.5) lo = m + 1; else hi = m; }
  const pick = lo + Math.floor(rnd() * 6);
  for (let k = pick; k < Math.min(layable.length, pick + 60); k++) {
    const i = layable[k], f = weftRec[i];
    if (wordsOf(f.a) || wordsOf(f.b)) return i;
  }
  return lo < layable.length ? layable[lo] : -1;
}
function planLeg() {
  const st = ambientState;
  const v = fitView();
  if (fell >= cloth.y1 - 0.01) {
    if (st.leg && st.leg.type === 'whole') return { type: 'unroll', dur: 4200, from: fell };
    return { type: 'whole', dur: 11000 };
  }
  if (st.leg && st.leg.type === 'unroll') return { type: 'sweep', dur: 7000, to: Math.min(cloth.y1, fell + LO.L * 0.16) };
  if (!st.leg) return { type: 'sweep', dur: 7000, to: Math.min(cloth.y1, LO.L * 0.16) };
  if (st.leg.type === 'lay' && st.lays % 3 === 0) return { type: 'sweep', dur: 8000, to: Math.min(cloth.y1, fell + LO.L * 0.13) };
  const i = nextLay();
  if (i < 0) return { type: 'sweep', dur: 6000, to: cloth.y1 };
  const f = weftRec[i];
  const span = f.x1 - f.x0;
  void v;
  return { type: 'lay', i, f, dir: true, dur: clamp(span * 260, 3200, 7600), z: DEFAULT_VIEW.z * (span > 30 ? 7.5 : 10) };
}
function startLeg(leg) {
  const st = ambientState; st.leg = leg; leg.phase = 'run'; leg.t0 = now; leg.fell0 = fell;
  const v = fitView();
  if (leg.type === 'sweep' || leg.type === 'whole' || leg.type === 'unroll') {
    flyTo(v.x, v.y, v.z, { rho: 1.2, dur: 2200 });
    if (leg.type === 'whole') showCaption({ head: 'Woven to the fell', quote: `${N.toLocaleString()} knots; ${T.edgeKind.length.toLocaleString()} relations, every one a dyed thread, a patch of brocade or a strand of a cord.`, src: `the archive of Ines Varley, ${LO.yearRows[0]?.year || 2011} to ${LO.yearRows[LO.yearRows.length - 1]?.year || 2026}` }, 9000);
    else if (leg.type === 'unroll') showCaption({ head: 'Off the loom', quote: 'The cloth is cut and rolled; the warp is threaded again.', src: '' }, 3600);
    else {
      const y0 = yearAt(Math.max(0, fell)), y1 = yearAt(leg.to);
      const woven = weftRec.reduce((s2, f) => s2 + (fellOf(f) > Math.max(0, fell) && fellOf(f) <= leg.to ? 1 : 0), 0);
      showCaption({ head: y0 === y1 ? `${y0}` : `${y0} to ${y1}`, quote: `${woven.toLocaleString()} relations woven in.`, src: '' }, 6000);
    }
    return;
  }
  // a lay: go down to the fell where the relation will be woven, and follow the shuttle across
  const f = leg.f;
  leg.fellTo = fellOf(f);
  leg.phase = 'fly';
  const x0 = leg.dir ? f.x0 : f.x1;
  flyTo(x0, leg.fellTo - 2, leg.z, { rho: 1.3, dur: 2600, done: () => { leg.phase = 'run'; leg.t0 = now; } });
  const a = leg.dir ? f.a : f.b, b = leg.dir ? f.b : f.a;
  const wa = wordsOf(a), wb = wordsOf(b);
  const qn = wa ? a : b, q = wa || wb;
  const kind = graph.edgeKinds[T.edgeKind[f.e]];
  const pv = graph.provenances[T.edgeProvenance[f.e]];
  const hand = pv === 'book' ? '' : pv === 'human' ? ' · hers' : ` · ${AGENT[pv]}`;
  showCaption({ kind, col: kindHex(kind), head: `${yearAt(fellOf(f))} · the shuttle carries ${kind}${hand}`, quote: trimQuote(q || '', 200).replace(/^[“"]|[”"]$/g, ''), src: `${A.label(nodes[qn].ref)}  ${qn === a ? '→' : '←'}  ${A.label(nodes[qn === a ? b : a].ref)}` }, leg.dur + 2600);
}
function updateAmbient(dt) {
  if (!ambient) return;
  const st = ambientState;
  if (!st.leg || (st.leg.phase === 'run' && now - st.leg.t0 > st.leg.dur)) {
    if (st.leg && st.leg.type === 'lay') { fell = Math.max(fell, st.leg.fellTo); layE = -1; st.lays++; }
    startLeg(planLeg());
  }
  const leg = st.leg;
  const t = clamp((now - leg.t0) / leg.dur, 0, 1);
  if (leg.type === 'sweep') { if (leg.phase === 'run') fell = lerp(leg.fell0, leg.to, smooth(t)); }
  else if (leg.type === 'unroll') { fell = lerp(leg.from, FELL0, smooth(t)); }
  else if (leg.type === 'lay') {
    const f = leg.f;
    // while the camera goes down, the fell creeps on to the row where this pass lies
    fell = Math.max(fell, lerp(leg.fell0, leg.fellTo, leg.phase === 'fly' ? smooth(clamp((now - leg.t0) / 2600, 0, 1)) : 1));
    layE = f.e;
    const u = leg.phase === 'run' ? smooth(t) : 0;
    layX = lerp(f.x0, f.x1, u);
    if (leg.phase === 'run') {
      const k = 1 - Math.exp(-dt / 0.6);
      cam.x += (layX - cam.x) * k; cam.y += (leg.fellTo - 2 - cam.y) * k;
    }
  }
  if (st.caption && now > st.caption.until) hideCaption();
}
const capEl = $('#caption');
function showCaption(c, ms) {
  capEl.innerHTML = `<div class="ck">${c.col ? `<span class="sw" style="--c:${c.col}"></span>` : ''}${esc(c.head)}</div>${c.quote ? `<div class="cq">${c.kind ? '“' : ''}${esc(c.quote)}${c.kind ? '”' : ''}</div>` : ''}${c.src ? `<div class="cs">${esc(c.src)}</div>` : ''}`;
  capEl.classList.add('on');
  ambientState.caption = { until: now + ms };
}
function hideCaption() { capEl.classList.remove('on'); ambientState.caption = null; }

// ------------------------------------------------------------------ HUD + timing
const hud = $('#hud');
const frameTimes = []; let gpuMs = 0; const queries = []; let jsMs = 0;
function hudText() {
  const a = frameTimes.slice().sort((x, y) => x - y);
  const mean = a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const p95 = a[Math.floor(a.length * 0.95)] || 0;
  return `frame ${mean.toFixed(2)} ms (p95 ${p95.toFixed(2)}) · gpu ${extTimer ? gpuMs.toFixed(2) + ' ms' : 'n/a'} · js ${jsMs.toFixed(2)} ms\n${W}×${H} px · ${rt.samples}× msaa · zoom ${cam.z.toFixed(2)} px/unit\n${N} knots · ${LO.wefts.length} wefts · ${warpCount} warps · layout ${LO.ms.toFixed(0)} ms · graph ${tGraph.toFixed(0)} ms`;
}

// ------------------------------------------------------------------ draw
const kindCols = new Float32Array(27), provCols = new Float32Array(15);
['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'].forEach((k, i) => kindCols.set(lin((FIBRE[k] || FIBRE.contains).hex), i * 3));
['book', 'human', 'claude', 'codex', 'antigravity'].forEach((k, i) => provCols.set(lin(PROVF[k].hex), i * 3));
function common(prog, z) {
  const u = prog.u;
  gl.uniform2f(u.uView, W, H);
  gl.uniform3f(u.uCam, cam.x, cam.y, z);
  gl.uniform3f(u.uTilt, Math.sin(cam.tilt), Math.cos(cam.tilt), 2.2 * H);
  gl.uniform1f(u.uTime, (now - tStart) / 1000);
  gl.uniform1f(u.uDeco, decoT);
  gl.uniform1f(u.uFell, fell);
  gl.uniform1f(u.uIndiv, indiv);
  gl.uniform1f(u.uFocusOn, focusOn);
  gl.uniform1f(u.uPull, pull);
  gl.uniform3fv(u.uLight, lightDir);
  gl.uniform1f(u.uDark, groundName === 'dark' ? 1 : 0);
  gl.uniform1f(u.uL, LO.L);
  gl.uniform1f(u.uWidth, LO.width);
  if (u.uFocus) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, focusTex); gl.uniform1i(u.uFocus, 0); }
}
let lightDir = [0.7, -0.55, 0.45];
function draw() {
  if (focusDirty) { gl.bindTexture(gl.TEXTURE_2D, focusTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FOCUS_W, FOCUS_H, gl.RED, gl.UNSIGNED_BYTE, focusData); focusDirty = false; }
  const z = cam.z * dpr;
  const P = pal();
  let q = null;
  if (extTimer && showHud) { q = gl.createQuery(); gl.beginQuery(extTimer.TIME_ELAPSED_EXT, q); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt.msFB);
  gl.viewport(0, 0, W, H);
  const bg = lin(P.bg);
  gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clearDepth(1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
  gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  const focusSlot = selected >= 0 ? LO.nx[selected] : -1;
  // ground weave and the summary weave (brocade); with decoration off only the brocade is drawn
  {
    gl.useProgram(progGround.p); common(progGround, z);
    gl.uniform4f(progGround.u.uCloth, cloth.x0 + 1.5, cloth.y0, cloth.x1 - 1.5, cloth.y1);
    gl.uniform3fv(progGround.u.uGroundCol, lin(P.gWeft));
    gl.uniform1f(progGround.u.uShuttle, shuttleX); gl.uniform1f(progGround.u.uBeat, beat);
    gl.uniform3fv(progGround.u.uDyeCol, dyeCols);
    gl.uniform1f(progGround.u.uBlock, blockMix);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, brocTex); gl.uniform1i(progGround.u.uBroc, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, brocCTex); gl.uniform1i(progGround.u.uBrocC, 3); gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // warps
  gl.useProgram(progWarp.p); common(progWarp, z);
  gl.uniform1f(progWarp.u.uSeg, 24);
  gl.uniform1f(progWarp.u.uFocusSlot, focusSlot);
  gl.uniform3fv(progWarp.u.uGroundWarp, lin(P.gWarp));
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex); gl.uniform1i(progWarp.u.uMask, 1);
  gl.uniform1f(progWarp.u.uMaskRows, LO.maskRows); gl.activeTexture(gl.TEXTURE0);
  gl.bindVertexArray(warpVAO);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 50, decoT > 0.01 ? warpCount : warpCount);
  // wefts
  gl.useProgram(progWeft.p); common(progWeft, z);
  gl.uniform3fv(progWeft.u.uKindCol, kindCols);
  gl.uniform3fv(progWeft.u.uProvCol, provCols);
  gl.uniform3fv(progWeft.u.uGold, lin(GOLD)); gl.uniform3fv(progWeft.u.uSilver, lin(SILVER));
  gl.uniform1fv(progWeft.u.uShowKind, kindVisible);
  gl.uniform1f(progWeft.u.uSmax, SMAX);
  gl.uniform1f(progWeft.u.uKindMix, kindMix); gl.uniform1f(progWeft.u.uBack, 0); gl.uniform1f(progWeft.u.uKindMixV, kindMix);
  gl.uniform3fv(progWeft.u.uDyeCol, dyeCols);
  gl.uniform1f(progWeft.u.uLayE, layE); gl.uniform1f(progWeft.u.uLayX, layX);
  gl.uniform1f(progWeft.u.uCordHi, hoverCord >= 0 ? -1 - hoverCord : 1e9);
  if (cordCount) { gl.uniform1f(progWeft.u.uK, 2); gl.bindVertexArray(cordVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cordCount); }
  for (const c of weftClasses) {
    if (!c.count) continue;
    gl.uniform1f(progWeft.u.uK, c.K);
    gl.bindVertexArray(c.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, c.K * 2, c.count);
  }
  // knots
  gl.useProgram(progKnot.p); common(progKnot, z);
  gl.uniform1f(progKnot.u.uFocusSlot, focusSlot);
  gl.uniform3fv(progKnot.u.uGold, lin(PROVF.human.hex));
  gl.bindVertexArray(knotVAO);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, knotCount);
  gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  gl.disable(gl.DEPTH_TEST);
  // resolve
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rt.msFB); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, rt.fb);
  gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
  gl.useProgram(progPost.p);
  const u = progPost.u;
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, rt.cTex); gl.uniform1i(u.uColor, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, rt.dTex); gl.uniform1i(u.uDepth, 1);
  gl.uniform2f(u.uView, W, H); gl.uniform1f(u.uZoom, z); gl.uniform1f(u.uTime, (now - tStart) / 1000);
  gl.uniform1f(u.uDeco, decoT); gl.uniform1f(u.uDark, groundName === 'dark' ? 1 : 0);
  gl.uniform3fv(u.uLight, lightDir); gl.uniform3fv(u.uBg, bg);
  const tt = (now - tStart) / 1000;
  const poolX = W * (0.5 + 0.42 * Math.sin(tt * 0.031)), poolY = H * (0.5 + 0.3 * Math.sin(tt * 0.023 + 1.3));
  gl.uniform2f(u.uPool, poolX, poolY); gl.uniform1f(u.uPoolR, Math.max(W, H) * 0.62);
  gl.uniform1f(u.uExposure, P.exposure);
  gl.uniform3f(u.uCamW, cam.x, cam.y, z);
  gl.uniform3f(u.uHang, cloth.y0, cloth.y1, 1 - smoothstep(0.6, 2.2, Math.log2(cam.z / DEFAULT_VIEW.z)));
  gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.activeTexture(gl.TEXTURE0);
  if (q) { gl.endQuery(extTimer.TIME_ELAPSED_EXT); queries.push(q); }
  while (queries.length) {
    const q0 = queries[0];
    if (!gl.getQueryParameter(q0, gl.QUERY_RESULT_AVAILABLE)) break;
    if (!gl.getParameter(extTimer.GPU_DISJOINT_EXT)) gpuMs = gpuMs * 0.9 + gl.getQueryParameter(q0, gl.QUERY_RESULT) / 1e6 * 0.1;
    gl.deleteQuery(q0); queries.shift();
  }
}

// ------------------------------------------------------------------ frame
let lastDt = 1 / 60;
let hudTick = 0;
function frame(t) {
  now = t;
  const dt = Math.min(0.05, (t - last) / 1000); last = t; lastDt = dt;
  const j0 = performance.now();
  frameTimes.push(dt * 1000); if (frameTimes.length > 240) frameTimes.shift();
  // decoration fades rather than snaps
  decoT += (deco - decoT) * (1 - Math.exp(-dt / (REDUCED ? 0.05 : 0.22)));
  if (Math.abs(deco - decoT) < 0.002) decoT = deco;
  if (!ambient && fell < cloth.y1) fell = Math.min(cloth.y1, fell + dt * (cloth.y1 - LO.headTop + 2) / 2.6);
  // raking light crosses slowly (decoration); with D off it rests at a fixed raking angle
  lightAz += dt * 0.05 * decoT;
  const az = -0.65 + 0.55 * Math.sin(lightAz) * decoT;
  const el = 0.42;
  lightDir = [Math.cos(az) * Math.cos(el), Math.sin(az) * Math.cos(el), Math.sin(el)];
  shuttleT += dt * decoT;
  {
    const span = LO.width + 16, period = 26;
    const ph = (shuttleT % (2 * period)) / period;            // 0..2 there and back
    const u = ph < 1 ? ph : 2 - ph;
    shuttleX = -8 + span * (0.5 - 0.5 * Math.cos(Math.PI * u));
    const atEnd = Math.min(Math.abs(ph - 1), Math.min(ph, 2 - ph));
    beat = Math.pow(Math.max(0, 1 - atEnd * period / 1.4), 3);
  }
  updateAmbient(dt);
  if (ambient && layE >= 0) { shuttleX = layX; beat = 0; }
  updateCamera(dt);
  updateHover();
  const fTarget = (selected >= 0 || hover >= 0 || hoverCord >= 0) ? 1 : 0;
  focusOn += (fTarget - focusOn) * (1 - Math.exp(-dt / 0.18));
  const pTarget = selected >= 0 ? 1 : 0;
  pull += (pTarget - pull) * (1 - Math.exp(-dt / 0.32));
  updateLabels(labelsDirty); labelsDirty = false;
  // far: threads wear the dye of their motif region; nearer, the dye names the kind of relation
  kindMix = Q.get('kinds') === '1' ? 1 : smoothstep(0.9, 2.1, Math.log2(cam.z / DEFAULT_VIEW.z));
  // single relations are woven in only near, where both their knots can be seen
  indiv = smoothstep(2.4, 3.1, Math.log2(cam.z / DEFAULT_VIEW.z));
  blockMix = 1 - smoothstep(2.3, 3.0, Math.log2(cam.z / DEFAULT_VIEW.z));
  jsMs = jsMs * 0.95 + (performance.now() - j0) * 0.05;
  draw();
  if (showHud && ++hudTick % 15 === 0) hud.textContent = hudText();
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot: URL state
let enterFrom = -1;
ZMAX = DEFAULT_VIEW.z * 36;   // a ceiling: past this the threads are only bigger, not more legible
(function bootState() {
  const zq = Q.get('zoom');
  const fq = Q.get('focus');
  if (Q.get('tilt')) cam.tilt = cam.tTilt = +Q.get('tilt');
  let target = null;
  if (fq) {
    const i = nodes.findIndex((n) => n.id === fq || n.ref === fq);
    const b = LO.bands.find((b) => b.name.toLowerCase() === fq.toLowerCase());
    if (i >= 0) {
      // enter from where you were: open on the knot of the thing being read, then pull back to see its threads
      if (!zq) { target = { x: LO.nx[i], y: LO.ny[i], z: DEFAULT_VIEW.z * 22 }; enterFrom = i; }
      else target = { x: LO.nx[i] + 8, y: LO.ny[i] + 2, z: 26 };
      selected = -1; setTimeout(() => select(i, false), 50);
    }
    else if (b) target = { x: (b.x0 + b.x1) / 2, y: LO.L * 0.45, z: Math.min(innerWidth / (b.x1 - b.x0 + 30), 9) };
  }
  const zf = DEFAULT_VIEW.z;
  if (zq === 'mid') target = { ...(target || { x: LO.bands[Math.floor(LO.bands.length / 2)].x0 + 10, y: LO.L * 0.4 }), z: zf * 4.2 };
  if (zq === 'near') target = { ...(target || { x: LO.bands[Math.floor(LO.bands.length / 2)].x0 + 10, y: LO.L * 0.45 }), z: zf * 18 };
  if (zq === 'far') target = { ...DEFAULT_VIEW };
  if (target) setView(target);
  if (ambient) { ambientStarted = performance.now(); setAmbient(true); }
  if (enterFrom >= 0 && !ambient) {
    const i = enterFrom, zm = zf * 7;
    setTimeout(() => { if (selected === i && !cam.drag && !pageOpen) flyTo(LO.nx[i] + 0.1 * innerWidth / zm, LO.ny[i] + 0.04 * innerHeight / zm, zm, { dur: REDUCED ? 1 : 1700, rho: 1.1 }); }, REDUCED ? 60 : 1300);
  }
  $('#hud').classList.toggle('on', showHud);
  $('#legend').classList.toggle('on', showLegend);
  if (Q.get('hud') === '0') { showHud = false; $('#hud').classList.remove('on'); }
})();
$('#count').textContent = `${N.toLocaleString()} knots · ${T.edgeKind.length.toLocaleString()} relations · ${LO.cords.length} cords`
  + (NREQ > NODES ? ` · ${NREQ.toLocaleString()} asked for; the archive’s generator stops at ${NODES.toLocaleString()}` : '');
if (!deco) { $('#decoState').textContent = 'decoration off — every mark left is data'; document.body.classList.add('nodeco'); }
document.body.classList.add('ready');
requestAnimationFrame((t) => { last = t; tStart = t; requestAnimationFrame(frame); });

// test hooks for the capture tool
window.LOOM = {
  select: (ref) => { const i = nodes.findIndex((n) => n.id === ref || n.ref === ref); select(i, true); return i; },
  pick: (x, y) => pick(x, y), view: () => ({ x: cam.x, y: cam.y, z: cam.z }), layout: LO,
  center: (ref, zr) => { const i = nodes.findIndex((n) => n.id === ref || n.ref === ref); if (i < 0) return null; cam.fly = null; const ox = T.nodeType[i] === TY.note ? 0.32 : 0; setView({ x: LO.nx[i] + ox, y: LO.ny[i], z: DEFAULT_VIEW.z * zr }); labelsDirty = true; return nodes[i].label; },
  state: () => ({ hover: hover >= 0 ? nodes[hover].label : null, selected: selected >= 0 ? nodes[selected].label : null, deco, ambient, card: cardOpen >= 0 }),
  go: (x, y, zr) => { cam.fly = null; setView({ x, y, z: DEFAULT_VIEW.z * zr }); labelsDirty = true; return [cam.x, cam.y, cam.z]; },
  hud: () => hudText(), deco: () => deco, setAmbient,
  firstGen: () => { const n = nodes.find((n) => !n.real && n.degree > 3); return n && n.id; }, page: () => pageOpen,
};
