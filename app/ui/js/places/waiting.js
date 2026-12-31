/* Highlights from another reader that wait for their book, and marks of yours that lost their place when a book was read in
   again. At the left the books they are from, in outline while you do not have them; at the right what you marked in the one in hand. #library/waiting, which the Library offers while any wait. */
import { addingLine, chooseFiles, howMany, lost, waitsFor } from '../adding.js';
import { A, api, canOpen, date, known, putNote, refresh } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { chapterNameAt } from '../found-headings.js';
import { inSight, putBack } from '../in-sight.js';
import { fold } from '../match.js';
import { openMenu } from '../menu.js';
import { count, toast } from '../pieces.js';
import { behind, back, go, openTarget } from '../router.js';
import { store } from '../store.js';
import { coming, currentTheme, slot } from '../themes.js';

const FROM = { kindle: 'Kindle', kobo: 'Kobo', readwise: 'Readwise', koreader: 'KOReader', 'apple-books': 'Apple Books', 'moon-reader': 'Moon+ Reader', hypothesis: 'Hypothesis', calibre: 'Calibre' };
const url = '/api/import/highlights/waiting';

/** How many words of title and author two books share. */
const words = b => new Set(fold(`${b.title} ${b.author}`).split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 3));
const like = (a, b) => { const theirs = words(a); return [...words(b)].filter(x => theirs.has(x)).length; };
const called = w => String(w.short || w.title);
/** Your books, for a menu: those this one could be, a line, and all the others by name. */
function likely(b) {
  const all = A.works.filter(w => !w.guide).map(w => [like(w, b), w]).sort((x, y) => called(x[1]).localeCompare(called(y[1]), undefined, { numeric: true }));
  const near = all.filter(([n]) => n).sort((x, y) => y[0] - x[0]).slice(0, 12), rest = all.filter(x => !near.includes(x)), books = of => of.map(([, w]) => w);
  return [...books(near), ...(near.length && rest.length ? [null] : []), ...books(rest)];
}

/** For a theme that cannot draw a book in outline: their names. */
function names(el, ctx) {
  const list = h('div', { class: 'plain-shelf wait-names' });
  el._update = c => { ctx = c || ctx; list.replaceChildren(...ctx.all.map(b => h('button', { type: 'button', role: 'option', tabindex: '-1', class: b.id === ctx.selected ? 'on' : '', 'aria-selected': String(b.id === ctx.selected), onclick: () => ctx.select(b.id) }, b.title))); };
  el.append(list); el._update();
}

/** Marks of yours that lost their place, as books that wait. */
function lostBooks() {
  const books = new Map();
  for (const a of lost()) {
    const w = A.get(a.workId), t = known(a.textId); if (!books.has(w.id)) books.set(w.id, { key: 'yours:' + w.id, title: w.title, author: w.author, source: 'yours', matchedWorkId: w.id, items: [] });
    const chName = chapterNameAt(w, { textId: a.textId, block: a.target }, t);
    books.get(w.id).items.push({ id: a.id, quote: a.quote, note: a.note, date: a.date, location: [chName, a.waits === 'twice' && 'stands twice now'].filter(Boolean).join(' · '), was: canOpen(a.textId) ? `#reader/${a.textId}?at=${a.target}` : null });
  }
  return [...books.values()];
}

