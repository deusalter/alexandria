/* Library: every book and manuscript you have. The theme draws the shelf; the line above it says which books and
   in what order, the strip below it holds the book you chose. */
import { A, agentName, api, defaultWork, refresh } from '../archive.js';
import { on } from '../bus.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { pick, toast } from '../pieces.js';
import { chapterCount, openLabel, openTarget, redraw, replace } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { slot } from '../themes.js';
import { mountClassics } from './classics.js';
import { mountDetails } from './details.js';

const isManuscript = w => w.id.startsWith('ms-');
const count = (n, one, many = one + 's') => n.toLocaleString() + ' ' + (n === 1 ? one : many);
const joined = parts => parts.map(x => String(x == null ? '' : x).trim()).filter(Boolean).join(' · ');

// ---------- which books, in what order ----------
const filed = w => String(w.title || '').replace(/^(the|an?)\s+(?=\S)/i, ''); // "The Tempest" stands under T for tempest
const byTitle = (a, b) => filed(a).localeCompare(filed(b));
const letter = s => (/\p{L}/u.exec(s.normalize('NFD')) || ['–'])[0].toUpperCase();
const author = w => (isManuscript(w) ? '' : w.authorSort || w.author || '');
const last = (w, known) => (isManuscript(w) ? 2 : known ? 0 : 1); // those without an author or a year, then yours
const came = w => String(w.acquired || w.started || '');
const century = y => (y < 0 ? 'Before our era' : y < 500 ? 'Antiquity' : y < 1500 ? 'Middle ages' : y < 1700 ? Math.floor(y / 100) + '00s' : Math.floor(y / 20) * 20 + '');
/** name, how two compare, and the name of the group one belongs to. */
const ORDERS = {
  acquired: ['as they came', (a, b) => came(a).localeCompare(came(b)) || byTitle(a, b), w => came(w).slice(0, 4)],
  author: ['by author', (a, b) => last(a, author(a)) - last(b, author(b)) || author(a).localeCompare(author(b)) || byTitle(a, b), w => (author(w) ? letter(author(w)) : isManuscript(w) ? 'Yours' : 'No author')],
  title: ['by title', byTitle, w => letter(filed(w))],
  year: ['by year', (a, b) => last(a, Number.isFinite(a.year)) - last(b, Number.isFinite(b.year)) || (Number.isFinite(a.year) && !isManuscript(a) ? a.year - b.year : 0) || byTitle(a, b), w => (isManuscript(w) ? 'Yours' : Number.isFinite(w.year) ? century(w.year) : 'No year')],
  marked: ['most marked first', (a, b) => (b.annotationCount || 0) - (a.annotationCount || 0) || byTitle(a, b), () => ''],
};
const everything = () => [...A.works, ...A.manuscripts];
/** What the shelf can be narrowed to. Only what would show something is offered. */
function narrowings() {
  const named = [...new Set(A.works.flatMap(w => w.collections || []))].sort((a, b) => a.localeCompare(b));
  return [
    ['all', 'All books', () => true],
    ['reading', 'Being read', w => /reading/i.test(w.status || '')],
    ['marked', 'Marked', w => w.annotationCount > 0],
    ['unread', 'Not opened yet', w => !isManuscript(w) && !w.lastOpened && !/read/i.test(String(w.status || '').replace('unread', ''))],
    ['mine', 'Manuscripts', isManuscript],
    ...named.map(name => ['in:' + name, name, w => (w.collections || []).includes(name)]),
  ].filter(([id, , has], i) => i === 0 || (A.works.length && everything().some(has) && !everything().every(has)));
}
/** Neighbours of the same group, in order: [{ name, ids }]. */
function groupsOf(list, nameOf) {
  const out = [];
  for (const w of list) { const name = nameOf(w); if (!out.length || out.at(-1).name !== name) out.push({ name, ids: [] }); out.at(-1).ids.push(w.id); }
  return out;
}

