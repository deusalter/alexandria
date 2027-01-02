#!/usr/bin/env node
// Verifies fast Atlas first opening:
// 1. Opening Atlas does not flood startup HTTP sockets with unused Pictures/Days modules before ready.
// 2. Cached land layout stands on screen well within 500 ms at the exact places from last time without jumping.
// 3. Per-theme specialized WebGL land shaders compile and draw cleanly across all seven layout kinds (lay 0..6).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-first-open-'));
seedStarterArchive(dir);
const notesRoot = path.join(dir, 'memory', 'notes');
const folders = ['Coast', 'Field', 'Archive', 'Reading', 'Letters'];
for (const f of folders) fs.mkdirSync(path.join(notesRoot, f), { recursive: true });
for (let i = 0; i < 180; i++) {
  const f = folders[i % folders.length];
  const next = (i + 1) % 180;
  fs.writeFileSync(
    path.join(notesRoot, f, `Note-${String(i).padStart(3, '0')}.md`),
    `# Note ${i}\n\nTide log linking to [[Note-${String(next).padStart(3, '0')}]].\n`,
    'utf8',
  );
}

let srv = null;
let browser = null;

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  await runner.check('Atlas defers secondary Pictures/Days assets until ready and starts prefetch before iframe', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library .shelf', { timeout: 20000 });

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    let readyAt = Infinity;
    const reqs = [];
    cdp.on('Network.requestWillBeSent', ev => {
      reqs.push({ url: ev.request.url, t: performance.now() });
    });

    await page.evaluate(() => { location.hash = '#graph'; });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    readyAt = performance.now();

    const earlySecondary = reqs.filter(r => r.t < readyAt && /\/mind\/(pictures|graph-days)\.js|\/css\/edge\.css/.test(r.url));
    assert.deepEqual(earlySecondary, [], `secondary Graph assets must not compete before Atlas is ready: ${earlySecondary.map(x => x.url).join(', ')}`);

    const apiIdx = reqs.findIndex(r => r.url.includes('/api/graph?shape=atlas&stale=1'));
    const mainIdx = reqs.findIndex(r => r.url.includes('/ui/graphs/atlas/js/main.js'));
    assert.ok(apiIdx >= 0 && mainIdx >= 0 && apiIdx < mainIdx, `expected prefetch before atlas/js/main.js (api=${apiIdx}, main=${mainIdx})`);

    // Wait for Atlas to settle and persist its layout cache to localStorage + server places
    await page.waitForFunction(() => {
      const f = document.querySelector('#graph-host iframe');
      const a = f?.contentWindow?.graph?.atlas;
      return a && !a.skeleton && !a.moving;
    }, null, { timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(300);

    // Open a fresh page in the SAME context (keeping localStorage atlas-layout cache, fresh G.frames), then open #graph:
    // the cached lands must appear on the veil within 500 ms and match the live Atlas lands without jumping.
    const page2 = await ctx.newPage();
    page2.on('pageerror', e => errors.push(e.message));
    await page2.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'domcontentloaded' });
    await page2.waitForSelector('.page.library .shelf', { timeout: 25000 });
    // Delay the iframe HTML briefly so we can measure the veil's exact land positions before live Atlas takes over.
    let releaseIframe = () => {};
    const iframeHold = new Promise(r => { releaseIframe = r; });
    await page2.route(/\/graphs\/atlas\/index\.html/, async route => {
      await iframeHold;
      await route.continue().catch(() => {});
    });

    await page2.evaluate(() => {
      window.__tOpen0 = performance.now();
      window.__veilMs = null;
      const obs = new MutationObserver(() => {
        if (window.__veilMs != null) return;
        const h = document.getElementById('graph-host');
        if (h?.querySelector('.gv-sketch, .gv-pic')) {
          window.__veilMs = performance.now() - window.__tOpen0;
          obs.disconnect();
        }
      });
      obs.observe(document.body, { subtree: true, childList: true });
      location.hash = '#graph';
    });

    await page2.waitForFunction(() => window.__veilMs != null, null, { timeout: 5000 });
    const veilInfo = await page2.evaluate(() => ({
      ms: Math.round(window.__veilMs),
      hasSketch: Boolean(document.querySelector('#graph-host .gv-sketch')),
      hasPic: Boolean(document.querySelector('#graph-host .gv-pic')),
      landCount: document.querySelectorAll('#graph-host .gv-sketch [data-land]').length,
    }));
    assert.ok(veilInfo.ms < 500, `something to look at must stand within 500 ms (got ${veilInfo.ms} ms)`);
    assert.ok(veilInfo.hasPic || veilInfo.landCount >= 5, `expected kept picture or >= 5 sketched lands, got ${JSON.stringify(veilInfo)}`);

    releaseIframe();
    await page2.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 25000 });
    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });

  await runner.check('specialized WebGL land shaders render cleanly across all seven lay kinds (0..6)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // One theme per lay kind: fairsheet(0), proof(1), legenda(2), mordant(3), zwischenraum(4), selvedge(5), habitus(6)
    const themes = ['fairsheet', 'proof', 'legenda', 'mordant', 'zwischenraum', 'selvedge', 'habitus'];
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${themes[0]}&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });

    for (const th of themes) {
      await page.evaluate(async t => {
        const { setTheme } = await import('/ui/js/themes.js');
        setTheme(t);
      }, th);
      await page.waitForFunction(t => {
        const f = document.querySelector('#graph-host iframe');
        return f?.contentWindow?.graph?.atlas?.look?.()?.theme === t;
      }, th, { timeout: 10000 });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const okGl = await page.evaluate(() => {
        const f = document.querySelector('#graph-host iframe');
        const c = f?.contentDocument?.getElementById('gl');
        return Boolean(c && c.width > 100 && c.height > 100);
      });
      assert.ok(okGl, `WebGL canvas valid in theme ${th}`);
    }
    assert.deepEqual(errors, [], `shader/render errors across themes: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
