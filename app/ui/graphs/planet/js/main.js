// main.js — Planet: the archive as a world. One continuous descent from orbit (a globe with a lit limb, its continents
// named) through the region (ranges, coasts, routes) to the ground (a leaning landscape where records' own sentences lie
// along the contours). Land is records, height is count, strata are years, routes are real relations over real passes,
// and the sea is where nothing has been written. Three agents survey it; they may arrange, never move or raise.
import { FIRST_YEAR, LAST_YEAR } from '../../years.js';
import { buildWorld, KIND, KIND_NAMES, PROV_NAMES, TYPE_NAMES } from './layout.js';
import { placeOnSphere, setField, analyse, buildRoutes, findSeas, eFast, dot, cross, norm, add, scl, rot, angle, basis, toward, reachOf, Y0 as SY0 } from './sphere.js';
import { createRenderer, RES } from './gl.js';
import { createCamera, D_ORBIT } from './camera.js';
import { createLabels } from './labels.js';
import { fieldBook, quoteFor, lineSample, markSample, PROV_COL, fmtYear } from './text.js';
import { createAgents, AGENTS, agentOf, ARR0, VERBS, REFUSED } from './agents.js';
import { createRest, FAST } from '../../rest.js';
import { createCame, EVER } from '../../came.js';
import { HOSTED } from '../../hosted.js';
import { thread, writeKey } from '../../key.js';
import { fitName, ownName } from '../../title.js';
import { yours } from '../../yours.js';
import { ring } from './yours.js';
import { composeFor, facts, strength, STILL } from '../../composed.js';
import { hostGone, stopGraph } from '../../live.js';

const mine = yours(window.ALEXANDRIA), A = mine.archive;   // the books are the land; your notes are the ring (yours.js)
const Q = new URLSearchParams(location.search);
const REDUCED = (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) || Q.get('reduced') === '1';
const NMAX = 20000;  // the shared corpus generator stops at 20 000 records (design/shared/graph.js)
const nAsked = parseInt(Q.get('n') || '5000', 10) || 5000;
const ZOOMW = { far: 'orbit', mid: 'region', near: 'ground' };
const PARAM = {
  n: Math.max(500, Math.min(NMAX, nAsked)), capped: nAsked > NMAX, seed: parseInt(Q.get('seed') || '1', 10) || 1,
  zoom: ZOOMW[Q.get('zoom')] || Q.get('zoom'), focus: Q.get('focus'), select: Q.get('select'), ambient: Q.get('ambient') === '1',
  hud: Q.get('hud') === '1', decor: Q.get('decor') !== '0', year: Q.get('year') ? +Q.get('year') : null, legend: Q.get('legend') === '1',
  agent: Q.get('agent'), ask: Q.get('ask'), target: Q.get('target'), errata: Q.get('errata') === '1', brief: Q.get('brief') === '1',
  untouched: Q.get('untouched') === '1', propose: Q.get('propose'), spin: Q.get('spin') !== '0', embed: Q.get('embed') === '1', hosted: Q.get('hosted') === '1',
};
PARAM.intro = Q.get('intro') !== '0' && !PARAM.embed && !PARAM.hosted && !REDUCED && !PARAM.zoom && !PARAM.focus && !PARAM.year && !PARAM.select && !PARAM.agent;
if (PARAM.embed) document.body.classList.add('embed');
if (PARAM.hosted) document.body.classList.add('hosted');
const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const PROV_WORD = ['a book', 'your own', 'Claude', 'Codex', 'Antigravity'];
const BONE = [0.955, 0.93, 0.83];
const ROAD = [0.12, 0.15, 0.36];
export const STRATA_HEX = ['#4c2433', '#5d2a32', '#70322f', '#823c2b', '#934828', '#a25627', '#ae6529', '#b9762f', '#c28738', '#c99845', '#cfa857', '#d4b66c', '#d9c383', '#dfcf9b', '#e6dab3', '#ede4cb'];
const hexRGB = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
const Y0 = FIRST_YEAR, Y1 = LAST_YEAR;
const fmt = (n) => Math.round(n).toLocaleString('en-GB').replace(/,/g, ' ');
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const short = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/[\s,·—-]+\S*$/, '') + '…' : s);

// ------------------------------------------------------------------ state
const S = {
  W: innerWidth, H: innerHeight, dpr: Math.min(devicePixelRatio || 1, 2), reduced: REDUCED,
  time: 0, decoTime: 0, decor: PARAM.decor, hud: PARAM.hud, legend: false, ambient: false, untouched: PARAM.untouched,
  hover: -1, hoverMassif: -1, hoverRoute: -1, selected: -1, year: Y1 + 0.999, yearShown: -1,
  keys: new Set(), fly: null, drag: null, spin: null, logD: Math.log(D_ORBIT), tLogD: Math.log(D_ORBIT), anchor: null,
  sun: [0, 0, 1], sunCol: [1, 1, 1], skyCol: [1, 1, 1], dim: 0, levelW: [1, 0, 0, 0], I0: 0.04, hach: 0, shadeZ: 0.03,
  morph: 0, exag: 1, grat: 0, nightLights: 1, lt: { az: 140, alt: 16, warmth: 0.25, season: 0 },
  mood: new Float32Array(4), mood2: new Float32Array(4), wantSheet: false, plateClip: false, portolanInk: false, portolanBorder: false,
  tau: { light: 0.4, morph: 0.5, exag: 0.4, fold: 0.3, grat: 0.3, mood: 0.45 },
  vl: 0, vt: 0, vr: 1, vb: 1, vcx: 0, vcy: 0, vw: 1, vh: 1, uiScale: 1, ownerProjection: null,
  strataCols: new Float32Array(STRATA_HEX.flatMap((h, k) => hexRGB(h).map((v) => v * (k % 2 ? 1.035 : 0.975)))),
  mc: new Float32Array(48 * 4), mr: new Float32Array(48), mf: new Float32Array(48), neigh: new Set(), lit: null, link: -1, mode: 'orbit', free: null,
};
let W, R, L, C, AG, lastT = performance.now(), dirty = true;
let resolveReady;
const bootReady = new Promise((r) => { resolveReady = r; });
const timeline = [];   // [{ at, fn, tag }] on the frame clock
const after = (sec, fn, tag = 'general') => { timeline.push({ at: S.time + Math.max(0, sec), fn, tag }); if (sched) { sched.nudge(); if (sched.isHidden()) queueMicrotask(finishUnseen); } };
// Hidden, no frame is drawn and the frame clock stands still. What an agent was asked to do is then finished at once,
// in its order: nobody is watching the steps, and the answer and Step back must not wait for somebody to come back.
// (Not by timers, which a browser holds back to one a minute in a window out of sight.)
function finishUnseen() {
  if (!sched || !sched.isHidden()) return;
  const step = timeline.filter((t) => t.tag === 'agent').sort((a, b) => a.at - b.at)[0];
  if (!step) return;
  timeline.splice(timeline.indexOf(step), 1);
  step.fn();
  queueMicrotask(finishUnseen);
}

let lastRevertAt = 0;
// postMessage API for embedded iframe shells (strictly { type: 'graph.direct', list: [...] })
window.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object' || msg.type !== 'graph.direct' || !Array.isArray(msg.list)) return;
  if (window.parent !== window) { if (ev.source !== window.parent) return; }
  else if (ev.source !== window) return;
  await bootReady;
  if (!AG) return;
  if (sched) sched.wake();
  const replyTo = ev.source || (window.parent !== window ? window.parent : null);
  try {
    const instant = performance.now() - lastRevertAt <= 1000;
    const res = await mine.direct(msg.list, (sub) => AG.direct(sub, { instant }), { instant });
    if (replyTo && typeof replyTo.postMessage === 'function') replyTo.postMessage({ type: 'graph.directed', ok: res.ok, applied: res.applied, refused: res.refused }, '*');
  } catch (err) {
    if (replyTo && typeof replyTo.postMessage === 'function') replyTo.postMessage({ type: 'graph.directed', ok: false, applied: 0, refused: [{ index: 0, verb: String(msg.list[0]?.verb || ''), reason: String(err.message || 'Directive failed.') }] }, '*');
  }
});

/* What an agent composed (../../composed.js), worn instead of the atlas. */
let wears = 0, tieMade = null;
async function wear(composition) {
  const c = composition && composeFor('planet', composition);
  const truths = c && facts(A.makeGraph({ nodes: PARAM.n, seed: PARAM.seed }), A.works, { kept: c.groups });
  W.nwPlain ??= W.nw.slice();
  const rise = c?.parts.thing; const nw = W.nwPlain.map((v, i) => v * (rise ? Math.min(4, Math.max(0.02, rise.value('rise', truths.of(i)) || 0)) : 1));
  const code = (v) => v.map((x) => { const y = Math.min(1, x); return y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055; });
  const under = c && c.parts.sea.value('colour', { x: 0, y: 0, time: STILL, gx: 0.3, gy: 0.3, gz: 0.6, rim: 0.2, sun: 0.6, day: 1, border: 0, depth: 0.7, coast: 0 });
  if (!await R.wear(c, truths)) return false;
  if (nw.some((v, i) => Math.abs(v - W.nw[i]) > 1e-4)) { W.nw.set(nw); R.weigh(W.nw); whole = null; R.at = EVER; setField(W, R.splat(Y1 + 0.999, true), RES.READ); analyse(W); R.setStrata(W); buildRoutes(W); findSeas(W); prepareYears(); R.at = came.on ? NaN : EVER; }
  if (R.made) { R.made.n = ++wears; W.top = Math.max(W.seaLevel + 0.05, ...W.heads.filter((h) => h.top).map((h) => eFast(W, h.top))); }
  const ties = c?.parts.ties, most = Math.max(1, ...W.routes.map((r) => r.count));
  const road = (r) => { const at = { strength: strength(r.count, most), agent: +(2 * (r.provs[2] + r.provs[3] + r.provs[4]) > r.count) }; return { colour: code(ties?.value('colour', at) || [0.75, 0.72, 0.66]), seen: ties?.value('seen', at) ?? 0.8 }; };
  const roads = new Map(), roadOf = (r) => roads.get(r) || roads.set(r, road(r)).get(r);
  tieMade = c && { road: roadOf, halo: code((under || [0, 0, 0]).map((v) => v * 0.6)) };
  S.oneInk = !!c; dirty = true; sched.wake(); return true;
}

// ------------------------------------------------------------------ looking back (../../came.js)
let came = null, whole = null, names = null, landAt = 0;   // whole, names: the land as it is now and where its names stand; landAt: when what stands on it was last set down on it
/** The land of that day rises or sinks at once. What stands on it is set down on it when it rests. */
function lookBack() {
  if (R.at !== came.at) {
    R.at = came.at; landAt = S.time; dirty = true;
    R.splat(S.year, false);
  } else if (landAt && S.time - landAt > 0.25) { landAt = 0; setDown(); dirty = true; }
}
function setDown() {
  whole ??= { fld: W.fld, er: W.er, heads: W.heads.map((h) => h.e), roads: W.routes.map((r) => [r.pe, r.pass?.e]) };
  const now = !came.on;
  if (now) W.fld = whole.fld; else setField(W, R.splat(S.year, true), RES.READ);
  W.er = now ? whole.er : Float32Array.from(whole.er, (e, i) => Math.min(e, eFast(W, W.dir(i))));
  W.heads.forEach((h, k) => { h.e = now ? whole.heads[k] : eFast(W, h.top); });
  W.routes.forEach((r, k) => { const [pe, pass] = whole.roads[k]; r.pe = now ? pe : r.pts.map((d) => eFast(W, d)); if (r.pass) r.pass.e = now ? pass : eFast(W, r.pass.d); r.p3key = null; });
  if (now) { whole = null; if (names) L.putBack(names); names = null; }
}

// ------------------------------------------------------------------ boot
async function boot() {
  if (hostGone()) { stopGraph(); return; }
  const letters = Promise.all(['600 20px "Cormorant Garamond"', '700 20px "Cormorant Garamond"', '400 14px "EB Garamond"', 'italic 400 14px "EB Garamond"', '400 11px "IBM Plex Mono"', '500 12px "EB Garamond"'].map((f) => document.fonts.load(f))).catch(() => {});   // local fonts; without them it goes on
  $('#load-n').textContent = 'your archive’s';
  if (!HOSTED) await new Promise((r) => setTimeout(r, 30));   // the words above are seen first
  if (hostGone()) { stopGraph(); return; }
  const tb = performance.now();
  W = buildWorld(A, { n: PARAM.n, seed: PARAM.seed });
  placeOnSphere(W);
  R = await createRenderer();
  if (hostGone()) { stopGraph(); return; }
  if (!R) { $('#nogl').hidden = false; $('#loading').classList.add('gone'); return; }
  R.upload(W);
  let t0 = performance.now();
  const field = R.splat(Y1 + 0.999, true);
  W.timings.splat = +(performance.now() - t0).toFixed(1);
  setField(W, field, RES.READ);
  analyse(W);
  R.setStrata(W);
  buildRoutes(W);
  t0 = performance.now(); findSeas(W); W.timings.seas = +(performance.now() - t0).toFixed(1);
  prepareYears();
  for (let c = 0; c < W.C && c < 48; c++) { const d = W.M[c]; S.mc.set([d[0], d[1], d[2], W.rho[c] * 1.15], c * 4); S.mr[c] = reachOf(W.rho[c] * 1.15); }
  { const { ndir, NN } = W.cgrid; let land = 0; for (let q = 0; q < NN; q++) if (eFast(W, [ndir[3 * q], ndir[3 * q + 1], ndir[3 * q + 2]]) >= W.seaLevel) land++; W.landShare = land / NN; }
  S.hasRing = mine.count > 0;
  C = createCamera(S, W);
  resize();
  await letters;
  if (hostGone()) { stopGraph(); return; }
  L = createLabels($('#labels'), S); L.reserve('caption', $('#caption')); L.reserve('cartouche', $('#cartouche')); L.reserve('vscale', $('#vscale'));
  came = createCame(W.g, sched);
  came.onChange((what) => { if (what === 'things') { R.comes(came.things); R.at = NaN; } else if (came.on) names ??= L.places(); });
  AG = createAgents(agentCtx());
  AG.on(onArrangement);
  resolveReady();
  $('#btn-agent').addEventListener('click', () => { userInput(); toggleLeaf('commission'); });
  $('#btn-legend').addEventListener('click', () => { userInput(); toggleLeaf('legend'); });
  window.graph = {
    wear, ...mine.through(came.door),
    direct: (list) => { if (!PARAM.errata && $('#errata').classList.contains('on')) toggleLeaf('errata', false); sched.wake(); const instant = performance.now() - lastRevertAt <= 1000; return mine.direct(list, (sub) => AG.direct(sub, { instant }), { instant }); },
    compose: (ask, agent, target) => AG.compose(ask, agent, target ? parseTarget(target) : undefined),
    brief: () => AG.brief(), verbs: VERBS, refused: REFUSED,
    log: () => AG.G.log.map((e) => ({ ...e.d, ok: e.ok, reason: e.why, why: e.why, said: e.say })),
    stepBack: () => { sched.wake(); return mine.stepBack(() => !!AG.stepBack()); },
    revert: () => { lastRevertAt = performance.now(); mine.revert(() => AG.revertAll()); sched.wake(); },
    untouched: (on) => { sched.wake(); return mine.untouched(on ?? !S.untouched, (v) => setUntouched(v)); },
  };
  window.__planet = { W, S, R, C, AG, get L() { return L; }, pickAt: (x, y) => pickAt(x, y), recP: (i) => recP(i), timings: W.timings, buildMs: performance.now() - tb };
  console.log(`[planet] n=${W.N} edges=${W.E} massifs=${W.C} summits=${W.heads.length} routes=${W.routes.length} seas=${W.seas.length} land=${(W.landShare * 100).toFixed(0)}% build ${(performance.now() - tb).toFixed(0)} ms`, JSON.stringify(W.timings));
  mine.place(ring({ S, C, reduced: REDUCED, names: () => L.knockoutBoxes(), foot: appFoot }), { after: canvas, sched });
  if (HOSTED) app = joinApp();
  writeChrome(); buildLegend(); buildColumn();
  home(true);
  if (PARAM.year) S.year = Math.max(Y0, Math.min(Y1 + 0.999, PARAM.year + 0.999));
  if (PARAM.intro) { S.introAt = 0; S.year = Y0 - 1; }
  if (S.year < Y1 + 0.99) R.splat(S.year, false);
  S.yearShown = S.year;
  if (PARAM.zoom || PARAM.focus || PARAM.select) applyViewParams();
  if (PARAM.capped) flash(`You asked for ${fmt(nAsked)} records; the shared corpus stops at ${fmt(NMAX)}; this world shows ${fmt(W.N)}.`, 9);
  if (PARAM.agent && PARAM.ask) after(0.2, () => AG.direct(AG.compose(PARAM.ask, PARAM.agent, PARAM.target ? parseTarget(PARAM.target) : undefined)));
  if (PARAM.untouched) setUntouched(true);
  if (PARAM.errata) setTimeout(() => { toggleLeaf('errata', true); sched.nudge(); }, 50);
  if (PARAM.brief) setTimeout(() => { toggleLeaf('brief', true); sched.nudge(); }, 50);
  if (PARAM.legend) setTimeout(() => { toggleLeaf('legend', true); sched.nudge(); }, 50);
  if (PARAM.propose) { const [ag, ask] = PARAM.propose.split(':'); after(0.3, () => proposeNow(ag, ask || 'waters')); }
  if (PARAM.ambient) startAmbient();
  $('#loading').classList.add('gone'); setTimeout(() => $('#loading').remove(), 600);
  sched.loop(frame);
}
function parseTarget(s) { if (typeof s !== 'string') return s; const i = W.g.nodes.findIndex((n) => n.id === s || n.ref === s); if (i >= 0) return { record: i }; return { massif: s }; }

// ------------------------------------------------------------------ years
function prepareYears() {
  const ySlot = (yr) => Math.max(0, Math.min(15, yr - Y0)) + 1;
  for (const h of W.heads) { h.byYear = new Uint32Array(17); for (const i of h.members) h.byYear[ySlot(W.year[i])]++; for (let k = 1; k < 17; k++) h.byYear[k] += h.byYear[k - 1]; }
  W.massifYear = W.massifs.map(() => new Uint32Array(17));
  const inMassif = W.massifs.map(() => []);
  for (let i = 0; i < W.N; i++) { W.massifYear[W.cl[i]][ySlot(W.year[i])]++; inMassif[W.cl[i]].push(i); }
  for (const h of W.heads) h.times = () => came.list(h.members);
  for (const m of W.massifs) { m.byYear = W.massifYear[m.c]; m.times = () => came.list(inMassif[m.c]); }
  for (const r of W.routes) r.times = () => came.tieList(r.edges);
  for (const a of W.massifYear) for (let k = 1; k < 17; k++) a[k] += a[k - 1];
  for (const r of W.routes) { r.byYear = new Uint32Array(17); for (const e of r.edges) r.byYear[ySlot(Math.max(W.year[W.src[e]], W.year[W.dst[e]]))]++; for (let k = 1; k < 17; k++) r.byYear[k] += r.byYear[k - 1]; r.pe = r.pts.map((d) => eFast(W, d)); }
  W.yearTotals = new Uint32Array(17); for (let i = 0; i < W.N; i++) W.yearTotals[ySlot(W.year[i])]++; for (let k = 1; k < 17; k++) W.yearTotals[k] += W.yearTotals[k - 1];
  W.massifRel = W.massifs.map(() => ({ within: 0, out: 0 }));
  for (let e = 0; e < W.E; e++) { const a = W.cl[W.src[e]], b = W.cl[W.dst[e]]; if (a === b) W.massifRel[a].within++; else { W.massifRel[a].out++; W.massifRel[b].out++; } }
  for (const m of W.massifs) m.e = m.top.e;
}
/** How many are there by now of a summit, a massif or a road: on the day looked back to (../../came.js), else by the year. */
function manyOf(x) {
  if (!came?.on) return x.byYear[yIdx()];
  if (x.cameOf !== came.version) { x.cameOf = came.version; x.came = x.times(); }
  return came.upTo(x.came);
}
const yIdx = () => Math.max(0, Math.min(16, Math.floor(S.year) - Y0 + 1));

