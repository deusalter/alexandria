#!/usr/bin/env node
// Tests for GET /api/graph?shape=atlas (true unfolded folder tree `lands`, no cap below 20,000 notes,
// Books/Drafts lands with tied-only chapters, cache isolation from classic shape, and agent privacy).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, closeArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { graphForAgents } from '../server/graph-private.mjs';
import { buildRealGraph } from '../server/graph-real.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { createManuscript, saveManuscriptChapter, createAnnotation } from '../server/writes.mjs';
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

function makeNote(folder, name, seq) {
  const relPath = folder ? `${folder}/${name}.md` : `${name}.md`;
  return {
    id: `note:${relPath}`,
    relPath,
    folder,
    title: name,
    updated: `2026-03-${String((seq % 28) + 1).padStart(2, '0')}`,
  };
}

// 1. True folder tree with > 20 top folders, 3-level nesting, wrapper parent with 0 direct notes, and root notes.
await check('atlas emits full unfolded folder tree without 12-cluster folding', async () => {
  const notes = [];
  let seq = 1;
  const topNames = [
    'Alder', 'Birch', 'Cedar', 'Damson', 'Elm', 'Fir',
    'Gorse', 'Hazel', 'Ivy', 'Juniper', 'Kestrel', 'Larch',
    'Maple', 'Nettle', 'Oak', 'Pine', 'Quince', 'Rowan',
  ];
  for (const top of topNames) {
    notes.push(makeNote(top, `${top}-overview`, seq++));
  }
  // 3-level nesting where intermediate folder `Harbor/Charts` has zero direct notes
  notes.push(makeNote('Harbor/Charts/Estuary', 'tide-table', seq++));
  notes.push(makeNote('Harbor/Charts/Estuary', 'shoal-depth', seq++));
  notes.push(makeNote('Harbor/Charts/Channel', 'buoy-list', seq++));
  notes.push(makeNote('Harbor/Logs', 'autumn-watch', seq++));
  // Root-level note
  notes.push(makeNote('', 'loose-index', seq++));

  const corpus = { meta: { today: '2026-04-01' }, linkedNotes: notes };
  const atlas = buildRealGraph(corpus, { shape: 'atlas' });
  const classic = buildRealGraph(corpus);

  // Classic stays unchanged: no lands, no node.land, folded <= 12 folder clusters
  assert.equal(classic.lands, undefined, 'classic graph must not carry lands');
  assert.ok(classic.nodes.every((n) => n.land === undefined), 'classic nodes must not carry land');
  const classicFolders = classic.clusters.filter((c) => c.kind === 'folder');
  assert.ok(classicFolders.length <= 12, `classic folded folders should stay <= 12, got ${classicFolders.length}`);

  // Atlas keeps every single folder and ancestor folder unfolded
  assert.ok(Array.isArray(atlas.lands), 'atlas graph must carry lands array');
  const landMap = new Map(atlas.lands.map((l) => [l.id, l]));
  for (const top of topNames) {
    const l = landMap.get(top);
    assert.ok(l, `missing top land ${top}`);
    assert.equal(l.name, top);
    assert.equal(l.parent, null);
    assert.equal(l.notes, 1);
  }
  // Intermediate ancestor `Harbor` and `Harbor/Charts` must exist with accurate subtree counts
  assert.deepEqual(landMap.get('Harbor'), { id: 'Harbor', name: 'Harbor', parent: null, notes: 4 });
  assert.deepEqual(landMap.get('Harbor/Charts'), { id: 'Harbor/Charts', name: 'Charts', parent: 'Harbor', notes: 3 });
  assert.deepEqual(landMap.get('Harbor/Charts/Estuary'), { id: 'Harbor/Charts/Estuary', name: 'Estuary', parent: 'Harbor/Charts', notes: 2 });
  assert.deepEqual(landMap.get('Harbor/Charts/Channel'), { id: 'Harbor/Charts/Channel', name: 'Channel', parent: 'Harbor/Charts', notes: 1 });
  assert.deepEqual(landMap.get('Harbor/Logs'), { id: 'Harbor/Logs', name: 'Logs', parent: 'Harbor', notes: 1 });
  assert.deepEqual(landMap.get('.'), { id: '.', name: 'Notes', parent: null, notes: 1 });

  // Parents must always precede children in `lands`
  const seen = new Set();
  for (const l of atlas.lands) {
    if (l.parent !== null) {
      assert.ok(seen.has(l.parent), `parent ${l.parent} must appear before child ${l.id}`);
    }
    seen.add(l.id);
  }

  // Every node has `land` pointing to an existing land
  assert.equal(atlas.nodes.length, notes.length);
  for (const n of atlas.nodes) {
    assert.ok(typeof n.land === 'string' && landMap.has(n.land), `node ${n.id} has invalid land ${n.land}`);
  }
  const estuaryNode = atlas.nodes.find((n) => n.id === 'note:Harbor/Charts/Estuary/tide-table.md');
  assert.equal(estuaryNode.land, 'Harbor/Charts/Estuary');
  const rootNode = atlas.nodes.find((n) => n.id === 'note:loose-index.md');
  assert.equal(rootNode.land, '.');
});

