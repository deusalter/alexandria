import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';
import { writeImportedWork } from '../server/import/common.mjs';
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

let activeToken = '';

async function bootServer(archiveDir) {
  const srv = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
  activeToken = srv.token || '';
  return { ...srv, baseUrl: `http://127.0.0.1:${srv.port}` };
}

async function apiJson(baseUrl, method, reqPath, body) {
  const init = { method, headers: activeToken ? { 'X-Alexandria-Token': activeToken } : {} };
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
  const headers = { 'Content-Type': 'application/epub+zip', 'x-filename': filename };
  if (activeToken) headers['X-Alexandria-Token'] = activeToken;
  const res = await fetch(`${baseUrl}/api/import`, {
    method: 'POST',
    headers,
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
      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: { 'X-Alexandria-Token': srv.token } })).text());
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

      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: { 'X-Alexandria-Token': srv.token } })).text());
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

      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: { 'X-Alexandria-Token': srv.token } })).text());
      const restored = A.works.find((w) => w.id === work1Id);
      assert.ok(restored);
      assert.equal(restored.annotationCount, 1);
      assert.ok(A.annotations.some((a) => a.id === annotationId && a.workId === work1Id && a.textId === text1Id));
    });

    // 6. Trash + re-import exact same file + restore preserves ALL user details, reading state, chapter text, and merges new additions
    await check('Trash + re-import same file + restore preserves details, reading state, chapter blocks, and merges additions', async () => {
      const tinyPng = Buffer.from(
        '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000000e49444154789c63604002300000001e00072a61448e0000000049454e44ae426082',
        'hex'
      );
      const coverRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(work1Id)}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png', 'X-Alexandria-Token': srv.token },
        body: tinyPng,
      });
      assert.equal(coverRes.status, 200);

      const patch = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, {
        title: 'My Own Title',
        author: 'My Own Author',
        status: 'finished',
        kind: 'essay',
        language: 'French',
        year: 1851,
        note: 'Original reading note before trash.',
        tags: ['Maritime', 'Favorites'],
        collections: ['Sea Shelf'],
        series: 'Voyages',
        quotable: false,
        spineColor: '#2a4d69',
      });
      assert.equal(patch.status, 200);

      // Simulate reading state (progress, timesRead, lastOpened, acquired, motifs) and an OCR-appended chapter block
      const work1MetaPath = path.join(tmpArchive, 'books', work1Id, 'meta.json');
      const curMeta = JSON.parse(await fs.readFile(work1MetaPath, 'utf8'));
      curMeta.progress = 1;
      curMeta.timesRead = 3;
      curMeta.lastOpened = '2025-05-05';
      curMeta.acquired = '2020-01-01';
      curMeta.motifs = ['storm'];
      await fs.writeFile(work1MetaPath, JSON.stringify(curMeta, null, 2) + '\n', 'utf8');

      const ch1Path = path.join(tmpArchive, 'books', work1Id, 'text', '001.json');
      const ch1Before = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
      const ocrBlockId = `${ch1Before.id}:99`;
      ch1Before.blocks.push({ id: ocrBlockId, n: 99, kind: 'p', type: 'para', text: 'Recognised scanned passage kept intact.' });
      await fs.writeFile(ch1Path, JSON.stringify(ch1Before, null, 2) + '\n', 'utf8');

      // (a) Active copy has empty note after re-import -> restores trashed folder with ALL user fields, reading state, custom cover, and chapter blocks
      const delEmpty = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(work1Id)}`);
      assert.equal(delEmpty.status, 200);
      const reimpEmpty = await importEpub(srv.baseUrl, epub1Buf, 'sea-chart.epub');
      assert.equal(reimpEmpty.work.id, work1Id);
      assert.equal(reimpEmpty.work.title, 'Sea Chart');

      const resEmpty = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(delEmpty.json.id)}/restore`);
      assert.equal(resEmpty.status, 200);
      assert.equal(resEmpty.json?.merged, true);
      assert.equal(resEmpty.json?.work?.id, work1Id);
      assert.equal(resEmpty.json.work.title, 'My Own Title');
      assert.equal(resEmpty.json.work.author, 'My Own Author');
      assert.equal(resEmpty.json.work.status, 'finished');
      assert.equal(resEmpty.json.work.progress, 1);
      assert.equal(resEmpty.json.work.timesRead, 3);
      assert.equal(resEmpty.json.work.lastOpened, '2025-05-05');
      assert.equal(resEmpty.json.work.acquired, '2020-01-01');
      assert.equal(resEmpty.json.work.kind, 'essay');
      assert.equal(resEmpty.json.work.language, 'French');
      assert.equal(resEmpty.json.work.year, 1851);
      assert.deepEqual(resEmpty.json.work.motifs, ['storm']);
      assert.equal(resEmpty.json.work.note, 'Original reading note before trash.');
      assert.equal(resEmpty.json.work.coverCustom, true);
      assert.equal(await pathExists(path.join(tmpArchive, 'books', work1Id, resEmpty.json.work.cover.file)), true);
      assert.equal(await pathExists(path.join(tmpArchive, 'books', `${work1Id}-restored-1`)), false);
      const ch1AfterEmpty = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
      assert.ok(ch1AfterEmpty.blocks.some((b) => b.id === ocrBlockId && b.text.includes('Recognised scanned passage')), 'Restored chapter must keep recognised blocks');

      // (b) Active copy also received a new note and tag; verify retry after failed trash/replaced setup does not duplicate notes
      const del = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(work1Id)}`);
      assert.equal(del.status, 200);
      const sameTrashId = del.json.id;

      const reimp = await importEpub(srv.baseUrl, epub1Buf, 'sea-chart.epub');
      assert.equal(reimp.work.id, work1Id);
      await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(work1Id)}`, {
        tags: ['NewTag'],
        note: 'Second note added after re-import.',
      });

      // Block trash/replaced with a temporary file, force restore failure, unblock, then retry cleanly
      const replacedDirPath = path.join(tmpArchive, 'trash', 'replaced');
      await fs.rm(replacedDirPath, { recursive: true, force: true });
      await fs.writeFile(replacedDirPath, 'blocker', 'utf8');
      await assert.rejects(() => restoreWork(tmpArchive, sameTrashId));
      await fs.unlink(replacedDirPath);

      const res = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(sameTrashId)}/restore`);
      assert.equal(res.status, 200);
      assert.equal(res.json?.ok, true);
      assert.equal(res.json?.merged, true);
      assert.equal(res.json?.work?.id, work1Id, 'Must merge into the active work instead of creating -restored-1');
      assert.equal(await pathExists(path.join(tmpArchive, 'books', `${work1Id}-restored-1`)), false);
      assert.equal(res.json.work.title, 'My Own Title');
      assert.equal(res.json.work.status, 'finished');
      assert.deepEqual(res.json.work.tags, ['Maritime', 'Favorites', 'NewTag']);
      assert.deepEqual(res.json.work.collections, ['Sea Shelf']);
      assert.equal(res.json.work.series, 'Voyages');
      assert.equal(res.json.work.quotable, false);
      assert.equal(res.json.work.spineColor, '#2a4d69');
      assert.equal(res.json.work.coverCustom, true);
      assert.equal(res.json.work.note, 'Original reading note before trash.\n\nSecond note added after re-import.');

      // Superseded copy lives in archive trash/replaced/ (not hidden .trash/) and GET /api/trash no longer lists the merged item
      const replacedEntries = await fs.readdir(replacedDirPath);
      assert.ok(replacedEntries.some((name) => name.startsWith(`restore-${work1Id}-`)), 'Superseded re-import must be kept in trash/replaced/');
      const trashAfter = await apiJson(srv.baseUrl, 'GET', '/api/trash');
      assert.equal(trashAfter.json.items.some((x) => x.id === sameTrashId), false);
      const A = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: { 'X-Alexandria-Token': srv.token } })).text());
      assert.equal(A.works.filter((w) => w.id.startsWith(work1Id)).length, 1);
      assert.ok(A.annotations.some((a) => a.id === annotationId && a.workId === work1Id));

      // (c) Active re-imported copy has strictly more recognised OCR pages (meta.ocr.done) ->
      //     active copy's recognised chapters and OCR state stay while trashed copy's details are restored
      const delBeforeOcr = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(work1Id)}`);
      assert.equal(delBeforeOcr.status, 200);
      const reimpForOcr = await importEpub(srv.baseUrl, epub1Buf, 'sea-chart.epub');
      assert.equal(reimpForOcr.work.id, work1Id);

      const activeMetaOcr = JSON.parse(await fs.readFile(work1MetaPath, 'utf8'));
      activeMetaOcr.ocr = { status: 'done', done: 5, total: 5, lang: 'en' };
      activeMetaOcr.ocrProgress = { ...activeMetaOcr.ocr };
      await fs.writeFile(work1MetaPath, JSON.stringify(activeMetaOcr, null, 2) + '\n', 'utf8');

      const activeChOcr = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
      const activeOcrBlockId = `${activeChOcr.id}:200`;
      activeChOcr.blocks.push({ id: activeOcrBlockId, n: 200, kind: 'p', type: 'para', text: 'Newly recognised active OCR text.' });
      await fs.writeFile(ch1Path, JSON.stringify(activeChOcr, null, 2) + '\n', 'utf8');

      const resKeepActive = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(delBeforeOcr.json.id)}/restore`);
      assert.equal(resKeepActive.status, 200);
      assert.equal(resKeepActive.json?.merged, true);
      assert.equal(resKeepActive.json?.work?.id, work1Id);
      assert.equal(resKeepActive.json.work.title, 'My Own Title', 'Trashed details must still be restored when keeping active OCR chapters');
      assert.equal(resKeepActive.json.work.status, 'finished');
      assert.equal(resKeepActive.json.work.ocr?.done, 5, 'Active OCR progress must be preserved');
      assert.equal(resKeepActive.json.work.coverCustom, true, 'Trashed custom cover must be carried over');
      const chAfterKeepActive = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
      assert.ok(
        chAfterKeepActive.blocks.some((b) => b.id === activeOcrBlockId && b.text.includes('Newly recognised active OCR text.')),
        'Active copy recognised chapter text must not be discarded when meta.ocr.done is higher'
      );
    });

    // 6b. Conflict restore assigns -restored-1 id when a DIFFERENT book occupies originalId
    await check('POST /api/trash/:id/restore resolves id conflict with different book without overwriting', async () => {
      const conflictBuf = buildEpub({
        title: 'Conflict Book',
        author: 'Jane Writer',
        bodyParagraph: 'Original text of the book that will be trashed before another occupies its slot.',
      });
      const imp = await importEpub(srv.baseUrl, conflictBuf, 'conflict-book.epub');
      const cid = imp.work.id;
      const del = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(cid)}`);
      assert.equal(del.status, 200);

      const occupantDir = path.join(tmpArchive, 'books', cid);
      await fs.mkdir(path.join(occupantDir, 'text'), { recursive: true });
      await fs.writeFile(
        path.join(occupantDir, 'meta.json'),
        JSON.stringify({
          id: cid,
          title: 'Different Occupant Book',
          author: 'Other Author',
          sourceHash: '11'.repeat(32),
          textIds: [`t-${cid.replace(/^w-/, '')}-1`],
        }) + '\n',
        'utf8'
      );

      const res = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(del.json.id)}/restore`);
      assert.equal(res.status, 200);
      assert.equal(res.json?.merged, undefined);
      const restoredId = res.json?.work?.id;
      assert.equal(restoredId, `${cid}-restored-1`);
      assert.ok(res.json.work.textIds[0].startsWith(`t-${restoredId.replace(/^w-/, '')}-`));
      assert.equal(await pathExists(path.join(tmpArchive, 'books', cid, 'meta.json')), true);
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

    // 8. Trashing a book then importing a different book with the same short title never steals its id or notes
    await check('Trashed book keeps its id and notes when a different same-title book is imported', async () => {
      const dickinsonBuf = buildEpub({
        title: 'Poems',
        author: 'Emily Dickinson',
        bodyParagraph: 'Because I could not stop for Death, He kindly stopped for me.',
      });
      const keatsBuf = buildEpub({
        title: 'Poems',
        author: 'John Keats',
        bodyParagraph: 'Season of mists and mellow fruitfulness, close bosom-friend of the maturing sun.',
      });

      const dImp = await importEpub(srv.baseUrl, dickinsonBuf, 'dickinson.epub');
      const dId = dImp.work.id;
      const dTextId = dImp.texts[0];
      assert.equal(dId, 'w-poems');

      const dNote = await apiJson(srv.baseUrl, 'POST', '/api/annotations', {
        textId: dTextId, block: 1, start: 0, end: 34, quote: 'Because I could not stop for Death',
        kind: 'note', note: 'Dickinson note must stay on Dickinson.',
      });
      assert.equal(dNote.status, 201);

      const dTrash = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${encodeURIComponent(dId)}`);
      assert.equal(dTrash.status, 200);

      // Import Keats's "Poems" while Dickinson is in trash
      const kImp = await importEpub(srv.baseUrl, keatsBuf, 'keats.epub');
      assert.notEqual(kImp.work.id, dId, 'Keats must not reuse trashed Dickinson work id');

      // Keats must NOT show Dickinson's note
      const A1 = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: { 'X-Alexandria-Token': srv.token } })).text());
      const keatsWork = A1.works.find((w) => w.id === kImp.work.id);
      assert.ok(keatsWork);
      assert.equal(keatsWork.annotationCount || 0, 0, 'Keats inherited Dickinson notes');

      // Restoring Dickinson returns her to her original id with her note intact
      const dRestored = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(dTrash.json.id)}/restore`);
      assert.equal(dRestored.status, 200);
      assert.equal(dRestored.json.work.id, dId, 'Dickinson should restore to her original work id');

      const A2 = evalCorpus(await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: { 'X-Alexandria-Token': srv.token } })).text());
      const restoredDickinson = A2.works.find((w) => w.id === dId);
      assert.ok(restoredDickinson);
      assert.equal(restoredDickinson.annotationCount, 1);
      assert.ok(A2.annotations.some((a) => a.workId === dId && a.note === 'Dickinson note must stay on Dickinson.'));

      // Also verify an orphaned notes/<id>.jsonl (with no book and no trash) is never claimed by a new book
      const orphanBuf = buildEpub({
        title: 'Orphaned Title',
        author: 'New Author',
        bodyParagraph: 'Fresh book whose slug collides with an existing orphaned notes file.',
      });
      await fs.mkdir(path.join(tmpArchive, 'notes'), { recursive: true });
      await fs.writeFile(
        path.join(tmpArchive, 'notes', 'w-orphaned-title.jsonl'),
        JSON.stringify({ id: 'a-orphan', workId: 'w-orphaned-title', textId: 't-orphaned-title-1', note: 'Orphan' }) + '\n',
        'utf8'
      );
      const oImp = await importEpub(srv.baseUrl, orphanBuf, 'orphan.epub');
      assert.notEqual(oImp.work.id, 'w-orphaned-title', 'New book must not claim an orphaned notes file');
    });

    // 9. Re-importing the exact same EPUB preserves all user edits (note, tags, collections, author, status, etc.)
    await check('Re-importing the same EPUB preserves user metadata edits', async () => {
      const bookBuf = buildEpub({
        title: 'Field Guide',
        author: 'Initial Author',
        bodyParagraph: 'Mosses grow thickest on the northern face of damp limestone walls.',
      });
      const first = await importEpub(srv.baseUrl, bookBuf, 'field-guide.epub');
      const id = first.work.id;

      const patched = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(id)}`, {
        title: 'Field Guide to Northern Mosses',
        short: 'Moss Guide',
        author: 'Clara Bryophyte',
        authorSort: 'Bryophyte, C.',
        year: 1924,
        yearLabel: '1924 ed.',
        status: 'reading',
        note: 'Personal field observations kept verbatim.',
        tags: ['botany', 'bryology'],
        collections: ['Natural History'],
        spineColor: '#354d3e',
        quotable: false,
      });
      assert.equal(patched.status, 200);

      // Re-import the exact same EPUB bytes
      const second = await importEpub(srv.baseUrl, bookBuf, 'field-guide.epub');
      assert.equal(second.work.id, id);
      assert.equal(second.work.title, 'Field Guide to Northern Mosses');
      assert.equal(second.work.short, 'Moss Guide');
      assert.equal(second.work.author, 'Clara Bryophyte');
      assert.equal(second.work.authorSort, 'Bryophyte, C.');
      assert.equal(second.work.year, 1924);
      assert.equal(second.work.yearLabel, '1924 ed.');
      assert.equal(second.work.status, 'reading');
      assert.equal(second.work.note, 'Personal field observations kept verbatim.');
      assert.deepEqual(second.work.tags, ['botany', 'bryology']);
      assert.deepEqual(second.work.collections, ['Natural History']);
      assert.equal(second.work.spineColor, '#354d3e');
      assert.equal(second.work.quotable, false);
    });

    // 10. Simultaneous PATCHes serialize without losing edits; unchanged title/author keep custom short/sort
    await check('Simultaneous PATCHes do not lose edits and unchanged fields preserve custom overrides', async () => {
      const bookBuf = buildEpub({
        title: 'Concurrent Test; or, Parallelism',
        author: 'Grace Hopper',
        bodyParagraph: 'Every atomic update must survive parallel requests on the same book.',
      });
      const imp = await importEpub(srv.baseUrl, bookBuf, 'concurrent.epub');
      const id = imp.work.id;

      // Set custom short, authorSort, yearLabel
      const setup = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(id)}`, {
        short: 'Custom Short',
        authorSort: 'Hopper, G.',
        year: 1952,
        yearLabel: 'c. 1952',
      });
      assert.equal(setup.status, 200);

      // Repeating unchanged title/author/year must NOT overwrite custom short/authorSort/yearLabel
      const repeat = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(id)}`, {
        title: 'Concurrent Test; or, Parallelism',
        author: 'Grace Hopper',
        year: 1952,
        status: 'reading',
      });
      assert.equal(repeat.status, 200);
      assert.equal(repeat.json.work.short, 'Custom Short');
      assert.equal(repeat.json.work.authorSort, 'Hopper, G.');
      assert.equal(repeat.json.work.yearLabel, 'c. 1952');

      // Fire 8 concurrent PATCH requests touching distinct fields
      const patches = [
        { subtitle: 'A Study' },
        { translator: 'Jane Doe' },
        { edition: 'Second' },
        { note: 'Concurrent note' },
        { tags: ['systems'] },
        { collections: ['Computing'] },
        { spineColor: '#2b3a55' },
        { rights: 'CC-BY' },
      ];
      const results = await Promise.all(
        patches.map((p) => apiJson(srv.baseUrl, 'PATCH', `/api/works/${encodeURIComponent(id)}`, p))
      );
      for (const r of results) assert.equal(r.status, 200);

      const finalMeta = JSON.parse(await fs.readFile(path.join(tmpArchive, 'books', id, 'meta.json'), 'utf8'));
      assert.equal(finalMeta.subtitle, 'A Study');
      assert.equal(finalMeta.translator, 'Jane Doe');
      assert.equal(finalMeta.edition, 'Second');
      assert.equal(finalMeta.note, 'Concurrent note');
      assert.deepEqual(finalMeta.tags, ['systems']);
      assert.deepEqual(finalMeta.collections, ['Computing']);
      assert.equal(finalMeta.spineColor, '#2b3a55');
      assert.equal(finalMeta.rights, 'CC-BY');
    });

    // 11. Book with damaged meta.json can still be trashed cleanly and returns 400 on PATCH
    await check('Damaged meta.json returns 400 on PATCH and can still be moved to trash', async () => {
      const damagedDir = path.join(tmpArchive, 'books', 'w-damaged-meta');
      await fs.mkdir(damagedDir, { recursive: true });
      await fs.writeFile(path.join(damagedDir, 'meta.json'), '{not valid json', 'utf8');

      const patchRes = await apiJson(srv.baseUrl, 'PATCH', '/api/works/w-damaged-meta', { title: 'Fix' });
      assert.equal(patchRes.status, 400);
      assert.ok(patchRes.json?.error && patchRes.json.error.length < 90);

      const delRes = await apiJson(srv.baseUrl, 'DELETE', '/api/works/w-damaged-meta');
      assert.equal(delRes.status, 200, `Expected 200 trashing damaged book, got ${delRes.status}: ${delRes.text}`);
      assert.equal(delRes.json?.ok, true);
      assert.equal(delRes.json?.workId, 'w-damaged-meta');
      assert.equal(await pathExists(damagedDir), false);
    });
    // A replace takes a while. What happens to the book meanwhile must hold.
    const written = (id, words, midway, more = {}) => {
      let ran = false;
      const text = {
        filename: `${id}--ch1.json`,
        get data() {
          if (!ran) midway?.();
          ran = true;
          return { id: `${id}--ch1`, workId: id, blocks: [{ type: 'p', text: words }] };
        },
      };
      return writeImportedWork(tmpArchive, {
        workMeta: { id, title: 'As Imported', author: 'Ada Writer', textIds: [`${id}--ch1`] },
        sourceBuffer: Buffer.from(words),
        sourceExt: '.md',
        builtTexts: [text],
        ...more,
      });
    };
    const bookFile = (id, ...rest) => path.join(tmpArchive, 'books', id, ...rest);
    const readMeta = async (id) => JSON.parse(await fs.readFile(bookFile(id, 'meta.json'), 'utf8'));

    await check('A title and cover you change while a book is being replaced are kept', async () => {
      await written('w-mid-edit', 'first words');
      let patched;
      await written('w-mid-edit', 'second words', () => {
        const meta = JSON.parse(fsSync.readFileSync(bookFile('w-mid-edit', 'meta.json'), 'utf8'));
        fsSync.writeFileSync(bookFile('w-mid-edit', 'cover.png'), 'MY-PICTURE');
        fsSync.writeFileSync(
          bookFile('w-mid-edit', 'meta.json'),
          JSON.stringify({ ...meta, title: 'My Title', cover: { file: 'cover.png' }, coverCustom: true })
        );
      }, {
        // Asked for during the swap itself: it waits, and lands on the new book.
        onCommit: () => { patched = updateWorkMeta(tmpArchive, 'w-mid-edit', { note: 'MY-NOTE' }); },
      });
      await patched;
      const meta = await readMeta('w-mid-edit');
      assert.equal(meta.title, 'My Title');
      assert.equal(meta.note, 'MY-NOTE');
      assert.equal(await fs.readFile(bookFile('w-mid-edit', 'cover.png'), 'utf8'), 'MY-PICTURE');
      assert.equal(await fs.readFile(bookFile('w-mid-edit', 'source.md'), 'utf8'), 'second words');
    });

    await check('A book moved to the trash while it is being replaced stays there', async () => {
      await written('w-mid-trash', 'first words');
      const aside = path.join(tmpArchive, 'trash', 'w-mid-trash-aside');
      await fs.mkdir(path.dirname(aside), { recursive: true });
      await assert.rejects(
        written('w-mid-trash', 'second words', () => fsSync.renameSync(bookFile('w-mid-trash'), aside)),
        /moved to the trash/
      );
      assert.equal(await pathExists(bookFile('w-mid-trash')), false);
      assert.equal(await fs.readFile(path.join(aside, 'source.md'), 'utf8'), 'first words');
    });

    await check('A replace that stopped half way is put right when the app starts', async () => {
      const staging = path.join(tmpArchive, '.alexandria', 'import-staging');
      await fs.mkdir(staging, { recursive: true });
      // Stopped between the two renames: the only copy of the book is in staging.
      await written('w-lost', 'the only copy');
      await fs.rename(bookFile('w-lost'), path.join(staging, 'prev-w-lost-1700000000000-abcd'));
      // Stopped after them: the new book is in place, and the old one still holds a file of yours.
      await written('w-done', 'new words');
      const old = path.join(staging, 'prev-w-done-1700000000000-ef01');
      await fs.mkdir(old, { recursive: true });
      await fs.writeFile(path.join(old, 'mine.txt'), 'KEEP-THESE-WORDS');

      await srv.close();
      srv = await bootServer(tmpArchive);

      assert.equal(await fs.readFile(bookFile('w-lost', 'source.md'), 'utf8'), 'the only copy');
      assert.equal((await readMeta('w-lost')).title, 'As Imported');
      const keptAt = path.join(tmpArchive, 'trash', 'replaced', 'w-done-1700000000000-ef01', 'mine.txt');
      assert.equal(await fs.readFile(keptAt, 'utf8'), 'KEEP-THESE-WORDS');
      assert.equal(await pathExists(old), false);
      assert.equal(await fs.readFile(bookFile('w-done', 'source.md'), 'utf8'), 'new words');
    });

    await check('Restoring a trashed copy after re-adding keeps newer title/author edits while preserving earlier edits on other fields', async () => {
      const sameBuf = buildEpub({
        title: 'Original Sea Title',
        author: 'Original Author',
        bodyParagraph: 'The fog lay thick over the outer buoy while the keeper logged the tide.',
      });
      const first = await importEpub(srv.baseUrl, sameBuf, 'fog-buoy.epub');
      await updateWorkMeta(tmpArchive, first.work.id, { publisher: 'Harbour Press' });
      const trashed = await trashWork(tmpArchive, first.work.id);
      const second = await importEpub(srv.baseUrl, sameBuf, 'fog-buoy.epub');
      await updateWorkMeta(tmpArchive, second.work.id, { title: 'Edited Sea Title', author: 'Edited Author' });
      const restored = await restoreWork(tmpArchive, trashed.id);
      assert.equal(restored.work.title, 'Edited Sea Title');
      assert.equal(restored.work.author, 'Edited Author');
      assert.equal(restored.work.publisher, 'Harbour Press');

      // Reverse: if only the trashed copy was edited before trashing and the re-import was not edited, keep the trashed edits.
      const sameBuf2 = buildEpub({
        title: 'Second Original',
        author: 'Second Author',
        bodyParagraph: 'The winter bell rang three times from the wooden jetty.',
      });
      const a1 = await importEpub(srv.baseUrl, sameBuf2, 'winter-bell.epub');
      await updateWorkMeta(tmpArchive, a1.work.id, { title: 'Renamed Before Trash', author: 'Author Before Trash' });
      const tr2 = await trashWork(tmpArchive, a1.work.id);
      await importEpub(srv.baseUrl, sameBuf2, 'winter-bell.epub');
      const rest2 = await restoreWork(tmpArchive, tr2.id);
      assert.equal(rest2.work.title, 'Renamed Before Trash');
      assert.equal(rest2.work.author, 'Author Before Trash');
    });

    await check('Restoring a trashed source book keeps the person’s own title, author, and year over the catalogue name', async () => {
      const txtContent = 'Raw File Heading\n\nChapter 1\n\nThe tide gauges were inspected before the winter gale.\n';
      const srcId = 'cat-study-1';
      const srcDir = path.join(tmpArchive, 'scholar', 'sources');
      const fileDir = path.join(tmpArchive, 'scholar', 'files', srcId);
      await fs.mkdir(srcDir, { recursive: true });
      await fs.mkdir(fileDir, { recursive: true });
      await fs.writeFile(path.join(fileDir, 'study.txt'), txtContent, 'utf8');
      await fs.writeFile(path.join(srcDir, `${srcId}.json`), JSON.stringify({
        id: srcId,
        type: 'book',
        title: 'Catalogue Title: a Study',
        author: [{ given: 'Catalogue', family: 'Author' }],
        issued: { 'date-parts': [[1901]] },
        'x-alexandria': {
          attachments: [{ filename: 'study.txt', path: `scholar/files/${srcId}/study.txt`, mimeType: 'text/plain' }],
        },
      }, null, 2), 'utf8');

      // 1. Read source into Library (applies catalogue title/author/year without stamping user edits).
      const read1 = await apiJson(srv.baseUrl, 'POST', `/api/scholar/sources/${srcId}/read`, {});
      assert.equal(read1.status, 201, read1.text);
      const wid = read1.json.workId;
      assert.ok(wid);

      // 2. Person edits title, author, and year.
      const patchRes = await apiJson(srv.baseUrl, 'PATCH', `/api/works/${wid}`, {
        title: 'What I Call It',
        author: 'My Own Author',
        year: 1925,
      });
      assert.equal(patchRes.status, 200, patchRes.text);

      // 3. Delete (trash) the book.
      const delRes = await apiJson(srv.baseUrl, 'DELETE', `/api/works/${wid}`);
      assert.equal(delRes.status, 200, delRes.text);
      const trashId = delRes.json.id || delRes.json.trashId;
      assert.ok(trashId, JSON.stringify(delRes.json));

      // 4. Read the same source again (re-imports with catalogue title/author/year).
      const read2 = await apiJson(srv.baseUrl, 'POST', `/api/scholar/sources/${srcId}/read`, {});
      assert.equal(read2.status, 201, read2.text);

      // 5. Restore the trashed book -> person's own title, author, and year must survive.
      const restRes = await apiJson(srv.baseUrl, 'POST', `/api/trash/${encodeURIComponent(trashId)}/restore`);
      assert.equal(restRes.status, 200, restRes.text);
      assert.equal(restRes.json.work.title, 'What I Call It');
      assert.equal(restRes.json.work.author, 'My Own Author');
      assert.equal(restRes.json.work.year, 1925);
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
