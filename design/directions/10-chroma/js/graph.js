// GRAPH — the archive at night, as light. Every node emits light in its voice's hue; the light is
// accumulated additively (float buffer) and QUANTISED through blue noise at a cell size that follows zoom:
// far away the archive is a field of coloured territories joined by bundles; close up it resolves into marks.
// HONESTY RULE: whatever is crisp was written down by someone; whatever is dithered was grown or guessed.
//   · a real corpus record is a solid square; a generated one is a stippled (half-on) square
//   · a bundle's solid core is the number of real relations between two territories; its stippled sheath the generated ones
//   · the light itself is atmosphere and asserts nothing (A removes it)
import { state, onLight, foot, navigate, positionFor, lightOf } from './app.js';
import { VOICES, voiceFull } from './tokens.js';
import { blueNoise } from './process.js';
import { mix } from './color.js';
import { esc } from './summon.js';

const A = window.ALEXANDRIA;
let Gx = null;

const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
function provRGB(p) { if (p === 'book') return [0.86, 0.84, 0.78]; const c = voiceFull(p === 'human' ? 'human' : p); return c.rgb.map(v => v / 255); }
const lin = c => c.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const ZOOM = { far: 1, mid: 2.8, near: 12 };
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const provName = p => p === 'book' ? 'the book' : p === 'human' ? 'Ines' : VOICES[p].label;

export async function mount(el, ctx) {
  const q = new URLSearchParams(location.search);
  const N = Math.max(500, Math.min(12000, +q.get('n') || 6000));
  Gx = { el, offs: [], raf: 0, atmos: true, ambient: false, hud: q.get('hud') !== '0', sel: -1, hover: -1, focus: -1 };
  el.innerHTML = `<div class="gph${Gx.hud ? '' : ' nohud'}"><canvas class="gl"></canvas><canvas class="ov"></canvas><div class="gph-labels"></div>
    <div class="gph-hud lab"><div class="t">The archive at night</div><div class="stats"></div>
      <p class="rule">Whatever is crisp was written down by someone; whatever is dithered was grown or guessed, and asserts nothing.</p>
      <div class="marks"><span><i class="mk real"></i>a real record</span><span><i class="mk gen"></i>generated, to fill the archive out</span><span><i class="bd"></i>a bundle: its solid core = real relations</span></div>
      <div class="lamps">${PROV.map(p => `<span><i data-p="${p}"></i>${p === 'book' ? 'books' : p === 'human' ? 'hers' : VOICES[p].label}</span>`).join('')}</div>
</div>
    <div class="gph-sel"></div><div class="gph-tip"></div><div class="gph-cap"></div><div class="gph-scale lab"></div></div>`;
  el.querySelectorAll('.lamps i').forEach(i => { const c = provRGB(i.dataset.p); i.style.background = `rgb(${c.map(v => v * 255 | 0).join(',')})`; });
  const t0 = performance.now();
  const g = A.makeGraph({ nodes: N, seed: 1 });
  const T = A.graphToTyped(g);
  Gx.g = g; Gx.T = T;
  el.querySelector('.stats').textContent = `${g.stats.nodes.toLocaleString('en-GB')} things · ${g.stats.edges.toLocaleString('en-GB')} relations · ${g.clusters.length} territories · ${g.stats.real.toLocaleString('en-GB')} real records, the rest generated`;
  init(el.querySelector('canvas.gl'));
  bundles();
  Gx.cam = { x: 0, y: 0, s: 1, vx: 0, vy: 0, tx: null };
  const z = ZOOM[q.get('zoom')];
  // enter from where you were: open on the thing just read, then pull back
  const ref = ctx.sub || q.get('focus') || (ctx.prev && ctx.prev !== 'graph' ? state.lastRef : null);
  if (ref && arrive(ref, z)) {} else { fit(); if (z) Object.assign(Gx.cam, { s: z, ts: z }); }
  bind();
  // for the tour and for testing: select a record by id or by index
  window.__graph = { gain: v => { Gx.gain = v; }, cl: () => JSON.stringify(Gx.g.clusters.map(c => [c.name, ...project(c.x, c.y).map(Math.round), Math.round(c.r * Gx.cam.s * 0.92 * Gx.cv.height / 2)])), dbg: () => { const gl = Gx.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, Gx.fbL); const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER); const px = new Float32Array(4); gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.readPixels(Gx.lw >> 1, Gx.lh >> 1, 1, 1, gl.RGBA, gl.FLOAT, px); const e = gl.getError(); gl.readBuffer(gl.COLOR_ATTACHMENT0); const p0 = new Float32Array(4); gl.readPixels(Gx.lw >> 1, Gx.lh >> 1, 1, 1, gl.RGBA, gl.FLOAT, p0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return JSON.stringify({ st, e, I: [...px], V: [...p0] }); }, select: r => { const i = typeof r === 'number' ? r : nodeFor(r); select(i); if (i >= 0) { const n = Gx.g.nodes[i]; Object.assign(Gx.cam, { tx: n.x, ty: n.y, ts: Math.max(Gx.cam.s, 4), k: 0.2 }); } return i; }, generated: () => Gx.g.nodes.findIndex(n => !n.ref && n.degree > 6) };
  if (q.get('ambient') === '1') toggleAmbient(true);
  foot(`graph · ${g.stats.nodes.toLocaleString('en-GB')} grown in ${(performance.now() - t0).toFixed(0)} ms · drag, wheel · click a hub · Enter open · A atmosphere · M ambient · F fit`);
  Gx.offs.push(onLight(() => { Gx.patt = null; }));
  loop();
}
export async function update(ctx) { if (ctx.sub) arrive(ctx.sub); else { Gx.focus = -1; Object.assign(Gx.cam, { tx: 0, ty: 0, ts: 1 }); } }
export function unmount() { if (!Gx) return; cancelAnimationFrame(Gx.raf); clearTimeout(Gx.capT); clearTimeout(Gx.pullT); Gx.offs.forEach(f => f()); document.body.classList.remove('ambient'); Gx.veil && Gx.veil.remove(); Gx = null; }

