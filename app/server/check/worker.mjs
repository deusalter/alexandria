import { parentPort, workerData } from 'node:worker_threads';

import { rebuildBooks } from './rebuild.mjs';
import { scanArchive } from './scan.mjs';

const { archiveDir, options } = workerData;
(options.books ? rebuildBooks(archiveDir, options.books) : scanArchive(archiveDir, options)).then(
  (result) => parentPort.postMessage({ result }),
  (err) => parentPort.postMessage({ error: String(err?.message || err) })
);
