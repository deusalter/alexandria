// Lucubration — the Knowledge Graph: the open night, the one people leave running. Round two.
// The whole archive under one lamp. What has a page behind it is a star with a cross of light (a real record);
// what was grown around the corpus is a plain grain with no cross. No haze anywhere: between far and near the
// night is drawn as bundles (one per pair of fields, as thick as the relations between them); single rays only
// when both ends are in sight, or for the thing under the lamp. A held hub shows at most forty rays, grouped by
// kind and destination; the rest are listed. You arrive on the thing you were reading and the camera pulls back;
// you leave by falling into a page.
import { A, h, $, $$, fmt, seal, afterglow, clamp, lerp, AGENTS, bus, esc } from './core.js';

const Q = new URLSearchParams(location.search);
const N_NODES = clamp(+Q.get('n') || 5000, 500, 12000);
let R, cv, lab, gl, lctx, W, H, dpr, G, T;
const cam = { x: 0, y: 0, k: .3, tx: 0, ty: 0, tk: .3 };
const S = { lamp: [0, 0], mouse: null, sel: -1, hover: -1, ambient: false, walk: null, fps: 0, shown: [], cap: 0, fromRef: null, falling: false };
const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
const SCALE = 1000, MAXRAYS = 40;
const ZK = { far: .3, mid: .85, near: 2.2 };   // multiplied by the fit scale
let FIT = .42, SX = 1;

const graph = {
  id: 'graph', pos: [0, -1], title: 'Knowledge graph',
  build(el) {
    R = el;
    cv = h('canvas', { class: 'gr-cv' }); lab = h('canvas', { class: 'gr-cv gr-lab', tabindex: '0' });
    el.append(cv, lab,
      h('div', { class: 'gr-key' },
        h('div', { class: 'sc' }, 'the knowledge graph'), h('div', { class: 'title' }, 'The open night'),
        h('p', { class: 'gr-intro v-book' }, `${N_NODES.toLocaleString('en-GB')} things in her archive, under one lamp. Leave it running: the lamp walks the real rays by itself and now and then reads one out.`),
        h('div', { class: 'gr-legend' },
          kr(`<svg width="22" height="22" viewBox="-11 -11 22 22"><path d="M-10 0H10M0 -10V10" stroke="#E9A95B" stroke-width=".9" opacity=".8"/><circle r="2.6" fill="#F3D9B0"/></svg>`, 'a star with a cross: a real record, with a page behind it'),
          kr(`<svg width="22" height="22" viewBox="-11 -11 22 22"><circle r="1.8" fill="#8E8676"/></svg>`, 'a plain grain: grown around the archive, nothing behind it'),
          kr(`<span class="c-ines">${seal('human', 1, 14)}</span>`, 'hers: fires, coloured by their age'),
          kr(`<span class="c-claude">${seal('claude', .7, 14)}</span><span class="c-codex">${seal('codex', .8, 14)}</span><span class="c-anti">${seal('antigravity', .7, 14)}</span>`, 'the agents’: moon · slit · phosphor'),
          kr('<svg width="40" height="14"><path d="M1 7 Q20 1 39 7" stroke="#D3CAB7" stroke-opacity=".5" stroke-width="5" fill="none"/></svg>', 'a bundle: all the rays between two fields; thickness is their number')),
        h('p', { class: 'gr-rule' }, h('span', { class: 'sc' }, 'honesty rule'), h('span', { class: 'v-book' }, ' Every point and every ray you see is in the archive; only the crossed stars have a page behind them, and nothing here is mist.')),
        h('div', { class: 'gr-keys sc' }, h('span', { class: 'k' }, 'drag'), ' pan · ', h('span', { class: 'k' }, 'wheel'), ' zoom · ', h('span', { class: 'k' }, 'click'), ' hold the lamp to a thing · ', h('span', { class: 'k' }, 'enter'), ' fall into its page · ', h('span', { class: 'k' }, 'A'), ' leave it running')),
      h('div', { class: 'gr-info' }), h('div', { class: 'gr-zoom sc' }), h('div', { class: 'gr-walk' }), h('div', { class: 'gr-cap' }));
    init();
  },
  enter(o) {
    resize();
    // enter from where you were: open on the thing just being read, close, then pull back
    const ref = o.from || window.LUC?.lastRef;
    if (Q.get('focus') && !S.urlDone) { S.urlDone = true; focusRef(Q.get('focus'), ZK.near * FIT, true); }
    else if (ref && ref !== S.fromRef) { S.fromRef = ref; const i = nodeFor(ref); if (i >= 0) { select(i); cam.x = cam.tx; cam.y = cam.ty; cam.k = cam.tk = ZK.near * FIT * 1.6; setTimeout(() => { cam.tk = ZK.mid * FIT; }, 420); } }
    if (o.ambient || (Q.get('ambient') === '1' && !S.ambDone)) { S.ambDone = true; setAmbient(true); }
    R.style.opacity = ''; S.falling = false;
  },
  leave() { if (S.ambient) setAmbient(false); },
  lights(W, H) { return [{ x: S.lamp[0] || W / 2, y: S.lamp[1] || H / 2, rx: lampR() * 1.9, ry: lampR() * 1.9, i: .6, kind: 'lamp' }]; },
  resize() { resize(); },
  onKey(e, typing) {
    if (typing) return false;
    if (e.key === 'a' || e.key === 'A') { setAmbient(!S.ambient); return true; }
    if (e.key === 'Enter') { enterNode(S.sel >= 0 ? S.sel : S.hover); return true; }
    if (e.key === 'Escape') { if (S.ambient) { setAmbient(false); return true; } if (S.sel >= 0) { select(-1); return true; } }
    if (e.key === '+' || e.key === '=') { cam.tk *= 1.4; return true; }
    if (e.key === '-') { cam.tk /= 1.4; return true; }
    return false;
  }
};
export default graph;
const kr = (sym, txt) => h('div', { class: 'gr-kr' }, h('span', { class: 'gr-sym', html: sym }), h('span', { class: 'sc' }, txt));
const lampR = () => 150 + 110 * clamp(cam.k / FIT * .42, .3, 2);

