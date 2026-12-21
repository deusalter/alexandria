// Lucubration — Human Memory: a long exposure. The lamp she has carried since 9 January 2011,
// photographed with the shutter open: one trail spiralling out to today, cooling toward the past.
// Each entry is a bead on the trail; selecting one rekindles it at full reading light.
import { A, h, $, $$, md, fmt, seal, afterglow, tempOf, clamp, lerp, AGENTS, bus } from './core.js';

let R, cv, ov, ctx, octx, W, H, dpr;
const S = { sel: null, hover: null, beads: [], flare: 0 };
const T0 = Date.parse(A.meta.earliest || '2011-01-09'), T1 = Date.parse(A.meta.today), ARRIVE = Date.parse(A.meta.alexandriaSince);
const TURNS = 4.25;

function geo() {
  // the spiral keeps clear of the legend above it: its outer ring and year labels stay at least 36 px below the key
  const k = R && R.querySelector('.hm-key'), kb = k ? k.getBoundingClientRect().bottom - R.getBoundingClientRect().top : 0, top = kb > 0 ? kb + 36 : 0;
  let cy = Math.round(H * .57), rMax = Math.min(H * .355, W * .22);
  if (top && cy - rMax < top) { rMax = Math.min(rMax, (H - 56 - top) / 2); cy = Math.round(Math.max(cy, top + rMax)); }
  return { cx: Math.round(W * .31), cy, rMax, r0: rMax * .08 };
}
function at(t, off = 0) { const g = geo(); const r = g.r0 + (g.rMax - g.r0) * Math.pow(t, .78) + off; const a = -Math.PI / 2 + t * TURNS * Math.PI * 2; return [g.cx + Math.cos(a) * r, g.cy + Math.sin(a) * r, a]; }
const tOf = iso => clamp((Date.parse(iso) - T0) / (T1 - T0), 0, 1);

const memory = {
  id: 'memory', pos: [-1, 1], title: 'Human memory',
  build(el) {
    R = el;
    cv = h('canvas', { class: 'hm-cv' }); ov = h('canvas', { class: 'hm-cv hm-ov' });
    el.append(cv, ov,
      h('div', { class: 'rg-head hm-head' }, h('div', { class: 'sc' }, 'human memory · 93 entries · 9 Jan 2011 – today'), h('div', { class: 'title' }, 'A long exposure'),
        h('p', { class: 'v-book' }, 'One lamp, carried for sixteen years, photographed with the shutter open. The trail cools along a blackbody curve toward the centre, where it began. Nothing a machine wrote is on it.'),
      h('div', { class: 'hm-key sc' }, h('span', { class: 'kd' }), 'her own · ', h('span', { class: 'kd hol' }), 'a letter received · ', h('span', { class: 'kd ag' }), 'a conversation with an agent · ', h('span', { class: 'k' }, '←'), h('span', { class: 'k' }, '→'), ' through time')),
      h('div', { class: 'hm-read' }));
    ctx = cv.getContext('2d'); octx = ov.getContext('2d');
    ov.addEventListener('mousemove', e => { const b = pick(e.clientX, e.clientY); if (b !== S.hover) { S.hover = b; ov.style.cursor = b ? 'pointer' : 'default'; overlay(); } });
    ov.addEventListener('click', e => { const b = pick(e.clientX, e.clientY); if (b) select(b.m.id); });
    bus.on('day', () => { if (R.classList.contains('on')) { paint(); overlay(); } });
    resize(); select('h-2019-03-17', true);
  },
  enter(o) { resize(); if (o.id) select(o.id); },
  lights(W, H) { const g = geo(); return [{ x: W * .76, y: H * .5, rx: W * .26, ry: H * .8, i: 1, w: 1 }, { x: g.cx, y: g.cy, rx: g.rMax * 1.3, ry: g.rMax * 1.3, i: .35, w: .2 }]; },
  resize() { resize(); },
  onKey(e, typing) {
    if (typing) return false;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = A.memories.findIndex(m => m.id === S.sel); const n = A.memories[clamp(i + (e.key === 'ArrowRight' ? 1 : -1), 0, A.memories.length - 1)]; select(n.id); return true; }
    return false;
  }
};
export default memory;

function resize() { if (!cv) return; dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; for (const c of [cv, ov]) { c.width = W * dpr; c.height = H * dpr; } paint(); overlay(); }

