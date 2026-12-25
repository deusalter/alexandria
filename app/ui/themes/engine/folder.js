// A folder of your notes is a wheel under its leaf. Each note is a cut of the rim, in the order of the list and wide by its length;
// a thread runs from note to note where one links to the other, and a pecked one under the leaf, to a pin for each other place, where
// a link leads out of the list or comes from outside. The red hand stands at the note you point at, and its threads are red with it.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';

const HOME = '#human-memory/n/', NS = 'http://www.w3.org/2000/svg', SPAN = 166, f = (x) => Math.round(x * 100) / 100;
const pathOf = (row) => row.getAttribute('href').slice(HOME.length).split('/').map(decodeURIComponent).join('/'), folderOf = (path) => path.split('/').slice(0, -1).join('/');
const svg = (tag, attrs, ...kids) => { const n = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]); n.append(...kids.filter(Boolean)); return n; };

/** Who is tied to whom. paths: the notes of the list; rows: every note there is. Gives { size, ties: [[a, b]], out: [[note, folder]] }. */
export function tied(paths, rows) {
  const here = new Set(paths), size = new Map(rows.map((r) => [r.path, r.size])), ties = new Map(), out = new Map();
  for (const r of rows) for (const to of new Set([...r.links, ...r.embeds])) {
    if (to === r.path || !size.has(to)) continue; // to itself, or to nothing
    const a = here.has(r.path), b = here.has(to);
    if (a && b) { const pair = [r.path, to].sort(); ties.set(pair.join('\n'), pair); }
    else if (a || b) { const pair = a ? [r.path, folderOf(to)] : [to, folderOf(r.path)]; out.set(pair.join('\n'), pair); }
  }
  return { size, ties: [...ties.values()], out: [...out.values()] };
}
/** Where each cut begins and ends, in degrees from the level: as wide as the root of its length, none narrower than a third of the middle one. */
export function cuts(sizes) {
  const wide = sizes.map((s) => Math.sqrt(Math.max(1, s))), least = [...wide].sort((a, b) => a - b)[wide.length >> 1] / 3, all = wide.map((w) => Math.max(least, w)), sum = all.reduce((a, b) => a + b, 0);
  let at = -SPAN / 2; return all.map((w) => [at, at += w / sum * SPAN]);
}

