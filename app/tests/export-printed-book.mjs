#!/usr/bin/env node
// What a printer would send back: the contents page, part numbers, running heads, dashes and note marks.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { buildBook, closePdfWorkers, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { parseDraftBuffer } from '../server/export/draft-import.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

/** The lines of every page, top to bottom, as they would be read. */
async function pagesOf(buffer) {
  const doc = await getDocument({ data: new Uint8Array(buffer), verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const rows = new Map();
    for (const item of (await (await doc.getPage(n)).getTextContent()).items) {
      if (!item.str.trim()) continue;
      const y = Math.round(item.transform[5]);
      rows.set(y, [...(rows.get(y) || []), item]);
    }
    pages.push([...rows].sort((a, b) => b[0] - a[0]).map(([, row]) => row.sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str).join(' ')));
  }
  return pages;
}
const tight = (s) => s.replace(/[\s\u00AD\u2010]/g, '').toLowerCase(); // small capitals are read letter by letter

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-printed-'));
await ensureArchiveLayout(dir);
const long = 'Knights and Squires, and Also Some Remarks on the Extraordinary Seamanship of the Second Mate';
const talk = 'the sea\u2014and then the shore\u2014and the long grey road\u2014and so home again. '.repeat(60);
const prose = 'The watch was long and nothing happened in it that anyone wrote down. '.repeat(70);

const { manuscript: novel } = await createManuscript(dir, { title: 'The Long Watch', kind: 'novel' });
const titles = ['Loomings', long, 'Ahab'];
for (const [i, title] of titles.entries()) {
  await saveManuscriptChapter(dir, novel.id, i + 1, { title, text: [talk, prose, prose, prose, prose, prose].join('\n\n') });
}
const meta = JSON.parse(await fs.readFile(safeResolve(dir, 'manuscripts', novel.id, 'manuscript.json'), 'utf8'));
await atomicWriteJson(safeResolve(dir, 'manuscripts', novel.id, 'manuscript.json'), {
  ...meta,
  parts: [{ n: 1, title: 'The Shore' }, { n: 2, title: 'The Ship' }],
  chapters: meta.chapters.map((c) => ({ ...c, part: c.n < 3 ? 1 : 2 })),
});

await atomicWriteJson(safeResolve(dir, 'scholar', 'sources', 'melville.json'), { id: 'melville', 'citation-key': 'melville', type: 'book', title: 'Moby-Dick', author: [{ family: 'Melville', given: 'Herman' }], issued: { 'date-parts': [[1851]] } });
const { manuscript: essay } = await createManuscript(dir, { title: 'On Ledgers', kind: 'essay' });
await saveManuscriptChapter(dir, essay.id, 1, { title: 'On Ledgers', text: [
  'A ledger of whales is a bibliography.[^a][^b]',
  'And so it goes on.[^c]',
  '[^a]: The first note.',
  '[^b]: The second note.',
  '[^c]: As he says, the work is \u201Cleft unfinished.\u201D[@melville, 145]',
].join('\n\n') });

const book = await exportManuscriptPdf(dir, novel.id);
const pages = await pagesOf(book.buffer);
const contents = pages.findIndex((p) => p.some((l) => l.trim() === 'Contents'));

await check('a book of several chapters has a contents page on a right-hand page', async () => {
  assert.ok(contents >= 0, 'a page headed Contents');
  assert.equal(contents % 2, 0, 'on the right');
  const all = tight(pages[contents].join(''));
  for (const words of ['Loomings', 'KnightsandSquires', 'Ahab', 'TheShore', 'TheShip']) assert.ok(all.includes(words.toLowerCase()), words);
});

await check('each line of the contents names the page its chapter opens on', async () => {
  for (const title of ['Loomings', 'Ahab']) {
    const line = pages[contents].find((l) => l.includes(title));
    const folio = /(\d+)\s*$/.exec(line)?.[1];
    assert.ok(folio, `a number beside ${title}`);
    const opening = pages.find((p, i) => i > contents && p.some((l) => l.trim() === title) && p.at(-1).trim() === folio);
    assert.ok(opening, `${title} opens on page ${folio}`);
  }
});

await check('parts are numbered as the chapters are', async () => {
  const all = tight(pages.flat().join(''));
  assert.ok(all.includes('partii'), 'Part II');
  assert.ok(!all.includes('part2'), 'no Part 2');
});

await check('a running head too long for the page ends on a whole word', async () => {
  const heads = pages.map((p) => tight(p[0] || '')).filter((h) => h.startsWith('knights') && /\d$/.test(h));
  assert.ok(heads.length, 'pages headed with the long title');
  for (const head of heads) assert.equal(head.replace(/\d+$/, ''), 'knightsandsquires');
});

