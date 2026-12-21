// main.js — Abyss: the Alexandria archive as a living water column.
import { computeLayout, mulberry32 } from './layout.js';
import * as SH from './shaders.js';
import { buildLegend, RULE, RULE_LONG } from './legend.js';

const A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
const N_ASK = parseInt(Q.get('n') || '5000', 10) || 5000;
const N_REQ = Math.max(500, Math.min(12000, N_ASK));
const SEED = parseInt(Q.get('seed') || '1', 10) || 1;
const $ = (s) => document.querySelector(s);

// ------------------------------------------------------------------------------------------------
// palette — restrained, biologically plausible: blue and blue-green dominate; agents are the rare warm lights
const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
const PAL = [
  [0.20, 0.52, 1.00],   // book — the blue of most deep-sea light (≈ 475 nm)
  [0.16, 0.95, 0.80],   // human — turquoise, toward the Aequorea green (≈ 495 nm)
  [1.00, 0.64, 0.20],   // claude — rare gold
  [1.00, 0.28, 0.22],   // codex — the dragonfish's far red
  [0.70, 0.45, 1.00],   // antigravity — ostracod violet
];
export const PAL_CSS = ['#4f9dff', '#3ff2cc', '#ffb04a', '#ff5a48', '#b28bff'];
const PROV_WORDS = { book: 'from the book', human: 'in her own hand', claude: 'Claude Code’s reading', codex: 'Codex’s reading', antigravity: 'Antigravity’s reading', correspondent: 'a letter she received' };
const TYPE_ORG = {
  work: 'ctenophore', author: 'pyrosome', passage: 'dinoflagellate', note: 'flagellate', memory: 'noctiluca',
  scene: 'salp', character: 'copepod', motif: 'medusa', hypothesis: 'lantern', discovery: 'radiolarian',
};
const KINDS = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'];

// ------------------------------------------------------------------------------------------------
// data
const t0 = performance.now();
const G = A.makeGraph({ nodes: N_REQ, seed: SEED });
const T = A.graphToTyped(G);
const N = G.nodes.length, E = G.edges.length, C = G.clusters.length;
const LAY = computeLayout(G, T, SEED);
const layoutMs = performance.now() - t0;
const X = LAY.x, Y = LAY.y, SPACING = LAY.spacing;
const typeIdx = T.nodeType, provIdx = T.nodeProvenance, weight = T.nodeWeight, comm = T.nodeCluster;
const adjOff = T.adjOffsets, adjNb = T.adjNeighbors, adjE = T.adjEdges;
const eSrc = LAY.src, eDst = LAY.dst, eKind = T.edgeKind, eProv = T.edgeProvenance, eConf = T.edgeConfidence;
const rnd = mulberry32(SEED * 7919 + 3);
const seedOf = new Float32Array(N); for (let i = 0; i < N; i++) seedOf[i] = rnd();
const depthOf = new Float32Array(N); for (let i = 0; i < N; i++) depthOf[i] = Math.max(0, Math.min(1, (2026 - (T.nodeYear[i] || 2018)) / 15));
const TS = [1.45, 1.0, 0.62, 0.52, 0.86, 0.95, 0.8, 1.5, 0.8, 1.1];
const radiusW = new Float32Array(N);
for (let i = 0; i < N; i++) { const w = weight[i]; radiusW[i] = SPACING * 0.17 * TS[typeIdx[i]] * (1 + 3.2 * w * w * w); }
const byWeight = Array.from({ length: N }, (_, i) => i).sort((a, b) => weight[b] - weight[a]);

// ------------------------------------------------------------------------------------------------
// params / state
const S = {
  deco: Q.get('deco') !== '0', ambient: Q.get('ambient') === '1', hud: false, legend: false,
  hover: -1, sel: -1, leaf: -1, hoverCand: -1, hoverSince: 0, time: 0, decoT: 0, decoW: 1, sway: 1,
  focusActive: 0, focusActiveTarget: 0, lastInput: 0,
};
if (Q.get('hud') === '1') S.hud = true;
document.body.classList.toggle('nodeco', !S.deco);
S.decoW = S.deco ? 1 : 0;

// ------------------------------------------------------------------------------------------------
// GL
const canvas = $('#gl');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
function fail(msg) { const f = $('#fail'); f.hidden = false; f.textContent = msg; $('#loading').classList.add('gone'); throw new Error(msg); }
if (!gl) fail('This water needs WebGL2, and this browser offers none. Nothing here can be lit without it.');
if (!gl.getExtension('EXT_color_buffer_float')) fail('This GPU cannot render to floating-point targets (EXT_color_buffer_float), so the light cannot be held. The archive is safe; only its picture is missing.');
gl.getExtension('OES_texture_float_linear');
const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

function compile(type, src, name) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); console.error(name, log); throw new Error(name + ': ' + log); }
  return s;
}
function program(vs, fs, name) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs, name + '.vs')); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs, name + '.fs'));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { const log = gl.getProgramInfoLog(p); console.error(name, log); throw new Error(name + ': ' + log); }
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const nm = info.name.replace(/\[0\]$/, ''); u[nm] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}
function target(w, h, filter = gl.LINEAR) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo, w, h };
}
function freeTarget(t) { if (!t) return; gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }

const P = {
  node: program(SH.NODE_VS, SH.NODE_FS, 'node'),
  scatter: program(SH.SCATTER_VS, SH.SCATTER_FS, 'scatter'),
  edge: program(SH.EDGE_VS, SH.EDGE_FS, 'edge'),
  snow: program(SH.SNOW_VS, SH.SNOW_FS, 'snow'),
  down: program(SH.FULLSCREEN_VS, SH.DOWN_FS, 'down'),
  up: program(SH.FULLSCREEN_VS, SH.UP_FS, 'up'),
  comp: program(SH.FULLSCREEN_VS, SH.COMPOSITE_FS, 'composite'),
};

// node data textures
const TEXW = Math.ceil(Math.sqrt(N));
const posData = new Float32Array(TEXW * TEXW * 4);
for (let i = 0; i < N; i++) { posData[i * 4] = X[i]; posData[i * 4 + 1] = Y[i]; posData[i * 4 + 2] = depthOf[i]; posData[i * 4 + 3] = seedOf[i]; }
function floatTex(data) {
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEXW, TEXW, 0, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return tex;
}
const posTex = floatTex(posData);
// state: r = flash arrival (s), g = flash strength, b = focus (eased), a = growth time (s)
const stateData = new Float32Array(TEXW * TEXW * 4);
const growOn = S.deco && Q.get('grow') !== '0' && !Q.get('from') && !Q.get('select');
for (let i = 0; i < N; i++) {
  stateData[i * 4] = -1e4; stateData[i * 4 + 1] = 0; stateData[i * 4 + 2] = 0;
  const yr = T.nodeYear[i] || 2018;
  stateData[i * 4 + 3] = growOn ? 0.35 + (yr - 2011) / 15 * 2.3 + seedOf[i] * 0.3 - (weight[i] > 0.7 ? 0.25 : 0) : -10;
}
const stateTex = floatTex(stateData);
let stateDirty = false;

// geometry
function vao(setup) { const v = gl.createVertexArray(); gl.bindVertexArray(v); setup(); gl.bindVertexArray(null); return v; }
function buf(data, usage = gl.STATIC_DRAW) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage); return b; }
const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
// local crowding: organisms in a dense core each give a little less light, so a core glows instead of clipping
const crowd = (() => {
  const cs = SPACING * 2.5, inv = 1 / cs;
  let mnx = Infinity, mny = Infinity, mxx = -Infinity;
  for (let i = 0; i < N; i++) { mnx = Math.min(mnx, X[i]); mny = Math.min(mny, Y[i]); mxx = Math.max(mxx, X[i]); }
  const gw = Math.floor((mxx - mnx) * inv) + 3;
  const cells = new Map();
  for (let i = 0; i < N; i++) { const k = Math.floor((X[i] - mnx) * inv) + gw * Math.floor((Y[i] - mny) * inv); cells.set(k, (cells.get(k) || 0) + 1); }
  const cnt = new Float32Array(N); let tot = 0;
  for (let i = 0; i < N; i++) {
    const cx = Math.floor((X[i] - mnx) * inv), cy = Math.floor((Y[i] - mny) * inv); let s = 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) s += cells.get(cx + ox + gw * (cy + oy)) || 0;
    cnt[i] = s; tot += s;
  }
  const avg = tot / N, out = new Float32Array(N);
  for (let i = 0; i < N; i++) out[i] = Math.max(0.3, Math.min(1.25, Math.pow(avg / cnt[i], 0.6)));
  return out;
})();
const nodeAttr = new Float32Array(N * 4);
for (let i = 0; i < N; i++) { nodeAttr[i * 4] = typeIdx[i]; nodeAttr[i * 4 + 1] = provIdx[i]; nodeAttr[i * 4 + 2] = weight[i]; nodeAttr[i * 4 + 3] = crowd[i] * (G.nodes[i].ref ? 1 : -1); }
const quadBuf = buf(quad), nodeBuf = buf(nodeAttr);
const nodeVAO = vao(() => {
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, nodeBuf); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
});
const SEG = 18;
const strip = new Float32Array((SEG + 1) * 4);
for (let k = 0; k <= SEG; k++) { strip.set([k / SEG, -1, k / SEG, 1], k * 4); }
// currents: one aggregate per pair of colonies, drawn float to float, thickness = number of real chains between them
const pairCount = new Map();
for (let e = 0; e < E; e++) { const a = comm[eSrc[e]], b = comm[eDst[e]]; if (a === b) continue; const k = Math.min(a, b) * C + Math.max(a, b); pairCount.set(k, (pairCount.get(k) || 0) + 1); }
// a few weighted currents: each colony's two strongest relations, and any pair that is strong in absolute terms
const allPairs = [...pairCount.entries()].sort((p, q) => q[1] - p[1]);
const keepPair = new Set();
{ const per = new Uint8Array(C);
  for (const [k, n] of allPairs) { const a = Math.floor(k / C), b = k % C; if (n >= 3 && (per[a] < 2 || per[b] < 2)) { keepPair.add(k); per[a]++; per[b]++; } }
  for (const [k, n] of allPairs) if (n >= allPairs[0][1] * 0.3) keepPair.add(k); }
