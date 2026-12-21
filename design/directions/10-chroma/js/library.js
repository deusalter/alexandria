// LIBRARY — fifteen years of attention as one emission spectrogram.
// Each of the 89 books is a row of light; x is time, month by month from January 2011 to now.
// A row starts to glow when she acquires the book (dim: the book's own light, brighter for what she has read).
// Every dated act of attention adds light in the voice that did it and then fades like a phosphor:
// her marks and her memories in vermilion, Claude's, Codex's and Antigravity's work in their hues.
// Where voices overlap in the same month, the light adds. Rows are ordered by the hue of their total light,
// so the shelf reads top to bottom as a spectrum. The picture is posterised in Bayer order at 2 px:
// the data is the picture, and its steps are visible from across a room.
import { state, onLight, foot, navigate } from './app.js';
import { VOICES, voiceFull, AGENTS, BAND } from './tokens.js';
import { BAYER8, sigil } from './process.js';
import { linearToOklab, oklabToLinear } from './color.js';
import { esc, md } from './summon.js';

const A = window.ALEXANDRIA;
let L = null;
const V = ['human', ...AGENTS];
const T0 = new Date('2011-01-01'), MONTHS = (() => { const t = new Date(A.meta.today); return (t.getFullYear() - 2011) * 12 + t.getMonth() + 1; })();
const mOf = iso => { const d = new Date(iso); return (d.getFullYear() - 2011) * 12 + d.getMonth() + (d.getDate() - 1) / 31; };

function workOf(ref) {
  if (!ref || typeof ref !== 'string') return null;
  if (ref.startsWith('w-')) return ref;
  const base = ref.split(':')[0], x = A.get(base) || A.get(ref);
  return x && x.workId ? x.workId : null;
}
// every dated act of attention, per work and voice
function events() {
  const by = {}; for (const w of A.works) by[w.id] = [];
  const push = (ref, date, v, wt) => { const w = workOf(ref); if (w && by[w] && date) by[w].push({ m: mOf(date), v, wt }); };
  for (const a of A.annotations) push(a.workId, a.date, 'human', 1);
  for (const m of A.memories) for (const l of (m.links || [])) push(l, m.date, 'human', 1.4);
  for (const s of A.summons) push(s.anchor && s.anchor.ref, s.date, s.agent, 2);
  for (const d of A.discoveries) for (const n of d.nodes) push(n.ref, d.date, d.agent, 1.2);
  for (const a of A.agents) for (const h of a.memory.hypotheses) {
    const refs = [...new Set((h.evidence || []).map(e => workOf(e.ref)).filter(Boolean))];
    for (const r of refs) for (const st of (h.history || [{ date: h.created }])) push(r, st.date, a.id, 0.9);
  }
  for (const w of A.works) if (w.lastOpened) push(w.id, w.lastOpened, 'human', 0.6);
  return by;
}

export async function mount(el) {
  L = { el, offs: [] };
  L.ev = events();
  // order rows by the hue of their total light, red → green → blue → magenta, so the shelf is a spectrum
  const cols = V.map(v => voiceFull(v).lin);
  L.works = A.works.map(w => {
    const tot = [0, 0, 0, 0]; for (const e of L.ev[w.id]) tot[V.indexOf(e.v)] += e.wt;
    const lin = [0, 1, 2].map(i => V.reduce((s, v, k) => s + cols[k][i] * tot[k] / (k === 0 ? 3 : 1), 0) + 0.02);
    const lab = linearToOklab(...lin); let h = Math.atan2(lab[2], lab[1]) * 180 / Math.PI; h = (h - 20 + 360) % 360;
    return { w, tot, h, sum: tot.reduce((a, b) => a + b, 0) };
  }).sort((a, b) => a.h - b.h || b.sum - a.sum);
  el.innerHTML = `<div class="lib">
    <canvas class="lib-cv px"></canvas>
    <div class="lib-axis lab"></div>
    <div class="lib-cap"></div>
    <div class="lib-key lab">
      <div><b>one row</b> per book · <b>left to right</b> Jan 2011 to now, by month</div>
      <div><b>light</b> each dated act of attention, fading like a phosphor:</div>
      <div><span class="kv" data-v="human"></span> hers <span class="kv" data-v="claude"></span> Claude Code <span class="kv" data-v="codex"></span> Codex <span class="kv" data-v="antigravity"></span> Antigravity</div>
      <div>where voices meet in a month, light adds · the dim glow is the colour of its spine, from the day she bought it, brighter the more of it she has read</div>
    </div>
  </div>`;
  el.querySelectorAll('.kv').forEach(k => k.appendChild(sigil(k.dataset.v, voiceFull(k.dataset.v), null)));
  const cv = el.querySelector('.lib-cv'); L.cv = cv;
  cv.addEventListener('mousemove', e => { const r = hit(e); if (r !== L.hover) { L.hover = r; caption(r != null ? r : L.sel); mark(); } cv.style.cursor = r != null ? 'pointer' : 'default'; });
  cv.addEventListener('mouseleave', () => { L.hover = null; caption(L.sel); mark(); });
  cv.addEventListener('click', e => { const r = hit(e); if (r == null) return; if (L.sel === r && L.works[r].w.anchorTexts.length) open(r); L.sel = r; caption(r); mark(); });
  const kh = e => {
    if (!L) return;
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); const d = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : -1; L.sel = Math.max(0, Math.min(L.works.length - 1, L.sel + d)); caption(L.sel); mark(); }
    if (e.key === 'Enter' && L.works[L.sel].w.anchorTexts.length) open(L.sel);
  };
  addEventListener('keydown', kh); L.offs.push(() => removeEventListener('keydown', kh));
  const rz = () => { layout(); render(); mark(); }; addEventListener('resize', rz); L.offs.push(() => removeEventListener('resize', rz));
  L.offs.push(onLight(() => { render(); mark(); }));
  L.sel = L.works.findIndex(r => r.w.id === 'w-moby-dick');
  foot(`${A.works.length} books · ${MONTHS} months · ↑ ↓ shelf · click a row for its note · again or Enter opens`);
  layout(); caption(L.sel); render(); mark();
}
export function unmount() { L && L.offs.forEach(f => f()); L = null; }

