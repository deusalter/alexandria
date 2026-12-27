#!/usr/bin/env node
// The box the desktop's questions are drawn in (js/ask-box.js), as a page: what desktop-questions cannot see of it.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.mjs';
import { authenticateContext, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ask-box-'));
const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token };
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 960, height: 640 }, reducedMotion: 'reduce' });
await authenticateContext(context, srv);
// Listens before the page's own scripts do, and keeps each key press to ask later whether the page spent it.
await context.addInitScript(() => addEventListener('keydown', (e) => (window.pressed ||= []).push(e), true));
const page = await context.newPage();
page.setDefaultTimeout(15000);

try {
  await runner.check('question box: a long name is wrapped within it, and F1 is not heard behind it', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#library`);
    await page.waitForSelector('#main *');
    await page.evaluate(async () => (await import('/ui/js/ask-box.js')).askBox({ id: 1, title: 'Could not open file', message: 'a-very-long-name-of-a-file-'.repeat(8).replaceAll('-', '_') + '.epub', buttons: ['OK'], defaultId: 0, cancelId: 0 }, { shown() {}, answer() {} }));
    await page.waitForSelector('dialog.qbox[open]');
    assert.ok(await page.evaluate(() => { const d = document.querySelector('dialog.qbox'); return d.scrollWidth <= d.clientWidth; }), 'it scrolls sideways');
    const at = await page.evaluate(() => location.hash);
    await page.keyboard.press('F1');
    await page.waitForTimeout(600); // the guide would have been opened by now
    assert.equal(await page.evaluate(() => location.hash), at);
    assert.equal(await page.locator('dialog.qbox[open]').count(), 1);
  });
  await runner.check('question box: no key is heard behind it, and the app\'s own keys are spent', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint&keys#library`);
    await page.waitForSelector('#main *');
    const at = await page.evaluate(() => location.hash);
    await page.evaluate(async () => {
      (await import('/ui/js/ask-box.js')).askBox({ id: 2, message: 'Keep it?', buttons: ['Keep', 'Leave'], defaultId: 0, cancelId: 1 }, { shown() {}, answer(i) { window.answered = i; } });
      window.heard = []; window.pressed = [];
      for (const where of [window, document]) where.addEventListener('keydown', (e) => window.heard.push(e.key), true);
    });
    await page.waitForSelector('dialog.qbox[open]');
    for (const key of ['/', '4', 'Control+k', 'Control+f', 'Alt+c', 'Alt+ArrowLeft', 'F1', 'Control+c', 'Control+q']) await page.keyboard.press(key);
    const spent = await page.evaluate(() => window.pressed.filter((e) => !/^(Control|Alt)$/.test(e.key)).map((e) => [e.key, e.defaultPrevented]));
    assert.deepEqual(spent, [['/', false], ['4', false], ['k', true], ['f', true], ['c', true], ['ArrowLeft', true], ['F1', true], ['c', false], ['q', false]]);
    const lit = () => page.evaluate(() => document.activeElement.textContent);
    assert.equal(await lit(), 'Keep');
    await page.keyboard.press('ArrowRight');
    assert.equal(await lit(), 'Leave');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await lit(), 'Keep', 'Tab no longer walks the buttons');
    await page.keyboard.press('Tab');
    assert.equal(await lit(), 'Leave');
    assert.deepEqual(await page.evaluate(() => [window.heard, location.hash]), [[], at]);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.qbox', { state: 'detached' });
    assert.equal(await page.evaluate(() => window.answered), 1);
    await page.keyboard.press('x');
    assert.ok(await page.evaluate(() => window.heard.includes('x')), 'keys are still held after the answer');
  });
} finally {
  await browser.close();
  await raw.close();
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
