#!/usr/bin/env node
// Going back to a day must not hurt what came after it: pages made private since stay private, words
// written meanwhile stay, another computer's unfinished restore is left alone, a deleted book stays whole.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths } from '../server/history/engine.mjs';
import {
  getHistoryRestoreStatus,
  historyRestoreJournalPath,
  recoverInterruptedHistoryRestore,
  restoreArchiveToDaySafe,
} from '../server/history/restore.mjs';
import { restoreWork, trashWork } from '../server/import/works.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { isExcluded, setExclusion } from '../server/memory/privacy.mjs';
import { isNoteAllowedForAgents, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { moveNoteOrFolder } from '../server/notes/store.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  } finally {
    resetAtomicFsHooks();
  }
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-restore-safety-'));
const abs = (dir, rel) => path.join(dir, ...rel.split('/'));
const read = (dir, rel) => fs.readFile(abs(dir, rel), 'utf8').catch(() => null);
const write = (dir, rel, text) => atomicWriteFile(abs(dir, rel), text, 'utf8');
const note = (name) => `memory/notes/${/\.(markdown|txt)$/.test(name) ? name : `${name}.md`}`;
const daysOf = { day: '2026-12-18', now: Date.parse('2026-12-18T10:00:00Z'), auto: true };
const trashNames = (dir) => fs.readdir(path.join(dir, '.trash')).catch(() => []);

async function archive(name, files) {
  const dir = path.join(tmpRoot, name);
  await ensureArchiveLayout(dir);
  for (const [rel, text] of Object.entries(files)) await write(dir, rel, text);
  return dir;
}

const JOURNAL = '# Journal\n\nThe letter I never sent is under the stairs.\nNobody in the house knows about it.\n';

