// What a book's own file cannot give back comes from the newest backup that holds it whole: the file itself, a cover
// you chose, or the whole book when its folder is gone.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { getCheck, resolveCheck, runCheck } from '../server/check/index.mjs';
import { runScheduledBackupIfDue, updateBackupSettings } from '../server/export/backup.mjs';
import { todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { trashWork } from '../server/import/works.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { epub } from './helpers/small-book.mjs';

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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-backups-'));
const DAY = 24 * 60 * 60 * 1000;
const run = (dir, options) => runCheck(dir, { retryMs: 0, synced: false, ...options });
const lose = (dir, rel) => fs.rm(path.join(dir, rel), { recursive: true });
const close = async (dir) => { closeNoteIndex(dir); await closeArchiveIndex(dir); };
async function all(folder, prefix = '') {
  const out = {};
  for (const e of await fs.readdir(path.join(folder, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, await all(folder, rel));
    else out[rel] = (await fs.readFile(path.join(folder, rel))).toString('base64');
  }
  return out;
}
/** A backup as the app makes it, that many days ago. */
async function backUp(dir, days) {
  const at = new Date(Date.now() - days * DAY);
  const { backup } = await runScheduledBackupIfDue(dir, { now: at });
  await fs.utimes(backup.path, at, at);
  return backup.path;
}
/** An archive with one book, a day in its history and a backup folder. */
async function shelf(name) {
  const dir = path.join(root, name);
  const { work } = await importBuffer(dir, epub(), 'whale.epub');
  await updateBackupSettings(dir, { enabled: true, folder: path.join(root, `${name}-backups`) });
  await captureArchiveSnapshot(dir, { auto: true, now: Date.now() - DAY, day: todayIso(new Date(Date.now() - DAY)) });
  const book = `books/${work.id}`;
  return { dir, book, id: work.id, files: await all(path.join(dir, book)) };
}
const one = async (dir, options) => { const { items } = await run(dir, options); assert.equal(items.length, 1, JSON.stringify(items.map((i) => i.problem))); return items[0]; };
const LABEL = /^Bring back, (?:yesterday|\d+ [A-Z][a-z]+(?: \d{4})?) \d\d:\d\d$/;

await check('a book whose folder is gone comes back whole, and Undo takes it away', async () => {
  const { dir, book, files } = await shelf('whole');
  await backUp(dir, 3);
  await run(dir);
  await lose(dir, book);
  await run(dir);
  const [item] = (await getCheck(dir)).items;
  assert.deepEqual([item.code, item.file, item.name, item.fix.kind], ['gone', book, 'The Whale', 'book']);
  assert.match(item.fix.label, LABEL);
  assert.ok(!JSON.stringify(item).includes('backups'), 'where the backup is, is not sent');
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(done.done, 'It is back.');
  assert.deepEqual(await all(path.join(dir, book)), files);
  assert.deepEqual((await run(dir)).items, []);
  await resolveCheck(dir, { undo: done.undo });
  await assert.rejects(fs.access(path.join(dir, book)));
  await close(dir);
});

await check('the file a book came from is missed, and brought back when it is the same', async () => {
  const { dir, book, files } = await shelf('source');
  await backUp(dir, 2);
  await lose(dir, `${book}/source.epub`);
  let item = await one(dir);
  assert.equal(item.problem, 'The file it came from is gone.');
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  const file = path.join(dir, book, 'source.epub');
  const bytes = await fs.readFile(file);
  bytes[bytes.length >> 1] ^= 255;
  await fs.writeFile(file, bytes);
  assert.deepEqual((await run(dir)).items, [], 'large files are read once a week only');
  item = await one(dir, { full: true });
  assert.equal(item.problem, 'The file it came from is damaged.');
  assert.equal((await one(dir)).problem, item.problem, 'and stays listed in between');
  await backUp(dir, 1); // the newest backup holds the damaged one
  item = await one(dir);
  assert.equal((await resolveCheck(dir, { id: item.id })).done, 'It is back. What was there is in the trash.');
  assert.deepEqual(await all(path.join(dir, book)), files);
  assert.deepEqual((await run(dir, { full: true })).items, []);
  await close(dir);
});

await check('one press takes what the book’s own file has from there, and the rest from the newest backup that has it whole', async () => {
  const { dir, book } = await shelf('mixed');
  const meta = path.join(dir, book, 'meta.json');
  await fs.writeFile(meta, JSON.stringify({ ...JSON.parse(await fs.readFile(meta, 'utf8')), coverCustom: true }));
  const files = await all(path.join(dir, book));
  await backUp(dir, 4);
  await fs.writeFile(path.join(dir, book, 'cover.png'), '');
  await backUp(dir, 2);
  await lose(dir, `${book}/text/002.json`);
  const item = await one(dir);
  assert.equal(item.problem, 'The chapter “The Carpet-Bag” is gone. Its cover cannot be shown.');
  assert.equal((await getCheck(dir)).items[0].fix.label, 'Bring them back');
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

await check('without its own file, a chapter comes from a backup of the same book only', async () => {
  const { dir, book, files } = await shelf('same');
  const kept = await backUp(dir, 2);
  await lose(dir, `${book}/source.epub`);
  await lose(dir, `${book}/text/003.json`);
  const meta = path.join(dir, book, 'meta.json');
  const was = await fs.readFile(meta, 'utf8');
  await fs.writeFile(meta, JSON.stringify({ ...JSON.parse(was), sourceHash: 'f'.repeat(64) }));
  assert.equal((await one(dir)).fix.kind, 'open', 'a newer edition has other words');
  await fs.writeFile(meta, was);
  const item = await one(dir);
  assert.equal(item.fix.kind, 'book');
  await fs.rename(kept, `${kept}.away`);
  await assert.rejects(resolveCheck(dir, { id: item.id }), { statusCode: 409 });
  assert.equal((await one(dir)).fix.kind, 'open', 'the backup is no longer there');
  await fs.rename(`${kept}.away`, kept);
  await resolveCheck(dir, { id: (await one(dir)).id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

await check('a book you removed is not missed, and a broken backup is passed over', async () => {
  const { dir, book, id } = await shelf('removed');
  const old = await backUp(dir, 5);
  const newer = await backUp(dir, 2);
  await fs.truncate(newer, 700);
  await run(dir);
  await fs.cp(path.join(dir, book), path.join(root, 'aside'), { recursive: true });
  await trashWork(dir, id);
  assert.deepEqual((await run(dir)).items, []);
  await fs.rm(path.join(dir, 'trash'), { recursive: true });
  await fs.cp(path.join(root, 'aside'), path.join(dir, book), { recursive: true });
  await run(dir);
  await lose(dir, book);
  assert.equal((await one(dir)).fix.whole, old);
  await close(dir);
});

await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
