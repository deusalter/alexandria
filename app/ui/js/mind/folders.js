/* Your folders: a tree in the column, with what you look for in place of it. */
import { ruleLine } from '../project-rules.js';
import { hasTag, openTaskLine, openTaskQuery, tagsAsked } from './tags.js';
import { enc } from '../address.js';
import { A, api, refresh } from '../archive.js';
import { emit, on } from '../bus.js';
import { keyed } from '../commands.js';
import { h } from '../dom.js';
import { putAway } from '../formula.js';
import { hand } from '../hand.js';
import { inSight as sightOf, putBack as toSight, recall } from '../in-sight.js';
import { go, hrefFor, isAutoPicked, redraw, replace } from '../router.js';
import { isFolded, revealRail } from '../rail.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { fold, holds, sameName, termsOf } from '../match.js';
import { MONTHS, dayOf as calendarDay, iso, longDate } from './dates.js';
import { daysNamed } from './day-names.js';
import { allMarks, booksOf, finder, pieces } from './marks.js';
import { announce, clearToast, nothing, nowhere, rekeyToast, toast } from '../pieces.js';
import { arrow, dots, openMenu } from '../menu.js';
import { failed, sayUndo } from './undo.js';
import { awaited } from '../versions.js';
import { daysHref } from '../edge.js';
import { keeps, renamed } from './keeping.js';
import { dayOf } from '../morning.js';
import { keysOf, print } from '../said.js';
import { capitals } from '../script.js';

export const HOME = '#human-memory';
export { enc };
export const toFolder = p => (p ? `${HOME}/f/${enc(p)}` : HOME),
  toNote = p => `${HOME}/n/${enc(p)}`;
export const ask = (path, args) => api('GET', path + '?' + new URLSearchParams(args)),
  b = (label, act, cls = '', more = {}) => h('button', { type: 'button', class: 'mbt ' + cls, onclick: act, ...more }, label);
export const parent = p => p.split('/').slice(0, -1).join('/'),
  stem = p =>
    p
      .split('/')
      .pop()
      .replace(/\.(md|markdown|txt)$/i, ''),
  /** The name of a file as you say it: a canvas, a base and a drawing go without their kind. */
  called = p => stem(p).replace(/\.(canvas|base|excalidraw)$/i, ''),
  isNote = p => /\.(md|markdown|txt)$/i.test(p);

/* What the open page is, shared with mind/note.js: { page, col, leaf, side, find, folder, path, stop }. redrawAside: what the note leads to, and what leads to it. */
let openPage = null;
export const nowOpen = () => openPage;
export const setOpen = P => {
  openPage = P;
  if (!P) { clearReadingRetry(); readingRetries = 0; sawPartial = false; }
  if (P && heard) { clearTimeout(heard); heard = null; forget(); }
  return P;
};
/** A note just made by its name: it opens with the caret in it, once. */
let made = null;
export const nowMade = path => (made = path),
  justMade = path => path != null && path === made && ((made = null), true);

const levels = new Map(); // folder → what is in it, as last read
let allFolderList = null; // cached list of every folder path for the move picker
let recentCache = null; // cached newest notes so tree renders synchronously with zero scroll jump
let hasAnyNotes = null;
export const knownHasNotes = () => hasAnyNotes;
export const hasDaybookEntries = () => A.memories.length > 0 || A.annotations.some(a => a.date && (a.note || '').trim());
// When Notes is still loading, read its first folder alongside the page. Only
// the visit that asked for it can use the reply, and only until a change.
let firstFolder = null;
let activeMoveToastKey = null, moveToastHash = '', movingRouteSelf = false;
on('route', () => {
  if (!movingRouteSelf && activeMoveToastKey && location.hash !== moveToastHash) {
    clearToast(activeMoveToastKey);
    activeMoveToastKey = null;
  }
  const r = state.route;
  if (firstFolder?.route === r) return;
  firstFolder = r?.surface === 'human-memory' && !r.arg && !levels.has('')
    ? { route: r, tree: ask('/api/notes/tree', { folder: '' }).catch(() => null) }
    : null;
});
/** One folder has changed, or any of them may have. */
export const forget = folder => {
  firstFolder = null;
  recentCache = null;
  verifiedLastNote = null;
  if (folder == null) { levels.clear(); hasAnyNotes = null; }
  else levels.delete(folder);
  allFolderList = null;
  emit('notes:changed'); // Search asks again
};

/** Updates a renamed note's entry inside its cached folder level immediately, returning a revert callback. */
export function renameInLevels(from, to, title) {
  const dir = normFolder(parent(from));
  const lvl = levels.get(dir);
  const base = to.split('/').pop();
  const list = lvl ? (isNote(from) ? lvl.notes : lvl.files) : null;
  const idx = list ? list.findIndex(x => x.path === from) : -1;
  if (idx < 0) return () => {};
  const prev = list[idx];
  const nextTitle = typeof title === 'string' && title.trim()
    ? title.trim()
    : (prev.title && prev.title !== stem(from) ? prev.title : stem(to));
  const next = { ...prev, path: to, name: base, ...(isNote(to) ? { title: nextTitle } : {}) };
  list[idx] = next;
  if (isNote(to)) lvl.notes = byName(lvl.notes, n => n.title || stem(n.path));
  else lvl.files = byName(lvl.files, f => called(f.name));
  let reverted = false;
  return () => {
    if (reverted) return;
    reverted = true;
    const curLvl = levels.get(dir);
    const curList = curLvl ? (isNote(to) ? curLvl.notes : curLvl.files) : null;
    const at = curList ? curList.findIndex(x => x.path === to) : -1;
    if (at >= 0) {
      curList[at] = prev;
      if (isNote(from)) curLvl.notes = byName(curLvl.notes, n => n.title || stem(n.path));
      else curLvl.files = byName(curLvl.files, f => called(f.name));
    }
  };
}

/** Invalidates only the touched folders and their ancestors, leaving unrelated cached folders intact. */
export const forgetFolders = (foldersToDrop, { deep = false } = {}) => {
  firstFolder = null;
  allFolderList = null;
  for (const raw of foldersToDrop) {
    const f = normFolder(raw);
    levels.delete(f);
    for (const anc of ancestorsOf(f)) levels.delete(anc);
    levels.delete('');
    if (deep && f) {
      const prefix = f + '/';
      for (const k of [...levels.keys()]) if (k === f || k.startsWith(prefix)) levels.delete(k);
    }
  }
  emit('notes:changed');
};

// Serialized queue for move/trash/undo mutations so rapid consecutive moves and immediate Step back never race.
let opQueue = Promise.resolve();
let pendingOps = 0;
let toastGen = 0;
const dirtyFolders = new Set();
let dirtyDeep = false;
const pendingRemoved = new Set(); // paths optimistically moved away or trashed until server settles
const pendingAdded = new Map(); // folder -> Map<path, noteEntry> optimistically moved into folder
const recentlyMoved = new Map(); // old path/folder -> timestamp (ms), prevents stray follow() 404 while route shifts
export function markMovingAway(from) {
  if (!from) return;
  recentlyMoved.set(from, Date.now());
}
function isMovingAway(path) {
  if (!path) return false;
  if (pendingRemoved.has(path)) return true;
  for (const m of moves) if (!m.over && m.from && newName(path, m) !== null) return true;
  const now = Date.now();
  for (const [from, at] of recentlyMoved) {
    if (now - at > 5000) { recentlyMoved.delete(from); continue; }
    if (newName(path, { from, to: '' }) !== null) return true;
  }
  return false;
}

function enqueueOp(fn) {
  pendingOps++;
  const run = opQueue.then(fn, fn);
  opQueue = run.then(() => {}, () => {});
  return run.finally(() => { pendingOps--; });
}

function markDirty(foldersToMark, { deep = false } = {}) {
  for (const f of foldersToMark) dirtyFolders.add(normFolder(f));
  if (deep) dirtyDeep = true;
}

function flushDirty() {
  if (pendingOps > 0 || !dirtyFolders.size) return;
  const list = [...dirtyFolders], deep = dirtyDeep;
  dirtyFolders.clear();
  dirtyDeep = false;
  forgetFolders(list, { deep });
}

function bumpFolderCount(folderPath, delta) {
  if (!delta) return;
  let cur = normFolder(folderPath);
  while (cur) {
    const par = normFolder(parent(cur));
    const lvl = levels.get(par);
    const row = lvl?.folders?.find(f => normFolder(f.path) === cur);
    if (row) row.notes = Math.max(0, (row.notes || 0) + delta);
    cur = par;
  }
}

function sortLevel(lvl) {
  lvl.folders.sort((a, b) => onlyPictures(a) - onlyPictures(b));
  lvl.files = byName(lvl.files, f => called(f.name));
  lvl.notes = byName(lvl.notes, n => n.title || stem(n.path));
}

function removeFromLevel(folderPath, itemPath, isFolder) {
  const lvl = levels.get(normFolder(folderPath));
  if (!lvl) return null;
  const list = isFolder ? lvl.folders : isNote(itemPath) ? lvl.notes : lvl.files;
  const idx = list.findIndex(x => x.path === itemPath);
  if (idx < 0) return null;
  return list.splice(idx, 1)[0];
}

function insertIntoLevel(folderPath, entry, isFolder) {
  const lvl = levels.get(normFolder(folderPath));
  if (!lvl || !entry) return;
  const list = isFolder ? lvl.folders : isNote(entry.path) ? lvl.notes : lvl.files;
  if (!list.some(x => x.path === entry.path)) {
    list.push(entry);
    sortLevel(lvl);
  }
}

function patchMoveItem(from, to, isFolder) {
  const fromDir = normFolder(parent(from)), toDir = normFolder(parent(to));
  const base = to.split('/').pop();
  const removed = removeFromLevel(fromDir, from, isFolder);
  const delta = isFolder ? (removed?.notes || 0) : (isNote(from) ? 1 : 0);
  const movedEntry = removed
    ? { ...removed, path: to, name: base, ...(isFolder ? {} : { folder: toDir }) }
    : (isFolder
      ? { path: to, name: base, notes: 0, pictures: 0, attachments: 0 }
      : { path: to, name: base, title: stem(to), folder: toDir });
  insertIntoLevel(toDir, movedEntry, isFolder);
  if (fromDir !== toDir && delta) {
    bumpFolderCount(fromDir, -delta);
    bumpFolderCount(toDir, delta);
  }
  const shiftedSublevels = [];
  if (isFolder) {
    const fromNorm = normFolder(from), toNorm = normFolder(to), prefix = fromNorm + '/';
    for (const [k, v] of [...levels.entries()]) {
      if (k === fromNorm || k.startsWith(prefix)) {
        const nk = toNorm + k.slice(fromNorm.length);
        shiftedSublevels.push([k, nk]);
        levels.delete(k);
        levels.set(nk, v);
      }
    }
  }
  pendingRemoved.add(from);
  let map = pendingAdded.get(toDir);
  if (!map) pendingAdded.set(toDir, (map = new Map()));
  map.set(to, { ...movedEntry, _isFolder: isFolder });
  return { from, to, isFolder, fromDir, toDir, removed, movedEntry, delta, shiftedSublevels, reverted: false };
}

function settleMovePatch(p) {
  pendingRemoved.delete(p.from);
  const map = pendingAdded.get(p.toDir);
  if (map) {
    map.delete(p.to);
    if (!map.size) pendingAdded.delete(p.toDir);
  }
}

function revertMoveItem(p) {
  if (!p || p.reverted) return;
  p.reverted = true;
  settleMovePatch(p);
  removeFromLevel(p.toDir, p.to, p.isFolder);
  if (p.removed) insertIntoLevel(p.fromDir, p.removed, p.isFolder);
  else {
    const base = p.from.split('/').pop();
    insertIntoLevel(p.fromDir, { ...p.movedEntry, path: p.from, name: base, ...(p.isFolder ? {} : { folder: p.fromDir }) }, p.isFolder);
  }
  if (p.fromDir !== p.toDir && p.delta) {
    bumpFolderCount(p.toDir, -p.delta);
    bumpFolderCount(p.fromDir, p.delta);
  }
  for (const [oldK, newK] of p.shiftedSublevels) {
    const v = levels.get(newK);
    if (v) { levels.delete(newK); levels.set(oldK, v); }
  }
}

function patchTrashItem(path, isFolder) {
  const dir = normFolder(parent(path));
  const removed = removeFromLevel(dir, path, isFolder);
  const delta = isFolder ? (removed?.notes || 0) : (isNote(path) ? 1 : 0);
  if (delta) bumpFolderCount(dir, -delta);
  pendingRemoved.add(path);
  return { path, isFolder, dir, removed, delta, reverted: false };
}

function revertTrashItem(p) {
  if (!p || p.reverted) return;
  p.reverted = true;
  pendingRemoved.delete(p.path);
  if (p.removed) insertIntoLevel(p.dir, p.removed, p.isFolder);
  if (p.delta) bumpFolderCount(p.dir, p.delta);
}
let moving = null, // array of { path, isFolder } being moved, or null
  movingFocusDest = false,
  movingQuery = '',
  movingOrigin = null,
  movingOriginHash = '',
  sought = '',
  searchAll = true,
  searchFolder = '';
const selected = new Map(); // path → { path, isFolder }
let anchorPath = null;
let dragItems = null; // [{ path, isFolder }] currently being dragged
const pruneNested = items => {
  const dirs = items.filter(x => x.isFolder).map(x => normFolder(x.path));
  return items.filter(x => {
    const p = normFolder(x.path);
    return !dirs.some(d => d !== p && p.startsWith(d + '/'));
  });
};
const canDropInto = (items, dest) => {
  if (!items || !items.length) return false;
  const d = normFolder(dest);
  for (const it of items) {
    const p = normFolder(it.path);
    if (it.isFolder && (d === p || d.startsWith(p + '/'))) return false;
  }
  return items.some(it => normFolder(parent(it.path)) !== d);
};
export const clearSelection = () => {
  if (!selected.size && !anchorPath) return;
  selected.clear();
  anchorPath = null;
  openPage?.syncSelection?.();
};
export const startMoving = (pathOrItems, isFolder = false) => {
  const raw = Array.isArray(pathOrItems)
    ? pathOrItems.map(x => (typeof x === 'string' ? { path: x, isFolder: false } : { path: x.path, isFolder: !!x.isFolder }))
    : [{ path: pathOrItems, isFolder: !!isFolder }];
  const items = pruneNested(raw.filter(x => x && x.path));
  if (!items.length) return;
  moving = items;
  movingFocusDest = true; // a Move begins where you say which folder: its name is the quickest way there
  movingQuery = '';
  movingOrigin = viewFolder;
  movingOriginHash = location.hash;
  if (isFolded() && openPage?.col && !openPage.col.getClientRects().length) revealRail();
  redraw();
};
export const isMoving = () => moving != null;
// Another window, an agent or your own editor wrote among your notes.
let heard = null,
  drawing = false,
  more = false; // something came while the last was still being drawn
/** One at a time: two at once would leave an older page beside the newer. */
async function afresh(ready = false) {
  heard = null;
  more = true;
  if (drawing) return;
  drawing = true;
  while (more) {
    more = false;
    partialInDraw = false;
    const target = openPage;
    // The change is told of before the list of notes has it: asked this way, the list is brought up to date first.
    if (!ready) await ask('/api/notes/tree', { sync: 1 }).catch(() => {});
    ready = false;
    forget();
    if (target && target === openPage) {
      await Promise.all([target.redrawColumn?.(), target.redrawFolder?.(), target.redrawAside?.()]).catch(() => {});
    }
  }
  drawing = false;
  if (partialInDraw) {
    if (readingActive === false) scheduleReadingRetry();
    else sawPartial = true;
  } else {
    sawPartial = false;
    readingRetries = 0;
    clearReadingRetry();
  }
}
/** A change of a note, or of another file among them (a canvas); without a name when some news was missed. */
export const ofNotes = c => c.kind === 'note-doc' || c.kind === 'note-file';
const READING_WAITS = [400, 1000, 2500, 5000];
let readingActive = null, sawPartial = false, readingRetries = 0, readingTimer = 0, partialInDraw = false;
const clearReadingRetry = () => { clearTimeout(readingTimer); readingTimer = 0; };
function scheduleReadingRetry() {
  if (readingTimer || !openPage || readingActive !== false) return;
  const delay = READING_WAITS[Math.min(Math.max(0, readingRetries - 1), READING_WAITS.length - 1)];
  readingTimer = setTimeout(() => {
    readingTimer = 0;
    if (!openPage || readingActive === true) return;
    readingRetries++;
    firstFolder = null;
    clearTimeout(heard);
    void afresh(true);
  }, delay);
}
function noteReading(res) {
  if (!res?.reading) return;
  if (drawing) {
    partialInDraw = true;
    if (readingActive !== false) sawPartial = true;
    return;
  }
  if (readingActive === false) {
    if (readingRetries === 0 && !readingTimer) {
      readingRetries = 1;
      firstFolder = null;
      clearTimeout(heard);
      void afresh(true);
    } else {
      scheduleReadingRetry();
    }
  } else {
    sawPartial = true;
  }
}
on('search:reading', ({ active }) => {
  readingActive = Boolean(active);
  if (readingActive) { clearReadingRetry(); readingRetries = 0; }
});
on('reading:idle', () => {
  readingActive = false;
  if (!sawPartial) return;
  sawPartial = false;
  if (readingRetries === 0 && !readingTimer) {
    readingRetries = 1;
    firstFolder = null;
    if (openPage) { clearTimeout(heard); void afresh(true); }
  } else {
    scheduleReadingRetry();
  }
});
on('reading:done', () => {
  readingActive = false;
  sawPartial = false;
  readingRetries = 0;
  clearReadingRetry();
  firstFolder = null;
  if (openPage) { clearTimeout(heard); void afresh(true); }
});
on('elsewhere', ({ changes, own }) => {
  const notes = changes && changes.filter(ofNotes);
  if (notes && !notes.length) return;
  firstFolder = null;
  const P = openPage;
  const pathChanges = P?.path && notes ? notes.filter(c => !c.relPath || c.relPath === P.path) : null;
  const onlyRemovedOwn = Boolean(own && pathChanges && pathChanges.length && pathChanges.every(c => c.relPath === P.path && c.action === 'removed'));
  if (P?.path && (!pathChanges || pathChanges.length) && !onlyRemovedOwn && !isMovingAway(P.path)) P.follow?.(); // also after your own save: what another wrote right after it is told of as yours
  if (own) return;
  clearTimeout(heard);
  heard = setTimeout(afresh, 300); // many files may change at once
});

// ---------- the column: one folder at a time, with the way back above ----------
const OPEN_KEY = 'notes.open';
const SORT_KEY = 'notes.sort';
const normFolder = p => String(p || '').normalize('NFC');
const readOpen = () => new Set((store.get(OPEN_KEY, []) || []).filter(x => typeof x === 'string' && x).map(normFolder));
const writeOpen = set => store.set(OPEN_KEY, [...set]);
const getSort = () => (store.get(SORT_KEY, 'name') === 'updated' ? 'updated' : 'name');
const setSort = mode => store.set(SORT_KEY, mode === 'updated' ? 'updated' : 'name');
const ancestorsOf = folder => {
  if (!folder) return [];
  const parts = normFolder(folder).split('/'), out = [];
  for (let i = 0; i < parts.length; i++) out.push(parts.slice(0, i + 1).join('/'));
  return out;
};
let viewFolder = ''; // folder currently shown in the column
let browsingInBar = false; // true while exploring folders inside the bar itself
let syncedRouteKey = null; // last route key synced into viewFolder
let returnFrom = ''; // child folder path to mark & focus when stepping back up
let pendingSlide = null; // 'in' | 'out' | null
/** When an open note follows a folder rename done elsewhere, keep the side list with it. */
export function followFolder(oldFolder, newFolder) {
  const from = normFolder(oldFolder), to = normFolder(newFolder);
  if (!from || from === to) return;
  const cur = normFolder(viewFolder);
  if (cur === from) {
    viewFolder = to;
    browsingInBar = false;
    returnFrom = '';
    pendingSlide = null;
  } else if (cur.startsWith(from + '/')) {
    viewFolder = (to ? to + '/' : '') + cur.slice(from.length + 1);
    browsingInBar = false;
    returnFrom = '';
    pendingSlide = null;
  }
}
const folderScroll = new Map(); // folder -> scrollTop kept while navigating
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let treeSpot = null, fromTree = '', clickedTop = 0; // kept across navigations so clicking in the bar does not jump it

const onlyPictures = f => !f.notes && f.pictures > 0 && f.pictures === f.attachments;
const counted = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }), // Day 2 comes before Day 10, and apple before Zoo
  byName = (list, name) => list.map(x => [name(x), x]).sort((a, b) => counted.compare(a[0], b[0])).map(x => x[1]),
  byUpdated = (list, name) => [...list].sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0) || counted.compare(name(a), name(b))),
  orderedFolders = (list, mode) => [...list].sort((a, b) =>
    onlyPictures(a) - onlyPictures(b)
    || (mode === 'updated' ? (b.mtimeMs || 0) - (a.mtimeMs || 0) : 0)
    || counted.compare(a.name, b.name)),
  orderedLeaves = (list, name, mode) => (mode === 'updated' ? byUpdated(list, name) : byName(list, name));
async function level(folder, again) {
  const key = normFolder(folder);
  if (!again && levels.has(key)) return levels.get(key);
  // The tree already includes every direct file, its title and access.
  const early = !folder && !again && firstFolder;
  const reply = early && await early.tree;
  const current = early && early === firstFolder;
  if (current) firstFolder = null;
  const tree = (current && reply) || await ask('/api/notes/tree', { folder });
  noteReading(tree);
  const it = {
    exists: tree.exists !== false,
    reading: Boolean(tree.reading),
    movedTo: tree.movedTo || '',
    trail: tree.trail || [],
    folders: [...(tree.folders || [])].filter(f => !pendingRemoved.has(f.path)).sort((a, b) => onlyPictures(a) - onlyPictures(b)), // those after the ones with something to read
    files: byName((tree.files || []).filter(f => !isNote(f.path) && !pendingRemoved.has(f.path)), f => called(f.name)),
    notes: byName((tree.files || []).filter(n => isNote(n.path) && !pendingRemoved.has(n.path)), n => n.title || stem(n.path)),
    allowAgents: tree.allowAgents,
  };
  const added = pendingAdded.get(key);
  if (added?.size) {
    for (const entry of added.values()) {
      if (pendingRemoved.has(entry.path)) continue;
      const list = entry._isFolder ? it.folders : isNote(entry.path) ? it.notes : it.files;
      if (!list.some(x => x.path === entry.path)) list.push(entry);
    }
    sortLevel(it);
  }
  levels.set(key, it);
  return it;
}
/** Puts these in a container and leaves alone what is there already: a row that is being pressed, has the focus or an open
    menu stays, and so do inline inputs (.nc-name) and note outlines (.nc-heads). */
