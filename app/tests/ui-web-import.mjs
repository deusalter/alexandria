#!/usr/bin/env node
// Web pages as reading (import 8): Add from -> A web page opens one bare line (like Find),
// never reads the clipboard by itself, selects a pasted address, Enter queues it in the same list as files,
// Esc closes it, and a changed page asks with its title + "Changed since. Take the new one?" + Yes / No.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  startRealServer,
  launchBrowser,
  createRunner,
  createSampleEpub,
  importEpubApi,
  waitForCondition,
} from './ui-harness.mjs';
import { importWebPage } from '../server/import/web.mjs';
import { notifyArchiveChanged } from '../server/archive.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const p30 = 'Archival scholars examined coastal notebooks across decades and traced how steady observation revealed weather shifts long before modern instruments arrived on the shore.';
const makePageHtml = (title, extra) =>
  `<!doctype html><html><head><title>${title}</title><meta name="author" content="Clara Lin"></head><body><article><h1>${title}</h1>${Array.from({ length: 10 }, (_, i) => `<p>Section ${i + 1}: ${p30} ${extra}</p>`).join('\n')}</article></body></html>`;

const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-web-'));
let srv = await startRealServer({ archiveDir, keepArchive: true });
const browser = await launchBrowser();
const pageErrors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await authenticateContext(page.context(), srv);
page.on('pageerror', (e) => pageErrors.push(e.message));