await check('a long title does not leave one word on its last line', async () => {
  assert.ok(!pages.flat().some((l) => l.trim() === 'Mate'), 'not alone');
  assert.ok(pages.flat().some((l) => /\S\s+Mate$/.test(l.trim())), 'with the words before it');
});

await check('no line begins with a dash', async () => {
  assert.deepEqual(pages.flat().filter((l) => l.trim().startsWith('\u2014')), []);
  assert.ok(pages.flat().some((l) => l.includes('\u2014')), 'the dashes are there');
});

await check('the contents page can be left out', async () => {
  const bare = await pagesOf((await exportManuscriptPdf(dir, novel.id, { includeTocPage: false })).buffer);
  assert.ok(!bare.some((p) => p.some((l) => l.trim() === 'Contents')));
});

await check('an essay of one chapter has no contents page', async () => {
  const set = await pagesOf((await exportManuscriptPdf(dir, essay.id)).buffer);
  assert.ok(!set.some((p) => p.some((l) => l.trim() === 'Contents')));
});

const epub = new AdmZip((await exportManuscriptEpub(dir, essay.id)).buffer).getEntries().filter((e) => e.entryName.endsWith('.xhtml')).map((e) => e.getData().toString('utf8')).join('\n');
const word = (await exportManuscriptDocx(dir, essay.id)).buffer;
const notes = new AdmZip(word).readAsText('word/footnotes.xml').replace(/<[^>]+>/g, '');

await check('two note marks side by side have a comma between them', async () => {
  const set = await pagesOf((await exportManuscriptPdf(dir, essay.id)).buffer);
  assert.ok(set.flat().some((l) => tight(l).includes('1,2')), 'on paper'); // the marks stand on a line of their own
  assert.match(epub, /<\/a><\/sup><sup class="fn-mark">,<\/sup><sup class="fn-mark">/, 'in the EPUB');
  assert.match(new AdmZip(word).readAsText('word/document.xml'), /w:val="NoteComma"\/><\/w:rPr><w:t>,<\/w:t>/, 'in Word');
});

await check('a Word file brought back has not gained a comma', async () => {
  const back = JSON.stringify(await parseDraftBuffer(word, 'ledgers.docx'));
  assert.match(back, /bibliography\.\[\^[^\]]+\]\[\^[^\]]+\]/);
});

await check('a citation set hard against a quotation in your own note has its space', async () => {
  assert.match(notes, /unfinished\.\u201D Herman Melville/, 'in Word');
  assert.match(epub.replace(/<[^>]+>/g, ''), /unfinished\.\u201D Herman Melville/, 'in the EPUB');
});

await check('a long contents runs on to the next page, each chapter once and no part named at the foot', async () => {
  const { manuscript: many } = await createManuscript(dir, { title: 'Many Short Ones', kind: 'novel' });
  for (let i = 1; i <= 60; i++) await saveManuscriptChapter(dir, many.id, i, { title: `Watch number ${i}.`, text: 'A short watch.' });
  const file = safeResolve(dir, 'manuscripts', many.id, 'manuscript.json'), m = JSON.parse(await fs.readFile(file, 'utf8'));
  await atomicWriteJson(file, { ...m, parts: [1, 2, 3, 4, 5, 6].map((n) => ({ n, title: `Stretch ${n}` })), chapters: m.chapters.map((c) => ({ ...c, part: Math.ceil(c.n / 10) })) });
  const set = await pagesOf((await exportManuscriptPdf(dir, many.id, { rectoChapters: false })).buffer);
  const first = set.findIndex((p) => p.some((l) => l.trim() === 'Contents')), end = set.findIndex((p, i) => i > first && tight(p.join('')) === 'partistretch1');
  const listed = set.slice(first, end).filter((p) => p.length);
  assert.ok(listed.length > 1, 'more than one page');
  for (let i = 1; i <= 60; i++) assert.equal(listed.flat().filter((l) => l.includes(`Watch number ${i}.`)).length, 1, `chapter ${i}`);
  assert.ok(listed.flat().some((l) => tight(l).startsWith('xxxviiiwatchnumber38.')), 'a long numeral stays on its line');
  for (const p of listed) assert.ok(!/^part[ivx]+stretch\d$/.test(tight(p.at(-1))), 'a part is not left at the foot');
});

