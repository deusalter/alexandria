#!/usr/bin/env node
// Facing-pages bar reveal (top, foot, left strips; unseen press; middle toggle; Esc/x close)
// and pressing the active place name to reach its front page (Studio, Notes, Library) with Back returning.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bars-home-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

const rAF2 = (page) => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
async function moveAndClick(page, loc, steps = 8) {
  // A sheet slides in from the edge: press once it has come to rest, as a hand would.
  await loc.evaluate(async (el) => { await Promise.allSettled(document.getAnimations().filter((m) => m.effect?.target?.contains?.(el)).map((m) => m.finished)); });
  const b = await loc.boundingBox();
  assert.ok(b && b.width > 0 && b.height > 0, 'target must have a box');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
  await rAF2(page);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, hasTouch: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Facing pages (top bar, Proof night 1920): top/foot strips wake softly <=150ms, resting pointer stays hidden on key turn, unseen press only wakes', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=top&theme=proof&light=night#reader/t-${WALDEN}-2`, { waitUntil: 'load' });
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.spread');

    const hideByKey = async () => {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.body.classList.contains('book-away'));
    };

    // Transition duration on top and foot bars is <= 150ms
    const dur = await page.evaluate(() => {
      const ms = (el) => Math.max(...getComputedStyle(el).transitionDuration.split(',').map((s) => parseFloat(s) * (s.includes('ms') ? 1 : 1000)));
      return { head: ms(document.getElementById('head')), foot: ms(document.querySelector('.read-foot')) };
    });
    assert.ok(dur.head <= 150 && dur.foot <= 150, `bar transitions must be <=150ms (${JSON.stringify(dur)})`);

    // 1. Moving into top strip (y=32, over Library/Studio/Notes, not outermost 3px) wakes at once
    await page.mouse.move(960, 540);
    await hideByKey();
    await page.mouse.move(320, 32, { steps: 10 });
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));

    // 2. Pointer resting in top strip while turning page by key keeps bars hidden
    await hideByKey();
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), true, 'resting pointer in top strip must not wake bars on key turn');

    // 3. Moving into foot strip (y=1054) wakes at once
    await page.mouse.move(960, 540, { steps: 6 });
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), true);
    await page.mouse.move(500, 1054, { steps: 10 });
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));

    // 4. Press arriving while bar is still invisible only brings it (no nav, no page turn, no chapter jump)
    await page.mouse.move(960, 540);
    await hideByKey();
    const before = await page.evaluate(() => ({ hash: location.hash, sheet: AX.state.page.flow.sheetIndex }));
    const libBox = await page.locator('#places a[href="#library"]').boundingBox();
    await page.touchscreen.tap(libBox.x + libBox.width / 2, libBox.y + libBox.height / 2);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    assert.deepEqual(await page.evaluate(() => ({ hash: location.hash, sheet: AX.state.page.flow.sheetIndex })), before, 'unseen top-strip press only brings bars');

    await hideByKey();
    const beforeFoot = await page.evaluate(() => ({ hash: location.hash, sheet: AX.state.page.flow.sheetIndex }));
    await page.touchscreen.tap(1400, 1076); // over .read-thread
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    assert.deepEqual(await page.evaluate(() => ({ hash: location.hash, sheet: AX.state.page.flow.sheetIndex })), beforeFoot, 'unseen foot/thread press only brings bars');
  });

  await runner.check('Facing pages: middle press & touch tap toggle bars; selection, double-click, outer edges, and Esc/x close hold', async () => {
    await page.mouse.move(960, 540);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away'));

    // Middle press toggles on then off
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => document.body.classList.contains('book-away'));

    // Touch tap in middle toggles on then off
    await page.touchscreen.tap(960, 540);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    await page.touchscreen.tap(960, 540);
    await page.waitForFunction(() => document.body.classList.contains('book-away'));

    // Double-click on a real word selects it without toggling bars; clicking paper with word chosen only clears selection
    await page.waitForFunction(() => !document.querySelector('.leaf-stage.active'));
    const wordPt = await page.evaluate(() => {
      const w = document.createTreeWalker(document.querySelector('.book .column'), NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        if (!n.parentElement?.closest?.('.blk')) continue;
        const m = /[A-Za-z]{5,}/.exec(n.nodeValue || '');
        if (!m) continue;
        const range = document.createRange();
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        const r = range.getBoundingClientRect();
        if (r.width > 12 && r.height > 8 && r.left > 160 && r.right < 940 && r.top > 120 && r.bottom < 900) {
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        }
      }
      return null;
    });
    assert.ok(wordPt, 'visible word on left page must be found for double-click');
    await page.mouse.dblclick(wordPt.x, wordPt.y);
    await page.waitForSelector('.selbar:not([hidden])');
    await page.waitForTimeout(240);
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), true, 'double-click on a word keeps bars hidden');
    await page.mouse.click(960, 540);
    await page.waitForSelector('.selbar', { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), true, 'clearing chosen word does not toggle bars');

    // Outer edges turn pages forward and back
    const s0 = await page.evaluate(() => AX.state.page.flow.sheetIndex);
    await page.mouse.move(1880, 540, { steps: 6 });
    await page.mouse.click(1880, 540);
    await page.waitForFunction((n) => AX.state.page.flow.sheetIndex === n + 1 && !document.querySelector('.leaf-stage.active'), s0);
    await page.mouse.move(40, 540, { steps: 6 });
    await page.mouse.click(40, 540);
    await page.waitForFunction((n) => AX.state.page.flow.sheetIndex === n && !document.querySelector('.leaf-stage.active'), s0);

    // Closing Contents (Esc), Search (x), and Type (x) leaves bars visible until you read on
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), false, 'closing Contents by Esc leaves bars visible');

    await page.keyboard.press('f');
    await page.waitForSelector('.page-panel:not([hidden]) .ov-close');
    await moveAndClick(page, page.locator('.page-panel .ov-close'));
    await page.waitForSelector('.page-panel', { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), false, 'closing Search by x leaves bars visible');

    await page.keyboard.press('y');
    await page.waitForSelector('.type-line:not([hidden]) .ov-close');
    await moveAndClick(page, page.locator('.type-line .ov-close'));
    await page.waitForSelector('.type-line', { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.body.classList.contains('book-away')), false, 'closing Type by x leaves bars visible');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away'));
  });

  await runner.check('Facing pages (left bar, Mordant day 1280): left strip wakes softly <=240ms, resting pointer stays hidden, unseen press only peeks', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&nav=left&theme=mordant&light=day#reader/t-${WALDEN}-2`, { waitUntil: 'load' });
    await page.waitForSelector('.book.turned.spread');
    await page.mouse.move(640, 400);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);

    // Move into left strip (x=24) brings left rail at once
    await page.mouse.move(24, 400, { steps: 10 });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    const railMs = await page.evaluate(() => Math.max(...getComputedStyle(document.getElementById('head')).transitionDuration.split(',').map((s) => parseFloat(s) * (s.includes('ms') ? 1 : 1000))));
    assert.ok(railMs <= 240, `left rail peek transition must be <=240ms (${railMs})`);

    // Resting pointer in left strip while turning page by key hides left rail and keeps it hidden
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(() => !!document.documentElement.dataset.railPeek), false, 'resting pointer in left strip must not wake rail on key turn');

    // Unseen press in left strip only peeks rail and does not turn page back
    await page.mouse.move(640, 400, { steps: 6 });
    const sh = await page.evaluate(() => AX.state.page.flow.sheetIndex);
    await page.touchscreen.tap(24, 400);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    assert.equal(await page.evaluate(() => AX.state.page.flow.sheetIndex), sh, 'unseen left-strip press must not turn page');

    // Middle-page press toggles the foot and slim edge handle without covering the left page with the full bar
    await page.mouse.click(640, 400);
    await page.waitForFunction(() => document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);
    await page.mouse.click(640, 400);
    await page.waitForFunction(() => !document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);
    assert.equal(await page.evaluate(() => !document.getElementById('rail-edge').hidden), true, 'middle-page press wakes the slim left edge handle without peeking the full bar');
  });

  for (const mode of ['top', 'left']) {
    await runner.check(`Active place link goes to its front page and Back returns (${mode} bar)`, async () => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      const navQ = mode === 'left' ? '&nav=left' : '&nav=top';

      // 1. Studio chapter (after typing today) -> press Studio -> dashboard -> Back returns to chapter
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint${navQ}&theme=proof&light=night#studio/${MS}/01`, { waitUntil: 'load' });
      await page.waitForSelector('.writing-page .cm-content');
      await page.evaluate(() => AX.state.page.view.focus());
      await page.keyboard.type(' ');
      if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
        await page.mouse.move(16, 200, { steps: 6 });
        await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' && document.getElementById('head').getBoundingClientRect().left >= -1);
      }
      await moveAndClick(page, page.locator('#places a[href="#studio"]'));
      await page.waitForSelector('.page.studio-table');
      assert.ok(await page.evaluate(() => location.hash.endsWith('/home')), 'Studio press goes to dashboard');
      await moveAndClick(page, page.locator('#back'));
      await page.waitForSelector('.writing-page .cm-content');
      assert.ok(await page.evaluate(() => location.hash.endsWith('/01')), 'Back returns to Studio chapter');

      // 2. Notes note -> press Notes -> front of Notes (not bounced back to note) -> Back returns to note
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint${navQ}&theme=proof&light=night#human-memory`, { waitUntil: 'load' });
      await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/') || Boolean(document.querySelector('.fp-row')));
      if (!await page.evaluate(() => location.hash.startsWith('#human-memory/n/'))) {
        await moveAndClick(page, page.locator('.fp-row').first());
        await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/'));
      }
      const noteHash = await page.evaluate(() => location.hash);
      // A note the app opened by itself is a step only once you have done something there (#2103).
      await page.mouse.move(1100, 560); await page.mouse.wheel(0, 30); await page.waitForTimeout(60);
      await moveAndClick(page, page.locator('#places a[href="#human-memory"]'));
      await page.waitForFunction(() => location.hash === '#human-memory');
      await page.waitForSelector('.fp-row, .db-day');
      await page.waitForTimeout(250);
      assert.equal(await page.evaluate(() => location.hash), '#human-memory', 'Notes press stays at front of Notes');
      await moveAndClick(page, page.locator('#back'));
      await page.waitForFunction((h) => location.hash === h, noteHash);

      // 3. Library book page & Your reading -> press Library -> shelf -> Back returns
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint${navQ}&theme=proof&light=night#library/w-${WALDEN}/details`, { waitUntil: 'load' });
      await page.waitForSelector('.page.book-sheet');
      await moveAndClick(page, page.locator('#places a[href="#library"]'));
      await page.waitForSelector('.page.library .shelf');
      await moveAndClick(page, page.locator('#back'));
      await page.waitForSelector('.page.book-sheet');

      await page.goto(`${srv.baseUrl}/ui/index.html?nohint${navQ}&theme=proof&light=night#your-reading`, { waitUntil: 'load' });
      await page.waitForSelector('.page.yr-page');
      await moveAndClick(page, page.locator('#places a[href="#library"]'));
      await page.waitForSelector('.page.library .shelf');
      await moveAndClick(page, page.locator('#back'));
      await page.waitForSelector('.page.yr-page');
    });
  }

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
