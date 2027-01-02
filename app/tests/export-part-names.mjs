#!/usr/bin/env node
// The name of a part in an exported book: its number stands over it, unless the name says its number itself.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { buildBook, closePdfWorkers } from '../server/export/pdf.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { hasPartNumber } from '../server/export/draft-import.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-part-names-'));
await ensureArchiveLayout(dir);
const { manuscript: novel } = await createManuscript(dir, { title: 'The Long Watch', kind: 'novel' });
const parts = [
  { n: 1, title: 'Part I: Autumn' },
  { n: 2, title: 'Winter' },
  { n: 3, title: 'PART THREE' },
  { n: 4, title: '' },
  { n: 5, title: 'Partings' },
  { n: 6, title: 'Part I Autumn' },
  { n: 7, title: 'Part 5 (Winter)' },
  { n: 8, title: 'Part Thirteen: Late' },
  { n: 9, title: 'Part 7... Later' },
  { n: 10, title: 'Part of Me' },
];
for (const { n } of parts) await saveManuscriptChapter(dir, novel.id, n, { title: 'Name ' + n, text: 'The watch was long.' });
const at = safeResolve(dir, 'manuscripts', novel.id, 'manuscript.json'), meta = JSON.parse(await fs.readFile(at, 'utf8'));
await atomicWriteJson(at, { ...meta, parts, chapters: meta.chapters.map((c) => ({ ...c, part: c.n })) });

const words = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const said = (html, re) => [...html.matchAll(re)].map((m) => words(m[1]));

await check('hasPartNumber recognises numbers and number words and refuses ordinary words', () => {
  for (const yes of ['Part I: Autumn', 'Part I Autumn', 'Part 5 (Winter)', 'Part Thirteen: Late', 'Part 7... Later', 'Part 7\u2026 Later', 'PART THREE', 'Part Twenty-Two: Home', 'Part Second']) {
    assert.equal(hasPartNumber(yes), true, 'expected true for ' + yes);
  }
  for (const no of ['Winter', 'Partings', 'Part of Me', "Part I'm Late", 'Part Mid', 'Part Dim', 'Part Civil']) {
    assert.equal(hasPartNumber(no), false, 'expected false for ' + no);
  }
});

const book = (await exportManuscriptEpub(dir, novel.id)).buffer;
await check('in an EPUB, on the page of the part and in the contents', async () => {
  const files = new AdmZip(book).getEntries(), read = (re) => files.filter((e) => re.test(e.entryName)).map((e) => e.getData().toString('utf8'));
  const pages = files.filter((e) => /part-\d+\.xhtml$/.test(e.entryName)).sort((a, b) => (a.entryName < b.entryName ? -1 : 1)).map((e) => e.getData().toString('utf8'));
  assert.deepEqual(pages.map((p) => words(/<section class="part-page"[\s\S]*<\/section>/.exec(p)[0])), [
    'Part I: Autumn', 'Part 2 Winter', 'PART THREE', 'Part 4', 'Part 5 Partings',
    'Part I Autumn', 'Part 5 (Winter)', 'Part Thirteen: Late', 'Part 7\u2026 Later', 'Part 10 Part of Me',
  ]);
  const named = [
    'Part I: Autumn', 'Part 2: Winter', 'PART THREE', 'Part 4', 'Part 5: Partings',
    'Part I Autumn', 'Part 5 (Winter)', 'Part Thirteen: Late', 'Part 7\u2026 Later', 'Part 10: Part of Me',
  ];
  assert.deepEqual(pages.map((p) => words(/<title>([\s\S]*?)<\/title>/.exec(p)[1])), named);
  assert.deepEqual(said(read(/nav\.xhtml$/)[0], /<a href="[^"]*part-\d+\.xhtml">([\s\S]*?)<\/a>/g).slice(0, 10), named);
});
await check('in a PDF, on the page of the part and on the page of contents', async () => {   // the small letters are drawn as small capitals
  const { html } = await buildBook(dir, novel.id, {});
  const want = [
    'Part I: Autumn', 'Part ii Winter', 'PART THREE', 'Part IV', 'Part v Partings',
    'Part I Autumn', 'Part 5 (Winter)', 'Part Thirteen: Late', 'Part 7\u2026 Later', 'Part x Part of Me',
  ];
  assert.deepEqual(said(html, /<div class="part-opener">([\s\S]*?)<\/div>/g), want);
  assert.deepEqual(said(html, /<div class="toc-line toc-part"[^>]*>([\s\S]*?)<\/div>/g), want);
});
await check('in Word and Markdown, the same part headings get no duplicate Part prefix', async () => {
  const docxBuf = (await exportManuscriptDocx(dir, novel.id, {})).buffer;
  const docXml = new AdmZip(docxBuf).getEntry('word/document.xml').getData().toString('utf8');
  const h1s = [...docXml.matchAll(/<w:p>(?:(?!<\/w:p>)[\s\S])*?<w:pStyle w:val="Heading1"\/>[\s\S]*?<\/w:p>/g)]
    .map((m) => [...m[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => t[1]).join(''))
    .filter((s) => !s.startsWith('Chapter '));
  assert.deepEqual(h1s, [
    'Part I: Autumn', 'Part 2: Winter', 'PART THREE', 'Part 4', 'Part 5: Partings',
    'Part I Autumn', 'Part 5 (Winter)', 'Part Thirteen: Late', 'Part 7\u2026 Later', 'Part 10: Part of Me',
  ]);
  const md = (await exportManuscriptMarkdown(dir, novel.id, { layout: 'single' })).content;
  const mdParts = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]).filter((s) => !s.startsWith('Name '));
  assert.deepEqual(mdParts, [
    'Part I: Autumn', 'Part 2: Winter', 'PART THREE', 'Part 4', 'Part 5: Partings',
    'Part I Autumn', 'Part 5 (Winter)', 'Part Thirteen: Late', 'Part 7... Later', 'Part 10: Part of Me',
  ]);
});
await closePdfWorkers();
await fs.rm(dir, { recursive: true, force: true });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
