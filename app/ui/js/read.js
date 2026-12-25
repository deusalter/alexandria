/* How far you have read in each of your books, and whether you are reading it, as the shelf and every theme draw them. Both come
   from the place the Reader keeps; nothing is written into the archive for it. What you say of a book in its details counts for
   as long as you stay where you were when you said it. */
import { A } from './archive.js';
import { on } from './bus.js';
import { howFar } from './how-far.js';
import { store } from './store.js';

const came = new WeakMap(); // for each book what the archive has of it, and what it says here
const placeIn = w => { const p = store.get('place.' + w.id, null)?.book; return Number.isFinite(p) ? p : null; };

/** This book says how far you are in it by now. What it has that was not said here was read or written anew: that is what the archive has. */
export function tell(w) {
  const kept = came.get(w), as = k => (kept && kept.said[k] === w[k] ? kept.had[k] : w[k] || undefined), had = { status: as('status'), progress: as('progress') };
  const said = howFar(had, placeIn(w), store.get('said.' + w.id, null)); Object.assign(w, said); came.set(w, { had, said });
}
/** Every book does. */
export const tellAll = () => A.works.forEach(tell);
on('archive:changed', tellAll);

/** You say that you have not begun a book, are reading it, or have read it. */
export function youSay(w, status) { store.set('said.' + w.id, { status, at: placeIn(w) }); tell(w); }
