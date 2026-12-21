// Lucubration — Agent Memory: borrowed light, photographed. Round two: not a table but one long exposure.
// Each hypothesis is the trail its light left across the months (height = how sure it was), drawn in that agent's
// own kind of light: Claude's as moonlit streaks, Codex's broken into slit-bars, Antigravity's as phosphor grains.
// Where she judged, the trail changes: kindled (it takes her flame and burns warm from that day) or occulted
// (it passes behind a dark disc and comes out dimmed). Abandoned trails fade out where the agent let them go.
import { A, h, $, $$, md, fmt, seal, afterglow, clamp, AGENTS, esc, bus } from './core.js';

let R;
const S = { agent: 'claude', hyp: null };
const T0 = Date.parse('2025-03-01'), T1 = Date.parse('2026-12-31');
const STATUS = { open: 'open', supported: 'supported', weakened: 'weakened', 'confirmed-by-human': 'kindled by her', 'rejected-by-human': 'occulted by her', abandoned: 'extinguished by itself' };

const agents = {
  id: 'agents', pos: [1, 0], title: 'Agent memory',
  build(el) {
    R = el;
    el.append(
      h('div', { class: 'rg-head am-head' }, h('div', { class: 'sc' }, 'agent memory · three stores, none of them hers'), h('div', { class: 'title' }, 'Borrowed light')),
      h('div', { class: 'am-left' }, h('div', { class: 'am-agents' }), h('div', { class: 'am-log' })),
      h('div', { class: 'am-detail' }),
      h('div', { class: 'am-under' }));
    agents.show('claude');
    bus.on('day', () => { if (S.cv) { paint(S.cv, S.g, S.hyp, S.hov); } });
  },
  enter(o) { if (o.agent) agents.show(o.agent); },
  // the exposure is made in the agent's own light; her lamp is only on the page where she answered it
  lights(W, H) {
    const c = $('.am-photo', R), r = c ? c.getBoundingClientRect() : { left: 60, top: 280, width: W * .58, height: H * .45 };
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, out = [];
    if (S.agent === 'claude') out.push({ x: r.left + r.width * .8, y: r.top - 120, rx: r.width * .9, ry: r.height * 1.2, i: 1.0, kind: 'moon' });
    if (S.agent === 'codex') [[-.42, 6], [-.1, 3], [.3, 10]].forEach(([k, w]) => out.push({ x: cx, y: cy + k * r.height, rx: r.width * .8, ry: w, i: 1.3, kind: 'slit', a: -.04 }));
    if (S.agent === 'antigravity') out.push({ x: cx, y: cy, rx: r.width * .65, ry: r.height * .85, i: 1.4, kind: 'phosphor' });
    out.push({ x: W * .86, y: H * .42, rx: W * .2, ry: H * .7, i: .55, kind: 'lamp' });
    return out;
  },
  resize() { renderLog(); },
  // the exposure is a dark slide: the plate is held down behind it so its light reads as light
  umbra() { const c = $('.am-photo', R); if (!c) return []; const r = c.getBoundingClientRect(); const z = parseFloat(getComputedStyle(R).zoom) || 1; return [[r.left - 10, r.top - 34, (S.g ? (S.g.x1 + 20) * z : r.width), r.height + 60, 50]]; },
  onKey(e, typing) {
    if (typing) return false;
    const m = { c: 'claude', x: 'codex', a: 'antigravity' }[e.key];
    if (m) { agents.show(m); return true; }
    const hs = A.agent(S.agent).memory.hypotheses, i = hs.findIndex(x => x.id === S.hyp);
    if (e.key === 'ArrowDown' || e.key === 'j') { pick(hs[clamp(i + 1, 0, hs.length - 1)].id); return true; }
    if (e.key === 'ArrowUp' || e.key === 'k') { pick(hs[clamp(i - 1, 0, hs.length - 1)].id); return true; }
    return false;
  },
  show(id) {
    S.agent = id; R.dataset.agent = id;
    const ag = A.agent(id), mem = ag.memory;
    $('.am-agents', R).innerHTML = '';
    for (const a of A.agents) {
      const k = AGENTS[a.id];
      $('.am-agents', R).append(h('button', { class: 'am-ag' + (a.id === id ? ' here' : ''), onclick: () => agents.show(a.id) },
        h('span', { class: 'c-' + k.cls, html: seal(a.id, .75, 22) }),
        h('span', { class: 'am-agn' }, h('span', { class: 'sc an' }, k.name, h('span', { class: 'k' }, k.key)), h('span', { class: 'sc' }, k.light + ' light'))));
    }
    $('.am-agents', R).append(h('p', { class: `am-self v-${AGENTS[id].cls}`, html: md(ag.self) }));
    renderLog(); pick(S.hyp && mem.hypotheses.find(x => x.id === S.hyp) ? S.hyp : (id === 'claude' ? 'cl-h-03' : mem.hypotheses[0].id));
    renderUnder();
    bus.emit('relight');
  }
};
export default agents;

