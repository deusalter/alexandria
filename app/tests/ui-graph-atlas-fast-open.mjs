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
