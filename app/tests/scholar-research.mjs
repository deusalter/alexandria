import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  copyQuotationFromReader,
  deleteQuotation,
  listQuotations,
  parseQuotationMarkers,
  resolveQuotationTarget,
  verifyQuotations,
} from '../server/scholar/quotations.mjs';
import {
  createProject,
  createResearchNote,
  deleteProject,
  deleteResearchNote,
  moveResearchQuestion,
  getProject,
  getResearchNote,
  listProjects,
  listResearchNotes,
  updateProject,
  updateResearchNote,
} from '../server/scholar/notes.mjs';
import {
  describeLookup,
  lookupSource,
  normalizeDoi,
  normalizeIsbn,
} from '../server/scholar/lookup.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.stack ? err.stack : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-scholar-res-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function seedOneBook(archiveDir) {
  const bookDir = path.join(archiveDir, 'books', 'w-phaedrus');
  await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
  await fs.writeFile(
    path.join(bookDir, 'meta.json'),
    JSON.stringify({ id: 'w-phaedrus', title: 'Phaedrus', author: 'Plato' }, null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(bookDir, 'text', '001.json'),
    JSON.stringify({
      id: 't-phaedrus-1',
      title: 'The Myth of Theuth',
      blocks: [
        { id: 't-phaedrus-1:1', n: 1, type: 'para', text: 'This discovery of yours will create forgetfulness in the learners’ souls, because they will not use their memories.' },
        { id: 't-phaedrus-1:2', n: 2, type: 'para', text: 'They will trust to the external written characters and not remember of themselves.' },
        { id: 't-phaedrus-1:3', n: 3, type: 'para', text: 'He said “know thyself” to me, and I will not forget it.' },
        { id: 't-phaedrus-1:4', n: 4, type: 'stanza', text: 'first line of verse\nsecond line of verse' },
        { id: 't-phaedrus-1:5', n: 5, type: 'para', text: 'The king never agreed to this, and at last he said, “Go now.' },
        { id: 't-phaedrus-1:6', n: 6, type: 'para', text: 'and I will never yield.” So he spoke, and left.' },
      ],
    }, null, 2),
    'utf8'
  );
  await fs.mkdir(path.join(archiveDir, 'scholar', 'sources'), { recursive: true });
  await fs.writeFile(
    path.join(archiveDir, 'scholar', 'sources', 'plato-phaedrus.json'),
    JSON.stringify({
      id: 'plato-phaedrus',
      type: 'book',
      title: 'Phaedrus',
      author: [{ family: 'Plato' }],
      'x-alexandria': { workId: 'w-phaedrus' },
    }, null, 2),
    'utf8'
  );
}

