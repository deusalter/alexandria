#!/usr/bin/env node
// The pixel graph on a computer where each picture takes long to draw: what is still to be worked out as it opens is not
// handed out in crumbs, one for each picture, so the titles stand after a few of them and not after a hundred.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-slowly-')), errors = [];
let srv, browser;
try {
  execFileSync(process.execPath, ['scripts/seed.mjs', '--books', '500', '--archive', dir], { cwd: path.resolve(import.meta.dirname, '..'), stdio: 'ignore' });
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  // Every picture takes 100 ms more, as if it were drawn so slowly.
  await page.addInitScript(() => { window.__pictures = 0; const plain = window.requestAnimationFrame; window.requestAnimationFrame = (fn) => plain.call(window, (t) => { fn(t); window.__pictures++; for (const end = performance.now() + 100; performance.now() < end;); }); });
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1`);
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 3, null, { timeout: patient(60000) });
  const pictures = await page.evaluate(() => window.__pictures);
  await runner.check('the titles stand after a few pictures', async () => { if (pictures > 20) throw new Error(`only after ${pictures}`); });
  await runner.check('no errors in the page', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
