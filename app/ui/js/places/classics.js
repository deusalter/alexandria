/* The guide and the ten classics that come with Alexandria, in outline until you add them. An empty Library opens on them;
   after that they are at #library/classics, which Search finds. */
import { toBringBack } from '../../desk/backup.js';
import { addFrom, addingLine, addingTen, bring, chooseFiles, howMany, urlLine } from '../adding.js';
import { A, api, refresh } from '../archive.js';
import { bind } from '../library-leaf.js';
import { emit, on } from '../bus.js';
import { h, pageOne } from '../dom.js';
import { openGuide } from '../guide.js';
import { menuOpen } from '../menu.js';
import { announce, shelfSaid, toast } from '../pieces.js';
import { openTarget, redraw, replace } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { coming, currentTheme, slot } from '../themes.js';
import { textZoom } from '../scale.js';
import { applyPendingPharosMark } from '../pharos/mark.js';

const yours = () => A.works.some(w => !w.guide); // the guide is not one you brought
const adding = new Map(); // name → the press that asked for it; what is being added goes on when you leave
const added = new Map();  // name → the book it became, for a page drawn while they were being added
const COMING = 'ten.coming'; // remembered: the names of those you asked for that have not come yet
const inLine = new Map(); // name → title, of those the line above the shelf counts
const count = () => addingTen([...inLine.values()], stop);
/** The one that is being read still comes; the others are not asked for, now or at the next start. */
function stop() {
  const names = [...inLine.keys()];
  names.slice(1).forEach(name => adding.delete(name)); inLine.clear(); store.change(COMING, old => old.filter(name => !names.includes(name)));
  count(); if (changed) changed();
}
let last = null;          // the one you chose last: still chosen when the page is drawn again
let changed = null;       // draws the ten, while they are shown
let tenProg = { running: false, done: 0, total: 0, titles: [], missed: 0 };
const tenWatchers = new Set();
const notifyTen = () => { for (const fn of tenWatchers) try { fn({ ...tenProg }); } catch {} };
export const getTenProgress = () => ({ ...tenProg });
export const onTenProgress = (fn) => { tenWatchers.add(fn); return () => tenWatchers.delete(fn); };

/** Said, unless the button you pressed says it: its name is what is happening to the book. */
const tell = (books, words) => { const at = document.activeElement; if (books.length > 1 || !at?.matches('.lib-act') || !at.ariaLabel.endsWith(books[0].title)) announce(words); };

