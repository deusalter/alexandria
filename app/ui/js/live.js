/* What something else writes to the archive while this window is open: another window, an agent, your own
   editor. The server tells of it (GET /api/events); it is read here, and the open place is drawn again as
   soon as that cannot take anything from under your hands. What this window writes, it already knows. */
import { askOpen } from './ask.js';
import { A, WINDOW, api, refresh } from './archive.js';
import { redraw } from './router.js';
import { searching } from './search.js';
import { state } from './state.js';

// What the page holds. Remembered settings and the files of your notes folder are not part of it.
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
  if (surface === 'studio') return false; // it holds what you are writing, and is never drawn again from here
  if (surface === 'graph') return true;   // it would begin again from nothing: it is drawn afresh when you come back
  const sel = getSelection();
  return !!(sel && !sel.isCollapsed)
    || !!document.querySelector('#main input:focus, #main select:focus, #main [contenteditable]:focus, [role=menu]:not([hidden]), #main .menu-list')
    || [...document.querySelectorAll('#main textarea')].some(t => t.checkVisibility());
}
/** Whether what changed is on the open page. Discoveries and Agents' memory see to themselves when the archive is read. */
function shown(changes, everything) {
  const { surface, arg } = state.route;
  if (['library', 'human-memory'].includes(surface)) return true;
  if (surface !== 'reader') return false;
  const open = A.get(arg), book = open && (open.workId || open.id);
  const beside = c => c.kind === 'summons' && JSON.stringify((A.summons.find(s => s.id === c.id) || {}).anchor || '').includes(arg); // an answer in its margin
  return everything || !open || changes.some(c => c.id === arg || c.textId === arg || c.workId === book || beside(c));
}
/** Draws the open place again, with the keyboard where it was. */
function draw() {
  const main = document.getElementById('main'), at = main.contains(document.activeElement) ? document.activeElement : null;
  const href = at && at.getAttribute('href');
  redraw();
  if (href) { const same = [...main.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === href); if (same) same.focus({ preventScroll: true }); }
}

async function read() {
  timer = null;
  if (!busy()) {
    const changes = news, everything = all;
    news = [];
    all = false;
    try {
      if (await refresh(everything ? [] : changes, { unless: busy })) {
        if (shown(changes, everything)) draw();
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
    if (all || (revision !== null && r.revision !== revision)) { all = true; soon(); }
    revision = r.revision;
  });
  told('change', (c, id) => {
    heard = id; revision = c.revision;
    if (c.clientId === WINDOW) return;
    const held = c.changes.filter(x => HELD.has(x.kind));
    if (held.length) { news.push(...held); soon(); }
  });
  told('reset', (r, id) => { heard = id; all = true; soon(); });
}
