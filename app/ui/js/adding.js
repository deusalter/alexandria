/* Adding books, papers and folders of them. The files wait in the archive's own queue, so you can go on reading,
   or close the window; what could not be added stays in a list until you have said what to do with it. */
import { A, api, refresh } from './archive.js';
import { afterYou, emit, on, pressing } from './bus.js';
import { PAGE, h } from './dom.js';
import { menuOpen, openMenu } from './menu.js';
import { calm, closeButton, leaveGhost, registerOverlay } from './overlay.js';
import { announce, count, toast } from './pieces.js';
import { go, redraw, replace } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { hearServer } from './stream.js';

const KINDS = ['.epub', '.mobi', '.azw3', '.azw', '.prc', '.pdf', '.docx', '.md', '.markdown', '.txt', '.html', '.htm', '.xhtml', '.csv', '.sqlite', '.lua', '.json', '.mrexpt', '.calibre_highlights', '.calibre_annotation_collection'];
const readable = name => KINDS.some(k => name.toLowerCase().endsWith(k));
/** In a folder of yours, much that ends in .json or .lua is another program's own: only what holds highlights is taken (as in server/import/readers.mjs). */
const HIGHLIGHTS = /"(?:export_userid|calibre_highlights|calibre_annotation_collection|TextQuoteSelector)"|"entries"\s*:\s*\[\s*\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*?"(?:drawer|chapter|page)"\s*:/;
async function belongs({ file }) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.lua')) return /^metadata\.[a-z0-9]+\.lua$/.test(name);
  return name.endsWith('.json') ? file.slice(0, 65536).text().then(t => HIGHLIGHTS.test(t), () => false) : readable(name);
}
/** Marks come after the books they stand in, and Apple Books' names of its books after its marks. */
const order = ({ file }) => (/^BKLibrary.*\.sqlite$/i.test(file.name) ? 2 : /\.(?:lua|json|mrexpt|calibre_\w+|sqlite|csv)$|clippings\.txt$/i.test(file.name) ? 1 : 0);
const hidden = name => /^\.|^(node_modules|__MACOSX)$/.test(name); // what a program keeps for itself in a folder of yours
const HTML_FILE_RE = /^(.+)\.(?:html?|xhtml)$/i;
const SAVED_ASSETS_DIR_RE = /^(.+?)(?:_files|\.files|-dateien|_fichiers|_archivos|_arquivos|_bestanden|_pliki|_file)$/i;
const isHtmlName = name => HTML_FILE_RE.test(name || '');
const isSavedAssetsDir = (dirName, htmlStems) => {
  if (!dirName || !htmlStems || !htmlStems.size) return false;
  const m = SAVED_ASSETS_DIR_RE.exec(String(dirName).toLowerCase());
  return Boolean(m && htmlStems.has(m[1]));
};
function withoutSavedPageFrames(files) {
  const htmlByDir = new Map();
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    const m = HTML_FILE_RE.exec(parts[parts.length - 1]);
    if (!m) continue;
    const dirKey = parts.slice(0, -1).join('/').toLowerCase();
    let stems = htmlByDir.get(dirKey);
    if (!stems) htmlByDir.set(dirKey, (stems = new Set()));
    stems.add(m[1].toLowerCase());
  }
  if (!htmlByDir.size) return files;
  return files.filter(file => {
    const parts = (file.webkitRelativePath || file.name).split('/');
    if (!isHtmlName(parts[parts.length - 1])) return true;
    for (let i = 1; i < parts.length - 1; i++) {
      const parentKey = parts.slice(0, i).join('/').toLowerCase();
      if (isSavedAssetsDir(parts[i], htmlByDir.get(parentKey))) return false;
    }
    return true;
  });
}

// ---------- the queue ----------
const queue = new Map();  // id → { id, filename, state, same, error }, as the server says
const over = new Set();   // ids of those that are on the shelf, or were let go: nothing more is heard of them
const heard = new Set();  // ids of all that were ever heard of
let stopped = Promise.resolve();
let sending = [], onWay = null; // [{ file, into }] not yet with the server, and the one going there
let added = [], stops = 0, events = null, closing = 0, fresh = 0, spoken = Promise.resolve(), drawing = Promise.resolve();
const noHighlights = () => ({ files: 0, placed: 0, waiting: 0, duplicates: 0, names: 0, named: 0, noted: 0, removed: 0, works: new Set() });
let hlSummary = noHighlights();
let hlDirty = false;
let away = [];            // [{ name, count, books }], the folders that are not there now, how many wait for each, and whether all are books
let line = null;          // draws the line above the shelf, while there is one
let ten = [], stopTen = null; // the titles of the ten classics still to come, which do not pass through the queue
const active = () => [...queue.values()].filter(x => x.state === 'waiting' || x.state === 'reading');
const toSend = () => (onWay && !active().some(x => x.filename === onWay.file.name) ? [onWay, ...sending] : sending);
const waiting = () => active().length + toSend().length;
const asked = () => [...queue.values()].filter(x => x.state === 'same' || x.state === 'failed');
let told = new Set();     // those you were told of, or found here when the app was opened: the line above the shelf has them, and nobody says it again
const tell = () => { if (line) line(); };
/** Has the line above the shelf count these of the ten classics too. Its Stop calls stops. */
export function addingTen(titles, stops) { ten = titles; stopTen = stops; tell(); }
const allAway = () => away.reduce((sum, x) => sum + x.count, 0);
/** The name of a folder, short enough to stand in a line: of a long one, how it begins and how it ends. */
function named(name, most) { const all = [...name]; return `“${all.length > most ? all.slice(0, most - 13).join('').trimEnd() + '…' + all.slice(-12).join('').trimStart() : name}”`; }
export const cannotBeFound = list => {
  const n = list.reduce((sum, x) => sum + x.count, 0);
  const where = list.length > 2 ? count(list.length, 'folder') : list.map(x => named(x.name, list.length > 1 ? 24 : 34)).join(' and ');
  return `${where} cannot be found. ${count(n, list.every(x => x.books) ? 'book' : 'file')} ${n > 1 ? 'wait' : 'waits'} for ${list.length > 1 ? 'them' : 'it'}.`;
};
/** Said when nothing goes on until a disk is there again. */
const awaited = () => (allAway() && allAway() >= waiting() ? cannotBeFound(away) : '');
function hearAway(list) { const had = away.length; away = list || []; tell(); if (!had && !line && awaited()) toast(awaited(), 6000); }

