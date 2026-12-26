import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';

import {
  createSource,
  deleteSource,
  formatSourcePickerRow,
  getSource,
  listSources,
  sourceFromWork,
  stripInternalFields,
  updateSource,
} from '../server/scholar/sources.mjs';
import {
  detectFormat,
  exportSources,
  importSourcesFromText,
  parseBibtex,
  parseCslJson,
  parseRis,
  serializeBibtex,
  serializeCslJson,
  serializeRis,
} from '../server/scholar/formats.mjs';
import {
  importZoteroDirectory,
  importZoteroZip,
  parseZoteroRdf,
} from '../server/scholar/zotero.mjs';

import { invalidateFallbackSourcesCache, loadFallbackSourcesMap } from '../server/export/scholar-citations.mjs';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-scholar-src-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

await check('Empty archive returns empty source list and handles CRUD cleanly', async () => {
  await withTempDir(async (archiveDir) => {
    const empty = await listSources(archiveDir);
    assert.deepEqual(empty, []);
    assert.equal(await getSource(archiveDir, 'nonexistent'), null);

    // Create a book with rich fields (not in the Library)
    const plato = await createSource(archiveDir, {
      id: 'plato-phaedrus',
      type: 'book',
      title: 'Phaedrus',
      author: 'Plato',
      translator: 'Jowett, Benjamin',
      editor: [{ family: 'Yunis', given: 'Harvey' }],
      publisher: 'Cambridge University Press',
      publisherPlace: 'Cambridge',
      issued: 2011,
      originalDate: '370 BC',
      ISBN: '978-0-521-84776-6',
      language: 'en',
      note: 'Myth of Theuth at 274b–277a.',
    });

    assert.equal(plato.id, 'plato-phaedrus');
    assert.equal(plato.type, 'book');
    assert.deepEqual(plato.author, [{ family: 'Plato' }]);
    assert.deepEqual(plato.translator, [{ family: 'Jowett', given: 'Benjamin' }]);
    assert.deepEqual(plato.editor, [{ family: 'Yunis', given: 'Harvey' }]);
    assert.deepEqual(plato.issued, { 'date-parts': [[2011]] });
    assert.deepEqual(plato['original-date'], { 'date-parts': [[-370]] });
    assert.equal(plato['publisher-place'], 'Cambridge');

    // Verify readable CSL-JSON file on disk
    const rawOnDisk = await fs.readFile(path.join(archiveDir, 'scholar', 'sources', 'plato-phaedrus.json'), 'utf8');
    const parsedOnDisk = JSON.parse(rawOnDisk);
    assert.equal(parsedOnDisk.title, 'Phaedrus');
    assert.equal(parsedOnDisk.ISBN, '978-0-521-84776-6');

    // Duplicate id rejected with 409
    await assert.rejects(
      () => createSource(archiveDir, { id: 'plato-phaedrus', title: 'Duplicate' }),
      (err) => err.statusCode === 409
    );

    // Create an article with DOI and auto-generated id
    const article = await createSource(archiveDir, {
      type: 'article-journal',
      title: 'The Art of Memory in Renaissance Cartography',
      authors: ['Okafor, Anselm', 'Ferdinand de Saussure'],
      containerTitle: 'Journal of Historical Geography',
      volume: '48',
      issue: '2',
      pages: '112–134',
      issued: '2019-06-15',
      doi: 'https://doi.org/10.1016/j.jhg.2019.01.004',
    });

    assert.equal(article.id, 'okafor-art-2019');
    assert.equal(article.DOI, '10.1016/j.jhg.2019.01.004');
    assert.equal(article['container-title'], 'Journal of Historical Geography');
    assert.deepEqual(article.author[1], {
      given: 'Ferdinand',
      'non-dropping-particle': 'de',
      family: 'Saussure',
    });

    // Filtering & usefulness ranking + picker row formatting
    const byQuery = await listSources(archiveDir, { q: 'Theuth' });
    assert.equal(byQuery.length, 1);
    assert.equal(byQuery[0].id, 'plato-phaedrus');

    const pickerRow = formatSourcePickerRow(plato);
    assert.deepEqual(pickerRow, {
      key: 'plato-phaedrus',
      id: 'plato-phaedrus',
      author: 'Plato',
      year: '2011',
      title: 'Phaedrus',
      type: 'book',
      workId: null,
    });

    // Exact key / title matches outrank note-only mentions
    await createSource(archiveDir, {
      id: 'note-mentions-phaedrus',
      title: 'Notes on Greek Rhetoric',
      note: 'Discusses Phaedrus at length.',
      issued: 2022,
    });
    const ranked = await listSources(archiveDir, { q: 'Phaedrus' });
    assert.equal(ranked[0].id, 'plato-phaedrus');
    assert.equal(ranked[1].id, 'note-mentions-phaedrus');

    const byType = await listSources(archiveDir, { type: 'article-journal' });
    assert.equal(byType.length, 1);
    assert.equal(byType[0].id, article.id);

    // Update source
    const updated = await updateSource(archiveDir, 'plato-phaedrus', {
      edition: '2nd',
      note: 'Updated note.',
    });
    assert.equal(updated.edition, '2nd');
    assert.equal(updated.note, 'Updated note.');
    assert.equal(updated.title, 'Phaedrus');

    // Reject id change on update
    await assert.rejects(
      () => updateSource(archiveDir, 'plato-phaedrus', { id: 'other-id' }),
      (err) => err.statusCode === 400
    );

    // Delete moves to archive trash instead of unlinking permanently
    const del = await deleteSource(archiveDir, 'plato-phaedrus');
    assert.equal(del.ok, true);
    assert.ok(del.trashedTo.startsWith('trash/scholar/sources/'));
    assert.equal(await getSource(archiveDir, 'plato-phaedrus'), null);
    const trashedRaw = await fs.readFile(path.join(archiveDir, del.trashedTo), 'utf8');
    assert.equal(JSON.parse(trashedRaw).id, 'plato-phaedrus');
  });
});

await check('sourceFromWork links a real seeded Library book into a CSL-JSON source', async () => {
  await withTempDir(async (archiveDir) => {
    // Copy one real seeded book's meta.json from app/dev-archive into temp archive
    const devBooksDir = path.join(APP_DIR, 'dev-archive', 'books');
    const bookDirs = await fs.readdir(devBooksDir);
    assert.ok(bookDirs.length > 0, 'Expected seeded books in dev-archive');
    const workId = bookDirs.includes('w-phaedrus') ? 'w-phaedrus' : bookDirs[0];
    const srcMeta = path.join(devBooksDir, workId, 'meta.json');
    const destBookDir = path.join(archiveDir, 'books', workId);
    await fs.mkdir(destBookDir, { recursive: true });
    await fs.copyFile(srcMeta, path.join(destBookDir, 'meta.json'));

    const first = await sourceFromWork(archiveDir, workId);
    assert.equal(first.created, true);
    assert.equal(first.source['x-alexandria'].workId, workId);
    assert.ok(first.source.title.length > 0);

    // Second call returns the existing linked source instead of duplicating
    const second = await sourceFromWork(archiveDir, workId);
    assert.equal(second.created, false);
    assert.equal(second.source.id, first.source.id);

    // Whom nobody named is not named: the bibliography begins with the title
    const meta = JSON.parse(await fs.readFile(srcMeta, 'utf8'));
    for (const [author, kept] of [['Unknown', undefined], ['unknown author ', undefined], ['Unknown, Pat', 'Unknown, Pat']]) {
      await fs.mkdir(path.join(archiveDir, 'books', 'w-nameless'), { recursive: true });
      await fs.writeFile(path.join(archiveDir, 'books', 'w-nameless', 'meta.json'), JSON.stringify({ ...meta, id: 'w-nameless', author }));
      const { source } = await sourceFromWork(archiveDir, 'w-nameless', { save: false });
      const names = JSON.stringify(source.author || []);
      assert.equal(/unknown/i.test(names), Boolean(kept), `${author} became ${names}`);
    }

    // Each of several authors is a person of their own, as an import writes them and as you may
    for (const author of ['Ana Ruiz, Bo Li', 'Ana Ruiz & Bo Li', 'Ruiz, Ana; Li, Bo']) {
      await fs.writeFile(path.join(archiveDir, 'books', 'w-nameless', 'meta.json'), JSON.stringify({ ...meta, id: 'w-nameless', author }));
      const { source } = await sourceFromWork(archiveDir, 'w-nameless', { save: false });
      assert.deepEqual(source.author, [{ given: 'Ana', family: 'Ruiz' }, { given: 'Bo', family: 'Li' }].map((n) => (author.includes(';') ? { family: n.family, given: n.given } : n)), author);
      invalidateFallbackSourcesCache(archiveDir);
      assert.deepEqual((await loadFallbackSourcesMap(archiveDir)).get('w-nameless').author.map((n) => n.family), ['Ruiz', 'Li'], 'in what is exported: ' + author);
    }

    // Unknown work returns 404
    await assert.rejects(
      () => sourceFromWork(archiveDir, 'w-does-not-exist'),
      (err) => err.statusCode === 404
    );
  });
});

await check('a book of the Library and the same book in a list you bring in are one source, whichever comes first', async () => {
  const work = async (dir, id, meta) => { await fs.mkdir(path.join(dir, 'books', id), { recursive: true }); await fs.writeFile(path.join(dir, 'books', id, 'meta.json'), JSON.stringify({ id, title: 'Walden', author: 'Henry David Thoreau', year: 1854, ...meta })); };
  const bib = (key, more = '') => `@book{${key}, title = {Walden}, author = {Thoreau, Henry David}, year = {1854}, publisher = {Ticknor and Fields}, note = {Read twice}${more}}`;
  const bring = (dir, text) => importSourcesFromText(dir, { content: text, format: 'bibtex', onDuplicate: 'complete' });
  for (const listFirst of [true, false]) await withTempDir(async (dir) => {
    await work(dir, 'w-walden', {});
    if (listFirst) await bring(dir, bib('thoreau1854'));
    const { source } = await sourceFromWork(dir, 'w-walden');
    if (!listFirst) assert.equal((await bring(dir, bib('thoreau1854'))).completed.length, 1);
    const all = await listSources(dir);
    assert.equal(all.length, 1, `one source, the list ${listFirst ? 'first' : 'second'}: ${all.map((s) => s.id)}`);
    assert.equal(all[0].id, source.id);
    assert.equal(all[0]['x-alexandria'].workId, 'w-walden');
    assert.equal(all[0].publisher, 'Ticknor and Fields');
    assert.equal(all[0].note, 'Read twice');
    assert.equal(listFirst ? all[0].id : all[0]['citation-key'], 'thoreau1854', 'the key your drafts use');
    // Brought in once more it is known, and nothing is added
    assert.equal((await bring(dir, bib('thoreau1854'))).skipped.length, 1);
    assert.equal((await listSources(dir)).length, 1);
  });
  // Another edition, another year, or two that fit equally well: nothing is guessed
  await withTempDir(async (dir) => {
    await work(dir, 'w-walden', {});
    await bring(dir, bib('other', ', edition = {Second}').replace('1854', '1971'));
    assert.equal((await sourceFromWork(dir, 'w-walden')).created, true);
    assert.equal((await listSources(dir)).length, 2);
  });
  await withTempDir(async (dir) => {
    await work(dir, 'w-walden', {});
    for (const id of ['one', 'two']) await createSource(dir, { id, type: 'book', title: 'Walden', author: [{ given: 'Henry David', family: 'Thoreau' }], issued: 1854 });
    assert.equal((await sourceFromWork(dir, 'w-walden')).created, true);
    await bring(dir, bib('three'));
    assert.equal((await listSources(dir)).length, 4, 'nor when the list comes second');
  });
});

