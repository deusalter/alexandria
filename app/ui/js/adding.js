/* Adding books, papers and folders of them. The files wait in the archive's own queue, so you can go on reading,
   or close the window; what could not be added stays in a list until you have said what to do with it. */
import { api, refresh } from './archive.js';
import { h } from './dom.js';
import { openMenu } from './menu.js';
import { count, toast } from './pieces.js';
import { go, redraw, replace } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { hearServer } from './stream.js';

const KINDS = ['.epub', '.pdf', '.docx', '.md', '.markdown', '.txt', '.html', '.htm', '.xhtml', '.csv', '.sqlite'];
const readable = name => KINDS.some(k => name.toLowerCase().endsWith(k));
const hidden = name => /^\.|^(node_modules|__MACOSX)$/.test(name); // what a program keeps for itself in a folder of yours

// ---------- the queue ----------
const queue = new Map();  // id → { id, filename, state, same, error }, as the server says
const over = new Set();   // ids of those that are on the shelf, or were let go: nothing more is heard of them
let sending = [], onWay = null; // [{ file, into }] not yet with the server, and the one going there
let added = [], stopped = false, events = null, closing = 0, fresh = 0;
let hlSummary = { files: 0, placed: 0, waiting: 0, duplicates: 0, works: new Set() };
let hlDirty = false;
let line = null;          // draws the line above the shelf, while there is one
const active = () => [...queue.values()].filter(x => x.state === 'waiting' || x.state === 'reading');
const toSend = () => (onWay && !active().some(x => x.filename === onWay.file.name) ? [onWay, ...sending] : sending);
const waiting = () => active().length + toSend().length;
const asked = () => [...queue.values()].filter(x => x.state === 'same' || x.state === 'failed');
const tell = () => { if (line) line(); };

