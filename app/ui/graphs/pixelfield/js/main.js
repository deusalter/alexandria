// PIXELFIELD — a pixelated particle field. Zoom is resolution.
import { Renderer, IDX } from './gl.js';
import { createNoise3D } from '/ui/vendor/simplex-noise.js';
import { createRest } from '../../rest.js';
import { FIRST_YEAR } from '../../years.js';
import { HOSTED } from '../../hosted.js';
import { thread, writeKey } from '../../key.js';
import { wornAs, facts, lettering, moments, hexOf } from '../../composed.js';
import { fitName, ownName } from '../../title.js';
import { yours } from '../../yours.js';
import { createCame, EVER } from '../../came.js';
import { page } from './yours.js';
import { lay } from './ways.js';
import { crossed, pieces, stepAside } from './aside.js';
import { hostGone, stopGraph } from '../../live.js';

await (async () => {
if (hostGone()) { stopGraph(); return; }
const mine = yours(window.ALEXANDRIA), A = mine.archive;   // the books are the blue field; your notes are the page in the middle (yours.js)
let notesAt = null, pageAt = null, notePlot = null;   // where that page lies in the window, on the map, and its reserved ground
const Q = new URLSearchParams(location.search);
const EMBED = Q.get('embed') === '1' || HOSTED;
if (EMBED) document.body.classList.add('embed');
if (HOSTED) document.body.classList.add('hosted');
const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mulberry = (s) => () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => n.toLocaleString('en-GB');

// ------------------------------------------------------------------ palettes (pick with C)
const PALETTES = [
  { id: 'proof', name: 'PROOF', note: 'ultramarine and vermilion on rag paper', paper: '#F4F0E5', field: '#1B369E', ink: '#141418', agent: '#2B4EC2', red: '#D6331F', dust: '#1B369E', dark: false },
  { id: 'night', name: 'NIGHT', note: 'paper-white and electric blue on black', paper: '#08080C', field: '#2E3BFF', ink: '#ECE8DC', agent: '#8C95FF', red: '#FF3B1F', dust: '#2E3BFF', dark: true },
  { id: 'cyan', name: 'CYANOTYPE', note: 'Prussian blue and oxide on cool rag paper', paper: '#EAEFF4', field: '#1E5B8C', ink: '#0F2740', agent: '#2A7AB0', red: '#C84B31', dust: '#1E5B8C', dark: false },
];
const palCols = (p) => [p.paper, p.field, p.ink, p.agent, p.red, p.dust];
let palI = Math.max(0, PALETTES.findIndex((p) => p.id === (Q.get('theme') || 'proof')));

// ------------------------------------------------------------------ graph
const NREQ = Math.round(+(Q.get('n') || 5000)) || 5000, N0 = clamp(NREQ, 500, 20000), SEED = +(Q.get('seed') || 1);
const g = A.makeGraph({ nodes: N0, seed: SEED });
const T = A.graphToTyped(g);
const N = T.nodeCount, E = T.edgeCount, C = T.clusterCount;
const KIND = T.edgeKinds, TYPES = T.types, PROVS = T.provenances;
if (KIND[7] !== 'inferred' || KIND[8] !== 'bridges' || TYPES[9] !== 'discovery') console.warn('pixelfield: unexpected enum order');

const WS = 1000;
const liveDense = N > 0 ? clamp(Math.pow(3600 / Math.max(N, 24), 0.44), 1, 3.2) : 1;
const liveK = clamp((liveDense - 1) / 1.5, 0, 1);
const FS1 = +(Q.get('s1') || +(4.5 + 8.5 * liveK).toFixed(2));
const FS2 = +(Q.get('s2') || Math.round(40 * (1 + 0.55 * liveK)));
const FG1 = +(Q.get('g1') || +(0.45 * (1 + 0.45 * (liveDense - 1))).toFixed(3));
const FG2 = +(Q.get('g2') || +(0.03 * Math.pow(liveDense, 1.85)).toFixed(4));
const FGF = +(Q.get('gf') || 1);                                          // world units per seed unit
// A few books lie across the window, which is wider than high, and not one above the other.
if (C > 1 && C <= 7) {
  const all = g.clusters.reduce((n, c) => n + c.size, 0) || 1, mean = (q) => g.clusters.reduce((n, c) => n + c[q] * c.size, 0) / all, mx = mean('x'), my = mean('y');
  let xx = 0, xy = 0, yy = 0; for (const c of g.clusters) { const x = c.x - mx, y = c.y - my; xx += c.size * x * x; xy += c.size * x * y; yy += c.size * y * y; }
  const by = 0.5 * Math.atan2(2 * xy, xx - yy), cos = Math.cos(by), sin = Math.sin(by), turned = (x, y) => [x * cos + y * sin, y * cos - x * sin];
  for (const c of g.clusters) [c.x, c.y] = turned(c.x, c.y);
  for (let i = 0; i < N; i++) [T.positions[2 * i], T.positions[2 * i + 1]] = turned(T.positions[2 * i], T.positions[2 * i + 1]);
}
const X = new Float32Array(N), Y = new Float32Array(N);
for (let i = 0; i < N; i++) { X[i] = T.positions[2 * i] * WS; Y[i] = -T.positions[2 * i + 1] * WS; }
const comm = T.nodeCluster, src = new Uint32Array(E), dst = new Uint32Array(E);
// spread the continents apart so that the sea has room, the voids are half the picture, and so that together they have the window's shape
const [SX, SPREAD] = (() => {
  const wide = (q) => { const a = g.clusters.map((c) => c[q] * WS); return C ? Math.max(...a) - Math.min(...a) : 0; }, across = wide('x'), down = wide('y'), room = C <= 2 ? 1 : C <= 14 ? 2.53 : 3.84;
  let best = [1, 1], off = Infinity;
  for (let k = 1; k <= 2.8; k += 0.1) { const a = Math.sqrt(room * k), b = Math.sqrt(room / k), o = Math.abs(Math.log((across * a + 460) / (down * b + 460) * innerHeight / innerWidth)); if (o < off - 1e-6) { off = o; best = [a, b]; } }
  return best;
})();
{ const gx = g.clusters.map((c) => c.x * WS), gy = g.clusters.map((c) => -c.y * WS);
  for (let i = 0; i < N; i++) { const c = comm[i]; X[i] += gx[c] * (SX - 1); Y[i] += gy[c] * (SPREAD - 1); } }
for (let e = 0; e < E; e++) { src[e] = T.edges[2 * e]; dst[e] = T.edges[2 * e + 1]; }

// the order in which particles resolve out of the tone: the books, then what is in them, each by weight
const isBook = (i) => TYPES[T.nodeType[i]] === 'work', BOOKS = g.nodes.reduce((n, _, i) => n + isBook(i), 0);
const byW = Array.from({ length: N }, (_, i) => i).sort((a, b) => isBook(b) - isBook(a) || T.nodeWeight[b] - T.nodeWeight[a] || T.nodeDegree[b] - T.nodeDegree[a] || a - b);
const rank = new Float32Array(N); byW.forEach((i, k) => { rank[i] = k; });

const attr = new Uint8Array(N * 4), TODAY = Date.parse(A.meta.today || new Date().toLocaleDateString('sv'));
for (let i = 0; i < N; i++) {
  attr[4 * i] = T.nodeType[i]; attr[4 * i + 1] = T.nodeProvenance[i];
  attr[4 * i + 2] = Math.round(T.nodeWeight[i] * 255);
  // recency (blink) only where a true date exists: real items dated within 90 days of today
  let rc = 0; const ref = g.nodes[i].ref;
  if (ref) { const d = A.dateOf && A.dateOf(ref); if (d) { const days = (TODAY - Date.parse(d)) / 864e5; rc = days < 0 ? 0 : days <= 7 ? 3 : days <= 30 ? 2 : days <= 90 ? 1 : 0; } }
  attr[4 * i + 3] = clamp(T.nodeYear[i] - FIRST_YEAR, 0, 15) | (ref ? 16 : 0) | (rc << 5);
}
const eattr = new Uint8Array(E * 4), imp = new Float32Array(E), bridges = [], rest = [];
for (let e = 0; e < E; e++) {
  eattr[4 * e] = T.edgeKind[e]; eattr[4 * e + 1] = T.edgeProvenance[e]; eattr[4 * e + 2] = Math.round(T.edgeConfidence[e] * 255);
  imp[e] = T.edgeWeight[e] * (T.nodeWeight[src[e]] + T.nodeWeight[dst[e]]) + (T.edgeKind[e] <= 1 ? 0.25 : 0);
  (T.edgeKind[e] === 8 ? bridges : rest).push(e);
}
rest.sort((a, b) => imp[b] - imp[a] || a - b);
bridges.sort((a, b) => (T.edgeConfidence[b] * (T.nodeWeight[src[b]] + T.nodeWeight[dst[b]])) - (T.edgeConfidence[a] * (T.nodeWeight[src[a]] + T.nodeWeight[dst[a]])) || a - b);

// ------------------------------------------------------------------ layout (community-seeded relaxation, run while the plate develops)
const cxs = new Float32Array(C), cys = new Float32Array(C);
g.clusters.forEach((c, k) => { cxs[k] = c.x * WS * SX; cys[k] = -c.y * WS * SPREAD; });
const RX = { grav: +(Q.get('grav') || 0), cell: +(Q.get('cell') || 17), ideal: +(Q.get('ideal') || 10), it: +(Q.get('it') || 64), spring: +(Q.get('spring') || 0.004) };
function* relaxSteps(iters = RX.it) {
  if (N === 0) return;
  const cell = RX.cell, cell2 = cell * cell, inv = 1 / cell, ideal = RX.ideal;
  const fx = new Float32Array(N), fy = new Float32Array(N), next = new Int32Array(N);
  let head = new Int32Array(1);
  for (let it = 0; it < iters; it++) {
    const alpha = 1 - it / iters, maxStep = cell * 0.5 * alpha + 0.01;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < N; i++) { if (X[i] < minx) minx = X[i]; if (X[i] > maxx) maxx = X[i]; if (Y[i] < miny) miny = Y[i]; if (Y[i] > maxy) maxy = Y[i]; }
    const gw = Math.floor((maxx - minx) * inv) + 1, gh = Math.floor((maxy - miny) * inv) + 1;
    if (head.length < gw * gh) head = new Int32Array(gw * gh);
    head.fill(-1, 0, gw * gh);
    for (let i = 0; i < N; i++) { const ci = Math.floor((X[i] - minx) * inv) + gw * Math.floor((Y[i] - miny) * inv); next[i] = head[ci]; head[ci] = i; }
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < N; i++) {
      const gx = Math.floor((X[i] - minx) * inv), gy = Math.floor((Y[i] - miny) * inv);
      for (let oy = -1; oy <= 1; oy++) { const yy = gy + oy; if (yy < 0 || yy >= gh) continue;
        for (let ox = -1; ox <= 1; ox++) { const xx = gx + ox; if (xx < 0 || xx >= gw) continue;
          for (let j = head[xx + gw * yy]; j >= 0; j = next[j]) {
            if (j <= i) continue;
            let dx = X[j] - X[i], dy = Y[j] - Y[i]; const d2 = dx * dx + dy * dy;
            if (d2 >= cell2) continue;
            if (d2 < 1e-6) { dx = (i % 7) - 3 + 0.5; dy = (j % 5) - 2 + 0.5; }
            const d = Math.sqrt(dx * dx + dy * dy), f = 0.5 * (1 - d / cell) * cell / d;
            fx[i] -= dx * f; fy[i] -= dy * f; fx[j] += dx * f; fy[j] += dy * f;
          } } }
    }
    for (let e = 0; e < E; e++) {
      const a = src[e], b = dst[e]; const dx = X[b] - X[a], dy = Y[b] - Y[a];
      const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      const f = (comm[a] === comm[b] ? RX.spring : 0.002) * (d - ideal) / d;
      fx[a] += dx * f; fy[a] += dy * f; fx[b] -= dx * f; fy[b] -= dy * f;
    }
    for (let i = 0; i < N; i++) {
      const c = comm[i];
      let sx = fx[i] + (cxs[c] - X[i]) * RX.grav, sy = fy[i] + (cys[c] - Y[i]) * RX.grav;
      const s = Math.sqrt(sx * sx + sy * sy);
      if (s > maxStep) { sx *= maxStep / s; sy *= maxStep / s; }
      X[i] += sx; Y[i] += sy;
    }
    yield it / iters;
  }
}

// "Strongest neighbour" layout: a particle sits in a phyllotaxis fan beside its highest-degree
// neighbour inside the same motif; fans grow away from the grandparent, so works become sunflowers of
// passages and chains of notes become tendrils. Roots keep their seed position. Deterministic.
function treeLayout() {
  const deg = T.nodeDegree, GA = Math.PI * (3 - Math.sqrt(5));
  const key = (i) => deg[i] * 65536 - i;
  const parent = new Int32Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    let best = -1, bk = key(i);
    for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) {
      const j = T.adjNeighbors[k], kd = T.edgeKind[T.adjEdges[k]];
      if (comm[j] !== comm[i] || kd === 3 || kd >= 7) continue;   // structural relations only
      const kj = key(j); if (kj > bk) { bk = kj; best = j; }
    }
    parent[i] = best;
  }
  const kids = Array.from({ length: N }, () => []);
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => key(b) - key(a));
  for (const i of order) if (parent[i] >= 0) kids[parent[i]].push(i);
  const a = +(Q.get('fan') || 10);
  const ang = new Float32Array(N);
  for (const p of order) {
    const ch = kids[p]; if (!ch.length) continue;
    const gp = parent[p];
    const th0 = gp >= 0 ? Math.atan2(Y[p] - Y[gp], X[p] - X[gp]) : ((p * 2.399) % (2 * Math.PI));
    const cone = gp >= 0 ? 0.62 : 1;            // fans open away from where they came from
    const r0 = 3 + Math.sqrt(deg[p]) * 0.6;
    ch.forEach((c, k) => {
      const t = gp >= 0 ? th0 + (((k * GA) % (2 * Math.PI)) - Math.PI) * cone : th0 + k * GA;
      const rho = r0 + a * Math.sqrt(k + 0.6) * (gp >= 0 ? 1.25 : 1);
      X[c] = X[p] + Math.cos(t) * rho; Y[c] = Y[p] + Math.sin(t) * rho; ang[c] = t;
    });
  }
}
if (Q.get('tree') !== '0') treeLayout();

// derived geometry, refreshed after layout
const CL = g.clusters.map((c, k) => ({ k, name: c.name, motif: c.motif, size: c.size, x: 0, y: 0, r: 0 }));
let bounds = [0, 0, 1, 1], world = { x0: 0, y0: 0, x1: 1, y1: 1 }, grid = null, moved = 0;   // moved: counts, so that what is made from the places is made anew
function refreshGeometry() {
  moved++;
  if (N === 0) {
    world = { x0: -500, y0: -500, x1: 500, y1: 500, fx0: -500, fx1: 500, fy0: -500, fy1: 500, mx0: -500, mx1: 500, my0: -500, my1: 500 };
    bounds = [-670, -670, 1340, 1340];
    grid = { cell: 24, gw: 1, gh: 1, head: new Int32Array(1).fill(-1), nxt: new Int32Array(0), x0: -500, y0: -500 };
    return;
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < N; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
  world = { x0, y0, x1, y1 };
  { const xs = Float32Array.from(X).sort(), ys = Float32Array.from(Y).sort(), q = (a, p) => a[Math.floor((a.length - 1) * p)];
    world.fx0 = q(xs, 0.01); world.fx1 = q(xs, 0.99); world.fy0 = q(ys, 0.01); world.fy1 = q(ys, 0.99); }
  const pad = Math.max(170, FS2 * 4), w = Math.max(1, x1 - x0, y1 - y0) + pad * 2;
  bounds = [(x0 + x1) / 2 - w / 2, (y0 + y1) / 2 - w / 2, w, w];
  const sx = new Float64Array(C), sy = new Float64Array(C), sw = new Float64Array(C);
  for (let i = 0; i < N; i++) { const c = comm[i], w2 = 0.3 + T.nodeWeight[i]; sx[c] += X[i] * w2; sy[c] += Y[i] * w2; sw[c] += w2; }
  for (const c of CL) { if (sw[c.k] > 0) { c.x = sx[c.k] / sw[c.k]; c.y = sy[c.k] / sw[c.k]; } c.r = 0; }
  const rr = new Float64Array(C), rn = new Float64Array(C);
  for (let i = 0; i < N; i++) { const c = CL[comm[i]]; rr[c.k] += (X[i] - c.x) ** 2 + (Y[i] - c.y) ** 2; rn[c.k]++; }
  for (const c of CL) c.r = Math.sqrt(rr[c.k] / Math.max(1, rn[c.k])) * 1.4;
  const dl = Array.from({ length: C }, () => []);
  for (let i = 0; i < N; i++) { const c = CL[comm[i]]; dl[c.k].push(Math.hypot(X[i] - c.x, Y[i] - c.y)); }
  for (const c of CL) { const a = dl[c.k].sort((p, q) => p - q); c.core = a[Math.floor(a.length * 0.6)] || 20; }
  { let mx0 = Infinity, my0 = Infinity, mx1 = -Infinity, my1 = -Infinity;
    const liveMargin = Math.max(38, FS2 * 1.85);
    for (const c of CL) {
      const r = Math.max(c.contourR || 0, c.r * 1.12, c.core * 1.55, 28) + liveMargin;
      mx0 = Math.min(mx0, c.x - r); mx1 = Math.max(mx1, c.x + r);
      my0 = Math.min(my0, c.y - r); my1 = Math.max(my1, c.y + r);
    }
    world.mx0 = Math.min(x0 - 24, mx0); world.mx1 = Math.max(x1 + 24, mx1);
    world.my0 = Math.min(y0 - 24, my0); world.my1 = Math.max(y1 + 24, my1);
    if (notePlot) {
      const npad = Math.max(24, FS2 * 0.7);
      world.mx0 = Math.min(world.mx0, notePlot.x - notePlot.w / 2 - npad);
      world.mx1 = Math.max(world.mx1, notePlot.x + notePlot.w / 2 + npad);
      world.my0 = Math.min(world.my0, notePlot.y - notePlot.h / 2 - npad);
      world.my1 = Math.max(world.my1, notePlot.y + notePlot.h / 2 + npad);
    } }
  // spatial grid for picking
  const cell = 24, gw = Math.max(1, Math.ceil((x1 - x0) / cell) + 1), gh = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
  const head = new Int32Array(gw * gh).fill(-1), nxt = new Int32Array(N);
  for (let i = 0; i < N; i++) { const k = Math.floor((X[i] - x0) / cell) + gw * Math.floor((Y[i] - y0) / cell); nxt[i] = head[k]; head[k] = i; }
  grid = { cell, gw, gh, head, nxt, x0, y0 };
}

// ------------------------------------------------------------------ aggregates: one bundle per pair of motifs
// Between far and near, relations between motifs are not drawn one by one. Each pair of motifs gets one way over the sea,
// round whatever lies between them (ways.js): its discoveries are a red strand, its other relations a blue one beside it, and
// the thickness of each, like the size of a station, is a count. Where there are more pairs than ways, the others are bundles:
// a path from centre to centre, bent toward its neighbours by force-directed edge bundling, so that those running the same way
// merge into currents. A current's tone is its count of real relations (where bundles merge, their counts add).
const MANY = C > 14;   // then the picture is the land, and only the strongest have a way
const AGG = { ties: [], streams: [], station: new Float32Array(0), flowArr: null, routeArr: null, termArr: null, page: null, z: 0, cell: 0 };
const KB = 28, BOW = +(Q.get('bow') || 0.26), FSA = +(Q.get('fsa') || 4), FSB = +(Q.get('fsb') || 2.2), FSV = +(Q.get('fsv') || 1.1);   // interior points per bundle
function* fdeb(paths) {   // a generator: it yields after every iteration so the bundling is time-sliced across frames
  const P = paths.length;
  if (P === 0) return;
  for (const p of paths) {
    p.len = Math.hypot(p.bx - p.ax, p.by - p.ay) || 1;
    p.pts = new Float64Array(2 * (KB + 2));
    // start as an arc that bends to the right of the way most of its relations run (source motif -> target motif)
    const sgn = (p.fwd * 2 >= p.n ? 1 : -1) * (p.bow || 0);
    for (let i = 0; i <= KB + 1; i++) { const u = i / (KB + 1), b = 4 * u * (1 - u) * sgn * p.len;
      p.pts[2 * i] = p.ax + (p.bx - p.ax) * u - (p.by - p.ay) / p.len * b; p.pts[2 * i + 1] = p.ay + (p.by - p.ay) * u + (p.bx - p.ax) / p.len * b; }
  }
  // compatibility (Holten & van Wijk 2009): angle, scale, position
  const comp = Array.from({ length: P }, () => []);
  for (let i = 0; i < P; i++) for (let j = i + 1; j < P; j++) {
    const A = paths[i], B = paths[j];
    const ux = (A.bx - A.ax) / A.len, uy = (A.by - A.ay) / A.len, vx = (B.bx - B.ax) / B.len, vy = (B.by - B.ay) / B.len;
    const ca = Math.abs(ux * vx + uy * vy), la = (A.len + B.len) / 2;
    const cs = 2 / (la / Math.min(A.len, B.len) + Math.max(A.len, B.len) / la);
    const cp = la / (la + Math.hypot((A.ax + A.bx - B.ax - B.bx) / 2, (A.ay + A.by - B.ay - B.by) / 2));
    const c = ca * cs * cp; if (c < 0.42) continue;
    const flip = ux * vx + uy * vy < 0;   // run in opposite senses: pair point i with point K+1-i
    comp[i].push([j, c, flip]); comp[j].push([i, c, flip]);
  }
  // flatten the compatibility lists into typed arrays: this loop is the whole cost of the aggregates
  const cOff = new Int32Array(P + 1); for (let a = 0; a < P; a++) cOff[a + 1] = cOff[a] + comp[a].length;
  const cIdx = new Int32Array(cOff[P]), cW = new Float64Array(cOff[P]), cFlip = new Uint8Array(cOff[P]);
  for (let a = 0; a < P; a++) comp[a].forEach(([b, c, fl], k) => { cIdx[cOff[a] + k] = b; cW[cOff[a] + k] = c * Math.sqrt(paths[b].w) * 0.5; cFlip[cOff[a] + k] = fl ? 1 : 0; });
  const PTS = paths.map((p) => p.pts);
  const F = new Float64Array(2 * (KB + 2));
  let step = 0.04 * Math.max(...paths.map((p) => p.len));
  for (let cyc = 0; cyc < 5; cyc++) {
    for (let it = 0; it < 22; it++) {
      for (let a = 0; a < P; a++) {
        const p = paths[a], kp = 0.12 / (KB + 1);
        F.fill(0);
        for (let i = 1; i <= KB; i++) {
          const x = p.pts[2 * i], y = p.pts[2 * i + 1];
          let fx = (p.pts[2 * i - 2] + p.pts[2 * i + 2] - 2 * x) * kp * (KB + 1), fy = (p.pts[2 * i - 1] + p.pts[2 * i + 3] - 2 * y) * kp * (KB + 1);
          for (let m2 = cOff[a], e2 = cOff[a + 1]; m2 < e2; m2++) {
            const q = PTS[cIdx[m2]], k = cFlip[m2] ? KB + 1 - i : i;
            const dx = q[2 * k] - x, dy = q[2 * k + 1] - y, w = cW[m2] / (Math.sqrt(dx * dx + dy * dy) + 1e-3);
            fx += dx * w; fy += dy * w;
          }
          const m = Math.hypot(fx, fy); if (m > 1e-9) { const s2 = Math.min(step, m * 40) / m; F[2 * i] = fx * s2; F[2 * i + 1] = fy * s2; }
        }
        for (let i = 1; i <= KB; i++) { p.pts[2 * i] += F[2 * i]; p.pts[2 * i + 1] += F[2 * i + 1]; }
      }
      yield;
    }
    step *= 0.5;
  }
  // smooth
  for (const p of paths) for (let r = 0; r < 3; r++) for (let i = 1; i <= KB; i++) { p.pts[2 * i] = (p.pts[2 * i - 2] + 2 * p.pts[2 * i] + p.pts[2 * i + 2]) / 4; p.pts[2 * i + 1] = (p.pts[2 * i - 1] + 2 * p.pts[2 * i + 1] + p.pts[2 * i + 3]) / 4; }
}
function buildAggregates() {
  const all = new Map(), station = new Float32Array(C);
  for (let e = 0; e < E; e++) {
    const a = comm[src[e]], b = comm[dst[e]]; if (a === b) continue;
    const red = T.edgeKind[e] === 8, k = a < b ? a * C + b : b * C + a;
    let o = all.get(k); if (!o) all.set(k, o = { a: Math.min(a, b), b: Math.max(a, b), n: 0, fwd: 0, edges: [], strands: [] });
    let s = o.strands.find((q) => q.red === red); if (!s) o.strands.push(s = { red, n: 0, fwd: 0, edges: [] });
    for (const q of [o, s]) { q.n++; if (a < b) q.fwd++; q.edges.push(e); }
    if (red) { station[a]++; station[b]++; }
  }
  AGG.ties = [...all.values()].map((o) => ({ ...o, w: o.n, bow: BOW, way: null, verts: null, ax: CL[o.a].x, ay: CL[o.a].y, bx: CL[o.b].x, by: CL[o.b].y }));
  AGG.station = station; AGG.gen = findWays(); AGG.ms = 0;
}
// a few ms per frame; what was drawn stays until the new ways are there
function* findWays() {
  yield;   // by then the window has its scale and the page of your notes its place
  const cell = 19 / z0, w = Wc - 44, h = Hc - foot() - 28, own = pageAt?.() || null, up = high / 6, room = 12 / z0;
  Object.assign(AGG, { cell, page: own, z: z0 });
  const found = yield* lay({
    books: CL, cell, box: { x: home.x - w / 2 / z0, y: home.y - (h / 2 + foot() / 2) / z0, w: w / z0, h: h / z0 }, shut: own ? [[own[0] - room, own[1] - room, own[2] + room, own[3] + room]] : [],
    ...(MANY ? { most: 16, far: 1.6, cross: false } : C > 7 ? { most: 10, far: 1.7 } : {}), pairs: AGG.ties.map((o) => ({ a: o.a, b: o.b, n: o.n + 2 * (o.strands.find((s) => s.red)?.n || 0) })),
    land: toneOn, hidden: (x, y) => { for (let k = 1; k <= 6; k++) for (const aside of [0, -0.4, 0.4]) if (toneOn(x + aside * cell, y + k * up + 0.4 * cell) > TONES[k]) return true; return false; },   // the tip of a hill can be narrower than a lane
  });
  AGG.ties.forEach((o, k) => { o.way = found[k]; });
  AGG.streams = AGG.ties.filter((o) => !o.way); yield* fdeb(AGG.streams);
}
// They are looked for again in a window of another size, and when the page of your notes has come to lie elsewhere.
function waysStale() {
  if (!state.loaded || AGG.gen || ARR.anim || state.original || came.on || !AGG.ties.length || arrQuiet()) return false;
  const now = pageAt?.() || null, then = AGG.page;
  return Math.abs(z0 / AGG.z - 1) > 0.15 || !now !== !then || (!!now && now.some((v, k) => Math.abs(v - then[k]) > AGG.cell / 2));
}
const kept = () => { const { ties, streams, station, flowArr, routeArr, termArr, page: own, z, cell } = AGG; return { ties, streams, station, flowArr, routeArr, termArr, page: own, z, cell }; };
function backToBase() { AGG.gen = null; Object.assign(AGG, AGG.base); R.setFlow(AGG.flowArr); R.setRoutes(AGG.routeArr); R.setTerms(AGG.termArr); }
// step the search and the bundling within a frame budget; when it settles, print the currents into the field
function stepAggregates(budget) {
  if (!AGG.gen) return;
  const t0 = performance.now(); let r;
  do r = AGG.gen.next(); while (!r.done && performance.now() - t0 < budget);
  AGG.ms += performance.now() - t0;
  if (!r.done) return;
  AGG.gen = null; splatCurrents(); buildTraces(); R.computeField(bounds, FS1, FS2); AGG_MS = AGG.ms;
  if (!ARR.st.pos) AGG.base = kept();
  for (const c of CL) c.lastPlace = null;
}
function splatCurrents() {
  // currents: splat each bundle along its path; cross-section integral of tone proportional to its count
  const pts = [];
  const maxPairN = AGG.streams.length ? Math.max(...AGG.streams.map((p) => p.n)) : 0;
  const liveFlowBoost = maxPairN > 0 && maxPairN < 16 ? clamp(14 / maxPairN, 1, 5.5) : 1;
  for (const p of AGG.streams) {
    const baseSig = FSA + FSB * Math.sqrt(p.n);
    const sig = liveFlowBoost > 1 ? (12 + 5.5 * Math.sqrt(p.n)) : baseSig;
    const sub = 6, M = (KB + 1) * sub;
    let L = 0; for (let i = 0; i <= KB; i++) L += Math.hypot(p.pts[2 * i + 2] - p.pts[2 * i], p.pts[2 * i + 3] - p.pts[2 * i + 1]);
    const ds = L / M, V = FSV * p.n * liveFlowBoost / baseSig, amp = V * ds / (sig * Math.sqrt(2 * Math.PI));
    for (let k = 0; k <= M; k++) {
      const i = Math.min(KB, Math.floor(k / sub)), u = (k - i * sub) / sub;
      const x = p.pts[2 * i] + (p.pts[2 * i + 2] - p.pts[2 * i]) * u, y = p.pts[2 * i + 1] + (p.pts[2 * i + 3] - p.pts[2 * i + 1]) * u;
      pts.push(x, y, sig, amp);
    }
  }
  AGG.flowArr = new Float32Array(pts); R.setFlow(AGG.flowArr);
}
function buildTraces() {
  const made = traces(AGG.station, (s) => s.n, () => 1);
  AGG.routeArr = made.routes; R.setRoutes(AGG.routeArr); AGG.termArr = made.terms; R.setTerms(AGG.termArr);
  for (const [sign, there] of [['current', AGG.streams.length > 0], ['strand', AGG.ties.some((o) => o.way && o.strands.some((s) => !s.red))]]) { const row = $(`#legend [data-m="${sign}"]`)?.closest('li'); if (row) row.hidden = !there; }   // the key names what is there
}
// The way a pair has now: while an agent moves the shapes, its corners go along with them.
function bend(o) {
  const a = CL[o.a], b = CL[o.b], ax = a.x - o.ax, ay = a.y - o.ay, bx = b.x - o.bx, by = b.y - o.by; if (!(ax || ay || bx || by)) return o.way;
  let at = 0; const run = o.way.map((q, i, all) => (at += i ? Math.hypot(q[0] - all[i - 1][0], q[1] - all[i - 1][1]) : 0));
  return o.way.map(([x, y], i) => { const t = at ? run[i] / at : 0; return [x + ax * (1 - t) + bx * t, y + ay * (1 - t) + by * t]; });
}
// how many relations a strand has, and how much of it is laid (looking back, not all of either)
function traces(station, count, laid) {
  const rv = [], tv = [], mean = (red) => Math.max(red ? 3 : 9, 0.5 * Math.max(0, ...AGG.ties.map((o) => (o.way && o.strands.find((s) => s.red === red)?.n) || 0))), half = [mean(false), mean(true)];
  for (const o of AGG.ties) {
    if (!o.way) continue;
    const vs = o.verts = bend(o), there = o.strands.map(count), whole = vs.reduce((n, q, i) => n + (i ? Math.hypot(q[0] - vs[i - 1][0], q[1] - vs[i - 1][1]) : 0), 0);
    o.strands.forEach((s, q) => {
      const n = there[q]; if (!n) return;
      const beside = !s.red && o.strands.some((t, k) => t.red && there[k]);
      const thick = MANY || n < half[+s.red] ? 2 : 3, dir = s.fwd * 2 >= s.n ? 1 : 0;   // ants run the way most of its relations point
      const part = laid(s) * whole, from = dir ? 0 : whole - part, to = dir ? part : whole; let arc = 0;
      for (let i = 0; i + 1 < vs.length; i++) {
        const [x0, y0] = vs[i], [x1, y1] = vs[i + 1], len = Math.hypot(x1 - x0, y1 - y0); if (len < 1e-6) continue;
        const axis = Math.abs(x1 - x0) >= Math.abs(y1 - y0) ? 0 : 1, pk = thick + 4 * axis + 8 * dir + 16 * (s.red ? 0 : beside ? 2 : 1), a = clamp((from - arc) / len, 0, 1), b = clamp((to - arc) / len, 0, 1);
        // at a corner both pieces keep their distance to the other strand, and meet
        if (b > a) rv.push(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, arc + len * a, pk + (i > 0 && a === 0 ? 64 : 0), x0 + (x1 - x0) * b, y0 + (y1 - y0) * b, arc + len * b, pk + (i + 2 < vs.length && b === 1 ? 64 : 0));
        arc += len;
      }
      if (s.red) for (const [q0, q1, on] of [[vs[0], vs[1], from <= 0], [vs.at(-1), vs.at(-2), to >= whole]]) {   // where it comes to a coast
        const d = on && q1 ? Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) : 0, k = d ? Math.min(1, AGG.cell / d) : 0; if (k) tv.push(q0[0] + (q1[0] - q0[0]) * k, q0[1] + (q1[1] - q0[1]) * k, MANY ? 1 : 3, 14);
      }
    });
  }
  // stations: a red square on each motif that sends or receives bridges; its side grows with the count
  const much = Math.max(6, 0.5 * Math.max(0, ...station));
  for (let c = 0; c < C; c++) if (station[c]) tv.push(CL[c].x, CL[c].y, (station[c] <= much ? 3 : 5) - (MANY ? 2 : 0), 4);
  return { routes: new Float32Array(rv), terms: new Float32Array(tv) };
}

