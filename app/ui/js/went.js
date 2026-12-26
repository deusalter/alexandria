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

/** The place you were at in each book, the chapter you read last, and your bookmarks. A paragraph that is nowhere any more is the beginning of its chapter. */
function places() {
  const now = p => { const at = p?.block && nowAt(p.block), chapter = at ? at.split(':')[0] : nowAt(p?.textId); return chapter ? { ...p, ...(p.block ? at ? { block: at } : { block: null, at: 0 } : {}), textId: chapter } : p; };
  const follow = key => { const was = store.get(key, null), to = typeof was === 'string' ? nowAt(was) || was : now(was); if (to !== was) store.set(key, to); };
  for (const { id, moved } of A.works) if (moved) {
    const marks = store.get('bookmarks.' + id, []); follow('place.' + id); follow('last.' + id);
    if (marks.some(m => now(m) !== m)) store.set('bookmarks.' + id, marks.map(now));
  }
  follow('last.reader'); follow('visiting');
}
export function placesFollow() { places(); on('archive:changed', places); }
