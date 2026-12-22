#!/usr/bin/env node
// Lazy startup loading (index.html, start.mjs, boot.js, loader.js):
// At start, only the worn theme and opening place load; fonts and startup modules are preloaded;
// switching theme or place straight after start (including offline from external networks) never flashes unstyled.
import {
  startRealServer,
  launchBrowser,
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub());

  await runner.check('opening Library loads only the worn theme and Library styles/modules before first paint', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const beforePaint = [];
    let painted = false;
    page.on('request', (req) => {
      if (!painted) beforePaint.push(new URL(req.url()).pathname);
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1&nohint#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .lib-title', { timeout: 8000 });
    painted = true;

    const themeCss = beforePaint.filter((p) => /^\/ui\/themes\/[^/]+\/theme\.css$/.test(p));
    const themeJs = beforePaint.filter((p) => /^\/ui\/themes\/[^/]+\/theme\.js$/.test(p));
    const placeJs = beforePaint.filter((p) => /^\/ui\/js\/places\/[^/]+\.js$/.test(p));
    const cmMods = beforePaint.filter((p) => p.includes('codemirror'));

    ok(themeCss.length === 1 && themeCss[0] === '/ui/themes/mordant/theme.css', `expected only mordant theme.css, got ${JSON.stringify(themeCss)}`);
    ok(themeJs.length === 1 && themeJs[0] === '/ui/themes/mordant/theme.js', `expected only mordant theme.js, got ${JSON.stringify(themeJs)}`);
    ok(placeJs.includes('/ui/js/places/library.js'), `missing library.js in ${JSON.stringify(placeJs)}`);
    ok(!placeJs.includes('/ui/js/places/reader.js') && !placeJs.includes('/ui/js/places/studio.js') && !placeJs.includes('/ui/js/places/settings.js'),
      `unused places loaded at start: ${JSON.stringify(placeJs)}`);
    ok(cmMods.length === 0, `codemirror loaded on Library start: ${cmMods.length}`);

    const preloads = await page.evaluate(() => ({
      fonts: [...document.querySelectorAll('link[rel="preload"][as="font"]')].map((l) => l.getAttribute('href')),
      modules: [...document.querySelectorAll('link[rel="modulepreload"]')].map((l) => l.getAttribute('href')),
    }));
    ok(preloads.fonts.length >= 1, 'expected worn theme fonts preloaded');
    ok(preloads.modules.includes('themes/mordant/theme.js'), 'expected mordant theme.js modulepreloaded');
    ok(preloads.modules.includes('js/places/library.js'), 'expected library.js modulepreloaded');

    await ctx.close();
  });

  await runner.check('opening a non-default theme and place loads only that theme and place', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const beforePaint = [];
    let painted = false;
    page.on('request', (req) => {
      if (!painted) beforePaint.push(new URL(req.url()).pathname);
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=glossa&light=night&fresh=1&nohint#human-memory`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.memory', { timeout: 8000 });
    painted = true;

    const themeCss = beforePaint.filter((p) => /^\/ui\/themes\/[^/]+\/theme\.css$/.test(p));
    ok(themeCss.length === 1 && themeCss[0] === '/ui/themes/glossa/theme.css', `expected only glossa theme.css, got ${JSON.stringify(themeCss)}`);
    ok(beforePaint.includes('/ui/css/mind.css'), 'expected css/mind.css for human-memory');
    ok(!beforePaint.includes('/ui/css/library.css'), 'did not expect css/library.css on human-memory');

    await ctx.close();
  });

  await runner.check('switching theme straight after start (offline from internet) loads cleanly with no flash', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    // Block any non-local requests to confirm strict offline-first behaviour.
    await ctx.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(srv.baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      return route.abort();
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1&nohint#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .lib-title', { timeout: 8000 });

    // Switch immediately before idle preloading finishes; observe dataset.theme mutation to confirm stylesheet is already loaded when it flips.
    const check = await page.evaluate(() => new Promise((resolve) => {
      const obs = new MutationObserver(() => {
        if (document.documentElement.dataset.theme === 'lucubration') {
          obs.disconnect();
          const link = document.querySelector('link[rel="stylesheet"][href="themes/lucubration/theme.css"]');
          const ground = getComputedStyle(document.documentElement).getPropertyValue('--ground').trim();
          resolve({
            hasSheet: !!(link && link.sheet),
            light: document.documentElement.dataset.light,
            ground,
          });
        }
      });
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      window.AX.userSetTheme('lucubration');
    }));

    ok(check.hasSheet, 'lucubration stylesheet was not loaded before data-theme flipped');
    ok(check.light === 'night', `expected lucubration default night light, got ${check.light}`);
    ok(!!check.ground, 'expected non-empty --ground for lucubration');
    // Confirm real theme shelf drew (not fallback plainShelf).
    await page.waitForSelector('.page.library .shelf', { timeout: 5000 });
    const isPlain = await page.locator('.page.library .plain-shelf').count();
    ok(isPlain === 0, 'fell back to plainShelf instead of lucubration shelf');

    await ctx.close();
  });

  await runner.check('rapid place switches straight after start land cleanly on the final place', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1&nohint#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .lib-title', { timeout: 8000 });

    await page.evaluate(() => {
      window.AX.go('#reader');
      window.AX.go('#settings');
      window.AX.go('#discovery');
    });
    await page.waitForSelector('.page.mind', { timeout: 8000 });
    const surface = await page.evaluate(() => document.documentElement.dataset.surface);
    ok(surface === 'discovery', `expected discovery surface, got ${surface}`);

    await ctx.close();
  });

  await runner.check('token handoff boot loader works cleanly with lazy boot.js', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=zwischenraum&light=day&fresh=1&nohint#alexandria-token=${encodeURIComponent(srv.token)}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .lib-title', { timeout: 8000 });
    const state = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      hasThemeLink: !!document.querySelector('link[rel="stylesheet"][href="themes/zwischenraum/theme.css"]')?.sheet,
      hasPlacesLink: !!document.querySelector('link[rel="stylesheet"][href="css/places.css"]')?.sheet,
      hasLibLink: !!document.querySelector('link[rel="stylesheet"][href="css/library.css"]')?.sheet,
    }));
    ok(state.theme === 'zwischenraum', `expected zwischenraum, got ${state.theme}`);
    ok(state.hasThemeLink && state.hasPlacesLink && state.hasLibLink, `missing boot stylesheets: ${JSON.stringify(state)}`);

    await ctx.close();
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
