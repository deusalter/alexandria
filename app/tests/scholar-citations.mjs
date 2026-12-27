import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  parseCitations,
  renderManuscriptCitations,
  renderManuscriptCitationsForArchive,
  renderManuscriptCitationsSync,
} from '../server/scholar/citations.mjs';
import { prepareManuscriptCitations } from '../server/export/scholar-citations.mjs';
import { createCslProcessor, formatPageRanges } from '../server/scholar/csl-engine.mjs';
import { shortTitleAlone } from '../server/scholar/util.mjs';
import {
  deleteCustomStyle,
  listStyles,
  saveCustomStyle,
} from '../server/scholar/styles.mjs';

const AUTHOR_DATE = await fs.readFile(new URL('../server/scholar/styles/chicago-author-date.csl', import.meta.url), 'utf8');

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

  // First note: full citation with italicized title and original-date
  assert.ok(res.notes[0].text.includes('Plato, Phaedrus'));
  assert.ok(res.notes[0].text.includes('trans. Benjamin Jowett'));
  assert.ok(res.notes[0].text.includes('Cambridge: Cambridge University Press, [370 BC] 2011'));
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
  assert.equal(chicagoAD.citations[0].text, '(Plato [370 BC] 2011, 274b)');
  assert.equal(chicagoAD.citations[0].label, '(Plato [370 BC] 2011, 274b)');
  // Disambiguation year suffixes a / b for same authors + 1966
  assert.ok(chicagoAD.citations[1].text.includes('1966a'));
  assert.ok(chicagoAD.citations[2].text.includes('1966b'));

  const mla = await renderManuscriptCitations(md, {
    sources: SAMPLE_SOURCES,
    styleId: 'mla',
  });
  assert.equal(mla.citations[0].text, '(Plato 274b)');
  // Both Yates works are cited in md, so MLA disambiguates with the short title
  assert.equal(mla.citations[1].text, '(Yates et al., “Art of Memory” 112)');
  assert.ok(mla.bibliography.some((b) => b.id === 'yates-memory' && b.text.includes('vol. 29')));

  const apa = await renderManuscriptCitations(md, {
    sources: SAMPLE_SOURCES,
    styleId: 'apa',
  });
  assert.equal(apa.citations[0].text, '(Plato, 370 BC/2011, p. 274b)');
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

await check('Regression: CSL transparent choose in group, style-level name options, numeric dates, macro cycles, dependent/truncated styles', async () => {
  const src = [
    {
      id: 'a',
      type: 'book',
      title: 'Title',
      publisher: 'Pub',
      edition: '2',
      author: [
        { family: 'Smith', given: 'Jane Q.' },
        { family: 'Lee', given: 'Bo' },
      ],
      issued: { 'date-parts': [[2024, 1, 2]] },
    },
  ];

  // Transparent <choose> inside <group delimiter=", "> preserves delimiter
  const chooseStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" and="text" initialize-with=". " name-as-sort-order="first">
  <info><title>Official Pattern Test</title></info>
  <citation>
    <layout prefix="(" suffix=")">
      <group delimiter=", ">
        <names variable="author"/>
        <choose>
          <if type="book">
            <text variable="title"/>
            <text variable="publisher"/>
          </if>
        </choose>
        <date variable="issued" form="numeric"/>
      </group>
    </layout>
  </citation>
</style>`;

  const res = await renderManuscriptCitations('See [@a].', { sources: src, styleXml: chooseStyle });
  assert.equal(res.citations[0].text, '(Smith, J. Q. and B. Lee, Title, Pub, 1/2/2024)');

  // Cyclic macro, empty style, truncated style, dependent style all rejected with 400
  const cyclic = `<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>Bad</title></info><macro name="m"><text macro="m"/></macro><citation><layout><text macro="m"/></layout></citation></style>`;
  await assert.rejects(() => renderManuscriptCitations('[@a]', { sources: src, styleXml: cyclic }), (e) => e.statusCode === 400);

  const dependent = `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0"><info><title>Dep</title><link href="http://example.org/parent" rel="independent-parent"/></info></style>`;
  await assert.rejects(() => renderManuscriptCitations('[@a]', { sources: src, styleXml: dependent }), (e) => e.statusCode === 400);

  await assert.rejects(() => renderManuscriptCitations('[@a]', { sources: src, styleXml: '<style></style>' }), (e) => e.statusCode === 400);
  await assert.rejects(() => renderManuscriptCitations('[@a]', { sources: src, styleXml: '<style><citation><layout>' }), (e) => e.statusCode === 400);
});

await check('Regression: Unicode keys, false positives (URLs/autolinks/indented code/ref defs), footnotes, XSS escaping, BOM, scholarly rules', async () => {
  const sources = [
    { id: 'müller2001', type: 'book', title: 'Kartographie', author: [{ family: 'Müller', given: 'Hans' }], issued: { 'date-parts': [[2001]] } },
    { id: 'pl_', type: 'book', title: 'Phaedrus', author: [{ family: 'Plato' }], issued: { 'date-parts': [[2011]] } },
    { id: 'doe+2001', type: 'book', title: 'First Book', author: [{ family: 'Doe', given: 'Jane' }], issued: { 'date-parts': [[2001]] }, edition: '2' },
    { id: 'doe+2001b', type: 'book', title: 'Second Book', author: [{ family: 'Doe', given: 'Jane' }], issued: { 'date-parts': [[2001]] } },
    { id: 'kant-1998', type: 'book', title: 'Critique of Pure Reason', author: [{ family: 'Kant', given: 'Immanuel' }], issued: { 'date-parts': [[1998]] }, 'original-date': { 'date-parts': [[1781]] } },
    { id: 'question-art', type: 'article-journal', title: 'What is it?', author: [{ family: 'Smith', given: 'Ann' }], 'container-title': 'Query Review', volume: '4', page: '10–20', issued: { 'date-parts': [[2020]] } },
    { id: 'chap-1', type: 'chapter', title: 'On Memory', author: [{ family: 'Okafor', given: 'Anselm' }], editor: [{ family: 'Reuss', given: 'Tobias' }], 'container-title': 'A Handbook', page: '45–78', publisher: 'CUP', issued: { 'date-parts': [[2019]] } },
  ];

  // Unicode & punctuation keys + false-positive guards
  const md = [
    'Cite [@müller2001, 3], [@pl_], and [@doe+2001, pp. 33, 35-37].',
    'URL http://x.com/@pl_ and autolink <@pl_> must stay untouched.',
    '',
    '    [@pl_]',
    '',
    '[@pl_]: http://example.org',
  ].join('\n');
  const parsed = parseCitations(md, { knownKeys: new Set(sources.map((s) => s.id)) });
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].items[0].key, 'müller2001');
  assert.equal(parsed[1].items[0].key, 'pl_');
  assert.equal(parsed[2].items[0].key, 'doe+2001');
  assert.equal(parsed[2].items[0].locator, '33, 35-37');

  // APA pp. for comma-separated pages + en-dash range + no leaked year-suffix when only second 2001 book cited + original-date + edition
  const apa = await renderManuscriptCitations('See [@doe+2001b, pp. 33, 35-37] and [@kant-1998].', { sources, styleId: 'apa' });
  assert.equal(apa.citations[0].text, '(Doe, 2001, pp. 33, 35–37)');
  assert.equal(apa.citations[1].text, '(Kant, 1781/1998)');
  assert.ok(apa.bibliography.some((b) => b.id === 'kant-1998' && b.text.includes('Original work published 1781')));

  // MLA disambiguates two works by same author
  const mla = await renderManuscriptCitations('Compare [@doe+2001, 3] with [@doe+2001b, 4].', { sources, styleId: 'mla' });
  assert.ok(mla.citations[0].text.includes('First Book'));
  assert.ok(mla.citations[1].text.includes('Second Book'));

  // Chicago: [@a, 5] then [@a] must NOT emit Ibid. (which would claim page 5!)
  const chi = await renderManuscriptCitations(
    'One [@doe+2001, 5]. Two [@doe+2001]. Three [@question-art]. Four [@chap-1].',
    { sources, styleId: 'chicago-note-bibliography' }
  );
  assert.ok(!chi.notes[1].text.startsWith('Ibid'), `Expected subsequent short form, got: ${chi.notes[1].text}`);
  assert.ok(chi.notes[2].text.includes('“What is it?”') && !chi.notes[2].text.includes('?,”'));
  const chapBib = chi.bibliography.find((b) => b.id === 'chap-1');
  assert.ok(/In A Handbook, edited by [^.]+, 45–78\./.test(chapBib.text), chapBib.text);

  // User footnote collision avoidance + raw HTML escaping in renderedHtml
  const fnRes = await renderManuscriptCitations(
    'Claim.<img src=x onerror=alert(1)>[^1] Cite [@pl_].\n\n[^1]: My note, see [@pl_].',
    { sources, styleId: 'chicago-note-bibliography' }
  );
  assert.ok(!fnRes.renderedMarkdown.includes('Cite [^1].'), 'Generated footnote collided with user [^1]');
  assert.ok(fnRes.renderedMarkdown.includes('[^cite-1]'));
  assert.ok(fnRes.renderedMarkdown.includes('[^cite-1]: '));
  assert.ok(!fnRes.renderedHtml.includes('<img '), 'renderedHtml must escape raw HTML');
  assert.ok(fnRes.renderedHtml.includes('&lt;img '));

  // UTF-8 BOM in source JSON + cross-chapter note state (chapter 2 gets short form)
  await withTempDir(async (archiveDir) => {
    await fs.mkdir(path.join(archiveDir, 'scholar', 'sources'), { recursive: true });
    await fs.writeFile(
      path.join(archiveDir, 'scholar', 'sources', 'pl_.json'),
      '\uFEFF' + JSON.stringify(sources[1]),
      'utf8'
    );
    const msDir = path.join(archiveDir, 'manuscripts', 'ms-book');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-book',
        chapters: [
          { id: 'ms-book/01', n: 1, file: '01.md' },
          { id: 'ms-book/02', n: 2, file: '02.md' },
        ],
      }),
      'utf8'
    );
    await fs.writeFile(path.join(msDir, '01.md'), 'First [@pl_, 274b].\n', 'utf8');
    const ch2 = 'Second [@pl_, 275a].\n';
    await fs.writeFile(path.join(msDir, '02.md'), ch2, 'utf8');

    const r2 = await renderManuscriptCitationsForArchive(archiveDir, {
      markdown: ch2,
      styleId: 'chicago-note-bibliography',
      manuscriptId: 'ms-book',
      chapterId: 'ms-book/02',
    });
    assert.equal(r2.notes[0].number, 2);
    // Carried state from chapter 1: chapter 2 uses ibid/short form, not full first-note form!
    assert.ok(!r2.notes[0].text.includes('2011'), `Expected short/ibid form in chapter 2, got: ${r2.notes[0].text}`);
  });
});

