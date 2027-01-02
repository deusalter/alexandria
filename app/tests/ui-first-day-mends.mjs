#!/usr/bin/env node
// Tests the three first-day left-bar & Studio blank-sheet mends:
// 1. Clicking Ask while the left bar is peeking in Scrolled Reader dismisses peek so the Ask composer is unobstructed.
// 2. Studio's empty blank sheet marks the focused body field with placeholder "Write" below "Title".
// 3. Folded left bar in Scrolled Reader and Studio shows a quiet |→ unfold cue on #rail-edge (clearing macOS traffic lights on desktop-mac) that opens the bar on click and hides in facing pages and while writing.
import assert from 'node:assert/strict';
import {
  startRealServer,
  launchBrowser,
  authenticateContext,
  importEpubApi,
  createSampleEpub,
  createRunner,
} from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;

try {
  srv = await startRealServer({ name: 'ui-first-day-mends' });
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'The Northern Soundings',
    author: 'Clara Fenwick',
    chapters: [{
      title: 'Chapter I. On Benchmarks',
      body: Array.from({ length: 16 }, (_, i) => `Section ${i + 1}: along the northern headland the tide fell back from the basalt ledges, leaving clear salt pools beneath ribbons of bladderwrack.`),
    }],
  }));
  const { texts } = await fetch(`${srv.baseUrl}/api/works/${work.id}/texts`, { headers: srv.headers }).then((r) => r.json());
  const textId = texts[0].id;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.route('**/api/agents', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: 'claude', name: 'Claude Code', installed: true }]),
    })
  );

  await runner.check('Clicking Ask in a peeking left bar in Scrolled Reader dismisses peek so the composer is visible', async () => {
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'type', value: { turned: false } }),
    });
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=day#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');

    // Hover the left edge to peek the bar in dock-capable Scrolled Reader
    await page.mouse.move(2, 320);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 4000 });

    // Click Ask inside the peeking bar
    await page.locator('#ask').click();
    await page.waitForSelector('.dlg textarea', { timeout: 6000 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek && document.getElementById('head').getBoundingClientRect().right <= 2, null, { timeout: 3000 });

    const state = await page.evaluate(() => {
      const dlg = document.querySelector('.dlg');
      const head = document.getElementById('head');
      const r = dlg?.getBoundingClientRect();
      const hr = head?.getBoundingClientRect();
      return {
        peeking: document.documentElement.dataset.railPeek || '',
        dlgFocused: Boolean(dlg && dlg.contains(document.activeElement)),
        headOffscreen: Boolean(hr && hr.right <= 2),
        dlgLeft: r ? Math.round(r.left) : -1,
      };
    });
    assert.equal(state.peeking, '', 'Peek must dismiss when Ask takes focus');
    assert.equal(state.dlgFocused, true, 'Ask composer must hold focus');
    assert.equal(state.headOffscreen, true, 'Peeking bar must be out of the way of the Ask composer');
    assert.ok(state.dlgLeft >= 0, 'Ask composer must be visible on screen');
    await page.keyboard.press('Escape');
  });

  await runner.check('Folded left bar shows quiet corner controls clearing macOS traffic lights, opens bar on click, and hides while reading quietly', async () => {
    await page.evaluate(() => document.documentElement.classList.add('desktop-mac'));
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const cue = await page.evaluate(() => {
      const corner = document.getElementById('rail-corner');
      const fold = document.getElementById('rail-fold');
      const r = fold?.getBoundingClientRect();
      const st = corner ? getComputedStyle(corner) : null;
      return {
        visible: Boolean(fold && r.width >= 20 && r.height >= 20 && st.display !== 'none' && parseFloat(st.opacity) >= 0.4),
        top: r ? Math.round(r.top) : 0,
        left: r ? Math.round(r.left) : 0,
      };
    });
    assert.equal(cue.visible, true, `Unfold sign must be visible when folded on Scrolled Reader: ${JSON.stringify(cue)}`);
    assert.ok(cue.left >= 92 || cue.top >= 40, `Unfold sign must clear macOS traffic lights (left >= 92 or top >= 40), got ${JSON.stringify(cue)}`);

    // The first press on the sign lets the bar float over the page, the next one keeps it open
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 4000 });
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => !document.documentElement.dataset.railFolded, null, { timeout: 4000 });

    // Refold and enter Full mode -> corner hides cleanly so reading stays pure paper
    await page.locator('#rail-fold').click();
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await page.keyboard.press('Shift+F');
    await page.waitForFunction(() => document.documentElement.classList.contains('reader-full'), null, { timeout: 6000 });
    const fullDisplay = await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display);
    assert.equal(fullDisplay, 'none', 'Top-left corner controls must stay hidden in Full mode');
    await page.keyboard.press('Shift+F');
    await page.evaluate(() => document.documentElement.classList.remove('desktop-mac'));
  });

  await runner.check('Empty Studio blank sheet labels focused body with placeholder "Write" below "Title"', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=day#studio`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.blank-sheet .blank-text:focus', { timeout: 10000 });
    const info = await page.evaluate(() => ({
      titlePh: document.querySelector('.blank-title')?.getAttribute('placeholder'),
      textPh: document.querySelector('.blank-text')?.getAttribute('placeholder'),
      activeCls: document.activeElement?.className || '',
      cueVisible: getComputedStyle(document.getElementById('rail-corner')).display !== 'none',
    }));
    assert.equal(info.titlePh, 'Title');
    assert.equal(info.textPh, 'Write');
    assert.ok(info.activeCls.includes('blank-text'), 'Body stays focused on blank sheet');
    assert.equal(info.cueVisible, true, 'Unfold cue is visible on folded empty Studio');
  });

  await ctx.close();
  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
