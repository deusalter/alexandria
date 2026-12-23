// Which window a change of the archive's files came from. A window does not read again what it wrote itself, so a change
// may carry its name only when it wrote every file of it. What nobody here claims is told to all of them.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs/promises';
import path from 'node:path';

const FOLDER = 'folder', GONE = 'gone';
const writers = new Set(); // the requests that are being answered: { clientId, wrote: path -> the file as it left it }
const current = new AsyncLocalStorage();

/** A request that may write: `run` answers it, and `end` is called when the index has seen what it wrote. */
export function beginWriting(clientId) {
  const writer = { clientId, wrote: new Map() };
  writers.add(writer);
  return { run: (answer) => current.run(writer, answer), end: () => writers.delete(writer) };
}

// What goes on after the answer is nobody's: the window has to hear of it.
const mine = () => { const writer = current.getStore(); return writers.has(writer) ? writer.wrote : null; };

/** `file` is about to be what `made` is now: said before, since the index may see it at once. */
export async function willWrite(file, made) {
  const wrote = mine();
  const stat = wrote && await fs.stat(made).catch(() => null);
  if (stat) wrote.set(path.resolve(file), { mtimeMs: stat.mtimeMs, size: stat.size });
}

/** `from` was moved to `to`, a file or a whole folder. */
export async function didMove(from, to = null) {
  const wrote = mine();
  if (!wrote) return;
  wrote.set(path.resolve(from), GONE);
  const stat = to && await fs.stat(to).catch(() => null);
  if (stat) wrote.set(path.resolve(to), stat.isDirectory() ? FOLDER : { mtimeMs: stat.mtimeMs, size: stat.size });
}

function isOf({ wrote }, file, now) {
  if (!wrote.size) return false;
  const left = wrote.get(file);
  if (now ? left?.mtimeMs === now.mtimeMs && left?.size === now.size : left === GONE) return true;
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (wrote.get(dir) === (now ? FOLDER : GONE)) return true;
  }
  return false;
}

/** While requests are answered: the window that made all of these changes, `[{ file, now }]`, or null. `now` is null for a file that is gone. */
export const someoneWrites = () => writers.size > 0;
export function whoseChange(changes) {
  const names = new Set();
  for (const { file, now } of changes) {
    const by = [...writers].filter((w) => isOf(w, file, now));
    if (!by.length) return null;
    for (const w of by) names.add(w.clientId);
  }
  return names.size === 1 ? [...names][0] || null : null;
}
