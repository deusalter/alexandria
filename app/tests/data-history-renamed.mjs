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
import { closeAllNoteIndexes, syncNoteIndex } from '../server/notes/index-db.mjs';
import { moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';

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
    /** What another program does, and the app looks at what is there. */
    elsewhere: async (...moves) => { await syncNoteIndex(dir); for (const [from, to] of moves) { await fs.mkdir(path.dirname(abs(to)), { recursive: true }); await fs.rename(abs(from), abs(to)); } await syncNoteIndex(dir); },
    /** What is written down of its renames. */
    renames: async () => (await Promise.all((await fs.readdir(path.join(dir, 'history', 'renamed')).catch(() => [])).map((f) => fs.readFile(path.join(dir, 'history', 'renamed', f), 'utf8')))).join('').split('\n').filter(Boolean).map((l) => { const { from, to } = JSON.parse(l); return `${from.slice(N.length)} > ${to.slice(N.length)}`; }),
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

  await check('also when another program gave the other name, to a note or to its folder', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'one\n'); await a.write('Things/Bell.md', 'bell\n'); await a.write('Things/Old/Rope.md', 'rope\n'); await a.morning();
    at(1, 20); await a.elsewhere(['Untitled.md', 'The lamp.md'], ['Things', 'Objects']); await a.write('The lamp.md', 'one two\n'); at(2); await a.morning();
    assert.deepEqual([await a.words('The lamp.md'), (await a.words('Objects/Bell.md')).length, (await a.words('Objects/Old/Rope.md')).length], [['one two\n', 'one\n'], 2, 2]);
    assert.deepEqual((await a.renames()).sort(), ['Things > Objects', 'Untitled.md > The lamp.md'], 'each is written down once');
    at(2, 20); await a.elsewhere(['Objects/Bell.md', 'Bell.md']); at(3); await a.morning();
    assert.deepEqual([(await a.words('Bell.md')).length, (await a.words('Objects/Old/Rope.md')).length], [3, 3]);
  });

  await check('a rename is not told twice, neither one made here nor one of another computer', async () => {
    const a = await archive();
    at(1); await a.write('Untitled.md', 'one\n'); await a.morning();
    at(1, 20); await syncNoteIndex(a.dir); await a.rename('Untitled.md', 'The lamp.md'); await syncNoteIndex(a.dir);
    assert.deepEqual(await a.renames(), ['Untitled.md > The lamp.md']);
    // The other computer calls it The bell, and the file comes before the line that says so.
    at(2); await a.morning(); at(2, 12); await a.elsewhere(['The lamp.md', 'The bell.md']);
    await fs.writeFile(path.join(a.dir, 'history', 'renamed', 'linux-other1.jsonl'), `${JSON.stringify({ at: new Date(Date.now() - 3600e3).toISOString(), from: `${N}The lamp.md`, to: `${N}The bell.md` })}\n`);
    at(3); await a.morning();
    assert.equal((await a.words('The bell.md')).length, 3);
    // And now the line comes first.
    at(3, 12); await syncNoteIndex(a.dir);
    await fs.appendFile(path.join(a.dir, 'history', 'renamed', 'linux-other1.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), from: `${N}The bell.md`, to: `${N}The rope.md` })}\n`);
    at(3, 13); await a.elsewhere(['The bell.md', 'The rope.md']);
    assert.deepEqual((await a.renames()).filter((l) => l.endsWith('The rope.md')), ['The bell.md > The rope.md']);
    at(4); await a.morning(); assert.equal((await a.words('The rope.md')).length, 4);
  });

  await check('of notes that are alike none is taken for another', async () => {
    const a = await archive(), then = new Date('2026-12-01T08:00:00Z');
    at(1); for (const [name, words] of [['A.md', 'aa\n'], ['B.md', 'bb\n'], ['C.md', 'cc\n']]) { await a.write(name, words); await fs.utimes(path.join(a.dir, 'memory', 'notes', name), then, then); }
    await a.morning();
    at(1, 20); await a.elsewhere(['A.md', 'X.md'], ['B.md', 'Y.md'], ['C.md', 'Things/C.md']); at(2); await a.morning();
    assert.deepEqual([await a.words('X.md'), await a.words('Y.md'), (await a.words('Things/C.md')).length], [['aa\n'], ['bb\n'], 2]);
  });

  await check('a line that has not arrived whole, or that leads out of the notes, is left aside', async () => {
    const a = await lamp();
    await fs.writeFile(path.join(a.dir, 'history', 'renamed', 'linux-other1.jsonl'), '{"at":"2026-12-02T10:00:00.000Z","from":"memory/notes/../../x.md","to":"memory/notes/The lamp.md"}\n{"at":"2026-12-02T1');
    assert.equal((await a.words('The lamp.md')).length, 3);
  });
} finally {
  mock.timers.reset();
  await closeAllNoteIndexes?.();
  await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
