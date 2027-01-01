// main.js — Cloisonné: camera, seams, semantic zoom, inscriptions, the glazier's ticket, ambient light.
import { buildWorld, makeLeadClass, routeFrom, pickSite, KIND, KIND_NAMES, TYPE_NAMES, PROV_NAMES } from './build.js';
import { createRenderer } from './render.js';
import { createRest, FAST } from '../../rest.js';
import { createCame, EVER } from '../../came.js';
import { FIRST_YEAR, LAST_YEAR } from '../../years.js';
import { HOSTED, hosted } from '../../hosted.js';
import { writeKey } from '../../key.js';
import { fitName, ownName } from '../../title.js';
import { composeFor, facts, strength } from '../../composed.js';
import { plainWords } from './words.js';
import { hostGone, onGone, stopGraph } from '../../live.js';

let A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
const MAXN = 20000;
const askedN = parseInt(Q.get('n') || '5000', 10) || 5000;
const PARAM = {
  n: Math.max(500, Math.min(MAXN, askedN)), asked: askedN,
  seed: parseInt(Q.get('seed') || '1', 10) || 1,
  zoom: Q.get('zoom'), focus: Q.get('focus'), ambient: Q.get('ambient') === '1',
  hud: Q.get('hud') === '1', decor: Q.get('decor') !== '0', year: Q.get('year') ? parseFloat(Q.get('year')) : null,
  intro: Q.get('intro') !== '0', embed: Q.get('embed') === '1', hosted: HOSTED,
};
if (PARAM.embed || PARAM.hosted) document.body.classList.add('embed');
if (PARAM.hosted) document.body.classList.add('hosted');
const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => n.toLocaleString('en-GB');
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const AGENT = ['', '', 'Claude', 'Codex', 'Antigravity'];
const PROV_LONG = ['a book', 'yours', 'Claude', 'Codex', 'Antigravity'];
const GLASS_NAME = ['clear antique glass', 'rippled glass, blown by hand', 'seeded glass', 'reeded glass', 'fractured glass'];
const YEAR_END = LAST_YEAR + 0.999;
// the stone the window is set in (CSS px): the words live on it, not on the glass (zero in embed/hosted mode)
const FRAME = (PARAM.embed || PARAM.hosted) ? { top: 0, bottom: 0, side: 0 } : { top: 44, bottom: 46, side: 14 };

// ------------------------------------------------------------------------------ state
const state = {
  W: innerWidth, H: innerHeight, dpr: Math.min(devicePixelRatio || 1, 2),
  cx: 0, cy: 0, zoom: 1, logZ: 0, targetLogZ: 0, vx: 0, vy: 0, anchor: null, dragging: false, moved: 0,
  time: 0, decoTime: 0, decor: PARAM.decor ? 1 : 0, decorTarget: PARAM.decor ? 1 : 0,
  year: PARAM.year ?? YEAR_END, yearTarget: PARAM.year ?? YEAR_END, yearRate: 0,
  hover: -1, hoverCand: -1, hoverSince: 0, hoverMoved: false, hoverDim: false, lastMouse: [-1, -1], selected: -1, link: -1, lit: null, fly: null, ambient: false, hud: PARAM.hud, legend: false,
  keys: new Set(), mouse: [-1, -1], sun: [0, 0], lastInput: 0,
  hour: Q.get('hour') !== null ? ((parseFloat(Q.get('hour')) % 24) + 24) % 24 : nowHour(), hourFixed: Q.get('hour') !== null, glint: 0,
};
let W, R, fitZoom = 1, minZoom = 1, maxZoom = 10, t0 = performance.now(), lastT = t0, frameDt = 1 / 60;
const fps = { acc: 0, n: 0, val: 0 };
const arr = {
  spotOn: 0, spotGoal: 0,
  hourCur: null, hourGoal: null,
  weatherCur: [0, 0, 0, 0], weatherGoal: [0, 0, 0, 0],
  craftCur: [0, 0, 0, 0], craftGoal: [0, 0, 0, 0],
  spotCur: [0, 0, 0], spotGoalPos: [0, 0, 0],
  sweep: null,
};

// ------------------------------------------------------------------------------ boot
// The window is laid out and cut in a worker. While it works, the main thread draws the glazier's cartoon:
// every record as a chalk circle of its true size, settling into its bloom, the blooms packing into the window.
// Then the glass is cut, leaded, and glazed in the order the archive was made.
let ready = false, glazier = null, activeWorker = null, bootTimer = 0, fallbackTimer = 0, readyResolve = null;
const whenReady = new Promise((r) => { readyResolve = r; });
onGone(() => {
  clearTimeout(bootTimer);
  clearTimeout(fallbackTimer);
  cartoon.stop();
  if (activeWorker) { try { activeWorker.terminate(); } catch (_) {} activeWorker = null; }
  if (glazier) { try { glazier.terminate(); } catch (_) {} glazier = null; }
});
function boot() {
  A = window.ALEXANDRIA;
  if (hostGone()) { stopGraph(); return; }
  const tb = performance.now();
  if (!HOSTED) cartoon.start();   // the app shows the window once it is glazed
  let worker = null;
  const fallback = (why) => {
    if (hostGone()) { stopGraph(); return; }
    if (why) console.warn('[cloisonne] building on the main thread:', why);
    cartoon.stage('cutting the glass');
    fallbackTimer = setTimeout(() => {
      if (hostGone()) { stopGraph(); return; }
      finish(buildWorld(A, { n: PARAM.n, seed: PARAM.seed }), tb).catch((e) => { if (hostGone()) return; console.error(e); cartoon.stage('the window could not be leaded: ' + e.message); });
    }, 30);
  };
  try { worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); activeWorker = worker; } catch (e) { return fallback(e.message); }
  worker.onmessage = (ev) => {
    if (hostGone()) { stopGraph(); return; }
    const m = ev.data;
    if (m.type === 'done') {
      glazier = worker;                                       // kept: an agent's re-leading is cut here too
      const Wd = m.W;
      Wd.g = g;
      Wd.leadClass = makeLeadClass(Wd);
      finish(Wd, tb).catch((e) => { if (!hostGone()) console.error(e); });
    } else if (m.type === 'releaded') onReleaded(m);
    else if (m.type === 'error') { if (m.id) onReleadFailed(m); else { worker.terminate(); activeWorker = null; fallback(m.message); } }
    else cartoon.msg(m);
  };
  worker.onerror = (e) => { e.preventDefault(); if (hostGone()) { stopGraph(); return; } if (ready) { console.warn('[cloisonne] glazier failed', e.message); return; } worker.terminate(); activeWorker = null; fallback(e.message || 'worker failed'); };
  // What the layout reads of the graph, so that the archive is not read a second time.
  const g = A.makeGraph({ nodes: PARAM.n, seed: PARAM.seed }), dates = {};
  for (const { ref } of g.nodes) if (ref) dates[ref] = A.dateOf(ref);
  const graph = { nodes: g.nodes.map(({ ref }) => ({ ref })), edges: { length: g.edges.length }, clusters: g.clusters.map(({ x, y, motif, kind, ownWork }) => ({ x, y, motif, kind, ownWork })) };
  worker.postMessage({ cmd: 'build', n: PARAM.n, seed: PARAM.seed, graph, typed: A.graphToTyped(g), dates });
}
async function finish(world, tb) {
  if (hostGone()) { stopGraph(); return; }
  W = world;
  W.yearF = W.yearF || new Float32Array(W.N);
  $('#scrub .from').textContent = String(FIRST_YEAR); $('#scrub .to').textContent = String(LAST_YEAR);
  R = await createRenderer();
  if (hostGone()) { stopGraph(); return; }
  if (!R) { $('#nogl').hidden = false; cartoon.stop(); return; }
  R.upload(W);
  initFocus();
  resize();
  computeFit();
  setView(...farView());
  buildMeta();
  initRestoration();
  buildBloomSeams();
  buildLegend();
  writeChrome();
  planChrome();
  const ms = performance.now() - tb;
  console.log(`[cloisonne] n=${W.N} edges=${W.E} sites=${W.S} plain=${W.V} lots=${W.L} ready in ${ms.toFixed(0)} ms (worker ${W.workerMs ? W.workerMs.toFixed(0) + ' ms' : 'not used'})`, W.timings);
  window.__cloisonne = { W, state, R, buildMs: ms, workerMs: W.workerMs, timings: W.timings, contrast: measureContrast, view: () => lastView };
  if (state.hud) { $('#hud').hidden = false; R.timing = true; }
  if (PARAM.asked > MAXN) flash(`Capped at ${fmt(MAXN)} records (asked ${fmt(PARAM.asked)}).`, 5);
  const keyBtn = $('#keybtn'); if (keyBtn) keyBtn.onclick = () => toggleLegend();
  const plaqueEl = $('#plaque');
  if (plaqueEl) {
    plaqueEl.addEventListener('pointerenter', () => {
      if (PARAM.hosted || rest.busy || rest.open || !plaqueEl.classList.contains('on')) return;
      if (performance.now() - rest.recordClosedAt < 300) return;
      rest.recordHoverOpenedAt = performance.now();
      toggleRecord(true);
    });
    plaqueEl.onclick = () => {
      if (PARAM.hosted || rest.busy) return;
      if (rest.open && performance.now() - rest.recordHoverOpenedAt < 450) return;
      toggleRecord();
    };
  }
  // glazing: the panes light in the year each thing entered the archive (data); on deep links or embed the glass is already in
  const glaze = !reduced && !PARAM.embed && !PARAM.hosted && PARAM.intro && PARAM.year === null && !PARAM.zoom && !PARAM.focus && !PARAM.ambient;
  if (glaze) { state.year = FIRST_YEAR - 0.4; state.yearTarget = YEAR_END; state.yearRate = 0; setTimeout(() => { state.yearRate = 4.6; sched.wake(); }, 900); }
  if (PARAM.zoom === 'mid') setView(...midView(PARAM.focus));
  if (PARAM.zoom === 'near') setView(...nearView(PARAM.focus));
  if (PARAM.zoom === 'far') setView(...farView());
  if (PARAM.focus && !PARAM.zoom) enterFrom(PARAM.focus);
  if (PARAM.ambient) startAmbient();
  ready = true;
  if (HOSTED) { cartoon.stop(); if (innerWidth > 0 && innerHeight > 0) frame(performance.now(), 0, 0); app = joinApp(); }
  else { cartoon.handOver(glaze ? 'glazing the archive' : ''); cartoon.ownLoop = false; }
  if (readyResolve) readyResolve();
  sched.loop(frame);
}

// the cartoon: chalk on the ground, in the same world coordinates the glass will be cut in
const cartoon = {
  el: null, ctx: null, N: 0, r: null, cl: null, real: null, tx: null, ty: null, dx: null, dy: null,
  view: null, goal: null, alpha: 1, fading: false, running: false, ownLoop: false, last: 0, text: '', C: 0,
  start() {
    this.el = $('#cartoon'); this.ctx = this.el.getContext('2d'); this.running = true; this.ownLoop = true; this.last = performance.now();
    this.stage('drawing the cartoon');
    const loop = (now) => { if (!this.running || !this.ownLoop) return; if (!sched.isHidden()) this.draw(now); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  },
  stop() { this.running = false; if (this.el) this.el.remove(); const ld = $('#loading'); if (ld) ld.remove(); },
  stage(t) { this.text = t; const el = $('#loading .t2'); if (el) el.textContent = t; },
  msg(m) {
    if (m.type === 'cartoon') {
      this.N = m.N; this.C = m.C; this.r = m.r; this.cl = m.cl; this.real = m.real;
      $('#loading .t1').textContent = `${fmt(m.N)} records · ${m.C} blooms · ${fmt(m.edges)} relations`;
    } else if (m.type === 'pts') {
      this.tx = m.x; this.ty = m.y;
      if (!this.dx) { this.dx = Float32Array.from(m.x); this.dy = Float32Array.from(m.y); }
      if (m.stage && m.stage !== this.text) this.stage(m.stage);
    } else if (m.type === 'stage') this.stage(m.stage);
  },
  handOver(text) {
    // ease the chalk onto the camera the glass will open at, then let the glass come up through it
    this.goal = { cx: state.cx, cy: state.cy, zoom: state.zoom };
    this.stage(text || 'the glass is in');
    this.fading = true; this.fadeStart = performance.now(); this.long = !!text;
  },
  draw(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    const c = this.el, ctx = this.ctx, dpr = Math.min(devicePixelRatio || 1, 2);
    const w = innerWidth, h = innerHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px'; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (this.fading && reduced) { this.stop(); return; }
    if (this.fading) {
      const f = (now - this.fadeStart) / 1000;
      this.alpha = 1 - smooth(0.4, 1.6, f);
      c.style.opacity = this.alpha.toFixed(3);
      const ld = $('#loading'); if (ld) ld.style.opacity = (1 - (this.long ? smooth(2.6, 4.2, f) : smooth(0.12, 0.45, f))).toFixed(3);
      if (f > (this.long ? 4.4 : 0.7)) { this.stop(); return; }
    }
    if (!this.tx || !this.N) return;
    const N = this.N, k = reduced ? 1 : 1 - Math.exp(-dt / 0.22);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < N; i++) {
      this.dx[i] += (this.tx[i] - this.dx[i]) * k; this.dy[i] += (this.ty[i] - this.dy[i]) * k;
      const r = this.r[i];
      if (this.tx[i] - r < x0) x0 = this.tx[i] - r; if (this.tx[i] + r > x1) x1 = this.tx[i] + r;
      if (this.ty[i] - r < y0) y0 = this.ty[i] - r; if (this.ty[i] + r > y1) y1 = this.ty[i] + r;
    }
    // the cartoon is framed whole inside the stone (contain) until the glass takes over the camera
    const top = FRAME.top, bot = FRAME.bottom;
    const zc = Math.min((w - 80) / (x1 - x0), (h - top - bot - 60) / (y1 - y0));
    const goal = this.goal || { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + (bot - top) / 2 / zc, zoom: zc };
    if (!this.view) this.view = { ...goal };
    const kv = reduced ? 1 : 1 - Math.exp(-dt / (this.goal ? 0.3 : 0.45));
    this.view.cx += (goal.cx - this.view.cx) * kv; this.view.cy += (goal.cy - this.view.cy) * kv;
    this.view.zoom = Math.exp(Math.log(this.view.zoom) + (Math.log(goal.zoom) - Math.log(this.view.zoom)) * kv);
    const { cx, cy, zoom } = this.view;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(241, 232, 212, 0.34)';
    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const sx = (this.dx[i] - cx) * zoom + w / 2, sy = h / 2 - (this.dy[i] - cy) * zoom, sr = Math.max(0.6, this.r[i] * zoom * 0.94);
      if (sx < -sr || sy < -sr || sx > w + sr || sy > h + sr) continue;
      ctx.moveTo(sx + sr, sy); ctx.arc(sx, sy, sr, 0, 6.2832);
    }
    ctx.stroke();
    // a real record: a chalk dot (it will be a pearl)
    ctx.fillStyle = 'rgba(241, 232, 212, 0.75)';
    ctx.beginPath();
    for (let i = 0; i < N; i++) if (this.real[i]) {
      const sx = (this.dx[i] - cx) * zoom + w / 2, sy = h / 2 - (this.dy[i] - cy) * zoom;
      ctx.moveTo(sx + 1.3, sy); ctx.arc(sx, sy, 1.3, 0, 6.2832);
    }
    ctx.fill();
  },
};

// ------------------------------------------------------------------------------ the hour: light passing through from behind
// The window is lit by the real hour where you are (or ?hour=). Dawn comes in low and rose from the left, noon is white and
// high, evening amber from the right; at night no sun comes through and the window is seen by the room's lamp reflected off it.
// All of this is decoration: D puts it out, and it changes no colour that carries data.
const HOURS = [
  [0, { day: 0.0, sunK: 0.0, night: 1, sky: [0.6, 0.66, 0.9], sunTint: [0.6, 0.7, 1] }],
  [5, { day: 0.0, sunK: 0.0, night: 1, sky: [0.6, 0.66, 0.9], sunTint: [0.6, 0.7, 1] }],
  [6.5, { day: 0.62, sunK: 0.85, night: 0.25, sky: [1.0, 0.8, 0.82], sunTint: [1.0, 0.52, 0.42] }],
  [9, { day: 0.92, sunK: 0.95, night: 0, sky: [0.98, 0.95, 0.9], sunTint: [1.0, 0.8, 0.6] }],
  [12.5, { day: 1.05, sunK: 1.0, night: 0, sky: [0.94, 0.97, 1.02], sunTint: [1.0, 0.95, 0.86] }],
  [16, { day: 0.95, sunK: 1.05, night: 0, sky: [1.0, 0.94, 0.87], sunTint: [1.0, 0.84, 0.62] }],
  [18.5, { day: 0.78, sunK: 1.08, night: 0.08, sky: [1.0, 0.88, 0.79], sunTint: [1.0, 0.78, 0.54] }],
  [20.5, { day: 0.24, sunK: 0.3, night: 0.8, sky: [0.76, 0.68, 0.86], sunTint: [0.92, 0.62, 0.52] }],
  [21.5, { day: 0.0, sunK: 0.0, night: 1, sky: [0.6, 0.66, 0.9], sunTint: [0.6, 0.7, 1] }],
  [24, { day: 0.0, sunK: 0.0, night: 1, sky: [0.6, 0.66, 0.9], sunTint: [0.6, 0.7, 1] }],
];
const HOUR_NAMES = [[5, 'night'], [8, 'dawn'], [11, 'morning'], [15, 'noon'], [18, 'afternoon'], [21, 'evening'], [24, 'night']];
function hourName(h) { h = ((h % 24) + 24) % 24; for (const [e, n] of HOUR_NAMES) if (h < e) return n; return 'night'; }
function lightAt(h) {
  h = ((h % 24) + 24) % 24;
  let k = 0; while (k < HOURS.length - 2 && HOURS[k + 1][0] <= h) k++;
  const [ha, a] = HOURS[k], [hb, b] = HOURS[k + 1]; const t = Math.max(0, Math.min(1, (h - ha) / (hb - ha || 1)));
  const m = (p, q) => p + (q - p) * t, mv = (p, q) => p.map((v, i) => m(v, q[i]));
  return { day: m(a.day, b.day), sunK: m(a.sunK, b.sunK), night: m(a.night, b.night), sky: mv(a.sky, b.sky), sunTint: mv(a.sunTint, b.sunTint) };
}
function sunAt(h) {
  const [x0, y0, x1, y1] = W.bounds; const t = (((h % 24) + 24) % 24 - 6) / 13;   // 6:00 at the left edge, 19:00 at the right
  const tt = Math.max(-0.15, Math.min(1.15, t));
  return [x0 + (x1 - x0) * (0.08 + 0.84 * tt), (y0 + y1) / 2 + (y1 - y0) * (Math.sin(Math.PI * Math.max(0, Math.min(1, tt))) * 0.5 - 0.22)];
}
const WEATHER_PRESETS = {
  clear: [0, 0, 0, 0],
  shafts: [0.92, 0, 0.06, 0.16],
  rain: [0, 0.90, 0.36, 0],
  overcast: [0, 0, 0.94, 0],
  mist: [0.24, 0, 0.78, 0],
  nightlamp: [0, 0, 0, 0.95],
  kiln: [0, 0, 0, 0.25],
  clerestory: [0, 0, 0, 0],
};
const CRAFT_PRESETS = {
  kiln: [1, 0, 0, 0],
  clerestory: [0, 1, 0, 0],
};
const WEATHER_NAMES = Object.keys(WEATHER_PRESETS);
function weatherVec(name, lamp) {
  const v = (WEATHER_PRESETS[name] || WEATHER_PRESETS.clear).slice();
  if (lamp !== undefined) v[3] = Math.max(0, Math.min(1, +lamp || 0));
  return v;
}
function craftVec(name) {
  return (CRAFT_PRESETS[name] || [0, 0, 0, 0]).slice();
}
let hourReadAt = Date.now();   // by the clock, so the light is right again after a long rest
function nowHour() { const d = new Date(); return d.getHours() + d.getMinutes() / 60; }
function setHour(h, say, weatherName) {
  state.hour = ((h % 24) + 24) % 24; state.hourFixed = true;
  arr.hourGoal = state.hour; if (arr.hourCur === null || reduced) arr.hourCur = state.hour;
  if (weatherName !== undefined) {
    arr.weatherGoal = weatherVec(weatherName);
    arr.craftGoal = craftVec(weatherName);
    if (reduced) { arr.weatherCur = arr.weatherGoal.slice(); arr.craftCur = arr.craftGoal.slice(); }
  }
  if (say) flash(`${fmtHour(state.hour)} · ${hourName(state.hour)}${weatherName && weatherName !== 'clear' ? ' (' + weatherName + ')' : ''}`, 2.5);
}
const fmtHour = (h) => { h = ((h % 24) + 24) % 24; return String(Math.floor(h)).padStart(2, '0') + ':' + String(Math.floor((h % 1) * 60)).padStart(2, '0'); };

// prefers-reduced-motion: every flight is a cut, the glazing and the cartoon jump to their end, ambient shows stills,
// the sun, the glints and the clock are held still, and an agent's arrangement is applied as a short fade
const RMQ = matchMedia('(prefers-reduced-motion: reduce)');
let reduced = RMQ.matches || Q.get('rm') === '1';
document.documentElement.classList.toggle('rm', reduced);
RMQ.addEventListener && RMQ.addEventListener('change', (e) => { reduced = e.matches || Q.get('rm') === '1'; document.documentElement.classList.toggle('rm', reduced); });

const clock = () => (performance.now() - t0) / 1000;

// ------------------------------------------------------------------------------ views and camera
let foot = FRAME.bottom, footLine = 0;   // what is kept free under the window: in the app, the line at its foot
function computeFit() {
  const [x0, y0, x1, y1] = W.bounds;
  const availW = Math.max(100, state.W - 2 * FRAME.side);
  const availH = Math.max(100, state.H - FRAME.top - foot);
  const padX = Math.max(18, Math.round(availW * 0.025));
  const padY = Math.max(16, Math.round(availH * 0.032));
  fitZoom = Math.min((availW - 2 * padX) / (x1 - x0), (availH - 2 * padY) / (y1 - y0));   // contain: whole window fits with dark margin on all four sides
  minZoom = HOSTED ? fitZoom * 0.35 : fitZoom;
  maxZoom = 185 / W.meanR;                                          // close-up antique glass: rich detail without oversized empty panes
}
function farView() { const [x0, y0, x1, y1] = W.bounds; return [(x0 + x1) / 2, (y0 + y1) / 2 + (FRAME.top - foot) / 2 / fitZoom, fitZoom]; }
function resolveFocus(f) {
  if (!f) return null;
  const low = f.toLowerCase();
  const node = W.g.nodes.findIndex((nd) => nd.id === f || nd.ref === f);
  if (node >= 0) return { cell: node };
  const c = W.g.clusters.findIndex((cl) => cl.name.toLowerCase() === low || cl.motif === f);
  if (c >= 0) return { bloom: c };
  const byLabel = W.g.nodes.findIndex((nd) => nd.label.toLowerCase() === low);
  if (byLabel >= 0) return { cell: byLabel };
  return null;
}
function bloomFrame(c) {
  if (c < 0 || c >= W.C || !W.N) return farView();
  // the bloom's real extent: its cells' bounding box
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < W.N; i++) if (W.cl[i] === c) { const r = W.rr[i]; x0 = Math.min(x0, W.SX[i] - r); x1 = Math.max(x1, W.SX[i] + r); y0 = Math.min(y0, W.SY[i] - r); y1 = Math.max(y1, W.SY[i] + r); }
  if (!Number.isFinite(x0)) return farView();
  const z = Math.min((state.W - 2 * FRAME.side) / Math.max(1e-3, x1 - x0), (state.H - FRAME.top - FRAME.bottom - 60) / Math.max(1e-3, y1 - y0)) * 0.94;
  return [(x0 + x1) / 2, (y0 + y1) / 2 - 10 / z, z];
}
function midView(f) { if (!W.C) return farView(); const r = resolveFocus(f) || { bloom: 0 }; if (r.bloom !== undefined) return bloomFrame(r.bloom); const c = W.cl[r.cell]; const v = bloomFrame(c); return [W.incX[r.cell], W.incY[r.cell], v[2]]; }
function cellZoom(i, px = 190) { return Math.min(maxZoom, Math.max(px / Math.max(W.incR[i], 1e-3), fitZoom * 4)); }
function nearView(f) { if (!W.N) return farView(); const r = resolveFocus(f) || { cell: W.motifNode[0] }; const i = r.cell !== undefined ? r.cell : W.motifNode[r.bloom]; if (i === undefined || i < 0 || i >= W.N) return farView(); return [W.incX[i], W.incY[i], cellZoom(i)]; }
function setView(x, y, z) { state.zoom = clampZ(z); state.cx = x; state.cy = y; state.logZ = state.targetLogZ = Math.log(state.zoom); state.vx = state.vy = 0; state.anchor = null; state.fly = null; state.hoverMoved = false; state.hoverDim = false; clampPan(); }
const clampZ = (z) => Math.max(minZoom, Math.min(maxZoom, z));
function clampPan() {
  // the visible glass is the rect inside the stone; never pan past the window's own edge
  const [x0, y0, x1, y1] = W.bounds, z = state.zoom;
  if (HOSTED && hostFree) {
    const ox = hostFree.x + hostFree.w / 2 - state.W / 2, oy = hostFree.y + hostFree.h / 2 - state.H / 2;
    state.cx = Math.max(x0 - ox / z, Math.min(x1 - ox / z, state.cx));
    state.cy = Math.max(y0 + oy / z, Math.min(y1 + oy / z, state.cy));
    return;
  }
  const loX = x0 + (state.W / 2 - FRAME.side) / z, hiX = x1 - (state.W / 2 - FRAME.side) / z;
  const loY = y0 + (state.H / 2 - foot) / z, hiY = y1 - (state.H / 2 - FRAME.top) / z;
  state.cx = loX > hiX ? (loX + hiX) / 2 : Math.max(loX, Math.min(hiX, state.cx));
  state.cy = loY > hiY ? (loY + hiY) / 2 : Math.max(loY, Math.min(hiY, state.cy));
}
function initFigsCanvas() {
  const fc = $('#figs'); if (!fc) return;
  const fw = Math.round(state.W * finest()), fh = Math.round(state.H * finest());
  if (fc.width !== fw || fc.height !== fh) {
    fc.width = fw; fc.height = fh;
    fc.style.width = state.W + 'px'; fc.style.height = state.H + 'px';
    const fctx = fc.getContext('2d');
    if (fctx) fctx.clearRect(0, 0, fw, fh);
  }
}
const finest = () => Math.min(devicePixelRatio || 1, 2);
let grain = 1;   // fewer pixels while it moves, where a computer needs that (../../pace.js)
function pixels() { state.dpr = finest() * grain; R.resize(Math.round(state.W * state.dpr), Math.round(state.H * state.dpr)); }
function resize() {
  if (innerWidth <= 0 || innerHeight <= 0) return;
  state.W = innerWidth; state.H = innerHeight;
  canvas.style.width = state.W + 'px'; canvas.style.height = state.H + 'px';
  pixels();
  initFigsCanvas();
  if (W) { const zf = state.zoom / fitZoom; computeFit(); state.zoom = clampZ(zf * fitZoom); state.logZ = state.targetLogZ = Math.log(state.zoom); clampPan(); }
  planChrome();
}
const toWorld = (sx, sy) => [state.cx + (sx - state.W / 2) / state.zoom, state.cy - (sy - state.H / 2) / state.zoom];
const toScreen = (wx, wy) => [(wx - state.cx) * state.zoom + state.W / 2, state.H / 2 - (wy - state.cy) * state.zoom];