const bundles = allPairs.filter(([k]) => keepPair.has(k));
const maxPair = bundles.length ? bundles[0][1] : 1;
const bundleOf = new Map(); bundles.forEach(([k], j) => bundleOf.set(k, E + j));
const EB = E + bundles.length;
const ends = new Uint32Array(EB * 2), eAttr = new Float32Array(EB * 4), eFlash = new Float32Array(EB * 4);
bundles.forEach(([k, n], j) => {
  const e = E + j, a = Math.floor(k / C), b = k % C;
  ends[e * 2] = LAY.root[a]; ends[e * 2 + 1] = LAY.root[b];
  eAttr.set([9, 0, Math.sqrt(n / maxPair), 0], e * 4);
  eFlash.set([-1e4, 0, 1, rnd()], e * 4);
});
for (let e = 0; e < E; e++) {
  ends[e * 2] = eSrc[e]; ends[e * 2 + 1] = eDst[e];
  // w packs: crosses-colonies (bit) + convergence at each end (0..15 each: how crowded with chains that endpoint is)
  const cv = (i) => Math.min(15, Math.round(15 * Math.max(0, Math.log2(Math.max(1, adjOff[i + 1] - adjOff[i]) / 12) / 5)));
  eAttr.set([eKind[e], eProv[e], eConf[e], (comm[eSrc[e]] !== comm[eDst[e]] ? 1 : 0) + 2 * cv(eSrc[e]) + 32 * cv(eDst[e]) + 512 * LAY.treeEdge[e]], e * 4);
  eFlash.set([-1e4, 0, 1, rnd()], e * 4);
}
const stripBuf = buf(strip), endsBuf = buf(ends), eAttrBuf = buf(eAttr), eFlashBuf = buf(eFlash, gl.DYNAMIC_DRAW);
let flashDirty = false;
const edgeVAO = vao(() => {
  gl.bindBuffer(gl.ARRAY_BUFFER, stripBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, endsBuf); gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
  gl.bindBuffer(gl.ARRAY_BUFFER, eAttrBuf); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(2, 1);
  gl.bindBuffer(gl.ARRAY_BUFFER, eFlashBuf); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(3, 1);
});
const NSNOW = 2600;
const snowAttr = new Float32Array(NSNOW * 4);
for (let i = 0; i < NSNOW; i++) { const l = rnd(); snowAttr.set([rnd(), rnd(), Math.pow(l, 0.8), rnd()], i * 4); }
const snowBuf = buf(snowAttr);
const snowVAO = vao(() => {
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, snowBuf); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
});
const emptyVAO = gl.createVertexArray();

// targets
let W = 0, H = 0, DPR = 1, BW = 0, BH = 0;
let sceneT = null, scatterT = null, mips = [];
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  const bw = Math.max(1, Math.round(W * DPR)), bh = Math.max(1, Math.round(H * DPR));
  if (bw === BW && bh === BH) return;
  BW = bw; BH = bh; canvas.width = BW; canvas.height = BH;
  freeTarget(sceneT); freeTarget(scatterT); mips.forEach(freeTarget);
  sceneT = target(BW, BH);
  scatterT = target(Math.max(1, BW >> 2), Math.max(1, BH >> 2));
  mips = [];
  let w = BW, h = BH;
  for (let i = 0; i < 6; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); mips.push(target(w, h)); }
}
resize();

// ------------------------------------------------------------------------------------------------
// camera — zoom = CSS px per world unit; log-space smoothing; zoom about the cursor; inertia; fly-to
const fitZoom = () => Math.min(W / (LAY.bounds.w * 1.06), H / (LAY.bounds.h * 1.1));
const cam = { x: 0, y: 0, zoom: 1, logZ: 0, targetLogZ: 0, vx: 0, vy: 0, anchor: null, dragging: false, flight: null, kx: 0, ky: 0 };
function setZoom(z) { cam.zoom = z; cam.logZ = cam.targetLogZ = Math.log(z); }
const ZMIN = () => fitZoom() * 0.55, ZMAX = () => 210 / SPACING;
const toWorld = (sx, sy) => [cam.x + (sx - W / 2) / cam.zoom, cam.y - (sy - H / 2) / cam.zoom];
const toScreen = (wx, wy) => [W / 2 + (wx - cam.x) * cam.zoom, H / 2 - (wy - cam.y) * cam.zoom];
const LEVEL_SP = { far: null, mid: 38, near: 150 };          // px between neighbouring organisms
function zoomForLevel(l) { return l === 'far' || !LEVEL_SP[l] ? fitZoom() : LEVEL_SP[l] / SPACING; }

function flyPath(a, b, rho = 1.25) {
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  let Sx, at;
  if (d2 < 1e-9) {
    Sx = Math.log(b.w / a.w) / rho;
    at = (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * Sx) });
  } else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
    const b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    Sx = (r1 - r0) / rho;
    at = (t) => {
      const s = t * Sx, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0));
      return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) };
    };
  }
  return { at, length: Math.abs(Sx) };
}
function flyTo(x, y, zoom, { speed = 1, onDone = null, ease = true } = {}) {
  const a = { x: cam.x, y: cam.y, w: W / cam.zoom }, b = { x, y, w: W / zoom };
  const path = flyPath(a, b);
  const dur = Math.max(0.7, Math.min(4.8, path.length * 0.95 / speed + 0.4));
  cam.flight = { path, t: 0, dur, onDone, ease };
  cam.vx = cam.vy = 0; cam.anchor = null;
}
function updateCamera(dt) {
  if (cam.flight) {
    const f = cam.flight;
    f.t = Math.min(1, f.t + dt / f.dur);
    const t = f.t, e = f.ease ? t * t * t * (t * (6 * t - 15) + 10) : t;
    const p = f.path.at(e);
    cam.x = p.x; cam.y = p.y; setZoom(W / p.w);
    if (f.t >= 1) { cam.flight = null; f.onDone && f.onDone(); }
    return;
  }
  // keyboard pan velocity
  if (cam.kx || cam.ky) { const sp = 900 / cam.zoom; cam.vx += (cam.kx * sp - cam.vx) * (1 - Math.exp(-dt / 0.12)); cam.vy += (cam.ky * sp - cam.vy) * (1 - Math.exp(-dt / 0.12)); }
  const k = 1 - Math.exp(-dt / 0.11);
  cam.logZ += (cam.targetLogZ - cam.logZ) * k; cam.zoom = Math.exp(cam.logZ);
  if (cam.anchor) {
    cam.x = cam.anchor.w[0] - (cam.anchor.sx - W / 2) / cam.zoom;
    cam.y = cam.anchor.w[1] + (cam.anchor.sy - H / 2) / cam.zoom;
    if (Math.abs(cam.targetLogZ - cam.logZ) < 1e-4) cam.anchor = null;
  }
  if (!cam.dragging) {
    cam.x += cam.vx * dt; cam.y += cam.vy * dt;
    if (!cam.kx && !cam.ky) { const decay = Math.exp(-dt / 0.34); cam.vx *= decay; cam.vy *= decay; }
  }
}
function zoomBy(f, sx = W / 2, sy = H / 2) {
  cam.flight = null;
  cam.targetLogZ = Math.min(Math.log(ZMAX()), Math.max(Math.log(ZMIN()), cam.targetLogZ + Math.log(f)));
  cam.anchor = { sx, sy, w: toWorld(sx, sy) };
  // zooming in on open water: zoom about the nearest organism instead, so a descent always lands on life
  if (f > 1 && cam.zoom > fitZoom() * 1.5) {
    const [wx, wy] = cam.anchor.w; let best = -1, bd = Infinity;
    for (let i = 0; i < N; i++) { const d = (X[i] - wx) ** 2 + (Y[i] - wy) ** 2; if (d < bd) { bd = d; best = i; } }
    if (best >= 0 && Math.sqrt(bd) * cam.zoom > 70) { const [bx, by] = toScreen(X[best], Y[best]); if (bx > 0 && by > 0 && bx < W && by < H) cam.anchor = { sx: bx, sy: by, w: [X[best], Y[best]] }; else { cam.anchor = { sx: W / 2, sy: H / 2, w: [cam.x, cam.y] }; cam.targetLogZ = Math.min(cam.targetLogZ, Math.log(cam.zoom)); flyTo(X[best], Y[best], cam.zoom * f); } }
  }
}
function goHome(animated = true) {
  const z = fitZoom();
  if (animated) flyTo(0, 0, z); else { cam.x = 0; cam.y = 0; setZoom(z); }
}

// ------------------------------------------------------------------------------------------------
// the current (decoration), mirrored from shaders.js for labels and picking
function swayJS(x, y, s, t, amp, out) {
  const dx = Math.sin(y * 0.0043 + t * 0.23 + 0.8 * Math.sin(x * 0.0021 + t * 0.11)) + 0.35 * Math.sin(t * 0.71 + s * 40);
  const dy = Math.sin(x * 0.0037 - t * 0.19 + 0.8 * Math.sin(y * 0.0027 - t * 0.13)) + 0.35 * Math.cos(t * 0.57 + s * 23);
  out[0] = x + dx * amp; out[1] = y + dy * amp; return out;
}
const tmp2 = [0, 0];
function swayAmp() { return S.sway * Math.min(SPACING * 0.3, 12 / cam.zoom); }
function nodeWorld(i, out = tmp2) { return swayJS(X[i], Y[i], seedOf[i], S.decoT, swayAmp(), out); }

