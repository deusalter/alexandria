#!/usr/bin/env node
// Verifies cold-open Atlas lands, zero-jump reconciliation, no book double-reads,
// and quiet background Atlas warm-up after an update (when .alexandria/ is absent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRunner, authenticateContext, launchBrowser, startRealServer, createSampleEpub, importEpubApi } from './ui-harness.mjs';
import { DatabaseSync } from 'node:sqlite';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-cold-'));
const notesRoot = path.join(dir, 'memory', 'notes');
const TOP_FOLDERS = ['Harbor', 'Quarry', 'Orchard', 'Foundry', 'Chronicle', 'Saltmarsh'];
const FOLDERS = [...TOP_FOLDERS, 'Harbor/Drafts', 'Quarry/Field'];
for (const f of FOLDERS) fs.mkdirSync(path.join(notesRoot, f), { recursive: true });

const NOTE_COUNT = 260;
const NAMES = Array.from({ length: NOTE_COUNT }, (_, i) => `Survey Entry ${String(i + 1).padStart(3, '0')}`);
for (let i = 0; i < NOTE_COUNT; i++) {
  const f = i < 90 ? TOP_FOLDERS[i % 3] : FOLDERS[i % FOLDERS.length];
  const next = NAMES[(i + 1) % NOTE_COUNT];
  const cross = NAMES[(i * 11 + 5) % NOTE_COUNT];
  const mention = NAMES[(i * 17 + 3) % NOTE_COUNT];
  fs.writeFileSync(
    path.join(notesRoot, f, `${NAMES[i]}.md`),
    `# ${NAMES[i]}\n\nField observations linking [[${next}]] and [[${cross}]].\n\nLater remarks mention ${mention} beside the quay.\n`,
  );
}

let srv = null;
let browser = null;

async function waitForCondition(fn, timeoutMs = 15000, stepMs = 40) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

