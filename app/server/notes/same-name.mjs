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
export async function onDisk(root, rel, read = new Map(), nameOf = sameName) {
  const namesIn = async (dir) => {
    const names = new Map();
    for (const name of await fs.readdir(path.join(root, dir)).catch(() => [])) names.set(nameOf(name), [...(names.get(nameOf(name)) || []), name]);
    return names;
  };
  let found = [''];
  for (const part of rel.split('/').filter((x) => x && x !== '.')) {
    const next = [];
    for (const dir of found) {
      if (!read.has(dir)) read.set(dir, namesIn(dir));
      for (const name of (await read.get(dir)).get(nameOf(part)) || []) next.push(dir ? `${dir}/${name}` : name);
    }
    found = next;
  }
  return found;
}

/** Every file or folder that the rule `ref` is about: those of its name, and those that differ from it in the spaces around
    it (`looseRef`) and have no rule of their own among `rules`. */
export async function closedBy(archiveDir, ref, rules) {
  const [kind, rel] = [ref.slice(0, ref.indexOf(':') + 1), ref.slice(ref.indexOf(':') + 1)], own = new Set(rules.map((x) => sameName(x.ref)));
  const near = await onDisk(safeResolve(archiveDir, 'memory', 'notes'), rel, new Map(), (name) => sameName(name).trim());
  return near.filter((x) => sameName(x) === sameName(rel) || (looseRef(kind + x) === looseRef(ref) && !own.has(sameName(kind + x))));
}
/** Whether a rule (`note:…`, `note-folder:…`) is about two that lie side by side. One rule closes both, so neither is
    opened by name while the other is there. */
export const isOfTwo = async (archiveDir, ref, rules) => (await closedBy(archiveDir, ref, rules)).length > 1;
export const renameFirst = () => httpError(409, 'Two here have this name, each written in its own way, and they are private together. Give one of them another name first.');

/** A note's path without the `#heading` or `^block` behind it. A `#` before its ending (`C#/Notes.md`) is part of its name. */
export const withoutPlace = (rel) => /^.*?\.(?:md|markdown|txt|canvas|base)(?=#|$)/is.exec(rel)?.[0] ?? rel.split('#')[0];

/** What Windows cannot have as the name of a file or a folder. Nothing new is called so, that your notes can go to any computer. */
export const notForWindows = (name) => /[<>:"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
/** Whether no file on this computer can be called so. One that is there already is opened, moved and thrown away like any other. */
export const cannotBeHere = (name) => (process.platform === 'win32' ? notForWindows(name) : /[\x00-\x1f]/.test(name));

/** What a rule is about, as it is written down. Of a note or a folder the spaces around its name are part of it. */
export const wholeRef = (ref) => (/^\s*note(?:-folder)?:/.test(ref) ? ref.trimStart() : ref.trim());
/** The same without them, as names are compared. A rule could lose them once: it still closes what it was about. */
export const looseRef = (ref) => sameName(ref.replace(/^(note(?:-folder)?:)\s+/, '$1').trim());
