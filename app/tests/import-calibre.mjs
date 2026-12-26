import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { sealFor } from '../server/import/own-queue.mjs';
import { startServer } from '../server/index.mjs';
import { dryRunCalibreLibrary, runCalibreImport, findCalibreLibraryPath } from '../server/import/calibre.mjs';
import { getImportQueue } from '../server/import/queue.mjs';
import { closeImportQueue } from '../server/import/queue.mjs';
import { updateWorkMeta } from '../server/import/works.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}: ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

// Build a valid minimal 4x4 colored PNG (dark teal #204a5a) with zero external deps
function makeTestPng(r = 32, g = 74, b = 90) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const tBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0);
    return Buffer.concat([len, tBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(4, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = [];
  for (let y = 0; y < 4; y++) {
    raw.push(0);
    for (let x = 0; x < 4; x++) raw.push(r, g, b);
  }
  const idat = zlib.deflateSync(Buffer.from(raw));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function snapshotDir(rootDir) {
  const out = new Map();
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (e.isDirectory()) {
        await walk(full);
      } else if (e.isFile()) {
        const st = await fs.stat(full);
        const hash = crypto.createHash('sha256').update(await fs.readFile(full)).digest('hex');
        out.set(rel, { size: st.size, mtimeMs: Math.round(st.mtimeMs), hash });
      }
    }
  }
  await walk(rootDir);
  return out;
}

async function buildSyntheticCalibreLibrary(calibreDir) {
  await fs.mkdir(calibreDir, { recursive: true });
  const waldenBytes = await fs.readFile(path.join(APP_DIR, 'starter-library', 'walden.epub'));
  const phaedrusBytes = await fs.readFile(path.join(APP_DIR, 'starter-library', 'phaedrus.epub'));
  const coverPng = makeTestPng(34, 78, 92);

  // Book 1: has MOBI + PDF + EPUB + cover.png + series + tags + ISBN + French language + HTML comments
  const b1Dir = path.join(calibreDir, 'Clara Fenwick', 'Harbour Light (1)');
  await fs.mkdir(b1Dir, { recursive: true });
  await fs.writeFile(path.join(b1Dir, 'Harbour Light - Clara Fenwick.mobi'), Buffer.from('FAKE_MOBI'));
  await fs.writeFile(path.join(b1Dir, 'Harbour Light - Clara Fenwick.pdf'), Buffer.from('%PDF-1.4\n'));
  await fs.writeFile(path.join(b1Dir, 'Harbour Light - Clara Fenwick.epub'), waldenBytes);
  await fs.writeFile(path.join(b1Dir, 'cover.png'), coverPng);

  // Book 2: KEPUB format (.kepub.epub) + second entry in same series
  const b2Dir = path.join(calibreDir, 'Clara Fenwick', 'Tide Bell (2)');
  await fs.mkdir(b2Dir, { recursive: true });
  await fs.writeFile(path.join(b2Dir, 'Tide Bell - Clara Fenwick.kepub.epub'), phaedrusBytes);

  // Book 3: TXT book with cover
  const b3Dir = path.join(calibreDir, 'Owen Marsh', 'Salt Notes (3)');
  await fs.mkdir(b3Dir, { recursive: true });
  await fs.writeFile(
    path.join(b3Dir, 'Salt Notes - Owen Marsh.txt'),
    'Salt Notes\nby Owen Marsh\n\nChapter 1\n\nGranite walls hold the quiet tide all winter.\n',
    'utf8'
  );
  await fs.writeFile(path.join(b3Dir, 'cover.png'), makeTestPng(112, 46, 50));

  // Book 4: LIT only (unsupported)
  const b4Dir = path.join(calibreDir, 'Martin Gale', 'Old Reader Book (4)');
  await fs.mkdir(b4Dir, { recursive: true });
  await fs.writeFile(path.join(b4Dir, 'Old Reader Book - Martin Gale.lit'), Buffer.from('LIT_ONLY'));

  // Book 5: Missing file on disk
  const b5Dir = path.join(calibreDir, 'Nora Hale', 'Missing File (5)');
  await fs.mkdir(b5Dir, { recursive: true });

  // Book 6: Path traversal attempt in metadata.db (must be safely treated as missing-file, never read outside!)
  const dbPath = path.join(calibreDir, 'metadata.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`
    CREATE TABLE books (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      sort TEXT,
      pubdate TEXT,
      series_index REAL DEFAULT 1.0,
      author_sort TEXT,
      isbn TEXT DEFAULT '',
      path TEXT NOT NULL,
      has_cover BOOL DEFAULT 0
    );
    CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL, sort TEXT);
    CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY, book INTEGER, author INTEGER);
    CREATE TABLE series (id INTEGER PRIMARY KEY, name TEXT NOT NULL, sort TEXT);
    CREATE TABLE books_series_link (id INTEGER PRIMARY KEY, book INTEGER, series INTEGER);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE books_tags_link (id INTEGER PRIMARY KEY, book INTEGER, tag INTEGER);
    CREATE TABLE languages (id INTEGER PRIMARY KEY, lang_code TEXT NOT NULL);
    CREATE TABLE books_languages_link (id INTEGER PRIMARY KEY, book INTEGER, lang_code INTEGER, item_order INTEGER DEFAULT 0);
    CREATE TABLE publishers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE books_publishers_link (id INTEGER PRIMARY KEY, book INTEGER, publisher INTEGER);
    CREATE TABLE comments (id INTEGER PRIMARY KEY, book INTEGER, text TEXT);
    CREATE TABLE identifiers (id INTEGER PRIMARY KEY, book INTEGER, type TEXT, val TEXT);
    CREATE TABLE data (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, uncompressed_size INTEGER, name TEXT);
  `);

  const insBook = db.prepare('INSERT INTO books VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insBook.run(1, 'Harbour Light', 'Harbour Light', '1924-05-01 00:00:00+00:00', 1.0, 'Fenwick, Clara', '', 'Clara Fenwick/Harbour Light (1)', 1);
  insBook.run(2, 'Tide Bell', 'Tide Bell', '1927-01-01 00:00:00+00:00', 2.5, 'Fenwick, Clara', '', 'Clara Fenwick/Tide Bell (2)', 0);
  insBook.run(3, 'Salt Notes', 'Salt Notes', '0101-01-01 00:00:00+00:00', 1.0, 'Marsh, Owen', '', 'Owen Marsh/Salt Notes (3)', 1);
  insBook.run(4, 'Old Reader Book', 'Old Reader Book', '1999-01-01 00:00:00+00:00', 1.0, 'Gale, Martin', '', 'Martin Gale/Old Reader Book (4)', 0);
  insBook.run(5, 'Missing File', 'Missing File', '2001-01-01 00:00:00+00:00', 1.0, 'Hale, Nora', '', 'Nora Hale/Missing File (5)', 0);
  insBook.run(6, 'Escaped Path', 'Escaped Path', '2002-01-01 00:00:00+00:00', 1.0, 'Bad, Path', '', '../outside-folder', 0);

  db.prepare('INSERT INTO authors VALUES (?, ?, ?)').run(1, 'Clara Fenwick', 'Fenwick, Clara');
  db.prepare('INSERT INTO authors VALUES (?, ?, ?)').run(2, 'Owen Marsh| Jr.', 'Marsh, Owen Jr.');
  db.prepare('INSERT INTO authors VALUES (?, ?, ?)').run(3, 'Martin Gale', 'Gale, Martin');
  db.prepare('INSERT INTO authors VALUES (?, ?, ?)').run(4, 'Nora Hale', 'Hale, Nora');
  db.prepare('INSERT INTO books_authors_link VALUES (1, 1, 1)').run();
  db.prepare('INSERT INTO books_authors_link VALUES (2, 2, 1)').run();
  db.prepare('INSERT INTO books_authors_link VALUES (3, 3, 2)').run();
  db.prepare('INSERT INTO books_authors_link VALUES (4, 4, 3)').run();
  db.prepare('INSERT INTO books_authors_link VALUES (5, 5, 4)').run();

  db.prepare('INSERT INTO series VALUES (1, ?, ?)').run('Coast Trilogy', 'Coast Trilogy');
  db.prepare('INSERT INTO books_series_link VALUES (1, 1, 1)').run();
  db.prepare('INSERT INTO books_series_link VALUES (2, 2, 1)').run();

  db.prepare('INSERT INTO tags VALUES (1, ?)').run('Maritime');
  db.prepare('INSERT INTO tags VALUES (2, ?)').run('Essays');
  db.prepare('INSERT INTO books_tags_link VALUES (1, 1, 1)').run();
  db.prepare('INSERT INTO books_tags_link VALUES (2, 1, 2)').run();
  db.prepare('INSERT INTO books_tags_link VALUES (3, 3, 1)').run();

  db.prepare('INSERT INTO languages VALUES (1, ?)').run('fra');
  db.prepare('INSERT INTO languages VALUES (2, ?)').run('eng');
  db.prepare('INSERT INTO books_languages_link VALUES (1, 1, 1, 0)').run();
  db.prepare('INSERT INTO books_languages_link VALUES (2, 3, 2, 0)').run();

  db.prepare('INSERT INTO publishers VALUES (1, ?)').run('North Press');
  db.prepare('INSERT INTO books_publishers_link VALUES (1, 1, 1)').run();

  db.prepare('INSERT INTO comments VALUES (1, 1, ?)').run('<p>A study of <em>coastal light</em> &amp; bells &#8212; &#x2018;at dawn&#x2019;.</p>');
  db.prepare('INSERT INTO identifiers VALUES (1, 1, ?, ?)').run('isbn', '9780140449136');

  const insData = db.prepare('INSERT INTO data VALUES (?, ?, ?, ?, ?)');
  insData.run(1, 1, 'MOBI', 100, 'Harbour Light - Clara Fenwick');
  insData.run(2, 1, 'PDF', 200, 'Harbour Light - Clara Fenwick');
  insData.run(3, 1, 'EPUB', 300, 'Harbour Light - Clara Fenwick');
  insData.run(4, 2, 'KEPUB', 300, 'Tide Bell - Clara Fenwick');
  insData.run(5, 3, 'TXT', 120, 'Salt Notes - Owen Marsh');
  insData.run(6, 4, 'LIT', 100, 'Old Reader Book - Martin Gale');
  insData.run(7, 5, 'EPUB', 100, 'Missing File - Nora Hale');
  insData.run(8, 6, 'TXT', 50, 'secret');

  db.close();
}

async function waitForQueueSettled(baseUrl, headers, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${baseUrl}/api/import`, { headers });
    const data = await r.json();
    const active = (data.items || []).filter((i) => i.state === 'waiting' || i.state === 'reading');
    if (active.length === 0) return data.items || [];
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error('Timed out waiting for import queue to settle');
}

