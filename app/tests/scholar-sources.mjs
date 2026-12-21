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

    // Unknown work returns 404
    await assert.rejects(
      () => sourceFromWork(archiveDir, 'w-does-not-exist'),
      (err) => err.statusCode === 404
    );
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
