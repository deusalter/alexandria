#!/usr/bin/env node
// A chapter's marks, its earlier versions and its day are found by its number, so a number is given to one chapter only:
// also when you go back to a time that knows nothing of a chapter you have deleted since.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { contentRevision, moveToTrash } from '../server/fs-atomic.mjs';
import { loadManuscriptForExport } from '../server/export/markdown-ast.mjs';
import { captureArchiveSnapshot, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { chapterFilesOf } from '../server/manuscripts/paths.mjs';
import { createNamedVersion, getVersion } from '../server/manuscripts/versions.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';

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

  await check('a year or a date at the front of a file is no number: the next chapter gets the next one, and can be saved', async () => {
    for (const [one, two] of [['2025-03-02-first.md', '2025-03-05-second.md'], ['20250302 first.md', '20250305-second.md'], ['20250302.md', '1984.md']]) {
      const dir = path.join(root, String((made += 1)));
      await ensureArchiveLayout(dir);
      const { manuscript: { id } } = await createManuscript(dir, { title: 'Days' });
      const at = path.join(dir, 'manuscripts', id);
      const numbers = async () => { const d = await getDraft(dir, id); return [d.manuscript.chapters.map((c) => c.n), d.nextN]; };
      const save = async (more = []) => {
        const { manuscript, texts } = await getDraft(dir, id);
        const order = [...manuscript.chapters.map((c) => ({ n: c.n, title: c.title })), ...more.map((n) => ({ n, title: 'New' }))];
        const key = String(order.at(-1).n).padStart(2, '0');
        await saveDraft(dir, id, { base: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.rev])), order, texts: { [key]: `Written in ${key}.\n` } });
      };
      await fs.writeFile(path.join(at, one), 'First.\n');
      await save();
      await fs.writeFile(path.join(at, two), 'Second.\n');
      assert.deepEqual(await numbers(), [[1, 2], 3], one);
      await save();
      await save([3]);
      assert.deepEqual(await numbers(), [[1, 2, 3], 4], one);
      // A count that was once taken from a date stands in the way no more, and a file without a number is shown.
      const file = path.join(at, 'manuscript.json');
      await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), nextN: 20250303 }));
      await fs.writeFile(path.join(at, 'epilogue.md'), 'My own.\n');
      assert.deepEqual(await numbers(), [[1, 2, 3, 4], 5], one);
      await save([5]);
      assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).nextN, 6);
    }
  });

  await check('a draft in which a chapter got the number 2026 shows every file of that year that you put there, and takes new chapters', async () => {
    const d = await draft();
    const meta = JSON.parse(await fs.readFile(d.file, 'utf8'));
    await fs.writeFile(path.join(d.at, '2026-2025-03-05-second.md'), 'Second, of long ago.\n');
    await fs.writeFile(d.file, JSON.stringify({ ...meta, nextN: 2027, chapters: [...meta.chapters, { n: 2026, title: '2025 03 05 Second', file: '2026-2025-03-05-second.md' }] }));
    const before = (await d.open()).manuscript.chapters.map((c) => c.n);
    await fs.writeFile(path.join(d.at, '2026-01-15-third.md'), 'Third.\n');
    await fs.writeFile(path.join(d.at, '2026.md'), 'Of the whole year.\n');
    const { manuscript, texts } = await d.open();
    assert.deepEqual(manuscript.chapters.map((c) => c.n), [...before, 2027, 2028]);
    assert.deepEqual([texts['2026'].text, texts['2027'].text, texts['2028'].text], ['Second, of long ago.\n', 'Third.\n', 'Of the whole year.\n']);
  });

  await check('nor are four digits with noughts before them, and a second file of the same day is not a copy of the first', async () => {
    const dir = path.join(root, String((made += 1)));
    await ensureArchiveLayout(dir);
    const { manuscript: { id } } = await createManuscript(dir, { title: 'Days' });
    const at = path.join(dir, 'manuscripts', id);
    const shown = async () => { const { manuscript, texts, nextN } = await getDraft(dir, id); return [manuscript.chapters.map((c) => [c.n, texts[String(c.n).padStart(2, '0')].text.trim()]), nextN]; };
    await fs.writeFile(path.join(at, '0302-first.md'), 'First.\n');
    assert.deepEqual(await shown(), [[[1, 'First.']], 2]);
    const { texts } = await getDraft(dir, id);
    await saveDraft(dir, id, { base: { '01': texts['01'].rev }, order: [{ n: 1, title: 'One' }], texts: { '01': 'First, and more.\n' } });
    await fs.writeFile(path.join(at, '0001-notes.md'), 'Notes.\n');
    await fs.writeFile(path.join(at, '2025-03-02-walk.md'), 'A walk.\n');
    await fs.writeFile(path.join(at, '2025-03-02-walk 2.md'), 'Another walk.\n');
    const [chapters, nextN] = await shown();
    assert.deepEqual([chapters.map((c) => c[0]), nextN], [[1, 2, 3, 4], 5]);
    assert.deepEqual(chapters.map((c) => c[1]).sort(), ['A walk.', 'Another walk.', 'First, and more.', 'Notes.']);
  });

  await check('a new chapter that comes without words is empty: it gets none of a file that begins with a year or with noughts', async () => {
    for (const trashed of [false, true]) {
      const dir = path.join(root, String((made += 1)));
      await ensureArchiveLayout(dir);
      const { manuscript: { id } } = await createManuscript(dir, { title: 'Days' });
      const at = path.join(dir, 'manuscripts', id);
      const save = async (order, texts = {}) => saveDraft(dir, id, { base: Object.fromEntries(Object.entries((await getDraft(dir, id)).texts).map(([k, v]) => [k, v.rev])), order, texts });
      await save([{ n: 1, title: 'One' }], { '01': 'First.\n' });
      await fs.writeFile(path.join(at, '0003-feb.md'), 'Of February.\n');
      if (trashed) await moveToTrash(dir, path.join(at, '0003-feb.md'));
      else assert.equal((await getDraft(dir, id)).texts['02'].text, 'Of February.\n');
      await save([{ n: 1, title: 'One' }, ...(trashed ? [] : [{ n: 2, title: 'Feb' }]), { n: 3, title: 'New' }]);
      assert.equal((await getDraft(dir, id)).texts['03'].text, '', trashed ? 'in the trash' : 'in the folder');
    }
  });

  await check('a chapter whose file has another name by now has yours, not the version of another computer or a file of that year', async () => {
    const dir = path.join(root, String((made += 1)));
    await ensureArchiveLayout(dir);
    const { manuscript: { id } } = await createManuscript(dir, { title: 'Coast' });
    const at = path.join(dir, 'manuscripts', id), file = path.join(at, 'manuscript.json');
    await saveDraft(dir, id, { base: {}, order: [{ n: 1, title: 'One' }], texts: { '01': 'Mine.\n' } });
    await fs.rename(path.join(at, '01-one.md'), path.join(at, '01-one-and-only.md'));
    const COPY = "01-one-and-only (Desk's conflicted copy 2025-03-01).md";
    await fs.writeFile(path.join(at, COPY), 'Theirs.\n');
    await fs.writeFile(path.join(at, '0001-early.md'), 'Early.\n');
    const seen = async () => { const { manuscript: { chapters }, texts } = await getDraft(dir, id); return chapters.map((c) => texts[`0${c.n}`].text.trim()); };
    assert.deepEqual(await seen(), ['Mine.', 'Early.']);
    const found = (await loadArchive(dir)).manuscripts.find((m) => m.id === id).chapters.map((c) => c.text.join());
    assert.deepEqual(found, ['Mine.', 'Early.'], 'and the search finds the same');
    const { file: kept } = JSON.parse(await fs.readFile(file, 'utf8')).chapters[0];
    assert.equal(kept, '01-one.md');
    // When nothing else is left of it, the other version is better than an empty page.
    await fs.unlink(path.join(at, '01-one-and-only.md'));
    assert.deepEqual(await seen(), ['Theirs.', 'Early.']);
  });

  // A chapter keeps the file it has when a file of yours has the name it would get, so its name may say another number.
  const ALL = ['First.', '', 'Third.'];
  const besideItsNumber = async () => {
    const dir = path.join(root, String((made += 1)));
    await ensureArchiveLayout(dir);
    const { manuscript: { id } } = await createManuscript(dir, { title: 'Coast' });
    const at = path.join(dir, 'manuscripts', id), file = path.join(at, 'manuscript.json');
    await saveDraft(dir, id, { base: {}, order: [[1, 'One'], [2, 'Two'], [3, 'Three']].map(([n, title]) => ({ n, title })), texts: { '01': 'First.\n', '02': 'Second.\n', '03': 'Third.\n' } });
    const meta = JSON.parse(await fs.readFile(file, 'utf8'));
    meta.chapters[2].file = '02-three.md';
    await fs.writeFile(file, JSON.stringify(meta));
    await fs.rename(path.join(at, '03-three.md'), path.join(at, '02-three.md'));
    await fs.writeFile(path.join(at, '03-three.md'), 'A file of yours.\n');
    await fs.unlink(path.join(at, '02-two.md'));
    const texts = async () => Object.values((await getDraft(dir, id)).texts).map((t) => t.text.trim());
    const save = async (order) => saveDraft(dir, id, { base: Object.fromEntries(Object.entries((await getDraft(dir, id)).texts).map(([k, v]) => [k, v.rev])), order: order.map(([n, title]) => ({ n, title })), texts: {} });
    return { dir, id, at, texts, save };
  };

  await check('a chapter whose file is gone is empty, and does not show the words of another whose file has its number', async () => {
    const d = await besideItsNumber();
    assert.deepEqual(await d.texts(), ALL);
    const found = (await loadArchive(d.dir)).manuscripts.find((m) => m.id === d.id).chapters.map((c) => c.text.join());
    assert.deepEqual(found, ALL, 'and the search finds the same');
    const meta = JSON.parse(await fs.readFile(path.join(d.at, 'manuscript.json'), 'utf8'));
    assert.deepEqual((await chapterFilesOf(d.dir, d.id, meta)).map((c) => c.file), ['01-one.md', null, '02-three.md']);
    assert.deepEqual((await loadManuscriptForExport(d.dir, d.id)).chapters.map((c) => c.rawText.trim()), ALL, 'and so does the export');
    const { version } = await createNamedVersion(d.dir, d.id, { name: 'Now' });
    assert.deepEqual(Object.values((await getVersion(d.dir, d.id, version.id)).texts).map((t) => (t.text ?? t).trim()), ALL, 'and a version that is kept');
  });

  await check('nor the version that another computer has of that other chapter, or what a rename left of it', async () => {
    const copies = ["02-three (Desk's conflicted copy 2025-03-01).md", '02-three.sync-conflict-20250301-120000-ABCD123.md', '02-three-DESKTOP-ABC1234.md', '02-three 2.md', '02-three.conflict-20250301-120000-desk.md'];
    for (const [theirs, former] of [...copies.map((c) => [c, false]), [copies[0], true], ['02-three.md', true]]) {
      const d = await draft({ remove: false });
      await fs.unlink(path.join(d.at, '02-two.md'));
      const meta = JSON.parse(await fs.readFile(d.file, 'utf8'));
      if (former) meta.chapters[2].formerFiles = ['02-three.md'];
      else {
        meta.chapters[2].file = '02-three.md';
        await fs.rename(path.join(d.at, '03-three.md'), path.join(d.at, '02-three.md'));
      }
      await fs.writeFile(d.file, JSON.stringify(meta));
      await fs.writeFile(path.join(d.at, theirs), 'Third, from there.\n');
      const say = `${theirs}${former ? ', a name it had' : ''}`;
      assert.equal((await d.open()).texts['02'].text, '', say);
      assert.equal((await loadManuscriptForExport(d.dir, d.id)).chapters[1].rawText, '', say);
      await d.save([[1, 'One'], [2, 'Too'], [3, 'Three']]);
      assert.equal(await fs.readFile(path.join(d.at, theirs), 'utf8'), 'Third, from there.\n', `${say}, after another title`);
      await d.save([[1, 'One'], [3, 'Three']]);
      assert.ok((await fs.readdir(d.at)).includes(theirs), `${say}, after the chapter was removed`);
    }
  });

  await check('naming or removing a chapter whose file is gone leaves the file of another where it is', async () => {
    for (const second of [[[2, 'Too']], []]) {
      const d = await besideItsNumber();
      await d.save([[1, 'One'], ...second, [3, 'Three']]);
      assert.deepEqual(await d.texts(), ALL.filter((t) => t || second.length));
    }
  });

  await check('a chapter that is saved alone never takes the file of another, neither by its number nor by its title', async () => {
    for (const title of ['Two', 'Three']) {
      const d = await besideItsNumber();
      await saveManuscriptChapter(d.dir, d.id, 2, { title, text: 'Second, again.\n' });
      assert.deepEqual(await d.texts(), ['First.', 'Second, again.', 'Third.'], title);
      assert.equal(await fs.readFile(path.join(d.at, '02-three.md'), 'utf8'), 'Third.\n');
    }
  });

  await check('a file whose name you wrote in other letters, small for capital, is one chapter where the system sees no difference', async () => {
    const dir = path.join(root, String((made += 1)));
    await ensureArchiveLayout(dir);
    const { manuscript: { id } } = await createManuscript(dir, { title: 'Coast' });
    const at = path.join(dir, 'manuscripts', id), file = path.join(at, 'manuscript.json');
    await saveDraft(dir, id, { base: {}, order: [{ n: 1, title: 'One' }], texts: { '01': 'First.\n' } });
    const meta = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...meta, nextN: 3, chapters: [...meta.chapters, { id: `${id}/02`, manuscriptId: id, n: 2, title: 'Prologue', file: 'Prologue.md' }] }));
    await fs.writeFile(path.join(at, 'prologue.md'), 'Before it all.\n');
    const theSame = await fs.readFile(path.join(at, 'Prologue.md')).then(() => true, () => false);
    const { manuscript: { chapters }, texts } = await getDraft(dir, id);
    const found = (await loadArchive(dir)).manuscripts.find((m) => m.id === id).chapters.map((c) => [c.n, c.text.join()]);
    if (theSame) {
      assert.deepEqual(chapters.map((c) => [c.n, texts[`0${c.n}`].text.trim()]), [[1, 'First.'], [2, 'Before it all.']]);
      assert.deepEqual(found, [[1, 'First.'], [2, 'Before it all.']], 'and the search finds it once');
    } else assert.equal(chapters.length, 3);
  });

  await check('a chapter that is saved alone mends a count that was taken from a date', async () => {
    const d = await draft();
    const meta = JSON.parse(await fs.readFile(d.file, 'utf8'));
    await fs.writeFile(d.file, JSON.stringify({ ...meta, nextN: 20250303 }));
    await saveManuscriptChapter(d.dir, d.id, 1, { title: 'One', text: 'First, and more.\n' });
    assert.equal(JSON.parse(await fs.readFile(d.file, 'utf8')).nextN, Math.max(...meta.chapters.map((c) => c.n)) + 1);
  });
} finally {
  closeAllArchiveIndexes();
  closeAllNoteIndexes();
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