const X = (iso, w) => clamp((Date.parse(iso) - T0) / (T1 - T0), 0, 1) * w;

function curve(hy, w, hgt, agent) {
  const pts = hy.history.map(e => [X(e.date, w), hgt - e.confidence * hgt, e.confidence, e.date]);
  const last = pts[pts.length - 1];
  const endX = hy.status === 'abandoned' ? last[0] : X(A.meta.today, w);
  pts.push([endX, last[1], last[2], A.meta.today]);
  let s = '';
  const col = `var(--${AGENTS[agent].cls})`;
  // the stated level, held as a step between revisions (confidence does not drift between entries)
  const path = pts.map((p, i) => i === 0 ? `M${p[0]} ${p[1]}` : `H${p[0]} V${p[1]}`).join(' ');
  if (agent === 'claude') s += `<path d="${pts.map((p, i) => i === 0 ? `M${p[0]} ${p[1]}` : `L${p[0]} ${p[1]}`).join(' ')}" fill="none" stroke="${col}" stroke-width="1.4" stroke-linejoin="round"/>`;
  if (agent === 'codex') { s += `<path d="${path}" fill="none" stroke="${col}" stroke-opacity=".35" stroke-width="1"/>`; for (let x = pts[0][0]; x <= endX; x += 4) { const p = [...pts].reverse().find(q => q[0] <= x) || pts[0]; s += `<line x1="${x}" x2="${x}" y1="${hgt}" y2="${p[1]}" stroke="${col}" stroke-width="1" stroke-opacity="${.25 + .6 * p[2]}"/>`; } }
  if (agent === 'antigravity') { for (let x = pts[0][0]; x <= endX; x += 2.2) { const p = [...pts].reverse().find(q => q[0] <= x) || pts[0]; const n = Math.round(1 + p[2] * 4); for (let k = 0; k < n; k++) { const jy = ((x * 13.7 + k * 31.1) % 7) - 3.5; s += `<circle cx="${x.toFixed(1)}" cy="${(p[1] + jy * (1.2 - p[2])).toFixed(1)}" r=".9" fill="${col}"/>`; } } }
  pts.slice(0, -1).forEach(p => s += `<circle cx="${p[0]}" cy="${p[1]}" r="2.2" fill="var(--ground)" stroke="${col}" stroke-width="1.2"/>`);
  if (hy.human) {
    const x = X(hy.human.date, w), y = (pts.find(p => p[3] >= hy.human.date) || last)[1];
    if (/reject/.test(hy.human.stance)) s += `<circle cx="${x}" cy="${y}" r="6.5" fill="var(--ground)" stroke="var(--occult)" stroke-width="1.4"/><line x1="${x - 9}" x2="${x + 9}" y1="${y}" y2="${y}" stroke="var(--occult)" stroke-width="1.4"/>`;
    else if (/confirm|accept/.test(hy.human.stance)) s += `<g transform="translate(${x - 6},${y - 7})" style="color:var(--flame)">${seal('human', 1, 12)}</g>`;
    else s += `<circle cx="${x}" cy="${y}" r="5" fill="none" stroke="var(--flame)" stroke-dasharray="2 2"/>`;
  }
  if (hy.status === 'abandoned') s += `<circle cx="${endX + 6}" cy="${last[1]}" r="3" fill="none" stroke="${col}" stroke-opacity=".6"/>`;
  return s;
}

