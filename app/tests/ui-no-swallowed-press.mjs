#!/usr/bin/env node
// No press is ever swallowed on the bar, the foot, or the way back — even while hidden
// during reading/writing or while coming back into sight. Pressing the paper still only wakes the page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-press-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

async function tapCenter(page, locator) {
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'target must have a hit box');
  // Touch tap lands without a prior pointermove wake, exercising .away and .waking directly.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function clickCenter(page, locator) {
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, 'target must have a hit box');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

try {
  seedStarterArchive(dir);
  await filled.files(dir, app);
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', hasTouch: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Studio: first press on the bar, the foot, and the way back works while hidden and while waking', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=top&fresh&nohint&theme=proof&light=night#studio/${MS}/01`, { waitUntil: 'load' });
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForFunction(() => Boolean(AX.state.page?.view));

    // Type to make Studio hide chrome (.desk-host.away + body.writing)
    const hideWhileWriting = async () => {
      await page.evaluate(() => { const v = AX.state.page.view; v.focus(); });
      await page.keyboard.type(' ');
      await page.waitForSelector('.desk-host.away');
    };

    // 1. First tap on foot Contents while .away opens Contents immediately.
    await hideWhileWriting();
    await tapCenter(page, page.locator('.desk-host .read-foot button', { hasText: 'Contents' }));
    await page.waitForSelector('.desk-panel:not([hidden])');
    // Jump to chapter 5 so .way-back ("Back to Chapter 1") appears in the foot.
    await page.locator('#desk-list .pp-row', { hasText: 'Spring' }).click();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.desk-panel', { state: 'hidden' });
    await page.waitForSelector('.desk-host .way-back');

    // 2. First tap on .way-back in the foot while .away jumps back immediately.
    await hideWhileWriting();
    await tapCenter(page, page.locator('.desk-host .way-back'));
    await page.waitForFunction(() => location.hash.endsWith('/01'));

    // 3. Tap the paper to enter .waking (coming back into sight), then press foot Contents immediately during .waking.
    await hideWhileWriting();
    await page.touchscreen.tap(90, 320); // paper/margin outside text -> wakes page, enters .waking
    await page.waitForSelector('.desk-host.waking');
    assert.equal(await page.locator('.desk-panel:not([hidden])').count(), 0, 'pressing paper alone only wakes the page');
    await tapCenter(page, page.locator('.desk-host .read-foot button', { hasText: 'Contents' }));
    await page.waitForSelector('.desk-panel:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.desk-panel', { state: 'hidden' });

    // 4. First tap on the top bar while .away navigates immediately.
    await hideWhileWriting();
    await tapCenter(page, page.locator('#places a[href="#library"]'));
    await page.waitForSelector('.page.library');
  });

  await runner.check('Reader: invisible bars in Pages never catch blind clicks; waking bars, keys/focus, and faded Scrolled foot answer on the first press', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=top&nohint&theme=proof&light=night#reader/t-${WALDEN}-2`, { waitUntil: 'load' });
    await page.waitForFunction((id) => AX.state.page?.id === id && AX.state.page?.flow?.place(), `t-${WALDEN}-2`);

    // Scrolled mode: when the foot fades during reading (.away, still visible), first press on Contents, .way-back, and bar works immediately.
    if (await page.evaluate(() => AX.state.page?.flow?.type?.turned)) {
      await page.keyboard.press('p');
      await page.waitForFunction(() => AX.state.page?.flow?.type?.turned === false);
    }
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.reading-host.away');
    await tapCenter(page, page.locator('.read-foot button', { hasText: 'Contents' }));
    await page.waitForSelector('.page-panel:not([hidden])');
    await page.locator('.page-panel .pp-row.chapter').nth(5).click();
    await page.waitForFunction((prev) => AX.state.page?.id !== prev, `t-${WALDEN}-2`);
    await page.waitForSelector('.read-foot .way-back');
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.reading-host.away');
    await tapCenter(page, page.locator('.read-foot .way-back'));
    await page.waitForFunction((id) => AX.state.page?.id === id, `t-${WALDEN}-2`);

    await page.keyboard.press('p'); // Facing Pages mode
    await page.waitForFunction(() => AX.state.page?.flow?.type?.turned === true);

    const hideBookBars = async () => {
      await page.mouse.move(640, 400);
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.body.classList.contains('book-away'));
    };

    // 1. Clicking or tapping where invisible Library (#head), Contents (.read-foot), or .read-thread (bottom 12 px) sit
    // while book-away must NOT fire invisible controls; the press that wakes the bars does nothing else.
    await hideBookBars();
    await clickCenter(page, page.locator('#places a[href="#library"]'));
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => location.hash.startsWith('#reader/')), true, 'invisible top bar must not navigate out of Reader');
    await hideBookBars();
    await clickCenter(page, page.locator('.read-foot button', { hasText: 'Contents' }));
    await page.waitForTimeout(120);
    assert.equal(await page.locator('.page-panel:not([hidden])').count(), 0, 'invisible foot bar must not open Contents');

    // Bottom 12 px mouse click while book-away: wakes bars without moving invisible .read-thread.
    await hideBookBars();
    const idBeforeBottom = await page.evaluate(() => AX.state.page?.id);
    await page.mouse.click(640, 796);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => AX.state.page?.id), idBeforeBottom, 'mouse click in bottom 12 px while hidden must not jump via .read-thread');

    // Bottom 12 px touch tap while book-away: wakes bars without moving invisible .read-thread.
    await hideBookBars();
    await page.touchscreen.tap(640, 796);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => AX.state.page?.id), idBeforeBottom, 'touch tap in bottom 12 px while hidden must not jump via .read-thread');

    // 2. Pressing on the paper wakes bars without turning the page; first press while waking opens Contents immediately.
    await hideBookBars();
    const spotBefore = await page.evaluate(() => AX.state.page.flow.place().block);
    await page.mouse.click(640, 400);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    assert.equal(await page.evaluate(() => AX.state.page.flow.place().block), spotBefore, 'paper press wakes bars without turning page');
    await clickCenter(page, page.locator('.read-foot button', { hasText: 'Contents' }));
    await page.waitForSelector('.page-panel:not([hidden])');
    // Jump via Contents to chapter 6 so .way-back appears in the foot.
    await page.locator('.page-panel .pp-row.chapter').nth(5).click();
    await page.waitForFunction((prev) => AX.state.page?.id !== prev, `t-${WALDEN}-2`);
    await page.waitForSelector('.read-foot .way-back');

    // 3. Keyboard focus (focusin) and Tab/Escape wake hidden bars, and first press on .way-back works immediately.
    await hideBookBars();
    await page.evaluate(() => document.querySelector('.read-foot .way-back')?.focus());
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    await clickCenter(page, page.locator('.read-foot .way-back'));
    await page.waitForFunction((id) => AX.state.page?.id === id, `t-${WALDEN}-2`);

    // 4. Tab wakes hidden bars, and first press on top bar navigates immediately.
    await hideBookBars();
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    await clickCenter(page, page.locator('#places a[href="#library"]'));
    await page.waitForSelector('.page.library');
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
