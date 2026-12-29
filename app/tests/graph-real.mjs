#!/usr/bin/env node
// Real-archive knowledge graph test suite.
// Builds the graph for an empty archive, one book, and the ten-book dev archive;
// checks CORPUS.md section 8 fields, node-id resolution, cross-work edge reasons,
// typed arrays from graphToTyped, static.mjs corpus substitution, and timing.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { buildCorpusData, buildCorpusScript } from '../server/corpus.mjs';
import { buildRealGraph, graphToTyped, GRAPH_TYPES, GRAPH_EDGE_KINDS, GRAPH_PROVENANCES } from '../server/graph-real.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter, createMemoryEntry } from '../server/writes.mjs';
import { startServer } from '../server/index.mjs';
import { createSampleEpub, launchBrowser } from './ui-harness.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const DEV_ARCHIVE = path.join(APP_DIR, 'dev-archive');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

function evalCorpus(code) {
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'api-corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

function assertGraphShape(g, t, label) {
  assert.ok(g && typeof g === 'object', `${label}: graph is not an object`);
  assert.ok(Array.isArray(g.nodes), `${label}: nodes not array`);
  assert.ok(Array.isArray(g.edges), `${label}: edges not array`);
  assert.ok(Array.isArray(g.clusters), `${label}: clusters not array`);
  assert.deepEqual(Array.from(g.types), GRAPH_TYPES, `${label}: types enum mismatch`);
  assert.deepEqual(Array.from(g.edgeKinds), GRAPH_EDGE_KINDS, `${label}: edgeKinds enum mismatch`);
  assert.deepEqual(Array.from(g.provenances), GRAPH_PROVENANCES, `${label}: provenances enum mismatch`);

  // Check stats finite
  const s = g.stats;
  assert.ok(s && typeof s === 'object', `${label}: missing stats`);
  assert.equal(s.nodes, g.nodes.length, `${label}: stats.nodes mismatch`);
  assert.equal(s.edges, g.edges.length, `${label}: stats.edges mismatch`);
  assert.equal(s.clusters, g.clusters.length, `${label}: stats.clusters mismatch`);
  assert.equal(s.real, g.nodes.length, `${label}: stats.real should equal total nodes`);
  assert.equal(s.synthetic, 0, `${label}: stats.synthetic must be 0`);
  for (const k of ['edgesPerNode', 'avgDegree', 'medianDegree', 'p90Degree', 'p99Degree', 'maxDegree', 'isolated', 'interClusterRatio', 'largestCluster', 'smallestCluster', 'ms']) {
    assert.ok(typeof s[k] === 'number' && Number.isFinite(s[k]), `${label}: stats.${k} not finite (${s[k]})`);
  }
  assert.ok(Array.isArray(s.yearRange) && s.yearRange.length === 2 && Number.isFinite(s.yearRange[0]) && Number.isFinite(s.yearRange[1]), `${label}: stats.yearRange invalid`);

  // Check every cluster field
  for (let ci = 0; ci < g.clusters.length; ci++) {
    const c = g.clusters[ci];
    assert.equal(c.index, ci, `${label}: cluster.index mismatch at ${ci}`);
    assert.ok(typeof c.id === 'string' && c.id.length > 0, `${label}: cluster.id empty`);
    assert.ok(typeof c.name === 'string' && c.name.length > 0, `${label}: cluster.name empty`);
    assert.ok(c.motif === null || typeof c.motif === 'string', `${label}: cluster.motif invalid`);
    assert.ok(typeof c.size === 'number' && c.size >= 0, `${label}: cluster.size invalid`);
    assert.ok(Array.isArray(c.keywords), `${label}: cluster.keywords not array`);
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.r) && c.r > 0, `${label}: cluster geometry non-finite`);
  }

  // Check every node field
  const typeSet = new Set(GRAPH_TYPES);
  const provSet = new Set(GRAPH_PROVENANCES);
  for (let i = 0; i < g.nodes.length; i++) {
    const n = g.nodes[i];
    assert.equal(n.index, i, `${label}: node.index mismatch at ${i}`);
    assert.ok(typeof n.id === 'string' && n.id.length > 0, `${label}: node.id invalid`);
    assert.equal(n.ref, n.id, `${label}: node.ref must equal real node.id (${n.id})`);
    assert.ok(typeof n.label === 'string' && n.label.length > 0, `${label}: node.label invalid`);
    assert.ok(!/\bundefined\b|\bnull\b/i.test(n.label), `${label}: node.label has undefined/null (${n.label})`);
    assert.ok(typeSet.has(n.type), `${label}: unknown node.type ${n.type}`);
    assert.ok(provSet.has(n.provenance), `${label}: unknown node.provenance ${n.provenance}`);
    assert.ok(Number.isInteger(n.cluster) && n.cluster >= 0 && n.cluster < g.clusters.length, `${label}: node.cluster out of bounds (${n.cluster})`);
    assert.ok(Number.isFinite(n.weight) && n.weight >= 0 && n.weight <= 1, `${label}: node.weight invalid (${n.weight})`);
    assert.ok(Number.isInteger(n.year), `${label}: node.year not integer (${n.year})`);
    assert.ok(Number.isInteger(n.degree) && n.degree >= 0, `${label}: node.degree invalid`);
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), `${label}: node coords non-finite`);
  }

  // Check every edge field
  const kindSet = new Set(GRAPH_EDGE_KINDS);
  for (let i = 0; i < g.edges.length; i++) {
    const e = g.edges[i];
    assert.ok(Number.isInteger(e.source) && e.source >= 0 && e.source < g.nodes.length, `${label}: edge.source out of bounds`);
    assert.ok(Number.isInteger(e.target) && e.target >= 0 && e.target < g.nodes.length, `${label}: edge.target out of bounds`);
    assert.notEqual(e.source, e.target, `${label}: self-loop at edge ${i}`);
    assert.ok(kindSet.has(e.kind), `${label}: unknown edge.kind ${e.kind}`);
    assert.ok(provSet.has(e.provenance), `${label}: unknown edge.provenance ${e.provenance}`);
    assert.ok(Number.isFinite(e.weight) && e.weight > 0, `${label}: edge.weight invalid`);
    assert.ok(Number.isFinite(e.confidence) && e.confidence >= 0 && e.confidence <= 1, `${label}: edge.confidence invalid`);
  }

  // Check typed arrays from graphToTyped
  const N = g.nodes.length;
  const E = g.edges.length;
  assert.equal(t.nodeCount, N, `${label}: typed.nodeCount mismatch`);
  assert.equal(t.edgeCount, E, `${label}: typed.edgeCount mismatch`);
  assert.equal(t.clusterCount, g.clusters.length, `${label}: typed.clusterCount mismatch`);
  const isTyped = (v, name, len) => v && v.constructor && v.constructor.name === name && v.length === len;
  assert.ok(isTyped(t.edges, 'Uint32Array', E * 2), `${label}: typed.edges invalid`);
  assert.ok(isTyped(t.edgeKind, 'Uint8Array', E), `${label}: typed.edgeKind invalid`);
  assert.ok(isTyped(t.edgeProvenance, 'Uint8Array', E), `${label}: typed.edgeProvenance invalid`);
  assert.ok(isTyped(t.edgeWeight, 'Float32Array', E), `${label}: typed.edgeWeight invalid`);
  assert.ok(isTyped(t.edgeConfidence, 'Float32Array', E), `${label}: typed.edgeConfidence invalid`);
  assert.ok(isTyped(t.nodeType, 'Uint8Array', N), `${label}: typed.nodeType invalid`);
  assert.ok(isTyped(t.nodeCluster, 'Uint8Array', N), `${label}: typed.nodeCluster invalid`);
  assert.ok(isTyped(t.nodeProvenance, 'Uint8Array', N), `${label}: typed.nodeProvenance invalid`);
  assert.ok(isTyped(t.nodeWeight, 'Float32Array', N), `${label}: typed.nodeWeight invalid`);
  assert.ok(isTyped(t.nodeYear, 'Uint16Array', N), `${label}: typed.nodeYear invalid`);
  assert.ok(isTyped(t.nodeDegree, 'Uint16Array', N), `${label}: typed.nodeDegree invalid`);
  assert.ok(isTyped(t.positions, 'Float32Array', N * 2), `${label}: typed.positions invalid`);
  assert.ok(isTyped(t.adjOffsets, 'Uint32Array', N + 1), `${label}: typed.adjOffsets invalid`);
  assert.ok(isTyped(t.adjNeighbors, 'Uint32Array', E * 2), `${label}: typed.adjNeighbors invalid`);
  assert.ok(isTyped(t.adjEdges, 'Uint32Array', E * 2), `${label}: typed.adjEdges invalid`);
  assert.equal(t.adjOffsets[N], E * 2, `${label}: CSR adjOffsets[N] !== 2*E`);
}

