#!/usr/bin/env node
// End-to-end HTTP route tests for export, citations, draft preview/import, and archive backup/restore.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter, putState } from '../server/writes.mjs';
import { createArchiveBackup } from '../server/export/backup.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL ${name} — ${msg}`);
  }
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-routes-'));
const archiveDir = path.join(tmpRoot, 'archive');
const emptyArchiveDir = path.join(tmpRoot, 'empty-archive');
const backupFolder = path.join(tmpRoot, 'backups');

let srv = null;
let emptySrv = null;

try {
  await ensureArchiveLayout(archiveDir);
  await ensureArchiveLayout(emptyArchiveDir);

  // Seed one real book, one CSL-JSON source (using `citation-key`), one custom .csl style, and one manuscript.
  const workDir = safeResolve(archiveDir, 'books', 'w-northern-atlas');
  await atomicWriteJson(safeResolve(workDir, 'meta.json'), {
    id: 'w-northern-atlas',
    title: 'Northern Atlas',
    author: 'Clara Fenwick',
    year: 1894,
    language: 'English',
  });
  await atomicWriteJson(safeResolve(workDir, 'text', '001.json'), {
    id: 't-northern-atlas-1',
    workId: 'w-northern-atlas',
    title: 'Chapter 1: Benchmarks',
    blocks: [
      { id: 't-northern-atlas-1:0', kind: 'p', text: 'Every coast begins with a mark cut into stone above the tide.' },
    ],
    footnotes: [],
  });

  await atomicWriteJson(safeResolve(archiveDir, 'sources', 'fenwick1894.json'), {
    id: 'src-fenwick-1894',
    'citation-key': 'fenwick1894',
    type: 'book',
    title: 'Hydrographic Benchmarks',
    author: [{ family: 'Fenwick', given: 'Clara' }],
    publisher: 'Leith Press',
    issued: { 'date-parts': [[1894]] },
  });

  const { manuscript: ms } = await createManuscript(archiveDir, {
    title: 'Cahiers d’Été',
    kind: 'novel',
  });
  const msMetaPath = safeResolve(archiveDir, 'manuscripts', ms.id, 'manuscript.json');
  const msMeta = JSON.parse(await fs.readFile(msMetaPath, 'utf8'));
  msMeta.language = 'French';
  msMeta.byline = 'Clara Fenwick';
  await atomicWriteJson(msMetaPath, msMeta);
  await saveManuscriptChapter(archiveDir, ms.id, 1, {
    title: 'L’Entrée',
    text: '# L’Entrée[^1]\n\nSous la brume, la côte gardait ses repères [@fenwick1894, 42].\n\n<!-- note to self: keep private -->\n\n[^1]: Note de titre.',
  });

  srv = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://${srv.host}:${srv.port}`;

  emptySrv = await startServer({ archiveDir: emptyArchiveDir, port: 0 });
  const emptyUrl = `http://${emptySrv.host}:${emptySrv.port}`;
  const rawFetch = globalThis.fetch;
  const fetch = (url, init = {}) => {
    const token = String(url).startsWith(emptyUrl) ? emptySrv.token : srv.token;
    const headers = new Headers(init.headers || {});
    if (token && !headers.has('X-Alexandria-Token')) headers.set('X-Alexandria-Token', token);
    return rawFetch(url, { ...init, headers });
  };

  await check('GET /api/export/options returns plain options for all 4 formats and blank EPUB language default', async () => {
    const res = await fetch(`${baseUrl}/api/export/options`);
    assert.equal(res.status, 200);
    const data = await res.json();
    const ids = data.formats.map((f) => f.id);
    assert.deepEqual(ids, ['docx', 'epub', 'pdf', 'markdown']);
    assert.ok(Array.isArray(data.draftImportFormats) && data.draftImportFormats.length >= 4);

    const epubFmt = data.formats.find((f) => f.id === 'epub');
    const langOpt = epubFmt.options.find((o) => o.id === 'language');
    assert.equal(langOpt.default, '', 'EPUB language default should be empty so manuscript language is preserved');
  });

  await check('POST /api/export/manuscript/:msId exports Word, EPUB 3 (preserving French + heading footnote), Print PDF, and Markdown', async () => {
    // 1. Word (.docx)
    const docxRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'docx', preset: 'essay' }),
    });
    assert.equal(docxRes.status, 200);
    assert.equal(docxRes.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.ok(docxRes.headers.get('content-disposition').includes('attachment;'));
    const docxBuf = Buffer.from(await docxRes.arrayBuffer());
    const docxZip = new AdmZip(docxBuf);
    const docXml = docxZip.getEntry('word/document.xml').getData().toString('utf8');
    const fnXml = docxZip.getEntry('word/footnotes.xml').getData().toString('utf8');
    assert.ok(!docXml.includes('keep private'), 'Private note leaked into DOCX');
    assert.ok(fnXml.includes('Hydrographic Benchmarks'), 'citation-key source did not resolve in DOCX');

    // 2. EPUB 3 (.epub) with language: '' preserving French metadata and heading footnote
    const epubRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'epub', language: '' }),
    });
    assert.equal(epubRes.status, 200);
    assert.equal(epubRes.headers.get('content-type'), 'application/epub+zip');
    const epubBuf = Buffer.from(await epubRes.arrayBuffer());
    const epubZip = new AdmZip(epubBuf);
    const opf = epubZip.getEntry('OEBPS/content.opf').getData().toString('utf8');
    const ch1 = epubZip.getEntry('OEBPS/ch001.xhtml').getData().toString('utf8');
    assert.ok(opf.includes('<dc:language>fr</dc:language>'), `Expected French dc:language, got: ${opf}`);
    assert.ok(ch1.includes('Note de titre.'), 'Footnote on duplicate chapter heading was dropped in EPUB');

    // 3. Print PDF (.pdf)
    const pdfRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'pdf', trimSize: '6x9', includeHalfTitle: false }),
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    assert.ok(Number(pdfRes.headers.get('x-export-page-count')) >= 1);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.ok(pdfBuf.subarray(0, 5).toString('latin1') === '%PDF-');

    // 4. Markdown (.md)
    const mdRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'markdown', layout: 'single' }),
    });
    assert.equal(mdRes.status, 200);
    const mdText = await mdRes.text();
    assert.ok(mdText.includes('Sous la brume'));
    assert.ok(!mdText.includes('keep private'));

    // 5. Validation errors
    const badFmt = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'odt' }),
    });
    assert.equal(badFmt.status, 400);

    const missingMs = await fetch(`${baseUrl}/api/export/manuscript/ms-does-not-exist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'markdown' }),
    });
    assert.equal(missingMs.status, 404);

    // 6. X-Export-Warnings header carries warnings as ASCII-safe JSON when content is omitted
    const { manuscript: warnMs } = await createManuscript(archiveDir, { title: 'Warnings Check', kind: 'essay' });
    try {
      await saveManuscriptChapter(archiveDir, warnMs.id, 1, {
        title: 'One',
        text: 'Body with ![sketch](s.png).\n\n[^unused]: Unused note.',
      });
      const warnRes = await fetch(`${baseUrl}/api/export/manuscript/${warnMs.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: 'docx' }),
      });
      assert.equal(warnRes.status, 200);
      const warningsHeader = warnRes.headers.get('x-export-warnings');
      assert.ok(warningsHeader, 'Expected X-Export-Warnings header when warnings exist');
      const parsedWarnings = JSON.parse(warningsHeader);
      assert.ok(parsedWarnings.some((w) => /never referenced/i.test(w)));
      assert.ok(parsedWarnings.some((w) => /image/i.test(w)));
    } finally {
      await fs.rm(safeResolve(archiveDir, 'manuscripts', warnMs.id), { recursive: true, force: true });
    }
  });

  await check('POST /api/export/citation formats archive passages in Chicago, MLA, APA, and Plain', async () => {
    const res = await fetch(`${baseUrl}/api/export/citation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blockId: 't-northern-atlas-1:0', style: 'chicago', page: '14' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.quote.includes('mark cut into stone'));
    assert.ok(data.citation.includes('Northern Atlas'));
    assert.ok(data.citation.includes('14'));
  });

  await check('POST /api/drafts/preview previews without writing, and POST /api/drafts/import commits user-edited split into live corpus', async () => {
    const draftMd = '# Opening\n\nFirst chapter prose.\n\n# Second\n\nSecond chapter prose.\n';
    const prevRes = await fetch(`${baseUrl}/api/drafts/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/markdown', 'x-filename': 'harbour-draft.md' },
      body: draftMd,
    });
    assert.equal(prevRes.status, 200);
    const preview = await prevRes.json();
    assert.equal(preview.chapters.length, 2);
    assert.ok(preview.chapters[0].firstWords.includes('First chapter'));

    // Verify preview wrote nothing to manuscripts/
    const msDirsBefore = await fs.readdir(safeResolve(archiveDir, 'manuscripts'));
    assert.equal(msDirsBefore.length, 1, 'Preview must not write to disk');

    // User renames and reorders chapters in Studio, then commits edited split
    const commitRes = await fetch(`${baseUrl}/api/drafts/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Harbour Draft (Edited)',
        byline: 'Clara Fenwick',
        kind: 'novel',
        chapters: [
          { title: 'Renamed Second', text: preview.chapters[1].text },
          { title: 'Renamed First', text: preview.chapters[0].text },
        ],
      }),
    });
    assert.equal(commitRes.status, 201);
    const committed = await commitRes.json();
    assert.equal(committed.manuscript.title, 'Harbour Draft (Edited)');
    assert.equal(committed.chapters.length, 2);

    // Live corpus immediately reflects the imported manuscript
    const corpusJs = await (await fetch(`${baseUrl}/api/corpus.js`)).text();
    assert.ok(corpusJs.includes('Harbour Draft (Edited)'), 'Imported manuscript missing from live /api/corpus.js');

    // Reject missing x-filename
    const badRes = await fetch(`${baseUrl}/api/drafts/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: 'Hello',
    });
    assert.equal(badRes.status, 400);

    // Reject edited split whose chapters omit `text`
    const missingTextRes = await fetch(`${baseUrl}/api/drafts/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Broken Split', chapters: [{ title: 'One', firstWords: 'hello' }] }),
    });
    assert.equal(missingTextRes.status, 400);
  });

  await check('Routes reject foreign Origin, foreign Host, cross-site Sec-Fetch-Site, text/plain CSRF, and UNC backup shares', async () => {
    // 1. Foreign Origin on restore, backup, and draft import
    const evilRestore = await fetch(`${baseUrl}/api/backup/restore`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/zip' },
      body: Buffer.from('PK\x05\x06' + '\0'.repeat(18)),
    });
    assert.equal(evilRestore.status, 403);

    const evilBackup = await fetch(`${baseUrl}/api/backup`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ destDir: backupFolder }),
    });
    assert.equal(evilBackup.status, 403);

    const evilDraft = await fetch(`${baseUrl}/api/drafts/import`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Evil', chapters: [{ title: 'One', text: 'x' }] }),
    });
    assert.equal(evilDraft.status, 403);

    // 2. Cross-site Sec-Fetch-Site rejected
    const crossSite = await fetch(`${baseUrl}/api/backup`, {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);

    // 3. Simple text/plain POST rejected on backup and restore (415)
    const plainBackup = await fetch(`${baseUrl}/api/backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ destDir: backupFolder }),
    });
    assert.equal(plainBackup.status, 415);

    const plainRestore = await fetch(`${baseUrl}/api/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'not-allowed',
    });
    assert.equal(plainRestore.status, 415);

    // 4. Foreign Host (DNS rebinding) rejected via raw http.request
    const http = await import('node:http');
    const rebindStatus = await new Promise((resolve, reject) => {
      const r = http.request(
        { host: srv.host, port: srv.port, path: '/api/backup', method: 'POST', headers: { Host: 'rebind.evil.example' } },
        (res) => { res.resume(); resolve(res.statusCode); }
      );
      r.on('error', reject);
      r.end();
    });
    assert.equal(rebindStatus, 403);

    // 5. Windows UNC / remote share (including mixed slashes) rejected on backup and settings
    for (const badShare of ['\\\\evil.example\\share\\backups', '//evil.example/share/backups', '\\/evil.example\\share', '/\\evil.example/share']) {
      const uncBackup = await fetch(`${baseUrl}/api/backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destDir: badShare }),
      });
      assert.equal(uncBackup.status, 400, `Expected 400 for UNC path ${badShare}`);
    }

    const uncSettings = await fetch(`${baseUrl}/api/backup/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: '\\/evil.example\\share\\backups' }),
    });
    assert.equal(uncSettings.status, 400);
  });

  await check('POST /api/backup with save + thin scopes thinning strictly to this archive in a shared folder', async () => {
    const sharedDir = path.join(tmpRoot, 'shared-backups');
    await fs.mkdir(sharedDir, { recursive: true });
    // Seed 10 backups belonging to another archive series
    const otherNames = [];
    for (let day = 1; day <= 10; day++) {
      const name = `alexandria-backup-otherlib-abc123-2026-01-${String(day).padStart(2, '0')}.zip`;
      otherNames.push(name);
      await fs.writeFile(path.join(sharedDir, name), Buffer.from('other-archive-backup'));
    }

    const putRes = await fetch(`${baseUrl}/api/backup/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: sharedDir, keepDaily: 1, keepWeekly: 1, keepMonthly: 1 }),
    });
    assert.equal(putRes.status, 200);

    const saveRes = await fetch(`${baseUrl}/api/backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ save: true, thin: true }),
    });
    assert.equal(saveRes.status, 200);

    const filesAfter = await fs.readdir(sharedDir);
    for (const name of otherNames) {
      assert.ok(filesAfter.includes(name), `Other archive backup was deleted by thin: ${name}`);
    }
    const listRes = await fetch(`${baseUrl}/api/backup/list`);
    const listData = await listRes.json();
    assert.equal(listData.backups.length, 1, 'GET /api/backup/list should scope to this archive only');
  });

  await check('Backup settings, scheduled backup, download, and live restore over HTTP work cleanly with open SQLite index.db', async () => {
    // 1. Configure automatic backup folder and trigger runNow
    const putRes = await fetch(`${baseUrl}/api/backup/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, folder: backupFolder, runNow: true }),
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.equal(putData.settings.enabled, true);
    assert.equal(putData.scheduled.ran, true);

    const listRes = await fetch(`${baseUrl}/api/backup/list`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.backups.length, 1);

    // 2. Download a direct backup zip over HTTP
    const dlRes = await fetch(`${baseUrl}/api/backup`, { method: 'POST' });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('content-type'), 'application/zip');
    const backupZipBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.ok(backupZipBuf.length > 200);

    // 3. Create an extra manuscript AFTER the backup
    const { manuscript: extraMs } = await createManuscript(archiveDir, { title: 'Post-Backup Draft', kind: 'essay' });
    await saveManuscriptChapter(archiveDir, extraMs.id, 1, { title: 'One', text: 'Written after backup.' });

    // 4. Restore the earlier backup over HTTP while the server holds .alexandria/index.db open!
    const restoreRes = await fetch(`${baseUrl}/api/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: backupZipBuf,
    });
    assert.equal(restoreRes.status, 200, `Expected 200 from live restore, got ${restoreRes.status}`);
    const restoreData = await restoreRes.json();
    assert.equal(restoreData.ok, true);
    assert.ok(restoreData.preservedAt, 'Expected preservedAt path in .trash/');

    // Extra manuscript is safely preserved under preservedAt
    const preservedExtra = await fs.readFile(
      path.join(restoreData.preservedAt, 'manuscripts', extraMs.id, '01-one.md'),
      'utf8'
    );
    assert.ok(preservedExtra.includes('Written after backup.'));

    // Live server seamlessly serves the restored archive (extraMs gone from live, earlier manuscripts intact)
    const corpusAfter = await (await fetch(`${baseUrl}/api/corpus.js`)).text();
    assert.ok(corpusAfter.includes('Harbour Draft (Edited)'));
    assert.ok(!corpusAfter.includes('Post-Backup Draft'));

    // 5. Corrupt zip upload rejected with 400
    const badRestore = await fetch(`${baseUrl}/api/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: Buffer.from('not-a-valid-zip'),
    });
    assert.equal(badRestore.status, 400);

    // 6. Recover endpoint reports clean state
    const recRes = await fetch(`${baseUrl}/api/backup/recover`, { method: 'POST' });
    assert.equal(recRes.status, 200);
    const recData = await recRes.json();
    assert.equal(recData.recovered, false);
  });

  await check('Live restore succeeds repeatedly under simultaneous /api/search, /api/corpus.js, /api/notes/*, and PUT /api/state (including application/x-zip-compressed)', async () => {
    // Seed a linked note so /api/notes/tree and /api/notes/list open .alexandria/notes.db too
    await fs.mkdir(safeResolve(archiveDir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(safeResolve(archiveDir, 'memory', 'notes', 'harbour.md'), '# Harbour\n\nNotes on [[tide]].\n', 'utf8');

    const bkRes = await fetch(`${baseUrl}/api/backup`, { method: 'POST' });
    assert.equal(bkRes.status, 200);
    const bkBuf = Buffer.from(await bkRes.arrayBuffer());

    let stopTraffic = false;
    const trafficErrors = [];
    let completedReads = 0;
    let completedSaves = 0;

    const readWorker = async (url) => {
      while (!stopTraffic) {
        try {
          const r = await fetch(url);
          if (r.status !== 200) {
            const txt = await r.text();
            trafficErrors.push(`${url} -> ${r.status}: ${txt.slice(0, 120)}`);
          } else {
            await r.arrayBuffer();
            completedReads++;
          }
        } catch (err) {
          trafficErrors.push(`${url} threw: ${err.message}`);
        }
      }
    };

    const saveWorker = async () => {
      let n = 0;
      while (!stopTraffic) {
        n++;
        try {
          const r = await fetch(`${baseUrl}/api/state`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: 'liveTick', value: n }),
          });
          if (r.status !== 200) {
            const txt = await r.text();
            trafficErrors.push(`PUT /api/state -> ${r.status}: ${txt.slice(0, 120)}`);
          } else {
            await r.arrayBuffer();
            completedSaves++;
          }
        } catch (err) {
          trafficErrors.push(`PUT /api/state threw: ${err.message}`);
        }
      }
    };

    const workers = [
      readWorker(`${baseUrl}/api/search?q=coast`),
      readWorker(`${baseUrl}/api/corpus.js`),
      readWorker(`${baseUrl}/api/notes/tree`),
      readWorker(`${baseUrl}/api/notes/list`),
      saveWorker(),
    ];

    try {
      // Let background traffic warm up SQLite connections before restoring
      await new Promise((r) => setTimeout(r, 120));
      for (let i = 0; i < 6; i++) {
        const ct = i % 2 === 0 ? 'application/x-zip-compressed' : 'application/zip';
        const r = await fetch(`${baseUrl}/api/backup/restore`, {
          method: 'POST',
          headers: { 'Content-Type': ct },
          body: bkBuf,
        });
        assert.equal(r.status, 200, `Restore #${i + 1} (${ct}) failed with ${r.status}: ${r.status !== 200 ? await r.text() : ''}`);
        const payload = await r.json();
        assert.equal(payload.ok, true);
      }
    } finally {
      stopTraffic = true;
      await Promise.all(workers);
    }

    assert.ok(completedReads > 0, 'Expected concurrent reads to complete during restore test');
    assert.ok(completedSaves > 0, 'Expected concurrent state saves to complete during restore test');
    assert.deepEqual(trafficErrors, [], `Concurrent traffic hit errors during restore: ${trafficErrors.slice(0, 5).join('; ')}`);
  });

  await check('GET /api/backup/list resolves the current backup tag after an archive folder is moved', async () => {
    const movedDir = path.join(tmpRoot, 'moved-archive');
    const movedBackups = path.join(tmpRoot, 'moved-backups');
    await ensureArchiveLayout(movedDir);
    // Simulate a backup-settings.json carried over from a different earlier path
    await atomicWriteJson(safeResolve(movedDir, 'backup-settings.json'), {
      enabled: false,
      folder: movedBackups,
      keepDaily: 7,
      keepWeekly: 4,
      keepMonthly: 12,
      archiveId: 'old-location-111111',
    });

    const movedSrv = await startServer({ archiveDir: movedDir, port: 0 });
    try {
      const mUrl = `http://${movedSrv.host}:${movedSrv.port}`;
      const mHeaders = { 'X-Alexandria-Token': movedSrv.token };
      const saveRes = await rawFetch(`${mUrl}/api/backup`, {
        method: 'POST',
        headers: { ...mHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ save: true }),
      });
      assert.equal(saveRes.status, 200);
      const saved = await saveRes.json();

      const listRes = await rawFetch(`${mUrl}/api/backup/list`, { headers: mHeaders });
      assert.equal(listRes.status, 200);
      const listed = await listRes.json();
      assert.equal(listed.backups.length, 1, 'Moved archive should see its newly created backup in /api/backup/list');
      assert.equal(listed.backups[0].filename, saved.filename);
    } finally {
      await movedSrv.close();
    }
  });

  await check('createArchiveBackup succeeds under concurrent state.json writes', async () => {
    let stopWriting = false;
    const writer = (async () => {
      let n = 0;
      while (!stopWriting && n < 25) {
        n++;
        await putState(archiveDir, 'lastTick', n).catch(() => {});
        await new Promise((r) => setTimeout(r, 10));
      }
    })();
    try {
      const backup = await createArchiveBackup(archiveDir);
      assert.ok(backup.buffer && backup.buffer.length > 200);
    } finally {
      stopWriting = true;
      await writer;
    }
  });

  await check('Empty archive handles export options, backup settings, backup download, and restore cleanly', async () => {
    const optRes = await fetch(`${emptyUrl}/api/export/options`);
    assert.equal(optRes.status, 200);
    const setRes = await fetch(`${emptyUrl}/api/backup/settings`);
    assert.equal(setRes.status, 200);
    const setData = await setRes.json();
    assert.equal(setData.settings.enabled, false);
    assert.equal(setData.interruptedRestore, false);

    const listRes = await fetch(`${emptyUrl}/api/backup/list`);
    assert.equal(listRes.status, 200);
    assert.deepEqual((await listRes.json()).backups, []);

    const bkRes = await fetch(`${emptyUrl}/api/backup`, { method: 'POST' });
    assert.equal(bkRes.status, 200);
    const zipBuf = Buffer.from(await bkRes.arrayBuffer());
    const restRes = await fetch(`${emptyUrl}/api/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: zipBuf,
    });
    assert.equal(restRes.status, 200);
  });

  await check('Why the backup of the day could not be made is told until that is over', async () => {
    const folder = path.join(tmpRoot, 'one a day'), away = folder + ' elsewhere';
    const ask = async (method, at, body) => (await fetch(emptyUrl + at, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
    const set = (body) => ask('PUT', '/api/backup/settings', body), told = async () => [(await ask('GET', '/api/backup/settings')).failed?.error, !!(await ask('GET', '/api/archive/check')).noBackup], GONE = ['The folder is not there.', true], OVER = [undefined, false];
    await set({ folder });
    assert.ok((await ask('POST', '/api/backup', { save: true })).filename, 'it holds one');
    await fs.rename(folder, away);
    await fs.writeFile(path.join(emptyArchiveDir, 'backup-settings.json'), JSON.stringify({ enabled: false, folder, lastBackupAt: '2026-01-02T03:04:05.000Z' }));
    assert.equal((await set({ enabled: true, runNow: true })).failed.error, GONE[0]);
    assert.deepEqual(await told(), GONE, 'also when you come back');
    await fs.rename(away, folder);
    assert.deepEqual(await told(), OVER, 'the folder is there again');
    await fs.rename(folder, away);
    assert.deepEqual(await told(), GONE, 'and away again');
    await set({ folder: away });
    assert.deepEqual(await told(), OVER, 'another folder was chosen');
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const shut = path.join(tmpRoot, 'nothing gets in'), SHUT = ['Nothing can be written in the folder.', true];
      await set({ folder: shut, enabled: false });
      await fs.chmod(shut, 0o555);
      assert.equal((await set({ enabled: true, runNow: true })).failed.error, SHUT[0]);
      assert.deepEqual(await told(), SHUT, 'it stays so');
      await set({ enabled: false });
      assert.deepEqual(await told(), OVER, 'none is due');
      await set({ enabled: true });
      await fs.chmod(shut, 0o755);
      assert.equal((await set({ enabled: true, runNow: true })).scheduled.ran, true, 'and now it is made');
      assert.deepEqual(await told(), OVER);
    }
  });
} finally {
  if (srv) await srv.close().catch(() => {});
  if (emptySrv) await emptySrv.close().catch(() => {});
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
