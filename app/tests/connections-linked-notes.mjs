// Tests for linked notes (`memory/notes/**`, ids `note:<path>`) in connections:
//   - paragraph-level extraction with note title, folder, and exact UTF-16 file offsets
//   - note<->book, note<->draft, and distant unlinked note<->note candidates
//   - already-linked notes (wikilinks, aliases, markdown links, either direction) never paired
//   - strict privacy enforcement for `note-folder:` and `note:` exclusions (never sent: text, title, or folder)
//   - explicit subfolder `allow` overrides under excluded parent folders
//   - strong excluded-side candidates surfaced locally as unjudged `localOnly`, weak ones dropped
//   - fast scaling on 2,000 synthetic notes generated via `scripts/generate-vault.mjs`
// Uses made-up notes only and stand-in runners (zero live agent calls).

import { A_LOOK } from '../server/connections/reads.mjs';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeAllArchiveIndexes, ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { createAppServer, startServer } from '../server/index.mjs';
import { setFoldersAgentAccess, readPrivacyDoc } from '../server/notes/privacy.mjs';
import { setExclusion, listOutbound } from '../server/memory/privacy.mjs';
import { syncNoteIndex, closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import {
  buildCandidateBetween,
  buildCandidatesBetween,
  generateCandidates,
  isStrongLocalCandidate,
} from '../server/connections/candidates.mjs';
import {
  areTwoNotesDirectlyLinkedSync,
  loadLinkedNoteUnits,
  parseLinkedNoteContent,
  resolveLinkedNoteRefSync,
} from '../server/connections/linked-notes.mjs';
import { discoveryPrivacyCheckItems, judgeCandidate, verifyDiscoveryNodesInArchive } from '../server/connections/judge.mjs';
import { prepareLinkedNotePromptText } from '../server/connections/linked-notes.mjs';
import {
  applyDiscoveryVerdict,
  lookForDiscovery,
  respondToContestedDiscovery,
  updateDiscoverySettings,
} from '../server/connections/index.mjs';
import {
  resetConnectionsTestHooks,
  setConnectionsTestHooks,
} from '../server/routes/connections.mjs';
import { generateSyntheticVault } from '../scripts/generate-vault.mjs';

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`FAIL: ${name} — ${err?.stack || err?.message || err}`);
  }
}

await test('a comment after an unfinished code block in a list or quote is not sent', async () => {
  for (const [opened, closed] of [['- ```\n  code', '```'], ['> ```\n> code', '```'], ['- item\n\n  ~~~\ncode', '~~~']]) {
    const note = `${opened}\n\nProse <!-- NEVER-SEND --> here %% NOR-THIS %% too.\n\n${closed}\nlater\n${closed}\n`;
    const sent = prepareLinkedNotePromptText(note, 'a.md').text;
    assert.ok(sent.includes('Prose') && !sent.includes('NEVER-SEND') && !sent.includes('NOR-THIS'), sent);
  }
  assert.ok(!prepareLinkedNotePromptText('```js <!-- NEVER-SEND -->\nx\n```\n', 'a.md').text.includes('NEVER-SEND'));
  // A finished block in a list keeps its code as written.
  assert.ok(prepareLinkedNotePromptText('- ```\n  <!-- an example -->\n  ```\n', 'a.md').text.includes('<!-- an example -->'));
});

await test('a finished block, however it is indented, keeps its comments out and the prose in', async () => {
  const blocks = [
    '- ```js\n\tcode %% a heading\n\t```', '-\t```js\n\tcode\n\t```', '1. ```\n\tcode\n\t```',
    '  ```\ncode\n```', '   ```\ncode\n ```',
    // Not finished: the list it opened in ends first.
    '- item\n\t```js\n\tcode',
  ];
  for (const block of blocks) {
    const fence = "```";
    const note = `${block}\n\nProse <!-- NEVER-SEND --> here.\n\n${fence}\nmore\n${fence}\n`;
    const sent = prepareLinkedNotePromptText(note, 'a.md').text;
    assert.ok(sent.includes('Prose') && !sent.includes('NEVER-SEND'), JSON.stringify([note, sent]));
  }
});

await test('a passage of one book does not stand for the privacy of a book with a shorter name', async () => {
  const discovery = { nodes: [{ ref: 't-foo-2-1:3' }], sourceWorks: ['w-foo', 'w-foo-2'] };
  const archive = { texts: [{ id: 't-foo-2-1', workId: 'w-foo-2' }] };
  assert.deepEqual(discoveryPrivacyCheckItems(discovery, { archive }).map((x) => x.ref), ['t-foo-2-1:3', 'w-foo']);
});

async function makeTempArchive(prefix) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `alexandria-${prefix}-`));
  await ensureArchiveLayout(dir);
  await ensureDir(path.join(dir, 'memory', 'notes'));
  return dir;
}

async function writeNote(archiveDir, relPath, content) {
  const full = path.join(archiveDir, 'memory', 'notes', ...relPath.split('/'));
  await ensureDir(path.dirname(full));
  await fsp.writeFile(full, content, 'utf8');
  return full;
}

async function seedSyntheticBookAndDraft(archiveDir) {
  // Made-up public-domain-style book on vessels, monuments, and possessions outliving owners
  const bookDir = path.join(archiveDir, 'books', 'w-vessels');
  await ensureDir(path.join(bookDir, 'text'));
  await atomicWriteJson(path.join(bookDir, 'meta.json'), {
    id: 'w-vessels',
    title: 'Of Earthen Vessels and Oblivion',
    short: 'Earthen Vessels',
    author: 'Thomas Verulam',
    year: 1658,
    language: 'en',
    textIds: ['t-vessels-1'],
  });
  await atomicWriteJson(path.join(bookDir, 'text', '001.json'), {
    id: 't-vessels-1',
    workId: 'w-vessels',
    title: 'Chapter I: Of Relics Kept Beyond Purpose',
    blocks: [
      {
        id: 't-vessels-1:p1',
        kind: 'p',
        text: 'In vain men hoard earthen urns, monuments, and inherited furniture as though durable vessels could rescue their names from oblivion; the relic always outlives the purpose for which it was kept, turning the owner into the captive of his own storehouse.',
      },
      {
        id: 't-vessels-1:p2',
        kind: 'p',
        text: 'Surveyors who lower a weighted brass sounding lead into bottomless winter estuaries soon discover that instruments of measurement register the drift of the vessel itself rather than any fixed stone floor beneath the tide.',
      },
    ],
  });

  // Made-up manuscript draft about archive registers and forgetting
  const msDir = path.join(archiveDir, 'manuscripts', 'ms-ledgers');
  await ensureDir(msDir);
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id: 'ms-ledgers',
    title: 'The Quiet Ledger',
    kind: 'essay',
    chapters: [{ n: 1, file: '01-ink-and-forgetting.md', title: 'Ink and Forgetting' }],
  });
  await atomicWriteFile(
    path.join(msDir, '01-ink-and-forgetting.md'),
    [
      'Every written ledger promises permanence yet quietly invites amnesia, because once an observation is inscribed on paper we surrender active recollection to an archive we seldom reopen.',
      '',
      'A careful notebook ought to sharpen doubt rather than counterfeit certainty through neat catalogs and numbered indices.',
    ].join('\n'),
    'utf8'
  );
}