// 2. Books in "Books", Drafts in "Drafts", chapters ONLY when something is tied to them.
await check('atlas places books in Books and drafts in Drafts with tied chapters only', async () => {
  const works = [
    { id: 'w-salt', title: 'Salt Roads', short: 'Salt Roads', year: 1892 },
    { id: 'w-glass', title: 'Glass Meridians', short: 'Glass Meridians', year: 1904 },
    { id: 'w-peat', title: 'Peat Lanterns', short: 'Peat Lanterns', year: 1911 },
  ];
  const texts = [];
  for (const w of works) {
    for (let c = 1; c <= 5; c++) {
      texts.push({ id: `t-${w.id}-${c}`, workId: w.id, n: c, short: `Ch ${c}`, title: `${w.short} — Chapter ${c}` });
    }
  }
  const manuscripts = [
    {
      id: 'ms-bell',
      title: 'The Bell Foundry',
      started: '2026-01-10',
      chapters: [
        { id: 'ms-bell:ch1', n: 1, title: 'Kiln', lastEdited: '2026-01-11' },
        { id: 'ms-bell:ch2', n: 2, title: 'Pouring', lastEdited: '2026-01-12' },
        { id: 'ms-bell:ch3', n: 3, title: 'Tuning', lastEdited: '2026-01-13' },
      ],
      characters: [{ id: 'ch-orla', name: 'Orla' }],
    },
    {
      id: 'ms-moor',
      title: 'Moorland Watch',
      started: '2026-02-01',
      chapters: [
        { id: 'ms-moor:ch1', n: 1, title: 'Mist', lastEdited: '2026-02-02' },
        { id: 'ms-moor:ch2', n: 2, title: 'Cairn', lastEdited: '2026-02-03' },
      ],
      characters: [],
    },
  ];
  const linkedNotes = [
    makeNote('Research/Metals', 'bronze-alloy', 1),
    makeNote('Research/Navigation', 'meridian-note', 2),
  ];
  // Ties:
  // - Book `w-salt` ch 2 has an annotation
  // - Book `w-glass` ch 4 is linked by a note
  // - Draft `ms-bell:ch2` cites book `w-salt`
  // - Draft `ms-moor:ch1` is linked by a note
  // - Untied chapters of `w-glass` (ch 1) and `w-peat` (ch 1) share a cross-book textual link (should roll up to works)
  const corpus = {
    meta: { today: '2026-04-01' },
    works,
    texts,
    manuscripts,
    manuscriptCitations: [{ msId: 'ms-bell', chapterId: 'ms-bell:ch2', workId: 'w-salt' }],
    annotations: [{ id: 'ann-1', workId: 'w-salt', textId: 't-w-salt-2', target: 't-w-salt-2', note: 'Key passage on salt trade', date: '2026-03-01' }],
    linkedNotes,
    noteLinks: [
      { srcId: 'note:Research/Navigation/meridian-note.md', targetId: 't-w-glass-4' },
      { srcId: 'note:Research/Metals/bronze-alloy.md', targetId: 'ms-moor:ch1' },
    ],
  };

  const atlas = buildRealGraph(corpus, {
    shape: 'atlas',
    precomputedRelations: {
      links: [{ fromId: 't-w-glass-1', toId: 't-w-peat-1', kind: 'bridges', weight: 0.7, why: 'Both use sextant, azimuth and compass.' }],
      workKeywords: new Map(),
    },
  });

  const landMap = new Map(atlas.lands.map((l) => [l.id, l]));
  const nodeById = new Map(atlas.nodes.map((n) => [n.id, n]));

  assert.ok(landMap.has('Books'), 'must have Books land');
  assert.equal(landMap.get('Books').parent, null);
  assert.ok(landMap.has('Drafts'), 'must have Drafts land');
  assert.equal(landMap.get('Drafts').parent, null);

  // All 3 books stand in "Books"
  for (const w of works) {
    assert.equal(nodeById.get(w.id)?.land, 'Books', `book ${w.id} must be in Books`);
  }
  // Only tied book chapters appear
  assert.equal(nodeById.get('t-w-salt-2')?.land, 'Books');
  assert.equal(nodeById.get('t-w-glass-4')?.land, 'Books');
  assert.equal(nodeById.has('t-w-salt-1'), false, 'untied book chapter must be omitted');
  assert.equal(nodeById.has('t-w-peat-1'), false, 'untied book chapter must be omitted');

  // Cross-book textual link between untied chapters rolls up to their work nodes
  const glassIdx = nodeById.get('w-glass').index;
  const peatIdx = nodeById.get('w-peat').index;
  const rolledEdge = atlas.edges.find(
    (e) => (e.source === glassIdx && e.target === peatIdx) || (e.source === peatIdx && e.target === glassIdx)
  );
  assert.ok(rolledEdge, 'cross-book textual link between untied chapters must roll up to works');

  // Both drafts stand in "Drafts", only tied draft chapters appear
  assert.equal(nodeById.get('ms-bell')?.land, 'Drafts');
  assert.equal(nodeById.get('ms-moor')?.land, 'Drafts');
  assert.equal(nodeById.get('ms-bell:ch2')?.land, 'Drafts');
  assert.equal(nodeById.get('ms-moor:ch1')?.land, 'Drafts');
  assert.equal(nodeById.has('ms-bell:ch1'), false, 'untied draft chapter ms-bell:ch1 must be omitted');
  assert.equal(nodeById.has('ms-bell:ch3'), false, 'untied draft chapter ms-bell:ch3 must be omitted');
  assert.equal(nodeById.has('ms-moor:ch2'), false, 'untied draft chapter ms-moor:ch2 must be omitted');
  assert.equal(nodeById.get('ch-orla')?.land, 'Drafts');

  // Books-only archive (no notes, no drafts) also keeps untied book chapters out of "Books"
  const booksOnly = buildRealGraph({ meta: { today: '2026-04-01' }, works, texts }, { shape: 'atlas' });
  assert.equal(booksOnly.nodes.length, 3, 'books-only atlas should hold only the 3 untied works');
  assert.ok(booksOnly.nodes.every((n) => n.land === 'Books'));
});

