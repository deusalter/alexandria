import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  parseCitations,
  renderManuscriptCitations,
  renderManuscriptCitationsForArchive,
} from '../server/scholar/citations.mjs';
import {
  deleteCustomStyle,
  listStyles,
  saveCustomStyle,
} from '../server/scholar/styles.mjs';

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-scholar-cite-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const SAMPLE_SOURCES = [
  {
    id: 'plato-phaedrus',
    type: 'book',
    title: 'Phaedrus',
    author: [{ family: 'Plato' }],
    translator: [{ family: 'Jowett', given: 'Benjamin' }],
    publisher: 'Cambridge University Press',
    'publisher-place': 'Cambridge',
    issued: { 'date-parts': [[2011]] },
    'original-date': { 'date-parts': [[-370]] },
  },
  {
    id: 'melville-moby-dick',
    type: 'book',
    title: 'Moby-Dick; or, The Whale',
    'title-short': 'Moby-Dick',
    author: [{ family: 'Melville', given: 'Herman' }],
    publisher: 'Harper & Brothers',
    'publisher-place': 'New York',
    issued: { 'date-parts': [[1851]] },
  },
  {
    id: 'yates-memory',
    type: 'article-journal',
    title: 'The Art of Memory in Renaissance Cartography',
    'title-short': 'Art of Memory',
    author: [
      { family: 'Yates', given: 'Frances A.' },
      { family: 'Okafor', given: 'Anselm' },
      { family: 'Reuss', given: 'Tobias' },
    ],
    'container-title': 'Journal of the Warburg Institute',
    volume: '29',
    issue: '2',
    page: '101–125',
    issued: { 'date-parts': [[1966]] },
    DOI: '10.2307/750712',
  },
  {
    id: 'yates-1966-second',
    type: 'article-journal',
    title: 'Theatre of the World',
    author: [
      { family: 'Yates', given: 'Frances A.' },
      { family: 'Okafor', given: 'Anselm' },
      { family: 'Reuss', given: 'Tobias' },
    ],
    'container-title': 'Journal of the Warburg Institute',
    volume: '29',
    issue: '4',
    page: '200–220',
    issued: { 'date-parts': [[1966]] },
  },
];

await check('Citation parser preserves exact UTF-16 offsets (including CRLF, emoji) and skips code, comments, links, emails, agent handles', async () => {
  const md = [
    'Opening 🌟 line with [@plato-phaedrus, 274b].',
    'Skip `[@melville-moby-dick, 42]` and <!-- [@plato-phaedrus, 275a] --> and <!-- note to self -->.',
    'Skip agent @claude and @codex and email writer@example.com and link [@plato-phaedrus](https://example.org).',
    '```md',
    '[@melville-moby-dick, ch. 42]',
    '```',
    'Cluster [see @plato-phaedrus, 274b, for Theuth; cf. @melville-moby-dick, ch. 42] and narrative @plato-phaedrus [275a].',
    'Suppress author [-@melville-moby-dick, p. 189] and missing [@unknown-book, 12].',
  ].join('\r\n');

  const knownKeys = new Set(SAMPLE_SOURCES.map((s) => s.id));
  const cites = parseCitations(md, { knownKeys });
  assert.equal(cites.length, 5);

  for (const c of cites) {
    assert.equal(md.slice(c.start, c.end), c.raw, `Offset mismatch for ${c.raw}`);
  }

  assert.equal(cites[0].raw, '[@plato-phaedrus, 274b]');
  assert.equal(cites[0].items[0].locator, '274b');
  assert.equal(cites[0].items[0].label, 'page');

  assert.equal(cites[1].items.length, 2);
  assert.equal(cites[1].items[0].prefix, 'see');
  assert.equal(cites[1].items[0].suffix, 'for Theuth');
  assert.equal(cites[1].items[1].prefix, 'cf.');
  assert.equal(cites[1].items[1].label, 'chapter');
  assert.equal(cites[1].items[1].locator, '42');

  assert.equal(cites[2].inText, true);
  assert.equal(cites[2].raw, '@plato-phaedrus [275a]');
  assert.equal(cites[2].items[0].locator, '275a');

  assert.equal(cites[3].items[0].suppressAuthor, true);
  assert.equal(cites[3].items[0].locator, '189');

  assert.equal(cites[4].items[0].key, 'unknown-book');
});

