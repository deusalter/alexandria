/* The edge of days: a page's earlier versions as the fore-edge of a book. One line for each, as long as the page was
   then, the newest at the top: dark at its end by what that day added, with a faint end after it where words went. It never scrolls: when there are more than fit, the far ones lie close together, and
   open where the pointer or the chosen one is. Up and Down go a version at a time, Page Up and Page Down a month. */
import { h } from './dom.js';

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const ROW = 22, BIG = 46, GAP = 10, NAME = 22, REST = 90, RAMP = [22, 22, 22, 18, 13, 8, 5]; // in units of the page; RAMP by how far a line is from the open one
/** The address of a page's earlier days, by where its file is. version: the one to open at. */
export const daysHref = (path, version = null) => '#days/' + path.split('/').map(encodeURIComponent).join('/') + (version ? `?v=${encodeURIComponent(version)}&on=${encodeURIComponent(version)}` : ''); // on: the page that had this name on that day
let edges = 0;
const two = n => String(n).padStart(2, '0');

/** Where each line stands, for `n` lines of which `open` is the open one, in a height of `room`.
    gaps(i) is the air above line i, more(i) what stands beneath it and always keeps its room.
    Gives [{ y, tall, line }]: where it begins, its whole height, and that of the line alone. */
export function lay(n, open, room, gaps = () => 0, more = () => 0) {
  const each = f => { let t = 0; for (let i = 0; i < n; i++) t += f(i); return t; };
  const full = i => (i === open ? BIG : ROW), kept = each(more), tight = each(full) + each(gaps) + kept > room;
  let line = full;
  if (tight) {
    const at = far => i => { const d = Math.abs(i - open); return d === 0 ? BIG : Math.max(RAMP[d - 1] || 0, far); };
    let lo = 0, hi = ROW;
    for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (each(at(mid)) + kept > room) hi = mid; else lo = mid; }
    line = at(lo);
  }
  let y = 0;
  return Array.from({ length: n }, (_, i) => { if (!tight) y += gaps(i); const is = { y, line: line(i), tall: line(i) + more(i) }; y += is.tall; return is; });
}

/** items: [{ key, at, words, name? }], newest first; at: a moment, or a day alone; name: one the person gave it, which stands under its line. chosen: a key.
    choose(key) is called when you choose another: at once, and while a key is held when it rests. now: how many words the page has today, or null.
    Gives { el, at(), choose(key), set(items, now), beneath(el or null), destroy }. What lies beneath the chosen day goes when you choose another.
    Its colours are the ground's; on a leaf set --eg-ink and --eg-soft on anything around it. */