await check('a family name of two words is whole where the book says how it is sorted', async () => {
  await withTempDir(async (dir) => {
    await fs.mkdir(path.join(dir, 'books', 'w-n'), { recursive: true });
    const said = async (author, authorSort) => { await fs.writeFile(path.join(dir, 'books', 'w-n', 'meta.json'), JSON.stringify({ id: 'w-n', title: 'N', author, authorSort })); return (await sourceFromWork(dir, 'w-n', { save: false })).source.author; };
    assert.deepEqual((await said('Gabriel García Márquez', 'García Márquez, Gabriel')).map((n) => [n.family, n.given]), [['García Márquez', 'Gabriel']]);
    assert.deepEqual((await said('Ursula K. Le Guin, Ana Ruiz', 'Le Guin, Ursula K.')).map((n) => n.family), ['Le Guin', 'Ruiz']);
    const gogh = await said('Vincent van Gogh', 'Gogh, Vincent van');
    assert.deepEqual([gogh[0]['non-dropping-particle'], gogh[0].family], ['van', 'Gogh'], 'the small word stays with the name');
    assert.equal((await said('Ana Ruiz', 'Somebody Else, Pat'))[0].family, 'Ruiz', 'not of another person');
  });
});

await check('BibTeX import & export handles macros, LaTeX accents, nested braces, editors, translators, origdate', async () => {
  const bib = `
% Sample scholarly bibliography
@string{cup = "Cambridge University Press"}
@preamble{"\\newcommand{\\noop}[1]{}"}
@comment{ignored comment block}

@book{melville1851,
  author = {Melville, Herman},
  title = {{Moby-Dick}; or, The Whale},
  publisher = {Harper \\& Brothers},
  address = {New York},
  year = {1851},
  isbn = {978-0-14-243724-7},
  note = {Chapter 42: \\emph{The Whiteness of the Whale}.}
}

@article{garcia2020,
  author = {Garc{\\'i}a M{\\'a}rquez, Gabriel and {National Library of Scotland}},
  editor = {M{\\"u}ller, Hans-J{\\"u}rgen},
  translator = {Gro{\\ss}, Klara},
  title = {Cartographies of Memory---A Study},
  journaltitle = {Review of Archival Studies},
  volume = {14},
  number = {3},
  pages = {45--78},
  year = {2020},
  month = oct,
  origdate = {1987},
  doi = {10.1234/ras.2020.45},
  publisher = cup # { Editions}
}
`;

  assert.equal(detectFormat(bib), 'bibtex');
  const parsed = parseBibtex(bib);
  assert.equal(parsed.warnings.length, 0);
  assert.equal(parsed.items.length, 2);

  const [m, g] = parsed.items;
  assert.equal(m.id, 'melville1851');
  assert.equal(m.title, 'Moby-Dick; or, The Whale');
  assert.equal(m.publisher, 'Harper & Brothers');
  assert.equal(m.note, 'Chapter 42: The Whiteness of the Whale.');

  assert.equal(g.type, 'article-journal');
  assert.equal(g.author[0].family, 'García Márquez');
  assert.equal(g.author[0].given, 'Gabriel');
  assert.deepEqual(g.author[1], { literal: 'National Library of Scotland' });
  assert.equal(g.editor[0].family, 'Müller');
  assert.equal(g.translator[0].family, 'Groß');
  assert.equal(g.title, 'Cartographies of Memory—A Study');
  assert.equal(g['container-title'], 'Review of Archival Studies');
  assert.equal(g.page, '45–78');
  assert.deepEqual(g.issued, { 'date-parts': [[2020, 10]] });
  assert.deepEqual(g['original-date'], { 'date-parts': [[1987]] });
  assert.equal(g.publisher, 'Cambridge University Press Editions');

  // Round-trip through archive + BibTeX export
  await withTempDir(async (archiveDir) => {
    const res = await importSourcesFromText(archiveDir, { content: bib, filename: 'refs.bib' });
    assert.equal(res.imported.length, 2);
    assert.equal(res.errors.length, 0);

    const exported = await exportSources(archiveDir, { format: 'bibtex' });
    assert.equal(exported.count, 2);
    const reparsed = parseBibtex(exported.content);
    assert.equal(reparsed.items.length, 2);
    assert.equal(reparsed.items.find((x) => x.id === 'melville1851').ISBN, '978-0-14-243724-7');
    assert.equal(reparsed.items.find((x) => x.id === 'garcia2020').DOI, '10.1234/ras.2020.45');
  });
});

