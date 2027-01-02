#!/usr/bin/env node
// Starting: the app opens where you left it, in your theme from the first paint, with nothing in the address.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createSampleEpub, startRealServer, launchBrowser, createRunner, waitForCondition, dressAll } from './ui-harness.mjs';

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
    await page.click('.choice [data-id="scroll"]');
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
    await page.waitForFunction(() => !location.hash.includes('?at=')); // the address follows when you have rested for a moment
    const back = async how => { await page.waitForSelector('.page.reader'); await page.waitForFunction(() => AX.state.page?.flow?.place()); await page.waitForTimeout(700); expect(await reading(page), there, how); };
    await page.reload(); await back('the position after a reload');
    await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'lastPlace', value: away }) });
    await page.context().close();
    await until('the last place names the passage', async () => (await stateOf(srv)).lastPlace === away);
    page = await visit(); await back('the position at the next start');
    await page.context().close();
  });

  await runner.check('you read on and close at once: it opens where you read on to, not where you had rested', async () => {
    let page = await visit();
    await page.waitForSelector('.page.reader'); await page.waitForFunction(() => AX.state.page?.flow?.place());
    await scrollTo(page, 600); const rested = await reading(page);
    await until('the address has where you rest', async () => (await stateOf(srv)).lastPlaceState?.block === rested);
    await scrollTo(page, 2400); const there = await reading(page);
    if (there === rested) throw new Error('it did not move');
    await page.close({ runBeforeUnload: true });
    await until('the archive has where you read on to', async () => { const s = await stateOf(srv); return s.lastPlaceState?.block === there && await keptPlace(srv) === there; });
    await page.context().close();
    page = await visit(); await page.waitForFunction(b => AX.state.page?.flow?.place()?.block === b, there);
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
    await dressAll(page);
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

  await runner.check('and when you close the Studio at once, it knows where the caret stood', async () => {
    const made = await (await fetch(`${srv.baseUrl}/api/manuscripts`, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'The Lamp', kind: 'essay' }) })).json(), id = (made.manuscript || made).id, caret = async () => (await stateOf(srv))['place.' + id]?.at;
    const page = await visit('/ui/index.html#studio/' + id);
    await page.click('.cm-content'); await page.keyboard.type('He lit the lamp at dusk.');
    await until('the archive has the caret', async () => await caret() >= 24); const was = await caret();
    await page.keyboard.press('Control+Home'); await page.close({ runBeforeUnload: true });
    await until('the archive has the caret where it went last', async () => await caret() < was);
    await page.context().close();
  });

  await runner.check('a book that is gone, or a state that cannot be read, opens the Library', async () => {
    await fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'lastPlace', value: '#reader/t-gone-1' }) });
    let page = await visit();
    await page.waitForSelector('.page.library');
    await page.evaluate(() => AX.store.settled()); // it has nothing more to say, which would mend the file
    expect((await stateOf(srv)).lastPlace, '#library', 'the place');
    await page.context().close();
    fs.writeFileSync(path.join(srv.archiveDir, 'state.json'), '{"theme": "tac');
    page = await visit();
    await page.waitForSelector('.page.library');
    expect((await worn(page)).theme, 'mordant', 'the theme');
    await page.context().close();
  });

  // A browser ends a page that is busy for half a second while it closes, and the page never comes to send anything.
  await runner.check('what a page could not say because it was busy when it closed, the next one in that browser knows and says', async () => {
    const page = await visit();
    await page.waitForSelector('.page.library');
    await page.evaluate(() => AX.store.settled());
    await page.evaluate(() => { AX.store.set('lastPlace', '#studio'); setTimeout(() => { const end = performance.now() + 2500; while (performance.now() < end); }); });
    await page.close();
    expect((await stateOf(srv)).lastPlace, '#library', 'the place the archive knows');
    const next = await page.context().newPage();
    next.on('pageerror', e => errors.push(e.message));
    await next.goto(srv.baseUrl + '/', { waitUntil: 'commit' });
    await next.waitForFunction(() => window.AX?.state.route?.surface === 'studio');
    await until('the archive is told by the next page', async () => (await stateOf(srv)).lastPlace?.startsWith('#studio'));
    await next.context().close();
  });

  await runner.check('before the desktop window closes, the archive has been told everything; one that does not answer holds nobody up', async () => {
    let held = 400;
    const page = await visit('/ui/index.html#library', p => p.route('**/api/state', async r => {
      if (r.request().method() === 'PUT') await new Promise(done => setTimeout(done, held));
      await r.continue().catch(() => {});
    }));
    await page.waitForSelector('.page.library');
    const keep = () => page.evaluate(async () => {
      const t = performance.now(), root = document.documentElement;
      for (let i = 0; i < 5; i++) AX.store.set('in-line.' + i, t, { immediate: true });
      await new Promise(r => setTimeout(r)); // the first is on its way, the others stand in line
      AX.toggleLight(); AX.store.set('place.w-kept', { at: t });
      dispatchEvent(new CustomEvent('alexandria:keep'));
      while (root.dataset.keeping === 'yes') await new Promise(r => setTimeout(r, 20));
      return { said: root.dataset.keeping || 'kept', took: performance.now() - t, at: t, light: AX.store.get('light') };
    });
    const did = await keep(), has = await stateOf(srv);
    expect(did.said, 'kept', 'the answer');
    expect(has.light, did.light, 'day or night');
    expect(has['place.w-kept']?.at, did.at, 'the place');
    for (let i = 0; i < 5; i++) expect(has['in-line.' + i], did.at, 'what stood in line, ' + i);
    held = 6000;
    const again = await keep();
    expect(again.said, 'kept', 'the answer when the archive says nothing: no question is asked');
    if (again.took > 5000) throw new Error('it held the window for ' + Math.round(again.took) + ' ms');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.context().close();
  });

  await runner.check('a quick reload or reopen keeps what you changed even when PUT /api/state is 1.5 s late, and a late older PUT never overwrites a newer one', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    await authenticateContext(ctx, srv);
    let delayMs = 1500;
    let blockPut = false;
    const delayedReleases = [];
    await ctx.route('**/api/state', async r => {
      if (r.request().method() === 'PUT') {
        if (blockPut) { await r.abort('failed'); return; }
        const body = r.request().postDataJSON?.() || {};
        if (body.key === 'theme' && body.value === 'proof') {
          await new Promise(resolve => {
            const t = setTimeout(resolve, delayMs);
            delayedReleases.push(() => { clearTimeout(t); resolve(); });
          });
        } else if (delayMs > 0) {
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }
      await r.continue().catch(() => {});
    });

    try {
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(srv.baseUrl + '/ui/index.html#library', { waitUntil: 'load' });
      await page.waitForSelector('.page.library');

      // Change theme and state keys while PUT /api/state is delayed by 1.5 s, then reload immediately.
      await page.evaluate(() => {
        AX.userSetTheme('proof');
        AX.store.set('lastAnswer', { id: 's-late-1', quote: 'stone mark' });
        AX.store.set('press.pdf', { trim: '5x8' });
      });

      // Reload immediately (well before 1.5 s PUT can land) and check first paint + restored values.
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.page.library');
      expect((await worn(page)).theme, 'proof', 'theme immediately after quick reload');
      const restored = await page.evaluate(() => ({
        lastAnswer: AX.store.get('lastAnswer', null),
        pressPdf: AX.store.get('press.pdf', null),
      }));
      expect(restored.lastAnswer?.id, 's-late-1', 'lastAnswer immediately after quick reload');
      expect(restored.pressPdf?.trim, '5x8', 'press.pdf immediately after quick reload');

      // Now switch to a newer theme (habitus) and let that PUT land FAST while the earlier proof PUT is still delayed.
      delayMs = 0;
      await page.evaluate(() => AX.userSetTheme('habitus'));
      await until('the server has habitus', async () => (await stateOf(srv)).theme === 'habitus');

      // Release any held older proof PUTs and give them a moment to reach the server.
      while (delayedReleases.length) delayedReleases.shift()();
      await page.waitForTimeout(300);

      // The older late PUT (proof) must never overwrite the newer write (habitus), and the other keys must reach disk.
      const diskAfter = await stateOf(srv);
      expect(diskAfter.theme, 'habitus', 'newer theme survives late older PUT');
      await until('the server has lastAnswer and press.pdf', async () => {
        const s = await stateOf(srv);
        return s.lastAnswer?.id === 's-late-1' && s['press.pdf']?.trim === '5x8';
      });

      // Close and reopen quickly when PUT /api/state fails on close (including a 25,000-char CJK value over the keepalive byte limit).
      blockPut = true;
      const cjk = '\u6f22'.repeat(25000);
      await page.evaluate(val => {
        AX.store.set('quickCloseNote', 'kept-across-close');
        AX.store.set('largeCjkState', val);
      }, cjk);
      await page.close();

      blockPut = false;
      const reopened = await ctx.newPage();
      reopened.on('pageerror', e => errors.push(e.message));
      await reopened.goto(srv.baseUrl + '/ui/index.html#library', { waitUntil: 'load' });
      await reopened.waitForSelector('.page.library');
      const afterReopen = await reopened.evaluate(() => ({
        quickCloseNote: AX.store.get('quickCloseNote', null),
        cjkLen: (AX.store.get('largeCjkState', '') || '').length,
      }));
      expect(afterReopen.quickCloseNote, 'kept-across-close', 'key recovered after close and reopen');
      expect(afterReopen.cjkLen, 25000, '25,000-char CJK value recovered after close and reopen');
      await until('reopened page flushed both recovered keys to server', async () => {
        const s = await stateOf(srv);
        return s.quickCloseNote === 'kept-across-close' && typeof s.largeCjkState === 'string' && s.largeCjkState.length === 25000;
      });
    } finally {
      while (delayedReleases.length) delayedReleases.shift()();
      await ctx.close();
    }
  });

  await runner.check('a newer change in a second window without shared storage lands after several writes in the first', async () => {
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    await authenticateContext(ctxA, srv);
    await authenticateContext(ctxB, srv);
    try {
      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      pageA.on('pageerror', e => errors.push(e.message));
      pageB.on('pageerror', e => errors.push(e.message));
      await pageA.goto(srv.baseUrl + '/ui/index.html#library', { waitUntil: 'load' });
      await pageB.goto(srv.baseUrl + '/ui/index.html#library', { waitUntil: 'load' });
      await pageA.waitForSelector('.page.library');
      await pageB.waitForSelector('.page.library');

      // Window A makes five theme and five views writes while Window B stays open with its own storage.
      await pageA.evaluate(() => {
        for (const t of ['tacet', 'proof', 'habitus', 'mordant', 'tacet']) AX.userSetTheme(t, { quiet: true });
        for (let i = 0; i < 5; i++) AX.store.set('views', [{ name: 'A' + i }], { immediate: true });
      });
      await until('server has Window A writes', async () => {
        const s = await stateOf(srv);
        return s.theme === 'tacet' && s.views?.[0]?.name === 'A4';
      });

      // Window B now makes the newest change to both theme and views.
      await pageB.evaluate(() => {
        AX.userSetTheme('proof', { quiet: true });
        AX.store.set('views', [{ name: 'B-new' }], { immediate: true });
      });
      await until('server has Window B newer writes', async () => {
        const s = await stateOf(srv);
        return s.theme === 'proof' && s.views?.[0]?.name === 'B-new';
      });

      await pageB.reload({ waitUntil: 'load' });
      await pageB.waitForSelector('.page.library');
      expect((await worn(pageB)).theme, 'proof', 'Window B theme after reload');
      expect(await pageB.evaluate(() => AX.store.get('views', [])[0]?.name), 'B-new', 'Window B kept view after reload');
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