async function main() {
  const cleanupDirs = [];
  let srv = null;
  try {
    const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-arch-'));
    const calibreDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-lib-'));
    cleanupDirs.push(archiveDir, calibreDir);
    await buildSyntheticCalibreLibrary(calibreDir);

    const beforeSnap = await snapshotDir(calibreDir);

    // 1. Dry run reads copy, picks best format, reports unsupported/missing/traversal, leaves Calibre untouched
    await test('dry run inspects Calibre metadata.db from a copy, selects best format, and changes nothing in the Calibre folder', async () => {
      const dry = await dryRunCalibreLibrary(archiveDir, { folder: calibreDir });
      assert.equal(dry.totalBooks, 6);
      assert.equal(dry.readyCount, 3, 'books 1, 2, 3 are ready');
      assert.equal(dry.alreadyInArchiveCount, 0);
      assert.equal(dry.unsupportedCount, 1, 'book 4 LIT-only is unsupported');
      assert.equal(dry.missingFileCount, 2, 'book 5 missing + book 6 traversal treated as missing');
      assert.deepEqual(dry.series, [{ name: 'Coast Trilogy', count: 2 }]);

      const b1 = dry.books.find((b) => b.id === 1);
      assert.equal(b1.format, 'EPUB', 'prefers EPUB over PDF and MOBI');
      assert.equal(b1.state, 'ready');
      assert.equal(b1.workId, null);
      assert.equal(b1.series, 'Coast Trilogy');
      assert.equal(b1.seriesIndex, 1);
      assert.equal(b1.year, 1924);
      assert.equal(b1.language, 'French');
      assert.equal(b1.publisher, 'North Press');
      assert.equal(b1.isbn, '9780140449136');
      assert.equal(b1.cover, true);
      assert.deepEqual(b1.tags, ['Essays', 'Maritime']);
      assert.equal(b1.description, 'A study of coastal light & bells — ‘at dawn’.');

      const b2 = dry.books.find((b) => b.id === 2);
      assert.equal(b2.format, 'KEPUB');
      assert.equal(b2.cover, false);
      assert.equal(b2.state, 'ready');
      assert.equal(b2.seriesIndex, 2.5);

      const b3 = dry.books.find((b) => b.id === 3);
      assert.equal(b3.year, null, 'Calibre 0101 sentinel date becomes null');
      assert.equal(b3.format, 'TXT');
      assert.equal(b3.author, 'Owen Marsh, Jr.', 'Calibre pipe in author name becomes comma');

      const b4 = dry.books.find((b) => b.id === 4);
      assert.equal(b4.state, 'unsupported');
      const b5 = dry.books.find((b) => b.id === 5);
      assert.equal(b5.state, 'missing');

      const afterDrySnap = await snapshotDir(calibreDir);
      assert.deepEqual(afterDrySnap, beforeSnap, 'Calibre folder must be completely unchanged after dry run');
    });

    // 2. HTTP endpoints: dry-run + run through queue + metadata/series/cover preservation + idempotent re-run
    await test('imports Calibre library through HTTP queue with series, details, covers, and skips already-imported books on second run', async () => {
      srv = await startServer({ port: 0, archiveDir });
      const baseUrl = `http://127.0.0.1:${srv.port}`;
      const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };

      // HTTP dry-run
      const dr = await fetch(`${baseUrl}/api/import/calibre/dry-run`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ folder: calibreDir }),
      });
      assert.equal(dr.status, 200);
      const drJson = await dr.json();
      assert.equal(drJson.readyCount, 3);

      // HTTP cover preview before anything is copied
      const covRes = await fetch(
        `${baseUrl}/api/import/calibre/cover?folder=${encodeURIComponent(calibreDir)}&id=1`,
        { headers: { 'X-Alexandria-Token': srv.token } }
      );
      assert.equal(covRes.status, 200);
      assert.equal(covRes.headers.get('content-type'), 'image/png');
      const covBuf = Buffer.from(await covRes.arrayBuffer());
      assert.ok(covBuf.length > 20, 'returns non-empty PNG bytes');

      // Book without cover returns 404; invalid id returns 400
      const noCov = await fetch(
        `${baseUrl}/api/import/calibre/cover?folder=${encodeURIComponent(calibreDir)}&id=2`,
        { headers: { 'X-Alexandria-Token': srv.token } }
      );
      assert.equal(noCov.status, 404);
      const badCov = await fetch(
        `${baseUrl}/api/import/calibre/cover?folder=${encodeURIComponent(calibreDir)}&id=abc`,
        { headers: { 'X-Alexandria-Token': srv.token } }
      );
      assert.equal(badCov.status, 400);

      // HTTP run (import all 3 ready books into collection "Calibre Shelf")
      const runRes = await fetch(`${baseUrl}/api/import/calibre/run`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ folder: calibreDir, collection: 'Calibre Shelf' }),
      });
      assert.equal(runRes.status, 202);
      const runJson = await runRes.json();
      assert.equal(runJson.enqueued, 3);
      assert.equal(runJson.skipped, 3);

      const settled = await waitForQueueSettled(baseUrl, { 'X-Alexandria-Token': srv.token });
      const doneItems = settled.filter((i) => i.state === 'done');
      assert.equal(doneItems.length, 3, `expected 3 done items, got ${JSON.stringify(settled)}`);

      // Inspect Harbour Light meta.json and cover
      const b1Done = doneItems.find((i) => i.work && i.work.calibreId === 1);
      assert.ok(b1Done, 'Harbour Light imported');
      const w1Meta = JSON.parse(
        await fs.readFile(path.join(archiveDir, 'books', b1Done.work.id, 'meta.json'), 'utf8')
      );
      assert.equal(w1Meta.title, 'Harbour Light');
      assert.equal(w1Meta.author, 'Clara Fenwick');
      assert.equal(w1Meta.series, 'Coast Trilogy');
      assert.equal(w1Meta.seriesIndex, 1);
      assert.equal(w1Meta.year, 1924);
      assert.equal(w1Meta.language, 'French');
      assert.equal(w1Meta.publisher, 'North Press');
      assert.equal(w1Meta.isbn, '9780140449136');
      assert.ok(w1Meta.tags.includes('Maritime') && w1Meta.tags.includes('Essays'));
      assert.ok(w1Meta.collections.includes('Calibre Shelf'));
      assert.ok(w1Meta.cover && w1Meta.cover.width === 4 && w1Meta.cover.height === 4, 'Calibre cover applied with dimensions');

      // Inspect Salt Notes (TXT book) got its Calibre cover.png too!
      const b3Done = doneItems.find((i) => i.work && i.work.calibreId === 3);
      assert.ok(b3Done, 'Salt Notes imported');
      const w3Meta = JSON.parse(
        await fs.readFile(path.join(archiveDir, 'books', b3Done.work.id, 'meta.json'), 'utf8')
      );
      assert.ok(w3Meta.cover && w3Meta.cover.width === 4 && w3Meta.cover.height === 4, 'TXT book received Calibre cover');

      // Verify PATCH /api/works/:id supports series & seriesIndex
      const patched = await updateWorkMeta(archiveDir, b1Done.work.id, {
        title: 'Harbour Light (My Title)',
        author: 'C. Fenwick (Edited)',
        series: 'Sea Quartet',
        seriesIndex: 2,
      });
      assert.equal(patched.work.series, 'Sea Quartet');
      assert.equal(patched.work.seriesIndex, 2);

      // Re-running with skipAlreadyHere:false triggers duplicate ('same'); choosing Replace must preserve user edits!
      const dupRun = await runCalibreImport(archiveDir, {
        folder: calibreDir,
        bookIds: [1],
        skipAlreadyHere: false,
      });
      assert.equal(dupRun.enqueued, 1);
      const afterDup = await waitForQueueSettled(baseUrl, { 'X-Alexandria-Token': srv.token });
      const sameItem = afterDup.find((i) => i.id === dupRun.items[0].id);
      assert.equal(sameItem.state, 'same');
      const repResp = await fetch(`${baseUrl}/api/import/${encodeURIComponent(sameItem.id)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'replace' }),
      });
      assert.equal(repResp.status, 200);
      await waitForQueueSettled(baseUrl, { 'X-Alexandria-Token': srv.token });
      const w1AfterReplace = JSON.parse(
        await fs.readFile(path.join(archiveDir, 'books', b1Done.work.id, 'meta.json'), 'utf8')
      );
      assert.equal(w1AfterReplace.title, 'Harbour Light (My Title)', 'Replace preserves edited title');
      assert.equal(w1AfterReplace.author, 'C. Fenwick (Edited)', 'Replace preserves edited author');
      assert.equal(w1AfterReplace.series, 'Sea Quartet', 'Replace preserves edited series');

      // Second dry-run sees all 3 as 'here' with workId set, and second run enqueues 0
      const dr2 = await dryRunCalibreLibrary(archiveDir, { folder: calibreDir });
      assert.equal(dr2.readyCount, 0);
      assert.equal(dr2.alreadyInArchiveCount, 3);
      const b1After = dr2.books.find((b) => b.id === 1);
      assert.equal(b1After.state, 'here');
      assert.equal(b1After.workId, b1Done.work.id);

      const run2 = await runCalibreImport(archiveDir, { folder: calibreDir });
      assert.equal(run2.enqueued, 0);

      // A SECOND Calibre library with overlapping book IDs (1) must NOT collide with Library A!
      const calibreDir2 = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-lib2-'));
      cleanupDirs.push(calibreDir2);
      const b2aDir = path.join(calibreDir2, 'Elena Ward', 'Marsh Almanac (1)');
      await fs.mkdir(b2aDir, { recursive: true });
      await fs.writeFile(
        path.join(b2aDir, 'Marsh Almanac.txt'),
        'Marsh Almanac\n\nChapter 1\n\nReeds bend in the autumn squall.\n',
        'utf8'
      );
      const db2 = new DatabaseSync(path.join(calibreDir2, 'metadata.db'));
      db2.exec(`
        CREATE TABLE library_id (id INTEGER PRIMARY KEY, uuid TEXT);
        INSERT INTO library_id VALUES (1, 'lib-uuid-second-9999');
        CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, sort TEXT, pubdate TEXT, series_index REAL, author_sort TEXT, isbn TEXT, path TEXT, has_cover BOOL);
        CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT, sort TEXT);
        CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY, book INTEGER, author INTEGER);
        CREATE TABLE series (id INTEGER PRIMARY KEY, name TEXT, sort TEXT);
        CREATE TABLE books_series_link (id INTEGER PRIMARY KEY, book INTEGER, series INTEGER);
        CREATE TABLE data (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, uncompressed_size INTEGER, name TEXT);
        INSERT INTO books VALUES (1, 'Marsh Almanac', 'Marsh Almanac', '2018-01-01', 3.0, 'Ward, Elena', '', 'Elena Ward/Marsh Almanac (1)', 0);
        INSERT INTO authors VALUES (1, 'Elena Ward', 'Ward, Elena');
        INSERT INTO books_authors_link VALUES (1, 1, 1);
        INSERT INTO series VALUES (1, 'Fenland Books', 'Fenland Books');
        INSERT INTO books_series_link VALUES (1, 1, 1);
        INSERT INTO data VALUES (1, 1, 'TXT', 60, 'Marsh Almanac');
      `);
      db2.close();

      const drLib2 = await dryRunCalibreLibrary(archiveDir, { folder: calibreDir2 });
      assert.equal(drLib2.readyCount, 1, 'second Calibre library book with id=1 must be ready, not already here');
      assert.equal(drLib2.alreadyInArchiveCount, 0);

      // Verify Calibre metadata survives a server/queue restart before processing!
      const queueFile = path.join(archiveDir, '.alexandria', 'import-queue.json');
      await srv.close();
      srv = null;
      closeImportQueue(archiveDir);
      const qRaw = JSON.parse(await fs.readFile(queueFile, 'utf8'));
      qRaw.items.push({
        id: 'imp-restart-calibre-1',
        filename: 'Marsh Almanac.txt',
        state: 'waiting',
        stagedPath: null,
        sourcePath: path.join(b2aDir, 'Marsh Almanac.txt'),
        sourceDir: b2aDir,
        collections: ['Second Library'],
        calibreMeta: {
          calibreId: 1,
          calibreKey: 'lib-uuid-second-9999:1',
          title: 'Marsh Almanac',
          author: 'Elena Ward',
          authorSort: 'Ward, Elena',
          year: 2018,
          language: 'English',
          series: 'Fenland Books',
          seriesIndex: 3,
          tags: ['Nature'],
          coverPath: null,
        },
        mode: 'normal',
        replaceWorkId: null,
      });
      qRaw.items.at(-1).seal = (await sealFor(archiveDir))(qRaw.items.at(-1)); // as the queue writes it down for itself
      await fs.writeFile(queueFile, JSON.stringify(qRaw, null, 2), 'utf8');

      srv = await startServer({ port: 0, archiveDir });
      const baseUrl2 = `http://127.0.0.1:${srv.port}`;
      const afterRestart = await waitForQueueSettled(baseUrl2, { 'X-Alexandria-Token': srv.token });
      const restarted = afterRestart.find((i) => i.id === 'imp-restart-calibre-1');
      assert.ok(restarted && restarted.state === 'done', 'restarted Calibre queue item finished');
      assert.equal(restarted.work.author, 'Elena Ward', 'author preserved across queue restart');
      assert.equal(restarted.work.series, 'Fenland Books', 'series preserved across queue restart');
      assert.equal(restarted.work.seriesIndex, 3, 'seriesIndex preserved across queue restart');

      // Verify Calibre library is STILL byte-for-byte untouched!
      const afterRunSnap = await snapshotDir(calibreDir);
      assert.deepEqual(afterRunSnap, beforeSnap, 'Calibre folder must remain byte-identical after import');
    });

    // 3. Error handling: missing metadata.db, own archive rejected, corrupt db rejected cleanly
    await test('rejects missing metadata.db, own archive folder, and corrupt sqlite with plain errors under 90 chars', async () => {
      const emptyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-empty-'));
      cleanupDirs.push(emptyDir);

      await assert.rejects(
        () => dryRunCalibreLibrary(archiveDir, { folder: emptyDir }),
        (err) => err && err.statusCode === 400 && err.message.length < 90
      );

      await assert.rejects(
        () => dryRunCalibreLibrary(archiveDir, { folder: archiveDir }),
        (err) => err && err.statusCode === 400 && err.message.length < 90
      );

      await fs.writeFile(path.join(emptyDir, 'metadata.db'), 'not sqlite at all', 'utf8');
      await assert.rejects(
        () => dryRunCalibreLibrary(archiveDir, { folder: emptyDir }),
        (err) => err && err.statusCode === 400 && err.message.length < 90
      );
    });

    // 4. Subtitle-aware "here already" matching (only when short title is whole of one side + matching author)
    await test('marks subtitled archive works as here when short title equals one whole side and author matches, without collapsing distinct works', async () => {
      const subArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-subarch-'));
      const subLib = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-sublib-'));
      cleanupDirs.push(subArch, subLib);

      const writeWorkMeta = async (id, title, author) => {
        const dir = path.join(subArch, 'books', id);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(
          path.join(dir, 'meta.json'),
          JSON.stringify({ id, title, author }, null, 2),
          'utf8'
        );
      };

      await writeWorkMeta('w-walden', 'Walden, and On The Duty Of Civil Disobedience', 'Henry David Thoreau');
      await writeWorkMeta('w-moby-dick', 'Moby Dick; Or, The Whale', 'Herman Melville');
      await writeWorkMeta('w-frankenstein', 'Frankenstein; or, the modern prometheus', 'Mary Wollstonecraft Shelley');
      await writeWorkMeta('w-essays-1', 'Essays: First Series', 'Ralph Waldo Emerson');
      await writeWorkMeta('w-essays', 'Essays', 'Ralph Waldo Emerson');
      await writeWorkMeta('w-chronicle', 'Chronicle', 'Elena Ward');
      await writeWorkMeta('w-mistborn-2', 'Mistborn: The Well of Ascension', 'Brandon Sanderson');
      await writeWorkMeta('w-mistborn-p', 'Mistborn (The Well of Ascension)', 'Brandon Sanderson');
      await writeWorkMeta('w-dune-2', 'Dune: Messiah', 'Frank Herbert');
      await writeWorkMeta('w-hyperion', 'Hyperion', 'Dan Simmons');
      await writeWorkMeta('w-lotr', 'The Lord of the Rings', 'J. R. R. Tolkien');
      await writeWorkMeta('w-foundation', 'Foundation', 'Isaac Asimov');
      await writeWorkMeta('w-beowulf', 'Beowulf', 'Anonymous');
      await writeWorkMeta('w-metamorphosis', 'The Metamorphosis', 'Franz Kafka');
      await writeWorkMeta('w-nightfall-coll', 'Nightfall, and Other Stories', 'Isaac Asimov');
      await writeWorkMeta('w-coraline', 'Coraline', 'Neil Gaiman');
      await writeWorkMeta('w-sherlock', 'Sherlock Holmes', 'Arthur Conan Doyle');

      const db = new DatabaseSync(path.join(subLib, 'metadata.db'));
      db.exec(`
        CREATE TABLE library_id (id INTEGER PRIMARY KEY, uuid TEXT);
        INSERT INTO library_id VALUES (1, 'lib-uuid-sub-match');
        CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, sort TEXT, pubdate TEXT, series_index REAL, author_sort TEXT, isbn TEXT, path TEXT, has_cover BOOL);
        CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT, sort TEXT);
        CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY, book INTEGER, author INTEGER);
        CREATE TABLE data (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, uncompressed_size INTEGER, name TEXT);
      `);

      const entries = [
        { id: 1, title: 'Walden', author: 'Henry David Thoreau', expectState: 'here', expectWorkId: 'w-walden' },
        { id: 2, title: 'Moby-Dick', author: 'Herman Melville', expectState: 'here', expectWorkId: 'w-moby-dick' },
        { id: 3, title: 'Frankenstein', author: 'Mary Shelley', expectState: 'here', expectWorkId: 'w-frankenstein' },
        // Reverse direction: Calibre has alternative title or explicit edition parenthetical, archive has short title
        { id: 4, title: 'Chronicle; or, A Northern Study', author: 'Elena Ward', expectState: 'here', expectWorkId: 'w-chronicle' },
        { id: 19, title: 'Chronicle (Penguin Classics)', author: 'Elena Ward', expectState: 'here', expectWorkId: 'w-chronicle' },
        // Distinct series books / sequels / parenthetical titles must NEVER collapse
        { id: 5, title: 'Mistborn', author: 'Brandon Sanderson', expectState: 'ready', expectWorkId: null },
        { id: 6, title: 'Dune', author: 'Frank Herbert', expectState: 'ready', expectWorkId: null },
        { id: 7, title: 'The Lord of the Rings: The Two Towers', author: 'J. R. R. Tolkien', expectState: 'ready', expectWorkId: null },
        { id: 8, title: 'Foundation - Second Foundation', author: 'Isaac Asimov', expectState: 'ready', expectWorkId: null },
        { id: 20, title: 'Hyperion [The Fall of Hyperion]', author: 'Dan Simmons', expectState: 'ready', expectWorkId: null },
        { id: 21, title: 'Coraline (The Graphic Novel)', author: 'Neil Gaiman', expectState: 'ready', expectWorkId: null },
        { id: 22, title: 'Sherlock Holmes: A Study in Scarlet', author: 'Arthur Conan Doyle', expectState: 'ready', expectWorkId: null },
        // Collections ("and Other Stories", "and Other Writings") must NEVER collapse into single work
        { id: 23, title: 'The Metamorphosis, and Other Stories', author: 'Franz Kafka', expectState: 'ready', expectWorkId: null },
        { id: 24, title: 'The Metamorphosis: And Other Stories', author: 'Franz Kafka', expectState: 'ready', expectWorkId: null },
        { id: 25, title: 'Nightfall', author: 'Isaac Asimov', expectState: 'ready', expectWorkId: null },
        { id: 26, title: 'Walden: And Other Writings', author: 'Henry David Thoreau', expectState: 'ready', expectWorkId: null },
        // Volume / part / series / prequel markers must NEVER collapse
        { id: 9, title: 'Chronicle: Volume 2', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 10, title: 'Chronicle: The Second Volume', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 11, title: 'Chronicle: Book the Second', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 12, title: 'Chronicle: Volume Eleven', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 13, title: 'Chronicle: 2. The Return', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 27, title: 'Chronicle: A Prequel', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 28, title: 'Chronicle: A Thirteenth Tale', author: 'Elena Ward', expectState: 'ready', expectWorkId: null },
        { id: 14, title: 'Essays: Series II', author: 'Ralph Waldo Emerson', expectState: 'ready', expectWorkId: null },
        { id: 15, title: 'Essays: Second Series', author: 'Ralph Waldo Emerson', expectState: 'ready', expectWorkId: null },
        // Same title, different author must NOT match
        { id: 16, title: 'Walden', author: 'Different Author', expectState: 'ready', expectWorkId: null },
        // Exact same title + Anonymous still matches as here, while subtitled Anonymous does NOT fuzzy-match
        { id: 17, title: 'Beowulf', author: 'Anonymous', expectState: 'here', expectWorkId: 'w-beowulf' },
        { id: 18, title: 'Beowulf; or, The Dragon', author: 'Anonymous', expectState: 'ready', expectWorkId: null },
        // Paired ", and ..." on the Calibre side without a collection word must NOT collapse onto a single-work archive book,
        // while ", or ..." alternative titles on the Calibre side MUST still match the short archive book!
        { id: 29, title: 'Heart of Darkness, and The Secret Sharer', author: 'Joseph Conrad', expectState: 'ready', expectWorkId: null },
        { id: 31, title: 'Frankenstein, or The Modern Prometheus', author: 'Mary Shelley', expectState: 'here', expectWorkId: 'w-frankenstein' },
        // Unknown-author same-title books must not collide as here
        { id: 30, title: 'Untitled Notes', author: 'Unknown', expectState: 'ready', expectWorkId: null },
      ];
      // Add single-work Heart of Darkness, short Frankenstein, and an Unknown-author Untitled Notes to the archive
      for (const extra of [
        { id: 'w-heart-of-darkness', title: 'Heart of Darkness', author: 'Joseph Conrad' },
        { id: 'w-frankenstein', title: 'Frankenstein', author: 'Mary Shelley' },
        { id: 'w-untitled-notes', title: 'Untitled Notes', author: 'Unknown' },
      ]) {
        const bdir = path.join(subArch, 'books', extra.id);
        await fs.mkdir(bdir, { recursive: true });
        await fs.writeFile(
          path.join(bdir, 'meta.json'),
          JSON.stringify({ id: extra.id, title: extra.title, author: extra.author, fingerprint: `${extra.title.toLowerCase()}::${extra.author.toLowerCase()}` }, null, 2),
          'utf8'
        );
      }

      for (const e of entries) {
        const rel = `Author ${e.id}/Book (${e.id})`;
        const bdir = path.join(subLib, rel);
        await fs.mkdir(bdir, { recursive: true });
        await fs.writeFile(path.join(bdir, `book-${e.id}.txt`), `${e.title}\n\nBody text.\n`, 'utf8');
        db.prepare('INSERT INTO books VALUES (?, ?, ?, ?, 1.0, ?, ?, ?, 0)').run(
          e.id, e.title, e.title, '1900-01-01', e.author, '', rel
        );
        db.prepare('INSERT INTO authors VALUES (?, ?, ?)').run(e.id, e.author, e.author);
        db.prepare('INSERT INTO books_authors_link VALUES (?, ?, ?)').run(e.id, e.id, e.id);
        db.prepare('INSERT INTO data VALUES (?, ?, ?, 50, ?)').run(e.id, e.id, 'TXT', `book-${e.id}`);
      }
      db.close();

      const dry = await dryRunCalibreLibrary(subArch, { folder: subLib });
      for (const e of entries) {
        const got = dry.books.find((b) => b.id === e.id);
        assert.equal(got.state, e.expectState, `book "${e.title}" by "${e.author}" expected state ${e.expectState}, got ${got.state}`);
        assert.equal(got.workId, e.expectWorkId, `book "${e.title}" expected workId ${e.expectWorkId}, got ${got.workId}`);
      }
    });

    await test('a book that waits in the queue is on its way, and is not taken a second time', async () => {
      const waitArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-coming-'));
      cleanupDirs.push(waitArch);
      const queue = getImportQueue(waitArch);
      queue._kickWorker = () => {}; // nothing is read until the check says so
      const first = await runCalibreImport(waitArch, { folder: calibreDir, bookIds: [1, 2] });
      assert.equal(first.enqueued, 2);
      const dry = await dryRunCalibreLibrary(waitArch, { folder: calibreDir });
      assert.deepEqual([1, 2, 3].map((id) => dry.books.find((b) => b.id === id).state), ['coming', 'coming', 'ready']);
      assert.equal(dry.comingCount, 2);
      assert.equal(dry.readyCount, 1);
      const second = await runCalibreImport(waitArch, { folder: calibreDir, skipAlreadyHere: false });
      assert.deepEqual(second.items.map((i) => i.filename.includes('Salt Notes')), [true], 'only the third is taken');
      await queue.cancelAllWaiting({ dismiss: true });
      const after = await dryRunCalibreLibrary(waitArch, { folder: calibreDir });
      assert.equal(after.readyCount, 3, 'what was cancelled is offered again');
      queue.close();
    });

    // 5. GET /api/import/calibre/where & findCalibreLibraryPath (reads ONLY library_path from global.py.json)
    await test('findCalibreLibraryPath reads only library_path from global.py.json and validates metadata.db', async () => {
      const cfgDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-cfg-'));
      cleanupDirs.push(cfgDir);
      const cfgFile = path.join(cfgDir, 'global.py.json');

      // Missing file -> null
      assert.deepEqual(await findCalibreLibraryPath(archiveDir, { configPath: cfgFile }), { folder: null });

      // Valid library_path -> returns canonical folder, ignores all other fields
      await fs.writeFile(
        cfgFile,
        JSON.stringify({
          library_path: calibreDir,
          secret_other_setting: 'must-never-appear',
        }),
        'utf8'
      );
      const found = await findCalibreLibraryPath(archiveDir, { configPath: cfgFile });
      assert.deepEqual(Object.keys(found), ['folder']);
      assert.equal(found.folder, await fs.realpath(calibreDir));

      // Relative library_path -> null (never resolved against server cwd)
      await fs.writeFile(cfgFile, JSON.stringify({ library_path: '.' }), 'utf8');
      assert.deepEqual(await findCalibreLibraryPath(archiveDir, { configPath: cfgFile }), { folder: null });

      // Points to folder without metadata.db -> null
      const noDbDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-nodb-'));
      cleanupDirs.push(noDbDir);
      await fs.writeFile(cfgFile, JSON.stringify({ library_path: noDbDir }), 'utf8');
      assert.deepEqual(await findCalibreLibraryPath(archiveDir, { configPath: cfgFile }), { folder: null });

      // Points to Alexandria archive itself -> null
      await fs.writeFile(cfgFile, JSON.stringify({ library_path: archiveDir }), 'utf8');
      assert.deepEqual(await findCalibreLibraryPath(archiveDir, { configPath: cfgFile }), { folder: null });

      // library_path is null or corrupt JSON -> null
      await fs.writeFile(cfgFile, JSON.stringify({ library_path: null }), 'utf8');
      assert.deepEqual(await findCalibreLibraryPath(archiveDir, { configPath: cfgFile }), { folder: null });
      await fs.writeFile(cfgFile, '{not valid json', 'utf8');
      assert.deepEqual(await findCalibreLibraryPath(archiveDir, { configPath: cfgFile }), { folder: null });

      // HTTP endpoint with isolated CALIBRE_CONFIG_DIRECTORY returns 200 with ONLY `{ folder }`
      const prevCalibreCfg = process.env.CALIBRE_CONFIG_DIRECTORY;
      try {
        process.env.CALIBRE_CONFIG_DIRECTORY = cfgDir;
        await fs.writeFile(cfgFile, JSON.stringify({ library_path: calibreDir }), 'utf8');
        const whereRes = await fetch(`http://127.0.0.1:${srv.port}/api/import/calibre/where`, {
          headers: { 'X-Alexandria-Token': srv.token },
        });
        assert.equal(whereRes.status, 200);
        const whereJson = await whereRes.json();
        assert.deepEqual(Object.keys(whereJson), ['folder']);
        assert.equal(whereJson.folder, await fs.realpath(calibreDir));

        await fs.rm(cfgFile, { force: true });
        const whereMissing = await fetch(`http://127.0.0.1:${srv.port}/api/import/calibre/where`, {
          headers: { 'X-Alexandria-Token': srv.token },
        });
        assert.equal(whereMissing.status, 200);
        assert.deepEqual(await whereMissing.json(), { folder: null });
      } finally {
        if (prevCalibreCfg === undefined) delete process.env.CALIBRE_CONFIG_DIRECTORY;
        else process.env.CALIBRE_CONFIG_DIRECTORY = prevCalibreCfg;
      }
    });

    // 6. Known gaps: named HTML entities in descriptions, non-array bookIds -> 400, Replace preserves Anonymous and removed tags
    await test('decodes named HTML entities, rejects non-array bookIds with 400, and preserves Anonymous and removed tags on Replace', async () => {
      const gapLib = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-gaps-'));
      cleanupDirs.push(gapLib);
      const db = new DatabaseSync(path.join(gapLib, 'metadata.db'));
      db.exec(`
        CREATE TABLE library_id (id INTEGER PRIMARY KEY, uuid TEXT);
        CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, sort TEXT, pubdate TEXT, series_index REAL, author_sort TEXT, isbn TEXT, path TEXT, has_cover INTEGER);
        CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT, sort TEXT);
        CREATE TABLE books_authors_link (id INTEGER PRIMARY KEY, book INTEGER, author INTEGER);
        CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT);
        CREATE TABLE books_tags_link (id INTEGER PRIMARY KEY, book INTEGER, tag INTEGER);
        CREATE TABLE comments (id INTEGER PRIMARY KEY, book INTEGER, text TEXT);
        CREATE TABLE data (id INTEGER PRIMARY KEY, book INTEGER, format TEXT, uncompressed_size INTEGER, name TEXT);
      `);
      db.prepare('INSERT INTO library_id VALUES (1, ?)').run('gap-lib-uuid');
      const rel = 'Author/Entity Book (1)';
      await fs.mkdir(path.join(gapLib, rel), { recursive: true });
      await fs.writeFile(path.join(gapLib, rel, 'entity.txt'), 'Entity Book\n\nSome prose.\n', 'utf8');
      db.prepare('INSERT INTO books VALUES (1, ?, ?, ?, 1.0, ?, ?, ?, 0)').run('Entity Book', 'Entity Book', '2020-01-01', 'Calibre Author', '', rel);
      db.prepare('INSERT INTO authors VALUES (1, ?, ?)').run('Calibre Author', 'Author, Calibre');
      db.prepare('INSERT INTO books_authors_link VALUES (1, 1, 1)').run();
      db.prepare('INSERT INTO tags VALUES (1, ?)').run('OldTag');
      db.prepare('INSERT INTO books_tags_link VALUES (1, 1, 1)').run();
      db.prepare('INSERT INTO comments VALUES (1, 1, ?)').run('<p>A &ldquo;fine&rdquo; tale&mdash;with caf&eacute; notes, &Oacute;scar, &amp; ellipses&hellip; and an author&rsquo;s mark.</p>');
      db.prepare('INSERT INTO data VALUES (1, 1, ?, 32, ?)').run('TXT', 'entity');
      db.close();

      const dry = await dryRunCalibreLibrary(archiveDir, { folder: gapLib });
      assert.equal(dry.books[0].description, 'A \u201Cfine\u201D tale\u2014with caf\u00E9 notes, \u00D3scar, & ellipses\u2026 and an author\u2019s mark.');

      // Non-array bookIds returns 400 instead of importing everything
      const badRun = await fetch(`http://127.0.0.1:${srv.port}/api/import/calibre/run`, {
        method: 'POST',
        headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: gapLib, bookIds: '1' }),
      });
      assert.equal(badRun.status, 400);

      // Replace preserves manually set Anonymous author and explicitly cleared tags on a previously Calibre-imported book,
      // while applying Calibre tags when replacing an ordinary non-Calibre import that starts with tags: [].
      const { applyCalibreMetadata } = await import('../server/import/calibre.mjs');
      const repArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cal-rep-'));
      cleanupDirs.push(repArch);
      const wDir = path.join(repArch, 'books', 'w-anon');
      await fs.mkdir(wDir, { recursive: true });
      await fs.writeFile(
        path.join(wDir, 'meta.json'),
        JSON.stringify({ id: 'w-anon', title: 'Anon Tale', author: 'Anonymous', calibreKey: 'gap-lib-uuid:1', tags: [] }, null, 2),
        'utf8'
      );
      const updated = await applyCalibreMetadata(
        repArch,
        'w-anon',
        { calibreId: 1, calibreKey: 'gap-lib-uuid:1', title: 'Calibre Title', author: 'Calibre Author', tags: ['OldTag'] },
        { preserveExisting: true }
      );
      assert.equal(updated.author, 'Anonymous', 'Replace must preserve typed Anonymous author');
      assert.deepEqual(updated.tags, [], 'Replace must not restore tags the person removed from a Calibre-imported book');

      const wPlainDir = path.join(repArch, 'books', 'w-plain');
      await fs.mkdir(wPlainDir, { recursive: true });
      await fs.writeFile(
        path.join(wPlainDir, 'meta.json'),
        JSON.stringify({ id: 'w-plain', title: 'Plain Tale', author: 'Calibre Author', tags: [] }, null, 2),
        'utf8'
      );
      const updatedPlain = await applyCalibreMetadata(
        repArch,
        'w-plain',
        { calibreId: 1, calibreKey: 'gap-lib-uuid:1', title: 'Plain Tale', author: 'Calibre Author', tags: ['Nature'] },
        { preserveExisting: true }
      );
      assert.deepEqual(updatedPlain.tags, ['Nature'], 'Replace of a plain import with empty tags must still apply Calibre tags');
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    for (const d of cleanupDirs) {
      closeImportQueue(d);
      await fs.rm(d, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log(`passed: ${passed}, failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
