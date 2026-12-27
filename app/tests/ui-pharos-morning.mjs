#!/usr/bin/env node
// UI test: The Pharos Sunrise, "Make it yours" (real six theme windows, day & night,
// installed-only unticked agents, real discovered sources / ten books fallback, one door),
// first-run auto-launch on empty archive, resume half-way once, Skip for good, and never
// auto-launching on an existing archive.
import fs from 'node:fs';
import path from 'node:path';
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
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/discoveries/activity') errors.push('Unexpected Discoveries activity report'); });
    page.on('pageerror', (e) => errors.push(e.message));

    // Mock /api/agents with 2 installed and 1 not installed; /api/import/found with PR #1358's exact shape
    const jsonOk = (body) => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/api/agents', jsonOk([
      { id: 'claude', name: 'Claude Code', installed: true },
      { id: 'codex', name: 'Codex', installed: true },
      { id: 'antigravity', name: 'Antigravity', installed: false },
    ]));
    await page.route('**/api/import/found', jsonOk({
      obsidian: [{ kind: 'obsidian', name: 'Field Notes Vault', path: '/tmp/field-notes' }],
      calibre: [], zotero: [], books: [],
    }));

    // Sunrise renders full-bleed canvas cleanly and continues to Make it yours
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#pharos?station=4`);
    await page.waitForSelector('.ph-sunrise .ph-sunrise-canvas');
    await page.locator('.ph-sunrise-next').click();

    // Make it yours: real top bar visible (Discoveries hidden), 6 windows, installed agents unticked, Open your library in view
    await page.waitForSelector('.ph-setup .ph-win-frame');
    await page.waitForSelector('.ph-setup .ph-agent input');
    const check1280 = await page.evaluate(() => {
      const headEl = document.getElementById('head');
      const head = getComputedStyle(headEl).display;
      const headRect = headEl.getBoundingClientRect();
      const brand = headEl.querySelector('.brand, #brand, a[href="#library"]');
      const brandW = brand ? brand.getBoundingClientRect().width : 0;
      const bareHead = document.documentElement.dataset.lines === 'bare';
      const disc = document.querySelector('#places a[href="#discovery"]');
      const discHidden = !disc || getComputedStyle(disc).display === 'none';
      const wins = [...document.querySelectorAll('.ph-win')];
      const frames = [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || '');
      const agents = [...document.querySelectorAll('.ph-agent')].map((el) => ({
        text: el.textContent.trim(),
        checked: el.querySelector('input').checked,
      }));
      const openBtn = document.querySelector('.ph-open-lib');
      const r = openBtn.getBoundingClientRect();
      const winH = document.querySelector('.ph-win-view').getBoundingClientRect().height;
      const leaveAll = [...document.querySelectorAll('button')].some((b) => /leave all/i.test(b.textContent || ''));
      const sourceText = document.querySelector('.ph-sources')?.textContent || '';
      return {
        head, headH: headRect.height, brandW, bareHead, discHidden, winCount: wins.length, winH, frames, agents, leaveAll, sourceText,
        openInView: r.bottom <= window.innerHeight + 1 && r.top >= 0 && r.height >= 28,
      };
    });
    if (check1280.head === 'none' || check1280.bareHead || check1280.headH > 70 || check1280.brandW < 40) {
      throw new Error('Top bar collapsed after Sunrise -> Make it yours: ' + JSON.stringify(check1280));
    }
    if (!check1280.discHidden) throw new Error('Discoveries link must be hidden on Make it yours');
    if (check1280.winCount !== 6 || !check1280.frames.every((u) => u.includes('preview=1'))) {
      throw new Error('Expected 6 live preview windows: ' + JSON.stringify(check1280));
    }
    if (check1280.agents.length !== 2 || check1280.agents.some((a) => a.checked || /Antigravity/i.test(a.text))) {
      throw new Error('Who may help must list only installed agents, unticked: ' + JSON.stringify(check1280.agents));
    }
    if (!check1280.openInView) throw new Error('Open your library must fit inside 1280x800 without scrolling');
    if (check1280.leaveAll) throw new Error('Leave all as they are must not appear beside Open your library');
    if (!check1280.sourceText.includes('Field Notes Vault')) throw new Error('Found vault missing: ' + check1280.sourceText);

    // Unticking the last agent clears lastAgent.
    const secondBox = page.locator('.ph-agent input').nth(1);
    await secondBox.check();
    await secondBox.uncheck();
    if (await page.evaluate(() => window.AX?.store?.get('lastAgent', null)) !== null) {
      throw new Error('Unticking the last agent left lastAgent set');
    }

    // At 1920x1080 windows expand to fill the screen while keeping Open your library in view with breathing room below
    await page.setViewportSize({ width: 1920, height: 1080 });
    const check1920 = await page.evaluate(() => {
      const r = document.querySelector('.ph-open-lib').getBoundingClientRect();
      return { winH: document.querySelector('.ph-win-view').getBoundingClientRect().height, openInView: r.bottom <= window.innerHeight + 1, bottomAir: window.innerHeight - r.bottom };
    });
    if (!(check1920.winH > check1280.winH + 35 && check1920.openInView && check1920.bottomAir >= 24)) {
      throw new Error('1920x1080 look windows or bottom air off: ' + JSON.stringify({ check1280: check1280.winH, check1920 }));
    }

    // Clicking a look changes the whole page theme immediately without remounting setup
    await page.locator('.ph-win[data-theme-id="legenda"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'legenda');
    if (!(await page.locator('.ph-setup').isVisible())) throw new Error('Theme click tore down Make it yours');

    // Switching to night turns BOTH the page and ALL six preview windows to night, with strong button contrast in Legenda night
    await page.evaluate(() => window.AX.setLight('night'));
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    const nightCheck = await page.evaluate(() => {
      const srcs = [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || '');
      const rgb = (s) => (s.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const btnBg = lum(rgb(getComputedStyle(document.querySelector('.ph-open-lib')).backgroundColor));
      const pageBg = lum(rgb(getComputedStyle(document.querySelector('.page.pharos.is-setup')).backgroundColor));
      return { srcs, diff: Math.abs(btnBg - pageBg), btnBg, pageBg };
    });
    if (!nightCheck.srcs.every((u) => u.includes('light=night'))) {
      throw new Error('At night all six windows must switch to night: ' + JSON.stringify(nightCheck.srcs));
    }
    if (nightCheck.diff < 100) throw new Error('Open your library has weak contrast in Legenda night: ' + JSON.stringify(nightCheck));

    await page.locator('.ph-source-row', { hasText: 'Field Notes Vault' }).locator('.ph-bring').click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/movein'));
    const savedPath = await page.evaluate(() => window.AX?.store?.get('movein.path', ''));
    if (savedPath !== '/tmp/field-notes') throw new Error('Bring in did not prefill movein.path: ' + savedPath);
    // The former Discoveries shortcut belongs to Graph, also from setup.
    await page.goto(srv.baseUrl + '/ui/index.html?nohint#pharos?station=5');
    await page.waitForSelector('.ph-setup .ph-open-lib');
    await page.locator('.ph-open-lib').focus();
    await page.keyboard.press('5');
    await page.waitForSelector('.page.graph');
    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    await ctx.close();
  });

  await runner.check('Desktop URL (?nohint) auto-opens Pharos, resumes once, Escape/Skip never return, existing daybook/notes/errors never auto-open', async () => {
    let emptySrv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, emptySrv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      const desktopUrl = `${emptySrv.baseUrl}/ui/index.html?nohint`;
      const resetFlags = () => page.evaluate(async () => {
        for (const [k, v] of [['pharos.at', null], ['pharos.resumed', false], ['pharos.done', false], ['pharos.skipped', false]]) window.AX.store.set(k, v);
        await window.AX.store.settled();
      });

      // Brand-new empty archive with desktop launch URL (?nohint) -> auto-opens #pharos
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.pharos .ph-canvas');

      // Advance to Station 2, reload desktop URL -> resumes at Station 2 ONCE, second reload opens Library
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 8000 });
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Escape on Station 5 ("Make it yours") marks skipped (and verifies "Bring them in" label when empty)
      await resetFlags();
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
      await page.waitForSelector('.ph-setup .ph-bring');
      const fallbackBtn = (await page.locator('.ph-setup .ph-bring').first().textContent()).trim();
      if (fallbackBtn !== 'Bring them in') throw new Error('Expected Bring them in fallback label, got: ' + fallbackBtn);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.page.library', { timeout: 8000 });
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Skip button on arrival -> never returns automatically
      await resetFlags();
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.pharos .ph-skip');
      await page.locator('.ph-skip').click();
      await page.waitForSelector('.page.library');
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Failed /api/notes/list?limit=1&sync=1 (unknown emptiness) -> never auto-opens Pharos
      await resetFlags();
      let sawSync = false;
      await page.route('**/api/notes/list?limit=1&sync=1', (r) => { sawSync = true; return r.fulfill({ status: 500, body: '{}' }); });
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });
      if (!sawSync) throw new Error('pharosFirst did not request /api/notes/list?limit=1&sync=1');
      await page.unroute('**/api/notes/list?limit=1&sync=1');

      // Stale empty index + markdown file copied on disk while server is closed -> never auto-opens Pharos
      await resetFlags();
      const { archiveDir, port } = emptySrv;
      await emptySrv.stop(false);
      fs.mkdirSync(path.join(archiveDir, 'memory', 'notes'), { recursive: true });
      fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'copied-offline.md'), '# Offline note\nAdded while closed.\n');
      emptySrv = await startRealServer({ archiveDir, port });
      await authenticateContext(ctx, emptySrv);
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint`);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Existing daybook-only archive (A.memories, even if notes list is empty) never auto-opens Pharos
      await page.route('**/api/notes/list?limit=1&sync=1', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"notes":[]}' }));
      await page.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        await api('POST', '/api/memory', { date: '2026-12-20', title: 'Harbour', body: 'Existing daybook entry.' });
      });
      await resetFlags();
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint`);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      await ctx.close();
    } finally {
      await emptySrv.stop(true).catch(() => {});
    }
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
