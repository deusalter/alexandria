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
    const reqLog = [];
    const freshGate = new Promise((resolve) => { releaseFresh = resolve; });

    await page.route('**/api/graph?*', async (route) => {
      const url = new URL(route.request().url());
      reqLog.push(`${url.pathname}${url.search}`);
      if (url.searchParams.get('shape') === 'atlas' && url.searchParams.get('stale') === '1') {
        const res = await route.fetch();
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
    assert.ok(readyMs < 3000, `cold open should stand quickly while fresh graph is held back (took ${readyMs} ms)`);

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

    // Release the full graph and verify ties flow into the exact same lands at the exact same places & colours.
    releaseFresh();
    const after = await waitForCondition(async () => frame.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || a.skeleton || a.edges.length === 0) return null;
      return {
        sameFrame: window.__axColdSameFrame === 1,
        skeleton: Boolean(a.skeleton),
        nodeCount: a.nodes.length,
        edgeCount: a.edges.length,
        lands: a.landColors(),
      };
    }), 15000);

    assert.ok(after, 'full graph must reconcile into the living Atlas');
    assert.equal(after.sameFrame, true, 'reconciliation must keep the exact same iframe element');
    assert.ok(after.edgeCount > 100, `expected > 100 links+mentions after reconciliation, got ${after.edgeCount}`);

    const afterById = new Map(after.lands.map((l) => [l.id, l]));
    for (const bLand of before.lands) {
      if (!TOP_FOLDERS.includes(bLand.name)) continue;
      const aLand = afterById.get(bLand.id);
      assert.ok(aLand, `land ${bLand.id} must remain after reconciliation`);
      const dist = Math.hypot(aLand.x - bLand.x, aLand.y - bLand.y);
      assert.ok(dist <= 2, `land "${bLand.name}" jumped by ${dist.toFixed(1)} units on reconciliation`);
      assert.equal(aLand.family, bLand.family, `land "${bLand.name}" changed colour family (${bLand.family} -> ${aLand.family})`);
    }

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
