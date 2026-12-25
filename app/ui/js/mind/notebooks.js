/* A vault before anything of it is copied: its folders on a shelf, as the theme would bind your own writing. Each is as
   thick as what is in it and says which years it is from; they stand by where they go, and what stays behind is in outline.
   The one in hand lies open below. movein.js has what is chosen, and copies. */
import { h } from '../dom.js';
import { arrow, openMenu } from '../menu.js';
import { announce } from '../pieces.js';
import { fitTitle, shelve } from '../places/library.js';
import { beginning } from './arrival.js';

const THIN = 30, // units: a year stands above it
  MOST = 400; // names in a list
export const TO = { notes: 'Notes', daybook: 'Your days', manuscript: 'Studio', sources: 'Library', templates: 'Templates', exclude: 'Leave out' };
const STAYS = 'Stays behind';
const num = n => Number(n || 0).toLocaleString('en');
const count = (n, one, many = one + 's') => (n ? `${num(n)} ${n === 1 ? one : many}` : null);
const last = p => p.split(/[\\/]/).filter(Boolean).pop();
export const up = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : p === '' ? null : '');
/** What was chosen for a folder, or for the nearest one it is in. */
export function chosen(map, path, otherwise) {
  for (let p = path; p != null; p = up(p)) if (map.has(p)) return map.get(p);
  return otherwise;
}
const within = (path, folder) => !folder || path === folder || path.startsWith(folder + '/');
const idOf = path => 'ms-nb-' + [...path].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7).toString(36);

/** S: what movein.js knows: { path, folders, skipped, odd, to, may, in, hand }. in: the folder whose folders are on the shelf; hand: the one in hand. */
export function shelfOf(S) {
  const goesTo = p => chosen(S.to, p, 'notes');
  const kids = new Map();
  for (const f of S.folders) if (f.path) kids.set(up(f.path), [...(kids.get(up(f.path)) || []), f]);
  // The counts of a folder hold those of the folders in it, only the vault's own do not. This is what is in it and nowhere deeper.
  const own = (f, k) => (!f.path ? f[k] || 0 : (kids.get(f.path) || []).reduce((n, x) => n - (x[k] || 0), f[k] || 0));
  const here = S.in || '';
  // On the shelf: the folders in this one, those deeper down that go somewhere else than the one they are in, and what lies loose.
  const stands = f => f.path !== here && within(f.path, here) && (up(f.path) === here || goesTo(f.path) !== goesTo(up(f.path)));
  const on = new Map(S.folders.filter(f => f.path === here || stands(f)).map(f => [f.path, { f, of: [] }]));
  for (const f of S.folders) {
    if (!within(f.path, here)) continue;
    let p = f.path;
    while (p != null && !on.has(p)) p = up(p);
    if (p != null) on.get(p).of.push(f);
  }
  const books = [];
  for (const [path, { f, of }] of on) {
    const sum = k => of.reduce((n, x) => n + own(x, k), 0),
      notes = sum('notes'),
      files = sum('attachments');
    if (!notes && !files) continue;
    const words = sum('words'),
      bulk = words + notes * 40 + files * 150,
      inIt = of.filter(x => x.path !== path).length,
      since = of.map(x => x.since).filter(Boolean).sort()[0] || '',
      until = of.map(x => x.until).filter(Boolean).sort().at(-1) || '',
      to = goesTo(path),
      title = path !== here ? path.slice(here ? here.length + 1 : 0).split('/').join(' / ') : notes ? 'Loose notes' : 'Loose files';
    books.push({
      id: idOf(path), path, title, short: title, author: yearsOf(since, until), kind: 'notes', mine: true, chapters: [], motifs: [], chapterCount: inIt,
      loose: path === here, inside: (kids.get(path) || []).length > 0 && path !== here,
      notes, files, words, since, until, to,
      status: '', progress: 1, annotationCount: notes, acquired: since, lastOpened: until, repo: { lastCommit: until || null },
      bulk, heightMm: 196 + Math.min(44, Math.log2(1 + notes + files) * 5),
      offered: to === 'exclude',
      latest: of.flatMap(x => x.latest || []).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 4),
      odd: S.odd.filter(x => x.kind !== 'canvas' && (x.kind !== 'templater' || to === 'templates') && of.some(o => o.path === (up(x.path) || ''))).map(x => ({ ...x, name: last(x.path).replace(/\.(?:md|markdown)$/i, '') })),
      state: { new: sum('new'), changed: sum('changed'), same: sum('same'), conflict: sum('conflict') },
    });
  }
  if (!here && S.skipped.length) books.push(leftBehind(S.skipped));
  drawnAs(books);
  const groups = Object.entries(TO)
    .map(([to, name]) => ({ name: to === 'exclude' ? STAYS : name, ids: books.filter(b => b.to === to).map(b => b.id) }))
    .filter(g => g.ids.length);
  return { books: groups.flatMap(g => g.ids.map(id => books.find(b => b.id === id))), groups };
}
/** What a theme draws a thing from, told of these against one another: the largest folder of twelve notes is as large as the
    largest of two thousand, the one with most notes has most marks, the oldest is the oldest. None of it is said in numbers. */
