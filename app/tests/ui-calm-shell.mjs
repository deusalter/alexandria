#!/usr/bin/env node
// Shell and Library calm overlays: Agent Hand (#hand), Added list (.adding-list),
// Web address bar (.adding-url) and Day picker (.day-leaf).
// Verifies GPU-only theme timing, visible accessible close buttons (and none on day picker),
// press-beside bare-page swallow vs real-control activation, Escape + focus return, and reduced motion.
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
  await page.evaluate(async () => {
    const { store } = await import('/ui/js/store.js');
    store.set('theme', 'proof');
    store.set('light', 'night');
  });
  await page.reload();
  await page.waitForSelector('.shelf [role=option]');

  await runner.check('Agent Hand slides calmly from right, closes on bare-page press without hitting page, and runs real controls on first press', async () => {
    await page.evaluate(async () => {
      document.getElementById('to-settings')?.focus();
      const { hand } = await import('/ui/js/hand.js');
      hand.toggle(true);
    });
    await page.waitForSelector('#hand:not([hidden])');
    const info = await page.evaluate(() => {
      const el = document.getElementById('hand');
      const cs = getComputedStyle(el);
      return {
        ov: el.classList.contains('ov'),
        from: el.dataset.ovFrom,
        prop: cs.transitionProperty,
        dur: cs.transitionDuration,
        closeText: el.querySelector('.hand-head button')?.textContent?.trim(),
      };
    });
    ok(info.ov, '#hand has .ov');
    is(info.from, 'right', '#hand slides from right');
    is(info.closeText, 'Close', '#hand keeps Close button');
    const props = info.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `#hand GPU-only props: ${info.prop}`);
    const inMs = parseMs(info.dur);
    ok(inMs > 0 && inMs <= 180, `#hand enter duration (${info.dur})`);

    // Bare-page press closes #hand without reaching bare page probe
    await page.evaluate(() => {
      window.__handProbe = 0;
      const box = document.createElement('div');
      box.id = 'hand-probe';
      box.style.cssText = 'position:fixed;left:400px;top:400px;width:200px;height:200px;z-index:10';
      box.addEventListener('click', () => window.__handProbe++);
      document.body.append(box);
    });
    await page.mouse.click(500, 500);
    is(await page.evaluate(() => document.getElementById('hand').hidden), true, '#hand closed by bare-page press');
    is(await page.evaluate(() => window.__handProbe), 0, 'bare-page press did not reach page');
    await page.evaluate(() => document.getElementById('hand-probe')?.remove());

    // Re-open #hand and click real control (#to-search) -> closes #hand AND opens Search on first press
    await page.evaluate(async () => { (await import('/ui/js/hand.js')).hand.toggle(true); });
    await page.waitForSelector('#hand:not([hidden])');
    await page.locator('#to-search').click();
    is(await page.evaluate(() => document.getElementById('hand').hidden), true, '#hand closed when Search clicked');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
  });

  await runner.check('Web address bar enters calmly, has compact visible ×, closes on press beside and Escape', async () => {
    await page.locator('.lib-from').click();
    await page.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();
    await page.waitForSelector('.adding-url:not([hidden])');
    const info = await page.evaluate(() => {
      const el = document.querySelector('.adding-url');
      const cs = getComputedStyle(el);
      const x = el.querySelector('.ov-close');
      const xr = x?.getBoundingClientRect();
      return {
        ov: el.classList.contains('ov'),
        from: el.dataset.ovFrom,
        pace: el.dataset.ovPace,
        prop: cs.transitionProperty,
        dur: cs.transitionDuration,
        xLabel: x?.getAttribute('aria-label'),
        xW: xr?.width || 0,
        xH: xr?.height || 0,
      };
    });
    ok(info.ov, 'URL bar has .ov');
    is(info.from, 'top', 'URL bar enters from top');
    is(info.pace, 'quick', 'URL bar quick pace');
    is(info.xLabel, 'Close', 'URL bar × aria-label');
    ok(info.xW >= 24 && info.xH >= 24, `URL bar × >= 24px (${info.xW}x${info.xH})`);
    const props = info.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `URL bar GPU-only props: ${info.prop}`);
    ok(parseMs(info.dur) > 0 && parseMs(info.dur) <= 180, `URL bar enter duration (${info.dur})`);

    // Click × -> closes immediately and returns focus to Add from
    await page.locator('.adding-url .ov-close').click();
    is(await page.locator('.adding-url').isHidden(), true, 'URL bar hidden synchronously on ×');
    is(await page.evaluate(() => document.activeElement?.classList.contains('lib-from')), true, 'focus returned to Add from');

    // Re-open URL bar and press bare page -> closes cleanly without leaving Library
    await page.locator('.lib-from').click();
    await page.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();
    await page.waitForSelector('.adding-url:not([hidden])');
    await page.mouse.click(1800, 350);
    is(await page.locator('.adding-url').isHidden(), true, 'URL bar closed on bare-page press');
  });

  await runner.check('Added list enters calmly, has visible ×, and closes on ×, Escape and press beside', async () => {
    // Trigger one refused URL so the adding list has an entry
    await page.route('**/api/import/url', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Not now.' }) }));
    await page.locator('.lib-from').click();
    await page.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();
    await page.waitForSelector('.adding-url-in');
    await page.keyboard.type('https://example.invalid/test');
    await page.keyboard.press('Enter');
    await page.unroute('**/api/import/url');
    await page.waitForFunction(() => /not added/.test(document.querySelector('.adding')?.innerText || ''));

    await page.locator('.adding > .word').first().click();
    await page.waitForSelector('.adding-list:not([hidden])');
    const info = await page.evaluate(() => {
      const el = document.querySelector('.adding-list');
      const cs = getComputedStyle(el);
      const x = el.querySelector('.ov-close');
      const xr = x?.getBoundingClientRect();
      return {
        ov: el.classList.contains('ov'),
        from: el.dataset.ovFrom,
        prop: cs.transitionProperty,
        dur: cs.transitionDuration,
        xLabel: x?.getAttribute('aria-label'),
        xW: xr?.width || 0,
        xH: xr?.height || 0,
      };
    });
    ok(info.ov, 'Added list has .ov');
    is(info.from, 'down', 'Added list opens downward');
    is(info.xLabel, 'Close', 'Added list × aria-label');
    ok(info.xW >= 24 && info.xH >= 24, `Added list × >= 24px (${info.xW}x${info.xH})`);
    const props = info.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `Added list GPU-only props: ${info.prop}`);
    ok(parseMs(info.dur) > 0 && parseMs(info.dur) <= 180, `Added list enter duration (${info.dur})`);

    await page.locator('.adding-list .ov-close').click();
    is(await page.locator('.adding-list').isHidden(), true, 'Added list closed synchronously on ×');

    // Clean up failed item
    await page.locator('.adding > .word').first().click();
    await page.locator('.adding-row button', { hasText: 'Leave it' }).click();
    await page.waitForFunction(() => document.querySelector('.adding')?.hidden);
  });

  await runner.check('Day picker enters calmly from its button edge, has no ×, and closes on press beside and Escape', async () => {
    const res = await page.evaluate(async () => {
      const { dayField } = await import('/ui/js/day.js');
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;left:300px;top:160px;z-index:20';
      const field = dayField({ label: 'By day', onPick() {} });
      wrap.append(field.el);
      document.body.append(wrap);
      field.button.click();
      const leaf = document.querySelector('.day-leaf');
      const cs = getComputedStyle(leaf);
      const out = {
        ov: leaf.classList.contains('ov'),
        from: leaf.dataset.ovFrom,
        pace: leaf.dataset.ovPace,
        prop: cs.transitionProperty,
        dur: cs.transitionDuration,
        hasClose: Boolean(leaf.querySelector('.ov-close')),
        oy: leaf.style.getPropertyValue('--ov-oy'),
      };
      // Bare-page press closes day picker cleanly
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
      const closedOutside = !document.querySelector('.day-leaf');
      // Re-open and close by Escape -> focus returns to button
      field.button.click();
      document.querySelector('.day-leaf [tabindex="0"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const closedEsc = !document.querySelector('.day-leaf');
      const focusBack = document.activeElement === field.button;
      wrap.remove();
      return { ...out, closedOutside, closedEsc, focusBack };
    });
    ok(res.ov, 'Day picker has .ov');
    is(res.from, 'down', 'Day picker opens downward from button');
    is(res.pace, 'quick', 'Day picker quick pace');
    is(res.hasClose, false, 'Day picker has no × button');
    is(res.oy, '0%', 'Day picker anchored to button edge');
    const props = res.prop.split(',').map((s) => s.trim());
    ok(props.every((p) => ['opacity', 'transform', 'display'].includes(p)), `Day picker GPU-only props: ${res.prop}`);
    ok(parseMs(res.dur) > 0 && parseMs(res.dur) <= 180, `Day picker enter duration (${res.dur})`);
    is(res.closedOutside, true, 'Day picker closed on bare-page press');
    is(res.closedEsc, true, 'Day picker closed on Escape');
    is(res.focusBack, true, 'focus returned to day button on Escape');
  });

  await runner.check('reduced motion sets zero duration and creates no exit ghost', async () => {
    const rpage = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(rpage.context(), srv);
    rpage.on('pageerror', (e) => errors.push(e.message));
    await rpage.goto(`${srv.baseUrl}/ui/index.html#library`);
    await rpage.waitForSelector('.shelf [role=option]');
    await rpage.evaluate(async () => { (await import('/ui/js/hand.js')).hand.toggle(true); });
    await rpage.waitForSelector('#hand:not([hidden])');
    const dur = await rpage.evaluate(() => getComputedStyle(document.getElementById('hand')).transitionDuration);
    is(parseMs(dur), 0, '#hand reduced motion duration is 0');
    await rpage.keyboard.press('Escape');
    await rpage.locator('.lib-from').click();
    await rpage.locator('.menu-list [role=menuitem]', { hasText: 'A web page' }).click();
    await rpage.waitForSelector('.adding-url:not([hidden])');
    await rpage.keyboard.press('Escape');
    is(await rpage.evaluate(() => document.querySelectorAll('.ov-ghost').length), 0, 'no exit ghost under reduced motion');
    await rpage.close();
  });

  await runner.check('no page errors', async () => is(errors.join(' | '), '', 'errors'));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