// ---------- adding a book ----------
let importing = false;
function setImporting(on) {
  importing = on;
  document.querySelectorAll('.lib-import').forEach(b => { b.disabled = on; b.textContent = on ? 'Adding…' : b.dataset.label; b.setAttribute('aria-busy', String(on)); });
}
const importButton = (label, cls) => h('button', { type: 'button', class: 'lib-import ' + cls, 'data-label': label, disabled: importing, onclick: chooseBook }, importing ? 'Adding…' : label);

const picker = h('input', { type: 'file', multiple: true, accept: '.epub,application/epub+zip', class: 'lib-picker', tabindex: '-1', 'aria-hidden': 'true', onchange: () => { importBooks([...picker.files]); picker.value = ''; } });
document.body.append(picker);
/** Asks for books, then adds them to the shelf. */
export const chooseBook = () => { if (!importing) picker.click(); };
async function importBooks(files) {
  if (importing || !files.length) return;
  setImporting(true);
  const added = [], failed = [];
  for (const file of files) try {
    added.push((await api('POST', '/api/import', await file.arrayBuffer(), {
      raw: true, headers: { 'Content-Type': 'application/epub+zip', 'x-filename': file.name.replace(/[^\x20-\x7e]/g, '_') },
    })).work);
  } catch (e) { failed.push([file.name, e.message]); }
  try {
    if (added.length) {
      await refresh();
      store.set('libSel', added[0].id); store.set('libShow', 'all');
      if (state.route.surface === 'library' && state.route.arg) replace('#library/' + added[0].id);
      if (['library', 'reader'].includes(state.route.surface)) redraw(); // a Reader with no book opens it
      if (state.route.surface !== 'library') toast(added.length > 1 ? `${added.length} added to your books.` : `Added “${added[0].title}”.`);
    }
  } catch (e) { toast(e.message); } finally { setImporting(false); }
  if (failed.length) toast(files.length === 1 ? failed[0][1] : `${failed.length} not added. ${failed[0][0]}: ${failed[0][1]}`, 8000);
}
/** Dropping a book anywhere on the place adds it. */
function takeDrops(page) {
  let depth = 0;
  const over = on => page.classList.toggle('is-drop-target', on);
  const files = fn => e => { if (e.dataTransfer && e.dataTransfer.types.includes('Files')) { e.preventDefault(); fn(e); } };
  page.addEventListener('dragenter', files(() => { depth++; over(true); }));
  page.addEventListener('dragover', files(e => { e.dataTransfer.dropEffect = 'copy'; over(true); }));
  page.addEventListener('dragleave', files(() => { depth = Math.max(0, depth - 1); if (!depth) over(false); }));
  page.addEventListener('drop', files(e => {
    depth = 0; over(false);
    const all = [...e.dataTransfer.files], books = all.filter(f => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
    importBooks(books.length ? books : all);
  }));
}

// ---------- the shelf, for a theme with none of its own ----------
function plainShelf(el, ctx) {
  const list = h('div', { class: 'plain-shelf' });
  el._update = () => list.replaceChildren(...ctx.all.map(w => h('button', {
    type: 'button', class: (w.id === ctx.selected ? 'on' : '') + (ctx.matches && !ctx.matches.has(w.id) ? ' dim' : ''),
    onclick: () => ctx.select(w.id), ondblclick: () => ctx.open(w.id) }, w.title || w.id)));
  el._update();
  el.append(list);
}

// ---------- the book in hand ----------
/** The strip below the shelf: what the book is, and the way in, with one more thing to do under it. */
export function inHand(w, open, more = null) {
  const mine = isManuscript(w), said = mine ? w.premise || w.synopsis : w.note, title = w.title || w.id;
  const by = mine ? joined(['Your manuscript', w.kind]) : (w.author || '') + (w.translator ? ', translated by ' + w.translator : '');
  const of = mine ? joined([w.words ? count(w.words, 'word') : '', w.chapters.length ? count(w.chapters.length, 'chapter') : ''])
    : joined([w.yearLabel || w.year, chapterCount(w) > 1 ? count(chapterCount(w), 'chapter') : '']);
  return [
    h('div', { class: 'lib-book' }, h('p', { class: 'lib-by' }, by), h('h2', { class: 'lib-title' }, title), of ? h('p', { class: 'lib-of' }, of) : null),
    said ? h('p', { class: 'lib-said mk-you', html: md(said) }) : null,
    h('div', { class: 'lib-go' }, h('button', { type: 'button', class: 'primary', onclick: () => open(w.id) }, openLabel(w)), more),
  ];
}

/** The title in the strip on one line if it will go on one, else on two smaller ones, else smaller still. It is never cut. */
export function fitTitle(strip) {
  const title = strip.querySelector('.lib-title'), book = title.parentElement, lines = () => title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight), inCase = strip.closest('.page').dataset.shelf === 'case';
  for (const size of ['', 'long', 'longer']) {
    title.className = 'lib-title ' + size;
    if (inCase ? book.scrollWidth <= book.clientWidth : Math.round(lines()) <= (size ? 2 : 1)) break;
  }
}

