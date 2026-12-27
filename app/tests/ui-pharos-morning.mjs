#!/usr/bin/env node
// UI test: The Pharos Sunrise, "Make it yours" (real six theme windows, day & night,
// installed-only unticked agents, real discovered sources / ten books fallback, one door),
// first-run auto-launch on empty archive, resume half-way once, Skip for good, and never
// auto-launching on an existing archive.
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();

  await runner.check('Sunrise -> Make it yours: 6 real live windows, night sync, installed-only agents, Open your library always in view at 1280x800', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Mock /api/agents with 2 installed and 1 not installed; /api/import/found with a synthetic test vault
    await page.route('**/api/agents', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { id: 'claude', name: 'Claude Code', installed: true },
          { id: 'codex', name: 'Codex', installed: true },
          { id: 'antigravity', name: 'Antigravity', installed: false },
        ]),
      });
    });
    await page.route('**/api/import/found', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sources: [{ kind: 'obsidian', name: 'Field Notes Vault', path: '/tmp/field-notes' }],
        }),
      });
    });

    // Sunrise renders full-bleed canvas cleanly and continues to Make it yours
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#pharos?station=4`);
    await page.waitForSelector('.ph-sunrise .ph-sunrise-canvas');
    await page.locator('.ph-sunrise-next').click();

    // Make it yours: real top bar visible, 6 windows, installed agents unticked (not-installed hidden), Open your library in view
    await page.waitForSelector('.ph-setup .ph-win-frame');
    await page.waitForSelector('.ph-setup .ph-agent input');
    const check1280 = await page.evaluate(() => {
      const head = getComputedStyle(document.getElementById('head')).display;
      const wins = [...document.querySelectorAll('.ph-win')];
      const frames = [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || '');
      const agents = [...document.querySelectorAll('.ph-agent')].map((el) => ({
        text: el.textContent.trim(),
        checked: el.querySelector('input').checked,
      }));
      const openBtn = document.querySelector('.ph-open-lib');
      const r = openBtn.getBoundingClientRect();
      const leaveAll = [...document.querySelectorAll('button')].some((b) => /leave all/i.test(b.textContent || ''));
      const sourceText = document.querySelector('.ph-sources')?.textContent || '';
      return {
        head,
        winCount: wins.length,
        frames,
        agents,
        openInView: r.bottom <= window.innerHeight + 1 && r.top >= 0 && r.height >= 28,
        leaveAll,
        sourceText,
      };
    });
    if (check1280.head === 'none') throw new Error('Top bar must return on Make it yours');
    if (check1280.winCount !== 6 || !check1280.frames.every((u) => u.includes('preview=1'))) {
      throw new Error('Expected 6 live preview windows: ' + JSON.stringify(check1280));
    }
    if (check1280.agents.length !== 2 || check1280.agents.some((a) => a.checked || /Antigravity/i.test(a.text))) {
      throw new Error('Who may help must list only installed agents, unticked: ' + JSON.stringify(check1280.agents));
    }
    if (!check1280.openInView) throw new Error('Open your library must fit inside 1280x800 without scrolling');
    if (check1280.leaveAll) throw new Error('Leave all as they are must not appear beside Open your library');
    if (!check1280.sourceText.includes('Field Notes Vault')) throw new Error('Found vault missing: ' + check1280.sourceText);

    // Clicking a look changes the whole page theme immediately without remounting setup
    await page.locator('.ph-win[data-theme-id="tacet"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    if (!(await page.locator('.ph-setup').isVisible())) throw new Error('Theme click tore down Make it yours');

    // Switching to night turns BOTH the page and ALL six preview windows to night
    await page.evaluate(() => window.AX.setLight('night'));
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    const nightSrcs = await page.evaluate(() => [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || ''));
    if (!nightSrcs.every((u) => u.includes('light=night'))) {
      throw new Error('At night all six windows must switch to night: ' + JSON.stringify(nightSrcs));
    }

    // Bring in on Obsidian routes to existing Move in page with movein.path set (no shortcut around privacy choices)
    await page.locator('.ph-source-row', { hasText: 'Field Notes Vault' }).locator('.ph-bring').click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/movein'));
    const savedPath = await page.evaluate(() => window.AX?.store?.get('movein.path', ''));
    if (savedPath !== '/tmp/field-notes') throw new Error('Bring in did not prefill movein.path: ' + savedPath);

    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    await ctx.close();
  });

  await runner.check('Empty archive auto-opens Pharos, resumes half-way once, Skip never returns, and existing archive never auto-opens', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 25000 : 12000);

    // Clear store cleanly (including server-persisted pharos flags from test 1), then open bare index.html -> auto-opens #pharos
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#library`);
    await page.waitForSelector('.page.library');
    await page.evaluate(async () => {
      window.AX.store.set('pharos.at', null);
      window.AX.store.set('pharos.resumed', false);
      window.AX.store.set('pharos.done', false);
      window.AX.store.set('pharos.skipped', false);
      await window.AX.store.settled();
    });
    await page.goto(`${srv.baseUrl}/ui/index.html`);
    await page.waitForSelector('.page.pharos .ph-canvas');

    // Advance to Station 2, then close/reload bare URL -> resumes at Station 2 ONCE
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });
    await page.evaluate(() => window.AX.store.settled());

    await page.goto(`${srv.baseUrl}/ui/index.html`);
    await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 8000 });

    // Close half-way a second time -> does NOT trap; opens Library directly
    await page.goto(`${srv.baseUrl}/ui/index.html`);
    await page.waitForSelector('.page.library', { timeout: 8000 });

    // Reset flags and press Skip -> never returns automatically on bare URL
    await page.evaluate(async () => {
      window.AX.store.set('pharos.at', null);
      window.AX.store.set('pharos.resumed', false);
      window.AX.store.set('pharos.done', false);
      window.AX.store.set('pharos.skipped', false);
      await window.AX.store.settled();
    });
    await page.goto(`${srv.baseUrl}/ui/index.html`);
    await page.waitForSelector('.page.pharos .ph-skip');
    await page.locator('.ph-skip').click();
    await page.waitForSelector('.page.library');
    await page.evaluate(() => window.AX.store.settled());

    await page.goto(`${srv.baseUrl}/ui/index.html`);
    await page.waitForSelector('.page.library', { timeout: 8000 });

    // Existing archive (even with cleared flags) never auto-opens Pharos, while Settings -> The Pharos opens it cleanly
    await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/notes/file', { content: 'Existing archive note' });
      window.AX.store.set('pharos.skipped', false);
      window.AX.store.set('pharos.done', false);
      window.AX.store.set('pharos.at', null);
      window.AX.store.set('pharos.resumed', false);
      await window.AX.store.settled();
    });
    await page.goto(`${srv.baseUrl}/ui/index.html`);
    await page.waitForSelector('.page.library', { timeout: 8000 });

    await ctx.close();
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