try {
  // Seed one saved web book with a personal mark so Library opens on the shelf and we can test "Changed since."
  const saved = await importWebPage(srv.archiveDir, 'https://example.org/essays/harbor', {
    _prefetchedHtmlBuffer: Buffer.from(makePageHtml('On Harbor Light', 'First edition words.'), 'utf8'),
    _prefetchedFinalUrl: 'https://example.org/essays/harbor',
  });
  await notifyArchiveChanged(srv.archiveDir, ['books']);
  const firstTextRes = await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(saved.texts[0])}`, { headers: srv.headers });
  const firstTextRaw = await firstTextRes.json();
  const firstText = firstTextRaw.text || firstTextRaw;
  const markRes = await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      textId: saved.texts[0],
      block: firstText.blocks[0].id,
      start: 0,
      end: 18,
      quote: firstText.blocks[0].text.slice(0, 18),
      note: 'My own marginal note.',
      kind: 'mark',
    }),
  });
  ok(markRes.status === 201, 'seed annotation failed');

  // Install a spy on navigator.clipboard.readText before page load to prove it is never read automatically
  await page.addInitScript(() => {
    window.__clipboardReadCalls = 0;
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          readText: async () => { window.__clipboardReadCalls += 1; return 'https://example.org/spy'; },
          writeText: async () => {},
        },
      });
    } catch {}
  });

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.lib-from');

  await runner.check('Add from lists A web page after the others and opens one bare line without reading clipboard', async () => {
    await page.locator('.lib-from').click();
    const items = await page.locator('.menu-list [role=menuitem]').allInnerTexts();
    ok(items.length >= 2 && items.at(-1) === 'A web page', `Expected "A web page" last, got: ${items.join(', ')}`);
    await page.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();

    const line = page.locator('.adding-url');
    const input = page.locator('.adding-url-in');
    await waitForCondition(async () => await line.isVisible(), 'URL line did not open');
    ok(await page.evaluate(() => document.activeElement?.classList.contains('adding-url-in')), 'input not focused');
    ok(await page.evaluate(() => window.__clipboardReadCalls === 0), 'clipboard must never be read automatically');
    ok(await input.inputValue() === '', 'input must start empty');

    // Verify bare Find-style line (bottom rule only, no box border, no dialogue)
    const boxCheck = await page.evaluate(() => {
      const wrap = getComputedStyle(document.querySelector('.adding-url'));
      const inp = getComputedStyle(document.querySelector('.adding-url-in'));
      return {
        wrapTop: wrap.borderTopWidth,
        wrapLeft: wrap.borderLeftWidth,
        wrapRight: wrap.borderRightWidth,
        wrapBottom: wrap.borderBottomWidth,
        inpBorder: inp.borderTopWidth + inp.borderBottomWidth + inp.borderLeftWidth + inp.borderRightWidth,
        inDialog: Boolean(document.querySelector('.adding-url').closest('[role=dialog]')),
      };
    });
    ok(boxCheck.wrapTop === '0px' && boxCheck.wrapLeft === '0px' && boxCheck.wrapRight === '0px' && boxCheck.wrapBottom !== '0px', JSON.stringify(boxCheck));
    ok(boxCheck.inpBorder === '0px0px0px0px', JSON.stringify(boxCheck));
    ok(!boxCheck.inDialog, 'URL line must not be inside a dialog');
  });

  await runner.check('pasting an address selects it; Esc closes and returns focus to Add from', async () => {
    const pasted = await page.evaluate(() => {
      const inp = document.querySelector('.adding-url-in');
      const dt = new DataTransfer();
      dt.setData('text/plain', '  https://example.org/essays/new-essay  ');
      inp.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { value: inp.value, start: inp.selectionStart, end: inp.selectionEnd };
    });
    ok(pasted.value === 'https://example.org/essays/new-essay', `Unexpected pasted value: ${pasted.value}`);
    ok(pasted.start === 0 && pasted.end === pasted.value.length, `Pasted URL was not selected: ${JSON.stringify(pasted)}`);

    await page.keyboard.press('Escape');
    ok(await page.locator('.adding-url').isHidden(), 'Esc must close the URL line');
    ok(await page.evaluate(() => document.activeElement?.classList.contains('lib-from')), 'Esc must return focus to Add from');
  });

  await runner.check('keyboard opens Add from -> A web page and Enter queues into the same adding list', async () => {
    await page.locator('.lib-from').focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.menu-list');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => await page.locator('.adding-url').isVisible(), 'keyboard open failed');

    // Submitting a blocked local URL shows in the same adding list as files (and never fetches local network)
    await page.keyboard.type('http://127.0.0.1/private');
    await page.keyboard.press('Enter');
    ok(await page.locator('.adding-url').isHidden(), 'Enter must close the URL line');
    await waitForCondition(async () => /^1 not added$/.test(await page.locator('.adding').innerText().catch(() => '')), 'failed URL not in adding line');
    await page.locator('.adding > .word').first().click();
    await page.locator('.adding-row button', { hasText: 'Leave it' }).click();
    await waitForCondition(async () => !(await page.locator('.adding').isVisible()), 'failed URL not dismissed');
  });

  await runner.check('an address the archive answers late is followed to its end, and one it did not take stays in the list', async () => {
    const says = (what, why) => waitForCondition(async () => new RegExp(`^${what}$`).test(await page.locator('.adding').innerText().catch(() => '')), why).catch(async (e) => { throw new Error(e.message + ': ' + await page.locator('.adding').innerText()); });
    const give = async (url) => { await page.locator('.lib-from').focus(); await page.keyboard.press('ArrowDown'); await page.waitForSelector('.menu-list'); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.waitForSelector('.adding-url-in'); await page.keyboard.type(url); await page.keyboard.press('Enter'); };
    const late = async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.continue(); }, refused = (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Not now.' }) });
    await page.route('**/api/import/url', refused); await give('https://first.invalid/page'); await says('1 not added', 'it is not said'); await page.unroute('**/api/import/url', refused);
    await page.route('**/api/import/url', late); await give('https://second.invalid/page'); await says('2 not added', 'the late one is not followed'); await page.unroute('**/api/import/url', late);
    await page.locator('.adding > .word').first().click(); for (let n = 2; n; n--) { await waitForCondition(async () => await page.locator('.adding-row').count() === n, 'not ' + n + ' in the list'); await page.locator('.adding-row button', { hasText: 'Leave it' }).first().click(); }
    await waitForCondition(async () => !(await page.locator('.adding').isVisible()), 'the line stays');
  });

  await runner.check('changed web page shows its title, "Changed since. Take the new one?" with Yes and No; No keeps old, Yes replaces keeping marks', async () => {
    // Stage a newer copy of the saved web page, write a paused state:'same', sameReason:'changed' item,
    // and restart the real server so it loads the persisted queue item cleanly.
    const stageDir = path.join(archiveDir, '.alexandria', 'import-staging');
    fs.mkdirSync(stageDir, { recursive: true });
    const qPath = path.join(archiveDir, '.alexandria', 'import-queue.json');
    const injectChangedItem = async (id, extraText) => {
      // The server says that an item is gone a moment before its file does. Stopped in between, it would bring the item back.
      await waitForCondition(async () => { try { return !fs.existsSync(qPath) || JSON.parse(fs.readFileSync(qPath, 'utf8')).items.every((x) => x.state === 'done'); } catch { return false; } }, 'the queue file still has an item that was dismissed', 10000);
      await srv.stop();
      const stageFile = path.join(stageDir, `${id}.html`);
      fs.writeFileSync(stageFile, makePageHtml('On Harbor Light', extraText), 'utf8');
      const cur = fs.existsSync(qPath) ? JSON.parse(fs.readFileSync(qPath, 'utf8')) : { version: 1, items: [] };
      cur.items.push({
        id,
        filename: 'example.org/essays/harbor',
        state: 'same',
        same: saved.work.id,
        sameReason: 'changed',
        sourceUrl: 'https://example.org/essays/harbor',
        fetchedFinalUrl: 'https://example.org/essays/harbor',
        stagedPath: `.alexandria/import-staging/${id}.html`,
        sourcePath: null,
        sourceDir: null,
        collections: [],
        mode: 'normal',
        replaceWorkId: null,
      });
      fs.writeFileSync(qPath, JSON.stringify(cur, null, 2), 'utf8');
      srv = await startRealServer({ archiveDir, keepArchive: true });
      await authenticateContext(page.context(), srv);
    };

    // First test "No": old copy + marks stay untouched
    await injectChangedItem('imp-web-changed-no', 'Second edition rejected.');
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-from');
    await waitForCondition(async () => /^1 not added$/.test(await page.locator('.adding').innerText().catch(() => '')), 'changed item not shown', 15000);
    await page.locator('.adding > .word').first().click();

    const row = page.locator('.adding-row').first();
    const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
    ok(rowText === 'On Harbor Light Changed since. Take the new one? Yes No', `Exact prompt mismatch: "${rowText}"`);

    await row.getByRole('button', { name: 'No' }).click();
    await waitForCondition(async () => !(await page.locator('.adding').isVisible()), 'No did not dismiss row', 15000);
    await waitForCondition(async () => {
      const q = await (await fetch(`${srv.baseUrl}/api/import`, { headers: srv.headers })).json();
      return (q.items || []).length === 0;
    }, 'No did not persist dismiss on server', 10000);
    const afterNoText = await (await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(saved.texts[0])}`, { headers: srv.headers })).json();
    ok(JSON.stringify(afterNoText).includes('First edition words.'), 'Old copy must stay untouched after No');

    // Now test "Yes": replaces with staged newer copy while preserving personal mark/note
    await injectChangedItem('imp-web-changed-yes', 'Second edition accepted.');
    const qAfter2 = await (await fetch(`${srv.baseUrl}/api/import`, { headers: srv.headers })).json();
    ok((qAfter2.items || []).some((x) => x.id === 'imp-web-changed-yes' && x.state === 'same'), `Server queue missing item: ${JSON.stringify(qAfter2)}`);
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-from');
    await waitForCondition(async () => /^1 not added$/.test(await page.locator('.adding').innerText().catch(() => '')), async () => `second changed item not shown; adding=${JSON.stringify(await page.locator('.adding').innerText().catch(() => ''))}`, 15000);
    await page.locator('.adding > .word').first().click();
    await page.route('**/api/import/imp-web-changed-yes', async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.continue(); }); // a slow answer: the question is gone all the same
    await page.locator('.adding-row').first().getByRole('button', { name: 'Yes' }).click();
    await waitForCondition(async () => !(await page.locator('.adding').isVisible()), 'Yes did not complete replace', 15000);

    const afterYesText = await (await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(saved.texts[0])}`, { headers: srv.headers })).json();
    ok(JSON.stringify(afterYesText).includes('Second edition accepted.'), 'Yes must replace with newer copy');
    const corpusAfter = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    ok((corpusAfter.annotations || []).some((a) => a.workId === saved.work.id && a.note === 'My own marginal note.'), 'Personal mark/note must stay intact after Yes');
  });

  await runner.check('an address you have typed stays when a book comes from elsewhere, and the book is shown when its line is closed', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.locator('.lib-from').click();
    await page.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();
    const input = page.locator('.adding-url-in'), book = page.locator('.shelf [role=option][aria-label^="Northern Soundings"]');
    await input.fill('https://example.org/half-an-addr');
    await page.locator('.shelf').focus(); // the keyboard is elsewhere
    await page.evaluate(async () => (await import('/ui/js/bus.js')).on('elsewhere', () => { window.__came = true; }));
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Northern Soundings', author: 'Ada Marsh' }), 'soundings.epub', srv.token);
    await page.waitForFunction(() => window.__came);
    await page.waitForTimeout(900); // as long as it takes to be read and drawn
    ok(await input.isVisible() && await input.inputValue() === 'https://example.org/half-an-addr', 'the address is gone');
    await input.focus();
    await page.keyboard.press('Escape');
    await book.waitFor({ state: 'attached' });
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally {
  await browser.close();
  await srv.stop();
  fs.rmSync(archiveDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
