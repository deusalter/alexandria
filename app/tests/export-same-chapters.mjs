#!/usr/bin/env node
// An exported draft holds the chapters that the Studio shows, each of them once, whatever else lies in its folder.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { loadManuscriptForExport } from '../server/export/markdown-ast.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { trashChapterFile } from '../server/manuscripts/trash.mjs';
import { createManuscript } from '../server/writes.mjs';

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
} finally {
  await fs.rm(root, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
