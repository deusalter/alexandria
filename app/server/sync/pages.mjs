// Which pages of yours are only a copy that a sync program made of another one. Those wait side by side under
// "two versions" and are left out of lists, Find and the graph; so nothing may be taken for one by a likely name alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isStructuredArchiveDir, parseConflictFilename } from './names.mjs';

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

// What the import from Obsidian calls a chapter it keeps beside yours, because both had changed.
const FROM_OBSIDIAN_RE = /^(.+) \((from Obsidian \d{4}-\d{2}-\d{2})(?:, \d+)?\)(?: \d+)?(\.md)$/i;
export const isKeptFromObsidian = (name) => FROM_OBSIDIAN_RE.test(name);

/**
 * The same for a file in a draft's folder. A chapter kept from Obsidian is the other version of yours: of the one
 * with its name, else of the only one with its title, since a new place in the order changes the number. Of no
 * chapter at all, it is a chapter itself.
 */
export function copyOfChapter(name, siblingNames) {
  const m = FROM_OBSIDIAN_RE.exec(name);
  if (!m) return parseConflictFilename(name, siblingNames, { allowAmbiguous: true });
  const title = (file) => file.normalize('NFC').toLowerCase().replace(/^\d+-/, '');
  const named = `${m[1]}${m[3]}`.normalize('NFC').toLowerCase();
  const sameTitle = siblingNames.filter((s) => title(s) === title(named));
  const mine = siblingNames.find((s) => s.normalize('NFC').toLowerCase() === named) || (sameTitle.length === 1 ? sameTitle[0] : null);
  if (!mine) return null;
  return {
    provider: 'obsidian',
    originalName: mine,
    matchedSibling: mine,
    device: 'Obsidian',
    timestamp: null,
    unambiguous: true,
    detail: `Kept ${m[2]}`,
  };
}

/** What a file in the folder `rel` of the archive is a copy of, by the rule of that folder; null when of nothing. */
export async function copyIn(rel, dirAbs, name, siblingNames) {
  if (rel === 'memory/yours' || rel === 'memory/her') return copyOfEntry(dirAbs, name, siblingNames);
  if (`${rel}/`.startsWith('memory/notes/')) return copyOfNote(name, siblingNames);
  if (/^manuscripts\/[^/]+$/.test(rel)) return copyOfChapter(name, siblingNames);
  return parseConflictFilename(name, siblingNames, { allowAmbiguous: isStructuredArchiveDir(rel) });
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
