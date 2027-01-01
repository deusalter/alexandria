#!/usr/bin/env node
// Tests for unlinked prose mentions (`kind: 'mentions'`, `provenance: 'human'`):
// name eligibility (2+ words, 1 unusual word mid-sentence, common-word & >2-thing exclusions),
// 160-char sentence `why`, caps (<=3 per folder pair, <=6 per note, across top folders first),
// agent privacy with a closed note on either end, and 4,000-note <2s + 1-note incremental cache.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureArchiveLayout, closeArchiveIndex } from '../server/archive.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { buildMentionIndex, findMentionsInText, computeNoteMentionLinks } from '../server/graph-mentions.mjs';
import { graphForAgents } from '../server/graph-private.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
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

// 1. Name rules: 2+ words, 1 unusual word capitalized mid-sentence, common word excluded, >2 things excluded, explicit link excluded, <=160-char why.
await check('mention matching enforces 2-word, unusual mid-sentence word, common-word, ambiguity, link exclusion, and 160-char why', async () => {
  const linkedNotes = [
    { id: 'note:Study/Source.md', relPath: 'Study/Source.md', folder: 'Study', title: 'Field Notes' },
    { id: 'note:Novel/Silt Gate.md', relPath: 'Novel/Silt Gate.md', folder: 'Novel', title: 'Silt Gate' },
    { id: 'note:Novel/Oakhaven.md', relPath: 'Novel/Oakhaven.md', folder: 'Novel', title: 'Oakhaven' },
    { id: 'note:Novel/Vespera.md', relPath: 'Novel/Vespera.md', folder: 'Novel', title: 'Vespera' },
    { id: 'note:Novel/River.md', relPath: 'Novel/River.md', folder: 'Novel', title: 'River' },
    { id: 'note:Novel/Linked Target.md', relPath: 'Novel/Linked Target.md', folder: 'Novel', title: 'Linked Target' },
    // Ambiguous: 3 things share the name `Kestrel` -> excluded
    { id: 'note:A/Kestrel.md', relPath: 'A/Kestrel.md', folder: 'A', title: 'Kestrel' },
    { id: 'note:B/Kestrel.md', relPath: 'B/Kestrel.md', folder: 'B', title: 'Kestrel' },
    { id: 'note:C/Kestrel.md', relPath: 'C/Kestrel.md', folder: 'C', title: 'Kestrel' },
    // Allowed: exactly 2 things share `Bramwell` -> kept
    { id: 'note:A/Bramwell.md', relPath: 'A/Bramwell.md', folder: 'A', title: 'Bramwell' },
    { id: 'note:B/Bramwell.md', relPath: 'B/Bramwell.md', folder: 'B', title: 'Bramwell' },
  ];
  const works = [{ id: 'w-salt', title: 'Salt Roads', short: 'Salt Roads' }];
  const texts = [{ id: 't-salt-2', workId: 'w-salt', title: 'Salt Roads — Chapter 2: Brass Astrolabe', short: 'Brass Astrolabe' }];

  const index = buildMentionIndex({ linkedNotes, works, texts });
  const src = linkedNotes[0];

  const longPrefix = 'Along the northern embankment where the old masonry had settled into the peat moss and the winter reeds leaned across the towpath in long silver rows, ';
  const body = [
    '# Vespera', // heading: must NOT match 1-word Vespera
    'Vespera waited at the door.', // sentence start: must NOT match 1-word Vespera
    'We walked beside the River after sunset, and saw oakhaven in lowercase.', // River is common; oakhaven lowercase -> neither matches
    'The clerk saw Kestrel near the pier.', // Kestrel names 3 things -> excluded
    'See [[Linked Target]] for older figures.', // inside explicit wikilink + linkedTargets -> excluded
    `${longPrefix}the surveyor passed Silt Gate carrying a lantern from Salt Roads toward the Brass Astrolabe display.`,
    'At dusk the courier reached Oakhaven before the fog closed in.',
  ].join('\n');

  const linkedTargets = new Set(['note:Novel/Linked Target.md']);
  const hits = findMentionsInText(src, body, index, linkedTargets);
  const byTarget = new Map(hits.map((h) => [h.targetId, h]));

  assert.ok(byTarget.has('note:Novel/Silt Gate.md'), '2-word note title must match');
  assert.ok(byTarget.has('note:Novel/Oakhaven.md'), 'unusual 1-word title capitalized mid-sentence must match');
  assert.ok(byTarget.has('w-salt'), 'book title must match');
  assert.ok(byTarget.has('t-salt-2'), 'chapter title must match');

  assert.equal(byTarget.has('note:Novel/Vespera.md'), false, '1-word title only in heading/sentence-start must not match');
  assert.equal(byTarget.has('note:Novel/River.md'), false, 'common English word must not match even capitalized mid-sentence');
  assert.equal(byTarget.has('note:Novel/Linked Target.md'), false, 'explicitly linked target must not produce a mention');
  assert.equal(byTarget.has('note:A/Kestrel.md'), false, 'name shared by >2 things must be excluded');

  for (const h of hits) {
    assert.ok(h.why.length > 0 && h.why.length <= 160, `why must be 1..160 chars, got ${h.why.length}: ${h.why}`);
  }
  assert.ok(byTarget.get('note:Novel/Oakhaven.md').why.includes('Oakhaven'));

  // Verify 2-thing name `Bramwell` still matches
  const bramHits = findMentionsInText(src, 'The parcel came from Bramwell last Tuesday.', index);
  assert.equal(bramHits.length, 2, 'name shared by exactly 2 things should match both');
});