await check('Chicago notes & bibliography renders first note, ibid, subsequent short note, structured runs, and sorted bibliography', async () => {
  const md = [
    'Writing weakens memory [@plato-phaedrus, 274b].',
    'Socrates repeats the point [@plato-phaedrus, 275a].',
    'Meanwhile Melville describes whiteness [@melville-moby-dick, ch. 42].',
    'Returning to the dialogue [@plato-phaedrus, 276a].',
    'And memory arts [@yates-memory, p. 112].',
  ].join('\n\n');

  const res = await renderManuscriptCitations(md, {
    sources: SAMPLE_SOURCES,
    styleId: 'chicago-note-bibliography',
  });

  assert.equal(res.style.isNoteStyle, true);
  assert.equal(res.notes.length, 5);
  assert.equal(res.citations[0].label, '1');
  assert.equal(res.citations[0].noteNumber, 1);

  // First note: full citation with italicized title
  assert.ok(res.notes[0].text.includes('Plato, Phaedrus'));
  assert.ok(res.notes[0].text.includes('trans. Benjamin Jowett'));
  assert.ok(res.notes[0].text.includes('Cambridge: Cambridge University Press, 2011'));
  assert.ok(res.notes[0].text.includes('274b'));
  assert.ok(res.notes[0].runs.some((r) => r.italic && r.text === 'Phaedrus'));
  assert.ok(res.notes[0].html.includes('<i>Phaedrus</i>'));

  // Second note: Ibid., 275a.
  assert.equal(res.notes[1].text, 'Ibid., 275a.');

  // Third note: Melville first citation
  assert.ok(res.notes[2].text.includes('Herman Melville, Moby-Dick; or, The Whale'));
  assert.ok(res.notes[2].text.includes('ch. 42'));

  // Fourth note: Plato subsequent short note
  assert.equal(res.notes[3].text, 'Plato, Phaedrus, 276a.');

  // Fifth note: journal article with quoted title and italicized journal
  assert.ok(res.notes[4].text.includes('“The Art of Memory in Renaissance Cartography,”'));
  assert.ok(res.notes[4].runs.some((r) => r.italic && r.text === 'Journal of the Warburg Institute'));

  // Bibliography sorted alphabetically: Melville, Plato, Yates
  assert.equal(res.bibliography.length, 3);
  assert.equal(res.bibliography[0].id, 'melville-moby-dick');
  assert.equal(res.bibliography[1].id, 'plato-phaedrus');
  assert.equal(res.bibliography[2].id, 'yates-memory');
  assert.ok(res.bibliography[0].text.startsWith('Melville, Herman.'));
});