await check('Quotations carry work/block/page, ignore user comments, resolve to #reader/<text>?at=<block>, and report mismatches', async () => {
  await withTempDir(async (archiveDir) => {
    await seedOneBook(archiveDir);

    const copied = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:1',
      quote: 'This discovery of yours will create forgetfulness',
      page: '275a',
    });

    assert.match(copied.quotation.id, /^q-\d{16}$/); const firstId = copied.quotation.id;
    assert.equal(copied.quotation.workId, 'w-phaedrus');
    assert.equal(copied.quotation.blockId, 't-phaedrus-1:1');
    assert.equal(copied.quotation.page, '275a');
    assert.equal(copied.quotation.start, 0);
    assert.equal(copied.quotation.end, 49);
    // Stephanus locators do not get a forced "p." prefix; pre-prefixed "p. 12" is not doubled either
    assert.equal(copied.citation, '[@plato-phaedrus, 275a]');
    assert.ok(!copied.marker.includes('\n'), 'Marker must be a single line');
    assert.ok(copied.marker.startsWith('<!-- ax-quote '));
    assert.ok(copied.markdown.includes(copied.marker));

    const prePrefixed = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:1',
      start: 0,
      end: 23,
      page: 'p. 12',
      save: false,
    });
    assert.equal(prePrefixed.citation, '[@plato-phaedrus, p. 12]');

    // Clicking the quotation resolves directly to #reader/<textId>?at=<blockId>
    const resolvedById = await resolveQuotationTarget(archiveDir, firstId);
    assert.equal(resolvedById.exists, true);
    assert.equal(resolvedById.route, '#reader/t-phaedrus-1?at=t-phaedrus-1:1');
    assert.equal(resolvedById.page, '275a');

    const resolvedByMarker = await resolveQuotationTarget(archiveDir, copied.marker);
    assert.equal(resolvedByMarker.exists, true);
    assert.equal(resolvedByMarker.route, '#reader/t-phaedrus-1?at=t-phaedrus-1:1');

    // User notes-to-self HTML comments are completely ignored
    const mdExact = `<!-- note to self: expand intro -->\nPlato warns ${copied.markdown}\n`;
    const markers = parseQuotationMarkers(mdExact);
    assert.equal(markers.length, 1);
    assert.equal(markers[0].id, firstId);

    const checkExact = await verifyQuotations(archiveDir, { markdown: mdExact });
    assert.equal(checkExact.ok, true);
    assert.equal(checkExact.exact, 1);
    assert.equal(checkExact.changed, 0);

    // Altered quotation in manuscript is reported as changed with expected vs actual
    const mdAltered = mdExact.replace('forgetfulness', 'memory loss');
    const checkAltered = await verifyQuotations(archiveDir, { markdown: mdAltered });
    assert.equal(checkAltered.ok, false);
    assert.equal(checkAltered.changed, 1);
    assert.equal(checkAltered.mismatches[0].actual, 'This discovery of yours will create memory loss');
    assert.equal(checkAltered.mismatches[0].expected, 'This discovery of yours will create forgetfulness');

    // Blockquote form verifies too
    const blockCopy = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:2',
      style: 'block',
      page: '275a',
    });
    const checkBlock = await verifyQuotations(archiveDir, { markdown: blockCopy.markdown });
    assert.equal(checkBlock.ok, true);
    assert.equal(checkBlock.exact, 1);

    // A citation that names a chapter in quotation marks is not the quotation, on the same line or on the one before
    for (const gap of [' ', '\n', ', he says.', ' [@plato, “Part 2”]']) assert.equal(parseQuotationMarkers(`He writes “Some text” [@plato, “Introduction”].${gap}<!-- ax-quote work="w-phaedrus" text="t-phaedrus-1" block="t-phaedrus-1:2" -->`)[0].extractedQuote, 'Some text');
    // Your own words in quotation marks behind the citation are not the quotation
    for (const [said, quote] of [['“Some text” [@plato], a “sweet” line', 'Some text'], ['“Some text” [@plato], and “more” he says [@plato]', 'more']]) assert.equal(parseQuotationMarkers(`${said}<!-- ax-quote work="w-phaedrus" text="t-phaedrus-1" block="t-phaedrus-1:2" -->`)[0].extractedQuote, quote);

    // Missing source block reports source_missing
    const missingMarker = '“Some text” <!-- ax-quote work="w-phaedrus" text="t-phaedrus-1" block="t-phaedrus-1:99" page="300" -->';
    const checkMissing = await verifyQuotations(archiveDir, { markdown: missingMarker });
    assert.equal(checkMissing.ok, false);
    assert.equal(checkMissing.sourceMissing, 1);

    // Delete moves quotation to trash AND never reuses the deleted ID
    assert.equal((await listQuotations(archiveDir)).length, 2);
    const del = await deleteQuotation(archiveDir, blockCopy.quotation.id);
    assert.equal(del.ok, true);
    assert.ok(del.trashedTo.startsWith('trash/scholar/quotations/'));

    const afterDelete = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:2',
      page: '275b',
    });
    assert.ok(![firstId, blockCopy.quotation.id].includes(afterDelete.quotation.id), 'Deleted quotation ID must never be reused');
  });
});