// ------------------------------------------------------------------ the sheet and the eye
const MARGIN = (PARAM.embed || PARAM.hosted) ? { l: 0, t: 0, r: 0, b: 0 } : { l: 24, t: 46, r: 78, b: 24 };
let grain = 1;   // fewer pixels while it moves, where a computer needs that (../../pace.js)
function pixels() {
  S.dpr = (R && R.isSoftware ? 1 : Math.min(devicePixelRatio || 1, 2)) * grain; if (R) R.light = grain < 1;
  canvas.width = Math.round(S.W * S.dpr); canvas.height = Math.round(S.H * S.dpr);
}
function resize() {
  if (innerWidth <= 0 || innerHeight <= 0) { S.unsized = true; return; }
  S.W = innerWidth; S.H = innerHeight; pixels();
  canvas.style.width = S.W + 'px'; canvas.style.height = S.H + 'px';
  S.vl = MARGIN.l; S.vt = MARGIN.t; S.vr = S.W - MARGIN.r; S.vb = S.H - MARGIN.b;
  S.vw = S.vr - S.vl; S.vh = S.vb - S.vt; S.vcx = (S.vl + S.vr) / 2; S.vcy = (S.vt + S.vb) / 2;
  S.uiScale = Math.max(1, Math.min(1.42, S.vh / 960));
  const st = document.documentElement.style;
  st.setProperty('--ml', MARGIN.l + 'px'); st.setProperty('--mt', MARGIN.t + 'px'); st.setProperty('--mr', MARGIN.r + 'px'); st.setProperty('--mb', MARGIN.b + 'px');
  st.setProperty('--ls', S.uiScale.toFixed(3));
  dirty = true;
  labelSettled = false;
  S.forceLabel = Math.max(S.forceLabel || 0, 2);
  if (S.unsized) { S.unsized = false; home(true); if (PARAM.zoom || PARAM.focus || PARAM.select) applyViewParams(); }   // it began without a window to fit
}
const north = (T) => { let n = add([0, 0, 1], T, -T[2]); if (Math.hypot(...n) < 1e-3) n = add([1, 0, 0], T, -T[0]); return norm(n); };
// the presented hemisphere: centred on the land's own weight, north up
function homeT() {
  let T;
  if (!W.massifs.length) {
    T = [1, 0, 0];
  } else {
    let c = [0, 0, 0];
    for (const m of W.massifs) c = add(c, m.dir, Math.sqrt(Math.max(1, m.count)));
    T = Math.hypot(c[0], c[1], c[2]) > 1e-4 ? norm(c) : W.massifs[0].dir.slice();
    // tip it a little so the limb and the terminator both show
    T = norm(add(T, north(T), -0.10));
  }
  return T;
}
function home(instant) {
  const T = homeT();
  const dOrb = C.orbitD();
  if (instant) { C.T = T; C.N = north(T); C.D = dOrb; S.logD = S.tLogD = Math.log(dOrb); C.update(0); dirty = true; }
  else flyTo(T, dOrb, north(T));
}
const Dfor = (kind, c) => {
  if (typeof kind === 'number') return kind;
  if (kind === 'orbit') return C.orbitD();
  if (kind === 'plate') return C.plateD();
  if (kind === 'sheet') return C.sheetD();
  if (kind === 'ground') return Math.max(C.Dmin * 1.15, 0.078);
  if (kind === 'region') return c >= 0 ? Math.max(0.18, Math.min(1.1, W.rho[c] * 2.8)) : 0.34;
  return C.D;
};
// solve for (T, N, D) so the entire continent (its actual shoreline hull + summit) fits inside the sheet with a margin
function frameMassif(c, headingN) {
  const m = W.massifs[c];
  const pts = (m.hull && m.hull.length >= 4 ? m.hull : [m.dir, m.top.top]).slice();
  let cx = 0, cy = 0, cz = 0;
  for (const d of pts) { cx += d[0]; cy += d[1]; cz += d[2]; }
  let T1 = norm([cx, cy, cz]);
  if (!isFinite(T1[0])) T1 = m.dir.slice();
  let N1 = headingN ? norm(add(headingN, T1, -dot(headingN, T1))) : north(T1);
  if (!isFinite(N1[0]) || Math.hypot(...N1) < 0.5) N1 = north(T1);
  let D1 = Math.max(0.16, Math.min(1.2, m.rho * 3.1));
  const saved = { T: C.T.slice(), N: C.N.slice(), D: C.D, rT: C.rT, ok: C.ok };
  const padX = Math.max(20, S.vw * 0.065), padY = Math.max(20, S.vh * 0.075);
  const aw = Math.max(80, S.vw - 2 * padX), ah = Math.max(80, S.vh - 2 * padY);
  for (let it = 0; it < 6; it++) {
    C.T = T1; C.N = N1; C.D = D1; C.ok = false; C.update(0);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const d of pts) {
      const p = C.project(C.place(d, C.radius(W.seaLevel)));
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    }
    const tp = C.project(C.place(m.top.top, C.radius(m.top.e)));
    if (tp[0] < minX) minX = tp[0]; if (tp[0] > maxX) maxX = tp[0];
    if (tp[1] < minY) minY = tp[1]; if (tp[1] > maxY) maxY = tp[1];
    const spanX = Math.max(10, maxX - minX), spanY = Math.max(10, maxY - minY);
    const cxErr = (minX + maxX) * 0.5 - S.vcx, cyErr = (minY + maxY) * 0.5 - S.vcy;
    const sRad = C.dist / C.fpx;
    const E1 = cross(N1, T1);
    T1 = norm(add(add(T1, E1, cxErr * sRad * 0.85), N1, -cyErr * sRad * 0.85));
    N1 = norm(add(N1, T1, -dot(N1, T1)));
    const scale = Math.max(spanX / aw, spanY / ah);
    D1 = Math.max(0.18, Math.min(1.26, D1 * Math.pow(scale, 0.85)));
  }
  C.T = saved.T; C.N = saved.N; C.D = saved.D; C.rT = saved.rT; C.ok = saved.ok; C.update(0);
  return { T: T1, N: N1, D: D1 };
}
function flyTo(T1, D1, N1, o = {}) {
  const T0 = C.T.slice(), N0 = C.N.slice(), D0 = C.D;
  C.Dmax = C.maxD();
  D1 = Math.max(C.Dmin, Math.min(C.Dmax, D1));
  const th = angle(T0, T1); let axis = cross(T0, T1); const al = Math.hypot(...axis); axis = al > 1e-9 ? scl(axis, 1 / al) : C.E1;
  const Nt = rot(N0, axis, th);
  const N1f = N1 ? norm(add(N1, T1, -dot(N1, T1))) : Nt;
  const psi = Math.atan2(dot(cross(Nt, N1f), T1), dot(Nt, N1f));
  const path = vanWijk({ x: 0, y: 0, w: D0 * 1.1 }, { x: th, y: 0, w: D1 * 1.1 }, o.rho || 1.3);
  const T = REDUCED ? 0 : (o.T || Math.max(0.9, Math.min(5, path.length * 0.62 * (o.slow || 1))));
  S.fly = { path, t: 0, T, T0, N0, T1: T1.slice(), N1: N1f.slice(), D1, axis, th, psi, done: o.done }; S.spin = null; S.anchor = null;
  return T;
}
function vanWijk(a, b, rho) {
  const rho2 = rho * rho, rho4 = rho2 * rho2, dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  if (d2 < 1e-12) { const S0 = Math.log(b.w / a.w) / rho; return { length: Math.abs(S0), at: (t) => ({ x: a.x, y: a.y, w: a.w * Math.exp(rho * t * S0) }) }; }
  const d1 = Math.sqrt(d2), b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), S0 = (r1 - r0) / rho;
  return { length: Math.abs(S0), at: (t) => { const s = t * S0, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; } };
}
function updateCamera(dt, dtWall = dt) {
  if (S.fly) {
    const f = S.fly; f.t = f.T <= 0 ? 1 : Math.min(1, f.t + dtWall / f.T); const t = f.t, e = t * t * t * (t * (6 * t - 15) + 10);
    if (f.t >= 1) {
      C.T = f.T1.slice(); C.N = f.N1.slice(); C.D = f.D1;
      S.logD = S.tLogD = Math.log(C.D);
      S.fly = null; f.done && f.done();
    } else {
      const p = f.path.at(e); const a = Math.max(0, Math.min(f.th, p.x));
      C.T = rot(f.T0, f.axis, a); C.N = rot(rot(f.N0, f.axis, a), C.T, f.psi * e); C.D = p.w / 1.1;
      S.logD = S.tLogD = Math.log(C.D);
    }
    dirty = true; C.update(dtWall); return;
  }
  const k = REDUCED ? 1 : 1 - Math.exp(-dtWall / 0.11);
  if (Math.abs(S.tLogD - S.logD) > 1e-5) {
    S.logD += (S.tLogD - S.logD) * k; C.D = Math.exp(S.logD); dirty = true;
    if (S.anchor) { C.update(0); const d2 = C.toGround(S.anchor.sx, S.anchor.sy, true); if (d2) C.turnTo(d2, S.anchor.d); }
  } else { S.logD = S.tLogD; S.anchor = null; }
  if (S.spin && !S.drag) { const s = S.spin; C.turn(s.axis, s.w * dtWall); s.w *= Math.exp(-dtWall / 0.45); dirty = true; if (Math.abs(s.w) < 1e-4) S.spin = null; }
  let kx = 0, ky = 0; if (S.keys.has('ArrowLeft')) kx--; if (S.keys.has('ArrowRight')) kx++; if (S.keys.has('ArrowUp')) ky++; if (S.keys.has('ArrowDown')) ky--;
  if (kx || ky) { const v = C.D * 0.9 * dt; C.turn(C.N, kx * v); C.turn(cross(C.N, C.T), -ky * v); dirty = true; }
  // never rest on completely empty open sea at region/ground zoom: gently ease toward the nearest massif's shore
  if (!S.drag && !S.fly && !S.ambient && (!S.spin || Math.abs(S.spin.w) < 0.06) && Math.abs(S.tLogD - S.logD) < 0.008 && C.D < 1.45 && S.morph < 0.5) {
    const va = Math.min(1.1, C.D * 0.65);
    let anyLand = eFast(W, C.T) >= W.seaLevel * 0.9;
    let nearM = W.massifs[0], nearA = Infinity;
    for (const m of W.massifs) {
      const a = angle(C.T, m.dir) - m.rho;
      if (a < nearA) { nearA = a; nearM = m; }
      if (a < va) anyLand = true;
    }
    if (!anyLand && nearM) {
      const step = Math.min(0.08, Math.max(0.004, nearA * (1 - Math.exp(-dtWall * 2.4))));
      const ax = cross(C.T, nearM.dir); const al = Math.hypot(...ax);
      if (al > 1e-6) { C.turn(scl(ax, 1 / al), step); dirty = true; }
    }
  }
  C.update(dtWall);
}

// ------------------------------------------------------------------ input: free rotation with inertia; the wheel descends toward the ground under the pointer
let wheelLastT = 0, wheelFast = false, wheelBurst = 0, wheelGestureStartD = D_ORBIT;
function nearestMassifTo(d) {
  if (!W.massifs.length) return null;
  let bm = W.massifs[0], ba = Infinity;
  for (const m of W.massifs) { const a = angle(d, m.dir) - m.rho * 0.55; if (a < ba) { ba = a; bm = m; } }
  return bm;
}
function regionFloorFor(d) {
  const bm = nearestMassifTo(d || C.T);
  if (!bm) return 0.8;
  return Math.max(0.66, Math.min(0.96, bm.rho * 2.95));
}
function steerAnchorToLand(d, targetD, holdRegion) {
  if (targetD > 1.25) return d;
  const bm = nearestMassifTo(d || C.T);
  if (!bm) return d;
  if (!d) return bm.dir;
  const e0 = eFast(W, d);
  // if zooming into open sea or a sparse low flank, steer smoothly toward the nearest massif/summit so the view always frames named features
  if (e0 < W.seaLevel * 1.15) return norm(add(scl(d, 0.25), bm.dir, 0.75));
  if (holdRegion && e0 < 0.68) return norm(add(scl(d, 0.30), bm.dir, 0.70));
  if (!holdRegion && targetD < 0.36 && e0 < 0.48) {
    let bh = null, ba = 0.28;
    for (const h of W.heads) { if (!h.peak) continue; const a = angle(d, h.top); if (a < ba) { ba = a; bh = h; } }
    if (bh) return norm(add(scl(d, 0.35), bh.top, 0.65));
  }
  return d;
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!e.ctrlKey && (e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15)) return;
  userInput(); S.fly = null;
  setHover({}); S.hoverDirty = false;
  const now = performance.now();
  const dtW = now - wheelLastT; wheelLastT = now;
  if (dtW > 320) { wheelGestureStartD = C.D; wheelBurst = 0; wheelFast = false; }
  const raw = Math.max(-220, Math.min(220, e.deltaY));
  wheelBurst += Math.abs(raw);
  if (dtW < 220 && (Math.abs(e.deltaY) >= 180 || wheelBurst > 300)) wheelFast = true;
  const cap = e.ctrlKey ? 0.12 : 0.35;
  const dz = Math.max(-cap, Math.min(cap, -raw * (e.deltaMode === 1 ? 0.045 : e.ctrlKey ? 0.009 : 0.00145)));
  const rawD = C.toGround(e.clientX, e.clientY, true);
  S.tLogD = Math.max(Math.log(C.Dmin), Math.min(Math.log(C.Dmax), S.tLogD - dz));
  const d = (!e.ctrlKey && dz > 0) ? steerAnchorToLand(rawD, Math.exp(S.tLogD), false) : rawD;
  S.anchor = d ? { sx: e.clientX, sy: e.clientY, d } : null;
}, { passive: false });
let downAt = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button) return;   // the first button takes hold, and no other
  userInput(); S.fly = null; S.spin = null; setHover({}); S.hoverDirty = false;
  downAt = { x: e.clientX, y: e.clientY, moved: false };
  const d = C.toGround(e.clientX, e.clientY, true);
  S.drag = { d, last: [e.clientX, e.clientY], w: 0, axis: [0, 0, 1] };
  canvas.setPointerCapture(e.pointerId); canvas.classList.add('grab');
});
canvas.addEventListener('pointermove', (e) => {
  userInput(e); S.mx = e.clientX; S.my = e.clientY;
  if (S.drag && !(e.buttons & 1)) letGo();   // it was let go of where nobody could tell us
  if (!S.drag) { S.hoverDirty = true; return; }
  if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) downAt.moved = true;
  if (downAt && !downAt.moved) return;
  const g = S.drag; const dt = Math.max(1 / 240, S.frameDt || 1 / 60);
  let d1 = g.d ? C.toGround(e.clientX, e.clientY, true) : null;
  let axis, a;
  if (g.d && d1) {
    // the ground taken hold of stays under the pointer
    axis = cross(d1, g.d); const l = Math.hypot(...axis); a = Math.atan2(l, dot(d1, g.d)); if (l < 1e-12) return; axis = scl(axis, 1 / l);
    a = Math.min(a, Math.max(0.02, C.D * 0.8));
  } else {
    // off the limb: turn the world by the pointer's movement
    const dx = e.clientX - g.last[0], dy = e.clientY - g.last[1]; const s = C.D / C.fpx * 1.2;
    const v = add(scl(C.R, -dx * s), C.U, dy * s); const l = Math.hypot(...v); if (l < 1e-12) return;
    axis = norm(cross(v, C.T)); a = -l;
  }
  C.turn(axis, a); C.update(0);
  g.last = [e.clientX, e.clientY];
  g.w = g.w * 0.65 + (a / dt) * 0.35; g.axis = axis; g.lastT = performance.now(); dirty = true;
});
canvas.addEventListener('pointerup', (e) => {
  if (e.button) return;
  const g = S.drag; S.drag = null; canvas.classList.remove('grab');
  if (g && downAt?.moved && performance.now() - (g.lastT || 0) < 80 && Math.abs(g.w) > 1e-3) S.spin = { axis: g.axis, w: Math.max(-6, Math.min(6, g.w)) };
  if (downAt && !downAt.moved) { S.spin = null; clickAt(e.clientX, e.clientY); }
  downAt = null;
});
// A drag that is taken away (another window comes to the front, the system wants the finger) ends where it is.
const letGo = () => { S.drag = S.spin = null; downAt = null; S.keys.clear(); canvas.classList.remove('grab'); };
canvas.addEventListener('pointercancel', letGo);
addEventListener('blur', letGo);
canvas.addEventListener('contextmenu', (e) => {
  if (!app) return;
  e.preventDefault();
  const tgt = resolveTarget(e.clientX, e.clientY);
  if (tgt.own) mine.inspect(e.clientX, e.clientY);
  else if (tgt.book !== undefined) app.inspect(tgt.book, e.clientX, e.clientY);
  else if (tgt.node !== undefined) app.inspect(tgt.node, e.clientX, e.clientY);
  else app.inspect(-1, e.clientX, e.clientY);
});
canvas.addEventListener('dblclick', (e) => {
  if (!app) return;
  const tgt = resolveTarget(e.clientX, e.clientY);
  if (tgt.own) mine.opened(e.clientX, e.clientY);
  else if (tgt.book !== undefined) app.doublePressed(tgt.book, e.clientX, e.clientY, { size: tgt.size });
  else if (tgt.node !== undefined) app.doublePressed(tgt.node, e.clientX, e.clientY, { size: tgt.size });
  else app.doublePressed(-1, e.clientX, e.clientY);
});
canvas.addEventListener('pointerleave', () => { S.mx = S.my = undefined; S.hoverDirty = true; });

// ------------------------------------------------------------------ zoom bands
function bands() {
  const r = C.rel; S.rel = r;
  S.wOrbit = 1 - ss(0.60, 1.05, r);
  S.wRegion = ss(0.60, 1.05, r) * (1 - ss(3.7, 4.4, r));
  S.wGround = ss(3.7, 4.4, r);
  S.levelW = [1, 0.55 + 0.45 * ss(0.75, 2.2, r), ss(2.6, 3.8, r), 0.6 * ss(4.4, 5.8, r)];
  S.hach = ss(3.5, 4.8, r);
  if (S.mode === 'orbit' && r > 0.85) S.mode = 'region'; else if (S.mode !== 'orbit' && r < 0.68) S.mode = 'orbit';
  if (S.mode === 'region' && r > 4.15) S.mode = 'ground'; else if (S.mode === 'ground' && r < 3.9) S.mode = 'region';
  S.shadeZ = Math.max(0.12, C.ZS * 2.2);
  S.I0 = 0.045;
}
const band = () => S.mode;

