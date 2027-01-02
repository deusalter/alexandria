#!/usr/bin/env node
// A book you have read to its end opens at its beginning, is one you have read until you really read it again, and gives way to the next one on the morning page.
import { at, equal, kept, ok, openReader } from './helpers/reader.mjs';

const BOOK = 'w-heart-of-darkness', T = 't-heart-of-darkness-', t = await openReader([BOOK, 'w-phaedrus', 'w-moby-dick']), { check } = t.runner;
const go = (p, hash) => p.evaluate((h) => AX.go(h), hash), active = (p, n) => p.waitForFunction((id) => AX.state.page?.id === id, T + n), way = (p, id = BOOK) => p.locator(LIBRARY + ' #book-' + id);
// The book's own page (About, and its form) draws the same book under the same id, and stays until the Library is drawn: a press there opens nothing.
const LIBRARY = '.page.library:not(.book-sheet)';
const shelf = async (p, id = BOOK) => { await go(p, '#library/' + id); await p.waitForSelector(`${LIBRARY} #book-${id}[aria-selected=true]`); return p.evaluate(async (id) => (await import('/ui/js/router.js')).openLabel(ALEXANDRIA.get(id)), id); }, place = (p) => p.evaluate((b) => AX.store.get('place.' + b, null), BOOK), status = (p) => p.evaluate((b) => ALEXANDRIA.get(b).status, BOOK);
const toEnd = async (p) => { await go(p, '#reader/' + T + '3'); await active(p, 3); await p.keyboard.press('End'); await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.end, BOOK); };
const start = async (p) => { await active(p, 1); equal([(await at(p)).block, await p.evaluate(() => document.querySelector('.page-run').scrollTop < 40)], [null, true], 'at the head of the first chapter'); };

