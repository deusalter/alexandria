#!/usr/bin/env node
// An exported draft holds the chapters that the Studio shows, each of them once, whatever else lies in its folder.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { loadManuscriptForExport } from '../server/export/markdown-ast.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { trashChapterFile } from '../server/manuscripts/trash.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { createManuscript } from '../server/writes.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
let made = 0;
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-same-chapters-'));

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 600)}`);
  }
}

/** A draft with one chapter, "One.", in a fresh archive; `files` are put beside it by hand. */
async function draftWith(files) {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const { manuscript: { id } } = await createManuscript(dir, { title: 'Coast' });
  const { texts } = await getDraft(dir, id);
  await saveDraft(dir, id, {
    base: Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.rev])),
    order: [{ n: 1, title: 'One' }],
    texts: { '01': 'One.\n' },
  });
  const at = path.join(dir, 'manuscripts', id);
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(at, name), text);
  return { dir, id, at };
}

async function studioShows(dir, id) {
  const { manuscript, texts } = await getDraft(dir, id);
  return manuscript.chapters.map((c) => [c.n, c.title, texts[String(c.n).padStart(2, '0')].text]);
}
const exportHolds = async (dir, id) => (await loadManuscriptForExport(dir, id)).chapters.map((c) => [c.n, c.title, c.rawText]);

async function assertSame(dir, id, words) {
  const shown = await studioShows(dir, id);
  assert.deepEqual(shown.map((c) => c[2].trim()), words, 'the Studio');
  assert.deepEqual(await exportHolds(dir, id), shown, 'the export');
}

/** As an import from Obsidian leaves a draft when it is cut off while it gives the chapters their new names. */
async function cutOff({ id, at }, names = { '01-one.md': '01-the-first.md' }, from = {}) {
  const renames = Object.entries(names).map(([oldFile, newFile], i) => {
    const newN = Number(newFile.slice(0, 2));
    return { oldFile, tmpFile: `.reorg-4242-${i}-0a1b2c3d.md.tmp`, newFile, newId: `${id}/0${newN}`, newN, relPath: from[oldFile] ?? `Book/${oldFile}` };
  });
  for (const r of renames) await fs.rename(path.join(at, r.oldFile), path.join(at, r.tmpFile));
  await fs.writeFile(path.join(at, '.reorg-plan.json'), JSON.stringify({ reorgId: 'reorg-1', msId: id, phase: 'phase-b', renames }));
}

try {
  await check('the other version of a chapter, from another computer, is not in the book beside it', async () => {
    const { dir, id } = await draftWith({
      '01-one (conflicted copy 2025-03-01).md': 'One, from the other computer.\n',
      '01-one.sync-conflict-20250301-101010-ABCDEFG.md': 'One, from a third.\n',
    });
    await assertSame(dir, id, ['One.']);
    const { buffer } = await exportManuscriptMarkdown(dir, id, {});
    assert.doesNotMatch(buffer.toString('utf8'), /other computer|from a third/);
  });

  await check('nor what an interrupted rename left, a deleted chapter whose file is still there, or a README', async () => {
    const { dir, id, at } = await draftWith({ '01-an-older-name.md': 'One, as it was.\n', '02-two.md': 'Two, deleted.\n', 'README.md': 'About this folder.\n' });
    await trashChapterFile(dir, id, '02-two.md');
    await fs.writeFile(path.join(at, '02-two.md'), 'Two, deleted.\n');
    await assertSame(dir, id, ['One.']);
  });

  await check('a file of your own is in the book, with the number and the title that the Studio gives it', async () => {
    const { dir, id } = await draftWith({ '2025-03-05-second.md': 'Second.\n', 'McEwan and the sea.md': 'Third.\n', '07-seventh.md': 'Seventh.\n' });
    await assertSame(dir, id, ['One.', 'Seventh.', 'Second.', 'Third.']);
  });

  await check('a chapter whose file spells an accent in two signs is in the book, and once', async () => {
    const { dir, id, at } = await draftWith({ ['Épilogue.md'.normalize('NFD')]: 'The end.\n' });
    const file = path.join(at, 'manuscript.json');
    const meta = JSON.parse(await fs.readFile(file, 'utf8'));
    meta.chapters.push({ n: 2, title: 'Épilogue', file: 'Épilogue.md'.normalize('NFC') });
    await fs.writeFile(file, JSON.stringify(meta));
    await assertSame(dir, id, ['One.', 'The end.']);
  });
  await check('a draft in a folder that you named yourself is exported too', async () => {
    const { dir, id, at } = await draftWith({});
    await fs.rename(at, path.join(dir, 'manuscripts', 'coast'));
    assert.deepEqual((await exportHolds(dir, 'coast')).map((c) => c[2]), ['One.\n'], id);
  });

  await check('a chapter that waits for its new name, because an import was cut off, is in the book', async () => {
    const draft = await draftWith({});
    await cutOff(draft);
    assert.deepEqual((await exportHolds(draft.dir, draft.id)).map((c) => c[2]), ['One.\n']);
    await assertSame(draft.dir, draft.id, ['One.']);
  });

  await check('and it has its name when the server has started, before anything reads the folder', async () => {
    const draft = await draftWith({});
    await cutOff(draft);
    const { close } = await startServer({ archiveDir: draft.dir, port: 0 });
    try {
      const names = (await fs.readdir(draft.at)).filter((name) => /\.md(\.tmp)?$/.test(name));
      assert.deepEqual(names, ['01-the-first.md']);
      const meta = JSON.parse(await fs.readFile(path.join(draft.at, 'manuscript.json'), 'utf8'));
      assert.deepEqual(meta.chapters.map((c) => [c.n, c.file]), [[1, '01-the-first.md']]);
    } finally {
      await close();
    }
  });
  await check('and after you go back to the day before, every chapter has its own words', async () => {
    const { dir, id, at } = await draftWith({});
    const { texts } = await getDraft(dir, id);
    await saveDraft(dir, id, { base: { '01': texts['01'].rev }, order: [{ n: 1, title: 'One' }, { n: 2, title: 'Two' }], texts: { '02': 'Two.\n' } });
    const own = [[1, 'One', 'One.\n'], [2, 'Two', 'Two.\n']];
    const day = await captureArchiveSnapshot(dir, { force: true });
    await cutOff({ id, at }, { '01-one.md': '02-one.md', '02-two.md': '01-two.md' });
    assert.deepEqual(await exportHolds(dir, id), [[2, 'One', 'One.\n'], [1, 'Two', 'Two.\n']], 'the new order');
    await restoreArchiveToDaySafe(dir, day.id ?? day.snapshot?.id, { keepNewerFiles: false });
    assert.deepEqual(await exportHolds(dir, id), own, 'the export');
    assert.deepEqual((await studioShows(dir, id)), own, 'the Studio');
  });

  await check('also when the same folder is brought in once more', async () => {
    const dir = path.join(root, String((made += 1)));
    const vault = path.join(root, 'vault');
    await ensureArchiveLayout(dir);
    await fs.mkdir(path.join(vault, 'Book'), { recursive: true });
    await fs.writeFile(path.join(vault, 'Book', '01 One.md'), '# One\n\nAlpha.\n');
    await fs.writeFile(path.join(vault, 'Book', '02 Two.md'), '# Two\n\nBeta.\n');
    const bringIn = () => importObsidianVault(dir, { vaultPath: vault, folders: [{ path: 'Book', action: 'manuscript' }] });
    await bringIn();
    const id = 'ms-book', at = path.join(dir, 'manuscripts', id);
    const own = await exportHolds(dir, id);
    assert.deepEqual(own.map((c) => [c[0], c[1], /Alpha/.test(c[2])]), [[1, 'One', true], [2, 'Two', false]]);
    const day = await captureArchiveSnapshot(dir, { force: true });
    await cutOff({ id, at }, { '01-one.md': '02-one.md', '02-two.md': '01-two.md' }, { '01-one.md': 'Book/01 One.md', '02-two.md': 'Book/02 Two.md' });
    await exportHolds(dir, id);
    await restoreArchiveToDaySafe(dir, day.id ?? day.snapshot?.id, { keepNewerFiles: false });
    await fs.writeFile(path.join(vault, 'Book', '01 One.md'), '# One\n\nAlpha, changed there.\n');
    await bringIn();
    const now = await exportHolds(dir, id);
    assert.deepEqual(now.map((c) => [c[0], c[1], /Alpha, changed there/.test(c[2])]), [[1, 'One', true], [2, 'Two', false]]);
    assert.deepEqual((await fs.readdir(at)).filter((name) => /\.md$|reorg/.test(name)), ['01-one.md', '02-two.md']);
  });
} finally {
  for (let n = 1; n <= made; n += 1) closeNoteIndex(path.join(root, String(n)));
  await fs.rm(root, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
