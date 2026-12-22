#!/usr/bin/env node
// Behaviour walk: Shell navigation, shortcuts, theme menu, persistence, history, and last-place restore.
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  importEpubApi,
  pressShortcut,
  waitForCondition,
  authenticateContext,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const pageErrors = [];

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
});

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));
  // ui-walk-graph checks that the graphs draw. Here a blank one stands in: without a graphics card,
  // drawing the sky holds up the page for longer than the checks after it wait.
  await ctx.route('**/ui/graphs/*/index.html*', r => r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>Graph</title>' }));

  // 1. Keys 1–7 visit all seven places
  await runner.check('Shell: keys 1-7 navigate to all seven places', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 6000 });

    const expected = [
      ['2', '#reader', '.page.reader'],
      ['3', '#studio', '.page.studio'],
      ['4', '#human-memory', '.page.memory.her, .page.memory.you'],
      ['5', '#agent-memory', '.page.memory.agents'],
      ['6', '#discovery', '.page.discovery'],
      ['7', '#graph', '.page.graph'],
      ['1', '#library', '.page.library'],
    ];
    for (const [digit, hashPrefix, pageSel] of expected) {
      await pressShortcut(page, digit, { waitGuard: true });
      await page.waitForFunction(
        ({ pref, sel }) => (location.hash === pref || location.hash.startsWith(pref + '/')) &&
          document.querySelector(sel) !== null,
        { pref: hashPrefix, sel: pageSel },
        { timeout: 5000 }
      );
    }
  });

  // 2. G go-to: type, arrows, Enter, Esc
  await runner.check('Shell: G opens Go to; Esc closes; type + arrows + Enter navigates', async () => {
    await pressShortcut(page, 'g', { waitGuard: true });
    await page.waitForSelector('#goto:not([hidden]) .go-input', { timeout: 4000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#goto[hidden]', { state: 'attached', timeout: 4000 });

    await pressShortcut(page, 'g', { waitGuard: true });
    const goInput = page.locator('#goto .go-input');
    await goInput.waitFor({ state: 'visible', timeout: 4000 });
    await goInput.fill('Discoveries');
    await page.waitForFunction(
      () => document.querySelector('#goto .go-item.on')?.textContent.includes('Discoveries'),
      undefined,
      { timeout: 4000 }
    );
    // Clear and test arrow navigation in the list
    await goInput.fill('');
    await page.waitForSelector('#goto .go-item', { timeout: 4000 });
    await goInput.press('ArrowDown');
    await page.waitForFunction(
      () => {
        const items = [...document.querySelectorAll('#goto .go-item')];
        return items.length >= 2 && items[1].classList.contains('on');
      },
      undefined,
      { timeout: 4000 }
    );
    await goInput.fill('Northern Soundings');
    await page.waitForFunction(
      () => document.querySelector('#goto .go-item')?.textContent.includes('Northern Soundings'),
      undefined,
      { timeout: 4000 }
    );
    await goInput.press('Enter');
    await page.waitForSelector('#goto[hidden]', { state: 'attached', timeout: 4000 });
  });

  // 3. ? help opens and Esc closes
  await runner.check('Shell: ? opens Help sheet and Esc closes it', async () => {
    await pressShortcut(page, '?', { waitGuard: true });
    await page.waitForSelector('#keys:not([hidden])', { timeout: 4000 });
    const helpText = await page.locator('#keys').innerText();
    if (!/Help/i.test(helpText) || !/Keys/i.test(helpText)) {
      throw new Error('Help sheet missing expected headings');
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('#keys[hidden]', { state: 'attached', timeout: 4000 });
  });

  // 4. T next theme & theme menu with arrows + Esc restoring + Enter keeping
  await runner.check('Shell: T advances theme; theme menu arrows preview, Esc restores, Enter keeps', async () => {
    const startTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    await pressShortcut(page, 't', { waitGuard: true });
    await page.waitForFunction(
      (prev) => document.documentElement.dataset.theme !== prev,
      startTheme,
      { timeout: 4000 }
    );
    const afterT = await page.evaluate(() => document.documentElement.dataset.theme);

    // Open theme menu, arrow right to preview another theme, Esc restores afterT
    await page.locator('#theme-btn').click();
    await page.waitForSelector('#theme-menu:not([hidden]) .theme-opt', { timeout: 4000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (prev) => document.documentElement.dataset.theme !== prev,
      afterT,
      { timeout: 4000 }
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      (expected) => document.getElementById('theme-menu').hidden && document.documentElement.dataset.theme === expected,
      afterT,
      { timeout: 4000 }
    );

    // Open theme menu, choose a dual-condition theme (mordant) with Enter
    await page.locator('#theme-btn').click();
    await page.waitForSelector('#theme-menu:not([hidden]) .theme-opt', { timeout: 4000 });
    await page.keyboard.press('ArrowLeft');
    const previewTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (expected) => document.getElementById('theme-menu').hidden && document.documentElement.dataset.theme === expected,
      previewTheme,
      { timeout: 4000 }
    );
  });

  // 5. D day/night, plus theme, light, and last place persisted on server across reload and fresh context
  await runner.check('Shell: D toggles day/night; theme, light, and last place persist across reload and fresh browser context', async () => {
    // Switch to a dual-condition theme (tacet) via theme menu so day/night is guaranteed
    await page.locator('#theme-btn').click();
    await page.waitForSelector('#theme-menu:not([hidden]) .theme-opt[data-id="tacet"]', { timeout: 4000 });
    await page.locator('#theme-menu .theme-opt[data-id="tacet"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet', undefined, { timeout: 4000 });

    const beforeLight = await page.evaluate(() => document.documentElement.dataset.light);
    await pressShortcut(page, 'd', { waitGuard: true });
    await page.waitForFunction(
      (prev) => document.documentElement.dataset.light !== prev,
      beforeLight,
      { timeout: 4000 }
    );
    const chosenLight = await page.evaluate(() => document.documentElement.dataset.light);

    // Wait for theme and light to be persisted before navigating so concurrent PUT /api/state calls do not race
    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers });
      if (!res.ok) return false;
      const data = await res.json();
      const st = data.state || data;
      return st.theme === 'tacet' && st['light.tacet'] === chosenLight;
    }, 'Server /api/state did not persist theme and light', 8000);

    // Navigate to #discovery so lastPlace is #discovery
    await page.locator('#places a[href="#discovery"]').click();
    await page.waitForFunction(() => location.hash === '#discovery', undefined, { timeout: 4000 });

    // Wait for /api/state on server to reflect theme, light, and lastPlace
    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers });
      if (!res.ok) return false;
      const data = await res.json();
      const st = data.state || data;
      return st.theme === 'tacet' && st['light.tacet'] === chosenLight && st.lastPlace === '#discovery';
    }, 'Server /api/state did not persist theme, light, and lastPlace', 8000);

    // Reload same tab
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.discovery', { timeout: 6000 });
    const reloaded = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
      hash: location.hash,
    }));
    if (reloaded.theme !== 'tacet' || reloaded.light !== chosenLight) {
      throw new Error(`After reload expected tacet/${chosenLight}, got ${reloaded.theme}/${reloaded.light}`);
    }

    // Fresh browser context opened without hash or query params restores theme, light, and last place
    const freshCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(freshCtx, srv);
    try {
      const freshPage = await freshCtx.newPage();
      freshPage.on('pageerror', e => pageErrors.push(e.message));
      await freshPage.goto(`${srv.baseUrl}/ui/index.html`, { waitUntil: 'load' });
      await freshPage.waitForSelector('.page', { timeout: 6000 });
      await freshPage.waitForFunction(
        ({ t, l }) =>
          document.documentElement.dataset.theme === t &&
          document.documentElement.dataset.light === l &&
          location.hash === '#discovery',
        { t: 'tacet', l: chosenLight },
        { timeout: 6000 }
      );
    } finally {
      await freshCtx.close();
    }
  });

  // 6. Back button, browser forward, and Alt+Left restore place
  await runner.check('Shell: Back button, browser forward, and Alt+Left restore places', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 6000 });
    await page.locator('#places a[href="#reader"]').click();
    await page.waitForSelector('.page.reader', { timeout: 6000 });
    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('.page.memory', { timeout: 6000 });

    // Back button -> #reader
    await page.locator('#back').click();
    await page.waitForFunction(() => location.hash.startsWith('#reader'), undefined, { timeout: 5000 });

    // Browser forward -> #human-memory
    await page.goForward({ waitUntil: 'load' }).catch(() => {});
    await page.waitForFunction(() => location.hash.startsWith('#human-memory'), undefined, { timeout: 5000 });

    // Alt+Left -> #reader, then Alt+Left -> #library
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(() => location.hash.startsWith('#reader'), undefined, { timeout: 5000 });
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(() => location.hash.startsWith('#library'), undefined, { timeout: 5000 });
  });

  await runner.check('Shell: Back returns to where you were in a list', async () => {
    for (let i = 1; i <= 40; i++) {
      const res = await fetch(`${srv.baseUrl}/api/memory`, { method: 'POST', headers: { 'content-type': 'application/json', ...srv.headers }, body: JSON.stringify({ title: `Entry ${i}`, body: 'The tide was out. '.repeat(120) }) });
      if (!res.ok) throw new Error('Could not write an entry: ' + res.status);
    }
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#human-memory`, { waitUntil: 'load' });
    await page.waitForSelector('.page.memory', { timeout: 6000 });
    const top = await page.locator('#main .scroller').evaluate(s => { s.scrollTop = 300; return s.scrollTop; });
    if (top < 100) throw new Error('Nothing to scroll: ' + top);
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library', { timeout: 6000 });
    await page.locator('#back').click();
    await page.waitForSelector('.page.memory', { timeout: 6000 });
    await page.waitForFunction(t => Math.abs(document.querySelector('#main .scroller').scrollTop - t) < 3, top, { timeout: 5000 });
  });

  await runner.check('Shell: zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
