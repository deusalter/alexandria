#!/usr/bin/env node
// The earlier days of a note that was renamed since: they are kept under the name it had, and shown under the one it has.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { copyToTrash } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, getPageVersionDetail, listPageHistory, noteThatWas, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { getGraphTimeline } from '../server/graph-days.mjs';
import { closeAllArchiveIndexes, closeArchiveIndex } from '../server/index-db.mjs';
import { closeAllNoteIndexes, syncNoteIndex } from '../server/notes/index-db.mjs';
import { moveNoteOrFolder, restoreTrash, trashPath } from '../server/notes/store.mjs';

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

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-history-renamed-'));
const at = (day, hour = 9) => mock.timers.setTime(Date.parse(`2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00`));
mock.timers.enable({ apis: ['Date'], now: 0 });

const N = 'memory/notes/';
let count = 0;
/** An archive with what a person does in it: writes, renames, and the copy that is made each morning. */
async function archive() {
  const dir = path.join(tmpRoot, String(++count));
  await ensureArchiveLayout(dir);
  const abs = (name) => path.join(dir, 'memory', 'notes', ...name.split('/'));
  const history = async (name) => listPageHistory(dir, { relPath: N + name });
  return {
    dir,
    history,
    there: (name) => fs.readFile(abs(name), 'utf8').catch(() => null),
    write: async (name, words) => { await fs.mkdir(path.dirname(abs(name)), { recursive: true }); await fs.writeFile(abs(name), words); },
    rename: (from, to) => moveNoteOrFolder(dir, from, to),
    morning: () => captureArchiveSnapshot(dir, { auto: true }),
    /** The words of each earlier day that its page lists, the newest first. */
    words: async (name) => {
      const out = [];
      for (const v of (await history(name)).versions) out.push((await getPageVersionDetail(dir, { relPath: N + name, versionId: v.id })).text);
      return out;
    },
    /** Every file under history/ that says this. */
    says: async (text) => {
      const files = (await fs.readdir(path.join(dir, 'history'), { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
      const has = await Promise.all(files.map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8').then((raw) => raw.includes(text))));
      return files.filter((_, i) => has[i]).map((e) => e.name);
    },
  };
}

/** Written on the 1st and 2nd as Untitled, called The lamp on the evening of the 2nd, and written on since. */
async function lamp() {
  const a = await archive();
  at(1); await a.write('Untitled.md', 'one\n'); await a.morning();
  at(2); await a.write('Untitled.md', 'one two\n'); await a.morning();
  at(2, 20); await a.rename('Untitled.md', 'The lamp.md'); await a.write('The lamp.md', 'one two three\n');
  at(3); await a.morning();
  return a;
}

try {
  await check('a note that you renamed has the days from before, and they come back into it', async () => {
    const a = await lamp();
    assert.deepEqual(await a.words('The lamp.md'), ['one two three\n', 'one two\n', 'one\n']);
    const first = (await a.history('The lamp.md')).versions.at(-1);
    assert.equal((await restorePageVersion(a.dir, { relPath: `${N}The lamp.md`, versionId: first.id })).path, `${N}The lamp.md`);
    assert.deepEqual([await a.there('The lamp.md'), await a.there('Untitled.md')], ['one\n', null]);
  });

  await check('the name it had leads to it, as from a day on which it had that name', async () => {
    const a = await lamp();
    const old = await a.history('Untitled.md');
    assert.deepEqual([old.path, old.versions.length], [`${N}The lamp.md`, 3]);
  });

  // The day that the graph gives each note, and what the newest copy says of it.
  const inGraph = async (a) => {
    closeArchiveIndex(a.dir);
    return Object.fromEntries((await getGraphTimeline(a.dir)).nodes.filter((n) => n.id.startsWith('note:')).map((n) => [n.id.slice(5, -3), n.day && Number(n.day.slice(-2))]));
  };
  const daysOfHistory = async (a) => (await fs.readdir(path.join(a.dir, 'history', 'days'))).map((n) => path.join(a.dir, 'history', 'days', n));
  const inCopy = async (a) => {
    const copies = await Promise.all((await daysOfHistory(a)).map(async (file) => JSON.parse(await fs.readFile(file, 'utf8'))));
    const { files } = copies.sort((x, y) => (x.at < y.at ? 1 : -1))[0];
    return Object.fromEntries(files.filter((f) => f.path.startsWith(N)).map((f) => [f.path.slice(N.length, -3), /^before/.test(f.since) ? null : Number(f.since.slice(-2))]));
  };
  const daysAre = async (a, days, said) => assert.deepEqual([await inGraph(a), await inCopy(a)], [days, days], said);
  /** Old is there from the start, Untitled since the 2nd. */
  const begun = async () => {
    const a = await archive();
    at(1); await a.write('Old.md', 'old\n'); await a.morning();
    at(2); await a.write('Untitled.md', 'fog\n'); await a.morning();
    return a;
  };

  await check('in the graph a note that you renamed and wrote in keeps its first day, and a new one with the old name has its own', async () => {
    const a = await begun();
    at(3, 8); await a.rename('Untitled.md', 'Fog.md'); await a.write('Fog.md', 'fog, and more\n');
    assert.equal((await inGraph(a)).Fog, 2, 'before the next copy');
    at(3); await a.morning();
    await daysAre(a, { Old: null, Fog: 2 });
    at(4, 8); await a.write('Untitled.md', 'another\n');
    assert.deepEqual(await inGraph(a), { Old: null, Fog: 2, Untitled: null }, 'no copy has the new one yet');
    at(4); await a.morning();
    await daysAre(a, { Old: null, Fog: 2, Untitled: 4 });
    // The name is used again and again.
    at(5, 8); await a.rename('Untitled.md', 'Lamp.md'); await a.write('Lamp.md', 'another, longer\n'); await a.write('Untitled.md', 'a third\n');
    at(5); await a.morning();
    at(6, 8); await a.rename('Untitled.md', 'Rope.md'); await a.write('Untitled.md', 'a fourth\n');
    at(6); await a.morning();
    await daysAre(a, { Old: null, Fog: 2, Lamp: 4, Rope: 5, Untitled: 6 });
  });

  await check('also with a copy before and one after the rename on one day, with its folder renamed, and when old copies are gone', async () => {
    const a = await begun();
    at(3); await a.write('Things/Bell.md', 'bell\n'); await a.morning();
    at(4); await a.morning();
    at(4, 10); await a.rename('Untitled.md', 'Fog.md'); await a.write('Fog.md', 'fog, and more\n'); await a.write('Untitled.md', 'another\n');
    await a.rename('Things', 'Sounds'); await a.write('Sounds/Bell.md', 'bell, louder\n'); await a.write('Things/Bell.md', 'a new bell\n');
    at(4, 11); await captureArchiveSnapshot(a.dir, { name: 'By hand' });
    const days = { Old: null, Fog: 2, Untitled: 4, 'Sounds/Bell': 3, 'Things/Bell': 4 };
    await daysAre(a, days);
    at(5); await a.morning();
    for (const file of await daysOfHistory(a)) if (!path.basename(file).startsWith('2026-12-05')) await fs.rm(file);
    await daysAre(a, days, 'only the last copy is left');
    at(6); await a.morning();
    await daysAre(a, days, 'and the next one');
  });

  await check('a wrong first day in a copy from before is put right while an older copy tells', async () => {
    const a = await begun();
    at(3, 8); await a.rename('Untitled.md', 'Fog.md'); await a.write('Fog.md', 'fog, and more\n'); await a.write('Untitled.md', 'another\n');
    at(3); await a.morning();
    const file = (await daysOfHistory(a)).find((x) => path.basename(x).startsWith('2026-12-03'));
    const rec = JSON.parse(await fs.readFile(file, 'utf8'));
    for (const f of rec.files) f.since = { [`${N}Fog.md`]: '2026-12-03', [`${N}Untitled.md`]: '2026-12-02' }[f.path] || f.since;
    await fs.writeFile(file, JSON.stringify(rec));
    at(4); await a.morning();
    await daysAre(a, { Old: null, Fog: 2, Untitled: 3 });
  });

  await check('the day of a note whose earlier days you had forgotten does not come back, neither to it nor to a new one', async () => {
    const a = await begun();
    at(3, 8); await a.rename('Untitled.md', 'Fog.md'); await a.write('Fog.md', 'fog, and more\n');
    at(3); await a.morning();
    at(3, 12); await forgetHistoryPaths(a.dir, { relPath: `${N}Fog.md` });
    await a.write('Untitled.md', 'another\n');
    assert.deepEqual(await inGraph(a), { Old: null, Fog: null, Untitled: null });
    at(4); await a.morning();
    await daysAre(a, { Old: null, Fog: 4, Untitled: 4 });
  });

  await check('who asks for it by its old name is told the new one, but not once another note had that name', async () => {
    const a = await lamp();
    assert.deepEqual([await noteThatWas(a.dir, 'Untitled.md'), await noteThatWas(a.dir, 'The lamp.md'), await noteThatWas(a.dir, 'Never.md')], ['The lamp.md', null, null]);
    at(3, 12); await a.write('Untitled.md', 'another\n'); assert.equal(await noteThatWas(a.dir, 'Untitled.md'), null, 'it is there');
    await trashPath(a.dir, 'Untitled.md'); assert.equal(await noteThatWas(a.dir, 'Untitled.md'), null, 'thrown away');
    assert.equal((await a.history('Untitled.md')).path, `${N}Untitled.md`);
    const b = await lamp(); at(3, 12); await trashPath(b.dir, 'The lamp.md'); assert.equal(await noteThatWas(b.dir, 'Untitled.md'), null, 'it is gone itself');
  });

  await check('a new note with that name has its own days, and each is forgotten by itself', async () => {
    const a = await lamp();
    at(4); await a.write('Untitled.md', 'another\n'); await a.morning();
    assert.deepEqual(await a.words('Untitled.md'), ['another\n']);
    assert.equal((await a.words('The lamp.md')).length, 4);
    await forgetHistoryPaths(a.dir, { relPath: `${N}Untitled.md` });
    assert.deepEqual([(await a.words('Untitled.md')).length, (await a.words('The lamp.md')).length], [0, 4]);
    at(5); await a.morning();
    await forgetHistoryPaths(a.dir, { relPath: `${N}The lamp.md` });
    assert.deepEqual([await a.words('Untitled.md'), await a.words('The lamp.md')], [['another\n'], []]);
    assert.deepEqual([await a.says('The lamp'), await a.says('one two')], [[], []], 'nothing names it any more');
  });

  await check('also when its folder was renamed, and it was moved out of it', async () => {
    const a = await archive();
    at(1); await a.write('Things/Bell.md', 'one\n'); await a.write('Things/Rope.md', 'rope\n'); await a.morning();
    at(1, 20); await a.rename('Things', 'Objects'); await a.write('Objects/Bell.md', 'one two\n'); at(2); await a.morning();
    at(2, 20); await a.rename('Objects/Bell.md', 'Bell.md'); await a.write('Bell.md', 'one two three\n'); at(3); await a.morning();
    assert.deepEqual(await a.words('Bell.md'), ['one two three\n', 'one two\n', 'one\n']);
    assert.equal((await a.words('Objects/Rope.md')).length, 3);
    assert.equal((await a.history('Things/Bell.md')).path, `${N}Bell.md`);
  });

  await check('and when you took the new name back', async () => {
    const a = await lamp();
    at(3, 20); await a.rename('The lamp.md', 'Untitled.md');
    at(4); await a.morning();
    assert.equal((await a.words('Untitled.md')).length, 4);
  });

  await check('when a day comes back on which it had the other name, it has its days under that', async () => {
    const a = await lamp();
    const first = (await a.history('The lamp.md')).versions.at(-1).id.slice('snap:'.length);
    at(4); await restoreArchiveToDaySafe(a.dir, first, { keepNewerFiles: false });
    assert.deepEqual([await a.there('Untitled.md'), await a.there('The lamp.md')], ['one\n', null]);
    assert.deepEqual((await a.words('Untitled.md')).slice(-2), ['one two\n', 'one\n']);
  });

  await check('what was put aside under the name it had is its own, and not that of a new note', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'written over\n'); await copyToTrash(a.dir, path.join(a.dir, 'memory', 'notes', 'Untitled.md'));
    at(1, 12); await a.write('Untitled.md', 'x\n'); await a.rename('Untitled.md', 'The lamp.md');
    assert.deepEqual(await a.words('The lamp.md'), ['written over\n']);
    at(1, 15); await a.write('Untitled.md', 'another\n');
    assert.deepEqual([await a.words('Untitled.md'), await a.words('The lamp.md')], [[], ['written over\n']]);
  });

  await check('two notes that had the same two names, one after the other, are not mixed up', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'first 1\n'); await a.morning(); at(1, 20); await a.rename('Untitled.md', 'Draft.md');
    at(2); await a.write('Draft.md', 'first 2\n'); await a.morning(); at(2, 20); await a.rename('Draft.md', 'Finished.md');
    at(3); await a.write('Untitled.md', 'second 3\n'); await a.morning(); at(3, 20); await a.rename('Untitled.md', 'Draft.md');
    at(4); await a.write('Draft.md', 'second 4\n'); await a.morning();
    assert.deepEqual(await a.words('Draft.md'), ['second 4\n', 'second 3\n']);
    await forgetHistoryPaths(a.dir, { relPath: `${N}Draft.md` });
    assert.deepEqual(await a.words('Finished.md'), ['first 2\n', 'first 2\n', 'first 2\n', 'first 1\n']);
  });

  await check('a day that comes late from another computer keeps the note whose name another has now, also when that one was forgotten', async () => {
    const a = await archive(), days = path.join(a.dir, 'history', 'days'), away = path.join(a.dir, 'late');
    at(1); await a.write('Untitled.md', 'lamp\n'); await a.morning();
    await fs.mkdir(away); for (const f of await fs.readdir(days)) await fs.rename(path.join(days, f), path.join(away, f));
    at(1, 20); await a.rename('Untitled.md', 'The lamp.md');
    at(2); await a.write('Untitled.md', 'scratch\n'); await a.morning(); await forgetHistoryPaths(a.dir, { relPath: `${N}Untitled.md` });
    for (const f of await fs.readdir(away)) await fs.rename(path.join(away, f), path.join(days, f));
    assert.deepEqual([await a.words('The lamp.md'), await a.words('Untitled.md')], [['lamp\n', 'lamp\n'], []]);
  });

  /** The same archive on another computer; and what is only on one of them goes to the other, as a sync program brings it. */
  const second = async (a) => { const b = await archive(); await fs.cp(a.dir, b.dir, { recursive: true, filter: (p) => !p.includes('.alexandria') }); return b; };
  const bring = (from, to, what) => fs.cp(path.join(from.dir, 'history', what), path.join(to.dir, 'history', what), { recursive: true });
  const renamesOf = async (a) => Object.fromEntries(await Promise.all((await fs.readdir(path.join(a.dir, 'history', 'renamed')).catch(() => [])).map(async (f) => [f, await fs.readFile(path.join(a.dir, 'history', 'renamed', f), 'utf8')])));

  await check('forgotten on one computer, a note is taken out of the lines of the other by that one itself', async () => {
    const a = await archive();
    at(1); for (const n of ['A', 'B', 'Untitled']) await a.write(`${n}.md`, `${n} one\n`); await a.morning();
    at(1, 20); await a.rename('A.md', 'A two.md'); await a.rename('Untitled.md', 'The lamp.md');
    at(2); await a.write('A two.md', 'A two\n'); await a.write('The lamp.md', 'lamp two\n'); await a.morning();
    const b = await second(a), was = await renamesOf(b), [[file, lines]] = Object.entries(was);
    at(2, 12); await forgetHistoryPaths(b.dir, { relPath: `${N}The lamp.md` });
    assert.deepEqual(await renamesOf(b), was, 'the file of the other computer'); assert.deepEqual(await b.words('The lamp.md'), []);
    await bring(b, a, 'forgotten'); at(3); await a.morning();
    assert.deepEqual([(await a.says('Untitled.md')).length, (await a.says('A two.md')).length > 0], [0, true]);
    // Two versions of the file, whoever made them: a rename that both of them tell is one.
    await fs.writeFile(path.join(a.dir, 'history', 'renamed', file.replace('.jsonl', '.sync-conflict-20261202-120500-COMPAAA.jsonl')), lines);
    assert.deepEqual(await a.words('A two.md'), ['A two\n', 'A two\n', 'A one\n']);
    at(4); await a.morning(); assert.equal((await a.says('Untitled.md')).length, 0);
  });

  await check('what was forgotten does not come up in a new note that has its old name, when a day comes late', async () => {
    const a = await archive(), days = path.join(a.dir, 'history', 'days');
    at(1); await a.write('Untitled.md', 'secret\n'); const b = await second(a); await a.morning(); await b.morning();
    at(1, 20); await a.rename('Untitled.md', 'The lamp.md'); await a.write('The lamp.md', 'secret, two\n');
    at(2); await a.write('Untitled.md', 'groceries\n'); await a.morning(); await forgetHistoryPaths(a.dir, { relPath: `${N}The lamp.md` });
    await bring(b, a, 'days'); await bring(b, a, 'objects');
    assert.equal((await fs.readdir(days)).length, 3);
    assert.deepEqual([await a.words('Untitled.md'), await a.words('The lamp.md')], [['groceries\n'], []]);
    at(4); await a.morning(); assert.deepEqual([await a.words('Untitled.md'), await a.says('secret\n')], [['groceries\n', 'groceries\n'], []]);
  });

  await check('nor does a new note have the days of one that you threw away under its next name', async () => {
    const a = await lamp();
    at(3, 12); const { trashed } = await trashPath(a.dir, 'The lamp.md');
    at(4); await a.write('Untitled.md', 'groceries\n'); await a.morning();
    assert.deepEqual(await a.words('Untitled.md'), ['groceries\n']);
    await restoreTrash(a.dir, trashed.id); assert.equal((await a.words('The lamp.md')).length, 3, 'it has them when it comes back');
  });

  await check('nor does it take the days along of an older one that had this name, when it gets another', async () => {
    const poem = async (goes) => {
      const a = await archive(); at(1); await a.write('Untitled.md', 'poem\n'); await a.write('Rope.md', 'Hemp.\n'); await a.morning(); at(1, 20); await goes(a);
      return a;
    };
    // Another program gave it a name, so nobody told the app. The next morning has none that is called so.
    const a = await poem((x) => fs.rename(path.join(x.dir, N, 'Untitled.md'), path.join(x.dir, N, 'Poem.md')));
    at(2); await a.morning(); at(4); await a.write('Untitled.md', 'lamp\n'); await a.rename('Untitled.md', 'The lamp.md'); at(5); await a.morning();
    assert.deepEqual(await a.words('The lamp.md'), ['lamp\n']);
    await a.write('Poem.md', 'another poem\n'); await forgetHistoryPaths(a.dir, { relPath: `${N}The lamp.md` }); at(6); await a.morning();
    assert.ok((await a.says('poem\n')).length, 'the first words of the other one'); assert.deepEqual(await a.words('The lamp.md'), ['lamp\n'], 'of today only');
    // Thrown away, and a new one before the next morning: only the trash knows of it.
    const b = await poem((x) => trashPath(x.dir, 'Untitled.md'));
    at(1, 21); await b.write('Untitled.md', 'lamp\n'); at(2); await b.morning(); at(2, 20); await b.rename('Untitled.md', 'The lamp.md'); at(3); await b.morning();
    assert.deepEqual(await b.words('The lamp.md'), ['lamp\n', 'lamp\n']);
  });

  await check('one that you threw away and brought back, and then named, has the days from before', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'bell\n'); await a.write('Rope.md', 'Hemp.\n'); await a.morning(); at(1, 20); const { trashed } = await trashPath(a.dir, 'Untitled.md');
    at(2); await a.morning(); at(2, 12); await restoreTrash(a.dir, trashed.id); await a.rename('Untitled.md', 'Bell.md'); at(3); await a.morning();
    assert.deepEqual(await a.words('Bell.md'), ['bell\n', 'bell\n']);
  });

  /** "bell" on the first day, away on the second, back and written on, and named: `back` says how it comes back. */
  const bell = async ({ from = 'Untitled.md', to = 'Bell.md', away = (a) => trashPath(a.dir, from), back = (a, t) => restoreTrash(a.dir, t.trashed.id), more = null, copyFirst = true } = {}) => {
    const a = await archive();
    at(1); await a.write(from, 'bell\n'); await a.write('Rope.md', 'Hemp.\n'); await a.morning(); at(1, 20); const went = await away(a); await more?.(a);
    at(2); await a.morning(); at(2, 12); await back(a, went); await a.write(from, 'bell two\n');
    if (copyFirst) { at(3); await a.morning(); }
    at(3, 12); await a.rename(from, to); at(4); await a.morning();
    return a;
  };
  const goes = async (a, name) => {
    await forgetHistoryPaths(a.dir, { relPath: N + name });
    assert.deepEqual(await Promise.all(['bell', path.posix.basename(name), 'Untitled'].map(a.says)), [[], [], []]);
  };
  const ALL = ['bell two\n', 'bell two\n', 'bell\n'];

  await check('also when you wrote on in it before it got its name', async () => {
    const a = await bell(); assert.deepEqual(await a.words('Bell.md'), ALL); await goes(a, 'Bell.md');
    const b = await bell({ copyFirst: false }); assert.deepEqual(await b.words('Bell.md'), ALL.slice(1)); await goes(b, 'Bell.md');
    const c = await bell({ from: 'T/Bell.md', away: (x) => trashPath(x.dir, 'T'), copyFirst: false, to: 'U/Bell.md' }); assert.deepEqual(await c.words('U/Bell.md'), ALL.slice(1)); await goes(c, 'U/Bell.md');
  });

  await check('one that came back and kept its name is not named in the lines either, once it is forgotten', async () => {
    const a = await archive();
    at(1); await a.write('Bell.md', 'bell\n'); await a.write('Rope.md', 'Hemp.\n'); await a.morning(); const { trashed } = await trashPath(a.dir, 'Bell.md');
    at(2); await restoreTrash(a.dir, trashed.id); await a.morning(); assert.ok((await a.says('Bell.md')).some((n) => n.endsWith('.jsonl'))); await goes(a, 'Bell.md');
  });

  await check('and when a copy of it was made beside it before it went', async () => {
    const a = await bell({ more: (x) => x.write('Second.md', 'bell\n') }); assert.deepEqual(await a.words('Bell.md'), ALL);
    await forgetHistoryPaths(a.dir, { relPath: `${N}Second.md` }); await goes(a, 'Bell.md');
  });

  await check('and when a day of it brought it back, or all of your archive went back to one', async () => {
    const a = await bell({ back: async (x) => restorePageVersion(x.dir, { relPath: `${N}Untitled.md`, versionId: (await x.history('Untitled.md')).versions[0].id }) });
    assert.deepEqual(await a.words('Bell.md'), ALL); await goes(a, 'Bell.md');
    const b = await bell({ back: async (x) => restoreArchiveToDaySafe(x.dir, (await x.history('Untitled.md')).versions[0].id.slice('snap:'.length)) });
    assert.deepEqual((await b.words('Bell.md')).filter((w, i, all) => w !== all[i - 1]), ['bell two\n', 'bell\n']); await forgetHistoryPaths(b.dir, { relPath: `${N}Bell.md` });
    assert.deepEqual(await b.words('Bell.md'), []);
  });

  await check('and when another program took it away and put it back', async () => {
    const file = (x) => path.join(x.dir, N, 'Untitled.md');
    const a = await bell({ away: (x) => fs.rm(file(x)), back: () => {} }); assert.deepEqual(await a.words('Bell.md'), ALL); await goes(a, 'Bell.md');
  });

  await check('an older one that comes back keeps its days for itself, under its own name or beside the new one', async () => {
    for (const first of [true, false]) {
      const a = await archive();
      at(1); await a.write('Untitled.md', 'poem\n'); await a.write('Rope.md', 'Hemp.\n'); await a.morning(); at(1, 20); const { trashed } = await trashPath(a.dir, 'Untitled.md');
      at(2); await a.write('Untitled.md', 'lamp\n'); await a.morning(); at(2, 12);
      if (first) await a.rename('Untitled.md', 'The lamp.md');
      at(2, 14); const { restored } = await restoreTrash(a.dir, trashed.id); assert.equal(restored.path, first ? 'Untitled.md' : 'Untitled 2.md');
      at(2, 16); if (!first) await a.rename('Untitled.md', 'The lamp.md');
      at(3); await a.morning();
      assert.deepEqual(await a.words('The lamp.md'), ['lamp\n', 'lamp\n']);
      await a.write(restored.path, 'poem two\n'); at(4); await a.morning(); await forgetHistoryPaths(a.dir, { relPath: `${N}The lamp.md` });
      assert.ok((await a.says('poem\n')).length, 'the first words of the other one');
    }
  });

  /** One is written and thrown away, a second has its name, and the first comes back when the second has gone on. */
  const inTurn = async (folder, second) => {
    const a = await archive(), top = folder ? 'T' : 'Untitled.md', name = folder ? 'T/Untitled.md' : 'Untitled.md';
    at(1); await a.write(name, 'bell\n'); await a.write('Rope.md', 'Hemp.\n'); await a.morning(); at(1, 20); const { trashed } = await trashPath(a.dir, top);
    at(2); await a.write(name, 'lamp one\n'); await a.morning(); at(2, 20); await second(a, top, name);
    at(3); await restoreTrash(a.dir, trashed.id); await a.write(name, 'bell two\n'); at(4); await a.morning();
    return { a, top, name };
  };
  await check('two that had one name in turn: each lists its own days, and only its own go with it', async () => {
    for (const folder of [false, true]) {
      const { a, top, name } = await inTurn(folder, (x, from) => x.rename(from, folder ? 'U' : 'Lamp.md'));
      const [bell, lamp] = folder ? ['Bell/Untitled.md', 'U/Untitled.md'] : ['Bell.md', 'Lamp.md'];
      assert.deepEqual([await a.words(name), await a.words(lamp)], [['bell two\n', 'bell\n'], ['lamp one\n', 'lamp one\n']]);
      at(4, 20); await a.rename(top, folder ? 'Bell' : 'Bell.md'); at(5); await a.morning();
      assert.deepEqual([await a.words(bell), await a.words(lamp)], [['bell two\n', 'bell two\n', 'bell\n'], ['lamp one\n', 'lamp one\n', 'lamp one\n']]);
      await forgetHistoryPaths(a.dir, { relPath: N + bell });
      assert.deepEqual([await a.words(bell), (await a.words(lamp)).length, await a.says('bell\n'), (await a.says('lamp one\n')).length], [[], 3, [], 1]);
    }
  });

  await check('also when the second one lies in the trash, and the first gets another name or keeps this one', async () => {
    for (const named of [true, false]) {
      let gone = null;
      const { a } = await inTurn(false, async (x) => { await x.write('Untitled.md', 'lamp final\n'); gone = (await trashPath(x.dir, 'Untitled.md')).trashed; });
      if (named) { at(4, 20); await a.rename('Untitled.md', 'Bell.md'); }
      const bell = named ? 'Bell.md' : 'Untitled.md'; assert.deepEqual(await a.words(bell), ['bell two\n', 'bell\n']);
      await forgetHistoryPaths(a.dir, { relPath: N + bell });
      assert.deepEqual([await a.words(bell), await a.says('bell\n'), (await a.says('lamp one\n')).length], [[], [], 1]);
      at(5); const { restored } = await restoreTrash(a.dir, gone.id); assert.deepEqual(await a.words(restored.path), ['lamp one\n']);
    }
  });

  await check('a day still opens one that has lost its name to another, and it comes back beside that one', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'bell\n'); await a.write('Rope.md', 'Hemp.\n'); const { id } = await a.morning(); at(1, 20); await trashPath(a.dir, 'Untitled.md');
    at(2); await a.write('Untitled.md', 'lamp\n'); await a.morning(); at(2, 20); await a.rename('Untitled.md', 'Lamp.md');
    const day = `snap:${id}`, asked = { relPath: `${N}Untitled.md`, on: day };
    assert.equal((await getPageVersionDetail(a.dir, { relPath: asked.relPath, versionId: day })).text, 'bell\n');
    const old = await listPageHistory(a.dir, asked); assert.deepEqual([old.path, old.on, old.versions.length, old.currentExists], [asked.relPath, day, 1, false]);
    at(3); await a.write('Untitled.md', 'third\n');
    const done = await restorePageVersion(a.dir, { ...asked, versionId: day, expectedCurrentRev: null });
    assert.deepEqual([done.path, await a.there('Untitled.md'), await a.there('Untitled 2.md')], [`${N}Untitled 2.md`, 'third\n', 'bell\n']);
    assert.deepEqual([await a.words('Untitled 2.md'), await a.words('Untitled.md'), await a.words('Lamp.md')], [['bell\n'], [], ['lamp\n']]);
  });

  await check('one that comes back by a day is as private as when it went, by itself or with its folder', async () => {
    const { isNoteAllowedForAgents, setEntityAgentAccess } = await import('../server/notes/privacy.mjs');
    const RULES = { folder: { ref: 'note-folder:T', kind: 'note-folder', label: 'T' }, note: { ref: 'note:T/Bell.md', kind: 'linked-note', label: 'T/Bell.md' } };
    for (const [rule, top, again, mode] of [['folder', 'T', true, 'replace'], ['note', 'T', true, 'replace'], ['note', 'T/Bell.md', true, 'replace'], ['folder', 'T', false, 'replace'], ['folder', 'T', true, 'keep-both']]) {
      const a = await archive(), page = { relPath: `${N}T/Bell.md` };
      at(1); await a.write('T/Bell.md', 'bell\n'); await a.write('T/Open.md', 'open\n'); await setEntityAgentAccess(a.dir, [{ ...RULES[rule], allowAgents: false }]);
      const { id } = await a.morning(); at(1, 20); await trashPath(a.dir, top);
      at(2); await a.write(again ? 'T/Bell.md' : 'T/Rope.md', 'lamp\n'); await a.morning(); at(2, 20); await a.rename(rule === 'folder' ? 'T' : again ? 'T/Bell.md' : 'T/Rope.md', rule === 'folder' ? 'U' : 'T/Lamp.md');
      if (rule === 'folder') {
        assert.equal(await isNoteAllowedForAgents(a.dir, 'T/Bell.md'), false, 'old folder name stays covered after rename');
        await setEntityAgentAccess(a.dir, [{ ...RULES.folder, allowAgents: true }]);
      }
      assert.equal(await isNoteAllowedForAgents(a.dir, 'T/Bell.md'), true, 'the rule went along');
      at(3); const done = await restorePageVersion(a.dir, { ...page, on: `snap:${id}`, versionId: `snap:${id}`, mode });
      const back = (done.createdPath || done.path).slice(N.length); assert.equal(await a.there(back), 'bell\n');
      assert.equal(await isNoteAllowedForAgents(a.dir, back), false, `${rule}, ${top}, ${again}, ${mode}`);
    }
  });

  await check('and a day forgets the one that had the name then, not the one that has it now', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'bell\n'); const { id } = await a.morning(); at(1, 20); await trashPath(a.dir, 'Untitled.md');
    at(2); await a.write('Untitled.md', 'lamp\n'); await a.morning();
    await forgetHistoryPaths(a.dir, { relPath: `${N}Untitled.md`, on: `snap:${id}` });
    assert.deepEqual([await a.says('bell\n'), await a.words('Untitled.md')], [[], ['lamp\n']]);
    await assert.rejects(forgetHistoryPaths(a.dir, { relPath: `${N}Untitled.md`, on: `snap:${id}` }), { statusCode: 404 }); assert.deepEqual(await a.words('Untitled.md'), ['lamp\n'], 'once more');
  });

  await check('another program that moves one while the other is away does not mix them up', async () => {
    const { a } = await inTurn(false, async (x) => { await fs.rename(path.join(x.dir, N, 'Untitled.md'), path.join(x.dir, N, 'Lamp.md')); at(2, 22); await captureArchiveSnapshot(x.dir, { name: 'A copy', checkpoint: true }); });
    at(4, 20); await a.rename('Untitled.md', 'Bell.md'); assert.deepEqual(await a.words('Bell.md'), ['bell two\n', 'bell\n']);
    await forgetHistoryPaths(a.dir, { relPath: `${N}Bell.md` }); assert.equal((await a.says('lamp one\n')).length, 1);
  });

  await check('nor does one whose next name another program changed leave its first days to a new one', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'bell\n'); await a.morning(); at(1, 20); await a.rename('Untitled.md', 'Bell.md'); await a.write('Untitled.md', 'lamp\n');
    await fs.rename(path.join(a.dir, N, 'Bell.md'), path.join(a.dir, N, 'Chime.md')); at(2); await a.morning();
    assert.deepEqual(await a.words('Untitled.md'), ['lamp\n']);
    await forgetHistoryPaths(a.dir, { relPath: `${N}Untitled.md` }); assert.deepEqual([(await a.says('bell\n')).length, await a.says('lamp\n')], [1, []]);
  });

  await check('the name it had leads to it also when its old folder was renamed after it was moved out', async () => {
    const a = await archive();
    at(1); await a.write('Things/Bell.md', 'one\n'); await a.write('Things/Rope.md', 'rope\n'); await a.morning();
    at(1, 18); await a.rename('Things/Bell.md', 'Bell.md'); at(1, 20); await a.rename('Things', 'Objects'); at(3); await a.morning();
    const old = await a.history('Things/Bell.md'); assert.deepEqual([old.path, old.versions.length], [`${N}Bell.md`, 2]);
    assert.equal((await a.history('Things/Rope.md')).path, `${N}Objects/Rope.md`);
    at(3, 12); await trashPath(a.dir, 'Bell.md'); assert.equal((await a.history('Things/Bell.md')).path, `${N}Things/Bell.md`, 'thrown away');
  });

  await check('renames and forgetting at the same moment keep every line that is to stay', async () => {
    const a = await lamp();
    for (const n of ['A', 'B', 'C', 'D']) await a.write(`${n}.md`, `${n}\n`);
    at(3, 12); await Promise.all([...['A', 'B', 'C', 'D'].map((n) => a.rename(`${n}.md`, `${n} two.md`)), forgetHistoryPaths(a.dir, { relPath: `${N}The lamp.md` })]);
    const lines = (await Promise.all((await fs.readdir(path.join(a.dir, 'history', 'renamed'))).map((f) => fs.readFile(path.join(a.dir, 'history', 'renamed', f), 'utf8')))).join('').trim().split('\n').map((l) => JSON.parse(l).to.slice(N.length));
    assert.deepEqual(lines.sort(), ['A two.md', 'B two.md', 'C two.md', 'D two.md']);
  });

  await check('who asks for one that another program renamed is told its name too, but not of those that are alike', async () => {
    const a = await archive(), rename = (from, to) => fs.rename(path.join(a.dir, 'memory', 'notes', from), path.join(a.dir, 'memory', 'notes', to)), where = async (...names) => Promise.all(names.map((n) => noteThatWas(a.dir, n)));
    await fs.mkdir(path.join(a.dir, 'memory', 'notes', 'Things'), { recursive: true });
    for (const n of ['A', 'B', 'C', 'Bell']) await a.write(`${n}.md`, `${n[0]}\n`); await a.write('Bell.md', 'It rings.\n');
    const then = new Date('2026-12-01T08:00:00Z'); for (const n of ['A', 'B', 'C']) await fs.utimes(path.join(a.dir, 'memory', 'notes', `${n}.md`), then, then);
    await syncNoteIndex(a.dir); for (const [from, to] of [['A.md', 'X.md'], ['B.md', 'Y.md'], ['C.md', 'Things/C.md'], ['Bell.md', 'Buoy.md']]) await rename(from, to); await syncNoteIndex(a.dir);
    assert.deepEqual(await where('A.md', 'B.md', 'C.md', 'Bell.md', 'Buoy.md'), [null, null, 'Things/C.md', 'Buoy.md', null]);
    await rename('Buoy.md', 'Sea bell.md'); await syncNoteIndex(a.dir); await a.rename('Sea bell.md', 'The bell.md'); assert.deepEqual(await where('Bell.md', 'Buoy.md', 'Sea bell.md'), ['The bell.md', 'The bell.md', 'The bell.md']);
    await trashPath(a.dir, 'The bell.md'); assert.deepEqual(await where('Bell.md', 'Sea bell.md'), [null, null]);
  });

  await check('of several notes that had one name, it leads to the last one, whoever renamed that', async () => {
    const a = await archive(), abs = (n) => path.join(a.dir, 'memory', 'notes', n), where = () => noteThatWas(a.dir, 'Untitled.md');
    const begin = async (words, day) => { await a.write('Untitled.md', words); await fs.utimes(abs('Untitled.md'), new Date(`2026-12-0${day}T08:00:00`), new Date(`2026-12-0${day}T08:00:00`)); await syncNoteIndex(a.dir); };
    at(1); await begin('gulls\n', 1); await a.rename('Untitled.md', 'Gulls.md'); assert.equal(await where(), 'Gulls.md');
    at(2); await begin('the terns\n', 2); await fs.rename(abs('Untitled.md'), abs('Terns.md')); await syncNoteIndex(a.dir); assert.equal(await where(), 'Terns.md');
    at(3); await begin('an auk\n', 3); await a.rename('Untitled.md', 'Auk.md'); assert.equal(await where(), 'Auk.md');
    at(4); await fs.rename(abs('Terns.md'), abs('Sea terns.md')); await syncNoteIndex(a.dir); assert.equal(await where(), 'Auk.md', 'the older one has another name again');
    at(5); await begin('a skua\n', 5); await fs.rm(abs('Untitled.md')); await syncNoteIndex(a.dir); assert.equal(await where(), null, 'the last one is gone');
  });

  await check('a rename on another computer is known by its line, also when the file comes with other words', async () => {
    const a = await archive(), abs = (n) => path.join(a.dir, 'memory', 'notes', n), then = new Date('2026-12-01T08:00:00');
    at(1); await a.write('Fog.md', 'fog\n'); await fs.utimes(abs('Fog.md'), then, then); await syncNoteIndex(a.dir);
    await fs.mkdir(path.join(a.dir, 'history', 'renamed'), { recursive: true });
    await fs.writeFile(path.join(a.dir, 'history', 'renamed', 'linux-other1.jsonl'), `${JSON.stringify({ at: '2026-12-02T20:00:00.000Z', from: `${N}Fog.md`, to: `${N}Sea fog.md` })}\n`);
    at(3); await fs.rm(abs('Fog.md')); await a.write('Sea fog.md', 'fog at sea\n'); await syncNoteIndex(a.dir);
    assert.equal(await noteThatWas(a.dir, 'Fog.md'), 'Sea fog.md');
  });

  await check('a line that has not arrived whole, or that leads out of the notes, is left aside', async () => {
    const a = await lamp();
    await fs.writeFile(path.join(a.dir, 'history', 'renamed', 'linux-other1.jsonl'), '{"at":"2026-12-02T10:00:00.000Z","from":"memory/notes/../../x.md","to":"memory/notes/The lamp.md"}\n{"at":"2026-12-02T1');
    assert.equal((await a.words('The lamp.md')).length, 3);
  });
} finally {
  mock.timers.reset();
  closeAllArchiveIndexes();
  await closeAllNoteIndexes?.();
  await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
