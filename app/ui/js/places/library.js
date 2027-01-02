/* Library: every book and manuscript you have. The theme draws the shelf; the line above it says which books and
   in what order; pressing a book shows its details beside the shelf, and pressing it again opens it. */
import { addFrom, addingLine, howMany, takeDrops, urlLine, waitsFor } from '../adding.js';
import { shelfAccess } from '../library-passage.js';
import { bind, findBook } from '../library-leaf.js';
import { openMenu } from '../menu.js';
import { A, defaultWork, known } from '../archive.js';
import { emit, on } from '../bus.js';
import { h, md } from '../dom.js';
import { hand } from '../hand.js';
import { announce, count, pick, shelfSaid } from '../pieces.js';
import { tellAll } from '../read.js';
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
    type: 'button', role: 'option', id: 'book-' + w.id, 'aria-selected': String(w.id === ctx.selected), 'data-cursor': w.id === (ctx.selected || ctx.cursor) ? 'true' : null, class: (w.id === ctx.selected ? 'on' : '') + (ctx.matches && !ctx.matches.has(w.id) ? ' dim' : ''),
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
export function shelve(page, shelf, app, ctx, held, label, more, { indexHost = page, noStrip = false, hasFlap = false } = {}) {
  const { groups } = ctx;
  const hasWordGroups = groups.some(g => [...(g.name || '')].length > 2);
  const index = h('nav', { class: 'lib-index', 'aria-label': 'Go to', hidden: true });
  indexHost.append(index);
  index.addEventListener('wheel', e => { // it stands beside the shelf, not in it: the wheel means the shelf
    if (!e.deltaY || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const dy = e.deltaY * [1, 32, shelf.clientHeight || 600][e.deltaMode || 0];
    shelf.dispatchEvent(new WheelEvent('wheel', { deltaY: dy }));
    shelf.scrollBy(0, dy);
  }, { passive: true });
  const groupById = new Map();
  groups.forEach((g, i) => { for (const id of g.ids) groupById.set(id, i); });
  const groupAt = id => groupById.get(id) ?? -1;
  const activeId = () => ctx.selected || ctx.cursor || groups[0]?.ids[0] || null;
  const jump = i => { const id = groups[(i + groups.length) % groups.length].ids[0]; if (shelf.dataset.scrolls === 'true') ctx.unlockFlap?.(); ctx.first = true; if (ctx.moveCursor) ctx.moveCursor(id); else ctx.select(id); ctx.first = false; };
  function showIndex(on) {
    index.hidden = !on;
    if (!on) return 0;
    Object.assign(index.style, { top: shelf.offsetTop + 'px', height: ctx.room().case + 'px' });
    const every = Math.ceil(groups.length * 19 * U() / Math.max(1, index.clientHeight)); // as many as there is room to read
    index.replaceChildren(...groups.map((g, i) => [g, i]).filter(([, i]) => i % every === 0).map(([g, i]) => h('button', { type: 'button', tabindex: '-1', 'data-from': i, ...runs(g.name), onclick: () => jump(i) }, g.name)));
    for (const b of index.children) if (b.scrollWidth > b.clientWidth) b.title = b.textContent; // cut short: the whole name
    markIndex();
    return index.offsetWidth;
  }
  function markIndex() {
    const at = groupAt(activeId()), marks = [...index.children], here = marks.filter(b => Number(b.dataset.from) <= at).at(-1);
    marks.forEach(b => b.classList.toggle('on', b === here));
  }

  const syncCursor = () => {
    const cur = ctx.cursor || ctx.selected;
    shelf.classList.toggle('has-selected', Boolean(ctx.selected));
    shelf.classList.toggle('has-cursor', Boolean(cur));
    for (const opt of shelf.querySelectorAll('[role=option][data-cursor]')) {
      if (opt.id !== 'book-' + cur) opt.removeAttribute('data-cursor');
    }
    if (cur) {
      const el = document.getElementById('book-' + cur);
      if (el) el.dataset.cursor = 'true';
    }
  };
  const hold = () => { if (!index.hidden) markIndex(); held(); syncCursor(); };
  const draw = () => { hold(); if (shelf._update) shelf._update({ ...ctx }); syncCursor(); said.point(); }; // a copy: a theme sees by comparing that the books are others
  Object.assign(ctx, {
    // The height there is for one row of books, and for a case of several. Without a bottom strip, the shelf uses its full host height.
    room() {
      if (noStrip) {
        const h = Math.max(shelf.clientHeight || (page.clientHeight - shelf.offsetTop), innerWidth < 560 * textZoom() ? 140 * U() : 0);
        return { row: h, case: h };
      }
      const free = page.clientHeight - shelf.offsetTop;
      return { row: free - 164 * U(), case: Math.max(free - (ctx.bind && free >= 445 * U() ? 164 : 92) * U(), innerWidth < 560 * textZoom() ? 140 * U() : 0) };
    },
    onMode(mode) { page.dataset.shelf = mode; hold(); },
    index(on) { return showIndex(on && groups.length > 2 && !(hasFlap && ctx.selected && hasWordGroups)); },
  });
  const waitShelf = coming('shelf');
  if (waitShelf) {
    const theme = state.theme;
    waitShelf.then(() => { if (shelf.isConnected && state.theme === theme) { slot('shelf', shelf, ctx, plainShelf); hold(); } }, () => { if (shelf.isConnected && state.theme === theme) { plainShelf(shelf, ctx); hold(); } });
  } else {
    slot('shelf', shelf, ctx, plainShelf);
  }
  hold();

  // One Tab stop for the shelf, however many books a theme draws: arrows move, Enter shows then opens.
  const order = stood = groups.flatMap(g => g.ids);
  const byId = new Map(ctx.all.map(w => [w.id, w]));
  const orderAt = new Map(order.map((id, i) => [id, i]));
  const said = shelfSaid(shelf, label, () => {
    const id = activeId(), w = byId.get(id);
    return { id, ids: order, more: w ? more(w) : '' };
  });
  // The first arrow after you come takes the keyboard to the shelf; one pressed in a panel or on a button leaves it there.
  const focusShelf = () => {
    const at = document.activeElement;
    if (shelf.isConnected && (!at || at === document.body || at.id === 'main')) shelf.focus({ preventScroll: true });
  };
  const keyNav = fn => () => { focusShelf(); fn(); };
  const move = id => { if (!id) return; if (ctx.moveCursor) ctx.moveCursor(id); else ctx.select(id); };
  const step = by => {
    const cur = activeId();
    const idx = orderAt.get(cur);
    const nextIdx = idx == null ? (by > 0 ? 0 : order.length - 1) : (idx + by + order.length) % order.length;
    move(order[nextIdx]);
  };
  const across = by => { const id = shelf._beside && shelf._beside(activeId(), by); if (id) move(id); };
  app.onKey(['ArrowRight', ']'], keyNav(() => step(1)));
  app.onKey(['ArrowLeft', '['], keyNav(() => step(-1)));
  app.onKey(['ArrowDown'], keyNav(() => across(1)));
  app.onKey(['ArrowUp'], keyNav(() => across(-1)));
  app.onKey(['PageDown'], keyNav(() => jump(groupAt(activeId()) + 1)));
  app.onKey(['PageUp'], keyNav(() => { const cur = activeId(), gi = groupAt(cur); jump(gi - (gi >= 0 && cur === groups[gi].ids[0] ? 1 : 0)); }));
  app.onKey(['Home'], keyNav(() => { if (shelf.dataset.scrolls === 'true') ctx.unlockFlap?.(); move(order[0]); }));
  app.onKey(['End'], keyNav(() => { if (shelf.dataset.scrolls === 'true') ctx.unlockFlap?.(); move(order.at(-1)); }));
  app.onKey(['Enter'], () => ctx.enter ? ctx.enter() : ctx.open(activeId()));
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
let flapLoad = null;
const loadFlap = () => (come.flap
  ? Promise.resolve(come.flap)
  : (flapLoad ||= import('../library-details.js').then(m => (come.flap = m)).catch(e => { flapLoad = null; throw e; })));
const classics = r => r.arg === 'classics' || everything().every(x => x.guide);
export function prepare(r) {
  if (r.arg === 'waiting' || r.arg === 'calibre') return;
  if (classics(r)) {
    if (!come.classics) return import('./classics.js').then(m => { come.classics = m; });
  } else if (!come.details && r.arg?.split('/')[1] === 'details') {
    return Promise.all([import('./details.js'), partSheet('details')]).then(([m]) => { come.details = m; });
  } else if (!come.flap && r.arg && !r.arg.includes('/') && A.get(r.arg)) {
    return loadFlap();
  }
}

let closed = null; // the book whose details you are just leaving
let unseen = null; // drawn again where you are: the chosen book, when you had moved the shelf on from it
let keepChosenOnRedraw = undefined; // preserves chosen state across Library redraws (sort/filter/theme)
let keepCursorOnRedraw = undefined; // preserves cursor across Library redraws (archive refresh/sort/filter)
let keepFlapLockOnRedraw = null; // preserves flap column/row lock across background Library redraws
let keepPreFlapOnRedraw = null; // preserves pre-flap scroll position across background Library redraws
let keepStillPressOnRedraw = null; // preserves still-hand second press across background Library redraws
let keepPanLeftOnRedraw = null; // preserves horizontal shelf pan across background Library redraws
let keepScrollTopOnRedraw = null; // preserves vertical shelf scroll across background Library redraws
let focusFlapOpenOnRedraw = false;

on('library:choose', id => {
  keepChosenOnRedraw = id;
  keepCursorOnRedraw = id;
  keepFlapLockOnRedraw = null;
  keepPreFlapOnRedraw = null;
  keepStillPressOnRedraw = null;
  keepPanLeftOnRedraw = null;
  keepScrollTopOnRedraw = null;
});
on('route', () => {
  if (state.route?.surface !== 'library') {
    keepChosenOnRedraw = undefined;
    keepCursorOnRedraw = undefined;
    keepFlapLockOnRedraw = null;
    keepPreFlapOnRedraw = null;
    keepStillPressOnRedraw = null;
    keepPanLeftOnRedraw = null;
    keepScrollTopOnRedraw = null;
    focusFlapOpenOnRedraw = false;
  }
});

function bookFromPrevRoute() {
  const prev = state.prevRoute;
  if (!prev || !prev.arg) return null;
  if (prev.surface === 'reader') {
    const obj = known(prev.arg);
    const workId = obj ? (obj.workId || obj.id) : prev.arg;
    return workId && A.get(workId) ? workId : null;
  }
  if (prev.surface === 'studio') {
    const msId = String(prev.arg).split('/')[0];
    return msId && A.get(msId) ? msId : null;
  }
  return null;
}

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
    const place = come.details.mountDetails(page, app, A.get(about), r);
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
  const cameFromId = bookFromPrevRoute();
  const cameFromBook = cameFromId && all.some(w => w.id === cameFromId) ? cameFromId : null;
  const closedBook = closed && all.some(w => w.id === closed) ? closed : null;
  const keptCursor = keepCursorOnRedraw && all.some(w => w.id === keepCursorOnRedraw) ? keepCursorOnRedraw : null;
  const cursorInit = [restoredSel, named, closedBook, keptCursor, cameFromBook, pulled || since ? first : null, store.get('libSel', null), roomOrder ? first : defaultWork(), first].find(id => id && all.some(w => w.id === id)) || first;
  // Returning from a book, opening #library/<id>, or redrawing while a book is open keeps that book chosen.
  // A fresh visit to #library starts with nothing chosen so the first press on any book pulls up its details.
  let initialChosen = null;
  if (named && all.some(w => w.id === named)) {
    initialChosen = named;
  } else if (keepChosenOnRedraw !== undefined) {
    initialChosen = keepChosenOnRedraw && all.some(w => w.id === keepChosenOnRedraw) ? keepChosenOnRedraw : null;
  } else if (closedBook) {
    initialChosen = closedBook;
  } else if (cameFromBook) {
    initialChosen = cameFromBook;
  } else if (r.restored && r.state && 'chosen' in r.state) {
    initialChosen = r.state.chosen && all.some(w => w.id === r.state.chosen) ? r.state.chosen : null;
  }
  keepChosenOnRedraw = undefined;
  keepCursorOnRedraw = undefined;
  const restoredFlapLock = keepFlapLockOnRedraw;
  const restoredPreFlap = keepPreFlapOnRedraw;
  const restoredStillPress = keepStillPressOnRedraw;
  const restoredPanLeft = keepPanLeftOnRedraw;
  const restoredScrollTop = keepScrollTopOnRedraw;
  keepFlapLockOnRedraw = null;
  keepPreFlapOnRedraw = null;
  keepStillPressOnRedraw = null;
  keepPanLeftOnRedraw = null;
  keepScrollTopOnRedraw = null;
  if (initialChosen) store.set('libSel', initialChosen);

  // ----- the line above -----
  const unname = () => { if (state.route.arg) replace('#library'); }; // you have gone on from the book the address names
  const choose = (key, was = []) => id => { if (id === 'laid') return; unname(); store.set(key, id); keepChosenOnRedraw = ctx.selected; keepFlapLockOnRedraw = null; keepPreFlapOnRedraw = null; keepStillPressOnRedraw = null; keepPanLeftOnRedraw = null; keepScrollTopOnRedraw = null; ctx.flapLock = null; preFlap = null; clearStillPress(); was.forEach(verb => hand.userSuperseded(verb, null, { noRender: true })); redraw({ keepScroll: false }); };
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

  const shelf = h('div', { class: 'shelf' });
  const shelfPane = h('div', { class: 'lib-shelf-pane' }, shelf);
  const flapEl = h('aside', { class: 'lib-flap', 'aria-label': 'Book details', hidden: true });
  const body = h('div', { class: 'lib-body' + (initialChosen && come.flap ? ' has-flap' : '') }, shelfPane, flapEl);
  page.append(lead, web.el, body);
  emit('library:strip', body);

  // ----- the shelf -----
  const as = [show[0], sort, shelves?.title, pulled && libraryPull.label].join('|');
  const sameShelf = as === laid;
  if (!sameShelf) { leaveShelf(); laid = as; unseen = null; }
  let rules;
  const STILL_TOL = 8;
  let stillPress = null; // keeps second press opening the shown book while the pointer stays still, however long after
  let preFlap = sameShelf && initialChosen && restoredPreFlap ? restoredPreFlap : null; // { id, scrollTop } remembered when opening the flap from closed state so closing restores the shelf
  const stillPatch = h('div', {
    class: 'lib-still-patch',
    'aria-hidden': 'true',
    hidden: true,
    oncontextmenu: e => {
      if (!stillPress) return;
      const id = stillPress.id;
      clearStillPress();
      ctx.menu(id, e);
    },
  });
  page.append(stillPatch);
  const clearStillPress = () => {
    stillPress = null;
    stillPatch.hidden = true;
  };
  const syncStillPatch = () => {
    if (!stillPress || ctx.selected !== stillPress.id) {
      stillPatch.hidden = true;
      return;
    }
    const bookEl = document.getElementById('book-' + stillPress.id);
    if (bookEl && bookEl.isConnected) {
      const r = bookEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0
        && stillPress.x >= r.left && stillPress.x <= r.right
        && stillPress.y >= r.top && stillPress.y <= r.bottom) {
        stillPatch.hidden = true;
        return;
      }
    }
    stillPatch.style.left = Math.round(stillPress.x) + 'px';
    stillPatch.style.top = Math.round(stillPress.y) + 'px';
    stillPatch.hidden = false;
  };
  const panLeft = () => (shelf.querySelector('.shelf-pan')?.scrollLeft ?? shelf.scrollLeft) || 0;
  const resetPan = () => { const pan = shelf.querySelector('.shelf-pan'); if (pan?.scrollLeft) pan.scrollLeft = 0; if (shelf.scrollLeft) shelf.scrollLeft = 0; };
  const armStillPress = (id, x, y) => {
    stillPress = { id, x, y, scrollTop: shelf.scrollTop, scrollLeft: panLeft() };
  };
  const hasRestoredFlap = Boolean(sameShelf && initialChosen && restoredFlapLock?.theme === state.theme);
  if (sameShelf && initialChosen && restoredStillPress && restoredStillPress.id === initialChosen) {
    stillPress = {
      id: restoredStillPress.id,
      x: restoredStillPress.x,
      y: restoredStillPress.y,
      scrollTop: hasRestoredFlap && typeof restoredScrollTop === 'number' ? restoredScrollTop : shelf.scrollTop,
      scrollLeft: hasRestoredFlap && typeof restoredPanLeft === 'number' ? restoredPanLeft : panLeft(),
    };
  }
  const hasWordGroups = groups.some(g => [...(g.name || '')].length > 2);
  const captureFlapOpen = id => {
    if (!shelf.isConnected) return;
    const cs = getComputedStyle(shelf);
    const idxEl = page.querySelector('.lib-index');
    const idxW = hasWordGroups && idxEl && !idxEl.hidden ? idxEl.getBoundingClientRect().width : 0;
    const preWidth = Math.max(0, shelf.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - idxW);
    const preRoom = ctx.room();
    const rowsInfo = shelf._rows?.();
    const isGrid = shelf.classList.contains('cells');
    const firstBook = isGrid ? rowsInfo?.p?.rows?.[0]?.books?.[0] : null;
    const cols = isGrid ? (rowsInfo?.p?.rows?.[0]?.books?.length || 0) : 0;
    const rowH = isGrid ? (rowsInfo?.p?.rowH || 0) : (shelf._rowH?.() || 0);
    const cellW = firstBook?.w || 0;
    const cellH = firstBook?.h || 0;
    preFlap = { id, scrollTop: shelf.scrollTop, scrollLeft: panLeft() };
    ctx.flapLock = { width: preWidth >= 700 ? preWidth : 0, height: preRoom.case, rowHeight: preRoom.row, mode: shelf.dataset.mode || '', cols, rowH, cellW, cellH, theme: state.theme };
    const bookEl = document.getElementById('book-' + id);
    if (bookEl) {
      ctx.anchorY = bookEl.getBoundingClientRect().top - shelf.getBoundingClientRect().top;
    }
  };
  const access = () => rules ||= shelfAccess();
  const aboutHref = id => '#library/' + id + '/details';
  const ctx = {
    all, groups, works: all.filter(w => !isManuscript(w)), sort,
    selected: initialChosen,
    cursor: initialChosen || cursorInit,
    flapLock: hasRestoredFlap ? restoredFlapLock : null,
    restorePanLeft: hasRestoredFlap && typeof restoredPanLeft === 'number' ? restoredPanLeft : null,
    restoreScrollTop: hasRestoredFlap && typeof restoredScrollTop === 'number' ? restoredScrollTop : null,
    still: true,
    unseen: cameFromBook ? null : unseen, matches: pulled, access, bind: (it, w, b) => bind(it, w, b, access), roomOrder,
    select(id, { keepStillPress = false, keepView = false } = {}) {
      if (!A.get(id)) return;
      if (!keepStillPress) clearStillPress();
      if (id !== named) unname();
      const other = id !== ctx.selected;
      const openedSame = !ctx.selected && id === ctx.cursor;
      ctx.selected = id;
      ctx.cursor = id;
      ctx.restorePanLeft = null;
      ctx.restoreScrollTop = null;
      store.set('libSel', id);
      ctx.keepView = keepView;
      draw();
      ctx.keepView = false;
      const w = A.get(id);
      if (openedSame && shelf.contains(document.activeElement)) announce(`${w.title || w.id}, chosen.`);
      else if (other) told(w.title || w.id, linesOf(w).by);
    },
    moveCursor(id) {
      if (!A.get(id)) return;
      clearStillPress();
      ctx.cursor = id;
      if (ctx.selected) {
        ctx.select(id);
      } else {
        draw();
        const w = A.get(id);
        told(w.title || w.id, linesOf(w).by);
      }
    },
    unlockFlap() {
      ctx.flapLock = null;
      ctx.restorePanLeft = null;
      ctx.restoreScrollTop = null;
      preFlap = null;
    },
    clear() {
      if (!ctx.selected) return;
      clearStillPress();
      unname();
      const closingId = ctx.selected;
      if (preFlap && preFlap.id === closingId) {
        ctx.restoreScrollTop = preFlap.scrollTop;
      } else {
        const bookEl = document.getElementById('book-' + closingId);
        if (bookEl && shelf.isConnected) {
          ctx.anchorY = bookEl.getBoundingClientRect().top - shelf.getBoundingClientRect().top;
        }
      }
      preFlap = null;
      ctx.flapLock = null;
      ctx.selected = null;
      body.classList.remove('has-flap');
      draw();
      resetPan();
      ctx.restoreScrollTop = null;
      ctx.anchorY = null;
    },
    open(id) {
      const targetId = id || ctx.selected || ctx.cursor;
      if (!targetId) return;
      clearStillPress();
      store.set('libSel', targetId);
      const to = openTarget(targetId);
      if (to) opens(document.getElementById('book-' + targetId), () => app.go(to));
    },
    enter() {
      const id = ctx.selected || ctx.cursor;
      if (!id || !A.get(id)) return;
      if (ctx.selected === id) { ctx.open(id); return; }
      const wasClosed = !ctx.selected;
      if (wasClosed) captureFlapOpen(id);
      ctx.select(id);
      if (come.flap) ctx.anchorY = null;
    },
    press(id, e) {
      if (!A.get(id)) return;
      const wasClosed = !ctx.selected;
      if (e && (e.ctrlKey || e.metaKey || e.shiftKey)) { clearStillPress(); ctx.select(id, { keepView: !wasClosed }); return; }
      if (e && e.detail >= 2) { clearStillPress(); ctx.open(id); return; }
      if (ctx.selected === id) {
        clearStillPress();
        ctx.open(id);
        return;
      }
      if (wasClosed) captureFlapOpen(id);
      ctx.select(id, { keepStillPress: true, keepView: !wasClosed });
      if (come.flap) ctx.anchorY = null;
      if (e && typeof e.clientX === 'number' && !(e.clientX === 0 && e.clientY === 0 && e.detail === 0)) {
        armStillPress(id, e.clientX, e.clientY);
      } else {
        clearStillPress();
      }
      syncStillPatch();
    },
    menu(id, e) {
      const w = A.get(id);
      if (!w) return;
      e.preventDefault();
      ctx.select(id, { keepView: Boolean(ctx.selected) });
      const anchor = document.getElementById('book-' + id) || e.currentTarget;
      const items = [
        { label: openLabel(w), act: () => ctx.open(id) },
        ...(!isManuscript(w) ? [{ label: 'About', act: () => app.go(aboutHref(id)) }] : []),
      ];
      openMenu(anchor, items, { label: w.title || id });
    },
  };

  // As long as the pointer stays still after the first press, the next press opens the shown book,
  // whenever it comes and whatever now lies under the pointer; moving away ends that.
  const onPointerMove = e => {
    if (!stillPress) return;
    if (Math.hypot(e.clientX - stillPress.x, e.clientY - stillPress.y) > STILL_TOL) clearStillPress();
  };
  const onStillWheel = e => {
    if (!stillPress) return;
    const hitPatch = e.target === stillPatch;
    clearStillPress();
    if (hitPatch && e.deltaY) {
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const sc = under?.closest?.('.shelf, .lib-flap');
      if (sc) sc.scrollBy(0, e.deltaY);
    }
  };
  const onLayoutShift = () => {
    const hadLock = Boolean(ctx.flapLock);
    ctx.flapLock = null;
    ctx.restorePanLeft = null;
    ctx.restoreScrollTop = null;
    preFlap = null;
    clearStillPress();
    if (hadLock && shelf.isConnected) {
      draw();
      resetPan();
    }
  };
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('keydown', clearStillPress, { capture: true });
  window.addEventListener('blur', clearStillPress);
  window.addEventListener('resize', onLayoutShift, { passive: true });
  const offRailShift = on('rail:layout', onLayoutShift);
  const onShelfScroll = () => {
    if (!stillPress) return;
    if (Math.abs(shelf.scrollTop - stillPress.scrollTop) > 2 || Math.abs(panLeft() - (stillPress.scrollLeft || 0)) > 2) clearStillPress();
  };
  shelf.addEventListener('scroll', onShelfScroll, { capture: true, passive: true });
  page.addEventListener('wheel', onStillWheel, { passive: true });
  page.addEventListener('click', e => {
    if (!stillPress || ctx.selected !== stillPress.id) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) { clearStillPress(); return; }
    if (e.clientX === 0 && e.clientY === 0 && e.detail === 0) return;
    const dist = Math.hypot(e.clientX - stillPress.x, e.clientY - stillPress.y);
    if (dist <= STILL_TOL) {
      const id = stillPress.id;
      clearStillPress();
      e.preventDefault();
      e.stopPropagation();
      ctx.open(id);
    } else {
      clearStillPress();
    }
  }, true);

  const flapOpts = {
    open: id => ctx.open(id),
    aboutHref,
    close: () => {
      ctx.clear();
      shelf.focus({ preventScroll: true });
    },
    access,
    filterCollection: name => {
      if (shows.some(([id]) => id === 'in:' + name)) choose('libShow')('in:' + name);
    },
    redraw: ({ focusOpen = false } = {}) => {
      keepChosenOnRedraw = ctx.selected;
      focusFlapOpenOnRedraw = focusOpen;
      redraw();
    },
  };
  let flapInstance = come.flap ? come.flap.createBookFlap(flapEl, flapOpts) : null;
  let flapPending = null, flapDead = false;
  const flap = {
    show(w, opts) {
      flapPending = { w, opts };
      if (come.flap && !flapInstance) flapInstance = come.flap.createBookFlap(flapEl, flapOpts);
      if (flapInstance) {
        flapInstance.show(w, opts);
        body.classList.add('has-flap');
        flapEl.hidden = false;
        return;
      }
      // Keep the column hidden until library-details.js has loaded so the column and its words arrive together.
      loadFlap().then(m => {
        if (flapDead || !flapPending || ctx.selected !== flapPending.w?.id) return;
        if (!flapInstance) flapInstance = m.createBookFlap(flapEl, flapOpts);
        flapInstance.show(flapPending.w, flapPending.opts);
        body.classList.add('has-flap');
        flapEl.hidden = false;
        if (shelf.isConnected) {
          draw();
          ctx.anchorY = null;
          if (stillPress) {
            stillPress.scrollTop = shelf.scrollTop;
            stillPress.scrollLeft = panLeft();
            syncStillPatch();
          }
        }
      }).catch(e => console.error(e));
    },
    hide() {
      flapPending = null;
      body.classList.remove('has-flap');
      if (flapInstance) flapInstance.hide();
      else { flapEl.hidden = true; flapEl.replaceChildren(); }
    },
    destroy() {
      flapDead = true;
      flapPending = null;
      flapInstance?.destroy();
    },
  };

  lead.querySelector('.lib-do').before(findBook(app, ctx, shelf));

  const hold = () => {
    const w = ctx.selected ? A.get(ctx.selected) : null;
    if (w) {
      state.about = { ref: w.id, title: A.label(w.id) };
      flap.show(w);
    } else {
      const fallback = ctx.cursor ? A.get(ctx.cursor) : null;
      state.about = fallback ? { ref: fallback.id, title: A.label(fallback.id) } : null;
      flap.hide();
    }
  };

  const { draw, told, leave } = shelve(page, shelf, app, ctx, () => hold(), 'Your books', w => { const { by, of } = linesOf(w); return isManuscript(w) ? joined([by, of]) : of; }, { indexHost: shelfPane, noStrip: true, hasFlap: true });
  let warmIdle = 0, warmTimer = 0;
  if (!come.flap) {
    const warm = () => { warmIdle = 0; warmTimer = 0; if (!flapDead) loadFlap().catch(() => {}); };
    if (typeof window.requestIdleCallback === 'function') warmIdle = window.requestIdleCallback(warm, { timeout: 600 });
    else warmTimer = setTimeout(warm, 80);
  }
  if (stillPress) { syncStillPatch(); requestAnimationFrame(syncStillPatch); }
  const shelfScrollEl = () => shelf.querySelector('.st-case, .plain-shelf') || shelf;
  if (r.restored && typeof r.state?.shelfTop === 'number' && r.state.shelfTop > 0 && !cameFromBook && !closedBook && !named) {
    const savedTop = r.state.shelfTop;
    delete r.state.shelfTop;
    requestAnimationFrame(() => { const s = shelfScrollEl(); if (s && s.isConnected) s.scrollTop = savedTop; });
  }
  if (closed && closed === ctx.selected) shelf.focus({ preventScroll: true }); // back from its book page, you are at the book
  if (focusFlapOpenOnRedraw) {
    focusFlapOpenOnRedraw = false;
    const target = (!flapEl.hidden && flapEl.querySelector('.lib-flap-open, .lib-about')) || shelf;
    target?.focus({ preventScroll: true });
  }
  const offRules = on('elsewhere', ({ changes }) => {
    if (changes?.some(c => c.kind === 'rules')) { keepChosenOnRedraw = ctx.selected; redraw(); }
  });
  const unhear = on('archive:named', () => hold()); // the chapter you left off at has its name now

  // ----- keys -----
  app.onKey(['e', 'E'], () => { const id = ctx.selected || ctx.cursor; if (id && A.get(id) && !isManuscript(A.get(id))) app.go(aboutHref(id)); });
  return {
    snapshot: () => ({ state: { selected: ctx.selected || ctx.cursor, chosen: ctx.selected, shelfTop: shelfScrollEl().scrollTop } }),
    closeOne: () => {
      if (ctx.selected) {
        ctx.clear();
        shelf.focus({ preventScroll: true });
        return true;
      }
      return false;
    },
    destroy: () => {
      if (warmIdle && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(warmIdle);
      clearTimeout(warmTimer);
      const savedStill = stillPress;
      clearStillPress();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('keydown', clearStillPress, { capture: true });
      window.removeEventListener('blur', clearStillPress);
      window.removeEventListener('resize', onLayoutShift);
      offRailShift();
      const nextArg = state.route?.arg || '';
      const stayingOnShelf = state.route?.surface === 'library' && !nextArg.includes('/') && !['waiting', 'calibre', 'classics'].includes(nextArg);
      if (stayingOnShelf && keepChosenOnRedraw === undefined) keepChosenOnRedraw = ctx.selected;
      if (stayingOnShelf && keepCursorOnRedraw === undefined) keepCursorOnRedraw = ctx.cursor;
      if (stayingOnShelf && ctx.selected) {
        if (!keepFlapLockOnRedraw && ctx.flapLock) keepFlapLockOnRedraw = ctx.flapLock;
        if (!keepPreFlapOnRedraw && preFlap) keepPreFlapOnRedraw = preFlap;
        if (!keepStillPressOnRedraw && savedStill && savedStill.id === ctx.selected) keepStillPressOnRedraw = savedStill;
        if (keepPanLeftOnRedraw === null) keepPanLeftOnRedraw = panLeft();
        if (keepScrollTopOnRedraw === null) keepScrollTopOnRedraw = shelf.scrollTop;
      }
      flap.destroy();
      const focusId = ctx.selected || ctx.cursor;
      unseen = !shelf.dataset.mode ? ctx.unseen : (focusId && movedOn(shelf, focusId) ? focusId : null);
      setTimeout(() => { unseen = null; });
      adding.leave();
      leave();
      unhear();
      offRules();
    },
    focus: () => shelf,
  };
}