/* ------------------------------------------------------------------ */
const VS_N = `#version 300 es
in vec2 aPos; in float aProv; in float aType; in float aYear; in float aW; in float aReal;
uniform vec4 uCam; uniform vec2 uRes; uniform vec2 uLamp; uniform float uLampR; uniform float uSel; uniform float uHover; uniform float uZ; uniform float uFar; uniform float uBig; uniform float uDpr;
out float vProv; out float vI; out vec2 vL; out float vType; out float vSel; out float vYear; out float vReal; out float vId; out float vFar;
void main(){
  vec2 s = (aPos - uCam.xy) * uCam.z + uRes*.5;
  gl_Position = vec4(s.x/uRes.x*2.-1., 1.-s.y/uRes.y*2., 0., 1.);
  float zoom = clamp(pow(uZ, .55), .55, 3.2);
  float sz = (aReal > .5 ? (5. + 9.*aW) : (2.2 + 3.2*aW)) * zoom;
  float id = float(gl_VertexID);
  vSel = (id == uSel) ? 1. : (id == uHover ? .6 : 0.);
  if (vSel > 0.) sz += 8.;
  // far off, a record is seen by the light it gives: her flame, the moon, the slit, the phosphor. The book's own things
  // give none, so a field the book alone fills stays dark until the lamp comes.
  float farSz = aProv < .5 ? sz : aProv < 1.5 ? 20. : aProv < 2.5 ? 34. : aProv < 3.5 ? 46. : 24.;
  sz = mix(sz, max(sz, farSz * uBig), uFar);
  gl_PointSize = sz * uDpr;   // sizes are in CSS px: a record looks the same on a dense display
  vId = id; vFar = uFar;
  vec2 d = s - uLamp; float dist = length(d);
  vI = 1. / pow(1. + (dist*dist)/(uLampR*uLampR), 1.5);
  vL = normalize(vec3(-d, uLampR*.55)).xy;
  vProv = aProv; vType = aType; vYear = aYear; vReal = aReal;
}`;
const FS_N = `#version 300 es
precision highp float;
in float vProv; in float vI; in vec2 vL; in float vType; in float vSel; in float vYear; in float vReal; in float vId; in float vFar;
uniform float uDay; uniform vec3 uFlame; uniform vec3 uClaude; uniform vec3 uCodex; uniform vec3 uAnti; uniform vec3 uBook;
out vec4 o;
void main(){
  vec2 c = gl_PointCoord*2.-1.; c.y = -c.y; float r = length(c);
  vec3 col; float a = 0.;
  float lit = clamp(vI*1.3, 0., 1.);
  if (vProv < .5) col = mix(uBook*.35, uBook*1.15, lit);
  else if (vProv < 1.5) { float age = clamp((2026. - vYear) / 15., 0., 1.); col = mix(vec3(1., .86, .66), vec3(.80, .30, .10), pow(age, .8)); }
  else col = vProv < 2.5 ? uClaude : vProv < 3.5 ? uCodex : uAnti;
  if (vReal > .5) {
    // a real record: a star, a bright core and a thin cross of light (the diffraction of a lamp in a lens)
    float core = smoothstep(.34, .18, r);
    float spikes = (smoothstep(.10, .0, abs(c.x)) + smoothstep(.10, .0, abs(c.y))) * smoothstep(1., .2, r) * .75;
    float glow = exp(-r*r*9.) * .35;
    a = max(core, max(spikes, glow));
    if (vProv < .5) a *= .45 + .55 * lit;               // printed things are seen by the lamp, but a star is always a star
    col = mix(col, vec3(1.), core * .35 * (1. - vFar * .7)); a *= 1. - vFar * .35;
  } else {
    // grown, not recorded: a plain grain, no cross, dimmer, never brighter than the lamp makes it
    float g = smoothstep(.9, .45, r);
    a = g * (1. - vFar * .45) * (vProv < .5 ? .10 + .65 * lit : vProv < 1.5 ? .55 : .35 + .35 * lit);
  }
  if (vFar > .01 && vProv > .5 && vSel <= 0.) {
    // the far light of one record, by its kind; the size of a field's light is the number of its records
    float fa = 0.; vec3 fc = col;
    if (vProv < 1.5) { fa = .03 * exp(-r*r*4.) + .13 * exp(-r*r*30.); fc = mix(col, uFlame, .55); }                                   // her flame
    else if (vProv < 2.5) { fa = .40 * smoothstep(.22, .16, r) + .06 * exp(-r*r*6.); fc = col * 1.12; }   // moon: a disc and its corona
    else if (vProv < 3.5) {                                                                                 // slit: a hard bar with its spectrum
      float ax = smoothstep(.95, .7, abs(c.x));
      float bar = smoothstep(.07, .03, abs(c.y)) * ax, up = smoothstep(.05, .0, abs(c.y - .11)) * ax, dn = smoothstep(.05, .0, abs(c.y + .11)) * ax;
      fa = max(bar * .55, max(up, dn) * .40); fc = bar > max(up, dn) ? mix(col, vec3(1.), .4) : (up > dn ? vec3(1., .45, .35) : vec3(.40, .58, 1.));
    } else {                                                                                                // phosphor: grains that hold their light
      vec2 cell = floor((c * .5 + .5) * 4.); vec2 f = fract((c * .5 + .5) * 4.) - .5;
      float hsh = fract(sin(dot(cell, vec2(12.9898, 78.233)) + vId * .618) * 43758.5453);
      fa = step(.55, hsh) * smoothstep(.30, .12, length(f)) * smoothstep(1., .7, r) * .6; fc = col * 1.15;
    }
    if (fa > a * (1. - vFar)) { col = mix(col, fc, vFar); }
    a = mix(a, max(a, fa), vFar);
  }
  if (uDay > .5) { col = vProv < .5 ? vec3(.25,.22,.18) : col * .55; }
  if (vSel > 0.) { float ring = smoothstep(.07,.0,abs(r-.9)); col = mix(col, uFlame, ring); a = max(a, ring*vSel); }
  if (a < .01) discard;
  o = vec4(col, a);
}`;
const VS_E = `#version 300 es
in vec2 aPos; in vec2 aOther; in float aKind; in float aProv; in float aConf; in float aT; in float aLen; in float aHot;
uniform vec4 uCam; uniform vec2 uRes; uniform vec2 uLamp; uniform float uLampR; uniform float uShowAll; uniform vec2 uOff;
out float vProv; out float vConf; out float vT; out float vLen; out float vI; out float vHot; out float vKind; out float vVis;
void main(){
  vec2 s = (aPos - uCam.xy) * uCam.z + uRes*.5, so = (aOther - uCam.xy) * uCam.z + uRes*.5;
  gl_Position = vec4((s.x+uOff.x)/uRes.x*2.-1., 1.-(s.y+uOff.y)/uRes.y*2., 0., 1.);
  float dist = length(s - uLamp);
  vI = 1. / pow(1. + dist*dist/(uLampR*uLampR*1.4), 1.5);
  // an individual ray only when both its ends are in sight (or it belongs to the thing under the lamp)
  bool inA = all(greaterThan(s, vec2(0.))) && all(lessThan(s, uRes)), inB = all(greaterThan(so, vec2(0.))) && all(lessThan(so, uRes));
  vVis = aHot > .5 ? 1. : (inA && inB ? uShowAll : 0.);
  vProv = aProv; vConf = aConf; vT = aT; vLen = aLen * uCam.z; vHot = aHot; vKind = aKind;
}`;
const FS_E = `#version 300 es
precision highp float;
in float vProv; in float vConf; in float vT; in float vLen; in float vI; in float vHot; in float vKind; in float vVis;
uniform float uDay; uniform float uBase; uniform vec3 uFlame; uniform vec3 uBook; uniform vec3 uClaude; uniform vec3 uCodex; uniform vec3 uAnti;
out vec4 o;
void main(){
  if (vVis < .01) discard;
  bool inferred = vKind > 6.5 && vKind < 7.5;
  vec3 col = vProv < .5 ? uBook : vProv < 1.5 ? uFlame : vProv < 2.5 ? uClaude : vProv < 3.5 ? uCodex : uAnti;
  if (inferred) { float ph = fract(vT * vLen / 9.); if (ph > vConf) discard; }   // dash fill = confidence
  float a = (uBase + vI * .30) * vVis + vHot * .8;
  o = vec4(uDay > .5 ? col * .5 : col, a);
}`;