// 1b. Non-Latin-1 scripts and extended Latin letters: Czech, Polish, Cyrillic, Greek (single-word and multi-word, composed and decomposed).
await check('mention matching recognizes extended Latin, Cyrillic, and Greek names', async () => {
  const src = { id: 'note:Study/Reading.md', relPath: 'Study/Reading.md', folder: 'Study', title: 'Reading Log' };
  const linkedNotes = [
    src,
    { id: 'note:Authors/Capek.md', relPath: 'Authors/Capek.md', folder: 'Authors', title: 'Čapek' },
    { id: 'note:Places/Lodz.md', relPath: 'Places/Lodz.md', folder: 'Places', title: 'Łódź' },
    { id: 'note:Authors/Zeromski.md', relPath: 'Authors/Zeromski.md', folder: 'Authors', title: 'Żeromski' },
    { id: 'note:Authors/Dostoevsky.md', relPath: 'Authors/Dostoevsky.md', folder: 'Authors', title: 'Достоевский' },
    { id: 'note:Places/Athens.md', relPath: 'Places/Athens.md', folder: 'Places', title: 'Θεσσαλονίκη' },
    { id: 'note:Works/Karel.md', relPath: 'Works/Karel.md', folder: 'Works', title: 'Karel Čapek' },
    { id: 'note:Works/Platon.md', relPath: 'Works/Platon.md', folder: 'Works', title: 'Πλάτων Αθηναίος' },
    { id: 'note:Authors/SentenceStart.md', relPath: 'Authors/SentenceStart.md', folder: 'Authors', title: 'Салтыков' },
  ];
  const index = buildMentionIndex({ linkedNotes });

  // Single-word capitalized mid-sentence across extended Latin, Cyrillic, and Greek
  const bodyA = [
    'Салтыков wrote satire in the provinces.', // sentence start -> must not match single-word
    'In Prague we read Čapek and later visited Łódź and read Żeromski on the train.',
    'An essay compared Достоевский with letters written in Θεσσαλονίκη last autumn.',
  ].join('\n');
  const hitsA = findMentionsInText(src, bodyA, index);
  const idsA = new Set(hitsA.map((h) => h.targetId));
  assert.ok(idsA.has('note:Authors/Capek.md'), 'Čapek must match');
  assert.ok(idsA.has('note:Places/Lodz.md'), 'Łódź must match');
  assert.ok(idsA.has('note:Authors/Zeromski.md'), 'Żeromski must match');
  assert.ok(idsA.has('note:Authors/Dostoevsky.md'), 'Cyrillic Достоевский must match');
  assert.ok(idsA.has('note:Places/Athens.md'), 'Greek Θεσσαλονίκη must match');
  assert.equal(idsA.has('note:Authors/SentenceStart.md'), false, 'single-word Cyrillic at sentence start must not match');

  // Multi-word phrases + NFD decomposed accents (`C\u030Capek`)
  const bodyB = 'The archive holds Karel C\u030Capek beside notes on Πλάτων Αθηναίος from school.';
  const hitsB = findMentionsInText(src, bodyB, index);
  const idsB = new Set(hitsB.map((h) => h.targetId));
  assert.ok(idsB.has('note:Works/Karel.md'), 'decomposed Karel Čapek must match');
  assert.ok(idsB.has('note:Works/Platon.md'), 'multi-word Greek must match');

  // Lowercase single-word extended Latin / Cyrillic must NOT match
  const hitsLower = findMentionsInText(src, 'They discussed čapek and достоевский in lowercase.', index);
  assert.equal(hitsLower.length, 0, 'lowercase single-word non-Latin-1 titles must not match');
});

