// The history that brings pages back is looked after itself: a damaged copy is put right from the page or a backup, a
// day that cannot be read comes back from a backup, and what nothing holds any more is said once.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { backupsHere } from '../server/check/backups.mjs';
import { getCheck, resolveCheck, runCheck } from '../server/check/index.mjs';
import { addCopies, mendCopies } from '../server/check/past.mjs';
import { scanArchive } from '../server/check/scan.mjs';
import { createArchiveBackup, restoreArchiveBackup, runScheduledBackupIfDue, updateBackupSettings } from '../server/export/backup.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks, todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths } from '../server/history/engine.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-history-'));
const DAY = 24 * 60 * 60 * 1000;
const OLD = '# Harbour\n\nThe boats were still in.\n';
const NOW = '# Harbour\n\nThe boats were already out.\n';
const DOOR = 'The door stood open.\n';
const put = async (dir, rel, body) => { const f = path.join(dir, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };
const run = async (dir, options) => { await runCheck(dir, { retryMs: 0, synced: false, ...options }); return (await getCheck(dir)).items; };
const close = async (dir) => { closeNoteIndex(dir); await closeArchiveIndex(dir); };
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const copyOf = (dir, text, ext = '.md') => path.join(dir, 'history/objects', sha(text).slice(0, 2), sha(text) + ext);
const keepDay = (dir, ago) => captureArchiveSnapshot(dir, { auto: true, now: Date.now() - ago * DAY, day: todayIso(new Date(Date.now() - ago * DAY)), machineTag: 'here' });
const dayFile = (dir, ago) => path.join(dir, 'history/days', `${todayIso(new Date(Date.now() - ago * DAY))}-here.json`);
const spoil = (file) => fs.writeFile(file, 'x'.repeat(20));
const isThere = (file) => fs.stat(file).then(() => true, () => false);
const onFullDisk = async (work) => {
  setAtomicFsHooks({ writeAll: async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } });
  try { return await work(); } finally { resetAtomicFsHooks(); }
};

/** Two days in the history: a page that changed between them, and one that did not. A backup is as old as the first. */
async function archive(name, { backup = false } = {}) {
  const dir = path.join(root, name);
  await put(dir, 'memory/notes/harbour.md', OLD);
  await put(dir, 'memory/notes/door.md', DOOR);
  await keepDay(dir, 3);
  if (backup) {
    await updateBackupSettings(dir, { enabled: true, folder: path.join(root, `${name}-backups`) });
    const at = new Date(Date.now() - 2 * DAY);
    const made = await runScheduledBackupIfDue(dir, { now: at });
    await fs.utimes(made.backup.path, at, at);
  }
  await put(dir, 'memory/notes/harbour.md', NOW);
  await keepDay(dir, 1);
  assert.deepEqual(await run(dir, { full: true }), []);
  return dir;
}

await check('a damaged or missing copy of a page as it stands is put right from the page', async () => {
  const dir = await archive('page');
  await fs.writeFile(copyOf(dir, NOW), 'x'.repeat(NOW.length)); // of the same length: no one would notice
  await fs.rm(copyOf(dir, DOOR));
  assert.deepEqual(await run(dir), [], 'a quick reading does not open them');
  assert.deepEqual(await run(dir, { full: true }), []);
  assert.equal(await fs.readFile(copyOf(dir, NOW), 'utf8'), NOW);
  assert.equal(await fs.readFile(copyOf(dir, DOOR), 'utf8'), DOOR);
  assert.ok((await fs.readdir(path.join(dir, '.trash'))).some((n) => n.includes(sha(NOW).slice(0, 12))), 'what stood there is in the trash');
  await fs.rm(path.join(dir, 'memory/notes/harbour.md'));
  const [item] = await run(dir);
  await resolveCheck(dir, { id: item.id });
  assert.equal(await fs.readFile(path.join(dir, 'memory/notes/harbour.md'), 'utf8'), NOW, 'and it brings the page back');
  await close(dir);
});

await check('an earlier version that is damaged comes from a backup', async () => {
  const dir = await archive('packed', { backup: true });
  await spoil(copyOf(dir, OLD));
  assert.deepEqual(await run(dir, { full: true }), []);
  assert.equal(await fs.readFile(copyOf(dir, OLD), 'utf8'), OLD);
  await close(dir);
});

