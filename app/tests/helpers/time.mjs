// Time that passes in the page without being waited for. Where a check says that something does not happen, however long one
// waits, the page's own clock goes on by that long: every timer due by then has run, and what it asked for has been
// answered. On a slow computer that says more than so many real milliseconds, in which an answer may not have come.
const STEP = 250; // so that a timer set by a timer has its turn too
const asked = new WeakMap(); // page: its questions on their way
// Never over: the stream of what changes, and what the page tells the server without reading the answer.
const endless = (r) => r.resourceType() === 'eventsource' || /\/api\/(events|discoveries\/activity)\b/.test(r.url());

/** The pages of this context have a clock that can be moved on. To be called before the first of them is opened. */
export async function ownTime(context) {
  context.on('page', (page) => {
    const open = new Set(); asked.set(page, open);
    page.on('request', (r) => { if (!endless(r)) open.add(r); });
    for (const over of ['requestfinished', 'requestfailed']) page.on(over, (r) => open.delete(r));
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) for (const r of open) if (!r.isNavigationRequest()) open.delete(r); }); // asked by the page before
  });
  await context.clock.install();
}

export const hasOwnTime = (page) => asked.has(page);

/** So many milliseconds go by, and what the page does in them is done. What it asks for is answered before the clock goes
    on, as if the server were quick: nothing in the page grows impatient because a check is in a hurry. held: the check keeps
    answers back; one that does not come is waited for as long as the page's clock goes on, and no longer. */
export async function pass(page, ms, { held = false } = {}) {
  const open = asked.get(page), end = Date.now() + (held ? ms : 20000);
  if (!open) throw new Error('this page has no time of its own: ownTime(context) first');
  const answered = async () => {
    for (let any = true; any;) {
      await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
      const late = Date.now() > end;
      any = open.size > 0 && !(held && late);
      if (any && late) throw new Error('never answered: ' + [...open].map((r) => r.url()).join(', '));
      if (any) await new Promise((r) => setTimeout(r, 20));
    }
  };
  await answered();
  for (let gone = 0; gone < ms; gone += STEP) { await page.clock.fastForward(Math.min(STEP, ms - gone)); await answered(); }
}

/** The window has been drawn: `times` pictures of it, by the time on the wall, which is not the page's own. What lies in view but is laid out only then
    (content-visibility) has neither words nor a name for a screen reader before. requestAnimationFrame belongs to the page's own clock; what an
    IntersectionObserver says does not, and comes with a picture. */
export async function drawn(page, times = 3) {
  const seen = page.evaluate(async (n) => {
    for (; n > 0; n--) await new Promise((r) => { const eye = new IntersectionObserver(() => { eye.disconnect(); r(); }); eye.observe(document.documentElement); });
  }, times).catch(() => {}); // the page went elsewhere meanwhile
  let late = null; await Promise.race([seen, new Promise((r) => { late = setTimeout(r, 4000); })]); clearTimeout(late);
}