// ------------------------------------------------------------------------------------------------
// picking — uniform grid over tether positions
const GCELL = SPACING * 2.2;
let gminx = Infinity, gminy = Infinity, gmaxx = -Infinity, gmaxy = -Infinity;
for (let i = 0; i < N; i++) { gminx = Math.min(gminx, X[i]); gmaxx = Math.max(gmaxx, X[i]); gminy = Math.min(gminy, Y[i]); gmaxy = Math.max(gmaxy, Y[i]); }
const GW = Math.floor((gmaxx - gminx) / GCELL) + 1, GH = Math.floor((gmaxy - gminy) / GCELL) + 1;
const gHead = new Int32Array(GW * GH).fill(-1), gNext = new Int32Array(N);
for (let i = 0; i < N; i++) { const c = Math.floor((X[i] - gminx) / GCELL) + GW * Math.floor((Y[i] - gminy) / GCELL); gNext[i] = gHead[c]; gHead[c] = i; }
const MAXR = Math.max(...Array.from(radiusW));
function pick(sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  const reach = Math.max(MAXR * 1.2, 14 / cam.zoom) + swayAmp() * 1.5;
  const c0 = Math.max(0, Math.floor((wx - reach - gminx) / GCELL)), c1 = Math.min(GW - 1, Math.floor((wx + reach - gminx) / GCELL));
  const r0 = Math.max(0, Math.floor((wy - reach - gminy) / GCELL)), r1 = Math.min(GH - 1, Math.floor((wy + reach - gminy) / GCELL));
  let best = -1, bestS = Infinity;
  const p = [0, 0];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) for (let i = gHead[c + GW * r]; i >= 0; i = gNext[i]) {
    if (stateData[i * 4 + 3] > S.time) continue;
    nodeWorld(i, p);
    const d = Math.hypot(p[0] - wx, p[1] - wy);
    const acc = Math.max(Math.min(radiusW[i], 84 / cam.zoom) * 1.15, 9 / cam.zoom);
    if (d < acc) { const sc = d / acc - weight[i] * 0.15; if (sc < bestS) { bestS = sc; best = i; } }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------
// a held hub shows at most HUB_CAP of its real chains — chosen one per (kind, destination colony) in
// turn, heaviest neighbour first — and lists the rest; a small organism shows all of its chains
const HUB_CAP = 40;
const chosenCache = new Map();
function chosenNeighbours(i) {
  if (chosenCache.has(i)) return chosenCache.get(i);
  const items = [];
  for (let k = adjOff[i]; k < adjOff[i + 1]; k++) items.push({ v: adjNb[k], e: adjE[k], kind: eKind[adjE[k]], dc: comm[adjNb[k]] });
  let res;
  if (items.length <= HUB_CAP) res = { chosen: items, rest: [], groups: [] };
  else {
    const g = new Map();
    for (const it of items) { const key = it.kind + '|' + it.dc; if (!g.has(key)) g.set(key, []); g.get(key).push(it); }
    const groups = [...g.values()].map((a) => a.sort((p, q) => weight[q.v] - weight[p.v])).sort((a, b) => b.length - a.length);
    const chosen = [];
    for (let r = 0; chosen.length < HUB_CAP; r++) { let took = false; for (const a of groups) if (a[r] && chosen.length < HUB_CAP) { chosen.push(a[r]); took = true; } if (!took) break; }
    const cs = new Set(chosen);
    res = { chosen, rest: items.filter((it) => !cs.has(it)), groups };
  }
  chosenCache.set(i, res); return res;
}

// light that answers: a flash propagating along REAL edges only, hop by hop, with delay and decay
function flashFrom(src, { hops = 2, strength = 1, cap = 100 } = {}) {
  const only1 = adjOff[src + 1] - adjOff[src] > HUB_CAP ? new Set(chosenNeighbours(src).chosen.map((it) => it.e)) : null;
  const now = S.time;
  const arrive = new Map(); arrive.set(src, now);
  const sv = (i, s, t) => { const o = i * 4; if (stateData[o] < now - 1.2 || stateData[o + 1] <= s) { stateData[o] = t; stateData[o + 1] = s; } };
  sv(src, 1.25 * strength, now);
  let frontier = [src];
  const pxPerS = 520 * DPR;
  for (let h = 1; h <= hops; h++) {
    const next = [];
    const cand = [];
    for (const u of frontier) {
      const tu = arrive.get(u);
      // a great hub absorbs a passing signal rather than relaying it to hundreds (it still lights itself)
      if (h > 1 && adjOff[u + 1] - adjOff[u] > 48) continue;
      for (let k = adjOff[u]; k < adjOff[u + 1]; k++) {
        const v = adjNb[k], e = adjE[k];
        if (arrive.has(v) && arrive.get(v) <= tu) continue;
        if (h === 1 && only1 && !only1.has(e)) continue;
        cand.push([u, v, e, tu]);
      }
    }
    const capH = h === 1 ? 160 : Math.round(cap / (h - 1) / 2.5);
    if (cand.length > capH) cand.sort((p, q) => weight[q[1]] - weight[p[1]]).length = capH;
    for (const [u, v, e, tu] of cand) {
      const len = Math.hypot(X[u] - X[v], Y[u] - Y[v]) * cam.zoom * DPR;
      const travel = Math.min(1.1, Math.max(0.16, len / pxPerS)) + 0.04;
      const tv = tu + travel;
      const prev = arrive.get(v);
      const s = strength * (h === 1 ? 0.8 : h === 2 ? 0.42 : 0.22);
      // the chain itself carries the light
      // beyond the first hop, light that leaves the colony runs along the current between the two colonies
      // (the aggregate of their real chains) instead of drawing one more long single line across the water
      const cross = comm[u] !== comm[v];
      const o = e * 4;
      if (!(h > 1 && cross) && (eFlash[o] < now - 0.05 || eFlash[o] + eFlash[o + 2] < now)) {
        eFlash[o] = tu; eFlash[o + 1] = (eSrc[e] === u ? 1 : -1) * s; eFlash[o + 2] = travel;
      }
      if (comm[u] !== comm[v]) {
        const bj = bundleOf.get(Math.min(comm[u], comm[v]) * C + Math.max(comm[u], comm[v]));
        if (bj !== undefined) { const ob = bj * 4; eFlash[ob] = tu; eFlash[ob + 1] = (ends[bj * 2] === LAY.root[comm[u]] ? 1 : -1) * s * 0.8; eFlash[ob + 2] = Math.max(travel, 0.6); }
      }
      if (h > 1 && cross) continue;
      if (prev === undefined || tv < prev) { arrive.set(v, tv); if (prev === undefined) next.push(v); sv(v, s, tv); }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  stateDirty = true; flashDirty = true;
}

// focus: the touched node, its true neighbours (1 hop) and their neighbours (2 hops, capped)
const focusTarget = new Float32Array(N);
let focusFrom = -2, focusAnimating = false;
function setFocus(node) {
  if (node === focusFrom) return;
  focusFrom = node;
  if (node < 0) { S.focusActiveTarget = 0; focusAnimating = true; return; }
  focusTarget.fill(0);
  if (adjOff[node + 1] - adjOff[node] > HUB_CAP) {
    for (const it of chosenNeighbours(node).chosen) focusTarget[it.v] = 0.82;
    focusTarget[node] = 1; S.focusActiveTarget = 1; focusAnimating = true; return;
  }
  const second = [];
  for (let k = adjOff[node]; k < adjOff[node + 1]; k++) {
    const v = adjNb[k];
    for (let j = adjOff[v]; j < adjOff[v + 1]; j++) second.push(adjNb[j]);
  }
  second.sort((a, b) => weight[b] - weight[a]);
  const cap2 = Math.min(second.length, 260);
  for (let i = 0; i < cap2; i++) focusTarget[second[i]] = Math.max(focusTarget[second[i]], 0.36);
  for (let k = adjOff[node]; k < adjOff[node + 1]; k++) focusTarget[adjNb[k]] = 0.82;
  focusTarget[node] = 1;
  S.focusActiveTarget = 1; focusAnimating = true;
}
function updateFocus(dt) {
  const k = 1 - Math.exp(-dt / 0.16);
  S.focusActive += (S.focusActiveTarget - S.focusActive) * k;
  if (!focusAnimating) return;
  let moving = false;
  const kk = 1 - Math.exp(-dt / 0.14);
  for (let i = 0; i < N; i++) {
    const o = i * 4 + 2, cur = stateData[o], tg = S.focusActiveTarget > 0 ? focusTarget[i] : cur;
    if (Math.abs(tg - cur) > 0.003) { stateData[o] = cur + (tg - cur) * kk; moving = true; } else stateData[o] = tg;
  }
  stateDirty = true;
  if (!moving && Math.abs(S.focusActive - S.focusActiveTarget) < 0.002) focusAnimating = false;
}
function refreshFocus() {
  const f = S.hover >= 0 ? S.hover : S.sel;
  setFocus(f);
}

// ------------------------------------------------------------------------------------------------
// labels (DOM, decluttered with hysteresis)
const labelHost = $('#labels'), clusterHost = $('#clusterLabels');
const shown = new Map(), pool = [];
const meas = document.createElement('canvas').getContext('2d');
const widthCache = new Float32Array(N);
function shortLabel(i) { const l = G.nodes[i].label; return l.length > 46 ? l.slice(0, 44).trimEnd() + '…' : l; }
let lastDeclutter = 0;
function labelInfo(i) {
  const p = nodeWorld(i, [0, 0]);
  const [sx, sy] = toScreen(p[0], p[1]);
  const r = Math.min(radiusW[i] * cam.zoom, 84);
  return [sx, sy, r];
}
function chromeRects() {
  const r = [];
  for (const sel of ['#plate', '#gauge', '#hints', '#ruleLine', '#specimen', '#legend', '#caption.on', '#decoFlag', '#ruler']) {
    const el = document.querySelector(sel); if (!el || el.hidden) continue;
    const cs = el.offsetParent === null && getComputedStyle(el).position !== 'fixed'; if (cs) continue;
    if (parseFloat(getComputedStyle(el).opacity) < 0.05) continue;
    const b = el.getBoundingClientRect(); if (b.width && b.height) r.push([b.left - 6, b.top - 4, b.right + 6, b.bottom + 4]);
  }
  return r;
}
function declutter() {
  const sp = SPACING * cam.zoom;
  const max = sp > 80 ? 150 : sp > 30 ? 46 : 30;
  const minR = sp > 80 ? 5 : 8;
  const cell = 64, gw = Math.ceil(W / cell) + 1, gh = Math.ceil(H / cell) + 1, grid = new Array(gw * gh);
  const acc = [];
  const fnode = S.hover >= 0 ? S.hover : S.sel;
  const blocks = chromeRects();
  const hitsChrome = (x0, y0, x1, y1) => { for (const b of blocks) if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return true; return false; };
  const free = (x0, y0, x1, y1) => {
    const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gw - 1, Math.floor(x1 / cell));
    const r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(gh - 1, Math.floor(y1 / cell));
    for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) { const list = grid[rr * gw + cc]; if (!list) continue; for (const k of list) { const a = acc[k]; if (x0 < a[3] && x1 > a[1] && y0 < a[4] && y1 > a[2]) return false; } }
    return true;
  };
  const occupy = (i, x0, y0, x1, y1) => {
    const k = acc.push([i, x0, y0, x1, y1]) - 1;
    const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gw - 1, Math.floor(x1 / cell));
    const r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(gh - 1, Math.floor(y1 / cell));
    for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) (grid[rr * gw + cc] ||= []).push(k);
  };
  clusterOK.fill(0);
  if (clusterBase() > 0.02) for (const c of clusterOrder) {
    const [sx, sy] = clusterAnchor(c); const w = clusterW[c] || 120;
    const x0 = sx - w / 2 - 6, y0 = sy + 2, x1 = sx + w / 2 + 6, y1 = sy + 40;
    if (x1 < 0 || x0 > W || y1 < 0 || y0 > H || hitsChrome(x0, y0, x1, y1) || !free(x0, y0, x1, y1)) continue;
    clusterOK[c] = 1; occupy(-1 - c, x0, y0, x1, y1);
  }
  const tryPlace = (i, force) => {
    if (stateData[i * 4 + 3] > S.time) return;
    const [sx, sy, r] = labelInfo(i);
    if (!force && r < minR) return;
    if (sx < -40 || sy < 10 || sx > W - 20 || sy > H - 10) return;
    if (!widthCache[i]) { meas.font = (weight[i] > 0.6 ? 'italic 13.5px' : '12px') + ' "Old Standard TT", Georgia, serif'; widthCache[i] = meas.measureText(shortLabel(i)).width + (weight[i] > 0.6 ? 0 : 0); }
    const w = widthCache[i] + 4;
    const lx = sx + Math.max(4, r * 0.95) + 3, ly = sy - 7;
    const x0 = lx - 2, y0 = ly - 2, x1 = lx + w + 2, y1 = ly + 16;
    if (hitsChrome(x0, y0, x1, y1) || !free(x0, y0, x1, y1)) return;
    occupy(i, x0, y0, x1, y1);
  };
  // focus first: the touched organism and its true neighbours get their names
  if (fnode >= 0) {
    tryPlace(fnode, true);
    const nb = [];
    for (let k = adjOff[fnode]; k < adjOff[fnode + 1]; k++) nb.push(adjNb[k]);
    nb.sort((a, b) => weight[b] - weight[a]);
    for (const v of nb.slice(0, 40)) tryPlace(v, sp > 14);
  }
  for (const i of shown.keys()) if (acc.length < max) tryPlace(i, false);
  for (const i of byWeight) { if (acc.length >= max) break; if (!shown.has(i)) tryPlace(i, false); }
  applyLabels(acc, fnode);
}
function applyLabels(acc, fnode) {
  // (cluster names were placed in the same grid; only organisms' labels are applied here)
  acc = acc.filter((a) => a[0] >= 0); // eslint-disable-line no-param-reassign
  const keep = new Set(acc.map((a) => a[0]));
  for (const [i, el] of shown) if (!keep.has(i)) { el.classList.remove('on', 'dimmed', 'lit'); shown.delete(i); setTimeout(() => { if (!el.classList.contains('on')) pool.push(el); }, 450); }
  for (const a of acc) {
    let el = shown.get(a[0]);
    if (!el) {
      el = pool.pop() || labelHost.appendChild(document.createElement('span'));
      el.textContent = shortLabel(a[0]);
      el.className = weight[a[0]] > 0.6 ? 'hub' : '';
      shown.set(a[0], el);
      requestAnimationFrame(() => el.classList.add('on'));
    }
    const lit = fnode >= 0 && stateData[a[0] * 4 + 2] > 0.5;
    el.classList.toggle('lit', lit);
    el.classList.toggle('dimmed', fnode >= 0 && !lit && S.focusActive > 0.5);
  }
}
function positionLabels(still) {
  for (const [i, el] of shown) {
    const [sx, sy, r] = labelInfo(i);
    let lx = sx + Math.max(4, r * 0.95) + 3, ly = sy - 7;
    if (still) { lx = Math.round(lx); ly = Math.round(ly); }
    el.style.transform = `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0)`;
  }
}
// cluster names — chart labels for the colonies, in sloping letters as hydrographic names are set
const clusterEls = [];
for (let c = 0; c < C; c++) {
  const el = document.createElement('div');
  const cl = G.clusters[c];
  el.innerHTML = `${cl.name}<small>${cl.size} organisms</small>`;
  if (cl.size > N * 0.08) el.classList.add('big');
  clusterHost.appendChild(el);
  clusterEls.push(el);
}
const clusterOrder = Array.from({ length: C }, (_, c) => c).sort((a, b) => G.clusters[b].size - G.clusters[a].size);
let clusterW = [];
// each colony's name sits under its body, centred on it
const colBox = []; for (let c = 0; c < C; c++) colBox.push([Infinity, -Infinity, Infinity, -Infinity]);
for (let i = 0; i < N; i++) { const b = colBox[comm[i]]; b[0] = Math.min(b[0], X[i]); b[1] = Math.max(b[1], X[i]); b[2] = Math.min(b[2], Y[i]); b[3] = Math.max(b[3], Y[i]); }
const clusterOK = new Uint8Array(C);
function clusterAnchor(c) { const b = colBox[c]; return toScreen((b[0] + b[1]) / 2, b[2]); }
function clusterBase() { const L = S.levels || { farW: 1, midW: 0 }; return Math.max(L.farW, L.midW * 0.55) * (1 - 0.7 * S.focusActive); }
function positionClusters() {
  const base = clusterBase();
  for (const c of clusterOrder) {
    const el = clusterEls[c];
    const [sx, sy] = clusterAnchor(c);
    if (!clusterW[c]) clusterW[c] = el.offsetWidth || 120;
    const w = clusterW[c];
    const target = clusterOK[c] ? base : 0;
    const cur = parseFloat(el.dataset.o || '0');
    const nv = cur + (target - cur) * 0.12;
    el.dataset.o = nv;
    el.style.opacity = nv.toFixed(3);
    el.style.transform = `translate3d(${(sx - w / 2).toFixed(1)}px, ${(sy + 8).toFixed(1)}px, 0)`;
  }
}