canvas.addEventListener('wheel', (e) => {
  e.preventDefault(); if (!ready) return;
  if (!e.ctrlKey && (e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.15)) return;
  userInput();
  state.hoverMoved = false; state.hoverDim = false;
  if (state.hover >= 0) setHover(-1);
  state.fly = null;
  const raw = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
  const gain = e.ctrlKey ? 0.009 : 0.00145;
  const cap = e.ctrlKey ? 0.12 : 0.35;
  const dz = Math.max(-cap, Math.min(cap, -raw * gain));
  state.targetLogZ = Math.log(clampZ(Math.exp(state.targetLogZ + dz)));
  state.anchor = { sx: e.clientX, sy: e.clientY, w: toWorld(e.clientX, e.clientY) };
}, { passive: false });
let downX = 0, downY = 0, downMoved = false;
canvas.addEventListener('pointerdown', (e) => { if (!ready || e.button) return; /* the first button takes hold, and no other */ userInput(); state.hoverMoved = false; state.hoverDim = false; if (state.hover >= 0) setHover(-1); state.dragging = true; downX = e.clientX; downY = e.clientY; downMoved = false; state.moved = 0; state.vx = state.vy = 0; if (aside && state.fly) aside.held = { cx: state.cx, cy: state.cy, zoom: state.zoom }; state.fly = null; state.anchor = null; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  state.mouse = [e.clientX, e.clientY];
  if (state.dragging && !(e.buttons & 1)) letGo();   // it was let go of where nobody could tell us
  if (!ready) return;
  if (!state.dragging && Math.hypot(e.clientX - state.lastMouse[0], e.clientY - state.lastMouse[1]) > 2) {
    state.hoverMoved = true;
    state.lastMouse = [e.clientX, e.clientY];
  }
  if (state.ambient && performance.now() - state.ambientSince > 1200) userInput();
  if (!state.dragging) return;
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) downMoved = true;
  if (!downMoved) return;
  const dx = -e.movementX / state.zoom, dy = e.movementY / state.zoom;
  state.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
  state.cx += dx; state.cy += dy; clampPan();
  const dt = Math.max(1 / 240, frameDt);
  state.vx += (dx / dt - state.vx) * 0.35; state.vy += (dy / dt - state.vy) * 0.35;
});
canvas.addEventListener('pointerup', (e) => {
  if (!ready || !state.dragging || e.button) return;
  state.dragging = false;
  if (!downMoved) {
    const s = pickAt(e.clientX, e.clientY);
    if (app) {
      const lk = pickLink(e.clientX, e.clientY), p = s >= 0 ? toScreen(W.incX[s], W.incY[s]) : null;
      const inCore = p && Math.hypot(e.clientX - p[0], e.clientY - p[1]) <= Math.min(10, W.incR[s] * state.zoom * 0.45);
      if (lk >= 0 && !inCore) app.pressed(-1, e.clientX, e.clientY);
      else if (s >= 0) app.pressed(s, e.clientX, e.clientY, { size: 2 * W.incR[s] * state.zoom });
      else if (state.selected >= 0 || state.link >= 0) app.pressed(-1, e.clientX, e.clientY);
    } else if (s >= 0) select(s, true); else deselect();
    state.vx = state.vy = 0;
  }
});
// A drag that is taken away (another window comes to the front, the system wants the finger) ends where it is.
const letGo = () => { state.dragging = false; downMoved = false; state.vx = state.vy = 0; state.keys.clear(); };
canvas.addEventListener('pointercancel', letGo);
addEventListener('blur', letGo);
canvas.addEventListener('pointerleave', () => { state.mouse = [-1, -1]; state.hoverMoved = false; });
canvas.addEventListener('contextmenu', (e) => {
  if (!ready || !app) return;
  e.preventDefault();
  const s = pickAt(e.clientX, e.clientY), lk = pickLink(e.clientX, e.clientY), p = s >= 0 ? toScreen(W.incX[s], W.incY[s]) : null;
  const inCore = p && Math.hypot(e.clientX - p[0], e.clientY - p[1]) <= Math.min(10, W.incR[s] * state.zoom * 0.45);
  if (lk >= 0 && !inCore) app.inspect(-1, e.clientX, e.clientY);
  else if (s >= 0) app.inspect(s, e.clientX, e.clientY);
  else app.inspect(-1, e.clientX, e.clientY);
});
canvas.addEventListener('dblclick', (e) => {
  if (!ready) return;
  const s = pickAt(e.clientX, e.clientY);
  if (app) app.doublePressed(s, e.clientX, e.clientY, { size: s >= 0 ? 2 * W.incR[s] * state.zoom : 0 });
  else if (s >= 0) flyToCell(s, 1.0);
});
addEventListener('keydown', (e) => {
  if (!ready) return;
  if (e.target.tagName === 'INPUT') { if (e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === 'Escape') closeSearch(); else if (e.key === 'Enter') goResult(); else if (e.key === 'ArrowDown') { resultSel = Math.min(results.length - 1, resultSel + 1); drawResults(); e.preventDefault(); } else if (e.key === 'ArrowUp') { resultSel = Math.max(0, resultSel - 1); drawResults(); e.preventDefault(); } return; }
  const k = e.key;
  if (state.ambient && !(k === 'a' || k === 'A')) { stopAmbient(); if (k !== 'Escape') return; }
  state.lastInput = performance.now();
  if (k === '/') { e.preventDefault(); openSearch(); return; }
  if (k === 'Escape') return escape();
  if (k === 'd' || k === 'D') return toggleDecor();
  if (k === 'l' || k === 'L') return toggleLegend();
  if (k === 'a' || k === 'A') return state.ambient ? stopAmbient() : startAmbient();
  if (k === 'p' || k === 'P') { state.hud = !state.hud; $('#hud').hidden = !state.hud; R.timing = state.hud; return; }
  if (k === 't' || k === 'T') { relight(); return; }
  if (k === 'r' || k === 'R') { toggleRecord(); return; }
  if (k === 'o' || k === 'O') { setUntouched(!rest.untouched); return; }
  if (k === 'h' || k === 'H') { cycleHour(e.shiftKey ? -1 : 1); return; }
  if (k === 'Backspace' && (rest.open || rest.stack.length > 1)) { stepBack(); return; }
  if (k === '0' || k === 'Home') { restoreYearIfSweeping(true); flyTo(...farView()); return; }
  if (k === '+' || k === '=') return zoomBy(0.45);
  if (k === '-' || k === '_') return zoomBy(-0.45);
  if (k === 'Enter') { if (state.selected >= 0 && !(e.target && e.target.closest && e.target.closest('button, a'))) fallInto(state.selected); return; }
  state.keys.add(k.length === 1 ? k.toLowerCase() : k);
});
addEventListener('keyup', (e) => state.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
function zoomBy(d) { state.fly = null; state.targetLogZ = Math.log(clampZ(Math.exp(state.targetLogZ + d))); state.anchor = { sx: state.W / 2, sy: state.H / 2, w: [state.cx, state.cy] }; }
function escape() {
  if (rest.proposal) { answerProposal(false); return; }
  if (rest.open) { toggleRecord(false); return; }
  if (!$('#page').hidden) { closePage(); return; }
  if (state.legend) return toggleLegend();
  if (state.selected >= 0) return deselect();
  if (state.year < YEAR_END - 0.05 && state.yearRate > 0) { restoreYearIfSweeping(true); return; }
  const zf = state.zoom / fitZoom;
  if (zf > 1.05) { if (zf > 6 && W.C > 0) { const c = nearestBloom(state.cx, state.cy); flyTo(...bloomFrame(c)); } else flyTo(...farView()); }
}
function userInput() { state.lastInput = performance.now(); if (state.ambient) stopAmbient(); if (rest.tourToken) { rest.tourToken++; } }

// van Wijk & Nuij smooth zoom-pan
function vanWijk(a, b, rho) {
  const rho2 = rho * rho, rho4 = rho2 * rho2; const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  if (d2 < 1e-12) { const S = Math.log(b.w / a.w) / rho; return { len: Math.abs(S), at: (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) }) }; }
  const d1 = Math.sqrt(d2);
  const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1); const S = (r1 - r0) / rho;
  return { len: Math.abs(S), at: (t) => { const s = t * S; const u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; } };
}
function flyTo(x, y, z, durScale = 1) {
  z = clampZ(z);
  state.hoverMoved = false; state.hoverDim = false;
  if (reduced) { setView(x, y, z); return; }
  const path = vanWijk({ x: state.cx, y: state.cy, w: state.W / state.zoom }, { x, y, w: state.W / z }, 1.25);
  state.fly = { path, dest: [x, y, z], t: 0, T: Math.max(0.7, Math.min(5.5, path.len * 0.85)) * durScale };
  state.anchor = null; state.vx = state.vy = 0;
}
function flyToCell(i, durScale = 1) { const z = Math.max(state.zoom, cellZoom(i)); flyTo(W.incX[i], W.incY[i], z, durScale); }
function updateCamera(dt) {
  if (state.fly) {
    const f = state.fly; f.t = Math.min(1, f.t + dt / f.T);
    const e = f.t * f.t * f.t * (f.t * (f.t * 6 - 15) + 10);
    const p = f.path.at(e);
    state.cx = p.x; state.cy = p.y; state.zoom = clampZ(state.W / p.w); state.logZ = state.targetLogZ = Math.log(state.zoom);
    if (f.t >= 1) state.fly = null;
    clampPan();
    return;
  }
  const k = reduced ? 1 : 1 - Math.exp(-dt / 0.1);
  if (Math.abs(state.targetLogZ - state.logZ) < 1e-4 || reduced) state.logZ = state.targetLogZ;
  else state.logZ += (state.targetLogZ - state.logZ) * k;
  state.zoom = Math.exp(state.logZ);
  if (state.anchor) {
    state.cx = state.anchor.w[0] - (state.anchor.sx - state.W / 2) / state.zoom;
    state.cy = state.anchor.w[1] + (state.anchor.sy - state.H / 2) / state.zoom;
    if (Math.abs(state.targetLogZ - state.logZ) < 1e-4) state.anchor = null;
  }
  // keyboard pan
  const sp = 620 / state.zoom * dt; let kx = 0, ky = 0;
  if (state.keys.has('ArrowLeft') || state.keys.has('a')) kx -= 1; if (state.keys.has('ArrowRight')) kx += 1;
  if (state.keys.has('ArrowUp') || state.keys.has('w')) ky += 1; if (state.keys.has('ArrowDown') || state.keys.has('s')) ky -= 1;
  if (kx || ky) { state.cx += kx * sp; state.cy += ky * sp; state.vx = state.vy = 0; }
  if (reduced && !state.dragging) { state.vx = state.vy = 0; }
  if (!state.dragging) {
    state.cx += state.vx * dt; state.cy += state.vy * dt;
    const dec = Math.exp(-dt / 0.33); state.vx *= dec; state.vy *= dec;
    if (Math.abs(state.vx) + Math.abs(state.vy) <= 1.5 / state.zoom) { state.vx = 0; state.vy = 0; }
  }
  clampPan();
}
const cameraMoving = () => !!state.fly || state.dragging || state.keys.size > 0 || Math.abs(state.vx) + Math.abs(state.vy) > 1.5 / state.zoom || Math.abs(state.targetLogZ - state.logZ) > 1e-4;

// ------------------------------------------------------------------------------ meta: names, texts
function buildMeta() {
  W.motifOf = W.g.clusters.map((c) => A.get(c.motif));
  W.realText = new Array(W.N);
  W.bloomSince = W.g.clusters.map((c, ci) => {
    const hub = W.motifNode && W.motifNode[ci] >= 0 ? W.g.nodes[W.motifNode[ci]] : null;
    const it = (hub && hub.ref ? A.get(hub.ref) : null) || A.get(c.motif) || {};
    if (it.yearLabel) return it.yearLabel;
    const yr = typeof it.year === 'number' && it.year !== 0 ? it.year : (hub && typeof hub.year === 'number' && hub.year !== 0 ? hub.year : null);
    return yr !== null ? formatSignedYear(yr) : null;
  });
  W.byYear = new Map();
  for (let i = 0; i < W.N; i++) { const y = Math.min(W.year[i], LAST_YEAR); W.byYear.set(y, (W.byYear.get(y) || 0) + 1); }
}
const LIVE_TYPE_LABELS = {
  work: 'work', text: 'chapter', block: 'passage', footnote: 'footnote', passage: 'passage',
  annotation: 'note', manuscript: 'manuscript', chapter: 'manuscript chapter', character: 'character',
  memory: 'memory', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery',
  interpretation: 'interpretation', understanding: 'agent note', research: 'research', summons: 'summons',
};
function realTypeName(i) {
  const ref = W.g.nodes[i] && W.g.nodes[i].ref;
  if (ref) {
    const ty = A.typeOf(ref);
    if (ty && LIVE_TYPE_LABELS[ty]) return LIVE_TYPE_LABELS[ty];
  }
  return TYPE_NAMES[W.type[i]];
}
function formatSignedYear(y) {
  if (!Number.isFinite(y)) return '';
  return y < 0 ? `${Math.abs(Math.round(y))} BC` : String(Math.round(y));
}
function realYearLabel(i) {
  const nd = W.g.nodes[i];
  const ref = nd && nd.ref;
  if (ref) {
    try {
      const ty = A.typeOf(ref), it = A.get(ref);
      if (ty === 'work' && it) return it.yearLabel || formatSignedYear(it.year ?? nd.year);
      if ((ty === 'text' || ty === 'block' || ty === 'footnote' || ty === 'passage') && it) {
        let w = it.workId ? A.get(it.workId) : null;
        if (!w && (ty === 'block' || ty === 'footnote')) {
          const e = A.entry(ref);
          const p = e && e.parent ? A.get(e.parent) : null;
          if (p && p.workId) w = A.get(p.workId);
        }
        if (w && w.yearLabel) return w.yearLabel;
      }
      const d = A.dateOf(ref);
      if (d && ty !== 'work' && ty !== 'text' && ty !== 'block' && ty !== 'footnote' && ty !== 'passage') {
        return A.formatDate(d);
      }
    } catch (_) {}
  }
  return formatSignedYear(nd ? nd.year : W.year[i]);
}
function textExcerpt(it, maxLen = 320) {
  if (!it || !Array.isArray(it.blocks)) return null;
  const parts = [];
  let len = 0;
  for (let k = 0; k < it.blocks.length && len < maxLen; k++) {
    const b = it.blocks[k];
    const s = (b.lines ? b.lines.map((l) => l.text).join(' / ') : (b.text || '')).replace(/\s+/g, ' ').trim();
    if (!s) continue;
    parts.push(s);
    len += s.length + 1;
    if (parts.length >= 3 && len >= 90) break;
  }
  if (!parts.length) return null;
  const joined = parts.join(' ');
  return joined.length > maxLen ? joined.slice(0, maxLen).replace(/\s+\S*$/, '') + ' …' : joined;
}
function quoteOf(i) {
  if (W.realText[i] !== undefined) return W.realText[i];
  const ref = W.g.nodes[i].ref; let q = null;
  if (ref) {
    try {
      const ty = A.typeOf(ref), it = A.get(ref);
      if (ty === 'annotation') q = it.quote || it.note;
      else if (ty === 'memory') q = (it.text || [])[0];
      else if (ty === 'motif') q = it.gloss;
      else if (ty === 'hypothesis') q = it.claim;
      else if (ty === 'discovery') q = it.thesis;
      else if (ty === 'interpretation') q = it.text;
      else if (ty === 'text') q = textExcerpt(it, 320);
      else if (ty === 'chapter') q = (it.opening && it.opening[0]) || (it.text && it.text[0]) || it.summary;
      else if (ty === 'work') q = it.note || [it.author, it.yearLabel || it.year].filter(Boolean).join(', ');
      else if (ty === 'character') q = it.note || it.role;
      else if (ty === 'manuscript') q = it.premise;
      else q = ref.startsWith('note:') ? plainWords(A.textOf(ref), W.g.nodes[i].label) : A.textOf(ref);
    } catch (e) { q = null; }
    if (q && ref.startsWith('note:')) return (W.realText[i] = q);
    if (q) q = String(q).replace(/\*(.+?)\*/g, '$1').replace(/\s+/g, ' ').trim();
  }
  W.realText[i] = q || null;
  return W.realText[i];
}
const cellLabel = (i) => W.g.nodes[i].label;
const nameThere = (i) => (alone() ? cellLabel(i) : ownName(cellLabel(i), W.g.clusters[W.cl[i]].name)); // in its own bloom, unless only some cells are lit and no bloom is named

// ------------------------------------------------------------------------------ picking and focus
function pickAt(sx, sy) { const [wx, wy] = toWorld(sx, sy); const s = pickSite(W, wx, wy); return s >= 0 && s < W.N && isThere(s) ? s : -1; }
// ------------------------------------------------------------------ looking back (../../came.js)
let came = null, glazed = null;   // glazed: what the window was last told of when each came
const isThere = (i) => !came?.on || came.there(i) >= 0.5;
/** The panes are given their days when somebody looks back, and their years again afterwards. */
function glaze() {
  const now = came?.on ? came.things : W.yearF;
  if (glazed && glazed.W === W && glazed.now === now && glazed.version === came.version) return;
  const first = !glazed && !came?.on;
  glazed = { W, now, version: came?.version };
  if (!first) R.uploadCame(now);
}
/** A wire is soldered when the first relation it stands for has come: from one end to the other, in the course of that day. */
const soldered = {};   // bloom, lot, focus: { list, segs, studs }, as they were given to the renderer
let firstTies = { version: -1 }, wasBack = false;
function solder() {
  if (!came || (!came.on && !wasBack)) return;
  wasBack = came.on;
  if (firstTies.version !== came.version || firstTies.W !== W) {
    firstTies = { version: came.version, W, bloom: new Map(), lot: new Map() };
    for (let e = 0; e < W.E; e++) for (const [of, m] of [[W.cl, firstTies.bloom], [W.lot, firstTies.lot]]) {
      const a = of[W.src[e]], b = of[W.dst[e]]; if (a === b) continue;
      const k = Math.min(a, b) + ' ' + Math.max(a, b) + (W.ep[e] >= 2 ? ' agent' : ' human');
      if (!(m.get(k) <= came.ties[e])) m.set(k, came.ties[e]);
    }
  }
  let changed = false;
  for (const [name, set] of Object.entries(soldered)) {
    let ends = false;
    for (const s of set.list) {
      const tie = s.e !== undefined ? came.ties[s.e] : firstTies[name].get(s.agg.a + ' ' + s.agg.b + ' ' + s.part) ?? EVER;
      const t = came.on ? Math.min(1, Math.max(0, (came.at - Math.max(tie, came.things[s.from], came.things[s.to])) / 0.8)) : 1, reveal = t >= 1 ? 1e9 : s.total * t * t * (3 - 2 * t);
      if (R.seamData[s.id * 8 + 4] !== reveal) { R.seamData[s.id * 8 + 4] = reveal; changed = true; }
      s.studs.forEach((k, end) => { const is = t > (end ? 0 : 0.97) ? 1 : 0; if (k >= 0 && set.studs[k * 5 + 4] !== is) { set.studs[k * 5 + 4] = is; ends = true; } });
    }
    if (ends) R.setSeams(name, set.segs, set.studs);
  }
  if (changed) R.uploadSeams();
}
const focusTarget = new Float32Array(1), focusShown = new Float32Array(1);
let focusDirty = true;
function initFocus() { W.fT = new Float32Array(W.S).fill(0.5); W.fS = new Float32Array(W.S).fill(0.5); W.inkT = new Float32Array(W.S); W.inkS = new Float32Array(W.S); W.deepT = new Float32Array(W.S); W.deepS = new Float32Array(W.S); W.deepBy = ''; W.rimT = new Float32Array(W.S); W.rimS = new Float32Array(W.S); }
function neighbours(i) { const out = []; for (let k = W.off[i]; k < W.off[i + 1]; k++) out.push([W.adj[k], W.adjE[k]]); return out; }
const alone = () => (state.link >= 0 ? new Set([W.src[state.link], W.dst[state.link]]) : state.selected < 0 ? state.lit : null);
function applyFocus() {
  const sel = state.selected, al = alone(), hov = al ? -1 : state.hover;
  const dimByHover = sel < 0 && !al && hov >= 0 && state.hoverDim && state.hoverMoved;
  if (al) {
    W.fT.fill(0.0); W.rimT.fill(0);
    for (let k = W.N; k < W.S; k++) W.fT[k] = 0.2;
    for (const i of al) if (i >= 0 && i < W.N) { W.fT[i] = 0.85; W.rimT[i] = 1; }
  } else if (sel >= 0) {
    W.fT.fill(0.0); W.rimT.fill(0);
    for (let k = W.N; k < W.S; k++) W.fT[k] = 0.2;
    const shown = focusSeams.targets || new Set();
    for (let k = W.off[sel]; k < W.off[sel + 1]; k++) if (isThere(W.adj[k])) W.fT[W.adj[k]] = shown.has(W.adj[k]) ? 0.62 : 0.3;
    W.fT[sel] = 0.8; W.rimT[sel] = 1;
    if (hov >= 0 && hov !== sel) W.rimT[hov] = 0.85;
  } else if (dimByHover) {
    W.fT.fill(0.32); W.rimT.fill(0);
    for (let k = W.N; k < W.S; k++) W.fT[k] = 0.38;
    const shown = focusSeams.targets || new Set();
    for (let k = W.off[hov]; k < W.off[hov + 1]; k++) if (isThere(W.adj[k])) W.fT[W.adj[k]] = shown.has(W.adj[k]) ? 0.62 : 0.44;
    W.fT[hov] = 0.78; W.rimT[hov] = 1;
  } else {
    W.fT.fill(0.5); W.rimT.fill(0);
    if (hov >= 0) { W.rimT[hov] = 0.85; W.fT[hov] = 0.72; }
  }
  focusDirty = true;
}
let stateTexBusy = false;
function updateStateTex(dt) {
  const k = reduced ? 1 : 1 - Math.exp(-dt / 0.14);
  let changed = focusDirty; focusDirty = false;
  let easing = false;
  const d = R.stateData;
  for (let i = 0; i < W.S; i++) {
    let a = W.fS[i], b = W.fT[i]; if (a !== b) { a += (b - a) * k; if (Math.abs(b - a) < 0.004) a = b; else easing = true; W.fS[i] = a; changed = true; }
    let c = W.inkS[i], e = W.inkT[i]; if (c !== e) { c += (e - c) * k; if (Math.abs(e - c) < 0.004) c = e; else easing = true; W.inkS[i] = c; changed = true; }
    let n = W.deepS[i], nt = W.deepT[i]; if (n !== nt) { n += (nt - n) * k; if (Math.abs(nt - n) < 0.004) n = nt; else easing = true; W.deepS[i] = n; changed = true; }
    let r = W.rimS[i], rt = W.rimT[i]; if (r !== rt) { r += (rt - r) * k; if (Math.abs(rt - r) < 0.004) r = rt; else easing = true; W.rimS[i] = r; changed = true; }
  }
  stateTexBusy = easing;
  if (!changed) return;
  for (let i = 0; i < W.S; i++) { d[i * 4] = Math.round(W.fS[i] * 255); d[i * 4 + 1] = Math.round(W.inkS[i] * 255); d[i * 4 + 2] = Math.round(W.deepS[i] * 255); d[i * 4 + 3] = Math.round(W.rimS[i] * 255); }
  R.uploadState();
}
function updateHover(now) {
  if (state.ambient || alone() || state.mouse[0] < 0 || cameraMoving() || !$('#search').hidden || overChrome()) { state.hoverCand = -1; if (state.hover >= 0 && !state.ambient) setHover(-1); return; }
  const s = pickAt(state.mouse[0], state.mouse[1]);
  if (s !== state.hoverCand) { state.hoverCand = s; state.hoverSince = now; state.hoverDim = false; }
  const zf = fitZoom ? state.zoom / fitZoom : 1;
  const dwellTip = zf < 1.65 ? 240 : 120;
  if (state.hover >= 0 && s !== state.hover && zf >= 1.65 && !state.hoverMoved) setHover(-1); // the picture went to another place under a still pointer
  if (s !== state.hover && now - state.hoverSince > dwellTip && (zf < 1.65 || state.hoverMoved)) setHover(s);
  if (state.hoverMoved && s >= 0 && s === state.hover && !state.hoverDim && now - state.hoverSince > (zf < 1.65 ? 280 : 420)) {
    state.hoverDim = true;
    if (state.selected < 0) buildFocusSeams(s);
    applyFocus();
  }
}
function overChrome() { const [x, y] = state.mouse; const els = document.elementsFromPoint ? document.elementsFromPoint(x, y) : []; return els.some((el) => el.closest && el.closest('#detail, #legend, #record, #proposal, #scrub, #search, #keybtn, #plaque')); }
function setHover(s) {
  state.hover = s;
  if (s < 0) state.hoverDim = false;
  const zf = fitZoom ? state.zoom / fitZoom : 1;
  if (state.selected < 0) {
    if (s >= 0 && (zf < 1.65 || state.hoverDim)) buildFocusSeams(s);
    else if (s < 0) buildFocusSeams(-1);
  }
  applyFocus(); updateTip();
}
function select(i, fly) {
  state.selected = i;
  if (rest.open) rest.lockedTarget = reqTarget();
  buildFocusSeams(i); applyFocus(); if (!HOSTED) openDetail(i); updateTip(); renderRecord();
  if (fly) { const z = Math.max(state.zoom, Math.min(cellZoom(i, 90), fitZoom * 6)); flyTo(W.incX[i] + 160 / z, W.incY[i], z, 0.9); }
}
function deselect() { state.selected = -1; if (rest.open) rest.lockedTarget = reqTarget(); buildFocusSeams(alone() ? -1 : state.hover); applyFocus(); closeDetail(); updateTip(); renderRecord(); }

// ------------------------------------------------------------------------------ seams: gold along the leading
const SEAM_BASE = { bloom: 0, lot: 600, focus: 1300, lay: 1400 };
function kindStyle(kind) {
  if (kind === KIND.contains || kind === KIND.wrote) return [0, 3.6];
  if (kind === KIND.annotates || kind === KIND.cites || kind === KIND.links) return [1, 2.2];
  if (kind === KIND.echoes || kind === KIND.recalls || kind === KIND.drafts) return [2, 3.0];
  if (kind === KIND.bridges) return [3, 4.0];
  return [1, 2.4]; // inferred
}
const metalOf = (p) => (p === 0 ? 0 : p === 1 ? 1 : 2);
// seams: [{ path:[v…], from, to, style, metal, width, conf, alpha, studFrom, studTo, reveal }]
/** The middle of the lead between two panes that lie side by side, or null. */
function between(a, b) {
  if (!W.sides) {
    W.sides = new Map();
    for (let e = 0; e < W.NE; e++) {
      const p = W.LE_c0[e], q = W.LE_c1[e]; if (p < 0 || q < 0 || p >= W.N || q >= W.N) continue;
      const key = Math.min(p, q) * 65536 + Math.max(p, q), had = W.sides.get(key);
      if (had === undefined || W.LElen[e] > W.LElen[had]) W.sides.set(key, e);
    }
  }
  const e = W.sides.get(Math.min(a, b) * 65536 + Math.max(a, b));
  if (e === undefined || W.LElen[e] < W.meanR * 0.3) return null;
  const v = W.LE_a[e], u = W.LE_b[e];
  return [(W.LX[v] + W.LX[u]) / 2, (W.LY[v] + W.LY[u]) / 2];
}
function seamGeometry(seams, base) {
  const usage = new Map();
  seams.forEach((s, si) => {
    if (s.style === 4 || s.bundle !== false) return;
    for (let k = 0; k + 1 < s.path.length; k++) {
      const a = s.path[k], b = s.path[k + 1]; const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      let u = usage.get(key); if (!u) usage.set(key, (u = []));
      u.push(si);
    }
  });
  const laneOff = new Map();
  for (const [key, u] of usage) {
    if (u.length < 2) { laneOff.set(key, [0]); continue; }
    u.sort((p, q) => p - q);
    const sp = Math.min(1, 16 / u.reduce((t, si) => t + seams[si].width + 1.2, 0));
    let total = 0; for (const si of u) total += (seams[si].width + 1.2) * sp; total -= 1.2 * sp;
    let acc = -total / 2; const offs = [];
    for (const si of u) { offs.push(acc + seams[si].width * sp / 2); acc += (seams[si].width + 1.2) * sp; }
    laneOff.set(key, offs.map((o, k) => [u[k], o]));
  }
  const segs = [], studs = [];
  const pd = R.seamData, most = ((base === SEAM_BASE.bloom ? W.bloomAgg : W.lotAgg)[0] || { n: 1 }).n;
  seams.forEach((s, si) => {
    const id = base + si;
    // two panes side by side are stitched together across the lead between them; others are joined along the leading
    const stitch = s.e !== undefined && between(s.from, s.to);
    const pts = stitch ? [stitch] : Array.from(s.path, (v) => [W.LX[v], W.LY[v]]);
    // offsets at the lead edges, in this seam's direction of travel
    const eo = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = s.path[k], b = s.path[k + 1]; const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      const lo = laneOff.get(key); let o = 0;
      if (lo && lo.length && Array.isArray(lo[0])) { const f = lo.find((x) => x[0] === si); o = f ? f[1] : 0; }
      eo.push(a < b ? o : -o);
    }
    const vo = pts.map((_, k) => (k === 0 ? eo[0] || 0 : k === pts.length - 1 ? eo[k - 1] || 0 : ((eo[k - 1] || 0) + (eo[k] || 0)) / 2));
    // spurs into the end cells, ending in studs seated cleanly near the bevel rim (never crossing central inscriptions)
    const spur = (cell, [x, y]) => { const ix = W.incX[cell], iy = W.incY[cell]; const dx = ix - x, dy = iy - y; const d = Math.hypot(dx, dy) || 1; const L = Math.min(d * (stitch ? 0.4 : 0.24), W.meanR * 0.65); return [x + dx / d * L, y + dy / d * L]; };
    const [first, last] = [pts[0], pts[pts.length - 1]];
    if (s.smooth) { for (let it = 0; it < 2; it++) { const np = [pts[0]], nv = [vo[0]]; for (let k = 0; k + 1 < pts.length; k++) { const p = pts[k], q = pts[k + 1]; np.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]); nv.push(vo[k] * 0.75 + vo[k + 1] * 0.25, vo[k] * 0.25 + vo[k + 1] * 0.75); } np.push(pts[pts.length - 1]); nv.push(vo[vo.length - 1]); pts.length = 0; pts.push(...np); vo.length = 0; vo.push(...nv); } }
    if (s.studFrom) { pts.unshift(spur(s.from, first)); vo.unshift(0); }
    if (s.studTo) { pts.push(spur(s.to, last)); vo.push(0); }
    let cum = 0;
    for (let k = 0; k + 1 < pts.length; k++) {
      const L = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
      segs.push(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], vo[k], vo[k + 1], cum, cum + L, id);
      cum += L;
    }
    const q = id * 8;
    pd[q] = s.style; pd[q + 1] = s.metal; pd[q + 2] = s.width; pd[q + 3] = s.conf;
    pd[q + 4] = s.reveal === undefined ? 1e9 : s.reveal; pd[q + 5] = s.alpha ?? 1; pd[q + 6] = cum; pd[q + 7] = s.n ? strength(s.n, most) : 0.3;
    s.total = cum; s.id = id; s.pts = pts; s.studs = [s.studTo ? studs.length / 5 : -1, s.studFrom ? studs.length / 5 + (s.studTo ? 1 : 0) : -1];
    const sr = Math.max(2.2, s.width * 0.95 + 0.8);
    if (s.studTo) { const p = pts[pts.length - 1]; studs.push(p[0], p[1], sr, s.metal, 1); s.studToAt = p; }
    if (s.studFrom) { const p = pts[0]; studs.push(p[0], p[1], sr, s.metal, 1); s.studFromAt = p; }
  });
  R.uploadSeams();
  return [new Float32Array(segs), new Float32Array(studs)];
}
// far: one cable per pair of blooms, as thick as the relations between them (human and book; agents' beside it, broken)
let bloomSeams = [];
function buildBloomSeams() {
  const top = W.bloomAgg.slice(0, 22);
  const list = [];
  if (W.bloomRoutes && W.bloomRoutes.length) {
    const byPair = new Map();
    for (const r of top) byPair.set(r.a * 1000 + r.b, r);
    for (const [a, b, pathArr] of W.bloomRoutes) {
      const r = byPair.get(a * 1000 + b); if (!r) continue;
      const from = W.motifNode[r.a], to = W.motifNode[r.b];
      const hum = r.n - r.agent;
      if (hum > 0) list.push({ path: pathArr, from, to, style: 4, metal: 0, width: Math.min(6.5, 1.1 + Math.sqrt(hum) * 0.55), conf: 1, studFrom: true, studTo: true, agg: r, part: 'human', n: hum, smooth: true });
      if (r.agent > 0) list.push({ path: pathArr, from, to, style: 4, metal: 2, width: Math.min(4.5, 1.1 + Math.sqrt(r.agent) * 0.55), smooth: true, conf: 0.75, studFrom: false, studTo: false, agg: r, part: 'agent', n: r.agent });
    }
  } else {
    const bySrc = new Map();
    for (const r of top) { (bySrc.get(r.a) || bySrc.set(r.a, []).get(r.a)).push(r); }
    for (const [a, rs] of bySrc) {
      const from = W.motifNode[a];
      if (from < 0) continue;
      const routes = routeFrom(W, from, rs.map((r) => W.motifNode[r.b]).filter((x) => x >= 0), { penalty: (e) => { const p = W.LE_c0[e], q = W.LE_c1[e]; if (q < 0) return 6.0; if (p >= W.N || q < 0 || q >= W.N) return 0.75; return (W.cl[p] === a && W.cl[q] === a) ? 1 : 2.6; } });
      for (const r of rs) {
        const p = routes.get(W.motifNode[r.b]); if (!p) continue;
        const hum = r.n - r.agent;
        if (hum > 0) list.push({ path: p, from, to: W.motifNode[r.b], style: 4, metal: 0, width: Math.min(6.5, 1.1 + Math.sqrt(hum) * 0.55), conf: 1, studFrom: true, studTo: true, agg: r, part: 'human', n: hum, smooth: true });
        if (r.agent > 0) list.push({ path: p, from, to: W.motifNode[r.b], style: 4, metal: 2, width: Math.min(4.5, 1.1 + Math.sqrt(r.agent) * 0.55), smooth: true, conf: 0.75, studFrom: false, studTo: false, agg: r, part: 'agent', n: r.agent });
      }
    }
  }
  // On a small window (few things), solder every real link between panes directly so links are visible at first sight.
  if (W.N <= 36 && W.E > 0) {
    const seenPair = new Set(list.map((s) => (s.from < s.to ? `${s.from}:${s.to}` : `${s.to}:${s.from}`)));
    const byFrom = new Map();
    for (let e = 0; e < W.E; e++) {
      const a = W.src[e], b = W.dst[e];
      if (a === b || W.ek[e] === KIND.contains) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seenPair.has(key)) continue;
      seenPair.add(key);
      if (!byFrom.has(a)) byFrom.set(a, []);
      byFrom.get(a).push({ to: b, e });
    }
    for (const [a, targets] of byFrom) {
      const routes = routeFrom(W, a, targets.map((t) => t.to));
      for (const { to, e } of targets) {
        const p = routes.get(to); if (!p) continue;
        const [style, width] = kindStyle(W.ek[e]);
        list.push({ path: p, from: a, to, style, metal: metalOf(W.ep[e]), width: Math.max(2.2, width * 1.15), conf: W.econf[e], studFrom: true, studTo: true, e, smooth: true });
      }
    }
  }
  bloomSeams = list;
  const [segs, studs] = seamGeometry(list, SEAM_BASE.bloom);
  R.setSeams('bloom', segs, studs); soldered.bloom = { list, segs, studs };
}
// mid: one cable per pair of lots in view (works opening into their relations), routed lazily
const lotCache = new Map();
let lotSeams = [], lotKey = '', lotTimer = 0;
function updateLotSeams(now) {
  const zf = state.zoom / fitZoom;
  if (zf < 1.5 || zf > 14) { if (lotSeams.length) { lotSeams = []; R.setSeams('lot', new Float32Array(0), new Float32Array(0)); lotKey = ''; } return; }
  if (now - lotTimer < 260 || cameraMoving()) return;
  lotTimer = now;
  const [x0, y1] = toWorld(-state.W * 0.15, -state.H * 0.15), [x1, y0] = toWorld(state.W * 1.15, state.H * 1.15);
  const inView = (i) => W.incX[i] > x0 && W.incX[i] < x1 && W.incY[i] > y0 && W.incY[i] < y1;
  const cand = [];
  for (const r of W.lotAgg) { if (r.n < 1) break; const ha = W.lotHead[r.a], hb = W.lotHead[r.b]; const va = inView(ha), vb = inView(hb); if (va && vb) cand.push(r); if (cand.length >= 36) break; }
  const key = cand.map((r) => r.a + ':' + r.b).join(',');
  if (key === lotKey) return; lotKey = key;
  const need = new Map();
  for (const r of cand) { const k = r.a * 100000 + r.b; if (!lotCache.has(k)) (need.get(r.a) || need.set(r.a, []).get(r.a)).push(r); }
  let budget = 14;
  for (const [a, rs] of need) { if (budget-- <= 0) break; const routes = routeFrom(W, W.lotHead[a], rs.map((r) => W.lotHead[r.b])); for (const r of rs) lotCache.set(r.a * 100000 + r.b, routes.get(W.lotHead[r.b]) || null); }
  const list = [];
  for (const r of cand) {
    const p = lotCache.get(r.a * 100000 + r.b); if (!p) continue;
    const from = W.lotHead[r.a], to = W.lotHead[r.b], hum = r.n - r.agent;
    if (hum > 0) list.push({ path: p, from, to, style: 4, metal: 0, width: Math.min(7, 1.2 + Math.sqrt(hum) * 0.7), conf: 1, studFrom: true, studTo: true, agg: r, part: 'human', n: hum, smooth: true });
    if (r.agent > 0) list.push({ path: p, from, to, style: 4, metal: 2, width: Math.min(5, 1.2 + Math.sqrt(r.agent) * 0.7), conf: 0.75, smooth: true, studFrom: false, studTo: false, agg: r, part: 'agent', n: r.agent });
  }
  lotSeams = list;
  const [segs, studs] = seamGeometry(list, SEAM_BASE.lot);
  R.setSeams('lot', segs, studs); soldered.lot = { list, segs, studs };
  if (lotKey && key !== lotKey) lotKey = '';
}
// hover / selection: the cell's own relations, at most 40, by what they say
const MAXSEAMS = 40;
let focusSeams = { list: [], targets: new Set(), cell: -1, rest: [] };
function relPriority(i, j, e) {
  const k = W.ek[e];
  return (k === KIND.bridges ? 1000 : 0) + (W.real[j] ? 300 : 0) + (k === KIND.inferred ? 120 : 0) + (W.cl[j] !== W.cl[i] ? 80 : 0) + Math.min(60, W.deg[j]);
}
function buildFocusSeams(i) {
  if (i === focusSeams.cell) return;
  if (i < 0) { focusSeams = { list: [], targets: new Set(), cell: -1, rest: [] }; R.setSeams('focus', new Float32Array(0), new Float32Array(0)); return; }
  const nb = neighbours(i).map(([j, e]) => ({ j, e, p: relPriority(i, j, e) })).sort((a, b) => b.p - a.p);
  // one seam per neighbour (a pair may have several relations: keep the strongest-saying one)
  const seen = new Set(); const uniq = [];
  for (const r of nb) { if (seen.has(r.j)) continue; seen.add(r.j); uniq.push(r); }
  const drawn = uniq.slice(0, MAXSEAMS), rest = uniq.slice(MAXSEAMS);
  const routes = routeFrom(W, i, drawn.map((r) => r.j));
  const list = [];
  for (const r of drawn) {
    const p = routes.get(r.j); if (!p) continue;
    const kind = W.ek[r.e], pv = W.ep[r.e];
    const [style, width] = kindStyle(kind);
    list.push({ path: p, from: i, to: r.j, style, metal: metalOf(pv), width: width * (W.real[r.j] ? 1.1 : 1), conf: W.econf[r.e], studFrom: true, studTo: true, e: r.e, j: r.j, kind });
  }
  focusSeams = { list, targets: new Set(list.map((s) => s.to)), cell: i, rest, drawn };
  const [segs, studs] = seamGeometry(list, SEAM_BASE.focus);
  R.setSeams('focus', segs, studs); soldered.focus = { list, segs, studs };
}

