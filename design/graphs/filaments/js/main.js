// Filaments — the archive as a cosmic web, drawn as a drypoint plate (or its night negative).
import {
  createProgram, makeTarget, freeTarget, dataTexture,
  EDGE_VS, EDGE_FS, RIBBON_VS, RIBBON_FS, NODE_VS, NODE_FS, MOTE_VS, MOTE_FS, FS_VS, DOWN_FS, UP_FS, COMPOSITE_FS,
} from './gl.js';
// the sheet is the shared paper study (stone-grain stock), taken whole and printed under the plate
import { COMMON as STUDY_COMMON } from '/design/studies/shaders/common.glsl.js';
import paperStudy from '/design/studies/shaders/studies/paper.js';
import { mulberry32 } from './layout.js';

const A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
const qi = (k, lo, hi, d) => { const v = parseInt(Q.get(k), 10); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const NREQ = parseInt(Q.get('n'), 10);
const NN = qi('n', 500, 20000, 5000);        // 20,000 is the corpus generator's ceiling; asked for more, we say so
const FROM0 = Q.get('from');                 // enter from where you were: open on this record, then pull back
const SEED = qi('seed', 1, 1e9, 1);
const ZOOM0 = Q.get('zoom');
const FOCUS0 = Q.get('focus');
const AMBIENT0 = Q.get('ambient') === '1';
const HUDQ = Q.get('hud');
const GROW = Q.get('grow') !== '0' && !Q.has('t');
const PIN_T = Q.has('t') ? parseFloat(Q.get('t')) : null;
const SELECT0 = Q.get('select') === '1';
const $ = (s) => document.querySelector(s);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const ease5 = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// =============================================================================================
// state
const state = {
  mode: Q.get('mode') === 'night' ? 1 : 0,     // 0 paper (drypoint), 1 night (platinum negative)
  deco: Q.get('deco') !== '0',
  legend: Q.get('legend') === '1',
  hud: HUDQ === '1',
  ambient: false,
  hover: -1, selected: -1, anchorNode: -1, hoverRibbon: -1,
  ready: false,
  time: 0, grow: GROW ? 0 : 1,
  lastInput: performance.now(),
};

// =============================================================================================
// data
const bootS = $('#boot-s');
const g = A.makeGraph({ nodes: NN, seed: SEED });
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const T = A.graphToTyped(g);
const N = T.nodeCount, E = T.edgeCount, C = T.clusterCount;
const KIND = Object.fromEntries(T.edgeKinds.map((k, i) => [k, i]));
const TYPE = T.types;
const PROVS = T.provenances;
const texW = Math.ceil(Math.sqrt(N + C + 128));   // objects, knots, filament bends
const deg = T.nodeDegree, comm = T.nodeCluster, off = T.adjOffsets, adj = T.adjNeighbors, adjE = T.adjEdges;
const nodeIndex = new Map(g.nodes.map((n, i) => [n.id, i]));
const clusterByName = new Map(g.clusters.map((c, i) => [c.name.toLowerCase(), i]));
const csize = new Uint32Array(C); for (let i = 0; i < N; i++) csize[comm[i]]++;
const clusterRank = new Uint8Array(C); Array.from({ length: C }, (_, c) => c).sort((a, b) => csize[b] - csize[a]).forEach((c, k) => { clusterRank[c] = k; });
const Wc = new Float32Array(C * C);
const cRel = new Uint32Array(C);
for (let e = 0; e < E; e++) { const a = comm[T.edges[2 * e]], b = comm[T.edges[2 * e + 1]]; cRel[a]++; if (a !== b) { cRel[b]++; Wc[a * C + b]++; Wc[b * C + a]++; } }
const voidName = (v) => `between ${g.clusters[v.a].name} and ${g.clusters[v.b].name}`;

// hub ancestry: each node's control point is its heaviest neighbour in the same cluster (a hub it
// belongs to); the top of each cluster defers to the cluster's knot (a virtual node N + c).
const parent = new Uint32Array(N);
for (let i = 0; i < N; i++) {
  let best = -1, bd = deg[i];
  for (let k = off[i]; k < off[i + 1]; k++) { const j = adj[k]; if (comm[j] === comm[i] && deg[j] > bd) { bd = deg[j]; best = j; } }
  parent[i] = best >= 0 ? best : N + comm[i];
}
// the hub of each cluster (for naming and for the ambient tour)
const clusterHub = new Int32Array(C).fill(-1);
for (let i = 0; i < N; i++) { const c = comm[i]; if (clusterHub[c] < 0 || deg[i] > deg[clusterHub[c]]) clusterHub[c] = i; }

// a hub's spokes: only its most prominent ~30 objects keep a drawn spoke at far and mid; the rest of a
// knot is a tonal field of marks (its relations appear near, between named objects, or on hover)
const prominent = new Uint8Array(N);
{
  const byC = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) byC[comm[i]].push(i);
  for (const l of byC) { l.sort((a, b) => (T.nodeWeight[b] + (g.nodes[b].ref ? 0.15 : 0)) - (T.nodeWeight[a] + (g.nodes[a].ref ? 0.15 : 0))); l.slice(0, 30).forEach((i) => { prominent[i] = 1; }); }
}
const DIRECTED = new Set(['annotates', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'].map((k) => KIND[k]));
const eStyle = new Float32Array(E * 4), eMeta = new Float32Array(E * 4), eClass = new Uint8Array(E);
const eCap = new Uint8Array(E);              // 255 = drawn while its end is the focus (≤ CAP chosen for a hub)
{
  const rnd = mulberry32(SEED * 31 + 5);
  for (let e = 0; e < E; e++) {
    const k = T.edgeKind[e];
    const bridge = k === KIND.bridges;
    eStyle[e * 4] = k; eStyle[e * 4 + 1] = bridge ? 5 : T.edgeProvenance[e]; eStyle[e * 4 + 2] = T.edgeConfidence[e]; eStyle[e * 4 + 3] = rnd();
    const a = T.edges[2 * e], b = T.edges[2 * e + 1];
    const spoke = parent[a] === b || parent[b] === a;
        const child = parent[a] === b ? a : b;
    const cls = bridge ? 3 : comm[a] !== comm[b] ? 2 : spoke ? (prominent[child] ? 0 : 4) : 1;
    eClass[e] = cls;
    eMeta[e * 4] = T.edgeWeight[e]; eMeta[e * 4 + 1] = cls; eMeta[e * 4 + 2] = k === KIND.inferred ? 1 : 0; eMeta[e * 4 + 3] = DIRECTED.has(k) ? 1 : 0;
  }
}
const nAttr = new Float32Array(N * 4);
for (let i = 0; i < N; i++) {
  nAttr[i * 4] = T.nodeWeight[i]; nAttr[i * 4 + 1] = T.nodeType[i]; nAttr[i * 4 + 2] = T.nodeProvenance[i]; nAttr[i * 4 + 3] = g.nodes[i].ref ? 1 : 0;
}

// =============================================================================================
// palettes — inks for the drypoint, lights for the night negative
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
const lin = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const PAL = {
  paper: {
    ground: '#ece5d4', deep: '#d6cbb4',
    // book, human, claude, codex, antigravity, bridge
    inks: ['#4a2f1c', '#1b2f63', '#74284f', '#3b4046', '#155f52', '#b52d1a'],
    names: ['sepia', 'indigo', 'madder', 'graphite', 'verdigris', 'vermilion'],
    fog: '#8d9db3', mote: '#5a5045',
  },
  night: {
    ground: '#100e0c', deep: '#050404',
    inks: ['#d9cfbd', '#eac88a', '#dba2bd', '#a5bdd2', '#86d3bb', '#ff6d43'],
    names: ['platinum', 'pale gold', 'rose madder', 'steel', 'verdigris', 'vermilion'],
    fog: '#5a6a84', mote: '#c2b49a',
  },
};
function palUniforms(mode) {
  const P = mode ? PAL.night : PAL.paper;
  const ground = lin(hex(P.ground)), deep = lin(hex(P.deep));
  const cols = new Float32Array(18);
  const conv = (h) => {
    const c = lin(hex(h));
    return mode ? c : c.map((v, k) => Math.max(0, -Math.log(Math.max(v, 1e-4) / ground[k])));
  };
  P.inks.forEach((h, s) => { const c = conv(h); cols.set(c, s * 3); });
  const norm = (c) => { const m = (c[0] + c[1] + c[2]) / 3 || 1; return c.map((v) => v / m); };
  let fog = norm(conv(P.fog));
  const mote = conv(P.mote);
  return { ground, deep, cols, fog, mote };
}

// =============================================================================================
// GL
const canvas = $('#plate');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
const extCBF = gl && gl.getExtension('EXT_color_buffer_float');
if (!gl || !extCBF) { $('#fail').hidden = false; document.body.classList.remove('booting'); throw new Error('WebGL2 + EXT_color_buffer_float required'); }
const extTimer = gl.getExtension('EXT_disjoint_timer_query_webgl2');

const pEdge = createProgram(gl, EDGE_VS, EDGE_FS, 'edge');
const pRib = createProgram(gl, RIBBON_VS, RIBBON_FS, 'ribbon');
const pNode = createProgram(gl, NODE_VS, NODE_FS, 'node');
const pMote = createProgram(gl, MOTE_VS, MOTE_FS, 'mote');
const pDown = createProgram(gl, FS_VS, DOWN_FS, 'down');
const pUp = createProgram(gl, FS_VS, UP_FS, 'up');
const pComp = createProgram(gl, FS_VS, COMPOSITE_FS, 'composite');
const SHEET_FS = `#version 300 es
precision highp float; precision highp int;
uniform vec2 uTarget, uCss; uniform float uSeed, uStock, uTooth, uFibre, uFoxing, uDeckle; uniform vec3 uPaper, uGround;
out vec4 o;
${STUDY_COMMON}
${paperStudy.frag}
void main(){ vec2 px = vec2(gl_FragCoord.x, uTarget.y - gl_FragCoord.y); o = shade(px); }`;
const pSheet = createProgram(gl, FS_VS, SHEET_FS, 'sheet');
let sheet = null;
function renderSheet() {
  freeTarget(gl, sheet);
  sheet = makeTarget(gl, W, H, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
  gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.fbo); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND);
  gl.useProgram(pSheet.p);
  const u = pSheet.u, P = state.mode ? PAL.night : PAL.paper;
  gl.uniform2f(u.uTarget, W, H); gl.uniform2f(u.uCss, innerWidth, innerHeight); gl.uniform1f(u.uSeed, SEED);
  gl.uniform1f(u.uStock, state.mode ? 1 : 2); gl.uniform1f(u.uTooth, state.mode ? 0.55 : 0.6);
  gl.uniform1f(u.uFibre, state.mode ? 0.3 : 0.28); gl.uniform1f(u.uFoxing, state.mode ? 0 : 0.1); gl.uniform1f(u.uDeckle, 0);
  gl.uniform3fv(u.uPaper, hex(P.ground)); gl.uniform3fv(u.uGround, hex(P.deep));
  gl.bindVertexArray(emptyVAO);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

const SEG = 32;
function buffer(data, target = gl.ARRAY_BUFFER) { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; }
const quad = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
const strip = (() => { const a = []; for (let s = 0; s <= SEG; s++) { const t = s / SEG; a.push(t, -1, t, 1); } return buffer(new Float32Array(a)); })();

let edgeVAO = null, ribbonVAO = null, capBuf = null;
// individual relations: straight threads (bridges bow). Which are drawn is decided in the shader.
function buildEdges() {
  const ends = new Uint32Array(E * 2);
  for (let e = 0; e < E; e++) { ends[e * 2] = T.edges[2 * e]; ends[e * 2 + 1] = T.edges[2 * e + 1]; }
  edgeVAO = gl.createVertexArray();
  gl.bindVertexArray(edgeVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, strip); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  buffer(ends); gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
  buffer(eStyle); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(4, 1);
  buffer(eMeta); gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(5, 1);
  capBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, capBuf); gl.bufferData(gl.ARRAY_BUFFER, eCap, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.UNSIGNED_BYTE, true, 0, 0); gl.vertexAttribDivisor(6, 1);
  gl.bindVertexArray(null);
}
// filaments: one ribbon per pair of subjects with relations, routed along the backbone
let RIB = [];                 // { a, b, w, path: [c..], cnt: [6] }
function buildRibbons(L) {
  const S = L.routeStride, r = L.routes, nR = r.length / S;
  const pairIx = new Map();
  RIB = [];
  for (let k = 0; k < nR; k++) {
    const a = r[k * S], b = r[k * S + 1], w = r[k * S + 2], nk = r[k * S + 3];
    const path = Array.from(r.subarray(k * S + 4, k * S + 4 + nk));
    pairIx.set(a * C + b, k); pairIx.set(b * C + a, k);
    RIB.push({ a, b, w, path, cnt: [0, 0, 0, 0, 0, 0], seed: 0 });
  }
  for (let e = 0; e < E; e++) {
    const ca = comm[T.edges[2 * e]], cb = comm[T.edges[2 * e + 1]]; if (ca === cb) continue;
    const k = pairIx.get(ca * C + cb); if (k === undefined) continue;
    RIB[k].cnt[eClass[e] === 3 ? 5 : T.edgeProvenance[e]]++;
  }
  const rnd = mulberry32(SEED * 53 + 11);
  const ends = new Uint32Array(nR * 4), k0 = new Uint32Array(nR * 4), k1 = new Uint32Array(nR * 4), cnt = new Float32Array(nR * 4), info = new Float32Array(nR * 4);
  RIB.forEach((q, k) => {
    q.seed = rnd();
    ends.set([N + q.a, N + q.b, q.path.length, k], k * 4);
    q.path.forEach((v, j) => { if (j < 4) k0[k * 4 + j] = N + v; else k1[k * 4 + j - 4] = N + v; });
    cnt.set(q.cnt.slice(0, 4), k * 4);
    info.set([q.w, q.cnt[4], q.cnt[5], q.seed], k * 4);
  });
  ribbonVAO = gl.createVertexArray();
  gl.bindVertexArray(ribbonVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, strip); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  buffer(ends); gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
  buffer(k0); gl.enableVertexAttribArray(2); gl.vertexAttribIPointer(2, 4, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(2, 1);
  buffer(k1); gl.enableVertexAttribArray(3); gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(3, 1);
  buffer(cnt); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(4, 1);
  buffer(info); gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(5, 1);
  gl.bindVertexArray(null);
}
// the relations drawn for a focused object: all of them, or for a hub at most CAP, chosen round-robin
// over (kind, destination subject) groups so every kind of tie and every direction is represented
const CAP = 40;
let capInfo = null;           // { node, shown, hidden: [{kind, cluster, n}] }
function setCap(node) {
  eCap.fill(0);
  capInfo = null;
  if (node >= 0) {
    const groups = new Map();
    for (let k = off[node]; k < off[node + 1]; k++) {
      const e = adjE[k], j = adj[k];
      const key = T.edgeKind[e] * 64 + comm[j];
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ e, j, w: T.nodeWeight[j] + (g.nodes[j].ref ? 0.5 : 0) });
    }
    const gl_ = [...groups.values()].map((l) => l.sort((p, q) => q.w - p.w)).sort((p, q) => q.length - p.length);
    let shown = 0;
    for (let round = 0; shown < CAP; round++) {
      let any = false;
      for (const l of gl_) if (round < l.length && shown < CAP) { eCap[l[round].e] = 255; shown++; any = true; }
      if (!any) break;
    }
    const hidden = [];
    for (const l of gl_) { const n = l.filter((r) => !eCap[r.e]).length; if (n) hidden.push({ kind: T.edgeKinds[T.edgeKind[l[0].e]], cluster: comm[l[0].j], n }); }
    capInfo = { node, shown, total: deg[node], hidden };
  }
  if (capBuf) { gl.bindBuffer(gl.ARRAY_BUFFER, capBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, eCap); }
}
const nodeVAO = gl.createVertexArray();
gl.bindVertexArray(nodeVAO);
gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
buffer(nAttr); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
const MOTES = 900;
let moteVAO = null;
const emptyVAO = gl.createVertexArray();
gl.bindVertexArray(null);

