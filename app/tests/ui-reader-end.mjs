// The end of a book: under its last words, or on the page after them, stand the books you may read next.
import { openReader, equal, ok, at, kept } from './helpers/reader.mjs';

const BOOK = 'w-heart-of-darkness', LAST = 't-heart-of-darkness-3', t = await openReader([BOOK, 'w-frankenstein', 'w-phaedrus', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-moby-dick']);
const names = (p) => p.locator('.book-end a').evaluateAll((all) => all.map((a) => a.getAttribute('href').split('/')[1].split('?')[0]));
const number = (p) => p.locator('.read-n').textContent(), end = (p) => p.evaluate((b) => AX.store.get('place.' + b, null), BOOK);
const seen = (p) => p.evaluate(() => { const c = AX.state.page.col.getBoundingClientRect(), r = document.querySelector('.book-end').getBoundingClientRect(); return r.left >= c.left - 2 && r.right <= c.right + 2 && r.top < innerHeight; });

await t.runner.check('what you are in the middle of comes first, and nothing you have read', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' });
  await p.evaluate(() => { AX.store.set('place.w-moby-dick', { textId: 't-moby-dick-140', block: null, at: 0, book: 1, end: true }); AX.store.set('place.w-phaedrus', { textId: 't-phaedrus-1', block: null, at: 0, book: .4 }); }); await kept(p, '"book":0.4'); await p.close();
  const q = await t.page('#reader/' + LAST), all = await names(q); equal(all.length, 3, 'three of them'); equal(all[0], 'w-phaedrus', 'the one that is begun'); ok(!all.includes('w-moby-dick') && !all.includes(BOOK), all.join()); await q.close();
});

await t.runner.check('scrolled: at the last words the book is read, and the books are drawn below', async () => {
  const p = await t.page('#reader/' + LAST); await p.keyboard.press('End'); await p.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; });
  await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.end, BOOK); const [a, b] = (await number(p)).replace(/[~,]/g, '').split(' of '); equal(a, b, 'on its last page');
  await p.waitForFunction(() => document.querySelectorAll('.book-end .mn-plate.is-set').length === 3); equal(await p.locator('.book-end .be-title').allInnerTexts().then((x) => x.every(Boolean)), true, 'with their names'); await p.close();
});

await t.runner.check('turned: they stand behind the last words, take no page number, and you stay there when a typeface comes late', async () => {
  const p = await t.page('#reader/' + LAST); await p.evaluate(() => AX.store.set('type', { turned: true, size: 20 })); await p.reload(); await p.waitForSelector('.book.turned .blk'); await p.evaluate(() => document.fonts.ready); await p.waitForFunction(() => AX.state.page.flow?.place());
  for (let h = 800; h > 500 && !await p.evaluate(() => AX.state.page.tail > 0); h -= 23) { await p.setViewportSize({ width: 1280, height: h }); await p.waitForTimeout(200); }   // where they stand on the sheet behind the last words
  await p.keyboard.press('End'); await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.end, BOOK); const n = await number(p), place = await end(p); equal(await seen(p), false, 'the last words fill their page');
  await p.keyboard.press('ArrowRight'); await p.waitForFunction(() => document.querySelectorAll('.book-end .mn-plate.is-set').length === 3); equal(await seen(p), true, 'one page on'); equal(await number(p), n, 'no page of the book');
  equal((await at(p)).book, 1, 'read to its end'); equal((await end(p)).textId, place.textId); ok((await end(p)).end && (await end(p)).block, 'your place is at its last words');
  await p.evaluate(() => { const { flow } = AX.state.page; flow.reflow(); }); equal(await seen(p), true, 'set again');
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(100); equal(await seen(p), true, 'nothing behind it'); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(400); equal(await seen(p), false, 'and back'); equal(await number(p), n);
  await p.evaluate(() => AX.store.set('type', { turned: false, size: 20 })); await p.waitForTimeout(300); await p.close();
});

await t.runner.check('Enter opens one', async () => {
  const p = await t.page('#reader/' + LAST), [first] = await names(p); await p.keyboard.press('End'); await p.waitForFunction(() => !document.querySelector('.book-end').inert); await p.locator('.book-end a').first().focus(); await p.keyboard.press('Enter'); await p.waitForFunction((id) => AX.state.page?.flow && AX.state.page.id.startsWith(id.replace('w-', 't-')), first); await p.close();
});
await t.runner.check('Tab in the middle of the chapter does not carry you to its end', async () => {
  const p = await t.page('#reader/' + LAST); await p.keyboard.press('Home'); await p.waitForFunction(() => AX.state.page.flow?.place()?.sheet === 1); await p.keyboard.press('PageDown'); await p.waitForFunction(() => AX.state.page.flow?.place()?.sheet === 2); await p.waitForFunction((b) => !AX.store.get('place.' + b, null)?.end, BOOK); const { sheet } = await at(p);
  await p.keyboard.press('Tab'); await p.waitForTimeout(300); equal((await at(p)).sheet, sheet); equal(await p.evaluate(() => !!document.activeElement.closest('.book-end')), false); ok(!(await end(p))?.end, 'and it is not read'); await p.close();
});
await t.runner.check('in a low window a book and its name stand on one page', async () => {
  const p = await t.page('#reader/' + LAST, { h: 560 }); await p.evaluate(() => AX.store.set('type', { turned: true, size: 20 })); await p.reload(); await p.waitForSelector('.book.turned .blk'); await p.waitForFunction(() => AX.state.page.flow?.place());
  equal(await p.locator('.book-end a').evaluateAll((all) => all.map((a) => { const b = a.querySelector('.be-book').getBoundingClientRect(), n = a.lastElementChild.getBoundingClientRect(); return Math.abs(b.left - n.left) < 4 && n.top > b.top; })), [true, true, true]); await p.close();
});
await t.runner.check('they come also when the list of your books comes after the page', async () => {
  const p = await t.page('#reader/' + LAST); await p.evaluate(async () => { const { A } = await import('/ui/js/archive.js'), { page } = AX.state, all = A.works; page.end.remove(); page.end = null; A.works = []; page.flow.ending(); if (page.end) throw new Error('none are here'); A.works = all; page.flow.ending(); });
  equal((await names(p)).length, 3); await p.close();
});
await t.finish();
