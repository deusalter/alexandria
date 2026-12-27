#!/usr/bin/env node
// The Library at any size (docs/design/frame.md): 3, 10, 80 and 500 books stand in the window at two sizes, are
// reached by keys, and the chosen one is always in sight with its way in below it. By keys and wheel through 500: -b; the rest: -c.
import { waitForCondition } from './ui-harness.mjs';
import { runner, ok, open, wrong, title, onShelf, onTheShelf } from './helpers/library.mjs';

await onTheShelf(async () => {
  await runner.check('the reading shelf finds a title or author, and books can be taken down and returned', async () => {
    const p = await open(500, [1280, 800], { 'place.w3': { book: .42 }, 'place.w4': { book: 1 } });
    try {
      const pick = () => p.locator('.shelf [aria-selected=true]').getAttribute('id');
      await p.waitForSelector('.lib-thread svg');
      ok(!await p.locator('.lib-lead h1 .own-face').count(), 'a shelf filter changes the heading typeface');
      ok(await pick() === 'book-w3' && (await p.locator('.lib-trace').first().innerText()).includes('42%'), 'your open book is not in hand');
      ok(await p.locator('.lib-ribbon').count() && await p.locator('.lib-flat').count(), 'no ribbon or waiting stack');
      ok(await p.locator('.lib-ribbon').first().evaluate(el => el.getBoundingClientRect().left > el.parentElement.getBoundingClientRect().left + .9 * el.parentElement.clientWidth), 'the ribbon covers the title');
      ok(await p.locator('[data-bound]').count() > 0 && await p.locator('[data-bound]').count() < 500, 'the bindings must be made by visible row');
      ok(await p.locator('.lib-flat').evaluateAll(labels => labels.every(l => l.scrollWidth <= l.clientWidth + 1 && l.offsetHeight <= l.parentElement.clientHeight + 1)), 'a title runs off the pile');
      await p.keyboard.press('f'); const field = p.getByRole('textbox', { name: 'Find a book' });
      ok(await field.evaluate(el => document.activeElement === el), 'F did not focus the field');
      await field.fill('melville'); await p.waitForFunction(() => document.querySelector('.lib-by').innerText.includes('Melville'));
      const first = await pick(); await field.press('ArrowDown'); ok(await pick() !== first, 'only the first Melville is reachable');
      await field.fill('Kelp 494'); await field.press('Escape'); await p.waitForSelector('#book-w494[aria-selected=true]');
      ok(await p.getByRole('heading', { name: 'Kelp 494', exact: true }).isVisible(), 'the selected title is not announced');
      await p.keyboard.press('Enter'); await p.waitForSelector('.lib-down[open]');
      ok(await p.getByRole('dialog', { name: 'Kelp 494', exact: true }).isVisible(), 'the book taken down lost its name');
      ok(await p.locator('#down-title').innerText() === 'Kelp 494', 'the wrong volume came forward');
      ok(await p.locator('.lib-page').evaluate(el => el.querySelector('.lib-side').getBoundingClientRect().bottom <= el.querySelector('.primary').getBoundingClientRect().top), 'Read covers the notes');
      ok(await p.locator('.lib-down').evaluate(el => {
        const gap = document.querySelector('.shelf [aria-selected=true]').getBoundingClientRect(), panel = el.getBoundingClientRect();
        return Math.max(panel.top - gap.top, gap.bottom - panel.bottom) >= gap.height / 2 - 1;
      }), 'the panel hides the gap');
      await p.keyboard.press('ArrowLeft'); const next = await pick();
      ok(next !== 'book-w494' && await p.locator('#down-title').innerText() === await title(p), 'neighbour not taken down');
      await p.keyboard.press('Escape'); await p.waitForSelector('.lib-gap', { state: 'detached' });
      ok(await pick() === next && await p.evaluate(() => document.activeElement.matches('.shelf')), 'the place was lost');
      await p.locator('.shelf [aria-selected=true]').click(); await p.waitForSelector('.lib-down[open]');
      await p.getByRole('button', { name: 'Put back' }).click(); await p.locator('.lib-from').click();
      for (const name of ['Books from files', 'A folder', 'A web page']) ok(await p.getByRole('menuitem', { name }).isVisible(), 'missing Add choice ' + name);
    } finally { await p.close(); }
  });
  await runner.check('a mark and its note are shown together or left for All marks', async () => {
    const p = await open(3, [1280, 800], { libSel: 'w0' });
    try {
      await p.evaluate(async () => {
        const { A } = await import('/ui/js/archive.js');
        A.get('w0').note = 'The last crossing.';
        A.discoveries.push({ id: 'crossing', status: 'kept', agent: 'reader', nodes: [{ ref: 'w0' }, { ref: 'w1' }] });
        for (let i = 0; i < 5; i++) A.annotations.push({ id: 'note:sample-' + i, workId: 'w0', quote: 'A ship in the fog. '.repeat(i === 0 ? 1 : 10), note: 'Several chapters earlier.' });
        (await import('/ui/js/router.js')).redraw();
      });
      await p.locator('.shelf').focus(); await p.keyboard.press('Enter');
      const all = p.getByRole('button', { name: 'All 5 marks' });
      await all.waitFor();
      const marks = p.locator('.lib-side .lib-mark:visible');
      const room = await marks.evaluateAll(rows => rows.map(r => r.closest('.lib-side').getBoundingClientRect().bottom - r.getBoundingClientRect().bottom));
      ok(room.length && room.length < 5 && room.every(px => px >= -1), 'space after each visible mark: ' + JSON.stringify(room));
      ok(await p.locator('.lib-side .lib-said').isVisible(), 'the book note is hidden with the marks');
      const tie = p.locator('.lib-side a[href="#discovery/crossing"]');
      await tie.focus();
      ok(await tie.evaluate(a => document.activeElement === a), 'the discovery is hidden with the marks');
      await p.locator('.lib-side').evaluate(el => { el.scrollTop = 0; });
      // Force the second control onto its own line, without resizing the panel.
      await p.locator('.lib-foot .primary').evaluate(el => { el.style.flexBasis = '100%'; });
      await p.waitForFunction(() => {
        const side = document.querySelector('.lib-side');
        return [...side.querySelectorAll('.lib-mark:not([hidden])')].every(el => el.getBoundingClientRect().bottom <= side.getBoundingClientRect().bottom + 1);
      });
      await all.press('Enter');
      ok(await marks.count() === 5 && (await marks.last().innerText()).endsWith('earlier.'), 'the last words are not there');
      const side = p.locator('.lib-side');
      await side.evaluate(el => { el.scrollTop = 0; });
      await p.waitForFunction(() => getComputedStyle(document.querySelector('.lib-side')).maskImage !== 'none');
      await side.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await p.waitForFunction(() => getComputedStyle(document.querySelector('.lib-side')).maskImage === 'none');
      await p.getByRole('button', { name: 'Show less' }).click(); await all.waitFor();
      await all.press('Enter');
      await p.setViewportSize({ width: 2400, height: 2400 });
      await p.locator('.lib-down').evaluate(el => { el.style.maxHeight = 'none'; });
      await p.getByRole('button', { name: 'Show less' }).press('Enter');
      ok(await marks.count() === 5 && await p.locator('.lib-all').isHidden(), 'the marks should all fit');
      ok(await p.locator('.lib-foot .primary').evaluate(el => el === document.activeElement), 'focus went away with Show less');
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
    const day = (n) => (Date.now() - n * 864e5) * 1000, place = { textId: 't', block: null, at: 0, book: 0 }, order = (p) => p.locator('.lib-lead h1 button').last().innerText();
    let p = await open(5, [1280, 800], {}); ok(/by date added/.test(await order(p)), 'nothing opened yet: ' + await order(p)); await p.close();
    const read = { 'place.w1': place, 'place.w3': place, 'place.w0': place, libSel: 'w2' }, keys = { 'place.w1': day(3), 'place.w3': day(0), 'place.w0': day(90), libSel: day(2) };
    p = await open(5, [1280, 800], read, '', keys); ok(/last opened first/.test(await order(p)), await order(p)); const shelf = await onShelf(p); ok(/^w3 w1 w0 w2 /.test(shelf), shelf + ': one you have read, on a day nobody knows, stands before those you have not');
    ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w3', 'what you opened since you chose is in hand');
    ok(/Today[^]*This week[^]*Earlier[^]*Not opened yet/.test(await p.locator('.shelf').innerText()), await p.locator('.shelf').innerText());
    await p.getByRole('button', { name: /^Which books/ }).click(); await p.getByRole('menuitemradio', { name: 'Not opened yet' }).click(); await waitForCondition(async () => !/w[0-3]\b/.test(await onShelf(p)), 'opened books are not among them'); await p.close();
    p = await open(5, [1280, 800], read, '', keys); await p.getByRole('button', { name: /^Order/ }).click(); await p.getByRole('menuitemradio', { name: 'by title' }).click(); await p.waitForFunction(() => /by title/.test(document.querySelector('.lib-lead').innerText)); ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w3', 'in another order it is still in hand'); await p.close();
    p = await open(5, [1280, 800], { ...read, libSort: 'title' }, '', keys); ok(/by title/.test(await order(p)), 'what you chose stays'); ok(await p.locator('.shelf [aria-selected=true]').getAttribute('id') === 'book-w2', 'and so does the book in hand'); await p.close();
  });
});
