#!/usr/bin/env node
// Planet graph route projection, picking, sheet morph, renderer budgets, and smooth motion:
// verifies flat typed-array route projection draws routes, preserves hover/picking and agent expeditions,
// checks hardware vs software WebGL geometry/texel budgets without drawing full geometry on software runners,
// and verifies post-rest glide and reduced-motion snapping.
import {
  startRealServer,
  launchBrowser,
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
} from './ui-harness.mjs';
import { rendererBudget } from '../ui/graphs/planet/js/gl.js';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

await runner.check('rendererBudget picks full geometry/texels for hardware GPUs and trimmed budgets for software WebGL', () => {
  for (const name of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11)', 'Apple M3 Pro', 'Intel(R) Iris(R) Xe Graphics']) {
    const b = rendererBudget(name);
    ok(!b.isSoftware, `misclassified hardware GPU: ${name}`);
    ok(6 * b.globeM * b.globeM * 2 === 307200, `hardware globe tris changed: ${6 * b.globeM * b.globeM * 2}`);
    ok(b.patchM * b.patchM * 2 === 180000, `hardware patch tris changed: ${b.patchM * b.patchM * 2}`);
    ok(b.resF === 384 && b.resC === 1536, `hardware splat texels changed: F=${b.resF} C=${b.resC}`);
    ok(b.dprCap === 2, `hardware dprCap changed: ${b.dprCap}`);
  }
  for (const name of [
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'Microsoft Basic Render Driver',
  ]) {
    const b = rendererBudget(name);
    ok(b.isSoftware, `missed software renderer: ${name}`);
    ok(6 * b.globeM * b.globeM * 2 === 27648, `software globe tris unexpected: ${6 * b.globeM * b.globeM * 2}`);
    ok(b.patchM * b.patchM * 2 === 12800, `software patch tris unexpected: ${b.patchM * b.patchM * 2}`);
    ok(b.resF === 256 && b.resC === 512, `software splat texels unexpected: F=${b.resF} C=${b.resC}`);
    ok(b.dprCap === 1, `software dprCap should be 1, got ${b.dprCap}`);
  }
});

const [srv, browser] = await Promise.all([startRealServer(), launchBrowser()]);
const pageErrors = [];