const MOON = [183, 195, 211], SLIT = [203, 198, 220], PHOS = [162, 200, 181], FLAME = [233, 169, 91], OCC = '#B4472F';
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
function geoP() {
  const log = $('.am-log', R), W = log.clientWidth || 900, z = parseFloat(getComputedStyle(R).zoom) || 1, top = log.getBoundingClientRect().top;
  const H = Math.round(clamp((innerHeight - top) / z - 250, 240, 640));
  return { W, H, x0: 64, x1: W - 150, y0: 22, y1: H - 34 };
}
const PX = (iso, g) => g.x0 + clamp((Date.parse(iso) - T0) / (T1 - T0), 0, 1) * (g.x1 - g.x0);
const PY = (c, g) => g.y1 - c * (g.y1 - g.y0);
function trail(hy, g) {
  const pts = hy.history.map(e => [PX(e.date, g), PY(e.confidence, g), e.confidence, e.date]);
  const last = pts[pts.length - 1], endX = hy.status === 'abandoned' ? last[0] + 18 : PX(A.meta.today, g);
  pts.push([endX, last[1], last[2], A.meta.today]);
  return pts;
}
// the light along a trail, sampled every px: position, confidence, and what she did to it by then
function samples(hy, g) {
  const pts = trail(hy, g), out = [], hx = hy.human ? PX(hy.human.date, g) : 1e9;
  const kind = hy.human ? (/reject/.test(hy.human.stance) ? 'occ' : /confirm|accept/.test(hy.human.stance) ? 'kin' : 'note') : null;
  for (let k = 0; k < pts.length - 1; k++) {
    const [xa, ya, ca] = pts[k], [xb, yb, cb] = pts[k + 1];
    // held level, then a quick turn to the next stated level (confidence does not drift between entries)
    for (let x = xa; x < xb; x += 1) {
      const t = clamp((x - (xb - 10)) / 10, 0, 1), y = ya + (yb - ya) * t * t * (3 - 2 * t), c = ca + (cb - ca) * t;
      const after = x >= hx, fade = hy.status === 'abandoned' ? clamp((pts[pts.length - 1][0] - x) / 60, 0, 1) : 1;
      out.push({ x, y, c, warm: after && kind === 'kin' ? clamp((x - hx) / 30, 0, 1) : 0, dim: after && kind === 'occ' ? .28 : 1, fade });
    }
  }
  return { pts, out, hx, kind };
}
function paint(cv, g, sel, hov) {
  const dpr = Math.min(devicePixelRatio || 1, 2), ctx = cv.getContext('2d');
  cv.width = g.W * dpr; cv.height = g.H * dpr; cv.style.width = g.W + 'px'; cv.style.height = g.H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, g.W, g.H);
  const mem = A.agent(S.agent).memory, base = S.agent === 'claude' ? MOON : S.agent === 'codex' ? SLIT : PHOS;
  const day = document.body.classList.contains('day');
  ctx.globalCompositeOperation = day ? 'multiply' : 'lighter';
  const ink = c => day ? [Math.round(c[0] * .35), Math.round(c[1] * .35), Math.round(c[2] * .4)] : c;
  // the frame of the exposure: months as faint scratches on the plate, today as a hair of flame
  ctx.globalCompositeOperation = 'source-over';
  const ticks = ['2025-03-01', '2025-07-01', '2025-11-01', '2026-03-01', '2026-07-01', '2026-11-01'];
  ctx.strokeStyle = day ? 'rgba(40,35,28,.18)' : 'rgba(211,202,183,.10)'; ctx.lineWidth = 1;
  for (const t of ticks) { const x = Math.round(PX(t, g)) + .5; ctx.beginPath(); ctx.moveTo(x, g.y0 - 8); ctx.lineTo(x, g.y1 + 6); ctx.stroke(); }
  for (const c of [0, .5, 1]) { const y = Math.round(PY(c, g)) + .5; ctx.setLineDash([1, 5]); ctx.beginPath(); ctx.moveTo(g.x0, y); ctx.lineTo(g.x1, y); ctx.stroke(); ctx.setLineDash([]); }
  const tx = PX(A.meta.today, g); ctx.strokeStyle = rgba(day ? [162, 85, 28] : FLAME, .55); ctx.beginPath(); ctx.moveTo(tx + .5, g.y0 - 10); ctx.lineTo(tx + .5, g.y1 + 8); ctx.stroke();
  ctx.globalCompositeOperation = day ? 'multiply' : 'lighter';
  for (const hy of mem.hypotheses) {
    const { out, hx, kind, pts } = samples(hy, g), here = hy.id === sel, near = hy.id === hov, boost = here ? 1.6 : near ? 1.25 : 1;
    for (const p of out) {
      const col = ink(p.warm ? base.map((v, k) => Math.round(v + (FLAME[k] - v) * p.warm)) : base);
      const a = (.25 + .75 * p.c) * p.dim * p.fade * boost;
      if (S.agent === 'claude') {
        // a moonlit streak: a broad faint halo and a bright thin core, as a lamp moved slowly past an open shutter
        const fl = .75 + .5 * (Math.sin(p.x * .21 + hy.id.length) * .5 + Math.sin(p.x * .057 + 2) * .5) ** 2;
        ctx.fillStyle = rgba(col, .03 * a * fl); ctx.fillRect(p.x, p.y - 14, 1.2, 28);
        ctx.fillStyle = rgba(col, .08 * a * fl); ctx.fillRect(p.x, p.y - 6, 1.2, 12);
        ctx.fillStyle = rgba(col, .22 * a * fl); ctx.fillRect(p.x, p.y - 2.5, 1.2, 5);
        ctx.fillStyle = rgba(day ? col : [235, 240, 250], .7 * a); ctx.fillRect(p.x, p.y - .6 - p.c * .6, 1.2, 1.2 + p.c * 1.2);
      } else if (S.agent === 'codex') {
        // transmitted: the trail is cut into slit-bars, the taller the surer, with a coloured fringe
        if (Math.round(p.x) % 5 === 0) { const hh = 4 + 12 * p.c; ctx.fillStyle = rgba(col, .75 * a); ctx.fillRect(p.x, p.y - hh / 2, 1.1, hh); ctx.fillStyle = rgba(day ? [90, 40, 90] : [230, 150, 230], .18 * a); ctx.fillRect(p.x + 1.1, p.y - hh / 2, 1, hh); }
        ctx.fillStyle = rgba(col, .05 * a); ctx.fillRect(p.x, p.y - .5, 1, 1);
      } else {
        // phosphor: grains that hold the light, tighter as the claim firms
        const n = 1 + Math.round(p.c * 3), spread = (1.25 - p.c) * 9;
        for (let k = 0; k < n; k++) { const j = Math.sin(p.x * 12.99 + k * 78.2 + hy.id.length) * 43758.5453; const jy = ((j - Math.floor(j)) - .5) * 2 * spread; ctx.fillStyle = rgba(col, .55 * a); ctx.fillRect(p.x, p.y + jy, 1.3, 1.3); }
      }
    }
    // the stated levels: each revision is a point where the light was looked at again
    ctx.globalCompositeOperation = 'source-over';
    pts.slice(0, -1).forEach(p => { ctx.fillStyle = day ? '#DCD7CA' : '#0d0f1e'; ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, 7); ctx.fill(); ctx.strokeStyle = rgba(ink(base), here ? 1 : .7); ctx.lineWidth = 1.2; ctx.stroke(); });
    if (kind === 'kin') { const y = samples(hy, g).out.find(p => p.x >= hx)?.y ?? pts[0][1]; ctx.globalCompositeOperation = day ? 'multiply' : 'lighter'; const gr = ctx.createRadialGradient(hx, y, 0, hx, y, 34); gr.addColorStop(0, rgba(day ? [162, 85, 28] : FLAME, .75)); gr.addColorStop(.25, rgba(day ? [162, 85, 28] : FLAME, .22)); gr.addColorStop(1, rgba(FLAME, 0)); ctx.fillStyle = gr; ctx.fillRect(hx - 34, y - 34, 68, 68); ctx.globalCompositeOperation = 'source-over'; }
    if (kind === 'occ') { const y = samples(hy, g).out.find(p => p.x >= hx)?.y ?? pts[0][1]; ctx.fillStyle = day ? '#cfc9ba' : '#07080f'; ctx.beginPath(); ctx.arc(hx, y, 10, 0, 7); ctx.fill(); ctx.strokeStyle = OCC; ctx.lineWidth = 1.5; ctx.stroke(); }
    if (kind === 'note') { const y = samples(hy, g).out.find(p => p.x >= hx)?.y ?? pts[0][1]; ctx.strokeStyle = rgba(day ? [162, 85, 28] : FLAME, .8); ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.arc(hx, y, 6, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
    ctx.globalCompositeOperation = day ? 'multiply' : 'lighter';
  }
  ctx.globalCompositeOperation = 'source-over';
}
function renderLog() {
  const log = $('.am-log', R); if (!log) return;
  const mem = A.agent(S.agent).memory; log.innerHTML = '';
  const g = geoP();
  const ph = h('div', { class: 'am-photo', style: { height: g.H + 'px' } });
  const cv = h('canvas', { class: 'am-cv' }); ph.append(cv);
  const ticks = ['2025-03-01', '2025-07-01', '2025-11-01', '2026-03-01', '2026-07-01', '2026-11-01'];
  ticks.forEach(t => ph.append(h('span', { class: 'am-tick sc num', style: { left: PX(t, g) + 'px', top: (g.y1 + 10) + 'px' } }, fmt(t).split(' ').slice(1).join(' '))));
  ph.append(h('span', { class: 'am-tick sc am-today', style: { left: PX(A.meta.today, g) + 'px', top: (g.y0 - 20) + 'px' } }, 'today'));
  [[1, 'sure'], [.5, 'half'], [0, 'dark']].forEach(([c, w]) => ph.append(h('span', { class: 'am-yl sc num', style: { top: (PY(c, g) - 9) + 'px' } }, w)));
  // a tag at the end of each trail, where the light stands today; collisions pushed apart
  const tags = mem.hypotheses.map(hy => { const p = trail(hy, g); const e = p[p.length - 1]; return { hy, x: e[0] + 12, y: e[1] }; }).sort((a, b) => a.y - b.y);
  let prev = -1e9; for (const t of tags) { t.y = Math.max(t.y, prev + 17); prev = t.y; }
  for (const t of tags) ph.append(h('button', { class: `am-tag s-${t.hy.status}`, 'data-h': t.hy.id, style: { left: t.x + 'px', top: (t.y - 9) + 'px' }, onclick: () => pick(t.hy.id) }, h('span', { class: 'num' }, t.hy.confidence.toFixed(2)), ' ', t.hy.id.split('-').slice(-2).join('-')));
  const cap = h('div', { class: `am-cap v-${AGENTS[S.agent].cls}` });
  ph.append(cap);
  log.append(h('div', { class: 'sc am-axis' }, `${mem.hypotheses.length} hypotheses, one exposure, March 2025 to today · height is how sure it was · click a trail`), ph);
  S.g = g; S.cv = cv; S.cap = cap;
  const near = (ev) => { const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top; let best = null, bd = 22;
    for (const hy of mem.hypotheses) { const p = samples(hy, g).out; const q = p.find(s => s.x >= x) || p[p.length - 1]; if (!q || x < p[0].x - 8) continue; const d = Math.abs(q.y - y); if (d < bd) { bd = d; best = hy.id; } } return best; };
  cv.addEventListener('mousemove', ev => { const id = near(ev); cv.style.cursor = id ? 'pointer' : ''; if (id !== S.hov) { S.hov = id; paint(cv, g, S.hyp, S.hov); } });
  cv.addEventListener('mouseleave', () => { S.hov = null; paint(cv, g, S.hyp, null); });
  cv.addEventListener('click', ev => { const id = near(ev); if (id) pick(id); });
}
function caption() {
  const hy = A.get(S.hyp); if (!S.cap || !hy || !S.g) return;
  const p = trail(hy, S.g), e = p[p.length - 1], g = S.g;
  S.cap.textContent = hy.claim;
  // the caption goes in the widest dark band of the exposure across its span, never over another trail
  const w = Math.min(420, g.W * .5), x = clamp(e[0] - w - 30, g.x0 + 20, g.x1 - w);
  S.cap.style.width = w + 'px'; S.cap.style.left = x + 'px';
  const capH = S.cap.offsetHeight || 70, ys = [g.y0 - 10, g.y1 + 4];
  for (const o of A.agent(S.agent).memory.hypotheses) for (const p of samples(o, g).out) if (p.x >= x - 10 && p.x <= x + w + 10) ys.push(p.y);
  ys.sort((a, b) => a - b);
  let best = null, bg = 0; for (let k = 1; k < ys.length; k++) { const gap = ys[k] - ys[k - 1]; if (gap > bg) { bg = gap; best = (ys[k] + ys[k - 1]) / 2; } }
  S.cap.style.top = (bg > capH + 16 ? best - capH / 2 : g.y1 + 34) + 'px'; S.cap.style.bottom = '';
}