export function edge(items, { chosen = null, choose = () => {}, now = null, label = 'Earlier days', plain = false } = {}) {
  const own = 'eg-' + ++edges + '-'; // two edges may stand in one window
  let days = [], rows = [], names = [], at = 0, open = 0, places = [], most = 1, called = 0, timer = null;
  const dayOf = x => `${x.d.getFullYear()}-${x.d.getMonth()}-${x.d.getDate()}`;
  /** A line from nothing to all its words. before: how many there were the time before, or null. */
  function line(words = 0, before = null) {
    const part = n => 100 * n / most + '%', by = before === null || plain ? 0 : words - before; // plain: the lines are not lengths of one page, so none adds to another
    return h('div', { class: 'eg-line' }, h('i', { style: `width:${part(words)}` }, by > 0 ? h('u', { style: `width:${words ? 100 * by / words : 0}%` }) : null), by < 0 ? h('s', { style: `width:${part(-by)}` }) : null);
  }
  const list = h('div', { class: 'eg-list', role: 'listbox', tabindex: '0', 'aria-label': label }), top = h('div', { class: 'eg-now' }), below = h('div', { class: 'eg-beneath', hidden: true });
  const probe = h('i', { class: 'eg-unit' }), unit = () => probe.offsetWidth / 100 || 1;
  const el = h('div', { class: 'edge' }, top, list, below, probe);
  function fill(given, today) {
    days = given.map(x => { const d = new Date(x.at.length === 10 ? x.at + 'T12:00' : x.at); return { ...x, d, month: d.getFullYear() * 12 + d.getMonth() }; });
    most = Math.max(1, today || 0, ...days.map(x => x.words || 0));
    rows = days.map((x, i) => {
      const again = i && dayOf(days[i - 1]) === dayOf(x), time = two(x.d.getHours()) + ':' + two(x.d.getMinutes());
      return h('div', { class: 'eg-row' + (again ? ' again' : ''), role: 'option', id: own + i, 'aria-selected': 'false',
        'aria-label': `${x.d.getDate()} ${MONTHS[x.d.getMonth()]} ${x.d.getFullYear()}${x.at.length === 10 ? '' : ', ' + time}${x.name ? ', ' + x.name : ''}` },
      h('b', null, x.d.getDate()), line(x.words, days[i + 1]?.words ?? null), x.name ? h('span', { class: 'eg-name' }, x.name) : null);
    });
    names = days.map((x, i) => (!i || days[i - 1].month !== x.month ? h('span', { class: 'eg-month', 'aria-hidden': 'true' }) : null));
    list.replaceChildren(...rows, ...names.filter(Boolean));
    top.hidden = today === null;
    top.replaceChildren(h('b', null, 'Now'), line(today || 0, days[0]?.words ?? null));
  }

  let u = 1, room = 0, low = 0, said = new Set(); // low: how much lies beneath the chosen day; said: the lines whose name always stands
  const LEAST = BIG + 2 * RAMP.reduce((a, b) => a + b); // the open line and those that open around it
  const gaps = i => (i && days[i - 1].month !== days[i].month ? GAP : 0);
  const height = () => room / u, spot = mid => lay(days.length, mid, height(), gaps, i => (i === at ? low : 0) + (days[i].name && (i === mid || said.has(i)) ? NAME : 0));
  function put() {
    if (!room || !days.length) return;
    const spared = height() - 4 - days.reduce((t, x, i) => t + (i === open ? BIG : ROW) + gaps(i) + (x.name ? NAME : 0), 0);
    below.style.maxHeight = Math.max(80, Math.min(height() * .45, height() - LEAST)) * u + 'px'; below.style.setProperty('--spared', Math.max(0, spared) * u + 'px'); // all that the lines leave free (css/desk.css)
    low = below.hidden ? 0 : below.offsetHeight / u;
    const whole = days.reduce((t, x, i) => t + (i === open ? BIG : ROW) + gaps(i) + (x.name ? NAME : 0), low) <= height(); // room for all there is
    const many = whole ? days.length : Math.floor(Math.max(0, Math.min(height() / 2, height() - LEAST - low - NAME)) / NAME);
    said = new Set(days.flatMap((x, i) => (x.name ? [i] : [])).slice(0, many));
    places = spot(open);
    let slot = -9;
    rows.forEach((r, i) => {
      const { y, tall, line: high } = places[i], mid = (y + high / 2) * u, close = high < 14, named = days[i].name && (i === open || said.has(i));
      const hide = close && mid - slot < 2 && i !== open && !named; // lines that would lie on each other are drawn as one
      if (!hide) slot = mid;
      // only what has changed is written: there may be a thousand lines, and they are gone through quickly (mind/graph-days.js)
      const css = `top:${y * u}px;height:${(tall - (i === at ? low : 0)) * u}px;grid-template-rows:${high * u}px`;
      if (r.laid !== css) r.style.cssText = r.laid = css;
      const is = r.className.replace(/ (close|gone|open|named)\b/g, '') + (hide ? ' gone' : close ? ' close' : '') + (i === open ? ' open' : '') + (named ? ' named' : '');
      if (r.className !== is) r.className = is;
      if ((r.ariaSelected === 'true') !== (i === at)) r.setAttribute('aria-selected', String(i === at));
    });
    if (low) below.style.top = list.offsetTop + (places[at].y + places[at].tall - low) * u + 'px';
    // A name for each month where there is room for it: the open one first, then where a year begins, then from the top.
    const taken = [], put1 = i => {
      const y = Math.max(8, Math.min(height() - 8, places[i].y + (i === open ? BIG : Math.min(places[i].line, ROW)) / 2)), s = names[i], year = days[i].d.getFullYear();
      if (taken.some(t => Math.abs(t - y) < 17)) { if (!s.hidden) s.hidden = true; return; }
      taken.push(y); if (s.hidden) s.hidden = false; if (s.at !== y * u) s.style.top = (s.at = y * u) + 'px';
      const says = begins(i) ? String(year) : MONTHS[days[i].d.getMonth()].slice(0, 3); if (s.textContent !== says) { s.textContent = says; s.classList.toggle('year', begins(i)); }
    };
    const begins = i => (i > 0 && days[i - 1].d.getFullYear() !== days[i].d.getFullYear()) || (i === 0 && days[i].d.getFullYear() !== new Date().getFullYear());
    const all = names.map((s, i) => (s ? i : -1)).filter(i => i >= 0), mine = all.filter(i => i <= open).pop();
    [...new Set([mine, ...all.filter(begins), ...all])].forEach(i => i !== undefined && put1(i));
    list.setAttribute('aria-activedescendant', own + at);
  }
  const measure = () => { const k = unit(), l = below.hidden ? 0 : below.offsetHeight / k; if (list.clientHeight === room && k === u && Math.abs(l - low) < .5) return; u = k; room = list.clientHeight; put(); };
  const seen = new ResizeObserver(measure);
  seen.observe(list); seen.observe(below);

  /** The line that would stand under this height, were it the open one. */
  function under(y) {
    if (spare()) return Math.max(0, places.findLastIndex(p => p.y * u <= y));
    let lo = 0, hi = days.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1, p = spot(mid)[mid]; if ((p.y + p.tall) * u < y) lo = mid + 1; else hi = mid; }
    return lo;
  }
  const spare = () => places.length && places.at(-1).y + places.at(-1).tall < height() - 1;
  const beneath = what => { if (!what && below.contains(document.activeElement)) list.focus({ preventScroll: true }); below.replaceChildren(...(what ? [what] : [])); below.hidden = !what; put(); };
  function tell(held = false) {
    clearTimeout(timer);
    const since = held ? 0 : performance.now() - called, say = () => { called = performance.now(); if (days[at]) choose(days[at].key); };
    called = performance.now();
    if (since > REST) say(); else timer = setTimeout(say, REST);
  }
  function take(i, aloud = true, held = false) {
    i = Math.max(0, Math.min(days.length - 1, i));
    const was = at; at = open = i;
    if (was === i) return put();
    beneath(null);
    if (aloud) tell(held); else clearTimeout(timer);
  }
  function set(given, today = null) {
    const key = days[at]?.key, i = given.findIndex(x => x.key === key), there = given.length - 1;
    fill(given, today);
    at = open = i >= 0 ? i : Math.max(0, Math.min(at, there));
    if (i < 0) { beneath(null); if (there >= 0) tell(); } else put();
  }
  list.addEventListener('pointermove', e => { if (spare()) return; const i = under(e.clientY - list.getBoundingClientRect().top); if (i !== open) { open = i; put(); } });
  list.addEventListener('pointerleave', () => { if (open !== at) { open = at; put(); } });
  list.addEventListener('click', e => { if (days.length) take(under(e.clientY - list.getBoundingClientRect().top)); });
  list.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || !days.length) return;
    const inner = e.key === 'Enter' && below.querySelector('a[href], :is(button, input, select, textarea):not(:disabled), [tabindex="0"]');
    const month = way => { let i = at; while (days[i + way] && days[i].month === days[at].month) i += way; return i; };
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: days.length - 1, PageDown: month(1), PageUp: month(-1) }[e.key];
    if (to === undefined && !inner) return;
    e.preventDefault(); e.stopPropagation();
    if (inner) inner.focus(); else take(to, true, e.repeat);
  });
  below.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); list.focus({ preventScroll: true }); } });
  fill(items, now);
  at = open = Math.max(0, days.findIndex(x => x.key === chosen));
  return { el, set, beneath, at: () => days[at]?.key ?? null, choose: key => { const i = days.findIndex(x => x.key === key); if (i >= 0) take(i, false); }, destroy: () => { seen.disconnect(); clearTimeout(timer); } };
}
