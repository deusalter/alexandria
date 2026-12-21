// gallery.js — the wall, the stage, the chrome-free solo view and the measurement modes.
//   index.html                 the wall (live tiles; only visible ones animate)
//   index.html#marbling        one study on the stage with live controls
//   index.html?solo=marbling   chrome-free fullscreen (screenshots, video, iframes)
//       &p.comb=0.4 &preset=safe &seed=7 &frozen=1 &t=12 &bare=1 &auto=0 &warm=0 &scale=0.5
//   index.html?bench=1         measure every study at the current window size and log a table
import { mount, capabilities, uniformName } from './runtime.js';
import { studies, groups } from './studies/index.js';
import { PASSAGES, SOURCES } from './textures.js';

const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') n.className = v; else if (k === 'html') n.innerHTML = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v); }
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
};
const byId = Object.fromEntries(studies.map((s) => [s.id, s]));
const num = (s) => String(studies.indexOf(s) + 1).padStart(2, '0');
const query = new URLSearchParams(location.search);
const firstSentence = (t) => { const m = /^(.*?[.!?])(\s|$)/.exec(t); return m ? m[1] : t; };

// ───────────────────────────────────────────── theme
const root = document.documentElement;
$('#theme')?.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('alx-materials-theme', root.dataset.theme); } catch {}
});

// ───────────────────────────────────────────── the wall
const ROWS = { 1: [['s8', 'low']], 2: [['s7'], ['s5']], 3: [['s5'], ['s4'], ['s3']], 4: [['s3'], ['s5'], ['s4']], 5: [['s4'], ['s3'], ['s5']] };
function layout(n) {            // editorial rhythm: rows of three with rotating widths, remainders made wide
  const out = []; let i = 0, flip = 0;
  while (n - i > 0) {
    const left = n - i;
    if (left === 1) { out.push(['s8', 'low']); i += 1; }
    else if (left === 2 || left === 4) { out.push(...(flip % 2 ? [['s5'], ['s7']] : [['s7'], ['s5']])); i += 2; }
    else { out.push(...ROWS[3 + (flip % 3)]); i += 3; }
    flip++;
  }
  return out;
}
const tiles = new Map();
function buildWall() {
  const toc = $('#toc'), plates = $('#plates');
  for (const g of groups) {
    const list = studies.filter((s) => s.group === g.name);
    if (!list.length) continue;
    plates.append(el('div', { class: 'group' }, g.name, el('em', {}, g.gloss)));
    const spans = layout(list.length);
    list.forEach((s, i) => {
      toc.append(el('a', { href: '#' + s.id }, el('b', {}, num(s)), el('span', {}, s.title), el('i', {}, g.short)));
      const canvas = el('canvas', { 'aria-label': s.title });
      const fig = el('a', { class: 'plate ' + spans[i].join(' '), href: '#' + s.id, id: 'plate-' + s.id },
        el('div', { class: 'frame' }, canvas),
        el('figcaption', {}, el('span', { class: 'no' }, num(s)), el('h2', {}, s.title), el('p', { class: 'job' }, s.job), el('p', { class: 'gist' }, firstSentence(s.note))));
      plates.append(fig);
      tiles.set(s.id, { canvas, study: s, handle: null });
    });
  }
  // mount lazily, as plates approach the viewport; the runtime pauses whatever is off-screen
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const t = [...tiles.values()].find((x) => x.canvas === e.target);
      if (t && !t.handle) t.handle = mount(t.canvas, t.study, { ...(t.study.thumb || {}) }, { shared: true, thumb: true, autoPointer: !!t.study.pointer && t.study.autoPointer !== false, fps: 40, maxDpr: 1.5 });
      io.unobserve(e.target);
    }
  }, { rootMargin: '300px' });
  for (const t of tiles.values()) io.observe(t.canvas);
  const c = capabilities();
  $('#caps').textContent = `${c.renderer.replace(/ANGLE \(|\)$/g, '').slice(0, 80)} · float targets ${c.floatRT ? 'yes' : 'no'} · GPU timer ${c.timerQuery ? 'yes' : 'no'}`;
}

