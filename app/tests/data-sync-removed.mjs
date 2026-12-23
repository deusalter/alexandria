#!/usr/bin/env node
// What you removed on one computer stays removed when both changed the same file, and nothing else goes with it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { createArchiveBackup, restoreArchiveBackup } from '../server/export/backup.mjs';
import { captureArchiveSnapshot, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { addMemoryEntry, clearAgentMemory, deleteMemoryEntry, restoreMemoryEntry } from '../server/memory/store.mjs';
import { deleteProposedNote, proposeNote } from '../server/memory/proposals.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { reconcileSyncArchive, resolveSyncConflict } from '../server/sync/engine.mjs';
import { createAnnotation, deleteAnnotation, restoreAnnotation, updateAnnotation } from '../server/writes.mjs';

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

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-sync-removed-'));
const abs = (dir, rel) => path.join(dir, ...rel.split('/'));
const read = (dir, rel) => fs.readFile(abs(dir, rel), 'utf8').catch(() => '');
const MARKS = 'notes/w-moby.jsonl';

/** Two computers with the same archive, in which one mark stands already. */
async function two(name) {
  const [a, b] = ['a', 'b'].map((x) => path.join(tmpRoot, name, x));
  await ensureArchiveLayout(a);
  await atomicWriteJson(abs(a, 'books/w-moby/meta.json'), { id: 'w-moby', title: 'Moby-Dick', author: 'Herman Melville', textIds: ['t-moby-1'] });
  await atomicWriteJson(abs(a, 'books/w-moby/text/001.json'), { id: 't-moby-1', n: 1, title: 'Loomings', blocks: [{ n: 1, text: 'Call me Ishmael.' }] });
  await mark(a, 'stays');
  await fs.cp(a, b, { recursive: true });
  return [a, b];
}
const mark = async (dir, note) => (await createAnnotation(dir, { textId: 't-moby-1', block: 1, quote: note, note })).annotation;
/** A sync brings everything of `from`; a file that both have and that differs comes as a copy beside it. */
async function sync(from, to, rel = MARKS, { git = false } = {}) {
  for (const trash of ['.trash', 'trash']) await fs.cp(abs(from, trash), abs(to, trash), { recursive: true, force: false }).catch(() => {});
  const [theirs, ours] = [await read(from, rel), await read(to, rel)];
  if (git) await atomicWriteFile(abs(to, rel), `<<<<<<< HEAD\n${ours}=======\n${theirs}>>>>>>> other\n`, 'utf8');
  else await atomicWriteFile(abs(to, rel.replace('.jsonl', '.sync-conflict-20261222-143012-MAC01.jsonl')), theirs, 'utf8');
  const { conflicts } = await reconcileSyncArchive(to, { force: true });
  assert.equal(conflicts.length, 0);
}
const notesIn = async (dir) => (await read(dir, MARKS)).split('\n').filter(Boolean).map((l) => JSON.parse(l).note).sort();

try {
  await check('a mark removed on one computer stays removed, whichever of the two hears of the other first', async () => {
    for (const git of [false, true]) {
      const [a, b] = await two(`mark-${git}`);
      const gone = await mark(a, 'gone');
      await fs.copyFile(abs(a, MARKS), abs(b, MARKS));
      await deleteAnnotation(a, gone.id);
      await mark(b, 'new');
      const [a2, b2] = [`${a}2`, `${b}2`];
      await fs.cp(a, a2, { recursive: true });
      await fs.cp(b, b2, { recursive: true });
      await sync(b, a2, MARKS, { git });
      assert.deepEqual(await notesIn(a2), ['new', 'stays']);
      await sync(a, b2, MARKS, { git });
      assert.deepEqual(await notesIn(b2), ['new', 'stays']);
    }
  });

  await check('a mark that was the last of its book stays removed when the book gets another', async () => {
    const [a, b] = await two('last');
    const { id } = JSON.parse(await read(a, MARKS));
    await deleteAnnotation(a, id);
    await mark(a, 'after');
    await mark(b, 'new');
    await sync(b, a);
    assert.deepEqual(await notesIn(a), ['after', 'new']);
  });

  await check('a removed mark that the other computer changed is kept', async () => {
    const [a, b] = await two('changed');
    const { id } = JSON.parse(await read(a, MARKS));
    await mark(a, 'other');
    await deleteAnnotation(a, id);
    await updateAnnotation(b, id, { note: 'stays, with more to say' });
    await sync(b, a);
    assert.deepEqual(await notesIn(a), ['other', 'stays, with more to say']);
  });

  await check('a mark that came back by Undo, or by writing its old words again, is kept', async () => {
    const [a, b] = await two('undo');
    const twice = await mark(a, 'out again');
    const back = await mark(a, 'back');
    const line = (await read(a, MARKS)).split('\n').at(-2);
    const { trash } = await deleteAnnotation(a, back.id);
    await fs.copyFile(abs(a, MARKS), abs(b, MARKS)); // the other computer has heard of the removal
    await restoreAnnotation(a, back.id, { trash });
    assert.equal((await read(a, MARKS)).split('\n').at(-2), line, 'It is the very line it was');
    const out = await deleteAnnotation(a, twice.id);
    await restoreAnnotation(a, twice.id, { trash: out.trash });
    await new Promise((r) => setTimeout(r, 5));
    await deleteAnnotation(a, twice.id);
    const again = await mark(a, 'again');
    await updateAnnotation(a, again.id, { note: 'something else' });
    await updateAnnotation(a, again.id, { note: 'again' });
    await mark(b, 'new');
    await sync(a, b);
    assert.deepEqual(await notesIn(b), ['again', 'back', 'new', 'stays']);
  });

  await check('a mark that another program had put back before your Undo is kept', async () => {
    const [a, b] = await two('undo-beside');
    const back = await mark(a, 'comes back');
    const line = (await read(a, MARKS)).split('\n').find((l) => l.includes('comes back'));
    const { trash } = await deleteAnnotation(a, back.id);
    await fs.appendFile(abs(a, MARKS), `${line}\n`);
    await restoreAnnotation(a, back.id, { trash, workId: 'w-moby' });
    await mark(b, 'from b');
    await sync(b, a);
    assert.deepEqual(await notesIn(a), ['comes back', 'from b', 'stays']);
  });

  /** Two copies meet, and while the first of what comes of it is being written out, you do something here. */
  const meanwhile = async (you, work) => {
    let done = false;
    setAtomicFsHooks({ sync: async (fh) => { if (!done) { done = true; await you(); } return fh.sync(); } });
    try { return await work(); } finally { resetAtomicFsHooks(); assert.ok(done); }
  };
  const COPY = MARKS.replace('.jsonl', '.sync-conflict-20261222-143012-MAC01.jsonl');
  await check('a mark you save or remove here while the lines of two computers are put together is saved, or removed', async () => {
    const [a, b] = await two('meanwhile');
    const goes = await mark(a, 'goes');
    await fs.cp(abs(a, MARKS), abs(b, MARKS));
    await mark(a, 'from a');
    await mark(b, 'from b');
    await fs.copyFile(abs(a, MARKS), abs(b, COPY));
    await meanwhile(async () => { await mark(b, 'just now'); await deleteAnnotation(b, goes.id); }, () => reconcileSyncArchive(b, { force: true }));
    assert.deepEqual(await notesIn(b), ['from a', 'from b', 'just now', 'stays']);
    assert.equal(await read(b, COPY), '', 'the copy is still there');
  });

  await check('a mark you save here while you choose between two versions of another is kept', async () => {
    const [a, b] = await two('meanwhile-choice');
    const { id } = JSON.parse((await read(a, MARKS)).trim());
    await updateAnnotation(a, id, { note: 'their way' });
    await updateAnnotation(b, id, { note: 'my way' });
    await fs.copyFile(abs(a, MARKS), abs(b, COPY));
    const { conflicts: [conflict] } = await reconcileSyncArchive(b, { force: true });
    await assert.rejects(meanwhile(() => mark(b, 'just now'), () => resolveSyncConflict(b, conflict.id, { choice: 'keep-current' })), { statusCode: 503 });
    assert.deepEqual(await notesIn(b), ['just now', 'my way']);
    await resolveSyncConflict(b, conflict.id, { choice: 'keep-both' });
    assert.deepEqual(await notesIn(b), ['just now', 'my way', 'their way']);
  });

  await check('a mark that came back with an earlier day or a backup is kept', async () => {
    for (const way of ['day', 'page', 'backup']) {
      const [a, b] = await two(`back-${way}`);
      const back = await mark(a, 'back');
      const day = await captureArchiveSnapshot(a, { auto: true, day: '2026-12-18', now: Date.parse('2026-12-18T10:00:00Z') });
      const { buffer } = await createArchiveBackup(a);
      await deleteAnnotation(a, back.id);
      await new Promise((r) => setTimeout(r, 5));
      if (way === 'day') await restoreArchiveToDaySafe(a, day.id);
      else if (way === 'page') await restorePageVersion(a, { relPath: MARKS, versionId: `snap:${day.id}` });
      else await restoreArchiveBackup(a, buffer);
      await mark(b, 'new');
      await sync(a, b);
      assert.deepEqual(await notesIn(b), ['back', 'new', 'stays'], way);
    }
  });

  await check('a removal that could not be written is no removal', async () => {
    const [a] = await two('locked');
    const mine = await mark(a, 'mine');
    const { rename } = fs;
    fs.rename = async (from, to) => {
      if (String(to).endsWith('w-moby.jsonl')) throw Object.assign(new Error('locked'), { code: 'ENOSPC' });
      return rename(from, to);
    };
    try {
      await assert.rejects(deleteAnnotation(a, mine.id));
    } finally {
      fs.rename = rename;
    }
    assert.deepEqual(await fs.readdir(abs(a, '.trash')).catch(() => []), []);
  });

  await check('what you had an agent forget stays forgotten, and a memory you took back is kept', async () => {
    const rel = 'memory/agents/claude/understanding.jsonl';
    const claims = async (dir) => (await read(dir, rel)).split('\n').filter(Boolean).map((l) => JSON.parse(l).claim).sort();
    const learn = (dir, claim) => addMemoryEntry(dir, 'claude', { kind: 'understanding', about: 'you', claim, sure: 0.6 });
    const [a, b] = await two('agent');
    const [one, back] = [await learn(a, 'You like the sea.'), await learn(a, 'You write at night.')];
    await fs.cp(abs(a, 'memory/agents'), abs(b, 'memory/agents'), { recursive: true });
    await learn(b, 'You read Melville.');
    await deleteMemoryEntry(a, one.id);
    await deleteMemoryEntry(a, back.id);
    await restoreMemoryEntry(a, back.id);
    await sync(b, a, rel);
    assert.deepEqual(await claims(a), ['You read Melville.', 'You write at night.']);

    await fs.cp(a, b, { recursive: true });
    await clearAgentMemory(a, 'claude');
    await learn(b, 'You read Hawthorne.');
    await sync(b, a, rel);
    assert.deepEqual(await claims(a), ['You read Hawthorne.']);
  });

  await check('a proposed note that you threw away stays away', async () => {
    const rel = 'proposals/notes.jsonl';
    const [a, b] = await two('proposal');
    const no = await proposeNote(a, 'claude', { target: 't-moby-1:1', note: 'No.' });
    await fs.cp(abs(a, 'proposals'), abs(b, 'proposals'), { recursive: true });
    await proposeNote(b, 'claude', { target: 't-moby-1:1', note: 'Yes.' });
    await deleteProposedNote(a, no.id);
    await proposeNote(a, 'codex', { target: 't-moby-1:1', note: 'Perhaps.' });
    await sync(b, a, rel);
    const said = (await read(a, rel)).split('\n').filter(Boolean).map((l) => JSON.parse(l).note).sort();
    assert.deepEqual(said, ['Perhaps.', 'Yes.']);
  });
} finally {
  closeAllNoteIndexes();
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

if (failed) process.exit(1);
