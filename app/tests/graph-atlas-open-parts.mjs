#!/usr/bin/env node
// Tests that agents see every open part of the Atlas while anything closed or withheld
// (including its name, folders, chapters, and cluster metadata) stays completely absent.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, closeArchiveIndex } from '../server/archive.mjs';
import { handleArrange, resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';
import { saveDiscovery } from '../server/connections/store.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { graphForAgents, stateForAgents } from '../server/graph-private.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { getExclusions, setExclusion, setUnisolatedAgentAllowance } from '../server/memory/index.mjs';
import { createAnnotation } from '../server/writes.mjs';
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

async function writeNote(dir, rel, body) {
  const full = path.join(dir, 'memory', 'notes', ...rel.split('/'));
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, body, 'utf8');
}

async function clearExclusions(dir) {
  const cur = await getExclusions(dir);
  for (const item of cur.items) {
    await setExclusion(dir, item.ref, false);
  }
}

// Build one realistic invented archive once and run every privacy case cleanly against it.
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-atlas-open-'));
try {
  await ensureArchiveLayout(dir);

  // Ten invented books (all live together in the Atlas `Books` group).
  const bookSpecs = [
    { title: 'Salt Almanac', author: 'Maren Kestrel', unique: 'estuary-salt-almanac' },
    { title: 'Harbor Register', author: 'Tavin Rook', unique: 'quay-harbor-register' },
    { title: 'Lantern Chart', author: 'Bryn Alder', unique: 'beacon-lantern-chart' },
    { title: 'Tidal Ledger', author: 'Corin Fen', unique: 'neap-tidal-ledger' },
    { title: 'Quarry Notes', author: 'Selma Flint', unique: 'basalt-quarry-notes' },
    { title: 'Sluice Manual', author: 'Oran Weir', unique: 'lockgate-sluice-manual' },
    { title: 'Cairn Atlas', author: 'Nessa Moor', unique: 'ridge-cairn-atlas' },
    { title: 'Reed Gazette', author: 'Perrin Marsh', unique: 'sedge-reed-gazette' },
    { title: 'Kiln Compendium', author: 'Dara Ash', unique: 'glaze-kiln-compendium' },
    { title: 'Velvet Mire', author: 'Lorne Peat', unique: 'hollow-velvet-mire' },
  ];
  const books = [];
  for (const spec of bookSpecs) {
    const epub = createSampleEpub({
      title: spec.title,
      author: spec.author,
      chapters: [
        {
          title: `${spec.title} Opening`,
          body: [
            `A survey of ${spec.unique} written beside the breakwater.`,
            `Measured markings recorded for ${spec.title} in calm weather.`,
          ],
        },
        {
          title: `${spec.title} Appendix`,
          body: [`Further tables and soundings for ${spec.title}.`],
        },
      ],
    });
    const res = await importEpubBuffer(dir, epub, { filename: `${spec.unique}.epub` });
    books.push({ ...spec, work: res.work, textIds: res.work.textIds || [] });
  }

  // Tie one chapter of an open book (Salt Almanac) and one chapter of the book we will close (Velvet Mire).
  const openBook = books[0];
  const closedBook = books[9];
  await createAnnotation(dir, {
    workId: openBook.work.id,
    textId: openBook.textIds[0],
    target: `${openBook.textIds[0]}:1`,
    kind: 'note',
    quote: 'beside the breakwater',
    note: 'Open margin remark on Salt Almanac.',
  });
  await createAnnotation(dir, {
    workId: closedBook.work.id,
    textId: closedBook.textIds[0],
    target: `${closedBook.textIds[0]}:1`,
    kind: 'note',
    quote: 'hollow-velvet-mire',
    note: 'Private remark on Velvet Mire.',
  });

  // Top folder `Fieldwork` with three subfolders (Estuary, Quarries, Vaulted) + single-note subfolder `Solo`.
  await writeNote(dir, 'Fieldwork/Estuary/Open Tide.md', '# Open Tide\n\nLinks to [[Basalt Bench]] and [[Sealed Sounding]].\n');
  await writeNote(dir, 'Fieldwork/Estuary/Quiet Tide.md', '# Quiet Tide\n\nPrivate tide record linking to [[Open Tide]].\n');
  await writeNote(dir, 'Fieldwork/Quarries/Basalt Bench.md', '# Basalt Bench\n\nNotes on quarry steps and [[Open Tide]].\n');
  await writeNote(dir, 'Fieldwork/Quarries/Chalk Seam.md', '# Chalk Seam\n\nStratigraphy across the eastern rim.\n');
  await writeNote(dir, 'Fieldwork/Vaulted/Sealed Sounding.md', '# Sealed Sounding\n\nConfidential depth sounding under the north pier.\n');
  await writeNote(dir, 'Fieldwork/Vaulted/Hidden Lock.md', '# Hidden Lock\n\nUnpublished note inside the Vaulted subfolder.\n');
  await writeNote(dir, 'Fieldwork/Solo/Lone Sheet.md', '# Lone Sheet\n\nOnly note inside Solo.\n');

  // Two separate top folders for "all of a group closed" checks.
  await writeNote(dir, 'Hearth/Diaries/Winter Entry.md', '# Winter Entry\n\nPersonal hearth log.\n');
  await writeNote(dir, 'Hearth/Diaries/Spring Entry.md', '# Spring Entry\n\nPersonal spring log.\n');
  await writeNote(dir, 'Lanterns/Wick Note.md', '# Wick Note\n\nSingle lantern note.\n');

  // Two manuscripts sharing the Atlas `Drafts` group, each with an unmerged character.
  const openMs = { id: 'ms-glass-weir', title: 'The Glass Weir' };
  const openMsDir = path.join(dir, 'manuscripts', 'glass-weir');
  await fs.mkdir(openMsDir, { recursive: true });
  await fs.writeFile(
    path.join(openMsDir, 'manuscript.json'),
    JSON.stringify({
      id: openMs.id,
      title: openMs.title,
      started: '2026-10-01',
      chapters: [{ id: 'ms-glass-weir/01', n: 1, title: 'Sluice Morning', file: '01-sluice-morning.md', lastEdited: '2026-12-01' }],
      characters: [{ id: 'ch-rowan-lock', name: 'Rowan Lock', role: 'keeper' }],
    }, null, 2),
    'utf8',
  );
  await fs.writeFile(path.join(openMsDir, '01-sluice-morning.md'), '# Sluice Morning\n\nOpen draft scene.\n', 'utf8');

  const closedMs = { id: 'ms-amber-cellar', title: 'The Amber Cellar' };
  const closedMsDir = path.join(dir, 'manuscripts', 'amber-cellar');
  await fs.mkdir(closedMsDir, { recursive: true });
  await fs.writeFile(
    path.join(closedMsDir, 'manuscript.json'),
    JSON.stringify({
      id: closedMs.id,
      title: closedMs.title,
      started: '2026-10-02',
      chapters: [{ id: 'ms-amber-cellar/01', n: 1, title: 'Sealed Vault', file: '01-sealed-vault.md', lastEdited: '2026-12-02' }],
      characters: [{ id: 'ch-mira-ash', name: 'Mira Ash', role: 'archivist' }],
    }, null, 2),
    'utf8',
  );
  await fs.writeFile(path.join(closedMsDir, '01-sealed-vault.md'), '# Sealed Vault\n\nClosed draft scene.\n', 'utf8');

  const fullAtlas = await getCachedGraph(dir, { shape: 'atlas' });
  const fullClassic = await getCachedGraph(dir);

  // 1. One book of ten closed: closed book + its chapter + annotation vanish, other nine books stay in Books.
  await check('one closed book of ten stays out while the other nine stay in Atlas Books', async () => {
    await clearExclusions(dir);
    await setExclusion(dir, closedBook.work.id, true, { label: closedBook.title });

    const { graph: ag, withheld } = await graphForAgents(dir, fullAtlas);
    const json = JSON.stringify(ag);

    assert.ok(!json.includes('Velvet Mire'), 'closed book title must not appear anywhere in agent graph');
    assert.ok(!json.includes(closedBook.work.id), 'closed book workId must not appear anywhere in agent graph');
    assert.ok(!json.includes(closedBook.textIds[0]), 'closed book chapter id must not appear anywhere in agent graph');
    assert.ok(!json.includes('Private remark on Velvet Mire'), 'closed book annotation must not appear in agent graph');
    assert.equal(ag.workChapters?.[closedBook.work.id], undefined, 'closed book workChapters must be omitted');

    // The other nine books stay intact inside Books.
    const booksCluster = ag.clusters.find((c) => c.id === 'c-atlas-books');
    assert.ok(booksCluster, 'Books cluster must stay open');
    assert.ok(!withheld.has(booksCluster.index), 'Books cluster must not be withheld when nine books are open');
    assert.equal(booksCluster.workIds.length, 9, `expected 9 open workIds in Books, got ${booksCluster.workIds.length}`);
    for (const b of books.slice(0, 9)) {
      assert.ok(ag.nodes.some((n) => n.id === b.work.id), `open book ${b.title} must remain in agent graph`);
      assert.ok(booksCluster.workIds.includes(b.work.id), `open book ${b.work.id} must remain in Books workIds`);
    }
    assert.ok(ag.nodes.some((n) => n.id === openBook.textIds[0]), 'open book tied chapter must remain');
    assert.ok(ag.workChapters?.[openBook.work.id]?.length >= 2, 'open book workChapters must remain');

    const booksLand = ag.lands.find((l) => l.id === 'Books');
    assert.ok(booksLand && booksLand.notes > 0, 'Books land must stay open');
    const expectedBooksNodes = ag.nodes.filter((n) => n.land === 'Books').length;
    assert.equal(booksLand.notes, expectedBooksNodes, 'Books land count must match open nodes with zero gap');
    assert.equal(booksCluster.size, expectedBooksNodes, 'Books cluster size must match open nodes');

    const { state } = await stateForAgents(dir, {
      graphName: 'Atlas',
      lands: fullAtlas.lands.map((l) => ({ id: l.id, name: l.name, notes: l.notes, parent: l.parent })),
    });
    const stateBooks = state.lands.find((l) => l.id === 'Books');
    assert.equal(stateBooks?.notes, expectedBooksNodes, 'stateForAgents Books count must match open nodes');
  });

  // 2. One subfolder of three closed: closed subfolder + its name/path/notes vanish, other two subfolders stay.
  await check('one closed subfolder of three stays out while sibling subfolders and parent stay open', async () => {
    await clearExclusions(dir);
    await setExclusion(dir, 'note-folder:Fieldwork/Vaulted', true, { label: 'Vaulted' });

    const { graph: ag, withheld } = await graphForAgents(dir, fullAtlas);
    const json = JSON.stringify(ag);

    assert.ok(!json.includes('Vaulted'), 'closed subfolder name must not appear anywhere in agent graph');
    assert.ok(!json.includes('Sealed Sounding'), 'closed subfolder note title must not appear');
    assert.ok(!json.includes('Hidden Lock'), 'second closed subfolder note must not appear');

    const landMap = new Map(ag.lands.map((l) => [l.id, l]));
    assert.equal(landMap.has('Fieldwork/Vaulted'), false, 'closed subfolder land must vanish');
    assert.equal(landMap.get('Fieldwork/Estuary')?.notes, 2, 'open sibling Estuary must keep 2 notes');
    assert.equal(landMap.get('Fieldwork/Quarries')?.notes, 2, 'open sibling Quarries must keep 2 notes');
    assert.equal(landMap.get('Fieldwork/Solo')?.notes, 1, 'open sibling Solo must keep 1 note');
    assert.equal(landMap.get('Fieldwork')?.notes, 5, 'parent Fieldwork count must exclude closed subfolder with zero gap');

    const fwCluster = ag.clusters.find((c) => c.folder === 'Fieldwork');
    assert.ok(fwCluster && !withheld.has(fwCluster.index), 'Fieldwork cluster must stay open');
    assert.equal(fwCluster.size, 5, 'Fieldwork cluster size must equal 5 open notes');
    assert.ok(!fwCluster.folders.some((f) => f.includes('Vaulted')), 'Fieldwork cluster.folders must omit Vaulted');
    assert.ok(fwCluster.folders.includes('Fieldwork/Estuary'), 'Fieldwork cluster.folders must keep Estuary');
    assert.ok(fwCluster.folders.includes('Fieldwork/Quarries'), 'Fieldwork cluster.folders must keep Quarries');
    assert.ok(!(fwCluster.subfolders || []).some((sf) => sf.name === 'Vaulted' || sf.path.includes('Vaulted')), 'cluster.subfolders must omit Vaulted');

    // Open-to-open wikilink survives, open-to-closed wikilink disappears from degree.
    const openTide = ag.nodes.find((n) => n.id === 'note:Fieldwork/Estuary/Open Tide.md');
    assert.ok(openTide, 'Open Tide must remain');
    // Open Tide links to Basalt Bench (open) and Quiet Tide links to Open Tide (open), while Vaulted link is dropped.
    const openTideIdx = ag.nodes.indexOf(openTide);
    const tideNeighbors = ag.edges
      .filter((e) => e.source === openTideIdx || e.target === openTideIdx)
      .map((e) => ag.nodes[e.source === openTideIdx ? e.target : e.source].id);
    assert.ok(tideNeighbors.includes('note:Fieldwork/Quarries/Basalt Bench.md'), 'open->open wikilink must survive');
    assert.ok(!tideNeighbors.some((id) => id.includes('Vaulted')), 'open->closed wikilink must vanish');
  });

  // 3. One single note closed (both among siblings and as the lone note of a subfolder).
  await check('one closed note stays out while its sibling, folder, and other groups stay open', async () => {
    await clearExclusions(dir);
    await setExclusion(dir, 'note:Fieldwork/Estuary/Quiet Tide.md', true, { label: 'Quiet Tide' });
    await setExclusion(dir, 'note:Fieldwork/Solo/Lone Sheet.md', true, { label: 'Lone Sheet' });

    const { graph: ag } = await graphForAgents(dir, fullAtlas);
    const json = JSON.stringify(ag);

    assert.ok(!json.includes('Quiet Tide'), 'closed note must not appear anywhere in agent graph');
    assert.ok(!json.includes('Lone Sheet'), 'lone closed note must not appear anywhere in agent graph');
    assert.ok(!json.includes('Fieldwork/Solo'), 'subfolder whose only note is closed must not leak in lands or clusters');

    const landMap = new Map(ag.lands.map((l) => [l.id, l]));
    assert.equal(landMap.get('Fieldwork/Estuary')?.notes, 1, 'Estuary must stay open with 1 note');
    assert.equal(landMap.get('Fieldwork/Quarries')?.notes, 2, 'Quarries must stay open with 2 notes');
    assert.equal(landMap.get('Fieldwork/Vaulted')?.notes, 2, 'Vaulted must stay open with 2 notes');
    assert.equal(landMap.has('Fieldwork/Solo'), false, 'emptied Solo subfolder must vanish from lands');
    assert.equal(landMap.get('Fieldwork')?.notes, 5, 'Fieldwork count must reflect only the 5 open notes');

    const fwCluster = ag.clusters.find((c) => c.folder === 'Fieldwork');
    const estuarySub = (fwCluster.subfolders || []).find((sf) => sf.name === 'Estuary');
    assert.equal(estuarySub?.count, 1, 'Estuary subfolder count must drop to 1 with zero gap');
    assert.ok(!fwCluster.folders.includes('Fieldwork/Solo'), 'emptied Solo must be dropped from cluster.folders');
    assert.ok(ag.nodes.some((n) => n.id === 'note:Fieldwork/Estuary/Open Tide.md'), 'sibling Open Tide must stay');
    assert.equal(ag.nodes.filter((n) => n.land === 'Books' && n.type === 'work').length, 10, 'all 10 books must stay');
  });

  // 4. All of a group closed (whole folder closed, all notes of a folder closed, all books closed, and classic withheld).
  await check('when all of a group is closed, its land vanishes and its cluster retains no name or folders', async () => {
    await clearExclusions(dir);
    await setExclusion(dir, 'note-folder:Hearth', true, { label: 'Hearth' });
    await setExclusion(dir, 'note:Lanterns/Wick Note.md', true, { label: 'Wick Note' });
    await setExclusion(dir, closedMs.id, true, { label: closedMs.title });

    // Atlas shape
    const { graph: ag, withheld: agWithheld } = await graphForAgents(dir, fullAtlas);
    const agJson = JSON.stringify(ag);

    assert.ok(!agJson.includes('Hearth'), 'closed group name Hearth must not leak anywhere in Atlas agent graph');
    assert.ok(!agJson.includes('Diaries'), 'closed group subfolder Diaries must not leak anywhere in Atlas agent graph');
    assert.ok(!agJson.includes('Winter Entry'), 'closed group note Winter Entry must not leak');
    assert.ok(!agJson.includes('Lanterns'), 'group whose only note is closed must not leak its name or folder');
    assert.ok(!agJson.includes('Wick Note'), 'closed note Wick Note must not leak');
    // Closed manuscript of two in Drafts: closed manuscript and its unmerged character vanish, open stays.
    assert.ok(!agJson.includes('The Amber Cellar'), 'closed manuscript title must not leak');
    assert.ok(!agJson.includes('Mira Ash'), 'closed manuscript unmerged character must not leak');
    assert.ok(ag.nodes.some((n) => n.id === openMs.id), 'open manuscript must remain in Atlas Drafts');
    assert.ok(ag.nodes.some((n) => n.id === 'ch-rowan-lock'), 'open manuscript character must remain in Atlas Drafts');

    // Every withheld cluster in Atlas has size 0 and scrubbed metadata.
    assert.ok(agWithheld.size >= 2, `expected at least 2 withheld clusters (Hearth, Lanterns), got ${agWithheld.size}`);
    for (const ci of agWithheld) {
      const c = ag.clusters[ci];
      assert.equal(c.size, 0, 'withheld cluster size must be 0');
      assert.equal(c.name, '', 'withheld cluster name must be empty');
      assert.equal(c.folders, undefined, 'withheld cluster folders must be omitted');
      assert.equal(c.folder, undefined, 'withheld cluster folder must be omitted');
      assert.equal(c.subfolders, undefined, 'withheld cluster subfolders must be omitted');
      assert.equal(c.workIds, undefined, 'withheld cluster workIds must be omitted');
    }

    // Open groups stay intact.
    assert.ok(ag.lands.some((l) => l.id === 'Fieldwork'), 'open Fieldwork land must stay');
    assert.ok(ag.lands.some((l) => l.id === 'Books'), 'open Books land must stay');
    assert.ok(ag.lands.some((l) => l.id === 'Drafts'), 'open Drafts land must stay');

    // Classic shape: withheld groups ALSO scrub name, id, folders, and workIds.
    const { graph: cg, withheld: cgWithheld } = await graphForAgents(dir, fullClassic);
    const cgJson = JSON.stringify(cg);
    assert.ok(cgWithheld.size >= 2, 'classic shape must withhold closed groups');
    assert.ok(!cgJson.includes('Hearth'), 'classic withheld cluster must not leak Hearth name or folder');
    assert.ok(!cgJson.includes('Diaries'), 'classic withheld cluster must not leak Diaries subfolder');
    assert.ok(!cgJson.includes('Lanterns'), 'classic withheld cluster must not leak Lanterns name or folder');
    assert.ok(!cgJson.includes('The Amber Cellar'), 'classic withheld cluster must not leak closed manuscript name');
    for (const ci of cgWithheld) {
      const c = cg.clusters[ci];
      assert.equal(c.size, 0, 'classic withheld cluster size must be 0');
      assert.equal(c.name, '', 'classic withheld cluster name must be empty');
      assert.equal(c.folders, undefined, 'classic withheld cluster folders must be omitted');
      assert.equal(c.workIds, undefined, 'classic withheld cluster workIds must be omitted');
    }

    // Also test closing ALL 10 books: Books land vanishes and c-atlas-books is scrubbed.
    for (const b of books) await setExclusion(dir, b.work.id, true, { label: b.title });
    const { graph: agNoBooks, withheld: noBooksWithheld } = await graphForAgents(dir, fullAtlas);
    const noBooksJson = JSON.stringify(agNoBooks);
    assert.ok(!agNoBooks.lands.some((l) => l.id === 'Books'), 'Books land must vanish when all books are closed');
    for (const b of books) {
      assert.ok(!noBooksJson.includes(b.title), `closed book ${b.title} must not leak when all books are closed`);
      assert.ok(!noBooksJson.includes(b.work.id), `closed workId ${b.work.id} must not leak when all books are closed`);
    }
    const booksIdx = fullAtlas.clusters.findIndex((c) => c.id === 'c-atlas-books');
    assert.ok(noBooksWithheld.has(booksIdx), 'c-atlas-books must be withheld when all books are closed');
    assert.equal(agNoBooks.clusters[booksIdx].name, '', 'withheld Books cluster name must be scrubbed');
    assert.equal(agNoBooks.clusters[booksIdx].workIds, undefined, 'withheld Books workIds must be scrubbed');
    assert.ok(agNoBooks.lands.some((l) => l.id === 'Fieldwork'), 'open Fieldwork must still survive when all books are closed');
  });

  await check('open parts of the Atlas omit nodes and links anchored on closed items in both shapes and arrange state', async () => {
    await clearExclusions(dir);

    // Seed one saved question on the book we will close, one discovery spanning open and closed books,
    // and one mark whose target is a note we will close while its workId is an open book.
    const summonGloss = 'Harbour foghorn lantern question';
    const discTitle = 'Breakwater soundings bridge';
    const noteMarkText = 'Quiet estuary margin remark';
    await fs.mkdir(path.join(dir, 'summons'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'summons', 's-901.json'),
      JSON.stringify({
        id: 's-901',
        date: '2026-12-20',
        agent: 'claude',
        prompt: summonGloss,
        anchor: { ref: closedBook.textIds[0], workId: closedBook.work.id, textId: closedBook.textIds[0], quote: 'Velvet Mire' },
        response: ['Answer text.'],
        residue: { gloss: summonGloss },
      }, null, 2),
      'utf8',
    );
    const savedDisc = await saveDiscovery(dir, {
      agent: 'claude',
      kind: 'echo',
      title: discTitle,
      thesis: 'Two passages share coastal measurements.',
      explanation: 'Measured markings beside the breakwater.',
      nodes: [
        { ref: openBook.textIds[0], quote: 'beside the breakwater' },
        { ref: closedBook.textIds[0], quote: 'hollow-velvet-mire' },
      ],
      strength: 0.8,
      status: 'kept',
    });
    const createdNoteMark = await createAnnotation(dir, {
      workId: openBook.work.id,
      block: 'note:Fieldwork/Estuary/Quiet Tide.md',
      kind: 'note',
      quote: 'Quiet Tide',
      note: noteMarkText,
    });
    assert.equal(createdNoteMark.annotation.target, 'note:Fieldwork/Estuary/Quiet Tide.md', 'precondition: mark targets the note');

    const freshAtlas = await getCachedGraph(dir, { shape: 'atlas' });
    const freshClassic = await getCachedGraph(dir);
    assert.ok(freshAtlas.nodes.some((n) => n.id === 's-901'), 'precondition: question node is on full Atlas');
    assert.ok(freshAtlas.nodes.some((n) => n.id === savedDisc.id), 'precondition: discovery node is on full Atlas');

    await setExclusion(dir, closedBook.work.id, true, { label: closedBook.title });
    await setExclusion(dir, 'note:Fieldwork/Estuary/Quiet Tide.md', true, { label: 'Quiet Tide' });
    await setUnisolatedAgentAllowance(dir, 'claude', true);

    const { graph: ag } = await graphForAgents(dir, freshAtlas);
    const { graph: cg } = await graphForAgents(dir, freshClassic);
    for (const [shapeName, g] of [['Atlas', ag], ['classic', cg]]) {
      const json = JSON.stringify(g);
      assert.ok(!g.nodes.some((n) => n.id === 's-901'), `${shapeName} must drop question node anchored on closed book`);
      assert.ok(!json.includes(summonGloss), `${shapeName} must not include gloss of question on closed book`);
      assert.ok(!g.nodes.some((n) => n.id === savedDisc.id), `${shapeName} must drop discovery touching closed book`);
      assert.ok(!json.includes(discTitle), `${shapeName} must not include title of discovery touching closed book`);
      assert.ok(!g.edges.some((e) => e.discovery === savedDisc.id), `${shapeName} must drop edges of discovery touching closed book`);
      assert.ok(!json.includes(noteMarkText), `${shapeName} must not include mark whose target note is closed`);
    }

    // Verify stateForAgents and handleArrange on Atlas with stand-in runner never pass those labels in the prompt.
    const seenPrompts = [];
    setAgentRunner(async ({ prompt }) => {
      seenPrompts.push(prompt);
      return JSON.stringify({ say: 'Kept open items.', do: [] });
    });
    const fakeReq = { on() {}, off() {} };
    const chunks = [];
    const fakeRes = {
      writableEnded: false,
      destroyed: false,
      on() {},
      off() {},
      writeHead() {},
      flushHeaders() {},
      write(c) { chunks.push(String(c)); },
      end(c) { if (c) chunks.push(String(c)); this.writableEnded = true; },
    };
    try {
      await handleArrange(fakeReq, fakeRes, dir, {
        agent: 'claude',
        place: 'graph',
        graph: 'atlas',
        request: 'Show my open notes and books',
        state: {
          theme: 'mordant',
          light: 'day',
          graphName: 'Atlas',
          lands: freshAtlas.lands.map((l) => ({ id: l.id, name: l.name, notes: l.notes, parent: l.parent ?? null })),
          notes: [
            { id: 's-901', title: summonGloss },
            { id: savedDisc.id, title: discTitle },
            { id: 'note:Fieldwork/Estuary/Open Tide.md', title: 'Open Tide' },
          ],
          supportedVerbs: ['graph.direct'],
        },
      });
    } finally {
      resetAgentRunner();
    }
    assert.ok(seenPrompts.length >= 1, 'stand-in arrange runner received prompt');
    assert.ok(!seenPrompts[0].includes(summonGloss), 'arrange prompt must omit question gloss anchored on closed book');
    assert.ok(!seenPrompts[0].includes(discTitle), 'arrange prompt must omit discovery title touching closed book');
    assert.ok(seenPrompts[0].includes('Open Tide'), 'arrange prompt keeps open note');
  });
} finally {
  try { closeArchiveIndex(dir); } catch {}
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

if (failed > 0) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll graph-atlas-open-parts checks passed.');
