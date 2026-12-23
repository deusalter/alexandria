#!/usr/bin/env node
// The Studio by ear: the manuscript is the page's heading, every row of its lists has a name and is said once however
// often the list is drawn, a source is offered with its name, and the caret is in sight when you come to the writing.
import { EAR, listen, twice } from './ear.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
const srv = await startRealServer(), browser = await launchBrowser({ args: EAR }), errors = [];
const send = (method, p, body) => fetch(srv.baseUrl + p, { method, headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then((r) => r.json());
try {
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const id = (await send('POST', '/api/manuscripts', { title: 'The Sounding Ledger', kind: 'novel' })).manuscript.id, id2 = (await send('POST', '/api/manuscripts', { title: 'Neap', kind: 'essay' })).manuscript.id, long = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}. Surveyors cut a mark into stone.`).join('\n\n');
  await send('PUT', `/api/manuscripts/${id}/chapters/1`, { title: 'Benchmarks in Fog', text: long }); await send('PUT', `/api/manuscripts/${id}/chapters/2`, { title: 'Low Water', text: 'The second chapter is short.' });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page); page.setDefaultTimeout(process.env.CI ? 30000 : 9000); page.on('pageerror', (e) => errors.push(e.message));
  // A list is drawn again a moment after a key: what is said then counts as well.
  const press = async (key) => [...await ear.press(key), ...await ear.said({ quiet: 350 })], once = (heard, like, what) => ok(heard.length === 1 && like.test(heard[0]), `${what}: ${JSON.stringify(heard)}`);
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library'); await ear.said();

  await runner.check('Opening a manuscript says it once, and it is the page\'s heading', async () => {
    await page.evaluate((x) => window.AX.go(`#studio/${x}/01`), id); await page.waitForSelector('.cm-content'); const heard = await ear.said({ quiet: 600 });
    ok(!twice(heard).length && heard.filter((l) => l.includes('The Sounding Ledger')).length === 1 && /^(main › )?The manuscript, textbox/.test(heard.at(-1)), JSON.stringify(heard));
    same(await page.evaluate(() => [...document.querySelectorAll('#main h1')].map((e) => e.textContent)), ['The Sounding Ledger'], 'the heading');
  });
  await runner.check('Contents says each chapter once, with its length, and what was undone', async () => {
    once(await press('Alt+c'), /^Contents, complementary › Parts, chapters and scenes, listbox › 1 Benchmarks in Fog, \d+ words, option, chosen$/, 'Contents');
    once(await press('ArrowDown'), /^2 Low Water, 5 words, option, chosen$/, 'down'); once(await press('Alt+ArrowUp'), /^1 Low Water, 5 words, option, chosen$/, 'moved up');
    const back = await press('Control+z'); ok(back.length === 2 && back.includes('¶ Undone.') && back.some((l) => l.startsWith('2 Low Water')), JSON.stringify(back)); once(await press('Escape'), /^The manuscript, textbox/, 'and back');
  });
  await runner.check('Find says a hit once and how many there are once', async () => {
    await press('Control+f'); await page.keyboard.type('mark'); const found = await ear.said({ quiet: 400 }); ok(found.filter((l) => l.startsWith('¶')).length <= 4 && found.at(-1) === '¶ 61 found' && !twice(found).length, JSON.stringify(found));
    await press('Control+h'); await page.keyboard.type('sign', { delay: 20 }); const typed = await ear.said({ quiet: 300 }); ok(!typed.some((l) => /61/.test(l)), 'the number again: ' + JSON.stringify(typed));
    await press('ArrowDown'); once(await press('ArrowDown'), /^mark becomes sign: Paragraph \d+\. Surveyors cut a mark into stone\., option, chosen/, 'a change');
    for (const i of [3, 4]) { await page.locator('#find-list .pp-leave').nth(i).click(); same(await page.locator('#find-list [aria-selected=true]').count(), 1, 'one is chosen'); } await press('Escape');
  });
  await runner.check('A version says when it is from and what has changed since', async () => {
    await press('Alt+v'); const none = await ear.said({ quiet: 400 }); void none; await page.locator('.desk-panel input[aria-label^="Name for"]').focus(); await page.keyboard.type('First'); await page.keyboard.press('Enter'); await page.waitForSelector('#then-list .pp-row'); await ear.said({ quiet: 400 });
    await page.locator('#then-list').focus(); once(await ear.said(), /^(Versions, complementary › )?Versions, listbox › First, Today \d\d:\d\d, \d+ words, option, chosen$/, 'the list');
    once(await press('ArrowDown'), /^¶ Nothing has changed since\.$/, 'nothing changed'); await press('Escape');
    await page.evaluate(() => document.querySelector('.cm-content').focus()); await page.keyboard.press('Control+End'); await page.keyboard.type(' And one more line.'); await ear.said(); await press('Alt+v'); await page.waitForSelector('#then-list .pp-row'); await ear.said();
    once(await press('ArrowDown'), /^¶ Changed since: Low Water\.$/, 'one changed'); once(await press('ArrowDown'), /^Low Water, 4 words more now, option, chosen$/, 'the chapter'); await press('Escape');
  });
  await runner.check('The line round the chosen version belongs to the keyboard', async () => {
    const lined = () => page.evaluate(() => getComputedStyle(document.querySelector('#then-list .pp-row[aria-selected=true]')).boxShadow !== 'none'), foot = page.locator('.read-foot button', { hasText: /^Versions$/ });
    await page.evaluate(() => document.querySelector('.cm-content').focus()); await page.locator('.cm-content').click({ position: { x: 200, y: 200 } }); await foot.click(); await page.waitForSelector('#then-list .pp-row[aria-selected=true]'); ok(!await lined(), 'a line after the mouse'); await press('ArrowDown'); ok(await lined(), 'no line after a key'); await press('Escape'); await press('Escape');
    await page.evaluate(() => document.querySelector('.cm-content').focus()); await press('Alt+v'); await page.waitForSelector('#then-list .pp-row[aria-selected=true]'); ok(await lined(), 'no line from the keyboard'); await press('Escape');
  });
  await runner.check('A source is offered with its name, once, and citing it is said', async () => {
    await page.evaluate(() => document.querySelector('.cm-content').focus()); await page.keyboard.press('Control+End'); await ear.said(); await page.keyboard.type(' @Fen', { delay: 40 }); await page.waitForSelector('.cite-row'); const offered = await ear.said({ quiet: 500 });
    once(offered, /^Fenwick, The Northern Soundings.*, option, chosen$/, 'the offer'); once(await press('Enter'), /^¶ Cited\.$/, 'cited');
  });
  await runner.check('A footnote is left with one Escape, also when the page has gone quiet round it', async () => {
    await press('Control+Alt+f'); await page.keyboard.type('See the ledger.'); await page.waitForSelector('.desk-host.away', { state: 'attached' }); await ear.said(); once(await press('Escape'), /^The manuscript, textbox/, 'Escape');
  });
  await runner.check('With Tab the caret is in sight, and going to another chapter says which', async () => {
    once(await press('Alt+PageUp'), /^¶ Benchmarks in Fog$/, 'the chapter before'); await page.evaluate(() => { document.querySelector('.cm-scroller').scrollTop = 1e6; document.querySelector('.read-foot button').focus(); }); await page.waitForTimeout(100);
    const seen = () => page.evaluate(() => { const r = window.getSelection().getRangeAt(0), n = r.startContainer, b = (n.nodeType === 1 ? n : n.parentElement).getBoundingClientRect(), p = document.querySelector('.page.studio').getBoundingClientRect(); return document.activeElement.matches('.cm-content') && b.height > 0 && b.top >= p.top - 1 && b.bottom <= p.bottom + 1; });
    await page.keyboard.press('Shift+Tab'); for (let i = 0; i < 6 && !await page.evaluate(() => document.activeElement.matches('.cm-content')); i++) await page.keyboard.press('Shift+Tab'); await page.waitForTimeout(200); ok(await seen(), 'the caret is out of sight');
  });
  await runner.check('A name that is not written yet is said when you come to it, and names are headings', async () => {
    await page.keyboard.press('Control+End'); await ear.said(); once(await press('Control+Enter'), /^¶ The name of Chapter 3$/, 'a new chapter'); await page.keyboard.type('Slack'); await page.keyboard.press('Enter'); await page.keyboard.type('At noon.'); same(await ear.said({ quiet: 400 }), [], 'while writing');
    same(await page.evaluate(() => [...document.querySelectorAll('.cm-content [role="heading"][aria-level="2"]')].map((e) => e.textContent).at(-1)), 'Slack', 'the heading');
    await page.evaluate((x) => window.AX.go('#studio/' + x), id2); await page.waitForFunction(() => document.querySelector('#main h1')?.textContent === 'Neap'); const heard = await ear.said({ quiet: 600 }); ok(heard.at(-1) === '¶ Its name', 'an essay: ' + JSON.stringify(heard));
  });
  await runner.check('Going through the versions quickly goes as far as going slowly', async () => {
    await page.evaluate((x) => window.AX.go(`#studio/${x}/01`), id); await page.waitForFunction(() => document.querySelector('#main h1')?.textContent === 'The Sounding Ledger'); await page.waitForSelector('.cm-content');
    for (const [i, name] of ['Second', 'Third'].entries()) { await send('PUT', `/api/manuscripts/${id}/chapters/3`, { title: 'Aside', text: 'Words '.repeat(i + 2) }); await send('POST', `/api/manuscripts/${id}/versions`, { name }); }
    const at = () => page.evaluate(() => [...document.querySelectorAll('#then-list .then')].findIndex((r) => r.getAttribute('aria-selected') === 'true')), open = async () => { await page.evaluate(() => document.querySelector('.cm-content').focus()); await press('Alt+v'); await page.waitForSelector('#then-list .then'); await page.locator('#then-list').focus(); same(await at(), 0, 'the newest first'); };
    await open(); ok(await page.locator('#then-list .then').count() >= 3, 'three versions'); await page.evaluate(() => { const l = document.getElementById('then-list'); for (let i = 0; i < 3; i++) l.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); }); same(await at(), 2, 'three at once'); await ear.said({ quiet: 400 }); await press('Escape'); await press('Escape');
  });
  ok(!errors.length, 'Page errors: ' + errors.join('; '));
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