const posAData = new Float32Array(texW * texW * 4), posBData = new Float32Array(texW * texW * 4);
const texPosA = dataTexture(gl, texW, texW, gl.RGBA32F, gl.RGBA, gl.FLOAT, posAData);
const texPosB = dataTexture(gl, texW, texW, gl.RGBA32F, gl.RGBA, gl.FLOAT, posBData);
const focusTarget = new Uint8Array(texW * texW).fill(128), focusShown = new Float32Array(texW * texW).fill(128), focusBytes = new Uint8Array(texW * texW).fill(128);
const texFocus = dataTexture(gl, texW, texW, gl.R8, gl.RED, gl.UNSIGNED_BYTE, focusBytes);
const labTarget = new Uint8Array(texW * texW), labShown = new Float32Array(texW * texW), labBytes = new Uint8Array(texW * texW);
const texLab = dataTexture(gl, texW, texW, gl.R8, gl.RED, gl.UNSIGNED_BYTE, labBytes);
let labDirty = false;
function updateLab(dt) {
  if (!labDirty) return;
  const k = 1 - Math.exp(-dt / 0.2); let moving = false;
  for (let i = 0; i < N; i++) {
    const d = labTarget[i] - labShown[i];
    if (Math.abs(d) > 1) { labShown[i] += d * k; moving = true; } else labShown[i] = labTarget[i];
    labBytes[i] = labShown[i];
  }
  gl.bindTexture(gl.TEXTURE_2D, texLab); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RED, gl.UNSIGNED_BYTE, labBytes);
  if (!moving) labDirty = false;
}
let focusDirty = false;

// render targets
let W = 0, H = 0, dpr = 1, scene = null, mips = [];
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  if (w === W && h === H) return;
  W = w; H = h; canvas.width = W; canvas.height = H;
  freeTarget(gl, scene); mips.forEach((m) => freeTarget(gl, m)); mips = [];
  scene = makeTarget(gl, W, H);
  let mw = W, mh = H;
  for (let k = 0; k < 6; k++) { mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1); mips.push(makeTarget(gl, mw, mh)); }
  renderSheet();
}
resize();
addEventListener('resize', resize);

// =============================================================================================
// layout (worker) → positions
let POS = null, CENT = null, CRAD = null, R = 600, EXT = [600, 400, 300], VOIDS = [], BBL = [], BB = null, ROLE = null, LF = 200, BENDS = new Float32Array(0);
const worker = new Worker(new URL('./layout-worker.js', import.meta.url), { type: 'module' });
bootS.textContent = `${N.toLocaleString('en-GB')} objects · ${E.toLocaleString('en-GB')} relations · relaxing in three dimensions`;
worker.postMessage({ T: { nodeCount: N, edgeCount: E, clusterCount: C, edges: T.edges, nodeCluster: T.nodeCluster, nodeDegree: T.nodeDegree, nodeYear: T.nodeYear, adjOffsets: off, adjNeighbors: adj }, seed: SEED, parent, clusterHub });
worker.onmessage = (ev) => { onLayout(ev.data); worker.terminate(); };
worker.onerror = (e) => { console.error('layout worker failed', e.message); };
let layoutMs = 0;

function onLayout(L) {
  POS = L.pos; CENT = L.cent; CRAD = L.crad; R = L.R; EXT = L.ext; layoutMs = L.ms;
  VOIDS = L.voids; BB = L.bb; BBL = L.bbList; ROLE = L.role; LF = L.Lf;
  const rnd = mulberry32(SEED * 101 + 7);
  const cDelay = new Float32Array(C); for (let c = 0; c < C; c++) cDelay[c] = rnd();
  for (let i = 0; i < N; i++) {
    posBData.set([POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2], Math.min(1, 0.55 * (1 - T.nodeWeight[i]) + 0.35 * cDelay[comm[i]] + 0.1 * rnd())], i * 4);
    // primordial field: a near-uniform haze the web condenses out of
    let x, y, z; do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd() * 2 - 1; } while (x * x + y * y + z * z > 1);
    const s = R * 1.25;
    posAData.set([lerp(POS[i * 3], x * s, 0.82), lerp(POS[i * 3 + 1], y * s * 0.7, 0.82), lerp(POS[i * 3 + 2], z * s, 0.82), 0], i * 4);
  }
  for (let c = 0; c < C; c++) {
    posBData.set([CENT[c * 3], CENT[c * 3 + 1], CENT[c * 3 + 2], 0], (N + c) * 4);
    posAData.set([CENT[c * 3], CENT[c * 3 + 1], CENT[c * 3 + 2], 0], (N + c) * 4);
  }
  BENDS = L.bends;
  for (let j = 0; j < BENDS.length / 3 && j < 128; j++) {
    posBData.set([BENDS[j * 3], BENDS[j * 3 + 1], BENDS[j * 3 + 2], 0], (N + C + j) * 4);
    posAData.set([BENDS[j * 3], BENDS[j * 3 + 1], BENDS[j * 3 + 2], 0], (N + C + j) * 4);
  }
  gl.bindTexture(gl.TEXTURE_2D, texPosA); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RGBA, gl.FLOAT, posAData);
  gl.bindTexture(gl.TEXTURE_2D, texPosB); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RGBA, gl.FLOAT, posBData);
  // motes: dust in the voids (decoration)
  const md = new Float32Array(MOTES * 4);
  for (let m = 0; m < MOTES; m++) {
    let x, y, z; do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd() * 2 - 1; } while (x * x + y * y + z * z > 1);
    md.set([x * R * 1.4, y * R * 1.0, z * R * 1.4, rnd()], m * 4);
  }
  moteVAO = gl.createVertexArray(); gl.bindVertexArray(moteVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  buffer(md); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
  gl.bindVertexArray(null);

  buildEdges();
  buildRibbons(L);
  writeMeta();
  buildSearchIndex();
  initialView();
  state.ready = true;
  state.growStart = performance.now();
  setTimeout(() => document.body.classList.remove('booting'), GROW ? 1500 : 50);
  // ambient begins on the condensation itself, not after it
  if (AMBIENT0) { state.growDolly = null; startAmbient(); }
}

// =============================================================================================
// camera: orbit about a target, log-distance dolly about the cursor, inertia, van Wijk fly-to
const FOV = 36 * Math.PI / 180;
const cam = {
  target: [0, 0, 0], yaw: 0.6, pitch: 0.28, logD: Math.log(1500),
  tLogD: Math.log(1500), vYaw: 0, vPitch: 0, vPan: [0, 0, 0], anchor: null, fly: null,
};
const dist = () => Math.exp(cam.logD);
const DFAR = () => HOME.d || DFAR0();
// home distance: fit the web's 97th-percentile extent to the plate, broadside
const DFAR0 = () => { const th = Math.tan(FOV / 2), asp = innerWidth / innerHeight; return Math.max(EXT[0] / (0.95 * th * asp), EXT[1] / (0.84 * th)) + EXT[2] * 0.45; };
function eyeOf(tgt, yaw, pitch, d) {
  return [tgt[0] + d * Math.cos(pitch) * Math.sin(yaw), tgt[1] + d * Math.sin(pitch), tgt[2] + d * Math.cos(pitch) * Math.cos(yaw)];
}
const V = new Float32Array(16), P = new Float32Array(16), VP = new Float32Array(16);
function lookAt(out, e, c, up) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2]; let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx; l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out.set([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
}
function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  out.set([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function mul(out, a, b) {
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
    out[i * 4 + j] = s;
  }
}
let EYE = [0, 0, 1], FWD = [0, 0, -1], RIGHT = [1, 0, 0], UPV = [0, 1, 0];
function computeMatrices() {
  const d = dist();
  EYE = eyeOf(cam.target, cam.yaw, cam.pitch, d);
  lookAt(V, EYE, cam.target, [0, 1, 0]);
  RIGHT = [V[0], V[4], V[8]]; UPV = [V[1], V[5], V[9]]; FWD = [-V[2], -V[6], -V[10]];
  perspective(P, FOV, W / H, Math.max(0.5, d * 0.01), d + R * 5);
  mul(VP, P, V);
}
function project(x, y, z) {
  const cx = VP[0] * x + VP[4] * y + VP[8] * z + VP[12], cy = VP[1] * x + VP[5] * y + VP[9] * z + VP[13], cw = VP[3] * x + VP[7] * y + VP[11] * z + VP[15];
  if (cw < 0.5) return null;
  return [(cx / cw * 0.5 + 0.5) * innerWidth, (0.5 - cy / cw * 0.5) * innerHeight, cw];
}
// world point on the focus plane under a CSS pixel
function unprojectOnPlane(sx, sy) {
  const d = dist(), th = Math.tan(FOV / 2);
  const nx = (sx / innerWidth * 2 - 1) * th * (innerWidth / innerHeight), ny = (1 - sy / innerHeight * 2) * th;
  return [0, 1, 2].map((k) => cam.target[k] + (RIGHT[k] * nx + UPV[k] * ny) * d);
}

function flyTo(tgt, d, opts = {}) {
  const a = { p: cam.target.slice(), w: dist() }, b = { p: tgt.slice(), w: d };
  const rho = opts.rho ?? 1.25, rho2 = rho * rho, rho4 = rho2 * rho2;
  const dv = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]];
  const d2 = dv[0] ** 2 + dv[1] ** 2 + dv[2] ** 2;
  let S, at;
  if (d2 < 1e-6) {
    S = Math.log(b.w / a.w) / rho;
    at = (t) => ({ u: t, w: a.w * Math.exp(rho * t * S) });
  } else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
    const b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / rho;
    at = (t) => { const s = t * S; return { u: a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)), w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; };
  }
  const len = Math.abs(S);
  const dur = opts.duration ?? Math.max(1.4, Math.min(6.5, len * 1.25 + 0.9));
  // a spacecraft banks: sweep the orbit a little while travelling, so the structure parallaxes past
  const yaw0 = cam.yaw, yaw1 = opts.yaw ?? cam.yaw + (opts.sweep ?? Math.min(0.5, 0.12 + len * 0.12)) * (Math.sin(cam.yaw * 3.1 + tgt[0]) > 0 ? 1 : -1);
  const p0 = cam.pitch, p1 = opts.pitch ?? cam.pitch;
  cam.fly = { a, dv, at, t: 0, dur, yaw0, yaw1, p0, p1, onDone: opts.onDone };
  cam.vYaw = cam.vPitch = 0; cam.vPan = [0, 0, 0]; cam.anchor = null;
}
function updateCamera(dt) {
  if (cam.fly) {
    const f = cam.fly;
    f.t = Math.min(1, f.t + dt / f.dur);
    const e = ease5(f.t), p = f.at(e);
    cam.target = [f.a.p[0] + f.dv[0] * p.u, f.a.p[1] + f.dv[1] * p.u, f.a.p[2] + f.dv[2] * p.u];
    cam.logD = cam.tLogD = Math.log(p.w);
    cam.yaw = lerp(f.yaw0, f.yaw1, e); cam.pitch = lerp(f.p0, f.p1, e);
    if (f.t >= 1) {
      cam.fly = null;
      // hand over residual angular momentum: the craft keeps drifting, then settles
      cam.vYaw = (f.yaw1 - f.yaw0) / f.dur * 0.25;
      f.onDone && f.onDone();
    }
    return;
  }
  const k = 1 - Math.exp(-dt / 0.12);
  const before = dist();
  cam.logD += (cam.tLogD - cam.logD) * k;
  const ratio = dist() / before;
  if (cam.anchor) {
    for (let i = 0; i < 3; i++) cam.target[i] = cam.anchor[i] + (cam.target[i] - cam.anchor[i]) * ratio;
    if (Math.abs(cam.tLogD - cam.logD) < 1e-4) cam.anchor = null;
  }
  if (!drag) {
    cam.yaw += cam.vYaw * dt; cam.pitch += cam.vPitch * dt;
    const dec = Math.exp(-dt / 0.7); cam.vYaw *= dec; cam.vPitch *= dec;
    for (let i = 0; i < 3; i++) cam.target[i] += cam.vPan[i] * dt;
    const pd = Math.exp(-dt / 0.35); cam.vPan = cam.vPan.map((v) => v * pd);
  }
  // idle drift (decoration of the camera: a slow turn so the depth reads) — off with D
  const idle = (performance.now() - state.lastInput) / 1000;
  if (state.deco && !state.ambient && idle > 5 && PIN_T === null) cam.yaw += 0.018 * dt * smooth(5, 9, idle);
  cam.pitch = Math.max(-1.35, Math.min(1.35, cam.pitch));
}

