// A folder of your notes is a wheel under its leaf. Each note is a cut of the rim, in the order of the list and wide by its length;
// a thread runs from note to note where one links to the other, and a pecked one under the leaf, to a pin for each other place, where
// a link leads out of the list or comes from outside. The red hand stands at the note you point at, and its threads are red with it.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';

const HOME = '#human-memory/n/', NS = 'http://www.w3.org/2000/svg', SPAN = 166, f = (x) => Math.round(x * 100) / 100;
const paths = new WeakMap(), pathOf = (row) => { if (!paths.has(row)) paths.set(row, row.getAttribute('href').slice(HOME.length).split('/').map(decodeURIComponent).join('/')); return paths.get(row); }, folderOf = (path) => path.split('/').slice(0, -1).join('/');
const svg = (tag, attrs, ...kids) => { const n = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]); n.append(...kids.filter(Boolean)); return n; };

/** Who is tied to whom. paths: the notes of the list; rows: every note there is; folder: the one on the page. What is in it and not in
    the list yet has its threads when it is. Gives { size, ties: [[a, b]], out: [[note, folder]] }. */
export function tied(paths, rows, folder) {
  const here = new Set(paths), size = new Map(rows.map((r) => [r.path, r.size])), ties = new Map(), out = new Map();
  for (const r of rows) for (const to of new Set([...r.links, ...r.embeds])) {
    if (to === r.path || !size.has(to)) continue; // to itself, or to nothing
    const a = here.has(r.path), b = here.has(to);
    if (a && b) { const pair = [r.path, to].sort(); ties.set(pair.join('\n'), pair); }
    else if ((a || b) && !(a ? to : r.path).startsWith(folder + '/')) { const pair = a ? [r.path, folderOf(to)] : [to, folderOf(r.path)]; out.set(pair.join('\n'), pair); }
  }
  return { size, ties: [...ties.values()], out: [...out.values()] };
}
/** How long a note is, in letters. The server says how many bytes it has; how many of them a letter takes is seen in its own first words, so that
    a note in Japanese, Arabic or Russian is not taken for one two or three times as long. */
