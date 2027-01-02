// Murmuration — your archive as starlings at dusk. Round three: the agents' hand (see choreo.js).
// WebGL2. One ping-pong simulation texture holds every bird (real nodes, their followers, and the
// birds that cross between flocks — each of those IS one real relation). Every bird is tethered by
// a spring to mix(flight(cluster, sheet-uv, t − delay), true layout position, settle). Relations are
// drawn only between birds that have landed. Where a flock flies, and how it holds itself, mean
// something: see `cst` below and the legend.

import { gl, programs } from './early.js';
import { texture, target, bindTex } from './gl.js';
import { makeChoreo, AGENTS, VERBS, MOODS } from './choreo.js';
import { createRest, FAST } from '../../rest.js';
import { LAST_YEAR } from '../../years.js';
import { HOSTED } from '../../hosted.js';
import { thread, writeKey } from '../../key.js';
import { fitName, ownName } from '../../title.js';
import { yours } from '../../yours.js';
import { lanterns } from './yours.js';
import { createCame, EVER, ALWAYS } from '../../came.js';
import { wornAs, wardrobe, dress, facts, lettering, moments, shade, spots, strength, tiesOf, STILL } from '../../composed.js';
import * as SH from './shaders.js';
import { hostGone, stopGraph } from '../../live.js';

await (async () => {
if (hostGone()) { stopGraph(); return; }
const mine = yours(window.ALEXANDRIA), A = mine.archive;   // the books are the flocks; your notes are the lights on the water (yours.js)
const Q = new URLSearchParams(location.search);
const qn = (k, d) => (Q.has(k) && Q.get(k) !== '' && isFinite(parseFloat(Q.get(k))) ? parseFloat(Q.get(k)) : d);
const NASK = Math.round(qn('n', 5000));
const NREQ = Math.min(20000, Math.max(500, NASK));
const SEED = Math.round(qn('seed', 1));
const HUDQ = Q.get('hud') !== '0';
const ZOOMQ = Q.get('zoom');
const FOCUSQ = Q.get('focus');
const FROMQ = Q.get('from');
const AMBQ = Q.get('ambient') === '1';
const DECOQ = Q.get('deco') !== '0';
const EMBEDQ = Q.get('embed') === '1';
const HOSTEDQ = HOSTED;
const HOURQ = qn('hour', 0);                 // minutes into the ambient hour
// reduced motion (or ?rm=1 to test it): nothing moves on its own. Flocks are still figures; every change is a cut.
const REDUCED = Q.get('rm') === '1' || !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const fmt = (n) => n.toLocaleString('en-GB');
const fmtYear = (y) => (y < 0 ? `${Math.abs(Math.round(y))} BC` : String(Math.round(y)));
const plural = (n, s, p = s + 's') => `${fmt(n)} ${n === 1 ? s : p}`;

function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rng = mulberry32(SEED * 7919 + 17);
const gauss = () => { let u = 0, v = 0; while (u === 0) u = rng(); v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2831853 * v); };

// ------------------------------------------------------------------------------------------------
// WebGL2
if (!gl) {
  $('#fail').classList.add('on');
  throw new Error('WebGL2 with EXT_color_buffer_float is required');
}
const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

// ------------------------------------------------------------------------------------------------
// Graph
const tGen0 = performance.now();
const G = A.makeGraph({ nodes: NREQ, seed: SEED });
const T = A.graphToTyped(G);
const N = G.nodes.length, E = T.edges.length / 2, C = G.clusters.length;
const tGen = performance.now() - tGen0;
const TYPES = G.types, PROVS = G.provenances, KINDS = G.edgeKinds;
const adjOff = T.adjOffsets, adjNb = T.adjNeighbors, adjEd = T.adjEdges;
const isReal = (i) => !!G.nodes[i].ref;
const provOf = (i) => PROVS[T.nodeProvenance[i]];
const nodeYearOf = (i) => (Number.isFinite(G.nodes[i].year) ? G.nodes[i].year : T.nodeYear[i]);

// ------------------------------------------------------------------------------------------------
// What each flock is, measured from its records. These drive its place in the sky and its flight.
//   years       the mean year of the records in it                                          -> west…east
//   agents      the agents' share of the made records                                       -> altitude
//   tightness   relations inside the flock per bird                                         -> how close it flies
//   outward     the share of its relations that leave it                                    -> stretch toward its partner
//   new         the share made this year and the last                                       -> how often it turns
const tLay0 = performance.now();
const cst = Array.from({ length: C }, () => ({ size: 0, real: 0, ysum: 0, yn: 0, allYsum: 0, allYn: 0, agent: 0, human: 0, recent: 0, intra: 0, inter: 0 }));
for (let i = 0; i < N; i++) {
  const s = cst[T.nodeCluster[i]], p = provOf(i), yr = nodeYearOf(i);
  s.size++; if (isReal(i)) s.real++;
  s.allYsum += yr; s.allYn++;
  if (p !== 'book') { s.ysum += yr; s.yn++; if (yr >= LAST_YEAR - 1) s.recent++; if (p === 'human') s.human++; else s.agent++; }
}
const W2 = new Float32Array(C * C);
for (let e = 0; e < E; e++) {
  const a = T.nodeCluster[T.edges[e * 2]], b = T.nodeCluster[T.edges[e * 2 + 1]];
  if (a === b) cst[a].intra++; else { cst[a].inter++; cst[b].inter++; W2[a * C + b]++; W2[b * C + a]++; }
}
for (const s of cst) {
  s.year = s.allYn ? s.allYsum / s.allYn : (s.yn ? s.ysum / s.yn : 2020);
  s.agentShare = s.agent / Math.max(1, s.agent + s.human);
  s.dens = s.intra / Math.max(1, s.size); s.out = s.inter / Math.max(1, s.intra + s.inter); s.newShare = s.recent / Math.max(1, s.yn);
}
const normOf = (key) => { if (!cst.length) return []; const v = cst.map((s) => s[key]); const lo = Math.min(...v), hi = Math.max(...v); return v.map((x) => (hi > lo ? (x - lo) / (hi - lo) : 0.5)); };
const nYear = normOf('year'), nAgent = normOf('agentShare'), nDens = normOf('dens'), nOut = normOf('out'), nNew = normOf('newShare');
const YEAR_LO = C ? Math.min(...cst.map((s) => s.year)) : 2020, YEAR_HI = C ? Math.max(...cst.map((s) => s.year)) : 2020;

// ------------------------------------------------------------------------------------------------
// Roosts: inside each flock, the birds gather round its hubs (multi-source BFS from the
// best-connected records, with a capacity so no hub swallows the flock). A landed flock is a set
// of roosts, each a sunflower: the hub at the centre, the rest in rings by year — oldest inside.
const hubType = (i) => { const t = TYPES[T.nodeType[i]]; return t === 'work' || t === 'author' || t === 'motif'; };
const roostOf = new Int32Array(N).fill(-1);
const roosts = [];                           // { c, hub, mem[], cx, cy, R }
const members = Array.from({ length: C }, () => []);
for (let i = 0; i < N; i++) members[T.nodeCluster[i]].push(i);
for (let c = 0; c < C; c++) {
  const mem = members[c];
  if (!mem.length) continue;
  const Rn = mem.length <= 8 ? 1 : clamp(Math.round(Math.sqrt(mem.length) / 2.6), 2, 12);
  const byDeg = mem.slice().sort((a, b) => (hubType(b) - hubType(a)) || (T.nodeDegree[b] - T.nodeDegree[a]) || a - b);
  const seeds = [], nearSeed = new Set();
  for (const i of byDeg) { if (seeds.length >= Rn) break; if (nearSeed.has(i)) continue; seeds.push(i); for (let k = adjOff[i]; k < adjOff[i + 1]; k++) nearSeed.add(adjNb[k]); }
  for (const i of byDeg) { if (seeds.length >= Rn) break; if (!seeds.includes(i)) seeds.push(i); }
  const base = roosts.length, cap = Math.ceil(1.5 * mem.length / seeds.length), load = new Array(seeds.length).fill(0);
  let q = [];
  seeds.forEach((s, r) => { roostOf[s] = base + r; load[r]++; q.push(s); roosts.push({ c, hub: s, mem: [] }); });
  while (q.length) {
    const nq = [];
    for (const i of q) {
      const r = roostOf[i] - base;
      for (let k = adjOff[i]; k < adjOff[i + 1]; k++) {
        const j = adjNb[k];
        if (T.nodeCluster[j] !== c || roostOf[j] >= 0 || load[r] >= cap) continue;
        roostOf[j] = base + r; load[r]++; nq.push(j);
      }
    }
    q = nq;
  }
  for (let pass = 0; pass < 3; pass++) for (const i of mem) {
    if (roostOf[i] >= 0) continue;
    let best = -1;
    for (let k = adjOff[i]; k < adjOff[i + 1]; k++) { const j = adjNb[k]; if (T.nodeCluster[j] === c && roostOf[j] >= 0 && (best < 0 || load[roostOf[j] - base] < load[best])) best = roostOf[j] - base; }
    if (best >= 0) { roostOf[i] = base + best; load[best]++; }
  }
  for (const i of mem) if (roostOf[i] < 0) { let b = 0; for (let r = 1; r < load.length; r++) if (load[r] < load[b]) b = r; roostOf[i] = base + b; load[b]++; }
}
for (let i = 0; i < N; i++) roosts[roostOf[i]].mem.push(i);
const R_N = roosts.length;

const SPC = qn('spacing', 7.6);              // sunflower constant (world units)
const lx = new Float32Array(N), ly = new Float32Array(N);    // position inside the roost
for (const ro of roosts) {
  const rest = ro.mem.filter((i) => i !== ro.hub).sort((a, b) => (hubType(b) - hubType(a)) || (T.nodeYear[a] - T.nodeYear[b]) || (T.nodeDegree[b] - T.nodeDegree[a]) || a - b);
  const order = [ro.hub, ...rest];
  const rot = rng() * 6.2832;
  order.forEach((i, k) => {
    if (k === 0) { lx[i] = 0; ly[i] = 0; return; }
    const r = SPC * Math.sqrt(k + 1.1), th = k * 2.39996323 + rot;
    lx[i] = r * Math.cos(th); ly[i] = r * Math.sin(th);
  });
  ro.R = SPC * Math.sqrt(order.length + 1.1) + SPC * 0.6;
  let ys = 0, yn = 0, ays = 0, ayn = 0, ag = 0, hu = 0;
  for (const i of ro.mem) { const p = provOf(i), yr = nodeYearOf(i); ays += yr; ayn++; if (p !== 'book') { ys += yr; yn++; if (p === 'human') hu++; else ag++; } }
  ro.year = ayn ? ays / ayn : cst[ro.c].year; ro.agent = ag / Math.max(1, ag + hu);
}
// circles: relax to non-overlap, each pulled to a target
function packCircles(items, gap, iters, pull) {
  for (let it = 0; it < iters; it++) {
    for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
      const p = items[a], q = items[b];
      let dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
      const m = p.R + q.R + gap;
      if (d >= m) continue;
      if (d < 1e-6) { dx = 1; dy = 0.3; d = 1.04; }
      const push = (m - d) / d * 0.5;
      p.x -= dx * push; p.y -= dy * push; q.x += dx * push; q.y += dy * push;
    }
    const k = pull * (1 - it / iters);
    for (const p of items) { p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k; }
  }
}
// roosts inside a flock: the same grammar as the sky — earlier to the left, the agents' higher
const flockR = new Float32Array(C);
for (let c = 0; c < C; c++) {
  const rs = roosts.filter((r) => r.c === c);
  if (!rs.length) { flockR[c] = SPC * 3; continue; }
  const Rf0 = SPC * Math.sqrt(members[c].length) * 1.35;
  const ys = rs.map((r) => r.year), lo = Math.min(...ys), hi = Math.max(...ys);
  const as = rs.map((r) => r.agent), alo = Math.min(...as), ahi = Math.max(...as);
  for (const r of rs) {
    r.tx = ((hi > lo ? (r.year - lo) / (hi - lo) : 0.5) - 0.5) * Rf0 * 1.3 + (rng() - 0.5) * 2;
    r.ty = ((ahi > alo ? (r.agent - alo) / (ahi - alo) : 0.5) - 0.5) * Rf0 * 0.8 + (rng() - 0.5) * 2;
    r.x = r.tx; r.y = r.ty;
  }
  packCircles(rs, SPC * 2.4, 260, 0.05);
  let mx = 0, my = 0; for (const r of rs) { mx += r.x; my += r.y; } mx /= rs.length; my /= rs.length;
  let R = 0; for (const r of rs) { r.x -= mx; r.y -= my; R = Math.max(R, Math.hypot(r.x, r.y) + r.R); }
  flockR[c] = R;
}
// flocks in the sky: x = years in it, y = the agents' share
const flocks = cst.map((s, c) => ({ c, R: flockR[c], x: 0, y: 0, tx: 0, ty: 0 }));
let areaSum = 0; for (const f of flocks) areaSum += Math.PI * (f.R + SPC * 6) ** 2;
const SIDE = Math.sqrt(areaSum);
const SPAN_X = SIDE * (C > 2 ? 2.15 : 1.94), SPAN_Y = SIDE * (C > 2 ? 0.96 : 0.88);
// position is monotone in the measure but not linear: half rank, half value, so a crowd of
// flocks from the same two years still gets room; the year ticks on the shore follow the same curve
const rankOf = (v) => { const o = v.map((x, c) => [x, c]).sort((p, q) => p[0] - q[0]); const r = new Array(v.length); o.forEach(([, c], k) => (r[c] = v.length > 1 ? k / (v.length - 1) : 0.5)); return r; };
const rYear = rankOf(cst.map((s) => s.year)), rAgent = rankOf(cst.map((s) => s.agentShare));
const xW = YEAR_HI - YEAR_LO > 40 ? 0.12 : 0.4;
const xN = nYear.map((v, c) => xW * v + (1 - xW) * rYear[c]);
const hasAgentSpread = C > 1 && Math.max(...cst.map((s) => s.agentShare)) > Math.min(...cst.map((s) => s.agentShare));
const maxClusterSize = C ? Math.max(...cst.map((s) => s.size)) : 1;
let yN;
if (hasAgentSpread) {
  yN = nAgent.map((v, c) => 0.45 * v + 0.55 * rAgent[c]);
} else if (C === 1) {
  yN = [0.5];
} else if (C === 2) {
  yN = [0.42, 0.58];
} else {
  // Books-only live archive (uniform agentShare = 0): stagger neighbouring works vertically across the sky
  // so no diagonal bunching occurs and every flock caption has clear sky above and below.
  const xOrd = cst.map((_, c) => c).sort((a, b) => xN[a] - xN[b] || a - b);
  const bands = [0.64, 0.24, 0.78, 0.34];
  yN = new Array(C);
  xOrd.forEach((c, pos) => {
    let y = bands[pos % bands.length] + (nOut[c] - 0.5) * 0.12;
    const szFrac = cst[c].size / Math.max(1, maxClusterSize);
    if (szFrac > 0.32) y = mix(y, 0.50, 0.42);
    yN[c] = clamp(y, 0.18, 0.84);
  });
}
const yearCurve = cst.map((s, c) => [s.year, xN[c]]).sort((p, q) => p[0] - q[0]);
const yearNorm = (y) => {
  const Y = yearCurve;
  if (!Y.length) return 0.5;
  if (Y.length === 1 || y <= Y[0][0]) return Y[0][1];
  if (y >= Y[Y.length - 1][0]) return Y[Y.length - 1][1];
  let k = 1; while (k < Y.length - 1 && Y[k][0] < y) k++;
  const [y0, x0] = Y[k - 1], [y1, x1] = Y[k]; return x0 + (x1 - x0) * (y1 > y0 ? (y - y0) / (y1 - y0) : 0);
};
for (const f of flocks) { f.tx = (xN[f.c] - 0.5) * SPAN_X; f.ty = (yN[f.c] - 0.5) * SPAN_Y; f.x = f.tx + (rng() - 0.5); f.y = f.ty + (rng() - 0.5); }
packCircles(flocks, SPC * (C > 1 ? 13.5 : 11), 700, 0.02);
const homeX = new Float32Array(N), homeY = new Float32Array(N);
for (const r of roosts) { r.cx = flocks[r.c].x + r.x; r.cy = flocks[r.c].y + r.y; }
for (let i = 0; i < N; i++) { const r = roosts[roostOf[i]]; homeX[i] = r.cx + lx[i]; homeY[i] = r.cy + ly[i]; }
let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
for (let i = 0; i < N; i++) { bx0 = Math.min(bx0, homeX[i]); bx1 = Math.max(bx1, homeX[i]); by0 = Math.min(by0, homeY[i]); by1 = Math.max(by1, homeY[i]); }
const bcx = N > 0 ? (bx0 + bx1) / 2 : 0, bcy = N > 0 ? (by0 + by1) / 2 : 0;
for (let i = 0; i < N; i++) { homeX[i] -= bcx; homeY[i] -= bcy; }
for (const r of roosts) { r.cx -= bcx; r.cy -= bcy; }
for (const f of flocks) { f.x -= bcx; f.y -= bcy; }
const liveYearPts = C > 0 ? cst.map((s, c) => [s.year, flocks[c].x]).sort((p, q) => p[0] - q[0]) : null;
const yearToX = (y) => {
  if (liveYearPts && liveYearPts.length) {
    const P0 = liveYearPts;
    if (P0.length === 1 || y <= P0[0][0]) return P0[0][1] + bcx;
    if (y >= P0[P0.length - 1][0]) return P0[P0.length - 1][1] + bcx;
    let k = 1; while (k < P0.length - 1 && P0[k][0] < y) k++;
    const [y0, x0] = P0[k - 1], [y1, x1] = P0[k];
    return x0 + (x1 - x0) * (y1 > y0 ? (y - y0) / (y1 - y0) : 0) + bcx;
  }
  return (yearNorm(y) - 0.5) * SPAN_X;
};
const EXT_W = N > 0 ? Math.max(200, bx1 - bx0) : 1000, EXT_H = N > 0 ? Math.max(150, by1 - by0) : 600;
const tLay = performance.now() - tLay0;
console.log(`[murmuration] graph ${tGen.toFixed(0)} ms, layout ${tLay.toFixed(0)} ms, ${N} nodes, ${E} edges, ${R_N} roosts`);

// ------------------------------------------------------------------------------------------------
// Flocks: centre, radius, and a flight personality that carries the measured properties
const cl = [];
for (let c = 0; c < C; c++) cl.push({ c, name: G.clusters[c].name, motif: G.clusters[c].motif, size: cst[c].size, real: cst[c].real, cx: flocks[c].x, cy: flocks[c].y, r: 0, R: flockR[c] });
const rr2 = new Float64Array(C);
for (let i = 0; i < N; i++) { const k = cl[T.nodeCluster[i]]; rr2[k.c] += (homeX[i] - k.cx) ** 2 + (homeY[i] - k.cy) ** 2; }
for (const k of cl) k.r = Math.max(40, Math.sqrt(rr2[k.c] / Math.max(1, k.size)) * 1.45);
const maxSize = cl.length ? Math.max(...cl.map((k) => k.size)) : 1;
for (const k of cl) {
  const c = k.c;
  k.seed = rng();
  k.period = mix(16, 5.5, nNew[c]) + 2 * rng();          // new flocks are restless: they turn more often
  k.turnFrac = 0.10 + 0.12 * rng();
  k.wander = 0.18 + 0.1 * rng();
  k.fscale = mix(1.18, 0.62, nDens[c]);                   // closely-bound flocks fly tight
  let best = -1, bw = 0;
  for (let d = 0; d < C; d++) { if (d === c) continue; if (W2[c * C + d] > bw) { bw = W2[c * C + d]; best = d; } }
  k.partner = best; k.partnerN = bw;
  const dx = best >= 0 ? cl[best].cx - k.cx : 1, dy = best >= 0 ? cl[best].cy - k.cy : 0, dl = Math.hypot(dx, dy) || 1;
  k.dirx = dx / dl; k.diry = dy / dl;
  k.stretch = mix(1.0, 2.1, nOut[c]);                     // the more of it points outward, the more it is drawn out
  k.lx = dx * 0.22 * nOut[c]; k.ly = dy * 0.22 * nOut[c];
  k.leanAmt = 0.6 + 0.4 * rng();
  k.leanFreq = 6.2831853 / (40 + 40 * rng());
  k.circ = (rng() < 0.5 ? -1 : 1) * (0.12 + 0.16 * rng());
  k.waveK = 2.4 + 1.8 * rng();
  k.waveAmp = 0.10 + 0.10 * rng();
  k.bend = 0.35 + 0.45 * rng();
  k.S = 0; k.Se = 0; k.arr = 0; k.arr0 = 0; k.feat = 0;
  // natural depth plane (-0.55 distant misty flocks .. +0.55 crisp near flocks): larger/lower flocks read closer
  k.zBase = clamp(0.45 * Math.sqrt(k.size / maxSize) - 0.30 * nAgent[c] + (rng() - 0.5) * 0.45, -0.58, 0.58);
  // the arrangement: where an agent has asked the flock to fly (hx, hy is its place on the axes)
  k.hx = k.cx; k.hy = k.cy; k.mass = 1; k.dim = 1; k.gild = 0; k.scale = 1; k.dcx = 0; k.dcy = 0; k.by = null;
}
function flockCenter(k, t) {
  const sd = k.seed;
  const wx = Math.sin(t * 0.051 + sd * 6.2832) + 0.5 * Math.sin(t * 0.117 + sd * 17.0);
  const wy = Math.sin(t * 0.043 + sd * 3.1) + 0.5 * Math.sin(t * 0.093 + sd * 11.0);
  const lean = k.leanAmt * (0.5 - 0.5 * Math.cos(t * k.leanFreq + sd * 5.0));
  return [k.cx + wx * k.wander * k.r + k.lx * lean, k.cy + wy * k.wander * k.r + k.ly * lean];
}

// ------------------------------------------------------------------------------------------------
// Edge levels and bundles
const eLevel = new Uint8Array(E);
const rb = new Map(), fb = new Map(), supposed = new Map();   // supposed: how many of them are an agent's
for (let e = 0; e < E; e++) {
  const a = T.edges[e * 2], b = T.edges[e * 2 + 1];
  const ca = T.nodeCluster[a], cb = T.nodeCluster[b], ra = roostOf[a], rbb = roostOf[b];
  if (ca !== cb) { eLevel[e] = 2; const key = Math.min(ca, cb) * 4096 + Math.max(ca, cb); fb.set(key, (fb.get(key) || 0) + 1); if (T.edgeProvenance[e] > 1) supposed.set('f' + key, (supposed.get('f' + key) || 0) + 1); }
  else if (ra !== rbb) { eLevel[e] = 1; const key = Math.min(ra, rbb) * 65536 + Math.max(ra, rbb); rb.set(key, (rb.get(key) || 0) + 1); if (T.edgeProvenance[e] > 1) supposed.set('r' + key, (supposed.get('r' + key) || 0) + 1); }
  else eLevel[e] = 0;
}
// each flock's three strongest ties: these get a band (and, in flight, a stream of birds)
const pairKeys = new Set();
for (let c = 0; c < C; c++) {
  const ds = []; for (let d = 0; d < C; d++) if (d !== c && W2[c * C + d] > 0) ds.push([d, W2[c * C + d]]);
  ds.sort((a, b) => b[1] - a[1]);
  for (const [d] of ds.slice(0, 3)) pairKeys.add(Math.min(c, d) * 4096 + Math.max(c, d));
}
const bundles = [];
for (const [key, n] of rb) { const a = roosts[Math.floor(key / 65536)], b = roosts[key % 65536]; bundles.push({ key: 'r' + key, ax: a.cx, ay: a.cy, bx: b.cx, by: b.cy, n, ra: a.R, rb: b.R, level: 0, ca: a.c, cb: b.c, agent: +(2 * (supposed.get('r' + key) || 0) > n) }); }
const flockBundles = [];
for (const [key, n] of fb) { if (!pairKeys.has(key)) continue; const a = cl[Math.floor(key / 4096)], b = cl[key % 4096]; const B = { key: 'f' + key, ax: a.cx, ay: a.cy, bx: b.cx, by: b.cy, n, ra: a.R, rb: b.R, level: 1, ca: a.c, cb: b.c, agent: +(2 * (supposed.get('f' + key) || 0) > n) }; bundles.push(B); flockBundles.push(B); }
flockBundles.sort((a, b) => b.n - a.n);
const NBUN = bundles.length;

// ------------------------------------------------------------------------------------------------
// Particles: [0,N) real nodes, then K followers per node, then the crossing birds: for each flock's
// three strongest ties, one bird per real relation between the two flocks (sampled evenly if over
// budget), flying from the relation's source bird to its target bird.
// followers give a flock its mass: about 110,000 of them in all, so a flock reads as a body at far
const MASS_BUDGET = qn('mass', 110000);
const K = N > 0 ? clamp(Math.round(MASS_BUDGET / N), 2, 22) : 0;
// When only a few books fill the whole sky, each flock spans far more screen area at far view;
// scale small-flock mass so 1–4 book archives still read as living starling clouds instead of sparse dust.
const fewBoost = C > 0 && C < 10 ? clamp(14 / Math.max(C, 1.6), 1, 8.0) : 1;
const kCap = Math.round(260 * fewBoost * (fewBoost > 1 ? 2.2 : 1));
const kCluster = cst.map((s) => {
  if (!s.size) return K;
  const targetMass = Math.max(s.size * (K + 1), Math.round((480 + 180 * Math.sqrt(s.size)) * fewBoost));
  return clamp(Math.round(targetMass / s.size) - 1, K, kCap);
});
let plannedFollowers = 0;
for (let c = 0; c < C; c++) plannedFollowers += cst[c].size * kCluster[c];
if (plannedFollowers > MASS_BUDGET && plannedFollowers > 0) {
  const down = MASS_BUDGET / plannedFollowers;
  for (let c = 0; c < C; c++) kCluster[c] = Math.max(K, Math.floor(kCluster[c] * down));
}
// every pair of flocks with at least a few relations can carry a stream; only each flock's three
// strongest ties fly by default, the rest wait for an agent to send them
const allPairKeys = [];
for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) if (W2[a * C + b] >= 4 || pairKeys.has(a * 4096 + b)) allPairKeys.push(a * 4096 + b);
const pairs = allPairKeys.map((key) => ({ a: Math.floor(key / 4096), b: key % 4096, edges: [], dflt: pairKeys.has(key) }));
const pairIdx = new Map(pairs.map((p, k) => [p.a * 4096 + p.b, k]));
for (let e = 0; e < E; e++) {
  const ca = T.nodeCluster[T.edges[e * 2]], cb = T.nodeCluster[T.edges[e * 2 + 1]];
  if (ca === cb) continue;
  const k = pairIdx.get(Math.min(ca, cb) * 4096 + Math.max(ca, cb));
  if (k !== undefined) pairs[k].edges.push(e);
}
const STREAM_BUDGET = 16000;
const streamTotal = pairs.reduce((s, p) => s + p.edges.length, 0);
const streamRate = Math.min(1, STREAM_BUDGET / Math.max(1, streamTotal));
let SB = 0;
// each relation lends the stream between its two flocks the same number of birds, so the
// stream is as dense as the tie is strong, and reads as one continuous wisp rather than a dotted line
const SKEIN = clamp(Math.floor(STREAM_BUDGET / Math.max(1, streamTotal)), 1, streamTotal < 200 ? 18 : 7);
for (const p of pairs) { p.fly = p.edges.filter(() => streamRate >= 1 || rng() < streamRate); SB += p.fly.length * SKEIN; }
const NP = pairs.length;
let totalFollowers = 0;
for (let i = 0; i < N; i++) totalFollowers += kCluster[T.nodeCluster[i]];
const P = N + totalFollowers + SB;
const TEXW = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, P))));
const NTEXW = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, N))));
const homeD = new Float32Array(TEXW * TEXW * 4), metaD = new Float32Array(TEXW * TEXW * 4), meta2D = new Float32Array(TEXW * TEXW * 4), state0 = new Float32Array(TEXW * TEXW * 4);
const shapeOfType = (t) => { const n = TYPES[t]; return n === 'hypothesis' || n === 'discovery' ? 2 : (n === 'work' || n === 'author' || n === 'motif') ? 1 : 0; };
const radRank = new Float32Array(N), angRank = new Float32Array(N);
for (let c = 0; c < C; c++) {
  const k = cl[c], m = members[c].slice().sort((a, b) => Math.hypot(homeX[a] - k.cx, homeY[a] - k.cy) - Math.hypot(homeX[b] - k.cx, homeY[b] - k.cy));
  m.forEach((i, r) => (radRank[i] = (r + 0.5) / m.length));
  m.sort((a, b) => Math.atan2(homeY[a] - k.cy, homeX[a] - k.cx) - Math.atan2(homeY[b] - k.cy, homeX[b] - k.cx));
  m.forEach((i, r) => (angRank[i] = (r + 0.5) / m.length));
}
const uvX = new Float32Array(N), uvY = new Float32Array(N), stag = new Float32Array(N), delay = new Float32Array(N);
const ORIGIN = [EXT_W * 0.72, -EXT_H * 0.95];
function putOrigin(j) { state0[j * 4] = ORIGIN[0] + (rng() - 0.5) * 1400; state0[j * 4 + 1] = ORIGIN[1] + (rng() - 0.5) * 700; }
for (let i = 0; i < N; i++) {
  const c = T.nodeCluster[i], k = cl[c];
  let u = (homeX[i] - k.cx) / k.r, v = (homeY[i] - k.cy) / k.r;
  // in flight the roosts keep their bearing in the flock but the gaps between them close up
  // (bearing and distance from the centre are each replaced by their rank: an even disc, same order)
  const r2 = 0.975 * Math.sqrt(radRank[i]), th = angRank[i] * 6.2831853;
  u = r2 * Math.cos(th); v = r2 * Math.sin(th);
  uvX[i] = u; uvY[i] = v;
  const w = T.nodeWeight[i];
  stag[i] = 0.55 * (1 - w) + 0.45 * rng();
  delay[i] = 0.8 * ((u * k.dirx + v * k.diry) * 0.5 + 0.5) + 0.15 * rng();
  homeD.set([homeX[i], homeY[i], u, v], i * 4);
  metaD.set([c, 0, i, rng() * 100], i * 4);
  meta2D.set([stag[i], delay[i], w, T.nodeProvenance[i] + 8 * shapeOfType(T.nodeType[i]) + (isReal(i) ? 64 : 0)], i * 4);
  putOrigin(i);
}
let j = N;
for (let i = 0; i < N; i++) {
  const c = T.nodeCluster[i], kf = kCluster[c];
  for (let f = 0; f < kf; f++, j++) {
    const fr = 0.985 * Math.pow(rng(), 0.55), fth = rng() * 6.2831853;            // an even body, a little denser at the core
    homeD.set([homeX[i] + gauss() * 4, homeY[i] + gauss() * 4, fr * Math.cos(fth), fr * Math.sin(fth)], j * 4);
    metaD.set([c, 1, i, rng() * 100], j * 4);
    meta2D.set([Math.min(1, stag[i] + 0.06), delay[i] + 0.05 + 0.22 * rng(), T.nodeWeight[i], 0], j * 4);
    putOrigin(j);
  }
}
const pairD = new Float32Array(Math.max(1, NP) * 3 * 4), crossing = [];   // crossing: the relation each of the last birds is
pairs.forEach((p, k) => {
  const L = Math.hypot(cl[p.a].cx - cl[p.b].cx, cl[p.a].cy - cl[p.b].cy);
  pairD.set([p.a, p.b, 1 / (4.5 + L / 240), rng()], k * 4);
  pairD.set([34 + 26 * rng(), rng() < 0.5 ? -1 : 1, 0.45 + 0.2 * rng(), 1.5 + 0.45 * Math.sqrt(p.edges.length)], (NP + k) * 4);
  p.on = p.dflt ? 1 : 0; p.onT = p.on; p.sent = 0; p.by = null;
  pairD.set([p.on, 0, 0, 0], (2 * NP + k) * 4);
  for (const e of p.fly) {
    const s = T.edges[e * 2], t = T.edges[e * 2 + 1];
    for (let q = 0; q < SKEIN; q++) {
      homeD.set([s, t, clamp(gauss() * 0.5, -1, 1), T.edgeKind[e]], j * 4);
      metaD.set([T.nodeCluster[s], 2, k, rng() * 100], j * 4); crossing.push(e);
      meta2D.set([stag[s], 0, 0.3, rng()], j * 4);
      putOrigin(j); j++;
    }
  }
});