// =============================================================================================
// semantic zoom
function bands() {
  const zl = Math.log2(DFAR() / dist());
  const far = 1 - smooth(0.6, 1.5, zl), near = smooth(3.0, 3.8, zl);
  return { zl, far, near, mid: Math.max(0, 1 - far - near) };
}
function clusterCentre(c) { return [CENT[c * 3], CENT[c * 3 + 1], CENT[c * 3 + 2]]; }
function ptPos(v) { return v < C ? clusterCentre(v) : [BENDS[(v - C) * 3], BENDS[(v - C) * 3 + 1], BENDS[(v - C) * 3 + 2]]; }
// looking at a subject, turn so its filaments leave sideways across the plate instead of straight at the lens
function sideView(c, pitch0, yaw0) {
  const dirs = [];
  for (const q of RIB) {
    if ((q.a !== c && q.b !== c) || q.path.length < 2) continue;
    const nxt = q.a === c ? q.path[1] : q.path[q.path.length - 2];
    const p = ptPos(nxt), o = clusterCentre(c), d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]], l = Math.hypot(...d) || 1;
    dirs.push([d[0] / l, d[1] / l, d[2] / l, Math.sqrt(q.w)]);
  }
  let best = [yaw0, pitch0], bs = Infinity;
  for (const pitch of [0.12, 0.3, 0.5, 0.7]) for (let k = 0; k < 48; k++) {
    const yaw = yaw0 + (k < 24 ? k : k - 48) / 48 * Math.PI * 2, v = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
    let sc = 0; for (const d of dirs) { const t = d[0] * v[0] + d[1] * v[1] + d[2] * v[2]; sc += d[3] * (t > 0 ? 3 * t * t : t * t); }
    sc += 0.02 * Math.min(k, 48 - k) + 0.3 * Math.abs(pitch - pitch0);
    if (sc < bs) { bs = sc; best = [yaw, pitch]; }
  }
  return best;
}
function nodePos(i) { return [POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]]; }
const DIST = { far: () => DFAR(), mid: (c) => Math.max(CRAD[c] * 5.2, 280), near: () => 125, min: 34 };

// home pose: choose the view in which no two knots (nor their names) overlap, then frame the web
const HOME = { target: [0, 0, 0], d: 0, yaw: 0.62, pitch: 0.3 };
function homeOverlap(yaw, pitch, d) {
  cam.target = [0, 0, 0]; cam.yaw = yaw; cam.pitch = pitch; cam.logD = Math.log(d);
  computeMatrices();
  const disc = [];
  for (let c = 0; c < C; c++) {
    const p = project(...clusterCentre(c)); if (!p) return Infinity;
    const r = CRAD[c] * 1.2 * (innerHeight / 2) / (Math.tan(FOV / 2) * p[2]);
    disc.push([p[0], p[1], r, p[0], p[1] - r - 14, 5.5 * g.clusters[c].name.length + 10]);   // disc and name box
  }
  let s = 0;
  for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
    const A_ = disc[a], B_ = disc[b];
    const dd = Math.hypot(A_[0] - B_[0], A_[1] - B_[1]), o = A_[2] + B_[2] + 18 - dd;
    if (o > 0) s += o * o;
    const ox = Math.min(A_[3] + A_[5] / 2, B_[3] + B_[5] / 2) - Math.max(A_[3] - A_[5] / 2, B_[3] - B_[5] / 2);
    const oy = 24 - Math.abs(A_[4] - B_[4]);
    if (ox > 0 && oy > 0) s += ox * oy * 0.5;
  }
  return s;
}
function fitHome() {
  const save = { t: cam.target.slice(), yaw: cam.yaw, pitch: cam.pitch, l: cam.logD };
  let best = { s: Infinity, yaw: 0.6, pitch: 0.3 };
  const d0 = DFAR0();
  for (let k = 0; k < 36; k++) for (const pitch of [0.12, 0.26, 0.42, 0.6]) {
    const yaw = k * Math.PI / 18, s = homeOverlap(yaw, pitch, d0) + Math.abs(pitch - 0.26) * 40;
    if (s < best.s) best = { s, yaw, pitch };
  }
  HOME.yaw = best.yaw; HOME.pitch = best.pitch; HOME.overlap = best.s;
  let tgt = [0, 0, 0], d = d0;
  const xs = [], ys = [];
  for (let it = 0; it < 4; it++) {
    cam.target = tgt; cam.yaw = HOME.yaw; cam.pitch = HOME.pitch; cam.logD = Math.log(d);
    computeMatrices();
    xs.length = ys.length = 0;
    for (let i = 0; i < N; i += 2) { const p = project(POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]); if (p) { xs.push(p[0]); ys.push(p[1]); } }
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const q = (a, f) => a[Math.floor(f * (a.length - 1))];
    const x0 = q(xs, 0.01), x1 = q(xs, 0.99), y0 = q(ys, 0.01), y1 = q(ys, 0.99);
    const wpp = d * Math.tan(FOV / 2) / (innerHeight / 2);
    const ox = ((x0 + x1) / 2 - innerWidth / 2) * wpp, oy = ((y0 + y1) / 2 - innerHeight / 2 - 8) * wpp;
    tgt = [0, 1, 2].map((k) => tgt[k] + RIGHT[k] * ox - UPV[k] * oy);
    const s = Math.max((x1 - x0) / (innerWidth * 0.84), (y1 - y0) / (innerHeight * 0.76));
    d *= Math.pow(s, 0.85);
  }
  HOME.target = tgt; HOME.d = d;
  cam.target = save.t; cam.yaw = save.yaw; cam.pitch = save.pitch; cam.logD = save.l;
}
const goHome = (opts = {}) => {
  const TAU = Math.PI * 2, wrap = ((((HOME.yaw - cam.yaw) % TAU) + TAU * 1.5) % TAU) - Math.PI;
  flyTo(HOME.target, HOME.d, { pitch: HOME.pitch, ...(opts.sweep ? {} : { yaw: cam.yaw + wrap }), ...opts });
};
function resolveRef(ref) {
  if (!ref) return { node: -1, cluster: -1 };
  if (nodeIndex.has(ref)) return { node: nodeIndex.get(ref), cluster: -1 };
  if (clusterByName.has(ref.toLowerCase())) return { node: -1, cluster: clusterByName.get(ref.toLowerCase()) };
  const m = g.clusters.findIndex((c) => c.motif === ref || c.id === ref);
  return { node: -1, cluster: m };
}

function initialView() {
  fitHome();
  cam.target = HOME.target.slice(); cam.logD = cam.tLogD = Math.log(HOME.d * (GROW ? 1.25 : 1)); cam.yaw = HOME.yaw; cam.pitch = HOME.pitch;
  // enter from where you were: open on the record just being read, then pull back to its subject
  const from = resolveRef(FROM0);
  if (from.node >= 0 && !ZOOM0) {
    const i = from.node;
    cam.target = nodePos(i); cam.logD = cam.tLogD = Math.log(DIST.near() * 0.8);
    state.pendingFrom = i;
    return;
  }
  const { node: focusNode, cluster: focusCluster } = resolveRef(FOCUS0);
  const z = ZOOM0 || (focusNode >= 0 ? 'near' : focusCluster >= 0 ? 'mid' : 'far');
  if (z === 'mid') {
    const c = focusCluster >= 0 ? focusCluster : focusNode >= 0 ? comm[focusNode] : 0;
    cam.target = focusNode >= 0 && ZOOM0 === 'mid' ? nodePos(focusNode) : clusterCentre(c);
    cam.logD = cam.tLogD = Math.log(DIST.mid(c));
    [cam.yaw, cam.pitch] = sideView(c, cam.pitch, cam.yaw);
  } else if (z === 'near') {
    const i = focusNode >= 0 ? focusNode : nodeIndex.get('h-2019-03-17') ?? clusterHub[focusCluster >= 0 ? focusCluster : 0];
    if (SELECT0) { const v = selectView(i); cam.target = v.target; cam.yaw = v.yaw; cam.logD = cam.tLogD = Math.log(v.d); state.pendingSelect = i; }
    else { cam.target = nodePos(i); cam.logD = cam.tLogD = Math.log(DIST.near()); state.pendingHold = i; }
  } else if (focusCluster >= 0 || focusNode >= 0) {
    cam.target = focusNode >= 0 ? nodePos(focusNode) : clusterCentre(focusCluster);
  }
  if (SELECT0 && focusNode >= 0) state.pendingSelect = focusNode;
  if (GROW && z === 'far') state.growDolly = { from: cam.logD, to: Math.log(HOME.d) };
}

// =============================================================================================
// focus (hover / selection neighbourhoods)
function setFocus(node) {
  setCap(node);
  if (node < 0) focusTarget.fill(128);
  else {
    focusTarget.fill(30);
    let n2 = 0; const hop2 = deg[node] > CAP ? 52 : 100;   // a hub's second ring is the whole subject: keep it back
    for (let k = off[node]; k < off[node + 1] && n2 < 4000; k++) {
      const v = adj[k];
      for (let j = off[v]; j < off[v + 1] && n2 < 4000; j++, n2++) if (focusTarget[adj[j]] < hop2) focusTarget[adj[j]] = hop2;
    }
    // a hub held: only the neighbours whose relation is drawn come forward; the rest wait in the list
    for (let k = off[node]; k < off[node + 1]; k++) focusTarget[adj[k]] = deg[node] <= CAP || eCap[adjE[k]] ? 205 : 64;
    focusTarget[node] = 255;
    for (let c = 0; c < C; c++) focusTarget[N + c] = 128;
  }
  focusDirty = true;
}
function updateFocus(dt) {
  if (!focusDirty) return;
  const k = 1 - Math.exp(-dt / 0.14);
  let moving = false;
  for (let i = 0; i < N + C; i++) {
    const d = focusTarget[i] - focusShown[i];
    if (Math.abs(d) > 0.5) { focusShown[i] += d * k; moving = true; } else focusShown[i] = focusTarget[i];
    focusBytes[i] = focusShown[i];
  }
  gl.bindTexture(gl.TEXTURE_2D, texFocus); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RED, gl.UNSIGNED_BYTE, focusBytes);
  if (!moving) focusDirty = false;
}
const focusNode = () => (state.hover >= 0 ? state.hover : state.selected);

// =============================================================================================
// render
let pal = palUniforms(state.mode);
const focusDistS = { x: 1500, v: 0 };
function springTo(s, target, omega, dt) { const d = s.x - target, e = Math.exp(-omega * dt), c = (s.v + omega * d) * dt; s.x = target + (d + c) * e; s.v = (s.v - omega * c) * e; }

const timer = { q: null, pending: [], gpuMs: 0 };
let breath = 0;
function setCommon(prog, B) {
  const u = prog.u;
  gl.uniformMatrix4fv(u.uViewProj, false, VP);
  gl.uniform2f(u.uViewport, W, H);
  gl.uniform1f(u.uProjY, P[5]);
  gl.uniform1i(u.uTexW, texW);
  gl.uniform1f(u.uGrow, state.grow);
  const d = dist();
  gl.uniform1f(u.uFocusDist, focusDistS.x);
  // depth of field: a lens with an in-focus zone. Near zoom stops down, so what you read is sharp.
  const ap = (state.mode ? 8 : 7) * lerp(1, 1.5, B.mid) * lerp(1, 0.55, B.near) * dpr;
  gl.uniform1f(u.uAperture, ap);
  gl.uniform1f(u.uFocusZone, lerp(0.08, 0.32, B.near));
  gl.uniform1f(u.uMaxCoc, 14 * dpr);
  const span = Math.min(d, R * 1.1);
  gl.uniform1f(u.uFogStart, d - span * 0.35);
  gl.uniform1f(u.uFogLen, Math.max(span * lerp(0.8, 1.6, B.near), R * 0.45));
  gl.uniform1f(u.uFogTint, state.mode ? 0.55 : 0.7);
  gl.uniform3fv(u.uFogCol, pal.fog);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texPosA); gl.uniform1i(u.uPosA, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texPosB); gl.uniform1i(u.uPosB, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texFocus); gl.uniform1i(u.uFocus, 2);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, texLab); gl.uniform1i(u.uLab, 3);
}
// kinds: contains, wrote, annotates, echoes, cites, recalls, drafts, inferred, bridges
const KIND_W = [1.15, 1.2, 0.85, 0.7, 0.85, 0.85, 0.95, 0.8, 1.0];
const KIND_I = [0.95, 1.0, 0.85, 0.6, 0.8, 0.85, 0.9, 0.75, 1.0];
// kind as line texture at near: 0 plain, 1 double hairline, 2 ticked, 3 dotted, 4 long dash, 6 finest
const KIND_PAT = new Int32Array([0, 0, 2, 6, 1, 3, 4, 0, 0]);
const deco = { a: state.deco ? 1 : 0, flash: 0 };

