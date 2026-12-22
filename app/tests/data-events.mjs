#!/usr/bin/env node
// Server-Sent Events (GET /api/events) live archive change stream test suite.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout, getActiveArchiveIndex, beginArchiveMutation, endArchiveMutation } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { createManuscript } from '../server/writes.mjs';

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
  const controller = new AbortController();
  const events = [];
  const waiters = [];
  let closed = false;

  const notify = () => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      const foundIdx = events.findIndex((e, idx) => idx >= w.fromIdx && w.pred(e));
      if (foundIdx !== -1) {
        waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(events[foundIdx]);
      }
    }
  };

  const readyPromise = (async () => {
    const res = await fetch(url, {
      headers: { Accept: 'text/event-stream', ...headers },
      signal: controller.signal,
    });
    assert.equal(res.status, 200, `Expected 200 from ${url}, got ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    assert.ok(ct.includes('text/event-stream'), `Expected text/event-stream, got ${ct}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split(/\r?\n\r?\n/);
          buf = frames.pop() || '';
          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(':')) continue;
            let event = 'message';
            let id = null;
            const dataLines = [];
            for (const line of frame.split(/\r?\n/)) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('id:')) id = line.slice(3).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            const rawData = dataLines.join('\n');
            let data = rawData;
            try { data = JSON.parse(rawData); } catch {}
            events.push({ event, id, data });
            notify();
          }
        }
      } catch {
        // aborted or server closed
      } finally {
        closed = true;
      }
    })();
  })();

  const waitFor = (pred, timeoutMs = 15_000, fromIdx = 0) => {
    const existing = events.find((e, idx) => idx >= fromIdx && pred(e));
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.resolve === resolve);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(new Error(`Timed out after ${timeoutMs} ms waiting for SSE event (saw ${events.length} events)`));
      }, timeoutMs);
      waiters.push({ pred, resolve, timer, fromIdx });
    });
  };

  return {
    ready: readyPromise,
    events,
    waitFor,
    isClosed: () => closed,
    close: () => controller.abort(),
  };
}

