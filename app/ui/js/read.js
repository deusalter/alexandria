/* How far you have read in each of your books, and whether you are reading it, as the shelf and every theme draw them. Both come
   from the place the Reader keeps; nothing is written into the archive for it. What you say of a book in its details counts for
   as long as you stay where you were when you said it. */
import { A } from './archive.js';
import { on } from './bus.js';
import { howFar } from './how-far.js';
import { store } from './store.js';

const came = new WeakMap(); // each book as the archive has it: { status, progress }
const placeIn = w => { const p = store.get('place.' + w.id, null)?.book; return Number.isFinite(p) ? p : null; };

function tell(w) { if (!came.has(w)) came.set(w, { status: w.status || undefined, progress: w.progress }); Object.assign(w, howFar(came.get(w), placeIn(w), store.get('said.' + w.id, null))); }
/** Every book says how far you are in it by now. */
export const tellAll = () => A.works.forEach(tell);
on('archive:changed', tellAll);

/** You say that you have not begun a book, are reading it, or have read it. */
export function youSay(w, status) { store.set('said.' + w.id, { status, at: placeIn(w) }); tell(w); }
/** What the archive has now of a book whose details were written. */
export function written(w, { status }) { came.set(w, { ...came.get(w), status: status || undefined }); tell(w); }
