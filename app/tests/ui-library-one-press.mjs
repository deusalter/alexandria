#!/usr/bin/env node
// Library one-press open, no take-down modal, quiet "About" link beside the title,
// Enter reads, E opens About, and Ctrl+click / right-click choose without opening.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lib1-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MOBY = 'moby-dick';
const errors = [];
let srv = null, browser = null;

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('one press opens the book where you stopped, with no takeDown modal and no distant Read button', async () => {
    // First read partway into Walden so there is a stopped place to resume.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#reader/t-${WALDEN}-2`, { waitUntil: 'load' });
    await page.waitForFunction((id) => AX.state.page?.id === id && AX.state.page?.flow?.place(), `t-${WALDEN}-2`);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 700);
    await page.waitForFunction(() => AX.state.page.flow.place().block != null);
    await page.waitForTimeout(300);
    const stopped = await page.evaluate(() => AX.state.page.flow.place());

    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf [role=option]');
    assert.equal(await page.locator('.lib-hand .primary').count(), 0, 'No Read/Continue button 1,700px away');
    assert.equal(await page.locator('.lib-down').count(), 0, 'No takeDown modal exists');

    // One single click on Walden opens it directly where you stopped.
    await page.locator(`#book-w-${WALDEN}`).click();
    await page.waitForFunction((s) => AX.state.page?.id === s.textId && AX.state.page?.flow?.place()?.block === s.block, stopped);
    assert.equal(await page.locator('.lib-down').count(), 0, 'Single click never opens takeDown');
  });

  await runner.check('pointing at a book shows its name and quiet About link, which opens the book page', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf [role=option]');

    // Point at Moby-Dick on the shelf without clicking.
    await page.locator(`#book-w-${MOBY}`).hover();
    await page.waitForFunction(() => /Moby/i.test(document.querySelector('.lib-title')?.textContent || ''));
    const about = page.locator('.lib-hand .lib-about');
    assert.equal((await about.textContent()).trim(), 'About');
    assert.equal(await about.getAttribute('href'), `#library/w-${MOBY}/details`);

    // Clicking About opens that book's page directly.
    const target = await about.boundingBox();
    const cross = await page.locator('#book-w-' + WALDEN).boundingBox();
    await page.mouse.move(cross.x + cross.width / 2, cross.y + cross.height / 2);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 24 });
    assert.equal(await about.getAttribute('href'), '#library/w-' + MOBY + '/details');
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction((id) => location.hash === `#library/w-${id}/details`, MOBY);
    await page.waitForSelector('.page.book-sheet .bs-title');
  });

  await runner.check('Ctrl+click and right-click choose a book without opening it; Enter reads and E opens About', async () => {
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf [role=option]');

    // Ctrl+click chooses Walden without leaving Library.
    await page.locator(`#book-w-${WALDEN}`).click({ modifiers: ['Control'] });
    await page.waitForSelector(`#book-w-${WALDEN}[aria-selected=true]`);
    assert.ok((await page.evaluate(() => location.hash)).startsWith('#library'), 'Ctrl+click must not open the book');

    // Right-click chooses Moby-Dick without opening it and opens a quiet menu with About.
    await page.locator(`#book-w-${MOBY}`).click({ button: 'right' });
    await page.waitForSelector(`#book-w-${MOBY}[aria-selected=true]`);
    await page.waitForSelector('.menu-list[role="menu"]');
    const items = await page.locator('.menu-list [role="menuitem"]').allTextContents();
    assert.ok(items.some((s) => s.trim() === 'About'), `Right-click menu should offer About: ${JSON.stringify(items)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.menu-list', { state: 'hidden' });
    assert.ok((await page.evaluate(() => location.hash)).startsWith('#library'), 'Right-click + Escape stays in Library');

    // Keyboard E opens About for the chosen book.
    await page.locator('.shelf').focus();
    await page.keyboard.press('e');
    await page.waitForFunction((id) => location.hash === `#library/w-${id}/details`, MOBY);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.page.library .shelf [role=option]');

    // Keyboard Enter reads the chosen book directly on the first press.
    await page.locator('.shelf').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction((id) => location.hash.startsWith(`#reader/t-${id}`), MOBY);
  });

  await runner.check('Enter opens the preview, and arrows take over from a resting pointer', async () => {
    await page.goto(srv.baseUrl + '/ui/index.html?nohint&theme=mordant#library');
    await page.locator('#book-w-' + WALDEN).click({ modifiers: ['Control'] });
    const moby = page.locator('#book-w-' + MOBY);
    await moby.hover();
    await page.waitForSelector('.lib-about[href="#library/w-' + MOBY + '/details"]');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.lib-about')?.hash === '#library/' + document.querySelector('.shelf [aria-selected=true]').id.slice(5) + '/details');
    await page.locator('#book-w-' + WALDEN).click({ modifiers: ['Control'] });
    await moby.hover();
    await page.waitForSelector('.lib-about[href="#library/w-' + MOBY + '/details"]');
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => location.hash.startsWith('#reader/t-' + id), MOBY);
  });

  await runner.check('works in Mordant day and Legenda night as well', async () => {
    for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night']]) {
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${light}#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf [role=option]');
      assert.equal(await page.locator('.lib-hand .primary').count(), 0, `${theme}: no distant Read button`);
      assert.equal((await page.locator('.lib-hand .lib-about').textContent()).trim(), 'About', `${theme}: About link present`);
      await page.locator(`#book-w-${WALDEN}`).click();
      await page.waitForFunction((id) => location.hash.startsWith(`#reader/t-${id}`), WALDEN);
    }
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