// ───────────────────────────────────────────── the stage
const stage = $('#stage'), panel = $('#panel'), demo = $('#demo');
let cur = null;      // { study, handle, canvas }

function freshCanvas() {      // a destroyed mount loses its GL context, so every opening gets a new canvas
  const old = $('#stage-canvas'), c = el('canvas', { id: 'stage-canvas' });
  old.replaceWith(c); return c;
}

function open(id, o = {}) {
  const study = byId[id];
  if (!study) return close();
  if (cur) cur.handle.destroy();
  const canvas = freshCanvas();
  stage.hidden = false; document.body.style.overflow = 'hidden';
  // with reading text laid over it, a ground is shown at its legibility-safe preset (bare=1 shows the expressive default)
  const demoPreset = study.demo && !o.bare && study.demo.preset && study.presets?.[study.demo.preset];
  const params = { ...(demoPreset || {}), ...(o.params || {}) };
  const handle = mount(canvas, study, params, { measure: true, autoPointer: o.auto ?? (!!study.pointer && study.autoPointer !== false), seed: o.seed, frozen: o.frozen, time: o.time, warmup: o.warm, scale: o.scale, maxDpr: o.maxDpr ?? 2 });
  cur = { study, handle, canvas, seed: o.seed ?? study.seed ?? 1 };
  window.__m = handle;
  for (const t of tiles.values()) if (t.handle) t.handle.visible = false;      // the wall rests while the stage is up
  buildPanel();
  buildDemo(o.bare);
}
function close() {
  if (cur) { cur.handle.destroy(); cur = null; }
  stage.hidden = true; document.body.style.overflow = '';
  for (const t of tiles.values()) if (t.handle) { t.handle.visible = true; t.handle.resize(); }
}

const fmt = (p, v) => (p.step && p.step >= 1 ? String(Math.round(v)) : (+v).toFixed(2));
function snippet() {
  const { study, handle, seed } = cur;
  const diff = Object.entries(handle.params).filter(([k, v]) => study.params[k] && String(v) !== String(study.params[k].value));
  const pr = diff.length ? `{ ${diff.map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v}'` : v}`).join(', ')} }` : '{}';
  const opts = [];
  if (handle.frozen) opts.push('frozen: true');
  if (seed !== (study.seed ?? 1)) opts.push(`seed: ${seed}`);
  return `import { mount } from '/design/studies/shaders/runtime.js';\nimport ${study.id} from '/design/studies/shaders/studies/${study.id}.js';\nconst m = mount(document.querySelector('canvas'), ${study.id}, ${pr}${opts.length ? `, { ${opts.join(', ')} }` : ''});`;
}