function render(dt) {
  const B = bands();
  const d = dist();
  const fn = focusNode();
  let fd = d;
  const fp = fn >= 0 ? fn : state.anchorNode ?? -1;
  if (fp >= 0 && POS) { const p = project(...nodePos(fp)); if (p) fd = p[2]; }
  springTo(focusDistS, fd, 5, dt);
  // decoration fades as an event (and flashes what is leaving)
  deco.a += ((state.deco ? 1 : 0) - deco.a) * (1 - Math.exp(-dt / 0.35));
  deco.flash = Math.max(0, deco.flash - dt / 1.4);

  gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
  gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  if (!state.ready) return B;
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.blendEquation(gl.FUNC_ADD);
  const zoomGain = Math.min(1.1, Math.pow(DFAR() / d, 0.18)) * Math.pow(5000 / N, 0.3);
  const sel = fn >= 0;
  const growRib = smooth(0.55, 1, state.grow);

  // --- filaments: one ribbon per pair of subjects, as wide as its count of relations
  if (ribbonVAO) {
    gl.useProgram(pRib.p); setCommon(pRib, B);
    const ru = pRib.u;
    gl.uniform1f(ru.uBeta, lerp(0.92, 0.45, smooth(0.4, 3.2, B.zl)));
    gl.uniform1f(ru.uGap, 0.22 * Math.cbrt(N / 5000));
    gl.uniform1f(ru.uJitter, lerp(10, 3, smooth(0.5, 3, B.zl)));
    gl.uniform1f(ru.uGain, (state.mode ? 0.42 : 0.34) * Math.pow(5000 / N, 0.15));
    // holding a record up close, its own threads carry the story: the filaments step back to a whisper
    gl.uniform1f(ru.uShow, (1 - 0.9 * B.near) * growRib * (sel ? 1 - 0.8 * smooth(1.4, 2.8, B.zl) : 1));
    // at mid, the subject you are looking at keeps its filaments; those merely passing the lens recede
    let ribA = sel ? N + comm[fn] : -1, ribDim = 0.3, ribMine = 1.5;
    if (!sel && B.mid > 0.05) {
      let bc = -1, bd = Infinity;
      for (let c = 0; c < C; c++) { const q = Math.hypot(CENT[c * 3] - cam.target[0], CENT[c * 3 + 1] - cam.target[1], CENT[c * 3 + 2] - cam.target[2]) / (CRAD[c] + 40); if (q < bd) { bd = q; bc = c; } }
      if (bc >= 0 && bd < 2.5) { ribA = N + bc; ribDim = lerp(1, 0.2, B.mid); ribMine = 1; }
    }
    gl.uniform1f(ru.uDim, ribDim);
    gl.uniform1f(ru.uMine, ribMine);
    gl.uniform1f(ru.uHoverRibbon, state.hoverRibbon ?? -1);
    gl.uniform1f(ru.uFocusA, ribA);
    gl.uniform1f(ru.uRevealOn, 0);
    gl.uniform3fv(ru.uCol, pal.cols);
    gl.bindVertexArray(ribbonVAO);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, RIB.length);
  }

  // --- threads (individual relations)
  gl.useProgram(pEdge.p); setCommon(pEdge, B);
  const eu = pEdge.u;
  gl.uniform1f(eu.uLongPx, 0.5 * Math.hypot(W, H));
  gl.uniform1f(eu.uLongFade, smooth(0.8, 2.2, B.zl));
  gl.uniform1f(eu.uLineW, (state.mode ? 0.95 : 1.0) * dpr);
  gl.uniform1f(eu.uGain, (state.mode ? 0.1 : 0.09) * zoomGain * lerp(1, 1.6, B.mid) * lerp(1, 2.2, B.near));
  gl.uniform1f(eu.uTime, state.time);
  gl.uniform1f(eu.uPulseSpeed, 70 * dpr);
  gl.uniform1f(eu.uPulseGain, state.mode ? 7.0 : 5.5);
  gl.uniform1f(eu.uPulseAll, Q.get('pulse') === 'all' ? 1 : 0);
  gl.uniform1f(eu.uTail, 26 * dpr);
  gl.uniform1f(eu.uRevealOn, state.grow < 1 ? 1 : 0);
  gl.uniform1f(eu.uDim, sel ? 0.16 : 1);
  gl.uniform1f(eu.uTree, lerp(0.9, 1, smooth(0.5, 2.0, B.zl)));
  gl.uniform1f(eu.uDetail, Math.max(B.near, 0.75 * B.mid));
  gl.uniform1f(eu.uNearRule, B.near);
  gl.uniform1f(eu.uMinor, 1 - smooth(0.9, 1.9, B.zl));
  gl.uniform1f(eu.uBridge, 1);
  gl.uniform1f(eu.uFocusOn, fn >= 0 ? 1 : 0);
  gl.uniform1f(eu.uKindTex, smooth(3.3, 4.2, B.zl));
  gl.uniform1iv(eu.uKindPat, KIND_PAT);
  gl.uniform3fv(eu.uCol, pal.cols);
  gl.uniform1fv(eu.uKindW, KIND_W);
  gl.uniform1fv(eu.uKindI, KIND_I);
  if (edgeVAO) { gl.bindVertexArray(edgeVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, E); }

  // --- objects
  gl.useProgram(pNode.p); setCommon(pNode, B);
  const nu = pNode.u;
  gl.uniform1f(nu.uNodeScale, 5.0);
  gl.uniform1f(nu.uGain, (state.mode ? 1.15 : 1) * lerp(0.5, 0.27, smooth(0.6, 3.0, B.zl)) * Math.pow(5000 / N, 0.15));
  gl.uniform1f(nu.uGlyph, smooth(2.6, 3.6, B.zl));
  gl.uniform1f(nu.uDim, sel ? 0.12 : 1);
  gl.uniform1f(nu.uRealBoost, 0.45);
  gl.uniform1f(nu.uPxScale, dpr);
  gl.uniform3fv(nu.uCol, pal.cols);
  gl.bindVertexArray(nodeVAO);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);

  // --- motes (decoration): when D is pressed they flare in vermilion, then go
  if (deco.a > 0.01 && moteVAO) {
    gl.useProgram(pMote.p); setCommon(pMote, B);
    const mu = pMote.u;
    gl.uniform1f(mu.uTime, state.time);
    gl.uniform1f(mu.uMoteGain, (state.mode ? 0.14 : 0.12) * deco.a * (1 + 5 * deco.flash));
    gl.uniform1f(mu.uMoteSize, 1.1 * (1 + 1.5 * deco.flash));
    const mc = deco.flash > 0 ? pal.cols.slice(15, 18).map((v, k) => lerp(pal.mote[k], v, Math.min(1, deco.flash * 1.5))) : pal.mote;
    gl.uniform3fv(mu.uMoteCol, mc);
    gl.bindVertexArray(moteVAO);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, MOTES);
  }
  gl.bindVertexArray(emptyVAO);

  // --- bloom: plate tone (paper) / halation (night); decoration
  const bloomAmt = deco.a * (state.mode ? 0.24 : 0.1);
  if (bloomAmt > 0.002) {
    gl.disable(gl.BLEND);
    gl.useProgram(pDown.p);
    let src = scene;
    for (let k = 0; k < mips.length; k++) {
      const dst = mips[k];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo); gl.viewport(0, 0, dst.w, dst.h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(pDown.u.uSrc, 0);
      gl.uniform2f(pDown.u.uTexel, 1 / src.w, 1 / src.h);
      gl.uniform1f(pDown.u.uThreshold, k === 0 ? (state.mode ? 0.6 : 0.8) : 0); gl.uniform1f(pDown.u.uKnee, 0.3);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = dst;
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(pUp.p);
    for (let k = mips.length - 1; k > 0; k--) {
      const s = mips[k], dst = mips[k - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo); gl.viewport(0, 0, dst.w, dst.h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.uniform1i(pUp.u.uSrc, 0);
      gl.uniform2f(pUp.u.uTexel, 1 / s.w, 1 / s.h); gl.uniform1f(pUp.u.uRadius, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
  gl.disable(gl.BLEND);

  // --- composite
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
  gl.useProgram(pComp.p);
  const cu = pComp.u;
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex); gl.uniform1i(cu.uScene, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mips[0].tex); gl.uniform1i(cu.uBloom, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sheet.tex); gl.uniform1i(cu.uSheet, 2);
  gl.uniform1f(cu.uSheetAmt, deco.a);
  gl.uniform2f(cu.uViewport, W, H);
  gl.uniform1f(cu.uMode, state.mode);
  gl.uniform1f(cu.uExposure, 1.0);
  gl.uniform1f(cu.uBloomAmt, bloomAmt);
  gl.uniform1f(cu.uGrain, deco.a);
  gl.uniform1f(cu.uVignette, deco.a);
  breath = deco.a * 0.035 * Math.sin(state.time * 0.21) * Math.sin(state.time * 0.077 + 1);
  gl.uniform1f(cu.uBreath, breath);
  gl.uniform1f(cu.uTime, state.time);
  gl.uniform3fv(cu.uPaper, pal.ground); gl.uniform3fv(cu.uPaperDeep, pal.deep);
  gl.uniform3fv(cu.uGround, pal.ground); gl.uniform3fv(cu.uGroundDeep, pal.deep);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return B;
}

// =============================================================================================
// labels: cluster names floating at their knots; node labels decluttered with hysteresis
const labelHost = $('#labels');
const shown = new Map(); // key -> {el, i, kind}
const pool = [];
const meas = document.createElement('canvas').getContext('2d');
const widthCache = new Map();
const nodeOrder = Array.from({ length: N }, (_, i) => i).sort((a, b) => (T.nodeWeight[b] + (g.nodes[b].ref ? 0.12 : 0)) - (T.nodeWeight[a] + (g.nodes[a].ref ? 0.12 : 0)));
function labelText(i) { const s = g.nodes[i].label; return s.length > 64 ? s.slice(0, 62).replace(/\s+\S*$/, '') + '…' : s; }
function textWidth(key, txt, font) {
  let w = widthCache.get(key); if (w) return w;
  meas.font = font; w = meas.measureText(txt).width; widthCache.set(key, w); return w;
}
let lastDeclutter = 0, placed = [];
function declutter(B) {
  const vw = innerWidth, vh = innerHeight, cell = 64;
  const gw = Math.ceil(vw / cell) + 1, gh = Math.ceil(vh / cell) + 1, grid = new Array(gw * gh);
  const acc = [];
  const fits = (x0, y0, x1, y1) => {
    const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gw - 1, Math.floor(x1 / cell));
    const r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(gh - 1, Math.floor(y1 / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const l = grid[r * gw + c]; if (!l) continue;
      for (const k of l) { const a = acc[k]; if (x0 < a.x1 && x1 > a.x0 && y0 < a.y1 && y1 > a.y0) return false; }
    }
    return true;
  };
  const claim = (a) => {
    const k = acc.push(a) - 1;
    const c0 = Math.max(0, Math.floor(a.x0 / cell)), c1 = Math.min(gw - 1, Math.floor(a.x1 / cell));
    const r0 = Math.max(0, Math.floor(a.y0 / cell)), r1 = Math.min(gh - 1, Math.floor(a.y1 / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) (grid[r * gw + c] ||= []).push(k);
  };
  const d = dist();
  // cluster names
  const cw = B.far + 0.55 * B.mid;
  if (cw > 0.05) {
    const cl = [];
    for (let c = 0; c < C; c++) {
      const p = project(...clusterCentre(c)); if (!p) continue;
      cl.push([c, p]);
    }
    // incumbents first (hysteresis), then by size; everyone must fit — no overlaps, ever
    cl.sort((a, b) => (shown.has('c' + b[0]) - shown.has('c' + a[0])) || csize[b[0]] - csize[a[0]]);
    const maxRank = Math.round(lerp(11, C, smooth(0.5, 1.8, B.zl)));
    for (const [c, p] of cl) {
      if (clusterRank[c] >= maxRank) continue;
      const s = Math.max(0.62, Math.min(1.35, Math.pow(d / p[2], 0.8) * (0.75 + 0.35 * Math.cbrt(csize[c] / 400))));
      const key = 'c' + c, name = g.clusters[c].name;
      const w = textWidth(key, name, 'italic 500 21px "Cormorant Garamond"') * s;
      const h = 28 * s;
      const yOff = -Math.min(lerp(0.5, 1.02, smooth(0.8, 2.2, B.zl)) * CRAD[c] * (innerHeight / 2) / (Math.tan(FOV / 2) * p[2]), 240) - 14;
      const a = { key, kind: 'cluster', i: c, x0: p[0] - w / 2 - 6, x1: p[0] + w / 2 + 6, y0: p[1] + yOff - h / 2, y1: p[1] + yOff + h / 2, s, depth: p[2], yOff };
      if (a.x0 < 24 || a.x1 > vw - 24 || a.y0 < 78 || a.y1 > vh - 60 || (a.x0 < Math.min(720, vw * 0.48) && a.y1 > vh - 120)) continue;   // names stay whole and clear of the furniture
      if (fits(a.x0, a.y0, a.x1, a.y1)) claim(a);
    }
  }
  // voids: named by the subjects that bound them and never meet across them
  if (cw > 0.05 && VOIDS.length) {
    // the name sits in the emptiest part of the void as seen from here (away from every projected filament)
    const segs = [];
    const kp = []; for (let c = 0; c < C; c++) kp.push(project(...clusterCentre(c)));
    const bp = []; for (let j = 0; j < BENDS.length / 3; j++) bp.push(project(BENDS[j * 3], BENDS[j * 3 + 1], BENDS[j * 3 + 2]));
    (BBL || []).forEach(([a, b], j) => { if (kp[a] && bp[j]) segs.push([kp[a], bp[j]]); if (bp[j] && kp[b]) segs.push([bp[j], kp[b]]); });
    const clear = (x, y) => {
      let m = Infinity;
      for (const [P0, P1] of segs) {
        const vx = P1[0] - P0[0], vy = P1[1] - P0[1], l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((x - P0[0]) * vx + (y - P0[1]) * vy) / l2));
        m = Math.min(m, Math.hypot(P0[0] + vx * t - x, (P0[1] + vy * t - y) * 1.8));
      }
      return m;
    };
    VOIDS.forEach((v, k) => {
      const p0 = project(...v.p); if (!p0) return;
      const rpx = v.r * (innerHeight / 2) / (Math.tan(FOV / 2) * p0[2]);
      if (rpx < 45 || p0[2] < d * 0.3) return;
      let best = [p0[0], p0[1]], bs = -1;
      for (let gx = -3; gx <= 3; gx++) for (let gy = -3; gy <= 3; gy++) {
        const x = p0[0] + gx * rpx * 0.16, y = p0[1] + gy * rpx * 0.12;
        const sc = clear(x, y) - Math.hypot(gx, gy) * 3;
        if (sc > bs) { bs = sc; best = [x, y]; }
      }
      const prev = shown.get('v' + k);
      if (prev && prev.a && Math.hypot(prev.a.px - best[0], prev.a.py - best[1]) < 40) best = [prev.a.px, prev.a.py];
      const p = [best[0], best[1], p0[2]];
      const key = 'v' + k, txt = voidName(v);
      const w = Math.max(textWidth(key, txt, 'italic 18px "Cormorant Garamond"'), 170);
      const a = { key, kind: 'void', i: k, px: p[0], py: p[1], x0: p[0] - w / 2 - 8, x1: p[0] + w / 2 + 8, y0: p[1] - 22, y1: p[1] + 22, depth: p[2] };
      if (a.x0 < 20 || a.x1 > vw - 20 || a.y0 < 70 || a.y1 > vh - 60) return;
      if (fits(a.x0, a.y0, a.x1, a.y1)) claim(a);
    });
  }
  // node labels
  const thr = lerp(0.9, 0.0, smooth(1.0, 3.6, B.zl));
  const maxL = Math.round(16 * B.mid + 48 * B.near);          // mid names the landmarks; near names the neighbourhood
  const fn = focusNode();
  const cand = [];
  if (fn >= 0) { cand.push(fn); for (let k = off[fn]; k < off[fn + 1]; k++) if (eCap[adjE[k]] || deg[fn] <= CAP) cand.push(adj[k]); }
  else if (state.anchorNode >= 0 && B.near > 0.3) cand.push(state.anchorNode);
  let n = 0;
  const slipX = slip.hidden ? vw : vw - 420;
  const tryNode = (i, mode) => {        // mode 0: ordinary, 1: neighbour of the focus, 2: the focus itself
    const forced = mode === 2;
    const p = project(POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]); if (!p) return;
    const depth = p[2];
    if (mode === 0 && (depth > d * 1.9 + 40 || depth < d * 0.3)) return;
    const hub = T.nodeWeight[i] > 0.62;
    const s = Math.max(0.78, Math.min(1.25, Math.pow(d / depth, 0.45)));
    const key = 'n' + i, txt = labelText(i);
    const w = textWidth(key, txt, hub ? '500 14px Newsreader' : '12.5px Newsreader') * s + (g.nodes[i].ref ? 8 : 0);
    const h = (hub ? 17 : 15) * s;
    const r = 4 + 3 * T.nodeWeight[i];
    const a = { key, kind: 'node', i, x0: p[0] + r + 2, x1: p[0] + r + 6 + w, y0: p[1] - h / 2 - 1, y1: p[1] + h / 2 + 1, s, depth, hub, forced };
    if (a.x0 < 30 || a.x1 > slipX - 30 || a.y0 < 70 || a.y1 > vh - 48 || (a.x1 > vw - 150 && a.y1 > vh - 110) || (a.x0 < Math.min(720, vw * 0.48) && a.y1 > vh - 120)) return;
    if (forced || fits(a.x0, a.y0, a.x1, a.y1)) { claim(a); n++; }
  };
  cand.forEach((i, k) => tryNode(i, k === 0 ? 2 : 1));
  if (maxL > 0 && fn < 0) {
    for (const [key, s] of shown) if (s.kind === 'node' && n < maxL && !cand.includes(s.i) && T.nodeWeight[s.i] >= thr - 0.05 && !(fn >= 0 && focusTarget[s.i] < 100)) tryNode(s.i, 0);
    for (const i of nodeOrder) {
      if (n >= maxL || T.nodeWeight[i] < thr) break;
      if (shown.has('n' + i) || cand.includes(i)) continue;
      if (fn >= 0 && focusTarget[i] < 100) continue;
      tryNode(i, 0);
    }
  }
  placed = acc;
  labTarget.fill(0);
  for (const a of acc) if (a.kind === 'node') labTarget[a.i] = 255;
  labDirty = true;
  // apply
  const keep = new Set(acc.map((a) => a.key));
  for (const [key, s] of shown) if (!keep.has(key)) { s.el.classList.remove('on'); s.el.style.opacity = ''; shown.delete(key); const el = s.el; setTimeout(() => { if (![...shown.values()].some((v) => v.el === el)) pool.push(el); }, 500); }
  for (const a of acc) {
    let s = shown.get(a.key);
    if (!s) {
      const el = pool.pop() || labelHost.appendChild(document.createElement('span'));
      if (a.kind === 'cluster') {
        el.className = 'cluster';
        el.innerHTML = `${esc(g.clusters[a.i].name)}<small>${csize[a.i].toLocaleString('en-GB')} objects · ${cRel[a.i].toLocaleString('en-GB')} relations</small>`;
      } else if (a.kind === 'void') {
        const v = VOIDS[a.i];
        el.className = 'void';
        el.innerHTML = `${esc(voidName(v))}<small>${v.w === 0 ? 'void · never connected' : `void · ${v.w} relation${v.w === 1 ? '' : 's'} in fifteen years`}</small>`;
      } else {
        const n = g.nodes[a.i];
        el.className = (a.hub ? 'hub' : '') + (n.ref ? ' real' : ' gen') + (['claude', 'codex', 'antigravity'].includes(n.provenance) ? ' agent p-' + n.provenance : '');
        el.textContent = labelText(a.i);
      }
      s = { el, i: a.i, kind: a.kind };
      shown.set(a.key, s);
      requestAnimationFrame(() => el.classList.add('on'));
    }
    s.a = a;
    s.el.classList.toggle('sel', a.kind === 'node' && a.i === state.selected);
  }
}
function placeLabels(B) {
  const d = dist();
  const cw = B.far + 0.55 * B.mid;
  for (const [, s] of shown) {
    const a = s.a; if (!a) continue;
    let p, op;
    if (s.kind === 'cluster') {
      p = project(...clusterCentre(s.i)); if (!p) { s.el.style.opacity = 0; continue; }
      const fog = Math.exp(-Math.max(0, p[2] - d) / (R * 1.1));
      op = cw * (0.45 + 0.55 * fog);
      const sc = Math.max(0.62, Math.min(1.35, Math.pow(d / p[2], 0.8) * (0.75 + 0.35 * Math.cbrt(csize[s.i] / 400))));
      s.el.style.transform = `translate3d(${(p[0]).toFixed(1)}px, ${(p[1] + a.yOff).toFixed(1)}px, 0) translate(-50%, -50%) scale(${sc.toFixed(3)})`;
    } else if (s.kind === 'void') {
      p = project(...VOIDS[s.i].p); if (!p) { s.el.style.opacity = 0; continue; }
      op = cw * 0.95;
      if (s.vx === undefined) { s.vx = a.px - p[0]; s.vy = a.py - p[1]; }
      s.vx += (a.px - p[0] - s.vx) * 0.15; s.vy += (a.py - p[1] - s.vy) * 0.15;
      p = [p[0] + s.vx, p[1] + s.vy, p[2]];
      s.el.style.transform = `translate3d(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px, 0) translate(-50%, -50%)`;
    } else {
      const i = s.i;
      p = project(POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]); if (!p) { s.el.style.opacity = 0; continue; }
      // names are set type, not ink on the plate: they are never blurred by depth. Only those well
      // behind the focal plane recede, and never below a readable tone.
      const behind = smooth(1.15, 1.9, p[2] / Math.max(focusDistS.x, 1));
      op = (1 - 0.45 * behind) * (a.forced ? 1 : Math.min(1, B.mid + B.near + 0.2));
      if (a.forced) op = 1;
      const r = 4 + 3 * T.nodeWeight[i];
      const sc = Math.max(0.78, Math.min(1.25, Math.pow(d / p[2], 0.45)));
      s.el.style.transform = `translate3d(${(p[0] + r + 3).toFixed(1)}px, ${(p[1]).toFixed(1)}px, 0) translateY(-50%) scale(${sc.toFixed(3)})`;
    }
    s.el.style.opacity = s.el.classList.contains('on') ? op.toFixed(3) : 0;
  }
}