function sh(gl, type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
function prog(gl, vs, fs) { const p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; }

const CAM = `uniform vec2 uC; uniform float uS; uniform vec2 uRes; uniform float uAx;
vec2 toClip(vec2 p) { vec2 q = (p - uC) * uS; return vec2(q.x * uAx * uRes.y / uRes.x, -q.y); }`;
// far away the archive is spread to the window's proportions, so it is a field that fills the surface; near, true proportions
function axOf() { const W = Gx.cv.width || 1, H = Gx.cv.height || 1, s = Gx.cam.s; return 1 + (W / H * 1.04 - 1) * Math.max(0, Math.min(1, (2.4 - s) / 1.4)); }

function init(cv) {
  const gl = cv.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
  Gx.gl = gl; Gx.cv = cv;
  gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_float_blend');
  const { T, g } = Gx, N = g.nodes.length;
  const pos = new Float32Array(N * 2), col = new Float32Array(N * 3), w = new Float32Array(N), real = new Float32Array(N);
  const cols = PROV.map(p => lin(provRGB(p)).map(v => v * (p === 'book' ? 0.4 : 1)));
  // each voice's light is normalised to its own total: the field shows WHERE each voice is, not who is loudest
  const cnt = PROV.map((_, k) => { let c = 0; for (let i = 0; i < N; i++) if (T.nodeProvenance[i] === k) c++; return Math.max(1, c); });
  const gain = cnt.map(c => Math.min(3, Math.pow(N / (PROV.length * c), 0.75)));
  for (let i = 0; i < N; i++) {
    pos[i * 2] = T.positions[i * 2]; pos[i * 2 + 1] = T.positions[i * 2 + 1];
    const k = T.nodeProvenance[i], c = cols[k]; col.set(c.map(v => v * gain[k]), i * 3); w[i] = T.nodeWeight[i]; real[i] = g.nodes[i].ref ? 1 : 0;
  }
  // hue is whose voice: each node carries the relations each voice asserted at it, divided by that voice's share of the whole
  // archive, so a territory takes the colour of the voice that is over-represented there. The book has no hue.
  const vv = new Float32Array(N * 4), vI = new Float32Array(N), VT = [0, 0, 0, 0], E2 = T.edges.length / 2;
  for (let e = 0; e < E2; e++) { const p = T.edgeProvenance[e] - 1; if (p < 0) continue; VT[p] += 2; vv[T.edges[e * 2] * 4 + p]++; vv[T.edges[e * 2 + 1] * 4 + p]++; }
  const VS = VT.reduce((a, b) => a + b, 0) / 4; for (let i = 0; i < N * 4; i++) vv[i] *= VS / Math.max(1, VT[i % 4]) / 8;
  // a territory is made by its voices together: each node's colour vote leans (65%) on its territory's mean, so a
  // territory reads as one print (or one overprint), not as noise
  const K = g.clusters.length, cm = new Float32Array(K * 4), cn = new Float32Array(K);
  for (let i = 0; i < N; i++) { const c = T.nodeCluster[i]; cn[c]++; for (let k = 0; k < 4; k++) cm[c * 4 + k] += vv[i * 4 + k]; }
  // both votes are shares (sum 1), so a hub cannot outshout its territory. The territory's vote is its lift sharpened (^4):
  // the voice that holds it more than that voice holds the archive overall is the plate it is printed in
  const share = (a, o, e) => { const v = [0, 1, 2, 3].map(k => Math.pow(a[o + k], e)), t = v[0] + v[1] + v[2] + v[3]; return t > 0 ? v.map(x => x / t) : v; };
  const cs = []; for (let c = 0; c < K; c++) cs.push(share(cm, c * 4, 4));
  for (let i = 0; i < N; i++) { const c = T.nodeCluster[i], own = share(vv, i * 4, 1); for (let k = 0; k < 4; k++) vv[i * 4 + k] = 0.35 * own[k] + 0.65 * cs[c][k]; }
  for (let i = 0; i < N; i++) vI[i] = 0.35 + T.nodeWeight[i];
  Gx.pos = pos;
  const mk = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); };
  Gx.vaoNodes = gl.createVertexArray(); gl.bindVertexArray(Gx.vaoNodes);
  [[pos, 2], [col, 3], [w, 1], [real, 1], [vv, 4], [vI, 1]].forEach(([d, s], i) => { mk(d); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, s, gl.FLOAT, false, 0, 0); });
  gl.bindVertexArray(null);

  Gx.pLight = prog(gl, `#version 300 es
    layout(location=0) in vec2 aP; layout(location=2) in float aW; layout(location=4) in vec4 aV; layout(location=5) in float aI;
    ${CAM} uniform float uCell; uniform float uRad; out vec4 vV; out float vI;
    void main() { gl_Position = vec4(toClip(aP), 0., 1.); gl_PointSize = max(2.0, uRad * (0.6 + aW * 1.6) / uCell); vV = aV; vI = aI; }`,
    `#version 300 es
    precision highp float; in vec4 vV; in float vI; uniform float uIk; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
    void main() { vec2 d = gl_PointCoord - .5; float r = dot(d, d) * 4.; if (r > 1.) discard; float f = (1. - r) * (1. - r); o0 = vV * f; o1 = vec4(vI * f * uIk); }`);
  Gx.pQuant = prog(gl, `#version 300 es
    in vec2 aP; void main() { gl_Position = vec4(aP, 0., 1.); }`,
    `#version 300 es
    precision highp float; uniform sampler2D uL; uniform sampler2D uI; uniform sampler2D uB; uniform sampler2D uBd; uniform vec2 uRes; uniform float uCell; uniform vec2 uPan;
    uniform vec3 uGround; uniform float uOn; uniform float uLevels; uniform float uGain; uniform vec4 uCalm[3]; uniform vec3 uVC[4]; uniform vec3 uBook; out vec4 o;
    vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
    vec3 dec(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
    void main() {
      vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
      vec2 cell = floor(fc / uCell);
      ivec2 tc = ivec2(cell.x, (uRes.y / uCell) - 1. - cell.y);
      vec4 V = texelFetch(uL, tc, 0); float I = texelFetch(uI, tc, 0).r;
      float calm = 1.;
      for (int i = 0; i < 3; i++) { vec4 r = uCalm[i]; if (r.z <= r.x) continue; vec2 d = max(max(r.xy - fc, fc - r.zw), 0.); calm = min(calm, smoothstep(6., 70., length(d))); }
      float t = texelFetch(uB, ivec2(mod(cell + uPan, 64.)), 0).r * (255. / 256.) + (.5 / 256.);
      float t2 = texelFetch(uB, ivec2(mod(floor((cell + uPan) / max(1., floor(12. / uCell + .5))) + vec2(23., 41.), 64.)), 0).r;
      // intensity: how much light gathers here, posterised through blue noise; it raises chroma, never lightness above the voice's own
      float q = floor((1. - exp(-I * uGain)) * calm * (uLevels - 1.) + t) / (uLevels - 1.);
      // hue: each cell is printed in ONE voice at full chroma, chosen in proportion to that voice's light sharpened (^5):
      // a territory one voice made is solid in its colour, a shared one is an overprint of two or three. Never an average.
      float m = max(max(V.r, V.g), max(V.b, V.a));
      vec3 col = uBook;
      if (m > 1e-4) { vec4 p = pow(V / m, vec4(5.)); p /= (p.r + p.g + p.b + p.a); col = t2 < p.r ? uVC[0] : t2 < p.r + p.g ? uVC[1] : t2 < p.r + p.g + p.b ? uVC[2] : uVC[3]; }
      // a lit cell is printed at no less than 60% of its voice: a faint print stays its hue, never sliding through the indigo ground into a false magenta
      vec3 c = mix(uGround, col, (q > 0. ? .6 + .4 * q : 0.) * uOn);
      // bundles run in the dark between territories: where the field is lit, the territory is in front
      vec4 bd = texelFetch(uBd, ivec2(fc), 0);
      if (q <= 0. || uOn < .5) c = mix(c, dec(bd.rgb), bd.a * calm);
      o = vec4(enc(min(c, vec3(1.))), 1.);
    }`);
  // marks: a real record is a solid square; a generated one is stippled (every other pixel), so the two differ before any click
  Gx.pNodes = prog(gl, `#version 300 es
    layout(location=0) in vec2 aP; layout(location=1) in vec3 aC; layout(location=2) in float aW; layout(location=3) in float aR;
    ${CAM} uniform float uZ; out vec3 vC; flat out float vR;
    void main() { gl_Position = vec4(toClip(aP), 0., 1.); float s = floor(1. + aW * 2.4 * uZ + max(0., uZ - 1.2) * 1.5); gl_PointSize = aR > .5 ? s + 1. : max(2., s); vC = min(aC, vec3(1.)); vR = aR; }`,
    `#version 300 es
    precision highp float; in vec3 vC; flat in float vR; uniform vec4 uCalm[3]; uniform vec2 uRes2; out vec4 o;
    vec3 enc(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
    void main() { vec2 fc = vec2(gl_FragCoord.x, uRes2.y - gl_FragCoord.y); for (int i = 0; i < 3; i++) { vec4 r = uCalm[i]; if (r.z > r.x && fc.x > r.x - 12. && fc.x < r.z + 12. && fc.y > r.y - 12. && fc.y < r.w + 12.) discard; }
      if (vR < .5 && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.) > .5) discard; o = vec4(enc(vC), 1.); }`);
  Gx.vaoTri = gl.createVertexArray(); gl.bindVertexArray(Gx.vaoTri);
  const tb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, tb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  const bn = blueNoise(64), bnU8 = new Uint8Array(64 * 64); for (let i = 0; i < bn.length; i++) bnU8[i] = Math.round(bn[i] * 255);
  Gx.texB = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, Gx.texB); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, bnU8);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  Gx.texL = gl.createTexture(); Gx.texI = gl.createTexture(); Gx.fbL = gl.createFramebuffer(); Gx.lw = 0; Gx.lh = 0;
  Gx.texBd = gl.createTexture(); Gx.bcv = document.createElement('canvas');
  Gx.grid = new Map(); const GS = 0.02;
  for (let i = 0; i < N; i++) { const k = Math.floor(pos[i * 2] / GS) + ',' + Math.floor(pos[i * 2 + 1] / GS); (Gx.grid.get(k) || Gx.grid.set(k, []).get(k)).push(i); }
  Gx.GS = GS;
}