// ------------------------------------------------------------------ the arrangement (an agent's, or none): eased toward its targets
const ARRN = ARR0();
const arr = () => (S.untouched ? ARRN : AG.arr);
function ease(dt) {
  const a = arr();
  const k = (name) => { if (REDUCED) return 1; const t = S.tau[name]; return t <= 0.001 ? 1 : 1 - Math.exp(-dt / t); };
  const lt = S.lt, tl = a.light, kl = k('light');
  let moving = false;
  let daz = ((tl.az - lt.az + 540) % 360) - 180;
  if (Math.abs(daz) > 0.02) { lt.az += daz * kl; moving = true; } else lt.az = tl.az;
  if (Math.abs(tl.alt - lt.alt) > 0.02) { lt.alt += (tl.alt - lt.alt) * kl; moving = true; } else lt.alt = tl.alt;
  if (Math.abs(tl.warmth - lt.warmth) > 1e-3) { lt.warmth += (tl.warmth - lt.warmth) * kl; moving = true; } else lt.warmth = tl.warmth;
  if (Math.abs(tl.season - lt.season) > 1e-3) { lt.season += (tl.season - lt.season) * kl; moving = true; } else lt.season = tl.season;
  const projTarget = S.untouched ? (S.ownerProjection || 'globe') : (S.ownerProjection || a.projection);
  const mT = projTarget === 'sheet' ? 1 : 0;
  S.wantSheet = mT > 0.5;
  S.plateClip = a.plate === 'portolan' && (S.morph > 0.5 || mT > 0.5);
  S.portolanInk = a.plate === 'portolan' && !S.untouched;
  S.portolanBorder = S.portolanInk && (S.morph > 0.5 || mT > 0.5);
  if (Math.abs(S.morph - mT) > 1e-3) { S.morph += (mT - S.morph) * k('morph'); moving = true; } else S.morph = mT;
  if (Math.abs(S.exag - a.exag) > 1e-3) { S.exag += (a.exag - S.exag) * k('exag'); moving = true; } else S.exag = a.exag;
  const gT = a.grat ? 1 : 0;
  if (Math.abs(S.grat - gT) > 1e-3) { S.grat += (gT - S.grat) * k('grat'); moving = true; } else S.grat = gT;
  const kf = k('fold');
  for (let c = 0; c < W.C && c < 48; c++) {
    const t = a.fold[c] ? 1 : 0;
    if (Math.abs(S.mf[c] - t) > 1e-3) { S.mf[c] += (t - S.mf[c]) * kf; moving = true; } else S.mf[c] = t;
  }
  const km = k('mood');
  const mTargets = [a.atmo === 'alpenglow' ? 1 : 0, a.atmo === 'nocturne' ? 1 : 0, a.plate === 'vellum' ? 1 : 0, a.atmo === 'frost' ? 1 : 0];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(S.mood[i] - mTargets[i]) > 1e-3) { S.mood[i] += (mTargets[i] - S.mood[i]) * km; moving = true; } else S.mood[i] = mTargets[i];
  }
  const m2Targets = [a.atmo === 'eclipse' ? 1 : 0, a.plate === 'portolan' ? 1 : 0, a.plate === 'copperplate' ? 1 : 0, 0];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(S.mood2[i] - m2Targets[i]) > 1e-3) { S.mood2[i] += (m2Targets[i] - S.mood2[i]) * km; moving = true; } else S.mood2[i] = m2Targets[i];
  }
  easeBusy = moving;
  if (moving) dirty = true;
  for (const n of Object.keys(S.tau)) S.tau[n] = Math.min(S.tau[n] * 1.0, 3);
}
function updateLight() {
  const lt = S.lt; let az = lt.az * Math.PI / 180; const alt = lt.alt * Math.PI / 180;
  if (S.decor && S.ambient && !REDUCED) az += Math.sin(S.time / 60) * 0.35;      // decoration: the light drifts a little in ambient
  const E1 = cross(C.N, C.T);
  let s = add(add(scl(E1, Math.cos(alt) * Math.cos(az)), C.N, Math.cos(alt) * Math.sin(az)), C.T, Math.sin(alt));
  if (Math.abs(lt.season) > 1e-3) s = add(s, [0, 0, 1], lt.season * 0.6);
  S.sun = norm(s);
  const w = lt.warmth;
  let sunC = [1.10, 1.03 - 0.08 * w, 0.88 - 0.2 * w];
  let skyC = [0.50 - 0.05 * w, 0.46 - 0.05 * w, 0.66];
  const mix3 = (a0, b0, t) => [a0[0] + (b0[0] - a0[0]) * t, a0[1] + (b0[1] - a0[1]) * t, a0[2] + (b0[2] - a0[2]) * t];
  const [alp, noc, vel, frs] = S.mood;
  const [ecl, prt, cop] = S.mood2;
  if (alp > 1e-4) { sunC = mix3(sunC, [1.38, 0.94, 0.62], alp); skyC = mix3(skyC, [0.42, 0.27, 0.56], alp); }
  if (noc > 1e-4) { sunC = mix3(sunC, [1.06, 0.78, 0.46], noc); skyC = mix3(skyC, [0.22, 0.22, 0.44], noc); }
  if (vel > 1e-4) { sunC = mix3(sunC, [1.08, 1.09, 1.12], vel); skyC = mix3(skyC, [0.66, 0.73, 0.85], vel); }
  if (frs > 1e-4) { sunC = mix3(sunC, [1.04, 1.10, 1.22], frs); skyC = mix3(skyC, [0.42, 0.56, 0.76], frs); }
  if (ecl > 1e-4) { sunC = mix3(sunC, [1.14, 0.84, 0.68], ecl); skyC = mix3(skyC, [0.34, 0.25, 0.54], ecl); }
  if (prt > 1e-4) { sunC = mix3(sunC, [1.12, 1.06, 0.94], prt); skyC = mix3(skyC, [0.58, 0.51, 0.44], prt); }
  if (cop > 1e-4) { sunC = mix3(sunC, [1.16, 1.07, 0.91], cop); skyC = mix3(skyC, [0.27, 0.25, 0.29], cop); }
  S.sunCol = sunC;
  S.skyCol = skyC;
  S.nightLights = 1;
}
function onArrangement() { dirty = true; updateChrome(); renderErrata(); renderProposal(); }
function applyCamInstant(c) {
  if (!c) return;
  S.spin = null; S.anchor = null; S.yearAnim = null; S.fly = null;
  S.ownerProjection = c.ownerProjection ?? null;
  if (typeof c.year === 'number' && Math.abs(S.year - c.year) > 1e-3) { S.year = c.year; dirty = true; }
  if (typeof c.selected === 'number' && c.selected !== S.selected) {
    if (c.selected >= 0) select(c.selected, false);
    else deselect();
  }
  C.T = c.T.slice(); C.N = c.N.slice(); C.D = c.D;
  S.logD = S.tLogD = Math.log(C.D);
  C.update(0);
  dirty = true;
}
function setUntouched(on) {
  on = !!on;
  if (on === S.untouched && document.body.classList.contains('untouched') === on) return;
  const base = AG && AG.G && AG.G.baseCam;
  if (on) {
    if (base && !S.arrangedCam) {
      S.arrangedCam = { T: (S.fly ? S.fly.T1 : C.T).slice(), N: (S.fly ? S.fly.N1 : C.N).slice(), D: S.fly ? S.fly.D1 : C.D, selected: S.selected, year: S.year, ownerProjection: S.ownerProjection };
    }
    S.untouched = true;
    for (const n of Object.keys(S.tau)) S.tau[n] = 0;   // instantly
    if (base) applyCamInstant(base);
  } else {
    S.untouched = false;
    for (const n of Object.keys(S.tau)) S.tau[n] = 0;   // instantly
    if (S.arrangedCam) { applyCamInstant(S.arrangedCam); S.arrangedCam = null; }
  }
  ease(0); bands(); updateLight();
  S.forceLabel = 3;
  document.body.classList.toggle('untouched', on); onArrangement();
  flash(on ? 'Untouched: the world as the record stands, before any agent arranged it. U again to return.' : 'The agents’ arrangement is shown again.', 3.5);
}

// ------------------------------------------------------------------ what is drawn (projected on the CPU so lettering, picking and the GPU agree)
const LB = { arr: new Float32Array(14 * 8192), n: 0 };
const MB = { arr: new Float32Array(11 * 8192), n: 0 };
let BIAS = 0;
const lp = (d, e, lift = 0) => C.place(d, C.radius(e) + BIAS + lift);
const proj = (P) => C.project(P);
const recP = (i) => proj(lp(W.dir(i), W.er[i]));
const inInner = (sx, sy, m = 0) => sx > S.vl - m && sx < S.vr + m && sy > S.vt - m && sy < S.vb + m;
const dfac = (zc) => (C.lift > 0.05 ? Math.max(0.6, Math.min(1.45, C.dist / Math.max(zc, 1e-9))) : 1);
const dfade = (zc) => (C.lift > 0.3 ? 1 - C.lift * Math.min(1, Math.max(0, (zc / C.dist - 1.7) / 1.6)) : 1);
function pushSeg(pa, pb, d0, w, style, param, c, a) {
  if (LB.n * 14 + 14 > LB.arr.length) { const n2 = new Float32Array(LB.arr.length * 2); n2.set(LB.arr); LB.arr = n2; }
  const o = LB.n++ * 14; const X = LB.arr;
  X[o] = pa[0]; X[o + 1] = pa[1]; X[o + 2] = pb[0]; X[o + 3] = pb[1]; X[o + 4] = d0; X[o + 5] = w * dfac((pa[2] + pb[2]) / 2); X[o + 6] = style; X[o + 7] = param;
  X[o + 8] = c[0]; X[o + 9] = c[1]; X[o + 10] = c[2]; X[o + 11] = a; X[o + 12] = pa[3]; X[o + 13] = pb[3];
}
// Scratch buffers for zero-allocation screen projection of polylines (bit-for-bit identical to C.project).
let spCap = 1024;
let spX = new Float64Array(spCap), spY = new Float64Array(spCap), spZ = new Float64Array(spCap), spN = new Float64Array(spCap), spOk = new Uint8Array(spCap);
let spSegIdx = new Int32Array(spCap), spSegD = new Float64Array(spCap), spSegDf = new Float64Array(spCap);
function growSp(need) {
  while (spCap < need) spCap *= 2;
  const nx = new Float64Array(spCap), ny = new Float64Array(spCap), nz = new Float64Array(spCap), nn = new Float64Array(spCap), no = new Uint8Array(spCap);
  nx.set(spX); ny.set(spY); nz.set(spZ); nn.set(spN); no.set(spOk);
  spX = nx; spY = ny; spZ = nz; spN = nn; spOk = no;
  spSegIdx = new Int32Array(spCap); spSegD = new Float64Array(spCap); spSegDf = new Float64Array(spCap);
}
function ensureLB(extra) {
  const need = (LB.n + extra) * 14;
  if (need <= LB.arr.length) return;
  let cap = LB.arr.length;
  while (cap < need) cap *= 2;
  const n2 = new Float32Array(cap);
  n2.set(LB.arr);
  LB.arr = n2;
}
// a polyline of world points (either flat Float32Array[3*i] or Array<[x,y,z]>), cut at the near plane
let spVisCount = 0;
function screenPolylineFlat(P, count) {
  const flat = P instanceof Float32Array;
  const len = count != null ? count : (flat ? (P.length / 3) | 0 : P.length);
  if (len * 3 + 4 > spCap) growSp(len * 3 + 4);
  let outN = 0, visN = 0;
  let hasPrev = false, prevZ = 0, prevWx = 0, prevWy = 0, prevWz = 0, prevHid = false;
  const nz = C.near * 1.05, sheet = S.morph > 0.5, clip = S.plateClip;
  const Ew = C.Ew, E0 = Ew[0], E1 = Ew[1], E2 = Ew[2];
  const F = C.F, F0 = F[0], F1 = F[1], F2 = F[2];
  const R = C.R, R0 = R[0], R1 = R[1], R2 = R[2];
  const U = C.U, U0 = U[0], U1 = U[1], U2 = U[2];
  const T = C.T, T0 = T[0], T1 = T[1], T2 = T[2];
  const fpx = C.fpx, vcx = S.vcx, vcy = S.vcy, cA = C.A, cB = C.B, cDist = C.dist, cZS = C.ZS;
  const horBase = 0.004 * cDist, rBase = 1 + cZS;
  for (let i = 0; i < len; i++) {
    let qx, qy, qz;
    if (flat) { const b = i * 3; qx = P[b]; qy = P[b + 1]; qz = P[b + 2]; }
    else { const q = P[i]; qx = q[0]; qy = q[1]; qz = q[2]; }
    const dx = qx - E0, dy = qy - E1, dz = qz - E2;
    // beyond the horizon the line goes behind the world: break it there (no interpolation toward a point that is not seen)
    let hid = false;
    if (!sheet) {
      const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
      const over = ql > rBase ? ql - rBase : 0;
      if ((dx * qx + dy * qy + dz * qz) > (horBase + 0.03 * over) * ql) hid = true;
    } else if (clip) {
      const qt = qx * T0 + qy * T1 + qz * T2;
      const rx = qx - T0 * qt, ry = qy - T1 * qt, rz = qz - T2 * qt;
      if (rx * rx + ry * ry + rz * rz > 3.56) hid = true;
    }
    if (hid) {
      spOk[outN++] = 0;
      hasPrev = true; prevZ = 0; prevWx = qx; prevWy = qy; prevWz = qz; prevHid = true;
      continue;
    }
    const zc = F0 * dx + F1 * dy + F2 * dz;
    const iz = zc > 1e-9 ? zc : 1e-9;
    const kp = fpx / iz;
    const px = vcx + (R0 * dx + R1 * dy + R2 * dz) * kp;
    const py = vcy - (U0 * dx + U1 * dy + U2 * dz) * kp;
    const pn = (cA * zc + cB) / iz;
    if (prevHid) {
      if (zc >= nz) { spX[outN] = px; spY[outN] = py; spZ[outN] = zc; spN[outN] = pn; spOk[outN++] = 1; visN++; }
      else { spOk[outN++] = 0; }
      hasPrev = true; prevZ = zc; prevWx = qx; prevWy = qy; prevWz = qz; prevHid = false;
      continue;
    }
    if (hasPrev) {
      if (prevZ < nz && zc < nz) {
        spOk[outN++] = 0;
      } else if (prevZ < nz || zc < nz) {
        const t = (nz - prevZ) / (zc - prevZ);
        const cx = prevWx + (qx - prevWx) * t - E0, cy = prevWy + (qy - prevWy) * t - E1, cz = prevWz + (qz - prevWz) * t - E2;
        const czc = F0 * cx + F1 * cy + F2 * cz;
        const ciz = czc > 1e-9 ? czc : 1e-9;
        const ckp = fpx / ciz;
        const cpx = vcx + (R0 * cx + R1 * cy + R2 * cz) * ckp;
        const cpy = vcy - (U0 * cx + U1 * cy + U2 * cz) * ckp;
        const cpn = (cA * czc + cB) / ciz;
        if (prevZ < nz) {
          spOk[outN++] = 0;
          spX[outN] = cpx; spY[outN] = cpy; spZ[outN] = czc; spN[outN] = cpn; spOk[outN++] = 1; visN++;
          spX[outN] = px; spY[outN] = py; spZ[outN] = zc; spN[outN] = pn; spOk[outN++] = 1; visN++;
        } else {
          spX[outN] = cpx; spY[outN] = cpy; spZ[outN] = czc; spN[outN] = cpn; spOk[outN++] = 1; visN++;
          spOk[outN++] = 0;
        }
      } else {
        spX[outN] = px; spY[outN] = py; spZ[outN] = zc; spN[outN] = pn; spOk[outN++] = 1; visN++;
      }
    } else if (zc >= nz) {
      spX[outN] = px; spY[outN] = py; spZ[outN] = zc; spN[outN] = pn; spOk[outN++] = 1; visN++;
    } else {
      spOk[outN++] = 0;
    }
    hasPrev = true; prevZ = zc; prevWx = qx; prevWy = qy; prevWz = qz; prevHid = false;
  }
  spVisCount = visN;
  return outN;
}
function pushPolyline(P, w, style, param, c, a, halo, keep, haloAlpha, count) {
  const nSp = screenPolylineFlat(P, count);
  if (nSp < 2 || spVisCount < 2) {
    if (keep) keep.push({ pts: new Float32Array(0), len: 0 });
    return;
  }
  const maxW = S.W + 300, maxH = S.H + 300, liftOn = C.lift > 0.05, cDist = C.dist;
  let segN = 0, d = 0;
  for (let k = 0; k < nSp - 1; k++) {
    if (!spOk[k] || !spOk[k + 1]) continue;
    const ax = spX[k], ay = spY[k], bx = spX[k + 1], by = spY[k + 1];
    const sdx = bx - ax, sdy = by - ay;
    const L0 = Math.sqrt(sdx * sdx + sdy * sdy);
    if (L0 < 900 && !((ax < -300 && bx < -300) || (ax > maxW && bx > maxW) || (ay < -300 && by < -300) || (ay > maxH && by > maxH))) {
      let df = 1;
      if (liftOn) {
        const zm = (spZ[k] + spZ[k + 1]) * 0.5;
        df = cDist / (zm > 1e-9 ? zm : 1e-9);
        if (df < 0.6) df = 0.6; else if (df > 1.45) df = 1.45;
      }
      spSegIdx[segN] = k;
      spSegD[segN] = d;
      spSegDf[segN] = df;
      segN++;
    }
    d += L0;
  }
  if (segN > 0) {
    ensureLB((halo ? 2 : 1) * segN);
    const X = LB.arr;
    if (halo) {
      const hw = w + halo, ha = haloAlpha != null ? haloAlpha : a * 0.5;
      const [b0, b1, b2] = tieMade ? tieMade.halo : BONE;
      let o = LB.n * 14;
      for (let i = 0; i < segN; i++) {
        const k = spSegIdx[i];
        X[o] = spX[k]; X[o + 1] = spY[k]; X[o + 2] = spX[k + 1]; X[o + 3] = spY[k + 1];
        X[o + 4] = spSegD[i]; X[o + 5] = hw * spSegDf[i]; X[o + 6] = 0; X[o + 7] = param;
        X[o + 8] = b0; X[o + 9] = b1; X[o + 10] = b2; X[o + 11] = ha;
        X[o + 12] = spN[k]; X[o + 13] = spN[k + 1];
        o += 14;
      }
      LB.n += segN;
    }
    {
      const c0 = c[0], c1 = c[1], c2 = c[2];
      let o = LB.n * 14;
      for (let i = 0; i < segN; i++) {
        const k = spSegIdx[i];
        X[o] = spX[k]; X[o + 1] = spY[k]; X[o + 2] = spX[k + 1]; X[o + 3] = spY[k + 1];
        X[o + 4] = spSegD[i]; X[o + 5] = w * spSegDf[i]; X[o + 6] = style; X[o + 7] = param;
        X[o + 8] = c0; X[o + 9] = c1; X[o + 10] = c2; X[o + 11] = a;
        X[o + 12] = spN[k]; X[o + 13] = spN[k + 1];
        o += 14;
      }
      LB.n += segN;
    }
  }
  if (keep) {
    if (segN === 0) { keep.push({ pts: new Float32Array(0), len: 0 }); return; }
    const xy = new Float32Array(nSp * 2);
    for (let i = 0; i < nSp; i++) {
      if (spOk[i]) { xy[i * 2] = spX[i]; xy[i * 2 + 1] = spY[i]; }
      else { xy[i * 2] = NaN; xy[i * 2 + 1] = NaN; }
    }
    keep.push({ pts: xy, len: nSp });
  }
}
function pushMarkP(p, size, shape, c, a, fill, ring = 0) {
  if (p[2] < C.near * 1.05) return;
  if (MB.n * 11 + 11 > MB.arr.length) { const n2 = new Float32Array(MB.arr.length * 2); n2.set(MB.arr); MB.arr = n2; }
  const o = MB.n++ * 11; const X = MB.arr;
  X[o] = p[0]; X[o + 1] = p[1]; X[o + 2] = size * dfac(p[2]); X[o + 3] = shape; X[o + 4] = c[0]; X[o + 5] = c[1]; X[o + 6] = c[2]; X[o + 7] = a * (ring ? 1 : dfade(p[2])); X[o + 8] = fill; X[o + 9] = ring; X[o + 10] = p[3];
}
// a relation drawn as a thread: a great-circle arc between two records, lifted a little in the middle
function edgeArc(e) {
  const a = W.src[e], b = W.dst[e]; const da = W.dir(a), db = W.dir(b); const th = angle(da, db);
  const n = Math.max(3, Math.min(40, Math.ceil(th / Math.max(C.D * 0.02, 1e-4)) + 2));
  const lift = Math.min(th * 0.22, 0.12, C.D * 0.22) + C.ZS * 0.15 * Math.min(1, C.D / 1.5);  // arcs hug the ground when the eye is low
  const out = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n; const s = Math.sin(th) || 1; const d = th < 1e-6 ? da : norm(add(scl(da, Math.sin((1 - t) * th) / s), db, Math.sin(t * th) / s));
    const e0 = k === 0 ? W.er[a] : k === n ? W.er[b] : eFast(W, d);
    out.push(lp(d, e0, lift * 4 * t * (1 - t)));
  }
  return out;
}
function pushEdge(e, alpha, wBoost = 0) {
  if (came.tieThere(e) < 0.5) return;
  const kind = W.ek[e], pv = W.ep[e]; const agent = pv >= 2;
  const w = (kind === KIND.bridges ? 2.0 : kind === KIND.contains || kind === KIND.wrote ? 1.9 : 1.6) + wBoost;
  let style = kind; if (agent && kind !== KIND.inferred && kind !== KIND.bridges) style += 20;
  pushPolyline(edgeArc(e), agent && kind !== KIND.inferred ? w + 1.4 : w, style, W.conf[e], PROV_COL[pv], alpha, 1.8, S.edgeScreen);
  S.edgeScreen[S.edgeScreen.length - 1].e = e;
}
function relationsOf(i) {
  const out = []; for (let q = W.off[i]; q < W.off[i + 1]; q++) out.push([W.adj[q], W.adjE[q]]);
  const score = ([j, e]) => (W.ek[e] === KIND.bridges ? 1e6 : 0) + (W.cl[j] !== W.cl[i] ? 1e5 : 0) + (W.real[j] ? 5e4 : 0) + (W.ek[e] === KIND.inferred ? 2e4 : 0) + W.deg[j];
  return out.sort((p, q) => score(q) - score(p));
}
const routeP3 = (r) => {
  const key = C.ZS.toFixed(6) + '|' + BIAS.toFixed(7) + '|' + (S.morph > 0 ? C.T.join(',') + S.morph : '');
  if (r.p3key !== key) {
    const pts = r.pts, pe = r.pe, n = pts.length;
    if (!r.p3 || r.p3.length !== n * 3) r.p3 = new Float32Array(n * 3);
    const out = r.p3, lift = C.ZS * 0.02;
    if (S.morph <= 0) {
      const sea = W.seaLevel, zs = C.ZS, base = 1 + BIAS + lift;
      for (let q = 0; q < n; q++) {
        const d = pts[q], e = pe[q];
        const rad = base + (e > sea ? e : sea) * zs;
        const o = q * 3;
        out[o] = d[0] * rad; out[o + 1] = d[1] * rad; out[o + 2] = d[2] * rad;
      }
    } else {
      for (let q = 0; q < n; q++) {
        const p = lp(pts[q], pe[q], lift);
        const o = q * 3;
        out[o] = p[0]; out[o + 1] = p[1]; out[o + 2] = p[2];
      }
    }
    r.p3key = key;
  }
  return r.p3;
};
// the view's radius on the globe (for queries)
const viewAngle = () => Math.min(1.75, S.morph > 0.5 ? 3.0 : Math.max(C.D * 2.4, Math.sqrt(2 * C.D) * 1.5, 0.02));
function buildScene() {
  LB.n = 0; MB.n = 0;
  BIAS = C.dist * 0.0022 + C.ZS * 0.004;
  const yi = Math.floor(S.year); const a = arr();
  const sel = S.selected, hov = alone() ? -1 : S.hover, focus = sel >= 0 ? sel : hov;
  const focusMassif = S.hoverMassif >= 0 ? S.hoverMassif : a.promote;
  S.routeScreen = []; S.inkScreen = []; S.edgeScreen = [];
  // ---- routes between massifs: indigo ink cased in bone, over real passes
  const routeA = Math.max(0, 1 - 0.6 * S.wGround);
  const amb = S.ambient && S.amb && S.amb.route >= 0 ? S.amb.route : -1;
  const order = W.routes.map((r, k) => k).filter((k) => manyOf(W.routes[k]) > 0);
  const top = new Set(order.slice().sort((p, q) => manyOf(W.routes[q]) - manyOf(W.routes[p])).slice(0, S.mode === 'orbit' ? 24 : 60));
  S.routeTop = top;
  for (const k of order) {
    const r = W.routes[k]; const mine = focusMassif >= 0 && (r.a === focusMassif || r.b === focusMassif); const hot = S.hoverRoute === k || amb === k;
    if (!top.has(k) && !mine && !hot) continue;
    if (a.fold[r.a] && a.fold[r.b]) continue;
    let al = routeA * (focusMassif >= 0 && !mine ? 0.3 : 1) * (focus >= 0 || alone() ? 0.35 : 1) * (amb >= 0 && !hot ? 0.3 : 1) * (a.fold[r.a] || a.fold[r.b] ? 0.35 : 1);
    if (hot) al = 1;
    const cnt = manyOf(r);
    const w = (1.35 + 0.55 * Math.log2(1 + cnt)) * (1 - 0.25 * S.wRegion - 0.35 * S.wGround) * (hot ? 1.3 : 1) * (S.mode === 'orbit' ? 0.85 : 1);
    const P = routeP3(r), own = tieMade?.road(r);
    pushPolyline(P, w, r.kinds[KIND.bridges] >= 2 || r.kinds[KIND.bridges] / r.count > 0.12 ? 8 : 0, 0, own ? own.colour : ROAD, al * (own ? own.seen : 1), 2.4, S.routeScreen, al * (own ? own.seen * 0.7 : 0.85));
    S.routeScreen[S.routeScreen.length - 1].k = k;
  }
  // ---- the agent's expeditions: its own line (a crisp survey line threaded with open lozenges), only along real roads
  for (const x of a.inks) {
    const ag = agentOf(x.agent); const t = Math.min(1, (S.time - x.t0) / Math.max(0.01, x.over || 0.01));
    let total = 0; const legsP = x.legs.map((k) => { const P = routeP3(W.routes[k]); total += (P.length / 3) | 0; return P; });
    let budget = Math.ceil(total * (REDUCED ? 1 : t));
    const col = ag.inkRgb || ag.rgb;
    for (const P of legsP) {
      if (budget <= 1) break;
      const nPts = Math.min((P.length / 3) | 0, budget); budget -= nPts;
      pushPolyline(P, 3.8, 12, 0, col, 1, 3.4, S.inkScreen, 0.9, nPts);
    }
    if (t < 1) dirty = true;
  }
  // ---- relations among records in view (the ground), and the held or hovered record's own
  S.ports = [];
  if (S.wGround > 0.05 && focus < 0 && !alone() && !S.ambient) {
    const vis = S.visRecs || []; const inSet = new Set(vis); const cand = [];
    for (const i of vis) for (let q = W.off[i]; q < W.off[i + 1]; q++) { const j = W.adj[q]; if (j < i || !inSet.has(j)) continue; if (W.head[i] === j || W.head[j] === i) continue; cand.push([W.adjE[q], angle(W.dir(i), W.dir(j))]); }
    cand.sort((p, q) => p[1] - q[1]);
    for (const [e] of cand.slice(0, 48)) pushEdge(e, S.wGround * 0.85);
  }
  const some = focus >= 0 || !!alone();
  if (S.link >= 0) pushEdge(S.link, 1, 1.4);
  else if (focus >= 0) { const list = relationsOf(focus).slice(0, 40); for (const [, e] of list) pushEdge(e, 1, 0.4); gatherPorts(focus, list); }
  // ---- marks: records in view (region: summits and the well-related; ground: all)
  const markA = Math.max(S.wRegion * 0.6, S.wGround);
  S.visRecs = []; S.pick = [];
  if (markA > 0.02 || some) {
    const R0 = viewAngle(); const T = C.T; const cosR = Math.cos(R0); let budget = 4000;
    const each = (i) => {
      if (W.year[i] > yi || budget <= 0 || came.there(i) < 0.5) return;
      const D = W.dirs; if (D[3 * i] * T[0] + D[3 * i + 1] * T[1] + D[3 * i + 2] * T[2] < cosR) return;
      const isHead = W.head[i] === i; const g = S.wGround;
      if (g < 0.3 && !isHead && W.deg[i] < (W.N < 2000 ? 1 : 4) && i !== focus && !S.neigh.has(i)) return;
      const d = W.dir(i), P = lp(d, W.er[i]);
      const p = proj(P); if (!inInner(p[0], p[1], 20) || p[2] < C.near) return;
      if (!C.visible(P, d)) return;
      budget--; S.visRecs.push(i); S.pick.push(i, p[0], p[1]);
      const sz = (4.2 + 5.5 * Math.sqrt(W.deg[i] / 40)) * (0.55 + 0.45 * (1 - g)) + g * (8 + 6 * Math.sqrt(W.deg[i] / 40)) + (isHead ? 2 : 0);
      let al = isHead ? Math.max(S.wRegion, g) : (S.wRegion * (0.35 + 0.65 * Math.min(1, W.deg[i] / 30)) + g);
      if (a.fold[W.cl[i]]) al *= 0.3;
      if (some && i !== focus && !S.neigh.has(i)) al *= 0.45;
      if (i === focus || S.neigh.has(i)) al = Math.max(al, 1);
      pushMarkP(p, Math.min(19, sz), g > 0.3 || isHead ? W.type[i] : 11, PROV_COL[W.prov[i]], Math.min(1, al), W.real[i], i === sel ? 1 : 0);
    };
    if (R0 > 1.2) { for (let i = 0; i < W.N; i++) each(i); } else W.hashL.query(T, 2 * Math.sin(R0 / 2) + 0.01, each);
  }
  // summits: a triangle on each massif's crown
  const INK = [0.13, 0.07, 0.06];
  const mIn = S.portolanBorder ? -16 : 30;
  for (const m of W.massifs) {
    if (manyOf(m) === 0) continue;
    const d = m.top.top; const P = lp(d, m.top.e); if (!C.visible(P, d)) continue; const p = proj(P); if (!inInner(p[0], p[1], mIn)) continue;
    pushMarkP(p, 10 + 2 * S.wOrbit, 10, INK, a.fold[m.c] ? 0.35 : 1, 1);
  }
  if (S.wRegion + S.wGround > 0.02) for (const h of W.heads) {
    if (!h.peak || W.massifs[h.cluster].top === h || manyOf(h) === 0) continue;
    const P = lp(h.top, h.e); if (!C.visible(P, h.top)) continue; const p = proj(P); if (!inInner(p[0], p[1], 30)) continue;
    pushMarkP(p, 9, 10, INK, Math.min(1, S.wRegion + S.wGround) * (a.fold[h.cluster] ? 0.35 : 1), 1);
  }
  // the agent's notes: a small open lozenge in its colour
  for (const n of a.notes) { const P = lp(n.d, eFast(W, n.d), C.ZS * 0.01); if (!C.visible(P, n.d)) continue; const p = proj(P); pushMarkP(p, 9, 3, agentOf(n.agent).rgb, 1, 0); }
  // decoration: the ambient traveller
  if (S.decor && S.ambient && S.amb && S.amb.traveller) { const d = S.amb.traveller; const p = proj(lp(d, eFast(W, d))); const pulse = 0.5 + 0.5 * Math.sin(S.time * 2.2); pushMarkP(p, 36 + 12 * pulse, 11, [0.98, 0.95, 0.86], 0.18, 0); pushMarkP(p, 19, 11, [0.98, 0.95, 0.86], 1, 0); pushMarkP(p, 11, 11, [0.12, 0.08, 0.05], 1, 0); }
  R.setLines(LB.arr, LB.n); R.setMarks(MB.arr, MB.n);
}
// relations whose far end is out of sight: one chip per destination massif at the neatline
function gatherPorts(f, list) {
  const pf = recP(f); if (pf[2] < C.near || !inInner(pf[0], pf[1])) return; const groups = new Map(); const df = W.dir(f);
  for (const [j] of list) {
    const dj = W.dir(j); const pj = recP(j);
    if (pj[2] > C.near && inInner(pj[0], pj[1], -6) && C.visible(lp(dj, W.er[j]), dj)) continue;
    const th = angle(df, dj); const step = Math.min(th, C.D * 0.05); const dq = norm(add(df, toward(df, dj), Math.tan(step)));
    const q = proj(lp(dq, W.er[f]));
    let dx = q[0] - pf[0], dy = q[1] - pf[1]; const L0 = Math.hypot(dx, dy) || 1; dx /= L0; dy /= L0;
    const m = 10; let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (S.vr - m - pf[0]) / dx); if (dx < -1e-6) t = Math.min(t, (S.vl + m - pf[0]) / dx);
    if (dy > 1e-6) t = Math.min(t, (S.vb - m - pf[1]) / dy); if (dy < -1e-6) t = Math.min(t, (S.vt + m - pf[1]) / dy);
    if (!isFinite(t) || t < 0) continue;
    const c = W.cl[j]; let g = groups.get(c); if (!g) { g = { c, n: 0, x: 0, y: 0 }; groups.set(c, g); }
    g.n++; g.x += pf[0] + dx * t; g.y += pf[1] + dy * t;
  }
  for (const g of groups.values()) { g.x /= g.n; g.y /= g.n; S.ports.push(g); }
}