// ------------------------------------------------------------------------------------------------
// GPU resources
const F = gl.FLOAT, RGBA = gl.RGBA;
const tHome = texture(gl, TEXW, TEXW, gl.RGBA32F, RGBA, F, homeD);
const tMeta = texture(gl, TEXW, TEXW, gl.RGBA32F, RGBA, F, metaD);
const tMeta2 = texture(gl, TEXW, TEXW, gl.RGBA32F, RGBA, F, meta2D);
const tPair = texture(gl, Math.max(1, NP), 3, gl.RGBA32F, RGBA, F, pairD);
const CLU_H = Math.max(1, C);
const cluD = new Float32Array(8 * CLU_H * 4);
const tClu = texture(gl, 8, CLU_H, gl.RGBA32F, RGBA, F, cluD);
const tCame = texture(gl, TEXW, TEXW, gl.R32F, gl.RED, F, new Float32Array(TEXW * TEXW).fill(ALWAYS));
const focusD = new Uint8Array(NTEXW * NTEXW * 4);
const tFocus = texture(gl, NTEXW, NTEXW, gl.RGBA8, RGBA, gl.UNSIGNED_BYTE, focusD);
let st = [target(gl, TEXW, TEXW, gl.RGBA32F, RGBA, F), target(gl, TEXW, TEXW, gl.RGBA32F, RGBA, F)];
gl.bindTexture(gl.TEXTURE_2D, st[0].tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, TEXW, RGBA, F, state0);
gl.bindTexture(gl.TEXTURE_2D, st[1].tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, TEXW, RGBA, F, state0);

let { sim: pSim, flight: pFlight, bird: pBird, edge: pEdge, bundle: pBun, sky: pSky, composite: pComp } = await programs.ready();
if (hostGone()) { stopGraph(); return; }
/* What an agent composed (../../composed.js), worn instead of the dusk: the same birds, drawn by its formulas. */
let made = null, worn = null;
const plain = { pFlight, pBird, pEdge, pBun, pComp };
const change = wardrobe(gl, programs, { flight: [SH.TRI_VS, SH.FLIGHT_FS], bird: [SH.BIRD_VS, SH.BIRD_FS], edge: [SH.EDGE_VS, SH.EDGE_FS], bundle: [SH.BUNDLE_VS, SH.BUNDLE_FS], composite: [SH.TRI_VS, SH.COMPOSITE_FS] });
async function wear(composition) {
  const c = composition && wornAs('murmuration', composition), look = c ? letter(c) : null;
  const next = await change(c, c && facts(G, A.works, { kept: c.groups })); if (next === undefined) return false;
  made = look; worn = next; ({ pFlight, pBird, pEdge, pBun, pComp } = worn ? { pFlight: worn.flight, pBird: worn.bird, pEdge: worn.edge, pBun: worn.bundle, pComp: worn.composite } : plain);
  let style = document.getElementById('made'); if (!style) { style = document.createElement('style'); style.id = 'made'; document.head.append(style); }
  style.textContent = made ? made.css : ''; return true;
}
const skyAt = (sky, x, y, time = STILL, group = 0) => sky.value('colour', { x, y, time, high: clamp((y + 0.72) / 1.72, 0, 1), water: +(y < -0.72), hills: 0, near: Math.max(0, 1 - Math.hypot(x, y)), group });
// the water mirrors the sky and is darker the more it is looked down into, as the shader has it
const waterAt = (sky, x, below, time = STILL) => sky.value('colour', { x, y: -0.72 + below * 1.15, time, high: clamp(below * 1.15 / 1.72, 0, 1), water: 1, hills: 0, near: 0, group: 0 }).map((v) => v * 0.6);
/** What stands behind a name: soft, and firm where the sky alone would not let it be read. */
const halo = ({ halo: h, firm }, ...soft) => [...(firm ? [1, 1, 1, 2, 2, 3] : []), ...soft].map((px) => `0 0 ${px}px ${h}`).join(', ');
/** Names that can be read on this sky, and years that can be read on this water: now, and whenever else it changes. */
function letter({ parts }) {
  const sky = parts.sky, when = moments(sky, REDUCED);
  const l = lettering(when.flatMap((t) => spots(60).map(([x, y], i) => skyAt(sky, x, 0.15 + y * 0.8, t, i % Math.max(1, C))))), glow = halo(l, 2, 7, 16);
  const w = lettering(when.flatMap((t) => spots(24).map(([x, y]) => waterAt(sky, x, 0.08 + y * 0.05, t)))), shine = halo(w, 3, 9);
  const dusk = [0.24, 0.15].map((most) => shade(waterAt(sky, 0, 0.3), most));   // the water near you, where the lanterns lie
  const ties = tiesOf({ parts }, l.dark ? [0.62, 0.62, 0.6] : [0.05, 0.05, 0.06], l.dark ? 0.5 : 0.55);
  const css = `body .cap i, body .cap.on-dark i { color: ${l.ink}; -webkit-text-stroke-color: ${l.halo}b0; text-shadow: ${glow}; } body .cap b, body .cap.on-dark b, body .bnum { color: ${l.soft}; text-shadow: ${glow}; -webkit-text-stroke-color: ${l.halo}b0; }
    ${l.firm ? `body .cap i, body .cap.on-dark i, body .cap b, body .cap.on-dark b, body .lab { -webkit-text-stroke: 3px ${l.halo} !important; paint-order: stroke fill; }` : ''}
    body .lab { color: ${l.ink}; -webkit-text-stroke-color: ${l.halo}d8; text-shadow: ${glow}; } .lead { background: ${l.ink}; }
    body #years, body #years *, body #rulernote, body #rulernote * { color: ${w.ink} !important; text-shadow: ${shine} !important; } body #years > span::before { background: ${w.ink} !important; opacity: .7; }
    ${w.firm ? `body #years, body #years *, body #rulernote, body #rulernote * { -webkit-text-stroke: 3px ${w.halo} !important; paint-order: stroke fill; }` : ''}`;
  return { parts, letters: l, dusk, ties, css };
}

const triVAO = gl.createVertexArray();
const birdVAO = gl.createVertexArray();
gl.bindVertexArray(birdVAO);
// Two triangles for every bird, and not one square drawn so many times: some graphics cards are slow at many small copies.
{
  const corners = new Uint32Array(P * 6);
  for (let i = 0, k = 0; i < P; i++) for (const c of [0, 1, 2, 2, 1, 3]) corners[k++] = i * 4 + c;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, corners, gl.STATIC_DRAW);
}
// What is worked out of every bird for a picture: FLIGHT_FS in shaders.js.
const workedOut = [0, 1, 2, 3].map(() => texture(gl, TEXW, TEXW, gl.RGBA32F, RGBA, F, null)), working = gl.createFramebuffer();
gl.bindFramebuffer(gl.FRAMEBUFFER, working);
workedOut.forEach((t, k) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, t, 0));
gl.drawBuffers(workedOut.map((_, k) => gl.COLOR_ATTACHMENT0 + k)); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
// Every tie is a curve of so many pieces. A slow computer takes fewer while the camera travels, as it takes fewer pixels.
// All of them lie in one buffer, one after the other.
const strips = [48, 16, 8].map((pieces, i, all) => ({ pieces, first: all.slice(0, i).reduce((sum, n) => sum + (n + 1) * 2, 0), points: (pieces + 1) * 2 }));
const strip = () => strips[grain === 1 ? 0 : grain > 0.6 ? 1 : 2];
const ts = new Float32Array(strips.flatMap(({ pieces }) => Array.from({ length: pieces + 1 }, (_, s) => [s / pieces, -1, s / pieces, 1]).flat()));
const tsBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, tsBuf); gl.bufferData(gl.ARRAY_BUFFER, ts, gl.STATIC_DRAW);
const edgeVAO = gl.createVertexArray();
gl.bindVertexArray(edgeVAO);
gl.bindBuffer(gl.ARRAY_BUFFER, tsBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, F, false, 0, 0);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, E > 0 ? T.edges : new Uint32Array(2), gl.STATIC_DRAW);
gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(1, 1);
const estyle = new Float32Array(Math.max(1, E) * 4);
for (let e = 0; e < E; e++) estyle.set([T.edgeKind[e], T.edgeProvenance[e], T.edgeConfidence[e], eLevel[e]], e * 4);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, estyle, gl.STATIC_DRAW);
gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, F, false, 0, 0); gl.vertexAttribDivisor(2, 1);
const espoke = new Float32Array(Math.max(1, E));
for (let e = 0; e < E; e++) espoke[e] = clamp(4.5 / Math.sqrt(Math.max(T.nodeDegree[T.edges[e * 2]], T.nodeDegree[T.edges[e * 2 + 1]])), 0.18, 1);   // a hub's spokes are drawn finer
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, espoke, gl.STATIC_DRAW);
gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, F, false, 0, 0); gl.vertexAttribDivisor(3, 1);
const eselD = new Float32Array(Math.max(1, E));
const eselBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, eselBuf); gl.bufferData(gl.ARRAY_BUFFER, eselD, gl.DYNAMIC_DRAW);
gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, F, false, 0, 0); gl.vertexAttribDivisor(4, 1);
const ecameBuf = gl.createBuffer();   // when each relation came (../../came.js)
gl.bindBuffer(gl.ARRAY_BUFFER, ecameBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Math.max(1, E)).fill(ALWAYS), gl.DYNAMIC_DRAW);
gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, F, false, 0, 0); gl.vertexAttribDivisor(5, 1);
const bunVAO = gl.createVertexArray();
gl.bindVertexArray(bunVAO);
gl.bindBuffer(gl.ARRAY_BUFFER, tsBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, F, false, 0, 0);
const bAB = new Float32Array(Math.max(1, NBUN) * 4), bInfo = new Float32Array(Math.max(1, NBUN) * 4), bClu = new Float32Array(Math.max(1, NBUN) * 4);
const mostTies = [0, 1].map((level) => bundles.reduce((n, b) => (b.level === level ? Math.max(n, b.n) : n), 1));
bundles.forEach((b, k) => { bAB.set([b.ax, b.ay, b.bx, b.by], k * 4); bInfo.set([b.n, b.ra, b.rb, b.level], k * 4); bClu.set([b.ca, b.cb, strength(b.n, mostTies[b.level]), b.agent], k * 4); });
const bInfoBuf = gl.createBuffer();
for (const [loc, data, n] of [[1, bAB, 4], [2, bInfo, 4], [3, bClu, 4]]) {
  gl.bindBuffer(gl.ARRAY_BUFFER, loc === 2 ? bInfoBuf : gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, F, false, 0, 0); gl.vertexAttribDivisor(loc, 1);
}
gl.bindVertexArray(null);

let W = 0, H = 0, DPR = 1, uiScale = 1, vpScale = 1, absT = null, skyT = null, initDone = false;
const finest = () => Math.min(window.devicePixelRatio || 1, 2);
let grain = 1;   // fewer pixels, and ties of fewer pieces, while it moves, where a computer needs that (../../pace.js)
function pixels() {
  DPR = finest() * grain; canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  for (const t of [absT, skyT]) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
  absT = target(gl, canvas.width, canvas.height, gl.RGBA16F, RGBA, gl.HALF_FLOAT, gl.LINEAR, !!absT);
  skyT = target(gl, Math.ceil(canvas.width / 3), Math.ceil(canvas.height / 3), gl.RGBA16F, RGBA, gl.HALF_FLOAT, gl.LINEAR, true);
  skyDirty = true;
}
function resize() {
  if (window.innerWidth <= 0 || window.innerHeight <= 0) return;
  const prevFit = fitZoom;
  W = window.innerWidth; H = window.innerHeight;
  uiScale = clamp(Math.min(W / 1440, H / 900), 0.86, 1.38);
  vpScale = clamp(Math.sqrt((W * H) / (1600 * 1000)), 0.82, 1.50);
  document.documentElement.style.setProperty('--ui-scale', uiScale.toFixed(3));
  pixels();
  computeFit();
  if (initDone) {
    if (!cam.fly && prevFit > 0 && Math.abs(cam.zoom - prevFit) / prevFit < 0.04) {
      cam.x = FIT_X; cam.y = FIT_Y; cam.zoom = fitZoom; cam.logZ = cam.targetLogZ = Math.log(fitZoom);
    }
    lw.fill(0); lh.fill(0); lwDom.fill(0);
    for (const f of fst) { f.cw = 0; f.gen = -1; }
    drawLegend();
  }
  chromeDirty = true;
}
let skyDirty = true, fitZoom = 0.4, chromeDirty = true, FIT_X = 0, FIT_Y = 0, fitBounds = [-1, -1, 1, 1];
// The far view frames where the flocks actually fly (centre ± sheet, stretch, wander and lean), into the
// band of sky between the masthead and the shore, so no flock flies through the type or dips into the hills.
const FLIGHT_E = qn('fite', 0.86);
function computeFit() {
  if (!cl.length) { fitZoom = 0.5; FIT_X = 0; FIT_Y = 0; return; }
  const top = EMBEDQ ? Math.max(46, H * 0.068) : Math.max(68, Math.min(108, H * 0.078));
  const bot = Math.max(118, H * (mine.count ? 0.31 : 0.236));   // your notes want more water
  const side = mine.count > 0 && C <= 6 ? Math.max(128, W * 0.105) : (EMBEDQ ? Math.max(60, W * 0.055) : Math.max(42, W * 0.038));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of cl) {
    const e = k.r * k.fscale * FLIGHT_E * Math.sqrt(k.stretch) + k.wander * k.r * 1.05;
    const lx = k.lx * k.leanAmt, ly = k.ly * k.leanAmt;
    x0 = Math.min(x0, k.hx - e + Math.min(0, lx)); x1 = Math.max(x1, k.hx + e + Math.max(0, lx));
    y0 = Math.min(y0, k.hy - e + Math.min(0, ly)); y1 = Math.max(y1, k.hy + e + Math.max(0, ly));
  }
  const spanX = Math.max(C <= 2 ? 420 : 1, x1 - x0);
  const spanY = Math.max(C <= 2 ? 260 : 1, y1 - y0);
  fitBounds = [x0, y0, x1, y1];
  fitZoom = Math.min(Math.max(40, W - 2 * side) / spanX, Math.max(24, H - top - bot) / spanY);   // however low the window is
  FIT_X = (x0 + x1) / 2; FIT_Y = (y0 + y1) / 2 + (top - bot) / (2 * fitZoom);
}
resize();

// ------------------------------------------------------------------------------------------------
// State
const cam = { x: 0, y: 0, zoom: fitZoom, logZ: Math.log(fitZoom), targetLogZ: Math.log(fitZoom), vx: 0, vy: 0, anchor: null, dragging: false, fly: null, keys: new Set(), turns: 0, returns: false };
const ui = { deco: DECOQ, flat: DECOQ ? 0 : 1, hold: false, hud: false, legend: false, ambient: false, chrome: HUDQ, hoverC: -1, hoverCcand: -1, hoverCt: 0, hoverCleave: 0, hoverN: -1, sel: -1, search: false, page: -1 };
let simTime = 0, wallTime = 0, decoTime = 0, arrivalOn = true, ambClock = HOURQ * 60;
let sunBase = qn('sun', -2.2);
const SUN0 = qn('sun', -2.2), sunAz = qn('az', 16), EXPQ = qn('exp', 1);
// the weather: an agent may change it; the untouched sky is a layered twilight stratus over calm water
const WX0 = { cloud: qn('cloud', 0.54), haze: 0.30, wind: 0.24 };
// In a room at night it is the same evening, an hour later: the sun is gone, and what is left of its light lies low over the water.
// late: whether the room is dark; hour: how far the evening has come. A composition keeps the dusk it was painted in.
const LATE = -6.8;
let late = Q.get('theme') === 'night' && !Q.has('sun');
const hourNow = () => (late && !made ? 1 : 0), moodNow = () => (hourNow() ? 'gloaming' : 'dusk');
let hour = hourNow();
const FIRST = MOODS[moodNow()];
const WX = { ...WX0, sunAdj: 0, ember: 0, ...FIRST, top: FIRST.top.slice(), low: FIRST.low.slice(), warm: FIRST.warm.slice(), deep: FIRST.deep.slice(), glintCol: FIRST.glintCol.slice() };
let sunEl = mix(SUN0, LATE, hour), night = 0;
const dark = () => Math.min(1, night / smooth(-5.0, -9.0, LATE));   // how much of that evening is in the sky, whoever set the sun
const glow = () => (ui.deco ? dark() : 0);   // how far the lights on the water carry: there is no evening on plain paper

const relZ = () => cam.zoom / fitZoom;
const toWorld = (px, py) => [cam.x + (px - W / 2) / cam.zoom, cam.y - (py - H / 2) / cam.zoom];
const toScreen = (x, y) => [W / 2 + (x - cam.x) * cam.zoom, H / 2 - (y - cam.y) * cam.zoom];
const VIEW = { far: () => fitZoom, mid: () => fitZoom * 3.6, near: () => fitZoom * 10.5 };
const ZMIN = () => fitZoom * (HOSTED ? 0.35 : 0.92), ZMAX = () => VIEW.near() * 1.15;

// ------------------------------------------------------------------------------------------------
// Focus (hover / selection): r = emphasis (128 neutral), g = pin (neighbours peel off and land).
// A focused bird shows at most FOCUS_MAX relations, chosen round-robin across (kind, destination
// flock) so every sort of tie is represented; the rest are listed, not drawn.
const FOCUS_MAX = 40;
const fTargetR = new Uint8Array(N).fill(128), fTargetG = new Uint8Array(N);
const fShownR = new Float32Array(N).fill(128), fShownG = new Float32Array(N);
let focusNode = -1, focusDirty = true, focusOn = 0, focusInfo = null, linkEdge = -1, litSet = null, pinSettleT = 0, lastFree = null;
const hasAlone = () => linkEdge >= 0 || !!litSet;   // an empty set too: then none of the books stands out
const focusActive = () => focusNode >= 0 || hasAlone();
function relationsOf(i) {
  const groups = new Map();
  for (let k = adjOff[i]; k < adjOff[i + 1]; k++) {
    const e = adjEd[k], jn = adjNb[k];
    const key = KINDS[T.edgeKind[e]] + '|' + T.nodeCluster[jn];
    if (!groups.has(key)) groups.set(key, { kind: KINDS[T.edgeKind[e]], c: T.nodeCluster[jn], items: [] });
    groups.get(key).items.push({ e, j: jn, out: T.edges[e * 2] === i });
  }
  const gs = [...groups.values()];
  const score = (it) => (isReal(it.j) ? 4 : 0) + (provOf(it.j) === 'human' ? 1 : 0) + T.nodeWeight[it.j];
  for (const g of gs) g.items.sort((a, b) => score(b) - score(a));
  const pri = (g) => (g.kind === 'bridges' ? 3 : g.c !== T.nodeCluster[i] ? 2 : g.kind === 'annotates' || g.kind === 'inferred' ? 1 : 0);
  gs.sort((a, b) => (pri(b) - pri(a)) || (b.items.length - a.items.length) || (a.c === T.nodeCluster[i] ? -1 : 1));
  const drawn = new Set();
  for (let round = 0; drawn.size < FOCUS_MAX; round++) {
    let any = false;
    for (const g of gs) { if (round < g.items.length && drawn.size < FOCUS_MAX) { drawn.add(g.items[round].e); any = true; } }
    if (!any) break;
  }
  for (const g of gs) g.drawn = g.items.filter((it) => drawn.has(it.e));
  return { groups: gs, drawn, total: adjOff[i + 1] - adjOff[i] };
}
function syncFocus() {
  eselD.fill(0);
  if (linkEdge >= 0) {
    focusNode = -1; focusInfo = null; eselD[linkEdge] = 2; fTargetR.fill(20); fTargetG.fill(0);
    const a = T.edges[linkEdge * 2], b = T.edges[linkEdge * 2 + 1]; fTargetR[a] = fTargetR[b] = fTargetG[a] = fTargetG[b] = 255; pinSettleT = REDUCED ? 0 : 1.4;
  } else if (ui.sel >= 0 || (!hasAlone() && ui.hoverN >= 0)) {
    const i = ui.sel >= 0 ? ui.sel : ui.hoverN; focusNode = i; focusInfo = relationsOf(i); fTargetR.fill(20); fTargetG.fill(0);
    for (const g of focusInfo.groups) for (const it of g.items) fTargetR[it.j] = 90;
    for (const e of focusInfo.drawn) { eselD[e] = 1; const jn = T.edges[e * 2] === i ? T.edges[e * 2 + 1] : T.edges[e * 2]; fTargetR[jn] = 220; fTargetG[jn] = 255; }
    fTargetR[i] = fTargetG[i] = 255; pinSettleT = REDUCED ? 0 : 1.4;
  } else if (litSet) {
    focusNode = -1; focusInfo = null; fTargetR.fill(20); fTargetG.fill(0);
    for (const j of litSet) { fTargetR[j] = 235; fTargetG[j] = 255; } pinSettleT = REDUCED ? 0 : 1.4;
  } else { focusNode = -1; focusInfo = null; fTargetR.fill(128); fTargetG.fill(0); }
  if (E > 0) { gl.bindBuffer(gl.ARRAY_BUFFER, eselBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, eselD); }
  focusDirty = true; labelClock = 1;
}
function setFocus(i) { if (hasAlone() || i !== focusNode) syncFocus(); }
let called = false; // some birds have come down for what you chose, though their flock flies
function updateFocus(dt) {
  if (!focusDirty) return;
  if (!N) { focusDirty = false; return; }
  const kr = REDUCED ? 1 : 1 - Math.exp(-dt / 0.15), kg = REDUCED ? 1 : dt / (HOSTED ? 0.32 : 0.9);    // pins ramp linearly so they reach exactly 1
  let moving = false;
  called = false;
  for (let i = 0; i < N; i++) {
    const dr = fTargetR[i] - fShownR[i];
    if (Math.abs(dr) > 0.5) { fShownR[i] += dr * kr; moving = true; } else fShownR[i] = fTargetR[i];
    const dg = fTargetG[i] - fShownG[i];
    if (dg !== 0) { fShownG[i] = dg > 0 ? Math.min(fTargetG[i], fShownG[i] + 255 * kg) : Math.max(fTargetG[i], fShownG[i] - 255 * kg * 1.5); moving = true; }
    focusD[i * 4] = fShownR[i]; focusD[i * 4 + 1] = fShownG[i]; called ||= fShownG[i] > 0;
  }
  gl.bindTexture(gl.TEXTURE_2D, tFocus);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NTEXW, NTEXW, RGBA, gl.UNSIGNED_BYTE, focusD);
  focusDirty = moving;
  if (!moving) labelClock = 1;
}

// ------------------------------------------------------------------------------------------------
// Looking back (../../came.js): what came on a day flies in on it, and a flock is as large as what was there of it.
const came = createCame(G, { wake: () => { sched?.wake(); } });
const isThere = (i) => !came.on || came.there(i) >= 0.5;
const past = { version: 0, at: EVER, first: new Float32Array(C).fill(ALWAYS), things: null, bands: null, stir: 0 };   // stir: how long the birds are still finding their places
const begun = (c) => (came.on ? clamp((came.at - past.first[c]) / 0.35, 0, 1) : 1);
const relations = (b) => (came.on && past.bands ? came.upTo(past.bands[b.key]) : b.n);
for (const k of cl) k.body = k.bodyGoal = k.shown = k.gathered = 1;
function lookBack(dt) {
  past.stir = Math.max(0, past.stir - dt);
  if (past.version === came.version && past.at === came.at) return;
  if (past.version !== came.version) {
    past.version = came.version;
    const birds = new Float32Array(TEXW * TEXW).fill(ALWAYS);
    for (let i = 0; i < N + totalFollowers; i++) birds[i] = came.things[metaD[i * 4 + 2]];
    crossing.forEach((e, k) => { birds[N + totalFollowers + k] = came.ties[e]; });
    gl.bindTexture(gl.TEXTURE_2D, tCame); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, TEXW, gl.RED, F, birds);
    gl.bindBuffer(gl.ARRAY_BUFFER, ecameBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, came.ties);
    past.things = members.map((m) => came.list(m)); past.things.forEach((l, c) => { past.first[c] = l.length ? l[0] : EVER; });
    past.bands = Object.fromEntries(bundles.map((b) => [b.key, []]));
    for (let e = 0; e < E; e++) {
      const a = T.edges[e * 2], b = T.edges[e * 2 + 1], ca = T.nodeCluster[a], cb = T.nodeCluster[b], ra = roostOf[a], rbb = roostOf[b];
      if (eLevel[e]) past.bands[eLevel[e] === 2 ? 'f' + (Math.min(ca, cb) * 4096 + Math.max(ca, cb)) : 'r' + (Math.min(ra, rbb) * 65536 + Math.max(ra, rbb))]?.push(e);
    }
    for (const key in past.bands) past.bands[key] = came.tieList(past.bands[key]);
  }
  past.at = came.at; past.stir = 1.4;
  for (const k of cl) k.bodyGoal = came.on ? clamp(Math.sqrt(came.upTo(past.things[k.c]) / Math.max(1, k.size)), 0.34, 1) : 1;
  bundles.forEach((b, k) => { bInfo[k * 4] = relations(b); }); gl.bindBuffer(gl.ARRAY_BUFFER, bInfoBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, bInfo);
  rbDirty = true; labelClock = 1;
}

