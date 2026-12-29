#!/usr/bin/env node
// UI test: what waits for you does not look again and again whether you are back. You leave something open or half done, and
// the app is still until you go on. Then it does what it waited for.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, createRunner, nav, startRealServer } from './ui-harness.mjs';
import { makeArchive, openWatched, still } from './helpers/still.mjs';

const runner = createRunner();
let srv = null, browser = null, dir = null;
const within = async (what, name, ms = 15000) => { for (const until = performance.now() + ms; performance.now() < until;) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };

const send = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status}`); return r.json(); };

/** The Studio with a draft of its own, the caret at its end. answer(n) is what is found beside the nth paragraph asked about. */
async function writing(title, answer) {
  const { manuscript: { id: ms } } = await send('POST', '/api/manuscripts', { title, kind: 'essay' });
  await send('PUT', `/api/manuscripts/${ms}/chapters/01`, { title, text: 'The tide was out.' });
  const app = await openWatched(browser, srv), { page } = app, asked = [];
  await page.route('**/api/connections/while-writing', async (r) => {
    asked.push(r.request().postDataJSON().paragraph);
    const said = await answer(asked.length);
    await r.fulfill({ json: { items: said.items || [], ...(said.asks ? { asks: true } : {}), silent: !said.items, judged: false, tookMs: 1 } }).catch(() => {});
  });
  await page.route('**/ui/desk/near.js', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace('LONG = 30000', 'LONG = 500').replace('GROWN = 1000', 'GROWN = 5') }); });   // no long chapter, and no long rest
  await page.reload();
  await app.go(`#studio/${ms}`);
  await page.waitForFunction(() => window.AX?.state.page?.view?.state.doc.toString().includes('The tide was out.'));
  await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true }); v.focus(); });
  return { app, page, asked, paragraph: async (text) => { await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type(text); } };
}
const slip = (n) => ({ ref: 'a-' + n, kind: 'note', provenance: 'human', quote: `Read number ${n} again in winter, slowly.`, start: 0, end: 38, title: 'On Ink', author: 'You', open: '#human-memory', relation: null, judged: false, agent: null });