// 1c. What stands right beside a name does not hide it.
await check('a name is found behind an emoji, between Japanese or Chinese, and before a footnote figure', async () => {
  const src = { id: 'note:Study/Reading.md', relPath: 'Study/Reading.md', folder: 'Study', title: 'Reading Log' };
  const linkedNotes = [src, ...['✍️ Writing Log', '1️⃣ First Draft', 'Walden', 'Thoreau', 'Čapek', 'Karel Capek'].map((title, i) => ({ id: `note:Other/${i}.md`, relPath: `Other/${i}.md`, folder: `Other${i}`, title }))];
  const index = buildMentionIndex({ linkedNotes });
  const found = (text) => findMentionsInText(src, text, index).map((h) => linkedNotes.find((n) => n.id === h.targetId).title).sort();
  assert.deepEqual(found('I put it in the Writing Log last night.'), ['✍️ Writing Log']);
  assert.deepEqual(found('We looked at 1 First Draft again.'), ['1️⃣ First Draft']);
  assert.deepEqual(found('私は昨日Waldenを読みました。'), ['Walden']);
  assert.deepEqual(found('我喜欢Karel Capek的书。'), ['Karel Capek']);
  assert.deepEqual(found('We argued about Thoreau¹ and Čapek today.'), ['Thoreau', 'Čapek'].sort());
});

// 1d. A name of Latin letters and Japanese or Chinese ones is one name, however it stands in the note.
await check('a name that mixes Latin letters with Japanese or Chinese is found between other words', async () => {
  const src = { id: 'note:Study/Reading.md', relPath: 'Study/Reading.md', folder: 'Study', title: 'Reading Log' };
  const linkedNotes = [src, ...['Python入門', 'GPT入門', 'Walden（森の生活）', '第2章 Walden', '村上 春樹'].map((title, i) => ({ id: `note:Other/${i}.md`, relPath: `Other/${i}.md`, folder: `Other${i}`, title }))];
  const index = buildMentionIndex({ linkedNotes });
  const found = (text) => findMentionsInText(src, text, index).map((h) => linkedNotes.find((n) => n.id === h.targetId).title).sort();
  for (const text of ['I read Python入門 today.', '今日はPython入門を読んだ。', 'Python 入門を読んだ。', '今日はpython入門を読んだ。']) assert.deepEqual(found(text), ['Python入門'], text);
  assert.deepEqual(found('これはGPT入門です。'), ['GPT入門']);
  assert.deepEqual(found('友達とWalden（森の生活）を読む。'), ['Walden（森の生活）']);
  assert.deepEqual(found('昨日、第2章 Waldenを読んだ。'), ['第2章 Walden']);
  assert.deepEqual(found('村上 春樹の本。'), ['村上 春樹']);
  // Another word that ends or begins so is not the name.
  for (const text of ['CPython入門を読んだ。', '第2章 Waldenseを読んだ。', '第12章 Waldenを読んだ。', 'Python。入門を読んだ。']) assert.deepEqual(found(text), [], text);
});

