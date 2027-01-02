/* The daybook: your days, newest first, with what you wrote beside a book standing on the day you wrote it.
   Today is always open. An older day opens for writing where you press it, on the words exactly as its file has them. */
import { enc } from '../address.js';
import { A, AGENTS, agentName, api, putWords, refresh } from '../archive.js';
import { emit, on } from '../bus.js';
import { h } from '../dom.js';
import { chapterNameAt } from '../found-headings.js';
import { inSight, putBack } from '../in-sight.js';
import { noteActions } from '../notes.js';
import { nothing, toast } from '../pieces.js';
import { go, hrefFor, openTarget, redraw } from '../router.js';
import { inDay, placeAfter, spotAt, writtenBase } from './embed.js';
import { keeps, patience } from './keeping.js';
import { counted, finder, light } from './marks.js';
import { saveMarks } from './marks-file.js';
import { ofNotes, toNote, wroteIn } from './folders.js';
import { direct, runs } from '../script.js';
import { blocksOf, draw, inline } from './markdown.js';
import { MONTHS, DAYS, calledOf, dayOf, iso, longDate, onlyDate } from './dates.js';
import { dayCalled } from './day-names.js';
import { noteNames } from './link-names.js';
import { attachFormatBar, sheet } from './sheet.js';
import { daysHref } from '../edge.js';
import { arrow, openMenu } from '../menu.js';
import { offer, useAsTemplate } from './templates.js';
import { coming as fetched } from '../themes.js';
import { dayLate, twoOfDay, versionHref } from '../versions.js';

export { calledOf, iso, longDate, onlyDate };
const monthOf = s => `${MONTHS[dayOf(s).getMonth()]} ${s.slice(0, 4)}`;

// ---------- keeping your words ----------
/* id → { id, was: what its file has, text: what you have written, timer, since, busy, late }. Outlives the page. A box
   that is open writes in one of these, also when its words have another file from then on. */
const kept = new Map();
const inRow = new WeakMap(); // the row of a day whose box is open → what you write in it
const place = id => '/api/memory/' + encodeURIComponent(id);
const unsaved = k => k.text !== k.was || (k.busy && k.text !== k.sent); // words you took back while they are on their way are to go after them
const noop = () => {};
let grew = noop; // the days are open, and their edge is drawn again when one of them has more words or fewer
/** How much is written on a day of yours. */
const length = id => {
  const k = kept.get(id), { text } = A.get(id) || {};
  return (k && (unsaved(k) || !text) ? k.text : (text || []).join(' ')).trim().length;
};

const busy = id => kept.has(id) && (unsaved(kept.get(id)) || kept.get(id).busy);
async function opened(id) {
  if (!busy(id)) {
    const { body } = await api('GET', place(id));
    if (!busy(id) && !kept.get(id)?.open) kept.set(id, { id, was: body, text: body }); // a box may have been opened on it meanwhile
  }
  return kept.get(id);
}
function write(k, text, opts) {
  k.text = text;
  k.keepaliveSent = null;
  grew();
  clearTimeout(k.timer);
  if (opts?.immediate) {
    k.immediate = true;
    void send(k);
  } else {
    k.timer = setTimeout(send, patience(k), k);
  }
}
async function send(k, opts = {}) {
  clearTimeout(k.timer);
  k.since = 0;
  if (k.busy || !unsaved(k)) return;
  k.immediate = false;
  k.busy = true;
  let again = 0;
  const text = (k.sent = k.text);
  const wasStartClosed = Boolean(k.startClosed && text.trim());
  const payload = { body: text, was: k.was, ...(wasStartClosed ? { startClosed: true } : {}) };
  const ka = opts.keepalive && JSON.stringify(payload).length < 60000;
  if (ka) k.keepaliveSent = text;
  try {
    await api('PUT', place(k.id), payload, ka ? { keepalive: true } : undefined);
    wroteIn({ day: k.id, date: (A.get(k.id) || {}).date || iso() }, k.was, text);
    k.was = text;
    k.late = false;
    if (wasStartClosed) k.startClosed = false;
    putWords(k.id, text.split(/\r?\n\s*\r?\n/).filter(p => p.trim()));
    emit('notes:changed', { words: true });
  } catch (e) {
    const other = e.status === 409 || e.status === 404;
    again = other ? await beside(k, e.status === 404).catch(() => 4000) : 4000;
    if (again) {
      if (!k.late) toast('Not saved yet. Trying again.');
      k.late = true;
    }
  }
  k.busy = false;
  if (!unsaved(k)) return;
  clearTimeout(k.timer);
  k.timer = setTimeout(send, again || (k.immediate ? 0 : 300), k);
}
/** The file changed or went away while you wrote: it stays as it is, and your words become an entry of the same day. The box
    stays under your hands; what the other file says is there once you leave it. */
async function beside(k, gone) {
  const old = k.id,
    m = A.get(old) || {},
    date = m.date || iso(),
    text = k.text;
  const { entry } = await api('POST', '/api/memory', { date, title: m.title || longDate(date), body: text, beside: old, ...(k.startClosed ? { startClosed: true } : {}) });
  k.id = entry.id; // what you go on writing goes there
  k.was = text;
  k.startClosed = false;
  kept.set(entry.id, k);
  const today = fresh?.id === old;
  if (today) fresh.id = entry.id;
  const here = today && gone && document.querySelector('.today .db-write'); // you write on in the same box, and it has a file again
  await refresh([{ kind: 'memory', action: 'added', id: entry.id }]).catch(() => {});
  if (entry.id !== old) kept.delete(old); // a file made anew for the same day can have the same id
  if (here) return 0;
  toast('That day changed somewhere else. What you wrote is beside it.', 9000);
  redraw({ waits: true });
  return 0;
}