const checks = [
  ['a question at the foot of the page, while another window is in front', async () => {
    const { app, page, paragraph } = await writing('Salt', () => ({ asks: true }));
    const counted = () => page.evaluate(async () => (await import('/ui/js/store.js')).store.get('near.asked', {}));
    await page.evaluate(() => { // as if you had gone to another program the moment it came
      new MutationObserver((m, seen) => { if (/While you write/.test(document.querySelector('.read-status')?.textContent)) { document.hasFocus = () => false; seen.disconnect(); } }).observe(document.body, { childList: true, subtree: true });
    });
    await paragraph('Everyone who owns more books than they have read believes that the shelf remembers for them.');
    await page.waitForFunction(() => /While you write/.test(document.querySelector('.read-status')?.textContent));
    await app.quiet('A question you have not seen');
    assert.deepEqual(await counted(), {}, 'it does not count as asked');
    await page.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); });
    await within(async () => Object.values(await counted())[0] === 1, 'counted once you are back');
    await app.quiet('A question you have seen');
    return app;
  }],
  ['a passage you have opened, when the next is found meanwhile', async () => {
    let free; const held = new Promise((r) => { free = r; });
    const { app, page, asked, paragraph } = await writing('Ink', async (n) => { if (n === 2) await held; return { items: [slip(n)] }; });
    await paragraph('Everyone who owns more books than they have read believes that the shelf remembers for them.');
    await page.waitForSelector('.near.there >> text=Read number 1');
    await paragraph('A second paragraph has quite enough different words to be asked about on its own.');
    await within(() => asked.length === 2, 'the second is asked about');
    await page.keyboard.press('Alt+w');
    await page.waitForSelector('.near.whole');
    free();
    await app.quiet('An open passage');
    assert.equal(await page.locator('.near.whole', { hasText: 'Read number 1' }).count(), 1, 'the one you opened stands');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.near.there >> text=Read number 2');
    return app;
  }],
  ['the cursor, when you have stopped writing', async () => {
    const { app, page, paragraph } = await writing('Rope', () => ({})), blinks = () => page.evaluate(() => getComputedStyle(document.activeElement).caretAnimation);
    await paragraph('Nobody spoke.');
    assert.equal(await blinks(), 'auto', 'it blinks while you write');
    await page.waitForFunction(() => getComputedStyle(document.activeElement).caretAnimation === 'manual');
    await app.quiet('The Studio with the cursor in it');
    assert.ok(await app.undrawn(3000), 'nothing is drawn');
    const [seen, without] = [await page.screenshot({ caret: 'initial' }), await page.screenshot({ caret: 'hide' })];
    assert.ok(!seen.equals(without), 'the cursor stands there');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await blinks(), 'auto', 'it blinks again when you go on');
    // It rests again after five seconds, so on a busy machine another key is pressed.
    let drawn = await app.drawn(5, 5000);
    for (let i = 0; i < 4 && !drawn; i++) { await page.keyboard.press('ArrowLeft'); drawn = await app.drawn(5, 5000); }
    assert.ok(drawn, 'and is drawn');
    return app;
  }],
  ['a note that was written elsewhere while words in it are selected', async () => {
    const app = await openWatched(browser, srv, { address: '#human-memory/n/Harbours/Tides.md' }), { page } = app;
    await page.waitForFunction(() => document.getElementById('main').textContent.includes('Twice a day'));
    await app.quiet('A note');
    await page.evaluate(() => {
      const all = document.createTreeWalker(document.getElementById('main'), NodeFilter.SHOW_TEXT);
      while (all.nextNode()) { const at = all.currentNode.data.indexOf('Twice a day'); if (at >= 0) return getSelection().setBaseAndExtent(all.currentNode, at, all.currentNode, at + 5); }
      throw new Error('no such words');
    });
    const file = path.join(dir, 'memory', 'notes', 'Harbours', 'Tides.md'), before = await page.evaluate(() => window.__told || 0);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '\nThe third one is a rumour.\n');
    await page.waitForFunction((n) => (window.__told || 0) > n, before);
    await app.quiet('A note with words selected');
    assert.deepEqual(await page.evaluate(() => [String(getSelection()), document.getElementById('main').textContent.includes('a rumour')]), ['Twice', false], 'your words stay selected');
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.waitForFunction(() => document.getElementById('main').textContent.includes('a rumour'));
    return app;
  }],
  ['an open menu, when a book you are adding has come', async () => {
    const app = await openWatched(browser, srv), { page } = app, order = await nav.isRailOpen(page) ? page.getByRole('button', { name: 'Add from' }) : page.getByRole('button', { name: /^Order/ });
    let go; const held = new Promise((r) => { go = r; });
    await page.route('**/api/import/queue*', async (r) => { await held; await r.continue().catch(() => {}); }); // it comes once the menu is open
    await page.locator('input[type=file]').first().setInputFiles({ name: 'Slack Water.md', mimeType: 'text/markdown', buffer: Buffer.from('# Slack Water\n\n' + 'The tide stood still for an hour, and so did we. '.repeat(30)) });
    await order.click();
    go();
    await page.waitForFunction(() => window.ALEXANDRIA.works.some((w) => w.title === 'Slack Water'));
    await app.quiet('An open menu', { within: 20000 });
    assert.equal(await order.getAttribute('aria-expanded'), 'true', 'the menu is open');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => /slack water/i.test(document.getElementById('main').textContent));
    return app;
  }],
  ['the shelf fills book by book while more are being added, also after a menu was open, and is still afterwards', async () => {
    const app = await openWatched(browser, srv), { page } = app, order = await nav.isRailOpen(page) ? page.getByRole('button', { name: 'Add from' }) : page.getByRole('button', { name: /^Order/ }), go = [];
    const titles = ['Neap', 'Spring Tide', 'Undertow'], held = titles.map((t, i) => new Promise((r) => { go[i] = r; }));
    await page.route('**/api/import/queue*', async (r) => { await held[titles.findIndex((t) => decodeURIComponent(r.request().url()).includes(t))]; await r.continue().catch(() => {}); });
    const shelf = () => page.evaluate((all) => all.filter((t) => document.getElementById('main').textContent.toLowerCase().includes(t.toLowerCase())), titles);
    const shows = (n) => within(async () => (await shelf()).length >= n, `${n} of them on the shelf`, 30000);
    await page.locator('input[type=file]').first().setInputFiles(titles.map((t) => ({ name: t + '.md', mimeType: 'text/markdown', buffer: Buffer.from(`# ${t}\n\n` + `The water of ${t.length} hours went out, and so did we. `.repeat(30)) })));
    go[0](); await shows(1);
    assert.deepEqual(await shelf(), ['Neap'], 'the first stands there while the others are on their way');
    await order.click(); go[1]();
    await page.waitForFunction(() => window.ALEXANDRIA.works.some((w) => w.title === 'Spring Tide'));
    assert.deepEqual([await shelf(), await order.getAttribute('aria-expanded')], [['Neap'], 'true'], 'nothing is drawn under the open menu');
    await page.keyboard.press('Escape'); await shows(2);
    assert.deepEqual(await shelf(), ['Neap', 'Spring Tide'], 'the second comes when the menu is closed, the third is on its way');
    go[2](); await shows(3);
    await still(app, 'The Library, when all have come', '#library');
    return app;
  }],
];

try {
  dir = await makeArchive();
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  await Promise.all(checks.map(([name, run]) => runner.check(name, async () => {
    const app = await run();
    assert.deepEqual(app.errors, [], 'no errors');
    await app.context.close();
  })));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
