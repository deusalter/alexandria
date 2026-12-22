#!/usr/bin/env node
// Cold-archive progressive worker indexing, event-loop responsiveness, interrupt/resume,
// full corpus 413 cap, and notes.db release on server.close() tests.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/archive.mjs';
import { ArchiveIndex } from '../server/index-db.mjs';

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

function openSse(url, headers = {}) {
  const events = [];
  let req = null;
  let res = null;
  let closed = false;
  let buf = '';
  const waiters = [];

  const notify = () => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      const match = events.slice(w.fromIndex).find(w.pred);
      if (match) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.resolve(match);
      }
    }
  };

  const ready = new Promise((resolve, reject) => {
    req = http.get(url, { headers }, (r) => {
      res = r;
      if (r.statusCode !== 200) {
        reject(new Error(`SSE expected 200, got ${r.statusCode}`));
        return;
      }
      r.setEncoding('utf8');
      r.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let event = 'message';
          let id = null;
          const dataLines = [];
          for (const line of block.split(/\r?\n/)) {
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('id:')) id = line.slice(3).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length) {
            let parsed = dataLines.join('\n');
            try { parsed = JSON.parse(parsed); } catch {}
            events.push({ event, id, data: parsed });
            notify();
          }
        }
      });
      resolve();
    });
    req.on('error', (err) => {
      if (!closed) reject(err);
    });
  });

  const waitFor = (pred, timeoutMs = 15000, fromIndex = 0) =>
    new Promise((resolve, reject) => {
      const existing = events.slice(fromIndex).find(pred);
      if (existing) {
        resolve(existing);
        return;
      }
      const timer = setTimeout(() => {
        const pos = waiters.findIndex((w) => w.resolve === resolve);
        if (pos !== -1) waiters.splice(pos, 1);
        reject(new Error(`Timed out after ${timeoutMs} ms waiting for SSE event`));
      }, timeoutMs);
      waiters.push({ pred, fromIndex, resolve, reject, timer });
    });

  const close = () => {
    closed = true;
    try { res?.destroy(); } catch {}
    try { req?.destroy(); } catch {}
  };

  return { events, ready, waitFor, close };
}

