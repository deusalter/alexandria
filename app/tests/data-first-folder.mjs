// A first visit with no books, interrupted after some notes have reached the index.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/index-db.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-folder-'));
const notes = path.join(dir, 'memory', 'notes');
const count = 620;
const name = n => 'Marker ' + n + '.md';
const read = n => fs.readFileSync(path.join(notes, name(n)), 'utf8');
const written = 'The last word after the storm.';
const index = () => getActiveArchiveIndex(dir);
const rows = () => index().db.prepare('SELECT COUNT(*) AS n FROM linked_notes').get().n;
let app;
try {
  fs.mkdirSync(notes, { recursive: true });
  for (let i = 0; i < count; i++) {
    fs.writeFileSync(path.join(notes, name(i)), 'The boat has gone. '.repeat(300) + '[[Marker ' + ((i + 1) % count) + ']]');
  }
  app = await startServer({ archiveDir: dir, port: 0 });
  assert.ok(index().isColdIndexing(), 'the server answers before the end');
  const first = index()._coldWorker;
  const part = new Promise((resolve, reject) => {
    first.on('message', msg => {
      if (msg.type === 'notes' && msg.read && msg.read < count) resolve(index().getIndexingState());
    });
    first.once('exit', () => reject(new Error('no intermediate count')));
  });
  const save = fetch('http://127.0.0.1:' + app.port + '/api/notes/file', {
    method: 'PUT',
    headers: { 'X-Alexandria-Token': app.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: name(count - 1), expectedRev: contentRevision(read(count - 1)), content: written }),
  });
  const seen = await part;
  assert.equal(seen.totalNotes, count);
  assert.ok(seen.indexedNotes > 0 && seen.indexedNotes <= rows());
  await index().stopColdWorker();
  assert.ok((await save).ok);
  assert.equal(read(count - 1), written);
  const kept = rows();
  assert.ok(kept >= seen.indexedNotes && kept < count);
  await app.close();
  assert.equal(read(count - 1), written);
  app = await startServer({ archiveDir: dir, port: 0 });
  const resumed = [];
  index()._coldWorker.on('message', msg => { if (msg.type === 'notes') resumed.push(msg.read); });
  await index().waitForColdIndex();
  assert.ok(resumed[0] >= kept - 1, 'keeps finished rows');
  assert.equal(resumed.at(-1), count);
  assert.equal(rows(), count);
  assert.equal(index().getMeta('notes_pending'), '');
  assert.equal(index().db.prepare('SELECT COUNT(*) AS n FROM note_links WHERE target_id IS NOT NULL').get().n, count - 1);
  assert.equal(index().db.prepare('SELECT content FROM search_docs WHERE ref_key = ?').get('note-doc:' + name(count - 1)).content.trim(), written);
  assert.equal(read(count - 1), written);
  console.log('PASS a folder without books opens, saves and resumes');
} finally {
  await app?.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: 0');