// ------------------------------------------------------------------ the land, as the shader draws it (gl.js, RELIEF)
// Seen from afar it stands up in six steps, one for each tone; when you come nearer, or choose something, it sinks to a map again.
const TONES = [0, 0.07, 0.17, 0.33, 0.55, 0.76, 0.93], stepOf = (t) => { let k = 0; while (k < 6 && t > TONES[k + 1]) k++; return k; };
let soil = { of: -1 }, high = 0;   // how high the highest land is, in the map's own units
/** The density on a coarse grid, made once for a layout. */
function ground() {
  if (soil.of === moved) return soil;
  const wide = FS2 / 2, m = Math.ceil(bounds[2] / wide) + 2, D = new Float32Array(m * m), reach = 6;
  for (let i = 0; i < N; i++) {
    const gx = (X[i] - bounds[0]) / wide, gy = (Y[i] - bounds[1]) / wide, amp = 0.55 + attr[4 * i + 2] / 255;
    for (let y = Math.max(0, Math.ceil(gy - reach)); y <= Math.min(m - 1, gy + reach); y++) {
      for (let x = Math.max(0, Math.ceil(gx - reach)); x <= Math.min(m - 1, gx + reach); x++) {
        const d2 = ((x - gx) ** 2 + (y - gy) ** 2) * wide * wide;
        D[y * m + x] += amp * (FG2 * Math.exp(-d2 / (2 * FS2 * FS2)) + (d2 < 9 * FS1 * FS1 ? FG1 * Math.exp(-d2 / (2 * FS1 * FS1)) : 0));
      }
    }
  }
  return soil = { of: moved, D, m, wide };
}
function toneOn(x, y) {
  const { D, m, wide } = ground(), gx = clamp((x - bounds[0]) / wide, 0, m - 1.001), gy = clamp((y - bounds[1]) / wide, 0, m - 1.001), i = Math.floor(gy) * m + Math.floor(gx), u = gx % 1, w = gy % 1;
  return 1 - Math.exp(-((D[i] * (1 - u) + D[i + 1] * u) * (1 - w) + (D[i + m] * (1 - u) + D[i + m + 1] * u) * w));
}
/** Nearly as high as most of the land is wide: as wide as the coast is from the middle of a shape, in the middle of eight directions. */
function measureHigh() {
  const far = CL.map((c) => { const all = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => { let r = 0; while (r < 1500 && toneOn(c.x + r * Math.cos(k * Math.PI / 4), c.y + r * Math.sin(k * Math.PI / 4)) > TONES[1]) r += FS2 / 4; return r; }).sort((a, b) => a - b); return all[3]; }).sort((a, b) => a - b);
  high = C ? clamp(0.85 * far[Math.floor((far.length - 1) * 0.8)], 12 / z0, Hc * 0.11 / z0) : 0;
}
const hill = { near: false, up: 0, from: 0, to: 0, t0: 0, tall: 0, css: 0 };   // up: 0 to 1; tall, css: one step in the window's pixels, as it should be and as it is printed
const canRise = () => N > 0 && !made && !arrQuiet() && (state.original || (ARR.st.screen || 0) < 4);
/** It sinks when you have come a good deal nearer, and rises again only when you are farther off than that. */
function raise(now) {
  hill.near = ratio() > (hill.near ? 1.15 : 1.4);
  const to = hill.near || !AGG.routeArr || selected >= 0 || hasAlone() ? 0 : 1;
  if (to !== hill.to) { hill.from = hill.up; hill.to = to; hill.t0 = now; }
  const f = REDUCED ? 1 : clamp((now - hill.t0) / (to ? 700 : 350), 0, 1); hill.up = hill.from + (to - hill.from) * f * f * (3 - 2 * f);
  hill.tall = shownP >= 4 && canRise() ? high / 6 * zoom() * hill.up : 0;
}
const grain = (P) => (P >= 4 && canRise() ? P / 2 : P);   // the land that stands up is printed finer
const stepIn = (v) => Math.round(hill.tall / bufToCss(v, 1));
// on which step a thing stands
const tiers = { of: '', at: new Int8Array(N) };
function tierOf(i) {
  const of = `${moved} ${came.on ? came.at : ''}`; if (tiers.of !== of) { tiers.of = of; tiers.at.fill(-1); }
  if (tiers.at[i] < 0) {
    let d = 0;
    for (let j = 0; j < N; j++) { const dx = X[j] - X[i], dy = Y[j] - Y[i], q = dx * dx + dy * dy; if (q < 9 * FS2 * FS2) d += (0.55 + attr[4 * j + 2] / 255) * (came.on ? came.there(j) : 1) * (FG2 * Math.exp(-q / (2 * FS2 * FS2)) + (q < 9 * FS1 * FS1 ? FG1 * Math.exp(-q / (2 * FS1 * FS1)) : 0)); }
    tiers.at[i] = stepOf(1 - Math.exp(-d));
  }
  return tiers.at[i];
}
/** Where a thing is seen: at its place on the map, and as much further up as it stands. */
const seenAt = (v, i) => { const [x, y] = toBuf(v, X[i], Y[i]); return [x, hill.css ? y - Math.round(tierOf(i) * hill.css / bufToCss(v, 1)) : y]; };
/** The same of what the land under the pointer is (landUnder): a book, or the middle of a shape. */
const landSeen = (v, at) => { if (at.i >= 0) return seenAt(v, at.i); const [x, y] = toBuf(v, at.x, at.y); return [x, hill.css ? y - Math.round(stepOf(toneOn(at.x, at.y)) * hill.css / bufToCss(v, 1)) : y]; };
/** The place on the map that is seen at a point of the window: the highest land that stands before it (heightAt in gl.js). */
function groundAt(sx, sy) {
  if (hill.css) for (let k = 6; k > 0; k--) for (let h = k; h > k - 1; h -= 0.25) { const at = toWorld(sx, sy + h * hill.css); if (stepOf(toneOn(at[0], at[1])) >= k) return at; }   // its level, and then its face
  return toWorld(sx, sy);
}

// ------------------------------------------------------------------ renderer
const canvas = $('#gl');
let AGG_MS = 0;   // time spent building the aggregates (bundles, traces, currents), read by __pf.aggMs
let R;
try { R = await Renderer.open(); }
catch (err) {
  if (hostGone()) { stopGraph(); return; }
  $('#fail').hidden = false; $('#fail .why').textContent = err.message;
  throw err;
}
if (hostGone()) { stopGraph(); return; }
R.setGraph({ N, E, attr, enodes: T.edges, eattr, order: rest, bridges });

// ------------------------------------------------------------------ looking back (../../came.js)
// The land, the currents and the red traces are printed again for the moment that is shown, twenty times a second while
// it moves; the things and their lines are found by the card.
const came = createCame(g, { wake: () => sched.wake() });
const isThere = (i) => !came.on || came.there(i) >= 0.5;
const past = { at: came.at, version: 0, flow: null, routes: null, printed: 0, first: new Float32Array(C).fill(-9) };
const begun = (c) => (came.on ? clamp((came.at - past.first[c]) / 0.35, 0, 1) : 1);   // of a shape's title
function lookBack(now) {
  if (!state.loaded || AGG.gen || state.original || (!came.on && past.at === came.at)) return;
  if (past.version !== came.version) {
    past.version = came.version; R.setCame(came); past.first.fill(EVER);
    for (let i = 0; i < N; i++) past.first[comm[i]] = Math.min(past.first[comm[i]], came.things[i]);
    for (const o of AGG.ties) for (const p of [o, ...o.strands]) p.came = came.tieList(p.edges);
  } else if (past.at === came.at && past.flow === AGG.flowArr && past.routes === AGG.routeArr) return;
  if (came.on && past.at !== came.at && now - past.printed < 48) return;
  past.printed = now; past.at = R.back = came.at; past.flow = AGG.flowArr; past.routes = AGG.routeArr;
  if (!came.on) { R.setFlow(AGG.flowArr); R.setRoutes(AGG.routeArr); R.setTerms(AGG.termArr); R.computeField(bounds, FS1, FS2, false); return; }
  for (const o of AGG.ties) for (const p of [o, ...o.strands]) p.came ??= came.tieList(p.edges);
  const flow = AGG.flowArr.slice(), each = AGG.streams.length ? flow.length / AGG.streams.length : 0;
  AGG.streams.forEach((p, k) => { const share = came.upTo(p.came) / p.n; if (share < 1) for (let q = k * each + 3, end = (k + 1) * each; q < end; q += 4) flow[q] *= share; });
  const station = new Float32Array(C); for (const o of AGG.ties) for (const p of o.strands) if (p.red) { const n = came.upTo(p.came); station[o.a] += n; station[o.b] += n; }
  const made = traces(station, (p) => came.upTo(p.came), (p) => clamp((came.at - p.came[0]) / 0.7, 0, 1));
  R.setFlow(flow); R.setRoutes(made.routes); R.setTerms(made.terms); R.computeField(bounds, FS1, FS2, false);
}

// ------------------------------------------------------------------ view state
let Wc = innerWidth, Hc = innerHeight, dpr = Math.min(2, devicePixelRatio || 1);
let Wd = Math.round(Wc * dpr), Hd = Math.round(Hc * dpr), tilesDpr = 0;
function resize() {
  if (innerWidth <= 0 || innerHeight <= 0) return;
  Wc = innerWidth; Hc = innerHeight; dpr = Math.min(2, devicePixelRatio || 1);
  Wd = Math.round(Wc * dpr); Hd = Math.round(Hc * dpr);
  canvas.width = Wd; canvas.height = Hd; canvas.style.width = Wc + 'px'; canvas.style.height = Hc + 'px';
  if (tilesDpr !== dpr || !TILES.length) { tilesDpr = dpr; makeTiles(); }
}
function handleResize() {
  if (innerWidth <= 0 || innerHeight <= 0) return;
  const wasNearHome = state.loaded && !cam.fly && ratio() <= 1.15 && Math.hypot(cam.x - home.x, cam.y - home.y) < 120;
  const flyDest = cam.fly && cam.fly.dest ? { ...cam.fly.dest } : null;
  const rel = state.loaded ? (flyDest ? flyDest.rel : ratio()) : 1;
  cam.anchor = null; cam.fly = null; cam.vx = cam.vy = 0;
  resize();
  if (!state.loaded) { fit(true); return; }
  fit(false); measureHigh();
  if (ARR.st.sort || wasNearHome || (flyDest && flyDest.atHome)) {
    const f = pressInset() > 0 ? plateFit(pressInset()) : (ARR.st.sort ? plateFit(0) : home);
    cam.x = f.x; cam.y = f.y; cam.logZ = cam.tLogZ = Math.log(f.z);
  } else {
    if (flyDest) { cam.x = flyDest.x; cam.y = flyDest.y; }
    cam.logZ = cam.tLogZ = clamp(Math.log(z0 * rel), ZMIN(), ZMAX());
  }
  lvl = levelFor(ratio()); lvl = levelFor(ratio());
  for (let k = 0; k < DUSTN; k++) respawn(k);
  dustX = NaN; bmpCache.clear(); labelPlan = []; lastDeclutter = 0;
  for (const c of CL) c.lastPlace = null;
}

const cam = { x: 0, y: 0, logZ: 0, tLogZ: 0, vx: 0, vy: 0, anchor: null, drag: false, fly: null, keys: new Set() };
let z0 = 1, home = { x: 0, y: 0, z: 1 }, homeBounds = [-1, -1, 1, 1];
const foot = () => (HOSTED ? Math.min(64, Hc * 0.12) : 0);   // the app's line stands there, over the plate: nothing that is written lies under it
let below = 0, belowLine = 0;   // how much of the foot the app says it covers
/** How large the title of a large shape is written, in the window's pixels. */
const titlePx = (share) => Math.max(22, Math.round(Math.min(Wc, Hc) * share));
/** What the hills cover on the map, from the tip of its hill to the last ring on the water round it. */
let only = null;
function shoreline() {
  const { D, m, wide } = ground(), r = [Infinity, Infinity, -Infinity, -Infinity];
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
    const d = D[y * m + x]; if (d < 0.0041) continue;   // where the swell ends (gl.js)
    const wx = bounds[0] + x * wide, wy = bounds[1] + y * wide;
    r[0] = Math.min(r[0], wx); r[1] = Math.min(r[1], wy - stepOf(1 - Math.exp(-d)) / 6 * high); r[2] = Math.max(r[2], wx); r[3] = Math.max(r[3], wy);
  }
  return r[0] <= r[2] ? [r[0] - wide, r[1] - wide, r[2] + wide, r[3] + wide] : null;   // it ends somewhere before the next point of the grid
}
/** One book fills the window by itself: seen whole, with its name on a line of its own between it and what the app covers at the foot. */
function fitOnly() {
  const top = 12, floor = Math.max(foot(), below) + 4, name = Math.ceil(1.35 * titlePx(0.035)) + 26;
  for (const again of [false, true]) {
    if (again) measureHigh(); else high = 0;
    const own = only = shoreline(); if (!own) return false;
    let [x0, y0, x1, y1] = own, line = name;
    if (notePlot) { x0 = Math.min(x0, world.mx0); y0 = Math.min(y0, world.my0); x1 = Math.max(x1, world.mx1); if (world.my1 > y1) { line = Math.max(0, name - (world.my1 - y1) * z0); y1 = world.my1; } }
    const free = Hc - top - floor - line;
    z0 = Math.min((Wc - 40) / (x1 - x0), free / (y1 - y0));
    homeBounds = [x0, y0, x1, y1];
    home = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + ((floor + line - top) / 2) / z0, z: z0 };
  }
  return true;
}
const zoom = () => Math.exp(cam.logZ);
function fit(snap) {
  const x0 = Math.min(world.fx0, world.mx0 ?? world.fx0), x1 = Math.max(world.fx1, world.mx1 ?? world.fx1);
  const y0 = Math.min(world.fy0, world.my0 ?? world.fy0), y1 = Math.max(world.fy1, world.my1 ?? world.fy1);
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const padX = EMBED ? (C <= 8 ? 56 : 24) : 40;
  const padY = EMBED ? (C <= 8 ? 44 : 28) : 52;
  const footGap = foot() + (!EMBED || C > 8 ? 0 : 14);
  z0 = EMBED
    ? Math.min((Wc - padX) / (w * 1.05), (Hc - padY - footGap) / (h * 1.07))
    : Math.min((Wc - padX) / (w * 1.04), (Hc - padY) / (h * 1.05));
  homeBounds = [x0, y0, x1, y1];
  home = { x: (x0 + x1) / 2 + (EMBED ? 0 : 8 / z0), y: (y0 + y1) / 2 - (EMBED ? 0 : 4 / z0) + footGap / 2 / z0, z: z0 };
  if (EMBED && C === 1) fitOnly();
  else if (EMBED && !snap && C > 1 && Wc >= 1440 && Hc >= 800) {
    // The layout bounds include empty space around each hill. Fit the visible shore instead.
    measureHigh();
    const r = shoreline();
    if (r) {
      if (notePlot) {
        const { x, y, w, h } = notePlot;
        r[0] = Math.min(r[0], x - w / 2); r[2] = Math.max(r[2], x + w / 2);
        r[1] = Math.min(r[1], y - h / 2); r[3] = Math.max(r[3], y + h / 2);
      }
      z0 = Math.min((Wc - 180) / (r[2] - r[0]), (Hc - 180) / (r[3] - r[1]));
      homeBounds = [r[0], r[1], r[2], r[3]];
      home = { x: (r[0] + r[2]) / 2, y: (r[1] + r[3]) / 2, z: z0 };
    }
  }
  if (snap) { cam.x = home.x; cam.y = home.y; cam.logZ = cam.tLogZ = Math.log(z0); }
}
const ratio = () => zoom() / z0;

// resolution levels: 1:8, 1:4, 1:2, 1:1
const LEVELS = [8, 4, 2, 1], LIMIT = [0.55, 1.75, 4.6];
let lvl = 1;
function levelFor(r) {
  let k = lvl;
  const h = 1.07;
  while (k > 0 && r < LIMIT[k - 1] / h) k--;
  while (k < 3 && r > LIMIT[k] * h) k++;
  return k;
}
const Pdev = (P) => Math.max(1, Math.round(P * dpr));

// ------------------------------------------------------------------ semantic zoom
function semantics(r, P) {
  const L2 = Math.log2(Math.max(r, 1e-3));
  const fieldW = Math.max(0.24, 1 - smooth(0.85, 3.2, L2));
  const showCount = N === 0 ? 0 : (N <= 34 ? N : clamp(Math.round(34 * Math.pow(2, Math.max(0, L2 - 0.15) * Math.log2(N / 34) / 2.1)), P <= 2 ? Math.max(34, BOOKS) : 34, N));   // one step nearer, no book is missing
  const edgeCount = P === 1 ? Math.round(rest.length * Math.pow(smooth(1.7, 2.9, L2), 1.05)) : 0;   // single edges belong to the finest grain only; at 1:2 a hub would print as a starburst
  let sizeMin = 1, sizeK = 1.6;
  if (P === 2) { sizeMin = 1; sizeK = 3.1; }
  if (P === 1) { sizeMin = 5; sizeK = 7.2; }
  if (P >= 8) { sizeMin = 1; sizeK = 1.4; }
  const bridgeCount = P === 1 ? bridges.length : 0;          // single bridges only at the finest grain; before that, the red buses
  const cellCss = clamp(Math.round(16 * Math.max(1, Wc / 1600)), 14, 24);
  // Keep real cross-motif currents softly printed through 1:2 so mid-zoom stays honestly populated edge to edge,
  // receding cleanly only as single edges take over at 1:1.
  const flowW = P >= 4 ? (1 - smooth(0.55, 1.05, L2) * 0.32) : (P === 2 ? 0.56 * (1 - smooth(1.65, 2.35, L2)) : 0);
  const routes = P >= 2 ? 1 : 0, flowCell = Math.max(2, Math.round(cellCss / P));
  const maxLen = Math.hypot(Wc, Hc) * (P >= 4 ? 0.12 : P === 2 ? 0.16 : 0.24);   // css px: longer lines print as stubs
  // keep motif titles solid throughout 1:4 and 1:2; fade across 1:2 -> 1:1 where the 1:1 motif header takes over
  return { fieldW, showCount, edgeCount, bridgeCount, maxLen, sizeMin, sizeK, titleFade: 1 - smooth(2.25, 2.62, L2), L2, flowW, routes, flowCell };
}
/** The same, for the scene where it is printed finer than what is written on it: nothing of it becomes smaller. */
function printed(sem, P) {
  const g = grain(P); return g === P ? sem : { ...sem, sizeMin: 1, sizeK: P === 4 ? 3.2 : 2.8, flowW: sem.flowW * 0.7 };
}
function sizeOf(i, sem, focusOn) {
  const f = focus[i] / 255, focused = focusOn && f > 0.6, fresh = came.on ? came.isNew(i) : 0;
  if (!isThere(i) || (rank[i] >= sem.showCount && !focused && fresh < 0.4)) return 0;
  let s = sem.sizeMin + 2 * Math.floor((attr[4 * i + 2] / 255) * sem.sizeK) + 2 * Math.floor(fresh * 1.9);
  if (focusOn && f < 0.3) s = 1;
  if (focused) s = Math.max(s, 3);
  // In a composition what you have chosen shows by its filling whose it is: about as large on the glass at 1:1, 1:2 and from afar.
  return made && focusOn && f > 0.99 ? Math.max(s, sem.sizeMin > 1 ? 17 : sem.sizeK > 3 ? 11 : 7) : Math.min(s, 13);
}
function viewFor(P) {
  const pd = Pdev(P), z = zoom(), scale = (z * dpr) / pd;
  const w = Math.ceil(Wd / pd), h = Math.ceil(Hd / pd);
  const ax = Math.round(cam.x * scale), ay = Math.round(cam.y * scale);
  return { P, pd, scale, w, h, hx: Math.floor(w / 2), hy: Math.floor(h / 2), ax, ay, cx: ax / scale, cy: ay / scale };
}
const toBuf = (v, x, y) => [Math.floor((x - v.cx) * v.scale + v.hx) + 0.5, Math.floor((y - v.cy) * v.scale + v.hy) + 0.5];
const bufToCss = (v, b) => (b * v.pd) / dpr;
function toWorld(sx, sy) { const z = zoom(); return [cam.x + (sx - Wc / 2) / z, cam.y + (sy - Hc / 2) / z]; }

// ------------------------------------------------------------------ focus (hover / selection)
const focus = new Uint8Array(N).fill(128);
let hover = -1, selected = -1, focusNode = -1, linkEdge = -1, litSet = null, lastFree = null, app = null;
const hasAlone = () => linkEdge >= 0 || !!litSet;   // an empty set too: then none of the books stands out
const focusActive = () => focusNode >= 0 || hasAlone();
// A hub stays readable: at most FOCUS_MAX of its relations are drawn (bridges first, then relations to
// real records, then by weight); the rest are listed in the panel, grouped by kind and destination.
const FOCUS_MAX = 40;
function relationsOf(i) {
  const all = [];
  for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) all.push([T.adjNeighbors[k], T.adjEdges[k]]);
  const score = ([j, e]) => (T.edgeKind[e] === 8 ? 4 : 0) + (comm[j] !== comm[i] ? 1.5 : 0) + (g.nodes[j].ref ? 2 : 0) + T.nodeWeight[j] + T.edgeWeight[e] * 0.5;
  all.sort((a, b) => score(b) - score(a) || a[0] - b[0]);
  return { drawn: all.slice(0, FOCUS_MAX), rest: all.slice(FOCUS_MAX), all };
}
let focusRel = null, focusEdgeList = [];
function syncFocus() {
  if (linkEdge >= 0) {
    focusNode = -1; focusRel = null; focus.fill(60); focus[src[linkEdge]] = focus[dst[linkEdge]] = 255; focusEdgeList = [linkEdge];
  } else if (selected >= 0 || (!hasAlone() && hover >= 0 && (shownP <= 2 || state.fromNode != null))) {
    const i = selected >= 0 ? selected : hover; focusNode = i; focus.fill(60); focusRel = relationsOf(i);
    for (const [j] of focusRel.all) focus[j] = 200; focus[i] = i === selected ? 255 : 250; focusEdgeList = focusRel.drawn.map((p) => p[1]);
  } else if (litSet) {
    focusNode = -1; focusRel = null; focus.fill(60); for (const j of litSet) focus[j] = 220; focusEdgeList = [];
  } else { focusNode = -1; focusRel = null; focus.fill(128); focusEdgeList = []; }
  R.setFocus(focus); R.setFocusEdges(focusEdgeList); lastDeclutter = 0;
  if (sched) sched.nudge();   // one more frame: the plate and its names follow what is in focus
}
function setFocusNode(i) { if (hasAlone() || i !== focusNode) syncFocus(); }

// ------------------------------------------------------------------ dust (decoration)
const noise = createNoise3D(mulberry(SEED * 7919));
const DUSTN = Math.round(clamp(Wc * Hc / 2200, 500, 1600)) * (N ? 1 : 6);   // with no book yet it is all there is, and lies in clouds
const dust = new Float32Array(DUSTN * 3), drand = mulberry(4242);
// dust gathers in slow clouds (a low-frequency noise mask) so the sea has weather, not dirt
function respawn(k, t = 0) {
  const z = zoom(), hw = Wc / z * 0.6, hh = Hc / z * 0.6;
  let x = 0, y = 0;
  for (let tries = 0; tries < 12; tries++) {
    x = cam.x + (drand() * 2 - 1) * hw; y = cam.y + (drand() * 2 - 1) * hh;
    const m = noise(x / 520, y / 520, 50 + t * 0.006) * 0.75 + noise(x / 170, y / 170, 90) * 0.25;
    if (m > (N ? 0.18 : 0.44) + drand() * (N ? 0.35 : 0.16)) break;
  }
  dust[3 * k] = x; dust[3 * k + 1] = y; dust[3 * k + 2] = drand();
}
for (let k = 0; k < DUSTN; k++) respawn(k);
let dustX = NaN, dustY = 0, dustZ = 0;   // the view it was last scattered for
// Where nothing drifts the dust lies still, and is there all the same: what has left the window comes in again elsewhere.
function stillDust() {
  const z = zoom(), hw = Wc / z * 0.62, hh = Hc / z * 0.62;
  if (cam.x === dustX && cam.y === dustY && z <= dustZ && z > dustZ * 0.8) return;
  const all = Number.isNaN(dustX) || z < dustZ * 0.8;
  for (let k = 0; k < DUSTN; k++) if (all || Math.abs(dust[3 * k] - cam.x) > hw || Math.abs(dust[3 * k + 1] - cam.y) > hh) respawn(k);
  dustX = cam.x; dustY = cam.y; dustZ = all ? z : Math.max(dustZ, z);
  R.setDust(dust, DUSTN);
}
function stepDust(t, dt) {
  const z = zoom(), sp = 22 / z, f = 1 / 260, e = 1.5, hw = Wc / z * 0.62, hh = Hc / z * 0.62;
  for (let k = 0; k < DUSTN; k++) {
    let x = dust[3 * k], y = dust[3 * k + 1];
    const a = x * f, b = y * f, tt = t * 0.025;
    const dx = (noise(a, b + e * f * 200, tt) - noise(a, b - e * f * 200, tt));
    const dy = -(noise(a + e * f * 200, b, tt) - noise(a - e * f * 200, b, tt));
    x += (dx * 1.6 + 0.18) * sp * dt; y += dy * 1.6 * sp * dt;
    dust[3 * k] = x; dust[3 * k + 1] = y;
    if (Math.abs(x - cam.x) > hw || Math.abs(y - cam.y) > hh || drand() < 0.012) respawn(k, t);
  }
  dustX = cam.x; dustY = cam.y; dustZ = z;
  R.setDust(dust, DUSTN);
}

// ------------------------------------------------------------------ overlay: pixel type at buffer resolution
const ov = $('#ov'), octx = ov.getContext('2d');
const bmpCache = new Map();
function pal() { return made || (!state.original && ARR.st.ink) || PALETTES[palI]; }
/* What an agent composed (../../composed.js), worn instead of the inks: the palette all names are printed in. */
let made = null, wears = 0;
async function wear(composition) {
  const c = composition && wornAs('pixelfield', composition);
  let look = null, lines = null;
  if (c) {
    const spots = [-1.4, -0.9, -0.45, 0, 0.45, 0.9, 1.4].flatMap((x) => [-0.8, -0.4, 0, 0.4, 0.8].map((y) => [x, y]));
    const plate = (land) => moments(c.parts.plate, REDUCED).flatMap((time) => spots.map(([x, y], k) => c.parts.plate.value('colour', { x, y, wx: x, wy: y, time, land, shore: 0, dither: (k * 0.618) % 1, printed: +(land > (k * 0.618) % 1), age: 0.5, ties: 0.5, read: 0.5, crowd: 0.5, group: k % 9, yours: 0, book: 1, agent: 0, one: (k * 0.37) % 1 })));
    const l = lettering(plate(0));
    const dim = l.dark ? [0.62, 0.6, 0.55] : [0.07, 0.06, 0.06];
    const tie = (strength, agent) => [...(c.parts.ties?.value('colour', { strength, agent }) || dim), c.parts.ties?.value('seen', { strength, agent }) ?? 0.8];
    const ties = [tie(0.3, 0), tie(0.3, 1), tie(1, 0)], middle = (list) => hexOf([0, 1, 2].map((q) => list.reduce((s, v) => s + v[q], 0) / list.length)), readable = (light) => hexOf(light.map((v) => (l.dark ? Math.max(v, 0.3) : Math.min(v, 0.16))));
    look = { id: 'made' + ++wears, name: c.title, note: '', paper: l.halo, ink: l.ink, field: middle(plate(0.7)), agent: readable(ties[1]), red: readable(ties[2]), dust: l.soft, dark: l.dark };
    lines = { ties: new Float32Array(ties.flat()), yours: l.dark ? [1, 1, 1] : [0, 0, 0] };
  }
  if (!await R.wear(c, c && facts(g, A.works, { kept: c.groups }))) return false;
  made = look; if (c) Object.assign(R.made, lines);
  applyPalette(); return true;
}
// The letters each face has, as far as ui/fonts/fonts.css gives them out (of Departure Mono not the Greek ones). A name with any other is set in one that has them, whole, large enough to be read without greys.
const HAS = {
  '"Tiny5"': /^[ -~\u00a0-\u0182\u0218-\u021b\u1e00-\u1e95\u1e9e\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020\u2022\u2026\u2032\u2033\u2039\u203a\u20ac\u2122\u2191\u2193]*$/,
  '"Departure Mono"': /^[ -~\u00a0-\u017f\u0218-\u021b\u0400-\u045f\u0490\u0491\u1e80-\u1e85\u1e9e\u2010\u2013-\u2015\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u20ac\u2116\u2122\u2190-\u2193]*$/,
  '"Redaction 35", "Redaction"': /^[ -~\u00a0-\u00ff\u0131\u0152\u0153\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u2039\u203a\u20ac\u2122]*$/,
};
const nameOf = (c) => fitName(c.name, 48);   // a name longer than the sheet is wide would find no place on it
/** In capitals, if a pixel face has them: elsewhere they are not the custom, or cost a word its accents. */
const caps = (text) => (HAS[LABEL_FONT].test(text) || HAS['"Tiny5"'].test(text) ? text.toUpperCase() : text);
/** The small capitals of the coarse grains, printed two or three pixels to one; what they lack is printed one to one. */
function coarse(text, mode, col) {
  const big = Wc >= 2100 ? 3 : 2, b = makeBitmap(caps(text), '"Tiny5"', 8, mode, col);
  return { ...b, sc: b.other ? 1 : big };
}
function makeBitmap(text, font, px, mode /* 'halo' | 'halo2' | 'tab' | 'plate' */, color, weight = 400) {
  const p = pal();
  const key = `${text}|${font}|${px}|${mode}|${color}|${p.id}|${weight}`;
  let b = bmpCache.get(key); if (b) return b;
  const other = !HAS[font].test(text = text.normalize('NFC'));
  if (other) {
    if (font === TITLE_FONT) font = '"Literata", serif';
    else { px = font === LABEL_FONT ? Math.round(px * 1.45) : Wc >= 2100 ? 24 : 16; font = 'sans-serif'; }
  }
  const m = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  m.font = `${weight} ${px}px ${font}`;
  // Departure Mono is drawn for 11 pixels: at the 13 and 15 of a large window its strokes lie between two, and are taken when fainter
  const dark = other || (font === LABEL_FONT && px !== 11) ? 110 : 170, w = Math.ceil(m.measureText(text).width) + 6, h = Math.ceil(px * (other ? 2 : 1.5)) + 4, base = Math.round(px * (other ? 1.3 : 1.08)) + 1;
  m.canvas.width = w; m.canvas.height = h;
  m.font = `${weight} ${px}px ${font}`; m.fillStyle = '#000'; m.textBaseline = 'alphabetic';
  m.fillText(text, 3, base);
  const src = m.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  let minY = h, maxY = 0, minX = w, maxX = 0;
  for (let i = 0; i < w * h; i++) if (src[4 * i + 3] >= dark) { mask[i] = 1; const yy = (i / w) | 0, xx = i % w; minY = Math.min(minY, yy); maxY = Math.max(maxY, yy); minX = Math.min(minX, xx); maxX = Math.max(maxX, xx); }
  if (maxY < minY) { minY = 0; maxY = 0; minX = 0; maxX = 0; }
  const ink = hexRgb(color || p.ink), paper = hexRgb(p.paper);
  if (mode === 'plate') {
    const padX = Math.max(3, Math.round(px * 0.2)), padY = Math.max(2, Math.round(px * 0.12));
    const gw = maxX - minX + 1, gh = maxY - minY + 1;
    const ow = gw + padX * 2, oh = gh + padY * 2;
    const out = document.createElement('canvas'); out.width = ow; out.height = oh;
    const o = out.getContext('2d'), img = o.createImageData(ow, oh), d = img.data;
    for (let yy = 0; yy < oh; yy++) for (let xx = 0; xx < ow; xx++) {
      const gx = xx - padX, gy = yy - padY, k = 4 * (yy * ow + xx);
      const isInk = gx >= 0 && gx < gw && gy >= 0 && gy < gh && mask[(gy + minY) * w + (gx + minX)];
      const c = isInk ? ink : paper;
      d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255;
    }
    o.putImageData(img, 0, 0);
    b = { c: out, w: ow, h: oh, baseline: base - minY + padY, other };
    bmpCache.set(key, b);
    if (bmpCache.size > 1600) bmpCache.delete(bmpCache.keys().next().value);
    return b;
  }
  const pad = mode === 'tab' || mode === 'halo2' ? 2 : 1;
  const x0 = Math.max(0, minX - pad), x1 = Math.min(w - 1, maxX + pad), y0 = Math.max(0, (mode === 'tab' && !other ? Math.round(px * 0.1) : minY) - pad), y1 = Math.min(h - 1, (mode === 'tab' && !other ? Math.round(px * 1.12) + 1 : maxY) + pad);
  const ow = x1 - x0 + 1, oh = y1 - y0 + 1;
  const out = document.createElement('canvas'); out.width = ow; out.height = oh;
  const o = out.getContext('2d'), img = o.createImageData(ow, oh), d = img.data;
  for (let yy = 0; yy < oh; yy++) for (let xx = 0; xx < ow; xx++) {
    const sx = xx + x0, sy = yy + y0, i = sy * w + sx, k = 4 * (yy * ow + xx);
    let c = null;
    if (mask[i]) c = ink;
    else if (mode === 'tab') c = paper;
    else { // halo: 1-px dilation in paper (halo2: 2 px)
      const hr = mode === 'halo2' ? 2 : mode === 'bare' ? 0 : 1;
      for (let a = -hr; a <= hr && !c; a++) for (let bb = -hr; bb <= hr; bb++) { const X2 = sx + a, Y2 = sy + bb; if (X2 >= 0 && Y2 >= 0 && X2 < w && Y2 < h && mask[Y2 * w + X2]) { c = paper; break; } }
    }
    if (c) { d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255; }
  }
  o.putImageData(img, 0, 0);
  b = { c: out, w: ow, h: oh, baseline: other ? (oh >> 1) + 4 : base - y0, other };   // what else has no capitals to go by stands in the middle
  bmpCache.set(key, b);
  if (bmpCache.size > 1600) bmpCache.delete(bmpCache.keys().next().value);
  return b;
}
function hexRgb(h) { return [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)); }
// Bayer masks for dithered fades of overlay type
const BAYER8 = (() => { let m = [[0]]; for (let n = 0; n < 3; n++) { const s = m.length, r = Array.from({ length: s * 2 }, () => new Array(s * 2)); for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const v = 4 * m[y][x]; r[y][x] = v; r[y][x + s] = v + 2; r[y + s][x] = v + 3; r[y + s][x + s] = v + 1; } m = r; } return m; })();
const fadeMasks = Array.from({ length: 17 }, (_, l) => { const c = document.createElement('canvas'); c.width = c.height = 8; const x = c.getContext('2d'); x.fillStyle = '#000'; for (let yy = 0; yy < 8; yy++) for (let xx = 0; xx < 8; xx++) if (BAYER8[yy][xx] < l * 4) x.fillRect(xx, yy, 1, 1); return c; });
const tmp = document.createElement('canvas'), tctx = tmp.getContext('2d');
function drawFaded(b, x, y, f, v, k = 1, sc = 1) {
  const l = Math.round(clamp(f, 0, 1) * 16);
  if (l <= 0) return;
  if (l >= 16) { octx.drawImage(b.c, 0, 0, b.w, b.h, x, y, b.w * sc, b.h * sc); return; }
  if (tmp.width < b.w || tmp.height < b.h) { tmp.width = Math.max(tmp.width, b.w); tmp.height = Math.max(tmp.height, b.h); }
  tctx.globalCompositeOperation = 'copy'; tctx.drawImage(b.c, 0, 0);
  tctx.globalCompositeOperation = 'destination-in';
  const pat = tctx.createPattern(fadeMasks[l], 'repeat');
  pat.setTransform(new DOMMatrix().translate(((-(x + (v.ax - v.hx) * k)) % 8 + 8) % 8, ((-(y + (v.ay - v.hy) * k)) % 8 + 8) % 8));
  tctx.fillStyle = pat; tctx.fillRect(0, 0, b.w, b.h);
  octx.drawImage(tmp, 0, 0, b.w, b.h, x, y, b.w * sc, b.h * sc);
}