function hear(item) {
  heard.add(item.id);
  if (over.has(item.id)) return;
  if (item.state === 'done' || item.state === 'cancelled') {
    queue.delete(item.id); over.add(item.id); api('POST', '/api/import/' + item.id, { action: 'dismiss' }).catch(() => {});
    if (item.state === 'done') {
      emit('import:done', item);
      if (item.highlights) {
        hlSummary.files += 1;
        hlSummary.placed += Number(item.highlights.placed) || 0;
        hlSummary.waiting = Math.max(0, hlSummary.waiting + (Number(item.highlights.waiting) || 0) - (Number(item.highlights.fromWaiting) || 0));
        hlSummary.duplicates += Number(item.highlights.duplicates) || 0;
        for (const k of ['names', 'named', 'noted', 'removed']) hlSummary[k] += Number(item.highlights[k]) || 0;
        for (const wid of item.highlights.works || []) hlSummary.works.add(wid);
        if (item.highlights.placed > 0 || item.highlights.noted > 0) { hlDirty = true; soon(); }
        if (item.highlights.waiting > 0 || item.highlights.named > 0 || item.highlights.noted > 0) emit('highlights:wait');
      } else if (item.work && item.work.id) {
        added.push(item.work.id); soon();
        if (item.marks) { again.moved += item.marks.moved; again.waiting += item.marks.waiting; again.works.push(item.work.id); }
      }
    }
  } else queue.set(item.id, item);
  tell(); settle();
}
const letGo = id => { over.add(id); queue.delete(id); tell(); settle(); };
/** What the server answers to one that was sent. It can come after the queue has told of it, and of its end when you
    pressed Stop: then it says nothing new. One that comes only now is let go too, whatever you have added since.
    before: how often Stop had been pressed when it was sent. */
function sent(item, before) {
  if (!heard.has(item.id)) hear(item);
  listen(); // an answer that takes long finds nobody listening
  if (stops > before) api('POST', '/api/import/' + item.id, { action: 'cancel' }).catch(e => { if (e.status === 404) letGo(item.id); });
}
/** The queue tells us how it goes on for as long as something is in it. */
function listen() {
  if (events) return;
  events = new AbortController();
  hearServer('/api/import/events', events, (kind, said) => {
    if (kind === 'snapshot') { const there = new Set(said.items.map(x => x.id)); for (const id of queue.keys()) if (!there.has(id) && !id.startsWith('unsent-')) queue.delete(id); said.items.forEach(hear); hearAway(said.away); settle(); }
    else if (kind === 'item') hear(said.item);
    else if (kind === 'away') hearAway(said.away);
    else if (kind === 'removed') letGo(said.id);
  });
}
/** The books that have come stand on the shelf within a moment, but not one redrawing for each. */
function soon() { if (!fresh) fresh = setTimeout(show, waiting() || added.length > 1 ? 2500 : 150); }
let shown = 0, newly = true; // newly: the next that comes is taken in hand, the first of what you just added
async function show() {
  clearTimeout(fresh); fresh = 0;
  if (shown === added.length && !hlDirty) return drawing; // what is being drawn may not be done
  const first = newly && added[shown]; if (first) newly = false; shown = added.length; hlDirty = false;
  return (drawing = Promise.all([drawing, refresh().then(() => bring(first), e => toast(e.message))]));
}
/** Draws the shelf with what has come. first: the book that is taken in hand, if one is. */
export async function bring(first) {
  const from = state.route.arg, leaves = first && state.route.surface === 'library' && state.route.arg && !/details$|^calibre$/.test(state.route.arg); // to the book that came; a choice you are in the middle of stays
  if (first) { store.set('libSel', first); store.set('libShow', 'all'); if (leaves) replace('#library/' + first); }
  // A menu that is open, or a press that is not over, is let finish. What you chose may have drawn the shelf by then, with the books that came.
  const page = document.querySelector('#main .page');
  while (menuOpen() || pressing(PAGE)) await new Promise(done => (menuOpen() ? afterYou(150, done) : setTimeout(done, 150)));
  if (document.querySelector('#main .page') !== page) return;
  // Nothing is drawn again under your hands: only the shelf, and a Reader that has no book open yet.
  if (document.querySelector('.adding-url-in:is(:focus, :not(:placeholder-shown))')) return;
  if (state.route.surface === 'library' ? /details$/.test(state.route.arg || '') : state.route.surface !== 'reader' || state.place?.page) return;
  // What you were on is drawn again too: stay on the same word; from a page that gives way to the shelf, go to the book that came.
  const words = () => [...document.querySelectorAll('.adding button')], on = document.activeElement, at = words().indexOf(on), same = leaves && from === 'waiting' ? '.shelf' : ['.shelf', '.lib-import', '.lib-from', '.lib-do > .word', '.lib-flap .primary', '.lib-flap .lib-about', '.lib-flap .still-reading', '.lib-flap .word', '.lib-hand .primary', '.lib-hand .lib-about', '.lib-hand .still-reading', '.lib-hand .word', '.lib-lead .menu-word:first-of-type button', '.lib-lead .menu-word:last-of-type button'].find(x => on?.matches(x));
  if (first) emit('library:choose', first);
  // Brought in from where you were adding it: the focus goes to the book itself.
  const toBook = first && justChosen && state.route.surface === 'library' && (!on || on === document.body || on.matches('#main, .shelf, .lib-import, .lib-from, .lib-do > .word'));
  const focusAfter = () => {
    if (toBook) {
      const shelf = document.querySelector('#main .page .shelf');
      if (shelf) return shelf.focus({ preventScroll: true });
    }
    const target = at >= 0 ? words()[at] || words()[0] : same && document.querySelector(same);
    // Never put a pending press on another book's Still reading.
    ((same === '.lib-hand .still-reading' || same === '.lib-flap .still-reading') && target?.dataset.book !== on.dataset.book ? document.querySelector('.shelf') : target)?.focus({ preventScroll: true });
  };
  redraw();
  if (document.querySelector('#main .page') !== page) {
    focusAfter();
  } else if (at >= 0 || same || toBook) {
    const main = document.getElementById('main');
    if (main) {
      let done = false;
      const mo = new MutationObserver(() => {
        const cur = document.querySelector('#main .page');
        if (done || !cur || cur === page) return;
        done = true; mo.disconnect(); clearTimeout(t);
        focusAfter();
      });
      const t = setTimeout(() => { done = true; mo.disconnect(); }, 5000);
      mo.observe(main, { childList: true });
    }
  }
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
  if (h.noted > 0) parts.push(h.noted === 1 ? '1 highlight has your note now.' : `${h.noted.toLocaleString()} highlights have your notes now.`);
  if (parts.length && h.duplicates > 0) parts.push(h.duplicates === 1 ? '1 was here already.' : `${h.duplicates.toLocaleString()} were here already.`);
  if (!parts.length && h.named > 0) return h.named === 1 ? '1 waiting highlight has its book’s name now.' : `${h.named.toLocaleString()} waiting highlights have their book’s name now.`;
  if (!parts.length && h.names > 0) return `The ${h.names === 1 ? 'name of 1 book is' : `names of ${h.names.toLocaleString()} books are`} kept for your highlights.`;
  if (!parts.length) return h.duplicates > 0 ? 'Those highlights are already here.' : h.removed > 0 ? 'You removed those highlights.' : 'No highlights found in that file.';
  return parts.join(' ');
}
let again = { moved: 0, waiting: 0, works: [] }; // your marks, on books that were read in again
const marksLine = m => [m.moved && `${count(m.moved, 'mark')} moved to ${m.moved === 1 ? 'its' : 'their'} words.`, m.waiting && (m.waiting === 1 ? '1 mark waits for its place.' : `${count(m.waiting, 'mark')} wait for their place.`)].filter(Boolean).join(' ');
/** Your marks on these books go back to where they were ('back'), or to their words once more ('on'). False if they could not. */
export async function marksGo(works, go) {
  try {
    for (const id of works) await api('POST', `/api/works/${encodeURIComponent(id)}/marks`, { go });
    await refresh(); if (state.route.surface === 'library') redraw(); if (go === 'back') toast('Where they were.', 12000, { label: 'Undo', run: () => marksGo(works, 'on') }); return true;
  } catch (e) { toast(e.message, 6000); return false; }
}
/** When nothing is left to wait for: say so to someone who is elsewhere, and stop listening. */
function settle() {
  clearTimeout(closing);
  if (waiting()) return;
  closing = setTimeout(async () => {
    if (waiting()) return;
    if (events) { events.abort(); events = null; }
    // This batch is taken before the shelf is waited for: what you add meanwhile is counted in the next one.
    const before = spoken, drawn = show(), n = added.length, heard = hlSummary, marks = again;
    let said; spoken = new Promise(done => (said = done));
    added = []; shown = 0; again = { moved: 0, waiting: 0, works: [] };
    hlSummary = noHighlights();
    await Promise.all([before, drawn]); // one batch is spoken of after the other, however long its shelf takes
    said();
    const elsewhere = !line, rest = asked(), left = rest.filter(x => !told.has(x.id)).length; // you may have left before the books were drawn
    told = new Set(rest.map(x => x.id));
    const hlNote = highlightsLine(heard), wait = heard.waiting || marks.waiting;
    const msg = [(elsewhere && n) ? `${count(n, 'book')} added.` : '', hlNote, marksLine(marks), (elsewhere && left) ? `${left} not added.` : ''].filter(Boolean).join(' ');
    if (msg) toast(msg, wait ? 9000 : 6000, wait && state.route.arg !== 'waiting' ? { label: 'See them', run: () => go('#library/waiting') } : marks.moved ? { label: 'Step back', run: () => marksGo(marks.works, 'back') } : null);
    else if (!elsewhere && (n || left)) announce([n && `${count(n, 'book')} added.`, left && `${left} not added.`].filter(Boolean).join(' '));   // seen on the shelf, and heard
    if (n || heard.placed || heard.waiting || heard.noted) emit('import:kept');
    tell();
  }, 200);
}