await check('Chicago author-date, MLA, and APA render live citations and bibliographies accurately', async () => {
  const md = 'Memory [@plato-phaedrus, 274b] and charts [@yates-memory, p. 112] and theatre [@yates-1966-second, p. 205].';

  const chicagoAD = await renderManuscriptCitations(md, {
    sources: SAMPLE_SOURCES,
    styleId: 'chicago-author-date',
  });
  assert.equal(chicagoAD.style.isNoteStyle, false);
  assert.equal(chicagoAD.notes.length, 0);
  assert.equal(chicagoAD.citations[0].text, '(Plato 2011, 274b)');
  assert.equal(chicagoAD.citations[0].label, '(Plato 2011, 274b)');
  // Disambiguation year suffixes a / b for same authors + 1966
  assert.ok(chicagoAD.citations[1].text.includes('1966a'));
  assert.ok(chicagoAD.citations[2].text.includes('1966b'));

  const mla = await renderManuscriptCitations(md, {
    sources: SAMPLE_SOURCES,
    styleId: 'mla',
  });
  assert.equal(mla.citations[0].text, '(Plato 274b)');
  assert.equal(mla.citations[1].text, '(Yates et al. 112)');
  assert.ok(mla.bibliography.some((b) => b.id === 'yates-memory' && b.text.includes('vol. 29')));

  const apa = await renderManuscriptCitations(md, {
    sources: SAMPLE_SOURCES,
    styleId: 'apa',
  });
  assert.equal(apa.citations[0].text, '(Plato, 2011, p. 274b)');
  assert.equal(apa.citations[1].text, '(Yates et al., 1966a, p. 112)');
  assert.ok(apa.bibliography.some((b) => b.id === 'yates-memory' && b.text.includes('https://doi.org/10.2307/750712')));
});

