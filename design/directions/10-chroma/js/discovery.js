// DISCOVERY — the light table, where the voices' lights are brought together.
// The sources of a discovery are lamps; each throws a beam of its voice's light towards the claim, and where the
// beams cross, light adds. Everything is printed the way light is separated for print: three channel screens,
// R at 15°, G at 75°, B at 45°, dots whose area is the amount of light.
// The title is printed in those three separations, out of register by the doubt and on a screen whose pitch is
// the doubt too: a weak claim is coarse and misregistered. Dragging the separations together closes them and
// fines the screen; at register the title is no longer a print at all, it is crisp white type, and that act is
// keeping it. A contested claim cannot close: what is left is the dissent. A dismissed one prints in grey at low resolution.
// Letters never stand on halftone: every text block keeps a calm ground and the beams fade before reaching it.
import { state, onLight, foot } from './app.js';
import { VOICES, voiceFull } from './tokens.js';
import { sigil } from './process.js';
import { esc, md } from './summon.js';

const A = window.ALEXANDRIA;
let D = null;
const ORDER = ['new', 'contested', 'kept', 'dismissed'];
const LABEL = { new: 'new', contested: 'contested', kept: 'kept', dismissed: 'dismissed' };
const MAXOFF = 34;
const SEP = [{ c: '#ff2a12', a: 15, dx: -1, dy: -0.12 }, { c: '#18ff3a', a: 75, dx: 0, dy: 0 }, { c: '#2a3cff', a: 45, dx: 1, dy: 0.12 }];
const statusOf = d => D.local[d.id] ? D.local[d.id].status : d.status;
function sorted() { return ORDER.flatMap(s => A.discoveries.filter(d => statusOf(d) === s)); }
function dissent(d) { return Math.round(8 + (1 - d.strength) * 18); }
function doubt(d) {
  const st = statusOf(d), loc = D.local[d.id];
  if (loc && loc.off != null) return loc.off;
  if (st === 'kept' || st === 'dismissed') return 0;
  if (st === 'contested') return dissent(d);
  return Math.round((1 - d.strength) * MAXOFF + 6);
}
const provColour = p => p === 'book' ? '#ece6d4' : p === 'correspondent' ? '#ffc24a' : voiceFull(p === 'human' ? 'human' : p).hex;

export async function mount(el, ctx) {
  D = { el, offs: [], local: {} };
  D.sel = A.get(ctx.sub && ctx.sub.startsWith('d-') ? ctx.sub : (A.discoveries.find(d => d.status === 'new') || A.discoveries[0]).id);
  el.innerHTML = `<div class="dsc2">
    <canvas class="dsc-light"></canvas>
    <div class="dsc-body">
      <div class="lab dk"></div>
      <canvas class="dsc-title" tabindex="0"></canvas>
      <div class="lab reg"></div>
      <p class="thesis"></p>
    </div>
    <div class="nodes2"></div>
    <div class="dsc-side"></div>
    <nav class="dsc-reg" aria-label="the thirty discoveries"></nav>
  </div>`;
  el.querySelector('.dsc-reg').addEventListener('click', e => { const a = e.target.closest('[data-d]'); if (a) select(A.get(a.dataset.d)); });
  const kh = e => {
    if (!D) return; const k = e.key.toLowerCase();
    if (k === 'k') setStatus('kept'); else if (k === 'x') setStatus('contested'); else if (k === 'd') setStatus('dismissed');
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const all = sorted(); const i = all.indexOf(D.sel); select(all[Math.max(0, Math.min(all.length - 1, i + ((e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : -1)))]); e.preventDefault(); }
  };
  addEventListener('keydown', kh); D.offs.push(() => removeEventListener('keydown', kh));
  const rz = () => show(); addEventListener('resize', rz); D.offs.push(() => removeEventListener('resize', rz));
  D.offs.push(onLight(() => D && show()));
  dragable(el.querySelector('.dsc-title'));
  foot('drag the title into register to keep it · K keep · X contest · D dismiss · ← → through the thirty');
  await document.fonts.load('420 76px "Roboto Serif"');
  show();
}
export async function update(ctx) { if (ctx.sub && A.get(ctx.sub)) select(A.get(ctx.sub)); }
export function unmount() { D && D.offs.forEach(f => f()); D = null; }
function select(d) { D.sel = d; history.replaceState(null, '', '#discovery/' + d.id); show(); }

