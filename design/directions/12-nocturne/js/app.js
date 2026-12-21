// Lucubration — the night, the lamp, and carrying it between regions.
import { h, $, $$, bus, clamp, seal, afterglow } from './core.js';
import { createGround } from './ground.js';
import reader from './reader.js';
import studio from './studio.js';
import library from './library.js';
import memory from './memory.js';
import agents from './agents.js';
import discovery from './discovery.js';
import graph from './graph.js';

const ground = createGround($('#ground'));
window.LUC = { ground, bus };

/* ---------- the cast shadows: where the words lie ----------
   Nothing in the night is dark without a cause. Every block of text lies in the shadow of something standing
   between its light and the plate: a ruled frisket (the printer's mask) under the lamp, a pressed leaf under the
   moon, a shutter under the slit. One silhouette per block, never per line. The shadow is sharp where the object
   meets the plate and softens as it falls away from the light, and it moves when the light moves. Different lights
   throw different shadows: the lamp a firm one, the moon soft and long, the slit hard and short, phosphor almost none.
   Inside the silhouette the plate is held at the well's ceiling, so every contrast figure still holds. */
const WQ = 4, mk = document.createElement('canvas'), mb = document.createElement('canvas'), mu = document.createElement('canvas');
const wellRange = document.createRange();
mb.getContext('2d', { willReadFrequently: true });   // the dust reads it back
let wellEls = null, wellSig = '', wellObs = null, wellsForce = false;
function wellTargets(root) {
  const set = new Set(), tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n; while ((n = tw.nextNode())) { if (/\S/.test(n.nodeValue)) { const p = n.parentElement; if (p && !p.closest('svg, canvas, .no-well')) set.add(p.closest('p, li, h1, h2, h3, button, a, .well') || p); } }
  return [...set];
}
function faded(el) { for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (+cs.opacity < .08 || cs.visibility === 'hidden' || cs.display === 'none') return true; } return false; }
function rebuildWellList() {
  wellEls = current ? [...wellTargets(current.el), ...(current.wellsAlso ? $$(current.wellsAlso, current.el) : [])] : [];
  wellEls.push(...$$('#chart, #furniture > *'));
}
// what stands between each light and the plate (CSS px): pad round the words, the reach of the fall,
// the penumbra at the object's edge and at the far end of the fall, the corner of the object
const CASTERS = {
  lamp: { obj: 'a ruled frisket', pad: 14, reach: 54, edge: 3, spread: 30, rad: 2 },
  moon: { obj: 'a pressed leaf', pad: 18, reach: 120, edge: 10, spread: 90, rad: 26 },
  slit: { obj: 'a shutter', pad: 12, reach: 22, edge: 1, spread: 4, rad: 0 },
  phosphor: { obj: 'nothing much', pad: 12, reach: 6, edge: 6, spread: 6, rad: 8 },
};
function casterOf(el) {
  const ans = el.closest('.answer.open'); if (!ans) return ['lamp', null];
  const v = $('.ans-voice', ans); const k = !v ? 'lamp' : v.classList.contains('av-claude') ? 'moon' : v.classList.contains('av-codex') ? 'slit' : v.classList.contains('av-anti') ? 'phosphor' : 'lamp';
  return [k, ans];
}
const wellGroupIds = new WeakMap(); let wellGroupN = 0;
const gid = o => { if (!o) return 0; if (!wellGroupIds.has(o)) wellGroupIds.set(o, ++wellGroupN); return wellGroupIds.get(o); };
function updateWells(force) {
  if (!current) return;
  if (!wellEls) rebuildWellList();
  const W = innerWidth, H = innerHeight, items = [];
  for (const el of wellEls) {
    if (!el.isConnected) { wellEls = null; return updateWells(true); }
    if (faded(el)) continue;   // what has been put out (the hud in ambient mode, a folded field) casts nothing
    let box = el.getBoundingClientRect();
    if (box.bottom < -40 || box.top > H + 40 || box.right < -40 || box.left > W + 40 || box.width < 2 || box.height < 2) continue;
    if (!el.matches('button, canvas, svg, #chart')) { wellRange.selectNodeContents(el); const t = wellRange.getBoundingClientRect(); if (t.width > 1 && t.height > 1) box = t; }
    const [kind, owner] = casterOf(el);
    items.push({ kind, g: gid(owner), x0: box.left, y0: box.top, x1: box.right, y1: box.bottom });
  }
  // one silhouette per block: words under the same light that stand close together share one object
  const GAP = 26, blocks = [];
  for (const it of items) {
    let bk = { ...it }, merged = true;
    while (merged) {
      merged = false;
      for (let i = blocks.length - 1; i >= 0; i--) { const o = blocks[i];
        if (o.kind !== bk.kind || o.g !== bk.g) continue;
        const ov = Math.min(o.x1, bk.x1) - Math.max(o.x0, bk.x0), nar = Math.min(o.x1 - o.x0, bk.x1 - bk.x0);   // a column: stacked, and sharing most of its width
        const vo = Math.min(o.y1, bk.y1) - Math.max(o.y0, bk.y0), sh = Math.min(o.y1 - o.y0, bk.y1 - bk.y0);   // or a row: side by side, sharing most of its height
        if ((o.y0 - GAP < bk.y1 && bk.y0 - GAP < o.y1 && ov > nar * .55) || (o.x0 - GAP < bk.x1 && bk.x0 - GAP < o.x1 && vo > sh * .55)) { bk = { ...bk, x0: Math.min(bk.x0, o.x0), y0: Math.min(bk.y0, o.y0), x1: Math.max(bk.x1, o.x1), y1: Math.max(bk.y1, o.y1) }; blocks.splice(i, 1); merged = true; }
      }
    }
    blocks.push(bk);
  }
  // where each light is: the strongest of the region's own (the lamp, her flame, a burning point), or the agent's
  const ls = lightsOf(current, W, H), main = ls.filter(l => !['moon', 'slit', 'phosphor', 'ray', 'coldray'].includes(l.kind)).sort((p, q) => (q.i ?? 1) - (p.i ?? 1))[0];
  const src = k => k === 'moon' ? ls.find(l => l.kind === 'moon') : k === 'slit' || k === 'phosphor' ? null : main;
  const us = current.umbra ? current.umbra(W, H) : [];
  const sig = W + 'x' + H + ':' + blocks.map(bk => bk.kind + [bk.x0, bk.y0, bk.x1, bk.y1].map(v => Math.round(v / 3)).join(',')).join(';') + '|' + us.map(r => r.map(v => Math.round(v / 4)).join(',')).join(';') + '|' + ls.map(l => Math.round(l.x / 12) + ',' + Math.round(l.y / 12)).join(';');
  if (!force && sig === wellSig) return; wellSig = sig;
  const w = Math.ceil(W / WQ), hh = Math.ceil(H / WQ);
  if (mk.width !== w || mk.height !== hh) { mk.width = mb.width = mu.width = w; mk.height = mb.height = mu.height = hh; }
  const a = mk.getContext('2d'); a.clearRect(0, 0, w, hh);
  a.globalCompositeOperation = 'lighten';
  const STEPS = 7;
  for (const bk of blocks) {
    const C = CASTERS[bk.kind] || CASTERS.lamp, L = src(bk.kind);
    const x = bk.x0 - C.pad, y = bk.y0 - C.pad * .7, rw = bk.x1 - bk.x0 + C.pad * 2, rh = bk.y1 - bk.y0 + C.pad * 1.4;
    const cx = x + rw / 2, cy = y + rh / 2;
    // the fall: away from the light, and longer the further off the light stands (a low lamp throws a long shadow)
    let dx = 0, dy = 1, far = .6;
    if (L) { dx = cx - L.x; dy = cy - L.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d; far = clamp(d / 700, .15, 1.2); }
    for (let i = STEPS - 1; i >= 0; i--) {
      const t = i / (STEPS - 1), off = C.reach * far * t, bl = C.edge + C.spread * t;
      a.filter = `blur(${(bl / WQ).toFixed(2)}px)`; a.fillStyle = `rgba(255,255,255,${(1 - .45 * t).toFixed(3)})`;
      a.beginPath(); a.roundRect((x + dx * off) / WQ, (y + dy * off) / WQ, rw / WQ, rh / WQ, C.rad / WQ); a.fill();
    }
  }
  a.filter = 'none'; a.globalCompositeOperation = 'source-over';
  const c = mu.getContext('2d'); c.clearRect(0, 0, w, hh); c.fillStyle = '#fff';
  for (const [x, y, rw, rh, rad] of us) { c.beginPath(); c.roundRect(x / WQ, y / WQ, rw / WQ, rh / WQ, (rad ?? 40) / WQ); c.fill(); }
  const bb = mb.getContext('2d'); bb.fillStyle = '#000'; bb.fillRect(0, 0, w, hh);
  bb.filter = 'blur(22px)'; bb.drawImage(mu, 0, 0); bb.filter = 'none';
  bb.globalCompositeOperation = 'lighten'; bb.drawImage(mk, 0, 0); bb.globalCompositeOperation = 'source-over';
  ground.wells(mb);
  bus.emit('wells', mb);
}
function watchWells() {
  if (wellObs) wellObs.disconnect();
  wellEls = null; wellObs = new MutationObserver(() => { wellEls = null; });
  if (current) wellObs.observe(current.el, { childList: true, subtree: true, characterData: true });
}

