// The daily history keeps your words. What it does not keep (the chapters of a book, its pictures, the file it came
// from) may still be in a backup. The newest one that holds it whole gives it back.
import crypto from 'node:crypto';
import path from 'node:path';

import { readChapter, chapterIds } from './books.mjs';
import { isOnlineOnly, isSyncedFolder, statOrNull } from './files.mjs';

const parse = (buf) => { try { return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const hashOf = (meta) => (typeof meta?.sourceHash === 'string' && meta.sourceHash.trim() ? meta.sourceHash.trim().toLowerCase() : null);

/** The backups in your backup folder, newest first. One that is only in the cloud is left there: a look would fetch it. */
export async function backupsHere(base) {
  const { getBackupSettings, listBackups } = await import('../export/backup.mjs');
  const { folder } = await getBackupSettings(base).catch(() => ({}));
  if (!folder) return [];
  const here = [];
  for (const b of await listBackups(folder).catch(() => [])) {
    const stat = await statOrNull(b.path).catch(() => null);
    if (stat?.isFile() && !isOnlineOnly(stat, isSyncedFolder(folder))) here.push({ file: b.path, at: b.mtime });
  }
  return here;
}

/** What is asked of each backup, for several books at once: opening one reads the list of everything in it. */
export async function findInBackups(base, books, { backups, until = Infinity }) {
  const { openBackup } = await import('../export/backup.mjs');
  const found = new Map(books.map((b) => [b.dir, { from: {}, at: null }]));
  const open = new Set(books);
  for (const { file, at } of backups) {
    if (!open.size || Date.now() > until) break;
    const dirs = new Set([...open].map((b) => b.dir));
    let backup = null;
    try {
      backup = await openBackup(file, (rel) => dirs.has(rel.split('/', 2).join('/')));
      for (const book of [...open]) {
        const got = found.get(book.dir);
        const metaRel = `${book.dir}/meta.json`;
        const meta = backup.files.has(metaRel) ? parse(await backup.read(metaRel)) : null;
        // The same book: brought in from the same file. A newer edition under the old name has other words.
        if (!meta || (book.hash ? hashOf(meta) !== book.hash : !book.whole && hashOf(meta))) continue;
        if (book.whole) {
          const text = [...backup.files.keys()].filter((rel) => rel.startsWith(`${book.dir}/text/`));
          if (text.length < chapterIds(meta).length) continue;
          Object.assign(got, { whole: file, at });
          open.delete(book);
          continue;
        }
        for (const part of book.parts) {
          if (got.from[part.rel] || !backup.files.get(part.rel) || !(await isSound(backup, part, meta))) continue;
          got.from[part.rel] = file;
          got.at ||= at;
        }
        if (book.parts.every((p) => got.from[p.rel])) open.delete(book);
      }
    } catch { /* a backup that cannot be read holds nothing */ } finally {
      await backup?.close().catch(() => {});
    }
  }
  return found;
}

/**
 * The newest backup that holds each of these files whole, as `sound(path, bytes)` says. By path: { backup, at }. `left`
 * has those that there was no time to look for.
 */
export async function findFilesInBackups(rels, { backups, sound, until = Infinity }) {
  const { openBackup } = await import('../export/backup.mjs');
  const found = new Map();
  const open = new Set(rels);
  for (const { file, at } of backups) {
    if (!open.size) break;
    if (Date.now() > until) return { found, left: open };
    let backup = null;
    try {
      backup = await openBackup(file, (rel) => open.has(rel));
      for (const rel of backup.files.keys()) {
        const buf = await backup.read(rel).catch(() => null);
        if (!buf || !sound(rel, buf)) continue;
        found.set(rel, { backup: file, at });
        open.delete(rel);
      }
    } catch { /* a backup that cannot be read holds nothing */ } finally {
      await backup?.close().catch(() => {});
    }
  }
  return { found, left: new Set() };
}

/** One file as a backup has it, or null when the backup is no longer there. */
export async function readFromBackup(file, rel) {
  const { openBackup } = await import('../export/backup.mjs');
  let backup = null;
  try {
    backup = await openBackup(file, (one) => one === rel);
    return backup.files.has(rel) ? await backup.read(rel) : null;
  } catch {
    return null;
  } finally {
    await backup?.close().catch(() => {});
  }
}

async function isSound(backup, part, meta) {
  if (part.is === 'chapter') return readChapter(await backup.read(part.rel))?.id === part.textId;
  if (part.is === 'source') return (await backup.hash(part.rel)) === hashOf(meta);
  return (await backup.read(part.rel)).subarray(0, 16).some((b) => b !== 0);
}

/** Write what was found to `stage`: single files, or the whole folder of a book. */
export async function takeFromBackup(stage, file, dir, rels) {
  const { openBackup } = await import('../export/backup.mjs');
  const wanted = rels && new Set(rels);
  const backup = await openBackup(file, (rel) => (wanted ? wanted.has(rel) : rel.startsWith(`${dir}/`)));
  const out = [];
  try {
    for (const rel of backup.files.keys()) {
      const to = wanted ? path.join(stage, crypto.randomBytes(6).toString('hex')) : path.join(stage, ...rel.split('/').slice(2));
      out.push({ rel, file: to, put: await backup.copy(rel, to) });
    }
  } finally {
    await backup.close();
  }
  return out;
}
