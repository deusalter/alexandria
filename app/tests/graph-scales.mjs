#!/usr/bin/env node
// Scaling, adaptive folder regions, own-work centrality, and 10 / 150 / 500-book tests
// for server/graph-regions.mjs and server/graph-real.mjs.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { partitionFolderRegions } from '../server/graph-regions.mjs';
import { buildClientGraphSource, buildRealGraph, graphToTyped } from '../server/graph-real.mjs';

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

await check('scales cleanly across 10, 150, and 500 books + 5,000 notes and preserves client clone metadata', () => {
  // 10 books with zero ties: small library keeps all 10 lit
  const c10 = makeSyntheticCorpus({ bookCount: 10, litCount: 0, noteCount: 0 });
  const g10 = buildRealGraph(c10, { seed: 1, precomputedRelations: { links: [], workKeywords: new Map() } });
  assert.equal(g10.ground.unopenedBooks, 0, '10-book starter library keeps all books lit');
  assert.equal(g10.clusters.length, 10, '10-book library has 10 clusters');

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

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