/* ---------- the agents' own light ----------
   When an agent answers, its kind of light falls on that part of the night, outside the words:
   Claude, moonlight (broad, cold, parallel); Codex, light through slits (hard blades with spectral edges);
   Antigravity, phosphor (the plate's own grains holding green). Stronger while the answer is arriving. */
function agentLights(W, H) {
  if (!current) return [];
  const out = [];
  for (const v of $$('.answer.open .ans-voice', current.el)) {
    const r = v.getBoundingClientRect(); if (r.bottom < -100 || r.top > H + 100 || r.width < 10) continue;
    const field = v.closest('.answer'), live = field.dataset.streaming ? 1.25 : 1;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (v.classList.contains('av-claude')) {
      out.push({ x: Math.min(W, r.right + 60), y: Math.max(0, r.top - 40), rx: Math.max(520, r.width * 1.5), ry: Math.max(520, r.height * 1.4), i: 1.6 * live, kind: 'moon' });
    } else if (v.classList.contains('av-codex')) {
      const a = -0.38, L = Math.max(W, H) * .9;
      // three slits, as in its seal: blades crossing the open plate just above and below what it says
      [[r.top - 34, 5], [r.bottom + 30, 9], [r.bottom + 58, 3]].forEach(([y, w], j) => out.push({ x: r.left + r.width * .5, y, rx: Math.max(W * .55, r.width * 1.6), ry: w, i: 2.0 * live, kind: 'slit', a: -0.07 + j * 0.02 }));
    } else if (v.classList.contains('av-anti')) {
      out.push({ x: cx, y: cy, rx: Math.max(380, r.width * 1.25), ry: Math.max(300, r.height * 1.1), i: 1.15 * live, kind: 'phosphor' });
    }
  }
  return out;
}
// while an agent's light is in the room, the book's lamp is turned down so the other light can be seen
const lightsOf = (rg, W, H) => { const a = agentLights(W, H), dim = a.length ? .5 : 1; return [...rg.lights(W, H).slice(0, 8 - Math.min(a.length, 5)).map(l => ({ ...l, i: (l.i ?? 1) * dim })), ...a].slice(0, 8); };
let agentSig = '';
function checkAgentLights() {
  if (!current || busy) return;
  const sig = $$('.answer.open .ans-voice', current.el).map(v => { const r = v.getBoundingClientRect(); return [v.className, Math.round(r.top / 24), Math.round(r.height / 24), v.closest('.answer').dataset.streaming || ''].join(':'); }).join('|');
  if (sig === agentSig) return; agentSig = sig;
  ground.set(lightsOf(current, innerWidth, innerHeight), 500);
}
(function pollWells() { try { updateWells(wellsForce); checkAgentLights(); } catch (e) { } wellsForce = false; setTimeout(pollWells, 180); })();
addEventListener('scroll', () => updateWells(), true);
bus.on('relayout', () => { wellEls = null; updateWells(); });
window.LUC.wellsMask = mb;