// ------------------------------------------------------------------------------------------------
// specimen label (an opened node) and the reticle
const spEl = $('#specimen'), retEl = $('#reticle');
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function md(s) { return esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>'); }
function clip(s, n = 620) { s = String(s || '').trim(); if (s.length <= n) return s; const cut = s.slice(0, n); return cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 40)) + ' …'; }
function nodeText(i, n = 620) {
  const node = G.nodes[i], ref = node.ref;
  if (!ref) return { text: '', note: 'A synthetic specimen: the generator grew it in the idiom of this colony. There is no text behind it.' };
  const it = A.get(ref), ty = A.typeOf(ref);
  let text = '';
  try {
    if (ty === 'work' || ty === 'manuscript') text = it.note || it.premise || '';
    else if (ty === 'motif') text = it.gloss;
    else if (ty === 'hypothesis') text = it.claim + (it.history && it.history.length ? `  (confidence ${Math.round(it.history[it.history.length - 1].confidence * 100)}%)` : '');
    else if (ty === 'discovery') text = it.thesis;
    else if (ty === 'annotation') text = (it.quote ? '“' + it.quote + '”' : '') + (it.note ? '\n\n' + it.note : '');
    else if (ty === 'chapter') text = it.summary || '';
    else if (ty === 'character') text = (it.role ? it.role + '. ' : '') + (it.note || '');
    else if (ty === 'text') text = (it.blocks && it.blocks[0] && (it.blocks[0].text || (it.blocks[0].lines || []).map((l) => l.text).join('\n'))) || A.textOf(ref);
    else text = A.textOf(ref) || '';
  } catch (e) { text = ''; }
  return { text: clip(text, n), note: '' };
}
const PROV_SHORT = ['book', 'her hand', 'Claude', 'Codex', 'Antigravity'];
function relLine(i, it) {
  const out = eSrc[it.e] === i;
  const n = G.nodes[it.v];
  const conf = it.kind === 7 ? ` · ${Math.round(eConf[it.e] * 100)}%` : '';
  return `<li><b>${KINDS[it.kind]}</b> ${out ? '→' : '←'} <span class="${n.ref ? '' : 'gen'}">${esc(shortLabel(it.v))}</span> <i>${PROV_SHORT[eProv[it.e]]}${conf}</i></li>`;
}
function relationHTML(i, rel, maxLines) {
  const deg = adjOff[i + 1] - adjOff[i];
  const ch = chosenNeighbours(i);
  if (deg <= maxLines) return `<div class="rh">${deg} real chain${deg === 1 ? '' : 's'}</div><ol>${ch.chosen.map((it) => relLine(i, it)).join('')}</ol>`;
  if (!ch.rest.length) return `<div class="rh">${deg} real chains — ${rel}</div><ol>${ch.chosen.slice(0, maxLines).map((it) => relLine(i, it)).join('')}</ol><div class="rm">and ${deg - maxLines} more, all lit in the water</div>`;
  // a hub: the drawn sample, and the rest as counts by kind and colony
  const rest = new Map();
  for (const it of ch.rest) { const key = KINDS[it.kind] + ' → ' + (it.dc === comm[i] ? 'its own colony' : G.clusters[it.dc].name); rest.set(key, (rest.get(key) || 0) + 1); }
  const rl = [...rest.entries()].sort((a, b) => b[1] - a[1]);
  return `<div class="rh">${deg} real chains · ${ch.chosen.length} drawn, one per kind and colony in turn</div>` +
    `<div class="rm">not drawn: ${rl.slice(0, 6).map(([k, n]) => `<b>${n}</b> ${esc(k)}`).join(' · ')}${rl.length > 6 ? ` · and ${rl.slice(6).reduce((a, b) => a + b[1], 0)} more` : ''}</div>`;
}
function openSpecimen(i) {
  document.body.classList.toggle('held', i >= 0);
  if (i < 0) { spEl.hidden = true; return; }
  const node = G.nodes[i];
  const ref = node.ref;
  const prov = ref ? A.provenanceOf(ref) : node.provenance;
  const date = ref && A.dateOf(ref);
  const { text, note } = nodeText(i);
  const kinds = {};
  for (let k = adjOff[i]; k < adjOff[i + 1]; k++) { const kn = KINDS[eKind[adjE[k]]]; kinds[kn] = (kinds[kn] || 0) + 1; }
  const rel = Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<b>${v}</b> ${k}`).join(' · ');
  const pi = Math.max(0, PROV.indexOf(prov === 'correspondent' ? 'human' : prov));
  spEl.querySelector('.sp-no').innerHTML = `<span>specimen ${String(i + 1).padStart(5, '0')}</span><span>${esc(G.clusters[comm[i]].name)}</span>`;
  spEl.querySelector('.sp-kind').innerHTML = `<i class="sw" style="color:${PAL_CSS[pi]}"></i>${esc(node.type)} · <span style="opacity:.75">${TYPE_ORG[node.type] || ''}</span>`;
  spEl.querySelector('.sp-title').textContent = ref ? (A.label(ref) || node.label) : node.label;
  spEl.querySelector('.sp-text').innerHTML = text ? md(text).replace(/\n\n/g, '<br><br>').replace(/\n/g, '<br>') : '';
  spEl.querySelector('.sp-prov').innerHTML = esc(`${PROV_WORDS[prov] || prov}${date ? ' · ' + A.formatDate(date) : node.year ? ' · entered ' + node.year : ''}${ref ? ' · ' + ref : ''}`) + (note ? `<br><span style="font-family:var(--serif);font-style:italic;font-size:12px;letter-spacing:0">${esc(note)}</span>` : '');
  spEl.querySelector('.sp-rel').innerHTML = relationHTML(i, rel, 12);
  spEl.hidden = false;
}
function drawReticle() {
  const i = S.sel;
  if (i < 0) { retEl.style.display = 'none'; return; }
  const [sx, sy, r] = labelInfo(i);
  const R = Math.max(16, r * 1.35 + 10);
  retEl.style.display = 'block';
  retEl.setAttribute('width', 2 * R + 40); retEl.setAttribute('height', 2 * R + 40);
  retEl.style.transform = `translate3d(${(sx - R - 20).toFixed(1)}px, ${(sy - R - 20).toFixed(1)}px, 0)`;
  const c = R + 20;
  const key = Math.round(R);
  if (retEl.dataset.k !== String(key)) {
    retEl.dataset.k = key;
    let ticks = '';
    for (let a = 0; a < 4; a++) {
      const ang = a * Math.PI / 2 + Math.PI / 4;
      const x0 = c + Math.cos(ang) * (R + 3), y0 = c + Math.sin(ang) * (R + 3), x1 = c + Math.cos(ang) * (R + 11), y1 = c + Math.sin(ang) * (R + 11);
      ticks += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`;
    }
    retEl.innerHTML = `<g fill="none" stroke="rgba(215,225,225,0.55)" stroke-width="1"><circle cx="${c}" cy="${c}" r="${R}" stroke-dasharray="2 5"/>${ticks}</g>`;
  }
}

