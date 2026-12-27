import { openReader, equal, ok } from './helpers/reader.mjs';
import { book, last, prepare, finish } from './looks/book-evenings.mjs';

const t = await openReader([book, 'w-phaedrus', 'w-moby-dick', 'w-frankenstein']);
const open = () => t.page('#reader/' + last);
async function absent(p) {
  const response = p.waitForResponse(r => r.url().includes('/api/reading/sessions?book=' + book));
  await finish(p);
  equal(await (await response).json(), { rows: [] });
  equal(await p.locator('.be-time:not(:empty)').count(), 0);
}
await t.runner.check('no reading time is inferred from opening the end', async () => {
  await absent(await open());
});
prepare(t.dir);
await t.runner.check('the last line counts only this book and leaves the suggestions in place', async () => {
  const p = await open();
  await finish(p);
  const line = p.locator('.be-time:not(:empty)');
  await line.waitFor({ timeout: 5000 });
  equal(await line.textContent(), '2 hours 30 min over 6 evenings · 13–21 October 2026');
  equal(await p.locator('.book-end a').count(), 3);
  ok(await line.evaluate(el => el.getBoundingClientRect().bottom <= el.parentNode.querySelector('.be-book').getBoundingClientRect().top), 'above the next books');
});
await t.runner.check('the private line stays away when recording is off', async () => {
  const p = await open();
  await p.evaluate(async () => (await import('/ui/js/archive.js')).api('PUT', '/api/reading/keep', { keep: false }));
  await absent(p);
});
await t.finish();