/* ---------- dust ----------
   Motes drifting in the air, seen only where a lamp or flame (or by day the window) actually falls, and never over the
   words: each mote is as bright as the light at its place, times what the wells leave. Still under reduced motion. */
(function dust() {
  const cv = $('#dust'), ctx = cv.getContext('2d'), N = 240, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const P = Array.from({ length: N }, () => ({ x: Math.random(), y: Math.random(), z: .4 + Math.random() * .6, ph: Math.random() * 6.28 }));
  let mask = null, maskW = 0, maskH = 0, last = performance.now();
  bus.on('wells', m => { try { mask = m.getContext('2d').getImageData(0, 0, m.width, m.height).data; maskW = m.width; maskH = m.height; } catch (e) { mask = null; } });
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(50, now - last); last = now;
    if (document.hidden) return;
    const W = innerWidth, H = innerHeight;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    ctx.clearRect(0, 0, W, H);
    if (busy || !current) return;
    const ls = ground.lights().filter(l => l.i > 0 && (l.kind === 0 || l.kind === 1 || l.kind === 5));
    const isDay = document.body.classList.contains('day');
    ctx.globalCompositeOperation = isDay ? 'source-over' : 'lighter';
    for (const p of P) {
      if (!reduce) { p.ph += dt * .0004; p.x += (Math.sin(p.ph * 1.3) * .000012 + .000004) * dt / p.z; p.y += (Math.cos(p.ph) * .000010 + .000006) * dt / p.z; if (p.y > 1.02) p.y = -.02; if (p.x > 1.02) p.x = -.02; if (p.x < -.02) p.x = 1.02; }
      const x = p.x * W, y = p.y * H;
      let E = 0;
      if (isDay) { const sx = p.x + p.y * .32, sy = p.y; E = (sx > .02 && sx < .8 && sy > .02 && sy < .95) ? .55 : 0; }
      else for (const l of ls) { const r = Math.hypot((x - l.x) / l.rx, (y - l.y) / l.ry); if (r < 1) E += l.i * (1 - r) / (1 + r * r * 1.5); }
      if (E < .02) continue;
      if (mask) { const k = ((Math.min(maskH - 1, y / WQ | 0)) * maskW + Math.min(maskW - 1, x / WQ | 0)) * 4; E *= 1 - Math.min(1, mask[k] / 110); }
      if (E < .02) continue;
      const tw = .65 + .35 * Math.sin(p.ph * 7 + p.z * 9), a = Math.min(.9, E * 1.3 * tw * p.z), rad = .6 + p.z * 1.2;
      ctx.fillStyle = isDay ? `rgba(120,110,90,${a * .35})` : `rgba(255,214,160,${a})`;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.283); ctx.fill();
    }
  }
  requestAnimationFrame(frame);
})();