function keyOf(el) {
  return el._k || null;
}
function patchAttrs(el, next) {
  for (const attr of [...el.attributes]) if (!next.hasAttribute(attr.name)) el.removeAttribute(attr.name);
  for (const attr of [...next.attributes]) if (el.getAttribute(attr.name) !== attr.value) el.setAttribute(attr.name, attr.value);
}
function reconcile(container, rows) {
  const skip = el => el.classList && (el.classList.contains('nc-name') || el.classList.contains('nc-heads'));
  const clear = (from, to) => {
    for (let x = from, next; x && x !== to; x = next) {
      next = x.nextElementSibling;
      if (!skip(x)) x.remove();
    }
  };
  const same = (a, b) => {
    const ka = keyOf(a), kb = keyOf(b);
    if (ka && kb) return ka === kb;
    return a.isEqualNode(b);
  };
  let at = container.firstElementChild;
  while (at && skip(at)) at = at.nextElementSibling;
  for (const row of rows) {
    let old = at;
    while (old && (skip(old) || !same(old, row))) old = old.nextElementSibling;
    if (old) {
      clear(at, old);
      if (old !== row) updateNode(old, row);
      at = old.nextElementSibling;
      while (at && skip(at)) at = at.nextElementSibling;
    } else {
      container.insertBefore(row, at);
    }
  }
  clear(at, null);
}
function updateNode(old, next) {
  if (old.classList.contains('nc-row') && next.classList.contains('nc-row')) {
    updateRow(old, next);
    return;
  }
  if (old.classList.contains('nc-note-row') && next.classList.contains('nc-note-row')) {
    patchAttrs(old, next);
    const oldA = old.querySelector(':scope > a.nc-note'), nextA = next.querySelector(':scope > a.nc-note');
    if (oldA && nextA) {
      patchAttrs(oldA, nextA);
      const os = oldA.querySelector('.nc-note-t'), ns = nextA.querySelector('.nc-note-t');
      if (os && ns && os.textContent !== ns.textContent) os.textContent = ns.textContent;
      else if (!os && !ns && oldA.textContent !== nextA.textContent) oldA.textContent = nextA.textContent;
    }
    const oldAct = old.querySelector(':scope > .nc-row-act'), nextAct = next.querySelector(':scope > .nc-row-act');
    if (oldAct && !nextAct) oldAct.remove();
    else if (!oldAct && nextAct) old.append(nextAct);
    else if (oldAct && nextAct) { const exp = oldAct.getAttribute('aria-expanded'); patchAttrs(oldAct, nextAct); if (exp === 'true') oldAct.setAttribute('aria-expanded', 'true'); }
    return;
  }
  if (old.classList.contains('nc-tree') && next.classList.contains('nc-tree')) {
    patchAttrs(old, next);
    reconcile(old, [...next.children]);
    return;
  }
  if (old.classList.contains('nc-pane') && next.classList.contains('nc-pane')) {
    patchAttrs(old, next);
    reconcile(old, [...next.children]);
    return;
  }
  if (old.classList.contains('nc-win') && next.classList.contains('nc-win')) {
    patchAttrs(old, next);
    return;
  }
  if (old.classList.contains('nc-order-bar') && next.classList.contains('nc-order-bar')) {
    const oldBtn = old.querySelector('.nc-sort'), nextBtn = next.querySelector('.nc-sort');
    if (oldBtn && nextBtn) {
      patchAttrs(oldBtn, nextBtn);
      if (oldBtn.textContent !== nextBtn.textContent) oldBtn.textContent = nextBtn.textContent;
    }
    return;
  }
  if (old.classList.contains('nc-recent') || old.classList.contains('project-rules')) return; // manages its own body
  if (old.tagName === next.tagName) {
    patchAttrs(old, next);
    if (old.classList.contains('nc-dir') && next.classList.contains('nc-dir')) {
      const os = old.querySelector('span'), ns = next.querySelector('span');
      if (os && ns && os.textContent !== ns.textContent) os.textContent = ns.textContent;
      const ob = old.querySelector('b'), nb = next.querySelector('b');
      if (ob && nb && ob.textContent !== nb.textContent) ob.textContent = nb.textContent;
      else if (!ob && nb) { const goEl = old.querySelector('.nc-go'); if (goEl) goEl.before(nb.cloneNode(true)); else old.append(nb.cloneNode(true)); }
      else if (ob && !nb) ob.remove();
    } else if (old.textContent !== next.textContent) {
      old.textContent = next.textContent;
    }
  }
}
function updateRow(oldRow, nextRow) {
  patchAttrs(oldRow, nextRow);
  const oldA = oldRow.querySelector(':scope > a.nc-dir'), nextA = nextRow.querySelector(':scope > a.nc-dir');
  if (oldA && nextA) updateNode(oldA, nextA);
  const oldM = oldRow.querySelector(':scope > .nc-row-act'), nextM = nextRow.querySelector(':scope > .nc-row-act');
  if (oldM && !nextM) oldM.remove();
  else if (!oldM && nextM) oldRow.append(nextM);
  else if (oldM && nextM) { const exp = oldM.getAttribute('aria-expanded'); patchAttrs(oldM, nextM); if (exp === 'true') oldM.setAttribute('aria-expanded', 'true'); }
}
const keyedEl = (k, el) => ((el._k = k), el);
function settle(list, rows) {
  reconcile(list, rows);
}
function knownNoteTitle(path) {
  if (!path) return '';
  const lvl = levels.get(normFolder(parent(path)));
  const inLvl = lvl?.notes?.find(n => n.path === path);
  if (inLvl?.title) return inLvl.title;
  const inRec = Array.isArray(recentCache) ? recentCache.find(n => n.path === path) : null;
  if (inRec?.title) return inRec.title;
  if (verifiedLastNote?.path === path && verifiedLastNote.status === 'exists' && verifiedLastNote.note?.title) {
    return verifiedLastNote.note.title;
  }
  return '';
}

/** Keeps cached tree, recent list, and last-opened note aligned with a note's current title. Returns true when a cached folder row changed. */
export function syncNoteTitle(path, title) {
  if (!path || !isNote(path)) return false;
  const clean = typeof title === 'string' && title.trim() ? title.trim() : stem(path);
  let treeChanged = false;
  const lvl = levels.get(normFolder(parent(path)));
  const row = lvl?.notes?.find(n => n.path === path);
  if (row && (row.title || stem(row.path)) !== clean) {
    row.title = clean;
    lvl.notes = byName(lvl.notes, n => n.title || stem(n.path));
    treeChanged = true;
  }
  const rec = Array.isArray(recentCache) ? recentCache.find(n => n.path === path) : null;
  if (rec) rec.title = clean;
  if (verifiedLastNote?.path === path && verifiedLastNote.status === 'exists' && verifiedLastNote.note) {
    if (verifiedLastNote.note.title !== clean) {
      verifiedLastNote = { ...verifiedLastNote, note: { ...verifiedLastNote.note, title: clean } };
      emit('notes:place');
    }
  } else if (lastOpenedNote() === path) {
    verifiedLastNote = { path, note: { path, title: clean, folder: parent(path) }, status: 'exists' };
    emit('notes:place');
  }
  return treeChanged;
}

/* What you were in, the last first: notes by their paths, and the addresses of the last book and the last chapter
   of yours. A note's path is asked for again before it is shown. */
export function wasIn(what, before, title) {
  const all = store.get('lately', []), kind = what[0] === '#' ? what.split('/')[0] + '/' : null;
  let notes = 0; // the two addresses stay, however many notes follow them
  if (all[0] !== what || before) store.set('lately', [what, ...all.filter(x => x !== what && x !== before && !(kind && x.startsWith(kind)))].filter(x => x[0] === '#' || notes++ < 12));
  if (what[0] !== '#' && isNote(what)) {
    store.set('last.notes', what);
    const named = (typeof title === 'string' && title.trim()) ? title.trim() : (knownNoteTitle(what) || stem(what));
    verifiedLastNote = { path: what, note: { path: what, title: named, folder: parent(what) }, status: 'exists' };
    emit('notes:place');
  }
}
const SCROLL_KEY = 'note.scroll';
let verifiedLastNote = null; // { path, note, status: 'exists' | 'missing' }
let lastNoteInflight = null; // { path, promise }

export function invalidateLastNote() {
  verifiedLastNote = null;
  lastNoteInflight = null;
}

export function lastOpenedNote() {
  const saved = store.get('last.notes', undefined);
  if (saved === null) return null;
  if (typeof saved === 'string' && saved && isNote(saved)) return saved;
  return store.get('lately', []).find(x => typeof x === 'string' && x[0] !== '#' && isNote(x)) || null;
}

/** Synchronously returns the already-verified last-opened note matching current state, or null. */
export function peekLastNote() {
  const last = lastOpenedNote();
  if (!last || !verifiedLastNote || verifiedLastNote.path !== last) return null;
  return verifiedLastNote.status === 'exists' ? verifiedLastNote.note : null;
}

/** Whether the last-opened note has been asked for already: it is there, or it is gone. */
export const lastNoteKnown = () => Boolean(verifiedLastNote) && verifiedLastNote.path === lastOpenedNote();

/** Single source for what opening `#human-memory` resumes (and what the left bar names beside Notes). */
export async function resolveLastNote({ force = false, prune = false } = {}) {
  const last = lastOpenedNote();
  if (!last) {
    verifiedLastNote = null;
    return { path: null, note: null, status: 'none' };
  }
  if (!force && verifiedLastNote && verifiedLastNote.path === last) {
    return verifiedLastNote;
  }
  if (!force && lastNoteInflight && lastNoteInflight.path === last) {
    return lastNoteInflight.promise;
  }
  const run = (async () => {
    const check = await ask('/api/notes/list', { path: last }).catch(() => null);
    if (!check) return { path: last, note: null, status: 'error' };
    const match = check.notes?.find(n => n.path === last) || null;
    if (match) {
      const res = { path: last, note: match, status: 'exists' };
      if (lastOpenedNote() === last) verifiedLastNote = res;
      return res;
    }
    if (prune && lastOpenedNote() === last) clearLastOpened(last);
    const res = { path: last, note: null, status: 'missing' };
    if (lastOpenedNote() === last) verifiedLastNote = res;
    return res;
  })().finally(() => {
    if (lastNoteInflight && lastNoteInflight.promise === run) lastNoteInflight = null;
  });
  lastNoteInflight = { path: last, promise: run };
  return run;
}

export function clearLastOpened(path) {
  const saved = store.get('last.notes', undefined);
  if (typeof saved === 'string' && (!path || saved === path || saved.startsWith(path + '/'))) store.set('last.notes', null);
  if (path) {
    const lately = store.get('lately', []);
    const next = lately.filter(x => x !== path && !x.startsWith(path + '/'));
    if (next.length !== lately.length) store.set('lately', next);
    const map = store.get(SCROLL_KEY, null);
    if (map && typeof map === 'object') {
      let changed = false;
      const out = { ...map };
      for (const k of Object.keys(out)) if (k === path || k.startsWith(path + '/')) { delete out[k]; changed = true; }
      if (changed) store.set(SCROLL_KEY, out);
    }
  }
  verifiedLastNote = null;
  emit('notes:place');
}
export function savedNoteScroll(path) {
  const all = store.get(SCROLL_KEY, null);
  return (path && all && typeof all === 'object' && all[path]) || null;
}
export function saveNoteScroll(path, spot) {
  if (!path) return;
  const all = { ...(store.get(SCROLL_KEY, null) || {}) };
  delete all[path];
  if (spot && spot.top > 0) all[path] = spot;
  const keys = Object.keys(all);
  for (let i = 0; i < keys.length - 40; i++) delete all[keys[i]];
  store.set(SCROLL_KEY, all);
}
const HEAD = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?=\r?\n|$)/; // its properties
/** Where you last wrote in a note, { path, at }, or in one of your days, { day, date, at }, for the morning page: the end of what you put in. Nothing once
    you write in a manuscript again (places/studio.js). What you only took out, boxes you ticked, and the properties at the head are not writing. */