const TITLE_FONT = '"Redaction 35", "Redaction"';
const LABEL_FONT = '"Departure Mono"';
let shownLabels = new Set(), lastDeclutter = 0, labelPlan = [];
// how near the ways come to a box (aside.js), each with the strand that runs beside it
let red = null;   // the ways of this picture, once something is laid on it
const redOn = (v, sem) => (red ??= !sem || !(sem.routes > 0) || arrQuiet() ? new Float64Array(0) : pieces(((state.original && AGG.base) || AGG).ties.map((o) => ({ n: 1, verts: o.way && o.verts })), 1, v.w, v.h, ([x, y]) => toBuf(v, x, y)));
const redNear = (v) => (v.P >= 4 ? 1 : 2);
const traceOverlap = (q, v, sem) => (selected >= 0 ? 0 : crossed(redOn(v, sem), q, redNear(v), 12 / bufToCss(v, 1)));
// Where land is, as the shader draws it, so that a title can step off its own shore: how much of it there is above and to the left of
// each place, so that any box is asked with four numbers. Land that stands up covers what lies behind it.
let shore = { of: -1 }, stepped = { of: '', to: [] };
function landAt(sem) {
  if (shore.of !== R.fields) {
    const { D, m, wide } = ground();
    // and the roads between the books: how much of them is at each half step of that grid (splatCurrents)
    const cell = wide / 2, side = (m - 1) * 2, E = new Float32Array(side * side), F = (state.original && AGG.base?.flowArr) || AGG.flowArr || [];
    for (let i = 0; i < F.length; i += 12) {   // every third print is close enough
      const gx = (F[i] - bounds[0]) / cell, gy = (F[i + 1] - bounds[1]) / cell, sig = F[i + 2] / cell, amp = 3 * F[i + 3], far = 2.5 * sig;
      for (let y = Math.max(0, Math.ceil(gy - far)); y <= Math.min(side - 1, gy + far); y++) {
        for (let x = Math.max(0, Math.ceil(gx - far)); x <= Math.min(side - 1, gx + far); x++) E[y * side + x] += amp * Math.exp(-((x - gx) ** 2 + (y - gy) ** 2) / (2 * sig * sig));
      }
    }
    shore = { of: R.fields, D, E, m, cell, side, tone: 0, up: 0, sum: null, strong: -1, ways: null };
  }
  const L = shore, tone = Math.max(0.025, Math.floor((0.07 / Math.max(0.071, sem.fieldW)) * 40) / 40);   // the first tone the shader prints, in steps
  const up = hill.to && shownP >= 4 && canRise() ? Math.round(high / L.cell) : 0;   // how many rows of this grid the highest land stands up
  if (tone !== L.tone || up !== L.up) {
    const { D, m, side } = L, far = -Math.log(1 - Math.min(0.99, tone)), sum = new Int32Array((side + 1) * (side + 1)), tier = new Uint8Array(side * side);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const i = (y >> 1) * m + (x >> 1), dx = x & 1, dy = y & 1, d = (D[i] + D[i + dx] + D[i + dy * m] + D[i + dx + dy * m]) / 4;
      tier[y * side + x] = d > far ? Math.max(1, stepOf(1 - Math.exp(-d))) : 0;
    }
    for (let y = 0; y < side; y++) for (let x = 0, row = 0; x < side; x++) {
      let on = tier[y * side + x] > 0; for (let k = 1; up && !on && k <= 6; k++) { const q = y + Math.round(k * up / 6); on = q < side && tier[q * side + x] >= k; }
      if (on) row++;
      sum[(y + 1) * (side + 1) + x + 1] = sum[y * (side + 1) + x + 1] + row;
    }
    L.tone = tone; L.up = up; L.sum = sum;
  }
  const strong = arrQuiet() ? 0 : Math.round(sem.flowW * 20) / 20, gain = flowGain();
  if (strong !== L.strong || gain !== L.gain) {
    const { E, side } = L, ways = new Float64Array((side + 1) * (side + 1));
    for (let y = 0; y < side; y++) for (let x = 0, row = 0; x < side; x++) {
      const t = (1 - Math.exp(-E[y * side + x] * gain)) * strong;
      if (t > 0.1) row += t;   // the shader prints squares from here on, as large as the tone
      ways[(y + 1) * (side + 1) + x + 1] = ways[y * (side + 1) + x + 1] + row;
    }
    L.strong = strong; L.gain = gain; L.ways = ways;
  }
  return L;
}
const flowGain = () => FGF * (Wc > 1800 ? 0.56 : 0.72);
/** Where the title of a shape stood in the picture before (aside.js), if the land is as it was. */
const held = (c, v, land) => { const l = c.lastStep, by = l && v.scale / l.scale; return l && l.of === `${v.P} ${land.up} ${R.fields}` && by > 0.8 && by < 1.25 ? { ...l, by: Math.abs(by - 1) < 1e-6 ? 1 : by } : null; };
function drawOverlay(v, sem, now) {
  // Overlay canvas runs at 1 CSS pixel per overlay pixel (K = v.P) regardless of dpr so title sizes
  // scale predictably with the viewport at both --scale 1 and --scale 2 while keeping crisp 1-bit pixel type.
  const K = v.P <= 8 ? v.P : 4;
  if (ov.width !== v.w * K || ov.height !== v.h * K) { ov.width = v.w * K; ov.height = v.h * K; }
  ov.style.width = (v.w * v.pd / dpr) + 'px'; ov.style.height = (v.h * v.pd / dpr) + 'px';
  octx.setTransform(1, 0, 0, 1, 0, 0); octx.imageSmoothingEnabled = false;
  octx.clearRect(0, 0, ov.width, ov.height);
  octx.setTransform(K, 0, 0, K, 0, 0);
  red = null;
  if (!state.loaded) return;
  const occ = [];
  // the chrome is part of the sheet: type never runs underneath it (including the 1:1 reading glass)
  for (const id of state.ambient ? ['#caption', '#proposal', '#stamp'] : ['#mast', '.reg', '#colophon', '#tools', '#panel', '#legend', '#search', '#stamp', '#press', '#proposal', '#glass']) {
    const el = $(id); if (!el || el.hidden) continue; const b = el.getBoundingClientRect(), s = dpr / v.pd;
    if (b.width <= 0 || b.height <= 0) continue;
    const m = (id === '#mast' ? 12 : (id === '#glass' ? 10 : 8)) * s; occ.push([b.left * s - m, b.top * s - m, b.right * s + m, b.bottom * s + m]);
  }
  if (lastFree) {
    const s = dpr / v.pd, f = lastFree;
    if (f.x > 1) occ.push([0, 0, f.x * s, v.h]); if (f.x + f.w < Wc - 1) occ.push([(f.x + f.w) * s, 0, v.w, v.h]);
    if (f.y > 1) occ.push([0, 0, v.w, f.y * s]); if (f.y + f.h < Hc - 1) occ.push([0, (f.y + f.h) * s, v.w, v.h]);
  }
  if (below) occ.push([0, v.h - below * dpr / v.pd, v.w, v.h]);   // the app's line lies over the sheet there
  const own = notesAt?.(); if (own) occ.push(own.map((n) => n * dpr / v.pd)); // the page of your notes
  const hit = (r, list = occ) => list.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
  const letterOcc = [];
  const placedMotifs = new Set(), placedMotifNames = new Set();
  state.titleHits = []; state.atEdge = [];
  const sortActive = !state.original && (!!ARR.st.sort || !!(ARR.anim && ARR.anim.isSort));
  // Identify primary motif(s) targeted by an arrangement so the subject's large title ALWAYS stays placed first
  const agentSubjects = new Set();
  if (!state.original && ARR.list.length) {
    if (ARR.st.develop) { const tg = resolveTarget(ARR.st.develop.t); if (tg.c >= 0) agentSubjects.add(tg.c); }
    if (ARR.st.mask) { const tg = resolveTarget(ARR.st.mask.t); if (tg.c >= 0) agentSubjects.add(tg.c); }
    for (const m of ARR.st.moved) if (m.c >= 0) agentSubjects.add(m.c);
    if (!agentSubjects.size && ARR.st.figures.length) {
      const tg = resolveTarget(ARR.st.figures[0].t); if (tg.c >= 0) agentSubjects.add(tg.c);
    }
  }
  // cluster titles: placed BEFORE agent figure captions so no agent bracket or caption ever evicts a subject title.
  if (sem.titleFade > 0.01 && !sortActive && !hasAlone() && C > 0) {
    // Own works always rank ahead of borrowed books for the large serif letters; if space is tight, a book goes small first.
    const ownRank = (c) => (g.clusters[c.k]?.ownWork || 0);
    const bySize = CL.slice().sort((a, b) => {
      const ao = ownRank(a), bo = ownRank(b);
      if ((ao > 0) !== (bo > 0)) return ao > 0 ? -1 : 1;
      if (ao > 0 && bo > 0 && ao !== bo) return ao - bo;
      return b.size - a.size;
    });
    const maxS = Math.max(1, ...CL.map((c) => c.size));
    const farCount = Math.min(C, Wc < 980 ? 3 : 4);
    const majorN = ratio() <= 1.22 ? farCount : clamp(Math.round(farCount * Math.pow(ratio(), 1.55) * Math.min(1, (Wc / 1440) ** 1.1)), farCount, C);
    const majorSet = new Set(bySize.slice(0, majorN).map((c) => c.k));
    for (const ck of agentSubjects) majorSet.add(ck);
    // Own works place first, then agent-targeted motifs, then remaining books by size
    const order = bySize.slice().sort((a, b) => {
      const ao = ownRank(a), bo = ownRank(b);
      if ((ao > 0) !== (bo > 0)) return ao > 0 ? -1 : 1;
      if (ao > 0 && bo > 0 && ao !== bo) return ao - bo;
      return (agentSubjects.has(b.k) ? 1 : 0) - (agentSubjects.has(a.k) ? 1 : 0) || b.size - a.size;
    });
    const coreK = v.P === 2 ? 1.35 : (v.P === 1 ? 1.0 : 1.08);
    const centers = CL.map((c) => { const [bx, by] = toBuf(v, c.x, c.y); return [bx, by, Math.max(v.P >= 4 ? 5.5 : 8, c.core * v.scale * coreK), c.size / maxS]; });
    const cores = centers.map(([bx, by, rr]) => [bx - rr, by - rr, bx + rr, by + rr]);
    const hitCore = (q) => cores.some((o) => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]);
    // Pre-sample heavy current bundle points so major titles prefer clear paper beside their region
    const flowPts = [];
    if (sem.flowW > 0.1) {
      for (const p of AGG.streams) {
        if (!p.pts || p.n < 18) continue;
        const w = Math.sqrt(p.n) * 0.12;
        for (let i = 4; i <= KB - 3; i += 6) {
          const [fx, fy] = toBuf(v, p.pts[2 * i], p.pts[2 * i + 1]);
          flowPts.push([fx, fy, w]);
        }
      }
    }
    // Quietness score: penalize candidate boxes close to dense neighbouring motif cores and heavy sea currents
    const clutterAt = (q, ownK) => {
      const qx = (q[0] + q[2]) * 0.5, qy = (q[1] + q[3]) * 0.5;
      const sx1 = q[0] + (q[2] - q[0]) * 0.2, sx2 = q[2] - (q[2] - q[0]) * 0.2;
      let sc = 0;
      for (let m = 0; m < centers.length; m++) {
        if (m === ownK) continue;
        const [cx, cy, rr, w] = centers[m];
        const d = Math.min(Math.hypot(qx - cx, qy - cy), Math.hypot(sx1 - cx, qy - cy), Math.hypot(sx2 - cx, qy - cy)) + 6;
        sc += (w * (rr + 12)) / d;
      }
      for (let i = 0; i < flowPts.length; i++) {
        const [fx, fy, fw] = flowPts[i];
        const d = Math.min(Math.hypot(qx - fx, qy - fy), Math.hypot(sx1 - fx, qy - fy), Math.hypot(sx2 - fx, qy - fy)) + 8;
        if (d < 28) sc += fw / (d * 0.35);
      }
      return sc;
    };
    const cands = (rr, w, h) => {
      const d = rr + 2.5, dx = rr * 0.78 + 2.5, dy = rr * 0.78 + 2;
      return [
        // Ring 1: cardinal & diagonal right beside the motif
        [d + w / 2, 0], [-d - w / 2, 0], [0, -d - h / 2], [0, d + h / 2],
        [dx + w / 2, -dy - h / 2], [-dx - w / 2, -dy - h / 2], [dx + w / 2, dy + h / 2], [-dx - w / 2, dy + h / 2],
        // Ring 1b: edge-aligned above/below & lifted diagonals so titles clear tight elbows into open paper
        [w * 0.36, -d - h / 2], [-w * 0.36, -d - h / 2], [w * 0.36, d + h / 2], [-w * 0.36, d + h / 2],
        [dx + w * 0.55, -dy * 1.45 - h / 2], [-dx - w * 0.55, -dy * 1.45 - h / 2],
        // Ring 2: slightly further clear pocket
        [d * 1.28 + w / 2, 0], [-d * 1.28 - w / 2, 0], [0, -d * 1.28 - h / 2], [0, d * 1.28 + h / 2],
        [dx * 1.3 + w / 2, -dy * 1.3 - h / 2], [-dx * 1.3 - w / 2, -dy * 1.3 - h / 2],
        [dx * 1.3 + w / 2, dy * 1.3 + h / 2], [-dx * 1.3 - w / 2, dy * 1.3 + h / 2],
        // Ring 3: outer clear paper pocket (paired with a quiet dotted leader)
        [d * 1.62 + w / 2, 0], [-d * 1.62 - w / 2, 0], [0, -d * 1.62 - h / 2], [0, d * 1.62 + h / 2],
        [dx * 1.68 + w / 2, -dy * 1.68 - h / 2], [-dx * 1.68 - w / 2, -dy * 1.68 - h / 2],
        [dx * 1.68 + w / 2, dy * 1.68 + h / 2], [-dx * 1.68 - w / 2, dy * 1.68 + h / 2],
      ];
    };
    const labelPx = Wc >= 2200 ? 15 : (Wc >= 1850 ? 13 : 11);
    const minorBmp = (c) => {
      if (v.P >= 4) {
        const b = coarse(nameOf(c), 'tab');
        return { ...b, k: K, w: Math.ceil((b.w * b.sc) / K), h: Math.ceil((b.h * b.sc) / K) };
      }
      const b = makeBitmap(caps(nameOf(c)), LABEL_FONT, labelPx, 'tab');
      return { ...b, k: K, sc: 1, w: Math.ceil(b.w / K), h: Math.ceil(b.h / K) };
    };
    const laid = [], land = ARR.anim ? null : landAt(sem);
    // Names that stood somewhere in the picture before are there again while the sheet is moved. All of them come first, so that
    // none takes the place of another.
    const stays = new Map();
    for (const c of order) {
      const h = land && c.lastPlace && held(c, v, land); if (!h) continue;
      const [bx, by] = toBuf(v, c.x, c.y), x = Math.round(bx + h.at[0] * h.by - h.w / 2), y = Math.round(by + h.at[1] * h.by - h.h / 2), q = [x, y, x + h.w, y + h.h];
      if (x < 2 || y < 2 || q[2] > v.w - 2 || q[3] > v.h - 2 || hit(q)) continue;
      stays.set(c, q); occ.push(q);
    }
    order.forEach((c) => {
      const [bx, by] = toBuf(v, c.x, c.y), rr = Math.max(v.P >= 4 ? 5.5 : 8, c.core * v.scale * coreK);
      if (bx < -v.w * 0.3 || by < -v.h * 0.3 || bx > v.w * 1.3 || by > v.h * 1.3) return;
      const isMajor = majorSet.has(c.k);
      const options = [];
      if (isMajor) {
        // Scale major serif titles with the viewport: 3.0%–3.5% of the shorter side, never under 22 px.
        const weightRatio = ownRank(c) > 0 ? 1 : (c.size / maxS);
        const frac = v.P >= 4 ? (0.030 + 0.005 * weightRatio) : (0.028 + 0.007 * Math.sqrt(weightRatio));
        const cssPx = titlePx(frac);
        const sizes = [...new Set([cssPx, Math.max(22, Math.round(cssPx * 0.9))])];
        for (const px of sizes) {
          options.push(() => {
            const b = makeBitmap(nameOf(c), TITLE_FONT, px, 'plate', null, 700);
            return { ...b, k: K, sc: 1, w: Math.ceil(b.w / K), h: Math.ceil(b.h / K), tag: 'T' + px };
          });
        }
      }
      options.push(() => ({ ...minorBmp(c), tag: 'm' }));
      let placed = null;
      const maxOwnAway = 112 / bufToCss(v, 1);
      const boxDist = (q, cx, cy, tall = 0) => Math.hypot(Math.max(q[0] - cx, 0, cx - q[2]), Math.max(q[1] - cy, 0, cy - tall - q[3]));
      const nearerOther = (q, riseArr) => {
        const ownD = boxDist(q, bx, by, riseArr ? riseArr[c.k] : 0);
        if (ownD <= maxOwnAway) return false;
        for (let m = 0; m < centers.length; m++) {
          if (m === c.k) continue;
          if (boxDist(q, centers[m][0], centers[m][1], riseArr ? riseArr[m] : 0) < ownD) return true;
        }
        return false;
      };
      const curRise = land && land.up ? CL.map((cl) => stepOf(toneOn(cl.x, cl.y)) / 6 * land.up * land.cell * v.scale) : null;
      const tryOne = (b, ci, relax = false) => {
        // the only book has its name right below it
        const list = (b.places ||= [...(only ? [[((only[0] + only[2]) / 2 - c.x) * v.scale, Math.ceil((only[3] - c.y) * v.scale) + 1 + b.h / 2]] : []), ...cands(rr, b.w, b.h)]);
        if (ci >= list.length) return null;
        const [ox, oy] = list[ci];
        const x = Math.round(bx + ox - b.w / 2), y = Math.round(by + oy - b.h / 2), q = [x, y, x + b.w, y + b.h];
        if (q[0] < 2 || q[1] < 2 || q[2] > v.w - 2 || q[3] > v.h - 2) return null;
        // Strict clearance between titles (no two titles touch), NEVER cover any motif hub/core,
        // and never strand a title far from its own shape beside another shape.
        const my = v.P >= 4 ? (relax ? 1.5 : 2.5) : 2;
        const mx = (b.tag && b.tag[0] === 'T') ? (relax ? 3 : 5) : (v.P >= 4 ? 2 : 3);
        const qm = [q[0] - mx, q[1] - my, q[2] + mx, q[3] + my];
        if (hit(qm) || hitCore(q) || nearerOther(q, curRise)) return null;
        return q;
      };
      const maxCi = 30, stay = stays.get(c);
      if (stay) occ.splice(occ.indexOf(stay), 1);
      if (c.lastPlace) {
        const o = options.find((f) => f().tag === c.lastPlace.tag);
        if (o && stay && o().w === stay[2] - stay[0] && o().h === stay[3] - stay[1]) placed = { b: o(), q: stay, ci: c.lastPlace.ci };
        else if (o) {
          const b = o(), q = tryOne(b, c.lastPlace.ci, false);
          if (q && (!isMajor || traceOverlap(q, v, sem) === 0)) placed = { b, q, ci: c.lastPlace.ci };
        }
      }
      for (let oi = 0; !placed && oi < options.length; oi++) {
        const b = options[oi]();
        const isTitleOpt = b.tag && b.tag[0] === 'T';
        let bestClean = null, bestAny = null;
        const search = (relax) => {
          for (let ci = 0; ci < maxCi; ci++) {
            const q = tryOne(b, ci, relax); if (!q) continue;
            const tr = traceOverlap(q, v, sem);
            const ringPen = ci >= 20 ? 0.55 : ci >= 12 ? 0.25 : ci >= 8 ? 0.12 : ci >= 4 ? 0.06 : 0;
            const score = clutterAt(q, c.k) + ringPen + tr * 14;
            if (tr === 0) { if (!bestClean || score < bestClean.score) bestClean = { b, q, ci, score }; }
            else { if (!bestAny || score < bestAny.score) bestAny = { b, q, ci, score }; }
          }
        };
        search(false);
        if (!bestClean && isTitleOpt && isMajor) search(true);
        // Strongly prefer a spot completely clear of red routes; only fall back if no trace-free spot exists
        if (bestClean) placed = bestClean;
        else if (bestAny && (!isTitleOpt || oi === options.length - 1)) placed = bestAny;
      }
      if (!placed && C <= 16) {
        // On small live archives, never drop a work/cluster title if a non-overlapping, in-bounds pocket exists
        const b = options[options.length - 1]();
        const list = cands(rr, b.w, b.h);
        for (let ci = 0; ci < list.length && !placed; ci++) {
          const [ox, oy] = list[ci];
          const x = Math.round(clamp(bx + ox - b.w / 2, 2, Math.max(2, v.w - b.w - 2)));
          const y = Math.round(clamp(by + oy - b.h / 2, 2, Math.max(2, v.h - b.h - 2)));
          const q = [x, y, x + b.w, y + b.h];
          const qm = [q[0] - 2, q[1] - 1, q[2] + 2, q[3] + 1];
          if (!hit(qm) && q[2] <= v.w - 2 && q[3] <= v.h - 2) placed = { b, q, ci };
        }
      }
      if (!placed) { c.lastPlace = null; return; }
      c.lastPlace = { tag: placed.b.tag, ci: placed.ci };
      occ.push(placed.q); letterOcc.push(placed.q); laid.push({ c, placed, bx, by, rr });
    });
    // Once all have their place, a title that lies on land or across a road steps straight off it to free paper, or else to the nearest there is around
    // its shape. No other title moves, and it never comes nearer to the middle of another shape than to its own. Land that stands up
    // is seen from its middle on the map to as much further up as it stands (rise).
    const settled = land ? [v.P, v.scale, v.cx, v.cy, land.tone, land.up, land.strong, land.gain, R.fields, ...occ].join(' ') : '';   // the same sheet has the same answer
    const cell = (mid, half, from) => (n) => clamp(Math.round((mid + (n - half) / v.scale - from) / land.cell), 0, land.side);
    if (settled !== stepped.of) stepped = { of: settled, to: !land ? [] : stepAside(laid.map(({ c, placed: { q }, bx, by }) => ({ of: c.k, q, x: bx, y: by, held: held(c, v, land) })), {
      sheet: { wide: v.w, high: v.h, atX: cell(v.cx, v.hx, bounds[0]), atY: cell(v.cy, v.hy, bounds[1]) }, land, taken: occ, cores, centers,
      reach: CL.map((c) => Math.max(c.r * 1.12, c.core * 1.55, 28) * v.scale), rise: land.up ? CL.map((c) => stepOf(toneOn(c.x, c.y)) / 6 * land.up * land.cell * v.scale) : null,
      red: redOn(v, sem), pad: redNear(v), strand: 12 / bufToCss(v, 1), beside: 120 / bufToCss(v, 1),   // of the window’s pixels, not of the drawing’s
    }) };
    stepped.to.forEach((to, i) => { if (to) to.forEach((n, k) => { laid[i].placed.q[k] = n; }); });
    if (land) laid.forEach(({ c, placed: { q }, bx, by }, i) => {
      const h = held(c, v, land), at = [(q[0] + q[2]) / 2 - bx, (q[1] + q[3]) / 2 - by];
      if (h && h.w === q[2] - q[0] && Math.hypot(at[0] - h.at[0] * h.by, at[1] - h.at[1] * h.by) < 2) return;   // it was held
      c.lastStep = { at, w: q[2] - q[0], h: q[3] - q[1], scale: v.scale, of: `${v.P} ${land.up} ${R.fields}` };
    });
    const finalRise = land && land.up ? CL.map((cl) => stepOf(toneOn(cl.x, cl.y)) / 6 * land.up * land.cell * v.scale) : null;
    const maxFinalAway = 115 / bufToCss(v, 1);
    const farFromBox = (q, cx, cy, tall = 0) => Math.hypot(Math.max(q[0] - cx, 0, cx - q[2]), Math.max(q[1] - cy, 0, cy - tall - q[3]));
    const dropFrom = (arr, item) => { const idx = arr.indexOf(item); if (idx >= 0) arr.splice(idx, 1); };
    for (const [i, { c, placed, bx, by, rr }] of laid.entries()) {
      const q = placed.q;
      const onSheet = bx >= 0 && by >= 0 && bx <= v.w && by <= v.h;
      if (onSheet) {
        const ownD = farFromBox(q, bx, by, finalRise ? finalRise[c.k] : 0);
        if (ownD > maxFinalAway && centers.some(([ox, oy], m) => m !== c.k && farFromBox(q, ox, oy, finalRise ? finalRise[m] : 0) < ownD)) {
          c.lastPlace = null;
          c.lastStep = null;
          dropFrom(occ, q);
          dropFrom(letterOcc, q);
          continue;
        }
      }
      placedMotifs.add(c.k); placedMotifNames.add(c.name.trim().toLowerCase());
      if (begun(c.k) > 0.5) state.titleHits.push({ c: c.k, x0: q[0], y0: q[1], x1: q[2], y1: q[3], stepped: !!stepped.to[i] });
      const b = placed.b, x = placed.q[0], y = placed.q[1];
      const tf = sem.titleFade * begun(c.k); if (tf < 0.03) continue;
      // Measure the final gap after titles move clear of red lines.
      if (onSheet && tf > 0.4) {
        const qx = clamp(bx, x, x + b.w), qy = clamp(by, y, y + b.h);
        const dx = bx - qx, dy = by - qy, dist = Math.hypot(dx, dy);
        if (dist > rr + 4 && (placed.ci >= 12 || bufToCss(v, dist - rr) > 24)) {
          const ux = dx / dist, uy = dy / dist;
          const s0 = 2, s1 = dist - rr - 2;
          octx.fillStyle = pal().ink;
          for (let t = s0; t <= s1; t += 2) octx.fillRect(Math.round(qx + ux * t), Math.round(qy + uy * t), 1, 1);
        }
      }
      if (b.k > 1) {
        octx.setTransform(1, 0, 0, 1, 0, 0);
        drawFaded({ ...b, w: b.c.width, h: b.c.height }, Math.round(x * K), Math.round(y * K), tf, v, K, b.sc || 1);
        octx.setTransform(K, 0, 0, K, 0, 0);
      } else drawFaded(b, x, y, tf, v);
    }
  } else if (v.P === 1 && !sortActive && !state.ambient && !hasAlone()) {
    // At 1:1 grain, anchor a quiet motif header so the reader always knows which continent they are inside
    // (The app's card says it of what you chose, and by the book it is in: the shape may be named after another.)
    const ctxC = selected < 0 ? nearestCluster(cam.x, cam.y) : HOSTED ? -1 : comm[selected];
    if (ctxC >= 0 && begun(ctxC) > 0.5) {
      const hdrPx = Math.max(22, Math.round(Math.min(Wc, Hc) * 0.028));
      const b = makeBitmap(nameOf(CL[ctxC]), TITLE_FONT, hdrPx, 'plate', null, 700);
      const cxH = lastFree ? (lastFree.x + lastFree.w / 2) * dpr / v.pd : v.w / 2;
      const hx = Math.round(clamp(cxH - b.w / 2, 10, v.w - b.w - 10));
      const hy = EMBED ? 12 : 30;
      const hr = [hx - 3, hy - 2, hx + b.w + 3, hy + b.h + 2];
      if (!hit(hr)) {
        occ.push(hr); letterOcc.push(hr);
        octx.drawImage(b.c, hx, hy);
      }
    }
  }
  // Agent figures laid out AFTER motif titles: captions avoid chrome, motif titles, sibling captions, and red traces
  for (const r of layoutFigures(v, occ, sem)) { occ.push(r); letterOcc.push(r); }
  // the off-sheet index: drawn relations whose far end is off the sheet are named at the margin, grouped by motif
  if (focusNode >= 0 && focusRel && !state.ambient) {
    const [fx, fy] = toBuf(v, X[focusNode], Y[focusNode]), s = dpr / v.pd, f = lastFree || { x: 0, y: 0, w: Wc, h: Hc };
    const m = 14, x0 = (f.x + m) * s, y0 = (f.y + m) * s, x1 = (f.x + f.w - m) * s, y1 = (f.y + f.h - m) * s;   // the margin of what the app leaves free
    const gm = new Map();
    for (const [j] of focusRel.drawn) {
      const [jx, jy] = toBuf(v, X[j], Y[j]);
      if (jx >= f.x * s && jy >= f.y * s && jx < (f.x + f.w) * s && jy < (f.y + f.h) * s) continue;
      const o = gm.get(comm[j]) || { n: 0, x: 0, y: 0 }; o.n++; o.x += jx; o.y += jy; gm.set(comm[j], o);
    }
    for (const [c, o] of [...gm.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 10)) {
      const tx = o.x / o.n, ty = o.y / o.n, dx = tx - fx, dy = ty - fy;
      const tX = dx > 0 ? (x1 - fx) / dx : dx < 0 ? (x0 - fx) / dx : Infinity, tY = dy > 0 ? (y1 - fy) / dy : dy < 0 ? (y0 - fy) / dy : Infinity;
      const t = Math.min(tX, tY); if (!isFinite(t) || t <= 0) continue;
      const ex = fx + dx * t, ey = fy + dy * t;
      const offPx = Wc >= 2200 ? 15 : (Wc >= 1850 ? 13 : 11);
      const said = `${nameOf(CL[c])} ${o.n}`, rawB = v.P >= 4 ? coarse(said, 'tab', pal().ink) : makeBitmap(caps(said), LABEL_FONT, offPx, 'tab', pal().ink), sc = rawB.sc || 1;
      const bw = Math.ceil((rawB.w * sc) / K), bh = Math.ceil((rawB.h * sc) / K);
      if (bw > x1 - x0) continue;
      const px = clamp(ex - bw / 2, x0, x1 - bw), py = clamp(ey - bh / 2, y0, y1 - bh), page = own?.map((n) => n * dpr / v.pd);
      // beside the page of your notes, where it would lie on that; and where that takes up the whole side, the nearest free place round the margin
      const open = (places) => places.filter(([a, b]) => a >= x0 && b >= y0 && a + bw <= x1 && b + bh <= y1).map(([a, b]) => [Math.round(a), Math.round(b)])
        .map(([a, b]) => [a - 1, b - 1, a + bw + 1, b + bh + 1]).find((r) => !hit(r));
      const round = () => {
        const all = [], step = 6 * s;
        for (let a = x0; a <= x1 - bw; a += step) all.push([a, y0], [a, y1 - bh]);
        for (let b = y0; b <= y1 - bh; b += step) all.push([x0, b], [x1 - bw, b]);
        return all.sort((m, n) => Math.hypot(m[0] - px, m[1] - py) - Math.hypot(n[0] - px, n[1] - py));
      };
      const q = open([[px, py], ...(page ? [[page[0] - bw - 2, py], [page[2] + 2, py], [px, page[1] - bh - 2], [px, page[3] + 2]] : [])]) || open(round());
      if (!q) continue;
      const x = q[0] + 1, y = q[1] + 1;
      occ.push(q); letterOcc.push(q); state.atEdge.push(q);
      if (K > 1) {
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.drawImage(rawB.c, 0, 0, rawB.w, rawB.h, Math.round(x * K), Math.round(y * K), rawB.w * sc, rawB.h * sc);
        octx.setTransform(K, 0, 0, K, 0, 0);
      } else octx.drawImage(rawB.c, x, y);
    }
  }
  // the sheet's rule: ticks every 8 buffer pixels, inset from corner crop marks, printed in the plate's field ink
  if (!EMBED) {
    octx.fillStyle = pal().field;
    const inset = Math.max(8, Math.round(28 * dpr / v.pd));
    const ox = ((v.hx - v.ax) % 8 + 8) % 8, oy = ((v.hy - v.ay) % 8 + 8) % 8;
    for (let x = ox; x < v.w; x += 8) { const big = (((x - v.hx + v.ax) / 8) % 8 + 8) % 8 === 0; if (x < inset || x > v.w - inset) continue; octx.fillRect(x, 0, 1, big ? 2 : 1); octx.fillRect(x, v.h - (big ? 2 : 1), 1, big ? 2 : 1); }
    for (let y = oy; y < v.h; y += 8) { const big = (((y - v.hy + v.ay) / 8) % 8 + 8) % 8 === 0; if (y < inset || y > v.h - inset) continue; octx.fillRect(0, y, big ? 2 : 1, 1); octx.fillRect(v.w - (big ? 2 : 1), y, big ? 2 : 1, 1); }
  }
  // node labels (Departure Mono on its native 11-px grid = one buffer pixel per font pixel)
  const focOn = focusActive();
  if ((v.P <= 2 || focOn) && !sortActive) {
    const isDupMotif = (i) => {
      if (i === focusNode || i === hover || linkEdge >= 0 || (litSet && litSet.has(i))) return false;
      if (placedMotifs.has(comm[i]) && T.nodeType[i] === 7) return true;
      return placedMotifNames.has(nameThere(i).trim().toLowerCase());
    };
    const max = state.ambient ? (v.P === 2 ? 8 : 12) : (v.P === 2 ? clamp(Math.round(Wc * Hc / 32000), 20, 48) : 32);
    const labelPos = (bx, by, s, b, side, marked = false) => {
      const gap = (s >> 1) + (marked ? (v.P >= 4 ? 6 : 9) : (v.P >= 4 ? 4 : 3));
      const midY = K > 1 ? Math.round(by - b.h / 2) : Math.round(by - 0.5 - b.baseline + 4);
      if (side === 1) return [Math.round(bx - gap - b.w + 0.5), midY];
      if (side === 2) return [Math.round(bx - b.w / 2), Math.round(by - gap - b.h)];
      if (side === 3) return [Math.round(bx - b.w / 2), Math.round(by + gap + 1)];
      return [Math.round(bx + gap - 0.5), midY];
    };
    const isMarked = (i) => i === selected || (linkEdge >= 0 && (i === src[linkEdge] || i === dst[linkEdge]));
    const focusKey = `${focusNode}|${linkEdge}|${litSet ? litSet.size : -1}|${selected}`;
    const declutterMs = state.camMoving ? 55 : 95;
    if (now - lastDeclutter > declutterMs || state.lastLabelP !== v.P || state.lastFocus !== focusKey) {
      state.lastLabelP = v.P;
      state.lastFocus = focusKey;
      lastDeclutter = now;
      const plan = [], next = new Set(), usedTexts = new Set();
      const planOcc = occ.slice();
      const want = [];
      if (linkEdge >= 0) { want.push(src[linkEdge], dst[linkEdge]); }
      else if (focusNode >= 0) { want.push(focusNode); if (focusRel) for (const [j] of focusRel.drawn) want.push(j); }
      else if (litSet) {
        const ls = [...litSet].sort((a, b) => ((g.nodes[b].ref ? 1 : 0) - (g.nodes[a].ref ? 1 : 0)) || T.nodeWeight[b] - T.nodeWeight[a]);
        for (const j of ls) want.push(j);
      } else {
        if (hover >= 0) want.push(hover);
        for (const i of shownLabels) want.push(i);
        const lim = Math.min(N, v.P === 2 ? Math.min(sem.showCount, 900) : sem.showCount);
        for (let k = 0; k < lim; k++) want.push(byW[k]);
      }
      const cap = linkEdge >= 0 ? 2 : (litSet && focusNode < 0) ? 24 : focOn ? 22 : max;
      const seen = new Set();
      for (const i of want) {
        if (seen.has(i) || plan.length >= cap) continue; seen.add(i);
        if (isDupMotif(i) || (v.P === 2 && !focOn && plan.length >= 20 && !isBook(i))) continue;   // the last places are for books
        const s = sizeOf(i, sem, focOn); if (!s) continue;
        if (focOn && focus[i] < 150 && i !== hover) continue;
        const [bx, by] = seenAt(v, i);
        if (bx < -20 || by < -10 || bx > v.w + 10 || by > v.h + 10) continue;
        const whole = g.nodes[i].label || g.nodes[i].id, text = hasAlone() ? fitName(whole, linkEdge >= 0 ? 54 : 44) : nameThere(i);   // the names of the islands are gone then
        const tk = `${comm[i]} ${whole.trim().toLowerCase()}`;
        if (usedTexts.has(tk) && linkEdge < 0) continue;
        const nodePx = Wc >= 2200 ? 15 : (Wc >= 1850 ? 13 : 11);
        const rawB = makeBitmap(text, LABEL_FONT, nodePx, 'tab', (T.nodeType[i] === 9) ? pal().red : null);
        const b = K > 1 ? { ...rawB, k: K, w: Math.ceil(rawB.w / K), h: Math.ceil(rawB.h / K), baseline: rawB.baseline / K } : rawB;
        let chosen = null, chosenTr = Infinity;
        for (let side = 0; side < 4; side++) {
          const [x, y] = labelPos(bx, by, s, b, side, isMarked(i));
          const r = [x - 1, y - 1, x + b.w + 1, y + b.h + 1];
          if (r[0] < 3 || r[1] < 3 || r[2] > v.w - 3 || r[3] > v.h - 3) continue;
          if (hit(r, planOcc)) continue;
          const tr = v.P === 2 ? traceOverlap(r, v, sem) : 0;
          if (tr < chosenTr) { chosen = { side, r }; chosenTr = tr; if (tr === 0) break; }
        }
        if (!chosen) continue;
        planOcc.push(chosen.r); usedTexts.add(tk); plan.push([i, b, tk, chosen.side]); next.add(i);
      }
      shownLabels = next; labelPlan = plan;
    }
    const drawOcc = occ.slice(), drawnTexts = new Set();
    for (const [i, b, tk, side] of labelPlan) {
      if (isDupMotif(i) || (drawnTexts.has(tk) && linkEdge < 0)) continue;
      const s = sizeOf(i, sem, focOn); if (!s) continue;
      const [bx, by] = seenAt(v, i);
      const [x, y] = labelPos(bx, by, s, b, side, isMarked(i));
      const r = [x - 1, y - 1, x + b.w + 1, y + b.h + 1];
      if (r[0] < 3 || r[1] < 3 || r[2] > v.w - 3 || r[3] > v.h - 3) continue;
      if (hit(r, drawOcc)) continue;
      drawOcc.push(r); letterOcc.push(r); drawnTexts.add(tk);
      if (b.k > 1) {
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.drawImage(b.c, Math.round(x * K), Math.round(y * K));
        octx.setTransform(K, 0, 0, K, 0, 0);
      } else octx.drawImage(b.c, x, y);
    }
  } else { shownLabels.clear(); labelPlan = []; }
  drawArrangement(v, K, letterOcc);
  nameLand(v, K, placedMotifNames, letterOcc);
}
/** From afar few names have room: the land under your hand says its own, in paper on ink, and over everything else. */
function nameLand(v, K, written, letters) {
  const far = v.P >= 4, at = state.land || (far && hover >= 0 && selected < 0 && !hasAlone() && !sortedOut() ? { i: hover, name: g.nodes[hover].label || g.nodes[hover].id, x: X[hover], y: Y[hover] } : null);
  state.named = null;
  if (!at || state.ambient || cam.drag || written.has(at.name.trim().toLowerCase()) || shownLabels.has(at.i)) return;
  const b = txt(v, fitName(at.name, 54), pal().paper, 'bare'), [bx, by] = landSeen(v, at), px = far ? 2 : 4, w = b.w + 2 * px, h = b.h + 2 * px, off = far ? 5 : 12;
  const places = [[bx - w / 2, by - off - h], [bx - w / 2, by + off], [bx + off, by - h / 2], [bx - off - w, by - h / 2]]
    .map(([x, y]) => [Math.round(clamp(x, 2, Math.max(2, v.w - w - 2))), Math.round(clamp(y, 2, Math.max(2, v.h - h - 2 - foot() * dpr / v.pd)))]);
  const lies = ([x, y]) => letters.reduce((n, o) => n + (x < o[2] && x + w > o[0] && y < o[3] && y + h > o[1]), 0) + 9 * (Math.abs(bx - x - w / 2) < w / 2 + 3 && Math.abs(by - y - h / 2) < h / 2 + 3);
  const [x, y] = places.reduce((a, q) => (lies(q) < lies(a) ? q : a));
  octx.fillStyle = pal().ink; octx.fillRect(x, y, w, h);
  drawTxt(b, x + px, y + px, K);
  state.named = { name: at.name, box: [x, y, x + w, y + h] };
}
function shortLabel(i, ctxNode = -1) {
  let s = g.nodes[i].label || g.nodes[i].id;
  // When a work/parent node is focused, drop the repeated parent prefix so passage locators stay distinct
  if (ctxNode >= 0 && i !== ctxNode) {
    const base = (g.nodes[ctxNode].label || '').trim();
    if (base.length >= 6 && s.startsWith(base)) {
      const rest = s.slice(base.length).replace(/^\s*(?:·|—|-|:)\s*/, '');
      if (rest.length > 0) s = rest;
    }
  }
  return fitName(s, 38);
}
/** In its own shape, where the book has been named. */
const nameThere = (i) => fitName(ownName(g.nodes[i].label || g.nodes[i].id, CL[comm[i]].name), 38);

