#!/usr/bin/env node
// Text-on-demand endpoints, retained/watched server lifecycle, and client-runtime chapter loader tests.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout, getActiveArchiveIndex, beginArchiveMutation, endArchiveMutation } from '../server/archive.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createSampleEpub } from './ui-harness.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const DEV_ARCHIVE = path.join(APP_DIR, 'dev-archive');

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

function evalCorpus(code, fetchImpl) {
  const sandbox = { window: {}, fetch: fetchImpl };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'corpus.js' });
  return sandbox.window.ALEXANDRIA;
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-tod-'));
  let srv = null;
  let srvDev = null;

  try {
    // 1. Server retains and watches index on start, releases cleanly on close
    await check('startServer retains and watches archive index and releases on close', async () => {
      await ensureArchiveLayout(tmpArchive);
      const imp = await importEpubBuffer(tmpArchive, createSampleEpub(), 'voyage.epub');
      await createAnnotation(tmpArchive, {
        textId: imp.texts[0],
        block: 1,
        start: 0,
        end: 10,
        quote: 'Every coas',
        kind: 'note',
        note: 'Opening line note.',
      });
      await fs.mkdir(path.join(tmpArchive, 'manuscripts', 'ms-no-target'), { recursive: true });
      await fs.writeFile(
        path.join(tmpArchive, 'manuscripts', 'ms-no-target', 'manuscript.json'),
        JSON.stringify({ id: 'ms-no-target', title: 'No Target Draft', kind: 'novel', chapters: [] })
      );

      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      const active = getActiveArchiveIndex(tmpArchive);
      assert.ok(active && active.watching, 'Expected retained watched ArchiveIndex while server is running');

      const base = `http://127.0.0.1:${srv.port}`;
      const auth = (init = {}) => ({ ...init, headers: { ...(init.headers || {}), 'X-Alexandria-Token': srv.token } });

      // Verify manuscript targetWords stays null when not explicitly set
      const cj = await (await fetch(`${base}/api/corpus.json`, auth())).json();
      assert.equal(cj.meta.textOnDemand, true);
      const ms = cj.manuscripts.find((m) => m.title === 'No Target Draft');
      assert.ok(ms, 'Manuscript missing');
      assert.equal(ms.targetWords, null, `Expected targetWords null when unset, got ${ms.targetWords}`);
      assert.equal(ms.dayTarget, null, `Expected dayTarget null when unset, got ${ms.dayTarget}`);
    });

    // 2. GET /api/texts/:id, GET /api/texts?ids=..., GET /api/works/:id/texts
    await check('chapter-on-demand endpoints return blocks, footnotes, annotations, chars, and neighbours', async () => {
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = (init = {}) => ({ ...init, headers: { ...(init.headers || {}), 'X-Alexandria-Token': srv.token } });
      const cj = await (await fetch(`${base}/api/corpus.json`, auth())).json();
      const work = cj.works[0];
      assert.ok(work, 'Missing imported work');

      // Work chapters list without blocks
      const wtRes = await fetch(`${base}/api/works/${encodeURIComponent(work.id)}/texts`, auth());
      assert.equal(wtRes.status, 200);
      const wt = await wtRes.json();
      assert.equal(wt.workId, work.id);
      assert.ok(wt.texts.length >= 2);
      assert.equal(wt.texts[0].blocks.length, 0, 'Expected lean work texts without blocks');
      assert.ok(wt.texts[0].chars > 0, 'Expected chars on lean chapter metadata');

      // Single chapter fetch includes blocks + annotations + prevId/nextId
      const ch0Id = wt.texts[0].id;
      const ch1Id = wt.texts[1].id;
      const t0Res = await fetch(`${base}/api/texts/${encodeURIComponent(ch0Id)}`, auth());
      assert.equal(t0Res.status, 200);
      const t0 = await t0Res.json();
      assert.equal(t0.id, ch0Id);
      assert.ok(t0.blocks.length > 0, 'Expected full blocks on GET /api/texts/:id');
      assert.equal(t0.prevId, null);
      assert.equal(t0.nextId, ch1Id);
      assert.equal(t0.annotations.length, 1, 'Expected chapter annotations in single response');
      assert.equal(t0.annotations[0].note, 'Opening line note.');

      // Batch fetch
      const batchRes = await fetch(`${base}/api/texts?ids=${encodeURIComponent(ch0Id)},${encodeURIComponent(ch1Id)}`, auth());
      assert.equal(batchRes.status, 200);
      const batch = await batchRes.json();
      assert.equal(batch.texts.length, 2);
      assert.ok(batch.texts[1].blocks.length > 0);

      // Error handling: 404 for unknown chapter/work, 400 for missing or too many ids
      assert.equal((await fetch(`${base}/api/texts/t-does-not-exist`, auth())).status, 404);
      assert.equal((await fetch(`${base}/api/works/w-does-not-exist/texts`, auth())).status, 404);
      assert.equal((await fetch(`${base}/api/texts`, auth())).status, 400);
      const tooMany = Array.from({ length: 25 }, (_, i) => `t-${i}`).join(',');
      assert.equal((await fetch(`${base}/api/texts?ids=${tooMany}`, auth())).status, 400);
    });

    // 3. Mutations through HTTP immediately appear on subsequent reads (no watcher race)
    await check('API mutations are immediately visible to subsequent reads without waiting for watcher debounce', async () => {
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = (init = {}) => ({ ...init, headers: { ...(init.headers || {}), 'X-Alexandria-Token': srv.token } });
      const cj = await (await fetch(`${base}/api/corpus.json`, auth())).json();
      const wt = await (await fetch(`${base}/api/works/${encodeURIComponent(cj.works[0].id)}/texts`, auth())).json();
      const ch1Id = wt.texts[1].id;

      const postRes = await fetch(`${base}/api/annotations`, auth({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Client': 'win-1' },
        body: JSON.stringify({
          textId: ch1Id,
          block: 1,
          start: 0,
          end: 5,
          quote: 'Every',
          kind: 'note',
          note: 'Immediate consistency check.',
        }),
      }));
      assert.equal(postRes.status, 201);

      const t1 = await (await fetch(`${base}/api/texts/${encodeURIComponent(ch1Id)}`, auth())).json();
      assert.ok(
        t1.annotations.some((a) => a.note === 'Immediate consistency check.'),
        'Newly created annotation not visible immediately on GET /api/texts/:id'
      );
    });

    // 4. Lean corpus.js + client-runtime textIdOf, typeOf, label, loadText, prefetch, dedup, pinning, LRU eviction
    await check('lean corpus.js client runtime resolves virtual block refs, deduplicates loadText, prefetches neighbours, and respects pinning/LRU', async () => {
      srvDev = await startServer({ archiveDir: DEV_ARCHIVE, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srvDev.port}`;
      const devHeaders = { 'X-Alexandria-Token': srvDev.token };

      const fullCode = await (await fetch(`${base}/api/corpus.js`, { headers: devHeaders })).text();
      const leanCode = await (await fetch(`${base}/api/corpus.js?mode=lean`, { headers: devHeaders })).text();
      assert.ok(leanCode.length < fullCode.length * 0.35, `Expected lean corpus.js (${leanCode.length}) to be much smaller than full (${fullCode.length})`);

      const fetchLog = [];
      const trackedFetch = (url, init) => {
        fetchLog.push(String(url));
        return fetch(`${base}${url}`, {
          ...(init || {}),
          headers: { ...((init && init.headers) || {}), ...devHeaders },
        });
      };

      const A = evalCorpus(leanCode, trackedFetch);
      assert.equal(A.meta.textOnDemand, true);
      assert.equal(A.meta.chaptersOnDemand, true);
      assert.equal(A.meta.graphOnDemand, true);
      assert.ok(A.texts.length >= A.works.length && A.texts.length < 50, `Expected only essential chapter records in lean A.texts, got ${A.texts.length}`);
      assert.equal(typeof A.reindex, 'function');

      // Go to chapter name search via GET /api/texts?q=
      const chSearchRes = await (await fetch(`${base}/api/texts?q=${encodeURIComponent('moby loomings')}&limit=10`, { headers: devHeaders })).json();
      assert.ok(Array.isArray(chSearchRes.texts) && chSearchRes.texts.length >= 1, 'Expected GET /api/texts?q= to find Loomings in Moby-Dick');
      assert.equal(chSearchRes.texts[0].workId, 'w-moby-dick');

      // Find Moby-Dick work and load its chapter list on demand via A.loadWorkTexts
      const mdWork = A.works.find((w) => w.id === 'w-moby-dick');
      assert.ok(mdWork && mdWork.chapterCount >= 30, 'Expected chapterCount on lean work');
      assert.equal(A.isWorkTextsLoaded('w-moby-dick'), false);
      const [wtA, wtB] = await Promise.all([A.loadWorkTexts('w-moby-dick'), A.loadWorkTexts('w-moby-dick')]);
      assert.equal(wtA.length, wtB.length);
      assert.equal(A.isWorkTextsLoaded('w-moby-dick'), true);
      assert.ok(mdWork.anchorTexts.length >= 30);

      // Load cached graph on demand via A.loadGraph
      const lazyG = await A.loadGraph();
      assert.ok(lazyG && lazyG.nodes.length > 0 && A.makeGraph().nodes.length === lazyG.nodes.length);

      // mode=graph embeds cached thinned graph + chapter openings/marked blocks so makeGraph/get/label/textOf work synchronously
      const graphCode = await (await fetch(`${base}/api/corpus.js?mode=graph`, { headers: devHeaders })).text();
      const AG = evalCorpus(graphCode, trackedFetch);
      assert.equal(AG.meta.graphOnDemand, false);
      const syncG = AG.makeGraph();
      assert.ok(syncG.nodes.length > 0, 'Expected mode=graph makeGraph() to return nodes synchronously');
      const samplePassage = syncG.nodes.find((n) => n.type === 'passage' && !n.id.includes(':'));
      assert.ok(samplePassage && AG.get(samplePassage.id), 'Expected mode=graph chapter node to resolve via A.get()');
      assert.ok(AG.textOf(samplePassage.id).length > 20, 'Expected mode=graph chapter node to have opening text via A.textOf()');

      const ch5Id = mdWork.anchorTexts[5];
      const ch4Id = mdWork.anchorTexts[4];
      const ch6Id = mdWork.anchorTexts[6];
      const blockRef = `${ch5Id}:1`;
      const fnRef = `${ch5Id}:fn1`;

      // Before loading: synchronous virtual resolution works, textOf returns ''
      assert.equal(A.isTextLoaded(ch5Id), false);
      assert.equal(A.textIdOf(blockRef), ch5Id);
      assert.equal(A.textIdOf(fnRef), ch5Id);
      assert.equal(A.typeOf(blockRef), 'block');
      assert.equal(A.typeOf(fnRef), 'footnote');
      assert.equal(A.provenanceOf(blockRef), 'book');
      assert.ok(A.label(blockRef).includes('¶1'), `Unexpected virtual block label: ${A.label(blockRef)}`);
      assert.ok(A.label(fnRef).includes('note 1'), `Unexpected virtual fn label: ${A.label(fnRef)}`);
      assert.equal(A.textOf(ch5Id), '');
      assert.equal(A.textOf(blockRef), '');

      // Keep reference identity before loadText
      const objBefore = A.get(ch5Id);

      // Concurrent loadText calls share one HTTP request
      const [loadedA, loadedB] = await Promise.all([
        A.loadText(ch5Id, { keep: true, prefetch: true }),
        A.loadText(ch5Id, { prefetch: true }),
      ]);
      assert.equal(loadedA, objBefore, 'A.get(textId) object identity changed after loadText');
      assert.equal(loadedB, objBefore, 'Concurrent loadText returned different object');
      assert.equal(A.isTextLoaded(ch5Id), true);
      assert.ok(A.textOf(ch5Id).length > 0, 'textOf should return full text once loaded');
      assert.ok(A.textOf(blockRef).length > 0, 'textOf(blockId) should return block text once loaded');

      const singleFetches = fetchLog.filter((u) => u === `/api/texts/${encodeURIComponent(ch5Id)}`);
      assert.equal(singleFetches.length, 1, `Expected 1 deduplicated fetch for ${ch5Id}, got ${singleFetches.length}`);

      // Wait for neighbour prefetch to land
      const prefetchDeadline = Date.now() + 15_000;
      while (Date.now() < prefetchDeadline && (!A.isTextLoaded(ch4Id) || !A.isTextLoaded(ch6Id))) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.equal(A.isTextLoaded(ch4Id), true, 'Previous neighbour was not prefetched');
      assert.equal(A.isTextLoaded(ch6Id), true, 'Next neighbour was not prefetched');

      // Load 28 more chapters without prefetch; pinned ch5Id must never be evicted, while older unpinned chapters are evicted
      for (let i = 10; i < 38; i++) {
        await A.loadText(mdWork.anchorTexts[i], { prefetch: false });
      }
      assert.equal(A.isTextLoaded(ch5Id), true, 'Pinned chapter was evicted from LRU cache');
      assert.equal(A.isTextLoaded(ch4Id), false, 'Old unpinned chapter should have been evicted from LRU cache');

      // Pin 25 chapters (>= MAX_CACHED_TEXTS=24), then load a 26th unpinned chapter: it must not be evicted immediately
      for (let i = 0; i < 25; i++) {
        await A.loadText(mdWork.anchorTexts[i], { keep: true, prefetch: false });
      }
      const ch26 = await A.loadText(mdWork.anchorTexts[40], { prefetch: false });
      assert.ok(ch26.blocks.length > 0, 'Newly loaded chapter was evicted when >= 24 chapters were pinned');
      assert.equal(A.isTextLoaded(mdWork.anchorTexts[40]), true);

      // Scoped in-flight mutation (e.g. open summon) must not walk all books on reads
      const devIdx = getActiveArchiveIndex(DEV_ARCHIVE);
      beginArchiveMutation(DEV_ARCHIVE, ['summons']);
      try {
        const sDuring = await devIdx.sync();
        assert.ok(sDuring.filesScanned < 20, `Scoped summon mutation scanned ${sDuring.filesScanned} files (should not scan books)`);
      } finally {
        await endArchiveMutation(DEV_ARCHIVE, ['summons']);
      }

      // Plain English rejection on missing chapter
      let errMsg = '';
      try {
        await A.loadText('t-missing-9999');
      } catch (e) {
        errMsg = e.message;
      }
      assert.equal(errMsg, 'Chapter not found.');
    });

    // 5. Offline manuscript edit while server is stopped is immediately visible on warm restart
    await check('offline manuscript edits made while server is stopped appear immediately on warm restart', async () => {
      const msPath = path.join(tmpArchive, 'manuscripts', 'ms-no-target', '01-draft.md');
      await fs.writeFile(msPath, 'Original paragraph written before shutdown.\n');
      const msMetaPath = path.join(tmpArchive, 'manuscripts', 'ms-no-target', 'manuscript.json');
      await fs.writeFile(msMetaPath, JSON.stringify({
        id: 'ms-no-target',
        title: 'No Target Draft',
        kind: 'novel',
        chapters: [{ n: 1, file: '01-draft.md', title: 'Draft' }],
      }));

      // Restart once so cache records the original paragraph
      await srv.close();
      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      const before = await (await fetch(`http://127.0.0.1:${srv.port}/api/corpus.json`, {
        headers: { 'X-Alexandria-Token': srv.token },
      })).json();
      assert.ok(before.manuscripts[0].chapters[0].rawText.includes('Original paragraph'));

      // Shut down, edit manuscript offline on disk, then warm-restart and read IMMEDIATELY
      await srv.close();
      await fs.writeFile(msPath, 'Original paragraph written before shutdown.\n\nSecond paragraph added while app was closed.\n');
      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      const after = await (await fetch(`http://127.0.0.1:${srv.port}/api/corpus.json`, {
        headers: { 'X-Alexandria-Token': srv.token },
      })).json();
      assert.ok(
        after.manuscripts[0].chapters[0].rawText.includes('Second paragraph added while app was closed.'),
        'Offline manuscript edit was not immediately visible after warm restart'
      );

      // Book meta.json edits via PATCH /api/works/:id survive immediate restart
      const firstWorkId = after.works[0].id;
      const patchRes = await fetch(`http://127.0.0.1:${srv.port}/api/works/${encodeURIComponent(firstWorkId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
        body: JSON.stringify({ short: 'Sample Short' }),
      });
      assert.equal(patchRes.status, 200);
      await srv.close();
      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      const afterPatch = await (await fetch(`http://127.0.0.1:${srv.port}/api/corpus.json`, {
        headers: { 'X-Alexandria-Token': srv.token },
      })).json();
      assert.equal(afterPatch.works.find((w) => w.id === firstWorkId)?.short, 'Sample Short');

      // Offline edit to books/<id>/meta.json while server is stopped appears immediately on warm start
      const metaPath = path.join(tmpArchive, 'books', firstWorkId, 'meta.json');
      await srv.close();
      const rawMeta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
      rawMeta.short = 'Offline Edited Short';
      await fs.writeFile(metaPath, JSON.stringify(rawMeta, null, 2) + '\n', 'utf8');
      srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
      const afterOfflineMeta = await (await fetch(`http://127.0.0.1:${srv.port}/api/corpus.json`, {
        headers: { 'X-Alexandria-Token': srv.token },
      })).json();
      assert.equal(afterOfflineMeta.works.find((w) => w.id === firstWorkId)?.short, 'Offline Edited Short');
    });

    // 5b. Pinning 24+ chapters does not evict a newly loaded chapter during neighbour prefetch,
    // and server.close() does not wait for a held-open /api/arrange request.
    await check('24+ pinned chapters keep newly loaded chapter, and close() does not hang on open /api/arrange', async () => {
      const runtimeSrc = await fs.readFile(path.join(APP_DIR, 'server', 'client-runtime.js'), 'utf8');
      const fakeTexts = Array.from({ length: 30 }, (_, i) => ({
        id: `t-pin-${i + 1}`,
        workId: 'w-pin',
        title: `Ch ${i + 1}`,
        short: `Ch ${i + 1}`,
        blockCount: 1,
        blocks: [],
        footnotes: [],
        _blocksLoaded: false,
      }));
      const sandbox = {
        window: {},
        fetch: async (url) => {
          const u = String(url);
          if (u.startsWith('/api/texts?ids=')) {
            const ids = decodeURIComponent(u.slice('/api/texts?ids='.length)).split(',');
            return {
              ok: true,
              status: 200,
              json: async () => ({
                texts: ids.map((tid) => ({
                  id: tid,
                  blocks: [{ id: `${tid}:1`, n: 1, type: 'p', kind: 'p', text: `Body ${tid}` }],
                  footnotes: [],
                })),
              }),
            };
          }
          const tid = decodeURIComponent(u.slice('/api/texts/'.length));
          const num = Number(tid.replace('t-pin-', ''));
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: tid,
              prevId: num > 1 ? `t-pin-${num - 1}` : null,
              nextId: num < 30 ? `t-pin-${num + 1}` : null,
              blocks: [{ id: `${tid}:1`, n: 1, type: 'p', kind: 'p', text: `Body ${tid}` }],
              footnotes: [],
            }),
          };
        },
        console,
      };
      sandbox.window = sandbox;
      sandbox.A = {
        meta: { chaptersOnDemand: false, correspondents: [], owner: { id: 'p-you' } },
        motifs: [],
        works: [{ id: 'w-pin', title: 'Pin Test', short: 'Pin', passages: [], anchorTexts: fakeTexts.map((t) => t.id) }],
        texts: fakeTexts,
        manuscripts: [],
        memories: [],
        annotations: [],
        agents: [],
        summons: [],
        discoveries: [],
      };
      vm.runInNewContext(runtimeSrc, sandbox);
      const A = sandbox.A;
      for (let i = 1; i <= 25; i++) {
        await A.loadText(`t-pin-${i}`, { keep: true, prefetch: false });
      }
      const ch28 = await A.loadText('t-pin-28', { prefetch: true });
      // Allow neighbour prefetch microtasks to settle
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(A.isTextLoaded('t-pin-28'), true, 'Newly loaded chapter must not be evicted when 25 chapters are pinned');
      assert.ok(ch28.blocks.length === 1 && ch28.blocks[0].text === 'Body t-pin-28');

      // Open a slow /api/arrange POST whose body stays open, then close the server promptly
      const slowReq = http.request({
        host: '127.0.0.1',
        port: srv.port,
        path: '/api/arrange',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      });
      slowReq.on('error', () => {});
      slowReq.write('{"prompt":');
      await new Promise((r) => setTimeout(r, 30));

      const tClose = performance.now();
      let closeTimer;
      try {
        await Promise.race([
          srv.close(),
          new Promise((_, reject) => {
            closeTimer = setTimeout(
              () => reject(new Error('server.close() hung on held-open /api/arrange (timed out after 15000 ms)')),
              15_000
            );
            closeTimer.unref();
          }),
        ]);
      } finally {
        clearTimeout(closeTimer);
        slowReq.destroy();
      }
      const closeMs = performance.now() - tClose;
      srv = null;
      assert.ok(closeMs < 15_000, `server.close() hung on held-open /api/arrange (took ${Math.round(closeMs)} ms)`);
    });

    // 6. Closing servers releases index handles cleanly on Windows
    await check('server close releases SQLite index handles cleanly', async () => {
      if (srv) {
        await srv.close();
        srv = null;
      }
      assert.equal(getActiveArchiveIndex(tmpArchive), null, 'ArchiveIndex remained retained after server.close()');
      await fs.rm(tmpArchive, { recursive: true, force: false });
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    if (srvDev) await srvDev.close().catch(() => {});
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