// ------------------------------------------------------------------------------------------------
// Settle controller: per flock, linear ramp (so it reaches exactly 1), eased in the shader.
const LAND_T = 2.4, LIFT_T = 1.6;
let ambSettleC = -1, searchFocusC = -1, searchFocusT = 0;
function settleTargets() {
  const zs = smooth(2.0, 3.1, relZ());
  for (const k of cl) {
    let t = 0;
    if (!ui.deco || ui.hold) t = 1;
    if (!ui.ambient) t = Math.max(t, zs);
    if ((!hasAlone() && k.c === ui.hoverC) || k.c === ambSettleC || k.c === searchFocusC || k.aLand) t = 1;
    if (ui.sel >= 0 && T.nodeCluster[ui.sel] === k.c) t = 1;
    if (ui.page >= 0 && T.nodeCluster[ui.page] === k.c) t = 1;
    k.Starget = t;
  }
}
let settleBusy = false;
function updateSettle(dt) {
  if (searchFocusT > 0) { searchFocusT -= dt; if (searchFocusT <= 0) searchFocusC = -1; }
  settleTargets();
  const rz = relZ();
  // when zooming out briskly to far view, unfurl flocks quickly so they never linger as stamped rosettes;
  // when zooming in briskly, land crisply so roost labels appear promptly
  const liftT = rz < 1.55 ? 0.36 : rz < 2.1 ? 0.65 : LIFT_T;
  const landT = HOSTED && (ui.sel >= 0 || rz > 2.4) ? 0.55 : searchFocusC >= 0 ? 1.05 : rz > 2.4 ? 1.25 : LAND_T;
  const sDt = HOSTED && dt >= 0.049 ? 0.22 : dt;
  let busy = searchFocusT > 0;
  for (const k of cl) {
    if (REDUCED) k.S = k.Starget;
    else if (k.S < k.Starget) { k.S = Math.min(k.Starget, k.S + sDt / landT); busy = true; }
    else if (k.S > k.Starget) { k.S = Math.max(k.Starget, k.S - sDt / liftT); busy = true; }
    k.Se = k.S;
    if (k.body !== k.bodyGoal) { k.body = REDUCED || Math.abs(k.bodyGoal - k.body) < 0.004 ? k.bodyGoal : k.body + (k.bodyGoal - k.body) * (1 - Math.exp(-dt / 0.35)); busy = true; }
    const ft = (k.c === ui.hoverC || k.c === ambSettleC || k.c === searchFocusC || (ui.sel >= 0 && T.nodeCluster[ui.sel] === k.c)) ? 1 : 0;
    if (REDUCED || Math.abs(ft - k.feat) < 0.005) k.feat = ft;
    else { k.feat += (ft - k.feat) * (1 - Math.exp(-dt / 0.6)); busy = true; }
    if (arrivalOn && !REDUCED) { k.arr = smooth(k.arr0, k.arr0 + 2.1, simTime); if (k.arr < 0.999) busy = true; }
    else k.arr = 1;
  }
  settleBusy = busy;
}
function uploadClusters() {
  if (!C) return;
  for (const k of cl) {
    k.shown = begun(k.c); k.gathered = !came.on || REDUCED ? 1 : k.shown < 0.5 ? 0 : k.gathered + (lastDt || 0);   // seconds since the first of it came
    const zDepth = clamp(k.zBase + (k.scale - 1) * 1.15 - (1 - k.dim) * 0.95, -1, 1);
    cluD.set([k.cx, k.cy, k.r * k.scale, k.seed, k.period, k.turnFrac, k.wander, k.fscale * k.body, k.lx, k.ly, k.leanAmt, k.leanFreq, k.circ, k.waveK, k.waveAmp, k.bend,
      k.dirx, k.diry, k.stretch, zDepth, k.mass, k.dim, k.gild, k.scale, k.dcx, k.dcy, 0, 0, k.Se, k.arr, k.feat, k.shown], k.c * 32);
    k.dcx = k.dcy = 0;
  }
  gl.bindTexture(gl.TEXTURE_2D, tClu);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 8, C, RGBA, F, cluD);
}
// arrival: flocks nearest the lower right (where they come in from) arrive first
if (C > 0) {
  const ord = cl.map((k) => k.c).sort((a, b) => Math.hypot(cl[a].cx - ORIGIN[0], cl[a].cy - ORIGIN[1]) - Math.hypot(cl[b].cx - ORIGIN[0], cl[b].cy - ORIGIN[1]));
  ord.forEach((c, r) => { cl[c].arr0 = 0.8 * r / C; });
}

// ------------------------------------------------------------------------------------------------
// Simulation
const SIM_DT = 1 / 120;
const TEMPO = { v: 1 };                       // the arrangement's tempo: how fast the flocks' figures unfold
let simAcc = 0;
function simStep(carry = 0, stepDt = SIM_DT) {
  if (!P) return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, st[1].fbo);
  gl.viewport(0, 0, TEXW, TEXW);
  gl.disable(gl.BLEND);
  gl.useProgram(pSim.p);
  bindCommon(pSim, st[0].tex);
  gl.uniform1i(pSim.u.uP, P);
  gl.uniform1f(pSim.u.uTime, simTime);
  gl.uniform1f(pSim.u.uDt, stepDt);
  gl.uniform1f(pSim.u.uDeco, ui.deco ? 1 : 0);
  gl.uniform1f(pSim.u.uCarry, carry);
  gl.uniform1f(pSim.u.uWind, ui.deco ? WX.wind : 0);
  gl.uniform2f(pSim.u.uOrigin, ORIGIN[0], ORIGIN[1]);
  gl.bindVertexArray(triVAO);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  st = [st[1], st[0]];
  simTime += stepDt * TEMPO.v;
  rbDirty = true;
}
function bindCommon(pg, stateTex) {
  if (pg.u.uState) bindTex(gl, 0, stateTex, pg.u.uState);
  if (pg.u.uHome) bindTex(gl, 1, tHome, pg.u.uHome);
  if (pg.u.uMeta) bindTex(gl, 2, tMeta, pg.u.uMeta);
  if (pg.u.uMeta2) bindTex(gl, 3, tMeta2, pg.u.uMeta2);
  if (pg.u.uClu) bindTex(gl, 4, tClu, pg.u.uClu);
  if (pg.u.uFocus) bindTex(gl, 5, tFocus, pg.u.uFocus);
  if (pg.u.uPair) bindTex(gl, 6, tPair, pg.u.uPair);
  if (pg.u.uCame) bindTex(gl, 10, tCame, pg.u.uCame);
  if (pg.u.uBack) gl.uniform1f(pg.u.uBack, came.at);
  if (pg.u.uTexW) gl.uniform1i(pg.u.uTexW, TEXW);
  if (pg.u.uNTexW) gl.uniform1i(pg.u.uNTexW, NTEXW);
}

// ------------------------------------------------------------------------------------------------
// Sky camera: the sky is at infinity; panning moves it a little, zoom is a gentle telephoto.
const deg = Math.PI / 180;
let skySun = [0, -0.04, -1], HORIZON_Y = 1e9;
let skyKey = '', skyCam = { fwd: [0, 0.3, -1], right: [1, 0, 0], up: [0, 1, 0], tanH: 0.35 };
function lookUp(x, y, rz) {
  const halfV = 19.5 * deg / Math.pow(rz, 0.3);
  const yN = clamp(y / (EXT_H * 0.5), -1.6, 1.6), xN = clamp(x / (EXT_W * 0.5), -1.6, 1.6);
  // at far the water and its far shore take the bottom sixth of the frame; looking up, the water goes
  const el = Math.max(((mine.count ? 10.2 : 13.3) + 9 * yN) * deg - (19.5 * deg - halfV) * 0.25, Math.atan((mine.count ? 0.46 : 0.54) * Math.tan(halfV)));
  const az = (xN * 9) * deg;
  const fwd = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
  let right = [-fwd[2], 0, fwd[0]]; const rl = Math.hypot(right[0], right[2]); right = [right[0] / rl, 0, right[2] / rl];
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  return { fwd, right, up, tanH: Math.tan(halfV), horizon: H / 2 * (1 + Math.tan(el) / Math.tan(halfV)), key: [halfV.toFixed(4), el.toFixed(4), az.toFixed(4), sunEl.toFixed(3), W, H].join() };
}
function renderSky() {
  const next = lookUp(cam.x, cam.y, relZ());
  if (next.key === skyKey && !skyDirty) return;
  skyKey = next.key; skyDirty = false;
  skyCam = next; HORIZON_Y = next.horizon;
  const { fwd, right, up, tanH } = next;
  const se = sunEl * deg, sa = sunAz * deg;
  const sun = [Math.cos(se) * Math.sin(sa), Math.sin(se), -Math.cos(se) * Math.cos(sa)];
  skySun = sun;
  gl.bindFramebuffer(gl.FRAMEBUFFER, skyT.fbo);
  gl.viewport(0, 0, skyT.w, skyT.h);
  gl.disable(gl.BLEND);
  gl.useProgram(pSky.p);
  gl.uniform3fv(pSky.u.uSun, sun); gl.uniform3fv(pSky.u.uFwd, fwd); gl.uniform3fv(pSky.u.uRight, right); gl.uniform3fv(pSky.u.uUp, up);
  gl.uniform1f(pSky.u.uTanH, tanH); gl.uniform1f(pSky.u.uAspect, W / H);
  gl.uniform1f(pSky.u.uExposure, exposureFor(sunEl));
  gl.bindVertexArray(triVAO);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
const WB = (Q.get('wb') || '0.93,1.07,1.0').split(',').map(Number);
// the camera's exposure follows the light down, but not all the way: the hour does get dark
function exposureFor(e) { return EXPQ * 12.0 * Math.exp(-(Math.max(e, -2.0) + 2.0) * 0.62 - Math.min(0, e + 2.0) * 0.36 + Math.min(0, e + 3.5) * 0.5); }
// the ambient hour: the sun sinks from just under the hills into night (−0.8° → −10° over 60 min)
function sunForHour(sec) { return -0.8 - 1.4 * (1 - Math.exp(-sec / 9)) - 7.8 * Math.pow(clamp(sec / 3600, 0, 1), 0.85); }

// ------------------------------------------------------------------------------------------------
// Frame
let frameCount = 0;
const gpuQ = { pending: [], last: 0 };
function render() {
  const zoomD = cam.zoom * DPR, z0D = fitZoom * DPR;
  renderSky();
  gl.bindFramebuffer(gl.FRAMEBUFFER, absT.fbo);
  gl.viewport(0, 0, absT.w, absT.h);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, made ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
  const rz = relZ();
  // A tie stands between birds that have landed (settleOf in shaders.js). While all of them fly there is none to draw, and
  // to find that out for each of many thousand ties takes a small graphics card longer than all the rest.
  const standing = called || cl.some((k) => k.Se > 0.5);
  // bundles: between landed roosts (mid) and landed flocks (far to mid); thinning as single relations take over
  gl.useProgram(pBun.p);
  bindTex(gl, 4, tClu, pBun.u.uClu);
  gl.uniform2f(pBun.u.uCenter, cam.x, cam.y); gl.uniform2f(pBun.u.uViewport, absT.w, absT.h);
  gl.uniform1f(pBun.u.uZoom, zoomD); gl.uniform1f(pBun.u.uDpr, DPR);
  gl.uniform1f(pBun.u.uG0, 0.42 * smooth(1.6, 2.6, rz) * (1 - 0.75 * smooth(6, 10, rz)));
  gl.uniform1f(pBun.u.uG1, 0.36 * (1 - 0.7 * smooth(2.6, 5, rz)));
  gl.uniform1f(pBun.u.uWScale, 0.11);
  if (pBun.u.uBack) gl.uniform1f(pBun.u.uBack, came.at);
  gl.uniform1f(pBun.u.uFocusOn, focusOn); if (made) gl.uniform4fv(pBun.u.uTies, made.ties);
  gl.bindVertexArray(bunVAO);
  const tie = strip();
  if (NBUN && standing) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, tie.first, tie.points, NBUN);
  // single relations
  gl.useProgram(pEdge.p);
  bindCommon(pEdge, st[0].tex);
  gl.uniform2f(pEdge.u.uCenter, cam.x, cam.y); gl.uniform2f(pEdge.u.uViewport, absT.w, absT.h);
  gl.uniform1f(pEdge.u.uZoom, zoomD); gl.uniform1f(pEdge.u.uDpr, DPR);
  gl.uniform1f(pEdge.u.uRoostG, 0.10 + 0.22 * smooth(2.5, 7, rz) + 0.1 * smooth(8, 14, rz));
  gl.uniform1f(pEdge.u.uNearG, 0.5 * smooth(5.5, 9, rz));
  gl.uniform1f(pEdge.u.uBridgeG, 0.9 * mix(0.3, 1, smooth(2, 5, rz)));
  gl.uniform1f(pEdge.u.uFocusOn, focusOn); if (made) gl.uniform4fv(pEdge.u.uTies, made.ties);
  gl.bindVertexArray(edgeVAO);
  if (E > 0 && standing) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, tie.first, tie.points, E);
  // birds
  gl.useProgram(pFlight.p);
  bindCommon(pFlight, st[0].tex);
  gl.uniform2f(pFlight.u.uCenter, cam.x, cam.y); gl.uniform2f(pFlight.u.uViewport, absT.w, absT.h);
  gl.uniform1f(pFlight.u.uZoom, zoomD); gl.uniform1f(pFlight.u.uZ0, z0D); gl.uniform1f(pFlight.u.uDpr, DPR);
  gl.uniform1f(pFlight.u.uTime, simTime); gl.uniform1f(pFlight.u.uDeco, ui.deco ? 1 : 0); gl.uniform1f(pFlight.u.uFocusOn, focusOn);
  gl.uniform1f(pFlight.u.uNight, ui.deco ? night : 0); gl.uniform1f(pFlight.u.uGlint, ui.deco ? WX.glint : 0);
  gl.uniform1f(pFlight.u.uWind, ui.deco ? WX.wind : 0); gl.uniform1f(pFlight.u.uVpScale, vpScale);
  gl.uniform1f(pFlight.u.uMist, ui.deco ? WX.mist : 0); gl.uniform1f(pFlight.u.uAurora, ui.deco ? WX.aurora : 0);
  gl.uniform1i(pFlight.u.uSel, linkEdge >= 0 ? T.edges[linkEdge * 2] : ui.sel);
  gl.uniform1i(pFlight.u.uSel2, linkEdge >= 0 ? T.edges[linkEdge * 2 + 1] : -1);
  gl.uniform1i(pFlight.u.uHov, hasAlone() ? -1 : ui.hoverN);
  if (made) dress(gl, worn, pFlight, decoTime, REDUCED, 9);
  // The birds that only give a flock its body are nine in ten. A slow computer draws every second of them while the camera
  // travels, and each weighs twice as much: the body stays as dark as it is. Not from near, where you see each of them.
  const each = grain < 0.7 && rz < 3 ? 2 : 1, body = Math.ceil(totalFollowers / each);
  gl.uniform4i(pFlight.u.uBody, N, body, each, totalFollowers - body);
  const birds = N + body + SB;
  if (P > 0) {
    gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, working); gl.viewport(0, 0, TEXW, Math.ceil(birds / TEXW));
    gl.bindVertexArray(triVAO); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, absT.fbo); gl.viewport(0, 0, absT.w, absT.h);
    gl.useProgram(pBird.p); gl.uniform1i(pBird.u.uTexW, TEXW); gl.uniform2f(pBird.u.uViewport, absT.w, absT.h); gl.uniform1f(pBird.u.uDpr, DPR);
    ['wAt', 'wSize', 'wInk', 'wLook'].forEach((name, k) => bindTex(gl, k, workedOut[k], pBird.u[name]));
    gl.bindVertexArray(birdVAO); gl.drawElements(gl.TRIANGLES, birds * 6, gl.UNSIGNED_INT, 0);
  }
  gl.disable(gl.BLEND);
  // composite
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.useProgram(pComp.p);
  bindTex(gl, 7, skyT.tex, pComp.u.uSky); bindTex(gl, 8, absT.tex, pComp.u.uAbs);
  gl.uniform1f(pComp.u.uTime, REDUCED ? 7.0 : decoTime); gl.uniform1f(pComp.u.uGrain, ui.deco ? 1 : 0); gl.uniform1f(pComp.u.uFlat, ui.flat);
  gl.uniform1f(pComp.u.uNight, night);
  gl.uniform1f(pComp.u.uCloud, ui.deco ? WX.cloud : 0); gl.uniform1f(pComp.u.uHaze, WX.haze); gl.uniform1f(pComp.u.uWind, WX.wind);
  gl.uniform1f(pComp.u.uWater, 1);
  gl.uniform1f(pComp.u.uGlint, ui.deco ? WX.glint : 0); gl.uniform1f(pComp.u.uLights, ui.deco ? WX.lights : 0);
  gl.uniform1f(pComp.u.uMist, ui.deco ? WX.mist : 0); gl.uniform1f(pComp.u.uAurora, ui.deco ? WX.aurora : 0); gl.uniform1f(pComp.u.uEmber, WX.ember * dark());
  gl.uniform3fv(pComp.u.uSun, skySun);
  gl.uniform3fv(pComp.u.uSkyTop, WX.top); gl.uniform3fv(pComp.u.uSkyLow, WX.low); gl.uniform3fv(pComp.u.uCloudWarm, WX.warm);
  gl.uniform3fv(pComp.u.uWaterDeep, WX.deep); gl.uniform3fv(pComp.u.uGlintCol, WX.glintCol);
  gl.uniform2f(pComp.u.uRes, canvas.width, canvas.height);
  gl.uniform3fv(pComp.u.uWB, WB);
  gl.uniform3fv(pComp.u.uFwd, skyCam.fwd); gl.uniform3fv(pComp.u.uRight, skyCam.right); gl.uniform3fv(pComp.u.uUp, skyCam.up);
  gl.uniform1f(pComp.u.uTanH, skyCam.tanH); gl.uniform1f(pComp.u.uAspect, W / H);
  if (made) { dress(gl, worn, pComp, decoTime, REDUCED, 9); bindTex(gl, 4, tClu, pComp.u.uClu ?? null); gl.uniform1i(pComp.u.uFlocks, C); gl.uniform4f(pComp.u.uCam, cam.x, cam.y, H / 2 / cam.zoom, W / H); }
  gl.bindVertexArray(triVAO);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
}

// ------------------------------------------------------------------------------------------------
// Camera
function flyPath(a, b, rho = 1.25) {
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  let S, at;
  if (d2 < 1e-6) {
    S = Math.log(b.w / a.w) / rho;
    at = (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) });
  } else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
    const b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / rho;
    at = (t) => { const s = t * S, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; };
  }
  return { at, length: Math.abs(S) };
}
const ease5 = (t) => t * t * t * (t * (6 * t - 15) + 10);
function flyTo(x, y, zoom, mult = 1.6, done, exactDur = 0) {
  const tz = clamp(zoom, ZMIN(), ZMAX());
  if (mult <= 0) {
    cam.fly = null; cam.vx = cam.vy = 0; cam.anchor = null;
    cam.x = x; cam.y = y; cam.zoom = tz;
    cam.logZ = cam.targetLogZ = Math.log(cam.zoom);
    done && done();
    return;
  }
  const a = { x: cam.x, y: cam.y, w: W / cam.zoom }, b = { x, y, w: W / tz };
  const path = flyPath(a, b);
  const dur = REDUCED ? 0.005 : (exactDur > 0 ? exactDur : clamp(path.length * 0.9 * mult, 0.55, 3.8));
  cam.fly = { path, t: 0, t0: performance.now(), dur, done, dest: { x, y, zoom: tz } };
  cam.vx = cam.vy = 0; cam.anchor = null;
}
const CLOSE = 3, IN_SIGHT = 0.5;   // from where on single birds are seen, and how far from the middle the nearest may be: 1 is the edge
function birdNear(x, y) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < N; i++) { const d = (homeX[i] - x) ** 2 + (homeY[i] - y) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
/** A step of an arrow. Where it would lead into the empty sky it goes on to what comes next that way. */
function step(dx, dy) {
  const x = cam.x + dx * W / cam.zoom, y = cam.y - dy * H / cam.zoom, hw = W / 2 / cam.zoom, hh = H / 2 / cam.zoom, near = relZ() > CLOSE;
  const all = near ? Array.from(homeX, (hx, i) => [hx, homeY[i]]) : cl.map((k) => [mix(k.cx, k.hx, k.S), mix(k.cy, k.hy, k.S)]);
  cam.fly = null;
  if (relZ() > 1.3 && !all.some(([ax, ay]) => Math.hypot((ax - x) / hw, (ay - y) / hh) < (near ? IN_SIGHT : 0.36))) {
    let next = null, least = Infinity;
    for (const [ax, ay] of all) {
      const along = ((ax - cam.x) * dx - (ay - cam.y) * dy) / Math.hypot(dx, dy), across = Math.abs((ax - cam.x) * dy + (ay - cam.y) * dx) / Math.hypot(dx, dy);
      if (along > (dx ? hw : hh) * 0.4 && across < along * 1.5 && along + 2 * across < least) { least = along + 2 * across; next = [ax, ay]; }
    }
    if (next) flyTo(...next, cam.zoom, REDUCED ? 0 : 1, null, REDUCED ? 0 : 0.45);
    return;
  }
  cam.x = x; cam.y = y;
}
function clampCamera(dt) {
  if (!cl.length) { cam.x = FIT_X; cam.y = FIT_Y; return; }
  // Never allow the camera to rest on an empty sky: bound inside the live flocks' envelope
  // and guarantee at least one flock stays near the centre of the frame, easing back on overshoot.
  const hw = W / (2 * cam.zoom), hh = H / (2 * cam.zoom);
  const rz = relZ();
  const anyUnfolded = cl.some((k) => !choreo.isFolded(k.c));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let bestEll = Infinity, bestFx = FIT_X, bestFy = FIT_Y, bestDx = 0, bestDy = 0, bestDist = 0, bestBodyR = 0;
  for (const k of cl) {
    if (anyUnfolded && choreo.isFolded(k.c)) continue;
    const fx = mix(k.cx, k.hx, k.S), fy = mix(k.cy, k.hy, k.S);
    if (fx < minX) minX = fx; if (fx > maxX) maxX = fx;
    if (fy < minY) minY = fy; if (fy > maxY) maxY = fy;
  }
  const nearest = () => { for (const k of cl) {
    if (anyUnfolded && choreo.isFolded(k.c)) continue;
    const fx = mix(k.cx, k.hx, k.S), fy = mix(k.cy, k.hy, k.S);
    const bodyR = k.S > 0.5 ? k.R * 0.85 : Math.min(k.r * k.scale * 0.45, Math.min(hw, hh) * 0.28);
    const dx = cam.x - fx, dy = cam.y - fy, dist = Math.hypot(dx, dy);
    const eff = Math.max(0, dist - bodyR);
    const ex = dist > 1e-4 ? (dx / dist) * eff : 0, ey = dist > 1e-4 ? (dy / dist) * eff : 0;
    const ell = Math.hypot(ex / Math.max(1, hw), ey / Math.max(1, hh));
    if (ell < bestEll) { bestEll = ell; bestFx = fx; bestFy = fy; bestDx = dx; bestDy = dy; bestDist = dist; bestBodyR = bodyR; }
  } };
  const ox = cam.x, oy = cam.y, eased = (over) => (REDUCED ? 1 : 1 - Math.exp(-dt / over));
  // 1. Viewport-inset envelope clamp: keep the viewport filled by the flock cloud (no empty half-screen
  //    on any side). At far zoom collapses smoothly to (FIT_X, FIT_Y); while zoomed in, insets the
  //    envelope by a fraction of the viewport half-extent so outer flocks stay inside the frame.
  const insetScale = 1 - smooth(1.6, 3.0, rz);
  const insetX = hw * 0.72 * insetScale, insetYLo = hh * 0.44 * insetScale, insetYHi = hh * 0.68 * insetScale;
  const envLoX = minX + insetX < maxX - insetX ? minX + insetX : (minX + maxX) * 0.5;
  const envHiX = minX + insetX < maxX - insetX ? maxX - insetX : (minX + maxX) * 0.5;
  const envLoY = minY + insetYLo < maxY - insetYHi ? minY + insetYLo : FIT_Y;
  const envHiY = minY + insetYLo < maxY - insetYHi ? maxY - insetYHi : FIT_Y;
  const envT = clamp((rz - 1.0) / 0.30, 0, 1);
  const loX0 = mix(FIT_X, envLoX, envT), hiX0 = mix(FIT_X, envHiX, envT);
  const loY0 = mix(FIT_Y, envLoY, envT), hiY0 = mix(FIT_Y, envHiY, envT);
  const rubX = cam.dragging ? hw * 0.12 : 0, rubY = cam.dragging ? hh * 0.12 : 0;
  const cxHard = clamp(cam.x, loX0 - rubX, hiX0 + rubX);
  const cyHard = clamp(cam.y, loY0 - rubY, hiY0 + rubY);
  if (cam.dragging) {
    cam.x = cxHard; cam.y = cyHard;
  } else {
    const cxRest = clamp(cam.x, loX0, hiX0);
    const cyRest = clamp(cam.y, loY0, hiY0);
    if (cxRest !== cam.x || cyRest !== cam.y) {
      const pull = eased(0.09);
      cam.x += (cxRest - cam.x) * pull;
      cam.y += (cyRest - cam.y) * pull;
      const damp = Math.exp(-dt / 0.05);
      if (cxRest !== cam.x) cam.vx *= damp;
      if (cyRest !== cam.y) cam.vy *= damp;
    }
  }
  // 2. Nearest-flock-near-centre invariant: however far or fast someone drags, at least one flock
  //    stays within the central 36% of the frame at rest (48% rubber-band while dragging).
  //    Measured from where the envelope has put the camera: or the two would send it back and forth for ever.
  if (rz > 1.04 && rz <= CLOSE) nearest();
  if (rz > 1.04 && rz <= CLOSE && bestEll > 0.36) {
    const maxEll = cam.dragging ? 0.48 : 0.36;
    if (bestEll > maxEll) {
      const scale = maxEll / bestEll;
      const eff = Math.max(0, bestDist - bestBodyR);
      const targetDist = bestBodyR + eff * scale;
      const ux = bestDist > 1e-4 ? bestDx / bestDist : 0;
      const uy = bestDist > 1e-4 ? bestDy / bestDist : 0;
      const tx = bestFx + ux * targetDist;
      const ty = bestFy + uy * targetDist;
      if (cam.dragging) {
        cam.x = tx; cam.y = ty;
      } else {
        const pull = eased(0.10);
        cam.x += (tx - cam.x) * pull;
        cam.y += (ty - cam.y) * pull;
        const damp = Math.exp(-dt / 0.055);
        cam.vx *= damp; cam.vy *= damp;
      }
    } else if (!cam.dragging) {
      const damp = Math.exp(-dt / 0.08);
      cam.vx *= damp; cam.vy *= damp;
    }
  }
  // 3. From near a flock is mostly sky: there one of its birds stays in sight.
  if (rz > CLOSE && !cam.dragging) {
    const i = birdNear(cam.x, cam.y), dx = cam.x - homeX[i], dy = cam.y - homeY[i], out = Math.hypot(dx / hw, dy / hh);
    if (out > IN_SIGHT) {
      const pull = eased(0.10);
      cam.x -= dx * (1 - IN_SIGHT / out) * pull; cam.y -= dy * (1 - IN_SIGHT / out) * pull;
      const damp = Math.exp(-dt / 0.055); cam.vx *= damp; cam.vy *= damp;
    }
  }
  if (cam.anchor && (cam.x !== ox || cam.y !== oy)) {
    cam.anchor.w = toWorld(cam.anchor.sx, cam.anchor.sy);
  }
  const moved = !cam.dragging && Math.hypot(cam.x - ox, cam.y - oy) * cam.zoom > 0.2;
  cam.turns = moved ? cam.turns + 1 : 0; cam.returns = moved && cam.turns < 200;   // it is not where it can stay yet
}
function syncFly(now = performance.now()) {
  if (!cam.fly) return false;
  const t = Math.min(1, Math.max(0, (now - cam.fly.t0) / (cam.fly.dur * 1000)));
  if (t >= 1) { const d = cam.fly.dest; cam.x = d.x; cam.y = d.y; cam.zoom = d.zoom; }
  else { const p = cam.fly.path.at(ease5(t)); cam.x = p.x; cam.y = p.y; cam.zoom = W / p.w; }
  cam.logZ = cam.targetLogZ = Math.log(cam.zoom);
  return t >= 1;
}
function updateCamera(dt) {
  if (cam.fly) {
    if (syncFly()) { const d = cam.fly.done; cam.fly = null; d && d(); }
    return;
  }
  const k = REDUCED ? 1 : 1 - Math.exp(-dt / 0.11);
  if (Math.abs(cam.targetLogZ - cam.logZ) < 1e-4 || REDUCED) cam.logZ = cam.targetLogZ;
  else cam.logZ += (cam.targetLogZ - cam.logZ) * k;
  cam.zoom = Math.exp(cam.logZ);
  if (cam.anchor) {
    cam.x = cam.anchor.w[0] - (cam.anchor.sx - W / 2) / cam.zoom;
    cam.y = cam.anchor.w[1] + (cam.anchor.sy - H / 2) / cam.zoom;
    if (Math.abs(cam.targetLogZ - cam.logZ) < 1e-4) cam.anchor = null;
  }
  let kx = 0, ky = 0;
  for (const key of cam.keys) {
    if (key === 'arrowleft' || key === 'a') kx -= 1; if (key === 'arrowright' || key === 'd') kx += 1;
    if (key === 'arrowup' || key === 'w') ky += 1; if (key === 'arrowdown' || key === 's') ky -= 1;
  }
  if (kx || ky) { const sp = 700 / cam.zoom; cam.vx += (kx * sp - cam.vx) * (1 - Math.exp(-dt / 0.12)); cam.vy += (ky * sp - cam.vy) * (1 - Math.exp(-dt / 0.12)); }
  if (!cam.dragging) {
    cam.x += cam.vx * dt; cam.y += cam.vy * dt;
    if (!(kx || ky)) {
      const decay = Math.exp(-dt / 0.24); cam.vx *= decay; cam.vy *= decay;
      if (Math.abs(cam.vx) + Math.abs(cam.vy) < 0.8 / cam.zoom) { cam.vx = 0; cam.vy = 0; }
    }
  }
  cam.returns = false;
  if (!cam.brought) clampCamera(dt);
}
// zoom about the cursor; ease bursts and steer toward the nearest flock or bird so fast wheel never dives into empty sky
function nearestFlockScreen(sx, sy) {
  let best = -1, bd = Infinity, bx = sx, by = sy;
  for (const k of cl) {
    const fx = k.S > 0.5 ? k.hx : k.cx, fy = k.S > 0.5 ? k.hy : k.cy;
    const [kx, ky] = toScreen(fx, fy);
    const d = Math.hypot(kx - sx, ky - sy);
    if (d < bd) { bd = d; best = k.c; bx = kx; by = ky; }
  }
  return { c: best, d: bd, x: bx, y: by };
}
function zoomAt(f, sx, sy, fromWheel = false, exact = false) {
  cam.fly = null;
  const dLog = Math.log(f);
  const nextLog = clamp(cam.targetLogZ + dLog, Math.log(ZMIN()), Math.log(ZMAX()));
  // cap target lead during rapid wheel bursts so zooming feels smooth and never teleports past mid zoom into empty sky
  cam.targetLogZ = fromWheel ? clamp(nextLog, cam.logZ - 0.95, cam.logZ + 0.95) : nextLog;
  let ax = sx, ay = sy;
  if (!exact && f > 1) {
    if (relZ() < 2.4) {
      const nf = nearestFlockScreen(sx, sy);
      if (nf.c >= 0 && nf.d > 24) {
        const t = clamp((nf.d - 24) / 260, 0, 1) * 0.72;
        ax = mix(sx, nf.x, t); ay = mix(sy, nf.y, t);
      }
    } else {
      const n = nearestHome(sx, sy, 520);
      if (n >= 0) {
        const [nx, ny] = toScreen(homeX[n], homeY[n]);
        const d = Math.hypot(nx - sx, ny - sy);
        if (d > 20) { const t = clamp((d - 20) / 260, 0, 1) * 0.72; ax = mix(sx, nx, t); ay = mix(sy, ny, t); }
      }
    }
  } else if (relZ() < 1.35) {
    // zooming back out to far eases smoothly back toward FIT_X, FIT_Y
    const [fx, fy] = toScreen(FIT_X, FIT_Y);
    ax = mix(sx, fx, 0.35); ay = mix(sy, fy, 0.35);
  }
  cam.anchor = { sx: ax, sy: ay, w: toWorld(ax, ay) };
}
const zoomBy = (f) => zoomAt(f, W / 2, H / 2);

// ------------------------------------------------------------------------------------------------
// Picking: nodes only once landed, on true positions; flocks in flight from the readback.
const GRID = 24;
const gx0 = -EXT_W / 2 - 50, gy0 = -EXT_H / 2 - 50;
const gw = Math.ceil((EXT_W + 100) / GRID) + 1, gh = Math.ceil((EXT_H + 100) / GRID) + 1;
const gHead = new Int32Array(gw * gh).fill(-1), gNext = new Int32Array(N);
for (let i = 0; i < N; i++) {
  const cx = clamp(Math.floor((homeX[i] - gx0) / GRID), 0, gw - 1), cy = clamp(Math.floor((homeY[i] - gy0) / GRID), 0, gh - 1);
  gNext[i] = gHead[cy * gw + cx]; gHead[cy * gw + cx] = i;
}
const nodeLanded = (i) => isThere(i) && Math.max(cl[T.nodeCluster[i]].S, fShownG[i] / 255) > 0.98;
const nodeR = (i, rz = relZ()) => (0.75 + 3.4 * Math.sqrt(T.nodeWeight[i])) * Math.sqrt(rz) * (isReal(i) ? 1 : 0.72);
function gridScan(px, py, radiusPx, test) {
  const [wx, wy] = toWorld(px, py);
  const R = radiusPx / cam.zoom;
  const c0 = Math.floor((wx - R - gx0) / GRID), c1 = Math.floor((wx + R - gx0) / GRID);
  const r0 = Math.floor((wy - R - gy0) / GRID), r1 = Math.floor((wy + R - gy0) / GRID);
  for (let r = Math.max(0, r0); r <= Math.min(gh - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(gw - 1, c1); c++)
    for (let i = gHead[r * gw + c]; i >= 0; i = gNext[i]) test(i, (homeX[i] - wx) ** 2 + (homeY[i] - wy) ** 2);
}
function pickNode(px, py, radiusPx = 12) {
  if (!N) return -1;
  let best = -1, bd = Infinity;
  gridScan(px, py, Math.max(radiusPx, 30), (i, d) => {
    if (!nodeLanded(i)) return;
    const rr = (Math.max(radiusPx, nodeR(i) + 4) / cam.zoom) ** 2;
    if (d < rr && d < bd) { bd = d; best = i; }
  });
  return best;
}
function nearestHome(px, py, radiusPx) {
  if (!N) return -1;
  let best = -1, bd = (radiusPx / cam.zoom) ** 2;
  gridScan(px, py, radiusPx, (i, d) => { if (d < bd) { bd = d; best = i; } });
  return best;
}
function flockPos(k) { const [fx, fy] = flockCenter(k, simTime); return [fx + (k.hx - fx) * k.Se, fy + (k.hy - fy) * k.Se]; }

// Async readback of the real birds' positions (PBO + fence), a few times a second: where each
// flock actually is in the sky (for captions) and which flock is under the pointer while it flies.
const RB_ROWS = Math.max(1, Math.ceil(N / TEXW));
const rbBuf = gl.createBuffer();
gl.bindBuffer(gl.PIXEL_PACK_BUFFER, rbBuf); gl.bufferData(gl.PIXEL_PACK_BUFFER, TEXW * RB_ROWS * 16, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
const rbData = new Float32Array(TEXW * RB_ROWS * 4);
let rbSync = null, rbReady = false, rbDirty = true, rbClock = 0, rbSeen = -1;
// The page stands still until the card hands them over: a millisecond where the card is quick, a picture or two where it is
// not. So they are asked for less often there, and hardly at all while the camera travels: names keep their place in the sky.
let rbTook = 0, rbFits = 0;   // milliseconds; the zoom the names were last placed for
const rbWait = () => Math.max(0.12, grain < 1 ? Math.min(4, rbTook * 0.12) : Math.min(0.6, rbTook * 0.012));   // seconds
const fst = cl.map(() => ({ mx: 0, my: 0, sx: 1, sy: 1, capx: 0, capy: 0, init: false, cand: 0, cw: 0 }));
function rbKick() {
  if (!N || rbSync) return;
  rbDirty = false;
  gl.bindFramebuffer(gl.FRAMEBUFFER, st[0].fbo);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, rbBuf);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, TEXW * RB_ROWS * 16, gl.STREAM_READ);   // fresh store each time
  gl.readPixels(0, 0, TEXW, RB_ROWS, RGBA, F, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  rbSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
}
const acc6 = new Float64Array(C * 5), ext6 = new Float64Array(C * 4);
function rbPoll() {
  if (!rbSync) return;
  const s = gl.clientWaitSync(rbSync, 0, 0);
  if (s !== gl.ALREADY_SIGNALED && s !== gl.CONDITION_SATISFIED) return;
  if (rbSeen < 0) rbSeen = frameCount;
  if (frameCount < rbSeen + 2) return;
  rbSeen = -1;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, rbBuf); const asked = performance.now(); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, rbData); rbTook = performance.now() - asked; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.deleteSync(rbSync); rbSync = null;
  rbReady = true; rbGen++; rbFits = cam.zoom;
  acc6.fill(0);
  for (let i = 0; i < N; i++) {
    if (!isThere(i)) continue;
    const o = T.nodeCluster[i] * 5, x = rbData[i * 4], y = rbData[i * 4 + 1];
    acc6[o] += 1; acc6[o + 1] += x; acc6[o + 2] += y; acc6[o + 3] += x * x; acc6[o + 4] += y * y;
  }
  ext6.fill(0); for (let c = 0; c < C; c++) { ext6[c * 4] = ext6[c * 4 + 1] = Infinity; ext6[c * 4 + 2] = ext6[c * 4 + 3] = -Infinity; }
  for (let i = 0; i < N; i++) {
    if (!isThere(i)) continue;
    const o = T.nodeCluster[i] * 4, x = rbData[i * 4], y = rbData[i * 4 + 1];
    if (x < ext6[o]) ext6[o] = x; if (y < ext6[o + 1]) ext6[o + 1] = y; if (x > ext6[o + 2]) ext6[o + 2] = x; if (y > ext6[o + 3]) ext6[o + 3] = y;
  }
  for (let c = 0; c < C; c++) {
    const o = c * 5, n = Math.max(1, acc6[o]), f = fst[c]; if (!acc6[o]) continue;
    f.mx = acc6[o + 1] / n; f.my = acc6[o + 2] / n;
    f.sx = Math.sqrt(Math.max(1, acc6[o + 3] / n - f.mx * f.mx)); f.sy = Math.sqrt(Math.max(1, acc6[o + 4] / n - f.my * f.my));
    const e = c * 4;
    f.box = [Math.max(ext6[e], f.mx - 2.1 * f.sx), Math.max(ext6[e + 1], f.my - 2.1 * f.sy), Math.min(ext6[e + 2], f.mx + 2.1 * f.sx), Math.min(ext6[e + 3], f.my + 2.1 * f.sy)];
  }
  if (sched) sched.nudge();
}
function pickFlock(px, py) {
  if (!N || !rbReady) return -1;
  const [wx, wy] = toWorld(px, py);
  const R = 26 / cam.zoom;
  let best = -1, bd = R * R;
  for (let i = 0; i < N; i++) {
    const d = (rbData[i * 4] - wx) ** 2 + (rbData[i * 4 + 1] - wy) ** 2;
    if (d < bd && isThere(i)) { bd = d; best = i; }
  }
  return best >= 0 ? T.nodeCluster[best] : -1;
}