function show() {
  if (!D) return;
  const d = D.sel, st = statusOf(d), ag = VOICES[d.agent], el = D.el;
  const kk = el.querySelector('.dk');
  kk.innerHTML = `<span class="sg"></span>found by ${esc(ag.label)} · ${A.formatDate(d.date)} · ${esc(d.kind)} · strength ${d.strength.toFixed(2)} · ${LABEL[st]}`;
  kk.querySelector('.sg').appendChild(sigil(d.agent, voiceFull(d.agent), null));
  el.querySelector('.thesis').innerHTML = md(d.thesis);
  // the lamps: the sources, across the lower half of the table
  const N = el.querySelector('.nodes2');
  N.innerHTML = d.nodes.map((n, i) => { const pv = A.provenanceOf(n.ref); return `<figure class="nd2 p-${pv}" data-i="${i}"><span class="lamp2" style="background:${provColour(pv)}"></span><blockquote>${md(n.quote)}</blockquote><figcaption class="lab">${esc(A.label(n.ref) || n.ref)}<span class="role">${esc(n.role)}</span></figcaption></figure>`; }).join('');
  const S = el.querySelector('.dsc-side');
  S.innerHTML = `<p class="expl">${md(d.explanation)}</p>
    ${d.response ? `<div class="resp2"><span class="lab">Ines · ${A.formatDate(d.response.date)} · ${esc(d.response.stance)}</span><p>${md(d.response.text)}${d.response.reason ? ' — ' + md(d.response.reason) : ''}</p></div>` : `<div class="resp2 none lab">she has not answered</div>`}
    <div class="acts2 lab"><button data-s="kept"><b>K</b> keep</button><button data-s="contested"><b>X</b> contest</button><button data-s="dismissed"><b>D</b> dismiss</button><span>or drag the title into register</span></div>`;
  S.querySelector('.acts2').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setStatus(b.dataset.s); });
  regMarks();
  layoutNodes();
  title(doubt(d));
  regLabel(doubt(d));
  light();
}

