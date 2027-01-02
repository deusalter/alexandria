#!/usr/bin/env node
// Adding many files at once (docs/design/frame.md): they are counted down above the shelf, can be stopped, and what
// could not be added stays in a list with what can be done about it.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, waitForCondition, importEpubApi, nav } from './ui-harness.mjs';
import { inLanes } from './helpers/lanes.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-adding-')), put = (name, what) => { const at = path.join(dir, name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, what); return at; };
const words = (title) => `# ${title}\n\nThe tide went out past the last marker, and ${title} was read aloud on the sand until the light was gone.\n`;
const browser = await launchBrowser(), pageErrors = [];
put('broken.epub', 'this is not a book');

// First what is added to an empty Library, one thing after another; beside it, what you were doing there meanwhile, and a disk that is away.
await inLanes(runner.check, [/^(a page you are reading|files dropped|the keyboard stays on Read|a menu above|books on a disk|when the disk|a book you add|what was still asked|it is not said once)/], async (check, after, early) => {
  const srv = await startRealServer(); after(() => srv.stop());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv); page.on('pageerror', (e) => pageErrors.push(e.message));
  const works = async () => (await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json()).works, queue = async () => (await (await fetch(srv.baseUrl + '/api/import', { headers: srv.headers })).json()).items;
  const files = page.locator('.lib-picker').first(), folder = page.locator('.lib-picker').nth(1), line = page.locator('.adding'), rows = page.locator('.adding-row'), on = (n) => waitForCondition(async () => await page.locator('.shelf [role=option]:not(.offered)').count() >= n && !await line.isVisible(), `not ${n} on the shelf`, 20000);
  const reads = (rx, what) => waitForCondition(async () => rx.test(await line.innerText().catch(() => '')), what + ': ' + rx, 15000);

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.lib-start');
  if (early) { for (const title of ['Ebb', 'Flood', 'Slack']) await importEpubApi(srv.baseUrl, createSampleEpub({ title }), title + '.epub'); await on(3); } // some are there already
  await check('several files of several kinds are added to an empty Library, and names keep their letters', async () => {
    await files.setInputFiles([put('Études d’été.txt', 'La mer se retirait.\n\nNous avons lu jusqu’au soir, et personne ne parlait.'), put('Field Notes.md', words('Field Notes')), put('soundings.epub', createSampleEpub())]);
    await on(3); const all = await works(); ok(all.length === 3 && all.some((w) => /Études d’été/.test(w.title)), all.map((w) => w.title).join(' / ')); ok(await page.locator('.lib-start').count() === 0, 'it still says there is nothing');
    await waitForCondition(async () => (await queue()).length === 0, 'the queue keeps what is done');
  });
  await check('what you have already, and what cannot be read, is asked about; the rest goes on', async () => {
    await files.setInputFiles([path.join(dir, 'soundings.epub'), put('broken.epub', 'this is not a book'), put('broken.pdf', 'not a pdf either'), put('Third.md', words('Third'))]);
    await reads(/^3 not added$/, 'the line'); ok((await works()).length === 4, 'the third is not there'); await page.locator('.adding > .word').first().click();
    let said = []; await waitForCondition(async () => { said = await rows.allInnerTexts(); return said.length === 3 && /soundings\.epub\s+You have this already\.\s+Leave it\s+Replace\s+Keep both/.test(said[0]) && /broken\.epub\s+\S.*\s+Leave it$/s.test(said[1]) && !/Try again/.test(said[1]) && /broken\.pdf\s+\S.*\s+Leave it$/s.test(said[2]) && !/Try again/.test(said[2]); }, 'the list does not say so: ' + JSON.stringify(said)); // the shelf may be drawn again while it is read
    let b; await waitForCondition(async () => (b = await page.locator('.adding-list').boundingBox()), 'the list is not there'); ok(b.x >= 0 && b.x + b.width <= 1280 && b.y + b.height <= 800, 'the list leaves the window');
    await rows.filter({ hasText: 'broken.pdf' }).getByRole('button', { name: 'Leave it' }).click(); await reads(/^2 not added/, 'two are left');
  });
  await check('an answer that comes late does not stand over what has happened since', async () => {
    const row = (name) => rows.filter({ hasText: name }), idOf = async (name) => (await queue()).find((x) => x.filename === name).id, later = async (name, how) => page.route('**/api/import/' + await idOf(name), how);
    // A missing local file (404) is retryable, unlike a corrupt file.
    const slowFile = path.join(srv.archiveDir, 'Slow Hold.md'), goneFile = path.join(srv.archiveDir, 'gone.md');
    fs.writeFileSync(slowFile, words('Slow Hold') + Array.from({ length: 30000 }, (_, i) => `Line ${i} of Slow Hold.\n`).join('\n'));
    fs.writeFileSync(goneFile, words('Gone'));
    const enq = await fetch(srv.baseUrl + '/api/import/queue', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: ['Slow Hold.md', 'gone.md'] }) });
    ok(enq.status === 202, 'enqueue paths: ' + enq.status);
    fs.unlinkSync(goneFile);
    await waitForCondition(async () => (await queue()).find((x) => x.filename === 'gone.md')?.state === 'failed', 'gone.md did not fail', 20000);
    await page.evaluate(async () => (await import('/ui/js/adding.js')).goOnAdding());
    await waitForCondition(async () => await row('gone.md').getByRole('button', { name: 'Try again' }).isVisible(), 'missing file offers Try again');
    const goneId = await idOf('gone.md'); // tried again, it has failed once more before the page hears that it is tried
    await later('gone.md', async (route) => { const said = await route.fetch(); await waitForCondition(async () => (await queue()).find((x) => x.id === goneId)?.state === 'failed', 'it does not fail again'); await page.waitForTimeout(40); await route.fulfill({ response: said }); });
    let heard = page.waitForResponse((r) => r.url().endsWith(goneId)); await row('gone.md').getByRole('button', { name: 'Try again' }).click(); await heard; await page.waitForTimeout(400); await page.unroute('**/api/import/' + goneId);
    await reads(/^3 not added/, 'it is tried without end');
    await row('gone.md').getByRole('button', { name: 'Leave it' }).click(); await reads(/^2 not added/, 'gone.md dismissed');
    const slowWork = (await works()).find((w) => w.title === 'Slow Hold');
    if (slowWork) { await fetch(srv.baseUrl + '/api/works/' + slowWork.id, { method: 'DELETE', headers: srv.headers }); await waitForCondition(async () => !(await works()).some((w) => w.id === slowWork.id), 'slow work removed'); }
    fs.rmSync(slowFile, { force: true });
    await files.setInputFiles(path.join(dir, 'Third.md')); await reads(/^3 not added/, 'the third is not asked about'); await page.waitForTimeout(500); // nobody listens to the queue any more
    const third = await idOf('Third.md'); let go; const held = new Promise((r) => { go = r; }); // you say Replace, it takes long, and you let it go
    await later('Third.md', async (route) => { if (route.request().postDataJSON().action === 'replace') await held; await route.continue(); });
    await row('Third.md').getByRole('button', { name: 'Replace' }).click(); await row('Third.md').getByRole('button', { name: 'Leave it' }).click(); await waitForCondition(async () => !(await queue()).some((x) => x.id === third), 'it is still in the queue');
    heard = page.waitForResponse((r) => r.url().endsWith(third) && r.request().postDataJSON().action === 'replace'); go(); ok((await heard).status() === 404, 'it could still be replaced'); await page.waitForTimeout(400); await page.unroute('**/api/import/' + third);
    ok(await row('Third.md').count() === 0 && /^2 not added/.test(await line.innerText()), 'it is back: ' + await line.innerText());
  });
  await check('Keep both adds it beside the other; Leave it lets it go; Esc closes the list', async () => {
    await page.keyboard.press('Escape'); ok(await page.locator('.adding-list').isHidden() && await page.evaluate(() => document.activeElement.closest('.adding') !== null), 'Esc'); await page.locator('.adding > .word').first().click();
    await rows.filter({ hasText: 'soundings' }).getByRole('button', { name: 'Keep both' }).click(); await reads(/^1 not added/, 'one is left'); await waitForCondition(async () => (await works()).filter((w) => /Northern Soundings/.test(w.title)).length === 2, 'there are not two');
    await rows.filter({ hasText: 'broken' }).getByRole('button', { name: 'Leave it' }).click(); await on(5); ok((await queue()).length === 0, 'it is still in the queue'); ok(await page.evaluate(() => document.activeElement.classList.contains('lib-import')), 'the keyboard is left nowhere');
  });
  await check('a folder is a collection, folders inside it included, and other files are left alone', async () => {
    put('Sea books/One Sea.md', words('One Sea')); put('Sea books/more/Two Seas.txt', 'Two seas met there.\n\nNobody could say where the one ended.'); put('Sea books/cover.png', 'x'); put('Sea books/.hidden.md', words('Hidden')); put('Sea books/.obsidian/Notes.md', words('Kept by a program')); put('Sea books/node_modules/pkg/README.md', words('Read me'));
    put('Sea books/Harbour Article.html', '<!doctype html><html><head><title>Harbour Article</title></head><body><h1>Harbour Article</h1><p>A saved web page about tides and breakwaters.</p></body></html>');
    put('Sea books/Harbour Article_files/ad-frame.html', '<!doctype html><html><head><title>Ad Frame</title></head><body><p>Tracker subframe that must not become a book.</p></body></html>');
    await folder.setInputFiles(path.join(dir, 'Sea books')); await on(8); const mine = (await works()).filter((w) => (w.collections || []).includes('Sea books')); ok(mine.length === 3 && !mine.some((w) => /Ad Frame/i.test(w.title)), mine.map((w) => w.title).join());
    if (await nav.isRailOpen(page)) {
      ok(await page.locator('#rail-here .rh-item', { hasText: 'Sea books' }).count() === 1, 'the collection cannot be chosen');
    } else {
      await page.locator('.lib-lead .menu-word button').first().click(); ok(await page.locator('.menu-list [role=menuitemradio]', { hasText: 'Sea books' }).count() === 1, 'the collection cannot be chosen'); await page.keyboard.press('Escape');
    }
  });
  await check('marks from another reader come with the folder, after their book; another program’s own files stay out', async () => {
    const said = 'The tide went out past the last marker, and Zeal was read aloud on the sand until the light was gone.';
    put('Reader/Zeal.md', words('Zeal')); put('Reader/package.json', '{"name":"x","version":"1.0.0"}'); put('Reader/init.lua', 'return {}');
    put('Reader/A/metadata.md.lua', `return {\n    ["annotations"] = {\n        [1] = { ["datetime"] = "2024-03-05 21:14:09", ["drawer"] = "lighten", ["note"] = "Aloud.", ["text"] = "${said}" },\n    },\n    ["doc_props"] = { ["title"] = "Zeal" },\n}\n`);
    await folder.setInputFiles(path.join(dir, 'Reader')); await waitForCondition(async () => /1 highlight placed in 1 book\.$/.test(await page.locator('#toast').innerText()), 'it is not said', 20000);
    ok((await queue()).length === 0 && await line.isHidden(), 'something was not added: ' + (await queue()).map((x) => x.filename)); const { id } = (await works()).find((w) => w.title === 'Zeal'); ok(/"note":"Aloud\."/.test(fs.readFileSync(path.join(srv.archiveDir, 'notes', id + '.jsonl'), 'utf8')), 'the note is not in the book');
  });
  await check('the word after highlights says what was added and what was here already', async () => {
    const mark = (n, text, extra) => `        [${n}] = { ["datetime"] = "2024-03-05 21:14:09", ["drawer"] = "lighten", ${extra}["text"] = "${text}" },\n`;
    put('Again/A/metadata.md.lua', `return {\n    ["annotations"] = {\n${mark(1, 'The tide went out past the last marker, and Zeal was read aloud on the sand until the light was gone.', '["note"] = "Aloud.", ')}${mark(2, 'was read aloud on the sand until the light was gone', '')}    },\n    ["doc_props"] = { ["title"] = "Zeal" },\n}\n`);
    await folder.setInputFiles(path.join(dir, 'Again')); await waitForCondition(async () => /1 highlight placed in 1 book\. 1 was here already\./.test(await page.locator('#toast').innerText()), 'it is not said', 20000);
  });
  await check('Stop stops, and what was added stays', async () => {
    const before = (await works()).length; await files.setInputFiles(Array.from({ length: 40 }, (_, i) => put(`many/Paper ${i + 1}.md`, words(`Paper ${i + 1}`)))); await reads(/^Adding, \d+ left\s+Stop$/, 'the count'); await page.locator('.adding .word', { hasText: 'Stop' }).click();
    await waitForCondition(async () => !await line.isVisible() && (await queue()).length === 0, 'it goes on', 20000); const n = (await works()).length; await page.waitForTimeout(500); ok((await works()).length === n && n < before + 40, `${n - before} of 40 were added`);
  });
  // Files of another window that take their time: what comes after them waits.
  const send = (title) => fetch(srv.baseUrl + '/api/import/queue?name=' + encodeURIComponent(title + '.md'), { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/octet-stream' }, body: words(title) + Array.from({ length: 60000 }, (_, i) => `Line ${i} of ${title}, which takes its time.\n`).join('\n') });
  // Afterwards they go from the shelf again: with many books it leaves out what later checks look for.
  const without = async (rx) => { for (const w of (await works()).filter((w) => rx.test(w.title))) await fetch(srv.baseUrl + '/api/works/' + w.id, { method: 'DELETE', headers: srv.headers }); await waitForCondition(async () => !(await page.locator('.shelf [role=option]').allInnerTexts()).some((t) => /Large/.test(t)) && !(await works()).some((w) => rx.test(w.title)), 'they are still there', 15000); };
  await check('Stop stops, also when the server has let a file go before it answers that it has it', async () => {
    // Others, sent by another window, keep the server busy, so the one from this page waits behind them. First the page hears that it
    // waits, and then that it does not; the second time it hears the queue only after Stop, and knows of the file from the answer alone.
    for (const which of ['heard', 'unheard']) {
      const name = `Behind the ${which}`; let answer; const held = new Promise((r) => { answer = r; });
      const holds = async (route) => { const said = await route.fetch(); await held; await route.fulfill({ response: said }); }, deaf = (route) => route.abort();
      if (which === 'unheard') await page.route('**/api/import/events', deaf); await page.route('**/api/import/queue?**', holds);
      try {
        await Promise.all(Array.from({ length: 8 }, (_, i) => send(`Large ${which} ${i}`))); await files.setInputFiles(put(name + '.md', words(name)));
        await waitForCondition(async () => (await queue()).some((x) => x.filename === name + '.md'), which + ': the server does not have it'); if (which === 'heard') await reads(/^Adding, [2-9] left\s+Stop$/, 'the queue is not heard');
        await page.locator('.adding .word', { hasText: 'Stop' }).click(); await waitForCondition(async () => !(await queue()).some((x) => /^(waiting|reading)$/.test(x.state)), which + ': the server goes on', 20000); ok(!(await works()).some((w) => w.title === name), which + ': it was not stopped in time');
        const heard = page.waitForResponse((r) => r.url().includes('/api/import/queue?')); await page.waitForTimeout(200); answer(); await heard;
        await waitForCondition(async () => !await line.isVisible(), 'over', 8000).catch(async () => { throw new Error(which + ': it still says ' + await line.innerText()); }); await page.waitForTimeout(500); ok(!await line.isVisible(), which + ': it goes on');
      } finally { answer(); await page.unroute('**/api/import/events', deaf); await page.unroute('**/api/import/queue?**', holds); }
    }
    // Those that were read before Stop, while the page did not hear, would be told of in the next check.
    for (const x of await queue()) await fetch(srv.baseUrl + '/api/import/' + x.id, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'dismiss' }) }); ok(!(await queue()).length, 'the queue is not empty');
    ok(!(await works()).some((w) => /^Behind the /.test(w.title)), 'it was added'); await without(/^Large /);
  });
  await check('a file you stopped on its way stays out, also when you add another before it is there', async () => {
    let go; const held = new Promise((r) => { go = r; }), holds = async (route) => { if (route.request().url().includes('Stopped')) await held; await route.continue(); };
    await page.route('**/api/import/queue?**', holds); await files.setInputFiles(put('Stopped.md', words('Stopped'))); await reads(/^Adding…\s+Stop$/, 'the line');
    const there = async title => (await works()).some(w => w.title === title);
    try {
      await page.locator('.adding .word', { hasText: 'Stop' }).click();
      await files.setInputFiles(put('After it.md', words('After it')));
      // Keep the first request outside the server until the second book is on the shelf.
      await waitForCondition(() => there('After it'), 'the one after it is not there', 20000);
      const late = page.waitForResponse(r => r.url().includes('queue?name=Stopped'));
      go();
      ok((await late).status() === 200, 'the stopped file entered the queue');
      await waitForCondition(async () => !await line.isVisible() && (await queue()).length === 0, 'it goes on');
      ok(!await there('Stopped'), 'it was added');
    } finally { go(); await page.unroute('**/api/import/queue?**', holds); }
    await page.waitForTimeout(400);   // what comes later is told of by itself
  });
  await check('elsewhere you are told when it is over, and nothing moves', async () => {
    await page.keyboard.press('4'); await page.waitForFunction(() => location.hash.startsWith('#human-memory') && !document.querySelector('#main .adding'));
    // Everything that is said from here on is kept, so that a failure names it.
    await page.evaluate(() => { const t = document.getElementById('toast'); t.hidden = true; t.textContent = ''; window.said = []; window.hearing = new MutationObserver(() => { if (!t.hidden) window.said.push(t.textContent); }); window.hearing.observe(t, { childList: true, attributes: true }); });
    await files.setInputFiles(put('Later.md', words('Later')));
    await waitForCondition(async () => (await works()).some((w) => w.title === 'Later') && !(await queue()).length, 'it is not added', 30000); // first the thing itself, then what is said of it
    const said = () => page.evaluate(() => [...new Set(window.said)]);
    await waitForCondition(async () => (await said()).includes('1 book added.'), '', 15000).catch(async () => { throw new Error('nothing is said of the one; what was said: ' + JSON.stringify(await said())); });
    await page.evaluate(() => window.hearing.disconnect()); ok(await page.evaluate(() => location.hash.startsWith('#human-memory')), 'it went away');
  });
  await check('a batch whose shelf you left before it was drawn is told of by itself, before the next one', async () => {
    let slowly = true, draw; const drawn = new Promise((r) => { draw = r; }), held = [], slow = async (route) => { if (slowly) { held.push(route.request()); await drawn; } await route.continue().catch(() => {}); };
    await page.locator('#places a[href="#library"]').click(); await page.waitForSelector('.lib-import');
    await page.evaluate(() => { const t = document.getElementById('toast'); t.hidden = true; t.textContent = ''; window.said = []; window.hearing = new MutationObserver(() => { if (!t.hidden) window.said.push(t.textContent); }); window.hearing.observe(t, { childList: true, attributes: true }); });
    await page.route('**/api/corpus**', slow);
    await files.setInputFiles(put('Before.md', words('Before'))); // one: its drawing has begun before the batch is over
    await waitForCondition(async () => (await queue()).length === 0 && !await line.isVisible(), 'not added', 20000);
    await page.waitForTimeout(500); // the batch is over, and its books are still to be drawn
    await page.keyboard.press('4'); await page.waitForFunction(() => location.hash.startsWith('#human-memory'));
    slowly = false; // what is asked from here on is answered at once
    await files.setInputFiles([1, 2].map((n) => put(`After it ${n}.md`, words(`After it ${n}`))));
    await waitForCondition(async () => (await works()).filter((w) => /^After it \d$/.test(w.title)).length === 2, 'the two are not added', 20000);
    ok(held.length, 'nothing was held back'); draw(); await Promise.all(held.map(async (r) => (await r.response())?.finished()));
    await waitForCondition(async () => (await page.evaluate(() => window.said)).some((t) => /^2 books added\.$/.test(t)), 'nothing is said of the two', 15000);
    await page.waitForTimeout(500); // the slow drawing has ended by now
    const said = await page.evaluate(() => { window.hearing.disconnect(); return [...new Set(window.said)]; });
    await page.unroute('**/api/corpus**', slow);
    ok(said.filter((t) => / added\.$/.test(t)).join(' | ') === '1 book added. | 2 books added.', said.join(' | '));
  });
  await check('a page you are reading is left alone, with the note you are writing', async () => {
    await page.locator('#places a[href="#reader"]').click(); await page.waitForSelector('.page.reader .blk'); await page.locator('.page.reader .blk').last().dblclick({ position: { x: 30, y: 10 } }); await page.keyboard.press('n'); await page.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await page.keyboard.type('Half a th'); await page.evaluate(() => { document.activeElement.mine = true; }); await files.setInputFiles([1, 2, 3].map((n) => put(`While reading ${n}.md`, words(`While reading ${n}`))));
    await waitForCondition(async () => /^3 books added\.$/.test(await page.locator('#toast').innerText()), 'nothing is said', 20000); await page.keyboard.type('ought'); ok(await page.evaluate(() => document.activeElement.mine === true && document.activeElement.innerText === 'Half a thought'), 'the note was taken from under your hands');
    await page.keyboard.press('Escape');
  });
  await check('files dropped on the details of a book are added too, and you are told', async () => {
    const [{ id }] = await works(); await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library/${id}/details`); await page.waitForSelector('#bs-note');
    await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(['# Dropped\n\nIt fell from the sky, and nobody asked whose it was.\n'], 'Dropped.md')); document.querySelector('.page.details').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); });
    await waitForCondition(async () => /^1 book added\.$/.test(await page.locator('#toast').innerText()), 'nothing is said', 15000); ok(await page.locator('#bs-note').isVisible(), 'the details were closed'); ok((await works()).some((w) => w.title === 'Dropped'), 'it is not there');
    await page.click('#bs-note'); await page.keyboard.type('Written after they came.'); await page.press('#bs-note', 'Tab'); await waitForCondition(async () => (await works()).some((w) => w.note === 'Written after they came.'), 'the note is not kept');
    await page.keyboard.press('Escape'); await waitForCondition(async () => /Written after they came/.test(await page.locator('.lib-flap').innerText()), 'the Library shows the book as it was before');
    await page.locator('.lib-flap a.lib-about').click(); await page.waitForSelector('#bs-note'); ok(await page.inputValue('#bs-note') === 'Written after they came.', 'and so do its details'); await page.keyboard.press('Escape'); await page.waitForSelector('.lib-lead .menu-word');
  });
  await check('the keyboard stays on Read while the shelf is drawn again, and the list lies over the books', async () => {
    await page.locator('.lib-flap .lib-about').focus(); const n = (await works()).length; await files.setInputFiles([put('Two more, one.md', words('Two more, one')), put('Two more, two.md', words('Two more, two')), path.join(dir, 'broken.epub')]);
    await reads(/^1 not added$/, 'the line'); await waitForCondition(async () => await page.locator('.shelf [role=option]').count() === n + 2, 'they are not on the shelf'); await page.waitForTimeout(400); ok(await page.evaluate(() => document.activeElement.matches('.lib-flap .lib-about')), 'the keyboard is left nowhere');
    let more = n + 2; for (const at of ['.lib-flap a.lib-about', '.lib-lead .menu-word:last-of-type button']) { await page.locator(at).focus(); more++; await files.setInputFiles(put(`Now ${more}.md`, words(`Now ${more}`))); await waitForCondition(async () => await page.locator('.shelf [role=option]').count() === more, 'it is not on the shelf'); await page.waitForTimeout(400); ok(await page.evaluate((at) => document.activeElement.matches(at), at), 'the keyboard has left ' + at); }
    await page.locator('.adding > .word').first().click(); ok(await page.evaluate(() => Number(getComputedStyle(document.querySelector('.lib-lead')).zIndex) > 20), 'a book can lie over it'); await rows.getByRole('button', { name: 'Leave it' }).click(); await waitForCondition(async () => !await line.isVisible(), 'the row stays');
  });
  await check('a menu above the shelf stays open while books arrive, and they stand there once you have chosen', async () => {
    const folded = await nav.isRailOpen(page);
    if (folded) await nav.hide(page);
    try {
      const menu = page.locator('.menu-list[role=menu]'), shelf = () => page.locator('.shelf [role=option]').count(), n = await shelf();
      const comes = async (name) => { const there = (await works()).length; await files.setInputFiles(put(name + '.md', words(name))); await waitForCondition(async () => (await works()).length === there + 1 && !await line.isVisible(), name + ' is not added', 20000); await page.waitForTimeout(700); };
      await page.locator('.lib-lead .menu-word:last-of-type button').click(); await page.keyboard.press('ArrowDown'); const row = await page.evaluate(() => document.activeElement.textContent);
      await comes('While a menu is open'); ok(await menu.isVisible() && await page.evaluate(() => document.activeElement.textContent) === row, 'the menu is gone, or the row you were on');
      await page.keyboard.press('Enter'); await waitForCondition(async () => await shelf() === n + 1, 'it is not on the shelf after you chose');
      ok((await page.locator('.lib-lead .menu-word:last-of-type button').textContent()).trim().endsWith(': ' + row.trim()), 'what you chose is not taken');
      await page.locator('.lib-lead .menu-word:last-of-type button').click(); await comes('While it is open again'); await page.keyboard.press('Escape');
      await waitForCondition(async () => await shelf() === n + 2, 'it is not on the shelf after Esc'); ok(await page.evaluate(() => document.activeElement.matches('.lib-lead .menu-word:last-of-type button')), 'the keyboard has left the button');
    } finally { if (folded) await nav.show(page); }
  });
  // Near the end: with so many books the shelf is a bookcase, and the strip under it shows no note.
  const shelf = path.join(srv.archiveDir, 'Sea shelf'); let before = 0;
  await check('books on a disk that is unplugged wait for it, and the line says so', async () => {
    before = (await works()).length;
    fs.mkdirSync(shelf); for (let i = 1; i <= 30; i++) fs.writeFileSync(path.join(shelf, `Log ${i}.md`), words(`Log ${i}`));
    const asked = await fetch(srv.baseUrl + '/api/import/queue', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: 'Sea shelf' }) }); ok(asked.status === 202, `${asked.status}`);
    await waitForCondition(async () => { try { fs.renameSync(shelf, shelf + ' away'); return true; } catch { return false; } }, 'it cannot be taken away');
    let hears; const held = new Promise((go) => { hears = go; }); await page.route('**/api/import/events*', async (route) => { await held; await route.continue(); }); // the first answer is enough for it
    await page.reload({ waitUntil: 'load' }); await reads(/^“Sea shelf” cannot be found\. \d+ books wait for it\.\s+Stop$/, 'the line'); hears();
    const was = page.viewportSize(); await page.setViewportSize({ width: 900, height: 800 }); await line.getByRole('button').first().click();
    const at = await page.locator('.adding-list').boundingBox(); ok(at && at.x >= 0 && at.x + at.width <= 900, 'the list is cut off in a narrow window: ' + JSON.stringify(at)); await page.keyboard.press('Escape'); await page.setViewportSize(was);
    const said = await page.evaluate(async () => { const { cannotBeFound } = await import('/ui/js/adding.js'), one = { name: 'Sea', count: 1, books: true }; return [[one], [{ ...one, books: false }], [{ ...one, count: 2400 }, { name: 'Land', count: 3, books: false }], [{ ...one, name: 'Old laptop, books from the years in Lisbon and after' }], [one, one, one]].map(cannotBeFound); });
    ok(said.join(' | ') === '“Sea” cannot be found. 1 book waits for it. | “Sea” cannot be found. 1 file waits for it. | “Sea” and “Land” cannot be found. 2,403 files wait for them. | “Old laptop, books fro…on and after” cannot be found. 1 book waits for it. | 3 folders cannot be found. 3 books wait for them.', said.join(' | '));
  });
  await check('when the disk is back they go on by themselves, and the line goes', async () => {
    await waitForCondition(async () => { try { fs.renameSync(shelf + ' away', shelf); return true; } catch { return false; } }, 'it cannot be put back');
    await waitForCondition(async () => (await works()).length === before + 30, 'they do not come', 40000); await waitForCondition(async () => !await line.isVisible(), 'the line stays');
  });
  await check('a book you add with none chosen is taken in hand and scrolled to, while one from outside moves nothing', async () => {
    // Open the large shelf (~45 books) cleanly with no book chosen and move the cursor down with arrows.
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.shelf [role=option][data-cursor=true]');
    ok(await page.locator('.shelf [aria-selected=true]').count() === 0 && await page.locator('.lib-flap').isHidden(), 'no book should be chosen on arrival');
    await page.locator('.shelf').focus();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    const scroller = () => page.evaluate(() => { const s = document.querySelector('.shelf'); return s.scrollHeight > s.clientHeight ? s.scrollTop : (s.querySelector('.st-case, .plain-shelf')?.scrollTop || 0); });
    const cursorId = () => page.evaluate(() => document.querySelector('.shelf [data-cursor=true]')?.id || null);
    const beforeCursor = await cursorId(), beforeCount = (await works()).length, beforeTop = await scroller();
    ok(beforeCursor, 'cursor is set on the large shelf');

    // A book arriving from outside (sync / another program) moves nothing and opens no panel.
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Outside Arrival', author: 'Sync Hand' }), 'outside-arrival.epub');
    await waitForCondition(async () => (await works()).length === beforeCount + 1 && await page.evaluate((n) => window.ALEXANDRIA.works.length >= n, beforeCount + 1), 'outside book did not reach the open Library', 15000);
    await page.waitForTimeout(400);
    ok(await page.locator('.shelf [aria-selected=true]').count() === 0 && await page.locator('.lib-flap').isHidden(), 'outside arrival must not open the panel or choose a book');
    ok(await cursorId() === beforeCursor, `outside arrival moved cursor from ${beforeCursor} to ${await cursorId()}`);
    ok(Math.abs((await scroller()) - beforeTop) <= 4, 'outside arrival moved the shelf scroll');

    // A book added by the person (via Add / file picker) is always chosen, scrolled into view, and shown in its panel.
    await files.setInputFiles(put('Zebra Harbour.md', words('Zebra Harbour')));
    await waitForCondition(async () => (await page.locator('.lib-flap:not([hidden]) .lib-title').textContent().catch(() => ''))?.includes('Zebra Harbour'), 'added book panel did not open', 20000);
    const added = await page.evaluate(() => {
      const sel = document.querySelector('.shelf [aria-selected=true]');
      const s = document.querySelector('.shelf'), sr = s?.getBoundingClientRect(), br = sel?.getBoundingClientRect();
      return {
        label: sel?.getAttribute('aria-label') || '',
        inView: Boolean(sr && br && br.height > 10 && br.top >= sr.top - 4 && br.bottom <= sr.bottom + 4),
      };
    });
    ok(added.label.includes('Zebra Harbour'), 'added book is not chosen on the shelf: ' + added.label);
    ok(added.inView, 'added book was not scrolled into view on the large shelf');
  });
  await check('what was still asked when the window closed is asked again', async () => {
    await files.setInputFiles(path.join(dir, 'broken.epub')); await waitForCondition(async () => (await queue()).some((x) => x.state === 'failed'), 'it did not fail'); await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`); await reads(/^1 not added$/, 'the line');
  });
  await check('it is not said once more on another page, each time the app is opened', async () => {
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings`); await page.waitForSelector('.page.settings');
    // Something that comes now is told, and what was left before is not told with it.
    await page.evaluate(() => { window.saw = []; new MutationObserver(() => window.saw.push(document.querySelector('#toast').innerText)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }); });
    await page.waitForTimeout(900); ok(!(await page.evaluate(() => window.saw.join('|') + document.querySelector('#toast').innerText)), 'it is said again: ' + await page.locator('#toast').innerText());
    await files.setInputFiles(path.join(dir, 'broken.epub')); await waitForCondition(async () => /^1 not added\.$/.test(await page.locator('#toast').innerText()), 'a new one is not told: ' + await page.locator('#toast').innerText(), 20000);
  });
});
await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
await browser.close(); fs.rmSync(dir, { recursive: true, force: true });
process.exit(runner.finish() ? 1 : 0);