const bytes = new TextEncoder(); export const letters = (size, sample) => { const s = sample.trim(); return s ? size * [...s].length / bytes.encode(s).length : size; };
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
  const at = cuts(list.map((x) => letters(all.size.get(x.path) || 0, x.sample))), many = list.length > 90, where = new Map(list.map((x, i) => [x.path, i]));
  const el = svg('svg', { class: 'pe-folder', width: f(w), height: f(h), style: `--sewn: ${f(Math.max(.04, Math.min(.6, 4.5 / Math.sqrt(all.ties.length + 1))))}` },
    svg('path', { class: 'w-disc', d: rim }), svg('path', { class: 'w-ln', d: arc(scale, -90, 90) + arc(band, -90, 90) + arc(inner, -90, 90) }), svg('path', { class: 'w-hair', d: arc(inner - 3 * u, -90, 90) + fine }), svg('path', { class: 'w-ln', d: long }));

  // Every thread has a hole of its own in the cut it belongs to, those that go down lowest, so that none cross at the rim.
  // The pins stand along the edge of the leaf, half above the hub and half below it, and none behind it.
  const folders = [...new Set(all.out.map((x) => x[1]))].sort(), up = Math.ceil(folders.length / 2), room = .62 * R - 40 * u, apart = Math.min(34 * u, room / up), pinAt = new Map(folders.map((x, i) => [x, f(cy + (i < up ? i - up + 1 : i - up) * apart + (i < up ? -40 : 40) * u)]));
  const holes = list.map(() => []), threads = [];
  for (const [a, b] of all.ties) { const t = { a, b }, i = where.get(a), j = where.get(b); threads.push(t); holes[i].push([t, 'a', j]); holes[j].push([t, 'b', i]); }
  for (const [a, to] of all.out) { const t = { a, to }, i = where.get(a); threads.push(t); holes[i].push([t, 'a', i]); }
  holes.forEach((some, i) => { const [a0, a1] = at[i]; some.sort((x, y) => x[2] - y[2]).forEach(([t, end], k) => { t[end + 'At'] = a0 + (a1 - a0) * (k + 1) / (some.length + 1); }); });
  const threadOf = (t) => `M${pt(pin, t.aAt)}L${t.to === undefined ? pt(pin, t.bAt) : [0, pinAt.get(t.to)]}`, mass = list.length > 300; // so many are one drawing, and what you point at is laid over it
  const sewn = mass ? [] : threads.map((t) => svg('path', { class: t.to === undefined ? 'f-tie' : 'f-out', 'data-a': t.a, 'data-b': t.b, 'data-to': t.to, d: threadOf(t) }));
  let eyes = ''; if (!mass) for (const t of threads) for (const a of [t.aAt, t.bAt]) if (a !== undefined) { const [x, y] = pt(pin, a), q = f((many ? .9 : 1.7) * u); eyes += `M${f(x - q)} ${y}a${q} ${q} 0 1 0 ${2 * q} 0a${q} ${q} 0 1 0 ${-2 * q} 0`; }
  let pins = ''; const q = f(4 * u); for (const y of pinAt.values()) pins += `M0 ${f(y - q)}A${q} ${q} 0 0 1 0 ${f(y + q)}Z`;

  const sector = (a0, a1) => `${arc(band, a0, a1)}L${pt(inner, a1)}A${f(inner)} ${f(inner)} 0 0 0 ${pt(inner, a0)}Z`;
  const shapes = mass ? [] : list.map(({ path }, i) => {
    const [a0, a1] = at[i], gap = many ? 0 : Math.min(.35, (a1 - a0) / 8); let lines = '';
    // One is ruled round, the next across, so that neighbours are told apart.
    if (!many || a1 - a0 > 1) if (i % 2) for (let a = a0 + gap, d = 3 * u / band / D; a < a1 - gap; a += d) lines += cut(inner, band, a); else for (let r = inner + 3 * u; r < band; r += 3 * u) lines += arc(r, a0 + gap, a1 - gap);
    return svg('g', { class: 'f-cut', 'data-path': path, 'data-from': f(a0), 'data-to': f(a1) }, svg('path', { class: 'f-room', d: sector(a0, a1) }), svg('path', { class: 'w-hair', d: lines }), svg('path', { class: many ? 'w-hair' : 'w-ln', d: cut(inner, band, a0) + cut(inner, band, a1) }));
  });
  const over = svg('g', { class: 'f-over' });
  if (mass) {
    // Cuts closer than a pixel and a half would be a grey: of those only every so many is drawn.
    let lines = '', last = -99; const least = 1.5 * u / band / D; for (const [a0] of at) if (a0 - last >= least) { lines += cut(inner, band, a0); last = a0; }
    shapes.push(svg('path', { class: 'f-room', d: sector(-SPAN / 2, SPAN / 2) }), svg('path', { class: 'w-hair', d: lines + cut(inner, band, SPAN / 2) }));
    for (const [name, some] of [['f-tie', threads.filter((t) => t.to === undefined)], ['f-out', threads.filter((t) => t.to !== undefined)]]) sewn.push(svg('path', { class: name, d: some.map(threadOf).join('') }));
  }
  const t = 1.2 * u, tip = inner - 1.5 * u, head = 26 * u, hub = 21 * u;
  const hand = svg('g', { class: 'f-hand' }, svg('path', { d: `M0 ${f(-t * 1.5)}L${f(tip - head)} ${f(-t)}L${f(tip - head * 1.1)} ${f(-4.4 * u)}L${f(tip)} 0L${f(tip - head * 1.1)} ${f(4.4 * u)}L${f(tip - head)} ${f(t)}L0 ${f(t * 1.5)}Z` }));
  el.append(...shapes, ...sewn); const top = mass ? svg('svg', { class: 'pe-folder pe-over', width: f(w), height: f(h) }) : el; if (mass) top.append(svg('path', { class: 'f-room', d: sector(-SPAN / 2, SPAN / 2) }), over);
  top.append(svg('path', { class: 'f-eyes', d: eyes }), svg('path', { class: 'f-pins', d: pins }), svg('g', { transform: `translate(0 ${f(cy)})` }, hand), svg('path', { class: 'w-disc', d: `M0 ${f(cy - hub)}A${f(hub)} ${f(hub)} 0 0 1 0 ${f(cy + hub)}` }), svg('path', { class: 'f-hub', d: `M0 ${f(cy - hub * .55)}A${f(hub * .55)} ${f(hub * .55)} 0 0 1 0 ${f(cy + hub * .55)}Z` }));

  const ends = new Map(list.map((x) => [x.path, []])); threads.forEach((t, k) => { ends.get(t.a).push(k); if (t.b !== undefined) ends.get(t.b).push(k); });
  let lit = [];
  const point = (path) => {
    const i = where.get(path); if (i === undefined) return; const [a0, a1] = at[i], mid = (a0 + a1) / 2;
    hand.style.transform = `rotate(${f(mid)}deg)`; top.dataset.at = path;
    if (mass) { const wide = Math.max(a1 - a0, 2.5 * u / band / D) / 2; over.replaceChildren(svg('path', { class: 'f-lit', d: sector(mid - wide, mid + wide) }), ...ends.get(path).map((k) => svg('path', { class: (threads[k].to === undefined ? 'f-tie' : 'f-out') + ' on', d: threadOf(threads[k]) }))); return; }
    for (const x of lit) x.classList.remove('on'); lit = [shapes[i], ...ends.get(path).map((k) => sewn[k])]; for (const x of lit) x.classList.add('on');
  };
  /** The note whose cut is under the pointer. */
  const under = (e) => {
    if (!mass) return e.target.closest('.f-cut')?.dataset.path; if (!e.target.closest('.f-room')) return;
    const box = top.getBoundingClientRect(), a = Math.atan2(e.clientY - box.top - cy, e.clientX - box.left) / D; let lo = 0, hi = at.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (at[m][1] < a) lo = m + 1; else hi = m; } return list[lo].path;
  };
  // Its name stands beside the cut you point at, within the ring: its row may be out of sight.
  const tag = kit.h('div', { class: 'pe-name', hidden: true, style: { maxWidth: Math.min(220 * u, inner - 24 * u) + 'px' } });
  const name = (path) => {
    tag.hidden = !path; if (!path) return; const i = where.get(path), [x, y] = pt(inner - 9 * u, (at[i][0] + at[i][1]) / 2); tag.textContent = list[i].title;
    const w = tag.offsetWidth, h = tag.offsetHeight, left = Math.max(8 * u, x - w), high = Math.max(0, Math.sqrt(Math.max(0, (inner - 5 * u) ** 2 - (left + w) ** 2)) - h / 2);
    tag.style.left = left + 'px'; tag.style.top = cy + Math.max(-high, Math.min(high, y - cy)) - h / 2 + 'px';
  };
  top.addEventListener(mass ? 'pointermove' : 'pointerover', (e) => { const path = under(e); if (path && path !== top.dataset.over) { open.at(top.dataset.over = path); name(path); } });
  top.addEventListener('pointerleave', () => { delete top.dataset.over; open.at(null); name(null); });
  top.addEventListener('click', (e) => { const path = under(e); if (path) open.go(path); });
  return { els: mass ? [el, top, tag] : [el, tag], point };
}