// ------------------------------------------------------------------------------------------------
// One occupancy model for everything set in type: chrome first, then captions, then labels.
const CHROME_IDS = ['#colophon', '#arr-mark', '#hints', '#detail', '#legend', '#ambcap', '#search', '#hud', '#score', '#conduct', '#proposal'];
let chromeRects = [], chromeClock = 0, ambRect = null, ambInk = 0, ambBusy = 0, ambMoving = false, ambPos = 'bl';
let footBottom = HOSTEDQ ? 68 : 0, footLine = HOSTEDQ ? 440 : 0;
function measureChrome() {
  chromeRects = [];
  for (const id of CHROME_IDS) {
    const el = $(id); if (!el) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) < 0.05) continue;
    if (id === '#detail' && !el.classList.contains('on')) continue;
    if (id === '#legend' && !el.classList.contains('on')) continue;
    if (id === '#ambcap') { const r = el.getBoundingClientRect(); ambRect = el.innerHTML && r.width > 2 ? [r.left - 14, r.top - 12, r.right + 14, r.bottom + 12] : null; }
    if (id === '#ambcap' && !el.classList.contains('on')) continue;
    if (id === '#search' && !el.classList.contains('on')) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2) continue;
    chromeRects.push([r.left - 10, r.top - 8, r.right + 10, r.bottom + 8]);
  }
  const yr = $('#years'); if (yr && yearsVisible > 0.05) { const r = yr.getBoundingClientRect(); chromeRects.push([0, r.top - 4, W, r.bottom + 4]); }
  if (lastFree) {
    const f = lastFree;
    if (f.x > 1) chromeRects.push([0, 0, f.x, H]); if (f.x + f.w < W - 1) chromeRects.push([f.x + f.w, 0, W, H]);
    if (f.y > 1) chromeRects.push([0, 0, W, f.y]); if (f.y + f.h < H - 1) chromeRects.push([0, f.y + f.h, W, H]);
  }
  if (HOSTEDQ && footBottom > 0) chromeRects.push([0, H - footBottom - 6, Math.max(footLine || Math.min(460, W * 0.45), 180) + 12, H]);
}
const hitsAny = (rects, x0, y0, x1, y1) => { for (const p of rects) if (x0 < p[2] && x1 > p[0] && y0 < p[3] && y1 > p[1]) return true; return false; };