// ------------------------------------------------------------------ picking and hover
function pickAt(sx, sy) {
  if (!inInner(sx, sy)) return {};
  const name = HOSTED && L.at(sx, sy);
  if (name?.node !== undefined) return { node: name.node, named: true };
  if (name?.c !== undefined) return { massif: name.c, book: W.massifs[name.c].book ? W.massifs[name.c].top.node : undefined };
  if (S.pick && S.pick.length && S.wRegion + S.wGround > 0.3) {
    const rpx = S.wGround > 0.3 ? 13 : 9; let best = -1, bd = rpx * rpx;
    for (let k = 0; k < S.pick.length; k += 3) { const d = (S.pick[k + 1] - sx) ** 2 + (S.pick[k + 2] - sy) ** 2; if (d < bd) { bd = d; best = S.pick[k]; } }
    if (best >= 0) return { node: best };
  }
  const d = C.toGround(sx, sy, true);
  // prefer the massif under the cursor over a road crossing its land at orbit and region scale
  if (d && S.wGround < 0.5 && eFast(W, d) > W.seaLevel * 0.65) {
    let b = -1, bd = Infinity;
    for (const m of W.massifs) { const a = angle(d, m.dir) - m.rho; if (a < bd) { bd = a; b = m.c; } }
    if (bd < 0.08) return { massif: b };
  }
  let br = -1, brd = 6;
  if (S.wGround < 0.5) for (const sp of S.routeScreen || []) { const pts = sp.pts; for (let q = 1; q < sp.len; q++) { const ax = pts[(q - 1) * 2], ay = pts[(q - 1) * 2 + 1], bx = pts[q * 2], by = pts[q * 2 + 1]; if (ax !== ax || bx !== bx) continue; const dd = segDistXY(sx, sy, ax, ay, bx, by); if (dd < brd) { brd = dd; br = sp.k; } } }
  if (br >= 0) return { route: br };
  if (!d) return {};
  return { ground: d };
}
function segDistXY(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(px - ax - t * dx, py - ay - t * dy); }
function updateHover() {
  if (S.drag || S.spin || S.fly || Math.abs(S.tLogD - S.logD) > 0.008) { S.hoverDirty = false; S.nameUnder = null; setHover({}); return; }
  if (!S.hoverDirty) return; S.hoverDirty = false;
  if (S.mx === undefined || S.ambient) { S.nameUnder = null; setHover({}); return; }
  const p = pickAt(S.mx, S.my);
  S.nameUnder = HOSTED ? L.at(S.mx, S.my)?.id : null;
  setHover(p.named ? {} : p);   // a name does not turn into another one under the pointer
  if (p.named) canvas.style.cursor = 'pointer'; else if (S.hover < 0 && S.hoverMassif < 0 && S.hoverRoute < 0) canvas.style.cursor = '';
}
function setHover(p) {
  const n = p.node ?? -1, m = p.massif ?? -1, r = p.route ?? -1;
  if (n === S.hover && m === S.hoverMassif && r === S.hoverRoute) return;
  S.hover = n; S.hoverMassif = m; S.hoverRoute = r; dirty = true; computeNeigh();
  canvas.style.cursor = n >= 0 || m >= 0 || r >= 0 ? 'pointer' : '';
  const tip = $('#tip');
  if (HOSTED) hostedTip(tip, n, m, r);
  else if (r >= 0) { tip.innerHTML = routeTip(W.routes[r]); tip.classList.add('on'); }
  else if (m >= 0) { tip.innerHTML = massifTip(m); tip.classList.add('on'); }
  else if (n >= 0 && S.selected < 0 && !alone()) { tip.innerHTML = nodeTip(n); tip.classList.add('on'); }
  else tip.classList.remove('on');
}
/** Inside the app: only the name of what has none on the land just now, and what a road joins. The card says the rest. */
function hostedTip(tip, n, m, r) {
  const named = L.shown.has('m' + m) || L.shown.has('a' + m);
  const text = r >= 0 ? `<b>${esc(W.massifs[W.routes[r].a].name)}</b><b>${esc(W.massifs[W.routes[r].b].name)}</b>`
    : m >= 0 && !named ? `<b>${esc(W.massifs[m].name)}</b>` : '';
  if (text) tip.innerHTML = text;
  tip.classList.toggle('on', !!text);
}
// what stands out by itself: both ends of a chosen link, or what the app lit
const alone = () => (S.link >= 0 ? new Set([W.src[S.link], W.dst[S.link]]) : S.selected < 0 ? S.lit : null);
function computeNeigh() { const f = S.selected >= 0 ? S.selected : alone() ? -1 : S.hover; S.neigh = alone() || new Set(); if (f >= 0) for (const [j] of relationsOf(f).slice(0, 40)) S.neigh.add(j); }
function kindsLine(kinds, max = 4) { return [...kinds].map((c, k) => [c, k]).filter(([c]) => c > 0).sort((a, b) => b[0] - a[0]).slice(0, max).map(([c, k]) => `${fmt(c)} ${KIND_NAMES[k]}`).join(' · '); }
function routeTip(r) { return `<b>${esc(W.massifs[r.a].name)}</b> <i>to</i> <b>${esc(W.massifs[r.b].name)}</b><span>${fmt(manyOf(r))} relations cross between them${r.pass ? ', over a pass at ' + Math.round(r.pass.e * 1000) : ''}</span><span class="k">${kindsLine(r.kinds)}</span>`; }
function massifTip(c) { const m = W.massifs[c], rel = W.massifRel[c]; return `<b>${esc(m.name)}</b><span>${fmt(manyOf(m))} records · ${fmt(rel.within)} relations within, ${fmt(rel.out)} to other massifs</span><span class="k">${W.headsOf[c].filter((h) => h.peak).length} summits · click to come down over it</span>`; }
function nodeTip(i) { const n = W.g.nodes[i]; const yr = fmtYear(n.year); return `<b class="${W.prov[i] >= 2 ? 'agent' : W.prov[i] === 1 ? 'human' : ''}">${esc(n.label)}</b><span>${TYPE_NAMES[W.type[i]]} · ${PROV_WORD[W.prov[i]]}${yr ? ' · ' + yr : ''} · ${fmt(W.deg[i])} relations</span><span class="k">click to inspect</span>`; }
function resolveTarget(sx, sy) {
  const own = mine.hit(sx, sy), p = pickAt(sx, sy);
  let nodeDist = Infinity;
  if (p.node !== undefined) {
    const q = recP(p.node);
    nodeDist = p.named ? 0 : Math.hypot(q[0] - sx, q[1] - sy);
  }
  if (own && (p.book === undefined && (p.node === undefined || own.dist <= nodeDist))) return { own: true, hit: own };
  if (p.book !== undefined) return { book: p.book, size: Infinity, p };
  if (p.node !== undefined) return { node: p.node, size: p.named ? Infinity : (S.wGround > 0.3 ? 10 : S.wRegion > 0.3 ? 7 : 4), p };
  if (p.massif !== undefined) {
    const m = W.massifs[p.massif];
    if (m && m.book && !m.several) return { book: m.top.node, massif: p.massif, size: 2 * m.rho * C.fpx / Math.max(0.1, C.dist), p };
    return { massif: p.massif, p };
  }
  return { p };
}
function clickAt(sx, sy) {
  if (app) {
    const tgt = resolveTarget(sx, sy), p = tgt.p || {};
    if (tgt.own) { mine.pressed(sx, sy); return; }
    if (tgt.book !== undefined) { app.pressed(tgt.book, sx, sy, { size: tgt.size }); return; }
    if (tgt.node !== undefined) { app.pressed(tgt.node, sx, sy, { size: tgt.size }); return; }
    if (mine.held || S.selected >= 0 || S.link >= 0 || pickLink(sx, sy) >= 0) { app.pressed(-1, sx, sy); return; }
    app.went();
    if (p.massif !== undefined && (S.mode === 'orbit' || C.D > 0.65)) { const fr = frameMassif(p.massif, null); flyTo(fr.T, fr.D, fr.N); return; }
    if (p.route !== undefined) {
      const r = W.routes[p.route];
      const ma = W.massifs[r.a], mb = W.massifs[r.b];
      const span = angle(ma.dir, mb.dir);
      const passOnLand = r.pass && eFast(W, r.pass.d) >= W.seaLevel;
      const tgtDir = r.pass ? r.pass.d : norm(add(ma.dir, mb.dir, 1));
      const dist = passOnLand ? Math.max(0.32, Math.min(C.D, Math.max(0.36, span * 0.9))) : Math.max(0.78, Math.min(C.orbitD() * 0.85, span * 1.45));
      flyTo(tgtDir, dist, null);
      return;
    }
    return;
  }
  if (mine.pressed(sx, sy)) return;
  const p = pickAt(sx, sy);
  if (p.node !== undefined) { select(p.node, false); return; }
  if (p.massif !== undefined && (S.mode === 'orbit' || C.D > 0.65)) { const fr = frameMassif(p.massif, null); flyTo(fr.T, fr.D, fr.N); return; }
  if (p.route !== undefined) {
    const r = W.routes[p.route];
    const ma = W.massifs[r.a], mb = W.massifs[r.b];
    const span = angle(ma.dir, mb.dir);
    const passOnLand = r.pass && eFast(W, r.pass.d) >= W.seaLevel;
    // never zoom into empty sea: if the pass is on water, frame the strait with both shores in view
    const tgt = r.pass ? r.pass.d : norm(add(ma.dir, mb.dir, 1));
    const dist = passOnLand ? Math.max(0.32, Math.min(C.D, Math.max(0.36, span * 0.9))) : Math.max(0.78, Math.min(C.orbitD() * 0.85, span * 1.45));
    flyTo(tgt, dist, null);
    return;
  }
  if (p.ground && S.mode === 'orbit') {
    if (eFast(W, p.ground) < W.seaLevel * 0.9) {
      if (!W.massifs.length) return;
      let bm = W.massifs[0], ba = Infinity;
      for (const m of W.massifs) { const a = angle(p.ground, m.dir) - m.rho; if (a < ba) { ba = a; bm = m; } }
      const fr = frameMassif(bm.c, null); flyTo(fr.T, fr.D, fr.N); return;
    }
    flyTo(p.ground, Math.max(0.28, C.D * 0.45), null); return;
  }
  if (S.selected >= 0) deselect();
}
function select(i, fly) {
  S.selected = i; computeNeigh(); dirty = true; $('#tip').classList.remove('on'); if (!HOSTED) openBook(i);
  if (fly) flyTo(offsetForBook(W.dir(i), Dfor('ground') * 1.8), Dfor('ground') * 1.8, null);
}
// the field book covers the right of the sheet: aim a little to its right so the record sits in the free part
function offsetForBook(d, D) { if (S.W < 900) return d; const px = 210, ang = px / C.fpx * D; return norm(add(d, cross(C.N, d), ang)); }
function deselect() { S.selected = -1; computeNeigh(); closeBook(); dirty = true; }
// ------------------------------------------------------------------ inside the app (../../hosted.js)
let app = null;
function pickLink(x, y) {
  let best = -1, near = 7;
  for (const sp of S.edgeScreen || []) { const pts = sp.pts; for (let q = 1; q < sp.len; q++) { const ax = pts[(q - 1) * 2], ay = pts[(q - 1) * 2 + 1], bx = pts[q * 2], by = pts[q * 2 + 1]; if (ax !== ax || bx !== bx) continue; const d = segDistXY(x, y, ax, ay, bx, by); if (d < near) { near = d; best = sp.e; } } }
  return best;
}
const joinApp = () => mine.join({
  graph: W.g, sched, pickLink, ink: () => R.made && ['#f6f3ea', '#14120f'],
  choose: (i) => { if (i < 0 && S.link < 0) S.free = null; return i >= 0 ? select(i, false) : deselect(); },
  chooseLink: (e) => { S.link = e; if (e < 0 && S.selected < 0) S.free = null; computeNeigh(); dirty = true; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); },
  light: (set) => { S.lit = set; computeNeigh(); dirty = true; },
  bring(list, free) {
    S.free = free; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2);
    const c = norm(list.reduce((sum, i) => add(sum, W.dir(i)), [0, 0, 0])), wide = Math.max(...list.map((i) => angle(c, W.dir(i))));
    let N1 = north(c);
    let D1 = Math.max(Dfor('region') * 1.1, Math.min(C.orbitD(), wide * C.fpx * 2.6 / Math.min(free.w, free.h)));
    let T1 = norm(add(add(c, cross(N1, c), (S.W / 2 - free.x - free.w / 2) * (D1 / C.fpx)), N1, (free.y + free.h / 2 - S.H / 2) * (D1 / C.fpx)));
    const saved = { T: C.T.slice(), N: C.N.slice(), D: C.D, rT: C.rT, ok: C.ok };
    const fx = free.x + free.w * 0.5, fy = free.y + free.h * 0.5;
    const aw = Math.max(80, free.w * 0.62), ah = Math.max(80, free.h * 0.62);
    for (let it = 0; it < 5; it++) {
      C.T = T1; C.N = N1; C.D = D1; C.ok = false; C.update(0);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const i of list) {
        const p = C.project(C.place(W.dir(i), C.radius(W.er[i])));
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      }
      const cxErr = (minX + maxX) * 0.5 - fx, cyErr = (minY + maxY) * 0.5 - fy;
      const sRad = C.dist / C.fpx;
      const E1 = cross(N1, T1);
      T1 = norm(add(add(T1, E1, cxErr * sRad * 0.85), N1, -cyErr * sRad * 0.85));
      N1 = norm(add(N1, T1, -dot(N1, T1)));
      if (list.length > 1) {
        const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
        const scale = Math.max(spanX / aw, spanY / ah);
        if (scale > 1) D1 = Math.min(C.maxD(), D1 * Math.pow(scale, 0.85));
      }
    }
    C.T = saved.T; C.N = saved.N; C.D = saved.D; C.rT = saved.rT; C.ok = saved.ok; C.update(0);
    flyTo(T1, D1, N1);
  },
  // The whole globe, turned no further than these need to lie on the near side and in the free part.
  face(list, free) {
    S.free = free; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2);
    const c = norm(list.reduce((sum, i) => add(sum, W.dir(i)), [0, 0, 0])), D1 = C.orbitD(), edge = Math.min(40, 0.12 * Math.min(free.w, free.h));
    const saved = { T: C.T, N: C.N, D: C.D, rT: C.rT, ok: C.ok };
    let T1 = homeT(), N1 = north(T1);
    const see = () => { C.T = T1; C.N = N1; C.D = D1; C.ok = false; C.update(0); return C.project(C.place(c, C.radius(eFast(W, c)))); };
    const at = see(), half = C.fpx / Math.sqrt((1 + D1) ** 2 - 1) * 0.72;   // how far from its middle a place on the globe is still seen well
    const within = (v, from, size) => Math.max(from + edge, Math.min(from + size - edge, v));
    if (dot(c, T1) < 0.55 || Math.hypot(at[0] - S.vcx, at[1] - S.vcy) > half * 1.2 || at[0] !== within(at[0], free.x, free.w) || at[1] !== within(at[1], free.y, free.h)) {
      // a little above the middle, for the ring passes in front below it
      let ox = within(S.vcx, free.x, free.w) - S.vcx, oy = within(S.vcy - half * 0.35, free.y, free.h) - S.vcy;
      const far = Math.hypot(ox, oy); if (far > half) { ox *= half / far; oy *= half / far; }
      T1 = c; N1 = north(c);
      for (let it = 0; it < 14; it++) {
        const p = see(), turn = C.dist / C.fpx;
        T1 = norm(add(add(T1, cross(N1, T1), (p[0] - S.vcx - ox) * turn * 0.8), N1, -(p[1] - S.vcy - oy) * turn * 0.8));
        N1 = Math.max(Math.abs(c[2]), Math.abs(T1[2])) > 0.9 ? norm(add(N1, T1, -dot(N1, T1))) : north(T1);   // at the poles north is every way at once
      }
    }
    C.T = saved.T; C.N = saved.N; C.D = saved.D; C.rT = saved.rT; C.ok = saved.ok; C.update(0);
    flyTo(T1, D1, N1);
  },
  freed(free) { S.free = free; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); dirty = true; },
  below(px, line = 0) {
    if (px === footBottom && line === footLine) return;
    footBottom = px; footLine = line; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); dirty = true; sched.wake();
  },
  at(i) { if (came?.on && came.there(i) < 0.5) return null; const d = W.dir(i), p = recP(i); return p[2] > C.near && C.visible(lp(d, W.er[i]), d) ? [p[0], p[1]] : null; },
  view: () => ({ T: (S.fly ? S.fly.T1 : C.T).slice(), N: (S.fly ? S.fly.N1 : C.N).slice(), D: S.fly ? S.fly.D1 : C.D }),
  giveBack: (v) => { S.free = null; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); flyTo(v.T, v.D, v.N); },
  restore: (v) => {
    S.free = null; S.fly = null; S.spin = null; S.anchor = null;
    C.T = v.T.slice(); C.N = v.N.slice(); C.D = v.D; S.logD = S.tLogD = Math.log(v.D);
    C.ok = false; C.update(0); dirty = true; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2);
  },
  move(dx, dy) { S.fly = null; C.turn(C.N, dx * C.D); C.turn(cross(C.N, C.T), dy * C.D); dirty = true; },
  zoom: (times) => zoomBy(Math.log(times)),
  zoomAt: (times, sx, sy) => {
    S.fly = null;
    const rawD = C.toGround(sx, sy, true);
    S.tLogD = Math.max(Math.log(C.Dmin), Math.min(Math.log(C.Dmax), S.tLogD - Math.log(times)));
    const d = times > 1 ? steerAnchorToLand(rawD, Math.exp(S.tLogD), false) : rawD;
    S.anchor = d ? { sx, sy, d } : null;
    dirty = true;
  },
  atMaxZoom: () => C.D <= C.Dmin * 1.08,
  atWhole: () => {
    const d = Math.exp(S.tLogD);
    if (d < C.orbitD() * 0.96 || S.wantSheet || S.morph > 0.05) return false;
    const h = homeT();
    return dot(C.T, h) >= 0.985 && dot(C.N, north(h)) >= 0.985;
  },
  hovered: () => S.hover,
  whole: () => { S.free = null; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); home(false); },
});
let footBottom = HOSTED ? 64 : 0, footLine = HOSTED ? 440 : 0;
/** The line at the foot of the app, which stands over this page: no name goes under it. */
function appFoot() {
  if (!HOSTED) return null;
  if (window.parent !== window) {
    try {
      const el = window.parent.document.querySelector('.gfoot');
      if (el) {
        const b = el.getBoundingClientRect(), f = window.frameElement.getBoundingClientRect();
        if (b.width) return { left: b.left - f.left - 4, top: b.top - f.top - 4, right: b.right - f.left + 6, bottom: b.bottom - f.top + 4 };
      }
    } catch (_) {}
  }
  return footBottom > 0 ? { left: 0, top: S.H - footBottom - 4, right: (footLine || Math.min(460, S.W * 0.45)) + 8, bottom: S.H } : null;
}
function openInArchive(i) {
  const nd = W && W.g && W.g.nodes[i];
  if (!nd) return;
  const id = nd.ref || nd.id;
  if (id && window.parent && window.parent !== window) {
    window.parent.postMessage({ type: 'graph.open', id }, '*');
  }
}
function openBook(i) {
  const el = $('#book'); el.innerHTML = fieldBook(W, i, relationsOf(i), { fmt, esc, PROV_WORD, hosted: PARAM.hosted });
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
  const openBtn = el.querySelector('[data-open]');
  if (openBtn) openBtn.addEventListener('click', () => openInArchive(i));
  el.querySelectorAll('[data-j]').forEach((li) => li.addEventListener('click', () => select(+li.dataset.j, true)));
  el.querySelectorAll('[data-m]').forEach((li) => li.addEventListener('click', () => { deselect(); const fr = frameMassif(+li.dataset.m, null); flyTo(fr.T, fr.D, fr.N); }));
  L && L.reserve('book', el);
}
function closeBook() { const el = $('#book'); el.classList.remove('on'); L && L.reserve('book', null); setTimeout(() => { if (!el.classList.contains('on')) el.hidden = true; }, 350); }

