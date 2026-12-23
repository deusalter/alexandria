// The worker that reads a cold archive, slowed down by a check: each book takes its time, and `last` waits for `gate`.
// So a check can say what happens while the archive is being read, on a fast computer too.
import fsp from 'node:fs/promises';
import { workerData } from 'node:worker_threads';

const { gate, last, pause } = workerData.slow;
const readFile = fsp.readFile;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
fsp.readFile = async (file, ...rest) => {
  const book = String(file).match(/[\\/]books[\\/]([^\\/]+)[\\/]meta\.json$/)?.[1];
  if (book) await wait(pause);
  if (book === last) while (!Atomics.load(gate, 0)) await wait(20);
  return readFile(file, ...rest);
};
await import('../../server/index-worker.mjs');
