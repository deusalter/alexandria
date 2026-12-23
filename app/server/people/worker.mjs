// Counts one draft away from the thread that answers, so that nothing waits for it.
import { parentPort, workerData } from 'node:worker_threads';
import { castOf } from './cast.mjs';

try { parentPort.postMessage({ cast: castOf(workerData.texts, workerData.said) }); } catch (e) { parentPort.postMessage({ error: String(e?.message || e) }); }
