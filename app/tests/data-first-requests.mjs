// Let the archive index finish before the Notes worker gets its first turn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/index-db.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-requests-'));
const notes = path.join(dir, 'memory', 'notes');
const emit = Worker.prototype.emit;
let app, resume;
Worker.prototype.emit = function (event, ...args) {
  if (event !== 'message' || args[0] !== 'turn') return emit.call(this, event, ...args);
  resume = () => emit.call(this, event, ...args);
  return true;
};
function release() {
  Worker.prototype.emit = emit;
  resume?.();
}
try {
  fs.mkdirSync(notes, { recursive: true });
  for (let i = 0; i < 610; i++) fs.writeFileSync(path.join(notes, i + '.md'), 'The harbour. [[0]]');
  app = await startServer({ archiveDir: dir, port: 0 });
  const index = getActiveArchiveIndex(dir);
  const call = async (route, body) => {
    const r = await fetch('http://127.0.0.1:' + app.port + '/api/' + route, {
      method: body ? 'PUT' : 'GET', signal: AbortSignal.timeout(5000),
      headers: { 'X-Alexandria-Token': app.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 200, route);
    return r.json();
  };
  const wait = index.waitForColdIndex.bind(index);
  index.waitForColdIndex = () => { throw new Error('Search waited for the entire folder'); };
  assert.ok(index.isColdIndexing());
  await call('search?q=harbour');
  index.waitForColdIndex = wait;
  await wait();
  assert.equal(index.readingNow()?.totalNotes, 610, 'still reading the list and links');
  const before = 'The harbour. [[0]]', content = 'The tide came in.';
  assert.equal((await call('notes/file?path=0.md')).note.content, before);
  await call('notes/tree');
  await call('notes/list?q=harbour');
  await call('notes/file', { path: '0.md', expectedRev: contentRevision(before), content });
  assert.equal(fs.readFileSync(path.join(notes, '0.md'), 'utf8'), content);
  const done = new Promise(resolve => index.on('reading', value => { if (!value) resolve(); }));
  release();
  await done;
  const { note } = await call('notes/file?path=0.md');
  assert.equal(note.content, content);
  assert.equal(note.backlinks.length, 609);
  console.log('PASS a page, the list and Search answer while links are being read');
} finally {
  if (Worker.prototype.emit !== emit) release();
  await app?.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: 0');
