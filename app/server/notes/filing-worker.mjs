// A single read transaction. Check the path before looking at a note's words.
import { workerData, parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { rank } from './filing-rank.mjs';

const db = new DatabaseSync(workerData.file, { readOnly: true });
try {
  db.exec('BEGIN');
  parentPort.postMessage(await rank(db, workerData));
} finally { db.close(); }
