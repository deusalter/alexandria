// A live server uses the archive's worker. A short-lived reader builds
// directly. The same archive must give the same graph in either case.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { retainArchiveIndex, releaseArchiveIndex } from '../server/archive.mjs';
import { getCachedGraph } from '../server/graph-cache.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-graph-reader-'));
const emit = Worker.prototype.emit;
try {
  await generateSyntheticArchive({ archiveDir: dir, books: 8, chapters: 3, notes: 12, manuscripts: 1, seed: 3, force: true });
  const direct = await getCachedGraph(dir);
  const slice = await getCachedGraph(dir, { notesLimit: 4 });
  const idx = retainArchiveIndex(dir);
  const clear = () => idx.db.exec('DELETE FROM graph_cache');
  clear();
  let replies = 0, stale = false;
  Worker.prototype.emit = function (event, data, ...rest) {
    if (event === 'message' && data?.value?.parts instanceof Map) {
      replies++;
      assert.ok(data.value.graph instanceof Uint8Array);
      if (stale) idx._bumpRevision();
    }
    return emit.call(this, event, data, ...rest);
  };
  // The graph records its own build time. Everything else, including
  // coordinates, links and their explanation, must match exactly.
  const comparable = graph => {
    const copy = JSON.parse(JSON.stringify(graph));
    assert.ok(Number.isFinite(copy.stats.ms));
    delete copy.stats.ms;
    return copy;
  };
  const encoded = await getCachedGraph(dir, { encoded: true });
  assert.ok(Buffer.isBuffer(encoded));
  assert.deepEqual(comparable(JSON.parse(encoded.toString())), comparable(direct));
  assert.equal(replies, 1);
  assert.deepEqual(comparable(await getCachedGraph(dir)), comparable(direct));
  assert.equal(replies, 1, 'warm cache needs no new assembly');
  assert.deepEqual(comparable(await getCachedGraph(dir, { notesLimit: 4 })), comparable(slice));
  assert.equal(replies, 2);

  clear();
  stale = true;
  await assert.rejects(getCachedGraph(dir), { statusCode: 503 });
  assert.equal(idx.db.prepare('SELECT count(*) AS n FROM graph_cache').get().n, 0);
  stale = false;
  assert.deepEqual(comparable(await getCachedGraph(dir)), comparable(direct));
  console.log('failed: 0');
} finally {
  Worker.prototype.emit = emit;
  await closeNoteIndex(dir);
  releaseArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