// ------------------------------------------------------------------------------------------------
// selection
function select(i, { fly = true, near = false } = {}) {
  S.sel = i;
  openSpecimen(i);
  refreshFocus();
  if (i >= 0) {
    flashFrom(i, { hops: 2, strength: 1.1 });
    if (fly) {
      const zNow = cam.zoom, zMid = zoomForLevel('mid'), zNear = zoomForLevel('near');
      const z = near ? Math.max(zNow, zNear) : Math.max(zNow, zMid);
      // keep the opened specimen out from under its label
      const offX = spEl.hidden ? 0 : 150 / z;
      flyTo(X[i] + offX, Y[i], z);
    }
  }
  updateStation();
}
function updateStation() {
  $('#stationNo').textContent = S.sel >= 0 ? `${String(S.sel + 1).padStart(4, '0')} · ${G.clusters[comm[S.sel]].name}` : `${SEED} · ${N} organisms`;
}

// ------------------------------------------------------------------------------------------------
// input
let ptr = { x: -1, y: -1, down: false, moved: 0, sx: 0, sy: 0, inside: false };
function userActed() {
  S.lastInput = S.time;
  if (S.ambient) setAmbient(false);
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault(); userActed();
  const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016));
  zoomBy(f, e.clientX, e.clientY);
}, { passive: false });
canvas.addEventListener('pointerdown', (e) => {
  userActed();
  cam.flight = null; ptr.down = true; ptr.moved = 0; ptr.sx = e.clientX; ptr.sy = e.clientY;
  cam.dragging = true; cam.vx = cam.vy = 0; canvas.setPointerCapture(e.pointerId);
});
let lastMoveT = performance.now();
canvas.addEventListener('pointermove', (e) => {
  const nowT = performance.now();
  if (S.ambient && (Math.abs(e.movementX) + Math.abs(e.movementY) > 2)) userActed();
  ptr.x = e.clientX; ptr.y = e.clientY; ptr.inside = true;
  if (cam.dragging && ptr.down) {
    const dx = -e.movementX / cam.zoom, dy = e.movementY / cam.zoom;
    ptr.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
    cam.x += dx; cam.y += dy;
    const dt = Math.max(1 / 240, (nowT - lastMoveT) / 1000);
    cam.vx += (dx / dt - cam.vx) * 0.35; cam.vy += (dy / dt - cam.vy) * 0.35;
    if (ptr.moved > 4) document.body.classList.add('dragging');
  }
  lastMoveT = nowT;
});
canvas.addEventListener('pointerleave', () => { ptr.inside = false; });
canvas.addEventListener('pointerup', (e) => {
  cam.dragging = false; ptr.down = false; document.body.classList.remove('dragging');
  if (performance.now() - lastMoveT > 80) { cam.vx = cam.vy = 0; }
  if (ptr.moved < 5) {
    const i = pick(e.clientX, e.clientY);
    if (i >= 0) select(i, { fly: true, near: i === S.sel });
    else if (S.sel >= 0) { select(-1, { fly: false }); }
  }
});
canvas.addEventListener('dblclick', (e) => {
  const i = pick(e.clientX, e.clientY);
  if (i < 0) zoomBy(2.2, e.clientX, e.clientY);
});

function updateHover(dt) {
  if (cam.dragging || cam.flight || !ptr.inside || S.ambient) {
    if (S.hover >= 0 && !ptr.inside) { S.hover = -1; refreshFocus(); }
    return;
  }
  const i = pick(ptr.x, ptr.y);
  document.body.classList.toggle('overnode', i >= 0);
  if (i !== S.hoverCand) { S.hoverCand = i; S.hoverSince = S.time; }
  if (S.time - S.hoverSince > 0.07 && i !== S.hover) {
    S.hover = i;
    if (i >= 0 && i !== S.sel) flashFrom(i, { hops: 2, strength: 0.9 });
    refreshFocus();
    lastDeclutter = 0;
  }
}

// neighbours of the selection, in order of weight, for [ and ]
function neighbourList(i) { const a = []; for (let k = adjOff[i]; k < adjOff[i + 1]; k++) a.push(adjNb[k]); return [...new Set(a)].sort((p, q) => weight[q] - weight[p]); }
let nbCursor = -1, nbOf = -1;
const keysDown = new Set();
window.addEventListener('keydown', (e) => {
  if (!searchEl.hidden) return;
  const k = e.key;
  if (S.ambient) { userActed(); if (k === 'a' || k === 'A' || k === 'Escape') return; }
  else S.lastInput = S.time;
  if (k === '/') { e.preventDefault(); openSearch(); return; }
  if (S.leaf >= 0) { if (k === 'Escape' || k === 'Backspace' || k === 'Enter') { e.preventDefault(); closeLeaf(); } return; }
  if (k === 'Escape') {
    if (S.legend) { toggleLegend(false); return; }
    if (S.sel >= 0) { select(-1, { fly: false }); return; }
    const z = cam.zoom / 3; if (z > fitZoom() * 0.98) zoomBy(1 / 3); else goHome();
    return;
  }
  if (k === 'd' || k === 'D') { toggleDeco(); return; }
  if (k === 'l' || k === 'L') { toggleLegend(); return; }
  if (k === 'p' || k === 'P') { S.hud = !S.hud; $('#hud').hidden = !S.hud; return; }
  if (k === 'a' || k === 'A') { setAmbient(true); return; }
  if (k === '0' || k === 'Home') { goHome(); return; }
  if (k === '+' || k === '=') { zoomBy(1.6); return; }
  if (k === '-' || k === '_') { zoomBy(1 / 1.6); return; }
  if (k === 'Enter' && S.sel >= 0) { if (cam.zoom >= zoomForLevel('near') * 0.7 && !cam.flight) openLeaf(S.sel); else select(S.sel, { fly: true, near: true }); return; }
  if ((k === ']' || k === '[') && S.sel >= 0) {
    const cur = S.sel;
    if (nbOf !== cur) { nbOf = cur; nbCursor = -1; nbList = neighbourList(cur); }
    if (!nbList.length) return;
    nbCursor = (nbCursor + (k === ']' ? 1 : nbList.length - 1)) % nbList.length;
    const tgt = nbList[nbCursor];
    S.sel = tgt; openSpecimen(tgt); refreshFocus(); flashFrom(tgt, { hops: 2, strength: 1 });
    flyTo(X[tgt] + 150 / Math.max(cam.zoom, zoomForLevel('mid')), Y[tgt], Math.max(cam.zoom, zoomForLevel('mid')));
    nbOf = tgt; nbList = [cur, ...neighbourList(tgt).filter((v) => v !== cur)]; nbCursor = 0;
    updateStation();
    return;
  }
  const dir = { ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0], ArrowUp: [0, 1], w: [0, 1], ArrowDown: [0, -1], s: [0, -1] }[k];
  if (dir && !(k === 'a' || k === 'd')) { keysDown.add(k); e.preventDefault(); cam.flight = null; updateKeyPan(); }
});
let nbList = [];
window.addEventListener('keyup', (e) => { if (keysDown.delete(e.key)) updateKeyPan(); });
window.addEventListener('blur', () => { keysDown.clear(); updateKeyPan(); });
function updateKeyPan() {
  let kx = 0, ky = 0;
  for (const k of keysDown) {
    if (k === 'ArrowLeft') kx -= 1; if (k === 'ArrowRight') kx += 1;
    if (k === 'ArrowUp' || k === 'w') ky += 1; if (k === 'ArrowDown' || k === 's') ky -= 1;
  }
  cam.kx = kx; cam.ky = ky;
}
// WASD: A and D are reserved for ambient and decoration; W/S pan vertically, Q/E pan horizontally
window.addEventListener('keydown', (e) => {
  if (!searchEl.hidden) return;
  if (e.key === 'q' || e.key === 'e') { keysDown.add(e.key === 'q' ? 'ArrowLeft' : 'ArrowRight'); updateKeyPan(); }
});
window.addEventListener('keyup', (e) => { if (e.key === 'q' || e.key === 'e') { keysDown.delete(e.key === 'q' ? 'ArrowLeft' : 'ArrowRight'); updateKeyPan(); } });

