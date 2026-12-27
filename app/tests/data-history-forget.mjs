// Forgetting a page while something is in the way: a day that cannot be read, a file that is locked. What another page has
// stays, and what was to go is gone as soon as it can be.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, findSoundVersions, finishForgettingNow, forgetHistoryPaths, getHistoryDay, getHistoryDayFile, getPageVersionDetail, listPageHistory, pruneHistory } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { mergeJsonlContent } from '../server/sync/merge.mjs';
import { removedFrom } from '../server/sync/removed.mjs';
import { createAnnotation, deleteAnnotation, restoreAnnotation, updateAnnotation } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('PASS: ' + name);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name}\n  ${err.stack}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-forget-'));
const NOTE = 'memory/notes/Gone.md', OTHER = 'memory/notes/Other.md';
async function archive(name) {
  const dir = path.join(root, name);
  await ensureArchiveLayout(dir);
  await fs.mkdir(path.join(dir, 'memory', 'notes'), { recursive: true });
  return {
    dir,
    write: (rel, text) => fs.writeFile(path.join(dir, ...rel.split('/')), text),
    remove: (rel) => fs.unlink(path.join(dir, ...rel.split('/'))),
    day: (n) => captureArchiveSnapshot(dir, { auto: true, day: `2026-12-0${n}`, now: Date.parse(`2026-12-0${n}T10:00:00Z`), machineTag: 'm-one' }),
    record: (id) => path.join(dir, 'history', 'days', `${id}.json`),
    forget: (relPath) => forgetHistoryPaths(dir, { relPath }),
    // Every text that history and the trash still hold.
    async held() {
      const out = [];
      for (const top of ['history/objects', '.trash']) {
        const at = path.join(dir, ...top.split('/'));
        for (const f of await fs.readdir(at, { recursive: true, withFileTypes: true }).catch(() => [])) {
          if (f.isFile()) out.push(await fs.readFile(path.join(f.parentPath, f.name), 'utf8'));
        }
      }
      return out;
    },
  };
}
// The part of a day that has arrived: up to and with the entry of this page.
async function cutAfter(file, rel) {
  const raw = await fs.readFile(file, 'utf8'), at = raw.indexOf('"obj"', raw.indexOf(JSON.stringify(rel)));
  assert.ok(at > 0);
  await fs.writeFile(file, raw.slice(0, raw.indexOf('}', at) + 1));
  return raw;
}
async function locked(part, fn) {
  const { unlink } = fs;
  fs.unlink = async (file) => {
    if (String(file).includes(part)) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    return unlink(file);
  };
  try {
    return await fn();
  } finally {
    fs.unlink = unlink;
  }
}
// Another program holds these files: they cannot even be read.
async function held(files, fn) {
  const { readFile, unlink } = fs;
  const no = (real) => async (file, ...how) => {
    if (files.includes(String(file))) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return real(file, ...how);
  };
  Object.assign(fs, { readFile: no(readFile), unlink: no(unlink) });
  try {
    return await fn();
  } finally {
    Object.assign(fs, { readFile, unlink });
  }
}
const OBJECTS = path.join('history', 'objects');
// The records that still have a kept copy to remove.
async function waiting(a) {
  const at = path.join(a.dir, 'history', 'forgotten');
  const out = [];
  for (const name of await fs.readdir(at).catch(() => [])) {
    const { files } = await fs.readFile(path.join(at, name), 'utf8').then(JSON.parse).catch(() => ({ files: ['?'] }));
    if (files.length) out.push(name);
  }
  return out;
}

