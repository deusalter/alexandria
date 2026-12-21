// main.js — the Neural plate: camera, interaction, semantic zoom, labels, ambient mode.
import { buildWorld, KIND, TYPE, PROV, LAMINA_NAMES } from './build.js';
import { createRenderer } from './render.js';

const A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
const N_ASKED = parseInt(Q.get('n') || '5000', 10) || 5000;
const PARAM = {
  n: Math.max(500, Math.min(12000, N_ASKED)), from: Q.get('from'), intro: Q.get('intro') !== '0',
  seed: parseInt(Q.get('seed') || '1', 10) || 1,
  zoom: Q.get('zoom'), focus: Q.get('focus'),
  ambient: Q.get('ambient') === '1', hud: Q.get('hud') === '1',
  grow: Q.get('grow') !== '0', dark: Q.get('dark') === '1', decor: Q.get('decor') !== '0',
};
const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV', 'XXVI', 'XXVII', 'XXVIII', 'XXIX', 'XXX'];
const roman = (k) => ROMAN[(k - 1) % ROMAN.length] || String(k);
const TYPE_NAMES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
const CELL_NAMES = ['pyramidal cell', 'multipolar cell', 'granule cell', 'stellate cell', 'bipolar cell', 'unipolar cell', 'ring cell', 'large round cell', 'unstained ghost cell', 'radiate cell'];
const KIND_NAMES = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'];
const PROV_WORDS = ['a book', 'her own hand', 'Claude', 'Codex', 'Antigravity'];

// ------------------------------------------------------------------------------ state
const state = {
  W: innerWidth, H: innerHeight, dpr: Math.min(devicePixelRatio || 1, 2),
  cx: 0, cy: 0, zoom: 1, logZ: 0, targetLogZ: 0, vx: 0, vy: 0, anchor: null, dragging: false,
  time: 0, decor: PARAM.decor, dark: PARAM.dark, grow: PARAM.grow && PARAM.decor, tissue: 1,
  hover: -1, selected: -1, intro: -1, focusOn: 0, fly: null, ambient: false, hud: PARAM.hud, legend: false,
  keys: new Set(), golgi: 1, golgiFaint: 1, flashT: -1, pulse: null, page: -1,
};
const ZMAX = 10;                     // about 1.5x the figure scale: past it a plate has nothing more to show
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let world, R, fitZoom = 1, t0 = performance.now(), lastT = t0, frameDt = 1 / 60;

// ------------------------------------------------------------------------------ boot
function boot() {
  const tb = performance.now();
  world = buildWorld(A, { n: PARAM.n, seed: PARAM.seed });
  R = createRenderer(canvas);
  if (!R) { $('#nogl').hidden = false; $('#loading').classList.add('gone'); return; }
  R.upload(world);
  document.body.classList.toggle('dark', state.dark);
  document.body.classList.toggle('nodecor', !state.decor);
  resize();
  fitZoom = computeFit();
  setView(...farView());
  buildIndex();
  buildClusterLabels();
  buildLegend();
  writeCaption();
  const ms = performance.now() - tb;
  console.log(`[neural] n=${world.N} e=${world.E} samples=${world.S_COUNT} build ${ms.toFixed(0)} ms`, world.timings);
  window.__neural = { world, state, R, timings: world.timings, buildMs: ms };
  // growth schedule: every nucleus starts at its distance from the focal one
  const now = clock();
  for (let c = 0; c < world.C; c++) R.start[c] = now + 0.15 + world.clStart[c];
  if (!state.grow) for (let c = 0; c < world.C; c++) R.start[c] = -1e4;
  // deterministic views
  if (PARAM.zoom === 'mid') setView(...midView());
  if (PARAM.zoom === 'near') setView(...nearView());
  if (PARAM.focus) applyFocusParam(PARAM.focus);
  if (Q.get('view')) setView(...Q.get('view').split(',').map(Number));
  if (PARAM.ambient) startAmbient();
  else if (PARAM.intro && !PARAM.zoom && !PARAM.focus && !Q.get('view')) startIntro();
  if (N_ASKED > PARAM.n) flash(`asked for ${fmt(N_ASKED)} cells: the corpus generator grows at most ${fmt(PARAM.n)}, so this plate has ${fmt(world.N)}`);
  rankSorted = Float32Array.from(world.eRank).sort();
  buildLobeLabels();
  $('#loading').classList.add('gone');
  setTimeout(() => $('#loading').remove(), 1600);
  requestAnimationFrame(frame);
}
const clock = () => (performance.now() - t0) / 1000;

function computeFit() {
  const b = world.bounds;
  return Math.min((state.W - 120) / ((b.maxx - b.minx) * 1.04 + 40), (state.H - 232) / ((b.maxy - b.miny) * 1.04 + 40));
}
// the whole section, framed between the title (top) and the caption (bottom)
function farView() { const z = fitZoom; return [0, (98 + (state.H - 232) / 2 - state.H / 2) / z, z]; }
function setView(x, y, z) { state.cx = x; state.cy = y; state.zoom = z; state.logZ = state.targetLogZ = Math.log(z); state.vx = state.vy = 0; state.anchor = null; state.fly = null; }
function midView() {
  // the focal nucleus, close enough to read its hubs
  const c = world.bySize[0];
  return [world.cx[c], world.cy[c], Math.max(1.6, fitZoom * 2.2)];
}
function nearView() {
  // a single cell and its neighbours, close enough to read passages and notes: her snow-blind journal
  let h = world.g.nodes.findIndex((n) => n.id === 'h-2019-03-17');
  if (h < 0) { h = 0; for (let i = 0; i < world.N; i++) if (world.deg[i] > world.deg[h]) h = i; }
  return [world.x[h] + 12, world.y[h] - 4, 7];
}

function resize() {
  state.W = innerWidth; state.H = innerHeight; state.dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.style.width = state.W + 'px'; canvas.style.height = state.H + 'px';
  R.resize(state.W, state.H, state.dpr);
}
addEventListener('resize', () => { if (R) { resize(); fitZoom = computeFit(); } });

// ------------------------------------------------------------------------------ spatial index
let grid, gCell = 24, gx0, gy0, gw, gh;
function buildIndex() {
  const { N, x, y, bounds } = world;
  gx0 = bounds.minx - 50; gy0 = bounds.miny - 50;
  gw = Math.ceil((bounds.maxx - gx0 + 50) / gCell); gh = Math.ceil((bounds.maxy - gy0 + 50) / gCell);
  grid = Array.from({ length: gw * gh }, () => []);
  for (let i = 0; i < N; i++) grid[Math.floor((x[i] - gx0) / gCell) + gw * Math.floor((y[i] - gy0) / gCell)].push(i);
}
function pick(sx, sy) {
  const [wx, wy] = toWorld(sx, sy);
  const rad = Math.max(9 / state.zoom, 2);
  let best = -1, bd = Infinity;
  const c0 = Math.floor((wx - rad - gx0) / gCell), c1 = Math.floor((wx + rad - gx0) / gCell);
  const r0 = Math.floor((wy - rad - gy0) / gCell), r1 = Math.floor((wy + rad - gy0) / gCell);
  for (let r = Math.max(0, r0); r <= Math.min(gh - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(gw - 1, c1); c++) {
    for (const i of grid[c + gw * r]) {
      const d = Math.hypot(world.x[i] - wx, world.y[i] - wy) - world.rad[i];
      if (d < rad && d < bd) { bd = d; best = i; }
    }
  }
  return best;
}
const toWorld = (sx, sy) => [state.cx + (sx - state.W / 2) / state.zoom, state.cy - (sy - state.H / 2) / state.zoom];
const toScreen = (wx, wy) => [state.W / 2 + (wx - state.cx) * state.zoom, state.H / 2 - (wy - state.cy) * state.zoom];

// ------------------------------------------------------------------------------ input
let lastPointer = null, hoverTimer = 0, hoverCand = -1, downAt = null;
canvas.addEventListener('wheel', (e) => {
  e.preventDefault(); userInput();
  state.fly = null;
  state.targetLogZ = clampLogZ(state.targetLogZ - e.deltaY * 0.0016);
  state.anchor = { sx: e.offsetX, sy: e.offsetY, w: toWorld(e.offsetX, e.offsetY) };
}, { passive: false });
canvas.addEventListener('pointerdown', (e) => {
  userInput();
  state.dragging = true; state.fly = null; state.vx = state.vy = 0; state.anchor = null;
  downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (lastPointer && Math.hypot(e.clientX - lastPointer.x, e.clientY - lastPointer.y) > 3) userInput();
  lastPointer = { x: e.clientX, y: e.clientY };
  if (state.dragging) {
    const dx = -e.movementX / state.zoom, dy = e.movementY / state.zoom;
    state.cx += dx; state.cy += dy;
    const dt = Math.max(1 / 240, frameDt);
    state.vx += (dx / dt - state.vx) * 0.35; state.vy += (dy / dt - state.vy) * 0.35;
  }
});
canvas.addEventListener('pointerup', (e) => {
  state.dragging = false;
  if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 5) {
    state.vx = state.vy = 0;
    const i = pick(e.offsetX, e.offsetY);
    if (i >= 0) select(i, false); else deselect();
  }
  downAt = null;
});
canvas.addEventListener('pointerleave', () => { lastPointer = null; });
const clampLogZ = (l) => Math.min(Math.log(ZMAX), Math.max(Math.log(fitZoom * 0.55), l));

addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (state.ambient) { stopAmbient(); if (e.key !== 'a' && e.key !== 'A') return; }
  const k = e.key;
  // arrows pan; W/S pan vertically, Q/E horizontally (A and D belong to ambient and decoration)
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 's', 'q', 'e', 'W', 'S', 'Q', 'E'].includes(k)) { state.keys.add(k.toLowerCase()); e.preventDefault(); return; }
  switch (k) {
    case '+': case '=': zoomBy(0.45); break;
    case '-': case '_': zoomBy(-0.45); break;
    case '0': case 'Home': flyTo(...farView()); break;
    case '/': e.preventDefault(); openSearch(); break;
    case 'Escape': escape(); break;
    case 'd': case 'D': toggleDecor(); break;
    case 'l': case 'L': toggleLegend(); break;
    case 'p': case 'P': state.hud = !state.hud; $('#hud').hidden = !state.hud; break;
    case 'n': case 'N': state.dark = !state.dark; document.body.classList.toggle('dark', state.dark); break;
    case 'a': case 'A': if (!state.ambient) startAmbient(); break;
    case 'g': case 'G': regrowAll(); break;
    case 'Enter': if (state.page < 0 && state.selected >= 0) enterCell(state.selected); break;
  }
});
addEventListener('keyup', (e) => state.keys.delete(e.key.toLowerCase()));
function zoomBy(d) { state.fly = null; state.targetLogZ = clampLogZ(state.targetLogZ + d); state.anchor = { sx: state.W / 2, sy: state.H / 2, w: [state.cx, state.cy] }; }
function escape() {
  if (state.page >= 0) return closePage();
  if (!$('#search').hidden) return closeSearch();
  if (state.legend) return toggleLegend();
  if (state.selected >= 0) return deselect();
  flyTo(...farView());
}
// D: decoration is shown leaving. For about a second everything that is not data (spines, growth
// cones, the laid lines and grain of the sheet) turns carmine and swells, then goes.
function toggleDecor() {
  if (state.flashT >= 0) return;
  if (state.decor) {
    if (reduceMotion) { decorOff(); return; }
    state.flashT = clock();
    flash('decoration leaving, in carmine: spines, growth, wet ink, the laid sheet');
  } else {
    state.decor = true; document.body.classList.remove('nodecor');
    flash('decoration on: spines, growth, wet ink, the laid sheet');
  }
}
function decorOff() {
  state.decor = false; state.grow = false; state.flashT = -1;
  for (let c = 0; c < 32; c++) R.redraw[c] = 0;
  document.body.classList.add('nodecor');
  flash('decoration off: what remains is data');
}
function regrowAll() {
  if (!state.decor) return;
  state.grow = true;
  const now = clock();
  for (let c = 0; c < world.C; c++) { R.start[c] = now + 0.1 + world.clStart[c]; R.redraw[c] = 0; }
}

// ------------------------------------------------------------------------------ camera
function flyTo(x, y, z, durScale = 1) {
  if (reduceMotion) { setView(x, y, z); namePlan = null; return; }   // reduced motion: cut, do not fly
  const a = { x: state.cx, y: state.cy, w: state.W / state.zoom }, b = { x, y, w: state.W / z };
  const path = vanWijk(a, b, 1.25);
  state.fly = { path, t: 0, T: Math.max(0.6, Math.min(4.5, path.length * 0.75)) * durScale };
  state.vx = state.vy = 0; state.anchor = null;
}
function vanWijk(a, b, rho) {
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  if (d2 < 1e-9) { const S = Math.log(b.w / a.w) / rho; return { length: Math.abs(S), at: (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) }) }; }
  const d1 = Math.sqrt(d2);
  const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  return { length: Math.abs(S), at: (t) => { const s = t * S, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; } };
}
const ease5 = (t) => t * t * t * (t * (6 * t - 15) + 10);
function updateCamera(dt) {
  if (state.fly) {
    const f = state.fly; f.t = Math.min(1, f.t + dt / f.T);
    const p = f.path.at(ease5(f.t));
    state.cx = p.x; state.cy = p.y; state.zoom = state.W / p.w; state.logZ = state.targetLogZ = Math.log(state.zoom);
    if (f.t >= 1) { state.fly = null; namePlan = null; lastDeclutter = 0; }   // names are planned afresh where the camera lands
    return;
  }
  // keyboard pan
  const kp = 520 / state.zoom * dt;
  if (state.keys.has('arrowleft') || state.keys.has('q')) state.cx -= kp;
  if (state.keys.has('arrowright') || state.keys.has('e')) state.cx += kp;
  if (state.keys.has('arrowup') || state.keys.has('w')) state.cy += kp;
  if (state.keys.has('arrowdown') || state.keys.has('s')) state.cy -= kp;
  const k = 1 - Math.exp(-dt / 0.09);
  state.logZ += (state.targetLogZ - state.logZ) * k; state.zoom = Math.exp(state.logZ);
  if (state.anchor) {
    state.cx = state.anchor.w[0] - (state.anchor.sx - state.W / 2) / state.zoom;
    state.cy = state.anchor.w[1] + (state.anchor.sy - state.H / 2) / state.zoom;
    if (Math.abs(state.targetLogZ - state.logZ) < 1e-4) state.anchor = null;
  }
  if (!state.dragging) {
    state.cx += state.vx * dt; state.cy += state.vy * dt;
    const decay = Math.exp(-dt / 0.33); state.vx *= decay; state.vy *= decay;
  }
}

// ------------------------------------------------------------------------------ focus / selection
function neighbours(i) {
  const t = world.t, out = [];
  for (let k = t.adjOffsets[i]; k < t.adjOffsets[i + 1]; k++) out.push([t.adjNeighbors[k], t.adjEdges[k]]);
  return out;
}
// A cell's relations, grouped by kind and by where they go; at most DRAW_MAX are drawn in carmine,
// taken round-robin across the groups so every kind and destination is represented; the rest are
// listed on the leaf and stay quiet on the plate.
const DRAW_MAX = 40;
function destOf(j) { const L = world.grp[j] >= 0 ? world.lobes[world.grp[j]] : null; return world.cl[j] * 64 + (L && L.head >= 0 ? (world.grp[j] % 63) + 1 : 0); }
function destName(j) {
  const c = world.cl[j], L = world.grp[j] >= 0 ? world.lobes[world.grp[j]] : null;
  const nm = world.g.clusters[c].name;
  return L && L.head >= 0 && L.head !== j ? nm + ', lobe of ' + world.g.nodes[L.head].label : nm;
}
function relationsOf(i) {
  const nb = neighbours(i);
  const groups = new Map();
  for (const [j, e] of nb) {
    const key = world.ek[e] * 100000 + destOf(j);
    let G = groups.get(key); if (!G) groups.set(key, G = { kind: world.ek[e], j0: j, list: [] }); G.list.push([j, e]);
  }
  const gs = [...groups.values()].sort((p, q) => q.list.length - p.list.length || p.kind - q.kind);
  for (const G of gs) G.list.sort((p, q) => (world.isReal[q[0]] - world.isReal[p[0]]) || (world.deg[q[0]] - world.deg[p[0]]) || p[0] - q[0]);
  const drawn = [], seen = new Set();
  for (let round = 0; drawn.length < Math.min(DRAW_MAX, nb.length); round++) {
    let any = false;
    for (const G of gs) { if (round < G.list.length && drawn.length < DRAW_MAX) { drawn.push(G.list[round]); seen.add(G.list[round][1]); any = true; } }
    if (!any) break;
  }
  return { nb, gs, drawn, drawnSet: seen };
}
function applyFocus(i) {
  const T = R.focusTarget;
  if (i < 0) { T.fill(128); R.setEdgeFocus(() => {}); return; }
  const rel = relationsOf(i);
  T.fill(40);
  for (const [j, e] of rel.nb) T[j] = rel.drawnSet.has(e) ? 200 : 110;
  T[i] = 255;
  R.setEdgeFocus((ef) => { for (const [, e] of rel.nb) ef[e] = rel.drawnSet.has(e) ? 255 : 128; });
}
function currentFocus() { return state.selected >= 0 ? state.selected : state.hover >= 0 ? state.hover : state.intro; }
function select(i, fly = true) {
  state.selected = i; applyFocus(i); openDetail(i);
  if (fly) flyTo(...cellView(i));
}
// a cell held: a hub is framed far enough out to see where its drawn fibres go, an ordinary cell close;
// both sit left of centre, clear of the leaf
function cellView(i) {
  const z = world.deg[i] > 30 ? Math.min(Math.max(state.zoom, fitZoom * 2.4), 2.6) : Math.max(state.zoom, 4.5);
  return [world.x[i] + 210 / z, world.y[i] + (world.giant[i] ? 190 / z : 0), z];   // a great cell shows its crown
}
function deselect() { state.selected = -1; applyFocus(state.hover); closeDetail(); }
function updateHover(dt) {
  if (state.dragging || state.fly || !lastPointer || state.ambient) return;
  const r = canvas.getBoundingClientRect();
  const i = pick(lastPointer.x - r.left, lastPointer.y - r.top);
  if (i !== hoverCand) { hoverCand = i; hoverTimer = 0; }
  hoverTimer += dt;
  if (hoverTimer > 0.08 && state.hover !== hoverCand) {
    state.hover = hoverCand;
    if (state.selected < 0) applyFocus(state.hover);
    canvas.style.cursor = state.hover >= 0 ? 'pointer' : '';
  }
}