function buildPanel() {
  const { study, handle } = cur;
  const i = studies.indexOf(study), prev = studies[(i + studies.length - 1) % studies.length], next = studies[(i + 1) % studies.length];
  const snip = el('pre', { class: 'snip' });
  const refresh = () => { snip.textContent = snippet(); scheduleMeasure(); };
  const rows = [], inputs = {};
  for (const [k, p] of Object.entries(study.params || {})) {
    const label = el('label', { title: `${k} → ${uniformName(k)}` }, p.label || k);
    if (p.type === 'select') {
      const sel = el('select', { onchange: () => { handle.set(k, +sel.value); refresh(); } }, p.options.map((o, j) => el('option', { value: j, selected: j === handle.params[k] }, o)));
      inputs[k] = (v) => { sel.value = v; };
      rows.push(el('div', { class: 'row' }, label, sel));
    } else if (p.type === 'color') {
      const out = el('output', {}, handle.params[k]);
      const inp = el('input', { type: 'color', value: handle.params[k], oninput: () => { handle.set(k, inp.value); out.textContent = inp.value; refresh(); } });
      inputs[k] = (v) => { inp.value = v; out.textContent = v; };
      rows.push(el('div', { class: 'row' }, label, inp, out));
    } else {
      const out = el('output', {}, fmt(p, handle.params[k]));
      const inp = el('input', { type: 'range', min: p.min ?? 0, max: p.max ?? 1, step: p.step ?? 0.01, value: handle.params[k], oninput: () => { handle.set(k, +inp.value); out.textContent = fmt(p, +inp.value); refresh(); } });
      inputs[k] = (v) => { inp.value = v; out.textContent = fmt(p, v); };
      rows.push(el('div', { class: 'row' }, label, inp, out));
    }
  }
  const apply = (patch) => { handle.set(patch); for (const [k, v] of Object.entries(patch)) inputs[k]?.(v); refresh(); };
  const defaults = Object.fromEntries(Object.entries(study.params || {}).map(([k, p]) => [k, p.value]));
  const presets = el('div', { class: 'presets' }, el('button', { onclick: () => apply(defaults) }, 'default'),
    Object.entries(study.presets || {}).map(([name, patch]) => el('button', { onclick: () => apply({ ...defaults, ...patch }) }, name === 'safe' ? 'behind text' : name)));
  const freezeBtn = el('button', { 'aria-pressed': String(handle.frozen), onclick: () => toggleFreeze() }, 'freeze');
  cur.freezeBtn = freezeBtn; cur.refresh = refresh;
  const perf = el('p', { class: 'perf' }, 'measuring…');
  cur.perf = perf;
  panel.replaceChildren(
    el('div', { class: 'p-top' }, el('button', { onclick: () => { location.hash = ''; } }, '← wall'), el('span', {}, `${num(study)} / ${String(studies.length).padStart(2, '0')}`),
      el('span', { class: 'p-nav' }, el('button', { onclick: () => { location.hash = prev.id; }, title: prev.title }, 'prev'), el('button', { onclick: () => { location.hash = next.id; }, title: next.title }, 'next'))),
    el('h2', {}, study.title), el('p', { class: 'job' }, study.job), el('p', { class: 'note' }, study.note),
    study.legible ? el('p', { class: 'legible' }, el('b', {}, 'Behind text'), study.legible) : null,
    el('div', { class: 'sect' }, 'Parameters', el('span', {}, `seed ${cur.seed}`)), ...rows,
    el('div', { class: 'sect' }, 'Presets'), presets,
    el('div', { class: 'sect' }, 'Control'),
    el('div', { class: 'acts' }, freezeBtn, el('button', { onclick: () => reseed() }, 'reseed'), el('button', { onclick: () => handle.reset() }, 'restart'),
      el('button', { onclick: () => stage.classList.add('bare') }, 'hide panel'), el('a', { href: `?solo=${study.id}`, target: '_blank' }, 'solo ↗')),
    el('div', { class: 'sect' }, 'Cost'), perf,
    el('div', { class: 'sect' }, 'Use', el('button', { class: 'copy', onclick: (e) => { navigator.clipboard?.writeText(snip.textContent); e.target.textContent = 'copied'; setTimeout(() => { e.target.textContent = 'copy'; }, 1200); } }, 'copy')), snip,
  );
  refresh();
}
function toggleFreeze() { if (!cur) return; const h = cur.handle; h.frozen ? h.play() : h.freeze(); cur.freezeBtn?.setAttribute('aria-pressed', String(h.frozen)); cur.refresh?.(); }
function reseed() { if (!cur) return; cur.seed = 1 + Math.floor(Math.random() * 9998); cur.handle.setSeed(cur.seed); const s = $('.sect span', panel); if (s) s.textContent = `seed ${cur.seed}`; cur.refresh?.(); }
setInterval(() => {
  if (!cur || !cur.perf) return;
  const s = cur.handle.stats, h = cur.handle;
  const px = `${h.w}×${h.h}`;
  cur.perf.textContent = s.gpuMs != null ? `GPU ${s.gpuMs.toFixed(2)} ms / frame at ${px} (timer query) · ${(s.gpuMs / 16.67 * 100).toFixed(0)}% of a 60 fps frame`
    : `CPU submit ${s.cpuMs.toFixed(2)} ms at ${px}; no GPU timer here — run ?bench=1`;
}, 500);