try {
  // Seed two real books once, then wipe .alexandria/ to simulate opening after an app update.
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  for (let b = 0; b < 2; b++) {
    await importEpubApi(srv.baseUrl, createSampleEpub({
      title: b === 0 ? 'Tidal Almanac' : 'Stonework Ledger',
      author: b === 0 ? 'M. Halvorsen' : 'R. Penn',
      chapters: Array.from({ length: 4 }, (_, c) => ({
        title: `Chapter ${c + 1}`,
        body: Array.from({ length: 12 }, (_, p) =>
          `Paragraph ${p + 1} of chapter ${c + 1}: bearings along the limestone quay, lantern signal tables, and sediment soundings.`
        ),
      })),
    }));
  }
  await srv.stop(false);
  srv = null;

  await runner.check('cold open shows true lands within 1 s while full graph is held back, then fills ties with zero jump', async () => {
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    await ctx.addInitScript(() => {
      localStorage.setItem('alexandria.theme', JSON.stringify('proof'));
      localStorage.setItem('alexandria.light', JSON.stringify('night'));
    });

    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
    let releaseFresh = null;
    let freshSeen = 0;
    let skeletonSeen = 0;
    let skeletonMs = 0;
    const reqLog = [];
    const freshGate = new Promise((resolve) => { releaseFresh = resolve; });

    await page.route('**/api/graph?*', async (route) => {
      const url = new URL(route.request().url());
      reqLog.push(`${url.pathname}${url.search}`);
      if (url.searchParams.get('shape') === 'atlas' && url.searchParams.get('stale') === '1') {
        const tReq = performance.now();
        const res = await route.fetch();
        skeletonMs = Math.round(performance.now() - tReq);
        reqLog.push(`stale-resp:${res.status()}:skel=${res.headers()['x-graph-skeleton']}:stale=${res.headers()['x-graph-stale']}`);
        if (res.headers()['x-graph-skeleton'] === '1') skeletonSeen++;
        await route.fulfill({ response: res });
        return;
      }
      if (url.searchParams.get('shape') === 'atlas' && !url.searchParams.get('stale')) {
        freshSeen++;
        await freshGate;
        await route.continue();
        return;
      }
      await route.continue();
    });

    const tOpen = performance.now();
    await page.goto(`${srv.baseUrl}/#graph`, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 6000 });
    } catch (err) {
      const diag = await page.evaluate(() => ({
        hash: location.hash,
        host: document.getElementById('graph-host')?.dataset ? { ...document.getElementById('graph-host').dataset } : null,
        hasFrame: Boolean(document.querySelector('#graph-host iframe')),
        veilText: document.querySelector('#graph-host .gv-name')?.textContent || '',
        bodyText: document.body.innerText.slice(0, 200),
      }));
      releaseFresh();
      throw new Error(`${err.message} | reqs=${JSON.stringify(reqLog)} | errs=${JSON.stringify(errs)} | diag=${JSON.stringify(diag)}`);
    }
    const readyMs = Math.round(performance.now() - tOpen);

    assert.ok(skeletonSeen >= 1, 'cold open must serve the fast lands skeleton first');
    assert.ok(skeletonMs < 1500, `cold skeleton API should answer quickly (took ${skeletonMs} ms)`);
    assert.ok(readyMs < 5000, `cold open should stand quickly while fresh graph is held back (took ${readyMs} ms, skeleton ${skeletonMs} ms)`);

    // Check veil has no spinner or explanatory caption.
    const veilText = await page.locator('#graph-host .gv-name').textContent().catch(() => '');
    assert.equal((veilText || '').trim(), '', `unexpected veil caption: ${veilText}`);

    const frameHandle = await page.locator('#graph-host iframe.graph-frame').elementHandle();
    const frame = await frameHandle.contentFrame();
    assert.ok(frame, 'Atlas iframe must be attached');

    // Wait briefly for the skeleton lands to be drawn and readable while fresh is still held back.
    const before = await waitForCondition(async () => frame.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || !a.lands?.length) return null;
      const colors = a.landColors();
      if (!colors?.length) return null;
      window.__axColdSameFrame = 1;
      return {
        skeleton: Boolean(a.skeleton),
        nodeCount: a.nodes.length,
        edgeCount: a.edges.length,
        lands: colors,
      };
    }), 3000);

    assert.ok(before, 'Atlas lands must be drawn while full graph is held back');
    assert.equal(before.skeleton, true, 'Atlas must be in skeleton phase while fresh graph is held back');
    assert.equal(before.edgeCount, 0, 'skeleton phase must not wait for links');
    for (const folder of TOP_FOLDERS) {
      assert.ok(before.lands.some((l) => l.name === folder), `land "${folder}" must stand on screen during cold open`);
    }
    assert.ok(
      !fs.existsSync(path.join(dir, '.alexandria', 'graph', 'atlas-places.json')),
      'skeleton phase must not persist unsettled atlas-places.json',
    );

    // Wait until fresh request was actually issued and held by our gate.
    const sawFresh = await waitForCondition(() => freshSeen >= 1, 5000);
    assert.ok(sawFresh, 'Atlas must request the full fresh graph in the background');

    // Release the full graph and verify ties flow into the exact same lands (same colours, same iframe),
    // tidy tightens the first map softly, and tidied places are saved.
    const kBefore = await frame.evaluate(() => window.graph.atlas.cam.k);
    releaseFresh();
    const after = await waitForCondition(async () => frame.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || a.skeleton || a.edges.length === 0 || a.moving || !a.tidied || a.travels) return null;
      return {
        sameFrame: window.__axColdSameFrame === 1,
        skeleton: Boolean(a.skeleton),
        nodeCount: a.nodes.length,
        edgeCount: a.edges.length,
        k: a.cam.k,
        lands: a.landColors(),
      };
    }), 35000);

    if (!after) {
      const diag = await frame.evaluate(() => {
        const a = window.graph?.atlas;
        return a ? { skeleton: a.skeleton, nodes: a.nodes.length, edges: a.edges.length, moving: a.moving, tidied: a.tidied, travels: a.travels, updates: a.updates } : null;
      }).catch(() => null);
      assert.fail(`full graph must reconcile and settle with tidy into the living Atlas (diag=${JSON.stringify(diag)})`);
    }
    assert.equal(after.sameFrame, true, 'reconciliation must keep the exact same iframe element');
    assert.ok(after.edgeCount > 100, `expected > 100 links+mentions after reconciliation, got ${after.edgeCount}`);
    assert.ok(after.k > kBefore * 1.02, `first-map tidy should tighten empty water (${kBefore.toFixed(3)} -> ${after.k.toFixed(3)})`);

    const placesFile = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const savedTidied = await waitForCondition(() => {
      if (!fs.existsSync(placesFile)) return null;
      try {
        const j = JSON.parse(fs.readFileSync(placesFile, 'utf8'));
        return j && j.tidied === true ? j : null;
      } catch {
        return null;
      }
    }, 6000);
    assert.ok(savedTidied?.tidied === true, 'settled tidied map must persist tidied: true in atlas-places.json');

    const afterById = new Map(after.lands.map((l) => [l.id, l]));
    for (const bLand of before.lands) {
      if (!TOP_FOLDERS.includes(bLand.name)) continue;
      const aLand = afterById.get(bLand.id);
      assert.ok(aLand, `land ${bLand.id} must remain after reconciliation`);
      assert.equal(aLand.family, bLand.family, `land "${bLand.name}" changed colour family (${bLand.family} -> ${aLand.family})`);
    }

    // Verify untidied 0.2.12 places without user moves upgrade on reopen, while a pinned user move stays put.
    const untidied = {
      nodes: Object.fromEntries(Object.entries(savedTidied.nodes).map(([k, [x, y]]) => [k, [Math.round(x * 13.5) / 10, Math.round(y * 13.5) / 10]])),
      lands: Object.fromEntries(Object.entries(savedTidied.lands).map(([k, [x, y]]) => [k, [Math.round(x * 13.5) / 10, Math.round(y * 13.5) / 10, false]])),
      view: null,
    };
    fs.writeFileSync(placesFile, JSON.stringify(untidied));
    const pageUp = await ctx.newPage();
    await pageUp.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await pageUp.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fUp = await (await pageUp.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
    await fUp.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && window.graph.atlas.tidied, null, { timeout: 15000 });
    const upgraded = await waitForCondition(() => {
      try {
        const j = JSON.parse(fs.readFileSync(placesFile, 'utf8'));
        return j && j.tidied === true ? j : null;
      } catch {
        return null;
      }
    }, 6000);
    assert.ok(upgraded?.tidied === true, 'untidied 0.2.12 places must upgrade and save tidied: true');
    const spanOf = (lo) => {
      const xs = Object.values(lo).map((v) => v[0]);
      return Math.max(...xs) - Math.min(...xs);
    };
    assert.ok(spanOf(upgraded.lands) < spanOf(untidied.lands) * 0.92, 'untidied 0.2.12 map must tighten on upgrade');

    const pinned = {
      nodes: untidied.nodes,
      lands: { ...untidied.lands, Harbor: [untidied.lands.Harbor[0], untidied.lands.Harbor[1], true] },
      view: null,
    };
    fs.writeFileSync(placesFile, JSON.stringify(pinned));
    const pagePin = await ctx.newPage();
    await pagePin.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await pagePin.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fPin = await (await pagePin.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
    await fPin.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving, null, { timeout: 15000 });
    const harborPos = await fPin.evaluate(() => {
      const a = window.graph.atlas;
      const k = a.lands.findIndex((l) => l.id === 'Harbor');
      return [a.lands[k].x, a.lands[k].y];
    });
    assert.ok(Math.hypot(harborPos[0] - pinned.lands.Harbor[0], harborPos[1] - pinned.lands.Harbor[1]) <= 4, 'pinned user move must stay put');

    await ctx.close();
  });

  await runner.check('camera touched and folder folded during skeleton stay untouched when full graph reconciles', async () => {
    await srv.stop(false);
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let releaseFresh = null;
    const freshGate = new Promise((r) => { releaseFresh = r; });
    await page.route('**/api/graph?*', async (route) => {
      const u = new URL(route.request().url());
      if (u.searchParams.get('shape') === 'atlas' && !u.searchParams.get('stale')) {
        await freshGate;
        await route.continue();
        return;
      }
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const f = await (await page.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
    await f.waitForFunction(() => Boolean(window.graph?.atlas?.skeleton), null, { timeout: 5000 });

    // Fold Quarry and zoom in during skeleton.
    const quarryIdx = await f.evaluate(() => window.graph.atlas.lands.findIndex((l) => l.id === 'Quarry'));
    await f.evaluate((k) => window.graph.atlas.openLandMenu(k, 240, 240), quarryIdx);
    await f.locator('#land-menu button', { hasText: 'Shut' }).click();
    const box = await page.locator('#graph-host').boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -300);
    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 5000 });
    const camBefore = await f.evaluate(() => ({ ...window.graph.atlas.cam }));

    releaseFresh();
    await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.skeleton && !window.graph.atlas.moving, null, { timeout: 35000 });
    await page.waitForTimeout(200);
    const after = await f.evaluate(() => {
      const a = window.graph.atlas;
      const qk = a.lands.findIndex((l) => l.id === 'Quarry');
      return { cam: { ...a.cam }, quarryShut: a.arranged.shutSet().has(qk), tidied: a.tidied };
    });

    assert.equal(after.quarryShut, true, 'folder folded during skeleton must stay folded after reconciliation');
    assert.ok(Math.abs(after.cam.k - camBefore.k) < 0.001, `camera zoom moved after user touched it (${camBefore.k} -> ${after.cam.k})`);
    assert.ok(Math.hypot(after.cam.x - camBefore.x, after.cam.y - camBefore.y) < 1, 'camera position moved after user touched it');
    assert.equal(after.tidied, false, 'tidy must wait for the next opening when the person zoomed while loading');

    const placesFile = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const savedSkipped = await waitForCondition(() => {
      if (!fs.existsSync(placesFile)) return null;
      try { return JSON.parse(fs.readFileSync(placesFile, 'utf8')); } catch { return null; }
    }, 6000);
    assert.ok(savedSkipped && savedSkipped.tidied !== true, 'places saved while tidy was skipped must not record tidied: true');

    // Reopening untouched runs the deferred tidy pass and persists tidied: true.
    const pageNext = await ctx.newPage();
    await pageNext.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await pageNext.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fNext = await (await pageNext.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
    await fNext.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && window.graph.atlas.tidied, null, { timeout: 15000 });
    const savedNext = await waitForCondition(() => {
      try {
        const j = JSON.parse(fs.readFileSync(placesFile, 'utf8'));
        return j && j.tidied === true ? j : null;
      } catch { return null; }
    }, 6000);
    assert.ok(savedNext?.tidied === true, 'next untouched opening must run tidy and persist tidied: true');
    await ctx.close();
  });

  await runner.check('notes-only cold archive (0 books) opens Atlas skeleton without stalling on classic graph', async () => {
    const notesOnlyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-notes-only-cold-'));
    let notesSrv = null;
    try {
      const root = path.join(notesOnlyDir, 'memory', 'notes');
      for (const f of ['Harbor', 'Quarry', 'Orchard']) fs.mkdirSync(path.join(root, f), { recursive: true });
      for (let i = 0; i < 220; i++) {
        const f = ['Harbor', 'Quarry', 'Orchard'][i % 3];
        fs.writeFileSync(path.join(root, f, `Leaf-${i}.md`), `# Leaf ${i}\n\nLinks [[Leaf-${(i + 1) % 220}]].\n`);
      }
      notesSrv = await startRealServer({ archiveDir: notesOnlyDir, keepArchive: true });
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await authenticateContext(ctx, notesSrv);
      const page = await ctx.newPage();

      let releaseFresh = null;
      const freshGate = new Promise((r) => { releaseFresh = r; });
      await page.route('**/api/graph?*', async (route) => {
        const u = new URL(route.request().url());
        if (u.searchParams.get('shape') === 'atlas' && !u.searchParams.get('stale')) {
          await freshGate;
          await route.continue();
          return;
        }
        await route.continue();
      });

      await page.goto(`${notesSrv.baseUrl}/#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 6000 });
      const frame = await (await page.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
      const lands = await frame.evaluate(() => window.graph?.atlas?.landColors?.() || []);
      assert.ok(lands.some((l) => l.name === 'Harbor'), 'notes-only archive must show Harbor land immediately');
      releaseFresh();
      await ctx.close();
    } finally {
      if (notesSrv) await notesSrv.stop(false).catch(() => {});
      fs.rmSync(notesOnlyDir, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  if (browser) {
    await browser.close().catch(() => {});
    browser = null;
  }

  await runner.check('book chapter graph_terms are populated during cold indexing without re-reading book files', async () => {
    await srv.stop(false);
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const dbPath = path.join(dir, '.alexandria', 'index.db');
    const counts = await waitForCondition(() => {
      if (!fs.existsSync(dbPath)) return null;
      let db;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        const textCount = Number(db.prepare('SELECT COUNT(*) AS c FROM texts').get()?.c || 0);
        const noteCount = Number(db.prepare('SELECT COUNT(*) AS c FROM linked_notes').get()?.c || 0);
        const termCount = Number(db.prepare('SELECT COUNT(*) AS c FROM graph_terms').get()?.c || 0);
        if (textCount >= 8 && noteCount >= NOTE_COUNT) return { textCount, noteCount, termCount };
        return null;
      } catch {
        return null;
      } finally {
        try { db?.close(); } catch {}
      }
    }, 15000, 100);
    assert.ok(counts, 'expected cold index to finish indexing books and notes');
    assert.equal(counts.termCount, counts.textCount, `expected all ${counts.textCount} chapters pre-populated in graph_terms, got ${counts.termCount}`);
  });

  await runner.check('background warm-up prepares Atlas graph in worker while staying off Graph', async () => {
    await srv.stop(false);
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    const prevDelay = process.env.ALEXANDRIA_MEND_DELAY_MS;
    process.env.ALEXANDRIA_MEND_DELAY_MS = '0';
    try {
      srv = await startRealServer({ archiveDir: dir, keepArchive: true });
    } finally {
      if (prevDelay === undefined) delete process.env.ALEXANDRIA_MEND_DELAY_MS;
      else process.env.ALEXANDRIA_MEND_DELAY_MS = prevDelay;
    }

    const dbPath = path.join(dir, '.alexandria', 'index.db');
    // Never request /api/graph yet: wait for the background warm-up to fill graph_cache.
    const warmed = await waitForCondition(() => {
      if (!fs.existsSync(dbPath)) return null;
      let db;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        const row = db.prepare("SELECT cache_key FROM graph_cache WHERE cache_key LIKE 'shape:atlas%' LIMIT 1").get();
        return Boolean(row);
      } catch {
        return false;
      } finally {
        try { db?.close(); } catch {}
      }
    }, 15000, 100);
    assert.ok(warmed, 'background warm-up must populate shape:atlas in graph_cache while idle');

    // Now opening Graph answers immediately from cache with full edges (not stale, not skeleton).
    const t0 = performance.now();
    const res = await fetch(`${srv.baseUrl}/api/graph?shape=atlas&stale=1&skeleton=1`, { headers: srv.headers });
    const ms = Math.round(performance.now() - t0);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-graph-skeleton'), null, 'warmed Atlas must not return skeleton');
    assert.equal(res.headers.get('x-graph-stale'), null, 'warmed Atlas must not return stale');
    const g = await res.json();
    assert.ok(g.edges.length > 100, `warmed Atlas must carry full edges (got ${g.edges.length})`);
    assert.ok(ms < 1000, `warmed Atlas request took too long (${ms} ms)`);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
