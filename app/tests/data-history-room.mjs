#!/usr/bin/env node
// Earlier days in little room: large files make way before a single day of words does, and a day that cannot be
// changed on the disk keeps everything it names.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, getHistoryDayFile, listHistoryDays, listPageHistory, pruneHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const KB = 1024;
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-history-room-'));
const abs = (dir, rel) => path.join(dir, ...rel.split('/'));
const write = (dir, rel, data) => atomicWriteFile(abs(dir, rel), data);
const page = 'memory/notes/Harbour.md';
const wordsOf = (n) => `The harbour as it was on day ${n}.\n`;
const at = (n) => ({ day: `2026-12-${String(n).padStart(2, '0')}`, now: Date.parse(`2026-12-${String(n).padStart(2, '0')}T10:00:00Z`), auto: true, machineTag: 'win32-room01' });
const idOf = (n) => `${at(n).day}-win32-room01`;
const wordsThen = async (dir, n) => (await getHistoryDayFile(dir, idOf(n), page)).text;
const inDay = async (dir, n, rel) => JSON.parse(await fs.readFile(path.join(dir, 'history', 'days', `${idOf(n)}.json`), 'utf8')).files.find((f) => f.path === rel);
const isKept = (dir, f) => fs.stat(path.join(dir, 'history', 'objects', ...f.obj.split('/'))).then(() => true, () => false);
const large = (kb) => crypto.randomBytes(kb * KB);

/** An archive with a picture of `stays` KB, and one day for each entry of `days`, each with other words. */
async function archive(name, stays, days, maxBytes) {
  const dir = path.join(tmpRoot, name);
  await ensureArchiveLayout(dir);
  if (stays) await write(dir, 'memory/notes/map.png', large(stays));
  for (const [i, change] of days.entries()) {
    const n = i + 1;
    await write(dir, page, wordsOf(n));
    await change?.(dir);
    await captureArchiveSnapshot(dir, { ...at(n), pruneOpts: { maxBytes } });
  }
  return dir;
}
const add = (rel, kb) => (dir) => write(dir, rel, large(kb));
const remove = (rel) => (dir) => fs.unlink(abs(dir, rel));