// ── the title, in three separations ─────────────
function title(off) {
  const cv = D.el.querySelector('.dsc-title'), d = D.sel, st = statusOf(d), dpr = Math.min(2, devicePixelRatio || 1);
  const W = cv.parentElement.clientWidth, size = W < 900 ? 60 : 76, lh = size * 1.04;
  const mk = document.createElement('canvas').getContext('2d');
  const font = st === 'dismissed' ? `400 ${size}px "Redaction 35"` : `420 ${size}px "Roboto Serif"`;
  mk.font = font; mk.fontStretch = 'expanded';
  const words = d.title.split(' '), lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (mk.measureText(t).width > W - 60 && cur) { lines.push(cur); cur = w; } else cur = t; }
  lines.push(cur);
  const H = Math.ceil(lines.length * lh + size * 0.35);
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const setFont = c => { c.font = font; c.fontStretch = 'expanded'; c.textBaseline = 'alphabetic'; };
  const text = (c, dx = 0, dy = 0) => lines.forEach((l, i) => c.fillText(l, 30 + dx, size * 0.95 + i * lh + dy));
  setFont(ctx);
  if (st === 'dismissed') { ctx.fillStyle = '#6f6b66'; text(ctx); return; }
  if (off <= 0.5) { ctx.fillStyle = '#f4f1ea'; text(ctx); return; }   // in register: no longer a print
  // the mask, at device resolution
  const m = document.createElement('canvas'); m.width = W * dpr; m.height = H * dpr;
  const mc = m.getContext('2d'); mc.setTransform(dpr, 0, 0, dpr, 0, 0); setFont(mc); mc.fillStyle = '#fff'; text(mc);
  const md_ = mc.getImageData(0, 0, m.width, m.height).data, MW = m.width, MH = m.height;
  const cov = (x, y) => { x = Math.round(x * dpr); y = Math.round(y * dpr); if (x < 0 || y < 0 || x >= MW || y >= MH) return 0; return md_[(y * MW + x) * 4] / 255; };
  const pitch = 2.2 + off * 0.13;                                        // doubt is also the coarseness of the screen
  ctx.globalCompositeOperation = 'lighter';
  cv.style.filter = 'blur(0.35px)';                                     // ink spreads a little: soft, not a pixel effect (one filter for the whole plate)
  for (const s of SEP) {
    ctx.fillStyle = s.c;
    const a = s.a * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), R = Math.hypot(W, H);
    const sx = s.dx * off, sy = s.dy * off; ctx.beginPath();
    for (let v = -R; v < R; v += pitch) for (let u = -R; u < R; u += pitch) {
      const x = u * ca - v * sa + W / 2, y = u * sa + v * ca + H / 2;
      if (x < -pitch || y < -pitch || x > W + pitch || y > H + pitch) continue;
      const c = (cov(x - sx, y - sy) + cov(x - sx + pitch * 0.3, y - sy) + cov(x - sx, y - sy + pitch * 0.3) + cov(x - sx - pitch * 0.3, y - sy - pitch * 0.3)) / 4;
      if (c < 0.04) continue;
      const r = pitch * 0.6 * Math.sqrt(c); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 6.2832);
    }
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}
function regLabel(off) {
  const d = D.sel, st = statusOf(d), floor = st === 'contested' ? dissent(d) : 0;
  D.el.querySelector('.reg').textContent = st === 'dismissed' ? 'dismissed · printed in grey, at low resolution'
    : off <= 0.5 ? 'in register · white light · kept'
    : `out of register by ${off.toFixed(0)} px · screen ${(2.2 + off * 0.13).toFixed(1)} px${floor ? ` · cannot close below ${floor} px: that is the dissent` : ' · drag the title to close it'}`;
}
function dragable(h) {
  let x0 = null, o0 = 0;
  h.addEventListener('pointerdown', e => { if (statusOf(D.sel) === 'dismissed') return; x0 = e.clientX; o0 = doubt(D.sel); h.setPointerCapture(e.pointerId); });
  h.addEventListener('pointermove', e => {
    if (x0 == null) return;
    const st = statusOf(D.sel), floor = st === 'contested' ? dissent(D.sel) : 0;
    const off = Math.max(floor, Math.min(MAXOFF + 10, o0 - Math.abs(e.clientX - x0) * 0.35));
    D.local[D.sel.id] = { ...(D.local[D.sel.id] || { status: st }), off };
    title(off); regLabel(off);
  });
  h.addEventListener('pointerup', () => {
    if (x0 == null) return; x0 = null;
    if (doubt(D.sel) <= 2 && statusOf(D.sel) !== 'contested') setStatus('kept');
  });
}
function setStatus(s) {
  const d = D.sel, from = doubt(d);
  const to = s === 'kept' ? 0 : s === 'contested' ? dissent(d) : 0;
  D.local[d.id] = { status: s, off: null };
  if (s === 'dismissed' || matchMedia('(prefers-reduced-motion: reduce)').matches) { show(); return; }
  // six stepped frames at 12 fps: the separations slide together at the machine's tempo
  let k = 0; const step = () => { if (!D) return; k++; const o = from + (to - from) * k / 6; D.local[d.id].off = o; title(o); regLabel(o); if (k < 6) setTimeout(step, 83); else { D.local[d.id].off = null; show(); } };
  step();
}

// ── the thirty, as registration marks ─────────────
function regMarks() {
  const nav = D.el.querySelector('.dsc-reg');
  nav.innerHTML = ORDER.map(s => { const ds = A.discoveries.filter(d => statusOf(d) === s); if (!ds.length) return ''; return `<div class="rg-grp"><span class="lab">${LABEL[s]} ${ds.length}</span><div class="rg-row">${ds.map(d => `<a data-d="${d.id}" class="rg ${d === D.sel ? 'on' : ''}" title="${esc(d.title)}"><canvas></canvas></a>`).join('')}</div></div>`; }).join('');
  nav.querySelectorAll('.rg').forEach(a => {
    const d = A.get(a.dataset.d), cv = a.querySelector('canvas'), S = 30, dpr = 2; cv.width = S * dpr; cv.height = S * dpr; cv.style.width = S + 'px'; cv.style.height = S + 'px';
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.lineWidth = 1.6; c.globalCompositeOperation = 'lighter';
    const st = statusOf(d), off = Math.min(7, doubt(d) * 0.2);
    const ring = (col, dx, dy) => { c.strokeStyle = col; c.beginPath(); c.arc(S / 2 + dx, S / 2 + dy, 8, 0, 6.2832); c.moveTo(S / 2 + dx - 13, S / 2 + dy); c.lineTo(S / 2 + dx + 13, S / 2 + dy); c.moveTo(S / 2 + dx, S / 2 + dy - 13); c.lineTo(S / 2 + dx, S / 2 + dy + 13); c.stroke(); };
    if (st === 'dismissed') ring('#5d5a56', 0, 0);
    else if (off < 0.3) ring('#f4f1ea', 0, 0);
    else SEP.forEach(s => ring(s.c, s.dx * off, s.dy * off * 4));
  });
}