const REGIONS = [library, reader, studio, memory, agents, discovery, graph];
const ROUTES = { library: 'library', reader: 'reader', summon: 'reader', studio: 'studio', 'human-memory': 'memory', 'agent-memory': 'agents', discovery: 'discovery', graph: 'graph' };
const ORDER = ['library', 'reader', 'studio', 'summon', 'human-memory', 'agent-memory', 'discovery', 'graph'];
const NAMES = { library: 'the stacks', reader: 'the desk', studio: 'the studio', memory: 'long exposure', agents: 'borrowed light', discovery: 'burning points', graph: 'the open night' };
const DESC = { library: 'One long shelf, seen only where the lamp falls.', reader: 'A still pool around the measure; the agents answer in the margin.', studio: 'Her own words, which are their own light.', memory: 'Sixteen years of one lamp, photographed with the shutter open.', agents: 'Three stores of borrowed light, and how far it reaches.', discovery: 'Rays from far apart, converging, or failing to.', graph: 'Everything, in the dark, seen by a lamp.' };
const byId = Object.fromEntries(REGIONS.map(r => [r.id, r]));

let current = null, currentRoute = null, busy = false, anims = [];
const world = $('#world');
for (const r of REGIONS) { r.el = h('section', { class: 'region', id: 'r-' + r.id, 'data-region': r.id }); world.append(r.el); }