// ------------------------------------------------------------------------------------------------
// Labels (DOM, decluttered with hysteresis). Provenance is the hand: books in roman, your own notes
// in your pencil, the agents in tinted italics.
const labelHost = $('#labels'), capHost = $('#captions');
const roostHubs = new Set(roosts.map((r) => r.hub));
const byWeight = Array.from({ length: N }, (_, i) => i).sort((a, b) => (roostHubs.has(b) - roostHubs.has(a)) || (T.nodeWeight[b] - T.nodeWeight[a]));
const shown = new Map(), pool = [];
const meas = document.createElement('canvas').getContext('2d');
const lw = new Float32Array(N);
const labelText = (i) => fitName(G.nodes[i].label, 60);
let inFull = false;   // while only some things are lit, nothing names the flocks: each has the name of its book with it
// The book each thing is of: a flock may be of several, and each of them has a roost of its own.
const bookOf = new Int32Array(N).fill(-1);
for (const mem of members) {
  const books = new Map(mem.filter((i) => TYPES[T.nodeType[i]] === 'work').map((i) => [G.nodes[i].label, i]));
  for (const i of mem) for (let at = G.nodes[i].label.indexOf(' · '); at > 0 && bookOf[i] < 0; at = G.nodes[i].label.indexOf(' · ', at + 3)) bookOf[i] = books.get(G.nodes[i].label.slice(0, at)) ?? -1;
}
const besideIt = (i) => {
  const { label } = G.nodes[i], book = bookOf[i] < 0 ? cl[T.nodeCluster[i]].name : G.nodes[bookOf[i]].label;
  if (inFull && !(litSet?.has(bookOf[i]) && linkEdge < 0)) return fitName(label, linkEdge >= 0 ? 60 : 48);
  return fitName(ownName(label, book), 46);
};
function labelClass(i) {
  const t = TYPES[T.nodeType[i]], p = provOf(i);
  return 'lab t-' + t + ' p-' + p + (isReal(i) ? '' : ' gen') + (roostHubs.has(i) ? ' hub' : '');
}
function labelFont(i) {
  const t = TYPES[T.nodeType[i]], p = provOf(i), hub = roostHubs.has(i), sc = uiScale;
  if (p === 'human') return `500 ${(19 * sc).toFixed(1)}px "Caveat"`;
  if (t === 'motif') return `600 ${(15 * sc).toFixed(1)}px "Spectral"`;
  if (t === 'work' || t === 'author') return `italic 400 ${((hub ? 16 : 14) * sc).toFixed(1)}px "Spectral"`;
  if (p !== 'book') return `italic 400 ${(13.5 * sc).toFixed(1)}px "Spectral"`;
  return `400 ${((hub ? 15 : 13.5) * sc).toFixed(1)}px "Spectral"`;
}
const lh = new Float32Array(N);
const lwDom = new Uint8Array(N);
function labelWidth(i) {
  if (!lw[i]) {
    meas.font = labelFont(i);
    const motifExtra = TYPES[T.nodeType[i]] === 'motif' && provOf(i) !== 'human' ? 1.24 : 1.04;
    lw[i] = Math.ceil(meas.measureText(besideIt(i)).width * motifExtra) + 6;
  }
  return lw[i];
}
function labelHeight(i) { return lh[i] || Math.round((provOf(i) === 'human' ? 22 : 18) * uiScale); }
let labelClock = 0, capRects = [];
const bunLabs = [];
const labelFlip = new Map();
function evictLabel(i) {
  const el = shown.get(i);
  if (!el) return;
  el.classList.remove('on', 'foc');
  el.style.display = 'none';
  el._tr = '';
  shown.delete(i);
  labelFlip.delete(i);
  pool.push(el);
}
const roostHubList = [...roostHubs].sort((a, b) => (isReal(b) - isReal(a)) || (T.nodeWeight[b] - T.nodeWeight[a]));
const realByWeight = byWeight.filter((i) => !roostHubs.has(i) && isReal(i));
const genByWeight = byWeight.filter((i) => !roostHubs.has(i) && !isReal(i));
function labelPass() {
  const rz = relZ();
  const thr = rz < 2.2 ? 2 : clamp(0.95 - 0.36 * Math.log2(rz / 2.6), -0.1, 1);   // importance threshold by zoom
  const cell = 64, gwl = Math.ceil(W / cell) + 1, ghl = Math.ceil(H / cell) + 1, grid = new Array(gwl * ghl);
  const acc = [];
  const max = 90;
  const blocked = chromeRects.concat(capRects);
  const PAD_X = 10, PAD_Y = 7;
  // refresh cached DOM widths/heights once per shown label so collision boxes are exact without per-pass reflow
  for (const [i, el] of shown) {
    if (!lwDom[i]) {
      const ow = el.offsetWidth, oh = el.offsetHeight;
      if (ow > 0) lw[i] = Math.max(lw[i], ow + 4);
      if (oh > 0) lh[i] = Math.max(lh[i], oh);
      if (ow > 0 || oh > 0) lwDom[i] = 1;
    }
  }
  const reserve = (x0, y0, x1, y1, tag, ignoreCaps = false) => {
    if (hitsAny(ignoreCaps ? chromeRects : blocked, x0, y0, x1, y1)) return false;
    const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gwl - 1, Math.floor(x1 / cell));
    const r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(ghl - 1, Math.floor(y1 / cell));
    for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) {
      const list = grid[rr * gwl + cc]; if (!list) continue;
      for (const k of list) { const a = acc[k]; if (x0 < a[3] && x1 > a[1] && y0 < a[4] && y1 > a[2]) return false; }
    }
    const k = acc.push([tag, x0, y0, x1, y1]) - 1;
    for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) (grid[rr * gwl + cc] ||= []).push(k);
    return true;
  };
  const ringPad = (i) => (i === ui.sel || (linkEdge >= 0 && (i === T.edges[linkEdge * 2] || i === T.edges[linkEdge * 2 + 1]))) ? 10 : 5;
  const bx0 = lastFree ? lastFree.x + 8 : 10, bx1 = lastFree ? lastFree.x + lastFree.w - 8 : W - 10, by0 = lastFree ? lastFree.y + 8 : 10, by1 = lastFree ? lastFree.y + lastFree.h - 8 : H - 10;
  const tried = new Set();
  const tryPlace = (i, ignoreCaps = false) => {
    if (tried.has(i)) return false;
    tried.add(i);
    if (!nodeLanded(i)) return false;
    const [x, y] = toScreen(homeX[i], homeY[i]);
    if (x < 12 || y < 14 || x > W - 12 || y > H - 18) return false;
    const r = Math.max(nodeR(i, rz) * Math.pow(vpScale, 0.55), ringPad(i) > 5 ? 4.2 : 0), gap = ringPad(i);
    const w = labelWidth(i), h = labelHeight(i);
    const prevSide = labelFlip.get(i);
    const order = prevSide != null ? [prevSide, 0, 1, 2, 3].filter((v, idx, a) => a.indexOf(v) === idx) : [0, 1, 2, 3];
    for (const side of order) {
      const x0 = side === 0 ? x + r + gap : side === 1 ? x - r - gap - w : x - w / 2;
      const y0 = side === 2 ? y - r - gap - h : side === 3 ? y + r + gap : y - h / 2;
      if (x0 < bx0 || x0 + w > bx1 || y0 < by0 || y0 + h > by1) continue;
      if (reserve(x0 - PAD_X, y0 - PAD_Y, x0 + w + PAD_X, y0 + h + PAD_Y, i, ignoreCaps)) {
        labelFlip.set(i, side);
        return true;
      }
    }
    return false;
  };
  // the numbers on the bands between landed flocks
  const bl = [];
  if (rz > 1.5 && rz < 4) {
    for (const b of flockBundles) {
      if (bl.length >= 7 || b.n < 10) break;
      if (relations(b) < 10) continue;
      if (cl[b.ca].S < 0.999 || cl[b.cb].S < 0.999) continue;
      if ([cl[b.ca], cl[b.cb]].some((k) => { const [x, y] = toScreen(k.hx, k.hy); return x < 0 || y < 0 || x > W || y > H; })) continue;   // it says something where both are seen
      const wx = (b.ax + b.bx) / 2 + (b.by - b.ay) * 0.05, wy = (b.ay + b.by) / 2 - (b.bx - b.ax) * 0.05;
      if (cl.some((k) => Math.hypot(wx - k.hx, wy - k.hy) < k.R + 12)) continue;    // the number sits in open sky, on its band
      const [x, y] = toScreen(wx, wy);
      if (x < 30 || y < 30 || x > W - 30 || y > H - 30) continue;
      const tw = 9 * String(b.n).length + 64;
      if (reserve(x - tw / 2, y - 10, x + tw / 2, y + 10, -1)) bl.push([b, x, y]);
    }
  }
  const full = hasAlone() ? (linkEdge >= 0 ? 2 : 1) : 0;
  if (full !== +inFull) {
    inFull = full; lw.fill(0); lwDom.fill(0);
    for (const [i, el] of shown) el.textContent = besideIt(i);
  }
  if (linkEdge >= 0) {
    tryPlace(T.edges[linkEdge * 2], true); tryPlace(T.edges[linkEdge * 2 + 1], true);
  } else if (focusNode >= 0 && focusInfo) {
    tryPlace(focusNode, true);
    const nb = [...focusInfo.drawn].map((e) => (T.edges[e * 2] === focusNode ? T.edges[e * 2 + 1] : T.edges[e * 2]));
    nb.sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a]);
    for (const i of nb) { if (acc.length >= 44) break; tryPlace(i, ui.sel >= 0); }
  } else if (litSet && litSet.size) {
    const lit = [...litSet].sort((a, b) => (isReal(b) - isReal(a)) || (T.nodeWeight[b] - T.nodeWeight[a]));
    for (const i of lit) { if (acc.length >= 24) break; tryPlace(i, true); }
  }
  if (thr < 1.5 && !hasAlone() && ui.sel < 0) {
    // One unified collision pass in clear priority order: roost hubs -> real records -> generated stand-ins
    for (const i of roostHubList) { if (acc.length >= max) break; tryPlace(i); }
    for (const i of shown.keys()) if (isReal(i) && T.nodeWeight[i] >= thr) tryPlace(i);
    for (const i of realByWeight) { if (acc.length >= max) break; if (T.nodeWeight[i] < thr) break; tryPlace(i); }
    for (const i of shown.keys()) if (!isReal(i) && T.nodeWeight[i] >= thr) tryPlace(i);
    for (const i of genByWeight) { if (acc.length >= max) break; if (T.nodeWeight[i] < thr) break; tryPlace(i); }
  }
  const keep = new Set(acc.filter((a) => a[0] >= 0).map((a) => a[0]));
  for (const i of [...shown.keys()]) if (!keep.has(i)) evictLabel(i);
  const newlyAdded = [];
  for (const a of acc) {
    const i = a[0]; if (i < 0) continue;
    let el = shown.get(i);
    if (!el) {
      el = pool.pop() || labelHost.appendChild(document.createElement('span'));
      el.style.display = '';
      el.textContent = besideIt(i);
      el.className = labelClass(i);
      const [x, y] = toScreen(homeX[i], homeY[i]);
      const gap = ringPad(i), r = Math.max(nodeR(i, rz) * Math.pow(vpScale, 0.55), gap > 5 ? 4.2 : 0), side = labelFlip.get(i) || 0, w = labelWidth(i), h = labelHeight(i);
      const px = side === 0 ? x + r + gap : side === 1 ? x - r - gap - w : x - w / 2;
      const py = side === 2 ? y - r - gap - h : side === 3 ? y + r + gap : y - h / 2;
      const tr = `translate3d(${Math.round(px)}px,${Math.round(py)}px,0)`;
      el.style.transform = tr;
      el._tr = tr;
      shown.set(i, el);
      newlyAdded.push([i, el]);
    }
    el.classList.toggle('foc', i === focusNode || (linkEdge >= 0 && (i === T.edges[linkEdge * 2] || i === T.edges[linkEdge * 2 + 1])) || (!!litSet && litSet.has(i)));
  }
  if (newlyAdded.length) {
    requestAnimationFrame(() => {
      for (const [i, el] of newlyAdded) if (shown.get(i) === el && nodeLanded(i)) el.classList.add('on');
    });
  }
  // bundle numbers
  for (let k = 0; k < Math.max(bl.length, bunLabs.length); k++) {
    let el = bunLabs[k];
    if (!el) { el = labelHost.appendChild(document.createElement('span')); el.className = 'bnum'; bunLabs.push(el); }
    if (k < bl.length) { const [b, x, y] = bl[k]; el.textContent = `${fmt(relations(b))} relations`; el.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0) translate(-50%,-50%)`; el.classList.add('on'); el.dataset.k = flockBundles.indexOf(b); }
    else el.classList.remove('on');
  }
}
function placeLabels() {
  const rz = relZ();
  const moving = cam.fly || Math.abs(cam.vx) + Math.abs(cam.vy) > 1 || cam.anchor;
  for (const [i, el] of [...shown]) {
    if (!nodeLanded(i)) { evictLabel(i); continue; }
    const [x, y] = toScreen(homeX[i], homeY[i]);
    if (x < -16 || x > W + 16 || y < -16 || y > H + 16) { evictLabel(i); continue; }
    const gap = (i === ui.sel || (linkEdge >= 0 && (i === T.edges[linkEdge * 2] || i === T.edges[linkEdge * 2 + 1]))) ? 10 : 5;
    const r = Math.max(nodeR(i, rz) * Math.pow(vpScale, 0.55), gap > 5 ? 4.2 : 0);
    const side = labelFlip.get(i) || 0;
    const w = labelWidth(i), h = labelHeight(i);
    const px = side === 0 ? x + r + gap : side === 1 ? x - r - gap - w : x - w / 2;
    const py = side === 2 ? y - r - gap - h : side === 3 ? y + r + gap : y - h / 2;
    const tr = moving ? `translate3d(${px.toFixed(1)}px,${py.toFixed(1)}px,0)` : `translate3d(${Math.round(px)}px,${Math.round(py)}px,0)`;
    if (el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
  }
  const bunOk = rz > 1.5 && rz < 4;
  for (const el of bunLabs) if (el.classList.contains('on')) {
    const b = flockBundles[+el.dataset.k];
    if (!bunOk || !b || cl[b.ca].S < 0.999 || cl[b.cb].S < 0.999) { el.classList.remove('on'); continue; }
    const [x, y] = toScreen((b.ax + b.bx) / 2 + (b.by - b.ay) * 0.05, (b.ay + b.by) / 2 - (b.bx - b.ax) * 0.05);
    const tr = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
    if (el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
  }
}
// flock captions: at rest, flock name only; count line surfaces on hover or selection, and placed marks when arranged
const caps = cl.map((k) => {
  const el = document.createElement('div');
  el.className = 'cap';
  el.append(document.createElement('i'), document.createElement('b'));
  el.firstChild.textContent = fitName(k.name, 48);
  el.style.setProperty('--s', ((0.85 + 0.45 * Math.sqrt(k.size / maxSize)) * clamp(Math.sqrt(18 / C), 0.84, 1)).toFixed(3));   // smaller where many want a place
  capHost.appendChild(el);
  return el;
});
const OCC = 8; let occ = null, occW = 1, occH = 1, rbGen = 0;
function inkIn(r) {
  if (!occ) return 0;
  let s = 0;
  const x0 = Math.max(0, Math.floor(r[0] / OCC)), x1 = Math.min(occW - 1, Math.floor(r[2] / OCC));
  const y0 = Math.max(0, Math.floor(r[1] / OCC)), y1 = Math.min(occH - 1, Math.floor(r[3] / OCC));
  for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) s += occ[yy * occW + xx];
  return s;
}
const capOrder = cl.map((k) => k.c).sort((a, b) => cl[b].size - cl[a].size);
// Flock captions, like the captions under a photograph. One rule above all: no caption ever overlaps
// another caption or the chrome, at any moment. Each caption is anchored just outside its flock's
// actual extent (from the async readback) on one of eleven sides; it changes side only while it is
// invisible (fade out, jump, fade in), so it never slides across anything. When there is no room it
// drops its second line first, then its name. Bigger flocks have priority; a caption also yields to
// any caption still visible from the frame before, and to the ink of real birds.
const CAP_M = 12;                     // margin: a caption starts to fade before anything reaches it
const capPrev = cl.map(() => []);
const leads = cl.map(() => { const e = document.createElement('div'); e.className = 'lead'; capHost.appendChild(e); return e; });
const ownOf = cl.map(() => []); for (let i = 0; i < N; i++) ownOf[T.nodeCluster[i]].push(i);     // visible rects last frame, per flock
const inflate = (r, m) => [r[0] - m, r[1] - m, r[2] + m, r[3] + m];
const hitsR = (rects, r) => hitsAny(rects, r[0], r[1], r[2], r[3]);
function isDarkAt(y) {
  if (made) return made.letters.dark;
  if (!ui.deco) return false;
  if (sunEl < -5.5) return true;
  if (sunEl < -4.0) return y < HORIZON_Y * 0.48;
  return false;
}
let captionsFading = false;
function placeCaptions(dt) {
  captionsFading = false;
  const rz = relZ(), moving = cam.fly || cam.anchor || cam.logZ !== cam.targetLogZ;
  const vis = 1 - smooth(2.5, 3.4, rz);
  const gwo = Math.ceil(W / OCC) + 1, gho = Math.ceil(H / OCC) + 1;
  occW = gwo; occH = gho;
  if (!occ || occ.length < gwo * gho) occ = new Uint16Array(gwo * gho);
  occ.fill(0);
  if (rbReady && vis > 0.02) for (let i = 0; i < N; i++) {
    if (!isThere(i)) continue;
    const sx = W / 2 + (rbData[i * 4] - cam.x) * cam.zoom, sy = H / 2 - (rbData[i * 4 + 1] - cam.y) * cam.zoom;
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
    occ[((sy / OCC) | 0) * gwo + ((sx / OCC) | 0)]++;
  }
  ambInk = ui.ambient && ambRect ? inkIn(ambRect) : 0;          // birds under the ambient caption
  // the ambient caption goes to whichever corner of the frame is clear of birds
  if (ui.ambient && ambRect && ambCap.classList.contains('on') && !ambMoving) {
    ambBusy = ambInk > 2 ? ambBusy + dt : 0;
    if (ambBusy > 0.5) {
      const w = ambRect[2] - ambRect[0], h = ambRect[3] - ambRect[1];
      const at = { bl: [0.07 * W - 14, H - 0.13 * H - h + 12], tl: [0.07 * W - 14, 0.09 * H - 12], tr: [W - 0.07 * W - w + 14, 0.09 * H - 12], br: [W - 0.07 * W - w + 14, H - 0.13 * H - h + 12] };
      let best = null, bs = ambInk;
      for (const [p, [x, y]] of Object.entries(at)) { if (p === ambPos) continue; const s = inkIn([x, y, x + w, y + h]); if (s < bs) { bs = s; best = p; } }
      if (best && bs <= 1) {
        ambMoving = true; ambBusy = 0; ambCap.classList.remove('on');
        setTimeout(() => { ambCap.classList.remove('pos-' + ambPos); ambPos = best; ambCap.classList.add('pos-' + best); ambCap.classList.add('on'); chromeDirty = true; setTimeout(() => (ambMoving = false), 900); }, REDUCED ? 160 : 700);
      }
    }
  }
  const edgeM = 10;
  const offScreen = (r) => r[0] < edgeM || r[1] < edgeM || r[2] > W - edgeM || r[3] > Math.min(H - 48, HORIZON_Y - 6);          // never down on the shore or the water
  const ke = REDUCED ? 1 : 1 - Math.exp(-dt / 0.25);
  const inkScale = Math.max(1, N / 5000);
  const placed = chromeRects.concat(typeof notationRects === 'undefined' ? [] : notationRects);
  if (focusActive()) for (const [i, el] of shown) { const r = el.getBoundingClientRect(); if (r.width > 1) placed.push([r.left, r.top, r.right, r.bottom]); }
  const now = cl.map(() => []);
  capRects = [];
  capOrder.forEach((c, rank) => {
    const k = cl[c], el = caps[c], f = fst[c];
    const hasLine = !!f.hasLine;
    if (!f.cw) {
      const ei = el.firstChild, eb = el.lastChild;
      f.wi = ei.offsetWidth + 4;
      f.wb = hasLine ? eb.offsetWidth + 4 : 0;
      f.hn = ei.offsetHeight + 2;
      f.hf = hasLine ? el.offsetHeight + 2 : f.hn;
      f.cw = 1;
    }
    if (f.aN === undefined || k.gathered < 0.9) { f.aN = 0; f.aL = 0; f.cand = -1; f.pend = -1; f.hold = 0; f.sc = f.so = null; }   // a flock is named once it has gathered
    if (came.on && (k.shown < 0.5 || k.gathered < 0.9)) {   // until then it has no name, and keeps no place for one
      for (const [e, key] of [[el.firstChild, '_op1'], [el.lastChild, '_op2']]) if (el[key] !== '0') { e.style.opacity = '0'; el[key] = '0'; }
      if (leads[c]._op !== '0') { leads[c].style.opacity = '0'; leads[c]._op = '0'; }
      if (k.shown >= 0.5) captionsFading = true;
      return;
    }
    const wf = hasLine ? Math.max(f.wi, f.wb) : f.wi;
    const hf = hasLine ? f.hf : f.hn;
    // obstacles: chrome, captions placed this frame (bigger flocks), and smaller flocks' captions still visible
    // hard obstacles: chrome and the captions of bigger flocks (shown, or reserved); soft: smaller flocks'
    // captions still on screen from the last frame. A bigger flock reserves its place; the smaller caption
    // there sees the reservation and fades, and only then does the bigger one fade in.
    const obstM = placed.map((q) => inflate(q, CAP_M));
    const softM = [];
    for (let r2 = rank + 1; r2 < capOrder.length; r2++) for (const q of capPrev[capOrder[r2]]) softM.push(inflate(q, CAP_M));
    let rectsAt = null;
    if (rbReady) {
      if (f.gen !== rbGen || Math.abs(f.zoom / cam.zoom - 1) > (moving ? 0.04 : 1e-6)) {
        // for each bearing, the least distance at which the caption's box (plus a gap) clears all but
        // the outermost 4% of this flock's real birds: the caption sits just off the flock's real edge
        f.gen = rbGen; f.zoom = cam.zoom; f.near = -1;
        const g = 7, ax = wf / 2 + g, ay = hf / 2 + g, own = came.on ? ownOf[c].filter(isThere) : ownOf[c];
        const [ccx, ccy] = toScreen(f.mx, f.my);
        const skip = Math.min(5, Math.floor(own.length * 0.02));
        f.offs = [];
        for (let j = 0; j < 12; j++) {
          const th = j * Math.PI / 6, dx = Math.cos(th), dy = Math.sin(th);
          const ends = [];
          for (const i of own) {
            const px = W / 2 + (rbData[i * 4] - cam.x) * cam.zoom - ccx, py = H / 2 - (rbData[i * 4 + 1] - cam.y) * cam.zoom - ccy;
            let lo = -Infinity, hi = Infinity;
            if (Math.abs(dx) > 1e-6) { const p = (px - ax) / dx, q = (px + ax) / dx; lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q)); } else if (Math.abs(px) > ax) continue;
            if (Math.abs(dy) > 1e-6) { const p = (py - ay) / dy, q = (py + ay) / dy; lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q)); } else if (Math.abs(py) > ay) continue;
            if (lo <= hi && hi > 0) ends.push(hi);
          }
          ends.sort((p, q) => q - p);
          let t = ends.length > skip ? ends[skip] + 1 : 0;
          if (own.length < 25) {
            const rFlock = Math.min(k.r * k.fscale * k.body * 0.56 * cam.zoom, 62 * uiScale);
            const minT = rFlock + Math.abs(dx) * wf * 0.5 + Math.abs(dy) * hf * 0.5 + 8;
            if (t < minT) t = minT;
          }
          f.offs.push([(dx * t - wf / 2) / cam.zoom, (dy * t - hf / 2) / cam.zoom, t]);   // top-left, world units from the centre; distance
        }
        // four slightly farther cardinal fallback anchors so large/crowded flocks always keep a visible name
        const extraPad = 24 * uiScale;
        for (const j0 of [3, 9, 0, 6]) {
          const th = j0 * Math.PI / 6, dx = Math.cos(th), dy = Math.sin(th), t = f.offs[j0][2] + extraPad;
          f.offs.push([(dx * t - wf / 2) / cam.zoom, (dy * t - hf / 2) / cam.zoom, t]);
        }
      }
      if (!f.sc) f.sc = [f.mx, f.my]; else {
        if (Math.abs(f.mx - f.sc[0]) < 0.1 && Math.abs(f.my - f.sc[1]) < 0.1) { f.sc[0] = f.mx; f.sc[1] = f.my; }
        else { f.sc[0] += (f.mx - f.sc[0]) * ke; f.sc[1] += (f.my - f.sc[1]) * ke; captionsFading = true; }
      }
      const [ccx, ccy] = toScreen(f.sc[0], f.sc[1]);
      if (!f.so || f.so.length !== f.offs.length) f.so = f.offs.map((o) => o.slice()); else f.so.forEach((o, j) => {
        if (Math.abs(f.offs[j][0] - o[0]) < 0.1 && Math.abs(f.offs[j][1] - o[1]) < 0.1) { o[0] = f.offs[j][0]; o[1] = f.offs[j][1]; }
        else { o[0] += (f.offs[j][0] - o[0]) * ke; o[1] += (f.offs[j][1] - o[1]) * ke; captionsFading = true; }
      });
      const A = f.so.map((o) => [ccx + o[0] * cam.zoom, ccy + o[1] * cam.zoom]);
      // prefer below, then the sides, then above (the order a reader looks for a caption); outer ring slightly lower priority
      const PREF = [2, 3, 1, 0, 1, 3, 2, 4, 4, 4, 4, 4, 5, 5, 6, 6];
      rectsAt = (j) => { const [x, y] = A[j]; return { x, y, full: [x, y, x + wf, y + hf], name: [x, y, x + f.wi, y + f.hn], line: [x, y + f.hn, x + f.wb, y + hf] }; };
      const scoreOf = (j) => {
        const R = rectsAt(j);
        let s = (inkIn(R.full) / inkScale) * 25 + PREF[j] * 8 + f.offs[j][2] * 1.1;
        if (hitsR(obstM, R.full)) s += hitsR(obstM, R.name) ? 2e5 : 4e4;
        if (hitsR(softM, R.full)) s += hitsR(softM, R.name) ? 2500 : 600;
        if (offScreen(R.full)) s += offScreen(R.name) ? 2e5 : 4e4;
        return s;
      };
      let best = 0, bs = Infinity;
      for (let j = 0; j < A.length; j++) { const s = scoreOf(j); if (s < bs) { bs = s; best = j; } }
      if (f.cand < 0 || f.cand >= A.length) { f.cand = best; f.aN = 0; }
      else if (REDUCED) { f.cand = best; f.pend = -1; f.hold = 0; }
      else if (f.pend < 0 && best !== f.cand) {
        const cur = scoreOf(f.cand);
        if (cur >= 4e4) f.hold += dt * 6;                                  // blocked: move soon
        else if (cur > bs + 150) f.hold += dt; else f.hold = Math.max(0, f.hold - dt);
        if (f.hold > 2.5) { f.pend = best; f.hold = 0; }                   // move only for a clearly, lastingly better side
      } else f.hold = 0;
      if (f.pend >= 0 && f.aN < 0.01 && f.aL < 0.01) { f.cand = f.pend; f.pend = -1; }
    }
    let wantN = 0, wantL = 0, R = null;
    if (rectsAt) {
      R = rectsAt(f.cand);
      const ok = vis > 0.02 && f.pend < 0 && !(ui.ambient && c === amb.cur && ambCap.classList.contains('name'));
      // birds crossing a shown name must stay there ~0.5 s before it gives way (caption-on-caption stays immediate)
      const iN = inkIn(R.name) / inkScale, iL = hasLine ? inkIn(R.line) / inkScale : 0;
      f.tN = iN > (f.aN > 0.5 ? 16 : 7) ? (f.tN || 0) + dt : 0;
      f.tL = hasLine && iL > (f.aL > 0.5 ? 3 : 0) ? (f.tL || 0) + dt : 0;
      const inkN = f.tN === 0 || (f.aN > 0.5 && f.tN < 0.50 && iN <= 22), inkL = f.tL === 0;
      const hardHitN = hitsR(obstM, R.name) || offScreen(R.name);
      const resN = ok && !hardHitN && inkN;
      const resL = hasLine && resN && !hitsR(obstM, R.line) && !offScreen(R.line) && inkL;
      if (resN) placed.push(R.name);
      if (resL) placed.push(R.line);
      wantN = resN && (f.aN > 0.005 || !hitsR(softM, R.name)) ? 1 : 0;
      wantL = resL && wantN && (f.aL > 0.005 || !hitsR(softM, R.line)) ? 1 : 0;
      if (hardHitN) { f.aN = 0; f.aL = 0; }
    }
    // crisp fades so flock names never linger as illegible mid-fade ghosts (instant under reduced motion)
    const inT = wallTime < 2.8 ? 0.05 : 0.09;
    const step = (a, w) => (REDUCED ? w : (w > a ? Math.min(w, a + dt / inT) : Math.max(w, a - dt / 0.08)));
    f.aN = step(f.aN, wantN); f.aL = step(f.aL, Math.min(wantL, f.aN));
    if (f.aN !== wantN || f.aL !== Math.min(wantL, f.aN) || f.pend >= 0) captionsFading = true;
    if (R && f.gen === rbGen && (f.near < 0 || f.nearFrom !== f.cand)) {   // the bird its line goes to, from where the name stands now
      f.nearFrom = f.cand;
      let bd = Infinity;
      const nr = R.name;
      for (const i of ownOf[c]) {
        if (!isThere(i)) continue;
        const px = W / 2 + (rbData[i * 4] - cam.x) * cam.zoom, py = H / 2 - (rbData[i * 4 + 1] - cam.y) * cam.zoom;
        const qx = clamp(px, nr[0], nr[2]), qy = clamp(py, nr[1] + 4, nr[3] - 2), d = Math.hypot(px - qx, py - qy);
        if (d < bd) { bd = d; f.near = i; }
      }
    }
    const dupLit = !!(litSet && litSet.size && linkEdge < 0) && [...shown.keys()].some((i) => G.nodes[i].label === k.name);
    const lead = leads[c];
    if (R && f.near >= 0 && !dupLit) {
      const nr = R.name, [px, py] = toScreen(rbData[f.near * 4], rbData[f.near * 4 + 1]);
      const qx = clamp(px, nr[0], nr[2]), qy = clamp(py, nr[1] + 4, nr[3] - 2);
      const dx = px - qx, dy = py - qy, d = Math.hypot(dx, dy);
      const L = d - 5;
      if (L > 12) {
        const ux = dx / d, uy = dy / d;
        const lwStr = Math.min(L - 2, 130).toFixed(1) + 'px';
        const ltrStr = `translate3d(${(qx + ux * 3).toFixed(1)}px,${(qy + uy * 3).toFixed(1)}px,0) rotate(${Math.atan2(dy, dx).toFixed(4)}rad)`;
        const lopStr = (vis * f.aN * 0.7 * k.shown).toFixed(3);
        if (lead._w !== lwStr) { lead.style.width = lwStr; lead._w = lwStr; }
        if (lead._tr !== ltrStr) { lead.style.transform = ltrStr; lead._tr = ltrStr; }
        if (lead._op !== lopStr) { lead.style.opacity = lopStr; lead._op = lopStr; }
      } else if (lead._op !== '0') { lead.style.opacity = '0'; lead._op = '0'; }
    } else if (lead._op !== '0') { lead.style.opacity = '0'; lead._op = '0'; }
    if (R) {
      if (f.aN > 0.005) { placed.push(R.name); now[c].push(R.name); }
      if (f.aL > 0.005) { placed.push(R.line); now[c].push(R.line); }
      const still = REDUCED || Math.abs(R.x - f.wasX) + Math.abs(R.y - f.wasY) < 1e-3, fine = window.devicePixelRatio || 1, px = (v) => (still ? Math.round(v * fine) / fine : v).toFixed(2);   // a still name stands on whole pixels, where its letters are sharp
      f.wasX = R.x; f.wasY = R.y;
      const tr = `translate3d(${px(R.x)}px,${px(R.y)}px,0)`;
      if (el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
      const dk = isDarkAt(R.y + f.hn * 0.5);
      if (el._dk !== dk) { el.classList.toggle('on-dark', dk); el._dk = dk; }
    }
    const hv = dupLit ? 0 : !hasAlone() && k.c === ui.hoverC ? 1 : (focusActive() ? 0.3 : choreo.isFolded(c) ? 0.72 : 0.96);
    if (el._op !== '1') { el.style.opacity = '1'; el._op = '1'; }
    const op1 = (vis * f.aN * hv * k.shown).toFixed(3), op2 = (vis * f.aL * hv * k.shown).toFixed(3);
    if (el._op1 !== op1) { el.firstChild.style.opacity = op1; el._op1 = op1; }
    if (el._op2 !== op2) { el.lastChild.style.opacity = op2; el._op2 = op2; }
  });
  for (let c = 0; c < C; c++) { capPrev[c] = now[c]; for (const q of now[c]) capRects.push(q); }
}
// For the record: overlaps measured on what is actually on screen (DOM boxes, real birds), not on the
// placer's own bookkeeping.
function capAudit() {
  const vis = [];
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
  caps.forEach((el, c) => {
    for (const part of [el.firstChild, el.lastChild]) if (parseFloat(getComputedStyle(part).opacity) > 0.04) vis.push({ c, r: box(part), line: part === el.lastChild });
  });
  const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  let capCap = 0; const pairs = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) if (vis[i].c !== vis[j].c && inter(vis[i].r, vis[j].r) > 1) { capCap++; pairs.push(cl[vis[i].c].name + ' / ' + cl[vis[j].c].name); }
  const chrome = [];
  for (const id of ['#colophon h1', '#arr-mark', '#hints', '#years']) {
    const e = $(id);
    if (!e) continue;
    const host = id === '#colophon h1' ? $('#colophon') : e;
    const cs = getComputedStyle(host);
    if (cs.display === 'none' || parseFloat(cs.opacity) <= 0.05) continue;
    const r = box(e);
    if (id === '#years') { if (yearsVisible > 0.05) chrome.push([0, r[1] - 4, W, r[3] + 4]); }
    else chrome.push(r);
  }
  let capChrome = 0; for (const v of vis) for (const q of chrome) if (inter(v.r, q) > 1) capChrome++;
  // real birds: in the masthead / key line, and under caption text
  const pts = []; for (let i = 0; i < N; i++) pts.push([W / 2 + (rbData[i * 4] - cam.x) * cam.zoom, H / 2 - (rbData[i * 4 + 1] - cam.y) * cam.zoom, T.nodeCluster[i]]);
  const inR = (p, r) => p[0] >= r[0] && p[0] <= r[2] && p[1] >= r[1] && p[1] <= r[3];
  let birdsChrome = 0; for (const p of pts) for (const q of chrome.slice(0, 4)) if (inR(p, q)) { birdsChrome++; break; }
  let capsOnBirds = 0; for (const v of vis) { let n = 0; for (const p of pts) if (inR(p, v.r)) n++; if (n > 3) capsOnBirds++; }
  // whose name is it: distance from each visible name to its own flock's nearest bird, and to any other's
  let worst = 0, ambiguous = [], leadersShown = 0; const dist = (p, r) => Math.hypot(Math.max(r[0] - p[0], 0, p[0] - r[2]), Math.max(r[1] - p[1], 0, p[1] - r[3]));
  for (const v of vis) if (!v.line) {
    let dOwn = Infinity, dOther = Infinity;
    for (const p of pts) { const d = dist(p, v.r); if (p[2] === v.c) dOwn = Math.min(dOwn, d); else dOther = Math.min(dOther, d); }
    worst = Math.max(worst, dOwn);
    const led = parseFloat(leads[v.c].style.opacity || 0) > 0.05;
    if (led) leadersShown++;
    if (!led && dOwn > 30 && dOther < dOwn) ambiguous.push(cl[v.c].name);
  }
  return { names: vis.filter((v) => !v.line).length, lines: vis.filter((v) => v.line).length, capCap, capChrome, birdsChrome, capsOnBirds, leadersShown, worstNameGap: Math.round(worst), ambiguous, pairs };
}

// the year scale along the shore: the flocks lie by their years
const yearsHost = $('#years');
let yearsVisible = 0;
const yearTicks = [];
let waterNames = [];
if (C > 0) {
  const uniq = [...new Set(cst.map((s) => Math.round(s.year)))].sort((a, b) => a - b);
  const list = uniq.length > 1 && YEAR_HI - YEAR_LO <= 20
    ? Array.from({ length: Math.floor(YEAR_HI) - Math.ceil(YEAR_LO) + 1 }, (_, k) => Math.ceil(YEAR_LO) + k)
    : uniq;
  for (const y of list) { const el = document.createElement('span'); el.textContent = fmtYear(y); yearsHost.appendChild(el); yearTicks.push([y, el]); }
}
// a year on the shore is there once something of it is
const yearsOf = cst.map((s) => Math.round(s.year)), scaled = yearTicks.length > new Set(yearsOf).size;
const standsAt = (y) => !came.on || (scaled ? cl.some((k) => k.shown > 0.5) : yearsOf.some((v, c) => v === y && cl[c].shown > 0.5));
let rulerKey = '';
const rulerNote = document.createElement('div'); rulerNote.id = 'rulernote';
let yearsFading = false;
function placeYears(dt) {
  const target = C > 0 && ui.page < 0 && relZ() < 1.9 ? 1 : 0;
  if (REDUCED || Math.abs(target - yearsVisible) < 0.005) { yearsVisible = target; yearsFading = false; }
  else { yearsVisible += (target - yearsVisible) * (1 - Math.exp(-dt / 0.3)); yearsFading = true; }
  const opStr = yearsVisible.toFixed(3);
  if (yearsHost._op !== opStr) { yearsHost.style.opacity = opStr; yearsHost._op = opStr; }
  const topStr = Math.min(HORIZON_Y + 12, H - (EMBEDQ ? 58 : 76)).toFixed(0) + 'px';
  if (yearsHost._top !== topStr) { yearsHost.style.top = topStr; yearsHost.style.bottom = 'auto'; yearsHost._top = topStr; }
  if (yearsVisible < 0.01) return;
  // when an agent takes the flocks off the years, the shore says so, folding any moved-aside count into one line
  const off = ui.deco ? choreo.offAxis() : null;
  const key = off ? (off.order ? 'o' + off.order.label + off.order.lo + off.order.hi + off.order.by : 'p' + (off.parted || 0) + ':' + off.who.map((a) => a.cls).join()) : '';
  if (key !== rulerKey) {
    rulerKey = key;
    yearsHost.classList.toggle('off', !!off);
    if (!off) rulerNote.innerHTML = '';
    else if (off.order) { const a = AGENTS[off.order.by]; rulerNote.innerHTML = `<span class="lo">${esc(off.order.lo)}</span><span class="t">west to east: <em>${esc(off.order.label)}</em> · <span class="h-${a.cls}">${a.short}</span></span><span class="hi">${esc(off.order.hi)}</span>`; }
    else rulerNote.innerHTML = `<span class="t">off the years · arranged by ${off.who.map((a) => `<span class="h-${a.cls}">${a.short}</span>`).join(', ')}</span>`;
  }
  const minGap = 62 * uiScale;
  const xs = yearTicks.map(([y]) => clamp(toScreen(yearToX(y) - bcx, 0)[0], 34, W - 34));
  const keep = new Array(yearTicks.length).fill(false);
  let lastIdx = -1;
  for (let k = 0; k < yearTicks.length; k++) {
    if (lastIdx < 0 || xs[k] - xs[lastIdx] >= minGap) { keep[k] = true; lastIdx = k; }
    else if (k === yearTicks.length - 1 && lastIdx > 0) { keep[lastIdx] = false; keep[k] = true; lastIdx = k; }
  }
  // The water is painted first. A year must never compete with its own previous position.
  const waterBoxes = [...waterNames, ...(window.graph?.written?.().names || []).map(n => n.box)];
  const yearTop = Math.min(HORIZON_Y + 12, H - (EMBEDQ ? 58 : 76));
  const yearBot = yearTop + 26;
  yearTicks.forEach(([, el], k) => {
    const xk = xs[k];
    const hitsWater = waterBoxes.some((b) => b[0] < xk + minGap / 2 + 12 && b[2] > xk - minGap / 2 - 12 && b[1] < yearBot + 17 && b[3] > yearTop - 10);
    const disp = keep[k] && !hitsWater && standsAt(yearTicks[k][0]) ? '' : 'none', tr = `translate3d(${xk.toFixed(1)}px,0,0) translate(-50%,0)`;
    if (el._disp !== disp) { el.style.display = disp; el._disp = disp; }
    if (keep[k] && !hitsWater && el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
  });
}

// ------------------------------------------------------------------------------------------------
// The slip (a selected bird) and the page (falling into it)
const detail = $('#detail');
const PROV_LABEL = { book: 'from a book', human: 'your hand', claude: 'Claude’s reading', codex: 'Codex’s reading', antigravity: 'Antigravity’s reading', correspondent: 'correspondence' };
const HAND = { book: 'a book', human: 'your hand', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
const LIVE_TYPE = { work: 'work', text: 'chapter', block: 'passage', footnote: 'footnote', passage: 'passage', manuscript: 'manuscript', chapter: 'manuscript chapter', character: 'character', annotation: 'note', memory: 'memory', summons: 'summons', hypothesis: 'hypothesis', discovery: 'discovery', interpretation: 'interpretation', understanding: 'understanding', research: 'research', motif: 'motif' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
const KIND_VERB = { contains: 'contains', wrote: 'wrote', annotates: 'annotates', echoes: 'echoes', cites: 'cites', recalls: 'recalls', drafts: 'drafts', inferred: 'inferred', bridges: 'bridges', links: 'links' };
function relLine(i, it) {
  const e = it.e, jn = it.j, p = PROVS[T.edgeProvenance[e]], conf = T.edgeConfidence[e];
  const who = HAND[p] || p;
  const sure = KINDS[T.edgeKind[e]] === 'inferred' || (KINDS[T.edgeKind[e]] === 'bridges' && conf < 0.999) ? `, ${conf.toFixed(2)}` : '';
  const why = G.edges[e] && G.edges[e].why ? G.edges[e].why : '';
  return `<li class="${isReal(jn) ? '' : 'gen'}${why ? ' has-why' : ''}"><span class="dir">${it.out ? '→' : '←'}</span> <span class="to h-${provOf(jn)}">${esc(labelText(jn))}</span> <span class="who h-${p}">${who}${sure}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</li>`;
}
function leafHTML(i, info, perGroup, onlyDrawn) {
  let html = '';
  for (const g of info.groups) {
    const list = onlyDrawn ? g.drawn : g.items;
    if (!list.length) continue;
    const here = g.c === T.nodeCluster[i];
    html += `<div class="grp"><span class="k k-${g.kind}">${KIND_VERB[g.kind]}</span> ${here ? 'within its flock' : '→ ' + esc(cl[g.c].name)} <span class="n">${fmt(g.items.length)}${onlyDrawn && g.drawn.length < g.items.length ? ` · ${g.drawn.length} drawn` : ''}</span></div><ol>`;
    html += list.slice(0, perGroup).map((it) => relLine(i, it)).join('');
    if (list.length > perGroup) html += `<li class="more">and ${fmt(list.length - perGroup)} more</li>`;
    html += '</ol>';
  }
  return html;
}
function nodeKicker(i) {
  const n = G.nodes[i];
  const prov = (n.ref && A.provenanceOf(n.ref)) || provOf(i);
  const rawType = n.ref && A.typeOf(n.ref);
  const typeWord = (rawType && LIVE_TYPE[rawType]) || TYPES[T.nodeType[i]];
  let date;
  if (prov === 'book') {
    const w = rawType === 'work' ? A.get(n.ref) : null;
    date = (w && w.yearLabel) || fmtYear(n.year);
  } else {
    date = n.ref && A.dateOf(n.ref) ? A.formatDate(A.dateOf(n.ref)) : fmtYear(n.year);
  }
  const hub = roosts[roostOf[i]] ? roosts[roostOf[i]].hub : -1;
  const roostPart = hub >= 0 && hub !== i ? `, roost of ${esc(labelText(hub))}` : '';
  return `<span class="pv h-${prov}">${PROV_LABEL[prov] || prov}</span> · ${esc(typeWord)} · ${esc(date)} · ${esc(cl[T.nodeCluster[i]].name)}${roostPart}`;
}
function liveFallbackBody(n) {
  if (!n.ref) return '';
  const ty = A.typeOf(n.ref), item = A.get(n.ref);
  if (!item) return '';
  if (ty === 'work') {
    const parts = [];
    if (item.author) parts.push(item.author);
    if (item.edition) parts.push(item.edition);
    else if (item.translator) parts.push(`trans. ${item.translator}`);
    const chN = (item.anchorTexts || []).length;
    if (chN) parts.push(plural(chN, 'chapter'));
    if (item.pages) parts.push(`${fmt(item.pages)} pages`);
    const lines = [];
    if (parts.length) lines.push(`<p>${esc(parts.join(' · '))}</p>`);
    if (Array.isArray(item.subjects) && item.subjects.length) lines.push(`<p class="syn">${esc(item.subjects.slice(0, 3).join(' · '))}</p>`);
    return lines.join('');
  }
  if (ty === 'manuscript') {
    const chN = (item.chapters || []).length;
    return chN ? `<p>${esc(plural(chN, 'chapter'))}${item.words ? ` · ${fmt(item.words)} words` : ''}</p>` : '';
  }
  return '';
}
function openDetail(i) {
  if (i < 0) { detail.classList.remove('on'); chromeDirty = true; return; }
  const n = G.nodes[i];
  const info = focusNode === i && focusInfo ? focusInfo : relationsOf(i);
  let body = '';
  if (n.ref) {
    let txt = A.textOf(n.ref) || '';
    if (txt.length > 420) txt = txt.slice(0, 400).replace(/\s+\S*$/, '') + ' …';
    body = txt ? txt.split(/\n\n+/).map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('') : liveFallbackBody(n);
  } else {
    body = '<p class="syn">This record has no text of its own.</p>';
  }
  const drawnN = info.drawn.size, rest = info.total - drawnN;
  const openHtml = HOSTEDQ
    ? `<div class="open sticky"><button type="button" class="open-btn">Open in archive →</button> <kbd>↵</kbd> · <kbd>esc</kbd> let it go</div>`
    : `<div class="open"><kbd>↵</kbd> open the page · <kbd>esc</kbd> let it go</div>`;
  detail.innerHTML = `<div class="kick">${nodeKicker(i)}</div>
    <h2 class="${n.ref ? '' : 'gen'}">${esc(n.label)}</h2><div class="body">${body}</div>
    <div class="leafh">${plural(info.total, 'relation')}${rest > 0 ? ` — ${drawnN} drawn on the sky, the rest listed` : ''}</div>
    <div class="leaf">${leafHTML(i, info, 4, true)}</div>
    ${openHtml}`;
  detail.classList.add('on');
  chromeDirty = true;
}
const pageEl = $('#page');
let pageAnim = null;
function pageHTML(i) {
  const n = G.nodes[i];
  const info = relationsOf(i);
  let body;
  if (n.ref) {
    const txt = A.textOf(n.ref) || '';
    body = txt.split(/\n\n+/).map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('') + `<div class="src">${esc(A.label(n.ref))}</div>`;
  } else {
    body = '<p class="syn">This record has no text of its own.</p>';
  }
  return `<div class="leafcol"><div class="kick">${nodeKicker(i)}</div><div class="leafh">${plural(info.total, 'relation')}</div><div class="leaf">${leafHTML(i, info, 60, false)}</div></div>
    <article><div class="kick">${esc(cl[T.nodeCluster[i]].name)}</div><h1 class="${n.ref ? '' : 'gen'}">${esc(n.label)}</h1><div class="text">${body}</div>
    <div class="back"><kbd>esc</kbd> back to the sky</div></article>`;
}
// falling into a page: the camera dives toward the bird while the paper opens from it; the slip's
// title travels to become the page's title (FLIP). Interruptible; a dissolve under reduced motion.
function openPage(i) {
  if (i < 0) return;
  if (HOSTEDQ) {
    const nd = G.nodes[i];
    if (nd) {
      try { window.parent.postMessage({ type: 'graph.open', id: nd.ref || nd.id }, '*'); } catch (_) {}
    }
    return;
  }
  ui.page = i;
  const [x, y] = toScreen(homeX[i], homeY[i]);
  const fromH = detail.classList.contains('on') ? detail.querySelector('h2')?.getBoundingClientRect() : null;
  pageEl.innerHTML = pageHTML(i);
  pageEl.scrollTop = 0;
  pageEl.style.setProperty('--x', x + 'px'); pageEl.style.setProperty('--y', y + 'px');
  pageEl.classList.add('on');
  document.body.classList.add('paged');
  if (!REDUCED) { cam.fly = null; cam.targetLogZ = Math.min(Math.log(ZMAX()), cam.logZ + Math.log(2.4)); cam.anchor = { sx: x, sy: y, w: [homeX[i], homeY[i]] }; }
  const h1 = pageEl.querySelector('h1');
  if (pageAnim) pageAnim.forEach((a) => a.cancel());
  pageAnim = [];
  if (REDUCED) { pageAnim.push(pageEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, fill: 'both' })); }
  else {
    const R = Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 40;
    pageAnim.push(pageEl.animate([{ clipPath: `circle(6px at ${x}px ${y}px)` }, { clipPath: `circle(${R}px at ${x}px ${y}px)` }], { duration: 760, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' }));
    if (fromH && h1) {
      const to = h1.getBoundingClientRect();
      const s = fromH.height / Math.max(1, to.height);
      pageAnim.push(h1.animate([{ transform: `translate(${fromH.left - to.left}px, ${fromH.top - to.top}px) scale(${s})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 760, easing: 'cubic-bezier(.16,1,.3,1)' }));
    }
  }
  detail.classList.remove('on');
  chromeDirty = true;
}
function closePage(done) {
  if (ui.page < 0) return;
  const i = ui.page;
  const [x, y] = toScreen(homeX[i], homeY[i]);
  if (pageAnim) pageAnim.forEach((a) => a.cancel());
  const R = Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 40;
  const an = REDUCED ? pageEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'both' })
    : pageEl.animate([{ clipPath: `circle(${R}px at ${x}px ${y}px)` }, { clipPath: `circle(4px at ${x}px ${y}px)` }], { duration: 460, easing: 'cubic-bezier(.5,0,.9,.4)', fill: 'both' });
  pageAnim = [an];
  ui.page = -1;
  document.body.classList.remove('paged');
  if (!REDUCED) { cam.targetLogZ = Math.max(Math.log(ZMIN()), cam.targetLogZ - Math.log(2.4)); cam.anchor = { sx: x, sy: y, w: [homeX[i], homeY[i]] }; }
  an.onfinish = () => { pageEl.classList.remove('on'); an.cancel(); if (ui.sel === i) openDetail(i); done && done(); };
  chromeDirty = true;
}

