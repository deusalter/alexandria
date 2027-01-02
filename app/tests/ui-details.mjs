#!/usr/bin/env node
// A book's details behind "Edit details": every field keeps itself, can be undone, and is never lost on the way out.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';
import { yearOf } from '../ui/js/years.js';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
await runner.check('a year is understood as you write it', () => {
  for (const [said, year] of [['1867', 1867], ['c. 370 BC', -370], ['370 B.C.E.', -370], ['90 AD', 90], ['19th century', 1801], ['4th century BC', -400], ['1605–1615', 1605], ['before 1599', 1599], ['', null], ['unknown', null], ['44 bc', -44], ['-370', -370], ['1867-1870', 1867]]) assert.deepEqual(yearOf(said), { year, yearLabel: said });
});

const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
const { work } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const meta = async () => JSON.parse(await fs.readFile(path.join(srv.archiveDir, 'books', work.id, 'meta.json'), 'utf8'));
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
page.setDefaultTimeout(8000); page.on('pageerror', (e) => pageErrors.push(e.message));
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`); };
const openEdit = async () => { await page.getByRole('button', { name: 'Edit details' }).click(); await page.waitForSelector('#det-title'); };
const said = (id) => page.locator(`.det-row:has(#det-${id}) .det-said`).innerText();
const kept = (key, want, msg) => waitForCondition(async () => JSON.stringify((await meta())[key]) === JSON.stringify(want), msg || `${key} was not kept`);

try {
  await runner.check('leaving before the book page arrives keeps its editor and keys off the shelf', async () => {
    await open('library');
    await page.waitForSelector('.shelf [role=option]');
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const url = '**/ui/js/places/details.js';
    await page.route(url, async route => { await held; await route.continue(); });
    try {
      const requested = page.waitForRequest(url);
      await page.evaluate(id => window.AX.go('#library/' + id + '/details?edit=1'), work.id);
      await requested;
      assert.ok(await page.locator('.shelf [role=option]').first().isVisible(), 'the shelf disappeared before the book was ready');
      await page.evaluate(() => window.AX.go('#library'));
      release();
      await page.evaluate(async () => { await import('/ui/js/places/details.js'); await new Promise(requestAnimationFrame); });
      assert.equal(await page.locator('.book-sheet, .det-sheet').count(), 0);
      await page.keyboard.press('e');
      await page.waitForSelector('.bs-title');
      assert.equal(await page.locator('.det-sheet:visible').count(), 0);
    } finally { release(); await page.unroute(url); }
  });
  await runner.check('a direct visit draws the book on the first frame of its page', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await authenticateContext(p.context(), srv);
      await p.addInitScript(() => {
        window.requestIdleCallback = () => 0;
        const first = () => {
          if (!document.querySelector('.book-sheet')) return requestAnimationFrame(first);
          const canvas = document.querySelector('.bs-canvas');
          window.firstBook = Boolean(document.querySelector('link[data-lazy="css/details.css"]')?.sheet?.cssRules.length &&
            canvas?.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v));
        };
        requestAnimationFrame(first);
      });
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${work.id}/details`);
      await p.waitForFunction(() => window.firstBook !== undefined);
      assert.equal(await p.evaluate(() => window.firstBook), true, 'the drawing arrived after the page');
    } finally { await p.close(); }
  });
  await runner.check('E opens the book page, Edit details opens the form, and Esc closes each in turn back to the same book', async () => {
    await open('library'); await page.waitForSelector('.shelf [role=option]');
    await page.keyboard.press('e'); await page.waitForSelector('.page.book-sheet .bs-title');
    ok(await page.locator('.bs-title').innerText() === work.title, 'not its title');
    await openEdit();
    ok(await page.locator('#det-title').inputValue() === work.title, 'not its title in form');
    await page.keyboard.press('Escape'); await page.locator('.det-sheet').waitFor({ state: 'hidden' });
    ok(await page.locator('.bs-title').isVisible(), 'book page closed with edit sheet');
    await page.keyboard.press('Escape'); await page.waitForSelector('.lib-flap:not([hidden]) .lib-title');
    ok(await page.locator('.lib-title').innerText() === work.title, 'not the same book');
    await page.locator('.lib-flap a.lib-about').click(); await page.waitForSelector('.page.book-sheet .bs-title');
    await openEdit();
  });
  await runner.check('a title keeps itself, shows on the book page at once, and Undo puts the old one back', async () => {
    await page.fill('#det-title', 'Northern Soundings and Depths'); await kept('title', 'Northern Soundings and Depths');
    await waitForCondition(async () => await page.locator('.bs-title').innerText() === 'Northern Soundings and Depths' && /Saved/.test(await said('title')), 'the page does not show it');
    await page.locator('.det-row:has(#det-title)').getByRole('button', { name: 'Undo' }).click(); await kept('title', work.title); ok(await page.inputValue('#det-title') === work.title, 'the field was not put back');
  });
  await runner.check('an emptied title comes back, and nothing is written', async () => {
    await page.fill('#det-title', ''); await page.press('#det-title', 'Tab'); ok(await page.inputValue('#det-title') === work.title, 'left empty'); ok((await meta()).title === work.title, 'written empty');
  });
  await runner.check('year, collections, reading and cloth are written as the archive keeps them', async () => {
    await page.fill('#det-year', 'c. 370 BC'); await page.press('#det-year', 'Enter'); await kept('year', -370); ok((await meta()).yearLabel === 'c. 370 BC', 'not your words');
    await page.fill('#det-collections', 'Sea, , Cold places'); await page.press('#det-collections', 'Tab'); await kept('collections', ['Sea', 'Cold places']);
    await page.getByRole('radio', { name: 'Read', exact: true }).click(); await kept('status', 'read'); await page.getByRole('radio', { name: 'Forest' }).click(); await kept('spineColor', '#2f4f3a');
    ok(await page.getByRole('radio', { name: 'Forest' }).getAttribute('aria-checked') === 'true', 'the cloth is not marked');
  });
  await runner.check('a picture of your own goes on the cover, another takes its place, and cloth covers it again', async () => {
    const paint = async (colour, w, h) => Buffer.from(await page.evaluate(([c, w, h]) => { const e = document.createElement('canvas'); Object.assign(e, { width: w, height: h }); const x = e.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h); return e.toDataURL('image/png').split(',')[1]; }, [colour, w, h]), 'base64');
    const shown = () => page.evaluate(() => { const i = document.querySelector('.det-body .shelf img'); return i && i.complete ? [i.naturalWidth, i.naturalHeight].join('×') : ''; });
    await page.getByRole('button', { name: 'Choose a picture' }).waitFor(); await page.locator('.det-cover input').setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: await paint('#205070', 200, 300) });
    await waitForCondition(async () => await shown() === '200×300', 'it is not on the book'); await kept('binding', 'picture'); ok((await meta()).cover.width === 200, 'it is not kept');
    await page.locator('.det-cover input').setInputFiles({ name: 'other.png', mimeType: 'image/png', buffer: await paint('#702020', 210, 300) }); await waitForCondition(async () => await shown() === '210×300', 'the first is still there');
    ok(await page.getByRole('radio', { name: 'Forest' }).getAttribute('aria-checked') === 'true', 'the chosen cloth did not stay marked when a new picture was added');
    await page.getByRole('radio', { name: 'As it came' }).click();
    await waitForCondition(async () => !(await meta()).spineColorEdited, 'As it came did not clear chosen spine colour');
    ok(await page.getByRole('radio', { name: 'As it came' }).getAttribute('aria-checked') === 'true', 'As it came is not marked');
    await page.locator('.det-cover input').setInputFiles({ name: 'third.png', mimeType: 'image/png', buffer: await paint('#702020', 220, 300) }); await waitForCondition(async () => await shown() === '220×300', 'one of the same colour does not take its place');
    ok(await page.getByRole('radio', { name: 'As it came' }).getAttribute('aria-checked') === 'true', 'the spine’s new colour is not marked after returning to As it came');
    await page.locator('.det-cover input').setInputFiles({ name: 'fourth.png', mimeType: 'image/png', buffer: Buffer.concat([await paint('#702020', 220, 300), Buffer.from('another')]) }); const at = () => page.evaluate(async () => { const { A, coverOf, refresh } = await import('/ui/js/archive.js'); await refresh(); return coverOf(A.works[0]); });
    await waitForCondition(async () => (await fs.readdir(path.join(srv.archiveDir, 'trash', 'covers'))).length === 3, 'not kept'); ok(/cover\?\d{10}/.test(await at()), 'once the books are read again, the earlier one is shown from memory');
    await page.locator('.det-cover').getByRole('radio', { name: 'Cloth' }).click(); await kept('binding', 'cloth'); await waitForCondition(async () => !await page.locator('.det-body .shelf img').count(), 'the picture is still seen'); ok((await meta()).cover, 'and the picture is gone');
    await page.locator('.det-cover').getByRole('radio', { name: 'Picture' }).click(); await kept('binding', 'picture'); let go; const held = new Promise((r) => { go = r; }), late = async (r) => { await held; await r.continue(); }; await page.route('**/api/works/*/cover', late);
    await page.locator('.det-cover input').setInputFiles({ name: 'late.png', mimeType: 'image/png', buffer: await paint('#207050', 230, 300) }); await page.locator('.det-cover').getByRole('radio', { name: 'Cloth' }).click(); await kept('binding', 'cloth');
    const there = page.waitForResponse((r) => r.request().method() === 'PUT'); go(); await there; await page.waitForFunction(() => ![...document.querySelectorAll('.det-cover button.word')].some((b) => b.disabled)); ok((await meta()).binding === 'cloth' && (await meta()).cover.width === 230, 'a picture that came late takes the cloth away'); await page.unroute('**/api/works/*/cover', late);
    await page.locator('.det-cover input').setInputFiles({ name: 'words.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') }); await waitForCondition(async () => /image/.test(await page.locator('#toast').innerText()), 'it does not say why');
  });
  await runner.check('a note typed the moment before you close is kept, line by line', async () => {
    await page.click('#det-note'); await page.keyboard.type('Cold, clear.'); await page.keyboard.press('Enter'); await page.keyboard.type('  Read again in winter.');
    await page.getByRole('button', { name: 'Done' }).click(); await kept('note', 'Cold, clear.\n  Read again in winter.');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => /Read again in winter/.test(await page.locator('.lib-said').innerText()), 'the Library does not show it'); ok(await page.locator('.lib-lead').isVisible(), 'not in the Library');
  });
  await runner.check('and one typed the moment before the window goes', async () => {
    await open(`library/${work.id}/details`); await openEdit(); await page.click('#det-note'); await page.keyboard.press('Control+End'); await page.keyboard.type(' Yes.'); await page.goto('about:blank'); await kept('note', 'Cold, clear.\n  Read again in winter. Yes.');
  });
  await runner.check('when it cannot be written it says so, keeps your words, and tries again', async () => {
    await open(`library/${work.id}/details`); await openEdit(); let refuse = true; await page.route('**/api/works/*', (r) => (refuse && r.request().method() === 'PATCH' ? r.fulfill({ status: 507, json: { error: 'There is no room left on this disk.' } }) : r.continue()));
    await page.fill('#det-tags', 'fog'); await page.press('#det-tags', 'Tab'); await waitForCondition(async () => /Not saved/.test(await said('tags')), 'it does not say so'); ok(await page.inputValue('#det-tags') === 'fog', 'your words are gone');
    refuse = false; await page.locator('.det-row:has(#det-tags)').getByRole('button', { name: 'Try again' }).click(); await kept('tags', ['fog']);
  });
  await runner.check('a long title is shown whole, on as many lines as it needs, and is one line when kept', async () => {
    const long = 'Northern Soundings, being an Account of the Depths, Shoals and Weather met with between the Cape and the Ice, set down by the Mate';
    await page.fill('#det-title', long.replace('Shoals ', 'Shoals\n')); await page.press('#det-title', 'Enter'); await kept('title', long); ok(await page.inputValue('#det-title') === long, 'the line break is still in the field');
    ok(await page.$eval('#det-title', (e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth), 'some of it is cut off'); await page.fill('#det-title', work.title); await page.press('#det-title', 'Tab'); await kept('title', work.title);
  });
  await runner.check('a file that names no author shows none', async () => {
    const { author } = await meta(); const put = (to) => fetch(`${srv.baseUrl}/api/works/${work.id}`, { method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ author: to }) });
    ok((await put('Unknown')).ok, 'refused'); await open(`library/${work.id}`); await page.waitForSelector('.lib-title'); ok(!/Unknown/i.test(await page.locator('#main').innerText()), 'the Library calls somebody Unknown');
    await open(`library/${work.id}/details`); await openEdit(); ok(await page.inputValue('#det-author') === '', 'so do the details'); await put(author);
  });
  await runner.check('Done keeps what you typed and the primary button opens Reader', async () => {
    await page.click('#det-edition'); await page.keyboard.type('Second');
    await page.getByRole('button', { name: 'Done' }).click();
    await kept('edition', 'Second');
    await page.locator('.bs-head .primary').click();
    await waitForCondition(() => page.url().includes('#reader'), 'the press was lost');
    await open(`library/${work.id}/details`);
  });
  await runner.check('Esc closes what lies over the book page first, and Skip goes to the primary action', async () => {
    await page.locator('.bs-head .primary').waitFor();
    await page.locator('#skip').focus(); await page.keyboard.press('Enter'); ok(await page.evaluate(() => document.activeElement.matches('.bs-head .primary')), 'not the primary button');
    await page.keyboard.press('h'); await page.locator('#hand').waitFor(); await page.keyboard.press('Escape'); await page.locator('#hand').waitFor({ state: 'hidden' }); ok(await page.locator('.bs-title').isVisible(), 'the book page closed too');
  });
  await runner.check('what is not kept yet is kept before Remove, or nothing is removed', async () => {
    await openEdit();
    let refuse = true; await page.route('**/api/works/*', (r) => (refuse && r.request().method() === 'PATCH' ? r.fulfill({ status: 507, json: { error: 'There is no room left on this disk.' } }) : r.fallback()));
    await page.fill('#det-language', 'fr'); await page.getByRole('button', { name: 'Remove' }).click(); await waitForCondition(async () => /Not saved/.test(await said('language')), 'it does not say so');
    await waitForCondition(() => page.getByRole('button', { name: 'Remove' }).isEnabled(), 'it cannot be tried again'); ok((await meta()).title === work.title, 'it was removed'); ok(await page.inputValue('#det-language') === 'fr', 'your words are gone'); refuse = false;
  });
  await runner.check('where a theme draws books in a grid, the one beside its details changes with them', async () => {
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=glossa&light=day&nohint#library/${work.id}/details?edit=1`); await page.fill('#det-short', 'Soundings, North'); await page.press('#det-short', 'Enter');
    await waitForCondition(async () => /Soundings,\s+North/.test(await page.locator('.det-body .shelf').innerText()), 'it keeps the old title'); await kept('short', 'Soundings, North'); await page.fill('#det-short', work.short || ''); await page.press('#det-short', 'Enter'); await kept('short', work.short || '');
  });
  await runner.check('a book whose picture has gone from the disk shows its title', async () => {
    const at = path.join(srv.archiveDir, 'books', work.id, (await meta()).cover.file), put = (binding) => fetch(`${srv.baseUrl}/api/works/${work.id}`, { method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ binding }) });
    ok((await put('picture')).ok, 'refused'); await fs.rename(at, at + '.gone');
    for (const theme of ['mordant', 'engine']) { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#library`); await page.locator(theme === 'mordant' ? '.m-title' : '.st-title').waitFor(); ok(!await page.locator('.shelf img').count(), 'an empty picture stands there'); }
    await fs.rename(at + '.gone', at); await put('cloth'); await open(`library/${work.id}/details`); await openEdit();
  });
  await runner.check('Remove takes it off the shelf, and Undo puts it back', async () => {
    await page.getByRole('button', { name: 'Remove' }).click(); await page.waitForSelector('.lib-start'); ok(!(await fs.readdir(path.join(srv.archiveDir, 'books'))).length, 'it is still in books');
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click(); await waitForCondition(async () => (await page.locator('.shelf [role=option]').count()) === 1, 'it did not come back'); ok((await meta()).note.endsWith('Yes.') && (await meta()).language === 'fr', 'without its note, or what you wrote last');
  });
  await runner.check('what was removed can be put back from Settings later', async () => {
    await open(`library/${work.id}/details`); await openEdit(); await page.getByRole('button', { name: 'Remove' }).click(); await page.waitForSelector('.lib-start'); await open('settings/archive'); const holds = () => page.locator('.set-line').filter({ hasText: 'Holds' }).innerText(); await waitForCondition(async () => /Nothing yet|manuscript|note/.test(await holds()) && !/book/.test(await holds()), 'it still counts it');
    await page.getByRole('button', { name: 'Put back' }).click(); await waitForCondition(async () => !(await page.getByRole('button', { name: 'Put back' }).count()), 'it is still listed'); await waitForCondition(async () => /1 book/.test(await holds()), 'it is not counted again'); ok((await meta()).title === work.title, 'it is not back');
  });
  await runner.check('with one book removed you are at the next on the shelf, and Put back in Settings leaves the keyboard there', async () => {
    for (const title of ['Alpha', 'Beta', 'Gamma']) await importEpubApi(srv.baseUrl, createSampleEpub({ title }), title + '.epub');
    const hand = (title) => page.waitForFunction((t) => document.querySelector('.lib-title')?.innerText === t && !document.querySelector('.page.details'), title).catch(async () => { throw new Error(`not at ${title} but at ${await page.locator('.lib-title').innerText().catch(() => 'none')}`); });
    await open('library'); await page.waitForSelector('.shelf [role=option]'); await page.locator('.shelf').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.lib-flap:not([hidden])'); await page.keyboard.press('End'); await page.keyboard.press('ArrowLeft'); await hand('Beta');
    for (const next of ['Gamma', 'Alpha']) { await page.waitForTimeout(750); await page.keyboard.press('e'); await page.waitForSelector('.page.book-sheet'); await openEdit(); await page.getByRole('button', { name: 'Remove' }).click(); await page.waitForFunction(() => !document.querySelector('.page.book-sheet') && Boolean(document.querySelector('.page.library .lib-body .shelf [role=option]'))); await page.locator('.page.library .lib-body .shelf').focus(); await page.keyboard.press('Enter'); await hand(next); }
    await open('settings/archive'); const back = page.getByRole('button', { name: 'Put back' }), on = () => page.evaluate(() => document.activeElement.innerText); await back.first().waitFor(); ok(await back.count() === 2, 'not both are listed');
    await back.first().press('Enter'); await waitForCondition(async () => await back.count() === 1, 'it is still listed'); ok(await on() === 'Put back', 'the keyboard is at ' + (await on()).slice(0, 40)); await back.press('Enter'); await waitForCondition(async () => await back.count() === 0, 'the other is still listed'); ok(await on() === 'Archive', 'with none left it is at ' + (await on()).slice(0, 40));
  });
  await runner.check('cloth swatches are at least 24px, choices wrap inside details at 150% scale, and Legenda author stays clear of title', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(`library/${work.id}/details`);
    await openEdit();
    await page.waitForSelector('.det-cloth button');
    const swatchMin = await page.$$eval('.det-cloth button', (els) => Math.min(...els.map((e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height))));
    ok(swatchMin >= 23.5, `cloth swatch smaller than 24px (${swatchMin})`);
    await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; window.dispatchEvent(new Event('resize')); });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const overflow = await page.evaluate(() => {
      const box = document.querySelector('.det-fields').getBoundingClientRect();
      return [...document.querySelectorAll('.det-row .choice button')].filter((b) => b.getBoundingClientRect().right > box.right + 1.5).map((b) => b.textContent.trim());
    });
    ok(!overflow.length, `choice button overflowed details box at 150%: ${overflow.join(', ')}`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=legenda&light=night&nohint#library/${work.id}`);
    await page.waitForSelector('.lib-flap .lib-by');
    await page.evaluate(() => document.fonts.ready);
    const gap = await page.evaluate(() => {
      const who = document.querySelector('.lib-flap .lib-by');
      const det = document.querySelector('.lib-flap .lib-title');
      const rng = document.createRange();
      rng.selectNodeContents(who); const wr = rng.getBoundingClientRect();
      rng.selectNodeContents(det); const dr = rng.getBoundingClientRect();
      return dr.top - wr.bottom;
    });
    ok(gap >= -1, `Legenda author overlapped book title (${Math.round(gap)}px)`);
  });
  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