// ------------------------------------------------------------------ lettering for this pass
const toScreen = (d, _y, e) => { const p = proj(lp(d, e ?? eFast(W, d))); return p[2] > C.near ? p : [-9999, -9999, p[2], 1]; };
/** The name of the book on whose slopes record i lies, while that summit is in sight. */
function bookInSight(i) {
  const h = W.heads[W.headIndex[W.head[i]]]; if (W.type[h.node] !== 0 || h.node === i) return '';
  const p = toScreen(h.top, 0, h.e); return inInner(p[0], p[1], -10) ? W.g.nodes[h.node].label : '';
}
function labelSet() {
  const out = []; const a = arr();
  const focus = S.selected >= 0 ? S.selected : alone() ? -1 : S.hover;
  const seen = (d, e) => { const P = lp(d, e ?? eFast(W, d)); if (C.lift > 0.3 && proj(P)[2] / C.dist > 2.8) return false; return C.visible(P, d); };
  const showAllCounts = scrubbing || !!S.yearAnim;
  // orbit: the continents named; record counts appear only on hover, selection or year scrub
  // the same name goes on nearer the land when its summit is a book of that name; from the ground on it is a record as any other
  const kept = new Set();
  for (const m of W.massifs) {
    const cnt = manyOf(m); if (!cnt || a.fold[m.c]) continue;
    if (S.mode !== 'orbit' && (!m.book || S.wGround > 0.35 || focus === m.top.node || alone())) continue;
    if (!seen(m.top.top, m.top.e)) continue;
    if (S.mode !== 'orbit') { const p = toScreen(m.top.top, 0, m.top.e); if (!inInner(p[0], p[1], -10)) continue; kept.add(m.c); }
    const showCnt = showAllCounts || (!HOSTED && (S.hoverMassif === m.c || (S.selected >= 0 && W.cl[S.selected] === m.c)));   // there a name stays where it is under the pointer
    const fsMax = 19;
    const fs = Math.round(Math.max(12, Math.min(fsMax, 10 + 1.5 * Math.sqrt(m.count / 10))) * (a.promote === m.c ? 1.3 : 1) * (S.uiScale || 1));
    out.push({ id: 'm' + m.c, kind: 'massif', c: m.c, x: m.top.top, e: m.top.e, html: [esc(m.name), showCnt ? fmt(cnt) : ''], fs, pri: 1e6 + m.count + (a.promote === m.c ? 1e7 : 0), alpha: (S.portolanInk ? 1 : (a.promote >= 0 && a.promote !== m.c ? 0.72 : 1)) });
  }
  // region: the range named across its ground, the summits (counts on hover/selection), the passes on the main roads
  // when a summit is itself a record at ground level (or focused), merge its summit & record labels into one
  const visSet = new Set(S.visRecs || []);
  const mergedHeads = new Set();
  for (const h of W.heads) {
    if (h.node === focus || alone()?.has(h.node) || (S.wGround > 0.35 && visSet.has(h.node))) mergedHeads.add(h.node);
  }
  if (S.mode !== 'orbit') {
    const arA = 1 - S.wGround;
    const curM = nearestMassifTo(C.T);
    const curC = curM ? curM.c : -1;
    for (const m of W.massifs) {
      if (!manyOf(m) || a.fold[m.c] || kept.has(m.c) || (m.book && m.several)) continue;   // land with several books is not one of them
      const isCur = m.c === curC;
      const alpha = isCur ? Math.max(arA, 0.58) : arA;
      if (alpha <= 0.03) continue;
      let d = norm(add(m.dir, C.N, -m.rho * 0.45));
      const p0 = toScreen(d);
      let okPt = seen(d) && inInner(p0[0], p0[1], -16);
      // if zoomed onto a flank where the massif's canonical centre sits off-screen, anchor inside the visible portion of this massif
      if (!okPt && isCur) {
        const cands = [m.top.top, m.dir, norm(add(scl(C.T, 0.72), m.dir, 0.28)), C.T];
        for (const cd of cands) {
          const pc = toScreen(cd);
          if (seen(cd) && inInner(pc[0], pc[1], -24)) { d = cd; okPt = true; break; }
        }
      }
      if (!okPt) continue;
      out.push({ id: 'a' + m.c, kind: 'area', c: m.c, x: d, html: [esc(m.name)], pri: 1.6e6 + m.count + (a.promote === m.c ? 2e6 : 0) + (isCur ? 5e5 : 0), alpha });
    }
    const majorOnly = C.D > 1.05;
    for (const h of W.heads) {
      const cnt = manyOf(h); if (!cnt || a.fold[h.cluster]) continue;
      if (mergedHeads.has(h.node) || (W.massifs[h.cluster].book && W.massifs[h.cluster].top === h)) continue;
      const i = h.node;
      if (majorOnly && i !== focus && W.massifs[h.cluster].top !== h && cnt < 10) continue;
      const d = h.peak ? h.top : W.dir(i), e = h.peak ? h.e : W.er[i];
      if (!seen(d, e)) continue;
      const showCnt = showAllCounts || i === focus;
      out.push({ id: 'h' + i, kind: 'summit', x: d, e, node: i, peak: h.peak, html: [esc(fitName(alone() ? W.g.nodes[i].label : ownName(W.g.nodes[i].label, W.massifs[W.cl[i]].name), alone() ? 46 : 38)), showCnt ? fmt(cnt) : ''], prov: W.prov[i], pri: 5e5 + cnt, alpha: 1 });
    }
    if (S.wRegion > 0.05 && focus < 0) for (const k of (S.routeTop || [])) { const r = W.routes[k]; if (!r.pass || manyOf(r) < 2) continue; if (!seen(r.pass.d, r.pass.e)) continue; const showCnt = showAllCounts || S.hoverRoute === k; out.push({ id: 'r' + k, kind: 'pass', x: r.pass.d, e: r.pass.e, html: [showCnt ? fmt(manyOf(r)) : ''], pri: 3e5 + manyOf(r), alpha: 1 }); }
  }
  // on the way down, the best tied of what lies in sight: the nearer, the more of them
  const coming = S.mode !== 'orbit' && S.wGround <= 0.05 && S.selected < 0 && !alone() ? Math.round(64 * ss(1.0, 2.8, S.rel)) : 0;
  // ground: records along the contours they live on, each with its own sentence if it has one
  if (S.wGround > 0.05 || focus >= 0 || alone() || coming) {
    const rec = (i, pri, alpha, isFocus) => {
      const p = recP(i); if (!inInner(p[0], p[1], -4) || p[2] < C.near) return;
      const depth = p[2] / C.dist; if (!isFocus && C.lift > 0.3 && depth > 2.2) return;
      if (!seen(W.dir(i), W.er[i])) return;
      const n = W.g.nodes[i]; const html = [esc(fitName(alone() ? n.label : ownName(ownName(n.label, W.massifs[W.cl[i]].name), bookInSight(i)), isFocus ? 60 : 46))];
      if (S.wGround > 0.5 && W.real[i] && (isFocus || depth < 1.6)) { const s = sentenceOf(i); if (s && !quotesAlready(n.label, s)) html.push(esc(s)); }
      const h = W.head[i] === i ? W.heads[W.headIndex[i]] : null;
      const countHtml = h && manyOf(h) && ((isFocus && !HOSTED) || showAllCounts) ? fmt(manyOf(h)) : '';
      out.push({ id: 'n' + i, kind: 'record', x: W.dir(i), e: W.er[i], node: i, html, countHtml, isSummit: !!h, prov: W.prov[i], real: W.real[i], pri: h ? Math.max(pri, 5e5 + manyOf(h)) : pri, alpha, focus: isFocus, rot: S.wGround > 0.5 ? contourAngle(i) : 0 });
    };
    if (S.wGround > 0.05) for (const i of S.visRecs || []) { if (W.head[i] === i && !mergedHeads.has(i)) continue; if (i === focus) continue; rec(i, (W.real[i] ? 2e4 : 0) + W.deg[i] * 10 + (S.neigh.has(i) ? 1e5 : 0), S.wGround, false); }
    if (coming) for (const i of (S.visRecs || []).filter((i) => W.head[i] !== i && i !== focus && !S.neigh.has(i)).sort((i, j) => W.deg[j] - W.deg[i] || i - j).slice(0, coming)) rec(i, 1e4 + W.deg[i], 1, false);
    if (alone()) { let left = 24; for (const j of S.neigh) if (left-- > 0) rec(j, 9e6, 1, true); }
    if (focus >= 0) { for (const j of S.neigh) if ((W.head[j] !== j || S.wRegion + S.wGround < 0.3) && !mergedHeads.has(j)) rec(j, 1.5e5 + W.deg[j], 1, false); rec(focus, 9e6, 1, true); }
  }
  // the agents' figures: names of seas, ranges and passes, notes, expedition titles — in the agent's ink, with its siglum
  // sea names are fitted to water inside their basin and follow the basin's long axis where there is room
  const inside = (d) => { const E = C.Ew, L0 = Math.hypot(E[0], E[1], E[2]); return (d[0] * E[0] + d[1] * E[1] + d[2] * E[2]) / L0 > 1 / L0 + 0.07 * (1 - S.morph); };
  const seaValid = (sx, sy, dx, dy, w, h, rot) => {
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const E = C.Ew, EL = Math.hypot(E[0], E[1], E[2]);
    const minDot = 1 / EL + 0.055 * (1 - S.morph);
    const samples = [
      [dx + w * 0.06, dy + h * 0.5], [dx + w * 0.28, dy + h * 0.5], [dx + w * 0.5, dy + h * 0.5],
      [dx + w * 0.72, dy + h * 0.5], [dx + w * 0.94, dy + h * 0.5],
      [dx + w * 0.5, dy + h * 0.15], [dx + w * 0.5, dy + h * 0.85],
    ];
    for (const [lx, ly] of samples) {
      const px = sx + lx * cs - ly * sn, py = sy + lx * sn + ly * cs;
      const d = C.toGround(px, py, true);
      if (!d) return false;
      if (S.morph < 0.5 && (d[0] * E[0] + d[1] * E[1] + d[2] * E[2]) / EL < minDot) return false;
      if (eFast(W, d) >= W.seaLevel * 0.96) return false;
    }
    return true;
  };
  for (const [k, n] of a.names.entries()) {
    let anchorD = n.d;
    if (came?.on && n.kind === 'range' && n.c >= 0 && W.massifs[n.c] && !manyOf(W.massifs[n.c])) continue;   // no name before the mountains
    // in orbit mode, offset agent range names gently onto the massif flank so they never merge across the summit triangle with the massif title
    if (n.kind === 'range' && S.mode === 'orbit' && n.c >= 0 && W.massifs[n.c]) {
      const m = W.massifs[n.c];
      const offS = norm(add(m.top.top, C.N, -Math.max(0.055, m.rho * 0.36)));
      const offN = norm(add(m.top.top, C.N, Math.max(0.055, m.rho * 0.36)));
      if (seen(offS) && inside(offS)) anchorD = offS;
      else if (seen(offN) && inside(offN)) anchorD = offN;
    }
    if (!seen(anchorD) || !inside(anchorD)) continue;
    const ag = agentOf(n.agent);
    let rot = 0;
    if (n.kind === 'sea' && n.axis && (n.elong || 1) > 1.12) {
      const pa = toScreen(norm(add(n.d, n.axis, -0.04)), 0, W.seaLevel);
      const pb = toScreen(norm(add(n.d, n.axis, 0.04)), 0, W.seaLevel);
      if (pa[2] > C.near && pb[2] > C.near) {
        rot = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]);
        if (rot > Math.PI / 2) rot -= Math.PI;
        if (rot < -Math.PI / 2) rot += Math.PI;
        rot = Math.max(-1.05, Math.min(1.05, rot));
      }
    }
    out.push({ id: 'an' + k + n.text, kind: 'aname', sub: n.kind, x: anchorD, e: n.kind === 'sea' ? W.seaLevel : undefined, html: [esc(n.text), ag.sig], agent: ag.key, pri: 2e6, alpha: 1, rot, valid: n.kind === 'sea' ? seaValid : null });
  }
  for (const [k, n] of a.notes.entries()) { if (!seen(n.d)) continue; const ag = agentOf(n.agent); out.push({ id: 'no' + k, kind: 'anote', x: n.d, html: [esc(n.text), ag.sig], agent: ag.key, pri: 1.9e6, alpha: 1 }); }
  for (const [k, x] of a.inks.entries()) {
    const r = W.routes[x.legs[0]];
    const Np = r.pts.length;
    let idx = Math.floor(Np * 0.50), d = r.pts[idx];
    for (const frac of [0.50, 0.62, 0.38, 0.28]) {
      const qi = Math.max(1, Math.min(Np - 2, Math.floor(Np * frac)));
      const qd = r.pts[qi];
      if (!seen(qd)) continue;
      const qp = toScreen(qd);
      if (inInner(qp[0], qp[1], -40)) { idx = qi; d = qd; break; }
    }
    if (!seen(d)) continue;
    const pA = toScreen(r.pts[Math.max(0, idx - 2)]);
    const pB = toScreen(r.pts[Math.min(Np - 1, idx + 2)]);
    let tx = pB[0] - pA[0], ty = pB[1] - pA[1];
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const rn = [-ty, tx, tx, ty];
    const ag = agentOf(x.agent);
    out.push({ id: 'ik' + k, kind: 'aname', sub: 'ink', x: d, rn, html: [esc(x.title), ag.sig], agent: ag.key, pri: 1.95e6, alpha: 1 });
  }
  if (S.selected >= 0 || alone()) for (const it of out) { if (it.kind === 'massif' || it.kind === 'aname' || it.kind === 'anote' || it.node === S.selected) continue; if (S.neigh.has(it.node)) { it.pri *= 4; continue; } it.alpha *= it.kind === 'summit' ? 0.7 : it.kind === 'pass' ? 0.3 : 0; }   // what recedes can still be read, or is not there
  for (const g of S.ports || []) out.push({ id: 'port' + g.c, kind: 'port', sx: g.x, sy: g.y, html: [esc(W.massifs[g.c].name), fmt(g.n)], pri: 8e6 + g.n, alpha: 1, side: g.x > S.vr - 30 ? 'r' : g.x < S.vl + 30 ? 'l' : g.y < S.vt + 30 ? 't' : 'b' });
  return out;
}
// relief's overprint at the zoom ceiling: a label that already carries its quotation got the quotation again as a second line
function quotesAlready(label, s) { const a = label.toLowerCase().replace(/[“”"'‘’…]/g, ''), b = s.toLowerCase().replace(/[“”"'‘’…]/g, '').slice(0, 14); return /[“"‘'—]/.test(label) || a.includes(b); }
function contourAngle(i) {
  const d = W.dir(i), h = W.sig[2]; const E1 = cross(C.N, d), E2 = cross(d, E1);
  const gx = eFast(W, norm(add(d, E1, h))) - eFast(W, norm(add(d, E1, -h))), gy = eFast(W, norm(add(d, E2, h))) - eFast(W, norm(add(d, E2, -h)));
  const gl = Math.hypot(gx, gy); if (gl < 1e-6) return 0;
  const t = add(scl(E1, -gy / gl), E2, gx / gl);
  const pa = toScreen(norm(add(d, t, -h * 2)), 0, W.er[i]), pb = toScreen(norm(add(d, t, h * 2)), 0, W.er[i]);
  let ang = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
  return Math.max(-0.6, Math.min(0.6, ang));
}
const sentCache = new Map();
function sentenceOf(i) {
  const ref = W.g.nodes[i].ref; if (sentCache.has(ref)) return sentCache.get(ref);
  let s = null; const q = quoteFor(A, ref);
  if (q) { const t = q.text.replace(/<[^>]+>/g, ''); const m = t.match(/^(.{20,86}?[.!?;:])(\s|$)/); s = m ? m[1] : (t.length > 80 ? t.slice(0, 78).replace(/\s+\S*$/, '') + '…' : t); if (!/^[“"‘']/.test(s)) s = '“' + s + '”'; }
  sentCache.set(ref, s); return s;
}
/** Your notes on the ring, where one is large enough to cover a letter: names keep clear of them as they do of the routes. */
function notesInFront(pts) {
  const at = mine.state().notes;
  for (let k = 0; at && k < at.count; k++) {
    const x = at.x[k], y = at.y[k], r = at.r[k];
    if (at.seen[k] > 0.3 && r > 2.5) pts.push(x, y, x - r, y, x + r, y, x, y - r, x, y + r);
  }
  return pts;
}
function routeScreenPoints() {
  const pts = []; if (S.wGround > 0.7) return pts;
  const maxX = S.W + 10, maxY = S.H + 10;
  const sample = (list) => {
    for (const sp of list || []) {
      const a = sp.pts;
      for (let q = 1; q < sp.len; q++) {
        const ax = a[(q - 1) * 2], ay = a[(q - 1) * 2 + 1], bx = a[q * 2], by = a[q * 2 + 1];
        if (ax !== ax || bx !== bx) continue;
        if ((ax < -10 && bx < -10) || (ax > maxX && bx > maxX) || (ay < -10 && by < -10) || (ay > maxY && by > maxY)) continue;
        const dx = bx - ax, dy = by - ay;
        const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
        const inv = 1 / n;
        for (let s = 0; s < n; s++) {
          const x = ax + dx * s * inv, y = ay + dy * s * inv;
          if (x > -10 && y > -10 && x < maxX && y < maxY) pts.push(x, y);
        }
      }
    }
  };
  sample(S.routeScreen);
  sample(S.inkScreen);
  return pts;
}

// ------------------------------------------------------------------ chrome: the title block, the agent's stamp, the vertical scale, the cartouche
function writeChrome() {
  updateChrome();
}
function updateChrome() {
  if (!AG) return;
  const a = arr(); const st = $('#stamp'); const ag = a.by ? agentOf(a.by) : null; const prop = AG.G.proposal;
  document.body.classList.toggle('arranged', !!ag && !S.untouched);
  document.body.classList.toggle('plate-portolan', a.plate === 'portolan' && !S.untouched);
  for (const k of Object.keys(AGENTS)) document.body.classList.toggle('by-' + k, !!ag && ag.key === k && !S.untouched);
  if (S.untouched) {
    st.hidden = false;
    st.innerHTML = `<span class="u">Untouched</span> · <button type="button" class="link" data-act="untouched">Return</button>`;
  } else if (ag) {
    st.hidden = false;
    st.innerHTML = `<span class="lz" style="--ac:${ag.col}">${ag.sig}</span><span class="who" style="color:${ag.col}">${prop ? 'Proposed' : 'Arranged'} by ${ag.name}</span> · <button type="button" class="link" data-act="errata">Errata</button> · <button type="button" class="link" data-act="untouched">Untouched</button>`;
  } else {
    st.hidden = true;
    st.innerHTML = '';
  }
  st.style.setProperty('--ac', ag && !S.untouched ? ag.col : 'rgba(30,20,14,.7)');
  st.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    userInput();
    if (b.dataset.act === 'errata') toggleLeaf('errata');
    if (b.dataset.act === 'untouched') setUntouched(!S.untouched);
  }));
  // the vertical scale: shown only when an agent has exaggerated heights
  const vs = $('#vscale');
  if (a.exag !== 1 && a.exagBy && !S.untouched) {
    const eg = agentOf(a.exagBy);
    vs.hidden = false;
    vs.innerHTML = `Heights <b>×${a.exag}</b> · <span style="color:${eg.col}">${eg.name}</span> <span class="lz" style="--ac:${eg.col}">${eg.sig}</span>`;
    vs.classList.add('changed'); vs.style.setProperty('--ac', eg.col);
  } else {
    vs.hidden = true; vs.innerHTML = ''; vs.classList.remove('changed');
  }
  // the cartouche of a published sheet
  const ct = $('#cartouche');
  if (a.sheet && !S.untouched) { const sg = agentOf(a.sheet.agent); const styleNote = a.plate === 'vellum' ? 'Swiss vellum plate' : a.plate === 'portolan' ? 'Florentine portolan folio' : a.plate === 'copperplate' ? 'Smoked copperplate orrery' : (a.atmo && a.atmo !== 'clear' ? a.atmo : (a.projection === 'sheet' ? 'Lambert azimuthal equal-area' : 'Orthographic globe')); ct.innerHTML = `<div class="sn">Sheet ${AG.roman(a.sheet.n)}</div><div class="tt">${esc(a.sheet.title)}</div><div class="by" style="color:${sg.col}"><span class="lz" style="--ac:${sg.col}">${sg.sig}</span> surveyed by ${sg.name} · ${esc(a.sheet.date || new Date().toLocaleDateString('sv'))}</div><div class="tech">${styleNote} · heights ×${a.exag} · sun ${Math.round(a.light.alt)}° from the ${AG.compass(a.light.az)} · ${fmt(W.N)} records</div>`; ct.hidden = false; ct.style.setProperty('--ac', sg.col); }
  else ct.hidden = true;
  if (S.legend) buildLegend();
}
function buildLegend() {
  const land = `<span class="strata">${STRATA_HEX.map((h) => `<i style="background:${h}"></i>`).join('')}</span>`;
  writeKey(mine.whole || W.g, {
    name: 'Planet', notes: ringSample(), strand: thread('#fff6df', 'rgb(14, 12, 20)'),
    things: [[land, 'more things, higher land'], ['<svg class="ms" width="14" height="14" viewBox="0 0 14 14"><path d="M7 2.5L12 11.5H2z" fill="#1b1512" stroke="#f3eedb" stroke-width="1.2"/></svg>', 'summit of a book']],
    thing: (t) => markSample(TYPE_NAMES.indexOf(t), true),
    hand: (p) => { const k = PROV_NAMES.indexOf(p); return markSample(2, true, k) + lineSample(KIND.echoes, k, 34); },
    ties: [[routeSample(), 'many ties together']],
    tie: (k) => lineSample(KIND[k], k === 'inferred' ? 2 : 1),
  });
}
/** A piece of the ring: ruled lines, and a note here and there on them. */
function ringSample() {
  const lines = [5, 9, 13].map((y) => `<path d="M0 ${y}H54" stroke="#f3ead2" stroke-opacity=".5" stroke-width=".7"/>`), dots = [[7, 5], [19, 13], [24, 5], [33, 9], [44, 13], [48, 5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.7" fill="#fffaf0"/>`);
  return `<svg class="ring" width="54" height="18" viewBox="0 0 54 18"><rect width="54" height="18" fill="#0f0d15"/>${lines.join('')}${dots.join('')}</svg>`;
}
function routeSample() { return `<svg class="ls" width="54" height="14" viewBox="0 0 54 14"><line x1="3" y1="7" x2="51" y2="7" stroke="#f3eedb" stroke-width="7" stroke-linecap="round"/><line x1="3" y1="7" x2="51" y2="7" stroke="rgb(31,39,92)" stroke-width="4" stroke-linecap="round"/></svg>`; }

// ------------------------------------------------------------------ leaves: legend, errata, brief, commission, proposal
const LEAVES = ['legend', 'errata', 'brief', 'commission'];
let errataIdleTimer = 0, errataHover = false;
function scheduleErrataCollapse() {
  clearTimeout(errataIdleTimer);
  if (PARAM.errata || S.showJSON || errataHover) return;
  const el = $('#errata');
  if (!el.classList.contains('on')) return;
  errataIdleTimer = setTimeout(() => {
    if (!errataHover && !S.showJSON && $('#errata').classList.contains('on')) toggleLeaf('errata', false);
  }, 6500);
}
$('#legend').addEventListener('click', (e) => { if (e.target.closest('.shut')) toggleLeaf('legend', false); });
$('#errata').addEventListener('pointerenter', () => { errataHover = true; clearTimeout(errataIdleTimer); });
$('#errata').addEventListener('pointerleave', () => { errataHover = false; scheduleErrataCollapse(); });
$('#errata').addEventListener('pointerdown', scheduleErrataCollapse);
$('#errata').addEventListener('wheel', scheduleErrataCollapse, { passive: true });
function toggleLeaf(name, on) {
  if (PARAM.hosted && name !== 'legend') return;
  const el = $('#' + name); on = on ?? !el.classList.contains('on');
  if (on) for (const n of LEAVES) if (n !== name && (n === 'legend' || n === 'errata') && (name === 'legend' || name === 'errata')) { $('#' + n).classList.remove('on'); L && L.reserve(n, null); }
  el.classList.toggle('on', on); L && L.reserve(name, on ? el : null);
  labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); if (sched) sched.nudge(); // the names make room for it
  if (name === 'legend') { S.legend = on; if (on) buildLegend(); }
  if (name === 'errata') { if (on) { renderErrata(); scheduleErrataCollapse(); } else clearTimeout(errataIdleTimer); }
  if (name === 'brief' && on) $('#brief pre').textContent = AG.brief();
  if (name === 'commission') {
    if (on) { comTarget = here(); renderCommission(); }
    else comTarget = null;
  }
}
function renderErrata() {
  const el = $('#errata'); if (!el.classList.contains('on') || !AG) return;
  const G = AG.G; let n = 0;
  const rows = G.log.filter((e) => !e.quiet).map((e) => { const ag = agentOf(e.agent) || { name: e.agent, col: '#555', sig: '?' }; n++; return `<li class="${e.ok ? '' : 'refused'}${e.proposal ? ' prop' : ''}"><span class="no">§${n}</span> <span class="lz" style="--ac:${ag.col}">${ag.sig}</span> <span class="who" style="color:${ag.col}">${ag.name}</span> ${esc(e.say || e.d.verb)}${e.d.reason ? `<div class="why">“${esc(e.d.reason)}”</div>` : ''}</li>`; }).join('');
  const views = G.views.map((v, k) => `<li data-v="${k}"><span class="caps">${esc(v.name)}</span> <i>${v.agent ? 'by ' + agentOf(v.agent).name : 'as surveyed'}</i></li>`).join('');
  const sheets = G.sheets.map((s, k) => `<li data-s="${k}"><span class="caps">Sheet ${AG.roman(k + 1)}</span> ${esc(s.title)} <i>${agentOf(s.agent).name}</i></li>`).join('');
  el.innerHTML = `<h3>Errata</h3>
  <ol class="log">${rows || '<li class="none">No agent changes yet. Press <b>R</b> to commission a survey.</li>'}</ol>
  <div class="btns"><button data-a="back">Step back</button><button data-a="keep">Keep as a named view</button><button data-a="revert">Revert all</button><button data-a="json">${S.showJSON ? 'Hide' : 'View'} the JSON</button></div>
  ${S.showJSON ? `<pre class="json">${esc(AG.json())}</pre>` : ''}
  ${sheets ? `<h4>Published sheets</h4><ul class="vl">${sheets}</ul>` : ''}
  ${views ? `<h4>Kept views</h4><ul class="vl">${views}</ul>` : ''}`;
  el.querySelectorAll('button[data-a]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.a;
    if (k === 'back') { const e = AG.stepBack(); flash(e ? `Stepped back: ${e.say}` : 'Nothing to step back.', 3); }
    if (k === 'keep') { const hc = here().c; const mName = hc >= 0 && W.massifs[hc] ? W.massifs[hc].name : 'open sea'; const name = (AG.arr.sheet && AG.arr.sheet.title) || (AG.arr.by ? `${agentOf(AG.arr.by).name}’s survey of ${mName}` : `As surveyed, over ${mName}`); const v = AG.keep(name); flash(`Kept as “${v.name}”.`, 3); }
    if (k === 'revert') { if (S.untouched) { S.untouched = false; document.body.classList.remove('untouched'); } AG.revertAll(); flash('Reverted all agent changes.', 3.5); }
    if (k === 'json') { S.showJSON = !S.showJSON; renderErrata(); scheduleErrataCollapse(); }
  }));
  el.querySelectorAll('[data-v]').forEach((li) => li.addEventListener('click', () => AG.openView(AG.G.views[+li.dataset.v])));
  el.querySelectorAll('[data-s]').forEach((li) => li.addEventListener('click', () => { const s = AG.G.sheets[+li.dataset.s]; AG.openView(s); }));
}
let comAgent = 'claude-code', comTarget = null;
function renderCommission() {
  const el = $('#commission'); const h = comTarget || (comTarget = here());
  const tname = h.i >= 0 ? `“${short(W.g.nodes[h.i].label, 46)}”` : (h.c >= 0 && W.massifs[h.c] ? W.massifs[h.c].name : 'open water');
  el.innerHTML = `<h3>Commission a survey</h3><div class="tg">of <b>${esc(tname)}</b> <i>(locked to your subject until closed)</i></div>
  <div class="ags">${Object.values(AGENTS).map((a) => `<button class="ag ${comAgent === a.key ? 'on' : ''}" data-ag="${a.key}" style="--ac:${a.col}"><span class="lz" style="--ac:${a.col}">${a.sig}</span> ${a.name} <i>${a.temper}</i></button>`).join('')}</div>
  <ul class="asks">${Object.entries(AG.REQUESTS).map(([k, r]) => `<li data-ask="${k}">${r.label}${r.any ? '' : ' <i>(from where you are)</i>'}</li>`).join('')}</ul>
  <p class="small">The request is composed into directives from the data, in the agent’s own hand, and run through the same executor a model would use (<code>graph.direct</code>).</p>`;
  el.querySelectorAll('[data-ag]').forEach((b) => b.addEventListener('click', () => { comAgent = b.dataset.ag; renderCommission(); }));
  el.querySelectorAll('[data-ask]').forEach((li) => li.addEventListener('click', () => { const chosen = comTarget || here(); toggleLeaf('commission', false); commission(comAgent, li.dataset.ask, chosen.i >= 0 ? { record: chosen.i } : { massif: chosen.c }); }));
}
function commission(agent, ask, target) { if (S.untouched) setUntouched(false); if (!PARAM.errata && $('#errata').classList.contains('on')) toggleLeaf('errata', false); const list = AG.compose(ask, agent, target); return AG.direct(list); }
function renderProposal() {
  const el = $('#proposal'); const p = AG && AG.G.proposal;
  if (!p) { el.classList.remove('on'); document.body.classList.remove('proposing'); return; }
  const ag = agentOf(p.agent);
  el.innerHTML = `<div class="hd"><span class="lz" style="--ac:${ag.col}">${ag.sig}</span> <b style="color:${ag.col}">${ag.name}</b> proposes · <i>${esc(AG.REQUESTS[p.ask].label.toLowerCase())}</i></div><div class="q">${esc(p.why)}</div><div class="btns"><button data-k="keep">Keep</button><button data-k="dismiss">Dismiss</button><span class="n">${p.list.length} directives · nothing kept until you say</span></div>`;
  el.classList.add('on'); document.body.classList.add('proposing'); el.style.setProperty('--ac', ag.col);
  el.querySelector('[data-k="keep"]').addEventListener('click', () => {
    AG.keepProposal();
    flash(`Kept: ${ag.name}’s arrangement stays.`, 3);
    if (S.ambient && amb.act === 'propose') { amb.act = null; after(3, nextAct, 'ambient'); }
  });
  el.querySelector('[data-k="dismiss"]').addEventListener('click', () => {
    AG.dismiss();
    flash('Dismissed: the sheet is as it was.', 2.5);
    if (S.ambient && amb.act === 'propose') { amb.act = null; after(2.5, nextAct, 'ambient'); }
  });
}
function proposeNow(agent, ask) {
  hideCaption();
  const ag = agentOf(agent) || agentOf(['claude-code', 'codex', 'antigravity'][Math.floor(Math.random() * 3)]);
  const h = here(); const m = h.c >= 0 ? W.massifs[h.c] : null;
  if (!m) return;
  const why = { waters: `The water around ${m.name} has no names; I can name it from what borders it.`, present: `${m.name} reads better from another side and in another light.`, expedition: `There is a road out of ${m.name} worth walking.`, strata: `${m.name}’s layers are the story here.`, farside: `Nobody has looked at the other side of the world from ${m.name}.` }[ask] || 'A suggestion.';
  AG.propose(ag.key, ask, { massif: h.c }, ag.key === 'codex' ? why.replace(/;.*$/, '.') + ' Measured, not guessed.' : why);
}