// ------------------------------------------------------------------------------ chrome, occupancy, names, inscriptions
let chromeRects = [];
function planChrome() {
  chromeRects = [];
  if (PARAM.hosted) {
    if (foot > 0) chromeRects.push([0, state.H - foot - 6, Math.max(footLine || Math.min(460, state.W * 0.45), 180) + 10, state.H]);
    return;
  }
  if (!PARAM.embed) {
    chromeRects.push([0, 0, state.W, FRAME.top + 4], [0, state.H - FRAME.bottom - 4, state.W, state.H], [0, 0, FRAME.side + 4, state.H], [state.W - FRAME.side - 4, 0, state.W, state.H]);
  }
  for (const sel of ['#title', '#keybtn', '#scrub']) {
    const el = $(sel); if (!el || state.ambient) continue;
    const r = el.getBoundingClientRect(); if (r.width && r.height) chromeRects.push([r.left - 8, r.top - 6, r.right + 8, r.bottom + 6]);
  }
}
function writeChrome() {
  // statistics and honesty rule live in the key (L); the frame carries only the title, L key, and the year scale
}
let _panelEls = null;
function openPanelRects(includeTopOverlays = false) {
  if (!_panelEls) {
    _panelEls = {
      detail: $('#detail'), legend: $('#legend'), record: $('#record'),
      proposal: $('#proposal'), search: $('#search'), caption: $('#caption'),
      plaque: $('#plaque'), flash: $('#flash'),
    };
  }
  const out = [];
  const add = (el, pad = 8, active = true) => {
    if (!el || el.hidden || !active) return;
    const r = el.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) out.push([r.left - pad, r.top - pad, r.right + pad, r.bottom + pad]);
  };
  add(_panelEls.detail, 8, _panelEls.detail && _panelEls.detail.classList.contains('on'));
  add(_panelEls.legend, 8, state.legend);
  add(_panelEls.record, 8, rest.open);
  add(_panelEls.proposal, 8, !!rest.proposal);
  add(_panelEls.search, 8, true);
  add(_panelEls.caption, 10, _panelEls.caption && _panelEls.caption.classList.contains('on'));
  if (includeTopOverlays || PARAM.embed) add(_panelEls.plaque, 8, _panelEls.plaque && _panelEls.plaque.classList.contains('on'));
  if (includeTopOverlays) add(_panelEls.flash, 8, _panelEls.flash && _panelEls.flash.classList.contains('on'));
  return out;
}
function overlaps(r, list) { for (const q of list) if (r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]) return true; return false; }
const measCtx = document.createElement('canvas').getContext('2d');
const textWCache = new Map();
let lastMeasFont = '';
function textW(s, font) {
  const key = font + '|' + s;
  let w = textWCache.get(key);
  if (w !== undefined) return w;
  if (textWCache.size > 8000) textWCache.clear();
  if (lastMeasFont !== font) { measCtx.font = font; lastMeasFont = font; }
  w = measCtx.measureText(s).width;
  textWCache.set(key, w);
  return w;
}

// A title inside the glass is measured in the letters it is set in (.ins .tt in index.html), or its last letter falls to a line of its own.
function titleW(i, s, px) {
  const weight = W.real[i] ? 500 : 400;
  if (W.prov[i] >= 2) return textW(s, `${weight} ${px * 0.92}px Junicode, "EB Garamond", serif`) + s.length * px * 0.92 * 0.03;
  return textW(s, `${W.prov[i] === 1 ? '' : 'italic '}${weight} ${px}px "EB Garamond", serif`);
}
// A line ends after a space, though not after one that holds two words together, and between two signs of Chinese or Japanese;
// a small kana, a long vowel or a middle dot never begins one.
const HAN = '[\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff]', HANGS = '[ぁぃぅぇぉっゃゅょゎゕゖゝゞ゠ァィゥェォッャュョヮヵヶ・ーヽヾ]',
  PARTS = new RegExp(`(?<=[ \\t\\n\\r\\f])|(?<=${HAN})(?=${HAN})(?!${HANGS})`, 'u');
/** The lines a title takes with every word whole; Infinity when one of them is wider than the room. */
function titleLines(i, title, px, room) {
  let lines = 1, line = '';
  for (const part of title.trim().replace(/[ \t\n\r\f]+/g, ' ').split(PARTS)) {
    const fits = s => titleW(i, s.replace(/ $/, ''), px) <= room;
    if (!fits(part)) return Infinity;
    if (fits(line + part)) line += part; else { lines++; line = part; }
  }
  return lines;
}
/** How wide a title is when it is set in that room. */
function widestLine(i, title, px, room) {
  const w = titleW(i, title, px);
  return w <= room ? w : room;
}
if (document.fonts) document.fonts.addEventListener('loadingdone', () => { textWCache.clear(); nameRef.length = 0; if (sched) sched.nudge(); });

// the names of books and folders, never colliding or clipping: a folder of yours has a label, every other name stands on the enamel
const nameEls = [], nameA = [], nameGoal = [], nameBox = [], nameWrap = [], nameRef = [], nameAt = [];
let nameFontsReady = false, namesFading = false;
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { nameFontsReady = true; nameRef.length = 0; textWCache.clear(); if (sched) sched.nudge(); });

function splitTwoLines(s) {
  const words = String(s).trim().split(/\s+/);
  if (words.length < 2) return null;
  let best = null, bestDiff = Infinity;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
    const diff = Math.abs(a.length - b.length) + Math.max(a.length, b.length) * 0.25;
    if (diff < bestDiff) { bestDiff = diff; best = a + '\n' + b; }
  }
  return best;
}
function vpScale() { return state.W < 1100 ? 0.88 : Math.max(1, Math.min(2.0, state.W / 1600)); }
/** What has a nameplate: every bloom, and each book that stands in the bloom of another (there are more books than blooms in a
    large library). x, y: its middle; r: how far it reaches; hub: the pane that is the thing itself. */
let plates = [], platesOf = null;
function setPlates() {
  if (platesOf === W) return;
  platesOf = W;
  const rims = Array.from({ length: W.C }, () => [[0, -Infinity], [0, Infinity], [Infinity, 0], [-Infinity, 0]]), hubs = W.motifNode.slice();
  for (let i = 0; i < W.N; i++) {
    const c = W.cl[i], x = W.incX[i], y = W.incY[i], r = W.incR[i], rim = rims[c];
    if (y + r > rim[0][1]) rim[0] = [x, y + r];
    if (y - r < rim[1][1]) rim[1] = [x, y - r];
    if (x - r < rim[2][0]) rim[2] = [x - r, y];
    if (x + r > rim[3][0]) rim[3] = [x + r, y];
    if (W.type[i] === 0 && cellLabel(i) === W.g.clusters[c].name) hubs[c] = i;   // the book the bloom is called after
  }
  const was = plates.map((p) => p.key).join();
  plates = [];
  for (let c = 0; c < W.C; c++) {
    const cl = W.g.clusters[c];
    if (cl.unnamed) continue;
    plates.push({ key: 'c' + c, c, name: cl.name, yours: cl.kind === 'folder', x: W.cx[c], y: W.cy[c], r: W.clR[c], hub: hubs[c], rim: rims[c] });
  }
  for (let l = 0; l < W.L; l++) {
    const i = W.lotHead[l];
    if (i === undefined || W.type[i] !== 0 || hubs[W.cl[i]] === i) continue;
    plates.push({ key: 'i' + i, c: W.cl[i], name: cellLabel(i), x: W.incX[i], y: W.incY[i], r: W.lotR[l], hub: i, rim: [], within: true });
  }
  if (nameEls.length && was !== plates.map((p) => p.key).join()) { $('#names').replaceChildren(); for (const a of [nameEls, nameA, nameGoal, nameBox, nameWrap, nameAt]) a.length = 0; }
  nameRef.length = 0;
}
/** The pane of a book's own bloom: its nameplate says what the pane would, until the pane is large enough to say more. */
const SPEAKS = 78;
const plateSpeaks = (i) => W.isHead[i] && ((W.motifNode[W.cl[i]] === i && (W.type[i] === 0 || cellLabel(i).toLowerCase() === W.g.clusters[W.cl[i]].name.toLowerCase())) || (W.motifNode[W.cl[i]] !== i && W.type[i] === 0));
const nameClass = (p) => (p.yours ? 'bname yours' : 'bname');
/** Every pane under the name of a book is fired deeper, in its own colour. */
function fireUnderNames() {
  const z = state.zoom, boxes = nameBox.flatMap((box, c) => (box && nameGoal[c] > 0 && !plates[c].yours ? [[...toWorld(box[0], box[3]), ...toWorld(box[2], box[1]), nameGoal[c]]] : []));
  const by = boxes.map(([x0, y0, x1, y1, a]) => [x0, y0, x1, y1].map((x) => Math.round(x * z / 3)) + ' ' + a).join(' ') + ' ' + z;
  if (W.deepBy === by) return;
  W.deepBy = by; W.deepT.fill(0);
  for (const [x0, y0, x1, y1, a] of boxes) {
    const across = Math.ceil((x1 - x0) * z / 5), down = Math.ceil((y1 - y0) * z / 5); // a look every five pixels
    for (let k = 0; k <= across; k++) for (let l = 0; l <= down; l++) { const s = pickSite(W, x0 + (x1 - x0) * k / across, y0 + (y1 - y0) * l / down); if (s >= 0) W.deepT[s] = Math.max(W.deepT[s], a); }
  }
}
function plateForms(p) {
  const one = String(p.name || '').trim();
  const at = p.yours ? one.indexOf(' · ') : -1;
  if (at > 0) {
    const pre = one.slice(0, at).trim(), main = one.slice(at + 3).trim();
    return {
      oneHtml: `<span class="pre">${esc(pre)} · </span>${esc(main)}`,
      twoHtml: `<span class="pre">${esc(pre)} ·</span>\n${esc(main)}`,
    };
  }
  const two = splitTwoLines(one);
  return {
    oneHtml: esc(one),
    twoHtml: two ? esc(two) : null,
  };
}
function ensureNameRefs() {
  if (nameRef.length === plates.length) return;
  nameRef.length = 0;
  // measure exact DOM rendered dimensions (including proportional em padding) at 20px for 1-line and 2-line forms
  const probe = document.createElement('div');
  probe.className = 'bname';
  probe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:1;visibility:hidden;font-size:20px;transform:none;';
  document.body.appendChild(probe);
  for (const p of plates) {
    const { oneHtml, twoHtml } = plateForms(p);
    probe.className = nameClass(p); probe.innerHTML = `<span class="n">${oneHtml}</span>`;
    const r1 = probe.getBoundingClientRect();
    let w2 = null, h2 = null;
    if (twoHtml) { probe.innerHTML = `<span class="n">${twoHtml}</span>`; const r2 = probe.getBoundingClientRect(); w2 = r2.width; h2 = r2.height; }
    nameRef.push({ oneHtml, twoHtml, w1: Math.max(28, r1.width), h1: Math.max(22, r1.height), w2: w2 ? Math.max(28, w2) : null, h2: h2 ? Math.max(36, h2) : null });
  }
  probe.remove();
}
function placeNames(occupied, alpha, panels = []) {
  setPlates();
  const host = $('#names'), P = plates.length;
  ensureNameRefs();
  if (nameEls.length !== P) {
    for (let c = 0; c < P; c++) {
      const p = plates[c], el = document.createElement('div'); el.className = nameClass(p);
      el.innerHTML = `<span class="n">${nameRef[c].oneHtml}</span>`;
      host.appendChild(el); nameEls.push(el); nameA.push(0); nameGoal.push(0); nameBox.push(null); nameWrap.push(false); nameAt.push(0);
    }
  }
  const k = reduced ? 1 : 1 - Math.exp(-frameDt / 0.16);
  const order = plates.map((_, c) => c).sort((a, b) => !!plates[a].within - !!plates[b].within || plates[b].r - plates[a].r);
  const placed = [];
  const vps = vpScale();
  const minFs = Math.max(10, 10 * vps), maxFs = 21 * vps;
  const boundL = FRAME.side + 8, boundR = state.W - FRAME.side - 8;
  const boundT = FRAME.top + 8, boundB = state.H - (HOSTED ? foot : FRAME.bottom + 8);   // above the line at the foot
  const gutter = Math.round(5 * vps);
  const far = state.zoom / fitZoom < 1.02;
  for (const c of order) {
    const el = nameEls[c], ref = nameRef[c], p = plates[c], hub = p.hub;
    const Rpx = p.r * state.zoom;
    nameGoal[c] = 0;
    if (far) nameAt[c] = 0;
    if (alpha <= 0.01 || pinShown.has(hub) || (insShown.has(hub) && plateSpeaks(hub)) || (!p.yours && state.lit && state.lit.has(hub)) || (hub >= 0 && !isThere(hub))) continue;
    if (p.within && Rpx < 58 * vps) continue;   // it has its name as soon as there is room for one
    const [bx, by] = toScreen(p.x, p.y);
    const seenL = Math.max(boundL, bx - Rpx), seenR = Math.min(boundR, bx + Rpx), seenT = Math.max(boundT, by - Rpx), seenB = Math.min(boundB, by + Rpx);
    if (seenR - seenL < Rpx * 0.12 || seenB - seenT < Rpx * 0.12) { nameAt[c] = 0; continue; }
    const knot = p.within ? hub : W.motifNode[p.c], [hx, hy] = knot >= 0 ? toScreen(W.incX[knot], W.incY[knot]) : [bx, by];   // where its ties meet
    // the middle of it lies outside the window: its name stands where it is seen, on its own glass
    const away = bx < boundL || bx > boundR || by < boundT || by > boundB;
    const mx = away ? (seenL + seenR) / 2 : bx, my = away ? (seenT + seenB) / 2 : by;
    const baseFs = Math.max(11 * vps, Math.min(maxFs, Rpx * 0.118));
    // where it may stand: at the hub first, then the middle, then around it, then on the leading of its rim
    const anchors = away ? [[mx, my]] : [[hx, hy], [bx, by]];
    const stepR = Math.max(14, Math.min(Rpx * 0.52, 62 * vps));
    for (const far of Rpx > 150 * vps ? [1, 2] : [1]) for (const [dx, dy] of [[0, -0.52], [0, 0.52], [-0.45, 0], [0.45, 0], [-0.42, -0.45], [0.42, -0.45], [-0.42, 0.45], [0.42, 0.45], [0, -0.92], [0, 0.92], [-0.82, -0.35], [0.82, -0.35], [-0.82, 0.35], [0.82, 0.35]]) {
      anchors.push([mx + dx * stepR * far, my + dy * stepR * far]);
    }
    const inside = anchors.length;
    const form = (fs, wrap) => ({ fs, wrap, w: Math.ceil((wrap ? ref.w2 : ref.w1) * (fs / 20) * 1.03), h: Math.ceil((wrap ? ref.h2 : ref.h1) * (fs / 20)) });
    if (!away) for (const [x, y] of p.rim) anchors.push(toScreen(x, y));
    const glassAt = (x, y) => { const s = pickSite(W, ...toWorld(x, y)); return s < 0 || s >= W.N ? 0 : W.cl[s] === p.c ? 1 : -1; };   // its own, nobody's, or another's
    const fits = (a, m) => {
      let x = Math.round(anchors[a][0] - m.w / 2), y = Math.round(anchors[a][1] - m.h / 2);
      // nudge cleanly inside viewport bounds if near an edge (never clip)
      x = Math.max(boundL, Math.min(boundR - m.w, x));
      y = Math.max(boundT, Math.min(boundB - m.h, y));
      const r = [x - gutter, y - gutter, x + m.w + gutter, y + m.h + gutter];
      if (overlaps(r, placed) || overlaps(r, chromeRects) || overlaps(r, occupied) || overlaps(r, panels) || (!p.yours && overWhite(r))) return null;
      if (away ? glassAt(x + m.w / 2, y + m.h / 2) < 1 : a >= inside ? [0.1, 0.5, 0.9].some((u) => glassAt(x + m.w * u, y + m.h / 2) < 0) : a > 0 && glassAt(x + m.w / 2, y + m.h / 2) < 0) return null;
      return { x, y, w: m.w, h: m.h, r, fs: m.fs, wrap: m.wrap, a };
    };
    const last = nameAt[c] < anchors.length ? nameAt[c] : 0;   // it stays where it stands while that is free
    let ok = null;
    // On a small archive where every note pane already displays its own title, perch the folder plate on the outer rim first.
    if (p.yours && W.N <= 36 && !away) {
      for (let a = inside; a < anchors.length && !ok; a++) {
        const fs = Math.max(minFs, baseFs * 0.85);
        const two = ref.twoHtml && ref.w1 * (fs / 20) > Rpx * 1.55;
        ok = fits(a, form(fs, !!two));
      }
    }
    // in the round pane of the book itself, where it has room there without getting small
    const room = !away && hub >= 0 && W.isHead[hub] ? W.incR[hub] * state.zoom * 0.94 : 0;
    for (let step = 0; step < 3 && !ok; step++) for (const wrap of ref.twoHtml ? [false, true] : [false]) {
      const m = form(Math.max(minFs, baseFs * Math.pow(0.87, step)), wrap);
      if (!ok && Math.hypot(m.w, m.h) / 2 < room) ok = fits(0, m);
    }
    // try graceful sizing steps, preferring two-line wrap when a long name exceeds its bloom width
    for (let step = 0; step < 5 && !ok; step++) {
      const fs = Math.max(minFs, baseFs * Math.pow(0.87, step));
      const one = form(fs, false), two = ref.twoHtml && form(fs, true);
      const modes = !two ? [one] : one.w > Rpx * 1.55 ? [two, one] : [one, two];
      for (const m of modes) if ((ok = fits(last, m))) break;
      for (const m of modes) for (let a = 0; a < inside && !ok; a++) if (a !== last) ok = fits(a, m);
      if (fs <= minFs + 0.05) break;
    }
    // every pane in it says its own name: this one stands on the rim, a little smaller
    for (let a = inside; a < anchors.length && !ok; a++) {
      const fs = Math.max(minFs, baseFs * 0.87);
      const two = ref.twoHtml && ref.w1 * (fs / 20) > Rpx * 1.55;
      ok = fits(a, form(fs, !!two));
    }
    if (!ok) { nameAt[c] = 0; continue; }
    nameAt[c] = ok.a;
    placed.push(ok.r);
    nameGoal[c] = alpha;
    if (nameWrap[c] !== ok.wrap) {
      nameWrap[c] = ok.wrap;
      el.querySelector('.n').innerHTML = ok.wrap ? ref.twoHtml : ref.oneHtml;
    }
    const fsStr = ok.fs.toFixed(1) + 'px';
    if (el._fs !== fsStr) { el.style.fontSize = fsStr; el._fs = fsStr; }
    const trStr = `translate3d(${ok.x}px, ${ok.y}px, 0)`;
    if (el._tr !== trStr) { el.style.transform = trStr; el._tr = trStr; }
    // where wires and glow stop for the name
    nameBox[c] = [ok.x - 1, ok.y - 1, ok.x + ok.w + 1, ok.y + ok.h + 1];
  }
  state.nameRects = [];
  namesFading = false;
  for (let c = 0; c < P; c++) {
    const goal = nameGoal[c] || 0;
    if (nameA[c] !== goal) {
      nameA[c] += (goal - nameA[c]) * k;
      if (!goal && placed.length && nameBox[c] && overlaps(nameBox[c], placed)) nameA[c] = 0;   // another stands there now
      if (Math.abs(goal - nameA[c]) < 0.006 || (!goal && nameA[c] < 0.01)) nameA[c] = goal;
      else namesFading = true;
    }
    const op = nameA[c] === 0 ? '0' : nameA[c].toFixed(3);
    if (nameEls[c]._op !== op) { nameEls[c].style.opacity = op; nameEls[c]._op = op; }
    if (nameA[c] > 0.005 && nameBox[c] && !state.ambient) state.nameRects.push([...nameBox[c], Math.min(1, nameA[c] * 1.25)]);
  }
  return placed;
}

