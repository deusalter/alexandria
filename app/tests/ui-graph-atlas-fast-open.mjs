#!/usr/bin/env node
// Verifies fast, non-blocking Atlas graph startup:
// 1. Cold /api/graph?shape=atlas offloads term extraction / graph assembly so concurrent server requests stay responsive.
// 2. Persistent disk cache inside <archive>/.alexandria/ survives restart, answers immediately with X-Graph-Stale: 1,
//    brings offline edits live in the Atlas UI, and rebuilds cleanly if .alexandria/ is deleted.
// 3. Closed/excluded items follow the exact same privacy rules: rule changes invalidate stale serving,
//    graphForAgents never leaks excluded items, and no cache files are written outside .alexandria/.
// 4. Parent shell prefetches /api/graph?shape=atlas&stale=1 before the Atlas iframe loads, Atlas loads only
//    primary theme fonts (not every fallback in fonts.css), and initial resize() runs once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRunner, authenticateContext, launchBrowser, startRealServer, createSampleEpub, importEpubApi } from './ui-harness.mjs';
import { DatabaseSync } from 'node:sqlite';
import { graphForAgents } from '../server/graph-private.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-fast-'));
const notesRoot = path.join(dir, 'memory', 'notes');
const folders = ['Reading', 'Field', 'Field/Shore', 'Ideas', 'Places', 'PrivateFolder'];
for (const f of folders) fs.mkdirSync(path.join(notesRoot, f), { recursive: true });

const NOTE_COUNT = 1200;
for (let i = 0; i < NOTE_COUNT; i++) {
  const f = folders[i % (folders.length - 1)]; // public folders
  const next = (i + 1) % NOTE_COUNT;
  fs.writeFileSync(
    path.join(notesRoot, f, `Note-${String(i).padStart(4, '0')}.md`),
    `# Note ${i}\n\nMentions Harbour Soundings and links to [[Note-${String(next).padStart(4, '0')}]].\n`,
  );
}
fs.writeFileSync(
  path.join(notesRoot, 'PrivateFolder', 'Secret-Diary.md'),
  '# Secret Diary\n\nPrivate words linking to [[Note-0001]].\n',
);

