/* A Calibre library before anything of it is copied: its books on a shelf, as they will stand in yours. What you leave
   out is drawn in outline. #library/calibre, from "Add from" in the Library. */
import { addingLine, goOnAdding } from '../adding.js';
import { A, api } from '../archive.js';
import { h } from '../dom.js';
import { announce, count, nowhere, pick, toast } from '../pieces.js';
import { behind, back, go, openTarget, redraw } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';

const HERE = '#library/calibre', chooser = window.alexandriaDesktop?.chooseFolder; // the desktop app can show you your folders
let S = null; // { folder, busy, error, books, out, show, sort, selected, going }: stays as you left it until you ask again

/** Where your library is: where you said last, or where Calibre itself says it is. */
const known = async () => store.get('calibre.folder', '') || (await api('GET', '/api/import/calibre/where').catch(() => ({}))).folder || '';

/** From the Library: which folder, and then its books. */
export async function begin() {
  const was = await known(), folder = chooser ? await chooser(was) : was;
  if (chooser && !folder) return;
  S = { folder };
  if (chooser) look(); // in a browser you name the folder on the page
  if (state.route.hash === HERE) redraw(); else go(HERE);
}
const again = () => { if (state.route.hash === HERE) redraw(); };

async function look() {
  const mine = S; Object.assign(S, { busy: true, error: '' });
  try {
    const got = await api('POST', '/api/import/calibre/dry-run', { folder: S.folder });
    if (!got.books.length) throw new Error('There are no books in this Calibre library.');
    const often = new Map(got.tags.map(t => [t.name, t.count]));
    const books = got.books.map(b => ({
      ...(b.state === 'here' && A.get(b.workId)) || {}, id: 'calibre-' + b.id, n: b.id, state: b.state, title: b.title, author: b.author || '', authorSort: b.authorSort || b.author || '', year: b.year, yearLabel: b.year ? String(b.year) : '',
      series: b.series || '', place: b.seriesIndex, spineColor: b.spineColor, heightMm: b.heightMm, tag: [...b.tags].sort((x, y) => often.get(y) - often.get(x))[0] || '', format: b.format, formats: b.availableFormats,
      ...(b.state === 'here' ? { workId: b.workId, fresh: b.newHighlights || 0 } : { cover: b.cover ? { width: 2, height: 3, src: `/api/import/calibre/cover?folder=${encodeURIComponent(got.folder)}&id=${b.id}` } : null }),
    }));
    store.set('calibre.folder', got.folder);
    Object.assign(mine, { folder: got.folder, books, out: new Set(), show: SHOWS.find(([, , is]) => books.some(is))[0], sort: 'author', came: true });
    await Promise.race([dye(mine, 120), new Promise(on => setTimeout(on, 1500))]); // the first of them come in their colours
  } catch (e) { mine.error = e.message; }
  mine.busy = false;
  if (S === mine) again();
}

/** The books that will have a cover take the colour of their spine from it, so many now and the rest while you look. Shown at most once a second. */
async function dye(mine, most = Infinity) {
  const left = mine.books.filter(b => b.cover?.src && !b.dyed).sort(byAuthor), now = left.slice(0, most);
  for (let i = 0; i < now.length && S === mine; i += 60) {
    const some = now.slice(i, i + 60);
    try { const { colours } = await api('POST', '/api/import/calibre/colours', { folder: mine.folder, ids: some.map(b => b.n) }); for (const b of some) { b.dyed = true; if (colours[b.n]) b.spineColor = colours[b.n]; } } catch { return; } // they keep the cloth they have
    mine.dyed?.();
  }
}
const byAuthor = (a, b) => a.authorSort.localeCompare(b.authorSort);