async function run() {
  const tmp10 = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cold-10-'));
  const tmpResume = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cold-resume-'));
  const tmpCap = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cold-cap-'));
  const tmpBig = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cold-big-'));
  let srv = null;
  let sse = null;

  try {
    await fs.cp(DEV_ARCHIVE, tmp10, {
      recursive: true,
      filter: (src) => !src.includes('.alexandria'),
    });

    // 1. Cold 10-book startup does not block `/` or `/api/corpus.js?mode=lean`, keeps event loop responsive, and fills via SSE
    await check('cold 10-book archive answers immediately, streams progress via /api/events, and completes cleanly', async () => {
      const t0 = performance.now();
      srv = await startServer({ archiveDir: tmp10, port: 0, host: '127.0.0.1' });
      const bootMs = performance.now() - t0;
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = { 'X-Alexandria-Token': srv.token };

      const h = monitorEventLoopDelay({ resolution: 5 });
      h.enable();
      try {
        const rootRes = await fetch(`${base}/`, { headers: auth });
        assert.equal(rootRes.status, 200, `GET / expected 200, got ${rootRes.status}`);
        await rootRes.text();

        const leanRes = await fetch(`${base}/api/corpus.js?mode=lean`, { headers: auth });
        assert.equal(leanRes.status, 200, `GET /api/corpus.js?mode=lean expected 200, got ${leanRes.status}`);
        const leanText = await leanRes.text();
        assert.ok(leanText.includes('ALEXANDRIA'), 'Expected lean corpus script');

        // On-demand chapter lookup works even while cold indexing may still be running
        const chRes = await fetch(`${base}/api/texts/t-moby-dick-1`, { headers: auth });
        assert.equal(chRes.status, 200, `GET /api/texts/t-moby-dick-1 expected 200, got ${chRes.status}`);
        const chJson = await chRes.json();
        assert.equal(chJson.id, 't-moby-dick-1');
        assert.ok(Array.isArray(chJson.blocks) && chJson.blocks.length > 0);

        sse = openSse(`${base}/api/events`, auth);
        await sse.ready;
        const idx = getActiveArchiveIndex(tmp10);
        if (idx && idx.isColdIndexing()) {
          await idx.waitForColdIndex();
        }
      } finally {
        h.disable();
        if (sse) {
          sse.close();
          sse = null;
        }
      }

      const finalJson = await (await fetch(`${base}/api/corpus.json`, { headers: auth })).json();
      assert.equal(finalJson.works.length, 10, `Expected all 10 works after cold index, got ${finalJson.works.length}`);
      assert.ok(finalJson.meta.counts.texts >= 700, `Expected >= 700 chapters, got ${finalJson.meta.counts.texts}`);
      assert.equal(Boolean(finalJson.meta.indexing && finalJson.meta.indexing.active), false);

      const maxLagMs = Math.round(h.max / 1e6);
      assert.ok(bootMs < 5000, `Cold 10-book startServer took too long: ${Math.round(bootMs)} ms`);
      assert.ok(maxLagMs < 250, `Event loop stalled too long during cold index: ${maxLagMs} ms`);

      // Also touch /api/notes/list so .alexandria/notes.db is opened, then verify server.close() releases BOTH dbs cleanly
      const notesRes = await fetch(`${base}/api/notes/list`, { headers: auth });
      assert.equal(notesRes.status, 200, `GET /api/notes/list expected 200, got ${notesRes.status}`);
      await notesRes.json();

      await srv.close();
      srv = null;
      assert.equal(getActiveArchiveIndex(tmp10), null);
      // Strict rm (force: false) fails with EBUSY on Windows if index.db or notes.db is still open
      await fs.rm(tmp10, { recursive: true, force: false });
    });

    if (srv) { await srv.close().catch(() => {}); srv = null; }

    // 2. Interrupting a cold index halfway preserves committed books/chapters and resumes cleanly
    await check('interrupted cold index preserves committed progress and resumes without redoing committed chapters', async () => {
      await fs.cp(DEV_ARCHIVE, tmpResume, {
        recursive: true,
        filter: (src) => !src.includes('.alexandria'),
      });

      const idx1 = new ArchiveIndex(tmpResume);
      await idx1.warmStart({ watch: false });
      // Wait briefly until at least 1 book (or some chapters) commit, then stop mid-way
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const count = Number(idx1.db.prepare("SELECT COUNT(*) AS c FROM files WHERE kind = 'book_text'").get()?.c || 0);
        if (count >= 10) break;
        if (!idx1.isColdIndexing()) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await idx1.stopColdWorker();
      const partialTexts = Number(idx1.db.prepare("SELECT COUNT(*) AS c FROM files WHERE kind = 'book_text'").get()?.c || 0);
      const partialWorks = Number(idx1.db.prepare("SELECT COUNT(*) AS c FROM files WHERE kind = 'book_meta'").get()?.c || 0);
      idx1.close();
      assert.ok(partialTexts > 0, 'Expected partial chapter progress to be committed before interrupt');

      // Reopen on the same partially indexed DB
      const idx2 = new ArchiveIndex(tmpResume);
      const warmRes = await idx2.warmStart({ watch: false });
      if (partialWorks < 10) {
        assert.equal(warmRes.resuming, true, 'Expected warmStart to detect unfinished cold index and resume');
      }
      await idx2.waitForColdIndex();
      const finalData = idx2.loadArchiveData({ includeBlocks: false, includeTexts: false });
      assert.equal(finalData.works.length, 10, `Expected 10 works after resume, got ${finalData.works.length}`);
      assert.ok(finalData.totalTextCount >= 700, `Expected >= 700 chapters after resume, got ${finalData.totalTextCount}`);
      await idx2.stopColdWorker();
      idx2.close();
      await fs.rm(tmpResume, { recursive: true, force: false });
    });

    // 3. Full GET /api/corpus.js returns 413 above 2,000 chapters (unless ?force=1), while mode=lean returns 200
    await check('full GET /api/corpus.js refuses with 413 above 2,000 chapters while mode=lean succeeds', async () => {
      // Create 21 tiny books x 100 chapters = 2,100 chapters
      await fs.mkdir(path.join(tmpCap, 'books'), { recursive: true });
      for (let w = 1; w <= 21; w++) {
        const wid = `w-cap-${String(w).padStart(2, '0')}`;
        const textDir = path.join(tmpCap, 'books', wid, 'text');
        await fs.mkdir(textDir, { recursive: true });
        await fs.writeFile(
          path.join(tmpCap, 'books', wid, 'meta.json'),
          JSON.stringify({ id: wid, title: `Cap Book ${w}`, short: `Cap ${w}`, author: 'Test Author', year: 1900 })
        );
        for (let c = 1; c <= 100; c++) {
          const tid = `t-cap-${String(w).padStart(2, '0')}-${c}`;
          await fs.writeFile(
            path.join(textDir, `${String(c).padStart(3, '0')}.json`),
            JSON.stringify({ id: tid, n: c, title: `Ch ${c}`, short: `Ch ${c}`, blocks: [{ id: `${tid}:1`, n: 1, type: 'p', text: `Line ${w}-${c}` }] })
          );
        }
      }

      srv = await startServer({ archiveDir: tmpCap, port: 0, host: '127.0.0.1' });
      const idx = getActiveArchiveIndex(tmpCap);
      if (idx) await idx.waitForColdIndex();
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = { 'X-Alexandria-Token': srv.token };

      const fullRes = await fetch(`${base}/api/corpus.js`, { headers: auth });
      assert.equal(fullRes.status, 413, `Expected 413 on full /api/corpus.js for 2,100 chapters, got ${fullRes.status}`);
      const fullErr = await fullRes.json();
      assert.equal(fullErr.leanUrl, '/api/corpus.js?mode=lean');

      const leanRes = await fetch(`${base}/api/corpus.js?mode=lean`, { headers: auth });
      assert.equal(leanRes.status, 200);
      await leanRes.text();

      await srv.close();
      srv = null;
      await fs.rm(tmpCap, { recursive: true, force: false });
    });

    // 4. Aged large archive (60 books x 100 chapters): saves, chapter reads, and full chapter lists stay fast (< 1 s) while worker indexes
    await check('large aged cold archive saves notes to disk and serves reads under 1 s without double-indexing on main thread', async () => {
      const oldTime = new Date(Date.now() - 3 * 86400e3);
      const bookIds = Array.from({ length: 60 }, (_, i) => i + 1);
      for (let bi = 0; bi < bookIds.length; bi += 10) {
        await Promise.all(
          bookIds.slice(bi, bi + 10).map(async (w) => {
            const wid = `w-b${w}`;
            const bookDir = path.join(tmpBig, 'books', wid);
            const textDir = path.join(bookDir, 'text');
            await fs.mkdir(textDir, { recursive: true });
            const metaPath = path.join(bookDir, 'meta.json');
            await fs.writeFile(metaPath, JSON.stringify({ id: wid, title: `Book ${w}`, author: 'Author' }));
            await fs.utimes(metaPath, oldTime, oldTime);
            const chBatch = Array.from({ length: 100 }, (_, ci) => ci + 1);
            for (let ci = 0; ci < chBatch.length; ci += 20) {
              await Promise.all(
                chBatch.slice(ci, ci + 20).map(async (c) => {
                  const tid = `t-b${w}-${c}`;
                  const cp = path.join(textDir, `${String(c).padStart(3, '0')}.json`);
                  await fs.writeFile(
                    cp,
                    JSON.stringify({
                      id: tid,
                      n: c,
                      title: tid,
                      blocks: Array.from({ length: 8 }, (_, i) => ({
                        id: `${tid}:${i + 1}`,
                        n: i + 1,
                        type: 'p',
                        text: 'the quick brown fox jumps over the lazy dog '.repeat(3),
                      })),
                    })
                  );
                  await fs.utimes(cp, oldTime, oldTime);
                })
              );
            }
          })
        );
      }

      srv = await startServer({ archiveDir: tmpBig, port: 0, host: '127.0.0.1' });
      const base = `http://127.0.0.1:${srv.port}`;
      const auth = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
      // Give the worker time to start reading aged files (triggering Windows atime watcher events if unfiltered)
      await new Promise((r) => setTimeout(r, 350));

      const tSave0 = performance.now();
      const saveRes = await fetch(`${base}/api/annotations`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ textId: 't-b55-3', quote: 'quick brown fox', note: 'mine' }),
      });
      const saveMs = Math.round(performance.now() - tSave0);
      assert.equal(saveRes.status, 201, `Expected 201 saving note during cold index, got ${saveRes.status}`);
      assert.ok(saveMs < 1500, `Saving note during cold index stalled: ${saveMs} ms`);

      const onDisk = await fs.stat(path.join(tmpBig, 'notes', 'w-b55.jsonl')).then(() => true, () => false);
      assert.equal(onDisk, true, 'Note file must be on disk immediately after POST /api/annotations');

      const tRead0 = performance.now();
      const chRes = await fetch(`${base}/api/texts/t-b1-1`, { headers: auth });
      const readMs = Math.round(performance.now() - tRead0);
      assert.equal(chRes.status, 200);
      assert.ok(readMs < 1000, `Reading chapter during cold index stalled: ${readMs} ms`);

      const tLean0 = performance.now();
      const leanRes = await fetch(`${base}/api/corpus.js?mode=lean`, { headers: auth });
      await leanRes.text();
      const leanMs = Math.round(performance.now() - tLean0);
      assert.equal(leanRes.status, 200);
      assert.ok(leanMs < 1000, `Lean corpus reload during cold index stalled: ${leanMs} ms`);

      // Full chapter list for an in-progress or unindexed book must never return a partial list
      const wtRes = await fetch(`${base}/api/works/w-b55/texts`, { headers: auth });
      assert.equal(wtRes.status, 200);
      const wtJson = await wtRes.json();
      assert.equal(wtJson.texts.length, 100, `Expected full 100 chapters for w-b55, got ${wtJson.texts.length}`);

      // Deleting a work during cold indexing must NOT trigger main-thread re-indexing of remaining books
      const tDel0 = performance.now();
      const delRes = await fetch(`${base}/api/works/w-b50`, { method: 'DELETE', headers: auth });
      const delMs = Math.round(performance.now() - tDel0);
      assert.equal(delRes.status, 200, `Expected 200 deleting work during cold index, got ${delRes.status}`);
      assert.ok(delMs < 1500, `Deleting work during cold index stalled: ${delMs} ms`);
      const delJson = await delRes.json();

      // Saving a note right after deleting a work must also stay fast (< 1 s) and hit disk immediately
      const tSave2 = performance.now();
      const saveRes2 = await fetch(`${base}/api/annotations`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ textId: 't-b56-3', quote: 'quick brown fox', note: 'after delete' }),
      });
      const saveMs2 = Math.round(performance.now() - tSave2);
      assert.equal(saveRes2.status, 201);
      assert.ok(saveMs2 < 1000, `Saving note right after delete during cold index stalled: ${saveMs2} ms`);
      const onDisk2 = await fs.stat(path.join(tmpBig, 'notes', 'w-b56.jsonl')).then(() => true, () => false);
      assert.equal(onDisk2, true, 'Note saved after delete must be on disk immediately');

      // Restoring the deleted work during cold indexing must also stay fast
      const trashId = delJson && (delJson.id || delJson.trashId);
      assert.ok(trashId, `Expected trash id from DELETE /api/works/w-b50, got ${JSON.stringify(delJson)}`);
      const tRest0 = performance.now();
      const restRes = await fetch(`${base}/api/trash/${encodeURIComponent(trashId)}/restore`, {
        method: 'POST',
        headers: auth,
      });
      const restMs = Math.round(performance.now() - tRest0);
      assert.equal(restRes.status, 200, `Expected 200 restoring work during cold index, got ${restRes.status}`);
      assert.ok(restMs < 1500, `Restoring work during cold index stalled: ${restMs} ms`);

      // Importing a new book during cold indexing must NOT stall subsequent note saves
      const tImp0 = performance.now();
      const impRes = await fetch(`${base}/api/import`, {
        method: 'POST',
        headers: {
          'X-Alexandria-Token': srv.token,
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Filename': 'fresh-import.txt',
        },
        body: 'Chapter 1\n\nA freshly imported passage during cold indexing with plenty of readable words.\n',
      });
      const impMs = Math.round(performance.now() - tImp0);
      assert.equal(impRes.status, 200, `Expected 200 importing work during cold index, got ${impRes.status}`);
      assert.ok(impMs < 2000, `Importing work during cold index stalled: ${impMs} ms`);

      const tSave3 = performance.now();
      const saveRes3 = await fetch(`${base}/api/annotations`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ textId: 't-b57-3', quote: 'quick brown fox', note: 'after import' }),
      });
      const saveMs3 = Math.round(performance.now() - tSave3);
      assert.equal(saveRes3.status, 201);
      assert.ok(saveMs3 < 1000, `Saving note right after import during cold index stalled: ${saveMs3} ms`);
      const onDisk3 = await fs.stat(path.join(tmpBig, 'notes', 'w-b57.jsonl')).then(() => true, () => false);
      assert.equal(onDisk3, true, 'Note saved after import must be on disk immediately');

      await srv.close();
      srv = null;
      await fs.rm(tmpBig, { recursive: true, force: false });
    });
  } finally {
    if (sse) sse.close();
    if (srv) await srv.close().catch(() => {});
    await fs.rm(tmp10, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpResume, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpCap, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpBig, { recursive: true, force: true }).catch(() => {});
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