// =============================================================================================
// picking (CPU projection: 10k projections ≈ 0.2 ms)
function pick(sx, sy, radius = 14) {
  if (!POS) return -1;
  let best = -1, bs = Infinity;
  const d = dist();
  for (let i = 0; i < N; i++) {
    const p = project(POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]); if (!p) continue;
    if (p[2] > d * 2.2 + 100) continue;
    const dx = p[0] - sx, dy = p[1] - sy, dd = dx * dx + dy * dy;
    const r = radius + 6 * T.nodeWeight[i];
    if (dd > r * r) continue;
    const score = Math.sqrt(dd) + p[2] / d * 4 - T.nodeWeight[i] * 3;
    if (score < bs) { bs = score; best = i; }
  }
  return best;
}

// =============================================================================================
// specimen slip
const slip = $('#slip');
const PROV_LABEL = { book: 'the book’s own', human: 'Ines’s hand', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', correspondent: 'a correspondent' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
function inkCss(slot) { return (state.mode ? PAL.night : PAL.paper).inks[slot]; }
function openSlip(i) {
  const n = g.nodes[i];
  const provSlot = T.nodeProvenance[i];
  $('#slip-kind').innerHTML = `<span class="sw" style="background:${inkCss(provSlot)}"></span>${esc(n.type)} · ${esc(PROV_LABEL[n.provenance] || n.provenance)}${n.ref ? ' · real record' : ' · generated'}`;
  $('#slip-title').textContent = n.ref ? (A.get(n.ref)?.title || A.get(n.ref)?.name || A.get(n.ref)?.claim || n.label) : n.label;
  const cl = g.clusters[n.cluster];
  const date = n.ref && A.dateOf(n.ref) ? A.formatDate(A.dateOf(n.ref)) : String(n.year);
  $('#slip-meta').innerHTML = `${esc(date)} · in <i style="text-transform:none;font-family:'Cormorant Garamond';font-size:13px;letter-spacing:0">${esc(cl.name)}</i> · ${deg[i]} relation${deg[i] === 1 ? '' : 's'}${n.ref ? ` · <span style="text-transform:none">${esc(n.ref)}</span>` : ''}`;
  let html = '';
  if (n.ref) {
    let tx = A.textOf(n.ref) || '';
    const paras = tx.split(/\n\n+/).filter(Boolean);
    let out = [], len = 0;
    for (const p of paras) { if (len > 900) break; let q = p; if (len + q.length > 1100) q = q.slice(0, Math.max(160, 1100 - len)).replace(/\s+\S*$/, '') + ' …'; out.push(q); len += q.length; }
    if (out.length) html += out.map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('');
    html += `<p class="src">${esc(A.label(n.ref))}</p>`;
  } else {
    html = `<p class="none">Generated record — part of the archive’s synthetic expansion, written in its idiom. There is no text and no page behind it; its relations are real within the generated graph. Enter offers the nearest real record.</p>`;
  }
  $('#slip-text').innerHTML = html;
  // relations, letter by letter: direction, kind, the object, whose hand, and (if inferred) the confidence
  const groups = new Map();
  for (let k = off[i]; k < off[i + 1]; k++) {
    const kind = T.edgeKinds[T.edgeKind[adjE[k]]];
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(k);
  }
  let rh = '';
  const capped = deg[i] > CAP;
  if (capped) rh += `<div class="cap mono">${CAP} of ${deg[i]} relations drawn on the plate, chosen across every kind and destination</div>`;
  for (const [kind, list] of [...groups].sort((p, q) => q[1].length - p[1].length)) {
    list.sort((p, q) => (eCap[adjE[q]] - eCap[adjE[p]]) || (T.nodeWeight[adj[q]] - T.nodeWeight[adj[p]]));
    rh += `<div class="k">${esc(kind)} · ${list.length}</div>`;
    for (const k of list.slice(0, 6)) rh += relLine(i, k);
    if (list.length > 6) {
      const by = new Map(); for (const k of list.slice(6)) { const c = comm[adj[k]]; by.set(c, (by.get(c) || 0) + 1); }
      rh += `<div class="more mono">and ${list.length - 6} more — ${[...by].sort((p, q) => q[1] - p[1]).slice(0, 3).map(([c, n]) => `${esc(g.clusters[c].name)} ${n}`).join(' · ')}</div>`;
    }
  }
  $('#slip-rel').innerHTML = rh;
  slip.hidden = false;
}
slip.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-j]'); if (!a) return;
  const j = +a.dataset.j; select(j, true);
});
function select(i, fly = true) {
  state.selected = i; state.enterAlt = undefined;
  if (i >= 0) state.anchorNode = -1;
  if (i < 0) { slip.hidden = true; setFocus(state.hover); return; }
  setFocus(i);
  openSlip(i);
  if (fly) { const v = selectView(i); flyTo(v.target, v.d, { yaw: v.yaw }); }
}
// frame a knot with its true neighbourhood, set left of centre so the slip does not cover it
function selectView(i) {
  const p = nodePos(i), ds = [];
  for (let k = off[i]; k < off[i + 1]; k++) { const j = adj[k]; ds.push(Math.hypot(POS[j * 3] - p[0], POS[j * 3 + 1] - p[1], POS[j * 3 + 2] - p[2])); }
  ds.sort((a, b) => a - b);
  const r = ds.length ? ds[Math.floor((ds.length - 1) * 0.7)] : 30;
  const d = Math.max(48, Math.min(260, r * 1.9));
  const yaw = cam.yaw + 0.25 * (Math.sin(i * 12.9898) > 0 ? 1 : -1);
  const sh = d * Math.tan(FOV / 2) * (innerWidth / innerHeight) * 0.2;
  return { target: [p[0] + Math.cos(yaw) * sh, p[1], p[2] - Math.sin(yaw) * sh], d, yaw };
}

