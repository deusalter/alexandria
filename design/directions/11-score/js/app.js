// TACET — app shell: rehearsal letters, house lights, router, shared helpers.
export const A = window.ALEXANDRIA;

export const PARTS = {
  book: { name: 'the book', short: 'Bk' },
  ines: { name: 'Ines', short: 'IV' },
  claude: { name: 'Claude Code', short: 'Cl', handle: '@claude' },
  codex: { name: 'Codex', short: 'Cx', handle: '@codex' },
  antigravity: { name: 'Antigravity', short: 'Ag', handle: '@antigravity' },
};
export const AGENTS = ['claude', 'codex', 'antigravity'];

export const SURFACES = [
  { route: 'library', letter: 'A', label: 'library', axis: '<b>A · The Library</b> — her life, read downward, 1989 to today; every book a part' },
  { route: 'reader', letter: 'B', label: 'reader', axis: '<b>B · The Reader</b> — the chapter, read downward; the book and its parts' },
  { route: 'studio', letter: 'C', label: 'studio', axis: '<b>C · The Studio</b> — her part, being written' },
  { route: 'human-memory', letter: 'D', label: 'her memory', axis: '<b>D · Her memory</b> — fifteen years, a part for each voice in her life' },
  { route: 'agent-memory', letter: 'E', label: 'agents’ memory', axis: '<b>E · The agents’ memory</b> — each agent’s life since March 2025, in dynamics' },
  { route: 'discovery', letter: 'F', label: 'discovery', axis: '<b>F · Discovery</b> — chords heard across parts and years' },
  { route: 'graph', letter: 'G', label: 'graph', axis: '<b>G · The whole score</b> — everything, in twenty-five motifs, on the date it entered' },
];

const modules = {
  library: () => import('./library.js'),
  reader: () => import('./reader.js'),
  summon: () => import('./reader.js'),
  studio: () => import('./studio.js'),
  'human-memory': () => import('./memory.js'),
  'agent-memory': () => import('./agents.js'),
  discovery: () => import('./discovery.js'),
  graph: () => import('./graph.js'),
};

// ---------- helpers ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const md = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');
export const fmt = (iso) => (iso ? A.formatDate(iso) : '');
export const yearOf = (iso) => +String(iso).slice(0, 4);
export const TODAY = A.meta.today;
export function dayNum(iso) { const d = new Date(iso + 'T00:00:00Z'); return d.getTime() / 864e5; }
export function yearFrac(iso) {
  const y = yearOf(iso); const s = dayNum(`${y}-01-01`), e = dayNum(`${y + 1}-01-01`);
  return y + (dayNum(iso) - s) / (e - s);
}
export function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
export const svgNS = 'http://www.w3.org/2000/svg';
export function sv(tag, attrs = {}, parent) {
  const e = document.createElementNS(svgNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
export function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
export const inkText = (p) => ({ ines: 'var(--ines-t)', human: 'var(--ines-t)', claude: 'var(--claude-t)', codex: 'var(--codex-t)', antigravity: 'var(--ag-t)', correspondent: 'var(--corr-t)' }[p] || 'var(--ink)');
export const inkVar = (p) => ({ ines: 'var(--ines)', claude: 'var(--claude)', codex: 'var(--codex)', antigravity: 'var(--ag)', book: 'var(--ink)', correspondent: 'var(--corr)', human: 'var(--ines)' }[p] || 'var(--ink)');

// Render anchor-text block text with em ranges, as HTML.
export function emHTML(text, em) {
  if (!em || !em.length) return esc(text);
  let out = '', i = 0;
  for (const [s, e] of em) { out += esc(text.slice(i, s)) + '<em>' + esc(text.slice(s, e)) + '</em>'; i = e; }
  return out + esc(text.slice(i));
}
// Range from character offsets inside an element's text.
export function rangeAt(root, start, end) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0, n, r = document.createRange(), sSet = false;
  while ((n = w.nextNode())) {
    const len = n.nodeValue.length;
    if (!sSet && start <= pos + len) { r.setStart(n, start - pos); sSet = true; }
    if (sSet && end <= pos + len) { r.setEnd(n, end - pos); return r; }
    pos += len;
  }
  return sSet ? r : null;
}
// Character offset of a (node, offset) inside root.
export function offsetIn(root, node, off) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0, n;
  while ((n = w.nextNode())) { if (n === node) return pos + off; pos += n.nodeValue.length; }
  return pos;
}

