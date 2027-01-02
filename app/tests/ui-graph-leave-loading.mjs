#!/usr/bin/env node
// Leaving a graph while it is loading (during the veil, HTML load, corpus.js, or main.js)
// stops quietly across all five graphs: no page errors (including makeGraph), no lingering frames or loops,
// and returning to the graph afterward loads cleanly.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const GRAPHS = ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];
const runner = createRunner();
const browser = await launchBrowser();
const srv = await startRealServer();
const errors = [];

const api = async (method, p, body = {}) =>
  (
    await fetch(srv.baseUrl + p, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    })
  ).json();

async function openShell(hash = '#human-memory') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(`${hash}: ${e.message}`));
  await page.addInitScript(() => {
    window.__graphReadyCount = 0;
    window.addEventListener('message', (ev) => {
      if (ev.data?.type === 'graph.ready') window.__graphReadyCount++;
    });
  });
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${hash}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.AX?.state?.route);
  return { ctx, page };
}

const selectGraph = (page, gid) =>
  page.evaluate((id) => {
    window.AX.store.set('graph.of.mordant', id);
    window.__graphReadyCount = 0;
  }, gid);

const hostState = (page) =>
  page.evaluate(() => {
    const host = document.getElementById('graph-host');
    return {
      shown: !!host?.classList.contains('on'),
      frames: host ? host.querySelectorAll('iframe.graph-frame').length : 0,
      readyCount: window.__graphReadyCount || 0,
    };
  });

const waitHash = (page, rx, label) =>
  waitForCondition(async () => rx.test(await page.evaluate(() => location.hash)), label, 12000);

const withTimeout = (promise, label, ms = 12000) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), ms)),
  ]);

