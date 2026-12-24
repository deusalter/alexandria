/* Words that save themselves. Before the app closes its window it asks for all of them (`alexandria:keep`):
   `data-keeping` stands on the page until they are in their files, and says `failed` when they are not.
   A field marked `data-kept` is one of these, so nobody has to be asked about it. */
const all = new Set();
/** flush: saves what is left and says false when it could not. Returns a way to take it back. */
export function keeps(flush) {
  all.add(flush);
  return () => all.delete(flush);
}
/** Saves what every page still has, also one you have just left. What could not be saved is false. */
export const allKept = () => Promise.all([...all].map(f => f().catch(() => false)));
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