// ------------------------------------------------------------------ DOM dissolves (12 fps, Bayer order)
let TILES = [];
function makeTiles() {
  const cell = Math.max(1, Math.round(2 * dpr)), S = 8 * cell;
  TILES = Array.from({ length: 17 }, (_, l) => {
    const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'); x.fillStyle = '#000';
    for (let yy = 0; yy < 8; yy++) for (let xx = 0; xx < 8; xx++) if (BAYER8[yy][xx] < l * 4) x.fillRect(xx * cell, yy * cell, cell, cell);
    return `url(${c.toDataURL()})`;
  });
  document.documentElement.style.setProperty('--tile', `${S / dpr}px`);
  document.documentElement.style.setProperty('--d50', TILES[8]);
  document.documentElement.style.setProperty('--d25', TILES[4]);
  document.documentElement.style.setProperty('--d12', TILES[2]);
}
const reducedMQ = matchMedia('(prefers-reduced-motion: reduce)');
let REDUCED = reducedMQ.matches;
if (reducedMQ.addEventListener) reducedMQ.addEventListener('change', (e) => { REDUCED = e.matches; });
function develop(el, show, ms = 420, done) {
  clearInterval(el._dev);
  el.style.pointerEvents = show ? '' : 'none';   // it is closed from the first moment, though it can be seen for a while
  if (!state.deco || REDUCED) { el.hidden = !show; el.style.maskImage = el.style.webkitMaskImage = ''; done && done(); return; }
  el.hidden = false;
  const frames = Math.max(2, Math.round(ms / 1000 * 12)); let k = 0;
  const set = (l) => { const t = l >= 16 ? '' : TILES[l]; el.style.maskImage = t; el.style.webkitMaskImage = t; };
  set(show ? 0 : 16);
  el._dev = setInterval(() => {
    k++; const f = k / frames, l = Math.round((show ? f : 1 - f) * 16);
    set(l);
    if (k >= frames) { clearInterval(el._dev); if (!show) el.hidden = true; set(16); if (!show) el.hidden = true; done && done(); }
  }, 1000 / 12);
}

// ------------------------------------------------------------------ app state
const state = { loaded: false, deco: Q.get('deco') !== '0', hud: false, legend: false, ambient: false, camMoving: false, wipe: 1e9, wipeT: 0, palOld: null };
if (Q.get('hud') === '1') state.hud = true;
let level = { cur: 1, prev: null, t0: 0 };
const TRANS_MS = 460;

// ------------------------------------------------------------------ camera
let flyStart = 0;
function flyTo(x, y, z, opts = {}) {
  const tz = clamp(z, Math.exp(ZMIN()), Math.exp(ZMAX()));
  if (REDUCED) { cam.fly = null; cam.x = x; cam.y = y; cam.logZ = cam.tLogZ = Math.log(tz); cam.vx = cam.vy = 0; cam.anchor = null; opts.done && setTimeout(opts.done, 0); return; }
  const a = { x: cam.x, y: cam.y, w: Wc / zoom() }, b = { x, y, w: Wc / tz };
  const path = vanWijk(a, b, opts.rho || 1.25);
  const ms = opts.ms || clamp(path.length * 1000 * 1.25 * 1.15, 650, 4200);
  const atHome = Math.abs(tz / z0 - 1) < 0.03 && Math.hypot(x - home.x, y - home.y) < 30;
  cam.fly = { path, t0: performance.now(), ms, done: opts.done, dest: { x, y, rel: tz / z0, atHome } };
  cam.vx = cam.vy = 0; cam.anchor = null;
}
function vanWijk(a, b, rho) {
  const rho2 = rho * rho, rho4 = rho2 * rho2, dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  const { cosh, sinh, tanh } = Math; let S, at;
  if (d2 < 1e-9) { S = Math.log(b.w / a.w) / rho; at = (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) }); }
  else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / rho;
    at = (t) => { const s = t * S, u = a.w / (rho2 * d1) * (cosh(r0) * tanh(rho * s + r0) - sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * cosh(r0) / cosh(rho * s + r0) }; };
  }
  return { at, length: Math.abs(S) };
}
const ZMIN = () => {
  if (HOSTED) return Math.log(z0 * 0.4);
  const ins = pressInset();
  const base = z0;
  return Math.log(ins > 0 ? Math.min(base, plateFit(ins).z) : base);
};
const ZMAX = () => Math.log(Math.max(z0 * 12, 5.5));   // crisp 1:1 reading scale even when note ground widens the sheet or the window is small
function countVisibleNodes(cx, cy, hw, hh, cap = 4) {
  const g2 = grid; if (!g2) return cap;
  const c0 = Math.max(0, Math.floor((cx - hw - g2.x0) / g2.cell)), c1 = Math.min(g2.gw - 1, Math.floor((cx + hw - g2.x0) / g2.cell));
  const r0 = Math.max(0, Math.floor((cy - hh - g2.y0) / g2.cell)), r1 = Math.min(g2.gh - 1, Math.floor((cy + hh - g2.y0) / g2.cell));
  let n = 0;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    for (let i = g2.head[r * g2.gw + c]; i >= 0; i = g2.nxt[i]) {
      if (Math.abs(X[i] - cx) <= hw && Math.abs(Y[i] - cy) <= hh && ++n >= cap) return n;
    }
  }
  return n;
}
function syncFly(now = performance.now()) {
  if (!cam.fly) return false;
  const t = clamp((now - cam.fly.t0) / cam.fly.ms, 0, 1);
  if (t >= 1) { const dest = cam.fly.dest; cam.x = dest.x; cam.y = dest.y; cam.logZ = cam.tLogZ = Math.log(z0 * dest.rel); }
  else { const e = t * t * t * (t * (6 * t - 15) + 10), p = cam.fly.path.at(e); cam.x = p.x; cam.y = p.y; cam.logZ = cam.tLogZ = Math.log(Wc / p.w); }
  return t >= 1;
}
function updateCamera(dt, now) {
  if (cam.fly) {
    if (syncFly(now)) { const d = cam.fly.done; cam.fly = null; d && d(); }
    return true;
  }
  // keyboard pan
  const z = zoom(), kp = 900 / z;
  let kx = 0, ky = 0;
  for (const k of cam.keys) { if (k === 'ArrowLeft' || k === 'a') kx -= 1; if (k === 'ArrowRight' || k === 'd') kx += 1; if (k === 'ArrowUp' || k === 'w') ky -= 1; if (k === 'ArrowDown' || k === 's') ky += 1; }
  if (kx || ky) {
    if (REDUCED) { cam.x += kx * kp * dt; cam.y += ky * kp * dt; cam.vx = cam.vy = 0; }
    else { const kk = 1 - Math.exp(-dt / 0.12); cam.vx += (kx * kp - cam.vx) * kk; cam.vy += (ky * kp - cam.vy) * kk; }
  }
  const k = REDUCED ? 1 : (1 - Math.exp(-dt / 0.09));
  const before = cam.logZ, prevZ = Math.exp(before);
  cam.logZ += (cam.tLogZ - cam.logZ) * k;
  if (Math.abs(cam.tLogZ - cam.logZ) < 1e-4) cam.logZ = cam.tLogZ;
  const nextZ = Math.exp(cam.logZ);
  // Differential zoom-about-cursor: composes cleanly with simultaneous drag and never teleports when clamped
  if (cam.anchor && nextZ !== prevZ) {
    const factor = 1 / prevZ - 1 / nextZ;
    cam.x += (cam.anchor.sx - Wc / 2) * factor;
    cam.y += (cam.anchor.sy - Hc / 2) * factor;
  }
  if (cam.logZ === cam.tLogZ) cam.anchor = null;
  if (!cam.drag) {
    if (REDUCED) { cam.vx = cam.vy = 0; }
    else {
      cam.x += cam.vx * dt; cam.y += cam.vy * dt;
      if (!(kx || ky)) { const d = Math.exp(-dt / 0.3); cam.vx *= d; cam.vy *= d; }
      if (Math.hypot(cam.vx, cam.vy) * zoom() < 2) { cam.vx = cam.vy = 0; }
    }
  }
  // keep the mind on the sheet, and never let the camera rest on blank sea
  let pulled = false;
  if (!cam.fly && !cam.brought) {
    const fx0 = Math.min(world.fx0, world.mx0 ?? world.fx0), fx1 = Math.max(world.fx1, world.mx1 ?? world.fx1);
    const fy0 = Math.min(world.fy0, world.my0 ?? world.fy0), fy1 = Math.max(world.fy1, world.my1 ?? world.fy1);
    const zz = zoom(), hw = Wc / 2 / zz, hh = Hc / 2 / zz, mx = 0.08 * (fx1 - fx0), my = 0.08 * (fy1 - fy0);
    const ins = pressInset(), shiftX = ins > 0 ? (ins / 2) / zz : 0;
    const leftCover = lastFree ? Math.max(0, lastFree.x) / zz : 0;
    const rightCover = lastFree ? Math.max(0, Wc - (lastFree.x + lastFree.w)) / zz : 0;
    const cx0 = (fx0 + fx1) / 2 - shiftX, cy0 = (fy0 + fy1) / 2;
    let lo = fx0 + hw * 0.5 - mx - shiftX * 2 - leftCover, hi = fx1 - hw * 0.5 + mx + rightCover; if (lo > hi) lo = hi = cx0; cam.x = clamp(cam.x, lo, hi);
    lo = fy0 + hh * 0.5 - my; hi = fy1 - hh * 0.5 + my; if (lo > hi) lo = hi = cy0; cam.y = clamp(cam.y, lo, hi);
    if (N > 0 && state.loaded && !cam.drag && !ARR.st.sort && zz / z0 > 1.8 && Math.hypot(cam.vx, cam.vy) * zz < 140 && Math.abs(cam.tLogZ - cam.logZ) < 0.04) {
      if (countVisibleNodes(cam.x, cam.y, hw * 0.88, hh * 0.88, 1) < 1) {
        const ni = nearestNode(cam.x, cam.y);
        if (ni >= 0) {
          const pull = REDUCED ? 1 : (1 - Math.exp(-dt * 4.5));
          cam.x += (X[ni] - cam.x) * pull; cam.y += (Y[ni] - cam.y) * pull;
          cam.anchor = null;
          pulled = !REDUCED;
        }
      }
    }
  }
  return before !== cam.logZ || cam.vx !== 0 || cam.vy !== 0 || cam.drag || pulled || (REDUCED && !!(kx || ky));
}

// ------------------------------------------------------------------ picking
function pickNode(sx, sy) {
  const sem = state.sem, v = state.view; if (!sem || !v) return -1;
  const [wx, wy] = toWorld(sx, sy), z = zoom();
  const rad = Math.max(8, 7) / z;
  const g2 = grid, c0 = Math.floor((wx - rad - g2.x0) / g2.cell), c1 = Math.floor((wx + rad - g2.x0) / g2.cell);
  const r0 = Math.floor((wy - rad - g2.y0) / g2.cell), r1 = Math.floor((wy + rad + 6 * hill.css / z - g2.y0) / g2.cell);   // it is seen further up than it lies
  let best = -1, bd = Infinity;
  for (let r = Math.max(0, r0); r <= Math.min(g2.gh - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(g2.gw - 1, c1); c++) {
    for (let i = g2.head[r * g2.gw + c]; i >= 0; i = g2.nxt[i]) {
      const s = sizeOf(i, sem, focusActive()); if (!s) continue;
      const [bx, by] = seenAt(v, i);
      const d = Math.hypot(bufToCss(v, bx) - sx, bufToCss(v, by) - sy);
      const lim = Math.max(7, bufToCss(v, s / 2 + 2));
      if (d < lim && d < bd) { bd = d; best = i; }
    }
  }
  return best;
}
const booksOf = Array.from({ length: C }, () => []); for (let i = 0; i < N; i++) if (isBook(i)) booksOf[comm[i]].push(i);
function clusterAt(sx, sy) {
  const [wx, wy] = groundAt(sx, sy); let best = -1, bd = Infinity;
  for (const c of CL) { const d = Math.hypot(wx - c.x, wy - c.y) / Math.max(c.r, c.core || 20, 20); if (d < 1.15 && d < bd && begun(c.k) > 0.5) { bd = d; best = c.k; } }
  return best;
}
function titleAt(sx, sy) {
  const v = state.view; if (!v || !state.titleHits || !state.titleHits.length) return -1;
  const bx = (sx * dpr) / v.pd, by = (sy * dpr) / v.pd;
  for (const t of state.titleHits) {
    if (bx >= t.x0 - 2 && bx <= t.x1 + 2 && by >= t.y0 - 2 && by <= t.y1 + 2) return t.c;
  }
  return -1;
}
/** What the land under the pointer is: the book of it that is nearest, or the shape itself where there is none; null out at sea. */
function landUnder(sx, sy) {
  const v = state.view; if (!v || titleAt(sx, sy) >= 0) return null;
  const [wx, wy] = groundAt(sx, sy); let i = -1, bd = 12; const up = 6 * hill.css / zoom(), by = toWorld(sx, sy)[1], near = 14 / zoom();
  for (const all of booksOf) for (const k of all) {
    if (Math.abs(X[k] - wx) > near || Y[k] < by - near || Y[k] > by + up + near || !isThere(k)) continue;
    const [px, py] = seenAt(v, k), d = Math.hypot(bufToCss(v, px) - sx, bufToCss(v, py) - sy); if (d < bd) { bd = d; i = k; }
  }   // one you point at, where it is seen, though it lies outside its shape
  const c = i < 0 ? clusterAt(sx, sy) : comm[i]; if (c < 0) return null;
  if (i < 0) bd = Infinity;
  if (i < 0) for (const k of booksOf[c]) { const d = Math.hypot(X[k] - wx, Y[k] - wy); if (d < bd && isThere(k)) { bd = d; i = k; } }
  return { i, name: i < 0 ? CL[c].name : g.nodes[i].label || CL[c].name, x: i < 0 ? CL[c].x : X[i], y: i < 0 ? CL[c].y : Y[i] };
}
function isAwayFromHome() {
  if (!state.loaded || ARR.st.sort || ARR.pressShifted) return false;
  return ratio() > 1.25 || Math.hypot(cam.x - home.x, cam.y - home.y) > 90 || selected >= 0;
}

// ------------------------------------------------------------------ interaction
let down = null, lastMove = 0, hoverT = 0, pendingHover = -1, lastWheelAt = 0;
const wheelGesture = { tLast: 0, startLvl: 1 };
// Whoever turns the wheel here is here: the keys come along, unless they are at work in the app, as in Find.
function takeKeys() {
  if (!app || document.hasFocus()) return;
  try { const at = window.parent.document.activeElement; if (!at || at === window.parent.document.body || at.id === 'main') window.focus(); } catch {}
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!e.ctrlKey && (e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15)) return;
  exitAmbient(); takeKeys();
  cam.fly = null; cam.brought = false;
  const now = performance.now();
  lastWheelAt = now;
  const dz = clamp(-e.deltaY * (e.deltaMode === 1 ? 0.045 : e.ctrlKey ? 0.009 : 0.0014), e.ctrlKey ? -0.12 : -0.22, e.ctrlKey ? 0.12 : 0.22);
  const nextTarget = clamp(cam.tLogZ + dz, Math.max(ZMIN(), cam.logZ - 0.85), Math.min(ZMAX(), cam.logZ + 0.85));
  if (Math.abs(nextTarget - cam.logZ) > 1e-4) {
    cam.tLogZ = nextTarget;
    cam.anchor = { sx: e.clientX, sy: e.clientY };
  }
}, { passive: false });
canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return;   // the first button takes hold, and no other
  exitAmbient(); cam.fly = null;
  down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  cam.drag = true; cam.vx = cam.vy = 0; cam.anchor = null; cam.tLogZ = cam.logZ;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener('pointermove', (e) => {
  if (state.ambient && performance.now() - state.ambientSince > 1500 && (Math.abs(e.movementX) + Math.abs(e.movementY) > 2)) exitAmbient();
  if (down && !(e.buttons & 1)) letGo();   // it was let go of where nobody could tell us
  if (down) {
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { down.moved = true; cam.brought = false; }
    if (down.moved) {
      const z = zoom(), dx = -e.movementX / z, dy = -e.movementY / z;
      cam.x += dx; cam.y += dy;
      if (!REDUCED) {
        const dt = Math.max(1 / 240, state.dt || 1 / 60);
        cam.vx += (dx / dt - cam.vx) * 0.35; cam.vy += (dy / dt - cam.vy) * 0.35;
      }
    }
  }
  state.pointer = [e.clientX, e.clientY];
  lastMove = performance.now();
});
canvas.addEventListener('pointerup', (e) => {
  if (e.button) return;
  cam.drag = false;
  if (down && !down.moved) click(e.clientX, e.clientY);
  if (down && down.moved && performance.now() - lastMove > 60) { cam.vx = cam.vy = 0; }
  down = null;
});
// A drag that is taken away (another window comes to the front, the system wants the finger) ends where it is.
const letGo = () => { cam.drag = false; down = null; cam.vx = cam.vy = 0; cam.keys.clear(); };
canvas.addEventListener('pointercancel', letGo);
addEventListener('blur', () => { letGo(); state.loupe = false; });
canvas.addEventListener('pointerleave', () => { state.pointer = null; state.loupe = false; });
function pointerTarget(sx, sy) {
  const own = mine.hit(sx, sy), i = pickNode(sx, sy), v = state.view, sem = state.sem;
  let nodeDist = Infinity, nodeSize = 0;
  if (i >= 0 && v && sem) {
    const [bx, by] = seenAt(v, i);
    nodeDist = Math.hypot(bufToCss(v, bx) - sx, bufToCss(v, by) - sy);
    nodeSize = bufToCss(v, sizeOf(i, sem, focusActive()));
  }
  if (own && (i < 0 || own.dist <= nodeDist)) return { own: true, hit: own };
  if (i >= 0) return { node: i, size: nodeSize };
  const tc = titleAt(sx, sy);
  if (tc >= 0) return { cluster: tc, book: booksOf[tc]?.length === 1 ? booksOf[tc][0] : -1, named: true, size: Infinity };
  const c = clusterAt(sx, sy);
  if (c >= 0) return { cluster: c, book: booksOf[c]?.length === 1 ? booksOf[c][0] : -1, size: 2 * Math.max(CL[c].r, CL[c].core || 20) * zoom() };
  return {};
}
canvas.addEventListener('contextmenu', (e) => {
  if (!app) return;
  e.preventDefault();
  const tgt = pointerTarget(e.clientX, e.clientY);
  if (tgt.own) mine.inspect(e.clientX, e.clientY);
  else if (tgt.node !== undefined) app.inspect(tgt.node, e.clientX, e.clientY);
  else if (tgt.book >= 0) app.inspect(tgt.book, e.clientX, e.clientY);
  else {
    const lu = landUnder(e.clientX, e.clientY);
    if (lu && lu.i >= 0) app.inspect(lu.i, e.clientX, e.clientY);
    else app.inspect(-1, e.clientX, e.clientY);
  }
});
canvas.addEventListener('dblclick', (e) => {
  if (!app) {
    if (mine.opened(e.clientX, e.clientY)) return;
    const i = pickNode(e.clientX, e.clientY);
    if (i >= 0) { select(i); openPage(i); }
    return;
  }
  const tgt = pointerTarget(e.clientX, e.clientY);
  if (tgt.own) mine.opened(e.clientX, e.clientY);
  else if (tgt.node !== undefined) app.doublePressed(tgt.node, e.clientX, e.clientY, { size: tgt.size });
  else if (tgt.book >= 0) app.doublePressed(tgt.book, e.clientX, e.clientY, { size: tgt.size });
  else app.doublePressed(-1, e.clientX, e.clientY);
});
function hasTitle(c) {
  return Boolean(state.titleHits?.some((t) => t.c === c));
}
function click(sx, sy) {
  if (app) {
    const tgt = pointerTarget(sx, sy);
    if (tgt.own) { mine.pressed(sx, sy); return; }
    // On a crowded or untitled hill from afar (before books separate and get names), pressing brings you nearer to its books.
    if (tgt.node !== undefined) {
      const c = comm[tgt.node];
      if (state.view && state.view.P >= 4 && !focusActive() && (booksOf[c]?.length > 1 || !hasTitle(c))) {
        app.went(); flyCluster(c); return;
      }
      app.pressed(tgt.node, sx, sy, { size: tgt.size }); return;
    }
    if (tgt.book >= 0 && (tgt.named || hasTitle(tgt.cluster) || ratio() >= 2.2)) { app.pressed(tgt.book, sx, sy, { size: tgt.size }); return; }
    if (ratio() >= 2.2 && !mine.held && selected < 0 && linkEdge < 0) {
      const lu = landUnder(sx, sy);
      if (lu && lu.i >= 0) { app.pressed(lu.i, sx, sy); return; }
    }
    if (mine.held || selected >= 0 || linkEdge >= 0 || pickLink(sx, sy) >= 0) { app.pressed(-1, sx, sy); return; }
    if (tgt.cluster >= 0 && ratio() < 2.2) { app.went(); flyCluster(tgt.cluster); return; }
    const lu = landUnder(sx, sy);
    if (lu && lu.i >= 0 && ratio() < 2.2) { app.went(); flyCluster(comm[lu.i]); return; }
    return;
  }
  if (mine.pressed(sx, sy)) return;
  const tc = titleAt(sx, sy);
  if (tc >= 0 && ratio() < 2.2) { if (selected >= 0) deselect(); flyCluster(tc); return; }
  const i = pickNode(sx, sy);
  if (i >= 0) { select(i, { fly: ratio() < 4.6 }); return; }
  const c = clusterAt(sx, sy);
  if (selected >= 0) { deselect(); return; }
  if (c >= 0 && ratio() < 2.2) { flyCluster(c); return; }
}
function select(i, { fly = false } = {}) {
  selected = i; syncFocus(); if (!HOSTED) openPanel(i);
  if (!$('#press').hidden) { ARR.lockedTarget = { c: comm[i], i }; renderPress(); }
  if (fly) flyNode(i);
}
function deselect() { selected = -1; syncFocus(); if (!HOSTED) closePanel(); }
function flyNode(i, r = 6.4) {
  const z = z0 * r, panelW = Math.min(480, Wc * 0.34);
  flyTo(X[i] + (panelW / 2) / z, Y[i], z);
}
function flyCluster(c, r) {
  const cl = CL[c]; if (!cl) return;
  const cr = Math.max(cl.r, cl.core || 20, 20);
  const z = r ? z0 * r : clamp(Math.min(Wc, Hc) / (cr * 3.5), z0 * 1.95, z0 * 2.35);
  flyTo(cl.x, cl.y, z);
}
function resetView() { for (const c of CL) c.lastPlace = null; const f = pressInset() > 0 ? plateFit(pressInset()) : home; flyTo(f.x, f.y, f.z); }
function zoomToRatio(rTarget) {
  cam.fly = null;
  const tz = clamp(Math.log(z0 * rTarget), ZMIN(), ZMAX());
  const c = CL[nearestCluster(cam.x, cam.y)];
  if (rTarget > 1.8 && ratio() < 1.6 && c) { flyTo(c.x, c.y, Math.exp(tz), { ms: 650 }); }
  else { cam.tLogZ = tz; cam.anchor = { sx: Wc / 2, sy: Hc / 2, w: [cam.x, cam.y] }; }
}

// Pointer-first on-sheet controls (mast, scale pill, back-to-sheet, bottom-right icon cluster)
$('#mast h1').addEventListener('click', () => { if (isAwayFromHome()) { if (selected >= 0) deselect(); resetView(); } });
$('#backSheet').addEventListener('click', () => { if (selected >= 0) deselect(); resetView(); });
$('#plate').addEventListener('click', () => {
  const r = ratio();
  if (r < 1.85) zoomToRatio(2.2);
  else if (r < 4.85) zoomToRatio(6.2);
  else { if (selected >= 0) deselect(); resetView(); }
});
$('#resetBtn').addEventListener('click', () => { if (selected >= 0) deselect(); resetView(); });
$('#zoomInBtn').addEventListener('click', () => {
  const r = ratio();
  if (r < 1.85) zoomToRatio(2.2);
  else if (r < 4.85) zoomToRatio(6.2);
  else zoomBy(0.45);
});
$('#zoomOutBtn').addEventListener('click', () => {
  const r = ratio();
  const ni = nearestNode(cam.x, cam.y);
  if (r > 4.85 && ni >= 0) { const c = CL[comm[ni]]; flyTo(c.x, c.y, z0 * 2.2, { ms: 600 }); }
  else { if (selected >= 0) deselect(); resetView(); }
});
$('#searchBtn').addEventListener('click', () => { $('#search').hidden ? openSearch() : closeSearch(); });
$('#pressBtn').addEventListener('click', () => togglePress());

// WASD pans while held; a quick tap of D toggles decoration and a tap of A toggles ambient
// (Shift+D / Shift+A toggle directly).
addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (handKey(e)) return;
  if (state.ambient) { exitAmbient(); state.swallow = e.code; return; }
  const k = e.key;
  if (!e.repeat && (k === 'd' || k === 'a')) state.tap = { code: e.code, t: performance.now() };
  switch (k) {
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': case 'w': case 's': case 'a': case 'd':
      cam.keys.add(k); cam.fly = null; if (k.startsWith('Arrow')) e.preventDefault(); break;
    case 'A': toggleAmbient(); break;
    case 'D': toggleDeco(); break;
    case '+': case '=': zoomBy(0.55); break;
    case '-': case '_': zoomBy(-0.55); break;
    case '0': case 'Home': resetView(); break;
    case '/': e.preventDefault(); openSearch(); break;
    case 'Escape': backOut(); break;
    case 'Enter': if (selected >= 0) openPage(selected); else if (hover >= 0) { select(hover); openPage(hover); } else if (state.page == null) flash('POINT AT OR CLICK A PARTICLE FIRST'); break;
    case 'Shift': state.loupe = true; break;
    case 'l': case 'L': case '?': toggleLegend(); break;
    case 'p': case 'P': state.hud = !state.hud; $('#hud').hidden = !state.hud; $('#colophon').hidden = !state.hud; break;
    case 'c': case 'C': cyclePalette(); break;
  }
});
// In the app, Escape lets go of what you chose (hosted.js); with nothing chosen it takes you back to the whole sheet. The app's own come first.
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && app && !mine.held && linkEdge < 0 && isAwayFromHome() && selected < 0 && !e.target.closest?.('#legend')) { cam.brought = false; resetView(); app.home(); } });
addEventListener('keyup', (e) => {
  cam.keys.delete(e.key); cam.keys.delete(e.key.toLowerCase());
  if (e.key === 'Shift') state.loupe = false;
  if (e.key === 'o' || e.key === 'O') showOriginal(false);
  if (state.swallow === e.code) { state.swallow = null; return; }
  const tap = state.tap; state.tap = null;
  if (tap && tap.code === e.code && performance.now() - tap.t < 220) {
    cam.vx = 0;
    if (e.code === 'KeyD') toggleDeco();
    if (e.code === 'KeyA') toggleAmbient();
  }
});
function zoomBy(d) {
  cam.fly = null;
  cam.tLogZ = clamp(cam.tLogZ + d, ZMIN(), ZMAX());
  const ax = lastFree ? lastFree.x + lastFree.w / 2 : Wc / 2;
  const ay = lastFree ? lastFree.y + lastFree.h / 2 : Hc / 2;
  cam.anchor = { sx: ax, sy: ay, w: toWorld(ax, ay) };
}
function backOut() {
  if (state.page != null) { closePage(); return; }
  if (!$('#search').hidden) { closeSearch(); return; }
  if (state.legend) { toggleLegend(); return; }
  if (!$('#press').hidden) { togglePress(false); return; }
  if (selected >= 0) { deselect(); return; }
  const r = ratio();
  const ni = nearestNode(cam.x, cam.y);
  if (r > 4.6 && ni >= 0) { const c = CL[comm[ni]]; flyTo(c.x, c.y, z0 * 2.2); }
  else resetView();
}
function nearestNode(wx, wy) { if (N === 0) return -1; let b = -1, bd = Infinity; for (let i = 0; i < N; i++) { const d = (X[i] - wx) ** 2 + (Y[i] - wy) ** 2; if (d < bd) { bd = d; b = i; } } return b; }

function toggleDeco() {
  state.deco = !state.deco;
  if (!state.deco) state.dustHLUntil = performance.now() + 1100;   // the leaving dust is shown once, in red, so you see what was ornament
  $('#decoState').textContent = state.deco ? 'ON' : 'OFF';
  document.body.classList.toggle('nodeco', !state.deco);
  flash(state.deco ? 'DECORATION ON' : 'DECORATION OFF — DUST LEAVES IN RED; ONLY DATA REMAINS');
}
function cyclePalette() {
  const old = palCols(pal());
  palI = (palI + 1) % PALETTES.length;
  applyPalette(old);
  flash(`INK ${pal().name} — ${pal().note}`);
}
/** Day or night outside: the other plate is printed over this one. What is chosen, open or arranged stays, and so does an agent's ink. */
function turnPlate(night) {
  const old = palCols(pal());
  palI = PALETTES.findIndex((p) => p.id === (night ? 'night' : 'proof'));
  applyPalette(old);
}
function applyPalette(old) {
  const p = pal(), r = document.documentElement.style;
  r.setProperty('--paper', p.paper); r.setProperty('--ink', p.ink); r.setProperty('--field', p.field); r.setProperty('--red', p.red); r.setProperty('--agent', p.agent);
  document.body.classList.toggle('dark', p.dark); document.body.classList.toggle('cyan', p.id === 'cyan');
  bmpCache.clear(); labelPlan = []; lastDeclutter = 0;
  if (old && state.deco && !REDUCED) { state.palOld = old; state.wipeT = performance.now(); }
  else state.palOld = null;
  R.setPalette(palCols(p), state.palOld || palCols(p));
  drawLegend();
}
let flashT = 0;
function flash(msg) { const el = $('#flash'); el.textContent = msg; el.hidden = false; clearTimeout(flashT); flashT = setTimeout(() => { el.hidden = true; }, 2600); }

// ------------------------------------------------------------------ the reading plate (detail)
function provLabel(p) { return (A.meta.provenance[p] && A.meta.provenance[p].label) || p; }
function paras(text, max = 1500) {
  const ps = String(text || '').split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  const out = []; let n = 0;
  for (const p of ps) { if (n > max) break; let s = p; if (n + s.length > max + 200) s = s.slice(0, Math.max(120, max - n)).replace(/\s+\S*$/, '') + ' …'; out.push(s); n += s.length; }
  return out.map((p) => `<p>${esc(p).replace(/\*([^*]+)\*/g, '<em>$1</em>').replace(/\n/g, '<br>')}</p>`).join('');
}
function formatYear(y, item) {
  if (item && item.yearLabel) return String(item.yearLabel);
  if (typeof y === 'number' && y < 0) return `${Math.abs(y)} BC`;
  return String(y);
}
function realNodeKind(n) {
  if (!n.ref || !A.typeOf) return n.type;
  const t = A.typeOf(n.ref);
  if (t === 'text' || t === 'chapter') return 'chapter';
  if (t === 'annotation') return 'note';
  if (t === 'block') return 'passage';
  return t || n.type;
}
function openActionLabel(n) {
  if (!HOSTED) return 'FALL INTO THE PAGE';
  const t = n.ref && A.typeOf && A.typeOf(n.ref);
  if (t === 'manuscript' || t === 'chapter' || t === 'character') return 'OPEN IN STUDIO';
  if (t === 'memory') return 'OPEN IN MEMORY';
  if (t === 'work' || t === 'text' || t === 'block' || t === 'passage' || t === 'footnote' || t === 'annotation' || t === 'summons') return 'OPEN IN READER';
  return 'OPEN RECORD';
}
function nodeKicker(i) {
  const n = g.nodes[i];
  const item = n.ref ? A.get(n.ref) : null;
  const yr = formatYear(n.year, item);
  return [realNodeKind(n), provLabel(n.provenance), yr, CL[comm[i]].name].map((s) => esc(String(s).toUpperCase())).join(' <i>·</i> ');
}
function openPanel(i) {
  const n = g.nodes[i], el = $('#panel');
  let body = '', title = n.label, extra = '';
  if (n.ref) {
    const ref = n.ref, item = A.get(ref), itemType = A.typeOf ? A.typeOf(ref) : null;
    title = A.label(ref) || n.label;
    let text = '';
    try { text = A.textOf(ref) || ''; } catch { text = ''; }
    if (item && item.claim) { text = item.claim; const h = item.history && item.history[item.history.length - 1]; extra = `<div class="meta">CONFIDENCE ${(h ? h.confidence : item.confidence ?? '').toString()} · STATUS ${esc((item.status || '').toUpperCase())}</div>`; }
    if (item && item.thesis) { text = item.thesis + '\n\n' + (item.explanation || ''); extra = `<div class="meta">STRENGTH ${item.strength} · ${esc((item.status || '').toUpperCase())} · ${esc(A.formatDate(item.date))}</div>`; }
    if (!text && item && item.note) text = item.note;
    if (!text && item && item.gloss) text = item.gloss;
    if (item) {
      if (itemType === 'annotation' && item.note && item.quote) {
        text = `${item.note}\n\n“${item.quote}”`;
      } else if (itemType === 'work') {
        const parts = [];
        if (item.author) parts.push(`By ${item.author}${item.translator ? `, translated by ${item.translator}` : ''}.`);
        const bits = [];
        if (item.yearLabel || item.year != null) bits.push(formatYear(item.year, item));
        if (item.kind) bits.push(item.kind);
        if (item.anchorTexts && item.anchorTexts.length) bits.push(`${item.anchorTexts.length} ${item.anchorTexts.length === 1 ? 'chapter' : 'chapters'}`);
        if (item.pages) bits.push(`${item.pages} pp.`);
        if (bits.length) extra += `<div class="meta">${esc(bits.join(' · ').toUpperCase())}</div>`;
        if (!text) {
          if (item.edition) parts.push(item.edition + '.');
          if (item.subjects && item.subjects.length) parts.push('Subjects: ' + item.subjects.slice(0, 4).join('; ') + '.');
          text = parts.join(' ');
        }
      } else if (itemType === 'text') {
        const w = item.workId ? A.get(item.workId) : null;
        const bits = [];
        if (w && w.author) bits.push(w.author);
        if (item.words) bits.push(`${fmt(item.words)} words`);
        if (bits.length) extra += `<div class="meta">${esc(bits.join(' · ').toUpperCase())}</div>`;
      } else if (itemType === 'manuscript') {
        const chCount = (item.chapters || []).length;
        const bits = [`${chCount} ${chCount === 1 ? 'chapter' : 'chapters'}`];
        if (item.words) bits.push(`${fmt(item.words)} words`);
        extra += `<div class="meta">${esc(bits.join(' · ').toUpperCase())}</div>`;
      }
    }
    const date = A.dateOf ? A.dateOf(ref) : null;
    body = (text ? paras(text) : '<p class="quiet">This node is a container; its text lives in the things it holds.</p>') + extra +
      `<div class="src">${esc(ref)}${date ? ' · ' + esc(A.formatDate(date)) : ''} · ${esc(provLabel(A.provenanceOf(ref)))}</div>`;
  } else {
    body = '<p class="quiet">This record has no text of its own.</p>';
  }
  // true relations: the ones drawn on the plate, one by one; the rest grouped by kind and destination
  const RL = relationsOf(i), rel = RL.all;
  const rows = RL.drawn.slice(0, rel.length > FOCUS_MAX ? 12 : 40).map(([j, e]) => {
    const kind = KIND[T.edgeKind[e]], prov = PROVS[T.edgeProvenance[e]], conf = T.edgeConfidence[e];
    const dir = src[e] === i ? '→' : '←';
    const how = kind === 'inferred' ? `inferred by ${provLabel(prov)} · ${conf.toFixed(2)}` : kind === 'bridges' ? `bridge · ${provLabel(prov)}` : `${kind} · ${provLabel(prov)}`;
    const cls = kind === 'bridges' ? 'br' : (kind === 'inferred' ? 'inf' : '');
    const why = g.edges[e] && g.edges[e].why ? `<span class="why">${esc(g.edges[e].why)}</span>` : '';
    return `<li class="${cls}" data-n="${j}"><span class="d">${dir}</span><span class="l">${esc(shortLabel(j, i))}</span><span class="k">${esc(how)}</span>${why}</li>`;
  }).join('');
  let groups = '';
  if (RL.rest.length) {
    const gm = new Map();
    for (const [j, e] of RL.rest) { const k = KIND[T.edgeKind[e]] + '|' + comm[j]; const o = gm.get(k) || { kind: KIND[T.edgeKind[e]], c: comm[j], n: 0 }; o.n++; gm.set(k, o); }
    const gs = [...gm.values()].sort((a, b) => b.n - a.n);
    groups = `<div class="h2">THE REST, BY KIND AND DESTINATION <b>${fmt(RL.rest.length)}</b></div><table class="grp">${gs.slice(0, 18).map((o) => `<tr data-c="${o.c}"><td class="k">${esc(o.kind.toUpperCase())}</td><td class="l">${o.c === comm[i] ? 'within ' + esc(CL[o.c].name) : '→ ' + esc(CL[o.c].name)}</td><td class="n">${o.n}</td></tr>`).join('')}</table>${gs.length > 18 ? `<div class="more">and ${gs.length - 18} smaller groups</div>` : ''}`;
  }
  const drawnN = RL.drawn.length, shownRows = Math.min(drawnN, rel.length > FOCUS_MAX ? 12 : 40);
  el.innerHTML = `<div class="kick">${nodeKicker(i)}</div><h2>${esc(title)}</h2><div class="body">${body}</div>
    <div class="open">↵ ENTER · ${openActionLabel(n)}</div>
    <div class="rel"><div class="h">TRUE RELATIONS <b>${fmt(rel.length)}</b></div>
    ${rel.length > FOCUS_MAX ? `<div class="sub">DRAWN ON THE PLATE: ${drawnN} OF ${fmt(rel.length)}</div>` : ''}<ul>${rows}</ul>${drawnN > shownRows ? `<div class="more">+ ${drawnN - shownRows} more drawn with ants</div>` : ''}${groups}</div>
    <div class="close"><span data-close="panel">ESC · CLOSE</span></div>`;
  el.querySelectorAll('tr[data-c]').forEach((tr) => tr.addEventListener('click', () => { deselect(); flyCluster(+tr.dataset.c); }));
  el.querySelector('.open').addEventListener('click', () => openPage(i));
  el.querySelector('[data-close="panel"]').addEventListener('click', () => deselect());
  el.querySelectorAll('li[data-n]').forEach((li) => li.addEventListener('click', () => { const j = +li.dataset.n; select(j, { fly: false }); flyNode(j); }));
  if (el.hidden) develop(el, true, 380); else { el.style.maskImage = ''; }
}
function closePanel() { const el = $('#panel'); if (!el.hidden) develop(el, false, 300); }