// inscriptions: titles and quotations set inside the glass of cells big enough to hold them
const insPool = []; const insShown = new Map(); const insFading = new Map();
let white = []; // the white panes on the window that are large enough for a name: { box, at: the middle, rim: [[x, y]] }
function whitePane(i) {
  const rim = [];
  for (let k = W.cvOff[i]; k < W.cvOff[i + 1]; k++) rim.push(toScreen(W.LX[W.cvData[k]], W.LY[W.cvData[k]]));
  const xs = rim.map(([x]) => x), ys = rim.map(([, y]) => y);
  return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], at: toScreen(W.incX[i], W.incY[i]), rim };
}
/** Whether something lies over one of them, be it only over a corner: the whole pane would be fired deeper. No pane is hollow: clear of it is what lies beyond one of its sides. */
const overWhite = (r) => white.some(({ box, at, rim }) => overlaps(r, [box]) && !rim.some(([ax, ay], k) => {
  const [bx, by] = rim[(k + 1) % rim.length], side = ([x, y]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax), inner = Math.sign(side(at));
  return [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].every((corner) => side(corner) * inner <= 0) && (ax !== bx || ay !== by);
}));
function inscriptionCaps() { return state.ambient ? 60 : 160; }
function hideInsInstant(el) {
  el.style.visibility = 'hidden';
  el.classList.remove('on');
  el._w = el._h = el._tfs = el._qfs = el._ql = el._pt = el._tr = null;
  el._hdim = false;
  insPool.push(el);
}
function placeInscriptions(panels = []) {
  const host = $('#ins');
  const [x0, y1] = toWorld(0, 0), [x1, y0] = toWorld(state.W, state.H);
  const z = state.zoom;
  const vps = vpScale();
  const minPx = 24 * vps;
  const moving = cameraMoving();
  const now = performance.now();
  const hideReceding = state.selected >= 0 || !!alone() || (state.ambient && !!amb.pair);
  const hoverDimming = state.selected < 0 && state.hover >= 0 && state.hoverDim && state.hoverMoved;
  // candidates: visible records by inscribed radius on screen
  const cand = [];
  white = [];
  const rlim = minPx / z;
  if (!W.byInR) { W.byInR = Array.from({ length: W.N }, (_, i) => i).sort((a, b) => W.incR[b] - W.incR[a]); }
  for (const i of W.byInR) {
    if (W.incR[i] < rlim) break;
    if (!isThere(i)) continue;
    const x = W.incX[i], y = W.incY[i], r = W.incR[i];
    if (W.opal[W.cl[i]] && x + r * 4 > x0 && x - r * 4 < x1 && y + r * 4 > y0 && y - r * 4 < y1) white.push(whitePane(i)); // a corner of it may be in the window
    if (x + r < x0 || x - r > x1 || y + r < y0 || y - r > y1) continue;
    if (r * z < SPEAKS * vps && !alone() && plateSpeaks(i)) continue;
    if (state.link >= 0 || (hideReceding && W.fT && W.fT[i] < 0.45)) continue; // only hide receding words on explicit selection or ambient pair, never on hover
    cand.push(i);
    if (cand.length >= inscriptionCaps()) break;
  }
  const keep = new Set(); const occupied = []; const newlyAdded = [];
  let quotes = 0;
  /** Where the name of a pane stands and how large, with the first lines under it (`q`) or alone; null when there is no room for that. */
  const setIn = (i, title, q) => {
    const rpx = W.incR[i] * z, real = W.real[i], boxH = rpx * 1.36, whole = isWhole(i);
    let [sx, sy] = toScreen(W.incX[i], W.incY[i]);
    let boxW = rpx * 1.56;
    const availW = Math.max(12, boxW - 14 * vps);
    const maxHFrac = q ? 0.58 : 0.86;
    const baseTfs = Math.max(12.5 * vps, Math.min(24 * vps, rpx * 0.155));
    const minTfs = Math.max(10.5, 10.5 * vps);
    const side = q ? boxW * 0.09 : 0; // more lines stand further from the wire
    let roomW = Math.min(availW, boxW - 2 * side - 14) - 1; // inside the card's own edges
    let tfs = baseTfs, lines = 99, fitsTitle = false;
    for (let step = 0; step < 3 && !fitsTitle; step++) {
      tfs = Math.max(minTfs, baseTfs * Math.pow(0.88, step));
      lines = titleLines(i, title, tfs, roomW);
      const maxLines = Math.min(!q && rpx >= 72 * vps ? 4 : 3, Math.max(1, Math.floor((boxH - 8) * maxHFrac / (tfs * 1.18))));
      if (lines <= maxLines) fitsTitle = true;
      if (tfs <= minTfs + 0.05) break;
    }
    const dark = rpx * (W.opal[W.cl[i]] ? 1 : 0.88); // coloured enamel stays light along the wire (render.js)
    // a long word goes nearly from edge to edge through the middle of the pane, where it is widest
    if (!fitsTitle && !q) {
      const across = 2 * Math.sqrt(Math.max(0, dark * dark - (minTfs * 1.18 + 4) ** 2));
      lines = titleLines(i, title, (tfs = minTfs), across - 15);
      if (lines <= 2) { fitsTitle = true; boxW = across; roomW = across - 15; }
    }
    if (!fitsTitle) return null;
    const low = q ? rpx * 0.12 : real ? Math.min(rpx * 0.16, 14 * vps) : 0;   // room above it for the pearl
    // what is written, without the glass around it; a pane that the window cuts has its name in the part that is seen
    const halfW = q ? boxW / 2 : Math.min(boxW, widestLine(i, title, tfs, roomW) + 16) / 2, halfH = q ? boxH / 2 : (lines * tfs * 1.18 + 7) / 2;
    if (!whole) {
      const tx = Math.max(4 + halfW, Math.min(state.W - 4 - halfW, sx)), ty = Math.max(4 + halfH - low / 2, Math.min(state.H - 4 - halfH - low / 2, sy));
      if (Math.hypot(Math.abs(tx - sx) + halfW, Math.abs(ty - sy) + halfH) > dark) return null;
      sx = tx; sy = ty;
    }
    const tight = [sx - halfW, sy - halfH + low / 2, sx + halfW, sy + halfH + low / 2];
    return overlaps(tight, chromeRects) || overlaps(tight, panels) || overlaps(tight, occupied) ? null : { q, sx, sy, boxW, boxH, side, tfs, lines, tight };
  };
  const isWhole = (i) => { const [x, y] = toScreen(W.incX[i], W.incY[i]), r = W.incR[i] * z; return x - r * 0.78 >= 4 && y - r * 0.68 >= 4 && x + r * 0.78 <= state.W - 4 && y + r * 0.68 <= state.H - 4; };
  for (const i of cand) {
    const rpx = W.incR[i] * z, real = W.real[i], title = nameThere(i);
    // Its first lines when you have come near, where there is room for both; else its name alone, so that it stays as you come closer.
    const says = real && rpx >= 112 * vps && quotes < 30 && isWhole(i) ? quoteOf(i) : null;
    const at = (says && setIn(i, title, says)) || setIn(i, title, null);
    if (!at) continue;
    const { q, sx, sy, boxW, boxH, side, tfs, lines, tight } = at;
    if (q) quotes++;
    let el = insShown.get(i);
    if (!el && insFading.has(i)) { el = insFading.get(i).el; insFading.delete(i); insShown.set(i, el); el.classList.add('on'); }
    const mode = q ? 'q' : 't';
    if (!el || el._mode !== mode || el._name !== title) {
      if (!el) { el = insPool.pop() || host.appendChild(document.createElement('div')); el.style.visibility = ''; insShown.set(i, el); }
      el._mode = mode; el._name = title; el._w = null;
      const pv = W.prov[i];
      el.className = 'ins' + (real ? ' real' : ' gen') + (pv >= 2 ? ' agent a' + pv : pv === 1 ? ' yours' : ' book') + (q ? ' has-q' : '');
      el.innerHTML = `<div class="ins-card"><div class="tt">${esc(title)}</div>${q ? `<div class="qq">${esc(q)}</div>` : ''}</div>`;
      el._q = !!q;
      el._hdim = el._pale = false;
      newlyAdded.push([i, el]);
    }
    const hdim = !!(hoverDimming && W.fT && W.fT[i] < 0.45);
    if (el._hdim !== hdim) { el.classList.toggle('hdim', hdim); el._hdim = hdim; }
    const pale = !!W.opal[W.cl[i]] && !R.made; // white glass (render.js): the letters on it are dark
    if (el._pale !== pale) { el.classList.toggle('pale', pale); el._pale = pale; }
    const wStr = boxW.toFixed(1) + 'px', hStr = boxH.toFixed(1) + 'px', tfsStr = tfs.toFixed(1) + 'px';
    if (el._w !== wStr) { el.style.width = wStr; el.style.paddingInline = side.toFixed(1) + 'px'; el._w = wStr; }
    if (el._h !== hStr) { el.style.height = hStr; el._h = hStr; }
    if (el._tfs !== tfsStr) { el.style.setProperty('--tfs', tfsStr); el._tfs = tfsStr; }
    if (q) {
      const qfs = Math.max(13 * vps, Math.min(16 * vps, rpx * 0.088));
      const avail = boxH - (lines * tfs * 1.18) - 13 - qfs * 0.45 - (real ? rpx * 0.12 : 0);
      const ql = Math.max(1, Math.min(6, Math.floor(avail / (qfs * 1.36))));
      const qfsStr = qfs.toFixed(1) + 'px', ptStr = (real ? rpx * 0.12 : 0).toFixed(1) + 'px';
      if (el._qfs !== qfsStr) { el.style.setProperty('--qfs', qfsStr); el._qfs = qfsStr; }
      if (el._ql !== ql) { el.style.setProperty('--ql', ql); el._ql = ql; }
      if (el._pt !== ptStr) { el.style.paddingTop = ptStr; el._pt = ptStr; }
    } else {
      const ptStr = (real ? Math.min(rpx * 0.16, 14 * vps) : 0).toFixed(1) + 'px';
      if (el._pt !== ptStr) { el.style.paddingTop = ptStr; el._pt = ptStr; }
    }
    const trStr = `translate3d(${(sx - boxW / 2).toFixed(1)}px, ${(sy - boxH / 2).toFixed(1)}px, 0)`;
    if (el._tr !== trStr) { el.style.transform = trStr; el._tr = trStr; }
    el._rect = tight;
    el._at = [sx - toScreen(W.incX[i], W.incY[i])[0], sy - toScreen(W.incX[i], W.incY[i])[1]];
    keep.add(i);
    occupied.push(tight);
    W.inkT[i] = q ? 0.95 : 0.8;
  }
  for (const [i, el] of insShown) if (!keep.has(i)) {
    insShown.delete(i); W.inkT[i] = 0;
    const r = el._rect;
    if (moving || reduced || !r || overlaps(r, occupied) || overlaps(r, panels)) {
      hideInsInstant(el);
    } else {
      el.classList.remove('on');
      insFading.set(i, { el, until: now + 200 });
    }
  }
  for (const [i, f] of insFading) {
    const rpx = W.incR[i] * z;
    const [cx, cy] = toScreen(W.incX[i], W.incY[i]), [ax, ay] = f.el._at || [0, 0], sx = cx + ax, sy = cy + ay;
    const boxW = rpx * 1.56, boxH = rpx * 1.36;
    const r = [sx - boxW / 2, sy - boxH / 2, sx + boxW / 2, sy + boxH / 2];
    if (moving || now >= f.until || overlaps(r, occupied) || overlaps(r, panels)) {
      insFading.delete(i);
      hideInsInstant(f.el);
    } else {
      f.el.style.transform = `translate3d(${(sx - boxW / 2).toFixed(1)}px, ${(sy - boxH / 2).toFixed(1)}px, 0)`;
    }
  }
  if (newlyAdded.length) {
    requestAnimationFrame(() => {
      for (const [i, el] of newlyAdded) if (insShown.get(i) === el) el.classList.add('on');
    });
  }
  placePins(keep, occupied, panels);
  return occupied;
}
const pinPool = []; const pinShown = new Map();
function placePins(keep, occupied, panels) {
  const host = $('#ins'), al = alone();
  // A book that is lit or chosen says its name once: its chapters are called by their own.
  const books = (al ? [...al] : state.selected >= 0 ? [state.selected] : []).filter((i) => W.type[i] === 0).map(cellLabel);
  const own = (i) => { const label = cellLabel(i); for (const b of books) { const n = ownName(label, b); if (n !== label) return n; } return null; };
  const list = state.link >= 0 ? [W.src[state.link], W.dst[state.link]] : state.selected >= 0 ? [state.selected, ...focusSeams.list.map((s) => s.to).slice(0, 15)] : al ? [...al].filter((i) => own(i) === null).sort((a, b) => W.deg[b] - W.deg[a]).slice(0, 24) : [];
  const next = new Set(), vps = vpScale(), fs = Math.round(13.5 * vps), font = `${fs}px "EB Garamond", serif`, bh = Math.ceil(fs * 1.32) + 8;
  const lim = hostFree && (state.selected >= 0 || state.link >= 0) ? [Math.max(8, hostFree.x + 8), Math.max(8, hostFree.y + 8), Math.min(state.W - 8, hostFree.x + hostFree.w - 8), Math.min(state.H - 8, hostFree.y + hostFree.h - 8)] : [FRAME.side + 8, FRAME.top + 8, state.W - FRAME.side - 8, state.H - (HOSTED ? foot : FRAME.bottom) - 8];
  for (const i of list) {
    if (i < 0 || i >= W.N || keep.has(i) || next.has(i) || !isThere(i)) continue;
    const [sx, sy] = toScreen(W.incX[i], W.incY[i]); if (sx < -20 || sx > state.W + 20 || sy < -20 || sy > state.H + 20) continue;
    const force = state.link >= 0 || i === state.selected || (al && al.size <= 2), isFocus = state.link >= 0 || i === state.selected || !!al;
    const title = fitName((state.selected >= 0 && own(i)) || nameThere(i), state.link >= 0 ? 60 : al ? 48 : 38), bw = Math.min(state.link >= 0 ? 440 : al ? 360 : 260, lim[2] - lim[0], Math.ceil(textW(title, font)) + 20), off = Math.max(10, Math.min(24, W.incR[i] * state.zoom * 0.65 + 8));
    const cands = [[sx - bw / 2, sy - off - bh], [sx - bw / 2, sy + off], [sx + off, sy - bh / 2], [sx - off - bw, sy - bh / 2], [sx + off, sy - off - bh], [sx - off - bw, sy - off - bh], [sx + off, sy + off], [sx - off - bw, sy + off]];
    let pos = null;
    for (const [cx, cy] of cands) { const r = [cx - 4, cy - 4, cx + bw + 4, cy + bh + 4]; if (cx >= lim[0] && cx + bw <= lim[2] && cy >= lim[1] && cy + bh <= lim[3] && !overlaps(r, occupied) && !overlaps(r, chromeRects) && !overlaps(r, panels)) { pos = [cx, cy, r]; break; } }
    if (!pos && force) { let cx = Math.max(lim[0], Math.min(lim[2] - bw, sx - bw / 2)), cy = Math.max(lim[1], Math.min(lim[3] - bh, sy - off - bh)), r = [cx - 4, cy - 4, cx + bw + 4, cy + bh + 4]; if (overlaps(r, occupied)) { cy = Math.max(lim[1], Math.min(lim[3] - bh, sy + off)); r = [cx - 4, cy - 4, cx + bw + 4, cy + bh + 4]; } pos = [cx, cy, r]; }
    if (!pos) continue;
    let el = pinShown.get(i); if (!el) { el = pinPool.pop() || host.appendChild(document.createElement('div')); el.style.visibility = ''; pinShown.set(i, el); }
    const pv = W.prov[i], cls = 'ins on pin' + (isFocus ? ' focus' : '') + (pv >= 2 ? ' agent a' + pv : pv === 1 ? ' yours' : ' book');
    if (el.className !== cls) el.className = cls;
    if (el._txt !== title) { el.innerHTML = `<div class="ins-card"><div class="tt">${esc(title)}</div></div>`; el._txt = title; }
    const fsStr = fs + 'px'; if (el._tfs !== fsStr) { el.style.setProperty('--tfs', fsStr); el._tfs = fsStr; }
    const tr = `translate3d(${Math.round(pos[0])}px, ${Math.round(pos[1])}px, 0)`; if (el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
    next.add(i); occupied.push(pos[2]);
  }
  for (const [i, el] of pinShown) if (!next.has(i)) { pinShown.delete(i); el.style.visibility = 'hidden'; el.classList.remove('on'); el._tr = null; pinPool.push(el); }
}

// hover tip at far and mid zoom, when the cell holds no inscription of its own
function updateTip() {
  const el = $('#tip'); const i = state.hover;
  if (i < 0 || state.ambient || state.selected >= 0 || alone() || insShown.has(i)) { el.classList.remove('on'); return; }
  const nd = W.g.nodes[i]; const pv = W.prov[i];
  const yr = realYearLabel(i);
  const clName = W.g.clusters[W.cl[i]].name;
  // where it is, unless its name says so; whose it is, unless it is a book's
  const where = nd.label.startsWith(clName) || plateSpeaks(i) ? '' : clName;
  const line = [where, realTypeName(i), pv ? PROV_LONG[pv] : '', yr].filter(Boolean).map(esc).join(' · ');
  el.innerHTML = `<div class="tt ${pv >= 2 ? 'agent a' + pv : pv === 1 ? 'yours' : ''}">${esc(nd.label)}</div><div class="mm">${line}</div>`;
  el.classList.add('on');
  const r = el.getBoundingClientRect();
  el._tw = r.width; el._th = r.height; el._tr = '';
}
function positionTip() {
  const el = $('#tip'); if (!el.classList.contains('on')) return;
  const [mx, my] = state.mouse;
  const w = el._tw || el.offsetWidth, h = el._th || el.offsetHeight;
  let x = mx + 16, y = my + 18; if (x + w > state.W - 12) x = mx - w - 16; if (y + h > state.H - 12) y = my - h - 16;
  const tr = `translate3d(${x}px, ${y}px, 0)`;
  if (el._tr !== tr) { el.style.transform = tr; el._tr = tr; }
}

// ------------------------------------------------------------------------------ the glazier's ticket (detail)
function openDetail(i) {
  const nd = W.g.nodes[i], ref = nd.ref, el = $('#detail');
  const pv = W.prov[i], ty = W.type[i];
  const share = W.cellArea[i] / W.windowArea * 100;
  let body;
  if (ref) body = realText(ref);
  else body = `<p class="gen">This record has no text of its own.</p>`;
  const fs = focusSeams.cell === i ? focusSeams : null;
  const drawn = fs ? fs.list : [];
  const groups = new Map();
  for (const s of drawn) { const k = s.kind; (groups.get(k) || groups.set(k, []).get(k)).push(s); }
  const KORDER = [8, 9, 7, 0, 1, 2, 4, 3, 5, 6];
  let rel = '';
  let letter = 0;
  for (const k of KORDER) {
    const g = groups.get(k); if (!g) continue;
    rel += `<div class="kh">${seamSample(k, g.some((s) => s.metal === 2) && k !== KIND.inferred ? 2 : k === KIND.inferred ? 2 : g[0].metal, 0.8)} <span>${KIND_NAMES[k]}</span> <i>${g.length}</i></div><ul>`;
    for (const s of g) {
      const e = s.e, j = s.j; const out = W.src[e] === i;
      const how = W.ep[e] >= 2 ? `${AGENT[W.ep[e]]}${k === KIND.inferred ? `, confidence ${W.econf[e].toFixed(2)}` : ''}` : W.ep[e] === 1 ? 'yours' : 'the book';
      const why = W.g.edges[e] && W.g.edges[e].why ? W.g.edges[e].why : '';
      rel += `<li data-j="${j}"><span class="dir">${out ? '→' : '←'}</span> <span class="nm ${W.real[j] ? 'real' : ''}">${esc(cellLabel(j))}</span> <span class="how">${W.cl[j] !== W.cl[i] ? esc(W.g.clusters[W.cl[j]].name) + ' · ' : ''}${how}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</li>`;
      letter++;
    }
    rel += '</ul>';
  }
  let restHtml = '';
  if (fs && fs.rest.length) {
    const byK = new Map();
    for (const r of fs.rest) { const k = W.ek[r.e]; const m = byK.get(k) || byK.set(k, new Map()).get(k); const c = W.cl[r.j]; m.set(c, (m.get(c) || 0) + 1); }
    restHtml = `<div class="rest"><div class="rh">Not drawn — ${fs.rest.length} more, by kind and bloom</div>` + [...byK].map(([k, m]) => `<p><i>${KIND_NAMES[k]}</i> ${[...m].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${esc(W.g.clusters[c].name)} ${n}`).join(' · ')}</p>`).join('') + '</div>';
  }
  const lotHead = W.lotHead[W.lot[i]];
  const clName = W.g.clusters[W.cl[i]].name;
  const lotHeadNm = cellLabel(lotHead);
  const showLot = lotHead !== i && lotHeadNm.toLowerCase() !== clName.toLowerCase();
  const whatProv = pv === 0 ? 'from a book' : pv === 1 ? 'in your own hand' : 'an agent’s — ' + AGENT[pv];
  const whatWhen = realYearLabel(i);
  const footHtml = PARAM.hosted
    ? `<div class="foot hosted-foot"><button type="button" class="openbtn">Open in archive →</button><span>Enter · Esc</span></div>`
    : `<div class="foot">Enter — open the page · Esc — let go</div>`;
  el.innerHTML = `<div class="plate">
    <div class="ref">${esc(clName)}${showLot ? ' › ' + esc(lotHeadNm) : ''}</div>
    <h2 class="${pv >= 2 ? 'agent a' + pv : pv === 1 ? 'yours' : 'book'}">${esc(nd.label)}</h2>
    <div class="what">${realTypeName(i)} · ${whatProv}${whatWhen ? ' · ' + esc(whatWhen) : ''}</div>
    <div class="body">${body}</div>
    <div class="glass">The cell: ${GLASS_NAME[pv]} for ${PROV_LONG[pv]}; ${share < 0.01 ? share.toFixed(3) : share.toFixed(2)}% of the window, for ${W.deg[i]} relation${W.deg[i] === 1 ? '' : 's'}.</div>
    <div class="rel"><div class="rh">Seams — ${W.deg[i]} relation${W.deg[i] === 1 ? '' : 's'}${fs && fs.rest.length ? `, ${drawn.length} laid in gold` : ''}</div>${rel}${restHtml}</div>
    ${footHtml}
  </div>`;
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
  const openBtn = el.querySelector('.openbtn');
  if (openBtn) openBtn.addEventListener('click', () => fallInto(i));
  el.querySelectorAll('li[data-j]').forEach((li) => {
    li.addEventListener('click', () => select(+li.dataset.j, true));
    li.addEventListener('mouseenter', () => { const s = focusSeams.list.find((x) => x.to === +li.dataset.j); if (s) highlightSeam(s); });
    li.addEventListener('mouseleave', () => highlightSeam(null));
  });
}
function highlightSeam(s) {
  const pd = R.seamData;
  for (const x of focusSeams.list) pd[x.id * 8 + 5] = s ? (x === s ? 1 : 0.18) : 1;
  R.uploadSeams();
}
function closeDetail() { const el = $('#detail'); el.classList.remove('on'); setTimeout(() => { if (!el.classList.contains('on')) el.hidden = true; }, 400); }
function realText(ref) {
  const it = A.get(ref), type = A.typeOf(ref);
  const P = (s) => `<p>${esc(s).replace(/\*(.+?)\*/g, '<em>$1</em>')}</p>`;
  const trunc = (s, n = 900) => (s && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + ' …' : s || '');
  let h = '';
  try {
    if (type === 'work') {
      const byline = [it.author, it.yearLabel || formatSignedYear(it.year)].filter(Boolean).join(', ');
      const extra = (() => {
        const chs = (A.texts || []).filter((tx) => tx.workId === it.id);
        const bits = [];
        if (chs.length) bits.push(`${fmt(chs.length)} chapter${chs.length === 1 ? '' : 's'}`);
        const wds = chs.reduce((s, tx) => s + (tx.words || 0), 0);
        if (wds) bits.push(`${fmt(wds)} words`);
        return bits.length ? `<p class="src">${bits.join(' · ')}</p>` : '';
      })();
      h = (byline ? `<p class="src">${esc(byline)}${it.translator ? ', tr. ' + esc(it.translator) : ''}</p>` : '') + extra + (it.note ? `<p class="hand">${esc(it.note)}</p>` : '');
    }
    else if (type === 'text') {
      const exc = textExcerpt(it, 700);
      const w = it.workId ? A.get(it.workId) : null;
      const meta = [w ? w.short : null, it.short || it.title, it.words ? `${fmt(it.words)} words` : null].filter(Boolean).join(' · ');
      h = (exc ? `<blockquote>${esc(exc)}</blockquote>` : '') + (meta ? `<p class="src">${esc(meta)}</p>` : '');
    }
    else if (type === 'motif') h = `<p class="hand">${esc(it.gloss)}</p><p class="src">in your notes since ${it.since}</p>`;
    else if (type === 'annotation') h = `<blockquote>${esc(it.quote)}</blockquote>` + (it.note ? `<p class="hand">${esc(it.note)}</p>` : '') + `<p class="src">${esc(A.label(it.target) || '')}, ${A.formatDate(it.date)}</p>`;
    else if (type === 'hypothesis') { const c = it.history && it.history.length ? it.history[it.history.length - 1].confidence : it.confidence; h = P(it.claim) + `<p class="src">${esc(it.status)}, confidence ${(+c).toFixed(2)}</p>` + (it.human ? `<p class="hand">Your reply: ${esc(it.human.text)}</p>` : ''); }
    else if (type === 'discovery') h = `<p><em>${esc(it.thesis)}</em></p>` + P(trunc(it.explanation, 600)) + `<p class="src">${esc(it.status)}, strength ${(+it.strength).toFixed(2)}</p>`;
    else if (type === 'chapter') h = P(it.summary) + `<p class="src">${esc(it.status)}, ${fmt(it.words || 0)} words</p>`;
    else if (type === 'character') h = P(it.note || it.role || '');
    else if (type === 'memory') h = (it.text || []).slice(0, 3).map((p) => P(trunc(p, 420))).join('') + `<p class="src">${esc(it.kind)}, ${A.formatDate(it.date)}${it.source ? ' · ' + esc(it.source) : ''}</p>`;
    else if (type === 'interpretation') h = P(trunc(it.text, 700));
    else if (type === 'manuscript') h = P(it.premise) + `<p class="src">${esc(it.kind)}, ${fmt(it.words || 0)} words</p>`;
    else { const t = A.textOf(ref); if (t) h = trunc(t, 900).split(/\n\n+/).map((p) => `<blockquote>${esc(p)}</blockquote>`).join(''); h += `<p class="src">${esc(A.label(ref) || ref)}</p>`; }
  } catch (err) { h = `<p class="src">${esc(ref)}</p>`; }
  return h || `<p class="src">${esc(A.label(ref) || ref)}</p>`;
}
// Enter: fall into the page
function fallInto(i) {
  const nd = W.g.nodes[i];
  if (!nd) return;
  if (PARAM.hosted) {
    try { window.parent.postMessage({ type: 'graph.open', id: nd.ref || nd.id }, '*'); } catch (_) {}
    return;
  }
  const el = $('#page');
  flyTo(W.incX[i], W.incY[i], maxZoom, 0.7);
  let html;
  if (nd.ref) { const t = A.textOf(nd.ref) || quoteOf(i) || ''; html = `<div class="pref">${esc(A.label(nd.ref) || nd.label)}</div><h1>${esc(nd.label)}</h1>` + t.split(/\n\n+/).slice(0, 30).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join(''); }
  else html = `<div class="pref">${esc(W.g.clusters[W.cl[i]].name)}</div><h1>${esc(nd.label)}</h1><p class="gen">This record has no text of its own.</p>`;
  el.innerHTML = `<div class="leaf">${html}<div class="foot">Esc — back to the window</div></div>`;
  setTimeout(() => { el.hidden = false; requestAnimationFrame(() => el.classList.add('on')); }, 650);
}
function closePage() { const el = $('#page'); el.classList.remove('on'); setTimeout(() => { el.hidden = true; }, 500); }

// seam samples for legend and ticket
function seamSample(kind, metal, scale = 1) {
  const col = metal === 0 ? '#f2c25a' : metal === 1 ? '#f0925c' : '#d9dcd2';
  const w = 64 * scale, y = 7;
  let inner = '';
  const broken = metal === 2;
  const [style, width] = kind === 'agg' ? [4, 5] : kindStyle(kind);
  const sw = width * 1.1;
  if (style === 2) { inner = `<line x1="2" y1="${y}" x2="${w - 2}" y2="${y}" stroke="${col}" stroke-width="${sw * 0.35}"/>` + Array.from({ length: Math.floor((w - 4) / (sw * 2.3)) }, (_, k) => `<circle cx="${4 + k * sw * 2.3 + sw}" cy="${y}" r="${sw * 0.55}" fill="${col}"/>`).join(''); }
  else if (style === 3) { inner = `<line x1="2" y1="${y}" x2="${w - 2}" y2="${y}" stroke="${col}" stroke-width="${sw}" ${broken ? `stroke-dasharray="${sw * 2.4} ${sw * 1.2}"` : ''}/>` + Array.from({ length: Math.floor((w - 4) / 4.5) }, (_, k) => `<line x1="${4 + k * 4.5}" y1="${y + sw / 2}" x2="${6.5 + k * 4.5}" y2="${y - sw / 2}" stroke="#5a3c10" stroke-width=".8"/>`).join(''); }
  else inner = `<line x1="2" y1="${y}" x2="${w - 2}" y2="${y}" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" ${broken ? `stroke-dasharray="${sw * 2.6} ${sw * 1.7}"` : ''}/>`;
  if (broken && style === 2) inner = `<line x1="2" y1="${y}" x2="${w - 2}" y2="${y}" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${sw * 2.6} ${sw * 1.7}"/>`;
  return `<svg class="ss" width="${w}" height="14" viewBox="0 0 ${w} 14"><line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="#0b0a0a" stroke-width="${sw + 3}"/>${inner}</svg>`;
}

// ------------------------------------------------------------------------------ search
let results = [], resultSel = 0;
function openSearch() { const s = $('#search'); s.hidden = false; const inp = $('#search input'); inp.value = ''; inp.focus(); runSearch(''); }
function closeSearch() { $('#search').hidden = true; $('#search input').blur(); }
$('#search input').addEventListener('input', (e) => runSearch(e.target.value));
function runSearch(q) {
  q = q.trim().toLowerCase(); results = [];
  if (q.length >= 1) {
    for (let c = 0; c < W.C; c++) if (W.g.clusters[c].name.toLowerCase().includes(q)) results.push({ bloom: c, s: 0 });
    for (let i = 0; i < W.N && results.length < 400; i++) { const l = W.g.nodes[i].label.toLowerCase(); const k = l.indexOf(q); if (k >= 0) results.push({ cell: i, s: (k === 0 ? 0 : 1) + (W.real[i] ? 0 : 2) - Math.min(0.9, W.deg[i] / 400) }); }
    results.sort((a, b) => a.s - b.s); results = results.slice(0, 8);
  }
  resultSel = 0; drawResults();
}
function drawResults() {
  $('#results').innerHTML = results.map((r, k) => r.bloom !== undefined
    ? `<li class="${k === resultSel ? 'sel' : ''}" data-k="${k}"><span class="sc">${esc(W.g.clusters[r.bloom].name)}</span> <span class="how">a bloom · ${fmt(W.g.clusters[r.bloom].size)} cells</span></li>`
    : `<li class="${k === resultSel ? 'sel' : ''}" data-k="${k}">${W.real[r.cell] ? '<span class="pearl"></span>' : ''}${esc(cellLabel(r.cell))} <span class="how">${TYPE_NAMES[W.type[r.cell]]} · ${esc(W.g.clusters[W.cl[r.cell]].name)}</span></li>`).join('');
  $('#results').querySelectorAll('li').forEach((li) => li.addEventListener('mousedown', (e) => { e.preventDefault(); resultSel = +li.dataset.k; goResult(); }));
}
function goResult() {
  const r = results[resultSel]; if (!r) return; closeSearch();
  restoreYearIfSweeping(true);
  if (r.bloom !== undefined) { deselect(); flyTo(...bloomFrame(r.bloom)); }
  else { select(r.cell, false); const z = cellZoom(r.cell, 150); flyTo(W.incX[r.cell] + 190 / z, W.incY[r.cell], z); }
}

// ------------------------------------------------------------------------------ decoration, legend, time
function toggleDecor() {
  state.decorTarget = state.decorTarget > 0.5 ? 0 : 1;
  flash(state.decorTarget ? 'Glass light on.' : 'Flat enamel — data only.', 2.8);
}
let legendDirty = false;
function markLegendDirty() { if (state.legend) { buildLegend(); legendDirty = false; } else legendDirty = true; }
function toggleLegend(on) {
  state.legend = on === undefined ? !state.legend : !!on;
  if (state.legend && rest.open) toggleRecord(false);
  if (state.legend && legendDirty) { buildLegend(); legendDirty = false; }
  $('#legend').classList.toggle('on', state.legend);
}
function cycleHour(dir) {
  const marks = [[6.8, 'mist'], [11.0, 'rain'], [12.2, 'clerestory'], [17.4, 'shafts'], [21.4, 'kiln'], [23.1, 'nightlamp']];
  const h = state.hour;
  let n = dir > 0 ? marks.find((m) => m[0] > h + 0.15) : [...marks].reverse().find((m) => m[0] < h - 0.15);
  if (n === undefined) n = dir > 0 ? marks[0] : marks[marks.length - 1];
  rest.baseHour = n[0]; rest.baseFixed = true; rest.baseWeather = n[1];
  setHour(n[0], true, n[1]);
}
function restoreYearIfSweeping(immediate = false) {
  if (state.year < YEAR_END - 0.05 && state.yearRate !== 0) {
    state.yearTarget = YEAR_END;
    if (immediate || reduced) { state.year = YEAR_END; state.yearRate = 0; }
    else state.yearRate = 6;
  } else if (immediate && state.year < YEAR_END - 0.05 && !state.yearPinnedByAgent) {
    state.year = state.yearTarget = YEAR_END; state.yearRate = 0;
  }
}
function relight() {
  if (state.year < YEAR_END - 0.1 && state.yearRate > 0) {
    state.year = state.yearTarget = YEAR_END; state.yearRate = 0; state.yearPinnedByAgent = false;
    flash('All years lit.', 2.0);
    return;
  }
  state.yearPinnedByAgent = false;
  state.year = FIRST_YEAR + 0.2; state.yearTarget = YEAR_END; state.yearRate = 2.2;
  flash('Relighting by year (T to finish).', 2.4);
}
function buildLegend() {
  const wire = (k) => (k === 'bridges' ? seamSample(KIND.bridges, 1) : k === 'inferred' ? seamSample(KIND.inferred, 2) : seamSample([KIND.contains, KIND.cites, KIND.echoes][kindStyle(KIND[k])[0]], 0));
  const foils = rest.cur && !rest.untouched ? [...new Set((rest.cur.notes || []).map((n) => n.agent))] : [];
  writeKey(W.g, {
    name: 'Cloisonné',
    notes: ['#f1ece0', '#e6e3ec', '#e2ebe5'].map((c) => `<span class="glassk" style="background:${c}"></span>`).join(''),
    things: [
      ['<span class="glassk" style="background:#b01030"></span><span class="glassk" style="background:#e0a024"></span><span class="glassk" style="background:#2440b8"></span>', 'one colour, one book'],
      ['<span class="chip area"></span><span class="chip area"></span>', 'more ties, larger'],
      ['<span class="pearl big"></span>', 'has words to read'],
      ['<span class="chip dark"></span>', 'nothing'],
    ],
    hand: (p) => { const k = PROV_NAMES.indexOf(p); return `<span class="glassk g${k}"></span><span class="sw${k > 1 ? ' broken' : ''}" style="--wire:${['#f2c25a', '#f0925c', '#d9dcd2'][Math.min(k, 2)]}"></span>`; },   // an agent's wire is broken
    ties: [[seamSample('agg', 0), 'many ties together']],
    tie: wire,
  });
  if (foils.length) $('#legend .signs ul:last-child').insertAdjacentHTML('beforeend', foils.map((n) => `<li><span class="sign" aria-hidden="true"><span class="foil f${n}"></span></span>changed by ${AGN[n]}</li>`).join(''));
}
$('#legend').addEventListener('click', (e) => { if (e.target.closest('.shut')) toggleLegend(false); });
// the year scale
(function scrubber() {
  const el = $('#scrub'), track = el.querySelector('.track');
  let drag = false;
  const setFrom = (x) => { const r = track.getBoundingClientRect(); const t = Math.max(0, Math.min(1, (x - r.left) / r.width)); const y = FIRST_YEAR + t * (YEAR_END - FIRST_YEAR); state.year = state.yearTarget = y; state.yearRate = 0; };
  track.addEventListener('pointerdown', (e) => { drag = true; track.setPointerCapture(e.pointerId); setFrom(e.clientX); e.stopPropagation(); });
  track.addEventListener('pointermove', (e) => { if (drag) setFrom(e.clientX); });
  track.addEventListener('pointerup', () => { drag = false; });
  track.addEventListener('dblclick', () => { state.yearTarget = YEAR_END; state.yearRate = 3; });
})();
let _scrubEls = null, _scrubPct = '', _scrubTxt = null;
function updateScrub() {
  if (!_scrubEls) _scrubEls = { knob: $('#scrub .knob'), fill: $('#scrub .fill'), now: $('#scrub .now') };
  const t = (Math.min(state.year, YEAR_END) - FIRST_YEAR) / (YEAR_END - FIRST_YEAR);
  const pct = (Math.max(0, Math.min(1, t)) * 100).toFixed(2) + '%';
  if (pct !== _scrubPct) {
    _scrubPct = pct;
    if (_scrubEls.knob) _scrubEls.knob.style.left = pct;
    if (_scrubEls.fill) _scrubEls.fill.style.width = pct;
  }
  const y = Math.floor(state.year);
  const txt = state.year >= YEAR_END - 0.01 ? '' : (y < FIRST_YEAR ? '' : String(y));
  if (txt !== _scrubTxt) {
    _scrubTxt = txt;
    if (_scrubEls.now) _scrubEls.now.textContent = txt;
  }
}

// ------------------------------------------------------------------------------ ambient: the sun moves, the window travels, seams are laid
const amb = { act: null, t: 0, legs: 0, bloom: 0, recent: [], rnd: 1 };
function arnd() { amb.rnd = (amb.rnd * 16807) % 2147483647; return amb.rnd / 2147483647; }
function startAmbient() {
  state.ambient = true; state.ambientSince = performance.now(); document.body.classList.add('ambient');
  deselect(); setHover(-1); planChrome();
  amb.rnd = (Math.floor(performance.now()) % 100000) + 7;
  amb.bloom = nearestBloom(state.cx, state.cy); amb.act = null; amb.legs = 0;
  nextAct();
}
function stopAmbient() {
  if (!state.ambient) return;
  state.ambient = false; document.body.classList.remove('ambient'); hideCaption(); planChrome();
  R.setSeams('lay', new Float32Array(0), new Float32Array(0));
  if (state.year < YEAR_END) { state.yearTarget = YEAR_END; state.yearRate = 4; }
  state.fly = null;
}
function nearestBloom(x, y) { if (!W.C) return -1; let b = 0, bd = Infinity; for (let c = 0; c < W.C; c++) { const d = Math.hypot(W.cx[c] - x, W.cy[c] - y) - W.clR[c]; if (d < bd) { bd = d; b = c; } } return b; }
function nextAct() {
  hideCaption();
  if (amb.pair) { amb.pair = null; W.fT.fill(0.5); focusDirty = true; }
  R.setSeams('lay', new Float32Array(0), new Float32Array(0));
  if (!W.C || !W.N) return;
  amb.legs++;
  const k = amb.legs;
  if (k % 7 === 0) return actRelight();
  if (k % 3 === 1) return actBloom();
  if (k % 3 === 2) return actRecord();
  return actSeam();
}
function actBloom() {
  // travel along a real cable from the bloom we are in to a bloom it is related to
  const here = amb.bloom;
  const opts = W.bloomAgg.filter((r) => (r.a === here || r.b === here)).map((r) => (r.a === here ? r.b : r.a)).filter((c) => !amb.recent.includes(c));
  const next = opts.length ? opts[Math.floor(arnd() * Math.min(5, opts.length))] : Math.floor(arnd() * W.C);
  amb.recent.push(next); if (amb.recent.length > 8) amb.recent.shift();
  amb.bloom = next;
  const v = bloomFrame(next);
  flyTo(v[0], v[1], v[2] * 0.85, 2.2);
  const m = W.motifOf[next];
  amb.act = { kind: 'bloom', t: 0, T: (state.fly ? state.fly.T : 4) + 7.5, captionAt: (state.fly ? state.fly.T : 1) + 0.3 };
  amb.caption = `<div class="cap-name">${esc(W.g.clusters[next].name)}</div>` + (m ? `<div class="cap-gloss">${esc(m.gloss)}</div>` : '') + `<div class="cap-src">a bloom of ${fmt(W.g.clusters[next].size)} cells${m ? ` · in your notes since ${m.since}` : ''}</div>`;
}
function realCellsIn(c, needText = true) { const out = []; for (let i = 0; i < W.N; i++) if (W.cl[i] === c && W.real[i] && (!needText || quoteOf(i))) out.push(i); return out; }
function actRecord() {
  const cand = realCellsIn(amb.bloom).filter((i) => (quoteOf(i) || '').length > 60);
  if (!cand.length) return actBloom();
  const i = cand[Math.floor(arnd() * cand.length)];
  const z = cellZoom(i, 210);
  flyTo(W.incX[i], W.incY[i] - 40 / z, z, 1.6);
  const q = quoteOf(i);
  amb.act = { kind: 'record', t: 0, T: (state.fly ? state.fly.T : 3) + 11, captionAt: (state.fly ? state.fly.T : 3) + 0.5, cell: i };
  amb.caption = `<div class="cap-src">${esc(cellLabel(i))} · ${PROV_LONG[W.prov[i]] === 'a book' ? 'from the book' : PROV_LONG[W.prov[i]]} · ${W.year[i]}</div><div class="cap-small">${esc(W.g.clusters[W.cl[i]].name)}</div>`;
  void q;
}
function actSeam() {
  // a real relation between two real records that both have words: laid in gold along the lead, both ends quoted
  let best = null;
  for (let tries = 0; tries < 60 && !best; tries++) {
    const pool = realCellsIn(amb.bloom);
    if (!pool.length) break;
    const i = pool[Math.floor(arnd() * pool.length)];
    const nb = neighbours(i).filter(([j]) => W.real[j] && quoteOf(j) && j !== i);
    if (nb.length) { const [j, e] = nb[Math.floor(arnd() * nb.length)]; const d = Math.hypot(W.incX[i] - W.incX[j], W.incY[i] - W.incY[j]); if (d < W.meanR * 22 && d > W.meanR * 2.5) best = { i, j, e }; }
  }
  if (!best) return actBloom();
  const { i, j, e } = best;
  const route = routeFrom(W, i, [j]).get(j);
  if (!route) return actBloom();
  const kind = W.ek[e], pv = W.ep[e]; const [style, width] = kindStyle(kind);
  const seam = { path: route, from: i, to: j, style, metal: metalOf(pv), width: width * 1.5, conf: W.econf[e], studFrom: true, studTo: true, reveal: 0 };
  const [segs, studs] = seamGeometry([seam], SEAM_BASE.lay);
  R.setSeams('lay', segs, new Float32Array(0));
  amb.layStuds = studs;
  // frame both ends
  const x0 = Math.min(W.incX[i], W.incX[j]) - W.incR[i] * 1.4, x1 = Math.max(W.incX[i], W.incX[j]) + W.incR[j] * 1.4;
  const y0 = Math.min(W.incY[i], W.incY[j]) - W.incR[i] * 1.4, y1 = Math.max(W.incY[i], W.incY[j]) + W.incR[j] * 1.4;
  const z = Math.min(state.W / (x1 - x0), (state.H * 0.62) / (y1 - y0), cellZoom(i, 260));
  flyTo((x0 + x1) / 2, (y0 + y1) / 2 - state.H * 0.12 / z, z, 1.4);
  const ft = state.fly ? state.fly.T : 3;
  const who = pv >= 2 ? `inferred by ${AGENT[pv]}${kind === KIND.inferred ? ', confidence ' + W.econf[e].toFixed(2) : ''}` : pv === 1 ? 'made by you' : 'asserted by the book';
  const short = (s) => { s = s || ''; return s.length > 170 ? s.slice(0, 170).replace(/\s+\S*$/, '') + ' …' : s; };
  const a = W.src[e] === i ? i : j, b = a === i ? j : i;
  amb.pair = [i, j]; W.fT.fill(0.0); for (let k = W.N; k < W.S; k++) W.fT[k] = 0.2; W.fT[i] = 0.8; W.fT[j] = 0.8; focusDirty = true;
  amb.act = { kind: 'seam', t: 0, T: ft + 6 + 9, layFrom: ft + 0.3, layDur: 5.5, seam, captionAt: ft + 0.6 };
  amb.caption = `<div class="cap-q">“${esc(short(quoteOf(a)))}”</div><div class="cap-src">${esc(cellLabel(a))}</div><div class="cap-kind">${seamSample(kind, metalOf(pv), 0.9)} ${KIND_NAMES[kind]} · ${who}</div><div class="cap-q">“${esc(short(quoteOf(b)))}”</div><div class="cap-src">${esc(cellLabel(b))}</div>`;
}
function actRelight() {
  flyTo(...farView(), 1.6);
  amb.act = { kind: 'relight', t: 0, T: (state.fly ? state.fly.T : 3) + 3 + 30, start: (state.fly ? state.fly.T : 3) + 1.5 };
  amb.caption = '';
}
function updateAmbient(dt) {
  if (!state.ambient || !amb.act) return;
  const a = amb.act; a.t += dt;
  if (a.kind === 'relight') {
    if (a.t > a.start - 1.4 && a.t < a.start) { state.yearTarget = FIRST_YEAR - 0.4; state.yearRate = 9; }
    if (a.t >= a.start && !a.started) { a.started = true; state.year = FIRST_YEAR - 0.4; state.yearTarget = YEAR_END; state.yearRate = 16.4 / 28; }
    if (a.started) {
      const y = Math.floor(state.year);
      if (y !== a.lastY && y >= FIRST_YEAR && y <= LAST_YEAR) {
        a.lastY = y;
        const mem = A.memories.filter((m) => +m.date.slice(0, 4) === y);
        const pick = mem.length ? mem[Math.floor(arnd() * mem.length)] : null;
        showCaption(`<div class="cap-year">${y}</div><div class="cap-src">${fmt(W.byYear.get(y) || 0)} records entered the archive this year${pick ? ' — among them' : ''}</div>${pick ? `<div class="cap-small">${esc(pick.title)} · ${A.formatDate(pick.date)}</div>` : ''}`, true);
      }
    }
  } else if (a.captionAt !== undefined && a.t >= a.captionAt && !a.captioned) { a.captioned = true; if (amb.caption) showCaption(amb.caption); }
  if (a.kind === 'seam' && a.t >= a.layFrom) {
    const f = reduced ? 1 : Math.min(1, (a.t - a.layFrom) / a.layDur); const e = 1 - Math.pow(1 - f, 2);
    R.seamData[a.seam.id * 8 + 4] = a.seam.total * e; R.uploadSeams();
    if (f >= 1 && !a.studded) { a.studded = true; R.setSeams('lay', null, amb.layStuds); }
  }
  // the camera never stops dead between moves: a slow drift (camera motion is not data)
  if (!state.fly && !reduced) { const tt = state.time; state.cx += Math.sin(tt * 0.071) * 7 * dt / state.zoom; state.cy += Math.cos(tt * 0.053 + 1.3) * 5 * dt / state.zoom; if (a.kind === 'bloom' || a.kind === 'record') { state.zoom = Math.min(state.zoom * (1 + 0.014 * dt), maxZoom); state.logZ = state.targetLogZ = Math.log(state.zoom); } clampPan(); }
  if (a.t >= a.T) nextAct();
}
function showCaption(html, quick) { const el = $('#caption'); el.innerHTML = html; el.classList.toggle('quick', !!quick); el.classList.add('on'); }
function hideCaption() { $('#caption').classList.remove('on'); }
let flashT = 0;
function flash(msg, secs = 2.5) { const el = $('#flash'); el.textContent = msg; el.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.remove('on'), secs * 1000); }