// =============================================================================================
// falling into a page: Enter on a held real record. The knot opens into its leaf — a clip that grows
// out of the knot's position on the plate while the camera falls toward it. Esc climbs back out.
const pageEl = $('#page');
const page = { open: false, i: -1 };
const HAND = { book: 'the book', human: 'Ines', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
function nearestReal(i) {
  const seen = new Set([i]); let q = [i];
  for (let depth = 0; depth < 4 && q.length; depth++) {
    const nq = [];
    for (const u of q) for (let k = off[u]; k < off[u + 1]; k++) { const j = adj[k]; if (seen.has(j)) continue; if (g.nodes[j].ref) return j; seen.add(j); nq.push(j); }
    q = nq;
  }
  return -1;
}
function relLine(i, k) {
  const j = adj[k], e = adjE[k], out = T.edges[2 * e] === i, kind = T.edgeKinds[T.edgeKind[e]];
  const hand = HAND[PROVS[T.edgeProvenance[e]]] || PROVS[T.edgeProvenance[e]];
  const conf = kind === 'inferred' ? ` · ${Math.round(T.edgeConfidence[e] * 100)}%` : '';
  return `<a class="${out ? 'out' : 'in'}${g.nodes[j].ref ? '' : ' gen'}" data-j="${j}"><span class="rk">${out ? '→' : '←'} ${esc(kind)}</span>${esc(labelText(j))}<span class="rh">${esc(hand)}${conf}</span></a>`;
}
function enterPage() {
  if (page.open) return;
  let i = state.selected;
  if (i < 0 && state.hover >= 0) { select(state.hover, true); return; }
  if (i < 0 && state.anchorNode >= 0) { select(state.anchorNode, true); return; }
  if (i < 0) { flash('hold an object first (click it), then Enter opens its page'); return; }
  const n = g.nodes[i];
  if (!n.ref) {
    // a generated record has no page: answer, and offer the nearest real one
    const j = nearestReal(i);
    if (state.enterAlt === j && j >= 0) { state.enterAlt = undefined; select(j, true); return; }
    state.enterAlt = j;
    const lt = j >= 0 ? labelText(j).replace(/[….]+$/, '') : '', short = lt.length > 30 ? lt.slice(0, 29).trimEnd() + '…' : lt;
    const msg = j >= 0 ? `A generated record has no page. Enter again for the nearest real one: ${short}` : 'A generated record has no page, and no real record lies within three relations';
    flash(msg, 5200);
    const note = $('#slip-text .none'); if (note) { note.classList.remove('pulse'); void note.offsetWidth; note.classList.add('pulse'); }
    return;
  }
  page.open = true; page.i = i;
  $('#pg-kind').textContent = `${n.type} · ${HAND[n.provenance] || n.provenance} · ${g.clusters[n.cluster].name}`;
  const x = A.get(n.ref);
  $('#pg-title').textContent = x?.title || x?.name || x?.claim || n.label;
  const date = A.dateOf(n.ref) ? A.formatDate(A.dateOf(n.ref)) : String(n.year);
  $('#pg-meta').textContent = `${date} · ${n.ref} · ${deg[i]} relation${deg[i] === 1 ? '' : 's'}`;
  const tx = (A.textOf(n.ref) || '').split(/\n\n+/).filter(Boolean);
  $('#pg-text').innerHTML = tx.length ? tx.map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('') : '<p class="none">This record has no running text; it is known by its relations.</p>';
  $('#pg-src').textContent = A.label(n.ref);
  let rh = `<div class="k">relations · ${deg[i]}</div>`;
  for (let k = off[i]; k < off[i + 1] && k - off[i] < 60; k++) rh += relLine(i, k);
  if (deg[i] > 60) rh += `<div class="more mono">and ${deg[i] - 60} more on the plate</div>`;
  $('#pg-rel').innerHTML = rh;
  const p = project(...nodePos(i)) || [innerWidth / 2, innerHeight / 2];
  pageEl.style.setProperty('--ox', `${p[0]}px`); pageEl.style.setProperty('--oy', `${p[1]}px`);
  pageEl.hidden = false; pageEl.classList.remove('open');
  void pageEl.offsetWidth;
  pageEl.classList.add('open');
  document.body.classList.add('paged');
  if (!REDUCED) flyTo(nodePos(i), DIST.min, { duration: 0.75, sweep: 0.05 });
}
function closePage() {
  if (!page.open) return;
  page.open = false;
  pageEl.classList.remove('open');
  document.body.classList.remove('paged');
  const i = page.i;
  setTimeout(() => { if (!page.open) pageEl.hidden = true; }, REDUCED ? 200 : 720);
  if (i >= 0) { const v = selectView(i); flyTo(v.target, v.d, { yaw: v.yaw, duration: REDUCED ? 0.01 : 0.85 }); }
}
pageEl.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-j]');
  if (a) { closePage(); setTimeout(() => select(+a.dataset.j, true), 300); return; }
  if (!e.target.closest('.leaf')) closePage();
});

// =============================================================================================
// seek
let searchIndex = [];
function buildSearchIndex() {
  searchIndex = g.nodes.map((n, i) => ({ i, l: n.label.toLowerCase(), w: T.nodeWeight[i] + (n.ref ? 0.3 : 0) }));
}
const seek = $('#seek'), seekIn = $('#seek-in'), seekOut = $('#seek-out');
let seekSel = 0, seekRes = [];
function openSeek() { seek.hidden = false; seekIn.value = ''; seekOut.innerHTML = ''; seekRes = []; setTimeout(() => seekIn.focus(), 0); }
function closeSeek() { seek.hidden = true; seekIn.blur(); }
seekIn.addEventListener('input', () => {
  const q = seekIn.value.trim().toLowerCase();
  if (!q) { seekOut.innerHTML = ''; seekRes = []; return; }
  const res = [];
  g.clusters.forEach((c, k) => { if (c.name.toLowerCase().includes(q)) res.push({ cluster: k, s: 10 + (c.name.toLowerCase().startsWith(q) ? 5 : 0) }); });
  for (const r of searchIndex) { const p = r.l.indexOf(q); if (p >= 0) res.push({ i: r.i, s: r.w + (p === 0 ? 1 : 0) + (r.l.length < 40 ? 0.2 : 0) }); }
  res.sort((a, b) => b.s - a.s);
  seekRes = res.slice(0, 8); seekSel = 0; drawSeek();
});
function drawSeek() {
  seekOut.innerHTML = seekRes.map((r, k) => r.cluster !== undefined
    ? `<li class="${k === seekSel ? 'on' : ''}" data-k="${k}"><span class="t">supercluster</span><span>${esc(g.clusters[r.cluster].name)}</span></li>`
    : `<li class="${k === seekSel ? 'on' : ''}" data-k="${k}"><span class="t">${esc(g.nodes[r.i].type)}</span><span>${esc(labelText(r.i))}</span></li>`).join('');
}
seekOut.addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) { seekSel = +li.dataset.k; goSeek(); } });
function goSeek() {
  const r = seekRes[seekSel]; if (!r) return;
  closeSeek();
  if (r.cluster !== undefined) { select(-1); const [yaw, pitch] = sideView(r.cluster, cam.pitch, cam.yaw); flyTo(clusterCentre(r.cluster), DIST.mid(r.cluster), { yaw, pitch }); }
  else select(r.i, true);
}
seekIn.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { seekSel = Math.min(seekRes.length - 1, seekSel + 1); drawSeek(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { seekSel = Math.max(0, seekSel - 1); drawSeek(); e.preventDefault(); }
  else if (e.key === 'Enter') { goSeek(); e.preventDefault(); }
  else if (e.key === 'Escape') { closeSeek(); e.preventDefault(); }
  e.stopPropagation();
});

// =============================================================================================
// input
let drag = null;
const pointer = { x: -1, y: -1, inside: false };
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  touch();
  if (state.ambient) { stopAmbient(); }
  cam.fly = null;
  drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, pan: e.shiftKey || e.button === 2 || e.button === 1, t: performance.now(), moved: 0 };
  cam.vYaw = cam.vPitch = 0; cam.vPan = [0, 0, 0];
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true;
  if (state.ambient && (Math.abs(e.movementX) + Math.abs(e.movementY) > 3)) stopAmbient();
  if (!drag) { hoverPending = true; return; }
  touch();
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
  const now = performance.now(), dt = Math.max(1 / 240, (now - drag.t) / 1000); drag.t = now;
  if (drag.pan) {
    const s = dist() * Math.tan(FOV / 2) / (innerHeight / 2);
    const mv = [0, 1, 2].map((k) => (-RIGHT[k] * dx + UPV[k] * dy) * s);
    for (let k = 0; k < 3; k++) cam.target[k] += mv[k];
    cam.vPan = cam.vPan.map((v, k) => v + (mv[k] / dt - v) * 0.35);
  } else {
    const ky = -dx * 0.0042, kp = dy * 0.0034;
    cam.yaw += ky; cam.pitch += kp;
    cam.vYaw += (ky / dt - cam.vYaw) * 0.35; cam.vPitch += (kp / dt - cam.vPitch) * 0.35;
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const click = drag.moved < 5;
  if (performance.now() - drag.t > 80) { cam.vYaw = cam.vPitch = 0; cam.vPan = [0, 0, 0]; }
  drag = null;
  if (click) {
    const i = pick(e.clientX, e.clientY);
    if (i >= 0) select(i, true); else if (state.selected >= 0) select(-1);
  }
});
canvas.addEventListener('pointerleave', () => { pointer.inside = false; hoverPending = true; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault(); touch();
  if (state.ambient) stopAmbient();
  if (cam.fly) { cam.fly = null; }
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  const zoomIn = dy < 0;
  // dolly toward content: the hovered object, else the nearest object to the cursor, so a wheel
  // never carries you into an empty void; and stop at reading distance from it (a floor, not a wall)
  let anchor = null;
  if (zoomIn) {
    const i = state.hover >= 0 ? state.hover : nearestContent(e.clientX, e.clientY, 260);
    if (i >= 0) anchor = nodePos(i);
  }
  cam.anchor = anchor || unprojectOnPlane(e.clientX, e.clientY);
  cam.tLogD = Math.max(Math.log(DIST.min), Math.min(Math.log(DFAR() * 1.6), cam.tLogD + dy * 0.0013));
}, { passive: false });
function nearestContent(sx, sy, maxPx) {
  let best = -1, bs = maxPx * maxPx;
  const d = dist();
  for (let i = 0; i < N; i += (N > 8000 ? 2 : 1)) {
    const p = project(POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]); if (!p || p[2] > d * 2.2) continue;
    const dd = (p[0] - sx) ** 2 + (p[1] - sy) ** 2 - T.nodeWeight[i] * 400;
    if (dd < bs) { bs = dd; best = i; }
  }
  return best;
}
// a filament under the cursor (polyline through its knots, as drawn at far and mid)
function pickRibbon(sx, sy) {
  if (!RIB.length) return -1;
  const B = bands(); if (B.near > 0.6) return -1;
  const kp = []; for (let c = 0; c < C; c++) kp.push(project(...clusterCentre(c)));
  for (let j = 0; j < BENDS.length / 3; j++) kp.push(project(BENDS[j * 3], BENDS[j * 3 + 1], BENDS[j * 3 + 2]));
  let best = -1, bd = 7 * 7;
  RIB.forEach((r, k) => {
    const pts = [r.a, ...r.path, r.b].map((c) => kp[c]);
    const tol = Math.max(5, r.w * 0.22 * (innerHeight / 2) / (Math.tan(FOV / 2) * dist()) * 0.5 + 4);
    for (let j = 0; j + 1 < pts.length; j++) {
      const P0 = pts[j], P1 = pts[j + 1]; if (!P0 || !P1) continue;
      const vx = P1[0] - P0[0], vy = P1[1] - P0[1], l2 = vx * vx + vy * vy || 1;
      const t = Math.max(0.08, Math.min(0.92, ((sx - P0[0]) * vx + (sy - P0[1]) * vy) / l2));
      const dd = (P0[0] + vx * t - sx) ** 2 + (P0[1] + vy * t - sy) ** 2;
      if (dd < bd && dd < tol * tol) { bd = dd; best = k; }
    }
  });
  return best;
}
const tip = $('#tip');
function ribbonText(k) {
  const r = RIB[k], who = ['the books', 'Ines', 'Claude', 'Codex', 'Antigravity', 'bridges'];
  const parts = r.cnt.map((n, s) => (n ? `${who[s]} ${n}` : '')).filter(Boolean).join(' · ');
  const vk = r.path.filter((v) => v < C);
  const via = vk.length ? ` · travels via ${vk.map((c) => g.clusters[c].name).join(', ')}` : '';
  return `<b>${esc(g.clusters[r.a].name)} — ${esc(g.clusters[r.b].name)}</b><span>${r.w} relation${r.w === 1 ? '' : 's'}: ${esc(parts)}${esc(via)}</span>`;
}
let hoverPending = false, hoverTimer = 0;
function updateHover(dt) {
  if (!hoverPending || drag || !state.ready || state.grow < 1) return;
  hoverTimer += dt;
  if (hoverTimer < 0.06) return;
  hoverTimer = 0; hoverPending = false;
  const i = pointer.inside ? pick(pointer.x, pointer.y) : -1;
  if (i !== state.hover) {
    state.hover = i;
    setFocus(i >= 0 ? i : state.selected);
    lastDeclutter = 0;
  }
  const rk = i < 0 && pointer.inside && state.selected < 0 ? pickRibbon(pointer.x, pointer.y) : -1;
  if (rk !== state.hoverRibbon) {
    state.hoverRibbon = rk;
    if (rk >= 0) { tip.innerHTML = ribbonText(rk); tip.hidden = false; } else tip.hidden = true;
  }
  if (rk >= 0) tip.style.transform = `translate(${Math.min(pointer.x + 16, innerWidth - 380)}px, ${pointer.y + 18}px)`;
  canvas.style.cursor = i >= 0 || rk >= 0 ? 'pointer' : 'default';
}
canvas.addEventListener('dblclick', (e) => {
  touch();
  const i = pick(e.clientX, e.clientY);
  if (i >= 0) { select(i, true); return; }
  const rk = pickRibbon(e.clientX, e.clientY);
  if (rk >= 0) { travelTo(RIB[rk].b, RIB[rk].a); return; }
  const j = nearestContent(e.clientX, e.clientY, 400);
  if (j >= 0) flyTo(nodePos(j), Math.max(DIST.near(), dist() * 0.45));
});
// travel: at a knot, the arrows fly along the filament that points most nearly that way; at near
// zoom (or holding an object) they walk to the neighbour that lies that way
function travelTo(c, from = -1) {
  select(-1);
  const p = clusterCentre(c);
  const q = from >= 0 ? clusterCentre(from) : EYE;
  const yaw = Math.atan2(q[0] - p[0], q[2] - p[2]) + 0.55;
  flyTo(p, DIST.mid(c), { yaw, pitch: 0.22, duration: Math.min(5, 2.2 + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 400) });
  state.station = c;
  flash(`travelling to ${g.clusters[c].name}${from >= 0 ? ` along ${Wc[from * C + c] | 0} relations` : ''}`);
}
function travel(dx, dy) {
  const B = bands();
  const nd = state.selected >= 0 ? state.selected : B.near > 0.5 ? nearestContent(innerWidth / 2, innerHeight / 2, 200) : -1;
  const here = project(...cam.target); if (!here) return;
  const score = (p) => { if (!p) return -Infinity; const vx = p[0] - here[0], vy = p[1] - here[1], l = Math.hypot(vx, vy); return l < 8 ? -Infinity : (vx * dx + vy * dy) / l; };
  if (nd >= 0) {
    let best = -1, bs = 0.35;
    const o = project(...nodePos(nd));
    for (let k = off[nd]; k < off[nd + 1]; k++) {
      const j = adj[k], p = project(...nodePos(j)); if (!p || !o) continue;
      const vx = p[0] - o[0], vy = p[1] - o[1], l = Math.hypot(vx, vy); if (l < 4) continue;
      const s = (vx * dx + vy * dy) / l + 0.1 * T.nodeWeight[j];
      if (s > bs) { bs = s; best = j; }
    }
    if (best >= 0) { select(best, true); return; }
  }
  const c0 = nearestCluster(cam.target);
  let best = -1, bs = 0.2;
  for (let c = 0; c < C; c++) if (c !== c0 && BB && BB[c0 * C + c]) { const s = score(project(...clusterCentre(c))); if (s > bs) { bs = s; best = c; } }
  if (best >= 0) travelTo(best, c0);
  else flash('no filament leaves this knot in that direction');
}
function touch() { state.lastInput = performance.now(); }