function draw({ w, h, u, list, all, open }) {
  const R = Math.min(w - 2 * u, h / 2 - 2 * u), cy = h / 2, D = Math.PI / 180, pt = (r, a) => [f(r * Math.cos(a * D)), f(cy + r * Math.sin(a * D))], cut = (r0, r1, a) => `M${pt(r0, a)}L${pt(r1, a)}`;
  const arc = (r, a0, a1) => `M${pt(r, a0)}A${f(r)} ${f(r)} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(r, a1)}`, root = R - 7 * u, scale = root - 4 * u, band = scale - 12 * u, inner = band - Math.min(52 * u, R * .17), pin = inner - 9 * u;
  // The rim: teeth, and a scale of half degrees.
  const teeth = Math.round(Math.PI * R / (17 * u)), step = 180 / teeth; let rim = `M0 ${f(cy - root)}`, fine = '', long = '';
  for (let i = 0; i < teeth; i++) for (const [t, r] of [[.2, root], [.34, R], [.66, R], [.8, root]]) rim += 'L' + pt(r, -90 + (i + t) * step);
  rim += `L0 ${f(cy + root)}`;
  for (let i = 1; i < 360; i++) if (i % 10) fine += cut(scale, scale - (i % 2 ? 3 : 5) * u, i / 2 - 90); else long += cut(scale, band, i / 2 - 90);
  const at = cuts(list.map((x) => all.size.get(x.path) || 0)), many = list.length > 90, where = new Map(list.map((x, i) => [x.path, i]));
  const el = svg('svg', { class: 'pe-folder', width: f(w), height: f(h), style: `--sewn: ${f(Math.max(.16, Math.min(.6, 4.5 / Math.sqrt(all.ties.length + 1))))}` },
    svg('path', { class: 'w-disc', d: rim }), svg('path', { class: 'w-ln', d: arc(scale, -90, 90) + arc(band, -90, 90) + arc(inner, -90, 90) }), svg('path', { class: 'w-hair', d: arc(inner - 3 * u, -90, 90) + fine }), svg('path', { class: 'w-ln', d: long }));

  // Every thread has a hole of its own in the cut it belongs to, those that go down lowest, so that none cross at the rim.
  // The pins stand along the edge of the leaf, half above the hub and half below it, and none behind it.
  const folders = [...new Set(all.out.map((x) => x[1]))].sort(), up = Math.ceil(folders.length / 2), room = .62 * R - 40 * u, apart = Math.min(34 * u, room / up), pinAt = new Map(folders.map((x, i) => [x, f(cy + (i < up ? i - up + 1 : i - up) * apart + (i < up ? -40 : 40) * u)]));
  const holes = list.map(() => []), threads = [];
  for (const [a, b] of all.ties) { const t = { a, b }, i = where.get(a), j = where.get(b); threads.push(t); holes[i].push([t, 'a', j]); holes[j].push([t, 'b', i]); }
  for (const [a, to] of all.out) { const t = { a, to }, i = where.get(a); threads.push(t); holes[i].push([t, 'a', i]); }
  holes.forEach((some, i) => { const [a0, a1] = at[i]; some.sort((x, y) => x[2] - y[2]).forEach(([t, end], k) => { t[end + 'At'] = a0 + (a1 - a0) * (k + 1) / (some.length + 1); }); });
  const sewn = threads.map((t) => svg('path', { class: t.to === undefined ? 'f-tie' : 'f-out', 'data-a': t.a, 'data-b': t.b, 'data-to': t.to, d: `M${pt(pin, t.aAt)}L${t.to === undefined ? pt(pin, t.bAt) : [0, pinAt.get(t.to)]}` }));
  let eyes = ''; for (const t of threads) for (const a of [t.aAt, t.bAt]) if (a !== undefined) { const [x, y] = pt(pin, a), q = f((many ? .9 : 1.7) * u); eyes += `M${f(x - q)} ${y}a${q} ${q} 0 1 0 ${2 * q} 0a${q} ${q} 0 1 0 ${-2 * q} 0`; }
  let pins = ''; const q = f(4 * u); for (const y of pinAt.values()) pins += `M0 ${f(y - q)}A${q} ${q} 0 0 1 0 ${f(y + q)}Z`;

  const shapes = list.map(({ path, title }, i) => {
    const [a0, a1] = at[i], gap = many ? 0 : Math.min(.35, (a1 - a0) / 8); let lines = '';
    // One is ruled round, the next across, so that neighbours are told apart.
    if (!many || a1 - a0 > 1) if (i % 2) for (let a = a0 + gap, d = 3 * u / band / D; a < a1 - gap; a += d) lines += cut(inner, band, a); else for (let r = inner + 3 * u; r < band; r += 3 * u) lines += arc(r, a0 + gap, a1 - gap);
    return svg('g', { class: 'f-cut', 'data-path': path, 'data-from': f(a0), 'data-to': f(a1) }, svg('title', null, title), svg('path', { class: 'f-room', d: `${arc(band, a0, a1)}L${pt(inner, a1)}A${f(inner)} ${f(inner)} 0 0 0 ${pt(inner, a0)}Z` }), svg('path', { class: 'w-hair', d: lines }), svg('path', { class: many ? 'w-hair' : 'w-ln', d: cut(inner, band, a0) + cut(inner, band, a1) }));
  });
  const t = 1.2 * u, tip = inner - 1.5 * u, head = 26 * u, hub = 21 * u;
  const hand = svg('g', { class: 'f-hand' }, svg('path', { d: `M0 ${f(-t * 1.5)}L${f(tip - head)} ${f(-t)}L${f(tip - head * 1.1)} ${f(-4.4 * u)}L${f(tip)} 0L${f(tip - head * 1.1)} ${f(4.4 * u)}L${f(tip - head)} ${f(t)}L0 ${f(t * 1.5)}Z` }));
  el.append(...shapes, ...sewn, svg('path', { class: 'f-eyes', d: eyes }), svg('path', { class: 'f-pins', d: pins }), svg('g', { transform: `translate(0 ${f(cy)})` }, hand), svg('path', { class: 'w-disc', d: `M0 ${f(cy - hub)}A${f(hub)} ${f(hub)} 0 0 1 0 ${f(cy + hub)}` }), svg('path', { class: 'f-hub', d: `M0 ${f(cy - hub * .55)}A${f(hub * .55)} ${f(hub * .55)} 0 0 1 0 ${f(cy + hub * .55)}Z` }));

  const point = (path) => {
    const i = where.get(path); if (i === undefined) return;
    hand.style.transform = `rotate(${f((at[i][0] + at[i][1]) / 2)}deg)`; el.dataset.at = path;
    shapes.forEach((x, k) => x.classList.toggle('on', k === i)); for (const x of sewn) x.classList.toggle('on', x.dataset.a === path || x.dataset.b === path);
  };
  el.addEventListener('pointerover', (e) => { const path = e.target.closest('.f-cut')?.dataset.path; if (path) open.at(path); });
  el.addEventListener('pointerleave', () => open.at(null));
  el.addEventListener('click', (e) => { const path = e.target.closest('.f-cut')?.dataset.path; if (path) open.go(path); });
  return { el, point };
}

