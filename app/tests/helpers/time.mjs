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

/** So many milliseconds go by, and what the page does in them is done. */
export async function pass(page, ms) {
  const open = asked.get(page);
  if (!open) throw new Error('this page has no time of its own: ownTime(context) first');
  for (let quiet = 0, end = Date.now() + 20000; quiet < 2;) { // twice: what an answer set going has its time as well
    for (let gone = 0; gone < ms; gone += STEP) await page.clock.fastForward(Math.min(STEP, ms - gone));
    await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
    if (!open.size) quiet++;
    else if (Date.now() > end) throw new Error('never answered: ' + [...open].map((r) => r.url()).join(', '));
    else { quiet = 0; ms = Math.min(ms, 50); await new Promise((r) => setTimeout(r, 20)); }
  }
}