try {
  await api('POST', '/api/starters/walden');
  await api('POST', '/api/guide');

  // 1. Direct aborted corpus.js check for all 5 graphs: main.js runs with window.ALEXANDRIA === undefined.
  await runner.check('all five graphs stop quietly with no error or rAF loop when corpus.js is absent', async () => {
    for (const gid of GRAPHS) {
      const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      const localErrs = [];
      page.on('pageerror', (e) => localErrs.push(e.message));
      await page.addInitScript(() => {
        let rafs = 0;
        const orig = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb) => {
          rafs++;
          return orig(cb);
        };
        window.__rafCount = () => rafs;
        window.__readySent = 0;
        const origPost = window.parent?.postMessage?.bind(window.parent);
        if (origPost) {
          window.addEventListener('message', (ev) => {
            if (ev.data?.type === 'graph.ready') window.__readySent++;
          });
        }
      });
      await page.route('**/api/corpus.js*', (r) =>
        r.fulfill({ status: 200, contentType: 'application/javascript', body: '/* empty corpus */' }),
      );
      await page.goto(`${srv.baseUrl}/ui/graphs/${gid}/index.html?embed=1&hosted=1&calm=0&hour=12`, { waitUntil: 'load' });
      await page.waitForTimeout(250);
      const after1 = await page.evaluate(() => ({
        rafs: window.__rafCount(),
        hasGraph: !!window.graph,
        ready: window.__readySent,
      }));
      await page.waitForTimeout(200);
      const after2 = await page.evaluate(() => window.__rafCount());
      await ctx.close();
      assert.deepEqual(localErrs, [], `${gid} threw with missing ALEXANDRIA: ${localErrs.join('; ')}`);
      assert.equal(after1.hasGraph, false, `${gid} should not register window.graph without archive`);
      assert.equal(after1.ready, 0, `${gid} should not post graph.ready without archive`);
      assert.equal(after2, after1.rafs, `${gid} kept scheduling animation frames (${after1.rafs} -> ${after2})`);
    }
  });

  // 2. Leave during each loading step inside the app shell, for all 5 graphs.
  for (const gid of GRAPHS) {
    await runner.check(`${gid}: leaving during veil, HTML, corpus.js, and main.js stops quietly and recovers`, async () => {
      const { ctx, page } = await openShell('#human-memory');
      try {
        await selectGraph(page, gid);

        // Step A: Leave during the veil (hold /api/graph/sight until the Guide has opened)
        let releaseSight = null;
        const sightHit = new Promise((res) => {
          page.route('**/api/graph/sight*', async (r) => {
            res();
            await new Promise((done) => { releaseSight = done; });
            await r.continue().catch(() => {});
          });
        });
        await page.evaluate(() => { location.hash = '#graph'; });
        await withTimeout(sightHit, `${gid} step A sight request`);
        await page.keyboard.press('F1');
        await waitHash(page, /^#reader\/t-the-guide-/, `${gid} step A did not open guide`);
        releaseSight?.();
        await page.waitForTimeout(250);
        await page.unroute('**/api/graph/sight*');
        const stA = await hostState(page);
        assert.equal(stA.shown, false, `${gid} step A: host still shown`);
        assert.equal(stA.frames, 0, `${gid} step A: unready frame left behind`);
        assert.equal(stA.readyCount, 0, `${gid} step A: graph finished loading after leaving`);

        // Step B: Leave while iframe HTML is in flight
        await page.evaluate(() => { location.hash = '#human-memory'; });
        await waitHash(page, /^#human-memory/, `${gid} step B reset`);
        let releaseHtml = null;
        const htmlHit = new Promise((res) => {
          page.route(`**/ui/graphs/${gid}/index.html*`, async (r) => {
            res();
            await new Promise((done) => { releaseHtml = done; });
            await r.continue().catch(() => {});
          });
        });
        await page.evaluate(() => { location.hash = '#graph'; });
        await withTimeout(htmlHit, `${gid} step B HTML request`);
        await page.keyboard.press('F1');
        await waitHash(page, /^#reader\/t-the-guide-/, `${gid} step B did not open guide`);
        releaseHtml?.();
        await page.waitForTimeout(250);
        await page.unroute(`**/ui/graphs/${gid}/index.html*`);
        const stB = await hostState(page);
        assert.equal(stB.frames, 0, `${gid} step B: frame left behind`);
        assert.equal(stB.readyCount, 0, `${gid} step B: graph reported ready after leaving`);

        // Step C: Leave while /api/corpus.js?mode=graph is in flight (the exact makeGraph race)
        await page.evaluate(() => { location.hash = '#human-memory'; });
        await waitHash(page, /^#human-memory/, `${gid} step C reset`);
        let releaseCorpus = null;
        const corpusHit = new Promise((res) => {
          page.route('**/api/corpus.js*', async (r) => {
            if (!r.request().url().includes('mode=graph')) return r.continue();
            res();
            await new Promise((done) => { releaseCorpus = done; });
            await r.abort().catch(() => {});
          });
        });
        await page.evaluate(() => { location.hash = '#graph'; });
        await withTimeout(corpusHit, `${gid} step C corpus.js request`);
        await page.keyboard.press('F1');
        await waitHash(page, /^#reader\/t-the-guide-/, `${gid} step C did not open guide`);
        releaseCorpus?.();
        await page.waitForTimeout(300);
        await page.unroute('**/api/corpus.js*');
        const stC = await hostState(page);
        assert.equal(stC.frames, 0, `${gid} step C: frame left behind`);
        assert.equal(stC.readyCount, 0, `${gid} step C: graph reported ready after leaving`);

        // Step D: Leave while main.js is held in flight until the Guide has opened
        await page.evaluate(() => { location.hash = '#human-memory'; });
        await waitHash(page, /^#human-memory/, `${gid} step D reset`);
        let releaseMain = null;
        const mainHit = new Promise((res) => {
          page.route(`**/ui/graphs/${gid}/js/main.js*`, async (r) => {
            res();
            await new Promise((done) => { releaseMain = done; });
            await r.continue().catch(() => {});
          });
        });
        await page.evaluate(() => { location.hash = '#graph'; });
        await withTimeout(mainHit, `${gid} step D main.js request`);
        await page.keyboard.press('F1');
        await waitHash(page, /^#reader\/t-the-guide-/, `${gid} step D did not open guide`);
        releaseMain?.();
        await page.waitForTimeout(350);
        await page.unroute(`**/ui/graphs/${gid}/js/main.js*`);
        const stD = await hostState(page);
        assert.equal(stD.frames, 0, `${gid} step D: frame left behind`);
        assert.equal(stD.readyCount, 0, `${gid} step D: graph reported ready after leaving`);

        // Step E: Returning to #graph afterwards still loads cleanly to ready
        await page.keyboard.press('F1');
        await waitHash(page, /^#graph/, `${gid} step E did not return to graph`);
        await waitForCondition(
          async () => (await hostState(page)).readyCount >= 1,
          `${gid} step E did not become ready after returning`,
          25000,
        );
      } finally {
        await ctx.close();
      }
    });
  }

  // 3. Leaving while a saved composition is pending in markReady (GET /api/compositions held)
  await runner.check('leaving while a saved composition is being applied does not throw or corrupt a reopened graph', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => errors.push(`composition: ${e.message}`));
    await page.addInitScript(() => {
      window.__graphReadyCount = 0;
      window.addEventListener('message', (ev) => {
        if (ev.data?.type === 'graph.ready') window.__graphReadyCount++;
      });
    });
    const pendingComp = [];
    let compHitResolve = null;
    const compHit = new Promise((res) => { compHitResolve = res; });
    await page.route('**/api/compositions', async (r) => {
      if (r.request().method() !== 'GET') return r.continue();
      compHitResolve?.();
      await new Promise((done) => pendingComp.push(done));
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ compositions: [] }) }).catch(() => {});
    });
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.AX?.state?.route);
      await page.evaluate(() => {
        window.AX.store.set('graph.worn', { id: 'comp-missing', graph: 'cloisonne', title: 'Test Plate', agent: 'claude', made: '2026-12-26' });
        window.AX.store.set('graph.of.mordant', 'cloisonne');
        location.hash = '#graph';
      });
      await withTimeout(compHit, 'pending /api/compositions');
      await waitForCondition(async () => (await hostState(page)).readyCount >= 1, 'cloisonne iframe did not post graph.ready', 20000);
      assert.equal(await page.evaluate(() => document.getElementById('graph-host')?.dataset.state), 'loading', 'veil should still be up while dressing');
      await page.keyboard.press('F1');
      await waitHash(page, /^#reader\/t-the-guide-/, 'composition race did not open guide');
      for (const done of pendingComp.splice(0)) done();
      await page.waitForTimeout(300);
      assert.equal((await hostState(page)).frames, 0, 'abandoned composition frame left behind');

      // Reopen graph cleanly once compositions are unblocked
      await page.unroute('**/api/compositions');
      await page.evaluate(() => { window.AX.store.set('graph.worn', null); });
      await page.keyboard.press('F1');
      await waitHash(page, /^#graph/, 'composition race did not return to graph');
      await waitForCondition(
        async () => (await page.evaluate(() => document.getElementById('graph-host')?.dataset.state)) === 'ready',
        'reopened graph did not become ready',
        25000,
      );
    } finally {
      for (const done of pendingComp.splice(0)) done();
      await ctx.close();
    }
  });

  await runner.check('zero page errors across all five graphs and all loading stages', () => {
    assert.deepEqual([...new Set(errors)], []);
  });
} finally {
  await browser.close();
  await srv.stop();
}

process.exit(runner.finish() ? 1 : 0);