async function send() {
  if (onWay) return;
  listen();
  while ((onWay = sending.shift() || null)) {
    const current = onWay, { file, into, rel } = current, before = stops;
    await stopped;
    if (current !== onWay) return;
    current.upload = crypto.randomUUID();
    try {
      const relParam = rel ? '&rel=' + encodeURIComponent(rel) : '';
      const { item } = await api('POST', `/api/import/queue?name=${encodeURIComponent(file.name)}${into ? '&in=' + encodeURIComponent(into) : ''}${relParam}`, file, { raw: true, headers: { 'Content-Type': 'application/octet-stream', 'X-Upload-Id': current.upload } });
      if (item) sent(item, before);
    } catch (e) {
      const permanent = e.status === 400 || e.status === 413 || e.status === 415 || e.status === 422;
      if (current === onWay) queue.set('unsent-' + ++fails, { id: 'unsent-' + fails, filename: file.name, state: 'failed', error: e.message, ...(permanent ? { retryable: false } : {}), file, into, ...(rel ? { rel } : {}) });
    }
    if (current !== onWay) return;
    tell();
  }
  settle();
}
let fails = 0;
let justChosen = false; // you just handed files in, and have not gone to look at the list of them
/** files: [{ file, into }], into the name of the collection they go in, if any. */
export function add(files) {
  if (!files.length) return;
  if (!waiting()) newly = true;
  justChosen = true;
  sending.push(...files); tell(); send();
  const said = files.length > 1 ? `Adding ${count(files.length, 'file')}.` : 'Adding…';
  if (line) announce(said); else toast(said);   // the line above the shelf shows it, and says nothing by itself
}
export async function addUrl(rawUrl) {
  let url = String(rawUrl || '').trim();
  if (!url) return;
  if (!/^(?:[a-z][a-z0-9+-]*:|[a-z][a-z0-9+.-]*:\/\/)/i.test(url) && !/\s/.test(url) && /\./.test(url)) url = 'https://' + url;
  if (!waiting()) newly = true;
  const before = stops;
  listen();
  try {
    await stopped;
    if (before !== stops) return;
    const { item } = await api('POST', '/api/import/url', { url });
    if (item) sent(item, before);
  } catch (e) {
    queue.set('unsent-' + ++fails, { id: 'unsent-' + fails, filename: url, state: 'failed', error: e.message, url });
    tell();
    settle();
  }
}
function stop() {
  stops += 1; stopTen?.();
  if (!waiting()) return;
  const upload = onWay?.upload;
  sending = []; onWay = null;
  // The next file waits for Stop to reach the queue, never for the cancelled upload.
  stopped = stopped.then(() => api('POST', '/api/import/cancel-all', { includeReading: true, dismiss: true, upload }))
    .catch(e => toast(e.message));
  tell(); settle();
}
async function act(item, action) {
  told.delete(item.id); // tried once more, it is said once more
  if (item.file) { queue.delete(item.id); if (action === 'retry') add([item]); tell(); return; } // it never reached the server
  if (item.url) { queue.delete(item.id); if (action === 'retry') addUrl(item.url); tell(); return; }
  try {
    if (action === 'dismiss') { queue.delete(item.id); over.add(item.id); } else { queue.set(item.id, { ...item, state: 'waiting' }); listen(); }
    tell(); await api('POST', '/api/import/' + item.id, { action });
    // What was heard meanwhile may be older than this answer, or newer: the queue is asked how it stands now.
    if (action !== 'dismiss') { clearTimeout(closing); events?.abort(); events = null; listen(); }
  } catch (e) {
    if (action !== 'dismiss' && over.has(item.id)) return; // you have let it go meanwhile
    over.delete(item.id); queue.set(item.id, { ...item, state: 'failed', error: e.message }); tell(); settle();
  }
}
/** What was left when the window closed goes on, or is still asked. */
export async function goOnAdding() { try { const { items, away: gone } = await api('GET', '/api/import'); if (items.length) { items.forEach(hear); told = new Set(asked().map(x => x.id)); hearAway(gone); if (waiting()) listen(); } } catch { /* an archive that cannot be asked has nothing waiting */ } }