// Mark-drawing vocabulary (the articulations). All return SVG elements.
export function articulation(svg, part, x, y0, y1, opts = {}) {
  const ink = inkVar(part), h = Math.max(2, y1 - y0), g = sv('g', { class: 'art art-' + part }, svg);
  const w = opts.w ?? 3;
  if (part === 'ines' || part === 'human') {           // legato: a solid bar
    sv('rect', { x: x - w / 2, y: y0, width: w, height: h, fill: ink }, g);
    if (opts.cap) sv('rect', { x: x - 5, y: y0, width: 10, height: 1.5, fill: ink }, g);
    if (opts.objection) { sv('path', { d: `M${x - 6} ${y0 + 3} L${x + 6} ${y0 + 9} M${x - 6} ${y0 + 9}`, stroke: ink, 'stroke-width': 1.4, fill: 'none' }, g); }
  } else if (part === 'claude') {                      // slur: a phrase mark
    const bow = Math.min(9, 3 + h * 0.03);
    sv('path', { d: `M${x - 1} ${y0} C ${x + bow * 1.6} ${y0 + h * .2}, ${x + bow * 1.6} ${y1 - h * .2}, ${x - 1} ${y1}`, stroke: ink, 'stroke-width': opts.sw ?? 1.6, fill: 'none', 'stroke-linecap': 'round' }, g);
    sv('path', { d: `M${x - 1} ${y0} C ${x + bow * 1.2} ${y0 + h * .2}, ${x + bow * 1.2} ${y1 - h * .2}, ${x - 1} ${y1}`, stroke: ink, 'stroke-width': .8, fill: 'none', opacity: .6 }, g);
  } else if (part === 'codex') {                       // staccato: counted dots
    const step = 6; const n = Math.max(1, Math.floor(h / step));
    for (let i = 0; i <= n; i++) sv('circle', { cx: x, cy: y0 + Math.min(h, i * step), r: opts.r ?? 1.5, fill: ink }, g);
  } else if (part === 'antigravity') {                 // glissando: a drifting wave
    let d = `M${x} ${y0}`; const amp = 3, per = 9;
    for (let y = y0; y <= y1; y += 1.5) d += ` L${(x + Math.sin((y - y0) / per * Math.PI * 2) * amp + (y - y0) / Math.max(h, 1) * 4).toFixed(2)} ${y.toFixed(1)}`;
    sv('path', { d, stroke: ink, 'stroke-width': opts.sw ?? 1.5, fill: 'none', 'stroke-linecap': 'round' }, g);
  } else if (part === 'correspondent') {                // tenuto with a cap
    sv('rect', { x: x - 1, y: y0, width: 2, height: h, fill: ink }, g);
    sv('rect', { x: x - 4, y: y0, width: 8, height: 1.5, fill: ink }, g);
  } else {
    sv('rect', { x: x - 1, y: y0, width: 2, height: h, fill: ink }, g);
  }
  return g;
}

// ---------- shell ----------
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || /[?&]reduced=1/.test(location.search);
const marks = document.getElementById('marks');
SURFACES.forEach((s, k) => {
  const a = el('a', 'rmark', `<b>${s.letter}</b><span class="nm">${s.letter} · ${s.label}</span>`);
  a.href = '#' + s.route; a.dataset.route = s.route;
  a.style.top = (k / (SURFACES.length - 1) * 100) + '%';
  a.setAttribute('aria-label', `${s.letter}, ${s.label}`);
  marks.appendChild(a);
});
const lightsBtn = document.getElementById('lights');
export function setLights(day) {
  document.body.classList.toggle('day', day);
  document.body.classList.toggle('night', !day);
  lightsBtn.innerHTML = `house lights <b>${day ? 'up' : 'down'}</b>`;
  try { localStorage.setItem('tacet-lights-2', day ? 'up' : 'down'); } catch {}
  window.dispatchEvent(new CustomEvent('lights', { detail: { day } }));
}
lightsBtn.addEventListener('click', () => setLights(!document.body.classList.contains('day')));

