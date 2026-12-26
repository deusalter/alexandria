#!/usr/bin/env node
// Moving in from Obsidian: a PDF and a Word file that go to the Library are read, and closed to agents before anything of
// them is there. One that cannot be read comes as the file it is. An author that is a link is called by its name.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { getExclusions } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { pdf } from './fixtures/vault-of-everything.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 900)}`);
  }
};
const docx = (...paragraphs) => {
  const zip = new AdmZip(), W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  zip.addFile('_rels/.rels', Buffer.from('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'));
  zip.addFile('word/document.xml', Buffer.from(`<?xml version="1.0"?><w:document ${W}><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`));
  return zip.toBuffer();
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-papers-'));
const vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive');
const files = {
  'Papers/Tides.pdf': pdf(),
  'Papers/Again/Tides, a copy.pdf': pdf(),
  'Papers/Letter.docx': docx('The harbour lies open.', 'Nobody goes there now.'),
  'Papers/Torn.pdf': Buffer.from('%PDF-1.4\nnothing of it is left'),
  'Papers/On ropes.md': '---\nauthor: "[[People/Ana Marin]]"\n---\nThree knots.\n',
  'Papers/On sails.md': '---\nauthors:\n  - "[[Ana Marin|Ana M.]]"\n  - Bo Lund\n---\nTwo of them.\n',
};
for (const [f, data] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
  fs.writeFileSync(path.join(vault, f), data);
}
fs.mkdirSync(archive);
const move = () => importObsidianVault(archive, { vaultPath: vault, folders: [{ path: 'Papers', action: 'sources' }] });
const record = path.join(archive, 'imports', 'obsidian.json');
const at = (f) => Object.values(JSON.parse(fs.readFileSync(record, 'utf8')).vaults)[0].files[f];
const json = (...p) => JSON.parse(fs.readFileSync(path.join(archive, 'books', ...p), 'utf8'));
const words = (id) => fs.readdirSync(path.join(archive, 'books', id, 'text')).sort().flatMap((n) => json(id, 'text', n).blocks.map((b) => b.text)).join(' ');

try {
  await check('they have their words, and the file itself is as it was', async () => {
    const report = await move();
    assert.deepEqual([report.copied, report.unchanged, report.errors, report.skipped], [5, 1, [], []]);
    assert.match(words(at('Papers/Tides.pdf').workId), /Tides, first page.*Tides, second page/);
    assert.match(words(at('Papers/Letter.docx').workId), /The harbour lies open\. Nobody goes there now\./);
    for (const f of Object.keys(files)) assert.ok(fs.readFileSync(path.join(archive, at(f).destRelPath)).equals(Buffer.from(files[f])), f);
    assert.equal(json(at('Papers/Tides.pdf').workId, 'meta.json').pages, 2);
  });
  await check('the same file in two folders is one book, and all of them are closed to agents', async () => {
    assert.equal(at('Papers/Tides.pdf').workId, at('Papers/Again/Tides, a copy.pdf').workId);
    const books = fs.readdirSync(path.join(archive, 'books')), closed = (await getExclusions(archive)).items.map((x) => x.ref);
    assert.equal(books.length, 5);
    for (const id of books) assert.ok(closed.includes(id), id);
  });
  await check('who wrote it is a name and not a link', () => {
    assert.deepEqual(['On ropes', 'On sails'].map((n) => json(at(`Papers/${n}.md`).workId, 'meta.json').author), ['Ana Marin', 'Ana M. & Bo Lund']);
  });
  await check('one that came without its words gets them, with what you said of it, and nothing comes twice', async () => {
    const id = at('Papers/Tides.pdf').workId, dir = path.join(archive, 'books', id), meta = json(id, 'meta.json');
    fs.rmSync(path.join(dir, 'text'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'text'));
    fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({ id: meta.textIds[0], workId: id, n: 1, title: 'Tides', words: 4, blocks: [{ id: `${meta.textIds[0]}:1`, n: 1, kind: 'p', text: 'Source file imported verbatim: Tides.pdf' }], footnotes: [] }));
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ ...meta, textIds: [meta.textIds[0]], note: 'From the pier' }));
    const { totals } = await dryRunObsidianVault(archive, { vaultPath: vault });
    assert.deepEqual([totals.changed, totals.same], [2, 4], 'the page offers the copy for its two files, and not for the torn one');
    const report = await move();
    assert.deepEqual([report.copied, report.updated, report.unchanged, report.errors], [0, 1, 5, []]);
    assert.match(words(id), /Tides, first page/);
    assert.equal(json(id, 'meta.json').note, 'From the pier');
    assert.equal((await dryRunObsidianVault(archive, { vaultPath: vault })).totals.changed, 0);
    const again = await move();
    assert.deepEqual([again.updated, again.unchanged, fs.readdirSync(path.join(archive, 'books')).length], [0, 6, 5]);
  });
  await check('a book that is here is not written again when its file comes by another way, and one of two that changes becomes a book of its own', async () => {
    const id = at('Papers/Tides.pdf').workId, text = path.join(archive, 'books', id, 'text', '001.json'), doc = JSON.parse(fs.readFileSync(text, 'utf8'));
    doc.blocks[0].text = 'Read off the page';
    fs.writeFileSync(text, JSON.stringify(doc));
    fs.mkdirSync(path.join(vault, 'Papers/Read'));
    fs.renameSync(path.join(vault, 'Papers/Tides.pdf'), path.join(vault, 'Papers/Read/Tides.pdf'));
    const moved = await move();
    assert.deepEqual([moved.copied, moved.updated, moved.errors, at('Papers/Read/Tides.pdf').workId], [0, 0, [], id]);
    assert.match(words(id), /Read off the page/);
    fs.writeFileSync(path.join(vault, 'Papers/Read/Tides.pdf'), Buffer.concat([pdf(), Buffer.from('\n% changed')]));
    await move();
    assert.notEqual(at('Papers/Read/Tides.pdf').workId, id);
    assert.match(words(id), /Read off the page/);
    assert.match(words(at('Papers/Read/Tides.pdf').workId), /Tides, first page/);
    assert.equal((await move()).unchanged, 6);
  });
  await check('a book whose pages were recognised stays as it is when its file changes', async () => {
    const file = 'Papers/Read/Tides.pdf', id = at(file).workId, meta = json(id, 'meta.json'), before = words(id);
    fs.writeFileSync(path.join(archive, 'books', id, 'meta.json'), JSON.stringify({ ...meta, scanned: true, ocr: { status: 'done' } }));
    fs.appendFileSync(path.join(vault, file), ' once more');
    await move();
    assert.notEqual(at(file).workId, id);
    assert.deepEqual([words(id), json(id, 'meta.json').ocr], [before, { status: 'done' }]);
  });
  await check('one without its words, whose file has another name by now, gets them', async () => {
    const id = at('Papers/Again/Tides, a copy.pdf').workId, dir = path.join(archive, 'books', id, 'text'), first = fs.readdirSync(dir).sort()[0], doc = json(id, 'text', first);
    for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n));
    fs.writeFileSync(path.join(dir, '001.json'), JSON.stringify({ ...doc, blocks: [{ ...doc.blocks[0], text: 'Source file imported verbatim: Tides, a copy.pdf' }] }));
    fs.renameSync(path.join(vault, 'Papers/Again/Tides, a copy.pdf'), path.join(vault, 'Papers/Again/Low tides.pdf'));
    await move();
    assert.equal(at('Papers/Again/Low tides.pdf').workId, id);
    assert.match(words(id), /Tides, first page/);
  });
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