// the place an agent's request is about: the held record, else the massif under the pointer, else the one at the centre of view
function here() {
  if (S.selected >= 0) return { i: S.selected, c: W.cl[S.selected], d: W.dir(S.selected) };
  if (S.hoverMassif >= 0) return { i: -1, c: S.hoverMassif, d: W.massifs[S.hoverMassif].top.top };
  if (!W.massifs.length) return { i: -1, c: -1, d: C.T.slice() };
  let b = 0, bd = Infinity; for (const m of W.massifs) { const a = angle(C.T, m.dir) - m.rho * 0.5; if (a < bd) { bd = a; b = m.c; } }
  return { i: -1, c: b, d: C.T.slice() };
}
function latlon(d) { const la = Math.asin(Math.max(-1, Math.min(1, d[2]))) * 180 / Math.PI, lo = Math.atan2(d[1], d[0]) * 180 / Math.PI; return `${Math.abs(la).toFixed(0)}°${la >= 0 ? 'N' : 'S'} ${Math.abs(lo).toFixed(0)}°${lo >= 0 ? 'E' : 'W'}`; }
function visibleMassifs() { return W.massifs.filter((m) => { const P = lp(m.top.top, m.top.e); if (!C.visible(P, m.top.top)) return false; const p = proj(P); return inInner(p[0], p[1]); }).sort((p, q) => q.count - p.count).map((m) => m.c); }
// what the agents' executor may call on: the camera, the years, the clock, the fades
function agentCtx() {
  return {
    W, S, A, REDUCED, here, sentenceOf, after, now: () => S.time, yearIndex: yIdx, band, cam: () => C, latlon, visibleMassifs,
    camState: () => ({ T: (S.fly ? S.fly.T1 : C.T).slice(), N: (S.fly ? S.fly.N1 : C.N).slice(), D: S.fly ? S.fly.D1 : C.D, selected: S.selected, year: S.year, ownerProjection: S.ownerProjection }),
    clearOwnerProjection: () => { S.ownerProjection = null; },
    setWantSheet: (on) => { S.wantSheet = !!on; },
    restoreOwnerProjection: (p) => { S.ownerProjection = p ?? null; dirty = true; },
    restoreYear: (yr) => { S.yearAnim = null; if (typeof yr === 'number') { S.year = yr; dirty = true; } },
    clearUntouched: () => { if (S.untouched || S.arrangedCam) { S.untouched = false; S.arrangedCam = null; document.body.classList.remove('untouched'); } },
    clearFlash: () => { clearTimeout(flashT); $('#flash').classList.remove('on'); },
    restoreCam: (c, instant) => {
      if (!c) return;
      S.spin = null; S.anchor = null; S.yearAnim = null;
      S.ownerProjection = c.ownerProjection ?? null;
      if (typeof c.year === 'number' && Math.abs(S.year - c.year) > 1e-3) { S.year = c.year; dirty = true; }
      if (typeof c.selected === 'number' && c.selected !== S.selected) {
        if (c.selected >= 0) select(c.selected, false);
        else deselect();
      }
      if (instant || REDUCED) {
        C.T = c.T.slice(); C.N = c.N.slice(); C.D = c.D;
        S.logD = S.tLogD = Math.log(C.D); S.fly = null; C.update(0); dirty = true;
      } else {
        flyTo(c.T, c.D, c.N, { T: 0.75 });
      }
    },
    orient(t, dist, heading, over, agentKey) {
      let D1 = Dfor(dist, t.i >= 0 ? -1 : t.c); if (dist === 'region' && t.i >= 0) D1 = 0.22;
      let T1 = t.d;
      let N1 = null;
      if (heading === 'north') N1 = north(T1);
      else if (heading === 'route') { let best = -1, bc = 0; for (const k of W.routesOfMassif[t.c] || []) { const r = W.routes[k]; if (r.count > bc) { bc = r.count; best = r.a === t.c ? r.b : r.a; } } if (best >= 0) N1 = toward(T1, W.massifs[best].dir); }
      else if (typeof heading === 'number') { const n0 = north(T1); N1 = rot(n0, T1, heading * Math.PI / 180); }
      if (dist === 'region' && t.i < 0 && t.c >= 0 && t.sea === undefined) {
        const fr = frameMassif(t.c, N1);
        T1 = fr.T; N1 = fr.N; D1 = fr.D;
      }
      if (dist === 'ground' && N1) T1 = norm(add(T1, N1, -C.Dmin * 1.4));
      if (over <= 0.3) { C.T = T1; if (N1) C.N = N1; C.D = D1; S.logD = S.tLogD = Math.log(D1); S.fly = null; C.update(0); dirty = true; return over <= 0 ? 0 : 0.25; }
      return flyTo(T1, D1, N1, { T: Math.max(over, 1.2) }) + 0.2;
    },
    tour(stops, dist, dwell, fast, instant) {
      if (instant) {
        const s = stops[stops.length - 1];
        if (s) {
          const fr = dist === 'region' && s.i < 0 && s.c >= 0 ? frameMassif(s.c, null) : { T: s.d, N: null, D: Dfor(dist, s.i >= 0 ? -1 : s.c) };
          C.T = fr.T; if (fr.N) C.N = fr.N; C.D = fr.D; S.logD = S.tLogD = Math.log(fr.D); S.fly = null; C.update(0); dirty = true;
        }
        return 0;
      }
      let t = 0;
      for (const s of stops) {
        const st = t;
        after(st, () => {
          const fr = dist === 'region' && s.i < 0 && s.c >= 0 ? frameMassif(s.c, null) : { T: s.d, N: null, D: Dfor(dist, s.i >= 0 ? -1 : s.c) };
          if (fast) { C.T = fr.T; if (fr.N) C.N = fr.N; C.D = fr.D; S.logD = S.tLogD = Math.log(fr.D); C.update(0); dirty = true; }
          else flyTo(fr.T, fr.D, fr.N, { T: 2.6 });
        }, 'agent');
        t += (fast ? 0.25 : 2.6) + dwell;
      }
      return t;
    },
    years(from, to, over) { if (over <= 0) { S.year = Math.min(Y1 + 0.999, to + 0.999); S.yearAnim = null; return 0.3; } S.yearAnim = { from: from - 0.6, to: Math.min(Y1 + 0.999, to + 0.999), t: 0, T: over }; return over; },
    fade(name, over) { S.tau[name] = over / 4; },
    fadeAll(over) { for (const n of Object.keys(S.tau)) S.tau[n] = over / 4; },
    cancel() { for (let k = timeline.length - 1; k >= 0; k--) if (timeline[k].tag === 'agent') timeline.splice(k, 1); S.fly = null; S.yearAnim = null; S.year = Y1 + 0.999; },
    refused(e) { flash(`Refused — ${agentOf(e.agent)?.name || e.agent} asked to ${e.d.verb}: ${String(e.why || '').replace(/\.$/, '')}.`, 4.5); },
  };
}