/* ---------- day / night ---------- */
let day = document.documentElement.classList.contains('pre-day');
document.body.classList.toggle('day', day); ground.snapDay(day);
function setDay(on) {
  day = on; document.body.classList.toggle('day', on); ground.day(on);
  try { localStorage.setItem('lucubration-day', on ? '1' : '0'); } catch (e) { }
  bus.emit('day', on);
  $$('[data-glow]').forEach(e => e.style.color = afterglow(e.dataset.glow));
  $$('[data-glow-fill]').forEach(e => e.setAttribute('fill', afterglow(e.dataset.glowFill))); $('#cond').textContent = on ? 'day: shade' : 'night: lamp';
}

/* ---------- the night-chart ---------- */
const CW = 172, CH = 118;
const cx = p => 22 + (p[0] + 1) / 2 * (CW - 60), cy = p => 14 + (p[1] + 1) / 2 * (CH - 34);
function buildChart() {
  const pts = REGIONS.map(r => `<g class="pt" data-go="${r.id === 'reader' ? 'reader' : Object.keys(ROUTES).find(k => ROUTES[k] === r.id)}" data-id="${r.id}">
      <circle class="dot" cx="${cx(r.pos)}" cy="${cy(r.pos)}" r="2.6"/><circle cx="${cx(r.pos)}" cy="${cy(r.pos)}" r="9" fill="transparent"/>
      <text x="8" y="${CH + 6}">${NAMES[r.id]}</text></g>`).join('');
  const route = REGIONS.map(r => `${cx(r.pos)},${cy(r.pos)}`);
  $('#chart').innerHTML = `<svg width="${CW}" height="${CH}" viewBox="0 0 ${CW} ${CH}">
    <defs><radialGradient id="chartGlow"><stop offset="0" stop-color="var(--flame)" stop-opacity=".42"/><stop offset="1" stop-color="var(--flame)" stop-opacity="0"/></radialGradient></defs>
    <circle class="halo" r="15" cx="-50" cy="-50"/>
    <g class="carried"></g>
    ${pts}<circle class="newpt" r="1.6" cx="${cx([1.18, -1.12])}" cy="${cy([1.18, -1.12])}" opacity="0"><title>A new discovery: d-30, today</title></circle></svg>`;
  $$('#chart .pt').forEach(g => g.addEventListener('click', () => go(g.dataset.go)));
  // a new discovery rises at the edge of the chart over a minute: no badge, no blink
  const np = $('#chart .newpt'); let t0 = performance.now();
  (function rise() { const t = clamp((performance.now() - t0) / 60000, 0, 1); np.setAttribute('opacity', (.15 + .85 * t).toFixed(3)); if (t < 1) requestAnimationFrame(rise); })();
  np.style.cursor = 'pointer'; np.addEventListener('click', () => go('discovery', { id: 'd-30' }));
}
function markChart(id) {
  $$('#chart .pt').forEach(g => g.classList.toggle('here', g.dataset.id === id));
  const r = byId[id], halo = $('#chart .halo');
  halo.setAttribute('cx', cx(r.pos)); halo.setAttribute('cy', cy(r.pos));
}
// a point of borrowed light travelling across the chart (a gloss going to agent memory)
bus.on('carry', ({ from = 'reader', to = 'agents', who = 'claude' }) => {
  const a = byId[from].pos, b = byId[to].pos, g = $('#chart .carried');
  const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  c.setAttribute('r', '2.2'); c.setAttribute('class', 'carry'); c.style.fill = `var(--${who === 'antigravity' ? 'anti' : who === 'human' ? 'flame' : who})`; g.append(c);
  const t0 = performance.now(), D = 2600;
  (function f() { const t = clamp((performance.now() - t0) / D, 0, 1), e = t * t * (3 - 2 * t);
    c.setAttribute('cx', cx(a) + (cx(b) - cx(a)) * e); c.setAttribute('cy', cy(a) + (cy(b) - cy(a)) * e - Math.sin(e * Math.PI) * 10);
    c.setAttribute('opacity', t < .85 ? 1 : (1 - t) / .15); if (t < 1) requestAnimationFrame(f); else c.remove(); })();
});