try {
  await check('a note moved into a private folder since does not come back open to agents', async () => {
    const dir = await archive('private-folder', { [note('Journal')]: JOURNAL, [note('Other')]: 'Still here.\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    const srv = await startServer({ archiveDir: dir, port: 0 });
    const api = async (method, url, body) => {
      const base = `http://${srv.host}:${srv.port}`;
      const res = await fetch(base + url, {
        method,
        headers: { Origin: base, 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.ok(res.ok, `${url}: ${res.status}`);
      return res.json();
    };
    try {
      await fs.mkdir(abs(dir, 'memory/notes/Private'), { recursive: true });
      await api('PUT', '/api/notes/privacy', { folder: 'Private', allowAgents: false });
      await api('POST', '/api/notes/move', { from: 'Journal.md', to: 'Private/Journal.md' });
      const rules = JSON.parse(await read(dir, 'privacy/exclusions.json')).items;
      const there = await api('POST', `/api/history/days/${day.id}/restore`, {});
      assert.equal(await read(dir, note('Journal')), JOURNAL);
      assert.ok(there.madePrivate.includes(note('Journal')));
      assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), false);
      assert.equal(await isNoteAllowedForAgents(dir, 'Other.md'), true, 'A note that never left stays as it was');

      const back = await api('POST', `/api/history/days/${there.checkpointId}/restore`, {});
      assert.equal(await read(dir, note('Journal')), null);
      assert.deepEqual(JSON.parse(await read(dir, 'privacy/exclusions.json')).items, rules, 'The undo takes the rule back');
      await api('POST', `/api/history/days/${back.checkpointId}/restore`, {});
      assert.equal(await read(dir, note('Journal')), JOURNAL);
      assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), false, 'Undoing the undo keeps it private too');
    } finally {
      await srv.close();
    }
  });

  await check('a private note renamed since does not come back open, also where another note has its old name', async () => {
    const dir = await archive('private-rename', { [note('Journal')]: JOURNAL, [note('Diary')]: `${JOURNAL}More.\n` });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await write(dir, 'privacy/exclusions.json', JSON.stringify({ items: [{ ref: 'note:Journal.md' }, { ref: 'note:Diary.md' }] }));
    await moveNoteOrFolder(dir, 'Journal.md', 'Health.md');
    await moveNoteOrFolder(dir, 'Diary.md', 'Health 2.md');
    await write(dir, note('Diary'), 'Shopping: bread and two lemons.\n');
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.deepEqual(there.madePrivate, [note('Diary'), note('Journal')]);
    for (const n of ['Journal.md', 'Diary.md', 'Health.md', 'Health 2.md']) assert.equal(await isNoteAllowedForAgents(dir, n), false, n);

    const manifest = `history/days/${there.checkpointId}.json`;
    await forgetHistoryPaths(dir, { relPath: note('Diary') });
    const { files, ...told } = JSON.parse(await read(dir, manifest));
    assert.doesNotMatch(JSON.stringify(told), /Diary/, 'nor by what that restore did');
    assert.ok(files.some((f) => f.path === note('Diary')), 'The shopping list that had its name is another note');
    await forgetHistoryPaths(dir, { relPath: note('Diary'), on: `snap:${there.checkpointId}` });
    assert.doesNotMatch(await read(dir, manifest), /Diary/, 'A forgotten note is not named by the checkpoint');
  });

  await check('a private mark in a book that had another id on that day comes back private under that one, the others as they were', async () => {
    const marks = (...all) => all.map((m) => JSON.stringify({ workId: 'work-a', chapterId: 'work-a-01', quote: 'the lamp', createdAt: '2026-12-01T10:00:00Z', ...m })).join('\n') + '\n';
    const secret = { uids: ['u-1'], note: 'Nobody knows' }, open = { id: 'a-2', uids: ['u-2'], note: 'For all' };
    const dir = await archive('private-mark', { 'notes/work-a.jsonl': marks({ id: 'a-1', ...secret }, open), 'notes/work-b.jsonl': marks({ id: 'a-3', ...secret, uids: ['u-3'] }) });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await write(dir, 'notes/work-a.jsonl', marks({ id: 'a-1', uids: ['u-9'], note: 'Of the other computer' }, { id: 'a-1-abcdef', ...secret }, open));
    await setExclusion(dir, 'a-1-abcdef', true, { kind: 'note' });
    await setExclusion(dir, 'a-3-abcdef', true, { kind: 'note' });
    await fs.unlink(abs(dir, 'notes/work-b.jsonl')); // all its marks were taken out since
    assert.equal(await isExcluded(dir, 'a-1'), false);
    const seen = [];
    await restoreArchiveToDaySafe(dir, day.id, { _beforeWrite: async (rel) => { if (rel.startsWith('notes/')) seen.push(await isExcluded(dir, rel.includes('work-a') ? 'a-1' : 'a-3')); } });
    assert.match(await read(dir, 'notes/work-a.jsonl'), /"id":"a-1".*Nobody knows/);
    assert.deepEqual(seen, [true, true], 'private before it is written');
    assert.equal(await isExcluded(dir, 'a-1'), true);
    assert.equal(await isExcluded(dir, 'a-3'), true, 'also where the file was gone');
    assert.equal(await isExcluded(dir, 'a-2'), false);
  });

  await check('a note moved into a folder that was private already, and deleted there, does not come back open', async () => {
    const dir = await archive('private-gone', { [note('Journal')]: JOURNAL, [note('Private/Old')]: 'Old.\n' });
    await setFolderAgentAccess(dir, 'Private', false);
    const day = await captureArchiveSnapshot(dir, daysOf);
    await moveNoteOrFolder(dir, 'Journal.md', 'Private/Journal.md');
    await captureArchiveSnapshot(dir, { ...daysOf, day: '2026-12-19', now: daysOf.now + 86400e3 });
    await fs.unlink(abs(dir, note('Private/Journal')));
    await restoreArchiveToDaySafe(dir, day.id);
    assert.equal(await read(dir, note('Journal')), JOURNAL);
    assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), false);
  });

  await check('a private note comes back private when its words changed since and a new note has its old name', async () => {
    const dir = await archive('private-taken', { [note('Journal')]: JOURNAL, [note('Pins')]: 'pin 4821\nbank Ab\n', [note('Edited')]: 'One line.\n',
      [note('Shortened')]: '# Week\n\nThe garden wants water.\nCall the printer about the proofs.\nA line that went out since.\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await setFolderAgentAccess(dir, 'Private', false);
    for (const n of ['Journal', 'Pins']) await moveNoteOrFolder(dir, `${n}.md`, `Private/${n}.md`);
    await write(dir, note('Private/Journal'), 'Every word of this page is new.\n');
    await write(dir, note('Private/Pins'), 'pin 4821\nbank Ab\ndoor 9\n');
    for (const n of ['Journal', 'Pins']) await write(dir, note(n), 'Shopping: bread and two lemons.\n');
    await write(dir, note('Edited'), 'One line.\nAnd another.\n');
    await write(dir, note('Shortened'), '# Week\n\nThe garden wants water.\nCall the printer about the proofs.\n');
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.deepEqual(there.madePrivate, [note('Journal'), note('Pins')]);
    assert.equal(await isNoteAllowedForAgents(dir, 'Edited.md'), true, 'A page that was only written on stays as open as it was');
    assert.equal(await isNoteAllowedForAgents(dir, 'Shortened.md'), true, 'And so does one that lost a line');
  });

  const LETTER = 'The letter I never sent is under the stairs.';
  const cases = {
    'the new note has the same heading': {
      day: { Journal: `# Journal\n\n${LETTER}\nNobody in the house knows about it.\n` },
      move: ['Journal', 'Private/Journal'],
      now: { 'Private/Journal': '# Journal\n\nA wholly different entry today.\nAnd a second new sentence.\n', Journal: '# Journal\n\nShopping: bread and two lemons.\n' },
    },
    'the new note is only a heading': {
      day: { Journal: `# Journal\n\n${LETTER}\n` },
      move: ['Journal', 'Private/Journal'],
      now: { 'Private/Journal': '# Journal\n\nA wholly different entry today.\n', Journal: '# Journal\n' },
    },
    'one line of it is still in the private note': {
      day: { Journal: `# Journal\n\n${LETTER}\n- mum\n` },
      move: ['Journal', 'Private/Diary'],
      now: { 'Private/Diary': `# Diary\n\n${LETTER}\n- dad\n`, Journal: '# Journal\nShopping: bread and two lemons.\n' },
    },
    'the line was cut out and put into a private note': {
      day: { Journal: `# Journal\n\nBread.\n${LETTER}\n`, 'Private/Diary': '# Diary\n\nRain all of Monday.\n' },
      now: { 'Private/Diary': `# Diary\n\nRain all of Monday.\n${LETTER}\n`, Journal: '# Journal\n\nBread.\n' },
    },
    'the new note is from the same template': {
      day: { Journal: `Morning pages\n\nWhat went well today:\n${LETTER}\nWhat I am grateful for:\n` },
      move: ['Journal', 'Private/Journal'],
      now: {
        'Private/Journal': 'Morning pages\n\nWhat went well today:\nSaid differently now, at more length.\nWhat I am grateful for:\n',
        Journal: 'Morning pages\n\nWhat went well today:\nWhat I am grateful for:\n',
      },
    },
    'the template stands in other open notes, and the private note was written anew': {
      day: { Journal: `Morning pages\n${LETTER}\n`, Monday: 'Morning pages\nRain.\n' },
      move: ['Journal', 'Private/Journal'],
      now: { 'Private/Journal': 'Said differently now.\n', Journal: 'Morning pages\n' },
    },
    'the words are in its front matter': {
      day: { Journal: `---\nsummary: ${LETTER}\n---\nshared line of the page here\n` },
      move: ['Journal', 'Private/Journal'],
      now: { Journal: 'shared line of the page here\n' },
    },
    'the words stood between two rules': {
      day: { Journal: `---\n${LETTER}\n---\nshared line of the page here\n`, 'Private/Diary': 'x\n' },
      now: { 'Private/Diary': `x\n${LETTER}\n`, Journal: 'shared line of the page here\n' },
    },
    'the line is in a list in the private note': {
      day: { Journal: `Bread and lemons.\n${LETTER}\n`, 'Private/Diary': 'x\n' },
      now: { 'Private/Diary': `x\n- ${LETTER}\n`, Journal: 'Bread and lemons.\n' },
    },
    ...Object.fromEntries(['Diary.markdown', 'Diary.txt'].map((diary) => [`the line went into ${diary}, and another note was made private`, {
      day: { Journal: `Bread and lemons.\n${LETTER}\n`, [`Private/${diary}`]: 'Rain all of Monday.\n' },
      now: { [`Private/${diary}`]: `Rain all of Monday.\n${LETTER}\n`, Journal: 'Bread and lemons.\n', 'Private/New': 'Something else.\n' },
    }])),
    'its words went into a private note and it was deleted': {
      day: { Journal: `${LETTER}\n`, 'Private/Diary': 'Rain all of Monday.\n' },
      now: { 'Private/Diary': `Rain all of Monday.\n${LETTER}\n` },
      gone: 'Journal',
    },
  };
  await check('words that now stand only in a private note are not opened again', async () => {
    for (const [i, [name, c]] of Object.entries(cases).entries()) {
      const dir = await archive(`private-words-${i}`, Object.fromEntries(Object.entries(c.day).map(([n, text]) => [note(n), text])));
      await fs.mkdir(abs(dir, 'memory/notes/Private'), { recursive: true });
      await setFolderAgentAccess(dir, 'Private', false);
      const day = await captureArchiveSnapshot(dir, daysOf);
      if (c.move) await moveNoteOrFolder(dir, `${c.move[0]}.md`, `${c.move[1]}.md`);
      if (c.gone) await fs.unlink(abs(dir, note(c.gone)));
      for (const [n, text] of Object.entries(c.now)) await write(dir, note(n), text);
      const there = await restoreArchiveToDaySafe(dir, day.id);
      assert.deepEqual(there.madePrivate, [note('Journal')], name);
      assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), false, name);
      const back = await restoreArchiveToDaySafe(dir, there.checkpointId);
      assert.deepEqual(back.madePrivate, [], `${name}: the undo makes nothing private`);
      assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), true, name);
    }
  });

  await check('a private note edited between a crash and the next start stays private', async () => {
    const dir = await archive('private-crash', { [note('Journal')]: JOURNAL, [note('Other')]: 'day\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await setFolderAgentAccess(dir, 'Private', false);
    await moveNoteOrFolder(dir, 'Journal.md', 'Private/Journal.md');
    await write(dir, note('Other'), 'now\n');
    await assert.rejects(restoreArchiveToDaySafe(dir, day.id, { _faultAfter: 'mid-swap' }), { code: 'SIMULATED_CRASH' });
    assert.equal(await read(dir, note('Journal')), JOURNAL);
    await fs.appendFile(abs(dir, note('Journal')), 'One more line.\n');
    const recovered = await recoverInterruptedHistoryRestore(dir);
    assert.deepEqual([recovered.endedIn, recovered.madePrivate], ['old', [note('Journal')]]);
    assert.equal(await read(dir, note('Journal')), `${JOURNAL}One more line.\n`);
    assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), false);
  });

  await check('a record that cannot be written does not turn a finished restore into a failure', async () => {
    const dir = await archive('no-record', { [note('1')]: 'day 1\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await write(dir, note('1'), 'now 1\n');
    await fs.writeFile(abs(dir, 'history/restores'), ''); // a file where the folder must go
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.equal(there.warnings.length, 1);
    assert.equal((await getHistoryRestoreStatus(dir)).pendingRecovery, false);
  });

  await check('a deleted note comes back as open as it was when nothing was made private since', async () => {
    const dir = await archive('still-open', { [note('Gone')]: 'Words.\n', [note('Private/Old')]: 'Old.\n' });
    await setFolderAgentAccess(dir, 'Private', false);
    const day = await captureArchiveSnapshot(dir, daysOf);
    await fs.unlink(abs(dir, note('Gone')));
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.deepEqual(there.madePrivate, []);
    assert.equal(await isNoteAllowedForAgents(dir, 'Gone.md'), true);
  });

  await check('words another program writes during a restore are left as they are', async () => {
    const files = { [note('A')]: 'day A\n', [note('B')]: 'day B\n', [note('Gone')]: 'day Gone\n' };
    const dir = await archive('meanwhile', files);
    const day = await captureArchiveSnapshot(dir, daysOf);
    await write(dir, note('A'), 'now A\n');
    await write(dir, note('B'), 'now B\n');
    await fs.unlink(abs(dir, note('Gone')));
    await write(dir, note('New'), 'new\n');
    await write(dir, note('New 2'), 'new 2\n');
    const typed = { [note('A')]: 'typed A\n', [note('Gone')]: 'typed Gone\n', [note('New')]: 'typed New\n' };
    const there = await restoreArchiveToDaySafe(dir, day.id, {
      keepNewerFiles: false,
      _beforeWrite: async (rel) => {
        if (typed[rel]) await fs.writeFile(abs(dir, rel), typed[rel]);
      },
    });
    for (const [rel, text] of Object.entries(typed)) assert.equal(await read(dir, rel), text);
    assert.deepEqual(there.changedMeanwhile, Object.keys(typed).sort());
    assert.equal(await read(dir, note('B')), 'day B\n');
    assert.equal(await read(dir, note('New 2')), null);
    assert.deepEqual([there.restoredFiles, there.removedFiles], [1, 1]);
    await restoreArchiveToDaySafe(dir, there.checkpointId);
    assert.equal(await read(dir, note('Gone')), 'typed Gone\n', 'The undo does not take new words away');
  });

  const crashed = async (name) => {
    const names = ['1', '2', '3', '4', '5', '6'];
    const dir = await archive(name, Object.fromEntries(names.map((n) => [note(n), `day ${n}\n`])));
    const day = await captureArchiveSnapshot(dir, daysOf);
    for (const n of names) await write(dir, note(n), `now ${n}\n`);
    await assert.rejects(restoreArchiveToDaySafe(dir, day.id, { _faultAfter: 'mid-swap' }), { code: 'SIMULATED_CRASH' });
    const all = async (d = dir) => (await Promise.all(names.map((n) => read(d, note(n))))).join('');
    return { dir, day, all, now: names.map((n) => `now ${n}\n`).join('') };
  };
  const removeFromTrash = async (dir, prefix) => {
    for (const n of await trashNames(dir)) if (n.startsWith(prefix)) await fs.rm(path.join(dir, '.trash', n), { recursive: true });
  };

  await check('another computer leaves an unfinished restore to the computer that began it', async () => {
    const { dir, day, all, now } = await crashed('computer-a');
    const half = await all();
    const dirB = path.join(tmpRoot, 'computer-b');
    await fs.cp(dir, dirB, { recursive: true }); // .alexandria too, as a sync tool that takes everything does
    await removeFromTrash(dirB, '.staging-');
    const { hostname } = os;
    os.hostname = () => 'the-other-computer';
    try {
      const srv = await startServer({ archiveDir: dirB, port: 0 });
      await srv.close();
      assert.equal(await all(dirB), half);
      const status = await getHistoryRestoreStatus(dirB);
      assert.equal(status.pendingRecovery, false);
      assert.deepEqual(status.elsewhere.map((x) => x.phase), ['swapping']);
      await assert.rejects(restoreArchiveToDaySafe(dirB, day.id), { statusCode: 409 });
      assert.equal((await recoverInterruptedHistoryRestore(dirB, { here: true })).endedIn, 'old', 'Unless you ask it to');
      assert.equal(await all(dirB), now);
    } finally {
      os.hostname = hostname;
    }
    const srv = await startServer({ archiveDir: dir, port: 0 });
    await srv.close();
    assert.equal(await all(), now);
    assert.equal((await getHistoryRestoreStatus(dir)).lastReport.endedIn, 'old');
  });

  await check('recovery needs neither the staged files nor the copies put aside', async () => {
    const { dir, all, now } = await crashed('no-copies');
    await removeFromTrash(dir, '.staging-');
    await removeFromTrash(dir, 'pre-history-restore-');
    assert.equal((await recoverInterruptedHistoryRestore(dir)).endedIn, 'old');
    assert.equal(await all(), now);
  });

  await check('a file that cannot be put back is said, the others are put back, and it can be tried again', async () => {
    const { dir, all, now } = await crashed('cannot');
    const swapped = (await all()).split('\n').filter((l) => l.startsWith('day')).map((l) => l.slice(4));
    const lost = swapped[0];
    const journal = JSON.parse(await fs.readFile(await historyRestoreJournalPath(dir), 'utf8'));
    await removeFromTrash(dir, 'pre-history-restore-');
    const cp = JSON.parse(await read(dir, `history/days/${journal.checkpointId}.json`));
    const object = `history/objects/${cp.files.find((f) => f.path === note(lost)).obj}`;
    await fs.rename(abs(dir, object), abs(dir, 'aside'));
    const first = await recoverInterruptedHistoryRestore(dir);
    assert.deepEqual([first.ok, first.endedIn, first.notPutBack], [false, null, [note(lost)]]);
    assert.equal(await all(), now.replace(`now ${lost}`, `day ${lost}`));
    assert.equal((await getHistoryRestoreStatus(dir)).pendingRecovery, true);
    await fs.rename(abs(dir, 'aside'), abs(dir, object));
    assert.equal((await recoverInterruptedHistoryRestore(dir)).endedIn, 'old');
    assert.equal(await all(), now);
  });

  await check('a write that fails, and fails again on the way back, says so and leaves the rest as it was', async () => {
    const dir = await archive('fails-twice', { [note('1')]: 'day 1\n', [note('2')]: 'day 2\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await write(dir, note('1'), 'now 1\n');
    await write(dir, note('2'), 'now 2\n');
    let writes = 0;
    setAtomicFsHooks({
      sleep: async () => {},
      rename: async (src, dst) => {
        const stop = () => Promise.reject(Object.assign(new Error('held'), { code: 'EBUSY' }));
        if (dst === abs(dir, note('2'))) {
          while (writes === 0) await new Promise((r) => setTimeout(r, 5));
          return stop();
        }
        if (dst === abs(dir, note('1')) && writes++ > 0) return stop();
        return fs.rename(src, dst);
      },
    });
    await assert.rejects(restoreArchiveToDaySafe(dir, day.id), (err) => err.statusCode === 500 && err.message.includes(note('1')));
    resetAtomicFsHooks();
    assert.equal((await getHistoryRestoreStatus(dir)).pendingRecovery, true);
    assert.equal((await recoverInterruptedHistoryRestore(dir)).endedIn, 'old');
    assert.equal(await read(dir, note('1')), 'now 1\n');
    assert.equal(await read(dir, note('2')), 'now 2\n');
  });

  await check('a day that is back is back, also when the rule of a page cannot be taken away; that is done with the next', async () => {
    const dir = await archive('rule-stays', { [note('Journal')]: JOURNAL, [note('1')]: 'day 1\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await fs.mkdir(abs(dir, 'memory/notes/Private'), { recursive: true });
    await setFolderAgentAccess(dir, 'Private', false);
    await moveNoteOrFolder(dir, 'Journal.md', 'Private/Journal.md');
    await write(dir, note('1'), 'now 1\n');
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.ok(there.madePrivate.includes(note('Journal')));
    setAtomicFsHooks({
      sleep: async () => {},
      rename: (src, dst) =>
        dst === abs(dir, 'privacy/exclusions.json') ? Promise.reject(Object.assign(new Error('held'), { code: 'EBUSY' })) : fs.rename(src, dst),
    });
    const back = await restoreArchiveToDaySafe(dir, there.checkpointId, { undo: true });
    resetAtomicFsHooks();
    assert.equal(await read(dir, note('1')), 'now 1\n');
    assert.equal(back.warnings.length, 1);
    assert.equal((await getHistoryRestoreStatus(dir)).pendingPhase, 'committed');
    const rules = async () => JSON.parse(await read(dir, 'privacy/exclusions.json')).items.map((x) => x.ref);
    assert.ok((await rules()).some((ref) => /journal/i.test(ref) && !/private/i.test(ref)), 'the rule was taken away');
    await restoreArchiveToDaySafe(dir, day.id, { createCheckpoint: false, keepNewerFiles: true }).then((x) => assert.equal(x.ok, true));
    assert.equal(await read(dir, note('1')), 'day 1\n');
    assert.equal((await getHistoryRestoreStatus(dir)).pendingRecovery, false);
  });

  await check('a restore that fails before it changes anything leaves nothing behind', async () => {
    const dir = await archive('no-staging', { [note('1')]: 'day 1\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await write(dir, note('1'), 'now 1\n');
    setAtomicFsHooks({
      rename: (src, dst) =>
        dst.includes('.staging-') ? Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })) : fs.rename(src, dst),
    });
    await assert.rejects(restoreArchiveToDaySafe(dir, day.id), { statusCode: 507 });
    assert.deepEqual((await trashNames(dir)).filter((n) => /history-restore/.test(n)), []);
    assert.equal(await read(dir, note('1')), 'now 1\n');
  });

  await check('a book deleted since stays whole in the trash and comes back to its margin notes', async () => {
    const dir = await archive('book', {
      'books/w-tides/meta.json': '{"id":"w-tides","title":"Tides"}\n',
      'books/w-tides/source.txt': 'The sea.\n',
      'notes/w-tides.jsonl': '{"id":"a-1","workId":"w-tides","text":"Mine"}\n',
      [note('1')]: 'day 1\n',
    });
    const day = await captureArchiveSnapshot(dir, daysOf);
    const { id } = await trashWork(dir, 'w-tides');
    await write(dir, note('1'), 'now 1\n');
    await write(dir, 'books/w-later/meta.json', '{"id":"w-later","title":"Later"}\n');
    await write(dir, 'books/w-later/source.txt', 'Later.\n');
    const there = await restoreArchiveToDaySafe(dir, day.id, { keepNewerFiles: false });
    assert.equal(await read(dir, note('1')), 'day 1\n');
    assert.deepEqual(there.booksNotBroughtBack, [{ id: 'w-tides', title: 'Tides' }]);
    assert.deepEqual(await fs.readdir(path.join(dir, 'books')), ['w-later']);
    assert.match(await read(dir, 'books/w-later/meta.json'), /Later/, 'A newer book is never taken apart');
    await restoreArchiveToDaySafe(dir, there.checkpointId);
    assert.equal((await restoreWork(dir, id)).work.id, 'w-tides');
    assert.equal(await read(dir, 'books/w-tides/source.txt'), 'The sea.\n');
    assert.match(await read(dir, 'notes/w-tides.jsonl'), /Mine/);
  });

  await check('the undo leaves everything written since the restore, and says so', async () => {
    const draft = (chapters) => `${JSON.stringify({ id: 'ms-sea', title: 'Sea', chapters })}\n`;
    const one = { n: 1, title: 'One', file: '01-one.md' };
    const dir = await archive('undo-keeps', {
      ...Object.fromEntries(['Same', 'Same 2', 'Back', 'Back 2', 'Gone', 'Gone 2'].map((n) => [note(n), `day ${n}\n`])),
      'manuscripts/ms-sea/manuscript.json': draft([one]),
      'manuscripts/ms-sea/01-one.md': 'day one\n',
      'manuscripts/ms-old/manuscript.json': draft([one]),
      'manuscripts/ms-old/01-one.md': 'old one\n',
    });
    const day = await captureArchiveSnapshot(dir, daysOf);
    for (const n of ['Back', 'Back 2']) await write(dir, note(n), `now ${n}\n`);
    for (const n of ['Gone', 'Gone 2']) await fs.unlink(abs(dir, note(n)));
    await fs.rm(abs(dir, 'manuscripts/ms-old'), { recursive: true });
    await write(dir, 'manuscripts/ms-sea/01-one.md', 'now one\n');
    await write(dir, 'manuscripts/ms-sea/manuscript.json', draft([{ ...one, title: 'Uno' }]));
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.deepEqual(there.leftFiles, []);

    for (const n of ['Same', 'Back', 'Gone', 'New']) await write(dir, note(n), `later ${n}\n`);
    await write(dir, 'manuscripts/ms-sea/01-one.md', 'later one\n');
    await write(dir, 'manuscripts/ms-sea/manuscript.json', draft([{ ...one, words: 2, lastEdited: '2026-12-22' }]));
    await write(dir, 'manuscripts/ms-old/01-one.md', 'later old one\n');
    const back = await restoreArchiveToDaySafe(dir, there.checkpointId, { undo: true, keepNewerFiles: false });
    for (const n of ['Same', 'Back', 'Gone', 'New']) assert.equal(await read(dir, note(n)), `later ${n}\n`);
    assert.equal(await read(dir, 'manuscripts/ms-sea/01-one.md'), 'later one\n');
    assert.equal(await read(dir, 'manuscripts/ms-old/01-one.md'), 'later old one\n');
    assert.ok(await read(dir, 'manuscripts/ms-old/manuscript.json'), 'A chapter that stays keeps its draft');
    assert.equal(await read(dir, note('Same 2')), 'day Same 2\n');
    assert.equal(await read(dir, note('Back 2')), 'now Back 2\n');
    assert.equal(await read(dir, note('Gone 2')), null);
    assert.match(await read(dir, 'manuscripts/ms-sea/manuscript.json'), /Uno/, 'Saving a chapter does not hold back the draft\'s order');
    assert.deepEqual(back.leftFiles, [
      'manuscripts/ms-old/01-one.md', 'manuscripts/ms-old/manuscript.json', 'manuscripts/ms-sea/01-one.md', note('Back'), note('Gone'), note('Same'),
    ]);

    const again = await restoreArchiveToDaySafe(dir, back.checkpointId, { undo: true });
    assert.equal(await read(dir, note('Back 2')), 'day Back 2\n', 'The undo can be undone');
    assert.equal(await read(dir, note('Gone 2')), 'day Gone 2\n');
    assert.deepEqual(again.leftFiles, []);
    await assert.rejects(restoreArchiveToDaySafe(dir, day.id, { undo: true }), { statusCode: 409 });
    await forgetHistoryPaths(dir, { relPath: note('Back 2') });
    assert.doesNotMatch(await read(dir, `history/days/${there.checkpointId}.json`), /Back 2/);
  });

  await check('the undo never takes new words out of a draft', async () => {
    const dir = await archive('undo-draft', {});
    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const api = async (method, url, body) => {
        const base = `http://${srv.host}:${srv.port}`;
        const headers = { Origin: base, 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
        const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
        const json = await res.json();
        assert.ok(res.ok, `${method} ${url}: ${res.status} ${json.error}`);
        return json;
      };
      const draft = async (id) => (await api('GET', `/api/manuscripts/${id}/draft`));
      const files = (id) => fs.readdir(abs(dir, `manuscripts/${id}`)).then((l) => l.filter((n) => n.endsWith('.md')).sort());
      const save = async (id, chapters) => {
        const key = (c) => String(c.n).padStart(2, '0');
        const order = chapters.map(({ n, title }) => ({ n, title }));
        const texts = Object.fromEntries(chapters.map((c) => [key(c), c.text]));
        const base = Object.fromEntries((await draft(id)).manuscript.chapters.map((c) => [key(c), c.rev]));
        return api('PUT', `/api/manuscripts/${id}/draft`, { base, order, texts });
      };
      for (const [name, after] of Object.entries({
        words: [{ n: 1, title: 'First', text: 'text\nA whole new page of writing.\n' }, { n: 2, title: 'Two', text: 'two\n' }],
        titles: [{ n: 1, title: 'First', text: 'text\n' }, { n: 2, title: 'Another', text: 'two\n' }],
      })) {
        const { id } = (await api('POST', '/api/manuscripts', { title: name })).manuscript;
        await save(id, [{ n: 1, title: 'First', text: 'text\n' }, { n: 2, title: 'Two', text: 'two\n' }]);
        const day = await captureArchiveSnapshot(dir, { ...daysOf, name, auto: false, checkpoint: true });
        await save(id, [{ n: 1, title: 'Second', text: 'text\n' }, { n: 2, title: 'Two', text: 'two, later\n' }]);
        const there = await api('POST', `/api/history/days/${day.id}/restore`, {});
        assert.deepEqual((await draft(id)).manuscript.chapters.map((c) => c.title), ['First', 'Two'], name);
        await save(id, after);
        const wanted = await draft(id);
        const back = await api('POST', `/api/history/days/${there.checkpointId}/restore`, { undo: true });
        const got = await draft(id);
        assert.deepEqual(got.manuscript.chapters.map((c) => [c.title, c.words]), wanted.manuscript.chapters.map((c) => [c.title, c.words]), name);
        assert.ok(back.leftFiles.includes(`manuscripts/${id}/manuscript.json`), name);
        assert.ok((await files(id)).includes('01-first.md'), name);
      }
    } finally {
      await srv.close();
    }
  });

  await check('the undo puts back what the restore took away, unless you deleted or wrote it since', async () => {
    const dir = await archive('undo-removed', { [note('1')]: 'day 1\n', [note('2')]: 'day 2\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    for (const n of ['New', 'New 2']) await write(dir, note(n), `${n}\n`);
    await write(dir, note('1'), 'now 1\n');
    const there = await restoreArchiveToDaySafe(dir, day.id, { keepNewerFiles: false });
    await write(dir, note('New'), 'another\n');
    for (const n of ['1', '2']) await fs.unlink(abs(dir, note(n)));
    const back = await restoreArchiveToDaySafe(dir, there.checkpointId, { undo: true });
    assert.deepEqual([await read(dir, note('New')), await read(dir, note('New 2'))], ['another\n', 'New 2\n']);
    assert.deepEqual([await read(dir, note('1')), await read(dir, note('2'))], [null, null]);
    assert.deepEqual(back.leftFiles, [note('1'), note('2'), note('New')]);
  });

  await check('a note the restore made private and you wrote on stays private after the undo', async () => {
    const dir = await archive('undo-private', { [note('Journal')]: JOURNAL });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await setFolderAgentAccess(dir, 'Private', false);
    await moveNoteOrFolder(dir, 'Journal.md', 'Private/Journal.md');
    await write(dir, note('Journal'), 'Shopping: bread and two lemons.\n');
    const there = await restoreArchiveToDaySafe(dir, day.id);
    assert.ok(there.madePrivate.includes(note('Journal')));
    await fs.appendFile(abs(dir, note('Journal')), 'More.\n');
    await restoreArchiveToDaySafe(dir, there.checkpointId, { undo: true });
    assert.equal(await read(dir, note('Journal')), `${JOURNAL}More.\n`);
    assert.equal(await isNoteAllowedForAgents(dir, 'Journal.md'), false);
  });

  await check('a note renamed only in upper and lower case is not taken away', async () => {
    const dir = await archive('case', { [note('ideas')]: 'day\n' });
    const day = await captureArchiveSnapshot(dir, daysOf);
    await fs.rename(abs(dir, note('ideas')), abs(dir, note('Ideas')));
    await restoreArchiveToDaySafe(dir, day.id, { keepNewerFiles: false });
    assert.equal(await read(dir, note('ideas')), 'day\n');
  });
} finally {
  closeAllNoteIndexes();
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll data-history-restore-safety checks passed.');
