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
      await page.waitForSelector('.page.studio-front .sf-write');
      await page.evaluate(() => document.querySelector('.page.studio-front')?.focus?.());
    };

    for (const [key, sel, label] of [
      ['Alt+o', '.people-page:not([hidden])', 'People'],
      ['Alt+j', '.desk-panel[aria-label="History"]:not([hidden])', 'History by its other key'],
      ['Alt+v', '.desk-panel[aria-label="History"]:not([hidden])', 'History'],
      ['Alt+s', '.src-panel:not([hidden])', 'Sources'],
    ]) {
      await openHome();
      await page.keyboard.press(key);
      await page.waitForSelector(sel);
      assert.ok(await page.locator(sel).isVisible(), `${key} must open ${label} from Studio dashboard`);
    }

    // Switching to another project from the title menu and focusing the left bar: Alt+O must open People on that project.
    await openHome();
    await page.locator('.page.studio-front .sf-switch').click();
    const otherProj = page.locator('.tb-switcher-menu .sh-works-list a.sh-works-item[href$="/home"]').first();
    await otherProj.waitFor({ state: 'visible' });
    const otherHref = await otherProj.getAttribute('href');
    const otherId = otherHref.split('/')[1];
    await otherProj.click();
    await page.waitForFunction((id) => location.hash.startsWith(`#studio/${id}/home`), otherId);
    await page.waitForSelector('.page.studio-front .sf-write');
    await page.locator('#rail-here .rh-title').focus();
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page:not([hidden])');
    assert.ok((await page.evaluate(() => location.hash)).startsWith(`#studio/${otherId}/`), 'Alt+O after switching to another project opens People on that project');

    // Focus on each kind of control in the left bar (#head): Alt+O / Alt+J / Alt+V / Alt+S still work.
    const barControls = [
      ['#rail-fold', 'Alt+o', '.people-page:not([hidden])', 'fold button'],
      ['#places a[href="#studio"]', 'Alt+j', '.desk-panel[aria-label="History"]:not([hidden])', 'place link'],
      ['#rail-here .rh-tools-grid button', 'Alt+v', '.desk-panel[aria-label="History"]:not([hidden])', 'rail tool button'],
      ['#rail-here .rh-title', 'Alt+s', '.src-panel:not([hidden])', 'book title'],
      ['#to-search', 'Alt+o', '.people-page:not([hidden])', 'Search button'],
      ['#to-settings', 'Alt+v', '.desk-panel[aria-label="History"]:not([hidden])', 'Settings link'],
    ];
    for (const [ctrlSel, key, panelSel, desc] of barControls) {
      await openHome();
      await page.locator(ctrlSel).first().focus();
      await page.keyboard.press(key);
      await page.waitForSelector(panelSel);
      assert.ok(await page.locator(panelSel).isVisible(), `${key} must work with focus on ${desc} in #head`);
    }

    // Inside a text field on the front page (plan editor), Alt+O must leave you where you are.
    await openHome();
    const planBtn = page.locator('.tb-plan-add, .tb-plan-edit-link').first();
    if (await planBtn.count()) {
      await planBtn.click();
      await page.waitForSelector('.tb-slip-editor');
      await page.locator('.tb-slip-editor').focus();
      await page.keyboard.press('Alt+o');
      await page.waitForTimeout(150);
      assert.equal(await page.locator('.people-page:not([hidden])').count(), 0, 'Alt+O inside plan textarea must not leave the field');
      await page.keyboard.press('Escape');
    }
  });

  await runner.check('Studio dashboard: Ctrl+K opens People, Days, and Versions by keyboard, and choosing People while already open keeps it open', async () => {
    for (const [word, sel] of [
      ['People', '.people-page:not([hidden])'],
      ['History', '.desk-panel[aria-label="History"]:not([hidden])'],
    ]) {
      await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
      await page.waitForSelector('.page.studio-front .sf-write');
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.keyboard.type(word);
      const opt = page.locator('#finder [role="option"]').filter({ has: page.locator('.fi-name', { hasText: new RegExp(`^${word}$`) }) }).first();
      await opt.waitFor({ state: 'visible' });
      await opt.click();
      await page.waitForSelector(sel);
      assert.ok(await page.locator(sel).isVisible(), `Ctrl+K -> ${word} must open ${word} from Studio dashboard`);
    }

    // Choosing People in Ctrl+K while People is already open must keep People open (never toggle it closed).
    await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
    await page.waitForSelector('.page.studio-front .sf-write');
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page:not([hidden])');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.keyboard.type('People');
    const peopleOpt = page.locator('#finder [role="option"]').filter({ has: page.locator('.fi-name', { hasText: /^People$/ }) }).first();
    await peopleOpt.waitFor({ state: 'visible' });
    await peopleOpt.click();
    await page.waitForSelector('#finder', { state: 'hidden' });
    await page.waitForTimeout(150);
    assert.ok(await page.locator('.people-page:not([hidden])').isVisible(), 'Ctrl+K -> People while People is already open must keep People open');
  });

  await runner.check('Studio left-rail tool buttons stay >= 24px tall at 1280x800 and 1920x1080', async () => {
    for (const [width, height] of [[1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night&nopharos=1&nohint#studio/${MS}/home`, { waitUntil: 'load' });
      await page.waitForSelector('.page.studio-front .sf-write');
      await page.waitForSelector('#rail-here.is-studio .rh-pinned .rh-item:not([hidden])');
      const items = await page.evaluate(() => [...document.querySelectorAll('#rail-here.is-studio .rh-pinned .rh-item:not([hidden])')]
        .map((el) => ({ label: el.textContent.trim(), h: Math.round(el.getBoundingClientRect().height * 10) / 10 })));
      assert.ok(items.length >= 4, `${width}x${height}: expected at least 4 visible Studio rail items, got ${JSON.stringify(items)}`);
      const short = items.filter((x) => x.h < 23.5);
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

  await runner.check('Studio writing page: each panel key closes its panel from its own field (keeping typed words as Escape does), while outside fields keep their keys', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night&nopharos=1&nohint#studio/${MS}/01`, { waitUntil: 'load' });
    await page.waitForSelector('.writing-page .cm-content');

    // 1. Sources (Alt+S): cursor lands in "Find or add a source"; typing and pressing Alt+S closes Sources.
    await page.keyboard.press('Alt+s');
    const srcPanel = page.locator('.src-panel:not([hidden])');
    await srcPanel.waitFor({ state: 'visible' });
    const srcInput = srcPanel.locator('input.pp-find');
    await srcInput.waitFor({ state: 'visible' });
    await srcInput.focus();
    await page.keyboard.type('Thoreau');
    assert.equal(await srcInput.inputValue(), 'Thoreau');
    await page.keyboard.press('Alt+s');
    await page.waitForSelector('.src-panel', { state: 'hidden' });

    // 2. People (Alt+O): focus its Name / Another thread input, type a draft, press Alt+O -> closes and keeps draft as Escape does.
    await page.keyboard.press('Alt+o');
    const peoplePanel = page.locator('.people-page:not([hidden])');
    await peoplePanel.waitFor({ state: 'visible' });
    const peopleInput = peoplePanel.locator('input.pl-new').first();
    await peopleInput.waitFor({ state: 'visible' });
    await peopleInput.click();
    await page.keyboard.type('Harbourmaster');
    assert.equal(await peopleInput.inputValue(), 'Harbourmaster');
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page', { state: 'hidden' });
    // Re-open People: draft words stayed intact, just as Escape leaves them.
    await page.keyboard.press('Alt+o');
    await peoplePanel.waitFor({ state: 'visible' });
    await peoplePanel.locator('input.pl-new').first().waitFor({ state: 'visible' });
    assert.equal(await peoplePanel.locator('input.pl-new').first().inputValue(), 'Harbourmaster');
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page', { state: 'hidden' });

    // 3. Versions (Alt+V): focus version Name input, type a name, press Alt+V -> closes and keeps typed text as Escape does.
    await page.keyboard.press('Alt+v');
    const verPanel = page.locator('.desk-panel[aria-label="History"]:not([hidden])');
    await verPanel.waitFor({ state: 'visible' });
    const verInput = verPanel.locator('input.pp-find');
    await verInput.waitFor({ state: 'visible' });
    await verInput.click();
    await page.keyboard.type('Draft before winter');
    assert.equal(await verInput.inputValue(), 'Draft before winter');
    await page.keyboard.press('Alt+v');
    await page.waitForSelector('.desk-panel[aria-label="History"]', { state: 'hidden' });
    await page.keyboard.press('Alt+v');
    await verPanel.waitFor({ state: 'visible' });
    assert.equal(await verInput.inputValue(), 'Draft before winter');
    await page.keyboard.press('Alt+v');
    await page.waitForSelector('.desk-panel[aria-label="History"]', { state: 'hidden' });

    // 4. Days (Alt+J): closes cleanly when pressed inside Days.
    await page.keyboard.press('Alt+j');
    await page.waitForSelector('.desk-panel[aria-label="History"]:not([hidden])');
    await page.keyboard.press('Alt+j');
    await page.waitForSelector('.desk-panel[aria-label="History"]', { state: 'hidden' });

    // 5. Outside the panels (Find input): Alt+O, Alt+J, Alt+V, Alt+S do not steal keys from the field.
    await page.locator('.writing-page .cm-content').click();
    await page.keyboard.press('Control+f');
    const findInput = page.locator('.desk-panel[aria-label="Find"] input.pp-find[aria-label="Find"]');
    await findInput.waitFor({ state: 'visible' });
    await findInput.focus();
    for (const key of ['Alt+o', 'Alt+j', 'Alt+v', 'Alt+s']) {
      await page.keyboard.press(key);
    }
    assert.equal(await page.locator('.people-page:not([hidden])').count(), 0, 'Alt+O in Find input must not open People');
    assert.equal(await page.locator('.desk-panel[aria-label="History"]:not([hidden])').count(), 0, 'Alt+J in Find input must not open Days');
    assert.equal(await page.locator('.desk-panel[aria-label="History"]:not([hidden])').count(), 0, 'Alt+V in Find input must not open Versions');
    assert.equal(await page.locator('.src-panel:not([hidden])').count(), 0, 'Alt+S in Find input must not open Sources');
    await page.keyboard.press('Escape');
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
