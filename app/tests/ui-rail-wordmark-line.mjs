#!/usr/bin/env node
// In the docked left bar, "Alexandria" (.wordmark) shares one horizontal line with the fold sign and Back/Forward
// arrows (#rail-corner) at every window size (including <= 820 px height and low-window large type) in all eleven themes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const ALL_THEMES = [
  'proof', 'mordant', 'legenda', 'glossa', 'engine', 'habitus',
  'fairsheet', 'lucubration', 'selvedge', 'tacet', 'zwischenraum',
];

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-wm-line-'));
const errors = [];
let srv = null, browser = null;

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
  await page.waitForSelector('#head .wordmark', { timeout: 15000 });
  await page.evaluate(async () => {
    window.AX.store.set('nav', 'left', { immediate: true });
    await window.AX.store.settled();
  });

  async function measureRow() {
    return page.evaluate(() => {
      const fold = document.getElementById('rail-fold')?.getBoundingClientRect();
      const back = document.getElementById('back')?.getBoundingClientRect();
      const fwd = document.getElementById('forward')?.getBoundingClientRect();
      const wm = document.querySelector('#head .wordmark');
      const wmBox = wm?.getBoundingClientRect();
      const rg = document.createRange();
      if (wm) rg.selectNodeContents(wm);
      const wmText = wm ? rg.getBoundingClientRect() : null;
      return {
        folded: document.documentElement.dataset.railFolded === 'true',
        lowWindow: document.documentElement.classList.contains('low-window'),
        foldTop: fold?.top, foldCy: fold ? (fold.top + fold.bottom) / 2 : null,
        backTop: back?.top, backCy: back ? (back.top + back.bottom) / 2 : null,
        fwdTop: fwd?.top, fwdRight: fwd?.right, fwdCy: fwd ? (fwd.top + fwd.bottom) / 2 : null,
        wmTop: wmBox?.top, wmLeft: wmBox?.left, wmCy: wmBox ? (wmBox.top + wmBox.bottom) / 2 : null,
        wmTextCy: wmText ? (wmText.top + wmText.bottom) / 2 : null,
        wmScrollW: wm ? Math.ceil(wm.scrollWidth) : 0,
        wmClientW: wm ? Math.ceil(wm.clientWidth) : 0,
      };
    });
  }

  function assertOnOneLine(m, label) {
    assert.equal(m.folded, false, `${label}: bar should be docked open`);
    assert.ok(Math.abs(m.wmTop - m.foldTop) <= 1.5, `${label}: wordmark box top (${m.wmTop}) misaligned with #rail-fold (${m.foldTop}): ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.wmTop - m.backTop) <= 1.5, `${label}: wordmark box top (${m.wmTop}) misaligned with #back (${m.backTop}): ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.wmTop - m.fwdTop) <= 1.5, `${label}: wordmark box top (${m.wmTop}) misaligned with #forward (${m.fwdTop}): ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.wmCy - m.foldCy) <= 1.5, `${label}: wordmark box center (${m.wmCy}) misaligned with #rail-fold (${m.foldCy}): ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.wmTextCy - m.foldCy) <= 3.5, `${label}: wordmark glyph center (${m.wmTextCy}) misaligned with signs (${m.foldCy}): ${JSON.stringify(m)}`);
    assert.ok(m.wmLeft >= m.fwdRight - 1, `${label}: wordmark overlaps #forward: ${JSON.stringify(m)}`);
    assert.ok(m.wmScrollW <= m.wmClientW + 1, `${label}: wordmark truncated: ${JSON.stringify(m)}`);
  }

  await runner.check('Wordmark and corner signs share one line in all 11 themes at 1280x800, 1366x768, 1920x1080, 2560x1440, and low-window 150%', async () => {
    const sizes = [
      { w: 1280, h: 800, fs: '', tag: '1280x800', expectLow: false },
      { w: 1366, h: 768, fs: '', tag: '1366x768', expectLow: false },
      { w: 1920, h: 1080, fs: '', tag: '1920x1080', expectLow: false },
      { w: 2560, h: 1440, fs: '', tag: '2560x1440', expectLow: false },
      { w: 1920, h: 800, fs: '150%', tag: '1920x800@150%', expectLow: true },
    ];
    for (const s of sizes) {
      await page.setViewportSize({ width: s.w, height: s.h });
      await page.evaluate((fsVal) => {
        document.documentElement.style.fontSize = fsVal;
        window.dispatchEvent(new Event('resize'));
      }, s.fs);
      await page.waitForTimeout(80);
      for (const theme of ALL_THEMES) {
        await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme);
        await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme, { timeout: 5000 });
        await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const m = await measureRow();
        if (s.expectLow) assert.equal(m.lowWindow, true, `${theme} ${s.tag}: expected html.low-window`);
        assertOnOneLine(m, `${theme} ${s.tag}`);
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