// ------------------------------------------------------------------------------------------------
// Interaction
function select(i, fly = false) {
  ui.sel = i;
  syncFocus();
  if (!HOSTED) openDetail(i);
  if (i >= 0 && fly) flyTo(homeX[i], homeY[i], Math.max(cam.zoom, VIEW.near()), 1.5);
}
let down = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return;   // the first button takes hold, and no other
  if (ui.ambient) { stopAmbient(); }
  if (ui.page >= 0) return;
  down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  cam.dragging = true; cam.vx = cam.vy = 0; cam.fly = null; cam.anchor = null;
  if (ui.hoverN >= 0) { ui.hoverN = -1; if (ui.sel < 0) setFocus(-1); }
  if (typeof choreo !== 'undefined') choreo.clearBaseline();
  canvas.setPointerCapture(e.pointerId);
});
let lastDt = 1 / 60, pointer = { x: -1, y: -1, in: false, t: 0 };
canvas.addEventListener('pointermove', (e) => {
  pointer = { x: e.clientX, y: e.clientY, in: true, t: performance.now() };
  if (ui.ambient && performance.now() - ambStartedAt > 800) stopAmbient();
  if (down && !(e.buttons & 1)) letGo();   // it was let go of where nobody could tell us
  if (!down) point(e.clientX, e.clientY);
  if (!cam.dragging || !down) return;
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { down.moved = true; cam.brought = false; }
  if (!down.moved) return;
  const dx = -e.movementX / cam.zoom, dy = e.movementY / cam.zoom;
  cam.x += dx; cam.y += dy;
  clampCamera(lastDt);
  const dt = Math.max(1 / 240, lastDt);
  const maxV = 680 / cam.zoom;
  cam.vx = clamp(cam.vx + (dx / dt - cam.vx) * 0.35, -maxV, maxV);
  cam.vy = clamp(cam.vy + (dy / dt - cam.vy) * 0.35, -maxV, maxV);
});
canvas.addEventListener('pointerleave', () => { pointer.in = false; });
function resolveTarget(x, y) {
  const own = mine.hit(x, y), i = pickNode(x, y);
  const birdDist = i >= 0 ? Math.hypot(...toScreen(homeX[i], homeY[i]).map((v, k) => v - (k ? y : x))) : Infinity;
  if (own && (i < 0 || own.dist <= birdDist)) return { own: true, hit: own };
  const name = app ? nameMeant(x, y) : -1;
  if (name >= 0) return { flock: name, book: namesake(name), named: true, size: Infinity };
  if (i >= 0) return { node: i, size: 2 * nodeR(i) };
  const c = app ? flockAt(x, y) : pickFlock(x, y);
  if (c >= 0) return { flock: c, book: namesake(c), size: 2 * cl[c].R * cam.zoom };
  return {};
}
canvas.addEventListener('pointerup', (e) => {
  if (e.button) return;
  cam.dragging = false;
  if (down && !down.moved) {
    if (app) {
      const tgt = resolveTarget(e.clientX, e.clientY);
      if (tgt.own) mine.pressed(e.clientX, e.clientY);
      else if (tgt.named) {
        pointed = null;
        if (tgt.book >= 0) app.pressed(tgt.book, e.clientX, e.clientY, { size: Infinity });
        else { app.went(); flyToFlock(tgt.flock); }
      } else if (tgt.node !== undefined) app.pressed(tgt.node, e.clientX, e.clientY, { size: tgt.size });
      else if (mine.held || ui.sel >= 0 || linkEdge >= 0 || pickLink(e.clientX, e.clientY) >= 0) app.pressed(-1, e.clientX, e.clientY);
      else if (tgt.flock >= 0) {
        if (tgt.book >= 0) app.pressed(tgt.book, e.clientX, e.clientY, { size: tgt.size });
        else { app.went(); flyToFlock(tgt.flock); }
      }
    } else {
      const i = pickNode(e.clientX, e.clientY);
      if (i >= 0) { if (i === ui.sel && performance.now() - lastClick < 450) openPage(i); else select(i); lastClick = performance.now(); }
      else {
        const c = pickFlock(e.clientX, e.clientY);
        if (c >= 0 && relZ() < 3) { select(-1); flyToFlock(c); }
        else select(-1);
      }
    }
  }
  down = null;
});
// A drag that is taken away (another window comes to the front, the system wants the finger) ends where it is.
const letGo = () => { cam.dragging = false; cam.vx = cam.vy = 0; cam.keys.clear(); down = null; };
canvas.addEventListener('pointercancel', letGo);
addEventListener('blur', letGo);
canvas.addEventListener('contextmenu', (e) => {
  if (!app) return;
  e.preventDefault();
  const tgt = resolveTarget(e.clientX, e.clientY);
  if (tgt.own) mine.inspect(e.clientX, e.clientY);
  else if (tgt.named) { pointed = null; if (tgt.book >= 0) app.inspect(tgt.book, e.clientX, e.clientY); else app.inspect(-1, e.clientX, e.clientY); }
  else if (tgt.node !== undefined) app.inspect(tgt.node, e.clientX, e.clientY);
  else if (tgt.flock >= 0 && tgt.book >= 0) app.inspect(tgt.book, e.clientX, e.clientY);
  else app.inspect(-1, e.clientX, e.clientY);
});
canvas.addEventListener('dblclick', (e) => {
  if (!app) return;
  const tgt = resolveTarget(e.clientX, e.clientY);
  if (tgt.own) mine.opened(e.clientX, e.clientY);
  else if (tgt.named && tgt.book >= 0) app.doublePressed(tgt.book, e.clientX, e.clientY, { size: Infinity });
  else if (tgt.node !== undefined) app.doublePressed(tgt.node, e.clientX, e.clientY, { size: tgt.size });
  else if (tgt.flock >= 0 && tgt.book >= 0) app.doublePressed(tgt.book, e.clientX, e.clientY, { size: tgt.size });
  else app.doublePressed(-1, e.clientX, e.clientY);
});
let lastClick = 0;
// The flock whose name or whose birds are here, or that came down from here: a name stands for its flock as long as it can be read.
function nameAt(x, y) {
  return capOrder.find((c) => fst[c].aN > 0.5 && capPrev[c].some((q) => x > q[0] && x < q[2] && y > q[1] && y < q[3])) ?? -1;
}
// The name you pointed at last is still meant while the pointer rests and the view stays, though its flock has flown on with it.
let pointed = null;
const rests = (x, y) => !!pointed && Math.hypot(pointed.x - x, pointed.y - y) < 4 && pointed.from === [cam.x, cam.y, cam.zoom].join();
const point = (x, y) => {
  if (rests(x, y)) return;   // a hand is never quite still
  const c = relZ() < 3 ? nameAt(x, y) : -1;
  pointed = c < 0 ? null : { c, x, y, from: [cam.x, cam.y, cam.zoom].join() };
};
const nameMeant = (x, y) => (relZ() >= 3 ? -1 : rests(x, y) ? pointed.c : nameAt(x, y));
function flockAt(x, y) {
  if (relZ() >= 3) return -1;
  const named = nameMeant(x, y), flies = named >= 0 ? named : pickFlock(x, y);
  return flies >= 0 || !staysDown(false) ? flies : ui.hoverC;
}
// Pressing a flock goes to it, and chooses its book, or what it is named after. Esc goes back to where you were.
let framed = -1, cameFrom = null, freeNow = null;
const namesake = (c) => {
  const books = members[c].filter((i) => TYPES[T.nodeType[i]] === 'work');
  return books.length === 1 ? books[0] : [...books, ...members[c]].find((i) => G.nodes[i].label === cl[c].name) ?? -1;
};
function takeFlock(c, x, y) {
  const book = namesake(c), from = { x: cam.x, y: cam.y, zoom: cam.zoom };
  if (book < 0) { flyToFlock(c); return; }
  app.pressed(book, x, y);
  cameFrom ??= from; framed = c; cam.brought = true;
  frameFlock(freeNow);
}
function giveBack(v) { cam.brought = false; lastFree = null; chromeDirty = true; flyTo(v.x, v.y, v.zoom, REDUCED ? 0 : 1, null, REDUCED ? 0 : 0.7); }
function frameFlock(free) {
  const k = cl[framed], z = clamp(Math.min(free.w, free.h) * 0.42 / k.R, VIEW.mid() * 0.75, VIEW.mid() * 2.2);
  lastFree = free; chromeDirty = true;
  flyTo(k.hx - (free.x + free.w / 2 - W / 2) / z, k.hy + (free.y + free.h / 2 - H / 2) / z, z, REDUCED ? 0 : 1, null, REDUCED ? 0 : 0.85);
}
function flyToFlock(c, done) { if (c < 0 || !cl[c]) return; const k = cl[c]; flyTo(k.hx, k.hy, clamp(Math.min(W, H - 120) * 0.52 / k.R, VIEW.mid() * 0.75, VIEW.mid() * 2.2), 1.1, done); }
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!e.ctrlKey && (e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15)) return;
  if (ui.ambient) stopAmbient();
  if (ui.page >= 0) return;
  if (ui.hoverN >= 0) { ui.hoverN = -1; if (ui.sel < 0) setFocus(-1); }
  if (typeof choreo !== 'undefined') choreo.clearBaseline();
  cam.brought = false;
  const raw = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
  const step = clamp(-raw * (e.ctrlKey ? 0.009 : 0.0011), e.ctrlKey ? -0.12 : -0.26, e.ctrlKey ? 0.12 : 0.26);
  zoomAt(Math.exp(step), e.clientX, e.clientY, true, e.ctrlKey);
}, { passive: false });

// What lay under the pointer when a flock last came down for it.
let landed = null;
/** Its birds come down somewhere else than they flew, so it stays while the pointer rests: or it would lift, come under the pointer and land again, for ever. */
function staysDown(other) {
  if (!landed || ui.hoverC < 0 || Math.abs(cam.logZ - landed.logZ) > 0.02) return false;
  const [x, y] = toScreen(landed.x, landed.y);
  return Math.hypot(pointer.x - x, pointer.y - y) <= (other ? 3 : 40);
}
function updateHover(dt) {
  if (ui.ambient || !pointer.in || cam.dragging || ui.page >= 0) {
    if (!pointer.in && ui.hoverC >= 0) { ui.hoverCleave += dt; if (ui.hoverCleave > 1.2) ui.hoverC = -1; }
    if (ui.hoverN >= 0 && !pointer.in) { ui.hoverN = -1; if (ui.sel < 0) setFocus(-1); }
    return;
  }
  const n = app && nameMeant(pointer.x, pointer.y) >= 0 ? -1 : pickNode(pointer.x, pointer.y);
  if (n !== ui.hoverN) { ui.hoverN = n; if (ui.sel < 0 && !hasAlone()) syncFocus(); }
  canvas.style.cursor = (n >= 0 || (app && (pickLink(pointer.x, pointer.y) >= 0 || flockAt(pointer.x, pointer.y) >= 0))) ? 'pointer' : '';
  const under = n >= 0 ? T.nodeCluster[n] : pickFlock(pointer.x, pointer.y);
  const c = under !== ui.hoverC && staysDown(under >= 0) ? ui.hoverC : under;
  if (c !== ui.hoverCcand) { ui.hoverCcand = c; ui.hoverCt = 0; }
  ui.hoverCt += dt;
  if (c >= 0 && ui.hoverCt > 0.22) {
    ui.hoverC = c; ui.hoverCleave = 0;
    if (c === under) { const [x, y] = toWorld(pointer.x, pointer.y); landed = { x, y, logZ: cam.logZ }; }
  }
  if (c !== ui.hoverC && ui.hoverC >= 0) { ui.hoverCleave += dt; if (ui.hoverCleave > 1.0) ui.hoverC = -1; }
}

function setDeco(on) {
  ui.deco = on;
  document.body.classList.toggle('nodeco', !on);
  toast(on ? 'decoration on — the flocks fly' : 'decoration off — the true layout: roosts, relations, their bands');
}
function resetView() { if (typeof choreo !== 'undefined') choreo.clearBaseline(); select(-1); flyTo(FIT_X, FIT_Y, fitZoom, 1.4); }
// 'a', 'd' and 's' are both WASD pan keys and tap toggles (ambient, decoration, score): a short tap toggles, holding pans.
let dPress = 0, aPress = 0, sPress = 0, uPress = 0;
window.addEventListener('keydown', (e) => {
  if (ui.search || e.ctrlKey || e.metaKey) return;
  if (choreo.proposal && (e.key === 'k' || e.key === 'K')) { choreo.keepProposal(); e.preventDefault(); return; }
  if (choreo.proposal && e.key === 'Escape') { choreo.dismissProposal(); e.preventDefault(); return; }
  if (ui.ambient) { stopAmbient(); e.preventDefault(); return; }     // any key returns control
  if (ui.conduct) return;
  const k = e.key.toLowerCase();
  if (ui.page >= 0) { if (k === 'escape' || k === 'backspace') { e.preventDefault(); closePage(); } return; }
  switch (k) {
    case 'arrowleft': case 'arrowright': case 'arrowup': case 'arrowdown': case 'w':
      cam.fly = null; cam.keys.add(k); e.preventDefault(); return;
    case 'a': case 'd': case 's':
      if (!e.repeat) { if (k === 'a') aPress = performance.now(); else if (k === 'd') dPress = performance.now(); else sPress = performance.now(); }
      cam.fly = null; cam.keys.add(k); return;
    case '+': case '=': zoomBy(1.6); return;
    case '-': case '_': zoomBy(1 / 1.6); return;
    case '0': case 'home': resetView(); return;
    case ' ': ui.hold = !ui.hold; e.preventDefault(); toast(ui.hold ? 'held — every flock comes down to roost' : 'released — they lift'); return;
    case 'p': ui.hud = !ui.hud; $('#hud').classList.toggle('on', ui.hud); chromeDirty = true; return;
    case 'l': case '?': ui.legend = !ui.legend; $('#legend').classList.toggle('on', ui.legend); chromeDirty = true; return;
    case '/': e.preventDefault(); openSearch(); return;
    case 'c': case '@': if (!HOSTEDQ) { e.preventDefault(); openConduct(); } return;
    case '[':
      if (!choreo.stepBack()) toast('nothing to step back');
      else { scoreCollapsed = false; scoreLastActAt = performance.now(); scoreDirty = true; }
      return;
    case ']':
      if (!choreo.stepForward()) toast('at the latest change');
      else { scoreCollapsed = false; scoreLastActAt = performance.now(); scoreDirty = true; }
      return;
    case 'u':
      if (e.repeat) return;
      if (!choreo.untouched) { uPress = performance.now(); choreo.toggleUntouched(true); toast('untouched — the sky as it stood before any agent'); }
      else { uPress = 0; choreo.toggleUntouched(false); toast('the arrangement again'); }
      return;
    case 'z': choreo.revertAll(); toast('reverted — every flock back on the years'); return;
    case 'k': if (choreo.cursor) choreo.direct([{ agent: 'owner', verb: 'keep', params: { name: `${choreo.agentsInPlay().map((a) => a.short).join(' and ') || 'You'}: ${choreo.log[choreo.cursor - 1].text.slice(0, 48)}` }, reason: '' }]); return;
    case 'j': ui.json = !ui.json; if (ui.json) { scoreCollapsed = false; scoreLastActAt = performance.now(); } scoreDirty = true; chromeDirty = true; return;
    case 'i': ui.brief = !ui.brief; if (ui.brief) { scoreCollapsed = false; scoreLastActAt = performance.now(); } scoreDirty = true; chromeDirty = true; return;
    case 'enter': { const i = ui.sel >= 0 ? ui.sel : ui.hoverN; if (i >= 0) { e.preventDefault(); if (ui.sel !== i) select(i); openPage(i); } return; }
    case 'escape':
      if (ui.legend) { ui.legend = false; $('#legend').classList.remove('on'); chromeDirty = true; return; }
      if (ui.sel >= 0) { select(-1); return; }
      if (ui.hold) { ui.hold = false; return; }
      resetView(); return;
  }
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  cam.keys.delete(k);
  if (ui.page >= 0) return;
  if (k === 'd' && dPress && performance.now() - dPress < 250) { cam.vx = 0; setDeco(!ui.deco); }
  if (k === 'a' && aPress && performance.now() - aPress < 250) { cam.vx = 0; startAmbient(); }
  if (k === 's' && sPress && performance.now() - sPress < 250 && !HOSTEDQ && (choreo.log.length || choreo.kept.length)) {
    cam.vy = 0;
    scoreCollapsed = !scoreCollapsed;
    scorePinned = !scoreCollapsed;
    scoreLastActAt = performance.now();
    scoreDirty = true; chromeDirty = true;
  }
  if (k === 'u' && uPress && performance.now() - uPress >= 260 && choreo.untouched) {
    choreo.toggleUntouched(false);
    toast('the arrangement again');
  }
  if (k === 'd') dPress = 0;
  if (k === 'a') aPress = 0;
  if (k === 's') sPress = 0;
  if (k === 'u') uPress = 0;
});
detail.addEventListener('click', (e) => { if (e.target.closest('.open') && ui.sel >= 0) openPage(ui.sel); });
for (const [b, does] of [['#helpbtn', () => !ui.legend], ['#legend', () => false]]) $(b)?.addEventListener('click', (e) => { if (b === '#legend' && !e.target.closest('.shut')) return; ui.legend = does(); $('#legend').classList.toggle('on', ui.legend); chromeDirty = true; });
$('#arr-mark')?.addEventListener('click', (e) => { if (e.target.closest('.u-btn')) toast(choreo.toggleUntouched() ? 'untouched — the sky as it stood before any agent' : 'the arrangement again'); });

let toastT = 0;
function toast(s) { const el = $('#toast'); el.textContent = s; el.classList.add('on'); toastT = 2.8; }

// search
const sInput = $('#search input'), sList = $('#search ol');
let sResults = [], sIdx = 0;
const lowerLabels = G.nodes.map((n) => n.label.toLowerCase());
function openSearch() { ui.search = true; $('#search').classList.add('on'); sInput.value = ''; renderResults(); setTimeout(() => sInput.focus(), 0); chromeDirty = true; }
function closeSearch() { ui.search = false; $('#search').classList.remove('on'); sInput.blur(); chromeDirty = true; }
function renderResults() {
  const q = sInput.value.trim().toLowerCase();
  sResults = [];
  if (q.length) {
    for (const k of cl) if (k.name.toLowerCase().includes(q)) sResults.push({ c: k.c });
    const hits = [];
    for (let i = 0; i < N; i++) { const p = lowerLabels[i].indexOf(q); if (p >= 0) hits.push([i, (p === 0 ? 2 : 0) + (isReal(i) ? 1 : 0) + T.nodeWeight[i]]); }
    hits.sort((a, b) => b[1] - a[1]);
    for (const h of hits.slice(0, 7 - Math.min(2, sResults.length))) sResults.push({ i: h[0] });
  }
  sIdx = 0;
  sList.innerHTML = sResults.map((r, k) => r.c !== undefined
    ? `<li class="${k === 0 ? 'on' : ''}"><i>${esc(cl[r.c].name)}</i> <span>a flock · ${plural(cl[r.c].size, 'bird')}</span></li>`
    : `<li class="${k === 0 ? 'on' : ''}">${esc(labelText(r.i))} <span>${TYPES[T.nodeType[r.i]]} · ${esc(cl[T.nodeCluster[r.i]].name)}</span></li>`).join('');
}
function goResult(r) {
  closeSearch();
  if (!r) return;
  if (r.c !== undefined) {
    select(-1);
    searchFocusC = r.c; searchFocusT = 5.0;
    const k = cl[r.c];
    const z = clamp(Math.min(W, H - 120) * 0.54 / k.R, VIEW.mid() * 0.85, VIEW.mid() * 2.5);
    flyTo(k.hx, k.hy, z, 0.85);
  } else {
    searchFocusC = T.nodeCluster[r.i]; searchFocusT = 5.0;
    select(r.i);
    flyTo(homeX[r.i], homeY[r.i], VIEW.near() * 0.85, 0.9);
  }
}
sInput.addEventListener('input', renderResults);
sInput.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) { e.stopPropagation(); return; }
  if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  else if (e.key === 'Enter') { e.preventDefault(); goResult(sResults[sIdx]); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); sIdx = clamp(sIdx + (e.key === 'ArrowDown' ? 1 : -1), 0, Math.max(0, sResults.length - 1));
    [...sList.children].forEach((li, k) => li.classList.toggle('on', k === sIdx));
  }
  e.stopPropagation();
});

// ------------------------------------------------------------------------------------------------
// Ambient: an autonomous camera that travels along the streams of real relations between flocks;
// flocks come down when it arrives, a real sentence from one of their records is set as a caption,
// and they lift. Over the hour the light goes.
const amb = { leg: null, cur: -1, prev: -1, visits: 0 };
let ambStill = HOURQ * 60;
let ambStartedAt = 0;
const ambCap = $('#ambcap');
function startAmbient() {
  if (ui.ambient || !C) return;
  ui.ambient = true; ambStartedAt = performance.now();
  document.body.classList.add('ambient');
  select(-1); ui.hold = false; cam.fly = null;
  amb.leg = null; amb.visits = 0;
  if (amb.cur < 0) amb.cur = featuredFlock();
  chromeDirty = true;
}
function featuredFlock() {
  if (!cl.length) return -1;
  let best = capOrder[0], bs = -1;
  for (const k of cl) { const sc = k.real / Math.sqrt(Math.max(1, k.size)) * (k.size > 120 && k.size < 420 ? 1 : 0.3); if (sc > bs) { bs = sc; best = k.c; } }
  return best;
}
function stopAmbient() {
  if (!ui.ambient) return;
  ui.ambient = false; ambSettleC = -1;
  document.body.classList.remove('ambient');
  ambCap.classList.remove('on');
  cam.targetLogZ = cam.logZ = Math.log(cam.zoom);
  chromeDirty = true;
}
function nextFlock(c) {
  if (C <= 1) return c;
  const opts = [];
  for (let d = 0; d < C; d++) if (d !== c && d !== amb.prev && W2[c * C + d] > 0) {
    const rich = (cl[d].size >= 95 && cl[d].real >= 12) ? 1.0 : 0.22;
    opts.push([d, W2[c * C + d] / Math.sqrt(cl[d].size) * rich * (0.5 + rng())]);
  }
  opts.sort((a, b) => b[1] - a[1]);
  return opts.length ? opts[Math.floor(rng() * Math.min(4, opts.length))][0] : (c + 1) % C;
}
const usedQuotes = new Set();
function quoteFor(c) {
  const cands = [];
  for (let i = 0; i < N; i++) {
    if (T.nodeCluster[i] !== c || !isReal(i) || usedQuotes.has(i)) continue;
    const ty = A.typeOf(G.nodes[i].ref);
    if (!['passage', 'block', 'memory', 'annotation', 'interpretation', 'discovery', 'chapter', 'hypothesis', 'motif'].includes(ty)) continue;
    const t = A.textOf(G.nodes[i].ref) || '';
    if (t.length < 60) continue;
    cands.push(i);
  }
  if (!cands.length) return null;
  const i = cands[Math.floor(rng() * cands.length)];
  usedQuotes.add(i);
  const paras = (A.textOf(G.nodes[i].ref) || '').split(/\n\n+/).map((s) => s.trim());
  let t = paras.find((p) => p.length >= 80) || paras.reduce((a, b) => (b.length > a.length ? b : a), '');
  if (t.length > 240) { const cut = t.slice(0, 230); const m = cut.lastIndexOf('. '); t = (m > 90 ? cut.slice(0, m + 1) : cut.replace(/\s+\S*$/, '') + ' …'); }
  return { i, text: t, src: A.label(G.nodes[i].ref), prov: A.provenanceOf(G.nodes[i].ref) };
}
function ambCaption(html, cls = '') {
  ambCap.classList.remove('on');
  setTimeout(() => { ambCap.className = cls + ' pos-' + ambPos; ambCap.innerHTML = html; requestAnimationFrame(() => { ambCap.classList.add('on'); chromeDirty = true; }); }, ambCap.innerHTML ? 500 : 0);
}
function flockFact(c, from) {
  const k = cl[c];
  let tie = '';
  if (from >= 0 && W2[from * C + c] > 0) tie = `${plural(W2[from * C + c], 'relation')} cross to it from ${esc(cl[from].name)}`;
  else if (k.partner >= 0) tie = `its strongest tie: ${plural(k.partnerN, 'relation')} with ${esc(cl[k.partner].name)}`;
  return `<i>${esc(k.name)}</i><b>${plural(k.size, 'bird')} · ${fmt(k.real)} from the archive · ${tie}</b>`;
}
function updateAmbient(dt) {
  if (!amb.leg) {
    const first = amb.visits === 0;
    const from = amb.cur;
    const c = first ? amb.cur : nextFlock(amb.cur);
    if (!first) amb.prev = from;
    amb.cur = c; amb.visits++;
    const k = cl[c];
    const wide = !first && amb.visits % 4 === 0;
    // the flock is composed into the upper right at a generous scale; steeper van Wijk arc (rho 1.58)
    // pulls back high enough mid-flight so both departing and arriving flocks stay in view (never empty sky)
    const z = wide ? fitZoom * (1.0 + 0.08 * rng()) : clamp(Math.min(W, H) * (0.37 + 0.05 * rng()) / k.R, fitZoom * 2.2, fitZoom * 6.4);
    const path = flyPath({ x: cam.x, y: cam.y, w: W / cam.zoom }, { x: wide ? FIT_X : k.hx - 0.07 * W / z, y: wide ? FIT_Y : k.hy - 0.05 * H / z, w: W / z }, 1.58);
    const travel = REDUCED ? 0.01 : first ? 3.6 : clamp(path.length * 3.1, 5.5, 8.5);
    if (REDUCED && !first) ambClock = ambStill += 40;              // under reduced motion the hour changes between stills
    amb.leg = { path, t: 0, nx: 0, ny: 0, travel, dwell: first ? 6.4 : 9 + 3 * rng(), wide, c, from: first ? -1 : from, quote: null, capShown: false };
  }
  const L = amb.leg;
  L.t += dt;
  const u = Math.min(1, L.t / L.travel), p = L.path.at(ease5(u));
  if (!L.capShown && u > (L.from < 0 ? 0.05 : 0.35)) { L.capShown = true; ambCaption(L.wide ? `<i>The whole sky</i><b>${plural(N, 'bird')} in ${C} flocks · earlier to the west, later to the east · the agents’ flocks fly higher</b>` : flockFact(L.c, L.from), 'name'); }
  const tt = wallTime;
  // if birds come under the caption, the view steps up and to the right until they are clear of it
  if (u >= 1 && ambInk > 2 && ambBusy > 0.3 && L.nx < 0.3 * W) { const st = REDUCED ? 40 : 160 * dt; L.nx += st; L.ny += st * 0.5; }
  const dr = REDUCED ? 0 : 1;
  const effW = Math.min(p.w, W / (fitZoom * 0.94));
  cam.x = p.x - L.nx * effW / W + dr * Math.sin(tt * 0.071) * 0.012 * effW; cam.y = p.y - L.ny * effW / W + dr * Math.sin(tt * 0.113 + 1.3) * 0.009 * effW;
  cam.zoom = W / (effW * (1 + dr * 0.025 * Math.sin(tt * 0.05)));
  cam.logZ = cam.targetLogZ = Math.log(cam.zoom);
  if (!L.wide && u > 0.55) ambSettleC = L.c;
  if (!L.wide && !L.quote && cl[L.c].S > 0.97) {
    L.quote = quoteFor(L.c) || { none: true };
    if (!L.quote.none) ambCaption(`<p>${md(L.quote.text)}</p><b>${esc(L.quote.src)} — ${PROV_LABEL[L.quote.prov] || L.quote.prov}</b>`, 'quote');
  }
  if (L.t > L.travel + L.dwell) { ambSettleC = -1; amb.leg = null; }
}