await check('read to its end: Read again opens the beginning, leads back to the end, and nothing is forgotten by looking', async () => {
  const p = await t.page('#reader/' + T + '1'); await toEnd(p); const end = await place(p);
  equal(await shelf(p), 'Read again', 'the way in'); await way(p).click(); await start(p); await p.waitForSelector('.way-back'); equal(await p.textContent('.way-back'), 'Back to III', 'the way back');
  equal([await place(p), await shelf(p), await status(p)], [end, 'Read again', 'read'], 'after a look');
  await way(p).click(); await start(p); await p.click('.way-back'); await active(p, 3); await p.waitForFunction(() => !document.querySelector('.way-back')); ok((await at(p)).book >= .97, 'at the end again'); await p.close();
});
await check('Search, whose list was made before you came to the end, says Read again and opens the beginning', async () => {
  const p = await t.page('#reader/' + T + '3'), says = async () => { await p.keyboard.press('Control+k'); await p.locator('#finder input').fill('heart of darkness'); await p.waitForFunction(() => /Heart of Darkness/.test(document.querySelector('.fi-see .fi-title')?.textContent)); return p.locator('.fi-go .primary').innerText(); };
  await go(p, '#reader/' + T + '2'); await active(p, 2); await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.textId.endsWith('-2'), BOOK); ok(/^Continue/.test(await says()), 'in the middle'); await p.keyboard.press('Escape');
  await toEnd(p); equal(await says(), 'Read again', 'at the end'); await p.locator('.fi-go .primary').click(); await start(p); await p.click('.way-back'); await active(p, 3); await p.waitForFunction((t) => AX.store.get('last.reader', null) === t, T + '3'); await p.close();
});
await check('the morning after the last page: the other book you are in stands on the page, or one you have not begun', async () => {
  const stands = async (p) => { await p.evaluate(() => AX.store.set('morning', null)); await go(p, '#library'); await go(p, '#morning'); await p.waitForSelector('.morning.is-set .mn-reading .mn-of'); return p.locator('.mn-reading .mn-of').innerText(); };
  const p = await t.page('#reader/' + T + '1'); ok(/Heart of Darkness/.test(await stands(p)), 'while you read it'); await toEnd(p); ok(/Phaedrus/.test(await stands(p)), 'not begun');
  await go(p, '#reader/t-phaedrus-2'); await p.waitForFunction(() => AX.state.page?.id === 't-phaedrus-2'); await p.keyboard.press('PageDown'); await p.waitForFunction(() => AX.store.get('place.w-phaedrus', null)?.block); await go(p, '#reader/' + BOOK); await active(p, 3); await p.waitForFunction((t) => AX.store.get('last.reader', null) === t, T + '3');
  ok(/Phaedrus/.test(await stands(p)), 'the one you are in');
  // Enter goes where the page says, and not back to the last page of the book you have finished.
  await go(p, '#reader/' + BOOK); await active(p, 3); await go(p, '#morning'); await p.waitForSelector('.morning.is-set .mn-reading'); ok((await p.evaluate(() => AX.store.get('lastPlace', ''))).startsWith('#reader/'), 'you were in the finished one last');
  await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.startsWith('#reader/')); await p.waitForFunction(() => AX.state.page?.id === 't-phaedrus-2');
  await p.close();
});
await check('on the second quiet morning another book leads the page, and Enter still goes to the one you are reading', async () => {
  const p = await t.page('#reader/' + T + '3'), day = async (n) => { await p.clock.setFixedTime(new Date(Date.now() + n * 864e5)); await go(p, '#morning'); await p.waitForSelector('.morning.is-set .mn-it'); };
  await toEnd(p); await p.evaluate(() => AX.store.set('morning', null));
  await day(1); await go(p, '#reader/' + BOOK); await active(p, 3); await day(2);
  equal(await p.locator('.mn-it').evaluateAll((all) => all.map((e) => e.dataset.id)), ['morning:shelf', 'morning:reading'], 'what stands there'); ok(!/phaedrus/.test(await p.locator('[data-id="morning:shelf"]').getAttribute('href')), 'the book you are reading leads');
  // The same when you were on the shelf last, and not in the book you have finished.
  const page = await p.evaluate(() => AX.store.get('morning', null)), enter = async () => { await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.startsWith('#reader/')); await p.waitForFunction(() => AX.state.page?.id?.startsWith('t-')); equal(await p.evaluate(() => AX.state.page.id), 't-phaedrus-2', 'Enter'); };
  await go(p, '#library'); await p.waitForSelector('.page.library'); await go(p, '#morning'); await p.waitForSelector('.morning.is-set [data-id="morning:shelf"]'); equal(await p.evaluate(() => AX.store.get('lastPlace', '')), '#library', 'where you were'); await enter();
  await go(p, '#reader/' + BOOK); await active(p, 3); await p.evaluate((x) => AX.store.set('morning', x), page); await go(p, '#morning'); await p.waitForSelector('.morning.is-set [data-id="morning:shelf"]'); await enter(); await p.close();
});
await check('near the end is not the end: in a long book the last chapter goes on where you stopped; its last page counts, scrolled and turned', async () => {
  const L = 't-moby-dick-135', p = await t.page('#reader/' + L), label = async () => shelf(p, 'w-moby-dick');
  for (let i = 0; i < 3; i++) { const was = (await at(p)).sheet; await p.keyboard.press('PageDown'); await p.waitForFunction((n) => AX.state.page.flow.place().sheet > n, was); }
  const far = await p.evaluate(() => AX.store.get('place.w-moby-dick', null)); ok(far.book > .97 && far.book < .99, JSON.stringify(far)); ok(/^Continue/.test(await label()), 'twenty pages before the end');
  const last = 't-moby-dick-136', note = 't-moby-dick-end-1', open = async (id) => { await go(p, '#reader/' + id); await p.waitForFunction((id) => AX.state.page?.id === id, id); };
  for (const turned of [false, true]) {
    await open(L); await p.evaluate(async (turned) => { const { flow } = AX.state.page; await flow.setType({ ...flow.type, turned }); }, turned); await p.keyboard.press('End');
    await p.waitForFunction(() => { const x = AX.state.page.flow.place(); return x.sheet === x.sheets; }); ok(/^Continue/.test(await label()), 'the epilogue is still to come');
    await open(last); await p.keyboard.press('End'); await p.waitForFunction(() => AX.store.get('place.w-moby-dick', null)?.end); equal(await label(), 'Read again', turned ? 'turned' : 'scrolled');
    await open(note); await p.waitForFunction(() => { const x = AX.store.get('place.w-moby-dick', null); return x?.textId.endsWith('-end-1') && x.end; }); equal(await label(), 'Read again', 'at the transcriber’s note behind it');
  }
  await p.close();
});
await check('read on from the beginning: it is being read, and goes on where you stop, also after a new start', async () => {
  const p = await t.page('#library', { ready: '.shelf [role=option]' }); equal(await shelf(p), 'Read again', 'at a new start'); await way(p).click(); await start(p);
  for (let i = 0; i < 12 && (await place(p)).book > .5; i++) { const was = (await at(p)).sheet; await p.keyboard.press('PageDown'); await p.waitForFunction((n) => AX.state.page.flow.place().sheet > n, was); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); } // nobody turns a page before it is drawn, and it is written down when it is
  const here = await place(p); ok(here.textId === T + '1' && here.book < .2, JSON.stringify(here)); equal([/^Continue/.test(await shelf(p)), await status(p)], [true, 'reading'], 'being read');
  await way(p).click(); await active(p, 1); await p.waitForFunction(() => AX.state.page.flow.place().block); equal((await at(p)).block, here.block, 'where you stopped'); await kept(p, here.block); await p.close();
});
await check('said to be read in the middle of it: the same, until you read on', async () => {
  const p = await t.page('#reader/' + T + '2'); await active(p, 2); await p.keyboard.press('PageDown'); await p.waitForFunction((b) => AX.store.get('place.' + b, null)?.textId.endsWith('-2'), BOOK);
  await go(p, `#library/${BOOK}/details?edit=1`); await p.getByRole('radio', { name: 'Read', exact: true }).click(); await p.waitForFunction((b) => ALEXANDRIA.get(b).status === 'read', BOOK);
  equal(await shelf(p), 'Read again', 'said so'); await way(p).click(); await start(p); equal(await p.textContent('.way-back'), 'Back to II', 'your place in the middle'); await p.close();
});
await t.finish();