export function wroteIn(where, was, text) {
  let a = 0, b = 0;
  const most = Math.min(was.length, text.length);
  while (a < most && was[a] === text[a]) a++;
  while (b < most - a && was.at(-1 - b) === text.at(-1 - b)) b++;
  const put = text.slice(a, text.length - b), bare = s => s.replace(/^([ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[[^\]\n]\]/gm, '$1');
  if (!/[\p{L}\p{N}]/u.test(put) || bare(was) === bare(text) || text.length - b < (HEAD.exec(text)?.[0].length || 0)) return;
  store.set('last.note', { ...where, at: text.length - b });
  if (where.path) { const on = iso(), had = store.get('notes.days', null), days = had?.month === on.slice(0, 7) ? had.days : []; if (!days.includes(+on.slice(8))) store.set('notes.days', { month: on.slice(0, 7), days: [...days, +on.slice(8)] }); } // for the month on the morning page (js/month.js)
  // What no copy of a day can tell the page in the evening (js/evening.js): what stood there when you first wrote in it that day, as prints of its
  // sentences, or that it was empty; and that a page or more came into it at once.
  const id = where.path || where.day, now = Date.now(), today = (store.get('notes.today', null) || []).filter(x => dayOf(x.at) === dayOf(now)), mine = today.filter(x => x.id === id), more = [];
  if (!mine.some(x => x.how !== 'came')) more.push(was.trim() ? { id, how: 'stood', at: now, prints: keysOf(was).map(print).join(' ') } : { id, how: 'begun', at: now });
  if (put.length > 1400 && !mine.some(x => x.how === 'came')) more.push({ id, how: 'came', at: now });
  if (more.length) store.set('notes.today', [...today, ...more]);
}
/** The note you last wrote in has another name, or lies elsewhere. */
export function lastWroteMoved(from, to) {
  const last = store.get('last.note', null), path = last?.path && newName(last.path, { from, to });
  if (path) store.set('last.note', { ...last, path });
  const lastOpened = store.get('last.notes', null), movedOpened = typeof lastOpened === 'string' && newName(lastOpened, { from, to });
  if (movedOpened) { store.set('last.notes', movedOpened); verifiedLastNote = null; emit('notes:place'); }
  const lately = store.get('lately', []);
  if (lately.length) {
    let changedLately = false;
    const nextLately = lately.map((x) => {
      const nx = typeof x === 'string' && x[0] !== '#' ? newName(x, { from, to }) : null;
      if (nx) { changedLately = true; return nx; }
      return x;
    });
    if (changedLately) store.set('lately', [...new Set(nextLately)]);
  }
  const scrollMap = store.get(SCROLL_KEY, null);
  if (scrollMap && typeof scrollMap === 'object') {
    let changed = false;
    const nextMap = {};
    for (const [k, v] of Object.entries(scrollMap)) {
      const nk = newName(k, { from, to });
      if (nk) { nextMap[nk] = v; changed = true; }
      else nextMap[k] = v;
    }
    if (changed) store.set(SCROLL_KEY, nextMap);
  }
  const today = store.get('notes.today', null) || [], named = today.map(x => ({ ...x, id: newName(x.id, { from, to }) || x.id }));
  if (named.some((x, i) => x.id !== today[i].id)) store.set('notes.today', named);
  const made = store.get('morning', null), note = made?.page?.note, now = note?.startsWith('note:') && newName(note.slice(5), { from, to }); // or it stands on the page of today (js/morning.js)
  if (now) store.set('morning', { ...made, page: { ...made.page, note: 'note:' + now } });
}
export async function lastNotes() {
  const paths = store.get('lately', []).filter(x => x[0] !== '#');
  if (!paths.length) return [];
  return (await api('GET', '/api/notes/list?' + paths.map(p => 'path=' + encodeURIComponent(p)).join('&'))).notes.filter(n => isNote(n.path));
}

/** What the column looks for when it is next drawn. */
export function lookFor(words, opts = null) {
  seekingAt = location.hash;
  sought = words;
  if (opts && typeof opts === 'object') {
    searchFolder = normFolder(opts.folder || '');
    searchAll = opts.all !== undefined ? Boolean(opts.all) : !searchFolder;
    restoredFindFolder = opts.viewFolder !== undefined ? normFolder(opts.viewFolder) : null;
    if (restoredFindFolder !== null) viewFolder = restoredFindFolder;
    pendingFindSpot = opts.spot && typeof opts.spot === 'object' ? opts.spot : null;
  } else {
    searchAll = true;
    restoredFindFolder = null;
    pendingFindSpot = null;
  }
}
/** Resets the column's Find query when leaving Notes for another place so returning shows the folders again. */
export function clearFind() {
  sought = '';
  seekingAt = null;
  searchFolder = '';
  searchAll = true;
  told = '';
  syncedRouteKey = '';
  pendingFindSpot = null;
  restoredFindFolder = null;
}
let seekingAt = null; // the page on which you look for something: in a very narrow window what is found stands above it there, and under what you open from it
let told = ''; // what was looked for when it was last said how much there is: not again beside every note you open from there
let pendingFindSpot = null; // restored .nc-list sight when coming Back to a Find view
let restoredFindFolder = null; // restored viewFolder for a Back-restored Find view
export function column(P) {
  const list = h('div', { class: 'nc-list', 'data-held': 'column' });
  const way = h('div', { class: 'nc-way', hidden: true });
  Object.defineProperty(P, 'viewFolder', { get: () => viewFolder, configurable: true });
  let turn = 0,
    timer = null,
    telling = null,
    drawPending = null;
  const runDraw = () => {
    const p = draw().finally(() => { if (drawPending === p) drawPending = null; });
    drawPending = p;
    return p;
  };
  // Sync viewFolder when arriving from a note/folder opened outside the bar, never ripping it away while browsing inside.
  const routeKey = (P.folder || '') + '\0' + (P.path || '') + '\0' + (state.route?.arg || '');
  if (routeKey !== syncedRouteKey) {
    syncedRouteKey = routeKey;
    const openingNew = (state.route?.arg || '').split('/')[0] === 'new';
    const inBar = Boolean(P.col.contains(document.activeElement));
    if (restoredFindFolder !== null) {
      viewFolder = restoredFindFolder;
      restoredFindFolder = null;
      browsingInBar = false;
      returnFrom = '';
      pendingSlide = null;
    } else if (openingNew || !browsingInBar || !inBar) {
      viewFolder = normFolder(P.folder);
      browsingInBar = false;
      returnFrom = '';
      pendingSlide = null;
    }
  } else if (restoredFindFolder !== null) {
    viewFolder = restoredFindFolder;
    restoredFindFolder = null;
  }
  if (!sought.trim()) { searchFolder = viewFolder || ''; searchAll = true; pendingFindSpot = null; }
  const findClear = h('button', {
    type: 'button',
    class: 'nc-find-clear',
    'aria-label': 'Clear search',
    hidden: !sought.trim(),
    onclick: () => clearFindNow({ focus: true }),
  }, '×');
  const syncFindClear = () => { findClear.hidden = !P.find.value; };
  function clearFindNow({ focus = false } = {}) {
    clearTimeout(timer); timer = null;
    clearTimeout(telling);
    P.find.value = sought = '';
    viewFolder = normFolder(P.folder);
    browsingInBar = false;
    searchFolder = viewFolder || '';
    searchAll = true;
    told = '';
    pendingFindSpot = null;
    restoredFindFolder = null;
    syncFindClear();
    seek(false);
    void runDraw();
    if (focus) P.find.focus({ preventScroll: true });
  }
  P.find = h('input', {
    class: 'nc-find',
    type: 'search',
    placeholder: 'Find',
    'aria-label': 'Find in your notes',
    value: sought,
    oninput: () => {
      if (P.find.value === sought && shownFor) return;
      const wasEmpty = !sought.trim();
      sought = P.find.value;
      pendingFindSpot = null;
      syncFindClear();
      if (wasEmpty || !sought.trim()) { searchFolder = viewFolder || ''; searchAll = true; }
      seek(true);
      clearTimeout(timer);
      clearTimeout(telling); // you have not stopped typing
      timer = setTimeout(() => { timer = null; void runDraw(); }, 70);
    },
  });
  P.findState = () => {
    const q = P.find?.value || '';
    if (!q) return null;
    const spot = list.scrollTop > 0 ? sightOf(list, 'a') : null;
    return {
      q,
      all: Boolean(searchAll),
      folder: searchFolder || '',
      viewFolder: normFolder(viewFolder),
      ...(spot && spot.top > 0 ? { spot } : {}),
    };
  };
  P.closeColumnFind = () => {
    if (!P.find.value) return false;
    const ae = document.activeElement;
    if (!ae || (!P.col.contains(ae) && !ae.closest?.('#head'))) return false;
    clearFindNow({ focus: P.col.contains(ae) });
    return true;
  };
  const seek = on => P.page.classList.toggle('seeking', !!((seekingAt = on ? location.hash : null) && sought.trim()));
  seek(seekingAt === location.hash);
  const pickedCount = h('span', { class: 'nc-picked-n' });
  const pickedBar = h(
    'div',
    { class: 'nc-picked', role: 'group', 'aria-label': 'Selected notes', hidden: true },
    pickedCount,
    b('Move', () => startMoving([...selected.values()]), 'main'),
    b('Clear', () => clearSelection()),
  );
  const pickableRows = () => [...P.col.querySelectorAll('.nc-tree a[data-id]'), ...P.page.querySelectorAll('.fp a.fp-row[data-id]')];
  P.syncSelection = () => {
    const n = selected.size;
    const wasInPicked = pickedBar.contains(document.activeElement);
    pickedBar.hidden = !n || !!moving;
    const topRow = P.col.querySelector('.nc-head > .nc-top:not(.nc-top-move)');
    if (topRow) topRow.inert = !pickedBar.hidden;
    if (wasInPicked && pickedBar.hidden && !moving) {
      (P.col.querySelector('.nc-tree a[role="treeitem"]') || P.find)?.focus({ preventScroll: true });
    }
    if (n) pickedCount.textContent = `${n} selected`;
    for (const el of pickableRows()) {
      const on = selected.has(el.dataset.id);
      el.classList.toggle('is-picked', on);
      if (el.getAttribute('role') === 'treeitem') el.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  };
  const togglePick = (path, isFolder, visibleEls, e) => {
    if (e.shiftKey) {
      const ids = flatIndex.length && visibleEls === null
        ? flatIndex.filter(x => x.id).map(x => ({ path: x.id, isFolder: x.isDir }))
        : visibleEls.map(el => ({ path: el.dataset.id, isFolder: el.classList.contains('nc-dir') }));
      const toIdx = ids.findIndex(x => x.path === path);
      let fromIdx = anchorPath ? ids.findIndex(x => x.path === anchorPath) : -1;
      if (fromIdx < 0) fromIdx = ids.findIndex(x => x.path === P.path || x.path === viewFolder);
      if (fromIdx < 0) fromIdx = toIdx;
      if (!(e.ctrlKey || e.metaKey)) selected.clear();
      const [lo, hi] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
      for (let i = lo; i <= hi; i++) selected.set(ids[i].path, ids[i]);
      if (!anchorPath && ids[fromIdx]) anchorPath = ids[fromIdx].path;
    } else {
      if (selected.has(path)) selected.delete(path);
      else selected.set(path, { path, isFolder });
      anchorPath = path;
    }
    P.syncSelection();
    if (selected.size) announce(`${selected.size} selected`);
  };
  P.togglePick = togglePick;
  list.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    if (a.closest('.nc-tree') && !moving && !a.classList.contains('nc-root') && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      const id = a.dataset.id;
      if (id) {
        e.preventDefault();
        togglePick(id, a.classList.contains('nc-dir'), null, e);
        return;
      }
    }
    if (selected.size && !e.ctrlKey && !e.metaKey && !e.shiftKey) clearSelection();
    if (a.closest('.nc-tree') && !a.classList.contains('nc-dir')) {
      browsingInBar = false;
      fromTree = a.getAttribute('href') || '';
      clickedTop = a.getBoundingClientRect().top - list.getBoundingClientRect().top;
      treeSpot = sightOf(list);
    } else if (a.closest('.nc-recent') || a.closest('.nc-hit')) {
      browsingInBar = false;
    }
    seek(false);
    P.page.scrollTop = 0;
  });
  let dropTarget = null, expandTimer = 0, expandFor = null;
  const clearDrop = () => {
    clearTimeout(expandTimer);
    expandTimer = 0;
    expandFor = null;
    if (dropTarget) { dropTarget.classList.remove('is-drop'); dropTarget = null; }
  };
  const endDrag = () => {
    const was = Boolean(dragItems || P.col.classList.contains('is-dragging-tree'));
    clearDrop();
    dragItems = null;
    P.col.classList.remove('is-dragging-tree');
    for (const el of [...P.col.querySelectorAll('.is-dragging'), ...P.page.querySelectorAll('.is-dragging')]) el.classList.remove('is-dragging');
    if (was) emit('notes:dragend');
  };
  P.beginDrag = (e, path, isFolder) => {
    if (moving) return e.preventDefault();
    const items = selected.has(path) ? pruneNested([...selected.values()]) : [{ path, isFolder }];
    dragItems = items;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', items.map(x => x.path).join('\n')); } catch {}
    P.col.classList.add('is-dragging-tree');
    const paths = new Set(items.map(x => x.path));
    for (const el of pickableRows()) {
      if (paths.has(el.dataset.id)) el.classList.add('is-dragging');
    }
  };
  P.endDrag = endDrag;
  list.addEventListener('dragstart', e => {
    const a = e.target.closest('.nc-tree a[role="treeitem"]:not(.nc-root)[data-id]');
    if (!a) return;
    P.beginDrag(e, a.dataset.id, a.classList.contains('nc-dir'));
  });
  list.addEventListener('dragend', endDrag);
  // When hovering a folder opens it mid-drag, the dragged row is removed from the DOM and dragend no longer bubbles.
  // End the drag from the document/window on dragend, drop, idle move (no button), pointerup, Escape, or window blur.
  const onDocDragEnd = () => { if (dragItems) endDrag(); };
  const onDocDrop = () => { if (dragItems) endDrag(); };
  const onDocIdleMove = e => { if (dragItems && e.buttons === 0) endDrag(); };
  const onDocPointerUp = () => { if (dragItems) endDrag(); };
  const onDocDragKey = e => { if (dragItems && e.key === 'Escape') endDrag(); };
  const onWinBlur = () => { if (dragItems) endDrag(); };
  document.addEventListener('dragend', onDocDragEnd, true);
  document.addEventListener('drop', onDocDrop);
  document.addEventListener('pointermove', onDocIdleMove, true);
  document.addEventListener('mousemove', onDocIdleMove, true);
  document.addEventListener('pointerup', onDocPointerUp, true);
  document.addEventListener('keydown', onDocDragKey, true);
  window.addEventListener('blur', onWinBlur);
  const dropZoneOf = target => {
    const crumb = target.closest('.nc-crumb');
    if (crumb && crumb.dataset.dest != null) return { el: crumb, dest: crumb.dataset.dest, enterable: false };
    const rootDrop = target.closest('.nc-root-drop');
    if (rootDrop) return { el: rootDrop, dest: '', enterable: false };
    const hereRow = target.closest('.nc-here-row[data-branch]');
    if (hereRow) return { el: hereRow, dest: hereRow.dataset.branch, enterable: false };
    const row = target.closest('.nc-row[data-branch]:not(.nc-here-row)');
    if (row) {
      const dirLink = row.querySelector(':scope > a.nc-dir');
      if (dirLink && dirLink.dataset.id != null) return { el: row, dest: dirLink.dataset.id, enterable: true };
    }
    return null;
  };
  P.col.addEventListener('dragover', e => {
    if (!dragItems) return;
    const zone = dropZoneOf(e.target);
    if (!zone || !canDropInto(dragItems, zone.dest)) {
      clearDrop();
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropTarget !== zone.el) {
      clearDrop();
      dropTarget = zone.el;
      dropTarget.classList.add('is-drop');
    }
    if (zone.enterable && expandFor !== zone.dest) {
      clearTimeout(expandTimer);
      expandFor = zone.dest;
      expandTimer = setTimeout(() => {
        if (dragItems && expandFor === zone.dest) void enterFolder(zone.dest, { focusFirst: false });
      }, 650);
    }
  });
  P.col.addEventListener('dragleave', e => {
    if (!dragItems) return;
    if (!P.col.contains(e.relatedTarget)) clearDrop();
  });
  P.col.addEventListener('drop', e => {
    if (!dragItems) return;
    const zone = dropZoneOf(e.target);
    const items = dragItems;
    endDrag();
    if (!zone || !canDropInto(items, zone.dest)) return;
    e.preventDefault();
    clearSelection();
    void moveMany(items, zone.dest, { stay: true });
  });
  P.stop.push(() => {
    clearTimeout(timer);
    clearTimeout(telling);
    document.removeEventListener('dragend', onDocDragEnd, true);
    document.removeEventListener('drop', onDocDrop);
    document.removeEventListener('pointermove', onDocIdleMove, true);
    document.removeEventListener('mousemove', onDocIdleMove, true);
    document.removeEventListener('pointerup', onDocPointerUp, true);
    document.removeEventListener('keydown', onDocDragKey, true);
    window.removeEventListener('blur', onWinBlur);
    endDrag();
  });
  P.seek = words => {
    told = '';
    searchAll = true;
    P.find.value = sought = words;
    syncFindClear();
    seek(true);
    draw();
  };
  let destInput = null, destActive = 0, destMatches = [];
  const moveLabel = () => {
    if (!moving) return '';
    return moving.length === 1 ? stem(moving[0].path) : `${moving.length} items`;
  };
  const cancelMoving = () => {
    moving = null;
    movingFocusDest = false;
    movingQuery = '';
    movingOrigin = null;
    movingOriginHash = '';
    drawnAgain();
  };
  const renderDestMatches = async () => {
    if (!moving || !destInput) return;
    const q = destInput.value.trim();
    movingQuery = destInput.value;
    if (!q) {
      destMatches = [];
      destActive = 0;
      movingFocusDest = document.activeElement === destInput; // emptied, and still where you type
      await draw();
      movingFocusDest = false; // said for that drawing only: a later one must not take you back to the box
      return;
    }
    if (!allFolderList) {
      const res = await ask('/api/notes/tree', { folder: '', allFolders: 1 }).catch(() => null);
      if (res && Array.isArray(res.allFolders)) allFolderList = res.allFolders;
    }
    if (!P.page.isConnected || !moving) return;
    const terms = termsOf(q);
    const candidates = [
      { path: '', name: 'Notes', trail: '' },
      ...(allFolderList || []).map(p => ({ path: p, name: p.split('/').pop(), trail: parent(p).split('/').filter(Boolean).join(' › ') })),
    ].filter(c => canDropInto(moving, c.path));
    const scored = [];
    for (const c of candidates) {
      const fn = fold(c.name), fp = fold(c.path || 'Notes');
      if (!holds(fp, terms) && !holds(fn, terms)) continue;
      const rank = fn === fold(q) ? 0 : fn.startsWith(fold(q)) ? 1 : holds(fn, terms) ? 2 : 3;
      scored.push({ ...c, rank });
    }
    scored.sort((a, b) => a.rank - b.rank || counted.compare(a.name, b.name));
    destMatches = scored.slice(0, 40);
    if (destActive >= destMatches.length) destActive = 0;
    const finishDestMove = destPath => {
      const items = moving, origin = movingOrigin, originHash = movingOriginHash;
      moving = null;
      movingFocusDest = false;
      movingQuery = '';
      movingOrigin = null;
      movingOriginHash = '';
      clearSelection();
      const target = normFolder(destPath);
      const movesOpenNote = Boolean(
        P.path && items.some(it => (it.isFolder ? P.path === it.path || P.path.startsWith(it.path + '/') : it.path === P.path)),
      );
      if (movesOpenNote) {
        viewFolder = target;
        browsingInBar = false;
        placed = false;
      }
      void moveMany(items, destPath, {
        stay: true,
        returnViewFolder: !movesOpenNote && location.hash === originHash ? origin : null,
      });
    };
    const paintDest = () => {
      if (!destMatches.length) {
        list.replaceChildren(h('p', { class: 'nc-none' }, 'No matching folders'));
        return;
      }
      list.replaceChildren(
        ...destMatches.map((c, idx) =>
          h(
            'button',
            {
              type: 'button',
              class: 'nc-dest-hit' + (idx === destActive ? ' on' : ''),
              'data-dest': c.path,
              onclick: () => finishDestMove(c.path),
            },
            h('span', { class: 'nc-t' }, c.name),
            c.trail ? h('span', { class: 'nc-in' }, c.trail) : null,
          ),
        ),
      );
      list.querySelector('.nc-dest-hit.on')?.scrollIntoView({ block: 'nearest' });
    };
    paintDest();
    destInput._paint = paintDest;
  };
  let putHereBtn = null;
  if (moving) {
    destInput = h('input', {
      class: 'nc-dest',
      type: 'search',
      placeholder: 'Find folder',
      'aria-label': 'Find folder to move to',
      value: movingQuery,
      oninput: () => {
        destActive = 0;
        void renderDestMatches();
      },
      onkeydown: e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (destInput.value) {
            destInput.value = '';
            destActive = 0;
            void renderDestMatches();
          } else {
            cancelMoving();
          }
          return;
        }
        if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && !destInput.value.trim()) {
          e.preventDefault();
          (P.col.querySelector('.nc-tree a[role="treeitem"]') || putHereBtn)?.focus({ preventScroll: true });
          return;
        }
        if (e.key === 'ArrowUp' && !e.ctrlKey && !e.metaKey && !e.altKey && !destInput.value.trim() && putHereBtn) {
          e.preventDefault();
          putHereBtn.focus({ preventScroll: true });
          return;
        }
        if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey && destMatches.length) {
          e.preventDefault();
          destActive = (destActive + 1) % destMatches.length;
          destInput._paint?.();
          return;
        }
        if (e.key === 'ArrowUp' && !e.ctrlKey && !e.metaKey && !e.altKey && destMatches.length) {
          e.preventDefault();
          destActive = (destActive - 1 + destMatches.length) % destMatches.length;
          destInput._paint?.();
          return;
        }
        if (e.key === 'Enter' && destInput.value.trim()) {
          e.preventDefault();
          const chosen = destMatches[destActive];
          if (chosen) {
            const items = moving, origin = movingOrigin, originHash = movingOriginHash;
            moving = null;
            movingFocusDest = false;
            movingQuery = '';
            movingOrigin = null;
            movingOriginHash = '';
            clearSelection();
            const target = normFolder(chosen.path);
            const movesOpenNote = Boolean(
              P.path && items.some(it => (it.isFolder ? P.path === it.path || P.path.startsWith(it.path + '/') : it.path === P.path)),
            );
            if (movesOpenNote) {
              viewFolder = target;
              browsingInBar = false;
              placed = false;
            }
            void moveMany(items, chosen.path, {
              stay: true,
              returnViewFolder: !movesOpenNote && location.hash === originHash ? origin : null,
            });
          }
        }
      },
    });
    const canPutNow = canDropInto(moving, viewFolder);
    putHereBtn = b('Put it here', () => putHere(P), canPutNow ? 'main' : 'is-quiet');
  }
  const moveDestName = (dir = viewFolder) => (dir ? stem(dir) : 'Notes');
  const announceMoveHere = (dir = viewFolder) => {
    if (!moving) return;
    announce(`Move ${moveLabel()} to ${moveDestName(dir)}, Put it here`);
  };
  const top = moving
    ? h(
        'div',
        { class: 'nc-head' },
        h(
          'div',
          { class: 'nc-top nc-top-move', role: 'group', 'aria-label': 'Move ' + moveLabel() + ' to ' + moveDestName(viewFolder) },
          h('span', { class: 'nc-moving' }, moveLabel()),
          h('div', { class: 'nc-move-acts' }, putHereBtn, b('Cancel', cancelMoving)),
        ),
        h('div', { class: 'nc-dest-wrap' }, destInput),
      )
    : h(
        'div',
        { class: 'nc-head' },
        h(
          'div',
          { class: 'nc-top' },
          h('div', { class: 'nc-find-wrap' }, P.find, findClear),
          b('New note', () => newNote(P, viewFolder), 'nc-new', keyed('N', 'New note')),
        ),
        h('div', { class: 'nc-root-drop', 'aria-hidden': 'true' }, 'Drop here for Notes'),
        pickedBar,
      );
  const here = (state.route.arg || '').split('/')[0],
    foot = (to, name) => h('a', { class: 'mbt', href: HOME + '/' + to, 'aria-current': here === to ? 'page' : null }, name);
  P.col.append(top, way, list, h('div', { class: 'nc-foot' }, foot('templates', 'Templates'), foot('trash', 'Trash')));
  if (moving) {
    if (movingFocusDest && destInput) {
      movingFocusDest = false;
      destInput.focus({ preventScroll: true });
    } else top.querySelector('.nc-top button').focus({ preventScroll: true }); // you went into a folder: put it here, or in one of the list under this
  }
  P.syncSelection();
  let placed = false, shownFor = ''; // whether the column has settled for this page, and the words it was last looked through for
  const VIRT_MIN = 40, OVERSCAN = 12;
  let windows = [], flatIndex = [], winRaf = 0;
  list.style.overflowAnchor = 'none';
  const estRowH = isDir => Math.max(24, Math.round((isDir ? 32 : 34) * (parseFloat(getComputedStyle(list).getPropertyValue('--u')) || 1)));
  function renderWindow(w, { force = false } = {}) {
    if (!w.el.isConnected) return;
    if (w.el.querySelector('.nc-name')) return;
    const total = w.items.length;
    if (!total) { w.el.replaceChildren(); w.lo = 0; w.hi = -1; w.outFocusIdx = -1; return; }
    const lr = list.getBoundingClientRect();
    const viewH = list.clientHeight || lr.height || 800;
    const winTop = w.el.getBoundingClientRect().top - lr.top + list.scrollTop;
    const relTop = list.scrollTop - winTop;
    const relBot = relTop + viewH;
    const rowH = w.rowH || estRowH(w.isDir);
    const estH = total * rowH;
    let lo, hi;
    if (relBot < -OVERSCAN * rowH || relTop > estH + OVERSCAN * rowH) {
      lo = 0; hi = -1;
    } else {
      lo = Math.max(0, Math.floor(relTop / rowH) - OVERSCAN);
      hi = Math.min(total - 1, Math.ceil(relBot / rowH) + OVERSCAN);
    }
    if (w.keepIdx >= 0 && w.keepIdx < total) {
      if (hi < lo) { lo = Math.max(0, w.keepIdx - OVERSCAN); hi = Math.min(total - 1, w.keepIdx + OVERSCAN); }
      else { lo = Math.min(lo, w.keepIdx); hi = Math.max(hi, w.keepIdx); }
    }
    const activeEl = w.el.contains(document.activeElement) ? document.activeElement : null;
    const activeLink = activeEl ? (activeEl.closest('.nc-note-row, .nc-row')?.querySelector(':scope > a[data-id]') || activeEl) : null;
    const hadFocus = activeLink?.dataset?.id || null;
    const hadActFocus = Boolean(activeEl?.classList?.contains('nc-row-act'));
    const focusIdx = hadFocus != null ? w.items.findIndex(item => w.idOf(item) === hadFocus) : -1;
    const outFocusIdx = focusIdx >= 0 && (hi < lo || focusIdx < lo || focusIdx > hi) ? focusIdx : -1;
    if (!force && w.lo === lo && w.hi === hi && w.outFocusIdx === outFocusIdx) return;
    const liveHeads = w.el.querySelector(':scope > .nc-heads');
    if (liveHeads) w.el._heads = liveHeads;
    const heads = w.activeIdx >= 0 ? w.el._heads : null;
    const makePad = (cls, px) => {
      const d = h('div', { class: cls, 'aria-hidden': 'true' });
      d.style.height = Math.max(0, px) + 'px';
      return d;
    };
    const renderOne = i => {
      const el = w.render(w.items[i]);
      // Virtualized windows already cap mounted rows; disabling content-visibility: auto inside them
      // keeps overscan rows at their real rendered height so padTop/rowH never drift.
      el.style.contentVisibility = 'visible';
      return { el, withHeads: Boolean(heads && (el.classList.contains('on') || el.querySelector?.(':scope > .nc-note.on'))) };
    };
    const frag = document.createDocumentFragment();
    const spacers = [];
    const addPad = (cls, count) => {
      const d = makePad(cls, count * rowH);
      spacers.push([d, count]);
      frag.append(d);
    };
    const appendIdx = i => {
      const { el, withHeads } = renderOne(i);
      frag.append(el);
      if (withHeads) frag.append(heads);
    };
    if (hi >= lo) {
      if (outFocusIdx >= 0 && outFocusIdx < lo) {
        // Keep a wheel-scrolled-away focused row mounted at its virtual offset so focus never drops to body.
        addPad('nc-pad-top', outFocusIdx);
        appendIdx(outFocusIdx);
        addPad('nc-pad-top', lo - outFocusIdx - 1);
      } else {
        addPad('nc-pad-top', lo);
      }
      for (let i = lo; i <= hi; i++) appendIdx(i);
      if (outFocusIdx > hi && outFocusIdx < total) {
        addPad('nc-pad-bot', outFocusIdx - hi - 1);
        appendIdx(outFocusIdx);
        addPad('nc-pad-bot', total - 1 - outFocusIdx);
      } else {
        addPad('nc-pad-bot', total - 1 - hi);
      }
    } else if (outFocusIdx >= 0 && outFocusIdx < total) {
      addPad('nc-pad-top', outFocusIdx);
      appendIdx(outFocusIdx);
      addPad('nc-pad-bot', total - 1 - outFocusIdx);
    } else {
      addPad('nc-pad-top', total);
      addPad('nc-pad-bot', 0);
    }
    const prevTop = list.scrollTop;
    w.el.replaceChildren(frag);
    w.lo = lo; w.hi = hi; w.outFocusIdx = outFocusIdx;
    if (!w.rowH && (hi >= lo || outFocusIdx >= 0)) {
      const mounted = [...w.el.querySelectorAll(':scope > .nc-note-row, :scope > .nc-row')];
      if (mounted.length) {
        const avg = mounted.reduce((s, el) => s + el.getBoundingClientRect().height, 0) / mounted.length;
        if (avg >= 18 && avg <= 96) {
          w.rowH = Math.round(avg * 2) / 2;
          w.el._rowH = w.rowH;
          for (const [d, count] of spacers) d.style.height = Math.max(0, count * w.rowH) + 'px';
        }
      }
    }
    if (list.scrollTop !== prevTop) list.scrollTop = prevTop;
    if (hadFocus) {
      const sameLink = w.el.querySelector(`a[data-id="${CSS.escape(hadFocus)}"]`);
      const same = hadActFocus ? (sameLink?.parentElement?.querySelector(':scope > .nc-row-act') || sameLink) : sameLink;
      if (same && document.activeElement !== same) same.focus({ preventScroll: true });
    }
  }
  function updateWindows(opts) {
    if (!windows.length || !list.isConnected) return;
    for (const w of windows) renderWindow(w, opts);
  }
  const scheduleWindows = () => {
    if (!windows.length || winRaf) return;
    winRaf = requestAnimationFrame(() => { winRaf = 0; updateWindows(); });
  };
  list.addEventListener('scroll', scheduleWindows, { passive: true });
  const bringElIntoSight = (el, { offsetTop = null, align = 'center' } = {}) => {
    if (!el || !el.isConnected || !list.contains(el)) return false;
    const lr = list.getBoundingClientRect(), er = el.getBoundingClientRect();
    const margin = offsetTop != null ? 0 : (align === 'nearest' ? 4 : 24);
    let delta = 0;
    if (offsetTop != null) {
      const diff = (er.top - lr.top) - offsetTop;
      if (Math.abs(diff) > 1) delta = diff;
    } else if (er.top < lr.top + margin) {
      delta = align === 'nearest'
        ? er.top - (lr.top + margin)
        : (er.top + er.height / 2) - (lr.top + lr.height / 2);
    } else if (er.bottom > lr.bottom - margin) {
      delta = align === 'nearest'
        ? er.bottom - (lr.bottom - margin)
        : (er.top + er.height / 2) - (lr.top + lr.height / 2);
    }
    if (Math.abs(delta) <= 0.5) return false;
    const before = list.scrollTop;
    list.scrollTop = Math.max(0, Math.round(before + delta));
    return list.scrollTop !== before;
  };
  const scrollToWinItem = (w, idx, offsetTop = null, { align = 'center' } = {}) => {
    if (!w || !w.el.isConnected || idx < 0 || idx >= w.items.length) return null;
    const id = w.idOf(w.items[idx]);
    let el = id ? w.el.querySelector(`a[data-id="${CSS.escape(id)}"]`) : null;
    w.keepIdx = idx;
    if (!el) {
      const rowH = w.rowH || estRowH(w.isDir);
      const lr = list.getBoundingClientRect();
      const winTop = w.el.getBoundingClientRect().top - lr.top + list.scrollTop;
      const viewH = list.clientHeight || lr.height || 800;
      const itemTop = winTop + idx * rowH;
      const margin = offsetTop != null ? 0 : (align === 'nearest' ? 4 : 24);
      if (offsetTop != null) {
        list.scrollTop = Math.max(0, Math.round(itemTop - offsetTop));
      } else if (itemTop < list.scrollTop + margin) {
        list.scrollTop = Math.max(0, Math.round(align === 'nearest' ? itemTop - margin : itemTop - viewH / 2 + rowH / 2));
      } else if (itemTop + rowH > list.scrollTop + viewH - margin) {
        list.scrollTop = Math.max(0, Math.round(align === 'nearest' ? itemTop + rowH - viewH + margin : itemTop - viewH / 2 + rowH / 2));
      }
      updateWindows({ force: true });
      el = id ? w.el.querySelector(`a[data-id="${CSS.escape(id)}"]`) : null;
    }
    for (let pass = 0; pass < 4 && el; pass++) {
      const moved = bringElIntoSight(el, { offsetTop, align });
      if (moved) updateWindows();
      el = id ? w.el.querySelector(`a[data-id="${CSS.escape(id)}"]`) : null;
      if (!moved) break;
    }
    w.keepIdx = -1;
    return el;
  };
  list._bring = id => {
    const existing = list.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (existing) return existing;
    const item = flatIndex.find(x => x.id === id);
    if (!item?.win || !item.win.el.isConnected) return null;
    item.win.keepIdx = item.winIdx;
    renderWindow(item.win, { force: true });
    item.win.keepIdx = -1;
    return item.win.el.querySelector(`[data-id="${CSS.escape(id)}"]`) || null;
  };
  const focusLogical = (item, { align = 'nearest' } = {}) => {
    if (!item) return;
    let el = null;
    if (item.win && item.win.el.isConnected) {
      el = scrollToWinItem(item.win, item.winIdx, null, { align });
    } else {
      el = list.querySelector(`.nc-tree a[role="treeitem"][data-id="${CSS.escape(item.id)}"]`);
      if (el && bringElIntoSight(el, { align })) updateWindows();
    }
    if (!el) el = list.querySelector(`.nc-tree a[role="treeitem"][data-id="${CSS.escape(item.id)}"]`);
    if (el) el.focus({ preventScroll: true });
  };
  P.stepNote = by => {
    if (!P.path) return null;
    const notes = flatIndex.filter(x => !x.isDir && x.id);
    const i = notes.findIndex(x => x.id === P.path);
    const next = i >= 0 ? notes[i + by] : null;
    return next ? toNote(next.id) : null;
  };
  const sized = new ResizeObserver(() => { updateWindows(); });
  sized.observe(list);
  P.stop.push(() => { sized.disconnect(); cancelAnimationFrame(winRaf); list.removeEventListener('scroll', scheduleWindows); if (!P.find.value.trim() && list.childElementCount) treeSpot = sightOf(list); });

  const makeSortButton = () => {
    const mode = getSort();
    return h('button', {
      type: 'button',
      class: 'nc-sort',
      'aria-label': mode === 'updated' ? 'Ordered by last change. Press to order by name.' : 'Ordered by name. Press to order by last change.',
      title: mode === 'updated' ? 'Order: last change (click for name)' : 'Order: name (click for last change)',
      onclick: () => {
        setSort(getSort() === 'updated' ? 'name' : 'updated');
        void draw();
        if (P.newest) P.redrawFolder?.();
      },
    }, mode === 'updated' ? 'Last change' : 'Name');
  };

  async function enterFolder(target, { focusFirst = false } = {}) {
    const next = normFolder(target);
    if (next === viewFolder) return;
    folderScroll.set(viewFolder, list.scrollTop);
    browsingInBar = true;
    returnFrom = '';
    pendingSlide = 'in';
    viewFolder = next;
    await draw();
    if (!P.page.isConnected) return;
    list.scrollTop = 0;
    updateWindows({ force: true });
    if (moving) {
      const firstFolder = flatIndex.find(x => x.isDir);
      if (firstFolder) {
        if (focusFirst) focusLogical(firstFolder);
        else if (P.col.contains(document.activeElement) || document.activeElement === document.body) {
          way.querySelector('.nc-here')?.focus({ preventScroll: true });
        }
      } else {
        top.querySelector('.nc-top-move button')?.focus({ preventScroll: true });
      }
      announceMoveHere();
    } else if (focusFirst) {
      if (flatIndex.length) focusLogical(flatIndex[0]);
      else way.querySelector('.nc-here')?.focus({ preventScroll: true });
    } else if (P.col.contains(document.activeElement) || document.activeElement === document.body) {
      way.querySelector('.nc-here')?.focus({ preventScroll: true });
    }
  }

  P.openFolderInBar = target => enterFolder(target, { focusFirst: false });

  async function leaveFolder(target = parent(viewFolder), { focusReturned = true } = {}) {
    if (!viewFolder) return;
    const dest = normFolder(target);
    const tail = dest ? (viewFolder.startsWith(dest + '/') ? viewFolder.slice(dest.length + 1) : '') : viewFolder;
    const cameFrom = tail ? (dest ? dest + '/' : '') + tail.split('/')[0] : '';
    folderScroll.set(viewFolder, list.scrollTop);
    browsingInBar = true;
    returnFrom = cameFrom;
    pendingSlide = 'out';
    viewFolder = dest;
    await draw();
    if (!P.page.isConnected) return;
    const savedTop = folderScroll.get(dest);
    if (savedTop != null) {
      list.scrollTop = savedTop;
      updateWindows({ force: true });
    }
    const backItem = cameFrom ? flatIndex.find(x => x.id === cameFrom) : null;
    if (backItem) {
      if (focusReturned) {
        focusLogical(backItem, { align: 'nearest' });
      } else if (backItem.win) {
        scrollToWinItem(backItem.win, backItem.winIdx, null, { align: 'nearest' });
      } else {
        const backEl = list.querySelector(`.nc-tree a[role="treeitem"][data-id="${CSS.escape(cameFrom)}"]`);
        if (backEl && bringElIntoSight(backEl, { align: 'nearest' })) updateWindows();
      }
    } else if (focusReturned) {
      (way.querySelector('.nc-here') || list.querySelector('.nc-tree a[role="treeitem"]'))?.focus({ preventScroll: true });
    }
    if (moving) announceMoveHere();
  }

  const noteRow = (item, isFile) => {
    const label = isFile ? called(item.name) : (item.title || stem(item.path));
    const isOn = P.path === item.path;
    const link = h(
      'a',
      {
        class: 'nc-note' + (isFile && !/\.(canvas|base)$/i.test(item.path) ? ' file' : '') + (isOn ? ' on' : '') + (selected.has(item.path) ? ' is-picked' : ''),
        role: 'treeitem',
        'aria-current': isOn ? 'page' : null,
        'aria-selected': selected.has(item.path) ? 'true' : 'false',
        draggable: moving ? 'false' : 'true',
        href: toNote(item.path),
        'data-id': item.path,
        title: label,
        oncontextmenu: e => {
          e.preventDefault();
          noteRowMenu(P, e.currentTarget, item.path);
        },
      },
      h('span', { class: 'nc-note-t' }, label),
    );
    const act = moving ? null : h('button', {
      type: 'button',
      class: 'nc-row-act',
      'aria-label': `More for ${label}`,
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: e => {
        e.preventDefault();
        e.stopPropagation();
        noteRowMenu(P, e.currentTarget, item.path);
      },
    }, dots());
    return keyedEl('note:' + item.path, h('div', { class: 'nc-note-row' + (isOn ? ' on' : ''), 'data-note-row': item.path }, link, act));
  };
  const entry = n => noteRow(n, false);
  const fileEntry = f => noteRow(f, true);
  // On the page of your marks the books you marked stand under it, each with its own page.
  const inMarks = () => /^marks(\/|$)/.test(state.route.arg || ''),
    bookRow = x => {
      const href = `${HOME}/marks/${x.id}`, on = state.route.arg === 'marks/' + x.id;
      return keyedEl('book:' + href, h('a', { class: 'nc-dir nc-book' + (on ? ' on' : ''), href, 'aria-current': on ? 'page' : null, title: x.name }, h('span', null, x.name), h('b', null, x.count)));
    };

  function paintWay(cur) {
    if (!cur || (P.find.value.trim() && !moving)) {
      way.hidden = true;
      way.dataset.cur = '';
      way.dataset.moving = '';
      way.replaceChildren();
      return;
    }
    const onFolderPage = (state.route.arg || '').startsWith('f/') && normFolder(P.folder) === cur;
    const mvKey = String(Boolean(moving));
    if (way.dataset.cur === cur && way.dataset.moving === mvKey && way.querySelector('.nc-here-row')) {
      way.hidden = false;
      const hereEl = way.querySelector('.nc-here');
      if (hereEl) {
        hereEl.classList.toggle('on', onFolderPage);
        if (onFolderPage) hereEl.setAttribute('aria-current', 'page');
        else hereEl.removeAttribute('aria-current');
      }
      const sortEl = way.querySelector('.nc-sort');
      if (sortEl) {
        const mode = getSort();
        sortEl.textContent = mode === 'updated' ? 'Last change' : 'Name';
        sortEl.setAttribute('aria-label', mode === 'updated' ? 'Ordered by last change. Press to order by name.' : 'Ordered by name. Press to order by last change.');
        sortEl.title = mode === 'updated' ? 'Order: last change (click for name)' : 'Order: name (click for last change)';
      }
      return;
    }
    const parts = cur.split('/');
    const crumbs = [
      h('button', {
        type: 'button',
        class: 'nc-crumb',
        'data-dest': '',
        title: 'Notes',
        onclick: () => void leaveFolder('', { focusReturned: true }),
      }, h('span', { class: 'nc-back-mark', 'aria-hidden': 'true' }, '‹'), h('span', { class: 'nc-crumb-t' }, 'Notes')),
    ];
    for (let i = 0; i < parts.length - 1; i++) {
      const ancPath = parts.slice(0, i + 1).join('/');
      const ancName = parts[i];
      crumbs.push(h('button', {
        type: 'button',
        class: 'nc-crumb',
        'data-dest': ancPath,
        title: ancPath.split('/').join(' / '),
        onclick: () => void leaveFolder(ancPath, { focusReturned: true }),
      }, h('span', { class: 'nc-back-mark', 'aria-hidden': 'true' }, '‹'), h('span', { class: 'nc-crumb-t' }, ancName)));
    }
    const curName = parts.at(-1);
    const hereLink = h('a', {
      class: 'nc-here' + (onFolderPage ? ' on' : ''),
      href: toFolder(cur),
      'data-id': cur,
      'aria-current': onFolderPage ? 'page' : null,
      title: curName,
      onclick: () => { browsingInBar = false; },
    }, curName);
    const moreBtn = moving ? null : h('button', {
      type: 'button',
      class: 'nc-more',
      'aria-label': 'This folder',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: e => {
        e.stopPropagation();
        folderMenu(P, e.currentTarget, cur);
      },
    }, dots());
    if (way.querySelector('.nc-name')) return;
    way.hidden = false;
    way.dataset.cur = cur;
    way.dataset.moving = mvKey;
    way.replaceChildren(
      h('nav', { class: 'nc-crumbs', 'aria-label': 'Way back' }, ...crumbs),
      h('div', { class: 'nc-here-row nc-row', 'data-branch': cur }, hereLink, h('span', { class: 'nc-here-acts' }, makeSortButton(), moreBtn)),
    );
  }

  const rootNav = day => {
    const dayOn = day === 'daybook' || (P.days && (!day || /^h-/.test(day)));
    return [
      keyedEl(
        'day:home',
        h('a', {
          class: 'nc-day' + (dayOn ? ' on' : ''),
          href: HOME + '/daybook',
          'aria-current': dayOn ? 'page' : null,
          onclick: () => { browsingInBar = false; if (hand.layout.lists['human-memory']) hand.userSuperseded('list.arrange', 'human-memory'); },
        }, 'Daybook'),
      ),
      A.annotations.some(a => a.date && (a.quote || a.note))
        ? keyedEl('day:marks', h('a', { class: 'nc-day' + (day === 'marks' ? ' on' : ''), href: HOME + '/marks', 'aria-current': day === 'marks' ? 'page' : null, onclick: () => { browsingInBar = false; } }, 'Marks'))
        : null,
      ...(inMarks() ? booksOf(allMarks()).map(bookRow) : []),
      A.meta.words
        ? keyedEl('day:words', h('a', { class: 'nc-day' + (day === 'words' ? ' on' : ''), href: HOME + '/words', 'aria-current': day === 'words' ? 'page' : null, onclick: () => { browsingInBar = false; } }, 'Words'))
        : null,
    ].filter(Boolean);
  };

  async function draw() {
    const mine = ++turn;
    P.narrow?.(moving ? '' : P.find.value.trim());
    if (P.find.value.trim() && !moving) {
      way.hidden = true;
      way.replaceChildren();
      windows = [];
      flatIndex = [];
      return results(P.find.value.trim(), mine);
    }
    clearTimeout(telling);
    told = shownFor = '';
    const cur = normFolder(viewFolder);
    if (!cur && !moving && !levels.has('') && !list.querySelector('.nc-pane')) {
      paintWay('');
      settle(list, [keyedEl('pane:', h('div', { class: 'nc-pane', 'data-folder': '' }, ...rootNav(state.route.arg || '')))]);
    }
    let data;
    // The first time, a large folder of notes takes some seconds to read.
    const slow = setTimeout(
      () => {
        if (!P.page.isConnected || mine !== turn) return;
        const rootPane = !cur && !moving ? list.querySelector(':scope > .nc-pane[data-folder=""]') : null;
        if (rootPane) {
          if (rootPane.querySelector('.nc-tree, .nc-none')) return;
          rootPane.append(keyedEl('reading:', h('p', { class: 'nc-none' }, 'Reading your notes')));
          announce('Reading your notes');
          return;
        }
        if (list.querySelector('a')) return;
        list.replaceChildren(h('p', { class: 'nc-none' }, 'Reading your notes'));
        announce('Reading your notes');
      },
      600,
    );
    try {
      data = await level(cur).finally(() => clearTimeout(slow));
      if (!data) throw new Error('Folder could not be read.');
    } catch (e) {
      if (cur) {
        // Folder may have vanished; step cleanly up to root.
        viewFolder = '';
        return draw();
      }
      if (mine === turn) list.replaceChildren(h('p', { class: 'nc-none' }, 'Your folders could not be read.'), b('Try again', draw));
      return;
    }
    if (mine !== turn) return;
    if (cur && data.exists === false) {
      const nextFolder = data.movedTo
        ? normFolder(data.movedTo)
        : (P.path && normFolder(parent(P.path)) !== cur ? normFolder(parent(P.path)) : normFolder(parent(cur)));
      viewFolder = nextFolder;
      browsingInBar = false;
      returnFrom = '';
      pendingSlide = null;
      if ((state.route.arg || '').startsWith('f/') && normFolder(P.folder) === cur) {
        P.folder = nextFolder;
        go(toFolder(nextFolder), { replace: true });
      }
      return draw();
    }
    P.at = data;
    if (moving) {
      const mv = top.querySelector('.nc-top-move');
      if (mv) mv.setAttribute('aria-label', 'Move ' + moveLabel() + ' to ' + moveDestName(cur));
      if (putHereBtn) {
        const canPut = canDropInto(moving, cur);
        putHereBtn.classList.toggle('main', canPut);
        putHereBtn.classList.toggle('is-quiet', !canPut);
      }
    }
    paintWay(cur);
    const day = state.route.arg || '',
      onFolderPage = day.startsWith('f/'),
      sortMode = getSort();
    const prevSight = placed && !pendingSlide && list.scrollHeight > list.clientHeight + 1 ? sightOf(list) : null;
    const nextWindows = [];
    const nextFlat = [];
    const existingWin = key => [...list.querySelectorAll('.nc-win')].find(el => el._k === key) || null;
    const makeWin = (key, items, render, idOf, { isDir = false, activeIdx = -1 } = {}) => {
      const el = existingWin(key) || keyedEl(key, h('div', { class: 'nc-win', role: 'none', 'data-win': key }));
      if (activeIdx < 0) el._heads = null;
      const w = { key, el, items, render, idOf, isDir, activeIdx, keepIdx: -1, outFocusIdx: -1, lo: 0, hi: -1, rowH: el._rowH || 0 };
      nextWindows.push(w);
      return w;
    };
    const folderRow = (f, record = true) => {
      if (record) nextFlat.push({ id: f.path, label: f.name, isDir: true, win: null, winIdx: -1 });
      const fKey = normFolder(f.path),
        isHere = onFolderPage && normFolder(P.folder) === fKey,
        isBack = Boolean(returnFrom && returnFrom === fKey),
        countText = onlyPictures(f)
          ? f.pictures.toLocaleString('en') + (f.pictures === 1 ? ' picture' : ' pictures')
          : f.notes ? f.notes.toLocaleString('en') : '';
      const link = h(
        'a',
        {
          class: 'nc-dir' + (isHere ? ' on' : '') + (isBack ? ' is-back' : '') + (selected.has(f.path) ? ' is-picked' : ''),
          role: 'treeitem',
          'aria-current': isHere ? 'page' : null,
          'aria-selected': selected.has(f.path) ? 'true' : 'false',
          draggable: moving ? 'false' : 'true',
          href: toFolder(f.path),
          'data-id': f.path,
          title: f.name,
          onclick: e => {
            if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            void enterFolder(f.path, { focusFirst: e.detail === 0 });
          },
          oncontextmenu: e => {
            e.preventDefault();
            folderMenu(P, e.currentTarget, f.path);
          },
        },
        h('span', { class: 'nc-dir-t' }, f.name),
        countText ? h('b', null, countText) : null,
        h('span', { class: 'nc-go', 'aria-hidden': 'true' }, '›'),
      );
      const act = moving ? null : h('button', {
        type: 'button',
        class: 'nc-row-act',
        'aria-label': `More for ${f.name}`,
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        onclick: e => {
          e.preventDefault();
          e.stopPropagation();
          folderMenu(P, e.currentTarget, f.path);
        },
      }, dots());
      return keyedEl('row:' + f.path, h('div', { class: 'nc-row' + (isBack ? ' is-back' : ''), 'data-branch': f.path }, link, act));
    };

    const dirs = orderedFolders(data.folders, sortMode);
    const notes = orderedLeaves(data.notes, n => n.title || stem(n.path), sortMode);
    const files = orderedLeaves(data.files, f => called(f.name), sortMode);
    const combinedLeaves = moving ? [] : [...notes.map(n => ({ kind: 'note', x: n })), ...files.map(x => ({ kind: 'file', x }))];

    const dirNodes = (() => {
      if (!dirs.length) return [];
      if (dirs.length > VIRT_MIN) {
        const activeIdx = returnFrom
          ? dirs.findIndex(f => normFolder(f.path) === returnFrom)
          : (onFolderPage ? dirs.findIndex(f => normFolder(f.path) === normFolder(P.folder)) : -1);
        const w = makeWin(`win:dirs:${cur}:${sortMode}`, dirs, f => folderRow(f, false), f => f.path, { isDir: true, activeIdx });
        dirs.forEach((f, idx) => nextFlat.push({ id: f.path, label: f.name, isDir: true, win: w, winIdx: idx }));
        return [w.el];
      }
      return dirs.map(f => folderRow(f, true));
    })();

    const leafNodes = (() => {
      if (!combinedLeaves.length) return [];
      if (combinedLeaves.length > VIRT_MIN) {
        const activeIdx = P.path ? combinedLeaves.findIndex(c => c.x.path === P.path) : -1;
        const w = makeWin(`win:leaves:${cur}:${sortMode}`, combinedLeaves, c => (c.kind === 'note' ? entry(c.x) : fileEntry(c.x)), c => c.x.path, { isDir: false, activeIdx });
        combinedLeaves.forEach((c, idx) => {
          nextFlat.push({ id: c.x.path, label: c.kind === 'note' ? (c.x.title || stem(c.x.path)) : called(c.x.name), isDir: false, win: w, winIdx: idx });
        });
        return [w.el];
      }
      return combinedLeaves.map(c => {
        nextFlat.push({ id: c.x.path, label: c.kind === 'note' ? (c.x.title || stem(c.x.path)) : called(c.x.name), isDir: false, win: null, winIdx: -1 });
        return c.kind === 'note' ? entry(c.x) : fileEntry(c.x);
      });
    })();

    const emptyNotice = !moving && !dirs.length && !combinedLeaves.length && cur
      ? h('p', { class: 'nc-none nc-empty-folder' }, 'No notes in this folder')
      : null;

    const treeChildren = [
      ...dirNodes,
      dirNodes.length && leafNodes.length ? keyedEl('sep:' + cur, h('hr', { class: 'nc-sep' })) : null,
      ...leafNodes,
      emptyNotice,
      !moving ? keyedEl('rules:' + cur, ruleLine({ folder: cur })) : null,
    ].filter(Boolean);
    windows = nextWindows;
    flatIndex = nextFlat;

    const isRoot = !cur;
    const orderBar = isRoot && !moving && (dirs.length + combinedLeaves.length > 1)
      ? keyedEl('order:root', h('div', { class: 'nc-order-bar' }, h('span', { class: 'nc-sec-lbl' }, 'Folders'), makeSortButton()))
      : null;
    const tree = keyedEl('tree:' + cur, h('div', { class: 'nc-tree', role: 'tree', 'aria-label': cur ? stem(cur) : 'Folders and notes', 'data-count': String(dirs.length + combinedLeaves.length) }, ...treeChildren));
    const showRecent = isRoot && !moving && !P.newest && Boolean(day || P.days);
    const paneChildren = [
      ...(isRoot && !moving ? rootNav(day) : []),
      isRoot && !moving ? keyedEl('hr:root', h('hr')) : null,
      showRecent ? keyedEl('recent', h('div', { class: 'nc-recent' })) : null,
      orderBar,
      tree,
      moving ? null : keyedEl('make:folder', b('New folder', () => newFolder(P, cur), 'nc-make')),
      isRoot && !moving ? keyedEl('make:obsidian', h('a', { class: 'mbt nc-make', href: HOME + '/movein', 'aria-current': day === 'movein' ? 'page' : null }, 'Bring in a folder')) : null,
    ].filter(Boolean);

    const slide = pendingSlide;
    pendingSlide = null;
    const pane = keyedEl('pane:' + cur, h('div', {
      class: 'nc-pane' + (slide && !reducedMotion() ? ' slide-' + slide : ''),
      'data-folder': cur,
    }, ...paneChildren));
    settle(list, [pane]);
    if (slide && !reducedMotion()) {
      const livePane = list.querySelector('.nc-pane');
      if (livePane) {
        livePane.classList.remove('slide-in', 'slide-out');
        void livePane.offsetWidth;
        livePane.classList.add('slide-' + slide);
      }
    }
    if (showRecent) recent(list.querySelector('.nc-recent'), mine);
    updateWindows({ force: true });
    if (prevSight) {
      toSight(list, prevSight);
      updateWindows({ force: true });
    }
    // Keep the list's place across clicks; scroll the active note into sight when opened from elsewhere (Search, link, Graph, Back).
    if (!placed) {
      placed = true;
      const activeWin = windows.find(w => w.activeIdx >= 0);
      const stayedHref = fromTree;
      fromTree = '';
      const activeHref = P.path ? toNote(P.path) : (onFolderPage ? toFolder(P.folder) : '');
      const stayed = !!stayedHref && activeHref === stayedHref;
      const recalled = recall(list);
      if (recalled) updateWindows({ force: true });
      if (stayed && activeWin && clickedTop >= 0 && clickedTop < (list.clientHeight || 800)) {
        scrollToWinItem(activeWin, activeWin.activeIdx, clickedTop);
      } else if (!stayed && !recalled && activeWin) {
        if (treeSpot) { toSight(list, treeSpot); updateWindows({ force: true }); }
        scrollToWinItem(activeWin, activeWin.activeIdx);
      }
      const on = list.querySelector('.nc-tree .nc-note.on') || list.querySelector('.on');
      if (list.scrollHeight > list.clientHeight + 1) {
        if (stayed && on?.dataset?.id && clickedTop >= 0 && clickedTop < list.clientHeight) {
          toSight(list, { top: 0, seen: [[on.dataset.id, clickedTop]] }, 'a[data-id]');
          updateWindows({ force: true });
        } else if (!recalled && !activeWin) {
          if (treeSpot) toSight(list, treeSpot);
          if (on) {
            const hr = on.getBoundingClientRect(), lr = list.getBoundingClientRect();
            if (hr.bottom > lr.bottom - 24 || hr.top < lr.top + 24) on.scrollIntoView({ block: 'center' });
          }
          updateWindows({ force: true });
        }
        treeSpot = sightOf(list);
      }
    }
    P.unfold?.(list);
    P.syncSelection();
  }
  /** Names a daily note in Recent as a calendar day ("26 December", with year when another year); the file keeps its name. */
  function recentName(n) {
    const raw = n.title || stem(n.path);
    const bare = n.path.replace(/\.(?:md|markdown|txt)$/i, '');
    if (raw === stem(n.path) || daysNamed(raw).length === 1) {
      const dates = daysNamed(bare);
      if (dates.length === 1) {
        const date = dates[0];
        const d = calendarDay(date);
        const year = date.slice(0, 4);
        return `${d.getDate()} ${MONTHS[d.getMonth()]}${year !== iso().slice(0, 4) ? ' ' + year : ''}`;
      }
    }
    return raw;
  }
  /** The notes you wrote on last, in any folder (shown at top level). */
  async function recent(box, mine) {
    if (!box) return;
    const paint = (raw) => {
      if (!box.isConnected) return;
      const notes = (raw || []).filter(n => isNote(n.path) && n.path !== P.path).slice(0, 3);
      let vis = null, beforeTop = null;
      if (list && list.scrollTop > 0) {
        const lr = list.getBoundingClientRect();
        vis = [...list.querySelectorAll('.nc-tree a[data-id]')].find(el => {
          const r = el.getBoundingClientRect();
          return r.bottom > lr.top && r.top < lr.bottom;
        }) || null;
        if (vis) beforeTop = vis.getBoundingClientRect().top;
      }
      if (list) list.style.overflowAnchor = 'none';
      if (!notes.length) {
        box.replaceChildren();
      } else {
        settle(box, [
          h('h3', null, 'Recent'),
          ...notes.map(n => {
            const label = recentName(n);
            return h('a', {
              class: 'nc-note',
              href: toNote(n.path),
              title: n.folder ? `${label} — ${n.folder}` : label,
            }, label);
          }),
        ]);
      }
      if (beforeTop != null && vis?.isConnected) {
        const delta = vis.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 0.5) list.scrollTop = Math.max(0, list.scrollTop + delta);
      }
    };
    if (recentCache) paint(recentCache);
    const got = await ask('/api/notes/list', { kind: 'note', sort: 'updated', limit: 6 }).catch(() => null);
    if (!got || mine !== turn || !box.isConnected) return;
    recentCache = (got.notes || []).filter(n => isNote(n.path));
    paint(recentCache);
  }
  async function results(q, mine) {
    const cur = normFolder(viewFolder);
    const scoped = !!searchFolder && !searchAll;
    let found, localFound = null;
    try {
      if (scoped) {
        found = await ask('/api/notes/list', { q, folder: searchFolder, recursive: true, limit: 60 });
      } else if (cur) {
        [localFound, found] = await Promise.all([
          ask('/api/notes/list', { q, folder: cur, recursive: true, limit: 40 }).catch(() => null),
          ask('/api/notes/list', { q, limit: 60 }),
        ]);
      } else {
        found = await ask('/api/notes/list', { q, limit: 60 });
      }
    } catch (e) {
      return;
    }
    if (mine !== turn) return;
    const scopeKey = q + '\0' + (scoped ? searchFolder : '*' + cur);
    const held = list.contains(document.activeElement) && document.activeElement.getAttribute('href'), stood = scopeKey === shownFor && sightOf(list, 'a');
    shownFor = scopeKey;
    placed = false; // when you have looked, clearing Find restores the folder's place and brings the open note into sight
    const terms = termsOf(q),
      { tags, rest } = tagsAsked(q),
      openTask = openTaskQuery(tags.length ? rest : q),
      taskTerms = openTask?.rest ? termsOf(openTask.rest) : [],
      asWords = m => holds(fold(entire(m.title + ' \n ' + (m.text || []).join(' \n '))), terms),
      wordsToo = rest ? termsOf(rest) : [],
      tagged = tags.length ? A.memories.filter(m => tags.every(t => hasTag((m.text || []).join('\n'), t)) && (!rest || (openTask ? (m.text || []).some(p => openTaskLine(p)) && (!taskTerms.length || holds(fold(entire(m.title + ' \n ' + (m.text || []).join(' \n '))), taskTerms)) : holds(fold(entire(m.title + ' \n ' + (m.text || []).join(' \n '))), wordsToo)))) : [],
      isOpenTask = Boolean(openTask || found.openTasks || localFound?.openTasks),
      isTag = found.tagged || Boolean(localFound?.tagged) || (!scoped && tagged.length > 0),
      openDays = isOpenTask ? A.memories.filter(m => (!tags.length || tags.every(t => hasTag((m.text || []).join('\n'), t))) && (m.text || []).some(p => openTaskLine(p)) && (!taskTerms.length || holds(fold(entire(m.title + ' \n ' + (m.text || []).join(' \n '))), taskTerms))) : [],
      days = scoped ? [] : (isOpenTask ? openDays : isTag ? tagged : A.memories.filter(asWords))
        .slice(-12)
        .reverse();
    const say = source => h('span', { class: 'nc-say mk-you' }, pieces(asRead(entire(source).replace(/^[^[\]]*\]\]/, '')).replace(/\s+/g, ' ').trim(), openTask ? openTask.rest : q).map(([words, is]) => (is ? h('mark', null, words) : words)));
    const marks = scoped || isTag || isOpenTask ? [] : allMarks().filter(finder(q)), FEW = 8,
      books = inMarks() ? booksOf(marks).map(bookRow) : [],
      last = inMarks() ? [] : marks.slice(0, FEW).map(a => {
        const w = A.get(a.workId) || {}, yes = finder(q), yours = a.note && (!a.quote || yes({ note: a.note, workId: '' }) || !yes({ quote: a.quote, workId: '' }));
        return h('a', { class: 'nc-hit nc-mark', href: hrefFor(a.id) || '#reader/' + (a.textId || a.workId) },
          h('span', { class: 'nc-t' }, w.short || w.title || ''),
          h('span', { class: 'nc-say ' + (yours ? 'mk-you' : 'mk-book') }, pieces(yours ? a.note : a.quote, q).map(([words, is]) => is ? h('mark', null, words) : words)));
      });
    if (last.length && marks.length > FEW) last.push(h('a', { class: 'nc-all', href: HOME + '/marks' }, `All ${marks.length} marks`));
    const hitEl = n => {
      const folderText = n.folder ? n.folder.split('/').join(' › ') : 'Notes';
      return h(
        'a',
        { class: 'nc-hit', href: toNote(n.path), title: n.folder ? `${n.title || stem(n.path)} — ${n.folder}` : (n.title || stem(n.path)) },
        h('span', { class: 'nc-t' }, n.title || stem(n.path)),
        n.match ? say(n.match.text) : null,
        h('span', { class: 'nc-in' }, folderText),
      );
    };
    const allNotes = isTag && !found.tagged && !localFound?.tagged ? [] : (found.notes || []);
    const noteTotal = isTag && !found.tagged && !localFound?.tagged ? 0 : Math.max(allNotes.length, Number(found.total) || 0);
    const seen = new Set();
    const noteNodes = [];
    if (!scoped && cur && localFound) {
      const localNotes = localFound.notes || [];
      for (const n of localNotes) seen.add(n.path);
      const restNotes = allNotes.filter(n => !seen.has(n.path));
      if (localNotes.length) {
        noteNodes.push(h('h3', { class: 'nc-find-sec' }, `In ${cur.split('/').pop()}`));
        noteNodes.push(...localNotes.map(hitEl));
      }
      if (restNotes.length) {
        if (localNotes.length) noteNodes.push(h('h3', { class: 'nc-find-sec' }, 'Elsewhere'));
        noteNodes.push(...restNotes.map(hitEl));
      }
    } else {
      noteNodes.push(...allNotes.map(hitEl));
    }
    let loaded = allNotes.length, loadingMore = false;
    let moreBtn = null;
    if (loaded < noteTotal) {
      moreBtn = h('button', {
        type: 'button',
        class: 'word nc-all nc-more-hits',
        onclick: async () => {
          if (loadingMore || mine !== turn) return;
          loadingMore = true;
          moreBtn.disabled = true;
          try {
            const next = await ask('/api/notes/list', scoped
              ? { q, folder: searchFolder, recursive: true, limit: 60, offset: loaded }
              : { q, limit: 60, offset: loaded });
            if (mine !== turn || !moreBtn.isConnected) return;
            const rawNext = next.notes || [];
            loaded += rawNext.length;
            const added = rawNext.filter(n => !seen.has(n.path)).map(hitEl);
            if (added.length) moreBtn.before(...added);
            const totalNow = Math.max(loaded, Number(next.total) || noteTotal);
            const left = totalNow - loaded;
            if (left > 0 && rawNext.length > 0) {
              moreBtn.textContent = `${left} more`;
              moreBtn.disabled = false;
            } else {
              moreBtn.remove();
            }
            if (added.length) added[0].focus({ preventScroll: true });
          } catch {
            if (moreBtn.isConnected) moreBtn.disabled = false;
          } finally {
            loadingMore = false;
          }
        },
      }, `${noteTotal - loaded} more`);
    }
    const rows = books.concat(noteNodes)
      .concat(moreBtn ? [moreBtn] : [])
      .concat(days.map(m => h('a', { class: 'nc-hit', href: `${HOME}/${m.id}` }, h('span', { class: 'nc-t' }, longDate(m.date)), say((m.text || []).join('\n\n')))))
      .concat(last);
    const activeFolder = scoped ? searchFolder : (cur || searchFolder);
    const folderLabel = activeFolder ? activeFolder.split('/').pop() : '';
    const scopeBar = activeFolder
      ? h(
          'div',
          { class: 'nc-scope' },
          h(
            'span',
            { class: scoped ? 'nc-scope-in' : 'nc-scope-all', title: scoped ? 'In ' + folderLabel : null },
            scoped ? 'In ' + folderLabel : 'All notes',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'word nc-scope-btn ' + (scoped ? 'nc-scope-all' : 'nc-scope-in'),
              title: scoped ? 'Search all notes' : 'In ' + folderLabel,
              onclick: () => {
                if (scoped) {
                  searchAll = true;
                } else {
                  searchFolder = cur || searchFolder;
                  searchAll = false;
                }
                pendingFindSpot = null;
                told = '';
                draw();
                P.find.focus();
              },
            },
            scoped ? 'All notes' : 'In ' + folderLabel,
          ),
        )
      : null;
    list.replaceChildren(...(scopeBar ? [scopeBar] : []), ...(rows.length ? rows : [h('p', { class: 'nc-none' }, 'Nothing')]));
    clearTimeout(telling);
    const hitLinks = rows.filter(r => r.tagName === 'A');
    const count = Math.max(noteTotal, hitLinks.length - books.length - last.length - days.length) + days.length + marks.length;
    if (scopeKey !== told) telling = setTimeout(() => ((told = scopeKey), announce(count ? count + ' found' : 'Nothing found')), 450);
    const restoreSpot = pendingFindSpot;
    pendingFindSpot = null;
    const same = held && hitLinks.find(r => r.getAttribute('href') === held);
    if (same) same.focus({ preventScroll: !!(stood || restoreSpot) });
    if (restoreSpot) {
      recall(list);
      toSight(list, restoreSpot, 'a');
    } else if (stood) toSight(list, stood, 'a');
    else if (!same) list.scrollTop = 0;
  }
  let typeBuf = '', typeTimer = 0;
  P.stop.push(() => clearTimeout(typeTimer));
  const rowText = el => (el.querySelector('span')?.textContent || el.textContent || '').trim();
  const focusableRows = () => [...P.col.querySelectorAll('.nc-crumb, .nc-here, a.nc-day, a.nc-book, .nc-recent a, .nc-tree a.nc-dir, .nc-tree a.nc-note, a.nc-hit, a.nc-all, button.nc-more-hits')];
  P.col.addEventListener('keydown', e => {
    if (e.target.classList?.contains('nc-name') || e.target.classList?.contains('nc-dest')) return;
    const inInput = /^(INPUT|TEXTAREA)$/.test(e.target?.tagName || '');
    if (e.key === 'Escape' && moving) {
      e.stopPropagation();
      cancelMoving();
      return;
    }
    if (e.key === 'Escape' && selected.size && !P.find.value) {
      e.stopPropagation();
      clearSelection();
      return;
    }
    if (e.key === 'Escape' && P.find.value) {
      e.stopPropagation();
      e.preventDefault();
      clearFindNow({ focus: true });
      return;
    }
    if (e.target === P.find && e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
      const q = P.find.value.trim();
      if (!q || moving) return;
      e.preventDefault();
      void (async () => {
        if (timer) { clearTimeout(timer); timer = null; await runDraw(); }
        else if (drawPending) await drawPending;
        if (!P.find.isConnected || P.find.value.trim() !== q) return;
        const first = list.querySelector('a.nc-book, a.nc-hit');
        if (first) first.click();
      })();
      return;
    }
    if (e.target === P.find && e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey && !moving && P.find.value.trim() && (timer || drawPending)) {
      const q = P.find.value.trim();
      e.preventDefault();
      void (async () => {
        if (timer) { clearTimeout(timer); timer = null; await runDraw(); }
        else if (drawPending) await drawPending;
        if (!P.find.isConnected || document.activeElement !== P.find || P.find.value.trim() !== q) return;
        const nextEl = focusableRows()[0];
        if (!nextEl) return;
        bringElIntoSight(nextEl, { align: 'nearest' });
        nextEl.focus({ preventScroll: true });
      })();
      return;
    }
    const at = document.activeElement;
    const isTreeItem = at?.matches?.('.nc-tree a[role="treeitem"]');
    const isDir = isTreeItem && at.classList.contains('nc-dir') && !at.classList.contains('nc-root');
    const isNoteItem = isTreeItem && at.classList.contains('nc-note');
    const isMoveAct = Boolean(moving && at?.matches?.('.nc-top-move button'));
    const bare = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    if (e.key === 'F2' && (isDir || isNoteItem) && !moving && bare) {
      e.preventDefault();
      e.stopPropagation();
      if (isDir) renameFolder(P, at.dataset.id);
      else renameNote(P, at.dataset.id);
      return;
    }
    // Enter opens a note; Enter on the note that is open takes you into its words, as a second Enter opens a book.
    if (isNoteItem && e.key === 'Enter' && P.path === at.dataset.id && P.write && !moving && bare) {
      e.preventDefault();
      P.write();
      return;
    }
    // While you move, what you type looks for a folder.
    if (moving && !inInput && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.stopPropagation();
      P.col.querySelector('.nc-dest')?.focus({ preventScroll: true });
      return;
    }
    if (isDir && (e.key === 'Enter' || e.key === 'ArrowRight') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      void enterFolder(at.dataset.id, { focusFirst: true });
      return;
    }
    if (isNoteItem && e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      browsingInBar = false;
      fromTree = at.getAttribute('href') || '';
      clickedTop = at.getBoundingClientRect().top - list.getBoundingClientRect().top;
      treeSpot = sightOf(list);
      return;
    }
    if (!inInput && viewFolder && (e.key === 'ArrowLeft' || e.key === 'Backspace') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (isTreeItem || isMoveAct || at?.matches?.('.nc-here, .nc-crumb')) {
        e.preventDefault();
        e.stopPropagation();
        void leaveFolder(parent(viewFolder), { focusReturned: true });
        return;
      }
    }
    if (isDir && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
      e.preventDefault();
      folderMenu(P, at, at.dataset.id);
      return;
    }
    if (isNoteItem && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
      e.preventDefault();
      noteRowMenu(P, at, at.dataset.id);
      return;
    }
    if ((e.key === 'Home' || e.key === 'End') && isTreeItem && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if (flatIndex.length) {
        e.preventDefault();
        focusLogical(e.key === 'Home' ? flatIndex[0] : flatIndex.at(-1));
        return;
      }
      const items = [...list.querySelectorAll('.nc-tree a[role="treeitem"]')];
      if (items.length) {
        e.preventDefault();
        const target = e.key === 'Home' ? items[0] : items.at(-1);
        if (bringElIntoSight(target, { align: 'nearest' })) updateWindows();
        target.focus({ preventScroll: true });
      }
      return;
    }
    if ((e.key === 'PageDown' || e.key === 'PageUp') && isTreeItem && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const rowH = Math.max(20, at.getBoundingClientRect().height || estRowH(isDir));
      const pageStep = Math.max(1, Math.floor((list.clientHeight || 400) / rowH) - 1);
      const dir = e.key === 'PageDown' ? 1 : -1;
      if (flatIndex.length) {
        const idx = flatIndex.findIndex(x => x.id === at.dataset.id);
        if (idx >= 0) {
          e.preventDefault();
          const nextIdx = Math.max(0, Math.min(flatIndex.length - 1, idx + dir * pageStep));
          focusLogical(flatIndex[nextIdx]);
          return;
        }
      }
      const items = [...list.querySelectorAll('.nc-tree a[role="treeitem"]')];
      const idx = items.indexOf(at);
      if (idx >= 0) {
        e.preventDefault();
        const target = items[Math.max(0, Math.min(items.length - 1, idx + dir * pageStep))];
        if (bringElIntoSight(target, { align: 'nearest' })) updateWindows();
        target.focus({ preventScroll: true });
      }
      return;
    }
    if (isTreeItem && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (flatIndex.length) {
        clearTimeout(typeTimer);
        typeTimer = setTimeout(() => (typeBuf = ''), 650);
        const char = fold(e.key),
          sameSingle = typeBuf.length === 1 && typeBuf === char;
        typeBuf = sameSingle ? char : typeBuf + char;
        const idx = flatIndex.findIndex(x => x.id === at.dataset.id),
          start = sameSingle || typeBuf.length === 1 ? (idx + 1) % flatIndex.length : Math.max(0, idx);
        const findFrom = prefix => {
          for (let n = 0; n < flatIndex.length; n++) {
            const candidate = flatIndex[(start + n) % flatIndex.length];
            if (fold(candidate.label).startsWith(prefix)) return candidate;
          }
          return null;
        };
        const hit = findFrom(typeBuf) || (typeBuf.length > 1 ? ((typeBuf = char), findFrom(char)) : null);
        if (hit) focusLogical(hit);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    const s = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!s) return;
    if (isTreeItem && flatIndex.length) {
      const idx = flatIndex.findIndex(x => x.id === at.dataset.id);
      if (idx >= 0) {
        const nextIdx = idx + s;
        if (nextIdx >= 0 && nextIdx < flatIndex.length) {
          e.preventDefault();
          focusLogical(flatIndex[nextIdx]);
          return;
        }
        if (nextIdx >= flatIndex.length) {
          e.preventDefault();
          focusLogical(flatIndex.at(-1));
          return;
        }
      }
    }
    const rows = focusableRows();
    if (isMoveAct) {
      if (s > 0 && rows.length) {
        e.preventDefault();
        const nextEl = rows[0];
        if (nextEl.matches('.nc-tree a[role="treeitem"]') && flatIndex.length) {
          focusLogical(flatIndex[0]);
        } else {
          if (bringElIntoSight(nextEl, { align: 'nearest' })) updateWindows();
          nextEl.focus({ preventScroll: true });
        }
      }
      return;
    }
    const topEl = moving ? top.querySelector('.nc-top-move button') : P.find;
    const all = [topEl, ...rows].filter(Boolean),
      i = all.indexOf(at);
    if (i < 0) return;
    e.preventDefault();
    const nextEl = all[i + s] || all[i];
    if (s > 0 && !isTreeItem && nextEl?.matches?.('.nc-tree a[role="treeitem"]') && flatIndex.length) {
      focusLogical(flatIndex[0]);
      return;
    }
    if (nextEl && nextEl !== topEl && bringElIntoSight(nextEl, { align: 'nearest' })) updateWindows();
    nextEl.focus({ preventScroll: true });
  });
  P.focusRow = id => {
    const at = flatIndex.find(x => x.id === id);
    if (at) focusLogical(at, { align: 'nearest' });
    else [...list.querySelectorAll('.nc-tree a[data-id]')].find(a => a.dataset.id === id)?.focus({ preventScroll: true });
    return document.activeElement?.dataset?.id === id;
  };
  P.showFolderInBar = async target => {
    const dest = normFolder(target);
    if (sought.trim()) {
      sought = '';
      P.find.value = '';
      syncFindClear();
      seek(false);
    }
    const prev = viewFolder;
    viewFolder = dest;
    browsingInBar = false;
    returnFrom = '';
    pendingSlide = prev === dest ? null : (dest && (!prev || dest.startsWith(prev + '/')) ? 'in' : 'out');
    placed = false;
    const rail = await import('../rail.js').catch(() => null);
    if (rail?.isLeft?.() && rail?.isFolded?.()) rail.revealRail();
    await draw();
    if (!P.page.isConnected) return;
    const active = P.path && normFolder(parent(P.path)) === dest ? flatIndex.find(x => x.id === P.path) : null;
    if (active) focusLogical(active, { align: 'nearest' });
    else (way.querySelector('.nc-here') || list.querySelector('.nc-tree a[role="treeitem"]'))?.focus({ preventScroll: true });
  };
  P.redrawColumn = again => {
    if (again) forget();
    return runDraw();
  };
  void runDraw();
}
const within = (path, folder) => sameName(path).startsWith(sameName(folder) + '/');
/** Private closes everything inside as well. Opening leaves a private folder inside it private, unless you say all. */
async function mayRead(P, allowAgents, all, targetFolder = viewFolder) {
  try {
    const { folders, notes } = await api('GET', '/api/notes/privacy'),
      inside = folders
        .filter(f => within(f.folder, targetFolder) && (allowAgents ? all && !f.allowAgents : f.allowAgents))
        .sort((x, y) => x.folder.length - y.folder.length);
    await api('PUT', '/api/notes/privacy', { folders: [targetFolder, ...inside.map(f => f.folder)].map(folder => ({ folder, allowAgents })) });
    if (!allowAgents) for (const n of notes) if (n.allowAgents && within(n.path, targetFolder)) await api('DELETE', '/api/privacy/exclusions?' + new URLSearchParams({ ref: n.ref, allow: '1' }));
    forget();
    await P.redrawColumn();
  } catch (e) {
    failed(e);
  }
}
async function mayReadNote(P, notePath, allowAgents) {
  try {
    const ref = 'note:' + notePath;
    if (allowAgents) {
      await api('DELETE', '/api/privacy/exclusions?' + new URLSearchParams({ ref }));
      const check = await api('GET', '/api/notes/privacy');
      const cur = check.notes?.find(n => sameName(n.path) === sameName(notePath));
      if (cur && !cur.allowAgents) await api('POST', '/api/privacy/exclusions', { ref, label: stem(notePath), allow: true });
    } else {
      await api('POST', '/api/privacy/exclusions', { ref, label: stem(notePath) });
    }
    forget(parent(notePath));
    await P.redrawColumn();
  } catch (e) {
    failed(e);
  }
}
const newFolder = (P, targetFolder = viewFolder) => {
  const dir = normFolder(targetFolder);
  const anchor = dir && dir !== viewFolder
    ? P.col.querySelector(`.nc-row[data-branch="${CSS.escape(dir)}"]`)
    : P.col.querySelector('.nc-tree');
  let made = '';
  nameIt(P, '', async (name, opts) => {
    const created = (dir ? dir + '/' : '') + name;
    await api('POST', '/api/notes/folder', { path: created }, opts?.keepalive ? { keepalive: true } : undefined);
    made = created;
    if (opts?.keepalive) return;
    forget(dir);
    await Promise.all([P.redrawColumn(true), P.redrawFolder?.()]);
  }, anchor, !dir || dir === viewFolder, () => made);
};
async function noteRowMenu(P, button, notePath) {
  const dir = normFolder(parent(notePath));
  const at = await level(dir).catch(() => null);
  const entry = at?.notes?.find(n => n.path === notePath) || at?.files?.find(f => f.path === notePath);
  const allowAgents = entry ? entry.allowAgents !== false : true;
  if (!button.isConnected) return;
  openMenu(button, [
    {
      label: 'Rename',
      act: () => renameNote(P, notePath),
    },
    {
      label: 'Move',
      act: () => startMoving(notePath),
    },
    null,
    { label: 'Private', on: !allowAgents, act: () => mayReadNote(P, notePath, false) },
    { label: 'Agents may read', on: allowAgents, act: () => mayReadNote(P, notePath, true) },
    null,
    {
      label: 'Move to the trash',
      act: () => throwAway(notePath, P.path === notePath ? toFolder(dir) : location.hash),
    },
  ], { label: stem(notePath), first: true });
}
/* A name given to a row leaves you in the list, on that row. */
function renameNote(P, notePath) {
  const dir = normFolder(parent(notePath)), ext = notePath.match(/\.(md|markdown|txt|canvas|base|excalidraw)$/i)?.[0] || '.md';
  let to = notePath;
  nameIt(P, stem(notePath), async (name, opts) => {
    const clean = fileName(name);
    if (!clean) return;
    const next = [dir, clean + ext].filter(Boolean).join('/');
    const done = await move(notePath, next, false, { stay: true, ...opts });
    to = done?.moved?.to || next;
  }, P.col.querySelector(`.nc-note-row[data-note-row="${CSS.escape(notePath)}"]`), false, () => to);
}
function renameFolder(P, folder, fromId = null) {
  let to = folder;
  nameIt(P, folder.split('/').pop(), async (name, opts) => {
    const next = [parent(folder), name].filter(Boolean).join('/');
    const done = await move(folder, next, true, { stay: true, ...(fromId ? { fromId } : {}), ...opts });
    to = done?.moved?.to || next;
  }, P.col.querySelector(`.nc-row[data-branch="${CSS.escape(folder)}"]`), false, () => normFolder(to));
}
async function folderMenu(P, button, targetFolder = viewFolder) {
  const at = await level(targetFolder).catch(() => P.at),
    parentAt = await level(parent(targetFolder)).catch(() => null),
    fromId = at?.folderFsId || parentAt?.folders?.find(f => f.path === targetFolder)?.fsId || null,
    { folders } = await ask('/api/notes/privacy').catch(() => ({ folders: (at?.folders || []).map(f => ({ folder: f.path, ...f })) })),
    shut = folders.some(f => within(f.folder, targetFolder) && !f.allowAgents);
  if (!button.isConnected) return;
  openMenu(button, [
    {
      label: 'New folder',
      act: () => newFolder(P, targetFolder),
    },
    {
      label: 'Rename',
      act: () => renameFolder(P, targetFolder, fromId),
    },
    {
      label: 'Move',
      act: () => startMoving(targetFolder, true),
    },
    targetFolder === P.folder && P.faces != null && { label: P.faces ? 'Show as a list' : 'Show as portraits', act: () => { casts.choose(P.folder, !P.faces); getSelection().removeAllRanges(); P.redrawFolder?.(); } },
    null,
    { label: 'Private', on: !at.allowAgents, act: () => mayRead(P, false, false, targetFolder) },
    { label: 'Agents may read', on: !!at.allowAgents, act: () => mayRead(P, true, false, targetFolder) },
    ...(shut ? [{ label: 'Agents may read all of it', act: () => mayRead(P, true, true, targetFolder) }] : []),
    { label: 'Agent rules', act: () => openFolderRules(P, targetFolder) },
    null,
    { label: 'Move to the trash', act: () => throwAway(targetFolder, toFolder(parent(targetFolder))) },
  ].filter(x => x !== false), { label: 'This folder', first: true });
}
async function openFolderRules(P, targetFolder) {
  const target = normFolder(targetFolder);
  if (target !== viewFolder) {
    await P.openFolderInBar?.(target);
  }
  const rulesEl = P.col.querySelector('.project-rules');
  if (rulesEl) rulesEl.dispatchEvent(new Event('rules:open'));
}
/** One line in the column to write a name on. */
function nameIt(P, was, done, anchor, prepend = false, row = null) {
  const returnTo = anchor?.querySelector?.('a, button') || null;
  const box = h('input', { class: 'nc-name', value: was, 'aria-label': 'Name' });
  if (anchor && prepend) anchor.prepend(box);
  else if (anchor) anchor.after(box);
  else (P.col.querySelector('.nc-tree') || [...P.col.querySelectorAll('.nc-day')].at(-1)).after(box);
  box.focus();
  box.select();
  const giveBack = () => {
    // To the row that now has the name, unless you have gone to another one yourself.
    const id = row?.(), at = document.activeElement;
    if (id && (nowhere() || at === returnTo) && openPage?.focusRow?.(id)) return;
    if (!nowhere()) return;
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    else (P.col.querySelector('.nc-tree a.on') || P.col.querySelector('.nc-find') || P.page?.querySelector('.ns-title, .sheet'))?.focus({ preventScroll: true });
  };
  let closed = false;
  const onPageHide = () => {
    if (!closed) commit(true);
  };
  let unkeep = () => {};
  const leave = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('pagehide', onPageHide);
    unkeep();
    box.remove();
  };
  const commit = (keepalive = false) => {
    const v = box.value.trim();
    leave();
    if (v && v !== was) {
      return Promise.resolve(done(v, { keepalive })).then(
        () => { if (!keepalive) giveBack(); return true; },
        err => {
          if (!keepalive) {
            failed(err);
            forget();
            P.redrawColumn?.(true);
            giveBack();
          }
          return false;
        },
      );
    } else if (!keepalive) {
      giveBack();
    }
    return Promise.resolve(true);
  };
  unkeep = keeps(() => (closed ? true : commit(false)));
  window.addEventListener('pagehide', onPageHide);
  P.stop?.push(() => { if (!closed) commit(false); });
  // Taking the box away takes the focus from it, so leaving is the one way out.
  box.addEventListener('keydown', e => {
    if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's')) {
      e.preventDefault();
      e.stopPropagation();
      commit(false);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      leave();
      giveBack();
    }
  });
  box.addEventListener('blur', () => {
    if (document.activeElement === box) return; // window lost focus (Alt+Tab): stay in the name
    leave();
  });
}