// one bundle per pair of territories: total relations, and how many of them join two real records
function bundles() {
  const { T, g } = Gx, K = g.clusters.length, E = T.edges.length / 2, tot = new Map();
  for (let e = 0; e < E; e++) {
    const a = T.edges[e * 2], b = T.edges[e * 2 + 1], ca = T.nodeCluster[a], cb = T.nodeCluster[b];
    if (ca === cb) continue;
    const key = Math.min(ca, cb) * K + Math.max(ca, cb), r = g.nodes[a].ref && g.nodes[b].ref ? 1 : 0;
    const o = tot.get(key) || tot.set(key, { a: Math.min(ca, cb), b: Math.max(ca, cb), n: 0, real: 0, rv: [0, 0, 0, 0, 0], gv: [0, 0, 0, 0, 0] }).get(key); o.n++; o.real += r;
    (r ? o.rv : o.gv)[T.edgeProvenance[e]]++;
  }
  Gx.bundles = [...tot.values()].sort((p, q) => p.n - q.n);
  Gx.bmax = Math.max(...Gx.bundles.map(b => b.n)); Gx.bmaxReal = Math.max(1, ...Gx.bundles.map(b => b.real));
}

function resize() {
  const w = Gx.el.clientWidth, h = Gx.el.clientHeight;
  for (const cv of [Gx.cv, Gx.el.querySelector('canvas.ov')]) if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
}
function cellSize() { const s = Gx.cam.s; return s < 1.6 ? 6 : s < 4 ? 4 : 2; }
function calmRects() {
  const er = Gx.el.getBoundingClientRect(), out = [];
  for (const sel of ['.gph-hud', '.gph-sel.on', '.gph-cap.on']) {
    const n = Gx.el.querySelector(sel); if (!n || !Gx.hud && sel === '.gph-hud' || document.body.classList.contains('ambient') && sel === '.gph-hud') { out.push([0, 0, 0, 0]); continue; }
    const r = n.getBoundingClientRect(); out.push([r.left - er.left, r.top - er.top, r.right - er.left, r.bottom - er.top]);
  }
  return out;
}