// ---------- choosing files ----------
const asks = (folder, kinds = KINDS) => {
  const input = h('input', { type: 'file', multiple: true, class: 'lib-picker', tabindex: '-1', 'aria-hidden': 'true', ...(folder ? { webkitdirectory: '' } : { accept: kinds.join(',') }),
    onchange: () => { const files = [...input.files]; input.value = ''; folder ? fromPicked(files) : add(files.map(file => ({ file }))); } });
  document.body.append(input); return input;
};
/* A folder with Obsidian's settings in it (.obsidian, which holds JSON) is a vault, not a folder of books: taken in here its
   notes would stand on the shelf, the private ones too. It comes through Move in, where you say what goes where and what
   agents may read. */
const moveVault = () => { go('#human-memory/movein'); toast('That is an Obsidian vault. It moves in here.', 9000); };
function fromPicked(files) {
  const path = f => f.webkitRelativePath.split('/'), vaults = new Set();
  for (const f of files) { const at = path(f).indexOf('.obsidian'); if (at > 0 && f.name.endsWith('.json')) vaults.add(path(f).slice(0, at).join('/') + '/'); }
  if ([...vaults].some(v => v.split('/').length === 2)) return moveVault();
  const mine = files.filter(f => !path(f).slice(1).some(hidden) && ![...vaults].some(v => f.webkitRelativePath.startsWith(v)));
  fromFolder(withoutSavedPageFrames(mine).map(file => ({ file, into: path(file)[0], ...(file.webkitRelativePath && file.webkitRelativePath.includes('/') ? { rel: file.webkitRelativePath } : {}) })), vaults.size > 0);
}
const one = asks(false), many = asks(true);
export const chooseFiles = () => one.click();