export function mount(main, r, app) {
  const page = h('div', { class: 'page library even' });
  main.append(page);
  takeDrops(page);
  if (r.arg === 'classics' || !everything().length) return mountClassics(page, app, chooseBook, fitTitle);
  const [about, part] = (r.arg || '').split('/');
  if (part === 'details' && A.get(about) && !isManuscript(A.get(about))) return mountDetails(page, app, A.get(about));

  // ----- what stands on the shelf -----
  const { libraryOrder, libraryPull } = hand.layout; // how an agent set the shelf, if one did
  const sort = [libraryOrder, store.get('libSort', null)].find(k => ORDERS[k]) || 'acquired', [, compare, groupOf] = ORDERS[sort];
  const shows = narrowings(), named = A.get(about) && about;
  let show = shows.find(s => s[0] === store.get('libShow', 'all')) || shows[0];
  if (named && !show[2](A.get(named))) { show = shows[0]; store.set('libShow', 'all'); } // you asked for this book: it is not kept from you
  const pulled = libraryPull && libraryPull.ids && libraryPull.ids.length ? new Set(libraryPull.ids) : null;
  const all = everything().filter(show[2]).sort(compare);
  const groups = pulled
    ? [{ name: libraryPull.label || 'Pulled forward', ids: all.filter(w => pulled.has(w.id)).map(w => w.id) }, { name: 'The rest', ids: all.filter(w => !pulled.has(w.id)).map(w => w.id) }].filter(g => g.ids.length)
    : groupsOf(all, groupOf);
  const first = groups[0].ids[0];
  let selected = [named, pulled ? first : null, store.get('libSel', null), defaultWork(), first].find(id => id && all.some(w => w.id === id)) || first;
  if (selected === named) store.set('libSel', named); // and it stays in hand when you come back, or change the order

  // ----- the line above -----
  const unname = () => { if (state.route.arg) replace('#library'); }; // you have gone on from the book the address names
  const choose = (key, was) => id => { unname(); store.set(key, id); if (was) hand.userSuperseded(was); redraw({ keepScroll: false }); };
  const lead = h('div', { class: 'lib-lead' },
    h('h1', null, pick('Which books', shows, show[0], choose('libShow')), ' ', pick('Order', Object.entries(ORDERS).map(([id, [name]]) => [id, name]), sort, choose('libSort', 'library.order'))),
    h('div', { class: 'lib-do' }, importButton('Add books', 'word')));
  const shelf = h('div', { class: 'shelf' }), strip = h('section', { class: 'lib-hand', 'aria-live': 'polite' });
  page.append(lead, shelf, strip);

  // ----- the shelf -----
  const U = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
  const ctx = {
    all, groups, works: all.filter(w => !isManuscript(w)), sort, selected, matches: pulled,
    select(id) { if (!A.get(id)) return; if (id !== named) unname(); ctx.selected = id; store.set('libSel', id); draw(); },
    open(id) { const to = openTarget(id); if (to) app.go(to); },
    // The height there is for one row of books, and for a case of several, which leaves the book in hand a single line.
    room() { const free = page.clientHeight - shelf.offsetTop; return { row: free - 164 * U(), case: free - 92 * U() }; },
    onMode(mode) { page.dataset.shelf = mode; hold(); },
    index(on) { return showIndex(on && groups.length > 2); },
  };

  // ----- the letters or years beside a shelf that scrolls -----
  const index = h('nav', { class: 'lib-index', 'aria-label': 'Go to', hidden: true });
  page.append(index);
  const groupAt = id => groups.findIndex(g => g.ids.includes(id));
  const jump = i => { ctx.first = true; ctx.select(groups[(i + groups.length) % groups.length].ids[0]); ctx.first = false; };
  function showIndex(on) {
    index.hidden = !on;
    if (!on) return 0;
    Object.assign(index.style, { top: shelf.offsetTop + 'px', height: ctx.room().case + 'px' });
    const every = Math.ceil(groups.length * 19 * U() / index.clientHeight); // as many as there is room to read
    index.replaceChildren(...groups.map((g, i) => [g, i]).filter(([, i]) => i % every === 0).map(([g, i]) => h('button', { type: 'button', tabindex: '-1', 'data-from': i, onclick: () => jump(i) }, g.name)));
    markIndex();
    return index.offsetWidth;
  }
  function markIndex() {
    const at = groupAt(ctx.selected), marks = [...index.children], here = marks.filter(b => Number(b.dataset.from) <= at).at(-1);
    marks.forEach(b => b.classList.toggle('on', b === here));
  }

  const hold = () => {
    state.about = { ref: ctx.selected, title: A.label(ctx.selected) }; // Ask is about the book in hand
    if (!index.hidden) markIndex();
    strip.replaceChildren(...inHand(A.get(ctx.selected), ctx.open, isManuscript(A.get(ctx.selected)) ? null : h('a', { class: 'word', href: `#library/${ctx.selected}/details` }, 'Details')).filter(Boolean)); fitTitle(strip);
  };
  const draw = () => { hold(); if (shelf._update) shelf._update(ctx); };
  slot('shelf', shelf, ctx, plainShelf);
  hold();

  // One Tab stop for the shelf, however many books a theme draws, and one for each button that turns it:
  // arrows choose, Enter opens.
  const PAGERS = '.luc-more, .gl-pg-btn, .hb-pg, .p-pg, .sv-edge-turn, .sv-bay-btn';
  shelf.tabIndex = 0;
  shelf.setAttribute('role', 'listbox');
  shelf.setAttribute('aria-label', 'Your books');
  const tame = () => shelf.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])').forEach(el => { if (!el.matches(PAGERS)) el.tabIndex = -1; });
  tame();
  const watch = new MutationObserver(tame);
  watch.observe(shelf, { childList: true, subtree: true });

  const unhear = on('archive:named', hold); // the chapter you left off at has its name now

  // ----- keys -----
  const order = groups.flatMap(g => g.ids);
  const step = by => ctx.select(order[(order.indexOf(ctx.selected) + by + order.length) % order.length]);
  const across = by => { const id = shelf._beside && shelf._beside(ctx.selected, by); if (id) ctx.select(id); };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  app.onKey(['ArrowDown'], () => across(1));
  app.onKey(['ArrowUp'], () => across(-1));
  app.onKey(['PageDown'], () => jump(groupAt(ctx.selected) + 1));
  app.onKey(['PageUp'], () => jump(groupAt(ctx.selected) - (ctx.selected === groups[groupAt(ctx.selected)].ids[0] ? 1 : 0)));
  app.onKey(['Home'], () => ctx.select(order[0]));
  app.onKey(['End'], () => ctx.select(order.at(-1)));
  app.onKey(['Enter'], () => ctx.open(ctx.selected));
  app.onKey(['e', 'E'], () => { if (!isManuscript(A.get(ctx.selected))) app.go(`#library/${ctx.selected}/details`); });
  return {
    destroy: () => { watch.disconnect(); unhear(); },
    focus: () => strip.querySelector('.primary'),
  };
}