// ── the lamps and their beams ─────────────
function layoutNodes() {
  const el = D.el, W = el.clientWidth, H = el.clientHeight, figs = [...el.querySelectorAll('.nd2')];
  const body = el.querySelector('.dsc-body'), bw = body.clientWidth, left = 56;
  const n = figs.length, span = bw - 20, fw = Math.min(230, span / n - 18);
  figs.forEach((f, i) => {
    const x = left + (n === 1 ? span / 2 : i * (span - fw) / (n - 1));
    const lift = Math.sin(Math.PI * (n === 1 ? 0.5 : i / (n - 1))) * 46; // a shallow arc: the lamps face the claim
    f.style.left = x + 'px'; f.style.width = fw + 'px'; f.style.top = (H - 300 + 46 - lift) + 'px';
  });
}
function light() {
  const el = D.el, cv = el.querySelector('.dsc-light'), W = el.clientWidth, H = el.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const st = statusOf(D.sel); if (st === 'dismissed') return;
  const er = el.getBoundingClientRect(), tr = el.querySelector('.dsc-title').getBoundingClientRect();
  const tx = tr.left - er.left + tr.width * 0.4, ty = tr.bottom - er.top + 4;
  const lamps = [...el.querySelectorAll('.lamp2')].map(l => { const r = l.getBoundingClientRect(), c = l.style.background.match(/\d+/g).map(v => +v / 255); return { x: r.left - er.left + r.width / 2, y: r.top - er.top, c: c.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)) }; });
  // calm ground around every piece of text: beams fade out before they reach letters
  const calm = [...el.querySelectorAll('.dk, .dsc-title, .reg, .thesis, .nd2 blockquote, .nd2 figcaption, .dsc-side, .dsc-reg')].map(n => { const r = n.getBoundingClientRect(); return [r.left - er.left - 10, r.top - er.top - 8, r.right - er.left + 10, r.bottom - er.top + 8]; });
  const calmAt = (x, y) => { let m = 1; for (const [a, b, c, d] of calm) { const dx = Math.max(a - x, 0, x - c), dy = Math.max(b - y, 0, y - d), dd = Math.hypot(dx, dy); m = Math.min(m, Math.min(1, dd / 30)); } return m; };
  const field = (x, y) => {
    const out = [0, 0, 0];
    for (const L of lamps) {
      const ax = tx - L.x, ay = ty - L.y, len = Math.hypot(ax, ay), ux = ax / len, uy = ay / len;
      const px = x - L.x, py = y - L.y, s = (px * ux + py * uy) / len, dd = Math.abs(px * uy - py * ux);
      if (s < -0.05 || s > 1.1) continue;
      const w = 16 + s * 150, k = Math.exp(-(dd * dd) / (w * w)) * (1 - s * 0.45) * (s > 1 ? (1.1 - s) * 10 : 1) * 0.55;
      for (let i = 0; i < 3; i++) out[i] += L.c[i] * k;
    }
    return out;
  };
  ctx.globalCompositeOperation = 'lighter'; cv.style.filter = 'blur(0.3px)';
  const pitch = 7;
  for (const [si, s] of SEP.entries()) {
    ctx.fillStyle = s.c; ctx.beginPath();
    const a = s.a * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), R = Math.hypot(W, H);
    for (let v = -R; v < R; v += pitch) for (let u = -R; u < R; u += pitch) {
      const x = u * ca - v * sa + W / 2, y = u * sa + v * ca + H / 2;
      if (x < 0 || y < 0 || x > W || y > H) continue;
      const f = field(x, y)[si]; if (f < 0.02) continue;
      const k = Math.min(1, f) * calmAt(x, y); if (k < 0.03) continue;
      const r = pitch * 0.58 * Math.sqrt(k); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 6.2832);
    }
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}
