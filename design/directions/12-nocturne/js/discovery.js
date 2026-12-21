// Lucubration — Discovery: the burning point (after Kircher's catoptric diagrams).
// Each source sends a ray; where they converge is the thesis. Kept: in focus, and the focus takes her flame.
// Contested: aberration, the rays cross at several points. New: cold phosphor rays that do not yet meet.
// Dismissed: dark ghost rays, and the reasons.
import { A, h, $, $$, md, fmt, seal, afterglow, clamp, lerp, AGENTS, voiceClass, bus } from './core.js';

let R, svg;
const S = { id: 'd-01', status: {}, anim: null, aim: [] };
const ORDER = [...A.discoveries].sort((a, b) => a.date.localeCompare(b.date));

const discovery = {
  id: 'discovery', pos: [1, -.9], title: 'Philosophical discovery',
  build(el) {
    R = el;
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'dc-rays');
    el.append(svg,
      h('div', { class: 'rg-head dc-head' }, h('div', { class: 'sc' }, 'philosophical discovery · 30 burning points'), h('div', { class: 'title' }, 'Burning points')),
      h('div', { class: 'dc-nodes' }), h('div', { class: 'dc-thesis' }), h('div', { class: 'dc-strip' }));
    A.discoveries.forEach(d => S.status[d.id] = d.status);
    strip(); discovery.show('d-01', true);
  },
  enter(o) { if (o.id) discovery.show(o.id); else layout(); },
  // Real light, focused: each source sends a beam across the plate that narrows (and so brightens) toward the focus.
  // Kept: they meet and the plate burns there. Contested: they cross in several places and split into colours.
  // New: cold phosphor beams that stop short. Dismissed: almost nothing.
  lights(W, H) {
    const d = A.get(S.id), st = S.status[S.id], [fx, fy] = focus(), out = [];
    const warm = S.aim.length ? S.aim.reduce((s, a) => s + a.warm, 0) / S.aim.length : 0;
    rays().slice(0, 6).forEach(r => out.push({ x: r.sx, y: r.sy, rx: r.ex, ry: r.ey, kind: st === 'new' ? 'coldray' : 'ray', a: 30, b: st === 'contested' ? 9 : 0, i: st === 'dismissed' ? .18 : st === 'new' ? .9 : 1.25 }));
    if (st !== 'dismissed' && st !== 'new') out.push({ x: fx, y: fy, rx: st === 'contested' ? 520 : 380, ry: st === 'contested' ? 420 : 380, i: .45 + 1.1 * warm, kind: 'burn' });
    out.push({ x: W * .3, y: H * .5, rx: W * .34, ry: H * .6, i: .22, kind: 'lamp' });
    return out.slice(0, 8);
  },
  resize() { layout(); },
  onKey(e, typing) {
    if (typing) return false;
    const i = ORDER.findIndex(d => d.id === S.id);
    if (e.key === 'ArrowRight') { discovery.show(ORDER[Math.min(i + 1, ORDER.length - 1)].id); return true; }
    if (e.key === 'ArrowLeft') { discovery.show(ORDER[Math.max(i - 1, 0)].id); return true; }
    if (e.key === 'k') { judge('kept'); return true; }
    if (e.key === 'o') { judge('contested'); return true; }
    if (e.key === 'g') { judge('dismissed'); return true; }
    return false;
  },
  show(id, instant) { S.id = id; render(instant); $$('.dc-pt', R).forEach(p => p.classList.toggle('here', p.dataset.id === id)); }
};
export default discovery;

const focus = () => [Math.round(innerWidth * .6), Math.round(innerHeight * .47)];