/* ---------- furniture ---------- */
function buildFurniture() {
  const f = $('#furniture');
  f.append(
    h('button', { class: 'sc', onclick: () => overview(true) }, 'the whole night', h('span', { class: 'k' }, 'N')),
    h('button', { class: 'sc', id: 'cond', onclick: () => setDay(!day) }, day ? 'day: shade' : 'night: lamp'),
    h('span', { class: 'k', style: 'border:0;margin-left:-14px' }, 'D'));
}

/* ---------- overview: the whole night, carry the lamp ---------- */
function overview(on) {
  const ov = $('#overview');
  document.body.classList.toggle('ov', !!on);
  if (!on) { ov.classList.remove('on'); if (current) { current.el.style.opacity = ''; ground.set(lightsOf(current, innerWidth, innerHeight), 500); } return; }
  ov.innerHTML = ''; ov.classList.add('on');
  if (current) current.el.style.opacity = '0';
  const W = innerWidth, H = innerHeight, P = r => [W / 2 + r.pos[0] * W * .32, H / 2 + r.pos[1] * H * .36];
  ov.append(h('div', { class: 'hint sc' }, 'the whole night · carry the lamp to a region · esc to stay'));
  const lamp = h('div', { class: 'lamp', html: seal('human', 1, 18) }); ov.append(lamp);
  const pools = REGIONS.map(r => { const [x, y] = P(r); const el = h('div', { class: 'pool', style: { left: x + 'px', top: y + 'px' }, onclick: () => { overview(false); go(Object.keys(ROUTES).find(k => ROUTES[k] === r.id)); } }, h('div', { class: 'title' }, NAMES[r.id]), h('span', { class: 'sc' }, r.title + (r === current ? ' · you are here' : '')), h('p', { class: 'v-book ov-d' }, DESC[r.id])); ov.append(el); return { r, x, y, el }; });
  // the paths between regions: travelling goes along these, in their true directions
  const pi = id => pools.find(p => p.r.id === id), paths = [['library','reader'],['reader','studio'],['reader','agents'],['reader','graph'],['library','memory'],['memory','studio'],['agents','discovery'],['discovery','graph']];
  ov.insertAdjacentHTML('afterbegin', '<svg class="ov-paths" width="' + W + '" height="' + H + '">' + paths.map(([a, b]) => { const A0 = pi(a), B0 = pi(b); if (!A0 || !B0) return ''; const dx = B0.x - A0.x, dy = B0.y - A0.y, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, g = 150; return '<line x1="' + (A0.x + ux * g) + '" y1="' + (A0.y + uy * g * .6) + '" x2="' + (B0.x - ux * g) + '" y2="' + (B0.y - uy * g * .6) + '"/>'; }).join('') + '</svg>');
  const lights = () => pools.map(p => ({ x: p.x, y: p.y, rx: 150, ry: 110, i: p.r === current ? .7 : .32 }));
  ground.set(lights(), 600);
  ov.onmousemove = e => {
    lamp.style.left = e.clientX + 'px'; lamp.style.top = e.clientY + 'px';
    let best = null, bd = 1e9; pools.forEach(p => { const d = Math.hypot(p.x - e.clientX, p.y - e.clientY); if (d < bd) { bd = d; best = p; } p.el.classList.remove('near'); });
    if (best && bd < 200) best.el.classList.add('near');
    const ls = pools.map(p => ({ x: p.x, y: p.y, rx: 170, ry: 120, i: p === best && bd < 200 ? .85 : p.r === current ? .6 : .42 }));
    ls.push({ x: e.clientX, y: e.clientY, rx: 120, ry: 120, i: .55 });
    ground.set(ls, 0);
  };
}

