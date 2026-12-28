#!/usr/bin/env node
// Scaling, adaptive folder regions, own-work centrality, and 10 / 150 / 500-book tests
// for server/graph-regions.mjs and server/graph-real.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ensureArchiveLayout, closeArchiveIndex, withArchiveIndex } from '../server/archive.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { partitionFolderRegions } from '../server/graph-regions.mjs';
import { buildClientGraphSource, buildRealGraph, graphToTyped } from '../server/graph-real.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { createManuscript, saveManuscriptChapter, putState } from '../server/writes.mjs';
import { createSource } from '../server/scholar/sources.mjs';
import { ring as planetRing } from '../ui/graphs/planet/js/yours.js';
import { createSampleEpub } from './ui-harness.mjs';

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

function makeUnevenTreeNotes() {
  const notes = [];
  let seq = 0;
  const push = (folder, n) => {
    for (let i = 0; i < n; i++) {
      seq++;
      notes.push({
        id: `note:${folder}/n-${seq}.md`,
        relPath: `${folder}/n-${seq}.md`,
        folder,
        title: `${folder.split('/').pop()} Note ${i + 1}`,
        updated: `2026-0${(seq % 9) + 1}-${String((seq % 28) + 1).padStart(2, '0')}`,
      });
    }
  };
  // Top folder 1: 3,000 notes in 12 subfolders (250 each)
  const twelve = ['Coast', 'Ports', 'Weather', 'Tides', 'Maps', 'Trade', 'Lighthouses', 'Estuaries', 'Quays', 'Islands', 'Marshes', 'Headlands'];
  for (const sub of twelve) push(`Vault/${sub}`, 250);
  // Top folder 2: 1,000 notes of which nearly all (970) lie in a single nested folder inside it (split across 3 sub-areas)
  push('Archive', 30);
  push('Archive/Deep/Keepers', 330);
  push('Archive/Deep/Pilots', 320);
  push('Archive/Deep/Scholars', 320);
  // Top folder 3: 40 notes in a small folder
  push('Clippings', 40);
  return notes;
}

function makeSyntheticCorpus({ bookCount, litCount, noteCount = 0, manuscripts = [], citations = [] }) {
  const works = [];
  const texts = [];
  const annotations = [];
  for (let i = 0; i < bookCount; i++) {
    const id = `w-book-${i + 1}`;
    const lit = i < litCount;
    works.push({
      id,
      title: `Volume ${i + 1}: On Coast and Compass`,
      short: `Volume ${i + 1}`,
      author: `Author ${(i % 25) + 1}`,
      year: 1780 + (i % 200),
      status: lit ? (i % 2 === 0 ? 'finished' : 'reading') : 'unread',
      progress: lit ? (i % 2 === 0 ? 100 : 45) : 0,
      subjects: [`subject-${i % 8}`, `theme-${i % 5}`],
    });
    for (let c = 0; c < 10; c++) {
      const tid = `t-book-${i + 1}-${c + 1}`;
      texts.push({ id: tid, workId: id, n: c + 1, short: `Chapter ${c + 1}`, title: `Volume ${i + 1} — Chapter ${c + 1}` });
    }
    if (lit) {
      annotations.push({
        id: `a-book-${i + 1}-1`,
        workId: id,
        textId: `t-book-${i + 1}-1`,
        target: `t-book-${i + 1}-1:1`,
        kind: 'note',
        date: '2026-06-15',
        quote: `Opening note in Volume ${i + 1}`,
        note: `Key connection from Volume ${i + 1}.`,
      });
    }
  }
  const linkedNotes = [];
  const noteLinks = [];
  if (noteCount > 0) {
    const families = ['World', 'Characters', 'Plot', 'Craft', 'Reading', 'History', 'Fieldnotes', 'Research'];
    for (let i = 0; i < noteCount; i++) {
      const fam = families[i % families.length];
      const sub = `${fam}/Sub${(i % 15) + 1}`;
      const id = `note:${sub}/note-${i + 1}.md`;
      linkedNotes.push({ id, relPath: `${sub}/note-${i + 1}.md`, folder: sub, title: `${fam} Note ${i + 1}`, updated: '2026-08-01' });
      if (i > 0) noteLinks.push({ srcId: id, targetId: linkedNotes[i - 1].id });
    }
  }
  return {
    meta: { today: '2026-12-26' },
    motifs: [],
    works,
    texts,
    linkedNotes,
    noteLinks,
    manuscripts,
    manuscriptCitations: citations,
    annotations,
    memories: [],
    summons: [],
    discoveries: [],
  };
}

await check('uneven folder tree (3,000 in 12 + 1,000 nested + 40 small) splits into 7-12 comparable regions with quiet unnamed tail', () => {
  const notes = makeUnevenTreeNotes();
  assert.equal(notes.length, 4040);
  const { regions } = partitionFolderRegions(notes, { minRegions: 7, maxRegions: 12 });
  assert.ok(regions.length >= 7 && regions.length <= 12, `Expected 7-12 regions, got ${regions.length}`);
  const majors = regions.filter((r) => !r.quiet);
  const quiet = regions.find((r) => r.quiet);
  assert.ok(majors.length >= 6, `Expected >= 6 comparable major regions, got ${majors.length}`);
  assert.ok(quiet && quiet.unnamed, 'Expected small folders gathered into one quiet unnamed region');
  // Must not be two giants and a dot: largest major region must stay well under 45% of total notes
  const maxMajor = Math.max(...majors.map((r) => r.notes.length));
  assert.ok(maxMajor < notes.length * 0.4, `Largest region is still a giant (${maxMajor}/${notes.length})`);
  // Single-child wrapper `Archive/Deep` must have been passed through (no region simply named `Archive` holding 1,000)
  assert.ok(!majors.some((r) => r.path === 'Archive'), 'Wrapper folder Archive should be passed through');
  // Every note accounted for exactly once
  const totalAssigned = regions.reduce((s, r) => s + r.notes.length, 0);
  assert.equal(totalAssigned, notes.length, 'Every note must belong to exactly one region');
});

