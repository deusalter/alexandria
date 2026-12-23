// Forgetting a page while something is in the way: a day that cannot be read, a file that is locked. What another page has
// stays, and what was to go is gone as soon as it can be.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, getHistoryDayFile, listPageHistory, pruneHistory } from '../server/history/engine.mjs';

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
    for (const again of ['forget', 'the next day']) {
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
        await a.day(3);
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
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