await check('Regression pass 2: indented list/footnote paragraphs, cite-colon prose, citation-key aliases, scholarly locators, footnote reading order, APA/MLA polish, NFD keys, en-dash ranges', async () => {
  const b = (id, title, x = {}) => ({
    id,
    type: 'book',
    title,
    publisher: 'Pub',
    author: [{ family: 'Smith', given: 'Ann' }],
    issued: { 'date-parts': [[2001]] },
    ...x,
  });
  const sources = [
    b('a', 'Alpha'),
    b('z', 'Zed', { 'citation-key': 'smithZed' }),
    b('q', 'Quo', { author: [{ family: 'Roe', given: 'Bo' }] }),
    b('edonly', 'Edited Book', { author: undefined, editor: [{ family: 'Doe', given: 'Jane' }], issued: { 'date-parts': [[2000]] } }),
    b('org', 'Report', { author: [{ literal: 'WHO' }], issued: undefined }),
    b('kant', 'Critique', {
      author: [{ family: 'Kant', given: 'Immanuel' }],
      editor: [{ family: 'Guyer', given: 'Paul' }],
      issued: { 'date-parts': [[1998]] },
      'original-date': { 'date-parts': [[1781]] },
    }),
  ];

  // 1. Indented list and footnote continuation paragraphs are NOT treated as indented code
  const rList1 = await renderManuscriptCitations('- Point\n\n    Second paragraph of the item [@a, 3].\n', { sources });
  assert.equal(rList1.citations.length, 1);
  const rList2 = await renderManuscriptCitations('1. Point\n    - nested\n\n    - also nested [@a, 3]\n', { sources });
  assert.equal(rList2.citations.length, 1);
  const rFnCont = await renderManuscriptCitations('Claim.[^1]\n\n[^1]: First.\n\n    More, see [@a, 4].\n', { sources });
  assert.equal(rFnCont.citations.length, 1);
  assert.equal(rFnCont.citations[0].inFootnote, true);

  // 2. Paragraph starting with citation + colon prose is NOT treated as link reference definition
  const rColon = await renderManuscriptCitations('[@a, 3]: this is where the argument starts.\n', { sources });
  assert.equal(rColon.citations.length, 1);

  // 3. citation-key alias resolves to the exact same canonical work (no duplicate bib, proper Ibid, proper year suffix, no false MLA title disambig)
  const rAliasApa = await renderManuscriptCitations('A [@z] then [@smithZed].', { sources, styleId: 'apa' });
  assert.equal(rAliasApa.bibliography.length, 1);
  const rAliasIbid = await renderManuscriptCitations('A [@smithZed, 3] B [@smithZed, 3].', { sources });
  assert.equal(rAliasIbid.notes[1].text, 'Ibid.');
  const rAliasMla = await renderManuscriptCitations('A [@z, 3] then [@smithZed, 3].', { sources, styleId: 'mla' });
  assert.equal(rAliasMla.bibliography.length, 1);
  assert.equal(rAliasMla.citations[0].text, '(Smith 3)');
  const rAliasSuffix = await renderManuscriptCitations('A [@a] B [@smithZed].', { sources, styleId: 'apa' });
  assert.equal(rAliasSuffix.citations[0].text, '(Smith, 2001a)');
  assert.equal(rAliasSuffix.citations[1].text, '(Smith, 2001b)');

  // 4. Bekker, Kant A/B, note refs, Stephanus ranges parse as locators & never produce false Ibid.
  const rBekker = await renderManuscriptCitations('[@a, 1094a1] then [@a].', { sources });
  assert.equal(rBekker.citations[0].items[0].locator, '1094a1');
  assert.ok(!rBekker.notes[1].text.startsWith('Ibid'), `Expected subsequent short form, got: ${rBekker.notes[1].text}`);
  const rStephanus = await renderManuscriptCitations('[@a, 514a-c] and [@a, A51] and [@a, 45-78].', { sources, styleId: 'chicago-author-date' });
  assert.equal(rStephanus.citations[0].text, '(Smith 2001, 514a–c)');
  assert.equal(rStephanus.citations[1].text, '(Smith 2001, A51)');
  assert.equal(rStephanus.citations[2].text, '(Smith 2001, 45–78)');

  // 5. Citations inside user footnotes are evaluated in reading order (where [^1] sits in body)
  const rOrder1 = await renderManuscriptCitations('One.[^1] Two [@a].\n\n[^1]: See [@a].', { sources });
  // Citation 1 (in [^1], read first) gets full first form; Citation 0 ("Two [@a]", read second) gets Ibid.
  const inFnCite = rOrder1.citations.find((c) => c.inFootnote);
  const bodyCite = rOrder1.citations.find((c) => !c.inFootnote);
  assert.ok(inFnCite.text.includes('Ann Smith, Alpha'), `Expected full first form in footnote 1, got: ${inFnCite.text}`);
  assert.equal(bodyCite.text, 'Ibid.');

  const rOrder2 = await renderManuscriptCitations('One [@a, 5]. Two.[^1] Three [@a, 5].\n\n[^1]: See [@q].', { sources });
  const thirdBody = rOrder2.citations.filter((c) => !c.inFootnote)[1];
  assert.ok(!thirdBody.text.startsWith('Ibid'), `Expected short form after intervening footnote citing Roe, got: ${thirdBody.text}`);

  // Smaller fixes: APA period after (Ed.) and WHO; MLA capitalized "Edited" after period; NFD keys
  const rApaPolish = await renderManuscriptCitations('[@edonly] and [@org].', { sources, styleId: 'apa' });
  assert.ok(rApaPolish.bibliography.some((x) => x.text.startsWith('Doe, J. (Ed.). (2000).')));
  assert.ok(rApaPolish.bibliography.some((x) => x.text.startsWith('WHO. (n.d.).')));

  const rMlaPolish = await renderManuscriptCitations('[@kant].', { sources, styleId: 'mla' });
  assert.ok(rMlaPolish.bibliography[0].text.includes('1781. Edited by Paul Guyer'));

  const nfdKey = 'mu\u0308ller';
  const nfdParsed = parseCitations(`[@${nfdKey}, 3]`);
  assert.equal(nfdParsed.length, 1);
  assert.equal(nfdParsed[0].items[0].key, nfdKey);

  // Cross-chapter consistent year suffixes + padded '02' chapterId matching
  await withTempDir(async (archiveDir) => {
    await fs.mkdir(path.join(archiveDir, 'scholar', 'sources'), { recursive: true });
    await fs.writeFile(path.join(archiveDir, 'scholar', 'sources', 'a.json'), JSON.stringify(sources[0]), 'utf8');
    await fs.writeFile(path.join(archiveDir, 'scholar', 'sources', 'z.json'), JSON.stringify(sources[1]), 'utf8');
    const msDir = path.join(archiveDir, 'manuscripts', 'ms-multi');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-multi',
        chapters: [
          { id: 'ms-multi/01', n: 1, file: '01.md' },
          { id: 'ms-multi/02', n: 2, file: '02.md' },
        ],
      }),
      'utf8'
    );
    const ch1 = 'Chapter one [@a].\n';
    const ch2 = 'Chapter two [@z].\n';
    await fs.writeFile(path.join(msDir, '01.md'), ch1, 'utf8');
    await fs.writeFile(path.join(msDir, '02.md'), ch2, 'utf8');

    const r1 = await renderManuscriptCitationsForArchive(archiveDir, {
      markdown: ch1,
      styleId: 'apa',
      manuscriptId: 'ms-multi',
      chapterId: '01',
    });
    const r2 = await renderManuscriptCitationsForArchive(archiveDir, {
      markdown: ch2,
      styleId: 'apa',
      manuscriptId: 'ms-multi',
      chapterId: '02',
    });
    assert.equal(r1.citations[0].text, '(Smith, 2001a)');
    assert.equal(r2.citations[0].text, '(Smith, 2001b)');
    assert.equal(r2.firstNote, 2);
  });
});

