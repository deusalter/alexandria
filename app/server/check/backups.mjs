// The daily history keeps your words. What it does not keep (the chapters of a book, its pictures, the file it came
// from) may still be in a backup. The newest one that holds it whole gives it back.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { chapterIds, coverFile, hashOf, isChapter, isSource, readChapter, sourceFile } from './books.mjs';
import { isFull, isOnlineOnly, isSyncedFolder, statOrNull } from './files.mjs';

const parse = (buf) => { try { return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const MOST_MORE = 100;
const holdsSomething = (buf) => buf.subarray(0, 16).some((b) => b !== 0);

/**
 * The backups in your backup folder, newest first, those of another archive after your own. One that is only in the
 * cloud is left there: a look would fetch it.
 */
export async function backupsHere(base) {
  const { getBackupSettings, listBackups } = await import('../export/backup.mjs');
  const { folder } = await getBackupSettings(base).catch(() => ({}));
  if (!folder) return [];
  const own = new Set((await listBackups(folder, { archiveDir: base }).catch(() => [])).map((b) => b.path));
  const here = [];
  for (const b of await listBackups(folder).catch(() => [])) {
    const stat = await statOrNull(b.path).catch(() => null);
    if (stat?.isFile() && !isOnlineOnly(stat, isSyncedFolder(folder))) here.push({ file: b.path, at: b.mtime });
  }
  return here.sort((a, b) => own.has(b.file) - own.has(a.file));
}

/**
 * What each book asked for can have from a backup, for several at once: opening one reads the list of everything in it.
 * A book whose folder is gone gets `whole`, the newest backup from which all of it can be read, or else the one that
 * lacks least: `lacks` of its parts, `without` the files that cannot be read there, `damaged`, the file it came from
 * when it is not as it was, and `details`, when the last day in the history has newer ones than the backup. Any other gets `from`, for each part the newest backup that has it as it was. When the time
 * is up one more book is finished, and the rest are `late`.
 */
export async function findInBackups(base, books, { backups, until = Infinity }) {
  const { openBackup } = await import('../export/backup.mjs');
  const found = new Map(books.map((b) => [b.dir, { from: {}, at: null }]));
  const open = new Set(books);
  const hurry = () => {
    if (Date.now() <= until) return;
    for (const b of [...open].slice(1)) { found.get(b.dir).late = true; open.delete(b); }
  };
  for (const { file, at } of backups) {
    hurry();
    if (!open.size) break;
    const dirs = new Set([...open].map((b) => b.dir));
    let backup = null;
    try {
      backup = await openBackup(file, (rel) => dirs.has(rel.split('/', 2).join('/')));
    } catch { continue; } // a backup that cannot be read holds nothing
    for (const book of [...open]) {
      hurry();
      if (!open.has(book)) continue;
      const got = found.get(book.dir);
      try {
        const metaRel = `${book.dir}/meta.json`;
        const meta = backup.files.has(metaRel) ? parse(await backup.read(metaRel)) : null;
        // The same book: brought in from the same file. A newer edition under the old name has other words.
        if (!meta || (book.hash !== undefined && hashOf(meta) !== book.hash)) continue;
        if (book.whole) {
          const { last } = book;
          const has = chapterIds(meta).length > 0;
          const newer = last && (has ? Date.parse(last.at) > new Date(at) && chapterIds(last.meta).length > 0 : true);
          const { rank, ...how } = await lackingIn(backup, book.dir, newer ? last.meta : meta);
          if (rank < (got.rank ?? Infinity)) Object.assign(got, { whole: file, at, rank, ...how, details: newer ? { obj: last.obj, sha: last.sha } : undefined });
          if (!rank) open.delete(book);
          continue;
        }
        for (const part of book.parts) {
          if (got.from[part.rel] || !backup.files.get(part.rel) || !(await isSound(backup, part, meta).catch(() => false))) continue;
          got.from[part.rel] = file;
          got.at ||= at;
        }
        if (book.parts.every((p) => got.from[p.rel])) open.delete(book);
      } catch { /* its details cannot be read there */ }
    }
    await backup.close().catch(() => {});
  }
  return found;
}

/**
 * The newest backup that holds each of these files whole, as `sound(path, bytes)` says. By path: { backup, at }. When the
 * time is up some more are finished, and `left` has the rest.
 */
export async function findFilesInBackups(rels, { backups, sound, until = Infinity }) {
  const { openBackup } = await import('../export/backup.mjs');
  const found = new Map();
  const open = new Set(rels);
  const left = new Set();
  for (const { file, at } of backups) {
    if (Date.now() > until) for (const rel of [...open].slice(MOST_MORE)) { left.add(rel); open.delete(rel); }
    if (!open.size) break;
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
  return { found, left };
}

/**
 * Notes as a backup has them, and the backup as a day of the history: which notes there were, and which of them agents
 * could read. A copy of it may be newer than what is in it, so the day in its name counts: that is the day in Greenwich.
 */
export async function dayOfBackup(file, rels) {
  const { openBackup } = await import('../export/backup.mjs');
  const RULES = 'privacy/exclusions.json';
  const day = Date.parse(`${/\d{4}-\d\d-\d\d/.exec(path.basename(file))?.[0]}T00:00:00Z`);
  const backup = await openBackup(file, (rel) => rel === RULES || rel.startsWith('memory/notes/'));
  try {
    const read = (rel) => backup.read(rel).catch(() => null);
    const files = await Promise.all([...backup.files.keys()].map(async (rel) => ({ path: rel, ...(rel === RULES ? { buf: await read(rel) } : {}) })));
    const notes = [];
    for (const rel of rels) if (backup.files.has(rel)) notes.push({ path: rel, buf: await read(rel) });
    return { record: { at: new Date(day || 0).toISOString(), files }, notes };
  } finally {
    await backup.close();
  }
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

/**
 * What a backup does not have of a whole book, or has only broken: every file of it is read. `rank` is nought when it
 * lacks nothing; a chapter counts for more than anything else.
 */
async function lackingIn(backup, dir, meta) {
  const order = chapterIds(meta);
  const ids = new Set(order);
  const total = ids.size;
  const placed = []; // by name, which chapter it is
  const wanted = new Set();
  const sound = new Set();
  const without = [];
  let damaged;
  const source = sourceFile(meta);
  for (const rel of backup.files.keys()) {
    if (!rel.startsWith(`${dir}/`)) continue;
    try {
      if (isChapter(rel)) {
        const chapter = readChapter(await backup.read(rel));
        if (chapter) for (const name of chapter.pictures) wanted.add(`${dir}/assets/${name}`);
        if (chapter) ids.delete(chapter.id);
        if (chapter && order.includes(chapter.id)) placed.push([path.posix.basename(rel), order.indexOf(chapter.id)]);
      } else if (isSource(rel)) {
        if (await backup.hash(rel) === hashOf(meta) || !hashOf(meta)) sound.add('source');
        else damaged = rel;
      } else if (rel.startsWith(`${dir}/assets/`) || rel === `${dir}/${coverFile(meta)}`) {
        if (holdsSomething(await backup.read(rel))) sound.add(rel);
        else wanted.add(rel);
      } else await backup.hash(rel);
    } catch {
      without.push(rel);
      if (!isChapter(rel)) wanted.add(isSource(rel) ? 'source' : rel);
    }
  }
  if (coverFile(meta)) wanted.add(`${dir}/${coverFile(meta)}`);
  if (source) wanted.add('source');
  placed.sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  const astray = placed.some(([, n], i) => i && n < placed[i - 1][1]);
  const others = [...wanted].filter((rel) => !sound.has(rel)).length + astray;
  let rank = ids.size * 1e6 + others;
  if (total && ids.size === total && !sound.has('source')) rank = Infinity; // nothing of its words
  else if (!total && source) rank += 1e12; // from a file, and yet without a chapter: its details lost them, most likely
  return { without, damaged, lacks: ids.size + others, rank };
}

async function isSound(backup, part, meta) {
  if (part.is === 'chapter') return readChapter(await backup.read(part.rel))?.id === part.textId;
  if (part.is === 'source') return (await backup.hash(part.rel)) === hashOf(meta);
  return holdsSomething(await backup.read(part.rel));
}

/**
 * Write what was found to `stage`: single files, or the whole folder of a book, `without` those that cannot be read. A
 * chapter by itself brings the pictures it shows that are no longer there.
 */
export async function takeFromBackup(stage, file, dir, rels, { without = [], base } = {}) {
  const { openBackup } = await import('../export/backup.mjs');
  const wanted = rels && new Set(rels);
  const backup = await openBackup(file, (rel) => (wanted ? wanted.has(rel) || rel.startsWith(`${dir}/assets/`) : rel.startsWith(`${dir}/`) && !without.includes(rel)));
  const out = [];
  try {
    if (!wanted) {
      for (const rel of backup.files.keys()) {
        const to = path.join(stage, ...rel.split('/').slice(2));
        out.push({ rel, file: to, put: await backup.copy(rel, to) });
      }
      return out;
    }
    const take = async (rel) => {
      const to = path.join(stage, crypto.randomBytes(6).toString('hex'));
      out.push({ rel, file: to, put: await backup.copy(rel, to) });
      return to;
    };
    const pictures = new Set();
    for (const rel of wanted) {
      if (!backup.files.has(rel)) continue;
      const to = await take(rel);
      if (isChapter(rel)) for (const name of readChapter(await fs.readFile(to))?.pictures || []) pictures.add(`${dir}/assets/${name}`);
    }
    for (const rel of pictures) {
      if (wanted.has(rel) || await statOrNull(path.join(base, ...rel.split('/')))) continue;
      if (backup.files.has(rel) && holdsSomething(await backup.read(rel).catch(() => Buffer.alloc(0)))) await take(rel).catch((err) => { if (isFull(err)) throw err; });
      if (out.at(-1)?.rel !== rel) out.push({ rel, lost: true });
    }
  } finally {
    await backup.close();
  }
  return out;
}
