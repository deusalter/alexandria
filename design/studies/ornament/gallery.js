// gallery.js — the plate book: every engine as a plate of variations, a full view with live controls,
// #<engine> anchors, #<engine>/<item> full views, and ?solo=<engine>[&item=…][&ground=dark] for chrome-free plates.
import { engines, order } from './ornament.js';

const A = window.ALEXANDRIA;
const q = new URLSearchParams(location.search);
const app = document.getElementById('app');
const state = { ground: q.get('ground') === 'dark' ? 'dark' : 'light', weight: +(q.get('weight') || 1) };
const SVGNS = 'http://www.w3.org/2000/svg';

const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k === 'html') e.innerHTML = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v); }
  for (const kid of kids.flat()) if (kid != null) e.append(kid);
  return e;
};
const svgEl = () => document.createElementNS(SVGNS, 'svg');
const fitSize = (boxW, boxH, w, hh) => Math.min(w, hh * boxW / boxH);
const applyGround = () => document.documentElement.classList.toggle('dark', state.ground === 'dark');

// ───────────────────────── a plate

function renderPlate(host, eng, availW, maxH) {
  let spec = eng.meta.plate(A);
  if (q.get('only')) { const ids = q.get('only').split(','); spec = { ...spec, cols: +(q.get('cols') || ids.length), rows: null, cells: ids.map(i => spec.cells.find(c => c.item === i) || { item: i, caption: i }).map(c => ({ ...c, span: null })) }; }
  const box = spec.box || eng.meta.box, asp = box[0] / box[1];
  const cols = spec.cols, gap = spec.gap == null ? 0 : spec.gap, capH = spec.capH || 0;
  let slots = 0; for (const c of spec.cells) slots += (c.span ? c.span[0] * c.span[1] : 1);
  const rows = spec.rows || Math.ceil(slots / cols);
  let cw = (availW - gap * (cols - 1)) / cols;
  if (maxH) cw = Math.min(cw, ((maxH - gap * (rows - 1)) / rows - capH) * asp);
  const rh = cw / asp + capH;
  host.className = 'plate';
  host.style.cssText = `grid-template-columns:repeat(${cols},${cw}px);grid-auto-rows:${rh}px;gap:${gap}px;width:${cw * cols + gap * (cols - 1)}px;grid-auto-flow:${spec.flow || 'row dense'}`;
  host.replaceChildren();
  const t0 = performance.now();
  for (const c of spec.cells) {
    const [sc, sr] = c.span || [1, 1];
    const w = cw * sc + gap * (sc - 1), hh = rh * sr + gap * (sr - 1) - capH;
    const s = svgEl(), cb = c.box || box;
    if (c.px) s.style.cssText = `width:${c.px}px;height:${c.px * cb[1] / cb[0]}px;flex:none;margin:auto`;
    const fig = h('figure', { class: 'cell' + (sc * sr > 1 || cols < 6 ? ' big' : ''), style: `grid-column:span ${sc};grid-row:span ${sr}`, title: c.title || c.caption || '' }, s);
    if (capH) fig.append(h('figcaption', { html: (c.n ? `<b>${c.n}</b>` : '') + (c.caption || '') }));
    fig.addEventListener('click', () => openFull(eng, c.item, c.options));
    host.append(fig);
    try { eng.draw(s, eng.meta.data(A, c.item), { ...c.options, ground: state.ground, weight: state.weight, size: c.px || fitSize(cb[0], cb[1], w, hh), plate: true }); }
    catch (err) { console.error(eng.meta.id, c.item, err); }
  }
  return { n: spec.cells.length, ms: performance.now() - t0, note: spec.note };
}

// ───────────────────────── the book