await check('Custom user-added CSL style loads, renders, lists, and moves to trash on delete', async () => {
  await withTempDir(async (archiveDir) => {
    const customCsl = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" default-locale="en-US">
  <info>
    <title>Custom Bracket Number Style</title>
    <id>custom-brackets</id>
  </info>
  <citation>
    <layout prefix="[" suffix="]" delimiter=", ">
      <text variable="citation-number"/>
    </layout>
  </citation>
  <bibliography>
    <layout suffix=".">
      <group delimiter=" ">
        <text variable="citation-number" prefix="[" suffix="]"/>
        <text variable="title" font-style="italic"/>
      </group>
    </layout>
  </bibliography>
</style>`;

    const saved = await saveCustomStyle(archiveDir, { id: 'custom-brackets', xml: customCsl });
    assert.equal(saved.id, 'custom-brackets');
    assert.equal(saved.builtin, false);

    const allStyles = await listStyles(archiveDir);
    assert.equal(allStyles.length, 5);
    assert.ok(allStyles.some((s) => s.id === 'custom-brackets'));

    const res = await renderManuscriptCitations('See [@plato-phaedrus] and [@melville-moby-dick].', {
      sources: SAMPLE_SOURCES,
      styleId: 'custom-brackets',
      archiveDir,
    });
    assert.equal(res.citations[0].text, '[1]');
    assert.equal(res.citations[1].text, '[2]');
    assert.equal(res.bibliography[0].text, '[1] Phaedrus.');

    // Cannot delete built-in style
    await assert.rejects(() => deleteCustomStyle(archiveDir, 'apa'), (e) => e.statusCode === 400);

    // Deleting custom style moves to trash
    const del = await deleteCustomStyle(archiveDir, 'custom-brackets');
    assert.equal(del.ok, true);
    assert.ok(del.trashedTo.startsWith('trash/scholar/styles/'));
  });
});

await check('Continuous note numbering works via explicit firstNote and via manuscriptId + chapterId', async () => {
  await withTempDir(async (archiveDir) => {
    await fs.mkdir(path.join(archiveDir, 'scholar', 'sources'), { recursive: true });
    for (const s of SAMPLE_SOURCES) {
      await fs.writeFile(
        path.join(archiveDir, 'scholar', 'sources', `${s.id}.json`),
        JSON.stringify(s, null, 2),
        'utf8'
      );
    }

    const msDir = path.join(archiveDir, 'manuscripts', 'ms-essay');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-essay',
        title: 'Test Essay',
        chapters: [
          { id: 'ms-essay/01', n: 1, title: 'One', file: '01-one.md' },
          { id: 'ms-essay/02', n: 2, title: 'Two', file: '02-two.md' },
        ],
      }),
      'utf8'
    );
    await fs.writeFile(
      path.join(msDir, '01-one.md'),
      'First [@plato-phaedrus, 274b] and second [@melville-moby-dick, 42].\n',
      'utf8'
    );
    const ch2Md = 'Third [@yates-memory, p. 112] and fourth [@plato-phaedrus, 276a].\n';
    await fs.writeFile(path.join(msDir, '02-two.md'), ch2Md, 'utf8');

    const autoRes = await renderManuscriptCitationsForArchive(archiveDir, {
      markdown: ch2Md,
      styleId: 'chicago-note-bibliography',
      manuscriptId: 'ms-essay',
      chapterId: 'ms-essay/02',
    });
    assert.equal(autoRes.firstNote, 3);
    assert.equal(autoRes.notes[0].number, 3);
    assert.equal(autoRes.notes[1].number, 4);
    assert.equal(autoRes.nextNote, 5);

    const explicitRes = await renderManuscriptCitationsForArchive(archiveDir, {
      markdown: ch2Md,
      styleId: 'chicago-note-bibliography',
      firstNote: 10,
    });
    assert.equal(explicitRes.notes[0].number, 10);
    assert.equal(explicitRes.notes[1].number, 11);
  });
});

await check('Performance: 10,000 words with 100 citations renders in under 50 ms', async () => {
  const paragraph = 'The surveyor measured the headland twice before entering the reef in the register, noting how the chart leaves blank what cannot be verified. ';
  const parts = [];
  const keys = ['plato-phaedrus', 'melville-moby-dick', 'yates-memory', 'yates-1966-second'];
  for (let i = 0; i < 100; i++) {
    // ~100 words per section -> ~10,000 words total, 100 citations
    parts.push(paragraph.repeat(4) + `[@${keys[i % keys.length]}, p. ${i + 1}].`);
  }
  const bigMarkdown = parts.join('\n\n');
  assert.ok(bigMarkdown.split(/\s+/).length >= 9500);

  // Warm style XML load once, then measure live render pass
  await renderManuscriptCitations('Warmup [@plato-phaedrus, 1].', {
    sources: SAMPLE_SOURCES,
    styleId: 'chicago-note-bibliography',
  });

  const res = await renderManuscriptCitations(bigMarkdown, {
    sources: SAMPLE_SOURCES,
    styleId: 'chicago-note-bibliography',
  });
  assert.equal(res.citations.length, 100);
  assert.equal(res.notes.length, 100);
  assert.ok(res.ms < 50, `Expected < 50 ms render, got ${res.ms} ms`);
});

await check('Minimal sources, missing keys, empty markdown, and hostile CSL DOCTYPE are handled cleanly', async () => {
  const minimal = [{ id: 'anon-pamphlet', type: 'book', title: 'Sailing Directions for the North Sea' }];
  for (const styleId of ['chicago-note-bibliography', 'chicago-author-date', 'mla', 'apa']) {
    const res = await renderManuscriptCitations('See [@anon-pamphlet] and [@does-not-exist].', {
      sources: minimal,
      styleId,
    });
    assert.deepEqual(res.missing, ['does-not-exist']);
    assert.ok(!res.citations[0].text.includes('()'), `${styleId} left empty parens: ${res.citations[0].text}`);
    assert.equal(res.bibliography.length, 1);
  }

  const empty = await renderManuscriptCitations('', { sources: [], styleId: 'apa' });
  assert.deepEqual(empty.citations, []);
  assert.deepEqual(empty.bibliography, []);
  assert.deepEqual(empty.missing, []);

  await withTempDir(async (archiveDir) => {
    const xxe = '<!DOCTYPE foo [<!ENTITY xxe "boom">]><style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>&xxe;</title></info></style>';
    await assert.rejects(() => saveCustomStyle(archiveDir, { id: 'evil', xml: xxe }), (e) => e.statusCode === 400);
  });
});

if (failed > 0) {
  console.log(`scholar-citations: ${failed} failed`);
  process.exit(1);
}
console.log('scholar-citations: all passed');