// 2. Caps and ordering: <=3 per target folder pair, <=6 per note, across top folders first.
await check('caps enforce max 3 per folder pair, max 6 per note, prioritizing across top folders first', async () => {
  const src = { id: 'note:Novel/Draft/Scene.md', relPath: 'Novel/Draft/Scene.md', folder: 'Novel/Draft', title: 'Scene One' };
  const linkedNotes = [src];
  const makeT = (folder, name) => {
    const n = { id: `note:${folder}/${name}.md`, relPath: `${folder}/${name}.md`, folder, title: name };
    linkedNotes.push(n);
    return n;
  };
  // 4 targets in same folder (`Novel/Draft`)
  ['Amber Lane', 'Basalt Wall', 'Cinder Yard', 'Drift Pier'].forEach((t) => makeT('Novel/Draft', t));
  // 5 targets in another top folder `College/History`
  ['Iron Charter', 'Lime Kiln', 'Marl Basin', 'Ochre Well', 'Peat Dike'].forEach((t) => makeT('College/History', t));
  // 4 targets in a third top folder `Fieldwork/Coast`
  ['Quartz Shoal', 'Reed Causeway', 'Slate Beacon', 'Tide Sluice'].forEach((t) => makeT('Fieldwork/Coast', t));

  const index = buildMentionIndex({ linkedNotes });
  const text = [
    // Mention same-folder notes FIRST in the text to prove across-top-folders ordering beats position
    'Near Amber Lane, Basalt Wall, Cinder Yard, and Drift Pier we drew the map.',
    'In history notes: Iron Charter, Lime Kiln, Marl Basin, Ochre Well, and Peat Dike.',
    'On the coast: Quartz Shoal, Reed Causeway, Slate Beacon, and Tide Sluice.',
  ].join('\n');

  const hits = findMentionsInText(src, text, index);
  assert.equal(hits.length, 6, `must cap at 6 mentions per note, got ${hits.length}`);

  const byFolder = new Map();
  for (const h of hits) {
    const folder = h.targetId.slice(5, h.targetId.lastIndexOf('/'));
    byFolder.set(folder, (byFolder.get(folder) || 0) + 1);
  }
  assert.equal(byFolder.get('College/History'), 3, 'at most 3 from College/History');
  assert.equal(byFolder.get('Fieldwork/Coast'), 3, 'at most 3 from Fieldwork/Coast');
  assert.equal(byFolder.get('Novel/Draft') || 0, 0, 'cross-top-folder ties must come before same-folder ties');
});