async function run() {
  const tmpEmpty = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-empty-'));
  const tmpOne = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-one-'));
  let srv = null;

  try {
    // 1. Empty archive
    await check('empty archive produces zero invented nodes/edges/clusters with valid typed arrays', async () => {
      await ensureArchiveLayout(tmpEmpty);
      const data = await buildCorpusData(tmpEmpty);
      const g = buildRealGraph(data, { seed: 1 });
      const t = graphToTyped(g);
      assertGraphShape(g, t, 'empty');
      assert.equal(g.nodes.length, 0);
      assert.equal(g.edges.length, 0);
      assert.equal(g.clusters.length, 0);
      assert.equal(g.stats.synthetic, 0);
    });

    // 2. One-book archive with a note, a manuscript + chapter, and a memory entry
    await check('one-book archive + note + manuscript + memory resolves all ids and notes pull passages', async () => {
      await ensureArchiveLayout(tmpOne);
      const epubBuf = createSampleEpub();
      const imp = await importEpubBuffer(tmpOne, epubBuf, 'northern-soundings.epub');
      const firstTextId = imp.texts[0];
      await createAnnotation(tmpOne, {
        textId: firstTextId,
        block: 1,
        start: 0,
        end: 20,
        quote: 'Every coast begins w',
        kind: 'note',
        note: 'Opening datum mark.',
      });
      const ms = await createManuscript(tmpOne, { title: 'Field Notes', kind: 'novel' });
      await saveManuscriptChapter(tmpOne, ms.manuscript.id, 1, {
        title: 'Benchmarks',
        text: 'Salt and stone along the coast.',
      });
      await createMemoryEntry(tmpOne, {
        date: '2026-12-20',
        title: 'Harbour walk',
        body: 'Checked the benchmark above the pier.',
      });

      const script = await buildCorpusScript(tmpOne);
      const A = evalCorpus(script);
      const g = A.makeGraph({ nodes: 5000, seed: 1 });
      const t = A.graphToTyped(g);
      assertGraphShape(g, t, 'one-book');

      // Every node id must resolve via A.get(id)
      for (const nd of g.nodes) {
        assert.ok(A.get(nd.id) !== null, `Node id ${nd.id} did not resolve in A.get()`);
      }

      // Must contain work, marked chapter + marked block (unmarked chapter stays in workChapters), note, manuscript, scene, and memory
      assert.equal(g.stats.byType.work, 2, 'Expected 1 book + 1 manuscript work');
      assert.ok(g.stats.byType.passage >= 2, 'Expected marked chapter + marked block');
      assert.equal(g.workChapters[imp.work.id]?.length, 2, 'Expected all 2 chapters recorded in workChapters');
      assert.equal(g.stats.byType.note, 1, 'Expected 1 annotation note');
      assert.equal(g.stats.byType.scene, 1, 'Expected 1 manuscript chapter scene');
      assert.equal(g.stats.byType.memory, 1, 'Expected 1 memory node');
      assert.equal(g.clusters.length, 3, 'Expected 3 clusters: book + manuscript + daybook');
      // Each manuscript stands as its own work cluster (ordered by recency at the centre); the days are called as in Notes.
      const called = (graph) => ['c-manuscripts', 'c-memory'].map((id) => graph.clusters.find((c) => c.id === id)?.name), data = await buildCorpusData(tmpOne), [novel] = data.manuscripts;
      assert.deepEqual(called(g), [novel.title, 'Daybook']);
      const twoMs = buildRealGraph({ ...data, manuscripts: [novel, { ...novel, id: 'ms-second', title: 'Second', chapters: [], characters: [] }] }, { seed: 1 });
      assert.deepEqual(called(twoMs), [novel.title, 'Daybook']);
      assert.deepEqual(twoMs.clusters.filter((c) => c.ownWork).map((c) => c.name), [novel.title, 'Second']);
      assert.ok(g.edges.some((e) => e.kind === 'annotates'), 'Missing annotates edge');
      assert.ok(g.edges.some((e) => e.kind === 'contains'), 'Missing contains edge');
    });

    // 3. Ten-book dev archive: shape, id resolution, cross-work edge reasons, determinism, timing
    let devGraph1 = null;
    await check('ten-book dev archive builds quickly with exact real shape and all ids resolving', async () => {
      const data = await buildCorpusData(DEV_ARCHIVE);
      // Generous limit that catches a hang or algorithmic blowup without flaking on busy shared runners.
      const limit = 15_000;
      // Other work on the computer can slow one build down, so a build over the limit gets two more tries.
      let g; let elapsed = Infinity;
      for (let i = 0; i < 3 && elapsed >= limit; i++) {
        const t0 = performance.now();
        g = buildRealGraph(data, { seed: 1 });
        elapsed = performance.now() - t0;
      }
      assert.ok(elapsed < limit, `buildRealGraph took ${elapsed.toFixed(1)} ms (limit ${limit} ms)`);
      const t = graphToTyped(g);
      assertGraphShape(g, t, 'dev-10');
      devGraph1 = g;

      // Also verify through /api/corpus.js runtime A.get()
      const script = await buildCorpusScript(DEV_ARCHIVE);
      const A = evalCorpus(script);
      const gClient = A.makeGraph({ nodes: 5000, seed: 1 });
      assert.equal(gClient.nodes.length, g.nodes.length, 'Client makeGraph node count mismatch');
      assert.equal(gClient.edges.length, g.edges.length, 'Client makeGraph edge count mismatch');
      assert.equal(gClient.clusters.length, 10, `Expected 10 work clusters, got ${gClient.clusters.length}`);
      const expectedRealNodes = data.works.length + data.texts.length;
      assert.equal(gClient.nodes.length, expectedRealNodes, `Expected ${expectedRealNodes} real nodes (works + chapters), got ${gClient.nodes.length}`);
      assert.ok(data.texts.length >= 600, `Expected >= 600 chapters across 10 starter books, got ${data.texts.length}`);

      for (const nd of gClient.nodes) {
        assert.ok(A.get(nd.id) !== null, `Dev node id ${nd.id} did not resolve in A.get()`);
      }

      // Real dates (no fake 2011..2026 dates on 19th-century books; Phaedrus is -370, Moby-Dick is 1851)
      const ph = gClient.nodes.find((n) => n.id === 'w-phaedrus');
      const md = gClient.nodes.find((n) => n.id === 'w-moby-dick');
      assert.equal(ph?.year, -370, `Expected Phaedrus year -370, got ${ph?.year}`);
      assert.equal(md?.year, 1851, `Expected Moby-Dick year 1851, got ${md?.year}`);
      assert.equal(t.nodeYear[ph.index], 0, 'Expected BC year clamped to 0 in Uint16Array');
    });

    // 4. Every cross-work edge carries a non-empty reason (`why`)
    await check('every cross-work edge in ten-book archive carries an explicit non-empty why reason', async () => {
      assert.ok(devGraph1, 'devGraph1 not built');
      const cross = devGraph1.edges.filter(
        (e) => devGraph1.nodes[e.source].cluster !== devGraph1.nodes[e.target].cluster
      );
      assert.ok(cross.length >= 10, `Expected >= 10 cross-work edges, got ${cross.length}`);
      for (const e of cross) {
        assert.ok(typeof e.why === 'string' && e.why.trim().length > 10, `Cross-work edge missing why: ${JSON.stringify(e)}`);
      }
      assert.ok(cross.some((e) => e.kind === 'bridges'), 'Expected at least one bridges edge across works');
    });

    // 5. Determinism across runs
    await check('buildRealGraph is strictly deterministic for the same archive and seed', async () => {
      const data = await buildCorpusData(DEV_ARCHIVE);
      const a = buildRealGraph(data, { seed: 1 });
      const b = buildRealGraph(data, { seed: 1 });
      assert.deepEqual(a.nodes, b.nodes, 'Nodes differed between identical runs');
      assert.deepEqual(a.edges, b.edges, 'Edges differed between identical runs');
      assert.deepEqual(a.clusters, b.clusters, 'Clusters differed between identical runs');
    });

    // 6. All five graph pages load the real archive
    await check('all 5 graph pages load /api/corpus.js and nothing from the prototypes', async () => {
      srv = await startServer({ archiveDir: DEV_ARCHIVE, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srv.port}`;
      for (const gid of ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']) {
        const liveRes = await fetch(`${base}/ui/graphs/${gid}/index.html?embed=1&hosted=1`, {
          headers: { 'X-Alexandria-Token': srv.token },
        });
        assert.equal(liveRes.status, 200, `${gid} live status ${liveRes.status}`);
        const liveHtml = await liveRes.text();
        assert.ok(
          liveHtml.includes('<script src="/api/corpus.js?mode=graph"></script>'),
          `${gid} live HTML missing /api/corpus.js?mode=graph`
        );
        assert.ok(!liveHtml.includes('corpus.all.js'), `${gid} live HTML still references corpus.all.js`);
      }
    });

    // 7. Live shell graph place: menu only offers live WebGL graphs, all themes default to them, graph.open routes properly
    await check('live shell graph menu excludes sample direction graphs, defaults all themes to WebGL graphs, and opens real targets', async () => {
      const srvOne = await startServer({ archiveDir: tmpOne, port: 0, host: '127.0.0.1' });
      const browser = await launchBrowser();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 740 } });
        await ctx.addInitScript(({ token, origin }) => {
          if (window.location.origin === origin) {
            window.localStorage.setItem('alexandria.token', token);
          }
        }, { token: srvOne.token, origin: `http://127.0.0.1:${srvOne.port}` });
        const page = await ctx.newPage();
        const errs = [];
        page.on('pageerror', (e) => errs.push(e.message));

        await page.goto(`http://127.0.0.1:${srvOne.port}/ui/index.html?theme=mordant&nohint&fresh#graph`, { waitUntil: 'load' });
        await page.waitForSelector('.gfoot-which', { timeout: 8000 });
        await page.locator('.gfoot-which').click();
        await page.waitForSelector('.mind-menu', { timeout: 4000 });

        const menuInfo = await page.evaluate(async () => {
          const { GRAPHS } = await import('/ui/js/places/graph.js');
          const opts = [...document.querySelectorAll('.mind-menu button')].map((b) => Object.values(GRAPHS).find((g) => g.name === b.textContent)?.id);
          const { themes } = await import('/ui/js/themes.js');
          const themeDefaults = Object.fromEntries(Object.values(themes).map((t) => [t.id, t.graph]));
          return { opts, themeDefaults };
        });

        assert.deepEqual(menuInfo.opts.slice().sort(), ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet']);
        assert.equal(Object.keys(menuInfo.themeDefaults).length, 11);
        for (const [tid, gid] of Object.entries(menuInfo.themeDefaults)) {
          assert.ok(menuInfo.opts.includes(gid), `Theme ${tid} opens a graph that is not in the menu: ${gid}`);
        }

        // Verify graph.open routing for book, chapter, note, manuscript, and memory
        const routes = await page.evaluate(async () => {
          const { graphHost } = await import('/ui/js/places/graph.js');
          const A = window.ALEXANDRIA;
          const workId = A.works[0].id;
          const textId = A.texts[0].id;
          const annId = A.annotations[0].id;
          const msId = A.manuscripts[0].id;
          const memId = A.memories[0].id;
          const results = {};
          for (const [key, id] of [['work', workId], ['text', textId], ['annotation', annId], ['manuscript', msId], ['memory', memId]]) {
            location.hash = '#graph';
            await new Promise((r) => setTimeout(r, 80));
            const win = graphHost.win();
            // Dispatch message event as if sent by the active graph iframe
            window.dispatchEvent(new MessageEvent('message', { data: { type: 'graph.open', id }, source: win }));
            await new Promise((r) => setTimeout(r, 80));
            results[key] = location.hash;
          }
          return results;
        });

        assert.ok(routes.work.startsWith('#reader/'), `Expected work to open Reader, got ${routes.work}`);
        assert.ok(routes.text.startsWith('#reader/'), `Expected chapter to open Reader, got ${routes.text}`);
        assert.ok(/^#reader\/.*at=/.test(routes.annotation), `Expected a note to open the passage it was written beside, got ${routes.annotation}`);
        assert.ok(routes.manuscript.startsWith('#studio/'), `Expected manuscript to open Studio, got ${routes.manuscript}`);
        assert.ok(routes.memory.startsWith('#human-memory/'), `Expected memory to open Your memory, got ${routes.memory}`);
        assert.equal(errs.length, 0, `Page errors on shell graph place: ${errs.join(' | ')}`);
        await ctx.close();
      } finally {
        await browser.close();
        await srvOne.close();
      }
    });
  } finally {
    if (srv) {
      try { await srv.close(); } catch {}
    }
    try { await fs.rm(tmpEmpty, { recursive: true, force: true }); } catch {}
    try { await fs.rm(tmpOne, { recursive: true, force: true }); } catch {}
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
