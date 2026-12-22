/* What something else writes to the archive while this window is open: another window, an agent, your own
   editor. The server tells of it (GET /api/events); it is read here, and the open place is drawn again as
   soon as that cannot take anything from under your hands. What this window writes, it already knows. */
import { isAsking } from './ask.js';
import { A, WINDOW, api, refresh } from './archive.js';
import { on } from './bus.js';
import { redraw } from './router.js';
import { state } from './state.js';

// What the page holds. Remembered settings and the files of your notes folder are not part of it.
const HELD = new Set(['work', 'text', 'annotation', 'manuscript', 'memory', 'agent-memory', 'summons']);
const GATHER = 250; // one saving often touches several files

let news = [];       // changes told of and not read yet
let all = false;     // some were missed: read everything
let timer = null, behind = false, retry = null, revision = null;

/** Whether drawing again now would take away words being written, a selection, an answer or an open menu. */
function busy() {
  const sel = getSelection();
  return isAsking() || (sel && !sel.isCollapsed) || !!document.querySelector('#main textarea, #main input:focus, #main [contenteditable]:focus, [role=menu]:not([hidden]), #main .menu-list');
}
/** Whether what changed is on the open page. The Graph and Discoveries listen for themselves; Studio holds what you are writing. */
function shown(changes, everything) {
  const { surface, arg } = state.route;
  if (['library', 'human-memory', 'agent-memory'].includes(surface)) return true;
  if (surface !== 'reader') return false;
  const open = A.get(arg), book = open && (open.workId || open.id);
  return everything || !open || changes.some(c => c.id === arg || c.textId === arg || c.workId === book);
}
/** Draws the open place again, with the keyboard where it was. */
function draw() {
  clearTimeout(retry);
  if (!behind) return;
  if (busy()) { retry = setTimeout(draw, 1000); return; }
  behind = false;
  const main = document.getElementById('main'), at = main.contains(document.activeElement) ? document.activeElement : null;
  const href = at && at.getAttribute('href');
  redraw();
  if (href) { const same = [...main.querySelectorAll('a[href]')].find(a => a.getAttribute('href') === href); if (same) same.focus({ preventScroll: true }); }
}

async function read() {
  timer = null;
  const changes = news, everything = all;
  news = [];
  all = false;
  try {
    await refresh(changes);
    if (shown(changes, everything)) behind = true;
    draw();
  } catch (e) { // the server is away: the stream says when it is back, and what was missed
    console.error(e);
    all = true;
  }
}
const soon = () => { if (!timer) timer = setTimeout(read, GATHER); };

let heard = null;  // the number of the last change told of
let pause = 1000;

/** Listens, and goes on listening: each ticket opens the stream once, so a new one is asked for when it breaks off,
    and the server is told what was heard last, to tell what was missed. */
export async function listen() {
  const again = () => { setTimeout(listen, pause); pause = Math.min(pause * 2, 15000); };
  let stream;
  try {
    const { ticket } = await api('POST', '/api/session/ticket?target=events');
    stream = new EventSource('/api/events?ticket=' + encodeURIComponent(ticket) + (heard === null ? '' : '&lastEventId=' + heard));
  } catch (e) { again(); return; }
  stream.onerror = () => { stream.close(); again(); };
  const told = (name, fn) => stream.addEventListener(name, e => fn(JSON.parse(e.data)));
  told('ready', r => {
    pause = 1000;
    if (heard === null) heard = r.seq;
    if (all || (revision !== null && r.revision !== revision)) { all = true; soon(); }
    revision = r.revision;
  });
  told('change', c => {
    heard = c.seq; revision = c.revision;
    if (c.clientId === WINDOW) return;
    const held = c.changes.filter(x => HELD.has(x.kind));
    if (held.length) { news.push(...held); soon(); }
  });
  told('reset', r => { heard = r.seq; all = true; soon(); });
}
on('route', () => { behind = false; }); // drawn anyway
