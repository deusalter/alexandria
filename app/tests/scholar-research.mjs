import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

await check('Quotations carry work/block/page, ignore user comments, resolve back to Reader, and report mismatches', async () => {
  await withTempDir(async (archiveDir) => {
    await seedOneBook(archiveDir);

    // Copy a selection from the Reader
    const copied = await copyQuotationFromReader(archiveDir, {
      workId: 'w-phaedrus',
      textId: 't-phaedrus-1',
      blockId: 't-phaedrus-1:1',
      quote: 'This discovery of yours will create forgetfulness',
      page: '275a',
    });

    assert.equal(copied.quotation.id, 'q-001');
    assert.equal(copied.quotation.workId, 'w-phaedrus');
    assert.equal(copied.quotation.blockId, 't-phaedrus-1:1');
    assert.equal(copied.quotation.page, '275a');
    assert.equal(copied.quotation.start, 0);
    assert.equal(copied.quotation.end, 49);
    assert.equal(copied.citation, '[@plato-phaedrus, p. 275a]');
    assert.ok(!copied.marker.includes('\n'), 'Marker must be a single line');
    assert.ok(copied.marker.startsWith('<!-- ax-quote '));
    assert.ok(copied.markdown.includes(copied.marker));

    // Clicking the quotation resolves directly back to the live Reader passage
    const resolvedById = await resolveQuotationTarget(archiveDir, 'q-001');
    assert.equal(resolvedById.exists, true);
    assert.equal(resolvedById.route, '#reader/t-phaedrus-1/t-phaedrus-1:1');
    assert.equal(resolvedById.page, '275a');

    const resolvedByMarker = await resolveQuotationTarget(archiveDir, copied.marker);
    assert.equal(resolvedByMarker.exists, true);
    assert.equal(resolvedByMarker.blockId, 't-phaedrus-1:1');

    // User notes-to-self HTML comments are completely ignored
    const mdExact = `<!-- note to self: expand intro -->\nPlato warns ${copied.markdown}\n`;
    const markers = parseQuotationMarkers(mdExact);
    assert.equal(markers.length, 1);
    assert.equal(markers[0].id, 'q-001');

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

    // Missing source block reports source_missing
    const missingMarker = '“Some text” <!-- ax-quote work="w-phaedrus" text="t-phaedrus-1" block="t-phaedrus-1:99" page="300" -->';
    const checkMissing = await verifyQuotations(archiveDir, { markdown: missingMarker });
    assert.equal(checkMissing.ok, false);
    assert.equal(checkMissing.sourceMissing, 1);

    // Delete moves quotation to trash
    assert.equal((await listQuotations(archiveDir)).length, 2);
    const del = await deleteQuotation(archiveDir, 'q-001');
    assert.equal(del.ok, true);
    assert.ok(del.trashedTo.startsWith('trash/scholar/quotations/'));
  });
});

await check('Quotations work against a real seeded book from dev-archive', async () => {
  const devArchive = path.join(APP_DIR, 'dev-archive');
  const copied = await copyQuotationFromReader(devArchive, {
    workId: 'w-phaedrus',
    textId: 't-phaedrus-1',
    blockId: 't-phaedrus-1:1',
    start: 0,
    end: 30,
    page: '1',
    save: false,
  });
  assert.equal(copied.quotation.quote.length, 30);
  const verified = await verifyQuotations(devArchive, { markdown: copied.markdown });
  assert.equal(verified.ok, true);
  assert.equal(verified.exact, 1);
});

await check('Research projects and notes (questions, claims, evidence) persist in readable plain files and link to exact passages', async () => {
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
    assert.equal(pInfo.noteCount, 3);
    assert.deepEqual(pInfo.counts, { question: 1, claim: 1, evidence: 1 });

    // Update project & trash note / trash project (never permanent delete)
    const pUpd = await updateProject(archiveDir, proj.id, { title: 'Memory & Writing' });
    assert.equal(pUpd.title, 'Memory & Writing');

    const delNote = await deleteResearchNote(archiveDir, proj.id, q1.id);
    assert.ok(delNote.trashedTo.startsWith('trash/scholar/notes/'));
    assert.equal(await getResearchNote(archiveDir, proj.id, q1.id), null);

    const delProj = await deleteProject(archiveDir, proj.id);
    assert.ok(delProj.trashedTo.startsWith('trash/scholar/projects/'));
    assert.equal(await getProject(archiveDir, proj.id), null);
  });
});

await check('DOI and ISBN lookup validates offline, refuses without confirm: true, discloses service, and maps Crossref & Open Library', async () => {
  // Normalization & checksum validation
  assert.equal(normalizeDoi('https://doi.org/10.1016/j.jhg.2019.01.004'), '10.1016/j.jhg.2019.01.004');
  assert.equal(normalizeIsbn('978-0-521-84776-6'), '9780521847766');
  assert.equal(normalizeIsbn('0-306-40615-2'), '0306406152');
  assert.throws(() => normalizeIsbn('978-0-521-84776-0'), (e) => e.statusCode === 400);
  assert.throws(() => normalizeDoi('not-a-doi'), (e) => e.statusCode === 400);

  // Offline disclosure names exact service & URL
  const doiInfo = describeLookup({ doi: '10.1016/j.jhg.2019.01.004' });
  assert.equal(doiInfo.service.name, 'Crossref');
  assert.equal(doiInfo.service.host, 'api.crossref.org');

  const isbnInfo = describeLookup({ isbn: '978-0-521-84776-6' });
  assert.equal(isbnInfo.service.name, 'Open Library');
  assert.equal(isbnInfo.service.host, 'openlibrary.org');

  // Refuses network call when confirm !== true
  let networkCalled = false;
  const spyFetch = async () => { networkCalled = true; throw new Error('Should not be called'); };
  await assert.rejects(
    () => lookupSource({ doi: '10.1016/j.jhg.2019.01.004', confirm: false, fetchImpl: spyFetch }),
    (e) => e.statusCode === 400 && e.message.includes('Crossref')
  );
  assert.equal(networkCalled, false);

  // Confirmed DOI lookup maps Crossref JSON -> CSL-JSON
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
            title: ['Phantom Reefs'],
            subtitle: ['A Hydrographic History'],
            author: [{ given: 'Tobias', family: 'Reuss' }],
            'container-title': ['Journal of Historical Geography'],
            volume: '48',
            issue: '2',
            page: '112-134',
            publisher: 'Elsevier',
            'published-print': { 'date-parts': [[2019, 6]] },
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
  assert.equal(doiRes.source.title, 'Phantom Reefs: A Hydrographic History');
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