// 3. No cap below 20,000 notes (verified at 7,500 vs classic's 6,000 cap, and at 20,000 notes).
await check('atlas keeps all notes up to 20,000 without thinning', async () => {
  const folders = Array.from({ length: 40 }, (_, i) => `Domain-${String(i + 1).padStart(2, '0')}/Sub-${(i % 4) + 1}`);
  const notes7500 = Array.from({ length: 7500 }, (_, i) => makeNote(folders[i % folders.length], `entry-${i + 1}`, i + 1));

  const classic = buildRealGraph({ meta: { today: '2026-04-01' }, linkedNotes: notes7500 });
  assert.ok(classic.nodes.length <= 6000 && classic.left.notes > 0, 'classic should still thin above 6,000');

  const atlas7500 = buildRealGraph({ meta: { today: '2026-04-01' }, linkedNotes: notes7500 }, { shape: 'atlas' });
  assert.equal(atlas7500.left.notes, 0, 'atlas must not thin 7,500 notes');
  assert.equal(atlas7500.nodes.length, 7500);

  const notes20k = Array.from({ length: 20000 }, (_, i) => makeNote(folders[i % folders.length], `item-${i + 1}`, i + 1));
  const atlas20k = buildRealGraph({ meta: { today: '2026-04-01' }, linkedNotes: notes20k }, { shape: 'atlas' });
  assert.equal(atlas20k.left.notes, 0, 'atlas must not cap below 20,000 notes');
  assert.equal(atlas20k.nodes.length, 20000);
  // 40 top folders + 40 child folders = 80 lands
  assert.equal(atlas20k.lands.length, 80);
});

