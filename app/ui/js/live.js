/* What something else writes to the archive while this window is open: another window, an agent, your own
   editor. The server tells of it (GET /api/events); it is read here, and the open place is drawn again as
   soon as that cannot take anything from under your hands. What this window writes, it already knows. */
import { askOpen } from './ask.js';
import { WINDOW, api, refresh } from './archive.js';
import { emit } from './bus.js';
import { redraw } from './router.js';
import { searching } from './search.js';
import { state } from './state.js';

// What the page holds. Remembered settings are not part of it, and the files of your notes folder are told of apart: the open one follows by itself (mind/note.js).
const HELD = new Set(['work', 'text', 'annotation', 'manuscript', 'memory', 'agent-memory', 'summons', 'discovery']);
const GATHER = 250; // one saving often touches several files

let news = [];       // changes told of and not read yet
let all = false;     // some were missed: read everything
let timer = null, revision = null, reached = false; // reached: the server is there

/** Whether something is in your hands that drawing again would take away. The places draw themselves again when
    the archive is read, so while this holds it is not read either: what came is kept until you are done. */
function busy() {
  if (askOpen() || searching()) return true;
  const { surface } = state.route;
  if (surface === 'studio') return false; // only what agents said beside it is followed: it has its words from the server, not from what is read here (studio/draft.js)
  if (surface === 'human-memory' && !days()) return false; // nor is a note, or a folder
  if (surface === 'graph') return true;   // it would begin again from nothing: it is drawn afresh when you come back
  const sel = getSelection();
  return !!(sel && !sel.isCollapsed)
    || !!document.querySelector('#main input:focus, #main select:focus, #main [contenteditable]:focus, #main .ix-find:not(:placeholder-shown), [role=menu]:not([hidden]), #main .menu-list')
    || [...document.querySelectorAll('#main textarea')].some(t => t.checkVisibility() && (t === document.activeElement || !t.matches('.days .db-write, .days .md-edit'))); // those two keep your words when the page is drawn again (mind/daybook.js)
}
/** Notes is open at your days, and not at a note or a folder. */
const days = () => document.querySelector('#main .page.days');
/** Shows what came. Discoveries and Agents' memory have seen to themselves when the archive was read, and the Reader
    changes only the marks that differ; the others are drawn again, with the keyboard where it was. */
function show() {
  if (state.place?.follow) { state.place.follow(); return; }
  if (state.route.surface !== 'library' && !(state.route.surface === 'human-memory' && days())) return;
  const main = document.getElementById('main'), at = main.contains(document.activeElement) ? document.activeElement : null;
  const name = x => [x.tagName, x.getAttribute('href') || x.getAttribute('aria-label') || x.textContent, x.getAttribute('role')].join();
  const was = at && name(at);
  redraw();
  const same = at && [...main.querySelectorAll('a[href], button, [tabindex]')].find(x => name(x) === was);
  if (same) same.focus({ preventScroll: true });
}

async function read() {
  timer = null;
  if (!busy()) {
    const changes = news, everything = all;
    news = [];
    all = false;
    try {
      if (await refresh(everything ? [] : changes, { unless: busy })) {
        show();
        return;
      }
    } catch (e) {
      console.error(e);
      all = true;
      if (reached) timer = setTimeout(read, 3000); // else the stream says when it is back
      return;
    }
    news = [...changes, ...news]; // you began something while it was being read
    all = all || everything;
  }
  timer = setTimeout(read, 1000);
}
/** Notes that were written elsewhere, by their paths, or any of them. Many at once are told of once. */
let notes = new Set(), telling = null;
function tellNotes(paths) {
  if (!paths) notes = null; else if (notes) for (const p of paths) notes.add(p);
  telling ||= setTimeout(() => { const paths = notes; telling = null; notes = new Set(); emit('notes:elsewhere', { paths }); }, GATHER);
}
/** A second version of a page came, or went. */
let differs = null;
const tellSync = () => { differs ||= setTimeout(() => { differs = null; emit('sync'); }, GATHER); };
const soon = () => { if (!timer) timer = setTimeout(read, GATHER); };

let heard = null;  // the last change told of: which run of the server, and its number there
let pause = 1000;

/** Listens, and goes on listening: each ticket opens the stream once, so a new one is asked for when it breaks off,
    and the server is told what was heard last, to tell what was missed. */
export async function listen() {
  const again = () => { setTimeout(listen, pause); pause = Math.min(pause * 2, 15000); };
  let stream;
  try {
    const { ticket } = await api('POST', '/api/session/ticket?target=events');
    stream = new EventSource('/api/events?ticket=' + encodeURIComponent(ticket) + (heard === null ? '' : '&lastEventId=' + encodeURIComponent(heard)));
  } catch (e) { again(); return; }
  stream.onerror = () => { reached = false; stream.close(); again(); };
  const told = (name, fn) => stream.addEventListener(name, e => fn(JSON.parse(e.data), e.lastEventId));
  told('ready', (r, id) => {
    pause = 1000; reached = true;
    if (heard === null) heard = id;
    if (all || (revision !== null && r.revision !== revision)) { all = true; soon(); tellNotes(null); tellSync(); }
    revision = r.revision;
  });
  told('change', (c, id) => {
    heard = id; revision = c.revision;
    if (c.clientId === WINDOW) return;
    const free = c.changes.filter(x => x.kind === 'note-doc' && x.relPath);
    if (free.length) tellNotes(free.map(x => x.relPath));
    if (c.changes.some(x => x.kind === 'sync')) tellSync();
    const held = c.changes.filter(x => HELD.has(x.kind));
    if (held.length) { news.push(...held); soon(); }
  });
  told('reset', (r, id) => { heard = id; all = true; soon(); tellNotes(null); tellSync(); });
}