/** What you typed, as it can name a file. */
export const fileName = s =>
  s
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '');
/** An empty page. It has no file until something is written on it. */
export const newNote = (P, folder = P?.folder ?? '') => go([HOME + '/new', enc(folder)].filter(Boolean).join('/'));
/* The renames and moves this window has made. A page goes by the new names of those not yet answered when it was
   opened and of all that come after, and waits for one that is on its way before it saves. */
const moves = [];
export const newName = (path, { from, to }) => (path === from ? to : path.startsWith(from + '/') ? to + path.slice(from.length) : null);
/** For a page just opened: the moves it has not heard of yet, one at a time; null for one that failed. */
export function movesAhead() {
  let next = moves.findIndex(m => !m.over);
  if (next < 0) next = moves.length;
  return { any: () => next < moves.length, next: () => moves[next++].done };
}
let casts = null; const cast = () => import('./cast.js').then(m => (casts = m)); // the portraits come when a folder is first opened, and so do its pictures
async function move(from, to, isFolder, { stay = false, fromId = null, keepalive = false } = {}) {
  const payload = { from, to, updateLinks: true, ...(fromId ? { fromId } : {}) };
  if (keepalive) {
    return api('POST', '/api/notes/move', payload, { keepalive: true }).catch(() => null);
  }
  const here = openPage, portraits = cast().catch(() => null);
  // Named from its row, you stay on the row. Only a folder that holds what you look at takes you along, asked before the open note takes its new name.
  const at = here?.path || here?.folder, inside = !!at && newName(at, { from, to }) !== null;
  const elsewhere = stay && !(inside && (isFolder || !here.shift));
  await openPage?.save?.(); // the last words go with it
  markMovingAway(from);
  const posted = api('POST', '/api/notes/move', payload),
    one = { over: false, from, to };
  one.done = posted.then(
    r => ((one.over = true), { from: r?.moved?.from || from, to: r?.moved?.to || to }),
    () => ((one.over = true), null),
  );
  moves.push(one);
  const done = await posted; await portraits;
  const actualFrom = done?.moved?.from || from;
  const actualTo = done?.moved?.to || to;
  if (isFolder) {
    const shiftedView = viewFolder && newName(viewFolder, { from: normFolder(actualFrom), to: normFolder(actualTo) });
    if (shiftedView) viewFolder = normFolder(shiftedView);
  }
  lastWroteMoved(actualFrom, actualTo);
  renamed(place => newName(place, { from: actualFrom, to: actualTo }));
  casts?.castMoved(actualFrom, actualTo);
  forget();
  linksFollowed(done);
  // The note on screen takes its new name first: what it saves as it closes goes there.
  await openPage?.shift?.();
  if (openPage === here && elsewhere) await Promise.all([openPage?.redrawColumn?.(), openPage?.redrawFolder?.(), openPage?.redrawAside?.()]).catch(() => {});
  else if (openPage === here) go((isFolder ? toFolder : toNote)(actualTo), { replace: true });
  else if (openPage && !openPage.shift) follow(openPage, { from: actualFrom, to: actualTo }); // you went on to a page inside what has moved
  else {
    openPage?.redrawColumn?.().catch(() => {});
    openPage?.redrawAside?.().catch(() => {}); // or to a note that may lead to what has moved
  }
  return done;
}
function follow(P, moved) {
  const path = P.path && newName(P.path, moved),
    folder = newName(P.folder, moved);
  if (path || folder !== null) go(path ? toNote(path) : toFolder(folder), { replace: true });
}
export function linksFollowed(done) {
  if (done.followed) refresh().catch(e => console.error(e)); // discoveries and conversations about it, which this window holds
  const more = (done.updatedBeyond || []).length, n = (done.updatedFiles || []).length + more; // more: chapters and days
  if (n) toast(n === 1 ? 'One link follows it.' : `${n} ${more ? 'pages' : 'notes'} link to it. Their links follow.`);
}
async function applyMoveRecord({ from, to, isFolder }) {
  if (isFolder) {
    const shiftedView = viewFolder && newName(viewFolder, { from: normFolder(from), to: normFolder(to) });
    if (shiftedView) viewFolder = normFolder(shiftedView);
  }
  lastWroteMoved(from, to);
  renamed(place => newName(place, { from, to }));
  casts?.castMoved(from, to);
}
async function undoBatch(completed, { alreadyReverted = false } = {}) {
  const portraits = cast().catch(() => null);
  await openPage?.save?.();
  const revPatches = alreadyReverted ? [] : [...completed].reverse().map(it => patchMoveItem(it.to, it.from, it.isFolder));
  if (!alreadyReverted) openPage?.redrawColumn?.().catch(() => {});
  const undone = [];
  let anyFollowed = false, failedErr = null;
  await enqueueOp(async () => {
    const ordered = [...completed].reverse();
    if (ordered.length > 1) {
      const reqItems = ordered.map(it => ({
        from: it.to,
        to: it.from,
        ...(it.undoId ? { undoId: it.undoId } : {}),
      }));
      for (const it of ordered) markMovingAway(it.to);
      const posted = api('POST', '/api/notes/move-batch', { items: reqItems, updateLinks: true });
      for (const it of ordered) {
        const one = { over: false, from: it.to, to: it.from };
        one.done = posted.then(
          res => {
            one.over = true;
            const ok = (res?.moved || []).some(m => m.moved?.from === it.to && m.moved?.to === it.from);
            return ok ? { from: it.to, to: it.from } : null;
          },
          () => ((one.over = true), null),
        );
        moves.push(one);
      }
      try {
        const res = await posted;
        await portraits;
        const okSet = new Set((res.moved || []).map(m => `${m.moved.from}\0${m.moved.to}`));
        if (res.followed) anyFollowed = true;
        for (let i = 0; i < ordered.length; i++) {
          const it = ordered[i], p = revPatches[i];
          if (okSet.has(`${it.to}\0${it.from}`)) {
            await applyMoveRecord({ from: it.to, to: it.from, isFolder: it.isFolder });
            if (p) settleMovePatch(p);
            markDirty([parent(it.to), parent(it.from)], { deep: it.isFolder });
            undone.push({ from: it.to, to: it.from, isFolder: it.isFolder });
          } else {
            if (p) revertMoveItem(p);
            const f = (res.failed || []).find(x => x.from === it.to);
            failedErr = new Error(f?.error || 'Could not put back.');
          }
        }
      } catch (e) {
        for (const p of revPatches) if (p) revertMoveItem(p);
        failedErr = e;
      }
      return;
    }
    for (let i = 0; i < ordered.length; i++) {
      const it = ordered[i];
      const p = revPatches[i];
      markMovingAway(it.to);
      const posted = api('POST', '/api/notes/move', { from: it.to, to: it.from, updateLinks: true, ...(it.undoId ? { undoId: it.undoId } : {}) }),
        one = { over: false, from: it.to, to: it.from };
      one.done = posted.then(() => ((one.over = true), { from: it.to, to: it.from }), () => ((one.over = true), null));
      moves.push(one);
      try {
        const done = await posted;
        await portraits;
        await applyMoveRecord({ from: it.to, to: it.from, isFolder: it.isFolder });
        if (p) settleMovePatch(p);
        markDirty([parent(it.to), parent(it.from)], { deep: it.isFolder });
        undone.push({ from: it.to, to: it.from, isFolder: it.isFolder });
        if (done.followed) anyFollowed = true;
      } catch (e) {
        if (p) revertMoveItem(p);
        failedErr = e;
      }
    }
  });
  if (!undone.length) {
    if (failedErr) failed(failedErr);
    openPage?.redrawColumn?.().catch(() => {});
    openPage?.redrawFolder?.().catch(() => {});
    return;
  }
  flushDirty();
  if (anyFollowed) refresh().catch(e => console.error(e));
  await openPage?.shift?.();
  const cur = openPage;
  if (cur && cur.page?.isConnected) {
    let movedPath = cur.path, movedFolder = cur.folder, pathHit = false, folderHit = false;
    for (const m of undone) {
      if (movedPath) {
        const np = newName(movedPath, m);
        if (np) { movedPath = np; pathHit = true; }
      }
      if (movedFolder && m.isFolder) {
        const nf = newName(movedFolder, m);
        if (nf !== null) { movedFolder = nf; folderHit = true; }
      }
    }
    const shiftedBack = undone.some(m =>
      (cur.path && (cur.path === m.to || cur.path.startsWith(m.to + '/'))) ||
      (!cur.path && m.isFolder && (cur.folder === m.to || cur.folder?.startsWith(m.to + '/'))),
    );
    if (pathHit && cur.path !== movedPath) {
      viewFolder = normFolder(parent(movedPath));
      browsingInBar = false;
      returnFrom = '';
      go(toNote(movedPath), { replace: true });
    } else if (!cur.path && folderHit && cur.folder !== movedFolder) {
      viewFolder = normFolder(movedFolder);
      browsingInBar = false;
      returnFrom = '';
      go(toFolder(movedFolder), { replace: true });
    } else {
      if ((pathHit || shiftedBack) && cur.path) {
        viewFolder = normFolder(parent(cur.path));
        browsingInBar = false;
        returnFrom = '';
      } else if (shiftedBack && !cur.path) {
        viewFolder = normFolder(cur.folder);
        browsingInBar = false;
        returnFrom = '';
      }
      await Promise.all([cur.redrawColumn?.(), cur.redrawFolder?.(), cur.redrawAside?.()]).catch(() => {});
    }
  }
  toast(failedErr ? 'Some items could not be put back.' : 'Put back.');
  if (nowhere()) {
    const find = document.querySelector('.nc-find');
    const target = cur?.page?.querySelector('.ns-title, .sheet') || (find?.getClientRects().length && !find.closest('[inert]') ? find : null);
    target?.focus({ preventScroll: true });
  }
}
async function moveMany(items, destFolder, { stay = true, returnViewFolder = null } = {}) {
  const here = openPage, portraits = cast().catch(() => null);
  const dest = normFolder(destFolder);
  const plan = pruneNested(items).filter(it => {
    const p = normFolder(it.path);
    if (it.isFolder && (dest === p || dest.startsWith(p + '/'))) return false;
    return normFolder(parent(it.path)) !== dest;
  });
  if (!plan.length) {
    if (returnViewFolder != null) {
      viewFolder = normFolder(returnViewFolder);
      browsingInBar = viewFolder !== normFolder(openPage?.folder || '');
    }
    if (here && here.page?.isConnected) drawnAgain();
    return [];
  }
  await openPage?.save?.(); // the last words go with it

  const movesOpen = Boolean(openPage?.page?.isConnected && plan.some(it => {
    const from = normFolder(it.path);
    if (openPage.path) return normFolder(openPage.path) === from || (it.isFolder && normFolder(openPage.path).startsWith(from + '/'));
    if (openPage.folder && it.isFolder) return normFolder(openPage.folder) === from || normFolder(openPage.folder).startsWith(from + '/');
    return false;
  }));

  // Show the move immediately (< 100 ms) from cached folder levels, then run server moves sequentially.
  const patches = plan.map(it => {
    const name = it.path.split('/').pop(), to = (dest ? dest + '/' : '') + name;
    return patchMoveItem(it.path, to, it.isFolder);
  });
  if (!movesOpen && returnViewFolder != null) {
    viewFolder = normFolder(returnViewFolder);
    browsingInBar = viewFolder !== normFolder(openPage?.folder || '');
  }
  const hadMoveBanner = Boolean(openPage?.col?.querySelector('.nc-dest'));
  if (openPage?.page?.isConnected) {
    for (const it of plan) {
      const rowEl = openPage.leaf?.querySelector(`:is(.fp-row, .fp-dir)[data-id="${CSS.escape(it.path)}"]`);
      if (rowEl && normFolder(openPage.folder) === normFolder(parent(it.path))) rowEl.remove();
    }
  }
  if (hadMoveBanner) drawnAgain();
  else if (openPage?.page?.isConnected) {
    openPage.redrawColumn?.().catch(() => {});
  }

  const destLabel = dest ? dest.split('/').pop() : 'Notes';
  const allNotesPlan = plan.every(x => !x.isFolder);
  const initialMsg = plan.length === 1
    ? `Moved “${stem(plan[0].path)}” to ${destLabel}.`
    : `Moved ${plan.length} ${allNotesPlan ? 'notes' : 'items'} to ${destLabel}.`;

  let steppedBack = false;
  const completed = [];
  const updatedNotePaths = new Set(), updatedBeyondPaths = new Set();
  let anyFollowed = false, failedErr = null;
  let resolveServer;
  const serverDone = new Promise(r => (resolveServer = r));

  const onStepBack = () => {
    if (steppedBack) return;
    steppedBack = true;
    for (const p of [...patches].reverse()) revertMoveItem(p);
    openPage?.redrawColumn?.().catch(() => {});
    openPage?.redrawFolder?.().catch(() => {});
    if (nowhere()) {
      const find = document.querySelector('.nc-find');
      (openPage?.page?.querySelector('.ns-title, .sheet') || (find?.getClientRects().length && !find.closest('[inert]') ? find : null))?.focus({ preventScroll: true });
    }
    serverDone.then(() => {
      if (completed.length) void undoBatch(completed, { alreadyReverted: true });
    });
  };
  const myToast = ++toastGen;
  const moveToastKey = 'notes-move-' + myToast;
  activeMoveToastKey = moveToastKey;
  moveToastHash = location.hash;
  toast(initialMsg, 12000, { label: 'Step back', run: onStepBack }, { key: moveToastKey });

  await enqueueOp(async () => {
    if (plan.length > 1) {
      const reqItems = plan.map(it => {
        const name = it.path.split('/').pop();
        return { from: it.path, to: (dest ? dest + '/' : '') + name };
      });
      for (const reqIt of reqItems) markMovingAway(reqIt.from);
      const posted = api('POST', '/api/notes/move-batch', { items: reqItems, updateLinks: true });
      for (const reqIt of reqItems) {
        const one = { over: false, from: reqIt.from, to: reqIt.to };
        one.done = posted.then(
          res => {
            one.over = true;
            const ok = (res?.moved || []).some(m => m.moved?.from === reqIt.from && m.moved?.to === reqIt.to);
            return ok ? { from: reqIt.from, to: reqIt.to } : null;
          },
          () => ((one.over = true), null),
        );
        moves.push(one);
      }
      try {
        const res = await posted;
        await portraits;
        const byFrom = new Map((res.moved || []).map(m => [m.moved.from, m]));
        if (res.followed) anyFollowed = true;
        for (let i = 0; i < plan.length; i++) {
          const it = plan[i], p = patches[i], reqIt = reqItems[i];
          const done = byFrom.get(reqIt.from);
          if (done) {
            await applyMoveRecord({ from: done.moved.from, to: done.moved.to, isFolder: it.isFolder });
            settleMovePatch(p);
            markDirty([parent(it.path), dest], { deep: it.isFolder });
            completed.push({ from: done.moved.from, to: done.moved.to, isFolder: it.isFolder, undoId: done.undoId || null });
            for (const f of done.updatedFiles || []) updatedNotePaths.add(f.path);
            for (const f of done.updatedBeyond || []) updatedBeyondPaths.add(f.path);
            if (done.followed) anyFollowed = true;
          } else {
            revertMoveItem(p);
            const f = (res.failed || []).find(x => x.from === reqIt.from);
            failedErr = new Error(f?.error || 'Could not move.');
          }
        }
      } catch (e) {
        for (const p of patches) revertMoveItem(p);
        failedErr = e;
      }
      return;
    }
    for (let i = 0; i < plan.length; i++) {
      const it = plan[i], p = patches[i];
      const name = it.path.split('/').pop(),
        to = (dest ? dest + '/' : '') + name;
      markMovingAway(it.path);
      const posted = api('POST', '/api/notes/move', { from: it.path, to, updateLinks: true }),
        one = { over: false, from: it.path, to };
      one.done = posted.then(() => ((one.over = true), { from: it.path, to }), () => ((one.over = true), null));
      moves.push(one);
      try {
        const done = await posted;
        await portraits;
        await applyMoveRecord({ from: it.path, to, isFolder: it.isFolder });
        settleMovePatch(p);
        markDirty([parent(it.path), dest], { deep: it.isFolder });
        completed.push({ from: it.path, to, isFolder: it.isFolder, undoId: done.undoId || null });
        for (const f of done.updatedFiles || []) updatedNotePaths.add(f.path);
        for (const f of done.updatedBeyond || []) updatedBeyondPaths.add(f.path);
        if (done.followed) anyFollowed = true;
      } catch (e) {
        revertMoveItem(p);
        failedErr = e;
      }
    }
  });
  resolveServer();

  if (steppedBack) return completed;

  if (!completed.length) {
    flushDirty();
    if (failedErr) failed(failedErr);
    if (openPage && openPage.page?.isConnected) {
      await Promise.all([openPage.redrawColumn?.(), openPage.redrawFolder?.()]).catch(() => {});
    }
    return [];
  }
  flushDirty();
  if (anyFollowed) refresh().catch(e => console.error(e));
  // The note on screen takes its new name first: what it saves as it closes goes there.
  await openPage?.shift?.();
  if (activeMoveToastKey === moveToastKey) moveToastHash = location.hash;
  const goOwn = href => {
    movingRouteSelf = true;
    try { go(href, { replace: true }); }
    finally {
      movingRouteSelf = false;
      if (activeMoveToastKey === moveToastKey) moveToastHash = location.hash;
    }
  };
  if (openPage && openPage.page?.isConnected) {
    let movedPath = openPage.path, movedFolder = openPage.folder, pathHit = false, folderHit = false;
    for (const m of completed) {
      if (movedPath) {
        const np = newName(movedPath, m);
        if (np) { movedPath = np; pathHit = true; }
      }
      if (movedFolder && m.isFolder) {
        const nf = newName(movedFolder, m);
        if (nf !== null) { movedFolder = nf; folderHit = true; }
      }
    }
    if (pathHit && openPage.path !== movedPath) goOwn(toNote(movedPath));
    else if (!openPage.path && folderHit && openPage.folder !== movedFolder) goOwn(toFolder(movedFolder));
    else if (!stay) drawnAgain();
    else {
      await Promise.all([openPage.redrawColumn?.(), openPage.redrawFolder?.(), openPage.redrawAside?.()]).catch(() => {});
      if (openPage.col?.querySelector('.nc-dest')) drawnAgain();
    }
  }
  const allNotes = completed.every(x => !x.isFolder);
  const totalLinks = updatedNotePaths.size + updatedBeyondPaths.size, anyBeyond = updatedBeyondPaths.size > 0;
  if ((totalLinks || failedErr || completed.length !== plan.length) && myToast === toastGen) {
    let msg = completed.length === 1
      ? `Moved “${stem(completed[0].from)}” to ${destLabel}.`
      : `Moved ${completed.length} ${allNotes ? 'notes' : 'items'} to ${destLabel}.`;
    if (totalLinks) msg += ' ' + (totalLinks === 1 ? 'One link follows.' : `${totalLinks} ${anyBeyond ? 'pages' : 'notes'} link to it. Their links follow.`);
    if (failedErr) msg += ' Some could not be moved.';
    if (activeMoveToastKey === moveToastKey) {
      moveToastHash = location.hash;
      toast(msg, 12000, { label: 'Step back', run: onStepBack }, { key: moveToastKey });
    }
  }
  return completed;
}
async function putHere(P) {
  const items = moving, origin = movingOrigin, originHash = movingOriginHash;
  moving = null;
  movingFocusDest = false;
  movingQuery = '';
  movingOrigin = null;
  movingOriginHash = '';
  clearSelection();
  try {
    await moveMany(items, P?.viewFolder ?? P?.folder ?? '', {
      stay: true,
      returnViewFolder: location.hash === originHash ? origin : null,
    });
  } catch (e) {
    failed(e);
    if (P.page.isConnected) drawnAgain(); // else you have gone somewhere else
  }
}
/** The buttons for moving are gone: the keyboard goes to what stands in their place. */
function drawnAgain() {
  redraw();
  if (nowhere()) {
    const find = document.querySelector('.nc-find');
    if (find && find.getClientRects().length && !find.closest('[inert]')) find.focus({ preventScroll: true });
    else openPage?.page?.querySelector('.ns-title, .sheet')?.focus({ preventScroll: true });
  }
}
export async function throwAway(path, then) {
  const from = openPage, wasHash = location.hash;
  try {
    await openPage?.save?.();
  } catch (e) {
    failed(e);
    return;
  }
  const dir = normFolder(parent(path));
  const isFolder = Boolean(levels.get(dir)?.folders?.some(f => f.path === path)) || (!isNote(path) && !/\.[a-z0-9]+$/i.test(path.split('/').pop()));
  const prevOpen = readOpen();
  const patch = patchTrashItem(path, isFolder);
  clearLastOpened(path);
  if (isFolder && (viewFolder === normFolder(path) || viewFolder.startsWith(normFolder(path) + '/'))) viewFolder = dir;
  const open = new Set(prevOpen);
  let pruned = false;
  for (const p of [...open]) if (p === path || p.startsWith(path + '/')) { open.delete(p); pruned = true; }
  if (pruned) writeOpen(open);

  if (openPage === from) {
    if (location.hash === then) {
      openPage?.redrawColumn?.().catch(() => {});
      const rowEl = openPage?.leaf?.querySelector(`.fp-row[data-id="${CSS.escape(path)}"]`);
      if (rowEl) rowEl.remove();
    } else {
      go(then, { replace: true });
    }
  } else {
    openPage?.redrawColumn?.().catch(() => {});
  }

  const myToast = ++toastGen, pendingKey = 'trash-pending:' + myToast;
  let undone = false;
  const trashReq = enqueueOp(() => api('POST', '/api/notes/trash', { path }));
  sayUndo('In the trash.', async () => {
    if (undone) return;
    undone = true;
    const here = openPage; // none when you have left your notes: you are not brought back
    revertTrashItem(patch);
    if (pruned) writeOpen(prevOpen);
    openPage?.redrawColumn?.().catch(() => {});
    const res = await trashReq.catch(() => null);
    if (!res?.trashed) return;
    const { restored } = await enqueueOp(() => api('POST', '/api/notes/trash/restore', { id: res.trashed.id }));
    markDirty([parent(restored.path)], { deep: restored.isDir });
    flushDirty();
    if (here && openPage === here) go((restored.isDir ? toFolder : toNote)(restored.path), { replace: true });
    else openPage?.redrawColumn?.().catch(() => {});
  }, pendingKey);

  try {
    const res = await trashReq;
    if (!undone && res?.trashed?.id) rekeyToast(pendingKey, 'trash:' + res.trashed.id);
    pendingRemoved.delete(path);
    markDirty([dir], { deep: isFolder });
    flushDirty();
  } catch (e) {
    if (undone) return;
    revertTrashItem(patch);
    if (pruned) writeOpen(prevOpen);
    failed(e);
    if (openPage && location.hash === then && wasHash !== then) {
      go(wasHash, { replace: true });
    } else {
      openPage?.redrawColumn?.().catch(() => {});
      openPage?.redrawFolder?.().catch(() => {});
    }
  }
}

