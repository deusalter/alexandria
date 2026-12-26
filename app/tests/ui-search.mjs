#!/usr/bin/env node
// Search (docs/design/frame.md): what is found, by name and by the words inside, that every hit can be reached and
// seen in its place, and that Enter opens exactly it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, dressAll, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';
import { fold, holds, marked, termsOf } from '../ui/js/match.js';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
const post = (path, body) => fetch(srv.baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then((r) => r.json());
const book = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Café Émigré', author: 'Zoë Müller', chapters: [{ title: 'One', body: ['The word anchorage is here once.', ...Array.from({ length: 150 }, (_, i) => `Paragraph ${i} speaks of a lantern on the quay, and says nothing more than that.`)] }, { title: 'Two', body: ['“Don’t,” she said, “touch the naïve heart.”'] }, { title: 'Four', body: ['The brigantine came in.', `${'Snow lay on the wall and nobody swept it. '.repeat(60)}There the brigantine lay. ${'Wind came over the wall, and nobody minded it. '.repeat(60)}`, 'It was the same brigantine.'] }, { title: 'Three', body: [`${'Grass grew along the wall and nobody cut it. '.repeat(60)}Then the peregrination began at noon. ${'Rain fell on the wall, and nobody minded it. '.repeat(60)}`, 'It is the same peregrination as before.'] }] }), 'cafe.epub');
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Lamps', author: 'Ada Wick', chapters: Array.from({ length: 230 }, (_, i) => ({ title: i === 220 ? 'The Lamps Go Out' : `Light ${i + 1}`, body: [`Lamp ${i + 1} is a lantern above the quay.`] })) }), 'lamps.epub');
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'World Scripts', author: 'N. Polyglot', chapters: [{ title: 'Four Scripts', body: ['Мой край родной и майский ветер.', '한국어 도서관과 바다.', '日本語の図書館とがっこうの本。', 'Ο λόγος και ἀλήθεια.'] }, { title: 'No Spaces', body: [`天体観測のはなし。${'お'.repeat(420)}`, `2. ${'う'.repeat(90)}天体観測${'え'.repeat(300)}`, `3. ${'か'.repeat(90)}天体観測${'き'.repeat(300)}`] }] }), 'scripts.epub');
await post('/api/annotations', { textId: book.texts[0], block: `${book.texts[0]}:1`, start: 22, end: 41, quote: 'mark cut into stone', kind: 'note', note: 'A datum for the whole coast.' });
await post('/api/memory', { title: 'Morning on the pier', body: 'Calm. The harbourmaster spoke of lanterns again.' });
await post('/api/manuscripts', { title: 'Field Notes on Ice', kind: 'essay' });

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
page.on('pageerror', (e) => pageErrors.push(e.message));
const rows = () => page.locator('#finder .fi-hit').evaluateAll((all) => all.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
const type = async (text) => { if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(text); if (text.trim().length === 1) await page.waitForTimeout(100); /* one letter waits for a second; anything longer is busy at once */ await page.waitForSelector('.fi-list[aria-busy=false]'); return rows(); };
const seen = () => page.locator('.fi-see').innerText();
/** What was found: not the row that offers a note of that name when nothing was. */
const found = async (text) => { const got = await type(text); return await page.locator('.fi-none').count() ? [] : got; };

try {
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
  await dressAll(page); // some checks below put the page in other themes by hand, and count the themes whose sheets are on it

  await runner.check('a book, a person, a chapter, a place and a command are found by name', async () => {
    for (const [q, want] of [['soundings', /^The Northern Soundings/], ['fenwick', /^The Northern Soundings Clara Fenwick/], ['white paper', /White Paper/], ['disc', /^Discoveries 5/], ['next th', /^Next theme T/], ['field', /^Field Notes on Ice/]]) { const r = await type(q); ok(want.test(r[0]), `${q}: ${r[0]}`); }
  });
  await runner.check('how far you are in a book is asked when it is shown and opened, also when you came to its end after the list was made', async () => {
    const id = book.work.id, be = (far) => page.evaluate(async ([w, t, far]) => { const { store } = await import('/ui/js/store.js'); store.set('last.' + w, far === null ? undefined : t); store.set('place.' + w, far === null ? undefined : { textId: t, block: null, at: 0, book: far, ...(far === 1 && { end: true }) }); }, [id, book.texts[0], far]);
    const says = async () => { await type('fenwick'); await type('northern soundings'); return (await page.locator('.fi-go .primary').innerText()).split(',')[0]; };
    const out = [await says()]; for (const x of [.4, .98, 1, .5, null]) { await be(x); out.push(await says()); } ok(out.join() === 'Read,Continue,Continue,Read again,Continue,Read', out.join());
  });
  await runner.check('accents, capitals and curly quotes do not matter, and what matched is marked as it stands', async () => {
    ok(/Café Émigré/.test((await type('CAFE emigre'))[0]), 'the title'); ok((await type("don't")).some((r) => r.includes('Don’t')), 'the quote'); ok(/naïve/.test((await type('naive'))[0]), 'the diaeresis');
    ok((await page.locator('.fi-hit mark').first().innerText()) === 'naïve', 'marked otherwise');
  });
  await runner.check('your notes, entries and the words in books are found, each saying whose they are', async () => {
    ok(/A datum for the whole coast\. Your note, The Northern Soundings/.test((await type('datum'))[0]), (await rows())[0]); ok((await seen()).includes('mark cut into stone'), 'the words it is about are missing');
    ok(/harbourmaster spoke.*Morning on the pier/.test((await type('harbourmaster'))[0]), (await rows())[0]);
  });
  await runner.check('a note in your folders is found by its name and its words, is read beside, and Enter opens it', async () => {
    await post('/api/notes/file', { path: 'Coast/Spring tides.md', content: 'See [[Neaps]].\n\nThe perigee pulls the water up the slip.\n' });
    ok(/^Spring tides Coast/.test((await type('spring tid')).find((r) => /Spring/.test(r)) || ''), (await rows()).join(' / '));
    ok(/perigee pulls.*Spring tides, Coast/.test((await type('perigee'))[0]), (await rows())[0]); await waitForCondition(async () => /up the slip/.test(await seen()), 'it is not shown');
    const { hits } = await (await fetch(srv.baseUrl + '/api/search?q=perigee', { headers: srv.headers })).json();
    await page.locator('#finder input').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.ns'); ok(await page.evaluate(() => location.hash) === '#human-memory/n/Coast/Spring%20tides.md' && hits[0].open === '#human-memory/n/Coast/Spring%20tides.md', hits[0].open);
  });
  await runner.check('what was found in a folded callout of a note is not hidden in it, and a formula is set', async () => {
    await post('/api/notes/file', { path: 'Coast/Logbook.md', content: '> [!note]- Storm\n> The barograph fell all night.\n\n> [!note]- Calm\n> Nothing to tell.\n\nThe height is $h = 2^3$ there.\n' });
    await type('barograph'); await page.waitForSelector('.fi-note mark'); ok(await page.locator('.fi-note .md-call-body mark').isVisible(), 'the word is folded away'); ok(!await page.locator('.fi-note').getByText('Nothing to tell.').isVisible(), 'the other stays folded'); await page.waitForSelector('.fi-note .md-math math');
    await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await runner.check('a drawing in a note can be read on the ground it stands on, in the theme you are in; only what was found is unfolded', async () => {
    await post('/api/notes/file', { path: 'Coast/Gate.md', content: 'The sluicegate, drawn:\n\n```mermaid\nflowchart LR\n  A[Sluicegate] --> B[Basin]\n```\n\n> [!question]- Answer\n> It is ==the tide== of course.\n\n> [!note]- Weight\n> Here $gravitas = 9$ stands.\n' });
    const colours = () => page.evaluate(() => { const r = document.querySelector('.fi-note svg .node rect'); return r && [getComputedStyle(r).fill, getComputedStyle(document.querySelector('.fi-see')).backgroundColor]; }), same = (why) => waitForCondition(async () => { const c = await colours(); return c && c[0] === c[1]; }, why, 15000);
    await type('sluicegate'); await same('a box stands on another ground than the note'); await waitForCondition(async () => await page.locator('.fi-note .md-call.is-folded').count() === 2, 'what was not found was unfolded'); // the note is read again when the archive says it has changed, and is away for a moment
    await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); const theme = await page.evaluate(() => { const d = document.documentElement.dataset, was = d.theme; d.theme = 'zwischenraum'; return was; });
    await page.keyboard.press('Control+k'); await same('it is still drawn for the theme before'); await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await type('gravitas'); await page.waitForSelector('.fi-note .md-call:not(.is-folded) .md-math math'); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await runner.check('a note is read beside the list also when the books answer while it is still being read', async () => {
    const late = (ms) => async (r) => { await new Promise((s) => setTimeout(s, ms)); await r.continue().catch(() => {}); }, books = late(250), file = late(500);
    await page.route('**/api/search?*', books); await page.route('**/api/notes/file?*', file);
    try { await type('here gravitas'); await page.waitForSelector('.fi-note .md-call:not(.is-folded) .md-math math', { timeout: 10000 }); }
    finally { await page.unroute('**/api/search?*', books); await page.unroute('**/api/notes/file?*', file); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); }
  });
  await runner.check('a note is found as it is now: by its new name, by words just written, and not once it is gone', async () => {
    const open = async (q) => { await page.keyboard.press('Control+k'); return type(q); }, back = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); };
    await page.click('.ns-title'); await page.keyboard.press('Control+a'); await page.keyboard.type('King tides'); await page.keyboard.press('Enter'); await page.waitForFunction(() => /King%20tides/.test(location.hash));
    let r = await open('perigee'); ok(/King tides, Coast/.test(r[0]) && !/Spring/.test(r[0]), 'its old name: ' + r[0]); ok((await found('"water the pulls"')).length === 0, 'a phrase is any words'); await back();
    await page.locator('.sheet .md-block').last().click(); await page.waitForSelector('.md-edit:focus'); await page.keyboard.press('End'); await page.keyboard.type(' Isobaric.'); await page.waitForTimeout(740); await page.keyboard.press('Escape');
    await open('isobaric'); await waitForCondition(async () => /King tides/.test((await rows())[0] || ''), 'words just written are not found'); await back();
    await page.click('.ns-head .nc-more'); await page.click('.mind-menu >> text=Move to the trash'); await page.waitForSelector('#toast >> text=Undo');
    await open('perigee'); await waitForCondition(async () => !(await rows()).some((x) => /tides/.test(x)), 'it is still found'); await back();
  });
  await runner.check('a note written elsewhere while you search comes in, and what was found stands until it does', async () => {
    await post('/api/notes/file', { path: 'Coast/Breakwater.md', content: 'Rubble and halyard.\n' });
    ok(/Breakwater/.test((await type('halyard'))[0] || ''), 'it is not found'); await page.waitForTimeout(600);
    await page.evaluate(() => { const l = document.querySelector('#finder .fi-list'); window.gone = 0; window.watching = new MutationObserver(() => { if (!l.querySelector('.fi-hit')) window.gone++; }); watching.observe(l, { childList: true }); });
    await page.route('**/api/notes/list?*', async (r) => { await new Promise((s) => setTimeout(s, 300)); await r.continue().catch(() => {}); });
    await post('/api/notes/file', { path: 'Coast/Jetty.md', content: 'A halyard on a post.\n' });
    await waitForCondition(async () => (await rows()).some((x) => /Jetty/.test(x)), 'the new one does not come');
    ok((await page.evaluate(() => { watching.disconnect(); return window.gone; })) === 0, 'the list went empty in between'); ok((await rows()).some((x) => /Breakwater/.test(x)), 'the first one went away');
    await page.unroute('**/api/notes/list?*'); await page.keyboard.press('Escape');
  });
  await runner.check('"quoted words" are a phrase; a finished word is whole; the last may still be growing', async () => {
    ok((await found('"where tide"')).length === 0 && (await type('"tide where"')).length === 1 && /^tide, where$/.test(await page.locator('.fi-hit mark').first().innerText()), 'the phrase'); ok((await type('"the tide, whe')).length === (await type('"the tide where"')).length, 'a phrase that is still growing'); ok((await type('lanter')).length > 10, 'growing');
    // Finished, it is searched whole and finds nothing: so what was meant is looked for, and said. As typed, it is nothing still.
    await type('lanter '); ok(await page.locator('.fi-instead span').textContent() === 'lantern', 'finished, and not said'); await page.locator('.fi-instead button').press('Enter'); await page.waitForSelector('.fi-list[aria-busy=false]'); ok(!await page.locator('.fi-instead').count() && !await page.locator('.fi-hit mark').count(), 'finished: ' + (await rows()).join(' / '));
  });
  await runner.check('a name with an apostrophe or a hyphen is found in books while you type it, and Caesar where Cæsar is printed', async () => {
    await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); // while you search, the page does not read the archive again
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Old Letters', author: 'Ida Rowe', chapters: [{ title: 'First', body: ['Nobody read O’Brien’s page about the whale-ship.', 'The vertebræ of Cæsar lay in the Straße.'] }, { title: 'The Death of Cæsar', body: ['He fell.'] }] }), 'old-letters.epub');
    await waitForCondition(() => page.evaluate(async () => (await import('/ui/js/archive.js')).A.works.some((w) => w.title === 'Old Letters')), 'the page does not hear of the new book', 15000);
    const said = async (q) => { await type(q); return (await page.locator('.fi-list .fi-hit mark').allInnerTexts()).join(' '); };
    await waitForCondition(async () => /O’Brien/.test(await said("O'Brien")), 'it is not found when it is whole');
    for (const [q, want] of [["O'Bri", /O’Brien/], ['O’Brie', /O’Brien/], ["read o'bri", /read O’Brien/], ['whale-sh', /whale-ship/], ['whaleship', /whale-ship/], ['vertebra', /vertebræ/], ['"vertebrae of cae', /vertebræ of Cæsar/]]) ok(want.test(await said(q)), `${q}: ${(await rows()).join(' / ')}`);
    await type('caesar'); await waitForCondition(async () => (await rows()).some((r) => /^The Death of Cæsar Old Letters$/.test(r)), 'the chapter is not found by its name');
  });
  await runner.check('nothing you type can break it', async () => { for (const q of ['"', '*', '(', '[a', '\\', '%', '   ', 'a"b"c', '“', '-', 'x'.repeat(400)]) await type(q); const none = await type('zzzz'); ok(none.length === 1 && none[0] === 'zzzz' && /Nothing found\s+New note\s+zzzz/.test(await page.locator('.fi-list').innerText()), 'nothing found is not said: ' + await page.locator('.fi-list').innerText()); ok(!pageErrors.length, pageErrors.join()); });

  await runner.check('a chapter is found by its name, and not every chapter of a book that is called so', async () => {
    ok(/^Light 77/.test((await type('light 77'))[0]), (await rows())[0]); const r = (await type('lamps')).slice(0, 2).join(' / '); ok(r === 'Lamps Ada Wick / The Lamps Go Out Lamps', r); await type('light'); ok(/Chapters 100\+/.test(await page.locator('.fi-chips').innerText()), await page.locator('.fi-chips').innerText());
  });
  await runner.check('a name in Arabic or Hebrew stands before its date, and the date in its order', async () => {
    for (const [title, word] of [['صباح على الرصيف', 'mizzenmast'], ['בוקר על הרציף', 'foresail'], ['Pier صباح', 'jibsheet']]) {
      await post('/api/memory', { title, body: `The ${word} came down.` }); await page.evaluate(async () => { const { refresh } = await import('/ui/js/archive.js'); await refresh(); });
      ok((await type(word))[0]?.includes(title), 'it is not found: ' + (await rows())[0]);
      const order = await page.locator('.fi-hit .fi-under').first().evaluate((el) => { const n = el.firstChild, all = [...n.data.matchAll(/[\p{Script=Arabic}\p{Script=Hebrew} ]*[\p{Script=Arabic}\p{Script=Hebrew}]|[\p{Script=Latin}\d]+/gu)]; return all.map((m) => { const at = document.createRange(); at.setStart(n, m.index); at.setEnd(n, m.index + m[0].length); return [m[0], Math.round(at.getBoundingClientRect().left)]; }); });
      ok(order.length > 3 && order.every((x, i) => !i || x[1] > order[i - 1][1]), title + ' is out of order: ' + JSON.stringify(order));
    }
  });
  await runner.check('every passage can be reached by keys, though they come two hundred at a time, and the one in view is shown in its place', async () => {
    await type('lantern quay'); const all = () => page.locator('#finder .fi-hit').count(); ok(await all() < 100, 'all are drawn at once');
    await waitForCondition(async () => { await page.keyboard.press('PageDown'); return await page.locator('#finder [aria-selected=true]').getAttribute('data-i') === '230'; }, 'the last is not reached');
    const r = await page.evaluate(() => { const a = document.querySelector('#finder [aria-selected=true]').getBoundingClientRect(), b = document.querySelector('.fi-list').getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; }); ok(r, 'it is out of sight');
    ok(/lantern/.test(await seen()), 'it is not shown');
  });
  await runner.check('in the smallest window everything is inside it, and what was found shows in its line', async () => {
    const was = page.viewportSize(), wrong = [];
    for (const size of [{ width: 600, height: 800 }, { width: 600, height: 480 }]) {
      await page.setViewportSize(size); await type('');
      const aside = await page.evaluate(() => { const body = document.querySelector('.fi-body'); body.classList.add('alone'); return [body, body.querySelector('.fi-list')].map((e) => e.scrollWidth - e.clientWidth); }); if (Math.max(...aside) > 1) wrong.push(`before you type it runs ${aside} sideways at ${size.width}x${size.height}`);
      await type('lantern'); await type('quay'); await page.waitForSelector('.fi-line mark'); await page.waitForSelector('.fi-see .fi-text');
      wrong.push(...await page.evaluate(async (at) => {
        const html = document.documentElement, theme = html.dataset.theme, out = [], box = (e) => e.getBoundingClientRect();
        for (const t of [...document.querySelectorAll('link[href*="themes/"]')].map((l) => /themes\/([\w-]+)\/theme\.css/.exec(l.getAttribute('href'))?.[1]).filter(Boolean)) {
          html.dataset.theme = t; await document.fonts.ready; await new Promise((r) => requestAnimationFrame(r)); const see = document.querySelector('.fi-see'), edge = box([...document.querySelectorAll('.fi-field .word:not([hidden])')].at(-1)).right; see.querySelector('.fi-title').textContent = 'Correspondences';
          for (const e of document.querySelectorAll('.fi-field, .fi-field .word:not([hidden]), .fi-chips [role=radio], .fi-body > *')) if (box(e).right > innerWidth) out.push(`${t} ${at}: ${e.className} ${e.textContent.slice(0, 12)} ends at ${Math.round(box(e).right)}`);
          for (const e of see.querySelectorAll('.fi-go button')) if (box(e).right > edge + 1) out.push(`${t} ${at}: ${e.textContent} ends at ${Math.round(box(e).right)}, past ${Math.round(edge)}`);
          const lines = [...document.querySelectorAll('.fi-line')].slice(0, 8), hidden = lines.filter((l) => !l.querySelector('mark') || box(l.querySelector('mark')).right > box(l).right - 8); if (!lines.length || hidden.length) out.push(`${t} ${at}: ${hidden.length} of ${lines.length} lines do not show it: ${hidden[0]?.textContent}`);
          if (box(see).height < 150) out.push(`${t} ${at}: ${box(see).height} for the passage`);
        }
        html.dataset.theme = theme; return out;
      }, `${size.width}x${size.height}`));
      await type('lamps'); await page.waitForSelector('.fi-go button >> nth=1'); // a book, with a long word in its name
      wrong.push(...await page.evaluate(async (at) => {
        const html = document.documentElement, theme = html.dataset.theme, out = [], see = document.querySelector('.fi-see'), title = see.querySelector('.fi-title'), was = title.textContent; title.textContent = 'Counterrevolutionary Soundings';
        for (const t of [...document.querySelectorAll('link[href*="themes/"]')].map((l) => /themes\/([\w-]+)\/theme\.css/.exec(l.getAttribute('href'))?.[1]).filter(Boolean)) {
          html.dataset.theme = t; await document.fonts.ready; await new Promise((r) => requestAnimationFrame(r)); const end = see.getBoundingClientRect().left + see.clientLeft + see.clientWidth + .5, said = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
          for (const [what, r] of [...[...see.querySelectorAll('.fi-go button')].map((e) => [e.textContent, said(e)]), ['its name', said(title)]]) if (r.right > end) out.push(`${t} ${at}: ${what} ends at ${Math.round(r.right)}, past ${Math.round(end)}`);
        }
        html.dataset.theme = theme; title.textContent = was; return out;
      }, `${size.width}x${size.height}`));
    }
    await page.setViewportSize(was); ok(!wrong.length, wrong.join('; '));
  });
  await runner.check('the line under the chosen row is as long as the row, also when the window gets another width', async () => {
    const was = page.viewportSize(), off = () => page.evaluate(() => { const r = document.querySelector('.fi-hit[aria-selected=true] .fi-hand'), line = r?.querySelector('svg g'); return line ? Math.abs(line.getBoundingClientRect().width - r.getBoundingClientRect().width) : 1e3; });
    await type('lantern'); await waitForCondition(async () => await off() < 24, 'it is not as long as its row');
    await post('/api/notes/file', { path: 'Zephyr log.md', content: 'Wind.\n' }); await waitForCondition(async () => /^Zephyr/.test((await type('zephyr'))[0]), 'the note is not found'); await waitForCondition(() => page.evaluate(() => { const row = document.querySelector('.fi-hit[aria-selected=true]'), leaf = row?.querySelector('.fi-hand path[fill-opacity]'); return /^Zephyr/.test(row?.textContent) && leaf && leaf.getBoundingClientRect().left - row.getBoundingClientRect().left < 60; }), 'the leaves are not under a word that begins the row');
    for (const width of [900, 700, 1600]) { await page.setViewportSize({ width, height: 800 }); await waitForCondition(async () => await off() < 24, `${width} wide it is not as long as its row`); }
    await page.setViewportSize(was);
  });
  await runner.check('Enter straight after typing opens what was typed, not what was there before', async () => {
    await type('field notes'); await page.locator('#finder input').evaluate((i) => { i.value = 'cafe'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await page.waitForSelector('.page.reader'); ok(/cafe/.test(await page.evaluate(() => location.hash)), await page.evaluate(() => location.hash));
  });
  await runner.check('narrowing to one kind shows all of that kind', async () => {
    await type('lantern'); const chip = page.locator('.fi-chips [role=radio]', { hasText: 'Notes' }); await chip.click(); const r = await rows(); ok(r.length === 1 && /pier/.test(r[0]), r.join(' / '));
    await page.locator('.fi-chips [role=radio]', { hasText: 'Everything' }).click();
  });
  await runner.check('Enter opens the very paragraph', async () => {
    await type('anchorage'); await page.locator('#finder input').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.page.reader .blk'); ok(await page.locator('#finder').isHidden(), 'it stays open');
    await waitForCondition(() => page.evaluate(() => { const b = [...document.querySelectorAll('.page.reader .blk')].find((x) => /anchorage/.test(x.textContent.replaceAll('\u00AD', ''))), r = b && b.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; }), 'the paragraph is not in view');
  });
  await runner.check('under a passage stand the other places in its chapter that say it, all of them, and each opens there', async () => {
    const shown = async () => { await page.waitForSelector('.fi-places'); return page.locator('.fi-see .fi-text, .fi-place').evaluateAll((all) => all.map((p) => Number(/^Paragraph (\d+)/.exec(p.textContent)?.[1] ?? -1))); };
    await type('"says nothing more"'); const some = await shown(), before = await page.locator('.fi-see .fi-text').count(); ok(some.length > 20 && some.length < 60 && before > 1 && before < 8, `${before} and ${some.length} of them`);
    ok(some.every((n, i) => n === some[0] + i), 'they are not in their order: ' + some.join(' ')); ok(await page.locator('.fi-place').first().locator('mark').innerText() === 'says nothing more', 'what was found is not marked');
    await page.waitForSelector('.fi-see .whole-book'); await page.locator('.fi-go .primary').focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); /* past the line of the whole book */ const at = () => page.evaluate(() => Number(/^Paragraph (\d+)/.exec(document.activeElement.textContent)?.[1] ?? -1)); ok(await at() === before, 'Tab does not lead there: ' + await at());
    for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown'); ok(await at() === before + 60, 'the arrows end at ' + await at()); await page.keyboard.press('ArrowUp'); ok(await page.locator('#finder [aria-selected=true]').getAttribute('data-i') === '0', 'the list went along');
    await waitForCondition(async () => { await page.locator('.fi-see').evaluate((el) => { el.scrollTop = el.scrollHeight; }); return (await shown()).at(-1) === 149; }, 'the last place is not reached');
    await page.keyboard.press('Tab'); ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'Tab does not go round'); await page.keyboard.press('Shift+Tab'); ok(await at() === before + 59, 'the way back is lost');
    await page.keyboard.press('Enter'); await page.waitForSelector('.page.reader .blk'); ok(await page.locator('#finder').isHidden(), 'it stays open');
    await waitForCondition(() => page.evaluate((n) => { const b = [...document.querySelectorAll('.page.reader .blk')].find((x) => x.textContent.replaceAll('\u00AD', '').includes(`Paragraph ${n} speaks`)), r = b && b.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; }, before + 59), 'the paragraph is not in view');
    // A long paragraph begins shortly before the words, so that they are in view, and the other places too.
    await type('peregrination'); await page.waitForSelector('.fi-places'); const seenAt = await page.evaluate(() => { const box = document.querySelector('.fi-see').getBoundingClientRect(); return ['.fi-text mark', '.fi-place mark'].map((s) => { const r = document.querySelector('.fi-see ' + s).getBoundingClientRect(); return r.top > box.top && r.bottom < box.bottom; }); });
    ok(seenAt.every(Boolean), 'what was found is out of sight: ' + seenAt);
    const [wide, others] = await page.evaluate(() => ['.fi-text', '.fi-places'].map((s) => document.querySelector('.fi-see ' + s).getBoundingClientRect().width)); ok(Math.abs(wide - others) < 2, `the passage is ${wide} wide, the other places ${others}`); ok(/^…\u00A0Grass grew/.test(await page.locator('.fi-see .fi-text').first().innerText()), await page.locator('.fi-see .fi-text').first().innerText());
    // Whatever stands beside it, long or without a space, what was found is there and in view; and the frame of a place is inside the page.
    for (const [word, n] of [['brigantine', 3], ['天体観測', 3]]) {
      await type(word); await page.waitForSelector('.fi-places'); const all = await page.evaluate(() => { const box = document.querySelector('.fi-see').getBoundingClientRect(); return [...document.querySelectorAll('.fi-see .fi-text, .fi-place')].map((p) => [...p.querySelectorAll('mark')].map((m) => m.getBoundingClientRect()).filter((r) => r.top > box.top && r.bottom < box.bottom).length); });
      ok(all.length === n && all.every(Boolean), `${word}: ${all}`);
      if (word !== 'brigantine') { const long = await page.locator('.fi-see .fi-text, .fi-place').evaluateAll((all) => all.map((p) => p.textContent.length)); ok(long[0] < 260 && long[1] < 140 && long[2] < 140, `letters twice as wide take twice the room: ${long}`); }
      // A narrow window takes nothing from them: they end where the dots are, after a whole word.
      const size = page.viewportSize(); await page.setViewportSize({ width: 620, height: 800 }); const cut = await page.locator('.fi-place > span').evaluateAll((all) => all.filter((s) => s.scrollHeight > s.clientHeight + 1).map((s) => `${s.clientHeight} of ${s.scrollHeight}`)); await page.setViewportSize(size);
      ok(!cut.length, `${word}: a place loses its end, ${cut}`);
    }
    ok(await page.evaluate(() => { const box = document.querySelector('.fi-see'), r = document.querySelector('.fi-place').getBoundingClientRect(), b = box.getBoundingClientRect(); return r.left >= b.left && r.right <= b.left + box.clientLeft + box.clientWidth + .5; }), 'a place runs over the edge');
    const spoken = await page.evaluate(async () => { const { asSpoken } = await import('/ui/js/search.js'); return ['In 1920. The *tide* rose - and __fell__.', '1. First, 2 * 3 * 4 and snake_case_name.', '## A **bold** [word](https://a.b)', '![A quay](pictures/quay.png)', '> Said\n- once'].map(asSpoken); });
    ok(JSON.stringify(spoken) === JSON.stringify(['In 1920. The tide rose - and fell.', '1. First, 2 * 3 * 4 and snake_case_name.', 'A bold word', '', 'Said\nonce']), JSON.stringify(spoken));
    await type('anchorage'); ok(await page.locator('.fi-places').count() === 0, 'a word that stands in one place has others');
    await page.locator('#finder input').focus(); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.getElementById('finder').hidden);
  });
  await runner.check('it says what you last asked, so the next hit is one key away; the pointer can open too', async () => {
    await page.keyboard.press('Control+k'); ok(await page.locator('#finder input').inputValue() === 'anchorage', 'forgotten'); await type('morning'); await page.locator('.fi-hit').first().click(); await page.waitForFunction(() => location.hash.startsWith('#human-memory/'));
  });
  await runner.check('a day with an hour in its file is found by the date it is called', async () => {
    const file = path.join(srv.archiveDir, 'memory', 'yours', '2024-06-09.md');
    await fs.writeFile(file, '---\nid: h-2024-06-09\nkind: journal\ntitle: 9 June 2024\ndate: 2024-06-09T10:30:00\n---\n\nRain on the slates.\n');
    await waitForCondition(() => page.evaluate(async () => { const { A, refresh } = await import('/ui/js/archive.js'); await refresh(); return !!A.get('h-2024-06-09'); }));
    const got = await found('9 june 2024'); await page.keyboard.press('Escape'); await fs.rm(file);
    ok(got.length === 1 && got[0] === '9 Jun 2024', JSON.stringify(got));
  });
  await runner.check('what lies under it is out of reach, Tab stays inside, and Esc gives the focus back', async () => {
    await page.locator('#to-settings').focus(); await page.keyboard.press('Control+k'); await type('soundings');
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); ok(await page.evaluate(() => !!document.activeElement.closest('#finder')), 'Tab left Search'); }
    ok(await page.evaluate(() => document.getElementById('main').inert && document.getElementById('head').inert), 'the page under it answers');
    await page.keyboard.press('Escape'); ok(await page.evaluate(() => document.activeElement.id === 'to-settings' && !document.getElementById('main').inert), 'the focus is lost');
  });
  await runner.check('what is done where you are leaves you there, and a click on All goes on by keyboard', async () => {
    await page.locator('#to-settings').focus(); await page.keyboard.press('Control+k'); await type('day or night'); await page.keyboard.press('Enter'); ok(await page.evaluate(() => document.activeElement.id) === 'to-settings', 'the focus is lost'); await page.keyboard.press('d');
    await page.goto(page.url().replace(/#.*/, '#library')); await page.waitForSelector('.shelf [aria-selected=true]'); await page.locator('.shelf').focus(); await page.keyboard.press('Control+k'); await type('day or night'); await page.keyboard.press('Enter'); await waitForCondition(() => page.evaluate(() => document.activeElement.matches('.shelf')), 'the shelf is drawn again, and the focus is not on it'); const lit = () => page.evaluate(() => document.documentElement.dataset.light), was = await lit(); await page.waitForTimeout(750); await page.keyboard.press('d'); await waitForCondition(async () => await lit() !== was, 'D does nothing'); ok(await page.evaluate(() => document.activeElement.matches('.shelf')), 'D takes the focus away');
    await page.keyboard.press('Control+k'); await type('light'); const all = page.locator('.fi-hit.more').first(); await all.click(); ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'the keyboard is outside Search'); await page.keyboard.press('Escape');
  });
  await runner.check('the list stays where it is when more passages come', async () => {
    await type('lantern above'); const list = page.locator('.fi-list'); let at = 0;
    for (const end = Date.now() + 15000; Date.now() < end && await page.locator('.fi-hit').count() < 230;) { const now = await list.evaluate((e) => { const was = e.scrollTop; e.scrollTop = e.scrollHeight; return was; }); ok(now >= at - 2, `it jumped from ${at} to ${now}`); at = await list.evaluate((e) => e.scrollTop); await page.waitForTimeout(60); }
    ok(await page.locator('.fi-hit').count() >= 230, 'not all of them came: ' + await page.locator('.fi-hit').count()); await page.keyboard.press('Escape');
  });
  await runner.check('the one you had moved to stays the one, and the list stands still, when something else in the archive changes', async () => {
    await type('lantern quay'); for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowDown'); const where = () => page.evaluate(() => { const on = document.querySelector('.fi-hit[aria-selected=true]'), l = document.querySelector('.fi-list'); return [on?.textContent, l.scrollTop, l.querySelectorAll('.fi-hit').length > 45]; }), was = await where(); ok(was[1] > 0 && was[2], 'it is at the top: ' + was);
    const seen = await page.evaluate(async () => { const all = [], l = document.querySelector('.fi-list'), o = new MutationObserver(() => all.push([document.querySelector('.fi-hit[aria-selected=true]')?.textContent, l.scrollTop])); o.observe(l, { childList: true }); (await import('/ui/js/bus.js')).emit('archive:changed'); await new Promise((r) => setTimeout(r, 30)); while (l.getAttribute('aria-busy') !== 'false') await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 30)); o.disconnect(); return all; });
    ok(JSON.stringify(await where()) === JSON.stringify(was), JSON.stringify([was, await where()])); ok(seen.length && seen.every(([on, top]) => on === was[0] && top === was[1]), 'it moved on the way: ' + JSON.stringify(seen)); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await runner.check('what was found shows in its line however wide its letters are, and when the window is made narrower', async () => {
    const was = page.viewportSize(), hidden = () => page.evaluate(() => [...document.querySelectorAll('.fi-line')].filter((l) => { const m = l.querySelector('mark'); return !m || m.getBoundingClientRect().right > l.getBoundingClientRect().right - 8; }).map((l) => l.textContent.slice(0, 40)));
    for (const [name, content] of [['Capitals', 'MOWN WHEAT AND WARM WEATHER WHEN WE WENT HOME, farolim behind us.'], ['Harbour', '港の灯台は夜ごとに海を照らし船は静かに入ってくる朝の霧の中へ出て farolim を見た。'], ['Shore', 'We went down to the shore in the evening and stood a while at the farolim.']]) await post('/api/notes/file', { path: `Coast/${name}.md`, content: content + '\n' });
    await page.setViewportSize({ width: 600, height: 800 }); await type('farolim'); await page.waitForSelector('.fi-line mark'); ok(await page.locator('.fi-line').count() === 3, 'not all three are found'); ok(!(await hidden()).length, 'at 600: ' + await hidden()); ok(await page.evaluate(() => [...document.querySelectorAll('.fi-line')].filter((l) => /^…/.test(l.textContent)).every((l) => { const r = document.createRange(); r.selectNodeContents(l); return r.getBoundingClientRect().width > l.clientWidth * .6; })), 'a line that begins later leaves its room empty');
    await page.setViewportSize({ width: 1280, height: 800 }); await type('quay'); await type('farolim'); await page.waitForSelector('.fi-line mark'); const long = await page.locator('.fi-line').allInnerTexts(); ok(!(await hidden()).length, 'at 1280: ' + await hidden());
    await page.setViewportSize({ width: 600, height: 480 }); await waitForCondition(async () => !(await hidden()).length, 'made narrower, a line hides it'); await page.setViewportSize({ width: 1280, height: 800 }); await waitForCondition(async () => String(await page.locator('.fi-line').allInnerTexts()) === String(long), 'made wide again, the lines are not what they were');
    await page.evaluate(() => { const list = document.querySelector('.fi-list'); list.style.width = '260px'; list.dispatchEvent(new Event('scroll')); }); await waitForCondition(async () => !(await hidden()).length, 'scrolled as it was made narrower, a line hides it'); await page.evaluate(() => { document.querySelector('.fi-list').style.width = ''; });
    const right = ['رأينا في الصباح الباكر المنارة', 'اقتربت السفينة من الميناء القديم ورأينا المنارة']; for (const [i, said] of right.entries()) await post('/api/notes/file', { path: `Coast/Port ${i}.md`, content: said + '\n' });
    await type('المنارة'); await page.waitForSelector('.fi-line[dir=rtl] mark'); const all = (await page.locator('.fi-line').allInnerTexts()).sort(); ok(String(all) === String([...right].sort()), 'a line that runs from the right and has room is cut: ' + all);
    await page.setViewportSize(was); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await runner.check('what you read beside the list stands still while the archive is read again, and says what is new when it changed itself', async () => {
    const path = 'Coast/Capstan.md', long = (end) => ['The capstan stands on the mole.', ...Array.from({ length: 24 }, (_, i) => `Turn ${i + 1} of the rope is laid by hand, and none crosses another. ${'Heave, and walk it round again. '.repeat(8)}`), end].join('\n\n') + '\n', top = () => page.evaluate(() => document.querySelector('.fi-see').scrollTop);
    await post('/api/notes/file', { path, content: long('Let go.') }); await post('/api/notes/file', { path: 'Coast/Windlass.md', content: 'A capstan lying down.\n' });
    const watch = (what, to) => page.evaluate(async ([what, to]) => { // how much of it stood there and where you were in it, each time it was drawn
      const see = document.querySelector('.fi-see'), list = document.querySelector('.fi-list'), all = [], look = () => all.push([see.querySelectorAll(what).length, Math.round(see.scrollTop)]), o = new MutationObserver(look), wait = (ms) => new Promise((r) => setTimeout(r, ms));
      see.scrollTop = to; look(); o.observe(see, { childList: true, subtree: true }); await (await import('/ui/js/archive.js')).refresh();
      for (let i = 0; i < 200 && (!i || list.getAttribute('aria-busy') !== 'false'); i++) await wait(20); await wait(300); look(); o.disconnect(); return all;
    }, [what, to]), still = (all) => ok(all[0][0] > 0 && all[0][1] > 0 && all.length > 2 && all.every((x) => String(x) === String(all[0])), 'it went away or moved: ' + JSON.stringify(all));
    await type('capstan'); await page.waitForSelector('.fi-note p >> nth=25'); still(await watch('.fi-note p', 700));
    await page.locator('.fi-go .primary').focus(); await watch('.fi-note p', 700); ok(await page.evaluate(() => document.activeElement === document.querySelector('.fi-go .primary')), 'the keyboard left Open'); await page.locator('#finder input').focus();
    const put = async (content) => ok((await fetch(srv.baseUrl + '/api/notes/file', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ path, content }) })).ok, 'the note is not saved');
    await put(long('Belay.')); await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('notes:changed')); await waitForCondition(async () => /Belay/.test(await seen()), 'it still says what it said before'); ok(await top() === 700, 'it moved when its end changed: ' + await top());
    await put('---\ntitle: Capstan and pawl\n---\n\n' + long('Belay.')); await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('notes:changed')); await waitForCondition(async () => await page.locator('.fi-title').innerText() === 'Capstan and pawl', 'its new name is not shown'); ok(await top() === 700, 'it moved when its name changed: ' + await top());
    await page.keyboard.press('ArrowDown'); await waitForCondition(async () => /lying down/.test(await seen()), 'the next is not shown'); await page.keyboard.press('ArrowUp'); await waitForCondition(async () => /Belay/.test(await seen()), 'the first is not shown'); ok(await top() === 0, 'come back to, it does not begin at its beginning: ' + await top());
    await page.setViewportSize({ width: 1280, height: 500 }); await type('anchorage'); await waitForCondition(async () => await page.locator('.fi-see .fi-text').count() === 8, 'the passage is not shown in its place'); still(await watch('.fi-text', 60));
    await page.setViewportSize({ width: 1280, height: 800 }); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await runner.check('a phrase is marked from its first letter to its last, whatever stands between', () => {
    const said = (text, typed) => marked(text, termsOf(typed)).filter((p) => p[1]).map((p) => p[0]).join('|');
    const from = (text, ahead) => marked(text, termsOf('farolim'), 150, ahead).map((p) => p[0]).join(''); ok(from('船は静かに入ってくる farolim', 5) === 'ってくる farolim', from('船は静かに入ってくる farolim', 5)); ok(from('We stood at the farolim', 9) === 'at the farolim', from('We stood at the farolim', 9)); ok(from('ในยามค่ำคืนอันเงียบสงบและเราเห็น farolim', 12) === 'บและเราเห็น farolim', from('ในยามค่ำคืนอันเงียบสงบและเราเห็น farolim', 12));
    ok(said('See a, — b here.', '"a b"') === 'a, — b', said('See a, — b here.', '"a b"')); ok(said('See a b here.', '"a, — b"') === 'a b', said('See a b here.', '"a, — b"'));
  });
  await runner.check('a line is cut where the words stand together, and "the" is marked only beside the others', () => {
    const cut = (text, typed, most = 150, ahead = 0) => marked(text, termsOf(typed), most, ahead), said = (parts) => parts.filter((p) => p[1]).map((p) => p[0]).join('|'), far = 'They would not give me any room in the court house, nor in the mill, nor in the barn, nor in the shed. ';
    const wood = far.repeat(3) + 'A wood is not the thing. So I went to the woods, where the owls are.', some = cut(wood, 'the woods'); ok(said(some) === 'the woods', said(some)); ok(some.map((p) => p[0]).join('').includes('So I went to the woods'), some.map((p) => p[0]).join(''));
    ok(said(cut(wood, 'the woo')) === 'the woods', 'while it is typed: ' + said(cut(wood, 'the woo'))); ok(said(cut(wood, 'the owls barn', Infinity)) === 'barn|barn|barn|owls', said(cut(wood, 'the owls barn', Infinity)));
    ok(said(cut(wood, 'the ', Infinity)).split('|').length === 15, 'nothing else was typed: ' + said(cut(wood, 'the ', Infinity))); ok(said(cut('It was cold. She said it was. Was it?', 'it was', Infinity)) === 'It was|it was', said(cut('It was cold. She said it was. Was it?', 'it was', Infinity)));
    // The last word may still be growing, but where it stands whole comes first.
    const sea = far + 'It was the end of the season. ' + far + 'She heard the sound of the sea at night.', heard = cut(sea, 'of the sea'); ok(said(heard) === 'of the sea', said(heard)); ok(said(cut(sea, 'of the seas')) === 'of the season', said(cut(sea, 'of the seas'))); ok(said(cut(sea, 'sea')) === 'sea', said(cut(sea, 'sea')));
    // A word that stands in the text is not marked in longer ones; one that does not is, for you may still be typing it.
    const lit = 'A little while, and a little more. The keeper lit it.'; ok(said(cut(lit, 'lit', Infinity)) === 'lit' && said(cut(lit, 'who lit', Infinity)) === 'lit', said(cut(lit, 'who lit', Infinity))); ok(said(cut(lit, 'litt', Infinity)) === 'little|little' && said(cut('A little while.', 'lit')) === 'little', said(cut('A little while.', 'lit')));
    ok(said(cut('A keel. The brown lugger keelson was laid.', 'brown lugger keel', Infinity)) === 'keel|brown lugger keelson', 'so much of a phrase stands though its last word grows: ' + said(cut('A keel. The brown lugger keelson was laid.', 'brown lugger keel', Infinity)));
    // Not in a row anywhere: where those that tell are closest, and that is the first that is marked in the line.
    const lamp = 'The lamp was lit. ' + far + 'The keeper slept. ' + far + 'The keeper took his lamp and went.', near = cut(lamp, 'keeper lamp'); ok(said(near) === 'keeper|lamp' && near.map((p) => p[0]).join('').endsWith('The keeper took his lamp and went.'), near.map((p) => p[0]).join(''));
    // A phrase that is still growing is what is meant, though its last word is whole elsewhere.
    const keel = cut('A keel. ' + far + 'The brown lugger keelson was laid.', 'brown lugger keel'); ok(said(keel) === 'brown lugger keelson', said(keel)); ok(said(cut('A keel. The brown lugger keelson was laid.', 'brown lugger keel', Infinity)) === 'keel|brown lugger keelson', 'in the whole text');
    const short = 'The woods, or a wood, or whatever they call it here: I went to the old woods.', then = cut(short, 'old woods'); ok(said(then) === 'old woods', said(then)); ok(said(cut(short, 'old woods', Infinity)) === 'woods|old woods', 'in the whole text all are marked');
    ok(said(cut(wood, 'the woods', 150, 4)) === 'the woods', 'closer to it'); ok(said(cut('Mice came. Of mice and men he wrote, and of the sea.', 'of mice and men', Infinity)) === 'Mice|Of mice and men', said(cut('Mice came. Of mice and men he wrote, and of the sea.', 'of mice and men', Infinity)));
  });
  await runner.check('a Hindi word is not marked for another that differs only in its vowels, and is marked to its end; Thai, Khmer and what follows an emoji are found', () => {
    for (const [text, typed, want] of [['साथ café', 'सीथ', ''], ['साथ café', 'साथ', 'साथ'], ['हिन्दी भाषा', 'हिन्', 'हिन्दी'], ['हिन्दी भाषा', '"हिन्दी भाषा"', 'हिन्दी भाषा'], ['की बात', 'क ', ''], ['❤️love', 'love', 'love'], ['❤︎love é', 'love', 'love'], ['1️⃣first', 'first', 'first'], ['a love', 'love❤️', 'love'], ['ผมอยู่ที่บ้าน', 'บ้าน', 'บ้าน'], ['ខ្ញុំនៅផ្ទះ', 'ផ្ទះ', 'ផ្ទះ']]) {
      const got = marked(text, termsOf(typed)).filter((p) => p[1]).map((p) => p[0]).join('|'); ok(got === want, `${typed}: ${got}`);
    }
  });
  await runner.check('Korean, Japanese, Cyrillic with й, and accented Greek are folded in step with length and found in Search', async () => {
    for (const s of ['Café Émigré', 'İSTANBUL', 'край', 'КРАЙ', '한국어', 'がっこう', '図書館', 'λόγος', 'ΛΌΓΟΣ', 'ἀλήθεια']) {
      ok(fold(s).length === s.length, `length drifted for ${s}: ${fold(s)}`);
    }
    ok(fold('край') === 'край' && fold('КРАЙ') === 'край', `Cyrillic mangled: ${fold('край')}`);
    ok(fold('한국어') === '한국어', `Korean mangled: ${fold('한국어')}`);
    ok(fold('がっこう') === 'がっこう', `Japanese mangled: ${fold('がっこう')}`);
    ok(fold('ΛΌΓΟΣ') === 'λογοσ' && fold('ἀλήθεια') === 'αληθεια', `Greek mangled: ${fold('ΛΌΓΟΣ')}`);
    const said = (text, q) => marked(text, termsOf(q)).filter((p) => p[1]).map((p) => p[0]).join('|');
    ok(said('日本語の図書館とがっこうの本。', 'がっこう') === 'がっこう', said('日本語の図書館とがっこうの本。', 'がっこう'));
    ok(marked('あ'.repeat(120) + '図書館' + 'い'.repeat(120), termsOf('図書館'), 150).some(([t, is]) => is && t === '図書館'), 'long unspaced CJK snippet dropped match');
    ok(said('Мой край родной.', 'край') === 'край', said('Мой край родной.', 'край'));
    ok(said('한국어 도서관과 바다.', '한국어') === '한국어', said('한국어 도서관과 바다.', '한국어'));
    ok(said('Ο λόγος και ἀλήθεια.', 'ΛΌΓΟΣ') === 'λόγος', said('Ο λόγος και ἀλήθεια.', 'ΛΌΓΟΣ'));
    for (const [text, typed, want] of [['Ο λόγος και ἀλήθεια.', 'αληθεια', 'ἀλήθεια'], ['Ο λόγος και ἀλήθεια.', '"λογος και"', 'λόγος και'], ['ἐν ἀρχῇ ἦν ὁ λόγος'.normalize('NFD'), 'αρχη', 'ἀρχῇ'.normalize('NFD')], ['هٰذَا كِتَابٌ قَدِيمٌ', 'كتاب', 'كِتَابٌ'], ['هٰذَا كِتَابٌ قَدِيمٌ', '"كتاب قديم"', 'كِتَابٌ قَدِيمٌ'],
      ['كتاب قديم', 'كِتَاب', 'كتاب'], ['شَلوم שָׁלוֹם עֲלֵיכֶם', 'שלום', 'שָׁלוֹם'], ['شَלום שָׁלוֹם', '"שלו"', ''], ['Ёлка и йод', 'елка', 'Ёлка'], ['Ёлка и йод', 'иод', '']])
      ok(said(text, typed) === want, `${typed} in ${text}: ${said(text, typed)}`);
    // Letters in pieces, as another computer can hand them over: in what is typed, and in the text.
    for (const word of ['край', '한국어', 'がっこう', 'Việt'])
      for (const [text, typed] of [[word, word.normalize('NFD')], [word.normalize('NFD'), word]]) ok(said(`${text}.`, typed).normalize('NFC') === word, `${word} in pieces: ${said(`${text}.`, typed)}`);
    for (const [q, expectMark] of [['край', 'край'], ['한국어', '한국어'], ['がっこう', 'がっこう'], ['λόγος', 'λόγος'], ['ΛΌΓΟΣ', 'λόγος'], ['λογος', 'λόγος']]) {
      const hits = await type(q);
      ok(hits.some((r) => r.includes(expectMark)), `Search missed ${q}: ${hits.join(' / ')}`);
      const mark = await page.locator('.fi-hit mark').first().innerText();
      ok(mark === expectMark, `Wrong highlight for ${q}: ${mark}`);
    }
    await page.keyboard.press('Escape');
  });
  await runner.check('a word whose letters are kept in pieces, as a Mac can hand them over, is found in your days, notes and files, however it is typed', async () => {
    const pieces = (s) => s.normalize('NFD');
    await post('/api/memory', { title: 'Birds over the port', body: pieces('Первая чайка над портом.') });
    await post('/api/annotations', { textId: book.texts[0], block: `${book.texts[0]}:1`, start: 22, end: 26, quote: 'mark', kind: 'note', note: pieces('Здесь сидела чайка.') });
    await post('/api/notes/file', { path: 'Coast/Two towers.md', content: pieces('Старая чайка вернулась.\n') });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.page.library');
    for (const typed of ['чайка', pieces('чайка')]) {
      const how = typed === 'чайка' ? 'whole' : 'in pieces', all = async () => (await type(typed)).map((r) => r.normalize('NFC'));
      await waitForCondition(async () => { const got = await all(); return ['Первая чайка', 'сидела чайка', 'Старая чайка'].every((w) => got.some((r) => r.includes(w))); }, `typed ${how}, not all three are found`);
      const marks = await page.locator('.fi-hit:has(mark)').evaluateAll((all) => all.map((r) => [...r.querySelectorAll('mark')].map((m) => m.textContent.normalize('NFC')).join(' ')));
      ok(marks.length === 3 && marks.every((m) => m === 'чайка'), `typed ${how}, marked are: ${marks.join(' / ')}`);
      ok(!(await rows()).some((r) => r.includes('…')), `typed ${how}, a line says that something was left out before it: ` + (await rows()).join(' / '));
      for (let i = 0; i < 3; i++) { if (i) await page.keyboard.press('ArrowDown'); await page.waitForFunction(() => [...document.querySelectorAll('.fi-see mark')].some((m) => m.textContent.normalize('NFC') === 'чайка')); }
    }
    // The note whose name is in pieces is the one you type, and none is made beside it.
    await post('/api/notes/file', { path: `Coast/${pieces('Чайки')}.md`, content: 'Three of them.\n' }); await type('чайки'); await waitForCondition(async () => (await rows()).some((r) => r.normalize('NFC').includes('Чайки')), 'the note is not found by its name');
    ok(await page.locator('#finder').getByRole('button', { name: 'New note' }).isHidden(), 'a second one of its name is offered'); await page.keyboard.press('Escape');
    // So with an accent, in the name and in the heading that says it again.
    await post('/api/notes/file', { path: `Coast/${pieces('Café Noël')}.md`, content: `---\ntitle: Café Noël\n---\n\n# ${pieces('Café Noël')}\n\nOpen until nine.\n` }); await page.keyboard.press('Control+k');
    await type('Café Noël'); await waitForCondition(async () => (await rows()).some((r) => r.normalize('NFC').includes('Café Noël')) && /Open until nine/.test(await page.locator('.fi-see').innerText()), 'the note with an accent is not shown');
    ok(await page.locator('#finder').getByRole('button', { name: 'New note' }).isHidden(), 'a second one with its accent is offered'); ok((await page.locator('.fi-see').innerText()).normalize('NFC').split('Café Noël').length === 2, 'its name is said twice'); await page.keyboard.press('Escape');
    // Find in Notes, with the same words kept whole beside those in pieces.
    await post('/api/memory', { title: 'A shelf', body: 'كِتَاب قديم على الرف.' });
    await post('/api/memory', { title: 'The pier', body: 'A well-known pier (and lanterns) — [seen] 2024-05.' }); await post('/api/notes/file', { path: 'Coast/The pier.md', content: 'The well-known pier (and lanterns) — [seen] 2024-05.\n' });
    await post('/api/memory', { title: 'Another bird', body: 'Вторая чайка над портом.' }); await post('/api/notes/file', { path: 'Coast/Three towers.md', content: 'Новая чайка вернулась.\n' });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.nc-note');
    await page.fill('.nc-find', 'كتاب'); await waitForCondition(async () => await page.locator('.nc-hit').count() === 1 && await page.locator('.nc-hit mark').textContent() === 'كِتَاب', 'a word is not found through its vowel signs');
    // Whatever else is typed is looked for as it is, also where something of yours has such signs.
    for (const c of '-–—.,:;!?\'"()[]{}<>|/\\^$*+=&%#@~`_') ok(holds(fold(`كِتَاب a${c}b`), termsOf(`a${c}b`)), `“a${c}b” is not found beside vowel signs`);
    for (const [typed, found] of [['well-known', 'well-known'], ['2024-05', '2024-05'], ['(and lan', 'and lanterns'], [') — [seen]', 'seen']]) { await page.fill('.nc-find', ''); await page.fill('.nc-find', typed); await waitForCondition(async () => await page.locator('.nc-hit').count() === 2 && [...new Set(await page.locator('.nc-hit mark').allTextContents())].join(' ') === found, `“${typed}” is not found in the note and the entry`); }
    for (const typed of ['чайка', pieces('чайка')]) {
      await page.fill('.nc-find', ''); await page.waitForSelector('.nc-hit', { state: 'detached' }); await page.fill('.nc-find', typed); let got = [];
      const want = ['Вторая', 'Новая', 'Первая', 'Старая'], found = () => page.locator('.nc-hit').evaluateAll((all) => all.map((r) => [r.innerText.normalize('NFC'), [...r.querySelectorAll('mark')].map((m) => m.textContent.normalize('NFC')).join(' ')]));
      await waitForCondition(async () => { got = await found(); return got.length === 4; }, '').catch(() => {}); ok(want.every((w) => got.some(([said, marks]) => said.includes(w + ' чайка') && marks === 'чайка')), `Find, typed ${typed === 'чайка' ? 'whole' : 'in pieces'}: ${JSON.stringify(got)}`);
    }
  });
  await runner.check('before you type it offers where you have been', async () => { const r = await type(''); ok(r.some((x) => /^(The Northern Soundings|Café Émigré|Lamps|World Scripts)/.test(x)), 'the book you were in is not there: ' + r.slice(0, 5).join(' / ')); await page.keyboard.press('Escape'); });
  await runner.check('the words of books stay with the server: the passage is shown in its place, and Enter waits for it', async () => {
    const lean = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(lean.context(), srv); lean.on('pageerror', (e) => pageErrors.push('lean: ' + e.message));
    await lean.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await lean.waitForSelector('.page.library'); await lean.keyboard.press('Control+k');
    await lean.waitForTimeout(400); // the book you were in is first, and its words are not asked for yet
    ok(await lean.evaluate(() => ALEXANDRIA.texts.every((t) => !t.blocks.length)), 'the text is in the page');
    await lean.locator('#finder input').fill('anchorage'); await lean.waitForSelector('.fi-hit mark'); ok(/^The word anchorage is here once\./.test(await lean.locator('.fi-hit').first().innerText()), await lean.locator('.fi-hit').first().innerText());
    await waitForCondition(async () => /Paragraph 3 speaks/.test(await lean.locator('.fi-see').innerText()), 'its place is not shown');
    await lean.locator('#finder input').fill('zzzz'); await lean.waitForSelector('.fi-none');
    await lean.locator('#finder input').evaluate((i) => { i.value = 'lantern quay'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await waitForCondition(() => lean.evaluate(() => /^#reader\/.*\?at=/.test(location.hash)), 'Enter was lost');
    // Something is imported, or written elsewhere, while Enter waits for the passages.
    const first = await lean.evaluate(() => location.hash); await lean.route('**/api/search?*', async (r) => { await new Promise((go) => setTimeout(go, 500)); await r.continue().catch(() => {}); });
    await lean.keyboard.press('Control+k'); await lean.waitForSelector('#finder input'); const sent = lean.waitForRequest('**/api/search?*');
    await lean.locator('#finder input').evaluate((i) => { i.value = 'salt cannot blur'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await sent; await lean.evaluate(async () => { (await import('/ui/js/bus.js')).emit('archive:changed'); });
    await waitForCondition(() => lean.evaluate((was) => location.hash !== was && /^#reader\/.*\?at=/.test(location.hash), first), 'Enter was lost when the archive changed'); await lean.close();
  });
  await runner.check('the books do not wait for the notes, and Enter waits for both', async () => {
    let go; const held = new Promise((r) => { go = r; }); await page.route('**/api/notes/list*q=lantern*', async (r) => { await held; await r.continue(); });
    if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill('lantern on');
    await page.waitForSelector('.fi-list[aria-busy=true] .fi-hit .fi-line'); ok((await rows()).some((r) => /lantern on the quay/.test(r)), 'the passages are there while the notes are not');
    await page.keyboard.press('Enter'); await page.waitForTimeout(150); ok(await page.locator('#finder').isVisible(), 'nothing is opened before all has come');
    go(); await page.waitForFunction(() => document.getElementById('finder').hidden); ok(/^#reader\//.test(await page.evaluate(() => location.hash)), 'then the first is opened'); await page.unroute('**/api/notes/list*q=lantern*');
  });
  await runner.check('first passage search asks for 60 hits and rapid typing settles cleanly on the final query', async () => {
    const limits = [];
    const onReq = (req) => {
      if (req.url().includes('/api/search?')) {
        const u = new URL(req.url());
        limits.push({ q: u.searchParams.get('q'), limit: Number(u.searchParams.get('limit')), offset: Number(u.searchParams.get('offset')) });
      }
    };
    page.on('request', onReq);
    try {
      await page.keyboard.press('Control+k');
      const input = page.locator('#finder input');
      await input.fill('grey');
      await page.waitForTimeout(5);
      await input.fill('channel');
      await page.waitForTimeout(5);
      await input.fill('skerries');
      await page.waitForSelector('.fi-list[aria-busy=false]');
      ok(/outer skerries/.test(await page.locator('.fi-hit').first().innerText()), 'final query did not win');
      const initial = limits.filter((r) => r.offset === 0);
      ok(initial.length > 0 && initial.every((r) => r.limit === 60), `expected initial limit=60, got ${JSON.stringify(initial)}`);

      // A query with >60 hits must not eagerly fetch offset=60 before scrolling, and scrolling to the bottom must load more.
      limits.length = 0;
      await input.fill('above the quay');
      await page.waitForSelector('.fi-list[aria-busy=false]');
      await page.waitForTimeout(80);
      ok(limits.length === 1 && limits[0].offset === 0 && limits[0].limit === 60, `expected single initial fetch, got ${JSON.stringify(limits)}`);
      await page.locator('#finder .fi-list').evaluate((el) => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
      await waitForCondition(async () => (await page.locator('#finder .fi-hit').count()) > 60, 'scrolling did not load passages past 60');

      // Pressing Enter before results arrive, then closing and reopening Search, must not auto-open a passage.
      await input.evaluate((el) => {
        el.value = 'conscientious';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      await page.waitForSelector('#finder', { state: 'hidden' });
      await page.keyboard.press('Control+k');
      await page.waitForSelector('.fi-list[aria-busy=false]');
      ok(await page.locator('#finder').isVisible(), 'reopened search auto-opened a passage');
      ok(/hydrographer/.test(await page.locator('.fi-hit').first().innerText()), 'reopened search stayed blank');

      // An archive refresh arriving while a search request is in flight must still fill in results cleanly.
      let delayedOnce = false;
      const delayRoute = async (route) => {
        if (!delayedOnce && route.request().url().includes('lantern')) {
          delayedOnce = true;
          await new Promise((r) => setTimeout(r, 250));
        }
        await route.continue().catch(() => {}); // the answer asked for after the refresh may be here first, and then this one is not wanted any more
      };
      await page.route('**/api/search?*', delayRoute);
      try {
        await page.locator('#finder input').fill('lantern above');
        await page.waitForTimeout(40);
        await page.evaluate(() => window.AX.live.refreshCorpus());
        await page.waitForSelector('.fi-list[aria-busy=false]', { timeout: 6000 });
        const count = await page.locator('#finder .fi-hit').count();
        ok(count >= 60, `mid-flight refresh left search incomplete (hits: ${count})`);
      } finally {
        await page.unroute('**/api/search?*', delayRoute);
      }
    } finally {
      page.off('request', onReq);
      await page.keyboard.press('Escape');
    }
  });
  await runner.check('words written in Studio are searchable immediately without leaking quote or note comments', async () => {
    const msId = await page.evaluate(() => ALEXANDRIA.manuscripts.find((m) => m.title === 'Field Notes on Ice')?.id);
    ok(msId, 'Field Notes on Ice missing');
    await page.evaluate((id) => { location.hash = '#studio/' + id; }, msId);
    await page.waitForSelector('.cm-content');
    await page.click('.cm-content');
    await page.keyboard.type('The glacier<!-- inline note --> creaked under starlight. <!-- ax-quote id="q-ice" work="w-soundings" --> <!-- check tide table --> The harbour<!-- first --> <!-- second -->was dark.');
    // Open Search immediately without leaving Studio (and without waiting for a reload).
    const hitRows = await type('glacier creaked');
    ok(hitRows.some((r) => /The glacier creaked under starlight\./.test(r)), `new Studio words missing or glued: ${hitRows.join(' / ')}`);
    const preview = await seen();
    ok(/The glacier creaked under starlight\./.test(preview), `preview missing new words or glued: ${preview}`);
    ok(!hitRows.join(' ').includes('glaciercreaked') && !preview.includes('glaciercreaked'), `words glued across note: ${hitRows[0]} | ${preview}`);
    ok(!hitRows.join(' ').includes('<!--') && !hitRows.join(' ').includes('ax-quote') && !preview.includes('<!--') && !preview.includes('ax-quote'), `raw comment leaked: ${hitRows[0]} | ${preview}`);
    // Internal quote markers and HTML comments must not match as prose.
    const qHits = await type('ax-quote');
    ok(!qHits.some((r) => /Field Notes on Ice/.test(r)), `ax-quote matched manuscript: ${qHits.join(' / ')}`);
    const cHits = await type('tide table');
    ok(!cHits.some((r) => /Field Notes on Ice/.test(r)), `comment matched manuscript: ${cHits.join(' / ')}`);
    // Searching a phrase immediately after an inline note finds it cleanly.
    const afterNote = await type('creaked under');
    ok(afterNote.some((r) => /The glacier creaked under starlight\./.test(r)), `phrase after inline note missing: ${afterNote.join(' / ')}`);
    // Two comments with only a space between them leave that space.
    const between = await type('harbour was dark'); ok(between.some((r) => /The harbour was dark\./.test(r)), `two notes glued their words: ${between.join(' / ')}`);
    // Pressing Enter on the already-open chapter restores focus to the editor.
    await type('starlight');
    await page.locator('#finder input').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#finder', { state: 'hidden' });
    ok(await page.evaluate(() => !!document.activeElement?.closest('.cm-editor')), 'focus did not return to Studio editor');
    // Split a second chapter, write in it, and find it immediately in Search.
    await page.keyboard.press('End');
    await page.keyboard.press('Control+Enter');
    await page.keyboard.type('Icebound anchorage beyond the cape.');
    const ch2Rows = await type('icebound');
    ok(ch2Rows.some((r) => /Icebound anchorage/.test(r)), `second chapter words missing: ${ch2Rows.join(' / ')}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder', { state: 'hidden' });
    // Leave Studio and search immediately before reload.
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library');
    const afterLeave = await type('icebound');
    ok(afterLeave.some((r) => /Icebound anchorage/.test(r)), `words missing after leaving Studio: ${afterLeave.join(' / ')}`);
    // Chosen by its name, a piece shows its first words, as a book does.
    await type('field notes on ice'); const piece = await seen(); ok(/Field Notes on Ice/.test(piece) && /The glacier creaked under starlight\./.test(piece), `a piece of yours shows only its name: ${piece}`);
    await page.keyboard.press('Escape');
  });
  await runner.check('what you marked or noted in any book stands under Marked, with its book and chapter, and opens there', async () => {
    const made = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Cordwainers', author: 'Ann Last', chapters: [{ title: 'Awls', body: ['First a plain paragraph.', 'The tumblers of the lock were filed by hand.'] }, { title: 'Lasts', body: ['Another one.'] }] }), 'cord.epub');
    const textId = made.texts[0], chapter = await (await fetch(srv.baseUrl + '/api/texts/' + textId, { headers: srv.headers })).json(), block = (chapter.text || chapter).blocks.find((b) => b.text.includes('tumblers'));
    const start = block.text.indexOf('tumblers'), { annotation } = await post('/api/annotations', { textId, block: block.id, start, end: start + 'tumblers of the lock'.length, quote: 'tumblers of the lock', kind: 'mark' });
    const beside = block.text.indexOf('filed by hand');
    await post('/api/annotations', { textId, block: block.id, start: beside, end: beside + 'filed by hand'.length, quote: 'filed by hand', kind: 'note', note: 'Ask the locksmith.' });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.page.library');
    const under = () => page.locator('#finder .fi-list > *').evaluateAll((all) => { let head = ''; return all.flatMap((el) => (el.className === 'fi-group' ? ((head = el.textContent), []) : [head + ' | ' + el.innerText.replace(/\s+/g, ' ').trim()])); });
    await type('tumblers'); const found = await under(), mine = found.findIndex((r) => r.startsWith('Marked | tumblers of the lock The Cordwainers, Awls'));
    ok(mine >= 0, found.join(' / '));
    ok(!found.some((r) => r.startsWith('In books | ')), 'the passage comes again under In books: ' + found.join(' / '));
    await page.locator('#finder .fi-chips').getByText(/^In books/).click(); ok((await rows()).some((r) => /tumblers of the lock were filed/.test(r)), 'it is gone from In books when you ask for those alone: ' + (await rows()).join(' / '));
    await page.locator('#finder .fi-chips').getByText('Everything').click();
    await waitForCondition(async () => (await page.locator('.fi-see mark.hl').count()) === 1 && /tumblers of the lock were filed/.test(await seen()), 'it is not shown in its paragraph, painted');
    ok((await page.locator('.fi-see mark.hl').innerText()) === 'tumblers of the lock', 'other words are painted');
    ok(!(await under().then(async () => { await type('cordwainers'); return under(); })).some((r) => r.startsWith('Marked | ')), 'a book’s title brings its marks');
    await type('tumblers'); await page.keyboard.press('Enter');
    await page.waitForSelector(`.book mark.hl[data-a~="${annotation.id}"]`);
    ok((await page.evaluate(() => location.hash)).startsWith('#reader/' + textId), await page.evaluate(() => location.hash));
    await type('locksmith');
    ok((await under()).some((r) => r.startsWith('Marked | Ask the locksmith. Your note, The Cordwainers, Awls')), 'your note in the margin is not found: ' + (await under()).join(' / '));
    await waitForCondition(async () => /Ask the locksmith\.\s+The tumblers of the lock were filed by hand/.test(await seen()), 'your note does not stand over the words: ' + (await seen()));
  });
  await runner.check('words far down in a long paragraph stand in sight beside the list, and the list stays where it is', async () => {
    const wall = 'Rope lay coiled along the loft and nobody moved it. '.repeat(60), said = `${wall}There the bollard stood, and the gulls had it. ${'Tar was boiled below the loft on Fridays. '.repeat(60)}`;
    const made = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Chandlers', author: 'Ann Last', chapters: [{ title: 'Lofts', body: ['Before it.', said] }, { title: 'Yards', body: ['Another one.'] }] }), 'chand.epub');
    const textId = made.texts[0], chapter = await (await fetch(srv.baseUrl + '/api/texts/' + textId, { headers: srv.headers })).json(), block = (chapter.text || chapter).blocks.find((b) => b.text.includes('bollard')), start = block.text.indexOf('the bollard stood');
    await post('/api/annotations', { textId, block: block.id, start, end: start + 'the bollard stood'.length, quote: 'the bollard stood', kind: 'mark' });
    await post('/api/annotations', { textId, block: block.id, start: 0, end: wall.length + 60, quote: block.text.slice(0, wall.length + 60), kind: 'note', note: 'All of this, up to the seabirds.' });
    await post('/api/notes/file', { path: 'Coast/Fender.md', content: `${'Straw and old net were sewn into a bag. '.repeat(70)}The fender hung from it. ${'It was wet by noon. '.repeat(60)}\n\nAnd ==so on==.\n` }); await post('/api/notes/file', { path: 'Coast/Hawser.md', content: `==${'It was laid in three strands on the long walk. '.repeat(70)}The hawser was new. ${'It held all winter. '.repeat(60).trim()}==\n` });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.page.library');
    const out = (what) => page.evaluate((what) => { const m = [...document.querySelectorAll('.fi-see mark')].filter((x) => x.textContent.includes(what)).sort((a, b) => a.textContent.length - b.textContent.length)[0], a = m?.getClientRects()[0], b = document.querySelector('.fi-see').getBoundingClientRect(); return !a ? 'not marked' : a.top < b.top || a.bottom > b.bottom ? `${Math.round(a.top)} to ${Math.round(a.bottom)}, seen from ${Math.round(b.top)} to ${Math.round(b.bottom)}` : ''; }, what), at = (what) => page.locator(what).evaluate((el) => Math.round(el.scrollTop));
    for (const size of [{ width: 1280, height: 800 }, { width: 700, height: 660 }]) {
      await page.setViewportSize(size); const wide = size.width > 760, name = size.width + ' wide: ';
      await type('bollard'); await page.locator('#finder .fi-hit', { hasText: 'the bollard stood' }).filter({ hasNotText: 'gulls' }).first().hover(); await waitForCondition(async () => /…\s?Rope[^]*nobody moved it\. There the bollard stood, and the gulls/.test(await seen()), 'x').catch(async () => { throw new Error(name + 'the mark is not shown in its paragraph: ' + (await rows()).join(' / ').slice(0, 600) + ' || ' + (await seen()).slice(0, 500)); }); ok(!await out('the bollard stood'), name + 'the mark is out of sight: ' + await out('the bollard stood'));
      if (wide) ok(await at('.fi-see') === 0, 'its name and Open went out of sight for it');
      await type('gulls'); await waitForCondition(async () => !await out('gulls'), name + 'a word far down in what you marked is out of sight'); ok(await at('.fi-list') === 0, name + 'the list moved');
      await type('fender'); await page.waitForSelector('.fi-note mark'); await waitForCondition(async () => !await out('fender'), name + 'a word far down in a note is out of sight'); ok(await at('.fi-see') > 200, name + 'it was not brought there');
      await type('hawser'); await page.waitForFunction(() => [...document.querySelectorAll('.fi-note mark mark')].some((m) => /hawser/i.test(m.textContent))); await waitForCondition(async () => !await out('hawser'), name + 'a word far down in what is marked in a note is out of sight');
    }
    await page.locator('.fi-see').evaluate((el) => { el.scrollTop = 30; }); await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh()); await page.waitForFunction(() => document.querySelector('.fi-list').getAttribute('aria-busy') === 'false'); await page.waitForTimeout(400); ok(await at('.fi-see') === 30, 'where you moved in it yourself does not stay: ' + await at('.fi-see'));
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('a name that finds nothing becomes a note with Enter', async () => {
    await type('Kelp: drying/racks');
    await page.keyboard.press('Enter'); await page.waitForSelector('.ns-title');
    await waitForCondition(async () => (await page.locator('.ns-title').inputValue()) === 'Kelp drying racks', 'it is not open');
    ok((await page.evaluate(() => location.hash)) === '#human-memory/n/Kelp%20drying%20racks.md', await page.evaluate(() => location.hash));
    ok((await type('kelp drying'))[0].startsWith('Kelp drying racks'), 'it is not found: ' + (await rows()).join(' / '));
    ok((await type('Tern ledger.md')).some((r) => /^Tern ledger$/m.test(r.trim())), 'the name would end .md.md: ' + (await rows()).join(' / '));
    await page.keyboard.press('Escape');
  });
  await runner.check('a book found by its title stands once, not chapter by chapter', async () => {
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Quernstones', author: 'Ida Mill', chapters: Array.from({ length: 12 }, (_, i) => ({ title: i ? 'Part ' + (i + 1) : 'QUERNSTONES', body: [i === 3 ? 'A quernstones story is told here.' : 'Grain and water.'] })) }), 'quern.epub');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload(); // the same address: ask again for the books
    await page.waitForSelector('.page.library');
    const got = await type('quernstones');
    ok(got.filter((r) => /Quernstones/.test(r)).length === 2 && /^Quernstones Ida Mill/.test(got[0]), 'not the book and the one passage that says it: ' + got.join(' / '));
    ok(got.some((r) => /story is told/.test(r)), 'the passage that says it is gone: ' + got.join(' / '));
    ok(await page.locator('.fi-hit:has(.fi-line) .fi-under mark').count() === 0 && await page.locator('.fi-hit .fi-line mark').count() > 0, 'the book’s name lights up under its passage');
    await page.keyboard.press('Escape');
  });
  await runner.check('a title with a common word in it does not bring the book’s chapters', async () => {
    const chapters = [{ title: 'Out of the Tide', body: ['Some of the water.'] }, { title: 'Brine', body: ['Some of it, and the rest.'] }, { title: 'Ebb', body: ['The salt is heavier.'] }, { title: 'Spring', body: ['What a weight it was.'] }];
    const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Weight of Salt', author: 'Ida Mill', chapters }), 'salt.epub');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload(); // the same address: ask again for the books
    await page.waitForSelector('.page.library');
    const got = await type('the weight of salt');
    ok(got[0].startsWith('The Weight of Salt') && ['salt is heavier', 'What a weight'].every((w) => got.some((r) => r.includes(w))), 'not the book and the passages that say a word of its name: ' + got.join(' / '));
    ok(!got.some((r) => /Out of the Tide|Some of/.test(r)), 'chapters came for a common word: ' + got.join(' / '));
    // The words need not stand together, nor in order, and within the one book its name hides nothing.
    ok((await type('salt weight')).some((r) => r.includes('salt is heavier')), 'the passage is gone without its common word: ' + (await rows()).join(' / '));
    const within = await (await fetch(srv.baseUrl + '/api/search?kind=passage&q=of&workId=' + work.id, { headers: srv.headers })).json();
    ok(within.hits.some((h) => h.subtitle === 'Out of the Tide'), 'a search kept to one book lost a chapter: ' + JSON.stringify(within.hits.map((h) => h.subtitle)));
    await page.keyboard.press('Escape');
  });
  await runner.check('the notes you were in last are offered before you type and after [[, and a slip still finds them', async () => {
    await post('/api/notes/file', { path: 'Last/Low water.md', content: 'The slip is bare.\n' });
    await post('/api/notes/file', { path: 'Last/Kedging.md', content: 'An anchor laid out ahead.\n' });
    const open = async (name) => { await page.evaluate((n) => { location.hash = '#human-memory/n/Last/' + n + '.md'; }, encodeURIComponent(name)); await waitForCondition(async () => (await page.locator('.ns-title').inputValue().catch(() => '')) === name, name + ' does not open'); };
    await page.evaluate(() => { location.hash = '#studio/' + ALEXANDRIA.manuscripts.find((m) => m.title === 'Field Notes on Ice').id; }); await page.waitForSelector('.cm-content');
    await open('Low water');
    await page.evaluate((id) => { location.hash = '#reader/' + id; }, book.texts[0]); await page.waitForSelector('.book');
    await open('Kedging');
    await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    await type(''); await waitForCondition(async () => (await rows()).some((r) => /^Low water/.test(r)), 'the notes are not offered: ' + (await rows()).join(' / '));
    ok((await rows())[0].startsWith('Kedging'), 'the last one is not where Enter goes: ' + (await rows()).join(' / '));
    ok((await type('lwo watr')).some((r) => /^Low water/.test(r)), 'a slip loses it: ' + (await rows()).join(' / '));
    // Another day, in another window: nothing is behind you, and they are still offered.
    const later = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(later.context(), srv); later.on('pageerror', (e) => pageErrors.push(e.message));
    await later.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await later.waitForSelector('.page.library'); await later.keyboard.press('Control+k');
    await later.waitForFunction(() => [...document.querySelectorAll('#finder .fi-name')].some((n) => n.textContent === 'Low water'));
    const offered = await later.locator('#finder .fi-hit').evaluateAll((all) => all.slice(0, 4).map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
    ok(offered[0] === 'Kedging Last' && /^The Northern Soundings/.test(offered[1]) && offered[2] === 'Low water Last' && /Field Notes on Ice$/.test(offered[3]), 'not the note, the book, the note and your chapter as you left them: ' + offered.join(' / '));
    await later.close();
    await page.keyboard.press('Escape');
    await open('Kedging');
    await page.locator('.ns .sheet > *').last().click(); await page.locator('.ns textarea:not(.ns-title)').press('End'); await page.keyboard.type(' [[');
    await page.waitForSelector('.sheet-links button');
    ok((await page.locator('.sheet-links button').first().innerText()).startsWith('Low water'), 'the note you were in is not first after [[: ' + (await page.locator('.sheet-links').innerText()));
    await page.keyboard.press('Escape'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    // An address typed by hand that cannot be decoded leaves Search working.
    await page.evaluate(() => { location.hash = '#human-memory/n/100%.md'; }); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    ok((await type('kedging')).some((r) => /^Kedging/.test(r)), 'Search is dead after a bare %: ' + (await rows()).join(' / '));
    await page.keyboard.press('Escape');
    // However many notes came after, the last book and chapter keep their places.
    for (let i = 1; i <= 10; i++) await post('/api/notes/file', { path: `Last/Post ${i}.md`, content: 'Read.\n' });
    await page.evaluate(async () => { const { wasIn } = await import('/ui/js/mind/folders.js'); for (let i = 1; i <= 10; i++) wasIn(`Last/Post ${i}.md`); });
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/state', { headers: srv.headers })).json()).state.lately?.[0] === 'Last/Post 10.md', 'what you were in is not saved'); // a window opened before that cannot know it
    const after = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(after.context(), srv); after.on('pageerror', (e) => pageErrors.push(e.message));
    await after.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await after.waitForSelector('.page.library'); await after.keyboard.press('Control+k');
    await after.waitForFunction(() => [...document.querySelectorAll('#finder .fi-name')].some((n) => n.textContent === 'Post 10'));
    const still = await after.locator('#finder .fi-hit').evaluateAll((all) => all.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
    ok(still.some((r) => /^The Northern Soundings/.test(r)) && still.some((r) => /Field Notes on Ice$/.test(r)) && still.filter((r) => /^Post \d+ Last$/.test(r)).length === 6, 'the book or the chapter was pushed out: ' + still.join(' / '));
    await after.close();
    // A book's own address is not a chapter's: its words are not asked for under that name.
    const missed = []; page.on('response', (r) => { if (r.url().includes('/api/texts/') && r.status() === 404) missed.push(r.url()); });
    await page.evaluate((id) => { location.hash = '#reader/' + id; }, book.work.id); await page.waitForSelector('.book'); await page.waitForTimeout(500);
    ok(!missed.length, 'asked for a chapter by a book’s name: ' + missed.join(' '));
  });
  await runner.check('the whole book stands above the passage as one line: the arrows go along it from place to place, and Enter goes there', async () => {
    const tide = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Tide Tables', author: 'Ada Wick', chapters: [{ title: 'Slack', body: Array(6).fill('Nothing moved on the water all that day.') }, { title: 'Flood', body: ['The wherry came in.', ...Array(5).fill('Fog lay over the bar.'), 'The wherry left again before noon.'] }, { title: 'Ebb', body: ['Grey morning.', 'They saw a wherry aground.'] }] }), 'tide.epub');
    const anew = async () => { await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.reload(); await page.waitForSelector('.page.library'); }; await anew(); // the same address: ask again for the books
    await waitForCondition(async () => (await type('wherry')).filter((r) => /Tide Tables/.test(r)).length === 2, 'its two chapters are not found');
    const line = page.locator('.fi-see .whole-book'), says = (k) => line.getAttribute('aria-' + k), chapter = () => page.locator('.fi-title').innerText(), row = () => page.locator('.fi-hit[aria-selected=true]').innerText();
    await page.waitForSelector('.whole-here path'); ok(await says('valuemax') === '3' && await says('label') === 'wherry in Tide Tables', `${await says('valuemax')}, ${await says('label')}`);
    await type('lantrn'); ok(await page.locator('.fi-instead span').textContent() === 'lantern', 'a letter missed is not put right'); for (let i = 0; i < 24 && !await line.count(); i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200); } ok(await line.count() && /^lantern in /.test(await says('label')) && Number(await says('valuemax')) > 0, 'a letter missed takes the line away, or it shows what you typed'); await type('wherry'); await page.waitForSelector('.whole-here path');
    await line.focus(); await page.keyboard.press('Home'); await waitForCondition(async () => /came in/.test(await seen()), 'not the first place'); ok(await says('valuetext') === 'Flood, 1 of 3', await says('valuetext'));
    await page.keyboard.press('ArrowRight'); await waitForCondition(async () => await says('valuenow') === '2' && await page.locator('.fi-text').first().innerText().then((t) => /left again/.test(t)), 'the second is not the next: ' + await seen());
    ok(await line.evaluate((e) => e === document.activeElement), 'the keyboard has left the line');
    await page.keyboard.press('ArrowRight'); await waitForCondition(async () => await chapter() === 'Ebb', 'not on to the next chapter'); ok(/Ebb/.test(await row()), 'the list is still at ' + await row());
    const at = await page.evaluate(() => { const m = document.querySelector('.whole-at').getBoundingClientRect(), w = document.querySelector('.whole-book').getBoundingClientRect(); return (m.left - w.left) / w.width; }); ok(at > .7 && at < 1, 'marked at ' + at);
    await page.keyboard.press('Enter'); await page.waitForSelector('#finder', { state: 'hidden' }); ok(await page.evaluate(() => location.hash) === `#reader/${tide.texts[2]}?at=${tide.texts[2]}:2`, await page.evaluate(() => location.hash));
    // In what you write it is the same, and nothing stands above what is in no book.
    await post('/api/drafts/import', { title: 'Ferrymen', kind: 'novel', chapters: [['Oars', 'He had one skiff.\n\nIt rained.\n\nThe skiff was gone.'], ['Tar', 'A skiff smells of it.\n\nSo do hands.'], ['Rope', 'No skiff without it.\n\nNor a bell.']].map(([title, text]) => ({ title, text })) });
    await anew(); await waitForCondition(async () => (await type('skiff')).some((r) => /Oars, Ferrymen/.test(r)), 'the draft is not found'); await page.waitForSelector('.whole-here path'); ok(await says('valuemax') === '4', 'in the draft: ' + await says('valuemax'));
    await line.focus(); await page.keyboard.press('Home'); // its chapters each begin with paragraph 0
    for (const [i, words] of [/^He had one/, /^The skiff was gone/, /^A skiff smells/, /^No skiff without/].entries()) { if (i) await page.keyboard.press('ArrowRight'); await waitForCondition(async () => words.test(await page.locator('.fi-text').first().innerText()) && await says('valuenow') === String(i + 1), `not its place ${i + 1}: ${await says('valuetext')}, ${await seen()}`); }
    const drawing = () => page.locator('.whole-own').innerHTML(), before = await drawing(); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet')); await page.keyboard.press('Control+k'); await page.waitForSelector('.whole-here path', { state: 'attached' }); /* a stave has no height */ ok(await drawing() !== before, 'another theme shows the line of the last one'); await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant'));
    // Down the list from the line, to what is in no book: the keyboard is where you type again. Another theme meanwhile, and the line is in its hand when you are back.
    await post('/api/notes/file', { path: 'Coast/Slip.md', content: 'A skiff lies there.\n' }); await waitForCondition(async () => { await type('slip'); return (await type('skiff')).some((r) => /\bSlip\b/.test(r)); }, 'the note is not found');
    const all = await rows(), piece = all.findIndex((r) => /Ferrymen/.test(r)), slip = all.findIndex((r) => /\bSlip\b/.test(r)), go = async (n) => { for (let i = 0; i < Math.abs(n); i++) await page.keyboard.press(n > 0 ? 'ArrowDown' : 'ArrowUp'); };
    await go(piece); await page.waitForSelector('.whole-here path'); const mine = await drawing(); await line.focus(); await go(slip - piece); await waitForCondition(async () => /\bSlip\b/.test(await row()) && !await line.count(), 'not down to the note: ' + await row());
    ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'the keyboard is lost: ' + await page.evaluate(() => document.activeElement.tagName));
    await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet')); await go(piece - slip); await page.waitForSelector('.whole-here path', { state: 'attached' }); ok(await drawing() !== mine, 'back at the book, its line is the last theme’s'); await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant'));
    // Back at the first place in a chapter, it stands at the top, however far you had read at the second.
    await post('/api/drafts/import', { title: 'Reefs', kind: 'novel', chapters: [{ title: 'Skerry', text: ['The skerry was bare.', ...Array(9).fill('Birds came and went over the grey water all that morning.'), 'They named the skerry later.', ...Array.from({ length: 14 }, (_, i) => `On day ${i + 1} the skerry was hidden again. ${'Nobody had been there, and nobody went there for a long time after that. '.repeat(4)}`)].join('\n\n') }] });
    await anew(); await waitForCondition(async () => (await type('skerry')).some((r) => /Reefs/.test(r)), 'the long chapter is not found'); await page.waitForSelector('.whole-here path'); await line.focus(); await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight');
    await waitForCondition(async () => /^They named/.test(await page.locator('.fi-text').first().innerText()), 'not at the second'); await page.evaluate(() => { document.querySelector('.fi-see').scrollTop = 240; }); ok(await page.evaluate(() => document.querySelector('.fi-see').scrollTop) > 100, 'too short to scroll');
    await page.keyboard.press('ArrowLeft'); await waitForCondition(async () => /^The skerry was/.test(await page.locator('.fi-text').first().innerText()), 'not back at the first'); ok(await page.evaluate(() => document.querySelector('.fi-see').scrollTop) < 2, 'it is still scrolled');
    // An agent's name is read on the page in every theme.
    const faint = await page.evaluate(async () => {
      const { themeOrder, wear } = await import('/ui/js/themes.js'), { theme, light } = document.documentElement.dataset, see = document.querySelector('.fi-see'), out = [], c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const lum = (color) => { c.fillStyle = '#000'; c.fillStyle = color; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((x) => (x / 255 <= .03928 ? x / 255 / 12.92 : ((x / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
      const under = (el) => { for (; el; el = el.parentElement) { const { backgroundColor: b } = getComputedStyle(el); if (!/, 0\)$|transparent/.test(b)) return b; } return '#fff'; };
      for (const id of themeOrder) for (const l of ['day', 'night']) { wear(id, l); for (const agent of ['claude', 'codex', 'antigravity']) { const t = document.createElement('h2'); t.className = 'fi-title voice'; t.dataset.agent = agent; t.textContent = 'Tides'; see.append(t); const [a, b] = [lum(getComputedStyle(t).color), lum(under(see))].sort((x, y) => y - x), r = (a + .05) / (b + .05); t.remove(); if (r < 3) out.push([id, l, agent, r.toFixed(2)].join(' ')); } }
      wear(theme, light); return out;
    }); ok(!faint.length, 'too faint: ' + faint.join(', '));
    const own = await page.evaluate(() => ['duo-spread', 'desk-beside', 'near'].filter((c) => { const e = document.createElement('div'); e.className = c + ' whole'; e.append('x'); document.body.append(e); const sheet = [...document.styleSheets].find((s) => /search\.css/.test(s.href)), of = () => { const s = getComputedStyle(e); return [s.position, s.height, s.cursor].join(); }, there = of(); sheet.disabled = true; const without = of(); sheet.disabled = false; e.remove(); return there !== without; })); ok(!own.length, 'Search dresses what is not its own: ' + own);
    await type('harbourmaster'); await waitForCondition(async () => /spoke of lanterns/.test(await seen()), 'the note is not shown'); ok(!await line.count(), 'a line over a note'); await page.keyboard.press('Escape');
  });
  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
