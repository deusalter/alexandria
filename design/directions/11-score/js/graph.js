// G · The whole score. Time runs down (the year each thing entered her archive); across, twenty-five parts,
// one per motif. From far each part is a coloured stream whose width is how much entered it that season;
// between far and near, the ties between two parts are one bundle whose weight counts only real ties;
// near, the notes name themselves and a tie is drawn only when both its notes are on the stand.
// A filled note is a real record; a hollow ring is generated, to fill the score out, and has nothing behind it.
import { A, esc, fmt, TODAY, yearFrac, attacca, reducedMotion } from './app.js';

const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
const PROV_NAME = { book: 'the book', human: 'Ines', claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
const PROV_VAR = { book: '--ink', human: '--ines', claude: '--claude', codex: '--codex', antigravity: '--ag' };
const PROV_TXT = { book: '--ink', human: '--ines-t', claude: '--claude-t', codex: '--codex-t', antigravity: '--ag-t' };
const LANE = { human: .2, book: .5, claude: .72, codex: .8, antigravity: .88 };
const STACK = ['human', 'book', 'claude', 'codex', 'antigravity'];
const AGENT_P = new Set(['claude', 'codex', 'antigravity']);        // left to right inside a stream
const Y0 = 2011, Y1 = yearFrac(TODAY) + 0.04;
const SEC_PER_YEAR = 9;                 // ambient: a year passes in nine seconds; the whole score in about two and a half minutes
const BINS = 4;                         // stream resolution: a season
const ZOOM = { far: 1, mid: 2.3, near: 5.5 };
const HEAD = 198, LM = 124, FOOT = 112;  // the header of part names, the margin of years, the legend
let section, cv, ov, ctx, un, uctx, gl, legend, info, tip, cap, G, W = 0, H = 0, dpr = 1;
let progN, bufN, vaoN;
const cam = { x: 0, y: 0, k: 1, tx: 0, ty: 0, tk: 1, vx: 0, vy: 0 };
let PX = 60, PY = 54;
let play = 9999, ambient = false, decay = 2.0, last = 0, raf = 0, hover = -1, sel = -1, ring = null, lightsDay = false;
let cueOn = [];
let drag = null, pal = null, selEdges = [], capT = 0, lastCap = -1, nWanted = 5000;

export function mount(sec) {
  section = sec;
  sec.innerHTML = `<div class="gph"><canvas class="un"></canvas><canvas class="gl"></canvas><canvas class="ov"></canvas>
    <aside class="glegend"></aside><article class="ginfo" hidden></article><div class="gtip" hidden></div><p class="gcap" aria-live="polite"></p>
    <div class="gctl"><button data-c="amb">ambient <i>play the years</i></button><button data-c="niente">afterglow <b class="dv"></b></button><button data-c="fit">whole score</button></div></div>`;
  cv = sec.querySelector('canvas.gl'); ov = sec.querySelector('canvas.ov'); ctx = ov.getContext('2d'); un = sec.querySelector('canvas.un'); uctx = un.getContext('2d');
  legend = sec.querySelector('.glegend'); info = sec.querySelector('.ginfo'); tip = sec.querySelector('.gtip'); cap = sec.querySelector('.gcap');
  gl = cv.getContext('webgl2', { antialias: true, premultipliedAlpha: false, alpha: true });
  if (!gl) { sec.querySelector('.gph').insertAdjacentHTML('beforeend', '<p class="label" style="padding:180px">WebGL2 is not available here.</p>'); return; }
  nWanted = +(new URLSearchParams(location.hash.split('?')[1] || '').get('n')) || 5000;
  build(nWanted); initGL();
  new ResizeObserver(() => resize()).observe(sec);
  window.addEventListener('lights', () => setPalette());
  setPalette();
  ov.addEventListener('pointerdown', (e) => { ov.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 }; cam.vx = cam.vy = 0; });
  ov.addEventListener('pointermove', (e) => {
    const r = ov.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy);
      const sx_ = PX * cam.k, sy_ = PY * cam.k;
      cam.tx -= dx / sx_; cam.ty -= dy / sy_; cam.x = cam.tx; cam.y = cam.ty;
      const dt = Math.max(8, performance.now() - drag.t); cam.vx = -dx / sx_ / dt * 16; cam.vy = -dy / sy_ / dt * 16;
      drag.x = e.clientX; drag.y = e.clientY; drag.t = performance.now();
      if (ambient && drag.moved > 6) setAmbient(false);
    } else { hover = pick(mx, my); showTip(hover, mx, my); }
  });
  ov.addEventListener('pointerup', (e) => {
    const r = ov.getBoundingClientRect();
    if (drag && drag.moved < 5) { const i = pick(e.clientX - r.left, e.clientY - r.top); select(i); }
    else if (drag && performance.now() - drag.t > 60) { cam.vx = cam.vy = 0; }
    drag = null;
  });
  ov.addEventListener('dblclick', (e) => { const r = ov.getBoundingClientRect(); const i = pick(e.clientX - r.left, e.clientY - r.top); if (i >= 0) { select(i); enter(); } });
  ov.addEventListener('pointerleave', () => { hover = -1; tip.hidden = true; });
  ov.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = ov.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016));
  }, { passive: false });
  sec.querySelector('.gctl').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    if (b.dataset.c === 'amb') setAmbient(!ambient);
    if (b.dataset.c === 'niente') setDecay(decay ? 0 : 2);
    if (b.dataset.c === 'fit') fit(true);
  });
  info.addEventListener('click', (e) => {
    const li = e.target.closest('[data-j]'); if (li) { const j = +li.dataset.j; select(j); flyTo(j, Math.max(cam.tk, ZOOM.mid)); return; }
    if (e.target.closest('.gopen')) { e.preventDefault(); enter(); }
  });
}

function zoomAt(mx, my, f) {
  const k1 = Math.max(0.8, Math.min(40, cam.tk * f));
  const wx = cam.tx + (mx - W / 2 - cam.offX) / (PX * cam.tk), wy = cam.ty + (my - H / 2 - cam.offY) / (PY * cam.tk);
  cam.tk = k1;
  cam.tx = wx - (mx - W / 2 - cam.offX) / (PX * k1); cam.ty = wy - (my - H / 2 - cam.offY) / (PY * k1);
}

