#!/usr/bin/env node
// Starting: the app opens where you left it, in your theme from the first paint, with nothing in the address.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createSampleEpub, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const stateOf = async srv => (await (await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers })).json()).state;
async function until(what, fn) {
  await waitForCondition(fn, 'Never happened: ' + what, 10000);
}
const worn = page => page.evaluate(() => ({ ...document.documentElement.dataset }));
// Where you are in the text: the paragraph at the top of the page, as the Reader tells it, and as it is kept.
const reading = page => page.evaluate(() => AX.state.page?.flow?.place()?.block || null);
const keptPlace = async srv => Object.entries(await stateOf(srv)).find(([k]) => k.startsWith('place.'))?.[1]?.block;
const scrollTo = (page, y) => page.evaluate(async to => { const s = document.querySelector('.page-run'); s.scrollTop = to; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return s.scrollTop; }, y);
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

  let text = null, place = null;
  await runner.check('what you did last is kept when the window closes at once', async () => {
    const page = await visit();
    await page.waitForSelector('.page.library');
    await page.click('#to-settings');
    await page.click('.look[data-id="tacet"]');
    await page.click('.choice [data-id="night"]');
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.page.reader [data-block]');
    await page.waitForFunction(() => location.hash.startsWith('#reader/t-')); // it names the chapter once that is on the page
    text = await page.evaluate(() => location.hash);
    const top = await scrollTo(page, 900); if (Math.abs(top - 900) > 60) throw new Error('scrolled to 900, and is at ' + top); place = await reading(page);
    await page.close({ runBeforeUnload: true });
    if (!place) throw new Error('no paragraph at the top'); await until('the server has the reading position', async () => await keptPlace(srv) === place);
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
    await page.waitForFunction(b => AX.state.page?.flow?.place()?.block === b, place);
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
    await scrollTo(page, 1200); const there = await reading(page);
    await until('the server has the new position', async () => await keptPlace(srv) === there);
    const back = async how => { await page.waitForSelector('.page.reader'); await page.waitForFunction(() => AX.state.page?.flow?.place()); await page.waitForTimeout(700); expect(await reading(page), there, how); };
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
    await page.waitForFunction(() => AX.state.page?.flow?.place()); await scrollTo(page, 700); const there = await reading(page);
    await page.waitForTimeout(800); // the late frame has come by now
    const top = await page.locator('.page-run').evaluate(s => s.scrollTop); if (Math.abs(top - 700) > 40) throw new Error('scrolled to 700, and is at ' + top); // a late face may shift it by part of a line
    await until('the server has that place', async () => await keptPlace(srv) === there);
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
    let page = await visit('/', p => p.route('**/api/state', async r => {
      if (r.request().method() === 'PUT') await new Promise(done => setTimeout(done, 400));
      await r.continue().catch(() => {});
    }));
    await page.waitForSelector('.page.library');
    const ctx = page.context();
    await page.close();
    await until('the last thing that page had to say', async () => (await stateOf(srv)).lastPlace === '#library');
    await ctx.close();
    const broken = '{"theme": "tac';
    fs.writeFileSync(path.join(srv.archiveDir, 'state.json'), broken);
    const startRes = await fetch(`${srv.baseUrl}/api/start.js`, { headers: srv.headers });
    expect(startRes.status, 200, '/api/start.js on unreadable state.json');
    const trashDir = path.join(srv.archiveDir, '.trash');
    const trashed = fs.existsSync(trashDir) ? fs.readdirSync(trashDir).filter(f => f.endsWith('state.json')) : [];
    if (!trashed.length) throw new Error('unreadable state.json was not moved to .trash');
    const keptBroken = trashed.some(f => fs.readFileSync(path.join(trashDir, f), 'utf8') === broken);
    if (!keptBroken) throw new Error('unreadable state.json bytes were not preserved in .trash');
    const putRes = await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'theme', value: 'glossa' }) });
    expect(putRes.status, 200, 'PUT /api/state after setting broken state aside');
    expect((await stateOf(srv)).theme, 'glossa', 'new state remembered after recovery');
    // Direct PUT /api/state against a corrupt state.json also moves the broken copy to .trash before writing fresh state.
    const broken2 = 'not json at all';
    fs.writeFileSync(path.join(srv.archiveDir, 'state.json'), broken2);
    const putRes2 = await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'theme', value: 'mordant' }) });
    expect(putRes2.status, 200, 'PUT /api/state directly on corrupt state.json');
    const keptBroken2 = fs.readdirSync(trashDir).some(f => f.endsWith('state.json') && fs.readFileSync(path.join(trashDir, f), 'utf8') === broken2);
    if (!keptBroken2) throw new Error('second unreadable state.json bytes were not preserved in .trash');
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
