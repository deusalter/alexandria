/* What something else writes to the archive while this window is open: another window, an agent, your own
   editor. The server tells of it (GET /api/events); it is read here, and the open place is drawn again as
   soon as that cannot take anything from under your hands. What this window writes, it already knows. */
import { askOpen } from './ask.js';
import { A, WINDOW, api, refresh } from './archive.js';
import { afterYou, emit, on, pressing } from './bus.js';
import { PAGE, inPage, pageAll, pageOne } from './dom.js';
import { redraw } from './router.js';
import { searching } from './search.js';
import { state } from './state.js';
import { store } from './store.js';

// What the page holds. Remembered settings and the files of your notes folder are not part of it. The note and the
// manuscript you have open follow their own files: they are told of every change at once ('elsewhere').
const HELD = new Set(['work', 'text', 'annotation', 'manuscript', 'memory', 'summons']);
const GATHER = 250; // one saving often touches several files

// The first time an archive is indexed, the server tells of every book, many times a second, for as long as that takes.
// The page was read as it opened and shows every book already, so it is read again when the server has finished, and in
// between only now and then, further apart each time: each reading draws the shelf anew under your eyes.
const indexing = () => Boolean(A.meta && A.meta.indexing && A.meta.indexing.active);
let readAt = Date.now(), apart = 4000;
/** Whether what came can wait for the indexing to end: news of books can, what you wrote somewhere else cannot. */
async function early() {
  if (!indexing() || Date.now() - readAt >= apart || news.some(c => c.kind !== 'work' && c.kind !== 'text')) return false;
  return api('GET', '/api/health').then(h => Boolean(h.indexing), () => true);
}

let news = [];       // changes told of and not read yet
let all = false;     // some were missed: read everything
let timer = null, revision = null, reached = false; // reached: the server is there

/** Whether something is in your hands that drawing again would take away. The places draw themselves again when
    the archive is read, so while this holds it is not read either: what came is kept until you are done. */
function busy() {
  if (!state.route || askOpen() || searching()) return true; // no route: the window is only opening
  const { surface } = state.route;
  if (surface === 'studio') return inHand('.desk-beside'); // the manuscript has its words from the server, not from what is read here (studio/draft.js)
  if (surface === 'human-memory' && !days()) return false; // nor is a note, or a folder
  if (surface === 'graph') return !document.querySelector('#main .graph.bare');   // it would begin again from nothing: it is drawn afresh when you come back. With nothing in it, it waits for what comes
  const sel = getSelection();
  return !!(sel && !sel.isCollapsed) || pressing(PAGE)
    || !!pageOne('input:focus, select:focus, [contenteditable]:focus, .ix-find:not(:placeholder-shown), .adding-url-in:not(:placeholder-shown), .menu-list')
    || !!document.querySelector('[role=menu]:not([hidden])')
    // Your days keep your words when the page is drawn again (mind/daybook.js), and a box there you have not written in holds none.
    || pageAll('textarea').some(t => t.checkVisibility() && (t === document.activeElement ? !(t.matches('.days .db-write:not([data-typed])') && !t.value) && !t.closest('[data-ready]') : !t.matches('.days .db-write, .days .md-edit, .bs-note-box')));
}
/** Words chosen, or a note open, in the book beside a manuscript. */
function inHand(where) {
  const el = document.querySelector(where), sel = getSelection();
  return !!el && !el.hidden && ((sel && !sel.isCollapsed && el.contains(sel.anchorNode)) || [...el.querySelectorAll('textarea')].some(t => t.checkVisibility()));
}
/** Notes is open at your days, and not at a note or a folder. */
const days = () => document.querySelector('#main .page.days');
/** Shows what came. The Reader
    changes only the marks that differ; the others are drawn again, with the keyboard where it was. */
function show() {
  if (state.place?.follow) { state.place.follow(); return; }
  if (state.route.surface !== 'library' && !(state.route.surface === 'human-memory' && days())) return;
  const at = inPage(document.activeElement) ? document.activeElement : null;
  const name = x => [x.tagName, x.getAttribute('href') || '', x.getAttribute('aria-label') || x.textContent, x.getAttribute('role')].join('\0');
  const was = at && name(at);
  redraw();
  const same = at && pageAll('a[href], button, [tabindex]').find(x => name(x) === was);
  if (same) same.focus({ preventScroll: true });
}

/** What the open place shows is not so any more, and nobody else will tell it: a title the archive did not take, after you had left the Studio. */
export function drawn() { if (busy()) setTimeout(drawn, 1000); else show(); }

async function read() {
  timer = true; // nothing else sets one while the server is asked, nor while all is read: what comes meanwhile waits for the next reading
  if (await early()) { timer = setTimeout(read, 1000); return; }
  if (!busy()) {
    const changes = news, everything = all;
    news = [];
    all = false;
    try {
      const still = indexing();
      if (await refresh(everything ? [] : changes, { unless: busy })) {
        readAt = Date.now();
        apart = still && indexing() ? Math.min(apart * 2, 16000) : 4000;
        timer = null;
        show();
        if (news.length || all || indexing()) soon(); // the end of the indexing may be told of by nothing
        return;
      }
    } catch (e) {
      console.error(e);
      all = true;
      timer = reached ? setTimeout(read, 3000) : null; // else the stream says when it is back
      return;
    }
    news = [...changes, ...news]; // you began something while it was being read
    all = all || everything;
  }
  // What is in your hands leaves them only when you do something, so until then nothing is looked at again.
  afterYou(1000, read); // timer is set, so soon() leaves it to this
}
const soon = () => { if (!timer) timer = setTimeout(read, GATHER); };

