#!/usr/bin/env node
// What a finished essay looks like when it leaves: poems, quotations, your own notes with citations in them, headings, works.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { buildBook } from '../server/export/pdf.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ')}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-as-printed-')), dir = path.join(root, 'archive');
const plain = (x) => String(x).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#8288;|\u00AD/g, '').replace(/\s+/g, ' ');

try {
  await ensureArchiveLayout(dir);
  const source = (id, more) => atomicWriteJson(safeResolve(dir, 'scholar', 'sources', id + '.json'), { id, 'citation-key': id, type: 'book', ...more });
  await source('walden', { title: 'Walden', author: [{ family: 'Thoreau', given: 'Henry David' }], publisher: 'Ticknor and Fields', 'publisher-place': 'Boston', issued: { 'date-parts': [[1854]] } });
  await source('essays', { title: 'Essays', author: [{ family: 'Bacon', given: 'Francis' }], publisher: 'Haviland', 'publisher-place': 'London', issued: { 'date-parts': [[1625]] } });
  const { manuscript: ms } = await createManuscript(dir, { title: 'The Slow Reader', kind: 'essay' });
  await saveManuscriptChapter(dir, ms.id, 1, { title: 'One', text: [
    'It is older than print.[^a] And so on.[^b] Then.[^c] And.[^d] Last.[^e]', '', '> Books must be read.', '', '| There is no frigate', '|   To take us', '', '## Inside', '', 'Words.', '', '```', '## not a heading', '```', '', '### Deeper', '', '1. First', '2. Second', '',
    '[^a]: The eye halts [@walden, 109]. It goes back.', '[^b]: See [@walden, 110], where he says so; cf. [@walden, 111].', '[^c]: [@walden, 112].', '[^d]: He agrees. [@walden, 113]', '[^e]: Weigh and', '    consider [@essays, 292].', ''].join('\n') });
  const epub = new AdmZip((await exportManuscriptEpub(dir, ms.id)).buffer), entry = (re) => epub.getEntries().filter((x) => re.test(x.entryName)).map((x) => x.getData().toString('utf8')).join('\n');
  const docx = new AdmZip((await exportManuscriptDocx(dir, ms.id)).buffer), part = (n) => docx.getEntry('word/' + n).getData().toString('utf8');
  const book = await buildBook(dir, ms.id), html = typeof book === 'string' ? book : book.html, chapter = entry(/ch001\.xhtml$/), css = entry(/\.css$/);

  await check('a citation in a sentence of your own note stands in brackets, and by itself it does not', () => {
    for (const [kind, x] of [['EPUB', chapter], ['Word', part('footnotes.xml')], ['PDF', html]]) {
      const t = plain(x);
      assert.ok(t.includes('The eye halts (Henry David Thoreau, Walden [Boston: Ticknor and Fields, 1854], 109). It goes back.'), kind + ', an aside: ' + t.slice(t.indexOf('The eye'), t.indexOf('The eye') + 160));
      assert.ok(t.includes('See ibid., 110, where he says so; cf. ibid., 111.'), kind + ', part of what you say');
      assert.ok(/Ibid\., 112\./.test(t) && t.includes('He agrees. Ibid., 113.'), kind + ', by itself');
      assert.ok(t.includes('consider (Francis Bacon, Essays [London: Haviland, 1625], 292).'), kind + ', over two lines');
    }
  });
  await check('the lines of a poem stand where you put them', () => {
    assert.match(chapter, /<p style="margin-left: 1em">\s*To take us<\/p>/);
    assert.match(html, /<p class="verse-line" style="margin-inline-start:1em">\s*To take us<\/p>/);
    assert.match(plain(part('document.xml').replace(/<w:br\/>/g, '|').replace(/<w:t[^>]*> {2}/g, '__')), /frigate\|__To take us/);
  });
  await check('a quotation is set in, with no line beside it', () => {
    assert.ok(!/blockquote[^{}]*\{[^}]*border-(?:left|right|inline-start): *[\d.]/.test(css + html), 'EPUB or PDF');
    assert.ok(!/w:styleId="Quote"(?:(?!<\/w:style>)[\s\S])*w:pBdr/.test(part('styles.xml')), 'Word');
  });
  await check('in an EPUB the numbers of notes and the contents have the colour of the words, and every work hangs', () => {
    for (const x of ['a.noteref', 'a.fn-back', 'nav#toc a']) assert.match(css, new RegExp(x.replace('.', '\\.') + ' \\{\\s*color: inherit;\\s*text-decoration: none;'), x);
    assert.match(css, /header\.chapter-head \+ p\.bib-entry,\s*p\.bib-entry \{\s*text-indent: -1\.5em;/);
  });
  await check('in Word a heading inside a chapter is not heavier than the chapter, and a list has air around it', () => {
    assert.ok(!/w:styleId="Heading2"(?:(?!<\/w:style>)[\s\S])*<w:b\/>/.test(part('styles.xml')), 'bold');
    const items = part('document.xml').match(/<w:p>(?:(?!<\/w:p>)[\s\S])*ListParagraph(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g); assert.equal(items.length, 2); assert.match(items[0], /w:before="160"/); assert.match(items[1], /w:after="160"/);
  });
  await check('in Markdown the headings of a chapter stand below it, and code stays as it is', async () => {
    const md = (await exportManuscriptMarkdown(dir, ms.id)).content; assert.deepEqual(md.match(/^#+ .*$/gm), ['# The Slow Reader', '## One', '### Inside', '## not a heading', '#### Deeper', '## Bibliography']);
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