await check('Quotation verification catches nested quotes, trailing prose, guillemets, wrapped lines, orphaned markers, and tampered blockquotes', async () => {
  await withTempDir(async (archiveDir) => {
    await seedOneBook(archiveDir);

    // Copy block with inner curly quotes
    const innerCopy = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:3',
      sourceId: 'k',
      page: '3',
    });
    const okInner = await verifyQuotations(archiveDir, { markdown: innerCopy.markdown });
    assert.equal(okInner.ok, true);
    assert.equal(okInner.exact, 1);

    // Inside a blockquote of one line or several, as a quotation of its own or as the whole of it
    const bare = innerCopy.markdown.replace(innerCopy.marker, '').trim(), words = innerCopy.quotation.quote;
    const inBlock = [
      `> Before it.\n> ${bare} ${innerCopy.marker}`,
      `> ${bare} ${innerCopy.marker}`,
      `> ${words} ${innerCopy.marker}`,
      `> Before it.\n>\n> And then: ${bare} ${innerCopy.marker}\n> After it.`,
    ];
    for (const md of inBlock) {
      const res = await verifyQuotations(archiveDir, { markdown: md });
      assert.deepEqual([res.ok, res.changed], [true, 0], `As it was copied: ${md}`);
      const changed = await verifyQuotations(archiveDir, { markdown: md.replace('will not forget', 'will forget') });
      assert.deepEqual([changed.ok, changed.changed], [false, 1], `Changed: ${md}`);
    }
    // Words that are not in the book, above the copied ones or after their closing mark, stand in the quotation too
    for (const md of [
      `> It is not true that\n> ${words} ${innerCopy.marker}`,
      `> It is not true that\n>\n> ${words} ${innerCopy.marker}`,
      `> It is not true that\n> ${words} [@k, 3] ${innerCopy.marker}`,
      `> Before it.\n> ${bare} nor ever will ${innerCopy.marker}`,
    ]) {
      const res = await verifyQuotations(archiveDir, { markdown: md });
      assert.deepEqual([res.ok, res.changed], [false, 1], `Words added: ${md}`);
    }
    // A sentence that ends in a quoted word, on one line: the whole of it is read, and a changed one is not excused by its last word
    const ends = await copyQuotationFromReader(archiveDir, { workId: 'w-phaedrus', textId: 't-phaedrus-1', blockId: 't-phaedrus-1:3', start: 0, end: words.indexOf('”') + 1 });
    if (words.indexOf('”') < 0) throw new Error('the block has no inner quotation');
    const line = `> ${ends.quotation.quote} ${ends.marker}`;
    assert.equal((await verifyQuotations(archiveDir, { markdown: line })).ok, true);
    assert.equal((await verifyQuotations(archiveDir, { markdown: line.replace('He said', 'She said') })).changed, 1);

    const tamperCases = [
      // Tampered whole block with inner quotes
      innerCopy.markdown.replace('will not forget', 'will forget'),
      // Full stop after citation
      `“I will forget it.” [@k, 3]. ${innerCopy.marker}`,
      // Trailing clause after citation
      `“I will forget it.” [@k, 3] as he puts it. ${innerCopy.marker}`,
      // Guillemets
      `«I will forget it.» ${innerCopy.marker}`,
      // Quote wrapped over two lines
      `“He said “know thyself” to me,\nand I will forget it.” ${innerCopy.marker}`,
      // Quote deleted, only marker left
      `${innerCopy.marker}`,
    ];

    for (const md of tamperCases) {
      const res = await verifyQuotations(archiveDir, { markdown: md });
      assert.equal(res.ok, false, `Tampered case must fail verification: ${md}`);
      assert.equal(res.changed, 1, `Tampered case must be reported changed: ${md}`);
    }

    // Verse blockquote tamper cases
    const verseCopy = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:4',
      sourceId: 'k',
      page: '3',
      style: 'block',
    });
    const okVerse = await verifyQuotations(archiveDir, { markdown: verseCopy.markdown });
    assert.equal(okVerse.ok, true);

    // Where it is from, in your own words below it or after it, changes nothing in the quotation
    const verse = verseCopy.markdown.replace(verseCopy.marker, '').trimEnd(), m = verseCopy.marker, plain = verse.replace(/\s*\[@[^\]]*\]$/, '');
    for (const md of [
      `${verse}\n> — Plato, Phaedrus\n${m}`,
      `${verse}\n>\n> -- Plato [@k, 3]\n${m}`,
      `${plain}\n> – Plato ${m}`,
      `${plain} (Phaedrus, 3)\n${m}`,
      `${plain} (Phaedrus, 3). ${m}`,
      `${plain}\n> (Phaedrus, 3)\n> — Plato\n${m}`,
      `${plain}\n> — Plato\n>\n> (Phaedrus, 3)\n${m}`,
    ]) {
      const res = await verifyQuotations(archiveDir, { markdown: md });
      assert.deepEqual([res.ok, res.changed], [true, 0], `With its source: ${md}`);
      const other = md.replace(/^> (\S+)/, '> Never');
      assert.equal((await verifyQuotations(archiveDir, { markdown: other })).changed, 1, `Changed, with its source: ${other}`);
    }
    // Words of yours that are no such line are told
    for (const md of [`${plain}\n> and so it was\n${m}`, `${plain}\n> — Plato\n> and so it was\n${m}`]) {
      assert.equal((await verifyQuotations(archiveDir, { markdown: md })).changed, 1, `Words added: ${md}`);
    }

    // Blank line between blockquote and marker must fail
    const withGap = `> FAKE line of verse\n> second line of verse\n\n${verseCopy.marker}`;
    const resGap = await verifyQuotations(archiveDir, { markdown: withGap });
    assert.equal(resGap.ok, false);
    assert.equal(resGap.changed, 1);

    // Inline marker on last line of multi-line blockquote must check ALL lines
    const inlineEnd = `> FAKE line of verse\n> second line of verse ${verseCopy.marker}`;
    const resInlineEnd = await verifyQuotations(archiveDir, { markdown: inlineEnd });
    assert.equal(resInlineEnd.ok, false);
    assert.equal(resInlineEnd.changed, 1);

    // Dialogue block with unclosed inner “: untouched passes, tampered before “ fails, substring fails
    const openDialogue = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:5',
      sourceId: 'k',
      page: '5',
    });
    assert.equal((await verifyQuotations(archiveDir, { markdown: openDialogue.markdown })).ok, true);
    const tamperedDialogue = openDialogue.markdown.replace('never', 'gladly');
    const resTamperedDialogue = await verifyQuotations(archiveDir, { markdown: tamperedDialogue });
    assert.equal(resTamperedDialogue.ok, false);
    assert.equal(resTamperedDialogue.changed, 1);

    // Dialogue block with unmatched inner ”: untouched passes, tampered fails
    const closeDialogue = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:6',
      sourceId: 'k',
      page: '6',
    });
    assert.equal((await verifyQuotations(archiveDir, { markdown: closeDialogue.markdown })).ok, true);
    assert.equal((await verifyQuotations(archiveDir, { markdown: closeDialogue.markdown.replace('never', 'always') })).ok, false);

    // Trailing prose containing its own quoted phrase from the block cannot fool verification
    const trailingPhrase = `“I will forget it.” He called it “to me”. ${innerCopy.marker}`;
    const resTrailing = await verifyQuotations(archiveDir, { markdown: trailingPhrase });
    assert.equal(resTrailing.ok, false);
    assert.equal(resTrailing.changed, 1);

    // Issue #37: inline quotation pasted inside a '>' blockquote verifies exact when untouched and changed when tampered
    const inlineInBq = `> ${innerCopy.markdown}`;
    assert.equal((await verifyQuotations(archiveDir, { markdown: inlineInBq })).ok, true);
    assert.equal((await verifyQuotations(archiveDir, { markdown: inlineInBq.replace('will not forget', 'will forget') })).ok, false);
  });
});