function prog(vs, fs) {
  const mk = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.warn(gl.getProgramInfoLog(p));
  const cache = {}; p.u = n => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n))); return p;
}
function attr(p, vao, name, data, size) {
  gl.bindVertexArray(vao); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const l = gl.getAttribLocation(p, name); if (l < 0) return b; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); return b;
}
const hex3 = c => { c = c.trim(); const n = parseInt(c.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

let PN, PE, vaoN, vaoE, hotBuf, hot, nE, adj, bundles = [], bundleMax = 1;
function init() {
  gl = cv.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: false });
  lctx = lab.getContext('2d');
  G = A.makeGraph({ nodes: N_NODES, seed: 1 });
  T = A.graphToTyped(G);
  const n = G.nodes.length;
  resize();
  FIT = H * .9 / 2000 / ZK.far;   // so that ZK.far fits the whole night top to bottom
  const kf = ZK.far * FIT; SX = clamp((W - 380) / (1.9 * SCALE * kf), 1, 2.4);
  G.clusters.forEach(c => { c.sx = c.x * SX; });
  const pos = new Float32Array(n * 2), prov = new Float32Array(n), type = new Float32Array(n), year = new Float32Array(n), w = new Float32Array(n), real = new Float32Array(n);
  G.nodes.forEach((d, i) => { const c = G.clusters[d.cluster]; pos[i * 2] = (d.x - c.x + c.sx) * SCALE; pos[i * 2 + 1] = d.y * SCALE; prov[i] = PROV.indexOf(d.provenance); type[i] = TYPES.indexOf(d.type); year[i] = d.year; w[i] = d.weight; real[i] = d.ref ? 1 : 0; });
  S.pos = pos;
  PN = prog(VS_N, FS_N); vaoN = gl.createVertexArray();
  attr(PN, vaoN, 'aPos', pos, 2); attr(PN, vaoN, 'aProv', prov, 1); attr(PN, vaoN, 'aType', type, 1); attr(PN, vaoN, 'aYear', year, 1); attr(PN, vaoN, 'aW', w, 1); attr(PN, vaoN, 'aReal', real, 1);
  nE = G.edges.length;
  const ep = new Float32Array(nE * 4), eo = new Float32Array(nE * 4), ek = new Float32Array(nE * 2), epv = new Float32Array(nE * 2), ec = new Float32Array(nE * 2), et = new Float32Array(nE * 2), el = new Float32Array(nE * 2);
  hot = new Float32Array(nE * 2);
  const pair = new Map();
  G.edges.forEach((e, i) => {
    const a = e.source, b = e.target;
    ep.set([pos[a * 2], pos[a * 2 + 1], pos[b * 2], pos[b * 2 + 1]], i * 4);
    eo.set([pos[b * 2], pos[b * 2 + 1], pos[a * 2], pos[a * 2 + 1]], i * 4);
    const k = G.edgeKinds.indexOf(e.kind), p = PROV.indexOf(e.provenance), L = Math.hypot(pos[a * 2] - pos[b * 2], pos[a * 2 + 1] - pos[b * 2 + 1]);
    ek[i * 2] = ek[i * 2 + 1] = k; epv[i * 2] = epv[i * 2 + 1] = p; ec[i * 2] = ec[i * 2 + 1] = e.confidence; et[i * 2] = 0; et[i * 2 + 1] = 1; el[i * 2] = el[i * 2 + 1] = L;
    // aggregate: one bundle per pair of clusters
    const ca = G.nodes[a].cluster, cb = G.nodes[b].cluster;
    if (ca !== cb) { const key = ca < cb ? ca + ':' + cb : cb + ':' + ca; const o = pair.get(key) || { a: Math.min(ca, cb), b: Math.max(ca, cb), n: 0, her: 0 }; o.n++; if (e.provenance === 'human') o.her++; pair.set(key, o); }
  });
  G.clusters.forEach(c => { c.her = 0; c.ag = 0; }); G.nodes.forEach(d => { const c = G.clusters[d.cluster]; if (d.provenance === 'human') c.her++; else if (d.provenance !== 'book') c.ag++; });
  bundles = [...pair.values()].sort((x, y) => y.n - x.n); bundleMax = bundles.length ? bundles[0].n : 1;
  PE = prog(VS_E, FS_E); vaoE = gl.createVertexArray();
  attr(PE, vaoE, 'aPos', ep, 2); attr(PE, vaoE, 'aOther', eo, 2); attr(PE, vaoE, 'aKind', ek, 1); attr(PE, vaoE, 'aProv', epv, 1); attr(PE, vaoE, 'aConf', ec, 1); attr(PE, vaoE, 'aT', et, 1); attr(PE, vaoE, 'aLen', el, 1);
  hotBuf = attr(PE, vaoE, 'aHot', hot, 1);
  adj = i => { const out = []; for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) out.push([T.adjNeighbors[k], T.adjEdges[k]]); return out; };
  cam.x = cam.tx = 0; cam.y = cam.ty = 0;
  let drag = null, moved = 0;
  lab.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY, cam.tx, cam.ty]; moved = 0; lab.setPointerCapture(e.pointerId); if (S.ambient) setAmbient(false); });
  lab.addEventListener('pointermove', e => {
    S.mouse = [e.clientX, e.clientY];
    if (drag) { const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; moved += Math.abs(dx) + Math.abs(dy); cam.tx = drag[2] - dx / cam.k; cam.ty = drag[3] - dy / cam.k; cam.x = cam.tx; cam.y = cam.ty; }
    else { const i = pick(e.clientX, e.clientY); if (i !== S.hover) { S.hover = i; lab.style.cursor = i >= 0 ? 'pointer' : 'grab'; if (S.sel < 0) setHot(i, false); } }
  });
  lab.addEventListener('pointerup', e => { if (drag && moved < 5) { select(pick(e.clientX, e.clientY)); } drag = null; });
  lab.addEventListener('dblclick', e => { const i = pick(e.clientX, e.clientY); if (i >= 0) enterNode(i); });
  lab.addEventListener('pointerleave', () => { S.mouse = null; S.hover = -1; if (S.sel < 0) setHot(-1); });
  lab.addEventListener('wheel', e => { e.preventDefault(); const f = Math.exp(-e.deltaY * .0016); const nk = clamp(cam.tk * f, .1, 9);
    const wx = (e.clientX - W / 2) / cam.k + cam.x, wy = (e.clientY - H / 2) / cam.k + cam.y; cam.tk = nk; cam.tx = wx - (e.clientX - W / 2) / nk; cam.ty = wy - (e.clientY - H / 2) / nk; }, { passive: false });
  const z = ZK[Q.get('zoom')] ?? ZK.far;
  cam.x = cam.tx = -170 / kf;   // the night to the right of the key
  cam.k = cam.tk = z * FIT;
  if (Q.get('hud') === '0') {   // embedded by the shell: no key, so the night stands in the middle of its frame
    document.body.classList.add('nohud');
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < n; i++) { const x = pos[i * 2], y = pos[i * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    cam.x = cam.tx = (x0 + x1) / 2; cam.y = cam.ty = (y0 + y1) / 2;
  }
  requestAnimationFrame(frame);
}

