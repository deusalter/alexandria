// Your reading. Nothing from this page is put in the corpus.
import { A, api, coverOf, openBook, openChapter } from '../archive.js';
import { h, picture, shape, twin } from '../dom.js';
import { nothing, toast } from '../pieces.js';
import { state } from '../state.js';
import { hand } from '../hand.js';
import { store } from '../store.js';
import { currentTheme } from '../themes.js';
import { readingDays, pace, sum } from '../../reading/days.js';
import { draw, months } from '../../reading/drawing.js';

import { wordsAt } from '../../studio/count.js';
import { textOf } from '../../reader/set.js';

const title = id => A.get(id)?.short || A.get(id)?.title || 'A book no longer here';
const date = key => new Date(key + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const hour = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const time = seconds => {
  const m = Math.round(seconds / 60);
  return m === 0 && seconds ? 'under a minute' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '');
};
async function reached(row, el) {
  if (!A.get(row.book)) return;
  if (!A.get(row.chapter)) await openBook(row.book);
  const chapter = A.get(row.chapter);
  if (!chapter || chapter.workId !== row.book) return;
  const title = chapter.title || chapter.short || chapter.label || '';
  el.textContent = title;
  if (!row.words || row.from === row.to) return;
  let a = Math.floor(row.from / 250) + 1, b = Math.ceil(row.to / 250);
  if (row.printed) {
    if (!A.isTextLoaded(row.chapter)) await openChapter(row.chapter);
    let offset = 0;
    a = b = null;
    for (const block of A.get(row.chapter)?.blocks || []) {
      if (['image', 'pdf-page', 'table'].includes(block.kind)) continue;
      const starts = wordsAt(textOf(block)), breaks = block.pageBreaks || [];
      const at = n => breaks.findLast(x => x.offset <= starts[n].at) || block;
      const label = x => x.pageLabel || x.page;
      if (row.from >= offset && row.from < offset + starts.length) a = label(at(row.from - offset));
      if (row.to > offset && row.to <= offset + starts.length) { b = label(at(row.to - offset - 1)); break; }
      offset += starts.length;
    }
  }
  if (a && b) el.textContent = [title, a === b ? 'page ' + a : 'pages ' + a + ' to ' + b].filter(Boolean).join(', ');
}

const quiet = (...s) => h('div', { class: 'yr-quiet' }, s);
const big = n => h('em', null, String(n));
const action = (s, fn, on) => h('button', { type: 'button', class: 'word', 'aria-pressed': on == null ? null : String(on), onclick: fn }, s);
const rate = p => p ? [big(p.wpm), ' words a minute', quiet(p.pph + ' pages an hour', p.printed ? '' : ' · 250 words to a page')] : [];