function book() {
  applyGround();
  const page = h('div', { class: 'book' });
  const contents = h('ol', { class: 'contents' });
  const icons = [];
  for (const id of order) {
    const m = engines[id].meta, ico = svgEl(); ico.setAttribute('class', 'ico'); icons.push([id, ico]);
    contents.append(h('li', {}, h('a', { href: '#' + id }, h('span', { class: 'n' }, m.n), ico, h('span', { class: 't', html: `${m.title}<i>${m.kicker}</i>` }))));
  }
  const front = h('header', { class: 'front' },
    h('div', {},
      h('p', { class: 'eyebrow' }, 'Alexandria · studies · ornament'),
      h('h1', { html: 'Ornament computed<br>from structure<span>' + order.length + ' engines that draw what a thing is made of</span>' }),
      h('p', { html: 'Every figure on these plates is a function. It takes a real thing from Ines Varley’s archive — a book and how she has read it, a manuscript and its stalled chapters, a motif and what it touches — and returns a drawing in line. The same book always grows the same body. No two books grow the same one.' }),
      h('p', { class: 'small', html: 'Each engine is one plain module, <code>draw(target, data, options)</code>, that writes SVG or Canvas from the same strokes, in ink on paper or bone on black, from sixteen pixels to a poster. The legend beside each plate states what encodes what; an ornament that cannot say so is not on these pages.' }),
      h('div', { class: 'tools' },
        h('button', { onclick: () => { state.ground = state.ground === 'dark' ? 'light' : 'dark'; rerender(); } }, 'reverse the ground'),
        h('span', { style: 'color:var(--ink-3)' }, 'click any figure to open it'))),
    contents);
  page.append(front);

  const sections = [];
  for (const id of order) {
    const eng = engines[id], m = eng.meta;
    const plate = h('div', {}), foot = h('div', { class: 'plate-foot' });
    const sec = h('section', { class: 'tafel', id },
      h('aside', { class: 'rail' },
        h('p', { class: 'num' }, m.n), h('h2', {}, m.title), h('p', { class: 'kicker' }, m.kicker), h('p', { class: 'blurb' }, m.blurb),
        h('p', { class: 'legend-h' }, 'what encodes what'),
        h('dl', { class: 'legend' }, m.legend.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))))),
      h('div', { class: 'sheet' }, plate, foot));
    page.append(sec);
    sections.push({ id, eng, sec, plate, foot, done: false });
  }
  app.replaceChildren(page);

  for (const [id, ico] of icons) {
    const eng = engines[id], m = eng.meta, spec = m.icon ? m.icon(A) : m.plate(A).cells[0];
    try { eng.draw(ico, m.data(A, spec.item), { ...spec.options, ground: state.ground, size: 28, icon: true }); } catch (err) { console.error(id, 'icon', err); }
  }
  const paint = s => {
    if (s.done) return; s.done = true;
    const w = s.sec.querySelector('.sheet').clientWidth;
    const r = renderPlate(s.plate, s.eng, w, null);
    s.foot.replaceChildren(h('span', {}, `Taf. ${s.eng.meta.n} · ${r.n} figure${r.n > 1 ? 's' : ''} · drawn in ${r.ms.toFixed(0)} ms` + (r.note ? ' · ' + r.note : '')),
      h('a', { href: `?solo=${s.id}` + (state.ground === 'dark' ? '&ground=dark' : '') }, 'plate alone'));
  };
  const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) paint(sections.find(s => s.sec === e.target)); }, { rootMargin: '700px' });
  sections.forEach(s => io.observe(s.sec));
  rerender = () => { const y = scrollY; book(); scrollTo(0, y); };
  route();
}
let rerender = () => {};

// ───────────────────────── solo

function solo(id) {
  applyGround(); document.body.classList.add('solo');
  const eng = engines[id];
  if (!eng) { app.textContent = 'No engine called “' + id + '”. Try: ' + order.join(', '); return; }
  const m = eng.meta, item = q.get('item');
  if (q.has('bare')) document.body.classList.add('bare');
  const sheet = h('div', { class: 'sheet' }), cap = h('div', { class: 'solo-cap' });
  app.replaceChildren(sheet, cap);
  const w = sheet.clientWidth, hh = sheet.clientHeight;
  let right = '';
  if (item) {
    const o = {}; for (const [k, v] of q) if (!['solo', 'item', 'ground', 'bare'].includes(k)) o[k] = isNaN(+v) ? v : +v;
    const data0 = m.data(A, item), box = (m.fullBox ? m.fullBox(o, data0) : null) || m.box, sz = fitSize(box[0], box[1], w, hh), s = svgEl();
    s.style.cssText = `width:${sz}px;height:${sz * box[1] / box[0]}px`; sheet.append(s);
    eng.draw(s, m.data(A, item), { ...o, ground: state.ground, size: sz, full: true });
    right = item;
  } else {
    const plate = h('div', {}); sheet.append(plate);
    const r = renderPlate(plate, eng, w, hh);
    right = `${r.n} figure${r.n > 1 ? 's' : ''} · ${r.ms.toFixed(0)} ms` + (r.note ? ' · ' + r.note : '');
  }
  cap.append(h('span', { class: 'l', html: `Taf. ${m.n} &nbsp;·&nbsp; ${m.title}<i>${m.kicker}</i>` }), h('span', { class: 'r' }, right));
}