await check('Regression pass 3: lazy wrapped list/footnote continuations, indented code fences in lists, implied name before label, page-first derivation, double-space folding', async () => {
  const e = {
    id: 'e',
    type: 'book',
    title: 'Edited',
    publisher: 'Pub',
    editor: [{ family: 'Doe', given: 'J' }, { family: 'Roe', given: 'K' }],
    issued: { 'date-parts': [[2001]] },
  };
  const a = { id: 'a', type: 'article-journal', title: 'T', page: '45-78', issued: { 'date-parts': [[2001]] } };
  const wrap = (c) => `<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>T</title></info><citation><layout>${c}</layout></citation></style>`;

  // 1. Hard-wrapped lines in lists and footnotes keep following indented paragraphs out of code blocks
  assert.equal((await renderManuscriptCitations('- item\ncontinued here\n\n    Second paragraph [@e].\n', { sources: [e] })).citations.length, 1);
  const fnWrapped = await renderManuscriptCitations('X.[^1]\n\n[^1]: First line\nwrapped.\n\n    More [@e].\n', { sources: [e] });
  assert.equal(fnWrapped.citations.length, 1);
  assert.equal(fnWrapped.citations[0].inFootnote, true);
  assert.equal((await renderManuscriptCitations('- one\nwrapped\n\n  two\nwrapped\n\n    three [@e]\n', { sources: [e] })).citations.length, 1);

  // Indented ~~~ fence inside a list item is still ignored as code
  assert.equal((await renderManuscriptCitations('1. item\n\n    ~~~\n    [@e]\n    ~~~\n', { sources: [e] })).citations.length, 0);

  // 2. <names><label/></names> without <name> places implied name before label
  const rLabel = await renderManuscriptCitations('[@e]', {
    sources: [e],
    styleXml: wrap('<names variable="editor"><label form="short" prefix=", "/></names>'),
  });
  assert.equal(rLabel.citations[0].text, 'J Doe, K Roe, eds.');

  // 3. page-first derived from page
  const rPageFirst = await renderManuscriptCitations('[@a]', {
    sources: [a],
    styleXml: wrap('<group delimiter=" "><text variable="title"/><text variable="page-first"/></group>'),
  });
  assert.equal(rPageFirst.citations[0].text, 'T 45');

  // Double spaces folded cleanly
  const rSpaces = await renderManuscriptCitations('[@a]', {
    sources: [a],
    styleXml: wrap('<group delimiter=" "><text term="in" suffix=" "/><text variable="title"/></group>'),
  });
  assert.equal(rSpaces.citations[0].text, 'in T');
});

await check('Regression pass 4: footnote block interrupters, code blocks after lists, substitute macro suppression, inline footnote period, first-reference-note-number, fence edge cases', async () => {
  const e = { id: 'e', type: 'book', title: 'Edited', publisher: 'Pub', editor: [{ family: 'Doe', given: 'Jane' }, { family: 'Roe', given: 'Kim' }], issued: { 'date-parts': [[2001]] } };
  const w = { id: 'w', type: 'webpage', title: 'A Page', URL: 'https://example.org/p' };
  const m = { id: 'm', type: 'book', title: 'Moby-Dick', author: [{ family: 'Melville', given: 'Herman' }], issued: { 'date-parts': [[1851]] } };
  const sources = [e, w, m];

  // 1. Headings, lists, blockquotes directly under footnote definition end the footnote
  const rHead = await renderManuscriptCitations('X.[^1]\n\n[^1]: Note.\n## Heading [@e]\n', { sources });
  assert.equal(rHead.citations[0].inFootnote, false);
  const rList = await renderManuscriptCitations('X.[^1]\n\n[^1]: Note.\n- a point [@e]\n', { sources });
  assert.equal(rList.citations[0].inFootnote, false);
  const rQuote = await renderManuscriptCitations('X.[^1]\n\n[^1]: Note.\n> As said [@e].\n', { sources });
  assert.equal(rQuote.citations[0].inFootnote, false);

  // 2. Indented code blocks after heading / thematic break / blockquote following a list stay code
  assert.equal((await renderManuscriptCitations('- item\n## Code\n\n    x = "[@e]"\n', { sources })).citations.length, 0);
  assert.equal((await renderManuscriptCitations('- item\n***\n\n    x = "[@e]"\n', { sources })).citations.length, 0);
  assert.equal((await renderManuscriptCitations('- item\n> quote\n\n    x = "[@e]"\n', { sources })).citations.length, 0);

  // 3. <substitute> via <text macro="..."> suppresses rendered variables & inherits <name>/<label>
  const subMacroStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>SubMacro</title></info>
  <macro name="t"><text variable="title"/></macro>
  <macro name="ed"><names variable="editor"/></macro>
  <citation>
    <layout>
      <group delimiter=". ">
        <names variable="author">
          <name and="text" delimiter=", "/>
          <label form="short" prefix=", "/>
          <substitute>
            <text macro="ed"/>
            <text macro="t"/>
          </substitute>
        </names>
        <text variable="title"/>
        <names variable="editor"><name and="text"/></names>
      </group>
    </layout>
  </citation>
</style>`;
  const rSubWeb = await renderManuscriptCitations('[@w]', { sources, styleXml: subMacroStyle });
  assert.equal(rSubWeb.citations[0].text, 'A Page');
  const rSubEd = await renderManuscriptCitations('[@e]', { sources, styleXml: subMacroStyle });
  assert.equal(rSubEd.citations[0].text, 'Jane Doe and Kim Roe, eds. Edited');

  // 4. Inline footnote citation before "." does not double-period
  const rFnDot = await renderManuscriptCitations('X.[^1]\n\n[^1]: See [@e].\n', { sources });
  assert.ok(!rFnDot.renderedMarkdown.includes('..'), `Unexpected double period: ${rFnDot.renderedMarkdown}`);

  // 5. first-reference-note-number works for OSCOLA-style back-references
  const oscolaBackRef = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0">
  <info><title>BackRef</title></info>
  <citation>
    <layout suffix=".">
      <choose>
        <if position="subsequent">
          <group delimiter=" ">
            <names variable="author"><name form="short"/></names>
            <group prefix="(n " suffix=")"><text variable="first-reference-note-number"/></group>
            <text variable="locator"/>
          </group>
        </if>
        <else>
          <group delimiter=" ">
            <names variable="author"><name/></names>
            <text variable="title" font-style="italic"/>
            <text variable="locator"/>
          </group>
        </else>
      </choose>
    </layout>
  </citation>
</style>`;
  const rBack = await renderManuscriptCitations('One [@m, 5]. Two [@w]. Three [@m, 7].', { sources, styleXml: oscolaBackRef });
  assert.equal(rBack.notes[2].text, 'Melville (n 1) 7.');
  // Your own footnotes are counted as they are printed, and a work first cited in one of them is found there
  const own = async (md, more = {}) => (await renderManuscriptCitations(md, { sources, styleXml: oscolaBackRef, ...more })).citations.map((c) => c.text);
  assert.deepEqual(await own('Zero.[^a] One [@m, 5]. Again.[^b] Three [@m, 7].\n\n[^a]: Mine.\n[^b]: Mine too.\n'), ['Herman Melville Moby-Dick 5.', 'Melville (n 2) 7.']);
  assert.deepEqual((await own('Zero [@w]. One.[^a] Two [@m, 7].\n\n[^a]: See [@m, 5].\n')).slice(1, 2), ['Melville (n 2) 7.']);
  assert.deepEqual(await own('A[^none] [@m, 5]. B [@m, 7].'), ['Herman Melville Moby-Dick 5.', 'Melville (n 2) 7.'], 'a footnote without its words has a number too');
  // A footnote inside a footnote is printed in it: it is read there, and what it cites is found under that number
  const nested = await own('One.[^a] Two [@m, 7].\n\n[^b]: See [@m, 5].\n\n[^a]: Mine.[^b]\n');
  assert.deepEqual(nested, ['Melville (n 1) 7.', 'Herman Melville Moby-Dick 5.']);
  // Numbers begin again in each chapter: there it is cited in full, and then by the number it has in that chapter
  assert.deepEqual(await own('Zero.[^a] One [@m, 5]. Two [@w]. Three [@m, 7].\n\n[^a]: Mine.\n', { priorClusters: [{ items: [{ key: 'w' }] }, { items: [{ key: 'm', locator: '1' }] }] }).then((t) => [t[0], t[2]]), ['Herman Melville Moby-Dick 5.', 'Melville (n 2) 7.']);

  // 6. Tab-indented ``` after paragraph is prose; unclosed fence inside list ends when list ends
  assert.equal((await renderManuscriptCitations('A paragraph\n\t```\nstill prose.\n\nLater [@e].\n', { sources })).citations.length, 1);
  assert.equal((await renderManuscriptCitations('- item\n\n  ```\n  code\n\nAfter the list [@e].\n', { sources })).citations.length, 1);
});

await check('Performance: 10,000 words with 100 citations renders fast', async () => {
  const paragraph = 'The surveyor measured the headland twice before entering the reef in the register, noting how the chart leaves blank what cannot be verified. ';
  const parts = [];
  const keys = ['plato-phaedrus', 'melville-moby-dick', 'yates-memory', 'yates-1966-second'];
  for (let i = 0; i < 100; i++) {
    parts.push(paragraph.repeat(4) + `[@${keys[i % keys.length]}, p. ${i + 1}].`);
  }
  const bigMarkdown = parts.join('\n\n');
  assert.ok(bigMarkdown.split(/\s+/).length >= 9500);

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
  // Generous limit that catches quadratic blowup or hangs without flaking on busy shared runners
  assert.ok(res.ms < 10_000, `Expected render under 10 s, got ${res.ms} ms`);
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

  // Issue #37: hard-wrapped footnote line starting with a year ("1851.") stays inside the footnote definition
  const wrappedYearFn = 'Intro.[^n]\n\n[^n]: Published in\n1851. See [@plato-phaedrus, 274b].\n';
  const wrappedRes = await renderManuscriptCitations(wrappedYearFn, {
    sources: SAMPLE_SOURCES,
    styleId: 'chicago-note-bibliography',
  });
  assert.equal(wrappedRes.citations.length, 1);
  assert.equal(wrappedRes.citations[0].inFootnote, true, 'Continuation line starting with "1851." must stay inside footnote');
  assert.equal(wrappedRes.notes.length, 0);
});

