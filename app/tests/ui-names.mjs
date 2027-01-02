#!/usr/bin/env node
// The one quiet name (js/names.js) for what the pointer rests on or the keys come to, in the place of the system's.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createSampleEpub, importEpubApi, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-names-'));
await fs.mkdir(path.join(dir, 'memory/notes'), { recursive: true });
await fs.writeFile(path.join(dir, 'memory/notes/Harbour.md'), 'The tide came in. [[Lamp]]\n');
await fs.writeFile(path.join(dir, 'memory/notes/Lamp.md'), 'It burned all night.\n');
const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token };
const browser = await launchBrowser(), pageErrors = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
await authenticateContext(context, srv);
const page = await context.newPage();
page.setDefaultTimeout(15000);
page.on('pageerror', (e) => pageErrors.push(e.message));
await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`);
await page.waitForSelector('#main *');

const said = () => page.evaluate(() => { const l = document.querySelector('.name-said'); return l?.matches(':popover-open') ? l.textContent : null; });
const state = () => page.evaluate(() => JSON.stringify({ label: document.querySelector('.name-said')?.textContent ?? null, open: !!document.querySelector('.name-said')?.matches(':popover-open'), two: document.getElementById('say-two')?.getAttribute('title') ?? null, under: [...document.querySelectorAll(':hover')].map((e) => e.id || e.tagName).slice(-3), box: document.getElementById('say-two')?.getBoundingClientRect().toJSON() }));
const shows = (text) => page.waitForFunction((t) => { const l = document.querySelector('.name-said'); return !!l?.matches(':popover-open') && l.textContent === t; }, text).catch(async () => { throw new Error(`no “${text}” came: ${await state()} at ${new Error().stack.split('\n')[2]?.trim()}`); });
const of = (id) => page.evaluate((i) => { const e = document.getElementById(i); return { title: e.getAttribute('title'), label: e.getAttribute('aria-label'), described: e.getAttribute('aria-description') }; }, id);
// Buttons of our own over whatever the page holds, so that the checks do not hang on any one screen.
const put = () => page.evaluate(() => {
  document.getElementById('probe')?.remove();
  const box = document.createElement('div');
  box.id = 'probe';
  box.style.cssText = 'position:fixed;left:40px;top:300px;z-index:99;display:flex;gap:40px;background:#fff;padding:20px';
  box.innerHTML = '<button id="say-one" title="Close (Esc)">×</button><button id="say-two" title="A second one">Two</button><span title="The whole row" id="say-row"><button id="say-three" title="Only this one">Three</button></span>';
  document.body.append(box);
});
const away = () => page.mouse.move(900, 700);
const unshown = () => page.waitForFunction(() => !document.querySelector('.name-said')?.matches(':popover-open')).catch(async () => { throw new Error(`the label stayed: ${await state()} at ${new Error().stack.split('\n')[2]?.trim()}`); });

try {
  await runner.check('names: under the pointer the title is lent to one label, and given back', async () => {
    await put(); await away();
    await page.hover('#say-one');
    assert.deepEqual(await of('say-one'), { title: null, label: null, described: 'Close (Esc)' }, 'lent at once, so that the system draws nothing');
    assert.equal(await said(), null, 'and not said before the wait is over');
    await shows('Close (Esc)');
    await page.hover('#say-two');
    assert.deepEqual(await of('say-one'), { title: 'Close (Esc)', label: null, described: null });
    await shows('A second one');
    assert.equal(await page.locator('.name-said').count(), 1);
    await away();
    await unshown();
    assert.equal((await of('say-two')).title, 'A second one');
  });

  await runner.check('names: the nearest name is said, and none round it is left for the system', async () => {
    await put(); await away();
    await page.hover('#say-three');
    await shows('Only this one');
    assert.equal((await of('say-row')).title, null);
    await away();
    assert.equal((await of('say-row')).title, 'The whole row');
    assert.equal((await of('say-three')).title, 'Only this one');
  });

  await runner.check('names: at the foot of the window it stands above the whole sign, wherever the pointer is on it', async () => {
    await put(); await away();
    await page.evaluate(() => Object.assign(document.getElementById('probe').style, { top: 'auto', bottom: '4px', padding: '0 20px' }));
    const sign = await page.locator('#say-two').boundingBox();
    await page.mouse.move(sign.x + sign.width / 2, sign.y + sign.height - 2, { steps: 4 });
    await shows('A second one');
    const label = await page.locator('.name-said').boundingBox();
    assert.ok(label.y + label.height <= sign.y, `the label ends above the sign and not on what is beside it: ${JSON.stringify({ label, sign })}`);
    await away();
    await unshown();
  });

  await runner.check('names: gone on a press and a key, and the newest title is the one given back', async () => {
    for (const how of ['press', 'key']) {
      await put(); await away();
      await page.hover('#say-two');
      await shows('A second one');
      if (how === 'press') await page.mouse.down();
      else await page.keyboard.press('Shift');
      await unshown();
      assert.equal((await of('say-two')).title, null, `${how}: still lent while the pointer rests`);
      if (how === 'press') await page.mouse.up();
      await away();
    }
    await put(); await away();
    await page.hover('#say-two');
    await shows('A second one');
    await page.evaluate(() => { document.getElementById('say-two').title = 'Another by now'; });
    await shows('Another by now');
    assert.equal((await of('say-two')).title, null);
    await away();
    assert.equal((await of('say-two')).title, 'Another by now');
    await page.hover('#say-one');
    await shows('Close (Esc)');
    await page.evaluate(() => document.getElementById('probe').remove());
    await unshown();
    await away();
  });

  await runner.check('names: a scroll of something else leaves it; it goes when the thing moves or hides, and returns only after the pointer moves', async () => {
    await put(); await away();
    await page.hover('#say-two');
    await page.evaluate(() => document.getElementById('probe').dispatchEvent(new Event('scroll')));
    await shows('A second one'); // a scroll that moves nothing does not stop it from coming
    await page.evaluate(() => document.getElementById('probe').dispatchEvent(new Event('scroll')));
    await page.waitForTimeout(150);
    assert.equal(await said(), 'A second one', 'nor put it away');
    // Moving the control hides the tip and keeps it quiet until the pointer really moves.
    const beforeBox = await page.locator('#say-two').boundingBox();
    await page.evaluate(() => { document.getElementById('probe').style.top = '304px'; });
    await unshown();
    await page.waitForTimeout(750);
    assert.equal(await said(), null, 'tip must stay away after control moves while pointer stands still');
    // Real pointer movement (> 4 px) restores normal hover tip.
    const afterBox = await page.locator('#say-two').boundingBox();
    await page.mouse.move(afterBox.x + afterBox.width / 2 + 8, afterBox.y + afterBox.height / 2);
    await shows('A second one');
    // Hiding the control (opacity 0 / pointer-events none) hides the tip and keeps it quiet even if it reappears without pointer movement.
    await page.evaluate(() => { Object.assign(document.getElementById('say-two').style, { opacity: '0', pointerEvents: 'none' }); });
    await unshown();
    await page.evaluate(() => { Object.assign(document.getElementById('say-two').style, { opacity: '', pointerEvents: '' }); });
    await page.waitForTimeout(750);
    assert.equal(await said(), null, 'tip must not return after hiding and reappearing without pointer movement');
    assert.ok(beforeBox && afterBox);
    await away();
  });

  await runner.check('names: what the app writes meanwhile stays its own, and a title emptied leaves no empty box', async () => {
    await put(); await away();
    await page.hover('#say-one');
    await shows('Close (Esc)');
    await page.evaluate(() => document.getElementById('say-one').setAttribute('aria-description', 'Written by the app'));
    await away();
    assert.deepEqual(await of('say-one'), { title: 'Close (Esc)', label: null, described: 'Written by the app' });
    await put(); await away();
    await page.hover('#say-two');
    await shows('A second one');
    await page.evaluate(() => { document.getElementById('say-two').title = ''; });
    await unshown();
    assert.deepEqual(await of('say-two'), { title: null, label: null, described: null });
    await page.evaluate(() => { document.getElementById('say-two').title = 'Back again'; });
    await shows('Back again');
    await away();
    assert.deepEqual(await of('say-two'), { title: 'Back again', label: null, described: null });
  });

  await runner.check('names: said for what Tab comes to, under it, gone on Esc; not for a focus given by the app', async () => {
    await put(); await away();
    await page.evaluate(() => document.getElementById('say-one').focus());
    await page.keyboard.press('Tab');
    await shows('A second one');
    assert.equal((await of('say-two')).title, 'A second one', 'nothing is lent to the keys');
    const [button, label] = await page.evaluate(() => [document.getElementById('say-two').getBoundingClientRect().bottom, document.querySelector('.name-said').getBoundingClientRect().top]);
    assert.ok(label >= button, 'under it');
    await page.keyboard.press('Escape');
    await unshown();
    await page.evaluate(() => { document.activeElement.blur(); });
    await page.click('#probe', { position: { x: 2, y: 2 } });
    await page.evaluate(() => document.getElementById('say-one').focus());
    await page.waitForTimeout(800); // longer than the wait, to see that nothing comes
    assert.equal(await said(), null);
  });

  await runner.check('names: what the keys brought is not said again once its thing is out of sight', async () => {
    await put(); await away();
    await page.evaluate(() => {
      const box = document.getElementById('probe');
      box.style.cssText += ';display:block;height:40px;overflow:auto';
      box.insertAdjacentHTML('beforeend', '<div style="height:300px"></div>');
      document.getElementById('say-one').focus();
    });
    await page.keyboard.press('Tab');
    await shows('A second one');
    await page.evaluate(() => { document.getElementById('probe').scrollTop = 200; });
    await unshown();
    await page.waitForTimeout(800); // longer than the wait, to see that it stays away
    assert.equal(await said(), null, 'said for a thing that was scrolled away');
    await page.evaluate(() => { document.getElementById('probe').scrollTop = 0; });
    await shows('A second one');
    // Under something else it is not said either.
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="lid" style="position:fixed;inset:0;z-index:100;background:#fff"></div>'));
    await unshown();
    await page.evaluate(() => document.getElementById('lid').remove());
    await shows('A second one');
    await page.keyboard.press('Escape');
  });

  await runner.check('names: in a graph, in its own frame, said by the same label', async () => {
    await page.evaluate(() => { document.getElementById('probe')?.remove(); location.hash = '#graph'; });
    await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached', timeout: 60000 });
    assert.equal(await page.evaluate(() => document.querySelector('.graph-frame').getAttribute('title')), null, 'the frame itself has no name for the system to draw');
    await page.evaluate(() => {
      const doc = document.querySelector('#graph-host iframe:not([hidden])').contentDocument, b = doc.createElement('button');
      b.id = 'inner'; b.title = 'Inside the drawing'; b.textContent = 'In';
      b.style.cssText = 'position:fixed;left:200px;top:200px;z-index:99999;padding:20px';
      doc.body.append(b);
    });
    const at = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe:not([hidden])'), a = f.getBoundingClientRect(), r = f.contentDocument.getElementById('inner').getBoundingClientRect();
      return { x: a.left + r.left + r.width / 2, y: a.top + r.top + r.height / 2 };
    });
    await page.mouse.move(at.x, at.y);
    await shows('Inside the drawing');
    const top = await page.evaluate(() => document.querySelector('.name-said').getBoundingClientRect().top);
    assert.ok(Math.abs(top - (at.y + 20)) < 3, 'by the pointer, wherever the frame stands');
    await page.mouse.move(at.x, at.y - 150);
    await unshown();
  });

  await runner.check('names: stops polling once still at rest and restores lent titles when removed', async () => {
    await put(); await away();
    await page.hover('#say-one');
    await shows('Close (Esc)');
    // Removing a hovered element without moving the pointer must hide the label and restore its title.
    const restoredTitle = await page.evaluate(() => {
      const btn = document.getElementById('say-one');
      document.getElementById('probe').remove();
      return new Promise((resolve) => setTimeout(() => resolve(btn.getAttribute('title')), 150));
    });
    await unshown();
    assert.equal(restoredTitle, 'Close (Esc)', 'title restored when hovered element is detached');

    // Leaving the pointer still on a button does not keep a 50 ms setInterval running forever.
    await put(); await away();
    await page.evaluate(() => {
      window.__intervals = 0;
      window.__timeouts = 0;
      const origSetTimeout = window.setTimeout;
      const origSetInterval = window.setInterval;
      window.__origSetTimeout = origSetTimeout;
      window.__origSetInterval = origSetInterval;
      window.setTimeout = function (...args) { window.__timeouts++; return origSetTimeout.apply(this, args); };
      window.setInterval = function (...args) { window.__intervals++; return origSetInterval.apply(this, args); };
    });
    await page.hover('#say-two');
    await shows('A second one');
    await page.waitForTimeout(3300); // past ACTIVE_MS (3000ms) -> backoff from 50ms to 250ms
    const intervals = await page.evaluate(() => { const n = window.__intervals; window.__timeouts = 0; return n; });
    await page.waitForTimeout(1000);
    const backedOffTimeouts = await page.evaluate(() => {
      const n = window.__timeouts;
      window.setTimeout = window.__origSetTimeout;
      window.setInterval = window.__origSetInterval;
      return n;
    });
    assert.equal(intervals, 0, `expected no setInterval polling (intervals=${intervals})`);
    assert.ok(backedOffTimeouts <= 8, `expected backed-off polling <= 8/s after 3 s stillness, got ${backedOffTimeouts}`);
    await away();
  });

  await runner.check('names: closing Search with Escape does not leave the Search tip behind under a still pointer', async () => {
    await page.evaluate(() => { document.getElementById('probe')?.remove(); window.AX.go('#library'); });
    await page.waitForSelector('#to-search');
    await away();
    const expectedTip = await page.locator('#to-search').getAttribute('title');
    assert.ok(expectedTip && /^Search\b/.test(expectedTip), `expected Search title, got ${expectedTip}`);
    const box = await page.locator('#to-search').boundingBox();
    assert.ok(box, '#to-search button must be visible');
    const cx = Math.round(box.x + box.width / 2), cy = Math.round(box.y + box.height / 2);

    // Click Search with the pointer, wait for #finder, press Escape without moving the mouse.
    await page.mouse.move(cx, cy);
    await page.mouse.click(cx, cy);
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('finder')?.hidden === true);

    // Tip must stay away even past RAIL_WAIT (700ms) while the pointer remains still, and native title stays lent.
    await page.waitForTimeout(950);
    assert.equal(await said(), null, 'Search tip must not linger or reappear after Escape closes Search');
    assert.equal(await page.evaluate(() => document.getElementById('to-search').getAttribute('title')), null, 'native title stays lent while pointer rests there');

    // Moving the pointer away and back onto Search restores normal hover tip behavior.
    await away();
    await page.mouse.move(cx, cy);
    await shows(expectedTip);
    await away();
    await unshown();
  });

  await runner.check('names: Forward tip clears on click and on route change, never lingering over the new page', async () => {
    await page.evaluate(() => { document.getElementById('probe')?.remove(); window.AX.go('#library'); });
    await page.waitForSelector('.page.library');
    await page.evaluate(() => window.AX.go('#settings/agents'));
    await page.waitForFunction(() => location.hash === '#settings/agents');
    await page.waitForSelector('.page h1, .page h2');
    await page.locator('#back').click();
    await page.waitForSelector('.page.library');
    await page.waitForFunction(() => document.getElementById('forward')?.disabled === false);
    await away();

    const fwdTip = await page.locator('#forward').getAttribute('title');
    assert.ok(fwdTip && /Forward/.test(fwdTip), `expected Forward title, got ${fwdTip}`);
    const box = await page.locator('#forward').boundingBox();
    assert.ok(box, '#forward button must be visible');
    const cx = Math.round(box.x + box.width / 2), cy = Math.round(box.y + box.height / 2);

    // Hover Forward until its tip shows, then click it (with 2 px hand jitter) to go to Agents.
    await page.mouse.move(cx, cy);
    await shows(fwdTip);
    await page.mouse.down();
    await page.mouse.move(cx + 2, cy + 1);
    await page.mouse.up();
    await page.waitForFunction(() => location.hash === '#settings/agents' && document.getElementById('forward')?.disabled === true);
    await unshown();
    await page.waitForTimeout(950);
    assert.equal(await said(), null, 'Forward tip must not stay behind over Agents after clicking Forward');

    // Pure route change (without clicking Forward) also hides an open Forward tip and keeps it quiet until the pointer moves.
    await page.locator('#back').click();
    await page.waitForSelector('.page.library');
    await page.waitForFunction(() => document.getElementById('forward')?.disabled === false);
    await away();
    await page.mouse.move(cx, cy);
    await shows(fwdTip);
    await page.evaluate(() => { location.hash = '#settings/agents'; });
    await page.waitForFunction(() => location.hash === '#settings/agents');
    await unshown();
    await page.waitForTimeout(950);
    assert.equal(await said(), null, 'Forward tip must not stay behind after route change under a stationary pointer');
    await away();
  });

  await runner.check('names: Reader foot Contents tip clears on press and stays away until the pointer really moves', async () => {
    const imported = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub', srv.token);
    const workId = imported.work?.id || imported.workId || imported.id;
    assert.ok(workId, `expected workId from import, got ${JSON.stringify(imported)}`);

    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#reader/${workId}`);
    await page.waitForSelector('.read-foot');
    // Fold left bar so the Reader foot Contents button is shown.
    const folded = await page.evaluate(() => document.documentElement.dataset.railFolded === 'true');
    if (!folded) await page.keyboard.press('Control+\\');
    const contentsBtn = page.locator('.read-foot button[title^="Contents"]');
    await contentsBtn.waitFor({ state: 'visible', timeout: 8000 });
    await away();

    const contentsTip = await contentsBtn.getAttribute('title');
    assert.ok(contentsTip && /^Contents\b/.test(contentsTip), `expected Contents title, got ${contentsTip}`);
    const box = await contentsBtn.boundingBox();
    assert.ok(box, 'Contents button must be visible');
    const cx = Math.round(box.x + box.width / 2), cy = Math.round(box.y + box.height / 2);

    // Hover until "Contents (C)" shows, then press it (with 2 px hand jitter).
    await page.mouse.move(cx, cy);
    await shows(contentsTip);
    await page.mouse.down();
    await page.mouse.move(cx + 2, cy + 1);
    await page.mouse.up();
    await page.waitForSelector('.page-panel:not([hidden])');
    await unshown();
    await page.waitForTimeout(950);
    assert.equal(await said(), null, 'Contents tip must not linger after pressing Contents');

    // Closing Contents with Escape while pointer stays still also keeps the tip away.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.page-panel')?.hidden === true);
    await page.waitForTimeout(950);
    assert.equal(await said(), null, 'Contents tip must not reappear over the Reader foot until pointer moves');

    // Moving away and back restores normal tip behavior.
    await away();
    await page.mouse.move(cx, cy);
    await shows(contentsTip);
    await away();
    await unshown();
  });

  await runner.check('names: no page error', () => assert.deepEqual(pageErrors, []));
} finally {
  await browser.close();
  await raw.close();
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
