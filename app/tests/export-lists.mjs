#!/usr/bin/env node
// Lists inside lists leave as they stand in the Studio, in Word, EPUB and print, and come back from Word the same.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { parseMarkdown, inlinesToPlainText } from '../server/export/markdown-ast.mjs';
import { buildBook } from '../server/export/pdf.mjs';
import { word } from './helpers/word-draft.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 900)}`); } };
const tree = (blocks) => blocks.map((b) => (b.type === 'list' ? [b.ordered ? b.start : '-', ...b.items.map(tree)] : b.type === 'codeBlock' ? { code: b.text } : b.inlines ? inlinesToPlainText(b.inlines) : b.type));
const read = (...lines) => tree(parseMarkdown(lines.join('\n')).blocks);
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-lists-'));
const LIST = ['1. One', '2. Two', '   1. Two a', '      - deep', '   2. Two b', '3. Three', '   1. Three a', '', 'Words.', '', '- first', '  - inner', '- last', '', 'Then.[^1]', '', '5. five', '6. six', '', '[^1]: Of these:', '', '    - whole', '      - half'].join('\n');

try {
  await ensureArchiveLayout(root);
  const { manuscript: ms } = await createManuscript(root, { title: 'Lists', kind: 'essay' });
  await saveManuscriptChapter(root, ms.id, 1, { title: 'One', text: LIST });
  const file = (await exportManuscriptDocx(root, ms.id)).buffer, docx = new AdmZip(file), part = (n) => docx.getEntry('word/' + n).getData().toString('utf8');

  await check('an item further in belongs to the item above it, and the numbers outside go on', () => {
    assert.deepEqual(read('1. One', '2. Two', '   1. a', '   2. b', '3. Three'), [[1, ['One'], ['Two', [1, ['a'], ['b']]], ['Three']]]);
    assert.deepEqual(read('- a', '\t- b', '\t\t- c', '- d'), [['-', ['a', ['-', ['b', ['-', ['c']]]]], ['d']]]);
    assert.deepEqual(read('- a', '  4. four', '  5. five'), [['-', ['a', [4, ['four'], ['five']]]]]);
    assert.deepEqual(read('- a', '', '    - b', '', 'After.'), [['-', ['a', ['-', ['b']]]], 'After.']);
  });
  await check('what was one list stays one, and no words are lost or moved', () => {
    assert.deepEqual(read(' 9. nine', '10. ten'), [[9, ['nine'], ['ten']]]);
    assert.deepEqual(read('- a', '  goes on', '  - b', '  goes on too', 'Words.'), [['-', ['a goes on', ['-', ['b goes on too']]]], 'Words.']);
    assert.deepEqual(read('- a', '* * *', 'Words.'), [['-', ['a']], 'sceneBreak', 'Words.']);
    assert.deepEqual(read('- a', '  ```', '  - code', '  ```', '- b'), [['-', ['a', { code: '- code' }], ['b']]]);
    assert.deepEqual(read('- a', '1. b'), [['-', ['a']], [1, ['b']]]);
    assert.deepEqual(read('- a', '', '  Words set in.'), [['-', ['a']], 'Words set in.']);
  });
  await check('Word has each item at its depth, and every list with numbers of its own', () => {
    const items = [...part('document.xml').matchAll(/<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"\/>[\s\S]*?<w:t[^>]*>([^<]*)/g)].map((m) => [m[3], +m[1], m[2]]), of = (t) => items.find((x) => x[0] === t);
    assert.deepEqual(items.map((x) => [x[0], x[1]]), [['One', 0], ['Two', 0], ['Two a', 1], ['deep', 2], ['Two b', 1], ['Three', 0], ['Three a', 1], ['first', 0], ['inner', 1], ['last', 0], ['five', 0], ['six', 0]]);
    assert.equal(of('Two')[2], of('Three')[2]); assert.equal(of('Two a')[2], of('Two b')[2]); assert.notEqual(of('Two a')[2], of('Three a')[2]);
    const num = new RegExp(`<w:num w:numId="${of('Three a')[2]}">.*?<w:lvlOverride w:ilvl="1"><w:startOverride w:val="1"/>`); assert.match(part('numbering.xml'), num);
    const left = [...part('footnotes.xml').matchAll(/w:left="(\d+)"/g)].map((m) => +m[1]); assert.ok(left[1] > left[0], 'and in a note: ' + left);
  });
  await check('EPUB and print hold the inner list inside its item', async () => {
    const page = new AdmZip((await exportManuscriptEpub(root, ms.id)).buffer).getEntries().find((x) => /ch001\.xhtml$/.test(x.entryName)).getData().toString('utf8'), made = await buildBook(root, ms.id);
    for (const [kind, x] of [['EPUB', page], ['PDF', made.html]]) assert.match(x.replace(/<(\/?\w+)[^>]*>/g, '<$1>').replace(/<\/?(?:p|span)>|&#8288;|\s+/g, ''), /<li>Two<ol><li>Twoa<ul><li>deep<\/li><\/ul><\/li><li>Twob<\/li><\/ol><\/li><li>Three/, kind);
  });
  await check('from Word they come back as they went, with their numbers', async () => {
    const [ch] = (await parseDraftBuffer(file, 'lists.docx')).chapters;
    assert.equal(ch.text.split('\n\n[^1]:')[0], LIST.split('\n\n[^1]:')[0]);
  });
  await check('a list inside each item of a Word file begins again, and a list after another stands apart', async () => {
    const item = (t, id, l = 0) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
    const lvl = (l) => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl>`;
    const numbers = `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="1">${lvl(0)}${lvl(1)}</w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="8"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num><w:num w:numId="9"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
    const made = word([item('a', 7), item('b', 7, 1), item('c', 7, 1), item('d', 7), item('e', 7, 1), item('f', 8)].join(''), {}, { 'word/numbering.xml': numbers });
    assert.equal((await parseDraftBuffer(made, 'theirs.docx')).chapters[0].text, '1. a\n   1. b\n   2. c\n2. d\n   1. e\n\n1. f');
    // LibreOffice writes one list so: the first item with a numbering that begins, the others with one that goes on.
    const saved = word([item('One', 8), item('Two', 9), '<w:p><w:r><w:t>Words between.</w:t></w:r></w:p>', item('Three', 9)].join(''), {}, { 'word/numbering.xml': numbers });
    assert.equal((await parseDraftBuffer(saved, 'saved.docx')).chapters[0].text, '1. One\n2. Two\n\nWords between.\n\n3. Three');
  });
  await check('a list in a quotation stays in it, a broken line in its item, and long numbers have room', async () => {
    const text = `> He wrote:\n\n> 1. One  \n>    goes on\n>    - inner\n> 2. Two\n\nAfter.\n\n${Array.from({ length: 11 }, (_, i) => `${i + 1}. Item`).join('\n')}`;
    const { manuscript: own } = await createManuscript(root, { title: 'Quoted', kind: 'novel' }); await saveManuscriptChapter(root, own.id, 1, { title: 'One', text });
    const made = (await exportManuscriptDocx(root, own.id)).buffer, xml = new AdmZip(made).getEntry('word/document.xml').getData().toString('utf8');
    assert.equal(xml.match(/"QuoteList"/g).length, 3); assert.equal(xml.match(/w:left="720" w:hanging="480"/g).length, 11);
    assert.equal((await parseDraftBuffer(made, 'quoted.docx')).chapters[0].text, text);
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