await check('Quotations refuse invented text, refuse out-of-range offsets, survive corrupt quotation files, and verify manuscripts missing chapter.file', async () => {
  await withTempDir(async (archiveDir) => {
    await seedOneBook(archiveDir);

    // Invented quotation text is refused
    await assert.rejects(
      () => copyQuotationFromReader(archiveDir, {
        workId: 'w-phaedrus',
        textId: 't-phaedrus-1',
        blockId: 't-phaedrus-1:1',
        quote: 'Plato endorses whatever I like.',
      }),
      (e) => e.statusCode === 400
    );

    // Out-of-range offsets are refused even when no quote text is passed
    await assert.rejects(
      () => copyQuotationFromReader(archiveDir, {
        workId: 'w-phaedrus',
        textId: 't-phaedrus-1',
        blockId: 't-phaedrus-1:1',
        start: 0,
        end: 99999,
      }),
      (e) => e.statusCode === 400
    );

    const validCopy = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:1',
      start: 0,
      end: 30,
      page: '275a',
    });

    // Corrupt file in scholar/quotations/ must not crash listQuotations or verifyQuotations
    await fs.writeFile(path.join(archiveDir, 'scholar', 'quotations', 'q-999.json'), '{', 'utf8');
    const listed = await listQuotations(archiveDir);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, validCopy.quotation.id);

    // Manuscript whose manuscript.json omits `file` on chapters is still scanned via <nn>-*.md
    const msDir = path.join(archiveDir, 'manuscripts', 'ms-essay');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({ id: 'ms-essay', title: 'Essay', chapters: [{ id: 'ms-essay/01', n: 1, title: 'One' }] }, null, 2),
      'utf8'
    );
    await fs.writeFile(
      path.join(msDir, '01-one.md'),
      validCopy.markdown.replace('discovery', 'invention'),
      'utf8'
    );

    const verifyMs = await verifyQuotations(archiveDir, { manuscriptId: 'ms-essay', includeRecords: false });
    assert.equal(verifyMs.ok, false);
    assert.equal(verifyMs.total, 1);
    assert.equal(verifyMs.changed, 1);

    const verifyAll = await verifyQuotations(archiveDir, { includeRecords: true });
    assert.ok(verifyAll.warnings.some((w) => w.includes('q-999.json')), 'Corrupt quotation file should be reported in warnings');
  });
});

