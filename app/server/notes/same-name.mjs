import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';

/** A note's path, or a rule about it, as it is compared: in small letters, and each letter one sign with its accents. A Mac
    and some sync programs write é as two signs; it is the same name. */
export const sameName = (path) => path.normalize('NFC').toLowerCase();

/** The same for a permission. Where two files can lie side by side whose names differ in this only, it is about the one it names. */
export const openedName = { darwin: sameName, win32: (path) => path.toLowerCase() }[process.platform] || ((path) => path);

/** A path without its first folders, as many as `folder` has. Two spellings of one name are not as long as each other. */
export const restOf = (path, folder) => path.split('/').slice(folder.split('/').length).join('/');

/** Every file or folder under `root` that has this name, as it is spelled there: two can lie side by side. `read` keeps what
    was read of the folders, for the next question. */
export async function onDisk(root, rel, read = new Map()) {
  const namesIn = async (dir) => {
    const names = new Map();
    for (const name of await fs.readdir(path.join(root, dir)).catch(() => [])) names.set(sameName(name), [...(names.get(sameName(name)) || []), name]);
    return names;
  };
  let found = [''];
  for (const part of rel.split('/').filter((x) => x && x !== '.')) {
    const next = [];
    for (const dir of found) {
      if (!read.has(dir)) read.set(dir, namesIn(dir));
      for (const name of (await read.get(dir)).get(sameName(part)) || []) next.push(dir ? `${dir}/${name}` : name);
    }
    found = next;
  }
  return found;
}

/** Whether a rule (`note:…`, `note-folder:…`) is about two that lie side by side. One rule closes both, so neither is
    opened by name while the other is there. */
export const isOfTwo = async (archiveDir, ref) => (await onDisk(safeResolve(archiveDir, 'memory', 'notes'), ref.slice(ref.indexOf(':') + 1))).length > 1;
export const renameFirst = () => httpError(409, 'Two here have this name, each written in its own way, and they are private together. Give one of them another name first.');
