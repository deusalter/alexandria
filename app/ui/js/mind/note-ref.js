/* Lightweight note-path helpers and last-opened-note state shared by the rail and Notes without loading mind/folders.js. */
import { enc } from '../address.js';
import { api } from '../archive.js';
import { emit, on } from '../bus.js';
import { state } from '../state.js';
import { store } from '../store.js';

export const HOME = '#human-memory';
export { enc };
export const toFolder = p => (p ? `${HOME}/f/${enc(p)}` : HOME),
  toNote = p => `${HOME}/n/${enc(p)}`;
export const ask = (path, args) => api('GET', path + '?' + new URLSearchParams(args));
export const parent = p => p.split('/').slice(0, -1).join('/'),
  stem = p =>
    p
      .split('/')
      .pop()
      .replace(/\.(md|markdown|txt)$/i, ''),
  /** The name of a file as you say it: a canvas, a base and a drawing go without their kind. */
  called = p => stem(p).replace(/\.(canvas|base|excalidraw)$/i, ''),
  isNote = p => /\.(md|markdown|txt)$/i.test(p);

const SCROLL_KEY = 'note.scroll';
let verifiedLastNote = null; // { path, note, status: 'exists' | 'missing' }
let lastNoteInflight = null; // { path, promise }

export function setVerifiedLastNote(next) {
  verifiedLastNote = next;
}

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

// When Notes is still loading, read its first folder alongside the page. Only
// the visit that asked for it can use the reply, and only until a change.
let firstFolder = null;
let hasRootLevel = () => false;
export function setHasRootLevel(fn) { hasRootLevel = fn; }
export function getFirstFolder() { return firstFolder; }
export function dropFirstFolder(match = null) {
  if (!match || firstFolder === match) firstFolder = null;
}
on('route', () => {
  const r = state.route;
  if (firstFolder?.route === r) return;
  firstFolder = r?.surface === 'human-memory' && !r.arg && !hasRootLevel()
    ? { route: r, tree: ask('/api/notes/tree', { folder: '' }).catch(() => null) }
    : null;
});
on('reading:done', () => { firstFolder = null; });
on('elsewhere', ({ changes }) => {
  if (changes && !changes.some(c => c.kind === 'note-doc' || c.kind === 'note-file')) return;
  firstFolder = null;
});

