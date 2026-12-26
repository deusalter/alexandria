/* Words that save themselves. Before the app closes its window it asks for all of them (`alexandria:keep`):
   `data-keeping` stands on the page until they are in their files, and says `failed` when they are not.
   A field marked `data-kept` is one of these, so nobody has to be asked about it. */
import { emit } from '../bus.js';

const all = new Set();
/** flush: saves what is left and says false when it could not. Returns a way to take it back. */
export function keeps(flush) {
  all.add(flush);
  return () => all.delete(flush);
}
/** Saves what every page still has, also one you have just left. What could not be saved is false. */
export const allKept = () => Promise.all([...all].map(f => f().catch(() => false)));
/* Pages you left while their last words were on the way: the place of each → the page. */
const behind = new Map();
/** page: { still(): settled when nothing of it is under way; busy(); give(): what is not saved, which it then lets go of, or
    null }. Returns a way to take it back. */
export function leaves(place, page) {
  behind.set(place, page);
  return () => {
    for (const [at, x] of behind) if (x === page) behind.delete(at);
  };
}
/** Files took other names, and the pages you left go by them. by: the new place of one, or null. */
export function renamed(by) {
  emit('notes:renamed', { by });
  for (const [place, page] of [...behind]) {
    const to = by(place);
    if (!to || to === place) continue;
    behind.delete(place);
    behind.set(to, page);
  }
}
/** What `get` reads of `place`, once no words of yours are on their way there, and those that could not be saved: they are
    the new page's to save, unless it is gone already. */
export async function comeBack(place, get, here) {
  for (;;) {
    const page = behind.get(place);
    if (!page) return [await get(), null];
    await page.still();
    if (behind.get(place) !== page) continue;
    const got = await get();
    if (!here()) return [got, null];
    if (behind.get(place) === page && !page.busy()) return [got, page.give()];
  }
}
/** You wrote, and a save waits so long: until you pause, and five seconds at the most. by.since: when you wrote the first of
    what is not on its way yet, or 0. */
export function patience(by) {
  const now = Date.now();
  by.since ||= now;
  return Math.max(0, Math.min(700, by.since + 5000 - now));
}
/** The field says another name. Had you chosen all of it to write over, you still have. */
export function sayIn(field, name) {
  const all = document.activeElement === field && field.value && field.selectionStart === 0 && field.selectionEnd === field.value.length;
  field.value = name;
  if (all) field.select();
}
let turn = 0;
addEventListener('alexandria:keep', async () => {
  const mine = ++turn;
  const page = document.documentElement.dataset;
  page.keeping = 'yes';
  const done = await allKept();
  if (mine !== turn) return; // asked again meanwhile: the last answer counts
  if (done.includes(false)) page.keeping = 'failed';
  else delete page.keeping;
});