function hear(item) {
  if (over.has(item.id)) return;
  if (item.state === 'done' || item.state === 'cancelled') {
    queue.delete(item.id); over.add(item.id); api('POST', '/api/import/' + item.id, { action: 'dismiss' }).catch(() => {});
    if (item.state === 'done') {
      if (item.highlights) {
        hlSummary.files += 1;
        hlSummary.placed += Number(item.highlights.placed) || 0;
        hlSummary.waiting += Number(item.highlights.waiting) || 0;
        hlSummary.duplicates += Number(item.highlights.duplicates) || 0;
        for (const wid of item.highlights.works || []) hlSummary.works.add(wid);
        if (item.highlights.placed > 0) { hlDirty = true; soon(); }
      } else if (item.work && item.work.id) {
        added.push(item.work.id); soon();
      }
    }
  } else queue.set(item.id, item);
  tell(); settle();
}
/** The queue tells us how it goes on for as long as something is in it. */
function listen() {
  if (events) return;
  events = new AbortController();
  hearServer('/api/import/events', events, (kind, said) => {
    if (kind === 'snapshot') { const there = new Set(said.items.map(x => x.id)); for (const [id, x] of queue) if (!there.has(id) && !x.file) queue.delete(id); said.items.forEach(hear); settle(); }
    else if (kind === 'item') hear(said.item);
    else if (kind === 'removed') { queue.delete(said.id); tell(); settle(); }
  });
}
/** The books that have come stand on the shelf within a moment, but not one redrawing for each. */
function soon() { if (!fresh) fresh = setTimeout(show, added.length > 1 ? 2500 : 150); }
let shown = 0, newly = true; // newly: the next that comes is taken in hand, the first of what you just added
async function show() {
  clearTimeout(fresh); fresh = 0;
  if (shown === added.length && !hlDirty) return;
  const first = newly && added[shown]; newly = false; shown = added.length; hlDirty = false;
  try { await refresh(); } catch (e) { toast(e.message); return; }
  const from = state.route.arg, leaves = first && state.route.surface === 'library' && state.route.arg && !/details$|^calibre$/.test(state.route.arg); // to the book that came; a choice you are in the middle of stays
  if (first) { store.set('libSel', first); store.set('libShow', 'all'); if (leaves) replace('#library/' + first); }
  // Nothing is drawn again under your hands: only the shelf, and a Reader that has no book open yet.
  if (state.route.surface === 'library' ? /details$/.test(state.route.arg || '') : state.route.surface !== 'reader' || state.place?.page) return;
  // What you were on is drawn again too: stay on the same word; from a page that gives way to the shelf, go to the book that came.
  const words = () => [...document.querySelectorAll('.adding button')], on = document.activeElement, at = words().indexOf(on), same = leaves && from === 'waiting' ? '.lib-hand .primary' : ['.shelf', '.lib-import', '.lib-do > .word', '.lib-hand .primary', '.lib-hand .word', '.lib-lead [aria-label^="Which books"]', '.lib-lead [aria-label^="Order"]'].find(x => on?.matches(x));
  redraw(); (at >= 0 ? words()[at] || words()[0] : same && document.querySelector(same))?.focus({ preventScroll: true });
}
function highlightsLine(h) {
  if (!h.files) return '';
  const parts = [];
  if (h.placed > 0) parts.push(`${count(h.placed, 'highlight')} placed in ${count(Math.max(1, h.works.size), 'book')}.`);
  if (h.waiting > 0) {
    parts.push(h.placed > 0
      ? (h.waiting === 1 ? '1 waits for its book.' : `${h.waiting.toLocaleString()} wait for their book.`)
      : (h.waiting === 1 ? '1 highlight waits for its book.' : `${h.waiting.toLocaleString()} highlights wait for their book.`));
  }
  if (!parts.length) return h.duplicates > 0 ? 'Those highlights are already here.' : 'No highlights found in that file.';
  return parts.join(' ');
}
/** When nothing is left to wait for: say so to someone who is elsewhere, and stop listening. */
function settle() {
  clearTimeout(closing);
  if (waiting()) return;
  closing = setTimeout(async () => {
    if (waiting()) return;
    if (events) { events.abort(); events = null; }
    // This batch is taken before the shelf is waited for: what you add meanwhile is counted in the next one.
    const there = !!line, drawn = show(), n = added.length, heard = hlSummary;
    added = []; shown = 0;
    hlSummary = { files: 0, placed: 0, waiting: 0, duplicates: 0, works: new Set() };
    await drawn;
    const away = !there && !line, left = asked().length;
    const hlNote = highlightsLine(heard), wait = heard.waiting;
    const msg = [(away && n) ? `${count(n, 'book')} added.` : '', hlNote, (away && left) ? `${left} not added.` : ''].filter(Boolean).join(' ');
    if (msg) toast(msg, wait ? 9000 : 6000, wait && state.route.arg !== 'waiting' ? { label: 'See them', run: () => go('#library/waiting') } : null);
    tell();
  }, 200);
}

