// One reader per archive. A cancelled caller leaves immediately. Let the
// worker release its statement and read transaction before the next job.
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const readers = new Map();
const capacity = 8;

// Only for local reads of the writer's material. A response that crossed
// a change of permissions is discarded before it can leave the server.
export async function privacyVersion(dir) {
  const { exclusionsForAgents } = await import('./memory/privacy.mjs');
  const rules = await exclusionsForAgents(dir);
  return JSON.stringify([rules.items, rules.allow]);
}

function next(reader) {
  if (reader.busy) return;
  const job = reader.queue.shift();
  if (!job) {
    reader.worker.unref();
    return;
  }
  reader.busy = job;
  reader.worker.ref();
  try {
    reader.worker.postMessage({ request: job.request, cancelled: job.cancelled });
  } catch (error) {
    job.finish(error);
    reader.busy = null;
    next(reader);
  }
}

function open(dir) {
  const worker = new Worker(new URL('./read-worker.mjs', import.meta.url), { execArgv: [] });
  const reader = { worker, queue: [], busy: null };
  readers.set(dir, reader);
  worker.on('message', ({ value, error }) => {
    if (readers.get(dir) !== reader) return;
    reader.busy.finish(error ? new Error(error) : null, value);
    reader.busy = null;
    next(reader);
  });
  worker.on('error', error => retire(dir, reader, error));
  worker.on('exit', () => retire(dir, reader, new Error('Archive reader exited.')));
  return reader;
}

function retire(dir, reader, error) {
  if (readers.get(dir) !== reader) return;
  readers.delete(dir);
  reader.busy?.finish(error);
  for (const job of reader.queue) job.finish(error);
}

export function stopReader(archiveDir) {
  const dir = path.resolve(archiveDir), reader = readers.get(dir);
  if (!reader) return;
  retire(dir, reader, new DOMException('Archive closed.', 'AbortError'));
  return reader.worker.terminate();
}

export async function readJob(archiveDir, request, { signal, background = false } = {}) {
  signal?.throwIfAborted();
  const dir = path.resolve(archiveDir);
  const reader = readers.get(dir) || open(dir);
  // Leave a place for the writer even when maintenance has filled its share.
  if (reader.queue.length >= capacity - (background ? 1 : 0)) throw new Error('Archive reader is busy.');
  return new Promise((resolve, reject) => {
    const job = {
      request, background, cancelled: new Int32Array(new SharedArrayBuffer(4)),
      finish(error, value) {
        signal?.removeEventListener('abort', cancel);
        if (error) reject(error);
        else resolve(value);
      },
    };
    function cancel() {
      Atomics.store(job.cancelled, 0, 1);
      const i = reader.queue.indexOf(job);
      if (i >= 0) reader.queue.splice(i, 1);
      job.finish(signal.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
    const behind = background ? -1 : reader.queue.findIndex(j => j.background);
    if (behind < 0) reader.queue.push(job);
    else reader.queue.splice(behind, 0, job);
    next(reader);
  });
}
