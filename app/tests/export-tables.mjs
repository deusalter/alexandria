#!/usr/bin/env node
// A table leaves as a table, in Word, EPUB and print, and comes back from Word and Markdown with every cell.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { exportManuscriptPdf } from '../server/export/pdf.mjs';
import { previewExport } from '../server/export/preview.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseMarkdown } from '../server/export/markdown-ast.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 600)}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-tables-')), dir = path.join(root, 'archive');
const plain = (x) => String(x).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const kinds = (md) => parseMarkdown(md).blocks.map((b) => b.type);
const TABLE = ['| Writer | Year | On *reading* |', '| :--- | ---: | :---: |', '| Thoreau | 1854 | a \\| b |', '| Bacon[^n] |  | **weigh** & consider |'];

try {
  await ensureArchiveLayout(dir);
  const write = async (title, text) => { const { manuscript } = await createManuscript(dir, { title, kind: 'essay' }); await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'One', text }); return manuscript.id; };
  const id = await write('Of Tables', ['Before.', '', ...TABLE, '', 'After.', '', '| A poem has', '|   lines', '', '[^n]: Francis.', ''].join('\n'));
  const docx = (await exportManuscriptDocx(dir, id)).buffer, word = new AdmZip(docx).getEntry('word/document.xml').getData().toString('utf8');

  await check('a table is told from a poem, a scene break and words with a bar', () => {
    assert.deepEqual(kinds(TABLE.join('\n')), ['table']);
    assert.deepEqual(kinds('Writer | Year\n--- | ---\nBacon | 1625'), ['table'], 'without bars at the ends');
    assert.deepEqual(kinds('Words before\n| a | b |\n|---|---|\n| c | d |\n\nafter'), ['paragraph', 'table', 'paragraph']);
    assert.deepEqual(kinds('| A line\n| ---\n| another'), ['verse'], 'a line of dashes in a poem');
    assert.deepEqual(kinds('| A line | with a bar\n| another'), ['verse']);
    assert.deepEqual(kinds('this | that\n\n---\n\nmore'), ['paragraph', 'sceneBreak', 'paragraph']);
    assert.deepEqual(kinds('one | two\n---\nmore').includes('table'), false);
    assert.equal(parseMarkdown('| a | b |\n|---|---|\n| `x | y` | [[this|one]] |').blocks[0].rows[0].length, 2, 'a bar in code or a link');
    for (const tick of ['`', '\\`']) assert.equal(parseMarkdown(`| a | b |\n|---|---|\n| the ${tick} key | the ${tick} mark |`).blocks[0].rows[0].length, 2, 'a backtick in two cells');
    const [t] = parseMarkdown('| a | b |\n|---|---|\n| c | d | e |').blocks; assert.equal(plain(JSON.stringify(t.rows)).includes('"e"'), true, 'a cell too many is kept');
  });
  await check('Word has a table with its head, its sides and its notes', () => {
    assert.equal(word.match(/<w:tbl>/g).length, 1); assert.equal(word.match(/<w:tc>/g).length, 9); assert.equal(word.match(/<w:tblHeader\/>/g).length, 1);
    const cells = word.match(/<w:tc>[\s\S]*?<\/w:tc>/g); assert.deepEqual(cells.map(plain), ['Writer', 'Year', 'On reading', 'Thoreau', '1854', 'a | b', 'Bacon', '', 'weigh & consider']);
    assert.match(cells[4], /<w:jc w:val="right"\/>/); assert.match(cells[5], /<w:jc w:val="center"\/>/); assert.match(cells[6], /<w:footnoteReference /);
    assert.match(word, /<\/w:tbl>\s*<w:p>/); assert.ok(!plain(word).includes('---'));
  });
  await check('a word in a column of a Word file has room also in a wider face than the one asked for', async () => {
    const { buffer } = await exportManuscriptDocx(dir, await write('Marks', '| Condition | Marks |\n|---|--:|\n| Returning | 203 |\n')), xml = new AdmZip(buffer).readAsText('word/document.xml');
    const [first] = [...xml.matchAll(/<w:gridCol w:w="(\d+)"/g)].map((m) => Number(m[1])), inDejaVuSerif = 1024 + 220; // "Returning" at ten points, and the sides of its cell
    assert.ok(first >= inDejaVuSerif, `${first} of ${inDejaVuSerif}`);
    // A table that nearly fills the page has what room there is, and one with sentences in it keeps the word beside them whole; neither is wider than the page.
    const long = 'He kept the lamp and wrote of it for years, and nobody read a word. ';
    for (const text of [`| Condition | ${Array(3).fill('A longer heading here').join(' | ')} | Returning |\n|---|---|---|---|---|\n| a | b | c | d | e |\n`, `| Condition | Said |\n|---|---|\n| Returning | ${long.repeat(4)}|\n`]) {
      const widths = [...new AdmZip((await exportManuscriptDocx(dir, await write('Wide', text))).buffer).readAsText('word/document.xml').matchAll(/<w:gridCol w:w="(\d+)"/g)].map((m) => Number(m[1]));
      assert.ok(widths[0] >= 1200 && widths.reduce((a, b) => a + b, 0) <= 8645, widths.join(' '));
    }
  });
  await check('EPUB has a table, and the poem after it is still a poem', async () => {
    const zip = new AdmZip((await exportManuscriptEpub(dir, id)).buffer), x = zip.getEntries().find((e) => /ch001\.xhtml$/.test(e.entryName)).getData().toString('utf8');
    assert.equal(x.match(/<th scope="col"/g).length, 3); assert.equal(x.match(/<td/g).length, 6); assert.match(x, /<td class="right"[^>]*><p>1854<\/p>/); assert.match(x, /<div class="verse"/); assert.match(x, /Bacon<sup/);
  });
  await check('what is shown before saving has the table too', async () => {
    for (const format of ['docx', 'epub', 'pdf']) {
      const { html } = await previewExport(dir, id, format), t = /<table[\s\S]*?<\/table>/.exec(html.replace(/\u00AD/g, ''))?.[0] || ''; assert.deepEqual([...t.matchAll(/<t[hd][ >][\s\S]*?<\/t[hd]>/g)].map((m) => plain(m[0]).replace(/&#\d+;|\u200B/g, '')), ['Writer', 'Year', 'On reading', 'Thoreau', '1854', 'a | b', 'Bacon1', '', 'weigh & consider'], format);
    }
  });
  await check('from Word and from Markdown it comes back with every cell in its place', async () => {
    const want = ['| Writer | Year | On *reading* |', '| --- | ---: | :---: |', '| Thoreau | 1854 | a \\| b |', '| Bacon[^1] |  | **weigh** & consider |'].join('\n');
    const back = (await parseDraftBuffer(docx, 'a.docx')).chapters[0].text;
    assert.ok(back.includes(want), 'Word: ' + back);
    const md = Buffer.from((await exportManuscriptMarkdown(dir, id)).content), same = (await parseDraftBuffer(md, 'a.md')).chapters[0].text; assert.ok(same.includes(TABLE.slice(0, 3).join('\n')), 'Markdown: ' + same);
  });
  await check('a table in a note comes back from Word, and one that Word has wrapped or begun a column later', async () => {
    const { buffer } = await exportManuscriptDocx(dir, await write('Noted', 'Body[^1] text.\n\n[^1]: See the dates.\n\n    | Writer | Year |\n    |---|---|\n    | Bacon | 1625 |\n\n    After the table.\n')), back = (await parseDraftBuffer(buffer, 'n.docx')).chapters[0].text;
    assert.ok(back.includes('[^1]: See the dates.\n\n    | Writer | Year |\n    | --- | --- |\n    | Bacon | 1625 |\n\n    After the table.'), back); assert.deepEqual([...parseMarkdown(back).footnotes.values()][0].map((b) => b.type), ['paragraph', 'table', 'paragraph']);
    const zip = new AdmZip(docx), xml = word.replace(/<w:tc>(?:(?!<\/w:tc>)[\s\S])*>Thoreau<[\s\S]*?<\/w:tc>/, (c) => `<w:sdt><w:sdtContent>${c}</w:sdtContent></w:sdt>`).replace(/(<w:trPr>)((?:(?!<w:tr>)[\s\S])*?<\/w:trPr>)<w:tc>((?:(?!<\/w:tc>)[\s\S])*>Bacon<)/, '$1<w:gridBefore w:val="1"/>$2<w:tc>$3'); assert.ok(xml.includes('<w:sdt>') && xml.includes('gridBefore')); zip.updateFile('word/document.xml', Buffer.from(xml));
    const wrapped = (await parseDraftBuffer(zip.toBuffer(), 'w.docx')).chapters[0].text; assert.match(wrapped, /\| Thoreau \| 1854 \|/); assert.match(wrapped, /\|  \| Bacon/);
  });
  await check('in print no word is lost from long cells side by side, or under a very long head', async () => {
    const cell = (k, n) => Array.from({ length: n }, (_, i) => k + i).join(' '), lines = [];
    for (const [i, n] of [200, 300, 400, 600, 1500].entries()) lines.push('| Left | Right |', '|---|---|', `| ${cell('a' + i + 'x', n)} | ${cell('b' + i + 'x', n)} |`, '', 'Between.', '');
    lines.push(`| ${cell('h', 900)} | Said |`, '|---|---|', ...Array.from({ length: 40 }, (_, i) => `| r${i} | s${i} |`), '');
    const res = await exportManuscriptPdf(dir, await write('Side By Side', lines.join('\n'))), words = 2 * 3000 + 5 * 3 + 901 + 80; assert.equal(res.overflowSheets, 0, 'words below the page'); assert.ok(res.placedWords >= words, `placed ${res.placedWords} of ${words}`);
    if (process.env.TABLES_OUT) await fs.writeFile(path.join(process.env.TABLES_OUT, 'side.pdf'), res.buffer);
  });
  await check('in print a wide table stays inside the page, down to its last figure', async () => {
    const line = (cells) => `| ${cells.join(' | ')} |`, table = (head, ...rows) => [line(head), line(head.map(() => '---')), ...rows.map(line), ''];
    const months = 'January February March April May June July August September October November December'.split(' '), year = months.map((_, i) => String(1234 + i));
    const words = [['Author', 'Birthplace', 'Occupation', 'Publications', 'Correspondents', 'Residence', 'Education', 'Reputation'], ['Montaigne', 'Aquitaine', 'Magistrate', 'Essays', 'La Boétie', 'Perigord', 'Guyenne', 'Considerable']];
    const address = 'https://example.org/' + 'letters/'.repeat(14) + 'last', quoted = table(['In', ...months.map((m) => m + 's')], ['1900', ...year.map((y) => '5' + y)]).map((l) => (l ? '> ' + l : l));
    const many = Array.from({ length: 30 }, (_, i) => String(7001 + i));
    const res = await exportManuscriptPdf(dir, await write('Wide Tables', ['Before.[^1]', '', ...table(['Year', ...months.map((m) => m.slice(0, 3))], ['1850', ...year]), ...table(['Year', ...months], ['1851', ...year]), ...table(...words), ...table(['Year', ...months], ['1853', ...year.map((y) => `${y},300`)]), ...table(['Said', 'Where'], ['Bacon', address]), ...quoted, ...table(many, many), 'After.', '', '[^1]: In a note.', '', ...table(['Year', ...months], ['1852', ...year.map((y) => '6' + y)]).map((l) => (l ? '    ' + l : l)), ''].join('\n')));
    if (process.env.TABLES_OUT) await fs.writeFile(path.join(process.env.TABLES_OUT, 'wide.pdf'), res.buffer);
    assert.equal(res.overflowSheets, 0, 'beside the page');
    // What is printed inside the page, as the file has it.
    const pdf = await getDocument({ data: new Uint8Array(res.buffer), verbosity: 0 }).promise, whole = new Set(); let seen = '';
    for (let n = 1; n <= pdf.numPages; n++) { const page = await pdf.getPage(n), [, , w] = page.view; for (const i of (await page.getTextContent()).items) { if (i.str.trim()) assert.ok(i.transform[4] >= 0 && i.transform[4] + i.width <= w - 20, `"${i.str}" is at the edge of page ${n}`); seen += i.str; whole.add(i.str.trim()); } }
    seen = seen.replace(/[\s\u00AD-]/g, '');
    for (const y of year) assert.ok(seen.split(y).length > 5 && seen.includes(`${y},300`), y); assert.ok(year.every((y) => whole.has(`${y},300`)), 'a figure in two lines'); for (const x of [...many, 'Dec', '51245', '61245', 'last']) assert.ok(seen.includes(x), x);
    for (const m of [...months, ...words[0], 'taigne', 'Consider', 'Perigord']) assert.ok(seen.includes(m), m);
  });
  await check('in print a long table goes on over pages under the same head, and no word is lost', async () => {
    const rows = Array.from({ length: 90 }, (_, i) => `| name${i} | ${1500 + i} | what they said of it, number ${i} |`), long = 'word '.repeat(1500).trim();
    const res = await exportManuscriptPdf(dir, await write('Long Tables', ['Before.', '', '| Writer | Year | Said |', '|---|---:|---|', ...rows, '', 'Between.', '', '| One | Two |', '|---|---|', `| ${long} | short |`, '| last | row |', '', 'After.', ''].join('\n')));
    assert.equal(res.overflowSheets, 0, 'words below the page'); const words = 90 * 9 + 3 + 1500 + 2 + 3 + 3; assert.ok(res.placedWords >= words && res.placedWords < words + 40, `placed ${res.placedWords} of ${words}`);
    await fs.writeFile(path.join(process.env.TABLES_OUT || root, 'tables.pdf'), res.buffer);
  });
} finally { await fs.rm(root, { recursive: true, force: true }); }
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