addEventListener('keydown', (e) => {
  if (!seek.hidden) return;
  if (page.open && e.key !== 'Escape' && e.key !== 'Enter') return;
  touch();
  if (state.ambient) { stopAmbient(); if (e.key !== 'a' && e.key !== 'A') return; }
  const k = e.key;
  const d = dist(), s = d * 0.9;
  const pan = (rx, uy) => { const v = [0, 1, 2].map((q) => (RIGHT[q] * rx + UPV[q] * uy) * s); cam.vPan = cam.vPan.map((x, q) => x + v[q]); cam.fly = null; };
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // A and D belong to ambient and decoration (the brief's honesty key wins over WASD);
  // W/S pan vertically, arrows pan, Q/E orbit.
  switch (k) {
    case 'ArrowLeft': e.preventDefault(); if (e.shiftKey) pan(-1, 0); else travel(-1, 0); break;
    case 'ArrowRight': e.preventDefault(); if (e.shiftKey) pan(1, 0); else travel(1, 0); break;
    case 'ArrowUp': e.preventDefault(); if (e.shiftKey) pan(0, 1); else travel(0, -1); break;
    case 'ArrowDown': e.preventDefault(); if (e.shiftKey) pan(0, -1); else travel(0, 1); break;
    case 'w': case 'W': pan(0, 1); break;
    case 's': case 'S': pan(0, -1); break;
    case 'Enter': enterPage(); break;
    case 'q': case 'Q': cam.vYaw += 0.9; break;
    case 'e': case 'E': cam.vYaw -= 0.9; break;
    case '+': case '=': cam.tLogD = Math.max(Math.log(DIST.min), cam.tLogD - 0.45); cam.anchor = null; cam.fly = null; break;
    case '-': case '_': cam.tLogD = Math.min(Math.log(DFAR() * 1.8), cam.tLogD + 0.45); cam.anchor = null; cam.fly = null; break;
    case '0': case 'Home': select(-1); goHome(); break;
    case '/': e.preventDefault(); openSeek(); break;
    case 'Escape': backOut(); break;
    case 'D': case 'd': toggleDeco(); break;
    case 'L': case 'l': toggleLegend(); break;
    case 'P': case 'p': state.hud = !state.hud; $('#hud').hidden = !state.hud; break;
    case 'I': case 'i': setMode(1 - state.mode); break;
    case 'A': case 'a': startAmbient(); break;
  }
});
function backOut() {
  if (page.open) { closePage(); return; }
  if (state.selected >= 0) { select(-1); return; }
  const B = bands();
  if (B.near > 0.5) { const c = nearestCluster(cam.target); flyTo(clusterCentre(c), DIST.mid(c)); }
  else goHome();
}
function nearestCluster(p) {
  let best = 0, bd = Infinity;
  for (let c = 0; c < C; c++) { const d = (CENT[c * 3] - p[0]) ** 2 + (CENT[c * 3 + 1] - p[1]) ** 2 + (CENT[c * 3 + 2] - p[2]) ** 2; if (d < bd) { bd = d; best = c; } }
  return best;
}
function toggleDeco() { state.deco = !state.deco; if (!state.deco) deco.flash = 1; document.body.classList.toggle('nodeco', !state.deco); if (!state.deco) state.grow = 1; flash(state.deco ? 'decoration restored' : 'decoration off — what remains is data'); }
function toggleLegend() { state.legend = !state.legend; $('#legend').hidden = !state.legend; }
function setMode(m) {
  state.mode = m; pal = palUniforms(m);
  document.body.classList.toggle('night', !!m); document.body.classList.toggle('paper', !m);
  drawLegend();
  if (state.selected >= 0) openSlip(state.selected);
}
let flashT = 0;
function flash(msg, ms = 2600) {
  const el = $('#hint'); if (!el.dataset.orig) el.dataset.orig = el.innerHTML;
  el.innerHTML = `<b>${esc(msg)}</b>`; clearTimeout(flashT); flashT = setTimeout(() => { el.innerHTML = el.dataset.orig; }, ms);
}

// =============================================================================================
// legend
function drawLegend() {
  const P = state.mode ? PAL.night : PAL.paper;
  const who = ['the book’s own', 'Ines', 'Claude', 'Codex', 'Antigravity'];
  $('#lg-inks').innerHTML = who.map((w, s) => `<li><canvas data-ink="${s}"></canvas><span>${w} — <i>${P.names[s]}</i></span></li>`).join('');
  const css = getComputedStyle(document.body);
  const ink = css.getPropertyValue('--ink').trim();
  const dpr2 = 2;
  document.querySelectorAll('#legend canvas[data-ink], #legend canvas[data-sample]').forEach((cv) => {
    cv.width = 46 * dpr2; cv.height = 14 * dpr2; const x = cv.getContext('2d'); x.scale(dpr2, dpr2); x.clearRect(0, 0, 46, 14);
    const s = cv.dataset.sample; const slot = cv.dataset.ink;
    x.strokeStyle = x.fillStyle = slot !== undefined ? P.inks[+slot] : s === 'bridge' ? P.inks[5] : ink;
    x.lineCap = 'butt'; x.lineWidth = 1;
    const ln = (y = 7, x0 = 2, x1 = 44) => { x.beginPath(); x.moveTo(x0, y); x.lineTo(x1, y); x.stroke(); };
    if (slot !== undefined) { for (let k = 0; k < 5; k++) ln(4 + k * 1.6); return; }
    switch (s) {
      case 'knot': for (let k = 0; k < 16; k++) { const a = k * 2.4, r = 2 + (k % 4) * 1.4; x.globalAlpha = 0.4 + 0.15 * (k % 3); x.beginPath(); x.arc(23 + Math.cos(a) * r * 1.6, 7 + Math.sin(a) * r * 0.9, 0.9, 0, 7); x.fill(); } x.globalAlpha = 1; x.beginPath(); x.arc(23, 7, 2.2, 0, 7); x.fill(); break;
      case 'ribbon': x.lineWidth = 0.6; for (let k = 0; k < 7; k++) { x.strokeStyle = k < 4 ? P.inks[1] : k < 6 ? P.inks[2] : P.inks[0]; ln(3.5 + k * 1.15); } break;
      case 'void': x.setLineDash([1, 2]); x.beginPath(); x.ellipse(23, 7, 15, 5.5, 0, 0, 7); x.stroke(); break;
      case 'solid': x.lineWidth = 1.5; ln(); break;
      case 'fine': x.lineWidth = 0.45; ln(); break;
      case 'double': x.lineWidth = 0.7; ln(5.5); ln(8.5); break;
      case 'ticks': x.lineWidth = 0.8; ln(); for (let k = 4; k < 44; k += 7) { x.beginPath(); x.moveTo(k, 4.5); x.lineTo(k, 9.5); x.stroke(); } break;
      case 'dots': for (let k = 4; k < 44; k += 5) { x.beginPath(); x.arc(k, 7, 1, 0, 7); x.fill(); } break;
      case 'longdash': x.lineWidth = 1.2; x.setLineDash([9, 4]); ln(); break;
      case 'dash': x.setLineDash([3, 3]); ln(); break;
      case 'bridge': x.lineWidth = 1.2; x.beginPath(); x.moveTo(2, 12); x.quadraticCurveTo(23, -4, 44, 12); x.stroke(); break;
      case 'bead': { const gr = x.createLinearGradient(10, 0, 32, 0); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, ink); x.lineWidth = 0.6; ln(); x.strokeStyle = gr; x.lineWidth = 2.2; ln(7, 12, 31); x.beginPath(); x.arc(32, 7, 2.2, 0, 7); x.fill(); break; }
      case 'real': x.beginPath(); x.arc(23, 7, 3, 0, 7); x.fill(); x.lineWidth = 0.7; x.beginPath(); x.arc(23, 7, 5.6, 0, 7); x.stroke(); break;
      case 'gen': x.globalAlpha = 0.7; x.lineWidth = 1; x.beginPath(); x.arc(23, 7, 3.2, 0, 7); x.stroke(); x.globalAlpha = 1; break;
    }
  });
  const names = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
  $('#lg-glyphs').innerHTML = names.map((n, t) => `<li><canvas data-glyph="${t}"></canvas><span>${n}</span></li>`).join('');
  document.querySelectorAll('#legend canvas[data-glyph]').forEach((cv) => {
    cv.width = cv.height = 28; const x = cv.getContext('2d'); x.scale(2, 2); x.fillStyle = x.strokeStyle = ink; x.lineWidth = 1.1;
    const t = +cv.dataset.glyph, c = 7, r = 4.6;
    const ring = (rr) => { x.beginPath(); x.arc(c, c, rr, 0, 7); x.stroke(); };
    const dot = (rr) => { x.beginPath(); x.arc(c, c, rr, 0, 7); x.fill(); };
    if (t === 0) { ring(r); dot(2.3); } else if (t === 1) x.fillRect(c - 3.8, c - 3.8, 7.6, 7.6);
    else if (t === 2) dot(4); else if (t === 3) ring(3.6); else if (t === 4) { ring(r); dot(1.4); }
    else if (t === 5) { x.beginPath(); x.moveTo(c, c - r); x.lineTo(c + r, c); x.lineTo(c, c + r); x.lineTo(c - r, c); x.fill(); }
    else if (t === 6) { x.fillRect(c - 0.6, c - r, 1.2, 2 * r); x.fillRect(c - r, c - 0.6, 2 * r, 1.2); }
    else if (t === 7) { x.beginPath(); for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6, rr = k % 2 ? 1.8 : 5.2; x.lineTo(c + Math.cos(a) * rr, c + Math.sin(a) * rr); } x.fill(); }
    else if (t === 8) { for (let k = 0; k < 6; k++) { x.beginPath(); x.arc(c, c, 4.2, k * Math.PI / 3, k * Math.PI / 3 + Math.PI / 6); x.stroke(); } }
    else if (t === 9) { ring(r); ring(2.4); }
  });
}
const HONESTY = 'Every fibre of a filament and every thread is one real relation, a bead runs along it from source to target, and a void is empty because the subjects around it never meet; the drifting motes, the grain of the sheet, its plate tone and breathing, and the idle turn of the camera are decoration, which D removes.';
$('#honesty').textContent = HONESTY; $('#honest-line').textContent = HONESTY;
drawLegend();
if (state.legend) $('#legend').hidden = false;
if (state.mode) setMode(1);
function writeMeta() {
  const warn = NREQ > 20000 ? `<br><span class="warn">asked for ${NREQ.toLocaleString('en-GB')} — drawing ${N.toLocaleString('en-GB')}, the generator’s ceiling</span>` : '';
  $('#meta').innerHTML = `Ines Varley · 9 Jan 2011 – 14 Dec 2026<br>${N.toLocaleString('en-GB')} objects · ${E.toLocaleString('en-GB')} relations · ${C} subjects${VOIDS.length ? ` · ${VOIDS.length} named void${VOIDS.length === 1 ? "" : "s"}` : ''}${warn}`;
}
writeMeta();

