// What a book's own file cannot give back comes from the newest backup that holds it whole: the file itself, a cover
// you chose, or the whole book when its folder is gone.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { staysOf } from '../server/check/books.mjs';
import { getCheck, resolveCheck, runCheck } from '../server/check/index.mjs';
import { runScheduledBackupIfDue, updateBackupSettings } from '../server/export/backup.mjs';
import { todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { trashWork } from '../server/import/works.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { epub } from './helpers/small-book.mjs';

let failed = 0;
// Each has an archive of its own, so they go side by side.
const going = [];
const check = (name, fn) => going.push(doCheck(name, fn));
async function doCheck(name, fn) {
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
  await updateBackupSettings(dir, { enabled: true, folder: path.join(root, `${name}-backups`), keepDaily: 14 });
  await captureArchiveSnapshot(dir, { auto: true, now: Date.now() - DAY, day: todayIso(new Date(Date.now() - DAY)) });
  const book = `books/${work.id}`;
  return { dir, book, id: work.id, files: await all(path.join(dir, book)) };
}
/** One byte of one file in it is no longer what it was, as an old disk does it. */
async function spoil(file, rel) {
  const bytes = await fs.readFile(file);
  const name = Buffer.from(`archive/${rel}`);
  const at = bytes.indexOf(name) - 30; // the first is the file's own header, the second the list at the end
  assert.equal(bytes.readUInt32LE(at), 0x04034b50);
  bytes[at + 30 + name.length + bytes.readUInt16LE(at + 28) + 12] ^= 255;
  const { atime, mtime } = await fs.stat(file);
  await fs.writeFile(file, bytes);
  await fs.utimes(file, atime, mtime);
}
const edit = async (file, change) => fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), ...change }));
const one = async (dir, options) => { const { items } = await run(dir, options); assert.equal(items.length, 1, JSON.stringify(items.map((i) => i.problem))); return items[0]; };
const LABEL = /^Bring back, (?:yesterday|\d+ [A-Z][a-z]+(?: \d{4})?) \d\d:\d\d$/;