// 3. Privacy on BOTH ends: closed source -> open target, open source -> closed target, and closed note merged with open character.
await check('graphForAgents hides mentions with a closed note on either end', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-atlas-mentions-priv-'));
  try {
    await ensureArchiveLayout(dir);
    const noteRoot = path.join(dir, 'memory', 'notes');
    await fs.mkdir(path.join(noteRoot, 'Study'), { recursive: true });
    await fs.mkdir(path.join(noteRoot, 'Field'), { recursive: true });
    await fs.mkdir(path.join(noteRoot, 'Private', 'Cast'), { recursive: true });

    await fs.writeFile(
      path.join(noteRoot, 'Field', 'Salt Bridge.md'),
      '# Salt Bridge\n\nA stone span over the inlet.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(noteRoot, 'Private', 'Velvet Quarry.md'),
      '# Velvet Quarry\n\nPrivate site notes.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(noteRoot, 'Private', 'Cast', 'Tamsin.md'),
      '# Tamsin\n\nPrivate character dossier.\n',
      'utf8'
    );
    // Open source mentions: open Salt Bridge in sentence 1, and closed Velvet Quarry + closed character Tamsin in sentence 2
    await fs.writeFile(
      path.join(noteRoot, 'Study', 'Journal.md'),
      '# Journal\n\nWe crossed Salt Bridge at noon. Later we inspected Velvet Quarry and spoke with Tamsin at dusk.\n',
      'utf8'
    );
    // Closed source mentions: open Study/Journal (via multi-word title "Field Survey") and open book
    await fs.writeFile(
      path.join(noteRoot, 'Field', 'Harbor Survey.md'),
      '# Harbor Survey\n\nPublic harbor survey notes.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(noteRoot, 'Private', 'Secret Log.md'),
      '# Secret Log\n\nRead Harbor Survey alongside Cairn Almanac late at night.\n',
      'utf8'
    );

    const epubBuf = createSampleEpub({
      title: 'Cairn Almanac',
      author: 'Rowan Hale',
      chapters: [{ title: 'First Frost', body: ['Frost gathers along the limestone ridge at dawn.'] }],
    });
    const imported = await importEpubBuffer(dir, epubBuf, 'cairn-almanac.epub');

    const { manuscript: ms } = await createManuscript(dir, { title: 'Quarry Letters', kind: 'novel' });
    await saveManuscriptChapter(dir, ms.id, 1, { title: 'Stone', text: 'Opening chapter.' });
    const msMetaPath = path.join(dir, 'manuscripts', ms.id, 'manuscript.json');
    const msMeta = JSON.parse(await fs.readFile(msMetaPath, 'utf8'));
    msMeta.characters = [{ id: 'ch-tamsin', name: 'Tamsin', role: 'surveyor' }];
    await fs.writeFile(msMetaPath, JSON.stringify(msMeta, null, 2), 'utf8');

    await setExclusion(dir, 'note-folder:Private', true, { label: 'Private' });

    const humanGraph = await getCachedGraph(dir, { seed: 1 });
    const mentionEdges = humanGraph.edges.filter((e) => e.kind === 'mentions');
    const edgeLabelPair = (g, e) => [g.nodes[e.source].id, g.nodes[e.target].id];
    const hasEdge = (g, a, b) =>
      g.edges.some((e) => {
        if (e.kind !== 'mentions') return false;
        const [s, t] = edgeLabelPair(g, e);
        return (s === a && t === b) || (s === b && t === a);
      });

    assert.ok(mentionEdges.every((e) => e.provenance === 'human'), 'all mention edges must have human provenance');
    assert.ok(mentionEdges.every((e) => typeof e.why === 'string' && e.why.length > 0 && e.why.length <= 160), 'every mention carries <=160-char why');
    assert.ok(hasEdge(humanGraph, 'note:Study/Journal.md', 'note:Field/Salt Bridge.md'), 'open->open mention present for human');
    assert.ok(hasEdge(humanGraph, 'note:Study/Journal.md', 'note:Private/Velvet Quarry.md'), 'open->closed mention present for human');
    assert.ok(hasEdge(humanGraph, 'note:Study/Journal.md', 'note:Private/Cast/Tamsin.md'), 'open->closed-char mention present for human');
    assert.ok(hasEdge(humanGraph, 'note:Private/Secret Log.md', 'note:Field/Harbor Survey.md'), 'closed->open note mention present for human');
    assert.ok(hasEdge(humanGraph, 'note:Private/Secret Log.md', imported.work.id), 'closed->open book mention present for human');

    const { graph: agentGraph } = await graphForAgents(dir, humanGraph);
    // Open->open mention survives
    assert.ok(hasEdge(agentGraph, 'note:Study/Journal.md', 'note:Field/Salt Bridge.md'), 'open->open mention must survive for agents');
    // Closed note on target end: completely absent
    assert.equal(hasEdge(agentGraph, 'note:Study/Journal.md', 'note:Private/Velvet Quarry.md'), false, 'open->closed mention must vanish for agents');
    assert.equal(hasEdge(agentGraph, 'note:Study/Journal.md', 'ch-tamsin'), false, 'open->closed-merged-character mention must vanish for agents');
    // Closed note on source end: completely absent
    assert.equal(hasEdge(agentGraph, 'note:Private/Secret Log.md', 'note:Field/Harbor Survey.md'), false, 'closed->open note mention must vanish for agents');
    assert.equal(hasEdge(agentGraph, 'note:Private/Secret Log.md', imported.work.id), false, 'closed->open book mention must vanish for agents');
    // Zero leakage of closed names or private sentences anywhere in agent graph JSON
    const serialized = JSON.stringify(agentGraph);
    assert.equal(serialized.includes('Velvet Quarry'), false, 'closed target name must never appear in agent graph');
    assert.equal(serialized.includes('Secret Log'), false, 'closed source name must never appear in agent graph');
    assert.equal(serialized.includes('late at night'), false, 'closed source sentence must never appear in agent graph');
    // Open node's degree reflects only open edges (no ghost degree from closed mention)
    const journalNode = agentGraph.nodes.find((n) => n.id === 'note:Study/Journal.md');
    assert.equal(journalNode.degree, 1, 'open note degree must not count dropped closed-target mentions');
    // Open character Tamsin is still restored cleanly for agents
    assert.ok(agentGraph.nodes.some((n) => n.id === 'ch-tamsin'), 'open character Tamsin restored cleanly');

    // Editing one open note updates its mentions cleanly on next getCachedGraph (incremental relations cache)
    await fs.writeFile(
      path.join(noteRoot, 'Study', 'Journal.md'),
      '# Journal\n\nWe crossed Salt Bridge at noon and consulted Cairn Almanac on the tide.\n',
      'utf8'
    );
    const updatedGraph = await getCachedGraph(dir, { seed: 1 });
    assert.ok(hasEdge(updatedGraph, 'note:Study/Journal.md', imported.work.id), 'edited note mention of Cairn Almanac must appear after rebuild');
    assert.equal(hasEdge(updatedGraph, 'note:Study/Journal.md', 'note:Private/Velvet Quarry.md'), false, 'removed mention must disappear after rebuild');
  } finally {
    try { closeArchiveIndex(dir); } catch {}
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

// 4. Performance (< 2 s for 4,000 notes) + incremental 1-note update without re-reading unchanged notes.
await check('4,000 notes run in under 2 s and changing one note scans only that one note', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE search_docs (ref_key TEXT PRIMARY KEY, entity_id TEXT, content TEXT)');
  const ins = db.prepare('INSERT INTO search_docs (ref_key, entity_id, content) VALUES (?, ?, ?)');

  const folders = Array.from({ length: 20 }, (_, i) => `Realm${i + 1}/Sub${(i % 4) + 1}`);
  const adj = ['Amber', 'Basalt', 'Cedar', 'Damson', 'Flint', 'Gorse', 'Hazel', 'Ivory', 'Jasper', 'Linden', 'Marble', 'Nickel', 'Ochre', 'Pebble', 'Quartz', 'Russet', 'Sable', 'Thistle', 'Umber', 'Walnut'];
  const noun = ['Causeway', 'Beacon', 'Sluice', 'Quarry', 'Foundry', 'Granary', 'Lantern', 'Cistern', 'Viaduct', 'Spindle', 'Trestle', 'Belfry', 'Millrace', 'Colonnade', 'Breakwater', 'Terrace', 'Orchard', 'Kiln', 'Weir', 'Cairn'];

  const linkedNotes = [];
  db.exec('BEGIN');
  for (let i = 0; i < 4000; i++) {
    const folder = folders[i % folders.length];
    const title = `${adj[i % adj.length]} ${noun[Math.floor(i / adj.length) % noun.length]} ${Math.floor(i / 400) + 1}`;
    const relPath = `${folder}/n-${i}.md`;
    const id = `note:${relPath}`;
    linkedNotes.push({ id, relPath, folder, title, mtimeMs: 1700000000000 + i, size: 180 });
  }
  for (let i = 0; i < 4000; i++) {
    const n = linkedNotes[i];
    const t1 = linkedNotes[(i + 137) % 4000].title;
    const t2 = linkedNotes[(i + 911) % 4000].title;
    const body = `# ${n.title}\n\nField entry recording timber and stone along the ridge. Surveyors compared ${t1} against older maps from ${t2} before returning to camp.\n`;
    ins.run(`note-doc:${n.relPath}`, n.id, body);
  }
  db.exec('COMMIT');

  const idx = { db };
  const t0 = performance.now();
  const cold = await computeNoteMentionLinks(idx, linkedNotes, [], [], [], [], null);
  const coldMs = performance.now() - t0;

  assert.equal(cold.scannedCount, 4000, 'cold run scans all 4,000 notes');
  assert.ok(cold.noteMentionLinks.length >= 4000, `expected >= 4,000 mentions across 4,000 notes, got ${cold.noteMentionLinks.length}`);
  assert.ok(coldMs < 2000, `4,000-note cold mention scan must take < 2000 ms, took ${Math.round(coldMs)} ms`);

  // Edit ONE note's body & mtimeMs (title unchanged -> namesKey unchanged)
  const targetNew = linkedNotes[2500].title;
  linkedNotes[0] = { ...linkedNotes[0], mtimeMs: linkedNotes[0].mtimeMs + 5000, size: 220 };
  db.prepare('UPDATE search_docs SET content = ? WHERE ref_key = ?').run(
    `# ${linkedNotes[0].title}\n\nUpdated paragraph now referencing ${targetNew} directly across the valley.\n`,
    `note-doc:${linkedNotes[0].relPath}`
  );

  const t1 = performance.now();
  const incr = await computeNoteMentionLinks(idx, linkedNotes, [], [], [], [], cold);
  const incrMs = performance.now() - t1;

  assert.equal(incr.scannedCount, 1, `incremental run after 1 edited note must scan only 1 note, scanned ${incr.scannedCount}`);
  assert.ok(incrMs < 500, `incremental 1-note update should be fast, took ${Math.round(incrMs)} ms`);
  assert.ok(
    incr.noteMentionLinks.some((m) => m.noteId === linkedNotes[0].id && m.targetId === linkedNotes[2500].id),
    'incremental run must pick up the newly added mention in the edited note'
  );
  db.close();
  console.log(`  (4,000-note cold: ${Math.round(coldMs)} ms, 1-note incremental: ${Math.round(incrMs)} ms)`);
});

if (failed > 0) {
  console.log(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll graph-atlas-mentions checks passed.');