async function send() {
  if (onWay) return;
  listen();
  while ((onWay = sending.shift() || null)) {
    const { file, into } = onWay; let id = '';
    try {
      const { item } = await api('POST', `/api/import/queue?name=${encodeURIComponent(file.name)}${into ? '&in=' + encodeURIComponent(into) : ''}`, file, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
      id = item.id; if (!queue.has(id)) hear(item);
    } catch (e) { queue.set('unsent-' + ++fails, { id: 'unsent-' + fails, filename: file.name, state: 'failed', error: e.message, file, into }); }
    if (stopped && id) api('POST', '/api/import/' + id, { action: 'cancel' }).catch(() => {});
    tell();
  }
  settle();
}
let fails = 0;
/** files: [{ file, into }], into the name of the collection they go in, if any. */
export function add(files) {
  if (!files.length) return;
  if (!waiting()) newly = true;
  stopped = false; sending.push(...files); tell(); send();
  if (!line) toast(files.length > 1 ? `Adding ${count(files.length, 'file')}.` : 'Adding…');
}
function stop() { stopped = true; sending = []; api('POST', '/api/import/cancel-all', { includeReading: true, dismiss: true }).catch(e => toast(e.message)); tell(); }
async function act(item, action) {
  if (item.file) { queue.delete(item.id); if (action === 'retry') add([item]); tell(); return; } // it never reached the server
  try {
    if (action === 'dismiss') { queue.delete(item.id); over.add(item.id); } else { queue.set(item.id, { ...item, state: 'waiting' }); listen(); }
    tell(); await api('POST', '/api/import/' + item.id, { action });
  } catch (e) { over.delete(item.id); queue.set(item.id, { ...item, state: 'failed', error: e.message }); tell(); settle(); }
}
/** What was left when the window closed goes on, or is still asked. */
export async function goOnAdding() { try { const { items } = await api('GET', '/api/import'); if (items.length) { items.forEach(hear); if (waiting()) listen(); } } catch { /* an archive that cannot be asked has nothing waiting */ } }

// ---------- choosing files ----------
const asks = (folder, kinds = KINDS) => {
  const input = h('input', { type: 'file', multiple: true, class: 'lib-picker', tabindex: '-1', 'aria-hidden': 'true', ...(folder ? { webkitdirectory: '' } : { accept: kinds.join(',') }),
    onchange: () => { const files = [...input.files]; input.value = ''; folder ? fromFolder(files.filter(file => !file.webkitRelativePath.split('/').slice(1).some(hidden)).map(file => ({ file, into: file.webkitRelativePath.split('/')[0] }))) : add(files.map(file => ({ file }))); } });
  document.body.append(input); return input;
};
const one = asks(false), many = asks(true);
export const chooseFiles = () => one.click();
/** Where books and highlights come from, besides files: a word with a menu. */
export function addFrom() {
  let ask = null; // one for each kind of file a reader gives out
  const marks = (label, ...kinds) => ({ label, act: () => { ask?.remove(); (ask = asks(false, kinds)).click(); } });
  const word = h('button', { type: 'button', class: 'word', 'aria-haspopup': 'menu', onclick: () => openMenu(word, [
    { label: 'A folder', act: () => many.click() }, { label: 'A Calibre library', act: () => import('./places/calibre.js').then(m => m.begin()).catch(e => toast(e.message)) }, null,
    marks('Kindle highlights', '.txt', '.html', '.htm'), marks('Kobo highlights', '.sqlite'), marks('Readwise highlights', '.csv')], { label: 'Add from' }) }, 'Add from');
  return word;
}
/** How many highlights wait for their book: the last that is known, and told(n) once the server has said. */
export function howMany(told) {
  api('GET', '/api/import/highlights/waiting').then(got => told(howMany.last = got.total)).catch(() => {});
  return howMany.last || 0;
}
function fromFolder(all) {
  const good = all.filter(x => readable(x.file.name));
  if (good.length) add(good); else toast('There is nothing to read in that folder.');
}
/** Everything in a drop, folders opened. */
async function dropped(items) {
  const out = [], files = [];
  const walk = async (entry, into) => {
    if (entry.isFile) { out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), into }); return; }
    const reader = entry.createReader();
    for (let part; (part = await new Promise((ok, no) => reader.readEntries(ok, no))).length;) for (const x of part) if (!hidden(x.name)) await walk(x, into);
  };
  const entries = [...items].filter(x => x.kind === 'file').map(x => { const e = x.webkitGetAsEntry && x.webkitGetAsEntry(); if (!e) files.push(x.getAsFile()); return e; }).filter(Boolean); // all at once: they are gone after a pause
  for (const e of entries) await walk(e, e.isDirectory ? e.name : '');
  return { all: [...out, ...files.map(file => ({ file }))], folder: entries.some(e => e.isDirectory) };
}
/** Dropping files or folders anywhere on the place adds them. */
export function takeDrops(page) {
  let depth = 0;
  const over = on => page.classList.toggle('is-drop-target', on);
  const files = fn => e => { if (e.dataTransfer && e.dataTransfer.types.includes('Files')) { e.preventDefault(); fn(e); } };
  page.addEventListener('dragenter', files(() => { depth++; over(true); }));
  page.addEventListener('dragover', files(e => { e.dataTransfer.dropEffect = 'copy'; over(true); }));
  page.addEventListener('dragleave', files(() => { depth = Math.max(0, depth - 1); if (!depth) over(false); }));
  page.addEventListener('drop', files(async e => {
    depth = 0; over(false);
    try { const { all, folder } = await dropped(e.dataTransfer.items); if (folder) fromFolder(all); else add(all); } catch { toast('Those files could not be read.'); }
  }));
}