await check('the space never breaks what you set around a citation', async () => {
  const { manuscript: m } = await createManuscript(dir, { title: 'Set Around', kind: 'essay' });
  await saveManuscriptChapter(dir, m.id, 1, { title: 'Set Around', text: [
    'One.[^a] Two.[^b] Three.[^c] Four.[^d] Five.[^e] Six.[^f] Seven.[^g] Eight.[^h] Nine.[^i] Ten.[^j] Eleven.[^k] Twelve.[^l]',
    '[^a]: *[@melville, 6]*', '[^b]: See **[@melville, 7]** there.', '[^c]: He wrote *"[@melville, 8]"* once.', '[^d]: As in ([@melville, 9]).', '[^e]: As *he says*[@melville, 10] and \u201Cso.\u201D**[@melville, 11]**', '[^f]: A *whale*[@melville, 12]*too* large.',
    '[^g]: "*left unfinished.*"[@melville, 13]', '[^h]: *"left undone."*[@melville, 14]', '[^i]: *a **bold***[@melville, 15]', '[^j]: "so."**[@melville, 16]**', '[^k]: The dogs\'[@melville, 17]', '[^l]: It\'s \'a single quote\'[@melville, 18]',
  ].join('\n\n') });
  const text = new AdmZip((await exportManuscriptDocx(dir, m.id, { smartTypography: true })).buffer).readAsText('word/footnotes.xml').replace(/<[^>]+>/g, '');
  assert.doesNotMatch(text, /[*_]/, 'no mark of Markdown is printed');
  assert.doesNotMatch(text, /[(\u201C] (?:Herman|Melville|Ibid)/i, 'no space after what opens');
  assert.match(text, /he says \(ibid/i, 'a space after your italics');
  assert.match(text, /so\.\u201D (?:Herman Melville|Ibid)/, 'a space before bold that opens on a citation');
  for (const words of ['left unfinished.\u201D', 'left undone.\u201D', 'a bold', 'dogs\u2019', 'a single quote\u2019']) assert.match(text, new RegExp(`${words} \\(?(?:Herman|Melville|Ibid)`, 'i'), words);
  const epub = new AdmZip((await exportManuscriptEpub(dir, m.id)).buffer).getEntries().filter((e) => e.entryName.endsWith('.xhtml')).map((e) => e.getData().toString('utf8')).join('\n').replace(/<[^>]+>/g, '');
  const { html } = await buildBook(dir, m.id);
  for (const [where, said] of [['the EPUB', epub], ['print', html.slice(html.indexOf('<section data-kind="chapter"')).replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>|\u00AD/g, '')]]) {
    assert.doesNotMatch(said, /[*_]/, `no mark of Markdown in ${where}`);
    assert.match(said, /left unfinished\.\u201D (?:Herman|Melville|Ibid)/i, where);
  }
});

await check('a dash with spaces, or one that opens italics, does not begin a line either', async () => {
  const { manuscript: m } = await createManuscript(dir, { title: 'Dashes', kind: 'essay' });
  await saveManuscriptChapter(dir, m.id, 1, { title: 'Dashes', text: 'A word \u2014 and another, then more*\u2014inside* and *an end.*[^a][^b] A word *\u2014 and*\n\n[^a]: A.\n\n[^b]: B.' });
  const { html } = await buildBook(dir, m.id);
  assert.ok(html.includes('word\u00A0\u2014 and'), 'spaced');
  assert.ok(html.replace(/\u00AD/g, '').includes('more\u2060<em>\u2014inside'), 'in italics');
  assert.ok(html.replace(/\u00AD/g, '').includes('word\u00A0<em>\u2014 and'), 'spaced, in italics');
});

await check('a column of a Word table is wide enough for its longest word', async () => {
  const { manuscript: table } = await createManuscript(dir, { title: 'A Table', kind: 'essay' });
  await saveManuscriptChapter(dir, table.id, 1, { title: 'A Table', text: '| Kept in | Answers |\n| --- | --- |\n| Memory | yes |\n| Writing | MMMMMMMM |' });
  const xml = new AdmZip((await exportManuscriptDocx(dir, table.id, { preset: 'manuscript' })).buffer).readAsText('word/document.xml');
  const [first, second] = [...xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]));
  // Times at 12 points: "Writing" is 40 points wide and "MMMMMMMM" 85; a cell keeps 11 points for its margins.
  assert.ok(first >= (40 + 11) * 20, `first column ${first}`);
  assert.ok(second >= (85 + 11) * 20, `second column ${second}`);
});

await check('a chapter number in the EPUB is not in the small figures that read as roman', async () => {
  const css = new AdmZip((await exportManuscriptEpub(dir, novel.id)).buffer).readAsText('OEBPS/styles/book.css');
  for (const rule of ['p.chapter-num {', 'section.part-page p.part-num {']) assert.match(css.slice(css.indexOf(rule)).split('}')[0], /font-variant-numeric: lining-nums/, rule);
});

await closePdfWorkers();
await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
if (failed) process.exitCode = 1;
console.log(failed ? `${failed} failed` : 'all passed');
