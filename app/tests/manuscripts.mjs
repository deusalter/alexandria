import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { startServer } from '../server/index.mjs';
import { loadArchive, withArchiveIndex } from '../server/archive.mjs';
import { importDraftBuffer } from '../server/export/draft-import.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';
import { wordsIn } from '../ui/studio/count.js';
import { MAX_DRAFT_BYTES, MAX_JSON_BYTES } from '../server/http.mjs';
import {
  clearSittingState,
  MAX_UNDO_BYTES,
  saveDraft,
  setLastSaveTimeForTest,
  SITTING_GAP_MS,
} from '../server/manuscripts/index.mjs';

let failed = 0;
let activeToken = '';

const rawFetch = globalThis.fetch;
const fetch = (url, init = {}) => {
  const headers = new Headers(init.headers || {});
  if (activeToken && !headers.has('X-Alexandria-Token')) {
    headers.set('X-Alexandria-Token', activeToken);
  }
  return rawFetch(url, { ...init, headers });
};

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
  activeToken = srv.token || '';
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
    const headers = activeToken ? { 'X-Alexandria-Token': activeToken } : {};
    const req = http.request({ host: '127.0.0.1', port, method, path: rawPath, headers }, (res) => {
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
  // These checks write files by hand and read at once, before the watcher has told the index.
  const readArchive = () => loadArchive(tmpArchive, { forceSync: true });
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
      assert.equal(created.json.manuscript.targetWords, null, 'New essay targetWords must be null');
      assert.equal(created.json.manuscript.dayTarget, null, 'New essay dayTarget must be null');

      const draft = await api(srv.baseUrl, 'GET', `/api/manuscripts/${emptyMsId}/draft`);
      assert.equal(draft.status, 200);
      assert.equal(draft.json.manuscript.id, emptyMsId);
      assert.equal(draft.json.manuscript.targetWords, null);
      assert.equal(draft.json.manuscript.dayTarget, null);
      assert.deepEqual(draft.json.manuscript.chapters, []);
      assert.deepEqual(draft.json.texts, {});
      assert.equal(draft.json.nextN, 1);
      assert.equal(draft.json.undo, null);

      const archEmpty = await readArchive();
      const archMs = archEmpty.manuscripts.find((m) => m.id === emptyMsId);
      assert.equal(archMs.targetWords, null, 'loadArchive must not invent targetWords');
      assert.equal(archMs.dayTarget, null, 'loadArchive must not invent dayTarget');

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

    await check('a manuscript has as many words in the list, and in its versions, as the Studio says', async () => {
      const id = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Counted' })).json.manuscript.id, dir = path.join(tmpArchive, 'manuscripts', id);
      const text = '# Low Water\n\nThe tide — all of it — went out.[^1]\n\n***\n\n<!-- look this up -->\n\n- And in.\n\n[^1]: Twice a day.\n';
      const save = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${id}/draft`, { base: {}, order: [{ n: 1, title: 'Low Water' }], texts: { '01': text } });
      assert.equal(wordsIn(text), 14); assert.equal(save.json.words, 14, 'as it is saved');
      await fs.writeFile(path.join(dir, 'Found.md'), 'One — two.\n\n***\n\nThree.\n');
      const v = await api(srv.baseUrl, 'POST', `/api/manuscripts/${id}/versions`, { name: 'First' }); assert.equal(v.json.version.words, 17, 'in a version');
      const listed = (await readArchive()).manuscripts.find((m) => m.id === id); assert.equal(listed.words, 17, 'in the list, with a file of your own'); assert.deepEqual(listed.chapters.map((c) => c.words), [14, 3]);
      const out = await fetch(`${srv.baseUrl}/api/export/manuscript/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format: 'markdown', layout: 'single' }) });
      assert.equal(out.headers.get('x-export-word-count'), '17', 'in what is sent out'); await out.arrayBuffer();
      const saved = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${id}/chapters/1`, { title: 'Low Water', text }); assert.equal(saved.json.chapter.words, 14, 'a chapter saved by itself');
      const brought = (await importDraftBuffer(tmpArchive, Buffer.from(text.replace('# Low Water', '# Chapter 1: Low Water')), 'brought.md')).manuscript, kept = (await readArchive()).manuscripts.find((m) => m.id === brought.id);
      assert.equal(brought.words, kept.words, 'brought in'); assert.equal(brought.words, wordsIn(kept.chapters[0].rawText));
    });

    await check('a list that was made when words were counted otherwise is made again once, though no file changed', async () => {
      const { id } = (await readArchive()).manuscripts.find((m) => m.title === 'Counted'), listed = async () => (await readArchive()).manuscripts.find((m) => m.id === id).words;
      const old = () => withArchiveIndex(tmpArchive, (idx) => idx.db.prepare("UPDATE manuscripts SET words = 99, data_json = json_set(data_json, '$.words', 99) WHERE id = ?").run(id)), look = () => withArchiveIndex(tmpArchive, (idx) => idx._doFullStatSync(performance.now()));
      await old(); await look(); assert.equal(await listed(), 99, 'what did not change is read each time');
      await withArchiveIndex(tmpArchive, (idx) => idx.setMeta('drafts_counted', '')); await look(); assert.equal(await listed(), 17);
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

    await check('a list of names from one who has not seen the latest is refused, and nothing is written', async () => {
      const at = `/api/manuscripts/${(await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Names' })).json.manuscript.id}/draft`;
      const save = (title, orderRev) => api(srv.baseUrl, 'PUT', at, { base: {}, orderRev, order: [{ part: 1, title: 'Out' }, { n: 1, title, summary: 'Salt marsh' }], texts: {} });
      const begun = await save('Tide');
      assert.equal(begun.status, 200, begun.text);
      const seen = (await api(srv.baseUrl, 'GET', at)).json.orderRev;
      assert.equal(seen, begun.json.orderRev);

      const first = await save('The Tide Table', seen);
      assert.equal(first.status, 200);
      const late = await save('Tides', seen);
      assert.deepEqual([late.status, late.json.reordered, late.json.changed], [409, true, {}]);
      const now = (await api(srv.baseUrl, 'GET', at)).json;
      assert.deepEqual([now.manuscript.chapters.map((c) => c.title), now.orderRev], [['The Tide Table'], first.json.orderRev]);

      // The same list once more, because the answer was lost, is no quarrel. Without `orderRev` nothing is asked.
      assert.equal((await save('The Tide Table', seen)).status, 200);
      assert.equal((await save('Tide')).status, 200);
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
      const archive = await readArchive();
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

      const arch = await readArchive();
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

    await check('what is written over is kept as a version, however many other words take its place', async () => {
      clearSittingState();
      const id = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Written Over', kind: 'novel' })).json.manuscript.id;
      const place = `/api/manuscripts/${id}`,
        long = makeWords(300, 'alpha'),
        short = makeWords(50, 'beta');
      await api(srv.baseUrl, 'PUT', `${place}/chapters/1`, { title: 'One', text: long });
      await api(srv.baseUrl, 'PUT', `${place}/chapters/2`, { title: 'Two', text: short });
      // Saves a chapter, and answers what the version made before it says there.
      const save = async (n, text) => {
        const { texts } = (await api(srv.baseUrl, 'GET', `${place}/draft`)).json;
        const saved = await api(srv.baseUrl, 'PUT', `${place}/draft`, {
          base: { [n]: texts[n].rev },
          order: [
            { n: 1, title: 'One' },
            { n: 2, title: 'Two' },
          ],
          texts: { [n]: text },
        });
        assert.equal(saved.status, 200);
        return saved.json.version && (await api(srv.baseUrl, 'GET', `${place}/versions/${saved.json.version.id}`)).json.texts[n].text;
      };
      const kept = async (n, text, was, what) => assert.equal(await save(n, text), was, what);
      const on = `${long} evening`;
      await kept('01', on, long, 'the first change of a sitting');
      await kept('01', makeWords(320, 'delta'), on, 'a chapter written over with more words was not kept');
      await kept('01', `${makeWords(320, 'delta')} evening`, undefined, 'writing on is no reason for a version');
      await kept('02', 'x', short, 'a short chapter typed over was not kept');
      const verse = Array.from({ length: 300 }, (_, i) => String.fromCodePoint(0x4e00 + i * 7)).join('');
      await kept('02', verse, undefined, 'a letter is no reason for a version');
      await kept('02', '月', verse, 'a short chapter in Chinese typed over was not kept');
      // A longer text has every sign of the one it takes the place of.
      const other = [...verse].filter((_, i) => i % 2).join(''),
        signs = [...other].reverse().join('');
      await kept('02', other, undefined, 'a sign is no reason for a version');
      await kept('02', signs + signs, other, 'the same signs in another order are another text');
      const versions = async () => (await api(srv.baseUrl, 'GET', `${place}/versions`)).json.length;
      const poem = 'The tide went out at four,\nand left the lamp, the net, the door,\nand one white shell upon the shore.';
      await save('02', poem);
      await kept('02', 'Tomorrow, then.', poem, 'four lines written over were not kept');
      // Undo and Redo.
      await save('02', poem);
      const before = await versions();
      for (let i = 0; i < 3; i++) await save('02', 'Tomorrow, then.'), await save('02', poem);
      assert.equal(await versions(), before, 'the same texts are kept again and again');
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

      // Immediate second small edit (removing 100 words <= 200) -> NO automatic version.
      const ch1v2 = makeWords(201, 'alpha'); // 301 - 201 = 100 words removed (<= 200)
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

      // Add 199 words (no auto-version), then remove 220 words (> 200) -> MUST auto-version!
      const ch1Big = `${ch1v2} ${makeWords(199, 'gamma')}`;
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

      const ch1Cut = makeWords(180, 'alpha'); // 400 - 180 = 220 words removed (> 200)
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

      // Crash A: fail right BEFORE writing manuscript.json (after chapter 1 has its new name and words).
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

      // Manuscript MUST still open with BOTH chapters, once each: what was written last, and what stood there in the trash!
      const afterCrashA = await api(srv.baseUrl, 'GET', `/api/manuscripts/${cMsId}/draft`);
      assert.equal(afterCrashA.status, 200);
      assert.deepEqual(afterCrashA.json.manuscript.chapters.map((c) => c.n), [1, 2]);
      assert.equal(afterCrashA.json.texts['01'].text, 'New alpha words.');
      assert.ok((await Promise.all((await fs.readdir(path.join(tmpArchive, '.trash'))).map((f) => fs.readFile(path.join(tmpArchive, '.trash', f), 'utf8')))).includes('Original alpha words.'));
      assert.equal(afterCrashA.json.texts['02'].text, 'Original beta words.');
      const archA = await readArchive();
      const msA = archA.manuscripts.find((m) => m.id === cMsId);
      assert.deepEqual(msA.chapters.map((c) => c.n), [1, 2]);

      // Crash B: fail right AFTER writing manuscript.json, BEFORE moving old files to `.trash/`.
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

      // Leftover rename file `01-alpha.md` (same n=1 listed under `01-alpha-final.md`) is NOT shown as a duplicate.
      // Removed `02-beta.md` was NOT moved to `.trash/` before the crash, so it remains visible and putting it back
      // in `order` with no text preserves its words instead of emptying it (Review #3)!
      const afterCrashB = await api(srv.baseUrl, 'GET', `/api/manuscripts/${cMsId}/draft`);
      assert.equal(afterCrashB.status, 200);
      assert.deepEqual(afterCrashB.json.manuscript.chapters.map((c) => c.n), [1, 2]);
      assert.equal(afterCrashB.json.texts['01'].text, 'Final alpha words.');
      assert.equal(afterCrashB.json.texts['02'].text, 'Original beta words.');

      const putBackAfterCrash = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${cMsId}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'Alpha Final' },
          { n: 2, title: 'Beta' },
        ],
        texts: {},
      });
      assert.equal(putBackAfterCrash.status, 200);
      const afterPutBack = await api(srv.baseUrl, 'GET', `/api/manuscripts/${cMsId}/draft`);
      assert.equal(afterPutBack.json.texts['02'].text, 'Original beta words.');
      const archB = await readArchive();
      const msB = archB.manuscripts.find((m) => m.id === cMsId);
      assert.deepEqual(msB.chapters.map((c) => c.n), [1, 2]);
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

    // 11. Blind-review regression tests (items 1, 2, 4, 5, 6, 7, 8, 9 + default null targets)
    await check('review fixes 1-9: no-op sitting, unlisted/hand-added files, restore placement, fresh revs, order n+part, junk version, invalid Unicode', async () => {
      // (a) Review #1: no-op save must NOT consume sitting version or push back 30-min timer
      clearSittingState();
      const m1 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Review Sitting', kind: 'novel' })).json.manuscript;
      assert.equal(m1.targetWords, null, 'New novel targetWords must be null');
      assert.equal(m1.dayTarget, null, 'New novel dayTarget must be null');
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m1.id}/chapters/1`, {
        title: 'First',
        text: 'Before sitting.',
      });
      const d1 = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${m1.id}/draft`)).json;
      // No-op draft save
      const noop = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m1.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'First' }],
        texts: {},
      });
      assert.equal(noop.status, 200);
      assert.equal(noop.json.version, undefined);
      // Actual edit right after no-op MUST still snapshot "Before sitting."
      const realEdit = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m1.id}/draft`, {
        base: { '01': d1.texts['01'].rev },
        order: [{ n: 1, title: 'First' }],
        texts: { '01': 'After sitting edit.' },
      });
      assert.equal(realEdit.status, 200);
      assert.ok(realEdit.json.version, 'First real edit after no-op must create sitting auto-version');
      const vList1 = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${m1.id}/versions`)).json;
      assert.equal(vList1.length, 1);

      // (b) Review #2 & #4: hand-added chapter file stays visible in library and GET draft,
      // counts toward nextN, is never overwritten without matching base, leftovers are hidden,
      // and unaccounted files at target paths go to `.trash/` first.
      const m2 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Review Hand File', kind: 'novel' })).json.manuscript;
      const m2Dir = path.join(tmpArchive, 'manuscripts', m2.id);
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m2.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'One' }],
        texts: { '01': 'Chapter one words.' },
      });
      // Drop a hand-added file `02-notes.md`
      const handText = 'Hand-added notes in chapter two.';
      await fs.writeFile(path.join(m2Dir, '02-notes.md'), handText, 'utf8');

      // Both GET draft and loadArchive show it after chapter 1, and nextN is 3!
      const d2Before = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${m2.id}/draft`)).json;
      assert.deepEqual(d2Before.manuscript.chapters.map((c) => c.n), [1, 2]);
      assert.equal(d2Before.texts['02'].text, handText);
      assert.equal(d2Before.nextN, 3);
      const libBefore = (await readArchive()).manuscripts.find((m) => m.id === m2.id);
      assert.deepEqual(libBefore.chapters.map((c) => c.n), [1, 2]);

      // Save draft once (without including chapter 2 in order or base) -> hand-added file STAYS visible!
      const saveOnlyCh1 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m2.id}/draft`, {
        base: { '01': d2Before.texts['01'].rev },
        order: [{ n: 1, title: 'One' }],
        texts: { '01': 'Chapter one updated.' },
      });
      assert.equal(saveOnlyCh1.status, 200);
      const d2After = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${m2.id}/draft`)).json;
      assert.deepEqual(d2After.manuscript.chapters.map((c) => c.n), [1, 2]);
      assert.equal(d2After.texts['02'].text, handText);
      const libAfter = (await readArchive()).manuscripts.find((m) => m.id === m2.id);
      assert.deepEqual(libAfter.chapters.map((c) => c.n), [1, 2]);

      // Trying to write `{ n: 2, title: '' }` with `texts: { "02": "new\n" }` and no base -> 409 (not overwritten!)
      const conflictUnlisted = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m2.id}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: '' },
        ],
        texts: { '02': 'new\n' },
      });
      assert.equal(conflictUnlisted.status, 409);
      assert.equal(conflictUnlisted.json.changed['02'].text, handText);
      assert.equal(await fs.readFile(path.join(m2Dir, '02-notes.md'), 'utf8'), handText);

      // Explicitly removing the hand-added file (passing its rev in base, omitting from order) moves it to `.trash/`.
      const removeHand = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m2.id}/draft`, {
        base: { '02': d2After.texts['02'].rev },
        order: [{ n: 1, title: 'One' }],
        texts: {},
      });
      assert.equal(removeHand.status, 200);
      assert.equal(await exists(path.join(m2Dir, '02-notes.md')), false);

      // A leftover file whose exact bytes stand in `.trash/` is NOT shown in GET draft or library!
      await fs.writeFile(path.join(m2Dir, '02-notes.md'), handText, 'utf8');
      const withTrashLeftover = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${m2.id}/draft`)).json;
      assert.deepEqual(withTrashLeftover.manuscript.chapters.map((c) => c.n), [1]);
      const libWithLeftover = (await readArchive()).manuscripts.find((m) => m.id === m2.id);
      assert.deepEqual(libWithLeftover.chapters.map((c) => c.n), [1]);

      // A file of yours that has the name a title would give the chapter's file stays: the chapter keeps its own name.
      const strayText = 'Stray unaccounted file bytes.';
      await fs.writeFile(path.join(m2Dir, '01-renamed-target.md'), strayText, 'utf8');
      const renameOverStray = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m2.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'Renamed Target' }],
        texts: {},
      });
      assert.equal(renameOverStray.status, 200);
      assert.equal(await fs.readFile(path.join(m2Dir, '01-renamed-target.md'), 'utf8'), strayText);
      const [keptName] = renameOverStray.json.manuscript.chapters;
      assert.equal(keptName.title, 'Renamed Target');
      assert.notEqual(keptName.file, '01-renamed-target.md');

      // (c) Review #5: single-chapter restore returns a removed chapter to its original place (with and without parts)
      const m5 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Restore Place', kind: 'novel' })).json.manuscript;
      const init5 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m5.id}/draft`, {
        base: {},
        order: [
          { n: 1, title: 'Prologue' },
          { part: 1, title: 'Part I' },
          { n: 2, title: 'Second' },
          { part: 2, title: 'Part II' },
          { n: 3, title: 'Third' },
        ],
        texts: { '01': 'Prologue words', '02': 'Second words', '03': 'Third words' },
      });
      assert.equal(init5.status, 200);
      const snap5 = (await api(srv.baseUrl, 'POST', `/api/manuscripts/${m5.id}/versions`, { name: 'All three' })).json.version;
      // Remove chapter 1 (before first part)
      const rm5 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m5.id}/draft`, {
        base: { '01': init5.json.revs['01'] },
        order: [
          { part: 1, title: 'Part I' },
          { n: 2, title: 'Second' },
          { part: 2, title: 'Part II' },
          { n: 3, title: 'Third' },
        ],
        texts: {},
      });
      assert.equal(rm5.status, 200);
      assert.deepEqual(rm5.json.manuscript.chapters.map((c) => c.n), [2, 3]);
      // Restore chapter 1 -> MUST come back as [1, 2, 3] with part: null before Part I!
      const restored5 = await api(srv.baseUrl, 'POST', `/api/manuscripts/${m5.id}/versions/${snap5.id}/restore`, { n: 1 });
      assert.equal(restored5.status, 200);
      assert.deepEqual(restored5.json.manuscript.chapters.map((c) => c.n), [1, 2, 3]);
      assert.equal(restored5.json.manuscript.chapters[0].part, null);
      assert.equal(restored5.json.manuscript.chapters[1].part, 1);
      assert.equal(restored5.json.manuscript.chapters[2].part, 2);

      // Without parts: [1, 2, 3] -> remove 2 -> restore { n: 2 } -> [1, 2, 3]
      const m5b = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Restore No Parts', kind: 'novel' })).json.manuscript;
      const init5b = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m5b.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'A' }, { n: 2, title: 'B' }, { n: 3, title: 'C' }],
        texts: { '01': 'a', '02': 'b', '03': 'c' },
      });
      const snap5b = (await api(srv.baseUrl, 'POST', `/api/manuscripts/${m5b.id}/versions`)).json.version;
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m5b.id}/draft`, {
        base: { '02': init5b.json.revs['02'] },
        order: [{ n: 1, title: 'A' }, { n: 3, title: 'C' }],
        texts: {},
      });
      const restored5b = await api(srv.baseUrl, 'POST', `/api/manuscripts/${m5b.id}/versions/${snap5b.id}/restore`, { n: 2 });
      assert.equal(restored5b.status, 200);
      assert.deepEqual(restored5b.json.manuscript.chapters.map((c) => c.n), [1, 2, 3]);

      // (d) Review #6: revs stay fresh after PUT /chapters/1 AND after an external disk edit
      const m6 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Fresh Revs', kind: 'novel' })).json.manuscript;
      const init6 = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m6.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
        texts: { '01': 'alpha', '02': 'beta' },
      });
      assert.equal(init6.status, 200);
      // Update chapter 1 via legacy PUT /chapters/1
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m6.id}/chapters/1`, {
        title: 'One',
        text: 'gamma',
      });
      // Save draft touching ONLY chapter 2 -> revs["01"] MUST match 'gamma'!
      const save6a = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m6.id}/draft`, {
        base: { '02': init6.json.revs['02'] },
        order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
        texts: { '02': 'beta2' },
      });
      assert.equal(save6a.status, 200);
      assert.equal(save6a.json.revs['01'], sha256('gamma'));
      // Edit chapter 1 directly on disk (external edit), then save ONLY chapter 2 -> revs["01"] MUST update!
      const ch1File6 = save6a.json.manuscript.chapters[0].file;
      await fs.writeFile(path.join(tmpArchive, 'manuscripts', m6.id, ch1File6), 'delta', 'utf8');
      const save6b = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m6.id}/draft`, {
        base: { '02': save6a.json.revs['02'] },
        order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
        texts: { '02': 'beta3' },
      });
      assert.equal(save6b.status, 200);
      assert.equal(save6b.json.revs['01'], sha256('delta'));
      // Using returned revs["01"] as base MUST succeed (no false 409)!
      const save6c = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m6.id}/draft`, {
        base: { '01': save6b.json.revs['01'] },
        order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
        texts: { '01': 'epsilon' },
      });
      assert.equal(save6c.status, 200);

      // (e) Review #7: order entry with BOTH n and part is a chapter; ignore its part, place in order decides
      const echoOrder = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m6.id}/draft`, {
        base: {},
        order: [
          { part: 2, title: 'Second Part' },
          { n: 1, part: 1, title: 'One' },
          { n: 2, part: null, title: 'Two' },
        ],
        texts: {},
      });
      assert.equal(echoOrder.status, 200);
      assert.deepEqual(echoOrder.json.manuscript.parts, [{ n: 2, title: 'Second Part' }]);
      assert.deepEqual(echoOrder.json.manuscript.chapters.map((c) => c.n), [1, 2]);
      assert.equal(echoOrder.json.manuscript.chapters[0].part, 2);
      assert.equal(echoOrder.json.manuscript.chapters[1].part, 2);

      // (f) Review #8: corrupted file in versions/ is skipped while valid versions still list
      await api(srv.baseUrl, 'POST', `/api/manuscripts/${m6.id}/versions`, { name: 'Good' });
      await fs.writeFile(path.join(tmpArchive, 'manuscripts', m6.id, 'versions', 'junk.json'), '{', 'utf8');
      const vList6 = await api(srv.baseUrl, 'GET', `/api/manuscripts/${m6.id}/versions`);
      assert.equal(vList6.status, 200);
      assert.ok(vList6.json.some((v) => v.name === 'Good'));

      // (g) Review #9: lone surrogate in texts returns 400 and writes nothing
      const beforeBadUni = await fs.readFile(path.join(tmpArchive, 'manuscripts', m6.id, ch1File6), 'utf8');
      const badUni = await api(
        srv.baseUrl,
        'PUT',
        `/api/manuscripts/${m6.id}/draft`,
        JSON.stringify({
          base: { '01': save6c.json.revs['01'] },
          order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
          texts: { '01': 'a\ud83d' },
        })
      );
      assert.equal(badUni.status, 400);
      assert.match(badUni.json?.error || '', /Unicode|surrogate/i);
      assert.equal(await fs.readFile(path.join(tmpArchive, 'manuscripts', m6.id, ch1File6), 'utf8'), beforeBadUni);

      // (h) Second review #7: legacy PUT /chapters/:n also rejects lone surrogates with 400
      const badUniLegacy = await api(
        srv.baseUrl,
        'PUT',
        `/api/manuscripts/${m6.id}/chapters/1`,
        JSON.stringify({ title: 'One', text: 'a\ud83d' })
      );
      assert.equal(badUniLegacy.status, 400);
      assert.equal(await fs.readFile(path.join(tmpArchive, 'manuscripts', m6.id, ch1File6), 'utf8'), beforeBadUni);
    });

    // 12. Second blind-review fixes: hand-added chapters in versions/trash, date/README files ignored, crash retry
    await check('second review fixes: hand-added chapter preserved in versions/trash, files added by hand shown whatever their name, crash retry succeeds', async () => {
      // (a) Blocking #1: hand-added 300-word chapter saved with shorter text -> original 300 words kept in version
      clearSittingState();
      const mh1 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Hand Added Backup', kind: 'novel' })).json.manuscript;
      const mh1Dir = path.join(tmpArchive, 'manuscripts', mh1.id);
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mh1.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'One' }],
        texts: { '01': 'Chapter one.' },
      });
      const hand300 = makeWords(300, 'originword');
      await fs.writeFile(path.join(mh1Dir, '02-notes.md'), hand300, 'utf8');
      const dh1 = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mh1.id}/draft`)).json;
      assert.equal(dh1.texts['02'].text, hand300);

      const cutSave = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mh1.id}/draft`, {
        base: { '02': dh1.texts['02'].rev },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Notes' },
        ],
        texts: { '02': 'short now\n' },
      });
      assert.equal(cutSave.status, 200);
      assert.ok(cutSave.json.version, 'Overwriting hand-added 300-word file must create an automatic version');
      assert.equal(cutSave.json.version.chapters, 2);
      assert.equal(cutSave.json.version.words, 302);
      const snapH1 = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mh1.id}/versions/${cutSave.json.version.id}`)).json;
      assert.equal(snapH1.texts['02'].text, hand300, 'All 300 original words must be in the version snapshot');

      // (a2) Blocking #1 (mid-sitting small overwrite <=200 words of a hand-added file): copied to `.trash/`
      const handShort = 'Forty original hand-added words kept safe in trash.';
      await fs.writeFile(path.join(mh1Dir, '03-sketch.md'), handShort, 'utf8');
      const dh1b = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mh1.id}/draft`)).json;
      const smallOver = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mh1.id}/draft`, {
        base: { '03': dh1b.texts['03'].rev },
        order: [
          { n: 1, title: 'One' },
          { n: 2, title: 'Notes' },
          { n: 3, title: 'Sketch' },
        ],
        texts: { '03': 'replaced\n' },
      });
      assert.equal(smallOver.status, 200);
      const trashAfterSmall = await fs.readdir(path.join(tmpArchive, '.trash'));
      const trashHit = trashAfterSmall.find((f) => f.includes(`-manuscripts__${mh1.id}__03-sketch.md`));
      assert.ok(trashHit, 'Mid-sitting overwrite of hand-added chapter must copy original to .trash/');
      assert.equal(await fs.readFile(path.join(tmpArchive, '.trash', trashHit), 'utf8'), handShort);

      // (a3) Blocking #1 (brand-new manuscript with ONLY a hand-added chapter overwritten with ""): kept in version
      clearSittingState();
      const mh2 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Only Hand Added', kind: 'novel' })).json.manuscript;
      const mh2Dir = path.join(tmpArchive, 'manuscripts', mh2.id);
      const openingWords = 'First words written straight into the folder before any draft save.';
      await fs.writeFile(path.join(mh2Dir, '01-opening.md'), openingWords, 'utf8');
      const dh2 = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mh2.id}/draft`)).json;
      const emptyOver = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mh2.id}/draft`, {
        base: { '01': dh2.texts['01'].rev },
        order: [{ n: 1, title: 'Opening' }],
        texts: { '01': '' },
      });
      assert.equal(emptyOver.status, 200);
      assert.ok(emptyOver.json.version, 'Overwriting only hand-added chapter must create a version');
      const snapH2 = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mh2.id}/versions/${emptyOver.json.version.id}`)).json;
      assert.equal(snapH2.texts['01'].text, openingWords);

      // (b) Second review #6: README.md is about the folder and is left alone
      await fs.writeFile(path.join(mh1Dir, 'README.md'), 'Folder readme.', 'utf8');
      const dhNonCh = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mh1.id}/draft`)).json;
      assert.deepEqual(dhNonCh.manuscript.chapters.map((c) => c.n), [1, 2, 3]);
      assert.equal(dhNonCh.nextN, 4);
      const libNonCh = (await readArchive()).manuscripts.find((m) => m.id === mh1.id);
      assert.deepEqual(libNonCh.chapters.map((c) => c.n), [1, 2, 3]);
      // Ordinary save echoing GET draft chapters succeeds and leaves the file untouched.
      const saveWithNonCh = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mh1.id}/draft`, {
        base: { '01': dhNonCh.texts['01'].rev },
        order: dhNonCh.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
        texts: { '01': 'Chapter one edited.' },
      });
      assert.equal(saveWithNonCh.status, 200);
      assert.equal(await fs.readFile(path.join(mh1Dir, 'README.md'), 'utf8'), 'Folder readme.');

      // (b2) Third review #1: a file added by hand is a chapter whatever its name; the draft, the library and a version agree
      clearSittingState();
      const mn = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Named By Hand', kind: 'novel' })).json.manuscript;
      const mnDir = path.join(tmpArchive, 'manuscripts', mn.id);
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mn.id}/draft`, { base: {}, order: [{ n: 1, title: 'One' }], texts: { '01': 'One.' } });
      const byHand = ['02 The Door.md', '02_the_window.md', '20261221.md', '4. Coda.md', '05-numbered.md', 'Chapter 3.md', 'Epilogue.md', 'Don\u2019t look.md', 'l\u2019\u00e9t\u00e9.md'];
      for (const f of byHand) await fs.writeFile(path.join(mnDir, f), `The words of ${f}\n`, 'utf8');
      await fs.writeFile(path.join(mnDir, 'ReadMe.md'), 'About this folder.', 'utf8');
      const dn = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mn.id}/draft`)).json;
      const listed = dn.manuscript.chapters.map((c) => [c.n, c.title, c.file]);
      assert.deepEqual(new Set(listed.map((c) => c[2]).slice(1)), new Set(byHand), 'every file is a chapter');
      assert.equal(new Set(listed.map((c) => c[0])).size, listed.length, 'each with a number of its own');
      const titled = Object.fromEntries(listed.map((c) => [c[2], [c[0], c[1]]]));
      assert.deepEqual(titled['02 The Door.md'], [2, 'The Door']);
      assert.equal(titled['02_the_window.md'][1], 'The Window');
      assert.deepEqual(titled['4. Coda.md'], [4, 'Coda']);
      assert.deepEqual(titled['05-numbered.md'], [5, 'Numbered']);
      assert.equal(titled['20261221.md'][1], '20261221');
      assert.equal(titled['Chapter 3.md'][1], 'Chapter 3');
      assert.equal(titled['Don\u2019t look.md'][1], 'Don\u2019t look');
      assert.equal(titled['l\u2019\u00e9t\u00e9.md'][1], 'L\u2019\u00e9t\u00e9');
      assert.ok(dn.nextN > Math.max(...listed.map((c) => c[0])), 'a new chapter gets a number nobody has');
      const libn = (await readArchive()).manuscripts.find((m) => m.id === mn.id);
      assert.deepEqual(libn.chapters.map((c) => [c.n, c.title, c.file]), listed, 'the library shows the same chapters');
      // Saving an old order, from before the files were there, takes nothing away; then the whole of it is saved and kept.
      const before = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mn.id}/draft`, { base: { '01': dn.texts['01'].rev }, order: [{ n: 1, title: 'One' }], texts: { '01': 'One, again.' } });
      assert.equal(before.status, 200);
      for (const f of byHand) assert.equal(await fs.readFile(path.join(mnDir, f), 'utf8'), `The words of ${f}\n`);
      const again = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mn.id}/draft`)).json;
      const key = (n) => String(n).padStart(2, '0'), epi = titled['Epilogue.md'][0];
      const savedAll = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mn.id}/draft`, {
        base: Object.fromEntries(Object.entries(again.texts).map(([k, t]) => [k, t.rev])),
        order: again.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
        texts: { [key(epi)]: 'A new end.\n' },
      });
      assert.equal(savedAll.status, 200, savedAll.text);
      const after = (await api(srv.baseUrl, 'GET', `/api/manuscripts/${mn.id}/draft`)).json;
      assert.deepEqual(after.manuscript.chapters.map((c) => [c.n, c.title]), listed.map((c) => c.slice(0, 2)), 'numbers and titles stay');
      for (const c of again.manuscript.chapters) assert.equal(after.texts[key(c.n)].text, c.n === epi ? 'A new end.\n' : again.texts[key(c.n)].text);
      const trashed = (await fs.readdir(path.join(tmpArchive, '.trash'))).filter((f) => f.includes(`__${mn.id}__Epilogue.md`));
      assert.ok(trashed.length, 'the first words of the epilogue are in .trash/');

      // (c) Second review #5: retrying a new chapter save after a crash in beforeMetaWrite succeeds (no self-409)
      const mr = (await api(srv.baseUrl, 'POST', '/api/manuscripts', { title: 'Crash Retry', kind: 'novel' })).json.manuscript;
      await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mr.id}/draft`, {
        base: {},
        order: [{ n: 1, title: 'One' }],
        texts: { '01': 'One.' },
      });
      const retryBody = {
        base: {},
        order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }],
        texts: { '02': 'New chapter two words.' },
      };
      await assert.rejects(
        () =>
          saveDraft(tmpArchive, mr.id, retryBody, {
            beforeMetaWrite() {
              throw new Error('Crash after writing ch2 file');
            },
          }),
        /Crash after writing ch2 file/
      );
      const retried = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${mr.id}/draft`, retryBody);
      assert.equal(retried.status, 200, `Expected 200 on identical crash retry, got ${retried.status}: ${retried.text}`);
      assert.deepEqual(retried.json.manuscript.chapters.map((c) => c.n), [1, 2]);
    });

    // 13. Performance: 80 chapters totalling 200,000 words -> one-chapter save is quick
    await check('80 chapters (200,000 words): one-chapter save takes a moment nobody notices', async () => {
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

      // Warm one save so sitting is established, then measure 3 steady-state 1-chapter saves.
      const edited42a = `${chText2500} lantern\n`;
      const warm = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${bigId}/draft`, {
        base: { '42': initial.json.revs['42'] },
        order,
        texts: { '42': edited42a },
      });
      assert.equal(warm.status, 200);

      let prevRev = warm.json.revs['42'];
      const samples = [];
      for (let i = 1; i <= 3; i++) {
        const edited = `${chText2500} lantern reef${i}\n`;
        const t0 = performance.now();
        const timed = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${bigId}/draft`, {
          base: { '42': prevRev },
          order,
          texts: { '42': edited },
        });
        const elapsedMs = performance.now() - t0;
        assert.equal(timed.status, 200);
        assert.equal(timed.json.words, 200002);
        prevRev = timed.json.revs['42'];
        samples.push(elapsedMs);
      }

      const sorted = [...samples].sort((a, b) => a - b);
      const minMs = sorted[0];
      const medianMs = sorted[1];
      console.log(
        `MEASURE: 80-chapter (200,000-word) one-chapter save min ${minMs.toFixed(2)} ms, median ${medianMs.toFixed(2)} ms (samples: ${samples.map((s) => s.toFixed(1)).join(', ')} ms)`
      );
      // Generous limit that catches full-manuscript rewrite regressions or hangs without flaking on busy runners.
      assert.ok(minMs < 15_000, `Expected a one-chapter save under 15 s, fastest of 3 was ${minMs.toFixed(2)} ms`);
    });

    // 14. 300,000-word draft (> 2 MB JSON) saves cleanly up to 64 MB; > 64 MB refused with 413
    await check('saves a 300,000-word manuscript draft (> 2 MB JSON) and refuses drafts over 64 MB with 413', async () => {
      const m300 = (await api(srv.baseUrl, 'POST', '/api/manuscripts', {
        title: 'Three Hundred Thousand Words',
        kind: 'novel',
      })).json.manuscript;
      const realistic =
        'Along the grey harbour wall, the surveyor measured each tide mark with patience and wrote the afternoon figures — café, 東京, עברית — into his weathered notebook before dusk settled. ';
      const para = realistic.repeat(20) + '\n\n';
      const chapterText = para.repeat(18); // ~10,080 words, ~75 KB per chapter
      const order = [];
      const texts = {};
      for (let i = 1; i <= 30; i++) {
        const nn = String(i).padStart(2, '0');
        order.push({ n: i, title: `Chapter ${i}` });
        texts[nn] = chapterText;
      }
      const payload = { base: {}, order, texts };
      const payloadBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      assert.ok(payloadBytes > MAX_JSON_BYTES, `Expected payload (${payloadBytes} B) > MAX_JSON_BYTES (${MAX_JSON_BYTES} B)`);

      const saved = await api(srv.baseUrl, 'PUT', `/api/manuscripts/${m300.id}/draft`, payload);
      assert.equal(saved.status, 200, `Expected 200 for 300k-word draft (${payloadBytes} B), got ${saved.status}: ${saved.text}`);
      assert.ok(saved.json.words >= 300000, `Expected >= 300,000 words, got ${saved.json.words}`);

      const loaded = await api(srv.baseUrl, 'GET', `/api/manuscripts/${m300.id}/draft`);
      assert.equal(loaded.status, 200);
      assert.equal(loaded.json.texts['01'].text, chapterText, 'First chapter text must match byte for byte');
      assert.equal(loaded.json.texts['30'].text, chapterText, 'Last chapter text must match byte for byte');

      // Oversized draft (> 64 MB) is refused with 413 without buffering or altering disk.
      const overRes = await new Promise((resolve, reject) => {
        const req = http.request({
          hostname: '127.0.0.1',
          port: srv.port,
          path: `/api/manuscripts/${m300.id}/draft`,
          method: 'PUT',
          headers: {
            'X-Alexandria-Token': activeToken,
            'Content-Type': 'application/json',
            'Transfer-Encoding': 'chunked',
          },
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try { json = JSON.parse(text); } catch {}
            resolve({ status: res.statusCode, json, text });
          });
        });
        req.on('error', reject);
        const chunk = Buffer.alloc(1024 * 1024, 0x20); // 1 MB spaces
        let sent = 0;
        const target = MAX_DRAFT_BYTES + 1024;
        const pump = () => {
          while (sent < target) {
            const left = target - sent;
            const buf = left >= chunk.length ? chunk : chunk.subarray(0, left);
            sent += buf.length;
            if (!req.write(buf)) {
              req.once('drain', pump);
              return;
            }
          }
          req.end();
        };
        pump();
      });
      assert.equal(overRes.status, 413, `Expected 413 for >64 MB draft, got ${overRes.status}`);
      assert.match(overRes.json?.error || '', /64 MB/i);

      // Existing chapter 01 on disk remains untouched after the refused save.
      const afterRefused = await api(srv.baseUrl, 'GET', `/api/manuscripts/${m300.id}/draft`);
      assert.equal(afterRefused.json.texts['01'].text, chapterText);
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
