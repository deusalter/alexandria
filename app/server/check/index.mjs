// The archive checks itself: at start it reads what changed, once a week, when you are not working, it reads
// everything and asks its caches whether they are whole. It lists what needs you and offers one thing to do.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { getActiveArchiveIndex, notifyArchiveChanged } from '../archive.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { atomicWriteFile, lastWritten, moveToTrash, renameWithRetry, todayIso, writeOver } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { addLeftOut } from '../import/left-out.mjs';
import { closeNoteIndex, noteIndexDbPath, syncNoteIndex } from '../notes/index-db.mjs';
import { noteOwnAppFile } from '../sync/folder-arrival.mjs';
import { dayOfBackup, readFromBackup } from './backups.mjs';
import { partsStand } from './books.mjs';
import { checkSave, isFull, sameSave, saveStamp, statOrNull } from './files.mjs';
import { readOlderLetters } from './letters.mjs';
import { mend } from './mend.mjs';
import { dayName } from './names.mjs';
import { clearStaging } from './rebuild.mjs';
import { joinWritten, MARKS, marksIn, marksOf } from './spoiled.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';
import { ASIDE_DIRS, byRisk, pendingSettings, readState, writeState } from './scan.mjs';

const START_MS = 3000;
const BUSY_MS = 2000;
const LOOK_MS = 30 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const IDLE_MS = 5 * 60 * 1000;

const archives = new Map();

function of(archiveDir) {
  const key = path.resolve(archiveDir);
  let a = archives.get(key);
  if (!a) archives.set(key, (a = { dir: key, queue: Promise.resolve(), worker: null, running: 0, timers: [], activeAt: 0, undo: new Map(), asked: new Set(), stopped: false, isBusy: null, unwritten: null }));
  return a;
}

/** The list as it was last read or changed. What a full disk would not take is kept here until there is room. */
const stateOf = async (a) => a.unwritten || readState(a.dir);
async function keepState(a, state) {
  a.unwritten = await writeState(a.dir, state).then(() => null, () => state);
}

/** Everything that reads or writes the list waits its turn. */
function inTurn(a, work) {
  const next = a.queue.then(work);
  a.queue = next.catch(() => {});
  return next;
}

function inWorker(a, options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { archiveDir: a.dir, options } });
    a.worker = worker;
    let answer = null;
    worker.on('message', (m) => { answer = m; });
    worker.on('error', reject);
    worker.on('exit', () => {
      a.worker = null;
      if (answer?.result) resolve(answer.result);
      else reject(new Error(answer?.error || 'The check was stopped.'));
    });
  });
}

const databasesOf = (dir) => [getActiveArchiveIndex(dir)?.dbPath, noteIndexDbPath(dir)].filter((p) => p && p !== ':memory:');

async function setAside(file) {
  for (const suffix of ['', '-wal', '-shm']) {
    await fs.rename(file + suffix, `${file}${suffix}.aside`).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  }
}

/** A broken cache is set aside, not deleted, and built again from your files. */
async function rebuild(dir, caches) {
  for (const file of caches.files) await setAside(file).catch(() => {});
  for (const file of caches.databases) {
    const index = getActiveArchiveIndex(dir);
    if (index && !index.closed && path.resolve(index.dbPath) === path.resolve(file)) {
      index._recoverFromCorruption();
      await index.sync({ force: true }).catch(() => {});
    } else if (path.resolve(file) === path.resolve(noteIndexDbPath(dir))) {
      await closeNoteIndex(dir);
      await setAside(file).catch(() => {});
      await syncNoteIndex(dir).catch(() => {});
    }
  }
}