// ------------------------------------------------------------------------------------------------
// decoration toggle
function toggleDeco(v = !S.deco) {
  if (S.deco && !v) S.flareT = S.time;
  S.deco = v;
  document.body.classList.toggle('nodeco', !S.deco);
  if (!S.deco) { for (let i = 0; i < N; i++) if (stateData[i * 4 + 3] > S.time) stateData[i * 4 + 3] = -10; stateDirty = true; }
}

// legend
function toggleLegend(v = !S.legend) {
  S.legend = v; $('#legend').hidden = !v; document.body.classList.toggle('legend-open', v);
  if (v && !$('#lgGrid').childElementCount) buildLegend($('#lgGrid'), PAL_CSS);
}
$('#ruleText').textContent = RULE_LONG;
$('#ruleLine').textContent = RULE;
if (N_ASK > N_REQ) $('#clampMsg').textContent = `asked for ${N_ASK.toLocaleString('en-GB')} · the generator grows at most ${N_REQ.toLocaleString('en-GB')}`;

// ------------------------------------------------------------------------------------------------
// search — a register line, not a search bar
const searchEl = $('#search'), qEl = $('#q'), qres = $('#qres');
const searchIndex = G.nodes.map((n, i) => [n.label.toLowerCase(), i]);
let results = [], rsel = 0;
function openSearch() { searchEl.hidden = false; qEl.value = ''; runSearch(); setTimeout(() => qEl.focus(), 0); }
function closeSearch() { searchEl.hidden = true; qEl.blur(); }
function runSearch() {
  const q = qEl.value.trim().toLowerCase();
  results = [];
  if (q) {
    for (let c = 0; c < C; c++) if (G.clusters[c].name.toLowerCase().includes(q)) results.push({ c, score: G.clusters[c].name.toLowerCase().startsWith(q) ? -2 : -1 });
    for (const [l, i] of searchIndex) {
      const at = l.indexOf(q); if (at < 0) continue;
      const score = (at === 0 ? 0 : (l[at - 1] === ' ' ? 1 : 2)) - weight[i] * 1.5 + (G.nodes[i].ref ? -0.3 : 0);
      results.push({ i, score });
    }
    results.sort((a, b) => a.score - b.score); results.length = Math.min(results.length, 9);
  } else {
    results = byWeight.slice(0, 7).map((i) => ({ i, score: 0 }));
  }
  rsel = 0; drawResults();
}
function drawResults() {
  qres.innerHTML = results.map((r, k) => {
    if (r.c !== undefined) return `<li data-k="${k}" class="${k === rsel ? 'sel' : ''}"><i class="sw" style="color:#cfd8dc"></i><span class="t">${esc(G.clusters[r.c].name)}</span><span class="k">colony · ${G.clusters[r.c].size}</span></li>`;
    const n = G.nodes[r.i];
    return `<li data-k="${k}" class="${k === rsel ? 'sel' : ''}"><i class="sw" style="color:${PAL_CSS[provIdx[r.i]]}"></i><span class="t">${esc(n.label)}</span><span class="k">${n.type} · ${n.year || ''}</span></li>`;
  }).join('');
}
function chooseResult(k) {
  const r = results[k]; if (!r) return;
  closeSearch(); userActed();
  if (r.c !== undefined) { select(-1, { fly: false }); flyTo(LAY.clusters.x[r.c], LAY.clusters.y[r.c], Math.min(ZMAX(), Math.min(W, H) / (LAY.clusters.r[r.c] * 3.2))); }
  else select(r.i, { fly: true, near: true });
}
qEl.addEventListener('input', runSearch);
qEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); rsel = Math.min(results.length - 1, rsel + 1); drawResults(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); rsel = Math.max(0, rsel - 1); drawResults(); }
  else if (e.key === 'Enter') { e.preventDefault(); chooseResult(rsel); }
  e.stopPropagation();
});
qres.addEventListener('pointerdown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); chooseResult(+li.dataset.k); } });

// ------------------------------------------------------------------------------------------------
// ambient — a submersible's drift between colonies, along real inter-colony relations
const interW = new Float32Array(C * C);
for (let e = 0; e < E; e++) { const a = comm[eSrc[e]], b = comm[eDst[e]]; if (a !== b) { interW[a * C + b] += eKind[e] === 8 ? 6 : 1; interW[b * C + a] += eKind[e] === 8 ? 6 : 1; } }
const amb = { leg: null, cluster: 0, dwell: 0, nextFlash: 0, nextCaption: 3, visits: new Float32Array(C), lastCaptionNode: -1, captionOff: 0 };
const arnd = mulberry32(SEED * 31 + 17);
function setAmbient(v) {
  S.ambient = v;
  document.body.classList.toggle('ambient', v);
  if (v) {
    select(-1, { fly: false }); S.hover = -1; refreshFocus();
    amb.leg = null; amb.dwell = 0;
    // start from the colony nearest the view
    let best = 0, bd = Infinity;
    for (let c = 0; c < C; c++) { const d = Math.hypot(LAY.clusters.x[c] - cam.x, LAY.clusters.y[c] - cam.y) * (G.clusters[c].size > 400 ? 4 : 1); if (d < bd) { bd = d; best = c; } }
    amb.first = true;
    amb.cluster = best; amb.nextCaption = S.time + 4;
  } else { hideCaption(); }
}
function nextCluster(cur) {
  amb.visits[cur] += 1;
  let tot = 0; const w = new Float32Array(C);
  for (let c = 0; c < C; c++) if (c !== cur) { w[c] = (interW[cur * C + c] + 0.3) / (1 + amb.visits[c] * 1.5); tot += w[c]; }
  let r = arnd() * tot;
  for (let c = 0; c < C; c++) { r -= w[c]; if (r <= 0) return c; }
  return (cur + 1) % C;
}
function updateAmbient(dt) {
  if (!S.ambient) return;
  if (!amb.leg) {
    const nc = amb.leg === null && amb.dwell === 0 && amb.started ? nextCluster(amb.cluster) : amb.cluster;
    amb.started = true;
    amb.cluster = nc;
    const cr = LAY.clusters.r[nc];
    // alternate scales: sometimes the whole colony, sometimes into its organisms, sometimes far out
    const roll = amb.first ? 0.4 : arnd(); amb.first = false;
    const wView = roll < 0.18 ? LAY.bounds.w * 0.75 : roll < 0.6 ? cr * 3.4 : cr * 1.5;
    const a = { x: cam.x, y: cam.y, w: W / cam.zoom }, b = { x: LAY.clusters.x[nc] + (arnd() - 0.5) * cr * 0.6, y: LAY.clusters.y[nc] + (arnd() - 0.5) * cr * 0.4, w: Math.max(wView, W / ZMAX()) };
    const path = flyPath(a, b, 1.05);
    amb.leg = { path, t: 0, T: Math.max(7, path.length * 4.5), from: amb.cluster };
    amb.dwell = 0;
  }
  const L = amb.leg;
  if (L.t < 1) L.t = Math.min(1, L.t + dt / L.T);
  const t = L.t, e = t * t * t * (t * (6 * t - 15) + 10);
  const p = L.path.at(e);
  const tm = S.time;
  cam.x = p.x + Math.sin(tm * 0.071) * 0.025 * p.w;
  cam.y = p.y + Math.sin(tm * 0.113 + 1.3) * 0.018 * p.w;
  setZoom(W / (p.w * (1 + 0.04 * Math.sin(tm * 0.05))));
  if (L.t >= 1) { amb.dwell += dt; if (amb.dwell > 8) { amb.leg = null; amb.dwell = 0; } }
  // a passing current touches an organism in view; its light answers along its real chains

  if (tm > amb.nextCaption) showCaption();
  if (amb.captionOff && tm > amb.captionOff) hideCaption();
}
// outside ambient too: now and then a passing current touches an organism in view (decoration: the trigger;
// data: the path the light then takes, which is only ever along real chains)
let nextCurrent = 3.0;
function twinkle(i) { const o = i * 4; if (stateData[o + 1] > 0 && S.time - stateData[o] < 3) return; stateData[o] = S.time; stateData[o + 1] = -0.9; stateDirty = true; }
function updateCurrents() {
  if (!S.deco || S.time < nextCurrent) return;
  nextCurrent = S.time + 0.5 + arnd() * 1.4;
  const cand = visibleNodes(120);
  if (cand.length) twinkle(cand[Math.floor(arnd() * cand.length)]);
}
function visibleNodes(max) {
  const out = [];
  const m = 80;
  for (let k = 0; k < byWeight.length && out.length < max * 3; k++) {
    const i = byWeight[(k * 7919 + Math.floor(S.time * 13)) % N];
    const [sx, sy] = toScreen(X[i], Y[i]);
    if (sx > m && sy > m && sx < W - m && sy < H - m) out.push(i);
  }
  return out.slice(0, max);
}
const capEl = $('#caption');
const quotable = [];
for (let i = 0; i < N; i++) {
  const n = G.nodes[i];
  if (!n.ref) continue;
  const ty = A.typeOf(n.ref);
  if (['passage', 'block', 'memory', 'annotation', 'discovery', 'motif'].includes(ty)) quotable.push(i);
}
let capAlt = 0;
function showCaption() {
  amb.nextCaption = S.time + 13 + arnd() * 5;
  amb.captionOff = S.time + 9;
  capAlt++;
  const c = amb.cluster;
  if (capAlt % 3 === 1) {
    capEl.className = 'cluster';
    capEl.querySelector('.c-a').textContent = G.clusters[c].name;
    capEl.querySelector('.c-b').textContent = `a colony of ${G.clusters[c].size} · ${G.clusters[c].keywords ? G.clusters[c].keywords.slice(0, 3).join(' · ') : ''}`;
  } else {
    // a real quote from a real organism in this colony (or the nearest one that has words)
    const inC = quotable.filter((i) => comm[i] === c && i !== amb.lastCaptionNode);
    const pool2 = inC.length ? inC : quotable;
    const i = pool2[Math.floor(arnd() * pool2.length)];
    amb.lastCaptionNode = i;
    const ref = G.nodes[i].ref;
    let txt = '';
    try {
      const ty = A.typeOf(ref), it = A.get(ref);
      txt = ty === 'annotation' ? (it.note || it.quote) : ty === 'discovery' ? it.thesis : ty === 'motif' ? it.gloss : A.textOf(ref);
    } catch (e) { txt = ''; }
    txt = String(txt || '').replace(/\s+/g, ' ').trim();
    if (txt.length > 230) { const cut = txt.slice(0, 230); txt = cut.slice(0, cut.lastIndexOf(' ')) + ' …'; }
    capEl.className = '';
    capEl.querySelector('.c-a').innerHTML = md(txt.startsWith('“') ? txt : '“' + txt + '”');
    const prov = A.provenanceOf(ref), date = A.dateOf(ref);
    capEl.querySelector('.c-b').textContent = `${A.label(ref)} — ${PROV_WORDS[prov] || prov}${date ? ', ' + A.formatDate(date) : ''}`;
    flashFrom(i, { hops: 2, strength: 0.9, cap: 60 });
  }
  document.body.classList.toggle('capCluster', capEl.className === 'cluster');
  requestAnimationFrame(() => capEl.classList.add('on'));
}
function hideCaption() { capEl.classList.remove('on'); document.body.classList.remove('capCluster'); amb.captionOff = 0; }

// ------------------------------------------------------------------------------------------------
// HUD — honest frame times
const hud = { dts: [], js: [], gpu: [], queries: [], last: 0 };
function hudText() {
  const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const lines = [
    `frame   ${avg(hud.dts).toFixed(2)} ms avg · p95 ${pct(hud.dts, 0.95).toFixed(2)} · ${(1000 / Math.max(1e-3, avg(hud.dts))).toFixed(0)} Hz rAF`,
    `js      ${avg(hud.js).toFixed(2)} ms avg · p95 ${pct(hud.js, 0.95).toFixed(2)}`,
    `gpu     ${timerExt ? (hud.gpu.length ? avg(hud.gpu).toFixed(2) + ' ms avg · p95 ' + pct(hud.gpu, 0.95).toFixed(2) : 'measuring…') : 'timer query unavailable'}`,
    `canvas  ${BW}×${BH} @${DPR} · ${N} nodes · ${E} edges · layout ${layoutMs.toFixed(0)} ms`,
  ];
  return lines.join('\n');
}
window.__abyss = { hud, get generated() { const n = G.nodes.find((n) => !n.ref); return n && n.id; }, get stats() { const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; return { frame: avg(hud.dts), js: avg(hud.js), gpu: avg(hud.gpu), N, E, BW, BH, layoutMs }; } };

// ------------------------------------------------------------------------------------------------
// render
function setCommon(pr, uniforms) {
  for (const k in uniforms) {
    const loc = pr.u[k]; if (loc === undefined || loc === null) continue;
    const v = uniforms[k];
    if (typeof v === 'number') gl.uniform1f(loc, v);
    else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
  }
}
const palFlat = new Float32Array(PAL.flat());
function bindNodeTex(pr) {
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, posTex); gl.uniform1i(pr.u.uPos, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, stateTex); gl.uniform1i(pr.u.uState, 1);
  gl.uniform1i(pr.u.uTexW, TEXW);
  if (pr.u.uPal) gl.uniform3fv(pr.u.uPal, palFlat);
}
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function render(dt) {
  const sp = SPACING * cam.zoom;                      // css px between neighbours
  const l2 = Math.log2(Math.max(1e-3, sp));
  const farW = 1 - ss(Math.log2(12), Math.log2(30), l2);
  const nearW = ss(Math.log2(55), Math.log2(120), l2);
  const midW = Math.max(0, 1 - farW - nearW);
  S.levels = { farW, midW, nearW, sp };
  const z = cam.zoom * DPR;
  S.sway += ((S.deco ? 1 : 0) - S.sway) * (1 - Math.exp(-dt / 0.5));
  S.decoW += ((S.deco ? 1 : 0) - S.decoW) * (1 - Math.exp(-dt / (S.deco ? 0.35 : 0.5)));
  const flare = S.flareT !== undefined ? Math.max(0, 1 - (S.time - S.flareT) / 0.9) : 0;
  const U = {
    uCenter: [cam.x, cam.y], uViewport: [BW, BH], uZoom: z, uTime: S.time, uDT: S.decoT, uSwayAmp: swayAmp(),
    uSpacing: SPACING, uDpr: DPR, uFocusActive: S.focusActive, uDeco: S.decoW,
    uGain: Math.max(0.7, Math.min(1, sp / 18)),
    uIntra: 0.16 * nearW, uInter: 0.12 * nearW, uLongFade: 1 - farW,
    uTree: 0.55 * farW + 0.4 * midW + 0.2 * nearW, uBundle: 0.035 * farW + 0.006 * midW, uColumn: [LAY.bounds.h * 0.5, -LAY.bounds.h * 0.5],
    uBridge: 0.3 * midW + 0.4 * nearW, uGrowOn: growOn && S.deco ? 1 : 0,
    uScatterR: 1.35 - 0.6 * nearW, uScatterMax: 150, uScatterGain: 0.12 + 0.04 * midW + 0.06 * nearW, uDof: 1.3 * S.decoW * (1 - nearW),
  };
  if (stateDirty) { gl.bindTexture(gl.TEXTURE_2D, stateTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, TEXW, gl.RGBA, gl.FLOAT, stateData); stateDirty = false; }
  if (flashDirty) { gl.bindBuffer(gl.ARRAY_BUFFER, eFlashBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, eFlash); flashDirty = false; }

  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.blendEquation(gl.FUNC_ADD);

  // 1. scatter — the organisms' own light in the water (quarter res)
  gl.bindFramebuffer(gl.FRAMEBUFFER, scatterT.fbo); gl.viewport(0, 0, scatterT.w, scatterT.h);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(P.scatter.p); bindNodeTex(P.scatter); setCommon(P.scatter, U);
  gl.bindVertexArray(nodeVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);

  // 2. scene — chains, organisms, snow
  gl.bindFramebuffer(gl.FRAMEBUFFER, sceneT.fbo); gl.viewport(0, 0, BW, BH);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(P.edge.p); bindNodeTex(P.edge); setCommon(P.edge, U);
  gl.bindVertexArray(edgeVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, EB);
  gl.useProgram(P.node.p); bindNodeTex(P.node); setCommon(P.node, U);
  gl.bindVertexArray(nodeVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
  if (S.decoW > 0.01 || flare > 0) {
    gl.useProgram(P.snow.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scatterT.tex); gl.uniform1i(P.snow.u.uScatter, 0);
    const zr = cam.zoom / fitZoom();
    setCommon(P.snow, { uViewport: [BW, BH], uCamPx: [cam.x * fitZoom(), cam.y * fitZoom()], uZoomRel: zr, uDT: S.decoT, uDpr: DPR, uSnow: S.decoW * (1 + 5 * flare) });
    gl.bindVertexArray(snowVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NSNOW);
  }

  // 3. bloom
  gl.disable(gl.BLEND);
  gl.useProgram(P.down.p); gl.bindVertexArray(emptyVAO);
  let src = sceneT;
  for (let i = 0; i < mips.length; i++) {
    const m = mips[i];
    gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo); gl.viewport(0, 0, m.w, m.h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.uniform1i(P.down.u.uSrc, 0);
    gl.uniform2f(P.down.u.uTexel, 1 / src.w, 1 / src.h);
    gl.uniform1f(P.down.u.uThreshold, i === 0 ? 0.35 : 0); gl.uniform1f(P.down.u.uKnee, 0.2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    src = m;
  }
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.useProgram(P.up.p);
  for (let i = mips.length - 1; i > 0; i--) {
    const s2 = mips[i], d2 = mips[i - 1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, d2.fbo); gl.viewport(0, 0, d2.w, d2.h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s2.tex); gl.uniform1i(P.up.u.uSrc, 0);
    gl.uniform2f(P.up.u.uTexel, 1 / s2.w, 1 / s2.h); gl.uniform1f(P.up.u.uRadius, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.disable(gl.BLEND);

  // 4. composite
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, BW, BH);
  gl.useProgram(P.comp.p);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneT.tex); gl.uniform1i(P.comp.u.uScene, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mips[0].tex); gl.uniform1i(P.comp.u.uBloom, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, scatterT.tex); gl.uniform1i(P.comp.u.uScatter, 2);
  gl.uniform1f(P.comp.u.uBloomAmt, 0.45 * (0.25 + 0.75 * S.decoW));
  gl.uniform1f(P.comp.u.uScatterAmt, (0.45 - 0.1 * nearW) * S.decoW);
  gl.uniform1f(P.comp.u.uExposure, 1.0);
  gl.uniform1f(P.comp.u.uDisp, 0.006 * S.decoW);
  gl.uniform1f(P.comp.u.uScope, nearW * 0.55 * S.decoW);
  gl.uniform1f(P.comp.u.uAspect, BW / BH);
  { const top = LAY.bounds.h * 0.62, bot = -LAY.bounds.h * 0.1; const v = (wy) => 0.5 + (wy - cam.y) * cam.zoom / H; gl.uniform2f(P.comp.u.uWaterY, v(top), v(bot)); gl.uniform1f(P.comp.u.uWaterAmt, S.decoW); }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
}

// ------------------------------------------------------------------------------------------------
// gauge
const gMag = $('#gMag'), gField = $('#gField'), scaleI = $('#scalebar i'), scaleTxt = $('#scaleTxt');
$('#gN').textContent = N.toLocaleString('en-GB'); $('#gE').textContent = E.toLocaleString('en-GB');
function updateGauge() {
  const L = S.levels; if (!L) return;
  const mag = cam.zoom / fitZoom();
  gMag.textContent = '×' + (mag < 10 ? mag.toFixed(1) : Math.round(mag));
  gField.textContent = L.nearW > 0.5 ? 'specimen' : L.farW > 0.5 ? 'bloom' : 'organisms';
  // scale bar: one "spacing" = the mean distance between neighbouring organisms
  const units = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const pxPerSp = SPACING * cam.zoom;
  let u = 1; for (const k of units) { if (k * pxPerSp <= 130) u = k; }
  scaleI.style.width = (u * pxPerSp).toFixed(0) + 'px';
  scaleTxt.textContent = `${u} reach${u > 1 ? 'es' : ''}`;
}

// ------------------------------------------------------------------------------------------------
// the depth ruler: older is deeper. Ticks are drawn through the colonies' own (mean year, depth) pairs.
const DSC = LAY.depthScale;
function yearToY(yy) {
  if (yy <= DSC[0][0]) return DSC[0][1];
  for (let k = 1; k < DSC.length; k++) if (yy <= DSC[k][0]) { const [a, ya] = DSC[k - 1], [b, yb] = DSC[k]; return ya + (yb - ya) * ((yy - a) / Math.max(1e-6, b - a)); }
  return DSC[DSC.length - 1][1];
}
const rulerEl = $('#ruler'), rulerTicks = [];
{ const y0 = Math.ceil(DSC[0][0] * 2) / 2, y1 = Math.floor(DSC[DSC.length - 1][0] * 2) / 2;
  for (let yy = y0; yy <= y1 + 1e-6; yy += 0.5) { const el = document.createElement('div'); el.className = 'tick' + (yy % 1 ? ' half' : ''); el.innerHTML = yy % 1 ? '' : `<span>${yy}</span>`; rulerEl.appendChild(el); rulerTicks.push([yy, el]); } }
function updateRuler() {
  const L = S.levels; if (!L) return;
  const vis = (L.farW + 0.6 * L.midW) * (S.ambient ? 0 : 1);
  rulerEl.style.opacity = vis.toFixed(3);
  if (vis < 0.01) return;
  for (const [yy, el] of rulerTicks) { const sy = toScreen(0, yearToY(yy))[1]; el.style.transform = `translate3d(0, ${sy.toFixed(1)}px, 0)`; el.style.display = sy < 150 || sy > H - 70 ? 'none' : ''; }
}

// ------------------------------------------------------------------------------------------------
// the page: Enter on a held organism lets you fall out of the water into its record
const leafEl = $('#leaf');
function fullText(i) {
  const ref = G.nodes[i].ref; if (!ref) return '';
  const it = A.get(ref), ty = A.typeOf(ref);
  try {
    if (ty === 'text' && it.blocks) return it.blocks.map((b) => b.text || (b.lines || []).map((l) => l.text).join('\n')).filter(Boolean).join('\n\n');
  } catch (e) { /* fall through */ }
  const t = nodeText(i, Infinity).text; return t;
}
function openLeaf(i) {
  const node = G.nodes[i], ref = node.ref;
  const prov = ref ? A.provenanceOf(ref) : node.provenance, date = ref && A.dateOf(ref);
  leafEl.querySelector('.lf-kicker').textContent = `${node.type} · ${TYPE_ORG[node.type] || ''} · colony of ${G.clusters[comm[i]].name}`;
  leafEl.querySelector('.lf-title').textContent = ref ? (A.label(ref) || node.label) : node.label;
  leafEl.querySelector('.lf-meta').textContent = `${ref ? '' : 'generated · '}${PROV_WORDS[prov] || prov}${date ? ' · ' + A.formatDate(date) : node.year ? ' · entered ' + node.year : ''}${ref ? ' · ' + ref : ''}`;
  const txt = fullText(i);
  leafEl.querySelector('.lf-body').innerHTML = ref
    ? (txt ? txt.split(/\n\n+/).map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('') : '<p class="lf-none">This record has no words of its own in the archive; what it is, is its place among its chains.</p>')
    : `<p class="lf-none">This organism is generated filler. The generator grew it in the idiom of the colony “${esc(G.clusters[comm[i]].name)}” so that the water could be shown at scale; there is no text behind it, and its ${adjOff[i + 1] - adjOff[i]} chains are generated too. What it is tied to is listed below.</p>`;
  leafEl.querySelector('.lf-h').textContent = ref ? 'its real chains' : 'its generated chains';
  const ch = chosenNeighbours(i);
  const list = ch.chosen.concat(ch.rest).slice(0, 60);
  leafEl.querySelector('.lf-rel').innerHTML = list.map((it) => relLine(i, it)).join('') + (ch.chosen.length + ch.rest.length > 60 ? `<li class="more">and ${ch.chosen.length + ch.rest.length - 60} more chains</li>` : '');
  // the in-between: the specimen card grows into the page
  const from = spEl.hidden ? null : spEl.getBoundingClientRect();
  leafEl.hidden = false; S.leaf = i;
  const inner = leafEl.querySelector('.lf-in');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (from && !reduce) {
    const to = inner.getBoundingClientRect();
    inner.style.transition = 'none';
    inner.style.transformOrigin = '0 0';
    inner.style.transform = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    inner.style.opacity = '0.35';
    leafEl.classList.remove('open'); void inner.offsetWidth;
    inner.style.transition = 'transform 640ms cubic-bezier(.2,.7,.1,1), opacity 420ms ease';
    inner.style.transform = 'none'; inner.style.opacity = '1';
  }
  requestAnimationFrame(() => leafEl.classList.add('open'));
  spEl.classList.add('away');
}
function closeLeaf() {
  if (S.leaf === undefined || S.leaf < 0) return;
  S.leaf = -1; leafEl.classList.remove('open'); spEl.classList.remove('away');
  setTimeout(() => { if (S.leaf < 0) leafEl.hidden = true; }, 380);
}
leafEl.addEventListener('click', (e) => { if (e.target === leafEl) closeLeaf(); });

// ------------------------------------------------------------------------------------------------
// startup view
function applyInitialView() {
  if (Q.get('from') && !Q.get('select')) { Q.set('select', Q.get('from')); if (!Q.get('zoom')) Q.set('zoom', 'near'); }
  const zp = Q.get('zoom') || 'far';
  const fq = Q.get('focus');
  let fx = 0, fy = 0, found = -1;
  if (fq) {
    const ref = fq.trim();
    const byRef = G.nodes.findIndex((n) => n.ref === ref || n.id === ref);
    if (byRef >= 0) { found = byRef; fx = X[byRef]; fy = Y[byRef]; }
    else {
      const c = G.clusters.findIndex((cl) => cl.name.toLowerCase() === ref.toLowerCase() || cl.motif === ref);
      if (c >= 0) { fx = LAY.clusters.x[c]; fy = LAY.clusters.y[c]; }
    }
  } else if (Q.get('select') && G.nodes.findIndex((n) => n.ref === Q.get('select') || n.id === Q.get('select')) >= 0) {
    // a selection with no explicit focus: frame the specimen, a little left of centre so its label has room
    const si = G.nodes.findIndex((n) => n.ref === Q.get('select') || n.id === Q.get('select'));
    const zt = zoomForLevel(zp);
    fx = X[si] + innerWidth * 0.12 / zt; fy = Y[si];
  } else if (zp === 'mid' || zp === 'near') {
    // the archive's heart: the densest real hub
    const i = byWeight[0]; fx = X[i]; fy = Y[i];
  }
  cam.x = fx; cam.y = fy; setZoom(Q.get('mag') ? fitZoom() * +Q.get('mag') : zoomForLevel(zp));
  if (Q.get('select') || (found >= 0 && Q.get('open') === '1')) {
    const sref = Q.get('select') || fq;
    const si = G.nodes.findIndex((n) => n.ref === sref || n.id === sref);
    if (si >= 0) setTimeout(() => { S.sel = si; openSpecimen(si); refreshFocus(); flashFrom(si, { hops: 2, strength: 1.1 }); updateStation();
      if (Q.get('from')) setTimeout(() => { if (S.sel === si && !S.ambient) flyTo(X[si] + W * 0.12 / zoomForLevel('mid'), Y[si], zoomForLevel('mid'), { speed: 0.6 }); }, 1800);
    }, growOn && !Q.get('from') ? 2600 : 50);
  }
}
applyInitialView();
updateStation();
if (S.ambient) setAmbient(true);
if (Q.get('hud') === '1' || Q.get('hud') === 'on') { S.hud = true; $('#hud').hidden = false; }
if (Q.get('hud') === '0') document.body.classList.add('chromeless');
if (Q.get('legend') === '1') toggleLegend(true);

// loading moment: the archive rises into the light year by year
const loadEl = $('#loading'), lYear = $('#lYear');
if (!growOn) loadEl.classList.add('gone');

// ------------------------------------------------------------------------------------------------
// loop
let last = performance.now(), qPending = [];
function frame(now) {
  const dtRaw = (now - last) / 1000; last = now;
  const dt = Math.min(0.05, Math.max(0, dtRaw));
  const j0 = performance.now();
  S.time += dt;
  if (S.deco) S.decoT += dt;
  resize();
  updateAmbient(dt);
  updateCurrents();
  updateCamera(dt);
  updateHover(dt);
  updateFocus(dt);
  // GPU timer
  let q = null;
  if (timerExt && S.hud) { q = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q); }
  render(dt);
  if (q) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); qPending.push(q); }
  for (let k = qPending.length - 1; k >= 0; k--) {
    const qq = qPending[k];
    if (gl.getQueryParameter(qq, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(timerExt.GPU_DISJOINT_EXT)) { hud.gpu.push(gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6); if (hud.gpu.length > 240) hud.gpu.shift(); }
      gl.deleteQuery(qq); qPending.splice(k, 1);
    }
  }
  // labels
  const L = S.levels;
  const moving = cam.flight || cam.dragging || Math.abs(cam.vx) + Math.abs(cam.vy) > 1e-3 || Math.abs(cam.targetLogZ - cam.logZ) > 1e-3;
  if (S.time - lastDeclutter > (moving ? 0.25 : 0.12)) { declutter(); lastDeclutter = S.time; }
  positionLabels(!moving);
  positionClusters();
  labelHost.style.opacity = S.ambient ? Math.min(1, L.midW + L.nearW) * 0.85 : 1;
  drawReticle();
  updateGauge();
  updateRuler();
  if (growOn && !loadEl.classList.contains('gone')) {
    lYear.textContent = String(Math.min(2026, Math.max(2011, Math.floor(2011 + (S.time - 0.35) / 2.3 * 15))));
    if (S.time > 2.9) loadEl.classList.add('gone');
  }
  hud.js.push(performance.now() - j0); if (hud.js.length > 240) hud.js.shift();
  hud.dts.push(dtRaw * 1000); if (hud.dts.length > 240) hud.dts.shift();
  if (S.hud && now - hud.last > 250) { $('#hud').textContent = hudText(); hud.last = now; }
  requestAnimationFrame(frame);
}
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); location.reload(); });
requestAnimationFrame((t) => { last = t; requestAnimationFrame(frame); });