// ───────────────────────── full view

let closeFull = null;
function openFull(eng, item, cellOptions = {}) {
  if (document.body.classList.contains('solo')) return;
  if (closeFull) closeFull(true);
  const m = eng.meta, items = m.items(A);
  const st = { item: item || items[0].id, seed: 0, style: (m.styles || [])[0], weight: state.weight, ground: state.ground, canvas: false, ...Object.fromEntries((m.controls || []).map(c => [c.key, c.value])), ...cellOptions };
  const stage = h('div', { class: 'stage' }), ms = h('p', { class: 'ms' });
  const options = () => { const { item: _i, canvas: _c, ...o } = st; return o; };
  let detach = null;
  const redraw = () => {
    const o = options(), data = m.data(A, st.item), box = (m.fullBox ? m.fullBox(o, data) : null) || m.box;
    const sz = fitSize(box[0], box[1], stage.clientWidth - 72, stage.clientHeight - 72);
    const t0 = performance.now();
    let node;
    if (st.canvas) {
      const dpr = Math.min(3, devicePixelRatio || 1); node = document.createElement('canvas');
      node.width = Math.round(sz * dpr); node.height = Math.round(sz * box[1] / box[0] * dpr);
      eng.draw(node, data, { ...o, size: sz, full: true });
    } else { node = svgEl(); eng.draw(node, data, { ...o, size: sz, full: true }); }
    node.style.cssText = `width:${sz}px;height:${sz * box[1] / box[0]}px`;
    ms.textContent = `${st.canvas ? 'canvas' : 'svg'} · ${(performance.now() - t0).toFixed(1)} ms · ${Math.round(sz)} px` + (st.canvas ? '' : ` · ${node.querySelectorAll('path').length} paths`);
    if (detach) { detach(); detach = null; }
    stage.querySelectorAll('svg,canvas').forEach(n => n.remove()); stage.append(node);
    if (eng.attach && !st.canvas) detach = eng.attach(node, data, st, (k, v) => { st[k] = v; sync(); redraw(); });
    overlay.style.setProperty('--paper', ''); overlay.classList.toggle('dark', st.ground === 'dark');
    history.replaceState(null, '', '#' + m.id + '/' + st.item);
  };
  const widgets = [];
  const sync = () => widgets.forEach(f => f());
  const ctl = (label, node) => h('div', { class: 'ctl' }, h('label', {}, label), node);
  const select = (key, list) => { const s = h('select', { onchange: () => { st[key] = s.value; redraw(); } }, list.map(o => h('option', { value: o.id ?? o }, o.label ?? o))); widgets.push(() => { s.value = st[key]; }); return s; };
  const range = (key, min, max, step) => { const s = h('input', { type: 'range', min, max, step, oninput: () => { st[key] = +s.value; redraw(); } }); widgets.push(() => { s.value = st[key]; }); return s; };
  const seg = (key, list) => { const box = h('div', { class: 'seg' }); const bs = list.map(([v, l]) => h('button', { onclick: () => { st[key] = v; sync(); redraw(); } }, l)); box.append(...bs); widgets.push(() => bs.forEach((b, i) => b.classList.toggle('on', st[key] === list[i][0]))); return box; };
  const seedIn = h('input', { type: 'number', step: 1, oninput: () => { st.seed = +seedIn.value || 0; redraw(); } }); widgets.push(() => { seedIn.value = st.seed; });
  const controls = [
    ctl('item', select('item', items)),
    ctl('seed', h('div', { class: 'row' }, seedIn, h('div', { class: 'seg' }, h('button', { class: 'on', onclick: () => { st.seed = Math.floor(Math.random() * 9999); sync(); redraw(); } }, 'again')))),
    m.styles && m.styles.length > 1 ? ctl('style', select('style', m.styles)) : null,
    ctl('stroke', range('weight', 0.4, 2.6, 0.05)),
    ...(m.controls || []).map(c => ctl(c.label || c.key, c.type === 'select' ? select(c.key, c.options) : c.type === 'check' ? seg(c.key, [[true, 'on'], [false, 'off']]) : range(c.key, c.min, c.max, c.step))),
    ctl('ground', seg('ground', [['light', 'ink on paper'], ['dark', 'bone on black']])),
    ctl('target', seg('canvas', [[false, 'svg'], [true, 'canvas 2d']])),
  ];
  const exportSvg = () => {
    const str = eng.draw(null, m.data(A, st.item), { ...options(), size: 1200, background: true, full: true });
    const a = h('a', { href: URL.createObjectURL(new Blob([str], { type: 'image/svg+xml' })), download: `${m.id}-${String(st.item).replace(/[^\w-]+/g, '_')}.svg` }); a.click();
  };
  const overlay = h('div', { class: 'full' },
    stage,
    h('aside', { class: 'panel' },
      h('p', { class: 'num' }, m.n), h('h2', {}, m.title), h('p', { class: 'kicker' }, m.kicker),
      ...controls,
      h('div', { class: 'acts' }, h('button', { onclick: exportSvg }, 'export svg'), h('button', { onclick: () => navigator.clipboard && navigator.clipboard.writeText(embed()) }, 'copy embed')),
      ms,
      h('p', { class: 'legend-h' }, 'what encodes what'),
      h('dl', { class: 'legend' }, m.legend.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
      h('pre', { class: 'embed' })));
  const embed = () => `import { draw } from '/design/studies/ornament/ornament.js';\ndraw('${m.id}', el, '${st.item}', ${JSON.stringify(Object.fromEntries(Object.entries(options()).filter(([, v]) => v !== undefined && v !== 0 || false)))});`;
  const pre = overlay.querySelector('.embed'); widgets.push(() => { pre.textContent = embed(); });
  stage.append(h('button', { class: 'close', onclick: () => closeFull() }, '← the plates'));
  const onKey = e => { if (e.key === 'Escape') closeFull(); };
  const onResize = () => redraw();
  closeFull = keepHash => { if (detach) detach(); overlay.remove(); removeEventListener('keydown', onKey); removeEventListener('resize', onResize); closeFull = null; document.body.style.overflow = ''; if (!keepHash) history.replaceState(null, '', '#' + m.id); };
  addEventListener('keydown', onKey); addEventListener('resize', onResize);
  document.body.append(overlay); document.body.style.overflow = 'hidden';
  // the overlay keeps its own ground so a figure can be judged both ways without repainting the book
  const css = document.createElement('style'); css.textContent = '.full.dark{--paper:#0b0c0e;--paper-2:#121316;--ink:#e7e0cd;--ink-2:#a39c8b;--ink-3:#6b665b;--rule:rgba(231,224,205,.2);--accent:#d98a5f;color:var(--ink)}.full:not(.dark){--paper:#f2ecdf;--paper-2:#ebe4d4;--ink:#1c1915;--ink-2:#5d564b;--ink-3:#9a9180;--rule:rgba(28,25,21,.22);--accent:#a5392b;color:var(--ink)}'; overlay.append(css);
  sync(); redraw();
}

function route() {
  const [id, ...rest] = decodeURIComponent(location.hash.slice(1)).split('/');
  if (!engines[id]) return;
  if (rest.length) openFull(engines[id], rest.join('/'));
  else document.getElementById(id)?.scrollIntoView();
}
addEventListener('hashchange', () => { if (!document.body.classList.contains('solo')) route(); });

const start = () => (q.get('solo') ? solo(q.get('solo')) : book());
const faces = ['400 12px "EB Garamond"', 'italic 400 12px "EB Garamond"', '400 12px "IM Fell DW Pica SC"', 'italic 400 12px "IM Fell Double Pica"', '400 12px "IM Fell DW Pica"', 'italic 400 12px "IM Fell DW Pica"', '400 12px "Cinzel"', '400 12px "Departure Mono"'];
Promise.all(faces.map(f => document.fonts.load(f).catch(() => null))).then(start, start);