// ------------------------------------------------------------------------------------------------
// Legend
// The colours of its signs under a dark sky.
const LIT = { '#2e2c2a': '#efe6d6', '#45423e': '#d3c9b9', '#8a3b1e': '#f0a37e', '#3b3a38': '#b9b2aa', '#241a14': '#fff3dc', '#9c4a22': '#f0b48e', '#17565b': '#9fd6d6', '#6a3570': '#dcb2e6', '#c2421d': '#f2855a', 'rgba(60,58,54,0.55)': 'rgba(211,201,185,0.5)' };
function drawLegend() {
  const dark = document.body.classList.contains('night');
  const marks = document.querySelectorAll('#legend canvas');
  for (const cv of marks) {
    if (!cv.clientWidth) continue;   // the window has no size yet; resize() draws them when it has
    const g = cv.getContext('2d'), w = cv.width = cv.clientWidth * 2, h = cv.height = cv.clientHeight * 2;
    g.scale(2, 2); const W2c = w / 2, H2 = h / 2;
    const m = cv.dataset.m; g.lineCap = 'round';
    const ink = (s) => (g.fillStyle = g.strokeStyle = dark ? LIT[s] || s : s);
    const birdAt = (x, y, s, col, rot = 0) => { g.save(); ink(col); g.translate(x, y); g.rotate(rot); g.scale(s, s); g.beginPath(); g.moveTo(6, 0); g.lineTo(-4, -9); g.lineTo(-1, 0); g.lineTo(-4, 9); g.closePath(); g.fill(); g.beginPath(); g.ellipse(0, 0, 6, 1.6, 0, 0, 6.283); g.fill(); g.restore(); };
    const hline = (y, dash) => { g.setLineDash(dash || []); g.beginPath(); g.moveTo(4, y); g.lineTo(W2c - 4, y); g.stroke(); g.setLineDash([]); };
    if (m === 'flock') {
      // miniature murmuration crescent with darker edge-on fold in the centre
      for (let k = 0; k < 46; k++) {
        const u = (k / 45 - 0.5) * 2;
        const spread = (1 - 0.68 * Math.abs(u)) * 5.2;
        const x = W2c / 2 + u * (W2c * 0.39) + Math.sin(k * 9.3) * 2.2;
        const y = H2 / 2 - Math.cos(u * 1.45) * 3.8 + 2.0 + Math.sin(k * 5.7) * spread;
        const fold = Math.exp(-Math.pow((u - 0.08) * 3.2, 2));
        ink(`rgba(${dark ? '239,230,214' : '26,24,26'},${(0.32 + 0.58 * fold).toFixed(2)})`);
        g.beginPath(); g.arc(x, y, 0.85 + 0.45 * fold, 0, 6.283); g.fill();
      }
    } else if (m === 'lantern') {   // afloat on the water at dusk
      const deep = g.createLinearGradient(0, 0, 0, H2); deep.addColorStop(0, 'rgb(74, 54, 92)'); deep.addColorStop(1, 'rgb(26, 19, 48)'); g.fillStyle = deep; g.fillRect(3, 0, W2c - 6, H2);
      for (const [x, y, s] of [[13, 7, 0.8], [33, 11, 1.1], [52, 8, 0.9]]) {
        const lit = g.createRadialGradient(x, y, 0, x, y, 8 * s); lit.addColorStop(0, 'rgba(255, 196, 110, .75)'); lit.addColorStop(1, 'rgba(255, 118, 60, 0)'); g.fillStyle = lit; g.fillRect(x - 8 * s, y - 8 * s, 16 * s, 16 * s);
        g.fillStyle = '#ffe9b4'; g.beginPath(); g.roundRect(x - 2 * s, y - 2.6 * s, 4 * s, 5 * s, [1.6 * s, 1.6 * s, 0.7 * s, 0.7 * s]); g.fill();
        g.fillStyle = 'rgba(255, 186, 104, .45)'; g.fillRect(x - 2.2 * s, y + 4 * s, 4.4 * s, 0.8);
      }
    } else if (m === 'bird') birdAt(W2c / 2, H2 / 2, 1, '#1c1b1d');
    else if (m === 'gbird') birdAt(W2c / 2, H2 / 2, 0.9, 'rgba(28,27,29,0.72)');
    else if (m === 'follow') birdAt(W2c / 2, H2 / 2, 0.62, 'rgba(28,27,29,0.42)');
    else if (m === 'stream') {
      for (let k = 0; k < 26; k++) { const t = k / 25 + Math.sin(k * 3.7) * 0.01; const x = 6 + t * (W2c - 12), y = H2 - 5 - Math.sin(t * Math.PI) * (H2 - 10) + Math.sin(k * 7.1) * 1.4; ink('rgba(32,30,30,0.75)'); g.beginPath(); g.ellipse(x, y, 3.2, 0.9, -0.5 + t, 0, 6.283); g.fill(); }
    } else if (m === 'node') { ink('#2e2c2a'); g.beginPath(); g.arc(W2c / 2, H2 / 2, 3.2, 0, 6.283); g.fill(); }
    else if (m === 'gen') { ink('#8d8985'); g.beginPath(); g.arc(W2c / 2, H2 / 2, 2.4, 0, 6.283); g.fill(); }
    else if (m === 'hub') {
      ink('#2e2c2a'); g.beginPath(); g.arc(W2c / 2, H2 / 2, 5, 0, 6.283); g.fill();
      g.lineWidth = 0.8; g.globalAlpha = 0.6; g.beginPath(); g.arc(W2c / 2, H2 / 2, 8, 0, 6.283); g.stroke(); g.globalAlpha = 1;
    } else if (m === 'roost') {
      ink('#2e2c2a'); for (let k = 0; k < 34; k++) { const r = 1.55 * Math.sqrt(k + 1.1), th = k * 2.39996; g.beginPath(); g.arc(W2c / 2 + (k ? r * Math.cos(th) : 0), H2 / 2 + (k ? r * Math.sin(th) : 0), k ? 0.8 : 1.8, 0, 6.283); g.fill(); }
    } else if (m === 'hyp') { ink('#8a3b1e'); g.lineWidth = 1.6; g.beginPath(); g.arc(W2c / 2, H2 / 2, 4.5, 0, 6.283); g.stroke(); }
    else if (m.startsWith('prov-')) { ink(['#3b3a38', '#241a14', '#9c4a22', '#17565b', '#6a3570'][+m.slice(5)]); g.beginPath(); g.arc(W2c / 2, H2 / 2, 4, 0, 6.283); g.fill(); }
    else if (m === 'bundle') { ink('rgba(60,58,54,0.55)'); g.beginPath(); g.moveTo(4, H2 / 2); g.quadraticCurveTo(W2c / 2, H2 / 2 - 7, W2c - 4, H2 / 2); g.quadraticCurveTo(W2c / 2, H2 / 2 + 3, 4, H2 / 2); g.fill(); }
    else if (m === 'k-contains') { ink('#45423e'); g.lineWidth = 0.7; hline(H2 / 2 - 1.1); hline(H2 / 2 + 1.1); }
    else if (m === 'k-wrote') { ink('#45423e'); g.lineWidth = 1.3; hline(H2 / 2); }
    else if (m === 'k-echoes') { ink('#45423e'); g.lineWidth = 0.8; hline(H2 / 2); }
    else if (m === 'k-annotates') { ink('#45423e'); g.lineWidth = 0.7; hline(H2 / 2); for (let x = 6; x < W2c - 4; x += 7) { g.beginPath(); g.arc(x, H2 / 2, 1.4, 0, 6.283); g.fill(); } }
    else if (m === 'k-cites') { ink('#45423e'); g.lineWidth = 0.8; hline(H2 / 2); for (let x = 6; x < W2c - 4; x += 8) { g.beginPath(); g.moveTo(x, H2 / 2 - 2.4); g.lineTo(x, H2 / 2 + 2.4); g.stroke(); } }
    else if (m === 'k-recalls') { ink('#45423e'); g.lineWidth = 0.8; hline(H2 / 2, [9, 4]); }
    else if (m === 'k-drafts') { ink('#45423e'); g.lineWidth = 0.8; hline(H2 / 2, [7, 2.5, 1.2, 2.5]); }
    else if (m === 'inf' || m === 'inf2') { ink('#9c4a22'); const per = m === 'inf' ? 3.6 : 9; for (let x = 4; x < W2c - 4; x += per) { g.beginPath(); g.arc(x, H2 / 2, 0.8, 0, 6.283); g.fill(); } }
    else if (m === 'bridge') { ink('#c2421d'); g.lineWidth = 1.5; g.beginPath(); g.moveTo(4, H2 - 4); g.quadraticCurveTo(W2c / 2, -4, W2c - 4, H2 - 4); g.stroke(); }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
}

// ------------------------------------------------------------------------------------------------
// HUD
const hud = $('#hud');
const ftimes = [];
let gpuMs = 0, hudClock = 0, cpuMs = 0;
function hudUpdate(dt) {
  ftimes.push(dt * 1000); if (ftimes.length > 240) ftimes.shift();
  if ((hudClock += dt) < 0.25 || !ui.hud) return;
  hudClock = 0;
  const s = [...ftimes].sort((a, b) => a - b), avg = ftimes.reduce((a, b) => a + b, 0) / ftimes.length;
  hud.innerHTML = `frame ${avg.toFixed(2)} ms · p95 ${s[Math.floor(s.length * 0.95)].toFixed(2)} · ${(1000 / avg).toFixed(0)} fps<br>` +
    `gpu ${timerExt ? gpuMs.toFixed(2) + ' ms' : 'n/a'} · cpu ${cpuMs.toFixed(2)} ms<br>` +
    `${fmt(N)} nodes · ${fmt(E)} edges · ${fmt(P)} birds · ${R_N} roosts · ${canvas.width}×${canvas.height}<br>sun ${sunEl.toFixed(1)}°`;
}
function gpuBegin() {
  if (!timerExt || !ui.hud) return null;
  const q = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q); return q;
}
function gpuEnd(q) {
  if (!q) return;
  gl.endQuery(timerExt.TIME_ELAPSED_EXT); gpuQ.pending.push(q);
  while (gpuQ.pending.length) {
    const h = gpuQ.pending[0];
    if (!gl.getQueryParameter(h, gl.QUERY_RESULT_AVAILABLE)) break;
    const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
    if (!disjoint) gpuMs = gpuMs * 0.85 + (gl.getQueryParameter(h, gl.QUERY_RESULT) / 1e6) * 0.15;
    gl.deleteQuery(h); gpuQ.pending.shift();
  }
}

// ------------------------------------------------------------------------------------------------
// Start-up: deterministic views, the arrival, and "enter from where you were"
let startSettled = false;
function findNode(q) {
  if (!q) return -1;
  let i = G.nodes.findIndex((n) => n.ref === q || n.id === q);
  if (i < 0) { const f = q.toLowerCase(); i = G.nodes.findIndex((n) => n.label.toLowerCase().includes(f) && n.ref); }
  if (i < 0) { const f = q.toLowerCase(); i = G.nodes.findIndex((n) => n.label.toLowerCase().includes(f)); }
  return i;
}
function initialView() {
  const fromI = findNode(FROMQ);
  if (ZOOMQ === 'mid' || ZOOMQ === 'near' || FOCUSQ || fromI >= 0 || !DECOQ) { arrivalOn = false; startSettled = true; }
  let fx = FIT_X, fy = FIT_Y, fz = fitZoom;
  if (ZOOMQ === 'mid') fz = VIEW.mid(); if (ZOOMQ === 'near') fz = VIEW.near();
  if ((ZOOMQ === 'mid' || ZOOMQ === 'near') && C > 0) { const k = cl[featuredFlock()]; if (k) { fx = k.cx; fy = k.cy; } }
  if (FOCUSQ) {
    const f = FOCUSQ.toLowerCase();
    const c = cl.find((k) => k.name.toLowerCase() === f || k.motif === FOCUSQ || G.clusters[k.c].id === FOCUSQ);
    const i = c ? -1 : findNode(FOCUSQ);
    if (i >= 0) { fx = homeX[i]; fy = homeY[i]; if (!ZOOMQ) fz = VIEW.near(); ui.sel = i; setFocus(i); }
    else if (c) { fx = c.cx; fy = c.cy; if (!ZOOMQ) fz = clamp(Math.min(W, H - 120) * 0.46 / c.R, VIEW.mid() * 0.6, VIEW.mid() * 2.2); ui.hoverC = -1; }
  }
  if (fromI >= 0) { fx = homeX[fromI]; fy = homeY[fromI]; fz = VIEW.near() * 1.4; ui.sel = fromI; setFocus(fromI); }
  cam.x = fx; cam.y = fy; cam.zoom = fz; cam.logZ = cam.targetLogZ = Math.log(fz);
  if (startSettled) {
    settleTargets();
    for (const k of cl) { k.S = k.Se = k.Starget; k.arr = 1; }
    if (ui.sel >= 0) { fShownG.set(fTargetG); fShownR.set(fTargetR); focusDirty = true; updateFocus(0); }
    uploadClusters();
    if (P > 0) for (let s = 0; s < 480; s++) simStep();
  } else {
    // the arrival is already under way in the first frame: no empty sky
    updateSettle(0); uploadClusters();
    if (P > 0) for (let s = 0; s < 96; s++) { simStep(); if (s % 12 === 0) { updateSettle(12 * SIM_DT); uploadClusters(); } }
  }
  if (ui.sel >= 0) openDetail(ui.sel);
  if (fromI >= 0) {
    // we come from its page: the page is there at first, then folds back into the bird, and the camera pulls back
    ui.page = fromI; pageEl.innerHTML = pageHTML(fromI); pageEl.classList.add('on'); document.body.classList.add('paged');
    setTimeout(() => { closePage(() => flyToFlock(T.nodeCluster[fromI])); if (sched) sched.wake(); }, 900);
  }
}
// ------------------------------------------------------------------------------------------------
// The agents' hand: the choreographer (js/choreo.js) and its record, the score
const notation = $('#notation'), ng = notation.getContext('2d');
let markDirty = true, scoreDirty = true, notationOn = false, notationRects = [];
let scoreCollapsed = false, scoreLastActAt = 0, scoreHover = false, scorePinned = false;
function snapshotView() {
  const dest = cam.fly && cam.fly.dest;
  return { x: dest ? dest.x : cam.x, y: dest ? dest.y : cam.y, zoom: dest ? dest.zoom : cam.zoom, sel: ui.sel };
}
const choreo = makeChoreo({
  cl, C, W2, cst, pairs, WX, WX0, TEMPO, REDUCED,
  fit: () => [FIT_X, FIT_Y], fitZoom: () => fitZoom, W: () => W, H: () => H, embed: () => EMBEDQ || HOSTEDQ, uiScale: () => uiScale,
  inkIn, horizonY: () => HORIZON_Y, isHot: (c) => isFlockHot(c),
  rightClear: (y) => { const s = $('#score'); if (!HOSTEDQ && s && s.classList.contains('on')) { const r = s.getBoundingClientRect(); if (y >= r.top - 16 && y <= r.bottom + 16) return r.left - 12; } return W - 18; },
  flyTo, sunBase: () => sunBase, mood: moodNow,
  snapshot: snapshotView,
  restore: (snap, instant, cameraOnly) => {
    if (!snap) return;
    if (!ui.ambient) flyTo(snap.x, snap.y, snap.zoom, instant ? 0 : 1, null, instant ? 0 : 0.38);
    if (!cameraOnly && snap.sel !== undefined && snap.sel !== ui.sel) select(snap.sel, false);
  },
  uploadPairs: () => { if (!NP) return; pairs.forEach((p, k) => { pairD[(2 * NP + k) * 4] = p.onT; pairD[(2 * NP + k) * 4 + 1] = p.sent ? 1 : 0; }); gl.bindTexture(gl.TEXTURE_2D, tPair); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, Math.max(1, NP), 3, RGBA, F, pairD); },
  changed: (info) => {
    markDirty = scoreDirty = true; chromeDirty = true;
    if (info && info.fromDirect) { scoreCollapsed = false; scorePinned = false; scoreLastActAt = performance.now(); }
    if (typeof updateArrMark === 'function') updateArrMark();
  },
  selected: () => ({ node: ui.sel >= 0 ? G.nodes[ui.sel].label : null, flock: targetFlock() }),
  inView: (c) => { if (!cl[c]) return false; const k = cl[c], [x, y] = toScreen(k.cx, k.cy); return x > -k.r * cam.zoom && x < W + k.r * cam.zoom && y > -k.r * cam.zoom && y < H + k.r * cam.zoom; },
  counts: () => `${plural(N, 'bird')} in ${C} flocks, ${R_N} roosts, ${fmt(E)} relations`,
  yearSpan: () => (C > 0 ? `${fmtYear(YEAR_LO)}–${fmtYear(YEAR_HI)}` : 'empty'),
  zoomWord: () => (relZ() < 1.6 ? 'far' : relZ() < 6 ? 'mid' : 'near'),
});
// the flock an agent is asked about: the selected record's, the hovered, the ambient one, or the featured
function targetFlock() {
  if (ui.sel >= 0) return T.nodeCluster[ui.sel];
  if (ui.hoverC >= 0) return ui.hoverC;
  if (lastFlock >= 0) return lastFlock;
  if (amb.cur >= 0) return amb.cur;
  return featuredFlock();
}
let lastFlock = -1;
const isFlockHot = (c) => c === ui.hoverC || (c === ui.hoverCcand && ui.hoverCt > 0.05) || (ui.sel >= 0 && T.nodeCluster[ui.sel] === c);
function updateMarks() {
  markDirty = false;
  cl.forEach((k, c) => {
    const hot = !ui.ambient && isFlockHot(c);
    const folded = ui.deco && choreo.isFolded(c);
    const mk = ui.deco ? choreo.markOf(c, { hover: hot }) : null;
    const noteDetail = hot && ui.deco ? (choreo.noteOf(c)?.detail || '') : '';
    const glyphHtml = (!hot && mk && mk.glyph && !mk.text) ? `<span class="ag-g h-${mk.ag.cls}">${esc(mk.glyph)}</span>` : '';
    const lineText = mk && mk.text ? mk.text : '';
    const key = (hot ? '1' : '0') + '|' + (folded ? 'f' : '0') + '|' + noteDetail + '|' + (mk ? mk.ag.cls + ':' + mk.glyph + ':' + lineText : '');
    if (fst[c].mk === key) return;
    fst[c].mk = key;
    caps[c].classList.toggle('folded', folded);
    caps[c].firstChild.innerHTML = esc(fitName(k.name, 48)) + glyphHtml;
    const countLine = noteDetail || (k.real < k.size ? `${plural(k.size, 'bird')} · ${fmt(k.real)} from the archive` : '');   // that all of them are goes without saying
    fst[c].hasLine = !!lineText || (hot && !!countLine);
    if (hot && countLine && lineText) caps[c].lastChild.innerHTML = `${esc(countLine)} · <span class="by h-${mk.ag.cls}">${esc(lineText)}</span>`;
    else if (hot && countLine) caps[c].lastChild.innerHTML = esc(countLine);
    else if (lineText) caps[c].lastChild.innerHTML = `<span class="by h-${mk.ag.cls}">${esc(lineText)}</span>`;
    else caps[c].lastChild.innerHTML = '';
    fst[c].cw = 0; fst[c].gen = -1;
  });
}
function drawNotationLayer() {
  const want = ui.deco && (choreo.active() || choreo.proposal) && !choreo.untouched;
  if (!want && !notationOn) return;
  const w = Math.round(W * finest()), h = Math.round(H * finest());
  if (notation.width !== w || notation.height !== h) { notation.width = w; notation.height = h; }
  ng.clearRect(0, 0, w, h);
  notationOn = want;
  notationRects = [];
  if (!want) return;
  ng.globalAlpha = 1 - smooth(4, 7, relZ());
  notationRects = choreo.drawNotation(ng, toScreen, cam.zoom, isDarkAt, finest(), capRects);
}
const scoreEl = $('#score'), arrMarkEl = $('#arr-mark');
const verbWord = (d) => d.verb;
let lastScoreLen = -1, lastScoreCur = -1, arrMarkKey = '';
function updateArrMark() {
  // Keep only one arrangement stamp on screen: when #score is shown (expanded or collapsed to its one-line stamp),
  // #arr-mark stays hidden so "arranged by X" is never repeated in two corners. In hosted mode, all chrome is hidden.
  const scoreShown = !HOSTEDQ && !ui.ambient && (choreo.log.length || choreo.kept.length);
  const show = !HOSTEDQ && !scoreShown && ui.deco && ui.page < 0 && (choreo.active() || choreo.untouched) && !(ui.ambient && choreo.proposal);
  const ags = show ? choreo.agentsInPlay() : [];
  const isNight = document.body.classList.contains('night');
  const key = show ? `${choreo.untouched ? 'u' : 'a'}|${ags.map((a) => a.cls).join(',')}|${choreo.proposal ? 1 : 0}|${isNight ? 1 : 0}` : '';
  if (key === arrMarkKey) return;
  arrMarkKey = key;
  arrMarkEl.classList.toggle('on', show);
  if (!show) { chromeDirty = true; return; }
  if (choreo.untouched) {
    arrMarkEl.style.borderLeftColor = isNight ? 'rgba(246,238,224,.55)' : 'var(--ink2)';
    arrMarkEl.innerHTML = `showing untouched sky · <button type="button" class="u-btn"><kbd>U</kbd> arrangement</button>`;
  } else {
    const primary = ags[0];
    arrMarkEl.style.borderLeftColor = primary ? (isNight ? primary.night : primary.col) : 'var(--ink2)';
    arrMarkEl.innerHTML = `arranged by ${ags.map((a) => `<span class="h-${a.cls}">${a.short}</span>`).join(', ') || 'you'}${choreo.proposal ? ' (proposal)' : ''} · <button type="button" class="u-btn"><kbd>U</kbd> untouched</button>`;
  }
  chromeDirty = true;
}
function syncPreScrollHint() {
  const pre = scoreEl.querySelector('pre'), hint = scoreEl.querySelector('.scrollhint');
  if (!pre || !hint) return;
  const more = pre.scrollHeight > pre.clientHeight + 2 && pre.scrollTop + pre.clientHeight < pre.scrollHeight - 4;
  hint.classList.toggle('on', more);
}
function renderScore() {
  updateArrMark();
  if (!scoreDirty) return; scoreDirty = false;
  const log = choreo.log, cur = choreo.cursor;
  const show = !HOSTEDQ && (log.length || choreo.kept.length);
  scoreEl.classList.toggle('on', !!show && !ui.ambient);
  const wantCollapsed = scoreCollapsed && !scoreHover && !ui.brief && !ui.json;
  scoreEl.classList.toggle('collapsed', !!show && wantCollapsed);
  scoreEl.classList.toggle('wide', !!(ui.brief || ui.json));
  if (!show) return;
  const prevOl = scoreEl.querySelector('ol'), prevPre = scoreEl.querySelector('pre');
  const olTop = prevOl ? prevOl.scrollTop : 0, preTop = prevPre ? prevPre.scrollTop : 0;
  const ags = choreo.agentsInPlay();
  const primary = ags[0];
  const multi = ags.length > 1;
  const dotCol = choreo.untouched ? '#4a4542' : (primary ? primary.col : '#4a4542');
  const stampLabel = choreo.untouched
    ? `Showing untouched sky`
    : cur
      ? `Arranged by ${ags.map((a) => `<span class="h-${a.cls}">${a.short}</span>`).join(', ') || 'you'}`
      : `As it stood`;
  const stampHtml = `<div class="stamp"><span class="s-dot" style="background:${dotCol}"></span><span>${stampLabel}</span><span class="s-act">· <kbd>S</kbd> score · <button type="button" data-u="1"><kbd>U</kbd> ${choreo.untouched ? 'arranged' : 'untouched'}</button></span></div>`;
  const head = choreo.untouched ? 'Score · showing the sky untouched' : cur ? `Score · arranged by ${ags.map((a) => `<span class="h-${a.cls}">${a.short}</span>`).join(', ') || 'you'}` : 'Score · the sky as it stood';
  const rows = log.map((e, i) => {
    const ag = AGENTS[e.d.agent === 'claude' ? 'claude-code' : e.d.agent];
    const whoPrefix = multi && ag ? `<span class="h-${ag.cls}">${ag.short}</span> ` : '';
    return `<li class="${i < cur ? 'on' : 'off'}${e.refused ? ' ref' : ''}"><span class="n">${i + 1}</span><span class="v">${esc(verbWord(e.d))}</span> ${e.refused ? `<span class="h-${ag ? ag.cls : 'owner'}">${ag ? ag.short : esc(e.d.agent)}</span> refused: ${esc(e.refused)}` : whoPrefix + esc(e.text)}${e.d.reason && !e.refused ? ` <q class="h-${ag ? ag.cls : 'owner'}">${esc(e.d.reason)}</q>` : ''}</li>`;
  }).join('');
  const keptHtml = choreo.kept.length ? `<div class="kept">kept: ${choreo.kept.map((v, i) => `<a data-v="${i}">${i + 1} · ${esc(v.name)}</a>`).join(' ')}</div>` : '';
  const hasPre = !!(ui.json || ui.brief);
  scoreEl.innerHTML = `${stampHtml}<h4>${head}</h4><ol>${rows}</ol>${keptHtml}<div class="keys"><kbd>[</kbd><kbd>]</kbd> step · <kbd>U</kbd> untouched · <kbd>Z</kbd> revert · <kbd>K</kbd> keep · <kbd>J</kbd> JSON · <kbd>I</kbd> reads · <kbd>S</kbd> fold</div>${ui.json ? `<pre>${esc(choreo.json())}</pre>` : ''}${ui.brief ? `<pre class="brief">${esc(choreo.describe())}</pre>` : ''}${hasPre ? '<div class="scrollhint">scroll for more ↓</div>' : ''}`;
  const ol = scoreEl.querySelector('ol'), pre = scoreEl.querySelector('pre');
  if (ol) {
    if (log.length !== lastScoreLen || cur !== lastScoreCur) ol.scrollTop = ol.scrollHeight;
    else ol.scrollTop = olTop;
  }
  if (pre) {
    pre.scrollTop = preTop;
    pre.addEventListener('scroll', syncPreScrollHint, { passive: true });
    requestAnimationFrame(syncPreScrollHint);
  }
  lastScoreLen = log.length; lastScoreCur = cur;
}
scoreEl.addEventListener('mouseenter', () => { scoreHover = true; if (scoreCollapsed) { scoreDirty = true; chromeDirty = true; } });
scoreEl.addEventListener('mouseleave', () => { scoreHover = false; if (scoreCollapsed) { scoreDirty = true; chromeDirty = true; } else { scoreLastActAt = Math.min(scoreLastActAt, performance.now() - 1500); } });
scoreEl.addEventListener('click', (e) => {
  if (e.target.closest('[data-u]')) { toast(choreo.toggleUntouched() ? 'untouched — the sky as it stood before any agent' : 'the arrangement again'); return; }
  const a = e.target.closest('[data-v]'); if (a) { choreo.recall(+a.dataset.v); return; }
  if (scoreEl.classList.contains('collapsed')) { scoreCollapsed = false; scorePinned = true; scoreLastActAt = performance.now(); scoreDirty = true; chromeDirty = true; }
});
let briefClock = 0;
// the summons: one typeset line, "@claude gather"
// Lock the target flock when the prompt opens so it always acts on what the person chose.
const cInput = $('#conduct input'), cList = $('#conduct ol');
let cOpts = [], cIdx = 0, conductTarget = -1;
function openConduct() { if (!C) return; conductTarget = targetFlock(); ui.conduct = true; $('#conduct').classList.add('on'); cInput.value = ''; renderConduct(); setTimeout(() => cInput.focus(), 0); chromeDirty = true; }
function closeConduct() { ui.conduct = false; $('#conduct').classList.remove('on'); cInput.blur(); chromeDirty = true; }
function renderConduct() {
  const t = conductTarget >= 0 ? conductTarget : targetFlock(), q = cInput.value.toLowerCase().trim();
  if (t < 0 || !cl[t]) return;
  const all = [];
  for (const r of choreo.REQUESTS) for (const a of ['claude-code', 'codex', 'antigravity']) all.push({ a, r, text: `@${a === 'claude-code' ? 'claude' : a} ${r.label(t)}` });
  cOpts = all.filter((o) => !q || q.split(/\s+/).every((w) => o.text.toLowerCase().includes(w))).slice(0, 9); cIdx = 0;
  $('#conduct label').textContent = `Ask an agent to arrange the sky · about ${cl[t].name}`;
  cList.innerHTML = cOpts.map((o, i) => `<li class="${i === cIdx ? 'on' : ''}"><span class="h-${AGENTS[o.a].cls}">@${o.a === 'claude-code' ? 'claude' : o.a}</span> ${esc(o.r.label(t))}</li>`).join('');
}
cInput.addEventListener('input', renderConduct);
cInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeConduct(); e.preventDefault(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { cIdx = (cIdx + (e.key === 'ArrowDown' ? 1 : cOpts.length - 1)) % Math.max(1, cOpts.length); cList.querySelectorAll('li').forEach((li, i) => li.classList.toggle('on', i === cIdx)); e.preventDefault(); return; }
  if (e.key === 'Enter' && cOpts[cIdx]) { const o = cOpts[cIdx]; const tgt = conductTarget >= 0 ? conductTarget : targetFlock(); closeConduct(); request(o.a, o.r.id, tgt); e.preventDefault(); }
  e.stopPropagation();
});
function request(agent, req, t = targetFlock()) { if (!C || t < 0 || !cl[t]) return Promise.resolve({ ok: false, applied: 0, refused: [] }); const before = snapshotView(); select(-1); lastFlock = t; return choreo.direct(choreo.compose(agent, req, t), { before }); }
// ambient: now and then an agent proposes an arrangement of its own
const propEl = $('#proposal');
let propClock = 0, propN = 0, propT = 0;
function updateProposal(dt) {
  const P = choreo.proposal;
  propEl.classList.toggle('on', !!P && ui.deco);
  if (P) {
    if (!propEl.dataset.k || propEl.dataset.k !== String(propN)) {
      propEl.dataset.k = String(propN);
      const ag = AGENTS[P.agent];
      propEl.innerHTML = `<span class="who h-${ag.cls}">${ag.short} proposes</span><p>${esc(P.reason)}</p><b><kbd>K</kbd> keep it · <kbd>Esc</kbd> let it go</b>`;
    }
    propT += dt;
    if (propT > (REDUCED ? 30 : 22)) choreo.dismissProposal();
    return;
  }
  if (!ui.ambient) { propClock = 0; return; }
  propClock += dt;
  if (propClock > (propN === 0 ? 20 : 48) && amb.cur >= 0) {
    propClock = 0; propT = 0;
    const agent = ['antigravity', 'claude-code', 'codex'][propN % 3], req = ['gather', 'light', 'connect', 'order'][Math.floor(propN / 3 + propN) % 4];
    propN++;
    choreo.propose(agent, req, amb.cur);
    amb.leg = { path: flyPath({ x: cam.x, y: cam.y, w: W / cam.zoom }, { x: FIT_X, y: FIT_Y, w: W / fitZoom }, 1.45), t: 0, nx: 0, ny: 0, travel: REDUCED ? 0.01 : 4.2, dwell: 20, wide: true, c: amb.cur, from: -1, quote: { none: true }, capShown: true };
    ambCap.classList.remove('on'); ambSettleC = -1;
  }
}
initialView();
initDone = true;
if (AMBQ) startAmbient();
if (!ui.deco) { document.body.classList.add('nodeco'); }
if (!HUDQ) document.body.classList.add('nohud');
if (EMBEDQ) document.body.classList.add('embed');
if (HOSTEDQ) document.body.classList.add('hosted');
{
  const sign = (m) => `<canvas data-m="${m}"></canvas>`;
  writeKey(mine.whole || G, {
    name: 'Murmuration', notes: sign('lantern'), strand: thread('#ffd79a', 'rgb(34, 20, 44)'),
    things: [[sign('flock'), 'a book, in flight'], [sign('roost'), 'a book, landed'], [sign('hub'), 'book or author'], [sign('node'), 'what is in them']],
    thing: (t) => t === 'hypothesis' || t === 'discovery' ? sign('hyp') : '',
    hand: (p) => sign('prov-' + PROVS.indexOf(p)),
    ties: [[sign('bundle'), 'many ties together']],
    tie: (k) => sign(k === 'bridges' ? 'bridge' : k === 'inferred' ? 'inf' : k === 'links' ? 'k-echoes' : 'k-' + k),
  });
}
drawLegend();
// Until its face has come a name is as wide as another one: it is measured again, and put in its place again.
const faceCame = () => { lw.fill(0); lh.fill(0); lwDom.fill(0); for (const f of fst) { f.cw = 0; f.gen = -1; f.so = null; } drawLegend(); chromeDirty = true; if (sched) sched.nudge(); };
document.fonts.ready.then(faceCame); document.fonts.addEventListener('loadingdone', faceCame);