function paint() {
  const day = document.body.classList.contains('day');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = day ? 'multiply' : 'lighter';
  // the trail: thousands of short segments, each its own colour temperature; a soft pass then a sharp one
  const N = 2400;
  for (const pass of [0, 1]) {
    let prev = at(0);
    for (let i = 1; i <= N; i++) {
      const t = i / N, p = at(t);
      const iso = new Date(T0 + t * (T1 - T0)).toISOString().slice(0, 10);
      ctx.strokeStyle = afterglow(iso, day);
      ctx.globalAlpha = pass === 0 ? (day ? .08 : .07) : (day ? .55 : .5) * (.35 + .65 * t);
      ctx.lineWidth = pass === 0 ? 7 : 1.1 + t * .5;
      ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); prev = p;
    }
  }
  // borrowed lights: from 2 March 2025 three faint threads run beside hers, outside it
  const ta = tOf(A.meta.alexandriaSince);
  ['claude', 'codex', 'antigravity'].forEach((ag, k) => {
    ctx.globalAlpha = day ? .5 : .45; ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--' + (ag === 'antigravity' ? 'anti' : ag));
    for (let t = ta; t <= 1; t += .0016) { const p = at(t, 9 + k * 5); ctx.fillRect(p[0] - .6, p[1] - .6, 1.2, 1.2); }
  });
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  // years
  ctx.font = '13px Literata'; ctx.fillStyle = day ? 'rgba(70,62,50,.95)' : 'rgba(170,162,146,.95)'; ctx.letterSpacing = '1px';
  for (let y = 2012; y <= 2026; y++) { const t = tOf(y + '-01-01'), p = at(t, -16), q = at(t, -6), r2 = at(t, 6); ctx.fillText(String(y), p[0] - 12, p[1] + 4); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = .6; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(...at(t, -10).slice(0, 2)); ctx.stroke(); }
  const pa = at(ta, 30); ctx.fillStyle = day ? 'rgba(44,67,96,.8)' : 'rgba(183,195,211,.75)'; ctx.textAlign = 'right'; ctx.fillText('2 Mar 2025', pa[0] - 2, pa[1] - 4); ctx.fillText('the agents arrive', pa[0] - 2, pa[1] + 12); ctx.textAlign = 'left';
  const pt = at(1, 18); ctx.fillStyle = day ? '#A2551C' : '#E9A95B'; ctx.fillText('today', pt[0] - 4, pt[1] + 18);
  // beads
  S.beads = A.memories.map(m => {
    const t = tOf(m.date), [x, y] = at(t), r = 2 + Math.sqrt(m.words) / 7;
    const kind = m.voice === 'correspondent' ? 'corr' : (m.turns && m.with && AGENTS[m.with]) ? 'agent' : 'human';
    return { m, x, y, r, t, kind };
  });
  for (const b of S.beads) {
    const c = afterglow(b.m.date, day);
    ctx.fillStyle = day ? '#E7E4DB' : '#0d0b09'; ctx.beginPath(); ctx.arc(b.x, b.y, b.r + 1.5, 0, 7); ctx.fill();
    if (b.kind === 'corr') { ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 7); ctx.stroke(); }
    else { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 7); ctx.fill(); }
    if (b.kind === 'agent') { ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--' + (b.m.with === 'antigravity' ? 'anti' : b.m.with)); ctx.beginPath(); ctx.arc(b.x + b.r + 3.5, b.y, 1.6, 0, 7); ctx.fill(); }
  }
}

function pick(x, y) { let best = null, bd = 14; for (const b of S.beads) { const d = Math.hypot(b.x - x, b.y - y) - b.r; if (d < bd) { bd = d; best = b; } } return best; }