function draw() {
  const gl = Gx.gl, cam = Gx.cam; resize();
  const W = Gx.cv.width, H = Gx.cv.height, cell = cellSize();
  const lw = Math.ceil(W / cell), lh = Math.ceil(H / cell);
  if (lw !== Gx.lw || lh !== Gx.lh) {
    for (const [tex, att] of [[Gx.texL, gl.COLOR_ATTACHMENT0], [Gx.texI, gl.COLOR_ATTACHMENT1]]) {
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, lw, lh, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, Gx.fbL); gl.framebufferTexture2D(gl.FRAMEBUFFER, att, gl.TEXTURE_2D, tex, 0);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    Gx.lw = lw; Gx.lh = lh;
  }
  const scale = cam.s * 0.92, nScale = Math.sqrt(6000 / Gx.g.nodes.length);
  const ax = axOf(); Gx.ax = ax;
  const setCam = p => { gl.uniform1f(gl.getUniformLocation(p, 'uAx'), ax); gl.uniform2f(gl.getUniformLocation(p, 'uC'), cam.x, cam.y); gl.uniform1f(gl.getUniformLocation(p, 'uS'), scale); gl.uniform2f(gl.getUniformLocation(p, 'uRes'), W, H); };
  // 1 · light: wide at far (territories), tight near (each thing's own glow)
  gl.bindFramebuffer(gl.FRAMEBUFFER, Gx.fbL); gl.viewport(0, 0, lw, lh);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); // alpha too is a voice (Antigravity's), so it starts at zero
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.useProgram(Gx.pLight); setCam(Gx.pLight);
  gl.uniform1f(gl.getUniformLocation(Gx.pLight, 'uCell'), cell); gl.uniform1f(gl.getUniformLocation(Gx.pLight, 'uIk'), Gx.ik ?? 0.16); gl.uniform1f(gl.getUniformLocation(Gx.pLight, 'uRad'), (cam.s < 2.4 ? 128 - 38 * cam.s : 40 * Math.pow(cam.s, 0.4)) * nScale);
  gl.bindVertexArray(Gx.vaoNodes); gl.drawArrays(gl.POINTS, 0, Gx.g.nodes.length);
  // 2 · quantise onto the ground
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND);
  gl.useProgram(Gx.pQuant);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, Gx.texL); gl.uniform1i(gl.getUniformLocation(Gx.pQuant, 'uL'), 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, Gx.texB); gl.uniform1i(gl.getUniformLocation(Gx.pQuant, 'uB'), 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, Gx.texI); gl.uniform1i(gl.getUniformLocation(Gx.pQuant, 'uI'), 2);
  bundleLayer(W, H);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, Gx.texBd); gl.uniform1i(gl.getUniformLocation(Gx.pQuant, 'uBd'), 3);
  gl.uniform3fv(gl.getUniformLocation(Gx.pQuant, 'uVC'), new Float32Array(PROV.slice(1).flatMap(p => lin(provRGB(p)))));
  gl.uniform3fv(gl.getUniformLocation(Gx.pQuant, 'uBook'), new Float32Array(lin(mix(state.ink, state.ground, 0.45).rgb.map(v => v / 255))));
  gl.uniform2f(gl.getUniformLocation(Gx.pQuant, 'uRes'), W, H); gl.uniform1f(gl.getUniformLocation(Gx.pQuant, 'uCell'), cell);
  const panCells = [Math.round(-cam.x * scale * ax * H * 0.5 / cell), Math.round(cam.y * scale * H * 0.5 / cell)];
  gl.uniform2f(gl.getUniformLocation(Gx.pQuant, 'uPan'), ((panCells[0] % 64) + 64) % 64, ((panCells[1] % 64) + 64) % 64);
  gl.uniform3f(gl.getUniformLocation(Gx.pQuant, 'uGround'), ...lin(state.ground.rgb.map(v => v / 255)));
  gl.uniform1f(gl.getUniformLocation(Gx.pQuant, 'uOn'), Gx.atmos ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(Gx.pQuant, 'uLevels'), 5);
  gl.uniform1f(gl.getUniformLocation(Gx.pQuant, 'uGain'), Gx.gain ?? (0.32 + 0.9 * Math.min(1, Math.max(0, cam.s - 1) / 3)));
  gl.uniform4fv(gl.getUniformLocation(Gx.pQuant, 'uCalm'), new Float32Array(calmRects().flat()));
  gl.bindVertexArray(Gx.vaoTri); gl.drawArrays(gl.TRIANGLES, 0, 3);
  // 3 · marks
  gl.useProgram(Gx.pNodes); setCam(Gx.pNodes); gl.uniform4fv(gl.getUniformLocation(Gx.pNodes, 'uCalm'), new Float32Array(calmRects().flat())); gl.uniform2f(gl.getUniformLocation(Gx.pNodes, 'uRes2'), W, H); gl.uniform1f(gl.getUniformLocation(Gx.pNodes, 'uZ'), Math.min(3, Math.sqrt(cam.s)));
  gl.bindVertexArray(Gx.vaoNodes); gl.drawArrays(gl.POINTS, 0, Gx.g.nodes.length);
  gl.bindVertexArray(null);
  overlay();
}

function project(x, y) { const cam = Gx.cam, H = Gx.cv.height, W = Gx.cv.width, s = cam.s * 0.92; return [W / 2 + (x - cam.x) * s * axOf() * H / 2, H / 2 + (y - cam.y) * s * H / 2]; }
function unproject(px, py) { const cam = Gx.cam, H = Gx.cv.height, W = Gx.cv.width, s = cam.s * 0.92; return [cam.x + (px - W / 2) / (s * axOf() * H / 2), cam.y + (py - H / 2) / (s * H / 2)]; }

// a stipple: the generated half of a bundle or a relation is drawn through a 50% checker of the same ink
function stipple(ctx, c) {
  const p = document.createElement('canvas'); p.width = p.height = 2; const pc = p.getContext('2d');
  pc.fillStyle = c; pc.fillRect(0, 0, 1, 1); pc.fillRect(1, 1, 1, 1); return ctx.createPattern(p, 'repeat');
}
function inkFor(prov) { const c = voiceFull(prov === 'human' ? 'human' : prov); return prov === 'book' ? state.ink.hex : c.hex; }

