/* Library: every book and manuscript you have. The theme draws the shelf; the line above it says which books and
   in what order, the strip below it holds the book you chose. */
import { addFrom, addingLine, howMany, takeDrops, urlLine, waitsFor } from '../adding.js';
import { besideBooks, shelfAccess } from '../library-passage.js';
import { bind, findBook, journal } from '../library-leaf.js';
import { openMenu } from '../menu.js';
import { A, defaultWork } from '../archive.js';
import { emit, on } from '../bus.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { count, pick, shelfSaid } from '../pieces.js';
import { lastLineChoice, stillReading, tellAll } from '../read.js';
import { opens } from '../mind/travel.js';
import { chapterCount, go, openLabel, openTarget, redraw, replace } from '../router.js';
import { capitals, runs } from '../script.js';
import { leaveShelf, movedOn } from '../shelf-plan.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { coming, slot } from '../themes.js';
import { partSheet } from '../loader.js';
import { scale, textZoom } from '../scale.js';

const isManuscript = w => w.id.startsWith('ms-');
const joined = parts => parts.map(x => String(x == null ? '' : x).trim()).filter(Boolean).join(' · ');

// ---------- which books, in what order ----------
const collator = new Intl.Collator();
const cmpText = (a, b) => collator.compare(a, b);
const filedCache = new WeakMap();
const filed = w => {
  const t = String(w.title || '');
  const hit = filedCache.get(w);
  if (hit && hit.t === t) return hit.s;
  const s = t.replace(/^(the|an?)\s+(?=\S)/i, '');
  filedCache.set(w, { t, s });
  return s;
}; // "The Tempest" stands under T for tempest
const byTitle = (a, b) => cmpText(filed(a), filed(b));
const letter = s => (/\p{L}/u.exec(s.normalize('NFD')) || ['–'])[0].toUpperCase();
const author = w => (isManuscript(w) ? '' : w.authorSort || w.author || '');
const last = (w, known) => (isManuscript(w) ? 2 : known ? 0 : 1); // those without an author or a year, then yours
const came = w => String(w.acquired || w.started || '');
/** When you last had it open: its place is written down as you read and write. */
const opened = w => Math.max(store.when('place.' + w.id), store.when('last.' + w.id));
/** You have not been in it, as far as anything here tells: a book can come with its progress and without a day. */
const fresh = w => !opened(w) && !w.lastOpened && !w.progress && !w.timesRead && !/read/i.test(String(w.status || '').replace('unread', ''));
function lately(w) {
  const at = opened(w), today = new Date().setHours(0, 0, 0, 0), days = Math.ceil((today - at) / 864e5);
  return fresh(w) ? 'Not opened yet' : days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'This week' : days < 31 ? 'This month' : 'Earlier';
}
const century = y => (y < 0 ? 'Before our era' : y < 500 ? 'Antiquity' : y < 1500 ? 'Middle ages' : y < 1700 ? Math.floor(y / 100) + '00s' : Math.floor(y / 20) * 20 + '');
/** name, how two compare, and the name of the group one belongs to. */
const ORDERS = {
  room: ['by shelf', (a, b) => opened(b) - opened(a) || cmpText(came(b), came(a)) || byTitle(a, b)],
  opened: ['last opened first', (a, b) => opened(b) - opened(a) || fresh(a) - fresh(b) || cmpText(came(b), came(a)) || byTitle(a, b), lately],
  acquired: ['by date added', (a, b) => cmpText(came(a), came(b)) || cmpText(String(a.addedAt || ''), String(b.addedAt || '')) || byTitle(a, b), w => came(w).slice(0, 4)],
  author: ['by author', (a, b) => last(a, author(a)) - last(b, author(b)) || cmpText(author(a), author(b)) || byTitle(a, b), w => (author(w) ? letter(author(w)) : isManuscript(w) ? 'Yours' : 'No author')],
  title: ['by title', byTitle, w => letter(filed(w))],
  year: ['by year', (a, b) => last(a, Number.isFinite(a.year)) - last(b, Number.isFinite(b.year)) || (Number.isFinite(a.year) && !isManuscript(a) ? a.year - b.year : 0) || byTitle(a, b), w => (isManuscript(w) ? 'Yours' : Number.isFinite(w.year) ? century(w.year) : 'No year')],
  marked: ['most marked first', (a, b) => (b.annotationCount || 0) - (a.annotationCount || 0) || byTitle(a, b), () => ''],
};
// Keep the years in order, joining small neighbouring periods on a sparsely filled shelf.
function eras(books) {
  const known = books.filter(w => Number.isFinite(w.year)), rest = books.slice(known.length);
  const step = known.length > 240 ? 20 : known.length > 90 ? 50 : 100;
  const groups = [], period = y => y < 500 ? 0 : y < 1500 ? 500 : y < 1700 ? 1500 : Math.floor(y / step) * step;
  for (const w of known) {
    const start = period(w.year), previous = groups.at(-1);
    if (!previous || (previous.end !== start && previous.ids.length >= 5)) groups.push({ start, ids: [] });
    groups.at(-1).end = start;
    groups.at(-1).ids.push(w.id);
  }
  if (groups.length > 1 && groups.at(-1).ids.length < 5) {
    const last = groups.pop(); groups.at(-1).ids.push(...last.ids); groups.at(-1).end = last.end;
  }
  for (const g of groups) {
    const until = g.end === 0 ? 500 : g.end === 500 ? 1500 : g.end === 1500 ? 1700 : g.end + step;
    g.name = g.start === 0 ? until === 500 ? 'Antiquity' : 'Before ' + until : g.start === 500 && until === 1500 ? 'Middle Ages' :
      until > new Date().getFullYear() + 1 ? 'Since ' + g.start : g.start % 100 === 0 && g.start + 100 === until ? g.start + 's' : g.start + '–' + (until - 1);
  }
  if (rest.length) groups.push({ name: 'No year', ids: rest.map(w => w.id) });
  return groups;
}
const everything = () => [...A.works, ...A.manuscripts];
const isReading = w => !isManuscript(w) && (w.progress || 0) < 1 && (/reading/i.test(w.status || '') || w.progress > 0);
function byShelf(books) {
  const reading = [], finished = [], waiting = [], rest = [], yours = [];
  for (const w of books) {
    if (isManuscript(w)) yours.push(w);
    else if (isReading(w)) reading.push(w);
    else if (w.progress === 1 || w.status === 'read') (finished.length < 5 ? finished : rest).push(w);
    else (waiting.length < 6 ? waiting : rest).push(w);
  }
  // On the pile a title has at most two lines. Stand the longer ones beside it.
  const long = w => (w.short || w.title || '').length > 44;
  waiting.sort((a, b) => long(a) - long(b));
  rest.sort(ORDERS.year[1]);
  return [
    ...[['Reading', reading], ['Finished', finished], ['Waiting', waiting], ['Yours', yours]]
      .filter(([, list]) => list.length).map(([name, list]) => ({ name, ids: list.map(w => w.id) })),
    ...eras(rest),
  ];
}
/** What the shelf can be narrowed to. Only what would show something is offered. */
function narrowings() {
  const all = everything();
  const named = [...new Set(A.works.flatMap(w => w.collections || []))].sort(cmpText);
  return [
    ['all', 'All books', () => true],
    ['reading', 'Being read', isReading],
    ['marked', 'Marked', w => w.annotationCount > 0],
    ['unread', 'Not opened yet', w => !isManuscript(w) && fresh(w)],
    ['mine', 'Manuscripts', isManuscript],
    ...named.map(name => ['in:' + name, name, w => (w.collections || []).includes(name)]),
  ].filter(([id, , has], i) => i === 0 || (A.works.length && all.some(has) && !all.every(has)));
}
/** Neighbours of the same group, in order: [{ name, ids }]. */
function groupsOf(list, nameOf) {
  const out = [];
  for (const w of list) { const name = nameOf(w); if (!out.length || out.at(-1).name !== name) out.push({ name, ids: [] }); out.at(-1).ids.push(w.id); }
  return out;
}