function resize() { if (!cv) return; dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; for (const c of [cv, lab]) { c.width = W * dpr; c.height = H * dpr; } }
function toScreen(i) { return [(S.pos[i * 2] - cam.x) * cam.k + W / 2, (S.pos[i * 2 + 1] - cam.y) * cam.k + H / 2]; }
function pick(x, y) { let best = -1, bd = 12; for (let i = 0; i < G.nodes.length; i++) { const sx = (S.pos[i * 2] - cam.x) * cam.k + W / 2; if (Math.abs(sx - x) > 12) continue; const sy = (S.pos[i * 2 + 1] - cam.y) * cam.k + H / 2; const d = Math.hypot(sx - x, sy - y) - (G.nodes[i].ref ? 3 : 0); if (d < bd) { bd = d; best = i; } } return best; }

// the node for a corpus id: itself, or the text/chapter/manuscript that contains it
function nodeFor(ref) {
  if (!ref) return -1;
  let i = G.nodes.findIndex(d => d.ref === ref || d.id === ref); if (i >= 0) return i;
  const e = A.entry(ref); const up = e?.parent?.id || (ref.includes(':') ? ref.split(':')[0] : ref.includes('/') ? ref.split('/')[0] : null);
  return up && up !== ref ? nodeFor(up) : -1;
}
function focusRef(ref, k, instant) { const i = nodeFor(ref); if (i < 0) return; select(i); if (k) cam.tk = k; if (instant) { cam.x = cam.tx; cam.y = cam.ty; cam.k = cam.tk; } }

function setHot(i, sel) {
  hot.fill(0);
  if (i >= 0) { const list = sel ? S.shown : adj(i).slice(0, 60).map(([, e]) => e); for (const e of list) hot[e * 2] = hot[e * 2 + 1] = 1; }
  gl.bindBuffer(gl.ARRAY_BUFFER, hotBuf); gl.bufferData(gl.ARRAY_BUFFER, hot, gl.DYNAMIC_DRAW);
}