// ---------- the line above the shelf, and the list it opens to ----------
let open = false;
/** Stands where books are added. Empty while there is nothing to say. */
export function addingLine() {
  const root = h('div', { class: 'adding' });
  const word = h('button', { type: 'button', class: 'word', 'aria-expanded': 'false', 'aria-haspopup': 'dialog', onclick: () => turn(!open) });
  const halt = h('button', { type: 'button', class: 'word', onclick: stop }, 'Stop');
  const list = h('div', { class: 'adding-list even', role: 'dialog', 'aria-label': 'Being added', tabindex: '-1', hidden: true, onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); turn(false); word.focus(); } } });
  const rows = new Map(); // so that a row you are on stays when another changes
  const does = (item, label, action) => h('button', { type: 'button', class: 'word', onclick: () => act(item, action) }, label);
  function rowOf(item) {
    const key = item.state + (item.error || ''), had = rows.get(item.id);
    if (had && had.key === key) return had.el;
    const el = h('div', { class: 'adding-row ' + item.state },
      h('p', { class: 'adding-file' }, item.filename),
      h('p', { class: 'adding-said' }, { waiting: 'Waiting', reading: 'Reading', same: 'You have this already.' }[item.state] || item.error),
      item.state === 'same' ? h('div', null, does(item, 'Leave it', 'dismiss'), does(item, 'Replace', 'replace'), does(item, 'Keep both', 'keep-both')) : item.state === 'failed' ? h('div', null, does(item, 'Leave it', 'dismiss'), does(item, 'Try again', 'retry')) : null);
    rows.set(item.id, { key, el }); return el;
  }
  function turn(on) { open = on; draw(); if (on) (list.querySelector('.word') || list).focus({ preventScroll: true }); }
  const away = e => { if (open && !root.contains(e.target)) turn(false); };
  function draw() {
    const at = document.activeElement, inside = root.contains(at), left = waiting(), ask = asked(), all = [...ask, ...active(), ...toSend().map((x, i) => ({ id: 'to-send-' + i + x.file.name, filename: x.file.name, state: 'waiting' }))];
    root.hidden = !left && !ask.length; if (root.hidden) open = false;
    word.textContent = left > 1 ? `Adding, ${left.toLocaleString()} left` : left ? 'Adding…' : `${ask.length.toLocaleString()} not added`;
    halt.hidden = !left; word.setAttribute('aria-expanded', String(open)); list.hidden = !open;
    const held = list.contains(at) && at !== list;
    if (open) list.replaceChildren(...all.slice(0, 200).map(rowOf), ...(ask.length > 1 ? [h('div', { class: 'adding-foot' }, h('button', { type: 'button', class: 'word', onclick: () => ask.forEach(x => act(x, 'dismiss')) }, 'Leave them all'))] : []));
    if (root.hidden && inside) document.querySelector('.lib-import')?.focus({ preventScroll: true });
    else if (held) (at.isConnected ? at : list.querySelector('.word') || list).focus({ preventScroll: true });
  }
  root.append(word, halt, list); line = draw; draw();
  document.addEventListener('pointerdown', away, true);
  return { el: root, leave: () => { document.removeEventListener('pointerdown', away, true); if (line === draw) line = null; } };
}
