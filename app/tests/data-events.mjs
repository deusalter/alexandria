#!/usr/bin/env node
// Server-Sent Events (GET /api/events) live archive change stream test suite.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout, getActiveArchiveIndex } from '../server/archive.mjs';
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

  const waitFor = (pred, timeoutMs = 4000, fromIdx = 0) => {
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

    // 1. Initial connection emits ready event
    await check('GET /api/events sends initial ready event with seq, revision, and watching=true', async () => {
      sse1 = openSse(`${base}/api/events`);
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
        4000,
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
        4000,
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
        5000,
        startIdx
      );
      assert.equal(ev.data.clientId, undefined, 'External disk edit must not carry a clientId');
      assert.ok(ev.data.changes.some((c) => c.kind === 'note-doc' && c.id === 'note:Research/Signals.md' && c.relPath === 'Research/Signals.md'));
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

      sse2 = openSse(`${base}/api/events`, { 'Last-Event-ID': String(lastSeq) });
      await sse2.ready;
      const replayed = await sse2.waitFor(
        (e) => e.event === 'change' && e.data.seq > lastSeq && e.data.changes.some((c) => c.kind === 'memory'),
        4000
      );
      assert.equal(replayed.data.clientId, 'win-mem-9');

      // Stale future Last-Event-ID (e.g. after a server restart) emits reset
      const sseReset = openSse(`${base}/api/events`, { 'Last-Event-ID': '999999' });
      try {
        await sseReset.ready;
        const resetEv = await sseReset.waitFor((e) => e.event === 'reset', 4000);
        assert.equal(resetEv.data.reason, 'sequence-reset');
      } finally {
        sseReset.close();
      }
    });

    // 5. Server close terminates active SSE connections cleanly without hanging
    await check('server.close() closes active SSE streams cleanly and releases index handles', async () => {
      const t0 = performance.now();
      await srv.close();
      const elapsed = performance.now() - t0;
      srv = null;
      assert.ok(elapsed < 3000, `Expected fast shutdown with active SSE stream, took ${Math.round(elapsed)} ms`);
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