let fresh = null; // today before it has a file: { date, text, key, making, timer, since, late }
const freshKey = () => 'd-' + (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
let cursor = null; // the address of the days whose empty box had the keyboard when they were taken down
let waiting = null; // and of those where the caret stood at the end of today, and nothing had been done there yet
async function begin(opts = {}) {
  const f = fresh;
  clearTimeout(f.timer);
  f.since = 0;
  if (f.making || f.id || !f.text.trim()) return;
  f.making = true;
  f.key ||= freshKey();
  const text = (f.sent = f.text);
  const payload = { date: f.date, title: longDate(f.date), body: text, clientKey: f.key, ...(f.startClosed ? { startClosed: true } : {}) };
  const ka = opts.keepalive && JSON.stringify(payload).length < 60000;
  if (ka) f.keepaliveSent = text;
  try {
    const { entry } = await api('POST', '/api/memory', payload, ka ? { keepalive: true } : undefined);
    wroteIn({ day: entry.id, date: f.date }, f.given || '', text);
    kept.set(entry.id, { id: entry.id, was: text, text });
    f.id = entry.id;
    f.startClosed = false;
    f.has?.(entry.id);
    if (f.text !== text) write(kept.get(f.id), f.text);
    f.arriving = true;
    refresh([{ kind: 'memory', action: 'added', id: entry.id }]).catch(() => {}).finally(() => (f.arriving = false));
  } catch (e) {
    if (!f.late) toast('Not saved yet. Trying again.');
    f.late = true;
    f.timer = setTimeout(begin, 4000);
  }
  f.making = false;
}
function flushLeaving(e, { allowPrompt = false } = {}) {
  const last = (method, url, body) => {
    const small = JSON.stringify(body);
    if (small.length < 60000)
      fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: small, keepalive: true }).catch(() => {});
    return small.length < 60000;
  };
  let safe = true;
  for (const k of new Set(kept.values())) {
    if (!unsaved(k)) continue;
    if (k.keepaliveSent === k.text) continue;
    clearTimeout(k.timer);
    const ok = last('PUT', place(k.id), { body: k.text, was: k.busy ? [k.was, k.sent] : k.was, beside: (A.get(k.id) || {}).date || iso(), ...(k.startClosed ? { startClosed: true } : {}) });
    if (ok) k.keepaliveSent = k.text;
    safe = ok && !k.late && safe;
  }
  if (fresh && !fresh.id && (fresh.text.trim() || fresh.making)) { // emptied while it is on its way, it would come back
    if (fresh.keepaliveSent !== fresh.text) {
      clearTimeout(fresh.timer);
      fresh.key ||= freshKey();
      const ok = !fresh.making && last('POST', '/api/memory', { date: fresh.date, title: longDate(fresh.date), body: fresh.text, clientKey: fresh.key, ...(fresh.startClosed ? { startClosed: true } : {}) });
      if (ok) fresh.keepaliveSent = fresh.text;
      safe = ok && !fresh.late && safe;
    }
  }
  if (allowPrompt && e && !safe) e.preventDefault();
}
addEventListener('beforeunload', e => flushLeaving(e, { allowPrompt: true }));
addEventListener('pagehide', e => flushLeaving(e, { allowPrompt: false }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  for (const k of new Set(kept.values())) {
    if (unsaved(k) && !k.busy && k.keepaliveSent !== k.text) send(k, { keepalive: true });
  }
  if (fresh && !fresh.id && fresh.text.trim() && !fresh.making && fresh.keepaliveSent !== fresh.text) begin({ keepalive: true });
});

const loose = () => [...kept.values()].some(k => k.busy || unsaved(k)) || !!(fresh && !fresh.id && (fresh.text.trim() || fresh.making));
keeps(async () => {
  const all = () => [...new Set(kept.values())];
  for (let i = 0; i < 3 && loose(); i++) {
    while ((fresh && fresh.making) || all().some(k => k.busy)) await new Promise(r => setTimeout(r, 25));
    if (fresh && !fresh.id) await begin();
    await Promise.all(all().map(k => send(k)));
    if ((fresh && !fresh.id && fresh.late) || all().some(k => k.late)) break; // it could not be saved: you are asked
  }
  return !loose();
});

let dailyNotes = [];
let dailyLoaded = false;
let dailyInFlight = null;

on('elsewhere', ({ changes } = {}) => {
  if (!changes || changes.some(ofNotes)) dailyLoaded = false;
});
on('notes:changed', ({ words } = {}) => {
  if (!words) dailyLoaded = false;
});

function loadDailyNotes() {
  if (dailyInFlight) return dailyInFlight;
  dailyInFlight = api('GET', '/api/notes/daily')
    .then(res => {
      const next = Array.isArray(res?.daily) ? res.daily : [];
      const changed = JSON.stringify(next) !== JSON.stringify(dailyNotes);
      dailyNotes = next;
      dailyLoaded = true;
      return changed;
    })
    .catch(() => false)
    .finally(() => {
      dailyInFlight = null;
    });
  return dailyInFlight;
}

/** A daily note living in your Notes folder, shown on its day and opened as its own note. */
function dailyLink(d) {
  const shown = d.path.replace(/\.(?:md|markdown|txt)$/i, '');
  return h(
    'a',
    { class: 'db-daily', href: toNote(d.path) },
    h('span', { class: 'db-daily-path' }, shown),
    d.opening ? h('span', { class: 'db-daily-say' }, d.opening) : null,
  );
}

// ---------- the page ----------
/* P: { leaf, side, stop }. entry: the one to open at. book: only what you wrote in that book. only: 'entries', 'notes', or
   'marks', which is every place you marked in any book, with your note or without one.
   order: as an agent asked for it.
   → begin(): puts the caret at the end of today, as a promise, or null when today is not here. */