await check('same uneven tree gives identical map, and adding one note does not move the map', () => {
  const notes = makeUnevenTreeNotes();
  const base = { meta: { today: '2026-12-26' }, motifs: [], works: [], texts: [], linkedNotes: notes, noteLinks: [], manuscripts: [], annotations: [], memories: [], summons: [], discoveries: [] };
  const g1 = buildRealGraph(base, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  const g2 = buildRealGraph(base, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.deepEqual(
    g1.clusters.map((c) => [c.id, c.name, c.x, c.y, c.r]),
    g2.clusters.map((c) => [c.id, c.name, c.x, c.y, c.r]),
    'Same tree must produce the exact same map',
  );

  // Add one more note with prevPositions carried forward
  const prevPositions = {
    clusters: new Map(g1.clusters.map((c) => [c.id, { x: c.x, y: c.y, r: c.r }])),
    nodes: new Map(g1.nodes.map((n) => [n.id, { x: n.x, y: n.y, clusterId: g1.clusters[n.cluster].id }])),
    regions: g1.clusters.filter((c) => c.kind === 'folder').map((c) => ({ path: c.folder, name: c.name, quiet: Boolean(c.quiet) })),
  };
  const plusOne = notes.concat([{ id: 'note:Vault/Coast/extra-one.md', relPath: 'Vault/Coast/extra-one.md', folder: 'Vault/Coast', title: 'Extra One', updated: '2026-12-26' }]);
  const g3 = buildRealGraph({ ...base, linkedNotes: plusOne }, { seed: 1, prevPositions, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.deepEqual(
    g3.clusters.map((c) => [c.id, c.x, c.y]),
    g1.clusters.map((c) => [c.id, c.x, c.y]),
    'Adding one more note must not move existing regions',
  );
});

await check('own work stands at centre (0,0) by recency with cited books nearer than uncited books', () => {
  const manuscripts = [
    {
      id: 'ms-older',
      title: 'Older Essay',
      started: '2024-02-01',
      chapters: [{ id: 'ms-older/01', n: 1, title: 'Draft', lastEdited: '2025-01-10' }],
    },
    {
      id: 'ms-salt-assize',
      title: 'The Salt Assize',
      started: '2025-09-14',
      chapters: [
        { id: 'ms-salt-assize/01', n: 1, title: 'The Sounding', lastEdited: '2026-12-10' },
        { id: 'ms-salt-assize/02', n: 2, title: 'What Was Left', lastEdited: '2026-12-22' },
      ],
    },
  ];
  const citations = [
    { msId: 'ms-salt-assize', chapterId: 'ms-salt-assize/01', workId: 'w-book-1', sourceId: 'src-1' },
    { msId: 'ms-salt-assize', chapterId: 'ms-salt-assize/02', workId: 'w-book-2', sourceId: 'src-2' },
  ];
  const corpus = makeSyntheticCorpus({ bookCount: 30, litCount: 8, noteCount: 240, manuscripts, citations });
  const g = buildRealGraph(corpus, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });

  const primary = g.clusters.find((c) => c.ownWork === 1);
  const secondary = g.clusters.find((c) => c.ownWork === 2);
  assert.ok(primary && primary.name === 'The Salt Assize', `Most recent work should be ownWork=1, got ${primary?.name}`);
  assert.ok(secondary && secondary.name === 'Older Essay', `Second work should be ownWork=2, got ${secondary?.name}`);
  assert.equal(primary.x, 0, 'Primary own work must stand at x=0');
  assert.equal(primary.y, 0, 'Primary own work must stand at y=0');
  assert.ok(primary.r >= 0.12, `Primary own work should stand prominent, got r=${primary.r}`);
  assert.equal(g.ground.unopenedBooks, 22, '22 unopened books should move to ground');

  const citedA = g.clusters.find((c) => c.workIds?.includes('w-book-1'));
  const uncited = g.clusters.filter((c) => c.workIds && !c.workIds.includes('w-book-1') && !c.workIds.includes('w-book-2'));
  assert.ok(citedA && uncited.length > 0);
  const meanUncited = uncited.reduce((s, c) => s + Math.hypot(c.x, c.y), 0) / uncited.length;
  assert.ok(
    Math.hypot(citedA.x, citedA.y) <= meanUncited + 0.05,
    `Cited book (${Math.hypot(citedA.x, citedA.y).toFixed(3)}) should sit near own work vs uncited (${meanUncited.toFixed(3)})`,
  );
});

await check('scales cleanly across 10, 30+1 note, 150 unopened, 150, and 500 books + 5,000 notes and preserves client clone metadata', () => {
  // 10 unopened books with nothing else: all 10 ARE the map by name
  const c10 = makeSyntheticCorpus({ bookCount: 10, litCount: 0, noteCount: 0 });
  const g10 = buildRealGraph(c10, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g10.ground.unopenedBooks, 0, '10 unopened books keep all 10 on the map');
  assert.equal(g10.clusters.length, 10, '10 unopened books have 10 named clusters');

  // 30 unopened books and 1 note: all 30 ARE the map by name (ground is only for what crowds it)
  const c30 = makeSyntheticCorpus({ bookCount: 30, litCount: 0, noteCount: 1 });
  const g30 = buildRealGraph(c30, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g30.ground.unopenedBooks, 0, '30 unopened books + 1 note keep all 30 books on the map');
  assert.equal(g30.nodes.filter((n) => n.type === 'work').length, 30, 'All 30 works appear on the map');

  // 150 freshly imported unopened books with no other content: still scales cleanly (12 active + 138 ground)
  const c150Fresh = makeSyntheticCorpus({ bookCount: 150, litCount: 0, noteCount: 0 });
  const g150Fresh = buildRealGraph(c150Fresh, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g150Fresh.ground.unopenedBooks, 138, '150 freshly imported unopened books put 138 into ground');
  assert.equal(g150Fresh.nodes.filter((n) => n.type === 'work').length, 12, '150 freshly imported books keep 12 on the map');

  // 150 books (18 lit + 132 unopened)
  const c150 = makeSyntheticCorpus({ bookCount: 150, litCount: 18, noteCount: 300 });
  const g150 = buildRealGraph(c150, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g150.ground.unopenedBooks, 132, '132 unopened books in 150-book archive go to ground');
  assert.ok(g150.clusters.length <= 26, `150-book archive kept concise clusters (${g150.clusters.length})`);

  // 500 books (24 lit + 476 unopened) + 5,000 notes
  const t0 = performance.now();
  const c500 = makeSyntheticCorpus({ bookCount: 500, litCount: 24, noteCount: 5000 });
  const g500 = buildRealGraph(c500, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  const ms = performance.now() - t0;
  const typed = graphToTyped(g500);
  assert.equal(g500.ground.unopenedBooks, 476, '476 unopened books in 500-book archive go to ground');
  assert.ok(g500.nodes.length <= 6000 && typed.nodeCount === g500.nodes.length, `Nodes capped under 6,000 (${g500.nodes.length})`);
  assert.ok(g500.clusters.filter((c) => c.kind === 'folder').length <= 12, 'Folder regions capped at <= 12');
  assert.ok(g500.clusters.filter((c) => c.kind !== 'folder').length <= 12, 'Book clusters capped at <= 12');
  assert.ok(g500.nodes.some((n) => n.subName), 'Notes carry subName for zoomed-in folder reveal');
  assert.ok(Object.keys(g500.workChapters).length === 24, 'workChapters recorded for all 24 lit books');
  assert.ok(ms < 4000, `500-book + 5,000-note graph built too slowly (${ms.toFixed(0)} ms)`);

  // Client clone preserves ground, subName, subfolders, workChapters, ownWork, quiet/unnamed
  const src = buildClientGraphSource(c150, { precomputed: g150 });
  const box = { window: {} };
  box.window.ALEXANDRIA = {};
  vm.runInNewContext(`var A = window.ALEXANDRIA;\n${src}`, box);
  const cloned = box.window.ALEXANDRIA.makeGraph({ seed: 1 });
  assert.equal(cloned.ground.unopenedBooks, 132, 'cloneRealGraph must preserve ground.unopenedBooks');
  assert.ok(cloned.nodes.some((n) => n.subName), 'cloneRealGraph must preserve node.subName');
  assert.ok(Object.keys(cloned.workChapters).length === 18, 'cloneRealGraph must preserve workChapters');
});

await check('region hysteresis re-splits flat growth, caps at maxRegions, and caps many drafts cleanly', () => {
  // Flat folder A then split into 8 equal children must not stay stuck at 1 region
  const flatNotes = Array.from({ length: 160 }, (_, i) => ({ id: `n-${i}`, folder: 'A', title: `N${i}` }));
  const rFlat = partitionFolderRegions(flatNotes, { minRegions: 7, maxRegions: 12 });
  assert.equal(rFlat.regions.length, 1);
  const prevSpec = rFlat.regions.map((r) => ({ path: r.path, name: r.name, quiet: r.quiet }));
  const childNotes = Array.from({ length: 160 }, (_, i) => ({ id: `n-${i}`, folder: `A/Sub${(i % 8) + 1}`, title: `N${i}` }));
  const rSplit = partitionFolderRegions(childNotes, { minRegions: 7, maxRegions: 12, prevRegions: prevSpec });
  assert.equal(rSplit.regions.length, 8, `Expected 8 regions after flat folder grew children, got ${rSplit.regions.length}`);

  // 6 flat folders of 40 each -> moving one folder's notes into two children of 20 must re-split to 7 regions
  const sixFlat = Array.from({ length: 240 }, (_, i) => ({ id: `f-${i}`, folder: `F${(i % 6) + 1}`, title: `F${i}` }));
  const rSix = partitionFolderRegions(sixFlat, { minRegions: 7, maxRegions: 12 });
  assert.equal(rSix.regions.length, 6);
  const prevSix = rSix.regions.map((r) => ({ path: r.path, name: r.name, quiet: r.quiet }));
  const sixSplit = sixFlat.map((n, idx) => (n.folder === 'F1' ? { ...n, folder: Math.floor(idx / 6) % 2 === 0 ? 'F1/Left' : 'F1/Right' } : n));
  const rSeven = partitionFolderRegions(sixSplit, { minRegions: 7, maxRegions: 12, prevRegions: prevSix });
  assert.equal(rSeven.regions.length, 7, `Expected 7 regions when a flat folder split into two children, got ${rSeven.regions.length}`);

  // Fresh tree with 8 children of 100 under one parent + 10 other top folders of 20 each must split the 800-note giant
  const giantTree = [];
  for (let c = 1; c <= 8; c++) for (let i = 0; i < 100; i++) giantTree.push({ id: `g-${c}-${i}`, folder: `Giant/Sub${c}`, title: `G${c}-${i}` });
  for (let t = 1; t <= 10; t++) for (let i = 0; i < 20; i++) giantTree.push({ id: `o-${t}-${i}`, folder: `Other${String(t).padStart(2, '0')}`, title: `O${t}-${i}` });
  const rGiant = partitionFolderRegions(giantTree, { minRegions: 7, maxRegions: 12 });
  assert.ok(rGiant.regions.length <= 12, `Expected <= 12 regions, got ${rGiant.regions.length}`);
  const maxGiantRegion = Math.max(...rGiant.regions.filter((r) => !r.quiet).map((r) => r.notes.length));
  assert.ok(maxGiantRegion <= 150, `Giant 800-note parent should split instead of staying ${maxGiantRegion}/1000`);

  // 12 equal top folders + 1 note in a 13th folder must never exceed 12 regions
  const twelve = Array.from({ length: 240 }, (_, i) => ({ id: `t-${i}`, folder: `Top${String((i % 12) + 1).padStart(2, '0')}`, title: `T${i}` }));
  const r12 = partitionFolderRegions(twelve, { minRegions: 7, maxRegions: 12 });
  const prev12 = r12.regions.map((r) => ({ path: r.path, name: r.name, quiet: r.quiet }));
  const r13 = partitionFolderRegions(twelve.concat([{ id: 't-new', folder: 'Thirteenth', title: 'New' }]), {
    minRegions: 7,
    maxRegions: 12,
    prevRegions: prev12,
  });
  assert.ok(r13.regions.length <= 12, `Expected <= 12 regions, got ${r13.regions.length}`);

  // 40 manuscripts stay bounded in cluster count (never exceeds 36 or wraps Uint8Array)
  const manyMs = Array.from({ length: 40 }, (_, i) => ({
    id: `ms-${String(i + 1).padStart(2, '0')}`,
    title: `Draft ${i + 1}`,
    started: '2026-01-01',
    lastEditedMs: 1700000000000 + i * 1000,
    chapters: [{ id: `ms-${i + 1}/01`, n: 1, title: 'Ch 1', lastEdited: '2026-12-26', lastEditedMs: 1700000000000 + i * 1000 }],
  }));
  const gMany = buildRealGraph(makeSyntheticCorpus({ bookCount: 5, litCount: 5, manuscripts: manyMs }), {
    seed: 1,
    precomputedRelations: { links: [], workKeywords: new Map() },
  });
  assert.ok(gMany.clusters.filter((c) => c.ownWork).length <= 7, 'Own-work clusters stay bounded (6 individual + 1 earlier)');
  assert.equal(gMany.clusters.find((c) => c.ownWork === 1)?.name, 'Draft 40', 'Same-day edits sort by lastEditedMs');
});

await check('end-to-end cache: reading state lights a book, Scholar citations link to works, first draft takes centre, and group drilldown works', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-scales-'));
  try {
    await ensureArchiveLayout(dir);
    // Import 14 books (enough to trigger scaleBooks once a manuscript exists)
    const workIds = [];
    for (let i = 0; i < 14; i++) {
      const imp = await importEpubBuffer(
        dir,
        createSampleEpub({ title: `Book ${String(i + 1).padStart(2, '0')}`, author: `Writer ${i + 1}`, year: String(1850 + i) }),
        `book-${i + 1}.epub`,
      );
      workIds.push(imp.work.id);
    }

    // 1. View graph before any manuscript (caches a book at 0,0)
    const gBefore = await getCachedGraph(dir, { seed: 1 });
    assert.equal(gBefore.ground.unopenedBooks, 0, '14 unopened books alone stay on the map');

    // 2. Read book #2 via state.json (last.<workId> + place.<workId>) without annotating it
    const readWorkId = workIds[1];
    await putState(dir, { key: `last.${readWorkId}`, value: `${readWorkId}-ch1` });
    await putState(dir, { key: `place.${readWorkId}`, value: { block: 1, at: 0 } });

    // 3. Link a Scholar CSL source to book #3 (`x-alexandria.workId`) and cite it in a new manuscript
    const citedWorkId = workIds[2];
    await createSource(dir, {
      id: 'coast-1852',
      type: 'book',
      title: 'Book 03',
      author: [{ family: 'Writer', given: '3' }],
      issued: { 'date-parts': [[1852]] },
      'x-alexandria': { workId: citedWorkId },
    });
    const msA = await createManuscript(dir, { title: 'Alpha Draft', kind: 'novel' });
    await saveManuscriptChapter(dir, msA.manuscript.id, 1, {
      title: 'Opening',
      text: 'The shore ledger notes a calm sea [@coast-1852, p. 12].',
    });
    // Wait briefly so second manuscript has a strictly newer mtime on the same day, with lexicographically larger ID
    await new Promise((r) => setTimeout(r, 35));
    const msZ = await createManuscript(dir, { title: 'Zeta Latest', kind: 'novel' });
    await saveManuscriptChapter(dir, msZ.manuscript.id, 1, {
      title: 'Latest Page',
      text: 'Written later the same day.',
    });

    // Add nested notes so we can test ?group= on a nested folder region `Vault/Coast`
    const notesDir = path.join(dir, 'memory', 'notes', 'Vault', 'Coast');
    await fs.mkdir(notesDir, { recursive: true });
    for (let i = 0; i < 20; i++) {
      await fs.writeFile(path.join(notesDir, `c-${i}.md`), `# Coast ${i}\n\nNote on coast ${i}.\n`, 'utf8');
    }
    const notesDir2 = path.join(dir, 'memory', 'notes', 'Vault', 'Ports');
    await fs.mkdir(notesDir2, { recursive: true });
    for (let i = 0; i < 20; i++) {
      await fs.writeFile(path.join(notesDir2, `p-${i}.md`), `# Port ${i}\n\nNote on port ${i}.\n`, 'utf8');
    }

    const gAfter = await getCachedGraph(dir, { seed: 1 });
    // Latest manuscript (msZ, lexicographically larger ID, later mtime) takes (0,0) even after book was cached there
    const primary = gAfter.clusters.find((c) => c.ownWork === 1);
    const secondary = gAfter.clusters.find((c) => c.ownWork === 2);
    assert.ok(primary && primary.name === 'Zeta Latest', `Expected Zeta Latest at ownWork=1, got ${primary?.name}`);
    assert.equal(primary.x, 0, 'First manuscript must re-anchor at x=0');
    assert.equal(primary.y, 0, 'First manuscript must re-anchor at y=0');
    assert.ok(secondary && secondary.name === 'Alpha Draft', `Expected Alpha Draft at ownWork=2, got ${secondary?.name}`);

    // Both read book (#2) and Scholar-cited book (#3) stay lit (not in ground), and real `cites` edge exists
    const activeIds = new Set(gAfter.nodes.filter((n) => n.type === 'work').map((n) => n.id));
    assert.ok(activeIds.has(readWorkId), 'Book opened in reader state must remain lit on the graph');
    assert.ok(activeIds.has(citedWorkId), 'Book cited via Scholar CSL source must remain lit on the graph');
    assert.ok(
      gAfter.edges.some((e) => e.kind === 'cites' && (gAfter.nodes[e.target]?.id === citedWorkId || gAfter.nodes[e.source]?.id === citedWorkId)),
      'Real Scholar citation must emit a cites edge to the cited work',
    );
    assert.ok(gAfter.ground.unopenedBooks >= 10, `Unopened books should move to ground (${gAfter.ground.unopenedBooks})`);

    // Group drilldown works for BOTH primary & secondary manuscripts AND nested folder region
    const gPrimary = await getCachedGraph(dir, { seed: 1, group: primary.id });
    assert.ok(gPrimary && gPrimary.nodes.some((n) => n.id === msZ.manuscript.id), 'Group drilldown on primary manuscript must return its nodes');
    const gSecondary = await getCachedGraph(dir, { seed: 1, group: secondary.id });
    assert.ok(gSecondary && gSecondary.nodes.some((n) => n.id === msA.manuscript.id), 'Group drilldown on secondary manuscript must return its nodes');
    const nestedRegion = gAfter.clusters.find((c) => c.kind === 'folder' && c.folder && c.folder.includes('/'));
    if (nestedRegion) {
      const gNested = await getCachedGraph(dir, { seed: 1, group: nestedRegion.id });
      assert.ok(gNested && gNested.nodes.some((n) => n.type === 'note'), `Group drilldown on nested region ${nestedRegion.folder} must return its notes`);
    }

    // First-draft member node translation: single cached book at (0,0) -> creating first draft moves BOTH book cluster AND book node off (0,0)
    const dirOne = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-reanchor-'));
    try {
      await ensureArchiveLayout(dirOne);
      const impOne = await importEpubBuffer(dirOne, createSampleEpub({ title: 'Lone Book', author: 'Author', year: '1890' }), 'lone.epub');
      const g1 = await getCachedGraph(dirOne, { seed: 1 });
      const b1 = g1.nodes.find((n) => n.id === impOne.work.id);
      assert.ok(b1 && Math.hypot(b1.x, b1.y) < 0.01, 'Lone book starts at centre');
      const ms1 = await createManuscript(dirOne, { title: 'My First Draft', kind: 'novel' });
      await saveManuscriptChapter(dirOne, ms1.manuscript.id, 1, { title: 'Ch 1', text: 'Opening lines.' });
      const g2 = await getCachedGraph(dirOne, { seed: 1 });
      const b2 = g2.nodes.find((n) => n.id === impOne.work.id);
      const bCl = g2.clusters[b2.cluster];
      assert.ok(Math.hypot(bCl.x, bCl.y) > 0.05, 'Book cluster moved off (0,0) after first draft');
      assert.ok(Math.hypot(b2.x - bCl.x, b2.y - bCl.y) <= bCl.r + 0.02, `Book node (${b2.x},${b2.y}) must move with its cluster (${bCl.x},${bCl.y}, r=${bCl.r})`);
      assert.ok(Math.hypot(b2.x, b2.y) > 0.05, `Book node must not stay stuck at (0,0), got (${b2.x},${b2.y})`);
    } finally {
      try { await closeArchiveIndex(dirOne); } catch {}
      await fs.rm(dirOne, { recursive: true, force: true }).catch(() => {});
    }

    // Split folder drilldown: 10 direct notes in A + 20 in A/B + 20 in A/C -> ?group= for A returns ONLY 10 notes;
    // and 1 direct note in A folded into A/B is included in A/B's drilldown.
    const dirSplit = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-split-'));
    try {
      await ensureArchiveLayout(dirSplit);
      const mkNotes = async (rel, count, prefix) => {
        const abs = path.join(dirSplit, 'memory', 'notes', ...rel.split('/'));
        await fs.mkdir(abs, { recursive: true });
        for (let i = 0; i < count; i++) await fs.writeFile(path.join(abs, `${prefix}-${i}.md`), `# ${prefix} ${i}\n\nText ${i}.\n`, 'utf8');
      };
      await mkNotes('A', 10, 'direct');
      await mkNotes('A/B', 20, 'b');
      await mkNotes('A/C', 20, 'c');
      const gSplit = await getCachedGraph(dirSplit, { seed: 1 });
      const clA = gSplit.clusters.find((c) => c.kind === 'folder' && c.folder === 'A');
      assert.ok(clA, 'Direct notes in A get their own region');
      const gDrillA = await getCachedGraph(dirSplit, { seed: 1, group: clA.id });
      const drillANotes = gDrillA.nodes.filter((n) => n.type === 'note');
      assert.equal(drillANotes.length, 10, `Drilldown on direct A must return 10 notes, got ${drillANotes.length}`);
    } finally {
      try { await closeArchiveIndex(dirSplit); } catch {}
      await fs.rm(dirSplit, { recursive: true, force: true }).catch(() => {});
    }

    // Verify exact note-ID parity between every displayed region and its `?group=` drilldown on both folded-note fixtures:
    // 1) 4 direct notes in A + 20 in A/B + 20 in A/C (4 fold into A/B -> 24 and 20)
    // 2) 1 direct note in A + 20 in A/B/X + 20 in A/B/Y + 30 in A/C (1 folds into A/B -> A/B/X -> 21, 20, 30)
    for (const [label, spec] of [
      ['4-direct-fold', [['A', 4, 'd'], ['A/B', 20, 'b'], ['A/C', 20, 'c']]],
      ['nested-branch-fold', [['A', 1, 'solo'], ['A/B/X', 20, 'x'], ['A/B/Y', 20, 'y'], ['A/C', 30, 'c']]],
    ]) {
      const dirFold = await fs.mkdtemp(path.join(os.tmpdir(), `alex-graph-${label}-`));
      try {
        await ensureArchiveLayout(dirFold);
        for (const [rel, count, prefix] of spec) {
          const abs = path.join(dirFold, 'memory', 'notes', ...rel.split('/'));
          await fs.mkdir(abs, { recursive: true });
          for (let i = 0; i < count; i++) await fs.writeFile(path.join(abs, `${prefix}-${i}.md`), `# ${prefix} ${i}\n\nText ${i}.\n`, 'utf8');
        }
        const gMain = await getCachedGraph(dirFold, { seed: 1 });
        for (const cl of gMain.clusters.filter((c) => c.kind === 'folder')) {
          const mainIds = gMain.nodes
            .filter((n) => n.type === 'note' && n.cluster === cl.index)
            .map((n) => n.id)
            .sort();
          const gDrill = await getCachedGraph(dirFold, { seed: 1, group: cl.id });
          const drillIds = gDrill.nodes
            .filter((n) => n.type === 'note')
            .map((n) => n.id)
            .sort();
          assert.deepEqual(drillIds, mainIds, `${label} drilldown for ${cl.id} (${cl.folder}) must match exact displayed note IDs`);
        }
      } finally {
        try { await closeArchiveIndex(dirFold); } catch {}
        await fs.rm(dirFold, { recursive: true, force: true }).catch(() => {});
      }
    }
  } finally {
    try { await closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

await check('duplicate region names carry their parent folder while unique regions keep short names', () => {
  const notes = [];
  const add = (folder, n) => {
    for (let i = 0; i < n; i++) notes.push({ id: `${folder}-${i}`, folder, title: `Note ${i}` });
  };
  add('Essays/Drafts', 40);
  add('Novel/Drafts', 38);
  add('Letters/Drafts', 36);
  add('Atlas/Harbours', 35);
  add('Atlas/Coasts', 34);
  add('Work/2025/Notes', 33);
  add('Archive/2025/Notes', 32);

  const r1 = partitionFolderRegions(notes, { minRegions: 7, maxRegions: 12 });
  const names1 = r1.regions.filter((r) => !r.unnamed).map((r) => r.name).sort();
  assert.ok(names1.includes('Essays · Drafts'), `Expected Essays · Drafts in ${names1.join(', ')}`);
  assert.ok(names1.includes('Novel · Drafts'), `Expected Novel · Drafts in ${names1.join(', ')}`);
  assert.ok(names1.includes('Letters · Drafts'), `Expected Letters · Drafts in ${names1.join(', ')}`);
  assert.ok(names1.includes('Harbours'), `Unique folder must keep short name Harbours (${names1.join(', ')})`);
  assert.ok(names1.includes('Coasts'), `Unique folder must keep short name Coasts (${names1.join(', ')})`);
  assert.ok(names1.includes('Work · Notes') && names1.includes('Archive · Notes'), `Shared immediate parent must step up to distinguishing ancestor (${names1.join(', ')})`);

  // Adding one more note with prevRegions hysteresis must NOT double-prefix ("Essays · Essays · Drafts")
  const prev = r1.regions.map((r) => ({ path: r.path, name: r.name, folders: r.folders, quiet: r.quiet }));
  const r2 = partitionFolderRegions(notes.concat([{ id: 'extra', folder: 'Essays/Drafts', title: 'Extra' }]), {
    minRegions: 7,
    maxRegions: 12,
    prevRegions: prev,
  });
  const names2 = r2.regions.filter((r) => !r.unnamed).map((r) => r.name).sort();
  assert.deepEqual(names2, names1, 'Disambiguated names must stay identical and never double-prefix on note add');

  // Adding a second "Drafts" folder when prevRegions already has 7 regions must promote it and disambiguate both (never hide it as unnamed)
  const baseSeven = [];
  for (let i = 0; i < 20; i++) baseSeven.push({ id: `ed-${i}`, folder: 'Essays/Drafts', title: `ED ${i}` });
  for (const f of ['Coasts', 'Harbours', 'Weather', 'Vessels', 'Surveyors', 'Instruments']) {
    for (let i = 0; i < 20; i++) baseSeven.push({ id: `${f}-${i}`, folder: f, title: `${f} ${i}` });
  }
  const rBase = partitionFolderRegions(baseSeven, { minRegions: 7, maxRegions: 12 });
  assert.equal(rBase.regions.length, 7);
  const prevSeven = rBase.regions.map((r) => ({ path: r.path, name: r.name, folders: r.folders, quiet: r.quiet }));
  const withSecondDrafts = baseSeven.concat(
    Array.from({ length: 20 }, (_, i) => ({ id: `nd-${i}`, folder: 'Novel/Drafts', title: `ND ${i}` })),
  );
  const rAdded = partitionFolderRegions(withSecondDrafts, { minRegions: 7, maxRegions: 12, prevRegions: prevSeven });
  const addedNames = rAdded.regions.filter((r) => !r.unnamed).map((r) => r.name).sort();
  assert.equal(rAdded.regions.filter((r) => r.unnamed).length, 0, 'Newly added Novel/Drafts must not be hidden as unnamed');
  assert.ok(
    addedNames.includes('Essays · Drafts') && addedNames.includes('Novel · Drafts'),
    `Expected both Essays · Drafts and Novel · Drafts after adding second Drafts folder; got ${addedNames.join(', ')}`,
  );

  // Same 7 folders + an existing quiet group of 2 tiny 1-note folders -> adding 20 notes in Novel/Drafts must STILL promote Novel/Drafts
  const withQuietBase = baseSeven.concat([
    { id: 'tiny-a', folder: 'TinyA', title: 'Tiny A' },
    { id: 'tiny-b', folder: 'TinyB', title: 'Tiny B' },
  ]);
  const rQuietBase = partitionFolderRegions(withQuietBase, { minRegions: 7, maxRegions: 12 });
  assert.equal(rQuietBase.regions.filter((r) => !r.unnamed).length, 7);
  assert.equal(rQuietBase.regions.filter((r) => r.unnamed).length, 1);
  const prevWithQuiet = rQuietBase.regions.map((r) => ({ path: r.path, name: r.name, folders: r.folders, quiet: r.quiet }));
  const rQuietAdded = partitionFolderRegions(
    withQuietBase.concat(Array.from({ length: 20 }, (_, i) => ({ id: `nq-${i}`, folder: 'Novel/Drafts', title: `NQ ${i}` }))),
    { minRegions: 7, maxRegions: 12, prevRegions: prevWithQuiet },
  );
  const quietAddedNames = rQuietAdded.regions.filter((r) => !r.unnamed).map((r) => r.name).sort();
  assert.ok(
    quietAddedNames.includes('Essays · Drafts') && quietAddedNames.includes('Novel · Drafts'),
    `Existing quiet group must not hide newly added Novel/Drafts; got ${quietAddedNames.join(', ')}`,
  );
  assert.equal(rQuietAdded.regions.filter((r) => r.unnamed).length, 1, 'The two tiny folders remain together in one quiet group');

  // 2x2 repeated project/year matrix must yield 4 distinct names (no duplicate "2025 · Drafts" or "2026 · Drafts")
  const matrix = [];
  for (const rel of ['Essays/2025/Drafts', 'Essays/2026/Drafts', 'Novel/2025/Drafts', 'Novel/2026/Drafts']) {
    for (let i = 0; i < 20; i++) matrix.push({ id: `${rel}-${i}`, folder: rel, title: `M ${i}` });
  }
  const rMatrix = partitionFolderRegions(matrix, { minRegions: 7, maxRegions: 12 });
  const matrixNames = rMatrix.regions.filter((r) => !r.unnamed).map((r) => r.name).sort();
  assert.equal(new Set(matrixNames).size, 4, `Expected 4 distinct labels for 2x2 matrix, got ${matrixNames.join(', ')}`);
  assert.deepEqual(
    matrixNames,
    ['Essays/2025 · Drafts', 'Essays/2026 · Drafts', 'Novel/2025 · Drafts', 'Novel/2026 · Drafts'],
    `Unexpected 2x2 matrix labels: ${matrixNames.join(', ')}`,
  );

  // 11 20-note folders + 2 new 20-note folders added at once must never exceed maxRegions (12)
  const eleven = [];
  for (let k = 1; k <= 11; k++) for (let i = 0; i < 20; i++) eleven.push({ id: `e-${k}-${i}`, folder: `Topic${String(k).padStart(2, '0')}`, title: `E ${i}` });
  const r11 = partitionFolderRegions(eleven, { minRegions: 7, maxRegions: 12 });
  const prev11 = r11.regions.map((r) => ({ path: r.path, name: r.name, folders: r.folders, quiet: r.quiet }));
  const elevenPlusTwo = eleven.concat(
    Array.from({ length: 20 }, (_, i) => ({ id: `x1-${i}`, folder: 'ExtraOne', title: `X1 ${i}` })),
    Array.from({ length: 20 }, (_, i) => ({ id: `x2-${i}`, folder: 'ExtraTwo', title: `X2 ${i}` })),
  );
  const r11Plus2 = partitionFolderRegions(elevenPlusTwo, { minRegions: 7, maxRegions: 12, prevRegions: prev11 });
  assert.ok(r11Plus2.regions.length <= 12, `11 + 2 new folders exceeded maxRegions: ${r11Plus2.regions.length}`);
});

await check('graph cache version bump invalidates stale v17 duplicate folder names on unchanged archive', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-v17-upgrade-'));
  try {
    await ensureArchiveLayout(dir);
    for (const rel of ['Essays/Drafts', 'Novel/Drafts']) {
      const abs = path.join(dir, 'memory', 'notes', ...rel.split('/'));
      await fs.mkdir(abs, { recursive: true });
      for (let i = 0; i < 12; i++) {
        await fs.writeFile(path.join(abs, `n-${i}.md`), `# ${rel} note ${i}\n\nHarbour tide ${i}.\n`, 'utf8');
      }
    }
    // Build initial cache, then simulate a stale v17 cache entry holding bare "Drafts" names without changing archive files.
    await getCachedGraph(dir, { seed: 1 });
    await withArchiveIndex(dir, (idx) => {
      const rows = idx.db.prepare('SELECT cache_key, revision, value_json FROM graph_cache').all();
      for (const row of rows) {
        const parsed = JSON.parse(row.value_json);
        if (parsed && Array.isArray(parsed.clusters)) {
          for (const c of parsed.clusters) {
            if (c.kind === 'folder' && typeof c.name === 'string' && c.name.endsWith('Drafts')) {
              c.name = 'Drafts';
              delete c.parentName;
            }
          }
          idx.db.prepare('INSERT OR REPLACE INTO graph_cache (cache_key, revision, value_json) VALUES (?, ?, CAST(? AS TEXT))').run(
            row.cache_key,
            row.revision,
            JSON.stringify(parsed),
          );
        }
      }
      idx.setMeta('graph_cache_version', '17');
    });
    await closeArchiveIndex(dir);

    // Reopen unchanged archive: v18 must invalidate the stale v17 entry and rebuild disambiguated region names.
    const upgraded = await getCachedGraph(dir, { seed: 1 });
    const names = upgraded.clusters.filter((c) => c.kind === 'folder' && !c.unnamed).map((c) => c.name).sort();
    assert.deepEqual(names, ['Essays · Drafts', 'Novel · Drafts'], `Stale v17 cache was not upgraded: ${names.join(', ')}`);
  } finally {
    try { await closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

await check('small archives collapse unmarked borrowed chapters into one work node and highlight marked chapters', () => {
  const mobyTexts = Array.from({ length: 135 }, (_, c) => ({
    id: `moby-ch-${c + 1}`,
    workId: 'w-moby',
    title: `Chapter ${c + 1}`,
    order: c + 1,
  }));
  const waldenTexts = Array.from({ length: 18 }, (_, c) => ({
    id: `walden-ch-${c + 1}`,
    workId: 'w-walden',
    title: c === 8 ? 'The Ponds' : `Walden ${c + 1}`,
    order: c + 1,
  }));
  const corpusSmall = {
    meta: { today: '2026-12-26' },
    works: [
      { id: 'w-moby', title: 'Moby-Dick', short: 'Moby-Dick', year: 1851, opened: true },
      { id: 'w-walden', title: 'Walden', short: 'Walden', year: 1854, opened: true },
    ],
    texts: [...mobyTexts, ...waldenTexts],
    annotations: [
      { id: 'a-ponds', workId: 'w-walden', textId: 'walden-ch-9', target: 'walden-ch-9:1', quote: 'A lake is the landscape’s most beautiful and expressive feature.', note: 'Clear water', created: '2026-12-20', links: [] },
    ],
    linkedNotes: [
      { id: 'note:Fieldnotes/Salt on the Jetty.md', title: 'Salt on the Jetty', folder: 'Fieldnotes', updated: '2026-12-25', words: 120 },
      { id: 'note:Fieldnotes/Winter Soundings.md', title: 'Winter Soundings', folder: 'Fieldnotes', updated: '2026-12-24', words: 110 },
    ],
    noteLinks: [
      { srcId: 'note:Fieldnotes/Salt on the Jetty.md', targetId: 'note:Fieldnotes/Winter Soundings.md' },
    ],
    manuscripts: [
      {
        id: 'ms-salt',
        title: 'The Salt Assize',
        started: '2026-06-01',
        lastEditedMs: Date.UTC(2026, 11, 26),
        chapters: [
          { id: 'ms-salt/01', n: 1, title: 'Low Water', lastEdited: '2026-12-25' },
          { id: 'ms-salt/02', n: 2, title: 'The Breakwater', lastEdited: '2026-12-26' },
        ],
      },
    ],
    memories: [],
    summons: [],
    discoveries: [],
    motifs: [],
    agents: [],
  };

  // (a) 1 opened unmarked 135-chapter borrowed book + 2 own linked notes -> 3 nodes total (1 work + 2 notes)
  const gA = buildRealGraph(
    { ...corpusSmall, works: [corpusSmall.works[0]], texts: mobyTexts, annotations: [], manuscripts: [] },
    { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } },
  );
  assert.equal(gA.nodes.length, 3, `Expected 3 nodes (1 work + 2 notes), got ${gA.nodes.length}`);
  assert.equal(gA.nodes.filter((n) => n.type === 'work').length, 1, 'Moby-Dick must collapse to 1 work node');
  assert.equal(gA.nodes.filter((n) => n.type === 'note').length, 2, 'Both own notes must appear');
  assert.equal(gA.workChapters['w-moby']?.length, 135, 'Full 135 chapter list stays available in workChapters');
  assert.ok(gA.edges.some((e) => e.kind === 'links'), 'Direct link between the two own notes must appear');

  // (b) Marked chapter in Walden stands out beside Walden; Moby-Dick stays 1 node; own novel keeps both chapters
  const gB = buildRealGraph(corpusSmall, {
    seed: 1,
    precomputedRelations: {
      links: [{ fromId: 'moby-ch-1', toId: 'walden-ch-9', weight: 0.7, shared: ['water', 'soundings'] }],
      workKeywords: new Map(),
    },
  });
  const mobyNodes = gB.nodes.filter((n) => (n.id === 'w-moby' || n.id.startsWith('moby-ch-')) && !n.id.includes(':'));
  const waldenNodes = gB.nodes.filter((n) => (n.id === 'w-walden' || n.id.startsWith('walden-ch-')) && !n.id.includes(':'));
  const msChapters = gB.nodes.filter((n) => n.id.startsWith('ms-salt/'));
  assert.equal(mobyNodes.length, 1, `Unmarked Moby-Dick should stay 1 node, got ${mobyNodes.length}`);
  assert.equal(waldenNodes.length, 2, `Walden with 1 marked chapter should show work + marked chapter, got ${waldenNodes.length}`);
  assert.ok(waldenNodes.some((n) => n.id === 'walden-ch-9'), 'Marked chapter The Ponds must stand out');
  assert.equal(msChapters.length, 2, 'Own manuscript must retain all its own chapters');
  assert.ok(
    gB.edges.some((e) => {
      const a = gB.nodes[e.source]?.id, b = gB.nodes[e.target]?.id;
      return (a === 'w-moby' && b === 'walden-ch-9') || (b === 'w-moby' && a === 'walden-ch-9');
    }),
    'Collapsed chapter endpoint must roll up to its work node',
  );
});

await check('growing from 3 to 30 to 300 things keeps existing clusters and nodes anchored without jumping', () => {
  const toPrev = (g) => ({
    clusters: new Map(g.clusters.map((c) => [c.id, { x: c.x, y: c.y, r: c.r }])),
    nodes: new Map(g.nodes.map((n) => [n.id, { x: n.x, y: n.y, clusterId: g.clusters[n.cluster]?.id }])),
  });

  const makeStep = (bookCount, noteCount) => {
    const works = Array.from({ length: bookCount }, (_, i) => ({
      id: `w-grow-${i + 1}`,
      title: `Voyage ${i + 1}`,
      short: `Voyage ${i + 1}`,
      year: 1850 + i,
      opened: true,
    }));
    const texts = works.flatMap((w) =>
      Array.from({ length: 10 }, (_, c) => ({ id: `${w.id}-ch-${c + 1}`, workId: w.id, title: `Ch ${c + 1}`, order: c + 1 })),
    );
    const folders = ['Fieldnotes', 'Craft', 'Characters', 'Harbours', 'Charts', 'Weather', 'Vessels'];
    const linkedNotes = Array.from({ length: noteCount }, (_, i) => {
      const folder = i < 2 ? 'Fieldnotes' : folders[i % folders.length];
      return { id: `note:${folder}/Note-${i + 1}.md`, title: `Note ${i + 1}`, folder, updated: '2026-12-20', words: 120 };
    });
    const noteLinks = [];
    for (let i = 1; i < noteCount; i++) {
      noteLinks.push({ srcId: linkedNotes[i - 1].id, targetId: linkedNotes[i].id });
    }
    return {
      meta: { today: '2026-12-26' },
      works,
      texts,
      annotations: [],
      linkedNotes,
      noteLinks,
      manuscripts: [],
      memories: [],
      summons: [],
      discoveries: [],
      motifs: [],
      agents: [],
    };
  };

  // Stage 1: 3 things (1 book + 2 linked notes)
  const g3 = buildRealGraph(makeStep(1, 2), { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g3.nodes.length, 3, `Stage 1 should have 3 nodes, got ${g3.nodes.length}`);

  // Stage 2: 30 things (3 books + 27 notes) using prevPositions from Stage 1
  const g30 = buildRealGraph(makeStep(3, 27), { seed: 1, prevPositions: toPrev(g3), precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g30.nodes.length, 30, `Stage 2 should have 30 nodes, got ${g30.nodes.length}`);

  // Stage 3: 300 things (12 books + 288 notes) using prevPositions from Stage 2
  const g300 = buildRealGraph(makeStep(12, 288), { seed: 1, prevPositions: toPrev(g30), precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g300.nodes.length, 300, `Stage 3 should have 300 nodes, got ${g300.nodes.length}`);

  const checkAnchored = (prev, next, label) => {
    const prevCl = new Map(prev.clusters.map((c) => [c.id, c]));
    for (const c of next.clusters) {
      const p = prevCl.get(c.id);
      if (!p) continue;
      const move = Math.hypot(c.x - p.x, c.y - p.y);
      assert.ok(move < 0.02, `${label}: cluster ${c.id} jumped by ${move.toFixed(3)}`);
    }
    const prevNd = new Map(prev.nodes.map((n) => [n.id, n]));
    for (const n of next.nodes) {
      const p = prevNd.get(n.id);
      if (!p) continue;
      if (prev.clusters[p.cluster]?.id !== next.clusters[n.cluster]?.id) continue;
      const move = Math.hypot(n.x - p.x, n.y - p.y);
      assert.ok(move < 0.06, `${label}: node ${n.id} jumped by ${move.toFixed(3)}`);
    }
  };

  checkAnchored(g3, g30, '3 -> 30');
  checkAnchored(g30, g300, '30 -> 300');
});

await check('Planet ring folder positions stay continuous when growing from 39 to 40 notes', () => {
  const projectFolders = (counts) => {
    const folders = [];
    let total = 0;
    counts.forEach((len, idx) => {
      const ids = [];
      for (let q = 0; q < len; q++) ids.push(total++);
      folders.push({ name: `Folder ${idx + 1}`, notes: ids });
    });
    const notes = {
      count: total,
      folders,
      weight: new Float32Array(total).fill(0.5),
      x: new Float32Array(total),
      y: new Float32Array(total),
      r: new Float32Array(total),
      seen: new Float32Array(total),
      begun: new Float32Array(folders.length).fill(1),
    };
    const S = { vcx: 640, vcy: 400, uiScale: 1, morph: 0, ringed: [] };
    const C = { R: [1, 0, 0], U: [0, 1, 0], F: [0, 0, -1], Ew: [0, 0, 3.6], fpx: 700, rel: 0.4 };
    const painter = planetRing({ S, C, reduced: true, names: () => null })(notes);
    painter.step(0, 0, { w: 1280, h: 800, dpr: 1 });
    return folders.map((f) => {
      const mx = f.notes.reduce((s, k) => s + notes.x[k], 0) / f.notes.length;
      const my = f.notes.reduce((s, k) => s + notes.y[k], 0) / f.notes.length;
      return { name: f.name, x: mx, y: my };
    });
  };
  const at39 = projectFolders([4, 4, 4, 4, 4, 4, 4, 4, 4, 3]);
  const at40 = projectFolders([4, 4, 4, 4, 4, 4, 4, 4, 4, 4]);
  for (let k = 0; k < at39.length; k++) {
    const shift = Math.hypot(at40[k].x - at39[k].x, at40[k].y - at39[k].y);
    assert.ok(shift < 45, `Folder ${k + 1} jumped by ${shift.toFixed(1)} px across 39 -> 40 notes`);
  }
  const firstShift = Math.hypot(at40[0].x - at39[0].x, at40[0].y - at39[0].y);
  assert.ok(firstShift < 5, `Primary folder shifted by ${firstShift.toFixed(1)} px across 39 -> 40 notes`);
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