// ------------------------------------------------------------------ search
let results = [], rSel = 0, sIndex = null;
function openSearch() { const s = $('#search'); s.hidden = false; const inp = $('#search input'); inp.value = ''; renderResults(''); setTimeout(() => inp.focus(), 0); L.reserve('search', s); }
function closeSearch() { $('#search').hidden = true; $('#search input').blur(); L.reserve('search', null); }
function renderResults(q) {
  if (!sIndex) sIndex = W.g.nodes.map((n) => n.label.toLowerCase());
  q = q.trim().toLowerCase(); results = [];
  if (q) {
    for (const m of W.massifs) if (m.name.toLowerCase().includes(q)) results.push({ m: m.c });
    const hits = []; for (let i = 0; i < W.N; i++) { const p = sIndex[i].indexOf(q); if (p >= 0) hits.push([i, (W.real[i] ? 0 : 1e4) + (p === 0 ? 0 : 100) - W.deg[i] * 0.01]); }
    hits.sort((a, b) => a[1] - b[1]); for (const [i] of hits.slice(0, 9)) results.push({ n: i });
  }
  rSel = 0;
  $('#results').innerHTML = results.slice(0, 9).map((r, k) => r.m !== undefined ? `<li class="${k === 0 ? 'sel' : ''}" data-k="${k}"><span class="caps">${esc(W.massifs[r.m].name)}</span> <i>massif · ${fmt(W.size[r.m])} records</i></li>`
    : `<li class="${k === 0 ? 'sel' : ''}" data-k="${k}">${markSample(W.type[r.n], W.real[r.n])} ${esc(short(W.g.nodes[r.n].label, 54))} <i>${esc(W.massifs[W.cl[r.n]].name)}</i></li>`).join('') || (q ? '<li class="none">no place by that name</li>' : '<li class="none">a record, a work, a massif…</li>');
  $('#results').querySelectorAll('li[data-k]').forEach((li) => li.addEventListener('click', () => { rSel = +li.dataset.k; goResult(); }));
}
function goResult() { const r = results[rSel]; if (!r) return; closeSearch(); if (r.m !== undefined) { deselect(); const fr = frameMassif(r.m, null); flyTo(fr.T, fr.D, fr.N); } else select(r.n, true); }
$('#search input').addEventListener('input', (e) => renderResults(e.target.value));
$('#search input').addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) { e.stopPropagation(); return; }
  if (e.key === 'Enter') { e.preventDefault(); goResult(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); rSel = Math.max(0, Math.min(results.length - 1, rSel + (e.key === 'ArrowDown' ? 1 : -1))); $('#results').querySelectorAll('li').forEach((li, k) => li.classList.toggle('sel', k === rSel)); }
  e.stopPropagation();
});

// ------------------------------------------------------------------ keys
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (S.ambient) { stopAmbient(); if (!['a', 'A'].includes(e.key)) return; }
  const k = e.key;
  if (k === '/') { e.preventDefault(); openSearch(); return; }
  if (k === 'Escape') { if (!$('#search').hidden) closeSearch(); else if ($('#commission').classList.contains('on')) toggleLeaf('commission', false); else if (S.selected >= 0) deselect(); else if (S.legend) toggleLeaf('legend', false); else if ($('#errata').classList.contains('on')) toggleLeaf('errata', false); else home(false); return; }
  if (k === 'Backspace') { e.preventDefault(); const ev = AG.stepBack(); flash(ev ? `Stepped back: ${ev.say}` : 'Nothing to step back.', 2.8); return; }
  if (k === 'd' || k === 'D') { toggleDecor(); return; }
  if (k === 'u' || k === 'U') { setUntouched(!S.untouched); return; }
  if (k === 'e' || k === 'E') { if (!PARAM.hosted) toggleLeaf('errata'); return; }
  if (k === 'b' || k === 'B') { if (!PARAM.hosted) toggleLeaf('brief'); return; }
  if (k === 'r' || k === 'R') { if (!PARAM.hosted) toggleLeaf('commission'); return; }
  if (k === 'l' || k === 'L') { toggleLeaf('legend'); return; }
  if (k === 'o' || k === 'O') {
    const cur = S.ownerProjection || arr().projection;
    S.ownerProjection = cur === 'sheet' ? 'globe' : 'sheet';
    S.tau.morph = REDUCED ? 0.05 : 0.45;
    dirty = true;
    flash(S.ownerProjection === 'sheet' ? 'Lambert equal-area sheet · O returns to globe.' : 'Globe · O unrolls the sheet.', 3);
    return;
  }
  if (k === 'p' || k === 'P') { S.hud = !S.hud; $('#hud').hidden = !S.hud; return; }
  if (k === 'a' || k === 'A') { if (!S.ambient) startAmbient(); return; }
  if (k === '0' || k === 'Home') { home(false); return; }
  if (k === '+' || k === '=') { zoomBy(0.7); return; }
  if (k === '-' || k === '_') { zoomBy(-0.7); return; }
  if (k === 'Enter' && S.selected >= 0 && PARAM.hosted) { openInArchive(S.selected); return; }
  if (k === 'Enter' && S.hover >= 0) { select(S.hover, true); return; }
  if (k === 'y' || k === 'Y') { S.yearAnim = { from: Y0 - 0.6, to: Y1 + 0.999, t: 0, T: REDUCED ? 0.01 : 16 }; return; }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) { S.keys.add(k); S.fly = null; e.preventDefault(); }
});
addEventListener('keyup', (e) => { S.keys.delete(e.key); });
function zoomBy(d) { S.fly = null; S.tLogD = Math.max(Math.log(C.Dmin), Math.min(Math.log(C.Dmax), S.tLogD - d)); S.anchor = null; }
function toggleDecor() {
  S.decor = !S.decor; document.body.classList.toggle('nodecor', !S.decor); dirty = true;
  flash(S.decor ? 'Decoration on: the air at the limb, the stars, the grain, and the night lights of recent writing.' : 'Decoration off: air, stars, grain and night lights removed. The limb is a single engraved line. Not one height or layer has moved.', 4.5);
}
let flashT = 0;
function flash(msg, secs = 3) { const el = $('#flash'); el.textContent = msg; el.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.remove('on'), secs * 1000); }

// ------------------------------------------------------------------ the column of years
let colGeom = null;
function buildColumn() {
  const st = $('#column .stack'); st.innerHTML = '';
  const H = st.clientHeight, n = Y1 - Y0 + 1, minH = Math.max(6, Math.min(9, H / (n * 1.4)));
  const per = []; for (let k = 0; k < n; k++) per.push(W.yearTotals[k + 1] - W.yearTotals[k]);
  const tot = per.reduce((a, b) => a + b, 0) || 1; const hs = per.map((c) => minH + (H - n * minH) * c / tot);
  let y = H; const geo = [];
  for (let k = 0; k < n; k++) { const top = y - hs[k]; const b = document.createElement('div'); b.className = 'band'; b.style.top = top + 'px'; b.style.height = hs[k] + 'px'; b.style.background = STRATA_HEX[k]; st.appendChild(b); geo.push({ k, top, bot: y, el: b, n: per[k] }); y = top; }
  const centers = geo.map((g) => (g.top + g.bot) / 2); const pos = centers.slice();
  for (let it = 0; it < 30; it++) { for (let k = 1; k < n; k++) { const gap = pos[k - 1] - pos[k]; if (gap < 14) { const d = (14 - gap) / 2; pos[k - 1] += d; pos[k] -= d; } } for (let k = 0; k < n; k++) pos[k] = Math.max(6, Math.min(H - 6, pos[k])); }
  geo.forEach((g, k) => {
    const l = document.createElement('div');
    l.className = 'yl ' + (k === 0 || k === n - 1 ? 'end' : 'mid');
    l.style.top = pos[k] + 'px';
    l.textContent = Y0 + k;
    st.appendChild(l); g.lab = l; g.pos = pos[k];
  });
  const rule = document.createElement('div'); rule.className = 'now-rule'; st.appendChild(rule);
  const tip = document.createElement('div'); tip.className = 'yr-tip'; st.appendChild(tip);
  colGeom = { geo, rule, tip, H };
}
function updateScrub() {
  if (!colGeom) return;
  const yf = Math.max(Y0 - 1, Math.min(Y1 + 0.999, S.year)), k = Math.floor(yf) - Y0, f = yf - Math.floor(yf);
  let yy; if (k < 0) yy = colGeom.H; else { const g = colGeom.geo[Math.min(15, k)]; yy = g.bot - (g.bot - g.top) * (k > 15 ? 1 : Math.min(1, f + 0.001)); }
  const topStr = yy.toFixed(1) + 'px';
  if (colGeom.topStr !== topStr) { colGeom.topStr = topStr; colGeom.rule.style.top = topStr; }
  const yi = Math.floor(S.year);
  const showYr = scrubbing || !!S.yearAnim || yi < Y1;
  if (colGeom.showYr !== showYr) { colGeom.showYr = showYr; $('#column').classList.toggle('show-yr', showYr); }
  if (colGeom.yi !== yi) {
    colGeom.yi = yi;
    for (const g of colGeom.geo) {
      g.el.classList.toggle('future', Y0 + g.k > yi);
      g.lab.classList.toggle('now', Y0 + g.k === Math.min(Y1, yi));
    }
  }
}
let scrubbing = false;
function bandAtY(y) {
  if (!colGeom) return null;
  for (const g of colGeom.geo) if (y <= g.bot && y >= g.top) return g;
  return y < 0 ? colGeom.geo[colGeom.geo.length - 1] : colGeom.geo[0];
}
function showColHover(e) {
  if (!colGeom) return;
  const r = $('#column .stack').getBoundingClientRect();
  const y = Math.max(0, Math.min(colGeom.H, e.clientY - r.top));
  const g = bandAtY(y); if (!g) return;
  const col = $('#column'); col.classList.add('hovering');
  for (const o of colGeom.geo) {
    o.lab.classList.toggle('hov', o === g);
    o.lab.classList.toggle('near-hov', o !== g && (o.k === 0 || o.k === 15) && Math.abs(o.pos - g.pos) < 16);
  }
  colGeom.tip.style.top = g.pos + 'px';
  colGeom.tip.textContent = `${Y0 + g.k} · ${fmt(W.yearTotals[g.k + 1])} records`;
}
function hideColHover() {
  if (!colGeom || scrubbing) return;
  const col = $('#column'); col.classList.remove('hovering');
  for (const o of colGeom.geo) { o.lab.classList.remove('hov', 'near-hov'); }
}
function scrubTo(e) { const r = $('#column .stack').getBoundingClientRect(); const y = e.clientY - r.top; let yr = Y0 - 0.6; for (const g of colGeom.geo) if (y <= g.bot && y >= g.top) yr = Y0 + g.k + (g.bot - y) / (g.bot - g.top) * 0.999; if (y < 0) yr = Y1 + 0.999; S.year = Math.min(Y1 + 0.999, yr); S.yearAnim = null; dirty = true; showColHover(e); }
$('#column .stack').addEventListener('pointerdown', (e) => { scrubbing = true; $('#column').classList.add('scrubbing'); e.currentTarget.setPointerCapture(e.pointerId); scrubTo(e); userInput(); });
$('#column .stack').addEventListener('pointermove', (e) => { if (scrubbing) scrubTo(e); else showColHover(e); });
$('#column .stack').addEventListener('pointerup', () => { scrubbing = false; $('#column').classList.remove('scrubbing'); hideColHover(); });
$('#column .stack').addEventListener('pointerleave', hideColHover);