await check('CSL 1.0.2 ordinary-use rules: non-English title case, nocase spans, implicit year-suffix, disambiguate="true", n.d. groups, display spacing, editortranslator, citation-number collapse, bibliography position', async () => {
  // 1. Non-English titles stay untouched under text-case="title", <span class="nocase"> is protected, R.I. splits initials
  const titleStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Title &amp; Disambig</title><id>http://example.org/td</id></info>
  <citation disambiguate-add-year-suffix="true" collapse="citation-number">
    <layout prefix="(" suffix=")" delimiter=", ">
      <choose>
        <if position="subsequent"><text value="SUB:"/></if>
      </choose>
      <names variable="author"><name form="short" initialize-with=". "/></names>
      <group prefix=", ">
        <choose>
          <if variable="issued"><date variable="issued"><date-part name="year"/></date></if>
          <else><text term="no date" form="short"/><text variable="year-suffix"/></else>
        </choose>
      </group>
      <choose><if disambiguate="true"><text variable="title" form="short" prefix=", "/></if></choose>
    </layout>
  </citation>
  <bibliography>
    <layout>
      <choose><if position="first"><text value="BADPOS "/></if></choose>
      <text variable="citation-number" display="left-margin" suffix="."/>
      <group display="right-inline" delimiter=". ">
        <names variable="author"><name initialize-with=". " name-as-sort-order="all"/></names>
        <names variable="editor translator"><name/><label form="short" prefix=", "/></names>
        <text variable="title" text-case="title"/>
        <date variable="issued"><date-part name="year"/></date>
      </group>
    </layout>
  </bibliography>
</style>`;

  const sources = [
    { id: 'fr1', type: 'book', language: 'fr', title: 'L’ordre des livres : lecteurs en Europe', author: [{ family: 'Chartier', given: 'R.I.' }], issued: { 'date-parts': [[1992]] } },
    { id: 'en1', type: 'book', title: 'the <span class="nocase">iPad</span> in the age of UK science: a study', author: [{ family: 'Smith', given: 'Ada' }], editor: [{ family: 'Lee', given: 'Jo' }], translator: [{ family: 'Lee', given: 'Jo' }], issued: { 'date-parts': [[2020]] } },
    { id: 'nd1', type: 'book', title: 'Sailing Directions', author: [{ literal: 'Admiralty' }] },
    { id: 'm1', type: 'book', title: 'Reading in Silence', author: [{ family: 'Manguel', given: 'Alberto' }], issued: { 'date-parts': [[2020]] } },
    { id: 'm2', type: 'book', title: 'Libraries of the Night', author: [{ family: 'Manguel', given: 'Alberto' }], issued: { 'date-parts': [[2020]] } },
  ];

  const proc = createCslProcessor({ styleXml: titleStyle, styleId: 'td', sources, citedIds: sources.map((s) => s.id) });
  // n.d. must not be suppressed by empty <text variable="year-suffix"/> in <group>
  assert.equal(proc.formatCitationCluster([{ key: 'nd1' }]).text, '(Admiralty, n.d.)');
  // <if disambiguate="true"> triggers short titles for same-author works
  const cm1 = proc.formatCitationCluster([{ key: 'm1' }]).text;
  const cm2 = proc.formatCitationCluster([{ key: 'm2' }]).text;
  assert.notEqual(cm1, cm2);
  assert.ok(cm1.includes('Reading in Silence'));
  assert.ok(cm2.includes('Libraries of the Night'));

  const bib = proc.formatBibliography(sources.map((s) => s.id));
  const frBib = bib.find((b) => b.id === 'fr1').text;
  const enBib = bib.find((b) => b.id === 'en1').text;
  // Bibliography position must always be false (no BADPOS), display="left-margin" gets a space, R.I. -> R. I., French title untouched
  assert.ok(!frBib.includes('BADPOS'));
  assert.ok(frBib.includes('Chartier, R. I.'), `Expected multi-initials, got: ${frBib}`);
  assert.ok(frBib.includes('L’ordre des livres : lecteurs en Europe'), `French title must not be English title-cased: ${frBib}`);
  // English title-case protects iPad, UK, and capitalizes after colon, and editortranslator renders once
  assert.ok(enBib.includes('The iPad in the Age of UK Science: A Study'), `Got: ${enBib}`);
  assert.equal((enBib.match(/Jo Lee/g) || []).length, 1, `Editor+translator must render once, got: ${enBib}`);

  // Implicit year-suffix on <date variable="issued"> without explicit <text variable="year-suffix"/>
  const yrStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Implicit Year Suffix</title><id>http://example.org/iys</id></info>
  <citation disambiguate-add-year-suffix="true" collapse="citation-number">
    <layout prefix="(" suffix=")" delimiter=", ">
      <names variable="author"><name form="short"/></names>
      <date variable="issued" prefix=" "><date-part name="year"/></date>
    </layout>
  </citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`;
  const yProc = createCslProcessor({ styleXml: yrStyle, styleId: 'iys', sources: [sources[3], sources[4]], citedIds: ['m1', 'm2'] });
  const y1 = yProc.formatCitationCluster([{ key: 'm1' }]).text;
  const y2 = yProc.formatCitationCluster([{ key: 'm2' }]).text;
  assert.deepEqual([y1, y2].sort(), ['(Manguel 2020a)', '(Manguel 2020b)']);

  // Numeric citation-number range collapsing: [1], [2], [3] -> [1]–[3]
  const numStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Num</title><id>http://example.org/num</id></info>
  <citation collapse="citation-number">
    <layout prefix="[" suffix="]" delimiter=", "><text variable="citation-number"/></layout>
  </citation>
  <bibliography><layout><text variable="citation-number" display="left-margin" suffix="."/><text variable="title" display="right-inline"/></layout></bibliography>
</style>`;
  const nProc = createCslProcessor({ styleXml: numStyle, styleId: 'num', sources, citedIds: ['fr1', 'en1', 'nd1', 'm1'] });
  assert.equal(nProc.formatCitationCluster([{ key: 'fr1' }, { key: 'en1' }, { key: 'nd1' }]).text, '[1–3]');
  const nBib = nProc.formatBibliography(['fr1']);
  assert.equal(nBib[0].text, '1. L’ordre des livres : lecteurs en Europe');
});

await check('behind a name in the text, a footnote and another citation stand for themselves', () => {
  const known = new Map(['plato', 'yates'].map((id) => [id, { id, type: 'book', title: id, author: [{ family: id === 'plato' ? 'Plato' : 'Yates' }], issued: { 'date-parts': [[1966]] } }]));
  const read = (md) => parseCitations(md, { knownKeys: known }).map((c) => [c.raw, c.items.map((x) => x.key + (x.locator ? ' ' + x.locator : '')).join('; ')]);
  assert.deepEqual(read('As @plato[^4] said.'), [['@plato', 'plato']]);
  assert.deepEqual(read('As @plato [^4] said.'), [['@plato', 'plato']]);
  assert.deepEqual(read('As @yates [@plato] says.'), [['@yates', 'yates'], ['[@plato]', 'plato']]);
  assert.deepEqual(read('As @yates [see @plato, 5; -@yates] says.'), [['@yates', 'yates'], ['[see @plato, 5; -@yates]', 'plato 5; yates']]);
  assert.deepEqual(read('As @plato [274b][^4] said.'), [['@plato [274b]', 'plato 274b']]);
  assert.deepEqual(read('As @plato\n[274b] said.'), [['@plato\n[274b]', 'plato 274b']]);
  assert.deepEqual(read('So says @plato\n\n[274b] begins another paragraph.'), [['@plato', 'plato']]);

  const r = renderManuscriptCitationsSync('As @yates [@plato] says, and @plato[^4] too.\n\n[^4]: Mine.', { sources: known, styleId: 'chicago-author-date', styleXml: AUTHOR_DATE });
  assert.equal(r.renderedMarkdown.split('\n')[0], 'As Yates (1966) (Plato 1966) says, and Plato (1966)[^4] too.');
  assert.deepEqual(r.bibliography.map((b) => b.id), ['plato', 'yates']);
});

await check('CSL disambiguate-add-names rollback, English language variants, Unicode/quoted title case, second-field-align, sorted numeric collapse', async () => {
  const sixAuthors = [
    { family: 'Alvarez', given: 'Maria' },
    { family: 'Bauer', given: 'Lukas' },
    { family: 'Chen', given: 'Wei' },
    { family: 'Diallo', given: 'Aminata' },
    { family: 'Evans', given: 'Gareth' },
    { family: 'Fox', given: 'Hannah' },
  ];
  const sameTeamSources = [
    { id: 't-zeta', type: 'article-journal', title: 'Zeta', author: sixAuthors, issued: { 'date-parts': [[2020]] } },
    { id: 't-alpha', type: 'article-journal', title: 'Alpha', author: sixAuthors, issued: { 'date-parts': [[2020]] } },
  ];

  // Style with disambiguate-add-names + disambiguate-add-year-suffix (like official APA / Chicago author-date)
  const addNamesStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Add Names</title><id>http://example.org/an</id></info>
  <citation et-al-min="3" et-al-use-first="1" disambiguate-add-names="true" disambiguate-add-year-suffix="true">
    <layout prefix="(" suffix=")" delimiter="; ">
      <names variable="author"><name form="short" and="symbol" delimiter=", "/></names>
      <date variable="issued" prefix=", "><date-part name="year"/></date>
    </layout>
  </citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`;

  const procIdentical = createCslProcessor({
    styleXml: addNamesStyle,
    styleId: 'an',
    sources: sameTeamSources,
    citedIds: ['t-zeta', 't-alpha'],
  });
  assert.equal(procIdentical.formatCitationCluster([{ key: 't-zeta' }]).text, '(Alvarez et al., 2020b)');
  assert.equal(procIdentical.formatCitationCluster([{ key: 't-alpha' }]).text, '(Alvarez et al., 2020a)');

  // When a third work has a different 2nd author, expand only enough to split it while keeping et al. for the identical pair
  const thirdWork = {
    id: 't-other',
    type: 'article-journal',
    title: 'Beta',
    author: [
      { family: 'Alvarez', given: 'Maria' },
      { family: 'Smith', given: 'Jo' },
      { family: 'Jones', given: 'K.' },
      { family: 'Brown', given: 'L.' },
    ],
    issued: { 'date-parts': [[2020]] },
  };
  const procMixed = createCslProcessor({
    styleXml: addNamesStyle,
    styleId: 'an',
    sources: [...sameTeamSources, thirdWork],
    citedIds: ['t-zeta', 't-alpha', 't-other'],
  });
  assert.equal(procMixed.formatCitationCluster([{ key: 't-other' }]).text, '(Alvarez, Smith, et al., 2020)');
  const mixedZeta = procMixed.formatCitationCluster([{ key: 't-zeta' }]).text;
  const mixedAlpha = procMixed.formatCitationCluster([{ key: 't-alpha' }]).text;
  assert.equal(mixedZeta, '(Alvarez, Bauer, et al., 2020b)');
  assert.equal(mixedAlpha, '(Alvarez, Bauer, et al., 2020a)');

  // Identical 6-author team in MLA-like style (disambiguate-add-names + <if disambiguate="true">): stays et al. + title
  const mlaLikeStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>MLA Like</title><id>http://example.org/ml</id></info>
  <citation et-al-min="3" et-al-use-first="1" disambiguate-add-names="true" disambiguate-add-title="true">
    <layout prefix="(" suffix=")" delimiter="; ">
      <names variable="author"><name form="short" and="text" delimiter=", "/></names>
      <choose><if disambiguate="true"><text variable="title" prefix=", "/></if></choose>
    </layout>
  </citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`;
  const procMla = createCslProcessor({
    styleXml: mlaLikeStyle,
    styleId: 'ml',
    sources: sameTeamSources,
    citedIds: ['t-zeta', 't-alpha'],
  });
  assert.equal(procMla.formatCitationCluster([{ key: 't-zeta' }]).text, '(Alvarez et al., Zeta)');
  assert.equal(procMla.formatCitationCluster([{ key: 't-alpha' }]).text, '(Alvarez et al., Alpha)');

  // English language tags ("eng", "English") + single quotes + extended Latin letters in title case
  const tcStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>TC</title><id>http://example.org/tc</id></info>
  <citation collapse="citation-number">
    <sort><key variable="citation-number"/></sort>
    <layout prefix="[" suffix="]" delimiter=", "><text variable="citation-number"/></layout>
  </citation>
  <bibliography second-field-align="flush">
    <layout>
      <text variable="citation-number" suffix="."/>
      <text variable="title" text-case="title"/>
    </layout>
  </bibliography>
</style>`;
  const tcSources = [
    { id: 's1', type: 'book', language: 'eng', title: "a 'quoted' history of łódź" },
    { id: 's2', type: 'book', language: 'English', title: "l'œuvre of čapek" },
    { id: 's3', type: 'book', language: 'fr', title: "l'œuvre de čapek" },
    { id: 's4', type: 'book', title: 'saline solution of β-carotine' },
  ];
  const tcProc = createCslProcessor({ styleXml: tcStyle, styleId: 'tc', sources: tcSources, citedIds: ['s1', 's2', 's3', 's4'] });
  // Cite out of order after registering 1..4: sorted numeric collapse turns [4, 2, 1, 3] into [1–4]
  for (const id of ['s1', 's2', 's3', 's4']) tcProc.formatCitationCluster([{ key: id }]);
  assert.equal(tcProc.formatCitationCluster([{ key: 's4' }, { key: 's2' }, { key: 's1' }, { key: 's3' }]).text, '[1–4]');

  const tcBib = tcProc.formatBibliography(['s1', 's2', 's3', 's4']);
  assert.equal(tcBib[0].text, "1. A 'Quoted' History of Łódź");
  assert.equal(tcBib[1].text, "2. L'œuvre of Čapek");
  assert.equal(tcBib[2].text, "3. l'œuvre de čapek");
  assert.equal(tcBib[3].text, '4. Saline Solution of β-Carotine');
});

