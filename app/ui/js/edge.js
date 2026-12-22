/* The edge of days: a page's earlier versions as the fore-edge of a book. One line for each, as long as the page was
   then, the newest at the top. It never scrolls: when there are more than fit, the far ones lie close together, and
   open where the pointer or the chosen one is. Up and Down go a version at a time, Page Up and Page Down a month. */
import { h } from './dom.js';

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const ROW = 22, BIG = 46, GAP = 10, RAMP = [22, 22, 22, 18, 13, 8, 5]; // in units of the page; RAMP by how far a line is from the open one
/** The address of a page's earlier days, by where its file is. version: the one to open at. */
export const daysHref = (path, version = null) => '#days/' + path.split('/').map(encodeURIComponent).join('/') + (version ? '?v=' + encodeURIComponent(version) : '');
const two = n => String(n).padStart(2, '0');

/** Where each line stands, for `n` lines of which `open` is the open one, in a height of `room`.
    gaps(i) is the air above line i. Gives [{ y, tall }]; with room for all, every line has its full height. */
export function lay(n, open, room, gaps = () => 0) {
  const full = i => (i === open ? BIG : ROW) + gaps(i);
  let sum = 0; for (let i = 0; i < n; i++) sum += full(i);
  let tall = full;
  if (sum > room) {
    const at = far => i => { const d = Math.abs(i - open); return d === 0 ? BIG : Math.max(RAMP[d - 1] || 0, far); };
    let lo = 0, hi = ROW;
    for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2, f = at(mid); let t = 0; for (let i = 0; i < n; i++) t += f(i); if (t > room) hi = mid; else lo = mid; }
    tall = at(lo);
  }
  let y = 0;
  return Array.from({ length: n }, (_, i) => { const t = tall(i), air = sum > room ? 0 : gaps(i), is = { y: y + air, tall: t - air }; y += t; return is; });
}

/** items: [{ key, at, words, name? }], newest first. chosen: a key. choose(key) is called when you choose another.
    now: how many words the page has today, or null. Gives { el, choose, destroy }. */
export function edge(items, { chosen = null, choose = () => {}, now = null, label = 'Earlier days' } = {}) {
  const days = items.map(x => { const d = new Date(x.at); return { ...x, d, month: d.getFullYear() * 12 + d.getMonth() }; });
  const most = Math.max(1, now || 0, ...days.map(x => x.words || 0)), long = w => Math.max(1.5, 100 * (w || 0) / most) + '%';
  let at = Math.max(0, days.findIndex(x => x.key === chosen)), open = at, places = [];
  const dayOf = x => `${x.d.getFullYear()}-${x.d.getMonth()}-${x.d.getDate()}`;
  const rows = days.map((x, i) => {
    const again = i && dayOf(days[i - 1]) === dayOf(x), time = two(x.d.getHours()) + ':' + two(x.d.getMinutes());
    return h('div', { class: 'ed-row' + (again ? ' again' : ''), role: 'option', id: 'ed-' + i, 'aria-selected': 'false',
      'aria-label': `${x.d.getDate()} ${MONTHS[x.d.getMonth()]} ${x.d.getFullYear()}, ${time}${x.name ? ', ' + x.name : ''}` },
    h('b', null, x.d.getDate()), h('i', { style: `width:${long(x.words)}` }));
  });
  const names = days.map((x, i) => (!i || days[i - 1].month !== x.month ? h('span', { class: 'ed-month', 'aria-hidden': 'true' }) : null));
  const list = h('div', { class: 'ed-list', role: 'listbox', tabindex: '0', 'aria-label': label }, rows, names);
  const el = h('div', { class: 'edge' }, now === null ? null : h('div', { class: 'ed-now' }, h('b', null, 'Now'), h('i', { style: `width:${long(now)}` })), list);

  const probe = h('i', { class: 'ed-unit' }), unit = () => probe.offsetWidth / 100 || 1;
  el.append(probe);
  let u = 1, room = 0;
  const gaps = i => (i && days[i - 1].month !== days[i].month ? GAP : 0);
  const height = () => room / u;
  function put() {
    if (!room) return;
    places = lay(days.length, open, height(), gaps);
    let slot = -9;
    rows.forEach((r, i) => {
      const { y, tall } = places[i], mid = (y + tall / 2) * u, close = tall < 14;
      const hide = close && mid - slot < 2 && i !== open; // lines that would lie on each other are drawn as one
      if (!hide) slot = mid;
      r.style.cssText = `top:${y * u}px;height:${tall * u}px`;
      r.className = r.className.replace(/ (close|gone|open)\b/g, '') + (hide ? ' gone' : close ? ' close' : '') + (i === open ? ' open' : '');
      r.setAttribute('aria-selected', String(i === at));
    });
    // A name for each month where there is room for it: the open one first, then where a year begins, then from the top.
    const taken = [], put1 = i => {
      const y = Math.max(8, Math.min(height() - 8, places[i].y + (i === open ? BIG : Math.min(places[i].tall, ROW)) / 2)), s = names[i], year = days[i].d.getFullYear();
      if (taken.some(t => Math.abs(t - y) < 17)) { s.hidden = true; return; }
      taken.push(y); s.hidden = false; s.style.top = y * u + 'px';
      s.textContent = begins(i) ? String(year) : MONTHS[days[i].d.getMonth()].slice(0, 3); s.classList.toggle('year', begins(i));
    };
    const begins = i => (i > 0 && days[i - 1].d.getFullYear() !== days[i].d.getFullYear()) || (i === 0 && days[i].d.getFullYear() !== new Date().getFullYear());
    const all = names.map((s, i) => (s ? i : -1)).filter(i => i >= 0), mine = all.filter(i => i <= open).pop();
    [...new Set([mine, ...all.filter(begins), ...all])].forEach(i => i !== undefined && put1(i));
    list.setAttribute('aria-activedescendant', 'ed-' + at);
  }
  const measure = () => { const k = unit(); if (list.clientHeight === room && k === u) return; u = k; room = list.clientHeight; put(); };
  const seen = new ResizeObserver(measure);
  seen.observe(list);

  /** The line that would stand under this height, were it the open one. */
  function under(y) {
    if (places.length && places.at(-1).y + places.at(-1).tall <= height() - 1) return Math.max(0, places.findLastIndex(p => p.y * u <= y));
    let lo = 0, hi = days.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1, p = lay(days.length, mid, height(), gaps)[mid]; if ((p.y + p.tall) * u < y) lo = mid + 1; else hi = mid; }
    return lo;
  }
  const spare = () => places.length && places.at(-1).y + places.at(-1).tall < height() - 1;
  function take(i, tell = true) {
    i = Math.max(0, Math.min(days.length - 1, i));
    const was = at; at = open = i; put();
    if (tell && was !== i) choose(days[i].key);
  }
  list.addEventListener('pointermove', e => { if (spare()) return; const i = under(e.clientY - list.getBoundingClientRect().top); if (i !== open) { open = i; put(); } });
  list.addEventListener('pointerleave', () => { if (open !== at) { open = at; put(); } });
  list.addEventListener('click', e => { if (days.length) take(under(e.clientY - list.getBoundingClientRect().top)); });
  list.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const month = way => { let i = at; while (days[i + way] && days[i].month === days[at].month) i += way; return i; };
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: days.length - 1, PageDown: month(1), PageUp: month(-1) }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation(); take(to);
  });
  return { el, choose: key => { const i = days.findIndex(x => x.key === key); if (i >= 0) take(i, false); }, destroy: () => seen.disconnect() };
}