export function folder(main) {
  const leaf = main.querySelector('.nts > .nt-leaf'), side = main.querySelector('.nts > .nt-side'); if (!leaf || !side || side.querySelector('.pe-folder-wrap')) return;
  const host = kit.h('div', { class: 'pe-folder-wrap', 'aria-hidden': 'true' }); side.append(host);
  let list = null, rows = [], byPath = new Map(), marked = null, tries = 0, every = null, asking = null, wheel = null, now = '', at = null;
  const here = () => leaf.isConnected && document.documentElement.dataset.theme === 'engine';
  const rowOf = (path) => byPath.get(path);
  const open = { at(path) { marked?.classList.remove('pe-at'); marked = rowOf(path) || null; marked?.classList.add('pe-at'); if (path) wheel?.point(at = path); }, go(path) { const r = rowOf(path); if (r) kit.go(r.getAttribute('href')); } };

  function lay() {
    const box = (e) => e.getBoundingClientRect(), L = box(leaf), S = box(side), u = kit.scale * parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    if (!every || !rows.length || !S.width) { host.replaceChildren(); wheel = null; now = ''; return; }
    const w = innerWidth - 24 * u - L.right, h = L.height, key = [w, h, u].map(Math.round).join() + rows.map((r) => r.getAttribute('href')).join('\n'); if (key === now) return;
    now = key; host.style.left = L.right - S.left + 'px'; host.style.top = L.top - S.top + 'px';
    const some = rows.map((r) => ({ path: pathOf(r), title: r.querySelector('b').textContent, sample: r.querySelector('.fp-opening')?.textContent || r.querySelector('b').textContent }));
    wheel = draw({ w, h, u, list: some, all: tied(some.map((x) => x.path), every, kit.state.route.arg.slice(2).split('/').map(decodeURIComponent).join('/')), open }); host.replaceChildren(...wheel.els); wheel.point(rowOf(at) ? at : at = some[0].path);
  }
  async function look() {
    if (!here()) { watch.disconnect(); sized.disconnect(); host.remove(); return; }
    const is = leaf.querySelector(':scope > .fp:not(.cs)'), some = [...is?.querySelectorAll(`:scope > a.fp-row[href^="${HOME}"]`) || []];
    if (is === list && some.length === rows.length && some.every((r, i) => r === rows[i])) return;
    const fresh = is !== list || !every; list = is; rows = some; byPath = new Map(rows.map((r) => [pathOf(r), r]));
    if (fresh && rows.length) {
      const req = asking || (asking = api('GET', '/api/notes/rows').then((x) => x.rows, () => null).finally(() => { if (asking === req) asking = null; }));
      const got = await req;
      if (!here() || is !== list) return;
      every = got; now = '';
      if (got) tries = 0;
      else if (tries++ < 3) setTimeout(() => { if (here() && is === list && !every) { list = null; look(); } }, 1200 * tries);
    } // the list is whole without it
    lay();
  }
  for (const what of ['pointerover', 'focusin']) leaf.addEventListener(what, (e) => { const row = e.target.closest?.('a.fp-row'); if (row && byPath.get(pathOf(row)) === row && pathOf(row) !== at) wheel?.point(at = pathOf(row)); });
  // The list comes a moment after its place, is drawn afresh when something in it changed, and grows when you ask for more of it.
  const watch = new MutationObserver(look), sized = new ResizeObserver(() => here() && lay());
  watch.observe(leaf, { childList: true, subtree: true }); watch.observe(main, { childList: true }); sized.observe(leaf); sized.observe(side); look();
}
