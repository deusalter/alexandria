/* A book that was read in again may have a paragraph in another chapter than before, under another name. What names it by the
   old one, a link in a note, a draft, the place you were at or a bookmark, still comes to it. The book's `moved` says where. */
import { A } from './archive.js';
import { on } from './bus.js';
import { store } from './store.js';

/** What this chapter or paragraph is called now, if that is something else. */
export const nowAt = id => { for (const w of (id && A.works) || []) if (w.moved?.[id]) return w.moved[id]; return null; };

/** An address in the Reader, at what it names now. */
export function followed(r) {
  if (r.surface !== 'reader') return r;
  const at = nowAt(r.query.get('at')), to = nowAt(r.query.get('to')), chapter = at ? at.split(':')[0] : nowAt(r.arg);
  if (at) r.query.set('at', at); if (to) r.query.set('to', to); if (chapter) r.arg = chapter;
  return r;
}

/** The place you were at in each book, and your bookmarks. */
function places() {
  const now = p => { const to = p && (p.block ? nowAt(p.block) : nowAt(p.textId)); return to ? { ...p, ...(p.block ? { block: to } : {}), textId: to.split(':')[0] } : p; };
  for (const { id, moved } of A.works) if (moved) {
    const place = store.get('place.' + id, null), marks = store.get('bookmarks.' + id, []), last = store.get('last.' + id, null);
    if (now(place) !== place) store.set('place.' + id, now(place));
    if (marks.some(m => now(m) !== m)) store.set('bookmarks.' + id, marks.map(now));
    if (nowAt(last)) store.set('last.' + id, nowAt(last));
  }
}
export function placesFollow() { places(); on('archive:changed', places); }