function drawnAs(books) {
  const real = books.filter(b => !b.never),
    most = k => Math.max(1, ...real.map(b => b[k])),
    big = most('bulk'),
    many = most('notes'),
    day = iso => Date.parse(iso) / 864e5,
    ages = real.map(b => day(b.since)).filter(Boolean),
    oldest = Math.min(...ages),
    youngest = Math.max(...ages);
  for (const b of real) {
    b.pages = Math.round(24 + 876 * (b.bulk / big));
    b.words = b.pages * 300;
    b.chapters = Array(Math.round(30 * (b.notes / many))).fill({ status: 'draft', words: 0 });
    b.annotationCount = Math.round(212 * (b.notes / many));
    b.year = b.since && youngest > oldest ? Math.round(1000 + (1000 * (day(b.since) - oldest)) / (youngest - oldest)) : null;
  }
}
/** How thick each stands on its spine: as thick as what is in it, against the others, and together no wider than one shelf where
    one faces you, while a year has room above each. In millimetres of the book, as every theme counts them: asked whenever a shelf is laid out. */
function asThick(books, page, shelf) {
  const root = Math.max(1, books.reduce((n, b) => n + Math.sqrt(b.bulk), 0)),
    groups = new Set(books.map(b => b.to)).size;
  const mm = b => {
    const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1,
      high = Math.max(150, Math.min(560, (page.clientHeight - shelf.offsetTop) / u - 264)),
      free = shelf.clientWidth / u - 112 - groups * 34 - high * 0.7 - books.length * (THIN + 3);
    return (THIN + Math.min(84, Math.sqrt(b.bulk) * 0.7, (Math.max(0, free) * Math.sqrt(b.bulk)) / root)) / ((1.02 * high) / 250);
  };
  for (const b of books) Object.defineProperty(b, 'spineMm', { get: () => mm(b), enumerable: true });
}
/** What never comes, whatever you choose. */
function leftBehind(skipped) {
  const KINDS = [
    ['Settings', /configuration/i],
    ['Trash', /trash/i],
    ['Programs', /program|application/i],
    ['Packed files', /archive file/i],
    ['Cannot be read', /unreadable/i],
    ['Names no computer takes', /unsupported/i],
    ['Links', /symbolic/i],
    ['Hidden', /./],
  ];
  const kinds = new Set(skipped.map(x => KINDS.find(([, is]) => is.test(x.why))[0])),
    title = kinds.size === 1 ? [...kinds][0] : 'The rest';
  return {
    id: idOf('/'), title, short: title, author: '', kind: 'notes', mine: true, chapters: [], motifs: [], names: skipped, never: true, to: 'exclude', offered: true,
    status: '', progress: 0, annotationCount: 0, repo: {}, pages: 24, words: 0, bulk: 0, heightMm: 196,
  };
}
export const yearsOf = (a, b) => (!a && !b ? '' : (a || b).slice(0, 4) === (b || a).slice(0, 4) ? (b || a).slice(0, 4) : `${a.slice(0, 4)}–${b.slice(0, 4)}`);