// ------------------------------------------------------------------ the page: leaving the plate by falling into a record
// The selected particle's own square grows to fill the sheet in stepped frames (twelve a second); the
// grain inside it dissolves in Bayer order, and the record is set on it in continuous type. Esc reverses it.
function nodeRectCss(i) {
  const v = state.view; if (!v) return { x: Wc / 2, y: Hc / 2, s: 8 };
  const [bx, by] = seenAt(v, i); const s = Math.max(6, bufToCss(v, (sizeOf(i, state.sem, focusNode >= 0) || 3) + 2));
  return { x: bufToCss(v, bx), y: bufToCss(v, by), s };
}
function pageHTML(i) {
  const n = g.nodes[i];
  const RL = relationsOf(i);
  const rels = RL.all.slice(0, 60).map(([j, e]) => {
    const kind = KIND[T.edgeKind[e]], prov = PROVS[T.edgeProvenance[e]], conf = T.edgeConfidence[e];
    const how = kind === 'inferred' ? `inferred by ${provLabel(prov)} · ${conf.toFixed(2)}` : `${kind} · ${provLabel(prov)}`;
    const why = g.edges[e] && g.edges[e].why ? `<span class="why">${esc(g.edges[e].why)}</span>` : '';
    return `<li class="${kind === 'bridges' ? 'br' : kind === 'inferred' ? 'inf' : ''}${g.nodes[j].ref ? '' : ' gen'}"><span class="d">${src[e] === i ? '→' : '←'}</span><span class="l">${esc(shortLabel(j, i))}</span><span class="k">${esc(how)}</span>${why}</li>`;
  }).join('');
  if (!n.ref) {
    return `<div class="main"><div class="kick">${nodeKicker(i)}</div><h1>${esc(n.label)}</h1>
      <div class="text"><p class="quiet">This record has no text of its own.</p></div></div>
      <div class="rels"><div class="h">ITS RELATIONS <b>${fmt(RL.all.length)}</b></div><ul>${rels}</ul></div>`;
  }
  const ref = n.ref, item = A.get(ref);
  let text = ''; try { text = A.textOf(ref) || ''; } catch { text = ''; }
  if (item && item.claim) text = item.claim + (item.note ? '\n\n' + item.note : '');
  if (item && item.thesis) text = item.thesis + '\n\n' + (item.explanation || '');
  if (!text && item && (item.note || item.gloss)) text = item.note || item.gloss;
  const date = A.dateOf ? A.dateOf(ref) : null;
  return `<div class="main"><div class="kick">${nodeKicker(i)}</div><h1>${esc(A.label(ref) || n.label)}</h1>
    <div class="text">${text ? paras(text, 6000) : '<p class="quiet">A container: its text lives in the records it holds, listed below.</p>'}</div>
    <div class="src">${esc(ref)}${date ? ' · ' + esc(A.formatDate(date)) : ''} · ${esc(provLabel(A.provenanceOf(ref)))}</div></div>
    <div class="rels"><div class="h">TRUE RELATIONS <b>${fmt(RL.all.length)}</b></div><ul>${rels}</ul>${RL.all.length > 60 ? `<div class="more">and ${fmt(RL.all.length - 60)} more on the plate</div>` : ''}</div>`;
}
function openPage(i) {
  const nd = g.nodes[i];
  if (!nd) return;
  if (HOSTED) {
    try { (window.parent || window).postMessage({ type: 'graph.open', id: nd.ref || nd.id }, '*'); } catch (_) {}
    return;
  }
  const el = $('#page'), leaf = el.querySelector('.leaf'), r = nodeRectCss(i);
  clearInterval(el._open); clearInterval(leaf._dev);
  state.page = i; leaf.innerHTML = pageHTML(i); el.scrollTop = 0;
  closePanel();
  el.classList.remove('opening'); el.style.clipPath = 'none';
  el.style.maskImage = el.style.webkitMaskImage = '';
  leaf.style.maskImage = leaf.style.webkitMaskImage = '';
  leaf.hidden = false;
  el.hidden = false;
  if (REDUCED || !state.deco) return;
  const from = `inset(${r.y - r.s / 2}px ${Wc - r.x - r.s / 2}px ${Hc - r.y - r.s / 2}px ${r.x - r.s / 2}px)`;
  // seven stepped frames: the square opens to the sheet; then the type develops
  const steps = 7; let k = 0;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const at = (t) => `inset(${(r.y - r.s / 2) * (1 - t)}px ${(Wc - r.x - r.s / 2) * (1 - t)}px ${(Hc - r.y - r.s / 2) * (1 - t)}px ${(r.x - r.s / 2) * (1 - t)}px)`;
  el.style.clipPath = from; el.classList.add('opening');
  leaf.hidden = true;
  el._open = setInterval(() => {
    k++; el.style.clipPath = at(ease(Math.min(1, k / steps)));
    if (k >= steps) { clearInterval(el._open); el.style.clipPath = 'none'; el.classList.remove('opening'); develop(leaf, true, 320); }
  }, 1000 / 12);
}
function closePage() {
  const el = $('#page'), leaf = el.querySelector('.leaf'), i = state.page; state.page = null;
  if (i == null) return;
  clearInterval(el._open); clearInterval(leaf._dev);
  const r = nodeRectCss(i);
  if (REDUCED || !state.deco) { el.classList.remove('opening'); el.style.clipPath = 'none'; leaf.hidden = false; el.hidden = true; return; }
  const steps = 5; let k = 0;
  const at = (t) => `inset(${(r.y - r.s / 2) * t}px ${(Wc - r.x - r.s / 2) * t}px ${(Hc - r.y - r.s / 2) * t}px ${(r.x - r.s / 2) * t}px)`;
  leaf.hidden = true; el.classList.add('opening');
  el._open = setInterval(() => { k++; el.style.clipPath = at(Math.min(1, k / steps) ** 2); if (k >= steps) { clearInterval(el._open); el.hidden = true; el.classList.remove('opening'); el.style.clipPath = 'none'; } }, 1000 / 12);
}
$('#page').addEventListener('click', (e) => { if (e.target.closest('.back')) closePage(); });

// ------------------------------------------------------------------ search
const searchIndex = [];
for (const c of CL) searchIndex.push({ kind: 'cluster', k: c.k, label: c.name, w: 10 });
for (let i = 0; i < N; i++) searchIndex.push({ kind: 'node', k: i, label: g.nodes[i].label || '', w: T.nodeWeight[i] + (g.nodes[i].ref ? 0.6 : 0) });
let sResults = [], sSel = 0;
function openSearch() {
  const s = $('#search'); develop(s, true, 250); const inp = $('#q'); inp.value = ''; renderResults(''); setTimeout(() => inp.focus(), 10);
}
function closeSearch() { develop($('#search'), false, 200); $('#q').blur(); }
function renderResults(q) {
  q = q.trim().toLowerCase();
  if (!q) { sResults = CL.slice().sort((a, b) => b.size - a.size).slice(0, 7).map((c) => ({ kind: 'cluster', k: c.k, label: c.name })); }
  else {
    const hits = [];
    for (const it of searchIndex) { const p = it.label.toLowerCase().indexOf(q); if (p >= 0) hits.push([it, it.w + (p === 0 ? 1 : 0)]); }
    hits.sort((a, b) => b[1] - a[1]); sResults = hits.slice(0, 7).map((h) => h[0]);
  }
  sSel = 0;
  $('#results').innerHTML = sResults.map((r, k) => `<li class="${k === 0 ? 'on' : ''}" data-k="${k}"><span class="t">${r.kind === 'cluster' ? 'MOTIF' : esc(TYPES[T.nodeType[r.k]].toUpperCase())}</span><span class="l">${esc(r.label.length > 60 ? r.label.slice(0, 58) + '…' : r.label)}</span>${r.kind === 'node' ? `<span class="c">${esc(CL[comm[r.k]].name)}</span>` : ''}</li>`).join('') || '<li class="none">nothing on the plate answers to that</li>';
  $('#results').querySelectorAll('li[data-k]').forEach((li) => li.addEventListener('click', () => { sSel = +li.dataset.k; go(); }));
}
function go() {
  const r = sResults[sSel]; if (!r) return; closeSearch();
  if (r.kind === 'cluster') { deselect(); flyCluster(r.k); }
  else { select(r.k); flyNode(r.k); }
}
$('#q').addEventListener('input', (e) => renderResults(e.target.value));
$('#q').addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') { closeSearch(); e.preventDefault(); }
  else if (e.key === 'Enter') { go(); e.preventDefault(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    sSel = clamp(sSel + (e.key === 'ArrowDown' ? 1 : -1), 0, sResults.length - 1);
    $('#results').querySelectorAll('li').forEach((li, k) => li.classList.toggle('on', k === sSel)); e.preventDefault();
  }
});

// ------------------------------------------------------------------ legend (drawn with the same pixels)
function toggleLegend(force) {
  const next = force == null ? !state.legend : !!force;
  if (next === state.legend) return;
  state.legend = next;
  const hb = $('#helpBtn'); if (hb) hb.classList.toggle('on', state.legend);
  develop($('#legend'), state.legend, 320);
}
$('#helpBtn').addEventListener('click', () => toggleLegend());
$('#legend').addEventListener('click', (e) => { if (e.target.closest('.shut')) toggleLegend(false); });
{
  const sign = (m, w = 66) => `<canvas data-m="${m}" width="${w}" height="21"></canvas>`;
  // its ties go by what they are, and only those that are there are named
  const between = (e) => comm[src[e]] !== comm[dst[e]], across = bridges.some(between), is = (kind) => g.edges.some((e) => e.kind === kind), named = (there, ...row) => (there ? [row] : []);
  writeKey(mine.whole || g, {
    name: 'Pixelfield', notes: sign('lines'), strand: thread('var(--ink)', 'var(--paper)'),
    things: [[sign('tone'), 'more things, higher'], ...named(across, sign('station'), 'discoveries in a book')],
    thing: (t) => sign(`g${TYPES.indexOf(t)}_${t === 'discovery' ? 3 : t === 'hypothesis' ? 2 : 1}`, 27),
    hand: (p) => sign('g0_' + PROVS.indexOf(p), 27),
    ties: [
      ...named(across, sign('trace'), 'discoveries between books'), ...named(g.edges.some((_, e) => between(e)), sign('strand'), 'ties between two books'), ...named(g.edges.some((_, e) => between(e)), sign('current'), 'many ties together'),
      ...named(g.edges.some((e) => !['inferred', 'bridges'].includes(e.kind)), sign('solid'), 'yours or a book’s'), ...named(is('inferred'), sign('inf'), 'supposed by an agent'), ...named(is('bridges'), sign('bridge'), 'one discovery'),
    ],
  });
}
function drawLegend() {
  const p = pal(), S = 3;
  document.querySelectorAll('#legend canvas[data-m]').forEach((cv) => {
    const m = cv.dataset.m, w = +cv.width / S | 0, h = +cv.height / S | 0, x = cv.getContext('2d');
    x.fillStyle = p.paper; x.fillRect(0, 0, cv.width, cv.height);
    const px = (xx, yy, c) => { x.fillStyle = c; x.fillRect(xx * S, yy * S, S, S); };
    const ord = [0, 4, 2, 6, 1, 5, 3, 7];
    if (m === 'solid') for (let k = 2; k < w - 2; k++) px(k, Math.round(h / 2 + (k - w / 2) * 0.18), p.ink);
    if (m === 'inf') for (let k = 2; k < w - 2; k++) { if ((ord[k & 7] + 0.5) / 8 <= 0.45) px(k, Math.round(h / 2 - (k - w / 2) * 0.18), p.agent); }
    if (m === 'bridge') for (let k = 2; k < w - 2; k++) if (((k % 6) + 6) % 6 < 4) px(k, Math.round(h / 2 + (k - w / 2) * 0.1), p.red);
    if (m === 'tone') { const L = [0, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 3 / 4, 1]; for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const t = L[Math.min(6, Math.floor(xx / w * 7))]; if ((BAYER8[yy & 7][xx & 7] + 0.5) / 64 < t) px(xx, yy, p.field); } }
    if (m === 'current') { for (let cx = 0; cx < w; cx += 4) for (let cy = 0; cy < h; cy += 4) { const t = Math.exp(-((cy + 2 - h / 2) ** 2) / 18) * (0.35 + 0.65 * cx / w); const sd = Math.round(Math.sqrt(t) * 4); const o = (4 - sd) >> 1; for (let yy = 0; yy < sd; yy++) for (let xx = 0; xx < sd; xx++) if (cx + o + xx < w && cy + o + yy < h) px(cx + o + xx, cy + o + yy, p.field); } }
    if (m === 'lines') [[1, [7, 5, 4]], [3, [4, 9, 3]], [5, [8, 4]]].forEach(([yy, runs]) => { let xx = 2; for (const run of runs) { for (let k = 0; k < run; k++) px(xx + k, yy, p.ink); xx += run + 1; } });   // your notes: a line for each
    if (m === 'trace') { const y1 = 4, y2 = h - 4, xm = 11; for (let k = 2; k <= xm; k++) if (k % 12 < 10) px(k, y1, p.red); for (let yy = y1; yy <= y2; yy++) px(xm, yy, p.red); for (let k = xm; k < w - 2; k++) if (k % 12 < 10) { px(k, y2, p.red); px(k, y2 - 1, p.red); } }
    if (m === 'strand') for (let k = 2; k < w - 2; k++) if ((k & 3) < 2) { px(k, h >> 1, p.field); px(k, (h >> 1) + 1, p.field); }
    if (m === 'station') { for (const [cx2, sd] of [[5, 3], [14, 5]]) for (let yy = 0; yy < sd; yy++) for (let xx = 0; xx < sd; xx++) px(cx2 + xx, Math.floor(h / 2 - sd / 2) + yy, p.red); }
    if (m.startsWith('g')) { // glyph sample: g<type>_<prov>
      const [t, pv] = m.slice(1).split('_').map(Number), r = 3, cx = Math.floor(w / 2), cy = Math.floor(h / 2);
      for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) {
        if (!glyph(t, xx, yy, r)) continue;
        const inner = [0, 1, 2, 4, 5].includes(t) && glyph(t, xx, yy, r - 1);
        let c = t === 9 ? p.red : (pv >= 2 ? p.agent : p.ink);
        if (inner && pv === 0) continue;
        if (inner && pv === 2 && ((xx + yy) & 1)) continue;
        if (inner && pv === 3 && (yy & 1)) continue;
        if (inner && pv === 4 && ((xx - yy) % 3) !== 0) continue;
        px(cx + xx, cy + yy, c);
      }
    }
  });
}
function glyph(t, x, y, r) {
  const ax = Math.abs(x), ay = Math.abs(y);
  switch (t) {
    case 0: return Math.max(ax, ay) <= r; case 1: return ax * ax + ay * ay <= r * r + r; case 2: return ax <= r && ay <= Math.max(r >> 1, 0);
    case 3: return (ax === 0 || ay === 0) && Math.max(ax, ay) <= r; case 4: return ax + ay <= r; case 5: return y >= 2 * ax - r && y <= r;
    case 6: return ax === ay && ax <= r; case 7: case 9: return (ax === 0 || ay === 0 || ax === ay) && Math.max(ax, ay) <= r;
    case 8: { const m = ax * ax + ay * ay; return m <= r * r + r && m > (r - 1) * (r - 1) + (r - 1); }
  }
  return false;
}

