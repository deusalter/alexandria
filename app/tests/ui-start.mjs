#!/usr/bin/env node
// Starting: the app opens where you left it, in your theme from the first paint, with nothing in the address.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const stateOf = async srv => (await (await fetch(`${srv.baseUrl}/api/state`)).json()).state;
async function until(what, fn) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(r => setTimeout(r, 40))) if (await fn()) return;
  throw new Error('Never happened: ' + what);
}
const worn = page => page.evaluate(() => ({ ...document.documentElement.dataset }));
const expect = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${want}, got ${got}`); };

let srv = null, browser = null;
const errors = [];
try {
  srv = await startRealServer();
  const lines = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}. The lamp on the headland was lit at dusk, and the boats came in under it one behind another.`);
  const epub = createSampleEpub({ title: 'The Headland', author: 'Clara Fenwick', year: '1894', chapters: [{ title: 'One', body: lines }, { title: 'Two', body: lines }] });
  await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { 'content-type': 'application/epub+zip' }, body: epub }).then(r => { if (!r.ok) throw new Error('import failed: ' + r.status); });
  browser = await launchBrowser();
  // Each visit is a new browser, as each start of the desktop app is: it brings nothing of its own.
  const visit = async (address = '/', before = null) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    if (before) await before(page);
    await page.goto(srv.baseUrl + address, { waitUntil: before ? 'commit' : 'load' });
    return page;
  };

  await runner.check('the first start opens the Library in the first theme, with a plain address and nothing over it', async () => {
    const page = await visit();
    await page.waitForSelector('.page.library');
    expect(new URL(page.url()).search, '', 'the address');
    expect((await worn(page)).theme, 'mordant', 'the theme');
    await page.waitForTimeout(1100);
    expect(await page.locator('#toast:not([hidden])').count(), 0, 'messages on screen');
    await page.context().close();
  });

  let text = null;
  await runner.check('what you did last is kept when the window closes at once', async () => {
    const page = await visit();
    await page.waitForSelector('.page.library');
    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.page.reader');
    await page.click('#theme-btn');
    await page.click('#theme-menu .theme-opt[data-id="tacet"]');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    await page.keyboard.press('d');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    text = await page.evaluate(() => location.hash);
    await page.locator('#main .scroller').evaluate(s => { s.scrollTop = 900; });
    await page.waitForFunction(() => document.querySelector('#main .scroller').scrollTop === 900);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.close({ runBeforeUnload: true });
    await until('the server has the reading position', async () => Object.entries(await stateOf(srv)).some(([k, v]) => k.startsWith('scroll.') && v === 900));
  });

  await runner.check('the next start puts your theme on before anything is drawn, then the page where you were', async () => {
    let release;
    const held = new Promise(r => { release = r; });
    const page = await visit('/', p => p.route('**/js/main.js', async r => { await held; await r.continue(); }));
    await page.waitForSelector('#head', { state: 'attached' });
    const first = await worn(page);
    expect(first.theme + ' ' + first.light, 'tacet night', 'the first paint');
    release();
    await page.waitForSelector('.page.reader');
    expect(new URL(page.url()).search, '', 'the address');
    expect(new URL(page.url()).hash, text, 'the place');
    await page.waitForFunction(() => Math.abs(document.querySelector('#main .scroller').scrollTop - 900) < 3);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const faded = () => page.evaluate(() => document.body.classList.contains('quiet'));
    expect(await faded(), false, 'the bar out of the way before you read on');
    await page.mouse.move(600, 500); await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => document.body.classList.contains('quiet'));
    await page.context().close();
  });

  await runner.check('a book that is gone, or a state that cannot be read, opens the Library', async () => {
    await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'lastPlace', value: '#reader/t-gone-1' }) });
    let page = await visit();
    await page.waitForSelector('.page.library');
    await page.context().close();
    await until('the last thing that page had to say', async () => (await stateOf(srv)).lastPlace === '#library');
    fs.writeFileSync(path.join(srv.archiveDir, 'state.json'), '{"theme": "tac');
    page = await visit();
    await page.waitForSelector('.page.library');
    expect((await worn(page)).theme, 'mordant', 'the theme');
    await page.context().close();
  });

  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