await check('Research projects and notes persist in plain files, preserve hand-written front matter, and never reuse trashed IDs', async () => {
  await withTempDir(async (archiveDir) => {
    assert.deepEqual(await listProjects(archiveDir), []);

    const proj = await createProject(archiveDir, {
      title: 'Memory and Writing',
      description: 'Notes for the Phaedrus essay.',
      manuscriptId: 'ms-doubtful',
    });
    assert.equal(proj.id, 'proj-memory-and-writing');

    // Concurrent creates don't overwrite
    const [q1, c1, e1] = await Promise.all([
      createResearchNote(archiveDir, proj.id, {
        kind: 'question',
        title: 'Does Plato condemn all writing?',
        tags: ['Plato', 'memory'],
        body: 'Check whether 276a leaves room for living speech written in the soul.',
      }),
      createResearchNote(archiveDir, proj.id, {
        kind: 'claim',
        title: 'Writing is a reminder, not a replacement for memory',
        tags: ['memory'],
        body: 'Theuth calls writing a *pharmakon* of memory; Thamus corrects him.',
      }),
      createResearchNote(archiveDir, proj.id, {
        kind: 'evidence',
        title: 'Thamus rejects Theuth’s gift',
        tags: ['Écriture', 'memory'],
        links: [
          {
            ref: 't-phaedrus-1:1',
            workId: 'w-phaedrus',
            textId: 't-phaedrus-1',
            blockId: 't-phaedrus-1:1',
            page: '275a',
            start: 0,
            end: 49,
            quote: 'This discovery of yours will create forgetfulness',
            relation: 'supports',
          },
        ],
        body: 'Direct passage showing the distinction between *hypomnesis* and *mneme*.',
      }),
    ]);

    assert.equal(new Set([q1.id, c1.id, e1.id]).size, 3);

    // Hand-written front matter with custom keys, block scalars, flow arrays, numeric titles, and capitalized kind is preserved verbatim on update
    const handNotePath = path.join(archiveDir, 'scholar', 'projects', proj.id, 'notes', 'rn-050.md');
    await fs.writeFile(
      handNotePath,
      [
        '---',
        'id: rn-050',
        'kind: Claim',
        'title: 1984',
        'author: me',
        'summary: |',
        '  My own long',
        '  summary.',
        'tags: [orwell, memory]',
        'see also:',
        '  - a book',
        '---',
        '',
        'body',
        '',
      ].join('\n'),
      'utf8'
    );

    const updatedHand = await updateResearchNote(archiveDir, proj.id, 'rn-050', { status: 'done' });
    assert.equal(updatedHand.kind, 'claim');
    assert.equal(updatedHand.title, '1984');
    assert.equal(updatedHand.status, 'done');
    assert.deepEqual(updatedHand.tags, ['orwell', 'memory']);
    assert.equal(updatedHand.body, 'body\n');

    const handRawAfter = await fs.readFile(handNotePath, 'utf8');
    assert.ok(handRawAfter.includes('author: me'), 'Custom scalar key must be preserved');
    assert.ok(handRawAfter.includes('summary: |\n  My own long\n  summary.'), 'Custom block scalar must be preserved');
    assert.ok(handRawAfter.includes('see also:\n  - a book'), 'Custom key with space must be preserved');

    // Surgical update leaves untouched YAML styles byte-for-byte intact (4-space/0-space lists, multi-line flow, block title, custom kind, inline comments)
    const handNote2Path = path.join(archiveDir, 'scholar', 'projects', proj.id, 'notes', 'rn-051.md');
    const handNote2Raw = [
      '---',
      'id: rn-051',
      'kind: hypothesis',
      'status: open',
      '  # indented comment directly under status',
      '# comment right after status',
      '',
      'référence: Plato 275a',
      '"see: also": Phaedrus',
      'updated: 2026-01-01T00:00:00Z',
      '# comment right after updated',
      'title: |',
      '  First line of title',
      '  Second line # my reminder',
      'tags:',
      '- orwell',
      '    - memory',
      'flow_tags: [a,',
      '  b]',
      '---',
      '',
      'Untouched body.',
      '',
    ].join('\n');
    await fs.writeFile(handNote2Path, handNote2Raw, 'utf8');
    await updateResearchNote(archiveDir, proj.id, 'rn-051', { status: 'done' });
    const hand2After = await fs.readFile(handNote2Path, 'utf8');
    assert.ok(hand2After.includes('kind: hypothesis'), 'Custom kind must stay untouched');
    assert.ok(hand2After.includes('  # indented comment directly under status'), 'Indented comment under patched status must stay untouched');
    assert.ok(hand2After.includes('# comment right after status'), 'Comment after patched status must stay untouched');
    assert.ok(hand2After.includes('référence: Plato 275a'), 'Non-ASCII key after patched status must stay untouched');
    assert.ok(hand2After.includes('"see: also": Phaedrus'), 'Quoted key after patched status must stay untouched');
    assert.ok(hand2After.includes('# comment right after updated'), 'Comment after updated must stay untouched');
    assert.ok(hand2After.includes('title: |\n  First line of title\n  Second line # my reminder'), 'Multi-line block title and comment must stay untouched');
    assert.ok(hand2After.includes('tags:\n- orwell\n    - memory'), 'Unindented and 4-space list items must stay untouched');
    assert.ok(hand2After.includes('flow_tags: [a,\n  b]'), 'Multi-line flow array must stay untouched');
    assert.ok(hand2After.includes('status: done'), 'Patched status must be written');
    assert.ok(hand2After.endsWith('\n\nUntouched body.\n'), 'Untouched body must remain verbatim');

    // Link evidence to claim and verify readable plain Markdown file on disk
    const updatedEvidence = await updateResearchNote(archiveDir, proj.id, e1.id, {
      parentId: c1.id,
      relatedIds: [q1.id],
    });
    assert.equal(updatedEvidence.parentId, c1.id);
    assert.deepEqual(updatedEvidence.relatedIds, [q1.id]);

    const rawMd = await fs.readFile(
      path.join(archiveDir, 'scholar', 'projects', proj.id, 'notes', `${e1.id}.md`),
      'utf8'
    );
    assert.ok(rawMd.startsWith('---\n'));
    assert.ok(rawMd.includes('This discovery of yours will create forgetfulness'));
    assert.ok(rawMd.includes('Direct passage showing the distinction between *hypomnesis* and *mneme*.'));

    // Round-trip read & filtering (kind, accent-folded search, tag, parentId)
    const reloaded = await getResearchNote(archiveDir, proj.id, e1.id);
    assert.equal(reloaded.body, updatedEvidence.body);
    assert.equal(reloaded.links.length, 1);
    assert.equal(reloaded.links[0].page, '275a');
    assert.equal(reloaded.links[0].relation, 'supports');

    const bySearch = await listResearchNotes(archiveDir, proj.id, { q: 'ecriture' });
    assert.equal(bySearch.length, 1);
    assert.equal(bySearch[0].id, e1.id);

    const byKind = await listResearchNotes(archiveDir, proj.id, { kind: 'question' });
    assert.equal(byKind.length, 1);

    const pInfo = await getProject(archiveDir, proj.id);
    assert.equal(pInfo.noteCount, 5);
    assert.deepEqual(pInfo.counts, { question: 1, claim: 2, evidence: 1 });

    // Deleting the highest-numbered note never allows its ID to be reused
    const delHand = await deleteResearchNote(archiveDir, proj.id, 'rn-051');
    assert.ok(delHand.trashedTo.startsWith('trash/scholar/notes/'));
    assert.equal(await getResearchNote(archiveDir, proj.id, 'rn-051'), null);

    const nextNote = await createResearchNote(archiveDir, proj.id, {
      kind: 'question',
      title: 'Fresh note after deletion',
    });
    assert.match(nextNote.id, /^rn-\d{16}$/, 'Deleted research note ID must never be reused');

    // Update project & trash project (never permanent delete)
    const pUpd = await updateProject(archiveDir, proj.id, { title: 'Memory & Writing' });
    assert.equal(pUpd.title, 'Memory & Writing');

    const delProj = await deleteProject(archiveDir, proj.id);
    assert.ok(delProj.trashedTo.startsWith('trash/scholar/projects/'));
    assert.equal(await getProject(archiveDir, proj.id), null);

    // Issue #37: re-creating a project with the exact same title after trashing never reuses the old project id,
    // while an explicit caller-supplied id matching a trashed project is allowed (and active duplicates still 409).
    const recreatedProj = await createProject(archiveDir, { title: 'Memory and Writing' });
    assert.notEqual(recreatedProj.id, proj.id, 'Trashed project ID must never be reused automatically');

    const explicitProj = await createProject(archiveDir, { id: proj.id, title: 'Memory and Writing (Restored ID)' });
    assert.equal(explicitProj.id, proj.id, 'Explicit ID matching only a trashed project should succeed');
    await assert.rejects(
      () => createProject(archiveDir, { id: proj.id, title: 'Active Duplicate' }),
      (e) => e && e.statusCode === 409
    );
  });
});