function strip() {
  const st = $('.dc-strip', R); st.innerHTML = '';
  st.append(h('div', { class: 'sc dc-sk' }, 'every connection the agents have surfaced, in order · ', h('span', { class: 'k' }, '←'), h('span', { class: 'k' }, '→')));
  const row = h('div', { class: 'dc-row' });
  for (const d of ORDER) row.append(h('button', { class: 'dc-pt', 'data-id': d.id, title: `${fmt(d.date)} · ${d.title} · ${S.status[d.id]}`, onclick: () => discovery.show(d.id), html: glyph(d.id, d.nodes.length) }));
  st.append(row, h('div', { class: 'dc-legend sc' }, h('span', { html: glyph(null, 4, 'kept') }), 'kept: in focus', h('span', { html: glyph(null, 4, 'contested') }), 'contested: aberrated', h('span', { html: glyph(null, 4, 'new') }), 'new: not yet met', h('span', { html: glyph(null, 4, 'dismissed') }), 'dismissed: dark'));
}
// a tiny ray diagram: n rays to a focus, drawn the way the status draws them
function glyph(id, n, st = S.status[id]) {
  const s = 26, fx = 21, fy = 13; let o = '';
  for (let k = 0; k < n; k++) {
    const y = 3 + k * (20 / Math.max(1, n - 1)), off = st === 'contested' ? (k - n / 2) * 1.6 : 0;
    const col = st === 'kept' ? 'var(--flame)' : st === 'new' ? 'var(--anti)' : st === 'contested' ? 'var(--book-2)' : 'var(--faint)';
    const x2 = st === 'new' ? 15 : fx, y2 = st === 'new' ? fy + (y - fy) * .35 : fy + off;
    o += `<line x1="2" y1="${y}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width=".9" stroke-opacity="${st === 'dismissed' ? .5 : .85}"/>`;
  }
  if (st === 'kept') o += `<circle cx="${fx}" cy="${fy}" r="2.4" fill="var(--flame)"/>`;
  if (st === 'contested') o += `<circle cx="${fx}" cy="${fy}" r="3.4" fill="none" stroke="var(--occult)" stroke-width="1"/>`;
  return `<svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">${o}</svg>`;
}

const big = () => innerWidth >= 2200 ? 1.3 : 1;
function nodePos(n, i) {
  const [fx, fy] = focus(), W = innerWidth, H = innerHeight;
  const k = big(), rx = Math.min(W * .4, 640 * k), ry = Math.min(H * .33, 330 * k);
  const a0 = 128, a1 = 232, a = (n === 1 ? 180 : a0 + (a1 - a0) * i / (n - 1)) * Math.PI / 180;
  return [fx + Math.cos(a) * rx, fy + Math.sin(a) * ry];
}

function render(instant) {
  const d = A.get(S.id), ag = AGENTS[d.agent], st = S.status[d.id];
  R.dataset.status = st;
  const nodes = $('.dc-nodes', R); nodes.innerHTML = '';
  d.nodes.forEach((n, i) => {
    const prov = A.provenanceOf(n.ref);
    const el = h('button', { class: 'dc-node', 'data-i': i, onclick: () => examine(n) },
      h('div', { class: 'sc dc-nl' }, h('span', { class: prov === 'human' ? 'c-ines' : prov === 'book' ? 'c-book' : 'c-' + (AGENTS[prov]?.cls || 'book'), html: seal(prov === 'correspondent' ? 'correspondent' : prov, .8, 11) }), ' ', A.label(n.ref) || n.ref),
      h('div', { class: 'dc-q ' + voiceClass(prov), html: md('“' + n.quote + '”') }),
      h('div', { class: 'dc-role sc' }, n.role));
    nodes.append(el);
  });
  const t = $('.dc-thesis', R); t.innerHTML = '';
  t.append(
    h('div', { class: 'sc' }, h('span', { class: 'c-' + ag.cls, html: seal(d.agent, d.strength, 13) }), ` ${ag.name} · ${d.kind} · ${fmt(d.date)} · strength `, h('span', { class: 'num' }, d.strength.toFixed(2))),
    h('h1', { class: 'title dc-title' }, d.title),
    h('p', { class: `dc-th v-${ag.cls}`, html: md(d.thesis) }),
    h('details', { class: 'dc-ex' }, h('summary', { class: 'sc' }, 'the agent’s explanation'), h('p', { class: `v-${ag.cls}`, html: md(d.explanation) })),
    h('div', { class: 'dc-st sc' }),
    d.response ? h('div', { class: 'dc-her' }, h('span', { class: 'c-ines', html: seal('human', 1, 12) }), h('div', {}, h('div', { class: 'sc', glow: d.response.date }, `${fmt(d.response.date)} · Ines · ${d.response.stance}`), h('p', { class: 'v-ines', html: md(d.response.text + (d.response.reason ? ' — ' + d.response.reason : '')) }))) : '',
    h('div', { class: 'dc-acts' },
      h('button', { class: 'sc', onclick: () => judge('kept') }, h('span', { class: 'c-ines', html: seal('human', 1, 10) }), ' keep', h('span', { class: 'k' }, 'k')),
      h('button', { class: 'sc', onclick: () => judge('contested') }, h('span', { class: 'occ' }), ' contest', h('span', { class: 'k' }, 'o')),
      h('button', { class: 'sc', onclick: () => judge('dismissed') }, 'let it go dark', h('span', { class: 'k' }, 'g'))));
  statusLine();
  layout();
  aimTo(st, instant);
}

