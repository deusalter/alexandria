#!/usr/bin/env node
// A draft keeps its parts when they have names of their own, in Markdown and in Word, and a chapter with sections under
// it is not taken for a part.
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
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

const body = 'The rain fell on the town all day and nobody came to the door, though the lamp burned late. '.repeat(8).trim();
// [level, words]; level 0 is a paragraph
const asMarkdown = (rows) => Buffer.from(rows.map(([level, words]) => `${level ? `${'#'.repeat(level)} ` : ''}${words}`).join('\n\n'));
function asWord(rows) {
  const zip = new AdmZip();
  const add = (name, xml) => zip.addFile(name, Buffer.from(`<?xml version="1.0"?>${xml}`));
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  add('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  add('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  add('word/styles.xml', `<w:styles ${w}>${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:pPr><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`).join('')}</w:styles>`);
  add('word/document.xml', `<w:document ${w}><w:body>${rows.map(([level, words]) => `<w:p>${level ? `<w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>` : ''}<w:r><w:t>${words}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  return zip.toBuffer();
}
const KINDS = [['Markdown', asMarkdown, 'draft.md'], ['Word', asWord, 'draft.docx']];
const read = async (make, file, rows) => {
  const draft = await parseDraftBuffer(make(rows), file);
  return { title: draft.title, parts: draft.parts.map((p) => p.title), chapters: draft.chapters.map((c) => [c.part, c.title]), empty: draft.chapters.filter((c) => !c.text.trim()).length };
};
const under = (level, ...names) => names.flatMap((name) => [[level, name], [0, body]]);

for (const [kind, make, file] of KINDS) {
  await check(`${kind}: "The North" over "Chapter 1" is a part, and a prologue before it is a chapter`, async () => {
    const got = await read(make, file, [[1, 'Prologue'], [0, body], [1, 'The North'], ...under(2, 'Chapter 1', 'Chapter 2: Rain'), [1, 'Who Goes There?'], ...under(2, 'Interlude', 'Chapter 3')]);
    assert.deepEqual(got.parts, ['The North', 'Who Goes There?']);
    assert.deepEqual(got.chapters, [[1, 'Prologue'], [1, 'Chapter 1'], [1, 'Chapter 2: Rain'], [2, 'Interlude'], [2, 'Chapter 3']]);
    assert.equal(got.empty, 0);
  });

  await check(`${kind}: chapters with sections stay chapters, also when each has an introduction`, async () => {
    const got = await read(make, file, [[1, 'The Method'], ...under(2, 'Introduction', 'Participants'), [1, 'The Results'], ...under(2, 'Introduction', 'Tables')]);
    assert.deepEqual(got.parts, []);
    assert.deepEqual(got.chapters.map((c) => c[1]), ['The Method', 'The Results']);
  });

  await check(`${kind}: one title over the chapters is not a part`, async () => {
    const got = await read(make, file, [[1, 'The Lamp'], ...under(2, 'Chapter 1', 'Chapter 2')]);
    assert.deepEqual(got.parts, []);
  });

  await check(`${kind}: "Part One" and "Chapter 1" of one size are part and chapter`, async () => {
    const got = await read(make, file, [[1, 'Part One'], ...under(1, 'Chapter 1', 'Chapter 2'), [1, 'Part Two: Who Goes There?'], ...under(1, 'Chapter 3')]);
    assert.deepEqual(got.parts, ['Part One', kind === 'Word' ? 'Who Goes There?' : 'Part Two: Who Goes There?']);
    assert.deepEqual(got.chapters, [[1, 'Chapter 1'], [1, 'Chapter 2'], [2, 'Chapter 3']]);
  });
}

await check('Markdown: of parts and chapters of one size, one with a motto and an empty one are parts too', async () => {
  const got = await read(asMarkdown, 'draft.md', [[1, 'Part One'], [0, 'For the keeper.'], ...under(1, 'Chapter 1'), [1, 'Part Two'], ...under(1, 'Chapter 2'), [1, 'Part Three'], ...under(1, 'Chapter 3'), [1, 'Part Four']]);
  assert.deepEqual(got.parts, ['Part One', 'Part Two', 'Part Three', 'Part Four']);
  assert.deepEqual(got.chapters.filter((c) => c[1] !== 'Opening'), [[1, 'Chapter 1'], [2, 'Chapter 2'], [3, 'Chapter 3']]);
  // Chapters that are called parts stay chapters, also when the last has nothing under it yet
  assert.deepEqual((await read(asMarkdown, 'draft.md', [...under(1, 'Part One', 'Part Two', 'Part Three'), [1, 'Part Four'], ...under(1, 'Epilogue')])).parts, []);
});

await check('Markdown: named parts one level down, under the title of the book', async () => {
  const got = await read(asMarkdown, 'draft.md', [[1, 'The Lamp'], [2, 'The North'], ...under(3, 'Chapter 1'), [2, 'The South'], ...under(3, 'Chapter 2')]);
  assert.equal(got.title, 'The Lamp');
  assert.deepEqual(got.parts, ['The North', 'The South']);
  assert.deepEqual(got.chapters, [[1, 'Chapter 1'], [2, 'Chapter 2']]);
});

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
