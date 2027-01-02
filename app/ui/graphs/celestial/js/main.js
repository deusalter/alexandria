// main.js — Uranographia: a celestial atlas of one mind.
import { buildSky, GREEK, TYPES, KINDS, PROVS, FIG_EXT, FIG_RES, FIG_COLS, eclToEq, eqToEcl } from './layout.js';
import { gl, programs } from './early.js';
import * as SH from './shaders.js';
import { FIRST_YEAR } from '../../years.js';
import { target, freeTarget, dataTex, buffer, attr } from './gl.js';
import { createHand, AGENTS, AGENT_IDS, VERBS } from './hand.js';
import { createRest, FAST } from '../../rest.js';
import { createCame, EVER } from '../../came.js';
import { HOSTED } from '../../hosted.js';
import { thread, writeKey } from '../../key.js';
import { wornAs, wardrobe, dress, facts, lettering, moments, spots } from '../../composed.js';
import { fitName, ownName } from '../../title.js';
import { yours } from '../../yours.js';
import { milkyWay } from './yours.js';
import { hostGone, stopGraph } from '../../live.js';

await (async () => {
if (hostGone()) { stopGraph(); return; }
const mine = yours(window.ALEXANDRIA), A = mine.archive;   // the books are the constellations; your notes are the Milky Way (yours.js)
const fmtYear = (y) => (y < 0 ? `${Math.abs(y)} BC` : String(y));
const Q = new URLSearchParams(location.search);
const clampN = (v, d, lo, hi) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d; };
const N = clampN(Q.get('n'), 5000, 300, 20000);
const SEED = clampN(Q.get('seed'), 1, 1, 1e9);
const PINNED_T = Q.has('t') ? parseFloat(Q.get('t')) : null;
let TODAY_EPOCH = new Date().getFullYear() + 0.95;
const OFF = new Set((Q.get('off') || '').split(','));   // debugging: skip passes
const EMBED = Q.get('embed') === '1';
const DEG = Math.PI / 180;
const THETA_CHART = 118 * DEG, THETA_DOME = 1.36;

const st = {
  theme: /^(light|chart|day)$/.test(Q.get('theme') || '') ? 1 : 0,
  deco: Q.get('deco') === '0' ? 0 : 1, decoShown: Q.get('deco') === '0' ? 0 : 1,
  sky: Q.get('mirror') !== '1',            // true: as seen in the sky; false: as drawn on the globe
  dome: Q.get('view') === 'dome',
  hud: Q.get('hud') === '1', legend: Q.get('legend') === '1',
  ambient: Q.get('ambient') === '1',
  epoch: TODAY_EPOCH, epochShown: FIRST_YEAR - 1, growT: Q.get('still') === '1' || PINNED_T !== null || HOSTED ? 99 : 0,
  hover: -1, sel: -1, link: -1, lit: null, focusCluster: -1, focusOn: 0, focusClusterOn: 0, hostOff: [0, 0],
  lastInput: -1e9, time: 0, decoTime: 0,
};

const $ = (id) => document.getElementById(id);
const body = document.body;
if (EMBED) body.classList.add('embed');
if (HOSTED) body.classList.add('hosted');
let footBottom = HOSTED ? 64 : 0, footLine = HOSTED ? 440 : 0;
const canvas = $('gl'), ink = $('ink'), ctx = ink.getContext('2d');
const dissolveEl = $('dissolve'), dctx = dissolveEl ? dissolveEl.getContext('2d') : null;
const toastEl = $('toast');
let toastT = 0, dissolveA = 0, pendingTheme = null, lastRevertAt = -1e9;
function showToast(msg, dur = 2.6) {
  if (!toastEl || HOSTED) return;
  toastEl.textContent = msg; toastEl.hidden = false; toastT = dur;
}
function fail(msg) { const f = $('fail'); f.hidden = false; f.textContent = msg; $('loading').classList.add('gone'); throw new Error(msg); }

// ------------------------------------------------------------------------------------------ GL
if (!gl) fail('This atlas needs WebGL2 with floating-point render targets, and this window cannot offer them.');
const extTimer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fail('The GPU went away. Reload the page to see the sky again.'); });

// ------------------------------------------------------------------------------------------ the sky
await document.fonts.ready;
await Promise.all(['16px "IM Fell English"', 'italic 16px "IM Fell English"', '16px "IM Fell English SC"', '16px "Old Standard TT"', 'italic 16px "Old Standard TT"', '16px "GFS Didot"', '16px "EB Garamond"', '16px "IM Fell Double Pica"', '20px "La Belle Aurore"'].map((f) => document.fonts.load(f, 'Aαβ').catch(() => null)));
if (hostGone()) { stopGraph(); return; }
const sky = buildSky(A, N, SEED);
const { g, T, n, E, C, pos, comm } = sky;
const curYr = new Date().getFullYear();
const maxYr = Math.max(
  curYr,
  (g.stats && g.stats.yearRange && Number.isFinite(g.stats.yearRange[1])) ? g.stats.yearRange[1] : curYr,
  (A.meta && A.meta.today) ? (parseInt(String(A.meta.today).slice(0, 4), 10) || curYr) : curYr
);
TODAY_EPOCH = maxYr + 0.95;
st.epoch = TODAY_EPOCH;
if (HOSTED) st.epochShown = TODAY_EPOCH;
const liveYears = [...new Set(Array.from(T.nodeYear))].sort((a, b) => a - b);
const texW = Math.max(1, Math.ceil(Math.sqrt(n)));
const clusterName = g.clusters.map((c) => c.name);
const motifOf = Object.fromEntries((A.motifs || []).map((m) => [m.id, m]));

// node attributes
const provIdx = T.nodeProvenance, typeIdx = T.nodeType, year = T.nodeYear;
const posData = new Float32Array(texW * texW * 4), attrData = new Float32Array(texW * texW * 4);
const hashf = (i) => { let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
for (let i = 0; i < n; i++) {
  posData.set([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], year[i]], 4 * i);
  attrData.set([sky.mag[i], provIdx[i] + 8 * comm[i], typeIdx[i] + (g.nodes[i].ref ? 16 : 0), hashf(i + 1)], 4 * i);
}
const posTex = dataTex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, texW, texW, posData);
const attrTex = dataTex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, texW, texW, attrData);
const focusData = new Uint8Array(texW * texW).fill(128);
const focusTarget = new Float32Array(n).fill(128), focusShown = new Float32Array(n).fill(128);
const focusTex = dataTex(gl, gl.R8, gl.RED, gl.UNSIGNED_BYTE, texW, texW, focusData);
const fieldTex = dataTex(gl, gl.R16F, gl.RED, gl.FLOAT, sky.fig.W, sky.fig.H, sky.fig.data, gl.LINEAR);

// programs
const plain = await programs.ready();
if (hostGone()) { stopGraph(); return; }
/* What an agent composed (../../composed.js), worn instead of the night sky or the chart. */
let P = plain, made = null;
const change = wardrobe(gl, programs, { star: [SH.STAR_VS, SH.STAR_FS], edge: [SH.EDGE_VS, SH.EDGE_FS], line: [SH.LINE_VS, SH.LINE_FS], fig: [SH.FIG_VS, SH.FIG_FS], comp: [SH.FS_VS, SH.COMP_FS] });
async function wear(composition) {
  const c = composition && wornAs('celestial', composition), look = c ? letter(c.parts) : null;
  const next = await change(c, c && facts(g, A.works, { kept: c.groups })); if (next === undefined) return false;
  made = look; P = next ? { ...plain, ...next } : plain; setTheme(condition(), true); return true;
}
/** Names that can be read on this sky, now and whenever it changes, and the other lines, which keep to its light. */
function letter(parts) {
  const sky = parts.sky, under = (from, to) => moments(sky, reduceMotion).flatMap((time) => spots(120, 1.2).filter(([x, y]) => Math.hypot(x, y) >= from && Math.hypot(x, y) < to).map(([x, y], k) => {
     const edge = Math.hypot(x, y) / 0.88, th = Math.min(edge * THETA_CHART, Math.PI), s = Math.sin(th) / (edge * 0.88 || 1);
    return sky.value('colour', { x, y, time, gx: x * s, gy: y * s, gz: Math.cos(th), edge: Math.min(4, edge), outside: +(edge > 1), starry: +(k % 4 === 3) }); }));
  const l = lettering(under(0, 0.88)), rim = lettering(under(0.89, 1.1)), rgb = (h) => `rgba(${[1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)).join(',')},`, own = COL[l.dark ? 0 : 1];
  const col = { name: rgb(l.ink), star: own.star, greek: rgb(l.soft), grid: rgb(l.soft), ecl: rgb(l.soft), halo: rgb(l.halo) };
  const line = (part, truths, seen) => [...(part?.value('colour', truths) || (l.dark ? [0.55, 0.52, 0.45] : [0.06, 0.05, 0.05])), part?.value('seen', truths) ?? seen];
  const ties = new Float32Array([0, 1].flatMap((agent) => [1, 0.6, 0.3].flatMap((strength) => line(parts.ties, { strength, agent }, 0.8))));
  return { parts, letters: l, col, rim: { ink: rgb(rim.soft) + '1)', halo: rgb(rim.halo) + (rim.firm ? '1)' : '0.88)') }, chart: line(parts.chart, {}, 0.4), ties };
}
const condition = () => (made ? +!made.letters.dark : st.userTheme);

// Where a constellation has more stars than its place in the window holds, the faint ones step back: its figure is seen, and
// they come out as you come nearer. 1: there is room for all of them.
const starLight = new Float32Array(C), crowd48 = new Float32Array(48).fill(1), ROOM = 0.08;
for (let i = 0; i < n; i++) starLight[comm[i]] += Math.pow(0.68, 2 * (sky.mag[i] - 1)) * 3.5 * 3.5;
function crowd() {
  for (let c = 0; c < Math.min(C, 48); c++) crowd48[c] = Math.max(0.06, Math.min(1, ROOM * (sky.rho[c] * scale()) ** 2 / Math.max(1e-6, starLight[c] * zoomF * zoomF)));
  return crowd48;
}

// geometry
const quadBuf = buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
// Each arc is made of so many pieces, and so is each figure below. A slow computer takes the second number while the sky moves,
// as it takes fewer pixels. Both lie in one buffer, one after the other.
function stripBuf(...pieces) {
  const a = [], cuts = pieces.map((seg) => { const first = a.length / 2; for (let i = 0; i <= seg; i++) a.push(i / seg, -1, i / seg, 1); return { seg, first, points: (seg + 1) * 2 }; });
  return { buf: buffer(gl, new Float32Array(a)), cuts };
}
const cut = (s) => s.cuts[grain < 1 ? 1 : 0];
const stripE = stripBuf(8, 4), stripB = stripBuf(48, 16), stripL = stripBuf(1);

// stars VAO
const vaoStar = gl.createVertexArray(); gl.bindVertexArray(vaoStar); attr(gl, { buf: quadBuf, loc: 0, size: 2 });
const vaoSplat = gl.createVertexArray(); gl.bindVertexArray(vaoSplat); attr(gl, { buf: quadBuf, loc: 0, size: 2 });

// edges: ordinary relations and bridges in two instanced draws
function edgeVAO(list, strip) {
  const ends = new Uint32Array(list.length * 2), info = new Float32Array(list.length * 4);
  list.forEach((e, k) => {
    ends[2 * k] = sky.src[e]; ends[2 * k + 1] = sky.dst[e];
    info.set([T.edgeKind[e], T.edgeProvenance[e], T.edgeConfidence[e], sky.edgeFlags[e]], 4 * k);
  });
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  attr(gl, { buf: strip.buf, loc: 0, size: 2 });
  attr(gl, { buf: buffer(gl, ends), loc: 1, size: 2, int: true, divisor: 1 });
  attr(gl, { buf: buffer(gl, info), loc: 2, size: 4, divisor: 1 });
  const came = buffer(gl, new Float32Array(list.length).fill(-1e6)); attr(gl, { buf: came, loc: 3, size: 1, divisor: 1 });
  return { vao, count: list.length, list, came, strip };
}
// bundles: all real relations between each pair of constellations (drawn as one engraved band at the opera glass)
const bundles = (() => {
  const mp = new Map();
  for (let e = 0; e < E; e++) {
    const a = comm[sky.src[e]], b = comm[sky.dst[e]]; if (a === b) continue;
    const key = a < b ? a * 256 + b : b * 256 + a;
    const r = mp.get(key) || { a: Math.min(a, b), b: Math.max(a, b), n: 0, inf: 0, br: 0, year: 0 };
    r.n++; if (T.edgeConfidence[e] < 0.999) r.inf++; if (sky.edgeFlags[e] & 2) r.br++;
    r.year = Math.max(r.year, Math.max(T.nodeYear[sky.src[e]], T.nodeYear[sky.dst[e]]));
    mp.set(key, r);
  }
  return [...mp.values()].sort((x, y) => y.n - x.n);
})();
const listE = [], listB = [];
for (let e = 0; e < E; e++) (sky.edgeFlags[e] & 2 ? listB : listE).push(e);
// Thousands of bridges at once would drown the sky in light. Those that say most come first: the strongest between each two
// constellations, those with most between them before the others. From afar so many are seen, and more the nearer you are.
{
  const pair = (e) => { const a = comm[sky.src[e]], b = comm[sky.dst[e]]; return a < b ? a * 256 + b : b * 256 + a; };
  const between = new Map(bundles.map((b) => [b.a * 256 + b.b, b.n])), nth = new Map(), turn = new Map();
  for (const e of listB.sort((a, b) => T.edgeWeight[b] - T.edgeWeight[a])) { const k = pair(e), t = nth.get(k) || 0; turn.set(e, t); nth.set(k, t + 1); }
  listB.sort((a, b) => turn.get(a) - turn.get(b) || (between.get(pair(b)) || 0) - (between.get(pair(a)) || 0) || T.edgeWeight[b] - T.edgeWeight[a]);
}
const WEB = 90, bridgeAt = new Map(listB.map((e, k) => [e, k]));
/** How many of the bridges are seen from here; the last quarter of them faintly. Looking back, those that had not come yet do not count. */
const web = () => {
  const m = WEB * 4 ** Math.max(0, zl); if (m * 0.75 >= listB.length) return 1e9;
  if (!came?.on) return m;
  let k = 0; for (let there = 0; k < listB.length && there < m; k++) if (tieVis(listB[k]) && epochVis(sky.src[listB[k]]) && epochVis(sky.dst[listB[k]])) there++;
  return k < listB.length ? k : 1e9;
};
// constellation lines last so they sit on top of nothing (additive is order-free; this is only for clarity)
const vE = edgeVAO(listE, stripE), vB = edgeVAO(listB, stripB);
const vC = edgeVAO(listE.filter((e) => sky.edgeFlags[e] & 1), stripE);   // the lines of the constellations alone

// graticule, equator, ecliptic (with its degree ladder)
const lineSegs = [];
const eq = (ra, dec) => [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
function addArc(pts, style) { for (let i = 0; i + 1 < pts.length; i++) lineSegs.push(pts[i], pts[i + 1], style); }
for (let d = -20; d <= 80; d += 10) {
  const pts = []; for (let a = 0; a <= 360; a += 2.5) pts.push(eq(a * DEG, d * DEG));
  addArc(pts, d === 0 ? [1.1, 1, 1, 0] : [0.7, 1, 0, 0]);
}
for (let h = 0; h < 24; h++) {
  const top = h % 6 === 0 ? 90 : 80, pts = [];
  for (let d = -27; d <= top; d += 2) pts.push(eq(h * 15 * DEG, Math.min(d, top) * DEG));
  addArc(pts, [h % 6 === 0 ? 0.85 : 0.65, 1, 0, 0]);
}
{
  const pts = []; for (let l = 0; l <= 360; l += 1.5) pts.push(eclToEq([Math.cos(l * DEG), Math.sin(l * DEG), 0]));
  addArc(pts, [1.4, 1, 2, 0]);
  const pts2 = []; for (let l = 0; l <= 360; l += 1.5) { const b = 0.55 * DEG; pts2.push(eclToEq([Math.cos(l * DEG) * Math.cos(b), Math.sin(l * DEG) * Math.cos(b), Math.sin(b)])); }
  addArc(pts2, [0.7, 1, 2, 0]);
  for (let l = 0; l < 360; l += 5) {              // the ladder between the two ecliptic lines
    const a = eclToEq([Math.cos(l * DEG), Math.sin(l * DEG), 0]);
    const bb = (l % 30 === 0 ? 1.3 : 0.55) * DEG;
    const b = eclToEq([Math.cos(l * DEG) * Math.cos(bb), Math.sin(l * DEG) * Math.cos(bb), Math.sin(bb)]);
    lineSegs.push(a, b, [l % 30 === 0 ? 1.0 : 0.7, 1, 3, 0]);
  }
}
const lineCount = lineSegs.length / 3;
{
  const aA = new Float32Array(lineCount * 3), aB = new Float32Array(lineCount * 3), aS = new Float32Array(lineCount * 4);
  for (let k = 0; k < lineCount; k++) { aA.set(lineSegs[3 * k], 3 * k); aB.set(lineSegs[3 * k + 1], 3 * k); aS.set(lineSegs[3 * k + 2], 4 * k); }
  var vaoLine = gl.createVertexArray(); gl.bindVertexArray(vaoLine);
  attr(gl, { buf: stripL.buf, loc: 0, size: 2 });
  attr(gl, { buf: buffer(gl, aA), loc: 1, size: 3, divisor: 1 });
  attr(gl, { buf: buffer(gl, aB), loc: 2, size: 3, divisor: 1 });
  attr(gl, { buf: buffer(gl, aS), loc: 3, size: 4, divisor: 1 });
}

// figures: one tessellated patch per constellation
let vaoFig, figInst, figIB, figCuts;
{
  const v = [];
  figCuts = [28, 14].map((FG) => {
    const first = v.length / 2;
    for (let j = 0; j < FG; j++) for (let i = 0; i < FG; i++) {
      const u0 = i / FG * 2 - 1, u1 = (i + 1) / FG * 2 - 1, v0 = j / FG * 2 - 1, v1 = (j + 1) / FG * 2 - 1;
      v.push(u0, v0, u1, v0, u0, v1, u0, v1, u1, v0, u1, v1);
    }
    return { first, points: FG * FG * 6 };
  });
  const inst = figInst = new Float32Array(C * 14);
  for (let c = 0; c < C; c++) {
    const ext = sky.rho[c] * FIG_EXT;
    const col = c % FIG_COLS, row = Math.floor(c / FIG_COLS);
    inst.set([...sky.centre[c], ...sky.e1s[c].map((x) => x * ext), ...sky.e2s[c].map((x) => x * ext),
      (col * FIG_RES) / sky.fig.W, (row * FIG_RES) / sky.fig.H, FIG_RES / sky.fig.W, FIG_RES / sky.fig.H, c], c * 14);
  }
  vaoFig = gl.createVertexArray(); gl.bindVertexArray(vaoFig);
  attr(gl, { buf: buffer(gl, new Float32Array(v)), loc: 0, size: 2 });
  const ib = figIB = buffer(gl, inst);
  attr(gl, { buf: ib, loc: 1, size: 3, divisor: 1, stride: 56, offset: 0 });
  attr(gl, { buf: ib, loc: 2, size: 3, divisor: 1, stride: 56, offset: 12 });
  attr(gl, { buf: ib, loc: 3, size: 3, divisor: 1, stride: 56, offset: 24 });
  attr(gl, { buf: ib, loc: 4, size: 4, divisor: 1, stride: 56, offset: 36 });
  attr(gl, { buf: ib, loc: 5, size: 1, divisor: 1, stride: 56, offset: 52 });
}
// comet sheet: a tessellated patch mapped onto the sphere from the alpha star toward its related constellation
const CM_X = 28, CM_Y = 14;
const vaoComet = (() => {
  const v = [];
  for (let j = 0; j < CM_Y; j++) for (let i = 0; i < CM_X; i++) {
    const u0 = i / CM_X * 2 - 1, u1 = (i + 1) / CM_X * 2 - 1, v0 = j / CM_Y * 2 - 1, v1 = (j + 1) / CM_Y * 2 - 1;
    v.push(u0, v0, u1, v0, u0, v1, u0, v1, u1, v0, u1, v1);
  }
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  attr(gl, { buf: buffer(gl, new Float32Array(v)), loc: 0, size: 2 });
  return vao;
})();
const sinceArr = new Float32Array(48); for (let c = 0; c < Math.min(C, 48); c++) sinceArr[c] = c === sky.pole ? -1 : Math.max(0, sky.since[c]);

// ------------------------------------------------------------------------------------------ the agent's hand: arranged figures, order, gains
// Agent figures are grown with the same burin as the record's (capsules along a skeleton, rasterised to a field), but
// from the agent's own choice of stars, into a second atlas, drawn in the agent's ink with a stippled double outline.
const agentFig = new Float32Array(sky.fig.W * sky.fig.H);
const agentFieldTex = dataTex(gl, gl.R16F, gl.RED, gl.FLOAT, sky.fig.W, sky.fig.H, agentFig, gl.LINEAR);
function rasterTile(c, list) {
  const Wf = sky.fig.W, ox = (c % FIG_COLS) * FIG_RES, oy = Math.floor(c / FIG_COLS) * FIG_RES, cell = 2 * FIG_EXT / FIG_RES;
  for (let j = 0; j < FIG_RES; j++) agentFig.fill(0, (oy + j) * Wf + ox, (oy + j) * Wf + ox + FIG_RES);
  for (const [ax, ay, bx, by, r] of list) {
    const reach = r * 2.4;
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + FIG_EXT) / cell)), x1 = Math.min(FIG_RES - 1, Math.ceil((Math.max(ax, bx) + reach + FIG_EXT) / cell));
    const y0 = Math.max(0, Math.floor((Math.min(ay, by) - reach + FIG_EXT) / cell)), y1 = Math.min(FIG_RES - 1, Math.ceil((Math.max(ay, by) + reach + FIG_EXT) / cell));
    const vx = bx - ax, vy = by - ay, vv = vx * vx + vy * vy || 1e-9, ir2 = 1 / (r * r);
    for (let j = y0; j <= y1; j++) {
      const py = -FIG_EXT + (j + 0.5) * cell;
      for (let i = x0; i <= x1; i++) {
        const px = -FIG_EXT + (i + 0.5) * cell;
        let t = ((px - ax) * vx + (py - ay) * vy) / vv; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = px - ax - vx * t, dy = py - ay - vy * t, d2 = (dx * dx + dy * dy) * ir2;
        if (d2 < 6) agentFig[(oy + j) * Wf + ox + i] += Math.exp(-d2);
      }
    }
  }
  for (let j = 0; j < FIG_RES; j++) for (let i = 0; i < FIG_RES; i++) {
    const u = (i + 0.5) / FIG_RES * 2 - 1, v = (j + 0.5) / FIG_RES * 2 - 1, k = (oy + j) * Wf + ox + i;
    agentFig[k] = Math.min(agentFig[k], 2.5) * Math.max(0, Math.min(1, (1 - Math.max(Math.abs(u), Math.abs(v))) / 0.08));
  }
  gl.bindTexture(gl.TEXTURE_2D, agentFieldTex); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, Wf);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, ox, oy, FIG_RES, FIG_RES, gl.RED, gl.FLOAT, agentFig, oy * Wf + ox);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
}
// Catmull–Rom through points, so an agent's skeleton bends instead of breaking
function smoothPath(P, k = 5) {
  if (P.length < 3) return P;
  const out = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let s = 0; s < k; s++) {
      const t = s / k, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((d) => 0.5 * ((2 * p1[d]) + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3)));
    }
  }
  out.push(P[P.length - 1]);
  return out;
}
// the agent's skeleton is also kept as lines (local coords), drawn in its ink over the plate so a still shows whose figure it is
const agentSkel = new Array(C).fill(null);
function growFigure(c, spec) {
  if (c < 0 || c >= C || !sky.members[c] || !sky.members[c].length) return;
  const lx = sky.lx, ly = sky.ly, mem = sky.members[c];
  const byMag = mem.slice().sort((a, b) => sky.mag[a] - sky.mag[b] || T.nodeWeight[b] - T.nodeWeight[a]);
  const list = [], skel = { plan: spec.plan, lines: [], stations: [] };
  if (!spec.plan) { agentSkel[c] = null; }
  if (spec.plan === 'serpent') {
    // Claude: your real records, brightest first, then joined in chronological order;
    // engraved as a fine tapering copperplate double line (no blobby capsule glow band).
    let pts = byMag.filter((i) => g.nodes[i].ref).slice(0, 9);
    if (pts.length < 3) pts = byMag.slice(0, 7);
    pts.sort((a, b) => T.nodeYear[a] - T.nodeYear[b] || sky.mag[a] - sky.mag[b]);
    const path = smoothPath(pts.map((i) => [lx[i], ly[i]]), 6);
    skel.agent = spec.agent || 'claude';
    skel.lines.push(path); skel.stations = pts.map((i) => [lx[i], ly[i]]); skel.head = path[0];
    agentSkel[c] = skel;
    rasterTile(c, []);
    return;
  } else if (spec.plan === 'survey') {
    // Codex: minimum spanning triangulation frame of the 16 brightest stars, crisp double rule & bench marks
    const pts = byMag.slice(0, 16), m = pts.length, inT = new Array(m).fill(false), best = new Array(m).fill(Infinity), par = new Array(m).fill(-1);
    best[0] = 0;
    for (let it = 0; it < m; it++) {
      let u = -1; for (let k = 0; k < m; k++) if (!inT[k] && (u < 0 || best[k] < best[u])) u = k;
      inT[u] = true; if (par[u] >= 0) { skel.lines.push([[lx[pts[par[u]]], ly[pts[par[u]]]], [lx[pts[u]], ly[pts[u]]]]); }
      for (let k = 0; k < m; k++) if (!inT[k]) { const d = Math.hypot(lx[pts[k]] - lx[pts[u]], ly[pts[k]] - ly[pts[u]]); if (d < best[k]) { best[k] = d; par[k] = u; } }
    }
    skel.agent = spec.agent || 'codex';
    skel.stations = pts.map((i) => [lx[i], ly[i]]);
    skel.head = pts.length ? [lx[pts[0]], ly[pts[0]]] : null;
    agentSkel[c] = skel;
    rasterTile(c, []);
    return;
  } else {
    // Antigravity: a comet anchored on the constellation's alpha star, streaming toward its related constellation.
    // Rendered with a dedicated translucent luminous veil (COMET_VS/FS) and fine engraved linework (drawComet)
    // instead of a rasterised capsule field, so no opaque hatched blob or scalloped border ever obscures stars.
    skel.agent = spec.agent || 'antigravity';
    skel.toward = spec.toward != null ? spec.toward : -1;
    skel.headStar = sky.brightest[c][0];
    agentSkel[c] = skel;
    rasterTile(c, []);
    return;
  }
  agentSkel[c] = skel;
  rasterTile(c, list);
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// Compute a comet's data-driven spherical tangent frame from alpha star H toward target constellation nb:
// direction follows the great circle to nb; length scales with shared relations and angular separation;
// curvature bends gently along the ecliptic drift on the celestial sphere.
function cometFrame(c, spec) {
  if (c < 0 || c >= C || !sky.brightest[c] || !sky.brightest[c].length) return null;
  const h = sky.brightest[c][0];
  const H = [pos[3 * h], pos[3 * h + 1], pos[3 * h + 2]];
  let nb = spec && spec.toward >= 0 && spec.toward !== c ? spec.toward : -1;
  if (nb < 0) {
    let bv = -1;
    for (let d = 0; d < C; d++) if (d !== c && sky.affinity[c][d] > bv) { bv = sky.affinity[c][d]; nb = d; }
  }
  let T_dir, om = sky.rho[c] * 2.2, shared = 0;
  if (nb >= 0) {
    const O = sky.centre[nb];
    const dHO = Math.max(-1, Math.min(1, dot3(H, O)));
    om = Math.acos(dHO);
    const tx = O[0] - H[0] * dHO, ty = O[1] - H[1] * dHO, tz = O[2] - H[2] * dHO;
    const tl = Math.hypot(tx, ty, tz);
    T_dir = tl > 1e-6 ? [tx / tl, ty / tl, tz / tl] : sky.e1s[c].slice();
    const bd = bundles.find((x) => (x.a === c && x.b === nb) || (x.a === nb && x.b === c));
    shared = bd ? bd.n : 0;
  } else {
    const e1 = sky.e1s[c], d = dot3(H, e1);
    T_dir = norm3([e1[0] - H[0] * d, e1[1] - H[1] * d, e1[2] - H[2] * d]);
  }
  const N_dir = norm3(cross3(H, T_dir));
  const maxShared = bundles.length ? bundles[0].n : 51;
  const rel = shared > 0 ? Math.sqrt(shared / maxShared) : 0.35;
  const rho = sky.rho[c];
  // Gently bound reach if alpha already sits near the leading edge of its constellation so the fading tip stays on screen
  const C0 = sky.centre[c];
  const alphaProj = dot3([H[0] - C0[0], H[1] - C0[1], H[2] - C0[2]], T_dir) / Math.max(rho, 1e-4);
  let lenRho = 0.72 + 0.44 * rel;
  lenRho = Math.min(lenRho, Math.max(0.68, 1.26 - Math.max(0, alphaProj)));
  const L = Math.min(lenRho * rho, Math.max(rho * 0.65, om * 0.78));
  // Ecliptic-drift curvature on the celestial sphere: sweeps the dust plume gently along the ecliptic tangent
  const lag = cross3(ECL_POLE, H);
  const lagDot = dot3(N_dir, lag);
  const curveSign = Math.abs(lagDot) > 0.04 ? (lagDot >= 0 ? 1 : -1) : ((c % 2) ? 1 : -1);
  const curve = curveSign * (0.28 + 0.05 * (1 - rel));
  return { h, H, T_dir, N_dir, L, om, shared, nb, curve, curveSign, rho };
}
function cometPt(F, sx, sy) {
  const tx = (sx * F.T_dir[0] + sy * F.N_dir[0]) * F.L;
  const ty = (sx * F.T_dir[1] + sy * F.N_dir[1]) * F.L;
  const tz = (sx * F.T_dir[2] + sy * F.N_dir[2]) * F.L;
  const a = Math.hypot(tx, ty, tz);
  if (a < 1e-9) return F.H;
  const sn = Math.sin(a) / a, cs = Math.cos(a);
  return [F.H[0] * cs + tx * sn, F.H[1] * cs + ty * sn, F.H[2] * cs + tz * sn];
}

// order: an agent may turn each constellation's cap about the ecliptic pole (rigidly) to reorder the zodiac
const basePos = pos.slice(), baseCentre = sky.centre.map((v) => v.slice()), baseE1 = sky.e1s.map((v) => v.slice()), baseE2 = sky.e2s.map((v) => v.slice());
const ECL_POLE = eclToEq([0, 0, 1]);
const ordAng = new Float32Array(C), ordApplied = new Float32Array(C);
let orderVersion = 0, orderMovedAt = -1;
function rotAbout(k, a) { const c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = k; return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]; }
const mv = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
function orderTargets(by) {
  const out = new Float32Array(C); if (!by) return out;
  const lon = (c) => { const v = eqToEcl(baseCentre[c]); return Math.atan2(v[1], v[0]); };
  const cs = [...Array(C).keys()].filter((c) => c !== sky.pole);
  if (cs.length <= 1) return out;
  const slots = cs.map(lon).sort((a, b) => a - b);
  let seq;
  if (by === 'size') seq = cs.slice().sort((a, b) => sky.members[b].length - sky.members[a].length);
  else { seq = [cs.slice().sort((a, b) => sky.members[b].length - sky.members[a].length)[0]]; const left = new Set(cs.filter((c) => c !== seq[0])); while (left.size) { const cur = seq[seq.length - 1]; let b = -1; for (const c of left) if (b < 0 || sky.affinity[cur][c] > sky.affinity[cur][b]) b = c; seq.push(b); left.delete(b); } }
  seq.forEach((c, k) => { let d = slots[k] - lon(c); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; out[c] = d; });
  return out;
}
function applyOrder() {
  let changed = false;
  for (let c = 0; c < C; c++) {
    if (Math.abs(ordAng[c] - ordApplied[c]) < 1e-6) continue;
    changed = true; ordApplied[c] = ordAng[c];
    const R = rotAbout(ECL_POLE, ordAng[c]);
    for (const i of sky.members[c]) { const v = mv(R, [basePos[3 * i], basePos[3 * i + 1], basePos[3 * i + 2]]); pos[3 * i] = v[0]; pos[3 * i + 1] = v[1]; pos[3 * i + 2] = v[2]; posData[4 * i] = v[0]; posData[4 * i + 1] = v[1]; posData[4 * i + 2] = v[2]; }
    sky.centre[c] = mv(R, baseCentre[c]); sky.e1s[c] = mv(R, baseE1[c]); sky.e2s[c] = mv(R, baseE2[c]);
    const ext = sky.rho[c] * FIG_EXT;
    figInst.set([...sky.centre[c], ...sky.e1s[c].map((x) => x * ext), ...sky.e2s[c].map((x) => x * ext)], c * 14);
  }
  if (!changed) return;
  orderVersion++; orderMovedAt = performance.now();
  gl.bindTexture(gl.TEXTURE_2D, posTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RGBA, gl.FLOAT, posData);
  gl.bindBuffer(gl.ARRAY_BUFFER, figIB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, figInst);
}

// asterisms: inside a constellation, the stars that reach each of its brightest stars first, by relation (a breadth-first
// flood over real relations from the heads); each has a dominant kind. This is data, and it stays when D lifts decoration.
const asterisms = Array.from({ length: C }, () => []);
const asterOf = new Int32Array(n).fill(-1);
for (let c = 0; c < C; c++) {
  const mem = sky.members[c]; if (mem.length < 40) continue;
  const K_ = Math.max(4, Math.min(9, Math.round(Math.sqrt(mem.length) / 3.5)));
  const heads = mem.slice().sort((a, b) => sky.mag[a] - sky.mag[b] || T.nodeWeight[b] - T.nodeWeight[a]).slice(0, K_);
  // each star goes to the head it is near in the plate AND close to by relation: cost = distance × (1 + 0.45·hops),
  // so the cells are compact (a figure has parts) and still follow the real relations (a hub cannot swallow the sky)
  const hops = heads.map((h) => { const d = new Map([[h, 0]]); let q = [h]; for (let L = 1; L <= 4 && q.length; L++) { const nq = []; for (const u of q) for (let k = T.adjOffsets[u]; k < T.adjOffsets[u + 1]; k++) { const v = T.adjNeighbors[k]; if (comm[v] !== c || d.has(v)) continue; d.set(v, L); nq.push(v); } q = nq; } return d; });
  const grp = new Map();
  for (const i of mem) { let best = 0, bc = Infinity; heads.forEach((h, k) => { const dd = Math.hypot(sky.lx[i] - sky.lx[h], sky.ly[i] - sky.ly[h]), hp = hops[k].has(i) ? hops[k].get(i) : 5, cst = dd * (1 + 0.45 * hp); if (cst < bc) { bc = cst; best = k; } }); grp.set(i, best); }
  const groups = heads.map((h) => ({ head: h, members: [], kinds: new Array(KINDS.length).fill(0) }));
  for (const [i, k] of grp) { groups[k].members.push(i); asterOf[i] = groups[k].head; }
  for (const gr of groups) {
    const set = new Set(gr.members);
    for (const i of gr.members) for (let k = T.adjOffsets[i]; k < T.adjOffsets[i + 1]; k++) { const v = T.adjNeighbors[k]; if (v > i && set.has(v)) gr.kinds[T.edgeKind[T.adjEdges[k]]]++; }
    let b = 0; for (let k = 1; k < gr.kinds.length; k++) if (gr.kinds[k] > gr.kinds[b]) b = k;
    const tot = gr.kinds.reduce((p, x) => p + x, 0) || 1; gr.dom = b; gr.pct = Math.round(100 * gr.kinds[b] / tot);
    // a hull in the constellation's own plane, trimmed to the inner 88% so one stray star does not balloon it
    const mx = gr.members.reduce((s, i) => s + sky.lx[i], 0) / gr.members.length, my = gr.members.reduce((s, i) => s + sky.ly[i], 0) / gr.members.length;
    const pts = gr.members.slice().sort((a, b) => Math.hypot(sky.lx[a] - mx, sky.ly[a] - my) - Math.hypot(sky.lx[b] - mx, sky.ly[b] - my)).slice(0, Math.max(3, Math.ceil(gr.members.length * 0.88)));
    pts.sort((a, b) => sky.lx[a] - sky.lx[b] || sky.ly[a] - sky.ly[b]);
    const cr = (o, a, b) => (sky.lx[a] - sky.lx[o]) * (sky.ly[b] - sky.ly[o]) - (sky.ly[a] - sky.ly[o]) * (sky.lx[b] - sky.lx[o]);
    const lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let k = pts.length - 1; k >= 0; k--) { const p = pts[k]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    gr.hull = lo.slice(0, -1).concat(up.slice(0, -1));
  }
  asterisms[c] = groups.filter((gr) => gr.members.length >= 8).sort((a, b) => b.members.length - a.members.length);
}

const vaoFS = gl.createVertexArray();
gl.bindVertexArray(null);

// ------------------------------------------------------------------------------------------ palettes
const srgb = (h) => { const x = parseInt(h.slice(1), 16); return [(x >> 16 & 255) / 255, (x >> 8 & 255) / 255, (x & 255) / 255]; };
const absorb = (h, k = 1) => srgb(h).map((c) => -Math.log(Math.max(c, 0.02)) * k);
const PAL = [
  { // deep night: emitted light (linear)
    prov: [[0.78, 0.86, 1.0], [1.0, 0.80, 0.50], [1.0, 0.56, 0.30], [0.46, 0.66, 1.0], [1.0, 0.36, 0.30]],
    provE: [[0.55, 0.62, 0.80], [0.85, 0.66, 0.40], [1.0, 0.55, 0.30], [0.45, 0.65, 1.0], [1.0, 0.40, 0.34]],
    con: [0.62, 0.57, 0.46], bridge: [0.74, 0.62, 1.0],
    lines: [[0.20, 0.27, 0.42], [0.30, 0.36, 0.52], [0.55, 0.45, 0.24], [0.50, 0.41, 0.22]], lineA: [0.55, 0.75, 0.8, 0.8],
    figInk: [0.36, 0.48, 0.70],
    // eight pale, soft nebular washes (decoration, lifted by D): visibly distinct hues across constellations,
    // clearly paler and mistier than the bright provenance star colours
    wash: [
      [0.44, 0.30, 0.66], // pale lavender-mist
      [0.10, 0.54, 0.60], // sea-teal mist
      [0.22, 0.56, 0.28], // pale sage-green
      [0.18, 0.34, 0.68], // slate-indigo
      [0.60, 0.44, 0.16], // warm ochre-mist
      [0.60, 0.24, 0.40], // dusty rose-plum
      [0.14, 0.58, 0.46], // pale aquamarine
      [0.50, 0.52, 0.18], // soft olive-gold
    ],
    skyA: [0.004, 0.006, 0.013], skyB: [0.014, 0.021, 0.042], milk: [0.085, 0.10, 0.17], paper: [0, 0, 0], rimInk: [0, 0, 0],
  },
  { // engraved, hand-coloured chart: optical density of inks
    prov: [absorb('#1c1a18'), absorb('#a3221f'), absorb('#b26a12'), absorb('#163f80'), absorb('#25705c')],
    provE: [absorb('#3a3632', 0.55), absorb('#a3221f', 0.6), absorb('#b26a12', 0.7), absorb('#163f80', 0.7), absorb('#25705c', 0.7)],
    con: absorb('#1e1b18', 0.62), bridge: absorb('#6c3a8a', 0.9),
    lines: [absorb('#2c4f78', 0.32), absorb('#2c4f78', 0.5), absorb('#9a6a1c', 0.55), absorb('#9a6a1c', 0.55)], lineA: [1, 1, 1, 1],
    figInk: absorb('#6e4426', 0.62),
    wash: ['#e9b8b0', '#f0d58e', '#bdd3a8', '#a9c6e0', '#d3bde3', '#a6d6cb', '#f3c6a0', '#c9cfdc'].map((h) => absorb(h, 0.62)),
    skyA: [0, 0, 0], skyB: [0, 0, 0], milk: [0, 0, 0], paper: [0.925, 0.886, 0.800], rimInk: absorb('#211d19', 0.75),
  },
];

// ------------------------------------------------------------------------------------------ targets & sizing
let W = 1, H = 1, dpr = 1, fine = 1, grain = 1, scene = null, dens = null, mips = [];
let prevLogFar = null, namePlan = null, uiBoxesDirty = true, uiBoxesCache = [], uiBoxesAt = -1e9, cachedErrataW = 0, pristineSavedView = null;
const cleanPlanCache = new Map();
const uiScale = () => Math.max(1, Math.min(1.44, Math.min(W, H) / 1000));
const rimPad = () => Math.round(58 * uiScale());
const scaleFar = () => Math.max(120, Math.min(W, H) * 0.5 - rimPad()) / THETA_CHART;
/** The canvas the sky is drawn on. grain: fewer pixels while it moves, where a computer needs that (../../pace.js). */
function pixels() {
  dpr = fine * grain; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  freeTarget(gl, scene); freeTarget(gl, dens); mips.forEach((m) => freeTarget(gl, m));
  scene = target(gl, canvas.width, canvas.height);
  dens = target(gl, Math.max(1, canvas.width >> 2), Math.max(1, canvas.height >> 2));
  mips = []; let w = canvas.width >> 1, h = canvas.height >> 1;
  for (let i = 0; i < 6 && w > 4 && h > 4; i++) { mips.push(target(gl, w, h)); w >>= 1; h >>= 1; }
}
function resize() {
  if (window.innerWidth <= 0 || window.innerHeight <= 0) { prevLogFar ??= Math.log(scaleFar()); return; }   // it fits itself once there is a window to fit
  const oldLogFar = prevLogFar;
  fine = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight; pixels();
  ink.width = Math.round(W * fine); ink.height = Math.round(H * fine);
  if (dissolveEl) { dissolveEl.width = ink.width; dissolveEl.height = ink.height; dissolveA = 0; dissolveEl.style.opacity = '0'; }
  const newLogFar = Math.log(scaleFar());
  if (oldLogFar !== null) {
    const d = newLogFar - oldLogFar;
    if (Math.abs(d) > 1e-5) {
      cam.logS += d; cam.logST += d;
      if (cam.fly && cam.fly.turn) { cam.fly.l0 += d; cam.fly.l1 += d; }
    }
  }
  prevLogFar = newLogFar;
  namePlan = null;
  uiBoxesDirty = true;
}
resize();

// ------------------------------------------------------------------------------------------ camera (quaternion: view → world)
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qAxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qNorm = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
const qRot = (q, v) => { const u = [q[0], q[1], q[2]], t = cross3(u, v).map((x) => 2 * x), c = cross3(u, t); return [v[0] + q[3] * t[0] + c[0], v[1] + q[3] * t[1] + c[1], v[2] + q[3] * t[2] + c[2]]; };
function qFromTo(u, v) {
  const d = dot3(u, v);
  if (d < -0.999999) { let ax = cross3([1, 0, 0], u); if (Math.hypot(...ax) < 1e-6) ax = cross3([0, 1, 0], u); return qAxis(norm3(ax), Math.PI); }
  const c = cross3(u, v); return qNorm([c[0], c[1], c[2], 1 + d]);
}
function qFromBasis(R, U, F) {     // columns of a rotation matrix → quaternion
  const m00 = R[0], m10 = R[1], m20 = R[2], m01 = U[0], m11 = U[1], m21 = U[2], m02 = F[0], m12 = F[1], m22 = F[2];
  const tr = m00 + m11 + m22; let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
  return qNorm(q);
}
// a view that looks at dir with celestial north up (or, at the pole, with RA 0h down)
function lookQ(dir) {
  const F = norm3(dir);
  let up = [0, 0, 1];
  if (Math.abs(dot3(F, up)) > 0.995) up = [-1, 0, 0];
  const R = norm3(cross3(up, F)), U = cross3(F, R);
  return qFromBasis(R, U, F);
}

const STEREO_K = THETA_CHART / (2 * Math.tan(THETA_CHART / 2));
let stereoShown = 0, stereoTarget = 0;
const cam = {
  q: lookQ([0, 0, 1]), logS: Math.log(scaleFar()), logST: Math.log(scaleFar()), k: st.dome ? 1 : 0,
  off: [0, 0], anchor: null, omega: null, fly: null, dragging: false, scope: 0,
};
let B = { R: [1, 0, 0], U: [0, 1, 0], F: [0, 0, 1] };
const basis = () => { B.R = qRot(cam.q, [1, 0, 0]); B.U = qRot(cam.q, [0, 1, 0]); B.F = qRot(cam.q, [0, 0, 1]); };
const mirror = () => (st.sky ? -1 : 1);
const scale = () => Math.exp(cam.logS);
const radial = (th, k, stereo = stereoShown) => {
  const rFlat = stereo > 1e-4 ? th + (2 * Math.tan(Math.min(th, 2.5) * 0.5) * STEREO_K - th) * stereo : th;
  return rFlat + (Math.tan(Math.min(th, 1.42)) - rFlat) * k;
};
function invRadial(r, k, stereo = stereoShown) {
  if (k < 1e-3 && stereo < 1e-4) return r;
  let lo = 0, hi = Math.PI; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (radial(m, k, stereo) < r) lo = m; else hi = m; } return (lo + hi) / 2;
}
// world → css px (y down); returns theta too
const PJ = { x: 0, y: 0, th: 0 };
function project(wx, wy, wz, out = PJ) {
  const vx = wx * B.R[0] + wy * B.R[1] + wz * B.R[2], vy = wx * B.U[0] + wy * B.U[1] + wz * B.U[2], vz = wx * B.F[0] + wy * B.F[1] + wz * B.F[2];
  const th = Math.acos(Math.max(-1, Math.min(1, vz))), s = Math.hypot(vx, vy);
  const f = s > 1e-9 ? radial(th, cam.k) * scale() / s : 0;
  out.x = W / 2 + cam.off[0] + vx * f * mirror(); out.y = H / 2 - cam.off[1] - vy * f; out.th = th;
  return out;
}
function unprojectView(sx, sy) {
  const x = (sx - W / 2 - cam.off[0]) * mirror(), y = (H / 2 - cam.off[1] - sy);
  const rr = Math.hypot(x, y), th = invRadial(rr / scale(), cam.k);
  if (rr < 1e-9) return [0, 0, 1];
  return [x / rr * Math.sin(th), y / rr * Math.sin(th), Math.cos(th)];
}
const viewToWorld = (v) => [B.R[0] * v[0] + B.U[0] * v[1] + B.F[0] * v[2], B.R[1] * v[0] + B.U[1] * v[1] + B.F[1] * v[2], B.R[2] * v[0] + B.U[2] * v[1] + B.F[2] * v[2]];
const worldToView = (w) => [dot3(w, B.R), dot3(w, B.U), dot3(w, B.F)];
const unproject = (sx, sy) => viewToWorld(unprojectView(sx, sy));
// turn the sphere so that world direction w lies under pixel (sx, sy); returns the view rotation applied
function pin(w, sx, sy) {
  const vd = unprojectView(sx, sy), va = worldToView(w);
  const R = qFromTo(norm3(va), vd);
  cam.q = qNorm(qMul(cam.q, qConj(R))); basis();
  return R;
}

// van Wijk & Nuij smooth zoom-and-pan, in (angle, view width)
function vanWijk(a, b, rho = 1.25) {
  const rho2 = rho * rho, rho4 = rho2 * rho2, dx = b.x - a.x, d2 = dx * dx;
  let S, at;
  if (d2 < 1e-12) { S = Math.log(b.w / a.w) / rho; at = (t) => ({ x: a.x + t * dx, w: a.w * Math.exp(rho * t * S) }); }
  else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / rho;
    at = (t) => { const s = t * S, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; };
  }
  return { at, length: Math.abs(S) };
}
function flyTo(dir, scaleT, { slow = 1, rho = 1.25, onDone = null } = {}) {
  basis();
  const F0 = B.F, d = Math.acos(Math.max(-1, Math.min(1, dot3(F0, dir))));
  let axis = cross3(F0, dir); axis = Math.hypot(...axis) > 1e-9 ? norm3(axis) : B.U;
  const w0 = W / scale(), w1 = W / scaleT;
  const path = vanWijk({ x: 0, w: w0 }, { x: d, w: w1 }, rho);
  cam.fly = { path, axis, q0: cam.q.slice(), t: 0, T: Math.max(0.9, Math.min(7, 0.75 + path.length * 0.85)) * slow, onDone };
  cam.anchor = null; cam.omega = null;
}
const smoother = (t) => t * t * t * (t * (6 * t - 15) + 10);
function updateCamera(dt) {
  if (cam.fly && cam.fly.turn) {
    const f = cam.fly; f.t = reduceMotion ? 1 : Math.min(1, f.t + dt / f.T); const e = smoother(f.t);
    cam.q = qNorm(qSlerp(f.q0, f.q1, e)); cam.logS = cam.logST = f.l0 + (f.l1 - f.l0) * e;
    if (f.k1 != null) cam.k = f.k0 + (f.k1 - f.k0) * e;
    if (f.off1) { cam.off[0] = f.off0[0] + (f.off1[0] - f.off0[0]) * e; cam.off[1] = f.off0[1] + (f.off1[1] - f.off0[1]) * e; }
    basis();
    if (f.t >= 1) { if (f.k1 != null) cam.k = f.k1; if (f.off1) { cam.off[0] = f.off1[0]; cam.off[1] = f.off1[1]; } cam.fly = null; }
  } else if (cam.fly) {
    const f = cam.fly; f.t = reduceMotion ? 1 : Math.min(1, f.t + dt / f.T);
    const p = f.path.at(smoother(f.t));
    cam.q = qNorm(qMul(qAxis(f.axis, p.x), f.q0));
    cam.logS = cam.logST = Math.log(W / p.w);
    basis();
    if (f.t >= 1) { cam.fly = null; if (f.onDone) f.onDone(); }
  } else {
    const diff = cam.logST - cam.logS;
    if (reduceMotion || Math.abs(diff) < 1e-4) {
      cam.logS = cam.logST;
    } else {
      // smooth velocity-capped zoom easing so fast wheel input glides through powers instead of cutting
      const tau = 0.11 + 0.16 * Math.min(1, Math.abs(diff));
      let step = diff * (1 - Math.exp(-dt / tau));
      const maxStep = 2.55 * dt;
      if (Math.abs(step) > maxStep) step = Math.sign(step) * maxStep;
      cam.logS += step;
    }
    basis();
    if (cam.anchor) {
      pin(cam.anchor.w, cam.anchor.sx, cam.anchor.sy);
      if (Math.abs(cam.logST - cam.logS) < 1e-4) cam.anchor = null;
    }
    if (!cam.dragging && cam.omega) {
      const a = Math.hypot(...cam.omega);
      if (a * dt > 1e-7) { const R = qAxis(norm3(cam.omega), a * dt); cam.q = qNorm(qMul(cam.q, qConj(R))); basis(); }
      const decay = Math.exp(-dt / 0.33); cam.omega = cam.omega.map((x) => x * decay);
      if (a < 1e-4) cam.omega = null;
    }
  }
  const zlo = Math.log(scaleFar() * (HOSTED ? 0.45 : 0.88)), zhi = Math.log(scaleFar() * ZMAX);
  cam.logST = Math.max(zlo, Math.min(zhi, cam.logST)); cam.logS = Math.max(zlo, Math.min(zhi, cam.logS));
}

// the observer of the dome: 56° N; local sidereal time turns with the sky
const LAT = 55.98 * DEG;
st.lst = (() => {
  const nonPole = [...Array(C).keys()].filter((k) => k !== sky.pole).sort((a, b) => sky.rho[b] - sky.rho[a]);
  const c = nonPole.length ? sky.centre[nonPole[0]] : (C > 0 ? sky.centre[0] : null);
  return c ? Math.atan2(c[1], c[0]) : 0;
})();
function horizonBasis() {
  const Z = eq(st.lst, LAT), Nn = norm3([-Z[0] * Z[2], -Z[1] * Z[2], 1 - Z[2] * Z[2]]);
  return { Z, N: Nn, E: norm3(cross3([0, 0, 1], Z)) };
}
function lookUpQ(dir, up) { const F = norm3(dir); const R = norm3(cross3(up, F)), U = cross3(F, R); return qFromBasis(R, U, F); }
function qSlerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; if (d < 0) { b = b.map((x) => -x); d = -d; }
  if (d > 0.9995) return qNorm(a.map((x, k) => x + (b[k] - x) * t));
  const th = Math.acos(d), s0 = Math.sin((1 - t) * th) / Math.sin(th), s1 = Math.sin(t * th) / Math.sin(th);
  return a.map((x, k) => x * s0 + b[k] * s1);
}
function domeQ() { const h = horizonBasis(); const a = 32 * DEG; return lookUpQ([-h.N[0] * Math.cos(a) + h.Z[0] * Math.sin(a), -h.N[1] * Math.cos(a) + h.Z[1] * Math.sin(a), -h.N[2] * Math.cos(a) + h.Z[2] * Math.sin(a)], h.Z); }
function turnTo(q1, s1, T = 1.8, k1 = null, off1 = null) { cam.fly = { turn: true, q0: cam.q.slice(), q1, l0: cam.logS, l1: Math.log(s1), k0: cam.k, k1, off0: cam.off.slice(), off1, t: 0, T }; cam.anchor = null; cam.omega = null; }
// sidereal sign: make the sky turn counter-clockwise about the pole as seen in the sky view
let siderealSign = 1;
{
  basis(); const p0 = project(...eq(0.3, 40 * DEG), {}); const save = cam.q;
  cam.q = qNorm(qMul(qAxis([0, 0, 1], 0.05), cam.q)); basis();
  const p1 = project(...eq(0.3, 40 * DEG), {}); cam.q = save; basis();
  const cx = W / 2 + cam.off[0], cy = H / 2;
  const cr = (p0.x - cx) * (-(p1.y - cy)) - (-(p0.y - cy)) * (p1.x - cx);   // y-up cross product
  siderealSign = cr > 0 ? 1 : -1;
}

// ------------------------------------------------------------------------------------------ focus (hover / selection)
const adjO = T.adjOffsets, adjN = T.adjNeighbors, adjE = T.adjEdges;
let focusDirty = false;
const DRAW_MAX = 40;
let drawnSet = new Set();                 // neighbours whose relation to the held star is drawn
// choose at most DRAW_MAX relations, round-robin over (kind, destination constellation) groups, strongest first
function chooseDrawn(node) {
  const groups = new Map();
  for (let k = adjO[node]; k < adjO[node + 1]; k++) {
    const j = adjN[k], e = adjE[k], key = T.edgeKind[e] * 64 + comm[j];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(j);
  }
  const gl_ = [...groups.values()].map((l) => l.sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a]));
  gl_.sort((a, b) => b.length - a.length);
  const out = new Set();
  for (let round = 0; out.size < DRAW_MAX; round++) {
    let any = false;
    for (const l of gl_) if (round < l.length && out.size < DRAW_MAX) { out.add(l[round]); any = true; }
    if (!any) break;
  }
  return out;
}
const alone = () => (st.link >= 0 ? new Set([sky.src[st.link], sky.dst[st.link]]) : st.sel < 0 ? st.lit : null);
function setFocus(node) {
  const al = alone();
  if (al) {
    focusTarget.fill(26); drawnSet = new Set();
    for (const i of al) if (i >= 0 && i < n) focusTarget[i] = 255;
  } else if (node < 0) { focusTarget.fill(128); drawnSet = new Set(); }
  else {
    focusTarget.fill(26);
    drawnSet = chooseDrawn(node);
    for (let k = adjO[node]; k < adjO[node + 1]; k++) focusTarget[adjN[k]] = drawnSet.has(adjN[k]) ? 205 : 150;
    focusTarget[node] = 255;
  }
  focusDirty = true;
}
function updateFocus(dt) {
  if (!focusDirty) return;
  const k = reduceMotion ? 1 : 1 - Math.exp(-dt / 0.12); let moving = false;
  for (let i = 0; i < n; i++) {
    const d = focusTarget[i] - focusShown[i];
    if (Math.abs(d) > 0.5) { focusShown[i] += d * k; moving = true; } else focusShown[i] = focusTarget[i];
    focusData[i] = focusShown[i];
  }
  gl.bindTexture(gl.TEXTURE_2D, focusTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RED, gl.UNSIGNED_BYTE, focusData);
  if (!moving) focusDirty = false;
}
const focusNode = () => (st.sel >= 0 ? st.sel : alone() ? -1 : st.hover);

// ------------------------------------------------------------------------------------------ per-frame projection cache (labels, picking)
const sx = new Float32Array(n), sy = new Float32Array(n), sth = new Float32Array(n);
function projectAll() {
  const R = B.R, U = B.U, F = B.F, s = scale(), k = cam.k, st_ = stereoShown, m = mirror(), cx = W / 2 + cam.off[0], cy = H / 2 - cam.off[1];
  for (let i = 0; i < n; i++) {
    const wx = pos[3 * i], wy = pos[3 * i + 1], wz = pos[3 * i + 2];
    const vx = wx * R[0] + wy * R[1] + wz * R[2], vy = wx * U[0] + wy * U[1] + wz * U[2], vz = wx * F[0] + wy * F[1] + wz * F[2];
    const th = Math.acos(vz > 1 ? 1 : vz < -1 ? -1 : vz), q = Math.hypot(vx, vy);
    const rFlat = st_ > 1e-4 ? th + (2 * Math.tan((th < 2.5 ? th : 2.5) * 0.5) * STEREO_K - th) * st_ : th;
    const f = q > 1e-9 ? (rFlat + (Math.tan(th < 1.42 ? th : 1.42) - rFlat) * k) * s / q : 0;
    sx[i] = cx + vx * f * m; sy[i] = cy - vy * f; sth[i] = th;
  }
}
const epochVis = (i) => st.epochShown - when[i] + 0.05 > 0.5, tieVis = (e) => !came?.on || came.tieThere(e) >= 0.5;
// ------------------------------------------------------------------ looking back (../../came.js)
// While somebody does, the sky stands by days instead of years: the stars, the figures (from their first star) and the bands
// between them. DAY of the epoch make one day, so that a star comes in the time a thing takes to come.
const DAY = 1 / 0.3;
let came = null, when = year, stands = -1;
const sinceNow = Array.from({ length: C }, (_, c) => (c === sky.pole ? -1 : Math.max(0, sky.since[c])));
function lookBack() {
  const now = came?.on ? came.version : -1;
  if (stands !== now) {
    stands = now; when = now < 0 ? year : came.things.map((d) => d * DAY);
    for (let i = 0; i < n; i++) posData[4 * i + 3] = when[i];
    gl.bindTexture(gl.TEXTURE_2D, posTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, texW, texW, gl.RGBA, gl.FLOAT, posData);
    for (let c = 0; c < C; c++) sinceNow[c] = now < 0 ? (c === sky.pole ? -1 : Math.max(0, sky.since[c])) : sky.members[c].reduce((d, i) => Math.min(d, when[i]), EVER) + 0.3;
    for (const v of [vE, vB, vC]) { gl.bindBuffer(gl.ARRAY_BUFFER, v.came); gl.bufferSubData(gl.ARRAY_BUFFER, 0, Float32Array.from(v.list, (e) => (now < 0 ? -1e6 : came.ties[e] * DAY))); }
    const ties = new Map();
    if (now >= 0) for (let e = 0; e < E; e++) { const a = comm[sky.src[e]], b = comm[sky.dst[e]], k = Math.min(a, b) * 256 + Math.max(a, b); if (a !== b && !(ties.get(k) <= came.ties[e] * DAY)) ties.set(k, came.ties[e] * DAY); }
    for (const bd of bundles) bd.when = now < 0 ? bd.year - 0.5 : ties.get(bd.a * 256 + bd.b);
    st.epochShown = st.epoch;
  }
  if (now >= 0) st.epochShown = came.at * DAY - 0.05;   // by years a star is there a little before its own
}
const thetaMax = () => THETA_CHART + (THETA_DOME - THETA_CHART) * cam.k;
const starR = (i, zf) => 3.5 * Math.pow(0.68, sky.mag[i] - 1) * zf;
const ZMAX = 40;
let zoomF = 1, zl = 0, wFar = 1, wMid = 0, wNear = 0;
const meteor = { a: -1, b: -1, t: 0, d: null };      // the ambient sky's named meteor (a real discovery)
function pick(px, py) {
  let best = -1, bd = Infinity; const tm = thetaMax() - 0.05;
  for (let i = 0; i < n; i++) {
    if (sth[i] > tm || !epochVis(i)) continue;
    const dx = sx[i] - px, dy = sy[i] - py, d2 = dx * dx + dy * dy;
    const r = Math.max(10, starR(i, zoomF) * 1.8 + 4);     // at least 10 px, or the star's halo
    if (d2 < r * r && d2 < bd) { bd = d2; best = i; }
  }
  return best;
}
function singleBookOf(c) {
  if (c < 0 || c >= C) return -1;
  const works = sky.members[c].filter((i) => g.nodes[i].type === 'work' || g.nodes[i].type === 'manuscript');
  return works.length === 1 ? works[0] : -1;
}
function clusterDiameterPx(c) {
  if (c < 0 || c >= C) return 0;
  return 2 * sky.rho[c] * scale();
}
function resolveTarget(x, y) {
  const own = mine.hit(x, y), i = pick(x, y);
  const starDist = i >= 0 ? Math.hypot(sx[i] - x, sy[i] - y) : Infinity;
  if (own && (i < 0 || own.dist <= starDist)) return { own: true, hit: own };
  if (i >= 0) return { node: i, size: Math.max(3.6 * starR(i, zoomF), zl >= 2.2 ? 6 : 0) };
  const c = clusterAt(x, y);
  if (c >= 0) return { cluster: c, book: singleBookOf(c), size: clusterDiameterPx(c) };
  return {};
}
// is there a star within rad px of the pointer? (the sky stops turning while you reach for one)
function nearStar(px, py, rad) {
  const tm = thetaMax() - 0.05, r2 = rad * rad;
  for (let i = 0; i < n; i++) { if (sth[i] > tm) continue; const dx = sx[i] - px, dy = sy[i] - py; if (dx * dx + dy * dy < r2 && rankOf[i] < 4000) return true; }
  return false;
}
function clusterAt(px, py) {
  const w = unproject(px, py); let best = -1, bd = Infinity;
  for (let c = 0; c < C; c++) { const a = Math.acos(Math.max(-1, Math.min(1, dot3(w, sky.centre[c])))) / sky.rho[c]; if (a < 1.15 && a < bd) { bd = a; best = c; } }
  return best;
}

// ------------------------------------------------------------------------------------------ text of a node
const nodeLabel = (i) => g.nodes[i].label;
function designation(i) {
  const b = sky.bayer[i], c = comm[i];
  return b >= 0 ? { greek: GREEK[b], abbr: sky.abbr[c] } : { greek: '', abbr: `VC ${String(i + 1).padStart(4, '0')}` };
}
const SPECTRAL = ['A', 'G', 'K', 'B', 'M'];
// the engraved line of each relation kind, as an SVG sample (the same language as EDGE_FS)
function kindSVG(kind, conf = 1, w = 44, col = 'var(--ink2)', h = 10) {
  const y = h / 2; let s = '';
  const L = (sw, extra = '') => `<line x1="1" y1="${y}" x2="${w - 1}" y2="${y}" stroke="${col}" stroke-width="${sw}" ${extra}/>`;
  const brk = conf < 0.999 ? `stroke-dasharray="${(26 * (1 - 0.6 * (1 - conf))).toFixed(1)} ${(26 * 0.6 * (1 - conf)).toFixed(1)}"` : '';
  if (kind === 'contains') s = L(2.1, brk);
  else if (kind === 'wrote') { s = L(1.2, brk); for (let x = 5.5; x < w - 2; x += 9) s += `<circle cx="${x}" cy="${y}" r="1.9" fill="${col}"/>`; }
  else if (kind === 'annotates') { s = L(0.85, brk); for (let x = 2; x < w - 1; x += 6) s += `<line x1="${x}" y1="${y}" x2="${x}" y2="${y - 3.2}" stroke="${col}" stroke-width="1.2"/>`; }
  else if (kind === 'echoes') s = `<line x1="1" y1="${y - 1.45}" x2="${w - 1}" y2="${y - 1.45}" stroke="${col}" stroke-width="0.8" ${brk}/><line x1="1" y1="${y + 1.45}" x2="${w - 1}" y2="${y + 1.45}" stroke="${col}" stroke-width="0.8" ${brk}/>`;
  else if (kind === 'cites') { s = L(0.9, brk); for (let x = 14; x < w; x += 24) s += `<path d="M${x - 4.5} ${y - 3.4} L${x} ${y} L${x - 4.5} ${y + 3.4}" stroke="${col}" stroke-width="1" fill="none"/>`; }
  else if (kind === 'recalls') s = L(1.05, 'stroke-dasharray="9.9 5.1"');
  else if (kind === 'drafts') s = L(1.05, 'stroke-dasharray="6.9 3 1.5 3.6"');
  else if (kind === 'inferred') { const per = 9 - 4.5 * conf, duty = Math.max(0.6, (0.16 + 0.46 * conf * conf) * per); s = `<line x1="2" y1="${y}" x2="${w - 1}" y2="${y}" stroke="var(--p-claude)" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="${duty.toFixed(1)} ${(per - duty).toFixed(1)}"/>`; }
  else if (kind === 'bridges') s = `<path d="M1 ${y} L${w - 3} ${y - 1.3} L${w - 3} ${y + 1.3} Z" fill="var(--bridge)"/><circle cx="${w - 3}" cy="${y}" r="1.8" fill="var(--bridge)"/>`;
  else if (kind === 'links') s = L(1.1, 'stroke-dasharray="6 2"');
  return `<svg class="ks" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${s}</svg>`;
}
const PROV_NAME = ['the book’s', 'yours', 'Claude’s', 'Codex’s', 'Antigravity’s'];
const KIND_VERB = { contains: 'contains', wrote: 'wrote', annotates: 'annotates', echoes: 'echoes', cites: 'cites', recalls: 'recalls', drafts: 'drafts', inferred: 'inferred', bridges: 'bridges', links: 'links' };
function realKindLabel(i) {
  const nd = g.nodes[i];
  if (nd.ref && A.typeOf) {
    const t = A.typeOf(nd.ref);
    if (t === 'text') return 'chapter';
    if (t === 'annotation') return 'note';
    if (t === 'manuscript') return 'manuscript';
    if (t === 'chapter') return 'manuscript chapter';
    if (t === 'memory') return 'memory';
    if (t === 'work') return 'work';
    if (t) return t;
  }
  return TYPES[typeIdx[i]];
}
function nodeYearLabel(i) {
  const nd = g.nodes[i];
  if (nd.ref && A.typeOf && A.get) {
    const t = A.typeOf(nd.ref);
    const it = A.get(nd.ref);
    if (t === 'work' && it) return it.yearLabel || fmtYear(nd.year);
    if (t === 'text' || t === 'block' || t === 'passage' || t === 'footnote') {
      const wId = it && (it.workId || (A.entry && A.entry(nd.ref) && A.entry(nd.ref).parent));
      const w = wId ? A.get(wId) : null;
      if (w && w.yearLabel) return w.yearLabel;
      return fmtYear(nd.year);
    }
    const dt = A.dateOf ? A.dateOf(nd.ref) : null;
    if (dt && A.formatDate) return A.formatDate(dt);
    return fmtYear(nd.year);
  }
  return fmtYear(nd.year);
}
function liveTodayLabel() {
  if (A && A.meta && A.meta.today && A.formatDate) return A.formatDate(A.meta.today);
  return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function realText(ref) {
  try {
    const t = A.textOf(ref);
    if (t && t.trim()) return t;
  } catch (e) { /* not every id has text */ }
  const it = A.get(ref);
  if (!it) return '';
  return it.gloss || it.claim || it.thesis || it.summary || it.note || it.text || '';
}
function firstSentences(t, max = 230) {
  const s = t.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max); const k = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return k > 60 ? cut.slice(0, k + 1) : cut.replace(/\s+\S*$/, '') + ' …';
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');

// ------------------------------------------------------------------------------------------ the catalogue entry (telescope)
const entry = $('entry');
function openEntry(i) {
  const nd = g.nodes[i], d = designation(i), c = comm[i];
  const prov = provIdx[i];
  const yearTxt = nodeYearLabel(i);
  const kindTxt = realKindLabel(i);
  let html = `<span class="close" data-act="close">close · Esc</span>`;
  html += `<div class="desig">${d.greek ? `<b>${d.greek}</b>` : ''}${esc(d.abbr)} &nbsp;·&nbsp; ${esc(clusterName[c].toUpperCase())}</div>`;
  html += `<h2>${md(nd.label)}</h2>`;
  const openLabel = HOSTED ? 'Enter · open page' : 'Enter · fall into the page';
  html += `<div class="enter" data-act="leaf">${openLabel}</div>`;
  html += `<div class="meta"><span class="sw" style="background:var(--p-${PROVS[prov]})"></span>class ${SPECTRAL[prov]}, ${PROV_NAME[prov]} · ${esc(kindTxt)} · magnitude ${sky.mag[i]} · ${esc(yearTxt)} · ${T.nodeDegree[i]} ${T.nodeDegree[i] === 1 ? 'relation' : 'relations'}</div>`;
  if (nd.ref) {
    const txt = realText(nd.ref);
    const paras = txt ? txt.split(/\n\s*\n/).filter(Boolean) : [];
    let total = 0; const keep = [];
    for (const p of paras) { if (total > 1100) break; keep.push(p.length > 1300 ? p.slice(0, 1300).replace(/\s+\S*$/, '') + ' …' : p); total += p.length; }
    if (keep.length) html += `<div class="text">${keep.map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
    else if (A.get) {
      const it = A.get(nd.ref);
      const t = A.typeOf ? A.typeOf(nd.ref) : null;
      if (t === 'work' && it) {
        const lines = [];
        const by = [it.author, it.translator ? `tr. ${it.translator}` : ''].filter(Boolean).join(' · ');
        if (by) lines.push(by);
        if (it.subtitle) lines.push(it.subtitle);
        const chCount = (A.texts || []).filter((tx) => tx.workId === it.id).length;
        const stats = [chCount ? `${chCount} ${chCount === 1 ? 'chapter' : 'chapters'}` : '', it.words ? `${it.words.toLocaleString()} words` : ''].filter(Boolean).join(' · ');
        if (stats) lines.push(stats);
        if (g.clusters[c] && g.clusters[c].keywords && g.clusters[c].keywords.length) {
          lines.push(`Distinctive vocabulary: ${g.clusters[c].keywords.slice(0, 6).join(', ')}`);
        }
        if (lines.length) html += `<div class="work-meta">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>`;
      }
    }
    let src = ''; try { src = A.label(nd.ref); } catch (e) { src = nd.ref; }
    html += `<div class="src">${esc(src)}${keep.length < paras.length ? ' · continues in the archive' : ''}</div>`;
  }
  html += companionsHTML(i);
  entry.innerHTML = html; entry.hidden = false; entry.scrollTop = 0;
}
// the true neighbourhood, grouped by kind, then by the constellation it reaches; the drawn ones first
function companionsHTML(i, { all = false } = {}) {
  const drawn = st.sel === i || st.hover === i ? drawnSet : chooseDrawn(i);
  const byKind = new Map();
  for (let k = adjO[i]; k < adjO[i + 1]; k++) {
    const j = adjN[k], e = adjE[k], kd = T.edgeKind[e];
    if (!byKind.has(kd)) byKind.set(kd, []);
    byKind.get(kd).push([j, e]);
  }
  const deg = adjO[i + 1] - adjO[i];
  let html = `<h3>Companions · ${deg}${deg > drawn.size ? ` <span class="drawn">· ${drawn.size} drawn on the sky, the rest listed</span>` : ''}</h3>`;
  const kinds = [...byKind.keys()].sort((a, b) => byKind.get(b).length - byKind.get(a).length);
  for (const kd of kinds) {
    const list = byKind.get(kd);
    const kname = KINDS[kd];
    const meanConf = list.reduce((s, [, e]) => s + T.edgeConfidence[e], 0) / list.length;
    html += `<div class="kgroup"><div class="khead">${kindSVG(kname, meanConf, 44)}<span>${kname} · ${list.length}</span></div>`;
    const byC = new Map();
    for (const r of list) { const c = comm[r[0]]; if (!byC.has(c)) byC.set(c, []); byC.get(c).push(r); }
    const cs = [...byC.keys()].sort((a, b) => byC.get(b).length - byC.get(a).length);
    html += '<ol>';
    for (const c of cs) {
      const rs = byC.get(c).sort((a, b) => (drawn.has(b[0]) - drawn.has(a[0])) || (T.nodeWeight[b[0]] - T.nodeWeight[a[0]]));
      const show = all ? rs : rs.slice(0, 4);
      html += `<li class="kc"><span class="cn">${esc(clusterName[c])}${c === comm[i] ? '' : ' →'}</span><span class="items">`;
      html += show.map(([j, e]) => {
        const cf = T.edgeConfidence[e], out = sky.src[e] === i, dj = designation(j);
        const why = g.edges[e] && g.edges[e].why && !/^Chapter of /.test(g.edges[e].why) ? g.edges[e].why : '';
        return `<a data-node="${j}" class="${drawn.has(j) ? 'on' : ''} ${g.nodes[j].ref ? 'real' : 'gen'}">${out ? '' : '← '}${dj.greek ? `<span class="gk">${dj.greek}</span> ` : ''}${md(short(nodeLabel(j), 54))}${cf < 1 ? ` <span class="cf">${Math.round(cf * 100)}%</span>` : ''}</a>${why ? `<span class="why">${esc(why)}</span>` : ''}`;
      }).join('');
      if (rs.length > show.length) html += `<span class="more">and ${rs.length - show.length} more</span>`;
      html += '</span></li>';
    }
    html += '</ol></div>';
  }
  return html;
}
entry.addEventListener('click', (e) => {
  const li = e.target.closest('[data-node]');
  if (li) { selectNode(+li.dataset.node, { fly: true }); return; }
  if (e.target.closest('[data-act=close]')) backOut();
  if (e.target.closest('[data-act=leaf]') && st.sel >= 0) openLeaf(st.sel);
});
function selectNode(i, { fly = true, open = true } = {}) {
  st.sel = i; setFocus(i); st.focusCluster = comm[i];
  if (open && !HOSTED) openEntry(i);
  if (fly) {
    const s = Math.max(scale(), scaleFar() * 26);
    flyTo([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], s);
  }
}
function backOut() {
  if (leafOpen) { closeLeaf(); return; }
  if (!$('seek').hidden) { closeSeek(); return; }
  if (st.sel >= 0) { st.sel = -1; entry.hidden = true; setFocus(st.hover); return; }
  if (st.legend) { toggleLegend(false); return; }
  if (st.focusCluster >= 0) st.focusCluster = -1;
  // one power down, towards the whole plate
  const target = zl > 3.5 ? scaleFar() * 5 : scaleFar();
  if (zl > 0.3) flyTo(zl > 3.5 ? B.F : [0, 0, 1], target);
}

// ------------------------------------------------------------------------------------------ the leaf: falling into a page
// Enter on a held star opens its page: the eyepiece's round field grows until it is the page (and shrinks back on Esc).
let leafOpen = false, leafShot = null;
// copy the eyepiece's field (sky and lettering) into the leaf's round plate; done inside the frame, after drawing
function snapField() {
  const cv = leaf.querySelector('.l-field'); if (!cv || !leafShot) return;
  const c2 = cv.getContext('2d'), { x, y, r } = leafShot, s = dpr, f = fine;
  c2.clearRect(0, 0, 440, 440); c2.save(); c2.beginPath(); c2.arc(220, 220, 214, 0, 7); c2.clip();
  c2.drawImage(canvas, (x - r) * s, (y - r) * s, 2 * r * s, 2 * r * s, 6, 6, 428, 428);
  c2.drawImage(ink, (x - r) * f, (y - r) * f, 2 * r * f, 2 * r * f, 6, 6, 428, 428);
  c2.restore(); c2.strokeStyle = st.theme ? '#3a2a1c' : '#c9b48a'; c2.lineWidth = 2; c2.beginPath(); c2.arc(220, 220, 214, 0, 7); c2.stroke();
  c2.lineWidth = 0.8; c2.beginPath(); c2.arc(220, 220, 207, 0, 7); c2.stroke();
  leafShot = null;
}
const leaf = $('leaf');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (reduceMotion) st.growT = 99;     // no engraving sweep: the plate is shown finished
function leafHTML(i) {
  const nd = g.nodes[i], d = designation(i), c = comm[i], prov = provIdx[i];
  const m = motifOf[g.clusters[c].motif];
  let h = `<div class="l-plate"><canvas class="l-field" width="440" height="440"></canvas><div class="l-fieldcap">the field it fell from</div></div><header><div class="l-desig">${d.greek ? `<b>${d.greek}</b> ` : ''}${esc(d.abbr)} · ${esc(clusterName[c])}</div>`;
  h += `<h1>${md(nd.label)}</h1>`;
  h += `<div class="l-meta">class ${SPECTRAL[prov]}, ${PROV_NAME[prov]} · ${TYPES[typeIdx[i]]} · magnitude ${sky.mag[i]} · ${T.nodeDegree[i]} relations</div></header>`;
  h += '<div class="l-body">';
  if (nd.ref) {
    const txt = realText(nd.ref);
    let src = ''; try { src = A.label(nd.ref); } catch (e) { src = nd.ref; }
    const paras = txt.split(/\n\s*\n/).filter(Boolean);
    h += `<div class="l-text">${paras.map((p) => `<p>${md(p).replace(/\n/g, '<br>')}</p>`).join('') || '<p class="l-none">This record has no text of its own; it is known by its relations.</p>'}</div>`;
    h += `<div class="l-src">${esc(src)}${A.dateOf(nd.ref) ? ' · ' + esc(A.formatDate(A.dateOf(nd.ref))) : ''}</div>`;
  } else {
    h += '<div class="l-text"><p class="l-none">This record has no text of its own; it is known by its relations.</p></div>';
  }
  h += `</div><aside class="l-rel">${companionsHTML(i, { all: false })}</aside>`;
  h += `<footer>Esc returns to the sky · the star stays held</footer>`;
  return h;
}
function openLeaf(i) {
  if (i < 0 || i >= n) return;
  const nd = g.nodes[i];
  if (HOSTED && window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: 'graph.open', id: nd.ref || nd.id }, '*'); } catch (_) {}
    return;
  }
  if (st.sel !== i) selectNode(i, { fly: false });
  leaf.innerHTML = leafHTML(i); leaf.scrollTop = 0;
  const x = st.sel >= 0 && cam.scope > 0.3 ? W / 2 + cam.off[0] : sx[i], y = st.sel >= 0 && cam.scope > 0.3 ? H / 2 - cam.off[1] : sy[i];
  const r0 = cam.scope > 0.3 ? eyeR() : 24, r1 = Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) + 20;
  leaf.style.setProperty('--lx', x + 'px'); leaf.style.setProperty('--ly', y + 'px');
  leaf.style.setProperty('--r0', r0 + 'px'); leaf.style.setProperty('--r1', r1 + 'px');
  { const rs = cam.scope > 0.3 ? r0 : Math.min(170, W / 2, H / 2); leafShot = { x: Math.max(rs, Math.min(W - rs, x)), y: Math.max(rs, Math.min(H - rs, y)), r: rs }; }
  leaf.hidden = false; leaf.classList.remove('open'); void leaf.offsetWidth;
  leaf.classList.toggle('still', reduceMotion);
  leaf.classList.add('open'); leafOpen = true; body.classList.add('reading');
}
function closeLeaf(now = false) {
  if (!leafOpen) return;
  leafOpen = false; body.classList.remove('reading');
  leaf.classList.remove('open');
  if (now || reduceMotion) { leaf.hidden = true; return; }
  setTimeout(() => { if (!leafOpen) leaf.hidden = true; }, 760);
}
leaf.addEventListener('click', (e) => { const a = e.target.closest('[data-node]'); if (a) { closeLeaf(true); selectNode(+a.dataset.node); } });

// ------------------------------------------------------------------------------------------ seek
const seek = $('seek'), seekIn = $('seek-in'), seekOut = $('seek-out');
const searchIndex = g.nodes.map((nd, i) => ({ i, s: nd.label.toLowerCase(), real: nd.ref ? 1 : 0 }));
let seekRes = [], seekOn = 0;
function openSeek() { seek.hidden = false; seekIn.value = ''; seekOut.innerHTML = ''; seekRes = []; setTimeout(() => seekIn.focus(), 0); }
function closeSeek() { seek.hidden = true; seekIn.blur(); }
seekIn.addEventListener('input', () => {
  const q = seekIn.value.trim().toLowerCase(); seekRes = [];
  if (q.length >= 2) {
    for (let c = 0; c < C; c++) if (clusterName[c].toLowerCase().includes(q)) seekRes.push({ c });
    const hits = [];
    for (const r of searchIndex) { const k = r.s.indexOf(q); if (k >= 0) hits.push([r.i, (k === 0 ? 2 : 0) + r.real + T.nodeWeight[r.i]]); }
    hits.sort((a, b) => b[1] - a[1]);
    for (const [i] of hits.slice(0, 7 - Math.min(2, seekRes.length))) seekRes.push({ i });
  }
  seekOn = 0; renderSeek();
});
function renderSeek() {
  seekOut.innerHTML = seekRes.map((r, k) => {
    if (r.c !== undefined) return `<li class="${k === seekOn ? 'on' : ''}" data-k="${k}"><span class="d">constellation</span><span>${esc(clusterName[r.c])}</span></li>`;
    const d = designation(r.i);
    return `<li class="${k === seekOn ? 'on' : ''}" data-k="${k}"><span class="d">${d.greek ? `<b>${d.greek}</b> ` : ''}${esc(d.abbr)}</span><span>${md(nodeLabel(r.i))}</span></li>`;
  }).join('');
}
function chooseSeek(k) {
  const r = seekRes[k]; if (!r) return; closeSeek();
  if (r.c !== undefined) goCluster(r.c); else selectNode(r.i);
}
seekIn.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) { e.stopPropagation(); return; }
  if (e.key === 'ArrowDown') { seekOn = Math.min(seekRes.length - 1, seekOn + 1); renderSeek(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { seekOn = Math.max(0, seekOn - 1); renderSeek(); e.preventDefault(); }
  else if (e.key === 'Enter') { chooseSeek(seekOn); e.preventDefault(); }
  else if (e.key === 'Escape') { closeSeek(); e.preventDefault(); }
  e.stopPropagation();
});
seekOut.addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) chooseSeek(+li.dataset.k); });
function goCluster(c, opts = {}) {
  st.focusCluster = c;
  flyTo(sky.centre[c], (W * 0.62) / (sky.rho[c] * 2.6), opts);
}

// ------------------------------------------------------------------------------------------ legend & honesty
const cmTgt = $('cm-target');
if (cmTgt) cmTgt.textContent = (sky.pole >= 0 && clusterName[sky.pole]) ? clusterName[sky.pole] : '—';
const sign = (k, j = 0) => `<canvas class="lg-c" data-k="${k}" data-j="${j}"></canvas>`;
writeKey(mine.whole || g, {
  name: 'Uranographia', notes: sign('river'), strand: thread('#ffeecb', 'rgb(5, 8, 18)'),
  things: [[sign('mag'), 'more ties, brighter']],
  thing: (t) => sign('types', TYPES.indexOf(t)),
  hand: (p) => sign('spec', PROVS.indexOf(p)),
  ties: [[sign('con'), 'holds a book together'], [sign('bundle'), 'many ties together']],
  tie: (k) => kindSVG(k, k === 'inferred' ? 0.7 : 1, 64, 'var(--ink)', 14),
});
const legendBtn = $('legend-btn');
function toggleLegend(on = !st.legend) {
  st.legend = on; $('legend').hidden = !on;
  body.classList.toggle('legend-open', on);
  if (legendBtn) legendBtn.classList.toggle('on', on);
  if (on) drawLegend();
}
if (legendBtn) legendBtn.addEventListener('click', () => { noteInput(); toggleLegend(); });
$('legend').addEventListener('click', (e) => { if (e.target.closest('.shut')) toggleLegend(false); });
function drawLegend() {
  const night = st.theme === 0;
  const inkC = night ? '#d8ccb0' : '#2a2118';
  const provC = night ? ['#d9e2ff', '#ffd58e', '#ffa46e', '#86b4ff', '#ff7a6a'] : ['#22201e', '#a52a2a', '#b8731c', '#1f4e8c', '#2f7d6a'];
  for (const cv of document.querySelectorAll('.lg-c')) {
    const r = 3; cv.width = 64 * r; cv.height = 22 * r;   // as large as the key can be
    const c = cv.getContext('2d'); c.scale(r, r); c.clearRect(0, 0, 64, 22);
    const k = cv.dataset.k;
    const disc = (x, y, rad, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, rad, 0, 7); c.fill(); };
    const j = +cv.dataset.j, x = 32, y = 11;
    c.strokeStyle = inkC; c.fillStyle = inkC; c.lineWidth = 1;
    if (k === 'mag') [1.4, 2.4, 3.6, 5].forEach((rad, i) => disc(8 + i * 15 + i * i * 0.6, y, rad, inkC));
    if (k === 'river') {   // the stars of the Milky Way
      const glow = c.createRadialGradient(x, y * 2, 0, x, y * 2, 30); glow.addColorStop(0, 'rgba(236, 222, 214, .34)'); glow.addColorStop(1, 'rgba(190, 186, 226, 0)');
      c.save(); c.scale(1, 0.5); c.fillStyle = glow; c.fillRect(0, 0, 64, 44); c.restore();
      [[7, 13, 1], [15, 8, 1.5], [21, 14, 1], [28, 10, 2.1], [35, 15, 1.2], [40, 7, 1.2], [47, 12, 1.7], [56, 9, 1]].forEach(([a, b, rad], i) => { if (!night) disc(a, b, rad + 0.7, inkC); disc(a, b, rad, i % 3 ? '#fffaf0' : '#ffe3b8'); });
    }
    if (k === 'spec') disc(x, y, 4.6, provC[j]);
    if (k === 'types') {
      c.beginPath();
      if (j === 0) { c.arc(x, y, 2.2, 0, 7); c.fill(); c.beginPath(); c.arc(x, y, 4.5, 0, 7); c.stroke(); }
      if (j === 1) { c.moveTo(x, y - 4); c.lineTo(x + 4, y); c.lineTo(x, y + 4); c.lineTo(x - 4, y); c.fill(); }
      if (j === 2) { c.arc(x, y, 3, 0, 7); c.fill(); }
      if (j === 3) { c.arc(x, y, 2.4, 0, 7); c.fill(); c.fillRect(x - 5.5, y - 0.5, 11, 1); }
      if (j === 4) { c.arc(x, y, 3.6, 0, 7); c.stroke(); c.beginPath(); c.arc(x, y, 1.2, 0, 7); c.fill(); }
      if (j === 5) c.fillRect(x - 2.6, y - 2.6, 5.2, 5.2);
      if (j === 6) { c.moveTo(x, y - 3.5); c.lineTo(x + 3.4, y + 2.4); c.lineTo(x - 3.4, y + 2.4); c.fill(); }
      if (j === 7) { c.arc(x, y, 2, 0, 7); c.fill(); c.beginPath(); c.arc(x, y, 3.7, 0, 7); c.stroke(); c.beginPath(); c.arc(x, y, 5.3, 0, 7); c.stroke(); }
      if (j === 8) { c.setLineDash([1.2, 1.8]); c.arc(x, y, 3.6, 0, 7); c.stroke(); c.setLineDash([]); }
      if (j === 9) { c.arc(x, y, 3.2, 0, 7); c.stroke(); c.fillRect(x - 0.5, y - 6, 1, 2); c.fillRect(x - 0.5, y + 4, 1, 2); c.fillRect(x - 6, y - 0.5, 2, 1); c.fillRect(x + 4, y - 0.5, 2, 1); }
    }
    if (k === 'con') { disc(6, y, 3.4, inkC); disc(58, y, 2.4, inkC); c.strokeStyle = night ? '#9e957f' : '#2a2118'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(12, y); c.lineTo(53, y); c.stroke(); }
    if (k === 'bundle') { c.lineWidth = 0.8; c.beginPath(); c.moveTo(2, 7); c.lineTo(62, 7); c.moveTo(2, 15); c.lineTo(62, 15); c.stroke(); c.lineWidth = 0.6; c.beginPath(); for (let i = 5; i < 62; i += 3.4) { c.moveTo(i, 7); c.lineTo(i - 2.5, 15); } c.stroke(); }
  }
}

// ------------------------------------------------------------------------------------------ HUD (P)
const hud = $('hud');
const frameMs = [], workMs = []; let gpuMs = 0; const timerQ = []; let lastHud = 0;
function hudText() {
  const a = frameMs.slice().sort((x, y) => x - y);
  const avg = a.reduce((s, x) => s + x, 0) / Math.max(1, a.length), p95 = a[Math.floor(a.length * 0.95)] || 0;
  const w = workMs.slice().sort((x, y) => x - y), wavg = w.reduce((s, x) => s + x, 0) / Math.max(1, w.length), wp95 = w[Math.floor(w.length * 0.95)] || 0;
  return `frame  ${avg.toFixed(2)} ms avg · ${p95.toFixed(2)} ms p95  (${(1000 / Math.max(avg, 0.01)).toFixed(0)} Hz rAF interval)\n` +
    `cpu    ${wavg.toFixed(2)} ms avg · ${wp95.toFixed(2)} ms p95  (JS work per frame, performance.now)\n` +
    `gpu    ${extTimer ? gpuMs.toFixed(2) + ' ms (timer query)' : 'n/a (no EXT_disjoint_timer_query_webgl2)'}\n` +
    `stars  ${n.toLocaleString()} · relations ${E.toLocaleString()} · constellations ${C}\n` +
    `power  ${zl.toFixed(2)} (${instrument()}) · ${canvas.width}×${canvas.height} px · layout ${sky.ms.toFixed(0)} ms`;
}
const instrument = () => (zl < 1.4 ? 'naked eye' : zl < 3.8 ? 'opera glass' : 'telescope');

// ------------------------------------------------------------------------------------------ input
function noteInput() {
  st.lastInput = st.time;
  if (st.ambient) setAmbient(false);
}
function clearHover() {
  hoverCand = -1;
  if (st.hover >= 0) {
    st.hover = -1;
    if (st.sel < 0) setFocus(-1);
  }
}
let down = null;
const wheelGesture = { lastT: -1e9, startLogS: 0 };
canvas.addEventListener('pointerleave', () => { pointer.near = false; });
canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return;   // the first button takes hold, and no other
  noteInput(); clearHover(); canvas.setPointerCapture(e.pointerId);
  basis();
  down = { x: e.clientX, y: e.clientY, w: unproject(e.clientX, e.clientY), t: performance.now(), moved: false, lx: e.clientX, ly: e.clientY, lt: performance.now() };
  cam.fly = null; cam.anchor = null; cam.omega = null; cam.dragging = true; canvas.classList.add('dragging');
});
canvas.addEventListener('pointermove', (e) => {
  if (down && !(e.buttons & 1)) letGo();   // it was let go of where nobody could tell us
  if (!down) {
    if (st.ambient && (Math.abs(e.movementX) + Math.abs(e.movementY)) > 2) noteInput();
    hoverAt(e.clientX, e.clientY); return;
  }
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
  if (!down.moved) return;
  basis();
  const R = pin(down.w, e.clientX, e.clientY);
  const now = performance.now(), dt = Math.max(1 / 240, (now - down.lt) / 1000);
  const ang = 2 * Math.acos(Math.min(1, Math.abs(R[3])));
  const ax = Math.hypot(R[0], R[1], R[2]) > 1e-9 ? norm3([R[0], R[1], R[2]]) : [0, 1, 0];
  const w = ax.map((x) => x * ang / dt * Math.sign(R[3] || 1));
  cam.omega = cam.omega ? cam.omega.map((x, k) => x + (w[k] - x) * 0.35) : w;
  down.lt = now;
});
canvas.addEventListener('pointerup', (e) => {
  if (e.button) return;
  cam.dragging = false; canvas.classList.remove('dragging');
  if (down && !down.moved) {
    cam.omega = null;
    if (app) {
      const tgt = resolveTarget(e.clientX, e.clientY);
      if (tgt.own) mine.pressed(e.clientX, e.clientY);
      else if (tgt.node !== undefined) app.pressed(tgt.node, e.clientX, e.clientY, { size: tgt.size });
      else if (mine.held || st.sel >= 0 || st.link >= 0 || pickLink(e.clientX, e.clientY) >= 0) app.pressed(-1, e.clientX, e.clientY);
      else if (tgt.book >= 0) app.pressed(tgt.book, e.clientX, e.clientY, { size: tgt.size });
      else if (tgt.cluster >= 0 && zl < 2.2) { app.went(); goCluster(tgt.cluster); }
    } else {
      const i = pick(e.clientX, e.clientY);
      if (i >= 0) selectNode(i);
      else {
        const c = clusterAt(e.clientX, e.clientY);
        if (c >= 0 && zl < 2.2) goCluster(c);
        else if (st.sel >= 0) backOut();
      }
    }
  } else if (down && cam.omega && performance.now() - down.lt > 80) cam.omega = null;
  down = null;
});
// A drag that is taken away (another window comes to the front, the system wants the finger) ends where it is.
const letGo = () => { cam.dragging = false; cam.omega = null; down = null; keys.clear(); canvas.classList.remove('dragging'); };
canvas.addEventListener('pointercancel', letGo);
window.addEventListener('blur', letGo);
canvas.addEventListener('contextmenu', (e) => {
  if (!app) return;
  e.preventDefault();
  const tgt = resolveTarget(e.clientX, e.clientY);
  if (tgt.own) mine.inspect(e.clientX, e.clientY);
  else if (tgt.node !== undefined) app.inspect(tgt.node, e.clientX, e.clientY);
  else if (tgt.book >= 0) app.inspect(tgt.book, e.clientX, e.clientY);
  else app.inspect(-1, e.clientX, e.clientY);
});
canvas.addEventListener('dblclick', (e) => {
  if (!app) return;
  const tgt = resolveTarget(e.clientX, e.clientY);
  if (tgt.own) mine.opened(e.clientX, e.clientY);
  else if (tgt.node !== undefined) app.doublePressed(tgt.node, e.clientX, e.clientY, { size: tgt.size });
  else if (tgt.book >= 0) app.doublePressed(tgt.book, e.clientX, e.clientY, { size: tgt.size });
  else app.doublePressed(-1, e.clientX, e.clientY);
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!e.ctrlKey && (e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15)) return;
  noteInput(); clearHover();
  cam.fly = null; basis();
  const now = performance.now();
  if (now - wheelGesture.lastT > 380) wheelGesture.startLogS = cam.logS;
  wheelGesture.lastT = now;
  const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
  const gain = e.ctrlKey ? 0.009 : 0.00145;
  const step = Math.sign(dy) * Math.min(Math.abs(dy) * gain, e.ctrlKey ? 0.12 : 0.29);
  cam.logST = Math.max(Math.log(scaleFar() * (HOSTED ? 0.45 : 0.88)), Math.min(Math.log(scaleFar() * ZMAX), cam.logST - step));
  let ax = e.clientX, ay = e.clientY;
  if (!e.ctrlKey && dy < 0 && zl > 0.8 && !nearStar(e.clientX, e.clientY, 70) && !river.near(e.clientX, e.clientY, 120)) {
    // over empty sky, lean the zoom towards the nearest bright stars so it never dives into a void
    let best = -1, bd = Infinity; const tm = thetaMax() - 0.08;
    for (let i = 0; i < n; i++) { if (rankOf[i] > 700 || sth[i] > tm || !epochVis(i)) continue; const d = (sx[i] - ax) ** 2 + (sy[i] - ay) ** 2; if (d < bd) { bd = d; best = i; } }
    if (best >= 0) { const f = Math.min(0.35, 0.12 * Math.abs(dy) / 100 + 0.1); ax += (sx[best] - ax) * f; ay += (sy[best] - ay) * f; }
  }
  if (dy < 0 && zl > 1.6) {
    // a ceiling that follows the sky: stop where the field would hold fewer than keepN stars, never dive into blank sky
    const keepN = Math.min(10, Math.max(2, Math.floor((n + river.count) * 0.5)));
    const top10 = new Float64Array(keepN);
    let cnt = 0, minIdx = 0, minVal = Infinity;
    const tm = thetaMax() - 0.05, m = 24, cx = e.clientX, cy = e.clientY;
    for (let i = 0, all = n + river.count; i < all; i++) {   // your notes are stars as well
      const own = i - n;
      if (own < 0 ? sth[i] > tm || !epochVis(i) : !river.seen[own]) continue;
      const dx = (own < 0 ? sx[i] : river.x[own]) - ax, dy_ = (own < 0 ? sy[i] : river.y[own]) - ay;
      const fx = dx > 0 ? (W - m - cx) / dx : dx < 0 ? (m - cx) / dx : 1e9;
      const fy = dy_ > 0 ? (H - m - cy) / dy_ : dy_ < 0 ? (m - cy) / dy_ : 1e9;
      const f = fx < fy ? fx : fy;
      if (f <= 0) continue;
      if (cnt < keepN) {
        top10[cnt] = f;
        if (f < minVal) { minVal = f; minIdx = cnt; }
        cnt++;
      } else if (f > minVal) {
        top10[minIdx] = f;
        minVal = top10[0]; minIdx = 0;
        for (let k = 1; k < keepN; k++) if (top10[k] < minVal) { minVal = top10[k]; minIdx = k; }
      }
    }
    const fK = cnt >= keepN ? minVal : 1;
    cam.logST = Math.min(cam.logST, Math.max(cam.logS, cam.logS + Math.log(Math.max(1, fK))));
  }
  cam.anchor = { sx: e.clientX, sy: e.clientY, w: unproject(ax, ay) };
}, { passive: false });
// Your notes as they stand in the window (yours.js).
const river = { count: 0, x: [], y: [], seen: [], near(x, y, far) { for (let k = 0; k < this.count; k++) if (this.seen[k] && (this.x[k] - x) ** 2 + (this.y[k] - y) ** 2 < far * far) return true; return false; } };
let hoverTimer = 0, hoverCand = -1;
let pointer = { x: -1, y: -1, near: false };
function hoverAt(x, y) {
  pointer.x = x; pointer.y = y; pointer.near = nearStar(x, y, 40);
  if (cam.fly || st.ambient) return;
  const i = pick(x, y);
  canvas.classList.toggle('pointing', i >= 0);
  if (i !== hoverCand) { hoverCand = i; hoverTimer = st.time; }
}
function applyHover() {
  if (hoverCand !== st.hover && st.time - hoverTimer > 0.07) {
    st.hover = hoverCand;
    if (st.sel < 0 && !alone()) setFocus(st.hover);
  }
}
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target === seekIn || (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName))) return;
  noteInput();
  const k = e.key;
  if (k === '/') { openSeek(); e.preventDefault(); return; }
  if (k === 'Escape') { backOut(); return; }
  if (k === 'Enter') { const i = st.sel >= 0 ? st.sel : st.hover; if (i >= 0 && !leafOpen) openLeaf(i); return; }
  if (k === 'd' || k === 'D') { st.deco = st.deco ? 0 : 1; return; }
  if (k === 'l' || k === 'L') { toggleLegend(); return; }
  if (k === 'p' || k === 'P') { st.hud = !st.hud; hud.hidden = !st.hud; return; }
  if (k === 't' || k === 'T') { st.userTheme = st.userTheme ? 0 : 1; setTheme(st.userTheme); return; }
  if (k === 'u' || k === 'U') { togglePristine(); return; }
  if (k === 'b' || k === 'B') { if (!HOSTED) toggleBrief(); return; }
  if (k === 'e' || k === 'E') { if (!HOSTED) toggleErrata(); return; }
  if (k === 'Backspace') { if (!HOSTED && window.graph) { e.preventDefault(); window.graph.stepBack(); } return; }
  if ((k === 'k' || k === 'K') && hand.proposal) { keepProp(); return; }
  if ((k === 'x' || k === 'X') && hand.proposal) { dismissProp(); return; }
  if (k === 'g' || k === 'G') { st.sky = !st.sky; return; }
  if (k === 'v' || k === 'V') { setDome(!st.dome); return; }
  if (k === 'a' || k === 'A') { setAmbient(true); return; }
  if (k === '0' || k === 'Home') { home(); return; }
  if (k === '[') {
    if (liveYears.length) {
      const cur = Math.floor(st.epoch);
      const prev = liveYears.filter((y) => y < cur).pop();
      if (prev !== undefined) st.epoch = prev + 0.95;
    }
    return;
  }
  if (k === ']') {
    if (liveYears.length) {
      const cur = Math.floor(st.epoch);
      const next = liveYears.find((y) => y > cur);
      st.epoch = next !== undefined ? Math.min(TODAY_EPOCH, next + 0.95) : TODAY_EPOCH;
    }
    return;
  }
  if (k === '+' || k === '=') { zoomBy(0.55); return; }
  if (k === '-' || k === '_') { zoomBy(-0.55); return; }
  keys.add(k.toLowerCase());
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
function zoomBy(d) { cam.fly = null; basis(); cam.logST += d; cam.anchor = { sx: W / 2 + cam.off[0], sy: H / 2 - cam.off[1], w: B.F }; }
function keyPan(dt) {
  // arrows pan; W/S tilt up and down (A and D are taken by ambient and decoration, as the brief requires)
  let dx = 0, dy = 0; const sp = 520 * dt;
  if (keys.has('arrowleft')) dx += sp;
  if (keys.has('arrowright')) dx -= sp;
  if (keys.has('arrowup') || keys.has('w')) dy += sp;
  if (keys.has('arrowdown') || keys.has('s')) dy -= sp;
  if (!dx && !dy) return;
  cam.fly = null;
  const cx = W / 2 + cam.off[0], cy = H / 2 - cam.off[1];
  pin(unproject(cx, cy), cx + dx, cy + dy);
}
function home() { st.focusCluster = -1; if (st.sel >= 0) { st.sel = -1; entry.hidden = true; setFocus(-1); } if (st.dome) setDome(false); else flyTo([0, 0, 1], scaleFar()); }
function applyThemeNow(t) { st.theme = t; body.classList.toggle('chart', t === 1); body.classList.toggle('night', t === 0); if (st.legend) drawLegend(); }
function setTheme(t, instant = false) {
  if (t === st.theme && pendingTheme === null) return;
  if (instant || reduceMotion || !dctx || st.growT < 0.25) {
    pendingTheme = null; dissolveA = 0; if (dissolveEl) dissolveEl.style.opacity = '0';
    applyThemeNow(t);
    return;
  }
  pendingTheme = t;
}
function setDome(on) {
  st.dome = on;
  if (on) turnTo(domeQ(), (W / 2) / Math.tan(58 * DEG), 2.2);
  else turnTo(lookQ([0, 0, 1]), scaleFar(), 2.0);
}

// ------------------------------------------------------------------------------------------ ambient
// The ambient sky acts out three true things in turn, over minutes:
//   a meteor that is a real discovery, named as it falls;
//   the precession of the years: the sky rewinds and fills again year by year, a sun walking the ecliptic
//     (the ecliptic is chronological order, so the sun stands where that year's works or notes enter);
//   risings and settings over the horizon, on the dome, as the sky turns through a sidereal day.
// Between them the camera travels constellation to constellation (dwell at most ~14 s), quoting real records.
const cap = $('caption'), capA = cap.querySelector('.cap-a'), capB = cap.querySelector('.cap-b');
const amb = { act: -1, actT: 0, leg: 0, legs: 0, dwell: 0, cur: sky.pole, visited: [], capT: -1, capStage: 0, lastCap: -99, rnd: Math.random, year: 0, prevAlt: null, domeOwn: false, met: 0, propAge: 0 };
const ACTS = ['open', 'legs', 'years', 'dome', 'legs'];
const realByCluster = Array.from({ length: C }, () => []);
for (let i = 0; i < n; i++) if (g.nodes[i].ref && /^(passage|memory|note|scene|hypothesis|discovery)$/.test(TYPES[typeIdx[i]])) realByCluster[comm[i]].push(i);
// the year → ecliptic longitude of the zodiac (clusters by the year their motif began, unwrapped in placement order)
const yearLon = (() => {
  const cs = [...Array(C).keys()].filter((c) => c !== sky.pole).map((c) => { const v = eqToEcl(sky.centre[c]); return { c, y: sky.since[c], l: Math.atan2(v[1], v[0]) }; }).sort((a, b) => a.y - b.y || a.l - b.l);
  for (let k = 1; k < cs.length; k++) { while (cs[k].l < cs[k - 1].l - 0.3) cs[k].l += 2 * Math.PI; while (cs[k].l > cs[k - 1].l + 2 * Math.PI - 0.3) cs[k].l -= 2 * Math.PI; }
  const pts = []; for (const r of cs) { const p = pts.find((q) => q.y === r.y); if (p) { p.s += r.l; p.k++; } else pts.push({ y: r.y, s: r.l, k: 1 }); }
  const P = pts.map((p) => [p.y + 0.5, p.s / p.k]);
  if (!P.length) return () => 0;
  return (yr) => {
    if (yr <= P[0][0]) return P[0][1] + (yr - P[0][0]) * (P.length > 1 ? (P[1][1] - P[0][1]) / (P[1][0] - P[0][0]) : 0.3);
    for (let k = 1; k < P.length; k++) if (yr <= P[k][0]) { const f = (yr - P[k - 1][0]) / (P[k][0] - P[k - 1][0]); return P[k - 1][1] + (P[k][1] - P[k - 1][1]) * f; }
    const L = P[P.length - 1]; return L[1] + (yr - L[0]) * 0.25;
  };
})();
const sunDir = (yr) => { const l = yearLon(yr); return eclToEq([Math.cos(l), Math.sin(l), 0]); };
// real memories by year (your dated journal), for the captions of the years
const memByYear = new Map();
for (const h of A.memories || []) { const y = +String(h.date || h.id.slice(2, 6)).slice(0, 4); if (!memByYear.has(y)) memByYear.set(y, []); memByYear.get(y).push(h); }
const motifByYear = new Map();
for (let c = 0; c < C; c++) { if (!motifByYear.has(sky.since[c])) motifByYear.set(sky.since[c], []); motifByYear.get(sky.since[c]).push(c); }
// meteors: discoveries whose chain crosses between constellations and is drawn on the sky as a bridge
const bridgeKey = new Set(listB.map((e) => Math.min(sky.src[e], sky.dst[e]) * 1e6 + Math.max(sky.src[e], sky.dst[e])));
const meteorList = [];
for (const d of A.discoveries || []) {
  const ids = d.nodes.map((x) => nodeByRef(x.ref));
  for (let k = 0; k + 1 < ids.length; k++) {
    const a = ids[k], b = ids[k + 1];
    if (a >= 0 && b >= 0 && comm[a] !== comm[b] && bridgeKey.has(Math.min(a, b) * 1e6 + Math.max(a, b))) { meteorList.push({ d, a, b, k }); break; }
  }
}
let sigilMod = null;
import('/ui/vendor/ornament/engines/sigil.js').then((mod) => { sigilMod = mod; }).catch(() => { sigilMod = null; });
function sigilSVG(agent, size = 34) {
  try { if (!sigilMod) return ''; return sigilMod.draw(null, sigilMod.meta.data(A, agent), { ground: st.theme ? 'light' : 'dark', size }); } catch (e) { return ''; }
}
const AGENT_NAME = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', human: (A.meta && A.meta.owner && A.meta.owner.name) || 'Yours' };
function fallMeteor(pref = -1) {
  if (!meteorList.length) return false;
  let pool = meteorList.filter((m) => pref < 0 || comm[m.a] === pref || comm[m.b] === pref);
  if (!pool.length) pool = meteorList;
  const mt = pool[Math.floor(amb.rnd() * pool.length)];
  // it falls from the earlier record to the later one: source to head
  const fwd = year[mt.a] <= year[mt.b];
  meteor.a = fwd ? mt.a : mt.b; meteor.b = fwd ? mt.b : mt.a; meteor.t = 0; meteor.d = mt.d;
  const d = mt.d;
  const who = `${AGENT_NAME[d.agent] || d.agent} · ${A.formatDate ? A.formatDate(d.date) : d.date} · ${d.status} · strength ${Math.round(d.strength * 100)}%`;
  caption('A DISCOVERY FALLS', `<span class="sig">${sigilSVG(d.agent)}</span><b class="dt">${md(d.title)}</b> ${md(firstSentences(d.thesis || '', 200))}<span class="who">${esc(who)} · from ${esc(clusterName[comm[meteor.a]])} to ${esc(clusterName[comm[meteor.b]])}</span>`);
  return true;
}
function setAmbient(on) {
  if (on === st.ambient && on) return;
  st.ambient = on; body.classList.toggle('ambient', on);
  if (on) {
    st.sel = -1; entry.hidden = true; setFocus(-1); toggleLegend(false); closeSeek(); closeLeaf(true);
    amb.act = Math.max(-1, ACTS.indexOf(Q.get('act') || 'open') - 1); nextAct();
  } else {
    cap.classList.remove('on'); cam.fly = null; meteor.a = meteor.b = -1; st.epoch = TODAY_EPOCH; st.sunA = 0;
    if (amb.domeOwn && st.dome) setDome(false);
    amb.domeOwn = false;
  }
}
function caption(a, b) {
  amb.lastCap = st.time;
  if (reduceMotion) { capA.textContent = a; capB.innerHTML = b; cap.classList.add('on'); return; }
  cap.classList.remove('on');
  setTimeout(() => { capA.textContent = a; capB.innerHTML = b; cap.classList.add('on'); if (sched) sched.nudge(); }, cap.classList.contains('on') ? 1400 : 50);
}
function nextAct() {
  amb.act = (amb.act + 1) % ACTS.length; amb.actT = 0;
  const act = ACTS[amb.act];
  st.focusCluster = -1;
  if (act === 'open') {
    if (st.dome) setDome(false);
    flyTo([0, 0, 1], scaleFar() * 0.98, { slow: 1.6, rho: 1.1 });
    st.epoch = TODAY_EPOCH;
    caption('Tabula I', `Your Alexandria archive, ${n.toLocaleString()} stars${sky.pole >= 0 ? `, set about the pole of ${esc(clusterName[sky.pole])}` : ''}; along the ecliptic, the order of the years.`);
    amb.met = 0;
  } else if (act === 'years') {
    amb.year = FIRST_YEAR - 0.4;
    caption('The precession of the years', 'The sky turns through the archive’s years.');
  } else if (act === 'legs') {
    amb.legs = 0; nextLeg();
  } else if (act === 'dome') {
    amb.domeOwn = !st.dome; if (!st.dome) setDome(true);
    amb.prevAlt = null;
    caption('The horizon', 'A sidereal day in a minute and a half: the constellations of the archive rise and set over the horizon.');
  }
}
function nextLeg() {
  if (C === 0) return;
  amb.legs++;
  if (amb.legs > 3) { nextAct(); return; }
  const aff = sky.affinity[amb.cur] || new Float32Array(C); let tot = 0; const w = [];
  for (let c = 0; c < C; c++) { const v = (C > 1 && (c === amb.cur || amb.visited.includes(c))) ? 0 : (aff[c] + 0.4); w.push(v); tot += v; }
  let r = amb.rnd() * tot, c = 0; while (c < C - 1 && (r -= w[c]) > 0) c++;
  amb.visited.push(c); if (amb.visited.length > 6) amb.visited.shift();
  amb.cur = c;
  const s = (W * 0.6) / (sky.rho[c] * (2.35 + amb.rnd() * 0.65));
  const dir = norm3(sky.centre[c].map((x, k) => x + (amb.rnd() - 0.5) * sky.rho[c] * 0.14 * (k < 2 ? 1 : 0.5)));
  flyTo(dir, s, { slow: 1.4, rho: 1.1 });
  st.focusCluster = c;
  amb.capT = 2.0; amb.capStage = 0;
  amb.dwell = 10.5 + amb.rnd() * 2.5;
}
const COMPASS = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
function updateAmbient(dt) {
  if (meteor.a >= 0) {
    if (reduceMotion) { meteor.life = (meteor.life || 0) + dt; meteor.t = 1; if (meteor.life > 6) { meteor.a = meteor.b = -1; meteor.t = 0; meteor.life = 0; } }
    else { meteor.t += dt / 2.2; if (meteor.t > 2.4) { meteor.a = meteor.b = -1; meteor.t = 0; } }
  }
  ambientProposals(dt);
  if (!st.ambient) return;
  amb.actT += dt;
  const act = ACTS[amb.act];
  const drift = () => {
    const cx = W / 2 + cam.off[0], cy = H / 2 - cam.off[1];
    if (reduceMotion) return;
    pin(unproject(cx, cy), cx + Math.sin(st.time * 0.071) * 4 * dt, cy + Math.cos(st.time * 0.053) * 3 * dt);
  };
  if (act === 'open') {
    if (amb.met === 0 && amb.actT > 3.0) { amb.met = 1; fallMeteor(); }
    if (amb.actT > 9.0) nextAct();
  } else if (act === 'years') {
    // rewind (2.4 s), then walk forward: 1.8 s a year
    if (amb.actT < 2.4) { st.epoch = TODAY_EPOCH - (TODAY_EPOCH - FIRST_YEAR + 0.4) * smoother(amb.actT / 2.4); st.sunA = Math.min(1, amb.actT / 1.8); st.sunYear = FIRST_YEAR - 0.4 + 0.4 * amb.actT / 2.4; }
    else {
      let y = Math.min(TODAY_EPOCH, FIRST_YEAR + (amb.actT - 2.4) / 1.8);
      if (reduceMotion && y < TODAY_EPOCH) y = Math.floor(y) + 0.95;
      st.epoch = y; st.sunYear = y; st.sunA = 1;
      const yi = Math.floor(y);
      if (yi !== amb.year && st.time - amb.lastCap > 5.2) {
        amb.year = yi;
        const newC = (motifByYear.get(yi) || []).filter((c) => c !== sky.pole);
        const mems = memByYear.get(yi) || [];
        if (newC.length && amb.rnd() < 0.6) {
          const c = newC[Math.floor(amb.rnd() * newC.length)], m = motifOf[g.clusters[c].motif];
          caption(String(yi), `${esc(clusterName[c])} enters the archive. ${m ? md(firstSentences(m.gloss, 160)) : ''}<span class="who">${sky.members[c].length} stars in it today</span>`);
        } else if (mems.length) {
          const h = mems[Math.floor(amb.rnd() * mems.length)];
          const t = firstSentences(realText(h.id), 190);
          let who = ''; try { who = A.label(h.id); } catch (e) { who = h.id; }
          if (t) caption(String(yi), `“${md(t)}”<span class="who">${esc(who)}</span>`);
        }
      }
      if (y >= TODAY_EPOCH && !amb.doneY) { amb.doneY = st.time; caption(liveTodayLabel(), `The whole sky: ${n.toLocaleString()} stars, every one where it was placed, and nothing drawn that is not there.`); }
      if (amb.doneY && st.time - amb.doneY > 4.5) { amb.doneY = 0; st.sunA = 0; nextAct(); }
    }
  } else if (act === 'legs') {
    if (!cam.fly) {
      drift();
      if (!reduceMotion) cam.logST = cam.logS = cam.logS + Math.sin(st.time * 0.05) * 0.004 * dt;
      // hold the constellation steady while a proposal is being shown so the viewer can see what K keeps
      if (!hand.proposal) {
        amb.dwell -= dt;
        if (amb.dwell <= 0) nextLeg();
      }
    }
    if (amb.capT >= 0) {
      amb.capT -= dt;
      if (amb.capT < 0) {
        const c = amb.cur;
        if (amb.capStage === 0) {
          const m = motifOf[g.clusters[c].motif];
          caption(clusterName[c].toUpperCase(), m ? `${md(m.gloss)}<span class="who">the motif, since ${m.since}</span>` : '');
          amb.capStage = 1; amb.capT = 6;
        } else if (amb.capStage === 1) {
          const list = realByCluster[c];
          if (amb.legs === 2 && meteorList.some((mt) => comm[mt.a] === c || comm[mt.b] === c) && fallMeteor(c)) { /* a discovery touching this constellation */ }
          else if (list.length) {
            const i = list[Math.floor(amb.rnd() * list.length)];
            const t = firstSentences(realText(g.nodes[i].ref), 220);
            let who = ''; try { who = A.label(g.nodes[i].ref); } catch (e) { who = g.nodes[i].label; }
            if (t) caption('', `“${md(t)}”<span class="who">${esc(who)}</span>`);
          }
          amb.capStage = 2; amb.capT = -1;
        }
      }
    }
  } else if (act === 'dome') {
    if (!cam.fly) {
      // under reduced motion the sky does not turn: it is shown as a still every eight seconds, an hour and a half apart
      if (reduceMotion) { amb.rmT = (amb.rmT || 0) + dt; if (amb.rmT > 8) { amb.rmT = 0; st.lst += (2 * Math.PI / 16) * siderealSign; } }
      else st.lst += (2 * Math.PI / 90) * dt * siderealSign;
      cam.q = domeQ(); basis();
      // risings and settings: the centre of each constellation crossing the horizon
      const h = horizonBasis();
      const alt = sky.centre.map((cc) => dot3(cc, h.Z));
      if (amb.prevAlt && st.time - amb.lastCap > 6) {
        let best = -1, bw = 0;
        for (let c = 0; c < C; c++) if (c !== sky.pole && Math.sign(alt[c]) !== Math.sign(amb.prevAlt[c]) && sky.members[c].length > bw) { best = c; bw = sky.members[c].length; }
        if (best >= 0) {
          const cc = sky.centre[best], az = Math.atan2(dot3(cc, h.E), dot3(cc, h.N));
          const word = COMPASS[((Math.round(az / (Math.PI / 8)) % 16) + 16) % 16];
          const rising = alt[best] > 0;
          const m = motifOf[g.clusters[best].motif];
          caption(`${clusterName[best].toUpperCase()} ${rising ? 'RISES' : 'SETS'}`, `in the ${word}. ${m ? md(firstSentences(m.gloss, 150)) : ''}<span class="who">${sky.members[best].length} stars · ${fmtYear(sky.since[best])}</span>`);
        }
      }
      amb.prevAlt = alt;
    }
    if (amb.actT > 50) nextAct();
  }
}

// ------------------------------------------------------------------------------------------ overlay lettering
const labelAlpha = new Map();           // node → shown alpha
const labelRec = new Map();             // node → last placement (kept while fading out)
const widthCache = new Map();
const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => T.nodeWeight[b] - T.nodeWeight[a] || T.nodeDegree[b] - T.nodeDegree[a]);
const rankOf = new Int32Array(n); order.forEach((i, k) => { rankOf[i] = k; });
const short = (s, k = 40) => (s.length > k ? s.slice(0, k - 1).replace(/[\s,;:·—-]+$/, '') + '…' : s).replace(/\*/g, '');
function measure(font, s) { const key = font + '|' + s; let w = widthCache.get(key); if (w === undefined) { ctx.font = font; w = ctx.measureText(s).width; widthCache.set(key, w); } return w; }

// ------------------------------------------------------------------------------------------ glyph & label sprite caches (eliminates per-frame Skia/DirectWrite font rasterization during wheel zoom)
const charSpriteCache = new Map();
const labelSpriteCache = new Map();
function getCharSprite(ch, canonFont, canonFs, fgFull, haloFull, haloW) {
  const key = `${canonFont}|${fgFull}|${haloFull || ''}|${haloW}|${ch}`;
  let sp = charSpriteCache.get(key);
  if (sp) return sp;
  if (charSpriteCache.size > 2400) charSpriteCache.clear();
  const w = measure(canonFont, ch);
  const pad = Math.ceil(haloW + 3);
  const asc = Math.ceil(canonFs * 1.05) + pad;
  const desc = Math.ceil(canonFs * 0.38) + pad;
  const cw = Math.max(4, Math.ceil(w + pad * 2));
  const chH = asc + desc;
  const sc = 2; // crisp 2x sprite
  const cv = document.createElement('canvas');
  cv.width = cw * sc; cv.height = chH * sc;
  const c2 = cv.getContext('2d');
  c2.scale(sc, sc);
  c2.font = canonFont;
  c2.textBaseline = 'alphabetic';
  if (haloFull) {
    c2.strokeStyle = haloFull;
    c2.lineWidth = haloW;
    c2.lineJoin = 'round';
    c2.strokeText(ch, pad, asc);
  }
  c2.fillStyle = fgFull;
  c2.fillText(ch, pad, asc);
  sp = { cv, w, cw, chH, pad, asc };
  charSpriteCache.set(key, sp);
  return sp;
}
const RIM = 6;   // so wide is the halo of the hours, which stand on the ground outside the chart and have their own
function drawLabelSprite(txt, x, y, font, fs, fgFull, haloFull, alpha, haloW = 3.2) {
  if (alpha < 0.015) return;
  if (haloFull && haloW < RIM && made?.letters.firm) { haloW += 2.5; haloFull = made.col.halo + '1)'; }
  const key = `${font}|${fgFull}|${haloFull || ''}|${haloW}|${txt}`;
  let sp = labelSpriteCache.get(key);
  if (!sp) {
    if (labelSpriteCache.size > 600) {
      const first = labelSpriteCache.keys().next().value;
      labelSpriteCache.delete(first);
    }
    const w = measure(font, txt);
    const pad = Math.ceil(haloW + 3);
    const asc = Math.ceil(fs * 1.05) + pad;
    const desc = Math.ceil(fs * 0.42) + pad;
    const cw = Math.max(4, Math.ceil(w + pad * 2));
    const chH = asc + desc;
    const sc = Math.min(2, Math.max(1, fine));
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(cw * sc); cv.height = Math.ceil(chH * sc);
    const c2 = cv.getContext('2d');
    c2.scale(sc, sc);
    c2.font = font;
    c2.textBaseline = 'alphabetic';
    if (haloFull) {
      c2.strokeStyle = haloFull;
      c2.lineWidth = haloW;
      c2.lineJoin = 'round';
      c2.strokeText(txt, pad, asc);
    }
    c2.fillStyle = fgFull;
    c2.fillText(txt, pad, asc);
    sp = { cv, cw, chH, pad, asc };
    labelSpriteCache.set(key, sp);
  }
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sp.cv, Math.round(x - sp.pad), Math.round(y - sp.asc), sp.cw, sp.chH);
  ctx.globalAlpha = 1;
}
function arcMeasure(text, font, track) {
  const chars = [...text];
  const ws = new Array(chars.length);
  let total = -track;
  for (let k = 0; k < chars.length; k++) { const w = measure(font, chars[k]); ws[k] = w; total += w + track; }
  const fs = parseFloat(font.replace(/^[^0-9]*/, '')) || 12;
  return { chars, ws, total, font, track, fs };
}
function arcLayoutPre(m, cx, cy, R, mid, flip = false) {
  const { chars, ws, total, font, track, fs } = m;
  const dir = flip ? -1 : 1;
  let a = mid - dir * total / R / 2;
  const out = new Array(chars.length);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < chars.length; k++) {
    const w = ws[k];
    const ca = a + dir * w / 2 / R;
    const x = cx + R * Math.cos(ca), y = cy + R * Math.sin(ca);
    out[k] = [chars[k], x, y, flip ? ca - Math.PI / 2 : ca + Math.PI / 2, w];
    if (x - fs * 0.6 < x0) x0 = x - fs * 0.6;
    if (x + fs * 0.6 > x1) x1 = x + fs * 0.6;
    if (y - fs * 0.9 < y0) y0 = y - fs * 0.9;
    if (y + fs * 0.6 > y1) y1 = y + fs * 0.6;
    a += dir * (w + track) / R;
  }
  return { out, box: [x0, y0, x1, y1], font, fs, span: total / R };
}
function arcLayout(text, cx, cy, R, mid, font, track, flip = false) {
  return arcLayoutPre(arcMeasure(text, font, track), cx, cy, R, mid, flip);
}
// Exact rotated AABBs for arc glyphs + inter-glyph bridge boxes (so star labels never sneak into word spaces or rotated ascenders)
function arcGlyphBoxes(L, fs, pad = 3, bridge = true) {
  const out = L.out, boxes = [];
  const top = -fs * 0.86 - pad, bot = fs * 0.22 + pad;
  let prev = null;
  for (let k = 0; k < out.length; k++) {
    const [, x, y, rot, w] = out[k];
    const hw = Math.max(w * 0.52, fs * 0.30) + pad;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    // center of local box (0, cyL) with half-extents (hw, hyL)
    const cyL = (top + bot) * 0.5, hyL = (bot - top) * 0.5;
    const cxW = x - cyL * sn, cyW = y + cyL * cs;
    const ex = Math.abs(cs) * hw + Math.abs(sn) * hyL;
    const ey = Math.abs(sn) * hw + Math.abs(cs) * hyL;
    boxes.push([cxW - ex, cyW - ey, cxW + ex, cyW + ey]);
    if (bridge && prev) {
      const mx = (prev[0] + cxW) * 0.5, my = (prev[1] + cyW) * 0.5;
      const bx = Math.max(ex, prev[2]) * 0.85, by = Math.max(ey, prev[3]) * 0.85;
      boxes.push([mx - bx, my - by, mx + bx, my + by]);
    }
    prev = [cxW, cyW, ex, ey];
  }
  return boxes;
}
// Draw an arc of text using pre-rendered canonical-size glyph sprites (zero per-frame DirectWrite rasterization)
const CLEAR = 'rgba(0,0,0,0)';
// A letter is kept near the size it is shown at: one made much larger is ragged once it is small.
const SHEETS = [11, 14, 18, 23, 28], sheetFor = (fs) => SHEETS.find((s) => s >= fs) || 28;
/** On a composed sky that would not let a name be read: a firm halo behind all of its letters first, then the letters. */
function firmly(draw, L, halo, ink, alpha) { if (!halo || !made?.letters.firm) return false; draw(L, made.col.halo + '1)', CLEAR, alpha, 6); draw(L, null, ink, alpha); return true; }
function arcDraw(L, haloFull = null, fgFull = null, alpha = 1, wide = 0) {
  if (alpha < 0.015 || (!wide && firmly(arcDraw, L, haloFull, fgFull || ctx.fillStyle, alpha))) return;
  const isItalic = L.font.startsWith('italic');
  const canonFs = sheetFor(L.fs);
  const family = L.font.slice(L.font.indexOf('px ') + 3);
  const canonFont = `${isItalic ? 'italic ' : ''}${canonFs}px ${family}`;
  const sc = L.fs / canonFs;
  const fg = fgFull || ctx.fillStyle;
  const haloW = wide ? Math.round(wide / sc) : Math.max(2.2 / sc, canonFs * (isItalic ? 0.18 : 0.15));
  ctx.globalAlpha = Math.min(1, alpha);
  for (const [ch, x, y, rot, w] of L.out) {
    if (ch === ' ') continue;
    const sp = getCharSprite(ch, canonFont, canonFs, fg, haloFull, haloW);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.drawImage(sp.cv, (-sp.w * 0.5 - sp.pad) * sc, -sp.asc * sc, sp.cw * sc, sp.chH * sc);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
function arcText(text, cx, cy, R, mid, font, track, flip = false, haloStyle = null) { arcDraw(arcLayout(text, cx, cy, R, mid, font, track, flip), haloStyle); }
function pathTextLayout(text, pts, at, font, track) {
  if (pts.length < 2) return null;
  if (pts[pts.length - 1][0] < pts[0][0]) pts = pts.slice().reverse();
  const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const L = cum[cum.length - 1];
  const m = arcMeasure(text, font, track);
  const { chars, ws, total, fs } = m;
  if (total > L * 0.95) return null;
  let s = Math.max(0, Math.min(L - total, at * L - total / 2)), seg = 0;
  const out = [];
  for (let k = 0; k < chars.length; k++) {
    const ch = chars[k], w = ws[k];
    const mid = s + w / 2;
    while (seg < cum.length - 2 && cum[seg + 1] < mid) seg++;
    const f = (mid - cum[seg]) / Math.max(1e-6, cum[seg + 1] - cum[seg]);
    const x = pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * f, y = pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * f;
    const ang = Math.atan2(pts[seg + 1][1] - pts[seg][1], pts[seg + 1][0] - pts[seg][0]);
    out.push([ch, x, y, ang, w]);
    s += w + track;
  }
  return { out, font, fs };
}
function pathTextDraw(L, fgFull = null, haloFull = null, alpha = 1, wide = 0) {
  if (!L || alpha < 0.015 || (!wide && firmly((l, h, f, a, w) => pathTextDraw(l, f, h, a, w), L, haloFull, fgFull || ctx.fillStyle, alpha))) return;
  const canonFs = 16;
  const family = L.font.slice(L.font.indexOf('px ') + 3);
  const canonFont = `${canonFs}px ${family}`;
  const sc = L.fs / canonFs;
  const fg = fgFull || ctx.fillStyle;
  ctx.globalAlpha = Math.min(1, alpha);
  for (const [ch, x, y, ang] of L.out) {
    if (ch === ' ') continue;
    const sp = getCharSprite(ch, canonFont, canonFs, fg, haloFull, wide ? Math.round(wide / sc) : haloFull ? 3.2 : 0);
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.drawImage(sp.cv, (-sp.w * 0.5 - sp.pad) * sc, -sp.asc * sc, sp.cw * sc, sp.chH * sc);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
const COL = [
  { name: 'rgba(226,204,150,', star: ['rgba(208,218,240,', 'rgba(244,222,170,', 'rgba(250,196,160,', 'rgba(170,198,250,', 'rgba(250,170,160,'], greek: 'rgba(226,204,150,', grid: 'rgba(130,150,190,', ecl: 'rgba(200,170,110,', halo: 'rgba(4,6,12,' },
  { name: 'rgba(128,38,24,', star: ['rgba(34,30,26,', 'rgba(140,34,30,', 'rgba(140,84,18,', 'rgba(26,62,120,', 'rgba(34,100,82,'], greek: 'rgba(128,38,24,', grid: 'rgba(44,79,120,', ecl: 'rgba(130,88,24,', halo: 'rgba(236,226,204,' },
];
const COL_LOOK = {
  vellum: { name: 'rgba(148,34,20,', star: COL[1].star, greek: 'rgba(148,34,20,', grid: 'rgba(92,58,32,', ecl: 'rgba(152,52,24,', halo: 'rgba(242,229,198,' },
  boreal: { name: 'rgba(226,244,236,', star: COL[0].star, greek: 'rgba(196,236,230,', grid: 'rgba(136,206,204,', ecl: 'rgba(194,218,164,', halo: 'rgba(8,36,46,' },
};
// The name of a constellation has something of the colour of its figure, so that one can be told by the other.
const NAME_INKS = PAL.map((p, day) => p.wash.map((w) => {
  const light = day ? w.map((d) => Math.exp(-3.4 * d)) : w, most = Math.max(...light), name = COL[day].name.match(/\d+/g).map(Number);
  let ink = light.map((v, k) => name[k] * (day ? 0.5 : 0.42) + (day ? 118 * v / most * 0.5 : 255 * (0.35 + 0.65 * v / most) * 0.58));
  const shines = ink[0] * 0.3 + ink[1] * 0.59 + ink[2] * 0.11;   // a dark hue is lifted, or its name could not be read at night
  if (!day && shines < 196) ink = ink.map((v) => v + (255 - v) * (196 - shines) / (255 - shines));
  return `rgba(${ink.map(Math.round).join(',')},`;
}));
const nameInk = (cl, c) => (cl === COL[st.theme] ? NAME_INKS[st.theme][c % 8] : cl.name);
function overlayColors() {
  if (made) return made.col;
  const tn = arrNow().ink && arrNow().ink.tint;
  if (tn === 'vellum' && st.theme === 1) return COL_LOOK.vellum;
  if (tn === 'boreal' && st.theme === 0) return COL_LOOK.boreal;
  return COL[st.theme];
}
const ROMAN = ['XXIV', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII'];
let shown = new Map();
// the engraved figure's field at a world direction (CPU copy of the atlas): > 0.5 is inside the figure's outline
function figAt(c, w, useBase = false) {
  const Cc = useBase ? baseCentre[c] : sky.centre[c], d = Math.max(-1, Math.min(1, dot3(w, Cc))), a = Math.acos(d);
  const ext = sky.rho[c] * FIG_EXT; if (a > ext * 1.42) return 0;
  const sn = Math.sin(a) || 1e-9, dir = [(w[0] - Cc[0] * d) / sn, (w[1] - Cc[1] * d) / sn, (w[2] - Cc[2] * d) / sn];
  const e1 = useBase ? baseE1[c] : sky.e1s[c], e2 = useBase ? baseE2[c] : sky.e2s[c];
  const u = a * dot3(dir, e1) / ext, v = a * dot3(dir, e2) / ext;
  if (Math.abs(u) >= 1 || Math.abs(v) >= 1) return 0;
  const col = c % FIG_COLS, row = Math.floor(c / FIG_COLS);
  const px = Math.floor(col * FIG_RES + (u * 0.5 + 0.5) * FIG_RES), py = Math.floor(row * FIG_RES + (v * 0.5 + 0.5) * FIG_RES);
  return sky.fig.data[py * sky.fig.W + px] || 0;
}
// constellation names along the parallels: placed by score against star discs, the figures and each other,
// computed in a pole-centred frame (canonical opening orientation when clean so the resting chart is identical
// across idle rotation, panel resizes, reduced motion, stepBack, revert, and Hold U).
// Where an agent has painted the figures they are no lines but colour, and a name across one cannot be read: it looks further round, and
// one that finds no quiet ground waits for the opera glass.
const OTHERS_MAX = 0.2;      // and the part that may lie on the figure of another: it would be taken for that one's name
const ACROSS_MAX = 0.08;     // the part of its letters that may touch a painted figure
function nameTrack(text, fs, isPole = false) {
  if (text.length > 18) return fs * 0.14;
  if (text.length > 13) return fs * 0.20;
  return fs * (isPole ? 0.28 : 0.26);
}
function planNames(pole, plateR, fontOf, exclBoxes = [], canonical = false) {
  if (C === 0) return new Map();
  const cell = 8, gridR = Math.ceil(plateR / cell) + 4, gw = gridR * 2 + 1, gh = gw, grid = new Float32Array(gw * gh);
  const tm = (canonical ? THETA_CHART : thetaMax()) - 0.05;
  const sc = scale(), mir = mirror();
  // Canonical opening basis lookQ([0,0,1]): R=[0,1,0], U=[-1,0,0], F=[0,0,1], pole at (0,0)
  const projP = canonical
    ? (wx, wy, wz) => {
        const vx = wy, vy = -wx, vz = wz;
        const th = Math.acos(Math.max(-1, Math.min(1, vz))), q = Math.hypot(vx, vy);
        const f = q > 1e-9 ? th * sc / q : 0;
        return { x: vx * f * mir, y: -vy * f, th };
      }
    : (wx, wy, wz) => { const p = project(wx, wy, wz, {}); return { x: p.x - pole.x, y: p.y - pole.y, th: p.th }; };
  const unprojP = canonical
    ? (px, py) => {
        const x = px * mir, y = -py, rr = Math.hypot(x, y), th = rr / sc;
        if (rr < 1e-9) return [0, 0, 1];
        const vx = (x / rr) * Math.sin(th), vy = (y / rr) * Math.sin(th), vz = Math.cos(th);
        return [-vy, vx, vz];
      }
    : (px, py) => unproject(px + pole.x, py + pole.y);
  const zf = canonical ? 1 : zoomF;
  for (let k = 0; k < Math.min(n, 6000); k++) {
    const i = order[k];
    if (!canonical && !epochVis(i)) continue;
    let px, py, th;
    if (canonical) {
      const p = projP(basePos[3 * i], basePos[3 * i + 1], basePos[3 * i + 2]);
      px = p.x; py = p.y; th = p.th;
    } else {
      px = sx[i] - pole.x; py = sy[i] - pole.y; th = sth[i];
    }
    if (th > tm) continue;
    const r = starR(i, zf) * 1.4 + 2, w8 = (7 - sky.mag[i]) * (7 - sky.mag[i]) / 6;
    const c0 = Math.floor((px - r) / cell) + gridR, c1 = Math.floor((px + r) / cell) + gridR;
    const r0 = Math.floor((py - r) / cell) + gridR, r1 = Math.floor((py + r) / cell) + gridR;
    for (let y = Math.max(0, r0); y <= Math.min(gh - 1, r1); y++) for (let x = Math.max(0, c0); x <= Math.min(gw - 1, c1); x++) grid[y * gw + x] += w8;
  }
  const starCost = (x, y, fs) => {
    let s = 0;
    const c0 = Math.floor((x - fs * 0.4) / cell) + gridR, c1 = Math.floor((x + fs * 0.4) / cell) + gridR;
    const r0 = Math.floor((y - fs * 0.5) / cell) + gridR, r1 = Math.floor((y + fs * 0.3) / cell) + gridR;
    for (let yy = Math.max(0, r0); yy <= Math.min(gh - 1, r1); yy++) for (let xx = Math.max(0, c0); xx <= Math.min(gw - 1, c1); xx++) s += grid[yy * gw + xx];
    return s;
  };
  const centres = canonical ? baseCentre : sky.centre;
  const e2s = canonical ? baseE2 : sky.e2s;
  const near = (w) => { const out = []; for (let c = 0; c < C; c++) if (Math.acos(Math.max(-1, Math.min(1, dot3(w, centres[c])))) < sky.rho[c] * FIG_EXT * 1.4) out.push(c); return out; };
  const plan = new Map();
  const placedGlyphs = exclBoxes.map((b) => [b[0] - pole.x, b[1] - pole.y, b[2] - pole.x, b[3] - pole.y]);
  // Pre-claim the pole constellation arch title so inner ring labels never lose to it in drawOverlay()
  if (sky.pole >= 0 && centres[sky.pole]) {
    const pc = sky.pole, cc = centres[pc], p = projP(cc[0], cc[1], cc[2]);
    if (p.th <= tm) {
      const e = [cc[0] * Math.cos(sky.rho[pc]) + e2s[pc][0] * Math.sin(sky.rho[pc]), cc[1] * Math.cos(sky.rho[pc]) + e2s[pc][1] * Math.sin(sky.rho[pc]), cc[2] * Math.cos(sky.rho[pc]) + e2s[pc][2] * Math.sin(sky.rho[pc])];
      const p2 = projP(e[0], e[1], e[2]), R = Math.hypot(p2.x - p.x, p2.y - p.y);
      const { font, fs } = fontOf(pc);
      const pText = canonical ? clusterName[pc].toUpperCase() : nameText(pc);
      const m = arcMeasure(pText, font, nameTrack(pText, fs, true));
      let bestPole = null;
      const maxRr = Math.max(fs * 3.5, plateR - fs * 1.15);
      const candR = [R * 1.10 + fs * 0.45, R * 1.24 + fs * 0.45, R * 1.38 + fs * 0.45, R * 1.50 + fs * 0.45];
      if (river.band) {
        const b0 = river.band.read(0);
        const inClear = b0[0] * sc - fs * 0.85;
        const outClear = b0[1] * sc + fs * 0.95;
        if (inClear >= Math.max(fs * 2.4, R * 0.56)) candR.push(inClear, Math.max(fs * 2.4, inClear - fs * 0.55));
        if (outClear <= maxRr) candR.push(outClear, Math.min(maxRr, outClear + fs * 0.55));
      }
      const poleMids = [-Math.PI / 2, -Math.PI / 2 + 0.28, -Math.PI / 2 - 0.28, Math.PI / 2, Math.PI / 2 - 0.28, Math.PI / 2 + 0.28];
      for (const rawRr of candR) for (const mid of poleMids) {
        const flp = mid > 0, rr = Math.min(maxRr, Math.max(fs * 2.4, rawRr));
        const cand = arcLayoutPre(m, p.x, p.y, rr, mid, flp);
        if (cand.span > 2.35) continue;
        const gbs = arcGlyphBoxes(cand, fs, 6, true);
        let hitExcl = false;
        for (const a of gbs) {
          for (const b of placedGlyphs) if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) { hitExcl = true; break; }
          if (hitExcl) break;
        }
        if (hitExcl) continue;
        const rm = rr / Math.max(1, R);
        let cost = Math.abs(rm - 1.16) * 2.2 + Math.abs(mid + Math.PI / 2) * 1.4 + (flp ? 2.4 : 0);
        for (const [, gx, gy] of cand.out) {
          cost += starCost(gx, gy - fs * 0.3, fs) * 1.4;
          const w = unprojP(gx, gy - fs * 0.3);
          const f = figAt(pc, w, canonical);
          if (f > 0.16) cost += 14 * Math.min(1, (f - 0.16) * 3.5);
          if (river.band) {
            const thW = Math.acos(Math.max(-1, Math.min(1, w[2])));
            const band = river.band.read(Math.atan2(w[1], w[0]));
            if (thW > band[0] - (fs * 0.5) / sc && thW < band[1] + (fs * 0.5) / sc) cost += 48;
          }
        }
        if (!bestPole || cost < bestPole.cost) bestPole = { cost, rr, rm, mid, flp, cand };
      }
      if (bestPole) {
        const pad = Math.max(16, Math.round(fs * 0.95));
        for (const gb of arcGlyphBoxes(bestPole.cand, fs, pad, true)) placedGlyphs.push(gb);
        plan.set(pc, { poleRr: bestPole.rr, poleScale: sc, poleRm: bestPole.rm, poleMid: bestPole.mid, poleFlp: bestPole.flp, cost: bestPole.cost });
      }
    }
  }
  const hitsPlaced = (gbs) => {
    for (let i = 0; i < gbs.length; i++) {
      const a = gbs[i];
      for (let j = 0; j < placedGlyphs.length; j++) {
        const b = placedGlyphs[j];
        if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) return true;
      }
    }
    return false;
  };
  const own = (c) => made && /^c-(memory|manuscripts|notes)$/.test(g.clusters[c].id);   // some names have to wait there: yours come first
  const byRho = Array.from({ length: C }, (_, c) => c).filter((c) => c !== sky.pole).sort((a, b) => own(b) - own(a) || sky.rho[b] - sky.rho[a]);
  for (const c of byRho) {
    const cc = centres[c], p = projP(cc[0], cc[1], cc[2]);
    if (p.th > tm) continue;
    const e = [cc[0] * Math.cos(sky.rho[c]) + e2s[c][0] * Math.sin(sky.rho[c]), cc[1] * Math.cos(sky.rho[c]) + e2s[c][1] * Math.sin(sky.rho[c]), cc[2] * Math.cos(sky.rho[c]) + e2s[c][2] * Math.sin(sky.rho[c])];
    const p2 = projP(e[0], e[1], e[2]), R = Math.hypot(p2.x - p.x, p2.y - p.y);
    const dist = Math.hypot(p.x, p.y), ang = Math.atan2(p.y, p.x);
    const flip = Math.sin(ang) > 0.05, { font, fs } = fontOf(c), text = canonical ? clusterName[c].toUpperCase() : nameText(c);
    const m = arcMeasure(text, font, nameTrack(text, fs, false));
    const krList = [0.92, 1.12, 1.32, 1.55, 0.78, ...(made ? [1.8, 2.1] : [])];
    const daList = [0, 0.06, -0.06, 0.12, -0.12, 0.19, -0.19, 0.27, -0.27, ...(made ? [0.36, -0.36] : [])];
    const spanMax = 1.78;
    const searchSlot = (padBox) => {
      let best = null;
      for (const side of [1, -1]) for (const kr of krList) for (const da of daList) {
        const curFlip = Math.sin(ang + da) > 0.05;
        const Rl = side > 0 ? dist + R * kr + (curFlip ? fs * 0.95 : fs * 0.25) : dist - R * kr - (curFlip ? fs * 0.1 : fs * 0.9);
        const outerMargin = exclBoxes.length ? fs * 1.45 : fs * 1.35;
        if (Rl < fs * 2.6 || Rl > plateR - outerMargin) continue;
        const L = arcLayoutPre(m, 0, 0, Rl, ang + da, curFlip);
        if (L.span > spanMax) continue;
        const gbs = arcGlyphBoxes(L, fs, padBox, true);
        if (hitsPlaced(gbs)) continue;
        let cost = 0, across = 0, others = 0;
        for (const [, x, y, rot] of L.out) {
          const gx = x + Math.sin(rot) * fs * 0.35;
          const gy = y - Math.cos(rot) * fs * 0.35;
          cost += starCost(gx, gy, fs);
          const w = unprojP(gx, gy);
          const eclZ = Math.abs(eqToEcl(w)[2]);
          const eclLim = 0.048;
          if (eclZ < eclLim) cost += 10.0 * (1 - eclZ / eclLim);
          let on = 0, other = 0; for (const k of near(w)) { const f = figAt(k, w, canonical); on = Math.max(on, f); if (k !== c) other = Math.max(other, f); if (f > 0.2) cost += (k === c ? 8 : 12) * Math.min(1, (f - 0.2) * 3); }
          if (on > 0.2) across++;
          if (other > 0.2) others++;
        }
        if (made && across > L.out.length * ACROSS_MAX || others > L.out.length * OTHERS_MAX) continue;
        cost = cost / L.out.length + Math.abs(kr - 1.0) * 0.6 + Math.abs(da) * 1.8 + (side < 0 ? 0.18 : 0);
        if (!best || cost < best.cost) best = { cost, side, kr, Rl, da, flip: curFlip, gbs };
      }
      return best;
    };
    let best = searchSlot(11);
    if (!best || best.cost > 0.6) {
      const alt = searchSlot(7);
      if (alt && (!best || alt.cost + 0.15 < best.cost)) best = alt;
    }
    if (!best) best = searchSlot(5);
    if (best) {
      for (const gb of best.gbs) placedGlyphs.push(gb);
      plan.set(c, { dRl: best.Rl - dist, side: best.side, kr: best.kr, da: best.da, flip: best.flip, cost: best.cost });
    } else plan.set(c, { skip: true, cost: best ? best.cost : -1 });
  }
  return plan;
}
function computeAgentRim(plateR, cx0, cy0, plateA, us) {
  const a = arrNow();
  const lead = a.agents.length ? (a.lead || a.agents[a.agents.length - 1]) : null;
  if (!lead || plateA <= 0.05) return null;
  const activeProp = !st.pristine && hand ? hand.proposal : null;
  const propOnly = Boolean(activeProp && !activeProp.snap.agents.length);
  const keptAgents = activeProp ? activeProp.snap.agents : a.agents;
  let lastRev = -1;
  if (hand) for (let k = hand.log.length - 1; k >= 0; k--) if (hand.log[k].d.verb === 'revert') { lastRev = k; break; }
  const nErr = hand ? hand.log.slice(lastRev + 1).filter((e) => !e.refused && !e.proposal).length : 0;
  let rimLabel;
  if (propOnly) {
    rimLabel = `PROPOSED BY ${AGENTS[activeProp.agent].name.toUpperCase()} · PREVIEW, NOT YET KEPT`;
  } else if (activeProp) {
    rimLabel = `EMENDED BY ${keptAgents.map((x) => AGENTS[x].name.toUpperCase()).join(' & ')} · PROPOSAL BY ${AGENTS[activeProp.agent].name.toUpperCase()}`;
  } else {
    rimLabel = `EMENDED BY ${a.agents.map((x) => AGENTS[x].name.toUpperCase()).join(' & ')} · ${liveTodayLabel().toUpperCase()} · ${nErr} ${nErr === 1 ? 'ERRATUM' : 'ERRATA'}`;
  }
  const rimFs = Math.round(12 * us);
  const rimFont = `${rimFs}px "IM Fell English SC"`;
  const rimR = plateR - 15 * us;
  const rimL = arcLayout(rimLabel, cx0, cy0, rimR, Math.PI / 2, rimFont, 2.4, true);
  const rimBoxes = arcGlyphBoxes(rimL, rimFs, 7, true);
  // Place agent seal inline right before the left end of the rim inscription (along the rim band, never over inner constellations)
  const sealR = Math.round(8 * us);
  const sealAng = Math.PI / 2 + rimL.span * 0.5 + (sealR + 10 * us) / Math.max(rimR, 60);
  const sealX = cx0 + (rimR - 1 * us) * Math.cos(sealAng);
  const sealY = cy0 + (rimR - 1 * us) * Math.sin(sealAng);
  const sealBox = [sealX - sealR - 7, sealY - sealR - 7, sealX + sealR + 7, sealY + sealR + 7];
  return { lead, a, propOnly, rimLabel, rimL, rimBoxes, sealX, sealY, sealR, sealBox, key: `${lead}:${rimLabel.length}` };
}
const yearLabs = []; let yearStyle = "";
const agentFigSegs = new Map();
const agentSealBoxes = [];
function ptSegD2(px, py, x0, y0, x1, y1) {
  const vx = x1 - x0, vy = y1 - y0, vv = vx * vx + vy * vy || 1e-9;
  let t = ((px - x0) * vx + (py - y0) * vy) / vv; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (x0 + vx * t), dy = py - (y0 + vy * t);
  return dx * dx + dy * dy;
}
const titles = { boxes: [], turn: 0, said: '' };   // where the names of the books stand, letter by letter: your folders are named beside them
let folderNames = [];
function drawOverlay() {
  yearLabs.length = 0; titles.boxes.length = 0;
  agentFigSegs.clear();
  agentSealBoxes.length = 0;
  const cl = overlayColors();
  const us = uiScale();
  ctx.setTransform(fine, 0, 0, fine, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';
  const tm = thetaMax();
  const plateA = (1 - cam.k) * (1 - smooth(0.9, 2.0, zl));
  const grow = Math.min(1, st.growT / 2.4);
  const cx0 = W / 2 + cam.off[0], cy0 = H / 2 - cam.off[1];
  const plateR = tm * scale() * (1 - cam.k) + cam.k * 1e5;
  const poleness = smooth(Math.cos(25 * DEG), Math.cos(4 * DEG), B.F[2]);

  // Unified spatial occupancy grid for ALL labels, titles, asterisms, compass tags, notes, Bayer letters, and UI chrome
  const occCell = 48, occW = Math.ceil(W / occCell) + 2, occH = Math.ceil(H / occCell) + 2;
  const occGrid = new Array(occW * occH);
  const occRects = [];
  const occFree = (x0, y0, x1, y1) => {
    if (x1 <= 2 || x0 >= W - 2 || y1 <= 2 || y0 >= H - 2) return false;
    const c0 = Math.max(0, Math.floor(x0 / occCell)), c1 = Math.min(occW - 1, Math.floor(x1 / occCell));
    const r0 = Math.max(0, Math.floor(y0 / occCell)), r1 = Math.min(occH - 1, Math.floor(y1 / occCell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const l = occGrid[r * occW + c];
      if (l) for (const k of l) {
        const b = occRects[k];
        if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false;
      }
    }
    return true;
  };
  const occClaim = (x0, y0, x1, y1) => {
    const k = occRects.push([x0, y0, x1, y1]) - 1;
    const c0 = Math.max(0, Math.floor(x0 / occCell)), c1 = Math.min(occW - 1, Math.floor(x1 / occCell));
    const r0 = Math.max(0, Math.floor(y0 / occCell)), r1 = Math.min(occH - 1, Math.floor(y1 / occCell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) (occGrid[r * occW + c] ||= []).push(k);
  };
  const arcFree = (boxes) => {
    for (const b of boxes) {
      if (b[2] <= 0 || b[0] >= W || b[3] <= 0 || b[1] >= H) continue;
      if (!occFree(b[0], b[1], b[2], b[3])) return false;
    }
    return true;
  };
  const arcClaim = (boxes) => { for (const b of boxes) occClaim(b[0], b[1], b[2], b[3]); };
  // Separate title-to-title separation list so neighbouring constellation titles never read as run-together pairs
  const titleRects = [];
  const titleFree = (boxes) => {
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      if (a[2] <= 0 || a[0] >= W || a[3] <= 0 || a[1] >= H) continue;
      for (let j = 0; j < titleRects.length; j++) {
        const b = titleRects[j];
        if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) return false;
      }
    }
    return true;
  };
  const titleClaim = (boxes) => { for (const b of boxes) titleRects.push(b); };

  // Bright star discs kept in a separate fast grid so star/asterism labels avoid discs while Bayer letters stay beside their own star
  const dCell = 48, dGrid = new Array(occW * occH), dRects = [];
  const eR = eyeR(), ecx = W / 2 + cam.off[0], ecy = H / 2 - cam.off[1];
  const inView = (i) => sth[i] < tm - 0.06 && sx[i] > -40 && sx[i] < W + 40 && sy[i] > 0 && sy[i] < H && epochVis(i) && (cam.scope < 0.5 || Math.hypot(sx[i] - ecx, sy[i] - ecy) < eR - 6);
  const discHits = (x0, y0, x1, y1, skipIdx = -1) => {
    const c0 = Math.max(0, Math.floor(x0 / dCell)), c1 = Math.min(occW - 1, Math.floor(x1 / dCell));
    const r0 = Math.max(0, Math.floor(y0 / dCell)), r1 = Math.min(occH - 1, Math.floor(y1 / dCell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const l = dGrid[r * occW + c];
      if (l) for (const k of l) {
        const b = dRects[k];
        if (b[4] === skipIdx) continue;
        if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return true;
      }
    }
    return false;
  };
  {
    const lim = Math.min(n, 900);
    for (let k = 0; k < lim; k++) {
      const i = order[k]; if (!inView(i)) continue;
      const r = starR(i, zoomF) + 1.5;
      if (r <= 3.2) continue;
      const idx = dRects.push([sx[i] - r, sy[i] - r, sx[i] + r, sy[i] + r, i]) - 1;
      const c0 = Math.max(0, Math.floor((sx[i] - r) / dCell)), c1 = Math.min(occW - 1, Math.floor((sx[i] + r) / dCell));
      const r0 = Math.max(0, Math.floor((sy[i] - r) / dCell)), r1 = Math.min(occH - 1, Math.floor((sy[i] + r) / dCell));
      for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) (dGrid[rr * occW + cc] ||= []).push(idx);
    }
  }
  const occ = { free: occFree, claim: occClaim, discHits, us };

  // ---- rim: hour numerals, in the sky's own direction
  if (plateA > 0.01 && poleness > 0.01) {
    const isVellum = st.theme === 1 && arrNow().ink && arrNow().ink.tint === 'vellum';
    const fgRim = made ? made.rim.ink : st.theme === 1 && !isVellum ? 'rgba(40,30,22,0.9)' : cl.grid + '0.92)';
    const rimAl = plateA * poleness * grow;
    const rFs = Math.round(13 * us);
    const font = `${rFs}px "Old Standard TT"`;
    for (let h = 0; h < 24; h++) {
      const p = project(...eq(h * 15 * DEG, -10 * DEG), {});
      let dx = p.x - cx0, dy = p.y - cy0; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const R = plateR + 34 * us, x = cx0 + dx * R, y = cy0 + dy * R;
      const s = ROMAN[h];
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(dy, dx) + (dy > 0.2 ? -Math.PI / 2 : Math.PI / 2));
      drawLabelSprite(s, -measure(font, s) / 2, 4, font, rFs, fgRim, made && made.rim.halo, rimAl, made ? RIM : 0);
      ctx.restore();
    }
  }
  // ---- the dome's horizon: compass points and the place
  if (cam.k > 0.05) {
    const h = horizonBasis();
    const pts = [['N', h.N], ['E', h.E], ['S', h.N.map((x) => -x)], ['W', h.E.map((x) => -x)]];
    ctx.font = `${Math.round(15 * us)}px "IM Fell English SC"`;
    ctx.fillStyle = (st.theme ? 'rgba(40,30,22,' : 'rgba(220,200,150,') + (0.85 * cam.k) + ')';
    for (const [l, d] of pts) {
      const p = project(d[0], d[1], d[2], {});
      if (p.th > tm - 0.02 || p.x < 10 || p.x > W - 10 || p.y < 10 || p.y > H - 10) continue;
      ctx.fillText(l, p.x - measure(ctx.font, l) / 2, p.y + 20);
    }
    const sd = h.N.map((x) => -x), p = project(sd[0], sd[1], sd[2], {});
    if (p.th < tm - 0.02) { ctx.font = `italic ${Math.round(13 * us)}px "IM Fell English"`; const t = 'the horizon — what is below it is still there'; ctx.fillText(t, p.x - measure(ctx.font, t) / 2, p.y + 40); }
  }
  // ---- the ecliptic and the equator, collected now and drawn after titles/labels only where free in occ
  const arcLabels = [];
  if (grow > 0.3) {
    const arcPts = (fn, l0, l1) => { const pts = []; for (let l = l0; l <= l1; l += 1) { const p = project(...fn(l * DEG), {}); if (p.th > tm - 0.1) return pts.length > 4 ? pts : []; pts.push([p.x, p.y]); } return pts; };
    const eclF = (l) => eclToEq([Math.cos(l), Math.sin(l), 0]);
    const ao = arrNow().order;
    const eclText = ao ? `THE ECLIPTIC · NOT BY YEARS: BY ${ao.by === 'size' ? 'SIZE' : 'KINSHIP'}, AS ${AGENTS[ao.agent].name.toUpperCase()} ORDERED IT` : 'THE ECLIPTIC · THE ORDER OF THE YEARS';
    const fsArc = Math.round((zl < 2 ? 10.5 : 12) * us);
    const fontArc = `${fsArc}px "IM Fell English SC"`;
    const eclSlots = ao ? [14, 104, 194, 284, 54, 144, 234, 324] : [14, 104, 194, 284];
    for (const l0 of eclSlots) {
      const pts = arcPts(eclF, l0, l0 + 62);
      if (pts.length < 5) continue;
      const span = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]);
      if (span > W * 1.2) continue;
      arcLabels.push({ pts, text: eclText, font: fontArc, fs: fsArc, isAg: !!ao, col: ao ? 'AG:' + ao.agent : cl.ecl, al: ao ? Math.min(1, 0.95 * grow) : (0.62 * grow * (1 - 0.7 * wNear)), maxShow: ao ? 2 : 2, group: 'ecl' });
    }
    const clearOfFigures = (fn, l0, l1) => {
      for (let l = l0 - 4; l <= l1 + 4; l += 3) {
        const v = fn(l * DEG);
        for (let c = 0; c < C; c++) {
          const cc = sky.centre[c];
          const th = Math.acos(Math.max(-1, Math.min(1, v[0] * cc[0] + v[1] * cc[1] + v[2] * cc[2])));
          if (th < sky.rho[c] * 1.52 + 3 * DEG) return false;
        }
      }
      return true;
    };
    for (let l0 = 15; l0 < 360; l0 += 20) {
      const eqF = (l) => eq(l, 0.9 * DEG);
      if (!clearOfFigures(eqF, l0, l0 + 32)) continue;
      const pts = arcPts(eqF, l0, l0 + 32);
      if (pts.length < 5) continue;
      const span = Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]);
      if (span > W * 1.2) continue;
      arcLabels.push({ pts, text: 'THE EQUATOR', font: fontArc, fs: fsArc, isAg: false, col: cl.grid, al: 0.62 * grow * (1 - 0.7 * wNear), maxShow: 2, group: 'eq', lon: l0 + 16 });
    }
    // the years along the ecliptic: collected now, drawn after titles only where free
    ctx.font = `italic ${Math.round(12 * us)}px "Old Standard TT"`;
    const firstOfYear = new Map(); yearLabs.length = 0;
    for (let c = 0; c < C; c++) if (c !== sky.pole && st.epochShown > sinceNow[c]) {
      const v = eqToEcl(sky.centre[c]); const l = Math.atan2(v[1], v[0]);
      const key = ((l - 0.35) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      const f = firstOfYear.get(sky.since[c]);
      if (!f || key < f[0]) firstOfYear.set(sky.since[c], [key, l - sky.rho[c] * 0.9]);
    }
    yearStyle = cl.ecl + (0.85 * grow * (1 - 0.6 * wNear)) + ')';
    for (const [y, [, l]] of firstOfYear) {
      const b = -2.6 * DEG;
      const p = project(...eclToEq([Math.cos(l) * Math.cos(b), Math.sin(l) * Math.cos(b), Math.sin(b)]), {});
      if (p.th > tm - 0.1 || p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
      const s = fmtYear(y), w = measure(ctx.font, s); yearLabs.push([s, p.x - w / 2, p.y + 4, [p.x - w / 2 - 4, p.y - 10, p.x + w / 2 + 4, p.y + 8]]);
    }
  }

  // ---- the sun of the ambient years
  if (st.sunA > 0.01) {
    const p = project(...sunDir(st.sunYear), {});
    if (p.th < tm - 0.05) {
      const a = st.sunA, col = st.theme ? 'rgba(150,70,20,' : 'rgba(245,214,140,';
      ctx.save(); ctx.translate(p.x, p.y);
      ctx.strokeStyle = col + a + ')'; ctx.fillStyle = col + a + ')'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(0, 0, 8, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, 1.8, 0, 7); ctx.fill();
      ctx.lineWidth = 0.9; ctx.beginPath();
      for (let k = 0; k < 16; k++) { const t = k * Math.PI / 8 + (reduceMotion ? 0 : st.time * 0.05), r1 = 11, r2 = k % 2 ? 15 : 20; ctx.moveTo(Math.cos(t) * r1, Math.sin(t) * r1); ctx.lineTo(Math.cos(t) * r2, Math.sin(t) * r2); }
      ctx.stroke();
      ctx.font = 'italic 15px "Old Standard TT"'; const s = String(Math.floor(st.sunYear + 1e-6));
      ctx.fillText(s, -measure(ctx.font, s) / 2, 38);
      ctx.restore();
    }
  }

  // ---- Priority 0: agent figure skeletons + asterism hulls (background geometry) & UI exclusion boxes
  drawAgentSkeletons(tm);
  drawAsterismHulls(cl, tm, arrNow());
  const uiBoxes = uiExclusionBoxes();
  for (const b of uiBoxes) occClaim(b[0], b[1], b[2], b[3]);
  for (const b of agentSealBoxes) occClaim(b[0], b[1], b[2], b[3]);
  if (st.ambient && cap.classList.contains('on')) {
    const r = cap.getBoundingClientRect();
    occClaim(r.left - 24, r.top - 24, r.right + 24, r.bottom + 24);
  }

  // ---- Priority 0.5: agent rim arc, lettering, and seal — claimed in occ BEFORE constellation titles & planNames
  const rimInfo = computeAgentRim(plateR, cx0, cy0, plateA, us);
  const rimExclBoxes = [];
  if (rimInfo) {
    ctx.save();
    rimInfo.a.agents.forEach((ag, k) => {
      const span = (2 * Math.PI) / rimInfo.a.agents.length, a0 = -Math.PI / 2 + k * span + 0.02, a1 = a0 + span - 0.04;
      ctx.strokeStyle = agentCss(ag, (rimInfo.propOnly ? 0.65 : 0.9) * plateA);
      ctx.lineWidth = rimInfo.propOnly ? 1.8 : 2.4;
      ctx.setLineDash(rimInfo.propOnly ? [3, 5] : [10, 3, 2, 3]);
      ctx.beginPath(); ctx.arc(cx0, cy0, plateR - 6, a0, a1); ctx.stroke();
    });
    ctx.setLineDash([]);
    arcDraw(rimInfo.rimL, cl.halo + '0.82)', agentCss(rimInfo.lead, 1), 0.95 * plateA);
    drawSeal(rimInfo.lead, rimInfo.sealX, rimInfo.sealY, rimInfo.sealR, plateA);
    ctx.restore();
    arcClaim(rimInfo.rimBoxes);
    occClaim(rimInfo.sealBox[0], rimInfo.sealBox[1], rimInfo.sealBox[2], rimInfo.sealBox[3]);
    titleClaim(rimInfo.rimBoxes);
    titleRects.push(rimInfo.sealBox); titles.boxes.push(...rimInfo.rimBoxes, rimInfo.sealBox);
    for (const b of rimInfo.rimBoxes) rimExclBoxes.push(b);
    rimExclBoxes.push(rimInfo.sealBox);
  }

  // ---- Empty archive: quiet centered plate legend, no stars or NaNs. With notes of yours alone the river is all of the sky.
  if (n === 0) {
    if (mine.count) return drawHandChrome(cl, tm, plateR, cx0, cy0, plateA);
    const emptyA = grow * 0.88;
    const hFs = Math.round(18 * us);
    const hFont = `${hFs}px "IM Fell English SC"`;
    const hTxt = 'AN UNCHARTED SKY';
    const hw = measure(hFont, hTxt);
    drawLabelSprite(hTxt, cx0 - hw / 2, cy0 + 6 * us, hFont, hFs, cl.name + '0.92)', cl.halo + '0.88)', emptyA, 4.0);
    drawHandChrome(cl, tm, plateR, cx0, cy0, plateA);
    return;
  }

  // ---- Priority 1: constellation titles & subtitles (focused & renamed first; NEVER collide with each other, rim, UI, or agent figures)
  const nameA = grow * (0.95 - 0.55 * wNear);
  const pole = project(0, 0, 1, {});
  const alongParallels = C > 0 && wFar > 0.5 && pole.th < tm && cam.k < 0.5;
  if (alongParallels) {
    const flatK = cam.k < 1e-3 ? 0 : 1;
    const isCleanFlat = flatK === 0 && stereoShown < 1e-3 && !rimInfo && !orderBy && !nameKey() && st.epochShown > (TODAY_EPOCH - 0.95) && B.F[2] > 0.995;
    const key = isCleanFlat
      ? [made ? 'painted' : 'clean', Math.round(scale() * 20), Math.round(us * 100), mirror(), HOSTED ? `${footBottom}:${footLine}` : '', river.band ? 'mw' : ''].join('|')
      : [made ? 'painted' : '', Math.round(scale() * 20), Math.round(us * 100), mirror(), Math.round(stereoShown * 50), Array.from({ length: C }, (_, c) => { const q = project(...sky.centre[c], {}); return Math.sin(Math.atan2(q.y - pole.y, q.x - pole.x)) > 0.05 ? 1 : 0; }).join(''), st.epochShown > (TODAY_EPOCH - 0.95) ? 1 : Math.floor(st.epochShown), orderBy || 'year', nameKey(), rimInfo ? rimInfo.key : '', flatK, HOSTED ? `${footBottom}:${footLine}` : '', river.band ? 'mw' : ''].join('|');
    if (isCleanFlat && cleanPlanCache.has(key)) {
      if (!namePlan || namePlan.key !== key) namePlan = { key, ver: orderVersion, plan: cleanPlanCache.get(key) };
    } else {
      const nowMs = performance.now();
      const settled = flatK === 0 && !cam.fly && !cam.dragging && Math.abs(cam.logST - cam.logS) < 0.003 && Math.abs(stereoTarget - stereoShown) < 0.002 && (isCleanFlat || reduceMotion || nowMs - orderMovedAt > 120) && nowMs - wheelGesture.lastT > 280;
      if (!namePlan || (namePlan.key !== key && settled)) {
        const plateScale = Math.max(0.84, Math.min(1, Math.min(W, H) / 900));
        const fontOf = (c) => { const big = sky.pole >= 0 && sky.rho[sky.pole] > 0 ? Math.sqrt(sky.rho[c] / sky.rho[sky.pole]) : 1; const txt = nameText(c); const lenScale = txt.length > 18 ? 0.88 : 1; const cp = c === sky.pole && (C <= 2 || sky.rho[c] < 0.30); const fs = Math.round(Math.max(cp ? 15 : 9.5, Math.min(32, (7.5 + 8 * big) * lenScale * plateScale * us * Math.min(2.15, 1 + 0.30 * Math.max(0, zl))))); return { fs, font: `${fs}px "IM Fell English SC"` }; };
        const flatPlateR = tm * scale();
        const planExcl = HOSTED ? [...(isCleanFlat ? [] : rimExclBoxes), ...uiBoxes] : (isCleanFlat ? [] : rimExclBoxes);
        const plan = planNames(pole, flatPlateR, fontOf, planExcl, isCleanFlat);
        namePlan = { key, ver: orderVersion, plan };
        if (isCleanFlat) cleanPlanCache.set(key, plan);
      }
    }
  }
  const al = alone(), alC = al ? new Set([...al].map((i) => comm[i])) : null;
  const aCur = arrNow();
  const byRho = Array.from({ length: C }, (_, c) => c).sort((x, y) => {
    const fx = (x === sky.pole ? 8 : 0) + (x === st.focusCluster ? 4 : 0) + (aCur.names[x] ? 2 : 0);
    const fy = (y === sky.pole ? 8 : 0) + (y === st.focusCluster ? 4 : 0) + (aCur.names[y] ? 2 : 0);
    return (fy - fx) || (sky.rho[y] - sky.rho[x]);
  });
  for (const c of byRho) {
    const cc = sky.centre[c];
    const p = project(cc[0], cc[1], cc[2], {});
    if (p.th > tm - 0.05) continue;
    const e = [cc[0] * Math.cos(sky.rho[c]) + sky.e2s[c][0] * Math.sin(sky.rho[c]), cc[1] * Math.cos(sky.rho[c]) + sky.e2s[c][1] * Math.sin(sky.rho[c]), cc[2] * Math.cos(sky.rho[c]) + sky.e2s[c][2] * Math.sin(sky.rho[c])];
    const p2 = project(e[0], e[1], e[2], {});
    const R = Math.hypot(p2.x - p.x, p2.y - p.y);
    if (p.x + R < -50 || p.x - R > W + 50 || p.y + R < -50 || p.y - R > H + 50) continue;
    const big = sky.pole >= 0 && sky.rho[sky.pole] > 0 ? Math.sqrt(sky.rho[c] / sky.rho[sky.pole]) : 1;
    const text = nameText(c);
    const lenScale = (alongParallels && text.length > 18) ? 0.88 : 1;
    const plateScale = alongParallels ? Math.max(0.84, Math.min(1, Math.min(W, H) / 900)) : 1;
    const compactPole = alongParallels && c === sky.pole && (C <= 2 || sky.rho[c] < 0.30);
    const fs = Math.round(Math.max(compactPole ? 15 : alongParallels ? 9.5 : 11, Math.min(32, (alongParallels ? (7.5 + 8 * big) * lenScale * plateScale : 9 + 11.5 * big) * us * Math.min(2.15, 1 + 0.30 * Math.max(0, zl)))));
    let alpha = nameA * (st.focusClusterOn > 0.01 ? (c === st.focusCluster ? 1 : 1 - 0.55 * st.focusClusterOn) : 1);
    if (al) alpha *= alC.has(c) ? 0.85 : 0.35;
    else if (st.focusOn > 0.01 && focusNode() >= 0) alpha *= c === comm[focusNode()] ? 1 : 0.45;
    if (R > Math.max(W, H) * 1.45) alpha = 0;
    alpha *= Math.max(0, Math.min(1, (st.epochShown - sinceNow[c] + 0.1) / 0.6));
    if (compactPole && alpha > 0.02) alpha = Math.max(alpha, 0.96);
    if (alpha < 0.02) continue;
    const font = `${fs}px "IM Fell English SC"`;
    const arN = aCur.names[c];
    let L = null, gBoxes = null, tBoxes = null, bestRr = 0, bestMid = -Math.PI / 2, bestFlip = false;
    if (alongParallels && c === sky.pole && namePlan && namePlan.plan.get(c)) {
      const pl = namePlan.plan.get(c);
      const m = arcMeasure(text, font, nameTrack(text, fs, true));
      const maxRr = Math.max(fs * 3.5, plateR - fs * 1.15);
      const minCompactRr = compactPole && !pl.poleRr ? Math.max(R * 1.28 + fs * 0.65, fs * 3.2) : 0;
      const baseRr = pl.poleRr ? pl.poleRr * (scale() / Math.max(1, pl.poleScale || scale())) : R * pl.poleRm + fs * 0.45;
      const rr = Math.min(maxRr, Math.max(minCompactRr, baseRr));
      const tries = [[rr, pl.poleMid, pl.poleFlp], [rr, -pl.poleMid, !pl.poleFlp], [Math.min(maxRr, R * 1.1 + fs * 0.45), -Math.PI / 2, false], [Math.min(maxRr, R * 1.1 + fs * 0.45), Math.PI / 2, true]];
      for (const [tr, tm0, tf] of tries) {
        const cand = arcLayoutPre(m, p.x, p.y, tr, tm0, tf);
        const gb = arcGlyphBoxes(cand, fs, 6, true);
        const tb = arcGlyphBoxes(cand, fs, Math.max(16, Math.round(fs * 0.95)), true);
        if (arcFree(gb) && titleFree(tb)) { L = cand; gBoxes = gb; tBoxes = tb; bestRr = tr; bestMid = tm0; bestFlip = tf; break; }
      }
    } else if (alongParallels && c !== sky.pole) {
      const dx = p.x - pole.x, dy = p.y - pole.y, dist = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
      const pl = namePlan && namePlan.plan.get(c);
      if (pl && !pl.skip) {
        const m = arcMeasure(text, font, nameTrack(text, fs, false));
        const curFlip = Math.sin(ang + pl.da) > 0.05;
        const Rl = pl.side != null
          ? (pl.side > 0 ? dist + R * pl.kr + (curFlip ? fs * 0.95 : fs * 0.25) : dist - R * pl.kr - (curFlip ? fs * 0.1 : fs * 0.9))
          : dist + pl.dRl;
        const cand = arcLayoutPre(m, pole.x, pole.y, Rl, ang + pl.da, curFlip);
        const gb = arcGlyphBoxes(cand, fs, 4, true);
        const tb = arcGlyphBoxes(cand, fs, 6, true);
        if (arcFree(gb) && titleFree(tb)) { L = cand; gBoxes = gb; tBoxes = tb; bestFlip = curFlip; }
        else {
          // fallback inward if planned outer placement is temporarily blocked by newly added agent rim
          const curFlip0 = Math.sin(ang) > 0.05;
          const RlIn = dist - R * 0.9 - (curFlip0 ? fs * 0.1 : fs * 0.9);
          if (RlIn > fs * 2.6 && RlIn < plateR - fs) {
            const candIn = arcLayoutPre(m, pole.x, pole.y, RlIn, ang, curFlip0);
            const gbIn = arcGlyphBoxes(candIn, fs, 4, true);
            const tbIn = arcGlyphBoxes(candIn, fs, 5, true);
            if (candIn.span <= 1.78 && arcFree(gbIn) && titleFree(tbIn)) { L = candIn; gBoxes = gbIn; tBoxes = tbIn; bestFlip = curFlip0; }
          }
        }
      }
    } else {
      const segs = agentFigSegs.get(c) || [];
      const rMults = segs.length ? [1.08, 1.18, 1.28, 0.98] : [1.02, 1.13, 1.24, 0.93];
      const angs = [-Math.PI / 2, -Math.PI / 2 - 0.34, -Math.PI / 2 + 0.34, -Math.PI / 2 - 0.68, -Math.PI / 2 + 0.68, Math.PI / 2, Math.PI / 2 - 0.36, Math.PI / 2 + 0.36];
      const m = arcMeasure(text, font, fs * 0.34);
      const titlePad = Math.max(16, Math.round(fs * 0.95));
      let bestCost = Infinity;
      for (const rm of rMults) {
        for (const mid of angs) {
          const flp = mid > 0;
          let rr = R * rm + fs * 0.45;
          // Keep focused constellation title cleanly on screen without pulling bottom arches inward onto stars
          if (c === st.focusCluster && R < Math.max(W, H) * 0.72) {
            if (!flp && p.y - rr < 36 + fs && p.y > 140) rr = Math.max(R * 0.82, p.y - (36 + fs));
            else if (flp && p.y + rr > H - 28 && H - p.y > 140) rr = Math.max(R * 0.82, H - p.y - 28);
          }
          const cand = arcLayoutPre(m, p.x, p.y, rr, mid, flp);
          let visN = 0;
          for (const [, gx, gy] of cand.out) if (gx > 12 && gx < W - 12 && gy > 18 && gy < H - 18) visN++;
          if (visN < Math.max(2, Math.ceil(cand.out.length * 0.65))) continue;
          const gb = arcGlyphBoxes(cand, fs, 6, true);
          if (!arcFree(gb)) continue;
          const tb = arcGlyphBoxes(cand, fs, titlePad, true);
          if (!titleFree(tb)) continue;
          let cost = Math.abs(rm - 1.04) * 3.0 + Math.abs(mid + Math.PI / 2) * 2.0 + (flp ? 3.2 : 0);
          // Steer clear of bright star discs so titles (e.g. THE LEAD AND LINE at embed 900) don't sit across bright stars
          for (let g = 0; g < gb.length; g += 2) {
            const b = gb[g];
            if (discHits(b[0] + 4, b[1] + 4, b[2] - 4, b[3] - 4)) cost += 4.5;
          }
          if (segs.length) {
            const thresh = (fs * 1.15) ** 2;
            for (const [, gx, gy] of cand.out) {
              for (let s = 0; s < segs.length; s++) {
                const sg = segs[s];
                const d2 = ptSegD2(gx, gy, sg[0], sg[1], sg[2], sg[3]);
                if (d2 < thresh) cost += 18 * (1 - d2 / thresh);
              }
            }
          }
          if (cost < bestCost) { bestCost = cost; L = cand; gBoxes = gb; tBoxes = tb; bestRr = rr; bestMid = mid; bestFlip = flp; }
        }
      }
    }
    if (!L) continue;
    arcClaim(gBoxes); titles.boxes.push(...gBoxes);
    if (tBoxes) titleClaim(tBoxes);
    const haloN = cl.halo + (alongParallels && !arN ? (compactPole ? '0.94)' : '0.82)') : '0.88)');
    const fgN = arN ? agentCss(arN.agent, 1) : (compactPole ? cl.name : nameInk(cl, c)) + '1)';
    arcDraw(L, haloN, fgN, arN ? Math.min(1, alpha * 1.1) : alpha);
    // Subtitle first (so the rename seal never crowds it)
    if (zl > 1.0 && zl < 4.5 && !alongParallels && bestRr > 0) {
      const subFs = Math.round(Math.max(11, fs * 0.48));
      const f2 = `italic ${subFs}px "IM Fell English"`;
      const sub = arN
        ? `in the record, ${clusterName[c]} · renamed by ${AGENTS[arN.agent].short} · ${sky.members[c].length} ${sky.members[c].length === 1 ? 'star' : 'stars'}`
        : `${sky.abbr[c]} · ${fmtYear(sky.since[c])} · ${sky.members[c].length} ${sky.members[c].length === 1 ? 'star' : 'stars'}`;
      const subR = bestFlip ? bestRr + fs * 1.32 : bestRr - fs * 1.32;
      if (subR > 36) {
        const subL = arcLayout(sub, p.x, p.y, subR, bestMid, f2, 0.55, bestFlip);
        const subB = arcGlyphBoxes(subL, subFs, 4, true);
        if (arcFree(subB)) {
          arcDraw(subL, cl.halo + '0.90)', arN ? agentCss(arN.agent, 1) : nameInk(cl, c) + '1)', alpha * (arN ? 0.85 : 0.76));
          arcClaim(subB);
          titleClaim(subB); titles.boxes.push(...subB);
        }
      }
    }
    // Agent reading marker on renamed constellation: carry the agent's sigil seal cleanly outside the first glyph
    if (arN && L.out.length) {
      const first = L.out[0], nextG = L.out[Math.min(2, L.out.length - 1)];
      const dx = first[1] - nextG[1], dy = first[2] - nextG[2], l = Math.hypot(dx, dy) || 1;
      const sr = Math.max(6.5, Math.min(9.5, fs * 0.34));
      const sxS = first[1] + (dx / l) * (fs * 0.95 + sr + 6), syS = first[2] + (dy / l) * (fs * 0.95 + sr + 6) - fs * 0.25;
      if (occFree(sxS - sr - 3, syS - sr - 3, sxS + sr + 3, syS + sr + 3)) {
        drawSeal(arN.agent, sxS, syS, sr, alpha);
        occClaim(sxS - sr - 3, syS - sr - 3, sxS + sr + 3, syS + sr + 3);
      }
    }
  }

  { const now = titles.boxes.map((b) => [b[0] >> 2, b[1] >> 2]).join(); if (now !== titles.said) { titles.said = now; titles.turn++; } }

  // ---- bundles: between constellations, one engraved band per pair (geometry first; counts checked against occ)
  const bundA = al ? 0 : grow * smooth(0.7, 1.5, zl) * (1 - smooth(3.0, 4.0, zl)) * (st.focusOn > 0.5 ? 0.35 : 1);
  const bundleCounts = [];
  if (bundA > 0.02 && bundles.length) {
    const maxN = bundles[0].n, tmB = tm - 0.04;
    ctx.save();
    ctx.lineCap = 'round';
    let drawnB = 0;
    for (const bd of bundles) {
      if (drawnB >= 24) break;
      if (bd.n < Math.max(1, maxN * 0.05)) continue;
      if (st.epochShown < (bd.when ?? bd.year - 0.5)) continue;
      const inV = (c) => { const q = project(...sky.centre[c], {}); return q.th < tm && q.x > 0 && q.x < W && q.y > 0 && q.y < H; };
      if (!(inV(bd.a) && inV(bd.b))) continue;
      const A_ = sky.centre[bd.a], B_ = sky.centre[bd.b];
      const om = Math.acos(Math.max(-1, Math.min(1, dot3(A_, B_))));
      const t0 = Math.min(0.45, sky.rho[bd.a] * 0.8 / om), t1 = 1 - Math.min(0.45, sky.rho[bd.b] * 0.8 / om);
      if (t1 <= t0) continue;
      const pts = []; let onS = false;
      for (let k = 0; k <= 28; k++) {
        const t = t0 + (t1 - t0) * k / 28, s0 = Math.sin((1 - t) * om), s1 = Math.sin(t * om), si = Math.sin(om) || 1e-9;
        const w = [(A_[0] * s0 + B_[0] * s1) / si, (A_[1] * s0 + B_[1] * s1) / si, (A_[2] * s0 + B_[2] * s1) / si];
        const p = project(w[0], w[1], w[2], {});
        if (p.th > tmB) { pts.push(null); continue; }
        pts.push([p.x, p.y]); if (p.x > 0 && p.x < W && p.y > 0 && p.y < H) onS = true;
      }
      if (!onS) continue;
      drawnB++;
      const wpx = Math.min(16, 0.8 + 15 * bd.n / maxN);
      const focusK = st.focusCluster >= 0 && st.focusClusterOn > 0.3 ? (bd.a === st.focusCluster || bd.b === st.focusCluster ? 1 : 0.4) : 1;
      const al = bundA * focusK * (0.26 + 0.4 * Math.min(1, bd.n / 20));
      const inkB = st.theme ? 'rgba(70,52,34,' : 'rgba(200,184,140,';
      const runs = []; let cur = [];
      for (const q of pts) { if (q) cur.push(q); else if (cur.length) { runs.push(cur); cur = []; } }
      if (cur.length) runs.push(cur);
      for (const run of runs) {
        if (run.length < 2) continue;
        const nrm = run.map((q, k) => { const a = run[Math.max(0, k - 1)], b = run[Math.min(run.length - 1, k + 1)]; const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; });
        const tp = (k) => { const u = k / (run.length - 1); return Math.min(1, u * 5, (1 - u) * 5) * 0.75 + 0.25; };
        ctx.strokeStyle = inkB + al + ')'; ctx.lineWidth = 0.75;
        if (wpx < 2.2) { ctx.lineWidth = wpx; ctx.beginPath(); run.forEach((q, k) => (k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); continue; }
        for (const sgn of [1, -1]) { ctx.beginPath(); run.forEach((q, k) => { const h = sgn * wpx * 0.5 * tp(k); const x = q[0] + nrm[k][0] * h, y = q[1] + nrm[k][1] * h; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); }
        ctx.lineWidth = 0.55; ctx.strokeStyle = inkB + (al * 0.8) + ')'; ctx.beginPath();
        let acc = 0;
        for (let k = 1; k < run.length; k++) {
          const seg = Math.hypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
          for (let s = acc; s < seg; s += 3.6) {
            const f = s / seg, x = run[k - 1][0] + (run[k][0] - run[k - 1][0]) * f, y = run[k - 1][1] + (run[k][1] - run[k - 1][1]) * f;
            const h = wpx * 0.5 * tp(k - 1 + f), tx = -nrm[k][1], ty = nrm[k][0];
            ctx.moveTo(x + nrm[k][0] * h - tx * 1.2, y + nrm[k][1] * h - ty * 1.2); ctx.lineTo(x - nrm[k][0] * h + tx * 1.2, y - nrm[k][1] * h + ty * 1.2);
          }
          acc = (acc - seg) % 3.6; if (acc < 0) acc += 3.6;
        }
        ctx.stroke();
      }
      const mid = pts[14];
      if (mid && wpx > 2.5 && mid[0] > 20 && mid[0] < W - 20 && mid[1] > 20 && mid[1] < H - 20) {
        bundleCounts.push({ x: mid[0], y: mid[1], s: String(bd.n) + (bd.inf > bd.n / 2 ? ' ⁎' : ''), al });
      }
    }
    ctx.restore();
  }

  // ---- Priority 2: agent margin notes (pinned to stars/constellations, checked against titles & UI)
  drawAgentNotes(cl, tm, occ);

  // ---- Priority 3: compass card for held constellation's out-of-view bundles
  drawCompass(cl, tm, grow * smooth(0.7, 1.4, zl) * (1 - smooth(3.4, 4.2, zl)), occ, titleRects);

  // ---- chosen link arc & endpoint rings (when following a link)
  const linkPts = st.link >= 0 ? drawChosenLink(cl, tm, us) : null;

  // ---- Priority 4: star names (brightest/real first, 6 candidate positions, unified occ + star disc avoidance)
  const fN = focusNode(), labelWeight = smooth(1.1, 2.0, zl), eligible = Math.min(n, Math.floor(40 * Math.pow(4, Math.max(0, zl - 1.2))));
  const fsName = Math.round((zl > 3.5 ? 13.5 : 12.5) * us), fontName = `${fsName}px "IM Fell English"`, fontIt = 'italic ' + fontName, fontCaps = `${fsName}px "IM Fell English SC"`, fontGreek = `${Math.round((zl > 1.4 ? 14 : 11) * us)}px "GFS Didot"`;
  const max = Math.round(32 + 64 * smooth(1.5, 4.5, zl) + 38 * smooth(5, 6.5, zl)), next = new Map();
  let nLab = 0;
  const lim = hostFree && (st.sel >= 0 || st.link >= 0) ? [Math.max(6, hostFree.x + 6), Math.max(6, hostFree.y + 6), Math.min(W - 6, hostFree.x + hostFree.w - 6), Math.min(H - 6, hostFree.y + hostFree.h - 6)] : [6, 6, W - 6, H - 6];
  const hitsLink = (x0, y0, x1, y1) => { if (!linkPts) return false; for (const p of linkPts) if (p.x > x0 - 4 && p.x < x1 + 4 && p.y > y0 - 4 && p.y < y1 + 4) return true; return false; };
  // Whose it is can be read without colour: a book's name is upright, yours is written, an agent's is in small capitals.
  const tryName = (i, force) => {
    if (!inView(i) || next.has(i)) return false;
    const r = starR(i, zoomF) + (st.link >= 0 ? 10 : 4), font = !g.nodes[i].ref || provIdx[i] === 1 ? fontIt : provIdx[i] ? fontCaps : fontName, txt = fitName((alone() ? nodeLabel(i) : ownName(nodeLabel(i), clusterName[comm[i]])).replace(/\*/g, ''), st.link >= 0 ? 60 : zl > 3.8 || st.lit ? 48 : 38);
    const w = measure(font, txt), h = Math.ceil(fsName * 1.12), padX = 5, padY = 4;
    const base = [[sx[i] + r, sy[i] + h * 0.32, 1], [sx[i] - r - w, sy[i] + h * 0.32, -1], [sx[i] + r * 0.6, sy[i] - r - 3, 1], [sx[i] - w - r * 0.6, sy[i] - r - 3, -1], [sx[i] + r * 0.6, sy[i] + r + h * 0.9, 1], [sx[i] - w - r * 0.6, sy[i] + r + h * 0.9, -1]];
    const cands = st.link >= 0 ? [[sx[i] - w / 2, sy[i] - r - 5, 0], [sx[i] - w / 2, sy[i] + r + h * 1.05, 0], ...base.slice(2), ...base.slice(0, 2)] : base;
    for (const pass of force ? [0, 1, 2] : [0]) {
      for (const [tx, ty, side] of cands) {
        const bx0 = tx - padX, by0 = ty - h * 0.88 - padY, bx1 = tx + w + padX, by1 = ty + h * 0.25 + padY;
        if (bx0 < lim[0] || bx1 > lim[2] || by0 < lim[1] || by1 > lim[3]) continue;
        if (pass < 2 && hitsLink(bx0, by0, bx1, by1)) continue;
        if (occFree(bx0, by0, bx1, by1) && (pass > 0 || !discHits(bx0 + 2, by0 + 2, bx1 - 2, by1 - 2, i))) {
          occClaim(bx0, by0, bx1, by1); next.set(i, [i, tx, ty, bx0, by0, bx1, by1, txt, font, side]); nLab++; return true;
        }
      }
    }
    if (force) {
      let [tx, ty, side] = cands[0];
      tx = Math.max(lim[0] + padX, Math.min(lim[2] - w - padX, tx)); ty = Math.max(lim[1] + h * 0.88 + padY, Math.min(lim[3] - h * 0.25 - padY, ty));
      const bx0 = tx - padX, by0 = ty - h * 0.88 - padY, bx1 = tx + w + padX, by1 = ty + h * 0.25 + padY;
      occClaim(bx0, by0, bx1, by1); next.set(i, [i, tx, ty, bx0, by0, bx1, by1, txt, font, side]); nLab++; return true;
    }
    return false;
  };
  if (al) {
    const list = [...al].sort((a, b) => rankOf[a] - rankOf[b]);
    for (const j of list) { if (nLab >= 24) break; tryName(j, st.link >= 0 || list.length <= 2); }
  } else if (labelWeight > 0.01 || fN >= 0) {
    if (fN >= 0) {
      tryName(fN, true);
      const nb = []; for (let k = adjO[fN]; k < adjO[fN + 1]; k++) nb.push(adjN[k]);
      nb.sort((a, b) => (drawnSet.has(b) - drawnSet.has(a)) || (rankOf[a] - rankOf[b]));
      for (const j of nb) { if (nLab >= 24) break; tryName(j, false); }
    }
    if (labelWeight > 0.01 && st.sel < 0) {
      for (const i of shown.keys()) if (rankOf[i] < eligible && nLab < max) tryName(i, false);
      for (let k = 0; k < eligible && nLab < max; k++) { const i = order[k]; if (!shown.has(i)) tryName(i, false); }
    }
  }
  for (const [i, a] of next) { labelAlpha.set(i, labelAlpha.get(i) ?? 0); labelRec.set(i, a); }
  labelsFading = false;
  for (const i of [...labelAlpha.keys()]) {
    const tgt = next.has(i) ? 1 : 0; let v = labelAlpha.get(i);
    // Displaced labels fade rapidly and never overprint a newly placed label
    v = reduceMotion ? tgt : v + (tgt - v) * (tgt ? 0.22 : 0.45);
    if (tgt === 0 && (v < 0.03 || !occFree(labelRec.get(i)[3], labelRec.get(i)[4], labelRec.get(i)[5], labelRec.get(i)[6]))) {
      labelAlpha.delete(i); labelRec.delete(i); continue;
    }
    if (Math.abs(tgt - v) < 0.015) v = tgt;
    else labelsFading = true;
    labelAlpha.set(i, v);
  }
  shown = next;
  ctx.save();
  if (cam.scope > 0.3) { ctx.beginPath(); ctx.arc(ecx, ecy, eR + (1 - cam.scope) * W, 0, 2 * Math.PI); ctx.clip(); }
  ctx.lineJoin = 'round';
  for (const [i, v] of labelAlpha) {
    const a = labelRec.get(i); if (!a) continue;
    const fo = al ? (al.has(i) ? 1 : 0) : fN >= 0 ? (i === fN ? 1 : (focusTarget[i] > 150 ? 0.95 : (st.sel >= 0 ? 0 : 0.35))) : 1;
    const alpha = v * fo * Math.max(labelWeight, fN >= 0 || al ? 1 : 0);
    if (alpha < 0.02) continue;
    drawLabelSprite(a[7], a[1], a[2], a[8], fsName, cl.star[provIdx[i]] + '0.94)', cl.halo + '0.94)', alpha, 4.2);
  }

  // ---- Priority 5: asterism labels (after star names so they NEVER sit on titles, compass, or stars)
  if (!al) drawAsterismLabels(cl, tm, arrNow(), occ);

  // ---- Priority 6: Bayer Greek letters (checked against ALL claimed labels in occ)
  const greekMax = zl < 1.2 ? 3 : zl < 3 ? 12 : 24;
  const greekA = grow * (0.55 + 0.45 * smooth(0.4, 1.4, zl));
  const greekFs = Math.round((zl > 1.4 ? 14 : 11) * us);
  const greekCanonFont = '16px "GFS Didot"', greekSc = greekFs / 16;
  const greekFg = cl.greek + '1)', greekHalo = cl.halo + '0.78)';
  for (let c = 0; c < C; c++) {
    if (sky.rho[c] * scale() < 40 * us && c !== st.focusCluster) continue;   // on so small a figure they are specks
    const list = sky.brightest[c];
    for (let b = 0; b < Math.min(greekMax, list.length); b++) {
      const i = list[b]; if (!inView(i)) continue;
      const r = starR(i, zoomF) + 2.5;
      const gw_ = measure(fontGreek, GREEK[b]);
      const side = shown.has(i) && shown.get(i)[9] < 0 ? 1 : -1;
      const x = side < 0 ? sx[i] - r - gw_ - 1 : sx[i] + r + 1, y = sy[i] - r + 2;
      if (!occFree(x - 2, y - 13 * us, x + gw_ + 2, y + 3)) continue;
      occClaim(x - 2, y - 13 * us, x + gw_ + 2, y + 3);
      let alpha = greekA * (al ? (al.has(i) ? 1 : 0.2) : fN >= 0 ? (focusTarget[i] > 150 ? 1 : 0.35) : 1) * (b < 3 ? 1 : 0.85);
      const sp = getCharSprite(GREEK[b], greekCanonFont, 16, greekFg, greekHalo, 3.0);
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.drawImage(sp.cv, Math.round(x - sp.pad * greekSc), Math.round(y - sp.asc * greekSc), sp.cw * greekSc, sp.chH * greekSc);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();

  // ---- Priority 7: held star's rim destination labels, ecliptic years, declinations, bundle counts (all checked via occ)
  if (fN >= 0 && zl > 2.0 && st.focusOn > 0.3) {
    const scopeOn = cam.scope > 0.3, inset = 16;
    const inside = (x, y) => scopeOn ? Math.hypot(x - ecx, y - ecy) < eR - 10 : (x > inset && x < W - inset && y > inset && y < H - inset);
    const P0 = [pos[3 * fN], pos[3 * fN + 1], pos[3 * fN + 2]];
    const fsD = Math.round(12.5 * us);
    const fontD = `italic ${fsD}px "IM Fell English"`;
    let k = 0;
    for (const j of drawnSet) {
      if (k > 24) break;
      if (inView(j) && inside(sx[j], sy[j])) continue;
      const P1 = [pos[3 * j], pos[3 * j + 1], pos[3 * j + 2]];
      const om = Math.acos(Math.max(-1, Math.min(1, dot3(P0, P1)))), si = Math.sin(om) || 1e-9;
      let last = null, prev = null;
      for (let s = 1; s <= 64; s++) {
        const t = s / 64, a = Math.sin((1 - t) * om) / si, b = Math.sin(t * om) / si;
        const p = project(P0[0] * a + P1[0] * b, P0[1] * a + P1[1] * b, P0[2] * a + P1[2] * b, {});
        if (p.th > tm - 0.02 || !inside(p.x, p.y)) break;
        prev = last; last = [p.x, p.y];
      }
      if (!last || !prev) continue;
      const dx = last[0] - prev[0], dy = last[1] - prev[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
      const dj = designation(j);
      const txt = '→ ' + short(nodeLabel(j), 30) + ' · ' + (dj.greek ? dj.greek + ' ' : '') + sky.abbr[comm[j]];
      const w = measure(fontD, txt);
      const x = ux > 0.2 ? last[0] - w - 4 : ux < -0.2 ? last[0] + 4 : last[0] - w / 2, y = uy > 0.2 ? last[1] - 6 : uy < -0.2 ? last[1] + 14 : last[1] + 4;
      if (!occFree(x - 3, y - 12 * us, x + w + 3, y + 4)) continue;
      occClaim(x - 3, y - 12 * us, x + w + 3, y + 4); k++;
      drawLabelSprite(txt, x, y, fontD, fsD, cl.star[provIdx[j]] + '0.9)', cl.halo + '0.85)', st.focusOn, 3.0);
    }
  }
  // ---- Priority 7b: ecliptic & equator arc labels — drawn ONLY where completely free of titles, stars, and other labels
  if (arcLabels.length) {
    const shownByGrp = { ecl: 0, eq: 0 };
    const shownEqLons = [];
    for (const al_ of arcLabels) {
      if (shownByGrp[al_.group] >= al_.maxShow) continue;
      if (al_.group === 'eq' && al_.lon != null && shownEqLons.some((l) => { const d = Math.abs(l - al_.lon) % 360; return Math.min(d, 360 - d) < 95; })) continue;
      for (const at of [0.5, 0.3, 0.7]) {
        const L = pathTextLayout(al_.text, al_.pts, at, al_.font, 2.2);
        if (!L) continue;
        const boxes = arcGlyphBoxes(L, al_.fs, 4, true);
        if (!arcFree(boxes) || !titleFree(boxes)) continue;
        let hitStar = false;
        for (let g = 0; g < boxes.length; g += 2) {
          const b = boxes[g];
          if (discHits(b[0] + 2, b[1] + 2, b[2] - 2, b[3] - 2)) { hitStar = true; break; }
        }
        if (hitStar) continue;
        const fg = al_.isAg ? agentCss(al_.col.slice(3), 1) : al_.col + '1)';
        pathTextDraw(L, fg, cl.halo + '0.86)', al_.al);
        arcClaim(boxes);
        shownByGrp[al_.group]++;
        if (al_.group === 'eq' && al_.lon != null) shownEqLons.push(al_.lon);
        break;
      }
    }
  }
  if (yearLabs.length && !arrNow().order && orderBy === null) {
    const yFs = Math.round(12 * us), fY = `italic ${yFs}px "Old Standard TT"`;
    const yAl = 0.85 * grow * (1 - 0.6 * wNear);
    for (const [s, x, y, bx] of yearLabs) if (occFree(bx[0], bx[1], bx[2], bx[3]) && !discHits(bx[0], bx[1], bx[2], bx[3])) { drawLabelSprite(s, x, y, fY, yFs, cl.ecl + '1)', cl.halo + '0.88)', yAl, 3.2); occClaim(bx[0], bx[1], bx[2], bx[3]); }
  }
  const gridA = (0.55 + 0.3 * wFar) * grow * (1 - 0.6 * wNear);
  if (gridA > 0.02) {
    const dFs = Math.round(11 * us), fDecl = `italic ${dFs}px "Old Standard TT"`;
    for (const ra of [0, 12]) for (let d = -20; d <= 80; d += 20) {
      if (ra === 12 && d > 0) continue;
      const p = project(...eq(ra * 15 * DEG + 0.6 * DEG, d * DEG + 0.8 * DEG), {});
      if (p.th > tm - 0.08 || p.x < 10 || p.x > W - 30 || p.y < 14 || p.y > H - 10) continue;
      const s = (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d) + '°';
      const w = measure(fDecl, s);
      if (!occFree(p.x + 1, p.y - 13, p.x + w + 5, p.y)) continue;
      occClaim(p.x + 1, p.y - 13, p.x + w + 5, p.y);
      drawLabelSprite(s, p.x + 3, p.y - 3, fDecl, dFs, cl.grid + '1)', made && cl.halo + '0.88)', 0.82 * gridA, made ? 3.2 : 0);
    }
  }
  if (bundleCounts.length) {
    const bFs = Math.round(12 * us), fB = `italic ${bFs}px "Old Standard TT"`;
    const fgB = st.theme ? 'rgba(70,52,34,1)' : 'rgba(226,210,170,1)';
    for (const bc of bundleCounts) {
      const w = measure(fB, bc.s);
      const bx0 = bc.x - w / 2 - 4, by0 = bc.y - 9, bx1 = bc.x + w / 2 + 4, by1 = bc.y + 5;
      if (!occFree(bx0, by0, bx1, by1)) continue;
      occClaim(bx0, by0, bx1, by1);
      ctx.fillStyle = cl.halo + (0.85 * bc.al) + ')'; ctx.fillRect(bx0 + 1, by0 + 1, w + 6, 12);
      drawLabelSprite(bc.s, bc.x - w / 2, bc.y + 2, fB, bFs, fgB, null, Math.min(1, bc.al * 1.6), 0);
    }
  }
  // the telescope's eyepiece: position-angle figures around the field
  if (cam.scope > 0.02) {
    const R = eyeR();
    ctx.font = `italic ${(11 * us).toFixed(1)}px "Old Standard TT"`;
    ctx.fillStyle = (st.theme ? 'rgba(40,30,22,' : 'rgba(210,190,140,') + (0.7 * cam.scope) + ')';
    for (let a = 0; a < 360; a += 30) {
      const t = (a - 90) * DEG; const x = cx0 + Math.cos(t) * (R + 14), y = cy0 + Math.sin(t) * (R + 14);
      const s = a + '°'; ctx.fillText(s, x - measure(ctx.font, s) / 2, y + 4);
    }
  }
  drawHandChrome(cl, tm, plateR, cx0, cy0, plateA);
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const eyeR = () => Math.min(W * 0.27, H * 0.43);

// ------------------------------------------------------------------------------------------ render
const pal = () => {
  const p = PAL[st.theme], t = show.tint, m = show.milk || t, q = show.paper, ln = show.lines || [1, 1, 1], fi = show.figInk || [1, 1, 1], ri = show.rimInk || [1, 1, 1];
  const diff = Math.abs(t[0] - 1) + Math.abs(t[1] - 1) + Math.abs(t[2] - 1)
    + Math.abs(m[0] - 1) + Math.abs(m[1] - 1) + Math.abs(m[2] - 1)
    + Math.abs(q[0] - 1) + Math.abs(q[1] - 1) + Math.abs(q[2] - 1)
    + Math.abs(ln[0] - 1) + Math.abs(ln[1] - 1) + Math.abs(ln[2] - 1)
    + Math.abs(fi[0] - 1) + Math.abs(fi[1] - 1) + Math.abs(fi[2] - 1)
    + Math.abs(ri[0] - 1) + Math.abs(ri[1] - 1) + Math.abs(ri[2] - 1);
  if (diff < 1e-3) return p;
  return {
    ...p,
    skyA: p.skyA.map((x, k) => x * t[k]),
    skyB: p.skyB.map((x, k) => x * t[k]),
    milk: p.milk.map((x, k) => x * m[k]),
    paper: p.paper.map((x, k) => x * q[k]),
    lines: p.lines.map((row) => row.map((x, k) => x * ln[k])),
    figInk: p.figInk.map((x, k) => x * fi[k]),
    rimInk: p.rimInk.map((x, k) => x * ri[k]),
  };
};
const _projM = new Float32Array(9);
const _viewT = new Float32Array(9);
const _lineAlpha = new Float32Array(8);
const _flatBufs = new Map(), ONES = new Float32Array(12).fill(1);
function setProj(p) {
  const u = p.u;
  _projM[0] = B.R[0]; _projM[1] = B.U[0]; _projM[2] = B.F[0];
  _projM[3] = B.R[1]; _projM[4] = B.U[1]; _projM[5] = B.F[1];
  _projM[6] = B.R[2]; _projM[7] = B.U[2]; _projM[8] = B.F[2];
  gl.uniformMatrix3fv(u.uView, false, _projM);
  gl.uniform1f(u.uScale, scale() * dpr);
  gl.uniform1f(u.uK, cam.k);
  gl.uniform1f(u.uStereo, stereoShown);
  gl.uniform1f(u.uMirror, mirror());
  gl.uniform1f(u.uThetaMax, thetaMax());
  gl.uniform2f(u.uVP, canvas.width, canvas.height);
  gl.uniform2f(u.uOff, cam.off[0] * dpr, cam.off[1] * dpr);
}
function bindTex(unit, tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); }
function flat(a, key) {
  const rows = a.length, cols = rows ? a[0].length : 0, len = rows * cols;
  let buf = key ? _flatBufs.get(key) : null;
  if (!buf || buf.length !== len) { buf = new Float32Array(len); if (key) _flatBufs.set(key, buf); }
  let o = 0;
  for (let i = 0; i < rows; i++) { const r = a[i]; for (let j = 0; j < cols; j++) buf[o++] = r[j]; }
  return buf;
}

function render() {
  const pl = pal();
  const deco = st.decoShown;
  const grow = Math.min(1, st.growT / 2.4);
  const figA = deco * smooth(1.6, 3.4, st.growT) * (0.9 * wFar + 0.6 * wMid + 0.22 * wNear);
  const gain = 1;
  const mt = PINNED_T !== null ? PINNED_T : (reduceMotion ? 0 : st.decoTime);
  let timer = null;
  if (extTimer && st.hud) { timer = gl.createQuery(); gl.beginQuery(extTimer.TIME_ELAPSED_EXT, timer); }

  // ---- scene
  gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
  gl.viewport(0, 0, scene.w, scene.h);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); const over = () => gl.blendFunc(gl.ONE, made ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE); over();

  // graticule
  gl.useProgram(P.line.p); setProj(P.line); if (made) gl.uniform4fv(P.line.u.uChart, made.chart);
  gl.uniform1f(P.line.u.uDpr, dpr);
  gl.uniform3fv(P.line.u.uLineCol, made ? ONES : flat(pl.lines, 'lines'));
  const ga = grow * (0.45 + 0.4 * wFar) * (1 - 0.5 * wNear);
  for (let k = 0; k < pl.lineA.length; k++) _lineAlpha[k] = pl.lineA[k] * ga * (k >= 2 ? 1 : 0.9);
  gl.uniform1fv(P.line.u.uLineAlpha, _lineAlpha.subarray(0, pl.lineA.length));
  if (!OFF.has('grid')) { gl.bindVertexArray(vaoLine); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lineCount); }

  // engraved figures
  if (C > 0 && figA > 0.001 && !OFF.has('fig')) {
    gl.useProgram(P.fig.p); setProj(P.fig); if (made) dress(gl, P, P.fig, mt, reduceMotion, 5);
    bindTex(0, fieldTex); gl.uniform1i(P.fig.u.uField, 0);
    gl.uniform2f(P.fig.u.uFieldTexel, 1 / sky.fig.W, 1 / sky.fig.H);
    gl.uniform1f(P.fig.u.uFig, figA); gl.uniform1f(P.fig.u.uTheme, st.theme);
    gl.uniform1f(P.fig.u.uZoomL, Math.max(0, zl * 0.85)); gl.uniform1f(P.fig.u.uDpr, dpr);
    gl.uniform1f(P.fig.u.uFocusC, st.focusCluster); gl.uniform1f(P.fig.u.uFocusOn, st.focusClusterOn > 0.5 ? 1 : 0);
    gl.uniform1f(P.fig.u.uEpochF, st.epochShown); gl.uniform4fv(P.fig.u.uCl, cl48); gl.uniform1i(P.fig.u.uMode, 0);
    gl.uniform3fv(P.fig.u.uAgentInk, flat(AGENT_IDS.map((a) => AGENTS[a].ink[st.theme === 1 ? 1 : 0].map((x) => (st.theme === 1 ? -Math.log(Math.max(x, 0.02)) * 0.9 : x))), 'agentInk'));
    gl.uniform3fv(P.fig.u.uInk, pl.figInk); gl.uniform3fv(P.fig.u.uWash, flat(pl.wash, 'wash'));
    const patch = figCuts[grain < 1 && zl < 1.8 ? 1 : 0];   // near, a coarser patch would bend the lines
    gl.bindVertexArray(vaoFig); gl.drawArraysInstanced(gl.TRIANGLES, patch.first, patch.points, C);
    if (show.figA.some((x) => x > 0.002)) {
      // the agents' figures: the same burin, the agent's own skeleton, ink and stippled double outline
      bindTex(0, agentFieldTex); gl.uniform1i(P.fig.u.uMode, 1);
      gl.drawArraysInstanced(gl.TRIANGLES, patch.first, patch.points, C);
      // Antigravity's comet veil: translucent luminous coma + twin tails rendered behind stars and relation lines
      if (!st.pristine) {
        let boundComet = false;
        for (let c = 0; c < C; c++) {
          const sk = agentSkel[c];
          if (!sk || sk.plan !== 'comet' || show.figA[c] <= 0.002) continue;
          const ag = (arrNow().fig[c] || {}).agent || sk.agent || 'antigravity';
          const epA = smooth(-0.1, 0.7, st.epochShown - sinceNow[c]);
          const focusK = st.focusClusterOn > 0.5 ? (c === st.focusCluster ? 1.15 : 0.45) : 1.0;
          const al = figA * show.figA[c] * show.cg[c] * focusK * epA;
          if (al <= 0.002) continue;
          const F = cometFrame(c, arrNow().fig[c] || sk);
          if (!F) continue;
          if (!boundComet) {
            gl.useProgram(P.comet.p); setProj(P.comet); if (made) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
            gl.uniform1f(P.comet.u.uTheme, st.theme);
            gl.bindVertexArray(vaoComet);
            boundComet = true;
          }
          const rawInk = (AGENTS[ag] || AGENTS.antigravity).ink[st.theme === 1 ? 1 : 0];
          const inkC = st.theme === 1 ? rawInk.map((x) => -Math.log(Math.max(x, 0.02)) * 0.9) : rawInk;
          gl.uniform3fv(P.comet.u.uH, F.H);
          gl.uniform3fv(P.comet.u.uT, F.T_dir);
          gl.uniform3fv(P.comet.u.uN, F.N_dir);
          gl.uniform1f(P.comet.u.uLen, F.L);
          gl.uniform1f(P.comet.u.uCurve, F.curve);
          gl.uniform1f(P.comet.u.uAlpha, al);
          gl.uniform1f(P.comet.u.uSeed, ((c * 0.371) % 1));
          gl.uniform3fv(P.comet.u.uInk, inkC);
          gl.drawArrays(gl.TRIANGLES, 0, CM_X * CM_Y * 6);
        }
      }
    }
  }

  // relations
  const E_ = P.edge; over();
  gl.useProgram(E_.p); setProj(E_); if (made) gl.uniform4fv(E_.u.uTie, made.ties);
  bindTex(0, posTex); bindTex(1, attrTex); bindTex(2, focusTex);
  gl.uniform1i(E_.u.uPos, 0); gl.uniform1i(E_.u.uAttr, 1); gl.uniform1i(E_.u.uFocus, 2); gl.uniform1i(E_.u.uTexW, texW);
  gl.uniform1f(E_.u.uZoomF, zoomF); gl.uniform1f(E_.u.uZoomL, zl); gl.uniform1f(E_.u.uDpr, dpr); gl.uniform1f(E_.u.uEpoch, st.epochShown);
  gl.uniform1f(E_.u.uTheme, st.theme); gl.uniform1f(E_.u.uFocusOn, st.focusOn); { const f = focusNode(); const d = f >= 0 ? adjO[f + 1] - adjO[f] : 1; gl.uniform1f(E_.u.uHotGain, st.link >= 0 ? 0 : st.lit ? 0.25 : Math.max(0.22, Math.min(1, 4.5 / Math.sqrt(Math.max(1, d))))); } gl.uniform1f(E_.u.uTime, mt); gl.uniform1f(E_.u.uDeco, deco);
  const lt = st.theme ? 1.0 : 1.0;
  gl.uniform1f(E_.u.uCon, grow * (0.95 - 0.25 * wNear) * lt);
  const inferA = 0.05 * wMid + 0.36 * wNear;
  gl.uniform1f(E_.u.uAster, (0.03 * wMid + 0.2 * wNear) * (st.theme ? 0.75 : 1));
  gl.uniform1f(E_.u.uInfer, inferA);
  gl.uniform1f(E_.u.uThin, Math.min(1, Math.pow(5000 / Math.max(1, n), 0.65)));
  gl.uniform1f(E_.u.uBridge, grow * (0.24 + 0.39 * wMid + 0.5 * wNear));
  gl.uniform1f(E_.u.uKindOn, smooth(1.0, 2.0, zl)); gl.uniform2i(E_.u.uMet, meteor.a, meteor.b); gl.uniform1f(E_.u.uMetT, meteor.t);
  gl.uniform1fv(E_.u.uCG, cg48); gl.uniform1fv(E_.u.uKG, show.kg);
  gl.uniform3fv(E_.u.uProvE, flat(pl.provE, 'provE')); gl.uniform3fv(E_.u.uConCol, pl.con); gl.uniform3fv(E_.u.uBridgeCol, pl.bridge);
  const arcs = (v, many = 1e9) => { const c = cut(v.strip); gl.uniform1f(E_.u.uSeg, c.seg); gl.uniform1f(E_.u.uWeb, many); gl.bindVertexArray(v.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, c.first, c.points, st.focusOn > 0 || meteor.a >= 0 ? v.count : Math.min(v.count, Math.ceil(many))); };
  // In the whole sky only the lines of the constellations are seen, unless a star is held or a meteor falls.
  const seen = inferA > 0 || st.focusOn > 0 || meteor.a >= 0 ? vE : vC;
  if (!OFF.has('edges') && seen.count > 0) arcs(seen);
  if (!OFF.has('bridges') && vB.count > 0) arcs(vB, web());

  // stars
  const St = P.star;
  gl.useProgram(St.p); setProj(St); if (made) dress(gl, P, St, mt, reduceMotion, 5);
  gl.uniform1i(St.u.uPos, 0); gl.uniform1i(St.u.uAttr, 1); gl.uniform1i(St.u.uFocus, 2); gl.uniform1i(St.u.uTexW, texW);
  gl.uniform1f(St.u.uTime, mt); gl.uniform1fv(St.u.uCG, cg48); gl.uniform1f(St.u.uDeco, deco); gl.uniform1f(St.u.uEpoch, st.epochShown); gl.uniform1f(St.u.uBack, came?.on ? DAY : 0);
  gl.uniform1f(St.u.uZoomF, zoomF); gl.uniform1f(St.u.uGain, gain); gl.uniform1f(St.u.uTheme, st.theme);
  gl.uniform1f(St.u.uGlyph, smooth(1.6, 3.0, zl)); gl.uniform1f(St.u.uDpr, dpr); gl.uniform1f(St.u.uFocusOn, st.focusOn);
  gl.uniform1fv(St.u.uCrowd, crowd());
  gl.uniform3fv(St.u.uProv, flat(pl.prov, 'prov'));
  if (!OFF.has('stars') && n > 0) { gl.bindVertexArray(vaoStar); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); }

  // ---- density of the catalogue (quarter resolution)
  const milky = deco * grow * (0.9 * wFar + 0.55 * wMid + 0.12 * wNear);
  gl.bindFramebuffer(gl.FRAMEBUFFER, dens.fbo); gl.viewport(0, 0, dens.w, dens.h);
  gl.clear(gl.COLOR_BUFFER_BIT); gl.blendFunc(gl.ONE, gl.ONE);
  if (milky > 0.001 && n > 0) {
    gl.useProgram(P.splat.p); setProj(P.splat);
    gl.uniform1i(P.splat.u.uPos, 0); gl.uniform1i(P.splat.u.uTexW, texW);
    gl.uniform1f(P.splat.u.uRad, 2.6 * DEG); gl.uniform1f(P.splat.u.uEpoch, st.epochShown);
    gl.bindVertexArray(vaoSplat); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }

  // ---- bloom (night only, decoration)
  const bloomOn = (made || st.theme === 0) && deco > 0;
  gl.bindVertexArray(vaoFS);
  if (bloomOn) {
    gl.disable(gl.BLEND);
    gl.useProgram(P.down.p);
    let src = scene;
    for (let i = 0; i < mips.length; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, mips[i].fbo); gl.viewport(0, 0, mips[i].w, mips[i].h);
      bindTex(0, src.tex); gl.uniform1i(P.down.u.uSrc, 0);
      gl.uniform2f(P.down.u.uTexel, 1 / src.w, 1 / src.h);
      gl.uniform1f(P.down.u.uThreshold, i === 0 ? 0.9 : 0); gl.uniform1f(P.down.u.uKnee, 0.3);
      gl.drawArrays(gl.TRIANGLES, 0, 3); src = mips[i];
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.up.p);
    for (let i = mips.length - 1; i > 0; i--) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, mips[i - 1].fbo); gl.viewport(0, 0, mips[i - 1].w, mips[i - 1].h);
      bindTex(0, mips[i].tex); gl.uniform1i(P.up.u.uSrc, 0);
      gl.uniform2f(P.up.u.uTexel, 1 / mips[i].w, 1 / mips[i].h); gl.uniform1f(P.up.u.uRadius, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  // ---- composite
  gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
  const Cp = P.comp; gl.useProgram(Cp.p); if (made) { dress(gl, P, Cp, mt, reduceMotion, 5); gl.uniform4fv(Cp.u.uChart, made.chart); gl.uniform1f(Cp.u.uStereo ?? null, stereoShown); }
  bindTex(0, scene.tex); bindTex(1, mips[0].tex); bindTex(2, dens.tex);
  gl.uniform1i(Cp.u.uScene, 0); gl.uniform1i(Cp.u.uBloom, 1); gl.uniform1i(Cp.u.uDens, 2);
  gl.uniform2f(Cp.u.uVP, canvas.width, canvas.height); gl.uniform2f(Cp.u.uOff, cam.off[0] * dpr, cam.off[1] * dpr);
  gl.uniform1f(Cp.u.uTheme, st.theme); gl.uniform1f(Cp.u.uDeco, deco); gl.uniform1f(Cp.u.uBloomAmt, bloomOn ? show.bloom : 0);
  gl.uniform1f(Cp.u.uExposure, show.exp); gl.uniform1f(Cp.u.uTime, mt);
  const plateR = thetaMax() * scale() * dpr;
  const plate = (1 - cam.k) * (1 - smooth(1.2, 2.6, zl));
  gl.uniform1f(Cp.u.uPlateR, plateR); gl.uniform1f(Cp.u.uPlate, plate * grow);
  basis();
  const p0 = project(...eq(0, -10 * DEG), {});
  gl.uniform1f(Cp.u.uRimRot, Math.atan2(-(p0.y - (H / 2 - cam.off[1])), (p0.x - (W / 2 + cam.off[0])) * mirror()));
  gl.uniform1f(Cp.u.uRimTicks, smooth(Math.cos(25 * DEG), Math.cos(4 * DEG), B.F[2]));
  gl.uniform1f(Cp.u.uMirror, mirror());
  const densBoost = (n > 0 && n < 3000) ? Math.min(2.4, Math.pow(5000 / n, 0.45)) : Math.min(1, Math.pow(5000 / Math.max(1, n), 0.80));
  gl.uniform1f(Cp.u.uDensGain, 0.085 * densBoost); gl.uniform1f(Cp.u.uMilky, milky);
  gl.uniform1f(Cp.u.uScopeR, eyeR() * dpr); gl.uniform1f(Cp.u.uScope, cam.scope); gl.uniform1f(Cp.u.uDpr, dpr);
  gl.uniform3fv(Cp.u.uPaper, pl.paper); gl.uniform3fv(Cp.u.uRimInk, pl.rimInk);
  gl.uniform3fv(Cp.u.uRimCol, show.rimCol); gl.uniform3fv(Cp.u.uPlateTint, show.plateTint);
  gl.uniform1f(Cp.u.uFolio, show.folio); gl.uniform1f(Cp.u.uAstrolabe, show.astrolabe);
  gl.uniform1f(Cp.u.uAurora, show.aurora); gl.uniform1f(Cp.u.uDepth, show.depth);
  _viewT[0] = B.R[0]; _viewT[1] = B.R[1]; _viewT[2] = B.R[2];
  _viewT[3] = B.U[0]; _viewT[4] = B.U[1]; _viewT[5] = B.U[2];
  _viewT[6] = B.F[0]; _viewT[7] = B.F[1]; _viewT[8] = B.F[2];
  gl.uniformMatrix3fv(Cp.u.uViewT, false, _viewT);
  gl.uniform1f(Cp.u.uScaleD, scale() * dpr); gl.uniform1f(Cp.u.uK, cam.k); gl.uniform1f(Cp.u.uDome, cam.k);
  { const H_ = horizonBasis(); gl.uniform3fv(Cp.u.uZen, H_.Z); gl.uniform3fv(Cp.u.uHN, H_.N); gl.uniform3fv(Cp.u.uHE, H_.E); }
  gl.uniform3fv(Cp.u.uSkyA, pl.skyA); gl.uniform3fv(Cp.u.uSkyB, pl.skyB); gl.uniform3fv(Cp.u.uMilkCol, pl.milk);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);

  if (timer) { gl.endQuery(extTimer.TIME_ELAPSED_EXT); timerQ.push(timer); }
  while (timerQ.length) {
    const q = timerQ[0];
    if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
    if (!gl.getParameter(extTimer.GPU_DISJOINT_EXT)) gpuMs = gpuMs * 0.9 + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 * 0.1;
    gl.deleteQuery(q); timerQ.shift();
  }
}

// ------------------------------------------------------------------------------------------ deterministic views from the URL
function nodeByRef(ref) { if (!ref) return -1; const i = g.nodes.findIndex((nd) => nd.id === ref || nd.ref === ref); return i; }
function clusterByName(s) { if (!s) return -1; const q = s.toLowerCase().replace(/[-_]/g, ' '); return clusterName.findIndex((nm) => { const n0 = nm.toLowerCase().replace(/[-_]/g, ' '); return n0 === q || n0.includes(q); }); }
function placeNow(dir, s) { cam.fly = null; cam.anchor = null; cam.omega = null; cam.q = lookQ(dir); cam.logS = cam.logST = Math.log(s); basis(); }
{
  const z = Q.get('zoom'), f = Q.get('focus'), sel = Q.get('select');
  let fi = nodeByRef(f), fc = fi < 0 ? clusterByName(f) : -1;
  if (z === 'mid') {
    const c = fc >= 0 ? fc : fi >= 0 ? comm[fi] : (C > 0 ? (sky.pole >= 0 ? sky.pole : 0) : -1);
    if (c >= 0) {
      placeNow(fi >= 0 ? [pos[3 * fi], pos[3 * fi + 1], pos[3 * fi + 2]] : sky.centre[c], (W * 0.62) / (sky.rho[c] * 2.6));
      st.focusCluster = c;
    }
  } else if (z === 'near') {
    let i = fi;
    if (fc >= 0 && sky.brightest[fc] && sky.brightest[fc].length) i = sky.brightest[fc][0];
    if (i < 0 && n > 0) i = order[0];
    if (i >= 0) placeNow([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], scaleFar() * 30);
  } else if (z === 'far' || !z) {
    if (fc >= 0) st.focusCluster = fc;
    if (fi >= 0) { st.hover = fi; setFocus(fi); }
  }
  if (st.dome) { cam.q = domeQ(); cam.logS = cam.logST = Math.log((W / 2) / Math.tan(58 * DEG)); basis(); }
  const fr = nodeByRef(Q.get('from'));
  if (fr >= 0) {
    placeNow([pos[3 * fr], pos[3 * fr + 1], pos[3 * fr + 2]], scaleFar() * 26); selectNode(fr, { fly: false });
    st.growT = 99;
    setTimeout(() => { if (st.sel !== fr) return; st.sel = -1; entry.hidden = true; st.hover = fr; setFocus(fr); const c = comm[fr]; st.focusCluster = c; flyTo([pos[3 * fr], pos[3 * fr + 1], pos[3 * fr + 2]], (W * 0.62) / (sky.rho[c] * 2.6), { slow: 1.2 }); if (sched) sched.wake(); }, 2200);
  }
  const si = nodeByRef(sel);
  if (si >= 0) { if (!z) placeNow([pos[3 * si], pos[3 * si + 1], pos[3 * si + 2]], scaleFar() * 26); selectNode(si, { fly: false }); }
}
if (st.legend) toggleLegend(true);
if (st.hud) hud.hidden = false;
st.userTheme = st.theme;
applyThemeNow(st.theme);
if (st.ambient) { st.ambient = false; setAmbient(true); }

// ------------------------------------------------------------------------------------------ loop
let last = performance.now();

// ------------------------------------------------------------------------------------------ the agent's hand on the instrument
const AG_IDX = { claude: 0, codex: 1, antigravity: 2 };
const EMPTY_ARR = { fig: {}, names: {}, aster: {}, notes: [], ink: null, light: null, promote: null, fold: null, order: null, weight: null, agents: [] };
st.pristine = Q.get('pristine') === '1';
const show = {
  figA: new Float32Array(C), cg: new Float32Array(C).fill(1), kg: new Float32Array(12).fill(1),
  exp: 1, bloom: 0.5,
  tint: [1, 1, 1], milk: [1, 1, 1], paper: [1, 1, 1], lines: [1, 1, 1], figInk: [1, 1, 1], rimInk: [1, 1, 1],
  rimCol: [0.80, 0.72, 0.52], plateTint: [0.93, 0.955, 0.985],
  folio: 0, astrolabe: 0, aurora: 0, depth: 0, stereo: 0,
};
const cg48 = new Float32Array(48).fill(1), cl48 = new Float32Array(48 * 4);
const TINTS = {
  sepia: { sky: [4.2, 1.75, 0.30], milk: [3.2, 1.80, 0.44], paper: [1.0, 0.95, 0.86], lines: [1.75, 1.18, 0.46], figInk: [1.62, 1.08, 0.44], rimInk: [1, 1, 1], rimCol: [0.86, 0.70, 0.44], plateTint: [0.93, 0.955, 0.985] },
  cyanotype: { sky: [0.65, 1.0, 1.5], milk: [0.85, 1.05, 1.35], paper: [0.84, 0.92, 1.0], lines: [1, 1, 1], figInk: [1, 1, 1], rimInk: [1, 1, 1], rimCol: [0.80, 0.72, 0.52], plateTint: [0.93, 0.955, 0.985] },
  violet: { sky: [0.92, 0.52, 1.72], milk: [1.45, 0.82, 2.20], paper: [0.98, 0.91, 1.0], lines: [1.1, 0.88, 1.32], figInk: [1.15, 0.85, 1.28], rimInk: [1, 1, 1], rimCol: [0.84, 0.72, 0.82], plateTint: [0.93, 0.955, 0.985] },
  vellum: {
    sky: [1, 1, 1], milk: [1, 1, 1],
    paper: [1.045, 0.992, 0.892],
    lines: [0.42, 0.95, 1.85],       // Beer-Lambert density multipliers: warm umber graticule & gilded-vermilion ecliptic
    figInk: [0.85, 1.05, 1.22],      // rich Florentine sanguine-sepia figure engraving
    rimInk: [0.42, 1.15, 1.60],      // rubricated vermilion-chestnut rim & degree scale
    rimCol: [0.86, 0.68, 0.44],
    plateTint: [0.985, 0.952, 0.882],// warm cream-vellum plate-tone wash inside the ring
  },
  boreal: {
    sky: [0.50, 2.10, 1.38],         // deep obsidian-petrol to abyssal sea-teal astronomical twilight
    milk: [0.42, 1.45, 1.22],        // cool sea-glass starlight haze
    paper: [0.92, 0.98, 0.97],
    lines: [0.68, 1.38, 1.26],       // oxidized aquamarine-silver parallels & pale sea-gold ecliptic
    figInk: [0.52, 1.34, 1.24],      // crisp silver-teal engraved figures
    rimInk: [1, 1, 1],
    rimCol: [0.66, 0.86, 0.84],      // oxidized silver-verdigris astrolabe rim
    plateTint: [0.93, 0.955, 0.985],
  },
};
const DEFAULT_TINT = { sky: [1, 1, 1], milk: [1, 1, 1], paper: [1, 1, 1], lines: [1, 1, 1], figInk: [1, 1, 1], rimInk: [1, 1, 1], rimCol: [0.80, 0.72, 0.52], plateTint: [0.93, 0.955, 0.985] };
let orderBy = null, ordTarget = new Float32Array(C);
const arrNow = () => (st.pristine || !hand ? EMPTY_ARR : hand.arr);
const agentCss = (a, al = 1) => { const c = AGENTS[a] ? AGENTS[a].ink[st.theme] : [1, 1, 1]; return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${al})`; };
let arrEasing = false, labelsFading = false, sched = null;
function updateArrangement(dt, instant = false) {
  const a = arrNow();
  const k = instant || reduceMotion ? 1 : 1 - Math.exp(-dt / 0.35);
  let moving = false;
  const step = (cur, tgt) => {
    const d = tgt - cur;
    if (Math.abs(d) < 1e-3 || k >= 1) return tgt;
    moving = true;
    return cur + d * k;
  };
  for (let c = 0; c < C; c++) {
    const f = a.fig[c] ? 1 : 0; show.figA[c] = step(show.figA[c], f);
    let gT = 1;
    if (a.promote) gT = a.promote.cs.includes(c) ? 1 : a.promote.others;
    if (a.fold && a.fold.cs.includes(c)) gT = Math.min(gT, a.fold.to);
    show.cg[c] = step(show.cg[c], gT);
  }
  for (let q = 0; q < 12; q++) { const t = a.weight ? (q === a.weight.kind ? a.weight.emphasis : 0.5) : 1; show.kg[q] = step(show.kg[q], t); }
  const L = a.light || { exposure: 1, bloom: 0.5 };
  show.exp = step(show.exp, L.exposure); show.bloom = step(show.bloom, L.bloom);
  const tn = a.ink && a.ink.tint && TINTS[a.ink.tint] ? TINTS[a.ink.tint] : DEFAULT_TINT;
  for (let q = 0; q < 3; q++) {
    show.tint[q] = step(show.tint[q], tn.sky[q]);
    show.milk[q] = step(show.milk[q], tn.milk ? tn.milk[q] : tn.sky[q]);
    show.paper[q] = step(show.paper[q], tn.paper[q]);
    show.lines[q] = step(show.lines[q], tn.lines ? tn.lines[q] : 1);
    show.figInk[q] = step(show.figInk[q], tn.figInk ? tn.figInk[q] : 1);
    show.rimInk[q] = step(show.rimInk[q], tn.rimInk ? tn.rimInk[q] : 1);
    show.rimCol[q] = step(show.rimCol[q], tn.rimCol ? tn.rimCol[q] : DEFAULT_TINT.rimCol[q]);
    show.plateTint[q] = step(show.plateTint[q], tn.plateTint ? tn.plateTint[q] : DEFAULT_TINT.plateTint[q]);
  }
  const folioT = a.ink && (a.ink.plate === 'folio' || a.ink.tint === 'vellum') ? 1 : 0;
  const astroT = a.ink && (a.ink.plate === 'astrolabe' || a.ink.tint === 'boreal') ? 1 : 0;
  const aurT = a.ink && a.ink.weather === 'aurora' ? 1 : 0;
  const depthT = a.ink && a.ink.depth ? a.ink.depth : 0;
  const stereoT = a.ink && a.ink.projection === 'stereographic' ? 0.52 : 0;
  stereoTarget = stereoT;
  show.folio = step(show.folio, folioT);
  show.astrolabe = step(show.astrolabe, astroT);
  show.aurora = step(show.aurora, aurT);
  show.depth = step(show.depth, depthT);
  show.stereo = step(show.stereo, stereoT);
  if (Math.abs(stereoT - show.stereo) < 1e-4) show.stereo = stereoT;
  stereoShown = show.stereo;
  const th = !made && a.ink && a.ink.condition != null ? a.ink.condition : condition();
  if (th !== st.theme) setTheme(th, instant);
  const by = a.order ? a.order.by : null;
  if (by !== orderBy) { orderBy = by; ordTarget = orderTargets(by); }
  const ko = instant || reduceMotion ? 1 : 1 - Math.exp(-dt / 0.55);
  for (let c = 0; c < C; c++) {
    if (Math.abs(ordTarget[c] - ordAng[c]) < 1.5e-3 || ko >= 1) ordAng[c] = ordTarget[c];
    else { ordAng[c] += (ordTarget[c] - ordAng[c]) * ko; moving = true; }
  }
  arrEasing = moving;
  applyOrder();
  for (let c = 0; c < Math.min(C, 48); c++) {
    cg48[c] = show.cg[c];
    cl48.set([sinceNow[c], show.figA[c], a.fig[c] ? AG_IDX[a.fig[c].agent] ?? 0 : (cl48[4 * c + 2] || 0), show.cg[c]], 4 * c);
  }
}
const viewCentreCluster = () => {
  if (st.sel >= 0) return comm[st.sel];
  if (st.focusCluster >= 0) return st.focusCluster;
  let b = sky.pole, bd = -2;
  for (let c = 0; c < C; c++) { const d = dot3(sky.centre[c], B.F) - (c === sky.pole ? 0.02 : 0); if (d > bd) { bd = d; b = c; } }
  return b;
};
function frameDirective({ c, star, power }, over, instant = false) {
  const slow = reduceMotion ? 0.01 : Math.max(0.3, over / 1.6);
  const moveTo = (dir, s) => {
    if (instant || reduceMotion) { placeNow(dir, s); return; }
    basis();
    const ang = Math.acos(Math.max(-1, Math.min(1, dot3(B.F, dir))));
    const dScale = Math.abs(Math.log(s / scale()));
    // avoid van Wijk's pull-out-and-dive lurch when we are already near the target constellation or power
    if (ang < 0.35 && dScale < 0.75) {
      turnTo(lookQ(dir), s, Math.max(0.55, Math.min(1.4, over * 0.75 || 0.8)));
    } else {
      flyTo(dir, s, { slow });
    }
  };
  if (star >= 0) { moveTo([pos[3 * star], pos[3 * star + 1], pos[3 * star + 2]], scaleFar() * 24); return; }
  if (power === 'far' || c < 0) { st.focusCluster = -1; if (st.dome) setDome(false); moveTo([0, 0, 1], scaleFar()); return; }
  if (st.dome) setDome(false);
  st.focusCluster = c;
  const s = power === 'near' ? scaleFar() * 24 : (W * 0.62) / (sky.rho[c] * 2.6);
  const topStar = sky.brightest[c] && sky.brightest[c].length ? sky.brightest[c][0] : -1;
  const dir = (power === 'near' && topStar >= 0) ? [pos[3 * topStar], pos[3 * topStar + 1], pos[3 * topStar + 2]] : sky.centre[c];
  moveTo(dir, s);
}
function captureViewState() {
  return {
    q: cam.q.slice(),
    relLogS: cam.logS - Math.log(scaleFar()),
    logS: cam.logS,
    dome: st.dome,
    lst: st.lst,
    epoch: st.epoch,
    focusCluster: st.focusCluster,
    sel: st.sel,
    off: cam.off.slice(),
  };
}
function restoreView(v, instant = false) {
  if (!v) return;
  cam.fly = null; cam.anchor = null; cam.omega = null;
  clearHover();
  if (v.epoch != null) { st.epoch = v.epoch; if (instant || reduceMotion) st.epochShown = st.epoch; }
  if (v.lst != null) st.lst = v.lst;
  st.focusCluster = v.focusCluster != null ? v.focusCluster : -1;
  const wantSel = v.sel != null ? v.sel : -1;
  if (st.sel !== wantSel) {
    st.sel = wantSel;
    if (wantSel >= 0) { setFocus(wantSel); openEntry(wantSel); }
    else { entry.hidden = true; setFocus(-1); }
  }
  if (leafOpen) closeLeaf(true);
  const targetScale = v.relLogS != null ? Math.exp(v.relLogS) * scaleFar() : Math.exp(v.logS != null ? v.logS : Math.log(scaleFar()));
  st.dome = !!v.dome;
  if (instant || reduceMotion) {
    cam.k = st.dome ? 1 : 0;
    cam.q = v.q.slice();
    cam.logS = cam.logST = Math.log(targetScale);
    if (v.off) { cam.off[0] = v.off[0]; cam.off[1] = v.off[1]; }
    st.focusClusterOn = st.focusCluster >= 0 ? 1 : 0;
    basis();
  } else {
    turnTo(v.q.slice(), targetScale, 1.0, st.dome ? 1 : 0);
  }
}
let errataMode = 'collapsed', errataIdleT = 0, errataHover = false;
let hand = null;
hand = createHand({
  A, g, T, sky: { ...sky, E }, n, C, comm, clusterName, KINDS, TYPES, asterisms: asterisms.map((l) => l.map((x) => ({ head: x.head, members: x.members, dom: x.dom, pct: x.pct }))), bundles, reduceMotion,
  greekOf: (i) => { const d = designation(i); return d.greek || '·'; },
  frame: frameDirective,
  setEpoch: (y, over) => { st.epoch = y + 0.95 > TODAY_EPOCH ? TODAY_EPOCH : y + 0.95; if (reduceMotion || over <= 0) st.epochShown = st.epoch; },
  horizon: (c, instant = false) => {
    if (c >= 0) { const v = sky.centre[c]; st.lst = Math.atan2(v[1], v[0]); }
    st.focusCluster = c;
    if (instant || reduceMotion) { st.dome = true; cam.k = 1; cam.q = domeQ(); cam.logS = cam.logST = Math.log((W / 2) / Math.tan(58 * DEG)); basis(); return; }
    if (!st.dome) setDome(true); else turnTo(domeQ(), (W / 2) / Math.tan(58 * DEG), 2.2);
  },
  growFigure: (c, spec) => growFigure(c, spec),
  cameraState: captureViewState,
  restoreCamera: (v, instant = false) => restoreView(v, instant),
  revertLook: (v, instant = false) => {
    st.pristine = false;
    pristineSavedView = null;
    lastRevertAt = performance.now();
    if (v) restoreView(v, instant);
    else { st.epoch = TODAY_EPOCH; if (instant || reduceMotion) st.epochShown = TODAY_EPOCH; }
  },
  describeView: () => {
    const inView = []; for (let c = 0; c < C; c++) { const q = project(...sky.centre[c], {}); inView.push(q.th < thetaMax() && q.x > 0 && q.x < W && q.y > 0 && q.y < H); }
    return { epoch: st.epochShown >= TODAY_EPOCH - 0.01 ? liveTodayLabel() : 'end of ' + fmtYear(Math.floor(st.epochShown)), instrument: instrument(), on: st.focusCluster, theme: st.theme ? 'engraved chart' : 'deep night', dome: st.dome, deco: st.deco, sel: st.sel, inView };
  },
  onChange: (info = {}) => {
    errataDirty = true;
    if (HOSTED) return;
    if (info.instant) { errataMode = 'collapsed'; return; }
    if (!hand || !hand.arr.agents.length) {
      if (errataMode !== 'open') errataMode = 'collapsed';
      return;
    }
    if (!info.manual && errataMode !== 'open') {
      errataMode = 'auto';
      errataIdleT = 0;
    }
  },
});
let errataDirty = true;

// ------------------------------------------------------------------------------------------ overlay: asterisms, the compass card, the agent's hand
const sealCache = new Map();
function sealImg(agent) {
  const key = agent + st.theme; if (sealCache.has(key)) return sealCache.get(key);
  const svg = sigilSVG(agent, 64); if (!svg) return null;
  const im = new Image(); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.includes('xmlns') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));
  sealCache.set(key, im); return im;
}
function drawSeal(agent, x, y, r, al = 1) {
  const im = sealImg(agent);
  ctx.save(); ctx.globalAlpha = al;
  ctx.fillStyle = st.theme ? 'rgba(236,226,204,0.9)' : 'rgba(4,6,12,0.85)'; ctx.beginPath(); ctx.arc(x, y, r + 2, 0, 7); ctx.fill();
  ctx.strokeStyle = agentCss(agent, 1); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, r + 2, 0, 7); ctx.stroke();
  if (im && im.complete && im.naturalWidth) ctx.drawImage(im, x - r, y - r, 2 * r, 2 * r);
  else { ctx.fillStyle = agentCss(agent, 1); ctx.font = `${Math.round(r * 1.2)}px "IM Fell English SC"`; const s = AGENTS[agent].short[0]; ctx.fillText(s, x - measure(ctx.font, s) / 2, y + r * 0.42); }
  ctx.restore();
}
const KIND_DASH = { contains: [], wrote: [1.2, 3.2], annotates: [2.5, 2.5], echoes: [7, 2, 1, 2], cites: [9, 3.5], recalls: [14, 6], drafts: [9, 3, 2, 3], inferred: [1, 4.5], bridges: [3, 3], links: [6, 2] };
function closedSmooth(P) {
  const out = []; const m = P.length;
  for (let i = 0; i < m; i++) {
    const p0 = P[(i - 1 + m) % m], p1 = P[i], p2 = P[(i + 1) % m], p3 = P[(i + 2) % m];
    for (let s = 0; s < 4; s++) { const t = s / 4, t2 = t * t, t3 = t2 * t; out.push([0, 1].map((d) => 0.5 * ((2 * p1[d]) + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3))); }
  }
  return out;
}
function uiExclusionBoxes() {
  if (HOSTED) {
    if (footBottom <= 0) return [];
    const fw = Math.max(footLine || Math.min(460, W * 0.45), 180) + 12;
    return [[0, H - footBottom - 6, fw, H]];
  }
  const now = performance.now();
  const wheeling = (now - wheelGesture.lastT) < 350;
  if (!uiBoxesDirty && (wheeling || (now - uiBoxesAt) < 350)) return uiBoxesCache;
  uiBoxesDirty = false;
  uiBoxesAt = now;
  const boxes = [];
  const addEl = (el, pad = 10) => {
    if (!el || el.hidden) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return;
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) boxes.push([r.left - pad, r.top - pad, r.right + pad, r.bottom + pad]);
  };
  if (!st.ambient) {
    addEl(commission, 12);
    addEl(errata, 10);
    addEl(errataStamp, 10);
    addEl(legendBtn, 8);
    addEl($('title'), 8);
  }
  addEl(proposalEl, 10);
  const a = arrNow();
  if (a.agents.length || (st.pristine && hand && hand.log.length)) {
    boxes.push([10, H - 72, Math.min(360, W * 0.45), H - 6]);
  }
  uiBoxesCache = boxes;
  return boxes;
}
const asterHullCache = [];
function drawAsterismHulls(cl, tm, a) {
  asterHullCache.length = 0;
  const al = smooth(1.15, 1.7, zl) * (1 - smooth(3.4, 4.2, zl)) * (st.focusOn > 0.5 ? 0.45 : 1);
  if (al < 0.02) return;
  for (let c = 0; c < C; c++) {
    if (!asterisms[c].length) continue;
    const p = project(...sky.centre[c], {}); if (p.th > tm) continue;
    const e = sky.e1s[c], cc = sky.centre[c], cr = Math.cos(sky.rho[c]), sr = Math.sin(sky.rho[c]), q = project(cc[0] * cr + e[0] * sr, cc[1] * cr + e[1] * sr, cc[2] * cr + e[2] * sr, {});
    const R = Math.hypot(q.x - p.x, q.y - p.y);
    if (R < 150 || p.x + R < 0 || p.x - R > W || p.y + R < 0 || p.y - R > H) continue;
    const ca = al * show.cg[c];
    for (const gr of asterisms[c]) {
      const pts = gr.hull.filter((i) => sth[i] < tm && epochVis(i)).map((i) => [sx[i], sy[i]]);
      if (pts.length < 3) continue;
      const mx = pts.reduce((s, v) => s + v[0], 0) / pts.length, my = pts.reduce((s, v) => s + v[1], 0) / pts.length;
      const ex = pts.map(([x, y]) => { const dx = x - mx, dy = y - my, l = Math.hypot(dx, dy) || 1; return [x + dx / l * 7, y + dy / l * 7]; });
      const path = closedSmooth(ex);
      const kn = KINDS[gr.dom], ar = a.aster[gr.head];
      ctx.save();
      ctx.setLineDash(KIND_DASH[kn] || []); ctx.lineWidth = kn === 'contains' ? 1.4 : 1.0; ctx.lineCap = 'round';
      ctx.strokeStyle = ar ? agentCss(ar.agent, 0.78 * ca) : (st.theme ? `rgba(70,52,34,${0.56 * ca})` : `rgba(214,198,156,${0.54 * ca})`);
      ctx.beginPath(); path.forEach((v, k) => (k ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]))); ctx.closePath();
      ctx.fillStyle = st.theme ? `rgba(120,90,50,${0.03 * ca})` : `rgba(150,160,210,${0.03 * ca})`; ctx.fill(); ctx.stroke();
      if (kn === 'echoes') { ctx.setLineDash([]); ctx.lineWidth = 0.6; ctx.beginPath(); path.forEach((v, k) => { const dx = v[0] - mx, dy = v[1] - my, l = Math.hypot(dx, dy) || 1; const x = v[0] - dx / l * 3, y = v[1] - dy / l * 3; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke(); }
      ctx.restore();
      asterHullCache.push({ c, gr, path, mx, my, ca, kn, ar });
    }
  }
}
function ptInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
  }
  return inside;
}
function drawAsterismLabels(cl, tm, a, occ) {
  if (!asterHullCache.length) return;
  const us = occ.us;
  // Unnamed asterism statistics ("θ asterism · 29 · 79% echoes") show ONLY on hover or selection, never at rest.
  // Agent-named asterisms always remain legible.
  const fN = focusNode();
  const focusHead = fN >= 0 ? asterOf[fN] : -1;
  let hoverHead = -1, hoverBestD2 = Infinity;
  if (pointer.x >= 0 && pointer.y >= 0 && !cam.dragging && !st.ambient) {
    for (const item of asterHullCache) {
      if (ptInPoly(pointer.x, pointer.y, item.path)) {
        const d2 = (pointer.x - item.mx) ** 2 + (pointer.y - item.my) ** 2;
        if (d2 < hoverBestD2) { hoverBestD2 = d2; hoverHead = item.gr.head; }
      }
    }
  }
  const visible = asterHullCache.filter((item) => item.ar || !HOSTED && ( item.gr.head === focusHead || item.gr.head === hoverHead));
  if (!visible.length) return;
  const ordered = visible.sort((x, y) => {
    const px = (x.ar ? 1e6 : 0) + (x.c === st.focusCluster ? 1e5 : 0) + x.gr.members.length;
    const py = (y.ar ? 1e6 : 0) + (y.c === st.focusCluster ? 1e5 : 0) + y.gr.members.length;
    return py - px;
  });
  for (const item of ordered) {
    const { gr, path, mx, my, ca, kn, ar } = item;
    let top = path[0], bot = path[0], lft = path[0], rgt = path[0];
    for (const v of path) {
      if (v[1] < top[1]) top = v;
      if (v[1] > bot[1]) bot = v;
      if (v[0] < lft[0]) lft = v;
      if (v[0] > rgt[0]) rgt = v;
    }
    const d = designation(gr.head);
    const fs = Math.round((ar ? 13 : 11.5) * us);
    ctx.font = `italic ${fs}px "IM Fell English"`;
    const glyphPrefix = ar ? `${AGENTS[ar.agent].glyph} · ` : '';
    const fullText = ar ? `${glyphPrefix}${ar.name}` : `${d.greek || '·'} asterism · ${gr.members.length} · ${gr.pct}% ${kn}`;
    const shortText = ar ? `${glyphPrefix}${ar.name}` : `${d.greek || '·'} asterism · ${gr.members.length}`;
    const texts = fullText === shortText ? [fullText] : [fullText, shortText];
    const sealPad = ar ? 18 * us : 0;
    const h = Math.ceil(fs * 1.15);
    const anchors = [
      [top[0], top[1] - 6],
      [mx, my + h * 0.3],
      [bot[0], bot[1] + h + 4],
      [(top[0] + lft[0]) * 0.5, (top[1] + lft[1]) * 0.5 - 4],
      [(top[0] + rgt[0]) * 0.5, (top[1] + rgt[1]) * 0.5 - 4],
    ];
    let placedA = null;
    for (const s of texts) {
      const w = measure(ctx.font, s);
      for (const [ax, ay] of anchors) {
        const x = ax - w / 2, y = ay;
        const bx0 = x - sealPad - 5, by0 = y - h - 3, bx1 = x + w + 5, by1 = y + 5;
        if (bx0 < 6 || bx1 > W - 6 || by0 < 6 || by1 > H - 6) continue;
        if (occ.free(bx0, by0, bx1, by1) && !occ.discHits(x - 2, y - h, x + w + 2, y + 2)) {
          placedA = { s, w, x, y, bx0, by0, bx1, by1 };
          break;
        }
      }
      if (placedA) break;
    }
    if (!placedA) continue;
    occ.claim(placedA.bx0, placedA.by0, placedA.bx1, placedA.by1);
    const lca = (!ar && (gr.head === focusHead || gr.head === hoverHead)) ? Math.min(1, ca * 2.0) : ca;
    ctx.fillStyle = cl.halo + (0.82 * lca) + ')'; ctx.fillRect(placedA.x - 4, placedA.y - h + 1, placedA.w + 8, h + 3);
    const fgA = ar ? agentCss(ar.agent, 1) : (st.theme ? 'rgba(70,52,34,0.92)' : 'rgba(222,208,170,0.92)');
    drawLabelSprite(placedA.s, placedA.x, placedA.y, `italic ${fs}px "IM Fell English"`, fs, fgA, null, Math.min(1, ar ? 1.2 * lca : lca), 0);
    if (ar) drawSeal(ar.agent, placedA.x - 12 * us, placedA.y - h * 0.35, 6 * us, lca);
  }
}
// the held constellation's relations to constellations out of view: a compass card on its own rim, not rays to the plate edge
function drawCompass(cl, tm, bundA, occ, avoidRects = []) {
  const fc = st.focusCluster; if (fc < 0 || bundA < 0.02) return;
  const p = project(...sky.centre[fc], {}); if (p.th > tm || p.x < -200 || p.x > W + 200 || p.y < -200 || p.y > H + 200) return;
  const e = sky.e1s[fc], rr = sky.rho[fc] * 0.92, cc = sky.centre[fc];
  const q = project(cc[0] * Math.cos(rr) + e[0] * Math.sin(rr), cc[1] * Math.cos(rr) + e[1] * Math.sin(rr), cc[2] * Math.cos(rr) + e[2] * Math.sin(rr), {});
  const R = Math.min(Math.max(W, H) * 0.42, Math.hypot(q.x - p.x, q.y - p.y));
  const inV = (c) => { const z = project(...sky.centre[c], {}); return z.th < tm && z.x > 0 && z.x < W && z.y > 0 && z.y < H; };
  const list = bundles.filter((bd) => (bd.a === fc || bd.b === fc) && st.epochShown >= (bd.when ?? bd.year - 0.5)).map((bd) => ({ o: bd.a === fc ? bd.b : bd.a, n: bd.n, inf: bd.inf })).filter((x) => !inV(x.o));
  if (!list.length) return;
  const maxN = Math.max(...list.map((x) => x.n));
  const ink = st.theme ? 'rgba(70,52,34,' : 'rgba(214,198,150,';
  const us = occ.us;
  const hitsAvoid = (x0, y0, x1, y1) => {
    for (let i = 0; i < avoidRects.length; i++) {
      const b = avoidRects[i];
      if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return true;
    }
    return false;
  };
  ctx.save();
  ctx.strokeStyle = ink + (0.35 * bundA) + ')'; ctx.lineWidth = 0.8; ctx.setLineDash([1.5, 4]);
  // draw the dashed compass ring in short arcs, pausing cleanly across any title/subtitle box so no line crosses letters
  const steps = 96;
  let pen = false;
  ctx.beginPath();
  for (let s = 0; s <= steps; s++) {
    const a = (s / steps) * Math.PI * 2;
    const rx = p.x + Math.cos(a) * R, ry = p.y + Math.sin(a) * R;
    const blocked = hitsAvoid(rx - 4, ry - 4, rx + 4, ry + 4);
    if (blocked) { pen = false; continue; }
    if (!pen) { ctx.moveTo(rx, ry); pen = true; } else ctx.lineTo(rx, ry);
  }
  ctx.stroke(); ctx.setLineDash([]);
  let placedC = 0;
  list.sort((a, b) => b.n - a.n).forEach((x, k) => {
    const o = sky.centre[x.o], om = Math.acos(Math.max(-1, Math.min(1, dot3(cc, o)))), t = Math.min(0.5, 0.06 / Math.max(om, 1e-3));
    const s0 = Math.sin((1 - t) * om), s1 = Math.sin(t * om), si = Math.sin(om) || 1e-9;
    const z = project((cc[0] * s0 + o[0] * s1) / si, (cc[1] * s0 + o[1] * s1) / si, (cc[2] * s0 + o[2] * s1) / si, {});
    let dx = z.x - p.x, dy = z.y - p.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const len = 12 + 36 * Math.sqrt(x.n / maxN), wd = 1.2 + 4.8 * Math.sqrt(x.n / maxN);
    const bx = p.x + dx * R, by = p.y + dy * R, tx = p.x + dx * (R + len), ty = p.y + dy * (R + len);
    // never let a compass needle stab through a constellation title or subtitle
    let needleBlocked = false;
    for (let u = 0; u <= 4; u++) {
      const f = u / 4, px = bx + (tx - bx) * f, py = by + (ty - by) * f;
      if (hitsAvoid(px - wd, py - wd, px + wd, py + wd)) { needleBlocked = true; break; }
    }
    if (!needleBlocked) {
      // a compass point: a half-shaded lozenge, as on a wind rose
      ctx.fillStyle = ink + (0.75 * bundA) + ')';
      ctx.beginPath(); ctx.moveTo(bx - dy * wd, by + dx * wd); ctx.lineTo(tx, ty); ctx.lineTo(bx, by); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = ink + (0.75 * bundA) + ')'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(bx + dy * wd, by - dx * wd); ctx.lineTo(tx, ty); ctx.lineTo(bx, by); ctx.closePath(); ctx.stroke();
    }
    if (placedC >= 8 || k >= 12) return;
    const fs = Math.round(12.5 * us);
    ctx.font = `italic ${fs}px "IM Fell English"`;
    const s = `${clusterName[x.o]} · ${x.n}${x.inf > x.n / 2 ? ' ⁎' : ''}`, w = measure(ctx.font, s), h = Math.ceil(fs * 1.12);
    // try tip position, then nudged radially outward or tangentially so it never collides with constellation titles or stars
    const shifts = [[6, 0], [20, 0], [8, 16], [8, -16]];
    for (const [dr, dt_] of shifts) {
      const rx = tx + dx * dr - dy * dt_, ry = ty + dy * dr + dx * dt_;
      const lx = rx - (dx < -0.3 ? w : dx > 0.3 ? 0 : w / 2);
      const ly = ry + (dy > 0.3 ? h : dy < -0.3 ? -3 : h * 0.32);
      const bx0 = lx - 4, by0 = ly - h - 2, bx1 = lx + w + 4, by1 = ly + 5;
      if (bx0 < 6 || bx1 > W - 6 || by0 < 6 || by1 > H - 6) continue;
      if (!occ.free(bx0, by0, bx1, by1) || occ.discHits(lx, ly - h + 1, lx + w, ly + 2)) continue;
      occ.claim(bx0, by0, bx1, by1);
      placedC++;
      drawLabelSprite(s, lx, ly, `italic ${fs}px "IM Fell English"`, fs, ink + '1)', cl.halo + '0.85)', Math.min(1, 1.25 * bundA), 3.2);
      break;
    }
  });
  ctx.restore();
}
function wrapText(s, font, maxW) { ctx.font = font; const words = s.split(/\s+/), lines = []; let cur = ''; for (const w of words) { const t = cur ? cur + ' ' + w : w; if (measure(font, t) > maxW && cur) { lines.push(cur); cur = w; } else cur = t; } if (cur) lines.push(cur); return lines; }
function localToSphere(c, u, v) {
  const e1 = sky.e1s[c], e2 = sky.e2s[c], cc = sky.centre[c], r = sky.rho[c], tx = (e1[0] * u + e2[0] * v) * r, ty = (e1[1] * u + e2[1] * v) * r, tz = (e1[2] * u + e2[2] * v) * r;
  const al = Math.hypot(tx, ty, tz); if (al < 1e-9) return cc;
  const s = Math.sin(al) / al, k = Math.cos(al); return [cc[0] * k + tx * s, cc[1] * k + ty * s, cc[2] * k + tz * s];
}
// Astronomer-engraver's comet linework (Canvas 2D overlay, drawn behind constellation titles & star labels):
// bright coma hoods + fine double-burin reticle at the alpha star, straight narrow ion tail, gently curved
// copperplate dust striae and fading stipple dust, plus the agent's seal beside the leading edge of the coma.
function drawComet(c, sk, ag, al, tm) {
  const epA = smooth(-0.1, 0.7, st.epochShown - sinceNow[c]);
  const zoomFade = 0.85 * wFar + 1.0 * wMid + 0.42 * wNear;
  const A = al * st.decoShown * show.cg[c] * epA * zoomFade;
  if (A < 0.015) return;
  const F = cometFrame(c, arrNow().fig[c] || sk);
  if (!F) return;
  const head = project(F.H[0], F.H[1], F.H[2], {});
  if (head.th > tm) return;
  const pxLen = F.L * scale();
  if (pxLen < 12) return;
  const projC = (s, n) => { const w = cometPt(F, s, n); return project(w[0], w[1], w[2], {}); };
  const sStar = Math.max(0.018, (starR(F.h, zoomF) + 3.5) / Math.max(pxLen, 1));
  const detail = smooth(60, 240, pxLen);
  const rnd = mulberry(c * 977 + 31);
  const night = st.theme === 0;
  // Brighter pearl-rose coma core, cool pale-rose-blue Type-I ion spine, warm rose Type-II dust in night; rich carmine in chart
  const coreCss = (a) => night ? `rgba(255,220,232,${a})` : agentCss(ag, a);
  const ionCss = (a) => night ? `rgba(218,224,255,${a})` : agentCss(ag, a);
  const dustCss = (a) => agentCss(ag, a);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Helper: stroke a polyline with smoothly tapering width and opacity, skipping segments outside the plate
  const strokeTapered = (pts, w0, w1, a0, a1, colFn, powFade = 1.6, dash = null) => {
    const m = pts.length - 1;
    if (m < 1) return;
    if (dash) ctx.setLineDash(dash); else ctx.setLineDash([]);
    for (let k = 0; k < m; k++) {
      const p0 = pts[k], p1 = pts[k + 1];
      if (p0.th > tm || p1.th > tm) continue;
      if ((p0.x < -40 && p1.x < -40) || (p0.x > W + 40 && p1.x > W + 40) || (p0.y < -40 && p1.y < -40) || (p0.y > H + 40 && p1.y > H + 40)) continue;
      const u = (k + 0.5) / m;
      const fade = Math.pow(Math.max(0, 1 - u), powFade);
      // gentle ramp-in right outside the alpha star disc so lines emerge cleanly from the coma
      const ramp = smooth(0, 0.08, u);
      const alpha = (a1 + (a0 - a1) * fade) * ramp * A;
      if (alpha < 0.008) continue;
      ctx.strokeStyle = colFn(alpha);
      ctx.lineWidth = w1 + (w0 - w1) * fade;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    }
    if (dash) ctx.setLineDash([]);
  };

  // 1. Type II dust tail: fine curved copperplate striae (no outer boundary, varied natural feathering lengths)
  const nStrands = detail > 0.35 ? 11 : 5;
  for (let i = 0; i < nStrands; i++) {
    const t = nStrands > 1 ? (i / (nStrands - 1)) * 2 - 1 : 0; // -1..+1 across plume
    const coreBias = Math.exp(-t * t * 1.35);
    const jitter = (rnd() - 0.5) * 0.09;
    const f = t * 0.90 + jitter;
    const asym = (f * F.curveSign < 0) ? 0.80 : 1.20;
    const sStart = Math.max(sStar * 1.15, 0.024 + Math.abs(t) * 0.018);
    const sEnd = Math.min(0.93, (0.48 + 0.42 * coreBias) * (0.90 + 0.16 * rnd()));
    const segs = detail > 0.35 ? 22 : 12;
    const pts = [];
    for (let k = 0; k <= segs; k++) {
      const s = sStart + (sEnd - sStart) * (k / segs);
      const yDust = F.curve * Math.pow(s, 1.48);
      const wDust = (0.014 + 0.115 * Math.pow(s, 0.90)) * asym;
      pts.push(projC(s, yDust + f * wDust));
    }
    const baseA = (night ? 0.56 : 0.62) * (0.44 + 0.56 * coreBias);
    const w0 = (0.78 + 0.40 * coreBias) * (0.76 + 0.24 * detail);
    // Outer wing strands break into fine engraved pecks; inner core strands stay continuous fine hairlines
    const dash = Math.abs(t) > 0.55 ? [3.2, 4.0] : (Math.abs(t) > 0.25 && i % 2 === 1 ? [6.5, 3.2] : null);
    strokeTapered(pts, w0, 0.26, baseA, 0, dustCss, 1.25, dash);
  }

  // 2. Copperplate stipple dust: fine pecked dots dissolving organically into the sky along the curved dust tail
  const nDots = Math.round(42 + 108 * detail);
  for (let k = 0; k < nDots; k++) {
    const s = 0.055 + Math.pow(rnd(), 0.72) * 0.90;
    // Box-Muller-like pair sum for Gaussian cross-tail scatter
    const g = (rnd() + rnd() + rnd() - 1.5) * 0.95;
    const asym = (g * F.curveSign < 0) ? 0.80 : 1.20;
    const yDust = F.curve * Math.pow(s, 1.48);
    const wDust = (0.020 + 0.125 * Math.pow(s, 0.90)) * asym;
    const p = projC(s, yDust + g * wDust);
    if (p.th > tm || p.x < -10 || p.x > W + 10 || p.y < -10 || p.y > H + 10) continue;
    const fade = Math.pow(Math.max(0, 1 - s / 0.96), 1.18) * Math.exp(-0.42 * g * g);
    const alpha = fade * (night ? 0.55 : 0.60) * (0.55 + 0.45 * rnd()) * A;
    if (alpha < 0.015) continue;
    const rad = (0.55 + 0.62 * rnd()) * (0.65 + 0.35 * fade);
    ctx.fillStyle = dustCss(alpha);
    ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 6.2832); ctx.fill();
  }

  // 3. Type I ion tail: straight, slender astronomical ray along exact direction toward target constellation
  {
    const segs = detail > 0.35 ? 24 : 14;
    const spine = [];
    for (let k = 0; k <= segs; k++) {
      const s = sStar * 1.1 + (0.97 - sStar * 1.1) * (k / segs);
      spine.push(projC(s, 0));
    }
    strokeTapered(spine, 1.10 * (0.8 + 0.2 * detail), 0.24, night ? 0.70 : 0.74, 0, ionCss, 1.38);
    // Fine broken-burin companion trace along the inner half of the ion spine (the agent's signature mark)
    const burin = spine.slice(0, Math.max(3, Math.floor(spine.length * 0.65)));
    strokeTapered(burin, 0.90, 0.35, night ? 0.54 : 0.58, 0, dustCss, 1.3, [1.4, 4.2]);
    // Two razor-thin flanking ion filaments (subtle divergence)
    if (detail > 0.25) {
      for (const sgn of [-1, 1]) {
        const sEnd = sgn < 0 ? 0.84 : 0.78;
        const fl = [];
        for (let k = 0; k <= 18; k++) {
          const s = sStar * 1.2 + (sEnd - sStar * 1.2) * (k / 18);
          fl.push(projC(s, sgn * (0.004 + 0.016 * s)));
        }
        strokeTapered(fl, 0.65, 0.22, night ? 0.42 : 0.46, 0, ionCss, 1.42);
      }
    }
  }

  // 4. Coma: luminous small head + concentric parabolic fountain hoods (Hevelius / Bond style)
  // Soft subtle screen-space coma glow enhancement right around the head (staying translucent so alpha star shines cleanly)
  const comaR = Math.max(6.5, Math.min(24, pxLen * 0.052));
  if (night) {
    const gr = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, comaR * 1.4);
    gr.addColorStop(0, `rgba(255,212,226,${0.20 * A})`);
    gr.addColorStop(0.38, `rgba(255,124,156,${0.10 * A})`);
    gr.addColorStop(1, 'rgba(255,124,156,0)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(head.x, head.y, comaR * 1.4, 0, 6.2832); ctx.fill();
  }
  // Two parabolic coma hoods wrapping the sunward side and sweeping into the tail neck
  const hoods = detail > 0.25
    ? [{ v: 0.030, k: 4.2, span: 0.160, w: 1.05, a: 0.72, dash: null }, { v: 0.054, k: 2.7, span: 0.235, w: 0.90, a: 0.56, dash: [1.8, 3.6] }]
    : [{ v: 0.036, k: 3.8, span: 0.17, w: 0.90, a: 0.64, dash: null }];
  for (const hd of hoods) {
    const steps = 26;
    if (hd.dash) ctx.setLineDash(hd.dash); else ctx.setLineDash([]);
    let prev = null;
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps) * 2 - 1; // -1..+1
      const y0 = u * hd.span;
      const x0 = -hd.v + hd.k * y0 * y0;
      const yCur = y0 + (x0 > 0 ? F.curve * Math.pow(x0, 1.48) * 0.45 : 0);
      const p = projC(x0, yCur);
      if (prev && prev.th < tm && p.th < tm) {
        const edgeFade = Math.pow(Math.max(0, 1 - u * u), 0.72);
        const alpha = hd.a * edgeFade * A;
        if (alpha > 0.01) {
          ctx.strokeStyle = hd.dash ? dustCss(alpha) : coreCss(alpha);
          ctx.lineWidth = hd.w * (0.65 + 0.35 * edgeFade);
          ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        }
      }
      prev = p;
    }
    ctx.setLineDash([]);
  }

  // Delicate open engraved reticle hugging the alpha star (never obscuring the star disc)
  const rIn = Math.max(starR(F.h, zoomF) + 3.5, 6.5);
  const dirP = projC(0.08, 0);
  const angT = Math.atan2(dirP.y - head.y, dirP.x - head.x);
  ctx.strokeStyle = coreCss(0.55 * A);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  // Leading crescent arc on the sunward side of the alpha star
  ctx.arc(head.x, head.y, rIn, angT + Math.PI * 0.42, angT + Math.PI * 1.58);
  ctx.stroke();
  // Small engraved ticks at the coma's cardinal shoulders (perpendicular to tail)
  ctx.strokeStyle = dustCss(0.50 * A);
  ctx.lineWidth = 0.75;
  for (const off of [Math.PI * 0.5, -Math.PI * 0.5, Math.PI]) {
    const a = angT + off;
    ctx.beginPath();
    ctx.moveTo(head.x + Math.cos(a) * (rIn + 1.5), head.y + Math.sin(a) * (rIn + 1.5));
    ctx.lineTo(head.x + Math.cos(a) * (rIn + 5.0), head.y + Math.sin(a) * (rIn + 5.0));
    ctx.stroke();
  }

  // 5. Antigravity's sigil seal, tucked cleanly on the leading/sunward side of the coma
  const sealDist = Math.max(22, rIn + 16);
  const sealAng = angT + Math.PI + F.curveSign * 0.42;
  const sxSeal = head.x + Math.cos(sealAng) * sealDist;
  const sySeal = head.y + Math.sin(sealAng) * sealDist;
  if (sxSeal > 14 && sxSeal < W - 14 && sySeal > 14 && sySeal < H - 14) {
    const sr = detail > 0.35 ? 7.5 : 5.5;
    drawSeal(ag, sxSeal, sySeal, sr, Math.min(1, A * 1.15));
    agentSealBoxes.push([sxSeal - sr - 4, sySeal - sr - 4, sxSeal + sr + 4, sySeal + sr + 4]);
  }
  // Record comet spine segments so constellation title placement steers clear of the tail
  const cSegs = [];
  for (let k = 0; k < 6; k++) {
    const s0 = k / 6, s1 = (k + 1) / 6;
    const p0 = projC(s0, 0), p1 = projC(s1, 0);
    if (p0.th < tm && p1.th < tm) cSegs.push([p0.x, p0.y, p1.x, p1.y]);
    const d0 = projC(s0, F.curve * Math.pow(s0, 1.48)), d1 = projC(s1, F.curve * Math.pow(s1, 1.48));
    if (d0.th < tm && d1.th < tm) cSegs.push([d0.x, d0.y, d1.x, d1.y]);
  }
  agentFigSegs.set(c, cSegs);
  ctx.restore();
}

// The agent's figure as fine copperplate engraving:
// - Claude's serpent: delicate tapering double hairline (outer broken burin, inner continuous) with tiny cross-ticks & lozenge stations.
// - Codex's survey: crisp parallel double-rule triangulation frame trimmed short of star discs, with crosshair bench marks & seal.
// - Antigravity's comet: translucent veil + copperplate coma/tails via drawComet().
function drawAgentSkeletons(tm) {
  const us = uiScale();
  for (let c = 0; c < C; c++) {
    const sk = agentSkel[c], al = Math.min(1, show.figA[c] * 1.1) * st.decoShown * (st.pristine ? 0 : 1);
    if (!sk || al < 0.02) continue;
    const ag = (arrNow().fig[c] || {}).agent || sk.agent; if (!ag) continue;
    if (sk.plan === 'comet') { drawComet(c, sk, ag, al, tm); continue; }
    const pq = project(...sky.centre[c], {}); if (pq.th > tm) continue;
    const P = (pt) => { const w = localToSphere(c, pt[0], pt[1]); return project(w[0], w[1], w[2], {}); };
    const segs = [];
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (sk.plan === 'serpent') {
      const aCol = (op) => agentCss(ag, op * al);
      for (const ln of sk.lines) {
        const q = ln.map(P); if (q.length < 2 || q.some((z) => z.th > tm)) continue;
        // compute smooth screen normals & tapering ribbon half-width
        const nrm = q.map((z, k) => {
          const a = q[Math.max(0, k - 1)], b = q[Math.min(q.length - 1, k + 1)];
          const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
          return [-dy / l, dx / l];
        });
        const hw = (k) => (3.0 * (1 - k / (q.length - 1)) + 0.85) * us;
        // faint dark/paper halo only around the thin ribbon (never a thick sausage)
        ctx.strokeStyle = st.theme ? `rgba(239,231,212,${0.55 * al})` : `rgba(4,6,12,${0.48 * al})`;
        ctx.lineWidth = 4.6 * us;
        ctx.beginPath(); q.forEach((z, k) => (k ? ctx.lineTo(z.x, z.y) : ctx.moveTo(z.x, z.y))); ctx.stroke();
        // outer contour rail: agent's broken stippled burin
        ctx.strokeStyle = aCol(0.92); ctx.lineWidth = 1.05 * us; ctx.setLineDash([2.2, 3.6]);
        ctx.beginPath(); q.forEach((z, k) => { const h = hw(k); const x = z.x + nrm[k][0] * h, y = z.y + nrm[k][1] * h; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
        // inner contour rail: fine continuous engraved line
        ctx.setLineDash([]); ctx.strokeStyle = aCol(0.86); ctx.lineWidth = 0.92 * us;
        ctx.beginPath(); q.forEach((z, k) => { const h = -hw(k); const x = z.x + nrm[k][0] * h, y = z.y + nrm[k][1] * h; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
        // fine copperplate diagonal ticks inside the double line
        ctx.strokeStyle = aCol(0.36); ctx.lineWidth = 0.55 * us; ctx.beginPath();
        let acc = 0;
        for (let k = 1; k < q.length; k++) {
          const dx = q[k].x - q[k - 1].x, dy = q[k].y - q[k - 1].y, seg = Math.hypot(dx, dy);
          if (k % 2 === 1) segs.push([q[k - 1].x, q[k - 1].y, q[k].x, q[k].y]);
          for (let s = acc; s < seg; s += 8.5 * us) {
            const f = s / Math.max(seg, 1e-4);
            const x = q[k - 1].x + dx * f, y = q[k - 1].y + dy * f;
            const h = hw(k - 1 + f) * 0.92;
            ctx.moveTo(x + nrm[k][0] * h, y + nrm[k][1] * h);
            ctx.lineTo(x - nrm[k][0] * h, y - nrm[k][1] * h);
          }
          acc = (acc - seg) % (8.5 * us); if (acc < 0) acc += 8.5 * us;
        }
        ctx.stroke();
      }
      for (const s of sk.stations) {
        const z = P(s); if (z.th > tm) continue;
        const r = 4.6 * us;
        ctx.strokeStyle = agentCss(ag, 0.95 * al); ctx.lineWidth = 1.05 * us;
        ctx.beginPath(); ctx.moveTo(z.x, z.y - r); ctx.lineTo(z.x + r * 0.85, z.y); ctx.lineTo(z.x, z.y + r); ctx.lineTo(z.x - r * 0.85, z.y); ctx.closePath(); ctx.stroke();
      }
    } else {
      // Codex's surveyor's triangulation frame: fine double rule (one solid, one broken burin) trimmed short of station stars
      for (const ln of sk.lines) {
        const q = ln.map(P); if (q.length < 2 || q.some((z) => z.th > tm)) continue;
        const a0 = q[0], b0 = q[1];
        const dx = b0.x - a0.x, dy = b0.y - a0.y, L = Math.hypot(dx, dy);
        if (L < 14) continue;
        const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
        const trim = Math.min(8 * us, L * 0.25);
        const x0 = a0.x + ux * trim, y0 = a0.y + uy * trim, x1 = b0.x - ux * trim, y1 = b0.y - uy * trim;
        segs.push([x0, y0, x1, y1]);
        const off = 1.45 * us;
        ctx.strokeStyle = agentCss(ag, 0.88 * al); ctx.lineWidth = 0.95 * us; ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(x0 + nx * off, y0 + ny * off); ctx.lineTo(x1 + nx * off, y1 + ny * off); ctx.stroke();
        ctx.strokeStyle = agentCss(ag, 0.78 * al); ctx.lineWidth = 0.85 * us; ctx.setLineDash([2.0, 3.6]);
        ctx.beginPath(); ctx.moveTo(x0 - nx * off, y0 - ny * off); ctx.lineTo(x1 - nx * off, y1 - ny * off); ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const s of sk.stations) {
        const z = P(s); if (z.th > tm) continue;
        const r = 4.2 * us, tk = 6.5 * us;
        ctx.strokeStyle = agentCss(ag, 0.92 * al); ctx.lineWidth = 1.0 * us;
        ctx.beginPath(); ctx.moveTo(z.x, z.y - r); ctx.lineTo(z.x + r, z.y); ctx.lineTo(z.x, z.y + r); ctx.lineTo(z.x - r, z.y); ctx.closePath(); ctx.stroke();
        ctx.lineWidth = 0.65 * us; ctx.beginPath();
        ctx.moveTo(z.x - tk, z.y); ctx.lineTo(z.x - r - 1, z.y); ctx.moveTo(z.x + r + 1, z.y); ctx.lineTo(z.x + tk, z.y);
        ctx.moveTo(z.x, z.y - tk); ctx.lineTo(z.x, z.y - r - 1); ctx.moveTo(z.x, z.y + r + 1); ctx.lineTo(z.x, z.y + tk);
        ctx.stroke();
      }
    }
    if (sk.head) {
      const z = P(sk.head);
      if (z.th < tm) {
        const sr = 7.5 * us, sxS = z.x + 15 * us, syS = z.y - 15 * us;
        drawSeal(ag, sxS, syS, sr, al);
        agentSealBoxes.push([sxS - sr - 4, syS - sr - 4, sxS + sr + 4, syS + sr + 4]);
      }
    }
    agentFigSegs.set(c, segs);
    ctx.restore();
  }
}
function drawAgentNotes(cl, tm, occ) {
  const a = arrNow(), us = occ.us;
  for (const nt of a.notes) {
    let x, y;
    if (nt.i >= 0 && sth[nt.i] < tm && epochVis(nt.i)) { x = sx[nt.i]; y = sy[nt.i]; }
    else if (nt.c >= 0) { const q = project(...sky.centre[nt.c], {}); if (q.th > tm) continue; x = q.x; y = q.y; }
    else continue;
    if (x < -50 || x > W + 50 || y < -50 || y > H + 50) continue;
    const fs = 13.5 * us;
    const font = `italic ${fs.toFixed(1)}px "IM Fell English"`, lines = wrapText(nt.text, font, 240 * us), lh = Math.round(17 * us);
    const bw = Math.max(...lines.map((l) => measure(font, l))) + 30 * us, bh = lines.length * lh + 10 * us;
    const offsets = [
      [44, -36 - bh], [-44 - bw, -36 - bh], [44, 30], [-44 - bw, 30],
      [20, -54 - bh], [-bw / 2, -54 - bh], [62, -bh / 2], [-62 - bw, -bh / 2],
    ];
    let bx = null, by = null;
    for (const [ox, oy] of offsets) {
      const cx_ = x + ox, cy_ = y + oy;
      if (cx_ < 10 || cx_ + bw > W - 10 || cy_ < 10 || cy_ + bh > H - 10) continue;
      if (occ.free(cx_ - 5, cy_ - 5, cx_ + bw + 5, cy_ + bh + 5)) { bx = cx_; by = cy_; break; }
    }
    if (bx === null) {
      bx = Math.max(10, Math.min(W - bw - 10, x + 44));
      by = Math.max(10, Math.min(H - bh - 10, y - 36 - bh));
    }
    occ.claim(bx - 5, by - 5, bx + bw + 5, by + bh + 5);
    ctx.save();
    ctx.strokeStyle = agentCss(nt.agent, 0.8); ctx.lineWidth = 0.8; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(x + (bx > x ? 6 : -6), y - 4); ctx.quadraticCurveTo(bx > x ? bx - 10 : bx + bw + 10, by + bh / 2 + 16, bx > x ? bx : bx + bw, by + bh / 2); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = st.theme ? 'rgba(239,231,212,0.88)' : 'rgba(5,7,14,0.82)'; ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = agentCss(nt.agent, 0.58); ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.fillStyle = agentCss(nt.agent, 0.98); ctx.font = font;
    lines.forEach((l, k) => ctx.fillText(l, bx + 24 * us, by + 17 * us + k * lh));
    drawSeal(nt.agent, bx + 11 * us, by + 12 * us, 6 * us);
    ctx.restore();
  }
}
function drawHandChrome(cl, tm, plateR, cx0, cy0, plateA) {
  // In hosted mode (?hosted=1), the shell renders its own "Arranged by X" stamp and "as it was" indicator
  // (Agent rim arc, lettering, and seal are drawn & claimed in occ at Priority 0.5 inside drawOverlay().)
  if (HOSTED) return;
  const a = arrNow(), us = uiScale();
  const lead = a.agents.length ? (a.lead || a.agents[a.agents.length - 1]) : null;
  const activeProp = !st.pristine && hand ? hand.proposal : null;
  const propOnly = Boolean(activeProp && !activeProp.snap.agents.length);
  const keptAgents = activeProp ? activeProp.snap.agents : a.agents;
  if (lead) {
    const font = `italic ${Math.round(14 * us)}px "IM Fell English"`;
    const font2 = `italic ${Math.round(12 * us)}px "IM Fell English"`;
    const s1 = propOnly
      ? `Proposed by ${AGENTS[activeProp.agent].name}`
      : activeProp
        ? `Arranged by ${keptAgents.map((x) => AGENTS[x].name).join(', ')} (+ ${AGENTS[activeProp.agent].short} proposal)`
        : `Arranged by ${a.agents.map((x) => AGENTS[x].name).join(', ')}`;
    const parts = [];
    if (propOnly) {
      parts.push('preview · K keeps · X dismisses');
    } else {
      if (a.order) parts.push(`zodiac by ${a.order.by}`);
      if (a.fold) parts.push(`${a.fold.cs.length} folded, not removed`);
      if (a.weight) parts.push(`${KINDS[a.weight.kind]} weighted`);
      parts.push('U record · E errata');
    }
    const s2 = parts.join(' · ');
    const w = Math.max(measure(font, s1), measure(font2, s2)) + 44 * us;
    const bh = Math.round(46 * us);
    const x = 18, y = H - bh - 16;
    ctx.save();
    ctx.fillStyle = cl.halo + (st.theme ? '0.92)' : '0.86)'); ctx.fillRect(x, y, w, bh);
    ctx.strokeStyle = agentCss(lead, 0.8); ctx.lineWidth = 1;
    if (propOnly) ctx.setLineDash([4, 3]);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, bh - 1);
    ctx.setLineDash([]);
    ctx.strokeRect(x + 3.5, y + 3.5, w - 7, bh - 7);
    drawSeal(lead, x + 20 * us, y + bh * 0.5, 9 * us);
    ctx.fillStyle = agentCss(lead, 1); ctx.font = font; ctx.fillText(s1, x + 36 * us, y + Math.round(21 * us));
    ctx.font = font2; ctx.fillStyle = st.theme ? 'rgba(70,52,34,0.9)' : 'rgba(200,188,160,0.9)'; ctx.fillText(s2, x + 36 * us, y + Math.round(37 * us));
    ctx.restore();
  } else if (st.pristine && hand && hand.log.length) {
    ctx.save(); ctx.font = `italic ${Math.round(14 * us)}px "IM Fell English"`; ctx.fillStyle = st.theme ? 'rgba(70,52,34,0.95)' : 'rgba(220,206,170,0.95)';
    ctx.fillText('Record untouched · U returns arrangement.', 20, H - 28); ctx.restore();
  }
}

// ------------------------------------------------------------------------------------------ the commission line, the errata, the brief
const commission = $('commission'), cmTrigger = $('cm-trigger'), errata = $('errata'), errataStamp = $('errata-stamp'), briefEl = $('brief'), proposalEl = $('proposal');
let cmAgent = 'claude', cmLockedTarget = -1;
function commissionTarget() { return cmLockedTarget >= 0 ? cmLockedTarget : viewCentreCluster(); }
let _cmTargetTxt = '', _cmVis = null, _cmKey = '';
function renderCommission() {
  if (HOSTED) return;
  const c = commissionTarget();
  const txt = (c >= 0 && clusterName[c]) ? clusterName[c] : '—';
  if (txt !== _cmTargetTxt) { _cmTargetTxt = txt; commission.querySelector('#cm-target').textContent = txt; }
  const vis = st.sel >= 0 ? 'hidden' : '';
  if (vis !== _cmVis) { _cmVis = vis; commission.style.visibility = vis; }
  const key = cmAgent + '|' + st.theme;
  if (key !== _cmKey) {
    _cmKey = key;
    commission.querySelectorAll('[data-agent]').forEach((b) => { b.classList.toggle('on', b.dataset.agent === cmAgent); b.style.setProperty('--ag', AGENTS[b.dataset.agent][st.theme ? 'cssChart' : 'css']); });
  }
}
commission.addEventListener('pointerenter', () => { cmLockedTarget = viewCentreCluster(); renderCommission(); });
commission.addEventListener('pointerleave', () => { cmLockedTarget = -1; commission.classList.remove('open'); if (cmTrigger) cmTrigger.setAttribute('aria-expanded', 'false'); });
commission.addEventListener('focusin', () => { if (cmLockedTarget < 0) cmLockedTarget = viewCentreCluster(); renderCommission(); });
commission.addEventListener('focusout', (e) => { if (!commission.contains(e.relatedTarget)) { cmLockedTarget = -1; commission.classList.remove('open'); if (cmTrigger) cmTrigger.setAttribute('aria-expanded', 'false'); } });
commission.addEventListener('click', (e) => {
  if (e.target.closest('.cm-trigger')) {
    cmLockedTarget = viewCentreCluster();
    const open = commission.classList.toggle('open');
    cmTrigger.setAttribute('aria-expanded', String(open));
    renderCommission();
    return;
  }
  const ag = e.target.closest('[data-agent]'); if (ag) { cmAgent = ag.dataset.agent; renderCommission(); return; }
  const rq = e.target.closest('[data-req]'); if (!rq) return;
  noteInput();
  const c = commissionTarget();
  commission.classList.remove('open');
  if (cmTrigger) cmTrigger.setAttribute('aria-expanded', 'false');
  hand.direct(hand.request(cmAgent, rq.dataset.req, c));
});
function toggleErrata(forceOpen = null) {
  if (HOSTED) return;
  const wantOpen = forceOpen != null ? !!forceOpen : (errataMode !== 'open' && errataMode !== 'auto');
  if (wantOpen) {
    if (!hand.log.length && !hand.views.length) { showToast('No errata yet.'); return; }
    errataMode = 'open';
    errata.classList.remove('folded');
  } else {
    errataMode = 'collapsed';
  }
  errataDirty = true;
  renderErrata();
}
errata.addEventListener('pointerenter', () => { errataHover = true; });
errata.addEventListener('pointerleave', () => { errataHover = false; });
if (errataStamp) errataStamp.addEventListener('click', () => toggleErrata(true));
function renderErrata() {
  errataDirty = false;
  if (HOSTED) { errata.hidden = true; if (errataStamp) errataStamp.hidden = true; return; }
  const log = hand.log, a = hand.arr;
  const hasAny = log.length > 0 || hand.views.length > 0;
  if (!hasAny) {
    errata.hidden = true;
    if (errataStamp) errataStamp.hidden = true;
    return;
  }
  const showFull = (errataMode === 'open' || errataMode === 'auto') && !errata.classList.contains('folded');
  errata.hidden = !showFull;
  // Compact one-line stamp when collapsed and an arrangement is active (or has history)
  if (errataStamp) {
    const lead = a.agents.length ? (a.lead || a.agents[a.agents.length - 1]) : null;
    if (!showFull && lead && !st.ambient) {
      let lastRev = -1;
      for (let k = log.length - 1; k >= 0; k--) if (log[k].d.verb === 'revert') { lastRev = k; break; }
      const recent = log.slice(lastRev + 1);
      const nApp = recent.filter((e) => !e.refused).length;
      const nRef = recent.filter((e) => e.refused).length;
      const col = AGENTS[lead][st.theme ? 'cssChart' : 'css'];
      errataStamp.style.setProperty('--ag', col);
      errataStamp.innerHTML = `<span>Errata · ${nApp} ${nApp === 1 ? 'change' : 'changes'}${nRef ? ` · <span class="es-ref">${nRef} refused</span>` : ''}</span><span class="es-k">E</span>`;
      errataStamp.hidden = false;
    } else {
      errataStamp.hidden = true;
    }
  }
  if (errata.hidden) return;
  const items = log.map((e, k) => {
    const ag = AGENTS[e.d.agent] ? e.d.agent : '';
    const col = ag ? AGENTS[ag][st.theme ? 'cssChart' : 'css'] : 'var(--ink2)';
    const cur = hand.cursor === k || (hand.cursor < 0 && k === log.length - 1);
    return `<li data-step="${k}" class="${cur ? 'cur' : ''}${e.refused ? ' refused' : ''}${e.proposal ? ' prop' : ''}" style="--ag:${col}"><span class="no">${k + 1}</span><span class="w">${md(e.words)}${e.refused ? `<em class="rf">Refused: ${esc(e.refused)}</em>` : ''}${e.d.reason ? `<span class="why">${md(e.d.reason)}</span>` : ''}</span></li>`;
  }).join('');
  errata.querySelector('ol').innerHTML = items;
  errata.querySelector('.views').innerHTML = hand.views.length ? 'Kept views: ' + hand.views.map((v, k) => `<button data-view="${k}">${esc(v.name)}</button>`).join(' ') : '';
  errata.querySelector('pre.json').textContent = JSON.stringify(log.map((e) => { const { proposal, ...d } = e.d; return d; }), null, 1);
  $('pristine-btn').classList.toggle('on', st.pristine);
  const ol = errata.querySelector('ol'); ol.scrollTop = ol.scrollHeight;
}
errata.addEventListener('click', (e) => {
  const li = e.target.closest('[data-step]'); if (li) { hand.stepTo(+li.dataset.step); return; }
  const v = e.target.closest('[data-view]'); if (v) { hand.loadView(+v.dataset.view); return; }
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'er-fold') toggleErrata(false);
  else if (b.id === 'step-btn') window.graph.stepBack();
  else if (b.id === 'pristine-btn') togglePristine();
  else if (b.id === 'revert-btn') { window.graph.revert(); }
  else if (b.id === 'keep-btn') { const name = (errata.querySelector('#keep-name').value || '').trim() || `${AGENTS[hand.arr.lead] ? AGENTS[hand.arr.lead].short : 'My'}’s plate`; hand.direct([{ agent: 'owner', verb: 'keep', target: null, params: { name }, reason: 'Kept by the owner.' }]); }
  else if (b.id === 'json-btn') errata.classList.toggle('show-json');
  else if (b.id === 'brief-btn') toggleBrief();
});
function togglePristine(on = !st.pristine) {
  on = !!on;
  if (on === st.pristine) return;
  if (on) {
    const bv = hand ? hand.baseView : null;
    if (bv) pristineSavedView = captureViewState();
    st.pristine = true;
    updateArrangement(0, true);
    if (bv) restoreView(bv, true);
  } else {
    st.pristine = false;
    updateArrangement(0, true);
    if (pristineSavedView) {
      const saved = pristineSavedView;
      pristineSavedView = null;
      restoreView(saved, true);
    }
  }
  errataDirty = true;
}
function toggleBrief(on = briefEl.hidden) { if (HOSTED) return; briefEl.hidden = !on; if (on) briefEl.querySelector('pre').textContent = hand.describe(); }
proposalEl.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.p === 'keep') keepProp(); else dismissProp(); });
function keepProp() { hand.keepProposal(); proposalEl.hidden = true; amb.propAge = 0; errataDirty = true; }
function dismissProp() { hand.dismissProposal(); proposalEl.hidden = true; amb.propAge = 0; errataDirty = true; }
function showProposal(p) {
  if (!p || HOSTED) return;
  const col = AGENTS[p.agent][st.theme ? 'cssChart' : 'css'];
  proposalEl.style.setProperty('--ag', col);
  proposalEl.querySelector('.pa').innerHTML = `<span class="sig">${sigilSVG(p.agent, 30)}</span>${esc(AGENTS[p.agent].name)} proposes`;
  proposalEl.querySelector('.pb').innerHTML = `${md(p.reason)}<span class="pt">Preview on ${esc(clusterName[p.c])} · not yet kept.</span>`;
  proposalEl.hidden = false;
  amb.propAge = 0;
}
came = createCame(g, { wake: () => sched.wake() });
window.graph = {
  ...mine.through(came.door),
  wear: async (composition) => { const worn = await wear(composition); if (sched) sched.wake(); return worn; },
  direct: (list, opts) => {
    const r = mine.direct(list, (sub, o) => {
      const refused = hand.previewRefusals(sub);
      const applied = Math.max(0, sub.length - refused.length);
      hand.direct(sub, o);
      if (o?.instant) updateArrangement(0, true);
      return { ok: refused.length === 0, applied, refused };
    }, opts);
    if (sched) sched.wake();
    return r;
  },
  plan: (agent, request, target) => hand.request(agent, request, target ?? viewCentreCluster()),
  ask: (agent, request, target) => { const r = hand.direct(hand.request(agent, request, target ?? viewCentreCluster())); if (sched) sched.wake(); return r; },
  requests: Object.keys(hand.REQUESTS), verbs: VERBS.map(([verb, kind, does]) => ({ verb, kind, does })),
  describe: () => hand.describe(), log: () => hand.log.map((e) => ({ ...e.d, words: e.words, refused: e.refused })),
  stepTo: (k) => { const r = hand.stepTo(k); if (sched) sched.wake(); return r; },
  stepBack: () => mine.stepBack(() => {
    st.pristine = false; pristineSavedView = null;
    const r = hand.stepBack();
    if (!r.ok) showToast(r.message || 'Nothing to step back.');
    if (sched) sched.wake();
    return r.ok;
  }),
  revert: () => mine.revert(() => { lastRevertAt = performance.now(); hand.revertAll(); if (sched) sched.wake(); }),
  pristine: (on) => mine.untouched(on, (v) => { togglePristine(v); if (sched) sched.wake(); }),
  propose: (agent, target) => { const p = hand.propose(agent, hand.clusterOf(target ?? viewCentreCluster())); showProposal(p); if (sched) sched.wake(); return p; },
  keep: (name) => { const r = hand.direct([{ agent: 'owner', verb: 'keep', target: null, params: { name }, reason: '' }]); if (sched) sched.wake(); return r; },
  pole: () => (sky.pole >= 0 ? sky.g.clusters[sky.pole]?.name || null : null),
  busy: () => hand.busy(),
};
// embed bridge: accept { type: 'graph.direct', list: [...] } from window.parent;
// reply with exact common shape { type: 'graph.directed', ok, applied, refused: [{index, verb, reason}] }.
// If a re-applied list arrives within 1 s of a revert (shell step-back replay), settle at once with no replayed animation.
window.addEventListener('message', async (e) => {
  if (e.source !== window.parent) return;
  const msg = e.data;
  if (!msg || typeof msg !== 'object' || msg.type !== 'graph.direct' || !Array.isArray(msg.list)) return;
  const instant = (performance.now() - lastRevertAt) < 1000;
  const res = await mine.direct(msg.list, (sub) => {
    const refused = hand.previewRefusals(sub);
    const applied = Math.max(0, sub.length - refused.length);
    hand.direct(sub, { instant });
    if (instant) updateArrangement(0, true);
    return { ok: refused.length === 0, applied, refused };
  }, { instant });
  if (sched) sched.wake();
  const reply = { type: 'graph.directed', ok: res.ok, applied: res.applied, refused: res.refused };
  const targetOrigin = e.origin && e.origin !== 'null' ? e.origin : '*';
  try { e.source.postMessage(reply, targetOrigin); } catch (_) {}
});

function nameKey() { const a = arrNow(); return Object.keys(a.names).map((c) => c + a.names[c].name).join(','); }
function nameText(c) { const a = arrNow(); return (a.names[c] ? a.names[c].name : clusterName[c]).toUpperCase(); }
// unasked initiative: in ambient, now and then an agent proposes an arrangement on the constellation in view
const prop = { t: Q.get('propose') === '1' ? -5 : -20, k: 0 };
function ambientProposals(dt) {
  if (!st.ambient || !hand || hand.busy()) return;
  if (hand.proposal) {
    amb.propAge += dt;
    if (amb.propAge > 22) dismissProp();
    return;
  }
  prop.t += dt;
  if (prop.t < 0) return;
  // Wait briefly until ambient is at opera glass (legs) or ready to surface the proposal visibly
  const agent = AGENT_IDS[prop.k++ % 3];
  const ranked = [...Array(C).keys()].filter((x) => x !== sky.pole).sort((a, b) => sky.members[b].length - sky.members[a].length);
  const cands = [];
  const pref = st.focusCluster >= 0 ? st.focusCluster : amb.cur;
  if (pref >= 0 && pref !== sky.pole) cands.push(pref);
  for (let i = 0; i < Math.min(6, ranked.length); i++) { const x = ranked[(prop.k + i) % Math.min(6, ranked.length)]; if (!cands.includes(x)) cands.push(x); }
  let p = null, chosen = -1;
  for (const c of cands) { p = hand.propose(agent, c); if (p) { chosen = c; break; } }
  if (!p) { prop.t = -12; return; }
  prop.t = -42;
  // Always surface the proposal where it can be seen: if at far zoom, glide smoothly into opera glass on the target constellation
  if (wFar > 0.35 || st.focusCluster !== chosen) {
    st.focusCluster = chosen;
    const s = (W * 0.6) / (sky.rho[chosen] * 2.5);
    flyTo(sky.centre[chosen], s, { slow: 1.1, rho: 1.1 });
  }
  showProposal(p);
  caption(`${AGENTS[agent].name.toUpperCase()} PROPOSES`, `${md(p.reason)}<span class="who">preview on ${esc(clusterName[chosen])} · K keeps · X dismisses</span>`);
}
// ?arrange=agent:request:target[,agent:request:target] performs on load (for reproducible captures)
if (Q.get('arrange')) {
  const steps = Q.get('arrange').split(',').map((x) => x.split(':'));
  setTimeout(() => { for (const [ag, rq, tg] of steps) hand.direct(hand.request(ag, rq, tg ? hand.clusterOf(tg) : viewCentreCluster())); if (sched) sched.wake(); }, reduceMotion ? 50 : 2600);
}
window.__atlas = { named: () => ({ books: titles.boxes, folders: folderNames }), river, names: () => namePlan && [...namePlan.plan].map(([c, p]) => clusterName[c] + ":" + (p.skip ? "skip" : "") + (p.cost||0).toFixed(2)).join(" | "), bundles, at: (i) => [Math.round(sx[i]), Math.round(sy[i])], perf: () => { const s = a => { const b = a.slice().sort((x, y) => x - y); return { avg: +(b.reduce((p, x) => p + x, 0) / b.length).toFixed(2), p95: +(b[Math.floor(b.length * 0.95)] || 0).toFixed(2) }; }; return { frame: s(frameMs), cpu: s(workMs), gpu: extTimer ? +gpuMs.toFixed(2) : null, n, E, px: canvas.width + "x" + canvas.height, layoutMs: Math.round(sky.ms) }; }, st, cam, sky, selectNode, flyTo, goCluster, nodeByRef, clusterByName, setAmbient, dbg: () => ({ shown: shown.size, la: labelAlpha.size, zl, wMid, inview: (() => { let k = 0; for (let i = 0; i < n; i++) if (sth[i] < thetaMax() - 0.06 && sx[i] > 0 && sx[i] < W && sy[i] > 0 && sy[i] < H) k++; return k; })(), ev: (() => { let k = 0; for (let i = 0; i < n; i++) if (epochVis(i)) k++; return k; })() }) };
let lastErr = 0, lastCm = 0, lastZoomedCls = null, lastErrataCls = null;
let lastScopeT = 0, lastOffT0 = 0, lastOffT1 = 0, lastFT = 0, lastFcT = 0;
function frame(now, dt, wind) {
  const t0w = performance.now();
  last = now;
  frameMs.push(dt * 1000); if (frameMs.length > 240) frameMs.shift();
  st.time = PINNED_T !== null ? PINNED_T : st.time + dt;
  st.decoTime = PINNED_T !== null ? PINNED_T : st.decoTime + dt * wind;
  st.growT += dt;
  // decoration fades rather than snaps
  st.decoShown += (st.deco - st.decoShown) * (reduceMotion ? 1 : 1 - Math.exp(-dt / 0.25));
  if (Math.abs(st.deco - st.decoShown) < 0.01) st.decoShown = st.deco;
  // epoch: the plate engraves itself year by year on load
  const growEpoch = FIRST_YEAR - 0.8 + (TODAY_EPOCH - FIRST_YEAR + 0.8) * smoother(Math.min(1, st.growT / 2.4));
  const epochT = Math.min(st.epoch, growEpoch);
  st.epochShown += (epochT - st.epochShown) * (reduceMotion ? 1 : 1 - Math.exp(-dt / 0.12));
  if (st.growT < 2.4) st.epochShown = epochT;
  else if (Math.abs(epochT - st.epochShown) < 0.002) st.epochShown = epochT;
  lookBack();
  if (st.growT > 1.2) { const ld = $('loading'); if (!ld.hidden) { ld.classList.add('gone'); if (st.growT > 2.6 || EMBED || reduceMotion) ld.hidden = true; } }

  applyHover();
  keyPan(dt);
  updateAmbient(dt);
  hand.tick(dt);
  updateArrangement(dt);
  // Auto-collapse errata to a one-line stamp ~2.8 s after an arrangement settles
  if (!HOSTED && errataMode === 'auto' && !hand.busy() && !errataHover && !st.ambient) {
    errataIdleT += dt;
    if (errataIdleT > 2.8) { errataMode = 'collapsed'; errataDirty = true; }
  }
  if (toastT > 0) {
    toastT -= dt;
    if (toastT <= 0 && toastEl) toastEl.hidden = true;
  }
  if (errataDirty && now - lastErr > 120) {
    renderErrata(); lastErr = now; uiBoxesDirty = true;
    cachedErrataW = (!HOSTED && !errata.hidden && !errata.classList.contains('folded')) ? errata.offsetWidth : 0;
    if (!briefEl.hidden) briefEl.querySelector('pre').textContent = hand.describe();
  }
  if (now - lastCm > 400 && (now - wheelGesture.lastT) > 350) { renderCommission(); lastCm = now; }
  // the projection: chart ↔ dome, composition offset, the eyepiece
  if (!(cam.fly && cam.fly.turn && cam.fly.k1 != null)) {
    const kT = st.dome ? 1 : 0; cam.k += (kT - cam.k) * (reduceMotion ? 1 : 1 - Math.exp(-dt / 0.45)); if (Math.abs(kT - cam.k) < 1e-4) cam.k = kT;
  }
  updateCamera(dt);
  zl = Math.log2(scale() / scaleFar());
  wFar = 1 - smooth(0.6, 1.8, zl); wNear = smooth(3.2, 4.4, zl); wMid = Math.max(0, 1 - wFar - wNear);
  zoomF = Math.pow(2, 0.36 * Math.max(0, Math.min(zl, 6.5)));
  const scopeT = (!HOSTED && st.sel >= 0 ? 1 : 0) * smooth(2.8, 4.0, zl);
  lastScopeT = scopeT;
  cam.scope += (scopeT - cam.scope) * (reduceMotion ? 1 : 1 - Math.exp(-dt / 0.3));
  if (Math.abs(scopeT - cam.scope) < 1e-3) cam.scope = scopeT;
  const errataOpen = !HOSTED && !errata.hidden && !errata.classList.contains('folded') && !st.ambient;
  if (errataOpen !== lastErrataCls) {
    body.classList.toggle('errata-open', errataOpen);
    lastErrataCls = errataOpen;
    cachedErrataW = errataOpen ? errata.offsetWidth : 0;
    uiBoxesDirty = true;
  }
  const erW = errataOpen ? (cachedErrataW + 24) : 0;
  const offT0 = dissolveA > 0.01 ? cam.off[0] : (
    HOSTED ? st.hostOff[0]
      : st.ambient ? 0.075 * W * wFar * (1 - cam.k)
      : st.sel >= 0 ? -0.2 * W
      : errataOpen ? Math.min(erW * 0.5, W * 0.22) * (1 - cam.k)
      : 0
  );
  const offT1 = dissolveA > 0.01 ? cam.off[1] : (HOSTED ? st.hostOff[1] : 0);
  lastOffT0 = offT0; lastOffT1 = offT1;
  if (!(cam.fly && cam.fly.turn && cam.fly.off1)) {
    const offK = reduceMotion ? 1 : 1 - Math.exp(-dt / 0.35);
    cam.off[0] += (offT0 - cam.off[0]) * offK;
    cam.off[1] += (offT1 - cam.off[1]) * offK;
    if (Math.abs(offT0 - cam.off[0]) < 0.2) cam.off[0] = offT0;
    if (Math.abs(offT1 - cam.off[1]) < 0.2) cam.off[1] = offT1;
  }
  // the sky turns when nobody is touching it (decoration); a held star is tracked (clock drive)
  const idle = st.time - st.lastInput > 3 && !cam.fly && !cam.dragging && st.sel < 0 && !alone() && !pointer.near && !(st.ambient && ACTS[amb.act] === 'dome') && !leafOpen && !reduceMotion && !st.pristine;
  if (idle && st.decoShown > 0.01 && wind > 0 && PINNED_T === null && Q.get('turn') !== '0') {
    const rate = (2 * Math.PI / 3600) * (wFar + 0.12 * (1 - wFar)) * st.decoShown * wind;
    cam.q = qNorm(qMul(qAxis([0, 0, 1], siderealSign * rate * dt), cam.q)); basis();
    st.lst += siderealSign * rate * dt;
  }
  const fT = focusNode() >= 0 || alone() ? 1 : 0; lastFT = fT;
  st.focusOn += (fT - st.focusOn) * (reduceMotion ? 1 : 1 - Math.exp(-dt / 0.15));
  if (Math.abs(fT - st.focusOn) < 0.003) st.focusOn = fT;
  const fcT = st.focusCluster >= 0 ? 1 : 0; lastFcT = fcT;
  st.focusClusterOn += (fcT - st.focusClusterOn) * (reduceMotion ? 1 : 1 - Math.exp(-dt / 0.3));
  if (Math.abs(fcT - st.focusClusterOn) < 0.003) st.focusClusterOn = fcT;
  const zoomedCls = zl > 1.0 || st.sel >= 0 || st.dome;
  if (zoomedCls !== lastZoomedCls) { body.classList.toggle('zoomed', zoomedCls); lastZoomedCls = zoomedCls; uiBoxesDirty = true; }
  updateFocus(dt);
  basis();
  projectAll();
  if (afterwards && !cam.fly) { const free = afterwards; afterwards = null; freed(free); }
  render();
  drawOverlay();
  mine.frame(dt, wind);
  // Cross-dissolve paper swaps: snapshot the outgoing frame right before switching night ↔ chart
  if (pendingTheme !== null && dctx && dissolveEl) {
    dctx.setTransform(1, 0, 0, 1, 0, 0);
    dctx.clearRect(0, 0, dissolveEl.width, dissolveEl.height);
    dctx.drawImage(canvas, 0, 0, dissolveEl.width, dissolveEl.height);
    dctx.drawImage(ink, 0, 0);
    dissolveA = 1;
    dissolveEl.style.opacity = '1';
    applyThemeNow(pendingTheme);
    pendingTheme = null;
  } else if (dissolveA > 0 && dissolveEl) {
    dissolveA = Math.max(0, dissolveA - dt / 0.62);
    dissolveEl.style.opacity = String(smoother(dissolveA));
  }
  if (leafShot) snapField();
  workMs.push(performance.now() - t0w); if (workMs.length > 240) workMs.shift();
  if (st.hud && now - lastHud > 250) { hud.textContent = hudText(); lastHud = now; }
}

function isBusy() {
  if (!reduceMotion && st.growT < 3.45) return true;
  if (Math.abs(st.deco - st.decoShown) > 0.001) return true;
  if (!came?.on && Math.abs(st.epoch - st.epochShown) > 0.002) return true;
  if (cam.fly || cam.dragging || cam.omega || keys.size > 0) return true;
  if (Math.abs(cam.logST - cam.logS) > 1e-4) return true;
  if (Math.abs((st.dome ? 1 : 0) - cam.k) > 1e-4) return true;
  if (Math.abs(lastScopeT - cam.scope) > 1e-3) return true;
  if (HOSTED && (afterwards || Math.abs(st.hostOff[0] - lastOffT0) > 0.2 || Math.abs(st.hostOff[1] - lastOffT1) > 0.2)) return true;
  if (Math.abs(lastOffT0 - cam.off[0]) > 0.2 || Math.abs(lastOffT1 - cam.off[1]) > 0.2) return true;
  if (Math.abs(lastFT - st.focusOn) > 0.003 || Math.abs(lastFcT - st.focusClusterOn) > 0.003) return true;
  if (focusDirty || hoverCand !== st.hover || labelsFading) return true;
  if (st.ambient || meteor.a >= 0) return true;
  if (hand && (hand.busy() || hand.proposal)) return true;
  if (arrEasing || errataDirty || toastT > 0) return true;
  if (!HOSTED && errataMode === 'auto' && !hand.busy() && !errataHover && !st.ambient) return true;
  if (pendingTheme !== null || dissolveA > 0 || leafShot || mine.busy()) return true;
  return false;
}

sched = createRest({
  busy: isBusy,
  hasDecor: () => st.decoShown > 0.01 && PINNED_T === null,
  keepWind: () => st.ambient,
  onResize: resize,
  onShow: () => { uiBoxesDirty = true; },
  travels: () => !!(cam.fly || cam.dragging || (cam.omega && Math.hypot(...cam.omega) * scale() > FAST) || keys.size > 0 || Math.abs(cam.logST - cam.logS) > 0.004 || Math.abs((st.dome ? 1 : 0) - cam.k) > 0.004),
  onGrain: (k) => { grain = k; pixels(); },
});
// ------------------------------------------------------------------------------------------ inside the app (../../hosted.js)
let app = null, hostFree = null;
function edgeArcPts(e, steps = 48) {
  const a = sky.src[e], b = sky.dst[e], P0 = [pos[3 * a], pos[3 * a + 1], pos[3 * a + 2]], P1 = [pos[3 * b], pos[3 * b + 1], pos[3 * b + 2]];
  const om = Math.acos(Math.max(-1, Math.min(1, dot3(P0, P1)))), si = Math.sin(om) || 1e-9, out = [];
  for (let k = 0; k <= steps; k++) { const t = k / steps, w = om < 1e-4 ? P0 : [0, 1, 2].map((d) => (P0[d] * Math.sin((1 - t) * om) + P1[d] * Math.sin(t * om)) / si); out.push(project(w[0], w[1], w[2], {})); }
  return out;
}
function drawChosenLink(cl, tm, us) {
  const e = st.link; if (e < 0 || e >= E || !tieVis(e)) return null;
  const a = sky.src[e], b = sky.dst[e], pts = edgeArcPts(e, 64).filter((p) => p.th < tm - 0.02);
  if (pts.length >= 2) {
    const kn = KINDS[T.edgeKind[e]], pv = T.edgeProvenance[e], cf = T.edgeConfidence[e];
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = cl.halo + '0.88)'; ctx.lineWidth = 5.4 * us;
    ctx.beginPath(); pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    ctx.strokeStyle = kn === 'bridges' ? (st.theme ? '#6c3a8a' : '#cbb8ff') : (cl.star[pv] + '1)'); ctx.lineWidth = (kn === 'contains' || kn === 'bridges' ? 2.4 : 1.9) * us;
    ctx.setLineDash(kn === 'inferred' ? [2 * us, 4 * us] : cf < 0.999 ? [8 * us, 4 * us] : (KIND_DASH[kn] || []).map((v) => v * us));
    ctx.beginPath(); pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke(); ctx.setLineDash([]); ctx.restore();
  }
  for (const i of [a, b]) {
    if (sth[i] >= tm - 0.04) continue;
    const r = Math.max(starR(i, zoomF) + 5.5, 9.5) * us;
    ctx.save(); ctx.strokeStyle = cl.halo + '0.85)'; ctx.lineWidth = 3.4 * us; ctx.beginPath(); ctx.arc(sx[i], sy[i], r, 0, 7); ctx.stroke();
    ctx.strokeStyle = cl.star[provIdx[i]] + '0.96)'; ctx.lineWidth = 1.3 * us; ctx.beginPath(); ctx.arc(sx[i], sy[i], r, 0, 7); ctx.stroke(); ctx.restore();
  }
  return pts;
}
function pickLink(x, y) {
  const tm = thetaMax() - 0.04; let best = -1, bd = 49;
  const test = (e, steps) => {
    const a = sky.src[e], b = sky.dst[e]; if (!epochVis(a) || !epochVis(b) || !tieVis(e) || (sth[a] > tm && sth[b] > tm)) return;
    const pts = edgeArcPts(e, steps);
    for (let k = 1; k < pts.length; k++) if (pts[k - 1].th <= tm && pts[k].th <= tm) { const d2 = ptSegD2(x, y, pts[k - 1].x, pts[k - 1].y, pts[k].x, pts[k].y); if (d2 < bd) { bd = d2; best = e; } }
  };
  if (st.link >= 0) { test(st.link, 48); return best; }
  const f = focusNode(); if (f >= 0) { for (let k = adjO[f]; k < adjO[f + 1]; k++) if (drawnSet.has(adjN[k])) test(adjE[k], 16); return best; }
  if (st.lit) return -1;
  const onS = (i) => sth[i] < tm && sx[i] > -30 && sx[i] < W + 30 && sy[i] > -30 && sy[i] < H + 30;
  const seen = web() * 0.95;
  for (let e = 0; e < E; e++) {
    const fl = sky.edgeFlags[e], con = fl & 1, br = fl & 2, ac = fl & 4, a = sky.src[e], b = sky.dst[e];
    if (!con && !(onS(a) && onS(b))) continue;
    if (br && bridgeAt.get(e) > seen) continue;   // too faint from here to be meant
    if (!con && !br && (zl < 1.5 || (ac && zl < 3.6) || (Math.min(sky.mag[a], sky.mag[b]) >= 3.5 && zl < 3.0))) continue;
    const pad = br ? 80 : 20;
    if (x < Math.min(sx[a], sx[b]) - pad || x > Math.max(sx[a], sx[b]) + pad || y < Math.min(sy[a], sy[b]) - pad || y > Math.max(sy[a], sy[b]) + pad) continue;
    test(e, br ? 24 : 8);
  }
  return best;
}
function bringPoints(pts, free, around = 0.25) {
  hostFree = free; st.dome = false;
  const sum = pts.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]);
  const c = Math.hypot(...sum) > 1e-5 ? norm3(sum) : norm3(cross3(pts[0], Math.abs(pts[0][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const q1 = lookQ(c), R1 = qRot(q1, [1, 0, 0]), U1 = qRot(q1, [0, 1, 0]);
  const pad = Math.min(pts.length > 1 ? 82 : 60, 0.12 * Math.min(free.w, free.h)), hw = Math.max(10, free.w / 2 - pad), hh = Math.max(10, free.h / 2 - pad);
  let s1;
  if (pts.length === 1) s1 = Math.max(scaleFar() * 3.0, Math.min(scaleFar() * 6.5, Math.min(hw, hh) * 2 / ((around || 0.25) * 2.4)));
  else {
    let mx = 0, my = 0;
    for (const p of pts) { const vx = dot3(p, R1), vy = dot3(p, U1), th = Math.acos(Math.max(-1, Math.min(1, dot3(p, c)))), q = Math.hypot(vx, vy); if (q > 1e-9) { mx = Math.max(mx, Math.abs(vx / q * th)); my = Math.max(my, Math.abs(vy / q * th)); } }
    s1 = Math.max(scaleFar() * 0.45, Math.min(scaleFar() * 12, Math.min(mx > 1e-4 ? hw / mx : 1e9, my > 1e-4 ? hh / my : 1e9)));
  }
  st.hostOff = [free.x + free.w / 2 - W / 2, H / 2 - (free.y + free.h / 2)];
  turnTo(q1, s1, 1.0, 0, st.hostOff.slice());
}
// What you have chosen does not stay under the card that tells of it: the sky moves aside, and back when you let go of it.
let aside = null, afterwards = null;   // afterwards: while the view still travels, this waits
function freed(free) {
  hostFree = free;
  const at = (st.link >= 0 ? [sky.src[st.link], sky.dst[st.link]] : [st.sel]).filter((i) => i >= 0 && sth[i] < thetaMax() - 0.05); if (cam.fly) { afterwards = free; return; } if (!at.length) return;
  const [ox, oy] = st.hostOff, room = 46, xs = at.map((i) => sx[i] - cam.off[0] + ox), ys = at.map((i) => sy[i] + cam.off[1] - oy);
  const by = (vs, from, to) => (Math.min(...vs) < from ? from - Math.min(...vs) : Math.max(...vs) > to ? to - Math.max(...vs) : 0);
  if (xs.some((x) => x < 0 || x > W) || ys.some((y) => y < 0 || y > H)) return;   // you have moved it out of sight yourself
  const dx = by(xs, free.x + room, free.x + free.w - room), dy = by(ys, free.y + room, free.y + free.h - room); if (!dx && !dy) return;
  aside = { from: aside && aside.to === st.hostOff ? aside.from : st.hostOff, to: [ox + dx, oy - dy] }; st.hostOff = aside.to;
}
function letBack() { if (aside && aside.to === st.hostOff) st.hostOff = aside.from; aside = null; }
const joinApp = () => mine.join({
  graph: g, sched, pickLink, ink: () => made && [made.letters.ink, made.letters.halo],
  freed,
  below: (px, line = 0) => {
    if (px === footBottom && line === footLine) return;
    footBottom = px; footLine = line; uiBoxesDirty = true; namePlan = null; sched.wake();
  },
  choose: (i) => { if (i < 0) letBack(); st.sel = i; st.focusCluster = i >= 0 ? comm[i] : -1; setFocus(i); },
  chooseLink: (e) => { if (e < 0) letBack(); st.link = e; st.focusCluster = -1; setFocus(-1); },
  light: (set) => { st.lit = set; setFocus(-1); },
  bring: (list, free) => bringPoints(list.map((i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]), free, sky.rho[comm[list[0]]]),
  at(i) { if (i < 0 || i >= n || !epochVis(i)) return null; basis(); const p = project(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2], {}); return p.th < thetaMax() - 0.05 && p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H ? [p.x, p.y] : null; },
  view: () => { if (cam.fly && cam.fly.turn) { const q = cam.fly.q1; return { F: qRot(q, [0, 0, 1]), U: qRot(q, [0, 1, 0]), s: Math.exp(cam.fly.l1), k: cam.fly.k1 ?? cam.k, off: (cam.fly.off1 || cam.off).slice() }; } basis(); return { F: B.F.slice(), U: B.U.slice(), s: scale(), k: cam.k, off: (aside && aside.to === st.hostOff ? aside.from : st.hostOff).slice() }; },
  giveBack: (v) => { hostFree = null; st.dome = v.k > 0.5; st.hostOff = v.off ? v.off.slice() : [0, 0]; turnTo(lookUpQ(v.F, v.U), v.s, 1.0, v.k, st.hostOff.slice()); },
  restore: (v) => {
    hostFree = null; aside = null; afterwards = null; cam.fly = null; cam.anchor = null; cam.omega = null;
    clearHover();
    st.dome = v.k > 0.5; cam.k = v.k || 0;
    st.hostOff = v.off ? v.off.slice() : [0, 0]; cam.off = st.hostOff.slice();
    lastOffT0 = cam.off[0]; lastOffT1 = cam.off[1];
    cam.q = lookUpQ(v.F, v.U); cam.logS = cam.logST = Math.log(v.s);
    basis();
    sched.wake();
  },
  move(dx, dy) { cam.fly = null; cam.anchor = null; basis(); const cx = W / 2 + cam.off[0], cy = H / 2 - cam.off[1]; pin(unproject(cx, cy), cx - dx * W, cy - dy * H); },
  zoom: (times) => zoomBy(Math.log(times)),
  zoomAt: (times, x, y) => { cam.fly = null; basis(); cam.logST = Math.max(Math.log(scaleFar() * (HOSTED ? 0.45 : 0.88)), Math.min(Math.log(scaleFar() * ZMAX), cam.logST + Math.log(times))); cam.anchor = { sx: x, sy: y, w: unproject(x, y) }; },
  atMaxZoom: () => cam.logS >= Math.log(scaleFar() * ZMAX) - 0.08,
  atWhole: () => {
    if (st.dome) return false;
    const s = Math.exp(cam.logST);
    if (s > scaleFar() * 1.04) return false;
    basis();
    if (B.F[2] < 0.985) return false;
    const r = THETA_CHART * s, cx = W / 2 + cam.off[0], cy = H / 2 - cam.off[1];
    return cx - r >= -24 && cx + r <= W + 24 && cy - r >= -24 && cy + r <= H + 24;
  },
  hovered: () => st.hover,
  whole: () => { hostFree = null; st.focusCluster = -1; st.dome = false; st.hostOff = [0, 0]; turnTo(lookQ([0, 0, 1]), scaleFar(), 1.0, 0, [0, 0]); },
});
basis(); projectAll();
mine.place(milkyWay({
  light: () => (made && !made.letters.dark ? made.letters : null),
  sky, project, edge: thetaMax, bring: bringPoints, taken: () => [...titles.boxes, ...uiExclusionBoxes()], stand: (names) => { folderNames = names; }, river,
  view: () => ({ key: [...cam.q.map((v) => v.toFixed(6)), cam.logS.toFixed(4), cam.k.toFixed(3), cam.off[0].toFixed(1), cam.off[1].toFixed(1), st.sky, titles.turn].join(), scale: scale(), zoom: Math.max(1, scale() / scaleFar()) }),
}), { after: canvas, sched });
if (hostGone()) { stopGraph(); return; }
if (HOSTED) app = joinApp();
sched.loop(frame);

// shell control bridge (added for design/shell): { type: 'graph.control', op: 'revert' | 'untouched' | 'stepBack' | 'legend' | 'sleep', on }
// from the parent window -> { type: 'graph.controlled', op, ok }.
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || m.type !== 'graph.control' || window.parent === window || e.source !== window.parent) return;
  let ok = false;
  try {
    if (m.op === 'revert') { lastRevertAt = performance.now(); window.graph.revert(); ok = true; }
    else if (m.op === 'untouched') { window.graph.pristine(!!m.on); ok = true; }
    else if (m.op === 'stepBack') { ok = !!window.graph.stepBack(); }
    else if (m.op === 'legend') { toggleLegend(m.on != null ? !!m.on : !st.legend); if (sched) sched.wake(); ok = true; }
    else if (m.op === 'sleep') { sched.setSleeping(!!m.on); ok = true; }
  } catch (_) { ok = false; }
  try { e.source.postMessage({ type: 'graph.controlled', op: m.op, ok }, '*'); } catch (_) {}
});
})();