// ---------- data ----------
// an independent, well-mixed number in [0,1) for (index, salt): spacing only, never meaning
function mix(i, salt) { let h = (i * 0x9E3779B1 + salt * 0x85EBCA77) >>> 0; h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0; h ^= h >>> 16; return (h >>> 0) / 4294967296; }
function structural(g, e) {
  if (e.kind === 'contains' || e.kind === 'wrote') return true;
  return (g.nodes[e.source].type === 'motif' || g.nodes[e.target].type === 'motif') && e.confidence >= 1;
}
function build(N) {
  const g = A.makeGraph({ nodes: N });
  const n = g.nodes.length;
  const cs = g.clusters; const tot = cs.reduce((s, c) => s + Math.sqrt(c.size), 0);
  // the order of the parts is the order of their kinship: parts that share the most real ties stand side by side
  const isReal = (i) => !!g.nodes[i].ref;
  const share = cs.map(() => new Float32Array(cs.length));
  for (const e of g.edges) { if (structural(g, e) || !isReal(e.source) || !isReal(e.target)) continue; const a = g.nodes[e.source].cluster, b = g.nodes[e.target].cluster; if (a !== b) { share[a][b]++; share[b][a]++; } }
  const order = [cs.reduce((bi, c, i) => (c.size > cs[bi].size ? i : bi), 0)]; const used = new Set(order);
  while (order.length < cs.length) {
    let best = -1, bv = -1, atEnd = true;
    for (let c = 0; c < cs.length; c++) { if (used.has(c)) continue;
      const vr = share[order[order.length - 1]][c] + cs[c].size * 1e-4, vl = share[order[0]][c] + cs[c].size * 1e-4;
      if (vr > bv) { bv = vr; best = c; atEnd = true; } if (vl > bv) { bv = vl; best = c; atEnd = false; } }
    used.add(best); atEnd ? order.push(best) : order.unshift(best);
  }
  const parts = cs.map((c) => ({ name: c.name, size: c.size, w: Math.sqrt(c.size) / tot * cs.length }));
  let x = 0; for (const c of order) { const p = parts[c]; p.x0 = x; p.x = x + p.w / 2; x += p.w; }
  const SINCE = yearFrac(A.meta.alexandriaSince);
  const pos = new Float32Array(n * 2), t = new Float32Array(n), size = new Float32Array(n), prov = new Float32Array(n), real = new Uint8Array(n), exact = new Uint8Array(n);
  const nb = Math.ceil((Y1 - Y0) * BINS) + 1;
  const stream = parts.map(() => STACK.map(() => new Float32Array(nb)));
  for (const nd of g.nodes) {
    const i = nd.index, p = parts[nd.cluster];
    let yf = Math.max(Y0, nd.year) + mix(i, 1) * 0.999;
    if (nd.ref) { real[i] = 1; const d = A.dateOf(nd.ref); if (d && +d.slice(0, 4) === nd.year) { yf = yearFrac(d); exact[i] = 1; } }
    if (yf > Y1 - 0.04) yf = Y1 - 0.04 - mix(i, 3) * 0.02;
    // a part may not sound before its entry: an agent's undated thing is spaced inside its year from the day the agents came
    if (AGENT_P.has(nd.provenance) && yf < SINCE) yf = SINCE + 0.01 + (yf - Math.floor(yf)) * Math.max(0.02, Math.floor(yf) + 1 - SINCE - 0.02);
    const lane = LANE[nd.provenance] ?? .5;
    pos[i * 2] = p.x0 + p.w * (lane + (mix(i, 2) - .5) * (nd.provenance === 'book' ? .3 : .14));
    pos[i * 2 + 1] = yf - Y0;
    t[i] = yf; size[i] = nd.weight; prov[i] = PROV.indexOf(nd.provenance);
    stream[nd.cluster][STACK.indexOf(nd.provenance)][Math.floor((yf - Y0) * BINS)] += 1;
  }
  // smooth each layer (a gaussian over about a year), so a stream swells and thins rather than steps
  let smax = 0;
  const K = [1, 4, 8, 11, 12, 11, 8, 4, 1]; const ks = K.reduce((a, b) => a + b, 0);
  const sinceBin = Math.floor((SINCE - Y0) * BINS);
  for (const layers of stream) {
    for (let l = 0; l < layers.length; l++) {
      const src = layers[l], out = new Float32Array(nb);
      // smoothing may not leak backwards: nothing before the layer's first record (nor, for an agent, before the agents' entry)
      let first = src.findIndex((v) => v > 0); if (first < 0) first = nb;
      if (AGENT_P.has(STACK[l])) first = Math.max(first, sinceBin);
      for (let b = first; b < nb; b++) { let s = 0; for (let j = -4; j <= 4; j++) { const q = b + j; if (q >= first && q < nb) s += src[q] * K[j + 4]; } out[b] = s / ks * BINS; }
      layers[l] = out;
    }
    for (let b = 0; b < nb; b++) smax = Math.max(smax, layers.reduce((s, L) => s + L[b], 0));
  }
  // each layer begins exactly at its first record (an agent's never before the agents came): no colour sounds before its entry
  const start = parts.map(() => STACK.map(() => 1e9));
  for (let i = 0; i < n; i++) { const c = g.nodes[i].cluster, l = STACK.indexOf(g.nodes[i].provenance); start[c][l] = Math.min(start[c][l], t[i] - Y0); }
  // a part leans toward the parts it is tied to, in the seasons the ties were made (real ties only): kin draw together, then part again
  const avgW = x / cs.length, pull = parts.map(() => new Float32Array(nb)), wsum = parts.map(() => new Float32Array(nb));
  // a tie is made when its later end exists, and an agent's tie never before the agents came
  const tieAt = (e) => Math.max(t[e.source], t[e.target], AGENT_P.has(e.provenance) ? SINCE : 0) - Y0;
  const tieBin = (e) => Math.min(nb - 1, Math.floor(tieAt(e) * BINS));
  const figs = new Map();
  for (const e of g.edges) {
    if (structural(g, e) || !real[e.source] || !real[e.target]) continue;
    let ca = g.nodes[e.source].cluster, cb = g.nodes[e.target].cluster; if (ca === cb) continue;
    const b = tieBin(e);
    pull[ca][b] += parts[cb].x - parts[ca].x; pull[cb][b] += parts[ca].x - parts[cb].x; wsum[ca][b]++; wsum[cb][b]++;
    if (ca > cb) [ca, cb] = [cb, ca];
    const key = `${ca}.${cb}.${e.provenance}`; const F = figs.get(key) || { a: ca, b: cb, p: e.provenance, ts: [] };
    F.ts.push(tieAt(e)); figs.set(key, F);
  }
  const R = 10, KD = Array.from({ length: 2 * R + 1 }, (_, j) => Math.exp(-((j - R) ** 2) / 50));
  const drift = parts.map((P, c) => { const d = new Float32Array(nb); for (let b = 0; b < nb; b++) { let s = 0, w = 0; for (let j = -R; j <= R; j++) { const q = b + j; if (q < 0 || q >= nb) continue; s += pull[c][q] * KD[j + R]; w += wsum[c][q] * KD[j + R]; } d[b] = Math.max(-.6 * avgW, Math.min(.6 * avgW, .28 * s / (w + 2))); } return d; });
  for (let i = 0; i < n; i++) pos[i * 2] += sampleAt(drift[g.nodes[i].cluster], t[i] - Y0);
  // the strongest ties, written in: a maker's ties between two parts come in episodes (a gap of more than a year and a quarter ends one);
  // per maker the heaviest episodes are written, each at the median of its dates, never two crowding the same bars
  const quota = { human: 10, claude: 2, antigravity: 2, codex: 1, book: 1 };
  const eps = [];
  for (const F of figs.values()) {
    F.ts.sort((a, b) => a - b); let run = [F.ts[0]];
    const close = () => { if (run.length >= 2) eps.push({ a: F.a, b: F.b, p: F.p, n: run.length, y: run[run.length >> 1], y0: run[0], y1: run[run.length - 1] }); };
    for (let j = 1; j < F.ts.length; j++) { if (F.ts[j] - F.ts[j - 1] > 1.25) { close(); run = []; } run.push(F.ts[j]); }
    close();
  }
  eps.sort((P, Q) => Q.n - P.n || P.y - Q.y);
  const figures = [], took = {};
  const span = (E) => [Math.min(parts[E.a].x, parts[E.b].x), Math.max(parts[E.a].x, parts[E.b].x)];
  for (const E of eps) {
    if ((took[E.p] || 0) >= quota[E.p]) continue;
    const [l, r] = span(E);
    if (figures.some((F) => { const [l2, r2] = span(F); return Math.abs(F.y - E.y) < .45 && l < r2 + avgW * .5 && l2 < r + avgW * .5; })) continue;
    figures.push(E); took[E.p] = (took[E.p] || 0) + 1;
  }
  // the entries: when each part first sounds, and when the agents come in; in ambient the conductor cues each one
  const SIN = SINCE - Y0, cues = new Map();
  parts.forEach((P, c) => { const s0 = Math.min(...start[c]); if (s0 > 1e8) return; const kb = Math.floor(s0 * BINS); const C = cues.get(kb) || { t: s0, parts: [] }; C.t = Math.min(C.t, s0); C.parts.push(c); cues.set(kb, C); });
  const cueList = [...cues.values()];
  cueList.push({ t: SIN, parts: parts.map((P, c) => c).filter((c) => start[c].some((s, l) => AGENT_P.has(STACK[l]) && s < 1e8)), label: 'the agents enter' });
  cueList.sort((p, q) => p.t - q.t);
  const adj = Array.from({ length: n }, () => []);
  const shown = [];
  g.edges.forEach((e, k) => { adj[e.source].push(k); adj[e.target].push(k); if (!structural(g, e)) shown.push(k); });
  // bundles: one per pair of parts, its weight the number of real ties between them (both ends real)
  const bmap = new Map();
  for (const k of shown) {
    const e = g.edges[k], a = e.source, b = e.target;
    if (!real[a] || !real[b]) continue;
    let ca = g.nodes[a].cluster, cb = g.nodes[b].cluster; if (ca === cb) continue;
    let ya = t[a], yb = t[b]; if (ca > cb) { [ca, cb] = [cb, ca]; [ya, yb] = [yb, ya]; }
    const key = ca * 1000 + cb; const B = bmap.get(key) || { a: ca, b: cb, n: 0, ya: 0, yb: 0, inf: 0, first: 9999 };
    B.n++; B.ya += ya; B.yb += yb; if (e.confidence < 1) B.inf++; B.first = Math.min(B.first, Math.max(ya, yb)); bmap.set(key, B);
  }
  const bundles = [...bmap.values()].map((B) => ({ ...B, ya: B.ya / B.n - Y0, yb: B.yb / B.n - Y0 })).sort((p, q) => q.n - p.n);
  const refIndex = new Map(); for (const nd of g.nodes) if (nd.ref && !refIndex.has(nd.ref)) refIndex.set(nd.ref, nd.index);
  const realOrder = [...Array(n).keys()].filter((i) => real[i] && quoteOf(g.nodes[i])).sort((p, q) => t[p] - t[q]);
  G = { g, parts, pos, t, size, prov, real, exact, stream, smax, nb, adj, shown, bundles, refIndex, realOrder, worldW: x, nReal: real.reduce((s, v) => s + v, 0),
    start, drift, figures, since: SINCE, cues: cueList, maxW: Math.max(...parts.map((P) => P.w)) };
}
// a value per season, read at a time (years from the first year): seasons are sampled at their middles
function sampleAt(arr, wy) {
  const f = wy * BINS - .5, b = Math.floor(f), r = f - b, nb = arr.length;
  const a0 = arr[Math.max(0, Math.min(nb - 1, b))], a1 = arr[Math.max(0, Math.min(nb - 1, b + 1))];
  return a0 + (a1 - a0) * r;
}
function quoteOf(nd) {
  if (!nd.ref) return null;
  const r = A.get(nd.ref); if (!r) return null;
  const first = (s) => { s = (Array.isArray(s) ? s.join(' ') : String(s || '')).replace(/\s+/g, ' ').replace(/([,;:])\s*\1+/g, '$1').trim(); const m = s.match(/^(.{20,150}?[.!?])(\s|$)/); return m ? m[1] : s.length > 150 ? s.slice(0, 148) + '…' : s; };
  if (r.text) return first(r.text);
  if (r.quote) return first(r.note ? r.note : r.quote);
  if (r.thesis) return first(r.thesis);
  if (r.claim) return first(r.claim);
  if (r.summary) return first(r.summary);
  return null;
}

