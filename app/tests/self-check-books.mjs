// A book whose chapters, pictures or cover are lost or damaged is one line in the list, and the file it came from
// makes it whole again: the same words under the same ids, with nothing of yours touched.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { closeArchiveIndex } from '../server/archive.mjs';
import { getCheck, resolveCheck, runCheck } from '../server/check/index.mjs';
import { readState, scanArchive } from '../server/check/scan.mjs';
import { importBuffer } from '../server/import/index.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-books-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64');
const CHAPTERS = [['Loomings', 'Call me what you like, said the harbour master.'], ['The Carpet-Bag', 'I stuffed a shirt or two into my old bag.'], ['The Counterpane', 'Upon waking next morning about daylight, it rained.'], ['Breakfast', 'I quickly followed suit, and went down.']];

function epub({ title = 'The Whale', chapters = CHAPTERS } = {}) {
  const zip = new AdmZip();
  const add = (name, text) => zip.addFile(name, Buffer.isBuffer(text) ? text : Buffer.from(text));
  const each = (fn) => chapters.map(fn).join('');
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>Ada Tester</dc:creator><dc:language>en</dc:language><dc:identifier id="id">${title}</dc:identifier><meta name="cover" content="cover"/></metadata><manifest><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="sea" href="sea.png" media-type="image/png"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${each((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`)}</manifest><spine>${each((_, i) => `<itemref idref="c${i}"/>`)}</spine></package>`);
  add('nav.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${each(([name], i) => `<li><a href="c${i}.xhtml">${name}</a></li>`)}</ol></nav></body></html>`);
  add('cover.png', PNG);
  add('sea.png', PNG);
  chapters.forEach(([name, text], i) => add(`c${i}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${name}</title></head><body><h1>${name}</h1><p>${text}</p>${i === 1 ? '<p><img src="sea.png" alt="The sea"/></p>' : ''}<p>${text.split(' ').reverse().join(' ')}</p></body></html>`));
  return zip.toBuffer();
}

function pdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((text, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const xref = out.length;
  return Buffer.from(`${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

/** An archive with one book in it, read once; `files` is the book as it was. */
async function shelf(name, buffer = epub(), filename = 'whale.epub') {
  const dir = path.join(root, name);
  const { work } = await importBuffer(dir, buffer, filename);
  const book = `books/${work.id}`;
  await look(dir);
  return { dir, book, id: work.id, files: await all(path.join(dir, book)) };
}
async function all(folder, prefix = '') {
  const out = {};
  for (const e of await fs.readdir(path.join(folder, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, await all(folder, rel));
    else out[rel] = (await fs.readFile(path.join(folder, rel))).toString('base64');
  }
  return out;
}
const look = (dir, options) => scanArchive(dir, { retryMs: 0, synced: false, ...options });
const run = (dir, options) => runCheck(dir, { retryMs: 0, synced: false, ...options });
const lose = (dir, rel) => fs.rm(path.join(dir, rel), { recursive: true });
const close = async (dir) => { closeNoteIndex(dir); await closeArchiveIndex(dir); };
const kept = async (dir) => (await fs.readdir(path.join(dir, '.trash')).catch(() => [])).length;

await check('a chapter that is gone is called by its name, comes back from the book’s own file, and Undo takes it away', async () => {
  const { dir, book, files } = await shelf('one');
  await lose(dir, `${book}/text/003.json`);
  await run(dir);
  const [item, ...rest] = (await getCheck(dir)).items;
  assert.equal(rest.length, 0);
  assert.deepEqual([item.code, item.file, item.name, item.problem, item.leave], ['book', `${book}/text/003.json`, 'The Whale', 'The chapter “The Counterpane” is gone.', 'Leave it']);
  assert.deepEqual(item.fix, { kind: 'book', label: 'Bring it back' });
  assert.ok(!('parts' in item) && !('stamp' in item) && !('dir' in item), 'what only the server needs is not sent');
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(done.done, 'It is back.');
  assert.deepEqual(await all(path.join(dir, book)), files, 'every file as it was, byte for byte');
  assert.deepEqual((await look(dir)).items, []);
  const undone = await resolveCheck(dir, { undo: done.undo });
  assert.equal(undone.items.length, 1);
  assert.ok(!('text/003.json' in await all(path.join(dir, book))));
  assert.equal((await run(dir)).items[0].fix.kind, 'book', 'still offered');
  await close(dir);
});

await check('everything that is wrong with one book is one line, and all of it is put right at once', async () => {
  const { dir, book, files } = await shelf('several');
  const text = path.join(dir, book, 'text');
  await lose(dir, `${book}/text/001.json`);
  await fs.writeFile(path.join(text, '002.json'), '{"id":"t-the-wh');
  await fs.writeFile(path.join(text, '003.json'), '[]');
  await lose(dir, `${book}/cover.png`);
  await fs.writeFile(path.join(dir, book, 'assets', (await fs.readdir(path.join(dir, book, 'assets'))).find((n) => n.includes('sea'))), '');
  const { items } = await run(dir, { full: true });
  assert.equal(items.length, 1);
  assert.equal(items[0].file, book);
  assert.equal(items[0].problem, 'The chapter “Loomings” is gone. 2 chapters cannot be read. Its cover is gone. A picture in it cannot be shown.');
  assert.equal(items[0].detail, 'Loomings, The Carpet-Bag, The Counterpane');
  const done = await resolveCheck(dir, { id: items[0].id });
  assert.equal(done.done, 'They are back. What was there is in the trash.');
  assert.deepEqual(await all(path.join(dir, book)), files);
  assert.equal(await kept(dir), 3, 'the three broken files are kept');
  assert.deepEqual((await look(dir, { full: true })).items, []);
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await fs.readFile(path.join(text, '003.json'), 'utf8'), '[]', 'as it was before');
  await close(dir);
});

await check('all the chapters can be brought back, with their pictures, though the folders are gone', async () => {
  const { dir, book, files } = await shelf('all');
  await lose(dir, `${book}/text`);
  await lose(dir, `${book}/assets`);
  const { items } = await run(dir);
  assert.equal(items[0].problem, 'None of its chapters are there.');
  assert.equal(items[0].href, null, 'there is nothing to open');
  await resolveCheck(dir, { id: items[0].id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  await close(dir);
});

await check('chapters that changed places go back to their own, in one book or between two', async () => {
  const { dir, book, files } = await shelf('places');
  const other = await importBuffer(dir, epub({ title: 'The Lighthouse', chapters: CHAPTERS.map(([n, t]) => [`${n} again`, `${t} Once more.`]) }), 'light.epub');
  const second = `books/${other.work.id}`;
  const was = await all(path.join(dir, second));
  const swap = async (a, b) => { const [x, y] = await Promise.all([a, b].map((r) => fs.readFile(path.join(dir, r)))); await fs.writeFile(path.join(dir, a), y); await fs.writeFile(path.join(dir, b), x); };
  await swap(`${book}/text/001.json`, `${book}/text/003.json`);
  let { items } = await run(dir);
  assert.deepEqual(items.map((i) => i.problem), ['Its chapters are out of order.']);
  await resolveCheck(dir, { id: items[0].id });
  assert.deepEqual(await all(path.join(dir, book)), files);
  const two = await importBuffer(dir, epub({ title: 'Two', chapters: CHAPTERS.slice(0, 2) }), 'two.epub');
  const short = await all(path.join(dir, 'books', two.work.id));
  await swap(`books/${two.work.id}/text/001.json`, `books/${two.work.id}/text/002.json`);
  ({ items } = await run(dir));
  assert.deepEqual(items.map((i) => i.problem), ['Its chapters are out of order.'], 'also when there are only two');
  await resolveCheck(dir, { id: items[0].id });
  assert.deepEqual(await all(path.join(dir, 'books', two.work.id)), short);
  await swap(`${book}/text/002.json`, `${second}/text/002.json`);
  ({ items } = await run(dir));
  assert.deepEqual(items.map((i) => i.problem), ['A chapter in it is of another book.', 'A chapter in it is of another book.']);
  assert.equal((await resolveCheck(dir, { ids: items.map((i) => i.id) })).done, '2 books are mended. What was there is in the trash.');
  assert.deepEqual([await all(path.join(dir, book)), await all(path.join(dir, second))], [files, was]);
  await close(dir);
});

await check('a text, a Word file, a page of Markdown and a PDF give their chapters back too', async () => {
  const docx = new AdmZip();
  docx.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  docx.addFile('word/document.xml', Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${CHAPTERS.map(([n, t]) => `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${n}</w:t></w:r></w:p><w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`));
  const plain = {
    'tides.txt': CHAPTERS.map(([n, t], i) => `CHAPTER ${i + 1}\n\n${n}. ${t}\n\n${t}\n`).join('\n\n'),
    'tides.md': `# The Tides\n\n${CHAPTERS.map(([n, t]) => `## ${n}\n\n${t}\n`).join('\n')}`,
    'tides.docx': docx.toBuffer(),
    'tides.pdf': pdf(CHAPTERS.map(([n, t]) => `${n}. ${t} ${t}`)),
  };
  for (const [name, body] of Object.entries(plain)) {
    const { dir, book, files } = await shelf(`plain-${name.split('.')[1]}`, Buffer.from(body), name);
    await lose(dir, `${book}/text/001.json`);
    const { items } = await run(dir);
    assert.equal(items[0]?.fix.kind, 'book', name);
    await resolveCheck(dir, { id: items[0].id });
    assert.deepEqual(await all(path.join(dir, book)), files, name);
    await close(dir);
  }
});

await check('a book that its file would not give back the same is not offered from it', async () => {
  const cases = {
    'another file under its name': async (dir, book) => fs.writeFile(path.join(dir, book, 'source.epub'), epub({ title: 'Another' })),
    'no file': async (dir, book) => lose(dir, `${book}/source.epub`),
    'half a file': async (dir, book) => fs.truncate(path.join(dir, book, 'source.epub'), 900),
    'words read from its pages by a machine': async (dir, book) => fs.writeFile(path.join(dir, book, 'ocr-state.json'), '{"completedPages":[1]}'),
    'other chapters than it has now': async (dir, book) => {
      for (const n of ['002', '003', '004']) {
        const file = path.join(dir, book, 'text', `${n}.json`);
        const data = JSON.parse(await fs.readFile(file, 'utf8'));
        data.blocks.unshift({ id: `${data.id}:0`, n: 0, type: 'para', kind: 'p', text: 'An older reading had this.' });
        await fs.writeFile(file, JSON.stringify(data));
      }
    },
  };
  for (const [name, change] of Object.entries(cases)) {
    const { dir, book } = await shelf(`not-${Object.keys(cases).indexOf(name)}`);
    await change(dir, book);
    await lose(dir, `${book}/text/001.json`);
    const { items } = await run(dir);
    assert.deepEqual(items.map((i) => [i.code, i.fix.kind, i.fix.label]), [['book', 'open', 'Backups']], name);
    await close(dir);
  }
  const { dir, book } = await shelf('pictured-page', Buffer.from('# Tides\n\n## One\n\n![The sea](sea.png)\n\nWater.\n\n## Two\n\nMore water.\n'), 'tides.md');
  await lose(dir, `${book}/text/001.json`);
  assert.equal((await run(dir)).items[0].fix.kind, 'open', 'a picture beside the file would be missing');
  await close(dir);
});

await check('a cover you chose is not traded for the book’s own', async () => {
  const { dir, book } = await shelf('cover');
  const file = path.join(dir, book, 'meta.json');
  const meta = JSON.parse(await fs.readFile(file, 'utf8'));
  await fs.writeFile(file, JSON.stringify({ ...meta, coverCustom: true }));
  await lose(dir, `${book}/cover.png`);
  const { items } = await run(dir);
  assert.deepEqual([items[0].problem, items[0].fix.kind], ['Its cover is gone.', 'open']);
  await close(dir);
});

await check('what cannot be brought back stays listed, and the rest is back', async () => {
  const { dir, book, files } = await shelf('part');
  const file = path.join(dir, book, 'meta.json');
  const meta = JSON.parse(await fs.readFile(file, 'utf8'));
  await fs.writeFile(file, JSON.stringify({ ...meta, coverCustom: true }));
  await lose(dir, `${book}/cover.png`);
  await lose(dir, `${book}/text/004.json`);
  const { items } = await run(dir);
  assert.equal(items[0].fix.label, 'Bring it back');
  assert.equal((await resolveCheck(dir, { id: items[0].id })).done, 'Part of it is back; the rest is still listed.');
  assert.equal((await all(path.join(dir, book)))['text/004.json'], files['text/004.json']);
  assert.deepEqual((await run(dir)).items.map((i) => i.problem), ['Its cover is gone.']);
  await close(dir);
});

await check('a chapter that cannot go back to its own place is not written over, and what is only partly mended is said so', async () => {
  const { dir, book } = await shelf('spared');
  const change = async (rel, fn) => { const file = path.join(dir, rel); const data = JSON.parse(await fs.readFile(file, 'utf8')); fn(data); await fs.writeFile(file, JSON.stringify(data)); };
  // The second chapter is one its file no longer gives as it was, and stands in the place of the third.
  let id;
  await change(`${book}/text/002.json`, (c) => { id = c.id; c.blocks[0].text = 'Read otherwise then.'; c.chars += 3; });
  await change(`${book}/meta.json`, (m) => { (function walk(list) { for (const n of list || []) { if (n.textId === id && 'chars' in n) n.chars += 3; walk(n.children); } })(m.toc); });
  const [two, three] = await Promise.all(['002', '003'].map((n) => fs.readFile(path.join(dir, book, `text/${n}.json`))));
  await fs.writeFile(path.join(dir, book, 'text/002.json'), three);
  await fs.writeFile(path.join(dir, book, 'text/003.json'), two);
  let { items } = await run(dir);
  assert.deepEqual(items.map((i) => [i.problem, i.fix.kind]), [['Its chapters are out of order.', 'open']]);
  assert.deepEqual(await fs.readFile(path.join(dir, book, 'text/003.json')), two);
  // When it stands in its own place too, only the copy is written over.
  await fs.writeFile(path.join(dir, book, 'text/002.json'), two);
  ({ items } = await run(dir));
  assert.deepEqual(items.map((i) => [i.problem, i.fix.label]), [['The chapter “The Counterpane” is gone.', 'Bring it back']]);
  await resolveCheck(dir, { id: items[0].id });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, book, 'text/003.json'), 'utf8')), JSON.parse(three));
  assert.deepEqual(await fs.readFile(path.join(dir, book, 'text/002.json')), two);
  // One book whole again, and one of which only a part comes back.
  const other = await importBuffer(dir, epub({ title: 'The Lighthouse', chapters: CHAPTERS.map(([n, t]) => [`${n} again`, `${t} Once more.`]) }), 'light.epub');
  await fs.writeFile(path.join(dir, book, 'text/002.json'), two);
  await fs.writeFile(path.join(dir, book, 'text/003.json'), three);
  await run(dir);
  for (const rel of [`${book}/text/002.json`, `${book}/text/004.json`, `books/${other.work.id}/text/001.json`]) await lose(dir, rel);
  ({ items } = await run(dir));
  const done = await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.equal(done.done, '1 book is mended. Part of 1 more is mended; the rest is still listed.');
  await close(dir);
});

