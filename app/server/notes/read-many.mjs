// Reads many notes into the index beside the app, which goes on meanwhile. syncNoteIndex() sends it out and waits for it.
import { parentPort, workerData } from 'node:worker_threads';
import { closeNoteIndex, syncNoteIndex } from './index-db.mjs';

try {
  const { addedOrUpdated, deleted } = await syncNoteIndex(workerData);
  parentPort.postMessage({ addedOrUpdated, deleted });
} finally {
  closeNoteIndex(workerData);
}
