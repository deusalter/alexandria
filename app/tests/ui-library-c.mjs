#!/usr/bin/env node
// The Library: which books, in what order, long names and titles, and the way back into a book.
import { authenticateContext, waitForCondition } from './ui-harness.mjs';
import { runner, ok, srv, browser, pageErrors, soundings, open, wrong, onTheShelf } from './helpers/library.mjs';

await onTheShelf(async () => {
  await runner.check('beside the shelf a long name of a group is cut and told whole, and the wheel there moves the shelf', async () => {
    const p = await open(500, [1280, 800]), names = ['Voyages', '天体観測と海と山と川の本をあつめた棚のなかの本', 'Pre-1900/Post-1900/Undated/Unknown', 'A name that goes on for four lines or more, though it stands over a hundred books and no other', 'Everything that is left'];
    await p.evaluate(async (names) => { const { A } = await import('/ui/js/archive.js'), ids = A.works.map((w) => w.id);
      await window.alexandria.direct([{ agent: 'claude', verb: 'library.group', target: { surface: 'library' }, params: { title: 'By what they look at', groups: names.map((name, i) => ({ name, ids: ids.slice(i * 100, i * 100 + 100) })) }, reason: 'Because.' }]); }, names);
    await p.waitForFunction(() => /^Voyages/.test(document.querySelector('.lib-index:not([hidden]) button')?.textContent || ''));
    const list = await p.evaluate(() => { const all = [...document.querySelectorAll('.lib-index button')], nav = document.querySelector('.lib-index'); return { wide: nav.offsetWidth, most: 150 * parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')), said: all.map((b) => b.textContent), titles: all.map((b) => b.title), out: all.filter((b) => b.offsetLeft < 0 || b.offsetLeft + b.offsetWidth > nav.offsetWidth + 1).length }; });
    ok(list.wide <= list.most + 1 && !list.out, `the names take ${list.wide} of ${list.most} px`); ok(list.said.join('|') === names.join('|'), 'not whole for a screen reader: ' + list.said);
    ok(list.titles.join('|') === ['', ...names.slice(1)].join('|'), 'the titles are ' + list.titles.join('|'));
    await p.locator('.shelf').focus(); await p.keyboard.press('Home'); await p.waitForFunction(() => document.querySelector('.shelf').scrollTop < 1);
    const at = await p.locator('.lib-index button', { hasText: 'Undated' }).boundingBox(); await p.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await p.mouse.wheel(0, 100);
    let s = 0, h = 1; await waitForCondition(async () => { [s, h] = await p.locator('.shelf').evaluate((e) => [e.scrollTop, e.querySelector('.m-row').getBoundingClientRect().height]); return s > 98 && Math.abs(s / h - Math.round(s / h)) < .02; }, 'the wheel').catch(() => { throw new Error(`one notch over the names went ${s.toFixed(0)} px, ${(s / h).toFixed(2)} rows`); });
    await p.close();
  });

  await runner.check('which books: all, or one of your collections, and the choice is kept', async () => {
    const p = await open(10, [1280, 800]); await p.getByRole('button', { name: /^Which books/ }).click(); await p.getByRole('menuitemradio', { name: 'Sea', exact: true }).click();
    await p.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 3); ok(!(await wrong(p)).length, (await wrong(p)).join()); await p.close();
    const q = await open(10, [1280, 800], { libShow: 'in:Sea' }); ok(await q.locator('.shelf [role=option]').count() === 3, 'not kept'); await q.close();
  });

  await runner.check('a book you ask for is shown, whatever the shelf was narrowed to; and once you go on, it stays behind', async () => {
    const p = await open(10, [1280, 800], { libShow: 'in:Sea' }), chosen = () => p.locator('.shelf [aria-selected=true]').getAttribute('id');
    await p.keyboard.press('/'); await p.keyboard.type('Soundings 7'); await p.waitForFunction(() => /Soundings 7/.test(document.querySelector('#goto, #finder').innerText)); await p.keyboard.press('Enter');
    await p.waitForFunction(() => location.hash !== '#library'); await p.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#library/w7'); await p.waitForSelector('#book-w7[aria-selected=true]'); await p.reload(); await p.waitForSelector('#book-w7[aria-selected=true]');
    ok(await p.locator('.shelf [role=option]').count() === 10, 'the others are still away');
    await p.getByRole('button', { name: /^Order/ }).click(); await p.getByRole('menuitemradio', { name: 'by author' }).click(); await p.waitForFunction(() => location.hash === '#library'); ok(await chosen() === 'book-w7', 'another order let go of it');
    await p.locator('.shelf').focus(); await p.keyboard.press('ArrowRight'); const next = await chosen(); ok(next !== 'book-w7', 'the arrow did nothing'); ok(await p.evaluate(() => location.hash) === '#library', 'the address still names it');
    await p.getByRole('button', { name: /^Order/ }).click(); await p.keyboard.press('ArrowRight'); ok(await chosen() === next, 'an arrow in a menu moved the shelf'); await p.getByRole('menuitemradio', { name: 'by title' }).click();
    await p.waitForFunction((id) => document.getElementById(id).getAttribute('aria-selected') === 'true', next); await p.close();
  });

  await runner.check('yours stand after the books with no author, and a menu with one choice is a word', async () => {
    const p = await open(3, [1280, 800], { libSort: 'author' });
    const said = await p.evaluate(async () => { const { redraw } = await import('./js/router.js'), A = ALEXANDRIA, ms = (id, title) => ({ id, title, chapters: [], characters: [] }), get = A.get;
      A.manuscripts.push(ms('ms-a', 'Alpha'), ms('ms-z', 'Zebra')); A.get = (id) => A.manuscripts.find((m) => m.id === id) || get(id); Object.assign(A.works[1], { title: 'Middle', author: '', authorSort: '' }); redraw(); return [...document.querySelectorAll('.shelf [role=option]')].map((e) => e.id); });
    await p.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 5); const ids = await p.locator('.shelf [role=option]').evaluateAll((all) => all.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((e) => e.id));
    ok(ids.slice(-3).join() === 'book-w0,book-ms-a,book-ms-z', ids.join() + said); await p.close();
    const q = await open(3, [1280, 800]); await q.evaluate(async () => { ALEXANDRIA.works.forEach((w) => Object.assign(w, { annotationCount: 0, collections: [], status: '', lastOpened: null, progress: 0, timesRead: 0 })); (await import('./js/router.js')).redraw(); });
    ok(await q.getByRole('button', { name: /^Which books/ }).count() === 0 && /^All books/.test(await q.locator('.lib-lead h1').innerText()), 'a menu of one'); await q.close();
  });

  await runner.check('a long title and a long note stay inside the strip', async () => {
    const p = await open(10, [1280, 800]);
    await p.evaluate(() => { const w = ALEXANDRIA.get('w3'); w.title = 'The Personal History, Adventures, Experience and Observation of David Copperfield the Younger of Blunderstone Rookery'; w.note = 'A sentence about it. '.repeat(60); });
    await p.locator('#book-w3').click(); await p.waitForFunction(() => /Copperfield/.test(document.querySelector('.lib-title').textContent)); await waitForCondition(async () => !(await wrong(p)).length, 'something is cut').catch(async () => ok(false, (await wrong(p)).join('; '))); await p.close();
    const q = await open(200, [1280, 800]); await q.evaluate(() => { Object.assign(ALEXANDRIA.get('w3'), { title: 'The Personal History, Adventures, Experience and Observation of David Copperfield the Younger of Blunderstone Rookery', author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow' }); }); await q.locator('#book-w3').click();
    await q.waitForFunction(() => /Copperfield/.test(document.querySelector('.lib-title').textContent)); ok(await q.locator('.lib-book').evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1), 'the title is cut in the low strip'); ok(await q.locator('.lib-title').evaluate((e) => e.getBoundingClientRect().height <= document.querySelector('.lib-hand').clientHeight), 'the title is taller than the strip'); await q.close();
  });

  await runner.check('a title of three hundred letters, one word of it eighty, stays on its cover, and the strip has it whole', async () => {
    const long = 'The Collected Histories, Being a True and Faithful Account of Everything That Happened in the Northern Parishes Between the Great Frost and the Second Flood, With Notes, Tables, Maps, a Glossary and an Appendix on ' + 'pneumonoultramicroscopic'.repeat(4);
    for (const n of [3, 200]) for (const theme of ['mordant', n === 3 ? 'engine' : 'lucubration']) {
      const p = await open(n, n === 3 ? [1280, 800] : [1024, 720]); await p.evaluate(async ([long, theme]) => { const { redraw } = await import('./js/router.js'), { setTheme } = await import('./js/themes.js'); Object.assign(ALEXANDRIA.get('w1'), { title: long, short: '', author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow' }); (await import('./js/store.js')).store.set('libSel', 'w1'); setTheme(theme); redraw(); }, [long, theme]);
      await p.waitForSelector('#book-w1:not(.face)'); // no cover holds that word whole, and it shows its spine
      await waitForCondition(async () => await p.locator('.lib-title').innerText() === long, 'the strip has another');
      const out = () => p.evaluate(() => { const strip = document.querySelector('.lib-hand').getBoundingClientRect(), book = document.querySelector('#book-w1'), b = book.getBoundingClientRect(), said = book.querySelector('.m-title, .st-title'), a = document.querySelector('.lib-book'), t = said && said.getBoundingClientRect(), s = document.querySelector('.lib-title').getBoundingClientRect();
        const spine = book.querySelector('.m-spine, .st-spine'), r = document.createRange(); if (spine) r.selectNodeContents(spine); const q = spine && r.getBoundingClientRect();
        return [spine && (q.left < b.left - 3 || q.right > b.right + 3 || b.width > 150) && `it leaves its spine: ${[b.left, b.right, q.left, q.right].map(Math.round)}`, said && (t.bottom > b.bottom - 30 || t.right > b.right + 1 || said.scrollWidth > said.clientWidth + 1) && 'it leaves its cover', (s.bottom > strip.bottom || a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1) && 'the strip cuts it ' + [a.scrollHeight,a.clientHeight,a.scrollWidth,a.clientWidth,s.bottom,strip.bottom]].filter(Boolean).join('; '); });
      await waitForCondition(async () => !await out(), 'cut').catch(async () => ok(false, theme + ', ' + n + ': ' + await out())); await p.close();
    }
  });

  await runner.check('a book opens again where you left it', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(p.context(), srv);
    p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint&fresh#library`); await p.waitForSelector('.lib-go .primary'); ok(await p.locator('.lib-go .primary').innerText() === 'Read', 'a new book says ' + await p.locator('.lib-go .primary').innerText());
    await p.locator('.lib-go .primary').click(); await p.waitForSelector('.page.reader .blk'); await p.waitForFunction(() => location.hash.startsWith('#reader/t-')); const first = await p.evaluate(() => location.hash); // the chapter, not the book
    await p.keyboard.press(']'); await p.waitForFunction((h) => location.hash !== h && document.querySelector('.page.reader .blk'), first); const second = await p.evaluate(() => location.hash);
    await p.click('#places a[href="#library"]'); await p.waitForSelector('.lib-go .primary'); ok(/^Continue/.test(await p.locator('.lib-go .primary').innerText()), await p.locator('.lib-go .primary').innerText());
    await p.locator('.shelf').focus(); await p.keyboard.press('Enter'); await p.waitForSelector('.lib-down[open]'); await p.keyboard.press('Enter'); await p.waitForFunction((h) => location.hash.split('?')[0] === h.split('?')[0], second); await p.close();
  });
  await runner.check('a book that faces you shows its picture', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGNo0jJo0jJgQKEAOCUFKfDJARcAAAAASUVORK5CYII=', 'base64'), headers = { ...srv.headers, 'Content-Type': 'image/png' };
    ok((await fetch(`${srv.baseUrl}/api/works/${soundings.id}/cover`, { method: 'PUT', headers, body: png })).ok, 'the cover was refused');
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(p.context(), srv); p.on('pageerror', (e) => pageErrors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint&fresh#library`); await p.waitForFunction(() => { const i = document.querySelector('.m-book.face img'); return i && i.naturalWidth === 2; }); await p.close();
  });
});
