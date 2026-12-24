// A mark or a note has an id that no other one ever gets: not after it was removed, not after an older state of the
// notes came back, not on another computer, and not in one import.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAnnotation, deleteAnnotation, restoreAnnotation, updateAnnotation } from '../server/writes.mjs';
import { importHighlightsBuffer } from '../server/import/highlights.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { setAllowance, setExclusion, isExcluded } from '../server/memory/index.mjs';

let passed = 0;
let failed = 0;
const made = [];

async function check(name, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-note-ids-'));
  made.push(dir);
  try {
    await fs.mkdir(path.join(dir, 'books', 'w-quay', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-quay', 'meta.json'), JSON.stringify({ id: 'w-quay', title: 'The Quay', author: 'Ann Marsh', texts: ['t-quay-1'] }));
    await fs.writeFile(path.join(dir, 'books', 'w-quay', 'text', '001.json'), JSON.stringify({
      id: 't-quay-1', workId: 'w-quay', n: 1, title: 'One', blocks: [{ type: 'p', text: 'The stone quay held the river. The gulls went over it twice.' }],
    }));
    await fn(dir);
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err?.stack || err}`);
  }
}

const note = async (dir, words, quote = 'stone quay') =>
  (await createAnnotation(dir, { textId: 't-quay-1', block: 1, quote, kind: 'note', note: words })).annotation;
const notesFile = (dir) => path.join(dir, 'notes', 'w-quay.jsonl');
const clip = (words, at) => `The Quay (Ann Marsh)\n- Your Highlight on Location ${at}-${at + 1} | Added on Monday, March 3, 2025 9:15:00 AM\n\n${words}\n==========\n`;
const lines = async (dir) => (await fs.readFile(notesFile(dir), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));

try {
  await check('a removed note keeps its id for itself, and has it again when it comes back', async (dir) => {
    const first = await note(dir, 'One');
    const second = await note(dir, 'Two');
    const { trash } = await deleteAnnotation(dir, second.id, { rev: second.rev });
    const third = await note(dir, 'Three');
    assert.notEqual(third.id, second.id);
    const back = await restoreAnnotation(dir, second.id, { trash, workId: 'w-quay' });
    assert.equal(back.annotation.id, second.id);
    assert.deepEqual((await lines(dir)).map((n) => [n.id, n.note]), [[first.id, 'One'], [third.id, 'Three'], [second.id, 'Two']]);
  });

  await check('also when it was the only one', async (dir) => {
    const only = await note(dir, 'One');
    await deleteAnnotation(dir, only.id, { rev: only.rev });
    assert.notEqual((await note(dir, 'Two')).id, only.id);
  });

  await check('what you said to agents about a removed note is not said about the next one', async (dir) => {
    const opened = await note(dir, 'Open');
    await setExclusion(dir, 'w-quay');
    await setAllowance(dir, opened.id);
    assert.equal(await isExcluded(dir, opened.id), false);
    await deleteAnnotation(dir, opened.id, { rev: opened.rev });
    const next = await note(dir, 'Not open');
    assert.equal(await isExcluded(dir, next.id), true);
  });

  await check('an older state of the notes comes back, and an id given since does not', async (dir) => {
    await note(dir, 'One');
    const before = await fs.readFile(notesFile(dir));
    const since = await note(dir, 'Two');
    await fs.writeFile(notesFile(dir), before);
    assert.notEqual((await note(dir, 'Three')).id, since.id);
  });

  await check('two computers that are apart give different ids', async (dir) => {
    await note(dir, 'One');
    const other = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-note-ids-'));
    made.push(other);
    await fs.cp(dir, other, { recursive: true });
    assert.notEqual((await note(dir, 'Here')).id, (await note(other, 'There')).id);
  });

  await check('a note from before keeps its id, and the new ones count on from it', async (dir) => {
    await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
    const old = { id: 'a-041', date: '2025-01-02', kind: 'note', workId: 'w-quay', textId: 't-quay-1', target: 't-quay-1:1', quote: 'gulls', note: 'Old' };
    await fs.writeFile(notesFile(dir), `${JSON.stringify(old)}\n`);
    assert.match((await note(dir, 'New')).id, /^a-042-[0-9a-f]{8}$/);
    assert.match((await note(dir, 'Newer')).id, /^a-043-[0-9a-f]{8}$/);
    assert.equal((await updateAnnotation(dir, 'a-041', { note: 'Old, changed' })).annotation.id, 'a-041');
    assert.deepEqual((await lines(dir)).map((n) => n.note), ['Old, changed', 'New', 'Newer']);
  });

  await check('highlights that come in after a note was removed get ids of their own', async (dir) => {
    const gone = await note(dir, 'One');
    await deleteAnnotation(dir, gone.id, { rev: gone.rev });
    await importHighlightsBuffer(dir, Buffer.from(clip('stone quay held the river', 10) + clip('gulls went over it twice', 20)), 'My Clippings.txt');
    const ids = (await lines(dir)).map((n) => n.id);
    assert.equal(ids.length, 2);
    assert.equal(new Set([...ids, gone.id]).size, 3);
    for (const id of ids) assert.match(id, /^a-hl-[0-9a-f]{16}$/);
  });

  await check('the same highlights imported on two computers stay one after a sync, and the private one private', async (dir) => {
    const other = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-note-ids-'));
    made.push(other);
    await fs.cp(dir, other, { recursive: true });
    await note(other, 'Only there');
    const clippings = Buffer.from(clip('stone quay held the river', 10) + clip('gulls went over it twice', 20));
    await importHighlightsBuffer(dir, clippings, 'My Clippings.txt');
    const kept = (await lines(dir))[0];
    await setExclusion(dir, kept.id);
    await importHighlightsBuffer(other, clippings, 'My Clippings.txt');
    await fs.copyFile(notesFile(other), path.join(dir, 'notes', 'w-quay.sync-conflict-20261222-101010-ABCDEFG.jsonl'));
    await reconcileSyncArchive(dir);
    const all = await lines(dir);
    assert.deepEqual(all.map((n) => n.quote).sort(), ['gulls went over it twice', 'stone quay', 'stone quay held the river']);
    for (const n of all) assert.equal(await isExcluded(dir, n.id), n.quote === kept.quote, n.quote);
  });
} finally {
  for (const dir of made) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
console.log(`data-note-ids: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