// ───────────────────────────────────────────── reading demo + contrast measurement
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const relLum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const hexLum = (h) => { const n = parseInt(h.slice(1), 16); return relLum((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export function measureGround(handle, box) {
  const cr = handle.canvas.getBoundingClientRect(), r = box.getBoundingClientRect();
  const img = handle.readPixels(r.left - cr.left, r.top - cr.top, r.width, r.height);
  if (!img) return null;
  const d = img.data; let lo = 1, hi = 0, sum = 0, n = 0;
  const hist = new Uint32Array(1024);
  for (let i = 0; i < d.length; i += 4) { const L = relLum(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255); if (L < lo) lo = L; if (L > hi) hi = L; sum += L; n++; hist[Math.min(1023, (L * 1023) | 0)]++; }
  const pct = (q) => { let a = 0; for (let i = 0; i < 1024; i++) { a += hist[i]; if (a >= n * q) return i / 1023; } return 1; };
  return { lo, hi, mean: sum / n, p1: pct(0.01), p99: pct(0.99) };
}
let measureTimer = 0;
function scheduleMeasure() { clearTimeout(measureTimer); measureTimer = setTimeout(doMeasure, 420); }
function doMeasure() {
  if (!cur || demo.hidden) return;
  const box = $('.reading', demo), out = $('.measure', demo);
  if (!box) return;
  const g = measureGround(cur.handle, box);
  if (!g) return scheduleMeasure();
  const dark = g.mean < 0.18, ink = dark ? cur.study.demo.inkNight || '#D9D5C8' : cur.study.demo.ink || '#26221E';
  box.style.color = ink;
  const Lt = hexLum(ink), worst = dark ? ratio(Lt, g.p99) : ratio(Lt, g.p1), mean = ratio(Lt, g.mean), abs = dark ? ratio(Lt, g.hi) : ratio(Lt, g.lo);
  const flat = ratio(Lt, dark ? g.p1 : g.p99);
  out.textContent = `Measured behind this block — body ${ink} on the live ground: mean ${mean.toFixed(1)}:1 · 1st-percentile pixel ${worst.toFixed(1)}:1 · single worst pixel ${abs.toFixed(1)}:1 · ground luminance ${(g.p1 * 100).toFixed(1)}–${(g.p99 * 100).toFixed(1)}%`;
  window.__contrast = { id: cur.study.id, ink, mean: +mean.toFixed(2), p1: +worst.toFixed(2), worst: +abs.toFixed(2), cleanest: +flat.toFixed(2) };
}
function buildDemo(bare) {
  const d = cur.study.demo;
  demo.hidden = !d || !!bare;
  demo.replaceChildren();
  if (demo.hidden) return;
  const key = d.passage || 'whiteness';
  const paras = [PASSAGES[key], d.second ? PASSAGES[d.second] : null].filter(Boolean);
  demo.append(el('div', { class: 'reading' }, el('h3', {}, SOURCES[key]), paras.map((t) => el('p', {}, t)), el('p', { class: 'measure' }, 'measuring contrast…')));
  cur.handle.whenReady.then(() => setTimeout(doMeasure, 500));
}

// ───────────────────────────────────────────── routing + keys
function route() {
  const id = location.hash.slice(1);
  if (byId[id]) open(id); else if (cur) close();
}
addEventListener('keydown', (e) => {
  if (!cur || e.target.matches?.('input, select, textarea') && e.key !== 'Escape') return;
  const i = studies.indexOf(cur.study);
  if (e.key === 'Escape') { if (stage.classList.contains('bare')) stage.classList.remove('bare'); else if (!root.classList.contains('solo')) location.hash = ''; }
  else if (e.key === 'ArrowRight' && !root.classList.contains('solo')) location.hash = studies[(i + 1) % studies.length].id;
  else if (e.key === 'ArrowLeft' && !root.classList.contains('solo')) location.hash = studies[(i + studies.length - 1) % studies.length].id;
  else if (e.key === 'f' || e.key === 'F') toggleFreeze();
  else if (e.key === 'h' || e.key === 'H') stage.classList.toggle('bare');
  else if (e.key === 'r' || e.key === 'R') reseed();
});
$('#reveal').addEventListener('click', () => stage.classList.remove('bare'));
new MutationObserver(() => { $('#reveal').hidden = !stage.classList.contains('bare'); if (!demo.hidden) scheduleMeasure(); }).observe(stage, { attributes: true, attributeFilter: ['class'] });

// ───────────────────────────────────────────── modes
function queryParams(study) {
  const params = {};
  const preset = query.get('preset');
  if (preset && study.presets?.[preset]) Object.assign(params, study.presets[preset]);
  for (const [k, v] of query) if (k.startsWith('p.')) { const key = k.slice(2), spec = study.params?.[key]; if (spec) params[key] = spec.type === 'color' ? (v.startsWith('#') ? v : '#' + v) : +v; }
  return params;
}
const qn = (k) => (query.has(k) ? +query.get(k) : undefined);

async function bench() {
  // GPU cost of every study at the current window size. Timer queries when the driver exposes them; in every case
  // also a wall-clock figure: N frames drawn back-to-back and forced to completion with a 1-px readback, at 1× and
  // at 2× linear resolution (4× the pixels), which separates fill-rate cost from fixed overhead.
  root.classList.add('solo');
  const only = query.get('only'), list = only ? only.split(',').map((i) => byId[i]).filter(Boolean) : studies;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  console.log(`BENCH caps ${JSON.stringify(capabilities())} window ${innerWidth}x${innerHeight} dpr ${devicePixelRatio}`);
  const table = [];
  for (const s of list) {
    open(s.id, { auto: true, bare: true, maxDpr: 1 });
    const h = cur.handle; await h.whenReady; await wait(1700);
    const samples = (h.stats.samples || []).slice(-60).sort((a, b) => a - b);
    const q50 = samples.length ? samples[samples.length >> 1] : null, q95 = samples.length ? samples[Math.floor(samples.length * 0.95)] : null;
    h.freeze();
    const w1 = h.bench(40);
    h.opts.scale = 2; h.resize(); h.renderNow(0);
    const w2 = h.bench(24);
    const row = { id: s.id, px: `${Math.round(h.w / 2)}x${Math.round(h.h / 2)}`, gpuMs50: q50 && +q50.toFixed(3), gpuMs95: q95 && +q95.toFixed(3), wall1x: +w1.toFixed(3), wall4xPixels: +w2.toFixed(3) };
    table.push(row);
    console.log('BENCH ' + JSON.stringify(row));
  }
  window.__bench = table;
  console.log('BENCH done');
}

if (query.get('bench')) bench();
else if (query.get('solo')) {
  const s = byId[query.get('solo')];
  if (s) open(s.id, { params: queryParams(s), seed: qn('seed'), frozen: query.get('frozen') === '1', time: qn('t'), bare: query.get('bare') === '1', auto: query.has('auto') ? query.get('auto') === '1' : undefined, warm: qn('warm'), scale: qn('scale') });
  else document.body.append(el('p', { style: 'color:#fff;font:14px monospace;padding:2em' }, `unknown study “${query.get('solo')}” — try ${studies.map((x) => x.id).join(', ')}`));
} else {
  buildWall();
  addEventListener('hashchange', route);
  route();
}
