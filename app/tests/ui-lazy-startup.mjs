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
    await page.waitForSelector('.page.mind', { timeout: 8000 });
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

    // Switch immediately before idle preloading finishes; confirm immediate theme tokens (--ground) apply on flip and full theme sheet + shelf arrive.
    const immediate = await page.evaluate(() => {
      window.AX.userSetTheme('lucubration');
      return {
        theme: document.documentElement.dataset.theme,
        light: document.documentElement.dataset.light,
        ground: getComputedStyle(document.documentElement).getPropertyValue('--ground').trim(),
      };
    });

    ok(immediate.theme === 'lucubration', `expected lucubration, got ${immediate.theme}`);
    ok(immediate.light === 'night', `expected lucubration default night light, got ${immediate.light}`);
    ok(!!immediate.ground, 'expected non-empty --ground immediately on theme switch');
    await page.waitForFunction(() => !!document.querySelector('link[rel="stylesheet"][href="themes/lucubration/theme.css"]')?.sheet, null, { timeout: 5000 });
    // Confirm real theme shelf drew (not fallback plainShelf).
    await page.waitForSelector('.page.library .shelf', { timeout: 5000 });
    await page.waitForFunction(() => document.querySelectorAll('.page.library .plain-shelf').length === 0, null, { timeout: 5000 });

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

  await runner.check('starting outside Library hides file pickers and loads Settings/Sources stylesheets without idle preload', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    // Hold back idle preloading so any missing place stylesheet shows up immediately.
    await page.addInitScript(() => { window.requestIdleCallback = () => 0; });

    for (const [hash, sel, expectedCss] of [
      ['#studio', '.page.desk-begin, .page.studio', ['css/desk.css', 'css/citing.css', 'css/suggesting.css', 'css/page.css', 'css/sources.css']],
      ['#settings/agents', '.page.settings', ['css/settings.css', 'css/agents-see.css', 'css/backup.css']],
      ['#sources', '.page.sources', ['css/page.css', 'css/sources.css']],
    ]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&fresh=1&nohint${hash}`, { waitUntil: 'load' });
      await page.waitForSelector(sel, { timeout: 8000 });
      const check = await page.evaluate((need) => {
        const pickers = [...document.querySelectorAll('.lib-picker')].map((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return { left: r.left, width: r.width, opacity: cs.opacity };
        });
        const loaded = need.filter((href) => !!document.querySelector(`link[rel="stylesheet"][href="${href}"]`)?.sheet);
        return { pickers, loaded };
      }, expectedCss);
      for (const p of check.pickers) {
        ok(p.left < 0 && p.opacity === '0', `visible .lib-picker on ${hash}: ${JSON.stringify(p)}`);
      }
      ok(check.loaded.length === expectedCss.length, `missing stylesheets on ${hash}: expected ${JSON.stringify(expectedCss)}, loaded ${JSON.stringify(check.loaded)}`);
    }

    await ctx.close();
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
