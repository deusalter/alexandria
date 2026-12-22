#!/usr/bin/env node
// Cached, incremental, grouped & thinned knowledge graph + /api/graph & /api/links tests.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { getCachedGraph, getLinksForRef } from '../server/graph-cache.mjs';
import { buildRealGraph, graphToTyped } from '../server/graph-real.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter, createMemoryEntry } from '../server/writes.mjs';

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

async function writeBook(archiveDir, id, title, author, subjects, chapters) {
  const dir = path.join(archiveDir, 'books', id);
  await atomicWriteJson(path.join(dir, 'meta.json'), {
    id,
    title,
    short: title,
    author,
    year: 1850,
    subjects,
  });
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    await atomicWriteJson(path.join(dir, 'text', `${String(i + 1).padStart(3, '0')}.json`), {
      id: ch.id,
      n: i + 1,
      title: ch.title || `Chapter ${i + 1}`,
      blocks: ch.blocks.map((text, bi) => ({ id: `${ch.id}:${bi + 1}`, n: bi + 1, text })),
      footnotes: [],
    });
  }
}

async function run() {
  const tmpEmpty = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-gcache-empty-'));
  const tmpSmall = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-gcache-small-'));
  const tmpLarge = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-gcache-large-'));
  let srvSmall = null;
  let srvLarge = null;

  try {
    // 1. Empty archive safe on GET /api/graph and GET /api/links
    await check('empty archive returns empty graph and empty links cleanly', async () => {
      await ensureArchiveLayout(tmpEmpty);
      const g = await getCachedGraph(tmpEmpty);
      assert.equal(g.nodes.length, 0);
      assert.equal(g.edges.length, 0);
      assert.equal(g.clusters.length, 0);
      assert.equal(g.left.chapters, 0);
      assert.equal(g.rule, null);
      const links = await getLinksForRef(tmpEmpty, 'w-missing');
      assert.deepEqual(links, []);
    });

    // 2. Cache hit speed, 1-book incremental update, position stability, and GET /api/links densest-block spans
    await check('graph cache reuses SQLite cache, preserves node positions when 1 book is added, and serves /api/links with densest blocks', async () => {
      await ensureArchiveLayout(tmpSmall);
      await writeBook(tmpSmall, 'w-whaling', 'Whaling Logs', 'Herman Melville', ['Maritime'], [
        {
          id: 't-whaling-1',
          title: 'Harpoon Watch',
          blocks: [
            'The crew cleaned the deck at dawn.',
            'Leviathan harpoon ambergris cetacean pelagic sounding across the fathomless reef.',
          ],
        },
        {
          id: 't-whaling-2',
          title: 'Second Watch',
          blocks: ['Quiet ocean swell under pale cirrus clouds.'],
        },
      ]);
      await writeBook(tmpSmall, 'w-voyage', 'Pelagic Voyage', 'Jules Verne', ['Maritime'], [
        {
          id: 't-voyage-1',
          title: 'Deep Current',
          blocks: [
            'We stowed provisions in the hold.',
            'Charts marked leviathan harpoon ambergris cetacean pelagic trenches near the ridge.',
          ],
        },
      ]);
      await createAnnotation(tmpSmall, {
        textId: 't-whaling-1',
        block: 2,
        start: 0,
        end: 17,
        quote: 'Leviathan harpoon',
        kind: 'note',
        note: 'Compare with Pelagic Voyage.',
      });

      const g1 = await getCachedGraph(tmpSmall);
      assert.ok(g1.edges.some((e) => e.kind === 'bridges' || e.kind === 'echoes'), 'Expected cross-work vocabulary link');

      // Warm cache hit should stay responsive and identical
      const warmLimit = 10_000;
      const t0 = performance.now();
      const g1Cached = await getCachedGraph(tmpSmall);
      const warmMs = performance.now() - t0;
      assert.equal(g1Cached.nodes.length, g1.nodes.length);
      assert.ok(warmMs < warmLimit, `Expected cache hit without hanging, took ${Math.round(warmMs)} ms (limit ${warmLimit} ms)`);

      const posBefore = new Map(g1.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));

      // Add a 3rd book and verify existing node positions stay put
      await writeBook(tmpSmall, 'w-desert', 'Desert Caravan', 'B. Nomad', ['Travel'], [
        {
          id: 't-desert-1',
          title: 'Dune Crossing',
          blocks: ['Sandstone ridges shimmered beneath the dry meridian heat.'],
        },
      ]);
      const g2 = await getCachedGraph(tmpSmall);
      assert.ok(g2.nodes.some((n) => n.id === 'w-desert'), 'Expected newly added book in graph');
      for (const [id, before] of posBefore) {
        const after = g2.nodes.find((n) => n.id === id);
        assert.ok(after, `Existing node ${id} disappeared`);
        assert.equal(after.x, before.x, `Node ${id} x moved from ${before.x} to ${after.x}`);
        assert.equal(after.y, before.y, `Node ${id} y moved from ${before.y} to ${after.y}`);
      }

      // Check HTTP GET /api/graph and GET /api/links
      srvSmall = await startServer({ archiveDir: tmpSmall, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srvSmall.port}`;
      const smallHeaders = { 'X-Alexandria-Token': srvSmall.token };

      const gHttp = await (await fetch(`${base}/api/graph`, { headers: smallHeaders })).json();
      assert.equal(gHttp.nodes.length, g2.nodes.length);

      const linksRes = await fetch(`${base}/api/links?ref=t-whaling-1`, { headers: smallHeaders });
      assert.equal(linksRes.status, 200);
      const links = await linksRes.json();
      assert.ok(links.length >= 2, `Expected note + cross-work link, got ${links.length}`);
      assert.ok(links.every((l) => l.kind !== 'contains'), 'GET /api/links must exclude chapter-of contains links');

      const vocabLink = links.find((l) => l.kind === 'bridges' || l.kind === 'echoes');
      assert.ok(vocabLink, 'Expected cross-work vocabulary link from GET /api/links');
      assert.equal(vocabLink.here.ref, 't-whaling-1:2', `Expected densest block t-whaling-1:2, got ${vocabLink.here.ref}`);
      assert.equal(vocabLink.there.ref, 't-voyage-1:2', `Expected densest block t-voyage-1:2, got ${vocabLink.there.ref}`);
      assert.ok(vocabLink.here.quote.length > 0 && vocabLink.there.quote.length > 0, 'Expected non-empty quotes on both ends');

      const badRef = await fetch(`${base}/api/links`, { headers: smallHeaders });
      assert.equal(badRef.status, 400);
    });

    // 3. Large archive (> 36 books, > 6,000 chapters): <= 36 groups, <= 6,000 nodes, <= 20,000 edges,
    //    notes/drafts/memories never dropped, rule + left.chapters present, and ?group=<id> shows full group
    await check('large archive groups to <= 36 clusters, thins chapters to <= 6000 nodes while keeping all notes/drafts/memories, and drills down via ?group=', async () => {
      await ensureArchiveLayout(tmpLarge);
      const authors = ['Author Alpha', 'Author Beta', 'Author Gamma', 'Author Delta', 'Author Epsilon'];
      const subjects = ['Navigation', 'Botany', 'Astronomy', 'Geology', 'Optics'];

      // 60 books × 110 chapters = 6,600 chapters (> 6,000 nodes before thinning, > 36 books before grouping)
      const bookTasks = [];
      for (let b = 0; b < 60; b++) {
        const wid = `w-bulk-${String(b + 1).padStart(3, '0')}`;
        const chapters = [];
        for (let c = 0; c < 110; c++) {
          chapters.push({
            id: `t-bulk-${String(b + 1).padStart(3, '0')}-${c + 1}`,
            title: `Chapter ${c + 1}`,
            blocks: [`Observations on ${subjects[b % subjects.length].toLowerCase()} in ledger ${b + 1} entry ${c + 1}.`],
          });
        }
        bookTasks.push(
          writeBook(tmpLarge, wid, `Bulk Volume ${b + 1}`, authors[b % authors.length], [subjects[b % subjects.length]], chapters)
        );
      }
      await Promise.all(bookTasks);

      // Add human note, manuscript chapter, and memory — none may EVER be dropped by thinning
      const ann = await createAnnotation(tmpLarge, {
        textId: 't-bulk-001-110',
        block: 1,
        start: 0,
        end: 12,
        quote: 'Observations',
        kind: 'note',
        note: 'Important note on last chapter.',
      });
      const ms = await createManuscript(tmpLarge, { title: 'Personal Essay', kind: 'essay' });
      await saveManuscriptChapter(tmpLarge, ms.manuscript.id, 1, { title: 'Opening', text: 'Never drop drafts.' });
      const mem = await createMemoryEntry(tmpLarge, { date: '2026-12-21', title: 'Winter Log', body: 'Never drop memories.' });

      srvLarge = await startServer({ archiveDir: tmpLarge, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srvLarge.port}`;
      const largeHeaders = { 'X-Alexandria-Token': srvLarge.token };

      const g = await (await fetch(`${base}/api/graph`, { headers: largeHeaders })).json();
      assert.ok(g.clusters.length <= 36, `Expected <= 36 clusters, got ${g.clusters.length}`);
      assert.ok(g.nodes.length <= 6000, `Expected <= 6000 nodes, got ${g.nodes.length}`);
      assert.ok(g.edges.length <= 20000, `Expected <= 20000 edges, got ${g.edges.length}`);
      assert.ok(typeof g.rule === 'string' && g.rule.length > 10, 'Expected plain-sentence graph.rule');
      assert.ok(g.left && g.left.chapters > 0, `Expected thinned chapters count > 0, got ${JSON.stringify(g.left)}`);
      assert.equal(g.stats.synthetic, 0);

      // Verify typed arrays stay valid (Uint8Array cluster index < 36)
      const typed = graphToTyped(g);
      assert.equal(typed.clusterCount, g.clusters.length);
      assert.equal(typed.nodeCount, g.nodes.length);

      // Verify human note, manuscript + scene, memory, and annotated chapter were NOT dropped
      const nodeIds = new Set(g.nodes.map((n) => n.id));
      assert.ok(nodeIds.has(ann.annotation.id), 'Human annotation was dropped during thinning');
      assert.ok(nodeIds.has('t-bulk-001-110'), 'Annotated chapter was dropped during thinning');
      assert.ok(nodeIds.has(ms.manuscript.id), 'Manuscript was dropped during thinning');
      assert.ok(nodeIds.has(`${ms.manuscript.id}/01`), 'Manuscript chapter was dropped during thinning');
      assert.ok(nodeIds.has(mem.entry.id), 'Human memory was dropped during thinning');

      // Drill down into one multi-book group via GET /api/graph?group=<id>
      const multiGroup = g.clusters.find((c) => Array.isArray(c.workIds) && c.workIds.length >= 2);
      assert.ok(multiGroup, 'Expected at least one multi-book group');
      const sub = await (await fetch(`${base}/api/graph?group=${encodeURIComponent(multiGroup.id)}`, { headers: largeHeaders })).json();
      assert.equal(sub.left.chapters, 0, 'Group drill-down must return full unthinned contents');
      const subNodeIds = new Set(sub.nodes.map((n) => n.id));
      for (const wid of multiGroup.workIds) {
        assert.ok(subNodeIds.has(wid), `Group drill-down missing member book ${wid}`);
      }
      assert.ok(sub.nodes.length >= multiGroup.workIds.length * 110, 'Group drill-down missing chapters');

      const missingGrp = await fetch(`${base}/api/graph?group=no-such-group`, { headers: largeHeaders });
      assert.equal(missingGrp.status, 404);

      // Lean corpus stays compact (< 300 KB) and mode=graph serves cached thinned graph + node openings
      const leanRes = await fetch(`${base}/api/corpus.js?mode=lean`, { headers: largeHeaders });
      assert.equal(leanRes.status, 200);
      const leanText = await leanRes.text();
      assert.ok(leanText.length < 300 * 1024, `Expected ultra-lean corpus.js < 300 KB for 60 books, got ${leanText.length} bytes`);

      const graphModeRes = await fetch(`${base}/api/corpus.js?mode=graph`, { headers: largeHeaders });
      assert.equal(graphModeRes.status, 200);
      const graphModeText = await graphModeRes.text();
      assert.ok(graphModeText.includes('PRECOMPUTED_GRAPH'), 'Expected mode=graph to embed cached graph');
    });

    // 4. Strict <= 6,000 node cap even with 500 books + 5,000 book annotations (prioritizing written notes over bare highlights)
    await check('buildRealGraph stays <= 6,000 nodes with 500 books and 5,000 book annotations, keeping written notes before bare highlights', async () => {
      const works = [];
      const texts = [];
      const annotations = [];
      const memories = [];
      for (let w = 1; w <= 500; w++) {
        const wid = `w-heavy-${w}`;
        works.push({ id: wid, title: `Heavy Book ${w}`, short: `Heavy ${w}`, author: `Author ${w % 30}`, year: 1850 + (w % 150) });
        for (let c = 1; c <= 4; c++) {
          texts.push({ id: `t-heavy-${w}-${c}`, workId: wid, title: `Chapter ${c}`, short: `Ch ${c}`, n: c });
        }
      }
      for (let m = 1; m <= 60; m++) {
        memories.push({ id: `h-mem-${m}`, title: `Memory ${m}`, date: '2026-01-01' });
      }
      for (let i = 1; i <= 5000; i++) {
        const w = ((i - 1) % 500) + 1;
        const c = ((i - 1) % 4) + 1;
        const isWritten = i <= 1500;
        const linkTarget = i <= 10 ? `t-heavy-${((w + 7) % 500) + 1}-1:4` : null;
        annotations.push({
          id: `a-heavy-${i}`,
          workId: `w-heavy-${w}`,
          textId: `t-heavy-${w}-${c}`,
          target: `t-heavy-${w}-${c}:${(i % 10) + 1}`,
          kind: isWritten ? 'note' : 'highlight',
          date: isWritten ? '2026-02-01' : '2026-01-15',
          quote: `Quoted line ${i}`,
          note: isWritten ? `Written marginalia ${i}` : '',
          ...(linkTarget ? { links: [linkTarget] } : {}),
        });
      }

      const g = buildRealGraph(
        { meta: { today: '2026-12-21' }, works, texts, annotations, manuscripts: [], memories, agents: [], summons: [], discoveries: [] },
        { seed: 1, maxClusters: 36, maxNodes: 6000, maxEdges: 20000 }
      );
      assert.ok(g.clusters.length <= 36, `Expected <= 36 clusters, got ${g.clusters.length}`);
      assert.ok(g.nodes.length <= 6000, `Expected <= 6000 nodes, got ${g.nodes.length}`);
      assert.ok(g.edges.length <= 20000, `Expected <= 20000 edges, got ${g.edges.length}`);
      assert.ok(g.left && g.left.annotations > 0, `Expected left.annotations > 0, got ${JSON.stringify(g.left)}`);
      assert.ok(g.rule && /highlights\/marks thinned/i.test(g.rule), `Expected rule mentioning thinned highlights, got: ${g.rule}`);

      const nodeIds = new Set(g.nodes.map((n) => n.id));
      for (let i = 1; i <= 1500; i++) {
        assert.ok(nodeIds.has(`a-heavy-${i}`), `Written note a-heavy-${i} must be kept ahead of bare highlights`);
      }
      for (let m = 1; m <= 60; m++) {
        assert.ok(nodeIds.has(`h-mem-${m}`), `Memory h-mem-${m} must be kept`);
      }
      // Explicit annotation.links to paragraph targets must survive even when paragraph nodes collapse
      const noteLinkEdges = g.edges.filter((e) => typeof e.why === 'string' && e.why.startsWith('Linked in your note '));
      assert.equal(noteLinkEdges.length, 10, `Expected all 10 explicit annotation.links edges preserved, got ${noteLinkEdges.length}`);
      const typed = graphToTyped(g);
      assert.equal(typed.nodeCount, g.nodes.length);

      // Verify loadGraphArchiveInputs preserves annotation.links through SQLite GET /api/graph
      const lBase = `http://127.0.0.1:${srvLarge.port}`;
      const lHeaders = { 'X-Alexandria-Token': srvLarge.token };
      const linkedAnnRes = await fetch(`${lBase}/api/annotations`, {
        method: 'POST',
        headers: { ...lHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textId: 't-bulk-001-1',
          target: 't-bulk-001-1:1',
          quote: 'First passage',
          note: 'Cross-referenced in SQLite graph',
          links: ['t-bulk-002-1:1'],
        }),
      });
      assert.equal(linkedAnnRes.status, 201);
      const linkedAnn = await linkedAnnRes.json();
      const gWithLink = await (await fetch(`${lBase}/api/graph`, { headers: lHeaders })).json();
      assert.ok(
        gWithLink.edges.some((e) => e.why === `Linked in your note ${linkedAnn.annotation.id}`),
        'Expected SQLite-backed GET /api/graph to preserve annotation.links edges'
      );
    });
  } finally {
    if (srvSmall) await srvSmall.close().catch(() => {});
    if (srvLarge) await srvLarge.close().catch(() => {});
    await fs.rm(tmpEmpty, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpSmall, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpLarge, { recursive: true, force: true }).catch(() => {});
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