const params = new URLSearchParams(location.search);
let initialDay = true;
try { if (localStorage.getItem('tacet-lights-2') === 'down') initialDay = false; } catch {}
if (params.get('lights') === 'up') initialDay = true;
if (params.get('lights') === 'down') initialDay = false;
setLights(initialDay);

let current = null, currentMod = null, currentRoute = null, travelling = null;
const mounted = new Map();
let quietNext = false;
/** Change place without the travel (a surface that makes its own in-between calls this). */
export function quietly() { quietNext = true; }

export function go(route, opts) {
  location.hash = route + (opts ? '?' + new URLSearchParams(opts).toString() : '');
}

async function route() {
  const raw = location.hash.slice(1) || 'library';
  const [name, qs] = raw.split('?');
  const r = modules[name] ? name : 'library';
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  const surfRoute = r === 'summon' ? 'reader' : r;
  const meta = SURFACES.find((s) => s.route === surfRoute);
  document.querySelectorAll('.rmark').forEach((m) => m.classList.toggle('on', m.dataset.route === surfRoute));
  document.getElementById('axis').innerHTML = meta ? meta.axis : '';
  document.getElementById('dyn').hidden = !(surfRoute === 'reader' || surfRoute === 'studio');
  const mod = await modules[r]();
  const section = document.querySelector(`.surface[data-route="${surfRoute}"]`);
  const from = current, fromRoute = currentRoute;
  const quiet = quietNext; quietNext = false;
  if (travelling) { travelling.finish(); travelling = null; }
  if (from && from !== section) { currentMod?.hide?.(); }
  section.classList.add('on');
  if (!mounted.has(surfRoute)) { await mod.mount(section); mounted.set(surfRoute, true); }
  current = section; currentMod = mod; currentRoute = surfRoute;
  const moving = from && from !== section;
  if (moving && !quiet && !reducedMotion()) {
    const t = travel(from, section, fromRoute, surfRoute);
    travelling = t;
    await mod.show?.({ route: r, ...q });
    t.enter();
  } else {
    if (moving) from.classList.remove('on');
    await mod.show?.({ route: r, ...q });
  }
  document.title = `Tacet — ${meta?.label || r}`;
}
window.addEventListener('hashchange', route);