// =============================================================================================
// ambient mode: the camera travels the web forever — down filaments from knot to knot, into a real
// record, out across a void — and says one true thing at a time
const caption = $('#caption');
const amb = { wait: 0, cur: 0, n: 0, voidK: 0, capTimer: 0 };
function startAmbient() {
  if (!state.ready) { state.pendingAmbient = true; return; }
  state.ambient = true; document.body.classList.add('ambient');
  if (page.open) closePage();
  select(-1); state.hover = -1; state.anchorNode = -1; setFocus(-1); state.hoverRibbon = -1; tip.hidden = true;
  closeSeek();
  amb.cur = nearestCluster(cam.target); amb.n = 0;
  if (state.grow < 1) {
    // open on the condensation: a slow push in while the web gathers
    cam.target = HOME.target.slice(); cam.yaw = HOME.yaw - 0.35; cam.pitch = HOME.pitch + 0.1;
    cam.logD = cam.tLogD = Math.log(HOME.d * 1.4);
    flyTo(HOME.target, HOME.d * 0.95, { duration: 6.5, yaw: HOME.yaw, pitch: HOME.pitch });
    later(0.8, () => showCaption('the archive, condensing', `${N.toLocaleString('en-GB')} objects`, `${E.toLocaleString('en-GB')} relations among ${C} subjects · Ines Varley, 2011–2026`));
    amb.wait = 7.2;
    amb.cur = clusterRank.indexOf(0);
  } else amb.wait = 0.5;
}
function stopAmbient() {
  if (!state.ambient) return;
  state.ambient = false; document.body.classList.remove('ambient');
  caption.classList.remove('on');
  amb.timers.forEach(clearTimeout); amb.timers = [];
  if (cam.fly) { cam.fly = null; }
}
amb.timers = [];
function later(s, fn) { amb.timers.push(setTimeout(() => { if (state.ambient) fn(); }, s * 1000)); }
const ambRnd = mulberry32(SEED * 977 + 3);
function realNodesOf(c) {
  const out = [];
  for (let i = 0; i < N; i++) if (comm[i] === c && g.nodes[i].ref) out.push(i);
  return out;
}
function quoteFor(c) {
  const ids = realNodesOf(c).filter((i) => ['passage', 'memory', 'note', 'scene', 'discovery'].includes(g.nodes[i].type));
  for (let tries = 0; tries < 14 && ids.length; tries++) {
    const i = ids[Math.floor(ambRnd() * ids.length)];
    const tx = (A.textOf(g.nodes[i].ref) || '').replace(/\s+/g, ' ').trim();
    if (tx.length < 40) continue;
    let q = tx.slice(0, 260);
    const m = q.match(/^(.{60,230}?[.;?!’”])(\s|$)/);
    q = m ? m[1] : q.replace(/\s+\S*$/, '') + ' …';
    return { i, q, src: A.label(g.nodes[i].ref), prov: g.nodes[i].provenance };
  }
  return null;
}
function showCaption(kind, title, sub, quote = false, gloss = false, hold = 7.5) {
  caption.classList.remove('on');
  setTimeout(() => {
    caption.querySelector('.cap-k').textContent = kind;
    const t = caption.querySelector('.cap-t'); t.textContent = title; t.classList.toggle('quote', quote);
    const cs = caption.querySelector('.cap-s'); cs.textContent = sub; cs.classList.toggle('gloss', gloss);
    if (state.ambient) caption.classList.add('on');
    clearTimeout(amb.capTimer); amb.capTimer = setTimeout(() => caption.classList.remove('on'), hold * 1000);
  }, 900);
}
function ambientStep(dt) {
  if (!state.ambient) return;
  if (cam.fly) return;
  // between flights the camera never stops: a slow turn about whatever it is looking at
  cam.yaw += 0.03 * dt;
  cam.pitch = lerp(cam.pitch, 0.22 + 0.16 * Math.sin(state.time * 0.037), 1 - Math.exp(-dt / 5));
  amb.wait -= dt;
  if (amb.wait > 0 || state.grow < 1) return;
  amb.n++;
  const r = ambRnd();
  const kind = amb.n % 7 === 0 ? 'far' : (VOIDS.length && amb.n % 4 === 2) ? 'void' : r < 0.36 ? 'near' : 'travel';
  const c0 = amb.cur;
  if (kind === 'travel') {
    // down a filament to a neighbouring knot, weighted by how many relations travel it
    let tot = 0; const ws = [];
    for (let c = 0; c < C; c++) { const w = c !== c0 && BB[c0 * C + c] ? Math.pow(Wc[c0 * C + c] + 1, 1.2) : 0; ws.push(w); tot += w; }
    let x = ambRnd() * tot, c1 = (c0 + 1) % C; for (let c = 0; c < C; c++) { x -= ws[c]; if (x <= 0 && ws[c] > 0) { c1 = c; break; } }
    const p0 = clusterCentre(c0), p1 = clusterCentre(c1);
    const yaw = Math.atan2(p0[0] - p1[0], p0[2] - p1[2]) + (ambRnd() < 0.5 ? 0.5 : -0.5);
    const dur = 7.5 + 2 * ambRnd();
    flyTo(p1, DIST.mid(c1) * (0.8 + 0.3 * ambRnd()), { duration: dur, yaw, pitch: 0.12 + 0.2 * ambRnd(), rho: 0.9 });
    amb.cur = c1; amb.wait = dur + 3;
    const cl = g.clusters[c1], mot = A.get(cl.motif), w = Wc[c0 * C + c1] | 0;
    later(dur * 0.55, () => showCaption(`along the filament from ${g.clusters[c0].name} · ${w} relation${w === 1 ? '' : 's'}`, cl.name, mot?.gloss || `${csize[c1]} objects`, false, !!mot?.gloss));
  } else if (kind === 'near') {
    const qq = quoteFor(c0) || quoteFor(clusterRank.indexOf(0));
    const i = qq ? qq.i : clusterHub[c0];
    const dur = 7 + 2 * ambRnd();
    flyTo(nodePos(i), DIST.near() * (0.85 + 0.3 * ambRnd()), { duration: dur, sweep: 0.5, pitch: 0.1 + 0.25 * ambRnd() });
    amb.wait = dur + 4.5;
    state.anchorNode = i;
    if (qq) later(dur * 0.6, () => showCaption(`${g.clusters[comm[i]].name} · ${PROV_LABEL[qq.prov] || qq.prov}`, `“${qq.q.replace(/^[“"]|[”"]$/g, '')}”`, qq.src, true, false, 9));
  } else if (kind === 'void') {
    const v = VOIDS[amb.voidK++ % VOIDS.length];
    const dur = 8 + 2 * ambRnd();
    const yaw = cam.yaw + 0.6;
    flyTo(v.p, v.r * 3.6, { duration: dur, yaw, pitch: 0.18 });
    amb.wait = dur + 3.5; amb.cur = v.a; state.anchorNode = -1;
    const around = v.bounds.slice(0, 4).map((c) => g.clusters[c].name).join(', ');
    later(dur * 0.55, () => showCaption(v.w === 0 ? 'a void · never connected in fifteen years' : `a void · ${v.w} relation${v.w === 1 ? '' : 's'} across it in fifteen years`, voidName(v), `bounded by ${around}`, false, false, 8));
  } else {
    goHome({ duration: 9, sweep: 0.6 });
    amb.wait = 12; state.anchorNode = -1;
    later(5, () => showCaption('the whole archive', `${C} subjects, ${VOIDS.length} named void${VOIDS.length === 1 ? "" : "s"}`, `${N.toLocaleString('en-GB')} objects · ${E.toLocaleString('en-GB')} relations · 2011–2026`));
  }
}

// =============================================================================================
// HUD and gnomon
const hud = $('#hud');
if (HUDQ === '1') hud.hidden = false;
const ft = []; let cpuMs = 0;
function updateHud(B) {
  if (!state.hud) return;
  const s = ft.slice().sort((a, b) => a - b);
  const avg = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length), p95 = s[Math.floor(s.length * 0.95)] || 0;
  hud.textContent = [
    `frame  ${avg.toFixed(2)} ms avg · p95 ${p95.toFixed(2)} (rAF Δ)`,
    `cpu    ${cpuMs.toFixed(2)} ms (js + gl submit)`,
    `gpu    ${extTimer ? timer.gpuMs.toFixed(2) + ' ms (timer query)' : 'n/a (no timer query; see __bench())'}`,
    `plate  ${W}×${H} @ dpr ${dpr}`,
    `graph  ${N} nodes · ${E} edges · ${C} clusters`,
    `layout ${layoutMs.toFixed(0)} ms (worker)`,
    `zoom   ${B.zl.toFixed(2)}  far ${B.far.toFixed(2)} mid ${B.mid.toFixed(2)} near ${B.near.toFixed(2)}`,
    `labels ${shown.size}`,
  ].join('\n');
}
const gn = $('#gn').getContext('2d');
function drawGnomon() {
  const css = getComputedStyle(document.body).getPropertyValue('--ink').trim();
  gn.setTransform(1, 0, 0, 1, 0, 0); gn.clearRect(0, 0, 96, 96);
  gn.strokeStyle = css; gn.fillStyle = css; gn.lineWidth = 1.2; gn.font = '15px "IBM Plex Mono"';
  gn.globalAlpha = 0.25; gn.beginPath(); gn.arc(48, 48, 34, 0, 7); gn.stroke(); gn.globalAlpha = 0.7;
  const ax = [[1, 0, 0, 'x'], [0, 1, 0, 'y'], [0, 0, 1, 'z']];
  for (const [x, y, z, n] of ax) {
    const sx = RIGHT[0] * x + RIGHT[1] * y + RIGHT[2] * z, sy = UPV[0] * x + UPV[1] * y + UPV[2] * z;
    const depth = -(FWD[0] * x + FWD[1] * y + FWD[2] * z);
    gn.globalAlpha = 0.35 + 0.4 * (depth * 0.5 + 0.5);
    gn.beginPath(); gn.moveTo(48, 48); gn.lineTo(48 + sx * 30, 48 - sy * 30); gn.stroke();
    gn.fillText(n, 44 + sx * 40, 53 - sy * 40);
  }
  $('#gn-text').innerHTML = `yaw ${((((cam.yaw * 180 / Math.PI) % 360) + 360) % 360).toFixed(0).padStart(3, '0')}°<br>alt ${(cam.pitch * 180 / Math.PI).toFixed(0)}°<br>d ${dist().toFixed(0)}`;
}

// =============================================================================================
// main loop
let last = performance.now(), frame = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const t0 = performance.now();
  const dtRaw = (now - last) / 1000; last = now;
  const dt = Math.min(0.05, Math.max(0, dtRaw));
  if (dtRaw > 0 && dtRaw < 1) { ft.push(dtRaw * 1000); if (ft.length > 120) ft.shift(); }
  state.time = PIN_T !== null ? PIN_T : state.time + dt;
  if (state.ready && state.grow < 1) {
    const gt = (performance.now() - state.growStart) / 1000;
    state.grow = state.deco ? Math.min(1, gt / 3.0) : 1;
    if (state.growDolly) { const e = ease5(Math.min(1, gt / 3.4)); cam.logD = cam.tLogD = lerp(state.growDolly.from, state.growDolly.to, e); }
    if (state.grow >= 1) onGrown();
  } else if (state.growDolly && state.grow >= 1) { cam.logD = cam.tLogD = state.growDolly.to; state.growDolly = null; }
  if (state.ready) { updateCamera(dt); ambientStep(dt); }
  computeMatrices();
  updateHover(dt);
  updateFocus(dt);
  updateLab(dt);
  // GPU timer
  if (extTimer && state.hud) {
    while (timer.pending.length) {
      const q = timer.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!gl.getParameter(extTimer.GPU_DISJOINT_EXT)) timer.gpuMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(q); timer.pending.shift();
    }
    if (timer.pending.length < 4) { timer.q = gl.createQuery(); gl.beginQuery(extTimer.TIME_ELAPSED_EXT, timer.q); }
    else timer.q = null;
  }
  const B = render(dt);
  if (timer.q) { gl.endQuery(extTimer.TIME_ELAPSED_EXT); timer.pending.push(timer.q); timer.q = null; }
  if (state.ready && state.grow >= 1) {
    if (now - lastDeclutter > 120) { declutter(B); lastDeclutter = now; }
    placeLabels(B); placeReticle();
  }
  // zoom band indicator
  const band = B.near > 0.5 ? 'near' : B.far > 0.5 ? 'far' : 'mid';
  const zm = B.mid > 0.45; if (zm !== state.zmid) { state.zmid = zm; document.body.classList.toggle('zmid', zm); }
  if (band !== state.band) { state.band = band; document.querySelectorAll('#zoomband span').forEach((s) => s.classList.toggle('on', s.dataset.z === band)); }
  if ((frame++ & 3) === 0) drawGnomon();
  cpuMs = cpuMs * 0.9 + (performance.now() - t0) * 0.1;
  if ((frame & 15) === 0) updateHud(B);
}
function onGrown() {
  if (state.pendingSelect !== undefined) { const i = state.pendingSelect; state.pendingSelect = undefined; state.selected = i; setFocus(i); openSlip(i); }
  if (state.pendingHold !== undefined) { state.anchorNode = state.pendingHold; state.pendingHold = undefined; }
  if (state.pendingFrom !== undefined) {
    // you arrive holding the record you were reading; then the plate pulls back to show where it lives
    const i = state.pendingFrom; state.pendingFrom = undefined; state.anchorNode = i;
    flash(`you came from ${labelText(i)} — pulling back to ${g.clusters[comm[i]].name}`, 4200);
    setTimeout(() => { if (!state.ambient && state.selected < 0) { const c = comm[i], p = nodePos(i), k = clusterCentre(c); const [yaw, pitch] = sideView(c, cam.pitch, cam.yaw); flyTo(k.map((v, q) => lerp(v, p[q], 0.35)), DIST.mid(c) * 1.1, { duration: REDUCED ? 0.01 : 3.4, yaw, pitch }); } }, 900);
  }
  if (state.pendingAmbient) startAmbient();
}
requestAnimationFrame(tick);

// =============================================================================================
// measurement: render `frames` frames back-to-back, bracketed by a synchronous 1-px readPixels
window.__bench = (frames = 60) => {
  const px = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const t0 = performance.now();
  for (let f = 0; f < frames; f++) { state.time += 1 / 60; computeMatrices(); render(1 / 60); }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const ms = (performance.now() - t0) / frames;
  return { msPerFrame: +ms.toFixed(3), W, H, N, E };
};
window.__state = state; window.__cam = cam;
window.__flyToNode = (ref) => { const i = nodeIndex.get(ref); if (i !== undefined) select(i, true); return i; };
window.__holdGenerated = () => { let i = -1; for (let k = 0; k < N; k++) if (!g.nodes[k].ref && deg[k] >= 4 && comm[k] === comm[nodeIndex.get('h-2019-03-17') ?? 0]) { i = k; break; } if (i >= 0) select(i, true); return i; };

// reticle (UI): follows the held or hovered knot
const reticle = document.getElementById('reticle');
function placeReticle() {
  const i = state.selected >= 0 ? state.selected : state.hover;
  if (i < 0 || !POS || state.grow < 1) { reticle.classList.remove('on'); return; }
  const p = project(POS[i * 3], POS[i * 3 + 1], POS[i * 3 + 2]);
  if (!p) { reticle.classList.remove('on'); return; }
  const s = Math.max(0.7, Math.min(1.6, 0.7 + T.nodeWeight[i]));
  reticle.style.transform = `translate3d(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px, 0) scale(${s.toFixed(2)})`;
  reticle.classList.add('on'); reticle.classList.toggle('hover', state.selected < 0);
}
