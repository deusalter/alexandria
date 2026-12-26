// Reads many notes into the index beside the app, which goes on meanwhile. lookThrough() sends it out and waits for it.
// Before each stretch of writing it waits for its turn: the app gives it one between two saves.
import { parentPort, workerData } from 'node:worker_threads';
import { closeNoteIndex, readMany } from './index-db.mjs';

const turn = async (write) => {
  const go = new Promise((done) => parentPort.once('message', done));
  parentPort.postMessage('turn');
  await go;
  try {
    write();
  } finally {
    parentPort.postMessage('done');
  }
};
try {
  parentPort.postMessage(await readMany(workerData, turn));
} finally {
  closeNoteIndex(workerData);
}
