// DISPERSION — the band (navigation), the router, the light (ground glide), and global keys.
import { BAND, VOICES, voiceInk, voiceIso, AGENTS } from './tokens.js';
import { mix, oklch } from './color.js';
import { quantise, paint, BAYER8 } from './process.js';

const A = window.ALEXANDRIA;
export const state = { night: false, luma: false, atmosphere: true, route: null, sub: null, surface: null, pos: null };
const listeners = new Set();
export const onLight = f => (listeners.add(f), () => listeners.delete(f));

const ROUTES = {
  library: () => import('./library.js'),
  reader: () => import('./reader.js'),
  summon: () => import('./reader.js'),
  studio: () => import('./studio.js'),
  'human-memory': () => import('./memory.js'),
  'agent-memory': () => import('./agents.js'),
  discovery: () => import('./discovery.js'),
  graph: () => import('./graph.js'),
};
const ORDER = ['library', 'human-memory', 'studio', 'reader', 'summon', 'agent-memory', 'discovery', 'graph'];

export const labCss = c => `oklab(${c.lab[0].toFixed(4)} ${c.lab[1].toFixed(4)} ${c.lab[2].toFixed(4)})`;

export function positionFor(route, sub) {
  if (route === 'agent-memory') return BAND.find(b => b.id === (sub || 'claude'));
  return BAND.find(b => b.id === route) || BAND[0];
}
export function lightOf(pos, night = state.night) { return (night && pos.night) ? pos.night : pos.day; }

// ── the light: ground + ink as CSS custom properties (interpolated in OKLab by the browser) ──
export function setLight(ground, ink, extra = {}) {
  const r = document.documentElement.style;
  r.setProperty('--ground', labCss(ground));
  r.setProperty('--ink', labCss(ink));
  // the ink at lower *density* for secondary type: a mix toward the ground, never a transparent grey
  r.setProperty('--ink-2', labCss(mix(ink, ground, 0.2)));
  r.setProperty('--ink-3', labCss(mix(ink, ground, 0.3)));
  // on a dark ground the same chroma reads as mud: dark highlights need ~1.7x the chroma to be seen as hue
  const kc = ground.L < 0.45 ? 1.7 : 1;
  for (const v of ['human', ...AGENTS]) {
    r.setProperty('--v-' + v, labCss(voiceInk(v, ground)));
    r.setProperty('--iso-' + v, labCss(voiceIso(v, ground, (v === 'human' ? 0.075 : 0.07) * kc)));
  }
  r.setProperty('--iso-human-2', labCss(voiceIso('human', ground, 0.11 * kc)));
  r.setProperty('--iso-human-hot', labCss(voiceIso('human', ground, 0.16 * kc)));
  r.setProperty('--sel', labCss(oklch(ground.L, 0.09, ground.L < 0.6 ? 200 : 200)));
  r.setProperty('--call-hover', labCss(mix(ink, ground, 0.22)));
  for (const [k, v] of Object.entries(extra)) r.setProperty(k, typeof v === 'string' ? v : labCss(v));
  state.ground = ground; state.ink = ink;
  document.body.classList.toggle('dark-ground', ground.L < 0.6);
  listeners.forEach(f => f({ ground, ink }));
}