await check('Chicago Notes & Bibliography omits stray comma for two authors in notes and avoids trailing stop-words in short titles', async () => {
  const twoAuthors = {
    id: 'muller2024',
    type: 'article-journal',
    title: 'Sounding Leads and the Rhetoric of Blank Space on Nineteenth-Century Charts',
    author: [
      { family: 'Müller', given: 'Klara' },
      { family: 'Lefèvre', given: 'Henri' },
    ],
    'container-title': 'Imago Mundi',
    volume: '76',
    issue: '1',
    page: '110-132',
    issued: { 'date-parts': [[2024]] },
  };
  const threeAuthors = {
    id: 'genealogy2023',
    type: 'book',
    title: 'On the Genealogy of Morals and the History of European Ethics in Practice',
    author: [
      { family: 'Vance', given: 'Eleanor' },
      { family: 'Müller', given: 'Klara' },
      { family: 'Lefèvre', given: 'Henri' },
    ],
    publisher: 'Archival Press',
    'publisher-place': 'Oxford',
    issued: { 'date-parts': [[2023]] },
  };
  const twoEditors = {
    id: 'eds2022',
    type: 'book',
    title: 'Sounding Leads, and the Rhetoric of Blank Space on Nineteenth-Century Charts',
    editor: [
      { family: 'Müller', given: 'Klara' },
      { family: 'Lefèvre', given: 'Henri' },
    ],
    publisher: 'Archival Press',
    issued: { 'date-parts': [[2022]] },
  };

  const md = [
    'First [@muller2024, 112].',
    'Second [@genealogy2023, 45].',
    'Third [@muller2024, 118].',
    'Fourth [@genealogy2023, 52].',
    'Fifth [@eds2022, 9].',
    'Sixth [@muller2024, 120].',
    'Seventh [@eds2022, 14].',
  ].join('\n\n');

  const res = await renderManuscriptCitations(md, {
    sources: [twoAuthors, threeAuthors, twoEditors],
    styleId: 'chicago-note-bibliography',
  });

  // 1. Two-author first footnote has no comma before "and" (CMOS 14.76)
  assert.ok(
    res.notes[0].text.startsWith('Klara Müller and Henri Lefèvre, “Sounding Leads and the Rhetoric'),
    `Expected no comma before "and" in two-author note, got: ${res.notes[0].text}`
  );
  // 2. Three-author first footnote keeps the serial comma before "and"
  assert.ok(
    res.notes[1].text.startsWith('Eleanor Vance, Klara Müller, and Henri Lefèvre, On the Genealogy'),
    `Expected serial comma in three-author note, got: ${res.notes[1].text}`
  );
  // 3. Subsequent short-title note trims trailing stop-words ("and the") to a crisp noun phrase
  assert.equal(res.notes[2].text, 'Müller and Lefèvre, “Sounding Leads,” 118.');
  // 4. Subsequent short-title note extends cleanly when trimming leaves only one content word
  assert.equal(res.notes[3].text, 'Vance, Müller, and Lefèvre, On the Genealogy of Morals, 52.');
  // 5. Trailing comma before trimmed conjunction does not double up in short title
  assert.equal(res.notes[6].text, 'Müller and Lefèvre, Sounding Leads, 14.');

  // 6. Bibliography keeps the comma after inverted first author/editor (CMOS 14.76)
  const bibTexts = res.bibliography.map((b) => b.text);
  assert.ok(
    bibTexts.some((t) => t.startsWith('Müller, Klara, and Henri Lefèvre. “Sounding Leads')),
    `Expected inverted bibliography entry with comma before "and", got: ${bibTexts.join(' | ')}`
  );
  assert.ok(
    bibTexts.some((t) => t.startsWith('Müller, Klara, and Henri Lefèvre, eds.')),
    `Expected inverted editor bibliography entry with comma before "and", got: ${bibTexts.join(' | ')}`
  );
});

