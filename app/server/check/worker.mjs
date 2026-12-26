import { parentPort, workerData } from 'node:worker_threads';

import { lookForLeftOut } from '../import/left-out.mjs';
import { rebuildBooks } from './rebuild.mjs';
import { scanArchive } from './scan.mjs';

const { archiveDir, options } = workerData;
(options.leftOut ? lookForLeftOut(archiveDir, options.leftOut) : options.books ? rebuildBooks(archiveDir, options.books) : scanArchive(archiveDir, options)).then(
  (result) => parentPort.postMessage({ result }),
  (err) => parentPort.postMessage({ error: String(err?.message || err) })
);