/** A day of another computer with both pages, and `arrive`, which brings it and its words back after they were taken away. */
async function fromElsewhere(a, id = '2026-12-01', at = '2026-12-01T12:00:00Z') {
  await a.write(OTHER, 'Of another page.\n');
  await a.write(NOTE, 'Words to forget.\n');
  const theirs = await captureArchiveSnapshot(a.dir, { auto: true, day: id, now: Date.parse(at), machineTag: 'm-two', prune: false });
  const day = await fs.readFile(a.record(theirs.id), 'utf8');
  const obj = path.join(a.dir, 'history', 'objects', ...JSON.parse(day).files.find((f) => f.path === NOTE).obj.split('/'));
  await fs.unlink(a.record(theirs.id));
  return {
    id: theirs.id,
    async arrive() {
      await fs.writeFile(a.record(theirs.id), day);
      await fs.mkdir(path.dirname(obj), { recursive: true });
      await fs.writeFile(obj, 'Words to forget.\n');
    },
  };
}
const NOT_FOUND = (err) => err.status === 404 || err.statusCode === 404;

try {
  await check('another page had the same words, and only a day that cannot be read says so: they stay for it', async () => {
    const a = await archive('shared');
    await a.write(OTHER, 'The same words.\n');
    const first = await a.day(1);
    await a.remove(OTHER);
    await a.write(NOTE, 'The same words.\n');
    await a.day(2);
    const whole = await cutAfter(a.record(first.id), OTHER);

    const res = await a.forget(NOTE);
    assert.deepEqual([res.removedEntries, res.removedObjects, res.unreadableDays], [1, 0, 1]);
    // The next day is kept, and old ones are thinned, while the first is still cut off.
    await a.write(NOTE, 'Other words.\n');
    await a.day(3);
    await pruneHistory(a.dir);
    await fs.writeFile(a.record(first.id), whole);
    assert.equal((await getHistoryDayFile(a.dir, first.id, OTHER)).text, 'The same words.\n');
    // Nor does it go later, now that the day is there.
    await pruneHistory(a.dir);
    assert.equal((await getHistoryDayFile(a.dir, first.id, OTHER)).text, 'The same words.\n');
  });

  await check('a day that is locked keeps the words where they are, and says so: they go once it can be read', async () => {
    for (const shared of [false, true]) {
      const a = await archive('locked-day-' + shared);
      await a.write(OTHER, shared ? 'Words to forget.\n' : 'Of another page.\n');
      const first = await a.day(1);
      await a.remove(OTHER);
      await a.write(NOTE, 'Words to forget.\n');
      await a.day(2);
      await a.remove(NOTE);
      await held([a.record(first.id)], async () => {
        for (const time of ['first', 'second']) {
          const res = await a.forget(NOTE);
          assert.deepEqual([res.stuck, res.removedObjects, res.unreadableDays], [1, 0, 1], time);
        }
      });
      assert.equal((await waiting(a)).length, 1, 'written down once');
      assert.ok((await a.held()).includes('Words to forget.\n'));
      await a.day(3);
      assert.equal((await a.held()).includes('Words to forget.\n'), shared);
      assert.equal((await getHistoryDayFile(a.dir, first.id, OTHER)).text, shared ? 'Words to forget.\n' : 'Of another page.\n');
      assert.deepEqual(await waiting(a), []);
    }
  });

  await check('a day that could not be read gives the page up as soon as it can', async () => {
    for (const how of ['locked', 'cut off']) {
      const a = await archive('late-' + how.replace(' ', '-'));
      await a.write(OTHER, 'Of another page.\n');
      await a.write(NOTE, 'An older wording.\n');
      const first = await a.day(1);
      await a.write(NOTE, 'Words to forget.\n');
      await a.day(2);
      await a.remove(NOTE);
      if (how === 'locked') await held([a.record(first.id)], () => a.forget(NOTE));
      else {
        const raw = await fs.readFile(a.record(first.id), 'utf8');
        await fs.writeFile(a.record(first.id), raw.slice(0, 40));
        assert.equal((await a.forget(NOTE)).unreadableDays, 1);
        await fs.writeFile(a.record(first.id), raw);
      }
      await a.day(3);
      assert.deepEqual(await a.held(), ['Of another page.\n'], how);
      await assert.rejects(getHistoryDayFile(a.dir, first.id, NOTE), { statusCode: 404 });
      assert.ok(!(await fs.readFile(a.record(first.id), 'utf8')).includes('Gone.md'), 'nor is its name there');
      assert.deepEqual(await waiting(a), []);
    }
  });

  await check('a day of another computer that arrives after the forgetting gives the page up, and keeps the rest', async () => {
    for (const how of ['later', 'while it could not be read, and away for a while']) {
      const a = await archive('arrives-' + how.slice(0, 5));
      await a.write(OTHER, 'Of another page.\n');
      await a.write(NOTE, 'Words to forget.\n');
      const theirs = await captureArchiveSnapshot(a.dir, { auto: true, day: '2026-12-01', now: Date.parse('2026-12-01T12:00:00Z'), machineTag: 'm-two' });
      const day = await fs.readFile(a.record(theirs.id), 'utf8');
      const obj = path.join(a.dir, 'history', 'objects', ...JSON.parse(day).files.find((f) => f.path === NOTE).obj.split('/'));
      const words = await fs.readFile(obj);
      if (how === 'later') await fs.unlink(a.record(theirs.id));
      else await fs.writeFile(a.record(theirs.id), day.slice(0, 40));
      await a.day(2);
      await a.remove(NOTE);
      await a.forget(NOTE);
      await fs.unlink(a.record(theirs.id)).catch(() => {});
      await a.day(3);
      assert.deepEqual(await a.held(), ['Of another page.\n'], how);
      await fs.writeFile(a.record(theirs.id), day);
      await fs.mkdir(path.dirname(obj), { recursive: true });
      await fs.writeFile(obj, words);
      await a.day(4);
      assert.deepEqual([await a.held(), (await listPageHistory(a.dir, { relPath: NOTE })).versions], [['Of another page.\n'], []], how);
      assert.equal((await getHistoryDayFile(a.dir, theirs.id, OTHER)).text, 'Of another page.\n');
      assert.ok(!(await fs.readFile(a.record(theirs.id), 'utf8')).includes('Gone.md'), 'nor is its name there');
    }
  });

  await check('a day that has just arrived shows nothing of the page, and going back to it does not bring the page back', async () => {
    const a = await archive('just-arrived');
    const theirs = await fromElsewhere(a);
    await a.day(2);
    await a.remove(NOTE);
    await a.forget(NOTE);
    await theirs.arrive();
    assert.deepEqual((await listPageHistory(a.dir, { relPath: NOTE })).versions, []);
    assert.deepEqual((await getHistoryDay(a.dir, theirs.id)).files.map((f) => f.path).filter((p) => p.startsWith('memory/notes/')), [OTHER]);
    await assert.rejects(getHistoryDayFile(a.dir, theirs.id, NOTE), NOT_FOUND);
    await assert.rejects(getPageVersionDetail(a.dir, { relPath: NOTE, versionId: `snap:${theirs.id}` }), NOT_FOUND);
    assert.equal((await findSoundVersions(a.dir, [NOTE], { sound: () => true, here: async () => true })).size, 0);
    await a.write(OTHER, 'Changed since.\n');
    assert.equal((await restoreArchiveToDaySafe(a.dir, theirs.id, { keepNewerFiles: true })).ok, true);
    assert.equal(await fs.readFile(path.join(a.dir, ...OTHER.split('/')), 'utf8'), 'Of another page.\n', 'the other page is as on that day');
    await assert.rejects(fs.access(path.join(a.dir, ...NOTE.split('/'))), 'and the forgotten one is not there');
  });

  await check('what was forgotten on another system is the same page here, and one whose name differs in capitals is not', async () => {
    const print = (name) => crypto.createHash('sha256').update(name, 'utf8').digest('hex');
    for (const [system, page] of [['Linux', print(NOTE)], ['Windows', `any:${print(NOTE.toLowerCase())}`]]) {
      const a = await archive('from-' + system);
      const theirs = await fromElsewhere(a);
      await a.remove(NOTE);
      await a.day(2);
      await fs.mkdir(path.join(a.dir, 'history', 'forgotten'), { recursive: true });
      await fs.writeFile(path.join(a.dir, 'history', 'forgotten', '20261202T120000000Z-aaaa1111.json'), JSON.stringify({ at: '2026-12-02T12:00:00.000Z', pages: [page], files: [] }));
      await theirs.arrive();
      // Only Linux can have both.
      const day = JSON.parse(await fs.readFile(a.record(theirs.id), 'utf8'));
      const other = day.files.find((f) => f.path === OTHER);
      day.files.push({ ...other, path: 'memory/notes/gone.md' });
      await fs.writeFile(a.record(theirs.id), JSON.stringify(day));
      await a.day(3);
      const left = JSON.parse(await fs.readFile(a.record(theirs.id), 'utf8')).files.map((f) => f.path).filter((p) => p.startsWith('memory/notes/'));
      assert.deepEqual(left.sort(), system === 'Linux' ? [OTHER, 'memory/notes/gone.md'] : [OTHER], system);
      assert.ok(!(await a.held()).includes('Words to forget.\n'), system);
    }
  });

  await check('forgotten once more by a clock that is behind: the later of the two times counts', async () => {
    const a = await archive('clocks');
    const soon = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
    const theirs = await fromElsewhere(a, soon(2).slice(0, 10), soon(2));
    await a.day(1);
    await a.forget(NOTE);
    const dir = path.join(a.dir, 'history', 'forgotten');
    const [name] = await fs.readdir(dir);
    const rec = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'));
    await fs.writeFile(path.join(dir, name), JSON.stringify({ ...rec, at: soon(5) }));
    await a.forget(NOTE);
    await theirs.arrive();
    assert.deepEqual((await listPageHistory(a.dir, { relPath: NOTE })).versions, []);
  });

  await check('a day that arrives and is thinned out at once takes the words along, also beside one that cannot be read', async () => {
    const a = await archive('thinned');
    const theirs = await fromElsewhere(a);
    await a.remove(NOTE);
    await a.day(2);
    await a.forget(NOTE);
    await a.day(3);
    await a.day(4);
    await theirs.arrive();
    const half = a.record('2026-12-05-m-two');
    await fs.writeFile(half, '{"id":"2026-12-05-m-two","files":[');
    await pruneHistory(a.dir, { keepDaily: 1, keepWeekly: 1, keepMonthly: 1 });
    await assert.rejects(fs.access(a.record(theirs.id)), 'it is thinned out');
    await fs.unlink(half);
    await pruneHistory(a.dir, { keepDaily: 1, keepWeekly: 1, keepMonthly: 1 });
    assert.ok(!(await a.held()).includes('Words to forget.\n'));
  });

  await check('the page written again since stays in the days kept since, also in one that could not be read then', async () => {
    const a = await archive('since');
    await a.write(NOTE, 'Words to forget.\n');
    await a.day(1);
    const today = await captureArchiveSnapshot(a.dir, { auto: true, machineTag: 'm-one' });
    await held([a.record(today.id)], () => a.forget(NOTE));
    await a.write(NOTE, 'Written again.\n');
    await new Promise((r) => setTimeout(r, 5));
    await captureArchiveSnapshot(a.dir, { auto: true, machineTag: 'm-one' });
    await pruneHistory(a.dir);
    assert.equal((await getHistoryDayFile(a.dir, today.id, NOTE)).text, 'Written again.\n');
    assert.deepEqual([await a.held(), await waiting(a)], [['Written again.\n'], []]);
  });

  await check('a list of what is to go that has arrived in part takes nothing from another', async () => {
    const a = await archive('part');
    await a.write(NOTE, 'Words to forget.\n');
    await a.write(OTHER, 'Of another page.\n');
    const first = await a.day(1);
    await a.day(2);
    await a.remove(NOTE);
    await a.remove(OTHER);
    await cutAfter(a.record(first.id), NOTE);
    await locked(OBJECTS, () => a.forget(NOTE));
    const [name] = await waiting(a), at = path.join(a.dir, 'history', 'forgotten', name), raw = await fs.readFile(at, 'utf8');
    await fs.writeFile(at, raw.slice(0, 30));
    await a.forget(OTHER);
    assert.ok((await a.held()).includes('Words to forget.\n'));
    await fs.writeFile(at, raw);
    await a.day(3);
    assert.ok(!(await a.held()).includes('Words to forget.\n'));
  });

  await check('a day that cannot be read names the words for the forgotten page alone: they go', async () => {
    const a = await archive('own');
    await a.write(NOTE, 'Words to forget.\n');
    const first = await a.day(1);
    await a.day(2);
    await cutAfter(a.record(first.id), NOTE);
    const res = await a.forget(NOTE);
    assert.deepEqual([res.removedObjects, res.stuck, res.unreadableDays], [1, 0, 1]);
    assert.deepEqual(await a.held(), []);
  });

  await check('a kept copy that was locked goes the next time, also while a day cannot be read', async () => {
    for (const again of ['forget', 'the next day', 'the next hour']) {
      const a = await archive('locked-' + again.replaceAll(' ', '-'));
      await a.write(NOTE, 'Words to forget.\n');
      const first = await a.day(1);
      await a.day(2);
      await a.remove(NOTE);
      await cutAfter(a.record(first.id), NOTE);
      for (const time of ['first', 'second']) assert.equal((await locked(OBJECTS, () => a.forget(NOTE))).stuck, 1, time);
      assert.deepEqual(await a.held(), ['Words to forget.\n']);
      await fs.rm(path.join(a.dir, '.alexandria'), { recursive: true, force: true }); // a cache, which may be deleted
      if (again === 'forget') assert.deepEqual([(await a.forget(NOTE)).stuck, (await a.held()).length], [0, 0]);
      else {
        await (again === 'the next day' ? a.day(3) : finishForgettingNow(a.dir));
        assert.deepEqual(await a.held(), [], 'gone with ' + again);
      }
    }
  });

  await check('a copy in the trash that is locked is said to be there still, and goes the next time', async () => {
    const a = await archive('trash');
    await a.write(NOTE, 'Words to forget.\n');
    const first = await a.day(1);
    await a.day(2);
    await fs.mkdir(path.join(a.dir, '.trash'), { recursive: true });
    await fs.writeFile(path.join(a.dir, '.trash', '20261201T080000000Z-0a0b0c0d-memory__notes__Gone.md'), 'Words to forget.\n');
    await cutAfter(a.record(first.id), NOTE);
    const res = await locked('.trash', () => a.forget(NOTE));
    assert.deepEqual([res.stuck, res.removedCopies, res.removedObjects], [1, 0, 1]);
    await finishForgettingNow(a.dir);
    assert.deepEqual(await fs.readdir(path.join(a.dir, '.trash')), [], 'within the hour');
    assert.equal((await a.forget(NOTE)).stuck, 0);
    assert.deepEqual(await a.held(), []);
  });

  await check('a copy in the trash that another program holds: the page is forgotten all the same, and its days are listed', async () => {
    const a = await archive('trash-held');
    await a.write(NOTE, 'Words to forget.\n');
    await a.day(1);
    const copy = path.join(a.dir, '.trash', '20261201T080000000Z-0a0b0c0d-memory__notes__Gone.md');
    await fs.mkdir(path.dirname(copy), { recursive: true });
    await fs.writeFile(copy, 'An older wording.\n');
    await held([copy], async () => {
      assert.equal((await listPageHistory(a.dir, { relPath: NOTE })).versions.length, 1);
      const res = await a.forget(NOTE);
      assert.deepEqual([res.stuck, res.removedEntries, res.removedObjects], [1, 1, 1]);
    });
    await a.remove(NOTE);
    await a.day(2);
    assert.deepEqual([await a.held(), await waiting(a)], [[], []]);
  });

  /** What was put aside when you went back to a day: the pages, by their words. */
  const aside = async (a) => {
    const trash = path.join(a.dir, '.trash'), out = [];
    for (const e of await fs.readdir(trash, { recursive: true, withFileTypes: true })) if (e.isFile() && e.parentPath.includes('pre-history-restore-')) out.push(await fs.readFile(path.join(e.parentPath, e.name), 'utf8'));
    return out.sort();
  };
  const wentBack = async (name) => {
    const a = await archive(name);
    await a.write(NOTE, 'Words to forget.\n');
    await a.write(OTHER, 'Other words.\n');
    const first = await a.day(1);
    await a.write(NOTE, 'More words to forget.\n');
    await a.write(OTHER, 'More of the other words.\n');
    await restoreArchiveToDaySafe(a.dir, first.id);
    assert.deepEqual(await aside(a), ['More of the other words.\n', 'More words to forget.\n']);
    return a;
  };
  await check('what was put aside when you went back to a day goes too, and only of this page', async () => {
    const a = await wentBack('aside');
    const res = await a.forget(NOTE);
    assert.deepEqual([res.removedCopies, res.stuck], [1, 0]);
    assert.deepEqual(await aside(a), ['More of the other words.\n']);
    assert.equal((await a.forget(OTHER)).removedCopies, 1);
    assert.ok(!(await fs.readdir(path.join(a.dir, '.trash'))).some((n) => n.startsWith('pre-history-restore-')), 'an empty folder goes too');
    // It is written anew, and put aside again: that is of later than the forgetting.
    await a.write(NOTE, 'New words.\n');
    const now = await captureArchiveSnapshot(a.dir, { name: 'Now' });
    await a.write(NOTE, 'Newer words.\n');
    await restoreArchiveToDaySafe(a.dir, now.id);
    await finishForgettingNow(a.dir);
    assert.deepEqual(await aside(a), ['Newer words.\n']);
  });
  await check('one that is locked, or was forgotten by an earlier version of the app, goes within the hour', async () => {
    const a = await wentBack('aside-locked');
    const dir = (await fs.readdir(path.join(a.dir, '.trash'))).find((n) => n.startsWith('pre-history-restore-'));
    const res = await locked(path.join('.trash', dir), () => a.forget(NOTE));
    assert.deepEqual([res.removedCopies, res.stuck], [0, 1]);
    assert.equal((await aside(a)).length, 2);
    await finishForgettingNow(a.dir);
    assert.deepEqual(await aside(a), ['More of the other words.\n']);
  });
  await check('what a going back that was cut off may still need stays until it has ended', async () => {
    const a = await wentBack('aside-needed');
    const trash = path.join(a.dir, '.trash'), dir = (await fs.readdir(trash)).find((n) => n.startsWith('pre-history-restore-'));
    const journal = path.join(trash, '.history-restore-in-progress-0123456789ab.json');
    await fs.writeFile(journal, JSON.stringify({ phase: 'swapping', preservedRel: `.trash/${dir}` }));
    const res = await a.forget(NOTE);
    assert.deepEqual([res.removedCopies, res.stuck, (await aside(a)).length], [0, 1, 2]);
    await fs.rm(journal);
    await finishForgettingNow(a.dir);
    assert.deepEqual(await aside(a), ['More of the other words.\n']);
  });

  /** You mark a passage in this book. */
  async function markIn(a, workId, note) {
    await fs.mkdir(path.join(a.dir, 'books', workId), { recursive: true });
    await fs.writeFile(path.join(a.dir, 'books', workId, 'meta.json'), JSON.stringify({ id: workId, title: workId }));
    return (await createAnnotation(a.dir, { workId, quote: 'It was.', note })).annotation;
  }
  await check('the words of a mark that you removed go with the earlier days of its book, and no other mark', async () => {
    const a = await archive('marks');
    // The names in the trash are cut after forty letters: these two books have the same there.
    const LONG = 'w-a-very-long-title-that-goes-on-and-on-for', BOOK = `${LONG}-one`, TWIN = `${LONG}-two`;
    const file = path.join(a.dir, 'notes', `${BOOK}.jsonl`);
    const mark = (workId, note) => markIn(a, workId, note);
    const stays = await mark(BOOK, 'Stays.'), back = await mark(BOOK, 'Back.'), goes = await mark(BOOK, 'Goes at first.');
    const twin = await mark(TWIN, 'Of the twin.');
    await mark(TWIN, 'Stays there.');
    await updateAnnotation(a.dir, stays.id, { note: 'Stays, changed.' });
    await updateAnnotation(a.dir, goes.id, { note: 'Goes in the end.' });
    const elsewhere = (await fs.readFile(file, 'utf8')).split('\n').find((l) => l.includes('Goes'));
    const gone = await deleteAnnotation(a.dir, goes.id), was = await deleteAnnotation(a.dir, back.id);
    await restoreAnnotation(a.dir, back.id, { trash: was.trash, workId: BOOK });
    await deleteAnnotation(a.dir, twin.id);
    const now = await fs.readFile(file, 'utf8');
    const held = async (...texts) => { const all = (await a.held()).join('\n'); return texts.filter((t) => all.includes(t)); };
    const others = ['Of the twin.', '"Stays."', 'Back.'];
    assert.deepEqual(await held('Goes at first.', 'Goes in the end.', ...others), ['Goes at first.', 'Goes in the end.', ...others]);

    const res = await a.forget(`notes/${BOOK}.jsonl`);
    assert.deepEqual(await held('Goes at first.', 'Goes in the end.', ...others), others);
    assert.deepEqual([res.removedCopies, res.stuck, await fs.readFile(file, 'utf8')], [2, 0, now]);
    await assert.rejects(restoreAnnotation(a.dir, goes.id, { trash: gone.trash, workId: BOOK }));
    // Another computer has it still: a sync does not bring it back.
    const merged = mergeJsonlContent(now, `${now}${elsewhere}\n`, { domain: 'annotations', removed: await removedFrom(a.dir, `notes/${BOOK}.jsonl`) });
    assert.ok(JSON.stringify(merged).includes('Back.') && !JSON.stringify(merged).includes('Goes'));
    assert.equal((await a.forget(`notes/${BOOK}.jsonl`)).removedCopies, 0);
  });
  await check('one that is locked goes within the hour', async () => {
    const a = await archive('marks-locked');
    await markIn(a, 'w-one', 'Stays.');
    await deleteAnnotation(a.dir, (await markIn(a, 'w-one', 'Goes.')).id);
    const res = await locked('.trash', () => a.forget('notes/w-one.jsonl'));
    assert.deepEqual([res.removedCopies, res.stuck], [0, 1]);
    await finishForgettingNow(a.dir);
    assert.ok(!(await a.held()).some((x) => x.includes('Goes.')));
  });

  await check('words that were to go and are written again since stay', async () => {
    const a = await archive('again');
    await a.write(NOTE, 'Words to forget.\n');
    await a.day(1);
    await a.remove(NOTE);
    await locked(OBJECTS, () => a.forget(NOTE));
    await a.write(OTHER, 'Words to forget.\n');
    const now = await a.day(2);
    await pruneHistory(a.dir);
    assert.equal((await getHistoryDayFile(a.dir, now.id, OTHER)).text, 'Words to forget.\n');
  });
} finally {
  closeAllArchiveIndexes();
  closeAllNoteIndexes();
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
