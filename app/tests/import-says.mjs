// Bringing in says what happened: a number written as a word stays a word, a title a program made up gives way to the
// file's name, and a file that cannot be read is spoken of in plain words.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseExplicitChapterInfo } from '../server/import/common.mjs';
import { importEpubBuffer } from '../server/import/epub.mjs';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { importDraftBuffer } from '../server/export/draft-import.mjs';
import { read, typed, lines } from './helpers/typed-pdf.mjs';

const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-says-'));
let failed = 0;
async function check(name, fn) { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { failed += 1; console.log(`FAIL: ${name} — ${e.message.replace(/\s+/g, ' ')}`); } }

await check('a chapter numbered in words keeps its word', () => {
  assert.deepEqual(['Chapter One', 'CHAPTER TWENTY-ONE', 'chapter three: The Weir', 'Chapter 4', 'Chapter IX'].map((s) => parseExplicitChapterInfo(s).label), ['Chapter One', 'Chapter Twenty-one', 'Chapter Three', 'Chapter 4', 'Chapter 9']);
  assert.equal(parseExplicitChapterInfo('Chapter Twenty-One').label, 'Chapter Twenty-One');
});
await check('a title a program made up gives way to the file’s name', async () => {
  const page = [lines(['nothing on this page stands out as a title of its own, and it runs on', 'like any other line of the text until the end of the page is reached.'])];
  for (const [i, title] of ['about:blank', 'untitled', 'Untitled-1', 'Microsoft Word - final draft.docx'].entries()) {
    const { work } = await read(archive, typed(page.map((p) => [...p, [`copy ${i}`, 60, 300]]), { title }), `The Tide Tables ${i}.pdf`);
    assert.equal(work.title, `The Tide Tables ${i}`, title);
  }
  assert.equal((await read(archive, typed(page, { title: 'Untitled Poems' }), 'x.pdf')).work.title, 'Untitled Poems');
});
await check('a file that cannot be read is spoken of in plain words', async () => {
  await assert.rejects(importEpubBuffer(archive, Buffer.from('not a book'), 'broken.epub'), /^Error: This file is damaged, or is not really an EPUB\.$/);
  await assert.rejects(importPdfBuffer(archive, Buffer.from('not a book'), 'broken.pdf'), /This file is damaged, or is not really a PDF\./);
  await assert.rejects(importDraftBuffer(archive, Buffer.from('x'), 'notes.rtf'), /A draft comes in from a Word, Markdown or text file, or a Scrivener project, not from \.rtf\./);
});
await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
