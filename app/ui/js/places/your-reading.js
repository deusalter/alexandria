// Your reading. Nothing from this page is put in the corpus.
import { A, api } from '../archive.js';
import { h, shape } from '../dom.js';
import { nothing, toast } from '../pieces.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme } from '../themes.js';
import { readingDays, pace, sum } from '../../reading/days.js';
import { draw, pigment, turn } from '../../reading/drawing.js';

const title = id => A.get(id)?.short || A.get(id)?.title || 'A book no longer here';
const date = key => new Date(key + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const hour = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const time = seconds => {
  const m = Math.round(seconds / 60);
  return m === 0 && seconds ? 'under a minute' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '');
};
const quiet = (...s) => h('div', { class: 'yr-quiet' }, s);
const big = n => h('em', null, String(n));
const action = (s, fn, on) => h('button', { type: 'button', class: 'word', 'aria-pressed': on == null ? null : String(on), onclick: fn }, s);
const rate = p => p ? [big(p.wpm), ' words a minute', quiet(p.pph + ' pages an hour', p.printed ? '' : ' · 250 words to a page')] : [];

export function mount(main, route, ctx) {
  const page = h('div', { class: 'page even scroller yr-page' });
  main.append(page);
  let selected, year, rows, data, leaf, tab = 'Year';
  const orbit = (currentTheme().readingShape || (['legenda', 'lucubration', 'zwischenraum', 'engine'].includes(state.theme) ? 'orbit' : 'garden')) === 'orbit';
  const colour = id => {
    const i = data.books.get(id).colour;
    return { background: pigment(i, orbit), filter: turn(i) };
  };
  const describe = day => date(day.date) + ' · ' + [...day.books.keys()].map(title).join(', ') + ' · ' + time(day.seconds);
  function light(id) {
    for (const g of page.querySelectorAll('.yr-mark')) {
      g.classList.toggle('yr-dim', !!id && !data.days.get(g.dataset.date).books.has(id));
    }
  }
  const name = id => h('span', { class: 'yr-title', onpointerenter: () => light(id), onpointerleave: () => light(null) },
    h('i', { style: colour(id) }), title(id));
  function detail(day) {
    const el = h('div', { class: 'yr-detail' });
    el.append(h('div', null, h('div', { class: 'yr-date' }, date(day.date)), quiet(new Date(day.date + 'T12:00').toLocaleDateString('en', { weekday: 'long' }) + ' · ' + time(day.seconds))));
    for (const row of day.rows) {
      const where = A.get(row.chapter)?.title;
      const link = h('a', { href: '#reader/' + encodeURIComponent(row.chapter) }, name(row.book));
      el.append(h('div', null, A.get(row.book) ? link : name(row.book),
        quiet(hour(row.start), ' · ', time(row.seconds), row.kind === 'read' ? '' : row.kind === 'listen' ? ' listening' : ' with notes'),
        quiet(where ? where + ' · ' : '', row.words ? 'words ' + (row.from + 1) + '–' + row.to : '')));
    }
    return el;
  }
  function calendar(days) {
    const svg = shape('svg', { role: 'group', 'aria-label': 'Reading days' });
    const art = h('div', { class: 'yr-art' }, svg), aside = h('div', { class: 'yr-aside' });
    const stats = h('div', { class: 'yr-stats' },
      h('div', null, big(data.run), data.run === 1 ? ' day in a row' : ' days in a row', quiet('Longest · ' + data.longest)),
      h('div', null, big(Math.round((data.days.get(data.today)?.seconds || 0) / 60)), ' min today', quiet(time(data.thisWeek), ' this week · ', time(data.thisYear), ' this year')),
      h('div', null, rate(pace(rows))));
    const body = h('div', { class: 'yr-body' + (orbit ? ' yr-orbit' : '') }, art, aside);
    if (orbit) aside.append(stats); else body.prepend(stats);
    page.append(body);
    function select(day, focus) {
      selected = day;
      aside.querySelector('.yr-detail')?.remove();
      aside.append(detail(day));
      for (const g of svg.querySelectorAll('.yr-mark')) {
        const on = g.dataset.date === day.date;
        g.setAttribute('aria-pressed', String(on)); g.tabIndex = on ? 0 : -1;
        if (on && focus) g.focus();
      }
    }
    draw(svg, { days, books: data.books, orbit, night: state.light === 'night', mordant: state.theme === 'mordant', leaf, select, describe, active: selected });
    select(selected);
  }
  function books(days) {
    const list = h('div', { class: 'yr-books' });
    page.append(list);
    const dayOne = Date.parse(days[0].date), span = (Date.parse(days.at(-1).date) - dayOne) / 86400000 + 1;
    for (const b of data.books.values()) {
      const found = days.filter(d => d.books.has(b.id));
      if (!found.length) continue;
      const trace = h('div', { class: 'yr-trace' });
      list.append(h('div', { class: 'yr-row' }, h('div', null, name(b.id), quiet(time(sum(b.rows, 'seconds')))), trace));
      for (const d of found) {
        const pos = ((Date.parse(d.date) - dayOne) / 86400000 + .5) / span;
        const mark = h('button', { type: 'button', 'aria-label': describe(d), title: describe(d),
          style: { ...colour(b.id), left: pos * 100 + '%', height: Math.min(90, 20 + d.books.get(b.id) / 45) + '%' },
          onclick() { selected = d; show('Year'); } });
        trace.append(mark);
      }
    }
  }
  function speeds() {
    const list = h('div', { class: 'yr-books' });
    for (const [k, group] of [['By book', [...data.books.values()].map(b => [name(b.id), b.rows])],
      ['By hour', [...data.hours].sort((a, b) => a[0] - b[0]).map(([n, l]) => [hour(new Date(2000, 0, 1, n)), l])]]) {
      list.append(h('h2', null, k));
      for (const [label, all] of group) {
        const p = pace(all), voice = pace(all, 'listen');
        list.append(h('div', { class: 'yr-row' }, label, h('div', null, p ? rate(p) : time(sum(all, 'seconds')), voice && quiet('Listening · ' + voice.wpm + ' words a minute'))));
      }
    }
    page.append(list);
  }
  function rules() {
    const form = h('div', { class: 'yr-books' });
    const set = patch => { const next = { ...data.rules, ...patch }; store.set('reading.days', next); data = readingDays(rows, next); show(tab); };
    const opts = (label, key, values, format) => form.append(h('div', { class: 'yr-row' }, label, h('div', { class: 'yr-nav' }, values.map(x => action(format(x), () => set({ [key]: x }), data.rules[key] === x)))));
    opts('A day begins at', 'boundary', [0, 2, 4, 6], x => x ? x + ' am' : 'Midnight');
    opts('A day counts from', 'minutes', [1, 5, 10, 15, 30], x => x + ' min');
    opts('Forgive one missed day a week', 'forgive', [true, false], x => x ? 'Yes' : 'No');
    const rest = data.rules.rest;
    form.append(h('div', { class: 'yr-row' }, 'Rest on', h('div', { class: 'yr-nav' }, 'Sun Mon Tue Wed Thu Fri Sat'.split(' ').map((d, i) =>
      action(d, () => set({ rest: rest.includes(i) ? rest.filter(x => x !== i) : rest.concat(i) }), rest.includes(i))))));
    page.append(form);
  }
  function show(name) {
    tab = name;
    const days = [...data.days.values()].filter(d => d.date.startsWith(year));
    const years = [...new Set([...data.days.keys()].map(k => k.slice(0, 4)))];
    const to = i => { year = years[i]; selected = null; show(tab); };
    const at = years.indexOf(year);
    selected = days.find(d => d.date === selected?.date) || days.at(-1);
    page.replaceChildren(h('div', { class: 'yr-head' }, h('h1', null, 'Your reading'),
      h('div', { class: 'yr-nav' }, at > 0 && action('‹ ' + years[at - 1], () => to(at - 1)),
        ['Year', 'Pace', 'Books', 'Days in a row'].map(t => action(t === 'Year' ? year : t, () => show(t), t === tab)),
        at + 1 < years.length && action(years[at + 1] + ' ›', () => to(at + 1)))));
    if (tab === 'Books') books(days);
    else if (tab === 'Pace') speeds();
    else if (tab === 'Days in a row') rules();
    else calendar(days);
  }
  async function start() {
    ({ rows } = await api('GET', '/api/reading/sessions'));
    if (!rows.length) return page.append(nothing('Your reading', h('a', { class: 'word', href: '#library' }, 'Choose a book')));
    data = readingDays(rows, store.get('reading.days', {}));
    year = [...data.days.keys()].at(-1).slice(0, 4);
    if (state.theme === 'mordant') ({ leaf } = await import('../../themes/mordant/leaf.js'));
    show(tab);
  }
  start().catch(e => toast(e.message));
  ctx.onKey(['Escape'], () => ctx.back());
  return { focus() { page.querySelector('button, a')?.focus(); } };
}
