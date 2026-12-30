#!/usr/bin/env node
// The Library at any size (docs/design/frame.md): 3, 10, 80 and 500 books stand in the window at two sizes, are
// reached by keys, and the chosen one is always in sight with its way in below it. By keys and wheel through 500: -b; the rest: -c.
import { nav, waitForCondition } from './ui-harness.mjs';
import { runner, ok, open, wrong, title, onShelf, onTheShelf } from './helpers/library.mjs';

await onTheShelf(async () => {
  await runner.check('the reading shelf finds a title or author, shows About, and opens on one press or Enter', async () => {
    const p = await open(500, [1280, 800], { 'place.w3': { book: .42 }, 'place.w4': { book: 1 } });
    try {
      const pick = () => p.locator('.shelf [aria-selected=true]').getAttribute('id');
      await p.waitForSelector('.lib-thread svg');
      ok(!await p.locator('.lib-lead h1 .own-face').count(), 'a shelf filter changes the heading typeface');
      ok(await pick() === 'book-w3' && (await p.locator('.lib-trace').first().innerText()).includes('42%'), 'your open book is not in hand');
      ok(await p.locator('.lib-trace').first().evaluate(el => window.innerHeight - el.getBoundingClientRect().bottom >= 12), 'progress text in the bottom strip sits too tight against the bottom edge at 1280x800');
      ok(await p.locator('.lib-ribbon').count() && await p.locator('.lib-flat').count(), 'no ribbon or waiting stack');
      ok(await p.locator('.lib-ribbon').first().evaluate(el => el.getBoundingClientRect().left > el.parentElement.getBoundingClientRect().left + .9 * el.parentElement.clientWidth), 'the ribbon covers the title');
      ok(await p.locator('[data-bound]').count() > 0 && await p.locator('[data-bound]').count() < 500, 'the bindings must be made by visible row');
      ok(await p.locator('.lib-flat').evaluateAll(labels => labels.every(l => l.scrollWidth <= l.clientWidth + 1 && l.offsetHeight <= l.parentElement.clientHeight + 1)), 'a title runs off the pile');
      // Selecting a flat-stacked book in Mordant shows a visible accent mark on it.
      const flatId = await p.locator('.m-book.flat').first().getAttribute('id');
      await p.locator('#' + flatId).click({ modifiers: ['Control'] });
      await p.waitForSelector(`#${flatId}[aria-selected=true]`);
      ok(await p.locator('#' + flatId).evaluate(el => getComputedStyle(el).boxShadow !== 'none'), 'selected flat-stacked book has no visible mark in Mordant');
      ok(await p.locator('.lib-hand .primary').count() === 0, 'no distant Read button in main Library strip');
      // Being read includes in-progress books (42%) and excludes finished books (100%).
      await nav.libraryShow(p, 'Being read');
      await waitForCondition(async () => (await onShelf(p)).includes('w3') && !(await onShelf(p)).includes('w4'), 'Being read must include 42% w3 and exclude 100% w4');
      await nav.libraryShow(p, 'All books');
      await p.waitForSelector(`#${flatId}[aria-selected=true]`);
      ok(await p.locator('.lib-hand .lib-about').innerText() === 'About', 'About link stands beside the title');
      await p.keyboard.press('f'); const field = p.getByRole('textbox', { name: 'Find a book' });
      ok(await field.evaluate(el => document.activeElement === el), 'F did not focus the field');
      await field.fill('melville'); await p.waitForFunction(() => document.querySelector('.lib-by').innerText.includes('Melville'));
      ok(await p.evaluate(() => document.querySelectorAll('.shelf .dim').length > 0 && !document.querySelector('.shelf [aria-selected=true]').classList.contains('dim')), 'Find a book dims non-matching books while keeping the match bright');
      const first = await pick(); await field.press('ArrowDown'); ok(await pick() !== first, 'only the first Melville is reachable');
      await field.fill('Kelp 494'); await p.waitForSelector('#book-w494[aria-selected=true]');
      ok(await p.evaluate(() => document.querySelectorAll('.shelf .dim').length > 0 && !document.getElementById('book-w494').classList.contains('dim')), 'single Find match dims its neighbours');
      await field.press('Escape');
      ok(await p.evaluate(() => document.querySelectorAll('.shelf .dim').length === 0), 'Escape clears Find dimming');
      ok(await p.getByRole('heading', { name: 'Kelp 494', exact: true }).isVisible(), 'the selected title is not announced');
      // Ctrl+click chooses another book without opening it.
      await p.locator('#book-w493').click({ modifiers: ['Control'] });
      await p.waitForSelector('#book-w493[aria-selected=true]');
      ok(await p.evaluate(() => location.hash.startsWith('#library')), 'Ctrl+click stayed in Library');
      await p.locator('.lib-from').click();
      for (const name of ['Books from files', 'A folder', 'A web page']) ok(await p.getByRole('menuitem', { name }).isVisible(), 'missing Add choice ' + name);
    } finally { await p.close(); }
  });
  const cases = [3, 10, 80, 500].flatMap((n) => [[1280, 800], [1920, 1080]].map((size) => [n, size]));
  await Promise.all([0, 1].map(async (half) => { for (const [n, size] of cases.filter((_, i) => i % 2 === half)) await runner.check(`${n} books stand well at ${size.join('×')}`, async () => {
    const page = await open(n, size, { libSort: 'author' }), said = await wrong(page); ok(!said.length, [...new Set(said)].slice(0, 4).join('; '));
    ok(await page.evaluate(() => document.querySelector('.page.library').dataset.shelf) === (n === 3 ? 'faces' : n === 10 ? 'row' : 'case'), 'the wrong kind of shelf');
    const scrolls = await page.locator('.shelf').evaluate((e) => e.scrollHeight > e.clientHeight + 4); ok(n !== 500 || scrolls, '500 books do not fit a window');
    ok(await page.locator('.lib-index').isVisible() === scrolls, `the letters belong beside a shelf that scrolls, and only there: ${await page.locator('.shelf').evaluate((e) => [e.scrollHeight, e.clientHeight, e.querySelectorAll('.m-row').length].join())}`);
    await page.close();
  }); }));

  await runner.check('it opens by what you had open last, once you have opened something, and by nothing you did not choose', async () => {
    const day = (n) => (Date.now() - n * 864e5) * 1000, place = { textId: 't', block: null, at: 0, book: 0 }, order = (p) => p.locator('.lib-lead h1 button').last().textContent();
    let p = await open(5, [1280, 800], {}); ok(/by date added/.test(await order(p)), 'nothing opened yet: ' + await order(p));
    ok(await p.evaluate(() => document.documentElement.dataset.nav !== 'left' || [...document.querySelectorAll('#rail-here [data-lib-sort].on')].map(e => e.dataset.libSort).join(',') === 'acquired'), 'left rail must highlight Date added on a fresh small shelf');
    await p.close();
    const read = { 'place.w1': place, 'place.w3': place, 'place.w0': place, libSel: 'w2' }, keys = { 'place.w1': day(3), 'place.w3': day(0), 'place.w0': day(90), libSel: day(2) };
    p = await open(5, [1280, 800], read, '', keys); ok(/last opened first/.test(await order(p)), await order(p)); const shelf = await onShelf(p); ok(/^w3 w1 w0 w2 /.test(shelf), shelf + ': one you have read, on a day nobody knows, stands before those you have not');
    ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w3', 'what you opened since you chose is in hand');
    ok(/Today[^]*This week[^]*Earlier[^]*Not opened yet/.test(await p.locator('.shelf').innerText()), await p.locator('.shelf').innerText());
    await nav.libraryShow(p, 'Not opened yet'); await waitForCondition(async () => !/w[0-3]\b/.test(await onShelf(p)), 'opened books are not among them'); await p.close();
    p = await open(5, [1280, 800], read, '', keys); await nav.libraryOrder(p, 'by title'); await p.waitForFunction(() => /by title/.test(document.querySelector('.lib-lead').textContent)); ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w3', 'in another order it is still in hand'); await p.close();
    p = await open(5, [1280, 800], { ...read, libSort: 'title' }, '', keys); ok(/by title/.test(await order(p)), 'what you chose stays'); ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w2', 'and so does the book in hand'); await p.close();
  });
});
