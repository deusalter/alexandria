import { openReader, equal, ok } from './helpers/reader.mjs';
import { book, last, prepare, finish } from './looks/book-evenings.mjs';

const t = await openReader([book, 'w-phaedrus', 'w-moby-dick', 'w-frankenstein']);
const open = () => t.page('#reader/' + last);
async function absent(p, off = false) {
  await p.keyboard.press('Home');
  await p.waitForSelector('.book-end[inert]', { state: 'attached' });
  const [response] = await Promise.all([
    p.waitForResponse(r => r.url().includes('/api/reading/sessions?book=' + book)), finish(p),
  ]);
  const { rows, active } = await response.json();
  equal(rows, []);
  if (off) equal(active, null);
  equal(await p.locator('.be-time:not(:empty)').count(), 0);
}
await t.runner.check('no reading time is inferred from opening the end', async () => {
  await absent(await open());
});
prepare(t.dir);
await t.runner.check('a twenty-second return after six evenings changes neither the last date nor the count', async () => {
  const p = await open();
  await finish(p);
  const line = p.locator('.be-time:not(:empty)');
  await line.waitFor({ timeout: 5000 });
  equal(await line.getAttribute('dir'), 'ltr');
  equal(await line.textContent(), '2 hours 30 min over 6 evenings · 13–21 October 2026');
  equal(await p.locator('.book-end a').count(), 3);
  equal(await p.locator('.read-time:visible').count(), 0, 'no countdown beside the last line');
  ok(await line.evaluate(el => el.getBoundingClientRect().bottom <= el.parentNode.querySelector('.be-book').getBoundingClientRect().top), 'above the next books');
});
await t.runner.check('time left returns when leaving the end of the book', async () => {
  const p = await t.page('#reader/t-heart-of-darkness-1');
  await p.route('**/api/reading/clock', r => r.fulfill({ json: { pace: 180, any: true } }));
  await p.evaluate(() => { const s = document.querySelector('.page-run'); if (s) s.scrollTop = 40; });
  await p.locator('.read-foot .read-time:visible').waitFor({ timeout: 5000 });
  await p.evaluate(id => { location.hash = '#reader/' + id; }, last);
  await p.waitForFunction(id => AX.state.page?.flow?.active?.id === id, last);
  await finish(p);
  await p.locator('.be-time:not(:empty)').waitFor({ timeout: 5000 });
  equal(await p.locator('.read-time:visible').count(), 0, 'hidden at the end of the book');
  await p.evaluate(() => { location.hash = '#reader/t-heart-of-darkness-1'; });
  await p.waitForFunction(() => AX.state.page?.flow?.active?.id === 't-heart-of-darkness-1');
  await p.waitForFunction(() => !document.querySelector('.reading-host')?.classList.contains('has-end-time'));
  await p.locator('.read-foot .read-time:visible').waitFor({ timeout: 5000 });
});
await t.runner.check('turning to the suggestions keeps the line on their page and above their bindings', async () => {
  const p = await open();
  await p.evaluate(() => AX.state.page.flow.setType({ turned: true, size: 20 }));
  await p.waitForSelector('.book.turned .blk');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => AX.state.page.flow?.place());
  await p.keyboard.press('End');
  await p.waitForFunction(() => {
    const here = AX.state.page.flow.place();
    return here.sheet === here.sheets;
  });
  if (await p.locator('.book-end.alone').count()) await p.keyboard.press('ArrowRight');
  const line = p.locator('.book-end:not([inert]) .be-time:not(:empty)');
  await line.waitFor();
  ok(await line.evaluate(el => {
    const r = el.getBoundingClientRect(), next = el.parentNode.querySelector('.be-book').getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= next.top + 1;
  }), 'together on the page');
});
await t.runner.check('the private line stays away when recording is off', async () => {
  const p = await open();
  await p.evaluate(async () => (await import('/ui/js/archive.js')).api('PUT', '/api/reading/keep', { keep: false }));
  await absent(p, true);
});
await t.finish();