function statusLine() {
  const st = S.status[S.id], el = $('.dc-st', R);
  el.innerHTML = { kept: '<span style="color:var(--flame)">kept</span> · the rays meet', contested: '<span style="color:var(--occult-t)">contested</span> · the rays do not meet in one place', new: '<span style="color:var(--anti)">new</span> · it rose at the edge of the night unasked; nobody has judged it', dismissed: 'dismissed · it is kept, unlit' }[st];
}

function layout() {
  const d = A.get(S.id); if (!d) return;
  const [fx, fy] = focus();
  $$('.dc-node', R).forEach((el, i) => { const [x, y] = nodePos(d.nodes.length, i); el.style.left = (x - 150 * big()) + 'px'; el.style.top = (y - el.offsetHeight / 2) + 'px'; });
  const t = $('.dc-thesis', R); t.style.left = (fx + 84) + 'px'; t.style.top = Math.max(60, fy - 150) + 'px';
  draw();
}

// each ray's aim: offset from the true focus, and how far along it reaches
function targetAim(st, n) {
  return Array.from({ length: n }, (_, i) => {
    const k = i - (n - 1) / 2;
    if (st === 'kept') return { dx: 0, dy: 0, reach: 1, warm: 1, op: .8 };
    if (st === 'contested') return { dx: -18 + ((i * 37) % 5) * 9, dy: k * 16, reach: 1, warm: .3, op: .7 };
    if (st === 'new') return { dx: 0, dy: 0, reach: .82, warm: 0, op: .55 };
    return { dx: 0, dy: 0, reach: 1, warm: 0, op: .14 };
  });
}
function aimTo(st, instant) {
  const n = A.get(S.id).nodes.length, to = targetAim(st, n);
  const from = S.aim.length === n ? S.aim.map(a => ({ ...a })) : to.map(a => ({ ...a, reach: instant ? a.reach : .2 }));
  if (instant) { S.aim = to; draw(); return; }
  const t0 = performance.now(), D = 1100;
  cancelAnimationFrame(S.anim);
  (function f() { const t = clamp((performance.now() - t0) / D, 0, 1), e = 1 - Math.pow(1 - t, 3);
    S.aim = to.map((b, i) => { const a = from[i] || b; return { dx: lerp(a.dx, b.dx, e), dy: lerp(a.dy, b.dy, e), reach: lerp(a.reach, b.reach, e), warm: lerp(a.warm, b.warm, e), op: lerp(a.op, b.op, e) }; });
    draw(); if (t < 1) S.anim = requestAnimationFrame(f); })();
}