// "enter from where you were": open on the thing just being read, then pull back to its bloom
function enterFrom(f) {
  const r = resolveFocus(f); if (!r) return;
  if (r.bloom !== undefined) { setView(...bloomFrame(r.bloom)); return; }
  const i = r.cell; setView(W.incX[i], W.incY[i], cellZoom(i, 260));
  setTimeout(() => { if (!state.ambient && state.lastInput === 0) { const v = bloomFrame(W.cl[i]); flyTo(W.incX[i], W.incY[i], v[2] * 1.6, 1.4); sched.wake(); } }, 1800);
}

// ============================================================================== round three: the agents' hand
// Agents may re-lead the window (move whole blooms), refire its glass, plate panes over, set a lantern behind them,
// change the hour, inlay a figure, frame and tour. Everything goes through one executor, window.graph.direct(list).
// Conservation practice is the honesty rule: a restoration is always distinguishable from original work. Panes an
// agent touched are set in foil instead of lead (copper for Claude, tin for Codex, verdigris for Antigravity) and carry
// a restorer's lozenge; the plaque on the stone names the hand; the legend says which encoding it changed; the record
// keeps every step; O shows the window exactly as the glazier made it.
const AGN = ['', 'Claude', 'Codex', 'Antigravity'];
const AGK = ['owner', 'claude-code', 'codex', 'antigravity'];
const AGM = ['', 'copper foil', 'tin foil', 'verdigris foil'];
const AGC = ['', '#d07a48', '#b9c2cb', '#4fb59a'];
const TEMPER = ['',
  'Cathedral shafts, gentle gatherings, soft outlines.',
  'Sunlit clerestory crown glass, rain-washed north light, architectural order.',
  'Annealing kiln hearth, night room lamp, bold gatherings.'];
const agentOf = (a) => { a = String(a || '').toLowerCase(); return a.startsWith('claude') ? 1 : a.startsWith('codex') ? 2 : a.startsWith('anti') ? 3 : 0; };
const clampNum = (v, a, b) => Math.max(a, Math.min(b, +v || 0));
const clampInt = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v || 0)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const foilChip = (a) => `<span class="foil f${a}"></span>`;
const short = (s, n = 160) => { s = s || ''; return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + ' …' : s; };

const rest = { base: null, cur: null, stack: [], log: [], untouched: false, busy: null, bloomCells: null, seq: 0, batchSeq: 0, who: 1, pending: new Map(), tourToken: 0, tourActive: false, opToken: 0, figDrawn: false, open: false, showJSON: false, baseHour: 12, baseFixed: false, baseWeather: 'clear', proposal: null, nextProposal: 0, proposals: 0, recentProposalIds: [], lastProposalAgent: 0, lockedTarget: null, releading: null, lastRevertAt: 0, recordCollapseAt: 0, recordClosedAt: 0, recordHoverOpenedAt: 0, recordHover: false };

function captureViewState() {
  const cam = state.fly && state.fly.dest ? state.fly.dest : [state.cx, state.cy, state.zoom];
  return {
    cx: cam[0], cy: cam[1], zoom: cam[2],
    selected: state.selected,
    year: state.year, yearTarget: state.yearTarget, yearRate: state.yearRate || 0,
    yearPinnedByAgent: !!state.yearPinnedByAgent,
    hour: arr.hourGoal !== null ? arr.hourGoal : state.hour,
    hourFixed: state.hourFixed,
    weather: rest.baseWeather || 'clear',
    weatherVec: arr.weatherGoal ? arr.weatherGoal.slice() : weatherVec(rest.baseWeather || 'clear'),
    craftVec: arr.craftGoal ? arr.craftGoal.slice() : craftVec(rest.baseWeather || 'clear'),
  };
}
function restoreViewState(v, { restoreCamera = true, restoreSelection = true, restoreTime = true } = {}) {
  if (!v) return;
  if (restoreCamera) setView(v.cx, v.cy, v.zoom);
  if (restoreSelection) {
    if (v.selected >= 0 && v.selected < W.N) {
      if (state.selected !== v.selected) {
        state.selected = v.selected;
        buildFocusSeams(v.selected); applyFocus(); openDetail(v.selected);
      }
    } else if (state.selected >= 0) {
      state.selected = -1;
      buildFocusSeams(state.hover); applyFocus(); closeDetail();
    }
  }
  if (restoreTime) {
    state.year = v.year; state.yearTarget = v.yearTarget; state.yearRate = v.yearRate;
    state.yearPinnedByAgent = !!v.yearPinnedByAgent;
  }
}
function blankSnap(Wx) { return { W: Wx, colRec: null, refired: null, agent: new Uint8Array(Wx.N), foil: new Uint8Array(Wx.N), veil: new Uint8Array(Wx.N), spot: new Uint8Array(Wx.N), spotOn: 0, spotCenter: null, spotRad: 0, figures: [], notes: [], whole: [], hour: null, weather: null, lamp: undefined, sweepOrigin: null, sweepAgent: 0, view: null, beforeView: null, touchedCamera: false, touchedSelection: false, touchedTime: false }; }
function cloneSnap(s) { return { ...s, colRec: s.colRec && s.colRec.slice(), refired: s.refired && s.refired.slice(), agent: s.agent.slice(), foil: s.foil.slice(), veil: s.veil.slice(), spot: s.spot.slice(), spotCenter: s.spotCenter && s.spotCenter.slice(), figures: s.figures.slice(), notes: s.notes.slice(), whole: s.whole.slice(), sweepOrigin: s.sweepOrigin && s.sweepOrigin.slice(), beforeView: null, touchedCamera: false, touchedSelection: false, touchedTime: false }; }
function initRestoration() {
  rest.base = blankSnap(W); rest.cur = rest.base; rest.stack = [rest.base];
  rest.baseHour = state.hour; rest.baseFixed = state.hourFixed; rest.baseWeather = 'clear';
  arr.hourCur = arr.hourGoal = state.hour;
  arr.weatherCur = weatherVec('clear'); arr.weatherGoal = weatherVec('clear');
  arr.craftCur = craftVec('clear'); arr.craftGoal = craftVec('clear');
  rest.bloomCells = Array.from({ length: W.C }, () => []);
  for (let i = 0; i < W.N; i++) rest.bloomCells[W.cl[i]].push(i);
  const recEl = $('#record');
  if (recEl) {
    recEl.addEventListener('pointerenter', () => { rest.recordHover = true; });
    recEl.addEventListener('pointerleave', () => { rest.recordHover = false; });
  }
  came = createCame(W.g, sched); came.onChange(() => { if (state.selected >= 0) applyFocus(); });
  window.graph = {
    ...came.door,
    wear: async (composition) => { const c = composition && composeFor('cloisonne', composition), worn = await R.wear(c, c && facts(W.g, A.works, { kept: c.groups })); sched.wake(); return worn; },
    direct: (list, opts) => { sched.wake(); return direct(list, opts); },
    context, requests: (agent) => requestsFor(reqTarget()).map((r) => ({ id: r.id, label: r.label, directives: r.plan(agentOf(agent) || 1) })),
    ask: (id, agent) => { sched.wake(); return ask(id, agentOf(agent) || 1); },
    propose: (agent, id) => { sched.wake(); return propose(agent ? agentOf(agent) : 0, id); },
    record: () => rest.log.map(entryJSON), untouched: (on) => { sched.wake(); return setUntouched(on === undefined ? !rest.untouched : !!on); },
    stepBack: () => { sched.wake(); return stepBack(); }, revert: () => { sched.wake(); return revertAll(); },
    keep: (name) => { sched.wake(); return keepView(name); }, views: listViews,
    restore: (name) => { sched.wake(); return restoreView(name); },
    verbs: () => DIRECTIVES.map(([verb, does]) => ({ verb, does })),
  };
  paintPlaque(); renderRecord();
}

function cellsCentroid(Wx, cells) {
  if (!cells || !cells.length) return [0, 0, Wx.meanR * 12];
  let sx = 0, sy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of cells) {
    const x = Wx.incX[i], y = Wx.incY[i], r = Wx.incR[i];
    sx += x; sy += y;
    if (x - r < x0) x0 = x - r; if (x + r > x1) x1 = x + r;
    if (y - r < y0) y0 = y - r; if (y + r > y1) y1 = y + r;
  }
  const cx = sx / cells.length, cy = sy / cells.length;
  const rad = Math.max(Wx.meanR * 8, Math.hypot(x1 - x0, y1 - y0) * 0.55);
  return [cx, cy, rad];
}

// ---- the world as an agent left it
function swapWorld(Wx, staged = null) {
  if (W === Wx) { if (staged) R.discardStaged(staged); return; }
  const t = performance.now();
  W = Wx;
  if (!W.fT) initFocus();
  if (!W.motifOf) buildMeta();
  W.yearF = W.yearF || new Float32Array(W.N);
  R.upload(W, staged);
  const zf = state.zoom / fitZoom; computeFit(); state.zoom = clampZ(zf * fitZoom); state.logZ = state.targetLogZ = Math.log(state.zoom); state.anchor = null; clampPan();
  lotCache.clear(); lotSeams = []; lotKey = '';
  R.setSeams('lot', new Float32Array(0), new Float32Array(0)); R.setSeams('lay', new Float32Array(0), new Float32Array(0));
  buildBloomSeams();
  const fc = focusSeams.cell; focusSeams = { list: [], targets: new Set(), cell: -1, rest: [] }; R.setSeams('focus', new Float32Array(0), new Float32Array(0));
  if (fc >= 0) buildFocusSeams(fc);
  if (state.link >= 0) buildLinkSeam(state.link);
  applyFocus();
  if (window.__cloisonne) window.__cloisonne.W = W;
  W.swapMs = performance.now() - t;
}
function paint(snap, opts = {}) {
  const instant = !!opts.instant || reduced;
  const worldChanged = snap.W !== W;
  const oldN = W.N;
  let prevCol = null, prevArr = null;
  if (!instant && !worldChanged && R.cData && R.arrData) {
    prevCol = new Float32Array(oldN * 3);
    for (let i = 0; i < oldN; i++) { prevCol[i * 3] = R.cData[i * 16 + 4]; prevCol[i * 3 + 1] = R.cData[i * 16 + 5]; prevCol[i * 3 + 2] = R.cData[i * 16 + 6]; }
    prevArr = R.arrData.slice(0, oldN * 4);
  }
  swapWorld(snap.W, opts.staged || null);
  const N = W.N;
  const targetArr = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) { const a = snap.agent[i]; if (!a) continue; targetArr[i * 4] = a; targetArr[i * 4 + 1] = snap.veil[i]; targetArr[i * 4 + 2] = snap.spot[i]; targetArr[i * 4 + 3] = snap.foil[i]; }
  const targetCol = new Float32Array(N * 3);
  if (snap.colRec) targetCol.set(snap.colRec.subarray(0, N * 3));
  else targetCol.set(W.col.subarray(0, N * 3));

  const span = Math.max(W.bounds[2] - W.bounds[0], 1e-3);
  const origin = snap.sweepOrigin || (snap.spotCenter ? [snap.spotCenter[0], snap.spotCenter[1]] : [W.bounds[0] + span * 0.15, (W.bounds[1] + W.bounds[3]) * 0.5]);
  const swAgent = snap.sweepAgent || 0;

  if (instant || !swAgent) {
    arr.sweep = null;
    R.arrData.fill(0); R.arrData.set(targetArr); R.uploadArr();
    const full = W.col.slice(); full.set(targetCol); R.uploadColours(full);
  } else {
    if (worldChanged) {
      prevCol = new Float32Array(N * 3);
      for (let i = 0; i < N * 3; i++) prevCol[i] = targetCol[i] * 0.45;
      prevArr = new Uint8Array(N * 4);
    }
    const dist = new Float32Array(N);
    let maxD = 0.01;
    for (let i = 0; i < N; i++) {
      const d = Math.hypot(W.incX[i] - origin[0], W.incY[i] - origin[1]) / span;
      dist[i] = d; if (d > maxD) maxD = d;
    }
    arr.sweep = {
      t: 0, dur: worldChanged ? 1.15 : 1.35, maxD: maxD + 0.14,
      origin: [origin[0], origin[1]], agent: swAgent,
      dist, prevCol, targetCol, prevArr, targetArr,
      workCol: W.col.slice(),
    };
    R.arrData.fill(0); R.arrData.set(prevArr); R.uploadArr();
    const initCol = W.col.slice(); initCol.set(prevCol); R.uploadColours(initCol);
  }

  arr.spotGoal = snap.spotOn || 0;
  arr.spotGoalPos = snap.spotCenter ? [snap.spotCenter[0], snap.spotCenter[1], snap.spotRad || W.meanR * 12] : [0, 0, 0];
  const hGoal = (snap.hour !== null && snap.hour !== undefined) ? snap.hour : rest.baseHour;
  const wName = snap.weather || rest.baseWeather || 'clear';
  const wGoal = weatherVec(wName, snap.lamp);
  const cGoal = craftVec(wName);
  arr.hourGoal = hGoal;
  arr.weatherGoal = wGoal;
  arr.craftGoal = cGoal;
  state.hourFixed = (snap.hour !== null && snap.hour !== undefined) ? true : rest.baseFixed;
  if (instant) {
    arr.hourCur = state.hour = hGoal;
    arr.weatherCur = wGoal.slice();
    arr.craftCur = cGoal.slice();
    arr.spotOn = arr.spotGoal;
    arr.spotCur = arr.spotGoalPos.slice();
  }
  rest.figDirty = true;
  markLegendDirty(); paintPlaque();
}
function updateSweep(dt) {
  const sw = arr.sweep; if (!sw) return;
  sw.t = Math.min(1, sw.t + dt / sw.dur);
  // ease-in-out sweep radius across the window
  const e = sw.t * sw.t * (3 - 2 * sw.t);
  const front = e * sw.maxD;
  const band = 0.16;
  const N = W.N, dist = sw.dist, pC = sw.prevCol, tC = sw.targetCol, wC = sw.workCol;
  const pA = sw.prevArr, tA = sw.targetArr, dA = R.arrData;
  for (let i = 0; i < N; i++) {
    const k = sw.t >= 1 ? 1 : Math.max(0, Math.min(1, (front - dist[i] + band * 0.5) / band));
    const kk = k * k * (3 - 2 * k);
    const i3 = i * 3;
    wC[i3] = pC[i3] + (tC[i3] - pC[i3]) * kk;
    wC[i3 + 1] = pC[i3 + 1] + (tC[i3 + 1] - pC[i3 + 1]) * kk;
    wC[i3 + 2] = pC[i3 + 2] + (tC[i3 + 2] - pC[i3 + 2]) * kk;
    const i4 = i * 4;
    if (kk <= 0.001) { dA[i4] = pA[i4]; dA[i4 + 1] = pA[i4 + 1]; dA[i4 + 2] = pA[i4 + 2]; dA[i4 + 3] = pA[i4 + 3]; }
    else if (kk >= 0.999) { dA[i4] = tA[i4]; dA[i4 + 1] = tA[i4 + 1]; dA[i4 + 2] = tA[i4 + 2]; dA[i4 + 3] = tA[i4 + 3]; }
    else {
      dA[i4] = kk > 0.35 ? (tA[i4] || pA[i4]) : (pA[i4] || tA[i4]);
      dA[i4 + 1] = Math.round(pA[i4 + 1] + (tA[i4 + 1] - pA[i4 + 1]) * kk);
      dA[i4 + 2] = Math.round(pA[i4 + 2] + (tA[i4 + 2] - pA[i4 + 2]) * kk);
      dA[i4 + 3] = Math.round(pA[i4 + 3] + (tA[i4 + 3] - pA[i4 + 3]) * kk);
    }
  }
  R.uploadArr();
  R.uploadColours(wC);
  if (sw.t >= 1) arr.sweep = null;
}
async function applySnap(snap, opts = {}) {
  const instant = !!opts.instant || reduced;
  const myToken = opts.opToken !== undefined ? opts.opToken : rest.opToken;
  if (snap.W !== W && reduced) {
    const f = $('#fade'); f.style.opacity = '0.25';
    await sleep(90);
    if (myToken !== rest.opToken) { f.style.opacity = '0'; return; }
    paint(snap, { instant: true }); await nextFrame(); f.style.opacity = '0';
  } else if (snap.W !== W && !instant && R.stageUpload) {
    const staged = await R.stageUpload(snap.W, () => myToken !== rest.opToken);
    if (!staged || myToken !== rest.opToken) { if (staged) R.discardStaged(staged); return; }
    paint(snap, { instant: false, staged });
  } else {
    paint(snap, { instant });
  }
}
function setUntouched(on) {
  if (on === rest.untouched) return rest.untouched;
  rest.untouched = on;
  if (on) {
    rest.untouchedSavedCam = [state.cx, state.cy, state.zoom];
    paint(rest.base, { instant: true });
    if (rest.base.view) setView(rest.base.view.cx, rest.base.view.cy, rest.base.view.zoom);
  } else {
    paint(rest.cur, { instant: true });
    if (rest.untouchedSavedCam) { setView(...rest.untouchedSavedCam); rest.untouchedSavedCam = null; }
  }
  renderRecord();
  return on;
}

// ---- the glazier's second hand: re-leading in the worker
const STATIC_WORLD_KEYS = [
  'src', 'dst', 'ek', 'ep', 'econf', 'type', 'cl', 'prov', 'deg', 'year', 'real', 'off', 'adj', 'adjE',
  'lot', 'lotHead', 'lotCluster', 'lotMembers', 'mainLot', 'motifNode', 'isHead',
  'area', 'rr', 'bloomAgg', 'lotAgg', 'yearF', 'opal', 'byInR',
];
function finishWorld(Wd) {
  const baseW = rest.base.W;
  Wd.g = baseW.g;
  for (const k of STATIC_WORLD_KEYS) if (Wd[k] === undefined && baseW[k] !== undefined) Wd[k] = baseW[k];
  Wd.leadClass = makeLeadClass(Wd);
  Wd.yearF = Wd.yearF || new Float32Array(Wd.N);
  return Wd;
}
function relead(rl) {
  return new Promise((resolve, reject) => {
    if (!glazier) {
      setTimeout(() => { try { resolve(finishWorld(buildWorld(A, { n: PARAM.n, seed: PARAM.seed, local: rest.base.W.local, relead: rl }))); } catch (e) { reject(e); } }, 20);
      return;
    }
    const id = ++rest.seq; rest.pending.set(id, { resolve, reject, t: performance.now() });
    glazier.postMessage({ cmd: 'relead', id, relead: rl });
  });
}
function onReleaded(m) {
  const p = rest.pending.get(m.id); if (!p) return; rest.pending.delete(m.id);
  const t = performance.now(); finishWorld(m.W); m.W.mainMs = performance.now() - t; m.W.releadMs = t - p.t;
  p.resolve(m.W);
}
function onReleadFailed(m) { const p = rest.pending.get(m.id); if (!p) return; rest.pending.delete(m.id); p.reject(new Error(m.message.split('\n')[0])); }

// ---- targets
const PROV_ALIAS = { book: 0, books: 0, human: 1, yours: 1, you: 1, claude: 2, 'claude-code': 2, codex: 3, antigravity: 4 };
function bloomByName(s) {
  if (s === null || s === undefined) return -1;
  if (typeof s === 'number') return s >= 0 && s < W.C ? s : -1;
  const low = String(s).toLowerCase().trim();
  return W.g.clusters.findIndex((c) => c.name.toLowerCase() === low || c.motif === low || c.motif === 'm-' + low || c.id === low || c.motif === 'm-' + low.replace(/\s+/g, '-'));
}
function cellByRef(s) {
  if (typeof s === 'number') return s >= 0 && s < W.N ? s : -1;
  const low = String(s).toLowerCase();
  let i = W.g.nodes.findIndex((nd) => nd.id === s || nd.ref === s);
  if (i < 0) i = W.g.nodes.findIndex((nd) => nd.label.toLowerCase() === low);
  return i;
}
const bname = (c) => (c >= 0 && W.g.clusters[c] ? W.g.clusters[c].name : '');
const listNames = (cs) => { const n = cs.map(bname); return n.length <= 1 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1]; };
function resolveTarget(t) {
  t = t || {};
  if (t.selection || t.here) t = state.selected >= 0 ? { record: state.selected } : { motif: nearestBloom(state.cx, state.cy) };
  const mask = new Uint8Array(W.N); const blooms = new Set(); const names = []; let cell = -1, any = false;
  const addCell = (i) => { mask[i] = 1; any = true; };
  if (t.all) { mask.fill(1); any = true; for (let c = 0; c < W.C; c++) blooms.add(c); names.push('the whole window'); }
  for (const key of ['motif', 'bloom', 'motifs', 'blooms']) if (t[key] !== undefined) {
    const got = [];
    for (const m of [].concat(t[key])) { const c = bloomByName(m); if (c < 0) return { error: `There is no bloom or motif “${m}” in this window.` }; blooms.add(c); got.push(c); for (const i of rest.bloomCells[c]) addCell(i); }
    names.push(listNames(got));
  }
  const recs = t.record ?? t.records ?? t.ref;
  if (recs !== undefined) {
    const ii = []; for (const r of [].concat(recs)) { const i = cellByRef(r); if (i < 0) return { error: `There is no record “${r}” in this window.` }; ii.push(i); addCell(i); }
    if (ii.length === 1) cell = ii[0];
    names.push(ii.length === 1 ? `“${cellLabel(ii[0])}”` : `${ii.length} records`);
  }
  if (t.relatedTo !== undefined) {
    const i = cellByRef(t.relatedTo); if (i < 0) return { error: `There is no record “${t.relatedTo}” in this window.` };
    addCell(i); for (const [j] of neighbours(i)) addCell(j); cell = i; names.push(`“${cellLabel(i)}” and what it is related to`);
  }
  if (t.provenance !== undefined) {
    const p = PROV_ALIAS[String(t.provenance).toLowerCase()]; if (p === undefined) return { error: `Provenance is one of book, yours, Claude, Codex, Antigravity; not “${t.provenance}”.` };
    for (let i = 0; i < W.N; i++) if (W.prov[i] === p) addCell(i); names.push(`everything ${PROV_LONG[p] === 'a book' ? 'from the books' : PROV_LONG[p] + ' made'}`);
  }
  if (t.year !== undefined) {
    const [y0, y1] = Array.isArray(t.year) ? t.year : [t.year, t.year];
    for (let i = 0; i < W.N; i++) if (W.year[i] >= y0 && W.year[i] <= y1) addCell(i); names.push(`what entered the archive in ${y0}${y1 !== y0 ? '–' + y1 : ''}`);
  }
  if (t.type !== undefined) {
    const k = TYPE_NAMES.indexOf(String(t.type).toLowerCase().replace(/s$/, '')); if (k < 0) return { error: `Type is one of ${TYPE_NAMES.join(', ')}; not “${t.type}”.` };
    for (let i = 0; i < W.N; i++) if (W.type[i] === k) addCell(i); names.push(`every ${TYPE_NAMES[k]}`);
  }
  if (!any) return { error: 'The target names nothing in this window. Use { motif }, { record }, { relatedTo }, { provenance }, { year }, { type }, { selection: true } or { all: true }.' };
  const cells = []; for (let i = 0; i < W.N; i++) if (mask[i]) cells.push(i);
  const home = new Set(blooms); if (!blooms.size) for (const i of cells) home.add(W.cl[i]);
  return { mask, cells, blooms, home, cell, name: names.join(' with ') };
}
function markCells(snap, a, cells, w = 255) { for (const i of cells) { if (w >= 200 || snap.foil[i] < 200) { snap.agent[i] = a; snap.foil[i] = w; } } }
function markBlooms(snap, a, bl, w = 255) { for (const c of bl) for (const i of rest.bloomCells[c]) { if (w >= 200 || snap.foil[i] < 200) { snap.agent[i] = a; snap.foil[i] = w; } } }
function markWhole(snap, a, kind) { snap.whole = snap.whole.filter((w) => w.kind !== kind); snap.whole.push({ agent: a, kind }); }
function setNote(snap, enc, a, text, shortText) { snap.notes = snap.notes.filter((n) => n.enc !== enc); snap.notes.push({ enc, agent: a, text, short: shortText }); }
function relScore(T) {
  // how strongly every bloom is related to the target: by its bloom-to-bloom relations, or by one record's own relations
  const score = new Float64Array(W.C);
  if (T.cell >= 0 && !T.blooms.size) { for (const [j] of neighbours(T.cell)) if (!T.home.has(W.cl[j])) score[W.cl[j]]++; }
  else for (const r of W.bloomAgg) { if (T.home.has(r.a) && !T.home.has(r.b)) score[r.b] += r.n; else if (T.home.has(r.b) && !T.home.has(r.a)) score[r.a] += r.n; }
  return score;
}
const topBlooms = (score, k) => Array.from({ length: W.C }, (_, c) => c).filter((c) => score[c] > 0).sort((x, y) => score[y] - score[x]).slice(0, k);

// ---- palettes for refiring (linear rgb)
const YEAR_RAMP = [[0, [0.02, 0.05, 0.34]], [4, [0.01, 0.2, 0.26]], [8, [0.14, 0.32, 0.04]], [11, [0.6, 0.34, 0.02]], [15, [0.62, 0.08, 0.03]]].map(([after, c]) => [FIRST_YEAR + after, c]);
const PROV_GLASS = [[0.5, 0.4, 0.2], [0.55, 0.04, 0.07], [0.5, 0.18, 0.06], [0.12, 0.2, 0.42], [0.04, 0.34, 0.26]];
function rampAt(y) { let k = 0; while (k < YEAR_RAMP.length - 2 && YEAR_RAMP[k + 1][0] <= y) k++; const [ya, a] = YEAR_RAMP[k], [yb, b] = YEAR_RAMP[k + 1]; const t = clampNum((y - ya) / (yb - ya), 0, 1); return a.map((v, i) => v + (b[i] - v) * t); }
const PALETTES = {
  quiet: { says: 'each bloom keeps its own colour family at about a third of its saturation; colour still means motif', fn: (i, c) => { const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]; return [l + (c[0] - l) * 0.34, l + (c[1] - l) * 0.34, l + (c[2] - l) * 0.34].map((v) => v * 0.86); } },
  grisaille: { says: 'unrelated blooms are silvered into architectural grisaille (keeping subtle hue memory) so the subject reads in full glass', fn: (i, c) => { const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]; const g = Math.min(0.46, l * 0.72 + 0.048); return [g * 0.94 + (c[0] - l) * 0.15, g * 0.98 + (c[1] - l) * 0.15, g * 1.07 + (c[2] - l) * 0.15].map((v) => Math.max(0.012, v)); } },
  year: { says: 'colour now means the year a thing entered the archive — cobalt earliest to ruby latest — not its motif', fn: (i, c) => { const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]; const r = rampAt(W.yearF[i] || W.year[i]); const k = 0.8 + 0.5 * Math.min(1, l / 0.4); return r.map((v) => v * k); } },
  provenance: { says: 'colour now means who made the thing — amber glass a book, ruby yours, copper Claude, steel blue Codex, verdigris Antigravity — not its motif', fn: (i, c) => { const l = 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2]; const k = 0.75 + 0.6 * Math.min(1, l / 0.4); return PROV_GLASS[W.prov[i]].map((v) => v * k); } },
};