let ask = null; // one for each kind of file a reader gives out
const marks = (label, ...kinds) => ({ label, act: () => { ask?.remove(); (ask = asks(false, kinds)).click(); } });
/** Where books and highlights come from, besides files. */
export const SOURCES = [
  { label: 'A folder', act: () => many.click() },
  { label: 'An Obsidian vault', act: () => go('#human-memory/movein') },
  { label: 'A Calibre library', act: () => import('./places/calibre.js').then(m => m.begin()).catch(e => toast(e.message)) }, null,
  marks('Kindle highlights', '.txt', '.html', '.htm'), marks('Kobo highlights', '.sqlite'), marks('Readwise highlights', '.csv'),
];
/** A word with a menu of them. "A web page" stands after the others: onUrl(word) opens its line. ten: they are before you already. */
export function addFrom(onUrl, { ten: shown = false, files = false } = {}) {
  const word = h('button', { type: 'button', class: 'word lib-from' + (files ? ' lib-import' : ''), 'aria-label': 'Add from', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, files ? 'Add' : 'Add from');
  // Where the shelf is before you, the ten that come with Alexandria stand among them.
  const ten = () => (state.route?.surface === 'library' && !shown ? [{ label: 'Ten classics', act: () => go('#library/classics') }] : []), gap = SOURCES.indexOf(null);
  const open = () => openMenu(word, [...(files ? [{ label: 'Books from files', act: chooseFiles }] : []), ...SOURCES.slice(0, gap), ...ten(), ...SOURCES.slice(gap), null, { label: 'A web page', act: () => onUrl(word) }], { label: 'Add from' });
  word.addEventListener('click', open);
  return word;
}
/** Marks of yours whose words stand twice now, or nowhere, since their book was read in again. */
export const lost = () => A.annotations.filter(a => a.waits && A.get(a.workId));
export const waitsFor = () => (lost().length && lost().length >= howMany.last ? 'Waiting for their place' : 'Waiting for their book');
let waitingPromise = null;
let waitingAt = 0;
let waitingTotal = null;
const resetWaiting = () => { waitingPromise = null; waitingAt = 0; waitingTotal = null; };
on('archive:changed', resetWaiting);
on('elsewhere', resetWaiting);
on('highlights:wait', resetWaiting);
/** How many highlights wait, for their book or their place in it: the last that is known, and told(n) once the server has said. */
export function howMany(told) {
  const now = Date.now();
  const req = waitingTotal !== null && now - waitingAt < 1500
    ? Promise.resolve({ total: waitingTotal })
    : (waitingPromise ||= api('GET', '/api/import/highlights/waiting').then(
        got => { waitingTotal = got.total; waitingAt = Date.now(); waitingPromise = null; return got; },
        err => { waitingPromise = null; throw err; },
      ));
  req.then(got => told(howMany.last = got.total + lost().length)).catch(() => {});
  return howMany.last || 0;
}
howMany.set = total => {
  waitingTotal = total;
  waitingAt = Date.now();
  waitingPromise = null;
  howMany.last = total + lost().length;
};

let open = false, closeUrl = null;
/** One line to write a web address in (like Find: no box, no dialogue). Enter adds it, Esc closes it. */
export function urlLine(onToggle) {
  let opener = null;
  const input = h('input', {
    type: 'url',
    class: 'adding-url-in',
    'data-unsent': '',
    'aria-label': 'Web page address',
    placeholder: 'https://',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const closeBtn = closeButton(() => close(true), { label: 'Close', compact: true });
  const el = calm(h('div', { class: 'adding-url', hidden: true }, input, closeBtn), { from: 'top', pace: 'quick' });
  el.dataset.ovInstantHide = 'true';
  const shut = (refocus = true) => {
    if (el.hidden) return;
    leaveGhost(el);
    el.hidden = true;
    input.value = '';
    onToggle?.(false);
    if (refocus && opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const reg = registerOverlay({
    el,
    group: 'panel',
    dismissOutside: true,
    ignoreOutside: (t) => Boolean(opener?.contains?.(t) || input.value.trim()),
    handleFocus: false,
    isOpen: () => !el.hidden,
    onClose: ({ restoreFocus }) => shut(restoreFocus),
  });
  const close = (refocus = true) => {
    if (el.hidden) return;
    if (!reg.close({ reason: 'program', restoreFocus: refocus })) shut(refocus);
  };
  const openLine = (btn) => {
    opener = btn || opener;
    const wasHidden = el.hidden;
    el.hidden = false;
    input.value = '';
    if (wasHidden) onToggle?.(true);
    if (open) { open = false; tell(); }
    reg.open({ from: opener, trigger: opener });
    input.focus({ preventScroll: true });
  };
  closeUrl = () => close(false);
  input.addEventListener('paste', e => {
    const pasted = (e.clipboardData?.getData('text/plain') || '').trim();
    const whole = !input.value || (input.selectionStart === 0 && input.selectionEnd === input.value.length);
    if (whole && /^https?:\/\/\S+$/i.test(pasted)) {
      e.preventDefault();
      input.value = pasted;
      input.select();
    }
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      const val = input.value.trim();
      close(true);
      if (val) addUrl(val);
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
  });
  return { el, open: openLine, close };
}
const MD_EXT = /\.(?:md|markdown)$/i;
const TEXT_EXT = /\.(?:md|markdown|txt)$/i;
const CLIPPINGS_RE = /clippings\.txt$/i;
const IMG_EXT = /\.(?:png|jpe?g|gif|webp|svg|bmp)$/i;
const CHAPTER_NAME_RE = /^(?:(?:ch(?:apter)?|part)[\s._-]*\d+\b|\d{1,3}[\s._-]+\S|(?:prologue|epilogue|preface|introduction|appendix)\b)/i;
const WIKI_OR_MD_LINK_RE = /(?<!!)\[\[[^\]\n]+\]\]|(?<!!)\[[^\]]+\]\([^)]+\.(?:md|markdown)(?:#[^)]+)?\)/i;
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---/;
const BODY_TAG_RE = /(?:^|[\s([{"'])#[a-zA-Z][\w/-]*/;

const UNASSIGNED_CP1252 = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
const BAD_TEXT_CTRL_RE = /[\x00-\x08\x0b\x0e-\x1f\ufffd]/;

function utf8CharLen(bytes, at) {
  const lead = bytes[at];
  const n = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  if (!n || at + n > bytes.length) return 0;
  for (let k = 1; k < n; k++) {
    const low = k === 1 && lead === 0xe0 ? 0xa0 : k === 1 && lead === 0xf0 ? 0x90 : 0x80;
    const high = k === 1 && lead === 0xed ? 0x9f : k === 1 && lead === 0xf4 ? 0x8f : 0xbf;
    if (!(bytes[at + k] >= low && bytes[at + k] <= high)) return 0;
  }
  return n;
}

/** Decode bytes of a text/Markdown file by BOM, UTF-16 heuristic, strict UTF-8, or Windows-1252.
    Returns null when the bytes are binary or in an encoding that cannot be read reliably. */
function decodeTextBytes(buf, { sliced = false } = {}) {
  let bytes = new Uint8Array(buf);
  if (!bytes.length) return '';
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0x00 && bytes[3] === 0x00) ||
      (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0xfe && bytes[3] === 0xff))
  ) {
    return null;
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    const body = sliced && (bytes.length - 2) % 2 !== 0 ? bytes.subarray(2, bytes.length - 1) : bytes.subarray(2);
    if (body.length % 2 !== 0) return null;
    try {
      const text = new TextDecoder('utf-16le', { fatal: true }).decode(body);
      return BAD_TEXT_CTRL_RE.test(text) ? null : text;
    } catch { return null; }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const body = sliced && (bytes.length - 2) % 2 !== 0 ? bytes.subarray(2, bytes.length - 1) : bytes.subarray(2);
    if (body.length % 2 !== 0) return null;
    try {
      const text = new TextDecoder('utf-16be', { fatal: true }).decode(body);
      return BAD_TEXT_CTRL_RE.test(text) ? null : text;
    } catch { return null; }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    let body = bytes.subarray(3);
    if (sliced) {
      let cut = body.length;
      while (cut > 0 && (body[cut - 1] & 0xc0) === 0x80 && body.length - cut < 3) cut--;
      if (cut > 0 && body[cut - 1] >= 0xc2) cut--;
      body = body.subarray(0, cut);
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(body);
      return BAD_TEXT_CTRL_RE.test(text) ? null : text;
    } catch { return null; }
  }
  const sampleLen = Math.min(bytes.length, 256);
  let evenNuls = 0, oddNuls = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) {
      if (i % 2 === 0) evenNuls++;
      else oddNuls++;
    }
  }
  if (sampleLen >= 16) {
    const evenBytes = sliced && bytes.length % 2 !== 0 ? bytes.subarray(0, bytes.length - 1) : bytes;
    if (evenBytes.length % 2 === 0 && oddNuls > sampleLen / 4 && evenNuls < 4) {
      try {
        const text = new TextDecoder('utf-16le', { fatal: true }).decode(evenBytes);
        return BAD_TEXT_CTRL_RE.test(text) ? null : text;
      } catch { return null; }
    }
    if (evenBytes.length % 2 === 0 && evenNuls > sampleLen / 4 && oddNuls < 4) {
      try {
        const text = new TextDecoder('utf-16be', { fatal: true }).decode(evenBytes);
        return BAD_TEXT_CTRL_RE.test(text) ? null : text;
      } catch { return null; }
    }
  }
  if (sliced) {
    let cut = bytes.length;
    while (cut > 0 && (bytes[cut - 1] & 0xc0) === 0x80 && bytes.length - cut < 3) cut--;
    if (cut > 0 && bytes[cut - 1] >= 0xc2) cut--;
    bytes = bytes.subarray(0, cut);
  }
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x00 || (b >= 0x01 && b <= 0x08) || b === 0x0b || (b >= 0x0e && b <= 0x1f)) return null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) {
      if (UNASSIGNED_CP1252.has(bytes[i])) return null;
    }
    const strays = [];
    let good = 0, strongUtf8 = 0;
    for (let i = 0; i < bytes.length;) {
      if (bytes[i] < 0x80) { i++; continue; }
      const n = utf8CharLen(bytes, i);
      if (n) {
        good++;
        if (n >= 3 || bytes[i] === 0xc3 || (bytes[i] === 0xc2 && bytes[i + 1] >= 0xa0)) strongUtf8++;
      } else {
        strays.push(i);
      }
      i += n || 1;
    }
    const old = new TextDecoder('windows-1252');
    const repairUtf8 = (good >= 3 && good >= strays.length * 4) || (good >= 1 && strongUtf8 >= 1 && good >= strays.length);
    if (!repairUtf8) return old.decode(bytes);
    const utf8 = new TextDecoder('utf-8');
    const parts = [];
    let from = 0;
    for (const at of strays) {
      parts.push(utf8.decode(bytes.subarray(from, at)), old.decode(bytes.subarray(at, at + 1)));
      from = at + 1;
    }
    return parts.join('') + utf8.decode(bytes.subarray(from));
  }
}

function leftOutLine(names) {
  if (!names.length) return '';
  if (names.length <= 3) return ` Left out: ${names.join(', ')}.`;
  return ` Left out: ${names.slice(0, 3).join(', ')} and ${names.length - 3} more.`;
}

function folderRelOf(item) {
  const raw = String(item.rel || item.file.webkitRelativePath || item.file.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = raw.split('/').filter(Boolean);
  if (parts.length > 1) return { folder: item.into || parts[0], inner: parts.slice(1).join('/') };
  return { folder: item.into || '', inner: item.file.name };
}

/** Inspect a folder's files before anything is added. Returns a plan when the folder holds Markdown notes/chapters
    (and no other books or highlight files), with the detected default ('notes' or 'book'). */
async function inspectMarkdownFolder(all) {
  const textFiles = [];
  const companionFiles = [];
  let mdCount = 0;
  for (const x of all) {
    const name = x.file.name || '';
    if (TEXT_EXT.test(name) && !CLIPPINGS_RE.test(name)) {
      textFiles.push(x);
      if (MD_EXT.test(name)) mdCount++;
    } else if (await belongs(x)) {
      return null; // Contains books (EPUB/PDF/DOCX/HTML) or highlight files: keep normal Library folder import.
    } else {
      companionFiles.push(x);
    }
  }
  if (mdCount < 1 || textFiles.length < 2) return null;

  const sample = textFiles.slice(0, 60);
  const wordCounts = [];
  let linkedFiles = 0;
  let noteMetaFiles = 0;
  let chapterNamed = 0;
  for (const item of sample) {
    const stem = (item.file.name || '').replace(/\.[^.]+$/, '');
    if (CHAPTER_NAME_RE.test(stem)) chapterNamed++;
    const sliced = item.file.size > 32768;
    const rawBuf = await (sliced ? item.file.slice(0, 32768) : item.file).arrayBuffer().catch(() => null);
    const raw = (rawBuf && decodeTextBytes(rawBuf, { sliced })) || '';
    const stripped = raw.replace(FRONTMATTER_RE, '');
    const words = (stripped.trim().match(/\S+/g) || []).length;
    wordCounts.push(words);
    if (WIKI_OR_MD_LINK_RE.test(raw)) linkedFiles++;
    if (FRONTMATTER_RE.test(raw) || BODY_TAG_RE.test(stripped)) noteMetaFiles++;
  }
  wordCounts.sort((a, b) => a - b);
  const medianWords = wordCounts.length ? wordCounts[Math.floor(wordCounts.length / 2)] : 0;
  const chapterRatio = sample.length ? chapterNamed / sample.length : 0;
  const metaRatio = sample.length ? noteMetaFiles / sample.length : 0;

  let defaultChoice = 'book';
  if (linkedFiles >= 2 || (linkedFiles >= 1 && medianWords <= 800 && chapterRatio < 0.6)) {
    defaultChoice = 'notes';
  } else if (chapterRatio >= 0.5 && linkedFiles === 0) {
    defaultChoice = 'book';
  } else if (medianWords > 700 && linkedFiles === 0) {
    defaultChoice = 'book';
  } else if (medianWords <= 600 && (metaRatio >= 0.3 || chapterRatio < 0.5)) {
    defaultChoice = 'notes';
  }

  const folderName = all.find(x => x.into)?.into || folderRelOf(textFiles[0]).folder || 'Notes';
  return { folderName, textFiles, companionFiles, allFiles: all, defaultChoice };
}

async function freeNotesFolder(baseName) {
  const clean = String(baseName || 'Notes').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim() || 'Notes';
  try {
    const tree = await api('GET', '/api/notes/tree?folder=');
    const taken = new Set((tree.folders || []).map(f => String(f.name || f.path || '').toLowerCase()));
    if (!taken.has(clean.toLowerCase())) return clean;
    for (let k = 2; k < 200; k++) {
      const next = `${clean} ${k}`;
      if (!taken.has(next.toLowerCase())) return next;
    }
  } catch { /* fall through */ }
  return clean;
}

async function bringFolderAsNotes(info, leftVault) {
  const destRoot = await freeNotesFolder(info.folderName);
  const said = `Bringing ${count(info.allFiles.length, 'file')} into Notes…`;
  if (line) announce(said); else toast(said);
  let notesAdded = 0, picturesAdded = 0, otherAdded = 0;
  let cameInClosed = false;
  const leftOut = [];

  for (const item of info.textFiles) {
    const { inner } = folderRelOf(item);
    const relPath = `${destRoot}/${inner}`;
    try {
      const content = decodeTextBytes(await item.file.arrayBuffer());
      if (content === null) {
        leftOut.push(item.file.name || inner);
        continue;
      }
      const res = await api('POST', '/api/notes/file', { path: relPath, content, unique: true, keepClosed: true });
      if (res?.note?.allowAgents === false) cameInClosed = true;
      notesAdded++;
    } catch {
      leftOut.push(item.file.name || inner);
    }
  }
  for (const item of info.companionFiles) {
    const { inner } = folderRelOf(item);
    const relPath = `${destRoot}/${inner}`;
    try {
      const buf = await item.file.arrayBuffer();
      const res = await api('POST', `/api/notes/attachment?path=${encodeURIComponent(relPath)}&keepClosed=1`, buf, {
        raw: true,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      if (res?.note?.allowAgents === false) cameInClosed = true;
      if (IMG_EXT.test(item.file.name || '')) picturesAdded++;
      else otherAdded++;
    } catch {
      leftOut.push(item.file.name || inner);
    }
  }

  await api('GET', '/api/notes/tree?sync=1').catch(() => {});
  emit('notes:changed');
  const parts = [];
  if (notesAdded) parts.push(count(notesAdded, 'note'));
  if (picturesAdded) parts.push(count(picturesAdded, 'picture'));
  if (otherAdded) parts.push(count(otherAdded, 'file'));
  const summary = parts.length
    ? `${parts.join(' and ')} added to ${named(destRoot, 34)}.`
    : 'Nothing could be added to Notes.';
  const closedNote = parts.length && cameInClosed ? ' Closed to agents.' : '';
  const tail = leftOutLine(leftOut);
  toast(summary + closedNote + tail, leftOut.length ? 12000 : 9000, parts.length ? { label: 'Open', run: () => go('#human-memory/f/' + encodeURIComponent(destRoot)) } : null);
  if (leftVault) toast('An Obsidian vault in that folder was left for Move in.', 9000, { label: 'Move in', run: () => go('#human-memory/movein') });
}

function bufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return window.btoa(bin);
}

async function bringFolderAsBook(info, leftVault) {
  const said = `Adding ${named(info.folderName, 34)}…`;
  if (line) announce(said); else toast(said);
  try {
    const files = [];
    for (const item of info.textFiles) {
      const { inner } = folderRelOf(item);
      files.push({ relPath: inner, dataBase64: bufferToBase64(await item.file.arrayBuffer()) });
    }
    const assets = [];
    for (const item of info.companionFiles) {
      if (!IMG_EXT.test(item.file.name || '') || item.file.size > 10 * 1024 * 1024) continue;
      const { inner } = folderRelOf(item);
      assets.push({ relPath: inner, dataBase64: bufferToBase64(await item.file.arrayBuffer()) });
    }
    const res = await api('POST', '/api/import/markdown-book', {
      title: info.folderName,
      collections: [info.folderName],
      files,
      assets,
    });
    const chapters = Array.isArray(res.texts) ? res.texts.length : files.length;
    const skipped = Array.isArray(res.skipped) ? res.skipped : [];
    await refresh();
    if (res.work?.id) await bring(res.work.id);
    emit('import:kept');
    const msg = `${named(res.work?.title || info.folderName, 34)} added, ${count(chapters, 'chapter')}.${leftOutLine(skipped)}`;
    if (skipped.length || !line) toast(msg, skipped.length ? 12000 : 6000);
    else announce(msg);
    if (leftVault) toast('An Obsidian vault in that folder was left for Move in.', 9000, { label: 'Move in', run: () => go('#human-memory/movein') });
  } catch (e) {
    toast(e.message || 'That folder could not be added as a book.', 6000);
  }
}

let closeChoice = null;
function askMarkdownFolder(info, leftVault) {
  closeChoice?.();
  const host = document.getElementById('main') || document.body;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;

  const choose = kind => {
    if (closed) return;
    shut(false);
    if (kind === 'notes') bringFolderAsNotes(info, leftVault);
    else bringFolderAsBook(info, leftVault);
  };

  const notesBtn = h('button', {
    type: 'button',
    class: info.defaultChoice === 'notes' ? 'primary' : 'word',
    'data-choice': 'notes',
    'aria-keyshortcuts': 'n',
    onclick: () => choose('notes'),
  }, 'As notes', h('kbd', { 'aria-hidden': 'true' }, 'N'));

  const bookBtn = h('button', {
    type: 'button',
    class: info.defaultChoice === 'book' ? 'primary' : 'word',
    'data-choice': 'book',
    'aria-keyshortcuts': 'b',
    onclick: () => choose('book'),
  }, 'As a book in chapters', h('kbd', { 'aria-hidden': 'true' }, 'B'));

  const buttons = info.defaultChoice === 'notes' ? [notesBtn, bookBtn] : [bookBtn, notesBtn];
  const closeBtn = closeButton(() => shut(true), { label: 'Close', compact: true });
  const total = info.textFiles.length + info.companionFiles.length;
  const el = calm(h('div', {
    class: 'adding-choice even',
    role: 'dialog',
    'aria-label': `How to bring in ${info.folderName}`,
    'data-default': info.defaultChoice,
  },
    h('span', { class: 'adding-choice-what' }, `${named(info.folderName, 34)} · ${count(total, 'file')}`),
    h('div', { class: 'adding-choice-acts' }, ...buttons),
    closeBtn,
  ), { from: 'top', pace: 'quick' });
  el.dataset.ovInstantHide = 'true';

  const isTyping = node => node instanceof HTMLElement && (node.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(node.tagName));
  const otherLayerOpen = () => menuOpen() || Boolean(document.querySelector('#finder:not([hidden]), .search:not([hidden]), [role="dialog"]:not(.adding-choice):not([hidden])'));

  const onKey = e => {
    if (closed || !el.isConnected || el.hidden) { cleanup(false); return; }
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTyping(e.target) || isTyping(document.activeElement) || otherLayerOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(true); return; }
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); e.stopPropagation(); choose('notes'); return; }
    if (e.key === 'b' || e.key === 'B') { e.preventDefault(); e.stopPropagation(); choose('book'); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const idx = buttons.indexOf(document.activeElement);
      if (idx >= 0) {
        e.preventDefault();
        e.stopPropagation();
        buttons[(idx + 1) % buttons.length].focus({ preventScroll: true });
      }
    }
  };

  let reg = null;
  let offRoute = () => {};
  let offSearch = () => {};
  const cleanup = (restoreFocus) => {
    if (closed) return;
    closed = true;
    offRoute();
    offSearch();
    document.removeEventListener('keydown', onKey, true);
    leaveGhost(el);
    el.remove();
    if (closeChoice === dismiss) closeChoice = null;
    if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const shut = (restoreFocus = true) => {
    if (closed) return;
    if (!reg?.close({ reason: 'program', restoreFocus })) cleanup(restoreFocus);
  };
  const dismiss = () => shut(false);
  closeChoice = dismiss;

  reg = registerOverlay({
    el,
    group: 'panel',
    dismissOutside: true,
    handleFocus: false,
    isOpen: () => !closed && el.isConnected,
    onClose: ({ restoreFocus }) => cleanup(restoreFocus),
  });

  host.append(el);
  offRoute = on('route', () => shut(false));
  offSearch = on('search:open', () => shut(false));
  document.addEventListener('keydown', onKey, true);
  reg.open({ from: opener, trigger: opener });
  buttons[0].focus({ preventScroll: true });
  announce(`${info.folderName}, ${count(total, 'file')}. Press N for notes or B for a book in chapters.`);
}

async function fromFolder(all, leftVault) {
  const mdFolder = await inspectMarkdownFolder(all);
  if (mdFolder) {
    askMarkdownFolder(mdFolder, leftVault);
    return;
  }
  const good = [];
  for (const x of all) if (await belongs(x)) good.push(x);
  good.sort((a, b) => order(a) - order(b));
  if (good.length) add(good);
  if (leftVault) toast('An Obsidian vault in that folder was left for Move in.', 9000, { label: 'Move in', run: () => go('#human-memory/movein') });
  else if (!good.length) toast('There is nothing to read in that folder.');
}
/** Everything in a drop, folders opened. */
async function dropped(items) {
  const out = [], files = [];
  let vault = false, leftVault = false;
  const inside = async (entry) => { const reader = entry.createReader(), kids = []; for (let part; (part = await new Promise((ok, no) => reader.readEntries(ok, no))).length;) kids.push(...part); return kids; };
  const walk = async (entry, into, insideSavedAssets = false) => {
    if (entry.isFile) {
      if (insideSavedAssets && isHtmlName(entry.name)) return;
      const rel = String(entry.fullPath || '').replace(/^\/+/, '');
      out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), into, ...(rel.includes('/') ? { rel } : {}) });
      return;
    }
    const kids = await inside(entry), settings = kids.find(x => x.isDirectory && x.name === '.obsidian');
    if (settings && (await inside(settings)).some(x => x.name.endsWith('.json'))) { // as in fromPicked
      if (entries.includes(entry)) vault = true; else leftVault = true;
      return;
    }
    const htmlStems = new Set();
    for (const x of kids) {
      if (!x.isFile || hidden(x.name)) continue;
      const m = HTML_FILE_RE.exec(x.name);
      if (m) htmlStems.add(m[1].toLowerCase());
    }
    for (const x of kids) {
      if (hidden(x.name)) continue;
      await walk(x, into, insideSavedAssets || (x.isDirectory && isSavedAssetsDir(x.name, htmlStems)));
    }
  };
  const entries = [...items].filter(x => x.kind === 'file').map(x => { const e = x.webkitGetAsEntry && x.webkitGetAsEntry(); if (!e) files.push(x.getAsFile()); return e; }).filter(Boolean); // all at once: they are gone after a pause
  const topHtmlStems = new Set();
  for (const e of entries) {
    if (!e.isFile) continue;
    const m = HTML_FILE_RE.exec(e.name);
    if (m) topHtmlStems.add(m[1].toLowerCase());
  }
  for (const e of entries) await walk(e, e.isDirectory ? e.name : '', e.isDirectory && isSavedAssetsDir(e.name, topHtmlStems));
  return { all: [...out, ...files.map(file => ({ file }))], folder: entries.some(e => e.isDirectory), vault, leftVault };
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
    try { const { all, folder, vault, leftVault } = await dropped(e.dataTransfer.items); if (vault) moveVault(); else if (folder) fromFolder(all, leftVault); else add(all); } catch { toast('Those files could not be read.'); }
  }));
}

