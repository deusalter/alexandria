// One reading of the archive's plain files. It runs in a worker (see worker.mjs). It changes nothing but two things:
// an old unfinished save that is empty or the same as its file goes to the trash, and what was seen is written to
// .alexandria/check.json, so that the next reading opens only what changed.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { atomicWriteFile, moveToTrash } from '../fs-atomic.mjs';
import { classifyArchiveFile, isSyncTempFile, parsePlaceholderFilename } from '../sync/names.mjs';
import { hasWords, mend } from './mend.mjs';
import { nameFor } from './names.mjs';
import { UNFINISHED_RE, isOnlineOnly, isSyncedFolder, processIsGone, statOrNull, weighUnfinished } from './files.mjs';

export const STATE_REL = ['.alexandria', 'check.json'];
const RESTORE_MARKER = ['.trash', '.restore-in-progress.json'];
// Where an unfinished save goes when you set it aside. Nothing in the app reads this folder.
export const UNFINISHED_DIR = 'unfinished';
// The second name is for an archive that already has a file of yours called by the first.
export const ASIDE_DIRS = [UNFINISHED_DIR, `${UNFINISHED_DIR} saves`];
const MOST_BYTES = 32 * 1024 * 1024;
const RETRY_MS = 4000;
const ARRIVING_MS = 10 * 60 * 1000;
const SKIP_TOP = new Set(['.alexandria', '.trash', 'history', ...ASIDE_DIRS]);
const TEXT = new Set(['.md', '.markdown', '.txt']);
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const BLANK = Buffer.alloc(4);
const CACHES = ['connections-cache.json', 'connections-notes-cache.json', 'discoveries-index.json'];
const TRANSIENT_READ = new Set(['ENOENT', 'ENOTDIR', 'EBUSY', 'EAGAIN']);

