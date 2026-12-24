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
  await source('memory', { type: 'article-journal', title: 'Drawing from Memory', author: [{ family: 'Ames', given: 'Ada' }], 'container-title': 'Journal of Reading', volume: '19', page: '4-6', DOI: '10.1016/S0022-5371(80)90628-3', issued: { 'date-parts': [[1980]] } });
  await saveManuscriptChapter(dir, ms.id, 2, { title: 'Two', text: ['A.[^f] B.[^g] C.[^h] D.[^i] E.[^j]', '', '| first line', `|${' '.repeat(71)}said far to the right`, `|${' '.repeat(36)}halfway`, '', '1. One', '   - inner', '2. Two', '', 'Then.', '', '- only', '', '[^f]: The eye halts [@memory], and halts again.', '[^g]: [@walden, 1] [@walden, 2].', '[^h]: That is what the mind is made of [@walden, 3].', '[^i]: *[@walden, 6]*', '[^j]: Two of them:', '', '    - [@walden, 4]', '    - [@walden, 5]', ''].join('\n') });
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
  await check('an address in a note keeps its brackets, and what stands by itself in italics, in a list or after another gets none', () => {
    for (const [kind, x] of [['EPUB', entry(/ch002\.xhtml$/)], ['Word', part('footnotes.xml')], ['PDF', html]]) {
      const t = plain(x); assert.ok(t.includes('[1980]') && t.includes('10.1016/S0022-5371(80)90628-3)') && !t.includes('[80]'), kind + ': ' + t.slice(t.indexOf('The eye halts (Ada'), t.indexOf('The eye halts (Ada') + 200));
      assert.ok(/, 1\. Ibid\., 2\./.test(t), kind + ', side by side'); assert.ok(t.includes('made of (ibid., 3).'), kind + ', after a sentence'); assert.ok(!/\(ibid\., [456]\)/i.test(t), kind + ', by itself');
    }
  });
  await check('citations side by side after words of yours share one pair of brackets, and one that your words lead to has none', async () => {
    await source('tides', { type: 'article-journal', title: 'On Tides', author: [{ family: 'Ames', given: 'Bo' }], 'container-title': 'Sea', volume: '9', issued: { 'date-parts': [[1990]] } });
    const lines = [
      ['Before [@walden, 9], and [@tides].', null],
      ['He says so [@walden, 1] [@walden, 2].', 'He says so (Thoreau, Walden, 1; ibid., 2).'],
      ['They say so [@tides, 1]; [@walden, 2]\n    [@tides].', 'They say so (Ames, “On Tides,” 1; Thoreau, Walden, 2; Ames, “On Tides”).'],
      ['We say so [@walden, 1], [@walden, 2] and [@tides].', 'We say so (Thoreau, Walden, 1), (ibid., 2) and (Ames, “On Tides”).'],
      ['It says so [@nobody, 1] [@walden, 2].', 'It says so [@nobody, 1] (Thoreau, Walden, 2).'],
      ['Write to [me@host] [@walden, 5].', 'Write to [me@host] (ibid., 5).'],
      ['Yes, according to [@walden, 4], he does.', 'Yes, according to ibid., 4, he does.'],
      ['See the discussion of [@walden, 5].', 'See the discussion of ibid., 5.'],
      ['Compare what I said about [@walden, 6].', 'Compare what I said about ibid., 6.'],
      ['Such is the stuff it is made of [@walden, 7].', 'Such is the stuff it is made of (ibid., 7).'],
      ['A sea of words [@tides].', 'A sea of words (Ames, “On Tides”).'],
      ['See [@walden, 8].', 'See Thoreau, Walden, 8.'],
      ['See also [@tides].', 'See also Ames, “On Tides.”'],
      ['See [@walden, 10]. As [@tides], once, has it.', 'See Thoreau, Walden, 10. As Ames, “On Tides,” once, has it.'],
      ['By itself. [@walden, 11] [@walden, 12]', 'By itself. Thoreau, Walden, 11. Ibid., 12.']
    ];
    const { manuscript: own } = await createManuscript(dir, { title: 'Notes', kind: 'essay' });
    await saveManuscriptChapter(dir, own.id, 1, { title: 'One', text: lines.map((_, i) => `Word.[^${i}]`).join(' ') + '\n\n' + lines.map(([l], i) => `[^${i}]: ${l}`).join('\n') + '\n' });
    const made = await buildBook(dir, own.id), notes = new AdmZip((await exportManuscriptDocx(dir, own.id)).buffer).getEntry('word/footnotes.xml').getData().toString('utf8');
    const pages = new AdmZip((await exportManuscriptEpub(dir, own.id)).buffer).getEntries().find((x) => /ch001\.xhtml$/.test(x.entryName)).getData().toString('utf8');
    for (const [kind, x] of [['EPUB', pages], ['Word', notes], ['PDF', typeof made === 'string' ? made : made.html]]) {
      const t = plain(x.replace(/<\/(?:li|p|w:p|w:footnote)>/g, '¶'));
      for (const [line, printed] of lines) if (printed) assert.match(t, new RegExp(printed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[¶↩]'), `${kind}, ${line}: ${t.slice(t.indexOf(printed.slice(0, 9)), t.indexOf(printed.slice(0, 9)) + 120)}`);
    }
  });
  await check('a line far to the right stays on the page, and the others keep their place beside it', () => {
    assert.match(html, /margin-inline-start:12em">\s*said far/); assert.match(html, /margin-inline-start:6em">\s*halfway/); assert.match(entry(/ch002\.xhtml$/), /margin-left: 12em">\s*said far/);
  });
  await check('the last word of a paragraph in print is whole, whatever stands behind it, and the others may be broken', async () => {
    const { manuscript: own } = await createManuscript(dir, { title: 'Whole', kind: 'essay' }), word = 'forgetfulness', line = `The ${word} of every ${word} is a ${word}`;
    await saveManuscriptChapter(dir, own.id, 1, { title: 'One', text: [`${line}.`, `${line}[^1].`, `${line.replace(/\w+$/, '*$&*')}.`, `${line} [@walden, 3].`, `> ${line}.`, `- ${line}.`, `[^1]: ${line}.`].join('\n\n') });
    const made = await buildBook(dir, own.id, { smallCapsLeadIn: false }), all = [...(made.html || made).matchAll(/<p class="flow-block body-para[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1].replace(/<sup[\s\S]*?<\/sup>|<[^>]+>|&#8288;/g, '')).filter((x) => x.includes('every'));
    assert.ok(all.length >= 6, all.length + ' paragraphs'); for (const x of all) { assert.ok(x.trimEnd().endsWith(word + '.') || x.trimEnd().endsWith(word), 'whole: ' + x.replaceAll('\u00AD', '|')); assert.equal(x.split('\u00AD').length > 3, true, 'and broken before: ' + x.replaceAll('\u00AD', '|')); }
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
    const items = part('document.xml').match(/<w:p>(?:(?!<\/w:p>)[\s\S])*ListParagraph(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g).map((p) => [plain(p), /w:before="160"/.test(p), /w:after="160"/.test(p)]);
    assert.deepEqual(items, [['First', true, false], ['Second', false, true], ['One', true, false], ['inner', false, false], ['Two', false, true], ['only', true, true]]);
  });
  await check('in Markdown the headings of a chapter stand below it, and code stays as it is', async () => {
    const md = (await exportManuscriptMarkdown(dir, ms.id)).content; assert.deepEqual(md.match(/^#+ .*$/gm), ['# The Slow Reader', '## One', '### Inside', '## not a heading', '#### Deeper', '## Two', '## Bibliography']);
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