/** What the app itself wrote last in this archive, by path (see joinWritten in spoiled.mjs). */
function ownWritten(dir) {
  const own = {};
  for (const [file, { stamp, when, buf, were }] of lastWritten()) {
    const rel = path.relative(dir, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
    own[rel.split(path.sep).join('/')] = [...stamp, when, ...(buf ? [marksIn(buf).map((m) => m.id), Object.fromEntries(were)] : [])];
  }
  return own;
}

function say(dir, items) {
  if (items.length) broadcastArchiveChange(dir, [{ kind: 'check', action: 'issues', count: items.length }]);
}

export function runCheck(archiveDir, { full = false, retryMs, synced } = {}) {
  const a = of(archiveDir);
  a.stopped = false;
  a.stopping = null;
  a.running++;
  return inTurn(a, async () => {
    if (a.stopped) throw new Error('The check was stopped.');
    const own = ownWritten(a.dir);
    const result = await inWorker(a, { full, retryMs, synced, own, pending: await a.pending, last: a.unwritten, databases: full ? databasesOf(a.dir) : [] });
    a.unwritten = result.state || null;
    const later = ownWritten(a.dir);
    if (Object.keys(later).some((rel) => later[rel][2] !== own[rel]?.[2])) await putWritten(a);
    await rebuild(a.dir, result.caches);
    if (result.changed) say(a.dir, result.items);
    if (result.again && !a.stopped) a.timers.push(setTimeout(() => runCheck(a.dir).catch(() => {}), result.again).unref());
    return result;
  }).finally(() => { a.running--; });
}

/** Claim a notice once, even when two views ask together or the next start has a new port. */
export function claimNotices(archiveDir, ids) {
  const a = of(archiveDir);
  return inTurn(a, async () => {
    const state = await stateOf(a);
    const wanted = new Set(Array.isArray(ids) ? ids : []);
    const fresh = state.items.filter(i => !i.notified && wanted.has(i.id));
    for (const i of fresh) i.notified = true;
    if (fresh.length) await keepState(a, state);
    return fresh.map(i => i.id);
  });
}

function unchangedPair(dir, item) {
  checkSave(dir, path.join(dir, item.file), path.join(dir, item.target), item.stamp, item.targetStamp);
}

const unchanged = (stat, stamp) => Boolean(stat && stamp && stat.size === stamp[0] && stat.mtimeMs === stamp[1]);

// An entry is still true while its file is as it was read, or still gone. A stopped restore has only its marker to be
// there or not.
async function stillStands(dir, item) {
  if (item.target) {
    try { unchangedPair(dir, item); return true; } catch { return false; }
  }
  if (item.code === 'book') return partsStand(dir, item);
  if (item.code === 'past') return true; // read anew with every reading
  const stat = await statOrNull(path.join(dir, item.file));
  if (item.code === 'gone') return !stat;
  return item.stamp ? unchanged(stat, item.stamp) : Boolean(stat);
}

/** The list as it stands: an entry whose file has since changed is read again, not shown as it was. */
export async function getCheck(archiveDir) {
  const a = of(archiveDir);
  const state = await stateOf(a);
  const items = [];
  for (const item of state.items) {
    if (await stillStands(a.dir, item)) items.push(item);
  }
  if ((!state.checkedAt || items.length !== state.items.length) && !a.running) runCheck(a.dir).catch(() => {});
  return { items: items.map(shown), checkedAt: state.checkedAt ? new Date(state.checkedAt).toISOString() : null, checking: a.running > 0 };
}

// When an earlier copy is from is said as it is today, not as it was when the file was read.
function shown({ stamp, targetStamp, dir, parts, meta, untried, stays, source, whole, hash, ids, more, ...item }) {
  const own = item.fix.kind === 'book' && !item.fix.at;
  if (own) return { ...item, fix: { kind: 'book', label: parts.every((p) => p.why === 'moved' && !p.lost) ? 'Put them in order' : item.fix.rels.length === 1 ? 'Bring it back' : 'Bring them back' } };
  if (item.fix.kind !== 'restore' && item.fix.kind !== 'book') return item;
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const y = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  const at = new Date(item.fix.at || NaN);
  const time = Number.isNaN(at.getTime()) ? '' : ` ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const day = item.fix.day || todayIso(at);
  const when = (day === todayIso() ? 'today' : day === y ? 'yesterday' : dayName(day)) + time;
  return { ...item, fix: item.fix.mend ? { kind: 'restore', mend: true, label: `Mend from ${when}` } : { kind: item.fix.kind, label: `Bring back, ${when}` } };
}

/** Move a file without ever writing over another. */
async function moveBeside(from, to) {
  try {
    await fs.link(from, to);
  } catch (err) {
    if (err.code === 'EEXIST' || err.code === 'ENOENT') throw err;
    if (await statOrNull(to)) throw Object.assign(new Error('There is a file there already.'), { code: 'EEXIST' });
    await fs.rename(from, to); // a folder that cannot link
    return;
  }
  await fs.unlink(from); // the words are at `to`, under the second name of the same file
}

// A place of its own, under the path the file has. Beside its file, the app would read it as one more.
async function asideName(dir, rel) {
  let aside = ASIDE_DIRS[0];
  const own = await statOrNull(path.join(dir, aside));
  if (own && !own.isDirectory()) aside = ASIDE_DIRS[1];
  const to = path.join(dir, aside, rel);
  const { dir: folder, name, ext } = path.parse(to);
  await fs.mkdir(folder, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(folder, `${name}${n > 1 ? ' ' + n : ''}${ext}`);
    if (!(await statOrNull(file))) return file;
  }
}

/** Where what is gone is kept in the list of what is gone. A whole book is known by its details. */
const goneAt = (item) => (item.whole ? `${item.dir}/meta.json` : item.file);

const DOABLE = new Set(['bring', 'use', 'keep', 'restore', 'book', 'letters']);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// The rest of the app takes turns to write these files, and so does bringing one back: a mark saved in that very
// instant would otherwise be written over.
function inItsTurn(dir, rel, work) {
  const [top, second] = rel.split('/');
  const scope = top === 'books' ? `book:${second}` : top === 'notes' ? 'notes' : top === 'manuscripts' ? `manuscript::${second}` : top === 'memory' && second === 'yours' ? 'memory::yours' : rel === 'state.json' ? 'state' : null;
  return scope ? enqueueWrite(archiveQueueKey(dir, scope), work) : work();
}

/** Rules that keep notes from agents follow a note when it moves. One that comes back to an old place may need its own. */
async function keepPrivate(dir, items) {
  const days = new Map(); // the days and the backups they come from, each with its notes
  for (const { file, fix } of items) {
    if (fix.kind !== 'restore' || !file.startsWith('memory/notes/')) continue;
    const from = fix.backup || fix.versionId;
    days.set(from, [...(days.get(from) || []), file]);
  }
  if (!days.size) return [];
  const { loadPageVersionBytes, readAllSnapshotManifests } = await import('../history/engine.mjs');
  const { keepNotesPrivate, notesToKeepPrivate } = await import('../history/restore-privacy.mjs');
  const kept = [];
  const records = new Map((await readAllSnapshotManifests(dir)).map((r) => [`snap:${r.id}`, r]));
  for (const [from, rels] of days) {
    let record = records.get(from);
    let notes = [];
    if (record) notes = await Promise.all(rels.map(async (rel) => ({ path: rel, buf: (await loadPageVersionBytes(dir, rel, from).catch(() => null))?.buf })));
    else ({ record, notes } = await dayOfBackup(from, rels).catch(() => ({ notes: [] }))); // how private it was that day, the backup says itself
    // One that is still there has none of its words any more: it comes back as if it had been gone. What cannot be read here may be read a moment later, so it is in the list too.
    const back = rels.map((rel) => ({ path: rel, existedBefore: false, buf: record && notes.find((n) => n.path === rel)?.buf }));
    kept.push(...await notesToKeepPrivate(dir, record || { files: [] }, back));
  }
  if (kept.length) await keepNotesPrivate(dir, kept);
  return kept;
}

/** The parts of a book, read again from its own file by the worker, each put in its place. */
async function makeWhole(a, item, made) {
  return inItsTurn(a.dir, item.dir, async () => {
    if (!made?.some((m) => !m.lost) || !(await partsStand(a.dir, item))) return null;
    const parts = [];
    let failure = null;
    for (const { rel, file, put } of made.filter((m) => !m.lost)) {
      const to = path.join(a.dir, ...rel.split('/'));
      try {
        let kept = null;
        if (item.parts.find((p) => p.rel === rel)?.stamp) {
          kept = await writeOver(a.dir, to, () => renameWithRetry(file, to));
        } else {
          await fs.mkdir(path.dirname(to), { recursive: true });
          await moveBeside(file, to);
        }
        parts.push({ rel, put, kept });
      } catch (err) {
        failure = err;
      }
    }
    if (!parts.length) throw failure;
    return { item, parts, kept: parts.some((p) => p.kept), left: [...item.parts, ...made.filter((m) => m.lost)].filter((p) => !parts.some((d) => d.rel === p.rel)).length };
  });
}

/** That the file a book came from is damaged was found by reading all of it: it is known until it is read again. */
async function damagedSource(dir, rel) {
  const stat = rel && await statOrNull(path.join(dir, ...rel.split('/')));
  return stat ? { stamp: [stat.size, stat.mtimeMs].join(), ok: false, at: Date.now() } : null;
}

/** A book whose folder was gone, put back in one move. */
async function putBookBack(a, item, made) {
  return inItsTurn(a.dir, item.dir, async () => {
    if (!made?.files?.length || !(await stillStands(a.dir, item))) return null;
    const to = path.join(a.dir, ...item.dir.split('/'));
    await fs.mkdir(path.dirname(to), { recursive: true });
    await renameWithRetry(made.folder, to);
    return { item, folder: to, parts: made.files.map(({ rel, put }) => ({ rel, put })), left: item.fix.lacks || 0, damaged: await damagedSource(a.dir, item.fix.damaged) };
  });
}

/** Takes the parts away again, when none of them changed since. */
async function unmakeWhole(dir, { item, parts, folder }) {
  return inItsTurn(dir, item.dir, async () => {
    if (folder && (await fs.readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])).filter((e) => !e.isDirectory()).length !== parts.length) return null;
    for (const { rel, put } of parts) {
      const now = await fs.readFile(path.join(dir, rel)).catch(() => null);
      if (!now || sha(now) !== put) return null;
    }
    if (folder) {
      await moveToTrash(dir, folder);
      return item;
    }
    const stamps = new Map();
    for (const { rel, kept } of parts) {
      const at = path.join(dir, rel);
      if (!kept) { await moveToTrash(dir, at); continue; }
      await atomicWriteFile(at, await fs.readFile(kept));
      const stat = await fs.lstat(at);
      stamps.set(rel, [stat.size, stat.mtimeMs]);
    }
    return { ...item, parts: item.parts.map((p) => (stamps.has(p.rel) ? { ...p, stamp: stamps.get(p.rel) } : p)) };
  });
}

// One entry's one thing, and what it takes to take it back. Null when the file is no longer as it was listed.
async function act(a, item, made, aside) {
  const from = path.join(a.dir, item.file);
  if (!(await stillStands(a.dir, item))) return null;
  if (item.fix.kind === 'book') return item.fix.whole ? putBookBack(a, item, made) : makeWhole(a, item, made);
  if (item.fix.kind === 'restore') {
    const { isThereAgain, loadPageVersionBytes, readHistoryObject } = await import('../history/engine.mjs');
    const { buf, meta } = item.fix.backup ? { buf: await readFromBackup(item.fix.backup, item.file) } : (await loadPageVersionBytes(a.dir, item.file, item.fix.versionId).catch(() => null)) || {};
    if (!buf) return null; // that day or that backup has since been let go: the next reading offers another
    const put = () => inItsTurn(a.dir, item.file, async () => {
      let next = buf;
      let left = 0;
      if (item.code === 'gone') {
        const beforeRename = async () => { if (await statOrNull(from)) throw Object.assign(new Error('It is there again.'), { statusCode: 409 }); };
        try {
          await atomicWriteFile(from, next, 'utf8', { beforeRename });
        } catch (err) {
          if (err.statusCode === 409) return null;
          throw err;
        }
        await isThereAgain(a.dir, item.file, meta?.at);
        return { item, from, put: sha(next) };
      }
      if (item.fix.mend) {
        // What is there now is mended, with whatever was written to it since it was listed.
        const made = mend(await fs.readFile(from), buf, item.fix.ids);
        ({ text: next, left } = made);
        let { mended } = made;
        let letGo = 0; // days that are no longer kept
        for (const day of item.more || []) { // marks that only an older day has
          const was = await readHistoryObject(a.dir, day.obj, day.sha).catch(() => null);
          const more = was && mend(next, was, day.ids);
          if (more) { next = more.text; left = more.left; mended += more.mended; } else letGo++;
        }
        if (!mended) return null;
        left += letGo;
      } else if (!unchanged(await statOrNull(from), item.stamp)) return null;
      const kept = await writeOver(a.dir, from, () => atomicWriteFile(from, next));
      return { item, from, kept, put: sha(next), left };
    });
    // A list of chapters may come back with other numbers than they have.
    return /^manuscripts\/[^/]+\/manuscript\.json$/i.test(item.file) ? (await import('../history/restore-privacy.mjs')).withChaptersClosed(a.dir, item.file, buf, put) : put();
  }
  if (item.fix.kind === 'letters') {
    return inItsTurn(a.dir, item.file, async () => {
      const text = unchanged(await statOrNull(from), item.stamp) && readOlderLetters(await fs.readFile(from))?.text;
      if (!text) return null;
      const kept = await writeOver(a.dir, from, () => atomicWriteFile(from, text));
      return { item, from, kept, put: sha(Buffer.from(text)) };
    });
  }
  if (!aside && item.fix.kind === 'use') {
    if (item.target !== 'state.json') return null;
    return inItsTurn(a.dir, item.target, async () => {
      if (!(await stillStands(a.dir, item))) return null;
      const to = path.join(a.dir, item.target);
      const put = sha(await fs.readFile(from));
      const kept = await writeOver(a.dir, to, () => renameWithRetry(from, to, { lastLook: () => unchangedPair(a.dir, item) }));
      return { item, from, to, kept, put };
    });
  }
  const to = !aside && item.fix.kind === 'bring' ? path.join(a.dir, item.target) : await asideName(a.dir, item.target);
  if (!(await stillStands(a.dir, item))) return null;
  try {
    await moveBeside(from, to);
  } catch (err) {
    if (err.code === 'EEXIST') return null;
    throw err;
  }
  return { item, from, to, dir: a.dir, aside };
}

// The reverse, when nothing was written there since.
async function unact(dir, was) {
  if (was.parts) return unmakeWhole(dir, was);
  if (was.item.code === 'gone') {
    return inItsTurn(dir, was.item.file, async () => {
      const now = await fs.readFile(was.from).catch(() => null);
      if (!now || sha(now) !== was.put) return null;
      await moveToTrash(dir, was.from);
      return was.item;
    });
  }
  if (was.kept && was.item.fix.kind === 'use') {
    return inItsTurn(dir, was.item.target, async () => {
      const now = await statOrNull(was.to);
      if (!now?.isFile() || await statOrNull(was.from) || sha(await fs.readFile(was.to)) !== was.put) return null;
      const old = await fs.readFile(was.kept);
      if (!sameSave(was.to, saveStamp(now))) return null;
      await fs.link(was.to, was.from);
      const stamp = saveStamp(await fs.lstat(was.from));
      await atomicWriteFile(was.to, old, 'utf8', { lastLook: () => checkSave(dir, was.from, was.to, stamp, stamp) });
      return { ...was.item, stamp: saveStamp(await fs.lstat(was.from)), targetStamp: saveStamp(await fs.lstat(was.to)) };
    });
  }
  if (was.kept) {
    return inItsTurn(dir, was.item.file, async () => {
      const now = await fs.readFile(was.from).catch(() => null);
      if (!now || sha(now) !== was.put) return null;
      await atomicWriteFile(was.from, await fs.readFile(was.kept));
      const stat = await fs.lstat(was.from);
      return { ...was.item, stamp: [stat.size, stat.mtimeMs] };
    });
  }
  if (!unchanged(await statOrNull(was.to), was.item.stamp)) return null;
  await fs.mkdir(path.dirname(was.from), { recursive: true }); // its folder may have been removed since
  await moveBeside(was.to, was.from);
  return { ...was.item, stamp: saveStamp(await fs.lstat(was.from)) };
}

// The rest of the app hears of a file that was written over.
async function tell(a, done) {
  const books = done.filter((d) => d.parts).map((d) => d.item.dir);
  if (books.length) await notifyArchiveChanged(a.dir, books).catch(() => {});
  const restored = done.filter((d) => d.put);
  if (!restored.length) return;
  const index = getActiveArchiveIndex(a.dir);
  if (index && !index.closed) await index.sync({ force: true }).catch(() => {});
  const restoredNotes = restored
    .filter((d) => d.item.file.startsWith('memory/notes/'))
    .map((d) => d.item.file.slice('memory/notes/'.length));
  if (restoredNotes.length) {
    await noteOwnAppFile(a.dir, restoredNotes).catch(() => {});
    await syncNoteIndex(a.dir).catch(() => {});
  }
  notifyArchiveChanged(a.dir, { changes: restored.map((d) => ({ kind: 'history', action: 'restored-page', relPath: d.item.file, mode: 'replace' })) });
}

function said(done, asked) {
  if (asked === 1) {
    const [{ item, to, dir, left, parts, kept }] = done;
    if (parts) return `${left ? 'Part of it is back; the rest is still listed.' : item.whole || item.parts.length === 1 ? 'It is back.' : 'They are back.'}${kept ? ' What was there is in the trash.' : ''}`;
    if (done[0].aside || item.fix.kind === 'keep') return `It is in the ${path.relative(dir, to).split(path.sep)[0]} folder of your archive.`;
    if (item.fix.kind === 'use') return 'Settings restored. The previous copy is in the trash.';
    if (item.fix.kind === 'letters') return 'Its letters can be read again. The old file is in the trash.';
    if (item.fix.mend) return left ? 'Part of it is mended; the rest is still listed. The old file is in the trash.' : 'It is mended. The broken one is in the trash.';
    return item.fix.kind === 'restore' && item.code !== 'gone' ? 'It is back. The broken one is in the trash.' : 'It is back.';
  }
  const left = asked - done.length;
  const partly = done.filter((d) => d.left).length;
  const whole = done.length - partly;
  const books = done.every((d) => d.parts);
  const how = books ? 'mended' : done.every((d) => d.item.fix.mend || d.item.fix.kind === 'letters') ? 'mended' : 'back';
  const told = [whole && `${whole.toLocaleString('en')} ${books ? 'book' : 'file'}${whole === 1 ? ' is' : 's are'} ${how}.`, partly && `Part of ${partly.toLocaleString('en')} ${whole ? 'more' : books ? 'books' : 'files'} is ${how}; the rest is still listed.`].filter(Boolean).join(' ');
  return `${told}${left ? ` ${left.toLocaleString('en')} could not be, and ${left === 1 ? 'is' : 'are'} still listed.` : ''}${done.every((d) => d.kept) ? (books ? ' What was there is in the trash.' : ' The broken ones are in the trash.') : ''}`;
}

/** The line goes, so what it said of a book is said once more: it is so in the Reader too. */
function leftSo(items) {
  if (items.length === 1) return `Left as it is.${items[0].stays ? ` ${items[0].stays}` : ''}`;
  return `Left as they are.${items.some((i) => i.stays) ? ` What is missing from them stays missing${items.some((i) => i.stays?.endsWith(' in the Reader.')) ? ' in the Reader' : ''}.` : ''}`;
}

/** Marks you left as they are stay so, whatever else is written to their file. */
function leaveMarks(state, item, leave) {
  const ids = marksOf(item);
  if (!MARKS.test(item.file)) return;
  const others = (state.leftMarks?.[item.file] || []).filter((id) => !ids.includes(id));
  state.leftMarks = { ...state.leftMarks, [item.file]: leave ? [...others, ...ids] : others };
}

/** Do the one thing offered for an entry (or for several at once), or take back what was just done. */
export async function resolveCheck(archiveDir, body) {
  const a = of(archiveDir);
  const ids = Array.isArray(body?.ids) ? body.ids : typeof body?.id === 'string' ? [body.id] : [];
  if (typeof body?.undo !== 'string' && (!ids.length || !ids.every((id) => typeof id === 'string'))) throw httpError(400, 'Say which entry.');
  return inTurn(a, async () => {
    const state = await stateOf(a);
    if (typeof body.undo === 'string') {
      const back = [];
      const done = [];
      const stuck = []; // could not be moved just now: they can be taken back later
      let failure = null;
      for (const was of a.undo.get(body.undo) || []) {
        try {
          const item = was.leftSo ? was.item : await unact(a.dir, was);
          if (was.leftSo) { delete state.left?.[was.item.id]; leaveMarks(state, was.item, false); }
          if (item) { back.push(item); done.push(was); }
        } catch (err) {
          failure = err;
          stuck.push(was);
        }
      }
      if (!back.length) {
        if (failure) throw plainly(failure);
        throw await changedSince(a, state);
      }
      const rules = done.filter((d) => d.madePrivate).map((d) => d.item.file);
      if (rules.length) await (await import('../history/restore-privacy.mjs')).forgetRestoreRules(a.dir, rules);
      if (stuck.length) a.undo.set(body.undo, stuck);
      else a.undo.delete(body.undo);
      // Undo put these into the trash, not you: they are still gone.
      for (const was of done) if (was.known) state.gone = { ...state.gone, [goneAt(was.item)]: { ...was.known, after: Date.now() + 1 } };
      for (const was of done) {
        // It is as spoiled as it was. The copy that was made of it in the trash is not your doing.
        const item = was.spoiled && back.find((i) => i.id === was.item.id);
        if (item) state.spoiled = { ...state.spoiled, [item.file]: { ...was.spoiled, stamp: item.stamp, after: Date.now() + 1 } };
      }
      for (const item of back) {
        const proof = await damagedSource(a.dir, item.parts?.find((p) => p.is === 'source' && p.why === 'broken')?.rel);
        if (proof) state.books = { ...state.books, [item.dir]: { ...state.books?.[item.dir], proof } };
      }
      state.items = [...state.items.filter((i) => !back.some((b) => b.id === i.id || (b.whole && `${i.file}/`.startsWith(`${b.dir}/`)))), ...back].sort(byRisk);
      state.written = joinWritten(state.written, ownWritten(a.dir));
      await keepState(a, state);
      await tell(a, done);
      const words = stuck.length ? `Taken back, but for ${stuck.length.toLocaleString('en')}.` : 'Taken back.';
      return { items: state.items.map(shown), done: words, undo: stuck.length ? body.undo : null };
    }
    const wanted = new Set(ids);
    const items = state.items.filter((i) => wanted.has(i.id) && (body.leave === true ? i.leave : body.aside === true ? i.aside : DOABLE.has(i.fix.kind)));
    if (!items.length) throw httpError(404, 'There is nothing to do for that entry.');
    const token = crypto.randomBytes(8).toString('hex');
    if (body.leave === true) {
      state.left = { ...state.left, ...Object.fromEntries(items.map((i) => [i.id, i.stamp || 0])) };
      for (const item of items) leaveMarks(state, item, true);
      state.items = state.items.filter((i) => !items.includes(i));
      await keepState(a, state);
      a.undo.set(token, items.map((item) => ({ item, leftSo: true })));
      return { items: state.items.map(shown), done: leftSo(items), undo: token };
    }
    const done = [];
    let failure = null;
    const madePrivate = new Set(await keepPrivate(a.dir, items).catch((err) => { throw plainly(err); })); // before any of them can be read
    const books = items.filter((i) => i.fix.kind === 'book');
    const made = books.length ? await inWorker(a, { books: books.map((i) => ({ dir: i.dir, rels: i.fix.rels, from: i.fix.from, whole: i.fix.whole, without: i.fix.without, details: i.fix.details })) }) : [];
    for (const item of items) {
      // One that will not be written (held open by another program, say) stays listed; the rest keep their Undo.
      try {
        const did = await act(a, item, partsFor(made[books.indexOf(item)]), body.aside === true);
        if (did) done.push({ ...did, ...(madePrivate.has(item.file) ? { madePrivate: true } : {}), ...(item.code === 'gone' ? { known: state.gone?.[goneAt(item)] } : {}), ...(state.spoiled?.[item.file] ? { spoiled: state.spoiled[item.file] } : {}) });
        if (did?.damaged) state.books = { ...state.books, [item.dir]: { proof: did.damaged } };
      } catch (err) {
        failure = err;
      }
    }
    if (books.length) await clearStaging(a.dir);
    const without = [...madePrivate].filter((rel) => !done.some((d) => d.item.file === rel));
    if (without.length) await (await import('../history/restore-privacy.mjs')).forgetRestoreRules(a.dir, without).catch(() => {});
    // A backup or a file that no longer gives what it gave is looked at anew, and passed over.
    const failed = items.filter((i) => (i.fix.kind === 'book' || i.fix.backup) && !done.some((d) => d.item === i));
    for (const item of failed) item.untried = true;
    if (!done.length) {
      if (failed.length) await keepState(a, state);
      if (failure) throw plainly(failure);
      throw await changedSince(a, state);
    }
    a.undo.set(token, done);
    state.items = state.items.filter((i) => !done.some((d) => d.item.id === i.id));
    state.written = joinWritten(state.written, ownWritten(a.dir));
    await keepState(a, state);
    await tell(a, done);
    if (done.some((d) => d.left) || failed.length) setImmediate(() => runCheck(a.dir).catch(() => {})); // what is still broken is listed again
    return { items: state.items.map(shown), done: `${said(done, items.length)}${isFull(failure) ? ' The disk is full.' : ''}`, undo: token };
  });
}

/** A page and its unfinished save, to be read side by side. Null once the unfinished save has changed or gone. */
export async function unfinishedPair(archiveDir, id) {
  const a = of(archiveDir);
  const item = (await stateOf(a)).items.find((i) => i.id === id && i.code === 'differs' && i.fix.kind === 'open');
  if (!item || !(await stillStands(a.dir, item))) return null;
  const [saved, other] = await Promise.all([statOrNull(path.join(a.dir, item.target)), statOrNull(path.join(a.dir, item.file))]);
  if (!saved || !other || other.size !== item.stamp[0] || other.mtimeMs !== item.stamp[1]) return null;
  return { item, saved, other };
}

/** What the worker made for a book, or the reason why it made nothing. */
function partsFor(made) {
  if (made?.full) throw httpError(507, FULL);
  return made;
}

const FULL = 'The disk is full. Nothing was changed. Make some room, then try again.';
const plainly = (err) => (isFull(err) ? httpError(507, FULL) : err);

// Already in turn: the list is at hand, and asking for it again would wait on ourselves.
async function changedSince(a, state) {
  const err = httpError(409, 'It changed since it was listed.');
  err.items = [];
  for (const item of state.items) {
    if (await stillStands(a.dir, item)) err.items.push(shown(item));
  }
  if (!a.running) setImmediate(() => runCheck(a.dir).catch(() => {}));
  return err;
}

/**
 * Books that came in with an earlier version get the chapters it left out: a few books now, the next a little later, and
 * without a word. `dirs`: only these. Resolves to the books that were given something.
 */
export async function bringLeftOut(archiveDir, { dirs = null } = {}) {
  const a = of(archiveDir), given = [];
  const later = () => { if (!a.stopped) a.timers.push(setTimeout(() => bringLeftOut(a.dir).catch(() => {}), BUSY_MS).unref()); };
  if (!dirs && a.isBusy?.()) { later(); return given; }
  const more = await inTurn(a, async () => {
    if (a.stopped) return false;
    const looked = await inWorker(a, { leftOut: { dirs, skip: [...a.asked] } });
    for (const dir of [...looked.unsure, ...looked.found.map((it) => it.dir)]) a.asked.add(dir); // once is enough until the next start
    for (const it of looked.found) if (await inItsTurn(a.dir, it.dir, () => addLeftOut(a.dir, it)).catch(() => false)) given.push(it.dir);
    if (given.length) await notifyArchiveChanged(a.dir, given).catch(() => {});
    return looked.more;
  });
  if (more) later();
  return given;
}

/** You did something: the full reading waits. */
export function noteCheckActivity(archiveDir) {
  of(archiveDir).activeAt = Date.now();
}

export function startCheckScheduler(archiveDir, { isBusy = () => false } = {}) {
  const a = of(archiveDir);
  a.stopped = false;
  a.stopping = null;
  a.isBusy = isBusy;
  a.pending = pendingSettings(a.dir).catch(() => ['*']);
  clearStaging(a.dir);
  const first = () => {
    if (isBusy()) a.timers[0] = setTimeout(first, BUSY_MS).unref();
    else runCheck(a.dir).then(() => bringLeftOut(a.dir)).catch(() => {});
  };
  const look = async () => {
    if (a.running || isBusy() || Date.now() - a.activeAt < IDLE_MS) return;
    const { fullAt } = await stateOf(a);
    if (Date.now() - fullAt >= WEEK_MS) await runCheck(a.dir, { full: true });
  };
  a.timers = [setTimeout(first, START_MS).unref(), setInterval(() => look().catch(() => {}), LOOK_MS).unref()];
  return a.pending;
}

/** Stopped once: who stops it again waits for the same end, so that nothing is written after the app has closed. */
export async function stopCheckScheduler(archiveDir, { keep = true } = {}) {
  const a = archives.get(path.resolve(archiveDir));
  if (a) await (a.stopping ??= stop(a, keep));
}

async function stop(a, keep) {
  a.stopped = true;
  for (const t of a.timers) clearTimeout(t);
  a.timers = [];
  await a.worker?.terminate();
  await a.queue;
  if (keep) await putWritten(a);
}

/**
 * What the app wrote since the last reading is known the next time it starts, also when nothing was ever read. After a
 * backup was put back (`anew`), what the last reading saw says nothing any more. Not to be waited for while the archive is
 * locked: what is brought back from the list may be waiting for the lock.
 */
export async function keepWritten(dir, { anew = false } = {}) {
  const a = of(dir);
  if (anew) a.unwritten = null;
  if (!a.running) await inTurn(a, () => putWritten(a)); // a reading that goes on does it at its end
}

async function putWritten(a) {
  const own = ownWritten(a.dir);
  if (!a.unwritten && !Object.keys(own).length) return;
  const state = await stateOf(a);
  await keepState(a, { ...state, written: joinWritten(state.written, own) });
}