// a hub stays readable: at most forty rays, taken in turn from each (kind, destination field) group; the rest listed
function chooseRays(i) {
  const groups = new Map();
  for (const [j, e] of adj(i)) { const k = G.edges[e].kind + '→' + G.clusters[G.nodes[j].cluster].name; (groups.get(k) || groups.set(k, []).get(k)).push([j, e]); }
  for (const g of groups.values()) g.sort((a, b) => (G.nodes[b[0]].ref ? 1 : 0) - (G.nodes[a[0]].ref ? 1 : 0) || G.nodes[b[0]].weight - G.nodes[a[0]].weight);
  const gs = [...groups.entries()].sort((a, b) => b[1].length - a[1].length), shown = [];
  for (let round = 0; shown.length < MAXRAYS; round++) { let any = false; for (const [, g] of gs) { if (g[round] && shown.length < MAXRAYS) { shown.push(g[round][1]); any = true; } } if (!any) break; }
  const shownSet = new Set(shown), rest = gs.map(([k, g]) => [k, g.filter(([, e]) => !shownSet.has(e)).length]).filter(([, n]) => n > 0);
  return { shown, rest, groups: gs.length };
}

function select(i) {
  S.sel = i;
  const info = $('.gr-info', R); info.innerHTML = '';
  if (i < 0) { S.shown = []; setHot(S.hover, false); info.classList.remove('on'); return; }
  const d = G.nodes[i], p = d.provenance, ag = AGENTS[p];
  const { shown, rest, groups } = chooseRays(i); S.shown = shown; setHot(i, true);
  info.classList.add('on');
  info.append(
    h('div', { class: 'sc' }, h('span', { class: p === 'human' ? 'c-ines' : p === 'book' ? 'c-book' : 'c-' + ag.cls, html: seal(p, .75, 12) }), ` ${d.type} · ${p === 'human' ? 'hers' : p === 'book' ? 'the book' : ag.name} · ${d.year} · ${G.clusters[d.cluster].name}`),
    h('div', { class: 'gr-it ' + (p === 'human' ? 'v-ines' : p === 'book' ? 'v-book' : 'v-' + ag.cls) }, d.label),
    h('div', { class: 'sc gr-real ' + (d.ref ? 'is-real' : '') }, d.ref ? '✦ a real record · ' + d.ref : 'a grown grain: made around the archive, no page behind it'),
    h('div', { class: 'sc gr-rays' }, `${d.degree} rays in ${groups} groups · ${shown.length} drawn`),
    rest.length ? h('ul', { class: 'gr-rest' }, rest.slice(0, 9).map(([k, n]) => h('li', {}, h('span', { class: 'num' }, n), ' more ', k.replace('→', ' → '))), rest.length > 9 ? h('li', {}, `and ${rest.slice(9).reduce((s, [, n]) => s + n, 0)} in ${rest.length - 9} smaller groups`) : '') : '',
    h('button', { class: 'sc gr-go', onclick: () => enterNode(i) }, d.ref ? 'fall into its page ' : 'what is behind it? ', h('span', { class: 'k' }, 'enter')));
  cam.tx = S.pos[i * 2]; cam.ty = S.pos[i * 2 + 1];
}