// ---------- GL: the notes ----------
const VS_N = `#version 300 es
in vec2 aPos; in float aT; in float aSize; in float aProv; in float aReal;
uniform vec2 uC; uniform vec2 uS; uniform vec2 uV; uniform float uDpr; uniform float uPlay; uniform float uDecay; uniform float uK;
uniform vec3 uPal[5]; uniform float uHi; uniform float uSel; uniform float uGenA;
out vec4 vCol; out float vRing; out float vReal;
void main(){
  vec2 p = (aPos - uC) * uS; gl_Position = vec4(p.x / (uV.x*.5), -p.y / (uV.y*.5), 0., 1.);
  float age = uPlay - aT; float on = step(0., age);
  float fl = uDecay > 0. ? on * exp(-age / uDecay) : 0.;
  float z = clamp(uK, .8, 9.);
  float s = aReal > .5 ? (3.2 + aSize * (1.6 + 1.5 * z)) : (2.6 + aSize * (.8 + .9 * z));
  s *= (1. + fl * 1.4);
  int id = gl_VertexID; float isSel = float(float(id) == uSel); float isHi = float(float(id) == uHi);
  s += isSel * 9. + isHi * 5.;
  gl_PointSize = s * uDpr;
  vec3 c = uPal[int(aProv)];
  float a = aReal > .5 ? mix(.06, .95, on) : mix(.03, uGenA, on);
  vCol = vec4(c, min(1., a + fl * .6));
  vRing = max(isSel, isHi); vReal = aReal;
}`;
const FS_N = `#version 300 es
precision mediump float; in vec4 vCol; in float vRing; in float vReal; uniform vec3 uGround; out vec4 o;
void main(){ float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard;
  float a = smoothstep(1., .8, d);
  if (vReal < .5) a *= smoothstep(.42, .62, d);            // generated: a hollow ring, nothing inside
  if (vRing > .5) a = smoothstep(1., .86, d) * (d > .6 ? 1. : vReal > .5 ? 1. : 0.);
  vec3 c = vCol.rgb; if (vReal > .5 && vRing < .5) c = mix(c, uGround, smoothstep(.56, .74, d));   // a real note is cut out of the stream it sits on
  o = vec4(c, vCol.a * a); }`;
function shader(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
function program(vs, fs) { const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); p.u = {}; const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < nu; i++) { const u = gl.getActiveUniform(p, i); p.u[u.name.replace('[0]', '')] = gl.getUniformLocation(p, u.name); } return p; }
function initGL() {
  progN ||= program(VS_N, FS_N);
  const n = G.g.nodes.length;
  const dn = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) dn.set([G.pos[i * 2], G.pos[i * 2 + 1], G.t[i], G.size[i], G.prov[i], G.real[i]], i * 6);
  vaoN ||= gl.createVertexArray(); gl.bindVertexArray(vaoN);
  bufN ||= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bufN); gl.bufferData(gl.ARRAY_BUFFER, dn, gl.STATIC_DRAW);
  let off = 0; for (const [name, sz] of [['aPos', 2], ['aT', 1], ['aSize', 1], ['aProv', 1], ['aReal', 1]]) { const loc = gl.getAttribLocation(progN, name); if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 24, off * 4); } off += sz; }
  gl.bindVertexArray(null);
}
function hexRGB(h) { h = h.trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); }
function setPalette() {
  const cs = getComputedStyle(document.body);
  const v = (n) => hexRGB(cs.getPropertyValue(n));
  lightsDay = document.body.classList.contains('day');
  pal = { ground: new Float32Array(v("--ground")), prov: new Float32Array(PROV.flatMap((p) => v(PROV_VAR[p]))), css: (n) => cs.getPropertyValue(n).trim() };
}