function pick(id) {
  S.hyp = id; $$('.am-tag', R).forEach(r => r.classList.toggle('here', r.dataset.h === id));
  if (S.cv) { paint(S.cv, S.g, id, S.hov); caption(); }
  const hy = A.get(id), ag = AGENTS[S.agent], d = $('.am-detail', R); d.innerHTML = '';
  d.append(
    h('div', { class: 'am-dh' }, h('span', { class: 'c-' + ag.cls, html: seal(S.agent, hy.confidence, 30) }), h('div', {}, h('div', { class: 'sc' }, `${id} · ${ag.name} · since ${fmt(hy.created)}`), h('div', { class: 'sc am-dst' }, `${STATUS[hy.status]} · `, h('span', { class: 'num' }, hy.confidence.toFixed(2))))),
    h('h2', { class: `am-dclaim v-${ag.cls}` }, hy.claim));
  const ev = h('div', { class: 'am-ev' });
  for (const e of hy.evidence) {
    const prov = A.provenanceOf(e.ref);
    ev.append(h('div', { class: 'am-e ' + (e.weight > 0 ? 'for' : 'against') }, h('span', { class: 'am-ew', title: e.weight > 0 ? 'for' : 'against' }),
      h('div', {}, h('div', { class: `v-${ag.cls} am-en` }, e.note), h('div', { class: 'sc am-er' }, A.label(e.ref) || e.ref, ` · ${prov === 'human' ? 'her words' : prov}`))));
  }
  d.append(h('div', { class: 'sc am-sub' }, 'evidence · lit for, in shadow against'), ev);
  d.append(h('div', { class: 'sc am-sub' }, 'its history'), h('ol', { class: 'am-hist' }, hy.history.map(e => h('li', {}, h('span', { class: 'sc num' }, `${fmt(e.date)} · ${e.confidence.toFixed(2)}`), h('span', { class: `v-${ag.cls}` }, e.note)))));
  if (hy.human) d.append(h('div', { class: 'am-her' }, h('span', { class: 'c-ines', html: seal('human', 1, 13) }), h('div', {}, h('div', { class: 'sc', glow: hy.human.date }, `${fmt(hy.human.date)} · Ines · ${hy.human.stance}`), h('p', { class: 'v-ines', html: md(hy.human.text) }))));
}

function renderUnder() {
  const mem = A.agent(S.agent).memory, u = $('.am-under', R), ag = AGENTS[S.agent];
  u.innerHTML = '';
  const col = (label, items, f) => h('div', { class: 'am-uc' }, h('div', { class: 'sc' }, label), h('ul', {}, items.map(f)));
  u.append(
    col(`what it believes about her · ${mem.understanding.length}`, mem.understanding.slice(0, 5), x => h('li', { class: `v-${ag.cls}`, title: x.text }, x.title, h('span', { class: 'sc num' }, ` · rev. ${x.revisions.length}`))),
    col(`its readings · ${mem.interpretations.length}`, mem.interpretations.slice(0, 5), x => h('li', { class: `v-${ag.cls}`, title: x.text }, x.title, h('span', { class: 'sc num' }, ` · ${x.confidence.toFixed(2)}`))),
    col(`its dossiers · ${mem.research.length}`, mem.research.slice(0, 4), x => h('li', { class: `v-${ag.cls}`, title: x.summary }, x.question.length > 70 ? x.question.slice(0, 68) + '…' : x.question)));
}