// bundles: one per pair of territories, made of light in the colours of the voices that asserted the relations.
// Each voice's real relations are a solid strand (1 relation = 12/37 px at far); the generated ones are a stippled
// sheath in the bundle's main hue, on the same scale. They are drawn into the field, behind the territories.
// At far only the strongest are shown, so each can be followed; closer, those leaving a territory in view.
function bundleLayer(W, H) {
  const gl = Gx.gl, cv = Gx.bcv, cam = Gx.cam, g = Gx.g;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, W, H);
  const bundleA = Math.max(0, Math.min(1, (4.2 - cam.s) / 1.2));
  if (bundleA > 0) {
    ctx.lineCap = 'butt'; ctx.globalAlpha = bundleA;
    const k = 12 / Gx.bmaxReal * Math.min(1.3, Math.pow(cam.s, 0.3)), sc = cam.s * 0.92 * H / 2, ax = Gx.ax;
    const cand = [];
    for (const b of Gx.bundles) {
      if (!b.real) continue;
      const A_ = g.clusters[b.a], B_ = g.clusters[b.b];
      const [x1, y1] = project(A_.x, A_.y), [x2, y2] = project(B_.x, B_.y);
      const inA = x1 > 0 && x1 < W && y1 > 0 && y1 < H, inB = x2 > 0 && x2 < W && y2 > 0 && y2 < H;
      if (cam.s > 1.6 && !inA && !inB) continue;
      cand.push([b, x1, y1, x2, y2]);
    }
    cand.sort((p, q) => q[0].real - p[0].real);
    const show = cand.slice(0, cam.s < 1.6 ? 22 : 36).reverse();
    for (const [b, x1, y1, x2, y2] of show) {
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
      const bend = 0.16, cx = (x1 + x2) / 2 - dy * bend, cy = (y1 + y2) / 2 + dx * bend;
      const curve = o => { ctx.beginPath(); ctx.moveTo(x1 + nx * o, y1 + ny * o); ctx.quadraticCurveTo(cx + nx * o, cy + ny * o, x2 + nx * o, y2 + ny * o); };
      const tot = b.rv.map((v, i) => v + b.gv[i]), main = tot.indexOf(Math.max(...tot));
      const wG = (b.n - b.real) * k, wR = b.real * k;
      if (wG >= 1) { curve(0); ctx.strokeStyle = stipple(ctx, inkFor(PROV[main])); ctx.lineWidth = wG + wR; ctx.stroke(); }
      let off = -wR / 2;
      for (let v = 0; v < 5; v++) { const w = b.rv[v] * k; if (w <= 0) continue; curve(off + w / 2); ctx.strokeStyle = inkFor(PROV[v]); ctx.lineWidth = Math.max(1, w); ctx.stroke(); off += w; }
    }
    ctx.globalAlpha = 1;
  }
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, Gx.texBd); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
}
// 4 · relations, crisp, on a 2-D layer: bundles between far and near; single relations only near, both ends in view
function overlay() {
  const cv = Gx.el.querySelector('canvas.ov'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height, cam = Gx.cam, { T, g } = Gx;
  ctx.clearRect(0, 0, W, H);
  if (!Gx.patt) { const ink = mix(state.ink, state.ground, 0.38).hex; Gx.patt = { ink, st: stipple(ctx, mix(state.ink, state.ground, 0.5).hex) }; }
  ctx.save();
  // keep the key and the selected record on calm ground
  // single relations: near only, and only when both ends are in view
  if (cam.s >= 4.5) {
    const [x0, y0] = unproject(0, 0), [x1, y1] = unproject(W, H), GS = Gx.GS, vis = [];
    for (let gx = Math.floor(x0 / GS); gx <= Math.floor(x1 / GS); gx++) for (let gy = Math.floor(y0 / GS); gy <= Math.floor(y1 / GS); gy++) for (const i of Gx.grid.get(gx + ',' + gy) || []) vis.push(i);
    const inV = new Uint8Array(g.nodes.length); for (const i of vis) inV[i] = 1;
    const es = [];
    for (const i of vis) for (let j = T.adjOffsets[i]; j < T.adjOffsets[i + 1]; j++) { const nb = T.adjNeighbors[j]; if (nb > i && inV[nb]) es.push(T.adjEdges[j]); }
    const sc2 = (cam.s * 0.92 * H / 2) ** 2, maxL = (0.3 * H) ** 2;
    const short = es.filter(e => { const a = T.edges[e * 2], b = T.edges[e * 2 + 1]; return ((Gx.pos[a * 2] - Gx.pos[b * 2]) ** 2 + (Gx.pos[a * 2 + 1] - Gx.pos[b * 2 + 1]) ** 2) * sc2 < maxL; });
    const rs = e => (g.nodes[T.edges[e * 2]].ref && g.nodes[T.edges[e * 2 + 1]].ref ? 1 : 0) + T.edgeWeight[e];
    es.length = 0; es.push(...short.sort((p, q) => rs(q) - rs(p)).slice(0, 320));
    ctx.globalAlpha = Math.max(0, Math.min(1, (cam.s - 4.5) / 1.5)) * 0.85;
    drawEdges(ctx, es, 1);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  // the hovered node's relations, at any zoom; the selected hub's, grouped and capped at forty
  if (Gx.hover >= 0 && Gx.hover !== Gx.sel) drawEdges(ctx, hub(Gx.hover).shown, 1);
  if (Gx.sel >= 0) drawEdges(ctx, Gx.selHub.shown, 1.5);
  // calm ground around the letters: the relations thin out softly near them
  ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.filter = 'blur(22px)'; ctx.fillStyle = '#000';
  for (const [l, t, r, b] of calmRects()) if (r > l) ctx.fillRect(l - 14, t - 14, r - l + 28, b - t + 28);
  ctx.restore();
}
function drawEdges(ctx, es, wgt) {
  const { T, g } = Gx, inferred = g.edgeKinds.indexOf('inferred');
  for (const e of es) {
    const a = T.edges[e * 2], b = T.edges[e * 2 + 1], [x1, y1] = project(Gx.pos[a * 2], Gx.pos[a * 2 + 1]), [x2, y2] = project(Gx.pos[b * 2], Gx.pos[b * 2 + 1]);
    const real = g.nodes[a].ref && g.nodes[b].ref, c = inkFor(PROV[T.edgeProvenance[e]]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.setLineDash(T.edgeKind[e] === inferred ? [Math.max(1, 8 * T.edgeConfidence[e]), 8 - 8 * T.edgeConfidence[e] + 2] : []);
    ctx.strokeStyle = real ? c : stipple(ctx, c); ctx.lineWidth = real ? wgt + 0.5 : wgt + 1; ctx.stroke();
  }
  ctx.setLineDash([]);
}

// a hub's relations, grouped by kind and destination territory; at most forty drawn, the rest listed
function hub(i) {
  const { T, g } = Gx, groups = new Map();
  for (let j = T.adjOffsets[i]; j < T.adjOffsets[i + 1]; j++) {
    const e = T.adjEdges[j], nb = T.adjNeighbors[j], key = g.edgeKinds[T.edgeKind[e]] + ' → ' + g.clusters[T.nodeCluster[nb]].name;
    (groups.get(key) || groups.set(key, []).get(key)).push(e);
  }
  const score = e => (g.nodes[T.edges[e * 2]].ref && g.nodes[T.edges[e * 2 + 1]].ref ? 2 : 0) + T.edgeWeight[e];
  const gs = [...groups.entries()].map(([k, es]) => ({ k, es: es.sort((p, q) => score(q) - score(p)) })).sort((p, q) => q.es.length - p.es.length);
  const shown = []; let r = 0;
  while (shown.length < 40 && gs.some(x => x.es.length > r)) { for (const x of gs) if (x.es[r] != null && shown.length < 40) shown.push(x.es[r]); r++; }
  const shownSet = new Set(shown);
  return { shown, groups: gs.map(x => ({ k: x.k, n: x.es.length, drawn: x.es.filter(e => shownSet.has(e)).length })), total: T.adjOffsets[i + 1] - T.adjOffsets[i] };
}

// semantic zoom of the words: far = territories, mid = works and motifs, near = passages and notes
function labels() {
  const L = Gx.el.querySelector('.gph-labels'), cam = Gx.cam, g = Gx.g, W = Gx.cv.width, H = Gx.cv.height;
  const out = [];
  const er = Gx.el.getBoundingClientRect();
  const placed = calmRects().filter(r => r[2] > r[0]).map(([l, t, r, b]) => [l - 10, t - 10, r + 10, b + 10]);
  placed.push([0, H - 40, W, H]);
  if (Gx.focus >= 0) { const f = g.nodes[Gx.focus], [fx, fy] = project(f.x, f.y), fw = Math.min(f.label.length, 60) * 8.6 + 34; placed.push([fx - 16, fy - 16, fx + fw, fy + 18]); }
  const fits = r => r[0] > 8 && r[2] < W - 8 && r[1] > 34 && !placed.some(p => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1]);
  if (cam.s < 1.9) {
    for (const c of [...g.clusters].sort((a, b) => b.size - a.size)) {
      const [x0, y0] = project(c.x, c.y), big = c.size > g.nodes.length / 30, w = c.name.length * (big ? 11 : 9) + 44, rr = c.r * cam.s * 0.92 * H / 2;
      // every territory is named: try the centre, then above, below and to the sides, then anywhere nearby
      const tries = [[0, 0], [0, -rr * 0.55], [0, rr * 0.55], [-rr * 0.5, 0], [rr * 0.5, 0], [0, -rr], [0, rr], [-rr, -rr * 0.5], [rr, rr * 0.5], ];
      for (const f of [1.4, 1.8, 2.2, 2.6, 3.0, 3.5, 4.2, 5]) for (let k = 0; k < 16; k++) tries.push([Math.cos(k * Math.PI / 8) * rr * f, Math.sin(k * Math.PI / 8) * rr * f * 0.6]);
      let ok = null; for (const [dx, dy] of tries) { const x = x0 + dx, y = y0 + dy, r = [x - w / 2, y - 12, x + w / 2, y + 14]; if (fits(r)) { ok = [x, y, r]; break; } }
      if (!ok) continue; const [x, y, r] = ok; placed.push(r);
      out.push(`<span class="cl${big ? ' big' : ''}" style="transform:translate(${(x - w / 2) | 0}px,${(y - 10) | 0}px)">${esc(c.name)}<i>${c.size.toLocaleString('en-GB')}</i></span>`);
    }
  } else {
    const want = cam.s < 4 ? ['work', 'motif', 'discovery'] : null, cand = [];
    for (const n of g.nodes) {
      if (want && !want.includes(n.type)) continue;
      const [x, y] = project(n.x, n.y); if (x < 20 || y < 40 || x > W - 60 || y > H - 50) continue;
      cand.push([n.weight + (n.ref ? 0.5 : 0), n, x, y]);
    }
    cand.sort((a, b) => b[0] - a[0]);
    let count = 0;
    for (const [, n, x, y] of cand) {
      if (count > (cam.s < 4 ? 36 : 54)) break;
      const lab = n.label.length > 52 ? n.label.slice(0, 50) + '…' : n.label;
      const r = [x - 4, y - 10, x + 12 + lab.length * 7.2, y + 10];
      if (!fits(r)) continue;
      placed.push(r); count++;
      out.push(`<span class="nl t-${n.type} ${n.ref ? 'real' : 'gen'}" style="transform:translate(${(x + 7) | 0}px,${(y - 8) | 0}px)">${esc(lab)}</span>`);
    }
  }
  for (const i of [Gx.focus, Gx.sel]) if (i >= 0) { const n = g.nodes[i], [x, y] = project(n.x, n.y); out.push(`<span class="focus ${n.ref ? 'real' : 'gen'}" style="transform:translate(${x | 0}px,${y | 0}px)"></span>`); }
  if (Gx.focus >= 0 && Gx.focus !== Gx.sel) { const n = g.nodes[Gx.focus], [x, y] = project(n.x, n.y); out.push(`<span class="nl fl" style="transform:translate(${(x + 16) | 0}px,${(y - 10) | 0}px)">${esc(n.label)}</span>`); }
  L.innerHTML = out.join('');
  Gx.el.querySelector('.gph-scale').textContent = `zoom ${cam.s.toFixed(2)} · light cell ${cellSize()} px · ${cam.s < 1.9 ? 'territories and bundles' : cam.s < 4 ? 'works and motifs' : 'marks and single relations'}`;
}

function loop() {
  if (!Gx) return;
  const cam = Gx.cam;
  if (Gx.ambient && !reduce() && cam.tx == null) { const t = performance.now() / 1000; cam.x += Math.cos(t * 0.05) * 0.0004; cam.y += Math.sin(t * 0.037) * 0.0003; }
  if (cam.tx != null) { const k = cam.k || 0.08; cam.x += (cam.tx - cam.x) * k; cam.y += (cam.ty - cam.y) * k; cam.s += (cam.ts - cam.s) * k; if (Math.abs(cam.ts - cam.s) < 0.005 && Math.hypot(cam.tx - cam.x, cam.ty - cam.y) < 0.0003) { cam.tx = null; cam.k = null; } }
  if (!Gx.drag) { cam.x += cam.vx; cam.y += cam.vy; cam.vx *= 0.9; cam.vy *= 0.9; }
  draw(); labels();
  Gx.raf = requestAnimationFrame(loop);
}
function fit() { Object.assign(Gx.cam, { tx: null, x: 0, y: 0, s: 1 }); }
function nodeFor(ref) { return Gx.g.nodes.findIndex(n => n.ref === ref || n.id === ref); }
// arrive at the thing just read: start close on it, then pull back to see where it sits
function arrive(ref, z) {
  const i = nodeFor(ref); if (i < 0) return false;
  Gx.focus = i; Gx.sel = -1; const n = Gx.g.nodes[i];
  Object.assign(Gx.cam, { x: n.x, y: n.y, s: 9, tx: null });
  clearTimeout(Gx.pullT);
  const back = () => Gx && Object.assign(Gx.cam, { tx: n.x * 0.7, ty: n.y * 0.7, ts: z || ZOOM.mid, k: 0.045 });
  if (reduce()) { const b = z || ZOOM.mid; Object.assign(Gx.cam, { x: n.x * 0.7, y: n.y * 0.7, s: b }); } else Gx.pullT = setTimeout(back, 450);
  return true;
}
function toggleAmbient(on) {
  Gx.ambient = on ?? !Gx.ambient; document.body.classList.toggle('ambient', Gx.ambient);
  clearTimeout(Gx.capT); Gx.el.querySelector('.gph-cap').classList.remove('on');
  if (Gx.ambient) { Gx.capT = setTimeout(caption, 1400); Object.assign(Gx.cam, { tx: Gx.cam.x, ty: Gx.cam.y, ts: 1.5, k: 0.02 }); }
}
// ambient: now and then, a quiet caption with a real quotation from a real record, and the light drifts to it
function quoteOf(n) {
  const o = A.get(n.ref); if (!o) return null;
  if (o.quote) return [o.quote, A.label(o.id)];
  if (o.text && o.text.length) return [Array.isArray(o.text) ? o.text[0] : o.text, o.title || A.label(o.id)];
  if (o.thesis) return [o.thesis, o.title];
  if (o.claim) return [o.claim, `${VOICES[o.agent] ? VOICES[o.agent].label : o.agent}, a hypothesis`];
  if (o.paragraphs && o.paragraphs.length) { const p = o.paragraphs[0]; return [typeof p === 'string' ? p : (p.text || ''), o.label || o.title]; }
  if (o.opening) return [o.opening, A.label(o.id)];
  return null;
}
function caption() {
  if (!Gx || !Gx.ambient) return;
  const g = Gx.g, real = g.nodes.filter(n => n.ref && ['note', 'memory', 'discovery', 'hypothesis', 'scene'].includes(n.type));
  let q = null, n = null;
  for (let t = 0; t < 20 && !q; t++) { n = real[(Math.random() * real.length) | 0]; q = quoteOf(n); if (q && (!q[0] || q[0].length < 24)) q = null; }
  const cap = Gx.el.querySelector('.gph-cap');
  if (q) {
    let s = String(q[0]).replace(/\*|_/g, ''); if (s.length > 190) s = s.slice(0, s.lastIndexOf(' ', 186)) + ' …';
    cap.innerHTML = `<p>${esc(s)}</p><span class="lab">${esc(q[1] || '')} · ${n.year} · a real record, verbatim</span>`;
    cap.classList.add('on');
    Gx.focus = g.nodes.indexOf(n);
    if (!reduce()) Object.assign(Gx.cam, { tx: n.x, ty: n.y, ts: 3.2, k: 0.012 });
    Gx.capT = setTimeout(() => { cap.classList.remove('on'); Gx.capT = setTimeout(caption, 2600); }, 9000);
  }
}
function pick(px, py) {
  const [x, y] = unproject(px, py), GS = Gx.GS; let best = -1, bd = (9 / (Gx.cam.s * 0.92 * Gx.cv.height / 2)) ** 2;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of Gx.grid.get((Math.floor(x / GS) + dx) + ',' + (Math.floor(y / GS) + dy)) || []) { const d = (Gx.pos[i * 2] - x) ** 2 + (Gx.pos[i * 2 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
// where a real record lives in the rest of the archive (null: it has no page of its own)
function pageOf(n) {
  const id = n.ref;
  if (!id) return null;
  if (id.startsWith('t-')) return '#reader/' + id;
  if (id.startsWith('h-')) return '#human-memory/' + id;
  if (id.startsWith('d-')) return '#discovery/' + id;
  if (id.startsWith('ms-')) return '#studio/' + (id.includes('/') ? id : id + '/01');
  if (/^(cl|cx|ag)-h-/.test(id)) { const o = A.get(id); return '#agent-memory/' + (o && o.agent || 'claude'); }
  if (id.startsWith('a-')) { const o = A.get(id); return o && o.textId ? '#reader/' + o.textId : null; }
  if (n.type === 'work') { const w = A.get(id); return w && w.anchorTexts && w.anchorTexts[0] ? '#reader/' + w.anchorTexts[0] : '#library'; }
  return null;
}
function nearestReal(i) {
  const { g } = Gx, c = g.nodes[i].cluster; let best = -1, bd = 1e9;
  g.nodes.forEach((n, j) => { if (!n.ref || n.cluster !== c) return; const d = (n.x - g.nodes[i].x) ** 2 + (n.y - g.nodes[i].y) ** 2; if (d < bd) { bd = d; best = j; } });
  return best;
}
function select(i) {
  Gx.sel = i; Gx.next = null; const p = Gx.el.querySelector('.gph-sel');
  if (i < 0) { p.classList.remove('on'); p.innerHTML = ''; return; }
  const n = Gx.g.nodes[i], h = Gx.selHub = hub(i), page = pageOf(n);
  const rows = h.groups.slice(0, 9).map(x => `<div class="gr"><span>${esc(x.k)}</span><b>${x.n}</b>${x.drawn < x.n ? `<em>${x.drawn} drawn</em>` : ''}</div>`).join('');
  const more = h.groups.length > 9 ? `<div class="gr more">and ${h.groups.length - 9} more groups, ${h.groups.slice(9).reduce((s, x) => s + x.n, 0)} relations</div>` : '';
  p.innerHTML = `<div class="lab k">${esc(n.type)} · ${esc(provName(n.provenance))} · ${n.year} · <span class="${n.ref ? 'isreal' : 'isgen'}">${n.ref ? 'a real record' : 'generated'}</span></div>
    <div class="nm">${esc(n.label)}</div>
    <div class="lab k">${h.total} relations${h.total > h.shown.length ? ` · ${h.shown.length} drawn, grouped by kind and territory` : ''}</div>${rows}${more}
    <div class="ans lab">${n.ref ? (page ? 'Enter: open it' : 'it has no page of its own; Enter opens nothing') : 'Enter: what is this?'}</div>`;
  p.classList.add('on');
}
function enter() {
  const i = Gx.sel >= 0 ? Gx.sel : Gx.focus; if (i < 0) return;
  const n = Gx.g.nodes[i], p = Gx.el.querySelector('.gph-sel .ans');
  if (!n.ref) {
    // a generated node answers: what it is, and where the nearest real thing is
    const r = nearestReal(i), rn = r >= 0 ? Gx.g.nodes[r] : null;
    p.innerHTML = `Generated: grown in the ${esc(Gx.g.clusters[n.cluster].name)} territory so the archive can be asked at ${Gx.g.nodes.length.toLocaleString('en-GB')} things. No one wrote it; it opens nothing.${rn ? ` Nearest real record: <b>${esc(rn.label)}</b>. Enter again to go there.` : ''}`;
    p.classList.add('said');
    if (rn) Gx.next = r;
    return;
  }
  const page = pageOf(n);
  if (!page) { p.textContent = `${n.type === 'motif' ? 'A motif' : 'A ' + n.type} is a real record with no page of its own; its relations are the page.`; p.classList.add('said'); return; }
  fall(i, page);
}
// leave by falling into a page: the mark grows to the window in the destination's light, in eight steps
function fall(i, page) {
  const n = Gx.g.nodes[i], [x, y] = project(n.x, n.y), route = page.slice(1).split('/')[0], sub = page.split('/').slice(1).join('/');
  const dest = lightOf(positionFor(route, sub)).ground.hex, W = Gx.el.clientWidth, H = Gx.el.clientHeight;
  const v = document.createElement('div'); v.className = 'gph-veil'; Gx.el.appendChild(v); Gx.veil = v;
  Object.assign(Gx.cam, { tx: n.x, ty: n.y, ts: Gx.cam.s * 6, k: 0.12 });
  const anim = v.animate([{ left: x - 4 + 'px', top: y - 4 + 'px', width: '8px', height: '8px', background: inkFor(n.provenance) }, { left: '0px', top: '0px', width: W + 'px', height: H + 'px', background: dest }],
    { duration: reduce() ? 1 : 560, easing: 'steps(8, end)', fill: 'forwards' });
  Gx.falling = anim;
  anim.finished.then(() => { Gx && (Gx.falling = null); navigate(page); }).catch(() => {});
}
function bind() {
  const cv = Gx.el.querySelector('canvas.ov');
  cv.addEventListener('pointerdown', e => { Gx.drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }; cv.setPointerCapture(e.pointerId); Gx.cam.tx = null; clearTimeout(Gx.pullT); });
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect();
    if (Gx.drag) { const s = Gx.cam.s * 0.92 * cv.height / 2; const dx = (e.clientX - Gx.drag.x) / s, dy = (e.clientY - Gx.drag.y) / s; Gx.cam.x -= dx; Gx.cam.y -= dy; Gx.cam.vx = -dx; Gx.cam.vy = -dy; Gx.drag.x = e.clientX; Gx.drag.y = e.clientY; return; }
    const i = pick(e.clientX - r.left, e.clientY - r.top), tip = Gx.el.querySelector('.gph-tip');
    Gx.hover = i; cv.style.cursor = i >= 0 ? 'pointer' : 'grab';
    if (i < 0) { tip.style.display = 'none'; return; }
    const n = Gx.g.nodes[i], deg = Gx.T.adjOffsets[i + 1] - Gx.T.adjOffsets[i];
    tip.style.display = 'block'; tip.style.transform = `translate(${Math.min(r.width - 380, e.clientX - r.left + 14)}px,${e.clientY - r.top + 14}px)`;
    tip.innerHTML = `<span class="lab">${esc(n.type)} · ${esc(provName(n.provenance))} · ${n.year} · ${deg} relations · ${n.ref ? 'real' : 'generated'}</span><br>${esc(n.label)}`;
  });
  cv.addEventListener('pointerup', e => {
    const d = Gx.drag; Gx.drag = null;
    if (d && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4) { const r = cv.getBoundingClientRect(); select(pick(e.clientX - r.left, e.clientY - r.top)); }
  });
  cv.addEventListener('pointerleave', () => { Gx.hover = -1; Gx.el.querySelector('.gph-tip').style.display = 'none'; });
  cv.addEventListener('dblclick', e => { const r = cv.getBoundingClientRect(); const i = pick(e.clientX - r.left, e.clientY - r.top); if (i >= 0) { select(i); const n = Gx.g.nodes[i]; Object.assign(Gx.cam, { tx: n.x, ty: n.y, ts: Math.max(Gx.cam.s, 5) }); } });
  cv.addEventListener('wheel', e => {
    e.preventDefault(); const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    clearTimeout(Gx.pullT);
    const [wx, wy] = unproject(px, py); const k = Math.exp(-e.deltaY * 0.0015);
    Gx.cam.s = Math.max(0.6, Math.min(40, Gx.cam.s * k)); Gx.cam.tx = null;
    const [nx, ny] = unproject(px, py); Gx.cam.x += wx - nx; Gx.cam.y += wy - ny;
  }, { passive: false });
  const kh = e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'a') Gx.atmos = !Gx.atmos;
    if (k === 'm') toggleAmbient();
    if (k === 'f') { Gx.focus = -1; select(-1); Object.assign(Gx.cam, { tx: 0, ty: 0, ts: 1, k: 0.08 }); }
    if (k === 'enter') {
      if (Gx.next != null) { const r = Gx.next; Gx.next = null; select(r); const n = Gx.g.nodes[r]; Object.assign(Gx.cam, { tx: n.x, ty: n.y, ts: Math.max(Gx.cam.s, 6), k: 0.08 }); }
      else enter();
      e.preventDefault();
    }
    if (k === 'escape') {
      if (Gx.falling) { Gx.falling.cancel(); Gx.falling = null; Gx.veil && Gx.veil.remove(); Gx.cam.tx = null; }
      else if (Gx.ambient) toggleAmbient(false); else select(-1);
    }
  };
  addEventListener('keydown', kh); Gx.offs.push(() => removeEventListener('keydown', kh));
}
