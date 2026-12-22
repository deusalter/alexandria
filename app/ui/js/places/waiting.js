/* Highlights from another reader that wait for their book. At the left the books they are from, in outline while you do
   not have them; at the right what you marked in the one in hand. #library/waiting, which the Library offers while any wait. */
import { addingLine, chooseFiles } from '../adding.js';
import { A, api, date, refresh } from '../archive.js';
import { h } from '../dom.js';
import { fold } from '../match.js';
import { openMenu } from '../menu.js';
import { count, toast } from '../pieces.js';
import { behind, back, go, openTarget, redraw } from '../router.js';
import { store } from '../store.js';
import { currentTheme, slot } from '../themes.js';

const FROM = { kindle: 'Kindle', kobo: 'Kobo', readwise: 'Readwise' };
const url = '/api/import/highlights/waiting';
let last = null; // what the server said last, so that the Library can offer this page at once

/** How many highlights wait: the last that is known, and told(n) once the server has said. */
export function howMany(told) {
  api('GET', url).then(got => { last = got; told(got.total); }).catch(() => {});
  return last ? last.total : 0;
}

/** Your books that this one could be, the likeliest first: those that share words of the title or the author. */
function likely(b) {
  const words = s => new Set(fold(s).split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 3)), mine = words(`${b.title} ${b.author}`);
  const like = w => [...words(`${w.title} ${w.author}`)].filter(x => mine.has(x)).length;
  return A.works.map(w => [like(w), w]).sort((x, y) => y[0] - x[0] || String(x[1].title).localeCompare(String(y[1].title))).map(x => x[1]);
}

/** For a theme that cannot draw a book in outline: their names. */
function names(el, ctx) {
  const list = h('div', { class: 'plain-shelf wait-names' });
  el._update = c => { ctx = c || ctx; list.replaceChildren(...ctx.all.map(b => h('button', { type: 'button', role: 'option', tabindex: '-1', class: b.id === ctx.selected ? 'on' : '', 'aria-selected': String(b.id === ctx.selected), onclick: () => ctx.select(b.id) }, b.title))); };
  el.append(list); el._update();
}