let heard = window.ALEXANDRIA?.meta?.heard || null;  // the last change told of, first the last one before this page was made: which run of the server, and its number there
let pause = 1000;

// A count from a completed batch, also sent on joining the stream. Refresh
// results and links in place when it ends, without replacing an editor.
function reading(count) {
  const slot = document.getElementById('reading-files');
  if (!slot) return;
  const done = count?.indexedNotes ?? count?.files, total = count?.totalNotes ?? count?.total;
  // A rebuild can finish without ever needing a folder counter. Otherwise
  // notes:changed below already asks Search for the final results.
  emit('search:reading', { active: !!count, counted: !slot.hidden, done: done || 0, total: total || 0 });
  if (!total) {
    if (!slot.hidden) {
      slot.hidden = true;
      slot.removeAttribute('data-done');
      slot.textContent = '';
      document.querySelector('#finder .reading-files')?.remove();
      emit('notes:changed', { words: false });
      emit('reading:done');
    } else {
      emit('reading:idle');
    }
    return;
  }
  const name = count.files != null ? 'Reading files' : 'Reading notes';
  slot.hidden = false;
  if (done >= total) slot.dataset.done = 'true';
  else slot.removeAttribute('data-done');
  slot.setAttribute('role', 'progressbar');
  slot.setAttribute('aria-label', name);
  slot.setAttribute('aria-valuenow', done);
  if (slot.getAttribute('aria-valuemax') !== String(total)) slot.setAttribute('aria-valuemax', total);
  slot.textContent = done.toLocaleString('en-US') + ' of ' + total.toLocaleString('en-US') + (count.files != null ? ' files' : ' notes');
  if (searching()) showReading();
}

on('search:open', () => queueMicrotask(showReading));
function showReading() {
  const field = document.querySelector('#finder .fi-field'), slot = document.getElementById('reading-files');
  if (!field || !slot || slot.hidden) return;
  const copy = field.querySelector('.reading-files') || slot.cloneNode(false);
  copy.removeAttribute('id');
  for (const key of ['aria-label', 'aria-valuenow', 'aria-valuemax']) copy.setAttribute(key, slot.getAttribute(key));
  copy.textContent = slot.textContent;
  if (!copy.isConnected) field.querySelector('input').after(copy);
}

let activeStream = null, reconnectTimer = 0, listening = false, listenGen = 0;

/** Listens, and goes on listening: each ticket opens the stream once, so a new one is asked for when it breaks off,
    and the server is told what was heard last, to tell what was missed. */
export async function listen() {
  const gen = ++listenGen;
  listening = true;
  clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  if (activeStream) { try { activeStream.close(); } catch {} activeStream = null; }
  const again = () => {
    if (gen !== listenGen) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(listen, pause);
    pause = Math.min(pause * 2, 15000);
  };
  let ticket;
  try {
    ({ ticket } = await api('POST', '/api/session/ticket?target=events'));
  } catch (e) { again(); return; }
  if (gen !== listenGen) return;
  if (activeStream) { try { activeStream.close(); } catch {} activeStream = null; }
  let stream;
  try {
    stream = new EventSource('/api/events?ticket=' + encodeURIComponent(ticket) + (heard === null ? '' : '&lastEventId=' + encodeURIComponent(heard)));
  } catch (e) { again(); return; }
  activeStream = stream;
  stream.onerror = () => {
    if (activeStream !== stream) { try { stream.close(); } catch {} return; }
    reached = false;
    stream.close();
    activeStream = null;
    again();
  };
  const told = (name, fn) => stream.addEventListener(name, e => {
    if (activeStream !== stream) return;
    fn(JSON.parse(e.data), e.lastEventId);
  });
  const refreshState = () => { store.refresh().then(changed => { if (changed) emit('state:changed'); }).catch(() => {}); };
  told('ready', (r, id) => {
    reading(r.reading);
    pause = 1000; reached = true;
    if (heard === null) heard = id;
    if (all || (revision !== null && r.revision !== revision)) { all = true; soon(); refreshState(); emit('elsewhere', { changes: null }); }
    revision = r.revision;
    if (indexing()) soon(); // it may end before anything more is told
  });
  told('reading', reading);
  told('change', (c, id) => {
    heard = id; revision = c.revision;
    const own = c.clientId === WINDOW;
    emit('elsewhere', { changes: c.changes, own });
    if (own) return;
    if (c.changes.some(x => x.kind === 'state')) refreshState();
    if (c.changes.some(x => x.kind === 'errand')) emit('errands:changed');
    for (const x of c.changes) if (x.kind === 'two') emit('two:changed', x.id);
    if (c.changes.some(x => x.kind === 'proposal')) emit('proposed:changed');
    if (c.changes.some(x => x.kind === 'check')) emit('check');
    for (const x of c.changes) if (x.kind === 'backup') emit('backup', x);
    const held = c.changes.filter(x => HELD.has(x.kind));
    if (held.length) { news.push(...held); soon(); }
  });
  told('reset', (r, id) => { heard = id; all = true; soon(); refreshState(); emit('elsewhere', { changes: null }); emit('errands:changed'); emit('two:changed'); emit('proposed:changed'); });
}

// After a laptop sleeps, a standing EventSource can stall silently until TCP times out. Reconnect on wake and catch up.
window.addEventListener?.('alexandria:wake', () => {
  if (!listening) return;
  pause = 1000;
  all = true;
  void listen();
});