// ------------------------------------------------------------------------------------------------
let last = performance.now(), rmSig = NaN, grabReq = null, sched = null;
let lastNightCls = null, lastDarkTopCls = null, lastCloseCls = null;
// for the reduced-motion probe: the share of pixels that change by more than 8 levels over ms of idle
const grab = () => new Promise((res) => { grabReq = res; if (sched) sched.nudge(); });
async function motionOver(ms = 1000) {
  const a = await grab(); await new Promise((r) => setTimeout(r, ms)); const b = await grab();
  let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 8) n++;
  return +(100 * n / (a.length / 4)).toFixed(2);
}
function frame(now, dt, wind) {
  last = now; lastDt = dt; wallTime += dt; decoTime += dt * wind;
  const c0 = performance.now();
  if (ui.ambient) updateAmbient(dt); else updateCamera(dt);
  updateHover(dt);
  const focusGoal = focusActive() ? 1 : 0;
  focusOn = REDUCED || Math.abs(focusGoal - focusOn) < 0.01 ? focusGoal : focusOn + (focusGoal - focusOn) * (1 - Math.exp(-dt / 0.12));
  if (!focusGoal && focusOn < 0.02) focusOn = 0;
  if (pinSettleT > 0) pinSettleT = Math.max(0, pinSettleT - dt);
  updateFocus(dt);
  lookBack(dt);
  updateSettle(dt);
  const flatGoal = ui.deco ? 0 : 1;
  ui.flat = REDUCED || Math.abs(flatGoal - ui.flat) < 0.005 ? flatGoal : ui.flat + (flatGoal - ui.flat) * (1 - Math.exp(-dt / 0.45));
  // the light: dusk, or an hour later, or the ambient hour
  hour = REDUCED || made || Math.abs(hourNow() - hour) < 0.002 ? hourNow() : hour + (hourNow() - hour) * (1 - Math.exp(-dt / 0.9));
  if (ui.ambient && !REDUCED) ambClock += dt;
  sunBase = ui.ambient || HOURQ ? sunForHour(ambClock) : mix(SUN0, LATE, hour);
  choreo.update(dt);
  sunEl = WX.sunSet ? WX.sun : sunBase;
  night = smooth(-5.0, -9.0, sunEl);
  uploadClusters();
  const q = gpuBegin();
  if (REDUCED) {
    // a still: the simulation runs only when something changed, all at once, with the clock stopped
    let sig = (ui.deco ? 1 : 0) + (focusDirty ? 0.5 : 0) + focusNode * 1e-3 + linkEdge * 1e-4 + (litSet ? 0.009 + litSet.size * 0.017 : 0) + WX.wind * 13;
    for (const k of cl) sig += k.S * 1.3 + k.cx * 1e-3 + k.cy * 7e-3 + k.scale * 3 + k.mass * 5 + k.dim * 7 + k.gild * 11 + k.c * k.S;
    for (const p of pairs) sig += p.onT * 0.37;
    if (came.on) sig += 1e4 + came.at + came.version * 1e5;
    if (sig !== rmSig || focusDirty) {
      rmSig = sig; const t0 = simTime;
      for (let s = 0; s < 300; s++) simStep(s === 0 ? 1 : 0);
      simTime = t0;
    }
  } else {
    const simScale = (settleBusy || past.stir > 0 || focusDirty || pinSettleT > 0 || choreo.busy() || ui.ambient) ? 1 : wind;
    if (grain < 1 && simScale > 0) {
      // Where the computer is too slow for all of it while the camera travels, the birds take one long step for a picture (two
      // below 28 pictures a second) and not several short ones: every step costs nearly as much as drawing them.
      const t = dt * simScale, n = t * 28 > 1 ? 2 : 1;
      for (let s = 0; s < n; s++) simStep(s === 0 ? 1 : 0, t / n);
      simAcc = 0;
    } else if (simScale >= 0.999) {
      simAcc += dt;
      let steps = 0;
      while (simAcc >= SIM_DT && steps < 8) { simStep(steps === 0 ? 1 : 0, SIM_DT); simAcc -= SIM_DT; steps++; }
      if (steps === 8) simAcc = 0;
    } else if (simScale > 0) {
      let rem = dt * simScale;
      let steps = 0;
      while (rem > 1e-5 && steps < 4) {
        const sDt = Math.min(SIM_DT, rem);
        simStep(steps === 0 ? 1 : 0, sDt);
        rem -= sDt; steps++;
      }
      simAcc = 0;
    } else {
      simAcc = 0;
    }
  }
  render();
  if (grabReq) { const g = grabReq; grabReq = null; const px = new Uint8Array(canvas.width * canvas.height * 4); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px); g(px); }
  gpuEnd(q);
  if (chromeDirty || (chromeClock += dt) > 0.5) { chromeDirty = false; chromeClock = 0; measureChrome(); }
  updateMarks();
  placeCaptions(dt);
  drawNotationLayer();
  updateProposal(dt);
  if (!HOSTEDQ && !ui.ambient && (choreo.log.length || choreo.kept.length) && !scoreCollapsed && !scoreHover && !scorePinned && !ui.json && !ui.brief) {
    if (performance.now() - scoreLastActAt >= 3500) { scoreCollapsed = true; scoreDirty = true; chromeDirty = true; }
  }
  if (ui.brief && (briefClock += dt) > 1.0) { briefClock = 0; scoreDirty = true; }
  renderScore();
  if ((labelClock += dt) > 0.12) { labelClock = 0; labelPass(); }
  placeLabels();
  mine.frame(dt, wind);
  placeYears(dt);
  rbPoll();
  if ((!rbReady || rbDirty) && (rbClock += dt) > rbWait()) { rbClock = 0; rbKick(); }
  if (rbReady && Math.abs(cam.zoom / rbFits - 1) > 0.05) { rbFits = cam.zoom; rbGen++; }   // names go round the same birds at another size
  if (toastT > 0 && (toastT -= dt) <= 0) $('#toast').classList.remove('on');
  const nightCls = sunEl < -5.5 && ui.deco;
  const darkTopCls = sunEl < -4.0 && ui.deco;
  const closeCls = relZ() > 2.2;
  if (nightCls !== lastNightCls) { lastNightCls = nightCls; document.body.classList.toggle('night', nightCls); drawLegend(); }
  if (darkTopCls !== lastDarkTopCls) { lastDarkTopCls = darkTopCls; document.body.classList.toggle('dark-top', darkTopCls); }
  if (closeCls !== lastCloseCls) { lastCloseCls = closeCls; document.body.classList.toggle('close', closeCls); }
  cpuMs = cpuMs * 0.9 + (performance.now() - c0) * 0.1;
  hudUpdate(dt);
  frameCount++;
}

function isBusy() {
  if (mine.busy() || hour !== hourNow()) return true;
  if (ui.ambient || cam.fly || cam.dragging || cam.keys.size > 0 || cam.anchor || cam.returns) return true;
  if (Math.abs(cam.targetLogZ - cam.logZ) > 1e-4) return true;
  if (Math.abs(cam.vx) + Math.abs(cam.vy) > 0.8 / cam.zoom) return true;
  if (focusDirty || focusOn !== (focusActive() ? 1 : 0) || pinSettleT > 0) return true;
  if (settleBusy || past.stir > 0 || past.at !== came.at || ui.flat !== (ui.deco ? 0 : 1)) return true;
  if (choreo.busy() || captionsFading || yearsFading || scoreDirty || chromeDirty || toastT > 0 || grabReq) return true;
  if (N > 0 && (!rbReady || rbSync !== null || rbDirty)) return true;
  if (pointer.in && ui.hoverCcand >= 0 && ui.hoverCcand !== ui.hoverC) return true;
  if (ui.hoverC >= 0 && (!pointer.in || ui.hoverCcand !== ui.hoverC)) return true;
  if (!HOSTEDQ && !ui.ambient && (choreo.log.length || choreo.kept.length) && !scoreCollapsed && !scoreHover && !scorePinned && !ui.json && !ui.brief) return true;
  return false;
}

sched = createRest({
  busy: isBusy,
  hasDecor: () => ui.deco && !REDUCED,
  keepWind: () => ui.ambient,
  onResize: resize,
  onShow: () => { skyDirty = true; chromeDirty = true; },
  travels: () => !!(cam.fly || cam.dragging || cam.keys.size > 0 || Math.abs(cam.targetLogZ - cam.logZ) > 0.004 || (Math.abs(cam.vx) + Math.abs(cam.vy)) * cam.zoom > FAST),
  onGrain: (k) => { grain = k; pixels(); },
});
mine.place(lanterns({ foldersDrawn: boxes => { waterNames = boxes; }, dusk: () => made?.dusk || ['46, 30, 66', '22, 16, 44'], sky: () => ({ horizon: 1e9, ...skyCam }), home: () => lookUp(FIT_X, FIT_Y, 1), there: () => lookUp(farX, farY, 1), night: glow, reduced: REDUCED, corner: () => (HOSTEDQ ? [(footLine > 0 ? footLine : 440) + 16, Math.max(footBottom || 68, 44) + 12] : [0, 0]), years: () => (yearsVisible < 0.05 ? [] : yearTicks.map(([, el]) => el.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left - 12, r.top - 10, r.right + 12, r.bottom + 16])) }), { after: canvas, sched });
if (hostGone()) { stopGraph(); return; }
sched.loop(frame);

// for the capture tool / tour
yearsHost.appendChild(rulerNote);
// the executor, for a model (or a person at the console): window.graph.direct([...directives])
window.graph = {
  wear: async (composition) => { const ok = await wear(composition); sched.wake(); return ok; },
  direct: (list, opt) => { sched.wake(); return mine.direct(list, (sub, o) => choreo.direct(sub, o), opt); },
  describe: () => choreo.describe(), compose: (agent, req, flock) => choreo.compose(agent, req, flock == null ? targetFlock() : choreo.byName(flock)),
  request: (agent, req, flock) => { sched.wake(); return request(agent, req, flock == null ? targetFlock() : choreo.byName(flock)); },
  requests: () => choreo.REQUESTS.map((r) => r.id),
  verbs: VERBS, untouched: (on) => { sched.wake(); return mine.untouched(on, (v) => choreo.toggleUntouched(v)); },
  revert: () => { sched.wake(); return mine.revert(() => choreo.revertAll()); },
  step: (n) => { sched.wake(); return choreo.setCursor(n); },
  stepBack: () => { sched.wake(); return mine.stepBack(() => choreo.stepBack()); },
  stepForward: () => { sched.wake(); return choreo.stepForward(); },
  json: () => choreo.json(),
  propose: (agent, req, flock) => { sched.wake(); return choreo.propose(agent, req, flock == null ? targetFlock() : choreo.byName(flock)); },
  keep: () => { sched.wake(); return choreo.keepProposal(); },
  dismiss: () => { sched.wake(); return choreo.dismissProposal(); },
  get log() { return choreo.log; },
};
Object.assign(window.graph, mine.through(came.door));
let app = null, farX = FIT_X, farY = FIT_Y;   // where the camera goes to show all of it, or nearly, when your notes are to be seen too
const segDist = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 > 1e-6 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0; return Math.hypot(px - (ax + t * dx), py - (ay + t * dy)); };
function pickLink(x, y) {
  let best = -1, near = 7;
  const rz = relZ(), nearG = 0.5 * smooth(5.5, 9, rz), diag = Math.hypot(W, H), foc = focusOn > 0.5;
  for (let e = 0; e < E; e++) {
    const ia = T.edges[e * 2], ib = T.edges[e * 2 + 1];
    if (!nodeLanded(ia) || !nodeLanded(ib) || (foc && eselD[e] < 0.5) || (came.on && came.tieThere(e) < 0.5)) continue;
    const kind = T.edgeKind[e], lv = eLevel[e], [ax, ay] = toScreen(homeX[ia], homeY[ia]), [bx, by] = toScreen(homeX[ib], homeY[ib]);
    if (!foc && ((lv >= 1 && kind !== 8 && nearG < 0.02) || ((lv >= 1 || kind === 8) && (ax < 0 || ax > W || ay < 0 || ay > H || bx < 0 || bx > W || by < 0 || by > H)) || (lv >= 1 && Math.hypot(bx - ax, by - ay) > 0.3 * diag))) continue;
    const bend = kind === 8 ? 0.2 : lv === 2 ? 0.08 : 0, cx = 0.5 * (ax + bx) + (by - ay) * bend, cy = 0.5 * (ay + by) - (bx - ax) * bend, pad = Math.abs(bend) * Math.hypot(bx - ax, by - ay) + 8;
    if (x < Math.min(ax, bx) - pad || x > Math.max(ax, bx) + pad || y < Math.min(ay, by) - pad || y > Math.max(ay, by) + pad) continue;
    for (let s = 1, n = bend ? 6 : 1, px0 = ax, py0 = ay; s <= n; s++) {
      const t = s / n, it = 1 - t, px1 = it * it * ax + 2 * it * t * cx + t * t * bx, py1 = it * it * ay + 2 * it * t * cy + t * t * by, d = segDist(x, y, px0, py0, px1, py1);
      if (d < near) { near = d; best = e; } px0 = px1; py0 = py1;
    }
  }
  return best;
}
if (HOSTED) app = mine.join({
  graph: G, sched, pickLink, ink: () => made && [made.letters.ink, made.letters.halo],
  choose(i) {
    select(i, false); framed = -1;
    if (i >= 0 || !cameFrom) return;
    const why = window.event, back = why?.key === 'Escape' || why?.data?.back;
    queueMicrotask(() => {   // when it is known whether a tie is chosen instead
      if (ui.sel >= 0 || linkEdge >= 0) return;
      if (back && cameFrom) giveBack(cameFrom);
      cameFrom = null;
    });
  },
  freed(free) { freeNow = free; if (framed >= 0 && cam.brought) frameFlock(free); }, chooseLink: (e) => { linkEdge = e; syncFocus(); }, light: (set) => { litSet = set; inFull = -1; syncFocus(); },
  bring(list, free) {
    framed = -1;
    lastFree = free; chromeDirty = true; cam.brought = true;
    const m = Math.min(60, 0.12 * Math.min(free.w, free.h)), uw = Math.max(40, free.w - 2 * m), uh = Math.max(40, free.h - 2 * m), fx = free.x + free.w / 2, fy = free.y + free.h / 2;
    let cx, cy, z;
    if (list.length <= 1) { const i = list[0]; cx = homeX[i]; cy = homeY[i]; z = clamp(Math.max(fitZoom * 3.8, 2.2), fitZoom * 3.4, VIEW.near() * 0.85); }
    else {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const i of list) { x0 = Math.min(x0, homeX[i]); x1 = Math.max(x1, homeX[i]); y0 = Math.min(y0, homeY[i]); y1 = Math.max(y1, homeY[i]); }
      cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; z = clamp(Math.min(uw / Math.max(1e-3, x1 - x0), uh / Math.max(1e-3, y1 - y0)), ZMIN(), VIEW.near() * 0.9);
    }
    flyTo(cx - (fx - W / 2) / z, cy + (fy - H / 2) / z, z, REDUCED ? 0 : 1, null, REDUCED ? 0 : 0.85);
  },
  // From as far as all of it is seen, moved no further than these need to come into the free part.
  face(list, free) {
    lastFree = free; chromeDirty = true; cam.brought = true;
    const edge = Math.min(60, 0.12 * Math.min(free.w, free.h)), xs = list.map((i) => W / 2 + (homeX[i] - FIT_X) * fitZoom), ys = list.map((i) => H / 2 - (homeY[i] - FIT_Y) * fitZoom);
    const over = (all, from, size) => { const mid = (Math.min(...all) + Math.max(...all)) / 2; return mid - clamp(mid, from + edge, from + size - edge); };
    farX = FIT_X + over(xs, free.x, free.w) / fitZoom; farY = FIT_Y - over(ys, free.y, free.h) / fitZoom;
    flyTo(farX, farY, fitZoom, REDUCED ? 0 : 1, null, REDUCED ? 0 : 0.7);
  },
  at(i) { if (i < 0 || i >= N || !isThere(i)) return null; syncFly(); const L = nodeLanded(i) || fTargetG[i] > 0 || !rbReady, [sx, sy] = toScreen(L ? homeX[i] : rbData[i * 4], L ? homeY[i] : rbData[i * 4 + 1]); return sx >= 0 && sx <= W && sy >= 0 && sy <= H ? [sx, sy] : null; },
  below(px, line = 0) {
    if (px === footBottom && line === footLine) return;
    footBottom = px; footLine = line; chromeDirty = true; sched.wake();
  },
  view: () => { syncFly(); return { x: cam.x, y: cam.y, zoom: cam.zoom }; },
  giveBack: (v) => { giveBack(cameFrom || v); cameFrom = null; },
  restore: (v) => { cameFrom = null; cam.brought = false; lastFree = null; chromeDirty = true; cam.fly = null; cam.anchor = null; cam.vx = cam.vy = 0; cam.x = v.x; cam.y = v.y; cam.zoom = v.zoom; cam.logZ = cam.targetLogZ = Math.log(v.zoom); },
  move: (dx, dy) => { cam.brought = false; step(dx, dy); },
  zoom: (times) => { cam.brought = false; zoomBy(times); },
  zoomAt: (times, sx, sy) => { cam.brought = false; zoomAt(times, sx, sy, false); },
  atMaxZoom: () => cam.zoom >= VIEW.near() * 0.96,
  atWhole: () => {
    const z = Math.exp(cam.targetLogZ);
    if (z > fitZoom * 1.04) return false;
    if (!cl.length) return true;
    const [bx0, by0, bx1, by1] = fitBounds;
    const cx = cam.anchor ? cam.anchor.w[0] - (cam.anchor.sx - W / 2) / z : cam.x;
    const cy = cam.anchor ? cam.anchor.w[1] + (cam.anchor.sy - H / 2) / z : cam.y;
    const sx0 = W / 2 + (bx0 - cx) * z, sx1 = W / 2 + (bx1 - cx) * z;
    const sy0 = H / 2 - (by1 - cy) * z, sy1 = H / 2 - (by0 - cy) * z;
    return sx0 >= -24 && sx1 <= W + 24 && sy0 >= -24 && sy1 <= H + 24;
  },
  hovered: () => ui.hoverN,
  whole: () => { cam.brought = false; lastFree = null; chromeDirty = true; farX = FIT_X; farY = FIT_Y; flyTo(FIT_X, FIT_Y, fitZoom, REDUCED ? 0 : 1, null, REDUCED ? 0 : 0.7); },
});
// embed bridge: accept { type: 'graph.direct', list: [...] } strictly from window.parent (when embedded, or self when top-level),
// replying with exact shape { type: 'graph.directed', ok, applied, refused: [{ index, verb, reason }] }.
// If a directive list arrives within 1 s of a revert (shell replay), settle immediately without replayed animation.
window.addEventListener('message', (ev) => {
  if (ev.source !== window.parent) return;
  const msg = ev.data;
  if (!msg || typeof msg !== 'object' || msg.type !== 'graph.direct' || !Array.isArray(msg.list)) return;
  const origin = ev.origin && ev.origin !== 'null' ? ev.origin : '*';
  const instant = choreo.revertedRecently(1000);
  sched.wake();
  mine.direct(msg.list, (sub) => choreo.direct(sub, { instant }), { instant }).then((res) => {
    const refused = res && Array.isArray(res.refused)
      ? res.refused.map((r) => ({ index: r.index, verb: String(r.verb || ''), reason: String(r.reason || '') }))
      : [];
    const applied = res && typeof res.applied === 'number' ? res.applied : Math.max(0, msg.list.length - refused.length);
    const ok = refused.length === 0;
    try { ev.source.postMessage({ type: 'graph.directed', ok, applied, refused }, origin); } catch (_) {}
  });
});
window.MURM = { glow, ambCheck: () => (ambCap.classList.contains('on') && getComputedStyle(ambCap).opacity > 0.5 ? ambInk : -1), motionOver, light: (id) => fTargetR[G.nodes.findIndex((n) => (n.ref || n.id) === id)], N, E, P, C, K, SB, NP, R_N, tGen, tLay, cl, cam, ui, roosts, select, setDeco, startAmbient, stopAmbient, flyTo, flyToFlock, openPage, closePage, homeX, homeY,
  find: (ref) => G.nodes.findIndex((n) => n.ref === ref), members: (c) => members[c], findNode, screenOf: (i) => toScreen(homeX[i], homeY[i]), relZ, simTime: () => simTime,
  focusInfo: () => focusInfo && { drawn: focusInfo.drawn.size, total: focusInfo.total }, sun: () => sunEl, isReal, capAudit, capFading: () => caps.filter((el) => { const o = parseFloat(el.firstChild.style.opacity || 0); return o > 0.06 && o < 0.8; }).length, fit: () => [FIT_X, FIT_Y, fitZoom], label: (i) => (G.nodes[i] ? G.nodes[i].label : '') };

// shell control bridge: { type: 'graph.control', op: 'revert' | 'untouched' | 'stepBack' | 'legend' | 'sleep' | 'late', on } from the
// parent window -> { type: 'graph.controlled', op, ok }.
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || m.type !== 'graph.control' || e.source !== window.parent) return;
  let ok = false;
  try {
    if (m.op === 'revert') { window.graph.revert(); ok = true; }
    else if (m.op === 'untouched') { window.graph.untouched(!!m.on); ok = true; }
    else if (m.op === 'stepBack') { ok = !!window.graph.stepBack(); sched.wake(); }
    else if (m.op === 'legend') {
      ui.legend = m.on === undefined ? !ui.legend : !!m.on;
      $('#legend').classList.toggle('on', ui.legend);
      chromeDirty = true;
      sched.wake();
      ok = true;
    }
    else if (m.op === 'sleep') { sched.setSleeping(!!m.on); ok = true; }
    else if (m.op === 'late') { late = !!m.on; sched.wake(); ok = true; }
  } catch (_) { ok = false; }
  const origin = e.origin && e.origin !== 'null' ? e.origin : '*';
  try { e.source.postMessage({ type: 'graph.controlled', op: m.op, ok }, origin); } catch (_) {}
});
})();