/** counted: whether the line above the shelf counts them. One that you add says so itself, on its button. */
async function add(books, counted = books.length > 1, meta = null) {
  const press = {}, its = b => adding.get(b.name) === press; // one that was stopped and asked for again is the later one's
  const wanted = books.filter(b => !b.workId && !adding.has(b.name)), what = wanted.length > 1 ? `${wanted.length} books` : wanted[0]?.title;
  if (!wanted.length) return;
  const baseDone = meta?.baseDone ?? 0;
  const total = meta?.total ?? (baseDone + wanted.length);
  const allTitles = meta?.allTitles ?? books.map(b => b.short || b.title).filter(Boolean);
  wanted.forEach(b => { adding.set(b.name, press); if (counted) inLine.set(b.name, b.title); });
  if (counted) {
    tenProg = { running: true, done: baseDone, total, titles: allTitles, missed: 0 };
    notifyTen();
  }
  const queued = store.change(COMING, old => [...new Set([...old, ...wanted.map(b => b.name)])]);
  count(); if (changed) changed();
  tell(wanted, `Adding ${what}.`);
  await queued; // persisted before the first book finishes so closing the window mid-way resumes the rest
  const came = [], missed = [], some = list => (list.length === 1 ? list[0].title : list.length); let why = '';
  for (const b of wanted) {
    if (!its(b) || !store.get(COMING, []).includes(b.name)) continue; // stopped, here or in another window
    try {
      added.set(b.name, (await api('POST', '/api/starters/' + b.name)).work.id);
      came.push(b);
      if (b.name === 'moby-dick') await applyPendingPharosMark(added.get('moby-dick') || null).catch(() => {});
      if (counted) {
        tenProg = { running: true, done: baseDone + came.length, total, titles: allTitles, missed: missed.length };
        notifyTen();
      }
      if (!changed && state.route.surface === 'library') {
        await refresh().catch(() => {});
        drawShelf();
      }
    } catch (e) {
      why = e.message;
      if (!e.status) { missed.push(...wanted.slice(wanted.indexOf(b)).filter(its)); break; } // nobody answered: the archive is closing, and the rest comes when it is open again
      missed.push(b); adding.delete(b.name);
    }
    inLine.delete(b.name); const told = store.change(COMING, old => old.filter(name => name !== b.name));
    count(); if (changed) changed();
    await told; // it brings what was stopped in another window
  }
  if (came.length) try {
    await refresh();
    const moby = came.find(b => b.name === 'moby-dick');
    if (moby) await applyPendingPharosMark(added.get('moby-dick') || null).catch(() => {});
  } catch (e) { toast(e.message); }
  wanted.filter(its).forEach(b => { adding.delete(b.name); inLine.delete(b.name); }); count();
  if (counted) {
    tenProg = { running: adding.size > 0, done: baseDone + came.length, total, titles: allTitles, missed: missed.length };
    notifyTen();
  }
  if (came.length && !missed.length) {
    emit('import:kept');
    if (meta?.onComplete) meta.onComplete();
  }
  if (missed.length) toast((counted ? `${some(missed)} not added. ` : '') + why, 6000);
  if (changed) { changed(); if (came.length && !missed.length) tell(wanted, `${came.length === wanted.length ? what : came.length === 1 ? '1 book' : came.length + ' books'} added to your books.`); }
  else if (state.route.surface === 'library') { drawShelf(); if (came.length && !missed.length) announce(`${some(came)} added to your books.`); }
  else if (came.length && !missed.length) toast(`${some(came)} added to your books.`);
}
/** Brings in the ten classics outside any single page so leaving Setup never cuts the import short. */
export async function bringTheTen({ onComplete } = {}) {
  const res = await api('GET', '/api/starters');
  const books = Array.isArray(res?.books) ? res.books : [];
  const wanted = books.filter(b => !b.workId && !adding.has(b.name));
  const already = books.filter(b => b.workId).length;
  const allTitles = books.map(b => b.short || b.title).filter(Boolean);
  const mobyExisting = books.find(b => b.name === 'moby-dick')?.workId || null;
  if (!wanted.length) {
    if (adding.size > 0) return getTenProgress();
    if (mobyExisting) await applyPendingPharosMark(mobyExisting).catch(() => {});
    tenProg = { running: false, done: books.length, total: books.length, titles: allTitles, missed: 0 };
    notifyTen();
    emit('import:kept');
    if (onComplete) onComplete();
    return getTenProgress();
  }
  await add(wanted, true, { baseDone: already, total: books.length, allTitles, onComplete });
  return getTenProgress();
}
/** The shelf with those that came, when no menu hangs over it. You may be writing there, too. */
const drawShelf = () => { if (menuOpen()) setTimeout(drawShelf, 300); else if (!changed && state.route.surface === 'library') redraw({ waits: true }); };
/** Those that had not come when the window closed come now. */
export async function goOnWithTheTen() {
  const names = store.get(COMING, []);
  if (!names.length) return;
  try {
    const { books } = await api('GET', '/api/starters'), left = books.filter(b => names.includes(b.name) && !b.workId);
    const already = books.filter(b => b.workId).length;
    const allTitles = books.map(b => b.short || b.title).filter(Boolean);
    await store.change(COMING, old => old.filter(name => left.some(b => b.name === name)));
    await add(left, true, { baseDone: already, total: books.length, allTitles });
  } catch { /* they are asked for again at the next start */ }
}

/** For a theme that cannot draw a book in outline: ten covers standing on a line. */
function plain(el, ctx) {
  const row = h('div', { class: 'ten' });
  el._update = c => { ctx = c; const held = row.contains(document.activeElement); row.replaceChildren(...ctx.all.map(b => h('button', { type: 'button', role: 'option', id: 'book-' + b.id, 'aria-label': `${b.title}, ${b.author}`, tabindex: '-1', class: b.offered ? '' : 'here', 'aria-selected': String(b.id === ctx.selected), style: { '--tall': b.heightMm / 236 },
    onclick: () => ctx.select(b.id), ondblclick: () => ctx.open(b.id) }, h('b', null, b.short), h('span', null, b.authorSort.split(',')[0])))); if (held) el.focus({ preventScroll: true }); };
  el._update(ctx); el.append(row);
}

