import fs from 'node:fs';
import path from 'node:path';
import { openReader, ok, equal } from './helpers/reader.mjs';
import { importEpubApi } from './ui-harness.mjs';
import { poem } from './looks/last-line-seen.mjs';

const t = await openReader([]), { work: { id } } = await importEpubApi(t.base, poem(), 'Salt Wind.epub');
const go = (p, hash) => p.evaluate(hash => AX.go(hash), hash);
const shelf = p => go(p, '#library/' + id);
const label = p => p.innerText('.lib-go .primary');
const status = p => p.evaluate(id => {
  const w = ALEXANDRIA.get(id);
  return [w.status, w.progress];
}, id);

await t.runner.check('a poem on one spread needs time in front, stays read and can be taken back', async () => {
  const p = await t.page('#reader/' + id, { query: '?nohint' });
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.keyboard.press('Alt+p');
  await p.waitForSelector('.book.turned');
  const day = new Date('2026-12-26T20:00:00Z');
  await p.clock.install({ time: day }); await p.clock.pauseAt(new Date(+day + 1000));
  await p.reload(); await p.waitForSelector('.book .blk');
  await p.evaluate(() => document.fonts.ready);
  await p.clock.runFor(1000);
  const choice = () => p.evaluate(id => AX.store.get('said.' + id, null), id);
  const focus = yes => p.evaluate(yes => {
    document.hasFocus = () => yes;
    window.dispatchEvent(new Event(yes ? 'focus' : 'blur'));
  }, yes);
  await p.clock.fastForward(7500); equal(await choice(), null, 'a glance');
  await focus(false); await p.clock.fastForward(60000); equal(await choice(), null, 'in another window');
  await focus(true); await p.clock.fastForward(8000); equal(await choice(), null, 'a fresh start');
  await p.clock.fastForward(18000); await p.clock.resume();
  equal((await choice())?.status, 'read', 'the last words had time in sight');
  await shelf(p); equal(await label(p), 'Read again'); equal(await status(p), ['read', 1]);
  await p.click('.lib-details'); equal(await p.innerText('.bs-actions .primary'), 'Read again');
  await p.waitForSelector('.bs-facts .still-reading');
  await p.waitForSelector('.bs-focus-quote');
  ok(!(await p.innerText('.bs-focus-where')).includes('Where you paused'), 'the book is finished');
  await p.click('.bs-actions .primary'); await p.waitForSelector('.book .blk');
  ok(await p.evaluate(() => AX.state.page.flow.place().sheet === 1), 'starts again at the beginning');
  await shelf(p); equal(await label(p), 'Read again');
  const chapter = await p.evaluate(id => ALEXANDRIA.get(id).anchorTexts[0], id);
  const folder = path.join(t.dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const row = { id: 'poem-on-saturday', book: id, chapter, start: day.toISOString(), end: new Date(+day + 60000).toISOString(),
    kind: 'read', from: 0, to: 25, seconds: 60, words: 25, paceWords: 0, paceSeconds: 0, pages: .1, printed: false };
  fs.appendFileSync(path.join(folder, '2026-12.jsonl'), JSON.stringify(row) + '\n');
  await go(p, '#your-reading');
  await p.waitForSelector('.cd-book-left .still-reading');
  ok((await p.innerText('.cd-book-left')).includes('Finished'), 'the same finish in Your reading');
  await shelf(p); await p.click('.lib-go .still-reading');
  await p.waitForFunction(() => document.querySelector('.lib-go .primary')?.textContent.startsWith('Continue'));
  equal((await status(p))[0], 'reading');
  await p.click('.lib-details'); equal(await p.locator('.bs-facts .still-reading').count(), 0);
  ok((await p.innerText('.bs-actions .primary')).startsWith('Continue'), 'also on the book page');
});
await t.finish();
