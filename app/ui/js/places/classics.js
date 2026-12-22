/* The ten classics that come with Alexandria, in outline until you add them. An empty Library opens on them;
   after that they are at #library/classics, which Search finds. */
import { addingLine, chooseFiles } from '../adding.js';
import { A, api, refresh } from '../archive.js';
import { h } from '../dom.js';
import { toast } from '../pieces.js';
import { openTarget, redraw, replace } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { currentTheme, slot } from '../themes.js';

const adding = new Set(); // their names; what is being added goes on when you leave
let changed = null;       // draws the ten, while they are shown

async function add(books) {
  const wanted = books.filter(b => b.offered && !adding.has(b.name));
  wanted.forEach(b => adding.add(b.name));
  if (changed) changed();
  let failed = 0, why = '';
  for (const b of wanted) {
    try { b.workId = (await api('POST', '/api/starters/' + b.name)).work.id; b.offered = false; } catch (e) { failed++; why = e.message; adding.delete(b.name); }
    if (changed) changed();
  }
  if (failed < wanted.length) try { await refresh(); } catch (e) { toast(e.message); }
  wanted.forEach(b => adding.delete(b.name));
  if (failed) toast((wanted.length > 1 ? `${failed} not added. ` : '') + why, 6000);
  if (changed) changed();
  else if (state.route.surface === 'library') redraw();
  else if (!failed) toast(`${wanted.length} added to your books.`);
}

/** For a theme that cannot draw a book in outline: ten covers standing on a line. */
function plain(el, ctx) {
  const row = h('div', { class: 'ten' });
  el._update = () => row.replaceChildren(...ctx.all.map(b => h('button', { type: 'button', role: 'option', class: b.offered ? '' : 'here', 'aria-selected': String(b.id === ctx.selected), style: { '--tall': b.heightMm / 236 },
    onclick: () => ctx.select(b.id), ondblclick: () => ctx.open(b.id) }, h('b', null, b.short), h('span', null, b.authorSort.split(',')[0]))));
  el._update(); el.append(row);
}

export function mountClassics(page, app) {
  let books = [], ctx = null, gone = false;
  const all = h('button', { type: 'button', class: 'word', onclick: () => add(books) });
  const shelf = h('div', { class: 'shelf', role: 'listbox', 'aria-label': 'Ten classics', tabindex: '0' });
  const strip = h('section', { class: 'lib-hand lib-start', 'aria-live': 'polite' });
  const own = (name, kind) => [h('button', { type: 'button', class: kind + ' lib-import', onclick: chooseFiles }, name), h('a', { class: 'word', href: '#studio' }, 'Start writing')];
  const line = addingLine(), lead = h('div', { class: 'lib-do' }, line.el);
  page.append(h('div', { class: 'lib-lead' }, h('h1', null, 'Ten classics'), all, lead), shelf, strip);
  page.dataset.empty = '';

  const chosen = () => books.find(b => b.id === ctx.selected), here = b => b.workId && A.get(b.workId);
  const act = id => { const b = books.find(x => x.id === id); if (here(b)) { store.set('libSel', b.workId); app.go(openTarget(b.workId)); } else add([b]); };
  function draw() {
    if (gone || !ctx) return;
    for (const b of books) if (here(b)) Object.assign(b, A.get(b.workId), { id: b.id, workId: b.workId, offered: false }); // drawn as it is in your library
    // The books you add stand here beside the others for as long as you stay.
    if (A.works.length && state.route.hash === '#library') replace('#library/classics');
    const b = chosen(), left = books.filter(x => x.offered), mine = A.works.length > 0, busy = adding.has(b.name), held = document.activeElement && strip.contains(document.activeElement) && document.activeElement.className;
    all.hidden = !left.length; all.textContent = left.length < 10 ? 'Add the rest' : 'Add all'; all.disabled = left.every(x => adding.has(x.name));
    // At first your own books are the main act. Once there is a book, everything stands where it does in the Library.
    strip.classList.toggle('lib-start', !mine); if (mine && !lead.children[1]) lead.append(...own('Add books', 'word').reverse());
    strip.replaceChildren(
      h('div', { class: 'lib-book' }, h('p', { class: 'lib-by' }, b.author + (b.translator ? ', translated by ' + b.translator : '')), h('h2', { class: 'lib-title' }, b.title), h('p', { class: 'lib-of' }, b.yearLabel)),
      h('div', { class: 'lib-go' }, h('button', { type: 'button', class: (here(b) || mine ? 'primary' : 'word') + ' lib-act', disabled: busy, onclick: () => act(b.id) }, here(b) ? 'Read' : busy ? 'Adding…' : 'Add')),
      ...(mine ? [] : [h('div', { class: 'lib-own' }, own('Add your own', 'primary'))]));
    if (held) page.querySelector(held.includes('lib-act') ? '.lib-act' : '.lib-import').focus();
    shelf._update(ctx);
  }
  changed = draw;

  api('GET', '/api/starters').then(got => {
    if (gone) return;
    books = got.books.map(b => ({ ...b, id: 'classic-' + b.name, offered: !b.workId }));
    ctx = { all: books, works: books, groups: [{ name: '', ids: books.map(b => b.id) }], selected: books[0].id, still: true, bare: true, matches: null,
      select(id) { ctx.selected = id; draw(); }, open: act, room: () => { const row = page.clientHeight - shelf.offsetTop - strip.offsetHeight; return { row, case: row }; } };
    if (currentTheme().outlines) slot('shelf', shelf, ctx, plain); else plain(shelf, ctx);
    draw();
  }).catch(e => { if (!gone) toast(e.message); });

  const step = by => { if (ctx) ctx.select(books[(books.findIndex(b => b.id === ctx.selected) + by + books.length) % books.length].id); };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  app.onKey(['Enter'], () => { if (ctx) act(ctx.selected); });
  return { destroy: () => { gone = true; line.leave(); if (changed === draw) changed = null; }, focus: () => strip.querySelector('.primary') };
}
