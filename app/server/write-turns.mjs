// Whoever reads a file, changes it and writes it takes turns with the others. It stands by itself, for everything that writes needs it.
import path from 'node:path';

export const writeQueues = new Map();

/**
 * Serialize async write operations sharing a resource key so concurrent
 * read-modify-write sequences never interleave or drop updates.
 */
export function enqueueWrite(key, fn) {
  const k = String(key).toLowerCase();
  const prev = writeQueues.get(k) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run
    .then(
      () => {},
      () => {}
    )
    .finally(() => {
      if (writeQueues.get(k) === tail) {
        writeQueues.delete(k);
      }
    });
  writeQueues.set(k, tail);
  return run;
}

export function archiveQueueKey(archiveDir, scope) {
  const resolved = path.resolve(archiveDir);
  return `${resolved.toLowerCase()}::${String(scope).toLowerCase()}`;
}
