#!/usr/bin/env node
// Search, small things of an ordinary week: a part of a place is found with the name of the place, the kind you chose to look in
// holds while you go on typing, the mouse does not take the keyboard away, and quoted words are looked for and not made a note.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = []; let srv = null, browser = null, page = null;
const send = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(r.ok, `${url}: ${r.status}`); return r.json(); };
const field = '#finder input';
const settled = () => page.waitForFunction(() => document.querySelector('#hits')?.getAttribute('aria-busy') === 'false');
/** What stands in the list for some words: "Group: name, place". */
const find = async (words) => { await page.fill(field, words); await settled(); return page.evaluate(() => { let group = ''; return [...document.querySelectorAll('#hits > *')].flatMap((x) => { if (x.matches('.fi-group')) { group = x.textContent; return []; } return x.matches('.fi-hit') ? [`${group}: ${[...x.querySelectorAll('.fi-name, .fi-line, .fi-under')].map((y) => y.textContent).join(', ')}`] : []; }); }); };
const search = async () => { await page.keyboard.press('Control+k'); await page.waitForSelector(field); };

try {
  srv = await startRealServer(); browser = await launchBrowser();
  const { manuscript } = await send('POST', '/api/manuscripts', { title: 'Tidal', kind: 'essay' }); await send('POST', '/api/manuscripts', { title: 'The Sea', kind: 'essay' }); await send('PUT', `/api/manuscripts/${manuscript.id}/chapters/1`, { title: 'First', text: 'The lantern stood on the quay.' });
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Long Quay', author: 'Ada Wick', chapters: [{ title: 'One', body: ['A lantern hung over the quay.', 'Nothing else was lit.', 'Then a lantern went by.'] }, { title: 'Two', body: ['The lanterns were put out.'] }] }), 'quay.epub');
  await send('POST', '/api/notes/file', { path: 'Lantern oil.md', content: 'Buy more of it.\n' }); for (const i of [1, 2, 3, 4, 5]) await send('POST', '/api/notes/file', { path: `Trade ${i}.md`, content: 'The export went on.\n' }); await send('POST', '/api/notes/file', { path: 'Wicks.md', content: 'A lantern needs one.\n' });
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  page = await c.newPage(); page.setDefaultTimeout(patient(9000)); page.on('pageerror', (e) => errors.push(e.message)); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`); await page.waitForSelector('.page');

  await runner.check('recent notes and research arriving during the first letter leave one result list to draw', async () => {
    const p = await c.newPage();
    try {
      await p.goto(page.url());
      await p.waitForSelector('.page.library');
      const reply = await p.evaluate(async () => {
        const { searchFor } = await import('/ui/js/search.js');
        const native = window.fetch, later = window.setTimeout;
        let release;
        const read = new Promise(resolve => { release = resolve; });
        window.fetch = (url, init) => url === '/api/scholar/for-search'
          ? Promise.resolve({ ok: true, headers: new Headers({ 'content-type': 'application/json' }),
              json: async () => { release(); return { lines: [], sources: [], projects: [{ id: 'tide', title: 'Tidal pools', count: 2 }] }; } })
          : native(url, init);
        searchFor(true);
        const input = document.querySelector('#finder input');
        let draw;
        window.setTimeout = (fn, ms) => (ms <= 50 ? (draw = fn, -1) : later(fn, ms));
        input.value = 't';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        window.setTimeout = later;
        await read;
        await new Promise(requestAnimationFrame);
        const early = document.querySelectorAll('#hits .fi-hit mark').length;
        draw(); // the list stands once the names of the notes are read too
        for (const end = performance.now() + 8000; !document.querySelector('#hits').textContent && performance.now() < end;) await new Promise(requestAnimationFrame);
        return { early, text: document.querySelector('#hits').textContent };
      });
      assert.equal(reply.early, 0);
      assert.match(reply.text, /Tidal pools/);
    } finally { await p.close(); }
  });

  await runner.check('an untouched archive opens on the field, commands have their own page, and Back keeps the query', async () => {
    await search();
    assert.equal(await page.locator('.fi-hit').count(), 0);
    assert.equal(await page.locator('.fi-none').count(), 0);
    const box = () => page.locator(field).boundingBox(), start = await box();
    await page.keyboard.press('F2');
    assert.ok((await page.locator('.fi-name').allTextContents()).includes('Sources'));
    await page.keyboard.type('quay'); await settled();
    assert.deepEqual(await box(), start);
    await page.waitForSelector('.fi-sample mark');
    assert.match(await page.locator('.fi-sample').innerText(), /lantern hung/i);
    await page.locator('.fi-browse').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator(field).inputValue(), 'quay');
    await page.locator('.fi-sample').click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/') && location.hash.includes('at='));
    await page.goBack(); await page.waitForSelector('.page.library');
  });
  await runner.check('a part of a place is found with the name of its place or its piece, and not by that name alone', async () => {
    await search();
    for (const [words, row] of [['settings backup', 'Backup, Settings'], ['backup settings', 'Backup, Settings'], ['notes trash', 'Trash, Notes'], ['export tidal', 'Export, Tidal'], ['tidal exp', 'Export, Tidal']]) { const got = await find(words); assert.ok(got.some((x) => x === 'Go and do: ' + row), `${words}: ${got.join(' | ')}`); }
    const small = await find('the export'); assert.ok(!small.some((x) => /Export, The Sea/.test(x)), 'a small word is no name of a piece: ' + small.join(' | ')); const alone = await find('tidal'); assert.ok(!alone.some((x) => /Export/.test(x)), alone.join(' | ')); const settings = await find('settings'); assert.ok(!settings.some((x) => /Backup|About/.test(x)), settings.join(' | '));
  });
  await runner.check('the kind you chose holds for the first letter you type after it, too', async () => {
    await find('lanter'); await page.keyboard.press('Escape'); await search(); await settled(); await page.locator('#finder button.fi-group', { hasText: 'In books' }).click();
    await page.click(field); await page.keyboard.press('End'); await page.keyboard.type('n'); await settled(); assert.match(await page.locator('#finder [aria-pressed=true]').textContent(), /^In books/);
    await find('trad'); await page.fill(field, 'expor'); await settled(); await page.keyboard.press('Escape'); await search(); await settled(); await page.locator('#hits button.fi-group', { hasText: 'Notes' }).click(); await page.keyboard.press('End'); await page.keyboard.type('t'); await settled(); assert.match(await page.locator('#finder [aria-pressed=true]').textContent(), /^Notes/, 'chosen by the row that says all of them');
  });
  await runner.check('the pointer that comes to rest on another row leaves the keyboard where you can type', async () => {
    await find('lantern'); await page.locator('#finder .fi-back button', { hasText: 'Everything' }).click(); await settled(); const rows = page.locator('#hits .fi-hit'), all = await rows.evaluateAll((r) => r.map((x) => x.textContent));
    assert.match(all[0], /^Lantern oil/, 'a title should come before words inside a draft');
    const book = await rows.evaluateAll((r) => r.findIndex((x) => x.querySelector('.fi-cloth') && x.querySelector('.fi-line'))), note = all.findIndex((x) => /Lantern oil/.test(x)); assert.ok(book >= 0 && note >= 0, all.join(' | '));
    await rows.nth(book).hover(); await page.waitForSelector('#finder .whole-book'); await page.focus('#finder .whole-book'); await rows.nth(note).hover(); await page.waitForFunction((n) => document.querySelector(`#hits [data-i="${n}"]`)?.getAttribute('aria-selected') === 'true', note);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'INPUT'); await page.keyboard.press('End'); await page.keyboard.type(' o'); assert.equal(await page.inputValue(field), 'lantern o');
  });
  await runner.check('words in quotation marks that were found are not made a note', async () => {
    await find('"lantern needs"'); await page.keyboard.press('Shift+Enter'); assert.ok(await page.isVisible('#finder')); assert.equal((await (await fetch(srv.baseUrl + '/api/notes/list', { headers: srv.headers })).json()).notes.length, 7);
  });
  await runner.check('a chapter without a title is called by its place in the draft, as in the Studio, after another was moved or removed', async () => {
    const { manuscript: m } = await send('POST', '/api/manuscripts', { title: 'Weir', kind: 'novel' }), texts = { '01': 'The heron stood.', '02': 'The otter swam.', '03': 'The marten slept.' };
    await send('PUT', `/api/manuscripts/${m.id}/draft`, { base: {}, order: [1, 2, 3].map((n) => ({ n, title: '' })), texts });
    const now = await (await fetch(`${srv.baseUrl}/api/manuscripts/${m.id}/draft`, { headers: srv.headers })).json(), base = Object.fromEntries(Object.entries(now.texts).map(([k, v]) => [k, v.rev]));
    await send('PUT', `/api/manuscripts/${m.id}/draft`, { base, order: [3, 2].map((n) => ({ n, title: '' })), texts: { '03': texts['03'], '02': texts['02'] } });
    await page.keyboard.press('Escape'); await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForSelector('.page.settings'); // from a page where you are writing nothing
    await page.waitForFunction((id) => ALEXANDRIA.get(id)?.chapters.map((c) => c.n).join() === '3,2', m.id); await search();
    assert.match((await find('marten')).join(' | '), /Chapter 1, Weir/); assert.match((await find('otter')).join(' | '), /Chapter 2, Weir/);
    assert.deepEqual((await find('chapter 1')).filter((x) => /Weir/.test(x)).map((x) => x.replace(/^[^:]*: /, '')), ['Chapter 1, Weir']);
    const { manuscript: e } = await send('POST', '/api/manuscripts', { title: 'Ferry', kind: 'essay' }); await send('PUT', `/api/manuscripts/${e.id}/draft`, { base: {}, order: [{ n: 1, title: '' }], texts: { '01': 'The ferry left.' } });
    await page.keyboard.press('Escape'); await page.waitForFunction((id) => ALEXANDRIA.get(id)?.chapters.length === 1, e.id); await search(); assert.match((await find('chapter 1')).join(' | '), /Untitled, Chapter 1, Ferry/);
  });
  await runner.check('a complete note title comes before a book with that word in its name', async () => {
    await send('POST', '/api/notes/file', { path: 'Quay.md', content: 'At low tide.\n' });
    await page.keyboard.press('Escape'); await search();
    await find('quay');
    await page.waitForFunction(() => document.querySelector('.fi-hit')?.getAttribute('aria-description') === 'Notes');
    assert.equal(await page.locator('.fi-hit .fi-name').first().textContent(), 'Quay');
    for (const [width, height] of [[1920, 1080], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await find('la');
      assert.ok(await page.locator('#hits').evaluate(el => el.scrollHeight <= el.clientHeight));
      await find('tr');
    }
  });
  await runner.check('the first local answer appears within 60 ms of typing', async () => {
    const times = await page.locator(field).evaluate(input => ['lo', 'lon', 'long', 'long q', 'long qu'].map(q => {
      const start = performance.now();
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const first = document.querySelector('#hits .fi-hit');
      if (!first?.innerText.includes('Long Quay')) throw Error('No immediate book for ' + q);
      return performance.now() - start;
    }));
    assert.ok(times.sort((a, b) => a - b)[2] < 60, times.join(', ') + ' ms');
  });
  await runner.check('redrawing the current page keeps Search open and focused while typing, while changing place closes it', async () => {
    await page.keyboard.press('Escape');
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library');
    await search();
    await page.fill(field, 'quay');
    await settled();
    await page.evaluate(async () => {
      const { redraw } = await import('/ui/js/router.js');
      redraw();
      redraw({ keepScroll: true });
      redraw({ waits: false });
    });
    await page.waitForTimeout(80);
    assert.equal(await page.isVisible('#finder'), true, 'Search must stay open when redraw() runs');
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#finder input')), true, 'focus must stay in the Search field after redraw()');
    await page.keyboard.press('End');
    await page.keyboard.type(' 1');
    assert.equal(await page.inputValue(field), 'quay 1', 'typing must continue uninterrupted after redraw()');

    // Real navigation (go / goPlace) still closes Search.
    await page.evaluate(async () => {
      const { go } = await import('/ui/js/router.js');
      go('#settings/look');
    });
    await page.waitForFunction(() => document.getElementById('finder')?.hidden === true);
    await search();
    await page.evaluate(async () => {
      const { goPlace } = await import('/ui/js/router.js');
      goPlace('settings');
    });
    await page.waitForFunction(() => document.getElementById('finder')?.hidden === true);
  });
  await runner.check('no script error', async () => { assert.deepEqual(errors, []); });
} finally { await browser?.close(); await srv?.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
