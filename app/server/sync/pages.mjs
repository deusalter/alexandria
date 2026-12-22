// Which pages of yours are only a copy that a sync program made of another one. Those wait side by side under
// "two versions" and are left out of lists, Find and the graph; so nothing may be taken for one by a likely name alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseConflictFilename } from './names.mjs';

const HEAD_BYTES = 16 * 1024;

/**
 * A linked note (`memory/notes/`) that is a sync copy of a note beside it, as `parseConflictFilename` gives it,
 * else null. Only names no person gives count, and a copy whose note is gone is the note.
 */
export function copyOfNote(name, siblingNames) {
  const copy = parseConflictFilename(name, siblingNames);
  return copy && copy.matchedSibling ? copy : null;
}

async function entryId(filePath) {
  let file = null;
  try {
    file = await fs.open(filePath, 'r');
    const { bytesRead, buffer } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(buffer.toString('utf8', 0, bytesRead));
    const id = head && /^id[ \t]*:[ \t]*(\S.*?)[ \t]*\r?$/m.exec(head[1]);
    return id ? id[1].replace(/^(["'])(.*)\1$/, '$2') : null;
  } catch {
    return null;
  } finally {
    await file?.close().catch(() => {});
  }
}

/**
 * The same for an entry (`memory/yours/`). "Rome 2", "Rome (1)" and "Rome - Copy" may well be entries of their
 * own: they are copies only when both files carry the same `id`, which a sync program copies and a new entry
 * never gets.
 */
export async function copyOfEntry(dirAbs, name, siblingNames) {
  const sure = copyOfNote(name, siblingNames);
  if (sure) return sure;
  const maybe = parseConflictFilename(name, siblingNames, { allowAmbiguous: true });
  if (!maybe || !maybe.matchedSibling) return null;
  const id = await entryId(path.join(dirAbs, name));
  return id && id === (await entryId(path.join(dirAbs, maybe.matchedSibling))) ? maybe : null;
}

/**
 * Pages that were left out as copies of one that is gone now: they are to be shown from here on. `rels` are
 * the changed paths below `rootAbs`; gives the paths of those copies.
 */
export async function copiesLeftAlone(rootAbs, rels) {
  const gone = new Map(); // folder -> names that are no longer there
  for (const rel of rels) {
    if (await fs.stat(path.join(rootAbs, ...rel.split('/'))).catch(() => null)) continue;
    const dir = path.posix.dirname(rel);
    if (!gone.has(dir)) gone.set(dir, []);
    gone.get(dir).push(path.posix.basename(rel));
  }
  const out = [];
  for (const [dir, names] of gone) {
    const there = await fs.readdir(path.join(rootAbs, ...dir.split('/'))).catch(() => []);
    const missing = new Set(names);
    const all = [...there, ...names];
    for (const name of there) {
      const copy = parseConflictFilename(name, all, { allowAmbiguous: true });
      if (copy && missing.has(copy.matchedSibling)) out.push(dir === '.' ? name : `${dir}/${name}`);
    }
  }
  return out;
}