await check('Issue #37: footnote ref before colon stays in reading order, and title case handles u.s. and NFD accents', async () => {
  const sources = [
    { id: 'alpha', type: 'book', title: 'Alpha Book', author: [{ family: 'Ada', given: 'M.' }], issued: { 'date-parts': [[2001]] } },
    { id: 'beta', type: 'book', title: 'u.s. policy and c\u030capek’s plays, e.g. roe v. wade', author: [{ family: 'Bram', given: 'J.' }], issued: { 'date-parts': [[2002]] } },
  ];
  // 1. Footnote reference immediately followed by a colon (`One[^n]: two [@alpha, 2].`) must sort before body [@alpha, 2].
  const colonRes = await renderManuscriptCitations(
    'One[^n]: two [@alpha, 2].\n\n[^n]: First cite [@alpha, 1].\n',
    { sources, styleId: 'chicago-note-bibliography' }
  );
  const inFn = colonRes.citations.find((c) => c.inFootnote);
  const inBody = colonRes.citations.find((c) => !c.inFootnote);
  assert.ok(inFn && !inFn.text.startsWith('Ibid'), `Expected footnote read first to get full cite, got: ${inFn?.text}`);
  assert.ok(inBody && inBody.text.startsWith('Ibid'), `Expected later body cite to get Ibid., got: ${inBody?.text}`);

  // 2. Title case uppercases u.s. -> U.S., preserves e.g. and v., and keeps NFD c\u030capek as C\u030capek (not C\u030cApek).
  const titleStyle = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Title Case Check</title><id>http://example.org/tc</id></info>
  <citation><layout><text variable="title" text-case="title"/></layout></citation>
</style>`;
  const proc = createCslProcessor({ styleXml: titleStyle, styleId: 'tc', sources, citedIds: ['beta'] });
  const rendered = proc.formatCitationCluster([{ key: 'beta' }]).text;
  assert.equal(rendered, 'U.S. Policy and C\u030capek’s Plays, e.g. Roe v. Wade');
});

await check('MLA and Chicago author-date put a comma after the first of two editors, whose name is turned round', async () => {
  const sources = [{ id: 'two', type: 'book', title: 'Letters', publisher: 'Pub', editor: [{ family: 'Doe', given: 'Jane' }, { family: 'Roe', given: 'Kim' }], issued: { 'date-parts': [[2001]] } }];
  for (const styleId of ['mla', 'chicago-author-date']) {
    const { bibliography } = await renderManuscriptCitations('See [@two].', { sources, styleId });
    assert.ok(bibliography[0].text.startsWith('Doe, Jane, and Kim Roe'), `${styleId}: ${bibliography[0].text}`);
  }
});

await check('a footnote nobody refers to does not take the full citation from a note that is printed', async () => {
  const sources = [
    { id: 'moby', 'citation-key': 'm', type: 'book', title: 'Moby-Dick', author: [{ family: 'Melville', given: 'Herman' }], issued: { 'date-parts': [[1851]] }, publisher: 'Harper', 'publisher-place': 'New York' },
    { id: 'walden', 'citation-key': 'w', type: 'book', title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] }, publisher: 'Ticknor', 'publisher-place': 'Boston' },
  ];
  const notes = async (text, more = {}) => (await renderManuscriptCitations(text, { styleId: 'chicago-note-bibliography', sources, ...more })).citations.map((c) => c.text);
  const FULL = /^Herman Melville, Moby-Dick \(New York: Harper, 1851\), 5\.?$/;
  // Written above the text, below it, and between two notes.
  const [, above] = await notes('[^old]: Cut: [@m, 5].\n\nThe whale [@m, 5].'); assert.match(above, FULL);
  const [below] = await notes('The whale [@m, 5].\n\n[^old]: Cut: [@m, 5].'); assert.match(below, FULL);
  const [, , after] = await notes('The whale [@m, 5].\n\n[^old]: Cut: [@w].\n\nAgain [@m, 5].'); assert.equal(after, 'Ibid.', 'and it does not come between two notes');
  const read = await notes('First.[^old]\n\n[^old]: Kept: [@m, 5].\n\nThe whale [@m, 5].'); assert.equal(read[1], 'Ibid.', 'one that is referred to counts as before');
  // From chapter to chapter, in the export.
  await withTempDir(async (dir) => {
    const { chapterPlans } = await prepareManuscriptCitations(dir, { chapters: [{ rawText: 'One.\n\n[^old]: Cut: [@m, 5].' }, { rawText: 'The whale [@m, 5].' }] }, { citationStyle: 'chicago-note-bibliography', sources });
    assert.match([...chapterPlans.values()][1].citations[0].text, FULL);
  });
  // In a style with numbers it takes none from the works that are read, and is counted after them.
  const styleXml = `<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>Numbers</title></info>
    <citation><layout prefix="[" suffix="]" delimiter=", "><text variable="citation-number"/></layout></citation>
    <bibliography><sort><key variable="citation-number"/></sort><layout><text variable="citation-number" suffix=". "/><text variable="title"/></layout></bibliography></style>`;
  const numbered = await renderManuscriptCitations('One.\n\n[^old]: Cut: [@w].\n\nThe whale [@m].', { styleId: 'numbers', styleXml, sources });
  assert.equal(numbered.citations[1].text, '[1]');
  assert.deepEqual(numbered.bibliography.map((b) => b.text), ['1. Moby-Dick', '2. Walden']);
  await withTempDir(async (dir) => {
    await saveCustomStyle(dir, { id: 'numbers', xml: styleXml });
    const { chapterPlans, works } = await prepareManuscriptCitations(dir, { chapters: [{ rawText: 'One.\n\n[^old]: Cut: [@w].' }, { rawText: 'The whale [@m].' }] }, { citationStyle: 'numbers', sources });
    assert.equal([...chapterPlans.values()][1].citations[0].text, '[1]');
    assert.deepEqual(works.map((b) => b.text), ['1. Moby-Dick', '2. Walden']);
  });
});

await check('a footnote written about in a comment, in code or in a quotation is no footnote, and does not move Ibid.', async () => {
  const sources = [
    { id: 'alpha', type: 'book', title: 'Alpha Book', author: [{ family: 'Ada', given: 'M.' }], issued: { 'date-parts': [[2001]] } },
    { id: 'beta', type: 'book', title: 'Beta Book', author: [{ family: 'Bram', given: 'J.' }], issued: { 'date-parts': [[2002]] } },
  ];
  const tail = '\n\nFirst [@alpha, 1].\n\nThen[^n].\n\n[^n]: Later [@alpha, 2].\n';
  for (const head of ['<!-- see [^n] -->', 'Write `[^n]` for one.', '```\n[^n]\n[^n]: As in this.\n```', '> [^n]: Somebody else’s note.', '- [^n]: One in a list.']) {
    const { citations } = await renderManuscriptCitations(head + tail, { sources, styleId: 'chicago-note-bibliography' });
    const [body, note] = [false, true].map((x) => citations.find((c) => c.inFootnote === x));
    assert.ok(body?.text.startsWith('M. Ada, Alpha Book'), `${head}: ${body?.text}`);
    assert.ok(note?.text.startsWith('Ibid.'), `${head}: ${note?.text}`);
  }
  // What stands in a footnote is still one, and a reference in a quotation still counts.
  const quoted = await renderManuscriptCitations('> He says so.[^n]\n\nThen [@alpha, 2].\n\n[^n]: First [@alpha, 1].\n', { sources, styleId: 'chicago-note-bibliography' });
  assert.ok(quoted.citations.find((c) => !c.inFootnote).text.startsWith('Ibid.'));
});

await check('title case leaves vs., etc. and et al. small, and knows letters whose accent is written apart', async () => {
  const styleOf = (how) => `<?xml version="1.0" encoding="utf-8"?><style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>T</title><id>http://example.org/t</id></info><citation><layout><text variable="title" text-case="${how}"/></layout></citation></style>`;
  const set = (title, how) => createCslProcessor({ styleXml: styleOf(how), styleId: how, sources: [{ id: 't', type: 'book', title }], citedIds: ['t'] }).formatCitationCluster([{ key: 't' }]).text;
  assert.equal(set('man vs. nature, letters etc. and the school of smith et al. today', 'title'), 'Man vs. Nature, Letters etc. and the School of Smith et al. Today');
  assert.equal(set('the u.s.’s part in it, cf. vol. two', 'title'), 'The U.S.’s Part in It, cf. Vol. Two');
  assert.equal(set('the e\u0301.u. at work', 'title'), 'The E\u0301.U. at Work');
  assert.equal(set('Walks A\u0300 Paris', 'sentence'), 'Walks a\u0300 paris');
  assert.equal(set('Letters etc. The later years', 'title'), 'Letters etc. The Later Years');
  assert.equal(set('Letters etc. The later years', 'sentence'), 'Letters etc. The later years');
});

await check('two works of one author never shorten to the same title', async () => {
  const by = [{ family: 'Vance', given: 'Eleanor' }], styleXml = await fs.readFile(new URL('../server/scholar/styles/chicago-note-bibliography.csl', import.meta.url), 'utf8');
  const notes = (titles, more = {}) => {
    const sources = titles.map((title, i) => ({ id: 's' + i, type: 'book', title, author: by, ...(more[i] || {}) }));
    const engine = createCslProcessor({ styleXml, styleId: 'chicago-note-bibliography', sources, citedIds: sources.map((s) => s.id) });
    for (const s of sources) engine.formatCitationCluster([{ key: s.id }]);
    engine.formatCitationCluster([{ key: 'nobody' }, { key: 's0' }]);
    return sources.map((s) => engine.formatCitationCluster([{ key: s.id }]).text.replace(/^Vance, /, '').replace(/\.$/, ''));
  };
  const LONG = 'The Collected Letters and Papers of the Northern Harbour Masters', OTHER = 'The Collected Letters and Diaries of the Southern Harbour Masters';
  assert.deepEqual(notes([LONG, OTHER]), ['The Collected Letters and Papers', 'The Collected Letters and Diaries']);
  assert.deepEqual(notes([LONG]), ['The Collected Letters'], 'alone it stays short');
  assert.deepEqual(notes(['Tides: The Early Years', 'Tides: The Later Years']), ['Tides: The Early Years', 'Tides: The Later Years']);
  assert.deepEqual(notes([LONG, OTHER], { 0: { 'title-short': 'The Collected Letters' } }), ['The Collected Letters', 'The Collected Letters and Diaries'], 'a short title of yours stays');
});

// What each built-in style prints of a source, in the text and in the list at the end.
async function printed(styleId, item, locator = '') {
  const styleXml = await fs.readFile(new URL(`../server/scholar/styles/${styleId}.csl`, import.meta.url), 'utf8');
  const r = renderManuscriptCitationsSync(`So it is said [@${item.id}${locator}].`, { sources: new Map([[item.id, item]]), styleId, styleXml });
  return [r.citations[0].html, r.bibliography[0]?.html ?? null];
}