await check('what nothing holds is said once, by the pages and days it is of, and can be put away', async () => {
  const dir = await archive('lost');
  await spoil(copyOf(dir, OLD));
  const [item, ...rest] = await run(dir, { full: true });
  assert.equal(rest.length, 0);
  assert.deepEqual([item.code, item.name, item.problem, item.leave, item.fix.kind], ['past', 'Earlier versions', 'One of them cannot be read.', 'Leave it', 'open']);
  assert.match(item.lost, /^harbour, \d+ [A-Z][a-z]+(?: \d{4})?\.$/);
  assert.equal((await run(dir)).length, 1, 'still said');
  assert.equal(await fs.readFile(copyOf(dir, OLD), 'utf8'), 'x'.repeat(20), 'and left as it is');
  await resolveCheck(dir, { id: item.id, leave: true });
  assert.deepEqual(await run(dir), []);
  assert.deepEqual(await run(dir, { full: true }), []);
  await put(dir, 'memory/notes/harbour.md', OLD); // the very words are there again
  await run(dir);
  assert.equal(await fs.readFile(copyOf(dir, OLD), 'utf8'), OLD);
  await close(dir);
});

await check('a day that cannot be read is named, and comes from a backup', async () => {
  const dir = await archive('day', { backup: true });
  const whole = await fs.readFile(dayFile(dir, 3), 'utf8');
  await fs.writeFile(dayFile(dir, 3), whole.slice(0, 200));
  const [item, ...rest] = await run(dir);
  assert.deepEqual([item.code, item.name, item.day, item.problem, item.fix.kind, rest.length], ['unreadable', 'Earlier versions', todayIso(new Date(Date.now() - 3 * DAY)), 'It cannot be read.', 'restore', 0]);
  await resolveCheck(dir, { id: item.id });
  assert.equal(await fs.readFile(dayFile(dir, 3), 'utf8'), whole);
  await fs.writeFile(dayFile(dir, 1), '[]'); // no backup knows this one
  const [other] = await run(dir);
  assert.deepEqual([other.problem, other.fix.kind, other.leave], ['It cannot be read. No whole copy was found.', 'open', 'Leave it']);
  await close(dir);
});

await check('a history that was deleted whole is mentioned, until it is back or you leave it', async () => {
  const dir = await archive('whole');
  const history = path.join(dir, 'history');
  await fs.rename(history, path.join(root, 'aside'));
  await keepDay(dir, 0); // the app has begun a new one
  const [item, ...rest] = await run(dir);
  assert.deepEqual([rest.length, item.code, item.name, item.problem], [0, 'past', 'Earlier versions', 'They are gone.']);
  assert.match(item.lost, /^They went back to \d+ [A-Z][a-z]+(?: \d{4})?\.$/);
  assert.equal((await run(dir)).length, 1, 'still said');
  await fs.cp(path.join(root, 'aside'), history, { recursive: true });
  assert.deepEqual(await run(dir), [], 'it is back');
  await fs.rm(history, { recursive: true });
  const [again] = await run(dir);
  await resolveCheck(dir, { id: again.id, leave: true });
  assert.deepEqual(await run(dir), []);
  await close(dir);
});

await check('a full disk leaves the copies as they are, and another computer’s day may arrive before its copies', async () => {
  const dir = await archive('quiet');
  await spoil(copyOf(dir, NOW));
  await onFullDisk(async () => {
    const { items } = await scanArchive(dir, { retryMs: 0, synced: false, full: true });
    assert.deepEqual(items.map((i) => i.code), ['past']);
    assert.equal(await fs.readFile(copyOf(dir, NOW), 'utf8'), 'x'.repeat(20));
  });
  assert.deepEqual(await run(dir), [], 'and once there is room it is put right');
  const other = JSON.parse(await fs.readFile(dayFile(dir, 3), 'utf8'));
  other.files[0] = { ...other.files[0], path: 'memory/notes/far.md', sha256: 'a'.repeat(64), obj: `aa/${'a'.repeat(64)}.md` };
  await fs.writeFile(path.join(dir, 'history/days', `${other.day}-there.json`), JSON.stringify({ ...other, id: `${other.day}-there`, machineTag: 'there' }));
  assert.deepEqual((await run(dir, { full: true, synced: true })).filter((i) => i.code === 'past'), []);
  assert.equal((await run(dir, { full: true, synced: true })).filter((i) => i.code === 'past').length, 1, 'but not for ever');
  await close(dir);
});

await check('what a backup holds is written once there is room for it', async () => {
  const dir = await archive('room', { backup: true });
  await spoil(copyOf(dir, OLD));
  let last;
  await onFullDisk(async () => { last = await scanArchive(dir, { retryMs: 0, synced: false, full: true }); });
  assert.deepEqual(last.items.map((i) => i.code), ['past']);
  assert.deepEqual((await scanArchive(dir, { retryMs: 0, synced: false, last: last.state })).items, []);
  assert.equal(await fs.readFile(copyOf(dir, OLD), 'utf8'), OLD);
  await close(dir);
});

