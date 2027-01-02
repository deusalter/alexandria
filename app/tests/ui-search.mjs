#!/usr/bin/env node
// Search (docs/design/frame.md): what is found, by name and by the words inside, that every hit can be reached and
// seen in its place, and that Enter opens exactly it. Further in: -passages and -places.
import { createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';
import { ok, searchSuite } from './helpers/search.mjs';

await searchSuite(async ({ check, srv, page, pageErrors, post, book, rows, type, seen, found }) => {
  await check('a book, a person, a chapter, a place and a command are found by name', async () => {
    for (const [q, want] of [['soundings', /^The Northern Soundings/], ['fenwick', /^The Northern Soundings Clara Fenwick/], ['white paper', /White Paper/], ['graph', /^Graph 5/], ['next th', /^Next theme T/], ['field', /^Field Notes on Ice/]]) { const r = await type(q); ok(want.test(r[0]), `${q}: ${r[0]}`); }
  });
  await check('how far you are in a book is asked when it is shown and opened, also when you came to its end after the list was made', async () => {
    const id = book.work.id, be = (far) => page.evaluate(async ([w, t, far]) => { const { store } = await import('/ui/js/store.js'); store.set('last.' + w, far === null ? undefined : t); store.set('place.' + w, far === null ? undefined : { textId: t, block: null, at: 0, book: far, ...(far === 1 && { end: true }) }); }, [id, book.texts[0], far]);
    const says = async () => { await type('fenwick'); await type('northern soundings'); return (await page.locator('.fi-go .primary').innerText()).split(',')[0]; };
    const out = [await says()]; for (const x of [.4, .98, 1, .5, null]) { await be(x); out.push(await says()); } ok(out.join() === 'Read,Continue,Continue,Read again,Continue,Read', out.join());
  });
  await check('accents, capitals and curly quotes do not matter, and what matched is marked as it stands', async () => {
    ok(/Café Émigré/.test((await type('CAFE emigre'))[0]), 'the title'); ok((await type("don't")).some((r) => r.includes('Don’t')), 'the quote'); ok(/naïve/.test((await type('naive'))[0]), 'the diaeresis');
    ok((await page.locator('.fi-hit mark').first().innerText()) === 'naïve', 'marked otherwise');
  });
  await check('your notes, entries and the words in books are found, each saying whose they are', async () => {
    ok(/A datum for the whole coast\. Your note, The Northern Soundings/.test((await type('datum'))[0]), (await rows())[0]); ok((await seen()).includes('mark cut into stone'), 'the words it is about are missing');
    ok(/harbourmaster spoke.*Morning on the pier/.test((await type('harbourmaster'))[0]), (await rows())[0]);
  });
  await check('a note in your folders is found by its name and its words, is read beside, and Enter opens it', async () => {
    await post('/api/notes/file', { path: 'Coast/Spring tides.md', content: 'See [[Neaps]].\n\nThe perigee pulls the water up the slip.\n' });
    ok(/^Spring tides Coast/.test((await type('spring tid')).find((r) => /Spring/.test(r)) || ''), (await rows()).join(' / '));
    ok(/perigee pulls.*Spring tides, Coast/.test((await type('perigee'))[0]), (await rows())[0]); await waitForCondition(async () => /up the slip/.test(await seen()), 'it is not shown');
    const { hits } = await (await fetch(srv.baseUrl + '/api/search?q=perigee', { headers: srv.headers })).json();
    await page.locator('#finder input').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.ns'); ok(await page.evaluate(() => location.hash) === '#human-memory/n/Coast/Spring%20tides.md' && hits[0].open === '#human-memory/n/Coast/Spring%20tides.md', hits[0].open);
  });
  await check('what was found in a folded callout of a note is not hidden in it, and a formula is set', async () => {
    await post('/api/notes/file', { path: 'Coast/Logbook.md', content: '> [!note]- Storm\n> The barograph fell all night.\n\n> [!note]- Calm\n> Nothing to tell.\n\nThe height is $h = 2^3$ there.\n' });
    await type('barograph'); await page.waitForSelector('.fi-note mark'); ok(await page.locator('.fi-note .md-call-body mark').isVisible(), 'the word is folded away'); ok(!await page.locator('.fi-note').getByText('Nothing to tell.').isVisible(), 'the other stays folded'); await page.waitForSelector('.fi-note .md-math math');
    await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await check('a drawing in a note can be read on the ground it stands on, in the theme you are in; only what was found is unfolded', async () => {
    await post('/api/notes/file', { path: 'Coast/Gate.md', content: 'The sluicegate, drawn:\n\n```mermaid\nflowchart LR\n  A[Sluicegate] --> B[Basin]\n```\n\n> [!question]- Answer\n> It is ==the tide== of course.\n\n> [!note]- Weight\n> Here $gravitas = 9$ stands.\n' });
    const colours = () => page.evaluate(() => { const r = document.querySelector('.fi-note svg .node rect'); return r && [getComputedStyle(r).fill, getComputedStyle(document.querySelector('.fi-see')).backgroundColor]; }), same = (why) => waitForCondition(async () => { const c = await colours(); return c && c[0] === c[1]; }, why, 15000);
    await type('sluicegate'); await same('a box stands on another ground than the note'); await waitForCondition(async () => await page.locator('.fi-note .md-call.is-folded').count() === 2, 'what was not found was unfolded'); // the note is read again when the archive says it has changed, and is away for a moment
    await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); const theme = await page.evaluate(() => { const d = document.documentElement.dataset, was = d.theme; d.theme = 'zwischenraum'; return was; });
    await page.keyboard.press('Control+k'); await same('it is still drawn for the theme before'); await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await type('gravitas'); await page.waitForSelector('.fi-note .md-call:not(.is-folded) .md-math math'); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' });
  });
  await check('a note is read beside the list also when the books answer while it is still being read', async () => {
    const late = (ms) => async (r) => { await new Promise((s) => setTimeout(s, ms)); await r.continue().catch(() => {}); }, books = late(250), file = late(500);
    await page.route('**/api/search?*', books); await page.route('**/api/notes/file?*', file);
    try { await type('here gravitas'); await page.waitForSelector('.fi-note .md-call:not(.is-folded) .md-math math', { timeout: 10000 }); }
    finally { await page.unroute('**/api/search?*', books); await page.unroute('**/api/notes/file?*', file); await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); }
  });
  await check('a note is found as it is now: by its new name, by words just written, and not once it is gone', async () => {
    const open = async (q) => { await page.keyboard.press('Control+k'); return type(q); }, back = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); };
    await page.click('.ns-title'); await page.keyboard.press('Control+a'); await page.keyboard.type('King tides'); await page.keyboard.press('Enter'); await page.waitForFunction(() => /King%20tides/.test(location.hash));
    let r = await open('perigee'); ok(/King tides, Coast/.test(r[0]) && !/Spring/.test(r[0]), 'its old name: ' + r[0]); ok((await found('"water the pulls"')).length === 0, 'a phrase is any words'); await back();
    await page.locator('.sheet .md-block').last().click(); await page.waitForSelector('.md-edit:focus'); await page.keyboard.press('End'); await page.keyboard.type(' Isobaric.'); await page.waitForTimeout(740); await page.keyboard.press('Escape');
    await open('isobaric'); await waitForCondition(async () => /King tides/.test((await rows())[0] || ''), 'words just written are not found'); await back();
    await page.click('.ns-head .nc-more'); await page.click('.mind-menu >> text=Move to the trash'); await page.waitForSelector('#toast >> text=Undo');
    await open('perigee'); await waitForCondition(async () => !(await rows()).some((x) => /tides/.test(x)), 'it is still found'); await back();
  });
  await check('a note written elsewhere while you search comes in, and what was found stands until it does', async () => {
    await post('/api/notes/file', { path: 'Coast/Breakwater.md', content: 'Rubble and halyard.\n' });
    ok(/Breakwater/.test((await type('halyard'))[0] || ''), 'it is not found'); await page.waitForTimeout(600);
    await page.evaluate(() => { const l = document.querySelector('#finder .fi-list'); window.gone = 0; window.watching = new MutationObserver(() => { if (!l.querySelector('.fi-hit')) window.gone++; }); watching.observe(l, { childList: true }); });
    await page.route('**/api/notes/list?*', async (r) => { await new Promise((s) => setTimeout(s, 300)); await r.continue().catch(() => {}); });
    await post('/api/notes/file', { path: 'Coast/Jetty.md', content: 'A halyard on a post.\n' });
    await waitForCondition(async () => (await rows()).some((x) => /Jetty/.test(x)), 'the new one does not come');
    ok((await page.evaluate(() => { watching.disconnect(); return window.gone; })) === 0, 'the list went empty in between'); ok((await rows()).some((x) => /Breakwater/.test(x)), 'the first one went away');
    await page.unroute('**/api/notes/list?*'); await page.keyboard.press('Escape');
  });
  await check('"quoted words" are a phrase; a finished word is whole; the last may still be growing', async () => {
    ok((await found('"where tide"')).length === 0 && (await type('"tide where"')).length === 1 && /^tide, where$/.test(await page.locator('.fi-hit mark').first().innerText()), 'the phrase'); ok((await type('"the tide, whe')).length === (await type('"the tide where"')).length, 'a phrase that is still growing'); await type('lanter'); ok(Number(await page.locator('[data-kind=words]').getAttribute('data-count')) > 10, 'growing');
    // Finished, it is searched whole and finds nothing: so what was meant is looked for, and said. As typed, it is nothing still.
    await type('lanter '); ok(await page.locator('.fi-instead span').textContent() === 'lantern', 'finished, and not said'); await page.locator('.fi-instead button').press('Enter'); await page.waitForSelector('.fi-list[aria-busy=false]'); ok(!await page.locator('.fi-instead').count() && !await page.locator('.fi-hit mark').count(), 'finished: ' + (await rows()).join(' / '));
  });
  await check('a name with an apostrophe or a hyphen is found in books while you type it, and Caesar where Cæsar is printed', async () => {
    await page.keyboard.press('Escape'); await page.waitForSelector('#finder', { state: 'hidden' }); // while you search, the page does not read the archive again
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Old Letters', author: 'Ida Rowe', chapters: [{ title: 'First', body: ['Nobody read O’Brien’s page about the whale-ship.', 'The vertebræ of Cæsar lay in the Straße.'] }, { title: 'The Death of Cæsar', body: ['He fell.'] }] }), 'old-letters.epub');
    await waitForCondition(() => page.evaluate(async () => (await import('/ui/js/archive.js')).A.works.some((w) => w.title === 'Old Letters')), 'the page does not hear of the new book', 15000);
    const said = async (q) => { await type(q); return (await page.locator('.fi-list .fi-hit mark').allInnerTexts()).join(' '); };
    await waitForCondition(async () => /O’Brien/.test(await said("O'Brien")), 'it is not found when it is whole');
    for (const [q, want] of [["O'Bri", /O’Brien/], ['O’Brie', /O’Brien/], ["read o'bri", /read O’Brien/], ['whale-sh', /whale-ship/], ['whaleship', /whale-ship/], ['vertebra', /vertebræ/], ['"vertebrae of cae', /vertebræ of Cæsar/]]) ok(want.test(await said(q)), `${q}: ${(await rows()).join(' / ')}`);
    await type('caesar'); await waitForCondition(async () => (await rows()).some((r) => /^The Death of Cæsar Old Letters$/.test(r)), 'the chapter is not found by its name');
  });
  await check('nothing you type can break it', async () => { for (const q of ['"', '*', '(', '[a', '\\', '%', '   ', 'a"b"c', '“', '-', 'x'.repeat(400)]) await type(q); const none = await type('zzzz'); ok(none.length === 1 && none[0] === 'zzzz' && /Nothing found\s+New note\s+zzzz/.test(await page.locator('.fi-list').innerText()), 'nothing found is not said: ' + await page.locator('.fi-list').innerText()); ok(!pageErrors.length, pageErrors.join()); });

  await check('a chapter is found by its name, and not every chapter of a book that is called so', async () => {
    ok(/^Light 77/.test((await type('light 77'))[0]), (await rows())[0]); const r = (await type('lamps')).slice(0, 2).join(' / '); ok(r === 'Lamps Ada Wick / The Lamps Go Out Lamps', r); await type('light'); ok(await page.locator('.fi-group[data-kind=chapters]').getAttribute('data-count') === '100+', 'chapter count');
  });
  await check('a name in Arabic or Hebrew stands before its date, and the date in its order', async () => {
    for (const [title, word] of [['صباح على الرصيف', 'mizzenmast'], ['בוקר על הרציף', 'foresail'], ['Pier صباح', 'jibsheet']]) {
      await post('/api/memory', { title, body: `The ${word} came down.` }); await page.evaluate(async () => { const { refresh } = await import('/ui/js/archive.js'); await refresh(); });
      ok((await type(word))[0]?.includes(title), 'it is not found: ' + (await rows())[0]);
      const order = await page.locator('.fi-hit .fi-under').first().evaluate((el) => { const n = el.firstChild, all = [...n.data.matchAll(/[\p{Script=Arabic}\p{Script=Hebrew} ]*[\p{Script=Arabic}\p{Script=Hebrew}]|[\p{Script=Latin}\d]+/gu)]; return all.map((m) => { const at = document.createRange(); at.setStart(n, m.index); at.setEnd(n, m.index + m[0].length); return [m[0], Math.round(at.getBoundingClientRect().left)]; }); });
      ok(order.length > 3 && order.every((x, i) => !i || x[1] > order[i - 1][1]), title + ' is out of order: ' + JSON.stringify(order));
    }
  });
  await check('every passage can be reached by keys, though they come two hundred at a time, and the one in view is shown in its place', async () => {
    await type('lantern quay'); await page.locator('[data-kind=words]').click(); const all = () => page.locator('#finder .fi-hit').count(); ok(await all() < 100, 'all are drawn at once');
    await waitForCondition(async () => { await page.keyboard.press('PageDown'); return await page.locator('#finder [aria-selected=true]').getAttribute('data-i') === '230'; }, 'the last is not reached');
    const r = await page.evaluate(() => { const a = document.querySelector('#finder [aria-selected=true]').getBoundingClientRect(), b = document.querySelector('.fi-list').getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; }); ok(r, 'it is out of sight');
    ok(/lantern/.test(await seen()), 'it is not shown');
  });
  await check('in the smallest window everything is inside it, and what was found shows in its line', async () => {
    const was = page.viewportSize(), wrong = [];
    for (const size of [{ width: 600, height: 800 }, { width: 600, height: 480 }]) {
      await page.setViewportSize(size); await type('');
      const aside = await page.evaluate(() => { const body = document.querySelector('.fi-body'); body.classList.add('alone'); return [body, body.querySelector('.fi-list')].map((e) => e.scrollWidth - e.clientWidth); }); if (Math.max(...aside) > 1) wrong.push(`before you type it runs ${aside} sideways at ${size.width}x${size.height}`);
      await type('lantern'); await type('quay'); await page.waitForSelector('.fi-line mark'); await page.waitForSelector('.fi-see .fi-text');
      wrong.push(...await page.evaluate(async (at) => {
        const html = document.documentElement, theme = html.dataset.theme, out = [], box = (e) => e.getBoundingClientRect();
        for (const t of [...document.querySelectorAll('link[href*="themes/"]')].map((l) => /themes\/([\w-]+)\/theme\.css/.exec(l.getAttribute('href'))?.[1]).filter(Boolean)) {
          html.dataset.theme = t; await document.fonts.ready; await new Promise((r) => requestAnimationFrame(r)); const see = document.querySelector('.fi-see'), edge = box([...document.querySelectorAll('.fi-field .word:not([hidden])')].at(-1)).right; see.querySelector('.fi-title').textContent = 'Correspondences';
          for (const e of document.querySelectorAll('.fi-field, .fi-field .word:not([hidden]), .fi-group, .fi-body > *')) if (box(e).right > innerWidth) out.push(`${t} ${at}: ${e.className} ${e.textContent.slice(0, 12)} ends at ${Math.round(box(e).right)}`);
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
  await check('the line under the chosen row is as long as the row, also when the window gets another width', async () => {
    const was = page.viewportSize(), off = () => page.evaluate(() => { const r = document.querySelector('.fi-hit[aria-selected=true] .fi-hand'), line = r?.querySelector('svg g'); return line ? Math.abs(line.getBoundingClientRect().width - r.getBoundingClientRect().width) : 1e3; });
    await type('lantern'); await waitForCondition(async () => await off() < 24, 'it is not as long as its row');
    await post('/api/notes/file', { path: 'Zephyr log.md', content: 'Wind.\n' }); await waitForCondition(async () => /^Zephyr/.test((await type('zephyr'))[0]), 'the note is not found'); await waitForCondition(() => page.evaluate(() => { const row = document.querySelector('.fi-hit[aria-selected=true]'), leaf = row?.querySelector('.fi-hand path[fill-opacity]'); return /^Zephyr/.test(row?.textContent) && leaf && leaf.getBoundingClientRect().left - row.getBoundingClientRect().left < 60; }), 'the leaves are not under a word that begins the row');
    for (const width of [900, 700, 1600]) { await page.setViewportSize({ width, height: 800 }); await waitForCondition(async () => await off() < 24, `${width} wide it is not as long as its row`); }
    await page.setViewportSize(was);
  });
  await check('rapid typing settles to one underline on the chosen row and fits the short list', async () => {
    const inp = page.locator('#finder input');
    await inp.fill('');
    await inp.type('lantern', { delay: 5 });
    await waitForCondition(() => page.evaluate(() => {
      const hands = document.querySelectorAll('#finder .fi-hand');
      const sel = document.querySelector('#finder .fi-hit[aria-selected=true]');
      const list = document.querySelector('#finder .fi-list');
      return hands.length === 1 && sel?.contains(hands[0]) && Boolean(hands[0].querySelector('svg'))
        && (!list.classList.contains('fi-short') || list.scrollHeight <= list.clientHeight + 2);
    }), 'rapid typing left stale underlines or overflowed short list');
  });
  await check('Enter straight after typing opens what was typed, not what was there before', async () => {
    await type('field notes'); await page.locator('#finder input').evaluate((i) => { i.value = 'cafe'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await page.waitForSelector('.page.reader'); ok(/cafe/.test(await page.evaluate(() => location.hash)), await page.evaluate(() => location.hash));
  });
  await check('narrowing to one kind shows all of that kind', async () => {
    await type('lantern'); const chip = page.locator('.fi-group', { hasText: 'Notes' }); await chip.click(); const r = await rows(); ok(r.length === 1 && /pier/.test(r[0]), r.join(' / '));
    await page.locator('.fi-back button', { hasText: 'Everything' }).click();
  });
  await check('Enter opens the very paragraph', async () => {
    await type('anchorage'); await page.locator('#finder input').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.page.reader .blk'); ok(await page.locator('#finder').isHidden(), 'it stays open');
    await waitForCondition(() => page.evaluate(() => { const b = [...document.querySelectorAll('.page.reader .blk')].find((x) => /anchorage/.test(x.textContent.replaceAll('\u00AD', ''))), r = b && b.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; }), 'the paragraph is not in view');
  });
});
