#!/usr/bin/env node
// Search as a sheet: the open page stays visible around and behind it, the sheet holds one height
// while typing, every theme draws its own paper/edge/veil, the resume mark stays inside .fi-see,
// reduced motion has no transition, narrow windows fill the viewport, and keyboard/backdrop flows work.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const appDir = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-search-sheet-test-'));
const runner = createRunner();
const pageErrors = [];
let srv = null;
let browser = null;

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: appDir, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr || seed.stdout);
  fs.mkdirSync(path.join(dir, 'memory/notes/Reading'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'memory/notes/Reading/Pond notes.md'), '# Pond notes\n\nThoreau measures the pond in winter light.\n');

  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const apiReq = async (method, urlPath, body) => {
    const r = await fetch(srv.baseUrl + urlPath, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.ok(r.ok, `${method} ${urlPath} -> ${r.status}`);
    return r.json();
  };
  const { manuscript } = await apiReq('POST', '/api/manuscripts', { title: 'Winter Shore', kind: 'book' });
  await apiReq('PUT', `/api/manuscripts/${encodeURIComponent(manuscript.id)}/chapters/1`, {
    title: 'First Frost',
    text: 'At four o’clock the lighthouse on the spit begins its slow white sweep over the mudflats.\n',
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await runner.check('sheet stays framed at 1280×800 and 1920×1080, holds one height while typing, and keeps resume mark unclipped', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#studio/${manuscript.id}/01`, { waitUntil: 'load' });
    await page.waitForSelector('.cm-content');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#reader/w-moby-dick`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk');

    for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(vp);
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) .fi-sheet');
      await page.waitForSelector('#finder .fi-see .fi-resume .whole-at svg');

      const emptyMetrics = await page.evaluate(() => {
        const finder = document.getElementById('finder');
        const sheet = document.querySelector('.fi-sheet');
        const see = document.querySelector('.fi-see');
        const over = see.querySelector('.fi-over');
        const title = see.querySelector('.fi-title');
        const markSvg = see.querySelector('.fi-resume .whole-at svg');
        const sr = sheet.getBoundingClientRect();
        const seeR = see.getBoundingClientRect();
        const markR = markSvg?.getBoundingClientRect() || null;
        const overR = over?.getBoundingClientRect() || null;
        const titleR = title?.getBoundingClientRect() || null;
        return {
          sheet: { left: sr.left, right: sr.right, top: sr.top, bottom: sr.bottom, width: sr.width, height: sr.height },
          innerW: window.innerWidth,
          innerH: window.innerHeight,
          transitionDur: getComputedStyle(sheet).transitionDuration,
          veilBg: getComputedStyle(finder).backgroundColor,
          markClippedRight: markR ? markR.right - seeR.right : null,
          titleAir: overR && titleR ? titleR.top - overR.bottom : null,
        };
      });

      assert.ok(emptyMetrics.sheet.left > 20 && emptyMetrics.innerW - emptyMetrics.sheet.right > 20, `${vp.width}×${vp.height}: page must stay visible on left and right: ${JSON.stringify(emptyMetrics.sheet)}`);
      assert.ok(emptyMetrics.sheet.top >= 40 && emptyMetrics.innerH - emptyMetrics.sheet.bottom >= 24, `${vp.width}×${vp.height}: page must stay visible above and below: ${JSON.stringify(emptyMetrics.sheet)}`);
      assert.equal(emptyMetrics.transitionDur, '0s', 'reduced motion must disable sheet transition');
      assert.ok(emptyMetrics.markClippedRight != null && emptyMetrics.markClippedRight <= 0.5, `resume mark clipped at right edge by ${emptyMetrics.markClippedRight}px`);
      assert.ok(emptyMetrics.titleAir != null && emptyMetrics.titleAir >= 8, `title label gap too tight: ${emptyMetrics.titleAir}px`);

      // Typing keeps the exact same sheet height (no jump) and keeps hyphenated titles unbroken in <= 2 lines beside a short button
      await page.locator('#finder input').fill('whale');
      await page.waitForSelector('#finder .fi-list[aria-busy=false] .fi-hit');
      const typedCheck = await page.evaluate(() => {
        const sheet = document.querySelector('.fi-sheet');
        const title = document.querySelector('.fi-see .fi-title');
        const keep = title?.querySelector('.fi-keep');
        const btn = document.querySelector('.fi-see .fi-go .primary');
        const lh = title ? parseFloat(getComputedStyle(title).lineHeight) || 40 : 40;
        return {
          height: sheet.getBoundingClientRect().height,
          keepLines: keep ? keep.getClientRects().length : 0,
          titleLines: title ? Math.round(title.getBoundingClientRect().height / lh) : 0,
          btnText: btn ? btn.textContent.trim() : '',
        };
      });
      assert.ok(Math.abs(typedCheck.height - emptyMetrics.sheet.height) <= 1, `sheet jumped from ${emptyMetrics.sheet.height} to ${typedCheck.height}`);
      assert.equal(typedCheck.keepLines, 1, `hyphenated word broke across lines: ${JSON.stringify(typedCheck)}`);
      assert.ok(typedCheck.titleLines <= 2, `title wrapped past 2 lines: ${JSON.stringify(typedCheck)}`);
      assert.ok(!typedCheck.btnText.includes(','), `Search primary button should stay short: ${typedCheck.btnText}`);

      // Clear and close by clicking the backdrop outside the sheet
      await page.locator('#finder input').fill('');
      await page.mouse.click(Math.round(emptyMetrics.sheet.left / 2), Math.round(vp.height / 2));
      await page.waitForSelector('#finder[hidden]', { state: 'attached' });
    }
  });

  await runner.check('left navigation keeps the rail in sight and centers the sheet over #main', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night&nav=left#library`, { waitUntil: 'load' });
    await page.waitForSelector('.shelf [role=option]');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) .fi-sheet');
    const geom = await page.evaluate(() => {
      const head = document.getElementById('head').getBoundingClientRect();
      const sheet = document.querySelector('.fi-sheet').getBoundingClientRect();
      return { headRight: head.right, sheetLeft: sheet.left, sheetRight: sheet.right, innerW: window.innerWidth };
    });
    assert.ok(geom.sheetLeft >= geom.headRight + 20, `sheet overlapped left rail: ${JSON.stringify(geom)}`);
    assert.ok(geom.innerW - geom.sheetRight >= 20, `no right margin in left nav: ${JSON.stringify(geom)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
  });

  await runner.check('narrow window fills the viewport without outer gap or border', async () => {
    await page.setViewportSize({ width: 600, height: 760 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day&nav=top#library`, { waitUntil: 'load' });
    await page.waitForSelector('.shelf [role=option]');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) .fi-sheet');
    const narrow = await page.evaluate(() => {
      const r = document.querySelector('.fi-sheet').getBoundingClientRect();
      const cs = getComputedStyle(document.querySelector('.fi-sheet'));
      return { left: r.left, top: r.top, width: r.width, height: r.height, innerW: window.innerWidth, innerH: window.innerHeight, border: cs.borderTopWidth };
    });
    assert.ok(narrow.left === 0 && narrow.top === 0 && Math.abs(narrow.width - narrow.innerW) <= 1 && Math.abs(narrow.height - narrow.innerH) <= 1, `narrow window did not fill viewport: ${JSON.stringify(narrow)}`);
    assert.equal(narrow.border, '0px', 'narrow window should drop outer border');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
  });

  await runner.check('all eleven themes render their own paper, edge, and veil cleanly in day and night', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) .fi-sheet');
    await page.locator('#finder input').fill('whale');
    await page.waitForSelector('#finder .fi-list[aria-busy=false] .fi-hit');

    const bad = await page.evaluate(async () => {
      const { themeOrder, themes, wear } = await import('/ui/js/themes.js');
      const issues = [];
      for (const id of themeOrder) {
        for (const light of themes[id].conditions) {
          wear(id, light);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const finder = document.getElementById('finder');
          const sheet = document.querySelector('.fi-sheet');
          const sr = sheet.getBoundingClientRect();
          const cs = getComputedStyle(sheet);
          const fcs = getComputedStyle(finder);
          if (sr.left < 10 || window.innerWidth - sr.right < 10) issues.push(`${id}/${light}: sheet lacks horizontal framing`);
          if (cs.backgroundColor === 'rgba(0, 0, 0, 0)') issues.push(`${id}/${light}: transparent sheet`);
          if (fcs.backgroundColor === 'rgba(0, 0, 0, 0)') issues.push(`${id}/${light}: transparent veil`);
          const hasEdge = [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].some((w) => (parseFloat(w) || 0) >= 1) || cs.boxShadow !== 'none';
          if (!hasEdge) issues.push(`${id}/${light}: missing edge`);
        }
      }
      return issues;
    });
    assert.deepEqual(bad, []);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#finder[hidden]', { state: 'attached' });
  });

  await runner.check('keyboard round-trip from Reader to a note via Search and back with Alt+Left', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night&nav=top#reader/w-moby-dick`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk');
    const startHash = await page.evaluate(() => location.hash);

    // 1. Open Search (/), type note name, Enter -> opens note
    await page.keyboard.press('/');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.locator('#finder input').fill('Pond notes');
    await waitForCondition(async () => /Pond notes/.test(await page.locator('#finder .fi-hit').first().innerText().catch(() => '')), 'Pond notes hit');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ns');
    assert.match(await page.evaluate(() => location.hash), /^#human-memory\/n\/Reading\/Pond%20notes\.md/);

    // 2. Back (Alt+Left) -> returns directly to Reader
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction((h) => location.hash === h, startHash);
    await page.waitForSelector('.page.reader .blk');
  });

  await runner.check('zero uncaught page errors', () => {
    assert.deepEqual(pageErrors, []);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
