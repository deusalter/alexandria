#!/usr/bin/env node
// A chapter's marks, its earlier versions and its day are found by its number, so a number is given to one chapter only:
// also when you go back to a time that knows nothing of a chapter you have deleted since.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { contentRevision, moveToTrash } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').trim().slice(0, 500)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-numbers-'));
let made = 0;
/** A draft whose third chapter came on the second day and is deleted, before you go back to the first day. */
async function draft({ title = 'Tides', third = 'Three', remove = true } = {}) {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const { manuscript: { id } } = await createManuscript(dir, { title });
  const at = path.join(dir, 'manuscripts', id);
  const d = {
    dir, id, at,
    file: path.join(at, 'manuscript.json'),
    rel: `manuscripts/${id}/manuscript.json`,
    open: () => getDraft(dir, id),
    /** Saves as the Studio does. order: [[n, title]], texts: { n: words }. */
    async save(order, texts = {}) {
      const { texts: seen } = await getDraft(dir, id);
      return saveDraft(dir, id, {
        base: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.rev])),
        order: order.map(([n, name]) => ({ n, title: name })),
        texts: Object.fromEntries(Object.entries(texts).map(([n, t]) => [`0${n}`, t])),
      });
    },
    day: (n) => captureArchiveSnapshot(dir, { auto: true, day: `2026-12-0${n}`, now: Date.parse(`2026-12-0${n}T10:00:00Z`), machineTag: 'm-one' }),
  };
  await d.save([[1, 'One'], [2, 'Two']], { 1: 'First.\n', 2: 'Second.\n' });
  d.older = await fs.readFile(d.file);
  await d.day(1);
  await d.save([[1, 'One'], [2, 'Two'], [3, third]], { 3: 'Deleted words.\n' });
  await d.day(2);
  if (remove) await d.save([[1, 'One'], [2, 'Two']]);
  return d;
}
const emptyTrash = (d) => fs.rm(path.join(d.dir, '.trash'), { recursive: true, force: true });

try {
  await check('going back to an older record of the draft keeps the count, also when the trash is emptied', async () => {
    const d = await draft();
    const { versions } = await listPageHistory(d.dir, { relPath: d.rel });
    const res = await restorePageVersion(d.dir, { relPath: d.rel, versionId: versions.find((v) => v.day === '2026-12-01').id });
    await emptyTrash(d);
    assert.equal((await d.open()).nextN, 4);
    const now = await fs.readFile(d.file);
    assert.deepEqual({ ...JSON.parse(now), nextN: 3 }, JSON.parse(d.older), 'and nothing else in it is different');
    assert.equal(res.newRev, contentRevision(now));
  });

  await check('going back to a whole day keeps the count, and so does undoing it', async () => {
    for (const remove of [true, false]) {
      const d = await draft({ remove });
      const res = await restoreArchiveToDaySafe(d.dir, '2026-12-01-m-one', { keepNewerFiles: false });
      assert.equal(res.ok, true);
      await emptyTrash(d);
      const back = await d.open();
      assert.deepEqual([back.manuscript.chapters.map((c) => c.title), back.nextN], [['One', 'Two'], 4], `deleted before: ${remove}`);
      if (remove) continue; // it was as on that day already, so nothing was put back
      const undone = await restoreArchiveToDaySafe(d.dir, res.checkpointId, { undo: true });
      assert.equal(undone.ok, true);
      const again = await d.open();
      assert.deepEqual([again.manuscript.chapters.map((c) => c.title), again.nextN], [['One', 'Two', 'Three'], 4]);
    }
  });

  await check('an older record that was copied into the folder: the trash still knows the number, also under a long name', async () => {
    for (const long of [false, true]) {
      const d = await draft(long ? { title: 'The Secret History of the Northern Archipelago', third: 'Where the Light Goes Out in Winter Across the Harbour' } : {});
      assert.equal((await fs.readdir(path.join(d.dir, '.trash'))).some((x) => x.includes('manuscripts__')), !long, 'how it is named there');
      await fs.writeFile(d.file, d.older);
      const { nextN } = await d.open();
      assert.equal(nextN, 4);
      await d.save([[1, 'One'], [2, 'Two']], { 1: 'First, and more.\n' });
      assert.equal(JSON.parse(await fs.readFile(d.file, 'utf8')).nextN, 4, 'and it is written down again with the next save');
      await d.save([[1, 'One'], [2, 'Two'], [nextN, '']]);
      assert.equal((await d.open()).texts['04'].text, '', 'no words of the deleted chapter come back in the new one');
    }
  });

  await check('a file you put there without a number gets a new one too, and everything calls it the same', async () => {
    const d = await draft();
    await fs.writeFile(d.file, d.older);
    await fs.writeFile(path.join(d.at, 'epilogue.md'), 'My own.\n');
    const { manuscript } = await d.open();
    assert.deepEqual(manuscript.chapters.map((c) => c.n), [1, 2, 4]);
    const { manuscripts } = await loadArchive(d.dir);
    assert.deepEqual(manuscripts.find((m) => m.id === d.id).chapters.map((c) => c.n), [1, 2, 4]);
  });
  await check('a folder you made yourself among the drafts opens as before, and its numbers count too', async () => {
    const dir = path.join(root, 'own');
    await ensureArchiveLayout(dir);
    const at = path.join(dir, 'manuscripts', 'My__old novel');
    await fs.mkdir(at);
    await fs.writeFile(path.join(at, 'manuscript.json'), '{"title":"My old novel","chapters":[{"n":1,"title":"One","file":"01-one.md"}]}');
    for (const [name, text] of [['01-one.md', 'First.\n'], ['02-two.md', 'Second.\n'], ['epilogue.md', 'My own.\n']]) await fs.writeFile(path.join(at, name), text);
    await moveToTrash(dir, path.join(at, '02-two.md'));
    const { manuscripts } = await loadArchive(dir);
    assert.deepEqual(manuscripts.map((m) => m.chapters.map((c) => c.n)), [[1, 3]]);
  });
} finally {
  closeAllArchiveIndexes();
  closeAllNoteIndexes();
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
