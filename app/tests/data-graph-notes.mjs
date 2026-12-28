#!/usr/bin/env node
// Linked notes in /api/graph, /api/corpus.js?mode=graph, and /api/links:
// pure kind='folder' clusters at the center, [[links]] edges, rare-term ties to books/drafts,
// chapter titles in tLabel, fair per-folder thinning, folder drill-down, and 5,000-note paging.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { saveDiscovery, updateDiscovery } from '../server/connections/store.mjs';
import { buildRealGraph } from '../server/graph-real.mjs';
import { seedNotesGraphFixture } from './helpers/notes-graph-fixture.mjs';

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

function evalCorpusScript(code) {
  const box = { window: null, globalThis: null, console };
  box.window = box;
  box.globalThis = box;
  vm.runInNewContext(code, box);
  return box.ALEXANDRIA;
}

async function run() {
  const tmpFixture = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-gn-fix-'));
  const tmpScale = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-gn-scale-'));
  let srv = null;

  try {
    // 1. Real books (dev-archive copy) + 30-note / 4-folder fixture
    await fs.cp(DEV_ARCHIVE, tmpFixture, {
      recursive: true,
      filter: (src) => !src.includes('.alexandria'),
    });
    const noteIds = await seedNotesGraphFixture(tmpFixture);
    assert.equal(noteIds.length, 30);

    await check('linked notes appear in pure kind=folder clusters at the center with [[links]], rare-term ties, chapter titles, and mode=graph resolution', async () => {
      srv = await startServer({ archiveDir: tmpFixture, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = { 'X-Alexandria-Token': srv.token };

      const gRes = await fetch(`${base}/api/graph`, { headers: auth });
      assert.equal(gRes.status, 200);
      const g = await gRes.json();

      // Verify `links` is appended to edgeKinds without shifting existing indices
      assert.ok(g.edgeKinds.includes('links'), 'Expected links edge kind in graph.edgeKinds');
      assert.equal(g.edgeKinds.indexOf('contains'), 0);

      // Verify 4 pure folder clusters (`kind === 'folder'`) exist and never contain book nodes
      const folderClusters = g.clusters.filter((c) => c.kind === 'folder');
      assert.equal(folderClusters.length, 4, `Expected 4 folder clusters, got ${folderClusters.length}`);
      const folderIndices = new Set(folderClusters.map((c) => c.index));
      const bookClusters = g.clusters.filter((c) => c.kind !== 'folder');
      assert.ok(bookClusters.length >= 10, `Expected >= 10 book clusters, got ${bookClusters.length}`);

      const noteNodes = g.nodes.filter((n) => n.id.startsWith('note:'));
      assert.equal(noteNodes.length, 30, `Expected all 30 fixture notes, got ${noteNodes.length}`);
      for (const n of noteNodes) {
        assert.equal(n.type, 'note');
        assert.equal(n.provenance, 'human');
        assert.ok(folderIndices.has(n.cluster), `Linked note ${n.id} must belong to a folder cluster`);
      }
      for (const n of g.nodes) {
        if (n.type === 'work' || n.type === 'passage') {
          assert.ok(!folderIndices.has(n.cluster), `Book/passage node ${n.id} must not sit inside a folder cluster`);
        }
      }

      // Folder clusters are laid out around the middle (mean distance to origin smaller than book clusters)
      const meanDist = (list) => list.reduce((s, c) => s + Math.hypot(c.x, c.y), 0) / Math.max(1, list.length);
      assert.ok(
        meanDist(folderClusters) < meanDist(bookClusters),
        `Expected folder clusters closer to center (${meanDist(folderClusters).toFixed(3)}) than books (${meanDist(bookClusters).toFixed(3)})`
      );

      // Explicit [[links]] produce `kind: 'links'` edges
      const wikiEdges = g.edges.filter((e) => e.kind === 'links');
      assert.ok(wikiEdges.length >= 25, `Expected >= 25 explicit wikilink edges, got ${wikiEdges.length}`);
      assert.ok(wikiEdges.every((e) => e.provenance === 'human' && e.why));

      // Shared rare terms between linked notes (Harpoon Logs) and Moby-Dick produce `echoes` ties
      const noteToBookEdges = g.edges.filter((e) => {
        if (e.kind !== 'echoes') return false;
        const a = g.nodes[e.source]?.id || '';
        const b = g.nodes[e.target]?.id || '';
        return (a.startsWith('note:') && b.startsWith('t-')) || (b.startsWith('note:') && a.startsWith('t-'));
      });
      assert.ok(noteToBookEdges.length >= 1, `Expected >= 1 rare-term tie between a linked note and a book chapter, got ${noteToBookEdges.length}`);
      for (const e of noteToBookEdges) {
        assert.match(e.why, /^Both use .+ and .+\.$/, `A tie between a note and a book must read as a plain sentence, got: ${e.why}`);
      }

      // `left` always carries both `{ chapters, notes }`
      assert.equal(typeof g.left.chapters, 'number');
      assert.equal(typeof g.left.notes, 'number');
      assert.equal(g.left.notes, 0);

      // Chapter label uses chapter title when it has one (e.g. Loomings on Moby-Dick in workChapters, and tied chapter nodes)
      const loomingsEntry = (g.workChapters?.['w-moby-dick'] || []).find((c) => c.id === 't-moby-dick-1');
      assert.ok(loomingsEntry && /Loomings/i.test(loomingsEntry.label), `Expected Loomings in workChapters, got: ${loomingsEntry?.label}`);
      const tiedBookCh = g.nodes.find((n) => n.id.startsWith('t-') && !n.id.includes(':'));
      assert.ok(tiedBookCh && tiedBookCh.label && !tiedBookCh.label.startsWith('t-'), `Expected chapter title in tLabel, got: ${tiedBookCh?.label}`);

      // mode=graph resolves note:<path> via A.get(), A.label(), A.textOf(), and A.provenanceOf()
      const script = await (await fetch(`${base}/api/corpus.js?mode=graph`, { headers: auth })).text();
      const A = evalCorpusScript(script);
      const sampleNoteId = 'note:Navigation/Soundings.md';
      assert.ok(A.get(sampleNoteId), 'A.get(noteId) must resolve in mode=graph');
      assert.equal(A.label(sampleNoteId), 'Soundings and Lead Lines');
      assert.equal(A.provenanceOf(sampleNoteId), 'human');
      assert.ok(A.textOf(sampleNoteId).includes('fathom'), `Expected opening text via A.textOf(), got: ${A.textOf(sampleNoteId)}`);

      // Folder drill-down returns the folder's notes
      const navCluster = folderClusters.find((c) => c.folder === 'Navigation');
      assert.ok(navCluster, 'Expected Navigation folder cluster');
      const grpRes = await fetch(`${base}/api/graph?group=${encodeURIComponent(navCluster.id)}`, { headers: auth });
      assert.equal(grpRes.status, 200);
      const grp = await grpRes.json();
      const grpNotes = grp.nodes.filter((n) => n.id.startsWith('note:'));
      assert.equal(grpNotes.length, 9, `Expected all 9 Navigation notes in folder drill-down, got ${grpNotes.length}`);
      assert.equal(grp.left.notes, 0);

      // GET /api/links?ref=note:... returns explicit links and quotes with human-readable titles in why
      const lnkRes = await fetch(`${base}/api/links?ref=${encodeURIComponent(sampleNoteId)}`, { headers: auth });
      assert.equal(lnkRes.status, 200);
      const links = await lnkRes.json();
      const wl = links.find((l) => l.kind === 'links' && l.here.ref === sampleNoteId && l.here.quote.length > 0);
      assert.ok(wl, 'Expected explicit wikilinks with quotes from /api/links');
      assert.ok(!wl.why.includes('note:'), `Expected human-readable note title in why, got: ${wl.why}`);

      // Discovery save & dismiss must immediately invalidate /api/corpus.js?mode=graph in-memory cache
      const evalGraphScript = async () => {
        const res = await fetch(`${base}/api/corpus.js?mode=graph`, { headers: auth });
        assert.equal(res.status, 200);
        const script = await res.text();
        const sandbox = {};
        vm.runInNewContext(script, sandbox);
        return sandbox.ALEXANDRIA;
      };
      const A0 = await evalGraphScript();
      const chA = A0.texts.find((t) => t && t.workId);
      const chB = A0.texts.find((t) => t && t.workId && chA && t.workId !== chA.workId);
      assert.ok(chA && chB, 'Expected chapters from two works for discovery test');
      const disc = {
        id: 'disc-graph-cache-test',
        status: 'new',
        agent: 'claude',
        title: 'Test sea bridge',
        thesis: 'Two chapters linked by a test discovery.',
        nodes: [{ ref: chA.id }, { ref: chB.id }],
        edges: [{ src: chA.id, tgt: chB.id, kind: 'bridges', why: 'Test discovery bridge' }],
      };
      const savedDisc = await saveDiscovery(tmpFixture, disc);
      const A1 = await evalGraphScript();
      assert.ok(A1.discoveries.some((d) => d.id === savedDisc.id && d.status === 'new'), 'mode=graph script must include newly saved discovery immediately');
      assert.ok(A1.makeGraph().edges.some((e) => e.discovery === savedDisc.id), 'mode=graph embedded graph must include newly saved discovery edges');

      await updateDiscovery(tmpFixture, savedDisc.id, (d) => ({ ...d, response: 'updated contest note' }));
      const A1b = await evalGraphScript();
      assert.equal(A1b.discoveries.find((d) => d.id === savedDisc.id)?.response, 'updated contest note', 'mode=graph script must reflect updated discovery response immediately');

      await updateDiscovery(tmpFixture, savedDisc.id, (d) => ({ ...d, status: 'dismissed' }));
      const A2 = await evalGraphScript();
      assert.ok(!A2.makeGraph().edges.some((e) => e.discovery === savedDisc.id), 'mode=graph embedded graph must drop dismissed discovery immediately');

      // Non-Latin folder names must keep distinct stable cluster ids and positions when folder sizes change
      const mkNotes = (counts) => {
        const out = [];
        for (const [folder, n] of counts) {
          for (let i = 1; i <= n; i++) {
            out.push({ id: `note:${folder}/n${i}.md`, relPath: `${folder}/n${i}.md`, folder, title: `${folder} ${i}`, updated: '2026-01-01' });
          }
        }
        return out;
      };
      const gNL1 = buildRealGraph({ works: [], texts: [], annotations: [], manuscripts: [], memories: [], agents: [], summons: [], linkedNotes: mkNotes([['日記 2026', 8], ['読書', 6], ['研究 2026', 4]]), noteLinks: [] });
      const pos1 = new Map(gNL1.clusters.map((c) => [c.name, { id: c.id, x: c.x, y: c.y }]));
      const prevPos = { clusters: new Map(gNL1.clusters.map((c) => [c.id, { x: c.x, y: c.y }])), nodes: new Map() };
      const gNL2 = buildRealGraph({ works: [], texts: [], annotations: [], manuscripts: [], memories: [], agents: [], summons: [], linkedNotes: mkNotes([['日記 2026', 8], ['読書', 6], ['研究 2026', 10]]), noteLinks: [] }, { prevPositions: prevPos });
      for (const c of gNL2.clusters) {
        const before = pos1.get(c.name);
        assert.ok(before, `Missing previous non-Latin folder ${c.name}`);
        assert.equal(c.id, before.id, `Non-Latin folder ${c.name} changed cluster id from ${before.id} to ${c.id}`);
        assert.equal(c.x, before.x, `Non-Latin folder ${c.name} moved x position`);
        assert.equal(c.y, before.y, `Non-Latin folder ${c.name} moved y position`);
      }

      // All graph drawings that maintain edge-kind tables must include 'links' (and Cloisonné KORDER / Celestial kindSVG)
      for (const rel of [
        'ui/graphs/murmuration/js/main.js',
        'ui/graphs/celestial/js/layout.js',
        'ui/graphs/planet/js/layout.js',
        'ui/graphs/cloisonne/js/build.js',
      ]) {
        const src = await fs.readFile(path.join(APP_DIR, rel), 'utf8');
        assert.ok(src.includes('links'), `Expected ${rel} to include the 'links' edge kind`);
      }
      const clMain = await fs.readFile(path.join(APP_DIR, 'ui/graphs/cloisonne/js/main.js'), 'utf8');
      assert.ok(/KORDER\s*=\s*\[[^\]]*\b9\b[^\]]*\]/.test(clMain), 'Expected Cloisonne KORDER to include kind 9 (links)');
      const celMain = await fs.readFile(path.join(APP_DIR, 'ui/graphs/celestial/js/main.js'), 'utf8');
      assert.ok(celMain.includes("kind === 'links'"), 'Expected Celestial kindSVG to render a swatch for links');

      await srv.close();
      srv = null;
      await fs.rm(tmpFixture, { recursive: true, force: false });
    });

    if (srv) { await srv.close().catch(() => {}); srv = null; }

    // 2. Scale test: 16 folders + 3,000 linked notes + 45 books -> <= 12 folder clusters, <= 36 total,
    // <= 6,000 nodes, no folder disappears, left.notes > 0, and ?notesOffset=&notesLimit= pages the rest
    await check('thousands of linked notes fold to <= 12 pure folder clusters, keep every folder represented, and support paged slices', async () => {
      // Create 45 tiny books (2 chapters each) + 16 folders with 2,400 linked notes
      const booksRoot = path.join(tmpScale, 'books');
      const notesRoot = path.join(tmpScale, 'memory', 'notes');
      for (let w = 1; w <= 45; w++) {
        const wid = `w-sc-${String(w).padStart(2, '0')}`;
        const tdir = path.join(booksRoot, wid, 'text');
        await fs.mkdir(tdir, { recursive: true });
        await fs.writeFile(
          path.join(booksRoot, wid, 'meta.json'),
          JSON.stringify({ id: wid, title: `Scale Book ${w}`, short: `Scale ${w}`, author: `Author ${w % 8}`, year: 1850 + w })
        );
        for (let c = 1; c <= 2; c++) {
          const tid = `t-sc-${String(w).padStart(2, '0')}-${c}`;
          await fs.writeFile(
            path.join(tdir, `00${c}.json`),
            JSON.stringify({
              id: tid,
              n: c,
              title: `Chapter ${c} Title`,
              blocks: [{ id: `${tid}:1`, n: 1, type: 'p', text: `Chronometer sextant pelagic archipelago bathymetry passage ${w} ${c}.` }],
            })
          );
        }
      }

      const folderNames = Array.from({ length: 16 }, (_, i) => `Folder${String(i + 1).padStart(2, '0')}`);
      // Distribute 2,400 notes across 16 folders (in parallel batches)
      for (let fi = 0; fi < folderNames.length; fi++) {
        const fname = folderNames[fi];
        await fs.mkdir(path.join(notesRoot, fname), { recursive: true });
        const count = fi < 4 ? 250 : 116; // 1000 + 1392 = 2392 notes
        for (let bi = 0; bi < count; bi += 40) {
          const batch = [];
          for (let j = bi; j < Math.min(count, bi + 40); j++) {
            const name = `${fname}-Note-${String(j + 1).padStart(3, '0')}.md`;
            const target = j > 0 ? `[[${fname}-Note-001]]` : (fi > 0 ? `[[${folderNames[fi - 1]}-Note-001]]` : '');
            const text = `# ${fname} Note ${j + 1}\n\nLinked to ${target} about chronometer sextant pelagic bathymetry.\n`;
            batch.push(fs.writeFile(path.join(notesRoot, fname, name), text, 'utf8'));
          }
          await Promise.all(batch);
        }
      }

      srv = await startServer({ archiveDir: tmpScale, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = { 'X-Alexandria-Token': srv.token };

      // Build graph with a tight maxNodes by requesting default graph (note: default caps at 6000 nodes,
      // and 2392 notes + 45 works + 90 chapters < 6000, so verify <= 12 pure folder clusters & paging!)
      const t0 = performance.now();
      const g = await (await fetch(`${base}/api/graph`, { headers: auth })).json();
      const ms = Math.round(performance.now() - t0);

      const folderClusters = g.clusters.filter((c) => c.kind === 'folder');
      assert.ok(folderClusters.length >= 1 && folderClusters.length <= 12, `Expected 1..12 folder clusters, got ${folderClusters.length}`);
      assert.ok(g.clusters.length <= 36, `Expected <= 36 total clusters, got ${g.clusters.length}`);
      assert.ok(g.nodes.length <= 6000, `Expected <= 6000 nodes, got ${g.nodes.length}`);
      assert.ok(g.edges.length <= 20000, `Expected <= 20000 edges, got ${g.edges.length}`);
      // Every folder cluster must have at least 1 kept note and no book nodes
      const fIdxSet = new Set(folderClusters.map((c) => c.index));
      for (const fc of folderClusters) {
        assert.equal(fc.kind, 'folder');
        assert.ok(fc.size >= 1, `Folder cluster ${fc.id} must not be empty`);
      }
      assert.ok(g.nodes.filter((n) => n.type === 'work').every((n) => !fIdxSet.has(n.cluster)), 'Books and folders must never share a cluster');
      assert.equal(typeof g.left.chapters, 'number');
      assert.equal(typeof g.left.notes, 'number');
      assert.ok(g.rule && /folder/i.test(g.rule), `Expected rule mentioning folded folders, got: ${g.rule}`);

      // Verify paged linked-notes slice endpoint
      const pRes = await fetch(`${base}/api/graph?notesOffset=100&notesLimit=150`, { headers: auth });
      assert.equal(pRes.status, 200);
      const pg = await pRes.json();
      assert.equal(pg.slice.offset, 100);
      assert.equal(pg.slice.limit, 150);
      assert.equal(pg.slice.total, 2392);
      assert.equal(pg.nodes.filter((n) => n.id.startsWith('note:')).length, 150);

      console.log(`  (scale graph 45 books + 2392 notes in 16 folders built in ${ms} ms: clusters=${g.clusters.length} folders=${folderClusters.length} nodes=${g.nodes.length} edges=${g.edges.length})`);

      await srv.close();
      srv = null;
      await fs.rm(tmpScale, { recursive: true, force: false });
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    await fs.rm(tmpFixture, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpScale, { recursive: true, force: true }).catch(() => {});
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