// ---- the vocabulary
const DIRECTIVES = [
  ['gather', 're-lead the window so the blooms most related to the target are drawn toward it (target, count, strength); whole blooms move, areas never change, and the legend says nearness is now the agent’s'],
  ['order', 're-lead the blooms into reading order by relations to the target, by since, by size or by name; the legend says place now means that order'],
  ['fold', 'fold glass away behind dark plating: the target, or with rest:true everything but the target. Nothing is removed and O shows it'],
  ['refire', 'refire the enamel in another palette (quiet, grisaille, year, provenance), optionally except a target; the legend says what colour means now'],
  ['light', 'set the hour (hour), weather or craft medium behind the glass (clear, shafts, rain, overcast, mist, nightlamp, kiln, clerestory), room lamp (lamp), and a lantern behind the target (dim); light is decoration'],
  ['inlay', 'inlay a figure across the target’s cells: an outline in the agent’s foil with a cartouche naming it and the agent (name); never gold, never on the lead'],
  ['annotate', 'set a small cartouche with a note (text) beside one record'],
  ['frame', 'move the camera to the target (a cut under reduced motion)'],
  ['tour', 'visit the target’s real records in order of year, holding each (count, over seconds), with the year scale following'],
  ['time', 'set the year scale (year), or sweep it (sweep:[from,to], over)'],
  ['keep', 'keep the current arrangement as a named view (name), stored in this browser'],
  ['restore', 'restore a kept view by name'],
  ['promote', 'refused: a pane’s area is how many relations the thing has; making it larger would say it has more'],
];
const REFUSE = {
  promote: 'Area encodes relation count and cannot be changed.',
  enlarge: 'Area encodes relation count and cannot be changed.',
  resize: 'Area encodes relation count and cannot be changed.',
  relate: 'Gold seams are reserved for real relations; use inlay instead.',
  link: 'Gold seams are reserved for real relations; use inlay instead.',
  delete: 'Records cannot be removed; use fold instead.',
  remove: 'Records cannot be removed; use fold instead.',
  move: 'Agents re-lead whole blooms, not single panes.',
};
const VERBS = {
  gather: {
    busy: (a, T) => `${AGN[a]} re-leading around ${T.name}…`,
    run: async (a, T, p, snap, entry, opts) => {
      const core = [...T.home]; const score = relScore(T);
      const count = clampInt(p.count ?? 4, 1, 12), strength = clampNum(p.strength ?? 0.3, 0.05, 0.8);
      const partners = p.with ? [].concat(p.with).map(bloomByName).filter((c) => c >= 0 && !T.home.has(c)) : topBlooms(score, count);
      if (!partners.length) return { refused: `${T.name} has no relations into other blooms to gather by.` };
      const pull = []; for (const c of core) for (const b of partners) pull.push([c, b, strength]);
      // each partner is led in toward the core from the side it already stands on, until it touches
      const c0 = core[0], gap = W.meanR * 1.4, gw = 0.03 + 0.2 * strength;
      const goal = partners.map((b) => { const dx = W.cx[b] - W.cx[c0], dy = W.cy[b] - W.cy[c0], d = Math.hypot(dx, dy) || 1, r = W.clR[c0] + W.clR[b] + gap; return [b, (W.cx[c0] / 0.8 + dx / d * r) / W.HW, (W.cy[c0] / 0.8 + dy / d * r) / W.HH, gw]; });
      if (!reduced && !(opts && opts.instant)) {
        // show the glazier's hand immediately while the worker cuts the new lead: foil lights up on moving blooms & chalk guide glides
        rest.releading = { agent: a, core: c0, blooms: [...core, ...partners], goal, mode: 'gather', t0: performance.now() };
        for (const c of rest.releading.blooms) for (const i of rest.bloomCells[c]) { R.arrData[i * 4] = a; R.arrData[i * 4 + 3] = 255; }
        R.uploadArr();
      }
      const Wn = await relead({ start: [Array.from(W.cx), Array.from(W.cy)], pull, goal, dropRelations: !!p.only });
      rest.releading = null;
      snap.W = Wn; markBlooms(snap, a, [...core, ...partners], 255);
      snap.sweepOrigin = [Wn.cx[c0], Wn.cy[c0]]; snap.sweepAgent = a;
      const nrel = partners.reduce((s, c) => s + score[c], 0);
      setNote(snap, 'nearness', a, `${AGN[a]} re-leaded the window: ${listNames(partners)} were drawn toward ${T.name} by their ${fmt(nrel)} relations with it. Other blooms shifted to make room; the foiled ones were gathered. Here the nearness of blooms is ${AGN[a]}’s gathering, not the glazier’s layout. No area changed.`, `nearness is ${AGN[a]}’s gathering around ${T.name}`);
      return { said: `re-leaded ${listNames(partners)} toward ${T.name} (${fmt(nrel)} relations)`, changes: { moved: [...core, ...partners].map(bname) } };
    },
  },
  order: {
    busy: (a) => `${AGN[a]} reordering blooms…`,
    run: async (a, T, p, snap, entry, opts) => {
      const by = String(p.by || 'relations'); let key;
      if (by === 'relations') { const sc = relScore(T); key = (c) => (T.home.has(c) ? -1e9 : -sc[c]); }
      else if (by === 'since') key = (c) => +(W.bloomSince[c] || 9999);
      else if (by === 'size') key = (c) => -W.g.clusters[c].size;
      else if (by === 'name') key = (c) => c;
      else return { refused: `Blooms can be ordered by relations, since, size or name; not “${by}”.` };
      const order = Array.from({ length: W.C }, (_, c) => c);
      if (by === 'name') order.sort((x, y) => bname(x).localeCompare(bname(y))); else order.sort((x, y) => key(x) - key(y));
      const cols = Math.ceil(Math.sqrt(W.C * 1.6)), rows = Math.ceil(W.C / cols);
      const w = clampNum(p.strength ?? 0.06, 0.01, 0.3);
      const goal = order.map((c, k) => [c, -0.84 + 1.68 * ((k % cols) + 0.5) / cols, 0.8 - 1.6 * (Math.floor(k / cols) + 0.5) / rows, w]);
      if (!reduced && !(opts && opts.instant)) {
        rest.releading = { agent: a, core: order[0], blooms: order.slice(0, 8), goal, mode: 'order', t0: performance.now() };
        for (const c of order.slice(0, 6)) for (const i of rest.bloomCells[c]) { R.arrData[i * 4] = a; R.arrData[i * 4 + 3] = 220; }
        R.uploadArr();
      }
      const Wn = await relead({ start: [Array.from(W.cx), Array.from(W.cy)], goal, dropRelations: true });
      rest.releading = null;
      snap.W = Wn; markBlooms(snap, a, order, 72); markWhole(snap, a, 'reordered');
      snap.sweepOrigin = [Wn.bounds[0], Wn.bounds[3]]; snap.sweepAgent = a;
      const what = by === 'relations' ? `relations with ${T.name}` : by === 'since' ? 'year of entry' : by === 'size' ? 'size' : 'name';
      setNote(snap, 'nearness', a, `${AGN[a]} re-leaded every bloom into order of ${what}, reading left to right and top to bottom (first ${listNames(order.slice(0, 3))}). Here a bloom’s place means that order, not relatedness. No area changed.`, `place is ${AGN[a]}’s order by ${what}`);
      return { said: `ordered all ${W.C} blooms by ${what}`, changes: { order: order.map(bname) } };
    },
  },
  fold: {
    run: async (a, T, p, snap) => {
      const restOf = !!p.rest; let n = 0;
      const fw = restOf ? 56 : 160;
      for (let i = 0; i < W.N; i++) {
        const f = restOf ? !T.mask[i] : T.mask[i];
        if (f) { snap.veil[i] = 225; if (snap.foil[i] < 200) { snap.agent[i] = a; snap.foil[i] = fw; } n++; }
        else if (restOf && snap.veil[i] && snap.agent[i] === a) snap.veil[i] = 0;
      }
      const [ox, oy] = cellsCentroid(snap.W, T.cells);
      snap.sweepOrigin = [ox, oy]; snap.sweepAgent = a;
      const what = restOf ? `everything but ${T.name}` : T.name;
      setNote(snap, 'veil', a, `${AGN[a]} folded away ${fmt(n)} panes (${what}) behind dark plating. Nothing is removed: places, areas and relations are unchanged, and O shows them as they were.`, `${fmt(n)} panes plated over by ${AGN[a]}`);
      return { said: `plated over ${fmt(n)} panes (${what})` };
    },
  },
  refire: {
    run: async (a, T, p, snap) => {
      const pal = PALETTES[String(p.palette || 'quiet')]; if (!pal) return { refused: `Palettes are ${Object.keys(PALETTES).join(', ')}.` };
      let ex = null; if (p.except) { const E = resolveTarget(p.except); if (E.error) return { refused: E.error }; ex = E; }
      const base = rest.base.W.col; snap.colRec = snap.colRec || base.slice(0, W.N * 3); snap.refired = snap.refired || new Uint8Array(W.N);
      const changed = [];
      for (const i of T.cells) {
        if (ex && ex.mask[i]) { snap.colRec[i * 3] = base[i * 3]; snap.colRec[i * 3 + 1] = base[i * 3 + 1]; snap.colRec[i * 3 + 2] = base[i * 3 + 2]; continue; }
        const c = pal.fn(i, [base[i * 3], base[i * 3 + 1], base[i * 3 + 2]]);
        snap.colRec[i * 3] = c[0]; snap.colRec[i * 3 + 1] = c[1]; snap.colRec[i * 3 + 2] = c[2]; snap.refired[i] = 1; changed.push(i);
      }
      const n = changed.length;
      const isWhole = n >= W.N * 0.6;
      markCells(snap, a, changed, isWhole ? 72 : 255);
      if (isWhole) markWhole(snap, a, 'refired');
      const [ox, oy] = cellsCentroid(snap.W, ex ? ex.cells : changed);
      snap.sweepOrigin = [ox, oy]; snap.sweepAgent = a;
      setNote(snap, 'colour', a, `${AGN[a]} refired ${fmt(n)} panes (${T.name}${ex ? ', except ' + ex.name : ''}) in the ${p.palette || 'quiet'} palette: ${pal.says}.`, `colour refired by ${AGN[a]}: ${p.palette || 'quiet'}`);
      snap.palette = { agent: a, name: p.palette || 'quiet' };
      return { said: `refired ${fmt(n)} panes in ${p.palette || 'quiet'}${ex ? ', ' + ex.name + ' kept' : ''}` };
    },
  },
  light: {
    run: async (a, T, p, snap) => {
      const bits = [];
      let wn = null;
      if (p.hour !== undefined) { snap.hour = ((+p.hour % 24) + 24) % 24; bits.push(`${hourName(snap.hour)} light (${fmtHour(snap.hour)})`); }
      if (p.weather !== undefined) {
        wn = String(p.weather).toLowerCase();
        if (!WEATHER_PRESETS[wn]) return { refused: `Weather behind the glass is ${WEATHER_NAMES.join(', ')}.` };
        snap.weather = wn;
        const wDesc = wn === 'shafts' ? 'cathedral shafts' : wn === 'nightlamp' ? 'room lamp' : wn === 'kiln' ? 'annealing kiln hearth' : wn === 'clerestory' ? 'sunlit clerestory crown glass' : wn;
        bits.push(`${wDesc} behind the glass`);
      }
      if (p.lamp !== undefined) { snap.lamp = clampNum(p.lamp, 0, 1); }
      const isWholeTarget = T.cells.length === W.N;
      if (p.lantern !== false && !isWholeTarget) {
        snap.spot.fill(0); for (const i of T.cells) { snap.spot[i] = 255; snap.agent[i] = a; snap.foil[i] = 255; }
        snap.spotOn = clampNum(p.dim ?? (wn === 'kiln' ? 0.35 : wn === 'clerestory' ? 0.32 : 0.72), 0.15, 1);
        const [sx, sy, sr] = cellsCentroid(snap.W, T.cells);
        snap.spotCenter = [sx, sy]; snap.spotRad = sr;
        snap.sweepOrigin = [sx, sy]; snap.sweepAgent = a;
        setNote(snap, 'light', a, `${AGN[a]} set a lantern behind ${T.name} and dimmed the rest of the glass by ${Math.round(snap.spotOn * 62)}%. Brightness here is ${AGN[a]}’s lantern, not the data.`, `lantern by ${AGN[a]} behind ${T.name}`);
        bits.push(`lantern behind ${T.name}`);
      } else if (isWholeTarget && p.lantern === false) {
        snap.spot.fill(0); snap.spotOn = 0; snap.spotCenter = null; snap.spotRad = 0;
      }
      if (wn && wn !== 'clear') {
        const tag = wn === 'kiln' ? 'kiln-fired' : wn === 'clerestory' ? 'clerestory light' : wn === 'shafts' ? 'cathedral shafts' : wn === 'nightlamp' ? 'night lamp' : wn;
        // replace any previous lighting-atmosphere plaque tag so repeated light moves stay crisp and one-line
        snap.whole = snap.whole.filter((w) => w.slot !== 'light');
        snap.whole.push({ agent: a, kind: tag, slot: 'light' });
        if (wn === 'kiln' || wn === 'clerestory') {
          if (isWholeTarget) markCells(snap, a, T.cells, 72);
          if (!snap.sweepOrigin) {
            const [bx0, by0, bx1, by1] = snap.W.bounds;
            snap.sweepOrigin = [(bx0 + bx1) * 0.5, (by0 + by1) * 0.5];
            snap.sweepAgent = a;
          }
          const craftExplain = wn === 'kiln'
            ? `${AGN[a]} fired the window in the annealing kiln: molten pooled glaze, thermal crazing, and forged metal cloisons over a glowing hearth. All decoration — D puts it out.`
            : `${AGN[a]} set the window in sunlit clerestory light: frosted spun crown-glass quarries, chromatic bevel caustics, and silhouetted wrought-lead armature. All decoration — D puts it out.`;
          setNote(snap, 'atmosphere', a, craftExplain, `${tag} by ${AGN[a]}`);
        } else if (isWholeTarget) {
          setNote(snap, 'atmosphere', a, `${AGN[a]} set ${bits.join(', ')}. Light and weather are decoration — D puts them out.`, `${tag} by ${AGN[a]}`);
        }
      } else if (p.hour !== undefined && isWholeTarget) {
        setNote(snap, 'atmosphere', a, `${AGN[a]} shifted the light to ${fmtHour(snap.hour)} (${hourName(snap.hour)}). Light is decoration — D puts it out.`, `${hourName(snap.hour)} light by ${AGN[a]}`);
      }
      if (!bits.length) return { refused: 'light needs an hour, weather, or a target.' };
      return { said: bits.join(', ') };
    },
  },
  inlay: {
    run: async (a, T, p, snap) => {
      const cells = T.cells.slice();
      snap.figures.push({ id: ++rest.seq, agent: a, kind: 'figure', cells, name: String(p.name || T.name), note: p.note ? String(p.note) : '', shape: p.shape || ['', 'round', 'rect', 'hull'][a], born: performance.now() });
      return { said: `inlaid “${short(String(p.name || T.name), 70)}” across ${fmt(cells.length)} panes` };
    },
  },
  annotate: {
    run: async (a, T, p, snap) => {
      const i = T.cell >= 0 ? T.cell : (T.cells.length ? W.motifNode[W.cl[T.cells[0]]] : -1);
      if (i < 0 || !p.text) return { refused: 'annotate needs one record and a text.' };
      snap.figures.push({ id: ++rest.seq, agent: a, kind: 'note', cells: [i], name: String(p.text), shape: 'note', born: performance.now() });
      return { said: `set a note beside “${cellLabel(i)}”` };
    },
  },
  frame: {
    run: async (a, T, p, snap, entry, opts) => {
      snap.touchedCamera = true;
      frameCells(T.cells, !!(opts && opts.instant), snap.W);
      return { said: `framed ${T.name}` };
    },
  },
  tour: {
    run: async (a, T, p, snap) => {
      const over = clampNum(p.over ?? 4.5, 1.5, 20), count = clampInt(p.count ?? 4, 1, 8);
      const Wx = snap.W;
      let pool = T.cells.filter((i) => Wx.real[i] && quoteOf(i)); if (!pool.length) pool = T.cells.slice();
      pool.sort((x, y) => Wx.year[x] - Wx.year[y] || Wx.deg[y] - Wx.deg[x]);
      const pick = []; const years = new Set();
      for (let k = 0; k < count; k++) { const at = Math.round(k * (pool.length - 1) / Math.max(1, count - 1)); let i = pool[at]; for (let q = at; q < pool.length && years.has(Wx.year[pool[q]]); q++) i = pool[q]; if (!pick.includes(i)) { pick.push(i); years.add(Wx.year[i]); } }
      snap.touchedCamera = true; snap.touchedTime = true;
      const token = ++rest.tourToken;
      rest.tourActive = true;
      (async () => {
        for (const i of pick) {
          if (token !== rest.tourToken) break;
          state.year = state.yearTarget = Math.min(YEAR_END, W.year[i] + 0.999); state.yearRate = 0;
          flyTo(W.incX[i], W.incY[i] - 30 / cellZoom(i, 200), cellZoom(i, 200), 1.2);
          const q = quoteOf(i);
          showCaption(`<div class="cap-year">${W.year[i]}</div>${q ? `<div class="cap-q">“${esc(short(q))}”</div>` : ''}<div class="cap-src">${esc(cellLabel(i))} · ${esc(bname(W.cl[i]))}</div><div class="cap-small" style="color:${AGC[a]}">a tour by ${AGN[a]}</div>`, true);
          await sleep(((state.fly ? state.fly.T : 0) + over) * 1000);
        }
        if (token === rest.tourToken) {
          rest.tourActive = false;
          hideCaption();
          state.yearTarget = YEAR_END; if (reduced) state.year = YEAR_END; else state.yearRate = 4;
        }
      })();
      return { said: `a tour of ${pick.length} records in ${T.name}, ${Wx.year[pick[0]]} to ${Wx.year[pick[pick.length - 1]]}` };
    },
  },
  time: {
    run: async (a, T, p, snap) => {
      if (p.sweep) { const [y0, y1] = [p.sweep[0] ?? FIRST_YEAR, p.sweep[1] ?? LAST_YEAR].map((y) => Math.min(LAST_YEAR, Math.round(y))); const over = clampNum(p.over ?? 8, 1, 60); snap.touchedTime = true; state.yearPinnedByAgent = false; state.year = y0; state.yearTarget = y1 + 0.999; state.yearRate = Math.abs(state.yearTarget - y0) / over; return { said: `swept the year scale from ${y0} to ${y1} over ${over} s` }; }
      if (p.year !== undefined) { snap.touchedTime = true; state.yearPinnedByAgent = true; const y = Math.min(LAST_YEAR, Math.round(+p.year)); state.year = state.yearTarget = y + 0.999; state.yearRate = 0; return { said: `set the year scale to ${y}` }; }
      return { refused: 'time needs a year or a sweep.' };
    },
  },
  keep: { run: async (a, T, p) => { const name = keepView(p.name, a); return { nonStack: true, said: `kept the view “${name}”` }; } },
  restore: { run: async (a, T, p) => { const ok = await restoreView(p.name, true); return ok ? { nonStack: true, said: `restored the kept view “${p.name}”` } : { refused: `No kept view is called “${p.name}”.` }; } },
};
const NO_TARGET = new Set(['keep', 'restore', 'time']);

// ---- the executor (each direct(list) call is grouped as one undoable batch)
async function direct(list, opts = {}) {
  if (!ready) throw new Error('the window is not glazed yet');
  if (!Array.isArray(list)) list = [list];
  const instant = !!opts.instant || reduced;
  const myToken = rest.opToken;
  const batchBeforeView = captureViewState();
  const isFirstBatch = rest.stack.length === 1 && !rest.base.view;
  const batchSnap = cloneSnap(rest.cur);
  batchSnap.beforeView = batchBeforeView;
  batchSnap.batchId = ++rest.batchSeq;

  let preEasedLight = false;
  // if a multi-step list combines re-leading with lighting, begin easing the hour/weather immediately so light is already moving at 150–450 ms
  if (!instant) {
    const ld = list.find((x) => x && agentOf(x.agent) && String(x.verb || '').toLowerCase() === 'light' && x.params);
    if (ld) {
      if (ld.params.hour !== undefined) { arr.hourGoal = ((+ld.params.hour % 24) + 24) % 24; preEasedLight = true; }
      if (ld.params.weather !== undefined && WEATHER_PRESETS[String(ld.params.weather).toLowerCase()]) {
        const wn = String(ld.params.weather).toLowerCase();
        arr.weatherGoal = weatherVec(wn, ld.params.lamp);
        arr.craftGoal = craftVec(wn);
        preEasedLight = true;
      }
    }
  }
  const out = [];
  const batchEntries = [];
  let batchChanged = false;
  let lightApplied = false;
  let worldFlushed = false;
  for (const d of list) {
    if (myToken !== rest.opToken) break;
    const vname = String((d && d.verb) || '').toLowerCase().trim();
    if (batchChanged && (vname === 'frame' || vname === 'tour') && batchSnap.W !== W) {
      await applySnap(batchSnap, { ...opts, opToken: myToken });
      worldFlushed = true;
      if (myToken !== rest.opToken) break;
    }
    const { json, entry, stackChange } = await runOne(d || {}, { ...opts, batchSnap, opToken: myToken });
    out.push(json);
    if (stackChange) {
      batchChanged = true;
      batchEntries.push(entry);
      if (json.verb === 'light') lightApplied = true;
    }
  }
  if (myToken === rest.opToken) {
    if (batchChanged) {
      if (isFirstBatch) {
        rest.base.view = batchBeforeView;
        rest.baseHour = batchBeforeView.hour;
        rest.baseFixed = batchBeforeView.hourFixed;
        rest.baseWeather = batchBeforeView.weather;
      }
      rest.stack.push(batchSnap);
      rest.cur = batchSnap;
      const snapIdx = rest.stack.length - 1;
      for (const e of batchEntries) e.snapIndex = snapIdx;
      await applySnap(rest.cur, { ...opts, opToken: myToken });
      renderRecord(); paintPlaque();
    } else if (preEasedLight && !lightApplied) {
      arr.hourGoal = (rest.cur.hour !== null && rest.cur.hour !== undefined) ? rest.cur.hour : rest.baseHour;
      const wPrev = rest.cur.weather || rest.baseWeather || 'clear';
      arr.weatherGoal = weatherVec(wPrev, rest.cur.lamp);
      arr.craftGoal = craftVec(wPrev);
    }
    if (rest.open && !PARAM.hosted && out.some((r) => r.result === 'done')) {
      rest.recordCollapseAt = performance.now() + 4800;
    }
  }
  void worldFlushed;
  return out;
}
async function runOne(d, opts) {
  const a = agentOf(d.agent), verb = String(d.verb || '').toLowerCase().trim();
  const entry = { agent: a, agentKey: d.agent || '', verb, target: d.target || null, params: d.params || {}, reason: d.reason || '', at: new Date().toISOString(), via: opts.via || 'console' };
  if (!a) return { json: record(entry, { refused: `No agent called “${d.agent}” works on this window. The hands are claude-code, codex and antigravity.` }), entry, stackChange: false };
  if (rest.untouched) setUntouched(false);
  const V = VERBS[verb];
  if (!V) return { json: record(entry, { refused: REFUSE[verb] || `There is no verb “${verb}” here. The verbs are ${Object.keys(VERBS).join(', ')}.` }), entry, stackChange: false };
  let T = { cells: [], mask: new Uint8Array(W.N), blooms: new Set(), home: new Set(), cell: -1, name: '' };
  if (!NO_TARGET.has(verb) || d.target) { T = resolveTarget(d.target); if (T.error) return { json: record(entry, { refused: T.error }), entry, stackChange: false }; }
  const myToken = opts.opToken !== undefined ? opts.opToken : rest.opToken;
  const snap = opts.batchSnap || cloneSnap(rest.cur);
  rest.busy = { agent: a, text: V.busy ? V.busy(a, T) : '' }; if (V.busy) { paintPlaque(); renderRecord(); }
  let res;
  try { res = await V.run(a, T, entry.params, snap, entry, opts); } catch (e) { console.error(e); rest.releading = null; res = { refused: 'It went wrong in the workshop: ' + e.message }; }
  rest.busy = null; rest.releading = null;
  if (myToken !== rest.opToken) return { json: record(entry, { refused: 'Cancelled.' }), entry, stackChange: false };
  if (res.refused) return { json: record(entry, res), entry, stackChange: false };
  const stackChange = !res.nonStack;
  return { json: record(entry, res), entry, stackChange };
}
function record(entry, res) {
  entry.n = rest.log.length + 1; entry.said = res.said || ''; entry.refused = res.refused || null; entry.camera = !!res.nonStack; entry.changes = res.changes || null;
  rest.log.push(entry);
  if (entry.refused) flash(`${AGN[entry.agent] || 'Agent'} ${entry.verb || ''} refused: ${entry.refused}`, 4.5);
  renderRecord(); paintPlaque();
  return entryJSON(entry);
}
function ownerEntry(verb, said) { rest.log.push({ n: rest.log.length + 1, agent: 0, agentKey: 'owner', verb, said, at: new Date().toISOString(), via: 'owner', target: null, params: {} }); renderRecord(); }
function entryJSON(e) { return { n: e.n, agent: e.agentKey || AGK[e.agent], verb: e.verb, target: e.target, params: e.params, reason: e.reason || undefined, result: e.agent === 0 ? 'owner' : e.refused ? 'refused' : e.undone ? 'stepped back' : 'done', said: e.refused || e.said, at: e.at, via: e.via }; }
function restoreExactBase() {
  const bv = rest.base.view;
  if (bv) {
    rest.baseHour = bv.hour;
    rest.baseFixed = bv.hourFixed;
    rest.baseWeather = bv.weather;
  }
  paint(rest.base, { instant: true });
  if (bv) {
    restoreViewState(bv, { restoreCamera: true, restoreSelection: true, restoreTime: true });
    arr.hourCur = arr.hourGoal = state.hour = bv.hour;
    state.hourFixed = bv.hourFixed;
    const wv = bv.weatherVec ? bv.weatherVec.slice() : weatherVec(bv.weather);
    arr.weatherCur = wv.slice();
    arr.weatherGoal = wv.slice();
    const cv = bv.craftVec ? bv.craftVec.slice() : craftVec(bv.weather);
    arr.craftCur = cv.slice();
    arr.craftGoal = cv.slice();
    arr.spotOn = arr.spotGoal = 0;
    arr.spotCur = [0, 0, 0];
    arr.spotGoalPos = [0, 0, 0];
    rest.base.view = null;
  } else {
    arr.spotOn = arr.spotGoal = 0;
    arr.spotCur = [0, 0, 0];
    arr.spotGoalPos = [0, 0, 0];
    state.yearPinnedByAgent = false;
    state.year = state.yearTarget = YEAR_END;
    state.yearRate = 0;
  }
}
function stepBack() {
  if (rest.stack.length <= 1) { flash('Nothing to step back over: the window is as the glazier made it.', 3); return false; }
  rest.opToken++;
  rest.releading = null;
  rest.tourToken++;
  if (rest.tourActive) { rest.tourActive = false; hideCaption(); }
  const k = rest.stack.length - 1;
  const popped = rest.stack.pop();
  rest.cur = rest.stack[rest.stack.length - 1];
  const undoneEntries = rest.log.filter((x) => x.snapIndex === k && !x.undone);
  for (const e of undoneEntries) e.undone = true;
  const firstE = undoneEntries[0];
  const desc = undoneEntries.length > 1
    ? `${AGN[firstE.agent]}’s request (${undoneEntries.length} steps)`
    : firstE ? `#${firstE.n} (${AGN[firstE.agent]} — ${firstE.verb})` : 'last request';
  ownerEntry('step back', `stepped back over ${desc}`);
  if (rest.untouched) rest.untouched = false;
  if (rest.stack.length === 1) {
    restoreExactBase();
  } else {
    paint(rest.cur, { instant: true });
    if (popped && popped.beforeView) {
      restoreViewState(popped.beforeView, { restoreCamera: true, restoreSelection: true, restoreTime: true });
    }
  }
  renderRecord(); paintPlaque();
  return true;
}
function revertAll() {
  rest.opToken++;
  rest.lastRevertAt = performance.now();
  rest.releading = null;
  rest.tourToken++;
  if (rest.tourActive) { rest.tourActive = false; hideCaption(); }
  for (const e of rest.log) if (e.snapIndex) e.undone = true;
  rest.stack = [rest.base]; rest.cur = rest.base; rest.untouched = false;
  ownerEntry('revert all', 'reverted every restoration: the window is as the glazier made it (the record is kept)');
  restoreExactBase();
  renderRecord(); paintPlaque();
  return true;
}

// ---- kept views (this browser)
const VIEWS_KEY = 'cloisonne.views.v3';
function listViews() { try { return JSON.parse(localStorage.getItem(VIEWS_KEY) || '[]'); } catch (e) { return []; } }
function keepView(name, a = 0) {
  const live = rest.log.filter((e) => e.snapIndex && !e.undone).map((e) => ({ agent: e.agentKey || AGK[e.agent], verb: e.verb, target: e.target, params: e.params, reason: e.reason }));
  const hands = [...new Set(live.map((d) => AGN[agentOf(d.agent)]))];
  name = String(name || `${hands.length ? hands.join(' and ') + '’s' : 'The glazier’s'} window, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${fmtHour(nowHour())}`);
  const views = listViews().filter((v) => v.name !== name);
  views.push({ name, by: AGK[a], at: new Date().toISOString(), directives: live, camera: [state.cx, state.cy, state.zoom / fitZoom], hour: state.hour });
  try { localStorage.setItem(VIEWS_KEY, JSON.stringify(views.slice(-24))); } catch (e) { /* private mode: kept for this session only */ }
  if (!a) ownerEntry('keep', `kept the view “${name}” (${live.length} step${live.length === 1 ? '' : 's'})`);
  flash(`Kept as a view: “${name}”.`, 3);
  renderRecord();
  return name;
}
async function restoreView(name, fromAgent) {
  const v = listViews().find((x) => x.name === name); if (!v) return false;
  if (!fromAgent) ownerEntry('restore', `restored the kept view “${name}”`);
  if (!rest.base.view) rest.base.view = captureViewState();
  rest.stack = [rest.base]; rest.cur = rest.base; for (const e of rest.log) if (e.snapIndex) e.undone = true;
  await applySnap(rest.base, { instant: true });
  await direct(v.directives, { via: `kept view “${name}”` });
  setView(v.camera[0], v.camera[1], v.camera[2] * fitZoom);
  return true;
}