// ---------- the line above the shelf, and the list it opens to ----------
// One queue per window. Keep the same Stop button when its shelf is rebuilt between presses.
let halt;
/** Stands where books are added. Empty while there is nothing to say. */
export function addingLine() {
  const root = h('div', { class: 'adding' });
  const word = h('button', { type: 'button', class: 'word', 'aria-expanded': 'false', 'aria-haspopup': 'dialog', onclick: () => turn(!open) });
  halt ||= h('button', { type: 'button', class: 'word', onclick: stop }, 'Stop');
  const list = calm(h('div', { class: 'adding-list even', role: 'dialog', 'aria-label': 'Being added', tabindex: '-1', hidden: true, onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); turn(false, { restoreFocus: true }); } } }), { from: 'down' });
  list.dataset.ovInstantHide = 'true';
  const closeListBtn = closeButton(() => turn(false, { restoreFocus: true }), { label: 'Close', compact: true });
  const listHead = h('div', { class: 'adding-head' }, closeListBtn);
  const rows = new Map(); // so that a row you are on stays when another changes
  const does = (item, label, action) => h('button', { type: 'button', class: 'word', onclick: () => act(item, action) }, label);
  function rowOf(item) {
    const changed = item.state === 'same' && item.sameReason === 'changed';
    const title = changed ? (A.get(item.same)?.title || item.filename) : item.filename;
    const said = changed
      ? 'Changed since. Take the new one?'
      : ({ waiting: 'Waiting', reading: 'Reading', same: 'You have this already.' }[item.state] || item.error);
    const key = item.state + '|' + (item.sameReason || '') + '|' + title + '|' + (item.error || '') + '|' + (item.retryable === false ? '0' : '1'), had = rows.get(item.id);
    if (had && had.key === key) return had.el;
    const canRetry = item.retryable !== false && !/^Unsupported file type/.test(item.error || '');
    const el = h('div', { class: 'adding-row ' + item.state },
      h('p', { class: 'adding-file' }, title),
      h('p', { class: 'adding-said' }, said),
      changed
        ? h('div', null, does(item, 'Yes', 'replace'), does(item, 'No', 'dismiss'))
        : item.state === 'same'
          ? h('div', null, does(item, 'Leave it', 'dismiss'), does(item, 'Replace', 'replace'), does(item, 'Keep both', 'keep-both'))
          : item.state === 'failed'
            ? h('div', null, does(item, 'Leave it', 'dismiss'), canRetry ? does(item, 'Try again', 'retry') : null) // the same file stays what it is
            : null);
    rows.set(item.id, { key, el }); return el;
  }
  const listReg = registerOverlay({
    el: list,
    group: 'panel',
    dismissOutside: true,
    trigger: word,
    ignoreOutside: (t) => Boolean(root.contains(t)),
    handleFocus: false,
    isOpen: () => open && !list.hidden,
    onClose: ({ restoreFocus }) => {
      if (!open) return;
      leaveGhost(list);
      open = false;
      draw();
      if (restoreFocus && word.isConnected) word.focus({ preventScroll: true });
    },
  });
  function turn(on, { restoreFocus = false } = {}) {
    if (!on) {
      if (!open) return;
      if (!listReg.close({ reason: 'toggle', restoreFocus })) {
        leaveGhost(list);
        open = false;
        draw();
        if (restoreFocus && word.isConnected) word.focus({ preventScroll: true });
      }
      return;
    }
    open = true; justChosen = false; if (closeUrl) closeUrl(); draw();
    listReg.open({ from: word, trigger: word });
    (list.querySelector('.adding-row .word, .adding-foot .word') || list).focus({ preventScroll: true });
  }
  function draw() {
    const at = document.activeElement, inside = root.contains(at), left = waiting() + ten.length, ask = asked(), all = [...ask, ...active(), ...toSend().map((x, i) => ({ id: 'to-send-' + i + x.file.name, filename: x.file.name, state: 'waiting' })), ...ten.map((title, i) => ({ id: 'ten-' + title, filename: title, state: i ? 'waiting' : 'reading' }))];
    root.hidden = !left && !ask.length; if (root.hidden) { open = false; listReg.destroy(); }
    const gone = left && !ten.length ? awaited() : ''; root.classList.toggle('away', !!gone); word.title = !gone || away.every(x => gone.includes(x.name)) ? '' : away.map(x => x.name).join('\n');
    word.textContent = gone ? gone : left > 1 ? `Adding, ${left.toLocaleString()} left` : left ? 'Adding…' : `${ask.length.toLocaleString()} not added`;
    halt.hidden = !left; word.setAttribute('aria-expanded', String(open)); list.hidden = !open;
    const held = list.contains(at) && at !== list;
    if (open) list.replaceChildren(listHead, ...all.slice(0, 200).map(rowOf), ...(ask.length > 1 ? [h('div', { class: 'adding-foot' }, h('button', { type: 'button', class: 'word', onclick: () => ask.forEach(x => act(x, 'dismiss')) }, 'Leave them all'))] : []));
    if (root.hidden && inside) document.querySelector('.lib-import')?.focus({ preventScroll: true });
    else if (held) (at.isConnected ? at : list.querySelector('.adding-row .word, .adding-foot .word') || list).focus({ preventScroll: true });
  }
  root.append(word, halt, list); line = draw; draw();
  return { el: root, leave: () => { listReg.destroy(); if (line === draw) line = null; } };
}