// ---------- the shelf, for a theme with none of its own ----------
function plainShelf(el, ctx) {
  const list = h('div', { class: 'plain-shelf' });
  el._update = () => list.replaceChildren(...ctx.all.map(w => h('button', {
    type: 'button', role: 'option', id: 'book-' + w.id, 'aria-selected': String(w.id === ctx.selected), class: (w.id === ctx.selected ? 'on' : '') + (ctx.matches && !ctx.matches.has(w.id) ? ' dim' : ''),
    onclick: e => (ctx.press ? ctx.press(w.id, e) : ctx.select(w.id)),
    ondblclick: () => { if (!ctx.press) ctx.open(w.id); },
    oncontextmenu: e => ctx.menu?.(w.id, e) }, w.title || w.id)));
  el._update();
  el.append(list);
}

// ---------- the book in hand ----------
/** Who a book is by, and how old and long it is. */
function linesOf(w) {
  const mine = isManuscript(w);
  const by = mine ? joined(['Your manuscript', w.kind]) : (w.author || '') + (w.translator ? ', translated by ' + w.translator : '');
  const of = mine ? joined([w.words ? count(w.words, 'word') : '', w.chapters.length ? count(w.chapters.length, 'chapter') : ''])
    : joined([w.yearLabel || w.year, chapterCount(w) > 1 ? count(chapterCount(w), 'chapter') : '', w.scanned && !w.machineReading ? 'Pictures only' : '']);
  return { by, of };
}
/** What you began without a title gets one in the Studio. */
const naming = w => (w.title === 'Untitled' ? h('a', { class: 'word', href: `#studio/${w.id}?name` }, 'Name it') : null);
/** Who it is by in parts, each of which is there as a whole or not at all where the strip is narrow: "Dante Alighieri" and ", translated by …". */
const wholes = by => by.split(/(?=, translated by )/).map(x => h('span', { class: 'lib-who' }, x));
/** The strip below the shelf: what the book is, and the way in, with one more thing to do under it. */
export function inHand(w, open, more = null) {
  const said = isManuscript(w) ? w.premise || w.synopsis : w.note, title = w.title || w.id, { by, of } = linesOf(w);
  const [word, ...at] = openLabel(w).split(', '); // the chapter you are in, where there is room for it
  return [
    h('div', { class: 'lib-book' }, h('p', { class: 'lib-by', ...runs(by, w.lang) }, wholes(by)), h('h2', { class: 'lib-title', ...capitals(title), ...runs(title, w.lang) }, title), of ? h('p', { class: 'lib-of' }, of) : null),
    said ? h('p', { class: 'lib-said mk-you', html: md(said) }) : null,
    h('div', { class: 'lib-go' }, h('button', { type: 'button', class: 'primary', 'aria-label': openLabel(w) + ' ' + title, onclick: () => open(w.id) }, word, at.length ? h('span', { class: 'lib-at' }, ', ' + at.join(', ')) : null), more),
  ];
}