// ---- requests: generated from the data, for whatever is held or in view, in three hands
function reqTarget(forProposal = false) {
  if (state.selected >= 0) { const i = state.selected; return { cell: i, bloom: W.cl[i], name: `“${short(cellLabel(i), 48)}”`, t: { record: W.g.nodes[i].id }, rel: { relatedTo: W.g.nodes[i].id } }; }
  if (forProposal && state.ambient && amb.act) {
    const i = amb.act.kind === 'record' ? amb.act.cell : (amb.act.kind === 'seam' && amb.pair ? amb.pair[0] : -1);
    if (i >= 0 && i < W.N) return { cell: i, bloom: W.cl[i], name: `“${short(cellLabel(i), 48)}”`, t: { record: W.g.nodes[i].id }, rel: { relatedTo: W.g.nodes[i].id } };
  }
  const c = nearestBloom(state.cx, state.cy);
  if (c < 0 || !W.N) return { cell: -1, bloom: -1, name: 'this window', t: { all: true }, rel: { all: true }, isBloom: true };
  const i = W.motifNode[c];
  return { cell: i, bloom: c, name: bname(c), t: { motif: bname(c) }, rel: { relatedTo: W.g.nodes[i].id }, isBloom: true };
}
function requestsFor(R0) {
  if (R0.bloom < 0 || R0.cell < 0) return [];
  const B = bname(R0.bloom), gloss = (W.motifOf[R0.bloom] || {}).gloss || '';
  const T0 = resolveTarget(R0.t), sc = relScore(T0);
  const top = (k) => topBlooms(sc, k);
  const cnt = (cs) => cs.map((c) => `${bname(c)} ${fmt(sc[c])}`).join(', ');
  const q = quoteOf(R0.cell) || gloss;
  const deg = W.deg[R0.cell];
  const nbBlooms = new Map(); for (const [j] of neighbours(R0.cell)) nbBlooms.set(W.cl[j], (nbBlooms.get(W.cl[j]) || 0) + 1);
  const kinds = new Map(); for (const [, e] of neighbours(R0.cell)) kinds.set(KIND_NAMES[W.ek[e]], (kinds.get(KIND_NAMES[W.ek[e]]) || 0) + 1);
  const D = (a, verb, target, params, reason) => ({ agent: AGK[a], verb, target, params, reason });
  const reals = rest.bloomCells[R0.bloom].filter((i) => W.real[i]);
  const ysrc = reals.length ? reals : rest.bloomCells[R0.bloom]; let y0 = 9999, y1 = 0; for (const i of ysrc) { y0 = Math.min(y0, W.year[i]); y1 = Math.max(y1, W.year[i]); }
  return [
    { id: 'gather', label: `Gather what belongs with ${R0.name}`, plan: (a) => {
      if (a === 1) { const t3 = top(3); return [D(a, 'gather', R0.t, { count: 3, strength: 0.28 }, `Draws ${listNames(t3)} toward ${R0.name} (${cnt(t3)}).`), D(a, 'light', { motifs: [R0.bloom, ...t3].map(bname) }, { hour: 17.4, weather: 'shafts', dim: 0.62 }, 'Cathedral afternoon sun-shafts over the gathered blooms, the rest in quiet shade.'), D(a, 'inlay', { motifs: [R0.bloom, ...t3].map(bname) }, { name: `${B} and the company it keeps` }, 'Outlines the gathered blooms.')]; }
      if (a === 2) { const t4 = top(4); return [D(a, 'order', R0.t, { by: 'relations' }, `Ranks all blooms by relations with ${R0.name}.`), D(a, 'light', { motifs: [R0.bloom, ...t4].map(bname) }, { hour: 10.6, weather: 'rain', dim: 0.58 }, 'Rain-washed north skylight across the ranked glass.'), D(a, 'inlay', { motifs: [R0.bloom, ...t4].map(bname) }, { name: `${B} and its four closest blooms` }, 'Marks the top five blooms by shared relations.')]; }
      const t7 = top(7); return [D(a, 'gather', R0.t, { count: 7, strength: 0.6 }, `Pulls in the ${t7.length} blooms most related to ${R0.name}.`), D(a, 'fold', { motifs: [R0.bloom, ...t7].map(bname) }, { rest: true }, 'Folds unrelated blooms behind twilight plating.'), D(a, 'light', R0.t, { hour: 23.0, weather: 'nightlamp', dim: 0.72 }, 'Night window lit by room lamp and one lantern.'), D(a, 'inlay', { motifs: [R0.bloom, ...t7].map(bname) }, { name: `Everything ${B} reaches` }, '')];
    } },
    { id: 'light', label: `Light ${R0.name}`, plan: (a) => {
      if (a === 1) return [D(a, 'light', R0.rel, { hour: 17.4, weather: 'shafts', dim: 0.64 }, `Cathedral shafts and lantern behind ${R0.name} and its ${deg} relation${deg === 1 ? '' : 's'}.`), D(a, 'frame', R0.rel, {}, '')];
      if (a === 2) return [D(a, 'light', R0.t, { hour: 12.2, weather: 'clerestory', dim: 0.28 }, `Sunlit clerestory crown glass on ${R0.name} (${R0.isBloom ? fmt(rest.bloomCells[R0.bloom].length) + ' panes' : '1 pane'}).`), D(a, 'frame', R0.t, {}, '')];
      return [D(a, 'light', R0.t, { hour: 21.4, weather: 'kiln', dim: 0.36 }, `Annealing kiln hearth and forged cloisons around ${R0.name}.`), D(a, 'frame', R0.t, {}, '')];
    } },
    { id: 'craft', label: `Set the whole window’s glass & light`, plan: (a) => {
      if (a === 1) return [D(a, 'light', { all: true }, { hour: 17.4, weather: 'shafts' }, 'Diagonal cathedral afternoon sun-shafts across the full window.')];
      if (a === 2) return [D(a, 'light', { all: true }, { hour: 12.2, weather: 'clerestory' }, 'Sunlit frosted crown-glass quarries, silhouetted lead armature, and prismatic bevel caustics.')];
      return [D(a, 'light', { all: true }, { hour: 21.4, weather: 'kiln' }, 'Annealing kiln firing: radiant hearth embers, molten crazed glaze, and forged glowing cloisons.')];
    } },
    { id: 'figure', label: `Draw the figure of ${R0.isBloom ? 'the motif ' + B : R0.name}`, plan: (a) => {
      const L = short(cellLabel(R0.cell), 40);
      if (a === 1) return [D(a, 'inlay', R0.rel, { name: `${L} and what it touches` }, `Outlines ${L} and its ${deg} relation${deg === 1 ? '' : 's'}.`), ...(q ? [D(a, 'annotate', { record: W.g.nodes[R0.cell].id }, { text: `“${short(q, 120)}”` }, 'Sets a note beside it.')] : []), D(a, 'light', { all: true }, { hour: 17.4, weather: 'shafts' }, 'Afternoon shafts across the figure.'), D(a, 'frame', R0.rel, {}, '')];
      if (a === 2) return [D(a, 'inlay', R0.rel, { name: `${L} across ${nbBlooms.size} bloom${nbBlooms.size === 1 ? '' : 's'}` }, `Marks ${L} and its ${deg} relation${deg === 1 ? '' : 's'} across ${nbBlooms.size} bloom${nbBlooms.size === 1 ? '' : 's'}.`), D(a, 'annotate', { record: W.g.nodes[R0.cell].id }, { text: [...kinds].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(' · ') }, 'Counts relations by kind.'), D(a, 'light', { all: true }, { hour: 11.0, weather: 'overcast' }, 'Even north light.'), D(a, 'frame', R0.rel, {}, '')];
      return [D(a, 'inlay', R0.rel, { name: `The reach of ${L}` }, ''), D(a, 'fold', R0.rel, { rest: true }, 'Folds away everything outside the figure.'), D(a, 'light', R0.rel, { hour: 23.0, weather: 'nightlamp', dim: 0.65 }, ''), D(a, 'frame', R0.rel, {}, '')];
    } },
    { id: 'years', label: `Show me the years of ${B}`, plan: (a) => {
      if (a === 1) return [D(a, 'light', { all: true }, { hour: 17.4, weather: 'shafts' }, ''), D(a, 'tour', { motif: B }, { count: 4, over: 5 }, `Tours four records in ${B} from ${y0} to ${y1}.`)];
      if (a === 2) return [D(a, 'refire', { all: true }, { palette: 'year' }, 'Colours every pane by year of entry.'), D(a, 'light', { all: true }, { hour: 11.2, weather: 'overcast' }, 'Even north skylight for reading the year ramp.'), D(a, 'frame', { motif: B }, {}, '')];
      return [D(a, 'light', { motif: B }, { hour: 23.0, weather: 'nightlamp', dim: 0.72 }, ''), D(a, 'frame', { motif: B }, {}, ''), D(a, 'time', null, { sweep: [y0, y1], over: 9 }, `Sweeps ${B} from ${y0} to ${y1}.`)];
    } },
    { id: 'quiet', label: `Make the window quieter around ${B}`, plan: (a) => {
      if (a === 1) return [D(a, 'refire', { all: true }, { palette: 'quiet', except: { motif: B } }, `Mutes surrounding blooms in morning mist so ${B} rests clearly in view.`), D(a, 'light', { motif: B }, { hour: 7.4, weather: 'mist', dim: 0.35 }, 'Soft rose dawn mist behind the glass.')];
      if (a === 2) { const t2 = top(2); return [D(a, 'refire', { all: true }, { palette: 'grisaille', except: { motifs: [R0.bloom, ...t2].map(bname) } }, `Silvers unrelated blooms into architectural grisaille, keeping ${B} and its ${t2.length} closest blooms (${cnt(t2)}) in full glass.`), D(a, 'light', { all: true }, { hour: 11.2, weather: 'overcast' }, 'Calm, diffused north overcast light.')]; }
      return [D(a, 'fold', { motif: B }, { rest: true }, `Plates every other bloom into twilight hush so ${B} stands alone.`), D(a, 'light', { motif: B }, { hour: 23.0, weather: 'nightlamp', dim: 0.62 }, 'Night window with one lantern behind the subject.')];
    } },
    { id: 'keep', label: 'Keep this arrangement as a view', plan: (a) => [D(a, 'keep', null, { name: `${AGN[a]}’s ${B}` }, 'Saves this arrangement.')] },
  ];
}
async function ask(id, a, useLocked = false) {
  const target = (useLocked && rest.lockedTarget) ? rest.lockedTarget : reqTarget();
  const req = requestsFor(target).find((r) => r.id === id); if (!req) return null;
  rest.asking = true; renderRecord();
  try { return await direct(req.plan(a), { via: `asked: ${req.label}` }); } finally { rest.asking = false; renderRecord(); }
}

// ---- unasked initiative: chosen from what is in view, never a silent change
function chooseProposalForView(R0, reqs, forcedAgent = 0) {
  const zf = state.zoom / fitZoom;
  const actKind = state.ambient && amb.act ? amb.act.kind : null;
  const inView = new Set(inViewBlooms());
  const T0 = resolveTarget(R0.t), sc = relScore(T0);
  const top3 = topBlooms(sc, 3);
  const offscreenPartners = top3.filter((c) => !inView.has(bname(c))).length;
  const hasEnc = (enc) => rest.cur && rest.cur.notes.some((n) => n.enc === enc);
  const nbBlooms = new Set(); for (const [j] of neighbours(R0.cell)) nbBlooms.add(W.cl[j]);
  const reals = rest.bloomCells[R0.bloom].filter((i) => W.real[i]);
  const ysrc = reals.length ? reals : rest.bloomCells[R0.bloom];
  let y0 = 9999, y1 = 0; for (const i of ysrc) { y0 = Math.min(y0, W.year[i]); y1 = Math.max(y1, W.year[i]); }
  const scores = { gather: 10, light: 10, figure: 10, years: 10, quiet: 10 };
  if (actKind === 'relight') {
    scores.years += 35;
    scores.quiet += 12;
  } else if (!R0.isBloom) {
    // focused on a specific record (selected, actRecord, or actSeam)
    scores.figure += 24 + Math.min(14, nbBlooms.size * 3);
    scores.light += (actKind === 'seam' ? 30 : 20) + (hasEnc('light') ? -15 : 8);
    scores.gather += offscreenPartners > 0 ? 12 : 2;
    scores.quiet -= 6;
  } else if (zf >= 1.45 || actKind === 'bloom') {
    // framed on a bloom: propose gathering around it when strong partners sit off-screen or far away
    scores.gather += (hasEnc('nearness') ? -12 : 26) + offscreenPartners * 10;
    scores.quiet += (inView.size >= 5 && !hasEnc('colour')) ? 18 : 6;
    scores.years += (y1 - y0 >= 8) ? 16 : 6;
    scores.light += hasEnc('light') ? -10 : 12;
  } else {
    // far overview of the whole window
    scores.gather += hasEnc('nearness') ? -10 : 22;
    scores.quiet += hasEnc('colour') ? -12 : 20;
    scores.years += 12;
  }
  for (const prev of rest.recentProposalIds) if (scores[prev] !== undefined) scores[prev] -= 40;
  let best = reqs[0], bestS = -Infinity;
  for (const r of reqs) { const s = scores[r.id] ?? 0; if (s > bestS) { bestS = s; best = r; } }
  let a = forcedAgent;
  if (!a) {
    const pref = { gather: [1, 3, 2], light: [3, 1, 2], figure: [1, 2, 3], years: [2, 1, 3], quiet: [1, 2, 3] }[best.id] || [1, 2, 3];
    a = pref.find((k) => k !== rest.lastProposalAgent) || pref[0];
  }
  return { req: best, agent: a };
}
function propose(a, id) {
  if (rest.proposal) return null;
  const R0 = reqTarget(true); const reqs = requestsFor(R0).filter((r) => r.id !== 'keep');
  let req = id ? reqs.find((r) => r.id === id) : null;
  if (!req) { const pick = chooseProposalForView(R0, reqs, a || 0); req = pick.req; a = pick.agent; }
  if (!a) a = 1;
  rest.proposals++;
  rest.lastProposalAgent = a;
  rest.recentProposalIds = [req.id, ...rest.recentProposalIds.filter((x) => x !== req.id)].slice(0, 2);
  const plan = req.plan(a);
  rest.proposal = { agent: a, req, plan, at: performance.now() };
  const el = $('#proposal');
  const why = plan.map((d) => d.reason).filter(Boolean)[0] || '';
  el.innerHTML = `<div class="ph" style="color:${AGC[a]}">${foilChip(a)}${AGN[a]} proposes</div><div class="pt">${esc(req.label)}</div>${why ? `<div class="pr">${esc(why)}</div>` : ''}<div class="pb"><button data-k="keep">Keep</button><button data-k="dismiss">Dismiss</button></div>`;
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
  el.querySelector('[data-k=keep]').onclick = () => answerProposal(true);
  el.querySelector('[data-k=dismiss]').onclick = () => answerProposal(false);
  return { agent: AGK[a], label: req.label, directives: plan };
}
function answerProposal(keep) {
  const p = rest.proposal; if (!p) return; rest.proposal = null;
  const el = $('#proposal'); el.classList.remove('on'); setTimeout(() => { if (!rest.proposal) el.hidden = true; }, reduced ? 0 : 600);
  if (keep) direct(p.plan, { via: `proposal kept: ${p.req.label}` });
  else ownerEntry('dismiss', `dismissed ${AGN[p.agent]}’s proposal: ${p.req.label}`);
}
function updateProposals(now) {
  if (!state.ambient || rest.busy || rest.proposal) return;
  if (!rest.nextProposal) rest.nextProposal = now + 22000;
  if (now < rest.nextProposal) return;
  rest.nextProposal = now + 50000;
  propose(0);
}

// ---- what the agent is given: a live, compact description
function inViewBlooms() { const [x0, y1] = toWorld(FRAME.side, FRAME.top), [x1, y0] = toWorld(state.W - FRAME.side, state.H - FRAME.bottom); const out = []; for (let c = 0; c < W.C; c++) if (W.cx[c] + W.clR[c] > x0 && W.cx[c] - W.clR[c] < x1 && W.cy[c] + W.clR[c] > y0 && W.cy[c] - W.clR[c] < y1) out.push(bname(c)); return out; }
function context() {
  const zf = state.zoom / fitZoom, L = [];
  L.push(`Cloisonné · Alexandria: ${fmt(W.N)} records (${fmt(W.g.stats.real)} real, with text) in ${W.C} blooms, ${fmt(W.E)} relations.`);
  L.push('encodings: pane area = relations^0.72 · place = bloom and lot · colour family = work · glass texture = maker · gold seam = a real relation · pearl = real text');
  L.push(`light: ${fmtHour(state.hour)} (${hourName(state.hour)}) · year scale: ${state.year >= YEAR_END - 0.01 ? 'now' : Math.floor(state.year)} · decoration ${state.decorTarget ? 'on' : 'off'}${rest.untouched ? ' · showing the untouched window' : ''}`);
  L.push(`view: ×${zf.toFixed(2)} (${zf < 1.6 ? 'far' : zf < 9 ? 'middle' : 'near'})${W.C ? `, centred on ${bname(nearestBloom(state.cx, state.cy))}; in view: ${inViewBlooms().join(', ')}` : ' · empty archive'}`);
  if (state.selected >= 0) { const i = state.selected; L.push(`held: “${cellLabel(i)}” · ${realTypeName(i)} · ${PROV_LONG[W.prov[i]]} · ${realYearLabel(i) || W.year[i]} · ${bname(W.cl[i])} · ${W.deg[i]} relations · id ${W.g.nodes[i].id}`); }
  else L.push('held: nothing');
  L.push('blooms (name · panes · real · year · most related blooms by relation count):');
  const order = Array.from({ length: W.C }, (_, c) => c).sort((x, y) => W.g.clusters[y].size - W.g.clusters[x].size);
  for (const c of order) {
    const sc = new Float64Array(W.C); for (const r of W.bloomAgg) { if (r.a === c) sc[r.b] += r.n; else if (r.b === c) sc[r.a] += r.n; }
    const t = topBlooms(sc, 3);
    L.push(`  ${bname(c)} · ${fmt(W.g.clusters[c].size)} · ${rest.bloomCells[c].filter((i) => W.real[i]).length} · ${W.bloomSince[c] || '—'} · ${t.map((b) => `${bname(b)} ${sc[b]}`).join(', ')}`);
  }
  const live = rest.log.filter((e) => e.snapIndex && !e.undone);
  L.push(`arrangement: ${live.length ? live.map((e) => `${AGN[e.agent]} ${e.verb}`).join(' → ') : 'none; the window is as the glazier made it'}`);
  for (const n of rest.cur.notes) L.push(`  changed: ${n.short}`);
  L.push('verbs: gather, order, fold, refire (quiet | grisaille | year | provenance), light (hour, weather: clear|shafts|rain|overcast|mist|nightlamp|kiln|clerestory, lamp, lantern), inlay, annotate, frame, tour, time, keep, restore · refused: promote/resize, relate/link, delete/remove, move');
  return L.join('\n');
}

// ---- the plaque on the stone: one line naming the hand (it survives a still)
function paintPlaque() {
  const el = $('#plaque'); if (!el || !rest.cur) return;
  if (rest.busy && rest.busy.text) { el.className = 'on'; el.innerHTML = `${foilChip(rest.busy.agent)}${esc(rest.busy.text)}`; return; }
  if (rest.untouched) { el.className = 'on untouched'; el.innerHTML = '<b>As it was</b> · <b>O</b> return'; return; }
  const hands = new Set();
  for (let i = 0; i < rest.cur.agent.length; i++) { const a = rest.cur.agent[i]; if (a) hands.add(a); }
  for (const f of rest.cur.figures) hands.add(f.agent);
  for (const n of rest.cur.notes) hands.add(n.agent);
  for (const w of rest.cur.whole) hands.add(w.agent);
  if (!hands.size) { el.className = ''; el.innerHTML = ''; return; }
  const who = [...hands].sort().map((a) => {
    const ww = rest.cur.whole.filter((w) => w.agent === a).map((w) => w.kind);
    const uniq = [...new Set(ww)];
    const tag = uniq.length ? ` <span>(${uniq.map((k) => k === 'refired' || k === 'reordered' ? 'whole window ' + k : k).join(' & ')})</span>` : '';
    return `${foilChip(a)}<b class="a${a}c">${AGN[a]}</b>${tag}`;
  }).join(' · ');
  el.className = 'on'; el.innerHTML = `Restored by ${who} · <b>R</b> record · <b>O</b> as it was`;
}

// ---- the conservation record
function toggleRecord(on) {
  if (PARAM.hosted) return;
  const wasOpen = rest.open;
  rest.open = on === undefined ? !rest.open : !!on;
  if (rest.open) { rest.lockedTarget = reqTarget(); rest.recordCollapseAt = 0; }
  else { rest.lockedTarget = null; rest.recordCollapseAt = 0; if (wasOpen) rest.recordClosedAt = performance.now(); }
  $('#record').hidden = !rest.open;
  if (rest.open && state.legend) toggleLegend(false);
  renderRecord();
}
function renderRecord() {
  const el = $('#record'); if (!el || !rest.open || !rest.cur) return;
  const R0 = rest.lockedTarget || reqTarget(); const a = rest.who;
  const busy = !!rest.busy || rest.asking;
  const items = rest.log.map((e) => {
    if (e.agent === 0) return `<li class="owner">${esc(e.said)}</li>`;
    const cls = e.refused ? 'refused' : e.undone ? 'undone' : '';
    return `<li class="${cls}"><span class="ag a${e.agent}c">${AGN[e.agent] || esc(e.agentKey) || '?'}</span> <span class="v">${esc(e.verb)}</span> — ${esc(e.refused ? 'refused. ' + e.refused : e.said)}${e.undone ? ' <i>(stepped back)</i>' : ''}${e.reason ? `<span class="rs">${esc(e.reason)}</span>` : ''}</li>`;
  }).join('');
  const views = listViews();
  el.innerHTML = `<h3>Conservation record</h3><div class="sub">Restorations in order; nothing is deleted.</div>
    <h4>Ask an agent — about ${esc(R0.name)}</h4>
    <div class="who">${[1, 2, 3].map((k) => `<button class="a${k} ${k === a ? 'on' : ''}" data-a="${k}">${foilChip(k)}${AGN[k]}</button>`).join('')}</div>
    <div class="temper">${TEMPER[a]}</div>
    <div class="reqs">${requestsFor(R0).map((r) => `<button data-r="${r.id}" ${busy ? 'disabled' : ''}>${esc(r.label)}</button>`).join('')}</div>
    <h4>Record</h4>${items ? `<ol>${items}</ol>` : '<div class="empty">No agent has touched the window.</div>'}
    <div class="acts"><button data-x="back">Step back</button><button data-x="keep">Keep as a view</button><button data-x="revert">Revert all</button><button data-x="orig">${rest.untouched ? 'Back to the restoration' : 'As it was (O)'}</button><button data-x="json">${rest.showJSON ? 'Hide JSON' : 'JSON'}</button></div>
    ${rest.showJSON ? `<pre>${esc(JSON.stringify(rest.log.map(entryJSON), null, 1))}</pre>` : ''}
    ${views.length ? `<details><summary>Kept views (${views.length})</summary><div class="reqs">${views.map((v, k) => `<button data-v="${k}">${esc(v.name)}</button>`).join('')}</div></details>` : ''}
    <details ${rest.ctxOpen ? 'open' : ''} id="ctx"><summary>What the agent is given</summary><pre>${esc(context())}</pre></details>`;
  el.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => { rest.recordCollapseAt = 0; rest.who = +b.dataset.a; renderRecord(); }));
  el.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => ask(b.dataset.r, rest.who, true)));
  el.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => restoreView(views[+b.dataset.v].name)));
  el.querySelector('#ctx').addEventListener('toggle', (e) => { rest.recordCollapseAt = 0; rest.ctxOpen = e.target.open; });
  el.querySelectorAll('[data-x]').forEach((b) => (b.onclick = () => {
    rest.recordCollapseAt = 0;
    const x = b.dataset.x;
    if (x === 'back') stepBack(); else if (x === 'keep') keepView(); else if (x === 'revert') revertAll(); else if (x === 'orig') setUntouched(!rest.untouched); else if (x === 'json') { rest.showJSON = !rest.showJSON; renderRecord(); }
  }));
}