await check('a newspaper is cited with its day, a web page with its address, and an unsigned piece as a piece', async () => {
  const storm = { id: 'storm', type: 'article-newspaper', title: 'The Storm at Dover', 'container-title': 'The Times', issued: { 'date-parts': [[1901, 3, 4]] } };
  assert.deepEqual(await printed('chicago-note-bibliography', storm, ', 5'), ['“The Storm at Dover,” <i>The Times</i>, March 4, 1901, 5.', '“The Storm at Dover.” <i>The Times</i>, March 4, 1901.']);
  assert.deepEqual(await printed('chicago-author-date', storm, ', 5'), ['(<i>The Times</i> 1901, 5)', '<i>The Times</i>. 1901. “The Storm at Dover.” March 4.']);
  assert.deepEqual(await printed('apa', storm, ', 5'), ['(“The Storm at Dover,” 1901, p. 5)', 'The Storm at Dover. (1901, March 4). <i>The Times</i>.']);
  assert.deepEqual(await printed('mla', storm, ', 5'), ['(“The Storm at Dover” 5)', '“The Storm at Dover.” <i>The Times</i>, 4 Mar. 1901.']);

  const page = { id: 'page', type: 'webpage', title: 'How whales sleep', 'container-title': 'Sea Museum', issued: { 'date-parts': [[2019, 5, 2]] }, URL: 'https://example.org/sleep' };
  assert.deepEqual(await printed('chicago-note-bibliography', page), ['“How whales sleep,” Sea Museum, May 2, 2019, https://example.org/sleep.', '“How whales sleep.” Sea Museum, May 2, 2019. https://example.org/sleep.']);
  assert.deepEqual(await printed('chicago-author-date', page), ['(“How whales sleep” 2019)', '“How whales sleep.” 2019. Sea Museum. May 2. https://example.org/sleep.']);
  assert.deepEqual(await printed('apa', page), ['(<i>How whales sleep</i>, 2019)', '<i>How whales sleep</i>. (2019, May 2). Sea Museum. https://example.org/sleep']);
  assert.deepEqual(await printed('mla', page), ['(“How whales sleep”)', '“How whales sleep.” <i>Sea Museum</i>, 2 May 2019, https://example.org/sleep.']);

  const undated = { id: 'about', type: 'webpage', title: 'About the Archive', author: [{ literal: 'Sea Museum' }], accessed: { 'date-parts': [[2020, 6, 1]] }, URL: 'https://example.org/about' };
  assert.deepEqual(await printed('chicago-note-bibliography', undated), ['Sea Museum, “About the Archive,” accessed June 1, 2020, https://example.org/about.', 'Sea Museum. “About the Archive.” Accessed June 1, 2020. https://example.org/about.']);
  assert.equal((await printed('apa', undated))[1], 'Sea Museum. (n.d.). <i>About the Archive</i>. https://example.org/about');
  assert.equal((await printed('mla', undated))[1], 'Sea Museum. “About the Archive.” https://example.org/about. Accessed 1 June 2020.');

  const whale = { id: 'whale', type: 'entry-encyclopedia', title: 'Whale', 'container-title': 'Encyclopaedia Britannica', edition: '11', issued: { 'date-parts': [[1911]] } };
  assert.deepEqual(await printed('chicago-author-date', whale), ['(“Whale” 1911)', '“Whale.” 1911. In <i>Encyclopaedia Britannica</i>. 11th ed.']);
  assert.equal((await printed('mla', whale))[0], '(“Whale”)');

  // A book is cited as before, and a whole summer is told once.
  const book = { id: 'beowulf', type: 'book', title: 'Beowulf', publisher: 'Norton', issued: { 'date-parts': [[2000]] }, URL: 'https://example.org/beowulf' };
  assert.deepEqual(await printed('chicago-note-bibliography', book), ['<i>Beowulf</i> (Norton, 2000).', '<i>Beowulf</i>. Norton, 2000.']);
  assert.deepEqual(await printed('mla', book), ['(<i>Beowulf</i>)', '<i>Beowulf</i>. Norton, 2000.']);
  const summer = { ...storm, issued: { 'date-parts': [[1899, 7, 1], [1899, 8, 2]] } };
  assert.equal((await printed('apa', summer))[1], 'The Storm at Dover. (1899, July 1–August 2). <i>The Times</i>.');
  assert.equal((await printed('apa', { ...storm, issued: { literal: 'Spring 1901' } }))[1], 'The Storm at Dover. (Spring 1901). <i>The Times</i>.');
});

await check('chapters, theses, reports, volumes and series stand as each manual sets them', async () => {
  const y = (n) => ({ 'date-parts': [[n]] }), who = (family, given) => ({ family, given });
  const list = async (item) => Object.fromEntries(await Promise.all([['notes', 'chicago-note-bibliography'], ['dates', 'chicago-author-date'], ['mla', 'mla'], ['apa', 'apa']].map(async ([k, s]) => [k, (await printed(s, item))[1]])));
  const chapter = { id: 'c', type: 'chapter', title: 'Learning to Read', author: [who('Clanchy', 'Michael T.')], 'container-title': 'Studies in Reading', editor: [who('Brooks', 'Greg'), who('Pugh', 'A. K.')], volume: '2', page: '33–39', publisher: 'University of Reading', 'publisher-place': 'Reading', issued: y(1984) };
  assert.deepEqual(await list(chapter), {
    notes: 'Clanchy, Michael T. “Learning to Read.” In <i>Studies in Reading</i>, vol. 2, edited by Greg Brooks and A. K. Pugh, 33–39. Reading: University of Reading, 1984.',
    dates: 'Clanchy, Michael T. 1984. “Learning to Read.” In <i>Studies in Reading</i>, vol. 2, edited by Greg Brooks and A. K. Pugh, 33–39. Reading: University of Reading.',
    mla: 'Clanchy, Michael T. “Learning to Read.” <i>Studies in Reading</i>, edited by Greg Brooks and A. K. Pugh, vol. 2, University of Reading, 1984, pp. 33–39.',
    apa: 'Clanchy, M. T. (1984). Learning to Read. In G. Brooks &amp; A. K. Pugh (Eds.), <i>Studies in Reading</i> (Vol. 2, pp. 33–39). University of Reading.',
  });
  const thesis = { id: 't', type: 'thesis', title: 'Restaging Jean Bodin', author: [who('Blair', 'Ann')], genre: 'PhD diss.', publisher: 'Princeton University', issued: y(1990) };
  assert.equal((await printed('chicago-note-bibliography', thesis, ', 5'))[0], 'Ann Blair, “Restaging Jean Bodin” (PhD diss., Princeton University, 1990), 5.');
  assert.deepEqual(await list(thesis), {
    notes: 'Blair, Ann. “Restaging Jean Bodin.” PhD diss., Princeton University, 1990.', dates: 'Blair, Ann. 1990. “Restaging Jean Bodin.” PhD diss., Princeton University.',
    mla: 'Blair, Ann. <i>Restaging Jean Bodin</i>. 1990. Princeton University, PhD diss.', apa: 'Blair, A. (1990). <i>Restaging Jean Bodin</i> [PhD diss., Princeton University].',
  });
  // A report's number, also where an earlier import kept it as an issue.
  for (const at of ['number', 'issue']) assert.deepEqual(await list({ id: 'r', type: 'report', title: 'How Much', author: [who('Landauer', 'Thomas')], [at]: 'TM-86-12', publisher: 'Bell', issued: y(1986) }), {
    notes: 'Landauer, Thomas. <i>How Much</i>. TM-86-12. Bell, 1986.', dates: 'Landauer, Thomas. 1986. <i>How Much</i>. TM-86-12. Bell.',
    mla: 'Landauer, Thomas. <i>How Much</i>. No. TM-86-12, Bell, 1986.', apa: 'Landauer, T. (1986). <i>How Much</i> (No. TM-86-12). Bell.',
  });
  const plato = { id: 'p', type: 'book', title: 'Dialogues', author: [{ literal: 'Plato' }], translator: [who('Jowett', 'Benjamin')], edition: '3', volume: '1', 'collection-title': 'Old Books', 'collection-number': '7', publisher: 'Clarendon Press', 'publisher-place': 'Oxford', issued: y(1892) };
  assert.equal((await printed('chicago-note-bibliography', plato, ', 275a'))[0], 'Plato, <i>Dialogues</i>, trans. Benjamin Jowett, 3rd ed., vol. 1 (Oxford: Clarendon Press, 1892), 275a.');
  assert.deepEqual(await list(plato), {
    notes: 'Plato. <i>Dialogues</i>. Translated by Benjamin Jowett. 3rd ed. Vol. 1. Old Books 7. Oxford: Clarendon Press, 1892.', dates: 'Plato. 1892. <i>Dialogues</i>. Translated by Benjamin Jowett. 3rd ed. Vol. 1. Old Books 7. Oxford: Clarendon Press.',
    mla: 'Plato. <i>Dialogues</i>. Translated by Benjamin Jowett, 3rd ed., vol. 1, Clarendon Press, 1892. Old Books 7.', apa: 'Plato. (1892). <i>Dialogues</i> (B. Jowett, Trans.; 3rd ed., Vol. 1). Clarendon Press.',
  });
  // A journal with and without volumes, three authors, and a title with marks of its own.
  const paper = { id: 'j', type: 'article-journal', title: 'Notes on “Quoted” Titles', author: [who('Roe', 'Ann'), who('Poe', 'Bo'), who('Doe', 'Cy')], 'container-title': 'Signs', volume: '9', issue: '4', page: '1–8', issued: y(1989) };
  assert.deepEqual(await list(paper), {
    notes: 'Roe, Ann, Bo Poe, and Cy Doe. “Notes on ‘Quoted’ Titles.” <i>Signs</i> 9, no. 4 (1989): 1–8.', dates: 'Roe, Ann, Bo Poe, and Cy Doe. 1989. “Notes on ‘Quoted’ Titles.” <i>Signs</i> 9 (4): 1–8.',
    mla: 'Roe, Ann, et al. “Notes on ‘Quoted’ Titles.” <i>Signs</i>, vol. 9, no. 4, 1989, pp. 1–8.', apa: 'Roe, A., Poe, B., &amp; Doe, C. (1989). Notes on “Quoted” Titles. <i>Signs</i>, <i>9</i>(4), 1–8.',
  });
  const { volume, ...single } = paper, alone = await list(single); assert.ok(alone.notes.includes('<i>Signs</i>, no. 4 (1989): 1–8.') && alone.dates.includes('<i>Signs</i>, no. 4: 1–8.'), JSON.stringify(alone));
});