// ------------------------------------------------------------------------------ labels
const labelHost = $('#labels');
const meas = document.createElement('canvas').getContext('2d');
let shown = new Map(), pool = [], widthCache = null, order = null, letters = new Map(), lastDeclutter = 0;
function labelText(i) {
  return world.g.nodes[i].label;
}
function labelClass(i) {
  const p = world.prov[i], ty = world.type[i];
  if (p >= 2) return 'lb agent p' + p;
  if (p === 1) return ty === TYPE.character ? 'lb human sc' : 'lb human';
  return ty === TYPE.author ? 'lb book sc' : 'lb book';
}
function zThresh(i) {
  const w = world.wgt[i];
  return 7.5 * Math.pow(2, -4.2 * w) * (world.isHub[i] ? 0.8 : 1);
}
function declutter() {
  const N = world.N;
  if (!order) {
    order = Array.from({ length: N }, (_, i) => i).sort((a, b) => world.deg[b] - world.deg[a] || a - b);
    widthCache = new Float32Array(N);
  }
  const z = state.zoom, W = state.W, H = state.H;
  // while the opening pull-back is in flight the plate is unlettered; names settle when the camera does
  const pulling = state.intro >= 0 && !!state.fly;
  const max = pulling ? 0 : state.ambient ? 30 : (z < 4 ? 55 : z < 6 ? 100 : 140);
  const cell = 64, gw2 = Math.ceil(W / cell) + 1, gh2 = Math.ceil(H / cell) + 1, G = new Array(gw2 * gh2);
  const acc = [];
  const occupy = (x0, y0, x1, y1, id) => {
    const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gw2 - 1, Math.floor(x1 / cell));
    const r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(gh2 - 1, Math.floor(y1 / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const L = G[r * gw2 + c]; if (!L) continue;
      for (const k of L) { const a = acc[k]; if (x0 < a[3] && x1 > a[1] && y0 < a[4] && y1 > a[2]) return false; }
    }
    const k = acc.push([id, x0, y0, x1, y1]) - 1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) (G[r * gw2 + c] ||= []).push(k);
    return true;
  };
  // cluster names claim their space first (while they are visible)
  const cOp = clusterNameOpacity();
  if (cOp > 0.3) for (const el of clusterEls) { if (el._rect) occupy(...el._rect, -1); }
  // the plate's own lettering and open leaves are not to be written over
  // a lobe already named in the plate's lettering keeps only its letter at its head cell
  namedHeads = new Set();
  if (lobeOpacity() > 0.3) for (const el of lobeEls) { if (el._rect) { occupy(...el._rect, -1); namedHeads.add(world.lobes[el._k].head); } }
  if (!state.ambient) for (const s of ['#title', '#plate-no', '#caption', '#keys', '#detail', '#legend', '#hud', '#stain']) {
    const el = $(s); if (!el || el.hidden) continue;
    if ((s === '#detail' || s === '#legend') && !el.classList.contains('on')) continue;
    if ((s === '#caption' || s === '#stain') && +(el.style.opacity || 1) < 0.3) continue;
    const b = el.getBoundingClientRect(); if (b.width < 1) continue;
    occupy(b.left - 8, b.top - 6, b.right + 8, b.bottom + 6, -1);
  }
  const letterMode = z < 1.15;
  const tryPlace = (i) => {
    if (z < zThresh(i)) return false;
    const [sx, sy] = toScreen(world.x[i], world.y[i]);
    if (sx < -20 || sy < 10 || sx > W - 10 || sy > H - 10) return false;
    const hubby = world.isHub[i] || world.purk[i];
    if (namedHeads.has(i) && !hubby) return false;
    const lm = (letterMode || namedHeads.has(i)) && hubby;
    if (letterMode && !lm) return false;
    let w;
    if (lm) w = 12;
    else { w = widthCache[i] || (widthCache[i] = measure(i)); }
    const r = world.rad[i] * z;
    const x0 = sx + r + 3, y0 = sy - 8, x1 = x0 + w + 4, y1 = sy + 8;
    return occupy(x0, y0, x1, y1, i);
  };
  for (const i of shown.keys()) tryPlace(i);
  for (const i of order) { if (acc.length >= max) break; if (!shown.has(i)) tryPlace(i); }
  // letters for hubs, stable across declutters
  const used = new Set();
  const hubsShown = acc.filter((a) => a[0] >= 0 && (world.isHub[a[0]] || world.purk[a[0]])).map((a) => a[0]).sort((a, b) => world.deg[b] - world.deg[a]);
  const nl = new Map();
  for (const i of hubsShown) if (letters.has(i) && nl.size < 18) { nl.set(i, letters.get(i)); used.add(letters.get(i)); }
  let li = 0; const AL = 'ABCDEFGHIKLMNOPRST';
  for (const i of hubsShown) { if (nl.has(i) || nl.size >= 18) continue; while (used.has(AL[li])) li++; if (li >= AL.length) break; nl.set(i, AL[li]); used.add(AL[li]); }
  letters = nl;
  applyLabels(acc.filter((a) => a[0] >= 0), letterMode);
  updateFigureKey();
}
let namedHeads = new Set();
function measure(i) {
  const cls = labelClass(i);
  meas.font = cls.includes('agent') ? '17px "Reenie Beanie"' : (cls.includes('sc') ? '12px "Old Standard TT"' : 'italic 13px "Old Standard TT"');
  return meas.measureText(labelText(i)).width * (cls.includes('sc') ? 1.25 : 1);
}
function applyLabels(acc, letterMode) {
  const keep = new Set(acc.map((a) => a[0]));
  for (const [i, el] of shown) if (!keep.has(i)) { el.classList.remove('on'); shown.delete(i); setTimeout(() => { if (!el.classList.contains('on')) pool.push(el); }, 350); }
  for (const a of acc) {
    const i = a[0];
    let el = shown.get(i);
    const lt = letters.get(i);
    const html = (lt ? `<i class="lt">${lt}</i>` : '') + ((letterMode || namedHeads.has(i)) && lt ? '' : `<span>${esc(labelText(i))}</span>`);
    if (!el) {
      el = pool.pop() || labelHost.appendChild(document.createElement('div'));
      shown.set(i, el); el._i = i;
      requestAnimationFrame(() => el.classList.add('on'));
    }
    el.className = labelClass(i) + (el.classList.contains('on') ? ' on' : '');
    if (el._html !== html) { el.innerHTML = html; el._html = html; }
  }
}
function placeLabels() {
  const z = state.zoom;
  for (const [i, el] of shown) {
    const [sx, sy] = toScreen(world.x[i], world.y[i]);
    const r = world.rad[i] * z;
    el.style.transform = `translate3d(${(sx + r + 4).toFixed(1)}px, ${(sy - 9).toFixed(1)}px, 0)`;
  }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// cluster names (far zoom)
const clusterEls = [];
function buildClusterLabels() {
  const host = $('#clusters');
  for (let c = 0; c < world.C; c++) {
    const el = document.createElement('div');
    el.className = 'cname';
    const size = world.g.clusters[c].size;
    el.style.fontSize = (11 + Math.min(7, Math.sqrt(size) / 4.5)).toFixed(1) + 'px';
    el.innerHTML = `<span>${esc(world.g.clusters[c].name)}</span>`;
    host.appendChild(el); clusterEls.push(el); el._c = c;
  }
}
function clusterNameOpacity() { const z = state.zoom / fitZoom; return 1 - smooth(1.6, 3.0, z); }
// candidate anchor points for a nucleus name (world units): below, above, right, left of its body
function nameCandidates(c) {
  const f = world.form[c], out = [];
  if (f.band) {
    const ph = f.phi, ro = f.rOut + 16, ri = f.rIn - 16;
    out.push([world.ox[c] + Math.cos(ph) * ro, world.oy[c] + Math.sin(ph) * ro, 0]);
    out.push([world.ox[c] + Math.cos(ph) * ri, world.oy[c] + Math.sin(ph) * ri, 0]);
    out.push([world.cx[c], world.cy[c], 0]);
  } else {
    const R = f.rOut + 14;
    out.push([world.cx[c], world.cy[c] - R, 0], [world.cx[c], world.cy[c] + R, 0], [world.cx[c] + R, world.cy[c], 1], [world.cx[c] - R, world.cy[c], -1]);
  }
  return out;
}
let namePlan = null;
function planClusterNames() {
  const z = state.zoom, placed = [];
  const order = world.bySize;
  const plan = new Array(world.C);
  // hub letters (and the great cells' somata) are glyphs on the plate too: names keep off them
  for (let i = 0; i < world.N; i++) {
    if (!(world.isHub[i] || world.purk[i] || world.giant[i])) continue;
    const [sx, sy] = toScreen(world.x[i], world.y[i]), r = world.rad[i] * z;
    placed.push([sx - r - 2, sy - Math.max(r, 9) - 2, sx + r + 18, sy + Math.max(r, 9) + 2]);
  }
  const bodyHit = (x0, y0, x1, y1, self) => {
    for (let c = 0; c < world.C; c++) {
      if (c === self) continue;
      const f = world.form[c]; if (f.band) continue;
      const [sx, sy] = toScreen(world.cx[c], world.cy[c]), r = f.rOut * z * 0.8;
      const qx = Math.max(x0, Math.min(sx, x1)), qy = Math.max(y0, Math.min(sy, y1));
      if (Math.hypot(qx - sx, qy - sy) < r) return true;
    }
    return false;
  };
  for (const c of order) {
    const el = clusterEls[c], w = el.offsetWidth || 120, h = 16;
    const cands = nameCandidates(c);
    const prev = namePlan ? namePlan[c] : -1;
    const tryK = prev >= 0 ? [prev, ...cands.keys()] : [...cands.keys()];
    // the first free place wins; if none is free, the place that covers least of what is already lettered
    let pick = 0, best = Infinity;
    for (const k of tryK) {
      const [wx, wy, al] = cands[k];
      const [sx, sy] = toScreen(wx, wy);
      const x0 = al === 0 ? sx - w / 2 : al > 0 ? sx : sx - w, y0 = sy - h / 2, x1 = x0 + w, y1 = y0 + h;
      const off = x0 < 22 || x1 > innerWidth - 22 || y0 < 70 || y1 > innerHeight - 100;
      let cost = off ? 1e7 : 0;
      for (const p of placed) { const ox = Math.min(x1, p[2] + 6) - Math.max(x0, p[0] - 6), oy = Math.min(y1, p[3] + 3) - Math.max(y0, p[1] - 3); if (ox > 0 && oy > 0) cost += 1000 + ox * oy; }
      if (bodyHit(x0, y0, x1, y1, c)) cost += 400;
      if (cost === 0) { pick = k; break; }
      if (cost < best) { best = cost; pick = k; }
    }
    plan[c] = pick;
    const [wx, wy, al] = cands[pick]; const [sx, sy] = toScreen(wx, wy);
    const x0 = al === 0 ? sx - w / 2 : al > 0 ? sx : sx - w;
    placed.push([x0, sy - h / 2, x0 + w, sy + h / 2]);
  }
  namePlan = plan;
}
function placeClusterLabels() {
  const op = clusterNameOpacity();
  $('#clusters').style.opacity = op;
  if (op <= 0.01) { for (const el of clusterEls) el._rect = null; return; }
  if (!namePlan) planClusterNames();
  for (const el of clusterEls) {
    const c = el._c;
    const [wx, wy, al] = nameCandidates(c)[namePlan[c]];
    const [sx, sy] = toScreen(wx, wy);
    const w = el.offsetWidth || 120, h = 16;
    const x0 = al === 0 ? sx - w / 2 : al > 0 ? sx : sx - w;
    el.style.transform = `translate3d(${x0.toFixed(1)}px, ${(sy - h / 2).toFixed(1)}px, 0)`;
    el._rect = [x0, sy - h / 2, x0 + w, sy + h / 2];
  }
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------------------ figure caption & key
let figNo = 1;
function writeCaption() {
  const s = world.g.stats;
  $('#plate-no').textContent = 'Lám. ' + roman(figNo);
  $('#caption-main').innerHTML = `<b>Fig. ${figNo}.</b> — Transverse section through the reading mind of I. V., 2011–2026. ` +
    `${fmt(world.N)} cells in ${world.C} nuclei; ${fmt(world.E)} fibres, of which ${fmt(s.byKind.inferred)} are an agent’s pencilled inferences and ${s.byKind.bridges} are commissures. Black reaction; agents’ cells counterstained.`;
}
const fmt = (n) => n.toLocaleString('en-GB').replace(/,/g, ' ');
function updateFigureKey() {
  const arr = [...letters.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const html = arr.slice(0, 12).map(([i, l]) => `<i>${l}</i>, ${esc(labelText(i))}`).join('; ');
  const el = $('#caption-key');
  if (el._h !== html) { el.innerHTML = html ? html + '.' : ''; el._h = html; }
}

// ------------------------------------------------------------------------------ detail (a page of the monograph)
function openDetail(i) {
  const n = world.g.nodes[i], ref = n.ref, el = $('#detail');
  const ty = world.type[i], pv = world.prov[i];
  const cellName = world.giant[i] ? 'great cell, its nucleus folded round its crown' : world.purk[i] ? 'great hub, drawn as a Purkinje cell' : CELL_NAMES[ty];
  let body = '';
  if (ref) {
    const it = A.get(ref);
    body = realText(ref, it);
  } else {
    body = `<p class="synthetic">A synthetic specimen grown around the real corpus: its label is plausible, not true, and there is no text behind it.</p>`;
  }
  const rel = relationsOf(i), nb = rel.nb;
  const LET = 'abcdefghiklmnopqrstuvwxy';
  const letter = (k) => LET[k % 24] + (k >= 24 ? '\u2032' : '');
  const howOf = (e) => {
    const kind = world.ek[e], ep = world.t.edgeProvenance[e], conf = world.t.edgeConfidence[e];
    return kind === KIND.inferred ? `inferred by ${PROV_WORDS[ep]}, confidence ${conf.toFixed(2)}` : `${KIND_NAMES[kind]}${kind === KIND.bridges ? ' (commissure)' : ''}, ${ep === 1 ? 'her hand' : PROV_WORDS[ep]}`;
  };
  // drawn relations, in their groups (kind, then destination), lettered
  const byG = new Map(); for (const d of rel.drawn) { const key = world.ek[d[1]] * 100000 + destOf(d[0]); if (!byG.has(key)) byG.set(key, []); byG.get(key).push(d); }
  let k = 0, lines = '';
  const grouped = nb.length > 14;
  for (const [, L] of byG) {
    if (grouped) lines += `<li class="gh">${KIND_NAMES[world.ek[L[0][1]]]} → ${esc(destName(L[0][0]))}</li>`;
    for (const [j, e] of L) {
      const dir = world.src[e] === i ? '→' : '←';
      lines += `<li data-j="${j}"><i>${letter(k++)}</i>, ${dir} <span class="nm">${esc(world.g.nodes[j].label)}</span> <span class="how">— ${howOf(e)}</span></li>`;
    }
  }
  // the rest: listed, not drawn
  let rest = '';
  const restN = nb.length - rel.drawn.length;
  if (restN > 0) {
    const parts = rel.gs.map((G) => {
      const L = G.list.filter(([, e]) => !rel.drawnSet.has(e)); if (!L.length) return '';
      const names = L.slice(0, 24).map(([j]) => `<span class="nm" data-j="${j}">${esc(world.g.nodes[j].label)}</span>`).join(', ');
      return `<p><i>${KIND_NAMES[G.kind]} → ${esc(destName(G.j0))}</i> · ${L.length}: ${names}${L.length > 24 ? ', …' : ''}</p>`;
    }).join('');
    rest = `<details class="rest"><summary>and ${restN} further fibres, listed here and left undrawn</summary>${parts}</details>`;
  }
  const real = world.isReal[i];
  const open = real ? `<div class="open" data-open="1">Enter — open the page</div>` : `<div class="open gen" data-open="1">Enter — a generated cell has no page</div>`;
  el.innerHTML = `
    <div class="leaf">
      <div class="fig">Fig. ${i + 1} · ${esc(world.g.clusters[world.cl[i]].name)}, ${LAMINA_NAMES[world.lam[i]]} layer${real ? '' : ' · generated'}</div>
      <h2 class="${pv >= 2 ? 'agent p' + pv : ''}">${esc(n.label)}</h2>
      <div class="kind">${cellName} — a ${TYPE_NAMES[ty]} · ${provLine(pv)}${n.year ? ' · entered ' + n.year : ''}</div>
      <div class="body">${body}</div>
      ${open}
      <div class="rel"><div class="rh">Explanation of the figure — ${nb.length} fibre${nb.length === 1 ? '' : 's'}${restN > 0 ? ', ' + rel.drawn.length + ' drawn' : ''}</div><ul>${lines}</ul>${rest}</div>
      <div class="close">Esc to close</div>
    </div>`;
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on'));
  el.querySelectorAll('[data-j]').forEach((li) => li.addEventListener('click', () => select(+li.dataset.j, true)));
  el.querySelector('[data-open]').addEventListener('click', () => enterCell(i));
}
function closeDetail() { const el = $('#detail'); el.classList.remove('on'); setTimeout(() => { if (!el.classList.contains('on')) el.hidden = true; }, 400); }
function provLine(p) { return p === 0 ? 'from a book' : p === 1 ? 'in her own hand' : `an agent’s (${PROV_WORDS[p]})`; }
function realText(ref, it, full = false) {
  const type = A.typeOf(ref);
  const P = (s) => `<p>${esc(s).replace(/\*(.+?)\*/g, '<em>$1</em>')}</p>`;
  const trunc = (s, n = 900) => (full ? s : s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + ' …' : s);
  let h = '';
  try {
    if (type === 'work') { h += `<p class="src">${esc(it.author)}, ${esc(it.yearLabel || it.year)}${it.translator ? ', tr. ' + esc(it.translator) : ''}</p>` + (it.note ? `<p class="hand">${esc(it.note)}</p>` : ''); }
    else if (type === 'motif') { h += `<p class="hand">${esc(it.gloss)}</p><p class="src">in her notes since ${it.since}</p>`; }
    else if (type === 'annotation') { h += `<blockquote>${esc(it.quote)}</blockquote>` + (it.note ? `<p class="hand">${esc(it.note)}</p>` : '') + `<p class="src">${esc(A.label(it.target) || '')}, ${A.formatDate(it.date)}</p>`; }
    else if (type === 'hypothesis') { const c = it.history && it.history.length ? it.history[it.history.length - 1].confidence : it.confidence; h += P(it.claim) + `<p class="src">${esc(it.status)}, confidence ${(+c).toFixed(2)}</p>` + (it.human ? `<p class="hand">Her reply: ${esc(it.human.text)}</p>` : ''); }
    else if (type === 'discovery') { h += `<p><em>${esc(it.thesis)}</em></p>` + P(trunc(it.explanation, 600)) + `<p class="src">${esc(it.status)}, strength ${(+it.strength).toFixed(2)}</p>`; }
    else if (type === 'chapter') { h += P(it.summary) + `<p class="src">${esc(it.status)}, ${fmt(it.words || 0)} words</p>`; }
    else if (type === 'character') { h += P(it.note || it.role || ''); }
    else if (type === 'memory') { h += (it.text || []).slice(0, full ? 99 : 3).map((p) => P(trunc(p, 420))).join('') + `<p class="src">${esc(it.kind)}, ${A.formatDate(it.date)}${it.source ? ' · ' + esc(it.source) : ''}</p>`; }
    else if (type === 'interpretation') { h += P(trunc(it.text, 700)); }
    else { const t = A.textOf(ref); if (t) h += trunc(t, 900).split(/\n\n+/).map((p) => `<blockquote>${esc(p)}</blockquote>`).join(''); h += `<p class="src">${esc(A.label(ref) || ref)}</p>`; }
  } catch (err) { h = `<p class="src">${esc(ref)}</p>`; }
  return h || `<p class="src">${esc(A.label(ref) || ref)}</p>`;
}

// ------------------------------------------------------------------------------ the page (leaving by falling into it)
// Enter on a held cell: a real record opens as a page (the camera falls into the soma while the leaf
// grows into the sheet and its heading travels to become the page's title); a generated cell answers.
let pageCtx = null;
function enterCell(i) {
  if (!world.isReal[i]) {
    flash('A generated cell: grown to fill out the tissue, it has no record behind it, so there is no page to open.');
    const o = $('#detail .open'); if (o && !reduceMotion) o.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }], { duration: 320 });
    return;
  }
  openPage(i);
}
function openPage(i) {
  const pg = $('#page'), n = world.g.nodes[i], it = A.get(n.ref);
  const leafEl = $('#detail .leaf'), leafH = $('#detail h2');
  const leaf = leafEl ? leafEl.getBoundingClientRect() : { top: innerHeight / 2, left: innerWidth / 2, right: innerWidth / 2, bottom: innerHeight / 2 };
  const from = leafH ? leafH.getBoundingClientRect() : null;
  const pv = world.prov[i];
  const rel = relationsOf(i);
  const foot = rel.drawn.slice(0, 12).map(([j, e]) => `<li>${world.src[e] === i ? '→' : '←'} ${esc(world.g.nodes[j].label)} <span class="how">— ${KIND_NAMES[world.ek[e]]}</span></li>`).join('');
  pg.innerHTML = `<div class="sheet"><div class="col">
    <div class="fig">Fig. ${i + 1} · ${esc(world.g.clusters[world.cl[i]].name)}</div>
    <h1 class="${pv >= 2 ? 'agent p' + pv : ''}">${esc(n.label)}</h1>
    <div class="kind">${TYPE_NAMES[world.type[i]]} · ${provLine(pv)}${n.year ? ' · ' + n.year : ''}</div>
    <div class="body">${realText(n.ref, it, true)}</div>
    <div class="fibres"><div class="rh">Its fibres on the plate</div><ul>${foot}</ul></div>
    <div class="foot">Esc returns to the plate</div></div></div>`;
  pg.hidden = false;
  pageCtx = { i, view: [state.cx, state.cy, state.zoom], leaf };
  state.page = i;
  flyTo(world.x[i], world.y[i], ZMAX, 0.3);
  const dur = reduceMotion ? 0 : 760, ease = 'cubic-bezier(.2,.7,.1,1)';
  const ins = `inset(${leaf.top}px ${innerWidth - leaf.right}px ${innerHeight - leaf.bottom}px ${leaf.left}px)`;
  pg.animate([{ clipPath: ins, opacity: reduceMotion ? 0 : 1 }, { clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 }], { duration: reduceMotion ? 160 : dur, easing: ease, fill: 'both' });
  const h1 = pg.querySelector('h1'), to = h1.getBoundingClientRect();
  if (from && !reduceMotion) {
    h1.style.transformOrigin = '0 0';
    h1.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.height / Math.max(1, to.height)})` }, { transform: 'none' }], { duration: dur, easing: ease });
  }
  for (const sel of ['.fig', '.kind', '.body', '.fibres', '.foot']) {
    const e2 = pg.querySelector(sel); if (e2) e2.animate([{ opacity: 0 }, { opacity: 0, offset: reduceMotion ? 0 : 0.55 }, { opacity: 1 }], { duration: reduceMotion ? 160 : dur + 200, fill: 'both' });
  }
  closeDetail();
  pg.scrollTop = 0;
}
function closePage() {
  if (!pageCtx) return;
  const pg = $('#page'), ctx = pageCtx; pageCtx = null; state.page = -1;
  const L = ctx.leaf, dur = reduceMotion ? 140 : 620;
  const ins = `inset(${L.top}px ${innerWidth - L.right}px ${innerHeight - L.bottom}px ${L.left}px)`;
  const an = pg.animate([{ clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 }, { clipPath: ins, opacity: 0.2 }], { duration: dur, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' });
  an.onfinish = () => { pg.hidden = true; pg.innerHTML = ''; };
  openDetail(ctx.i);
  flyTo(ctx.view[0], ctx.view[1], ctx.view[2], 0.35);
}

// ------------------------------------------------------------------------------ search
let results = [], resultSel = 0, searchIndex = null;
function openSearch() {
  const s = $('#search'); s.hidden = false; const inp = $('#search input'); inp.value = ''; inp.focus(); renderResults('');
}
function closeSearch() { $('#search').hidden = true; $('#search input').blur(); }
function runSearch(q) {
  if (!searchIndex) searchIndex = world.g.nodes.map((n) => n.label.toLowerCase());
  q = q.trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (let c = 0; c < world.C; c++) { const nm = world.g.clusters[c].name.toLowerCase(); if (nm.includes(q)) out.push({ c, score: 1e6 + (nm.startsWith(q) ? 1e5 : 0) }); }
  for (let i = 0; i < world.N; i++) {
    const L = searchIndex[i], k = L.indexOf(q); if (k < 0) continue;
    out.push({ i, score: (k === 0 ? 5000 : 0) + (world.g.nodes[i].ref ? 2000 : 0) + world.deg[i] });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 8);
}
function renderResults(q) {
  results = runSearch(q); resultSel = 0;
  $('#results').innerHTML = results.map((r, k) => r.c !== undefined
    ? `<li class="${k === 0 ? 'sel' : ''}"><span class="sc">${esc(world.g.clusters[r.c].name)}</span> <span class="how">nucleus, ${world.g.clusters[r.c].size} cells</span></li>`
    : `<li class="${k === 0 ? 'sel' : ''}"><span>${esc(world.g.nodes[r.i].label)}</span> <span class="how">${TYPE_NAMES[world.type[r.i]]} · ${esc(world.g.clusters[world.cl[r.i]].name)}</span></li>`).join('');
  $('#results').querySelectorAll('li').forEach((li, k) => li.addEventListener('mousedown', (e) => { e.preventDefault(); resultSel = k; goResult(); }));
}
function goResult() {
  const r = results[resultSel]; if (!r) return;
  closeSearch();
  if (r.c !== undefined) { deselect(); flyToCluster(r.c); }
  else select(r.i, true);
}
// a nucleus framed by its real extent (great cell included), between the title and the caption
function clusterView(c) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < world.N; i++) { if (world.cl[i] !== c) continue; const r = world.rad[i]; x0 = Math.min(x0, world.x[i] - r); x1 = Math.max(x1, world.x[i] + r); y0 = Math.min(y0, world.y[i] - r); y1 = Math.max(y1, world.y[i] + r); }
  const z = Math.min((state.W - 160) / (x1 - x0 + 40), (state.H - 260) / (y1 - y0 + 40), ZMAX);
  return [(x0 + x1) / 2, (y0 + y1) / 2 + (98 + (state.H - 232) / 2 - state.H / 2) / z, z];
}
function flyToCluster(c) { flyTo(...clusterView(c)); }
$('#search input').addEventListener('input', (e) => renderResults(e.target.value));
$('#search input').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
  else if (e.key === 'Enter') { e.preventDefault(); goResult(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); resultSel = (resultSel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(1, results.length);
    $('#results').querySelectorAll('li').forEach((li, k) => li.classList.toggle('sel', k === resultSel));
  }
});
function applyFocusParam(f) {
  const i = world.g.nodes.findIndex((n) => n.id === f || n.ref === f);
  if (i >= 0) { state.selected = i; applyFocus(i); openDetail(i); setView(...cellView(i)); return; }
  const c = world.g.clusters.findIndex((cc) => cc.name.toLowerCase() === f.toLowerCase() || cc.motif === f);
  if (c >= 0) setView(...clusterView(c));
}

// ------------------------------------------------------------------------------ legend
function toggleLegend() { state.legend = !state.legend; $('#legend').classList.toggle('on', state.legend); }
function buildLegend() {
  const s = world.g.stats;
  $('#legend-counts').textContent = `${fmt(world.N)} cells · ${fmt(world.E)} fibres · ${fmt(s.byKind.inferred)} pencilled · ${s.byKind.bridges} commissures`;
}

// ------------------------------------------------------------------------------ ambient
// Ambient: the camera rides an impulse along real fibres, cell to cell. Each leg is one real edge,
// travelled at reading pace with a carmine swelling at its head; on arrival the plate names the
// relation it has just followed, sometimes sets a real quotation, and re-inks a nucleus it enters.
// Every sixth leg it stands back to show the whole section, then dives in somewhere else.
const amb = { phase: 'idle', cell: -1, recent: [], legs: 0, t: 0, T: 0, e: -1, dir: 1, len: 0, fly: null, hold: 0, quoteAt: 0, quoteCell: -1, lastCl: -1 };
let ambRng = (Math.random() * 1e9) | 0;
const arand = () => { ambRng = (ambRng * 1664525 + 1013904223) >>> 0; return ambRng / 4294967296; };
function startAmbient() {
  state.ambient = true; document.body.classList.add('ambient');
  if (state.page >= 0) closePage();
  deselect(); closeSearch(); if (state.legend) toggleLegend();
  state.intro = -1;
  amb.startedAt = clock(); amb.legs = 0; amb.recent = [];
  amb.cell = nearestRealCell(state.cx, state.cy);
  amb.lastCl = world.cl[amb.cell];
  flyAmb(world.x[amb.cell], world.y[amb.cell], 2.3, 3.2);
  amb.phase = 'arrive'; amb.after = 'dwell'; amb.hold = 2.5;
}
function stopAmbient() {
  if (!state.ambient) return;
  if (clock() - amb.startedAt < 0.8) return;
  state.ambient = false; document.body.classList.remove('ambient');
  state.pulse = null; amb.phase = 'idle';
  hideCaption();
}
function userInput() {
  if (state.ambient) stopAmbient();
  if (state.intro >= 0) { state.intro = -1; if (state.selected < 0) applyFocus(state.hover); }
}
function nearestRealCell(x, y) {
  let b = -1, bd = Infinity;
  for (let i = 0; i < world.N; i++) { if (!world.isReal[i] || world.deg[i] < 2) continue; const d = Math.hypot(world.x[i] - x, world.y[i] - y); if (d < bd) { bd = d; b = i; } }
  return b < 0 ? 0 : b;
}
function flyAmb(x, y, z, T) {
  const a = { x: state.cx, y: state.cy, w: state.W / state.zoom }, b = { x, y, w: state.W / z };
  amb.fly = { path: vanWijk(a, b, 1.2), t: 0, T };
}
// a point at arc length s along edge e (samples run from source to target)
function edgePoint(e, s) {
  const off = world.eOff[e], cnt = world.eCnt[e], st = world.eStep[e], S = world.samples;
  const f = Math.max(0, Math.min(cnt - 1.001, s / st)), k = Math.floor(f), u = f - k;
  const a = (off + k) * 4, b = (off + k + 1) * 4;
  return [S[a] + (S[b] - S[a]) * u, S[a + 1] + (S[b + 1] - S[a + 1]) * u];
}
function pickFibre(i) {
  const nb = neighbours(i); if (!nb.length) return null;
  let tot = 0; const w = nb.map(([j, e]) => {
    let v = 1;
    if (world.isTract[e]) v *= 2.6;                       // journeys across the white matter
    if (world.isReal[j]) v *= 2.2;                        // towards something with words in it
    if (amb.recent.includes(j)) v *= 0.03;
    const L = world.eLen[e]; if (L < 30) v *= 0.25; if (L > 1600) v *= 0.4;
    tot += v; return v;
  });
  let r = arand() * tot; for (let k = 0; k < nb.length; k++) { r -= w[k]; if (r <= 0) return nb[k]; }
  return nb[nb.length - 1];
}
function beginLeg() {
  const p = pickFibre(amb.cell);
  if (!p) { jumpSomewhere(); return; }
  const [j, e] = p;
  amb.e = e; amb.next = j; amb.dir = world.src[e] === amb.cell ? 1 : -1; amb.len = world.eLen[e];
  amb.T = Math.max(4.8, Math.min(7.5, amb.len / 120)); amb.t = 0;
  amb.zoomTo = world.isTract[e] ? Math.max(fitZoom * 1.7, 1.25) : 2.6;
  amb.phase = 'travel';
  state.pulse = { e, s: amb.dir > 0 ? 0 : amb.len, dir: amb.dir };
}
function jumpSomewhere() {
  // stand back: the whole section, then dive to a far real cell
  const [fx, fy, fz] = farView();
  flyAmb(fx, fy, fz, 6.5);
  amb.phase = 'arrive'; amb.after = 'overview'; amb.hold = 4.5;
  figNo = figNo % 30 + 1;
  showCaption(`<div class="pl">Lám. ${roman(figNo)}</div><div class="nm">The whole section</div><div class="sm">${fmt(world.N)} cells, ${fmt(world.E)} fibres; ${world.g.stats.real ?? ''} of the cells are real records</div>`, 6);
}
function updateAmbient(dt) {
  if (!state.ambient) return;
  const time = clock();
  if (amb.fly) {
    const f = amb.fly; f.t = Math.min(1, f.t + dt / f.T);
    const p = f.path.at(ease5(f.t));
    state.cx = p.x; state.cy = p.y; state.zoom = state.W / p.w; state.logZ = state.targetLogZ = Math.log(state.zoom);
    if (f.t >= 1) amb.fly = null;
    return;
  }
  if (amb.phase === 'arrive') {
    amb.hold -= dt;
    state.cx += Math.sin(time * 0.071) * 9 / state.zoom * dt; state.cy += Math.cos(time * 0.053) * 6 / state.zoom * dt;
    if (amb.hold <= 0) {
      if (amb.after === 'overview') {
        // dive to a real cell far from here
        let best = -1, bd = -1;
        for (let k = 0; k < 40; k++) { const i = Math.floor(arand() * world.N); if (!world.isReal[i] || world.deg[i] < 3) continue; const d = Math.hypot(world.x[i] - world.x[amb.cell], world.y[i] - world.y[amb.cell]); if (d > bd) { bd = d; best = i; } }
        if (best >= 0) amb.cell = best;
        flyAmb(world.x[amb.cell], world.y[amb.cell], 2.4, 6);
        amb.phase = 'arrive'; amb.after = 'dwell'; amb.hold = 1.2;
        arriveAt(amb.cell, -1);
      } else if (amb.after === 'jump') jumpSomewhere(); else beginLeg();
    }
    return;
  }
  if (amb.phase === 'travel') {
    amb.t = Math.min(1, amb.t + dt / amb.T);
    const u = amb.t < 0.5 ? 2 * amb.t * amb.t : 1 - 2 * (1 - amb.t) * (1 - amb.t);     // ease in-out
    const s = amb.dir > 0 ? u * amb.len : (1 - u) * amb.len;
    state.pulse = { e: amb.e, s, dir: amb.dir };
    // the camera rides a little ahead of the impulse
    const look = Math.min(amb.len, 0.12 * state.W / state.zoom);
    const [px, py] = edgePoint(amb.e, Math.max(0, Math.min(amb.len, s + amb.dir * look * (1 - amb.t))));
    const k = 1 - Math.exp(-dt / 0.45);
    state.cx += (px - state.cx) * k; state.cy += (py - state.cy) * k;
    const kz = 1 - Math.exp(-dt / 1.3);
    state.logZ += (Math.log(amb.zoomTo) - state.logZ) * kz; state.zoom = Math.exp(state.logZ); state.targetLogZ = state.logZ;
    if (amb.t >= 1) {
      const from = amb.cell, e = amb.e;
      amb.cell = amb.next; amb.recent.push(amb.cell); if (amb.recent.length > 12) amb.recent.shift();
      amb.legs++;
      setTimeout(() => { if (state.pulse && state.pulse.e === e) state.pulse = null; }, 1600);
      arriveAt(amb.cell, e, from);
      amb.phase = 'arrive'; amb.after = 'dwell'; amb.hold = 2.6 + arand() * 1.4;
      if (amb.legs % 6 === 0) { amb.hold = 2.0; amb.after = 'jump'; }
    }
  }
}
// arrival: say what was followed (a true sentence about a real edge), re-ink a newly entered nucleus,
// and now and then set a real quotation from the cell (or its nucleus)
function arriveAt(i, e, from) {
  const c = world.cl[i];
  if (c !== amb.lastCl && state.decor) { R.start[c] = clock() + 0.25; R.redraw[c] = 1; amb.redrawC = c; amb.redrawEnd = clock() + 0.25 + 3.4; }
  amb.lastCl = c;
  figNo = figNo % 30 + 1;
  const nm = (k) => `<em>${esc(world.g.nodes[k].label)}</em>`;
  let line;
  if (e >= 0) {
    const kind = world.ek[e], ep = world.t.edgeProvenance[e];
    const hand = kind === KIND.inferred ? `pencilled by ${PROV_WORDS[ep]} at confidence ${world.t.edgeConfidence[e].toFixed(2)}` : ep === 1 ? 'in her hand' : ep === 0 ? 'from the book' : `inked by ${PROV_WORDS[ep]}`;
    const verb = world.isTract[e] ? (kind === KIND.bridges ? 'across a commissure' : 'through the white matter') : 'within the nucleus';
    line = `from ${nm(from)} ${verb}, along ${KIND_NAMES[kind] === 'inferred' ? 'an inference' : 'a relation of ' + KIND_NAMES[kind]} ${hand}, to ${nm(i)}`;
  } else line = `${nm(i)}, in the nucleus of ${esc(world.g.clusters[c].name)}`;
  showCaption(`<div class="pl">Lám. ${roman(figNo)} · ${esc(world.g.clusters[c].name)}</div><div class="rl">${line}</div>`, 3.4);
  if (world.isReal[i] && (amb.legs % 2 === 0 || e < 0)) { amb.quoteAt = clock() + 3.2; amb.quoteCell = i; }
}
function ambientQuotes() {
  if (!state.ambient || !amb.quoteAt || clock() < amb.quoteAt) return;
  amb.quoteAt = 0;
  const q = quoteOf(amb.quoteCell);
  if (q) { showCaption(`<div class="q">${esc(q.text).replace(/\*(.+?)\*/g, '<em>$1</em>')}</div><div class="who">— ${esc(q.who)}</div>`, 6); if (amb.phase === 'arrive') amb.hold = Math.max(amb.hold, 5.5); }
}
function quoteOf(i) {
  const ref = world.g.nodes[i].ref; if (!ref) return null;
  const ty = A.typeOf(ref), it = A.get(ref);
  let text = '', who = '';
  try {
    if (ty === 'motif') { text = it.gloss; who = `her gloss on ${it.name}`; }
    else if (ty === 'annotation') { text = it.note || it.quote; who = it.note ? `her note, ${A.formatDate(it.date)}` : A.label(it.target); }
    else if (ty === 'memory') { text = (it.text || [])[0] || ''; who = `${it.kind}, ${A.formatDate(it.date)}`; }
    else if (ty === 'hypothesis') { text = it.claim; who = `hypothesis, ${it.status}`; }
    else if (ty === 'work') { text = it.note || ''; who = `${A.label(ref)}, her note on the shelf`; }
    else { text = A.textOf(ref) || ''; who = A.label(ref); }
  } catch (err) { return null; }
  text = (text || '').replace(/\s+/g, ' ').trim();
  if (text.length > 230) { const cut = text.slice(0, 230); const m = cut.match(/^(.{80,}?[.;:!?])\s/); text = m ? m[1] : cut.replace(/\s+\S*$/, '') + ' …'; }
  return text ? { text, who } : null;
}
let capTimer = 0;
function showCaption(html, secs) {
  const el = $('#ambient-caption'); el.classList.remove('on');
  clearTimeout(capTimer);
  setTimeout(() => { el.innerHTML = html; el.classList.add('on'); capTimer = setTimeout(() => el.classList.remove('on'), secs * 1000); }, 900);
}
function hideCaption() { $('#ambient-caption').classList.remove('on'); }
let flashT = 0;
function flash(msg) { const el = $('#flash'); el.textContent = msg; el.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.remove('on'), 2200); }

// ------------------------------------------------------------------------------ entering from where you were
// The plate opens on the cell of the thing just read (?from=<id>, else her latest journal entry), held
// in carmine, and the section develops outward from its nucleus while the camera pulls back.
function lastRead() {
  if (PARAM.from) { const k = world.g.nodes.findIndex((n) => n.id === PARAM.from || n.ref === PARAM.from); if (k >= 0) return k; }
  let best = -1, bid = '';
  for (let i = 0; i < world.N; i++) { const r = world.g.nodes[i].ref; if (r && /^h-\d{4}-\d\d-\d\d$/.test(r) && r <= 'h-2026-12-14' && r > bid && world.deg[i] > 0) { bid = r; best = i; } }
  return best;
}
function startIntro() {
  const i = lastRead(); if (i < 0) return;
  state.intro = i; applyFocus(i);
  setView(world.x[i], world.y[i], 5.2);
  const now = clock(), c0 = world.cl[i];
  if (state.grow) for (let c = 0; c < world.C; c++) R.start[c] = now + 0.1 + Math.hypot(world.cx[c] - world.cx[c0], world.cy[c] - world.cy[c0]) / 700;
  flash(`from where you were reading: ${world.g.nodes[i].label}`);
  setTimeout(() => { if (state.intro === i && !state.fly && state.selected < 0 && !state.ambient) flyTo(...farView(), 1.25); }, reduceMotion ? 200 : 1500);
  setTimeout(() => { if (state.intro === i) { state.intro = -1; if (state.selected < 0) applyFocus(state.hover); } }, 6500);
}

// ------------------------------------------------------------------------------ the Golgi stain (middle magnification)
// Between the section and the figure, a nucleus would otherwise be a blot. As in Golgi's method, only
// a fraction of the arbours takes the stain: every great cell, each nucleus's chief cell, fascicle and lobe bundle, and a
// fixed, declared 1 in 8 of the other cells' arbours. The rest stay as faint tone, and any cell you
// hover is stained whole. The fraction is printed on the plate.
const G_MID = 0.125;
let rankSorted = null;
function golgiAt(z) {
  const a = fitZoom * 1.15, b = Math.max(fitZoom * 1.8, a + 0.2);
  if (z <= a) return 1;
  if (z < 4.2) return 1 + (G_MID - 1) * smooth(a, b, z);
  return G_MID + (1 - G_MID) * smooth(4.2, 6.5, z);
}
function updateStain() {
  const g = state.golgi, el = $('#stain');
  const op = Math.max(0, Math.min(1, (1 - g) / (1 - G_MID) * 1.3));
  el.style.opacity = op.toFixed(2);
  if (op < 0.01) return;
  let lo = 0, hi = rankSorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rankSorted[m] < g) lo = m + 1; else hi = m; }
  const k = lo;
  const txt = `Golgi impregnation at this magnification: ${fmt(k)} of ${fmt(world.E)} fibres take the stain — every great cell, each nucleus’s chief cell, fascicle and lobe bundle, and ${g < 0.2 ? 'one arbour in eight' : 'a growing share'} of the rest, which stay as tone. Hover a cell to stain it whole.`;
  if (el._t !== txt) { el.textContent = txt; el._t = txt; }
}

// ------------------------------------------------------------------------------ lobe names (middle level)
const lobeEls = [];
function buildLobeLabels() {
  const host = $('#lobes');
  world.lobes.forEach((L, k) => {
    if (L.head < 0 || L.n < 18) return;
    const el = document.createElement('div');
    el.className = 'lobe';
    el.innerHTML = `<span class="ab">lob.</span> <span class="t">${esc(world.g.nodes[L.head].label)}</span>`;
    el._k = k; host.appendChild(el); lobeEls.push(el);
  });
}
function lobeOpacity() { const z = state.zoom; if (state.intro >= 0 && state.fly) return 0; return smooth(0.8, 1.1, z) * (1 - smooth(2.9, 3.8, z)); }
function placeLobeLabels() {
  const op = lobeOpacity();
  $('#lobes').style.opacity = op.toFixed(3);
  if (op < 0.01) { for (const el of lobeEls) el._rect = null; return; }
  const placed = [];
  if (clusterNameOpacity() > 0.25) for (const el of clusterEls) if (el._rect) placed.push(el._rect);   // nucleus names first
  const order = lobeEls.slice().sort((a, b) => world.lobes[b._k].n - world.lobes[a._k].n);
  for (const el of order) {
    const L = world.lobes[el._k];
    const [sx, sy] = toScreen(L.x, L.y - L.r);
    const w = el._w || (el._w = el.offsetWidth || 120), h = 16;
    const x0 = sx - w / 2, y0 = sy + 3, x1 = x0 + w, y1 = y0 + h;
    const off = x1 < 0 || x0 > state.W || y1 < 0 || y0 > state.H;
    const hit = off || placed.some((p) => x0 < p[2] + 8 && x1 > p[0] - 8 && y0 < p[3] + 2 && y1 > p[1] - 2);
    el.style.visibility = hit ? 'hidden' : 'visible';
    el._rect = hit ? null : [x0, y0, x1, y1];
    if (!hit) { placed.push(el._rect); el.style.transform = `translate3d(${x0.toFixed(1)}px, ${y0.toFixed(1)}px, 0)`; }
  }
}
function updateDecorFlash() {
  if (state.flashT < 0) return 0;
  const t = clock() - state.flashT;
  if (t > 0.86) { decorOff(); return 0; }
  return t < 0.12 ? t / 0.12 : t < 0.44 ? 1 : Math.max(0, 1 - (t - 0.44) / 0.4);
}

// ------------------------------------------------------------------------------ HUD
const ft = new Float32Array(120); let fti = 0, hudT = 0;
function updateHud(dt) {
  ft[fti++ % 120] = dt * 1000;
  if (!state.hud || (hudT += dt) < 0.25) return; hudT = 0;
  const arr = Array.from(ft).filter((v) => v > 0).sort((a, b) => a - b);
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length, p95 = arr[Math.floor(arr.length * 0.95)] || 0;
  $('#hud').innerHTML = `frame ${avg.toFixed(2)} ms · p95 ${p95.toFixed(2)} · gpu ${R.timer ? R.gpuMs.toFixed(2) + ' ms' : 'n/a'}<br>` +
    `${state.W * state.dpr}×${state.H * state.dpr} · z ${state.zoom.toFixed(2)} px/u · ${fmt(world.N)} cells · ${fmt(world.E)} fibres · ${fmt(world.S_COUNT)} samples · build ${window.__neural.buildMs.toFixed(0)} ms`;
}
$('#hud').hidden = !state.hud;

// ------------------------------------------------------------------------------ frame
function frame(now) {
  const dt = Math.min(0.05, Math.max(0.0005, (now - lastT) / 1000)); lastT = now; frameDt = dt;
  state.time = clock();
  updateAmbient(dt); ambientQuotes();
  updateCamera(dt);
  updateHover(dt);
  // focus amount eases
  const want = currentFocus() >= 0 ? 1 : 0;
  state.focusOn += (want - state.focusOn) * (1 - Math.exp(-dt / 0.12));
  if (Math.abs(state.focusOn - want) < 0.002) state.focusOn = want;
  R.updateFocus(dt);
  if (amb.redrawC !== undefined && state.time > amb.redrawEnd) { R.redraw[amb.redrawC] = 0; amb.redrawC = undefined; }
  // tissue tone eases out when decoration is off? no: it is data and stays.
  state.golgi = golgiAt(state.zoom); state.golgiFaint = 0.09;
  const flashV = updateDecorFlash();
  const P = state.pulse;
  R.draw({ cx: state.cx, cy: state.cy, zoom: state.zoom, time: state.time, decor: state.decor, grow: state.grow, focusOn: state.focusOn, dark: state.dark, tissue: state.tissue,
    golgi: state.golgi, golgiFaint: state.golgiFaint, flash: flashV, pulseE: P ? P.e : -1, pulseS: P ? P.s : 0, pulseDir: P ? P.dir : 1, pulseOn: P ? 1 : 0 });
  const capOp = 1 - smooth(1.2, 1.45, state.zoom / fitZoom);
  $('#caption').style.opacity = capOp.toFixed(3);
  if (now - lastDeclutter > 120) { lastDeclutter = now; if (clusterNameOpacity() > 0.01) planClusterNames(); placeClusterLabels(); placeLobeLabels(); declutter(); updateStain(); }
  placeClusterLabels();
  placeLobeLabels();
  placeLabels();
  updateHud(dt);
  requestAnimationFrame(frame);
}

// fonts first (label measuring), then build after the title has painted
Promise.race([
  Promise.all(['italic 13px "Old Standard TT"', '13px "Old Standard TT"', '17px "Reenie Beanie"', '14px "IM Fell English SC"'].map((f) => document.fonts.load(f))),
  new Promise((r) => setTimeout(r, 1200)),
]).then(() => requestAnimationFrame(() => setTimeout(boot, 30)));
