#!/usr/bin/env node
// Highlights from another reader whose book is not here: the page they wait on, and every way off it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-waiting-')), errors = [];
const sea = path.join(dir, 'northern-soundings.epub'), clippings = path.join(dir, 'My Clippings.txt');
fs.writeFileSync(sea, createSampleEpub());
const STONE = 'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line.';
const clip = (book, at, words) => `${book}\r\n- Your Highlight on Location ${at}-${at + 2} | Added on Monday, 2 March 2026 10:00:0${at % 10}\r\n\r\n${words}\r\n==========\r\n`;
fs.writeFileSync(clippings, clip('The Northern Soundings (Clara Fenwick)', 101, STONE)
  + clip('Middlemarch (George Eliot)', 202, 'What do we live for, if it is not to make life less difficult to each other?')
  + clip('Middlemarch (George Eliot)', 303, 'we should die of that roar which lies on the other side of silence')
  + clip('The Second Voyage Out (H. Aldridge)', 404, 'the cutter slipped'));

let srv = null, browser = null;
const must = (ok, said) => { if (!ok) throw new Error(said); };
try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ms = patient(9000);
  page.on('pageerror', e => errors.push(e.message));
  const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: ms });
  const comes = async fn => { for (const end = Date.now() + ms; !await fn(); await page.waitForTimeout(40)) if (Date.now() > end) throw new Error('It never came: ' + fn); }; // waitForFunction takes a promise for yes
  const open = async hash => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint${hash}`); };
  const inHand = name => until(n => document.querySelector('.wait-head .lib-title')?.textContent === n, name);
  const turnTo = async name => { for (let i = 0; i < 4 && await page.locator('.wait-head .lib-title').textContent() !== name; i++) await page.keyboard.press('ArrowRight'); await inHand(name); };
  const words = () => page.locator('.wait-one .mk-book').allTextContents();
  const waits = async () => (await (await fetch(srv.baseUrl + '/api/import/highlights/waiting', { headers: { Authorization: 'Bearer ' + srv.token } })).json());
  const railShelves = async () => {
    if (!(await nav.isLeft(page))) return null;
    await nav.show(page);
    const g = page.locator('#rail-here .rh-group').filter({ has: page.locator('.rh-label', { hasText: /^Shelves$/ }) });
    return (await g.count()) ? g : null;
  };
  const openWaiting = async () => {
    const g = await railShelves();
    if (g) { await g.locator('.rh-item', { hasText: /Waiting for their book/ }).first().click({ timeout: ms }); return; }
    await nav.libraryShow(page, /Waiting for their book/);
  };
  const shelfNames = async () => {
    const g = await railShelves();
    if (g) return (await g.locator('.rh-item').allInnerTexts()).map(x => x.trim());
    await page.getByRole('button', { name: /^Which books/ }).first().click();
    const names = await page.locator('.menu-list button').allInnerTexts();
    await page.keyboard.press('Escape');
    return names.map(x => x.trim());
  };

  await runner.check('clippings brought into an empty Library lead to the page where they wait', async () => {
    await open('#library');
    await page.locator('.lib-picker').first().setInputFiles(clippings);
    await page.getByRole('button', { name: 'See them' }).click({ timeout: patient(20000) });
    await until(() => location.hash === '#library/waiting' && document.querySelectorAll('.wait-one').length);
    await turnTo('Middlemarch');
    must((await words()).length === 2, 'Both highlights of the book in hand should stand there: ' + await words());
    must(/George Eliot/.test(await page.locator('.wait-head').innerText()), 'Who wrote it is not said');
    await open('#library');
    await page.getByRole('button', { name: 'Waiting for their book' }).click({ timeout: ms });
    await inHand('Middlemarch'); // the one you had in hand
  });

  await runner.check('one is left out and put back where it stood', async () => {
    const was = await words();
    await page.locator('.wait-one').first().hover();
    await page.locator('.wait-out').first().click();
    await until(() => document.querySelectorAll('.wait-one').length === 1);
    must((await waits()).total === 3, 'It still waits on the server');
    await page.locator('#toast button').click();
    await until(() => document.querySelectorAll('.wait-one').length === 2);
    must(String(await words()) === String(was), 'It came back in another place: ' + await words());
  });

  await runner.check('a note that comes later stands under its highlight at once, on the page you are on', async () => {
    await turnTo('Middlemarch');
    await page.evaluate(text => { const d = new DataTransfer(); d.items.add(new File([text], 'My Clippings.txt')); document.querySelector('.page.library').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); },
      clip('Middlemarch (George Eliot)', 303, 'we should die of that roar which lies on the other side of silence') + 'Middlemarch (George Eliot)\r\n- Your Note on Location 305 | Added on Monday, 2 March 2026 10:05:00\r\n\r\nRead this one aloud.\r\n==========\r\n');
    await page.getByText('Read this one aloud.').waitFor({ timeout: patient(15000) });
    // The page is drawn again when it is kept: for a moment there is nothing on it.
    let got; for (let i = 0; i < 100; i++) { got = [(await waits()).total, ...await words()]; if (got[0] === 4 && got.length === 3) break; await page.waitForTimeout(50); }
    must(got[0] === 4 && got.length === 3, 'It stands there twice: ' + got);
  });

  await runner.check('the book is added from the page, and its highlight stands in it', async () => {
    await turnTo('The Northern Soundings');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add the book' }).click()]);
    await chooser.setFiles(sea);
    await until(() => /^#library\/w-/.test(location.hash) && document.querySelector('.lib-title')?.textContent === 'The Northern Soundings');
    await until(() => document.activeElement.matches('.shelf') && document.activeElement.getAttribute('aria-activedescendant') === 'book-' + location.hash.split('/')[1]); // so that Enter opens it
    const left = await waits();
    must(left.total === 3 && !left.books.some(b => /Soundings/.test(b.title)), 'It should wait no more: ' + left.books.map(b => b.title));
    const id = await page.evaluate(() => location.hash.split('/')[1]);
    const mark = JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'notes', id + '.jsonl'), 'utf8').trim().split('\n')[0]);
    must(mark.quote === STONE, 'The highlight is not in the book: ' + mark.quote);
    await open('#reader/' + mark.textId); await page.locator('mark.hl').first().click({ timeout: ms });
    must(await page.locator('.selbar .came-from').textContent() === 'From Kindle', 'The mark does not say where it was made');
  });

  await runner.check('the Library offers the page among its books; a book of yours is matched by hand', async () => {
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Outward Bound', author: 'Henry Aldridge', year: '1902', chapters: [{ title: 'Chapter I. Outward', body: ['At dawn the cutter slipped past the breakwater into open water.'] }] }), 'outward.epub', srv.token);
    for (let i = 1; i < 14; i++) await importEpubApi(srv.baseUrl, createSampleEpub({ title: `Pilot Book ${i}`, author: 'Ann Reed', year: String(1900 + i), chapters: [{ title: 'Chapter I', body: [`The ${i}. harbour of this coast has a light of its own.`] }] }), `pilot-${i}.epub`, srv.token);
    await open('#library');
    await comes(async () => (await waits()).total === 3);
    await openWaiting();
    await until(() => document.querySelector('.wait-one'));
    await turnTo('Middlemarch');
    await page.getByRole('button', { name: 'Match a book' }).click();
    must(await page.locator('.menu-list button').count() === 15, 'Not every book can be matched: ' + await page.locator('.menu-list button').allTextContents());
    await page.locator('.menu-list button', { hasText: 'Northern Soundings' }).click();
    await until(() => /^None of these words are in/.test(document.getElementById('toast').textContent));
    must(await page.locator('.wait-head .primary').textContent() === 'Add the book', 'A book that has none of the words is taken for the one that is missing');
    await turnTo('The Second Voyage Out');
    await page.getByRole('button', { name: 'Match a book' }).click();
    must(await page.locator('.menu-list button').first().textContent() === 'Outward Bound', 'The likeliest book does not come first');
    must(await page.locator('.menu-list > :nth-child(2)').evaluate(el => el.tagName) === 'HR' && await page.locator('.menu-list button').count() === 15, 'The others do not follow it, after a line');
    await page.keyboard.press('Enter');
    await until(() => /^1 highlight placed in Outward Bound/.test(document.getElementById('toast').textContent));
    await inHand('Middlemarch');
    must((await waits()).total === 2, 'The placed one still waits');
  });

  await runner.check('one is left out by keyboard alone', async () => {
    await page.getByRole('button', { name: 'Match a book' }).focus();
    for (let i = 0; i < 4 && !await page.evaluate(() => document.activeElement.matches('.wait-out')); i++) await page.keyboard.press('Tab');
    must(await page.evaluate(() => document.activeElement.matches('.wait-out')), 'Tab does not come to it');
    await until(() => getComputedStyle(document.activeElement).opacity === '1');
    await page.keyboard.press('Space');
    await until(() => document.querySelectorAll('.wait-one').length === 1);
    await page.locator('#toast button').click();
    await until(() => document.querySelectorAll('.wait-one').length === 2);
  });

  await runner.check('more that come stand there at once; the last one left out, the keyboard is on the one before it', async () => {
    const more = path.join(dir, 'More Clippings.txt'); fs.writeFileSync(more, clip('Middlemarch (George Eliot)', 505, 'the growing good of the world is partly dependent on unhistoric acts'));
    await page.locator('.lib-picker').first().setInputFiles(more); await until(() => document.querySelectorAll('.wait-one').length === 3);
    await page.locator('.wait-out').last().focus(); await page.keyboard.press('Space'); await until(() => document.querySelectorAll('.wait-one').length === 2);
    await until(() => document.activeElement === [...document.querySelectorAll('.wait-out')].at(-1));
  });

  await runner.check('it goes back to the Library when nothing waits any more, and Undo comes back to it', async () => {
    const leave = async left => { await page.locator('.wait-one').first().hover(); await page.locator('.wait-out').first().click(); await until(n => document.querySelectorAll('.wait-one').length === n, left); };
    const inLibrary = () => until(() => location.hash === '#library' && document.querySelectorAll('.shelf [role=option]').length > 0);
    await leave(1); await leave(0); await inLibrary();
    must(!(await shelfNames()).some(n => /Waiting/.test(n)), 'The Library still offers a page with nothing on it');
    await page.locator('#toast button').click();
    await until(() => location.hash === '#library/waiting' && document.querySelectorAll('.wait-one').length === 1);
    await leave(0); await inLibrary();
    await open('#library/waiting'); await inLibrary();
  });

  await runner.check('a book added the moment a note has come is taken in hand like any other', async () => {
    const lamp = clip('Harbour Lights (Ida Wren)', 601, 'The lamp was trimmed twice in a night, whatever the weather.'), more = path.join(dir, 'Lamp Clippings.txt'); fs.writeFileSync(more, lamp);
    await open('#library'); await until(() => document.querySelector('.shelf [role=option]'));
    await open('#library/' + await page.evaluate(async () => (await import('/ui/js/archive.js')).A.works.find(w => w.title === 'Outward Bound').id));
    await until(() => document.querySelector('.lib-flap .lib-title')?.textContent === 'Outward Bound'); await page.locator('.lib-picker').first().setInputFiles(more);
    await page.getByRole('button', { name: 'See them' }).click({ timeout: patient(20000) }); await inHand('Harbour Lights');
    // The book reaches the server only once the page was drawn again for the note.
    await page.route(/import\/queue\?name=harbour/, async r => { await until(() => document.querySelector('#main .page') !== window.before); await r.continue(); });
    await page.evaluate(async ([book, note]) => {
      const { add } = await import('/ui/js/adding.js'), { on } = await import('/ui/js/bus.js'); window.before = document.querySelector('#main .page');
      const off = on('highlights:wait', () => { off(); add([{ file: new File([Uint8Array.from(atob(book), c => c.charCodeAt(0))], 'harbour-lights.epub') }]); });
      add([{ file: new File([note], 'My Clippings.txt') }]);
    }, [createSampleEpub({ title: 'Harbour Lights', author: 'Ida Wren', year: '1911', chapters: [{ title: 'Chapter I', body: ['The lamp was trimmed twice in a night, whatever the weather.'] }] }).toString('base64'),
      lamp + 'Harbour Lights (Ida Wren)\r\n- Your Note on Location 603 | Added on Monday, 2 March 2026 10:06:00\r\n\r\nBy whom?\r\n==========\r\n']);
    await until(() => document.querySelector('.lib-flap .lib-title')?.textContent === 'Harbour Lights');
  });

  // The same book in a newer edition: one of your marks stands in another chapter now, the words of one stand twice, and those of one nowhere.
  const soundings = [['Chapter I. On Benchmarks', ['Every coast begins with a cut.', 'The surveyors worked in calm weather, measuring twice across the grey channel before they wrote a figure down.', 'When fog settled over the outer skerries, the chart held nothing but white paper.']],
    ['Chapter II. White Paper', ['Nothing on a nautical chart speaks louder than an empty bay where soundings stop.', 'A conscientious hydrographer leaves doubt visible rather than inventing a shoal.', STONE, 'There was a date in pencil, and under it a date in pencil.']]];
  const theirs = () => page.evaluate(async id => (await import('/ui/js/archive.js')).A.annotations.filter(a => a.workId === id).map(a => [a.quote, a.textId, a.waits || '', a.was ? 'moved' : '']), book);
  let book = null;

  await runner.check('a book read in again: a mark goes to its words, and those that cannot are seen to wait', async () => {
    await open('#library'); await until(() => document.querySelector('.shelf [role=option]')); const ask = (method, url, body) => page.evaluate(async ([m, u, b]) => (await import('/ui/js/archive.js')).api(m, u, b), [method, url, body]);
    book = await page.evaluate(async () => (await import('/ui/js/archive.js')).A.works.find(w => w.title === 'The Northern Soundings').id);
    const texts = (await ask('GET', `/api/works/${book}/texts?include=blocks`)).texts, mark = async quote => { const t = texts.find(x => x.blocks.some(b => b.text.includes(quote))), b = t.blocks.find(x => x.text.includes(quote)), start = b.text.indexOf(quote); await ask('POST', '/api/annotations', { textId: t.id, block: b.id, start, end: start + quote.length, quote, note: 'Whose hand?', kind: 'note' }); };
    await mark('trusting a single figure'); await mark('a date in pencil'); await open('#library'); await until(() => document.querySelector('.shelf [role=option]'));
    const newer = path.join(dir, 'northern-soundings-2.epub'); fs.writeFileSync(newer, createSampleEpub({ chapters: soundings.map(([title, body]) => ({ title, body })) }));
    await page.locator('.lib-picker').first().setInputFiles(newer); await page.locator('.adding .word[aria-expanded]', { hasText: 'not added' }).click({ timeout: patient(20000) }); await page.getByRole('button', { name: 'Replace' }).click();
    await until(() => document.getElementById('toast').textContent.startsWith('1 mark moved to its words. 2 marks wait for their place.')); const got = new Map((await theirs()).map(x => [x[0], x.slice(2).join('')]));
    must(got.get(STONE) === 'moved' && got.get('trusting a single figure') === 'gone' && got.get('a date in pencil') === 'twice', JSON.stringify([...got]));
    await page.getByRole('button', { name: 'See them' }).click(); await until(() => location.hash === '#library/waiting' && document.querySelectorAll('.wait-one').length === 2);
    must(await page.locator('h1').first().innerText() === 'Waiting for their place' && /2 marks without their place/.test(await page.locator('.wait-head').innerText()) && await page.getByRole('button', { name: 'Match a book' }).count() === 0, await page.locator('.wait-head').innerText());
    must(/stands twice now/.test(await page.locator('.wait-one', { hasText: 'a date in pencil' }).innerText()) && /Whose hand\?/.test(await page.locator('.wait-one').first().innerText()), 'What you wrote, or why it waits, is not there');
  });

  await runner.check('a link to a paragraph that is in another chapter now leads to it, and so do your bookmark and your place', async () => {
    const [old, now] = await page.evaluate(async id => { const { A } = await import('/ui/js/archive.js'), { moved } = A.get(id); return Object.entries(moved).find(([k]) => k.includes(':')); }, book);
    const sees = () => until(words => [...document.querySelectorAll('.book .blk')].some(p => { const r = p.getBoundingClientRect(); return p.textContent.replace(/\u00ad/g, '').includes(words) && r.top >= 0 && r.bottom <= innerHeight; }), STONE)
      .catch(async () => must(false, 'It is not in sight: ' + await page.evaluate(() => JSON.stringify([location.hash, innerHeight, ...[...document.querySelectorAll('.book .blk')].map(p => [p.dataset.block, Math.round(p.getBoundingClientRect().top), p.textContent.slice(0, 50)])]))));
    await open('#library'); await until(() => document.querySelector('.shelf [role=option]')); await page.evaluate(([id, at]) => { const p = { textId: at.split(':')[0], block: at, at: 0 }; AX.store.set('place.' + id, p, { immediate: true }); AX.store.set('bookmarks.' + id, [p], { immediate: true }); }, [book, old]);
    await open(`#reader/${old.split(':')[0]}?at=${old}`); await sees(); must(await page.evaluate(id => AX.store.get('bookmarks.' + id)[0].block, book) === now, 'The bookmark is where nothing is');
    await page.evaluate(([id, at]) => AX.store.set('place.' + id, { textId: at.split(':')[0], block: at, at: 0 }, { immediate: true }), [book, old]); await open('#library/' + book); await until(() => document.querySelector('.lib-title')); must(await page.evaluate(id => AX.store.get('place.' + id).block, book) === now, 'The place you were at is lost');
    // A chapter and a paragraph that are no more, as if the chapter had gone where that paragraph went: you are at its beginning, also in the chapter you read last.
    const chapter = now.split(':')[0]; await page.evaluate(async ([id, to]) => { const { A } = await import('/ui/js/archive.js'), at = { textId: 't-no-more-1', block: 't-no-more-1:7', at: 12 }; AX.store.set('place.' + id, at); AX.store.set('last.reader', 't-no-more-1'); A.get(id).moved['t-no-more-1'] = to; (await import('/ui/js/bus.js')).emit('archive:changed', { changes: [] }); }, [book, chapter]);
    const kept = await page.evaluate(id => [AX.store.get('place.' + id), AX.store.get('last.reader')], book); must(kept[0].textId === chapter && kept[0].block === null && kept[0].at === 0 && kept[1] === chapter, 'What you read last is lost: ' + JSON.stringify(kept));
    await page.evaluate(([id, at]) => AX.store.set('place.' + id, { textId: at.split(':')[0], block: at, at: 0 }, { immediate: true }), [book, now]);
    await open('#reader/' + book); await sees(); await open('#library/waiting'); await until(() => document.querySelectorAll('.wait-one').length === 2);
  });

  await runner.check('one of them leads to where it was; left out it is gone, and comes back', async () => {
    const one = page.locator('.wait-one', { hasText: 'trusting a single figure' }); await one.hover(); await one.locator('.wait-out').click(); await until(() => document.querySelectorAll('.wait-one').length === 1); must((await theirs()).length === 2, 'It is still in the book');
    await page.locator('#toast button').click(); await until(() => document.querySelectorAll('.wait-one').length === 2); must((await theirs()).some(x => x[0] === 'trusting a single figure' && x[2] === 'gone'), 'It came back as something else');
    await one.hover(); await one.locator('.wait-was').click(); await until(() => /^#reader\//.test(location.hash) && [...document.querySelectorAll('.book .blk')].some(p => /before they wrote a figure down/.test(p.innerText.replace(/\u00ad/g, ''))));
    must(await page.evaluate(() => { const p = [...document.querySelectorAll('.book .blk')].find(x => /before they wrote a figure down/.test(x.innerText.replace(/\u00ad/g, ''))).getBoundingClientRect(); return p.top >= 0 && p.bottom <= innerHeight; }), 'The paragraph is not in sight');
  });

  await runner.check('a book with only short words in its name is still yours while its marks wait', async () => {
    const name = about => page.evaluate(async ([id, body]) => { const { api, refresh } = await import('/ui/js/archive.js'); await api('PATCH', '/api/works/' + id, body); await refresh(); }, [book, about]);
    await name({ title: 'On It', author: 'A. Fen' }); await open('#library/waiting'); await inHand('On It'); must(await page.locator('.wait-head .primary').textContent() === 'Read', 'A book that is here is taken for one that is missing');
    await name({ title: 'The Northern Soundings', author: 'Clara Fenwick' });
  });

  await runner.check('one Step back in its details returns the mark that went, and Undo sends it on', async () => {
    await open(`#library/${book}/details`); const row = page.locator('.bs-moved', { hasText: 'moved to its words' }), step = row.getByRole('button', { name: 'Step back' });
    await page.route('**/marks', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' })); await step.click({ timeout: ms }); await until(() => /disk is full/.test(document.getElementById('toast').textContent)); must(await step.isEnabled(), 'It cannot be tried again'); await page.unroute('**/marks');
    await step.click({ timeout: ms });
    await until(() => /^Where they were/.test(document.getElementById('toast').textContent) && !/moved to its words/.test(document.querySelector('.bs-under').textContent)); must((await theirs()).every(x => x[2] && !x[3]), JSON.stringify(await theirs()));
    await page.locator('#toast button').click(); await until(() => /moved to its words/.test(document.querySelector('.bs-under').textContent)); must((await theirs()).some(x => x[0] === STONE && x[3] === 'moved' && !x[2]), JSON.stringify(await theirs()));
  });

  await runner.check('no errors on the page', async () => { must(!errors.length, errors.join(' | ')); });
  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