/** Where the library is: for a browser, or when it was not there. */
function where(page, close) {
  S ||= { folder: store.get('calibre.folder', '') || '' };
  const mine = S;
  const box = h('input', { class: 'cal-where', value: mine.folder || '', placeholder: /Win/.test(navigator.userAgent) ? 'C:\\Users\\you\\Calibre Library' : /Mac/.test(navigator.userAgent) ? '/Users/you/Calibre Library' : '/home/you/Calibre Library', 'aria-label': 'Where your Calibre library is', spellcheck: 'false', autocomplete: 'off', disabled: S?.busy });
  box.addEventListener('input', () => { if (S === mine) { mine.folder = box.value; mine.typed = true; } });
  if (!box.value && !mine.typed) known().then(at => { if (S === mine && at && !box.value && !mine.typed) { box.value = at; mine.folder = at; } });
  const open = folder => { if (!folder) return box.focus(); S = { folder }; look(); redraw(); };
  page.append(h('form', { class: 'cal-ask', onsubmit: e => { e.preventDefault(); open(box.value.trim().replace(/^"|"$/g, '')); } },
    h('h1', null, 'A Calibre library'), box, S?.error ? h('p', { role: 'alert' }, S.error) : null,
    S?.busy ? h('p', { role: 'status' }, 'Looking…') : h('div', null, h('button', { type: 'button', class: 'word', onclick: close }, 'Close'), chooser ? h('button', { type: 'button', class: 'word', onclick: async () => { const at = await chooser(box.value); if (at) open(at); } }, 'Choose') : null, h('button', { type: 'submit', class: 'primary' }, 'Look inside'))));
  if (!S?.busy && nowhere()) box.focus();
  return { focus: () => box };
}

const SHOWS = [['ready', 'To bring in', b => b.state === 'ready'], ['coming', 'On their way', b => b.state === 'coming'], ['here', 'Here already', b => b.state === 'here'], ['odd', 'Cannot be read', b => !['ready', 'coming', 'here'].includes(b.state)]], odd = SHOWS[3][2];
const list = all => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);
const why = b => (b.state === 'missing' ? 'Its file is not in the Calibre library' : b.formats.length ? `Only in ${list(b.formats)}, which cannot be read here` : 'Calibre has no file of it');