try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'soundings.epub');
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'datums.epub');

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(() => {
    window.__graphReady = false;
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'graph.ready') window.__graphReady = true;
    });
  });

  const arrive = async () => {
    await page.goto(`${srv.baseUrl}/ui/graphs/planet/index.html?embed=1&hosted=1&hud=1&calm=0.2`, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await page.waitForFunction(() => window.__graphReady === true, null, { timeout: 45000 });
  };
  await runner.check('Planet boots, draws routes and labels, and stays smooth while dragging and zooming', async () => {
    await arrive();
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
    await page.waitForFunction(() => (document.querySelector('#hud')?.textContent || '').includes('segments'), null, { timeout: 10000 });

    const stats = await page.evaluate(() => ({
      hud: document.querySelector('#hud')?.textContent || '',
      labels: document.querySelectorAll('#labels > *').length,
      routes: window.__planet?.W?.routes?.length || 0,
      lineCount: window.__planet?.R?.lines?.n || 0,
    }));

    const segMatch = /(\d+)\s+segments/.exec(stats.hud);
    const segments = segMatch ? Number(segMatch[1]) : 0;
    ok(segMatch !== null, `HUD missing segment count: ${stats.hud}`);
    ok(segments > 0, `expected non-zero route segments in HUD (routes=${stats.routes}, lines=${stats.lineCount}): ${stats.hud}`);
    ok(stats.labels > 0, `expected visible labels on Planet, hud=${stats.hud}`);
  });

  await runner.check('Planet sheet projection (morph) and agent expedition ink render without errors', async () => {
    await arrive(); // seen from where you first see it: how far the check before turned it depends on the computer, and the route can lie out of sight
    const firstRouteLeg = await page.evaluate(() => (window.__planet?.W?.routes?.length > 0 ? 0 : -1));
    ok(firstRouteLeg === 0, 'expected at least one route on Planet to ink an expedition');
    const reply = await page.evaluate((leg) => new Promise((resolve) => {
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
          { agent: 'claude', verb: 'plate', params: { as: 'portolan', over: 0.1 }, reason: 'Check portolan plate.' },
          { agent: 'claude', verb: 'project', params: { as: 'sheet', over: 0.1 }, reason: 'Check sheet projection.' },
          { agent: 'claude', verb: 'ink', params: { legs: [leg], title: 'Soundings Survey', over: 0.1 }, reason: 'Check expedition ink.' },
        ],
      }, '*');
      setTimeout(() => resolve({ timeout: true }), 30000);
    }), firstRouteLeg);
    ok(!reply.timeout, 'Planet did not answer graph.direct');
    ok(reply.ok === true && reply.applied === 3, `Expected all 3 directives applied, got ${JSON.stringify(reply)}`);
    await page.waitForFunction(() => {
      const p = window.__planet;
      return Boolean(p && p.S.wantSheet && p.S.morph > 0.1 && p.S.portolanInk && p.AG.G.arr.inks.length >= 1 && p.R.lines.n > 0);
    }, null, { timeout: 15000 });
    const box = await page.locator('canvas').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    for (let i = 0; i < 8; i++) await page.mouse.move(cx + i * 10, cy);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const active = await page.evaluate(() => {
      const { S, AG, R } = window.__planet;
      return {
        wantSheet: S.wantSheet,
        morph: S.morph,
        portolanInk: S.portolanInk,
        inks: AG.G.arr.inks.length,
        lines: R.lines.n,
      };
    });
    ok(active.wantSheet && active.morph > 0.1, `Expected active sheet morph, got ${JSON.stringify(active)}`);
    ok(active.portolanInk && active.inks >= 1 && active.lines > 0, `Expected active expedition ink and drawn segments, got ${JSON.stringify(active)}`);
  });

  await runner.check('Planet live geometry matches its renderer budget, glides after rest, and snaps under reduced motion', async () => {
    const geom = await page.evaluate(() => {
      const { R, S } = window.__planet;
      const gl = R.gl;
      const names = [String(gl.getParameter(gl.RENDERER) || '')];
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) names.push(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || ''));
      return {
        rendererName: names.join(' '),
        isSoftware: !!R.isSoftware,
        globeTris: R.globe.n / 3,
        patchTris: R.patch.n / 3,
        resF: R.F.size,
        resC: R.C.size,
        dpr: S.dpr,
      };
    });
    const expected = rendererBudget(geom.rendererName);
    ok(geom.isSoftware === expected.isSoftware, `isSoftware mismatch for "${geom.rendererName}": live=${geom.isSoftware}, budget=${expected.isSoftware}`);
    ok(geom.globeTris === 6 * expected.globeM * expected.globeM * 2, `globe tris mismatch: live=${geom.globeTris}, expected=${6 * expected.globeM * expected.globeM * 2}`);
    ok(geom.patchTris === expected.patchM * expected.patchM * 2, `patch tris mismatch: live=${geom.patchTris}, expected=${expected.patchM * expected.patchM * 2}`);
    ok(geom.resF === expected.resF, `face/furlong texture size mismatch: live=${geom.resF}, expected=${expected.resF}`);
    ok(geom.resC === expected.resC, `chain texture size mismatch: live=${geom.resC}, expected=${expected.resC}`);
    ok(geom.dpr <= expected.dprCap, `dpr exceeded dprCap: live=${geom.dpr}, cap=${expected.dprCap}`);
    if (expected.isSoftware) {
      ok(geom.dpr > 0 && geom.dpr <= 1, `software GL should cap dpr to 1, got ${geom.dpr}`); // less while the globe still turns: ui/graphs/pace.js
    }

    // Reuse this already-open non-reduced page: let it rest, then verify the first post-rest zoom frame glides.
    await page.evaluate(() => window.graph.revert());
    await page.waitForFunction(() => Boolean(window.graph?.resting?.()), null, { timeout: 60000 });
    await page.waitForTimeout(600);
    const rem = await page.evaluate(
      () =>
        new Promise((resolve) => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
          requestAnimationFrame(() => {
            resolve(Math.abs(window.__planet.S.tLogD - window.__planet.S.logD));
          });
        })
    );
    ok(rem > 0.35, `first frame after rest jumped instead of gliding (remaining logD: ${rem.toFixed(4)})`);

    // One compact 320x240 page for reduced-motion snapping so software runners stay quick.
    const rCtx = await browser.newContext({ viewport: { width: 320, height: 240 }, reducedMotion: 'reduce' });
    await authenticateContext(rCtx, srv);
    const rPage = await rCtx.newPage();
    rPage.on('pageerror', (e) => pageErrors.push(e.message));
    await rPage.addInitScript(() => {
      window.__graphReady = false;
      window.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'graph.ready') window.__graphReady = true;
      });
    });
    await rPage.goto(`${srv.baseUrl}/ui/graphs/planet/index.html?embed=1&hosted=1&calm=0.2`, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await rPage.waitForFunction(() => window.__graphReady === true, null, { timeout: 45000 });
    await rPage.keyboard.press('+');
    await rPage.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const settled = await rPage.evaluate(() => {
      const { S, C } = window.__planet;
      return {
        fly: S.fly,
        logDiff: Math.abs(S.tLogD - S.logD),
        rTDiff: Math.abs(C.groundR(C.T) - C.rT),
      };
    });
    ok(settled.fly === null, 'reduced-motion flight did not snap');
    ok(settled.logDiff < 1e-4, `reduced-motion zoom did not snap: ${settled.logDiff}`);
    ok(settled.rTDiff < 1e-4, `reduced-motion ground height did not snap: ${settled.rTDiff}`);
    await rCtx.close();
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
  await ctx.close();
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
