#!/usr/bin/env node
// Reader calm overlays: Contents (.page-panel), Type (.type-sheet), Voice (.voice-line) and selection bar (.selbar).
// Verifies GPU-only theme timing, visible accessible ×, press-beside rule (including Voice staying open),
// fade-only selection bar, mutual exclusion, focus return without scrolling, and reduced motion.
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
  const imported = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const workId = imported.work?.id || imported.id;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html#reader/${workId}`);
  await page.waitForSelector('.book .blk');
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    store.set('theme', 'proof');
    store.set('light', 'night');
    store.set('type', { ...store.get('type', {}), turned: false });
  });
  await page.reload();
  await page.waitForSelector('.book .blk');

  await runner.check('Reader Contents enters calmly from left, has visible accessible ×, exits faster, and returns focus cleanly', async () => {
    const btn = page.locator('.read-foot button', { hasText: 'Contents' });
    await btn.click();
    await page.waitForSelector('.page-panel:not([hidden])');
    const info = await page.evaluate(() => {
      const el = document.querySelector('.page-panel:not(.word-panel)');
      const cs = getComputedStyle(el);
      const prop = cs.transitionProperty;
      const dur = cs.transitionDuration;
      const x = el.querySelector('.pp-top .ov-close');
      const xr = x?.getBoundingClientRect();
      return {
        ov: el.classList.contains('ov'),
        from: el.dataset.ovFrom,
        prop,
        dur,
        xLabel: x?.getAttribute('aria-label'),
        xW: xr?.width || 0,
        xH: xr?.height || 0,
        activeIsInput: document.activeElement?.matches('.pp-find'),
      };
    });
    ok(info.ov, 'Contents has .ov');
    is(info.from, 'left', 'Contents slides from left');
    is(info.xLabel, 'Close', 'Contents × aria-label');
    ok(info.xW >= 24 && info.xH >= 24, `Contents × >= 24px (got ${info.xW}x${info.xH})`);
    is(info.activeIsInput, true, 'Contents focuses Find field immediately on frame 1');
    const props = info.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `Contents GPU-only props: ${info.prop}`);
    const inMs = parseMs(info.dur);
    ok(inMs > 0 && inMs <= 180, `Contents enter duration (${info.dur})`);

    // Click × immediately (interactive on frame 1) -> closes and returns focus to Contents button
    await page.locator('.page-panel:not(.word-panel) .pp-top .ov-close').click();
    const afterX = await page.evaluate(() => {
      const el = document.querySelector('.page-panel:not(.word-panel)');
      return { hidden: el.hidden, outDur: getComputedStyle(el).transitionDuration, active: document.activeElement?.textContent?.trim() };
    });
    is(afterX.hidden, true, 'Contents hidden synchronously on ×');
    is(afterX.active, 'Contents', 'focus returned to Contents button');
    const outMs = parseMs(afterX.outDur);
    ok(outMs > 0 && outMs < inMs, `Contents exit (${outMs}ms) faster than enter (${inMs}ms)`);

    // Open by key 'c' from the page -> Escape returns focus to the page without scrolling
    const beforeScroll = await page.evaluate(() => {
      const sc = document.querySelector('.page-run');
      sc.scrollTop = 120;
      document.querySelector('.book .blk')?.focus?.();
      document.body.focus();
      return sc.scrollTop;
    });
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden])');
    await page.keyboard.press('Escape');
    const afterKey = await page.evaluate(() => ({
      hidden: document.querySelector('.page-panel:not(.word-panel)').hidden,
      scrollTop: document.querySelector('.page-run').scrollTop,
      notBody: document.activeElement !== document.body,
    }));
    is(afterKey.hidden, true, 'Contents closed by Escape');
    is(afterKey.scrollTop, beforeScroll, 'scroll position unchanged on focus return');
    is(afterKey.notBody, true, 'focus returned to page, not document.body');
  });

  await runner.check('Reader Contents press beside on bare page closes only (even if held >500ms); press on real control closes AND runs it', async () => {
    const btn = page.locator('.read-foot button', { hasText: 'Contents' });
    await btn.click();
    await page.waitForSelector('.page-panel:not([hidden])');
    // Hold press for 550ms on bare right margin -> closes Contents without starting a margin note or turning a page
    const marginBox = await page.evaluate(() => {
      const r = document.querySelector('.reading-host').getBoundingClientRect();
      return { x: Math.round(r.right - 80), y: Math.round(r.top + r.height / 2) };
    });
    await page.mouse.move(marginBox.x, marginBox.y);
    await page.mouse.down();
    await page.waitForTimeout(550);
    await page.mouse.up();
    const afterBare = await page.evaluate(() => ({
      hidden: document.querySelector('.page-panel:not(.word-panel)').hidden,
      notesCount: document.querySelectorAll('.note.mk-you').length,
    }));
    is(afterBare.hidden, true, 'Contents closed by held bare-page press');
    is(afterBare.notesCount, 0, 'held bare-page press did not begin a margin note');

    // Press beside on Find button in .read-foot while Contents is open switches straight to Find on one press
    await btn.click();
    await page.waitForSelector('.page-panel:not([hidden])');
    await page.locator('.read-foot button', { hasText: 'Find' }).click();
    const afterSearchSwitch = await page.evaluate(() => ({
      contentsHidden: document.querySelector('.page-panel:not(.word-panel)').hidden,
      searchExpanded: document.querySelectorAll('.read-foot button')[1]?.getAttribute('aria-expanded'),
      activeIsFind: document.activeElement?.matches('.pp-find'),
    }));
    is(afterSearchSwitch.contentsHidden, false, 'panel stays open when switching Contents to Search');
    is(afterSearchSwitch.searchExpanded, 'true', 'Search marked expanded on first press');
    is(afterSearchSwitch.activeIsFind, true, 'Find focused on first Search press');

    // Press beside on a real control (Type button in .read-foot) closes Contents AND opens Type on first press
    await page.locator('.read-foot button', { hasText: 'Type' }).click();
    const afterCtrl = await page.evaluate(() => ({
      contentsHidden: document.querySelector('.page-panel:not(.word-panel)').hidden,
      typeHidden: document.querySelector('.type-sheet').hidden,
    }));
    is(afterCtrl.contentsHidden, true, 'Contents closed when Type button pressed');
    is(afterCtrl.typeHidden, false, 'Type opened on the very first press');
  });

  await runner.check('Reader Type sheet slides from right, has visible accessible ×, closes on press beside and Escape', async () => {
    // Type sheet is already open from previous check
    const info = await page.evaluate(() => {
      const el = document.querySelector('.type-sheet');
      const cs = getComputedStyle(el);
      const prop = cs.transitionProperty;
      const dur = cs.transitionDuration;
      const x = el.querySelector('.faces-head .ov-close');
      const xr = x?.getBoundingClientRect();
      return {
        ov: el.classList.contains('ov'),
        from: el.dataset.ovFrom,
        prop,
        dur,
        xLabel: x?.getAttribute('aria-label'),
        xW: xr?.width || 0,
        xH: xr?.height || 0,
      };
    });
    ok(info.ov, 'Type sheet has .ov');
    is(info.from, 'right', 'Type sheet slides from right');
    is(info.xLabel, 'Close', 'Type sheet × aria-label');
    ok(info.xW >= 24 && info.xH >= 24, `Type sheet × >= 24px (got ${info.xW}x${info.xH})`);
    const props = info.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `Type sheet GPU-only props: ${info.prop}`);
    const inMs = parseMs(info.dur);
    ok(inMs > 0 && inMs <= 180, `Type sheet enter duration (${info.dur})`);

    // Close via ×
    await page.locator('.type-sheet .faces-head .ov-close').click();
    const afterX = await page.evaluate(() => ({
      hidden: document.querySelector('.type-sheet').hidden,
      outDur: getComputedStyle(document.querySelector('.type-sheet')).transitionDuration,
      active: document.activeElement?.textContent?.trim(),
    }));
    is(afterX.hidden, true, 'Type sheet closed by ×');
    is(afterX.active, 'Type', 'focus returned to Type button');
    ok(parseMs(afterX.outDur) > 0 && parseMs(afterX.outDur) < inMs, 'Type sheet exits faster than it enters');

    // Open Type then press bare page on the left side -> closes Type without starting a note
    await page.locator('.read-foot button', { hasText: 'Type' }).click();
    await page.waitForSelector('.type-sheet:not([hidden])');
    await page.mouse.click(200, 400);
    is(await page.evaluate(() => document.querySelector('.type-sheet').hidden), true, 'Type sheet closed by press beside');
  });

  await runner.check('Reader Voice stays open on press beside, coexists with Contents, has visible × and closes on Escape', async () => {
    const res = await page.evaluate(async () => {
      const { makeVoiceLine } = await import('/ui/aloud/line.js');
      const { closeTopOverlay } = await import('/ui/js/overlay.js');
      const root = document.querySelector('.reading-host');
      let w = { speed: 1, voice: 'v1' };
      const fakeVoice = {
        SLOW: 0.5, FAST: 3,
        voices: () => [{ voiceURI: 'v1', name: 'Clara', lang: 'en' }, { voiceURI: 'v2', name: 'Arthur', lang: 'en' }],
        chosen: () => ({ voiceURI: w.voice, name: w.voice === 'v1' ? 'Clara' : 'Arthur', lang: 'en' }),
        wish: () => w,
        set: (p) => { w = { ...w, ...p }; },
        hear: () => () => {},
      };
      let closedCount = 0;
      const vl = makeVoiceLine({ host: root, voice: fakeVoice, onClose: () => { closedCount++; } });
      vl.show(document.querySelector('.read-foot button'));
      const el = root.querySelector('.voice-line');
      const cs = getComputedStyle(el);
      const prop = cs.transitionProperty;
      const dur = cs.transitionDuration;
      const x = el.querySelector('.ov-close');
      const xr = x?.getBoundingClientRect();

      // Press beside on bare page must NOT close Voice
      document.querySelector('.book .blk').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0 }));
      const openAfterBare = vl.open && !el.hidden;

      // Opening Contents while Voice is open must keep Voice open (coexist)
      document.querySelector('.read-foot button').click();
      const contentsOpen = !document.querySelector('.page-panel:not(.word-panel)').hidden;
      const voiceStillOpen = vl.open;

      // Escape closes Contents first, then second Escape closes Voice
      closeTopOverlay();
      const afterEsc1 = { contents: !document.querySelector('.page-panel:not(.word-panel)').hidden, voice: vl.open };
      closeTopOverlay();
      const afterEsc2 = { voice: vl.open, hidden: el.hidden, closedCount };

      vl.destroy();
      return {
        ov: el.classList.contains('ov'),
        from: el.dataset.ovFrom,
        prop,
        dur,
        xLabel: x?.getAttribute('aria-label'),
        xW: xr?.width || 0,
        xH: xr?.height || 0,
        openAfterBare,
        contentsOpen,
        voiceStillOpen,
        afterEsc1,
        afterEsc2,
      };
    });
    ok(res.ov, 'Voice line has .ov');
    is(res.from, 'bottom', 'Voice line rises from bottom');
    is(res.xLabel, 'Close', 'Voice line × aria-label');
    ok(res.xW >= 24 && res.xH >= 24, `Voice line × >= 24px (got ${res.xW}x${res.xH})`);
    const props = res.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `Voice line GPU-only props: ${res.prop}`);
    ok(parseMs(res.dur) > 0 && parseMs(res.dur) <= 180, `Voice enter duration (${res.dur})`);
    is(res.openAfterBare, true, 'Voice stays open on bare-page press');
    is(res.contentsOpen, true, 'Contents opened alongside Voice');
    is(res.voiceStillOpen, true, 'Voice stayed open alongside Contents');
    is(res.afterEsc1.contents, false, 'first Escape closed Contents');
    is(res.afterEsc1.voice, true, 'first Escape left Voice open');
    is(res.afterEsc2.voice, false, 'second Escape closed Voice');
    is(res.afterEsc2.hidden, true, 'Voice hidden after second Escape');
  });

  await runner.check('Reader selection bar fades only (~100ms, never slides), has no ×, closes on Escape', async () => {
    const res = await page.evaluate(() => {
      const blk = [...document.querySelectorAll('.book .blk')].find((p) => p._text && p._text.length > 20);
      const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      let tn = null;
      for (let n; (n = walker.nextNode());) {
        if (!n.parentElement.closest('.pn') && n.textContent.trim().length > 10) { tn = n; break; }
      }
      const r = document.createRange();
      r.setStart(tn, 0);
      r.setEnd(tn, Math.min(12, tn.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      const bar = document.querySelector('.reading-host .selbar');
      const cs = getComputedStyle(bar);
      return {
        hidden: bar.hidden,
        ov: bar.classList.contains('ov'),
        pace: bar.dataset.ovPace,
        fade: bar.dataset.ovFade,
        prop: cs.transitionProperty,
        dur: cs.transitionDuration,
        hasClose: Boolean(bar.querySelector('.ov-close')),
        pe: cs.pointerEvents,
      };
    });
    is(res.hidden, false, 'selbar shown on selection');
    ok(res.ov, 'selbar has .ov');
    is(res.pace, 'quick', 'selbar quick pace');
    is(res.fade, 'true', 'selbar fade-only');
    is(res.hasClose, false, 'selbar has no × button');
    is(res.pe, 'auto', 'selbar interactive on frame 1');
    const props = res.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'display'].includes(p)) && !props.includes('transform'), `selbar must only fade and never slide: ${res.prop}`);
    const inMs = parseMs(res.dur);
    ok(inMs > 0 && inMs <= 140, `selbar duration ~100ms (got ${res.dur})`);

    await page.keyboard.press('Escape');
    const afterEsc = await page.evaluate(() => ({
      hidden: document.querySelector('.reading-host .selbar').hidden,
      collapsed: getSelection().isCollapsed,
    }));
    is(afterEsc.hidden, true, 'selbar closed on Escape');
    is(afterEsc.collapsed, true, 'selection cleared on Escape');

    // Re-open selbar, then press and hold (650ms) on blank space inside .column -> closes selbar without placing a Caret
    const blankSpot = await page.evaluate(() => {
      const blk = [...document.querySelectorAll('.book .blk')].find((p) => p._text && p._text.length > 20);
      const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      let tn = null;
      for (let n; (n = walker.nextNode());) {
        if (!n.parentElement.closest('.pn') && n.textContent.trim().length > 10) { tn = n; break; }
      }
      const r = document.createRange();
      r.setStart(tn, 0);
      r.setEnd(tn, Math.min(12, tn.length));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      const head = document.querySelector('.book .text-title, .book .blk');
      const hr = head.getBoundingClientRect();
      return { x: Math.round(hr.right - 6), y: Math.round(hr.top + hr.height / 2) };
    });
    await page.waitForSelector('.reading-host .selbar:not([hidden])');
    await page.mouse.move(blankSpot.x, blankSpot.y);
    await page.mouse.down();
    await page.waitForTimeout(650);
    const duringHold = await page.evaluate(() => ({
      hidden: document.querySelector('.reading-host .selbar').hidden,
      selType: getSelection().type,
    }));
    await page.mouse.up();
    const afterHold = await page.evaluate(() => ({
      hidden: document.querySelector('.reading-host .selbar').hidden,
      selType: getSelection().type,
      rangeCount: getSelection().rangeCount,
    }));
    is(duringHold.hidden, true, 'selbar closed on bare .column press');
    is(duringHold.selType, 'None', 'no Caret placed inside .column while held');
    is(afterHold.hidden, true, 'selbar stays closed after release');
    is(afterHold.selType, 'None', 'no Caret placed inside .column after release');
    is(afterHold.rangeCount, 0, 'selection cleared cleanly');
  });

  await runner.check('reduced motion removes movement and duration on Reader overlays', async () => {
    const rpage = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(rpage.context(), srv);
    rpage.on('pageerror', (e) => errors.push(e.message));
    await rpage.goto(`${srv.baseUrl}/ui/index.html#reader/${workId}`);
    await rpage.waitForSelector('.book .blk');
    await rpage.locator('.read-foot button', { hasText: 'Contents' }).click();
    await rpage.waitForSelector('.page-panel:not([hidden])');
    const cDur = await rpage.evaluate(() => getComputedStyle(document.querySelector('.page-panel:not(.word-panel)')).transitionDuration);
    is(parseMs(cDur), 0, 'Contents reduced motion duration is 0');
    await rpage.locator('.read-foot button', { hasText: 'Type' }).click();
    await rpage.waitForSelector('.type-sheet:not([hidden])');
    const tDur = await rpage.evaluate(() => getComputedStyle(document.querySelector('.type-sheet')).transitionDuration);
    is(parseMs(tDur), 0, 'Type sheet reduced motion duration is 0');
    await rpage.keyboard.press('Escape');
    await rpage.close();
  });

  await runner.check('Reader Contents side sheet stays opaque from frame 1 (no page bleed-through in Proof night)', async () => {
    const ppage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ppage.context(), srv);
    ppage.on('pageerror', (e) => errors.push(e.message));
    await ppage.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${workId}`);
    await ppage.waitForSelector('.book .blk');
    await ppage.evaluate(() => {
      window.__sheetOps = [];
      const t0 = performance.now();
      const tick = () => {
        const el = document.querySelector('.page-panel:not(.word-panel)');
        if (el && !el.hidden) window.__sheetOps.push(parseFloat(getComputedStyle(el).opacity));
        if (performance.now() - t0 < 350) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await ppage.keyboard.press('c');
    await ppage.waitForSelector('.page-panel:not([hidden])');
    const prop = await ppage.evaluate(() => getComputedStyle(document.querySelector('.page-panel:not(.word-panel)')).transitionProperty);
    await ppage.waitForTimeout(360);
    const ops = await ppage.evaluate(() => window.__sheetOps);
    ok(!prop.includes('opacity'), `Contents side sheet must move without fading opacity: ${prop}`);
    ok(ops.length > 0 && ops.every((v) => v === 1), `Contents side sheet dropped below opacity 1 while opening: ${JSON.stringify(ops)}`);
    await ppage.keyboard.press('Escape');
    const type = await ppage.evaluate(() => {
      [...document.querySelectorAll('.read-foot button')].find((b) => b.textContent.trim() === 'Type').click();
      const el = document.querySelector('.type-sheet'); el.getBoundingClientRect();
      const moving = el.getAnimations().filter((a) => a.transitionProperty === 'transform');
      return { moves: moving.length, from: moving[0]?.effect.getKeyframes()[0].transform, wide: document.documentElement.scrollWidth - innerWidth };
    });
    is(type.moves, 1, 'Type slides in like Contents, it does not stand there at once');
    ok(/translate3d\(100%|matrix/.test(type.from), `Type comes in from the right edge: ${type.from}`);
    ok(type.wide <= 0, `the page does not grow while Type slides in: ${type.wide}`);
    await ppage.close();
  });

  await runner.check('no page errors', async () => is(errors.join(' | '), '', 'errors'));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