/** kit: what the Library lends: { ORDERS, groupsOf, shelve, fitTitle }. */
export function mountCalibre(page, app, { ORDERS, groupsOf, shelve, fitTitle }) {
  const close = () => { const from = behind(); if (from && /^#library(\/|$)/.test(from.hash) && from.hash !== HERE) back(); else go('#library', { replace: true }); };
  if (!S?.books) return where(page, close);

  const by = ORDERS.author[1], last = key => (a, b) => !a[key] - !b[key];
  const orders = Object.fromEntries([
    ['author', ORDERS.author], ['title', ORDERS.title], ['year', ORDERS.year],
    ['series', ['by series', (a, b) => last('series')(a, b) || a.series.localeCompare(b.series) || (a.place || 0) - (b.place || 0) || by(a, b), b => b.series || 'No series']],
    ['tag', ['by tag', (a, b) => last('tag')(a, b) || a.tag.localeCompare(b.tag) || by(a, b), b => b.tag || 'No tag']],
  ].filter(([id]) => !['series', 'tag'].includes(id) || S.books.some(b => b[id])));
  const sort = orders[S.sort] ? S.sort : 'author', [, compare, groupOf] = orders[sort], shows = SHOWS.filter(([, , is]) => S.books.some(is));
  const all = () => S.books.filter(SHOWS.find(s => s[0] === S.show)[2]).sort(compare).map(b => ({ ...b, offered: b.state === 'ready' ? S.out.has(b.n) : odd(b) }));
  const standing = all(), groups = groupsOf(standing, groupOf), ready = S.books.filter(b => b.state === 'ready'), marked = S.books.filter(b => b.fresh), marks = marked.reduce((n, b) => n + b.fresh, 0), choose = key => id => { S[key] = id; redraw({ keepScroll: false }); };

  const line = addingLine(), [whole, none] = [['All', false], ['None', true]].map(([name, out]) => h('button', { type: 'button', class: 'word', onclick: () => leave(ready, out) }, name));
  const lead = h('div', { class: 'lib-lead' }, h('h1', null, pick('Which books', shows, S.show, choose('show')), ' ', pick('Order', Object.entries(orders).map(([id, [name]]) => [id, name]), sort, choose('sort'))),
    S.show === 'ready' ? h('div', { class: 'cal-all' }, whole, none) : null, h('div', { class: 'lib-do' }, line.el, h('button', { type: 'button', class: 'word', title: 'Close (Esc)', onclick: close }, 'Close')));
  const shelf = h('div', { class: 'shelf' }), strip = h('section', { class: 'lib-hand' });
  page.append(lead, shelf, strip);

  let shown = 0; S.dyed = () => { shown ||= setTimeout(() => { shown = 0; if (S?.books) { ctx.all = ctx.works = all(); draw(); } }, 1000); }; dye(S);
  const inHand = () => ctx.all.find(b => b.id === ctx.selected);
  const ctx = {
    all: standing, groups, works: standing, sort, selected: standing.some(b => b.id === S.selected) ? S.selected : standing[0].id, matches: null,
    select(id) { const other = id !== ctx.selected; ctx.selected = S.selected = id; draw(); const b = inHand(); if (other) shelved.told(b.title, b.author); },
    open(id) { const b = ctx.all.find(x => x.id === id); if (b.workId) app.go(openTarget(b.workId)); else if (b.state === 'ready') leave([b], !S.out.has(b.n)); },
  };
  /** Leaves these books out, or takes them after all. */
  function leave(books, out) {
    if (S.going) return;
    if (shelf.contains(document.activeElement) || books.length > 1) announce(`${books.length > 1 ? count(books.length, 'book') : books[0].title} ${out ? 'left out' : 'to bring in'}.`); // a button says it with its own name
    for (const b of books) S.out[out ? 'add' : 'delete'](b.n);
    ctx.all = ctx.works = all(); // another list, so that a shelf draws its books again
    draw();
  }
  async function bring() {
    const ids = [...ready.filter(b => !S.out.has(b.n)), ...marked].map(b => b.n);
    if (S.going || !ids.length) return;
    S.going = true; held();
    try {
      await api('POST', '/api/import/calibre/run', { folder: S.folder, bookIds: ids });
      S = null; goOnAdding(); store.set('libShow', 'all'); if (state.route.hash === HERE) go('#library', { replace: true });
    } catch (e) { S.going = false; toast(e.message, 6000); again(); }
  }
  function held() {
    const b = inHand(), n = ready.length - S.out.size, what = [n && count(n, 'book'), marks && count(marks, 'highlight')].filter(Boolean).join(' and '), out = S.out.has(b.n), word = (label, onclick) => h('button', { type: 'button', class: 'word', onclick }, label);
    const set = (sort === 'series' && b.series) || (sort === 'tag' && b.tag) ? groups.find(g => g.ids.includes(b.id)) : null, theirs = set && set.ids.length > 1 ? ctx.all.filter(x => set.ids.includes(x.id)) : null, gone = theirs && theirs.every(x => S.out.has(x.n));
    const at = document.activeElement, on = strip.contains(at) && [...strip.querySelectorAll('button')].indexOf(at);
    whole.setAttribute('aria-pressed', String(!S.out.size)); none.setAttribute('aria-pressed', String(!n));
    strip.replaceChildren(
      h('div', { class: 'lib-book' }, h('p', { class: 'lib-by' }, b.author), h('h2', { class: 'lib-title' }, b.title), h('p', { class: 'lib-of' }, odd(b) ? why(b) : [b.series && b.series + (b.place ? ' ' + b.place : ''), b.yearLabel, b.format, b.fresh && count(b.fresh, 'new highlight')].filter(Boolean).join(' · '))),
      h('div', { class: 'lib-go' },
        ready.length || marks ? h('button', { type: 'button', class: 'primary', 'aria-disabled': what && !S.going ? null : 'true', onclick: bring }, S.going ? 'Bringing in…' : what ? `Bring in ${what}` : 'Bring in') : null,
        h('div', { class: 'cal-words' }, theirs && b.state === 'ready' ? word((gone ? 'Bring in ' : 'Leave out ') + (sort === 'series' ? 'the series' : `all ${set.ids.length} here`), () => leave(theirs, !gone)) : null,
          b.state === 'here' ? word('Read', () => ctx.open(b.id)) : b.state === 'ready' ? word(out ? 'Bring it in' : 'Leave it out', () => leave([b], !out)) : null)));
    fitTitle(strip);
    if (on !== false) (strip.querySelectorAll('button')[on] || strip.querySelector('button'))?.focus({ preventScroll: true });
  }
  const shelved = shelve(page, shelf, app, ctx, held, 'The books in this Calibre library', b => [b.state === 'here' ? 'in your books' : b.state === 'coming' ? 'on its way' : odd(b) ? why(b) : S.out.has(b.n) ? 'left out' : '', b.series, b.yearLabel].filter(Boolean).join(', ')), draw = shelved.draw;
  app.onKey([' ', 'Delete'], () => { const b = inHand(); if (b.state === 'ready') leave([b], !S.out.has(b.n)); });
  if (S.came && nowhere()) shelf.focus({ preventScroll: true }); // you waited for them
  S.came = false;
  return { destroy: () => { clearTimeout(shown); if (S) { S.dyed = null; S.came ||= shelf.contains(document.activeElement); /* drawn again, the shelf keeps the keyboard */ } shelved.leave(); line.leave(); }, focus: () => strip.querySelector('.primary') };
}
