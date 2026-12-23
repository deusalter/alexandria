import { parentPort, workerData } from 'node:worker_threads';

import { scanArchive } from './scan.mjs';

scanArchive(workerData.archiveDir, workerData.options).then(
  (result) => parentPort.postMessage({ result }),
  (err) => parentPort.postMessage({ error: String(err?.message || err) })
);