let srv = null;
let browser = null;

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Harbour Soundings',
    author: 'E. Mercer',
    chapters: Array.from({ length: 6 }, (_, c) => ({
      title: `Chapter ${c + 1}`,
      body: Array.from({ length: 18 }, (_, i) =>
        `Paragraph ${i + 1} of chapter ${c + 1}: soundings along the northern channel with lantern bearings and tide tables.`
      ),
    })),
  }));

  await runner.check('cold /api/graph?shape=atlas builds without blocking concurrent server requests', async () => {
    const pings = [];
    let active = true;
    const loop = (async () => {
      while (active) {
        const t0 = performance.now();
        const r = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers });
        await r.text();
        pings.push(Math.round((performance.now() - t0) * 10) / 10);
        await new Promise((res) => setTimeout(res, 15));
      }
    })();

    const t0 = performance.now();
    const res = await fetch(`${srv.baseUrl}/api/graph?shape=atlas`, { headers: srv.headers });
    assert.equal(res.status, 200);
    const graph = await res.json();
    const buildMs = Math.round((performance.now() - t0) * 10) / 10;
    active = false;
    await loop;

    assert.ok(Array.isArray(graph.nodes) && graph.nodes.length >= NOTE_COUNT + 1, `expected >= ${NOTE_COUNT + 1} nodes, got ${graph.nodes?.length}`);
    assert.ok(pings.length >= 2, `expected concurrent /api/state responses during cold build (got ${pings.length})`);
    const maxPing = Math.max(...pings);
    assert.ok(maxPing < Math.max(400, buildMs * 0.75), `concurrent /api/state stalled too long: max=${maxPing}ms during ${buildMs}ms build`);
  });

  await runner.check('disk cache persists across restart, serves X-Graph-Stale: 1 first, and refreshes offline additions', async () => {
    await srv.stop(false);
    fs.writeFileSync(
      path.join(notesRoot, 'Reading', 'Offline-Added-Note.md'),
      '# Offline Added Note\n\nAdded while server was stopped, linking [[Note-0002]].\n',
    );
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const rStale = await fetch(`${srv.baseUrl}/api/graph?shape=atlas&stale=1`, { headers: srv.headers });
    assert.equal(rStale.status, 200);
    assert.equal(rStale.headers.get('x-graph-stale'), '1', 'restart after offline edit must serve cached graph immediately with X-Graph-Stale: 1');
    const staleGraph = await rStale.json();
    assert.ok(staleGraph.nodes.length >= NOTE_COUNT + 1, 'cached graph has last start nodes');

    const rFresh = await fetch(`${srv.baseUrl}/api/graph?shape=atlas`, { headers: srv.headers });
    assert.equal(rFresh.status, 200);
    assert.equal(rFresh.headers.get('x-graph-stale'), null, 'fresh request must not return stale header');
    const freshGraph = await rFresh.json();
    assert.ok(
      freshGraph.nodes.some((n) => /Offline[- ]Added[- ]Note/i.test(`${n.label || ''} ${n.id || ''}`)),
      'fresh graph must include note added while server was stopped',
    );
  });

  await runner.check('privacy exclusions invalidate stale cache, never leak to agents, and cache stays strictly inside .alexandria/', async () => {
    // Confirm no graph cache files exist outside .alexandria/.
    for (const sub of ['.', 'memory', 'memory/notes', 'books']) {
      const p = path.join(dir, sub);
      if (!fs.existsSync(p)) continue;
      for (const entry of fs.readdirSync(p)) {
        assert.ok(!/graph[-_]?cache|atlas[-_]?cache/i.test(entry), `unexpected cache file outside .alexandria/: ${sub}/${entry}`);
      }
    }

    // Mark PrivateFolder excluded from agents -> privacyVersion changes -> stale cache must NOT be served across rule change.
    await setExclusion(dir, 'note-folder:PrivateFolder', true, { label: 'PrivateFolder' });
    const rAfterRule = await fetch(`${srv.baseUrl}/api/graph?shape=atlas&stale=1`, { headers: srv.headers });
    assert.equal(rAfterRule.status, 200);
    assert.equal(rAfterRule.headers.get('x-graph-stale'), null, 'changing privacy rules must invalidate stale cache');

    const fullGraph = await getCachedGraph(dir, { shape: 'atlas' });
    const { graph: agentGraph } = await graphForAgents(dir, fullGraph);
    assert.equal(
      agentGraph.nodes.some((n) => /Secret Diary|PrivateFolder/i.test(`${n.label || ''} ${n.id || ''} ${n.land || ''}`)),
      false,
      'graphForAgents must exclude closed folder and its notes',
    );
    assert.equal(
      (agentGraph.lands || []).some((l) => /PrivateFolder/i.test(l.id || l.name || '')),
      false,
      'graphForAgents must exclude closed land',
    );
  });

  await runner.check('Atlas prefetches before iframe loads, brings offline diff live, trims fonts, and runs initial resize once', async () => {
    await srv.stop(false);
    fs.writeFileSync(
      path.join(notesRoot, 'Ideas', 'Live-Diff-Note.md'),
      '# Live Diff Note\n\nAdded offline to test live Atlas reconciliation with [[Note-0003]].\n',
    );
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    await page.goto(`${srv.baseUrl}/ui/index.html#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.shelf [role="option"]', { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    const seen = { atlasApiAt: null, iframeMainAt: null, fonts: [] };
    cdp.on('Network.requestWillBeSent', (ev) => {
      const u = ev.request.url;
      if (u.includes('/api/graph?shape=atlas&stale=1') && seen.atlasApiAt === null) seen.atlasApiAt = ev.timestamp;
      if (u.includes('/ui/graphs/atlas/js/main.js') && seen.iframeMainAt === null) seen.iframeMainAt = ev.timestamp;
      if (ev.documentURL?.includes('/ui/graphs/atlas/') && (ev.type === 'Font' || /\.woff2?(\?|$)/i.test(u))) seen.fonts.push(u.replace(/^https?:\/\/[^/]+/, ''));
    });

    await page.evaluate(() => { window.location.hash = '#graph'; });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });

    // Wait for the live diff (Live-Diff-Note) to reconcile into the live Atlas nodes.
    await page.waitForFunction(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame');
      const nodes = f?.contentWindow?.graph?.atlas?.nodes;
      return Array.isArray(nodes) && nodes.some((n) => /Live[- ]Diff[- ]Note/i.test(`${n.label || ''} ${n.id || ''}`));
    }, null, { timeout: 30000 });

    const stats = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame');
      const a = f?.contentWindow?.graph?.atlas;
      return {
        nodes: a?.nodes?.length || 0,
        resizeCount: a?.resizeCount,
        bufferResizeCount: a?.bufferResizeCount,
      };
    });

    const uniqueFonts = [...new Set(seen.fonts)];
    assert.ok(seen.atlasApiAt !== null && seen.iframeMainAt !== null, `expected both prefetch and main.js requests (${JSON.stringify(seen)})`);
    assert.ok(seen.atlasApiAt <= seen.iframeMainAt, `expected /api/graph?shape=atlas&stale=1 (${seen.atlasApiAt}) before atlas/js/main.js (${seen.iframeMainAt})`);
    assert.ok(uniqueFonts.length <= 4, `expected primary theme fonts only (<= 4 unique), got ${uniqueFonts.length}: ${uniqueFonts.join(', ')}`);
    assert.equal(stats.resizeCount, 1, `expected initial resize() to run once, got ${stats.resizeCount}`);
    assert.ok(stats.bufferResizeCount <= 1, `expected at most 1 WebGL buffer resize on startup, got ${stats.bufferResizeCount}`);
    assert.ok(stats.nodes >= NOTE_COUNT + 3, `expected reconciled node count >= ${NOTE_COUNT + 3}, got ${stats.nodes}`);
    await ctx.close();
  });

  await runner.check('colouring a land during the stale phase survives live reconciliation and a subsequent land move without reload', async () => {
    await srv.stop(false);
    const offlineFile = path.join(notesRoot, 'Reading', 'Stale-Phase-Added.md');
    fs.writeFileSync(
      offlineFile,
      '# Stale Phase Added\n\nAdded offline to test in-place stale reconciliation with [[Note-0004]].\n',
    );
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let releaseFresh;
    const holdFresh = new Promise((r) => { releaseFresh = r; });
    await page.route('**/api/graph?shape=atlas', async (route) => {
      if (new URL(route.request().url()).searchParams.get('stale') === '1') {
        await route.continue();
        return;
      }
      await holdFresh;
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    const fh = await page.locator('#graph-host iframe.graph-frame').elementHandle();
    const f = await fh.contentFrame();
    await f.waitForFunction(
      () => window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length > 0,
      null,
      { timeout: 20000 },
    );
    await f.evaluate(() => { window.__axSameFrame = 1; });

    // Colour 'Reading' while the stale picture stands and the fresh graph is still held.
    const readingIdx = await f.evaluate(() => window.graph.atlas.lands.findIndex((l) => l.id === 'Reading'));
    assert.ok(readingIdx >= 0, 'Reading land must exist');
    const colourSave = page.waitForResponse((r) => r.url().includes('/api/state') && r.request().method() === 'PUT' && r.ok(), { timeout: 10000 });
    await f.evaluate((k) => { window.graph.atlas.openLandMenu(k, 260, 220); }, readingIdx);
    await f.locator('#land-menu .lm-sw:not(.lm-own)').nth(2).click();
    await colourSave;

    // Release the fresh graph and wait for in-place reconciliation (same frame, no veil).
    releaseFresh();
    await f.waitForFunction(
      () => window.graph.atlas.nodes.some((n) => /Stale[- ]Phase[- ]Added/i.test(`${n.label || ''} ${n.id || ''}`)),
      null,
      { timeout: 30000 },
    );

    const afterReconcile = await f.evaluate(() => ({
      sameFrame: window.__axSameFrame,
      updates: window.graph.atlas.updates,
      colours: window.graph.atlas.userAtlas().colours,
    }));
    assert.equal(afterReconcile.sameFrame, 1, 'stale reconciliation must update in place without reloading the iframe');
    assert.ok(afterReconcile.updates >= 1, `expected applyLiveUpdate to run (updates=${afterReconcile.updates})`);
    assert.equal(afterReconcile.colours?.Reading, 2, 'colour chosen during stale phase must survive reconciliation');

    // Move another land ('Ideas') afterwards via pointer drag and verify BOTH edits persist in state.json.
    const ideasPos = await f.evaluate(() => {
      const a = window.graph.atlas;
      const k = a.lands.findIndex((l) => l.id === 'Ideas');
      if (k < 0) return null;
      const b = a.names.boxes.find((x) => x[0] === k);
      return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : { x: a.X(a.nodes.length + k), y: a.Y(a.nodes.length + k) };
    });
    assert.ok(ideasPos, 'Ideas land position must be known');
    const frameBox = await fh.boundingBox();
    const moveSave = page.waitForResponse((r) => r.url().includes('/api/state') && r.request().method() === 'PUT' && r.ok(), { timeout: 10000 });
    await page.mouse.move(frameBox.x + ideasPos.x, frameBox.y + ideasPos.y);
    await page.mouse.down();
    await page.mouse.move(frameBox.x + ideasPos.x + 55, frameBox.y + ideasPos.y + 35, { steps: 6 });
    await page.mouse.up();
    await moveSave;

    const saved = await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers }).then((r) => r.json());
    assert.equal(saved.state?.atlas?.colours?.Reading, 2, 'state.json must retain stale-phase colour after a later move');
    assert.ok(Array.isArray(saved.state?.atlas?.moved?.Ideas), 'state.json must also save the moved Ideas land');

    // Step back undoes the move and then the stale-phase colour cleanly.
    const undo1 = await f.evaluate(() => window.graph.stepBack());
    assert.ok(undo1, 'first stepBack should undo the move');
    const undo2 = await f.evaluate(() => window.graph.stepBack());
    assert.ok(undo2, 'second stepBack should undo the stale-phase colour');
    const afterUndo = await f.evaluate(() => window.graph.atlas.userAtlas());
    assert.equal(afterUndo.colours?.Reading, undefined, 'colour should be undone by stepBack');
    await ctx.close();
  });

  await runner.check('zooming during the stale phase still removes an offline-deleted note without jumping the camera', async () => {
    await srv.stop(false);
    fs.rmSync(path.join(notesRoot, 'Reading', 'Stale-Phase-Added.md'), { force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let releaseFresh;
    const holdFresh = new Promise((r) => { releaseFresh = r; });
    await page.route('**/api/graph?shape=atlas', async (route) => {
      if (new URL(route.request().url()).searchParams.get('stale') === '1') {
        await route.continue();
        return;
      }
      await holdFresh;
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    const fh = await page.locator('#graph-host iframe.graph-frame').elementHandle();
    const f = await fh.contentFrame();
    await f.waitForFunction(
      () => window.graph?.atlas && !window.graph.atlas.travels && window.graph.atlas.nodes.some((n) => /Stale[- ]Phase[- ]Added/i.test(`${n.label || ''} ${n.id || ''}`)),
      null,
      { timeout: 20000 },
    );
    await f.evaluate(() => { window.__axZoomFrame = 1; });

    // Zoom in with a real wheel gesture while the stale graph stands, then wait for camera travel to settle.
    const initialK = await f.evaluate(() => window.graph.atlas.cam.k);
    const frameBox = await fh.boundingBox();
    await page.mouse.move(frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height / 2);
    await page.mouse.wheel(0, -360);
    await f.waitForFunction((k0) => !window.graph.atlas.travels && window.graph.atlas.cam.k > k0 * 1.15, initialK, { timeout: 10000 });
    const camBefore = await f.evaluate(() => ({ x: window.graph.atlas.cam.x, y: window.graph.atlas.cam.y, k: window.graph.atlas.cam.k }));

    // Release fresh graph: deleted note must disappear in place and the zoomed camera must not jump.
    releaseFresh();
    await f.waitForFunction(
      () => !window.graph.atlas.nodes.some((n) => /Stale[- ]Phase[- ]Added/i.test(`${n.label || ''} ${n.id || ''}`)),
      null,
      { timeout: 30000 },
    );

    const camAfter = await f.evaluate(() => ({
      sameFrame: window.__axZoomFrame,
      x: window.graph.atlas.cam.x,
      y: window.graph.atlas.cam.y,
      k: window.graph.atlas.cam.k,
    }));
    assert.equal(camAfter.sameFrame, 1, 'zoomed stale reconciliation must keep the same iframe');
    assert.ok(Math.abs(camAfter.k - camBefore.k) / camBefore.k < 0.02, `camera zoom jumped: ${camBefore.k} -> ${camAfter.k}`);
    assert.ok(Math.hypot(camAfter.x - camBefore.x, camAfter.y - camBefore.y) < 5, `camera position jumped: (${camBefore.x},${camBefore.y}) -> (${camAfter.x},${camAfter.y})`);
    await ctx.close();
  });

  await runner.check('a truncated cached Atlas row on disk is discarded and rebuilt cleanly', async () => {
    await srv.stop(false);
    const dbPath = path.join(dir, '.alexandria', 'index.db');
    const db = new DatabaseSync(dbPath);
    try {
      const updated = db.prepare("UPDATE graph_cache SET value_json = substr(value_json, 1, 80) WHERE cache_key LIKE 'shape:atlas%'").run();
      assert.ok(updated.changes >= 1, 'expected at least one cached Atlas row to truncate');
    } finally {
      db.close();
    }
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const rStale = await fetch(`${srv.baseUrl}/api/graph?shape=atlas&stale=1`, { headers: srv.headers });
    assert.equal(rStale.status, 200);
    assert.equal(rStale.headers.get('x-graph-stale'), null, 'truncated cache row must be discarded, not served as stale');
    const graph = await rStale.json();
    assert.ok(Array.isArray(graph.nodes) && graph.nodes.length >= NOTE_COUNT + 2, `expected full rebuilt graph, got ${graph.nodes?.length} nodes`);
  });

  await runner.check('deleting .alexandria/ cache rebuilds Atlas cleanly on next start', async () => {
    await srv.stop(false);
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const res = await fetch(`${srv.baseUrl}/api/graph?shape=atlas&stale=1`, { headers: srv.headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-graph-stale'), null, 'after deleting .alexandria/, cold rebuild must not report stale');
    const graph = await res.json();
    assert.ok(graph.nodes.some((n) => /Offline[- ]Added[- ]Note/i.test(`${n.label || ''} ${n.id || ''}`)), 'rebuilt graph includes Offline Added Note');
    assert.ok(graph.nodes.some((n) => /Live[- ]Diff[- ]Note/i.test(`${n.label || ''} ${n.id || ''}`)), 'rebuilt graph includes Live Diff Note');
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