// Sorted so that what may be lost comes first.
export const KINDS = {
  restore: { rank: 0, problem: 'Bringing back a backup stopped partway.', fix: { kind: 'open', label: 'Put it back', href: '#settings/backup' } },
  alone: { rank: 1, problem: 'Only an unfinished save of this is left.', many: 'Only unfinished saves of these are left.', fix: { kind: 'bring', label: 'Bring it back' } },
  unreadable: { rank: 2, problem: 'It cannot be read.', many: 'They cannot be read.', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  part: { rank: 2, problem: 'Part of it cannot be read.', many: 'Part of each cannot be read.', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  empty: { rank: 2, problem: 'It is empty.', many: 'They are empty.', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  blank: { rank: 2, problem: 'Part of it is blank, as if the writing stopped.', many: 'Part of each is blank, as if the writing stopped.', fix: { kind: 'open', label: 'Backups', href: '#settings/backup' } },
  differs: { rank: 3, problem: 'A second version of it was never finished saving.', many: 'A second version of each was never finished saving.', fix: { kind: 'keep', label: 'Set it aside' } },
};

export const byRisk = (a, b) => KINDS[a.code].rank - KINDS[b.code].rank || a.file.localeCompare(b.file);

export const itemId = (code, rel) => 'chk-' + crypto.createHash('sha256').update(`${code}\0${rel}`).digest('hex').slice(0, 16);

export function makeItem(code, rel, extra = {}) {
  const target = extra.target || rel;
  const name = path.posix.basename(target).replace(/\.(md|markdown|txt|json|jsonl)$/i, '');
  return {
    id: itemId(code, rel), code, file: rel, name, href: classifyArchiveFile(target).openRoute,
    problem: KINDS[code].problem, ...(KINDS[code].many ? { many: KINDS[code].many } : {}), fix: { ...KINDS[code].fix }, ...extra,
  };
}

export async function readState(archiveDir) {
  try {
    const state = JSON.parse(await fs.readFile(path.join(archiveDir, ...STATE_REL), 'utf8'));
    if (state?.version === 1 && state.files && Array.isArray(state.items)) return state;
  } catch { /* a cache: read everything again */ }
  return { version: 1, fullAt: 0, checkedAt: 0, files: {}, items: [] };
}

export const writeState = (archiveDir, state) => atomicWriteFile(path.join(archiveDir, ...STATE_REL), JSON.stringify(state) + '\n');

/** A page and its unfinished save, to be read side by side. Null once the unfinished save has changed or gone. */
export async function unfinishedPair(archiveDir, id) {
  const base = path.resolve(archiveDir);
  const item = (await readState(base)).items.find((i) => i.id === id && i.code === 'differs' && i.fix.kind === 'open');
  if (!item) return null;
  const [saved, other] = await Promise.all([statOrNull(path.join(base, item.target)), statOrNull(path.join(base, item.file))]);
  if (!saved || !other || other.size !== item.stamp[0] || other.mtimeMs !== item.stamp[1]) return null;
  return { item, saved, other };
}

/** What is wrong with these bytes: a code of KINDS, or nothing. Your own notes may be in any lettering. */
export function faultOf(rel, buf) {
  const ext = path.posix.extname(rel).toLowerCase();
  const yours = rel.startsWith('memory/notes/');
  if (TEXT.has(ext)) {
    if (buf.includes(BLANK) && !(buf[0] === 0xff && buf[1] === 0xfe) && !(buf[0] === 0xfe && buf[1] === 0xff)) return ['blank'];
    if (!yours) try { UTF8.decode(buf); } catch (e) { return ['unreadable', e.message]; }
    return null;
  }
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (ext === '.json') {
    if (!buf.length) return ['empty'];
    try { JSON.parse(text); return null; } catch (e) { return ['unreadable', e.message]; }
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    try { JSON.parse(lines[i]); } catch (e) { return ['part', `line ${i + 1}: ${e.message}`]; }
  }
  return null;
}

const isRead = (rel) => {
  const ext = path.posix.extname(rel).toLowerCase();
  return TEXT.has(ext) || ((ext === '.json' || ext === '.jsonl') && !rel.startsWith('memory/notes/'));
};

async function lookAt(abs, rel, stat) {
  if (stat.size > MOST_BYTES) return null;
  return faultOf(rel, await fs.readFile(abs));
}

/** A database is asked whether it is whole. False only when it answers that it is not. */
export function databaseIsSound(file) {
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return db.prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok';
  } catch (err) {
    return !(err?.errcode === 11 || err?.errcode === 26 || /malformed|not a database/i.test(String(err?.message)));
  } finally {
    try { db?.close(); } catch {}
  }
}

async function checkCaches(base, databases, inCloud) {
  const bad = { databases: [], files: [] };
  const sound = [];
  // A cache that is only in the cloud is left there: asking it anything would fetch it.
  const here = async (file) => {
    const stat = await statOrNull(file);
    return Boolean(stat) && !isOnlineOnly(stat, inCloud);
  };
  for (const file of databases) {
    if (!(await here(file))) continue;
    (databaseIsSound(file) ? sound : bad.databases).push(file);
  }
  for (const name of CACHES) {
    const file = path.join(base, '.alexandria', name);
    if (!(await here(file))) continue;
    try {
      JSON.parse(await fs.readFile(file, 'utf8'));
      sound.push(file);
    } catch {
      bad.files.push(file);
    }
  }
  // A copy set aside goes once its successor is there and whole. It is a cache, never your words.
  for (const file of sound) {
    for (const suffix of ['.aside', '-wal.aside', '-shm.aside']) await fs.rm(file + suffix, { force: true }).catch(() => {});
  }
  return bad;
}

// A file that cannot be read is offered back from the last day it was whole, when the history has one. What you can
// still read is never traded for it: a page with words in it is not offered, and a file of lines has only its broken
// lines made good.
async function offerEarlier(base, found, inCloud) {
  const now = new Map();
  for (const item of found) {
    if (!['unreadable', 'part', 'empty', 'blank'].includes(item.code)) continue;
    const buf = await fs.readFile(path.join(base, item.file)).catch(() => null);
    if (!buf || (TEXT.has(path.posix.extname(item.file).toLowerCase()) && hasWords(buf))) continue;
    const lines = item.code === 'part' && mend(buf, Buffer.alloc(0)).whole > 0;
    now.set(item.file, { item, buf, lines });
  }
  if (!now.size) return;
  const { findSoundVersions } = await import('../history/engine.mjs');
  const here = async (file) => {
    const stat = await statOrNull(file);
    return Boolean(stat) && !isOnlineOnly(stat, inCloud);
  };
  const sound = (rel, buf) => buf.length > 0 && !faultOf(rel, buf) && (!now.get(rel).lines || mend(now.get(rel).buf, buf).mended > 0);
  const earlier = await findSoundVersions(base, [...now.keys()], { sound, here }).catch(() => new Map());
  for (const [rel, { item, lines }] of now) {
    const was = earlier.get(rel);
    if (was) item.fix = { kind: 'restore', ...was, ...(lines ? { mend: true } : {}) };
  }
}

/**
 * Read the archive. `full` reads every file and asks the databases; otherwise only what changed since the last time,
 * and what was wrong then.
 */
export async function scanArchive(archiveDir, { full = false, databases = [], retryMs = RETRY_MS, now = Date.now(), synced } = {}) {
  const base = path.resolve(archiveDir);
  const inCloud = synced ?? (isSyncedFolder(base) || Boolean(await statOrNull(path.join(base, '.stfolder'))));
  const before = await readState(base);
  const files = {};
  const found = [];
  const doubtful = [];
  const restoring = Boolean(await statOrNull(path.join(base, ...RESTORE_MARKER)));

  async function walk(dir, prefix, onlyUnfinished = false) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const names = entries.map((e) => e.name);
    // Something beside it says a new copy is on its way.
    const arriving = (name) => names.some((n) => n !== name && n.includes(name) && /^(?:\.syncthing\.|~syncthing~)|\.(?:part|partial|crdownload|download)$/i.test(n));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && (onlyUnfinished || !(!prefix && SKIP_TOP.has(entry.name)))) {
          await walk(abs, rel, onlyUnfinished);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const unfinished = UNFINISHED_RE.exec(entry.name);
        if (unfinished) {
          if (restoring || arriving(unfinished[1])) continue;
          const it = await weighUnfinished(abs, { synced: inCloud, now });
          if (it?.kind === 'spare' && processIsGone(it.pid)) await moveToTrash(base, abs);
          else if (it?.kind === 'alone' || it?.kind === 'differs') {
            const target = prefix ? `${prefix}/${unfinished[1]}` : unfinished[1];
            const item = makeItem(it.kind, rel, { target, stamp: [it.stat.size, it.stat.mtimeMs] });
            // A page of words can be read side by side (the two-versions page); anything else is kept beside its file.
            if (it.kind === 'differs' && !onlyUnfinished && TEXT.has(path.extname(target).toLowerCase())) {
              item.fix = { kind: 'open', label: 'See both', href: '#versions/' + item.id };
            }
            found.push(item);
          }
          continue;
        }
        if (onlyUnfinished) continue;
        if (isSyncTempFile(entry.name) || parsePlaceholderFilename(entry.name) || !isRead(rel)) continue;
        const stat = await fs.lstat(abs);
        if (isOnlineOnly(stat, inCloud) || arriving(entry.name)) continue;
        const was = before.files[rel];
        const stamp = [stat.size, stat.mtimeMs];
        if (!full && was && was[0] === stamp[0] && was[1] === stamp[1] && !was[2]) {
          files[rel] = was;
          continue;
        }
        if (await lookAt(abs, rel, stat)) doubtful.push({ abs, rel });
        else files[rel] = [...stamp, 0];
      } catch (err) {
        // Busy or gone while being read: the next reading sees it.
        // Refused reads (EPERM, EACCES, disk I/O errors) are retried once and then listed.
        if (!onlyUnfinished && err && !TRANSIENT_READ.has(err.code) && isRead(rel)) doubtful.push({ abs, rel });
      }
    }
  }
  await walk(base, '');
  await walk(path.join(base, '.alexandria', 'undo'), '.alexandria/undo', true);
  await walk(path.join(base, 'history'), 'history', true);

  // Somebody may have been saving it: what failed is read once more.
  if (doubtful.length && retryMs > 0) await new Promise((done) => setTimeout(done, retryMs));
  for (const { abs, rel } of doubtful) {
    let stat = null;
    try {
      stat = await fs.lstat(abs);
    } catch (err) {
      if (!err || TRANSIENT_READ.has(err.code)) continue;
      found.push(makeItem('unreadable', rel, { detail: err.code ? `${err.code}: ${err.message}` : String(err.message || err) }));
      continue;
    }
    let fault = null;
    try {
      fault = await lookAt(abs, rel, stat);
    } catch (err) {
      if (!err || TRANSIENT_READ.has(err.code)) continue;
      fault = ['unreadable', err.code ? `${err.code}: ${err.message}` : String(err.message || err)];
    }
    if (fault && inCloud && now - stat.mtimeMs < ARRIVING_MS) continue; // still on its way; read again next time
    files[rel] = [stat.size, stat.mtimeMs, fault ? 1 : 0];
    if (fault) found.push(makeItem(fault[0], rel, { stamp: [stat.size, stat.mtimeMs], ...(fault[1] ? { detail: fault[1] } : {}) }));
  }

  if (restoring) found.push(makeItem('restore', RESTORE_MARKER.join('/'), { name: 'Your archive', href: '#settings/backup' }));

  await offerEarlier(base, found, inCloud);
  await Promise.all(found.filter((i) => i.code !== 'restore').map(async (item) => {
    const named = await nameFor(base, item, inCloud).catch(() => null);
    if (named) Object.assign(item, typeof named === 'string' ? { name: named } : named);
  }));

  const since = new Map(before.items.map((i) => [i.id, i.since]));
  const items = found.map((i) => ({ ...i, since: since.get(i.id) || new Date(now).toISOString() })).sort(byRisk);

  const caches = full ? await checkCaches(base, databases, inCloud) : { databases: [], files: [] };
  const state = { version: 1, fullAt: full ? now : before.fullAt, checkedAt: now, files, items };
  await writeState(base, state);
  return { items, fullAt: state.fullAt, checkedAt: now, changed: items.map((i) => i.id).join() !== before.items.map((i) => i.id).join(), caches };
}