// ------------------------------------------------------------------ ambient
const realByCluster = Array.from({ length: C }, () => []);
for (let i = 0; i < N; i++) if (g.nodes[i].ref) realByCluster[comm[i]].push(i);
const bridgeNbr = Array.from({ length: C }, () => new Set());
for (const e of bridges) { const a = comm[src[e]], b = comm[dst[e]]; if (a !== b) { bridgeNbr[a].add(b); bridgeNbr[b].add(a); } }
const arand = mulberry(SEED * 31 + 7);
let amb = null;
function quoteFrom(i) {
  const ref = g.nodes[i].ref; if (!ref) return null;
  let t = ''; try { t = A.textOf(ref) || ''; } catch { return null; }
  const item = A.get(ref); if (item && item.claim) t = item.claim; if (item && item.thesis) t = item.thesis;
  t = t.replace(/\s+/g, ' ').replace(/\*/g, '').trim();
  const sents = t.match(/[^.!?…]+[.!?…]+["”’)]*/g) || [t];
  const good = sents.map((s) => s.trim()).filter((s) => s.length > 50 && s.length < 230);
  if (!good.length) return null;
  return { text: good[Math.floor(arand() * Math.min(good.length, 4))], src: A.label(ref) || g.nodes[i].label, prov: A.provenanceOf(ref) };
}
function toggleAmbient() { state.ambient ? exitAmbient() : enterAmbient(); }
function enterAmbient() {
  if (N === 0 || C === 0) return;
  state.ambient = true; state.ambientSince = performance.now(); document.body.classList.add('ambient');
  deselect(); hover = -1;
  const ni = nearestNode(cam.x, cam.y);
  amb = { c: ni >= 0 ? comm[ni] : 0, leg: 0, phase: 'wait', t0: performance.now() - 2000, last: -1 };
}
function exitAmbient() {
  if (!state.ambient) return;
  if (ARR.proposal) dismissProposal();
  state.ambient = false; document.body.classList.remove('ambient'); cam.fly = null; amb = null;
  const cap = $('#caption'); if (!cap.hidden) develop(cap, false, 300);
}
function ambientTick(now) {
  if (!amb) return;
  proposalTick(now);
  if (cam.fly) return;
  if (amb.phase === 'wait' && !amb.hold) {
    const dwell = amb.leg === 0 ? 2500 : 9500;
    // slow drift while dwelling: the camera never stops dead
    if (!REDUCED) { const t = now / 1000; cam.vx = Math.sin(t * 0.071) * 6 / zoom(); cam.vy = Math.cos(t * 0.053 + 1.3) * 4 / zoom();
      cam.tLogZ = cam.logZ = cam.logZ + 0.000035 * Math.sin(t * 0.05); }
    if (now - amb.t0 > dwell) nextLeg(now);
  }
}
function nextLeg(now) {
  amb.leg++;
  const nb = [...bridgeNbr[amb.c]].filter((c) => c !== amb.last);
  const c = nb.length && arand() < 0.8 ? nb[Math.floor(arand() * nb.length)] : Math.floor(arand() * C);
  amb.last = amb.c; amb.c = c;
  const cl = CL[c], mode = amb.leg % 5 === 0 ? 'far' : (amb.leg % 3 === 0 ? 'near' : 'mid');
  hideCaption();
  if (mode === 'near' && realByCluster[c].length) {
    // pick a well-connected real record near the motif's core so 1:1 ambient always shows rich local structure
    const cand = realByCluster[c].map((i) => [i, quoteFrom(i)]).filter((p) => p[1])
      .sort((a, b) => (T.nodeDegree[b[0]] - T.nodeDegree[a[0]]) || (Math.hypot(X[a[0]] - cl.x, Y[a[0]] - cl.y) - Math.hypot(X[b[0]] - cl.x, Y[b[0]] - cl.y)));
    if (cand.length) {
      const [i, q] = cand[Math.floor(arand() * Math.min(cand.length, 4))];
      flyTo(X[i] - 40 / (z0 * 5.6), Y[i], z0 * 5.6, { rho: 1.1, ms: 8500, done: () => { amb.phase = 'wait'; amb.t0 = performance.now(); showCaption(cl.name, q); } });
      amb.phase = 'fly'; return;
    }
  }
  const r = mode === 'far' ? 1.05 : 1.9 + arand() * 1.3;
  const tx = mode === 'far' ? home.x : cl.x + (arand() - 0.5) * cl.r * 0.5, ty = mode === 'far' ? home.y : cl.y + (arand() - 0.5) * cl.r * 0.4;
  flyTo(tx, ty, z0 * r, { rho: 1.1, ms: mode === 'far' ? 8000 : 10000, done: () => {
    amb.phase = 'wait'; amb.t0 = performance.now();
    const ri = realByCluster[c].map((i) => quoteFrom(i)).filter(Boolean);
    showCaption(mode === 'far' ? 'The whole archive' : cl.name, mode === 'far' ? { text: `${fmt(N)} particles, ${fmt(E)} relations, ${C} motifs.`, src: 'Alexandria', prov: 'note' } : ri[Math.floor(arand() * ri.length)] || null);
  } });
  amb.phase = 'fly';
}
function showCaption(name, q) {
  const el = $('#caption');
  el.innerHTML = `<div class="nm">${esc(name)}</div>${q ? `<blockquote>${esc(q.text)}</blockquote><div class="src">${esc(q.src)}${q.prov && q.prov !== 'note' ? ' · ' + esc(provLabel(q.prov).toUpperCase()) : ''}</div>` : ''}`;
  develop(el, true, 700);
}
function hideCaption() { const el = $('#caption'); if (!el.hidden) develop(el, false, 500); }

// ------------------------------------------------------------------ the reading glass: at the finest grain the nearest real passage is set in type
let glassNode = -1;
function updateGlass(v, sem) {
  const el = $('#glass');
  const want = !HOSTED && state.loaded && !state.ambient && selected < 0 && v.P === 1 && ratio() >= 4.75 && !cam.drag && !cam.fly && !state.camMoving && (performance.now() - lastWheelAt > 500);
  let best = -1;
  if (want) {
    let bd = Infinity;
    const cxs2 = Wc * 0.42, cys2 = Hc * 0.5;
    for (let i = 0; i < N; i++) {
      if (!(attr[4 * i + 3] & 16)) continue;
      const [bx, by] = seenAt(v, i); const sx = bufToCss(v, bx), sy = bufToCss(v, by);
      if (sx < 40 || sy < 60 || sx > Wc - 380 || sy > Hc - 220) continue;
      const d = Math.hypot(sx - cxs2, sy - cys2) - (i === glassNode ? 120 : 0) - T.nodeWeight[i] * 60;
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0 && !glassText(best)) best = -1;
  }
  if (best !== glassNode) {
    glassNode = best;
    if (best < 0) { if (!el.hidden) develop(el, false, 250); }
    else { const q = glassText(best); el.innerHTML = `<div class="kick">${nodeKicker(best)}</div><p>${esc(q)}</p><div class="src">${esc(A.label(g.nodes[best].ref) || g.nodes[best].label)}</div>`; develop(el, true, 420); el._gw = el.offsetWidth || 330; el._gh = el.offsetHeight || 180; el._tr = ''; }
  }
  if (glassNode >= 0) {
    const s = sizeOf(glassNode, sem, focusNode >= 0) || 5;
    const [bx, by] = seenAt(v, glassNode);
    const gw = el._gw || el.offsetWidth || 330, gh = el._gh || el.offsetHeight || 180;
    const gx = Math.round(clamp(bufToCss(v, bx) + s / 2 + 16, 16, Math.max(16, Wc - gw - 16)));
    const gy = Math.round(clamp(bufToCss(v, by) - 14, 16, Math.max(16, Hc - gh - 16)));
    const tr = `translate(${gx}px, ${gy}px)`;
    if (el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
  }
}
const glassCache = new Map();
function glassText(i) {
  if (glassCache.has(i)) return glassCache.get(i);
  const ref = g.nodes[i].ref; let t = '';
  try { t = A.textOf(ref) || ''; } catch { t = ''; }
  const item = A.get(ref); if (item && item.claim) t = item.claim; if (item && item.thesis) t = item.thesis;
  t = t.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  if (t.length > 300) t = t.slice(0, 290).replace(/\s+\S*$/, '') + ' …';
  const r = t.length > 30 ? t : null; glassCache.set(i, r); return r;
}

// ------------------------------------------------------------------ chrome text
let _chromeEls = null, _chromeCache = {};
function updateChrome(v, sem) {
  if (!_chromeEls) {
    _chromeEls = {
      pl: $('#plate'), bs: $('#backSheet'), rb: $('#resetBtn'), ms: $('#mast'),
      pb: $('#pressBtn'), pr: $('#press'), res: $('#res'), zoomv: $('#zoomv'), vis: $('#vis'),
    };
  }
  const c = _chromeEls, cc = _chromeCache;
  const plTxt = `1:${v.P}`;
  if (c.pl && cc.pl !== plTxt) { c.pl.textContent = plTxt; cc.pl = plTxt; }
  const away = isAwayFromHome();
  const zoomedIn = state.loaded && !ARR.st.sort && (v.P < 4 || selected >= 0);
  if (c.bs && cc.bs !== !zoomedIn) { c.bs.hidden = !zoomedIn; cc.bs = !zoomedIn; }
  if (c.rb && cc.rb !== !away) { c.rb.hidden = !away; cc.rb = !away; }
  if (c.ms && cc.away !== away) { c.ms.classList.toggle('away', away); cc.away = away; }
  const prOn = !!(c.pr && !c.pr.hidden);
  if (c.pb && cc.prOn !== prOn) { c.pb.classList.toggle('on', prOn); cc.prOn = prOn; }
  const resTxt = `${v.w}×${v.h}`;
  if (c.res && cc.res !== resTxt) { c.res.textContent = resTxt; cc.res = resTxt; }
  const zTxt = `×${ratio().toFixed(2)}`;
  if (c.zoomv && cc.z !== zTxt) { c.zoomv.textContent = zTxt; cc.z = zTxt; }
  const visTxt = fmt(Math.min(N, sem.showCount));
  if (c.vis && cc.vis !== visTxt) { c.vis.textContent = visTxt; cc.vis = visTxt; }
}

// ------------------------------------------------------------------ loop
let resolveLoaded;
const loadedPromise = new Promise((r) => { resolveLoaded = r; });
let last = performance.now(), frames = [], cpuAvg = 0, hudT = 0, dustAcc = 0, tick = 0, tickAcc = 0, decoTime = 0, lastCursor = '';
const t0 = performance.now();
const startP = 32;
let loadGen = null, loadP = startP, loadDone = false;
let shownP = startP, prevShownP = null, transT0 = 0;
/** How long, in ms, a picture may spend on what is still being worked out. Where the pictures follow each other slowly, because drawing them takes long,
    it is up to half of the time between them: so much for each picture alone, and the titles would come only after a hundred of them. */
/** Reserve dedicated ground for the note block beside the person's own book and push all hills clear by one hill's rim before drawing. */
function clearHillsForNotePlot() {
  if (!mine.count || C === 0) { notePlot = null; return; }
  refreshGeometry();
  const contourRim = (c) => {
    let maxR = Math.max(c.r, c.core, 24);
    for (let k = 0; k < 8; k++) {
      const ca = Math.cos(k * Math.PI / 4), sa = Math.sin(k * Math.PI / 4);
      let r = 0;
      while (r < 1200 && toneOn(c.x + r * ca, c.y + r * sa) > TONES[1]) r += FS2 / 4;
      if (r > maxR) maxR = r;
    }
    return maxR + FS2 * 1.25;
  };
  const rims = CL.map(contourRim);
  CL.forEach((c, idx) => { c.contourR = rims[idx]; });
  const sortedRims = rims.slice().sort((a, b) => a - b);
  const rimMargin = sortedRims[Math.floor(sortedRims.length * 0.5)] || (FS2 * 2.5);
  const spanX = Math.max(400, world.mx1 - world.mx0), spanY = Math.max(300, world.my1 - world.my0);
  const zEst = Math.max(0.05, Math.min((Wc - 40) / (spanX * 1.25), (Hc - 52) / (spanY * 1.25)));
  const paperPad = Math.min(24 / zEst, Math.max(18 / zEst, rimMargin * 0.65)); // covers under(pen)'s 15px paper border without blowing up tiny windows
  const countK = clamp((Math.log10(Math.max(10, mine.count)) - 1) / 2.7, 0, 1);
  const smallNotes = mine.count > 0 && mine.count <= 20;
  const targetW = C === 1
    ? rimMargin * 1.95
    : smallNotes
      ? clamp(Math.max(spanX * 0.36, rimMargin * 3.4), rimMargin * 3.0, Math.max(rimMargin * 3.2, spanX * 0.48))
      : clamp(Math.max(spanX * (0.20 + 0.16 * countK), rimMargin * (2.4 + 1.5 * countK)), rimMargin * 2.2, Math.max(rimMargin * 2.2, spanX * 0.44));
  const targetH = C === 1
    ? rimMargin * 1.35
    : smallNotes
      ? clamp(Math.max(spanY * 0.44, rimMargin * 2.7, targetW * 0.68), rimMargin * 2.5, Math.max(rimMargin * 2.6, spanY * 0.60))
      : clamp(Math.max(spanY * (0.26 + 0.22 * countK), targetW / 1.35), rimMargin * 2.1, Math.max(rimMargin * 2.1, spanY * 0.56));

  let ownIdx = g.clusters.findIndex((c) => c && c.ownWork === 1);
  if (ownIdx < 0) ownIdx = g.clusters.findIndex((c) => c && c.ownWork);
  const mapCx = (world.mx0 + world.mx1) / 2, mapCy = (world.my0 + world.my1) / 2;

  let plotX = mapCx, plotY = mapCy, side = 1;
  if (ownIdx >= 0 && smallNotes) {
    // Keep own work and small notebook together right near the middle of the sheet.
    side = 1;
    plotX = mapCx + targetW * 0.16;
    plotY = mapCy;
  } else if (ownIdx >= 0) {
    const own = CL[ownIdx];
    side = own.x <= mapCx ? 1 : -1;
    const gapOwn = paperPad + rims[ownIdx] + rimMargin * 0.6;
    plotX = own.x + side * (gapOwn + targetW / 2);
    plotY = own.y;
  } else if (C === 1) {
    // One borrowed book and own notes: place the notebook page calmly to the left of the book at the same vertical centre.
    const only = CL[0];
    side = -1;
    const gapOnly = paperPad + rims[0] + rimMargin * 0.6;
    plotX = only.x - (gapOnly + targetW / 2);
    plotY = only.y;
  }

  const pos = CL.map((c) => ({ x: c.x, y: c.y }));
  const keepOut = (c) => {
    const extra = paperPad + (c === ownIdx ? rimMargin * 0.6 : rimMargin * 0.9);
    const hw = targetW / 2 + rims[c] + extra;
    const hh = targetH / 2 + rims[c] + extra;
    if (c === ownIdx) {
      pos[c].x = plotX - side * hw;
      pos[c].y = plotY;
      return;
    }
    let dx = pos[c].x - plotX, dy = pos[c].y - plotY;
    if (Math.abs(dx) < hw && Math.abs(dy) < hh) {
      const pushX = hw - Math.abs(dx), pushY = hh - Math.abs(dy);
      if (pushX <= pushY) pos[c].x = plotX + (dx === 0 ? (pos[c].x >= mapCx ? 1 : -1) : Math.sign(dx)) * hw;
      else pos[c].y = plotY + (dy === 0 ? (pos[c].y >= mapCy ? 1 : -1) : Math.sign(dy)) * hh;
    }
  };

  for (let c = 0; c < C; c++) keepOut(c);
  for (let it = 0; it < 42; it++) {
    for (let i = 0; i < C; i++) {
      for (let j = i + 1; j < C; j++) {
        let dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
        const dist = Math.hypot(dx, dy) || 1e-4;
        const minD = rims[i] + rims[j] + FS2 * 0.6;
        if (dist >= minD) continue;
        const push = (minD - dist) * 0.52;
        const ux = dx / dist, uy = dy / dist;
        if (i === ownIdx) { pos[j].x += ux * push * 2; pos[j].y += uy * push * 2; }
        else if (j === ownIdx) { pos[i].x -= ux * push * 2; pos[i].y -= uy * push * 2; }
        else { pos[i].x -= ux * push; pos[i].y -= uy * push; pos[j].x += ux * push; pos[j].y += uy * push; }
      }
    }
    for (let c = 0; c < C; c++) keepOut(c);
  }

  for (let c = 0; c < C; c++) {
    const dx = pos[c].x - CL[c].x, dy = pos[c].y - CL[c].y;
    if (dx === 0 && dy === 0) continue;
    cxs[c] += dx; cys[c] += dy;
    for (let i = 0; i < N; i++) if (comm[i] === c) { X[i] += dx; Y[i] += dy; }
  }
  notePlot = { x: plotX, y: plotY, w: targetW, h: targetH, paperPad };
  refreshGeometry();
  R.setPositions(X, Y, rank, comm);
}

const mayTake = (real) => (real > 1 / 30 ? Math.min(250, real * 500) : 6);
function frame(now, dt, wind, real = dt) {
  if (waysStale()) { AGG.gen = findWays(); AGG.ms = 0; }
  stepAggregates(mayTake(real));
  const cpu0 = performance.now();
  last = now; state.dt = dt;
  frames.push(dt * 1000); if (frames.length > 120) frames.shift();
  decoTime += dt * wind;

  // loading: relax the layout while the plate develops from 1:32
  if (!loadDone) {
    if (!loadGen) { loadGen = relaxSteps(Q.get('relax') === '0' ? 0 : RX.it); }
    let p = 1, r;
    for (let k = 0, t0 = performance.now(); k < 6 || (real > 1 / 30 && performance.now() - t0 < mayTake(real)); k++) { r = loadGen.next(); if (r.done) break; p = r.value; }
    refreshGeometry(); if (!state.fitted) { fit(true); state.fitted = true; }
    R.setPositions(X, Y, rank, comm); R.computeField(bounds, FS1, FS2);
    const want = r.done ? null : (p < 0.3 ? 32 : p < 0.6 ? 16 : 8);
    if (want && want !== shownP) { prevShownP = (!state.deco || REDUCED) ? null : shownP; shownP = want; transT0 = now; }
    $('#loadp').textContent = `1:${shownP}`;
    if (r.done) {
      loadDone = true; clearHillsForNotePlot(); refreshGeometry(); ARR.BX = Float32Array.from(X); ARR.BY = Float32Array.from(Y); ARR.world = { ...world }; buildAggregates(); R.computeField(bounds, FS1, FS2); fit(false); measureHigh(); applyInitialView();
      state.loaded = true; resolveLoaded(); grid || refreshGeometry();
      develop($('#loading'), false, 400);
    }
  }

  stepArrangement(now); lookBack(now);
  // camera, ambient
  if (state.ambient) ambientTick(now);
  const moving = updateCamera(dt, now); state.camMoving = moving;
  const r = ratio();
  if (state.loaded) { const nl = levelFor(r); if (nl !== lvl) lvl = nl; }
  const targetP = state.loaded ? LEVELS[lvl] : shownP;
  if (state.loaded && targetP !== shownP) {
    if (!state.deco || REDUCED) {
      prevShownP = null; shownP = targetP; transT0 = now;
    } else if (prevShownP && targetP === prevShownP && now - transT0 < TRANS_MS) {
      // Zoom reversed mid-transition: flip cleanly instead of binding the same FBO to both slots
      const pr = clamp((now - transT0) / TRANS_MS, 0, 1);
      prevShownP = shownP; shownP = targetP; transT0 = now - (1 - pr) * TRANS_MS;
    } else {
      if (prevShownP && now - transT0 < TRANS_MS) {
        const pr = (now - transT0) / TRANS_MS;
        if (pr < 0.5 && prevShownP !== targetP) shownP = prevShownP;
      }
      prevShownP = shownP; shownP = targetP; transT0 = now;
    }
  }
  let prog = 0;
  if (prevShownP) {
    const f = (now - transT0) / TRANS_MS;
    if (f >= 1) prevShownP = null;
    else prog = Math.ceil(f * 6) / 6;     // twelve frames a second: six stepped frames per develop
  }

  const viewKey = `${cam.x},${cam.y},${cam.logZ},${shownP}`;
  state.viewMoved = viewKey !== state.viewKey; state.viewKey = viewKey;

  // hover (after a short intent delay)
  if (state.loaded && !state.ambient && state.pointer && !cam.drag && !cam.fly) {
    const h = pickNode(state.pointer[0], state.pointer[1]);
    if (h !== pendingHover) { pendingHover = h; hoverT = now; }
    if (now - hoverT > 70 && h !== hover) { hover = h; if (selected < 0 && !hasAlone()) syncFocus(); }
    const clickable = h >= 0 || (app && pickLink(state.pointer[0], state.pointer[1]) >= 0) || (ratio() < 2.2 && (titleAt(state.pointer[0], state.pointer[1]) >= 0 || clusterAt(state.pointer[0], state.pointer[1]) >= 0));
    state.land = h < 0 && hover < 0 && selected < 0 && !hasAlone() && !sortedOut() && ratio() < 2.2 ? landUnder(state.pointer[0], state.pointer[1]) : null;
    const cur = clickable ? 'pointer' : 'crosshair';
    if (cur !== lastCursor) { lastCursor = cur; canvas.style.cursor = cur; }
  } else state.land = null;
  if (!state.pointer && hover >= 0 && state.fromNode == null) { hover = -1; if (selected < 0 && !hasAlone()) syncFocus(); }
  if (selected < 0 && !hasAlone() && focusNode >= 0 && shownP > 2 && state.fromNode == null) syncFocus();

  // decoration clock (12 fps steps)
  tickAcc += dt * wind; if (tickAcc > 1 / 12) { const n = Math.floor(tickAcc * 12); tickAcc -= n / 12; tick += n; if (state.deco) stepDust(decoTime, n / 12); }
  if (state.deco && !(wind > 0)) stillDust();

  // render
  const sem = semantics(state.loaded ? r : 1, shownP);
  const v = viewFor(shownP); state.view = v; state.sem = sem; raise(now);
  const fine = grain(shownP), gv = viewFor(fine), gs = printed(sem, shownP); gv.step = stepIn(gv); hill.css = gv.step * bufToCss(gv, 1);   // what the scene is printed with; the names keep to the coarser grain
  if (!state.loaded && hostGone()) { stopGraph(); return; }
  if (HOSTED && state.loaded && !app) app = joinApp();
  const focusOn = focusActive();
  const marks = [];
  if (state.loaded) {
    if (hover >= 0 && hover !== selected && !hasAlone()) { const s = sizeOf(hover, gs, focusOn) || 1; const [bx, by] = seenAt(gv, hover); marks.push({ x: bx, y: by, size: s + 6 + ((s + 6) % 2 ? 0 : 1), idx: IDX.INK }); }
    else if (state.land?.i >= 0) { const [bx, by] = landSeen(gv, state.land); marks.push({ x: bx, y: by, size: (sizeOf(state.land.i, gs, focusOn) || 1) + 6, idx: IDX.INK }); }
    const mNodes = linkEdge >= 0 ? [src[linkEdge], dst[linkEdge]] : (selected >= 0 ? [selected] : []);
    for (const ni of mNodes) { const s = sizeOf(ni, gs, focusOn) || 1; const [bx, by] = seenAt(gv, ni); const sz = s + (fine >= 4 ? 6 : 12); marks.push({ x: bx, y: by, size: sz % 2 ? sz : sz + 1, idx: IDX.RED }); }
  }
  const flowGF = flowGain();
  const common = { time: wind > 0 ? decoTime : 0 /* at rest the blink of what is recent stands on */, clock: Math.floor(decoTime * 12) / 12, still: REDUCED, tick, deco: state.deco, focusOn, fieldW: sem.fieldW, showCount: state.loaded ? sem.showCount : 0,
    night: !!pal().dark, swell: -Math.floor(decoTime * 12) / 260, far: shownP >= 4, fine: fine < shownP ? 2 : shownP < 4 ? 1 : 0,
    maxLen: sem.maxLen * dpr / gv.pd, edgeCount: state.loaded ? sem.edgeCount : 0, bridgeCount: state.loaded ? sem.bridgeCount : 0, sizeMin: gs.sizeMin, sizeK: gs.sizeK, g1: FG1, g2: FG2, coast: true, marks,
    flowW: state.loaded && (AGG.base || !AGG.gen) && !arrQuiet() ? sem.flowW : 0, gF: flowGF, flowCell: gs.flowCell, routes: state.loaded && !arrQuiet() ? sem.routes : 0, screen: state.original ? 0 : ARR.st.screen, inView: shownP === 1 ? 2 : 1, fieldDim: selected >= 0 || hasAlone(), dustHL: now < state.dustHLUntil };   // the leaving dust holds steady red (never blinks): a blink always means recency
  R.beginTimer();
  const L1 = R.level(gv.pd, Wd, Hd, `at ${shownP}`); L1.P = gv.pd;   // two grains can be printed alike, and are shown one over the other
  R.drawScene(L1, { ...common, ...gv });
  let L0 = null;
  if (prevShownP) {
    const g0 = grain(prevShownP), v0 = viewFor(g0), s0 = printed(semantics(state.loaded ? r : 1, prevShownP), prevShownP); v0.step = prevShownP >= 4 ? stepIn(v0) : 0;
    L0 = R.level(v0.pd, Wd, Hd, `at ${prevShownP}`); L0.P = v0.pd;
    const m0 = marks.map((m) => { const k = v0.scale / gv.scale; return { ...m, x: Math.floor((m.x - gv.hx) * k + v0.hx) + 0.5, y: Math.floor((m.y - gv.hy) * k + v0.hy) + 0.5 }; });
    R.drawScene(L0, { ...common, ...v0, far: prevShownP >= 4, fine: g0 < prevShownP ? 2 : prevShownP < 4 ? 1 : 0, fieldW: s0.fieldW, showCount: state.loaded ? s0.showCount : 0, edgeCount: state.loaded ? s0.edgeCount : 0, bridgeCount: state.loaded ? s0.bridgeCount : 0, sizeMin: s0.sizeMin, sizeK: s0.sizeK, marks: m0, flowW: common.flowW ? s0.flowW : 0, flowCell: s0.flowCell, routes: common.routes ? s0.routes : 0 });
  }
  // palette wipe (decoration): a scan from the top at twelve steps a second
  let wipe = 1e9;
  if (state.palOld) {
    const f = (now - state.wipeT) / 700;
    if (f >= 1) { state.palOld = null; R.setPalette(palCols(pal())); }
    else wipe = Math.ceil(f * 9) / 9 * Hd;
  }
  // the loupe (hold Shift): attention develops a disc of the plate one grain finer, as in the de-rez study
  let loupe = null, LF = null;
  const devOn = arrDevelopScreen(v);
  if (((state.loupe && state.pointer && !state.ambient) || devOn) && !L0 && state.loaded && shownP > 1) {
    const fp = shownP / 2, vf = viewFor(fp), sf = semantics(r * 1.0001, fp);
    LF = R.level(Pdev(fp), Wd, Hd, 'glass'); LF.P = Pdev(fp);
    R.drawScene(LF, { ...common, ...vf, far: fp >= 4, fine: fp < 4 ? 1 : 0, fieldW: sf.fieldW, showCount: sf.showCount, edgeCount: sf.edgeCount, bridgeCount: sf.bridgeCount, sizeMin: sf.sizeMin, sizeK: sf.sizeK, marks: [], flowW: common.flowW ? sf.flowW : 0, flowCell: sf.flowCell, routes: common.routes ? sf.routes : 0 });
    if (state.loupe && state.pointer && !state.ambient) loupe = [state.pointer[0] * dpr, state.pointer[1] * dpr, 120 * dpr];
  }
  const arrU = { dev: LF ? devOn : null, mask: arrMaskScreen(v), plate: state.original ? 0 : (ARR.st.plate || 0) };
  if (L0) R.composite(L0, L1, prog, Wd, Hd, wipe, null, arrU); else R.composite(L1, LF, 0, Wd, Hd, wipe, loupe, arrU);
  R.endTimer();
  mine.frame(dt, wind);   // before the titles, which keep clear of it
  drawOverlay(v, sem, now);
  updateGlass(v, sem);

  const cpu = performance.now() - cpu0; cpuAvg = cpuAvg * 0.95 + cpu * 0.05;
  if (now - hudT > 250) {
    hudT = now; updateChrome(v, sem);
    if (state.hud) {
      const sorted = frames.slice().sort((a, b) => a - b), avg = frames.reduce((a, b) => a + b, 0) / frames.length;
      $('#hud').innerHTML = `FRAME ${avg.toFixed(2)} ms <i>p95 ${sorted[Math.floor(sorted.length * 0.95)].toFixed(2)}</i><br>JS ${cpuAvg.toFixed(2)} ms<br>GPU ${R.timer ? R.gpuMs.toFixed(2) + ' ms' : 'n/a'}<br>BUFFER ${v.w}×${v.h} @ 1:${v.P}<br>DEVICE ${Wd}×${Hd}<br>N ${fmt(N)} · E ${fmt(E)}<br>EDGES DRAWN ${fmt(focusOn ? R.focusCount + R.bridgeCount : Math.min(sem.edgeCount, rest.length) + bridges.length)}`;
    }
  }
  window.__pf.frame++;
}

// ------------------------------------------------------------------ the agent's hand
// An agent may re-print this plate: move motifs on the sheet, re-sort the whole field by another key,
// change the ink and the screen, develop a region like a photograph, lay a mask, frame and annotate.
// Everything goes through one executor (window.graph.direct), every directive is logged in the press
// log, and the arrangement carries the agent's sign. The record itself is never touched: no particle is
// removed or invented, and an agent's figures are drawn in the agent's own colour, never in the inks of
// real relations. Hold O to see the plate exactly as it stood before any agent touched it.
const AGENTS = {
  claude: { id: 'claude', name: 'CLAUDE', glyph: 'CLAUDE', col: '#D97757', colDark: '#F29B7B', screenNote: 'checker' },
  codex: { id: 'codex', name: 'CODEX', glyph: 'CODEX', col: '#0E8F6E', colDark: '#42E3B8', screenNote: 'line' },
  antigravity: { id: 'antigravity', name: 'ANTIGRAVITY', glyph: 'ANTIGRAVITY', col: '#7C4DFF', colDark: '#B392FF', screenNote: 'diagonal' },
};
const AGENT_IDS = Object.keys(AGENTS);
function agentCol(a) { const ag = AGENTS[a] || AGENTS.claude; return pal().dark ? ag.colDark : ag.col; }
const INKS = {
  vellum: { id: 'vellum', name: 'VELLUM', note: 'burnt sienna and iron-gall on vellum', paper: '#F3ECDD', field: '#B4471C', ink: '#21170E', agent: '#5B3C8C', red: '#1C5FB0', dust: '#B4471C', dark: false, fieldName: 'burnt sienna', redName: 'blue', inkName: 'iron-gall brown' },
  blueprint: { id: 'blueprint', name: 'BLUEPRINT', note: 'white lines on a drafting blue', paper: '#0E2A47', field: '#7DC3F0', ink: '#EEF4F8', agent: '#FFD166', red: '#FF6A3D', dust: '#7DC3F0', dark: true, fieldName: 'pale cyan', redName: 'orange', inkName: 'white' },
  flare: { id: 'flare', name: 'FLARE', note: 'magenta and sodium yellow on black', paper: '#09090E', field: '#FF2E88', ink: '#F6F1E4', agent: '#3DF5FF', red: '#FFE14A', dust: '#FF2E88', dark: true, fieldName: 'magenta', redName: 'yellow', inkName: 'bone' },
  verdigris: { id: 'verdigris', name: 'VERDIGRIS', note: 'oxidized pine and madder crimson on laid linen', paper: '#ECEEE4', field: '#1A5C4B', ink: '#16201B', agent: '#2E7366', red: '#C2293A', dust: '#1A5C4B', dark: false, fieldName: 'oxidized pine', redName: 'madder crimson', inkName: 'charcoal' },
  amber: { id: 'amber', name: 'AMBER', note: 'luminous amber ochre and turquoise bridges on smoked umber', paper: '#110D09', field: '#E0982A', ink: '#F5ECD8', agent: '#B896FF', red: '#30DFC6', dust: '#B37220', dark: true, fieldName: 'amber ochre', redName: 'turquoise', inkName: 'warm ivory' },
};
const SCREENS = { bayer: 0, line: 1, dot: 2, diagonal: 3, crosshatch: 4, contour: 5 };
const SCREEN_NAMES = ['Bayer dither', 'line screen', 'clustered dot', 'diagonal screen', 'intaglio crosshatch', 'topographic contour'];
const PLATES = { none: 0, relief: 1, phosphor: 2 };
const PLATE_NAMES = ['plain sheet', 'letterpress relief on laid paper', 'nocturnal phosphor darkroom'];
const SORT_KEYS = { year: 'year', hand: 'hand', kind: 'kind' };
const VERBS = {
  gather: 'composition: draw a motif in on itself (k = share of its spread kept)',
  part: 'composition: push the other motifs away from one (d = share of the sheet)',
  promote: 'composition: carry a motif to the centre of the sheet and part the rest',
  fold: 'composition: fold a motif away into a small knot at its place',
  sort: 'composition: re-sort the whole field into columns by year, hand or kind',
  ink: 'appearance: re-ink the plate with one of the agent inks (legend follows)',
  screen: 'appearance: change the screen that prints tone (bayer, line, dot, diagonal, crosshatch, contour)',
  plate: 'appearance: whole-plate impression and optical finish (none, relief, phosphor)',
  develop: 'appearance: develop a region one grain finer, coming up like a photograph',
  mask: 'appearance: thin the ink everywhere outside a region (nothing is removed)',
  frame: 'figure: draw a named frame around a motif or record, in the agent\'s colour',
  note: 'figure: set a short annotation beside a motif or record',
  look: 'camera: frame a motif or record at far, mid or near',
  tour: 'camera: a sequence of looks with holds',
  hold: 'time: wait before the next directive',
  keep: 'keeping: save the arrangement as a named view',
};
const ARR = { list: [], refusals: [], batches: [], baseSnap: null, prePressSnap: null, lastRevertSnap: null, pendingBatchLen: null, st: deriveEmpty(), BX: null, BY: null, anim: null, views: [], devT0: new Map(), pendingFrom: null, proposal: null, token: 0, agent: 'claude', seq: 0, pressCollapsed: false, pressShifted: false, lockedTarget: null, lastRevertAt: -1e9, pressIdleT: 0, stampIdleT: 0 };
function pressInset() {
  const el = $('#press');
  if (!el || el.hidden || ARR.pressCollapsed) return 0;
  return Math.min(340, Wc - 32) + (EMBED ? 24 : 36);
}
function plateFit(inset = pressInset()) {
  const wb = (ARR.st && ARR.st.sort && ARR.world) ? ARR.world : world;
  const w = Math.max(1, wb.fx1 - wb.fx0), h = Math.max(1, wb.fy1 - wb.fy0);
  const availW = Math.max(280, Wc - inset - (EMBED ? 20 : 40));
  const availH = EMBED ? Hc - foot() : (Hc - 120);
  const z = Math.min(availW / (w * 1.06), availH / (h * 1.06));
  return { x: (wb.fx0 + wb.fx1) / 2 - (inset / 2) / z, y: (wb.fy0 + wb.fy1) / 2 + foot() / 2 / z, z };
}
function adjustForPress(open) {
  if (!state.loaded) return;
  if (open && pressInset() > 0) {
    if (ARR.st.sort || ratio() < 1.65) {
      const f = plateFit(pressInset());
      ARR.pressShifted = true;
      flyTo(f.x, f.y, f.z, { ms: 460 });
    }
  } else if (ARR.pressShifted) {
    ARR.pressShifted = false;
    if (ARR.st.sort || ratio() < 1.65) { const f = ARR.st.sort ? plateFit(0) : home; flyTo(f.x, f.y, f.z, { ms: 460 }); }
  }
}
try { ARR.views = JSON.parse(localStorage.getItem('pixelfield.views') || '[]'); } catch { ARR.views = []; }
function deriveEmpty() { return { pos: null, ink: null, inkBy: null, screen: 0, screenBy: null, plate: 0, plateBy: null, develop: null, mask: null, figures: [], sort: null, moved: [], by: [] }; }

// --- targets
function motifIndex(m) {
  if (m == null) return -1; if (typeof m === 'number') return m >= 0 && m < C ? m : -1;
  const lc = String(m).toLowerCase();
  const c = CL.find((c) => c.motif === m || c.name.toLowerCase() === lc || ('m-' + c.name.toLowerCase().replace(/[^a-z]+/g, '-')) === lc);
  return c ? c.k : -1;
}
function resolveTarget(t) {
  if (!t) return { c: -1, i: -1 };
  if (t.record != null) { const i = g.nodes.findIndex((n) => n.id === t.record || n.ref === t.record); if (i >= 0) return { c: comm[i], i }; }
  return { c: motifIndex(t.motif), i: -1 };
}
function targetName(t) { const r = resolveTarget(t); return r.i >= 0 ? shortLabel(r.i) : r.c >= 0 ? CL[r.c].name : 'the plate'; }
function centroid(c, ax, ay) { let x = 0, y = 0, n = 0; for (let i = 0; i < N; i++) if (comm[i] === c) { x += ax[i]; y += ay[i]; n++; } return n ? [x / n, y / n] : [0, 0]; }
function spreadOf(c, ax, ay) { const [cx, cy] = centroid(c, ax, ay); let s = 0, n = 0; for (let i = 0; i < N; i++) if (comm[i] === c) { s += (ax[i] - cx) ** 2 + (ay[i] - cy) ** 2; n++; } return Math.sqrt(s / Math.max(1, n)); }

// --- derive the whole arrangement from the list (so stepping back is exact)
function derive(list) {
  const st = deriveEmpty();
  let WX = null, WY = null;
  const work = () => { if (!WX) { WX = Float32Array.from(ARR.BX); WY = Float32Array.from(ARR.BY); } };
  const wb = ARR.world, W0 = wb.fx1 - wb.fx0, H0 = wb.fy1 - wb.fy0;
  for (const d of list) {
    const p = d.params || {}, tg = resolveTarget(d.target), c = tg.c;
    if (!st.by.includes(d.agent)) st.by.push(d.agent);
    switch (d.verb) {
      case 'gather': case 'fold': { if (c < 0) break; work(); const k = d.verb === 'fold' ? 0.14 : clamp(+p.k || 0.5, 0.1, 1); const [cx, cy] = centroid(c, WX, WY);
        for (let i = 0; i < N; i++) if (comm[i] === c) { WX[i] = cx + (WX[i] - cx) * k; WY[i] = cy + (WY[i] - cy) * k; }
        st.moved.push({ c, verb: d.verb, by: d.agent }); break; }
      case 'part': case 'promote': { if (c < 0) break; work();
        if (d.verb === 'promote') { const [cx, cy] = centroid(c, WX, WY), mx = (wb.fx0 + wb.fx1) / 2, my = (wb.fy0 + wb.fy1) / 2;
          for (let i = 0; i < N; i++) if (comm[i] === c) { WX[i] += mx - cx; WY[i] += my - cy; } }
        const [cx, cy] = centroid(c, WX, WY), dd = clamp(+p.d || 0.16, 0, 0.4) * Math.max(W0, H0), R0 = spreadOf(c, WX, WY) * 2.2;
        const cen = CL.map((o) => centroid(o.k, WX, WY));
        for (let i = 0; i < N; i++) { const o = comm[i]; if (o === c) continue; const vx = cen[o][0] - cx, vy = cen[o][1] - cy, L = Math.hypot(vx, vy) || 1;
          const push = dd * Math.exp(-Math.max(0, L - R0) / (0.5 * Math.max(W0, H0))); WX[i] += vx / L * push; WY[i] += vy / L * push; }
        st.moved.push({ c, verb: d.verb, by: d.agent }); break; }
      case 'sort': { const key = SORT_KEYS[p.key] || 'year'; work(); st.figures = []; st.develop = null; st.mask = null; st.sort = layoutSorted(key, WX, WY); st.sort.by = d.agent; st.moved.push({ c: -1, verb: 'sort', by: d.agent }); break; }
      case 'ink': { const ink = INKS[p.ink]; if (ink) { st.ink = { ...ink, by: d.agent }; } else if (p.ink === 'proof') st.ink = null; break; }
      case 'screen': { st.screen = SCREENS[p.screen] ?? 0; st.screenBy = d.agent; break; }
      case 'plate': { st.plate = PLATES[p.plate] ?? 0; st.plateBy = d.agent; break; }
      case 'develop': { if (c < 0 && tg.i < 0) break; st.develop = { t: d.target, r: +p.r || 1.2, over: (+p.over || 2.4), id: d.id, by: d.agent }; break; }
      case 'mask': { if (c < 0 && tg.i < 0) break; st.mask = { t: d.target, r: +p.r || 1.4, keep: clamp(p.keep == null ? 0.25 : +p.keep, 0.05, 0.9), by: d.agent }; break; }
      case 'frame': case 'note': { if (c < 0 && tg.i < 0) break; st.figures.push({ kind: d.verb, t: d.target, text: String(p.name || p.text || '').slice(0, 90), by: d.agent }); break; }
      case 'clear': { if (p.what === 'mask') st.mask = null; if (p.what === 'develop') st.develop = null; if (p.what === 'figures') st.figures = []; break; }
    }
  }
  if (WX) st.pos = [WX, WY];
  return st;
}
// a sorted field: one column per key value, particles stacked bottom-up in motif order, so the plate becomes a histogram made of itself.
// When one category dominates (low fill), column widths scale proportionally so the picture fills the sheet while area remains strictly proportional to count.
function layoutSorted(key, WX, WY) {
  if (N === 0) return { key, cols: [], scaled: false, cx: 0, yb: 0 };
  const val = (i) => key === 'year' ? T.nodeYear[i] : key === 'hand' ? T.nodeProvenance[i] : T.nodeType[i];
  const label = (v) => key === 'year' ? String(v) : key === 'hand' ? provLabel(PROVS[v]).toUpperCase() : String(TYPES[v]).toUpperCase();
  const groups = new Map(); for (let i = 0; i < N; i++) { const v = val(i); if (!groups.has(v)) groups.set(v, []); groups.get(v).push(i); }
  const keys = [...groups.keys()].sort((a, b) => a - b), K2 = keys.length;
  const counts = keys.map((k) => groups.get(k).length);
  const maxc = Math.max(...counts);
  const sortedCounts = counts.slice().sort((a, b) => a - b);
  const medc = sortedCounts[sortedCounts.length >> 1] || 1;
  const fill = N / (K2 * maxc);
  const wb = ARR.world, W0 = (wb.fx1 - wb.fx0) * 0.92, H0 = (wb.fy1 - wb.fy0) * 0.74;
  const gap = 3;
  const scaled = K2 >= 2 && (fill < 0.40 || maxc / medc > 4.5);
  let best = null;
  if (!scaled) {
    for (let cw = 1; cw <= 90; cw++) {
      const u = Math.min(W0 / (K2 * (cw + gap)), H0 / Math.ceil(maxc / cw));
      if (!best || u > best.u) best = { cws: keys.map(() => cw), u };
    }
  } else {
    const weights = counts.map((n) => Math.pow(n, 0.62));
    const wSum = weights.reduce((a, b) => a + b, 0);
    for (let totalCols = K2 * 4; totalCols <= 260; totalCols += 2) {
      const cws = weights.map((w) => Math.max(3, Math.round((w / wSum) * totalCols)));
      const sumW = cws.reduce((a, b) => a + b, 0) + K2 * gap;
      const maxH = Math.max(...counts.map((n, j) => Math.ceil(n / cws[j])));
      const u = Math.min(W0 / sumW, H0 / maxH);
      if (!best || u > best.u) best = { cws, u };
    }
  }
  const { cws, u } = best;
  const totalW = (cws.reduce((a, b) => a + b, 0) + K2 * gap) * u;
  const x0 = (wb.fx0 + wb.fx1) / 2 - totalW / 2, yb = (wb.fy0 + wb.fy1) / 2 + H0 / 2;
  const cols = [];
  let curX = x0;
  keys.forEach((k, j) => {
    const cw = cws[j];
    const ids = groups.get(k).sort((a, b) => comm[a] - comm[b] || T.nodeWeight[b] - T.nodeWeight[a]);
    const cx0 = curX + (gap * 0.5) * u;
    ids.forEach((i, m) => { WX[i] = cx0 + (m % cw) * u + u / 2; WY[i] = yb - Math.floor(m / cw) * u - u / 2; });
    cols.push({ label: label(k), n: ids.length, x: cx0 + cw * u / 2, y: yb + u * 1.6, top: yb - Math.ceil(ids.length / cw) * u });
    curX += (cw + gap) * u;
  });
  return { key, cols, scaled, cx: (wb.fx0 + wb.fx1) / 2, yb };
}

// --- transitions
/** An agent has laid everything out in columns: then there is no land. */
const sortedOut = () => !state.original && (!!ARR.st.sort || !!ARR.anim?.isSort);
function arrQuiet() { return !state.original && (!!ARR.st.sort || !!(ARR.anim && ARR.anim.isSort)); }
function setList(list, ms, opts = {}) {
  const prevInk = ARR.st.ink ? ARR.st.ink.id : null, oldCols = palCols(pal()), prevSort = !!ARR.st.sort;
  ARR.list = list; const st = derive(list); ARR.st = st;
  if (state.original) showOriginal(false);
  const TX = st.pos ? st.pos[0] : ARR.BX, TY = st.pos ? st.pos[1] : ARR.BY;
  let differs = false; for (let i = 0; i < N; i++) if (TX[i] !== X[i] || TY[i] !== Y[i]) { differs = true; break; }
  if (differs) {
    const dur = (REDUCED || opts.instant) ? 0 : Math.max(0, ms == null ? 1400 : ms);
    const fcx = new Float32Array(C), fcy = new Float32Array(C), tcx = new Float32Array(C), tcy = new Float32Array(C);
    for (let c = 0; c < C; c++) { fcx[c] = CL[c].x; fcy[c] = CL[c].y; const tc = centroid(c, TX, TY); tcx[c] = tc[0]; tcy[c] = tc[1]; }
    ARR.anim = { fx: Float32Array.from(X), fy: Float32Array.from(Y), tx: TX, ty: TY, fcx, fcy, tcx, tcy, isSort: !!st.sort || prevSort, t0: performance.now(), ms: dur };
    if (dur === 0) stepArrangement(performance.now());
  } else if (!list.length && AGG.base) {
    ARR.anim = null;
    backToBase();
    R.computeField(bounds, FS1, FS2);
  }
  if ((st.ink ? st.ink.id : null) !== prevInk) applyPalette(opts.instant ? null : oldCols);
  if (st.develop && !ARR.devT0.has(st.develop.id)) ARR.devT0.set(st.develop.id, opts.instant ? performance.now() - 20000 : performance.now());
  for (const c of CL) c.lastPlace = null;
  renderStamp(); renderPress(); drawLegend();
}
function stepArrangement(now) {
  const a = ARR.anim; if (!a || state.original) return;
  const t = a.ms ? clamp((now - a.t0) / a.ms, 0, 1) : 1, e = t * t * (3 - 2 * t);
  for (let i = 0; i < N; i++) { X[i] = a.fx[i] + (a.tx[i] - a.fx[i]) * e; Y[i] = a.fy[i] + (a.ty[i] - a.fy[i]) * e; }
  moved++;
  if (!a.isSort) {
    for (let c = 0; c < C; c++) { CL[c].x = a.fcx[c] + (a.tcx[c] - a.fcx[c]) * e; CL[c].y = a.fcy[c] + (a.tcy[c] - a.fcy[c]) * e; }
    if (AGG.routeArr) buildTraces();
  }
  R.setPositions(X, Y, rank, comm); R.computeField(bounds, FS1, FS2);
  if (t >= 1) {
    ARR.anim = null;
    refreshGeometry();
    if ((!ARR.list.length || !ARR.st.pos) && AGG.base) {
      backToBase();
    } else {
      buildAggregates();
    }
    R.computeField(bounds, FS1, FS2);
    for (const c of CL) c.lastPlace = null; labelPlan = []; lastDeclutter = 0;
  }
}
function showOriginal(on) {
  if (!state.loaded || !ARR.BX || !!state.original === on || (on && !ARR.list.length)) return;
  state.original = on;
  if (on) {
    ARR.live = [Float32Array.from(X), Float32Array.from(Y)];
    ARR.liveView = captureUserState();
    cam.fly = null;
    X.set(ARR.BX); Y.set(ARR.BY);
  } else {
    if (ARR.live) { X.set(ARR.live[0]); Y.set(ARR.live[1]); }
  }
  refreshGeometry();
  const ag = on || !AGG.flowArr ? AGG.base : AGG;
  if (ag && ag.flowArr) { R.setFlow(ag.flowArr); R.setRoutes(ag.routeArr); R.setTerms(ag.termArr); }
  R.setPositions(X, Y, rank, comm); R.computeField(bounds, FS1, FS2);
  if (on) {
    const baseSnap = ARR.baseSnap || (ARR.batches[0] && ARR.batches[0].snap);
    if (baseSnap) restoreUserState(baseSnap, true);
  } else if (ARR.liveView) {
    restoreUserState(ARR.liveView, true);
    ARR.liveView = null;
  }
  for (const c of CL) c.lastPlace = null;
  applyPalette(null); labelPlan = []; lastDeclutter = 0;
  $('#stamp').classList.toggle('orig', on); renderStamp();
}
function worldDisc(spec, scale) {   // a develop or mask region in world units: a motif's core times r, or a record with radius r·40
  const tg = resolveTarget(spec.t);
  if (tg.i >= 0) return [X[tg.i], Y[tg.i], 40 * spec.r];
  if (tg.c < 0) return null; const cl = CL[tg.c]; return [cl.x, cl.y, Math.max(cl.core * 1.35, cl.r * 0.7, 20) * spec.r];
}
function discToScreen(v, d) { if (!d) return null; const [bx, by] = toBuf(v, d[0], d[1]); return [bufToCss(v, bx) * dpr, bufToCss(v, by) * dpr, d[2] * zoom() * dpr]; }
function arrDevelopScreen(v) {
  const dv = ARR.st.develop; if (!dv || state.original || !state.loaded) return null;
  const s = discToScreen(v, worldDisc(dv)); if (!s) return null;
  const t0 = ARR.devT0.get(dv.id) || 0, f = REDUCED ? 1 : clamp((performance.now() - t0) / (dv.over * 1000), 0, 1);
  return [s[0], s[1], s[2], Math.ceil(f * 12) / 12];   // comes up in twelve Bayer steps, like a print in the tray
}
function arrMaskScreen(v) { const mk = ARR.st.mask; if (!mk || state.original) return null; const s = discToScreen(v, worldDisc(mk)); return s ? [s[0], s[1], s[2], mk.keep] : null; }

// --- drawing the agent's marks on the overlay (agent colours only: never the inks of real relations)
// Quiet corner brackets rather than heavy full boxes, and never drawing a pixel over placed lettering.
function ptInRects(x, y, rects) {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1) return true;
  }
  return false;
}
function agentStroke(ctx, a, x0, y0, x1, y1, avoid = []) {
  ctx.fillStyle = agentCol(a);
  const w = Math.max(4, x1 - x0), h = Math.max(4, y1 - y0);
  const arm = clamp(Math.round(Math.min(w, h) * 0.24), 4, 13);
  const dot = (px, py) => { if (!ptInRects(px, py, avoid)) ctx.fillRect(px, py, 1, 1); };
  const drawSeg = (sx, sy, dx, dy, len) => {
    for (let k = 0; k <= len; k++) {
      if (a === 'claude' && (k & 1) === 1) continue;
      dot(sx + dx * k, sy + dy * k);
    }
  };
  drawSeg(x0, y0, 1, 0, arm); drawSeg(x0, y0, 0, 1, arm);
  drawSeg(x1, y0, -1, 0, arm); drawSeg(x1, y0, 0, 1, arm);
  drawSeg(x0, y1, 1, 0, arm); drawSeg(x0, y1, 0, -1, arm);
  drawSeg(x1, y1, -1, 0, arm); drawSeg(x1, y1, 0, -1, arm);
  if (a === 'codex') {
    for (const [cx, cy, sx, sy] of [[x0, y0, -1, -1], [x1, y0, 1, -1], [x0, y1, -1, 1], [x1, y1, 1, 1]]) {
      dot(cx + sx * 2, cy); dot(cx, cy + sy * 2);
    }
  } else if (a === 'antigravity') {
    for (const [cx, cy, sx, sy] of [[x0, y0, -2, -2], [x1, y0, 2, -2], [x0, y1, -2, 2], [x1, y1, 2, 2]]) {
      dot(cx + sx, cy + sy);
    }
  }
}
const txt = (v, s, col, mode = 'tab') => {
  const K = v.P <= 8 ? v.P : 4;
  if (v.P >= 4) {
    const b = coarse(s, mode, col);
    return { ...b, k: K, w: Math.ceil((b.w * b.sc) / K), h: Math.ceil((b.h * b.sc) / K) };
  }
  const px = Wc >= 2200 ? 15 : (Wc >= 1850 ? 13 : 11);
  const b = makeBitmap(s, LABEL_FONT, px, mode, col);
  return { ...b, k: K, sc: 1, w: Math.ceil(b.w / K), h: Math.ceil(b.h / K) };
};
function drawTxt(b, x, y, K) {
  if (b.k > 1) {
    const sc = b.sc || 1;
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.drawImage(b.c, 0, 0, b.c.width, b.c.height, Math.round(x * K), Math.round(y * K), b.c.width * sc, b.c.height * sc);
    octx.setTransform(K, 0, 0, K, 0, 0);
  } else octx.drawImage(b.c, Math.round(x), Math.round(y));
}
function drawArrangement(v, K, letterOcc = []) {
  if (state.original || !state.loaded) return;
  const st = ARR.st; octx.setTransform(K, 0, 0, K, 0, 0);
  // the sorted field's axis: one label per column, in the sorting agent's colour
  if (st.sort && !ARR.anim) {
    const sc = agentCol(st.sort.by);
    const rows = [-1e9, -1e9, -1e9];
    let maxLabelY = 0;
    for (const col of st.sort.cols) {
      const [bx, by] = toBuf(v, col.x, col.y); const b = txt(v, col.label, sc);
      if (bx < -40 || bx > v.w + 40) continue;
      const ri = rows.findIndex((r) => bx - b.w / 2 >= r + 3);
      if (ri >= 0) {
        const ly = Math.round(by + ri * (b.h + 2));
        drawTxt(b, bx - b.w / 2, ly, K);
        rows[ri] = bx + b.w / 2;
        maxLabelY = Math.max(maxLabelY, ly + b.h);
      }
      const [tx, ty] = toBuf(v, col.x, col.top); const nb = txt(v, fmt(col.n), sc);
      if (v.P <= 4) drawTxt(nb, tx - nb.w / 2, ty - nb.h - 2, K);
    }
    if (st.sort.scaled && maxLabelY > 0) {
      const [sx] = toBuf(v, st.sort.cx, st.sort.yb);
      const note = txt(v, 'COLUMN WIDTHS SCALED TO FIT · AREA = COUNT', sc);
      const ny = Math.min(v.h - note.h - 4, maxLabelY + 4);
      const nx = Math.round(clamp(sx - note.w / 2, 4, v.w - note.w - 4));
      drawTxt(note, nx, ny, K);
    }
  }
  // the develop's rim, chequered in the agent's colour (skipping any pixel over placed lettering)
  const dv = st.develop; if (dv) { const d = worldDisc(dv); if (d) { const [bx, by] = toBuf(v, d[0], d[1]), r = d[2] * v.scale; octx.fillStyle = agentCol(dv.by);
    const n = Math.max(24, Math.round(r * 1.2)); for (let k = 0; k < n; k += 2) { const a = k / n * Math.PI * 2; const px = Math.round(bx + Math.cos(a) * r), py = Math.round(by + Math.sin(a) * r); if (!ptInRects(px, py, letterOcc)) octx.fillRect(px, py, 1, 1); } } }
  // figures: corner brackets avoid lettering; captions sit on solid paper slips clear of titles and red traces
  for (const g2 of ARR.figs || []) {
    const { f, x0, y0, x1, y1, b, tx, ty } = g2;
    if (f.kind === 'frame') agentStroke(octx, f.by, x0, y0, x1, y1, letterOcc);
    if (b) drawTxt(b, tx, ty, K);
  }
}
// the agent's figures in buffer pixels; laid out after motif titles so subject titles are never evicted,
// deduplicated, and placed clear of chrome, titles, sibling captions, and red bridge traces.
function layoutFigures(v, existingOcc = [], sem = null) {
  ARR.figs = []; if (state.original || !state.loaded) return [];
  const rects = [];
  const busy = existingOcc.slice();
  const usedTexts = new Set();
  const hitsBusy = (q) => busy.some((o) => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]);
  for (const f of ARR.st.figures) {
    const tg = resolveTarget(f.t); let x0, y0, x1, y1;
    if (tg.i >= 0) { const [bx, by] = seenAt(v, tg.i); x0 = bx - 8; x1 = bx + 8; y0 = by - 8; y1 = by + 8; }
    else if (tg.c >= 0) { const xs = [], ys = [];
      for (let i = 0; i < N; i++) if (comm[i] === tg.c) { xs.push(X[i]); ys.push(Y[i]); }
      xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); const q = (a, p) => a[Math.floor((a.length - 1) * p)];
      const p0 = toBuf(v, q(xs, 0.05), q(ys, 0.05)), p1 = toBuf(v, q(xs, 0.95), q(ys, 0.95)); x0 = p0[0] - 4; y0 = p0[1] - 4; x1 = p1[0] + 4; y1 = p1[1] + 4; }
    else continue;
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    if (x1 < 0 || y1 < 0 || x0 > v.w || y0 > v.h) continue;
    const prefix = AGENTS[f.by].glyph + ' · ';
    const raw = (f.text || '').trim();
    const text = raw ? (raw.toUpperCase().startsWith(AGENTS[f.by].name) ? raw : prefix + raw) : '';
    const tk = text.trim().toLowerCase();
    let b = null, tx = 0, ty = 0;
    if (text && !usedTexts.has(tk)) {
      b = txt(v, text, agentCol(f.by), 'plate');
      const cxm = Math.round((x0 + x1 - b.w) / 2), cym = Math.round((y0 + y1 - b.h) / 2);
      const cands = f.kind === 'frame'
        ? [[cxm, y1 + 5], [x0, y1 + 5], [x1 - b.w, y1 + 5], [cxm, y0 - b.h - 5], [x0, y0 - b.h - 5], [x1 - b.w, y0 - b.h - 5],
           [x1 + 6, cym], [x0 - b.w - 6, cym], [x1 + 6, y0], [x0 - b.w - 6, y0], [x1 + 6, y1 - b.h], [x0 - b.w - 6, y1 - b.h],
           [x0 - b.w - 6, y1 + 4], [x1 + 6, y1 + 4], [x0 - b.w - 6, y0 - b.h - 4], [x1 + 6, y0 - b.h - 4],
           [cxm, y1 + 14], [cxm, y0 - b.h - 14], [x0, y0 - b.h - 14], [x1 - b.w, y0 - b.h - 14], [x0, y1 + 14], [x1 - b.w, y1 + 14],
           [x0 - b.w - 14, y0 - b.h - 6], [x1 + 14, y0 - b.h - 6], [x0 - b.w - 14, y1 + 6], [x1 + 14, y1 + 6]]
        : [[x1 + 6, y0], [x0 - b.w - 6, y0], [cxm, y1 + 5], [cxm, y0 - b.h - 5], [x1 + 6, y1 - b.h], [x0 - b.w - 6, y1 - b.h], [cxm, y0 - b.h - 14], [cxm, y1 + 14]];
      let bestClean = null, bestAny = null;
      for (let ci = 0; ci < cands.length; ci++) {
        const [cx2, cy2] = cands[ci];
        const px = Math.round(clamp(cx2, 4, v.w - b.w - 4)), py = Math.round(clamp(cy2, 4, v.h - b.h - 4));
        const r = [px - 2, py - 2, px + b.w + 2, py + b.h + 2];
        if (hitsBusy(r)) continue;
        const tr = traceOverlap(r, v, sem);
        const score = tr * 25 + ci * 0.15;
        if (tr === 0) { if (!bestClean || score < bestClean.score) bestClean = { px, py, r, score }; }
        else { if (!bestAny || score < bestAny.score) bestAny = { px, py, r, score }; }
      }
      const best = bestClean || bestAny;
      if (best) {
        tx = best.px; ty = best.py;
        rects.push(best.r); busy.push(best.r); usedTexts.add(tk);
      } else {
        b = null;
      }
    }
    ARR.figs.push({ f, x0, y0, x1, y1, b, tx, ty });
  }
  return rects;
}

