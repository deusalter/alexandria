// Exercise the real reader and hold a reply between ranking and release.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { nearbyNotes } from '../server/connections/nearby-notes.mjs';
import { rankNearby } from '../server/connections/nearby-rank.mjs';
import { readJob } from '../server/read-jobs.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex, noteIndexDbPath, syncNoteIndex, bumpArchiveWriteGen } from '../server/notes/index-db.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-passage-'));
const root = path.join(dir, 'memory', 'notes');
const text = 'A lighthouse above the harbour. A telescope trained on the estuary.';
const best = 'At dusk the harbour, lighthouse and telescope vanished in the fog above the estuary.';
const query = { text, ref: 'note:Source.md', limit: 5 };
const request = { kind: 'nearby', file: noteIndexDbPath(dir), ...query };
const put = (file, body) => fs.writeFileSync(path.join(root, file), body);
const ask = extra => nearbyNotes(dir, { ...query, ...extra });
const emit = Worker.prototype.emit;
const readers = new Set();
let held;
Worker.prototype.emit = function (name, data, ...rest) {
  if (name === 'message' && Array.isArray(data?.value)) {
    readers.add(this);
    const hook = held;
    if (hook) {
      held = null;
      hook(() => emit.call(this, name, data, ...rest));
      return true;
    }
  }
  return emit.call(this, name, data, ...rest);
};
async function during(change) {
  const waiting = new Promise(resolve => { held = resolve; });
  const pending = ask();
  const release = await Promise.race([waiting, pending.then(() => { throw new Error('No worker answer'); })]);
  try { await change(); } finally { release(); }
  return pending;
}
try {
  fs.mkdirSync(path.join(root, 'Bay'), { recursive: true });
  put('Source.md', text);
  put('Bay/Lens.md', 'A different voyage.\r\n\r\n' + best);
  put('Other.txt', 'At the harbour we bought a small telescope.');
  put('Distant.md', 'lighthouse ' + 'waves '.repeat(100) + ' estuary');
  put('Single.md', 'Telescope '.repeat(50));
  const { db } = await syncNoteIndex(dir);
  const changes = () => db.prepare('PRAGMA data_version').get().data_version;
  const before = changes();
  const start = performance.now();
  const found = await ask();
  console.log('first lookup ms', Math.round(performance.now() - start));
  assert.deepEqual(found.map(f => f.ref), ['note:Bay/Lens.md', 'note:Other.txt']);
  assert.equal(found[0].closed, false);
  assert.ok(found[0].score > found[1].score && found[0].score <= 1);
  assert.ok(found[0].terms.includes('lighthouse'));
  assert.ok(found[0].excerpt.includes(best) && fs.readFileSync(path.join(root, 'Bay/Lens.md'), 'utf8').includes(found[0].excerpt));
  const copy = new DatabaseSync(request.file, { readOnly: true });
  try {
    const ranked = rankNearby(copy, query, () => false);
    assert.deepEqual(ranked, await readJob(dir, request));
  } finally { copy.close(); }
  assert.equal(changes(), before);
  assert.deepEqual(await ask({ text: 'and on the' }), []);
  assert.deepEqual(await ask({ limit: 1, ref: 'note:SOURCE.md' }), found.slice(0, 1));

  const shut = await during(() => setExclusion(dir, 'note-folder:Bay', true));
  assert.deepEqual(shut.map(f => f.closed), [true, false]);
  await setExclusion(dir, 'note-folder:Bay', false);
  assert.deepEqual((await ask()).map(f => f.closed), [false, false]);
  assert.deepEqual(await during(() => bumpArchiveWriteGen(dir)), []);

  const one = new AbortController(), two = new AbortController();
  const first = readJob(dir, request, { signal: one.signal });
  const second = readJob(dir, request, { signal: two.signal });
  two.abort();
  one.abort();
  await Promise.all([first, second].map(p => assert.rejects(p, { name: 'AbortError' })));
  assert.deepEqual(await ask(), found);
  assert.equal(readers.size, 1, 'reuse even after cancellation');
  const interrupted = readJob(dir, request);
  await Promise.all([assert.rejects(interrupted, { name: 'AbortError' }), closeNoteIndex(dir)]);
  assert.deepEqual(await ask(), found);
  assert.equal(readers.size, 2);
  const kept = await during(() => fs.unlinkSync(path.join(root, 'Bay/Lens.md')));
  assert.ok(!kept.some(f => f.ref === 'note:Bay/Lens.md'));
  console.log('failed: 0');
} finally {
  Worker.prototype.emit = emit;
  await closeNoteIndex(dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
}