async function run() {
  const tmpArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-events-'));
  let srv = null;
  let sse1 = null;
  let sse2 = null;

  try {
    await ensureArchiveLayout(tmpArchive);
    const bookDir = path.join(tmpArchive, 'books', 'w-sea');
    await atomicWriteJson(path.join(bookDir, 'meta.json'), {
      id: 'w-sea',
      title: 'Sea Ledger',
      short: 'Sea Ledger',
      author: 'A. Mariner',
      year: 1851,
    });
    await atomicWriteJson(path.join(bookDir, 'text', '001.json'), {
      id: 't-sea-1',
      n: 1,
      title: 'First Watch',
      blocks: [{ id: 't-sea-1:1', n: 1, text: 'The harbour bell rang twice before dawn.' }],
    });
    const ms = await createManuscript(tmpArchive, { title: 'Harbour Draft', kind: 'novel' });

    srv = await startServer({ archiveDir: tmpArchive, port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${srv.port}`;
    const authHeaders = { 'X-Alexandria-Token': srv.token };
    const rawFetch = globalThis.fetch;
    const fetch = (url, init = {}) => {
      const headers = new Headers(init.headers || {});
      if (srv.token && !headers.has('X-Alexandria-Token')) headers.set('X-Alexandria-Token', srv.token);
      return rawFetch(url, { ...init, headers });
    };

    // 1. Initial connection emits ready event
    await check('GET /api/events sends initial ready event with seq, revision, and watching=true', async () => {
      sse1 = openSse(`${base}/api/events`, authHeaders);
      await sse1.ready;
      const ready = await sse1.waitFor((e) => e.event === 'ready');
      assert.equal(typeof ready.data.seq, 'number');
      assert.equal(typeof ready.data.revision, 'number');
      assert.equal(ready.data.watching, true);
    });

    // 2. HTTP mutations emit granular change events and echo X-Alexandria-Client
    await check('HTTP writes emit granular change events and echo X-Alexandria-Client as clientId', async () => {
      const startIdx = sse1.events.length;
      const res = await fetch(`${base}/api/annotations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alexandria-Client': 'win-reader-42',
        },
        body: JSON.stringify({
          textId: 't-sea-1',
          block: 1,
          start: 0,
          end: 16,
          quote: 'The harbour bell',
          kind: 'note',
          note: 'Notice the bell motif.',
        }),
      });
      assert.equal(res.status, 201);

      const ev = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'annotation'),
        15_000,
        startIdx
      );
      assert.equal(ev.data.clientId, 'win-reader-42');
      assert.ok(ev.data.seq > 0);
      assert.ok(ev.data.changes.some((c) => c.kind === 'annotation' && c.workId === 'w-sea' && c.textId === 't-sea-1'));

      // Manuscript save also echoes clientId
      const msIdx = sse1.events.length;
      const msRes = await fetch(`${base}/api/manuscripts/${encodeURIComponent(ms.manuscript.id)}/chapters/1`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Alexandria-Client': 'win-studio-7',
        },
        body: JSON.stringify({ title: 'Opening', text: 'Salt on the timber.' }),
      });
      assert.equal(msRes.status, 200);
      const msEv = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'manuscript'),
        15_000,
        msIdx
      );
      assert.equal(msEv.data.clientId, 'win-studio-7');
    });

    // 3. External hand-edits on disk emit change events without clientId
    await check('external file edits on disk trigger watcher change events with no clientId', async () => {
      const startIdx = sse1.events.length;
      await atomicWriteFile(
        path.join(tmpArchive, 'memory', 'notes', 'Research', 'Signals.md'),
        '# Harbour Signals\n\nTwo bells before dawn.\n'
      );

      const ev = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'note-doc'),
        15_000,
        startIdx
      );
      assert.equal(ev.data.clientId, undefined, 'External disk edit must not carry a clientId');
      assert.ok(ev.data.changes.some((c) => c.kind === 'note-doc' && c.id === 'note:Research/Signals.md' && c.relPath === 'Research/Signals.md'));
    });

    // 3b. Hand edit followed immediately by a client save keeps them separate (hand edit has no clientId)
    await check('hand edit followed immediately by a client save emits hand edit without clientId and client save with clientId', async () => {
      const startIdx = sse1.events.length;
      await atomicWriteFile(
        path.join(tmpArchive, 'memory', 'notes', 'Research', 'HandEdit.md'),
        '# Hand Edited Note\n\nEdited on disk right before an HTTP save.\n'
      );
      const saveRes = await fetch(`${base}/api/manuscripts/${encodeURIComponent(ms.manuscript.id)}/chapters/1`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Alexandria-Client': 'win-studio-99',
        },
        body: JSON.stringify({ title: 'Opening', text: 'Updated right after hand edit.' }),
      });
      assert.equal(saveRes.status, 200);

      const msEv = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'manuscript'),
        15_000,
        startIdx
      );
      assert.equal(msEv.data.clientId, 'win-studio-99');
      assert.ok(
        !msEv.data.changes.some((c) => c.kind === 'note-doc'),
        'Hand-edited note must not be bundled into the client-tagged manuscript event'
      );

      const handEv = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.id === 'note:Research/HandEdit.md'),
        15_000,
        startIdx
      );
      assert.equal(handEv.data.clientId, undefined, 'Hand-edited note must never be tagged with a clientId');
    });

    // 3c. Work PATCH, DELETE (trash), and restore all carry clientId and do not duplicate
    await check('PATCH, DELETE, and restore work endpoints carry clientId without duplicate events', async () => {
      const patchIdx = sse1.events.length;
      const pRes = await fetch(`${base}/api/works/w-sea`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Client': 'win-lib-1' },
        body: JSON.stringify({ short: 'Sea Log' }),
      });
      assert.equal(pRes.status, 200);
      const pEv = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'work' && c.id === 'w-sea'),
        15_000,
        patchIdx
      );
      assert.equal(pEv.data.clientId, 'win-lib-1');

      const delIdx = sse1.events.length;
      const dRes = await fetch(`${base}/api/works/w-sea`, {
        method: 'DELETE',
        headers: { 'X-Alexandria-Client': 'win-lib-2' },
      });
      assert.equal(dRes.status, 200);
      const dJson = await dRes.json();
      const dEv = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'work' && c.action === 'removed'),
        15_000,
        delIdx
      );
      assert.equal(dEv.data.clientId, 'win-lib-2');

      const resIdx = sse1.events.length;
      const rRes = await fetch(`${base}/api/trash/${encodeURIComponent(dJson.id)}/restore`, {
        method: 'POST',
        headers: { 'X-Alexandria-Client': 'win-lib-3' },
      });
      assert.equal(rRes.status, 200);
      const rEv = await sse1.waitFor(
        (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'work' && c.id === 'w-sea'),
        15_000,
        resIdx
      );
      assert.equal(rEv.data.clientId, 'win-lib-3');

      // Verify PATCH emitted only once (no duplicate event for w-sea before DELETE)
      const patchEvents = sse1.events
        .slice(patchIdx, delIdx)
        .filter((e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'work' && c.id === 'w-sea'));
      assert.equal(patchEvents.length, 1, `Expected 1 work change event on PATCH, got ${patchEvents.length}`);
    });

    // 3d. Long-running scoped mutation (e.g. /api/summon) must not silence unrelated SSE events
    await check('unrelated disk edits still stream on /api/events while a long-running summon mutation is open', async () => {
      const startIdx = sse1.events.length;
      beginArchiveMutation(tmpArchive, ['summons'], { clientId: 'win-summon-open' });
      try {
        await atomicWriteFile(
          path.join(tmpArchive, 'memory', 'notes', 'Research', 'DuringSummon.md'),
          '# Written during open summon\n\nMust stream without waiting for summon to finish.\n'
        );
        const ev = await sse1.waitFor(
          (e) => e.event === 'change' && e.data.changes.some((c) => c.id === 'note:Research/DuringSummon.md'),
          15_000,
          startIdx
        );
        assert.equal(ev.data.clientId, undefined, 'Unrelated disk edit during open summon must not carry summon clientId');
      } finally {
        await endArchiveMutation(tmpArchive, ['summons'], { clientId: 'win-summon-open' });
      }
    });

    // 4. Last-Event-ID replays missed events across reconnects
    await check('Last-Event-ID replays missed change events when a client reconnects', async () => {
      const lastSeq = sse1.events.filter((e) => e.event === 'change').at(-1).data.seq;
      sse1.close();
      sse1 = null;

      // Mutate while no SSE clients are connected
      const memRes = await fetch(`${base}/api/memory`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alexandria-Client': 'win-mem-9',
        },
        body: JSON.stringify({ date: '2026-12-21', title: 'Dockside', body: 'Fog lifted at noon.' }),
      });
      assert.equal(memRes.status, 201);

      sse2 = openSse(`${base}/api/events`, { ...authHeaders, 'Last-Event-ID': String(lastSeq) });
      await sse2.ready;
      const replayed = await sse2.waitFor(
        (e) => e.event === 'change' && e.data.seq > lastSeq && e.data.changes.some((c) => c.kind === 'memory'),
        15_000
      );
      assert.equal(replayed.data.clientId, 'win-mem-9');

      // Stale future Last-Event-ID emits sequence-reset
      const sseReset = openSse(`${base}/api/events`, { ...authHeaders, 'Last-Event-ID': '999999' });
      try {
        await sseReset.ready;
        const resetEv = await sseReset.waitFor((e) => e.event === 'reset', 15_000);
        assert.equal(resetEv.data.reason, 'sequence-reset');
      } finally {
        sseReset.close();
      }

      // Epoch-qualified Last-Event-ID from a previous server run always emits server-restart reset
      const oldEpochId = `deadbeef0001:${Math.max(1, lastSeq - 1)}`;
      const sseEpochReset = openSse(`${base}/api/events`, { ...authHeaders, 'Last-Event-ID': oldEpochId });
      try {
        await sseEpochReset.ready;
        const resetEv = await sseEpochReset.waitFor((e) => e.event === 'reset', 15_000);
        assert.equal(resetEv.data.reason, 'server-restart');
        assert.equal(typeof resetEv.data.epoch, 'string');
        assert.ok(resetEv.data.epoch.length >= 8);
      } finally {
        sseEpochReset.close();
      }
    });

    // 5. Server close terminates active SSE connections cleanly without hanging
    await check('server.close() closes active SSE streams cleanly and releases index handles', async () => {
      const t0 = performance.now();
      let closeTimer;
      try {
        await Promise.race([
          srv.close(),
          new Promise((_, reject) => {
            closeTimer = setTimeout(
              () => reject(new Error('server.close() hung on active SSE stream (timed out after 15000 ms)')),
              15_000
            );
            closeTimer.unref();
          }),
        ]);
      } finally {
        clearTimeout(closeTimer);
      }
      const elapsed = performance.now() - t0;
      srv = null;
      assert.ok(elapsed < 15_000, `Expected shutdown without hanging on active SSE stream, took ${Math.round(elapsed)} ms`);
      assert.equal(getActiveArchiveIndex(tmpArchive), null, 'ArchiveIndex remained retained after close');
      await fs.rm(tmpArchive, { recursive: true, force: false });
    });
  } finally {
    if (sse1) sse1.close();
    if (sse2) sse2.close();
    if (srv) await srv.close().catch(() => {});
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