function overlay() {
  const day = document.body.classList.contains('day');
  octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, W, H);
  const sel = S.beads.find(b => b.m.id === S.sel);
  if (sel) {
    // rekindled: the bead burns at today's temperature again while it is attended to
    const k = S.flare;
    const g = octx.createRadialGradient(sel.x, sel.y, 0, sel.x, sel.y, 26);
    g.addColorStop(0, day ? 'rgba(162,85,28,.25)' : `rgba(255,214,160,${.35 * k})`); g.addColorStop(1, 'rgba(255,214,160,0)');
    octx.fillStyle = g; octx.beginPath(); octx.arc(sel.x, sel.y, 26, 0, 7); octx.fill();
    octx.fillStyle = day ? '#5a2e0c' : '#FFE2B8'; octx.beginPath(); octx.arc(sel.x, sel.y, sel.r + .5, 0, 7); octx.fill();
    octx.strokeStyle = day ? '#A2551C' : '#E9A95B'; octx.lineWidth = 1; octx.beginPath(); octx.arc(sel.x, sel.y, sel.r + 6, 0, 7); octx.stroke();
    // a thread of light to the open entry
    const rd = $('.hm-read', R).getBoundingClientRect();
    const tx = rd.left - 22, ty = Math.min(Math.max(sel.y, rd.top + 30), rd.top + 60);
    const lg = octx.createLinearGradient(sel.x, sel.y, tx, ty); lg.addColorStop(0, day ? 'rgba(162,85,28,.6)' : 'rgba(233,169,91,.55)'); lg.addColorStop(1, 'rgba(233,169,91,0.05)');
    octx.strokeStyle = lg; octx.lineWidth = 1; octx.beginPath(); octx.moveTo(sel.x + sel.r + 6, sel.y); octx.bezierCurveTo(sel.x + 120, sel.y, tx - 120, ty, tx, ty); octx.stroke();
  }
  if (S.hover && S.hover !== sel) {
    const b = S.hover; octx.strokeStyle = day ? '#28231C' : '#D3CAB7'; octx.lineWidth = 1; octx.beginPath(); octx.arc(b.x, b.y, b.r + 5, 0, 7); octx.stroke();
    octx.font = '13px "Roboto Serif"'; octx.fillStyle = day ? '#3B2A16' : '#E0CFAE';
    const s = `${fmt(b.m.date)} · ${b.m.title}`; const w = octx.measureText(s).width;
    const tx = clamp(b.x + 14, 10, W - w - 20);
    octx.fillStyle = day ? 'rgba(231,228,219,.9)' : 'rgba(13,11,9,.85)'; octx.fillRect(tx - 6, b.y - 22, w + 12, 20);
    octx.fillStyle = day ? '#3B2A16' : '#E0CFAE'; octx.fillText(s, tx, b.y - 8);
  }
}

function select(id, instant) {
  S.sel = id; const m = A.get(id);
  const rd = $('.hm-read', R); rd.innerHTML = '';
  const corr = m.voice === 'correspondent';
  const who = m.with ? (A.meta.correspondents.find(c => c.id === m.with)?.name || AGENTS[m.with]?.name) : null;
  rd.append(
    h('div', { class: 'hm-meta' }, h('span', { class: 'sc num', glow: m.date }, fmt(m.date)), h('span', { class: 'sc' }, ` · ${m.kind.replace('-', ' ')}${who ? ' · ' + (corr ? 'from ' : 'with ') + who : ''}`), h('span', { class: 'sc hm-temp num' }, `${Math.round(tempOf(m.date) / 10) * 10} K`)),
    h('h2', { class: 'hm-title ' + (corr ? 'v-corr' : 'v-ines') }, m.title),
    m.place ? h('div', { class: 'sc hm-place' }, m.place) : null);
  const body = h('div', { class: 'hm-body' });
  if (m.turns) {
    for (const t of m.turns) {
      const ag = AGENTS[t.who]; const isHer = t.who === 'ines';
      const v = isHer ? 'v-ines' : ag ? 'v-' + ag.cls : 'v-corr';
      body.append(h('div', { class: 'hm-turn' }, h('span', { class: isHer ? 'c-ines' : ag ? 'c-' + ag.cls : 'c-corr', html: seal(isHer ? 'human' : ag ? t.who : 'correspondent', .7, 11) }), h('p', { class: v, html: md(t.text) })));
    }
  } else m.text.forEach(p => body.append(h('p', { class: corr ? 'v-corr' : 'v-ines', html: md(p) })));
  rd.append(body);
  const links = (m.links || []).map(l => A.label(l)).filter(Boolean);
  rd.append(h('div', { class: 'hm-foot sc' }, `${m.source}${links.length ? ' · touches ' + [...new Set(links)].filter((x, i, a) => !a.some((y, j) => j !== i && y.startsWith(x) && y.length > x.length)).slice(0, 3).join(' · ') : ''}`));
  rd.scrollTop = 0;
  S.flare = instant ? 1 : 0; const t0 = performance.now();
  (function f() { S.flare = clamp((performance.now() - t0) / 600, 0, 1); overlay(); if (S.flare < 1) requestAnimationFrame(f); })();
}