/* A sentence that has ended, with the quotation marks that close it in any language: “…” „…“ »…« « … » 「…」 */
const ENDED = /[.!?…。！？؟۔।](?:["'”’“‘»«›‹)\]）」』】》]|\s[»›])*$/;
/** How a note begins, as read. The server keeps its first 140 letters: a word, a link or an address that was cut there is left out. */
/** A letter that came in pieces is one again. */
const entire = s => String(s || '').normalize('NFC');
export const opening = s => {
  if (s.length < 139 || /[.!?…"”’)]$/.test(s)) return asRead(s);
  const [away, back] = putAway(s, true),
    whole = back(withoutMarks(away.replace(/,?\s*(!?\[\[?[^\]]*|\s(?:\S{1,30}|\S*(?::\/\/|@|\w\.\w+\/)\S*|www\.\S*))$/, ''))).replace(/(\s[«“„‘"'([]*)+$/, ''); // nor a quotation that only begins there
  if (!whole || ENDED.test(whole)) return whole; // the words it had ended there
  return whole.replace(/[\s,;:，、；：،؛–—-]+$/, '') + '…';
};
const TAG = /(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)|<\/?(?:details|summary|div|span|p|br|hr|u|b|i|em|strong|s|del|ins|sub|sup|kbd|mark|small|font|center|a|img|iframe|h[1-6]|[uod]l|li|table|thead|tbody|t[rdh]|blockquote)(?=[\s/>])[^<>]*(?:>|$)/gis;
const INLINE = /^<\/?(?:span|u|b|i|em|strong|s|del|ins|sub|sup|kbd|mark|small|font|a|img)\b/i; // the others end a line
/* The line under a table's head tells that it is one, with bars at its sides or without. Its cells stand behind each other. */
const BAR = /(?<!\S)\|?[ \t]*(?:-{3,}:?|:-+:?|-+:)[ \t]*(?:\|[ \t]*(?:-{3,}:?|:-+:?|-+:)[ \t]*)+\|?(?!\S)/;
const RULE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
  cells = row => row.split(/(?<!\\)\|/).map(c => c.trim()).filter(Boolean).join(' \u00b7 ');
function tabled(s) {
  const lines = s.split('\n'), rule = l => !!l && l.includes('|') && RULE.test(l);
  if (lines.length < 2) {
    const bar = BAR.exec(s); // the first words of a note come in one line
    return bar ? cells(s.slice(0, bar.index) + '|' + s.slice(bar.index + bar[0].length)) : s;
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    // Rows that were found far down in a table: its head and the line under it are not here, and the first of them may be cut.
    const row = k => !!lines[k] && (/^[ \t]*\|.*\|/.test(lines[k]) || (!k && /\|[ \t]*$/.test(lines[0]) && /^[ \t]*\|/.test(lines[1])) || (k > 0 && k === lines.length - 1 && /^[ \t]*\|/.test(lines[k]) && row(k - 1)));
    if (row(i) && !rule(lines[i]) && !rule(lines[i + 1])) { const rows = [lines[i]]; while (row(i + 1)) rows.push(lines[++i]); out.push(rows.length > 1 ? cells(rows.join('|')) : rows[0]); continue; }
    const cut = !i && rule(lines[0]); // its head is above what was found
    if (!cut && !(lines[i].includes('|') && rule(lines[i + 1]))) { out.push(lines[i]); continue; }
    const rows = cut ? [] : [lines[i++]];
    while (lines[i + 1]?.includes('|')) rows.push(lines[++i]); // the rule is passed over, and the page ends a table at a line without bars
    out.push(cells(rows.join('|')));
  }
  return out.join('\n');
}
/** An opening line without the marks that only mean something in the source. */
export const asRead = s => {
  const [away, back] = putAway(s);
  return back(withoutMarks(away));
};
const EMPHASIS = /(^|[\s(“"‘'—–-])([*_])(?=\S)([^*_]*[^\s*_])\2(?![\p{L}\p{N}])/gu;
// A paragraph of verse can keep its emphasis across line breaks. Keep every line in its place.
export function asReadLines(lines) {
  if (lines.length < 2) return lines.map(asRead);
  // Pair signs before unescaping. A star between spaces or an underscore
  // inside a word can be part of the verse itself.
  const text = lines.join('\n'), open = new Map(), drop = new Set();
  for (const { 0: sign, index: i } of text.matchAll(/\\.|[*_]+/gu)) {
    if (sign.length !== 1) continue; // escapes and strong marks stay for asRead
    const before = text[i - 1] || ' ', after = text[i + 1] || ' ';
    if (open.has(sign) && /\S/.test(before) && !/[\p{L}\p{N}]/u.test(after)) {
      drop.add(open.get(sign)); drop.add(i); open.delete(sign);
    } else if (/[\s(“"‘'—–-]/.test(before) && /\S/.test(after)) open.set(sign, i);
  }
  return text.replace(/[*_]/g, (sign, i) => drop.has(i) ? '' : sign).split('\n').map(asRead);
}
const withoutMarks = s =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/%%.*?(?:%%|$)|<!--.*?(?:-->|$)|\[\^[^\]\s]+\]:?|\^\[(?:\[\[?[^\]]*\]\]?|[^[\]])*(?:\]|\[[^\]]*$|$)/gs, '') // a comment, a footnote or its number
    .replace(TAG, (all, code) => (code ? all : INLINE.test(all) ? '' : ' '))
    .replace(/!\[\[[^\]]*\.(?:png|jpe?g|gif|webp|avif|svg|bmp)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\([^)]*\)/gi, '') // a picture
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (all, target, shown) => shown || target.replace(/^.*\//, '').replace(/#\^?/, ' › ').replace(/^ › /, '')) // as the page names it
    .replace(/\[([^\]]+)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s"[^"]*")?(?:\)|$)/g, '$1')
    .replace(/,?\s*(?:!\[|\[\[|(?<!(?:^|\n)[\p{L}\w-]+(?:[ \t]+[\p{L}\w-]+)*:[ \t]*)\[)[^\]]*$/u, '') // a link the opening was cut off in; tags: [one, two and my tags: [one, two are none
    .replace(/^[^]*$/, tabled)
    .replace(/^[ \t]*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)(?:[ \t]+|$)(?:\[[ xX/-]\](?:[ \t]+|$)|\[![\w-]+\][+-]?[ \t]*)?)+/gm, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[*_=~]{2}|`/g, '')
    .replace(EMPHASIS, '$1$3')
    .replace(/^[ \t]*\|.*/gm, row => row.split('|').map(c => c.trim()).filter(c => c && !/^:?-+:?$/.test(c)).join(' · '))
    .replace(/(?:^|\s)\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\|?(?=\s|$)/g, ' ')
    .replace(/\\(?:([*_`~=#[\]()+.!|$<>-])|(?=\s|$))/g, '$1')
    .replace(/&(nbsp|amp|lt|gt|quot);/g, (all, name) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"' })[name]);
const PART = 200, // so many notes of a folder at a time
  come = new Map(); // folder → how many of them you had come to
let back = 0; // where you were in the page that Back has brought you to
on('route', o => (back = (o?.restore?.top ?? o?.restore) ? o.restore : 0)); // at its top there is nothing to go back to
/* A row's height is only guessed until it is seen, so a place in a long folder is a row and how far down it stood. */
const ROWS = 'a:is(.fp-row, .fp-dir, .cs-one, .fp-file, .fp-print)';
const opened = new Map(), // folder → the row you opened
  spot = (list, row) => row && { href: row.getAttribute('href'), top: row.getBoundingClientRect().top - list.getBoundingClientRect().top },
  inSight = list => [...list.querySelectorAll(ROWS)].find(a => a.getBoundingClientRect().bottom > list.getBoundingClientRect().top);
function putBack(list, at) {
  const row = at && [...list.querySelectorAll(ROWS)].find(a => a.getAttribute('href') === at.href),
    put = () => (list.scrollTop += spot(list, row).top - at.top);
  if (!row) return false;
  let gen = 0, held = [];
  const clearHeld = () => { for (const x of held) x.style.contentVisibility = ''; held = []; };
  const settle = () => {
    if (!row.isConnected) return;
    const mine = ++gen;
    clearHeld();
    if (getComputedStyle(row).contentVisibility === 'auto') {
      held.push(row);
      for (let x = row, high = 2.5 * list.clientHeight; high > 0 && (x = x.previousElementSibling);) { held.push(x); high -= x.offsetHeight; }
      for (const x of held) x.style.contentVisibility = 'visible';
    }
    put();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (mine !== gen) return;
      if (row.isConnected && list._pin === settle) put();
      clearHeld();
    }));
  };
  list._pin = settle;
  const drop = () => { if (list._pin === settle) { list._pin = null; gen++; clearHeld(); } };
  for (const ev of ['wheel', 'pointerdown', 'keydown', 'touchstart']) list.addEventListener(ev, drop, { once: true, passive: true });
  settle();
  return true;
}
/** A day as it stands beside a note: day and month for this year or the last twelve months, month and year for older. */
function when(ms) {
  const now = new Date();
  const dt = new Date(ms);
  const [d, m, y] = longDate(iso(dt)).split(' ');
  const cutoff = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).getTime();
  return dt.getFullYear() === now.getFullYear() || (ms > cutoff && ms <= now.getTime() + 86400_000) ? `${d} ${m}` : `${m} ${y}`;
}
const whenEl = (ms, say = ms ? when(ms) : '') =>
  h('time', { class: 'fp-when', ...(ms ? { datetime: iso(new Date(ms)) } : {}) }, say);
/** The folder on the page: its notes, the last one written on first. */
export async function contents(P) {
  P.redrawFolder = async () => {
    const old = P.leaf.firstElementChild;
    if (!old || old.matches('.pa') || !getSelection().isCollapsed) return;
    const top = old.scrollTop,
      at = top ? spot(old, inSight(old)) : null;
    await contents(P);
    if (P.leaf.lastElementChild === old) return;
    const held = old.contains(document.activeElement) && document.activeElement.getAttribute('href'); // asked now: "more" may have brought you to another row meanwhile
    old.remove();
    const now = P.leaf.firstElementChild;
    if (!putBack(now, at)) now.scrollTop = top;
    if (held) [...now.querySelectorAll('a')].find(a => a.getAttribute('href') === held)?.focus({ preventScroll: true });
  };
  const portraits = cast().then(m => m.castOf(P.folder)).catch(() => null), prints = import('./prints.js').catch(() => null);
  // As many as you had come to: you may be back from one of them, or something in the folder has changed.
  const part = offset => ask('/api/notes/list', { folder: P.folder, recursive: false, sort: 'updated', limit: PART, offset }),
    parts = [];
  let at;
  // Asked again when you press "more" while this is on its way.
  for (let need; (need = Math.ceil((come.get(P.folder) || 1) / PART) - parts.length) > 0; ) {
    const from = Array.from({ length: need }, (_, i) => (parts.length + i) * PART),
      [there, ...next] = await Promise.all([level(P.folder).catch(() => null), ...from.map(offset => part(offset).catch(() => ({ notes: [] })))]);
    at = there;
    parts.push(...next);
  }
  const deep = { notes: parts.flatMap(p => p.notes), total: parts[0].total },
    direct = (await portraits)?.filter(n => parent(n.path) === P.folder),
    who = direct?.length ? direct : null, lying = await prints;
  if (!P.page.isConnected) return;
  if (!at || !at.trail.length) {
    P.page.append(nothing('This folder is not here any more', h('a', { class: 'primary', href: HOME }, 'Notes')));
    return;
  }
  /* The rows of some notes, and a way to the rest. */
  let last = '',
    asked = 0;
  const rows = ({ notes, total = 0 }) => {
    asked += notes.length;
    come.set(P.folder, asked);
    const left = total - asked;
    const extra = [...(pendingAdded.get(normFolder(P.folder))?.values() || [])].filter(a => !notes.some(n => n.path === a.path));
    const shown = [...extra, ...notes.filter(n => !pendingRemoved.has(n.path))];
    return [
      ...shown
        .filter(n => isNote(n.path))
        .map(n => {
          const now = n.mtimeMs ? when(n.mtimeMs) : '',
            say = now === last ? '' : now,
            begins = opening(n.opening || '').trim(); // nothing, when it was only marks
          last = now;
          return h(
            'a',
            {
              class: 'fp-row' + (selected.has(n.path) ? ' is-picked' : ''),
              href: toNote(n.path),
              'data-id': n.path,
              draggable: moving ? 'false' : 'true',
              ondragstart: e => P.beginDrag?.(e, n.path, false),
              ondragend: () => P.endDrag?.(),
            },
            whenEl(n.mtimeMs, say),
            h(
              'span',
              null,
              h('b', null, n.title || stem(n.path)),
              begins ? h('span', { class: 'fp-opening' }, begins) : null,
            ),
          );
        }),
      left > 0 && notes.length
        ? b(`${left.toLocaleString()} more`, async e => {
            const button = e.currentTarget,
              had = asked,
              stood = P.leaf.querySelectorAll('a.fp-row').length; // files that are no notes are asked for too, and have no row
            come.set(P.folder, had + 1); // it counts from now on, also for a page that is being drawn afresh
            try {
              const next = await part(had);
              if (!button.isConnected) {
                // The page was drawn afresh meanwhile, with these on it.
                if (document.activeElement === document.body) P.leaf.querySelectorAll('a.fp-row')[stood]?.focus({ preventScroll: true });
                return;
              }
              const box = button.closest('.fp'), some = rows(next);
              button.replaceWith(...some);
              if (box && !box.classList.contains('cs') && box.scrollHeight > box.clientHeight + 2) box.classList.add('is-long');
              some[0]?.focus();
            } catch (x) {
              if (button.isConnected) failed(x); // else the page has them by now, or you have gone on
            }
          })
        : null,
    ].filter(Boolean);
  };
  P.faces = who ? true : deep.notes.some(n => isNote(n.path)) ? false : null; // null: there is nobody to show
  const shown = who && casts.plates(P.folder, who),
    some = rows(shown ? { notes: shown.rest.map(r => deep.notes.find(n => n.path === r.path) || { ...r, folder: parent(r.path) }) } : deep), here = new Set(deep.notes.map(n => n.path));
  // What the other computer has and this one has not got yet.
  const missing = () => awaited('memory/notes/' + P.folder).map(x => x.slice('memory/notes/'.length)).filter(x => isNote(x) && parent(x) === P.folder && !here.has(x))
    .map(x => h('p', { class: 'fp-row fp-late' }, h('span', { class: 'fp-when' }), h('span', null, h('b', null, stem(x)), h('span', { class: 'fp-opening' }, 'Not downloaded yet'))));
  const late = h('div', { class: 'fp-lates' }, missing()),
    faces = new Set(who?.map(n => n.picture)), // they hang above already
    files = lying?.besides(P, at.files.filter(x => !faces.has(x.path)), toNote) || [];
  P.stop.push(on('versions:changed', () => late.replaceChildren(...missing())));
  P.leaf.append(
    h(
      'div',
      {
        class: 'fp scroller' + (shown ? ' cs' : ''),
        'data-held': 'folder ' + P.folder,
        onclick: e => {
          const row = e.target.closest(ROWS);
          if (row && row.classList.contains('fp-row') && !moving && (e.ctrlKey || e.metaKey || e.shiftKey)) {
            const id = row.dataset.id;
            if (id) {
              e.preventDefault();
              const visible = [...e.currentTarget.querySelectorAll('a.fp-row[data-id]')];
              P.togglePick?.(id, false, visible, e);
              return;
            }
          }
          if (row && selected.size && !e.ctrlKey && !e.metaKey && !e.shiftKey) clearSelection();
          if (row) opened.set(P.folder, spot(e.currentTarget, row));
        },
      },
      h('h1', { class: 'ns-title', ...capitals(P.folder.split('/').pop()) }, P.folder.split('/').pop()),
      shown?.el,
      some,
      late,
      at.folders.map(f => h('a', { class: 'fp-dir', href: toFolder(f.path), 'data-id': f.path },
        h('span', null, f.name), h('i'), h('span', null, f.notes ? f.notes.toLocaleString() + (f.notes === 1 ? ' note' : ' notes') :
          f.attachments ? f.attachments.toLocaleString() + (f.attachments === 1 ? ' file' : ' files') : '0 notes'))),
      files,
      shown || some.length || at.folders.length || files.length ? null : b('New note', () => newNote(P), 'main big'),
    ),
  );
  const sheet = P.leaf.lastElementChild;
  if (!shown && sheet.scrollHeight > sheet.clientHeight + 2) sheet.classList.add('is-long');
  ask('/api/notes/put-away', { folder: P.folder, summary: 1 }).then(async info => {
    if (sheet.isConnected && info.root === P.folder && (deep.total || info.back)) {
      const { filingActions } = await import('./put-away.js');
      filingActions(P, sheet, info, deep.notes.some(n => isNote(n.path)) || deep.total > deep.notes.length);
    }
  }).catch(() => {});
  if (back && P.leaf.children.length === 1) putBack(P.leaf.firstElementChild, opened.get(P.folder)) || toSight(P.leaf.firstElementChild, back);
  else recall(P.leaf.lastElementChild);
  back = 0;
  if (at.reading || parts.some(p => p?.reading)) noteReading({ reading: true });
}

/** Opening Notes without an explicit destination: resume the last note at its place, or show the all-notes catalogue. */
export async function openDefault(P, fallbackDaybook, { front = false } = {}) {
  let transientError = false;
  if (!moving && !front) {
    const res = await resolveLastNote({ force: true, prune: true });
    if (!P.page.isConnected) return;
    // Cancelling a move, or trying to put a note back where it is, returns focus to the list.
    // Do not take it away again when the last note has been found.
    if (res.status === 'error') {
      transientError = true;
    } else if (res.status === 'exists' && !P.col.contains(document.activeElement)) {
      hasAnyNotes = true;
      go(toNote(res.path), { replace: true, picked: isAutoPicked() });
      return;
    }
  }
  const looseLimit = Math.max(21, come.get('') || 21);
  const got = await ask('/api/notes/catalogue', { sort: getSort(), looseLimit }).catch(() => null);
  if (!P.page.isConnected) return;
  const any = (got?.total || 0) > 0 || (got?.folders?.length || 0) > 0;
  if (!got?.reading) hasAnyNotes = any;
  if (!any && !got?.reading && !moving && hasDaybookEntries()) return fallbackDaybook();
  if (!transientError && !state.route?.arg && !state.route?.state?.front) replace(HOME, { state: { front: true }, picked: false });
  return newestNotes(P, got);
}

/** The all-notes catalogue: recent notes in front with their first line, folders as their own columns below. */
export async function newestNotes(P, first = null) {
  P.newest = true;
  P.col.querySelector('.nc-recent')?.remove();
  const PER_FOLDER = 7, LOOSE_INIT = 21;
  P.redrawFolder = async () => {
    const old = P.leaf.firstElementChild;
    if (!old || old.matches('.pa') || !getSelection().isCollapsed) return;
    const top = old.scrollTop, at = top ? spot(old, inSight(old)) : null;
    await newestNotes(P, null);
    if (P.leaf.lastElementChild === old) return;
    const active = old.contains(document.activeElement) ? document.activeElement : null;
    const heldHref = active?.getAttribute?.('href') || null;
    const heldLooseMore = Boolean(active?.matches?.('.cat-loose .cat-more'));
    const heldLooseIdx = active?.matches?.('.cat-loose .cat-item')
      ? [...old.querySelectorAll('.cat-loose .cat-item')].indexOf(active)
      : -1;
    old.remove();
    const now = P.leaf.firstElementChild;
    if (!putBack(now, at)) now.scrollTop = top;
    if (heldHref) {
      const same = [...now.querySelectorAll('a')].find(a => a.getAttribute('href') === heldHref);
      if (same) same.focus({ preventScroll: true });
      else if (heldLooseIdx >= 0) {
        const items = now.querySelectorAll('.cat-loose .cat-item');
        (items[Math.min(heldLooseIdx, items.length - 1)] || now.querySelector('.cat-loose .cat-more'))?.focus({ preventScroll: true });
      }
    } else if (heldLooseMore) {
      (now.querySelector('.cat-loose .cat-more') || [...now.querySelectorAll('.cat-loose .cat-item')].at(-1))?.focus({ preventScroll: true });
    }
  };
  const sortMode = getSort();
  const looseLimit = Math.max(LOOSE_INIT, come.get('') || LOOSE_INIT);
  const cat = first || await ask('/api/notes/catalogue', { sort: sortMode, perFolder: PER_FOLDER, looseLimit }).catch(() => ({ total: 0, recent: [], folders: [], loose: { count: 0, remaining: 0, notes: [] } }));
  if (!P.page.isConnected) return;

  const totalNotes = cat?.total || 0;
  const leadNotes = (cat?.recent || []).filter(n => isNote(n.path));
  const leadPaths = new Set(leadNotes.map(n => n.path));
  const foldersData = cat?.folders || [];

  if (!totalNotes && !leadNotes.length && !foldersData.length) {
    const empty = h(
      'div',
      { class: 'fp fp-newest scroller', 'data-held': 'recent-notes' },
      h('div', { class: 'mind-empty' }, h('h1', null, 'Notes'), b('New note', () => newNote(P), 'main big')),
    );
    P.leaf.append(empty);
    if (cat?.reading) noteReading(cat);
    return;
  }

  const leadCard = (n, idx) => {
    const say = n.mtimeMs ? when(n.mtimeMs) : '';
    const begins = opening(n.opening || '').trim();
    const trail = n.folder ? n.folder.split('/').join(' › ') : '';
    return h(
      'a',
      { class: 'fp-row cat-lead' + (idx === 0 ? ' is-first' : '') + (begins ? '' : ' is-bare'), href: toNote(n.path), 'data-id': n.path },
      h(
        'span',
        { class: 'cat-meta' },
        trail ? h('span', { class: 'fp-in' }, trail) : h('span', { class: 'fp-in is-root' }),
        say ? whenEl(n.mtimeMs, say) : null,
      ),
      h('b', null, n.title || stem(n.path)),
      begins ? h('span', { class: 'fp-opening' }, begins) : null,
    );
  };

  const quietRow = n => {
    const say = n.mtimeMs ? when(n.mtimeMs) : '';
    return h(
      'a',
      { class: 'fp-row cat-item', href: toNote(n.path), 'data-id': n.path },
      h('b', null, n.title || stem(n.path)),
      say ? h('i', { class: 'cat-dot', 'aria-hidden': 'true' }) : null,
      say ? whenEl(n.mtimeMs, say) : null,
    );
  };

  const hasEmptyFolder = foldersData.some(f => (f.count || 0) === 0);
  const hasBelow = foldersData.some(f => (f.notes || []).length > 0) || (cat?.loose?.notes || []).length > 0 || hasEmptyFolder;

  const leaves = hasBelow
    ? foldersData.map(f => {
        const shown = (f.notes || []).filter(n => isNote(n.path));
        const totalIn = f.count || shown.length;
        const more = Math.max(0, totalIn - shown.length);
        const subsAll = f.subs || [];
        const subs = subsAll.slice(0, 5);
        const extraSubs = Math.max(0, subsAll.length - subs.length);
        return h(
          'section',
          { class: 'cat-leaf', 'data-folder': f.path },
          h(
            'a',
            { class: 'fp-dir cat-dir-head', href: toFolder(f.path), 'data-id': f.path },
            h('span', { class: 'cat-dir-name', ...capitals(f.name) }, f.name),
            h('span', { class: 'cat-dir-count' }, totalIn.toLocaleString()),
          ),
          subs.length
            ? h(
                'div',
                { class: 'cat-subs' },
                subs.flatMap((s, i) => [
                  i > 0 ? h('span', { class: 'cat-sep', 'aria-hidden': 'true' }, '·') : null,
                  h('a', { class: 'cat-sub', href: toFolder(s.path) }, s.name),
                ]),
                extraSubs > 0 ? h('span', { class: 'cat-sep', 'aria-hidden': 'true' }, '·') : null,
                extraSubs > 0 ? h('a', { class: 'cat-sub cat-sub-more', href: toFolder(f.path) }, `+${extraSubs.toLocaleString()} more`) : null,
              )
            : null,
          shown.length ? h('div', { class: 'cat-list' }, shown.map(quietRow)) : null,
          more > 0
            ? h('a', { class: 'cat-more', href: toFolder(f.path) }, shown.length ? `${more.toLocaleString()} more` : `All ${totalIn.toLocaleString()}`)
            : null,
        );
      })
    : [];

  const looseData = cat?.loose || { count: 0, remaining: 0, notes: [] };
  const looseShown = (looseData.notes || []).filter(n => isNote(n.path));
  let looseSection = null;
  if (looseShown.length) {
    const flatGrid = h('div', { class: 'cat-flat' }, looseShown.map(quietRow));
    const seenLoose = new Set([...leadPaths, ...looseShown.map(n => n.path)]);
    let shownCount = looseShown.length;
    const totalLooseRem = Math.max(looseData.remaining || 0, looseShown.length);
    let moreBtn = null;
    if (totalLooseRem > shownCount) {
      let offset = looseData.count - (totalLooseRem - shownCount);
      moreBtn = b(`${(totalLooseRem - shownCount).toLocaleString()} more`, async e => {
        const btn = e.currentTarget;
        const stood = flatGrid.querySelectorAll('.cat-item').length;
        const want = Math.max(come.get('') || LOOSE_INIT, shownCount + 120);
        come.set('', want);
        try {
          const next = await ask('/api/notes/list', { folder: '', recursive: false, kind: 'note', sort: 'updated', limit: 120, offset });
          if (!btn.isConnected) {
            if (document.activeElement === document.body) P.leaf.querySelectorAll('.cat-loose .cat-item')[stood]?.focus({ preventScroll: true });
            return;
          }
          const added = (next?.notes || []).filter(n => isNote(n.path) && !seenLoose.has(n.path));
          for (const n of added) seenLoose.add(n.path);
          offset += (next?.notes || []).length;
          shownCount += added.length;
          come.set('', Math.max(come.get('') || LOOSE_INIT, shownCount));
          const els = added.map(quietRow);
          flatGrid.append(...els);
          const left = Math.max(0, totalLooseRem - shownCount);
          if (left > 0 && added.length) btn.textContent = `${left.toLocaleString()} more`;
          else btn.remove();
          els[0]?.focus();
        } catch (x) {
          if (btn.isConnected) failed(x);
        }
      }, 'cat-more');
    }
    looseSection = h('section', { class: 'cat-loose', 'aria-label': 'Notes outside folders' }, flatGrid, moreBtn);
  }

  const head = h(
    'header',
    { class: 'cat-head' },
    h('h1', { class: 'ns-title' }, 'Notes'),
    h('span', { class: 'cat-total' }, totalNotes === 1 ? '1 note' : `${totalNotes.toLocaleString()} notes`),
  );

  const inner = h(
    'div',
    { class: 'cat-inner' },
    head,
    leadNotes.length
      ? h('section', { class: 'cat-recent', 'data-count': String(leadNotes.length), 'aria-label': 'Recent' }, leadNotes.map(leadCard))
      : null,
    leaves.length ? h('div', { class: 'cat-grid', 'data-folders': String(leaves.length), 'aria-label': 'Folders' }, leaves) : null,
    looseSection,
    !totalNotes && foldersData.length ? b('New note', () => newNote(P), 'main big') : null,
  );

  const sheet = h(
    'div',
    { class: 'fp fp-newest fp-cat scroller', 'data-held': 'recent-notes', 'data-sort': sortMode },
    inner,
  );
  P.leaf.append(sheet);
  if (sheet.scrollHeight > sheet.clientHeight + 2) sheet.classList.add('is-long');
  recall(sheet);
  if (cat?.reading) noteReading(cat);
}

// ---------- the trash ----------
let lifted = -1; // the row that was put back: the keyboard goes on to the one that takes its place
/** What it begins with, or nothing: it may have no words, and a single letter says as little. A single sign of Chinese or Japanese is a word. */
const beginning = s => { const said = s ? opening(s) : ''; return /[\p{L}\p{N}]{2}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(said) ? said : ''; };
export async function trash(P) {
  const [got, gone] = await Promise.all(['notes', 'templates'].map(x => api('GET', `/api/${x}/trash`).catch(() => ({ items: [] }))));
  if (!P.page.isConnected) return;
  const items = [
    ...got.items.map(t => ({ ...t, name: stem(t.originalPath), from: parent(t.originalPath), back: '/api/notes/trash/restore', at: Date.parse(t.trashedAt) || +t.trashedAt || 0 })),
    ...gone.items.map(t => ({ ...t, from: 'Templates', back: '/api/templates/restore', at: t.trashedAt })),
  ].sort((a, b) => b.at - a.at);
  const row = lifted;
  lifted = -1;
  if (!items.length) {
    P.page.append(nothing('The trash is empty'));
    if (row >= 0 && nowhere()) document.getElementById('main').focus({ preventScroll: true });
    return;
  }
  let last = '';
  P.leaf.append(
    h(
      'div',
      { class: 'fp tr scroller', 'data-held': 'trash' },
      h('h1', { class: 'ns-title' }, 'Trash'),
      items.map((t, i) => {
        const day = t.at ? when(t.at) : '',
          say = day === last ? '' : day,
          words = t.isDir ? (t.holds || []).join(', ') : beginning(t.opening),
          days = t.originalPath && !t.isDir && isNote(t.originalPath) && h('a', { class: 'word', href: daysHref('memory/notes/' + t.originalPath) }, 'Earlier days');
        last = day;
        return h(
          'div',
          { class: 'fp-row tr-row', 'data-id': t.id },
          whenEl(t.at, say),
          h(
            'span',
            null,
            h('b', capitals(t.title || t.name), t.title || t.name),
            words ? h('span', { class: 'fp-opening' }, words) : null,
            t.from || days ? h('span', { class: 'fp-in' }, t.from ? h('span', null, t.from.split('/').join(' › ')) : null, days || null) : null,
          ),
          b('Put back', async () => {
            try {
              const { restored, template } = await api('POST', t.back, { id: t.id }), now = restored ? stem(restored.path) : template?.name;
              clearToast('trash:' + t.id);
              forget();
              if (P.page.isConnected) lifted = i;
              redraw();
              if (now && now !== t.name) toast(`“${t.name}” is back as “${now}”.`); // another has its name
              else announce(`“${t.name}” is back.`);
            } catch (e) {
              failed(e);
            }
          }, '', { 'aria-label': `Put back ${t.title || t.name}` }),
        );
      }),
    ),
  );
  recall(P.leaf.firstElementChild);
  if (row >= 0 && nowhere()) P.leaf.querySelectorAll('.tr-row > button')[Math.min(row, items.length - 1)]?.focus({ preventScroll: true });
}