// ── the band ──
const bandStrip = document.getElementById('band-strip');
const bandLabels = document.getElementById('band-labels');
function bandColour(p) {
  // the band always shows each position's day light at full presence; library = whole spectrum
  return p.day.ground;
}
function drawBand() {
  const W = Math.ceil(innerWidth / 2), H = 5; // 2-px cells
  const n = BAND.length, seg = W / n;
  const cols = BAND.map(bandColour);
  const lv = new Uint8Array(W * H), palette = [];
  // build per-column colour by dithering between neighbouring positions across a soft seam
  const data = [];
  for (let x = 0; x < W; x++) {
    const f = x / seg - 0.5, i = Math.floor(f), t = f - i;
    for (let y = 0; y < H; y++) {
      let a = Math.max(0, Math.min(n - 1, i)), b = Math.max(0, Math.min(n - 1, i + 1));
      // library segment: the whole spectrum
      const seam = Math.max(0, Math.min(1, (t - 0.62) / 0.38)); // flat for most of the segment, dithered seam
      const pick = seam > BAYER8[y & 7][x & 7] ? b : a;
      let c = cols[pick];
      if (BAND[pick].id === 'library') {
        const lx = (x - pick * seg) / seg; c = oklch(0.72, 0.2, 20 + lx * 320);
        // quantise the spectrum into 12 steps via ordered dither
        const hf = lx * 12, hb = Math.floor(hf);
        const h = (hb + ((hf - hb) > BAYER8[y & 7][(x + 3) & 7] ? 1 : 0)) / 12;
        c = oklch(0.72, 0.2, 20 + h * 320);
      }
      data.push(c);
    }
  }
  if (!W || !H) return;
  bandStrip.width = W; bandStrip.height = H;
  const ctx = bandStrip.getContext('2d'), img = ctx.createImageData(W, H);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) { const c = data[x * H + y], i = (y * W + x) * 4; img.data[i] = c.rgb[0]; img.data[i + 1] = c.rgb[1]; img.data[i + 2] = c.rgb[2]; img.data[i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  bandStrip.style.width = W * 2 + 'px'; bandStrip.style.height = H * 2 + 'px';
  bandLabels.innerHTML = BAND.map((p, i) => `<a href="#${p.route}" data-pos="${p.id}" style="left:${((i + 0.5) / n * 100).toFixed(3)}%"><i></i><span>${p.key ? `<b>${p.key}</b>` : ''}${p.label}</span></a>`).join('');
  markBand();
}
function markBand() {
  bandLabels.querySelectorAll('a').forEach(a => a.classList.toggle('here', state.pos && a.dataset.pos === state.pos.id));
}

// ── router ──
let current = null, currentKey = '', busy = Promise.resolve();
async function go() {
  const raw = location.hash.slice(1) || 'library';
  const [route, ...rest] = raw.split('/');
  const sub = rest.join('/') || null;
  if (!ROUTES[route]) { location.hash = '#library'; return; }
  const key = route + '/' + (sub || '');
  if (key === currentKey) return;
  const prevRoute = state.route;
  currentKey = key;
  busy = busy.then(async () => {
    const mod = await ROUTES[route]();
    const stage = document.getElementById('stage');
    // same module, new sub-route: let it handle it in place if it can
    if (current && current.mod === mod && mod.update && (prevRoute === route || (mod.sameFamily && mod.sameFamily(prevRoute, route)))) {
      state.route = route; state.sub = sub; state.pos = positionFor(route, sub); markBand();
      await mod.update({ route, sub, prev: prevRoute });
      return;
    }
    const pos = positionFor(route, sub);
    const outgoing = stage.firstElementChild;
    if (current && current.mod.unmount) { try { current.mod.unmount(); } catch (e) { console.error(e); } }
    if (outgoing) { outgoing.classList.add('leaving'); await wait(prevRoute ? 160 : 0); outgoing.remove(); }
    state.route = route; state.sub = sub; state.pos = pos; markBand();
    document.body.dataset.route = route;
    const el = document.createElement('section'); el.className = 'surface s-' + route; stage.appendChild(el);
    const L = lightOf(pos); setLight(L.ground, L.ink);
    current = { mod };
    await mod.mount(el, { route, sub, prev: prevRoute, state });
    requestAnimationFrame(() => el.classList.add('in'));
  }).catch(e => { console.error(e); });
}
export const wait = ms => new Promise(r => setTimeout(r, ms));
export function navigate(hash) { if (location.hash !== hash) location.hash = hash; else go(); }

// ── global keys ──
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('[contenteditable="true"], input, textarea')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k >= '1' && k <= '8') { navigate('#' + ORDER[+k - 1]); e.preventDefault(); return; }
  if (k === '[' || k === ']') {
    const i = BAND.findIndex(p => p === state.pos), j = Math.max(0, Math.min(BAND.length - 1, i + (k === ']' ? 1 : -1)));
    navigate('#' + BAND[j].route); return;
  }
  if (k === 'n' || k === 'N') { toggleNight(); return; }
  if (k === 'l' || k === 'L') { state.luma = !state.luma; document.body.classList.toggle('luma', state.luma); foot(); return; }
});
export function toggleNight(force) {
  state.night = force ?? !state.night;
  document.body.classList.toggle('night', state.night); document.body.classList.toggle('day', !state.night);
  const L = lightOf(state.pos); setLight(L.ground, L.ink); foot();
}

// the foot: a one-line legend of the global keys, set like an instrument readout
export function foot(extra) {
  const f = document.getElementById('foot');
  if (extra !== undefined) f.dataset.extra = extra;
  f.innerHTML = `<span>${f.dataset.extra || ''}</span><span class="keys"><b>1–8</b> places <b>[ ]</b> along the band <b>N</b> ${state.night ? 'day' : 'night'} <b>L</b> ${state.luma ? 'colour' : 'luma only'}</span>`;
}

const params = new URLSearchParams(location.search);
if (params.get('night') === '1') { state.night = true; document.body.classList.add('night'); document.body.classList.remove('day'); }
if (params.get('luma') === '1') { state.luma = true; document.body.classList.add('luma'); }
addEventListener('hashchange', go);
// --k: the reading leaf scales with the window (1 at 1600 px and below, up to 1.32 at 2112 px and above), so a
// large screen gets a larger page, not a larger empty field. Measure (characters per line) is unchanged.
const setK = () => document.documentElement.style.setProperty('--k', Math.max(1, Math.min(1.32, innerWidth / 1600)).toFixed(3));
setK();
let rz; addEventListener('resize', () => { setK(); clearTimeout(rz); rz = setTimeout(drawBand, 120); });
document.fonts.load('400 19px "Roboto Serif"').then(() => document.fonts.load('italic 400 19px "Roboto Serif"')).finally(() => {
  drawBand(); foot(); go();
});
window.__dispersion = state;
