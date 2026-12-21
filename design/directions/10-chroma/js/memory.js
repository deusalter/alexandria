// HUMAN MEMORY — her own band at full strength. Never quantised, never decays, never rewritten.
// Sixteen years as one long exposure: every entry is a stripe of continuous light at its date.
// Letters she received are a halftone (a print that arrived); conversations carry the agent's process.
import { state, onLight, foot } from './app.js';
import { VOICES, voiceFull, voiceInk, AGENTS } from './tokens.js';
import { quantise, sigil, AGENT_PROCESS } from './process.js';
import { oklch, mix, oklabToLinear } from './color.js';
import { smooth } from './field.js';
import { esc, md } from './summon.js';

const A = window.ALEXANDRIA;
let M = null;
const T0 = new Date('2011-01-01').getTime(), T1 = new Date('2027-01-01').getTime();
const CELL = 2;

export async function mount(el, ctx) {
  M = { el, offs: [] };
  M.mems = A.memories;
  state.lastRef = null;
  M.sel = A.get(ctx.sub) && ctx.sub.startsWith('h-') ? A.get(ctx.sub) : A.get('h-2019-03-17');
  el.innerHTML = `<div class="mem">
    <canvas class="mem-cv px"></canvas><div class="mem-axis lab"></div><div class="mem-mark"></div>
    <div class="mem-head lab"><span>Human memory · ${A.memories.length} entries · 9 Jan 2011 — today</span><span class="r">verbatim · never quantised · never rewritten by a machine</span></div>
    <div class="mem-body"><aside class="mem-meta"></aside><article class="mem-text"></article><aside class="mem-links"></aside></div>
  </div>`;
  const cv = el.querySelector('.mem-cv');
  cv.addEventListener('mousemove', e => { const m = hit(e); M.hover = m; draw(); cv.style.cursor = m ? 'pointer' : 'default'; peek(m, e); });
  cv.addEventListener('mouseleave', () => { M.hover = null; draw(); peek(null); });
  cv.addEventListener('click', e => { const m = hit(e); if (m) select(m); });
  el.querySelector('.mem-links').addEventListener('click', e => { const a = e.target.closest('a[data-h]'); if (a) { e.preventDefault(); select(A.get(a.dataset.h)); } });
  const kh = e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = M.mems.indexOf(M.sel); const j = Math.max(0, Math.min(M.mems.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1))); select(M.mems[j]); e.preventDefault(); } };
  addEventListener('keydown', kh); M.offs.push(() => removeEventListener('keydown', kh));
  const rz = () => { M.mask = null; draw(); }; addEventListener('resize', rz); M.offs.push(() => removeEventListener('resize', rz));
  M.offs.push(onLight(() => { show(); M.mask = null; draw(); }));
  foot('← → through time · click any stripe · her words are shown exactly as she kept them');
  state.lastRef = M.sel.id;
  show(); requestAnimationFrame(() => { M && (M.mask = null, draw()); });
}
export async function update(ctx) { if (ctx.sub && A.get(ctx.sub)) select(A.get(ctx.sub)); }
export function unmount() { M && M.offs.forEach(f => f()); M = null; }