// --- the executor: the one door through which every agent arrangement passes
const DEFAULT_OVER = { gather: 1.3, part: 1.3, promote: 1.5, fold: 1.2, sort: 2.0, develop: 2.0, look: 1.2 };
function normalise(d) {
  if (!d || typeof d !== 'object') throw new Error('Each directive must be an object.');
  const verb = String(d.verb || '');
  if (!VERBS[verb] && verb !== 'clear') {
    if (/^(delete|remove|drop|erase|hide)$/i.test(verb)) throw new Error('Records cannot be removed from the plate; use fold or mask instead.');
    throw new Error(`Unknown verb "${verb}"; allowed verbs are ${Object.keys(VERBS).join(', ')}.`);
  }
  const rawAg = d.agent === 'claude-code' ? 'claude' : d.agent;
  const agent = AGENTS[rawAg] ? rawAg : 'claude';
  if (verb === 'ink' && d.params && d.params.ink && !INKS[d.params.ink] && d.params.ink !== 'proof') {
    throw new Error(`Ink "${d.params.ink}" is not available; choose ${Object.keys(INKS).join(', ')}, or proof.`);
  }
  if (verb === 'screen' && d.params && d.params.screen && SCREENS[d.params.screen] == null) {
    throw new Error(`Screen "${d.params.screen}" is not available; choose ${Object.keys(SCREENS).join(', ')}.`);
  }
  if (verb === 'plate' && d.params && d.params.plate && PLATES[d.params.plate] == null) {
    throw new Error(`Plate "${d.params.plate}" is not available; choose ${Object.keys(PLATES).join(', ')}.`);
  }
  return { id: ++ARR.seq, agent, verb, target: d.target || null, params: { ...(d.params || {}) }, reason: String(d.reason || '').slice(0, 240) };
}
function captureUserState() {
  const logZ = Number.isFinite(cam.tLogZ) ? cam.tLogZ : cam.logZ;
  const relZ = Math.exp(logZ) / z0;
  const atHome = Math.abs(relZ - 1) < 0.03 && Math.hypot(cam.x - home.x, cam.y - home.y) < 30;
  return { camX: cam.x, camY: cam.y, logZ, relZ, atHome, selected };
}
function restoreUserState(snap, instant = false) {
  if (!snap) return;
  if (snap.selected != null && snap.selected >= 0 && snap.selected < N) {
    if (selected !== snap.selected) { selected = snap.selected; setFocusNode(snap.selected); openPanel(snap.selected); }
  } else if (selected >= 0) {
    deselect();
  }
  const tx = snap.atHome ? home.x : snap.camX;
  const ty = snap.atHome ? home.y : snap.camY;
  const tz = snap.atHome ? home.z : clamp(snap.relZ != null ? z0 * snap.relZ : Math.exp(snap.logZ), Math.exp(ZMIN()), Math.exp(ZMAX()));
  const tLogZ = Math.log(tz);
  const dist = Math.hypot(cam.x - tx, cam.y - ty);
  const dz = Math.abs(cam.logZ - tLogZ);
  const snapExact = () => {
    cam.fly = null; cam.x = tx; cam.y = ty;
    cam.logZ = cam.tLogZ = tLogZ; cam.vx = cam.vy = 0; cam.anchor = null;
    lvl = levelFor(ratio()); lvl = levelFor(ratio());
  };
  if (instant || REDUCED || (dist < 1 && dz < 0.004)) {
    snapExact();
  } else {
    flyTo(tx, ty, tz, { ms: 650, rho: 1.15, done: snapExact });
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function direct(list, opts = {}) {
  if (!state.loaded) throw new Error('the plate is still developing');
  const token = ++ARR.token;
  const instant = !!opts.instant || REDUCED || (performance.now() - ARR.lastRevertAt < 1000);
  const out = [];
  const refused = [];
  let applied = 0;
  // Validate top-level items against their original list index so refusals report exact indices
  const validItems = [];
  for (let idx = 0; idx < list.length; idx++) {
    const raw = list[idx];
    let d;
    try { d = normalise(raw); } catch (err) {
      const ag = raw && AGENTS[raw.agent] ? raw.agent : 'claude';
      const verb = raw && raw.verb ? String(raw.verb) : '?';
      ARR.refusals.push({ agent: ag, verb, reason: err.message });
      renderPress();
      if (!HOSTED) flash(err.message.toUpperCase());
      refused.push({ index: idx, verb, reason: err.message });
      out.push({ error: err.message, index: idx, verb });
      continue;
    }
    validItems.push(d);
    applied++;
  }
  if (validItems.length > 0) {
    const preSnap = opts.preSnap
      ? { ...opts.preSnap }
      : (instant && ARR.lastRevertSnap && ARR.batches.length === 0 ? { ...ARR.lastRevertSnap } : captureUserState());
    if (ARR.batches.length === 0 && ARR.list.length === 0) ARR.baseSnap = { ...preSnap };
    ARR.batches.push({ startLen: ARR.list.length, snap: preSnap, agent: validItems[0].agent, count: validItems.length, isProposal: !!opts.isProposal });
  }
  if (instant) {
    let nextList = ARR.list.slice(), lastLook = null, lastKeep = null;
    for (const d of validItems) {
      if (d.verb === 'hold') continue;
      if (d.verb === 'tour') {
        const stops = (d.params && d.params.stops) || [];
        if (stops.length) {
          const s = stops[stops.length - 1];
          const lk = { ...d, id: ++ARR.seq, verb: 'look', target: s.target, params: { zoom: s.zoom, over: 0 } };
          nextList.push(lk); lastLook = lk;
        }
        continue;
      }
      if (d.verb === 'look') { nextList.push(d); lastLook = d; continue; }
      if (d.verb === 'keep') { nextList.push(d); lastKeep = d; continue; }
      nextList.push(d); out.push(d);
    }
    setList(nextList, 0, { instant: true });
    if (applied > 0) { clearTimeout(flashT); $('#flash').hidden = true; }
    if (lastLook) lookAt(lastLook, 0, { instant: true });
    if (lastKeep) keepView(lastKeep.params.name || `${AGENTS[lastKeep.agent].name} · ${new Date().toLocaleTimeString('en-GB').slice(0, 5)}`, true);
    out.applied = applied; out.refused = refused;
    return out;
  }
  const flat = [];
  for (const d of validItems) {
    if (d.verb === 'tour') {
      for (const s of (d.params && d.params.stops) || []) {
        flat.push({ ...d, id: ++ARR.seq, verb: 'look', target: s.target, params: { zoom: s.zoom, over: s.over } });
        flat.push({ ...d, id: ++ARR.seq, verb: 'hold', params: { ms: s.hold || 1800 } });
      }
    } else flat.push(d);
  }
  for (const d of flat) {
    if (token !== ARR.token) break;
    const over = (d.params.over ?? DEFAULT_OVER[d.verb] ?? 0.35) * 1000;
    if (d.verb === 'hold') { await sleep(Math.min(8000, +d.params.ms || 1200)); continue; }
    if (d.verb === 'look') { ARR.list = ARR.list.concat([d]); renderPress(); lookAt(d, over); await sleep(REDUCED ? 200 : over + 80); continue; }
    if (d.verb === 'keep') { ARR.list = ARR.list.concat([d]); keepView(d.params.name || `${AGENTS[d.agent].name} · ${new Date().toLocaleTimeString('en-GB').slice(0, 5)}`); continue; }
    setList(ARR.list.concat([d]), over);
    out.push(d);
    await sleep(REDUCED ? 180 : Math.max(320, d.verb === 'develop' ? 750 : over + 100));
  }
  schedulePressCollapse();
  out.applied = applied; out.refused = refused;
  return out;
}
function lookAt(d, ms, opts = {}) {
  const tg = resolveTarget(d.target); const z = d.params.zoom;
  const f0 = pressInset() > 0 ? plateFit(pressInset()) : home;
  let x = f0.x, y = f0.y, zz = f0.z;
  const stp = ARR.st.pos, ax = stp ? stp[0] : X, ay = stp ? stp[1] : Y;
  if (tg.i >= 0) { x = ax[tg.i]; y = ay[tg.i]; zz = z0 * (z === 'mid' ? 3 : z === 'far' ? 1 : 8); }
  else if (tg.c >= 0) {
    [x, y] = centroid(tg.c, ax, ay);
    const sp = spreadOf(tg.c, ax, ay);
    zz = z === 'far' ? f0.z : z === 'near' ? z0 * 6 : clamp(Math.min(Wc, Hc) / (sp * 7.2), z0 * 1.12, z0 * 1.38);
  }
  if (typeof z === 'number') zz = z0 * z;
  if (opts.instant || REDUCED) { cam.fly = null; cam.x = x; cam.y = y; cam.logZ = cam.tLogZ = Math.log(zz); cam.vx = cam.vy = 0; cam.anchor = null; return; }
  flyTo(x, y, zz, { ms: Math.max(650, ms), rho: 1.2 });
}

// --- requests: an agent computes a directive list from the corpus for whatever is held
function motifStats(c) {
  let n = 0, real = 0, y0 = 9999, y1 = -9999; for (let i = 0; i < N; i++) if (comm[i] === c) { const yr = g.nodes[i].year; n++; if (g.nodes[i].ref) real++; y0 = Math.min(y0, yr); y1 = Math.max(y1, yr); }
  if (n === 0) { y0 = 0; y1 = 0; }
  const own = AGG.ties.filter((o) => o.a === c || o.b === c), many = (red) => (o) => o.strands.find((p) => p.red === red)?.n || 0;
  const nb = own.filter(many(true)).map((o) => ({ c: o.a === c ? o.b : o.a, n: many(true)(o) })).sort((a, b) => b.n - a.n);
  const rel = own.reduce((s, o) => s + many(false)(o), 0);
  return { n, real, y0, y1, bridges: nb.reduce((s, o) => s + o.n, 0), nb, rel };
}
function quoteIn(c) { for (const i of (realByCluster[c] || [])) { const q = quoteFrom(i); if (q && q.text.length < 120) return { i, q }; } return null; }
const REQUESTS = [
  { id: 'compose', label: 'Full re-print', any: true },
  { id: 'gather', label: 'Gather into one figure', any: true },
  { id: 'develop', label: 'Develop one grain finer', any: true },
  { id: 'isolate', label: 'Mask the rest', any: true },
  { id: 'sort', label: 'Sort the whole field', any: false },
];
const plural = (n, w) => `${fmt(n)} ${w}${n === 1 ? '' : 's'}`;
function plan(agent, req, tgt) {
  const c = tgt.c, i = tgt.i, M = c >= 0 ? { motif: CL[c].motif || c } : null, T0 = i >= 0 ? { record: g.nodes[i].id } : M;
  const nm = i >= 0 ? shortLabel(i) : CL[c].name, s = motifStats(c), A = (verb, target, params, reason) => ({ agent, verb, target, params, reason });
  const top = CL.slice().sort((a, b) => b.size - a.size).slice(0, 6).map((o) => o.k), nb = s.nb.slice(0, 2);
  if (req === 'intaglio') {
    return [
      A('ink', null, { ink: 'verdigris' }, 'Oxidized pine-verdigris continents and madder-crimson bridges on laid linen.'),
      A('screen', null, { screen: 'crosshatch' }, 'Engraved 45° and 135° intaglio cross-hatching across density tiers.'),
      A('plate', null, { plate: 'relief' }, 'Raking northwest letterpress impression with laid-paper chain lines.')];
  }
  if (req === 'isobars') {
    return [
      A('ink', null, { ink: 'amber' }, 'Luminous amber-ochre continents and cyan-turquoise bridges on smoked umber.'),
      A('screen', null, { screen: 'contour' }, 'Topographic elevation isobars at every density tier with honest interior tone.'),
      A('plate', null, { plate: 'phosphor' }, 'Nocturnal optical vignette with crisp 1-px phosphor halation on bridges and marks.')];
  }
  if (req === 'gather') {
    if (agent === 'claude') return [
      A('ink', null, { ink: 'vellum' }, 'Warm vellum ink; bridges print cobalt blue.'),
      A('screen', null, { screen: 'dot' }, 'Clustered-dot screen.'),
      A('gather', M, { k: s.n > 600 ? 0.78 : 0.56, over: 1.4 }, `Gathered ${CL[c].name} (${plural(s.n, 'particle')}) into a denser continent.`),
      A('develop', T0, { r: 1.15, over: 2.0 }, 'Developed its core one grain finer.'),
      A('frame', M, { name: `GATHERED · ${fmt(s.n)} RECORDS` }, 'Marked the motif with corner brackets.'),
      A('look', M, { zoom: 1.18 }, '')];
    if (agent === 'codex') return [
      A('ink', null, { ink: 'blueprint' }, 'Drafting blueprint ink on deep navy.'),
      A('screen', null, { screen: 'line' }, 'Line screen across the continents.'),
      A('gather', M, { k: 0.52, over: 1.3 }, `Gathered ${CL[c].name}: ${plural(s.n, 'particle')}, ${fmt(s.real)} real (${s.y0}–${s.y1}).`),
      A('part', M, { d: 0.10, over: 1.1 }, `Parted neighbours to clear its ${plural(s.bridges, 'bridge')}.`),
      A('frame', M, { name: `${fmt(s.n)} PARTICLES · ${plural(s.bridges, 'BRIDGE').toUpperCase()}` }, 'Measured and bracketed.'),
      A('look', M, { zoom: 1.18 }, '')];
    return [
      A('ink', null, { ink: 'flare' }, 'Flare ink: magenta continents, sodium-yellow bridges.'),
      A('screen', null, { screen: 'diagonal' }, 'Diagonal screen.'),
      A('promote', M, { d: 0.14, over: 1.4 }, `Promoted ${CL[c].name} to the centre of the plate.`),
      A('gather', M, { k: 0.52, over: 1.1 }, `Pulled ${CL[c].name} tighter while keeping its shelf legible.`),
      A('develop', M, { r: 1.65, over: 1.4 }, 'Developed the promoted disc one grain finer.'),
      A('look', null, { zoom: 'far' }, '')];
  }
  if (req === 'develop') {
    const qu = quoteIn(c);
    if (agent === 'claude') return [
      A('ink', null, { ink: 'vellum' }, 'Vellum ink for finer detail.'),
      A('develop', T0, { r: 1.25, over: 2.2 }, `Developed ${nm} one grain finer.`),
      ...(qu ? [A('note', { record: g.nodes[qu.i].id }, { text: '“' + qu.q.text.slice(0, 60) + (qu.q.text.length > 60 ? '…”' : '”') }, 'Quoted a real record beside it.')] : []),
      A('look', T0, { zoom: 1.32 }, '')];
    if (agent === 'codex') return [
      A('ink', null, { ink: 'blueprint' }, 'Blueprint ink.'),
      A('screen', null, { screen: 'dot' }, 'Clustered-dot screen.'),
      A('develop', T0, { r: 1.5, over: 1.3 }, `Developed ${nm} at 1.5× core.`),
      A('frame', T0, { name: `${fmt(s.n)} PARTICLES · ${s.y0}–${s.y1}` }, 'Counted and dated.'),
      A('look', T0, { zoom: 1.32 }, '')];
    return [
      A('ink', null, { ink: 'flare' }, 'Flare ink.'),
      A('develop', T0, { r: 2.1, over: 1.4 }, `Developed ${nm} wide.`),
      A('mask', T0, { r: 2.1, keep: 0.35 }, 'Thinned the surrounding plate to 35%.'),
      A('look', T0, { zoom: 1.22 }, '')];
  }
  if (req === 'isolate') {
    if (agent === 'claude') return [
      A('ink', null, { ink: 'vellum' }, `Vellum ink, thinning everything outside ${nm} to 35%.`),
      A('mask', T0, { r: 1.6, keep: 0.35 }, `Thinned the rest to 35%; no records removed.`),
      A('develop', T0, { r: 1.25, over: 1.6 }, `Developed ${nm} one grain finer.`),
      A('frame', T0, { name: nm }, 'Marked the subject.'),
      A('look', null, { zoom: 'far' }, '')];
    if (agent === 'codex') return [
      A('ink', null, { ink: 'blueprint' }, `Blueprint ink, isolating ${nm} and bracketing its top bridged neighbours.`),
      A('mask', T0, { r: 1.5, keep: 0.34 }, `Masked outside ${nm} to 34% ink.`),
      ...nb.map((o) => A('frame', { motif: CL[o.c].motif || o.c }, { name: `${CL[o.c].name.toUpperCase()} · ${o.n} ${o.n === 1 ? 'BRIDGE' : 'BRIDGES'}` }, `Bracketed ${CL[o.c].name} (${plural(o.n, 'bridge')}).`)),
      A('look', null, { zoom: 'far' }, '')];
    return [
      A('ink', null, { ink: 'flare' }, `Flare ink, gathering ${nm} and thinning the rest to 22%.`),
      A('gather', M, { k: 0.58, over: 1.1 }, `Gathered ${nm}.`),
      A('mask', T0, { r: 1.6, keep: 0.22 }, 'Thinned the rest to 22%.'),
      A('frame', T0, { name: nm }, 'Marked the subject.'),
      A('look', null, { zoom: 'far' }, '')];
  }
  if (req === 'sort') {
    const far = A('look', null, { zoom: 'far', over: 0.8 }, '');
    if (agent === 'claude') return [far, A('ink', null, { ink: 'vellum' }, 'Vellum ink.'), A('sort', null, { key: 'year', over: 2.0 }, `Sorted ${fmt(N)} particles by year.`)];
    if (agent === 'codex') return [far, A('ink', null, { ink: 'blueprint' }, 'Blueprint ink.'), A('sort', null, { key: 'hand', over: 1.8 }, 'Sorted by hand; column widths scaled to fit.'), A('screen', null, { screen: 'line' }, 'Line screen.')];
    return [far, A('ink', null, { ink: 'flare' }, 'Flare ink.'), A('sort', null, { key: 'kind', over: 1.6 }, 'Sorted by record kind.'), A('screen', null, { screen: 'diagonal' }, 'Diagonal screen.')];
  }
  // compose (full re-print — the signature whole-plate moves)
  if (agent === 'claude') return [
    A('ink', null, { ink: 'vellum' }, 'Vellum ink: burnt sienna continents, cobalt bridges on warm paper.'),
    A('screen', null, { screen: 'dot' }, 'Clustered-dot screen.'),
    A('develop', M, { r: 1.3, over: 2.0 }, `Developed ${CL[c].name} one grain finer.`),
    A('frame', M, { name: `DEVELOPED · ${fmt(s.n)} RECORDS` }, 'Bracketed the subject motif.'),
    A('look', null, { zoom: 'far' }, 'Full plate at 1:4.'),
    A('keep', null, { name: 'Claude · vellum' }, '')];
  if (agent === 'codex') return [
    A('ink', null, { ink: 'blueprint' }, 'Blueprint ink: pale cyan tone and orange bridges on drafting navy.'),
    A('screen', null, { screen: 'line' }, 'Line screen.'),
    ...top.slice(0, 3).map((k) => A('gather', { motif: CL[k].motif || k }, { k: 0.78, over: 0.8 }, `Tightened ${CL[k].name} (${fmt(CL[k].size)}).`)),
    ...top.slice(0, 2).map((k) => A('frame', { motif: CL[k].motif || k }, { name: `${CL[k].name.toUpperCase()} · ${fmt(CL[k].size)}` }, '')),
    A('look', null, { zoom: 'far' }, 'Full plate at 1:4.'),
    A('keep', null, { name: 'Codex · blueprint' }, '')];
  return [
    A('ink', null, { ink: 'flare' }, 'Flare ink: magenta continents and sodium-yellow bridges on obsidian.'),
    A('screen', null, { screen: 'diagonal' }, 'Diagonal screen.'),
    A('promote', M, { d: 0.14, over: 1.5 }, `Promoted ${CL[c].name} to the centre.`),
    ...top.filter((k) => k !== c).slice(0, 3).map((k) => A('gather', { motif: CL[k].motif || k }, { k: 0.65, over: 0.7 }, '')),
    A('develop', M, { r: 1.85, over: 1.4 }, `Developed ${CL[c].name} wide.`),
    A('look', null, { zoom: 'far' }, 'Full plate at 1:4.'),
    A('keep', null, { name: 'Antigravity · flare' }, '')];
}
function nearestCluster(wx, wy) {
  if (!CL.length) return -1;
  let b = -1, bd = Infinity;
  for (const c of CL) { const d = (c.x - wx) ** 2 + (c.y - wy) ** 2; if (d < bd) { bd = d; b = c.k; } }
  return b;
}
function currentTarget() {
  if (selected >= 0) return { c: comm[selected], i: selected };
  if (state.initialFocus != null && ratio() <= 1.25 && Math.hypot(cam.x - home.x, cam.y - home.y) < 160) return state.initialFocus;
  const cx = cam.x + (pressInset() / 2) / zoom();
  return { c: nearestCluster(cx, cam.y), i: -1 };
}
function request(reqId, agent = ARR.agent) {
  const tgt = ARR.lockedTarget || currentTarget(); if (tgt.c < 0) return;
  const preSnap = ARR.prePressSnap ? { ...ARR.prePressSnap } : captureUserState();
  ARR.pressShifted = false; ARR.prePressSnap = null;
  closePanel(); selected = -1; setFocusNode(-1); togglePress(false);
  const list = plan(agent, reqId, tgt);
  const rq = REQUESTS.find((r) => r.id === reqId);
  if (!HOSTED) flash(`${AGENTS[agent].name} — ${rq.label.toUpperCase()}${rq.any ? ': ' + (tgt.i >= 0 ? shortLabel(tgt.i) : CL[tgt.c].name).toUpperCase() : ''}`);
  return direct(list, { preSnap });
}

// --- keeping
function keepView(name, quiet = false) { ARR.views = ARR.views.filter((v) => v.name !== name).concat([{ name, list: ARR.list.filter((d) => d.verb !== 'keep'), cam: { x: cam.x, y: cam.y, z: zoom() / z0 } }]).slice(-8);
  try { localStorage.setItem('pixelfield.views', JSON.stringify(ARR.views)); } catch {} renderPress(); if (!quiet && !HOSTED) flash(`KEPT AS A VIEW — ${name.toUpperCase()}`); }
function restoreView(k) {
  const v = ARR.views[k]; if (!v) return;
  const snap = captureUserState();
  ARR.token++;
  if (!ARR.baseSnap) ARR.baseSnap = { ...snap };
  ARR.batches = [{ startLen: 0, snap, agent: (v.list[0] && v.list[0].agent) || 'claude', count: v.list.length }];
  setList(v.list.map((d) => ({ ...d, id: ++ARR.seq })), 900);
  flyTo(v.cam.x, v.cam.y, z0 * v.cam.z, { ms: 900 });
}
function stepBack(opts = {}) {
  if (!state.loaded) return false;
  ARR.token++;
  if (!ARR.batches.length && !ARR.list.length) {
    if (!HOSTED) flash('NOTHING TO STEP BACK — PLATE IS AS PRINTED');
    return false;
  }
  const batch = ARR.batches.pop();
  const targetLen = batch ? Math.min(batch.startLen, ARR.list.length) : 0;
  const nextList = ARR.list.slice(0, targetLen);
  const nowEmpty = nextList.length === 0;
  const snap = nowEmpty ? (ARR.baseSnap || (batch && batch.snap)) : (batch && batch.snap);
  if (nowEmpty) {
    ARR.batches = []; ARR.baseSnap = null; ARR.pendingFrom = null; ARR.pendingBatchLen = null; ARR.proposal = null; ARR.refusals = []; ARR.devT0.clear(); hideProposal();
  }
  setList(nextList, opts.instant ? 0 : 700, { instant: !!opts.instant });
  if (snap) restoreUserState(snap, !!opts.instant);
  if (!HOSTED) flash(nowEmpty ? 'STEPPED BACK — PLATE AS PRINTED' : `STEPPED BACK (${ARR.batches.length} REQUEST${ARR.batches.length === 1 ? '' : 'S'} REMAINING)`);
  return true;
}
function revertAll(opts = {}) {
  if (!state.loaded) return;
  ARR.token++; ARR.lastRevertAt = performance.now();
  const snap = ARR.baseSnap || (ARR.batches[0] && ARR.batches[0].snap) || null;
  ARR.lastRevertSnap = snap ? { ...snap } : null;
  ARR.batches = []; ARR.baseSnap = null; ARR.pendingFrom = null; ARR.pendingBatchLen = null; ARR.proposal = null; ARR.refusals = []; ARR.devT0.clear(); hideProposal();
  setList([], opts.instant ? 0 : 750, { instant: !!opts.instant });
  if (snap) restoreUserState(snap, !!opts.instant);
  if (!HOSTED) flash('REVERTED TO ORIGINAL');
}

// --- the stamp: the arrangement's sign, one compact line at rest, expanding on hover or click
function encNotes(st) {
  const out = [], nm = (a) => AGENTS[a].name;
  if (st.sort) out.push(`Position: sorted by ${st.sort.key} (${nm(st.sort.by)})${st.sort.scaled ? ' — widths scaled to fit, area = count' : ''}; currents & traces hidden.`);
  else if (st.moved.length) out.push(`Position: ${[...new Set(st.moved.filter((m) => m.c >= 0).map((m) => CL[m.c].name))].slice(0, 4).join(', ')} moved by ${[...new Set(st.moved.map((m) => nm(m.by)))].join(', ')}.`);
  if (st.ink) out.push(`Ink: ${st.ink.name} — tone ${st.ink.fieldName}, bridges ${st.ink.redName}, records ${st.ink.inkName}.`);
  if (st.screen) out.push(`Screen: ${SCREEN_NAMES[st.screen]} (same counts, new grain).`);
  if (st.plate) out.push(`Plate: ${PLATE_NAMES[st.plate]}.`);
  if (st.develop) out.push(`Developed: ${targetName(st.develop.t)}, one grain finer.`);
  if (st.mask) out.push(`Mask: outside ${targetName(st.mask.t)} thinned to ${Math.round(st.mask.keep * 100)}%; nothing removed.`);
  if (st.figures.length) out.push(`Figures: ${st.figures.length} agent ${st.figures.length > 1 ? 'marks' : 'mark'} (not records).`);
  return out;
}
function renderStamp() {
  const el = $('#stamp'); const st = ARR.st;
  if (HOSTED || !ARR.list.some((d) => d.verb !== 'look' && d.verb !== 'keep')) { el.hidden = true; el.classList.remove('open'); return; }
  el.hidden = false;
  if (state.original) {
    el.innerHTML = `<div class="summary"><span class="who">ORIGINAL PLATE</span><span class="cnt">RELEASE <kbd>O</kbd></span></div>`;
    el.style.setProperty('--ac', 'var(--ink)');
    return;
  }
  const notes = encNotes(st);
  const by = st.by.filter((a) => AGENTS[a]);
  const prop = ARR.pendingFrom != null && ARR.proposal;
  const lead = prop ? AGENTS[ARR.proposal.agent] : (AGENTS[by[by.length - 1]] || AGENTS.claude);
  const lc = agentCol(lead.id);
  el.style.setProperty('--ac', lc); el.dataset.agent = lead.id;
  const who = prop
    ? `PROPOSED BY <b style="color:${lc}">${lead.name}</b>`
    : `ARRANGED BY ${by.map((a) => `<b style="color:${agentCol(a)}">${AGENTS[a].name}</b>`).join(' + ')}`;
  const n = notes.length || 1;
  el.innerHTML = `<div class="summary"><span class="who">${who}</span><span class="cnt">· ${n} CHANGE${n === 1 ? '' : 'S'}</span><span class="chev">▾</span></div>`
    + `<div class="details">${notes.map((t) => `<div class="ln">${esc(t)}</div>`).join('')}<div class="k"><span data-act="orig">HOLD <kbd>O</kbd> ORIGINAL</span><span data-act="back"><kbd>⌫</kbd> BACK</span><span data-act="revert">REVERT</span><span data-act="press"><kbd>J</kbd> PRESS LOG</span></div></div>`;
}
$('#stamp').addEventListener('pointerdown', (e) => {
  if (e.target.closest('[data-act="orig"]')) { e.preventDefault(); state.origHoldPointer = true; showOriginal(true); }
});
addEventListener('pointerup', () => { if (state.origHoldPointer) { state.origHoldPointer = false; showOriginal(false); } });
addEventListener('pointercancel', () => { if (state.origHoldPointer) { state.origHoldPointer = false; showOriginal(false); } });
$('#stamp').addEventListener('click', (e) => {
  if (e.target.closest('[data-act="orig"]')) return;
  if (e.target.closest('[data-act="press"]')) { togglePress(true); return; }
  if (e.target.closest('[data-act="back"]')) { stepBack(); return; }
  if (e.target.closest('[data-act="revert"]')) { revertAll(); return; }
  const open = $('#stamp').classList.toggle('open');
  clearTimeout(ARR.stampIdleT);
  if (open) ARR.stampIdleT = setTimeout(() => { $('#stamp').classList.remove('open'); }, 6000);
});
function schedulePressCollapse() {
  clearTimeout(ARR.pressIdleT);
  const el = $('#press');
  if (!el || el.hidden || ARR.pressCollapsed) return;
  ARR.pressIdleT = setTimeout(() => {
    const p = $('#press');
    if (p && !p.hidden && !ARR.pressCollapsed && !p.matches(':hover')) {
      ARR.pressCollapsed = true;
      p.classList.add('collapsed');
      renderPress();
      adjustForPress(false);
    }
  }, 7000);
}
$('#press').addEventListener('pointermove', () => { if (!$('#press').hidden && !ARR.pressCollapsed) schedulePressCollapse(); });
// --- the press log: narrower, collapsible to a strip, and shifts the plate beside it when open
const VERB_WORDS = { gather: 'gathered', part: 'parted the others from', promote: 'promoted', fold: 'folded away', sort: 're-sorted the field by', ink: 're-inked the plate', screen: 'changed the screen to', plate: 'finished the plate with', develop: 'developed', mask: 'masked all but', frame: 'framed', note: 'annotated', look: 'looked at', keep: 'kept the view', clear: 'cleared' };
function plainWords(d) {
  const t = d.target ? targetName(d.target) : '', p = d.params || {};
  if (d.verb === 'sort') return `${VERB_WORDS.sort} ${p.key}`;
  if (d.verb === 'ink') return `${VERB_WORDS.ink} ${(INKS[p.ink] || { name: 'PROOF' }).name}`;
  if (d.verb === 'screen') return `${VERB_WORDS.screen} ${SCREEN_NAMES[SCREENS[p.screen] || 0]}`;
  if (d.verb === 'plate') return `${VERB_WORDS.plate} ${PLATE_NAMES[PLATES[p.plate] || 0]}`;
  if (d.verb === 'look') return `${VERB_WORDS.look} ${t || 'the whole plate'}${p.zoom ? ' (' + p.zoom + ')' : ''}`;
  if (d.verb === 'keep') return `${VERB_WORDS.keep} “${p.name || ''}”`;
  if (d.verb === 'frame' || d.verb === 'note') return `${VERB_WORDS[d.verb]} ${t}${p.name || p.text ? ' — ' + (p.name || p.text) : ''}`;
  return `${VERB_WORDS[d.verb] || d.verb} ${t}`;
}
function togglePress(on) {
  if (HOSTED) return;
  const el = $('#press'); const show = on == null ? el.hidden : on;
  if (show) {
    // lock target & capture pre-press state BEFORE adjustForPress shifts the camera to make room for the log
    ARR.lockedTarget = state.loaded ? currentTarget() : null;
    ARR.prePressSnap = state.loaded ? captureUserState() : null;
    ARR.pressCollapsed = false; el.classList.remove('collapsed');
    renderPress(); develop(el, true, 260);
    adjustForPress(true);
    schedulePressCollapse();
  } else if (!el.hidden) {
    clearTimeout(ARR.pressIdleT);
    ARR.lockedTarget = null;
    ARR.prePressSnap = null;
    develop(el, false, 200);
    adjustForPress(false);
  }
  const pb = $('#pressBtn'); if (pb) pb.classList.toggle('on', show);
}
function togglePressCollapse() {
  const el = $('#press'); if (!el || el.hidden) return;
  ARR.pressCollapsed = !ARR.pressCollapsed;
  el.classList.toggle('collapsed', ARR.pressCollapsed);
  renderPress();
  adjustForPress(!ARR.pressCollapsed);
  if (!ARR.pressCollapsed) schedulePressCollapse();
}
function renderPress(tab) {
  const el = $('#press'); if (!el) return; if (tab) ARR.tab = ARR.tab === tab ? null : tab;
  const tgt = ARR.lockedTarget || (state.loaded ? currentTarget() : { c: -1, i: -1 });
  const tname = tgt.i >= 0 ? shortLabel(tgt.i) : tgt.c >= 0 ? CL[tgt.c].name : '—';
  const sortHint = ARR.agent === 'claude' ? 'by year' : ARR.agent === 'codex' ? 'by hand' : 'by kind';
  const logItems = ARR.list.map((d, k) => `<li style="--ac:${agentCol(d.agent)}"><span class="n">${String(k + 1).padStart(2, '0')}</span><span class="a">${AGENTS[d.agent].name}</span><span class="w">${esc(plainWords(d))}</span>${d.reason ? `<span class="r">${esc(d.reason)}</span>` : ''}</li>`);
  for (const rf of ARR.refusals) {
    logItems.push(`<li class="refused"><span class="n">!!</span><span class="a">REFUSED</span><span class="w">${esc(rf.verb)}</span><span class="r">${esc(rf.reason)}</span></li>`);
  }
  const log = logItems.join('');
  el.innerHTML = `<div class="h"><span>PRESS LOG <b>${ARR.list.length}</b></span><span class="hctl"><span data-act="collapse" title="${ARR.pressCollapsed ? 'Expand' : 'Collapse to strip'}">${ARR.pressCollapsed ? '+' : '–'}</span><span data-act="closePress" title="Close (J / Esc)">×</span></span></div>
  <div class="order"><div class="t">TARGET <b>${esc(tname)}</b></div>
    <div class="ag">${AGENT_IDS.map((a) => `<span data-agent="${a}" class="${a === ARR.agent ? 'on' : ''}" style="--ac:${agentCol(a)}">${AGENTS[a].name}</span>`).join('')}</div>
    <ol class="rq">${REQUESTS.map((r, k) => `<li data-req="${r.id}"><kbd>${k + 1}</kbd> ${esc(r.label)}${r.id === 'sort' ? ` <i>(${sortHint})</i>` : ''}</li>`).join('')}</ol></div>
  <ol class="log">${log || '<li class="empty">Nothing yet — plate as printed.</li>'}</ol>
  <div class="ctl"><span data-act="back"><kbd>⌫</kbd> BACK</span><span data-act="keep">KEEP</span><span data-act="revert">REVERT</span><span data-act="json" class="${ARR.tab === 'json' ? 'on' : ''}">JSON</span><span data-act="brief" class="${ARR.tab === 'brief' ? 'on' : ''}">BRIEF</span></div>
  ${ARR.views.length ? `<div class="views">VIEWS ${ARR.views.map((v, k) => `<span data-view="${k}">${esc(v.name)}</span>`).join('')}</div>` : ''}
  ${ARR.tab ? `<pre>${esc(ARR.tab === 'json' ? JSON.stringify(ARR.list.map(({ id, ...d }) => d), null, 1) : modelBrief())}</pre>` : ''}`;
  const lg = el.querySelector('.log'); if (lg) lg.scrollTop = lg.scrollHeight;
}
function modelBrief() {
  const v = state.view, r = ratio(); const inView = [];
  if (v) for (const c of CL) { const [bx, by] = toBuf(v, c.x, c.y); if (bx > 0 && by > 0 && bx < v.w && by < v.h) inView.push(c.name); }
  const st = ARR.st, lines = [];
  lines.push('PLATE      pixelfield · Alexandria · a mind printed as a halftone; zoom is resolution');
  lines.push(`COUNTS     ${fmt(N)} particles · ${fmt(E)} relations · ${C} motifs · ${fmt(g.stats ? g.stats.real : N)} real records`);
  lines.push(`VIEW       1:${v ? v.P : 4} · zoom ×${r.toFixed(2)} · ${inView.length} motifs in view: ${inView.slice(0, 8).join(', ')}${inView.length > 8 ? ', …' : ''}`);
  const tgt = ARR.lockedTarget || currentTarget();
  if (selected >= 0) { const RL = relationsOf(selected); lines.push(`SELECTED   ${shortLabel(selected)} · ${g.nodes[selected].type} · ${CL[comm[selected]].name} · ${fmt(RL.all.length)} relations`); }
  else lines.push(`TARGET     ${tgt.c >= 0 ? CL[tgt.c].name : 'the plate'} (locked while press log is open)`);
  lines.push('MOTIFS     name · particles · real · bridges · years');
  for (const c of CL.slice().sort((a, b) => b.size - a.size).slice(0, 12)) { const s = motifStats(c.k); const yrStr = s.y0 === s.y1 ? formatYear(s.y0) : `${formatYear(s.y0)}–${formatYear(s.y1)}`; lines.push(`  ${(c.motif || String(c.k)).padEnd(22)} ${c.name.slice(0, 22).padEnd(22)} ${String(s.n).padStart(5)} ${String(s.real).padStart(4)} ${String(s.bridges).padStart(4)}  ${yrStr}`); }
  lines.push(`ENCODINGS  position = ${st.sort ? 'sorted by ' + st.sort.key : 'motif layout'} · fine dither = particle count · halftone squares = relations between motifs · red = bridges`);
  lines.push(`INK        ${(st.ink || PALETTES[palI]).name} · SCREEN ${SCREEN_NAMES[st.screen]}${st.plate ? ' · PLATE ' + PLATE_NAMES[st.plate] : ''}${st.mask ? ' · MASK on ' + targetName(st.mask.t) : ''}${st.develop ? ' · DEVELOPED ' + targetName(st.develop.t) : ''}`);
  lines.push(`ARRANGED   ${ARR.list.length ? ARR.list.length + ' directives: ' + ARR.list.slice(-6).map((d) => `${d.agent}.${d.verb}`).join(', ') : 'nothing; the plate is as printed'}`);
  lines.push(`VERBS      ${Object.keys(VERBS).join(' ')}`);
  lines.push(`INKS       ${Object.keys(INKS).join(' ')} (proof to restore) · SCREENS ${Object.keys(SCREENS).join(' ')} · PLATES ${Object.keys(PLATES).join(' ')} · SORT KEYS year hand kind`);
  lines.push('RULES      you may move, dim, re-ink and frame; never delete or invent a record; figures in your own colour only');
  return lines.join('\n');
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('#press [data-req], #press [data-agent], #press [data-act], #press [data-view], #proposal [data-act]'); if (!t) return;
  if (t.dataset.agent) { ARR.agent = t.dataset.agent; renderPress(); schedulePressCollapse(); }
  else if (t.dataset.req) request(t.dataset.req);
  else if (t.dataset.view) restoreView(+t.dataset.view);
  else if (t.dataset.act === 'collapse') togglePressCollapse();
  else if (t.dataset.act === 'closePress') togglePress(false);
  else if (t.dataset.act === 'back') stepBack();
  else if (t.dataset.act === 'keep') keepView(`${(AGENTS[ARR.st.by[ARR.st.by.length - 1]] || { name: 'VIEW' }).name} · ${new Date().toLocaleTimeString('en-GB').slice(0, 5)}`);
  else if (t.dataset.act === 'revert') revertAll();
  else if (t.dataset.act === 'json' || t.dataset.act === 'brief') { renderPress(t.dataset.act); schedulePressCollapse(); }
  else if (t.dataset.act === 'accept') acceptProposal();
  else if (t.dataset.act === 'dismiss') dismissProposal();
});

// --- unasked initiative: in ambient, an agent proposes on a clean plate or on top of an existing arrangement
function startProposal(now, forcedAgent) {
  if (ARR.proposal || !state.loaded || N === 0 || C === 0) return false;
  const k = (ARR.propN = (ARR.propN || 0) + 1);
  const lastBy = ARR.st.by.length ? ARR.st.by[ARR.st.by.length - 1] : null;
  let agent = forcedAgent && AGENTS[forcedAgent] ? forcedAgent : AGENT_IDS[k % 3];
  if (!forcedAgent && lastBy && agent === lastBy) agent = AGENT_IDS[(k + 1) % 3];
  const targetC = amb ? amb.c : nearestCluster(cam.x, cam.y);
  let list;
  let needsFar = false;
  if (ARR.st.sort) {
    // On top of a sorted plate, propose a compatible appearance change rather than disrupting the columns
    const curInk = ARR.st.ink ? ARR.st.ink.id : 'proof';
    const nextInk = agent === 'claude' ? 'vellum' : agent === 'codex' ? 'blueprint' : 'flare';
    const nextScreen = agent === 'claude' ? 'dot' : agent === 'codex' ? 'line' : 'diagonal';
    list = curInk !== nextInk
      ? [{ agent, verb: 'ink', target: null, params: { ink: nextInk }, reason: `Preview in ${nextInk} ink over the sorted columns.` }]
      : [{ agent, verb: 'screen', target: null, params: { screen: nextScreen }, reason: `Preview with ${nextScreen} screen over the sorted columns.` }];
  } else {
    const req = ['compose', 'isolate', 'gather', 'develop'][k % 4];
    list = plan(agent, req, { c: targetC, i: -1 }).filter((d) => d.verb !== 'look' && d.verb !== 'tour' && d.verb !== 'keep');
    // Whole-plate ink changes, spatial moves, or any proposal triggered while zoomed into 1:1 MUST frame the plate at 1:4
    // so an agent never leaves the camera staring at an empty or blacked-out 1:1 patch.
    needsFar = ratio() > 2.0 || list.some((d) => d.verb === 'ink' || d.verb === 'promote' || d.verb === 'part' || d.verb === 'mask');
  }
  const why = list.find((d) => d.reason) ? list.find((d) => d.reason).reason : '';
  const layered = ARR.list.length > 0;
  const preSnap = captureUserState();
  ARR.pendingFrom = ARR.list.length;
  ARR.pendingBatchLen = ARR.batches.length;
  ARR.proposal = { agent, until: now + 16000, layered, preSnap, needsFar };
  if (amb) amb.hold = true;
  const el = $('#proposal'); el.style.setProperty('--ac', agentCol(agent));
  el.innerHTML = `<div class="who">${AGENTS[agent].name} PROPOSES${layered ? ' (PREVIEW)' : ''}</div><div class="why">${esc(why)}</div><div class="k"><span data-act="accept"><kbd>K</kbd> KEEP</span><span data-act="dismiss"><kbd>X</kbd> DISMISS</span></div>`;
  develop(el, true, 320);
  if (needsFar) flyTo(home.x, home.y, home.z, { ms: 1200, rho: 1.15 });
  direct(list, { preSnap, isProposal: true });
  return true;
}
function proposeInAmbient(now) {
  if (!state.ambient || ARR.proposal || !state.loaded) return;
  if (!ARR.nextProposal) ARR.nextProposal = now + 12000;
  if (now < ARR.nextProposal || !amb || amb.phase !== 'wait') return;
  startProposal(now);
}
function acceptProposal() { if (!ARR.proposal) return; ARR.pendingFrom = null; ARR.pendingBatchLen = null; ARR.proposal = null; hideProposal(); renderStamp(); if (!HOSTED) flash('PROPOSAL KEPT'); if (amb) { amb.hold = false; amb.t0 = performance.now() - 4000; } ARR.nextProposal = performance.now() + 40000; }
function dismissProposal() {
  if (!ARR.proposal) return;
  ARR.token++;
  const k = ARR.pendingFrom || 0, bk = ARR.pendingBatchLen ?? 0, hadPrev = k > 0;
  const prop = ARR.proposal;
  ARR.pendingFrom = null; ARR.pendingBatchLen = null; ARR.proposal = null;
  ARR.batches = ARR.batches.slice(0, bk);
  if (!hadPrev) ARR.baseSnap = null;
  hideProposal();
  setList(ARR.list.slice(0, k), 900);
  if (prop.needsFar && prop.preSnap) restoreUserState(prop.preSnap, false);
  if (hadPrev && !HOSTED) flash('PROPOSAL DISMISSED — PREVIOUS ARRANGEMENT RESTORED');
  if (amb) { amb.hold = false; amb.t0 = performance.now() - 5000; }
  ARR.nextProposal = performance.now() + 30000;
}
function hideProposal() { const el = $('#proposal'); if (el && !el.hidden) develop(el, false, 260); }
function proposalTick(now) { if (ARR.proposal && now > ARR.proposal.until) dismissProposal(); proposeInAmbient(now); }

// --- keys for the hand (return true when consumed)
function handKey(e) {
  const k = e.key;
  if (ARR.proposal && (k === 'k' || k === 'K')) { acceptProposal(); return true; }
  if (ARR.proposal && (k === 'x' || k === 'X')) { dismissProposal(); return true; }
  if (state.ambient) return false;
  if (k === 'o' || k === 'O') { if (!e.repeat) showOriginal(true); return true; }
  if (!HOSTED && (k === 'j' || k === 'J')) { togglePress(); return true; }
  if (!HOSTED && k === 'Backspace' && state.page == null && $('#search').hidden) {
    e.preventDefault(); stepBack(); return true;
  }
  if (!HOSTED && !$('#press').hidden) {
    if (k >= '1' && k <= '5') { request(REQUESTS[+k - 1].id); return true; }
    if (k === 'Tab') { e.preventDefault(); ARR.agent = AGENT_IDS[(AGENT_IDS.indexOf(ARR.agent) + 1) % 3]; renderPress(); schedulePressCollapse(); return true; }
  }
  return false;
}
window.graph = {
  wear: async (composition) => { if (!state.loaded) await loadedPromise; const worn = await wear(composition); sched.wake(); return worn; },
  direct: (list, opts) => { sched.wake(); return mine.direct(list, (sub, o) => direct(sub, o), opts); },
  plan: (agent, req, target) => plan(agent, req, target ? resolveTarget(target) : (ARR.lockedTarget || currentTarget())),
  request: (id, agent) => { sched.wake(); return request(id, agent); },
  get list() { return ARR.list.map(({ id, ...d }) => d); }, verbs: VERBS, inks: Object.keys(INKS), brief: modelBrief,
  back: () => { sched.wake(); return mine.stepBack(() => stepBack()); },
  revert: () => { sched.wake(); return mine.revert(() => revertAll()); },
  keep: (name) => { sched.wake(); return keepView(name); },
  views: () => ARR.views.map((v) => v.name),
  restore: (name) => { sched.wake(); return restoreView(name); },
  original: (on) => { sched.wake(); return mine.untouched(on, (v) => showOriginal(v)); },
  noteGround: () => ({ loaded: state.loaded, plot: notePlot, hills: CL.map((c) => ({ name: c.name, ownWork: g.clusters[c.k]?.ownWork || 0, x: c.x, y: c.y, r: Math.max(c.r, c.core) })) }),
  ...mine.through(came.door),
};
const segDist = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 > 1e-6 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0; return Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); };
function pickLink(x, y) {
  const v = state.view, sem = state.sem; if (!v || !sem || !state.loaded) return -1;
  let best = -1, near = 7;
  const test = (e, stub) => {
    if (came.on && came.tieThere(e) < 0.5) return;
    const [ax, ay] = seenAt(v, src[e]), [bx, by] = seenAt(v, dst[e]);
    const x0 = bufToCss(v, ax), y0 = bufToCss(v, ay), x1 = bufToCss(v, bx), y1 = bufToCss(v, by);
    if (x < Math.min(x0, x1) - 8 || x > Math.max(x0, x1) + 8 || y < Math.min(y0, y1) - 8 || y > Math.max(y0, y1) + 8) return;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const d = (stub && sem.maxLen > 0 && len > sem.maxLen && len > 1e-3)
      ? ((k) => Math.min(segDist(x, y, x0, y0, x0 + (x1 - x0) * k, y0 + (y1 - y0) * k), segDist(x, y, x1, y1, x1 - (x1 - x0) * k, y1 - (y1 - y0) * k)))(Math.min(0.45, bufToCss(v, 8) / len))
      : segDist(x, y, x0, y0, x1, y1);
    if (d < near) { near = d; best = e; }
  };
  if (focusActive()) for (const e of focusEdgeList) test(e, false);
  else if (shownP === 1) { for (let k = 0; k < Math.min(sem.edgeCount, rest.length); k++) test(rest[k], true); for (let k = 0; k < Math.min(sem.bridgeCount, bridges.length); k++) test(bridges[k], false); }
  return best;
}
function bringPoints(pts, free, near = z0 * 6.2) {
  lastFree = free; cam.brought = true;
  const m = Math.min(60, 0.12 * Math.min(free.w, free.h)), uw = Math.max(40, free.w - 2 * m), uh = Math.max(40, free.h - 2 * m), fx = free.x + free.w / 2, fy = free.y + free.h / 2;
  let cx, cy, z;
  if (pts.length <= 1) { [cx, cy] = pts[0]; z = clamp(near, z0, Math.exp(ZMAX())); }
  else {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [px, py] of pts) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; z = clamp(Math.min(uw / Math.max(1e-3, x1 - x0), uh / Math.max(1e-3, y1 - y0)), Math.exp(ZMIN()), z0 * 7.5);
  }
  flyTo(cx - (fx - Wc / 2) / z, cy - (fy - Hc / 2) / z, z, { ms: 700 });
}
const joinApp = () => mine.join({
  graph: g, sched, pickLink, ink: () => made && [made.ink, made.paper],
  choose: (i) => { if (i < 0 && linkEdge < 0) lastFree = null; return i >= 0 ? select(i) : deselect(); },
  chooseLink: (e) => { linkEdge = e; if (e < 0 && selected < 0) lastFree = null; syncFocus(); }, freed: (free) => { lastFree = free; }, light: (set) => { litSet = set; syncFocus(); },
  bring: (list, free) => bringPoints(list.map((i) => [X[i], Y[i]]), free),
  at(i) { if (i < 0 || i >= N || !state.view || !isThere(i)) return null; const v = state.view, [bx, by] = seenAt(v, i), sx = bufToCss(v, bx), sy = bufToCss(v, by); return sx >= 0 && sx <= Wc && sy >= 0 && sy <= Hc ? [sx, sy] : null; },
  below: (px, line = 0) => { const was = below; below = px; belowLine = line; lastDeclutter = 0; if (only && px !== was) handleResize(); },
  view: () => { if (syncFly()) sched.wake(); return { x: cam.x, y: cam.y, logZ: cam.logZ }; },
  giveBack: (v) => { cam.brought = false; lastFree = null; flyTo(v.x, v.y, Math.exp(v.logZ), { ms: 600 }); },
  restore: (v) => { cam.brought = false; cam.fly = null; cam.anchor = null; cam.vx = cam.vy = 0; lastFree = null; cam.x = v.x; cam.y = v.y; cam.logZ = cam.tLogZ = v.logZ; },
  move: (dx, dy) => { cam.brought = false; cam.fly = null; cam.x += dx * Wc / zoom(); cam.y += dy * Hc / zoom(); },
  zoom: (times) => { cam.brought = false; zoomBy(Math.log(times)); },
  zoomAt: (times, sx, sy) => { cam.brought = false; cam.fly = null; cam.tLogZ = clamp(cam.tLogZ + Math.log(times), ZMIN(), ZMAX()); cam.anchor = { sx, sy }; },
  atMaxZoom: () => cam.logZ >= ZMAX() - 0.08,
  atWhole: () => {
    const z = Math.exp(cam.tLogZ);
    if (z > z0 * 1.04) return false;
    const factor = 1 / zoom() - 1 / z;
    const cx = cam.x + (cam.anchor ? (cam.anchor.sx - Wc / 2) * factor : 0);
    const cy = cam.y + (cam.anchor ? (cam.anchor.sy - Hc / 2) * factor : 0);
    const [bx0, by0, bx1, by1] = homeBounds;
    const sx0 = (bx0 - cx) * z + Wc / 2, sx1 = (bx1 - cx) * z + Wc / 2;
    const sy0 = (by0 - cy) * z + Hc / 2, sy1 = (by1 - cy) * z + Hc / 2;
    return sx0 >= -24 && sx1 <= Wc + 24 && sy0 >= -24 && sy1 <= Hc + 24;
  },
  hovered: () => hover,
  whole: () => { cam.brought = false; lastFree = null; resetView(); },
});