check('a book whose folder is gone comes back whole, and Undo takes it away', async () => {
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
  assert.equal((await one(dir)).id, item.id, 'taken back, it is as gone as it was');
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

check('a whole book comes from the newest backup that all of it can be read from', async () => {
  const { dir, book, files } = await shelf('sound');
  const whole = await backUp(dir, 11);
  const at = (rel) => path.join(dir, book, rel);
  const broken = async (days, change) => {
    await change();
    await backUp(dir, days);
    await lose(dir, book);
    for (const [rel, bytes] of Object.entries(files)) {
      await fs.mkdir(path.dirname(at(rel)), { recursive: true });
      await fs.writeFile(at(rel), Buffer.from(bytes, 'base64'));
    }
  };
  await broken(8, () => fs.writeFile(at('text/002.json'), '{broken'));
  await broken(7, () => fs.writeFile(at('cover.png'), ''));
  await broken(6, () => fs.rm(at('source.epub')));
  await broken(5, () => fs.rm(at('assets'), { recursive: true }));
  await broken(4, async () => { await fs.rm(at('text'), { recursive: true }); await edit(at('meta.json'), { textIds: undefined }); });
  await broken(3, () => fs.copyFile(at('text/001.json'), at('text/002.json')));
  await broken(10, async () => { await fs.rename(at('text/001.json'), at('text/x')); await fs.rename(at('text/002.json'), at('text/001.json')); await fs.rename(at('text/x'), at('text/002.json')); });
  await spoil(await backUp(dir, 2), `${book}/text/003.json`);
  await run(dir);
  await lose(dir, book);
  const item = await one(dir);
  assert.equal((await fs.readdir(path.dirname(whole))).filter((n) => n.endsWith('.zip')).length, 9);
  assert.equal(path.basename(item.fix.whole), path.basename(whole));
  assert.equal((await resolveCheck(dir, { id: item.id })).done, 'It is back.');
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

check('when no backup has all of it, the one that lacks least gives what it has, and the rest is listed', async () => {
  const { dir, book, files } = await shelf('most');
  await spoil(await backUp(dir, 4), `${book}/source.epub`);
  const newer = await backUp(dir, 3);
  await spoil(newer, `${book}/source.epub`);
  await spoil(newer, `${book}/text/002.json`);
  await run(dir);
  await lose(dir, book);
  let item = await one(dir);
  assert.ok(!item.fix.whole.endsWith(path.basename(newer)));
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(done.done, 'Part of it is back; the rest is still listed.');
  item = await one(dir);
  assert.equal(item.problem, 'The file it came from is gone. No copy was found.');
  const { 'source.epub': _, ...rest } = files;
  assert.deepEqual(await all(path.join(dir, book)), rest);
  await close(dir);
});

check('a whole book has the newest details, from the backup or from the history', async () => {
  const { dir, book } = await shelf('details');
  const meta = path.join(dir, book, 'meta.json');
  await backUp(dir, 4);
  await edit(meta, { tags: ['sea'] });
  await captureArchiveSnapshot(dir, { auto: true, now: Date.now(), day: todayIso() });
  const files = await all(path.join(dir, book));
  await run(dir);
  await lose(dir, book);
  let item = await one(dir);
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(done.done, 'It is back.');
  assert.deepEqual(await all(path.join(dir, book)), files);
  assert.deepEqual((await run(dir)).items, []);
  await resolveCheck(dir, { undo: done.undo });
  await assert.rejects(fs.access(path.join(dir, book)));
  await resolveCheck(dir, { id: item.id });
  await fs.rm(path.join(root, 'details-backups'), { recursive: true });
  await fs.mkdir(path.join(root, 'details-backups'));
  await lose(dir, `${book}/text`);
  await edit(meta, { textIds: undefined });
  await backUp(dir, 1); // made when the details had lost their chapters
  await lose(dir, book);
  item = await one(dir);
  const part = await resolveCheck(dir, { id: item.id });
  assert.equal(part.done, 'Part of it is back; the rest is still listed.');
  item = await one(dir);
  assert.equal(item.problem, 'None of its chapters are there.');
  const taken = await resolveCheck(dir, { undo: part.undo });
  assert.deepEqual(taken.items.map((i) => i.file), [book], 'only the book itself, taken back');
  await resolveCheck(dir, { id: taken.items[0].id });
  await resolveCheck(dir, { id: (await one(dir)).id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

check('details that had lost their chapters are not put into a whole book', async () => {
  const { dir, book } = await shelf('chapters');
  await backUp(dir, 4);
  const files = await all(path.join(dir, book));
  await edit(path.join(dir, book, 'meta.json'), { textIds: undefined });
  await captureArchiveSnapshot(dir, { auto: true, now: Date.now(), day: todayIso() });
  await run(dir);
  await lose(dir, book);
  await resolveCheck(dir, { id: (await one(dir)).id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

check('a source that was damaged before the backup was made comes along, and is said to be', async () => {
  const { dir, book } = await shelf('damaged');
  const file = path.join(dir, book, 'source.epub');
  const bytes = await fs.readFile(file);
  bytes[bytes.length >> 1] ^= 255;
  await fs.writeFile(file, bytes);
  await backUp(dir, 2);
  await run(dir);
  await lose(dir, book);
  const done = await resolveCheck(dir, { id: (await one(dir)).id });
  assert.equal(done.done, 'Part of it is back; the rest is still listed.');
  assert.deepEqual(await fs.readFile(file), bytes);
  assert.equal((await one(dir)).problem, 'The file it came from is damaged. No copy was found.');
  await close(dir);
});

check('a backup that goes bad after it was looked at is passed over the next time', async () => {
  const { dir, book, files } = await shelf('later');
  const old = await backUp(dir, 5);
  const newer = await backUp(dir, 2);
  await run(dir);
  await lose(dir, book);
  let item = await one(dir);
  assert.equal(item.fix.whole, newer);
  await spoil(newer, `${book}/text/002.json`);
  await assert.rejects(resolveCheck(dir, { id: item.id }), { statusCode: 409 });
  item = await one(dir);
  assert.equal(item.fix.whole, old);
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

check('one broken file in a backup does not hide the other books in it', async () => {
  const { dir, book } = await shelf('others');
  const { work } = await importBuffer(dir, epub({ title: 'The Other', chapters: [['One', 'Another book altogether.'], ['Two', 'With its own words.']] }), 'other.epub');
  const sources = [book, `books/${work.id}`].sort().map((b) => `${b}/source.epub`);
  for (const broken of sources) {
    const kept = await backUp(dir, 2);
    await spoil(kept, broken);
    const was = await Promise.all(sources.map((rel) => fs.readFile(path.join(dir, rel))));
    for (const rel of sources) await lose(dir, rel);
    const offered = Object.fromEntries((await run(dir)).items.map((i) => [i.file, i.fix.kind]));
    assert.deepEqual(offered, Object.fromEntries(sources.map((rel) => [rel, rel === broken ? 'open' : 'book'])));
    for (const [i, rel] of sources.entries()) await fs.writeFile(path.join(dir, rel), was[i]);
    await fs.rm(kept);
    await run(dir);
  }
  await close(dir);
});

check('a chapter brings its pictures from the backup too, and what the last version listed is read on', async () => {
  const { dir, book, files } = await shelf('pictures');
  const meta = path.join(dir, book, 'meta.json');
  await edit(meta, { coverCustom: true });
  files['meta.json'] = (await fs.readFile(meta)).toString('base64');
  await lose(dir, `${book}/cover.png`);
  await lose(dir, `${book}/text/001.json`);
  let item = await one(dir);
  assert.deepEqual(item.fix.rels, [`${book}/text/001.json`], 'its own file has no cover you chose');
  const state = path.join(dir, '.alexandria', 'check.json');
  const listed = JSON.parse(await fs.readFile(state, 'utf8'));
  for (const i of listed.items) i.fix = { kind: 'book', rels: i.fix.rels };
  await fs.writeFile(state, JSON.stringify(listed));
  assert.deepEqual((await one(dir)).fix.rels, item.fix.rels);
  await fs.writeFile(path.join(dir, book, 'cover.png'), Buffer.from(files['cover.png'], 'base64'));
  await fs.writeFile(path.join(dir, book, 'text/001.json'), Buffer.from(files['text/001.json'], 'base64'));
  const kept = await backUp(dir, 2);
  await fs.rename(kept, `${kept}.away`);
  await lose(dir, `${book}/cover.png`);
  await lose(dir, `${book}/text/001.json`);
  assert.equal((await one(dir)).fix.rels.length, 1);
  await fs.rename(`${kept}.away`, kept);
  item = await one(dir);
  assert.equal(item.fix.rels.length, 2, 'a backup that was not there before is looked into');
  await resolveCheck(dir, { id: item.id });
  await lose(dir, `${book}/source.epub`);
  await lose(dir, `${book}/text/002.json`);
  await lose(dir, `${book}/assets`);
  await resolveCheck(dir, { id: (await one(dir)).id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

check('the file a book came from is missed, and brought back when it is the same', async () => {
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
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(done.done, 'It is back. What was there is in the trash.');
  await run(dir);
  await resolveCheck(dir, { undo: done.undo });
  assert.equal((await one(dir)).problem, item.problem, 'taken back, it is as damaged as it was');
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  assert.deepEqual((await run(dir, { full: true })).items, []);
  await close(dir);
});

check('one press takes what the book’s own file has from there, and the rest from the newest backup that has it whole', async () => {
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

check('without its own file, a chapter comes from a backup of the same book only', async () => {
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

check('the file is missed under the name it had, and only when the book says which it was', async () => {
  const { dir } = await shelf('names');
  const { work } = await importBuffer(dir, Buffer.from('<html><head><title>A page</title></head><body><h1>A page</h1><p>With some words of its own in it.</p></body></html>'), 'page.htm');
  await backUp(dir, 2);
  const book = `books/${work.id}`;
  const files = await all(path.join(dir, book));
  assert.ok(files['source.htm']);
  await lose(dir, `${book}/source.htm`);
  await lose(dir, `${book}/meta.json`);
  await fs.writeFile(path.join(dir, book, 'meta.json'), Buffer.from(files['meta.json'], 'base64'));
  const item = await one(dir);
  assert.equal(item.stays, 'The file it came from stays gone.');
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await edit(path.join(dir, book, 'meta.json'), { sourceHash: '' });
  assert.deepEqual((await run(dir, { full: true })).items, []);
  await close(dir);
});

check('what stays missing is said in full', async () => {
  const say = (...parts) => staysOf(parts.map(([is, why = 'gone']) => ({ is, why })), { total: 4, called: () => null });
  assert.equal(say(['cover']), 'Its cover stays missing.');
  assert.equal(say(['cover'], ['source']), 'Its cover stays missing, and the file it came from stays gone.');
  assert.equal(say(['cover'], ['picture'], ['source', 'broken']), 'Its cover and a picture in it stay missing, and the file it came from stays damaged.');
  assert.equal(say(['picture'], ['picture']), '2 pictures in it stay missing.');
});

check('a book you removed is not missed, and a broken backup is passed over', async () => {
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

await Promise.all(going);
await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