// where a real record lives in the other regions
function routeFor(ref) {
  const e = A.entry(ref); if (!e) return null;
  if (e.type === 'block' || e.type === 'text') return ['reader', { text: e.type === 'text' ? ref : e.parent.id, block: ref }];
  if (e.type === 'work' && e.item.anchorTexts?.length) return ['reader', { text: e.item.anchorTexts[0] }];
  if (e.type === 'chapter' && (e.item.text || e.item.opening)) return ['studio', { ch: ref, nofocus: true }];
  if (e.type === 'memory') return ['human-memory', { id: ref }];
  if (e.type === 'discovery') return ['discovery', { id: ref }];
  if (e.type === 'hypothesis') return ['agent-memory', { agent: e.item.agent }];
  if (e.type === 'work') return ['library', { id: ref }];
  if (e.type === 'annotation' && e.item.target) return routeFor(e.item.target);
  return null;
}
// Enter on a node: a real record falls into its page; a grown one answers, and offers the nearest real thing
function enterNode(i) {
  if (i < 0 || S.falling) return;
  const d = G.nodes[i];
  const r = d.ref && routeFor(d.ref);
  if (r) { fall(i, () => bus.emit('go', { route: r[0], opts: { ...r[1], fall: true } })); return; }
  const near = adj(i).map(([j]) => j).find(j => G.nodes[j].ref && routeFor(G.nodes[j].ref));
  if (S.sel !== i) select(i);
  const info = $('.gr-info', R);
  $$('.gr-ans', info).forEach(x => x.remove());
  info.append(h('div', { class: 'gr-ans v-book' }, d.ref ? `This one is real (${d.ref}) but has no page of its own in the prototype.` : `Nothing is behind this one: it was grown around the archive so the night has its true density, and it has no page to fall into.`,
    near != null ? h('button', { class: 'sc gr-go', onclick: () => { select(near); setTimeout(() => enterNode(near), 500); } }, `the nearest real record is “${G.nodes[near].label.slice(0, 48)}” → go there`) : ''));
}
// leaving: the camera falls toward the star until the page takes its place
function fall(i, then) {
  S.falling = true; if (S.ambient) setAmbient(false);
  cam.tx = S.pos[i * 2]; cam.ty = S.pos[i * 2 + 1];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { then(); return; }
  cam.tk = cam.k * 9;
  R.animate([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(3px)' }], { duration: 380, easing: 'cubic-bezier(.6,0,.9,.4)', fill: 'forwards' }).finished.then(a => { then(); setTimeout(() => R.getAnimations().forEach(x => x.cancel()), 600); });
}

function setAmbient(on) {
  S.ambient = on; document.body.classList.toggle('ambient', on);
  if (on) { S.walk = { from: S.sel >= 0 ? S.sel : G.nodes.findIndex(d => d.ref), to: -1, t: 1, log: [], said: 0 }; select(-1); cam.tk = Math.max(cam.tk, ZK.mid * FIT * 1.1); }
  else { $('.gr-walk', R).innerHTML = ''; $('.gr-cap', R).classList.remove('on'); }
}
// a real quotation from a real record, for the ambient captions
function quoteOf(ref) {
  let t = ''; try { t = A.textOf(ref) || ''; } catch (e) { }
  t = t.replace(/\s+/g, ' ').trim(); if (!t) return null;
  const m = t.match(/^(.{40,170}?[.;:!?])(\s|$)/); const q = m ? m[1] : t.slice(0, 150) + (t.length > 150 ? '…' : '');
  return { q, who: A.label(ref) || ref, date: A.dateOf ? A.dateOf(ref) : null };
}
function stepWalk(dt, now) {
  const w = S.walk; w.t += dt / 2600;
  if (w.t >= 1) {
    if (w.to >= 0) w.from = w.to;
    const ns = adj(w.from).filter(([j]) => !w.log.slice(-8).includes(j));
    const pickFrom = ns.length ? ns : adj(w.from);
    pickFrom.sort((a, b) => (G.nodes[b[0]].ref ? 1 : 0) - (G.nodes[a[0]].ref ? 1 : 0) + (Math.random() - .5) * 1.4);
    const nx = pickFrom.length ? pickFrom[0] : [G.nodes.findIndex(d => d.ref), -1];
    w.to = nx[0]; w.edge = nx[1]; w.t = 0; w.log.push(w.from); if (w.log.length > 40) w.log.shift();
    hot.fill(0); if (w.edge >= 0) { hot[w.edge * 2] = hot[w.edge * 2 + 1] = 1; } gl.bindBuffer(gl.ARRAY_BUFFER, hotBuf); gl.bufferData(gl.ARRAY_BUFFER, hot, gl.DYNAMIC_DRAW);
    const el = $('.gr-walk', R); const a = G.nodes[w.from], b = G.nodes[w.to], k = w.edge >= 0 ? G.edges[w.edge].kind : '';
    el.innerHTML = `<span class="sc">the lamp walks a ray</span><span class="v-book">${esc(a.label.slice(0, 60))}</span><span class="sc">${esc(k)}</span><span class="v-book">${esc(b.label.slice(0, 60))}</span>`;
    // now and then, when it stands on a real record, it reads a line of it out
    const real = G.nodes[w.from].ref;
    if (real && now - w.said > 9000) { const q = quoteOf(real); if (q) { w.said = now; const c = $('.gr-cap', R); c.innerHTML = `<p class="v-book">“${esc(q.q)}”</p><div class="sc">${esc(q.who)}${q.date ? ' · ' + esc(fmt(q.date)) : ''} · a real record</div>`; c.classList.add('on'); clearTimeout(S.capT); S.capT = setTimeout(() => c.classList.remove('on'), 6500); } }
  }
  const e = w.t * w.t * (3 - 2 * w.t);
  const x = lerp(S.pos[w.from * 2], S.pos[w.to * 2], e), y = lerp(S.pos[w.from * 2 + 1], S.pos[w.to * 2 + 1], e);
  cam.tx = lerp(cam.tx, x, .012); cam.ty = lerp(cam.ty, y, .012);
  return [(x - cam.x) * cam.k + W / 2, (y - cam.y) * cam.k + H / 2];
}

let last = performance.now(), frames = 0, fpsT = performance.now(), lightT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!R.classList.contains('on')) return;
  const dt = Math.min(64, now - last); last = now;
  frames++; if (now - fpsT > 1000) { S.fps = frames; frames = 0; fpsT = now; }
  cam.k = lerp(cam.k, cam.tk, S.falling ? .09 : .14); cam.x = lerp(cam.x, cam.tx, .1); cam.y = lerp(cam.y, cam.ty, .1);
  let lampTarget;
  if (S.ambient) lampTarget = stepWalk(dt, now);
  else if (S.sel >= 0) lampTarget = toScreen(S.sel);
  else if (S.mouse) lampTarget = S.mouse;
  else { const t = now / 9000; lampTarget = [W / 2 + Math.cos(t) * W * .12, H / 2 + Math.sin(t * 1.3) * H * .1]; }
  S.lamp = [lerp(S.lamp[0] || lampTarget[0], lampTarget[0], .12), lerp(S.lamp[1] || lampTarget[1], lampTarget[1], .12)];
  if (now - lightT > 50) { lightT = now; bus.emit('relight-now'); }   // the plate's own lamp follows the graph's
  const day = document.body.classList.contains('day') ? 1 : 0;
  const lr = lampR();
  const css = getComputedStyle(document.body), C = n => hex3(css.getPropertyValue(n));
  gl.viewport(0, 0, cv.width, cv.height);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  const camU = [cam.x, cam.y, cam.k * dpr, 0], res = [W * dpr, H * dpr], lamp = [S.lamp[0] * dpr, S.lamp[1] * dpr];
  const kk0 = cam.k / FIT, farU = clamp((ZK.mid * .8 - kk0) / (ZK.mid * .45), 0, 1);
  S.field = -1;
  if (S.sel >= 0) S.field = G.nodes[S.sel].cluster;
  else if (farU > .2 && (S.mouse || S.ambient)) { const [mx, my] = S.mouse || S.lamp; let bd = 1e9; G.clusters.forEach((c, j) => { const x = (c.sx * SCALE - cam.x) * cam.k + W / 2, y = (c.y * SCALE - cam.y) * cam.k + H / 2, d = Math.hypot(x - mx, y - my) / (c.r * SCALE * cam.k + 30); if (d < 1 && d < bd) { bd = d; S.field = j; } }); }
  const kk = cam.k / FIT, showAll = clamp((kk - ZK.mid * .75) / (ZK.mid * .5), 0, 1);   // single rays appear between mid and near
  // 1. single rays (in sight at both ends), or the lamp's own
  gl.useProgram(PE); gl.bindVertexArray(vaoE); gl.blendFunc(gl.SRC_ALPHA, day ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
  gl.uniform4fv(PE.u('uCam'), camU); gl.uniform2fv(PE.u('uRes'), res); gl.uniform2fv(PE.u('uLamp'), lamp); gl.uniform1f(PE.u('uLampR'), lr * dpr);
  gl.uniform1f(PE.u('uDay'), day); gl.uniform1f(PE.u('uBase'), day ? .10 : .05); gl.uniform1f(PE.u('uShowAll'), showAll);
  gl.uniform3fv(PE.u('uFlame'), C('--flame')); gl.uniform3fv(PE.u('uBook'), C('--book-2')); gl.uniform3fv(PE.u('uClaude'), C('--claude')); gl.uniform3fv(PE.u('uCodex'), C('--codex')); gl.uniform3fv(PE.u('uAnti'), C('--anti'));
  // a ray is one CSS px wide: on a dense display it is drawn again a device pixel over, so it keeps its width and weight
  gl.uniform2fv(PE.u('uOff'), [0, 0]); gl.drawArrays(gl.LINES, 0, nE * 2);
  for (let p = 1; p < Math.round(dpr); p++) { gl.uniform2fv(PE.u('uOff'), [p * .7, p * .7]); gl.drawArrays(gl.LINES, 0, nE * 2); }
  // 2. points
  gl.useProgram(PN); gl.bindVertexArray(vaoN); gl.blendFunc(gl.SRC_ALPHA, day ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
  gl.uniform4fv(PN.u('uCam'), camU); gl.uniform2fv(PN.u('uRes'), res); gl.uniform2fv(PN.u('uLamp'), lamp); gl.uniform1f(PN.u('uLampR'), lr * dpr); gl.uniform1f(PN.u('uZ'), kk / ZK.mid); gl.uniform1f(PN.u('uFar'), farU); gl.uniform1f(PN.u('uDpr'), dpr); gl.uniform1f(PN.u('uBig'), W >= 2200 ? 1.3 : 1);
  gl.uniform1f(PN.u('uDay'), day); gl.uniform1f(PN.u('uSel'), S.sel); gl.uniform1f(PN.u('uHover'), S.hover);
  gl.uniform3fv(PN.u('uFlame'), C('--flame')); gl.uniform3fv(PN.u('uClaude'), C('--claude')); gl.uniform3fv(PN.u('uCodex'), C('--codex')); gl.uniform3fv(PN.u('uAnti'), C('--anti')); gl.uniform3fv(PN.u('uBook'), C('--book'));
  gl.drawArrays(gl.POINTS, 0, G.nodes.length);
  labels(day, lr, kk, showAll);
}

function labels(day, lr, kk, showAll) {
  lctx.setTransform(dpr, 0, 0, dpr, 0, 0); lctx.clearRect(0, 0, W, H);
  const k = cam.k, far = clamp((ZK.mid * .8 - kk) / (ZK.mid * .45), 0, 1), placed = [], big = W >= 2200 ? 1.25 : 1;
  const halo = day ? 'rgba(231,228,219,.92)' : 'rgba(8,9,20,.82)';
  if (!document.body.classList.contains('nohud') && !S.ambient) for (const sel of ['.gr-key', '.gr-info.on']) { const el = $(sel, R); if (el) { const r = el.getBoundingClientRect(); if (r.width) placed.push([r.left - 16, r.top - 16, r.right + 16, r.bottom + 16]); } }
  const CP = c => [(c.sx * SCALE - cam.x) * k + W / 2, (c.y * SCALE - cam.y) * k + H / 2];
  // bundles: one per pair of fields, as thick as the rays between them; they give way to single rays as you come close
  // far off the bundles are quiet, so the fields' own light can be seen; they strengthen as you come closer, and a
  // field under the lamp shows all of its own at full strength
  const bA = clamp(1 - showAll * 1.8, 0, 1) * (S.sel >= 0 ? .5 : 1) * lerp(1, .22, far);
  const bAF = clamp(1 - showAll * 1.8, 0, 1);
  if (bAF > .02) {
    lctx.globalCompositeOperation = day ? 'multiply' : 'lighter'; lctx.lineCap = 'round';
    const unit = 16 * big / bundleMax;   // the thickest bundle is 16 px; thickness is proportional to the count
    for (const b of bundles) {
      if (b.n < 3) continue;
      const mine = S.field >= 0 && (b.a === S.field || b.b === S.field), al = mine ? bAF : bA; if (al < .02) continue;
      const [x1, y1] = CP(G.clusters[b.a]), [x2, y2] = CP(G.clusters[b.b]);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, bend = L * .12;
      const hx = mx - dy / L * bend, hy = my + dx / L * bend;
      const herShare = b.her / b.n;
      lctx.strokeStyle = day ? `rgba(70,60,45,${(.06 + .08 * herShare) * al})` : `rgba(${Math.round(190 + 43 * herShare)},${Math.round(176 - 7 * herShare)},${Math.round(150 - 59 * herShare)},${(.10 + .10 * herShare) * al * (mine ? 1.6 : 1)})`;
      lctx.lineWidth = Math.max(.8, b.n * unit);
      lctx.beginPath(); lctx.moveTo(x1, y1); lctx.quadraticCurveTo(hx, hy, x2, y2); lctx.stroke();
    }
    lctx.globalCompositeOperation = 'source-over';
  }
  lctx.lineJoin = 'round';
  // far: field names, with their counts
  if (far > 0) {
    lctx.textAlign = 'center';
    for (const c of [...G.clusters].sort((a, b) => b.size - a.size)) {
      const [x, y] = CP(c);
      lctx.font = `500 ${Math.round((17 + Math.sqrt(c.size) * .45) * big)}px "Cormorant Garamond"`;
      const rr = c.r * SCALE * k * .78, sub = `${c.size} things · ${c.her} hers · ${c.ag} agents’`; let cw0 = lctx.measureText(c.name).width; { const f0 = lctx.font; lctx.font = `${Math.round(13 * big)}px Literata`; cw0 = Math.max(cw0, lctx.measureText(sub).width); lctx.font = f0; }
      const hit = t => placed.some(r => x - cw0 / 2 < r[2] && x + cw0 / 2 > r[0] && t - 22 < r[3] && t + 22 * big > r[1]) || x - cw0 / 2 < 4 || x + cw0 / 2 > W - 4;
      let ty = y - rr - 10; if (hit(ty)) { ty = y + rr + 24 * big; if (hit(ty)) continue; }   // above the field, or else below it
      lctx.strokeStyle = halo; lctx.lineWidth = 4;
      lctx.fillStyle = day ? `rgba(40,35,28,${.9 * far})` : `rgba(222,214,198,${.92 * far})`; lctx.strokeText(c.name, x, ty); lctx.fillText(c.name, x, ty);
      if (far > .3) placed.push([x - cw0 / 2 - 4, ty - 22, x + cw0 / 2 + 4, ty + 22 * big]);
      if (document.body.classList.contains('nohud') && G.clusters.indexOf(c) !== S.field) continue;   // embedded: the counts only under the lamp
      lctx.font = `${Math.round(13 * big)}px Literata`; lctx.fillStyle = day ? `rgba(70,62,50,${.95 * far})` : `rgba(168,160,144,${.95 * far})`; lctx.strokeText(sub, x, ty + 16 * big); lctx.fillText(sub, x, ty + 16 * big);
    }
    lctx.textAlign = 'left';
  }
  // the ambient caption and the walk line keep their own dark: no label is set over them
  for (const sel of ['.gr-cap.on', '.gr-walk']) { const el = $(sel, R); if (el && el.textContent) { const r = el.getBoundingClientRect(); if (r.width) placed.push([r.left - 20, r.top - 20, r.right + 20, r.bottom + 20]); } }
  // mid / near: labels of what is inside the lamp's pool; real records first
  if (far < .3) {
    const near = clamp((kk - ZK.mid) / (ZK.near - ZK.mid), 0, 1), cand = [];
    for (let i = 0; i < G.nodes.length; i++) {
      const x = (S.pos[i * 2] - cam.x) * k + W / 2, y = (S.pos[i * 2 + 1] - cam.y) * k + H / 2; if (x < -50 || x > W + 50 || y < -20 || y > H + 20) continue;
      const d = Math.hypot(x - S.lamp[0], y - S.lamp[1]);
      const nd = G.nodes[i]; const imp = nd.weight + (nd.ref ? .6 : 0) + (nd.provenance === 'human' ? .1 : 0);
      if (d < lr * (.6 + near * .7) || i === S.sel || i === S.hover) cand.push([i, x, y, imp - d / 900 + (i === S.sel || i === S.hover ? 9 : 0)]);
    }
    cand.sort((a, b) => b[3] - a[3]);
    const cs = getComputedStyle(document.body);
    for (const [i, x, y] of cand.slice(0, 16 + Math.round(near * 26))) {
      const nd = G.nodes[i], p = nd.provenance, fs = Math.round(14 * big);
      const font = p === 'book' ? `${nd.type === 'work' ? 'italic ' : ''}380 ${fs}px Literata` : p === 'human' ? `400 ${fs}px "Roboto Serif"` : p === 'claude' ? `italic 420 ${fs + 1}px Newsreader` : p === 'codex' ? `400 ${fs - 1}px "Commit Mono"` : `380 ${fs}px Archivo`;
      lctx.font = font; const t = nd.label.length > 46 ? nd.label.slice(0, 44) + '…' : nd.label, tw = lctx.measureText(t).width;
      const bx = x + 10, by = y + 5;
      if (placed.some(r => bx - 3 < r[2] && bx + tw + 3 > r[0] && by - fs < r[3] && by + 5 > r[1])) continue;
      placed.push([bx - 3, by - fs, bx + tw + 3, by + 5]);
      const col = p === 'book' ? '--book' : p === 'human' ? '--ines' : p === 'claude' ? '--claude' : p === 'codex' ? '--codex' : '--anti';
      lctx.fillStyle = cs.getPropertyValue(col);
      // grown things are labelled too (they are what the archive implies), but quieter and never in the record's own colour
      if (!nd.ref && i !== S.sel && i !== S.hover) lctx.fillStyle = day ? '#5c5447' : '#A39B8A';
      lctx.globalAlpha = 1;
      lctx.strokeStyle = halo; lctx.lineWidth = 4; lctx.strokeText(t, bx, by);
      lctx.fillText(t, bx, by);
    }
    lctx.globalAlpha = 1;
  }
  $('.gr-zoom', R).textContent = `${kk < ZK.mid * .8 ? 'far: fields, and the bundles between them' : kk < ZK.near * .8 ? 'middle: single rays where both ends are in sight' : 'near: every passage and note in the lamp'} · ×${(kk / ZK.far).toFixed(1)} · ${G.nodes.length.toLocaleString('en-GB')} things · ${S.fps} fps`;
}

// a handle for the shot scripts: hold the lamp to the first real thing matching a ref, at a zoom
window.LUC_graph = { pick(ref, k) { const i = G.nodes.findIndex(d => d.ref === ref || (!ref && d.ref)); if (i >= 0) { select(i); if (k) cam.tk = k * FIT; } return i >= 0 ? G.nodes[i].label : 'none'; }, zoom(k) { cam.tk = typeof k === 'string' ? ZK[k] * FIT : k * FIT; }, enter: () => enterNode(S.sel), hub() { let b = 0; for (let i = 0; i < G.nodes.length; i++) if (G.nodes[i].degree > G.nodes[b].degree) b = i; select(b); cam.tk = ZK.mid * FIT; return G.nodes[b].label + ' · ' + G.nodes[b].degree; }, grown() { const i = G.nodes.findIndex(d => !d.ref && d.degree > 4); select(i); cam.tk = ZK.near * FIT; return G.nodes[i].label; } };