// ---- inlaid figures: exact boundary loops hugging the target panes (never enclosing unrelated regions)
function simplifyClosed(pts, eps) {
  const n = pts.length;
  if (n <= 6 || eps <= 0) return pts;
  // find two furthest vertices to split the closed ring into two chains for Douglas-Peucker
  let ia = 0, ib = Math.floor(n / 2), bestD = -1;
  for (let i = 0; i < n; i++) {
    const j = (i + Math.floor(n / 2)) % n;
    const d = (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2;
    if (d > bestD) { bestD = d; ia = i; ib = j; }
  }
  const dp = (arr) => {
    if (arr.length <= 2) return arr;
    const a = arr[0], b = arr[arr.length - 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    let maxD = -1, idx = 0;
    for (let k = 1; k < arr.length - 1; k++) {
      const d = Math.abs(dy * (arr[k][0] - a[0]) - dx * (arr[k][1] - a[1])) / len;
      if (d > maxD) { maxD = d; idx = k; }
    }
    if (maxD > eps) { const l = dp(arr.slice(0, idx + 1)), r = dp(arr.slice(idx)); return l.slice(0, -1).concat(r); }
    return [a, b];
  };
  const chain = (s, e) => { const out = []; for (let k = s; ; k = (k + 1) % n) { out.push(pts[k]); if (k === e) break; } return out; };
  const c1 = dp(chain(ia, ib)), c2 = dp(chain(ib, ia));
  const out = c1.slice(0, -1).concat(c2.slice(0, -1));
  return out.length >= 4 ? out : pts;
}
function insetPoly(P, dist) {
  const n = P.length; if (n < 3) return P;
  const out = new Array(n);
  for (let k = 0; k < n; k++) {
    const a = P[(k + n - 1) % n], b = P[k], c = P[(k + 1) % n];
    const e1x = b[0] - a[0], e1y = b[1] - a[1], l1 = Math.hypot(e1x, e1y) || 1;
    const e2x = c[0] - b[0], e2y = c[1] - b[1], l2 = Math.hypot(e2x, e2y) || 1;
    // right-hand normal in screen space points into the enclosed region (for both outer CW and hole CCW screen loops)
    const n1x = -e1y / l1, n1y = e1x / l1;
    const n2x = -e2y / l2, n2y = e2x / l2;
    const mx = n1x + n2x, my = n1y + n2y, ml = Math.hypot(mx, my);
    if (ml < 1e-4) { out[k] = [b[0] + n2x * dist, b[1] + n2y * dist]; continue; }
    const ux = mx / ml, uy = my / ml;
    const denom = Math.max(0.55, ux * n2x + uy * n2y);
    const s = Math.min(dist / denom, dist * 1.8);
    out[k] = [b[0] + ux * s, b[1] + uy * s];
  }
  return out;
}
function figGeom(f) {
  if (f._W === W) return f;
  const mask = new Uint8Array(W.N);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of f.cells) {
    if (i < 0 || i >= W.N) continue;
    mask[i] = 1;
    const r = W.incR[i] + W.meanR * 0.2, x = W.incX[i], y = W.incY[i];
    if (x - r < x0) x0 = x - r; if (x + r > x1) x1 = x + r;
    if (y - r < y0) y0 = y - r; if (y + r > y1) y1 = y + r;
  }
  const adjOut = new Map();
  const hasFlat = !!(W.cvOff && W.cvData && W.cvNb);
  for (const i of f.cells) {
    if (i < 0 || i >= W.N) continue;
    if (hasFlat) {
      const k0 = W.cvOff[i], k1 = W.cvOff[i + 1], m = k1 - k0;
      for (let k = 0; k < m; k++) {
        const nb = W.cvNb[k0 + k];
        if (nb >= 0 && nb < W.N && mask[nb]) continue;
        const a = W.cvData[k0 + k], b = W.cvData[k0 + ((k + 1) % m)];
        if (a === b) continue;
        let list = adjOut.get(a);
        if (!list) adjOut.set(a, (list = []));
        list.push(b);
      }
    } else {
      const p = W.polys[i], vs = W.cellVerts[i];
      if (!p || !vs) continue;
      const m = vs.length;
      for (let k = 0; k < m; k++) {
        const nb = p[k * 3 + 2];
        if (nb >= 0 && nb < W.N && mask[nb]) continue;
        const a = vs[k], b = vs[(k + 1) % m];
        if (a === b) continue;
        let list = adjOut.get(a);
        if (!list) adjOut.set(a, (list = []));
        list.push(b);
      }
    }
  }
  const TWO_PI = Math.PI * 2;
  const loops = [];
  const holeMinArea = W.meanR * W.meanR * 14;
  const eps = f.shape === 'round' ? W.meanR * 0.72 : f.shape === 'rect' ? W.meanR * 0.55 : W.meanR * 0.62;
  for (const [start, outs0] of adjOut) {
    while (outs0.length) {
      const firstNext = outs0.pop();
      const ring = [start];
      let prev = start, cur = firstNext, steps = 0;
      const lim = W.NE + 16;
      while (cur !== start && steps++ < lim) {
        ring.push(cur);
        const outs = adjOut.get(cur);
        if (!outs || !outs.length) break;
        let nextIdx = outs.length - 1;
        if (outs.length > 1) {
          const revAng = Math.atan2(W.LY[prev] - W.LY[cur], W.LX[prev] - W.LX[cur]);
          let bestAng = -1;
          for (let k = 0; k < outs.length; k++) {
            const w = outs[k];
            const ang = ((Math.atan2(W.LY[w] - W.LY[cur], W.LX[w] - W.LX[cur]) - revAng) % TWO_PI + TWO_PI) % TWO_PI;
            if (ang > bestAng) { bestAng = ang; nextIdx = k; }
          }
        }
        const next = outs.splice(nextIdx, 1)[0];
        prev = cur; cur = next;
      }
      if (cur !== start || ring.length < 3) continue;
      const rawPts = ring.map((v) => [W.LX[v], W.LY[v]]);
      let area2 = 0;
      for (let k = 0; k < rawPts.length; k++) {
        const a = rawPts[k], b = rawPts[(k + 1) % rawPts.length];
        area2 += a[0] * b[1] - b[0] * a[1];
      }
      const area = area2 * 0.5;
      if (area < 0 && Math.abs(area) < holeMinArea) continue;
      const pts = rawPts.length > 12 ? simplifyClosed(rawPts, eps) : rawPts;
      let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity;
      for (const [px, py] of pts) { if (px < lx0) lx0 = px; if (px > lx1) lx1 = px; if (py < ly0) ly0 = py; if (py > ly1) ly1 = py; }
      loops.push({ pts, area, hole: area < 0, box: [lx0, ly0, lx1, ly1] });
    }
  }
  loops.sort((a, b) => (a.hole - b.hole) || (Math.abs(b.area) - Math.abs(a.area)));
  f._loops = loops; f._box = [x0, y0, x1, y1]; f._W = W; return f;
}
function frameCells(cells, instant = false, Wx = W) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of cells) { const r = Wx.incR[i] * 1.3; x0 = Math.min(x0, Wx.incX[i] - r); x1 = Math.max(x1, Wx.incX[i] + r); y0 = Math.min(y0, Wx.incY[i] - r); y1 = Math.max(y1, Wx.incY[i] + r); }
  const z = Math.min((state.W - 2 * FRAME.side - 120) / Math.max(1e-6, x1 - x0), (state.H - FRAME.top - FRAME.bottom - 140) / Math.max(1e-6, y1 - y0), cellZoom(cells[0], 220));
  if (instant || reduced) setView((x0 + x1) / 2, (y0 + y1) / 2 + 20 / z, z);
  else flyTo((x0 + x1) / 2, (y0 + y1) / 2 + 20 / z, z, 1.1);
}
function traceLoopPath(ctx, P, round) {
  ctx.beginPath();
  const n = P.length;
  if (round && n >= 4) {
    const mid = (k) => [(P[k % n][0] + P[(k + 1) % n][0]) / 2, (P[k % n][1] + P[(k + 1) % n][1]) / 2];
    const m0 = mid(n - 1); ctx.moveTo(m0[0], m0[1]);
    for (let k = 0; k < n; k++) { const m = mid(k); ctx.quadraticCurveTo(P[k][0], P[k][1], m[0], m[1]); }
    ctx.closePath();
  } else {
    ctx.moveTo(P[0][0], P[0][1]);
    for (let k = 1; k < n; k++) ctx.lineTo(P[k][0], P[k][1]);
    ctx.closePath();
  }
}
function overlapArea(a, b) {
  const ox = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const oy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return ox * oy;
}
function drawFigures(placedNames = [], occIns = []) {
  const c = $('#figs'); if (!c || !rest.cur) return;
  const figs = rest.untouched ? [] : rest.cur.figures;
  const rl = rest.releading;
  if (!figs.length && !rl && !rest.figDrawn) return;
  const dpr = finest(), w = state.W, h = state.H;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px'; }
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  rest.figDrawn = figs.length > 0 || !!rl;
  if (!figs.length && !rl) return;
  ctx.save(); ctx.beginPath(); ctx.rect(FRAME.side, FRAME.top, w - 2 * FRAME.side, h - FRAME.top - FRAME.bottom); ctx.clip();
  // live glazier's guide while the worker cuts a new leading: shows blooms gliding in chalk & agent foil
  if (rl && !reduced) {
    const col = AGC[rl.agent];
    const t = Math.min(1, (performance.now() - rl.t0) / 850);
    const e = t * t * (3 - 2 * t);
    const goalMap = new Map(rl.goal.map((g) => [g[0], [g[1] * W.HW * 0.8, g[2] * W.HH * 0.8]]));
    const [csx, csy] = toScreen(W.cx[rl.core], W.cy[rl.core]);
    for (const b of rl.blooms) {
      const [sx0, sy0] = toScreen(W.cx[b], W.cy[b]);
      const g = goalMap.get(b);
      const [gx, gy] = g ? toScreen(g[0], g[1]) : [sx0, sy0];
      const cx = sx0 + (gx - sx0) * e * 0.72, cy = sy0 + (gy - sy0) * e * 0.72;
      const rad = W.clR[b] * state.zoom * 0.92;
      if (g) {
        ctx.save(); ctx.strokeStyle = col; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.4; ctx.setLineDash([4, 5]);
        ctx.beginPath(); ctx.moveTo(sx0, sy0); ctx.lineTo(gx, gy); ctx.stroke(); ctx.restore();
      }
      ctx.save(); ctx.strokeStyle = col; ctx.globalAlpha = 0.72; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(8, rad), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = col; ctx.globalAlpha = 0.08; ctx.fill(); ctx.restore();
      lozenge(ctx, cx, cy, 4, col);
    }
    if (rl.mode === 'gather') {
      ctx.save(); ctx.strokeStyle = col; ctx.globalAlpha = 0.45 * (1 - 0.3 * Math.sin(t * Math.PI)); ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(csx, csy, W.clR[rl.core] * state.zoom * (1.02 + 0.08 * e), 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
  }
  const caps = [];
  const now = performance.now();
  for (const f of figs) {
    figGeom(f); const col = AGC[f.agent];
    const age = reduced || !f.born ? 1 : Math.min(1, (now - f.born) / 850);
    const drawProg = age * age * (3 - 2 * age);
    if (f.kind === 'note') {
      const i = f.cells[0]; const [sx, sy] = toScreen(W.incX[i], W.incY[i]);
      caps.push({ f, x: sx + 26, y: sy - 34, anchor: [sx, sy], note: true, alpha: drawProg });
      continue;
    }
    const bold = f.shape === 'hull' ? 1.18 : 1;
    const isRound = f.shape === 'round';
    let primaryTop = null, primaryBox = null;
    for (const lp of f._loops) {
      const [bx0, by0, bx1, by1] = lp.box;
      const [sx0, sy1] = toScreen(bx0, by0), [sx1, sy0] = toScreen(bx1, by1);
      if (sx1 < FRAME.side - 20 || sx0 > w - FRAME.side + 20 || sy1 < FRAME.top - 20 || sy0 > h - FRAME.bottom + 20) continue;
      const P0 = lp.pts.map(([x, y]) => toScreen(x, y));
      let perim = 0;
      for (let k = 0; k < P0.length; k++) { const a = P0[k], b = P0[(k + 1) % P0.length]; perim += Math.hypot(b[0] - a[0], b[1] - a[1]); }
      const small = perim < 55;
      // inset slightly inside the bloom perimeter so the refined hairline sits cleanly off the lead
      const P = small ? P0 : insetPoly(P0, 2.0 * bold);
      traceLoopPath(ctx, P, isRound && !small);
      ctx.lineJoin = 'round';
      ctx.save();
      if (drawProg < 0.999) ctx.setLineDash([perim * drawProg, perim]);
      ctx.strokeStyle = 'rgba(6,5,4,.58)'; ctx.lineWidth = (small ? 2.6 : 3.4) * bold; ctx.stroke();
      ctx.strokeStyle = col; ctx.globalAlpha = 0.92; ctx.lineWidth = (small ? 1.0 : 1.18) * bold; ctx.stroke();
      ctx.restore();
      if (!small && drawProg > 0.35) {
        const Pin = insetPoly(P, 3.4 * bold);
        ctx.save(); ctx.globalAlpha = 0.65 * Math.min(1, (drawProg - 0.35) / 0.65); ctx.lineWidth = 0.78; ctx.strokeStyle = col; ctx.setLineDash([2.2, 4.8]);
        traceLoopPath(ctx, Pin, isRound); ctx.stroke(); ctx.restore();
        if (!isRound && drawProg > 0.6) {
          let acc = 0, step = Math.max(76, perim / 8);
          for (let k = 0; k < P.length; k++) {
            const a = P[k], b = P[(k + 1) % P.length];
            if (k === 0 || acc >= step) { lozenge(ctx, a[0], a[1], 3.2 * bold, col); acc = 0; }
            acc += Math.hypot(b[0] - a[0], b[1] - a[1]);
          }
        }
      }
      if (!lp.hole && !primaryTop) {
        primaryTop = P.reduce((m, p) => (p[1] < m[1] ? p : m), P[0]);
        primaryBox = [sx0, sy0, sx1, sy1];
      }
    }
    if (primaryTop) caps.push({ f, x: primaryTop[0], y: primaryTop[1] - 10, box: primaryBox, alpha: drawProg });
  }
  ctx.restore();
  // cartouches, kept on the glass, off each other, off bloom names/inscriptions, and clear of all open panels
  const panels = openPanelRects(true);
  const labelBoxes = [...placedNames, ...occIns];
  const placed = [];
  const minX = FRAME.side + 8, minY = FRAME.top + 8;
  const cs = state.W > 1600 ? Math.min(1.5, state.W / 1600) : 1;
  for (const cp of caps) {
    const f = cp.f, col = AGC[f.agent];
    const fs1 = (cp.note ? 15 : 16.5) * cs, fs2 = 12.5 * cs, lh1 = Math.round(19 * cs);
    const font1 = `italic ${fs1.toFixed(1)}px "EB Garamond"`, font2 = `500 ${fs2.toFixed(1)}px Junicode`;
    ctx.font = font1; const lines = wrapText(ctx, f.name, (cp.note ? 280 : 360) * cs);
    const tw = Math.max(...lines.map((l) => ctx.measureText(l).width)); ctx.font = font2; const by = `${cp.note ? 'NOTED' : 'INLAID'} BY ${AGN[f.agent].toUpperCase()}`; const bw = ctx.measureText(by).width + by.length * 1.1 * cs + 16 * cs;
    const W2 = Math.max(tw, bw) + 24 * cs, H2 = lines.length * lh1 + 28 * cs;
    const maxX = Math.max(minX, w - FRAME.side - 8 - W2), maxY = Math.max(minY, h - FRAME.bottom - 8 - H2);
    const clampXY = (px, py) => [Math.max(minX, Math.min(maxX, px)), Math.max(minY, Math.min(maxY, py))];
    const base = clampXY(cp.note ? cp.x : cp.x - W2 / 2, cp.y - H2);
    const cands = [base];
    for (const p of panels) {
      cands.push(clampXY(p[0] - W2 - 10, base[1]), clampXY(p[2] + 10, base[1]), clampXY(base[0], p[3] + 10), clampXY(base[0], p[1] - H2 - 10));
    }
    if (cp.box) {
      const [bx0, by0, bx1, by1] = cp.box;
      cands.push(
        clampXY((bx0 + bx1) / 2 - W2 / 2, by0 - H2 - 8),
        clampXY((bx0 + bx1) / 2 - W2 / 2, by1 + 10),
        clampXY(bx0 + 10, by0 + 10),
        clampXY(bx1 - W2 - 10, by0 + 10),
        clampXY(bx0 + 10, by1 - H2 - 10),
        clampXY(bx1 - W2 - 10, by1 - H2 - 10),
        clampXY(bx0 - W2 - 10, (by0 + by1) / 2 - H2 / 2),
        clampXY(bx1 + 10, (by0 + by1) / 2 - H2 / 2),
      );
    }
    if (cp.anchor) {
      cands.push(clampXY(cp.anchor[0] - W2 - 26, cp.anchor[1] - H2 - 14), clampXY(cp.anchor[0] + 26, cp.anchor[1] + 20), clampXY(cp.anchor[0] - W2 - 26, cp.anchor[1] + 20));
    }
    // spiral / grid offsets around base to clear nearby bloom names cleanly
    for (const [dx, dy] of [[0, -34], [0, 34], [-90, -24], [90, -24], [-90, 24], [90, 24], [-160, 0], [160, 0], [0, -70], [0, 70], [-140, -56], [140, -56], [-140, 56], [140, 56]]) {
      cands.push(clampXY(base[0] + dx * cs, base[1] + dy * cs));
    }
    for (let k = 1; k <= 4; k++) cands.push(clampXY(base[0], base[1] + k * (H2 + 8)));
    const hardAvoid = [...panels, ...placed];
    let bestXY = base, bestCost = Infinity;
    for (const [cx0, cy0] of cands) {
      const r = [cx0 - 4, cy0 - 4, cx0 + W2 + 4, cy0 + H2 + 4];
      let ovHard = 0, ovLabel = 0;
      for (const q of hardAvoid) ovHard += overlapArea(r, q);
      for (const q of labelBoxes) ovLabel += overlapArea(r, q);
      const dist = Math.hypot(cx0 - base[0], cy0 - base[1]) * 0.012;
      const cost = ovHard * 200 + ovLabel * 80 + dist;
      if (cost < bestCost) { bestCost = cost; bestXY = [cx0, cy0]; if (ovHard === 0 && ovLabel === 0 && dist === 0) break; }
    }
    const [x, y] = bestXY;
    placed.push([x, y, x + W2, y + H2]);
    ctx.save();
    ctx.globalAlpha = cp.alpha ?? 1;
    if (cp.anchor) {
      const tx = Math.max(x, Math.min(x + W2, cp.anchor[0])), ty = Math.max(y, Math.min(y + H2, cp.anchor[1]));
      ctx.beginPath(); ctx.moveTo(cp.anchor[0], cp.anchor[1]); ctx.lineTo(tx, ty); ctx.strokeStyle = 'rgba(6,5,4,.72)'; ctx.lineWidth = 3; ctx.stroke(); ctx.strokeStyle = col; ctx.lineWidth = 1.1; ctx.stroke(); lozenge(ctx, cp.anchor[0], cp.anchor[1], 4.2 * cs, col);
    }
    ctx.fillStyle = 'rgba(11,9,8,.92)'; ctx.fillRect(x, y, W2, H2);
    ctx.fillStyle = col; ctx.fillRect(x, y, Math.round(3 * cs), H2);
    ctx.strokeStyle = 'rgba(241,232,212,.16)'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, W2 - 1, H2 - 1);
    ctx.fillStyle = '#f4ecd8'; ctx.font = font1; ctx.textBaseline = 'top'; lines.forEach((l, k) => ctx.fillText(l, x + 13 * cs, y + 8 * cs + k * lh1));
    // agent lozenge emblem beside attribution so any still screenshot unmistakably marks the agent's reading
    const byY = y + 10 * cs + lines.length * lh1;
    lozenge(ctx, x + 17 * cs, byY + 6.5 * cs, 4.2 * cs, col);
    ctx.fillStyle = col; ctx.font = font2; ctx.letterSpacing = (1.1 * cs).toFixed(2) + 'px'; ctx.fillText(by, x + 26 * cs, byY); ctx.letterSpacing = '0px';
    ctx.restore();
  }
}
function lozenge(ctx, x, y, s, col) { ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.75, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.75, y); ctx.closePath(); ctx.fillStyle = 'rgba(6,5,4,.9)'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 1.3; ctx.stroke(); }
function wrapText(ctx, s, maxW) { const words = String(s).split(/\s+/); const out = []; let line = ''; for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = wd; } else line = t; } if (line) out.push(line); return out.slice(0, 4); }

// ------------------------------------------------------------------------------ frame
function updateHud(dt) {
  fps.acc += dt; fps.n++;
  if (fps.acc > 0.5) { fps.val = fps.n / fps.acc; fps.acc = 0; fps.n = 0;
    if (state.hud) $('#hud').textContent = `${fps.val.toFixed(0)} fps (rAF) · gpu ${R.timerExt ? R.gpuMs.toFixed(2) + ' ms' : 'n/a'} · ${fmt(W.N)} cells + ${fmt(W.V)} plain · ${fmt(W.E)} relations · zoom ×${(state.zoom / fitZoom).toFixed(2)} · ${state.W}×${state.H}@${state.dpr}`; }
}
let lastView = null;
// Contrast of every bloom name against the glass actually drawn behind it (the canvas only: no text, no text-shadow).
// Reads back the frame just drawn; reports, per name, the 90th-percentile background luminance and the WCAG ratio
// of the letters' colour (#fbf4e4) against it.
function measureContrast() {
  if (!lastView) return null;
  R.draw(lastView);
  const gl = R.gl, dpr = state.dpr, out = [];
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const Lt = 0.2126 * lin(0xfb) + 0.7152 * lin(0xf4) + 0.0722 * lin(0xe4);
  for (let c = 0; c < W.C; c++) {
    const el = nameEls[c]; if (!el || nameA[c] < 0.5) continue;
    const r = el.querySelector('.n').getBoundingClientRect(); if (!r.width) continue;
    const x = Math.max(0, Math.round(r.left * dpr)), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    const y = Math.max(0, Math.round(gl.drawingBufferHeight - r.bottom * dpr));
    const px = new Uint8Array(w * h * 4); gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const L = []; for (let k = 0; k < w * h; k++) L.push(0.2126 * lin(px[k * 4]) + 0.7152 * lin(px[k * 4 + 1]) + 0.0722 * lin(px[k * 4 + 2]));
    L.sort((a, b) => a - b); const p90 = L[Math.floor(L.length * 0.9)] || 0;
    out.push({ name: W.g.clusters[c].name, bg90: +p90.toFixed(4), ratio: +((Lt + 0.05) / (p90 + 0.05)).toFixed(2) });
  }
  out.sort((a, b) => a.ratio - b.ratio);
  return out;
}
let lastNodecor = null, arrEasing = false, figAnimating = false;
function frame(now, dt, wind) {
  lastT = now; frameDt = dt; state.time += dt; state.decoTime += dt * wind;
  if (cartoon.running) cartoon.draw(now);
  if (!W.fT) initFocus();
  updateCamera(dt);
  updateAmbient(dt);
  updateHover(now);
  // decoration toggle eases (a visible event)
  state.decor += (state.decorTarget - state.decor) * (reduced ? 1 : 1 - Math.exp(-dt / 0.28)); if (Math.abs(state.decor - state.decorTarget) < 0.002) state.decor = state.decorTarget;
  const nodecor = state.decorTarget < 0.5;
  if (nodecor !== lastNodecor) { lastNodecor = nodecor; document.body.classList.toggle('nodecor', nodecor); }
  // the year
  if (state.yearRate) { if (state.year < state.yearTarget) state.year = Math.min(state.yearTarget, state.year + dt * state.yearRate); else state.year = Math.max(state.yearTarget, state.year - dt * state.yearRate); if (state.year === state.yearTarget) state.yearRate = state.yearTarget >= YEAR_END - 1e-3 ? 0 : state.yearRate; }
  updateScrub();
  // the sun (decoration): a slow ellipse behind the window, one turn in about 13 minutes
  // the hour (decoration): the real clock, or a time-lapse in ambient (an hour every 25 s); held still under reduced motion
  if (!reduced) {
    if (state.ambient) { const nightH = state.hour > 21.5 || state.hour < 5; state.hour = (state.hour + dt / (nightH ? 8 : 25)) % 24; arr.hourCur = arr.hourGoal = state.hour; }
    else if (!state.hourFixed && Math.abs(Date.now() - hourReadAt) > 30000) { hourReadAt = Date.now(); state.hour = nowHour(); arr.hourGoal = state.hour; }
    state.glint += dt * 0.55 * state.decor * wind;
  }
  // smooth transitions for hour, weather behind the glass, room lamp, and lantern
  if (arr.hourCur === null) arr.hourCur = state.hour;
  if (arr.hourGoal === null) arr.hourGoal = state.hour;
  const lk = reduced ? 1 : 1 - Math.exp(-dt / 0.42);
  let easing = false;
  let dh = arr.hourGoal - arr.hourCur;
  if (dh > 12) dh -= 24; else if (dh < -12) dh += 24;
  if (Math.abs(dh) < 0.005) arr.hourCur = arr.hourGoal;
  else { arr.hourCur = ((arr.hourCur + dh * lk) % 24 + 24) % 24; easing = true; }
  state.hour = arr.hourCur;
  for (let k = 0; k < 4; k++) {
    arr.weatherCur[k] += (arr.weatherGoal[k] - arr.weatherCur[k]) * lk;
    if (Math.abs(arr.weatherGoal[k] - arr.weatherCur[k]) < 0.002) arr.weatherCur[k] = arr.weatherGoal[k]; else easing = true;
    arr.craftCur[k] += (arr.craftGoal[k] - arr.craftCur[k]) * lk;
    if (Math.abs(arr.craftGoal[k] - arr.craftCur[k]) < 0.002) arr.craftCur[k] = arr.craftGoal[k]; else easing = true;
  }
  for (let k = 0; k < 3; k++) {
    if (arr.spotCur[2] < 1e-3 && arr.spotGoalPos[2] > 0) arr.spotCur[k] = arr.spotGoalPos[k];
    else {
      arr.spotCur[k] += (arr.spotGoalPos[k] - arr.spotCur[k]) * lk;
      if (Math.abs(arr.spotGoalPos[k] - arr.spotCur[k]) < 1e-3) arr.spotCur[k] = arr.spotGoalPos[k]; else easing = true;
    }
  }
  const lightHour = R.made ? 12 : state.hour;   // what an agent composed is the same at any hour, as it was seen when it was made
  state.sun = sunAt(lightHour);
  // semantic zoom: set alphas
  const zf = state.zoom / fitZoom;
  const focusOn = focusSeams.list.length > 0 && (state.selected >= 0 || zf >= 1.65);
  const layOn = !!amb.pair && state.ambient;
  const quiet = focusOn || layOn || state.link >= 0 || !!state.lit;
  const bloomA = (1 - smooth(1.5, 2.6, zf)) * (quiet ? 0.0 : 1);
  const lotA = smooth(1.5, 2.3, zf) * (1 - smooth(9, 14, zf)) * (quiet ? 0.0 : 1);
  if (R.sets.bloom) R.sets.bloom.alpha = bloomA;
  if (R.sets.lot) R.sets.lot.alpha = lotA;
  if (R.sets.focus) R.sets.focus.alpha = state.link >= 0 || state.lit ? 0 : 1;
  if (R.sets.lay) R.sets.lay.alpha = 1;
  updateLotSeams(now);
  // auto-collapse conservation record to the one-line plaque after an agent finishes acting, even while the pointer rests on it
  if (rest.open && rest.recordCollapseAt && now >= rest.recordCollapseAt && !rest.busy && !rest.asking) {
    toggleRecord(false);
  }
  // labels
  const panels = openPanelRects();
  const occ = placeInscriptions(panels);
  const placedNames = placeNames(occ, state.ambient ? (zf < 1.9 ? 0.9 : 0) : state.link >= 0 || state.lit ? 0.5 : 1, panels);
  fireUnderNames();
  positionTip();
  updateStateTex(dt);
  updateSweep(dt);
  arr.spotOn = reduced ? arr.spotGoal : arr.spotOn + (arr.spotGoal - arr.spotOn) * (1 - Math.exp(-dt / 0.35));
  if (Math.abs(arr.spotGoal - arr.spotOn) < 0.003) arr.spotOn = arr.spotGoal; else easing = true;
  arrEasing = easing;
  drawFigures(placedNames, occ);
  figAnimating = !reduced && rest.cur && !rest.untouched && rest.cur.figures.some((f) => f.born && (now - f.born) < 880);
  updateProposals(now);
  if (rest.open && rest.ctxOpen && now - (rest.ctxT || 0) > 1000) { rest.ctxT = now; const pre = document.querySelector("#ctx pre"); if (pre) pre.textContent = context(); }
  const shownYear = reduced && state.year < YEAR_END - 1e-3 ? Math.floor(state.year) + 0.999 : state.year;   // a still shows whole years, each to its end
  const sw = arr.sweep;
  const sweepU = sw ? [(sw.t * sw.t * (3 - 2 * sw.t)) * sw.maxD, sw.origin[0], sw.origin[1], sw.agent] : [-1, 0, 0, 0];
  lastView = { cx: state.cx, cy: state.cy, zoom: state.zoom, dpr: state.dpr, W: state.W, H: state.H, time: reduced ? 40 : state.decoTime, reduced, decor: state.decor, year: shownYear, meanR: W.meanR, sun: state.sun, bounds: W.bounds, order: ['bloom', 'lot', 'focus', 'lay'], exposure: 1.05, names: state.nameRects || [], light: lightAt(lightHour), weather: arr.weatherCur, craft: arr.craftCur, spot: arr.spotCur, sweep: sweepU, glint: state.glint, spotOn: arr.spotOn };
  glaze(); solder(); if (came?.on) { lastView.back = true; lastView.year = came.at; }
  R.draw(lastView);
  updateHud(dt);
}

function isBusy() {
  if (cartoon.running || cameraMoving() || state.ambient) return true;
  if (Math.abs(state.decor - state.decorTarget) > 0.002) return true;
  if (state.yearRate !== 0) return true;
  if (arrEasing || arr.sweep || stateTexBusy || namesFading || insFading.size > 0 || figAnimating) return true;
  if (rest.busy || rest.asking || rest.releading || rest.tourActive) return true;
  if (rest.open && rest.recordCollapseAt > 0) return true;
  const zf = fitZoom ? state.zoom / fitZoom : 1;
  if (!state.ambient && !alone() && state.mouse[0] >= 0 && $('#search').hidden) {
    if (state.hoverCand !== state.hover && (zf < 1.65 || state.hoverMoved)) return true;
    if (state.hoverMoved && state.hover >= 0 && zf >= 1.65 && !state.hoverDim) return true;
  }
  return false;
}

const sched = createRest({
  busy: isBusy,
  hasDecor: () => state.decor > 0.01,
  keepWind: () => state.ambient,
  onResize: () => { if (ready) resize(); },
  travels: () => !!state.fly || state.dragging || state.keys.size > 0 || (Math.abs(state.vx) + Math.abs(state.vy)) * state.zoom > FAST || Math.abs(state.targetLogZ - state.logZ) > 0.004,
  onGrain: (k) => { grain = k; if (ready) pixels(); },
});
// ------------------------------------------------------------------------------ inside the app (../../hosted.js)
let app = null, hostFree = null, linkSeam = null;
/** What you pressed lay under the card that then opened: the window moved aside for it, and moves back when you let go. */
let aside = null, wasAside = null;
const isAt = (v) => Math.abs(state.cx - v.cx) * state.zoom < 2 && Math.abs(state.cy - v.cy) * state.zoom < 2 && Math.abs(state.zoom / v.zoom - 1) < 0.01;
/** It is still where it moved to, or on the way there, or where a press held it on that way: you have not gone elsewhere since. */
const isAside = () => !!aside && (!!state.fly || isAt(aside.to) || (!!aside.held && isAt(aside.held)));
function comeBack() {
  if (isAside() && !state.dragging) { hostFree = null; flyTo(aside.from.cx, aside.from.cy, aside.from.zoom, 0.7); }
  aside = null;
}
function buildLinkSeam(e) {
  if (e < 0 || e >= W.E) { linkSeam = null; R.setSeams('lay', new Float32Array(0), new Float32Array(0)); return; }
  const a = W.src[e], b = W.dst[e], route = routeFrom(W, a, [b]).get(b);
  if (!route) { linkSeam = null; R.setSeams('lay', new Float32Array(0), new Float32Array(0)); return; }
  const [style, width] = kindStyle(W.ek[e]), seam = { path: route, from: a, to: b, style, metal: metalOf(W.ep[e]), width: width * 1.45, conf: W.econf[e], studFrom: true, studTo: true, e, smooth: true };
  const [segs, studs] = seamGeometry([seam], SEAM_BASE.lay); R.setSeams('lay', segs, studs); linkSeam = seam;
}
function pickLink(x, y) {
  const list = state.link >= 0 ? (linkSeam ? [linkSeam] : []) : (R.sets.focus && R.sets.focus.alpha > 0.01 ? focusSeams.list : []);
  let best = -1, bd = 49;
  for (const s of list) {
    const pts = s.pts; if (!pts || pts.length < 2 || (came?.on && s.e >= 0 && came.tieThere(s.e) < 0.5)) continue;
    let p0 = toScreen(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k++) { const p1 = toScreen(pts[k][0], pts[k][1]), vx = p1[0] - p0[0], vy = p1[1] - p0[1], t = Math.max(0, Math.min(1, ((x - p0[0]) * vx + (y - p0[1]) * vy) / (vx * vx + vy * vy || 1e-9))), d2 = (x - p0[0] - vx * t) ** 2 + (y - p0[1] - vy * t) ** 2; if (d2 < bd) { bd = d2; best = s.e; } p0 = p1; }
  }
  return best;
}
const joinApp = () => hosted({
  graph: W.g, sched, pickLink,
  choose: (i) => { if (i >= 0) select(i, false); else { deselect(); comeBack(); } },
  freed(free) {
    const i = state.selected;
    if (i < 0 || state.fly || state.dragging) return;
    const [x, y] = toScreen(W.incX[i], W.incY[i]), rim = Math.min(W.incR[i] * state.zoom + 24, free.w / 2, free.h / 2);
    const by = [x - Math.max(free.x + rim, Math.min(free.x + free.w - rim, x)), y - Math.max(free.y + rim, Math.min(free.y + free.h - rim, y))];
    if (Math.hypot(...by) < 1) return;
    const from = isAside() ? aside.from : { cx: state.cx, cy: state.cy, zoom: state.zoom }, to = { cx: state.cx + by[0] / state.zoom, cy: state.cy - by[1] / state.zoom, zoom: state.zoom };
    hostFree = free; aside = { from, to };
    flyTo(to.cx, to.cy, to.zoom, 0.7);
  },
  chooseLink: (e) => { state.link = e; buildLinkSeam(e); applyFocus(); updateTip(); },
  light: (set) => { state.lit = set; applyFocus(); updateTip(); },
  bring(list, free) {
    hostFree = free; wasAside = aside || wasAside; aside = null;
    const pad = Math.min(60, 0.12 * Math.min(free.w, free.h)), iw = Math.max(20, free.w - 2 * pad), ih = Math.max(20, free.h - 2 * pad);
    const ox = free.x + free.w / 2 - state.W / 2, oy = free.y + free.h / 2 - state.H / 2;
    let mx, my, z;
    if (list.length === 1) { const i = list[0]; mx = W.incX[i]; my = W.incY[i]; z = clampZ(Math.max(fitZoom * 2.0, Math.min(fitZoom * 3.5, cellZoom(i, 44)))); }
    else {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const i of list) { const r = W.incR[i]; x0 = Math.min(x0, W.incX[i] - r); x1 = Math.max(x1, W.incX[i] + r); y0 = Math.min(y0, W.incY[i] - r); y1 = Math.max(y1, W.incY[i] + r); }
      mx = (x0 + x1) / 2; my = (y0 + y1) / 2; z = clampZ(Math.min(iw / Math.max(1e-4, x1 - x0), ih / Math.max(1e-4, y1 - y0), fitZoom * 5.0));
    }
    flyTo(mx - ox / z, my + oy / z, z, 0.9);
  },
  at(i) { if (i < 0 || i >= W.N || !isThere(i)) return null; const [x, y] = toScreen(W.incX[i], W.incY[i]); return x >= 0 && x <= state.W && y >= 0 && y <= state.H ? [x, y] : null; },
  view: () => (state.fly && state.fly.dest ? { cx: state.fly.dest[0], cy: state.fly.dest[1], zoom: state.fly.dest[2] } : { cx: state.cx, cy: state.cy, zoom: state.zoom }),
  giveBack: (v) => {
    const { to, from } = wasAside || {};
    if (to && Math.hypot(to.cx - v.cx, to.cy - v.cy) * v.zoom < 2 && Math.abs(to.zoom / v.zoom - 1) < 0.01) v = from;
    aside = wasAside = null; hostFree = null; flyTo(v.cx, v.cy, v.zoom, 0.9);
  },
  restore: (v) => { aside = wasAside = null; hostFree = null; setView(v.cx, v.cy, v.zoom); },
  move(dx, dy) { state.fly = null; state.anchor = null; state.vx = state.vy = 0; state.cx += dx * state.W / state.zoom; state.cy -= dy * state.H / state.zoom; clampPan(); },
  zoom: (times) => zoomBy(Math.log(times)),
  zoomAt: (times, sx, sy) => { state.fly = null; state.targetLogZ = Math.log(clampZ(Math.exp(state.targetLogZ + Math.log(times)))); state.anchor = { sx, sy, w: toWorld(sx, sy) }; },
  atMaxZoom: () => state.zoom >= maxZoom * 0.96,
  atWhole: () => {
    const z = Math.exp(state.targetLogZ);
    if (z > fitZoom * 1.04) return false;
    const [x0, y0, x1, y1] = W.bounds;
    const cx = state.anchor ? state.anchor.w[0] - (state.anchor.sx - state.W / 2) / z : state.cx;
    const cy = state.anchor ? state.anchor.w[1] + (state.anchor.sy - state.H / 2) / z : state.cy;
    const loX = x0 + (state.W / 2 - FRAME.side) / z, hiX = x1 - (state.W / 2 - FRAME.side) / z;
    const loY = y0 + (state.H / 2 - foot) / z, hiY = y1 - (state.H / 2 - FRAME.top) / z;
    const px = loX > hiX ? (loX + hiX) / 2 : Math.max(loX, Math.min(hiX, cx));
    const py = loY > hiY ? (loY + hiY) / 2 : Math.max(loY, Math.min(hiY, cy));
    const sx0 = (x0 - px) * z + state.W / 2, sx1 = (x1 - px) * z + state.W / 2;
    const sy0 = state.H / 2 - (y1 - py) * z, sy1 = state.H / 2 - (y0 - py) * z;
    return sx0 >= -24 && sx1 <= state.W + 24 && sy0 >= -24 && sy1 <= state.H + 24;
  },
  hovered: () => state.hover,
  whole: () => { hostFree = null; restoreYearIfSweeping(true); flyTo(...farView()); },
  below(px, line = 0) { if (px === foot && line === footLine) return; const whole = !state.fly && !hostFree && Math.abs(state.zoom / fitZoom - 1) < 0.01; foot = px; footLine = line; planChrome(); resize(); if (whole) setView(...farView()); sched.wake(); },
});

// ---- parent-window postMessage bridge (unified Round 3C reply shape)
addEventListener('message', async (ev) => {
  const d = ev.data;
  if (!d || typeof d !== 'object' || d.type !== 'graph.direct' || !Array.isArray(d.list)) return;
  // when embedded, accept only from window.parent; when top-level, accept only self-posted test messages
  if (window.parent !== window ? ev.source !== window.parent : ev.source !== window) return;
  const reply = (payload) => {
    const target = window.parent !== window ? window.parent : ev.source;
    if (target && typeof target.postMessage === 'function') target.postMessage(payload, '*');
  };
  try {
    if (!ready) await whenReady;
    sched.wake();
    const instant = (performance.now() - rest.lastRevertAt) <= 1000;
    if (instant) rest.lastRevertAt = performance.now();
    const results = await direct(d.list, { via: 'parent', instant });
    const refused = [];
    let applied = 0;
    results.forEach((r, index) => {
      if (r.result === 'refused') refused.push({ index, verb: String(r.verb || ''), reason: String(r.said || '') });
      else applied++;
    });
    reply({ type: 'graph.directed', ok: refused.length === 0, applied, refused });
  } catch (e) {
    reply({ type: 'graph.directed', ok: false, applied: 0, refused: [{ index: 0, verb: String((d.list[0] && d.list[0].verb) || ''), reason: e && e.message ? e.message : String(e) }] });
  }
});

if (!hostGone()) bootTimer = setTimeout(boot, 30);
else stopGraph();

// shell control bridge: { type: 'graph.control', op: 'revert' | 'untouched' | 'stepBack' | 'legend' | 'sleep', on } from the
// parent window -> { type: 'graph.controlled', op, ok }.
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object' || m.type !== 'graph.control' || window.parent === window || e.source !== window.parent) return;
  let ok = false;
  try {
    if (m.op === 'revert') { window.graph.revert(); ok = true; }
    else if (m.op === 'untouched') { window.graph.untouched(!!m.on); ok = true; }
    else if (m.op === 'stepBack') { ok = Boolean(window.graph.stepBack()); }
    else if (m.op === 'legend') { toggleLegend(m.on === undefined ? undefined : !!m.on); sched.wake(); ok = true; }
    else if (m.op === 'sleep') { sched.setSleeping(!!m.on); ok = true; }
  } catch (_) { ok = false; }
  try { e.source.postMessage({ type: 'graph.controlled', op: m.op, ok }, '*'); } catch (_) {}
});