export function mount(main, route, ctx) {
  const page = h('div', { class: 'page even scroller yr-page' });
  main.append(page);
  const ground = hand.hex2rgb(getComputedStyle(page).getPropertyValue('--ground'));
  const dark = hand.ratio(ground, [255, 255, 255]) > hand.ratio(ground, [0, 0, 0]);
  function colour(id) {
    const cloth = A.get(id)?.spineColor || '#80674c';
    return dark ? 'color-mix(in oklab, ' + cloth + ' 65%, var(--ground-ink))' : cloth;
  }
  let selected, year, rows, data, leaf, tab = 'Year';
  let editing = false, busy = false, trash;
  function undo() {
    return trash && action('Step back', () => change('restore', { trash }));
  }
  async function change(op, body) {
    if (busy) return;
    busy = true;
    try {
      const result = await api('POST', '/api/reading/sessions/' + op, body);
      trash = result.trash;
      if (result.incomplete) toast('Some readings could not be moved. Step back to restore the others.', 10000);
      else if (trash) toast('Moved to the trash.');
      else toast('Reading restored.');
      if (!page.isConnected) return;
      editing = false;
      await retry();
      (page.querySelector('.yr-edit button, .nothing button') || page.querySelector('.yr-nav button'))?.focus();
    } catch (e) { toast(e.message); }
    finally { busy = false; }
  }
  function editDay(day) {
    const controls = h('div', { class: 'yr-edit' });
    function toggle() {
      editing = !editing;
      selected = day;
      show(tab);
      page.querySelector('.yr-edit button')?.focus();
    }
    function confirm() {
      const cancel = action('Cancel', () => { controls.replaceWith(editDay(day)); page.querySelector('.yr-edit button')?.focus(); });
      cancel.classList.add('yr-cancel');
      controls.replaceChildren('Move all reading time to the trash?', cancel, action('Move all', () => change('remove', { all: true })));
      cancel.focus();
    }
    controls.append(action(editing ? 'Done' : 'Edit', toggle));
    if (editing) controls.append(action('Remove all reading time', confirm));
    if (trash) controls.append(undo());
    return controls;
  }
  const orbit = (currentTheme().readingShape || (['legenda', 'lucubration', 'zwischenraum', 'engine'].includes(state.theme) ? 'orbit' : 'garden')) === 'orbit';
  const named = d => new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long' }) + ' ' + date(d);
  const describe = day => named(day.date) + ' · ' + [...day.books.keys()].map(title).join(', ') + ' · ' + time(day.seconds);
  function light(id) {
    for (const g of page.querySelectorAll('.yr-mark')) {
      g.classList.toggle('yr-dim', !!id && !data.days.get(g.dataset.date).books.has(id));
    }
  }
  const name = id => h('span', { class: 'yr-title', onpointerenter: () => light(id), onpointerleave: () => light(null) },
    h('i', { style: { backgroundColor: colour(id) } }), title(id));
  function detail(day) {
    const el = h('div', { class: 'yr-detail' });
    el.append(h('div', null, h('div', { class: 'yr-date' }, date(day.date)), quiet(new Date(day.date + 'T12:00').toLocaleDateString('en', { weekday: 'long' }) + (day.rows.length > 1 ? ' · ' + time(day.seconds) : ''))));
    el.firstElementChild.append(editDay(day));
    for (const row of day.rows) {
      const where = quiet();
      reached(row, where).catch(() => {});
      const link = h('a', { href: '#reader/' + encodeURIComponent(row.chapter) }, name(row.book));
      const remove = editing && action('Remove this sitting', () => change('remove', { id: row.id }));
      if (remove) remove.setAttribute('aria-label', 'Remove this sitting · ' + title(row.book) + ' · ' + hour(row.start));
      el.append(h('div', null, A.get(row.book) ? link : name(row.book),
        quiet(hour(row.start), data.days.size === 1 && day.date === data.today && day.rows.length === 1 ? '' : ' · ' + time(row.seconds), row.kind === 'read' ? '' : row.kind === 'listen' ? ' listening' : ' with notes'),
        where, remove));
    }
    return el;
  }
  function firstSitting(day) {
    const row = day.rows[0], w = A.get(row.book);
    const minutes = Math.round(day.seconds / 60);
    const duration = minutes ? minutes + (minutes === 1 ? ' minute' : ' minutes') : 'Under a minute';
    const link = () => h('a', { href: '#reader/' + encodeURIComponent(row.chapter) }, title(row.book));
    const where = quiet();
    const face = h('div', { class: 'lib-cover' });
    face.style.setProperty('--cloth', colour(row.book));
    const plain = () => face.replaceChildren(h('div', null, h('em', null, w.title), h('small', null, w.author)));
    if (w.cover && !w.coverLost && w.binding !== 'cloth') face.append(picture(coverOf(w), { alt: '', onerror: plain }));
    else plain();
    const edge = h('div', { class: 'yr-edge' });
    const shelf = h('div', { class: 'yr-shelf' }, h('div', { class: 'yr-volume' }, face, edge));
    const info = h('div', { class: 'yr-detail' },
      h('div', { class: 'yr-sentence' }, h('span', null, duration), 'with ', link()),
      h('div', null, h('div', { class: 'yr-when' }, named(day.date), ' · ', hour(row.start)), where),
      h('div', { class: 'yr-stats' }, rate(pace(day.rows))), editDay(day));
    page.append(h('div', { class: 'yr-evening' }, shelf, info));
    reached(row, where).catch(() => {});
    openBook(w.id).then(() => {
      const texts = w.anchorTexts?.length ? w.anchorTexts.map(id => A.get(id)) : A.texts.filter(t => t.workId === w.id);
      const i = texts.findIndex(t => t?.id === row.chapter);
      if (i < 0 || !texts.every(t => Number.isFinite(t?.words))) return;
      const total = sum(texts, 'words'), before = sum(texts.slice(0, i), 'words');
      if (!total || row.to > texts[i].words || row.to <= row.from) return;
      const svg = shape('svg', { class: 'yr-cord' });
      const band = h('div', { class: 'yr-band', style: { top: (before + row.from) * 100 / total + '%',
        height: (row.to - row.from) * 100 / total + '%', background: colour(w.id) } }, svg);
      edge.append(band);
      draw(svg, { days: [day], colour, orbit, night: state.light === 'night', leaf, describe, active: day,
        ribbon: true, preview() {}, select: () => info.querySelector('a').focus() });
    }).catch(() => {});
  }
  function calendar(days) {
    if (data.days.size === 1 && selected.rows.length === 1 && A.get(selected.main) && ['mordant', 'legenda'].includes(state.theme)) return firstSitting(selected);
    const svg = shape('svg', { role: 'group', 'aria-label': 'Reading days' });
    const art = h('div', { class: 'yr-art' }, svg), aside = h('div', { class: 'yr-aside' });
    const today = data.days.get(data.today)?.seconds || 0, first = data.days.size === 1;
    const stats = h('div', { class: 'yr-stats' },
      data.run > 1 ? h('div', null, big(data.run), ' days in a row', quiet('Longest · ' + data.longest)) :
        data.longest > 1 && h('div', null, big(data.longest), ' days in a row', quiet('Longest · ' + date(data.since) + (data.today.slice(0, 4) === data.since.slice(0, 4) ? '' : ' ' + data.since.slice(0, 4)))),
      h('div', null, today ? [big(time(today)), first ? '' : ' today'] : first ? time(selected.seconds) : [big(time(data.thisWeek)), ' this week'],
        !first && quiet(today ? [time(data.thisWeek), ' this week'] : '', data.thisWeek !== data.thisYear && [today ? ' · ' : '', time(data.thisYear), ' this year'])),
      h('div', null, rate(pace(rows))));
    const body = h('div', { class: 'yr-body' + (orbit ? ' yr-orbit' : '') }, art, aside);
    if (orbit) aside.append(stats); else body.prepend(stats);
    page.append(body);
    let hovered;
    function preview(day) {
      if (editing) return;
      clearTimeout(hovered);
      hovered = setTimeout(() => showDay(day || selected, !!day && day !== selected), day ? 60 : 0);
    }
    function showDay(day, light) {
      aside.classList.toggle('yr-preview', light);
      aside.querySelector('.yr-detail')?.remove();
      aside.append(detail(day));
    }
    function select(day, focus) {
      clearTimeout(hovered);
      selected = day;
      showDay(day, false);
      for (const g of svg.querySelectorAll('.yr-mark')) {
        const on = g.dataset.date === day.date;
        g.setAttribute('aria-pressed', String(on)); g.tabIndex = on ? 0 : -1;
        if (on && focus) g.focus();
      }
    }
    draw(svg, { days, today: data.today, colour, orbit, night: state.light === 'night', leaf, preview, select, describe, time, active: selected });
    select(selected);
  }
  function books(days) {
    const list = h('div', { class: 'scroller yr-list' });
    const axis = h('div', { class: 'yr-row yr-axis' }, h('span'), h('div', { class: 'yr-trace' }, months.map(m => h('span', null, m))));
    page.append(h('div', { class: 'yr-books yr-bindings' }, list, axis));
    const first = Date.UTC(+year, 0, 1), span = Date.UTC(+year + 1, 0, 1) - first;
    for (const b of data.books.values()) {
      const found = days.filter(d => d.books.has(b.id));
      if (!found.length) continue;
      const trace = h('div', { class: 'yr-trace' });
      // The buttons are wider than a day's ink. Where they overlap, use the nearest date.
      const points = found.map(d => (Date.parse(d.date) + 43200000 - first) / span);
      function nearest(e) {
        const { left, width } = trace.getBoundingClientRect(), x = (e.clientX - left) / width;
        return points.reduce((a, v, i) => Math.abs(v - x) < Math.abs(points[a] - x) ? i : a, 0);
      }
      let over;
      function hover(mark) {
        if (over === mark) return;
        over?.classList.remove('yr-near');
        over = mark;
        over?.classList.add('yr-near');
      }
      trace.onpointermove = e => hover(e.target === trace ? null : trace.children[nearest(e)]);
      trace.onpointerleave = () => hover(null);
      const link = A.get(b.id) ? h('a', { href: '#reader/' + encodeURIComponent(b.id) }, name(b.id)) : name(b.id);
      list.append(h('div', { class: 'yr-row' }, h('div', null, link, quiet(time(found.reduce((n, d) => n + d.books.get(b.id), 0)))), trace));
      for (const [i, d] of found.entries()) {
        const pos = points[i];
        const mark = h('button', { type: 'button', 'aria-label': named(d.date) + ' · ' + title(b.id) + ' · ' + time(d.books.get(b.id)),
          class: orbit ? 'yr-stroke' : 'yr-leaf', tabindex: i === 0 ? 0 : -1,
          style: { color: colour(b.id), left: pos * 100 + '%', '--height': Math.min(90, 20 + d.books.get(b.id) / 45) + '%', '--right': pos < .5 ? 'auto' : '0' },
          onkeydown(e) {
            const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: found.length - 1 }[e.key];
            if (to == null) return;
            e.preventDefault(); e.stopPropagation();
            const next = trace.children[Math.max(0, Math.min(found.length - 1, to))];
            mark.tabIndex = -1; next.tabIndex = 0; next.focus();
          },
          onclick(e) { selected = e.detail ? found[nearest(e)] : d; show('Year'); page.querySelector('.yr-mark[tabindex="0"]').focus(); } });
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
    const focus = page.contains(document.activeElement) && document.activeElement;
    if (name !== tab) editing = false;
    tab = name;
    const years = [...new Set([...data.days.keys()].map(k => k.slice(0, 4)))];
    if (!years.includes(year)) year = years.at(-1);
    const days = [...data.days.values()].filter(d => d.date.startsWith(year));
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
    if (focus) (twin(focus) || page.querySelector('.yr-nav [aria-pressed=true]'))?.focus();
  }
  async function start() {
    ({ rows } = await api('GET', '/api/reading/sessions'));
    if (!rows.length) return page.append(nothing('Your reading', undo(), h('a', { class: 'word', href: '#library' }, 'Choose a book')));
    data = readingDays(rows, store.get('reading.days', {}));
    year ??= [...data.days.keys()].at(-1).slice(0, 4);
    if (state.theme === 'mordant') ({ leaf } = await import('../../themes/mordant/leaf.js'));
    show(tab);
  }
  function retry() {
    page.replaceChildren();
    return start().catch(e => { page.append(nothing('Your reading', action('Try again', retry), undo())); toast(e.message); });
  }
  retry();
  ctx.onKey(['Escape'], () => {
    if (!editing) return ctx.back();
    const cancel = page.querySelector('.yr-cancel');
    if (cancel) cancel.click();
    else page.querySelector('.yr-edit button')?.click();
  });
  return { focus() { page.querySelector('button, a')?.focus(); } };
}
