#!/usr/bin/env node
// Startup boot overlap and style-recalc guards:
// 1. startServer finishes sync-monitor init alongside warmStart before listening.
// 2. textZoom() caches root font-size across theme/class/scale/head mutations and updates on fontSize/resize.
// 3. Deferring the initial synchronous drawRailFace() while data-first is up still paints #rail-face cleanly.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-boot-overlap-'));
let srv = null;
let browser = null;

try {
  await generateSyntheticArchive({
    archiveDir: archive,
    books: 2,
    chapters: 2,
    notes: 8,
    manuscripts: 1,
    memories: 2,
    seed: 19,
    force: true,
  });

  srv = await startRealServer({ archiveDir: archive, keepArchive: true });

  await runner.check('startServer completes parallel sync-monitor init before returning', async () => {
    const cacheDir = path.join(archive, '.alexandria');
    assert.ok(fs.existsSync(cacheDir), '.alexandria directory exists at listen time');
    assert.ok(
      fs.existsSync(path.join(cacheDir, '.gitignore')) || fs.existsSync(path.join(cacheDir, '.stignore')),
      'cache sync protection files are written before listen'
    );
    const status = await fetch(`${srv.baseUrl}/api/sync/status`, { headers: srv.headers }).then((r) => r.json());
    assert.ok(status && typeof status === 'object', '/api/sync/status answers cleanly');
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nav=left&fresh=1#library`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(
    () => !document.documentElement.hasAttribute('data-first') && document.querySelectorAll('.page.library .shelf [role=option]').length > 0,
    null,
    { timeout: 15000 }
  );

  await runner.check('left rail face draws cleanly after data-first lifts', async () => {
    await page.waitForFunction(() => Boolean(document.querySelector('#rail-face')?.childNodes.length), null, {
      timeout: 8000,
    });
    const hasFace = await page.evaluate(() => Boolean(document.querySelector('#rail-face')?.childNodes.length));
    assert.equal(hasFace, true, 'expected #rail-face to be drawn on open left rail');
  });

  await runner.check('textZoom caches root font-size across theme and scale mutations and updates on font-size or resize', async () => {
    const res = await page.evaluate(async () => {
      const { textZoom } = await import('/ui/js/scale.js');
      const initial = textZoom();
      let rootReads = 0;
      const orig = window.getComputedStyle;
      window.getComputedStyle = function (el, pseudo) {
        if (el === document.documentElement) rootReads++;
        return orig.call(this, el, pseudo);
      };
      try {
        const html = document.documentElement;
        const prevLight = html.dataset.light;
        const prevScale = html.style.getPropertyValue('--ax-scale');
        const hadLow = html.classList.contains('low-window');
        html.dataset.light = prevLight === 'night' ? 'day' : 'night';
        html.classList.toggle('low-window', !hadLow);
        html.style.setProperty('--ax-scale', '1.1');
        const meta = document.createElement('meta');
        document.head.append(meta);
        await new Promise((r) => setTimeout(r, 0));
        rootReads = 0;
        const afterMutations = textZoom();
        const readsAfterMutations = rootReads;
        meta.remove();
        html.dataset.light = prevLight;
        html.classList.toggle('low-window', hadLow);
        if (prevScale) html.style.setProperty('--ax-scale', prevScale);
        else html.style.removeProperty('--ax-scale');

        html.style.fontSize = '32px';
        const zoomed = textZoom();
        html.style.fontSize = '';
        window.dispatchEvent(new Event('resize'));
        const restored = textZoom();
        return { initial, afterMutations, readsAfterMutations, zoomed, restored };
      } finally {
        window.getComputedStyle = orig;
      }
    });
    assert.equal(res.afterMutations, res.initial, 'textZoom must keep cached value across unrelated mutations');
    assert.equal(res.readsAfterMutations, 0, `textZoom forced ${res.readsAfterMutations} getComputedStyle reads`);
    assert.equal(res.zoomed, 2, 'textZoom must immediately reflect root fontSize changes');
    assert.equal(res.restored, 1, 'textZoom must immediately restore after clearing root fontSize and resize');
  });

  assert.deepEqual(pageErrors, []);
  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(archive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
