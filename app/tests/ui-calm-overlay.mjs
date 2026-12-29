#!/usr/bin/env node
// Calm overlays (ui/js/overlay.js), menus (ui/js/menu.js) and toast (ui/js/pieces.js):
// GPU-only motion from theme tokens, interactive from frame 1, press-beside rule aligned with #1512,
// mutual exclusion, Escape stack, focus return and reduced motion.
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const is = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
const parseMs = (raw) => {
  let max = 0;
  for (const part of String(raw || '').split(',')) {
    const p = part.trim();
    const n = parseFloat(p);
    if (!Number.isFinite(n) || n <= 0) continue;
    max = Math.max(max, /ms$/i.test(p) ? n : n * 1000);
  }
  return max;
};

let srv = null, browser = null;
try {
  srv = await startRealServer();
  browser = await launchBrowser();
  await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html#library`);
  await page.waitForSelector('.shelf [role=option]');

  await runner.check('menu uses GPU-only calm timing from theme tokens and opens from its button edge', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      await page.evaluate(([t, l]) => {
        document.documentElement.dataset.theme = t;
        document.documentElement.dataset.light = l;
      }, [theme, light]);
      const trigger = page.getByRole('button', { name: 'Add from' });
      await trigger.click();
      const info = await page.evaluate(() => {
        const btn = document.querySelector('button[aria-label="Add from"]');
        const el = document.querySelector('.menu-list[role=menu]');
        const row = el.querySelector('button');
        const cs = getComputedStyle(el);
        const er = el.getBoundingClientRect();
        const btnTextX = btn.getBoundingClientRect().left + (parseFloat(getComputedStyle(btn).paddingLeft) || 0) + (parseFloat(getComputedStyle(btn).borderLeftWidth) || 0);
        const rowTextX = row.getBoundingClientRect().left + (parseFloat(getComputedStyle(row).paddingLeft) || 0);
        return {
          ov: el.classList.contains('ov'),
          pace: el.dataset.ovPace,
          from: el.dataset.ovFrom,
          ox: el.style.getPropertyValue('--ov-ox'),
          oy: el.style.getPropertyValue('--ov-oy'),
          prop: cs.transitionProperty,
          dur: cs.transitionDuration,
          clamped: er.left <= 6 || er.right >= innerWidth - 6,
          alignDiff: Math.abs(rowTextX - btnTextX),
        };
      });
      ok(info.ov, `${theme}: missing .ov`);
      is(info.pace, 'quick', `${theme}: menu pace`);
      ok(info.from === 'down' || info.from === 'up', `${theme}: menu direction (${info.from})`);
      is(info.oy, info.from === 'down' ? '0%' : '100%', `${theme}: menu origin edge`);
      if (!info.clamped) ok(info.alignDiff <= 3, `${theme}: menu text should align under button text (diff=${info.alignDiff.toFixed(1)}px)`);
      const props = info.prop.split(',').map((s) => s.trim());
      ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `${theme}: non-GPU transition props: ${info.prop}`);
      const inMs = parseMs(info.dur);
      ok(inMs > 0 && inMs <= 180, `${theme}: entrance duration out of range (${info.dur})`);
      await page.keyboard.press('Escape');
      is(await page.locator('[role=menu]').count(), 0, `${theme}: role=menu removed synchronously on Escape`);
      await page.waitForFunction(() => !document.querySelector('.menu-list'));
    }
  });

  await runner.check('menu is interactive from frame 1 and exits faster than it enters', async () => {
    const res = await page.evaluate(async () => {
      const { openMenu, closeMenu } = await import('/ui/js/menu.js');
      const b = document.createElement('button');
      b.textContent = 'Trigger';
      b.style.cssText = 'position:fixed;left:500px;top:140px;z-index:20';
      document.body.append(b);
      let chose = '';
      const el = openMenu(b, [
        { label: 'Alpha', act() { chose = 'Alpha'; } },
        { label: 'Beta', act() { chose = 'Beta'; } },
      ]);
      const openCs = getComputedStyle(el);
      const inDur = openCs.transitionDuration;
      const peOpen = openCs.pointerEvents;
      const row = el.querySelector('button');
      const btnTextX = b.getBoundingClientRect().left + (parseFloat(getComputedStyle(b).paddingLeft) || 0) + (parseFloat(getComputedStyle(b).borderLeftWidth) || 0);
      const rowTextX = row.getBoundingClientRect().left + (parseFloat(getComputedStyle(row).paddingLeft) || 0);
      const downFrom = el.dataset.ovFrom;
      const downOy = el.style.getPropertyValue('--ov-oy');
      const alignDiff = Math.abs(rowTextX - btnTextX);
      // Click second item immediately on frame 1 without waiting for entrance to finish
      el.querySelectorAll('button')[1].click();
      const leavingCs = getComputedStyle(el);
      const outDur = leavingCs.transitionDuration;
      const peLeaving = leavingCs.pointerEvents;
      const roleLeaving = el.getAttribute('role');
      const expandedAfter = b.getAttribute('aria-expanded');
      closeMenu(false, { immediate: true });
      b.remove();
      return { chose, inDur, outDur, peOpen, peLeaving, roleLeaving, expandedAfter, downFrom, downOy, alignDiff };
    });
    is(res.chose, 'Beta', 'frame-1 click chose item');
    is(res.downFrom, 'down', 'unclamped menu direction below button');
    is(res.downOy, '0%', 'unclamped menu origin edge');
    ok(res.alignDiff <= 3, `unclamped menu text should align under button text (diff=${res.alignDiff.toFixed(1)}px)`);
    is(res.peOpen, 'auto', 'interactive on frame 1');
    is(res.peLeaving, 'none', 'non-interactive while leaving');
    is(res.roleLeaving, null, 'role stripped while leaving');
    is(res.expandedAfter, 'false', 'aria-expanded reset immediately');
    const inMs = parseMs(res.inDur), outMs = parseMs(res.outDur);
    ok(inMs > 0 && outMs > 0 && outMs < inMs, `exit (${outMs}ms) should be faster than enter (${inMs}ms)`);
  });

  await runner.check('press beside on bare page closes without reaching the page; press on a real control closes AND runs it', async () => {
    const order = page.getByRole('button', { name: 'Add from' });
    // Install a bare-page hit counter on the empty Library background
    await page.evaluate(() => {
      window.__bareHits = { down: 0, click: 0 };
      const box = document.createElement('div');
      box.id = 'bare-probe';
      box.style.cssText = 'position:fixed;left:1300px;top:400px;width:200px;height:200px;z-index:10';
      box.addEventListener('pointerdown', () => window.__bareHits.down++);
      box.addEventListener('click', () => window.__bareHits.click++);
      document.body.append(box);
    });

    // 1. Bare page press closes menu ONLY (swallows pointerdown + click)
    await order.click();
    is(await page.locator('[role=menu]').count(), 1, 'menu open before bare click');
    await page.mouse.click(1400, 500);
    is(await page.locator('[role=menu]').count(), 0, 'menu closed by bare click');
    const hits1 = await page.evaluate(() => ({ ...window.__bareHits }));
    is(hits1.down, 0, 'bare page did not receive pointerdown');
    is(hits1.click, 0, 'bare page did not receive click');

    // 2. Next press on bare page works normally (swallow disarmed)
    await page.mouse.click(1400, 500);
    const hits2 = await page.evaluate(() => ({ ...window.__bareHits }));
    is(hits2.down, 1, 'subsequent bare pointerdown works');
    is(hits2.click, 1, 'subsequent bare click works');

    // 3. Press on a real control (#to-search in #head) closes menu AND opens Search on the VERY FIRST PRESS
    await order.click();
    is(await page.locator('[role=menu]').count(), 1, 'menu open before head press');
    await page.locator('#to-search').click();
    is(await page.locator('[role=menu]').count(), 0, 'menu closed by head button press');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });

    // 4. Press on own trigger button toggles menu closed without reopening
    await order.click();
    is(await page.locator('[role=menu]').count(), 1, 'menu open');
    await order.click();
    is(await page.locator('[role=menu]').count(), 0, 'menu closed by own trigger');

    await page.evaluate(() => document.getElementById('bare-probe')?.remove());
  });

  await runner.check('overlay stack handles mutual exclusion, coexistence, Escape order, dismissOutside=false, closeButton and focus return', async () => {
    const res = await page.evaluate(async () => {
      const { registerOverlay, closeTopOverlay, closeButton, overlayOpen } = await import('/ui/js/overlay.js');
      const log = [];
      const host = document.createElement('div');
      document.body.append(host);
      const callerA = Object.assign(document.createElement('button'), { textContent: 'Open A' });
      const callerB = Object.assign(document.createElement('button'), { textContent: 'Open B' });
      const pageSpot = Object.assign(document.createElement('div'), { tabIndex: -1, textContent: 'Page' });
      const panelA = document.createElement('div');
      const panelB = document.createElement('div');
      const voice = document.createElement('div');
      const voiceBtn = Object.assign(document.createElement('button'), { textContent: 'Pause' });
      voice.append(voiceBtn);
      host.append(callerA, callerB, pageSpot, panelA, panelB, voice);

      const closeBtn = closeButton(() => log.push('x-clicked'));
      panelA.append(closeBtn);
      const btnRect = closeBtn.getBoundingClientRect();
      const btnLabel = closeBtn.getAttribute('aria-label');

      const regA = registerOverlay({ el: panelA, group: 'panel', dismissOutside: true, onClose: ({ reason }) => { panelA.hidden = true; log.push('A:' + reason); } });
      const regB = registerOverlay({ el: panelB, group: 'panel', dismissOutside: true, onClose: ({ reason }) => { panelB.hidden = true; log.push('B:' + reason); } });
      const regV = registerOverlay({ el: voice, group: 'voice', coexist: true, dismissOutside: false, pageFocus: () => pageSpot.focus({ preventScroll: true }), onClose: ({ reason }) => { voice.hidden = true; log.push('V:' + reason); } });

      // Mutual exclusion within group 'panel'
      callerA.focus();
      panelA.hidden = false; regA.open({ from: callerA });
      panelB.hidden = false; regB.open({ from: callerB });
      const aOpenAfterB = regA.isOpen();
      const bOpenAfterB = regB.isOpen();

      // Coexistence with voice (dismissOutside: false)
      voice.hidden = false; regV.open({ from: document.body });
      voiceBtn.focus();
      const bothOpen = regB.isOpen() && regV.isOpen();

      // Bare page pointerdown closes B (dismissOutside: true) but leaves V (dismissOutside: false) open
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      const bAfterOutside = regB.isOpen();
      const vAfterOutside = regV.isOpen();

      // closeTopOverlay closes V and returns focus to pageFocus (not document.body)
      const closedV = closeTopOverlay();
      const focusAfterV = document.activeElement === pageSpot;
      const anyLeft = overlayOpen();

      // Legenda closeButton font check
      document.documentElement.dataset.theme = 'legenda';
      const legendaFont = getComputedStyle(closeBtn).fontFamily;
      const youFont = getComputedStyle(document.documentElement).getPropertyValue('--f-you').trim().replace(/["']/g, '').split(',')[0].trim();

      regA.destroy(); regB.destroy(); regV.destroy();
      host.remove();
      return { aOpenAfterB, bOpenAfterB, bothOpen, bAfterOutside, vAfterOutside, closedV, focusAfterV, anyLeft, btnW: btnRect.width, btnH: btnRect.height, btnLabel, legendaFont, youFont, log };
    });
    is(res.aOpenAfterB, false, 'panel B replaced panel A');
    is(res.bOpenAfterB, true, 'panel B open');
    is(res.bothOpen, true, 'voice coexists with panel B');
    is(res.bAfterOutside, false, 'panel B closed on bare page press');
    is(res.vAfterOutside, true, 'voice stayed open on bare page press');
    is(res.closedV, true, 'Escape closed voice');
    is(res.focusAfterV, true, 'focus returned to page spot without dropping to body');
    is(res.anyLeft, false, 'stack empty');
    is(res.btnLabel, 'Close', 'close button aria-label');
    ok(res.btnW >= 24 && res.btnH >= 24, `close button >= 24px (got ${res.btnW}x${res.btnH})`);
    ok(res.legendaFont.toLowerCase().includes(res.youFont.toLowerCase()), `Legenda close button uses --f-you (${res.legendaFont} vs ${res.youFont})`);
  });

  await runner.check('toast rises calmly without stealing focus and has no close cross', async () => {
    const trigger = page.getByRole('button', { name: 'Add from' });
    await trigger.focus();
    const res = await page.evaluate(async () => {
      const { toast } = await import('/ui/js/pieces.js');
      const before = document.activeElement;
      toast('Saved calmly.', 4000);
      const t = document.getElementById('toast');
      const cs = getComputedStyle(t);
      const rect = t.getBoundingClientRect();
      const main = document.getElementById('main').getBoundingClientRect();
      const centerErr = Math.abs((rect.left + rect.width / 2) - (main.left + main.width / 2));
      const hasClose = Boolean(t.querySelector('.ov-close'));
      const keptFocus = document.activeElement === before;
      t.hidden = true;
      return { ov: t.classList.contains('ov'), from: t.dataset.ovFrom, pace: t.dataset.ovPace, prop: cs.transitionProperty, dur: cs.transitionDuration, centerErr, hasClose, keptFocus };
    });
    ok(res.ov, 'toast has .ov');
    is(res.from, 'foot', 'toast rises from foot');
    is(res.pace, 'quick', 'toast quick pace');
    is(res.hasClose, false, 'toast has no close cross');
    is(res.keptFocus, true, 'toast does not steal focus');
    ok(res.centerErr <= 2, `toast centered horizontally (err=${res.centerErr})`);
    const props = res.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `toast GPU-only props: ${res.prop}`);
    ok(parseMs(res.dur) > 0 && parseMs(res.dur) <= 180, `toast duration in range (${res.dur})`);
  });

  await runner.check('reduced motion disables overlay movement and duration completely', async () => {
    const rpage = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(rpage.context(), srv);
    rpage.on('pageerror', (e) => errors.push(e.message));
    await rpage.goto(`${srv.baseUrl}/ui/index.html#library`);
    await rpage.waitForSelector('.shelf [role=option]');
    const order = rpage.getByRole('button', { name: 'Add from' });
    await order.click();
    const info = await rpage.evaluate(() => {
      const el = document.querySelector('.menu-list[role=menu]');
      const cs = getComputedStyle(el);
      return { dur: cs.transitionDuration, tx: cs.transform };
    });
    is(parseMs(info.dur), 0, 'reduced motion duration is 0');
    is(info.tx, 'none', 'reduced motion transform is none');
    await rpage.keyboard.press('Escape');
    // Under reduced motion, menu is removed synchronously on Escape
    is(await rpage.locator('.menu-list').count(), 0, 'reduced motion removes menu synchronously');
    await rpage.close();
  });

  await runner.check('no page errors', async () => is(errors.join(' | '), '', 'errors'));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