await check('BibTeX: a chapter takes over what it names in crossref, and numbers, addresses, quotation marks and kinds stay what they are', async () => {
  const bib = String.raw`
@incollection{diver, author = {Draaisma, Douwe}, title = {The Diver}, crossref = {Metaphors}, pages = {1--20}}
@collection{metaphors, editor = {Smith, Ada and Jones, Bo}, title = {Metaphors}, subtitle = {A Reader}, publisher = {Harbour}, address = {Leiden}, year = {2000}, note = {Only of the whole}}
@article{letter, author = {Roe, Ann}, title = {A Letter}, crossref = {issue4}, year = {1972}}
@periodical{issue4, title = {The Reading Room}, volume = {9}, number = {4}, date = {1971-05}}
@book{round, title = {Round}, crossref = {round}, series = {Studies}, number = {70}, year = {1999}}
@techreport{tm, author = {Landauer, Thomas}, title = {How Much}, institution = {Bell}, number = {TM-86-12}, year = {1986}}
@misc{bush, author = {Bush, Vannevar}, title = {As We May Think}, howpublished = {\url{https://example.org/1945/as_we~may--think}}, year = {1945}}
@misc{adam, author = {Kingma, Diederik}, title = {Adam}, eprint = {1412.6980}, archivePrefix = {arXiv}, year = {2014}}
@misc{lecture, author = {Dale, Kim}, title = {A Lecture}, howpublished = {Lecture notes, Oslo}, year = {2020}}
@thesis{th, author = {Doe, Jo}, title = {Notes on ${'``'}Quoted'' and ${'`'}single' titles, and the readers' own}, type = {phdthesis}, institution = {University of Oslo}, date = {2001}}
`;
  const { items, warnings } = parseBibtex(bib), by = Object.fromEntries(items.map((x) => [x.id, x]));
  assert.deepEqual(warnings, []);
  const { diver, letter } = by;
  assert.equal(diver['container-title'], 'Metaphors: A Reader');
  assert.deepEqual([diver.title, diver.page, diver.publisher, diver['publisher-place'], diver.note], ['The Diver', '1–20', 'Harbour', 'Leiden', undefined]);
  assert.deepEqual(diver.editor.map((n) => n.family), ['Smith', 'Jones']);
  assert.deepEqual(diver.issued, { 'date-parts': [[2000]] });
  assert.deepEqual([letter['container-title'], letter.volume, letter.issue], ['The Reading Room', '9', '4']);
  assert.deepEqual(letter.issued, { 'date-parts': [[1972]] }, 'its own year');
  assert.deepEqual([by.round['collection-title'], by.round['collection-number'], by.round.issue], ['Studies', '70', undefined]);
  assert.deepEqual([by.tm.number, by.tm.issue], ['TM-86-12', undefined]);
  assert.deepEqual([by.bush.type, by.bush.URL, by.bush.publisher], ['webpage', 'https://example.org/1945/as_we~may--think', undefined]);
  assert.deepEqual([by.adam['container-title'], by.adam.URL], ['arXiv', 'https://arxiv.org/abs/1412.6980']);
  assert.deepEqual([by.lecture.type, by.lecture.publisher], ['document', 'Lecture notes, Oslo']);
  assert.equal(by.th.title, 'Notes on “Quoted” and ‘single’ titles, and the readers\' own');
  assert.equal(by.th.genre, 'PhD thesis');
  // Out and in again, nothing is lost.
  const again = Object.fromEntries(parseBibtex(serializeBibtex(items)).items.map((x) => [x.id, x]));
  assert.deepEqual([again.round['collection-number'], again.tm.number, again.letter.issue], ['70', 'TM-86-12', '4']);
  assert.deepEqual([again.diver['container-title'], again.diver.publisher, again.bush.URL], ['Metaphors: A Reader', 'Harbour', by.bush.URL]);
});

await check('BibTeX: an address is whole, the words before it are no publisher, what has a publisher keeps it, and a date is inherited whole', async () => {
  const { items } = parseBibtex(String.raw`
@misc{under, title = {T}, howpublished = {\url{https://a.org/x{\_}y}}, year = {2020}}
@misc{wiki, title = {T}, howpublished = {{\tt https://a.org/Foo\_(bar)}.}, year = {2020}}
@misc{ieee, title = {T}, howpublished = {[Online]. Available: \url{https://a.org/z}}, year = {2020}}
@misc{notes, title = {T}, howpublished = {Lecture notes, Oslo. Available at: \url{https://a.org/n}}, year = {2020}}
@misc{film, title = {The Shining}, publisher = {Warner}, url = {\url{https://a.org/film}}, year = {1980}}
@misc{see, title = {T}, note = {See also https://a.org/critique for more}, year = {2020}}
@article{own, title = {A}, crossref = {issue}, year = {1972}}
@article{theirs, title = {B}, crossref = {issue}}
@periodical{issue, title = {Room}, year = {1971}, month = may}`);
  const by = Object.fromEntries(items.map((x) => [x.id, x])), told = (id) => [by[id].type, by[id].URL, by[id].publisher];
  assert.deepEqual(told('under'), ['webpage', 'https://a.org/x_y', undefined]);
  assert.deepEqual(told('wiki'), ['webpage', 'https://a.org/Foo_(bar)', undefined]);
  assert.deepEqual(told('ieee'), ['webpage', 'https://a.org/z', undefined]);
  assert.deepEqual(told('notes'), ['document', 'https://a.org/n', 'Lecture notes, Oslo']);
  assert.deepEqual(told('film'), ['document', 'https://a.org/film', 'Warner']);
  assert.deepEqual(told('see'), ['document', undefined, undefined]);
  assert.deepEqual([by.own.issued, by.theirs.issued], [{ 'date-parts': [[1972]] }, { 'date-parts': [[1971, 5]] }]);
});

await check('BibTeX: the field for an address is kept as it stands, and a publisher keeps its first word', async () => {
  const one = (fields) => parseBibtex(`@misc{x, title = {T}, year = {2020}, ${fields}}`).items[0];
  for (const url of ['https://en.wikipedia.org/wiki/Apple_Inc.', 'www.a.org/go?u=https://b.org/x', 'https://a.org/my file.pdf', 'https://a.org/a)']) assert.equal(one(`url = {${url}}`).URL, url);
  for (const publisher of ['Online Press', 'URL Books', 'Online Computer Library Center']) assert.equal(one(`howpublished = {${publisher}}`).publisher, publisher);
  assert.equal(one(String.raw`howpublished = {NASA (\url{https://a.org/n})}`).publisher, 'NASA');
  const from = Date.now(); assert.equal(one(`howpublished = {https://a.org/x${')'.repeat(50000)}}`).URL, 'https://a.org/x'); assert.ok(Date.now() - from < 1500, `${Date.now() - from} ms`);
});

await check('RIS import & export handles multi-record files, ISBN vs ISSN, editors, translators, pages', async () => {
  const ris = [
    'TY  - JOUR',
    'ID  - yates-1966',
    'TI  - The Art of Memory',
    'AU  - Yates, Frances A.',
    'ED  - Gombrich, Ernst',
    'A4  - Lefevre, Claire',
    'JO  - Journal of the Warburg and Courtauld Institutes',
    'VL  - 29',
    'IS  - 1',
    'SP  - 101',
    'EP  - 125',
    'PY  - 1966',
    'DA  - 1966/05/12/',
    'DO  - 10.2307/750712',
    'SN  - 0075-4390',
    'KW  - memory arts',
    'KW  - renaissance',
    'AB  - A study of classical mnemonics',
    '  and their architectural loci.',
    'ER  - ',
    '',
    'TY  - BOOK',
    'TI  - Urn-Burial',
    'AU  - Browne, Thomas',
    'PB  - Hen. Brome',
    'CY  - London',
    'PY  - 1658',
    'SN  - 978-0-14-043106-3',
    'ER  - ',
  ].join('\r\n');

  assert.equal(detectFormat(ris), 'ris');
  const parsed = parseRis(ris);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].ISSN, '0075-4390');
  assert.equal(parsed.items[0].ISBN, undefined);
  assert.equal(parsed.items[0].page, '101–125');
  assert.equal(parsed.items[0].translator[0].family, 'Lefevre');
  assert.equal(parsed.items[0].abstract, 'A study of classical mnemonics and their architectural loci.');
  assert.equal(parsed.items[1].ISBN, '978-0-14-043106-3');

  const serialized = serializeRis(parsed.items);
  const reparsed = parseRis(serialized);
  assert.equal(reparsed.items.length, 2);
  assert.equal(reparsed.items[0].DOI, '10.2307/750712');
  assert.equal(reparsed.items[1].publisher, 'Hen. Brome');
});

await check('CSL-JSON import handles duplicates (rename/skip/overwrite) and strips internal fields on export', async () => {
  await withTempDir(async (archiveDir) => {
    const json = JSON.stringify([
      {
        id: 'emerson-circles',
        type: 'chapter',
        title: 'Circles',
        'container-title': 'Essays: First Series',
        author: [{ family: 'Emerson', given: 'Ralph Waldo' }],
        issued: { 'date-parts': [[1841]] },
      },
    ]);

    const first = await importSourcesFromText(archiveDir, { content: json, filename: 'sources.json' });
    assert.equal(first.imported.length, 1);

    const skipped = await importSourcesFromText(archiveDir, { content: json, onDuplicate: 'skip' });
    assert.equal(skipped.imported.length, 0);
    assert.equal(skipped.skipped.length, 1);

    const renamed = await importSourcesFromText(archiveDir, { content: json, onDuplicate: 'rename' });
    assert.equal(renamed.imported.length, 1);
    assert.equal(renamed.imported[0].id, 'emerson-circles-2');

    const exp = await exportSources(archiveDir, { format: 'csl-json' });
    const outArr = JSON.parse(exp.content);
    assert.equal(outArr.length, 2);
    assert.equal(outArr[0]['x-alexandria'], undefined);
    assert.equal(stripInternalFields(first.imported[0])['x-alexandria'], undefined);
  });
});

await check('a list imported again gives a source that is here what it lacks, and changes nothing that stands there', async () => {
  await withTempDir(async (archiveDir) => {
    const first = '@book{assmann, author={Assmann, Jan}, title={Cultural Memory}, publisher={My Own Press}, year={2011}}\n@book{smith, author={Smith, Ada}, title={One}, year={2001}}\n@book{whole, author={Ong, Walter}, title={Orality}, publisher={Methuen}, address={London}, year={1982}}';
    await importSourcesFromText(archiveDir, { content: first, filename: 'a.bib' }); await updateSource(archiveDir, 'assmann', { note: 'Mine.', workId: 'w-one' });
    const again = first.replace('publisher={My Own Press}', 'publisher={Cambridge University Press}, address={Cambridge}, isbn={9780521188029}, abstract={Long}').replace('title={One}', 'title={Another}, address={Leeds}') + '\n@book{fresh, author={New, Ann}, title={A New Book}, year={2020}}';
    const r = await importSourcesFromText(archiveDir, { content: again, filename: 'a.bib', onDuplicate: 'complete' });
    assert.deepEqual(r.imported.map((s) => s.id), ['fresh']); assert.deepEqual(r.completed, [{ id: 'assmann', title: 'Cultural Memory', added: { 'publisher-place': 'Cambridge', ISBN: '9780521188029' } }]); assert.deepEqual(r.skipped.map((s) => s.id), ['smith', 'whole']);
    const s = await getSource(archiveDir, 'assmann'); assert.deepEqual([s.publisher, s['publisher-place'], s.note, s.abstract, s['x-alexandria'].workId], ['My Own Press', 'Cambridge', 'Mine.', undefined, 'w-one']);
    assert.equal((await getSource(archiveDir, 'smith'))['publisher-place'], undefined, 'another work under the same key is left alone');
    const third = await importSourcesFromText(archiveDir, { content: again, filename: 'a.bib', onDuplicate: 'complete' }); assert.deepEqual([third.imported, third.completed, third.skipped.length], [[], [], 4], 'and nothing the next time');
    const skip = await importSourcesFromText(archiveDir, { content: again.replace('year={1982}', 'year={1982}, doi={10.1/x}'), filename: 'a.bib', onDuplicate: 'skip' }); assert.equal(skip.completed.length, 0); assert.equal((await getSource(archiveDir, 'whole')).DOI, undefined);
  });
});

await check('what you emptied stays empty when its list comes in again, and an entry that stands twice in the list is one source', async () => {
  const again = (dir, content) => importSourcesFromText(dir, { content, filename: 'a.bib', onDuplicate: 'complete' });
  const reader = '@book{reader, author={Assmann, Jan}, title={A Reader}, year={2011}, publisher={CUP}, address={Cambridge}, url={https://wrong.example}}', more = reader.replace('publisher={CUP}', 'publisher={CUP}, isbn={9780521188029}');
  await withTempDir(async (dir) => {
    await again(dir, reader); await updateSource(dir, 'reader', { editor: [{ family: 'Assmann', given: 'Jan' }] }); await updateSource(dir, 'reader', { author: null }); await updateSource(dir, 'reader', { URL: '' });
    let r = await again(dir, reader); assert.deepEqual([r.imported, r.completed, r.skipped.length], [[], [], 1]);
    r = await again(dir, more); assert.deepEqual(r.completed.map((x) => x.added), [{ ISBN: '9780521188029' }]); // what was never here still comes
    const s = await getSource(dir, 'reader'); assert.deepEqual([s.author, s.URL, s.editor[0].family], [undefined, undefined, 'Assmann']); assert.deepEqual(s['x-alexandria'].emptied, ['URL', 'author']);
    for (const format of ['csl-json', 'bibtex', 'ris']) assert.ok(!(await exportSources(dir, { format })).content.includes('emptied'), format);
    await updateSource(dir, 'reader', { URL: 'https://right.example' }); assert.deepEqual((await getSource(dir, 'reader'))['x-alexandria'].emptied, ['author'], 'written again');
    // Taken away and put back by Undo, it still knows.
    const kept = await getSource(dir, 'reader'); await deleteSource(dir, 'reader'); await createSource(dir, kept); r = await again(dir, more); assert.equal(r.completed.length, 0); assert.equal((await getSource(dir, 'reader')).author, undefined);
  });
  await withTempDir(async (dir) => {
    // Kept by an earlier version: one that was changed since is left alone, one that never was is completed.
    const at = path.join(dir, 'scholar', 'sources'), old = (id, updated) => fs.writeFile(path.join(at, id + '.json'), JSON.stringify({ id, type: 'book', title: 'Title ' + id, issued: { 'date-parts': [[2011]] }, 'x-alexandria': { created: '2026-01-01T00:00:00.000Z', updated, importedFrom: 'bibtex' } }));
    await fs.mkdir(at, { recursive: true }); await old('changed', '2026-02-01T00:00:00.000Z'); await old('untouched', '2026-01-01T00:00:00.000Z');
    const list = ['changed', 'untouched'].map((id) => `@book{${id}, title={Title ${id}}, year={2011}, address={Leeds}}`).join('\n');
    let r = await again(dir, list); assert.deepEqual(r.completed.map((x) => x.id), ['untouched']); await updateSource(dir, 'changed', { note: 'Mine.' }); r = await again(dir, list); assert.equal(r.completed.length, 0, 'also after it was saved once more');
  });
  await withTempDir(async (dir) => {
    // The same person already stands in another role; and the entry stands twice in the list.
    await again(dir, '@book{a, editor={Assmann, Jan}, title={A Reader}, year={2011}}'); const twice = '@book{a, author={Assmann, J.}, title={A Reader}, year={2011}, address={Cambridge}}';
    const r = await again(dir, twice + '\n' + twice); assert.deepEqual([r.imported.length, r.completed.map((x) => x.added), r.skipped.length], [0, [{ 'publisher-place': 'Cambridge' }], 1]); assert.equal((await fs.readdir(path.join(dir, 'scholar', 'sources'))).length, 1);
  });
});

await check('Zotero directory export (RDF + files/) imports sources and copies attached files safely', async () => {
  await withTempDir(async (tmpRoot) => {
    const archiveDir = path.join(tmpRoot, 'archive');
    const zoteroDir = path.join(tmpRoot, 'zotero-export');
    await fs.mkdir(path.join(zoteroDir, 'files', '42'), { recursive: true });
    await fs.writeFile(path.join(zoteroDir, 'files', '42', 'White Whale Notes.pdf'), Buffer.from('%PDF-1.4 fake pdf content'));

    const rdf = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF
 xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:z="http://www.zotero.org/namespaces/export#"
 xmlns:dcterms="http://purl.org/dc/terms/"
 xmlns:bib="http://purl.org/net/biblio#"
 xmlns:foaf="http://xmlns.com/foaf/0.1/"
 xmlns:link="http://purl.org/rss/1.0/modules/link/"
 xmlns:dc="http://purl.org/dc/elements/1.1/"
 xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/">
  <bib:Article rdf:about="#item_1">
    <z:itemType>journalArticle</z:itemType>
    <dcterms:isPartOf>
      <bib:Journal>
        <prism:volume>12</prism:volume>
        <prism:number>4</prism:number>
        <dc:title>Maritime Studies</dc:title>
        <dc:identifier>ISSN 1234-5678</dc:identifier>
      </bib:Journal>
    </dcterms:isPartOf>
    <bib:authors>
      <rdf:Seq>
        <rdf:li>
          <foaf:Person>
            <foaf:surname>Reuss</foaf:surname>
            <foaf:givenName>Tobias</foaf:givenName>
          </foaf:Person>
        </rdf:li>
      </rdf:Seq>
    </bib:authors>
    <link:link rdf:resource="#item_2"/>
    <dc:title>Phantom Reefs of the North Atlantic</dc:title>
    <dc:date>2018</dc:date>
    <bib:pages>210-238</bib:pages>
    <dc:identifier>DOI 10.5555/maritime.2018.210</dc:identifier>
  </bib:Article>
  <z:Attachment rdf:about="#item_2">
    <z:itemType>attachment</z:itemType>
    <rdf:resource rdf:resource="files/42/White%20Whale%20Notes.pdf"/>
    <dc:title>Full Text PDF</dc:title>
    <link:type>application/pdf</link:type>
  </z:Attachment>
</rdf:RDF>`;

    await fs.writeFile(path.join(zoteroDir, 'My Library.rdf'), rdf, 'utf8');

    const res = await importZoteroDirectory(archiveDir, zoteroDir);
    assert.equal(res.format, 'zotero:zotero-rdf');
    assert.equal(res.imported.length, 1);
    assert.equal(res.errors.length, 0);

    const item = res.imported[0];
    assert.equal(item.title, 'Phantom Reefs of the North Atlantic');
    assert.equal(item['container-title'], 'Maritime Studies');
    assert.equal(item.DOI, '10.5555/maritime.2018.210');
    assert.equal(item.ISSN, '1234-5678');
    assert.equal(item['x-alexandria'].attachments.length, 1);

    const att = item['x-alexandria'].attachments[0];
    assert.equal(att.mimeType, 'application/pdf');
    assert.equal(att.title, 'Full Text PDF');
    const copiedBuf = await fs.readFile(path.join(archiveDir, att.path));
    assert.equal(copiedBuf.toString('utf8'), '%PDF-1.4 fake pdf content');
  });
});

await check('Zotero ZIP export (nested folder, BibTeX + files/) imports attachments and rejects zip-slip', async () => {
  await withTempDir(async (archiveDir) => {
    const zip = new AdmZip();
    zip.addFile(
      'ZoteroExport/library.bib',
      Buffer.from(
        `@book{browne1658,
  author = {Browne, Thomas},
  title = {Hydriotaphia, Urn-Burial},
  year = {1658},
  file = {Scan:files/9/browne.txt:text/plain;Bad:../../etc/passwd:text/plain}
}\n`,
        'utf8'
      )
    );
    zip.addFile('ZoteroExport/files/9/browne.txt', Buffer.from('What song the Syrens sang...', 'utf8'));

    const res = await importZoteroZip(archiveDir, zip.toBuffer());
    assert.equal(res.format, 'zotero:bibtex');
    assert.equal(res.imported.length, 1);
    assert.equal(res.imported[0]['x-alexandria'].attachments.length, 1);
    assert.ok(res.warnings.some((w) => w.includes('unsafe attachment path')));

    const savedAtt = res.imported[0]['x-alexandria'].attachments[0];
    const attText = await fs.readFile(path.join(archiveDir, savedAtt.path), 'utf8');
    assert.equal(attText, 'What song the Syrens sang...');

    // Hostile zip with path traversal entry must be rejected
    const hostile = new AdmZip();
    hostile.addFile('../evil.txt', Buffer.from('nope', 'utf8'));
    await assert.rejects(
      () => importZoteroZip(archiveDir, hostile.toBuffer()),
      (err) => err.statusCode === 400
    );
  });
});

await check('Regression: case-insensitive id collisions, concurrent creates, and trash-on-overwrite never lose data', async () => {
  await withTempDir(async (archiveDir) => {
    // 1. Case-insensitive id collision on Windows/macOS
    const res = await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      content: '@book{Smith2000, title={First Book}}\n@book{smith2000, title={Second Book}}',
      onDuplicate: 'rename',
    });
    assert.equal(res.imported.length, 2);
    assert.equal(res.imported[0].id, 'Smith2000');
    assert.equal(res.imported[1].id, 'smith2000-2');
    const all = await listSources(archiveDir);
    assert.equal(all.length, 2);
    assert.ok(all.some((s) => s.title === 'First Book'));
    assert.ok(all.some((s) => s.title === 'Second Book'));

    // 2. Concurrent creates with identical title/author serialize safely without overwriting
    const created = await Promise.all(
      [1, 2, 3].map((i) => createSource(archiveDir, { title: 'Same', author: 'A B', note: `n${i}` }))
    );
    const ids = new Set(created.map((c) => c.id.toLowerCase()));
    assert.equal(ids.size, 3);
    const onDisk = await listSources(archiveDir, { q: 'Same' });
    assert.equal(onDisk.length, 3);

    // 3. Overwrite moves the previous source to trash instead of destroying it
    await createSource(archiveDir, { id: 'keep-me', title: 'Mine', note: 'my long annotation' });
    await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      content: '@book{keep-me, title={Theirs}}',
      onDuplicate: 'overwrite',
    });
    const replaced = await getSource(archiveDir, 'keep-me');
    assert.equal(replaced.title, 'Theirs');
    const trashDir = path.join(archiveDir, 'trash', 'scholar', 'sources');
    const trashedFiles = await fs.readdir(trashDir);
    assert.ok(trashedFiles.some((f) => f.includes('keep-me.json')), 'Expected previous record in trash');
    const trashedContent = JSON.parse(await fs.readFile(path.join(trashDir, trashedFiles[0]), 'utf8'));
    assert.equal(trashedContent.note, 'my long annotation');
  });
});

await check('Regression: BibTeX unclosed entry, verbatim URL/DOI, backslash/tilde round-trip, accents, and suffixes', async () => {
  // 4. Missing closing brace warns instead of merging next entry under previous key
  const broken = '@book{a,\n title={Alpha},\n author={Ann One}\n\n@book{b,\n title={Beta},\n author={Bo Two}\n}\n';
  const brokenParsed = parseBibtex(broken);
  assert.equal(brokenParsed.items.length, 2);
  assert.equal(brokenParsed.items[0].id, 'a');
  assert.equal(brokenParsed.items[0].title, 'Alpha');
  assert.equal(brokenParsed.items[1].id, 'b');
  assert.equal(brokenParsed.items[1].title, 'Beta');
  assert.ok(brokenParsed.warnings.length >= 1);

  // 8, 9, 10, 12. Suffixes, verbatim URL/DOI, backslash/tilde/caret, dotless-i/ogonek/dot-above/cedilla, thesis genre & dates
  const bib = `@mastersthesis{martinez2021,
  author = {Mart{\\'\\i}nez, Fran\\c cois and King, Jr., Martin Luther},
  title = {Na{\\"\\i}ve {\\k{a}} \\.{Z}ak A\\textbackslash{}B \\textasciicircum{} \\textasciitilde{}},
  school = {University of Edinburgh},
  year = {2021},
  origdate = {1850-03},
  urldate = {2026-12-01},
  doi = {10.1000/a--b},
  url = {http://x.edu/~smith/a--b},
  isbn = {978-0-123456-78-9},
  issn = {1234-5678}
}`;
  const parsed = parseBibtex(bib);
  assert.equal(parsed.items.length, 1);
  const item = parsed.items[0];
  assert.equal(item.author[0].family, 'Martínez');
  assert.equal(item.author[0].given, 'François');
  assert.deepEqual(item.author[1], { family: 'King', given: 'Martin Luther', suffix: 'Jr.' });
  assert.equal(item.title, 'Naïve ą Żak A\\B ^ ~');
  assert.equal(item.DOI, '10.1000/a--b');
  assert.equal(item.URL, 'http://x.edu/~smith/a--b');
  assert.equal(item.genre, "Master's thesis");
  assert.deepEqual(item['original-date'], { 'date-parts': [[1850, 3]] });
  assert.deepEqual(item.accessed, { 'date-parts': [[2026, 12, 1]] });

  // Round-trip BibTeX serialize -> parse
  const rebib = serializeBibtex([item]);
  assert.ok(rebib.startsWith('@mastersthesis{martinez2021,'));
  const reparsed = parseBibtex(rebib).items[0];
  assert.deepEqual(reparsed.author[1], { family: 'King', given: 'Martin Luther', suffix: 'Jr.' });
  assert.equal(reparsed.title, 'Naïve ą Żak A\\B ^ ~');
  assert.equal(reparsed.URL, 'http://x.edu/~smith/a--b');
  assert.equal(reparsed.DOI, '10.1000/a--b');
  assert.equal(reparsed.genre, "Master's thesis");
  assert.deepEqual(reparsed['original-date'], { 'date-parts': [[1850, 3]] });
  assert.deepEqual(reparsed.accessed, { 'date-parts': [[2026, 12, 1]] });

  // Round-trip RIS serialize -> parse (preserving suffix, genre, ISBN+ISSN, original-date, accessed)
  const reris = serializeRis([item]);
  const risItem = parseRis(reris).items[0];
  assert.deepEqual(risItem.author[1], { family: 'King', given: 'Martin Luther', suffix: 'Jr.' });
  assert.equal(risItem.genre, "Master's thesis");
  assert.equal(risItem.ISBN, '978-0-123456-78-9');
  assert.equal(risItem.ISSN, '1234-5678');
  assert.deepEqual(risItem['original-date'], { 'date-parts': [[1850, 3]] });
  assert.deepEqual(risItem.accessed, { 'date-parts': [[2026, 12, 1]] });
});

await check('Regression: Zotero RDF entities, numeric strings, linked journals, webpages, and skip-on-duplicate without id', async () => {
  await withTempDir(async (tmpRoot) => {
    const archiveDir = path.join(tmpRoot, 'archive');
    const zoteroDir = path.join(tmpRoot, 'zotero-export');
    await fs.mkdir(zoteroDir, { recursive: true });

    const rdf = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF
 xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:z="http://www.zotero.org/namespaces/export#"
 xmlns:dcterms="http://purl.org/dc/terms/"
 xmlns:bib="http://purl.org/net/biblio#"
 xmlns:foaf="http://xmlns.com/foaf/0.1/"
 xmlns:dc="http://purl.org/dc/elements/1.1/"
 xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/">
  <bib:Journal rdf:about="urn:issn:0028-0836">
    <dc:title>Nature</dc:title>
    <dc:identifier>ISSN 0028-0836</dc:identifier>
  </bib:Journal>
  <bib:Article rdf:about="#item_1">
    <z:itemType>journalArticle</z:itemType>
    <dcterms:isPartOf rdf:resource="urn:issn:0028-0836"/>
    <prism:volume>500</prism:volume>
    <prism:edition>2.10</prism:edition>
    <dc:title>Pride &amp; &quot;Prejudice&quot; 1.10</dc:title>
    <dc:date>2020</dc:date>
  </bib:Article>
  <rdf:Description rdf:about="#item_2">
    <z:itemType>webpage</z:itemType>
    <dc:title>1.10</dc:title>
    <dc:identifier><dcterms:URI><rdf:value>https://example.org/page</rdf:value></dcterms:URI></dc:identifier>
  </rdf:Description>
</rdf:RDF>`;

    await fs.writeFile(path.join(zoteroDir, 'export.rdf'), rdf, 'utf8');
    const first = await importZoteroDirectory(archiveDir, zoteroDir);
    assert.equal(first.imported.length, 2);

    const art = first.imported.find((x) => x.type === 'article-journal');
    assert.equal(art.title, 'Pride & "Prejudice" 1.10');
    assert.equal(art.edition, '2.10');
    assert.equal(art['container-title'], 'Nature');
    assert.equal(art.ISSN, '0028-0836');
    assert.equal(art.volume, '500');

    const web = first.imported.find((x) => x.type === 'webpage');
    assert.equal(web.title, '1.10');
    assert.equal(web.URL, 'https://example.org/page');

    // Re-importing with onDuplicate: 'skip' skips items even though RDF has no explicit id
    const second = await importZoteroDirectory(archiveDir, zoteroDir, { onDuplicate: 'skip' });
    assert.equal(second.imported.length, 0);
    assert.equal(second.skipped.length, 2);
  });
});

await check('Regression: CSL-JSON extra fields, attachment path sanitization, accent-folded search, and truthful sourceFromWork', async () => {
  await withTempDir(async (archiveDir) => {
    // 11 & 15 & 16
    const zola = await createSource(archiveDir, {
      id: 'zola-germinal',
      type: 'book',
      title: 'Germinal',
      'original-title': 'Germinal',
      'original-publisher': 'Charpentier',
      'original-publisher-place': 'Paris',
      'reviewed-title': 'Germinal Review',
      part: 'Part I',
      custom: { shelfmark: 'NLS-42' },
      author: [{ family: 'Zola', given: 'Émile' }],
      attachments: [
        { filename: 'evil.txt', path: '../../../../secret.txt' },
        { filename: 'ok.pdf', path: 'scholar/files/zola-germinal/ok.pdf' },
      ],
    });
    assert.equal(zola['original-title'], 'Germinal');
    assert.equal(zola['original-publisher'], 'Charpentier');
    assert.equal(zola['original-publisher-place'], 'Paris');
    assert.equal(zola['reviewed-title'], 'Germinal Review');
    assert.equal(zola.part, 'Part I');
    assert.deepEqual(zola.custom, { shelfmark: 'NLS-42' });
    assert.equal(zola['x-alexandria'].attachments.length, 1);
    assert.equal(zola['x-alexandria'].attachments[0].path, 'scholar/files/zola-germinal/ok.pdf');

    // Accent-folded search
    const found = await listSources(archiveDir, { q: 'emile zola' });
    assert.equal(found.length, 1);
    assert.equal(found[0].id, 'zola-germinal');

    // 13. Truthful sourceFromWork on seeded Phaedrus and Divine Comedy
    const devBooksDir = path.join(APP_DIR, 'dev-archive', 'books');
    for (const workId of ['w-phaedrus', 'w-divine-comedy-longfellow-s-translation-complete']) {
      const destBookDir = path.join(archiveDir, 'books', workId);
      await fs.mkdir(destBookDir, { recursive: true });
      await fs.copyFile(path.join(devBooksDir, workId, 'meta.json'), path.join(destBookDir, 'meta.json'));
    }

    const phaedrus = (await sourceFromWork(archiveDir, 'w-phaedrus', { save: false })).source;
    assert.equal(phaedrus.issued, undefined, 'Translated Phaedrus without translationYear must not set issued to -370');
    assert.deepEqual(phaedrus['original-date'], { 'date-parts': [[-370]] });
    assert.equal(phaedrus.edition, undefined, 'Synthetic Project Gutenberg EPUB edition must not be emitted');
    assert.equal(phaedrus['number-of-pages'], undefined, 'Estimated EPUB page count must not be emitted');

    const dante = (await sourceFromWork(archiveDir, 'w-divine-comedy-longfellow-s-translation-complete', { save: false })).source;
    assert.deepEqual(dante.issued, { 'date-parts': [[1867]] });
    assert.notDeepEqual(dante['original-date'], { 'date-parts': [[1867]] }, 'Translation year must not be duplicated into original-date');
  });
});

await check('Regression A-K: unkeyed multi-volume & non-Latin imports, Zotero notes/tags/DOI/series/access/type, BibTeX unclosed quote/brace & names, concurrent sourceFromWork, overwrite preserves workId/attachments, citation-key preserved', async () => {
  await withTempDir(async (tmpRoot) => {
    const archiveDir = path.join(tmpRoot, 'archive');
    const zoteroDir = path.join(tmpRoot, 'zotero-gibbon');
    await fs.mkdir(zoteroDir, { recursive: true });

    // A, B, F, G, H: Zotero RDF with two Gibbon volumes, notes (bib:Memo), tags, journal DOI, bib:Series, dateSubmitted, z:type
    const rdf = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF
 xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:z="http://www.zotero.org/namespaces/export#"
 xmlns:dcterms="http://purl.org/dc/terms/"
 xmlns:bib="http://purl.org/net/biblio#"
 xmlns:foaf="http://xmlns.com/foaf/0.1/"
 xmlns:dc="http://purl.org/dc/elements/1.1/"
 xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/">
  <bib:Book rdf:about="#g1">
    <z:itemType>book</z:itemType>
    <bib:authors><rdf:Seq><rdf:li><foaf:Person><foaf:surname>Gibbon</foaf:surname><foaf:givenName>Edward</foaf:givenName></foaf:Person></rdf:li></rdf:Seq></bib:authors>
    <dc:title>History of Rome, Volume 1</dc:title>
    <dc:date>1900</dc:date>
    <dcterms:isPartOf><bib:Series><dc:title>Loeb Classical Library</dc:title><dc:identifier>36</dc:identifier></bib:Series></dcterms:isPartOf>
    <dc:subject>roman history</dc:subject>
    <dc:subject>empire</dc:subject>
    <dcterms:isReferencedBy rdf:resource="#n1"/>
  </bib:Book>
  <bib:Memo rdf:about="#n1"><rdf:value>&lt;p&gt;My own note on Gibbon&lt;/p&gt;</rdf:value></bib:Memo>
  <bib:Book rdf:about="#g2">
    <z:itemType>book</z:itemType>
    <bib:authors><rdf:Seq><rdf:li><foaf:Person><foaf:surname>Gibbon</foaf:surname><foaf:givenName>Edward</foaf:givenName></foaf:Person></rdf:li></rdf:Seq></bib:authors>
    <dc:title>History of Rome, Volume 2</dc:title>
    <dc:date>1900</dc:date>
  </bib:Book>
  <bib:Journal rdf:about="urn:issn:1111-2222">
    <dc:title>Journal of Archival Science</dc:title>
    <dc:identifier>DOI 10.1/abc</dc:identifier>
  </bib:Journal>
  <bib:Article rdf:about="#art1">
    <z:itemType>journalArticle</z:itemType>
    <dc:title>Archival Watermarks</dc:title>
    <dcterms:isPartOf rdf:resource="urn:issn:1111-2222"/>
    <dcterms:dateSubmitted>2020-01-02 10:00:00</dcterms:dateSubmitted>
  </bib:Article>
  <bib:Thesis rdf:about="#th1">
    <z:itemType>thesis</z:itemType>
    <z:type>MA thesis</z:type>
    <dc:title>Salt Towns</dc:title>
  </bib:Thesis>
</rdf:RDF>`;
    await fs.writeFile(path.join(zoteroDir, 'export.rdf'), rdf, 'utf8');

    // A: Both volumes import even under onDuplicate: 'skip' on an empty archive
    const first = await importZoteroDirectory(archiveDir, zoteroDir, { onDuplicate: 'skip' });
    assert.equal(first.imported.length, 4);
    assert.equal(first.skipped.length, 0);

    const g1 = first.imported.find((s) => s.title.includes('Volume 1'));
    const g2 = first.imported.find((s) => s.title.includes('Volume 2'));
    assert.ok(g1 && g2 && g1.id !== g2.id);
    // B: notes & tags preserved
    assert.equal(g1.note, 'My own note on Gibbon');
    assert.equal(g1.keyword, 'roman history, empire');
    // G: bib:Series -> collection-title + collection-number, NOT container-title
    assert.equal(g1['collection-title'], 'Loeb Classical Library');
    assert.equal(g1['collection-number'], '36');
    assert.equal(g1['container-title'], undefined);
    // F & H: Journal DOI, accessed date, thesis z:type
    const art = first.imported.find((s) => s.title === 'Archival Watermarks');
    assert.equal(art.DOI, '10.1/abc');
    assert.deepEqual(art.accessed, { 'date-parts': [[2020, 1, 2]] });
    const th = first.imported.find((s) => s.title === 'Salt Towns');
    assert.equal(th.genre, 'MA thesis');

    // Re-importing the exact same export with skip skips all 4 genuine duplicates
    const second = await importZoteroDirectory(archiveDir, zoteroDir, { onDuplicate: 'skip' });
    assert.equal(second.imported.length, 0);
    assert.equal(second.skipped.length, 4);

    // A: Non-Latin authorless titles under overwrite never replace each other
    const nonLatin = await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ title: 'Война и мир' }, { title: 'Идиот' }, { title: '红楼梦' }]),
    });
    assert.equal(nonLatin.imported.length, 3);
    assert.equal(new Set(nonLatin.imported.map((x) => x.id)).size, 3);

    // C: Unclosed quote and unclosed value brace preserve both entries and authors
    const unclosedQuote = parseBibtex('@book{a,\n title="Alpha,\n author={Ann}\n}\n@book{b,\n title={Beta}\n}\n');
    assert.equal(unclosedQuote.items.length, 2);
    assert.equal(unclosedQuote.items[0].title, 'Alpha');
    assert.equal(unclosedQuote.items[0].author[0].family, 'Ann');
    assert.equal(unclosedQuote.items[1].title, 'Beta');
    assert.ok(unclosedQuote.warnings.length >= 1);

    const unclosedBrace = parseBibtex('@book{a,\n title={Alpha,\n author={Ann}\n}\n@book{b,\n title={Beta}\n}\n');
    assert.equal(unclosedBrace.items.length, 2);
    assert.equal(unclosedBrace.items[0].title, 'Alpha');
    assert.equal(unclosedBrace.items[0].author[0].family, 'Ann');
    assert.equal(unclosedBrace.items[1].title, 'Beta');
    assert.ok(unclosedBrace.warnings.length >= 1);

    // D: Text-format overwrite preserves existing workId and attachments
    await createSource(archiveDir, {
      id: 'k-preserve',
      title: 'Mine',
      workId: 'w-moby-dick',
      attachments: [{ filename: 'p.pdf', path: 'scholar/files/k-preserve/p.pdf' }],
    });
    await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      content: '@book{k-preserve, title={Theirs}}',
      onDuplicate: 'overwrite',
    });
    const afterOverwrite = await getSource(archiveDir, 'k-preserve');
    assert.equal(afterOverwrite.title, 'Theirs');
    assert.equal(afterOverwrite['x-alexandria'].workId, 'w-moby-dick');
    assert.equal(afterOverwrite['x-alexandria'].attachments.length, 1);

    // E: Concurrent sourceFromWork calls create only one source
    const workDir = path.join(archiveDir, 'books', 'w-concurrent');
    await fs.mkdir(workDir, { recursive: true });
    await fs.writeFile(path.join(workDir, 'meta.json'), JSON.stringify({ id: 'w-concurrent', title: 'Moby', author: 'Herman Melville', year: 1851 }), 'utf8');
    const [r1, r2] = await Promise.all([
      sourceFromWork(archiveDir, 'w-concurrent'),
      sourceFromWork(archiveDir, 'w-concurrent'),
    ]);
    assert.equal(r1.source.id, r2.source.id);
    assert.equal((await listSources(archiveDir, { workId: 'w-concurrent' })).length, 1);

    // I & J: BibTeX "and others" filtered out; protective braces in names handled cleanly
    const namesBib = parseBibtex(`
@book{n1, title={T1}, author={Smith, John and others}}
@book{n2, title={T2}, author={van {Gogh}, Vincent}}
@book{n3, title={T3}, author={{National Aeronautics and Space Administration ({NASA})}}}
@book{n4, title={T4}, author={{The {RAND} Corporation}}}
@book{DBLP:smith/2000, title={T5}, author={Smith, Alice}}
`);
    assert.equal(namesBib.items[0].author.length, 1);
    assert.deepEqual(namesBib.items[0].author[0], { family: 'Smith', given: 'John' });
    assert.deepEqual(namesBib.items[1].author[0], { 'non-dropping-particle': 'van', family: 'Gogh', given: 'Vincent' });
    assert.deepEqual(namesBib.items[2].author[0], { literal: 'National Aeronautics and Space Administration (NASA)' });
    assert.deepEqual(namesBib.items[3].author[0], { literal: 'The RAND Corporation' });

    // K: Non-safe BibTeX key DBLP:smith/2000 slugifies id while preserving original in citation-key
    const savedDb = await createSource(archiveDir, namesBib.items[4]);
    assert.equal(savedDb.id, 'dblp-smith-2000');
    assert.equal(savedDb['citation-key'], 'DBLP:smith/2000');
  });
});

await check('Regression pass 3: Cyrillic/slug-colliding keyed batches, chapter ISBN & translator matching, valid multi-line BibTeX, >1000 RDF entities, HTML note fidelity, chapter series, case-only overwrite attachments', async () => {
  await withTempDir(async (archiveDir) => {
    // 1. Keyed entries whose keys slugify identically (Cyrillic, a:b vs a/b) never overwrite or skip each other
    const cyrillic = await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      onDuplicate: 'overwrite',
      content: '@book{Толстой1869, title={Война и мир}}\n@book{Достоевский1869, title={Идиот}}\n',
    });
    assert.equal(cyrillic.imported.length, 2);
    assert.equal(new Set(cyrillic.imported.map((s) => s.id)).size, 2);
    assert.equal(cyrillic.imported[0]['citation-key'], 'Толстой1869');
    assert.equal(cyrillic.imported[1]['citation-key'], 'Достоевский1869');

    const slashColon = await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      onDuplicate: 'skip',
      content: '@book{a:b, title={Colon Book}}\n@book{a/b, title={Slash Book}}\n',
    });
    assert.equal(slashColon.imported.length, 2);
    assert.equal(slashColon.skipped.length, 0);

    // 2. Shared ISBN across chapters, different translators, different DOIs, and stable re-import IDs
    const chapsJson = JSON.stringify([
      { type: 'chapter', title: 'Zeta chapter', ISBN: '9780000000001' },
      { type: 'chapter', title: 'Alpha chapter', ISBN: '9780000000001' },
    ]);
    const chFirst = await importSourcesFromText(archiveDir, { format: 'csl-json', content: chapsJson });
    assert.equal(chFirst.imported.length, 2);
    const zetaId = chFirst.imported.find((s) => s.title === 'Zeta chapter').id;
    const alphaId = chFirst.imported.find((s) => s.title === 'Alpha chapter').id;

    const chReimport = await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      content: chapsJson,
      onDuplicate: 'overwrite',
    });
    assert.equal(chReimport.imported.find((s) => s.title === 'Zeta chapter').id, zetaId);
    assert.equal(chReimport.imported.find((s) => s.title === 'Alpha chapter').id, alphaId);

    // Different translators (Jowett vs Shorey) are distinct works
    await importSourcesFromText(archiveDir, {
      format: 'ris',
      onDuplicate: 'overwrite',
      content: 'TY  - BOOK\nTI  - Republic\nAU  - Plato\nA4  - Jowett, B.\nER  - \n',
    });
    await importSourcesFromText(archiveDir, {
      format: 'ris',
      onDuplicate: 'overwrite',
      content: 'TY  - BOOK\nTI  - Republic\nAU  - Plato\nA4  - Shorey, P.\nER  - \n',
    });
    const republics = await listSources(archiveDir, { q: 'Republic' });
    assert.equal(republics.length, 2);

    // Different DOIs prevent matching even with same title/author/year
    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'article-journal', title: 'Editorial', author: [{ family: 'Ed' }], issued: { 'date-parts': [[2020]] }, DOI: '10.1/1' }]),
    });
    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'article-journal', title: 'Editorial', author: [{ family: 'Ed' }], issued: { 'date-parts': [[2020]] }, DOI: '10.1/2' }]),
    });
    assert.equal((await listSources(archiveDir, { q: 'Editorial' })).length, 2);

    // 3. Valid multi-line BibTeX values containing "word = number" are NOT cut off
    const ml1 = parseBibtex('@book{k,\n title={T},\n note={Settings used,\n alpha = 0.5,\n beta = 1.}\n}');
    assert.equal(ml1.items.length, 1);
    assert.equal(ml1.items[0].note, 'Settings used, alpha = 0.5, beta = 1.');
    assert.equal(ml1.warnings.length, 0);

    const ml2 = parseBibtex('@book{k,\n abstract={We study the case,\n n = 2 and beyond.},\n title={T}\n}');
    assert.equal(ml2.items.length, 1);
    assert.equal(ml2.items[0].title, 'T');
    assert.equal(ml2.items[0].abstract, 'We study the case, n = 2 and beyond.');
    assert.equal(ml2.warnings.length, 0);

    // 4. Large Zotero RDF with >1000 XML entities parses cleanly
    const manyAmp = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:bib="http://purl.org/net/biblio#" xmlns:dc="http://purl.org/dc/elements/1.1/"><bib:Book><dc:title>${'&amp;'.repeat(1005)}</dc:title></bib:Book></rdf:RDF>`;
    const parsedMany = parseZoteroRdf(manyAmp);
    assert.equal(parsedMany.items.length, 1);
    assert.equal(parsedMany.items[0].title.length, 1005);

    // 5 & 6. HTML note entities & paragraph breaks preserved; chapter nested series extracted
    const noteAndSeriesRdf = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:bib="http://purl.org/net/biblio#" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <bib:BookSection rdf:about="#ch1">
    <dc:title>Ch</dc:title>
    <dcterms:isPartOf>
      <bib:Book>
        <dc:title>TheBook</dc:title>
        <dcterms:isPartOf>
          <bib:Series>
            <dc:title>Loeb</dc:title>
            <dc:identifier>36</dc:identifier>
          </bib:Series>
        </dcterms:isPartOf>
      </bib:Book>
    </dcterms:isPartOf>
    <dcterms:isReferencedBy rdf:resource="#m1"/>
  </bib:BookSection>
  <bib:Memo rdf:about="#m1">
    <rdf:value>&lt;p&gt;Tom &amp;amp; Jerry: a &amp;lt; b&amp;nbsp;&amp;quot;x&amp;quot;&lt;/p&gt;&lt;p&gt;Second para&lt;/p&gt;</rdf:value>
  </bib:Memo>
</rdf:RDF>`;
    const nsParsed = parseZoteroRdf(noteAndSeriesRdf);
    assert.equal(nsParsed.items.length, 1);
    assert.equal(nsParsed.items[0]['container-title'], 'TheBook');
    assert.equal(nsParsed.items[0]['collection-title'], 'Loeb');
    assert.equal(nsParsed.items[0]['collection-number'], '36');
    assert.equal(nsParsed.items[0].note, 'Tom & Jerry: a < b "x"\n\nSecond para');

    // 7. Overwrite with key differing only in case preserves attachments
    await createSource(archiveDir, {
      id: 'CaseKey',
      title: 'Mine',
      workId: 'w-x',
      attachments: [{ filename: 'p.pdf', path: 'scholar/files/CaseKey/p.pdf' }],
    });
    await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      content: '@book{casekey, title={Theirs}}',
      onDuplicate: 'overwrite',
    });
    const afterCase = await getSource(archiveDir, 'casekey');
    assert.equal(afterCase.title, 'Theirs');
    assert.equal(afterCase['x-alexandria'].workId, 'w-x');
    assert.equal(afterCase['x-alexandria'].attachments.length, 1);
    assert.equal(afterCase['x-alexandria'].attachments[0].path, 'scholar/files/casekey/p.pdf');
  });
});

await check('Regression pass 4: re-import overwrite stability, safe-vs-slugified keys, unkeyed container/volume/issue/page, Zotero missing-file overwrite, RDF numeric & HTML entities, BibTeX embedded @entry, case-only folder rename, and O(N) large batch performance', async () => {
  await withTempDir(async (archiveDir) => {
    // A. Re-importing slug-colliding keys (a:b / a/b and Cyrillic) with overwrite keeps every record distinct
    const slugPair = '@book{a:b, title={First}}\n@book{a/b, title={Second}}\n';
    const r1 = await importSourcesFromText(archiveDir, { format: 'bibtex', content: slugPair });
    assert.equal(r1.imported.length, 2);
    const r2 = await importSourcesFromText(archiveDir, { format: 'bibtex', content: slugPair, onDuplicate: 'overwrite' });
    assert.equal(r2.imported.length, 2);
    assert.equal(new Set(r2.imported.map((s) => s.id)).size, 2);
    const allAb = (await listSources(archiveDir)).filter((s) => s['citation-key'] === 'a:b' || s['citation-key'] === 'a/b');
    assert.equal(allAb.length, 2);

    const cyrPair = '@book{Толстой1869, title={Война и мир}}\n@book{Достоевский1869, title={Идиот}}\n';
    await importSourcesFromText(archiveDir, { format: 'bibtex', content: cyrPair });
    const cyr2 = await importSourcesFromText(archiveDir, { format: 'bibtex', content: cyrPair, onDuplicate: 'overwrite' });
    assert.equal(cyr2.imported.length, 2);
    assert.equal(new Set(cyr2.imported.map((s) => s.id)).size, 2);

    // B. Safe key a-b never overwrites slugified key a:b
    await importSourcesFromText(archiveDir, { format: 'bibtex', content: '@book{a-b, title={Unrelated}}', onDuplicate: 'overwrite' });
    const allA = (await listSources(archiveDir)).filter((s) => s.title === 'First' || s.title === 'Second' || s.title === 'Unrelated');
    assert.equal(allA.length, 3);

    // C. Unkeyed matching distinguishes container-title, issue, and ISBN + volume
    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'chapter', title: 'Introduction', author: [{ family: 'Smith' }], issued: { 'date-parts': [[2020]] }, 'container-title': 'Book One' }]),
    });
    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'chapter', title: 'Introduction', author: [{ family: 'Smith' }], issued: { 'date-parts': [[2020]] }, 'container-title': 'Book Two' }]),
    });
    assert.equal((await listSources(archiveDir, { q: 'Introduction' })).length, 2);

    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'article-journal', title: 'Editorial', author: [{ family: 'Jones' }], issued: { 'date-parts': [[2021]] }, 'container-title': 'J1', issue: '1' }]),
    });
    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'article-journal', title: 'Editorial', author: [{ family: 'Jones' }], issued: { 'date-parts': [[2021]] }, 'container-title': 'J2', issue: '2' }]),
    });
    assert.equal((await listSources(archiveDir, { q: 'Editorial' })).length, 2);

    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'book', title: 'History', ISBN: '9780140449334', volume: '1' }]),
    });
    await importSourcesFromText(archiveDir, {
      format: 'csl-json',
      onDuplicate: 'overwrite',
      content: JSON.stringify([{ type: 'book', title: 'History', ISBN: '9780140449334', volume: '2' }]),
    });
    assert.equal((await listSources(archiveDir, { q: 'History' })).length, 2);

    // D. Zotero overwrite with missing files/ preserves existing attachments instead of trashing them
    const zDir = path.join(archiveDir, '_zotero_missing_test');
    await fs.mkdir(path.join(zDir, 'files', '1'), { recursive: true });
    await fs.writeFile(path.join(zDir, 'files', '1', 'p.pdf'), Buffer.from('%PDF-1.4\nhello'));
    const zRdf = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:z="http://www.zotero.org/namespaces/export#" xmlns:bib="http://purl.org/net/biblio#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:link="http://purl.org/rss/1.0/modules/link#">
  <bib:Book rdf:about="#b1">
    <dc:title>Attached Book</dc:title>
    <link:link rdf:resource="#att1"/>
  </bib:Book>
  <z:Attachment rdf:about="#att1">
    <dc:title>Paper PDF</dc:title>
    <rdf:resource rdf:resource="files/1/p.pdf"/>
    <link:type>application/pdf</link:type>
  </z:Attachment>
</rdf:RDF>`;
    await fs.writeFile(path.join(zDir, 'export.rdf'), zRdf, 'utf8');
    const zFirst = await importZoteroDirectory(archiveDir, zDir, { onDuplicate: 'overwrite' });
    assert.equal(zFirst.imported[0]['x-alexandria'].attachments.length, 1);

    await fs.rm(path.join(zDir, 'files'), { recursive: true, force: true });
    const zSecond = await importZoteroDirectory(archiveDir, zDir, { onDuplicate: 'overwrite' });
    assert.equal(zSecond.imported[0]['x-alexandria'].attachments.length, 1, 'Existing attachments must be preserved when replacement files are missing');
    assert.ok(zSecond.warnings.some((w) => w.includes('not found in the export')));
    const keptPdf = path.join(archiveDir, zSecond.imported[0]['x-alexandria'].attachments[0].path);
    assert.equal((await fs.readFile(keptPdf, 'utf8')), '%PDF-1.4\nhello');

    // E. Zotero RDF decodes numeric XML refs, HTML named entities in notes, and ignores invalid code points safely
    const rdfEnt = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:bib="http://purl.org/net/biblio#" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <bib:Book rdf:about="#e1">
        <dc:title>Caf&#233; &#x4E2D; &amp;</dc:title>
        <dcterms:isReferencedBy rdf:resource="#m1"/>
      </bib:Book>
      <bib:Memo rdf:about="#m1">
        <rdf:value>&lt;p&gt;R&amp;amp;eacute;sum&amp;eacute; &amp;#99999999;&lt;/p&gt;</rdf:value>
      </bib:Memo>
    </rdf:RDF>`;
    const entParsed = parseZoteroRdf(rdfEnt);
    assert.equal(entParsed.items[0].title, 'Café 中 &');
    assert.ok(entParsed.items[0].note.includes('é') && entParsed.items[0].note.includes('&#99999999;'));

    // F. Balanced BibTeX value containing an @misc{...} example is NOT cut off
    const bibEx = parseBibtex('@book{k,\n title={T},\n note={Cite as:\n@misc{x, title={Y}}\nthanks},\n year={2000}\n}');
    assert.equal(bibEx.items.length, 1);
    assert.equal(bibEx.items[0].issued['date-parts'][0][0], 2000);
    assert.ok(bibEx.items[0].note.includes('Cite as:') && bibEx.items[0].note.includes('thanks'));

    // G. Case-only overwrite actually renames the scholar/files/<id> folder on disk
    const caseDir = path.join(archiveDir, 'scholar', 'files', 'UpperCase');
    await fs.mkdir(caseDir, { recursive: true });
    await fs.writeFile(path.join(caseDir, 'p.pdf'), 'pdf-bytes', 'utf8');
    await createSource(archiveDir, {
      id: 'UpperCase',
      title: 'Upper',
      attachments: [{ filename: 'p.pdf', path: 'scholar/files/UpperCase/p.pdf' }],
    });
    await importSourcesFromText(archiveDir, {
      format: 'bibtex',
      content: '@book{uppercase, title={Lower}}',
      onDuplicate: 'overwrite',
    });
    const fileFolders = await fs.readdir(path.join(archiveDir, 'scholar', 'files'));
    assert.ok(fileFolders.includes('uppercase'), `Expected folder "uppercase" on disk, got: ${fileFolders.join(', ')}`);

    // H. Large batch import (200 entries) runs in linear time, not quadratic
    const bigDir = path.join(archiveDir, '_big_batch');
    const bigBib = Array.from({ length: 200 }, (_, i) => `@book{k${i}, title={Title ${i}}, year={2000}}`).join('\n');
    const t0 = Date.now();
    const bigRes = await importSourcesFromText(bigDir, { format: 'bibtex', content: bigBib });
    const elapsed = Date.now() - t0;
    assert.equal(bigRes.imported.length, 200);
    assert.ok(elapsed < 30_000, `Expected 200-entry import under 30s, took ${elapsed}ms`);

    // Pass 5 regressions:
    // 1. Concurrent createSource during a running batch import is never silently overwritten
    const concDir = path.join(archiveDir, '_conc_batch');
    const concBib = Array.from({ length: 60 }, (_, i) => `@book{k${i}, title={Imported ${i}}}`).join('\n');
    const batchPromise = importSourcesFromText(concDir, { format: 'bibtex', content: concBib });
    await createSource(concDir, { id: 'k59', title: 'Typed by hand', note: 'MY NOTE' });
    await batchPromise;
    const allConc = await listSources(concDir);
    assert.ok(allConc.some((s) => s.title === 'Typed by hand' && s.note === 'MY NOTE'), 'Concurrent manual source must not be lost');

    // Two concurrent imports with the same key both survive
    const twoDir = path.join(archiveDir, '_two_imports');
    await Promise.all([
      importSourcesFromText(twoDir, { format: 'bibtex', content: '@book{k, title={First}}' }),
      importSourcesFromText(twoDir, { format: 'bibtex', content: '@book{k, title={Second}}' }),
    ]);
    assert.equal((await listSources(twoDir)).length, 2);

    // Concurrent createSource during a Zotero import with attachments is never silently overwritten
    const zConcDir = path.join(archiveDir, '_z_conc');
    const zSrcDir = path.join(archiveDir, '_z_conc_src');
    await fs.mkdir(path.join(zSrcDir, 'files', '1'), { recursive: true });
    await fs.writeFile(path.join(zSrcDir, 'files', '1', 'a.pdf'), Buffer.from('%PDF-1.4\na'));
    const zConcBib = Array.from({ length: 12 }, (_, i) => `@book{zk${i}, title={Z ${i}}, file={A:files/1/a.pdf:application/pdf}}`).join('\n');
    await fs.writeFile(path.join(zSrcDir, 'export.bib'), zConcBib, 'utf8');
    const zConcP = importZoteroDirectory(zConcDir, zSrcDir, { onDuplicate: 'rename' });
    await createSource(zConcDir, { id: 'zk11', title: 'Manual During Zotero', note: 'KEEP ME' });
    await zConcP;
    const allZConc = await listSources(zConcDir);
    assert.ok(allZConc.some((s) => s.title === 'Manual During Zotero' && s.note === 'KEEP ME'), 'Concurrent manual source during Zotero import must survive');

    // 2. Unparseable hand-edited source file or mismatched inner id is never silently overwritten
    const badFileDir = path.join(archiveDir, '_bad_file');
    await fs.mkdir(path.join(badFileDir, 'scholar', 'sources'), { recursive: true });
    await fs.writeFile(
      path.join(badFileDir, 'scholar', 'sources', 'k.json'),
      '{"id":"k","title":"Hand edited","note":"MY NOTE",}',
      'utf8'
    );
    await fs.writeFile(
      path.join(badFileDir, 'scholar', 'sources', 'm.json'),
      JSON.stringify({ id: 'other', title: 'Mismatched inner id' }),
      'utf8'
    );
    await importSourcesFromText(badFileDir, { format: 'bibtex', content: '@book{k, title={Other}}\n@book{m, title={OtherM}}' });
    assert.equal(
      await fs.readFile(path.join(badFileDir, 'scholar', 'sources', 'k.json'), 'utf8'),
      '{"id":"k","title":"Hand edited","note":"MY NOTE",}'
    );
    assert.ok((await fs.readFile(path.join(badFileDir, 'scholar', 'sources', 'm.json'), 'utf8')).includes('Mismatched inner id'));
    assert.ok((await getSource(badFileDir, 'k-2'))?.title === 'Other');
    assert.ok((await getSource(badFileDir, 'm-2'))?.title === 'OtherM');

    // 3. Re-importing a record whose id differs from its citation-key (including exported CSL-JSON) matches without duplicating
    const ckDir = path.join(archiveDir, '_ck_reimport');
    const ckItem = { id: 'ITEM-1', 'citation-key': 'smith2000', title: 'S' };
    await importSourcesFromText(ckDir, { format: 'csl-json', content: JSON.stringify([ckItem]) });
    await importSourcesFromText(ckDir, {
      format: 'csl-json',
      content: JSON.stringify([{ ...ckItem, title: 'S corrected' }]),
      onDuplicate: 'overwrite',
    });
    const afterCkOw = await listSources(ckDir);
    assert.equal(afterCkOw.length, 1);
    assert.equal(afterCkOw[0].id, 'ITEM-1');
    assert.equal(afterCkOw[0].title, 'S corrected');

    const ckSkip = await importSourcesFromText(ckDir, {
      format: 'csl-json',
      content: JSON.stringify([ckItem]),
      onDuplicate: 'skip',
    });
    assert.equal(ckSkip.imported.length, 0);
    assert.equal(ckSkip.skipped.length, 1);

    // Exported slugified record round-trips back with overwrite without duplicating
    await importSourcesFromText(ckDir, { format: 'bibtex', content: '@book{a:b, title={Colon}}' });
    const exportedCsl = await exportSources(ckDir, { format: 'csl-json' });
    await importSourcesFromText(ckDir, { format: 'csl-json', content: exportedCsl.content, onDuplicate: 'overwrite' });
    assert.equal((await listSources(ckDir)).length, 2);

    // Issue #37: adding a citation-key to an existing record that previously had only id updates it without duplicating
    await importSourcesFromText(ckDir, {
      format: 'csl-json',
      content: JSON.stringify([{ id: 'plain-id', title: 'Original' }]),
    });
    await importSourcesFromText(ckDir, {
      format: 'csl-json',
      content: JSON.stringify([{ id: 'plain-id', 'citation-key': 'added-key', title: 'Updated With Key' }]),
      onDuplicate: 'overwrite',
    });
    assert.equal((await listSources(ckDir)).length, 3);
    assert.equal((await getSource(ckDir, 'plain-id')).title, 'Updated With Key');

    // Issue #37: BibTeX balanced last field without trailing comma containing @misc{...} is NOT cut off
    const lastFieldEx = parseBibtex('@book{k,\n title={T},\n year={2000},\n note={Cite as:\n@misc{x, title={Y}}\nthanks}\n}');
    assert.equal(lastFieldEx.items.length, 1);
    assert.equal(lastFieldEx.warnings.length, 0);
    assert.ok(lastFieldEx.items[0].note.includes('thanks'));

    // Issue #37: Zotero overwrite with partial attachments keeps previously saved missing attachment alongside updated one
    const zpDir = path.join(archiveDir, '_z_partial_src');
    const zpArch = path.join(archiveDir, '_z_partial_arch');
    await fs.mkdir(path.join(zpDir, 'files', '1'), { recursive: true });
    await fs.writeFile(path.join(zpDir, 'files', '1', 'a.pdf'), Buffer.from('A-v1'));
    await fs.writeFile(path.join(zpDir, 'files', '1', 'b.pdf'), Buffer.from('B-v1'));
    await fs.writeFile(
      path.join(zpDir, 'export.bib'),
      '@book{zp1, title={Two Files}, file={A:files/1/a.pdf:application/pdf;B:files/1/b.pdf:application/pdf}}',
      'utf8'
    );
    const zp1 = await importZoteroDirectory(zpArch, zpDir, { onDuplicate: 'overwrite' });
    assert.equal(zp1.imported[0]['x-alexandria'].attachments.length, 2);

    await fs.writeFile(path.join(zpDir, 'files', '1', 'a.pdf'), Buffer.from('A-v2'));
    await fs.rm(path.join(zpDir, 'files', '1', 'b.pdf'));
    const zp2 = await importZoteroDirectory(zpArch, zpDir, { onDuplicate: 'overwrite' });
    assert.equal(zp2.imported[0]['x-alexandria'].attachments.length, 2, 'Missing b.pdf must be kept alongside updated a.pdf');
    assert.ok(zp2.warnings.some((w) => w.includes('not found in the export')));
    assert.equal(await fs.readFile(path.join(zpArch, 'scholar', 'files', 'zp1', 'a.pdf'), 'utf8'), 'A-v2');
    assert.equal(await fs.readFile(path.join(zpArch, 'scholar', 'files', 'zp1', 'b.pdf'), 'utf8'), 'B-v1');

    // Two files of one name: when one of them is missing the next time, each keeps its own words under its own name
    const znDir = path.join(archiveDir, '_z_names_src');
    const znArch = path.join(archiveDir, '_z_names_arch');
    const kept = (name) => fs.readFile(path.join(znArch, 'scholar', 'files', 'zn1', name), 'utf8');
    const lay = async (dir, name, text) => {
      await fs.mkdir(path.join(znDir, 'files', dir), { recursive: true });
      await fs.writeFile(path.join(znDir, 'files', dir, name), text);
    };
    const again = async () => {
      const [one] = (await importZoteroDirectory(znArch, znDir, { onDuplicate: 'overwrite' })).imported;
      return one['x-alexandria'].attachments.map((a) => a.filename).sort();
    };
    await fs.mkdir(znDir, { recursive: true });
    await fs.writeFile(
      path.join(znDir, 'export.bib'),
      '@book{zn1, title={Two of One Name}, file={A:files/1/p.pdf:application/pdf;B:files/2/p.pdf:application/pdf;C:files/3/P.PDF:application/pdf}}',
      'utf8'
    );
    await lay('1', 'p.pdf', 'first v1');
    await lay('2', 'p.pdf', 'second v1');
    await lay('3', 'P.PDF', 'third v1');
    const three = ['p-2.pdf', 'p-3.pdf', 'p.pdf'];
    assert.deepEqual(await again(), three);
    await fs.rm(path.join(znDir, 'files', '2'), { recursive: true });
    await lay('1', 'p.pdf', 'first v2');
    assert.deepEqual(await again(), three, 'the second is kept when only it is missing');
    assert.deepEqual(await Promise.all(['p.pdf', 'p-2.pdf', 'p-3.pdf'].map(kept)), ['first v2', 'second v1', 'third v1']);
    await fs.rm(path.join(znDir, 'files', '1'), { recursive: true });
    await lay('2', 'p.pdf', 'second v2');
    assert.deepEqual(await again(), three, 'and the first, when only it is missing');
    assert.deepEqual(await Promise.all(['p.pdf', 'p-2.pdf', 'p-3.pdf'].map(kept)), ['first v2', 'second v2', 'third v1']);

    // Issue #37: concurrent save during large index load (200 existing sources) is never overwritten
    const largeRaceDir = path.join(archiveDir, '_large_race');
    const seed200 = Array.from({ length: 200 }, (_, i) => `@book{ex${i}, title={Existing ${i}}}`).join('\n');
    await importSourcesFromText(largeRaceDir, { format: 'bibtex', content: seed200 });
    const raceImport = importSourcesFromText(largeRaceDir, {
      format: 'bibtex',
      content: '@book{race-target, title={Imported Target}}',
      onDuplicate: 'rename',
    });
    const raceManual = createSource(largeRaceDir, { id: 'race-target', title: 'Manual Note', note: 'KEEP' });
    await Promise.all([raceImport, raceManual]);
    const raceAll = await listSources(largeRaceDir);
    assert.ok(raceAll.some((s) => s.title === 'Manual Note' && s.note === 'KEEP'), 'Concurrent manual save during large index load must survive');
    assert.ok(raceAll.some((s) => s.title === 'Imported Target'), 'Imported record must also survive under rename');
  });
});

await check('sourceFromWork strips synthetic import format labels from edition while preserving genuine publication editions', async () => {
  await withTempDir(async (archiveDir) => {
    const synthetic = ['PDF', 'Word', 'HTML', 'Markdown', 'Plain Text', 'EPUB', 'PDF edition', 'Project Gutenberg EBook'];
    for (let i = 0; i < synthetic.length; i++) {
      const workId = `w-synth-${i}`;
      await fs.mkdir(path.join(archiveDir, 'books', workId), { recursive: true });
      await fs.writeFile(
        path.join(archiveDir, 'books', workId, 'meta.json'),
        JSON.stringify({
          id: workId,
          title: `Northern Monograph ${i}`,
          author: 'Eleanor Vance',
          edition: synthetic[i],
          publisher: 'Archival Press',
          publisherPlace: 'Oxford',
          year: '2025',
        }),
        'utf8'
      );
      const { source } = await sourceFromWork(archiveDir, workId);
      assert.equal(source.edition, undefined, `Synthetic edition "${synthetic[i]}" must be omitted`);
    }

    const genuine = ['2nd', 'Revised edition', 'Critical edition', 'New Word Study Edition'];
    for (let i = 0; i < genuine.length; i++) {
      const workId = `w-real-${i}`;
      await fs.mkdir(path.join(archiveDir, 'books', workId), { recursive: true });
      await fs.writeFile(
        path.join(archiveDir, 'books', workId, 'meta.json'),
        JSON.stringify({
          id: workId,
          title: `Genuine Book ${i}`,
          author: 'Eleanor Vance',
          edition: genuine[i],
          year: '2025',
        }),
        'utf8'
      );
      const { source } = await sourceFromWork(archiveDir, workId);
      assert.equal(source.edition, genuine[i], `Genuine edition "${genuine[i]}" must be kept`);
    }
  });
});

await check('Bad inputs produce clean 400 errors instead of crashing', async () => {
  await withTempDir(async (archiveDir) => {
    await assert.rejects(() => createSource(archiveDir, { type: 'book' }), (e) => e.statusCode === 400);
    await assert.rejects(() => createSource(archiveDir, { title: 'X', type: 'made-up-type' }), (e) => e.statusCode === 400);
    await assert.rejects(() => getSource(archiveDir, '../etc/passwd'), (e) => e.statusCode === 400);
    assert.throws(() => parseCslJson('{not valid json'), (e) => e.statusCode === 400);
    assert.throws(() => parseZoteroRdf('<not-rdf/>'), (e) => e.statusCode === 400);
    await assert.rejects(() => importSourcesFromText(archiveDir, { content: '   ' }), (e) => e.statusCode === 400);
    await assert.rejects(() => exportSources(archiveDir, { format: 'docx' }), (e) => e.statusCode === 400);
  });
});

if (failed > 0) {
  console.log(`scholar-sources: ${failed} failed`);
  process.exit(1);
}
console.log('scholar-sources: all passed');