export function mountWaiting(page, app) {
  let books = [], ctx = null, gone = false;
  const close = () => { const from = behind(); if (from && /^#library(\/|$)/.test(from.hash) && from.hash !== '#library/waiting') back(); else go('#library', { replace: true }); };
  const line = addingLine(), shelf = h('div', { class: 'shelf', role: 'listbox', 'aria-label': 'Books your highlights wait for', tabindex: '0' });
  const head = h('header', { class: 'wait-head' }), list = h('div', { class: 'wait-list scroller' }), words = h('section', { class: 'wait-words', 'aria-live': 'polite' }, head, list);
  page.classList.add('waiting');
  page.append(h('div', { class: 'lib-lead' }, h('h1', null, 'Waiting for their book'), h('div', { class: 'lib-do' }, line.el, h('button', { type: 'button', class: 'word', title: 'Close (Esc)', onclick: close }, 'Close'))),
    h('div', { class: 'wait-body' }, shelf, words));

  const inHand = () => books.find(b => b.id === ctx.selected), here = b => b.matchedWorkId && A.get(b.matchedWorkId);

  /** The one in hand is one of yours after all. */
  async function match(b, w) {
    try {
      const { placed } = await api('POST', '/api/import/highlights/reconcile', { key: b.key, workId: w.id });
      if (placed) await refresh();
      const title = w.short || w.title;
      toast(placed ? `${count(placed, 'highlight')} placed in ${title}.` : `None of these words are in ${title}.`, 6000, placed ? { label: 'Open', run: () => app.go(openTarget(w.id)) } : null);
      if (placed < b.items.length || books.length > 1) redraw(); else { store.set('libSel', w.id); go('#library', { replace: true }); }
    } catch (e) { toast(e.message, 6000); }
  }
  async function leave(item) {
    try {
      await api('DELETE', `${url}/${encodeURIComponent(item.id)}`); await load();
      toast('Left out.', 8000, { label: 'Undo', run: () => api('POST', `${url}/${encodeURIComponent(item.id)}/restore`).then(load).catch(e => toast(e.message, 6000)) });
    } catch (e) { toast(e.message, 6000); }
  }

  function drawWords() {
    const b = inHand(), w = here(b), mine = likely(b);
    const which = mine.length ? h('button', { type: 'button', class: 'word', 'aria-haspopup': 'menu', onclick: () => openMenu(which, mine.slice(0, 12).map(x => ({ label: x.short || x.title, act: () => match(b, x) })), { within: words, label: 'It is this book of yours' }) }, w ? 'Another of yours' : 'One of yours') : null;
    head.replaceChildren(
      h('div', null, h('p', { class: 'lib-by' }, b.author || ''), h('h2', { class: 'lib-title' + (b.title.length > 44 ? ' long' : '') }, b.title),
        h('p', { class: 'lib-of' }, `${count(b.items.length, 'highlight')} from ${FROM[b.source] || b.source}` + (w ? ', not found in your edition' : ''))),
      h('div', { class: 'lib-go' }, w ? h('button', { type: 'button', class: 'primary', onclick: () => app.go(openTarget(w.id)) }, 'Read') : h('button', { type: 'button', class: 'primary lib-import', onclick: chooseFiles }, 'Add the book'), which));
    const at = list.contains(document.activeElement) ? [...list.querySelectorAll('.wait-out')].indexOf(document.activeElement) : -1;
    list.replaceChildren(...b.items.map(i => h('article', { class: 'wait-one' },
      h('p', { class: 'mk-book', dir: 'auto' }, i.quote),
      i.note ? h('p', { class: 'mk-you', dir: 'auto' }, i.note) : null,
      h('p', { class: 'wait-at' }, h('span', null, [i.location, i.date && date(i.date)].filter(Boolean).join(' · ')), h('button', { type: 'button', class: 'word wait-out', onclick: () => leave(i) }, 'Leave out')))));
    if (at >= 0) (list.querySelectorAll('.wait-out')[at] || list.querySelector('.wait-out:last-of-type') || shelf).focus({ preventScroll: true });
  }
  function draw() { drawWords(); if (shelf._update) shelf._update(ctx); }

  async function load() {
    const got = await api('GET', url); last = got;
    if (gone) return;
    if (!got.books.length) { go('#library', { replace: true }); return; }
    const was = store.get('waitSel', null);
    books = got.books.map((b, i) => ({ ...(here(b) || {}), id: 'waits-' + i, key: b.key, title: b.title || 'Without a name', short: b.title || 'Without a name', author: b.author, authorSort: b.author, source: b.source, items: b.items, matchedWorkId: b.matchedWorkId, offered: !here(b) }));
    const chosen = (books.find(b => b.key === was) || books[0]).id;
    ctx = { alone: books.length === 1, all: books, works: books, groups: [{ name: '', ids: books.map(b => b.id) }], selected: chosen, still: true, bare: true, matches: null,
      select(id) { ctx.selected = id; store.set('waitSel', inHand().key); list.scrollTop = 0; draw(); }, open: id => { const w = here(books.find(b => b.id === id)); if (w) app.go(openTarget(w.id)); else chooseFiles(); },
      room: () => ({ row: shelf.clientHeight, case: shelf.clientHeight }) };
    if (!shelf._update) { if (currentTheme().outlines) slot('shelf', shelf, ctx, names); else names(shelf, ctx); }
    draw();
  }
  load().catch(e => { if (!gone) { toast(e.message, 6000); go('#library', { replace: true }); } });

  const step = by => { if (ctx) ctx.select(books[(books.findIndex(b => b.id === ctx.selected) + by + books.length) % books.length].id); };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  app.onKey(['ArrowDown'], () => list.scrollBy({ top: 80 }));
  app.onKey(['ArrowUp'], () => list.scrollBy({ top: -80 }));
  app.onKey(['PageDown', ' '], () => list.scrollBy({ top: list.clientHeight * .9 }));
  app.onKey(['PageUp'], () => list.scrollBy({ top: -list.clientHeight * .9 }));
  app.onKey(['Enter'], () => { if (ctx) ctx.open(ctx.selected); });
  app.onKey(['Escape'], close);
  return { destroy: () => { gone = true; line.leave(); }, focus: () => head.querySelector('.primary') };
}
