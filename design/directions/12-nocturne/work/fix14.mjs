import fs from 'fs';
let f = 'js/agents.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a.slice(0, 80)); s = s.split(a).join(b); };
rep(`// Lucubration — Agent Memory: borrowed light, measured. Each agent's store is an observatory log.
// Hypotheses are light curves (confidence over time) drawn in the agent's own light texture;
// her verdicts are marked where they happened: a flame where she confirmed, an occultation where she rejected.`,
`// Lucubration — Agent Memory: borrowed light, photographed. Round two: not a table but one long exposure.
// Each hypothesis is the trail its light left across the months (height = how sure it was), drawn in that agent's
// own kind of light: Claude's as moonlit streaks, Codex's broken into slit-bars, Antigravity's as phosphor grains.
// Where she judged, the trail changes: kindled (it takes her flame and burns warm from that day) or occulted
// (it passes behind a dark disc and comes out dimmed). Abandoned trails fade out where the agent let them go.`);
rep(`  lights(W, H) { return [{ x: W * .33, y: H * .55, rx: W * .4, ry: H * .7, i: .85, w: .3 }, { x: W * .8, y: H * .5, rx: W * .25, ry: H * .8, i: 1, w: .6 }]; },`,
`  // the exposure is made in the agent's own light; her lamp is only on the page where she answered it
  lights(W, H) {
    const c = $('.am-photo', R), r = c ? c.getBoundingClientRect() : { left: 60, top: 280, width: W * .58, height: H * .45 };
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, out = [];
    if (S.agent === 'claude') out.push({ x: r.left + r.width * .85, y: r.top - 40, rx: r.width * .85, ry: r.height * 1.3, i: 1.35, kind: 'moon' });
    if (S.agent === 'codex') [[-.42, 6], [-.1, 3], [.3, 10]].forEach(([k, w]) => out.push({ x: cx, y: cy + k * r.height, rx: r.width * .8, ry: w, i: 1.7, kind: 'slit', a: -.04 }));
    if (S.agent === 'antigravity') out.push({ x: cx, y: cy, rx: r.width * .65, ry: r.height * .85, i: 1.4, kind: 'phosphor' });
    out.push({ x: W * .86, y: H * .42, rx: W * .2, ry: H * .7, i: .55, kind: 'lamp' });
    return out;
  },
  resize() { renderLog(); },`);
// replace the table with the photograph
const a0 = s.indexOf('function renderLog() {'), a1 = s.indexOf('function pick(id) {');
s = s.slice(0, a0) + `const MOON = [183, 195, 211], SLIT = [203, 198, 220], PHOS = [162, 200, 181], FLAME = [233, 169, 91], OCC = '#B4472F';
const rgba = (c, a) => \`rgba(\${c[0]},\${c[1]},\${c[2]},\${a})\`;
function geoP() {
  const log = $('.am-log', R), W = log.clientWidth || 900, top = log.getBoundingClientRect().top;
  const H = Math.round(clamp(innerHeight - top - 250, 240, 640));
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
        ctx.fillStyle = rgba(col, .035 * a); ctx.fillRect(p.x, p.y - 9, 1.2, 18);
        ctx.fillStyle = rgba(col, .09 * a); ctx.fillRect(p.x, p.y - 3.5, 1.2, 7);
        ctx.fillStyle = rgba(col, .55 * a); ctx.fillRect(p.x, p.y - .8 - p.c * .7, 1.2, 1.6 + p.c * 1.4);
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
  for (const t of tags) ph.append(h('button', { class: \`am-tag s-\${t.hy.status}\`, 'data-h': t.hy.id, style: { left: t.x + 'px', top: (t.y - 9) + 'px' }, onclick: () => pick(t.hy.id) }, h('span', { class: 'num' }, t.hy.confidence.toFixed(2)), ' ', t.hy.id.split('-').slice(-2).join('-')));
  const cap = h('div', { class: \`am-cap v-\${AGENTS[S.agent].cls}\` });
  ph.append(cap);
  log.append(h('div', { class: 'sc am-axis' }, \`\${mem.hypotheses.length} hypotheses, one exposure, March 2025 to today · height is how sure it was · click a trail\`), ph);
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
  const w = Math.min(420, g.W * .5), x = clamp(e[0] - w - 30, g.x0, g.x1 - w), above = e[1] > g.H * .45;
  Object.assign(S.cap.style, { left: x + 'px', width: w + 'px', top: above ? '' : (e[1] + 18) + 'px', bottom: above ? (g.H - e[1] + 18) + 'px' : '' });
}

` + s.slice(a1);
rep(`  S.hyp = id; $$('.am-row', R).forEach(r => r.classList.toggle('here', r.dataset.h === id));`,
`  S.hyp = id; $$('.am-tag', R).forEach(r => r.classList.toggle('here', r.dataset.h === id));
  if (S.cv) { paint(S.cv, S.g, id, S.hov); caption(); }`);
fs.writeFileSync(f, s);

f = 'css/surfaces.css'; s = fs.readFileSync(f, 'utf8');
rep(`.am-log { }`, `.am-log { }
.am-photo { position: relative; margin-top: 4px; }
.am-cv { position: absolute; left: 0; top: 0; display: block; }
.am-tick { position: absolute; transform: translateX(-50%); font-size: 13px; color: var(--dim); white-space: nowrap; }
.am-today { color: var(--flame); }
.am-yl { position: absolute; left: 0; font-size: 13px; color: var(--dim); }
.am-tag { position: absolute; font: 13px/18px Literata, serif; color: var(--dim); white-space: nowrap; letter-spacing: .02em; }
.am-tag .num { color: var(--book-2); }
.am-tag:hover, .am-tag.here { color: var(--book); }
.am-tag.s-rejected-by-human { color: var(--occult); }
.am-tag.s-confirmed-by-human { color: var(--flame); }
.am-cap { position: absolute; font-size: 16px; line-height: 1.42; pointer-events: none; }
.am-cap.v-codex { font-size: 14px; }`);
rep(`.am-axis { display: grid; grid-template-columns: 1fr 300px 150px; gap: 24px; align-items: end; margin-bottom: 6px; }`, `.am-axis { margin-bottom: 18px; font-size: 13px; color: var(--dim); }`);
fs.writeFileSync(f, s);