/** The title in the strip on one line if it will go on one, else on two smaller ones, else smaller still. It is never cut. */
export function fitTitle(strip) {
  const title = strip.querySelector('.lib-title'), book = title?.closest('.lib-book') || title?.parentElement;
  if (!title || !book) return;
  const lines = () => title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight), inCase = strip.closest('.page').dataset.shelf === 'case' && !strip.classList.contains('lib-journal');
  for (const size of ['', 'long', 'longer', 'longest']) {
    title.className = 'lib-title ' + size;
    if (inCase ? book.scrollWidth <= book.clientWidth && book.scrollHeight <= book.clientHeight + 1 && title.offsetHeight <= strip.clientHeight : Math.round(lines()) <= (size ? 2 : 1) && book.scrollHeight <= book.clientHeight + 1) break;
  }
}

// ---------- a shelf at work ----------
const U = () => scale * textZoom(); // one unit, as the styles have it (--u)
/** Any page of books: the shelf as the theme draws it, the letters or years beside one that scrolls, one Tab stop for all of it, and its keys.
    ctx: what the theme is given, with its groups, select(id) and open(id). held(): draws the strip below for the book in hand. more(book): what is said of it by ear after its title. */
export function shelve(page, shelf, app, ctx, held, label, more) {
  const { groups } = ctx;
  const index = h('nav', { class: 'lib-index', 'aria-label': 'Go to', hidden: true });
  page.append(index);
  index.addEventListener('wheel', e => { // it stands beside the shelf, not in it: the wheel means the shelf
    if (!e.deltaY || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const dy = e.deltaY * [1, 32, shelf.clientHeight || 600][e.deltaMode || 0];
    shelf.dispatchEvent(new WheelEvent('wheel', { deltaY: dy }));
    shelf.scrollBy(0, dy);
  }, { passive: true });
  const groupById = new Map();
  groups.forEach((g, i) => { for (const id of g.ids) groupById.set(id, i); });
  const groupAt = id => groupById.get(id) ?? -1;
  const jump = i => { ctx.first = true; ctx.select(groups[(i + groups.length) % groups.length].ids[0]); ctx.first = false; };
  function showIndex(on) {
    index.hidden = !on;
    if (!on) return 0;
    Object.assign(index.style, { top: shelf.offsetTop + 'px', height: ctx.room().case + 'px' });
    const every = Math.ceil(groups.length * 19 * U() / index.clientHeight); // as many as there is room to read
    index.replaceChildren(...groups.map((g, i) => [g, i]).filter(([, i]) => i % every === 0).map(([g, i]) => h('button', { type: 'button', tabindex: '-1', 'data-from': i, ...runs(g.name), onclick: () => jump(i) }, g.name)));
    for (const b of index.children) if (b.scrollWidth > b.clientWidth) b.title = b.textContent; // cut short: the whole name
    markIndex();
    return index.offsetWidth;
  }
  function markIndex() {
    const at = groupAt(ctx.selected), marks = [...index.children], here = marks.filter(b => Number(b.dataset.from) <= at).at(-1);
    marks.forEach(b => b.classList.toggle('on', b === here));
  }

  const hold = () => { if (!index.hidden) markIndex(); held(); };
  const draw = () => { hold(); if (shelf._update) shelf._update({ ...ctx }); said.point(); }; // a copy: a theme sees by comparing that the books are others
  Object.assign(ctx, {
    // The height there is for one row of books, and for a case of several, which leaves the book in hand a single line.
    room() { const free = page.clientHeight - shelf.offsetTop; return { row: free - 164 * U(), case: Math.max(free - (ctx.bind && free >= 445 * U() ? 164 : 92) * U(), innerWidth < 560 * textZoom() ? 140 * U() : 0) }; },
    onMode(mode) { page.dataset.shelf = mode; hold(); },
    index(on) { return showIndex(on && groups.length > 2); },
  });
  const waitShelf = coming('shelf');
  if (waitShelf) {
    const theme = state.theme;
    waitShelf.then(() => { if (shelf.isConnected && state.theme === theme) { slot('shelf', shelf, ctx, plainShelf); hold(); } }, () => { if (shelf.isConnected && state.theme === theme) { plainShelf(shelf, ctx); hold(); } });
  } else {
    slot('shelf', shelf, ctx, plainShelf);
  }
  hold();

  // One Tab stop for the shelf, however many books a theme draws: arrows choose, Enter opens.
  const order = stood = groups.flatMap(g => g.ids);
  const byId = new Map(ctx.all.map(w => [w.id, w]));
  const orderAt = new Map(order.map((id, i) => [id, i]));
  const said = shelfSaid(shelf, label, () => ({ id: ctx.selected, ids: order, more: more(byId.get(ctx.selected)) }));
  const step = by => ctx.select(order[((orderAt.get(ctx.selected) ?? -1) + by + order.length) % order.length]);
  const across = by => { const id = shelf._beside && shelf._beside(ctx.selected, by); if (id) ctx.select(id); };
  app.onKey(['ArrowRight', ']'], () => step(1));
  app.onKey(['ArrowLeft', '['], () => step(-1));
  app.onKey(['ArrowDown'], () => across(1));
  app.onKey(['ArrowUp'], () => across(-1));
  app.onKey(['PageDown'], () => jump(groupAt(ctx.selected) + 1));
  app.onKey(['PageUp'], () => jump(groupAt(ctx.selected) - (ctx.selected === groups[groupAt(ctx.selected)].ids[0] ? 1 : 0)));
  app.onKey(['Home'], () => ctx.select(order[0]));
  app.onKey(['End'], () => ctx.select(order.at(-1)));
  app.onKey(['Enter'], () => ctx.enter ? ctx.enter() : ctx.open(ctx.selected));
  return { hold, draw, told: said.told, leave: () => { leaveShelf(shelf); said.stop(); } };
}
let stood = [], laid = ''; // the books as they stand on the shelf, or stood when you left it, and what they were chosen and ordered by
/** The one that stands after this one, or before it when it is the last. */
export const nextTo = id => { const at = stood.indexOf(id); return at < 0 ? null : stood[at + 1] || stood[at - 1] || null; };

/** A page that is seldom opened: its script comes when it is. Once it is here the page stands there as soon as it is drawn again,
    with its keys: asked for once more it would come a moment later, and what you pressed meanwhile would do nothing. */
const come = {};
function later(name, load, make) {
  if (come[name]) return make(come[name]);
  let place = null, gone = false;
  load().then(made => { come[name] = made; if (!gone) place = make(made); }).catch(e => { console.error(e); if (!gone) go('#library', { replace: true }); });
  return { destroy: () => { gone = true; place?.destroy?.(); }, focus: () => place?.focus?.() };
}

// Keep the shelf in view until the next page can be drawn in full. A direct
// address waits for the same code and sheet before its first paint.
const classics = r => r.arg === 'classics' || everything().every(x => x.guide);
export function prepare(r) {
  if (r.arg === 'waiting' || r.arg === 'calibre') return;
  if (classics(r)) {
    if (!come.classics) return import('./classics.js').then(m => { come.classics = m; });
  } else if (!come.details && r.arg?.split('/')[1] === 'details') {
    return Promise.all([import('./details.js'), partSheet('details')]).then(([m]) => { come.details = m; });
  }
}

let closed = null; // the book whose details you are just leaving
let unseen = null; // drawn again where you are: the chosen book, when you had moved the shelf on from it
export function mount(main, r, app) {
  tellAll();
  const page = h('div', { class: 'page library even' });
  main.append(page);
  takeDrops(page);
  if (r.arg === 'waiting') return later('waiting', () => import('./waiting.js'), m => m.mountWaiting(page, app));
  if (r.arg === 'calibre') return later('calibre', () => import('./calibre.js'), m => m.mountCalibre(page, app, { ORDERS, groupsOf, shelve, fitTitle }));
  if (classics(r)) return come.classics.mountClassics(page, app, fitTitle);
  const [about, part] = (r.arg || '').split('/');
  if (part === 'details' && A.get(about) && !isManuscript(A.get(about))) {
    const place = come.details.mountDetails(page, app, A.get(about));
    return { ...place, destroy: () => { place.destroy(); closed = about; setTimeout(() => { closed = null; }); } };
  }

  // ----- what stands on the shelf -----
  const { libraryOrder, libraryPull, laid: { shelves } } = hand.layout; // how an agent set the shelf, if one did
  const orders = Object.keys(ORDERS).filter(k => k !== 'opened' || everything().some(opened));
  const usual = everything().length > 6 || A.works.some(w => w.progress > 0 && w.progress < 1) ? 'room' : orders.find(k => k !== 'room');
  const sort = [libraryOrder, store.get('libSort', null), usual].find(k => orders.includes(k)), [, compare, groupOf] = ORDERS[sort];
  const shows = narrowings(), named = A.get(about) && about;
  let show = shows.find(s => s[0] === store.get('libShow', 'all')) || shows[0];
  if (named && !show[2](A.get(named))) { show = shows[0]; store.set('libShow', 'all'); } // you asked for this book: it is not kept from you
  const pulled = libraryPull && libraryPull.ids && libraryPull.ids.length ? new Set(libraryPull.ids) : null;
  const inPreview = document.body.classList.contains('in-preview');
  let all = everything().filter(w => (!inPreview || !w.guide) && show[2](w)).sort(compare);
  if (!all.length && inPreview) all = everything().filter(show[2]).sort(compare);
  const shelved = shelves && new Set(shelves.groups.flatMap(g => g.ids)), here = new Set(all.map(w => w.id));
  const groups = shelves
    ? [...shelves.groups.map(g => ({ name: g.name, ids: g.ids.filter(id => here.has(id)) })), { name: 'The rest', ids: all.filter(w => !shelved.has(w.id)).map(w => w.id) }].filter(g => g.ids.length)
    : pulled
    ? [{ name: libraryPull.label || 'Pulled forward', ids: all.filter(w => pulled.has(w.id)).map(w => w.id) }, { name: 'The rest', ids: all.filter(w => !pulled.has(w.id)).map(w => w.id) }].filter(g => g.ids.length)
    : sort === 'room' ? byShelf(all) : groupsOf(all, groupOf);
  const roomOrder = !shelves && !pulled && sort === 'room';
  if (shelves || roomOrder) { const byId = new Map(all.map(w => [w.id, w])); all = groups.flatMap(g => g.ids).map(id => byId.get(id)).filter(Boolean); } // every theme draws them in this order
  const first = groups[0].ids[0], since = (sort === 'opened' || roomOrder) && opened(A.get(first)) > store.when('libSel'); // you came to it another way than from here
  const restoredSel = r.restored && r.state?.selected && all.some(w => w.id === r.state.selected) ? r.state.selected : null;
  let selected = [restoredSel, named, pulled || since ? first : null, store.get('libSel', null), roomOrder ? first : defaultWork(), first].find(id => id && all.some(w => w.id === id)) || first;
  if (selected === named || selected === restoredSel || (since && selected === first)) store.set('libSel', selected); // and it stays in hand when you come back, or change the order

  // ----- the line above -----
  const unname = () => { if (state.route.arg) replace('#library'); }; // you have gone on from the book the address names
  const choose = (key, was = []) => id => { if (id === 'laid') return; unname(); store.set(key, id); was.forEach(verb => hand.userSuperseded(verb, null, { noRender: true })); redraw({ keepScroll: false }); };
  const adding = addingLine();
  // Highlights that wait for a book you do not have stand on a page of their own, offered with the other choices.
  const choices = shows.map(([id, name]) => [id, name]); // pick's third field is a typeface, not the filter predicate
  const which = n => pick('Which books', n ? [...choices, ['waiting', waitsFor()]] : choices, show[0], id => (id === 'waiting' ? app.go('#library/waiting') : choose('libShow')(id)));
  let books = which(howMany(n => { if (page.isConnected && !books.contains(document.activeElement)) { const now = which(n); books.replaceWith(now); books = now; } }));
  const web = urlLine(() => { shelf._update?.({ ...ctx }); });
  const lead = h('div', { class: 'lib-lead' },
    h('h1', null, books, ' ', pick('Order', [...(shelves ? [['laid', shelves.title]] : []), ...orders.map(id => [id, ORDERS[id][0]])], shelves ? 'laid' : sort, choose('libSort', ['library.order', 'library.group']))),
    h('div', { class: 'lib-do' }, adding.el, addFrom(web.open, { files: true })));
  lead.querySelector('h1').after(h('a', { class: 'word lib-reading', href: '#your-reading' }, 'Your reading'));
  const shelf = h('div', { class: 'shelf' }), strip = h('section', { class: 'lib-hand' });
  page.append(lead, web.el, shelf, strip);
  emit('library:strip', strip);

  // ----- the shelf -----
  const as = [show[0], sort, shelves?.title, pulled && libraryPull.label].join('|'); if (as !== laid) { leaveShelf(); laid = as; unseen = null; }
  let rules, hovered = null, preview;
  const access = () => rules ||= shelfAccess();
  const shownId = () => (hovered && A.get(hovered) ? hovered : ctx.selected);
  const aboutHref = id => '#library/' + id + '/details';
  const ctx = {
    all, groups, works: all.filter(w => !isManuscript(w)), sort, selected, unseen, matches: pulled, access, bind: (it, w, b) => bind(it, w, b, access), roomOrder,
    select(id) { if (!A.get(id)) return; clearTimeout(preview); hovered = null; if (id !== named) unname(); const other = id !== ctx.selected; ctx.selected = id; store.set('libSel', id); draw(); const w = A.get(id); if (other) told(w.title || w.id, linesOf(w).by); },
    open(id) { const to = openTarget(id); if (to) opens(document.getElementById('book-' + id), () => app.go(to)); },
    enter() { ctx.press(shownId()); },
    press(id, e) {
      clearTimeout(preview);
      if (e && (e.ctrlKey || e.metaKey || e.shiftKey)) { ctx.select(id); return; }
      if (!A.get(id)) return;
      hovered = null;
      if (id !== named) unname();
      ctx.selected = id;
      store.set('libSel', id);
      ctx.open(id);
    },
    menu(id, e) {
      const w = A.get(id);
      if (!w) return;
      e.preventDefault();
      ctx.select(id);
      const anchor = document.getElementById('book-' + id) || e.currentTarget;
      const items = [
        { label: openLabel(w), act: () => ctx.open(id) },
        ...(!isManuscript(w) ? [{ label: 'About', act: () => app.go(aboutHref(id)) }] : []),
      ];
      openMenu(anchor, items, { label: w.title || id });
    },
  };

  lead.querySelector('.lib-do').before(findBook(app, ctx, shelf));
  const sample = everything().length <= 6 && !shelves && !pulled && besideBooks(page, shelf, ctx);
  const leaf = journal();
  const aboutLink = w => isManuscript(w) ? naming(w) : h('a', { class: 'word lib-about lib-title-action', 'aria-label': 'About ' + (w.title || w.id), href: aboutHref(w.id) }, 'About');
  const readLink = w => {
    if (isManuscript(w) || everything().filter(x => !x.guide).length !== 1) return null;
    const to = openTarget(w.id);
    if (!to) return null;
    return h('a', {
      class: 'word lib-read lib-title-action',
      'aria-label': 'Read ' + (w.title || w.id),
      href: to,
      onfocus: () => clearTimeout(preview),
      onclick: e => {
        if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        e.preventDefault();
        ctx.open(w.id);
      },
    }, 'Read');
  };
  const hold = (id = shownId()) => {
    const w = A.get(id) || A.get(ctx.selected);
    if (!w) return;
    state.about = { ref: w.id, title: A.label(w.id) }; // Ask is about the book you point at or have chosen
    const at = document.activeElement, keepWord = strip.contains(at) && at.matches('.word');
    const title = w.title || w.id, { by, of } = linesOf(w), said = isManuscript(w) ? w.premise || w.synopsis : w.note;
    const read = readLink(w), about = aboutLink(w);
    const titleRun = runs(title, w.lang), byRun = runs(by, w.lang);
    const titleEl = h('h2', { class: 'lib-title', ...capitals(title), ...titleRun }, title);
    const undo = !isManuscript(w) && lastLineChoice(w) === 'read' ? h('button', {
      type: 'button', class: 'word still-reading lib-title-action', 'data-book': w.id, 'aria-label': 'Still reading ' + title,
      onfocus: () => clearTimeout(preview),
      onclick() { stillReading(w); redraw(); },
    }, 'Still reading') : null;
    const headRow = h('div', { class: 'lib-title-row', dir: titleRun.dir === 'rtl' ? 'rtl' : null }, titleEl, read, about, undo);
    const book = h('div', { class: 'lib-book' }, h('p', { class: 'lib-by', ...byRun }, wholes(by)), headRow, of ? h('p', { class: 'lib-of' }, of) : null);
    const saidEl = said ? h('p', { class: 'lib-said mk-you', html: md(said) }) : null;
    if (sample) sample.show(w);
    const { thread, draw, margin, ties } = leaf(w);
    const large = page.clientHeight - shelf.offsetTop >= 445 * U();
    strip.classList.toggle('lib-journal', large);
    if (large) book.append(thread);
    strip.replaceChildren(...[book, saidEl || large && margin, large && ties].filter(Boolean));
    fitTitle(strip);
    if (large) draw();
    if (keepWord) (undo && at.dataset.book === w.id ? undo : read && at.classList.contains('lib-read') ? read : about)?.focus({ preventScroll: true });
  };
  // Preview only after the pointer settles. Crossing other spines on the way
  // to About, or a redraw under a stationary mouse, must not change its target.
  shelf.addEventListener('pointermove', e => {
    clearTimeout(preview);
    if (e.pointerType === 'touch' || e.buttons) return;
    const opt = e.target.closest?.('[role=option][id^="book-"]');
    const id = opt?.id.slice(5);
    if (!id || id === shownId()) return;
    preview = setTimeout(() => {
      if (!opt.isConnected || !opt.matches(':hover') || !A.get(id)) return;
      hovered = id;
      hold();
    }, 150);
  });
  shelf.addEventListener('pointerleave', () => clearTimeout(preview));
  const { draw, told, leave } = shelve(page, shelf, app, ctx, () => hold(), 'Your books', w => { const { by, of } = linesOf(w); return isManuscript(w) ? joined([by, of]) : of; });
  const shelfScrollEl = () => shelf.querySelector('.st-case, .plain-shelf') || shelf;
  if (r.restored && typeof r.state?.shelfTop === 'number' && r.state.shelfTop > 0) {
    const savedTop = r.state.shelfTop;
    delete r.state.shelfTop;
    requestAnimationFrame(() => { const s = shelfScrollEl(); if (s && s.isConnected) s.scrollTop = savedTop; });
  }
  if (closed === ctx.selected) shelf.focus({ preventScroll: true }); // back from its book page, you are at the book
  const offRules = on('elsewhere', ({ changes }) => {
    if (changes?.some(c => c.kind === 'rules')) redraw();
  });
  const unhear = on('archive:named', () => hold()); // the chapter you left off at has its name now
  const size = new ResizeObserver(() => {
    if (page.isConnected && strip.classList.contains('lib-journal') !== (page.clientHeight - shelf.offsetTop >= 445 * U())) hold();
    else if (page.isConnected) fitTitle(strip);
  });
  size.observe(strip); size.observe(page); size.observe(lead);

  // ----- keys -----
  app.onKey(['e', 'E'], () => { const id = shownId(); if (!isManuscript(A.get(id))) app.go(aboutHref(id)); });
  return {
    snapshot: () => ({ state: { selected: ctx.selected, shelfTop: shelfScrollEl().scrollTop } }),
    destroy: () => { clearTimeout(preview); if (sample) sample.leave(); size.disconnect(); unseen = !shelf.dataset.mode ? ctx.unseen : movedOn(shelf, ctx.selected) ? ctx.selected : null; setTimeout(() => { unseen = null; }); adding.leave(); leave(); unhear(); offRules(); },
    focus: () => shelf,
  };
}