// ============================================================================
// Test 1: Note<->Book, Note<->Draft, Distant Note<->Note + Exact File Offsets
// ============================================================================
await test('linked notes pair with books, drafts, and distant unlinked notes with exact file offsets and place metadata', async () => {
  const dir = await makeTempArchive('ln-basic');
  try {
    await seedSyntheticBookAndDraft(dir);

    const noteBookRaw = [
      '---',
      'title: "Furniture Outliving Its Keeper"',
      'date: 2025-11-14',
      '---',
      '',
      '# Notes on Household Relics',
      '',
      '```js',
      '// Fenced code must never become a prose candidate or fake link: [[IgnoredCodeLink]]',
      'const relic = "hoard urns monuments";',
      '```',
      '',
      'We inherit heavy furniture, cluttered storehouses, and family heirlooms thinking they preserve memory, yet the belongings outlast every reason we kept them and quietly turn the owner into a servant of his own baggage. ^keep-01',
      '',
    ].join('\r\n'); // Deliberately test CRLF line endings!

    const noteDraftRaw = [
      '# Against Neat Catalogs',
      '',
      'Keeping an elaborate written ledger often accelerates forgetting and amnesia, since inscribing a thought in a permanent archive tricks the mind into surrendering active memory to silent paper and numbered indices.',
      '',
    ].join('\n');

    const noteDistantA = [
      '---',
      'title: "Catadioptric Prism Calibration"',
      '---',
      '',
      'Coastal lighthouse prisms bend beacon glare across salt mist and winter fog, creating luminous optical illusions that deceive mariners who trust bright whiteness over careful compass soundings.',
      '',
    ].join('\n');

    const noteDistantB = [
      'FIELD LOG 2026-01-03',
      '',
      'Beacon glare refracted through coastal lighthouse prisms and salt mist generates deceptive luminous illusions in winter fog, blinding mariners who rely on whiteness instead of compass soundings.',
      '',
    ].join('\n');

    await writeNote(dir, 'Essays/Possessions/heirlooms.md', noteBookRaw);
    await writeNote(dir, 'Reading/Memory/catalog-amnesia.md', noteDraftRaw);
    await writeNote(dir, 'Fieldwork/Optics/prism-notes.md', noteDistantA);
    await writeNote(dir, 'Logs/Winter/fog-beacon.txt', noteDistantB);

    const archive = await loadArchive(dir);
    const res = await generateCandidates(archive, { archiveDir: dir, limit: 40 });

    assert.ok(res.stats.linkedNotes.notesScanned === 4, `Expected 4 notes scanned, got ${res.stats.linkedNotes.notesScanned}`);
    assert.ok(res.candidates.length >= 3, 'Expected linked-note candidates');

    const hasRef = (c, ref) => c.left.ref === ref || c.right.ref === ref;
    const findSide = (c, ref) => (c.left.ref === ref ? c.left : c.right.ref === ref ? c.right : null);

    // 1. Note <-> Book
    const noteBookCand = res.candidates.find(
      (c) => hasRef(c, 'note:Essays/Possessions/heirlooms.md') && hasRef(c, 't-vessels-1:p1')
    );
    assert.ok(noteBookCand, 'Expected candidate pairing linked note with book passage');
    const nbSide = findSide(noteBookCand, 'note:Essays/Possessions/heirlooms.md');
    assert.equal(nbSide.workTitle, 'Furniture Outliving Its Keeper');
    assert.equal(nbSide.folder, 'Essays/Possessions');
    assert.equal(nbSide.chapterTitle, 'Essays/Possessions');
    assert.equal(nbSide.author, 'You');
    assert.equal(noteBookRaw.slice(nbSide.start, nbSide.end), nbSide.quote, 'CRLF raw file slice must equal exact quote');
    assert.ok(!nbSide.quote.includes('^keep-01'), 'Obsidian block id should be trimmed from end offset cleanly');

    // 2. Note <-> Manuscript draft
    const noteDraftCand = res.candidates.find(
      (c) => hasRef(c, 'note:Reading/Memory/catalog-amnesia.md') && hasRef(c, 'ms-ledgers/01')
    );
    assert.ok(noteDraftCand, 'Expected candidate pairing linked note with manuscript draft');
    const ndSide = findSide(noteDraftCand, 'note:Reading/Memory/catalog-amnesia.md');
    assert.equal(ndSide.workTitle, 'catalog-amnesia', 'a note is called by its file, as on its page');
    assert.equal(ndSide.folder, 'Reading/Memory');
    assert.equal(noteDraftRaw.slice(ndSide.start, ndSide.end), ndSide.quote);

    // 3. Distant unlinked Note <-> Note (.md <-> .txt across different folders)
    const noteNoteCand = res.candidates.find(
      (c) => hasRef(c, 'note:Fieldwork/Optics/prism-notes.md') && hasRef(c, 'note:Logs/Winter/fog-beacon.txt')
    );
    assert.ok(noteNoteCand, 'Expected candidate pairing two distant unlinked notes');
    const sideA = findSide(noteNoteCand, 'note:Fieldwork/Optics/prism-notes.md');
    const sideB = findSide(noteNoteCand, 'note:Logs/Winter/fog-beacon.txt');
    assert.equal(noteDistantA.slice(sideA.start, sideA.end), sideA.quote);
    assert.equal(noteDistantB.slice(sideB.start, sideB.end), sideB.quote);

    // 4. End-to-end judgement + verification preserves exact raw file offsets, title, and folder on discovery nodes
    await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 5 });
    const judgeRes = await lookForDiscovery(dir, {
      between: ['note:Essays/Possessions/heirlooms.md', 't-vessels-1:p1'],
      agent: 'claude',
      runner: async () => JSON.stringify({
        connect: true,
        title: 'Kept Vessels Own Their Keepers',
        kind: 'memory-echo',
        thesis: 'Your note and Verulam both argue that kept possessions outlast their purpose and enslave their owners.',
        explanation: 'Verulam describes earthen vessels turning owners into captives of a storehouse, and your note traces the same reversal in inherited household furniture.',
        strength: 0.86,
        wrongIf: 'The note were arguing in favor of preserving family heirlooms rather than questioning them.',
        leftQuote: 'the belongings outlast every reason we kept them and quietly turn the owner into a servant',
        leftRole: 'Your note on inherited household furniture',
        rightQuote: 'the relic always outlives the purpose for which it was kept, turning the owner into the captive',
        rightRole: 'Verulam on earthen urns and storehouses',
      }),
    });

    assert.equal(judgeRes.status, 'found', `Expected found discovery, got: ${JSON.stringify(judgeRes)}`);
    const noteNode = judgeRes.discovery.nodes.find((n) => n.ref === 'note:Essays/Possessions/heirlooms.md');
    assert.ok(noteNode, 'Expected linked-note node on saved discovery');
    assert.equal(noteNode.title, 'Furniture Outliving Its Keeper');
    assert.equal(noteNode.folder, 'Essays/Possessions');
    assert.equal(noteBookRaw.slice(noteNode.start, noteNode.end), noteNode.quote, 'Discovery node start..end must slice raw note file verbatim');
    assert.equal(verifyDiscoveryNodesInArchive(archive, judgeRes.discovery, dir).valid, true);
  } finally {
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 2: Already-linked notes are NEVER paired or judged as a discovery
// ============================================================================
await test('two notes that already link to each other (wikilink, alias, markdown link, either direction) are never a discovery', async () => {
  const dir = await makeTempArchive('ln-links');
  try {
    const sharedText = 'Barometric pressure drops sharply ahead of winter Atlantic troughs whenever cold coastal currents shift the horizon refraction over granite headlands.';

    // Pair 1: A -> B via simple wikilink [[beta-barometer]]
    await writeNote(dir, 'Alpha/alpha-barometer.md', `# Alpha Barometer\n\nSee [[beta-barometer]] for comparison.\n\n${sharedText} Extra observation alpha.\n`);
    await writeNote(dir, 'Beta/beta-barometer.md', `# Beta Barometer\n\n${sharedText} Extra observation beta.\n`);

    // Pair 2: C -> D via relative Markdown link `[Delta](../Delta/delta-chronometer.md#sec)`
    const sharedText2 = 'Brass marine chronometers lose steady fractions of a second per fortnight whenever winter salt spray cools the escapement inside the gimballed box.';
    await writeNote(dir, 'Gamma/gamma-clock.md', `# Gamma Clock\n\nRead [Delta notes](../Delta/delta%20chronometer.md#trials) first.\n\n${sharedText2} Gamma trials.\n`);
    await writeNote(dir, 'Delta/delta chronometer.md', `# Delta Chronometer\n\n${sharedText2} Delta trials.\n`);

    // Pair 3: E -> F via front-matter alias `[[Tidal Datum Alias]]`
    const sharedText3 = 'Weighted lead lines armed with tallow distinguish coarse shell gravel from blue clay along the outer shoals at low water springs.';
    await writeNote(dir, 'Epsilon/e-soundings.md', `# Epsilon Soundings\n\nLinked to [[Tidal Datum Alias|the other sheet]].\n\n${sharedText3} Epsilon log.\n`);
    await writeNote(dir, 'Zeta/z-soundings.md', `---\ntitle: "Zeta Soundings"\naliases: ["Tidal Datum Alias"]\n---\n\n${sharedText3} Zeta log.\n`);

    // Pair 4: Unlinked pair where one mentions the other ONLY inside a fenced code block!
    const sharedText4 = 'Catadioptric Fresnel rings focus lantern glare into narrow coastal beams that pierce winter mist across open estuaries.';
    await writeNote(dir, 'OpticsA/fresnel-one.md', `# Fresnel One\n\n\`\`\`js\nconst fake = "[[fresnel-two]]";\n\`\`\`\n\n${sharedText4} Distinct optics note one.\n`);
    await writeNote(dir, 'OpticsB/fresnel-two.md', `# Fresnel Two\n\n${sharedText4} Distinct optics note two.\n`);

    // Sync notes.db so both SQLite and live link scanning are exercised
    await syncNoteIndex(dir);

    const archive = await loadArchive(dir);
    const res = await generateCandidates(archive, { archiveDir: dir, limit: 60 });

    const pairExists = (rA, rB) => res.candidates.some(
      (c) => (c.left.ref === rA && c.right.ref === rB) || (c.left.ref === rB && c.right.ref === rA)
    );

    assert.equal(pairExists('note:Alpha/alpha-barometer.md', 'note:Beta/beta-barometer.md'), false, 'Wikilinked notes must not pair');
    assert.equal(pairExists('note:Gamma/gamma-clock.md', 'note:Delta/delta chronometer.md'), false, 'Markdown-linked notes must not pair');
    assert.equal(pairExists('note:Epsilon/e-soundings.md', 'note:Zeta/z-soundings.md'), false, 'Alias-linked notes must not pair');
    assert.equal(pairExists('note:OpticsA/fresnel-one.md', 'note:OpticsB/fresnel-two.md'), true, 'Code-fence fake link must NOT block unlinked notes');

    // Direct `between` in BOTH directions must return empty and spend ZERO agent calls
    assert.equal((await buildCandidatesBetween(archive, 'note:Alpha/alpha-barometer.md', 'note:Beta/beta-barometer.md', { archiveDir: dir })).length, 0);
    assert.equal((await buildCandidatesBetween(archive, 'note:Beta/beta-barometer.md', 'note:Alpha/alpha-barometer.md', { archiveDir: dir })).length, 0);
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archive, 'note:Delta/delta chronometer.md', 'note:Gamma/gamma-clock.md'), true);

    await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 5 });
    let runnerCalls = 0;
    const lookRes = await lookForDiscovery(dir, {
      between: ['note:Beta/beta-barometer.md', 'note:Alpha/alpha-barometer.md'],
      agent: 'claude',
      runner: async () => { runnerCalls += 1; return '{"connect": false}'; },
    });
    assert.equal(lookRes.status, 'none');
    assert.equal(lookRes.alreadyLinked, true);
    assert.equal(runnerCalls, 0, 'Must never call agent for already-linked notes');

    // Direct judgeCandidate guard also blocks already-linked notes with 0 calls
    const fakeCand = {
      key: 'test-linked',
      signal: 'semantic',
      left: { ref: 'note:Alpha/alpha-barometer.md', start: 0, end: 20, quote: 'Alpha' },
      right: { ref: 'note:Beta/beta-barometer.md', start: 0, end: 20, quote: 'Beta' },
    };
    const jc = await judgeCandidate(dir, archive, fakeCand, {
      agent: 'claude',
      runner: async () => { runnerCalls += 1; return '{"connect": false}'; },
    });
    assert.equal(jc.alreadyLinked, true);
    assert.equal(runnerCalls, 0);

    // Removing the link on disk (even while notes.db is stale!) immediately unblocks the pair
    await writeNote(dir, 'Alpha/alpha-barometer.md', `# Alpha Barometer\n\nNo link here anymore.\n\n${sharedText} Extra observation alpha.\n`);
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archive, 'note:Alpha/alpha-barometer.md', 'note:Beta/beta-barometer.md'), false);
    const afterUnlink = await buildCandidateBetween(archive, 'note:Alpha/alpha-barometer.md', 'note:Beta/beta-barometer.md', { archiveDir: dir });
    assert.ok(afterUnlink, 'Removing a link on disk must make the pair eligible immediately');
  } finally {
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 3: Strict privacy for `note-folder:` and `note:`, allow overrides,
//         `localOnly` strong unjudged leads vs dropped weak leads, zero leaks
// ============================================================================
await test('note-folder and note exclusions never send text, title, or folder to agents, while strong local pairs show unjudged and weak ones drop', async () => {
  const dir = await makeTempArchive('ln-privacy');
  const token = 'a'.repeat(40);
  let server = null;
  try {
    await seedSyntheticBookAndDraft(dir);

    const SECRET_TEXT = 'SECRET_PASSAGE_MARKER_8841';
    const SECRET_TITLE = 'SECRET_TITLE_MARKER_8842';
    const SECRET_FOLDER = 'MovedInPrivate_8843';

    // 1. Strong candidate inside default-excluded moved-in folder (verbatim 4-word echo + conceptual match with book)
    const strongPrivateNote = [
      '---',
      `title: "${SECRET_TITLE}"`,
      '---',
      '',
      `The relic always outlives the purpose for which it was kept, turning the owner into the captive of his own storehouse — ${SECRET_TEXT} reminds you that inherited furniture and monuments encumber rather than preserve memory.`,
      '',
    ].join('\n');
    await writeNote(dir, `${SECRET_FOLDER}/strong-heirloom.md`, strongPrivateNote);

    // 2. Weak candidate inside excluded folder (vague overlap, below UNJUDGED_LOCAL_MIN_SCORE)
    const weakPrivateNote = [
      '---',
      'title: "SECRET_WEAK_TITLE_8844"',
      '---',
      '',
      'SECRET_WEAK_TEXT_8845 walked quietly past an old wooden garden gate before afternoon rain cooled the gravel pathway near the orchard wall.',
      '',
    ].join('\n');
    await writeNote(dir, `${SECRET_FOLDER}/weak-walk.md`, weakPrivateNote);

    // 3. Explicit subfolder `allow` override under the excluded moved-in folder!
    const allowedSubNote = [
      '---',
      'title: "Allowed Subfolder Note"',
      '---',
      '',
      'Surveyors who lower a weighted brass sounding lead into deep winter estuaries realize their measurement instruments record the vessel drifting across tides rather than fixed stone.',
      '',
    ].join('\n');
    await writeNote(dir, `${SECRET_FOLDER}/PublicShare/allowed-sounding.md`, allowedSubNote);

    // 4. Individual `note:` exclusion inside an otherwise allowed folder + case-mismatched folder exclusion
    await writeNote(dir, 'Open/individually-private.md', `# SECRET_SINGLE_TITLE_8846\n\nSECRET_SINGLE_TEXT_8847: earthen urns, monuments, and inherited furniture outlive every reason they were stored.\n`);
    await writeNote(dir, 'mixedcase/diary.md', `# SECRET_CASE_TITLE_8848\n\nSECRET_CASE_TEXT_8849: every written ledger invites amnesia because paper replaces active recollection.\n`);

    // Configure privacy exclusions identically to Obsidian import defaults (`allowAgents: false` on moved-in folder,
    // explicit subfolder `allow: true` override, plus individual `note:` and mixed-case `note-folder:` exclusion)
    await setFoldersAgentAccess(dir, [
      { folder: SECRET_FOLDER, allowAgents: false },
      { folder: `${SECRET_FOLDER}/PublicShare`, allowAgents: true },
      { folder: 'MixedCase', allowAgents: false },
    ]);
    await setExclusion(dir, 'note:Open/individually-private.md', true, { label: 'Private single note' });

    const pdoc = await readPrivacyDoc(dir);
    assert.ok(pdoc.items.some((x) => x.ref === `note-folder:${SECRET_FOLDER}`));
    assert.ok(pdoc.allow.some((x) => x.ref === `note-folder:${SECRET_FOLDER}/PublicShare`));

    const archive = await loadArchive(dir);
    const seenPrompts = [];
    const spyRunner = async ({ prompt }) => {
      seenPrompts.push(String(prompt || ''));
      return JSON.stringify({ connect: false, reason: 'No connection.' });
    };

    // Direct judgeCandidate calls against all excluded paths MUST block with 0 prompts & 0 outbound records
    for (const badRef of [
      `note:${SECRET_FOLDER}/strong-heirloom.md`,
      'note:Open/individually-private.md',
      'note:mixedcase/diary.md',
    ]) {
      const blockedRes = await judgeCandidate(dir, archive, {
        key: `test-${badRef}`,
        signal: 'memory-echo',
        left: { ref: badRef, workTitle: SECRET_TITLE, start: 0, end: 40, quote: 'quote' },
        right: { ref: 't-vessels-1:p1', workTitle: 'Earthen Vessels', start: 0, end: 40, quote: 'quote' },
      }, { agent: 'claude', runner: spyRunner });
      assert.equal(blockedRes.blocked, true, `Expected ${badRef} to be blocked`);
      assert.equal(blockedRes.outboundId, null);
    }
    assert.equal(seenPrompts.length, 0, 'Spy runner must never be called for excluded notes');

    // Start real HTTP server to verify GET /api/discoveries/candidates and POST /api/discoveries/look
    await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 10, yes: { agent: 'claude', ...A_LOOK } });
    setConnectionsTestHooks({ runner: spyRunner });
    server = createAppServer({ archiveDir: dir, token });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' };

    // GET /api/discoveries/candidates:
    //  - allowed subfolder note IS in `candidates`
    //  - excluded notes are NEVER in `candidates`
    //  - strong excluded note IS in `localOnly` (`localOnly: true, unjudged: true`)
    //  - weak excluded note is in NEITHER `candidates` NOR `localOnly` (dropped!)
    const candResp = await fetch(`${base}/api/discoveries/candidates?limit=30`, { headers });
    assert.equal(candResp.status, 200);
    const candBody = await candResp.json();
    const candRefs = new Set(candBody.candidates.flatMap((c) => [c.left.ref, c.right.ref]));
    const localRefs = new Set((candBody.localOnly || []).flatMap((c) => [c.left.ref, c.right.ref]));

    assert.equal(candRefs.has(`note:${SECRET_FOLDER}/strong-heirloom.md`), false, 'Excluded folder note must not be in agent candidates');
    assert.equal(candRefs.has('note:Open/individually-private.md'), false, 'Excluded single note must not be in agent candidates');
    assert.equal(candRefs.has('note:mixedcase/diary.md'), false, 'Case-mismatched excluded folder note must not be in agent candidates');
    assert.equal(candRefs.has(`note:${SECRET_FOLDER}/PublicShare/allowed-sounding.md`), true, 'Allowed subfolder override must be in candidates');

    assert.equal(localRefs.has(`note:${SECRET_FOLDER}/strong-heirloom.md`), true, 'Strong excluded-side candidate should surface in localOnly');
    const strongLocal = candBody.localOnly.find(
      (c) => c.left.ref === `note:${SECRET_FOLDER}/strong-heirloom.md` || c.right.ref === `note:${SECRET_FOLDER}/strong-heirloom.md`
    );
    assert.equal(strongLocal.localOnly, true);
    assert.equal(strongLocal.unjudged, true);
    assert.equal(localRefs.has(`note:${SECRET_FOLDER}/weak-walk.md`), false, 'Weak excluded-side note must be dropped, not shown');

    // Run archive-wide POST /api/discoveries/look — MUST NEVER leak any secret text, title, or folder to runner or outbound.jsonl!
    const lookResp = await fetch(`${base}/api/discoveries/look`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agent: 'claude', maxAttempts: 4 }),
    });
    assert.equal(lookResp.status, 200);
    const sseText = await lookResp.text();
    assert.ok(sseText.includes('event: none') || sseText.includes('event: found'));

    // Also test `about` directly on the excluded note -> blocked: true, 0 calls for it, strong localOnly returned
    const callsBeforeBlockedAbout = seenPrompts.length;
    const aboutResp = await fetch(`${base}/api/discoveries/look`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ about: `note:${SECRET_FOLDER}/strong-heirloom.md`, agent: 'claude' }),
    });
    assert.equal(aboutResp.status, 200);
    const aboutSse = await aboutResp.text();
    assert.equal(seenPrompts.length, callsBeforeBlockedAbout, 'about on excluded note must make 0 agent calls');
    assert.ok(aboutSse.includes('"blocked":true'), 'Expected blocked: true on excluded note about');
    assert.ok(aboutSse.includes('"localOnly":['), 'Expected strong unjudged localOnly returned locally');

    // Audit EVERY prompt sent to the runner AND every record in privacy/outbound.jsonl
    const forbiddenSecrets = [
      SECRET_TEXT,
      SECRET_TITLE,
      SECRET_FOLDER,
      'SECRET_WEAK_TITLE_8844',
      'SECRET_WEAK_TEXT_8845',
      'SECRET_SINGLE_TITLE_8846',
      'SECRET_SINGLE_TEXT_8847',
      'SECRET_CASE_TITLE_8848',
      'SECRET_CASE_TEXT_8849',
      'strong-heirloom.md',
      'individually-private.md',
      'mixedcase/diary.md',
    ];
    // Note: `SECRET_FOLDER` appears as a parent path of the explicitly ALLOWED subfolder
    // `MovedInPrivate_8843/PublicShare/allowed-sounding.md`, so verify specifically that NO excluded file's
    // text, title, or non-allowed folder path ever leaked!
    const strictlyForbidden = forbiddenSecrets.filter((s) => s !== SECRET_FOLDER);
    const outbound = await listOutbound(dir, { limit: 200 });
    const allOutboundJson = JSON.stringify(outbound);
    const allPromptsText = seenPrompts.join('\n---\n');

    for (const secret of strictlyForbidden) {
      assert.equal(allPromptsText.includes(secret), false, `LEAK in agent prompt: ${secret}`);
      assert.equal(allOutboundJson.includes(secret), false, `LEAK in outbound.jsonl: ${secret}`);
    }

    // Now test taste-prompt & contest-answer leak protection when an initially-allowed note is LATER excluded!
    const accepted = await lookForDiscovery(dir, {
      between: [`note:${SECRET_FOLDER}/PublicShare/allowed-sounding.md`, 't-vessels-1:p2'],
      agent: 'claude',
      runner: async () => JSON.stringify({
        connect: true,
        title: 'Drifting Instruments Measure Themselves',
        kind: 'memory-echo',
        thesis: 'Both your allowed note and Verulam observe that coastal sounding instruments record the drift of the vessel itself.',
        explanation: 'Verulam describes brass sounding leads tracking vessel drift in winter estuaries, and your note echoes the same observation.',
        strength: 0.84,
        wrongIf: 'The passages claimed instruments gave fixed stone readings.',
        leftQuote: 'their measurement instruments record the vessel drifting across tides rather than fixed stone',
        leftRole: 'Your allowed sounding note',
        rightQuote: 'instruments of measurement register the drift of the vessel itself rather than any fixed stone',
        rightRole: 'Verulam on brass sounding leads',
      }),
    });
    assert.equal(accepted.status, 'found');
    await applyDiscoveryVerdict(dir, accepted.discovery.id, {
      verdict: 'contested',
      reason: 'Check whether these are really distinct observations.',
    });

    // Exclude the previously allowed subfolder
    await setFoldersAgentAccess(dir, [{ folder: `${SECRET_FOLDER}/PublicShare`, allowAgents: false }]);

    // 1. Contest answer MUST now be blocked with 0 calls
    let postExcludeCalls = 0;
    const ansBlocked = await respondToContestedDiscovery(dir, accepted.discovery.id, {
      agent: 'claude',
      runner: async () => { postExcludeCalls += 1; return '{"stance":"defend","text":"Defended."}'; },
    });
    assert.equal(ansBlocked.blocked, true, 'Contest answer must block after note folder becomes excluded');
    assert.equal(postExcludeCalls, 0);

    // 2. Subsequent look MUST NOT include the now-excluded discovery's title or thesis in taste prompt!
    let tasteLeakPrompt = '';
    await lookForDiscovery(dir, {
      between: ['ms-ledgers/01', 't-vessels-1:p1'],
      agent: 'claude',
      runner: async ({ prompt }) => {
        tasteLeakPrompt = prompt;
        return JSON.stringify({ connect: false, reason: 'Not connected.' });
      },
    });
    assert.equal(tasteLeakPrompt.includes('Drifting Instruments Measure Themselves'), false, 'Excluded linked-note discovery title must not leak into taste prompt');
    assert.equal(tasteLeakPrompt.includes('Allowed Subfolder Note'), false);
    assert.equal(tasteLeakPrompt.includes(SECRET_FOLDER), false, 'Excluded folder name must not leak into taste prompt');

    // Verify `isStrongLocalCandidate` threshold directly
    assert.equal(isStrongLocalCandidate({ score: 0.75, signal: 'memory-echo', left: { quote: 'a' }, right: { quote: 'b' } }), true);
    assert.equal(isStrongLocalCandidate({ score: 0.55, signal: 'memory-echo', left: { quote: 'a' }, right: { quote: 'b' } }), false);

    // Separate sendable vs localOnly budgets: adding dozens of excluded notes must NOT reduce sendable book/allowed slots!
    const baselineResp = await fetch(`${base}/api/discoveries/candidates?limit=15`, { headers });
    assert.equal(baselineResp.status, 200);
    const baselineCount = (await baselineResp.json()).candidates.length;
    for (let k = 0; k < 30; k++) {
      await writeNote(
        dir,
        `${SECRET_FOLDER}/extra-${String(k).padStart(2, '0')}.md`,
        `# Private Echo ${k}\n\nThe relic always outlives the purpose for which it was kept, turning the owner into the captive of his own storehouse — observation number ${k} on earthen urns and monuments.\n`
      );
    }
    const floodedResp = await fetch(`${base}/api/discoveries/candidates?limit=15`, { headers });
    assert.equal(floodedResp.status, 200);
    const floodedBody = await floodedResp.json();
    assert.ok(
      floodedBody.candidates.length >= baselineCount,
      `Excluded notes stole sendable candidate slots (${floodedBody.candidates.length} < ${baselineCount})`
    );
    const isExcludedSecret = (ref) => ref.includes(SECRET_FOLDER) && !ref.includes(`${SECRET_FOLDER}/PublicShare/`);
    assert.equal(
      floodedBody.candidates.some((c) => isExcludedSecret(c.left.ref) || isExcludedSecret(c.right.ref)),
      false,
      'Excluded folder note leaked into sendable candidates under separate budget'
    );
    assert.ok(floodedBody.localOnly.length >= 1, 'Strong excluded-side matches should still surface in localOnly');
  } finally {
    resetConnectionsTestHooks();
    if (server) await new Promise((resolve) => server.close(resolve));
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 4: Scale & speed at 2,000 synthetic notes (`scripts/generate-vault.mjs`)
// ============================================================================
await test('2,000 synthetic notes from generate-vault.mjs stay fast (cold and warm) with zero linked pairs and valid file offsets', async () => {
  const dir = await makeTempArchive('ln-scale-2k');
  try {
    const notesDir = path.join(dir, 'memory', 'notes');
    await generateSyntheticVault(notesDir, {
      notes: 1500,
      longNotes: 8,
      longNoteMinWords: 2200,
      txtFiles: 500,
      targetWords: 650000,
      seed: 77,
      force: true,
    });

    const archive = await loadArchive(dir);

    const tCold0 = performance.now();
    const cold = await generateCandidates(archive, { archiveDir: dir, limit: 25 });
    const coldMs = performance.now() - tCold0;

    assert.ok(cold.stats.linkedNotes.notesScanned >= 2000, `Expected >= 2000 notes scanned, got ${cold.stats.linkedNotes.notesScanned}`);
    assert.ok(cold.stats.linkedNotes.selectedUnits > 0 && cold.stats.linkedNotes.selectedUnits <= 3000);
    assert.ok(cold.candidates.length > 0, 'Expected candidates on 2,000-note vault');

    // Verify exact file offsets & no already-linked pairs on returned candidates
    for (const c of cold.candidates.slice(0, 12)) {
      for (const side of [c.left, c.right]) {
        if (side.ref.startsWith('note:')) {
          const resolved = resolveLinkedNoteRefSync(dir, archive, side.ref);
          assert.ok(resolved, `Could not resolve ${side.ref}`);
          assert.equal(resolved.text.slice(side.start, side.end), side.quote, `Exact file offset mismatch on ${side.ref}`);
        }
      }
      if (c.left.ref.startsWith('note:') && c.right.ref.startsWith('note:')) {
        assert.equal(
          areTwoNotesDirectlyLinkedSync(dir, archive, c.left.ref, c.right.ref),
          false,
          `Already-linked pair leaked into candidates: ${c.left.ref} <-> ${c.right.ref}`
        );
      }
    }

    // Warm run should hit the notes cache AND embeddings cache and finish quickly
    const tWarm0 = performance.now();
    const warm = await generateCandidates(archive, { archiveDir: dir, limit: 25 });
    const warmMs = performance.now() - tWarm0;

    assert.ok(warm.stats.linkedNotes.cacheHits >= 2000, `Expected warm cacheHits >= 2000, got ${warm.stats.linkedNotes.cacheHits}`);
    assert.equal(warm.stats.fromCache, true, 'Expected warm run to reuse embeddings cache');
    console.log(`  2,000 notes benchmark: cold=${Math.round(coldMs)}ms, warm=${Math.round(warmMs)}ms (units=${cold.stats.units}, candidates=${cold.candidates.length})`);

    // Verify `loadLinkedNoteUnits` cache rebuilds cleanly after deleting disposable cache file
    await fsp.rm(path.join(dir, '.alexandria', 'connections-notes-cache.json'), { force: true });
    const rebuilt = await loadLinkedNoteUnits(dir, archive, { maxLinkedNoteUnits: 500 });
    assert.equal(rebuilt.stats.cacheHits, 0);
    assert.ok(rebuilt.stats.notesScanned >= 2000);
    assert.ok(rebuilt.units.length > 0 && rebuilt.units.length <= 500);
  } finally {
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 5: Front-matter links, reference links, links after closed comments,
//         ancestor disambiguation, pathological long lines, and prompt stripping
// ============================================================================
await test('front-matter, reference, and post-comment links are blocked in bulk and direct checks; duplicate names agree; long lines stay linear; prompts omit front matter and comments', async () => {
  const dir = await makeTempArchive('ln-review-fixes');
  try {
    const sharedBase = 'Barometric pressure drops sharply ahead of winter Atlantic troughs whenever cold coastal currents shift the horizon refraction over granite headlands.';

    const forms = [
      {
        name: 'frontmatter-scalar',
        leftPath: 'FM1/one.md',
        rightPath: 'FM2/two-fm1.md',
        leftContent: `---\nrelated: "[[two-fm1]]"\n---\n\n${sharedBase} Scalar front matter alpha.\n`,
        rightContent: `${sharedBase} Scalar front matter beta.\n`,
      },
      {
        name: 'frontmatter-list',
        leftPath: 'FML1/one.md',
        rightPath: 'FML2/two-fml.md',
        leftContent: `---\nup:\n  - "[[two-fml]]"\n---\n\n${sharedBase} List front matter alpha.\n`,
        rightContent: `${sharedBase} List front matter beta.\n`,
      },
      {
        name: 'markdown-refdef',
        leftPath: 'REF1/one.md',
        rightPath: 'REF2/two-ref.md',
        leftContent: `See [the other][o] for figures.\n\n[o]: ../REF2/two-ref.md\n\n${sharedBase} Reference link alpha.\n`,
        rightContent: `${sharedBase} Reference link beta.\n`,
      },
      {
        name: 'after-html-comment',
        leftPath: 'HC1/one.md',
        rightPath: 'HC2/two-hc.md',
        leftContent: `<!-- draft remark --> See [[two-hc]] for comparison.\n\n${sharedBase} Html comment alpha.\n`,
        rightContent: `${sharedBase} Html comment beta.\n`,
      },
      {
        name: 'after-obsidian-comment',
        leftPath: 'OC1/one.md',
        rightPath: 'OC2/two-oc.md',
        leftContent: `%%draft remark%% See [[two-oc]] for comparison.\n\n${sharedBase} Obsidian comment alpha.\n`,
        rightContent: `${sharedBase} Obsidian comment beta.\n`,
      },
    ];

    // Write each pair in its own clean sub-archive to prove BOTH bulk scan AND direct `between`
    // block every form (both before and after `syncNoteIndex`), with 0 agent calls.
    for (const form of forms) {
      const subDir = await makeTempArchive(`ln-form-${form.name}`);
      try {
        await writeNote(subDir, form.leftPath, form.leftContent);
        await writeNote(subDir, form.rightPath, form.rightContent);
        const leftRef = `note:${form.leftPath}`;
        const rightRef = `note:${form.rightPath}`;

        const archive = await loadArchive(subDir);
        const candRes = await generateCandidates(archive, { archiveDir: subDir, limit: 20 });
        const offered = candRes.candidates.some(
          (c) => (c.left.ref === leftRef && c.right.ref === rightRef) || (c.left.ref === rightRef && c.right.ref === leftRef)
        );
        assert.equal(offered, false, `Bulk scan must NOT offer ${form.name} pair`);
        assert.equal(areTwoNotesDirectlyLinkedSync(subDir, archive, leftRef, rightRef), true, `Direct check (no db) must detect ${form.name}`);

        await updateDiscoverySettings(subDir, { mode: 'ask', ceiling: 5 });
        let calls = 0;
        const lookDirect = await lookForDiscovery(subDir, {
          between: [leftRef, rightRef],
          agent: 'claude',
          runner: async () => { calls += 1; return '{"connect": false}'; },
        });
        assert.equal(lookDirect.status, 'none', `${form.name} direct look must return none`);
        assert.equal(lookDirect.alreadyLinked, true, `${form.name} direct look must flag alreadyLinked`);
        assert.equal(calls, 0, `${form.name} must spend 0 agent calls`);

        // Also verify parity after syncing notes.db
        await syncNoteIndex(subDir);
        assert.equal(areTwoNotesDirectlyLinkedSync(subDir, archive, leftRef, rightRef), true, `Direct check (with db) must detect ${form.name}`);
      } finally {
        closeAllNoteIndexes();
        await closeAllArchiveIndexes();
        await fsp.rm(subDir, { recursive: true, force: true });
      }
    }

    // Links strictly INSIDE comments must NOT block genuinely unlinked notes, and prompts must strip
    // front matter and comments from short notes while preserving exact raw file offsets.
    const commentShared = 'Weighted brass sounding leads dipped in tallow distinguish coarse shell gravel from pale winter clay along outer channel shoals.';
    const rawWithHidden = [
      '---',
      'title: "Sounding Channel Notes"',
      'private_tag: "FRONTMATTER_NEVER_SEND_991"',
      '---',
      '',
      '%%OBSIDIAN_COMMENT_NEVER_SEND_992 [[comment-target]]%%',
      '<!-- HTML_COMMENT_NEVER_SEND_993 [[comment-target]] -->',
      '',
      `${commentShared} Channel log alpha.`,
      '',
    ].join('\n');
    await writeNote(dir, 'CleanA/comment-src.md', rawWithHidden);
    await writeNote(dir, 'CleanB/comment-target.md', `${commentShared} Channel log beta.\n`);

    const archive = await loadArchive(dir);
    assert.equal(
      areTwoNotesDirectlyLinkedSync(dir, archive, 'note:CleanA/comment-src.md', 'note:CleanB/comment-target.md'),
      false,
      'Links inside comments must NOT block unlinked notes'
    );

    await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 5 });
    let capturedPrompt = '';
    const judgedClean = await lookForDiscovery(dir, {
      between: ['note:CleanA/comment-src.md', 'note:CleanB/comment-target.md'],
      agent: 'claude',
      runner: async ({ prompt }) => {
        capturedPrompt = prompt;
        return JSON.stringify({
          connect: true,
          title: 'Tallow Sounding Leads Compared',
          kind: 'echo',
          thesis: 'Both notes describe brass sounding leads armed with tallow sampling gravel and winter clay on outer shoals.',
          explanation: 'Each note independently observes how tallow-armed sounding leads separate gravel from clay along channel shoals.',
          strength: 0.85,
          wrongIf: 'Either note were discussing dry land surveying rather than coastal soundings.',
          leftQuote: 'Weighted brass sounding leads dipped in tallow distinguish coarse shell gravel',
          leftRole: 'Channel log alpha',
          rightQuote: 'Weighted brass sounding leads dipped in tallow distinguish coarse shell gravel',
          rightRole: 'Channel log beta',
        });
      },
    });
    assert.equal(judgedClean.status, 'found', 'Unlinked note with comment-only mention should be judgeable');
    assert.equal(capturedPrompt.includes('FRONTMATTER_NEVER_SEND_991'), false, 'Prompt must not include YAML front matter');
    assert.equal(capturedPrompt.includes('OBSIDIAN_COMMENT_NEVER_SEND_992'), false, 'Prompt must not include Obsidian comments');
    assert.equal(capturedPrompt.includes('HTML_COMMENT_NEVER_SEND_993'), false, 'Prompt must not include HTML comments');
    const leftNode = judgedClean.discovery.nodes.find((n) => n.ref === 'note:CleanA/comment-src.md');
    assert.ok(leftNode && leftNode.start > rawWithHidden.indexOf('---', 4), 'Verified quote offset must fall in body after front matter');
    assert.equal(rawWithHidden.slice(leftNode.start, leftNode.end), leftNode.quote, 'Verified quote offsets must still slice raw file verbatim');

    // Duplicate-name ancestor disambiguation: `A/x/src.md` with `[[bell]]`, `A/bell.md`, `B/bell.md`
    // Bulk scan AND direct check MUST both agree: `A/x/src.md` links to `A/bell.md`, NOT `B/bell.md`!
    const bellShared = 'Bronze foundry bells cast in damp autumn loam cool unevenly along the lip and yield split overtones when struck with iron clappers.';
    await writeNote(dir, 'A/x/src.md', `# Bell Source\n\nCompare [[bell]] here.\n\n${bellShared} Source observation.\n`);
    await writeNote(dir, 'A/bell.md', `# Ancestor Bell\n\n${bellShared} Ancestor bell text.\n`);
    await writeNote(dir, 'B/bell.md', `# Distant Bell\n\n${bellShared} Distant bell text.\n`);

    // Root-folder disambiguation: `root-src.md` with `[[chime]]`, `chime.md` at root, `Sub/chime.md`
    await writeNote(dir, 'root-src.md', `# Root Source\n\nCompare [[chime]] here.\n\n${bellShared} Root observation.\n`);
    await writeNote(dir, 'chime.md', `# Root Chime\n\n${bellShared} Root chime.\n`);
    await writeNote(dir, 'Sub/chime.md', `# Sub Chime\n\n${bellShared} Sub chime.\n`);

    const archiveDup = await loadArchive(dir);
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archiveDup, 'note:A/x/src.md', 'note:A/bell.md'), true, 'Closer ancestor A/bell.md must be treated as linked');
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archiveDup, 'note:A/x/src.md', 'note:B/bell.md'), false, 'Distant B/bell.md must NOT be treated as linked when A/bell.md exists');
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archiveDup, 'note:root-src.md', 'note:chime.md'), true, 'Same-folder root chime.md must be treated as linked');
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archiveDup, 'note:root-src.md', 'note:Sub/chime.md'), false, 'Sub/chime.md must NOT be treated as linked when root chime.md exists');

    const dupCand = await buildCandidateBetween(archiveDup, 'note:A/x/src.md', 'note:B/bell.md', { archiveDir: dir });
    assert.ok(dupCand, 'Direct between on A/x/src.md <-> B/bell.md must succeed');
    const dupBlocked = await buildCandidateBetween(archiveDup, 'note:A/x/src.md', 'note:A/bell.md', { archiveDir: dir });
    assert.equal(dupBlocked, null, 'Direct between on A/x/src.md <-> A/bell.md must be blocked');

    // Sync notes.db and verify agreement remains identical
    await syncNoteIndex(dir);
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archiveDup, 'note:A/x/src.md', 'note:A/bell.md'), true);
    assert.equal(areTwoNotesDirectlyLinkedSync(dir, archiveDup, 'note:A/x/src.md', 'note:B/bell.md'), false);

    // Pathological 150,000-character single lines must parse in linear time (no regex stall!)
    const tAdversarial0 = performance.now();
    parseLinkedNoteContent('['.repeat(150000) + ' ]( ', 'Pathological/brackets.md');
    parseLinkedNoteContent('# a' + ' '.repeat(150000) + 'b', 'Pathological/heading.md');
    parseLinkedNoteContent('a]('.repeat(40000), 'Pathological/mdlinks.md');
    parseLinkedNoteContent('[['.repeat(50000) + ']]', 'Pathological/wikis.md');
    parseLinkedNoteContent('``a `b '.repeat(25000), 'Pathological/backticks.md');
    const adversarialMs = performance.now() - tAdversarial0;
    assert.ok(adversarialMs < 15_000, `Pathological long lines took too long: ${Math.round(adversarialMs)}ms`);
    console.log(`  Pathological long-line stress (5x 150k chars): ${Math.round(adversarialMs)}ms`);
  } finally {
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 6: Front matter and comments (above, middle, wrapping fenced code, unclosed)
//         never reach agent prompts; inline-code or unclosed markers never hide links
// ============================================================================
await test('front matter and comments (above, middle, wrapping fenced code, unclosed) never reach prompts; unclosed or inline-code markers never hide note links', async () => {
  const dir = await makeTempArchive('ln-comments-hygiene');
  try {
    const secrets = [
      'SECRET_FM_701',
      'SECRET_HTML_ABOVE_702',
      'SECRET_OBS_ABOVE_703',
      'SECRET_HTML_MIDDLE_704',
      'SECRET_OBS_MIDDLE_705',
      'SECRET_HTML_FENCE_706',
      'SECRET_OBS_FENCE_707',
      'SECRET_UNCLOSED_708',
    ];

    const secretNoteRaw = [
      '---',
      'title: "Harbor Bearings"',
      `private_note: "${secrets[0]}"`,
      '---',
      '',
      `<!-- ${secrets[1]} -->`,
      `%% ${secrets[2]} %%`,
      'Weighted brass sounding leads dipped in tallow distinguish coarse shell gravel from pale winter clay along outer channel shoals.',
      `First clause <!-- ${secrets[3]} --> continues with harbor tide measurements across northern headlands.`,
      `Second clause %% ${secrets[4]} %% describes winter drift against submerged granite ledges.`,
      '<!-- comment wrapping a fenced block',
      '```js',
      `const leaked = "${secrets[5]}";`,
      '```',
      'end html fence comment -->',
      '%% obsidian comment wrapping a fenced block',
      '```md',
      `${secrets[6]}`,
      '```',
      '%%',
      `<!-- ${secrets[7]}`,
    ].join('\n');

    const otherNoteRaw = [
      '# Shoal Charts',
      '',
      'Surveyors lowering tallow-armed brass sounding leads along winter channel shoals separate shell gravel from clay.',
      '',
    ].join('\n');

    await writeNote(dir, 'Harbor/bearings.md', secretNoteRaw);
    await writeNote(dir, 'Harbor/charts.md', otherNoteRaw);

    await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 6 });
    const seenPrompts = [];
    const found = await lookForDiscovery(dir, {
      between: ['note:Harbor/bearings.md', 'note:Harbor/charts.md'],
      agent: 'claude',
      runner: async ({ prompt }) => {
        seenPrompts.push(prompt);
        return JSON.stringify({
          connect: true,
          title: 'Tallow Leads Map Winter Shoals',
          kind: 'echo',
          thesis: 'Both notes observe that tallow-armed brass sounding leads separate shell gravel from clay along winter channel shoals.',
          explanation: 'Each note records the same sounding method for telling shell gravel from pale clay on outer channel shoals.',
          strength: 0.86,
          wrongIf: 'Either note described overland triangulation instead of coastal sounding leads.',
          leftQuote: 'Weighted brass sounding leads dipped in tallow distinguish coarse shell gravel',
          leftRole: 'Harbor bearings log',
          rightQuote: 'tallow-armed brass sounding leads along winter channel shoals separate shell gravel',
          rightRole: 'Shoal charts note',
        });
      },
    });
    assert.equal(found.status, 'found', `Expected found discovery, got: ${JSON.stringify(found)}`);

    // Also contest and answer it to verify contest-answer prompt strips all 8 secrets too!
    await applyDiscoveryVerdict(dir, found.discovery.id, {
      verdict: 'contested',
      reason: 'Are these actually different shoals?',
      answer: true,
      agent: 'claude',
      runner: async ({ prompt }) => {
        seenPrompts.push(prompt);
        return JSON.stringify({ stance: 'defend', text: 'Both notes describe the same sounding-lead method on winter shoals.' });
      },
    });

    assert.equal(seenPrompts.length, 2, 'Expected judge and contest-answer prompts');
    const outbound = await listOutbound(dir, { limit: 50 });
    const allOutbound = JSON.stringify(outbound);
    const allPrompts = seenPrompts.join('\n---\n');

    for (const secret of secrets) {
      assert.equal(allPrompts.includes(secret), false, `Secret leaked into agent prompt: ${secret}`);
      assert.equal(allOutbound.includes(secret), false, `Secret leaked into outbound.jsonl: ${secret}`);
    }
    assert.equal(allPrompts.includes('Weighted brass sounding leads'), true, 'Visible paragraph must still reach prompt');
    const node = found.discovery.nodes.find((n) => n.ref === 'note:Harbor/bearings.md');
    assert.equal(secretNoteRaw.slice(node.start, node.end), node.quote, 'Verified offsets must still slice raw file verbatim');

    // Point A: inline-code comment markers (`<!--`, `%%`) and unclosed comment markers must NOT hide later links!
    const shared = 'Winter Atlantic barometers drop steadily before coastal gale fronts cross the outer granite lighthouses.';
    const linkCases = [
      { name: 'inline-html', body: `Use \`<!--\` for HTML comments.\nSee [[target-ih]] below.\n\n${shared} Case one.\n`, target: 'target-ih' },
      { name: 'inline-obs', body: `Use \`%%\` for Obsidian comments.\nSee [[target-io]] below.\n\n${shared} Case two.\n`, target: 'target-io' },
      { name: 'unclosed-html', body: `An unclosed <!-- marker never closed.\nSee [[target-uh]] below.\n\n${shared} Case three.\n`, target: 'target-uh' },
      { name: 'unclosed-obs', body: `An unclosed %% marker never closed.\nSee [[target-uo]] below.\n\n${shared} Case four.\n`, target: 'target-uo' },
    ];
    for (const tc of linkCases) {
      const subDir = await makeTempArchive(`ln-pointa-${tc.name}`);
      try {
        await writeNote(subDir, `Src/${tc.name}.md`, tc.body);
        await writeNote(subDir, `Dst/${tc.target}.md`, `${shared} Target ${tc.name}.\n`);
        const archive = await loadArchive(subDir);
        const refA = `note:Src/${tc.name}.md`;
        const refB = `note:Dst/${tc.target}.md`;
        const candRes = await generateCandidates(archive, { archiveDir: subDir, limit: 20 });
        const offered = candRes.candidates.some(
          (c) => (c.left.ref === refA && c.right.ref === refB) || (c.left.ref === refB && c.right.ref === refA)
        );
        assert.equal(offered, false, `Bulk scan missed link after ${tc.name}`);
        assert.equal(areTwoNotesDirectlyLinkedSync(subDir, archive, refA, refB), true, `Direct check missed link after ${tc.name}`);
      } finally {
        closeAllNoteIndexes();
        await closeAllArchiveIndexes();
        await fsp.rm(subDir, { recursive: true, force: true });
      }
    }

    // Review 1 regression checks: headings inside unclosed comments, fences inside list items,
    // inline triple backticks, indented/unclosed fences, escaped backticks, and `...` front matter
    const proseA = 'Weighted brass sounding leads dipped in tallow distinguish coarse shell gravel from pale winter clay along outer channel shoals.';
    const leakCases = [
      {
        name: 'unclosed-html-heading',
        secret: 'ZZSECRET_UNCLOSED_H1',
        raw: `${proseA}\n\n<!-- to do later\n# ZZSECRET_UNCLOSED_H1\n`,
      },
      {
        name: 'unclosed-obs-heading',
        secret: 'ZZSECRET_UNCLOSED_OBS_H1',
        raw: `${proseA}\n\n%% to do later\n# ZZSECRET_UNCLOSED_OBS_H1\n`,
      },
      {
        name: 'unclosed-setext-heading',
        secret: 'ZZSECRET_SETEXT_H1',
        raw: `${proseA}\n\n<!-- to do later\nZZSECRET_SETEXT_H1\n=====\n`,
      },
      {
        name: 'inline-comment-on-heading',
        secret: 'ZZSECRET_INLINE_H1',
        raw: `# Shoals <!-- ZZSECRET_INLINE_H1 -->\n\n${proseA}\n`,
      },
      {
        name: 'list-numbered-fence',
        secret: 'ZZSECRET_LIST_NUM_FENCE',
        raw: `1. \`\`\`bash\n   run it\n   \`\`\`\n\n${proseA}\n\n<!-- ZZSECRET_LIST_NUM_FENCE -->\n`,
      },
      {
        name: 'list-bullet-fence',
        secret: 'ZZSECRET_LIST_BUL_FENCE',
        raw: `- \`\`\`js\n  const x = 1;\n  \`\`\`\n\n${proseA}\n\n<!-- ZZSECRET_LIST_BUL_FENCE -->\n`,
      },
      {
        name: 'inline-triple-backticks',
        secret: 'ZZSECRET_INLINE_TRIPLE',
        raw: `\`\`\`ls -la\`\`\` lists files\n\n${proseA}\n\n%% ZZSECRET_INLINE_TRIPLE %%\n`,
      },
      {
        name: 'indented-fence',
        secret: 'ZZSECRET_INDENTED_FENCE',
        raw: `    \`\`\`js\n    const y = 2;\n    \`\`\`\n\n${proseA}\n\n<!-- ZZSECRET_INDENTED_FENCE -->\n`,
      },
      {
        name: 'unclosed-fence',
        secret: 'ZZSECRET_UNCLOSED_FENCE',
        raw: `\`\`\`js\nconst z = 3;\n\n${proseA}\n\n<!-- ZZSECRET_UNCLOSED_FENCE -->\n`,
      },
      {
        name: 'escaped-backticks',
        secret: 'ZZSECRET_ESCAPED_BT',
        raw: `${proseA}\n\nUse \\\`<!-- ZZSECRET_ESCAPED_BT -->\\\` here.\n`,
      },
      {
        name: 'yaml-dot-frontmatter',
        secret: 'ZZSECRET_YAML_DOTS',
        raw: `---\nsecret: ZZSECRET_YAML_DOTS\n...\n\n${proseA}\n`,
      },
    ];

    for (const lc of leakCases) {
      const subDir = await makeTempArchive(`ln-leak-${lc.name}`);
      try {
        await writeNote(subDir, `L/${lc.name}.md`, lc.raw);
        await writeNote(subDir, 'R/other.md', `${otherNoteRaw}`);
        await updateDiscoverySettings(subDir, { mode: 'ask', ceiling: 5 });

        // Verify parsed title never contains secret, and hidden paragraphs under unclosed comments are not extracted
        const parsed = parseLinkedNoteContent(lc.raw, `L/${lc.name}.md`);
        assert.equal(parsed.title.includes(lc.secret), false, `${lc.name}: secret leaked into parsed title "${parsed.title}"`);
        if (lc.name === 'inline-comment-on-heading') {
          assert.equal(parsed.title, lc.name);
          assert.equal(parseLinkedNoteContent(lc.raw, 'L/Untitled 2.md').title, 'Shoals', 'Inline comment on heading should leave clean visible title');
        }

        let captured = '';
        await lookForDiscovery(subDir, {
          between: [`note:L/${lc.name}.md`, 'note:R/other.md'],
          agent: 'claude',
          runner: async ({ prompt }) => {
            captured = prompt;
            return JSON.stringify({ connect: false, reason: 'Checked.' });
          },
        });
        assert.equal(captured.includes(lc.secret), false, `${lc.name}: secret leaked into judge prompt!`);
        const outRecs = JSON.stringify(await listOutbound(subDir, { limit: 20 }));
        assert.equal(outRecs.includes(lc.secret), false, `${lc.name}: secret leaked into outbound.jsonl!`);
      } finally {
        closeAllNoteIndexes();
        await closeAllArchiveIndexes();
        await fsp.rm(subDir, { recursive: true, force: true });
      }
    }

    // Hidden paragraph inside an unclosed comment must NOT be extracted as a candidate paragraph
    const hiddenParaParsed = parseLinkedNoteContent(
      'Visible opening sentence about granite lighthouses and coastal fog.\n\n<!-- unclosed\nHidden paragraph inside unclosed comment that has plenty of words and should never become a candidate unit.\n',
      'H/hidden.md'
    );
    assert.equal(
      hiddenParaParsed.paras.some((p) => p.text.includes('Hidden paragraph inside unclosed comment')),
      false,
      'Paragraph inside unclosed comment must not be extracted as a candidate unit'
    );
  } finally {
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Test 7: Hundreds of excluded notes never crowd out allowed notes inside
//         detectors (default, `about` one allowed note, or `about` folder)
// ============================================================================
await test('hundreds of excluded notes sharing the same themes never crowd out allowed Zopen notes', async () => {
  const dir = await makeTempArchive('ln-no-crowding');
  let srv = null;
  try {
    const sharedThemes = [
      'Buried earthen urns and quiet clay sepulchres outlast marble monuments and gilded vaults because oblivion spares the nameless vessel while erasing the proud inscription.',
      'Young farmers encumbered by inherited barns, chattel, furniture, and storehouses discover that possessions outlive the owner and turn custody into lifelong servitude.',
      'Surveyors lowering weighted brass sounding leads along frozen tidal estuaries find that compasses and depth lines register the drift of the vessel itself rather than fixed stone.',
      'Written scrolls and archival ledgers preserve external tokens of speech while quietly dulling living recollection, leaving posterity with silent catalogues instead of voice.',
    ];

    // Seed 240 excluded notes in Aprivate/ sharing the exact same vocabulary and themes as Zopen/
    for (let i = 0; i < 240; i++) {
      const theme = sharedThemes[i % sharedThemes.length];
      const theme2 = sharedThemes[(i + 1) % sharedThemes.length];
      await writeNote(
        dir,
        `Aprivate/priv-${String(i).padStart(3, '0')}.md`,
        `# Private Ledger ${i}\n\n${theme} Entry ${i} on inherited vessels and quiet archives.\n\n${theme2} Companion remark ${i} on custody and drift.\n`
      );
    }

    // Seed 14 allowed notes in Zopen/ (alphabetically AFTER Aprivate/)
    for (let i = 0; i < 14; i++) {
      const theme = sharedThemes[i % sharedThemes.length];
      const theme2 = sharedThemes[(i + 2) % sharedThemes.length];
      await writeNote(
        dir,
        `Zopen/open-${String(i).padStart(2, '0')}.md`,
        `# Open Essay ${i}\n\n${theme} Open reflection ${i} on urns, tools, and endurance.\n\n${theme2} Second note ${i} on winter estuaries and memory.\n`
      );
    }

    // Exclude root `.` and explicitly allow `Zopen`
    await setFoldersAgentAccess(dir, [
      { folder: '', allowAgents: false },
      { folder: 'Zopen', allowAgents: true },
    ]);

    await loadArchive(dir);
    await closeAllArchiveIndexes();
    srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    const base = `http://${srv.host}:${srv.port}`;
    const headers = { 'X-Alexandria-Token': srv.token };

    const hasExcludedLeak = (cands) => cands.some((c) =>
      (c.left.ref.startsWith('note:') && !c.left.ref.startsWith('note:Zopen/')) ||
      (c.right.ref.startsWith('note:') && !c.right.ref.startsWith('note:Zopen/'))
    );

    // 1. Default candidates MUST still surface allowed Zopen notes (not 0!) with zero leaks
    const defResp = await fetch(`${base}/api/discoveries/candidates?limit=20`, { headers });
    assert.equal(defResp.status, 200);
    const defBody = await defResp.json();
    assert.equal(hasExcludedLeak(defBody.candidates), false, 'Excluded note leaked into default sendable candidates');
    const defWithZopen = defBody.candidates.filter(
      (c) => c.left.ref.startsWith('note:Zopen/') || c.right.ref.startsWith('note:Zopen/')
    ).length;
    assert.ok(defWithZopen >= 4, `Expected >= 4 default candidates involving allowed Zopen notes, got ${defWithZopen}`);
    assert.ok(defBody.localOnly.length >= 1, 'Expected strong excluded pairs to remain available in localOnly');

    // 2. Looking `about` a single allowed Zopen note MUST return strong sendable candidates (not 0-2!)
    const aboutOneResp = await fetch(
      `${base}/api/discoveries/candidates?limit=20&about=${encodeURIComponent('note:Zopen/open-00.md')}`,
      { headers }
    );
    assert.equal(aboutOneResp.status, 200);
    const aboutOneBody = await aboutOneResp.json();
    assert.equal(hasExcludedLeak(aboutOneBody.candidates), false, 'Excluded note leaked into about-note sendable candidates');
    assert.ok(
      aboutOneBody.candidates.length >= 10,
      `Allowed note was crowded out by excluded notes: got only ${aboutOneBody.candidates.length} sendable candidates`
    );

    // 3. Looking `about` the allowed folder Zopen MUST fill strong sendable candidates with zero leaks
    const aboutFolderResp = await fetch(
      `${base}/api/discoveries/candidates?limit=20&about=${encodeURIComponent('note-folder:Zopen')}`,
      { headers }
    );
    assert.equal(aboutFolderResp.status, 200);
    const aboutFolderBody = await aboutFolderResp.json();
    assert.equal(hasExcludedLeak(aboutFolderBody.candidates), false, 'Excluded note leaked into about-folder sendable candidates');
    assert.ok(
      aboutFolderBody.candidates.length >= 12,
      `Allowed folder Zopen was crowded out by excluded notes: got only ${aboutFolderBody.candidates.length} sendable candidates`
    );
  } finally {
    if (srv) await srv.close().catch(() => {});
    closeAllNoteIndexes();
    await closeAllArchiveIndexes();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  console.error(`\n${failed.length} of ${results.length} linked-notes tests failed.`);
  process.exit(1);
}
console.log(`\nAll ${results.length} linked-notes tests passed.`);