await check('a page that you had forgotten does not come back into the history, nor into the list', async () => {
  // Its copy is damaged when it is forgotten; a backup that has it is there only later.
  const dir = await archive('forgotten', { backup: true });
  const backups = path.join(root, 'forgotten-backups');
  await fs.rename(backups, `${backups} away`);
  await spoil(copyOf(dir, OLD));
  assert.equal((await run(dir, { full: true })).length, 1);
  const days = await Promise.all([1, 3].map((ago) => fs.readFile(dayFile(dir, ago), 'utf8')));
  await fs.rm(path.join(dir, 'memory/notes/harbour.md'));
  assert.deepEqual((await run(dir)).map((i) => i.code), ['gone']);
  await forgetHistoryPaths(dir, { relPath: 'memory/notes/harbour.md' });
  await fs.rename(`${backups} away`, backups);
  assert.deepEqual(await run(dir), []);
  assert.equal(await isThere(copyOf(dir, OLD)), false);
  // The days come back as they were, from a backup or another computer.
  for (const [n, ago] of [1, 3].entries()) await fs.writeFile(dayFile(dir, ago), days[n]);
  assert.deepEqual(await run(dir), []);
  assert.deepEqual(await run(dir, { full: true }), []);
  assert.deepEqual(await Promise.all([OLD, NOW].map((text) => isThere(copyOf(dir, text)))), [false, false]);
  assert.equal(await isThere(copyOf(dir, DOOR)), true);
  await close(dir);
});

await check('a page that you have forgotten while its history is being mended stays forgotten', async () => {
  const dir = await archive('meanwhile', { backup: true });
  await spoil(copyOf(dir, OLD));
  const forgotten = { is: () => false, changed: async () => true };
  const day = JSON.parse(await fs.readFile(dayFile(dir, 3), 'utf8'));
  const copies = new Map();
  addCopies(copies, day, true, forgotten);
  const { lost } = await mendCopies(dir, { copies: copies.values(), inCloud: false, backups: await backupsHere(dir), stop: forgotten.changed });
  assert.deepEqual(lost.map((c) => c.path), ['memory/notes/harbour.md']);
  assert.equal(await fs.readFile(copyOf(dir, OLD), 'utf8'), 'x'.repeat(20));
  await close(dir);
});

await check('going back to a backup is no loss of the history, but a later one is said', async () => {
  const dir = await archive('back');
  const made = await createArchiveBackup(dir);
  await keepDay(dir, 0);
  await run(dir);
  await restoreArchiveBackup(dir, made.buffer);
  assert.deepEqual(await run(dir), []);
  await fs.rm(path.join(dir, 'history'), { recursive: true });
  assert.deepEqual((await run(dir)).map((i) => [i.code, i.problem]), [['past', 'They are gone.']]);
  await close(dir);
});

await check('going back to a backup without a history is no loss of it either', async () => {
  const dir = await archive('back-without');
  const made = await createArchiveBackup(dir, { includeHistory: false });
  await run(dir);
  await restoreArchiveBackup(dir, made.buffer);
  await fs.rm(path.join(dir, 'history'), { recursive: true, force: true });
  assert.deepEqual(await run(dir), []);
  await close(dir);
});

await check('a day that is still arriving is looked at again, and one with strange names stops nothing', async () => {
  const dir = await archive('strange');
  const day = JSON.parse(await fs.readFile(dayFile(dir, 3), 'utf8'));
  const other = path.join(dir, 'history/days', `${day.day}-there.json`);
  await fs.writeFile(other, JSON.stringify(day).padEnd(5000).slice(0, -1).replace('}', ''));
  const coming = await scanArchive(dir, { retryMs: 0, synced: true });
  assert.deepEqual([coming.items.length, coming.again > 0], [0, true]);
  await fs.writeFile(other, JSON.stringify({ ...day, id: `${day.day}-there`, at: undefined }));
  assert.deepEqual((await run(dir, { full: true })).map((i) => [i.code, i.file]), [['unreadable', `history/days/${day.day}-there.json`]]);
  const far = 'Far away.\n';
  await fs.writeFile(other, JSON.stringify({ ...day, id: `${day.day}-there`, files: [{ path: '../far.md', sha256: sha(far), obj: `${sha(far).slice(0, 2)}/${sha(far)}.md`, size: far.length }] }));
  await fs.writeFile(path.join(root, 'far.md'), far);
  assert.deepEqual((await run(dir, { full: true })).map((i) => i.code), ['past']);
  assert.equal(await isThere(copyOf(dir, far)), false);
  await close(dir);
});

await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