/** fitTitle(strip): sets the title there as large as it can be. */
export function mountClassics(page, app, fitTitle) {
  let sure = null, asking = false; // sure: the archive's books, as they were when the list of the ten was asked for
  let books = [], guide = [], ctx = null, gone = false, drawn = '', hand = '', mine = false; // guide: that one book, or none
  const all = h('button', { type: 'button', class: 'word', hidden: true, onclick: () => add(books) });
  const shelf = h('div', { class: 'shelf' });
  const strip = h('section', { class: 'lib-hand lib-start' });
  const own = (name, kind) => [h('button', { type: 'button', class: kind + ' lib-import', onclick: chooseFiles }, name), h('a', { class: 'word', href: '#studio' }, 'Start writing')];
  // On a computer where nothing is yet, what you had elsewhere can be brought back.
  const restore = () => h('a', { class: 'word lib-back', href: '#settings/backup', onclick: toBringBack }, 'Bring back a backup');
  const wait = h('button', { type: 'button', class: 'word', hidden: true, onclick: () => app.go('#library/waiting') }, 'Waiting for their book'); howMany(n => { wait.hidden = !n; });
  const web = urlLine(() => queueMicrotask(() => draw())), line = addingLine(), lead = h('div', { class: 'lib-do' }, line.el, addFrom(web.open, { ten: true }));
  page.append(h('div', { class: 'lib-lead' }, h('h1', null, 'Ten classics'), all, wait, lead), web.el, shelf, strip);
  page.dataset.empty = '';

  const shown = () => [...guide, ...books], chosen = () => shown().find(b => b.id === ctx.selected), here = b => b.workId && A.get(b.workId);
  const act = id => { const b = shown().find(x => x.id === id); if (guide.includes(b)) openGuide(); else if (here(b)) { store.set('libSel', b.workId); app.go(openTarget(b.workId)); } else add([b]); };
  function draw() {
    if (gone || !ctx) return;
    for (const b of books) { b.workId = b.workId || added.get(b.name) || null; b.offered = !b.workId; }
    for (const b of books) if (here(b)) Object.assign(b, A.get(b.workId), { id: b.id, workId: b.workId, offered: false }); // drawn as it is in your library
    // A book of your own takes you to your shelf, whether this page hears of it first or what adds it does. Those of the ten stand here beside the others for as long as you stay.
    const { arg, hash } = state.route, other = arg !== 'classics' && A.works.find(w => !w.guide && !books.some(b => b.workId === w.id)), came = other && !adding.size; // while one of the ten is being added, it may be that one
    if (!other) { if (yours() && hash === '#library') replace('#library/classics'); }
    else if (came && sure !== A.works) follow(); // it may be one of the ten, come since they were asked for
    else if (came) { bring(arg ? null : other.id); if (gone) return; } // not yet, while a menu is open or you write an address
    const b = chosen(), left = books.filter(x => x.offered), busy = adding.has(b.name), at = document.activeElement, held = strip.contains(at) && (at.classList.contains('lib-act') ? 'act' : at.textContent);
    const pressed = at === all; all.hidden = !left.length; all.textContent = left.length < 10 ? 'Add the rest' : 'Add all'; all.setAttribute('aria-disabled', left.every(x => adding.has(x.name))); if (pressed && all.hidden) shelf.focus({ preventScroll: true });
    // At first your own books are the main act. Once there is a book, everything stands where it does in the Library, but it does not move while a menu hangs there.
    mine = yours() && (mine || !came && !menuOpen());
    strip.classList.toggle('lib-start', !mine);
    if (mine && !lead.children[2]) {
      const from = lead.querySelector('.lib-from'), focused = from === document.activeElement;
      const add = addFrom(web.open, { ten: true, files: true });
      if (from) from.replaceWith(h('a', { class: 'word', href: '#studio' }, 'Start writing'), add);
      else lead.append(h('a', { class: 'word', href: '#studio' }, 'Start writing'), add);
      if (focused) add.focus({ preventScroll: true });
    }
    const inHand = JSON.stringify([b.id, b.title, b.author, b.translator, b.yearLabel, !!here(b), busy, mine]), same = inHand === hand; hand = inHand; // drawn again only when it says something else, or its button is said twice
    if (!same) strip.replaceChildren(
      h('div', { class: 'lib-book' }, h('p', { class: 'lib-by' }, b.author + (b.translator ? ', translated by ' + b.translator : '')), h('h2', { class: 'lib-title' }, b.title), h('p', { class: 'lib-of' }, b.yearLabel)),
      h('div', { class: 'lib-go' }, h('button', { type: 'button', class: ((here(b) && !guide.includes(b)) || mine ? 'primary' : 'word') + ' lib-act', 'aria-disabled': busy ? 'true' : null, 'aria-label': (here(b) || guide.includes(b) ? 'Read ' : busy ? 'Adding ' : 'Add ') + b.title, onclick: () => act(b.id) }, here(b) || guide.includes(b) ? 'Read' : busy ? 'Adding…' : 'Add')),
      ...(mine ? [] : [h('div', { class: 'lib-own' }, own('Add your own', 'primary'), restore())]));
    fitTitle(strip);
    if (held && !same) (held === 'act' ? page.querySelector('.lib-act') : [...page.querySelectorAll('.lib-do > *, .lib-own > *')].find(x => x.textContent === held) || page.querySelector('.lib-import')).focus();
    const now = books.map(b => (b.offered ? 0 : here(b) ? 2 : 1)).join(''); if (now !== drawn) { drawn = now; ctx = { ...ctx, all: shown(), works: shown() }; } // another list, so that a shelf draws its books again
    shelf._update(ctx);
    said.point();
  }
  changed = draw;
  // The press that closed the menu is let finish first: drawn again under it, what you press would not hear it.
  const pressed = () => { if (!gone) pageOne(':active') ? setTimeout(pressed, 100) : draw(); }, shut = on('menu:shut', () => setTimeout(pressed));
  const said = shelfSaid(shelf, 'Ten classics', () => ({ id: ctx?.selected, ids: shown().map(b => b.id), more: ctx && [chosen().yearLabel, here(chosen()) ? 'in your books' : ''].filter(Boolean).join(', ') }));

  // What came to the archive meanwhile is drawn on the page that is here, so that the focus stays where it is.
  const learn = (got, works) => { sure = works; for (const b of got.books) if (b.workId) added.set(b.name, b.workId); else if (!adding.has(b.name)) added.delete(b.name); }; // removed since
  function follow() {
    if (!ctx || adding.size || asking) return;
    const works = A.works; asking = true;
    api('GET', '/api/starters').then(got => { asking = false; if (gone) return; if (works !== A.works) { follow(); return; } learn(got, works); books.forEach(b => { b.workId = null; }); draw(); }, () => { asking = false; });
  }
  const before = A.works;
  api('GET', '/api/starters').then(got => {
    if (gone) return;
    learn(got, before);
    books = got.books.map(b => ({ ...b, id: 'classic-' + b.name, offered: !b.workId }));
    guide = !document.body.classList.contains('in-preview') && got.guide ? [{ ...got.guide, id: 'classic-guide', offered: !got.guide.workId }] : []; // it is added when you first read it
    const list = shown();
    ctx = { all: list, works: list, groups: [{ name: '', ids: list.map(b => b.id) }], selected: (list.find(b => b.id === 'classic-' + state.route.query?.get('book')) || list.find(b => b.id === last) || list[0]).id, still: true, bare: true, matches: null,
      select(id) { const other = id !== ctx.selected; ctx.selected = last = id; if (other && state.route.query?.has('book')) replace('#library/classics'); /* Back comes to this one, and not to the one Search had opened */ draw(); if (other) said.told(chosen().title, chosen().author); }, open: act, room: () => { if (page.clientHeight - shelf.offsetTop < 400 * textZoom()) page.dataset.shelf = 'case'; else delete page.dataset.shelf; const row = Math.max(page.clientHeight - shelf.offsetTop - strip.offsetHeight, innerWidth < 560 * textZoom() ? 140 * textZoom() : 0); return { row, case: row }; } };
    ctx.bind = bind;
    const mountShelf = () => {
      if (gone) return;
      if (currentTheme().outlines) {
        const wait = coming('shelf');
        if (wait) {
          const theme = state.theme;
          wait.then(() => { if (!gone && state.theme === theme) mountShelf(); }, () => { if (!gone && state.theme === theme) { plain(shelf, ctx); draw(); } });
          return;
        }
        slot('shelf', shelf, ctx, plain);
      } else plain(shelf, ctx);
      draw();
    };
    mountShelf();
  }).catch(e => { if (!gone) toast(e.message); });

  const step = by => { if (!ctx) return; const list = shown(); ctx.select(list[(list.findIndex(b => b.id === ctx.selected) + by + list.length) % list.length].id); };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  const across = by => { const id = ctx && shelf._beside && shelf._beside(ctx.selected, by); if (id) ctx.select(id); };
  app.onKey(['ArrowDown'], () => across(1));
  app.onKey(['ArrowUp'], () => across(-1));
  app.onKey(['Home'], () => { if (ctx) ctx.select(shown()[0].id); });
  app.onKey(['End'], () => { if (ctx) ctx.select(books.at(-1).id); });
  app.onKey(['Enter'], () => { if (ctx) act(ctx.selected); });
  return { follow, destroy: () => { gone = true; shut(); line.leave(); said.stop(); if (changed === draw) changed = null; }, focus: () => strip.querySelector('.primary') };
}
