// A passage in each paragraph, but only one question about the two notes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server/index.mjs';
import { withArchiveIndex } from '../server/archive.mjs';
import { syncNoteIndex } from '../server/notes/index-db.mjs';
import { nearYours } from '../server/connections/near.mjs';
import { roomOf } from '../server/connections/thoughts-kept.mjs';
import { findShortlist } from '../server/connections/bearing.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-shortlist-'));
const notes = path.join(dir, 'memory', 'notes');
const text = 'The harbour master planted an orchard near the lighthouse so the sailors could gather pears in autumn.';
const count = 8;
let server;
try {
  fs.mkdirSync(notes, { recursive: true });
  for (let i = 0; i < count; i++) {
    const paragraphs = Array.from({ length: 16 }, (_, j) => text + ' The crop reached ' + (i * 20 + j) + ' baskets.');
    fs.writeFileSync(path.join(notes, 'Station' + i + '.md'), paragraphs.join('\n\n'));
  }
  await syncNoteIndex(dir);
  server = await startServer({ archiveDir: dir, port: 0 });
  roomOf(dir).without = true;
  const opened = new Set(), prepare = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (sql, ...args) {
    if (sql.includes('SELECT mtime_ms, size FROM files WHERE LOWER(path)')) opened.add(this);
    return prepare.call(this, sql, ...args);
  };
  try {
    await nearYours(dir, { patient: false });
  } finally {
    DatabaseSync.prototype.prepare = prepare;
  }
  console.log('Note databases opened for pairs', opened.size);
  assert.ok(opened.size > 0 && opened.size <= 8 * (count - 1), 'at most one per other note for each of eight starting passages');

  // Use a real request at the first yield after filtering starts. Even if every
  // passage is rejected, a caller with a spent budget must get its turn.
  let examined = 0, answeredAt = 0;
  await withArchiveIndex(dir, idx => findShortlist(dir, idx, { plain: [text], recalled: [] },
    () => { examined++; return false; },
    async () => {
      if (!examined || answeredAt) return;
      const res = await fetch('http://127.0.0.1:' + server.port + '/api/state', { headers: { 'X-Alexandria-Token': server.token } });
      assert.equal(res.status, 200);
      await res.json();
      answeredAt = examined;
    }, { stays: true }));
  assert.ok(answeredAt > 0 && answeredAt < examined, 'the answer came between the first and last passages');
} finally {
  await server?.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: 0');
