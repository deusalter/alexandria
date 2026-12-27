// No archive initialization, watchers, HTTP, privacy decisions or writes.
// Open the read-only handle for this job only, even across a restore.
import { parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { rankNearby } from './connections/nearby-rank.mjs';

async function answer(request, stopped) {
  if (request.kind === 'prepareGraph') {
    await import('./graph-cache.mjs');
    return null;
  }
  const graph = request.kind === 'graph' && await import('./graph-cache.mjs');
  const filing = request.kind === 'filing' && await import('./notes/filing-rank.mjs');
  if (!filing && !graph && request.kind !== 'nearby') throw new Error('Unknown read.');
  const db = new DatabaseSync(request.file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 250; PRAGMA temp_store = MEMORY; BEGIN');
    if (filing) return await filing.rank(db, request);
    if (graph) return await graph.graphFromSnapshot(db, request);
    return rankNearby(db, request, stopped);
  } finally {
    db.close();
  }
}

parentPort.on('message', async ({ request, cancelled }) => {
  const stopped = () => Atomics.load(cancelled, 0) !== 0;
  try {
    const value = stopped() ? [] : await answer(request, stopped);
    const transfer = value?.parts ? [...value.parts.values()].map(bytes => bytes.buffer) : [];
    parentPort.postMessage({ value }, transfer);
  } catch (error) {
    parentPort.postMessage({ error: error?.message || 'Archive read failed.' });
  }
});
