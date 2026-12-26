#!/usr/bin/env node
// A short essay in print is an essay: its title and author at the head, its parts one after the other, its notes numbered through.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import AdmZip from 'adm-zip';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { previewExport } from '../server/export/preview.mjs';
import { buildBook, exportManuscriptPdf } from '../server/export/pdf.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 600)}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-essay-')), dir = path.join(root, 'archive');
const plain = (x) => String(x).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#8288;|\u00AD/g, '').replace(/\s+/g, ' ');

try {
  await ensureArchiveLayout(dir);
  await atomicWriteJson(safeResolve(dir, 'scholar', 'sources', 'walden.json'), { id: 'walden', 'citation-key': 'walden', type: 'book', title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], issued: { 'date-parts': [[1854]] } });
  const write = async (kind, chapters, more = {}) => { const { manuscript: m } = await createManuscript(dir, { title: 'The Slow Reader', kind, ...more }); for (const [i, [title, text]] of chapters.entries()) await saveManuscriptChapter(dir, m.id, i + 1, { title, text }); return m.id; };
  const parts = [['One', 'First.[^a] Then [@walden, 1].\n\n[^a]: Mine.'], ['Two', 'Second.[^a]\n\n[^a]: Mine too.'], ['Three', 'Third [@walden, 2].']];
  const id = await write('essay', parts), html = (await buildBook(dir, id, { author: 'O. Reader' })).html, words = plain(html);

  await check('title and author open it, and nothing is put before them', () => {
    assert.ok(!/data-kind="(half-title|title-page|colophon|bibliography)"/.test(html)); assert.equal(html.match(/data-kind="chapter"/g).length, 1);
    assert.match(html, /essay-opener"><h1[^>]*>The Slow Reader<\/h1><p class="es-author"[^>]*>O\. Reader</);
    assert.deepEqual([...html.matchAll(/section-title"[^>]*>([^<]+)</g)].map((m) => m[1]), ['One', 'Two', 'Three', 'Bibliography']);
  });
  await check('its notes are numbered through, each with its own words', () => {
    assert.deepEqual([...html.matchAll(/<sup class="fn-ref" data-fn-id="([^"]+)">(\d+)</g)].map((m) => m[1] + ' ' + m[2]), ['fn-1 1', 'fn-2 2', 'fn-3 3', 'fn-4 4']);
    assert.match(words, /1\. Mine\. 2\. Henry David Thoreau, Walden \(1854\), 1\. 3\. Mine too\. 4\. Thoreau, Walden, 2\.|1\. ?Mine\.[\s\S]*3\. ?Mine too\./);
  });
  await check('it takes one page, and says where its parts begin when it takes more', async () => {
    const one = await exportManuscriptPdf(dir, id); assert.equal(one.pageCount, 1);
    const long = await write('essay', parts.map(([t, x]) => [t, 'word '.repeat(700) + '\n\n' + x])), more = await exportManuscriptPdf(dir, long);
    assert.equal(more.overflowSheets, 0); assert.ok(more.pageCount >= 5 && more.pageCount <= 9, more.pageCount + ' pages'); assert.deepEqual(more.chapterStarts.map((s) => s.title).slice(0, 3), ['The Slow Reader', 'Two', 'Three']); assert.ok(more.chapterStarts.every((s, i, all) => !i || s.physicalPage > all[i - 1].physicalPage));
  });
  await check('the pages of its Word file name the part they show', async () => { assert.equal((await previewExport(dir, id, 'docx')).html.match(/section-title/g).length, 4 + 1); });
  await check('a paper to hand in: your name, the title as you wrote it, double, the page at the top right, and what the style asks for', async () => {
    const paper = await write('essay', [['', 'It was so [@walden, 1].\n\n> A long one, set apart from the rest.']], { byline: 'Olive Reader' }), made = async (citationStyle, author = 'Olive Reader') => { const r = await exportManuscriptDocx(dir, paper, { preset: 'paper', citationStyle, author }), zip = new AdmZip(r.buffer), read = (n) => zip.readAsText('word/' + n), style = (id) => read('styles.xml').split('w:styleId="' + id + '"')[1].split('</w:style>')[0]; return { font: r.font, doc: read('document.xml'), head: plain(read('header1.xml')).trim(), style }; };
    const mla = await made('mla'), chicago = await made('chicago-note-bibliography'), line = (x, id) => /w:line="(\d+)"/.exec(x.style(id))[1];
    assert.equal(mla.font, 'Times New Roman'); assert.deepEqual([...mla.doc.matchAll(/<w:p>.*?<\/w:p>/gs)].slice(0, 2).map((m) => plain(m[0]).trim()), ['Olive Reader', 'The Slow Reader']); assert.ok(!/<w:caps\/>/.test(mla.style('Title')) && !/THE END|w:titlePg/.test(mla.doc)); assert.match(mla.doc, /w:right="1440"/);
    assert.equal(mla.head, 'Reader PAGE 1'); assert.equal(chicago.head, 'PAGE 1'); assert.match(plain(mla.doc), /\(Thoreau 1\)[\s\S]*Works Cited/); assert.match(plain(chicago.doc), /Bibliography/);
    assert.deepEqual(['Normal', 'Quote', 'Bibliography'].map((id) => line(mla, id)), ['480', '480', '480']); assert.deepEqual(['Normal', 'Quote', 'Bibliography'].map((id) => line(chicago, id)), ['480', '240', '240']);
    assert.match(plain((await made('apa')).doc), /References/);
  });
  await check('a novel, an essay as long as a book, and one asked for so, are books', async () => {
    const book = (h) => /data-kind="title-page"/.test(h) && h.match(/data-kind="chapter"/g).length === 3;
    assert.ok(book((await buildBook(dir, await write('novel', parts))).html), 'novel');
    assert.ok(book((await buildBook(dir, await write('essay', parts.map(([t, x]) => [t, 'word '.repeat(7000) + x])))).html), 'long');
    assert.ok(book((await buildBook(dir, id, { rectoChapters: true })).html), 'asked for');
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