await check('a report without a number, numbers that bring their word along, and quotation marks that close together or belong to another language', async () => {
  const lines = async (style, item) => (await printed(style, { id: 'x', author: [{ family: 'Roe', given: 'Ann' }], issued: { 'date-parts': [[1986]] }, ...item })), line = async (...a) => (await lines(...a))[1];
  const report = { type: 'report', title: 'How Much', publisher: 'Bell' }, book = { type: 'book', title: 'Old', volume: 'Vol. 2', publisher: 'P' };
  assert.equal(await line('apa', { ...report, genre: 'Technical Memorandum' }), 'Roe, A. (1986). <i>How Much</i> (Technical Memorandum). Bell.');
  assert.equal(await line('apa', { ...report, number: 'No. 12' }), 'Roe, A. (1986). <i>How Much</i> (No. 12). Bell.'); assert.equal(await line('mla', { ...report, number: 'No. 12' }), 'Roe, Ann. <i>How Much</i>. No. 12, Bell, 1986.');
  assert.equal(await line('apa', book), 'Roe, A. (1986). <i>Old</i> (Vol. 2). P.'); assert.equal(await line('chicago-note-bibliography', book), 'Roe, Ann. <i>Old</i>. Vol. 2. P, 1986.');
  for (const [title, bib, note] of [
    ['What Is “Art”', '“What Is ‘Art.’”', '“What Is ‘Art,’”'], ['What Is “Art?”', '“What Is ‘Art?’”', '“What Is ‘Art?’”'],
    ['Goethes „Faust“ und Gretchen', '“Goethes „Faust“ und Gretchen.”', '“Goethes „Faust“ und Gretchen,”'],
    ['A “‘Nested’ Case”', '“A ‘“Nested” Case.’”', '“A ‘“Nested” Case,’”'], ['For the Readers’', '“For the Readers’.”', '“For the Readers’,”'],
  ]) {
    const paper = { type: 'article-journal', title, 'container-title': 'Signs', volume: '9' };
    assert.deepEqual(await lines('chicago-note-bibliography', paper), [`Ann Roe, ${note} <i>Signs</i> 9 (1986).`, `Roe, Ann. ${bib} <i>Signs</i> 9 (1986).`]);
    assert.equal(await line('mla', paper), `Roe, Ann. ${bib} <i>Signs</i>, vol. 9, 1986.`);
  }
});

await check('unsigned pieces stand in the list by their first letter, not by their quotation marks', async () => {
  const sources = [
    { id: 'z', type: 'entry-encyclopedia', title: 'Whale', 'container-title': 'Britannica', issued: { 'date-parts': [[1911]] } },
    { id: 'y', type: 'entry-encyclopedia', title: 'Whale oil', 'container-title': 'Britannica', issued: { 'date-parts': [[1911]] } },
    { id: 'b', type: 'book', title: 'Beowulf', issued: { 'date-parts': [[2000]] } },
    { id: 's', type: 'book', title: 'Sea', author: [{ family: 'Smith', given: 'Ada' }], issued: { 'date-parts': [[2001]] } },
  ];
  for (const styleId of ['chicago-author-date', 'chicago-note-bibliography', 'apa', 'mla']) {
    const styleXml = await fs.readFile(new URL(`../server/scholar/styles/${styleId}.csl`, import.meta.url), 'utf8');
    const r = renderManuscriptCitationsSync('[@y; @z; @s; @b]', { sources: new Map(sources.map((s) => [s.id, s])), styleId, styleXml });
    assert.deepEqual(r.bibliography.map((e) => e.id), ['b', 's', 'z', 'y'], styleId);
  }
});

await check('what stands in the author’s place is printed once, and a work the style does not list leaves no empty line', () => {
  const styleXml = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0">
  <info><title>Reference works</title><id>http://example.org/reference-works</id></info>
  <macro name="edition"><group delimiter=" "><number variable="edition" form="ordinal"/><label variable="edition" form="short"/></group></macro>
  <macro name="whole"><group delimiter=", ">
    <text variable="container-title" font-style="italic"/><text macro="edition"/>
    <date variable="issued"><date-part name="year"/></date>
  </group></macro>
  <macro name="title"><choose>
    <if variable="container-title"><text variable="title" quotes="true"/></if>
    <else><text variable="title" font-style="italic"/></else>
  </choose></macro>
  <citation><layout suffix="."><group delimiter=", ">
    <names variable="author"><name/><substitute><text macro="whole"/></substitute></names>
    <text macro="title"/><text macro="whole"/>
  </group></layout></citation>
  <bibliography><layout suffix="."><choose><if type="entry-encyclopedia"/><else><text variable="title"/></else></choose></layout></bibliography>
</style>`;
  const whale = { id: 'whale', type: 'entry-encyclopedia', title: 'Whale', 'container-title': 'Britannica', edition: '11', issued: { 'date-parts': [[1911]] } };
  const signed = { ...whale, id: 'signed', author: [{ family: 'Smith', given: 'Ada' }] };
  const book = { id: 'book', type: 'book', title: 'Sea', author: [{ family: 'Lee', given: 'Jo' }] };
  const r = renderManuscriptCitationsSync('[@whale] [@signed] [@book]', { sources: new Map([whale, signed, book].map((s) => [s.id, s])), styleId: 'reference-works', styleXml });
  assert.deepEqual(r.citations.map((c) => c.html), ['<i>Britannica</i>, 11th ed., 1911, “Whale.”', 'Ada Smith, “Whale,” <i>Britannica</i>, 11th ed., 1911.', 'Jo Lee, <i>Sea</i>.']);
  assert.deepEqual(r.bibliography.map((e) => e.text), ['Sea.']);

  // Of a date there, the year and then the day; and a date in words where the style only shortens the month
  const dated = styleXml.replace(/<citation>[\s\S]*<\/citation>/, `<citation><layout><names variable="author"><name/><substitute><group delimiter=", ">
    <date variable="issued"><date-part name="year"/></date><date variable="issued"><date-part name="month"/><date-part name="day" prefix=" "/></date>
  </group></substitute></names><date variable="issued" form="text" prefix=" / "><date-part name="month" form="short"/></date></layout></citation>`);
  const say = (item) => renderManuscriptCitationsSync(`[@${item.id}]`, { sources: new Map([[item.id, item]]), styleId: 'dated', styleXml: dated }).citations[0].text;
  assert.equal(say({ ...whale, issued: { 'date-parts': [[1901, 3, 4]] } }), '1901, March 4');
  assert.equal(say({ ...book, issued: { literal: 'Spring 1901' } }), 'Jo Lee / Spring 1901');
});

await check('a short title that begins with the author does not name the author twice', () => {
  const emerson = [{ family: 'Emerson', given: 'Ralph Waldo' }];
  assert.equal(shortTitleAlone('Emerson, Essays', 'Essays', emerson), 'Essays');
  assert.equal(shortTitleAlone('Ralph Waldo Emerson, Essays', 'Essays: First Series', emerson), 'Essays');
  assert.equal(shortTitleAlone('Emerson, Mind on Fire', 'Emerson, Mind on Fire: A Life', emerson), 'Emerson, Mind on Fire');
  assert.equal(shortTitleAlone('Moby-Dick', 'Moby-Dick; or, The Whale', emerson), 'Moby-Dick');
  assert.equal(shortTitleAlone(undefined, 'Essays', undefined), '');
});

await check('pages are shortened as each style shortens them, and only pages', async () => {
  const said = (page, format) => formatPageRanges(page, format);
  assert.deepEqual(['3-10', '71–72', '100–104', '107–8', '321-25', '1087-1089', '1496-1504', '11564-11615'].map((x) => said(x, 'chicago-16')), ['3–10', '71–72', '100–104', '107–8', '321–25', '1087–89', '1496–504', '11564–615']);
  assert.equal(said('1496–1504', 'chicago'), '1496–1504');
  assert.deepEqual(['103-104', '395-401', '1159–1168'].map((x) => said(x, 'minimal-two')), ['103–04', '395–401', '1159–68']);
  assert.deepEqual(['321-25', '3, 304–345'].map((x) => said(x, 'expanded')), ['321–325', '3, 304–345']);
  for (const kept of ['e102–e109', '345–304', '275a–275b', 'xii–xv', '12:304–12:345', '9–A', '1,159–1,168']) assert.equal(said(kept, 'chicago-16'), kept);
  assert.equal(said('304-345', ''), '304–345'); assert.equal(said('304 – 345', 'chicago-16'), '304–45');
  const goody = { id: 'goody', type: 'article-journal', title: 'Letters', author: [{ family: 'Goody', given: 'Jack' }], 'container-title': 'Studies', volume: '5', issued: { 'date-parts': [[1963]] }, page: '304-345' };
  for (const [styleId, pages] of [['chicago-note-bibliography', '304–45'], ['chicago-author-date', '304–45'], ['mla', '304–45'], ['apa', '304–345']]) {
    const [entry] = renderManuscriptCitationsSync('[@goody]', { sources: new Map([['goody', goody]]), styleId, styleXml: await fs.readFile(new URL(`../server/scholar/styles/${styleId}.csl`, import.meta.url), 'utf8') }).bibliography;
    assert.ok(new RegExp(`(?<!\\d)${pages}(?!\\d)`).test(entry.text), `${styleId}: ${entry.text}`);
  }
});

await check('a note begins with a capital, and words in the middle of your own note do not', async () => {
  const ong = { id: 'ong', type: 'book', title: 'Orality', author: [{ family: 'Ong', given: 'Walter' }] }, styleXml = await fs.readFile(new URL('../server/scholar/styles/chicago-note-bibliography.csl', import.meta.url), 'utf8');
  const { citations: [first, own] } = renderManuscriptCitationsSync('A store [see @ong, 78; cf. @ong, 80]. Mine.[^a]\n\n[^a]: On this [see @ong, 90].', { sources: new Map([['ong', ong]]), styleId: 'chicago-note-bibliography', styleXml });
  assert.match(first.text, /^See Walter Ong, .*; cf\. /);
  assert.match(own.text, /^\(?see /);
});

if (failed > 0) {
  console.log(`scholar-citations: ${failed} failed`);
  process.exit(1);
}
console.log('scholar-citations: all passed');