function geo() {
  const W = M.el.clientWidth, x0 = 64, x1 = W - 64;
  return M.mems.map(m => {
    const x = Math.round((x0 + (x1 - x0) * (new Date(m.date).getTime() - T0) / (T1 - T0)) / CELL) * CELL;
    const amp = 0.32 + 0.68 * Math.min(1, Math.sqrt((m.words || 30) / 520));
    return { m, x, amp, sig: 1.4 + Math.sqrt(m.words || 30) / 9 };
  });
}
// calm ground: distance from every block of letters, in cells
function calm(W, H) {
  const el = M.el, o = el.getBoundingClientRect(), rects = [];
  const add = (r, p0, p1) => { if (r.width && r.height) rects.push([(r.left - o.left) / CELL, (r.top - o.top) / CELL, (r.right - o.left) / CELL, (r.bottom - o.top) / CELL, p0 / CELL, p1 / CELL]); };
  const tx = el.querySelector('.mem-text'); add(tx.getBoundingClientRect(), 10, 70);
  for (const sel of ['.mem-meta > *', '.mem-links > *', '.mem-head > span', '.mem-axis span']) el.querySelectorAll(sel).forEach(n => add(n.getBoundingClientRect(), 3, 26));
  const mask = new Float32Array(W * H).fill(1);
  for (const [l, t, r, b, p0, p1] of rects) {
    const y0 = Math.max(0, Math.floor(t - p1)), y1 = Math.min(H, Math.ceil(b + p1)), x0 = Math.max(0, Math.floor(l - p1)), x1 = Math.min(W, Math.ceil(r + p1));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const dx = Math.max(l - x, 0, x - r), dy = Math.max(t - y, 0, y - b), d = Math.hypot(dx, dy);
      const v = smooth(p0, p1, d); if (v < mask[y * W + x]) mask[y * W + x] = v;
    }
  }
  return mask;
}
// Sixteen years as one long exposure across the whole window. Her light is continuous (never quantised);
// a letter she received arrives as a halftone; a conversation carries the agent's grain where the agent spoke.
function draw() {
  if (!M) return;
  const el = M.el, cv = el.querySelector('.mem-cv'), W = Math.ceil(el.clientWidth / CELL), H = Math.ceil(el.clientHeight / CELL);
  if (!W || !H) return;
  cv.width = W; cv.height = H; cv.style.width = W * CELL + 'px'; cv.style.height = H * CELL + 'px';
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  const g = state.ground, dark = g.L < 0.5;
  // her light changes hue and chroma more than lightness: the lightness is the letters'
  const hers = oklch(dark ? Math.min(0.7, g.L + 0.2) : Math.max(0.55, g.L - 0.14), 0.22, dark ? 48 : 30), corr = oklch(dark ? Math.min(0.78, g.L + 0.3) : Math.max(0.5, g.L - 0.2), 0.17, 80);
  M.geo = geo();
  const mask = M.mask && M.mask.length === W * H ? M.mask : (M.mask = calm(W, H));
  // per-column exposure of her own light
  const col = new Float32Array(W), glow = new Float32Array(W);
  for (const G of M.geo) {
    const { m } = G; if (m.voice === 'correspondent') continue;
    const cx = G.x / CELL, on = m === M.sel || m === M.hover, a = G.amp * (on ? 1.5 : 1) * (m.kind === 'reading-log' || m.kind === 'list' ? 0.6 : 1);
    for (let x = Math.max(0, Math.floor(cx - 40)); x < Math.min(W, cx + 40); x++) {
      const dx = x - cx; col[x] += a * Math.exp(-dx * dx / (2 * G.sig * G.sig)); glow[x] += a * 0.16 * Math.exp(-dx * dx / (2 * 18 * 18));
    }
  }
  const top = 30 / CELL;
  for (let y = 0; y < H; y++) {
    const vy = y < top ? 0 : 0.62 + 0.38 * Math.exp(-(y - top) / (H * 0.45));
    for (let x = 0; x < W; x++) {
      const i = y * W + x, e = Math.min(1, (1 - Math.exp(-(col[x] + glow[x]) * 2.3)) * vy * mask[i]);
      const lab = [g.lab[0] + (hers.lab[0] - g.lab[0]) * e, g.lab[1] + (hers.lab[1] - g.lab[1]) * e, g.lab[2] + (hers.lab[2] - g.lab[2]) * e];
      const lin = oklabToLinear(...lab);
      d[i * 4] = enc(lin[0]); d[i * 4 + 1] = enc(lin[1]); d[i * 4 + 2] = enc(lin[2]); d[i * 4 + 3] = 255;
    }
  }
  const set = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; };
  for (const G of M.geo) {
    const { m } = G, cx = Math.round(G.x / CELL);
    if (m.voice === 'correspondent') {
      // a letter: printed light, a halftone column
      const w = 9, lv = quantise('halftone', w, H, (x, y) => (y < top ? 0 : G.amp * 0.85 * mask[y * W + cx - 4 + x] * Math.exp(-((x - 4) ** 2) / 10)), 2, { dot: 4 });
      for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) if (lv[y * w + x]) set(cx - 4 + x, y, corr.rgb);
    } else if (m.turns && m.with && AGENTS.includes(m.with)) {
      // the agent's turns, in order down the stripe, in its own grain
      const tot = m.turns.reduce((s, t) => s + t.text.length, 0); let y = top;
      const c = voiceFull(m.with).rgb, w = 5;
      for (const t of m.turns) {
        const hh = Math.max(1, Math.round((H - top) * t.text.length / tot));
        if (t.who !== 'ines') {
          const lv = quantise(AGENT_PROCESS[t.who] || 'diffusion', w, hh, (x, yy) => 0.75 * mask[Math.min(H - 1, Math.round(y + yy)) * W + cx - 2 + x], 2, { ox: cx, oy: y });
          for (let k = 0; k < hh; k++) for (let x = 0; x < w; x++) if (lv[k * w + x]) set(cx - 2 + x, Math.round(y + k), c);
        }
        y += hh;
      }
    }
    if (m === M.sel || m === M.hover) for (let y = 2; y < top + 6; y++) set(cx, y, state.ink.rgb);
  }
  ctx.putImageData(img, 0, 0);
  const ax = el.querySelector('.mem-axis');
  const x0 = 64, x1 = el.clientWidth - 64;
  ax.innerHTML = Array.from({ length: 16 }, (_, i) => 2011 + i).map(y => `<span style="left:${x0 + (x1 - x0) * (new Date(y + '-01-01').getTime() - T0) / (T1 - T0)}px">${y}</span>`).join('');
}
const enc = v => { v = Math.min(1, Math.max(0, v)); return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255); };
function hit(e) {
  const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left;
  let best = null, bd = 6; for (const g of M.geo) { const dd = Math.abs(g.x + 2 - x); if (dd < bd) { bd = dd; best = g.m; } } return best;
}
function peek(m, e) {
  const mk = M.el.querySelector('.mem-mark');
  if (!m) { mk.style.display = 'none'; return; }
  const g = M.geo.find(g => g.m === m);
  mk.style.display = 'block'; mk.style.left = Math.min(M.el.clientWidth - 280, g.x + 10) + 'px'; mk.style.top = '6px';
  mk.innerHTML = `<span class="lab">${A.formatDate(m.date)} · ${esc(m.kind)}</span><br>${esc(m.title)}`;
}
function select(m) { if (!m) return; M.sel = m; state.lastRef = m.id; show(); M.mask = null; draw(); history.replaceState(null, '', '#human-memory/' + m.id); }
function show() {
  const m = M.sel, el = M.el;
  const [y, mo, d] = m.date.split('-');
  const who = m.with ? (A.get(m.with) ? (A.get(m.with).name || A.get(m.with).label || m.with) : m.with) : null;
  el.querySelector('.mem-meta').innerHTML = `
    <div class="dots mem-date">${+d}·${+mo}·${y}</div>
    <div class="lab mem-kind">${esc(m.kind.replace('-', ' '))}${m.voice === 'correspondent' ? ' · received' : ''}</div>
    <dl class="lab mem-dl">${m.place ? `<dt>place</dt><dd>${esc(m.place)}</dd>` : ''}<dt>kept in</dt><dd>${esc(m.source)}</dd>${who ? `<dt>with</dt><dd>${esc(who)}</dd>` : ''}<dt>words</dt><dd>${m.words}</dd></dl>`;
  const voiceCls = m.voice === 'correspondent' ? 'corr' : '';
  let body;
  if (m.turns) body = m.turns.map(t => {
    if (t.who === 'ines') return `<p class="turn ines"><span class="lab who">Ines${t.at ? ' · ' + t.at.slice(11, 16) : ''}</span>${md(t.text)}</p>`;
    const ag = AGENTS.includes(t.who);
    return `<p class="turn ${ag ? 'agent v-' + t.who : 'other'}"><span class="lab who">${ag ? `<span class="sg" data-v="${t.who}"></span>` : ''}${esc(ag ? VOICES[t.who].label : (A.get(t.who) || {}).name || t.who)}${t.at ? ' · ' + t.at.slice(11, 16) : ''}</span>${md(t.text)}</p>`;
  }).join('');
  else body = m.text.map((p, i) => `<p class="${i === 0 ? 'first' : ''}">${md(p)}</p>`).join('');
  el.querySelector('.mem-text').innerHTML = `<h2 class="mem-title">${esc(m.title)}</h2><div class="prose mem-prose ${voiceCls}">${body}</div>`;
  el.querySelector('.mem-text').scrollTop = 0;
  el.querySelectorAll('.mem-text .sg').forEach(s => s.appendChild(sigil(s.dataset.v, voiceFull(s.dataset.v), null)));
  const back = A.backlinks(m.id).filter(b => !b.from.startsWith('h-'));
  const readers = AGENTS.map(a => [a, back.filter(b => A.provenanceOf(b.from) === a)]).filter(([, l]) => l.length);
  el.querySelector('.mem-links').innerHTML = `
    ${m.links.length ? `<div class="lab sec">she linked it to</div>${m.links.map(id => `<a class="ln" ${id.startsWith('h-') ? `data-h="${id}"` : ''} href="#">${esc(A.label(id) || id)}</a>`).join('')}` : ''}
    ${readers.length ? `<div class="lab sec">read by, never rewritten</div>${readers.map(([a, l]) => `<div class="rd"><span class="sg" data-v="${a}"></span><span class="lab" style="color:var(--ink)">${VOICES[a].label}</span> <span class="lab">${l.length} reference${l.length > 1 ? 's' : ''}</span><div class="rl">${l.slice(0, 3).map(b => esc(A.label(b.from))).join('<br>')}</div></div>`).join('')}` : `<div class="lab sec">no agent has cited this entry</div>`}`;
  el.querySelectorAll('.mem-links .sg').forEach(s => s.appendChild(sigil(s.dataset.v, voiceFull(s.dataset.v), null)));
}