await check('what is offered follows the file the book came from', async () => {
  const { dir, book } = await shelf('follows');
  const source = path.join(dir, book, 'source.epub');
  await fs.rename(source, path.join(root, 'away.epub'));
  await lose(dir, `${book}/text/002.json`);
  assert.equal((await look(dir)).items[0].fix.kind, 'open');
  await fs.rename(path.join(root, 'away.epub'), source);
  assert.equal((await look(dir)).items[0].fix.kind, 'book', 'it is there again');
  const chapters = await Promise.all(['001', '003'].map((n) => fs.readFile(path.join(dir, book, `text/${n}.json`), 'utf8')));
  const write = (change) => Promise.all(['001', '003'].map((n, i) => fs.writeFile(path.join(dir, book, `text/${n}.json`), change(chapters[i]))));
  await write((c) => c.replace(/"text": "/, '"text": "Other words. '));
  assert.equal((await look(dir)).items[0].fix.kind, 'open', 'the chapters that stand there are not the ones it gives');
  await write((c) => c);
  assert.equal((await look(dir)).items[0].fix.kind, 'book', 'they are the same again');
  await lose(dir, `${book}/source.epub`);
  assert.equal((await look(dir)).items.find((i) => i.code === 'book').fix.kind, 'open', 'it is gone again');
});

await check('nothing is written over: a chapter that is there again, or a book that was brought in anew, stays', async () => {
  const { dir, book } = await shelf('again');
  await lose(dir, `${book}/text/002.json`);
  let { items } = await run(dir);
  await fs.writeFile(path.join(dir, book, 'text/002.json'), '{"id":"mine","blocks":[]}');
  await assert.rejects(resolveCheck(dir, { id: items[0].id }), { statusCode: 409 });
  assert.equal(await fs.readFile(path.join(dir, book, 'text/002.json'), 'utf8'), '{"id":"mine","blocks":[]}');
  await lose(dir, `${book}/text/002.json`);
  ({ items } = await run(dir));
  const meta = path.join(dir, book, 'meta.json');
  await fs.writeFile(meta, (await fs.readFile(meta, 'utf8')) + '\n');
  await assert.rejects(resolveCheck(dir, { id: items[0].id }), { statusCode: 409 });
  assert.ok(!('text/002.json' in await all(path.join(dir, book))));
  await close(dir);
});

await check('what you leave is not said again until more of the book is lost', async () => {
  const { dir, book } = await shelf('left');
  await lose(dir, `${book}/cover.png`);
  const { items } = await run(dir);
  assert.equal((await resolveCheck(dir, { id: items[0].id, leave: true })).done, 'Left as it is. Its cover stays missing.');
  assert.deepEqual((await run(dir, { full: true })).items, []);
  await lose(dir, `${book}/text/001.json`);
  const more = (await run(dir)).items;
  assert.deepEqual(more.map((i) => i.problem), ['The chapter “Loomings” is gone. Its cover is gone.']);
  assert.ok(!('stays' in (await getCheck(dir)).items[0]), 'only said when it is left');
  assert.equal((await resolveCheck(dir, { id: more[0].id, leave: true })).done, 'Left as it is. The chapter “Loomings” stays gone in the Reader.');
  await close(dir);
});

await check('a whole book is quiet, a book with details of its own making too, and a cloud folder gets its time', async () => {
  const { dir, book, id } = await shelf('quiet');
  await fs.cp(path.join(dir, book), path.join(dir, 'books/w-old'), { recursive: true });
  const meta = JSON.parse(await fs.readFile(path.join(dir, book, 'meta.json'), 'utf8'));
  await fs.writeFile(path.join(dir, 'books/w-old/meta.json'), JSON.stringify({ id, title: 'Old', textIds: meta.textIds.map((t) => `${t}-other`) }));
  await fs.mkdir(path.join(dir, 'books/w-bare'), { recursive: true });
  await fs.writeFile(path.join(dir, 'books/w-bare/meta.json'), '{"id":"w-bare","title":"Bare"}');
  assert.deepEqual((await look(dir, { full: true })).items, []);
  await lose(dir, `${book}/text/001.json`);
  const now = Date.now();
  assert.deepEqual((await look(dir, { synced: true, now })).items, [], 'it may be on its way');
  assert.equal((await look(dir, { synced: true, now: now + 11 * 60 * 1000 })).items.length, 1);
  assert.equal(Object.values((await readState(dir)).books).filter((b) => b.parts).length, 1);
});

await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
