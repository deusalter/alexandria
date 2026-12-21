// AGENT MEMORY — three adjacent territories on the band, each made of its agent's own process.
// A hypothesis is an exposure: levels (bit depth) = confidence, cell size = staleness,
// a strip of exposures = its history. Her verdicts are stamped in solid vermilion: she is continuous.
import { state, onLight, foot, navigate } from './app.js';
import { VOICES, voiceInk, voiceFull, AGENTS } from './tokens.js';
import { quantise, sigil, AGENT_PROCESS } from './process.js';
import { mix, oklch } from './color.js';
import { smooth } from './field.js';
import { esc, md } from './summon.js';

const A = window.ALEXANDRIA;
let G = null;

export const sameFamily = () => false;
export async function mount(el, ctx) {
  G = { el, offs: [], agent: AGENTS.includes(ctx.sub) ? ctx.sub : 'claude' };
  render();
  const kh = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const hs = G.hs; const i = hs.indexOf(G.sel); G.sel = hs[Math.max(0, Math.min(hs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; detail(); mark(); e.preventDefault(); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = AGENTS.indexOf(G.agent); navigate('#agent-memory/' + AGENTS[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3]); }
  };
  addEventListener('keydown', kh); G.offs.push(() => removeEventListener('keydown', kh));
  G.offs.push(onLight(() => paintAll()));
}
export function unmount() { G && G.offs.forEach(f => f()); G = null; }

const STATUS = { open: 'open', supported: 'supported', weakened: 'weakened', 'confirmed-by-human': 'confirmed by her', 'rejected-by-human': 'rejected by her', abandoned: 'abandoned by itself' };

function render() {
  const ag = A.agent(G.agent), mem = ag.memory, v = VOICES[G.agent];
  const hs = [...mem.hypotheses].sort((a, b) => b.confidence - a.confidence);
  G.hs = hs; G.sel = G.sel && hs.includes(G.sel) ? G.sel : hs[0];
  G.el.innerHTML = `<div class="agm2 v-${G.agent}">
    <canvas class="agm-plane"></canvas>
    <header class="agm2-head">
      <div class="lab agm-nav">${AGENTS.map(a => `<a href="#agent-memory/${a}" class="${a === G.agent ? 'on' : ''}"><span class="sg" data-v="${a}"></span>${VOICES[a].label}</a>`).join('')}</div>
      <h1 class="agm-name">${esc(ag.name)}</h1>
      <div class="lab agm-temp">${esc(ag.temperament)} · ${esc(v.handle)} · here since ${A.formatDate(ag.since)} · ${mem.understanding.length} understandings · ${mem.research.length} open questions</div>
    </header>
    <p class="agm-self agm2-self">${md(ag.self)}</p>
    <div class="agm2-detail"></div>
    <div class="agm2-labels"></div>
    <div class="lab agm2-axis"></div>
  </div>`;
  foot(`${esc(ag.name)}’s memory · height = confidence · grain = process · coarse = stale · ↑ ↓ claims · ← → agent`);
  requestAnimationFrame(() => { paintAll(); detail(); });
}
const STALE = (d0, d1) => (d1 - d0) / 864e5;
// the plane: x = time from the agent's arrival to now, y = confidence. Each claim is a streak of exposure.
function geom() {
  const el = G.el, W = el.clientWidth, H = el.clientHeight;
  const x0 = 64, x1 = W - 500, y0 = 236, y1 = H - 52;
  const ag = A.agent(G.agent), t0 = new Date(ag.since).getTime() - 20 * 864e5, t1 = new Date(A.meta.today).getTime();
  return { W, H, x0, x1, y0, y1, X: d => x0 + (x1 - x0) * ((new Date(d).getTime() - t0) / (t1 - t0)), Y: c => y1 - (y1 - y0) * c };
}
function paintAll() {
  if (!G) return;
  const g = state.ground, ink = voiceInk(G.agent, g), proc = AGENT_PROCESS[G.agent];
  G.el.querySelectorAll('.sg').forEach(s => { s.innerHTML = ''; s.appendChild(sigil(s.dataset.v, voiceInk(s.dataset.v, g), null)); });
  const Gm = geom(), cv = G.el.querySelector('.agm-plane'), dpr = 1;
  cv.width = Gm.W; cv.height = Gm.H; cv.style.width = Gm.W + 'px'; cv.style.height = Gm.H + 'px';
  const ctx = cv.getContext('2d'); ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, Gm.W, Gm.H);
  const today = new Date(A.meta.today), her = voiceInk('human', g);
  // confidence rules: faint, every quarter
  const dark = g.L < 0.5, hue = VOICES[G.agent].hue;
  const vc = oklch(dark ? 0.6 : 0.66, 0.2, hue), deep = oklch(dark ? 0.8 : 0.4, 0.17, hue + (dark ? 10 : -8));
  // segments in screen space, for the atmosphere
  const segs = [];
  G.hs.forEach(h => h.history.forEach((st, i) => {
    const nx = h.history[i + 1] ? h.history[i + 1].date : (h.status === 'abandoned' || h.status === 'rejected-by-human') && h.human ? h.human.date : A.meta.today;
    segs.push({ xa: Gm.X(st.date), xb: Gm.X(nx), y: Gm.Y(st.confidence), c: st.confidence, w: 4 + h.evidence.length * 1.5 });
  }));
  // the atmosphere: every exposure spills light into the whole plane, quantised once in the agent's process
  const AC = 4, aw = Math.ceil(Gm.W / AC), ah = Math.ceil(Gm.H / AC);
  const aL = 6, alv = quantise(proc, aw, ah, (cx, cy) => {
    const x = (cx + 0.5) * AC, y = (cy + 0.5) * AC; let v = 0;
    for (const sg of segs) {
      const dx = x < sg.xa ? sg.xa - x : x > sg.xb ? x - sg.xb : 0, dy = Math.max(0, Math.abs(y - sg.y) - sg.w);
      const d2 = dx * dx * 0.5 + dy * dy; v += Math.exp(-d2 / (2 * 46 * 46)) * (0.25 + 0.5 * sg.c);
    }
    v = 1 - Math.exp(-v * 0.9);
    // calm ground where the letters are
    const fade = smooth(Gm.x1 + 60, Gm.x1 - 10, x) * smooth(Gm.y0 - 70, Gm.y0 - 10, y);
    return v * 0.8 * fade;
  }, aL, {});
  const apal = Array.from({ length: aL }, (_, k) => mix(g, vc, (k / (aL - 1)) * 0.9));
  const aoff = document.createElement('canvas'); aoff.width = aw; aoff.height = ah;
  { const oc = aoff.getContext('2d'), img = oc.createImageData(aw, ah);
    for (let k = 0; k < aw * ah; k++) { if (!alv[k]) continue; const c = apal[alv[k]].rgb; img.data.set([c[0], c[1], c[2], 255], k * 4); }
    oc.putImageData(img, 0, 0); }
  ctx.drawImage(aoff, 0, 0, aw * AC, ah * AC);
  ctx.fillStyle = mix(g, ink, 0.25).hex;
  for (const c of [0.25, 0.5, 0.75, 1]) ctx.fillRect(Gm.x0, Math.round(Gm.Y(c)), Gm.x1 - Gm.x0, 1);
  G.ends = [];
  [...G.hs].reverse().forEach((h, hi) => {
    const ev = h.evidence.length, band = 8 + ev * 3, pad = 30;
    h.history.forEach((st, i) => {
      const nx = h.history[i + 1] ? h.history[i + 1].date : (h.status === 'abandoned' || h.status === 'rejected-by-human') && h.human ? h.human.date : A.meta.today;
      const last = i === h.history.length - 1;
      let cell = Math.max(2, Math.min(10, Math.round(2 + STALE(new Date(st.date), new Date(nx)) / 60)));
      let levels = Math.max(2, Math.round(2 + st.confidence * 6));
      if (h.status === 'abandoned' && last) { cell = 10; levels = 2; }
      const xa = Gm.X(st.date), xb = Math.max(xa + cell * 2, Gm.X(nx)), yc = Gm.Y(st.confidence);
      const w = xb - xa, hgt = band + pad * 2, nxC = Math.max(1, Math.ceil(w / cell)), nyC = Math.max(1, Math.ceil(hgt / cell));
      const lv = quantise(proc, nxC, nyC, (px, py) => {
        const dy = Math.abs((py + 0.5) * cell - hgt / 2) - band / 2;           // distance outside the band
        const core = dy <= 0 ? 1 : Math.exp(-(dy * dy) / (2 * 9 * 9)) * 0.55; // the exposure spills into the ground
        return core * (0.3 + 0.7 * st.confidence);
      }, levels, { ox: hi * 13 + i * 5, oy: hi * 7 });
      const pal = Array.from({ length: levels }, (_, k) => k / (levels - 1) < 0.5 ? mix(vc, g, 0.4 - 0.8 * k / (levels - 1)) : mix(vc, deep, (k / (levels - 1) - 0.5) * 2));
      const off = document.createElement('canvas'); off.width = nxC; off.height = nyC;
      const oc = off.getContext('2d'), img = oc.createImageData(nxC, nyC);
      for (let k = 0; k < nxC * nyC; k++) { if (!lv[k]) continue; const c = pal[lv[k]].rgb; img.data.set([c[0], c[1], c[2], 255], k * 4); }
      oc.putImageData(img, 0, 0);
      ctx.drawImage(off, Math.round(xa), Math.round(yc - hgt / 2), nxC * cell, nyC * cell);
      // the revision: a crisp step from the previous confidence (real: it was written down)
      if (i > 0) { const yp = Gm.Y(h.history[i - 1].confidence); ctx.fillStyle = ink.hex; ctx.fillRect(Math.round(xa), Math.min(yp, yc), 1, Math.abs(yc - yp) + 1); }
      if (last) G.ends.push({ h, x: Math.round(xa + nxC * cell), y: yc });
    });
    // her verdict: solid vermilion, continuous, never quantised
    if (h.human) {
      const x = Math.round(Gm.X(h.human.date)), y = Gm.Y(h.confidence);
      ctx.fillStyle = her.hex; ctx.fillRect(x - 2, Math.round(y - band / 2 - 14), 5, band + 28);
      if (h.human.stance === 'rejected') ctx.fillRect(x - 12, Math.round(y - 1), 24, 3);
    }
  });
  // time axis
  const ax = G.el.querySelector('.agm2-axis'), months = [];
  for (let d = new Date(A.agent(G.agent).since); d <= today; d.setMonth(d.getMonth() + 3)) months.push(new Date(d));
  ax.innerHTML = months.map(d => `<span style="left:${Math.round(Gm.X(d))}px;top:${Gm.y1 + 10}px">${d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</span>`).join('') + [0.25, 0.5, 0.75, 1].map(c => `<span style="left:${Gm.x0 - 40}px;top:${Math.round(Gm.Y(c)) - 8}px">${c === 1 ? '1.0' : c.toFixed(2).slice(1)}</span>`).join('');
  labels(Gm, ink);
}
// each claim's words stand at the right, at the height of its present confidence, joined to its streak
function labels(Gm, ink) {
  G.lastL = [Gm, ink];
  const L = G.el.querySelector('.agm2-labels'); L.innerHTML = '';
  const items = [...G.ends].sort((a, b) => a.y - b.y);
  let y = Gm.y0 + 6; const lx = Gm.x1 + 70;
  L.classList.remove('tight');
  const svg = [], placed = [];
  for (const it of items) {
    const d = document.createElement('div'); d.className = 'agm2-claim s-' + it.h.status + (it.h === G.sel ? ' on' : ''); d.dataset.h = it.h.id;
    d.innerHTML = `<span class="dots">${it.h.confidence.toFixed(2).slice(1)}</span><span class="c">${md(it.h.claim)}</span><span class="lab st">${it.h.human ? esc(it.h.human.stance) + ' by her ' + A.formatDate(it.h.human.date) + (it.h.status.endsWith('-by-human') ? '' : ' · now ' + (STATUS[it.h.status] || it.h.status)) : (STATUS[it.h.status] || it.h.status)}</span>`;
    d.style.left = lx + 'px'; L.appendChild(d);
    const top = Math.max(y, it.y - 12); placed.push({ d, it, top, h: d.offsetHeight }); y = top + d.offsetHeight + 8;
  }
  const need = placed.reduce((a, p) => a + p.h + 8, 0);
  if (need > Gm.H - 44 - Gm.y0 && !L.classList.contains('tight')) { L.classList.add('tight'); placed.forEach(p => p.h = p.d.offsetHeight); }
  // if the stack runs past the foot, push it back up from the bottom
  let lim = Gm.H - 44;
  for (let i = placed.length - 1; i >= 0; i--) { const p = placed[i]; if (p.top + p.h > lim) p.top = lim - p.h; lim = p.top - 8; }
  for (const p of placed) { p.d.style.top = p.top + 'px'; svg.push(`<path d="M${p.it.x + 4} ${Math.round(p.it.y) + 0.5} H${lx - 30} L${lx - 8} ${p.top + 11.5}" />`); }
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'agm2-leads'); s.setAttribute('width', Gm.W); s.setAttribute('height', Gm.H);
  s.innerHTML = svg.join(''); s.style.stroke = mix(state.ground, ink, 0.55).hex; L.appendChild(s);
  L.querySelectorAll('.agm2-claim').forEach(n => n.addEventListener('click', () => { G.sel = A.get(n.dataset.h); detail(); mark(); }));
}
function mark() { if (G.lastL) labels(...G.lastL); }
function detail() {
  const h = G.sel, d = G.el.querySelector('.agm2-detail');
  d.innerHTML = `<div class="lab sec">${h.id} · ${h.evidence.length} pieces of evidence · since ${A.formatDate(h.created)} · ${h.history.length} revision${h.history.length === 1 ? '' : 's'}</div>
    <div class="ev">${h.evidence.slice(0, 2).map(e => `<div class="e"><span class="lab w">${e.weight > 0 ? 'for' : 'against'}</span><span class="n">${md(e.note)}</span></div>`).join('')}</div>
    ${h.human ? `<div class="her"><span class="lab">Ines · ${A.formatDate(h.human.date)} · ${esc(h.human.stance)}</span><p>${md(h.human.text)}</p></div>` : `<div class="lab" style="color:var(--ink-2)">she has not answered it</div>`}`;
  mark();
}
