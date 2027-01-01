#!/usr/bin/env node
// UI test: The Pharos arrival scene opens from Settings, runs full-bleed edge-to-edge,
// respects DPR <= 1.5, supports reduced-motion stills + keyboard navigation, leaves the
// chosen theme and archive untouched, and works at desktop and phone sizes.
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();

  await runner.check('Settings opens The Pharos, reduced-motion steps through stills by keyboard, Escape returns with theme unchanged', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#library`);
    await page.waitForSelector('.page.library');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=legenda&light=night#settings/about`);
    const pharosLink = page.locator('.set-line', { hasText: 'The Pharos' }).locator('a.word', { hasText: 'Open' });
    await pharosLink.waitFor({ state: 'visible' });
    await pharosLink.click();

    await page.waitForSelector('.page.pharos .ph-canvas');
    const saved = await page.evaluate(() => window.AX?.store?.get('lastPlace', null));
    if (saved && String(saved).startsWith('#pharos')) throw new Error('Pharos must never overwrite lastPlace: ' + saved);
    const metrics = await page.evaluate(() => {
      const c = document.querySelector('.ph-canvas');
      const r = c.getBoundingClientRect();
      const head = getComputedStyle(document.getElementById('head')).display;
      const titleOp = Number(getComputedStyle(document.querySelector('.ph-title')).opacity);
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        vw: window.innerWidth,
        vh: window.innerHeight,
        cw: c.width,
        ch: c.height,
        head,
        titleOp,
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
      };
    });
    if (metrics.w !== metrics.vw || metrics.h !== metrics.vh) throw new Error('scene must run full-bleed edge-to-edge: ' + JSON.stringify(metrics));
    if (metrics.cw > Math.ceil(metrics.vw * 1.5) + 2) throw new Error('canvas DPR must be capped at 1.5: ' + JSON.stringify(metrics));
    if (metrics.head !== 'none') throw new Error('top bar should hide during Pharos: ' + metrics.head);
    if (metrics.titleOp > 0.1) throw new Error('step 0 must begin in silence before Alexandria appears: ' + metrics.titleOp);

    // ArrowRight twice reaches still 2 where "Alexandria" stands in the light
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.ph-title')).opacity) > 0.9);

    // Escape returns cleanly to Settings with top bar restored and theme untouched
    await page.keyboard.press('Escape');
    await page.waitForSelector('.page.settings');
    const after = await page.evaluate(() => ({
      inPharos: document.body.classList.contains('in-pharos'),
      head: getComputedStyle(document.getElementById('head')).display,
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
    }));
    if (after.inPharos || after.head === 'none') throw new Error('leaving Pharos must restore shell: ' + JSON.stringify(after));
    if (after.theme !== 'legenda' || after.light !== 'night') throw new Error('Pharos must never alter the active look: ' + JSON.stringify(after));
    if (errors.length) throw new Error('page errors: ' + errors.join('; '));
    await ctx.close();
  });

  await runner.check('Skip leaves Pharos and phone viewport keeps Alexandria and Skip inside screen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#pharos?step=2`);
    await page.waitForSelector('.page.pharos .ph-title');
    const box = await page.evaluate(() => {
      const t = document.querySelector('.ph-title').getBoundingClientRect();
      const s = document.querySelector('.ph-skip').getBoundingClientRect();
      return {
        tOk: t.left >= 0 && t.right <= window.innerWidth && t.top >= 0 && t.bottom <= window.innerHeight,
        sOk: s.left >= 0 && s.right <= window.innerWidth && s.bottom <= window.innerHeight && s.height >= 28,
        tOp: Number(getComputedStyle(document.querySelector('.ph-title')).opacity),
      };
    });
    if (!box.tOk || !box.sOk || box.tOp < 0.9) throw new Error('phone layout check failed: ' + JSON.stringify(box));

    await page.locator('.ph-skip').click();
    await page.waitForSelector('.ph-s1 .ph-spread');
    await page.locator('.ph-leave').click();
    await page.waitForFunction(() => !document.body.classList.contains('in-pharos'));
    if (errors.length) throw new Error('page errors: ' + errors.join('; '));
    await ctx.close();
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
