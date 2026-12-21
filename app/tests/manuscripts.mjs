import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { startServer } from '../server/index.mjs';
import { loadArchive } from '../server/archive.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';
import {
  clearSittingState,
  MAX_UNDO_BYTES,
  saveDraft,
  setLastSaveTimeForTest,
  SITTING_GAP_MS,
} from '../server/manuscripts/index.mjs';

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
  const srv = await startServer({
    archiveDir,
    port: 0,
    host: '127.0.0.1',
  });
  return {
    ...srv,
    baseUrl: `http://127.0.0.1:${srv.port}`,
  };
}

async function api(baseUrl, method, reqPath, body, headers = {}) {
  const init = {
    method,
    headers: { ...headers },
  };
  if (body !== undefined) {
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function rawRequest(port, method, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: rawPath }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function sha256(strOrBuf) {
  return contentRevision(strOrBuf);
}

function evalCorpus(code) {
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

function makeWords(count, prefix = 'word') {
  const parts = new Array(count);
  for (let i = 0; i < count; i++) {
    parts[i] = `${prefix}${i}`;
  }
  return parts.join(' ');
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-ms-test-'));
  let srv = null;

  try {
    srv = await bootServer(tmpArchive);

    // 1. Empty manuscript lifecycle & PATCH metadata
    let emptyMsId;
    await check('empty manuscript opens cleanly, versions are empty, and PATCH updates metadata', async () => {
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Blank Notebook',
        kind: 'essay',
      });
      assert.equal(created.status, 201);
      emptyMsId = created.json.manuscript.id;

      const draft = await api(srv.baseUrl, 'GET', `/api/manuscripts/${emptyMsId}/draft`);
      assert.equal(draft.status, 200);
      assert.equal(draft.json.manuscript.id, emptyMsId);
      assert.deepEqual(draft.json.manuscript.chapters, []);
      assert.deepEqual(draft.json.texts, {});
      assert.equal(draft.json.nextN, 1);
      assert.equal(draft.json.undo, null);

      const vers = await api(srv.baseUrl, 'GET', `/api/manuscripts/${emptyMsId}/versions`);
      assert.equal(vers.status, 200);
      assert.deepEqual(vers.json, []);

      // Saving empty order on empty manuscript succeeds cleanly.
      const saveEmpty = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${emptyMsId}/draft`, {
        base: {},
        order: [],
        texts: {},
      });
      assert.equal(saveEmpty.status, 200);
      assert.equal(saveEmpty.json.words, 0);
      assert.deepEqual(saveEmpty.json.revs, {});

      // Named version of an empty manuscript works.
      const v0 = await api(srv.baseUrl, 'POST', `/api/manuscripts/${emptyMsId}/versions`, {
        name: 'Clean sheet',
      });
      assert.equal(v0.status, 201);
      assert.equal(v0.json.version.name, 'Clean sheet');
      assert.equal(v0.json.version.auto, false);
      assert.equal(v0.json.version.words, 0);
      assert.equal(v0.json.version.chapters, 0);

      // PATCH allowed metadata fields.
      const patched = await api(srv.baseUrl, 'PATCH', `/api/manuscripts/${emptyMsId}`, {
        title: 'Field Notebook',
        byline: 'A. Writer',
        targetWords: 12000,
        dayTarget: 750,
        style: 'chicago-note-bibliography',
        beside: { ref: 'w-moby-dick', scroll: 42 },
      });
      assert.equal(patched.status, 200);
      assert.equal(patched.json.manuscript.title, 'Field Notebook');
      assert.equal(patched.json.manuscript.byline, 'A. Writer');
      assert.equal(patched.json.manuscript.targetWords, 12000);
      assert.equal(patched.json.manuscript.dayTarget, 750);
      assert.equal(patched.json.manuscript.style, 'chicago-note-bibliography');
      assert.deepEqual(patched.json.manuscript.beside, { ref: 'w-moby-dick', scroll: 42 });

      // Clear nullable targets and beside.
      const cleared = await api(srv.baseUrl, 'PATCH', `/api/manuscripts/${emptyMsId}`, {
        targetWords: null,
        dayTarget: null,
        beside: null,
      });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.json.manuscript.targetWords, null);
      assert.equal(cleared.json.manuscript.dayTarget, null);
      assert.equal(cleared.json.manuscript.beside, null);
    });

    // 2. Verbatim bytes: CRLF, no final newline, trailing spaces, exact SHA-256 rev
    let mainMsId;
    await check('words are saved byte for byte (CRLF, no final newline, trailing spaces) with exact rev', async () => {
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Salt Lines',
        kind: 'novel',
      });
      assert.equal(created.status, 201);
      mainMsId = created.json.manuscript.id;

      const crlfNoFinalNewline = '  First line with leading space.\r\n\r\n***\r\n\r\n<!-- note to self -->\r\nLast line, no newline, trailing spaces   ';
      const lfExact = 'Second chapter\nwith LF\nand a single trailing newline.\n';

      const save = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: [
          { part: 1, title: 'Part One' },
          { n: 1, title: 'Opening', summary: 'Salt marsh at dawn', target: 1500 },
          { n: 2, title: 'Tide Table' },
        ],
        texts: {
          '01': crlfNoFinalNewline,
          '02': lfExact,
        },
      });
      assert.equal(save.status, 200, `Unexpected status ${save.status}: ${save.text}`);
      assert.equal(save.json.revs['01'], sha256(crlfNoFinalNewline));
      assert.equal(save.json.revs['02'], sha256(lfExact));

      // Verify exact raw bytes on disk.
      const ch1File = save.json.manuscript.chapters[0].file;
      const ch2File = save.json.manuscript.chapters[1].file;
      const disk1 = await fs.readFile(path.join(tmpArchive, 'manuscripts', mainMsId, ch1File));
      const disk2 = await fs.readFile(path.join(tmpArchive, 'manuscripts', mainMsId, ch2File));
      assert.deepEqual(disk1, Buffer.from(crlfNoFinalNewline, 'utf8'));
      assert.deepEqual(disk2, Buffer.from(lfExact, 'utf8'));

      // Verify GET /draft returns byte-identical text and rev.
      const draft = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      assert.equal(draft.status, 200);
      assert.equal(draft.json.texts['01'].text, crlfNoFinalNewline);
      assert.equal(draft.json.texts['01'].rev, sha256(crlfNoFinalNewline));
      assert.equal(draft.json.texts['02'].text, lfExact);
      assert.equal(draft.json.texts['02'].rev, sha256(lfExact));
      assert.equal(draft.json.nextN, 3);
    });

    // 3. Conflict detection: external edit on disk -> 409 and write NOTHING
    await check('external edit on disk triggers 409 with disk text and writes nothing at all', async () => {
      const before = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      const staleRev1 = before.json.texts['01'].rev;
      const rev2 = before.json.texts['02'].rev;
      const ch1File = before.json.manuscript.chapters[0].file;
      const ch2File = before.json.manuscript.chapters[1].file;
      const msDir = path.join(tmpArchive, 'manuscripts', mainMsId);

      // Edit chapter 1 outside the app.
      const externalText = 'Edited outside Alexandria in Vim.\r\nKeep these words.';
      await fs.writeFile(path.join(msDir, ch1File), externalText, 'utf8');
      const externalRev = sha256(externalText);

      const metaBeforeRaw = await fs.readFile(path.join(msDir, 'manuscript.json'), 'utf8');
      const ch2BeforeRaw = await fs.readFile(path.join(msDir, ch2File), 'utf8');

      // Attempt to save BOTH chapter 1 (stale base) and chapter 2 (fresh base), plus a new chapter 3.
      const conflict1 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: { '01': staleRev1, '02': rev2 },
        order: [
          { n: 2, title: 'Renamed Should Not Happen' },
          { n: 1, title: 'Opening' },
          { n: 3, title: 'Ghost Chapter' },
        ],
        texts: {
          '01': 'Client overwrite attempt',
          '02': 'Chapter 2 should not be written on conflict',
          '03': 'Chapter 3 should not be written on conflict',
        },
      });
      assert.equal(conflict1.status, 409);
      assert.ok(conflict1.json.error);
      assert.deepEqual(conflict1.json.changed, {
        '01': { text: externalText, rev: externalRev },
      });

      // Verify NOTHING was written anywhere.
      assert.equal(await fs.readFile(path.join(msDir, ch1File), 'utf8'), externalText);
      assert.equal(await fs.readFile(path.join(msDir, ch2File), 'utf8'), ch2BeforeRaw);
      assert.equal(await fs.readFile(path.join(msDir, 'manuscript.json'), 'utf8'), metaBeforeRaw);
      assert.equal(await exists(path.join(msDir, '03-ghost-chapter.md')), false);

      // Also verify removing (trashing) an externally edited chapter triggers 409 and writes nothing!
      const conflictTrash = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: { '01': staleRev1 },
        order: [{ n: 2, title: 'Tide Table' }],
        texts: {},
      });
      assert.equal(conflictTrash.status, 409);
      assert.deepEqual(conflictTrash.json.changed, {
        '01': { text: externalText, rev: externalRev },
      });
      assert.equal(await exists(path.join(msDir, ch1File)), true);
      assert.equal(await exists(path.join(tmpArchive, '.trash')), false);

      // Missing base for chapter 1 also returns 409.
      const missingBase = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'Opening' },
          { n: 2, title: 'Tide Table' },
        ],
        texts: { '01': 'No base provided' },
      });
      assert.equal(missingBase.status, 409);
      assert.equal(missingBase.json.changed['01'].rev, externalRev);

      // Reloading and saving with the fresh rev succeeds.
      const retry = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: { '01': externalRev },
        order: [
          { part: 1, title: 'Part One' },
          { n: 1, title: 'Opening', summary: 'Salt marsh at dawn', target: 1500 },
          { n: 2, title: 'Tide Table' },
        ],
        texts: { '01': `${externalText}\r\nMerged cleanly.` },
      });
      assert.equal(retry.status, 200);
    });

    // 4. Permanent n, array order preserved everywhere (no sorting by n), trash & restore
    await check('array order is never sorted by n, trash preserves words, and n is never reused', async () => {
      const before = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      const revs = Object.fromEntries(Object.entries(before.json.texts).map(([k, v]) => [k, v.rev]));

      // Add chapter 3 (before first part -> part: null), new part without n (gets allocated n),
      // and reorder chapters to [3, 1, 2].
      const ch2Path = path.join(
        tmpArchive,
        'manuscripts',
        mainMsId,
        before.json.manuscript.chapters.find((c) => c.n === 2).file
      );
      const ch2StatBefore = await fs.stat(ch2Path);

      const reordered = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: revs,
        order: [
          { n: 3, title: 'Before the Flood' },
          { part: 1, title: 'Part One' },
          { n: 1, title: 'Opening' },
          { part: true, title: 'Part Two (New)' },
          { n: 2, title: 'Tide Table' },
        ],
        texts: {
          '03': 'Chapter three comes first in the book.',
        },
      });
      assert.equal(reordered.status, 200, `Unexpected status ${reordered.status}: ${reordered.text}`);
      assert.deepEqual(reordered.json.manuscript.chapters.map((c) => c.n), [3, 1, 2]);
      assert.deepEqual(reordered.json.manuscript.parts, [
        { n: 1, title: 'Part One' },
        { n: 2, title: 'Part Two (New)' },
      ]);
      assert.equal(reordered.json.manuscript.chapters[0].part, null, 'Chapter before first part has no part');
      assert.equal(reordered.json.manuscript.chapters[1].part, 1);
      assert.equal(reordered.json.manuscript.chapters[2].part, 2);
      assert.equal(reordered.json.manuscript.nextN, 4);

      // Clarification #3: chapter 2 was not in texts and not renamed -> its file was NOT touched or rewritten!
      const ch2StatAfter = await fs.stat(ch2Path);
      assert.equal(ch2StatAfter.mtimeMs, ch2StatBefore.mtimeMs, 'Untouched chapter file must not be rewritten');

      // Verify manuscript.json stores only chapters in `chapters` and `{ n, title }` in `parts`.
      const rawMeta = JSON.parse(
        await fs.readFile(path.join(tmpArchive, 'manuscripts', mainMsId, 'manuscript.json'), 'utf8')
      );
      assert.deepEqual(rawMeta.parts, [
        { n: 1, title: 'Part One' },
        { n: 2, title: 'Part Two (New)' },
      ]);
      assert.ok(rawMeta.chapters.every((c) => typeof c.n === 'number' && typeof c.id === 'string'));
      assert.equal(rawMeta.order, undefined);

      // Legacy PUT /chapters/1 must NOT re-sort chapters by n!
      const legacyPut = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/chapters/1`, {
        title: 'Opening',
        text: 'Updated via legacy route.',
      });
      assert.equal(legacyPut.status, 200);

      // Verify loadArchive AND /api/corpus.js preserve [3, 1, 2] order!
      const archive = await loadArchive(tmpArchive);
      const loadedMs = archive.manuscripts.find((m) => m.id === mainMsId);
      assert.deepEqual(loadedMs.chapters.map((c) => c.n), [3, 1, 2]);

      const corpusRes = await fetch(`${srv.baseUrl}/api/corpus.js`);
      const A = evalCorpus(await corpusRes.text());
      const corpusMs = A.manuscripts.find((m) => m.id === mainMsId);
      assert.deepEqual(Array.from(corpusMs.chapters, (c) => c.n), [3, 1, 2]);

      // Remove chapter 2 by omitting it from order -> moves to trash/manuscripts/<id>/.
      const cur = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      const ch2OriginalText = cur.json.texts['02'].text;
      const ch2Rev = cur.json.texts['02'].rev;
      const ch2File = cur.json.manuscript.chapters.find((c) => c.n === 2).file;

      const trashed = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: { '02': ch2Rev },
        order: [
          { n: 3, title: 'Before the Flood' },
          { part: 1, title: 'Part One' },
          { n: 1, title: 'Opening' },
        ],
        texts: {},
      });
      assert.equal(trashed.status, 200);
      assert.deepEqual(trashed.json.manuscript.chapters.map((c) => c.n), [3, 1]);
      assert.equal(trashed.json.manuscript.nextN, 4, 'nextN must never decrease after trashing');
      assert.equal(await exists(path.join(tmpArchive, 'manuscripts', mainMsId, ch2File)), false);

      // Trash directory `<archive>/.trash/` holds chapter 2's exact words via `moveToTrash`.
      const trashDir = path.join(tmpArchive, '.trash');
      const trashFiles = await fs.readdir(trashDir);
      const trashedMd = trashFiles.find(
        (f) => f.includes(`-manuscripts__${mainMsId}__`) && f.endsWith(ch2File)
      );
      assert.ok(trashedMd, `Expected trashed .md file for chapter 02 in .trash, got: ${trashFiles.join(', ')}`);
      assert.equal(await fs.readFile(path.join(trashDir, trashedMd), 'utf8'), ch2OriginalText);

      // Putting chapter 2 back in order WITHOUT texts restores its exact words from trash!
      const restoredFromTrash = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: [
          { n: 3, title: 'Before the Flood' },
          { part: 1, title: 'Part One' },
          { n: 2, title: 'Tide Table' },
          { n: 1, title: 'Opening' },
        ],
        texts: {},
      });
      assert.equal(restoredFromTrash.status, 200);
      assert.deepEqual(restoredFromTrash.json.manuscript.chapters.map((c) => c.n), [3, 2, 1]);

      const afterRestore = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      assert.equal(afterRestore.json.texts['02'].text, ch2OriginalText);
      assert.equal(afterRestore.json.nextN, 4);

      // Trash chapter 2 again, then put it back WITH explicit text -> brings it back under n=2 and keeps trash copies.
      const trashAgain = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: { '02': afterRestore.json.texts['02'].rev },
        order: [
          { n: 3, title: 'Before the Flood' },
          { n: 1, title: 'Opening' },
        ],
        texts: {},
      });
      assert.equal(trashAgain.status, 200);
      assert.equal(trashAgain.json.manuscript.nextN, 4);

      const bringBackWithText = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: [
          { n: 3, title: 'Before the Flood' },
          { n: 1, title: 'Opening' },
          { n: 2, title: 'Tide Table Returned' },
        ],
        texts: { '02': 'Brought back with revised words.' },
      });
      assert.equal(bringBackWithText.status, 200);
      assert.equal(bringBackWithText.json.revs['02'], sha256('Brought back with revised words.'));
      assert.equal(bringBackWithText.json.manuscript.nextN, 4);

      // Both previous trashed files still exist in `.trash/` (nothing deleted).
      const trashMdCount = (await fs.readdir(trashDir)).filter(
        (f) => f.includes(`-manuscripts__${mainMsId}__02-`) && f.endsWith('.md')
      ).length;
      assert.equal(trashMdCount, 2);
    });

    // 5. Old archives (sorted by n, part as number, no nextN/order) open cleanly
    await check('old-format archives open identically in loadArchive and GET /draft', async () => {
      const oldId = 'ms-legacy-novel';
      const oldDir = path.join(tmpArchive, 'manuscripts', oldId);
      await fs.mkdir(oldDir, { recursive: true });
      await fs.writeFile(path.join(oldDir, '01-dawn.md'), 'Old chapter one.\n', 'utf8');
      await fs.writeFile(path.join(oldDir, '02-noon.md'), 'Old chapter two.\n', 'utf8');
      await fs.writeFile(
        path.join(oldDir, 'manuscript.json'),
        JSON.stringify(
          {
            id: oldId,
            title: 'Legacy Novel',
            kind: 'novel',
            status: 'drafting',
            started: '2025-01-01',
            words: 6,
            targetWords: 80000,
            parts: [{ n: 1, title: 'Book I' }],
            chapters: [
              { id: `${oldId}/01`, manuscriptId: oldId, n: 1, title: 'Dawn', file: '01-dawn.md', part: 1, words: 3 },
              { id: `${oldId}/02`, manuscriptId: oldId, n: 2, title: 'Noon', file: '02-noon.md', part: 1, words: 3 },
            ],
          },
          null,
          2
        ),
        'utf8'
      );

      const arch = await loadArchive(tmpArchive);
      const oldMs = arch.manuscripts.find((m) => m.id === oldId);
      assert.ok(oldMs);
      assert.deepEqual(oldMs.chapters.map((c) => c.n), [1, 2]);
      assert.equal(oldMs.chapters[0].part, 1);

      const draft = await api(srv.baseUrl, 'GET', `/api/manuscripts/${oldId}/draft`);
      assert.equal(draft.status, 200);
      assert.equal(draft.json.nextN, 3);
      assert.equal(draft.json.texts['01'].text, 'Old chapter one.\n');
      assert.equal(draft.json.texts['02'].text, 'Old chapter two.\n');
      assert.equal(draft.json.manuscript.chapters[0].part, 1);
    });

    // 6. Automatic versions (sitting, 30-min idle, >200 word drop), deduplication, named versions, restore
    await check('automatic versions, deduplication, listing newest-first, and single/whole restore work', async () => {
      clearSittingState();
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Versioned Tale',
        kind: 'novel',
      });
      const vMsId = created.json.manuscript.id;

      // Seed initial 300-word chapter 1 and 50-word chapter 2 via legacy PUT (does not mark sitting).
      const initialCh1 = makeWords(300, 'alpha');
      const initialCh2 = makeWords(50, 'beta');
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/chapters/1`, {
        title: 'One',
        text: initialCh1,
      });
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/chapters/2`, {
        title: 'Two',
        text: initialCh2,
      });

      const d0 = await api(srv.baseUrl, 'GET', `/api/manuscripts/${vMsId}/draft`);
      const ch1v1 = `${initialCh1} added1`;

      // First change of sitting -> automatic version MUST be created with pre-save state.
      const s1 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/draft`, {
        base: { '01': d0.json.texts['01'].rev },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Two' },
        ],
        texts: { '01': ch1v1 },
      });
      assert.equal(s1.status, 200);
      assert.ok(s1.json.version, 'Expected automatic sitting version on first change');
      assert.equal(s1.json.version.auto, true);
      assert.equal(s1.json.version.words, 350);

      // Immediate second small edit (removing 150 words <= 200) -> NO automatic version.
      const ch1v2 = makeWords(151, 'alpha'); // 301 - 151 = 150 words removed (<= 200)
      const s2 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/draft`, {
        base: { '01': s1.json.revs['01'] },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Two' },
        ],
        texts: { '01': ch1v2 },
      });
      assert.equal(s2.status, 200);
      assert.equal(s2.json.version, undefined, 'Small edit within sitting should not auto-version');

      // Add 300 words back (no auto-version), then remove 210 words (> 200) -> MUST auto-version!
      const ch1Big = makeWords(400, 'gamma');
      const s3 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/draft`, {
        base: { '01': s2.json.revs['01'] },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Two' },
        ],
        texts: { '01': ch1Big },
      });
      assert.equal(s3.status, 200);
      assert.equal(s3.json.version, undefined);

      const ch1Cut = makeWords(180, 'gamma'); // 400 - 180 = 220 words removed (> 200)
      const s4 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/draft`, {
        base: { '01': s3.json.revs['01'] },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Two' },
        ],
        texts: { '01': ch1Cut },
      });
      assert.equal(s4.status, 200);
      assert.ok(s4.json.version, 'Expected auto-version when >200 words removed');
      assert.equal(s4.json.version.auto, true);
      assert.equal(s4.json.version.words, 450);

      // Simulate 31 minutes idle -> next small edit MUST trigger a new sitting auto-version!
      setLastSaveTimeForTest(tmpArchive, vMsId, Date.now() - SITTING_GAP_MS - 60000);
      const s5 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/draft`, {
        base: { '01': s4.json.revs['01'] },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Two' },
        ],
        texts: { '01': `${ch1Cut} morning` },
      });
      assert.equal(s5.status, 200);
      assert.ok(s5.json.version, 'Expected auto-version after 30 minutes idle');
      assert.equal(s5.json.version.auto, true);

      // Create named version and unnamed version (empty body) in the same second -> must not collide!
      const named = await api(srv.baseUrl, 'POST', `/api/manuscripts/${vMsId}/versions`, {
        name: 'Before overhaul',
      });
      assert.equal(named.status, 201);
      assert.equal(named.json.version.name, 'Before overhaul');
      assert.equal(named.json.version.auto, false);
      assert.match(
        named.json.version.id,
        /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z(-\d{2})?$/,
        `Unexpected version id format: ${named.json.version.id}`
      );

      const unnamedRes = await fetch(`${srv.baseUrl}/api/manuscripts/${vMsId}/versions`, {
        method: 'POST',
      });
      assert.equal(unnamedRes.status, 201);
      const unnamedJson = await unnamedRes.json();
      assert.notEqual(unnamedJson.version.id, named.json.version.id, 'Two versions in one second must not collide');
      assert.match(
        unnamedJson.version.id,
        /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z(-\d{2})?$/
      );

      // Check versions list is newest first.
      const list = await api(srv.baseUrl, 'GET', `/api/manuscripts/${vMsId}/versions`);
      assert.equal(list.status, 200);
      assert.equal(list.json.length, 5);
      for (let i = 1; i < list.json.length; i++) {
        assert.ok(
          list.json[i - 1].at >= list.json[i].at,
          'Versions must be sorted newest first'
        );
      }

      // Deduplication check: chapter 2 never changed across all 5 versions, so only ONE `02-*.md` file exists!
      const vTextFiles = await fs.readdir(
        path.join(tmpArchive, 'manuscripts', vMsId, 'versions', 'text')
      );
      const ch2VersionFiles = vTextFiles.filter((f) => f.startsWith('02-'));
      assert.equal(ch2VersionFiles.length, 1, `Expected 1 deduplicated file for ch 2, got ${ch2VersionFiles.length}`);

      // GET /versions/:v returns exact order and texts.
      const firstVersionId = s1.json.version.id;
      const gotV = await api(srv.baseUrl, 'GET', `/api/manuscripts/${vMsId}/versions/${firstVersionId}`);
      assert.equal(gotV.status, 200);
      assert.equal(gotV.json.version.id, firstVersionId);
      assert.equal(gotV.json.texts['01'].text, initialCh1);
      assert.equal(gotV.json.texts['02'].text, initialCh2);

      // Edit chapter 2, then restore ONLY chapter 1 from firstVersionId.
      const editCh2 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${vMsId}/draft`, {
        base: { '02': s5.json.revs['02'] },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Two' },
        ],
        texts: { '02': 'Chapter two edited later.' },
      });
      assert.equal(editCh2.status, 200);

      const countBeforeRestore = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${vMsId}/versions`)).json.length;
      const restoreCh1 = await api(
        srv.baseUrl,
        'POST',
        `/api/manuscripts/${vMsId}/versions/${firstVersionId}/restore`,
        { n: 1 }
      );
      assert.equal(restoreCh1.status, 200);
      assert.equal(restoreCh1.json.texts['01'].text, initialCh1, 'Chapter 1 should be restored');
      assert.equal(restoreCh1.json.texts['02'].text, 'Chapter two edited later.', 'Chapter 2 should stay untouched');

      // Present was kept as a version FIRST!
      const afterRestoreList = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${vMsId}/versions`)).json;
      assert.equal(afterRestoreList.length, countBeforeRestore + 1);
      const savedPresent = await api(
        srv.baseUrl,
        'GET',
        `/api/manuscripts/${vMsId}/versions/${afterRestoreList[0].id}`
      );
      assert.equal(savedPresent.json.texts['01'].text, `${ch1Cut} morning`);

      // Whole-manuscript restore (empty body) restores both chapters and keeps present first.
      const wholeRestoreRes = await fetch(
        `${srv.baseUrl}/api/manuscripts/${vMsId}/versions/${firstVersionId}/restore`,
        { method: 'POST' }
      );
      assert.equal(wholeRestoreRes.status, 200);
      const wholeRestored = await wholeRestoreRes.json();
      assert.equal(wholeRestored.texts['01'].text, initialCh1);
      assert.equal(wholeRestored.texts['02'].text, initialCh2);
      const afterWholeList = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${vMsId}/versions`)).json;
      assert.equal(afterWholeList.length, countBeforeRestore + 2);
    });

    // 7. Cross-platform filenames for empty, very long, reserved, punctuation, and multi-script titles
    await check('chapter renames produce safe cross-platform filenames for empty, long, and multi-script titles', async () => {
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Polyglot',
        kind: 'novel',
      });
      const pMsId = created.json.manuscript.id;

      const trickyTitles = [
        '',
        '   ',
        'CON',
        '../../../etc/passwd:evil*?"<>|',
        'A'.repeat(400),
        '日本語の章 ' + '海'.repeat(120),
        'Глава первая',
        'الفصل الأول',
        'पहला अध्याय',
        'Κεφάλαιο Πρώτο',
      ];

      const order = trickyTitles.map((title, idx) => ({ n: idx + 1, title }));
      const texts = {};
      for (let i = 0; i < trickyTitles.length; i++) {
        texts[String(i + 1).padStart(2, '0')] = `Body for title #${i + 1}`;
      }

      const saved = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${pMsId}/draft`, {
        base: {},
        order,
        texts,
      });
      assert.equal(saved.status, 200, `Failed to save tricky titles: ${saved.text}`);

      const illegalWin = /[<>:"/\\|?*\x00-\x1f]/;
      for (const ch of saved.json.manuscript.chapters) {
        assert.ok(ch.file.endsWith('.md'), `Filename must end with .md: ${ch.file}`);
        assert.ok(!illegalWin.test(ch.file), `Illegal filename char in ${ch.file}`);
        assert.ok(Buffer.byteLength(ch.file, 'utf8') <= 100, `Filename too long: ${ch.file}`);
        const diskPath = path.join(tmpArchive, 'manuscripts', pMsId, ch.file);
        assert.equal(await exists(diskPath), true, `Missing file on disk: ${ch.file}`);
      }

      // Rename chapter 1 from empty title to a real title -> file follows title, old file moved to .trash/.
      const oldFile = saved.json.manuscript.chapters[0].file;
      assert.equal(oldFile, '01-chapter.md');
      const renamedOrder = order.map((item) => (item.n === 1 ? { n: 1, title: 'The Glass Harbour' } : item));
      const renamed = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${pMsId}/draft`, {
        base: {},
        order: renamedOrder,
        texts: {},
      });
      assert.equal(renamed.status, 200);
      const newFile = renamed.json.manuscript.chapters[0].file;
      assert.equal(newFile, '01-the-glass-harbour.md');
      assert.equal(await exists(path.join(tmpArchive, 'manuscripts', pMsId, newFile)), true);
      assert.equal(await exists(path.join(tmpArchive, 'manuscripts', pMsId, oldFile)), false);
      const trashAfterRename = await fs.readdir(path.join(tmpArchive, '.trash'));
      assert.ok(
        trashAfterRename.some((f) => f.includes(`-manuscripts__${pMsId}__${oldFile}`)),
        'Renamed old chapter file should be moved to .trash/'
      );

      // Reload via GET /draft and loadArchive -> all chapters and words intact!
      const reloaded = await api(srv.baseUrl, 'GET', `/api/manuscripts/${pMsId}/draft`);
      assert.equal(reloaded.status, 200);
      assert.equal(reloaded.json.texts['01'].text, 'Body for title #1');
      assert.equal(reloaded.json.manuscript.chapters[1].title, '   ');
    });

    // 8. Simulated crash between writes (before manuscript.json AND after manuscript.json before cleanup)
    await check('crash between writes leaves a manuscript that still opens with all its words', async () => {
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Crash Proof',
        kind: 'novel',
      });
      const cMsId = created.json.manuscript.id;

      const init = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${cMsId}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'Alpha' },
          { n: 2, title: 'Beta' },
        ],
        texts: {
          '01': 'Original alpha words.',
          '02': 'Original beta words.',
        },
      });
      assert.equal(init.status, 200);

      // Crash A: fail right BEFORE writing manuscript.json (after chapter 1 rename file written & chapter 2 copied to trash).
      await assert.rejects(
        () =>
          saveDraft(
            tmpArchive,
            cMsId,
            {
              base: { '01': init.json.revs['01'], '02': init.json.revs['02'] },
              order: [{ n: 1, title: 'Alpha Renamed' }],
              texts: { '01': 'New alpha words.' },
            },
            {
              beforeMetaWrite() {
                throw new Error('Simulated power loss before manuscript.json');
              },
            }
          ),
        /Simulated power loss/
      );

      // Manuscript MUST still open with BOTH original chapters and ALL original words!
      const afterCrashA = await api(srv.baseUrl, 'GET', `/api/manuscripts/${cMsId}/draft`);
      assert.equal(afterCrashA.status, 200);
      assert.deepEqual(afterCrashA.json.manuscript.chapters.map((c) => c.n), [1, 2]);
      assert.equal(afterCrashA.json.texts['01'].text, 'Original alpha words.');
      assert.equal(afterCrashA.json.texts['02'].text, 'Original beta words.');
      const archA = await loadArchive(tmpArchive);
      const msA = archA.manuscripts.find((m) => m.id === cMsId);
      assert.deepEqual(msA.chapters.map((c) => c.n), [1, 2]);

      // Crash B: fail right AFTER writing manuscript.json, BEFORE unlinking old files.
      await assert.rejects(
        () =>
          saveDraft(
            tmpArchive,
            cMsId,
            {
              base: { '01': afterCrashA.json.texts['01'].rev, '02': afterCrashA.json.texts['02'].rev },
              order: [{ n: 1, title: 'Alpha Final' }],
              texts: { '01': 'Final alpha words.' },
            },
            {
              afterMetaWrite() {
                throw new Error('Simulated power loss after manuscript.json');
              },
            }
          ),
        /Simulated power loss/
      );

      // Manuscript opens cleanly with the new chapter 1 and NO ghost duplicate chapters from leftover files!
      const afterCrashB = await api(srv.baseUrl, 'GET', `/api/manuscripts/${cMsId}/draft`);
      assert.equal(afterCrashB.status, 200);
      assert.deepEqual(afterCrashB.json.manuscript.chapters.map((c) => c.n), [1]);
      assert.equal(afterCrashB.json.texts['01'].text, 'Final alpha words.');
      const archB = await loadArchive(tmpArchive);
      const msB = archB.manuscripts.find((m) => m.id === cMsId);
      assert.deepEqual(msB.chapters.map((c) => c.n), [1]);
    });

    // 9. Concurrent saves of the same manuscript run one after another without corruption
    await check('concurrent saves of the same manuscript serialize cleanly', async () => {
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Concurrent Desk',
        kind: 'novel',
      });
      const ccId = created.json.manuscript.id;

      const init = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${ccId}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'Ch 1' },
          { n: 2, title: 'Ch 2' },
        ],
        texts: { '01': 'one', '02': 'two' },
      });
      assert.equal(init.status, 200);

      // Fire 6 concurrent writes to chapter 1 with the SAME base rev:
      // Exactly 1 must win (200) and the other 5 must cleanly return 409!
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          api(srv.baseUrl, 'PUT', `/api/manuscripts/${ccId}/draft`, {
            base: { '01': init.json.revs['01'] },
            order: [
              { n: 1, title: 'Ch 1' },
              { n: 2, title: 'Ch 2' },
            ],
            texts: { '01': `winner-${i}` },
          })
        )
      );

      const wins = results.filter((r) => r.status === 200);
      const conflicts = results.filter((r) => r.status === 409);
      assert.equal(wins.length, 1, `Expected exactly 1 winning save, got ${wins.length}`);
      assert.equal(conflicts.length, 5, `Expected 5 clean 409 conflicts, got ${conflicts.length}`);

      const after = await api(srv.baseUrl, 'GET', `/api/manuscripts/${ccId}/draft`);
      assert.equal(after.status, 200);
      assert.match(after.json.texts['01'].text, /^winner-\d$/);
    });

    // 10. Undo cache, 4 MB limit, bad input, and path traversal checks
    await check('undo cache, 4 MB size limit, bad input, and path traversal are enforced', async () => {
      const draft = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      const revs = Object.fromEntries(Object.entries(draft.json.texts).map(([k, v]) => [k, v.rev]));

      // Save valid undo state.
      const uOk = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/undo`, {
        revs,
        state: { done: [{ changes: [[0, 'hi']] }], undone: [] },
      });
      assert.equal(uOk.status, 200);
      assert.deepEqual(uOk.json, { ok: true });

      const withUndo = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      assert.deepEqual(withUndo.json.undo.revs, revs);
      assert.deepEqual(withUndo.json.undo.state, { done: [{ changes: [[0, 'hi']] }], undone: [] });

      // Undo cache lives in `<archive>/.alexandria/undo/<ms-id>.json`, NOT inside the manuscript folder!
      const undoFile = path.join(tmpArchive, '.alexandria', 'undo', `${mainMsId}.json`);
      const wrongUndoFile = path.join(tmpArchive, 'manuscripts', mainMsId, 'undo.json');
      assert.equal(await exists(undoFile), true, 'Expected undo cache in .alexandria/undo/<ms-id>.json');
      assert.equal(await exists(wrongUndoFile), false, 'Undo cache must NOT live in manuscript folder');

      // Deleting undo cache loses only undo history.
      await fs.unlink(undoFile);
      const noUndo = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      assert.equal(noUndo.status, 200);
      assert.equal(noUndo.json.undo, null);

      // Corrupted undo cache also safely returns null.
      await fs.writeFile(undoFile, '{not valid json', 'utf8');
      const corruptUndo = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/draft`);
      assert.equal(corruptUndo.status, 200);
      assert.equal(corruptUndo.json.undo, null);

      // Undo state over 4 MB is refused with 413 and plain error.
      const huge = 'x'.repeat(MAX_UNDO_BYTES + 1024);
      const uBig = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/undo`, {
        revs,
        state: { blob: huge },
      });
      assert.equal(uBig.status, 413, `Expected 413 for >4 MB undo, got ${uBig.status}`);
      assert.match(uBig.json?.error || '', /4 MB/i);

      // Bad inputs return 400/404 with plain error.
      const badOrder = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: 'not-an-array',
        texts: {},
      });
      assert.equal(badOrder.status, 400);

      const dupN = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'A' },
          { n: 1, title: 'B' },
        ],
        texts: {},
      });
      assert.equal(dupN.status, 400);

      const orphanText = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/draft`, {
        base: {},
        order: [{ n: 1, title: 'A' }],
        texts: { '99': 'Not in order' },
      });
      assert.equal(orphanText.status, 400);

      const badPatch = await api(srv.baseUrl, 'PATCH', `/api/manuscripts/${mainMsId}`, {
        targetWords: -5,
      });
      assert.equal(badPatch.status, 400);

      const unknownPatch = await api(srv.baseUrl, 'PATCH', `/api/manuscripts/${mainMsId}`, {
        chapters: [],
      });
      assert.equal(unknownPatch.status, 400);

      const badUndo = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mainMsId}/undo`, {
        revs: 'nope',
      });
      assert.equal(badUndo.status, 400);

      const missingMs = await api(srv.baseUrl, 'GET', '/api/manuscripts/ms-does-not-exist/draft');
      assert.equal(missingMs.status, 404);

      const missingVer = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/versions/2020-01-01T00-00-00-000Z`);
      assert.equal(missingVer.status, 404);

      // Path traversal attempts rejected.
      const trav1 = await rawRequest(srv.port, 'GET', '/api/manuscripts/..%2Fbooks/draft');
      assert.equal(trav1.status, 400);
      const trav2 = await rawRequest(srv.port, 'GET', `/api/manuscripts/${mainMsId}/versions/..%2Fmanuscript`);
      assert.equal(trav2.status, 400);
      const trav3 = await api(srv.baseUrl, 'GET', `/api/manuscripts/${mainMsId}/versions/..`);
      assert.ok([400, 404].includes(trav3.status));
    });

    // 11. Performance: 80 chapters totalling 200,000 words -> one-chapter save well under 100 ms
    await check('80 chapters (200,000 words): one-chapter save completes well under 100 ms', async () => {
      const created = await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Leviathan Draft',
        kind: 'novel',
      });
      const bigId = created.json.manuscript.id;

      // 80 chapters * 2,500 words = 200,000 words
      const order = [];
      const texts = {};
      const chText2500 = makeWords(2500, 'sea');
      for (let i = 1; i <= 80; i++) {
        order.push({ n: i, title: `Chapter ${i}` });
        texts[String(i).padStart(2, '0')] = `${chText2500}\n`;
      }

      const initial = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${bigId}/draft`, {
        base: {},
        order,
        texts,
      });
      assert.equal(initial.status, 200);
      assert.equal(initial.json.words, 200000);

      // Warm one save so sitting is established, then measure a steady-state 1-chapter save.
      const edited42a = `${chText2500} lantern\n`;
      const warm = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${bigId}/draft`, {
        base: { '42': initial.json.revs['42'] },
        order,
        texts: { '42': edited42a },
      });
      assert.equal(warm.status, 200);

      const edited42b = `${chText2500} lantern reef\n`;
      const t0 = performance.now();
      const timed = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${bigId}/draft`, {
        base: { '42': warm.json.revs['42'] },
        order,
        texts: { '42': edited42b },
      });
      const elapsedMs = performance.now() - t0;

      assert.equal(timed.status, 200);
      assert.equal(timed.json.words, 200002);
      console.log(`MEASURE: 80-chapter (200,000-word) one-chapter save took ${elapsedMs.toFixed(2)} ms`);
      assert.ok(elapsedMs < 100, `Expected one-chapter save well under 100 ms, took ${elapsedMs.toFixed(2)} ms`);
    });
  } finally {
    if (srv) {
      await srv.close().catch(() => {});
    }
    await fs.rm(tmpArchive, { recursive: true, force: true }).catch(() => {});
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
