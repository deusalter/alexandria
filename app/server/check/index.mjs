// The archive checks itself: at start it reads what changed, once a week, when you are not working, it reads
// everything and asks its caches whether they are whole. It lists what needs you and offers one thing to do.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { getActiveArchiveIndex } from '../archive.mjs';
import { broadcastArchiveChange } from '../events.mjs';
import { httpError } from '../http.mjs';
import { closeNoteIndex, noteIndexDbPath, syncNoteIndex } from '../notes/index-db.mjs';
import { statOrNull } from './files.mjs';
import { UNFINISHED_DIR, byRisk, readState, writeState } from './scan.mjs';

const START_MS = 3000;
const BUSY_MS = 2000;
const LOOK_MS = 30 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const IDLE_MS = 5 * 60 * 1000;

const archives = new Map();

function of(archiveDir) {
  const key = path.resolve(archiveDir);
  let a = archives.get(key);
  if (!a) archives.set(key, (a = { dir: key, queue: Promise.resolve(), worker: null, running: 0, timers: [], activeAt: 0, undo: new Map(), stopped: false, isBusy: null }));
  return a;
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
      closeNoteIndex(dir);
      await setAside(file).catch(() => {});
      await syncNoteIndex(dir).catch(() => {});
    }
  }
}

function say(dir, items) {
  if (items.length) broadcastArchiveChange(dir, [{ kind: 'check', action: 'issues', count: items.length }]);
}

export function runCheck(archiveDir, { full = false, retryMs, synced } = {}) {
  const a = of(archiveDir);
  a.stopped = false;
  a.running++;
  return inTurn(a, async () => {
    if (a.stopped) throw new Error('The check was stopped.');
    const result = await inWorker(a, { full, retryMs, synced, databases: full ? databasesOf(a.dir) : [] });
    await rebuild(a.dir, result.caches);
    if (result.changed) say(a.dir, result.items);
    return result;
  }).finally(() => { a.running--; });
}

const unchanged = (stat, stamp) => Boolean(stat && stamp && stat.size === stamp[0] && stat.mtimeMs === stamp[1]);

// An entry is still true while its file is as it was read. A stopped restore has only its marker to be there or not.
async function stillStands(dir, item) {
  const stat = await statOrNull(path.join(dir, item.file));
  return item.stamp ? unchanged(stat, item.stamp) : Boolean(stat);
}

/** The list as it stands: an entry whose file has since changed is read again, not shown as it was. */
export async function getCheck(archiveDir) {
  const a = of(archiveDir);
  const state = await readState(a.dir);
  const items = [];
  for (const item of state.items) {
    if (await stillStands(a.dir, item)) items.push(item);
  }
  if ((!state.checkedAt || items.length !== state.items.length) && !a.running) runCheck(a.dir).catch(() => {});
  return { items: items.map(shown), checkedAt: state.checkedAt ? new Date(state.checkedAt).toISOString() : null, checking: a.running > 0 };
}

const shown = ({ stamp, target, ...item }) => item;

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
  const to = path.join(dir, UNFINISHED_DIR, rel);
  const { dir: folder, name, ext } = path.parse(to);
  await fs.mkdir(folder, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(folder, `${name}${n > 1 ? ' ' + n : ''}${ext}`);
    if (!(await statOrNull(file))) return file;
  }
}

/** Do the one thing offered for an entry, or take back what was just done. */
export async function resolveCheck(archiveDir, body) {
  const a = of(archiveDir);
  if (!body || typeof body !== 'object' || (typeof body.id !== 'string' && typeof body.undo !== 'string')) throw httpError(400, 'Say which entry.');
  return inTurn(a, async () => {
    const state = await readState(a.dir);
    if (typeof body.undo === 'string') {
      const was = a.undo.get(body.undo);
      if (!was || !unchanged(await statOrNull(was.to), was.item.stamp)) throw await changedSince(a, state);
      await moveBeside(was.to, was.from);
      a.undo.delete(body.undo);
      state.items = [...state.items, was.item].sort(byRisk);
      await writeState(a.dir, state);
      return { items: state.items.map(shown), done: 'Taken back.', undo: null };
    }
    const item = state.items.find((i) => i.id === body.id);
    if (!item || (item.fix.kind !== 'bring' && item.fix.kind !== 'keep')) throw httpError(404, 'There is nothing to do for that entry.');
    const from = path.join(a.dir, item.file);
    if (!unchanged(await statOrNull(from), item.stamp)) throw await changedSince(a, state);
    const to = item.fix.kind === 'bring' ? path.join(a.dir, item.target) : await asideName(a.dir, item.target);
    try {
      await moveBeside(from, to);
    } catch (err) {
      if (err.code === 'EEXIST') throw await changedSince(a, state);
      throw err;
    }
    const token = crypto.randomBytes(8).toString('hex');
    a.undo.set(token, { from, to, item });
    state.items = state.items.filter((i) => i.id !== item.id);
    await writeState(a.dir, state);
    return { items: state.items.map(shown), done: item.fix.kind === 'bring' ? 'It is back.' : 'It is in the unfinished folder of your archive.', undo: token };
  });
}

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

/** You did something: the full reading waits. */
export function noteCheckActivity(archiveDir) {
  of(archiveDir).activeAt = Date.now();
}

export function startCheckScheduler(archiveDir, { isBusy = () => false } = {}) {
  const a = of(archiveDir);
  a.stopped = false;
  a.isBusy = isBusy;
  const first = () => {
    if (isBusy()) a.timers[0] = setTimeout(first, BUSY_MS).unref();
    else runCheck(a.dir).catch(() => {});
  };
  const look = async () => {
    if (a.running || isBusy() || Date.now() - a.activeAt < IDLE_MS) return;
    const { fullAt } = await readState(a.dir);
    if (Date.now() - fullAt >= WEEK_MS) await runCheck(a.dir, { full: true });
  };
  a.timers = [setTimeout(first, START_MS).unref(), setInterval(() => look().catch(() => {}), LOOK_MS).unref()];
}

export async function stopCheckScheduler(archiveDir) {
  const a = archives.get(path.resolve(archiveDir));
  if (!a) return;
  a.stopped = true;
  for (const t of a.timers) clearTimeout(t);
  a.timers = [];
  await a.worker?.terminate();
  await a.queue;
}
