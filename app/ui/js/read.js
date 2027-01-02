/* How far you have read in each of your books, and whether you are reading it, as the shelf and every theme draw them. Both come
   from the place the Reader keeps; nothing is written into the archive for it. What you say of a book in its details counts for
   as long as you stay where you were when you said it. */
import { A } from './archive.js';
import { on } from './bus.js';
import { finished, howFar, movedOn } from './how-far.js';
import { store } from './store.js';

const came = new WeakMap(); // for each book what the archive has of it, and what it says here
const placeIn = w => { const p = store.get('place.' + w.id, null)?.book; return Number.isFinite(p) ? p : null; };

/** Where you are in it by now: what you said of it is over once you have read on or turned back, also when you come by there again. Returns what you said. */
export function readOn(w) {
  const key = 'said.' + w.id; let word = store.get(key, null);
  if (word && !word.over && movedOn(placeIn(w), word)) store.set(key, word = { ...word, over: true });
  return word;
}
/** This book says how far you are in it by now. What it has that was not said here was read or written anew: that is what the archive has. */
export function tell(w) {
  const kept = came.get(w), as = k => (kept && kept.said[k] === w[k] ? kept.had[k] : w[k] || undefined), had = { status: as('status'), progress: as('progress') };
  const word = readOn(w), said = howFar(had, placeIn(w), word); Object.assign(w, said); came.set(w, { had, said });
}
/** You are through with it: opening it is reading it again, from its beginning. */
export const through = w => { tell(w); return finished(w, store.get('place.' + w.id, null), store.get('said.' + w.id, null)); };
/** Finishing by staying with the last line changes no words, offsets or times.
    An explicit choice in Details, or taking this back, wins at this place. */
export function readThrough(w) {
  const at = placeIn(w), choice = readOn(w);
  if (at == null || (choice && !choice.over)) return;
  store.set('said.' + w.id, { status: 'read', at, fromLastLine: true });
  tell(w);
}

export function lastLineChoice(w) {
  const choice = store.get('said.' + w.id, null);
  return choice?.fromLastLine && !choice.over && !movedOn(placeIn(w), choice) ? choice.status : null;
}

export function stillReading(w) {
  if (lastLineChoice(w) !== 'read') return;
  store.set('said.' + w.id, { status: 'reading', at: placeIn(w), fromLastLine: true });
  tell(w);
}

/** Every book does. */
export const tellAll = () => A.works.forEach(tell);
on('archive:changed', tellAll);

/** You say that you have not begun a book, are reading it, or have read it, and w has it already. What it returns takes that back. */
export function youSay(w, status) {
  const key = 'said.' + w.id, was = store.get(key, null), kept = came.get(w), far = w.progress;
  if (kept) came.set(w, { had: kept.had, said: { progress: kept.said.progress } }); // what it has now is what you say, also when it looked so before
  store.set(key, { status, at: placeIn(w) }); tell(w); const now = w.progress;
  return () => { store.set(key, was); if (w.progress === now) w.progress = far; if (kept) came.set(w, kept); else came.delete(w); };
}