function resize() {
  if (!gl) return;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = section.clientWidth; H = section.clientHeight;
  for (const c of [un, cv, ov]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
  const right = 36;
  PX = (W - LM - right) / G.worldW; PY = (H - HEAD - FOOT - 26) / (Y1 - Y0);
  cam.offX = (LM - right) / 2; cam.offY = (HEAD - FOOT + 10) / 2;
  if (!cam.init) { fit(false); cam.init = true; }
}
function fit(anim) {
  cam.tk = 1; cam.tx = G.worldW / 2; cam.ty = (Y1 - Y0) / 2;
  if (!anim || reducedMotion()) { cam.k = cam.tk; cam.x = cam.tx; cam.y = cam.ty; }
}
function sx(wx) { return W / 2 + cam.offX + (wx - cam.x) * PX * cam.k; }
function sy(wy) { return H / 2 + cam.offY + (wy - cam.y) * PY * cam.k; }
function pick(mx, my) {
  const { pos, real } = G; let best = -1, bd = 14 * 14;
  for (let i = 0; i < pos.length / 2; i++) {
    if (G.t[i] > play) continue;
    const dx = sx(pos[i * 2]) - mx, dy = sy(pos[i * 2 + 1]) - my; const d = (dx * dx + dy * dy) * (real[i] ? .6 : 1);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// ---------- frame ----------
function frame(now) {
  raf = requestAnimationFrame(frame);
  if (!section.classList.contains('on') || !gl) return;
  const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
  if (ambient) {
    const was = play; play += dt / SEC_PER_YEAR;
    for (const C of G.cues) if (C.t + Y0 > was && C.t + Y0 <= play) cueOn.push({ C, t0: now });   // the conductor brings a part in
    if (play > Y1 + 1.2) { play = Y0 - 0.2; cueOn = []; }
    const target = Math.min(play, Y1) - Y0;
    cam.tk = 2.4; cam.ty = target - (H * 0.2) / (PY * cam.tk);   // the playhead low on the page: what has sounded fills the score above it
    cam.tx = G.worldW / 2 + Math.sin(now / 47000) * G.worldW * 0.3;
    captions(now);
  }
  // keep the score on the stand: its first year never leaves the head, today never leaves the foot
  { const S = PY * cam.tk, Yd = Y1 - Y0;
    const lo = (H / 2 + cam.offY - HEAD - 18) / S, hi = Yd - (H - FOOT - 8 - H / 2 - cam.offY) / S;
    cam.ty = lo <= hi ? Math.max(lo, Math.min(hi, cam.ty)) : Yd / 2;
    const SX = PX * cam.tk, lx = (W / 2 + cam.offX - LM - 10) / SX, hx = G.worldW - (W - (sel >= 0 && !info.hidden ? 470 : 30) - W / 2 - cam.offX) / SX;
    cam.tx = lx <= hx ? Math.max(lx, Math.min(hx, cam.tx)) : G.worldW / 2; }
  if (!drag && (Math.abs(cam.vx) + Math.abs(cam.vy) > 1e-5)) { cam.tx += cam.vx; cam.ty += cam.vy; cam.vx *= .92; cam.vy *= .92; }
  const e = reducedMotion() ? 1 : 1 - Math.pow(0.0009, dt);
  cam.k += (cam.tk - cam.k) * e; cam.x += (cam.tx - cam.x) * e; cam.y += (cam.ty - cam.y) * e;
  try { render(); } catch (err) { if (!frame.err) { frame.err = 1; console.error('graph render', err.message, err.stack); } }
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function render() {
  gl.viewport(0, 0, cv.width, cv.height);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  under();
  const p = progN; gl.useProgram(p);
  gl.uniform2f(p.u.uC, cam.x - cam.offX / (PX * cam.k), cam.y - cam.offY / (PY * cam.k));
  gl.uniform2f(p.u.uS, PX * cam.k, PY * cam.k);
  gl.uniform2f(p.u.uV, W, H);
  gl.uniform1f(p.u.uPlay, play);
  gl.uniform1f(p.u.uDecay, decay / SEC_PER_YEAR * (ambient ? 1 : 0));
  gl.uniform3fv(p.u.uPal, pal.prov); gl.uniform3fv(p.u.uGround, pal.ground);
  gl.uniform1f(p.u.uDpr, dpr); gl.uniform1f(p.u.uK, cam.k);
  gl.uniform1f(p.u.uHi, hover); gl.uniform1f(p.u.uSel, sel);
  gl.uniform1f(p.u.uGenA, (lightsDay ? .55 : .5) * (0.45 + 0.55 * smooth(1.3, 3, cam.k)) * (sel >= 0 ? .6 : 1));
  gl.bindVertexArray(vaoN); gl.drawArrays(gl.POINTS, 0, G.g.nodes.length);
  gl.bindVertexArray(null);
  overlay();
}

// under the notes: the streams, the bundles, the ties in view
function under() {
  const u = uctx; u.setTransform(dpr, 0, 0, dpr, 0, 0); u.clearRect(0, 0, W, H);
  const k = cam.k, css = pal.css;
  const lim = ambient ? Math.min(play, Y1) - Y0 : Y1 - Y0;
  u.save(); if (ambient) { u.beginPath(); u.rect(0, 0, W, sy(lim)); u.clip(); }   // nothing sounds below the playhead
  // streams: each part's entries per season, swelling and thinning, its layers in the colours of who made them
  // printed solid from far; nearer, they thin to a wash so the notes can be read on them
  const sa = (1 - 0.8 * smooth(1.8, 3.8, k)) * (sel >= 0 ? .5 : 1);
  const half = G.maxW * PX * k * .5, Yd = Y1 - Y0;
  const samp0 = []; for (let b = 0; b < G.nb; b++) { const wy = (b + .5) / BINS; if (wy < Yd) samp0.push(wy); } samp0.push(Yd);
  for (let c = 0; c < G.parts.length; c++) {
    const P = G.parts[c], L = G.stream[c], st = G.start[c], D = G.drift[c];
    const xc = sx(P.x); if (xc + half * 1.6 < LM - 20 || xc - half * 1.6 > W + 20) continue;
    // samples: the middle of every season, and each layer's exact first day (a layer is silent before it)
    const ys = samp0.slice(); for (const s of st) if (s < 1e8) ys.push(Math.max(0, s - 1e-4), s);
    if (ambient) ys.push(lim);
    ys.sort((p, q) => p - q); while (ys.length && ys[ys.length - 1] > lim) ys.pop();
    if (ys.length < 2) continue;
    const vals = STACK.map((_, l) => ys.map((wy) => (wy < st[l] ? 0 : sampleAt(L[l], wy))));
    const tots = ys.map((_, i) => vals.reduce((s, v) => s + v[i], 0));
    const cx = ys.map((wy) => sx(P.x + sampleAt(D, wy)));
    const scale = half * 2 / G.smax;                                       // width is linear in what entered: the big season is wide, the quiet one a hairline
    const acc = new Float32Array(ys.length);
    for (let l = 0; l < STACK.length; l++) {
      const lay = vals[l]; if (!lay.some((v) => v > 0)) continue;
      u.beginPath();
      for (let i = 0; i < ys.length; i++) { const x = cx[i] - tots[i] * scale / 2 + acc[i] * scale; i ? u.lineTo(x, sy(ys[i])) : u.moveTo(x, sy(ys[i])); }
      for (let i = ys.length - 1; i >= 0; i--) { const x = cx[i] - tots[i] * scale / 2 + (acc[i] + lay[i]) * scale; u.lineTo(x, sy(ys[i])); }
      u.closePath(); u.globalAlpha = sa; u.fillStyle = css(PROV_VAR[STACK[l]]); u.fill();
      for (let i = 0; i < ys.length; i++) acc[i] += lay[i];
    }
    // the stave line of the part: a hairline through its middle, so even a silent season keeps its place
    u.globalAlpha = .5 * (1 - .6 * smooth(1.8, 3.8, k)); u.strokeStyle = css('--rule'); u.lineWidth = 1; u.beginPath();
    const s0 = Math.min(...st); let started = false;
    for (let i = 0; i < ys.length; i++) { if (ys[i] < s0) continue; started ? u.lineTo(cx[i], sy(ys[i])) : u.moveTo(cx[i], sy(ys[i])); started = true; }
    u.stroke();
  }
  u.globalAlpha = 1;
  // the strongest ties, written as a composer would: Ines beams, the books beam in ink, Claude slurs, Codex in staccato, Antigravity a glissando
  const fa = (1 - smooth(3.4, 4.8, k)) * (sel >= 0 ? .2 : 1);
  if (fa > 0.01) for (const F of G.figures) {
    if (F.y > lim) continue;
    const prog = ambient ? Math.min(1, (lim - F.y) * SEC_PER_YEAR / 1.1) : 1;
    figure(u, F, fa, prog);
  }
  u.globalAlpha = 1;
  // bundles: in the middle distance, the other ties between two parts, one faint glissando each, as heavy as its real ties
  const ba = smooth(1.5, 2.1, k) * (1 - smooth(3.4, 4.6, k)) * (sel >= 0 ? .25 : 1);
  if (ba > 0.01) {
    const list = G.bundles.slice(0, k < 1.5 ? 30 : 48);
    for (const B of list) {
      if (ambient && Math.max(B.ya, B.yb) > lim) continue;
      const pa = G.parts[B.a], pb = G.parts[B.b];
      const x1 = sx(pa.x + sampleAt(G.drift[B.a], B.ya)), y1 = sy(B.ya), x2 = sx(pb.x + sampleAt(G.drift[B.b], B.yb)), y2 = sy(B.yb);
      if (Math.max(x1, x2) < LM || Math.min(x1, x2) > W) continue;
      u.lineWidth = Math.min(11, 0.8 + Math.sqrt(B.n) * 1.1);
      u.strokeStyle = css('--ink'); u.globalAlpha = ba * (lightsDay ? .2 : .26) * (0.45 + 0.55 * Math.min(1, B.n / 25));
      const my = Math.max(y1, y2) + Math.abs(x2 - x1) * .12;
      u.beginPath(); u.moveTo(x1, y1); u.bezierCurveTo(x1, my, x2, my, x2, y2); u.stroke();
    }
    u.globalAlpha = 1;
  }
  // near: a tie only when both its notes are on the stand
  const na = smooth(3.0, 4.2, k) * (sel >= 0 ? .3 : 1);
  if (na > 0.01) {
    const { pos, g } = G; let drawn = 0;
    const inV = (i) => { const x = sx(pos[i * 2]), y = sy(pos[i * 2 + 1]); return x > LM && x < W && y > HEAD && y < H - FOOT; };
    u.lineWidth = 1;
    for (const kk of G.shown) {
      const e = g.edges[kk];
      if (G.t[e.source] > play || G.t[e.target] > play || (AGENT_P.has(e.provenance) && G.since > play)) continue;
      if (!inV(e.source) || !inV(e.target)) continue;
      tie(u, e, na * .5, 1);
      if (++drawn > 1500) break;
    }
  }
  if (hover >= 0 && hover !== sel) for (const kk of G.adj[hover].slice(0, 60)) { const e = G.g.edges[kk]; if (!structural(G.g, e)) tie(u, e, .8, 1.2); }
  for (const kk of selEdges) tie(u, G.g.edges[kk], .95, 1.6);
  u.setLineDash([]); u.globalAlpha = 1; u.restore();
}
// one written tie between two parts, at the median of its dates, as heavy as its count; drawn in from the left as it sounds
function figure(u, F, a, prog) {
  const css = pal.css, col = css(PROV_VAR[F.p]), ground = css('--ground');
  let xa = sx(G.parts[F.a].x + sampleAt(G.drift[F.a], F.y)), xb = sx(G.parts[F.b].x + sampleAt(G.drift[F.b], F.y));
  if (xa > xb) [xa, xb] = [xb, xa];
  if (xb < LM || xa > W) return;
  const y = sy(F.y), lw = 4 + Math.sqrt(F.n) * 2.3, dx = xb - xa;
  u.save(); u.globalAlpha = a;
  if (prog < 1) { u.beginPath(); u.rect(xa - 20, 0, (dx + 40) * prog, H); u.clip(); }
  u.lineCap = 'butt'; u.lineJoin = 'round';
  const path = () => {
    u.beginPath();
    if (F.p === 'claude') {        // a slur: a tapered arc over the parts it binds
      const h = Math.min(60, 16 + dx * .14), mx = (xa + xb) / 2;
      u.moveTo(xa, y); u.quadraticCurveTo(mx, y - h - lw, xb, y); u.quadraticCurveTo(mx, y - h + lw, xa, y); u.closePath();
    } else if (F.p === 'antigravity') {     // a glissando: a wave from one part to the other
      const amp = 4 + lw * .35, wl = 22; u.moveTo(xa, y);
      for (let x = 0; x <= dx; x += 2) u.lineTo(xa + x, y + Math.sin(x / wl * Math.PI * 2) * amp * Math.min(1, x / 14, (dx - x) / 14));
    } else if (F.p !== 'codex') {           // a beam: a heavy bar with a stem down to each part
      u.moveTo(xa, y - lw / 2); u.lineTo(xb, y - lw / 2 - 5); u.lineTo(xb, y + lw / 2 - 5); u.lineTo(xa, y + lw / 2); u.closePath();
      u.rect(xa, y - lw / 2, 2.5, lw / 2 + 22); u.rect(xb - 2.5, y - lw / 2 - 5, 2.5, lw / 2 + 27);
    }
  };
  if (F.p === 'codex') {           // staccato: a row of heavy dots
    const r = 1.6 + lw * .3, step = r * 3.2, nD = Math.max(2, Math.round(dx / step));
    u.fillStyle = ground; for (let j = 0; j <= nD; j++) { u.beginPath(); u.arc(xa + dx * j / nD, y, r + 2.5, 0, Math.PI * 2); u.fill(); }
    u.fillStyle = col; for (let j = 0; j <= nD; j++) { u.beginPath(); u.arc(xa + dx * j / nD, y, r, 0, Math.PI * 2); u.fill(); }
  } else if (F.p === 'antigravity') {
    path(); u.strokeStyle = ground; u.lineWidth = lw * .55 + 5; u.stroke(); u.strokeStyle = col; u.lineWidth = lw * .55; u.stroke();
  } else {
    path(); u.strokeStyle = ground; u.lineWidth = 5; u.stroke(); u.fillStyle = col; u.fill();
  }
  // its count, small, where it can be read
  if (prog >= 1 && dx > 40) {
    const txt = String(F.n); u.font = '600 13px "IBM Plex Sans"'; const tw = u.measureText(txt).width;
    const ty = F.p === 'claude' ? y - (Math.min(60, 16 + dx * .14) + lw) / 2 - 8 : y + lw / 2 + 17;
    u.fillStyle = ground; u.fillRect((xa + xb) / 2 - tw / 2 - 3, ty - 12, tw + 6, 16);
    u.fillStyle = css(PROV_TXT[F.p]); u.textAlign = 'center'; u.fillText(txt, (xa + xb) / 2, ty);
  }
  u.restore();
}
function tie(u, e, a, w) {
  const { pos } = G, s = e.source, r = e.target;
  u.globalAlpha = a; u.strokeStyle = pal.css(PROV_VAR[e.provenance] || '--ink'); u.lineWidth = w * (G.real[s] && G.real[r] ? 1.4 : .8);
  u.setLineDash(e.confidence < 1 ? [2, 4] : []);
  const x1 = sx(pos[s * 2]), y1 = sy(pos[s * 2 + 1]), x2 = sx(pos[r * 2]), y2 = sy(pos[r * 2 + 1]);
  u.beginPath(); u.moveTo(x1, y1); u.quadraticCurveTo((x1 + x2) / 2, Math.max(y1, y2) + Math.abs(x2 - x1) * .08, x2, y2); u.stroke();
}

function overlay() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const css = pal.css, ink = css('--ink'), ink2 = css('--ink-2'), mute = css('--mute'), ground = css('--ground'), ines = css('--ines'), inesT = css('--ines-t');
  const k = cam.k;
  // labels: near, the real notes name themselves, heaviest first, never overlapping
  if (k > 2.8) {
    const occ = []; const { pos, g } = G; const cand = [];
    for (let i = 0; i < g.nodes.length; i++) {
      if (G.t[i] > play) continue; const x = sx(pos[i * 2]), y = sy(pos[i * 2 + 1]);
      if (x < LM || x > W - 40 || y < HEAD + 10 || y > H - FOOT - 10) continue; cand.push([i, x, y]);
    }
    cand.sort((a, b) => (G.real[b[0]] - G.real[a[0]]) || (G.size[b[0]] - G.size[a[0]]));
    let n = 0; const max = k > 4.5 ? 80 : 40;
    for (const [i, x, y] of cand) {
      if (n > max) break;
      const nd = g.nodes[i]; const realN = G.real[i];
      ctx.font = face(nd.provenance, realN ? 14 : 13);
      const txt = (realN ? '' : '◦ ') + (nd.label.length > 46 ? nd.label.slice(0, 44) + '…' : nd.label);
      const w = ctx.measureText(txt).width; const bx = x + 8, by = y - 9, bw = w + 6, bh = 18, pad = 8;
      if (occ.some((o) => bx < o[0] + o[2] + pad && bx + bw + pad > o[0] && by < o[1] + o[3] + pad && by + bh + pad > o[1])) continue;
      occ.push([bx, by, bw, bh]); n++;
      ctx.fillStyle = ground; ctx.globalAlpha = .86; ctx.fillRect(bx - 2, by, bw, bh); ctx.globalAlpha = 1;
      ctx.fillStyle = realN ? css(PROV_TXT[nd.provenance]) : mute; ctx.textAlign = 'left';
      ctx.fillText(txt, bx + 1, by + 13.5);
    }
  }
  // the ring: the paragraph you were reading, found again
  if (ring) {
    const a = (performance.now() - ring.t0) / 1600; if (a > 1) ring = null;
    else if (a >= 0) { const i = ring.i; const x = sx(G.pos[i * 2]), y = sy(G.pos[i * 2 + 1]); ctx.strokeStyle = ines; ctx.globalAlpha = 1 - a; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 8 + a * 70, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 1; }
  }
  if (sel >= 0) {
    const nd = G.g.nodes[sel]; const x = sx(G.pos[sel * 2]), y = sy(G.pos[sel * 2 + 1]);
    ctx.font = face(nd.provenance, 17); ctx.textAlign = 'left';
    const w = ctx.measureText(nd.label).width;
    const lx = (!info.hidden && x + w + 40 > W - 450) ? x - w - 26 : x + 12;   // never under the panel
    ctx.fillStyle = ground; ctx.globalAlpha = .92; ctx.fillRect(lx, y - 13, w + 10, 24); ctx.globalAlpha = 1;
    ctx.fillStyle = G.real[sel] ? css(PROV_TXT[nd.provenance]) : mute; ctx.fillText(nd.label, lx + 4, y + 5);
  }
  // the conductor's cue: when a part first sounds (and when the agents come in), a sweep from the beat in the margin to each part brought in
  if (ambient && cueOn.length) {
    const now = performance.now();
    const arcH = (dx, y) => { const h = 24 + dx * .16; return y - HEAD - 16 > h * .55 ? h : -h; };   // a sweep up; near the head of the page, a sweep down cueOn = cueOn.filter((q) => now - q.t0 < 4000);
    for (const { C, t0 } of cueOn) {
      const a = (now - t0) / 4000, grow = Math.min(1, a / .15), fade = 1 - smooth(.65, 1, a);
      const y = sy(C.t), x0 = LM - 6; if (y < HEAD || y > H - FOOT) continue;
      ctx.save(); ctx.globalAlpha = fade; ctx.lineCap = 'round';
      const xs = C.parts.map((c) => [c, sx(G.parts[c].x + sampleAt(G.drift[c], C.t))]).filter(([, x]) => x > LM - 4 && x < W - 10);
      for (const [c, x1] of xs) {
        const dx = x1 - x0, h = arcH(dx, y), L = dx * 1.25 + 40;
        ctx.setLineDash([L * grow, L]);
        for (const [st, lw] of [[ground, 7], [ink, 3]]) { ctx.strokeStyle = st; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x0, y); ctx.quadraticCurveTo(x0 + dx * .55, y - h, x1, y); ctx.stroke(); }
        if (grow >= 1) { ctx.setLineDash([]); for (const [st, lw] of [[ground, 7], [ink, 3]]) { ctx.strokeStyle = st; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x1 - 8, y - 15); ctx.lineTo(x1 + 8, y - 7); ctx.lineTo(x1 - 8, y + 1); ctx.stroke(); } }   // an accent: in
      }
      ctx.setLineDash([]);
      if (xs.length && grow >= 1 && !C.label) {        // the agents' entry is named by its bar line; other entries by name, or by number
        const lab = xs.length === 1 ? G.parts[xs[0][0]].name + ' enters' : `${C.parts.length} parts enter`;
        const far = xs.reduce((m, q) => (q[1] > m[1] ? q : m)), dx = far[1] - x0, ax = x0 + dx * .55, ay = y - arcH(dx, y) / 2 + (arcH(dx, y) < 0 ? 30 : 0);
        ctx.font = 'italic 700 17px "Bodoni Moda"'; ctx.textAlign = 'left'; const tw = ctx.measureText(lab).width;
        const lx = Math.min(ax - tw / 2, W - tw - 20), ly = ay - 14;
        ctx.globalAlpha = fade * .9; ctx.fillStyle = ground; ctx.fillRect(lx - 4, ly - 16, tw + 8, 22);
        ctx.globalAlpha = fade; ctx.fillStyle = ink; ctx.fillText(lab, lx, ly);
      }
      ctx.restore();
    }
  }
  // the margins: the ground, the years as rehearsal numbers, the bar lines that cross every part
  ctx.fillStyle = ground; ctx.fillRect(0, 0, W, HEAD - 6); ctx.fillRect(0, HEAD - 6, LM - 8, H); ctx.fillRect(0, H - FOOT, W, FOOT);
  ctx.textAlign = 'center';
  for (let y = Y0; y <= 2026; y++) {
    const yy = sy(y - Y0); if (yy < HEAD || yy > H - FOOT - 4) continue;
    if (ambient && Math.abs(yy - sy(play - Y0)) < 30) continue;
    const big = y === 2011 || y % 5 === 0;
    if (big) { ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.strokeRect(LM - 82, yy - 13, 58, 26); }
    ctx.font = big ? '700 17px "Bodoni Moda"' : '600 14px "Bodoni Moda"'; ctx.fillStyle = big ? ink : mute;
    ctx.fillText(y, LM - 53, yy + 6);
    if (k > 3.2) for (const [m, nm] of [[3, 'Apr'], [6, 'Jul'], [9, 'Oct']]) { const ym = sy(y - Y0 + m / 12); if (ym > HEAD && ym < H - FOOT) { ctx.font = 'italic 400 13px "Bodoni Moda"'; ctx.fillStyle = mute; ctx.fillText(nm, LM - 53, ym + 5); } }
  }
  const ya = sy(yearFrac(A.meta.alexandriaSince) - Y0);
  if (ya > HEAD && ya < H - FOOT) {
    ctx.fillStyle = ink; ctx.fillRect(LM - 8, ya - 1, W - LM + 8, 2.5);
    ctx.font = 'italic 400 14px "Bodoni Moda"'; ctx.textAlign = 'left'; const aw = ctx.measureText('the agents enter').width; ctx.fillStyle = ground; ctx.fillRect(LM - 2, ya - 23, aw + 8, 19); ctx.fillStyle = ink; ctx.fillText('the agents enter', LM + 2, ya - 8);
  }
  const yt = sy(Y1 - Y0);
  if (yt > HEAD && yt < H - FOOT + 14) { ctx.fillStyle = ink; ctx.fillRect(LM - 8, yt, W - LM + 8, 2); ctx.fillRect(LM - 8, yt + 6, W - LM + 8, 6); ctx.font = 'italic 400 15px "Bodoni Moda"'; ctx.textAlign = 'center'; ctx.fillText('today', LM - 53, yt + 10); }
  if (ambient && play <= Y1) {
    const yp = sy(play - Y0);
    if (yp > HEAD && yp < H - FOOT) {
      ctx.fillStyle = ines; ctx.fillRect(LM - 8, yp - 1, W - LM + 8, 2);
      const yi = Math.floor(play), mi = Math.floor((play - yi) * 12);
      ctx.fillStyle = ground; ctx.fillRect(4, yp - 14, LM - 14, 28);
      ctx.font = 'italic 700 16px "Bodoni Moda"'; ctx.textAlign = 'center'; ctx.fillStyle = inesT;
      ctx.fillText(`${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Math.max(0, mi)]} ${yi}`, LM - 53, yp + 6);
    }
  }
  // part names: set upright like the titles on a shelf, so none ever runs into its neighbour
  ctx.textAlign = 'left';
  let lastX = -1e9;
  for (const p of [...G.parts].sort((P, Q) => P.x - Q.x)) {
    const x = sx(p.x); if (x < LM - 10 || x > W - 6) continue;
    if (x - lastX < 17) continue; lastX = x;
    ctx.save(); ctx.translate(x + 5, HEAD - 14); ctx.rotate(-Math.PI / 2);
    ctx.font = 'italic 400 14.5px "Bodoni Moda"'; ctx.fillStyle = ink; ctx.fillText(p.name, 0, 0); const nw = ctx.measureText(p.name).width;
    ctx.font = '400 13px "IBM Plex Sans"'; ctx.fillStyle = mute; if (nw + 8 + ctx.measureText(String(p.size)).width < HEAD - 22) ctx.fillText(String(p.size), nw + 8, 0);
    ctx.restore();
    ctx.fillStyle = ink; ctx.fillRect(x - Math.min(14, p.w * PX * k * .4), HEAD - 8, Math.min(28, p.w * PX * k * .8), 3);
  }
  const zl = k < 1.5 ? 'far: a stream per part; the strongest ties written in' : k < 3.4 ? 'middle: every other pair of parts, one faint bundle' : 'near: notes named; a tie when both ends are here';
  if (zl !== overlay.zl) { overlay.zl = zl; const z = section.querySelector('.zl'); if (z) z.textContent = zl; }
}
function face(p, px) {
  return { book: `italic 400 ${px}px Newsreader`, human: `italic 400 ${px + 1}px Alegreya`, claude: `400 ${px}px "Source Serif 4"`, codex: `400 ${px - 1}px "IBM Plex Mono"`, antigravity: `400 ${px}px "Bricolage Grotesque"` }[p] || `${px}px Newsreader`;
}

// ---------- ambient: an occasional quiet caption, quoting a real record as the playhead reaches it ----------
function captions(now) {
  if (now - capT < 7000) return;
  const ro = G.realOrder; let best = -1;
  for (const i of ro) { if (G.t[i] > play) break; if (G.t[i] > play - 0.6 && i !== lastCap) best = i; }
  if (best < 0) { if (now - capT > 11000) cap.classList.remove('on'); return; }
  capT = now; lastCap = best;
  const nd = G.g.nodes[best];
  cap.innerHTML = `<span class="q prov-${nd.provenance}">“${esc(quoteOf(nd))}”</span><span class="src">${esc(nd.label.replace(/ — .*$/, ''))}${/\b(19|20)\d\d\b/.test(nd.label) ? '' : ' · ' + (G.exact[best] ? fmt(A.dateOf(nd.ref)) : nd.year)} · in the part <i>${esc(G.parts[nd.cluster].name)}</i></span>`;
  cap.classList.add('on');
  ring = { i: best, t0: performance.now() };
}

// ---------- interaction ----------
function showTip(i, mx, my) {
  if (i < 0) { tip.hidden = true; return; }
  const nd = G.g.nodes[i];
  tip.hidden = false; tip.style.left = Math.min(W - 320, mx + 16) + 'px'; tip.style.top = Math.min(H - 120, my + 16) + 'px';
  tip.innerHTML = `<div class="tl ${G.real[i] ? 'prov-' + nd.provenance : 'gen'}">${G.real[i] ? '' : '◦ '}${esc(nd.label)}</div><div class="label">${G.real[i] ? 'a real record' : 'generated — nothing behind it'} · ${esc(nd.type)} · ${esc(PROV_NAME[nd.provenance])} · ${G.exact[i] ? fmt(A.dateOf(nd.ref)) : nd.year} · ${esc(G.parts[nd.cluster].name)}</div>`;
}
// a hub stays readable: at most forty ties drawn, chosen across kinds and destinations; the rest are counted
function select(i) {
  sel = i; ring = null;
  if (i < 0) { selEdges = []; info.hidden = true; return; }
  const list = G.adj[i].filter((k) => !structural(G.g, G.g.edges[k]));
  const groups = new Map();
  for (const k of list) {
    const e = G.g.edges[k]; const j = e.source === i ? e.target : e.source;
    const key = (e.confidence < 1 ? 'inferred' : e.kind) + '|' + G.g.nodes[j].cluster;
    (groups.get(key) || groups.set(key, []).get(key)).push({ k, j, e });
  }
  for (const gs of groups.values()) gs.sort((a, b) => (G.real[b.j] - G.real[a.j]) || (G.size[b.j] - G.size[a.j]));
  const order = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  selEdges = []; for (let r = 0; selEdges.length < 40 && r < 40; r++) for (const [, gs] of order) { if (gs[r] && selEdges.length < 40) selEdges.push(gs[r].k); }
  const nd = G.g.nodes[i]; const isReal = !!G.real[i];
  const href = openHref(nd.ref);
  const rows = order.slice(0, 9).map(([key, gs]) => {
    const [kind, c] = key.split('|'); const shown = gs.filter((x) => selEdges.includes(x.k));
    return `<li class="grp"><div class="gh"><b>${gs.length}</b> ${esc(kind === 'inferred' ? 'inferred by an agent' : kind)} → <i>${esc(G.parts[+c].name)}</i>${shown.length < gs.length ? ` <span class="label">${shown.length} drawn</span>` : ''}</div>
      ${shown.slice(0, 3).map(({ j, e }) => `<div class="gn" data-j="${j}"><span class="tie ${e.confidence < 1 ? 'inf' : ''}"></span><span class="${G.real[j] ? 'prov-' + G.g.nodes[j].provenance : 'gen'}">${G.real[j] ? '' : '◦ '}${esc(G.g.nodes[j].label)}</span></div>`).join('')}</li>`;
  }).join('');
  const more = order.slice(9).reduce((s, [, gs]) => s + gs.length, 0);
  info.hidden = false;
  info.innerHTML = `<div class="label">${isReal ? 'a real record' : '<b>generated</b>'} · ${esc(nd.type)} · ${esc(PROV_NAME[nd.provenance])} · ${esc(G.parts[nd.cluster].name)}</div>
    <h3 class="${isReal ? 'prov-' + nd.provenance : 'gen'}">${esc(nd.label)}</h3>
    <div class="label">${G.exact[i] ? 'entered ' + fmt(A.dateOf(nd.ref)) : 'entered in ' + nd.year + ' (no exact day: placed evenly within its year)'} · ${list.length} ties${list.length > 40 ? ', 40 drawn' : ''}</div>
    <ol class="ggroups">${rows}</ol>${more ? `<p class="label">and ${more} more in ${order.length - 9} smaller groups</p>` : ''}
    ${isReal && href ? `<a class="gopen" href="${href}">open it <kbd>Enter</kbd></a>` : ''}
    ${!isReal ? `<p class="genans">This note is generated: it fills the score out to show how it will hold a larger archive, and there is no page behind it. <kbd>Enter</kbd> goes to its nearest real neighbour instead.</p>` : ''}`;
}
function openHref(ref) {
  if (!ref) return null; const tp = A.typeOf(ref);
  if (tp === 'memory') return `#human-memory?id=${ref}`;
  if (tp === 'chapter' || tp === 'scene') return `#studio?ch=${ref}`;
  if (tp === 'discovery') return `#discovery?id=${ref}`;
  if (/block|footnote|passage|text/.test(tp || '')) return `#reader?text=${ref.split(':')[0]}${ref.includes(':') ? '&at=' + ref : ''}`;
  if (tp === 'hypothesis') return `#agent-memory?id=${ref}`;
  if (tp === 'note' || tp === 'annotation') { const a = A.get(ref); return a?.textId ? `#reader?text=${a.textId}${a.target ? '&at=' + a.target : ''}` : '#library'; }
  if (tp === 'work' || tp === 'manuscript') return '#library';
  return '#library';
}
// leave by falling into a page: the note widens into the reading column; a generated note answers instead
function enter() {
  if (sel < 0) return;
  if (!G.real[sel]) {
    const near = G.adj[sel].map((k) => { const e = G.g.edges[k]; return e.source === sel ? e.target : e.source; }).filter((j) => G.real[j]).sort((a, b) => G.size[b] - G.size[a])[0];
    if (near == null) { info.querySelector('.genans')?.insertAdjacentHTML('beforeend', ' <b>It has no real neighbour either.</b>'); return; }
    const from = sel; select(near); flyTo(near, Math.max(cam.tk, ZOOM.mid));
    info.insertAdjacentHTML('afterbegin', `<p class="genans">You asked for a generated note (${esc(G.g.nodes[from].label)}). This is the nearest real record tied to it. <kbd>Enter</kbd> again opens it.</p>`);
    return;
  }
  const href = openHref(G.g.nodes[sel].ref); if (!href) return;
  const r = ov.getBoundingClientRect(); const x = r.left + sx(G.pos[sel * 2]), y = r.top + sy(G.pos[sel * 2 + 1]);
  attacca({ left: x - 5, top: y - 5, width: 10, height: 10 }, pal.css(PROV_VAR[G.g.nodes[sel].provenance]), () => { location.hash = href.slice(1); });
}
function flyTo(i, k) { cam.tk = k; cam.tx = G.pos[i * 2] + 280 / (PX * k); cam.ty = G.pos[i * 2 + 1]; cam.vx = cam.vy = 0; }
function setAmbient(on) {
  ambient = on; section.querySelector('[data-c=amb]').classList.toggle('on', on);
  if (on) { play = Y0 - 0.1; cueOn = []; select(-1); capT = performance.now() - 4000; } else { play = 9999; cap.classList.remove('on'); }
  legendHTML();
}
function setDecay(v) { decay = v; legendHTML(); }
function legendHTML() {
  section.querySelector('.dv').textContent = decay ? `${decay.toFixed(1)} s` : 'niente';
  overlay.zl = null;
  const gl_ = (p) => `<svg class="tg" viewBox="0 0 26 12" aria-hidden="true">${{
    human: '<path d="M1 3h24v5H1z M1 3h2v9H1z M23 3h2v9h-2z" fill="var(--ines)"/>',
    book: '<path d="M1 3h24v5H1z M1 3h2v9H1z M23 3h2v9h-2z" fill="var(--ink)"/>',
    claude: '<path d="M1 10Q13 -2 25 10Q13 4 1 10z" fill="var(--claude)"/>',
    codex: '<g fill="var(--codex)"><circle cx="3" cy="6" r="2.6"/><circle cx="10" cy="6" r="2.6"/><circle cx="17" cy="6" r="2.6"/><circle cx="24" cy="6" r="2"/></g>',
    antigravity: '<path d="M1 6q3-5 6 0t6 0 6 0 6 0" fill="none" stroke="var(--ag)" stroke-width="2.6"/>' }[p]}</svg>`;
  legend.innerHTML = `<p class="honest"><b>How to read it truly.</b> A filled note is a real record, set on the day it entered; a hollow ring is generated, with nothing behind it. A written tie counts real ties only.</p>
    <div class="row1"><span class="lg">${gl_('human')}Ines ${gl_('book')}the books ${gl_('claude')}Claude ${gl_('codex')}Codex ${gl_('antigravity')}Antigravity <span class="pt ring"></span>generated <span class="ln"></span>asserted <span class="ln dot"></span>inferred</span></div>
    <div class="row2 label" title="space: ambient · Enter: open · 0: the whole score"><span class="zl"></span> · ${G.g.nodes.length.toLocaleString('en-GB')} notes, ${G.nReal.toLocaleString('en-GB')} real · ${G.figures.length} ties written, each in its maker’s hand · a part sounds from its first record</div>`;
}

window.TACET_GRAPH = { get cam() { return cam; }, get G() { return G; }, get play() { return play; }, get W() { return W; }, get sel() { return sel; }, get selEdges() { return selEdges.length; } };
export function show(q) {
  if (!gl) return;
  section.classList.toggle('nohud', q.hud === '0');
  const n = Math.max(200, Math.min(20000, +(q.n || 5000)));
  if (n !== G.g.nodes.length && Math.abs(n - G.g.nodes.length) > 10) { select(-1); build(n); initGL(); cam.init = false; }
  resize();
  if (!raf) raf = requestAnimationFrame(frame);
  legendHTML();
  if (q.decay === '0') setDecay(0);
  if (q.ambient === '1') { setAmbient(true); if (q.play) play = +q.play; }
  else if (ambient) setAmbient(false);
  const z = ZOOM[q.zoom];
  if (q.focus) {
    const i = G.refIndex.get(q.focus) ?? G.refIndex.get(q.focus.split(':')[0]) ?? G.refIndex.get(A.get(q.focus)?.workId);
    if (i != null) {
      // enter from where you were: open close on the thing just read, then pull back to see where it sits
      select(i); ring = { i, t0: performance.now() + 350 };
      cam.k = cam.tk = 7; cam.x = cam.tx = G.pos[i * 2] + 280 / (PX * 7); cam.y = cam.ty = G.pos[i * 2 + 1];
      const back = () => { if (sel === i) flyTo(i, z || ZOOM.mid); };
      reducedMotion() ? back() : setTimeout(back, 650);
    }
  } else if (q.id) { const i = G.g.nodes.findIndex((nd) => nd.id === q.id); if (i >= 0) { select(i); flyTo(i, z || 4); } }
  else if (z) { cam.tk = z; if (z === 1) fit(false); if (q.y) cam.ty = +q.y - Y0; if (q.x) cam.tx = +q.x; if (reducedMotion() || q.instant) { cam.k = cam.tk; cam.x = cam.tx; cam.y = cam.ty; } }
}
export function hide() { cap?.classList.remove('on'); }
export function wantsKey(k) { return k === 'n' || k === 'N'; }
export function key(e) {
  if (e.key === ' ') { setAmbient(!ambient); e.preventDefault(); }
  if (e.key === 'n' || e.key === 'N') setDecay(decay ? 0 : 2);
  if (e.key === 'Enter') { enter(); e.preventDefault(); }
  if (e.key === '0') fit(true);
  if (e.key === '+' || e.key === '=') zoomAt(W / 2, H / 2, 1.4);
  if (e.key === '-') zoomAt(W / 2, H / 2, 1 / 1.4);
  if (e.key === 'Escape') select(-1);
  const step = 60 / (PX * cam.k);
  if (e.key === 'ArrowLeft') cam.tx -= step; if (e.key === 'ArrowRight') cam.tx += step;
  if (e.key === 'ArrowUp') cam.ty -= step * PX / PY; if (e.key === 'ArrowDown') cam.ty += step * PX / PY;
}
