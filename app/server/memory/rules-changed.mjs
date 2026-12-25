// Tells, within this program, that you changed what agents may read: a watcher of the folder can miss it.
import { EventEmitter } from 'node:events';

/** `change` with the folder of the archive. */
export const rulesChanged = new EventEmitter();
rulesChanged.setMaxListeners(0);