// 4. User note folder literally named "Books" or "Drafts" never collides with library Books / Studio Drafts.
await check('user note folders named Books or Drafts do not collide with Books and Drafts lands', async () => {
  const corpus = {
    meta: { today: '2026-04-01' },
    works: [{ id: 'w-amber', title: 'Amber Coast', short: 'Amber Coast', year: 1920 }],
    texts: [{ id: 't-amber-1', workId: 'w-amber', n: 1, short: 'Ch 1', title: 'Amber Coast — Ch 1' }],
    manuscripts: [{ id: 'ms-tide', title: 'Low Tide', started: '2026-01-01', chapters: [], characters: [] }],
    linkedNotes: [
      makeNote('Books/Reviews', 'review-one', 1),
      makeNote('Drafts/Ideas', 'idea-one', 2),
    ],
  };
  const atlas = buildRealGraph(corpus, { shape: 'atlas' });
  const landMap = new Map(atlas.lands.map((l) => [l.id, l]));
  const nodeById = new Map(atlas.nodes.map((n) => [n.id, n]));

  assert.equal(nodeById.get('note:Books/Reviews/review-one.md').land, 'Books/Reviews');
  assert.equal(landMap.get('Books/Reviews').parent, 'Books');
  assert.equal(landMap.get('Books').notes, 1);

  const bookLandId = nodeById.get('w-amber').land;
  assert.notEqual(bookLandId, 'Books', 'library books must not collide with note folder Books');
  assert.equal(landMap.get(bookLandId).name, 'Books');

  const draftLandId = nodeById.get('ms-tide').land;
  assert.notEqual(draftLandId, 'Drafts', 'studio drafts must not collide with note folder Drafts');
  assert.equal(landMap.get(draftLandId).name, 'Drafts');
});

