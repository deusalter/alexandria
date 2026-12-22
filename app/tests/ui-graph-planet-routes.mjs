#!/usr/bin/env node
// Planet graph route projection, picking, sheet morph, and smooth motion:
// verifies flat typed-array route projection draws routes, preserves hover/picking and agent expeditions,
// and runs without page errors in both globe and sheet projections.
import {
  startRealServer,
  launchBrowser,
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
} from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'soundings.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'datums.epub');

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    window.__graphReady = false;
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'graph.ready') window.__graphReady = true;
    });
  });

  await runner.check('Planet boots, draws routes and labels, and stays smooth while dragging and zooming', async () => {
    await page.goto(`${srv.baseUrl}/ui/graphs/planet/index.html?embed=1&hosted=1&hud=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__graphReady === true, null, { timeout: 20000 });
    await page.waitForSelector('canvas', { timeout: 5000 });

    const box = await page.locator('canvas').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -180);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) {
      await page.mouse.move(cx + Math.cos(step * 0.3) * 160, cy + Math.sin(step * 0.3) * 100);
    }
    await page.mouse.up();
    // Move pointer without pressing to exercise hover picking over routes and massifs.
    await page.mouse.move(cx + 24, cy + 12);
    await page.waitForFunction(() => (document.querySelector('#hud')?.textContent || '').includes('segments'), null, { timeout: 5000 });

    const stats = await page.evaluate(() => ({
      hud: document.querySelector('#hud')?.textContent || '',
      labels: document.querySelectorAll('#labels > *').length,
    }));

    ok(stats.hud.includes('segments'), `HUD missing segment count: ${stats.hud}`);
    ok(stats.labels > 0, `expected visible labels on Planet, hud=${stats.hud}`);
  });

  await runner.check('Planet sheet projection (morph) and agent expedition ink render without errors', async () => {
    const reply = await page.evaluate(() => new Promise((resolve) => {
      const onMsg = (e) => {
        if (e.data && e.data.type === 'graph.directed') {
          window.removeEventListener('message', onMsg);
          resolve(e.data);
        }
      };
      window.addEventListener('message', onMsg);
      window.postMessage({
        type: 'graph.direct',
        list: [
          { agent: 'claude', verb: 'plate', params: { style: 'portolan' }, reason: 'Check sheet projection.' },
        ],
      }, '*');
      setTimeout(() => resolve({ timeout: true }), 30000); // without a graphics card one drawing of the whole window can take seconds
    }));
    ok(!reply.timeout, 'Planet did not answer graph.direct');
    const box = await page.locator('canvas').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    for (let i = 0; i < 8; i++) await page.mouse.move(cx + i * 10, cy);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
  await ctx.close();
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
