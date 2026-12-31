#!/usr/bin/env node
// Navigation errands 0.2.12 mends:
// 1. Studio dashboard (#studio/<ms>/home) opens People (Alt+O), Days (Alt+J), Versions (Alt+V), and Sources (Alt+S)
//    by keyboard and via Ctrl+K (Search), and Studio left-rail tool buttons stay >= 24px tall at 1280x800 and 1920x1080.
// 2. Graph Find replays any query typed before graph.ready arrives so typing right after switching to #graph never stalls.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-nav-012-'));
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Studio dashboard: Alt+O / Alt+J / Alt+V / Alt+S open People, Days, Versions, and Sources by keyboard', async () => {
    const openHome = async () => {
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night&nopharos=1&nohint#studio/${MS}/home`, { waitUntil: 'load' });
      await page.waitForSelector('.page.studio-table .tb-write-btn');
      await page.evaluate(() => document.querySelector('.page.studio-table')?.focus?.());
    };

    for (const [key, sel, label] of [
      ['Alt+o', '.people-page:not([hidden])', 'People'],
      ['Alt+j', '.desk-days:not([hidden])', 'Days'],
      ['Alt+v', '.desk-panel[aria-label="Versions"]:not([hidden])', 'Versions'],
      ['Alt+s', '.src-panel:not([hidden])', 'Sources'],
    ]) {
      await openHome();
      await page.keyboard.press(key);
      await page.waitForSelector(sel);
      assert.ok(await page.locator(sel).isVisible(), `${key} must open ${label} from Studio dashboard`);
    }
  });

  await runner.check('Studio dashboard: Ctrl+K opens People, Days, and Versions by keyboard', async () => {
    for (const [word, sel] of [
      ['People', '.people-page:not([hidden])'],
      ['Versions', '.desk-panel[aria-label="Versions"]:not([hidden])'],
      ['Days', '.desk-days:not([hidden])'],
    ]) {
      await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
      await page.waitForSelector('.page.studio-table .tb-write-btn');
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.keyboard.type(word);
      const opt = page.locator('#finder [role="option"]').filter({ has: page.locator('.fi-name', { hasText: new RegExp(`^${word}$`) }) }).first();
      await opt.waitFor({ state: 'visible' });
      await opt.click();
      await page.waitForSelector(sel);
      assert.ok(await page.locator(sel).isVisible(), `Ctrl+K -> ${word} must open ${word} from Studio dashboard`);
    }
  });

  await runner.check('Studio left-rail tool buttons stay >= 24px tall at 1280x800 and 1920x1080', async () => {
    for (const [width, height] of [[1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night&nopharos=1&nohint#studio/${MS}/home`, { waitUntil: 'load' });
      await page.waitForSelector('.page.studio-table .tb-write-btn');
      await page.waitForSelector('#rail-here.is-studio .rh-pinned .rh-item');
      const short = await page.evaluate(() => [...document.querySelectorAll('#rail-here.is-studio .rh-pinned .rh-item')]
        .map((el) => ({ label: el.textContent.trim(), h: Math.round(el.getBoundingClientRect().height * 10) / 10 }))
        .filter((x) => x.h < 23.5));
      assert.deepEqual(short, [], `${width}x${height}: Studio rail buttons must be >= 24px tall`);
    }
  });

  await runner.check('Graph Find replays a query typed immediately on cold load before graph.ready arrives', async () => {
    const freshCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(freshCtx, srv);
    const p = await freshCtx.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(`graph: ${e.message}`));

    await p.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night&nopharos=1&nohint#library`, { waitUntil: 'load' });
    await p.waitForSelector('.page.library .shelf');

    // Switch to Graph and immediately type in Find before waiting for graph.ready.
    await p.locator('#places a[href="#graph"]').click();
    await p.waitForSelector('.gfoot .gfoot-find');
    await p.locator('.gfoot .gfoot-find').click();
    await p.keyboard.type('Walden');

    // Without touching the field again, hits must populate as soon as graph.ready fires.
    await p.waitForSelector('.gfoot-hits:not([hidden]) button');
    const hits = await p.evaluate(() => [...document.querySelectorAll('.gfoot-hits:not([hidden]) button')].map((b) => b.textContent.trim()));
    assert.ok(hits.some((h) => /Walden/i.test(h)), `expected Walden in replayed Graph Find hits, got ${JSON.stringify(hits)}`);

    // Selecting the hit opens the card, Open opens Walden, and Alt+Left returns to Graph.
    await p.locator('.gfoot-hits:not([hidden]) button').first().click();
    await p.waitForSelector('.gc:not([hidden])');
    await p.locator('.gc:not([hidden]) button', { hasText: /^Open$/ }).click();
    await p.waitForSelector('.book .blk');
    await p.keyboard.press('Alt+ArrowLeft');
    await p.waitForSelector('#graph-host.on');
    await freshCtx.close();
  });

  await runner.check('zero uncaught page errors', () => {
    assert.deepEqual(errors, []);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}

if (runner.finish()) process.exit(1);