export function mountWaiting(page, app) {
  let books = [], ctx = null, gone = false, looking = null; const order = [];
  const close = () => { const from = behind(); if (from && /^#library(\/|$)/.test(from.hash) && from.hash !== '#library/waiting') back(); else go('#library', { replace: true }); };
  const line = addingLine(), shelf = h('div', { class: 'shelf', role: 'listbox', 'aria-label': 'Books your highlights wait for', tabindex: '0' });
  const head = h('header', { class: 'wait-head' }), list = h('div', { class: 'wait-list scroller' }), words = h('section', { class: 'wait-words', 'aria-live': 'polite' }, head, list);
  page.classList.add('waiting'); const title = h('h1', null, waitsFor());
  page.append(h('div', { class: 'lib-lead' }, title, h('div', { class: 'lib-do' }, line.el, h('button', { type: 'button', class: 'word', title: 'Close (Esc)', onclick: close }, 'Close'))),
    h('div', { class: 'wait-body' }, shelf, words));

  const inHand = () => books.find(b => b.id === ctx.selected), here = b => { const w = b.matchedWorkId && A.get(b.matchedWorkId); return w && (b.source === 'yours' || like(w, b)) ? w : null; };

  /** The one in hand is one of yours after all. */
  async function match(b, w) {
    if (looking) return;
    looking = b.key; drawWords();
    try {
      const { placed } = await api('POST', '/api/import/highlights/reconcile', { key: b.key, workId: w.id });
      looking = null; if (placed) await refresh();
      const title = w.short || w.title;
      toast(placed ? `${count(placed, 'highlight')} placed in ${title}.` : `None of these words are in ${title}.`, 6000, placed ? { label: 'Open', run: () => app.go(openTarget(w.id)) } : null);
      if (gone) return;
      if (placed && books.length === 1 && placed === b.items.length) { store.set('libSel', w.id); go('#library', { replace: true }); } else await load();
    } catch (e) { looking = null; toast(e.message, 6000); if (!gone) draw(); }
  }
  async function leave(item) {
    const yours = inHand().source === 'yours', at = (yours ? '/api/annotations' : url) + '/' + encodeURIComponent(item.id);
    try {
      const { trash } = await api('DELETE', at), bring = () => api('POST', at + '/restore', yours ? { trash } : undefined).then(({ annotation }) => yours && putNote(annotation.id, annotation));
      if (yours) putNote(item.id, null); await load();
      toast('Left out.', 8000, { label: 'Undo', run: () => bring().then(() => (gone ? go('#library/waiting') : load())).catch(e => toast(e.message, 6000)) });
    } catch (e) { toast(e.message, 6000); }
  }

  function drawWords() {
    const b = inHand(), w = here(b), busy = looking === b.key, held = head.contains(document.activeElement) && document.activeElement.className;
    const yours = b.source === 'yours', which = !yours && A.works.some(x => !x.guide) ? h('button', { type: 'button', class: 'word', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-disabled': busy ? 'true' : null, onclick: () => looking || openMenu(which, likely(b).map(x => x && { label: called(x), act: () => match(b, x) }), { within: words, label: 'Match a book' }) }, busy ? 'Looking…' : w ? 'Match another book' : 'Match a book') : null;
    head.replaceChildren(
      h('div', null, h('p', { class: 'lib-by' }, b.author || ''), h('h2', { class: 'lib-title' + (b.title.length > 44 ? ' long' : '') }, b.title),
        h('p', { class: 'lib-of' }, yours ? `${count(b.items.length, 'mark')} without ${b.items.length === 1 ? 'its' : 'their'} place` : `${count(b.items.length, 'highlight')} from ${FROM[b.source] || b.source}` + (w ? ', not found in your edition' : ''))),
      h('div', { class: 'lib-go' }, w ? h('button', { type: 'button', class: 'primary', onclick: () => app.go(openTarget(w.id)) }, 'Read') : h('button', { type: 'button', class: 'primary lib-import', onclick: chooseFiles }, 'Add the book'), which));
    if (held) [...head.querySelectorAll('button')].find(x => x.className === held)?.focus({ preventScroll: true });
    // What was put back stands where it stood.
    for (const i of b.items) if (!order.includes(i.id)) order.push(i.id);
    const items = [...b.items].sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
    const at = list.contains(document.activeElement) ? [...list.querySelectorAll('.wait-out')].indexOf(document.activeElement) : -1;
    const stood = inSight(list);
    list.replaceChildren(...items.map(i => h('article', { class: 'wait-one', 'data-id': i.id },
      h('p', { class: 'mk-book', dir: 'auto' }, i.quote),
      i.note ? h('p', { class: 'mk-you', dir: 'auto' }, i.note) : null,
      h('p', { class: 'wait-at' }, h('span', null, [i.location, i.date && date(i.date)].filter(Boolean).join(' · ')), i.was ? h('a', { class: 'word wait-was', href: i.was }, 'Where it was') : null, h('button', { type: 'button', class: 'word wait-out', onclick: () => leave(i) }, 'Leave out')))));
    putBack(list, stood);
    if (at >= 0) (list.querySelectorAll('.wait-out')[at] || list.querySelector('.wait-one:last-child .wait-out') || shelf).focus({ preventScroll: true });
  }
  function draw() { drawWords(); if (shelf._update) shelf._update(ctx); }

  async function load() {
    const got = await api('GET', url), all = [...lostBooks(), ...got.books]; howMany.last = got.total + lost().length; title.textContent = waitsFor();
    if (gone) return;
    if (!all.length) { go('#library', { replace: true }); return; }
    const was = store.get('waitSel', null);
    books = all.map((b, i) => ({ ...(here(b) || {}), workId: here(b)?.id, id: 'waits-' + i, key: b.key, title: b.title || 'Without a name', short: b.title || 'Without a name', author: b.author, authorSort: b.author, source: b.source, items: b.items, matchedWorkId: b.matchedWorkId, offered: !here(b) }));
    const chosen = (books.find(b => b.key === was) || books[0]).id;
    ctx = { alone: books.length === 1, all: books, works: books, groups: [{ name: '', ids: books.map(b => b.id) }], selected: chosen, still: true, bare: true, matches: null,
      select(id) { ctx.selected = id; store.set('waitSel', inHand().key); list.scrollTop = 0; draw(); }, open: id => { const w = here(books.find(b => b.id === id)); if (w) app.go(openTarget(w.id)); else chooseFiles(); },
      room: () => ({ row: shelf.clientHeight, case: shelf.clientHeight }) };
    if (!shelf._update) {
      const wait = currentTheme().outlines && coming('shelf');
      if (wait) { await wait.catch(() => {}); if (gone) return; }
      if (currentTheme().outlines) slot('shelf', shelf, ctx, names); else names(shelf, ctx);
    }
    draw();
  }
  load().catch(e => { if (!gone) { toast(e.message, 6000); go('#library', { replace: true }); } });
  const unhear = on('highlights:wait', () => load().catch(e => { if (!gone) toast(e.message, 6000); })); // let go of on this very page

  const step = by => { if (ctx) ctx.select(books[(books.findIndex(b => b.id === ctx.selected) + by + books.length) % books.length].id); };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  app.onKey(['ArrowDown'], () => list.scrollBy({ top: 80 }));
  app.onKey(['ArrowUp'], () => list.scrollBy({ top: -80 }));
  app.onKey(['PageDown', ' '], () => list.scrollBy({ top: list.clientHeight * .9 }));
  app.onKey(['PageUp'], () => list.scrollBy({ top: -list.clientHeight * .9 }));
  app.onKey(['Enter'], () => { if (ctx) ctx.open(ctx.selected); });
  return { destroy: () => { gone = true; unhear(); line.leave(); }, focus: () => head.querySelector('.primary') };
}