/** Draws it. acts: { redraw(), copy(), close(), open() }. */
export function notebooks(page, app, S, { redraw, copy, close, open }) {
  page.className = 'page library even nb';
  const { books, groups } = shelfOf(S),
    mayRead = p => chosen(S.may, p, false),
    asks = b => !b.never && !['exclude', 'templates'].includes(b.to); // agents are never given templates
  const inHand = () => books.find(b => b.id === ctx.selected);
  // All that comes, wherever you look, and whether any of it is not here yet.
  const all = S.in ? shelfOf({ ...S, in: '' }).books : books,
    sum = (k, of = all.filter(b => !b.offered)) => of.reduce((n, b) => n + (b.state?.[k] ?? b[k] ?? 0), 0),
    fresh = sum('new') + sum('changed') + sum('conflict'),
    here = sum('same') > 0,
    done = here && !fresh && !S.touched;

  // ----- choosing -----
  /** A choice goes for all that is in a folder. For what lies loose it goes for that alone: the folders beside it keep theirs. */
  function set(map, b, value, otherwise) {
    if (b.loose) {
      for (const f of S.folders) if (f.path && up(f.path) === b.path && !map.has(f.path)) map.set(f.path, chosen(map, f.path, otherwise));
    } else for (const p of [...map.keys()]) if (p !== b.path && within(p, b.path)) map.delete(p);
    map.set(b.path, value);
    S.touched = true;
  }
  function send(b, to, key = null) {
    if (to === b.to) return;
    set(S.to, b, to, 'notes');
    Object.assign(shelf.style, { top: shelf.offsetTop + 'px', height: shelf.offsetHeight + 'px' });
    Object.assign(S, { key, was: shelf });
    announce(`${b.title}: ${to === 'exclude' ? 'left out' : TO[to]}.`);
    redraw();
  }
  const leave = b => !b.never && send(b, b.to === 'exclude' ? S.were?.get(b.path) || 'notes' : (((S.were ||= new Map()).set(b.path, b.to)), 'exclude'));
  function let_(b, on) {
    set(S.may, b, on, false);
    marks();
    held();
  }
  function letAll(on) {
    S.may.clear();
    S.may.set('', on);
    S.touched = true;
    marks();
    held();
  }

  // ----- the line above -----
  const path = S.in ? S.in.split('/') : [];
  const every = h('button', { type: 'button', class: 'nb-may', role: 'checkbox', 'data-key': 'may|*', 'aria-label': 'Agents may read all of it', onclick: () => letAll(every.getAttribute('aria-checked') !== 'true') }, dots(), 'Agents may read', h('i', { class: 'md-box', 'aria-hidden': 'true' }));
  const lead = h(
    'div',
    { class: 'lib-lead' },
    h('h1', null, path.length ? h('button', { type: 'button', class: 'nb-up', onclick: () => ((S.in = ''), redraw()) }, last(S.path)) : last(S.path), path.map((name, i) => [h('i', { 'aria-hidden': 'true' }, ' / '), i < path.length - 1 ? h('button', { type: 'button', class: 'nb-up', onclick: () => ((S.in = path.slice(0, i + 1).join('/')), redraw()) }, name) : name])),
    h('p', { class: 'nb-all' }, [count(sum('notes'), 'note'), count(sum('files'), 'other file'), here ? (fresh ? `${num(fresh)} new or changed` : 'here already') : null].filter(Boolean).join(' · ')),
    h('div', { class: 'lib-do' }, books.some(asks) ? every : null, h('button', { type: 'button', class: 'word', title: 'Close (Esc)', onclick: close }, 'Cancel')),
  );
  const shelf = h('div', { class: 'shelf' }),
    strip = h('section', { class: 'lib-hand nb-hand' });
  page.append(lead, shelf, strip);

  // ----- the shelf -----
  const first = books.find(b => !b.offered && !b.loose) || books[0];
  const ctx = {
    all: books, groups, works: books, bare: true, close: true, above: 48, sort: 'where', selected: books.some(b => b.id === S.hand) ? S.hand : first.id, matches: null,
    select(id) {
      const other = id !== ctx.selected;
      ctx.selected = S.hand = id;
      shelved.draw();
      if (other) shelved.told(inHand().title, saidOf(inHand()));
    },
    open(id) {
      const b = books.find(x => x.id === id);
      if (b?.inside) ((S.in = b.path), (S.hand = null), redraw());
    },
  };
  asThick(books, page, shelf);
  /** Years and who may read it, on each as it stands there: above a spine, under a name. A theme draws a row when it comes near, so they are put on what is new. */
  function marks() {
    for (const el of shelf.querySelectorAll('[role=option]')) {
      const b = books.find(x => 'book-' + x.id === el.id);
      if (!b) continue;
      const may = asks(b) && mayRead(b.path),
        key = [b.author, may].join();
      if (el.dataset.nb === key) continue;
      el.dataset.nb = key;
      el.querySelectorAll(':scope > :is(.nb-slip, .nb-edge)').forEach(x => x.remove());
      if (!b.author && !may) continue;
      const cells = shelf.classList.contains('cells'),
        years = !cells ? b.author.split('–') : el.textContent.includes(b.author) ? [] : [b.author], // some themes say them themselves
        slip = h('span', { class: 'nb-slip', 'aria-hidden': 'true' }, may ? dots() : null, years.map(y => h('b', null, y)));
      if (cells) underName(el, slip);
      el.append(slip);
      if (!cells) el.append(h('i', { class: 'nb-edge', 'aria-hidden': 'true', style: { '--sheets': Math.round(2 + Math.min(18, Math.sqrt(b.bulk) / 12)) } }));
    }
  }
  function held() {
    const b = inHand(),
      come = books.filter(asks),
      read = come.filter(x => mayRead(x.path)).length,
      going = S.folders.filter(f => chosen(S.to, f.path, 'notes') !== 'exclude'),
      key = document.activeElement?.dataset?.key;
    every.setAttribute('aria-checked', String(read === 0 ? false : read === come.length ? true : 'mixed'));
    const may = asks(b) && h('button', { type: 'button', class: 'nb-may', role: 'checkbox', 'data-key': 'may', 'aria-checked': String(mayRead(b.path)), 'aria-label': `Agents may read ${b.title}`, onclick: () => let_(b, !mayRead(b.path)) }, 'Agents may read', h('i', { class: 'md-box', 'aria-hidden': 'true' }));
    const to = !b.never && h('button', { type: 'button', class: 'nb-to', 'data-key': 'to', 'aria-label': `${b.title} goes to ${TO[b.to]}`, onclick: e => openMenu(e.currentTarget, Object.entries(TO).map(([k, label]) => ({ label, on: k === b.to, act: () => send(b, k, 'to') }))) }, TO[b.to], arrow());
    strip.replaceChildren(
      h('div', { class: 'lib-book' }, h('h2', { class: 'lib-title' }, b.title), h('p', { class: 'lib-of' }, saidOf(b)), b.never ? null : h('div', { class: 'nb-does' }, to, may, b.inside ? h('button', { type: 'button', class: 'word', 'data-key': 'in', onclick: () => ctx.open(b.id) }, 'Look inside') : null)),
      inside(b),
      h('div', { class: 'lib-go' }, h('button', { type: 'button', class: 'primary', 'data-key': 'copy', disabled: !going.length, onclick: done && !S.touched ? open : copy }, done && !S.touched ? 'Open them' : 'Copy them in')),
    );
    fitTitle(strip);
    if (key) strip.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  const shelved = shelve(page, shelf, app, ctx, held, 'What is in it', b => [TO[b.to], saidOf(b), asks(b) && mayRead(b.path) ? 'agents may read it' : ''].filter(Boolean).join(', '));
  const watch = new MutationObserver(marks);
  watch.observe(shelf, { childList: true, subtree: true });
  // The shelf as it stood lies over the new one until that is drawn, so that nothing goes dark in between.
  if (S.was) {
    const was = S.was;
    S.was = null;
    was.inert = true;
    was.classList.add('nb-was');
    was.removeAttribute('role');
    for (const x of was.querySelectorAll('[id]')) x.removeAttribute('id');
    page.append(was);
    const gone = new MutationObserver(() => shelf.querySelector('[role=option]') && (gone.disconnect(), was.remove()));
    gone.observe(shelf, { childList: true, subtree: true });
    setTimeout(() => was.remove(), 400);
  }
  marks();
  app.onKey([' ', 'Delete'], () => leave(inHand()));
  const key = S.key;
  S.key = null;
  if (key) page.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  else shelf.focus({ preventScroll: true });
}
/** Where a theme sets the name in a cell, only the page knows. */
function underName(el, slip) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
    words = [];
  while (walk.nextNode()) if (walk.currentNode.data.trim()) words.push(walk.currentNode);
  if (!words.length) return;
  const range = document.createRange();
  range.setStartBefore(words[0]);
  range.setEndAfter(words.at(-1));
  const box = el.getBoundingClientRect(),
    at = range.getBoundingClientRect(),
    left = /^(start|left)$/.test(getComputedStyle(words[0].parentElement).textAlign);
  slip.classList.add('under');
  if (box.width > box.height * 2.5) return slip.classList.add('end'); // a cell no higher than its line: at the end of it
  slip.classList.toggle('left', left);
  Object.assign(slip.style, { top: at.bottom - box.top + 'px', left: (left ? at.left : at.left + at.width / 2) - box.left + 'px' });
}
const dots = () => h('i', { class: 'nb-dots', 'aria-hidden': 'true' }, ['claude', 'codex', 'antigravity'].map(a => h('i', { style: { '--v': `var(--v-${a}, var(--p-${a}))` } })));
const saidOf = b =>
  b.never
    ? [...b.names.slice(0, 5).map(x => last(x.path)), b.names.length > 5 ? `and ${num(b.names.length - 5)} more` : null].filter(Boolean).join(', ')
    : [count(b.notes, 'note'), count(b.files, 'other file'), b.author, b.state.conflict ? count(b.state.conflict, 'kept twice', 'kept twice') : b.state.same && b.state.new ? count(b.state.new, 'new', 'new') : b.state.changed ? count(b.state.changed, 'changed', 'changed') : b.state.same && !b.state.new ? 'here already' : null].filter(Boolean).join(' · ');
/** What lies open: the notes written last, as they begin. Of what stays behind, what it is. */
function inside(b) {
  const list = b.never ? [...b.names.slice(0, MOST).map(x => ({ title: x.path, begins: x.why, said: true })), ...(b.names.length > MOST ? [{ begins: `and ${num(b.names.length - MOST)} more`, said: true }] : [])] : [...b.odd.map(x => ({ title: x.name, begins: x.kind === 'non-utf8' ? 'Its letters cannot be read' : x.kind === 'templater' ? 'Templater’s commands stay as they are' : 'Only Obsidian can show it', said: true })), ...b.latest];
  return h('div', { class: 'nb-last scroller', tabindex: list.length > 3 ? '0' : null, role: 'group', 'aria-label': `In ${b.title}` }, list.map(x => h('p', null, x.title ? [h('b', { class: 'mk-you' }, x.title), ' '] : null, x.begins ? h('span', { class: x.said ? null : 'mk-you' }, x.said ? x.begins : beginning(x.begins, Math.max(24, 62 - x.title.length))) : null)));
}