// ------------------------------------------------------------------ ambient: the world turning, the years rising, journeys on real roads, and now and then an agent's proposal
const amb = { rnd: mulberry(PARAM.seed * 31 + 5) };
function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function startAmbient() { if (!W.massifs.length) return; S.ambient = true; S.amb = amb; document.body.classList.add('ambient'); deselect(); setHover({}); amb.act = null; amb.n = 0; amb.route = -1; amb.traveller = null; amb.lastMove = performance.now(); amb.at = amb.at ?? W.massifs[0].c; nextAct(); }
function stopAmbient() {
  if (!S.ambient) return; S.ambient = false; S.amb = null; document.body.classList.remove('ambient'); amb.route = -1; amb.traveller = null; amb.act = null;
  hideCaption(); if (S.yearAnim) { S.yearAnim = null; S.year = Y1 + 0.999; } S.fly = null; S.tLogD = S.logD; dirty = true;
  if (AG.G.proposal) AG.dismiss();
}
function userInput(e) {
  if (S.ambient && AG && AG.G.proposal && e && e.type === 'pointermove') return;
  if (S.ambient && e && e.type === 'pointermove') { if (performance.now() - amb.lastMove < 600) return; stopAmbient(); return; }
  if (S.ambient && !e) stopAmbient();
}
function nextAct() {
  const a = amb; if (!S.ambient) return; a.n++;
  if (!a.didYears) { a.didYears = true; return actYears(); }
  if (a.n % 4 === 0) return actPropose();
  if (a.n % 4 === 2) return actTurn();
  return actJourney();
}
function actYears() {
  const a = amb; a.act = 'years'; a.route = -1; a.traveller = null; home(false);
  if (REDUCED) { S.year = Y1 + 0.999; showCaption(`<div class="q">The world as it stands: every record raises the ground where it is kept.</div><div class="who">${fmt(W.N)} records</div>`, 9, 0); after(10, nextAct); return; }
  S.yearAnim = { from: Y0 - 0.6, to: Y1 + 0.999, t: 0, T: 14, done: () => after(2, nextAct) };
  S.spin = { axis: north(C.T), w: 0.05, hold: true };
  showCaption(`<div class="q">The world as it stood, year by year: every record raises the ground where it is kept.</div><div class="who">${fmt(W.N)} records</div>`, 9, 2.5);
}
function actTurn() {
  const a = amb; a.act = 'turn'; a.route = -1; a.traveller = null;
  const m = W.massifs[Math.floor(a.rnd() * W.C)];
  if (!m) return;
  if (REDUCED) { C.T = norm(add(m.dir, north(m.dir), -0.25)); C.N = north(C.T); C.D = C.orbitD(); S.logD = S.tLogD = Math.log(C.D); dirty = true; }
  else { flyTo(norm(add(m.dir, north(m.dir), -0.25)), C.orbitD(), null, { T: 5 }); after(5, () => { if (S.ambient && a.act === 'turn') S.spin = { axis: north(C.T), w: 0.06, hold: true }; }); }
  const gloss = A.get(W.g.clusters[m.c].motif)?.gloss;
  showCaption(`<div class="q">${esc(gloss || m.name)}</div><div class="who">${gloss ? 'your gloss on ' + esc(m.name) + ' · ' : ''}${fmt(m.count)} records</div>`, 12, 2);
  after(16, () => S.ambient && a.act === 'turn' && nextAct());
}
function actJourney() {
  const a = amb; a.act = 'journey';
  const here0 = a.at; const opts = (W.routesOfMassif[here0] || []).filter((k) => W.routes[k].count >= 3);
  const pool = opts.length ? opts : W.routes.slice(0, 20).map((r, k) => k);
  if (!pool.length) return actTurn();
  const routeWeight = (k) => {
    const r = W.routes[k];
    const span = angle(W.massifs[r.a].dir, W.massifs[r.b].dir);
    // prefer richer neighbouring crossings over huge empty-ocean transits
    return Math.sqrt(r.count) / (0.45 + span * 1.8) * (k === a.lastRoute ? 0.1 : 1);
  };
  let tot = 0; for (const k of pool) tot += routeWeight(k);
  let pick = a.rnd() * tot, k = pool[0]; for (const q of pool) { pick -= routeWeight(q); if (pick <= 0) { k = q; break; } }
  a.lastRoute = k; a.route = k; dirty = true;
  const r = W.routes[k]; let pts = r.pts, to = r.b; if (r.a !== here0 && r.b === here0) { pts = pts.slice().reverse(); to = r.a; }
  const cum = [0]; for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + angle(pts[q - 1], pts[q]));
  a.path = { pts, cum, len: cum[cum.length - 1] }; a.to = to; a.from = r.a === to ? r.b : r.a; a.s = 0; a.passShown = false;
  const landD = Math.max(0.78, Math.min(1.08, Math.max(W.massifs[a.from].rho, W.massifs[to].rho) * 3.1));
  a.landD = landD;
  showCaption(`<div class="q">From ${esc(W.massifs[a.from].name)} toward ${esc(W.massifs[to].name)}</div><div class="who">${fmt(r.count)} relations make this road · ${kindsLine(r.kinds, 3)}</div>`, 9, 1.2);
  if (REDUCED) {
    const mid = pts[Math.floor(pts.length / 2)];
    const onSea = eFast(W, mid) < W.seaLevel;
    C.T = mid; C.N = toward(mid, pts[pts.length - 1]);
    C.D = onSea ? Math.max(1.12, Math.min(C.orbitD() * 0.86, a.path.len * 1.55)) : landD;
    S.logD = S.tLogD = Math.log(C.D); dirty = true; a.walking = false;
    after(10, () => { a.at = to; S.ambient && nextAct(); }); return;
  }
  a.walking = false; a.traveller = pts[0];
  flyTo(pts[0], landD, toward(pts[0], pts[Math.min(pts.length - 1, 8)]), { T: 4.2, done: () => { a.walking = true; } });
}
function pointAt(path, s) { const { pts, cum } = path; let q = 1; while (q < cum.length - 1 && cum[q] < s) q++; const t = (s - cum[q - 1]) / Math.max(1e-9, cum[q] - cum[q - 1]); return norm(add(scl(pts[q - 1], 1 - t), pts[q], t)); }
function ambientStep(dt) {
  const a = amb; if (!S.ambient) return;
  if (a.act === 'journey' && a.walking) {
    const pNow = pointAt(a.path, a.s);
    const aheadProbe = pointAt(a.path, Math.min(a.path.len, a.s + 0.09));
    const eMin = Math.min(eFast(W, pNow), eFast(W, aheadProbe));
    // stay at archipelago/continent height overland and climb higher over open straits so both shores stay framed
    const seaFrac = 1 - ss(W.seaLevel * 0.92, W.seaLevel * 1.45, eMin);
    const speed = 0.056 + 0.135 * seaFrac;
    a.s = Math.min(a.path.len, a.s + dt * speed);
    const p = pointAt(a.path, a.s); a.traveller = p; dirty = true;
    const ahead = pointAt(a.path, Math.min(a.path.len, a.s + 0.07));
    const k = 1 - Math.exp(-dt / 1.1); const tgt = norm(add(scl(p, 0.55), ahead, 0.45)); C.turnTo(C.T, norm(add(C.T, add(tgt, C.T, -1), k)));
    const hd = toward(C.T, ahead); if (angle(ahead, C.T) > 1e-4) C.N = norm(add(C.N, hd, k * 0.5));
    const landD = a.landD || 0.86;
    const seaD = Math.max(1.18, Math.min(C.orbitD() * 0.86, a.path.len * 1.65));
    const targetD = landD + (seaD - landD) * seaFrac;
    C.D += (targetD - C.D) * (1 - Math.exp(-dt / 0.75));
    S.logD = S.tLogD = Math.log(C.D);
    const r = W.routes[a.route];
    if (!a.passShown && r.pass && a.s > a.path.len * 0.42) { a.passShown = true; showCaption(`<div class="q">The pass between ${esc(W.massifs[r.a].name)} and ${esc(W.massifs[r.b].name)}</div><div class="who">the lowest ground on the way · ${fmt(r.count)} relations cross here</div>`, 7, 0.6); }
    if (a.s >= a.path.len) { a.walking = false; a.at = a.to; a.traveller = null; a.route = -1; arrive(); }
  }
  if (S.spin && S.spin.hold && !S.fly) { C.turn(S.spin.axis, S.spin.w * dt); dirty = true; }
}
function arrive() {
  const a = amb; a.act = 'arrived'; const c = a.at; const cand = []; for (let i = 0; i < W.N; i++) if (W.cl[i] === c && W.real[i]) cand.push(i);
  let q = null, i = -1; for (let t = 0; t < 12 && !q && cand.length; t++) { i = cand[Math.floor(a.rnd() * cand.length)]; q = quoteFor(A, W.g.nodes[i].ref); }
  if (q && i >= 0) {
    // frame the entire destination massif cleanly at region scale — never dive onto close-up slopes or tangled ground webs
    const fr = frameMassif(c, null);
    const arrD = Math.max(0.78, fr.D);
    if (REDUCED) { C.T = fr.T; C.N = fr.N; C.D = arrD; S.logD = S.tLogD = Math.log(arrD); dirty = true; }
    else { flyTo(fr.T, arrD, fr.N, { T: 4.2 }); after(4.3, () => { if (S.ambient && a.act === 'arrived') S.spin = { axis: north(C.T), w: 0.025, hold: true }; }); }
    a.pinned = i;
    showCaption(`<div class="q">${q.text}</div><div class="who">— ${esc(q.who)} · on the slopes of ${esc(W.massifs[c].name)}</div>`, 13, 3.2);
    after(17, () => S.ambient && a.act === 'arrived' && nextAct());
  } else after(3, () => S.ambient && nextAct());
}
function actPropose() {
  const a = amb; a.act = 'propose';
  const agents = ['claude-code', 'codex', 'antigravity']; const asks = ['waters', 'present', 'expedition'];
  const ag = agents[(a.n / 4 - 1) % 3 | 0] || agents[0];
  const ask = asks[Math.floor(a.rnd() * asks.length)];
  proposeNow(ag, ask);
  hideCaption();
  // never kept silently: if no one answers, the proposal is dismissed and the sheet is as it was
  after(REDUCED ? 14 : 22, () => { if (S.ambient && a.act === 'propose') { if (AG.G.proposal) AG.dismiss(); nextAct(); } }, 'ambient');
}
let capT = 0, capT2 = 0;
function showCaption(html, secs, delay = 0.8) { const el = $('#caption'); el.classList.remove('on'); clearTimeout(capT); clearTimeout(capT2); capT2 = setTimeout(() => { el.innerHTML = html; el.classList.add('on'); capT = setTimeout(() => el.classList.remove('on'), secs * 1000); }, delay * 1000); }
function hideCaption() { $('#caption').classList.remove('on'); clearTimeout(capT); clearTimeout(capT2); }

// ------------------------------------------------------------------ view parameters (for capture)
function applyViewParams() {
  if (!W.massifs.length) return;
  let node = -1, massif = -1; const f = PARAM.focus;
  if (f) {
    const fl = f.toLowerCase(); node = W.g.nodes.findIndex((n) => n.id === f || n.ref === f);
    if (node < 0) massif = W.massifs.findIndex((m) => m.name.toLowerCase() === fl || W.g.clusters[m.c].motif === f);
    if (node < 0 && massif < 0) massif = W.massifs.findIndex((m) => m.name.toLowerCase().includes(fl));
    if (node < 0 && massif < 0) node = W.g.nodes.findIndex((n) => n.label.toLowerCase().includes(fl));
  }
  const z = PARAM.zoom || (node >= 0 ? 'ground' : massif >= 0 ? 'region' : 'orbit');
  const put = (T, D, N) => { C.T = T; C.N = N || north(T); C.D = D; S.logD = S.tLogD = Math.log(D); C.update(0); dirty = true; };
  if (z === 'orbit') { if (massif >= 0) { const m = W.massifs[massif]; put(norm(add(m.dir, north(m.dir), -0.2)), C.orbitD()); } else if (node >= 0) put(W.dir(node), C.orbitD()); }
  else if (z === 'region') { const c = massif >= 0 ? massif : node >= 0 ? W.cl[node] : 0; const m = W.massifs[c]; put(node >= 0 ? W.dir(node) : m.top.top, Dfor('region', c)); }
  else if (z === 'ground') { if (node < 0 && W.massifs.length) node = W.massifs[Math.max(0, massif)].top.node; if (node >= 0) { const N = north(W.dir(node)); put(norm(add(W.dir(node), N, -C.Dmin * 1.2)), Dfor('ground'), N); } }
  else if (!isNaN(+z)) put(C.T, D_ORBIT / 2 ** +z);
  if (PARAM.select) { const i = W.g.nodes.findIndex((n) => n.id === PARAM.select || n.ref === PARAM.select); if (i >= 0) { select(i, false); const D1 = Dfor('ground') * 1.8; put(offsetForBook(W.dir(i), D1), D1); } }
}

// ------------------------------------------------------------------ frame
const ft = new Float32Array(240); let fti = 0, hudT = 0, labelT = 0, briefT = 0;
let easeBusy = false, labelSettled = false, lastTipTr = '', sched = null;
const tipEl = $('#tip'), briefEl = $('#brief');
function frame(now, dt, wind, real = dt) {
  const dtRaw = lastT ? (now - lastT) / 1000 : dt; lastT = now; S.frameDt = dt;
  // On fast GPUs (and on the first frame after rest/unhide, where rest.js resets real = 1/60) dtWall === dt;
  // on slow/software renderers consecutive frames progress by real elapsed time (capped at 0.5 s/frame)
  // so a 1 s transition does not stretch into dozens of multi-second frames.
  const dtWall = Math.min(0.5, Math.max(dt, real));
  S.time += dtWall; S.decoTime += dt * wind; ft[fti++ % 240] = dtRaw * 1000;
  for (let k = timeline.length - 1; k >= 0; k--) if (timeline[k].at <= S.time) { const t = timeline.splice(k, 1)[0]; t.fn(); }
  if (S.introAt !== undefined && S.introAt !== null) { S.introAt += dtWall; const t = Math.min(1, S.introAt / 3.2); const e = 1 - (1 - t) ** 2.2; S.year = Y0 - 1 + e * (Y1 + 0.999 - (Y0 - 1)); C.turn(north(C.T), dt * 0.05 * (1 - t)); if (t >= 1) S.introAt = null; dirty = true; }
  if (S.yearAnim) { const y = S.yearAnim; y.t = Math.min(1, y.t + dtWall / y.T); const t = y.t; S.year = y.from + (y.to - y.from) * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2); if (t >= 1) { const d = y.done; S.yearAnim = null; d && d(); } dirty = true; }
  if (Math.abs(S.year - S.yearShown) > 1e-4) { R.splat(S.year, false); S.yearShown = S.year; dirty = true; }
  lookBack();
  if (S.ambient) ambientStep(dt);
  ease(dtWall);
  updateCamera(dt, dtWall);
  bands(); updateLight(); updateHover();
  const dimT = S.selected >= 0 || alone() ? 0.3 : 0;
  if (Math.abs(dimT - S.dim) < 1e-3 || REDUCED) S.dim = dimT;
  else S.dim += (dimT - S.dim) * (1 - Math.exp(-dtWall / 0.25));
  const camMoving = !!(S.fly || S.drag || S.spin || S.keys.size > 0 || Math.abs(S.tLogD - S.logD) > 0.005 || (S.ambient && S.amb && S.amb.walking));
  if (dirty || camMoving || easeBusy || mine.busy()) labelSettled = false;
  if (dirty || S.ambient) { buildScene(); dirty = false; }
  mine.frame(dtWall, wind);   // before the names, which keep clear of it
  // lettering: which (and in ink or light) at ~8 Hz at rest, ~20 Hz while camera moves (reusing last PBO probe) so zooming never lets labels converge
  labelT += dtWall;
  const forceL = (S.forceLabel || 0) > 0;
  if (forceL) S.forceLabel--;
  const probeInFlight = !!(R.pr && R.pr.fence);
  if (forceL || (!camMoving && !labelSettled && probeInFlight) || labelT > (camMoving ? 0.05 : 0.12)) {
    labelT = 0;
    const pr = R.probe(S, C, camMoving && !forceL ? now : 0);
    L.reserve('foot', appFoot()); L.place(labelSet(), toScreen, notesInFront(routeScreenPoints()), pr, 28, camMoving || forceL);
    if (!camMoving && !easeBusy && !dirty && (!R.pr || (!R.pr.fence && R.pr.ready))) labelSettled = true;
  }
  L.position(toScreen, !camMoving);
  const mk = L.knockoutBoxes();
  R.setLabelMasks(mk.arr, mk.n);
  R.draw(S, C);
  updateScrub();
  if (briefEl.classList.contains('on') && (briefT += dt) > 0.5) { briefT = 0; $('#brief pre').textContent = AG.brief(); }
  if (S.hud && (hudT += dt) > 0.25) { hudT = 0; hud(); }
  if (tipEl.classList.contains('on') && S.mx !== undefined) {
    const tr = `translate(${Math.min(S.W - 340, S.mx + 16)}px, ${Math.min(S.H - 90, S.my + 18)}px)`;
    if (tr !== lastTipTr) { lastTipTr = tr; tipEl.style.transform = tr; }
  }
}

function isBusy() {
  if (!W || !C || !R) return true;
  if (mine.busy()) return true;
  if (timeline.length > 0 || (S.introAt !== undefined && S.introAt !== null) || S.yearAnim) return true;
  if (Math.abs(S.year - S.yearShown) > 1e-4 || R.at !== came.at || landAt) return true;
  if (S.ambient || easeBusy || dirty || S.hoverDirty || (S.forceLabel || 0) > 0) return true;
  if (S.fly || S.drag || S.spin || S.keys.size > 0 || S.anchor || Math.abs(S.tLogD - S.logD) > 1e-5) return true;
  if (Math.abs(C.groundR(C.T) - C.rT) > 1e-4) return true;
  if (Math.abs((S.selected >= 0 || alone() ? 0.3 : 0) - S.dim) > 1e-3) return true;
  if (!labelSettled || (R.pr && R.pr.fence)) return true;
  return false;
}

sched = createRest({
  busy: isBusy,
  hasDecor: () => S.decor && !REDUCED,
  keepWind: () => S.ambient,
  onResize: () => { resize(); if (W) { buildColumn(); colGeom.yi = null; } },
  onShow: () => { dirty = true; labelSettled = false; S.forceLabel = Math.max(S.forceLabel || 0, 2); },
  onHide: () => queueMicrotask(finishUnseen),
  travels: () => !!(S.fly || S.drag || (S.spin && Math.abs(S.spin.w) * C.fpx / C.D > FAST) || S.keys.size > 0 || Math.abs(S.tLogD - S.logD) > 0.004 || S.introAt != null || S.yearAnim),
  onGrain: (k) => { grain = k; pixels(); },
});

function hud() {
  const arr2 = Array.from(ft).filter((v) => v > 0).sort((a, b) => a - b);
  const avg = arr2.reduce((a, b) => a + b, 0) / arr2.length, p95 = arr2[Math.floor(arr2.length * 0.95)] || 0, mx = arr2[arr2.length - 1] || 0;
  $('#hud').textContent = `frame ${avg.toFixed(2)} ms (p95 ${p95.toFixed(2)}, max ${mx.toFixed(1)})  ·  GPU ${R.timerExt ? R.gpuMs.toFixed(2) + ' ms' : 'n/a'}  ·  ${fmt(W.N)} records  ·  ${LB.n} segments, ${MB.n} marks, ${L.count()} labels (min ${L.stats.minRatio < 99 ? L.stats.minRatio.toFixed(1) : '–'}:1, haloed ${L.stats.haloed})  ·  ${S.W}×${S.H} @${S.dpr}  ·  ${S.mode} ${S.rel.toFixed(2)} (D ${C.D.toFixed(4)})`;
}
window.__planetFrames = () => Array.from(ft);

$('#hud').hidden = !S.hud;
boot().catch((e) => { if (hostGone()) return; console.error(e); const el = $('#nogl'); el.hidden = false; el.textContent = 'The world could not be drawn: ' + e.message; });

// shell control bridge (added for design/shell): { type: 'graph.control', op: 'revert' | 'untouched' | 'stepBack' | 'legend' | 'sleep', on } from the
// parent window -> { type: 'graph.controlled', op, ok }. Lets the shell's Revert, hold-U, Step back and Legend reach this graph.
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || m.type !== 'graph.control' || window.parent === window || e.source !== window.parent) return;
  let ok = false;
  try {
    if (m.op === 'revert') { window.graph.revert(); ok = true; }
    else if (m.op === 'untouched') { window.graph.untouched(!!m.on); ok = true; }
    else if (m.op === 'stepBack') { ok = !!window.graph.stepBack(); }
    else if (m.op === 'legend') { toggleLeaf('legend', typeof m.on === 'boolean' ? m.on : undefined); sched.wake(); ok = true; }
    else if (m.op === 'sleep') { sched.setSleeping(!!m.on); ok = true; }
  } catch (_) { ok = false; }
  try { e.source.postMessage({ type: 'graph.controlled', op: m.op, ok }, '*'); } catch (_) {}
});