// 5. End-to-end HTTP GET /api/graph?shape=atlas vs GET /api/graph cache isolation and agent privacy.
await check('GET /api/graph?shape=atlas serves unfolded lands, isolates cache, and respects privacy', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-atlas-shape-'));
  let srv = null;
  try {
    await ensureArchiveLayout(dir);

    // Create 16 top-level folders (exceeding classic's 12 cap) + nested folder + private folder
    const noteDir = path.join(dir, 'memory', 'notes');
    const folders = Array.from({ length: 16 }, (_, i) => `Shelf-${String(i + 1).padStart(2, '0')}`);
    for (const f of folders) {
      const fDir = path.join(noteDir, f);
      await fs.mkdir(fDir, { recursive: true });
      await fs.writeFile(path.join(fDir, 'page.md'), `# ${f}\n\nNotes for ${f}.\n`, 'utf8');
    }
    await fs.mkdir(path.join(noteDir, 'Study', 'Botany', 'Ferns'), { recursive: true });
    await fs.writeFile(path.join(noteDir, 'Study', 'Botany', 'Ferns', 'bracken.md'), '# Bracken\n\nWoodland fern.\n', 'utf8');
    await fs.mkdir(path.join(noteDir, 'Private', 'Diary'), { recursive: true });
    await fs.writeFile(path.join(noteDir, 'Private', 'Diary', 'hidden.md'), '# Hidden\n\nNot for agents.\n', 'utf8');
    await fs.mkdir(path.join(noteDir, 'Private', 'Cast'), { recursive: true });
    await fs.writeFile(path.join(noteDir, 'Private', 'Cast', 'Tamsin.md'), '# Tamsin\n\nClosed character note.\n', 'utf8');

    // Import one book with 2 chapters and annotate only chapter 1
    const epubBuf = createSampleEpub({
      title: 'Cairn Almanac',
      author: 'Rowan Hale',
      chapters: [
        { title: 'First Frost', body: ['Frost gathers along the limestone ridge at dawn.'] },
        { title: 'Second Thaw', body: ['Meltwater runs clear across the stone sill.'] },
      ],
    });
    const imported = await importEpubBuffer(dir, epubBuf, 'cairn-almanac.epub');
    const ch1Id = typeof imported.texts[0] === 'string' ? imported.texts[0] : imported.texts[0].id;
    const ch2Id = typeof imported.texts[1] === 'string' ? imported.texts[1] : imported.texts[1].id;
    await createAnnotation(dir, {
      workId: imported.work.id,
      textId: ch1Id,
      target: ch1Id,
      kind: 'note',
      note: 'Limestone ridge observation',
      quote: 'Frost gathers along the limestone ridge at dawn.',
    });

    // Create one manuscript with 2 chapters and 1 character matching the closed note Tamsin
    const { manuscript: ms } = await createManuscript(dir, { title: 'Quarry Letters', kind: 'novel' });
    await saveManuscriptChapter(dir, ms.id, 1, { title: 'Stone', text: 'Chapter one draft.' });
    await saveManuscriptChapter(dir, ms.id, 2, { title: 'Lime', text: 'Chapter two draft.' });
    const msMetaPath = path.join(dir, 'manuscripts', ms.id, 'manuscript.json');
    const msMeta = JSON.parse(await fs.readFile(msMetaPath, 'utf8'));
    msMeta.characters = [{ id: 'ch-tamsin', name: 'Tamsin', role: 'surveyor' }];
    await fs.writeFile(msMetaPath, JSON.stringify(msMeta, null, 2), 'utf8');

    // Exclude Private folder from agents
    await setExclusion(dir, 'note-folder:Private', true, { label: 'Private' });

    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${srv.port}`;
    const headers = { 'X-Alexandria-Token': srv.token };

    // Request classic first, then atlas, then classic again (verify cache isolation)
    const classicRes = await fetch(`${base}/api/graph`, { headers });
    assert.equal(classicRes.status, 200);
    const classic = await classicRes.json();
    assert.equal(classic.lands, undefined, 'classic HTTP response must not include lands');
    assert.ok(classic.clusters.filter((c) => c.kind === 'folder').length <= 12, 'classic HTTP folds folders to <= 12');

    const atlasRes = await fetch(`${base}/api/graph?shape=atlas`, { headers });
    assert.equal(atlasRes.status, 200);
    const atlas = await atlasRes.json();
    assert.ok(Array.isArray(atlas.lands), 'atlas HTTP response must include lands');
    const landMap = new Map(atlas.lands.map((l) => [l.id, l]));
    for (const f of folders) {
      assert.ok(landMap.has(f), `HTTP atlas missing folder land ${f}`);
    }
    assert.equal(landMap.get('Study/Botany/Ferns')?.parent, 'Study/Botany');
    assert.equal(landMap.get('Study/Botany')?.parent, 'Study');
    assert.equal(landMap.get('Study')?.parent, null);
    assert.ok(landMap.has('Books'), 'HTTP atlas missing Books land');
    assert.ok(landMap.has('Drafts'), 'HTTP atlas missing Drafts land');

    const nodeIds = new Set(atlas.nodes.map((n) => n.id));
    assert.ok(nodeIds.has(ch1Id), 'annotated book chapter must be present in atlas');
    assert.ok(!nodeIds.has(ch2Id), 'untied book chapter must be omitted in atlas');
    assert.ok(nodeIds.has(ms.id), 'manuscript work node must be present in atlas');
    assert.ok(!atlas.nodes.some((n) => n.type === 'scene'), 'untied draft chapters must be omitted in atlas');

    // Classic still returns classic from cache
    const classicAgain = await (await fetch(`${base}/api/graph`, { headers })).json();
    assert.equal(classicAgain.lands, undefined, 'classic cache must stay isolated from atlas');

    // Agent privacy on atlas graph: Private lands vanish, open character Tamsin is restored in Drafts
    const fullAtlas = await getCachedGraph(dir, { shape: 'atlas' });
    const { graph: safeAtlas } = await graphForAgents(dir, fullAtlas);
    assert.ok(!safeAtlas.lands.some((l) => l.id === 'Private' || l.id.startsWith('Private/')), 'closed lands must not leak to agents');
    assert.ok(!safeAtlas.nodes.some((n) => n.id.includes('Private/')), 'closed notes must not leak to agents');
    assert.ok(safeAtlas.lands.some((l) => l.id === 'Study/Botany/Ferns'), 'open lands must remain visible to agents');
    const restoredChar = safeAtlas.nodes.find((n) => n.id === 'ch-tamsin');
    assert.ok(restoredChar, 'open character whose merged note is closed must be restored for agents');
    assert.equal(restoredChar.land, 'Drafts', 'restored character must sit in Drafts land');
  } finally {
    if (srv) await srv.close().catch(() => {});
    try { closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

if (failed > 0) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll graph-atlas-shape checks passed.');