// embed postMessage bridge: accepts only { type: 'graph.direct', list: [...] } from window.parent when embedded (or self when top-level)
window.addEventListener('message', async (e) => {
  if (window.parent !== window ? e.source !== window.parent : e.source !== window) return;
  const msg = e.data;
  if (!msg || typeof msg !== 'object' || msg.type !== 'graph.direct' || !Array.isArray(msg.list)) return;
  const target = e.source || window.parent;
  const origin = e.origin && e.origin !== 'null' ? e.origin : '*';
  try {
    if (!state.loaded) await loadedPromise;
    sched.wake();
    const out = await mine.direct(msg.list, (sub) => direct(sub));
    const refused = (out.refused || []).map(({ index, verb, reason }) => ({ index, verb, reason }));
    const applied = typeof out.applied === 'number' ? out.applied : msg.list.length - refused.length;
    target && target.postMessage({ type: 'graph.directed', ok: refused.length === 0, applied, refused }, origin);
  } catch (err) {
    target && target.postMessage({ type: 'graph.directed', ok: false, applied: 0, refused: [{ index: 0, verb: '?', reason: err.message || String(err) }] }, origin);
  }
});

// ------------------------------------------------------------------ initial view from the URL
function findFocus(f, preferNode) {
  if (!f) return null;
  const lc = f.toLowerCase();
  if (preferNode) { const i = g.nodes.findIndex((n) => n.id === f || n.ref === f); if (i >= 0) return { node: i }; }
  const c = CL.find((c) => c.name.toLowerCase() === lc || c.motif === f);
  if (c) return { cluster: c.k };
  const i = g.nodes.findIndex((n) => n.id === f || n.ref === f);
  if (i >= 0) return { node: i };
  const j = g.nodes.findIndex((n) => (n.label || '').toLowerCase().includes(lc));
  return j >= 0 ? { node: j } : null;
}
function applyInitialView() {
  const zq = Q.get('zoom'), f = findFocus(Q.get('focus'));
  const sel = Q.get('select') ? findFocus(Q.get('select'), true) : null;
  let x = home.x, y = home.y, z = home.z;
  if (zq === 'mid') { z = z0 * 2.2; }
  if (zq === 'near') { z = z0 * 9.5; }
  if (f && f.cluster != null) { state.initialFocus = { c: f.cluster, i: -1 }; const c = CL[f.cluster]; x = c.x; y = c.y; if (!zq) z = z0 * 2.2; }
  if (f && f.node != null) { state.initialFocus = { c: comm[f.node], i: f.node }; x = X[f.node]; y = Y[f.node]; if (!zq) z = z0 * 9.5; }
  if (zq === 'near' && !f && N > 0) { const i = byW.find((k) => comm[k] === 0 && g.nodes[k].ref && g.nodes[k].type === 'passage') ?? byW[0]; if (i != null) { x = X[i]; y = Y[i]; } }
  if (zq === 'mid' && !f && C > 0) { const c = CL[Math.min(1, C - 1)]; x = c.x; y = c.y; }
  cam.x = x; cam.y = y; cam.logZ = cam.tLogZ = Math.log(z);
  lvl = levelFor(z / z0); lvl = levelFor(z / z0);
  if (sel && sel.node != null) { select(sel.node); const zz = z0 * (zq === 'mid' ? 3 : 9.5); const pw = Math.min(480, Wc * 0.34); cam.x = X[sel.node] + (pw / 2) / zz; cam.y = Y[sel.node]; cam.logZ = cam.tLogZ = Math.log(zz); lvl = levelFor(zz / z0); }
  const fromRef = Q.get('from');
  if (fromRef) {   // enter from where you were: open on the record just read, at the finest grain, then pull back to the map
    const fr = findFocus(fromRef, true);
    if (fr && fr.node != null) {
      const zz = z0 * 10; cam.x = X[fr.node]; cam.y = Y[fr.node]; cam.logZ = cam.tLogZ = Math.log(zz); lvl = levelFor(10); lvl = levelFor(10);
      state.fromNode = fr.node; hover = fr.node; setFocusNode(fr.node);
      setTimeout(() => { if (state.fromNode == null) return; state.fromNode = null; hover = -1; setFocusNode(-1); flyTo(home.x, home.y, home.z, { rho: 1.4, ms: Q.get('zoom') === 'mid' ? 1800 : 2600 }); sched.wake(); }, 1400);
    }
  }
  for (let k = 0; k < DUSTN; k++) respawn(k);
  dustX = NaN;
  if (Q.get('ambient') === '1') enterAmbient();
  if (Q.get('legend') === '1') toggleLegend(true);
}

// ------------------------------------------------------------------ boot
window.__pf = { R, frame: 0, light: (id) => focus[g.nodes.findIndex((n) => (n.ref || n.id) === id)], aggMs: () => AGG_MS, loupe(on) { state.loupe = !!on; },
  get state() { return { zoom: ratio(), level: LEVELS[lvl], camX: cam.x, camY: cam.y, logZ: cam.logZ, ink: pal().id, screen: ARR.st.screen, plate: ARR.st.plate, selected, hover, deco: state.deco, ambient: state.ambient, embed: EMBED, hosted: HOSTED, N, E, proposal: !!ARR.proposal, listLen: ARR.list.length, batches: ARR.batches.length }; },
  select: (ref) => { const f = findFocus(ref, true); if (f && f.node != null) { select(f.node); flyNode(f.node); } },
  books: () => booksOf.flat().map((i) => ({ name: g.nodes[i].label, at: seenAt(state.view, i).map((b) => bufToCss(state.view, b)) })),
  fly: (name) => { const f = findFocus(name); if (f && f.cluster != null) flyCluster(f.cluster); else if (f) flyNode(f.node); },
  named: () => state.named && { name: state.named.name, box: state.named.box.map((b) => bufToCss(state.view, b)) },
  labels: () => labelPlan.map(([i]) => ({ name: g.nodes[i].label, type: g.nodes[i].type })),
  propose: (agent) => startProposal(performance.now(), agent),
  /** The names of books that are written over the page of your notes: none. */
  atEdge: () => state.atEdge.map((q) => q.map((n) => bufToCss(state.view, n))),
  overNotes: () => { const p = notesAt?.(), v = state.view; return p && (state.titleHits || []).filter((t) => bufToCss(v, t.x0) < p[2] && bufToCss(v, t.x1) > p[0] && bufToCss(v, t.y0) < p[3] && bufToCss(v, t.y1) > p[1]).map((t) => CL[t.c].name); },
  dismissProposal, acceptProposal,
  blinking: () => { let c = 0; for (let i = 0; i < N; i++) if (attr[4 * i + 3] >> 5) c++; return c; },
  screenOf: (ref) => { const f = findFocus(ref, true); if (!f || f.node == null) return null; const v = state.view; const [bx, by] = seenAt(v, f.node); return [bufToCss(v, bx), bufToCss(v, by)]; },
  /** A name as it is written, small and large: how wide, how high, and how much of it is ink. */
  print: (name) => [coarse(name, 'plate'), makeBitmap(name, LABEL_FONT, 11, 'plate'), makeBitmap(name, LABEL_FONT, 13, 'plate'), makeBitmap(name, TITLE_FONT, 24, 'plate', null, 700)].map((b) => { const d = b.c.getContext('2d').getImageData(0, 0, b.w, b.h).data; let k = 0; const p = hexRgb(pal().ink)[0]; for (let i = 0; i < d.length; i += 4) k += d[i] === p; return { w: b.w, h: b.h, ink: k, other: b.other }; }),
  titles: () => (state.titleHits || []).map((t) => ({ name: CL[t.c].name, of: t.c, stepped: !!t.stepped, box: [t.x0, t.y0, t.x1, t.y1].map((b) => bufToCss(state.view, b)) })),
  /** The middle of each shape in the window, and how far further up it is seen. */
  shapes: () => CL.map((c) => [...toBuf(state.view, c.x, c.y).map((b) => bufToCss(state.view, b)), stepOf(toneOn(c.x, c.y)) * hill.css]),
  /** Which shape is pressed at a point of the window. */
  pressed: (x, y) => clusterAt(x, y),
  /** How high the highest land is seen, and the ways between the books as they lie in the window. */
  high: () => 6 * hill.css, notes: () => notesAt?.() || null, ways: () => AGG.ties.map((o) => ({ of: [CL[o.a].name, CL[o.b].name], n: o.n, way: o.way && o.verts.map(([x, y]) => toBuf(state.view, x, y).map((b) => bufToCss(state.view, b))) })),
  years: () => { const c = {}; for (let i = 0; i < N; i++) c[T.nodeYear[i]] = (c[T.nodeYear[i]] || 0) + 1; return c; } };
resize();
$('#nN').textContent = fmt(N); $('#nE').textContent = fmt(E); $('#nC').textContent = C; $('#seed').textContent = String(SEED).padStart(4, '0');
$('#decoState').textContent = state.deco ? 'ON' : 'OFF';
document.body.classList.toggle('nodeco', !state.deco);
if (Q.get('hud') === '0') state.hud = false;
$('#hud').hidden = !state.hud; $('#colophon').hidden = !state.hud;
applyPalette(null);
function isBusy() {
  if (mine.busy()) return true;
  const now = performance.now();
  if (!loadDone || AGG.gen || past.at !== came.at || hill.up !== hill.to || waysStale()) return true;
  if (ARR.anim || ARR.proposal) return true;
  if (ARR.st.develop && !state.original && !REDUCED) {
    const t0d = ARR.devT0.get(ARR.st.develop.id) || 0;
    if (now - t0d < ARR.st.develop.over * 1000) return true;
  }
  if (state.viewMoved) return true;   // what is under the pointer is known one frame after the view has stopped
  if (state.ambient || state.camMoving || cam.fly || cam.drag || cam.keys.size > 0) return true;
  if (Math.abs(cam.tLogZ - cam.logZ) > 1e-4) return true;
  if (prevShownP !== null || state.palOld !== null) return true;
  if (now < (state.dustHLUntil || 0)) return true;
  if (state.loaded && !state.ambient && state.pointer && !cam.drag && !cam.fly && pendingHover !== hover) return true;
  if (state.loaded && !state.ambient && selected < 0 && shownP === 1 && ratio() >= 4.75 && (now - lastWheelAt <= 550)) return true;
  return false;
}

const sched = createRest({
  busy: isBusy,
  hasDecor: () => state.deco && !REDUCED,
  keepWind: () => state.ambient,
  onResize: handleResize,
  onShow: () => { labelPlan = []; lastDeclutter = 0; },
});

mine.place(page({
  lies: (where, onMap) => { notesAt = where; pageAt = onMap; },
  plot: () => notePlot,
  foot: () => (below > 0 ? [0, Hc - below - 4, (belowLine || Math.min(460, Wc * 0.45)) + 8, Hc] : null),
  eye: () => ({ x: cam.x, y: cam.y, z: zoom(), w: Wc, h: Hc, home: z0 }), ink: pal,
  sea: () => ({ x: home.x, y: home.y - foot() / 2 / z0, w: (Wc - 56) / z0, h: (Hc - foot() - 44) / z0 }),
  clouds: () => (state.loaded ? CL.map((c) => ({ x: c.x, y: c.y, r: Math.max(c.r, c.core) + FS2 * 0.8 })) : null),
  bring: (own, free, books, unit) => bringPoints([...own, ...books.map((i) => [X[i], Y[i]])], free, 13 / unit),
}), { after: canvas, sched });

// A face comes in parts, and only for the letters it is asked for: once a name has been set without its own, it would stay so.
const LETTERS = [...new Set(g.nodes.map((n) => n.label || '').concat(g.clusters.map((c) => c.name || '')).join('') + 'Aa')].flatMap((l) => [l, l.toUpperCase()]).join('');
Promise.race([document.fonts.load('11px "Departure Mono"', LETTERS), new Promise((r) => setTimeout(r, 1500))])
  .then(() => Promise.race([Promise.all([document.fonts.load('12px "Redaction"'), document.fonts.load('700 12px "Redaction"'), document.fonts.load('24px "Redaction 35"'), document.fonts.load('700 24px "Redaction 35"'), document.fonts.load('8px "Tiny5"', LETTERS), document.fonts.load('700 24px "Literata"', LETTERS), document.fonts.load('40px "Redaction 50"'), document.fonts.load('30px "Redaction 10"'), document.fonts.load('17px "Literata"')]), new Promise((r) => setTimeout(r, 1500))]))
  .then(() => { if (hostGone()) { stopGraph(); return; } sched.loop(frame); });
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); $('#fail').hidden = false; $('#fail .why').textContent = 'The graphics context was lost. Reload to print the plate again.'; });

// shell control bridge (added for design/shell): { type: 'graph.control', op: 'revert' | 'untouched' | 'stepBack' | 'legend' | 'sleep' | 'late', on } from the
// parent window -> { type: 'graph.controlled', op, ok }.
window.addEventListener('message', async (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || m.type !== 'graph.control' || window.parent === window || e.source !== window.parent) return;
  let ok = false;
  try {
    if (!state.loaded) await loadedPromise;
    if (m.op === 'revert') { window.graph.revert(); ok = true; }
    else if (m.op === 'untouched') { window.graph.original(!!m.on); ok = true; }
    else if (m.op === 'stepBack') { ok = !!window.graph.back(); }
    else if (m.op === 'legend') { toggleLegend(m.on == null ? undefined : !!m.on); sched.wake(); ok = true; }
    else if (m.op === 'sleep') { sched.setSleeping(!!m.on); ok = true; }
    else if (m.op === 'late') { turnPlate(!!m.on); sched.wake(); ok = true; }
  } catch (_) { ok = false; }
  try { e.source.postMessage({ type: 'graph.controlled', op: m.op, ok }, '*'); } catch (_) {}
});
})();