/* ---------- travel ---------- */
async function go(route, opts = {}, instant = false) {
  route = ROUTES[route] ? route : 'reader';
  const target = byId[ROUTES[route]];
  if (current && current !== target && current.here) window.LUC.lastRef = current.here();   // the graph opens on what was being read
  if (location.hash.slice(1) !== route) history.replaceState(null, '', '#' + route);
  currentRoute = route;
  // interruptible: a new destination snaps the running passage to its end, then sets off from there
  if (busy) { anims.forEach(a => { try { a.finish(); } catch (e) { } }); return; }
  if (!target.built) { target.build(target.el); target.built = true; }
  if (target === current) { target.enter({ route, ...opts }); markChart(target.id); return; }
  const prev = current; current = target; busy = true;
  target.el.classList.add('on');
  target.enter({ route, ...opts });
  markChart(target.id);
  const W = innerWidth, H = innerHeight;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!prev || instant || reduced || opts.fall || opts.flip) {
    ground.set(lightsOf(target, W, H), prev ? 150 : 0);
    if (prev) { prev.el.classList.remove('on'); prev.leave && prev.leave(); }
    // fallen into from the graph: the page comes up out of the star it was
    if (opts.flip && !reduced) await flip(opts.flip, prev, target);
    if (opts.fall && !reduced) { const an = target.el.animate([{ opacity: 0, transform: 'scale(.9)', filter: 'blur(5px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }], { duration: 480, easing: 'cubic-bezier(.2,.7,.3,1)' }); anims = [an];
      an.finished.catch(() => { }).then(() => { anims = []; target.resize && target.resize(); bus.emit('relayout'); }); }
    watchWells(); setTimeout(() => updateWells(true), 60);
    busy = false; return;
  }
  const dx = target.pos[0] - prev.pos[0], dy = target.pos[1] - prev.pos[1], dist = Math.hypot(dx, dy), ux = dx / dist, uy = dy / dist;
  const D = Math.round(Math.min(820, 440 + 170 * dist));   // every passage under ~900 ms
  const sx = ux * W * .5, sy = uy * H * .5;
  prev.el.classList.add('travelling'); target.el.classList.add('travelling');
  // the light leaves first and arrives first
  const tl = lightsOf(target, W, H);
  ground.set(tl.map(l => ({ ...l, x: l.x + sx * .35, y: l.y + sy * .35, i: (l.i ?? 1) * .5 })), D * .45);
  setTimeout(() => ground.set(tl, D * .6), D * .42);
  const a1 = prev.el.animate([{ transform: 'translate(0,0)', opacity: 1 }, { transform: `translate(${-sx}px,${-sy}px)`, opacity: 0 }], { duration: D * .8, easing: 'cubic-bezier(.55,0,.75,.2)', fill: 'forwards' });
  const a2 = target.el.animate([{ transform: `translate(${sx}px,${sy}px)`, opacity: 0 }, { transform: 'translate(0,0)', opacity: 1 }], { duration: D * .8, delay: D * .2, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' });
  anims = [a1, a2];
  watchWells();
  let travelling = true; (function tw() { if (!travelling) return; wellEls = null; updateWells(); requestAnimationFrame(tw); })();
  await a2.finished.catch(() => { }); travelling = false;
  a1.cancel(); a2.cancel();
  prev.el.classList.remove('on', 'travelling'); target.el.classList.remove('travelling');
  prev.leave && prev.leave();
  wellEls = null; updateWells(true);
  busy = false;
  if (currentRoute !== route) go(currentRoute);
}
// the spine becomes the column: the book taken off the shelf opens into the measure (FLIP, ~640 ms)
async function flip(f, prev, target) {
  const col = $('.rd-col', target.el) || $('.st-col', target.el); if (!col) return;
  const to = col.getBoundingClientRect(), from = f.rect;
  const ghost = h('div', { class: 'flip-ghost', style: { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', '--c': f.col } });
  document.body.append(ghost);
  const D = 640, toH = Math.min(to.height, innerHeight - to.top + 40);
  target.el.style.opacity = '0'; prev.el.classList.add('on');
  const a0 = prev.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: D * .45, fill: 'forwards' });
  const a1 = ghost.animate([
    { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', opacity: 1, filter: 'blur(0px)' },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: .5, filter: 'blur(10px)', offset: .62 },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: 0, filter: 'blur(18px)' }], { duration: D, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' });
  const a2 = target.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: D * .5, delay: D * .45, fill: 'backwards' });
  target.el.style.opacity = '';
  anims = [a0, a1, a2];
  await Promise.all([a1.finished, a2.finished]).catch(() => { });
  ghost.remove(); a0.cancel(); prev.el.classList.remove('on'); anims = []; target.resize && target.resize(); bus.emit('relayout');
}
window.LUC.go = go;
bus.on('go', ({ route, opts }) => go(route, opts));
bus.on('relight-now', () => current && !busy && ground.set(lightsOf(current, innerWidth, innerHeight), 0));
bus.on('relight', () => current && ground.set(lightsOf(current, innerWidth, innerHeight), 400));
addEventListener('resize', () => { if (current) { ground.set(lightsOf(current, innerWidth, innerHeight), 0); current.resize && current.resize(); } });
addEventListener('hashchange', () => { const r = location.hash.slice(1); if (r && r !== currentRoute) go(r); });

addEventListener('keydown', e => {
  const t = e.target; const typing = t.isContentEditable || /INPUT|TEXTAREA/.test(t.tagName);
  if ($('#overview').classList.contains('on')) { if (e.key === 'Escape') overview(false); return; }
  if (typing && e.altKey) { // while writing: alt+1–8 carries the lamp, alt+D changes the condition, alt+N shows the night
    if (/^Digit[1-8]$/.test(e.code)) { go(ORDER[+e.code.slice(5) - 1]); e.preventDefault(); return; }
    if (e.code === 'KeyD') { setDay(!day); e.preventDefault(); return; }
    if (e.code === 'KeyN') { overview(true); e.preventDefault(); return; }
  }
  if (typing && e.key === 'Escape' && t.isContentEditable && !$('.answer.open')) { t.blur(); return; }
  if (current && current.onKey && current.onKey(e, typing)) return;
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[1-8]$/.test(e.key)) { go(ORDER[+e.key - 1]); e.preventDefault(); }
  else if (e.key === 'n' || e.key === 'N') overview(true);
  else if (e.key === 'd' || e.key === 'D') setDay(!day);
});

(async function start() {
  buildChart(); buildFurniture();
  try {
    await Promise.all(['360 21px Literata', 'italic 360 21px Literata', '400 20px "Roboto Serif"', 'italic 420 16px Newsreader', '400 14px "Commit Mono"', '380 15px Archivo', '500 60px "Cormorant Garamond"', 'italic 500 60px "Cormorant Garamond"'].map(f => document.fonts.load(f)));
  } catch (e) { }
  const r = location.hash.slice(1) || 'reader';
  go(r, {}, true);
})();