export function folder(main) {
  const leaf = main.querySelector('.nts > .nt-leaf'), side = main.querySelector('.nts > .nt-side'); if (!leaf || !side || side.querySelector('.pe-folder-wrap')) return;
  const host = kit.h('div', { class: 'pe-folder-wrap', 'aria-hidden': 'true' }); side.append(host);
  let list = null, rows = [], every = null, wheel = null, now = '', at = null;
  const here = () => leaf.isConnected && document.documentElement.dataset.theme === 'engine';
  const rowOf = (path) => rows.find((r) => pathOf(r) === path);
  const open = { at(path) { for (const r of rows) r.classList.toggle('pe-at', !!path && pathOf(r) === path); if (path) wheel?.point(at = path); }, go(path) { const r = rowOf(path); if (r) kit.go(r.getAttribute('href')); } };

  function lay() {
    const box = (e) => e.getBoundingClientRect(), L = box(leaf), S = box(side), u = kit.scale * parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    if (!every || !rows.length || !S.width) { host.replaceChildren(); wheel = null; now = ''; return; }
    const w = innerWidth - 24 * u - L.right, h = L.height, key = [w, h, u].map(Math.round).join() + rows.map((r) => r.getAttribute('href')).join('\n'); if (key === now) return;
    now = key; host.style.left = L.right - S.left + 'px'; host.style.top = L.top - S.top + 'px';
    const some = rows.map((r) => ({ path: pathOf(r), title: r.querySelector('b').textContent }));
    wheel = draw({ w, h, u, list: some, all: tied(some.map((x) => x.path), every), open }); host.replaceChildren(wheel.el); wheel.point(rowOf(at) ? at : at = some[0].path);
  }
  async function look() {
    if (!here()) { watch.disconnect(); sized.disconnect(); host.remove(); return; }
    const is = leaf.querySelector(':scope > .fp:not(.cs)'), some = [...is?.querySelectorAll(`:scope > a.fp-row[href^="${HOME}"]`) || []];
    if (is === list && some.length === rows.length && some.every((r, i) => r === rows[i])) return;
    const fresh = is !== list || !every; list = is; rows = some;
    if (fresh && rows.length) { const got = await api('GET', '/api/notes/rows').then((x) => x.rows, () => null); if (!here() || is !== list) return; every = got; now = ''; } // the list is whole without it
    lay();
  }
  for (const what of ['pointerover', 'focusin']) leaf.addEventListener(what, (e) => { const row = e.target.closest?.('a.fp-row'); if (row && rows.includes(row) && pathOf(row) !== at) wheel?.point(at = pathOf(row)); });
  // The list comes a moment after its place, is drawn afresh when something in it changed, and grows when you ask for more of it.
  const watch = new MutationObserver(look), sized = new ResizeObserver(() => here() && lay());
  watch.observe(leaf, { childList: true, subtree: true }); watch.observe(main, { childList: true }); sized.observe(leaf); sized.observe(side); look();
}
