#!/usr/bin/env node
// Server-Sent Events (GET /api/events) live archive change stream test suite.
import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout, getActiveArchiveIndex, beginArchiveMutation, endArchiveMutation, flushArchiveWatchChanges, notifyArchiveChanged } from '../server/archive.mjs';
import { flushAndCloseNoteIndex, syncNoteIndex } from '../server/notes/index-db.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { broadcastArchiveChange } from '../server/events.mjs';
import { answerFor } from '../server/writers.mjs';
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
      beginArchiveMutation(tmpArchive, ['summons']);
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

    // 3e. A window skips what bears its own name, so nobody else's change may bear it: the window would never show it.
    const halfSent = async (method, pathname, name, body) => { // the rest of what the window sends is still on its way
      let answered;
      const done = new Promise((resolve, reject) => { answered = { resolve, reject }; });
      const sending = http.request(`${base}${pathname}`, {
        method,
        headers: { ...authHeaders, 'Content-Type': 'application/json', 'Content-Length': body.length, ...(name && { 'X-Alexandria-Client': name }) },
      }, (res) => {
        let text = '';
        res.on('data', (part) => { text += part; });
        res.on('end', () => answered.resolve({ status: res.statusCode, text }));
      });
      sending.on('error', answered.reject);
      const index = getActiveArchiveIndex(tmpArchive);
      const open = () => index._pendingFullMutations + [...index._pendingMutationScopes.values()].reduce((sum, n) => sum + n, 0);
      const before = open();
      sending.write(body.slice(0, 5));
      for (let i = 0; open() === before; i++) {
        assert.ok(i < 500, 'the window should be sending');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return () => { sending.end(body.slice(5)); return done; };
    };
    await check('what others change while a window is saving does not bear the name of that window', async () => {
      const metaPath = path.join(bookDir, 'meta.json');
      const theRest = await halfSent('PUT', '/api/state', 'win-saving', JSON.stringify({ key: 'library.order', value: 'title' }));
      const told = async (from) => (await sse1.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'work' && c.id === 'w-sea'), 15_000, from)).data.clientId;
      let status;
      try {
        const patch = (title, name) => fetch(`${base}/api/works/w-sea`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(name && { 'X-Alexandria-Client': name }) }, body: JSON.stringify({ title }),
        });
        let from = sse1.events.length;
        assert.equal((await patch('Sea Ledger, a Second Book')).status, 200);
        assert.equal(await told(from), undefined, 'changed by a script');
        from = sse1.events.length;
        assert.equal((await patch('Sea Ledger, a Third Book', 'win-other')).status, 200);
        assert.equal(await told(from), 'win-other', 'changed in another window');
        from = sse1.events.length;
        await atomicWriteJson(metaPath, { ...JSON.parse(await fs.readFile(metaPath, 'utf8')), title: 'Sea Ledger, a Fourth Book' });
        await notifyArchiveChanged(tmpArchive, ['books']);
        assert.equal(await told(from), undefined, 'changed by the server itself, as when a book you added has been read');
      } finally {
        ({ status } = await theRest());
      }
      assert.equal(status, 200);
    });

    await check('what no table holds is told of too, with its kind: once for each change, and by the name of the window that wrote it', async () => {
      const files = {
        'privacy/exclusions.json': ['rules', ''], 'discoveries/d-700.json': ['discovery', 'd-700'], 'errands/e-700.json': ['errand', 'e-700'],
        'compositions/c-700.json': ['composition', 'c-700'], 'mornings/2026-05-01.json': ['morning', '2026-05-01'], 'templates/note/Plan.md': ['template', ''],
        'scholar/sources/s-700.json': ['research', ''], 'scholar/projects/p-700/notes/rn-700.md': ['research', ''],
      };
      const of = (rel) => (e) => e.event === 'change' && e.data.changes.some((c) => c.relPath === rel);
      const write = async (rel, words) => { const file = path.join(tmpArchive, ...rel.split('/')); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, words); };
      const start = sse1.events.length;
      await Promise.all(Object.keys(files).map((rel) => write(rel, '{}')));
      for (const [rel, [kind, id]] of Object.entries(files)) {
        const { data } = await sse1.waitFor(of(rel), 10_000, start);
        const said = data.changes.find((c) => c.relPath === rel);
        assert.deepEqual([said.kind, said.id, said.action, data.clientId], [kind, id, 'updated', undefined], rel);
      }
      await fs.rm(path.join(tmpArchive, 'errands', 'e-700.json'));
      await sse1.waitFor((e) => of('errands/e-700.json')(e) && e.data.changes.some((c) => c.kind === 'errand' && c.action === 'removed'), 10_000, start);
      // Written in a window: that one knows.
      const from = sse1.events.length;
      const res = await fetch(`${base}/api/privacy/exclusions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alexandria-Client': 'win-rules' }, body: JSON.stringify({ ref: 'w-sea' }) });
      assert.equal(res.status, 200);
      const { data } = await sse1.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'rules'), 10_000, from);
      assert.equal(data.clientId, 'win-rules');
      await fetch(`${base}/api/privacy/exclusions?ref=w-sea`, { method: 'DELETE' });
    });

    await check('what the app told of itself, as the steps of an errand, is not told again when its file is found', async () => {
      const file = (id) => path.join(tmpArchive, 'errands', `${id}.json`);
      const from = sse1.events.length;
      for (const step of [1, 2]) {
        await fs.writeFile(file('e-710'), JSON.stringify({ step }));
        broadcastArchiveChange(tmpArchive, [{ kind: 'errand', action: 'change', id: 'e-710' }]);
      }
      await flushArchiveWatchChanges(tmpArchive);
      await fs.writeFile(file('e-711'), '{}'); // this one nobody has told of
      const said = (id) => (e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'errand' && c.id === id);
      await sse1.waitFor(said('e-711'), 10_000, from);
      assert.equal(sse1.events.slice(from).filter(said('e-710')).length, 2);
      await fs.writeFile(file('e-710'), '{"step":"by hand"}');
      await sse1.waitFor((e) => said('e-710')(e) && e.data.changes.some((c) => c.relPath === 'errands/e-710.json'), 10_000, from);
    });

    await check('a source or a whole project taken away in a window is told of by its name, and a project that comes back is told of', async () => {
      const call = async (method, url, body) => { const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Alexandria-Client': 'win-away' }, body: body && JSON.stringify(body) }); assert.ok(res.ok, `${method} ${url} answered ${res.status}`); return res.json(); };
      const news = (rel, action, start) => sse1.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'research' && c.relPath === rel && c.action === action), 10_000, start);
      await call('POST', '/api/scholar/sources', { id: 'away', type: 'book', title: 'Away' });
      const { project: { id } } = await call('POST', '/api/scholar/projects', { title: 'Away' });
      let start = sse1.events.length;
      await call('DELETE', '/api/scholar/sources/away');
      assert.equal((await news('scholar/sources/away.json', 'removed', start)).data.clientId, 'win-away');
      const { trashedTo } = await call('DELETE', `/api/scholar/projects/${id}`);
      assert.equal((await news(`scholar/projects/${id}`, 'removed', start)).data.clientId, 'win-away');
      start = sse1.events.length;
      await fs.rename(path.join(tmpArchive, trashedTo), path.join(tmpArchive, 'scholar', 'projects', id));
      await news(`scholar/projects/${id}`, 'updated', start);
    });

    await check('when the watcher missed something, or the whole archive is read, these are told of as well', async () => {
      const index = getActiveArchiveIndex(tmpArchive);
      const kinds = ['rules', 'discovery', 'errand', 'composition', 'morning', 'template', 'research', 'people'];
      let start = sse1.events.length;
      index._watchNeedsFullScan = true;
      await index.sync();
      const { data } = await sse1.waitFor((e) => e.event === 'change' && kinds.every((kind) => e.data.changes.some((c) => c.kind === kind)), 5_000, start);
      assert.equal(data.clientId, undefined);
      await fs.writeFile(path.join(tmpArchive, 'errands', 'e-701.json'), '{}');
      start = sse1.events.length;
      const { changes } = await index.sync({ dirtyPaths: new Set(['books', 'errands/e-701.json']), clientId: null });
      if (!changes.some((c) => c.id === 'e-701')) await sse1.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.id === 'e-701'), 5_000, 0);
    });

    await check('what somebody else writes at the same moment does not bear the name of a window, in whatever folder', async () => {
      const toldOf = async (id, start) => (await sse1.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.id === id), 5_000, start)).data.clientId;
      let start = sse1.events.length;
      const manuscript = (title, name) => halfSent('POST', '/api/manuscripts', name, JSON.stringify({ title }));
      const two = [await manuscript('Made in This Window', 'win-one'), await manuscript('Made by a Script', null)];
      const index = getActiveArchiveIndex(tmpArchive);
      let look;
      index._syncQueue = index._syncQueue.then(() => new Promise((resolve) => { look = resolve; })); // it looks once both have written
      const made = [];
      for (const theRest of two) made.push(JSON.parse((await theRest()).text).manuscript);
      look();
      assert.equal(await toldOf(made[1].id, start), undefined, 'made by a script, found together with what a window made');

      const mark = (id) => nodeFs.appendFileSync(path.join(tmpArchive, 'notes', 'w-sea.jsonl'), `${JSON.stringify({ id, work: 'w-sea', text: 't-sea-1', kind: 'mark', made: '2026-12-22' })}\n`);
      for (const [pathname, name] of [['/api/agent-memory/read', 'win-reading'], ['/api/conversations/nobody/turns', 'win-asking']]) {
        const theRest = await halfSent('POST', pathname, name, '{"agent":"nobody"}');
        start = sse1.events.length;
        mark(`a-${name}`);
        assert.equal(await toldOf(`a-${name}`, start), undefined, 'written by another program while an agent is at work');
        await theRest();
      }
      const wide = await halfSent('POST', '/api/privacy/preview', 'win-anywhere', '{"agent":"nobody"}'); // where it writes is not known
      start = sse1.events.length;
      mark('a-meanwhile');
      await wide();
      assert.equal(await toldOf('a-meanwhile', start), undefined, 'written by another program while a window waited for its answer');

      start = sse1.events.length;
      const metaPath = path.join(bookDir, 'meta.json');
      const titled = async (title) => atomicWriteJson(metaPath, { ...JSON.parse(await fs.readFile(metaPath, 'utf8')), title });
      await answerFor('win-one', () => titled('Sea Ledger, a Fifth Book'), async () => {
        await titled('Sea Ledger, a Sixth Book');
        await notifyArchiveChanged(tmpArchive, ['books']);
      });
      // Looked at between the two, the first is rightly told of as the window's own; what the server wrote after it is not.
      await sse1.waitFor((e) => e.event === 'change' && !e.data.clientId && e.data.changes.some((c) => c.id === 'w-sea'), 5_000, start);
    });

    await check('what no table holds is told of also when it comes while something else is being read, or was missed', async () => {
      const index = getActiveArchiveIndex(tmpArchive), rels = ['scholar/sources/s-702.json', 'templates/Meanwhile.md', 'memory/notes/Meanwhile.canvas', 'memory/notes/Meanwhile.png'];
      const file = (rel) => path.join(tmpArchive, ...rel.split('/')), its = (rel, action) => (e) => e.event === 'change' && e.data.changes.some((c) => c.action === action && (c.kind === 'note-file' ? `memory/notes/${c.relPath}` : c.relPath) === rel);
      const meanwhile = {
        'a window saves while a program that gives no name is writing': async () => { index.beginMutation(null); await flushArchiveWatchChanges(tmpArchive); await index.finishMutation(null); }, // every request that writes flushes first
        'a request that says no files': async () => { index.beginMutation(null); await index.finishMutation(null, { clientId: 'win-one' }); },
        'a request in the same folders': async () => { const where = ['scholar', 'templates', 'memory/notes']; index.beginMutation(where); await index.finishMutation(where, { clientId: 'win-one' }); },
        'the whole archive is read': () => notifyArchiveChanged(tmpArchive, null, { clientId: 'win-one' }),
        'the folder of the books is read': () => { index._watchDirtyPaths.add('books'); return index.sync(); },
      };
      for (const [name, doing] of Object.entries(meanwhile)) for (const action of ['updated', 'removed']) {
        const start = sse1.events.length, own = index._scheduleWatchSync;
        index._scheduleWatchSync = () => {}; // the watcher has heard of it, and has not looked yet
        try {
          for (const rel of rels) if (action === 'removed') await fs.rm(file(rel)); else { await fs.mkdir(path.dirname(file(rel)), { recursive: true }); await fs.writeFile(file(rel), JSON.stringify({ name })); }
          const until = Date.now() + 5_000;
          while (!rels.every((rel) => index._watchDirtyPaths.has(rel)) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
          await doing();
        } finally { index._scheduleWatchSync = own; }
        for (const rel of rels) {
          const { data } = await sse1.waitFor(its(rel, action), 3_000, start).catch(() => assert.fail(`not told of: ${rel} ${action}, ${name}`));
          assert.equal(data.clientId, undefined, `${rel}: ${name}`);
          assert.equal(sse1.events.slice(start).filter(its(rel, action)).length, 1, `${rel} ${action} once: ${name}`);
        }
      }
      const start = sse1.events.length;
      index._watchNeedsFullScan = true;
      await index.sync();
      await sse1.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.kind === 'note-file' && !c.relPath), 5_000, start).catch(() => assert.fail('when some were missed, an open canvas is not told'));
    });

    await check('a second version is told of also when it comes while something else is being read, or was missed', async () => {
      const index = getActiveArchiveIndex(tmpArchive), folder = path.join(tmpArchive, 'memory', 'notes', 'Second');
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, 'Compass.md'), 'North.\n');
      const told = (start) => sse1.waitFor((e) => e.event === 'change' && !e.data.clientId && e.data.changes.some((c) => c.kind === 'sync' && c.action === 'conflict' && c.relPath === 'memory/notes/Second/Compass.md'), 5_000, start);
      const copy = path.join(folder, 'Compass.sync-conflict-20261222-150000-MAC02.md');
      for (const meanwhile of ['a request that says no files', 'a request in the same folder', 'missed']) {
        const own = index._scheduleWatchSync;
        index._scheduleWatchSync = () => {}; // the watcher has heard of it, and has not looked yet
        const start = sse1.events.length;
        try {
          await fs.writeFile(copy, `West, ${meanwhile}.\n`);
          const until = Date.now() + 5_000;
          while (![...index._watchDirtyPaths].some((rel) => rel.includes('sync-conflict')) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
          assert.ok([...index._watchDirtyPaths].some((rel) => rel.includes('sync-conflict')), 'the watcher heard of it');
        } finally {
          index._scheduleWatchSync = own;
        }
        if (meanwhile === 'missed') {
          index._watchDirtyPaths.clear();
          index._watchNeedsFullScan = true;
          index._scheduleWatchSync();
        } else {
          const where = meanwhile.endsWith('folder') ? ['memory/notes'] : null;
          index.beginMutation(where);
          await index.finishMutation(where, { clientId: 'win-one' });
        }
        await told(start).catch(() => assert.fail(`not told of: ${meanwhile}`));
      }
      await fs.rm(copy);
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

    // 4b. External files written into the same folder while live saves are running are never missed
    await check('a file in a folder made since the start is told of again after a save replaced it, and so is a folder made anew', async () => {
      const dir = path.join(tmpArchive, 'memory', 'notes', 'Tides'), file = path.join(dir, 'Ebb.md'), rel = 'Tides/Ebb.md';
      const told = async (doing) => { const from = sse2.events.length; await doing(); await sse2.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.relPath === rel), 15_000, from); };
      const settled = () => new Promise((r) => setTimeout(r, 400)); // whatever is still told of the last one
      nodeFs.mkdirSync(dir); await told(() => nodeFs.writeFileSync(file, 'First.\n'));
      for (const n of [1, 2]) {
        await settled(); await told(() => atomicWriteFile(file, `Replaced ${n}.\n`));
        await settled(); await told(() => nodeFs.writeFileSync(file, `Written into it ${n}.\n`));
      }
      await settled(); nodeFs.rmSync(dir, { recursive: true }); nodeFs.mkdirSync(dir); await told(() => nodeFs.writeFileSync(file, 'Anew.\n'));
      await settled(); await told(() => atomicWriteFile(file, 'Anew, replaced.\n')); await settled(); await told(() => nodeFs.writeFileSync(file, 'Anew, written into.\n'));
    });

    await check('external files written beside live saves are always indexed, and watcher errors recover', async () => {
      const yoursDir = path.join(tmpArchive, 'memory', 'yours');
      await fs.mkdir(yoursDir, { recursive: true });
      const createdMem = await fetch(`${base}/api/memory`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json', 'X-Alexandria-Client': 'tab-watch-race' },
        body: JSON.stringify({ title: 'Live day', date: '2025-04-01', body: 'Initial live text.' }),
      });
      assert.equal(createdMem.status, 201);
      const createdJson = await createdMem.json();
      const liveId = createdJson.entry?.id || createdJson.memory?.id || createdJson.id;
      assert.ok(liveId, 'Expected created memory id');

      // Deterministic race check: simulate a watch notice arriving while finishMutation's own sync is mid-flight.
      // On unfixed master, finishMutation deletes covered _watchDirtyPaths AFTER sync finishes, dropping the notice forever.
      const activeIdx = getActiveArchiveIndex(tmpArchive);
      assert.ok(activeIdx, 'Expected active ArchiveIndex');
      const detExtName = '2025-05-00-mid-sync.md';
      const detExtId = 'h-ext-mid-sync';
      // Pause the live OS watcher during the synthetic mid-sync injection so a late OS event
      // for the injected file cannot mask a dropped `_watchDirtyPaths` entry on unfixed code.
      activeIdx.stopWatching();
      activeIdx.watching = true;
      const origDoSync = activeIdx._doSync.bind(activeIdx);
      let injected = false;
      let resolveInjected;
      const injectedPromise = new Promise((r) => { resolveInjected = r; });
      activeIdx._doSync = async (opts) => {
        const res = await origDoSync(opts);
        if (!injected && opts && opts.dirtyPaths && opts.dirtyPaths.has('memory/yours')) {
          injected = true;
          await fs.writeFile(
            path.join(yoursDir, detExtName),
            `---\nid: ${detExtId}\ndate: 2025-05-01\ntitle: Mid Sync\n---\n\nArrived right after folder read.\n`,
            'utf8'
          );
          activeIdx._watchDirtyPaths.add(`memory/yours/${detExtName}`);
          resolveInjected();
        }
        return res;
      };
      try {
        try {
          const saveRes = await fetch(`${base}/api/memory/${encodeURIComponent(liveId)}`, {
            method: 'PUT',
            headers: { ...authHeaders, 'Content-Type': 'application/json', 'X-Alexandria-Client': 'tab-watch-race' },
            body: JSON.stringify({ body: 'Saved while external file arrived mid-sync.' }),
          });
          assert.equal(saveRes.status, 200);
          await Promise.race([injectedPromise, new Promise((r) => setTimeout(r, 3000))]);
        } finally {
          activeIdx._doSync = origDoSync;
        }
        assert.equal(injected, true, 'Expected deterministic mid-sync hook to trigger');
        const detDeadline = Date.now() + 5000;
        let foundDet = false;
        while (Date.now() < detDeadline && !foundDet) {
          const corp = await (await fetch(`${base}/api/corpus.json`, { headers: authHeaders })).json();
          foundDet = (corp.memories || []).some((m) => m.id === detExtId);
          if (!foundDet) await new Promise((r) => setTimeout(r, 100));
        }
        assert.equal(foundDet, true, 'External file whose watch notice arrived during finishMutation sync must not be dropped');
      } finally {
        activeIdx.watching = false;
        activeIdx.startWatching();
      }

      // Live concurrent writes: check AFTER each individual save (no subsequent save masking a miss!)
      for (let i = 1; i <= 10; i++) {
        const extId = `h-ext-race-${String(i).padStart(2, '0')}`;
        const delayMs = (i * 5) % 25;
        const savePromise = fetch(`${base}/api/memory/${encodeURIComponent(liveId)}`, {
          method: 'PUT',
          headers: { ...authHeaders, 'Content-Type': 'application/json', 'X-Alexandria-Client': 'tab-watch-race' },
          body: JSON.stringify({ body: `Live edit ${i}.` }),
        });
        await new Promise((r) => setTimeout(r, delayMs));
        await fs.writeFile(
          path.join(yoursDir, `2025-05-${String(i).padStart(2, '0')}-ext.md`),
          `---\nid: ${extId}\ndate: 2025-05-${String(i).padStart(2, '0')}\ntitle: External ${i}\n---\n\nFrom outside ${i}.\n`,
          'utf8'
        );
        const saveRes = await savePromise;
        assert.equal(saveRes.status, 200, `Save ${i} failed with ${saveRes.status}`);

        const eachDeadline = Date.now() + 4000;
        let seen = false;
        while (Date.now() < eachDeadline && !seen) {
          const corp = await (await fetch(`${base}/api/corpus.json`, { headers: authHeaders })).json();
          seen = (corp.memories || []).some((m) => m.id === extId);
          if (!seen) await new Promise((r) => setTimeout(r, 100));
        }
        assert.equal(seen, true, `External daybook file ${extId} written beside save ${i} was missed`);
      }

      // Also verify memory/notes/ external file written right beside an in-app note save appears in BOTH corpus and /api/notes/list
      const noteCreateRes = await fetch(`${base}/api/notes/file`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json', 'X-Alexandria-Client': 'tab-watch-race' },
        body: JSON.stringify({ path: 'RaceFolder/InApp.md', content: '# InApp\n\nInitial.\n' }),
      });
      assert.equal(noteCreateRes.status, 201);
      const noteSaveRes = await fetch(`${base}/api/notes/file`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': 'application/json', 'X-Alexandria-Client': 'tab-watch-race' },
        body: JSON.stringify({ path: 'RaceFolder/InApp.md', content: '# InApp\n\nSaved in app.\n' }),
      });
      assert.equal(noteSaveRes.status, 200);
      await fs.writeFile(
        path.join(tmpArchive, 'memory', 'notes', 'RaceFolder', 'FromObsidian.md'),
        '# FromObsidian\n\nWritten right beside in-app save.\n',
        'utf8'
      );
      const noteDeadline = Date.now() + 8000;
      let foundInNotesList = false;
      while (Date.now() < noteDeadline && !foundInNotesList) {
        const listRes = await (await fetch(`${base}/api/notes/list?folder=RaceFolder`, { headers: authHeaders })).json();
        const listItems = listRes.items || listRes.notes || listRes.files || [];
        foundInNotesList = listItems.some((it) => it.path === 'RaceFolder/FromObsidian.md');
        if (!foundInNotesList) await new Promise((r) => setTimeout(r, 120));
      }
      assert.equal(foundInNotesList, true, 'External note written in same folder right after in-app save must appear in /api/notes/list');

      // Watcher error recovery: trigger an error on an active watcher, write a file, and confirm it is still indexed
      assert.ok(activeIdx._watchers.length > 0, 'Expected active watcher');
      activeIdx._watchers[0].emit('error', new Error('simulated watch error'));
      await new Promise((r) => setTimeout(r, 700));
      await fs.writeFile(
        path.join(yoursDir, '2025-06-01-after-error.md'),
        '---\nid: h-after-watch-error\ndate: 2025-06-01\ntitle: After Error\n---\n\nRecovered.\n',
        'utf8'
      );
      const errDeadline = Date.now() + 8000;
      let foundAfterErr = false;
      while (Date.now() < errDeadline && !foundAfterErr) {
        const corp = await (await fetch(`${base}/api/corpus.json`, { headers: authHeaders })).json();
        foundAfterErr = (corp.memories || []).some((m) => m.id === 'h-after-watch-error');
        if (!foundAfterErr) await new Promise((r) => setTimeout(r, 120));
      }
      assert.equal(foundAfterErr, true, 'Files written after a watcher error must still be indexed');

      // The gap itself: a file written once the error's own scan is done, before the watcher is back.
      let writtenInGap = false;
      activeIdx._doSync = async (opts) => {
        const isErrorScan = activeIdx._watchNeedsFullScan;
        const res = await origDoSync(opts);
        if (isErrorScan && !writtenInGap) {
          activeIdx._doSync = origDoSync;
          nodeFs.writeFileSync(
            path.join(yoursDir, '2025-06-02-in-the-gap.md'),
            '---\nid: h-in-watch-gap\ndate: 2025-06-02\ntitle: In The Gap\n---\n\nWritten while nothing watched.\n'
          );
          writtenInGap = true;
        }
        return res;
      };
      activeIdx._watchers[0].emit('error', new Error('simulated watch error'));
      // Ask nothing until the watcher is back: without one, every request scans by itself and hides the gap.
      const gapFound = Date.now() + 8000;
      while (Date.now() < gapFound && !(writtenInGap && activeIdx.watching)) {
        await new Promise((r) => setTimeout(r, 20));
      }
      let foundInGap = false;
      while (Date.now() < gapFound && !foundInGap) {
        const corp = await (await fetch(`${base}/api/corpus.json`, { headers: authHeaders })).json();
        foundInGap = (corp.memories || []).some((m) => m.id === 'h-in-watch-gap');
        if (!foundInGap) await new Promise((r) => setTimeout(r, 120));
      }
      assert.equal(writtenInGap, true, 'Expected a scan after the watcher error');
      assert.equal(foundInGap, true, 'A file written between a watcher error and its restart must still be indexed');
    });

    // 4c. The notes index has its own watcher, with the same gap between its error scan and its restart
    await check('a note written while the notes watcher is down is still indexed', async () => {
      const gapArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-gap-'));
      const gapNotes = path.join(gapArchive, 'memory', 'notes');
      await fs.mkdir(gapNotes, { recursive: true });
      await fs.writeFile(path.join(gapNotes, 'Before.md'), '# Before\n');
      const origWatch = nodeFs.watch;
      const watchers = [];
      let writeBeforeNextWatch = false;
      let writtenInGap = false;
      // On Linux every folder has a watcher of its own (watch-tree.mjs): heed that of the outer one.
      nodeFs.watch = (...args) => {
        if (writeBeforeNextWatch && path.resolve(String(args[0])) === path.resolve(gapNotes)) {
          writeBeforeNextWatch = false;
          nodeFs.writeFileSync(path.join(gapNotes, 'InTheGap.md'), '# In the gap\n');
          writtenInGap = true;
        }
        const w = origWatch.apply(nodeFs, args);
        if (path.resolve(String(args[0])) === path.resolve(gapNotes)) watchers.push(w);
        return w;
      };
      try {
        const { db } = await syncNoteIndex(gapArchive);
        assert.equal(watchers.length, 1, 'Expected one notes watcher');
        writeBeforeNextWatch = true;
        watchers[0].emit('error', new Error('simulated watch error'));
        const deadline = Date.now() + 8000;
        let found = false;
        while (Date.now() < deadline && !found) {
          found = Boolean(db.prepare('SELECT path FROM files WHERE path = ?').get('InTheGap.md'));
          if (!found) await new Promise((r) => setTimeout(r, 50));
        }
        assert.equal(writtenInGap, true, 'Expected the notes watcher to restart after its error');
        assert.equal(found, true, 'A note written before the notes watcher is back must still be indexed');
      } finally {
        nodeFs.watch = origWatch;
        await flushAndCloseNoteIndex(gapArchive);
        await fs.rm(gapArchive, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    });

    await check('a notes folder that is deleted whole is told of a few times, not without end, and one that comes in its place is read', async () => {
      const its = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-notes-whole-')), notes = path.join(its, 'memory', 'notes'), origWatch = nodeFs.watch;
      nodeFs.mkdirSync(notes, { recursive: true }); nodeFs.writeFileSync(path.join(notes, 'Before.md'), '# Before\n');
      let told = 0;
      nodeFs.watch = (dir, o, on) => origWatch.call(nodeFs, dir, o, (...a) => { told += 1; return on(...a); });
      try {
        const { db } = await syncNoteIndex(its), has = (rel) => Boolean(db.prepare('SELECT path FROM files WHERE path = ?').get(rel));
        const until = async (ok, what) => { for (const end = Date.now() + 10_000; !ok(); ) { assert.ok(Date.now() < end, what); await new Promise((r) => setTimeout(r, 50)); } };
        assert.ok(has('Before.md')); nodeFs.rmSync(notes, { recursive: true });
        await until(() => !has('Before.md'), 'the deleted note is still listed');
        nodeFs.mkdirSync(notes, { recursive: true }); nodeFs.writeFileSync(path.join(notes, 'After.md'), '# After\n');
        await until(() => has('After.md'), 'the new note is not listed');
        assert.ok(told < 200, `told of ${told} times`);
        nodeFs.rmSync(notes, { recursive: true }); await until(() => !has('After.md'), 'it is still listed'); await new Promise((r) => setTimeout(r, 700)); // now the folder above is watched
        nodeFs.rmSync(path.dirname(notes), { recursive: true }); await new Promise((r) => setTimeout(r, 700));
        nodeFs.mkdirSync(notes, { recursive: true }); nodeFs.writeFileSync(path.join(notes, 'Again.md'), '# Again\n');
        await until(() => has('Again.md'), 'after the folder above went too, the new note is not listed');
        assert.ok(told < 400, `told of ${told} times`);
      } finally {
        nodeFs.watch = origWatch;
        await flushAndCloseNoteIndex(its);
        await fs.rm(its, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    });

    // 4c. The first window after a start: nobody has listened yet when its page is made
    await check('what is written while the first window after a start is still opening is told to it', async () => {
      const freshArchive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-events-first-'));
      let fresh = null;
      let first = null;
      try {
        await ensureArchiveLayout(freshArchive);
        fresh = await startServer({ archiveDir: freshArchive, port: 0, host: '127.0.0.1' });
        const freshBase = `http://127.0.0.1:${fresh.port}`;
        const headers = { 'X-Alexandria-Token': fresh.token };
        const heardBy = async () => /"heard":"([^"]+)"/.exec(await (await rawFetch(`${freshBase}/api/corpus.js`, { headers })).text())?.[1];
        const heard = await heardBy();
        assert.ok(heard, 'the first page is not told where to begin');
        await atomicWriteJson(path.join(freshArchive, 'books', 'w-early', 'meta.json'), { id: 'w-early', title: 'Early', author: 'Nobody' });
        const deadline = Date.now() + 15_000; // until the server knows of it, so that listening comes surely after it
        while ((await heardBy()) === heard) {
          assert.ok(Date.now() < deadline, 'the server never heard of the change');
          await new Promise((r) => setTimeout(r, 50));
        }
        first = openSse(`${freshBase}/api/events?lastEventId=${encodeURIComponent(heard)}`, headers);
        const told = await first.waitFor((e) => e.event === 'change' && e.data.changes.some((c) => c.id === 'w-early'), 15_000);
        assert.equal(told.data.clientId, undefined, 'it is told as somebody\'s own');
      } finally {
        if (first) first.close();
        if (fresh) await fresh.close().catch(() => {});
        await fs.rm(freshArchive, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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
