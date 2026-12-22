#!/usr/bin/env node
// Starting: the app opens where you left it, in your theme from the first paint, with nothing in the address.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createSampleEpub, startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const stateOf = async srv => (await (await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers })).json()).state;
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
  await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/epub+zip' }, body: epub }).then(r => { if (!r.ok) throw new Error('import failed: ' + r.status); });
  browser = await launchBrowser();
  // Each visit is a new browser, as each start of the desktop app is: it brings nothing of its own.
  const visit = async (address = '/', before = null, colorScheme = 'light') => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme });
    await authenticateContext(ctx, srv);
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
    await page.click('#to-settings');
    await page.click('.look[data-id="tacet"]');
    await page.click('.choice [data-id="night"]');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.page.reader [data-block]');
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

  await runner.check('a passage you came for does not pull you back once you have read on', async () => {
    const id = (await stateOf(srv))['last.reader'], away = '#reader/' + id + '?at=' + id + ':3';
    let page = await visit('/ui/index.html' + away);
    await page.waitForFunction(() => document.querySelector('.page.reader .flash'));
    const at = () => page.locator('#main .scroller').evaluate(s => Math.round(s.scrollTop));
    await page.locator('#main .scroller').evaluate(s => { s.scrollTop = 1200; });
    await until('the server has the new position', async () => (await stateOf(srv))['scroll.' + id] === 1200);
    const back = async how => { await page.waitForSelector('.page.reader'); await page.waitForTimeout(700); const got = await at(); if (Math.abs(got - 1200) > 8) throw new Error(how + ': expected 1200, got ' + got); }; // the faces may settle by a few pixels
    await page.reload(); await back('the position after a reload');
    await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'lastPlace', value: away }) });
    await page.context().close();
    await until('the last place names the passage', async () => (await stateOf(srv)).lastPlace === away);
    page = await visit(); await back('the position at the next start');
    await page.context().close();
  });

  await runner.check('on a slow computer a key works as soon as the page is there, and where you have scrolled to is where you stay', async () => {
    const id = (await stateOf(srv))['last.reader'];
    const page = await visit('/ui/index.html#library', async p => {
      await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = f => setTimeout(() => raf(f), 350); }); // frames come late
      await p.route('**/api/state', async r => { await new Promise(done => setTimeout(done, 600)); await r.continue().catch(() => {}); }); // and so does the server
    });
    await page.waitForLoadState('load');
    await page.keyboard.press('g');
    await page.waitForSelector('#finder:not([hidden]) input', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.evaluate(to => { location.hash = to; }, '#reader/' + id);
    await page.waitForSelector('.page.reader [data-block]');
    await page.locator('#main .scroller').evaluate(s => { s.scrollTop = 700; });
    await page.waitForTimeout(800); // the late frame has come by now
    // A typeface that comes late can make the lines above you a little shorter; the browser then moves the page by as much, to keep your words still.
    const top = await page.locator('#main .scroller').evaluate(s => Math.round(s.scrollTop));
    if (Math.abs(top - 700) > 30) throw new Error('where the page is: expected about 700, got ' + top);
    await until('the server has that place', async () => Math.abs((await stateOf(srv))['scroll.' + id] - 700) <= 30);
    await page.context().close();
  });

  await runner.check('every theme opens in its own first light when you have chosen none', async () => {
    const page = await visit('/ui/index.html');
    await page.waitForSelector('#main .page');
    const wrong = await page.evaluate(async () => {
      const { themes } = await import('/ui/js/themes.js'), html = document.documentElement, out = [];
      const look = () => { const s = getComputedStyle(html), b = getComputedStyle(document.body); return [s.getPropertyValue('--ground'), s.getPropertyValue('--ink'), s.backgroundColor, b.backgroundColor, s.colorScheme].join('|'); };
      for (const id of Object.keys(themes)) {
        html.dataset.theme = id;
        html.dataset.light = themes[id].conditions[0]; const own = look();
        delete html.dataset.light; const bare = look();
        if (own !== bare) out.push(id + ': ' + bare + ' instead of ' + own);
      }
      return out;
    });
    if (wrong.length) throw new Error(wrong.join('; '));
    await page.context().close();
  });

  // A theme that is night by itself, the first theme set to night without ever choosing a theme, and a light taken from the computer.
  for (const [what, state] of [['a night theme', { theme: 'lucubration' }], ['the first theme, set to night,', { 'light.mordant': 'night' }], ['a light taken from a dark computer', { 'light.computer': true }]]) await runner.check('the first paint of ' + what + ' is night', async () => {
    const write = () => fs.writeFileSync(path.join(srv.archiveDir, 'state.json'), JSON.stringify(state)); // again if the last page still had something to say
    await until('the server has that state', async () => write() || JSON.stringify(await stateOf(srv)) === JSON.stringify(state));
    let release;
    const held = new Promise(r => { release = r; });
    const page = await visit('/', p => p.route('**/js/main.js', async r => { await held; await r.continue(); }), 'dark');
    await page.waitForSelector('#head', { state: 'attached' });
    const ground = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ground').trim());
    const first = await ground();
    release();
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    expect(first, await ground(), 'the ground of the first paint');
    await page.context().close();
  });

  await runner.check('a book that is gone, or a state that cannot be read, opens the Library', async () => {
    await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'lastPlace', value: '#reader/t-gone-1' }) });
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
