import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';
import { updateWorkMeta, findDuplicateWork, trashWork, restoreWork } from '../server/import/works.mjs';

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

async function bootServer(archiveDir) {
  const srv = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
  return { ...srv, baseUrl: `http://127.0.0.1:${srv.port}` };
}

async function apiJson(baseUrl, method, reqPath, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

function evalCorpus(code) {
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

function buildEpub({ title, author, bodyParagraph, chapterTitle = 'Chapter One' }) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile('META-INF/container.xml', Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'utf8'
  ));
  zip.addFile('OEBPS/content.opf', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language><dc:identifier id="bookid">urn:uuid:${crypto.randomUUID()}</dc:identifier></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>`,
    'utf8'
  ));
  zip.addFile('OEBPS/ch1.xhtml', Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${chapterTitle}</title></head><body><h1>${chapterTitle}</h1><p>${bodyParagraph}</p></body></html>`,
    'utf8'
  ));
  return zip.toBuffer();
}

async function importEpub(baseUrl, buffer, filename) {
  const res = await fetch(`${baseUrl}/api/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/epub+zip', 'x-filename': filename },
    body: buffer,
  });
  assert.equal(res.status, 200, `Expected 200 importing ${filename}, got ${res.status}`);
  return res.json();
}

async function pathExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-works-test-'));
  let srv = null;

  try {
    srv = await bootServer(tmpArchive);

    const epub1Buf = buildEpub({
      title: 'Sea Chart',
      author: 'Ada Tester',
      bodyParagraph: 'The lighthouse stood on the outer shoal with brass lamps trimmed for winter.',
    });
    const epub1Hash = crypto.createHash('sha256').update(epub1Buf).digest('hex');
    const epub2Buf = buildEpub({
      title: 'Les Misérables',
      author: 'Victor Hugo',
      bodyParagraph: 'In 1815, Monsieur Charles-Francois-Bienvenu Myriel was Bishop of Digne.',
    });

    const imp1 = await importEpub(srv.baseUrl, epub1Buf, 'sea-chart.epub');
    const work1Id = imp1.work.id;
    const text1Id = imp1.texts[0];

    const annRes = await apiJson(srv.baseUrl, 'POST', '/api/annotations', {
      textId: text1Id, block: 1, start: 0, end: 14, quote: 'The lighthouse',
      kind: 'note', note: 'Keep this exact marginal note untouched.',
    });
    assert.equal(annRes.status, 201);
    const annotationId = annRes.json.annotation.id;

    const textDir1 = path.join(tmpArchive, 'books', work1Id, 'text');
    const chapterFiles = (await fs.readdir(textDir1)).filter((f) => f.endsWith('.json')).sort();
    const chaptersBefore = await Promise.all(chapterFiles.map((f) => fs.readFile(path.join(textDir1, f), 'utf8')));
    const notesPath1 = path.join(tmpArchive, 'notes', `${work1Id}.jsonl`);
    const notesBefore = await fs.readFile(notesPath1, 'utf8');

    // 1. PATCH /api/works/:id updates metadata, recomputes derived fields, and preserves text & notes
    await check('PATCH /api/works/:id updates metadata and preserves chapter text and notes', async () => {
      const patchBody = {
        id: 'w-should-not-change',
        title: 'Moby-Dick; or, The Whale',
        subtitle: 'A Maritime Study',
        author: 'Herman Melville',
        translator: 'None',
        translationYear: null,
        year: 1851,
        language: 'English',
        originalLanguage: 'English',
        kind: 'novel',
        edition: 'First American',
        note: '  Read alongside sea logs.\nSecond line kept verbatim.  ',
        status: 'reading',
        subjects: ['  Whaling ', 'Nineteenth century', 'Whaling', ''],
        tags: ['  maritime  ', 'classic', 'maritime', '   '],
        collections: ['Sea Shelf', 'Classics', 'Sea Shelf'],
        spineColor: '#6E2E32',
        format: 'hardback',
        rights: 'public domain',
        quotable: false,
      };
      const res = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, patchBody);
      assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.text}`);
      const w = res.json?.work;
      assert.equal(w.id, work1Id);
      assert.equal(w.title, 'Moby-Dick; or, The Whale');
      assert.equal(w.short, 'Moby-Dick');
      assert.equal(w.subtitle, 'A Maritime Study');
      assert.equal(w.author, 'Herman Melville');
      assert.equal(w.authorSort, 'Melville, Herman');
      assert.equal(w.year, 1851);
      assert.equal(w.yearLabel, '1851');
      assert.equal(w.note, patchBody.note);
      assert.equal(w.status, 'reading');
      assert.deepEqual(w.subjects, ['Whaling', 'Nineteenth century']);
      assert.deepEqual(w.tags, ['maritime', 'classic']);
      assert.deepEqual(w.collections, ['Sea Shelf', 'Classics']);
      assert.equal(w.spineColor, '#6e2e32');
      assert.equal(w.format, 'hardback');
      assert.equal(w.quotable, false);
      assert.equal(w.fingerprint, 'moby dick or the whale::herman melville');

      // BC year, null year, and explicit overrides for short / authorSort / yearLabel
      const bc = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, { year: -400 });
      assert.equal(bc.status, 200);
      assert.equal(bc.json.work.yearLabel, '400 BC');

      const clr = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, { year: null });
      assert.equal(clr.status, 200);
      assert.equal(clr.json.work.year, null);
      assert.equal(clr.json.work.yearLabel, '');

      const ov = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, {
        title: 'Moby-Dick; or, The Whale', short: 'Whale',
        author: 'Herman Melville', authorSort: 'Melville, H.',
        year: 1851, yearLabel: 'c. 1851',
      });
      assert.equal(ov.status, 200);
      assert.equal(ov.json.work.short, 'Whale');
      assert.equal(ov.json.work.authorSort, 'Melville, H.');
      assert.equal(ov.json.work.yearLabel, 'c. 1851');

      const chaptersAfter = await Promise.all(chapterFiles.map((f) => fs.readFile(path.join(textDir1, f), 'utf8')));
      assert.deepEqual(chaptersAfter, chaptersBefore, 'Chapter text files were altered');
      assert.equal(await fs.readFile(notesPath1, 'utf8'), notesBefore, 'Notes JSONL was altered');

      // Restart server and verify persistence across reload
      await srv.close();
      srv = await bootServer(tmpArchive);
      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`)).text());
      const reloaded = A.works.find((x) => x.id === work1Id);
      assert.ok(reloaded);
      assert.equal(reloaded.title, 'Moby-Dick; or, The Whale');
      assert.equal(reloaded.short, 'Whale');
      assert.equal(reloaded.author, 'Herman Melville');
      assert.equal(reloaded.authorSort, 'Melville, H.');
      assert.equal(reloaded.year, 1851);
      assert.equal(reloaded.yearLabel, 'c. 1851');
      assert.equal(reloaded.spineColor, '#6e2e32');
      assert.equal(reloaded.note, patchBody.note);
      assert.deepEqual(Array.from(reloaded.tags), ['maritime', 'classic']);
      assert.deepEqual(Array.from(reloaded.collections), ['Sea Shelf', 'Classics']);
      assert.equal(reloaded.annotationCount, 1);
      assert.ok(A.annotations.some((a) => a.id === annotationId));
    });

    // 2. GET /api/collections returns sorted counts
    const imp2 = await importEpub(srv.baseUrl, epub2Buf, 'les-miserables.epub');
    const work2Id = imp2.work.id;

    await check('GET /api/collections returns sorted collection and tag counts', async () => {
      const p2 = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work2Id)}`, {
        collections: ['Classics', 'French Fiction'], tags: ['classic', 'paris'],
      });
      assert.equal(p2.status, 200);
      const res = await apiJson(srv.baseUrl, 'GET', '/api/collections');
      assert.equal(res.status, 200);
      assert.deepEqual(res.json.collections, [
        { name: 'Classics', count: 2 },
        { name: 'French Fiction', count: 1 },
        { name: 'Sea Shelf', count: 1 },
      ]);
      assert.deepEqual(res.json.tags, [
        { name: 'classic', count: 2 },
        { name: 'maritime', count: 1 },
        { name: 'paris', count: 1 },
      ]);
    });

    // 3. findDuplicateWork detects exact-file and case/diacritic-insensitive title+author
    await check('findDuplicateWork detects exact-file and same-title-author duplicates', async () => {
      const exactFallback = await findDuplicateWork(tmpArchive, {
        sourceHash: epub1Hash, title: 'Different Title', author: 'Someone Else',
      });
      assert.equal(exactFallback?.reason, 'exact-file');
      assert.equal(exactFallback?.match.id, work1Id);

      const meta2Path = path.join(tmpArchive, 'books', work2Id, 'meta.json');
      const meta2 = JSON.parse(await fs.readFile(meta2Path, 'utf8'));
      meta2.sourceHash = 'deadbeef'.repeat(8);
      await fs.writeFile(meta2Path, JSON.stringify(meta2, null, 2) + '\n', 'utf8');

      const exactPriority = await findDuplicateWork(tmpArchive, {
        sourceHash: 'DEADBEEF'.repeat(8), title: 'Moby-Dick; or, The Whale', author: 'Herman Melville',
      });
      assert.equal(exactPriority?.reason, 'exact-file');
      assert.equal(exactPriority?.match.id, work2Id);

      const sameTitleAuthor = await findDuplicateWork(tmpArchive, {
        title: '  LES  MISERABLES! ', author: 'victor   hugo',
      });
      assert.equal(sameTitleAuthor?.reason, 'same-title-author');
      assert.equal(sameTitleAuthor?.match.id, work2Id);

      const byFp = await findDuplicateWork(tmpArchive, {
        fingerprint: 'Moby Dick or the Whale::HERMAN MELVILLE',
      });
      assert.equal(byFp?.reason, 'same-title-author');
      assert.equal(byFp?.match.id, work1Id);

      const unknownDir = path.join(tmpArchive, 'books', 'w-untitled-test');
      await fs.mkdir(unknownDir, { recursive: true });
      await fs.writeFile(
        path.join(unknownDir, 'meta.json'),
        JSON.stringify({ id: 'w-untitled-test', title: 'Untitled', author: 'Unknown' }) + '\n',
        'utf8'
      );
      try {
        assert.equal(await findDuplicateWork(tmpArchive, { title: 'Untitled', author: 'Unknown' }), null);
        assert.equal(await findDuplicateWork(tmpArchive, { title: 'Les Misérables', author: '' }), null);
        assert.equal(await findDuplicateWork(tmpArchive, { title: '', author: 'Victor Hugo' }), null);
        assert.equal(await findDuplicateWork(tmpArchive, { title: 'Unrelated Book', author: 'No One' }), null);
      } finally {
        await fs.rm(unknownDir, { recursive: true, force: true });
      }
    });

    // 4. DELETE /api/works/:id trashes book while keeping notes intact
    let trash1Id = null;
    await check('DELETE /api/works/:id trashes book, updates corpus, and keeps notes intact', async () => {
      const delRes = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(work1Id)}`);
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json?.ok, true);
      assert.equal(delRes.json?.workId, work1Id);
      assert.equal(delRes.json?.title, 'Moby-Dick; or, The Whale');
      assert.equal(delRes.json?.notesPreserved, true);
      assert.ok(delRes.json?.id?.startsWith(`${work1Id}-`));
      trash1Id = delRes.json.id;

      assert.equal(await pathExists(path.join(tmpArchive, 'books', work1Id)), false);
      const trashDir = path.join(tmpArchive, 'trash', 'books', trash1Id);
      assert.equal(await pathExists(path.join(trashDir, 'meta.json')), true);
      assert.equal(await pathExists(path.join(trashDir, 'source.epub')), true);
      const trashMeta = JSON.parse(await fs.readFile(path.join(trashDir, 'trash-meta.json'), 'utf8'));
      assert.equal(trashMeta.originalId, work1Id);
      assert.equal(trashMeta.notesPreserved, true);

      assert.equal(await fs.readFile(notesPath1, 'utf8'), notesBefore, 'Notes JSONL must stay untouched');

      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`)).text());
      assert.equal(A.works.some((w) => w.id === work1Id), false);
      assert.ok(A.works.some((w) => w.id === work2Id));
      assert.ok(Array.isArray(A.makeGraph({ nodes: 50, seed: 1 }).nodes));

      const colRes = await apiJson(srv.baseUrl, 'GET', '/api/collections');
      assert.deepEqual(colRes.json.collections, [
        { name: 'Classics', count: 1 },
        { name: 'French Fiction', count: 1 },
      ]);
    });

    // 5. GET /api/trash lists items newest first and POST /api/trash/:id/restore restores book + notes
    await check('GET /api/trash lists items and POST /api/trash/:id/restore restores book and notes', async () => {
      await new Promise((r) => setTimeout(r, 15));
      const del2 = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(work2Id)}`);
      assert.equal(del2.status, 200);
      const trash2Id = del2.json.id;

      const listRes = await apiJson(srv.baseUrl, 'GET', '/api/trash');
      assert.equal(listRes.status, 200);
      assert.deepEqual(listRes.json.items.map((x) => x.id), [trash2Id, trash1Id]);

      const r1 = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(trash1Id)}/restore`);
      assert.equal(r1.status, 200);
      assert.equal(r1.json?.ok, true);
      assert.equal(r1.json?.work?.id, work1Id);

      assert.equal(await pathExists(path.join(tmpArchive, 'books', work1Id, 'meta.json')), true);
      assert.equal(await pathExists(path.join(tmpArchive, 'books', work1Id, 'trash-meta.json')), false);
      assert.equal(await pathExists(path.join(tmpArchive, 'trash', 'books', trash1Id)), false);

      const r2 = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(trash2Id)}/restore`);
      assert.equal(r2.status, 200);
      assert.deepEqual((await apiJson(srv.baseUrl, 'GET', '/api/trash')).json.items, []);

      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`)).text());
      const restored = A.works.find((w) => w.id === work1Id);
      assert.ok(restored);
      assert.equal(restored.annotationCount, 1);
      assert.ok(A.annotations.some((a) => a.id === annotationId && a.workId === work1Id && a.textId === text1Id));
    });

    // 6. Conflict restore assigns -restored-1 id and updates textIds cleanly
    await check('POST /api/trash/:id/restore resolves id conflict without overwriting', async () => {
      const del = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(work1Id)}`);
      assert.equal(del.status, 200);
      const reimp = await importEpub(srv.baseUrl, epub1Buf, 'sea-chart.epub');
      assert.equal(reimp.work.id, work1Id);

      const res = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(del.json.id)}/restore`);
      assert.equal(res.status, 200);
      const restoredId = res.json?.work?.id;
      assert.equal(restoredId, `${work1Id}-restored-1`);
      assert.ok(res.json.work.textIds[0].startsWith(`t-${restoredId.replace(/^w-/, '')}-`));
      assert.equal(await pathExists(path.join(tmpArchive, 'books', work1Id, 'meta.json')), true);
      assert.equal(await pathExists(path.join(tmpArchive, 'books', restoredId, 'meta.json')), true);
    });

    // 7. Invalid inputs (400), path traversal (400), and missing ids (404)
    await check('Invalid inputs, path traversal, and missing ids return 400 and 404', async () => {
      const badPatches = [
        { spineColor: 'red' }, { spineColor: '#fff' }, { spineColor: '#12345g' },
        { title: '' }, { title: '   ' }, { year: '1851' }, { year: 1851.5 },
        { tags: 'maritime' }, { collections: [123] }, { subjects: null }, { quotable: 'yes' },
      ];
      for (const bad of badPatches) {
        const res = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, bad);
        assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(bad)}, got ${res.status}`);
        assert.ok(typeof res.json?.error === 'string' && res.json.error.length > 0 && res.json.error.length < 90);
      }

      for (const [method, reqPath, body] of [
        ['PATCH', '/api/works/..%2Fetc', { title: 'Nope' }],
        ['DELETE', '/api/works/..%5Cfoo'],
        ['POST', '/api/trash/..%2Fbooks/restore'],
      ]) {
        assert.equal((await apiJson(srv.baseUrl, method, reqPath, body)).status, 400);
      }
      await assert.rejects(() => updateWorkMeta(tmpArchive, '../evil', { title: 'X' }), { statusCode: 400 });
      await assert.rejects(() => trashWork(tmpArchive, 'books/evil'), { statusCode: 400 });
      await assert.rejects(() => restoreWork(tmpArchive, '..'), { statusCode: 400 });

      assert.equal((await apiJson(srv.baseUrl, 'PATCH', '/api/works/w-missing', { title: 'Ghost' })).status, 404);
      assert.equal((await apiJson(srv.baseUrl, 'DELETE', '/api/works/w-missing')).status, 404);
      assert.equal((await apiJson(srv.baseUrl, 'POST', '/api/trash/w-missing-123-abcd/restore')).status, 404);
    });
  } finally {
    if (srv) { try { await srv.close(); } catch {} }
    try { await fs.rm(tmpArchive, { recursive: true, force: true }); } catch {}
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