try {
  // 250 of 256 MB, in small: the pictures you have fill the room almost, and one more came and went.
  await check('a large file that came and went makes way, and every day keeps its words', async () => {
    const extra = 'memory/notes/scan.png';
    const dir = await archive('came-and-went', 250, [null, null, null, null, add(extra, 100), null, remove(extra), null], 256 * KB);
    const { days, stats } = await listHistoryDays(dir);
    assert.equal(days.length, 8, 'all eight days are kept');
    for (let n = 1; n <= 8; n++) assert.equal(await wordsThen(dir, n), wordsOf(n));
    const gone = await inDay(dir, 5, extra);
    assert.equal(gone.obj, null, 'the day still says that the file was there');
    assert.equal(gone.referenceOnly, true);
    assert.ok(stats.objectBytes <= (250 + 64) * KB + 64 * KB, `the bytes of the file are gone, ${stats.objectBytes} left`);
    // The day can still be brought back, with all its words.
    const back = await restoreArchiveToDaySafe(dir, idOf(5));
    assert.equal(back.ok, true);
    assert.equal(await fs.readFile(abs(dir, page), 'utf8'), wordsOf(5));
    assert.deepEqual(back.notKept, [extra]);
    assert.equal(back.warnings.length, 1);
    assert.doesNotMatch(back.warnings[0], /book/i);
  });

  await check('only as many files make way as must, the one gone longest first', async () => {
    const [a, b, small] = ['memory/notes/a.png', 'memory/notes/b.png', 'memory/notes/small.png'];
    const dir = await archive('which-first', 0, [
      async (d) => { await add(a, 60)(d); await add(small, 2)(d); },
      async (d) => { await remove(a)(d); await add(b, 60)(d); },
      async (d) => { await remove(b)(d); await remove(small)(d); },
    ], 100 * KB);
    assert.equal((await inDay(dir, 1, a)).obj, null);
    for (const [n, rel] of [[2, b], [1, small]]) {
      const f = await inDay(dir, n, rel);
      assert.ok(f.obj && await isKept(dir, f), `${rel} is still kept`);
    }
  });

  await check('a board, a screenplay or a file without an ending is words, and never makes way', async () => {
    const pages = ['Ideas.canvas', 'Scene.fountain', 'README', 'Letter.docx', 'Plan.svg'].map((x) => `memory/notes/${x}`);
    const all = (text) => async (d) => { for (const rel of pages) await write(d, rel, text + ' '.repeat(3 * KB)); };
    const photo = 'memory/notes/photo.png';
    const dir = await archive('boards', 80, [all('an idea I later rubbed out'), all('blank'), add(photo, 60), remove(photo)], 0);
    await pruneHistory(dir, { maxBytes: 105 * KB }); // a little over: the pages of the first day alone would do
    for (const rel of pages) {
      const f = await inDay(dir, 1, rel);
      assert.ok(f.obj && await isKept(dir, f), `${rel} is still kept`);
    }
    assert.equal((await inDay(dir, 3, photo)).obj, null);
  });

  await check('while a day cannot be read, no other day gives anything up', async () => {
    const extra = 'memory/notes/scan.png';
    const dir = await archive('unreadable', 0, [add(extra, 60), remove(extra), null], 0);
    await fs.writeFile(path.join(dir, 'history', 'days', '2026-11-30-win32-room02.json'), '{');
    await pruneHistory(dir, { maxBytes: 20 * KB });
    for (let n = 1; n <= 3; n++) assert.equal(await wordsThen(dir, n), wordsOf(n));
    assert.ok(await isKept(dir, await inDay(dir, 1, extra)));
  });

  await check('a file that a checkpoint of yours holds never makes way', async () => {
    const extra = 'memory/notes/scan.png';
    const dir = await archive('checkpoint', 0, [add(extra, 90)], 100 * KB);
    const named = await captureArchiveSnapshot(dir, { name: 'Before the cut', now: at(1).now + 3600_000, machineTag: 'win32-room01' });
    await remove(extra)(dir);
    for (let n = 2; n <= 5; n++) {
      await write(dir, page, wordsOf(n));
      await captureArchiveSnapshot(dir, { ...at(n), pruneOpts: { maxBytes: 80 * KB } });
    }
    const f = JSON.parse(await fs.readFile(path.join(dir, 'history', 'days', `${named.id}.json`), 'utf8')).files.find((x) => x.path === extra);
    assert.ok(f.obj && await isKept(dir, f));
    for (let n = 2; n <= 5; n++) assert.equal(await wordsThen(dir, n), wordsOf(n));
  });

  await check('a day you saved does not take the place of that morning', async () => {
    const dir = await archive('evening', 0, [null, null], 1000 * KB); // the second day begins with what you wrote on the first evening
    const evening = 'It lifted at nine, and nobody came.\n', file = 'memory/notes/Evening.md';
    await write(dir, file, evening);
    await captureArchiveSnapshot(dir, { ...at(3), machineTag: 'win32-room01' });
    await write(dir, file, 'x');
    await captureArchiveSnapshot(dir, { name: 'Before the cut', now: at(3).now + 3600_000, machineTag: 'win32-room01' });
    const versions = async () => (await listPageHistory(dir, { relPath: file })).versions.map((v) => v.id);
    assert.ok((await versions()).includes(`snap:${idOf(3)}`), 'on the same day');
    await captureArchiveSnapshot(dir, at(4));
    assert.ok((await versions()).includes(`snap:${idOf(3)}`), 'and on the next');
    assert.equal((await getHistoryDayFile(dir, idOf(3), file)).text, evening);
    // Beyond the days that are kept one by one, they still make way.
    await captureArchiveSnapshot(dir, { name: 'The last', now: at(5).now, machineTag: 'win32-room01' });
    await pruneHistory(dir, { keepDaily: 1, keepWeekly: 0, keepMonthly: 0 });
    assert.deepEqual((await listHistoryDays(dir)).days.map((d) => d.name), ['The last', 'Before the cut']);
  });

  await check('nor does what is put aside when a page or a day comes back', async () => {
    const dir = path.join(tmpRoot, 'put-aside'), file = 'memory/notes/Evening.md', evening = 'It lifted at nine.\n';
    await ensureArchiveLayout(dir);
    const day = (n) => ({ auto: true, now: Date.now() + n * 86_400_000 }); // by the clock and the name of this computer, as what is put aside
    await write(dir, page, wordsOf(1));
    const first = await captureArchiveSnapshot(dir, day(-1));
    await write(dir, file, evening);
    const morning = await captureArchiveSnapshot(dir, day(0));
    const there = async (when) => assert.equal((await getHistoryDayFile(dir, morning.id, file).catch(() => null))?.text, evening, when);
    await write(dir, file, 'x');
    await write(dir, page, wordsOf(2));
    assert.equal((await restorePageVersion(dir, { relPath: page, versionId: `snap:${first.id}` })).ok, true);
    await there('after a page came back');
    await write(dir, file, 'y');
    await restoreArchiveToDaySafe(dir, morning.id);
    await there('after the day came back');
    await captureArchiveSnapshot(dir, day(1));
    await there('on the next day');
    assert.equal((await listHistoryDays(dir)).days.filter((d) => !d.auto).length, 2, 'both were put aside');
  });

  await check('words that alone need more room still go by whole days, the oldest first', async () => {
    const long = (n) => (dir) => write(dir, 'memory/notes/Long.md', `${n} `.repeat(15 * KB));
    const dir = await archive('words-only', 0, [long(1), long(2), long(3), long(4), long(5)], 100 * KB);
    const days = (await listHistoryDays(dir)).days.map((d) => d.day);
    assert.deepEqual(days, [5, 4, 3].map((n) => at(n).day));
  });

  await check('a day that cannot be removed or rewritten just now keeps all that it names', async () => {
    const extra = 'memory/notes/scan.png';
    const dir = await archive('locked', 0, [add(extra, 60), remove(extra), null, null], 1000 * KB);
    const unlink = fs.unlink;
    const rename = fs.rename;
    const locked = (file) => String(file).endsWith(`${idOf(1)}.json`);
    const refuse = () => { throw Object.assign(new Error('locked'), { code: 'EPERM' }); };
    fs.unlink = async (file) => (locked(file) ? refuse() : unlink(file));
    fs.rename = async (from, to) => (locked(to) ? refuse() : rename(from, to));
    try {
      await pruneHistory(dir, { maxBytes: 20 * KB }); // the picture must go, and its day is locked
      await pruneHistory(dir, { keepDaily: 1, keepWeekly: 0, keepMonthly: 0 }); // the day itself must go
    } finally {
      fs.unlink = unlink;
      fs.rename = rename;
    }
    assert.equal(await wordsThen(dir, 1), wordsOf(1));
    assert.ok(await isKept(dir, await inDay(dir, 1, extra)));
    assert.equal((await restoreArchiveToDaySafe(dir, idOf(1))).ok, true);
  });
} finally {
  closeAllNoteIndexes();
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