// Travel: from one rehearsal mark to another, the score moves past in its own direction.
// The old page departs (depart curve), the double bars of the marks in between go by, the new
// rehearsal mark enters and holds a beat (a short fermata), then the new page settles. ~760 ms of motion.
function travel(from, to, fromRoute, toRoute) {
  const i0 = SURFACES.findIndex((s) => s.route === fromRoute), i1 = SURFACES.findIndex((s) => s.route === toRoute);
  const dir = i1 >= i0 ? 1 : -1, S = SURFACES[i1];
  const layer = document.getElementById('travel'); layer.innerHTML = '';
  const anims = [];
  const H = window.innerHeight;
  anims.push(from.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: `translateY(${-dir * 22}vh)`, opacity: 0 }], { duration: 360, easing: 'cubic-bezier(.5,0,.9,.4)', fill: 'forwards' }));
  to.style.opacity = '0';
  // the bars in between go by
  const n = Math.max(1, Math.abs(i1 - i0));
  for (let k = 0; k < n + 1; k++) {
    const b = document.createElement('div'); b.className = 'tbar' + (k === n ? ' dbl' : ''); layer.appendChild(b);
    const y0 = dir > 0 ? H + 20 : -20, y1 = dir > 0 ? -20 : H + 20;
    anims.push(b.animate([{ top: y0 + 'px', opacity: .0 }, { opacity: .55, offset: .3 }, { top: y1 + 'px', opacity: 0 }], { duration: 520, delay: 60 + k * (300 / (n + 1)), easing: 'cubic-bezier(.45,.05,.55,.95)', fill: 'both' }));
  }
  const m = document.createElement('div'); m.className = 'tmark'; m.textContent = S.letter; layer.appendChild(m);
  const nm = document.createElement('div'); nm.className = 'tname'; nm.textContent = S.label; layer.appendChild(nm);
  // entry, fermata, release (a ritardando into the hold)
  const mk = [{ transform: `translateY(${dir * 40}vh) scale(.7)`, opacity: 0 }, { transform: 'translateY(0) scale(1)', opacity: 1, offset: .42, easing: 'cubic-bezier(.16,1,.3,1)' }, { transform: 'translateY(0) scale(1)', opacity: 1, offset: .7 }, { transform: 'translateY(0) scale(1.04)', opacity: 0 }];
  anims.push(m.animate(mk, { duration: 720, easing: 'linear', fill: 'both' }));
  anims.push(nm.animate([{ opacity: 0 }, { opacity: 1, offset: .45 }, { opacity: 1, offset: .7 }, { opacity: 0 }], { duration: 720, fill: 'both' }));
  let entered = null;
  const done = () => { from.classList.remove('on'); from.getAnimations().forEach((a) => a.cancel()); to.style.opacity = ''; layer.innerHTML = ''; };
  return {
    enter() {
      entered = to.animate([{ transform: `translateY(${dir * 14}vh)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 420, delay: 340, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' });
      setTimeout(() => { to.style.opacity = ''; }, 340);
      entered.onfinish = () => { if (travelling && travelling.entered === entered) travelling = null; done(); };
      this.entered = entered;
    },
    finish() { anims.forEach((a) => a.finish()); entered?.finish(); done(); },
  };
}

// keyboard: rehearsal letters travel; H house lights; other keys go to the surface.
window.addEventListener('keydown', (e) => {
  const t = e.target;
  const editing = t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  if (editing || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'h' || k === 'H') { setLights(!document.body.classList.contains('day')); e.preventDefault(); return; }
  const s = SURFACES.find((s) => s.letter === k.toUpperCase() && e.shiftKey === false && k.length === 1 && /[a-g]/i.test(k));
  if (s && !(currentMod?.wantsKey?.(k))) { go(s.route); e.preventDefault(); return; }
  currentMod?.key?.(e);
});

// Await the reading faces before the first paint of text.
await Promise.all([
  '450 21.5px "Newsreader"', 'italic 450 21.5px "Newsreader"', 'italic 400 16px "Alegreya"', '400 16px "Alegreya"',
  '400 14px "Source Serif 4"', '400 13px "IBM Plex Mono"', '400 14px "Bricolage Grotesque"',
  '700 14px "Bodoni Moda"', 'italic 400 14px "Bodoni Moda"', '400 13px "IBM Plex Sans"', '400 14px "Spectral"',
].map((f) => document.fonts.load(f).catch(() => null)));
route();

// attacca: go straight on. A part (a rect on screen) widens into the reading column, then the route changes
// without the travel (this is its own in-between).
const resolveColor = (c) => { const t = document.createElement('i'); t.style.color = c; document.body.appendChild(t); const v = getComputedStyle(t).color; t.remove(); return v; };
export function attacca(from, color, then, to) {
  if (reducedMotion()) { quietly(); then(); return; }
  const c0 = resolveColor(color), leaf = resolveColor('var(--page)');
  const d = document.createElement('div');
  d.className = 'flyer';
  const W = window.innerWidth, H = window.innerHeight;
  const tgt = to || { left: (W + 78) / 2 - 320, top: 46, width: 640, height: H - 46 };
  Object.assign(d.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', background: color, transformOrigin: '0 0' });
  document.getElementById('attacca').appendChild(d);
  const sx = tgt.width / from.width, sy = tgt.height / from.height;
  const anim = d.animate([
    // the part (or the note) widens and pales into the leaf the page will be read on
    { transform: 'translate(0,0) scale(1,1)', opacity: 1, backgroundColor: c0 },
    { opacity: 1, offset: 0.22, backgroundColor: leaf },
    { transform: `translate(${tgt.left - from.left}px, ${tgt.top - from.top}px) scale(${sx}, ${sy})`, opacity: 0.9, offset: 0.62, backgroundColor: leaf },
    { transform: `translate(${tgt.left - from.left}px, ${tgt.top - from.top}px) scale(${sx}, ${sy})`, opacity: 0, backgroundColor: leaf },
  ], { duration: 820, easing: 'cubic-bezier(.65,0,.25,1)', fill: 'forwards' });
  setTimeout(() => { quietly(); then(); }, 520);
  anim.onfinish = () => d.remove();
}