const CELL = 2;
function layout() {
  const el = L.el, W = el.clientWidth, H = el.clientHeight;
  L.x0 = 0; L.x1 = W; L.top = Math.round(Math.max(236, H * 0.25) / CELL) * CELL; L.base = H - 34;
  L.rowH = (L.base - L.top) / L.works.length;
  const ax = el.querySelector('.lib-axis');
  const ys = []; for (let y = 2011; y <= 2026; y++) ys.push(y);
  ax.innerHTML = ys.map(y => `<span style="left:${Math.round(xOfM((y - 2011) * 12))}px;top:${L.base + 9}px">${y}</span>`).join('');
}
const xOfM = m => L.x0 + (L.x1 - L.x0) * (m / MONTHS);

function render() {
  const el = L.el, cv = L.cv, W = Math.ceil(el.clientWidth / CELL), H = Math.ceil(el.clientHeight / CELL);
  if (!W || !H) return;
  cv.width = W; cv.height = H; cv.style.width = W * CELL + 'px'; cv.style.height = H * CELL + 'px';
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  const g = state.ground.lin, cols = V.map(v => voiceFull(v).lin), book = [0.62, 0.55, 0.42];
  // light per row and month (linear RGB), evaluated at quarter-month steps for smooth decay
  const S = 4, NM = MONTHS * S, TAU = 8 * S;
  const rows = L.works.map(({ w }) => {
    const lin = new Float32Array(NM * 3), acq = Math.max(0, mOf(w.acquired) * S), own = 0.1 + 0.25 * w.progress;
    const spine = hexLin(w.spineColor || '#8a7f70'), sp = spine.map((v, i) => 0.55 * v + 0.45 * book[i]);
    for (let t = Math.floor(acq); t < NM; t++) for (let i = 0; i < 3; i++) lin[t * 3 + i] += sp[i] * own;
    for (const e of L.ev[w.id]) {
      const t0 = Math.max(0, Math.floor(e.m * S)), c = cols[V.indexOf(e.v)], k = 0.75 * e.wt;
      for (let t = t0; t < NM; t++) { const f = k * Math.exp(-(t - t0) / TAU); if (f < 0.004) break; for (let i = 0; i < 3; i++) lin[t * 3 + i] += c[i] * f; }
      for (let t = Math.max(0, t0 - 3); t < t0; t++) { const f = k * 0.5 * (1 - (t0 - t) / 4); for (let i = 0; i < 3; i++) lin[t * 3 + i] += c[i] * f; }
    }
    return lin;
  });
  // tone-map, then push chroma in OKLab: attention reads as colour, not as grey
  for (const lin of rows) for (let t = 0; t < NM; t++) {
    const o = t * 3; const v = [0, 1, 2].map(i => 1 - Math.exp(-1.7 * lin[o + i]));
    const lab = linearToOklab(...v), out = oklabToLinear(lab[0], lab[1] * 1.45, lab[2] * 1.45);
    for (let i = 0; i < 3; i++) lin[o + i] = Math.max(0, Math.min(1, out[i]));
  }
  const top = L.top / CELL, base = L.base / CELL, rh = (base - top) / rows.length, LV = 5;
  for (let y = 0; y < H; y++) {
    const inside = y >= top && y < base, rf = (y - top) / rh, r = Math.floor(rf), frac = rf - r;
    const lin = inside ? rows[r] : null, gap = inside && rh >= 3 && frac > 1 - 0.7 / rh; // a hairline of ground between rows
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4; let c0 = g[0], c1 = g[1], c2 = g[2];
      if (lin && !gap) {
        const t = Math.min(NM - 1, Math.floor((x * CELL) / el.clientWidth * NM));
        const th = BAYER8[y & 7][x & 7];
        const q = i => { const v = lin[t * 3 + i]; return Math.floor(v * (LV - 1) + th) / (LV - 1); };
        c0 = g[0] + q(0) * 0.92; c1 = g[1] + q(1) * 0.92; c2 = g[2] + q(2) * 0.92;
      }
      d[o] = enc(c0); d[o + 1] = enc(c1); d[o + 2] = enc(c2); d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  L.img = ctx.getImageData(0, 0, W, H);
}
// the chosen row: crisp ink ticks at both ends and a thin rule, real marks on the picture
function mark() {
  if (!L || !L.img) return;
  const ctx = L.cv.getContext('2d'); ctx.putImageData(L.img, 0, 0);
  const ink = state.ink.hex, W = L.cv.width;
  const one = (r, strong) => {
    if (r == null) return;
    const y0 = (L.top + r * L.rowH) / CELL, y1 = (L.top + (r + 1) * L.rowH) / CELL;
    ctx.fillStyle = ink;
    ctx.fillRect(0, Math.floor(y0) - 1, strong ? 18 : 8, 1); ctx.fillRect(0, Math.ceil(y1), strong ? 18 : 8, 1);
    ctx.fillRect(W - (strong ? 18 : 8), Math.floor(y0) - 1, strong ? 18 : 8, 1); ctx.fillRect(W - (strong ? 18 : 8), Math.ceil(y1), strong ? 18 : 8, 1);
    if (strong) { const w = L.works[r].w, ax = xOfM(mOf(w.acquired)) / CELL; ctx.fillRect(Math.max(0, Math.floor(ax)), Math.floor(y0) - 3, 1, Math.ceil(y1 - y0) + 6); }
  };
  one(L.sel, true); if (L.hover != null && L.hover !== L.sel) one(L.hover, false);
}
function hit(e) {
  const r = L.cv.getBoundingClientRect(), y = e.clientY - r.top;
  if (y < L.top || y >= L.base) return null;
  return Math.min(L.works.length - 1, Math.floor((y - L.top) / L.rowH));
}
function caption(ri) {
  const cap = L.el.querySelector('.lib-cap'); if (ri == null) return;
  const { w, tot } = L.works[ri];
  const voices = AGENTS.map((a, k) => tot[k + 1] ? `<span class="vv"><span class="sg" data-v="${a}"></span>${VOICES[a].label}</span>` : '').join('');
  cap.innerHTML = `<div class="lab k">${esc(w.authorSort)} · ${esc(w.yearLabel)}${w.translator ? ' · tr. ' + esc(w.translator) : ''} · acquired ${A.formatDate(w.acquired)}</div>
    <h2 class="cap-title">${esc(w.short)}</h2>
    <p class="cap-note"><span class="sg" data-v="human"></span>${md(w.note)}</p>
    <div class="lab cap-meta">${esc(w.status)} · ${Math.round(w.progress * 100)}% read · ${w.timesRead}× · ${w.annotationCount} of her marks · opened ${A.formatDate(w.lastOpened)} ${voices ? '· ' + voices : ''}
    ${w.anchorTexts.length ? ` · <a class="cap-open" href="#reader/${w.anchorTexts[0]}">open ${esc(A.get(w.anchorTexts[0]).label)} ↵</a>` : ` · ${w.quotable ? 'not in the reader yet' : 'in copyright: her notes only'}`}</div>`;
  cap.querySelectorAll('.sg').forEach(s => s.appendChild(sigil(s.dataset.v, voiceFull(s.dataset.v), null)));
  const o = cap.querySelector('.cap-open'); if (o) o.addEventListener('click', e => { e.preventDefault(); open(ri); });
}
// opening a book: its row of light widens until it is the page, then the page takes the reader's light
async function open(ri) {
  const { w } = L.works[ri], y0 = L.top + ri * L.rowH;
  const veil = document.createElement('div'); veil.className = 'lib-veil';
  const reader = BAND.find(p => p.id === 'reader'), target = (state.night && reader.night ? reader.night : reader.day).ground;
  const c = voiceFull('human');
  veil.style.cssText = `left:0;top:${y0}px;width:${L.el.clientWidth}px;height:${Math.max(2, L.rowH)}px;background:${c.hex}`;
  L.el.appendChild(veil);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const anim = veil.animate([
    { top: y0 + 'px', height: Math.max(2, L.rowH) + 'px', background: c.hex },
    { top: '0px', height: L.el.clientHeight + 'px', background: target.hex },
  ], { duration: reduce ? 1 : 620, easing: 'steps(8, end)', fill: 'forwards' });
  // interruptible: Esc or a click puts the row back
  const stop = e => { if (e.type === 'pointerdown' || e.key === 'Escape') anim.cancel(); };
  addEventListener('keydown', stop); addEventListener('pointerdown', stop);
  try { await anim.finished; } catch { veil.remove(); return; } finally { removeEventListener('keydown', stop); removeEventListener('pointerdown', stop); }
  navigate('#reader/' + w.anchorTexts[0]);
}
function hexLin(h) { const n = parseInt(h.slice(1), 16); return [16, 8, 0].map(s => { const c = ((n >> s) & 255) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }); }
function enc(v) { v = Math.min(1, Math.max(0, v)); return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255); }