function rays() {
  const d = A.get(S.id); if (!d || !S.aim.length) return [];
  const [fx, fy] = focus();
  return d.nodes.map((n, i) => { const [x, y] = nodePos(d.nodes.length, i), a = S.aim[i] || S.aim[0], sx = x + 160 * big(), sy = y, tx = fx + a.dx, ty = fy + a.dy;
    return { sx, sy, ex: sx + (tx - sx) * a.reach, ey: sy + (ty - sy) * a.reach }; });
}
function draw() {
  const d = A.get(S.id); if (!d || !S.aim.length) return;
  if (R.classList.contains('on')) bus.emit('relight-now');
  const [fx, fy] = focus(), st = S.status[S.id], ag = AGENTS[d.agent];
  svg.setAttribute('width', innerWidth); svg.setAttribute('height', innerHeight);
  let o = `<defs><radialGradient id="dcf"><stop offset="0" stop-color="var(--flame)" stop-opacity=".55"/><stop offset=".35" stop-color="var(--flame)" stop-opacity=".12"/><stop offset="1" stop-color="var(--flame)" stop-opacity="0"/></radialGradient>
    <radialGradient id="dcc"><stop offset="0" stop-color="var(--anti)" stop-opacity=".3"/><stop offset="1" stop-color="var(--anti)" stop-opacity="0"/></radialGradient></defs>`;
  d.nodes.forEach((n, i) => {
    const [x, y] = nodePos(d.nodes.length, i), a = S.aim[i] || S.aim[0];
    const sx = x + 160 * big(), sy = y;
    const tx = fx + a.dx, ty = fy + a.dy;
    const ex = sx + (tx - sx) * a.reach, ey = sy + (ty - sy) * a.reach;
    const gid = 'rg' + i;
    const c0 = st === 'new' ? 'var(--anti)' : `var(--${ag.cls})`;
    o += `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}"><stop offset="0" stop-color="${c0}" stop-opacity="${a.op * .5}"/><stop offset="1" stop-color="${a.warm > .5 ? 'var(--flame)' : c0}" stop-opacity="${a.op}"/></linearGradient>`;
    o += `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="url(#${gid})" stroke-width="${st === 'dismissed' ? .8 : 1.3}" ${st === 'new' ? 'stroke-dasharray="2 5" stroke-linecap="round"' : ''}/>`;
    o += `<circle cx="${sx}" cy="${sy}" r="2.5" fill="${c0}" fill-opacity="${Math.max(.3, a.op)}"/>`;
    if (st === 'contested') { // continue each ray a little past its crossing: the smear of an aberrated focus
      const ux = (tx - sx), uy = (ty - sy), L = Math.hypot(ux, uy); o += `<line x1="${tx}" y1="${ty}" x2="${tx + ux / L * 24}" y2="${ty + uy / L * 24}" stroke="var(--book-2)" stroke-opacity=".25" stroke-width="1"/>`;
    }
  });
  const warm = S.aim.reduce((s, a) => s + a.warm, 0) / S.aim.length;
  if (st === 'kept' || warm > .5) o += `<circle cx="${fx}" cy="${fy}" r="70" fill="url(#dcf)" opacity="${warm}"/><circle cx="${fx}" cy="${fy}" r="3.6" fill="var(--flame)" opacity="${warm}"/><circle cx="${fx}" cy="${fy}" r="11" fill="none" stroke="var(--flame)" stroke-opacity="${.5 * warm}"/>`;
  if (st === 'contested') o += `<ellipse cx="${fx - 4}" cy="${fy}" rx="30" ry="${16 * S.aim.length / 2}" fill="none" stroke="var(--occult)" stroke-opacity=".7" stroke-dasharray="3 4"/>`;
  if (st === 'new') o += `<circle cx="${fx}" cy="${fy}" r="40" fill="url(#dcc)"/>`;
  svg.innerHTML = o;
}

function judge(v) {
  S.status[S.id] = v; R.dataset.status = v; statusLine(); aimTo(v);
  $$('.dc-pt', R).forEach(p => { if (p.dataset.id === S.id) p.innerHTML = glyph(S.id, A.get(S.id).nodes.length); });
  if (v === 'kept') bus.emit('carry', { from: 'discovery', to: 'memory', who: 'human' });
}

function examine(n) {
  const e = A.entry(n.ref); if (!e) return;
  if (e.type === 'block' || e.type === 'text') bus.emit('go', { route: 'reader', opts: { text: e.parent?.id || n.ref, block: n.ref } });
  else if (e.type === 'chapter') bus.emit('go', { route: 'studio', opts: { ch: n.ref, nofocus: true } });
  else if (e.type === 'memory') bus.emit('go', { route: 'human-memory', opts: { id: n.ref } });
}
