// How a change is known again. It remembers what stood on both sides of it, and when others were made close to it at the same
// time, also what stands there since: either side may be found as it was or as it is now, whichever of them is still in.
import { stands } from '../desk/passage.js';

export const known = (c) => (c.now ? [c, { ...c, ...c.now }, { ...c, before: c.now.before }, { ...c, after: c.now.after }] : [c]);
/** Where these words (its own, or those it took the place of) stand; -1 when they do not. */
export function placeOf(text, c, words) { for (const k of known(c)) { const i = stands(text, { ...k, words }); if (i >= 0) return i; } return -1; }