await check('A question goes to another project with all that stands under it, and back again, byte for byte', async () => {
  await withTempDir(async (dir) => {
    const from = await createProject(dir, { title: 'Research' }), to = await createProject(dir, { title: 'The Paper', manuscriptId: 'ms-paper' }), at = (p, ...rest) => path.join(dir, 'scholar', 'projects', p.id, ...rest);
    const note = (p, input) => createResearchNote(dir, p.id, input), read = async (p) => Object.fromEntries(await Promise.all((await fs.readdir(at(p, 'notes'))).sort().map(async (n) => [n, await fs.readFile(at(p, 'notes', n), 'utf8')])));
    const q = await note(from, { id: 'rn-001', kind: 'question', title: 'Does writing weaken memory?' }), c = await note(from, { id: 'rn-002', kind: 'claim', title: 'It does.', parentId: q.id }), other = await note(from, { kind: 'question', title: 'Another?' });
    const e = await note(from, { kind: 'evidence', title: 'They forget.', parentId: c.id, relatedIds: [q.id], links: [{ ref: c.id, relation: 'supports', workId: 'w-phaedrus', quote: 'they forget' }], body: 'Mine.' });
    await fs.writeFile(at(from, 'notes', 'rn-001.md'), (await fs.readFile(at(from, 'notes', 'rn-001.md'), 'utf8')).replace('kind: question', '# by hand\nmood: doubtful\nkind: question')); const before = await read(from);
    await note(to, { id: 'rn-002', kind: 'question', title: 'There already.' }); await fs.writeFile(at(from, 'project.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(at(from, 'project.json'), 'utf8')), tableChecks: [{ rowKey: 'w-x', questionId: q.id, agent: 'claude' }, { rowKey: 'w-x', questionId: other.id, agent: 'claude' }] }));

    const went = await moveResearchQuestion(dir, from.id, q.id, to.id); assert.deepEqual([went.id, went.moved], ['rn-001', 3]);
    assert.deepEqual((await listResearchNotes(dir, from.id)).map((n) => n.title), ['Another?']);
    const there = await listResearchNotes(dir, to.id), by = (title) => there.find((n) => n.title === title), claim = by('It does.'), found = by('They forget.');
    assert.equal(there.length, 4); assert.equal(by('There already.').id, 'rn-002', 'what was there keeps its number'); assert.notEqual(claim.id, 'rn-002');
    assert.deepEqual([claim.parentId, found.parentId, found.links[0].ref, found.relatedIds, found.id, found.body.trim()], ['rn-001', claim.id, claim.id, ['rn-001'], e.id, 'Mine.']); assert.ok(there.every((n) => n.projectId === to.id));
    assert.match((await read(to))['rn-001.md'], /# by hand\nmood: doubtful/); const checks = async (p) => JSON.parse(await fs.readFile(at(p, 'project.json'), 'utf8')).tableChecks.map((x) => x.questionId); assert.deepEqual([await checks(from), await checks(to)], [[other.id], ['rn-001']]);

    await moveResearchQuestion(dir, to.id, 'rn-001', from.id); const after = await read(from), same = (x) => x.replaceAll(claim.id, 'rn-002'); assert.deepEqual(Object.values(after).map(same).sort(), Object.values(before).sort(), 'as it was'); assert.equal((await listResearchNotes(dir, to.id)).length, 1);
    await assert.rejects(() => moveResearchQuestion(dir, from.id, claim.id, to.id), (x) => x.statusCode === 400); await assert.rejects(() => moveResearchQuestion(dir, from.id, 'rn-001', 'nowhere'), (x) => x.statusCode === 404); await assert.rejects(() => moveResearchQuestion(dir, from.id, 'rn-001', from.id), (x) => x.statusCode === 400);

    // A book you had added goes along with what an agent did not find in it, and no line is made up.
    await fs.writeFile(at(from, 'project.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(at(from, 'project.json'), 'utf8')), tableSources: ['w-x', 'w-y'] })); await fs.writeFile(at(from, 'notes', 'rn-7.md'), '---\nid: rn-7\nkind: claim\ntitle: By hand\nparentId: rn-001\n---\n');
    await moveResearchQuestion(dir, from.id, 'rn-001', to.id); assert.deepEqual(JSON.parse(await fs.readFile(at(to, 'project.json'), 'utf8')).tableSources, ['w-x']); assert.equal((await read(to))['rn-7.md'], `---\nid: rn-7\nkind: claim\ntitle: By hand\nparentId: rn-001\nprojectId: ${to.id}\n---\n`); await moveResearchQuestion(dir, to.id, 'rn-001', from.id);

    // A file that cannot go: those that went come back.
    const whole = await read(from); await fs.mkdir(at(to, 'notes', `${e.id}.md`)); await assert.rejects(() => moveResearchQuestion(dir, from.id, 'rn-001', to.id)); assert.deepEqual(await read(from), whole); assert.equal((await listResearchNotes(dir, to.id)).length, 1);
  });
});

await check('A quotation, a title and a tag that hold a line separator (U+2028, U+2029) are kept whole, also when the note is saved again', async () => {
  await withTempDir(async (dir) => {
    const project = await createProject(dir, { title: 'Lines' }), quote = 'The lorries came down\u2028before light.\u2029Nobody spoke.', title = 'Two lines\u2028of a title', tags = ['a\u2028b'];
    const note = await createResearchNote(dir, project.id, { kind: 'evidence', title, tags, links: [{ quote, workId: 'w-x', textId: 't-x-1' }, { workId: 'w-y', quote }] });
    const same = (n) => assert.deepEqual([n.title, n.tags, n.links.map((l) => [l.workId, l.quote])], [title, tags, [['w-x', quote], ['w-y', quote]]]);
    same(note);
    same((await listResearchNotes(dir, project.id))[0]);
    same(await updateResearchNote(dir, project.id, note.id, { body: 'Written later.' }));
    const [file] = await fs.readdir(path.join(dir, 'scholar', 'projects', project.id, 'notes'));
    const text = await fs.readFile(path.join(dir, 'scholar', 'projects', project.id, 'notes', file), 'utf8');
    assert.equal(text.match(/^title:/gm).length, 1);
    same((await listResearchNotes(dir, project.id))[0]);
  });
});

await check('DOI and ISBN lookup validates offline, refuses without confirm: true, discloses service, and cleans Crossref HTML/null dates', async () => {
  assert.equal(normalizeDoi('https://doi.org/10.1016/j.jhg.2019.01.004'), '10.1016/j.jhg.2019.01.004');
  assert.equal(normalizeIsbn('978-0-521-84776-6'), '9780521847766');
  assert.equal(normalizeIsbn('0-306-40615-2'), '0306406152');
  assert.throws(() => normalizeIsbn('978-0-521-84776-0'), (e) => e.statusCode === 400);
  assert.throws(() => normalizeDoi('not-a-doi'), (e) => e.statusCode === 400);

  const doiInfo = describeLookup({ doi: '10.1016/j.jhg.2019.01.004' });
  assert.equal(doiInfo.service.name, 'Crossref');
  assert.equal(doiInfo.service.host, 'api.crossref.org');

  const isbnInfo = describeLookup({ isbn: '978-0-521-84776-6' });
  assert.equal(isbnInfo.service.name, 'Open Library');
  assert.equal(isbnInfo.service.host, 'openlibrary.org');

  let networkCalled = false;
  const spyFetch = async () => { networkCalled = true; throw new Error('Should not be called'); };
  await assert.rejects(
    () => lookupSource({ doi: '10.1016/j.jhg.2019.01.004', confirm: false, fetchImpl: spyFetch }),
    (e) => e.statusCode === 400 && e.message.includes('Crossref')
  );
  assert.equal(networkCalled, false);

  // Confirmed DOI lookup maps Crossref JSON -> CSL-JSON, strips HTML/entities, and falls back past [[null]] dates
  const doiRes = await lookupSource({
    doi: '10.1016/j.jhg.2019.01.004',
    confirm: true,
    fetchImpl: async (url) => {
      assert.equal(url, doiInfo.service.url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          message: {
            type: 'journal-article',
            title: ['<i>Phantom</i> Reefs &amp; Shoals'],
            subtitle: ['A Hydrographic History'],
            author: [{ given: 'Tobias', family: 'Reuss' }],
            'container-title': ['Journal of Arts &amp; Letters'],
            volume: '48',
            issue: '2',
            page: '112-134',
            publisher: 'Elsevier &amp; Co.',
            issued: { 'date-parts': [[null]] },
            created: { 'date-parts': [[2019, 6, 1]] },
            DOI: '10.1016/j.jhg.2019.01.004',
            ISSN: ['0305-7488'],
            abstract: '<jats:p>A study of <i>existence doubtful</i> islands.</jats:p>',
          },
        }),
      };
    },
  });
  assert.equal(doiRes.service.name, 'Crossref');
  assert.equal(doiRes.source.type, 'article-journal');
  assert.equal(doiRes.source.title, 'Phantom Reefs & Shoals: A Hydrographic History');
  assert.equal(doiRes.source['container-title'], 'Journal of Arts & Letters');
  assert.equal(doiRes.source.publisher, 'Elsevier & Co.');
  assert.deepEqual(doiRes.source.issued, { 'date-parts': [[2019, 6, 1]] });
  assert.equal(doiRes.source.page, '112–134');
  assert.equal(doiRes.source.abstract, 'A study of existence doubtful islands.');

  // Confirmed ISBN lookup maps Open Library JSON -> CSL-JSON
  const isbnRes = await lookupSource({
    isbn: '978-0-521-84776-6',
    confirm: true,
    fetchImpl: async (url) => {
      assert.equal(url, isbnInfo.service.url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          'ISBN:9780521847766': {
            title: 'Phaedrus',
            authors: [{ name: 'Plato' }],
            publishers: [{ name: 'Cambridge University Press' }],
            publish_places: [{ name: 'Cambridge' }],
            publish_date: '2011',
            number_of_pages: 272,
            url: 'https://openlibrary.org/books/OL123M',
            subjects: [{ name: 'Rhetoric' }, { name: 'Memory' }],
          },
        }),
      };
    },
  });
  assert.equal(isbnRes.service.name, 'Open Library');
  assert.equal(isbnRes.source.type, 'book');
  assert.equal(isbnRes.source.publisher, 'Cambridge University Press');
  assert.equal(isbnRes.source['publisher-place'], 'Cambridge');
  assert.deepEqual(isbnRes.source.issued, { 'date-parts': [[2011]] });
  assert.equal(isbnRes.source.keyword, 'Rhetoric, Memory');

  // 404 from upstream returns clean 404
  await assert.rejects(
    () => lookupSource({
      doi: '10.1016/does-not-exist',
      confirm: true,
      fetchImpl: async () => ({ ok: false, status: 404 }),
    }),
    (e) => e.statusCode === 404 && e.message.includes('Crossref')
  );
});

if (failed > 0) {
  console.log(`scholar-research: ${failed} failed`);
  process.exit(1);
}
console.log('scholar-research: all passed');
