// The same passage search as on the server, including exact phrases,
// nearby words, pagination and cancellation between typing and a reply.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { retainArchiveIndex, releaseArchiveIndex } from '../server/archive.mjs';
import { findPassages, searchArchive } from '../server/search.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-rank-'));
const send = Worker.prototype.postMessage;
let calls = 0, cancel;
try {
  await generateSyntheticArchive({ archiveDir: dir, books: 12, chapters: 4, notes: 20, seed: 3, force: true });
  const notes = path.join(dir, 'memory', 'notes');
  await fs.mkdir(notes, { recursive: true });
  await fs.writeFile(path.join(notes, 'Ledger.md'), 'Halcyon gorse blossoms');
  const idx = retainArchiveIndex(dir);
  await idx.sync({ force: true });
  Worker.prototype.postMessage = function (message, ...args) {
    const result = send.call(this, message, ...args);
    if (message.request?.kind === 'passages') {
      calls++;
      cancel?.abort();
    }
    return result;
  };
  const same = async opts => {
    const query = { kind: 'passage', ...opts };
    const direct = await searchArchive(dir, query);
    const before = calls;
    const worker = await searchArchive(dir, { ...query, signal: new AbortController().signal });
    assert.equal(calls, before + 1);
    delete direct.tookMs;
    delete worker.tookMs;
    assert.deepEqual(worker, direct);
    return worker;
  };
  const empty = await same({ q: 'halcyon gorse', near: 'halcyon gorse' });
  assert.equal(empty.total, 0);
  assert.ok(empty.counts.memory > 0, 'other kinds still count');
  const page = await same({ q: 'the', limit: 4 });
  assert.ok(page.hits.length);
  assert.ok(page.hits.every(hit => hit.kind === 'passage'));
  // Both the agent server and the two-reader tool enter through findPassages.
  // The writer's page must never answer their requests, even with a signal.
  const before = calls;
  let checked = 0;
  const agentHits = await findPassages(dir, {
    q: 'the', kinds: 'passage', signal: new AbortController().signal,
    mayRead() { checked++; return false; },
  });
  assert.ok(checked > 0);
  assert.deepEqual(agentHits, []);
  assert.equal(calls, before);
  assert.equal((await searchArchive(dir, { q: 'halcyon', kind: 'memory', signal: new AbortController().signal })).hits.length, 1);
  assert.equal(calls, before);
  await same({ q: 'the', offset: 4, limit: 3 });
  await same({ q: '"the water"', workId: page.hits[0].workId });
  await same({ q: 'horizons tide', near: 'horizons tide' });
  cancel = new AbortController();
  await assert.rejects(searchArchive(dir, { kind: 'passage', q: 'the', signal: cancel.signal }), { name: 'AbortError' });
  cancel = null;
  await same({ q: 'the' });
  // Advancing the index revision must invalidate the worker's cached search_docs metadata.
  await fs.writeFile(path.join(notes, 'AfterRev.md'), 'Solstice harbour lantern');
  await idx.sync({ force: true });
  const afterRev = await same({ q: 'solstice harbour' });
  assert.ok(afterRev.counts.memory > 0, 'worker meta cache refreshed after revision bump');
  console.log('failed: 0');
} finally {
  Worker.prototype.postMessage = send;
  await closeNoteIndex(dir);
  releaseArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