export function daybook(P, { entry = null, book = null, only = null, order = null } = {}) {
  const today = iso();
  const days = [];
  const beside = book || only === 'notes' || only === 'marks';
  if (!beside) {
    for (const m of A.memories) if (m.turns || (m.text || []).length || kept.has(m.id)) days.push({ date: m.date || today, id: m.id, m });
    for (const d of dailyNotes) days.push({ date: d.date, id: 'daily:' + d.path, daily: d });
  }
  if (only !== 'entries')
    for (const a of A.annotations)
      if (a.date && (!book || a.workId === book) && (book || only === 'marks' ? a.note || a.quote : (a.note || '').trim())) days.push({ date: a.date, id: a.id, a });
  days.sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : counted.compare(y.id, x.id)));
  if (only === 'marks') asRead(days);
  const one = book && A.get(book); // notes or marks of one book: its name stands over them
  if (order === 'chronological') days.reverse();
  const heading = grouped(days, order);

  const scroll = h('div', { class: 'db scroller' + (only === 'marks' ? ' marks' : '') }),
    at = [];
  let head = '',
    last = '';
  const add = (x, el, size) => {
    const d = dayOf(x.date),
      now = heading(x);
    if (now !== head) {
      head = now;
      last = '';
      scroll.append(h('h2', { class: 'db-month' }, now));
    }
    const row = h(
      'section',
      { class: 'db-day' + (x.date === today ? ' today' : ''), 'data-id': x.id, 'data-date': x.date },
      x.date === last ? h('div') : h('div', { class: 'db-date' }, h('b', null, d.getDate()), h('span', null, DAYS[d.getDay()])),
      el,
    );
    last = x.date;
    const yoursId = x.id === 'today' ? own?.id : x.m && isYours(x.m) && x.id;
    if (yoursId) dayMenu(row, yoursId, DAYS[d.getDay()]);
    scroll.append(row);
    at.push({ date: x.date, row, size });
  };
  // What you are writing today, and the empty box that has the cursor, keep today's place: what came from
  // elsewhere meanwhile, a quick note for one, goes under it.
  const address = location.hash,
    held = cursor === address,
    mine = fresh && fresh.date === today && (fresh.id ? fresh.arriving || (A.get(fresh.id) && (held || fresh.text.trim())) : fresh.making || held || fresh.text.trim()) ? fresh : null;
  const writing = !beside,
    own = writing && A.memories.find(m => m.date === today && isYours(m) && (m.id === 'h-' + today || m.title === longDate(today)) && (!mine || m.id === mine.id));
  if (writing) add({ date: today, id: 'today' }, writeToday(P, own), () => { const id = own?.id || fresh?.id; return id ? length(id) : (fresh?.text || '').trim().length; });
  // Your words on their way: what the server may already have of them is not set beside them.
  const paragraphs = s => s.split(/\r?\n\s*\r?\n/).map(p => p.trim()).filter(Boolean).join('\n\n'),
    coming = m => mine && !mine.id && mine.making && m?.date === today && paragraphs((m.text || []).join('\n\n')) === paragraphs(mine.sent);
  let from = '';
  const fill = some => { for (const x of some) {
    if ((own && x.id === own.id) || coming(x.m)) continue;
    if (x.daily) add(x, dailyLink(x.daily), () => (x.daily.opening || x.daily.path).length);
    else if (x.m) add(x, isYours(x.m) ? yours(P, x.m) : theirs(x.m), () => length(x.id));
    else {
      // Among marks a book and its chapter are named once, over all that you marked there that day.
      const here = x.date + ' ' + x.a.workId + ' ' + x.a.textId;
      add(x, inBook(x.a, book, only === 'marks' ? (here === from ? 'said' : 'over') : 'under'), () => (x.a.note || x.a.quote || '').length);
      from = here;
    }
  } };
  const bookHeading = () => (one ? h('h1', { class: 'db-book' }, h('a', { href: '#library/' + book, ...runs(one.title) }, one.short || one.title)) : null);
  // Your marks can be taken with you: those of this book, or all of them (or what Find kept in sight).
  let shownMarks = null;
  const take = only === 'marks' && days.length ? h('button', {
    type: 'button',
    class: 'db-take',
    onclick: async () => {
      if (take.disabled) return;
      take.disabled = true;
      try { await saveMarks(book, shownMarks); } finally { take.disabled = false; }
    },
  }, 'Save as Markdown') : null,
    headings = () => [bookHeading(), take && !take.hidden ? take : null].filter(Boolean);
  // Among your marks only those stay that have the words you look for in the column.
  const narrow = typed => {
    const yes = typed && finder(typed), some = yes ? days.filter(x => yes(x.a)) : days;
    shownMarks = yes ? some.map(x => x.a) : null;
    if (take) take.hidden = !some.length;
    head = last = from = '';
    at.length = 0;
    scroll.replaceChildren(...headings());
    fill(some);
    if (typed && !some.length) scroll.append(h('div', { class: 'mind-empty' }, h('p', null, `No marks with “${typed}”`)));
    light(scroll.querySelectorAll('.db-quote q, .db-note > .mk-you'), typed);
  };
  if (only === 'marks' && days.length) narrow(P.find.value.trim());
  else {
    scroll.append(...headings());
    fill(days);
  }
  const alone = writing && at.length === 1; // your first day is a page of its own, and the theme makes its number
  scroll.classList.toggle('is-first', alone);
  if (alone) {
    const b = scroll.querySelector('.db-date b'), num = h('div', { class: 'db-num' });
    b.replaceWith(num);
    num.append(b);
    const made = () => Promise.all([import('./first-day.js'), fetched('day'), document.fonts.ready])
      .then(([{ drawNumber }]) => num.isConnected && drawNumber(num, dayOf(today), parseFloat(getComputedStyle(num).getPropertyValue('--ax-scale')) || 1))
      .catch(() => { /* then it is set, as on every day */ });
    requestAnimationFrame(made);
    P.stop.push(on('theme', () => requestAnimationFrame(made)));
  }
  if (!writing && !days.length) {
    const emptyEl = nothing(only === 'marks' ? 'No marks yet' : 'No notes yet', h('a', { class: 'primary', href: '#library' }, 'Go to the Library'));
    P.page.append(emptyEl);
    if (book) {
      api('GET', '/api/history/page?path=' + encodeURIComponent(`notes/${book}.jsonl`))
        .then(r => {
          if (emptyEl.isConnected && (r?.versions?.length || r?.hasRemovedMarks)) {
            (emptyEl.querySelector('.no-ways') || emptyEl).append(h('a', { class: 'mbt', href: daysHref(`notes/${book}.jsonl`) }, 'Earlier days'));
          }
        })
        .catch(() => {});
    }
  }
  // A day two computers wrote on leads to both, and one that has not come whole says so.
  const marks = () => at.forEach(({ row }) => {
    const id = row.dataset.id === 'today' ? own && own.id : row.dataset.id, c = twoOfDay(id), says = row.querySelector('.db-two');
    if (c && says?.href) return void (says.href = versionHref(c));
    if (!c && says && !says.href && dayLate(id)) return;
    says?.remove();
    if (c || dayLate(id)) row.querySelector('.db-date, div').append(c ? h('a', { class: 'db-two', href: versionHref(c) }, 'Two versions') : h('p', { class: 'db-two' }, 'Still arriving'));
  });
  marks();
  P.stop.push(on('versions:changed', marks));
  P.leaf.append(scroll);
  if (writing || (days.length && !one)) P.leaf.append(h('h1', { class: 'sr-only' }, only === 'marks' ? 'Marks' : 'Notes'));
  if (scroll.querySelector('.md-math:not([data-math-done]), pre[data-lang="mermaid"]:not([data-mermaid-done])')) {
    import('./enhance.js').then(m => m.enhance(scroll)).catch(() => {});
  }
  const edge = !order || order === 'reverse' || order === 'chronological' ? foreEdge(P, scroll, at) : null;
  if (only === 'marks' && days.length) {
    let shown = P.find.value.trim();
    P.narrow = typed => {
      if (typed === shown) return;
      narrow(shown = typed);
      scroll.scrollTop = 0;
      edge?.();
    };
    P.stop.push(() => light([], ''));
  }
  if (entry) {
    const row = scroll.querySelector(`[data-id="${CSS.escape(entry)}"]`);
    if (row) {
      row.classList.add('found');
      P.stop.push(standAt(scroll, row));
    }
  }
  if (held) scroll.querySelector('.today .db-write')?.focus({ preventScroll: true });
  /* You came here to write: the caret is at the end of today. Until you do something with it the page is not being
     written on, and what comes from elsewhere, a quick note for one, still finds its place on it (live.js, shell.js). */
  const onLine = () => P.leaf.contains(document.activeElement) && document.activeElement.matches('textarea'),
    ready = is => (is === undefined ? 'ready' in P.leaf.dataset && onLine() : void P.leaf.toggleAttribute('data-ready', is));
  let onIts = false; // the way there: its words are being fetched
  // again: the page was drawn once more, and where you are on it is not touched.
  const begin = again => {
      const box = scroll.querySelector('.today .db-write'),
        there = () => ready(onLine());
      if (!box) {
        const sheet = scroll.querySelector('.today .sheet');
        if (!sheet?.goOn) return Promise.resolve();
        onIts = true;
        return sheet.goOn(again).then(there).finally(() => (onIts = false));
      }
      box.focus({ preventScroll: true });
      box.setSelectionRange(box.value.length, box.value.length);
      there();
      return Promise.resolve();
    },
    // A key of the app's own, Alt and a letter, is not writing.
    touched = e => /^(Shift|Control|Alt|Meta)$/.test(e.key) || (e.type === 'keydown' && e.altKey && !e.ctrlKey) || ready(false);
  for (const over of ['keydown', 'pointerdown', 'input']) P.leaf.addEventListener(over, touched, true);
  if (writing && waiting === address) begin(true);
  // Left open overnight, the page turns when you come back to it.
  const turn = () => iso() !== today && (ready() || !P.leaf.contains(document.activeElement)) && redraw();
  addEventListener('focus', turn);

  // Redraw when an entry is added outside this page (for instance from the quick-note slip),
  // without interrupting anything currently being typed here.
  let stale = false;
  // Empty, and never written in since it was drawn: a box you emptied still has your words to undo.
  const emptyBox = () => (document.activeElement?.matches('.db-write:not([data-typed])') && !document.activeElement.value ? document.activeElement : null);
  const editingHere = () =>
    !ready() &&
    Boolean(
      P.leaf.contains(document.activeElement) &&
      !emptyBox() &&
      document.activeElement?.closest?.('textarea, input, [contenteditable="true"], .sheet-edit')
    );
  const offArchive = on('archive:changed', e => {
    const changes = e?.changes || [];
    const hasNotes = !changes.length || changes.some(ofNotes);
    if (hasNotes && !beside) {
      dailyLoaded = false;
      void loadDailyNotes().then(changed => {
        if (!changed || !P.leaf.isConnected) return;
        if (editingHere()) stale = true;
        else redraw();
      });
    }
    if (changes.length && !changes.some(c => c.kind === 'memory')) return;
    // Opened, and not written on: its words are fetched again with the page.
    if (ready()) for (const c of changes) if (kept.has(c.id) && !unsaved(kept.get(c.id)) && !kept.get(c.id).busy) kept.delete(c.id);
    if (changes.length && changes.every(c => c.kind === 'memory' && (kept.has(c.id) || (fresh && fresh.id === c.id)))) return;
    if (editingHere()) {
      stale = true;
      return;
    }
    redraw();
  });
  if (!beside && !dailyLoaded) {
    void loadDailyNotes().then(changed => {
      if (!changed || !P.leaf.isConnected) return;
      if (editingHere()) stale = true;
      else redraw();
    });
  }
  const onFocusOut = () => {
    if (!stale) return;
    queueMicrotask(() => {
      if (stale && P.leaf.isConnected && !editingHere()) {
        stale = false;
        redraw();
      }
    });
  };
  P.leaf.addEventListener('focusout', onFocusOut);
  P.stop.push(() => {
    // Not when you have gone to a field elsewhere meanwhile: a question, or Find.
    if (ready() || (onIts && !document.activeElement?.matches('textarea, input, [contenteditable=true]'))) {
      waiting = address;
      queueMicrotask(() => (waiting = null));
    }
    const box = emptyBox();
    if (box && P.leaf.contains(box)) {
      cursor = address;
      queueMicrotask(() => (cursor = null)); // only for the drawing that follows at once
    }
    removeEventListener('focus', turn);
    offArchive();
    P.leaf.removeEventListener('focusout', onFocusOut);
  });
  return { begin: writing ? () => begin() : () => null };
}
/** Puts days in the order an agent asked for, and says what each is headed by. */
function grouped(days, order) {
  if (order === 'kind') {
    const kind = x => (x.a ? 'In your books' : x.daily ? 'Daily notes' : (x.m.kind || 'journal').replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()));
    days.sort((x, y) => kind(x).localeCompare(kind(y)));
    return x => (x.id === 'today' ? monthOf(x.date) : kind(x));
  }
  if (order === 'count' || order === 'title') {
    const n = {},
      of = x => (x.a && x.a.workId) || '',
      name = id => (A.get(id) || {}).title || id;
    for (const x of days) n[of(x)] = (n[of(x)] || 0) + 1;
    days.sort((x, y) => (order === 'count' && n[of(y)] - n[of(x)]) || name(of(x)).localeCompare(name(of(y))));
    return x => (of(x) ? name(of(x)) : monthOf(x.date));
  }
  return x => monthOf(x.date);
}
export const isYours = m => !m.turns && (!m.voice || ['human', 'you', 'owner'].includes(m.voice));
/** What it is called, unless that is its day, or what it begins with itself. */
const titleOf = (m, text = '') => {
  const bare = s => s.replace(/[*_=~`[\]]/g, '').trim(),
    first = /^\s*#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(text);
  return calledOf(m) && bare(m.title) !== bare(first?.[1] || '') ? h('h3', null, m.title) : null;
};
/** The words of a day as you have them now. */
export const wordsOf = m => {
  const k = kept.get(m.id);
  return k && (unsaved(k) || !m.text) ? k.text : (m.text || []).join('\n\n');
};
/** The day that [[2026-12-22]], [[Daily/2026-12-22 Tuesday]] or a path written for the web means: your days stand here, and not
    among the notes. server/notes/days-here.mjs asks the same of the files. */
export function dayAt(target) {
  const path = written(target.split('#')[0].trim().replace(/\.markdown$/i, '')),
    [, date, rest] = /(?:^|\/)(\d{4}-\d\d-\d\d)(?:[\s._-]+([^/]+))?$/.exec(path) || [],
    days = date ? A.memories.filter(m => m.date === date && isYours(m)) : [];
  if (!date) return dayCalled(path, A.memories.filter(isYours));
  if (rest && !/^[a-z]+day$/i.test(rest)) return days.find(m => m.title === rest) || null;
  return days.find(m => m.title !== longDate(date)) || days[0] || null;
}
export const toDay = m => '#human-memory/' + m.id;
/** Opens the note a day links to. */
async function follow(target, triggerEl = null) {
  const at = await api('GET', '/api/notes/resolve?' + new URLSearchParams({ target })).catch(() => null),
    day = dayAt(target);
  if (at && at.resolvedPath) go('#human-memory/n/' + enc(at.resolvedPath) + spotAt(placeAfter(target, at.resolvedPath)));
  else if (at?.chapter) go('#studio/' + at.chapter.id);
  else if (at?.book) go(at.book.textId ? '#reader/' + at.book.textId + (at.book.blockId ? '?at=' + encodeURIComponent(at.book.blockId) : '') : openTarget(at.book.workId));
  else if (at?.bookCandidates?.length) {
    const items = at.bookCandidates.map(b => ({
      label: [b.short || b.title, b.author, b.year || b.edition].filter(Boolean).join(' · '),
      act: () => go(b.textId ? '#reader/' + b.textId + (b.blockId ? '?at=' + encodeURIComponent(b.blockId) : '') : openTarget(b.workId)),
    }));
    if (triggerEl?.isConnected) openMenu(triggerEl, items, { label: 'Choose a book' });
    else if (location.hash.startsWith('#human-memory')) openMenu(null, items, { label: 'Choose a book' });
  }
  else if (day) go(toDay(day));
  else toast(`There is no note called ${target.split('#')[0]}.`);
}
/** [them](../People/Ana%20M.md) is the note [[People/Ana M]]. */
const written = u => {
  try {
    u = decodeURIComponent(u);
  } catch {} // a % that stands for itself
  return u.replace(/^(\.\.?\/)+/, '').replace(/\.md(?=#|$)/i, '');
};
export const plain = {
  link: (t, s) => h('a', { class: 'wl', href: '#human-memory', onclick: e => (e.preventDefault(), follow(t, e.currentTarget)) }, s),
  tag: t => '#' + t,
  address: (u, kids) =>
    /^[a-z]+:/i.test(u) ? h('a', { href: u, target: '_blank', rel: 'noreferrer noopener' }, kids) : u.startsWith('#') ? h('span', null, kids) : plain.link(written(u), kids),
  embed: (t, alt) => inDay(t, alt, plain.link),
  tick() {},
};

/** How the words of a day of yours are drawn. What a day asks of your notes is asked by a page with the day for its name. */
function onDay(P, date) {
  const asks = { path: date + '.md', props: {}, tags: [], links: [], embeds: [], size: 0, mtime: 0 };
  return {
    ...plain,
    tag: t => h('button', { type: 'button', class: 'md-tag', onclick: () => P.seek('#' + t) }, '#' + t),
    base: (words, how) => writtenBase(words, asks, plain, how),
    blanks: true,
  };
}
/** Your own words on a day: a page until you press it, then the same page under your hands. */
function yours(P, m) {
  const text = wordsOf(m),
    label = 'Your words, ' + longDate(m.date || iso()),
    ctx = onDay(P, m.date || iso());
  const still = h('div', { class: 'sheet', tabindex: '0', role: 'group', 'aria-label': label });
  still.append(
    ...blocksOf(text).map(b => {
      const el = draw(b, text, ctx);
      el.classList.add('md-block');
      return el;
    }),
  );
  direct(still.children);
  still.append(h('div', { class: 'sheet-end' }));
  let now = null; // the same day under your hands
  const boxes = el => [...el.querySelectorAll('.md-box:not(:disabled)')]; // of what is only shown none can be ticked
  const open = async (at, box = -1, wanted = () => !document.activeElement?.closest?.('[role="menu"], .menu-list'), stays = false) => {
    // What you pressed, and how high it stood then: the day may stand elsewhere by the time its file is here.
    const pressed = at ? [...still.children].findLastIndex(x => (at.target === still ? !x.hidden && x.getBoundingClientRect().top <= at.clientY : x.contains(at.target))) : -1,
      stood = still.children[pressed]?.getBoundingClientRect().top;
    let k;
    try {
      k = await opened(m.id);
    } catch (e) {
      toast(e.message);
      return;
    }
    if (now) return boxes(now)[box]?.click(); // one more box, while it was on its way
    if (!still.isConnected || !wanted()) return;
    const s = sheet({ text: k.text, ctx, tell: toast, onChange: (t, opts) => write(k, t, opts), complete: noteNames });
    k.open = true;
    P.stop.push(() => {
      s.close();
      s.destroy();
      k.open = false;
    });
    // Left with Escape, it is reached and written in again as it was before it was opened.
    s.el.tabIndex = 0;
    s.el.setAttribute('role', 'group');
    s.el.setAttribute('aria-label', label);
    s.el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target !== s.el || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      e.preventDefault();
      s.el.lastChild.click();
    });
    const top = still.children[pressed]?.getBoundingClientRect().top;
    // Pictures and diagrams that are drawn already are taken along, and what you pressed stays where it is.
    const drawn = el => [...el.querySelectorAll('pre[data-lang="mermaid"], .md-math, .md-embed:is([data-kind="image"], [data-kind="shown"])')],
      same = s => s.replace(/\s+/g, ' ').trim(),
      had = same(k.text) === same(text) ? drawn(still) : [];
    drawn(s.el).forEach((el, i, all) => {
      if (had.length !== all.length) return;
      if (el.parentNode === s.el) Object.assign(had[i], { reads: el.reads }).dataset.i = el.dataset.i;
      el.replaceWith(had[i]);
    });
    const keyboard = boxes(still).indexOf(document.activeElement), days = still.closest('.scroller'), stoodAt = days && inSight(days);
    inRow.set(still.closest('.db-day'), k);
    still.replaceWith((now = s.el));
    boxes(now)[keyboard]?.focus({ preventScroll: true });
    if (box >= 0) return boxes(now)[box]?.click();
    if (!at) {
      s.el.lastChild.click();
      if (stays && days) putBack(days, stoodAt); // the page was drawn again: you may be reading further down
      return;
    }
    const it = s.el.children[pressed];
    if (it) P.leaf.querySelector('.db').scrollTop += it.getBoundingClientRect().top - top;
    // Where the day cannot be scrolled so far, under a heading that was not shown, it is still what you pressed.
    const y = at.clientY + (it ? it.getBoundingClientRect().top - stood : 0);
    let under = document.elementFromPoint(at.clientX, y);
    if (under === s.el) under = [...s.el.children].findLast(x => x.getBoundingClientRect().top <= y); // between two paragraphs
    (under && s.el.contains(under) ? under : it || s.el.lastChild).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: at.clientX, clientY: y }),
    );
  };
  // A box is ticked where it stands, open or not.
  still.addEventListener(
    'click',
    e => {
      const box = e.target.closest('.md-box');
      if (!box) return;
      e.stopPropagation();
      open(null, boxes(still).indexOf(box));
    },
    true,
  );
  still.addEventListener('click', e => {
    if (!e.target.closest('a, .md-tag') && getSelection().isCollapsed) open(e);
  });
  still.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.target !== still) return;
    e.preventDefault();
    open();
  });
  // The date stands beside the day already. A heading that says it once more is there when you write.
  const head = still.firstElementChild;
  if (still.children.length > 2 && /^H\d$/.test(head.tagName) && onlyDate(head.textContent, m.date || iso())) head.hidden = true;
  /** Opens it at its end, unless you have gone to something else meanwhile. */
  still.goOn = stays => {
    const from = document.activeElement;
    return open(null, -1, () => {
      const at = document.activeElement;
      return at === from || !at || at === document.body || at.id === 'main';
    }, stays);
  };
  return h('div', { class: 'db-text' }, titleOf(m, text), still);
}
/** A letter you were sent, or a conversation: whoever said it is named, and nothing in it can be written over. */
function theirs(m) {
  const people = (A.meta && A.meta.correspondents) || [],
    you = who => ['you', 'human', 'owner'].includes(who);
  const name = who => (you(who) ? 'You' : (people.find(p => p.id === who) || {}).name || agentName(who) || who);
  const from = !m.turns && (m.with ? name(m.with) : null);
  return h(
    'div',
    { class: 'db-text' },
    titleOf(m),
    from ? h('p', { class: 'db-who' }, from) : null,
    m.turns
      ? m.turns.map(t => {
          const agent = AGENTS.includes(t.who);
          return h(
            'div',
            { class: 'db-turn ' + (agent ? 'mk-agent' : you(t.who) ? 'mk-you' : 'mk-correspondent'), 'data-agent': agent ? t.who : null },
            h('p', { class: 'db-who' }, name(t.who)),
            h('p', null, inline(t.text || '', plain)),
          );
        })
      : h(
          'div',
          { class: 'mk-correspondent' },
          (m.text || []).map(p => h('p', null, inline(p, plain))),
        ),
  );
}
/** The marks of one day by book, the book you marked last first, and in each as you read it. A book you have not opened
    since the app began has only its marked chapters here: they stand in their order among all texts. */
function asRead(days) {
  const first = new Map(),
    chapter = new Map(A.texts.map((t, i) => [t.id, i])),
    of = x => x.date + ' ' + x.a.workId,
    // A note at the foot has no number of its own among the paragraphs: it comes after them.
    at = ({ a }) => [chapter.get(a.textId) ?? -1, a.target === a.textId ? 0 : +(/:(\d+)$/.exec(a.target || a.block || '')?.[1] ?? Infinity), a.start || 0];
  for (const id of new Set(days.map(x => x.a.workId))) if (A.get(id) && A.isWorkTextsLoaded(id)) (A.get(id).anchorTexts || []).forEach((t, i) => chapter.set(t, i));
  days.forEach((x, i) => first.has(of(x)) || first.set(of(x), i));
  days.sort((x, y) => {
    const [p, q] = [at(x), at(y)];
    return first.get(of(x)) - first.get(of(y)) || p[0] - q[0] || (p[1] === q[1] ? 0 : p[1] - q[1]) || p[2] - q[2] || counted.compare(x.id, y.id);
  });
}
/** What you wrote beside a book, with the words it was written beside. source: where the book is named, 'under' the words,
    'over' them, or 'said' already. A note without words of the book leads to its place by the name in any case. */
function inBook(a, alone, source = 'under') {
  const w = A.get(a.workId) || {},
    t = A.get(a.textId) || {},
    href = hrefFor(a.id) || '#reader/' + (a.textId || a.workId),
    quote = a.quote || a.text || '';
  const chName = chapterNameAt(w, { textId: a.textId, block: a.target || a.block }, t);
  const where = [alone ? null : w.short || w.title, chName && chName !== w.short && chName !== w.title ? chName : null]
    .filter(Boolean)
    .join(' · ');
  const row = h(
    'div',
    { class: 'db-note', ...runs(a.note || quote || '') },
    source === 'over' ? h('a', { class: 'db-from', href: quote ? '#reader/' + (a.textId || a.workId) : href }, where || 'Open') : null,
    quote ? h('a', { class: 'db-quote', href }, h('q', { class: 'mk-book' }, quote)) : null,
    a.note ? h('p', { class: 'mk-you' }, a.note) : null,
  );
  row.append(
    h('div', { class: 'live-hn-actions db-do' }, source === 'under' || (source === 'said' && !quote) ? h('a', { class: 'db-from', href }, where || 'Open') : null, noteActions(a, row, redraw)),
  );
  return row;
}

/** What can be done with a day of yours: its weekday is the button. A second entry of a day has no weekday, and
    shows a mark when you are on it. */
function dayMenu(row, day, weekday) {
  const now = () => inRow.get(row)?.id || day; // what you write there can have a file of its own since
  const copy = (id = now()) =>
    // A box may be open on it, so what the file says is not taken for something you have seen there.
    (busy(id) ? Promise.resolve({ body: kept.get(id).text }) : api('GET', place(id))).then(
      ({ body }) => useAsTemplate('day', { name: '', content: body, fromEntry: id }), // its title is its date, which names no template
      e => toast(e.message),
    );
  const earlier = async () => { // what you have just written goes first
    const id = now(),
      k = kept.get(id);
    if (!k || !(unsaved(k) || k.busy)) return go(daysHref(id));
    await send(k);
    for (let i = 0; k.busy && i < 40; i++) await new Promise(r => setTimeout(r, 50));
    if (unsaved(k)) await send(k);
    go(daysHref(k.id));
  };
  const items = [
    { label: 'Earlier days', act: earlier },
    { label: 'Use as a template', act: () => copy() },
  ];
  const said = row.querySelector('.db-date > span'),
    button = h('button', { type: 'button', class: 'db-then' + (said ? ' is-day' : ''), 'aria-label': said ? weekday + ', this day' : 'This day', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: e => openMenu(e.currentTarget, items, { label: 'This day' }) }, said ? weekday : arrow());
  if (said) said.replaceChildren(button);
  else row.firstChild.append(button);
}

/** Today is always open to be written on. Its file is made with the first words. */
function writeToday(P, has) {
  const today = iso();
  if (fresh && fresh.date !== today && !fresh.making && (fresh.id || !fresh.text.trim())) fresh = null;
  const made = has || (fresh && fresh.id && fresh.date === today ? { id: fresh.id, date: today, title: longDate(today) } : null);
  const says = made && (kept.has(made.id) ? kept.get(made.id).text : ((A.get(made.id) || {}).text || []).join('\n'));
  if (made && says.trim()) return yours(P, made);
  if (made) fresh = { date: today, text: '', id: made.id, key: freshKey() }; // everything in it was taken out again
  fresh ||= { date: today, text: '', key: freshKey() };
  const f = fresh;
  const box = h('textarea', { class: 'mk-you db-write', rows: 1, placeholder: 'Write', 'aria-label': 'Today', 'data-kept': 'yes', spellcheck: 'true' });
  box.value = f.text || f.given || ''; // given: what a template wrote, kept in a file once you write on it
  const fit = () => {
    box.style.height = 'auto';
    box.style.height = box.scrollHeight + 'px';
  };
  const names = offer('day', {
    start: !made && !box.value && !f.cleared, // what you took out stays out
    empty: () => box.isConnected && !box.value.trim(),
    vars: () => ({ date: today, title: today }),
    give: (text, at, own, which, template, startClosed = false) => {
      hold();
      const here = document.activeElement === box;
      const page = asPage('');
      f.given = text; // kept in a file once you write on it
      f.startClosed = Boolean(startClosed);
      page.fill(text, at, own && !here);
    },
    back: () => box.focus(),
  });
  f.has = id => { // today has its file: what can be done with a day of yours can be done with it
    const row = all.closest('.db-day');
    if (row) inRow.set(row, kept.get(id));
    if (row && !row.querySelector('.db-then')) dayMenu(row, id, DAYS[new Date().getDay()]);
  };
  const todayBar = attachFormatBar(box, { say: toast });
  P.stop.push(() => todayBar.destroy());
  let left = null, leftClosed = false; // the page whose template you took back: all of its steps are still there
  box.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && !box.value.trim() && names.first()) e.preventDefault();
    const key = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase();
    if (!left || box.value || !(key === 'y' || (key === 'z' && e.shiftKey))) return;
    e.preventDefault();
    const s = left;
    f.startClosed = leftClosed;
    toPage(s);
    s.undo(true);
    s.back(null); // the page has the keyboard, and no line is open: the next step is still to come
  });
  /* The days below do not move up when the names go. */
  const hold = () => !names.hidden && (box.parentElement.style.minHeight = box.parentElement.offsetHeight + 'px');
  box.addEventListener('input', () => {
    box.dataset.typed = '';
    hold();
    fit();
    names.sync();
    if (box.value) left = null; // you have begun anew
    else (f.cleared = true), (f.given = null);
    wrote(box.value);
    // A link begins: the names of your notes are offered on a page.
    if (box.selectionStart !== box.selectionEnd || !box.value.slice(0, box.selectionStart).endsWith('[[')) return;
    const at = box.selectionStart;
    asPage(box.value).back(at);
    all.querySelector('.md-edit')?.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  /** What stands on the page of today now, to be kept. */
  function wrote(text, opts) {
    grew();
    if (!f.id && text === f.given) return void (f.text = '');
    f.text = text;
    f.keepaliveSent = null;
    if (f.id) {
      // The page was empty, so nothing has to be fetched first: what came into its file since then is not yours to replace.
      if (!kept.has(f.id)) kept.set(f.id, { id: f.id, was: '', text: '' });
      const rec = kept.get(f.id);
      if (f.startClosed) rec.startClosed = true;
      return write(rec, f.text, opts);
    }
    clearTimeout(f.timer);
    if (opts?.immediate) void begin();
    else f.timer = setTimeout(begin, patience(f));
  }
  /** From a template on, and from the first link, today is read as it is written, as every other day is. It stays a page when you
      empty it, with every step to go back; only a template you take back, when nothing is before it, leaves the box and the names again. */
  function asPage(text) {
    let given = null, back = false; // what the template wrote, and whether a step back is under way
    const s = sheet({ text, ctx: onDay(P, today), complete: noteNames, label: 'Today', tell: toast, onChange: (now, opts) => {
      given ??= f.given;
      [f.cleared, f.given] = [!now, now && now === given ? given : null];
      wrote(now, opts);
      if (!now && back) queueMicrotask(() => s.el.isConnected && !s.text() && s.atFirst() && toBox(s));
    } });
    s.el.addEventListener('keydown', e => {
      back = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z';
    }, true);
    s.el.goOn = () => Promise.resolve(s.start());
    P.stop.push(() => (s.close(), s.destroy()));
    toPage(s);
    return s;
  }
  function toPage(s) {
    todayBar.hide();
    left = null;
    f.page = true;
    box.replaceWith(s.el);
    all.classList.add('db-text');
    names.hidden = true;
  }
  function toBox(s) {
    const here = s.el.contains(document.activeElement) || document.activeElement === document.body;
    s.close();
    left = s;
    leftClosed = Boolean(f.startClosed);
    [f.page, box.value] = [false, ''];
    s.el.replaceWith(box);
    all.classList.remove('db-text');
    fit();
    names.sync();
    if (here) box.focus({ preventScroll: true });
  }
  const all = h('div', { class: 'db-new' }, box, names);
  if (f.page && box.value) asPage(box.value);
  return all;
}
/** Puts you at a day, and keeps you there while the days before it still change their height: typefaces come, and pictures.
    What you do yourself ends it. Returns what ends it too. */
function standAt(scroll, row) {
  let at;
  const stand = () => { scroll.scrollTop = row.offsetTop - 60; at = scroll.scrollTop; },
    grown = new ResizeObserver(() => (scroll.scrollTop === at ? stand() : end())),
    yours = ['wheel', 'pointerdown', 'keydown', 'touchstart'],
    enough = setTimeout(() => end(), 4000);
  const end = () => { grown.disconnect(); clearTimeout(enough); for (const e of yours) removeEventListener(e, end, true); };
  for (const e of yours) addEventListener(e, end, { capture: true, passive: true });
  stand();
  for (let day = row; day; day = day.previousElementSibling) grown.observe(day);
  return end;
}
/* The closed book seen from the side: one line for each day you wrote, as long as what you wrote. Returns what draws it again. */
function foreEdge(P, scroll, days) {
  let first = null, lastH = -1; // the newest day with a line, and the last edge height drawn
  const to = row => (scroll.scrollTop = row === first ? 0 : row.offsetTop - 60),
    edge = h('div', { class: 'fe' }),
    draw = () => {
      if (!edge.isConnected) return;
      lastH = edge.clientHeight;
      edge.replaceChildren();
      P.lines = [];
      const at = days.map(x => ({ ...x, size: x.size() })).filter(x => x.size); // a day with nothing on it yet has no line
      if (at.length < 2) return;
      first = at[0].row;
      const years = new Set(at.map(x => x.date.slice(0, 4))).size,
        room = Math.max(40, edge.clientHeight - years * 30),
        each = Math.max(1, Math.ceil((at.length * 3.4) / room)),
        months = new Set(at.map(x => x.date.slice(0, 7))).size,
        named = at.length * 3.4 + months * 22 < room, // each month by its name, when there is room
        jump = (cls, say, row) =>
          h('button', {
            type: 'button',
            class: cls,
            onclick: e => {
              to(row);
              if (e.detail) return; // by keyboard you go there too, and to the day itself where there is nothing to press
              const first = row.querySelector('a[href], button, textarea, [tabindex="0"]') || Object.assign(row, { tabIndex: -1, role: 'group', ariaLabel: longDate(row.dataset.date) });
              first.focus({ preventScroll: true });
            },
          }, say),
        most = Math.max(...at.map(x => x.size), 1);
      let year = '',
        mo = '';
      for (let i = 0, some; i < at.length; i += some.length) {
        const d = at[i].date;
        some = at.slice(i, i + each);
        const turns = some.findIndex(x => x.date.slice(0, 4) !== d.slice(0, 4)); // every year has a line of its own
        if (turns > 0) some = some.slice(0, turns);
        if (d.slice(0, 4) !== year) {
          year = d.slice(0, 4);
          edge.append(jump('fe-year', year, some[0].row));
        }
        const starts = d.slice(0, 7) !== mo;
        if (named && starts) edge.append(jump('fe-year fe-month', MONTHS[+d.slice(5, 7) - 1], some[0].row));
        const size = Math.max(...some.map(x => x.size)),
          line = h('i', {
            class: starts && each === 1 && !named ? 'first' : null,
            'data-days': some.map(x => x.row.dataset.id).join(' '), // for what a theme draws there
            style: { width: 14 + 86 * Math.sqrt(size / most) + '%' },
          });
        mo = d.slice(0, 7);
        P.lines.push({ line, some });
        edge.append(line);
      }
      where();
    };
  const where = () => {
    const a = scroll.scrollTop,
      z = a + scroll.clientHeight;
    for (const { line, some } of P.lines || [])
      line.classList.toggle(
        'on',
        some.some(x => x.row.offsetTop < z - 40 && x.row.offsetTop + x.row.offsetHeight > a + 40),
      );
  };
  const tip = h('span', { class: 'fe-tip', hidden: true }),
    nearest = y =>
      (P.lines || []).reduce((best, l) => {
        const r = l.line.getBoundingClientRect(),
          d = Math.abs(r.top - y);
        return !best || d < best.d ? { d, l, r } : best;
      }, null);
  edge.addEventListener('pointermove', e => {
    if (e.target.closest('.fe-year')) {
      tip.hidden = true;
      return;
    }
    const n = nearest(e.clientY);
    if (!n) return;
    const d = dayOf(n.l.some[0].date);
    tip.textContent = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
    tip.hidden = false;
    tip.style.top = n.r.top - P.side.getBoundingClientRect().top + 'px';
    if (e.buttons) to(n.l.some[0].row);
  });
  edge.addEventListener('pointerleave', () => {
    tip.hidden = true;
  });
  edge.addEventListener('pointerdown', e => {
    if (e.target.closest('.fe-year')) return;
    const n = nearest(e.clientY);
    if (n) to(n.l.some[0].row);
  });
  scroll.addEventListener('scroll', where, { passive: true });
  P.side.append(edge, tip);
  const watch = new ResizeObserver(() => { if (edge.clientHeight !== lastH) draw(); });
  watch.observe(edge);
  let soon = 0;
  const later = (grew = () => {
    clearTimeout(soon);
    soon = setTimeout(() => edge.contains(document.activeElement) || draw(), 250);
  });
  P.stop.push(() => {
    watch.disconnect();
    clearTimeout(soon);
    if (grew === later) grew = noop;
  });
  return draw;
}
