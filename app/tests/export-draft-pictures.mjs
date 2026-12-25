#!/usr/bin/env node
// The pictures of a draft come along when it is brought in: out of a Word file, and out of a zip of texts.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { importDraftBuffer, parseDraftBuffer, previewDraftBuffer } from '../server/export/draft-import.mjs';
import { draws, head, p, png, says, TURN, under, word as wordFile } from './helpers/word-draft.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 700)}`); }
}
/** A photograph's shell: what the camera wrote, how it was held, a size, and no picture. */
function jpeg(way) {
  const seg = (mark, body) => { const l = Buffer.alloc(2); l.writeUInt16BE(body.length + 2); return Buffer.concat([Buffer.from([0xff, mark]), l, body]); };
  const tiff = Buffer.alloc(26); tiff.write('II*\0', 0, 'latin1'); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(way, 18);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff, Buffer.from('GPS 47.1 N')])), seg(0xc0, Buffer.from([8, 0, 60, 0, 80, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0])), Buffer.from([0xff, 0xda, 0, 2, 0xff, 0xd9])]);
}
const LAMP = png(32, 20), MAP = png(60, 30, [90, 30, 30]);

const media = { rId1: ['media/image1.png', LAMP], rId2: ['media/image2.png', MAP], rId3: ['media/image3.jpeg', jpeg(6)], rId4: ['media/image4.emf', Buffer.from('not one a page can show')], rId5: ['media/image5.gif', Buffer.from('GIF89a\x08\0\x04\0\0\0\0;', 'latin1')] };
const word = (body, extra) => wordFile(body, media, extra);
const old = (id, cut = '') => `<w:r><w:pict><v:shape><v:imagedata r:id="${id}" ${cut}/></v:shape></w:pict></w:r>`;
const texts = async (body, extra) => { const d = await parseDraftBuffer(word(body, extra), 'draft.docx'); return { ...d, all: d.chapters.map((c) => [c.title, c.text]) }; };
const one = '![](pictures/image1.png)', two = '![](pictures/image2.png)';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-draft-pictures-'));
await ensureArchiveLayout(dir);
const app = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' }), base = app.origin || app.url || `http://127.0.0.1:${app.port}`, headers = app.token ? { 'x-alexandria-token': app.token } : {};
const inside = async (id, name) => fs.readFile(path.join(dir, 'manuscripts', id, 'pictures', name)).catch(() => null), folder = async (id) => (await fs.readdir(path.join(dir, 'manuscripts', id, 'pictures')).catch(() => [])).sort();

try {
  await check('a picture stands where it stood, with the caption Word set under it, and nothing a machine said of it', async () => {
    const d = await texts(`${head('The Lamp')}${p(says('It burned.'))}${p(draws('rId1'))}${under('Figure 1: the ')}${p(says('Then it went out.'))}${p(draws('rId2'))}${p(says('Dark.'))}${p(draws('rId1'))}`);
    assert.deepEqual(d.all, [['The Lamp', `It burned.\n\n![Figure 1: the](pictures/image1.png)\n\nThen it went out.\n\n${two}\n\nDark.\n\n${one}`]]);
    assert.deepEqual([...d.pictures.keys()], ['image1.png', 'image2.png'], 'the same one twice is one file'); assert.ok(d.pictures.get('image1.png').data.equals(LAMP)); assert.equal(d.chapters[0].words, 10, 'its address is no word'); assert.deepEqual(d.warnings, []);
  });
  await check('a picture in the middle of a sentence leaves the sentence whole', async () => {
    const d = await texts(`${p(says('One ') + draws('rId1') + says('two.'))}${p(draws('rId2') + says('Three.'))}${p(`<w:hyperlink r:id="rId9">${draws('rId1')}</w:hyperlink>`)}${p(says('Four.'))}`);
    assert.equal(d.chapters[0].text, `One two.\n\n${one}\n\n${two}\n\nThree.\n\n${one}\n\nFour.`);
  });
  await check('chapters are found by their words, as they were without pictures; a cover and an ornament go with the chapter they open', async () => {
    const title = p(says('The Book'), 'Title'), centred = (t) => p(says(t), '', '<w:jc w:val="center"/>');
    assert.deepEqual((await texts(`${title}${p(draws('rId1') + TURN)}${head('One')}${p(says('First.'))}${p(draws('rId2'))}${head('Two')}${p(says('Second.'))}`)).all, [['One', `${one}\n\nFirst.\n\n${two}`], ['Two', 'Second.']], 'above a heading it ends the chapter before');
    assert.deepEqual((await texts(`${centred('ONE')}${p(says('First.') + TURN)}${p(draws('rId1'))}${centred('TWO')}${p(says('Second.') + TURN)}${p(draws('rId2') + says('THREE'), '', '<w:jc w:val="center"/>')}${p(says('Third.'))}`)).all.slice(-2), [['TWO', `${one}\n\nSecond.`], ['THREE', `${two}\n\nThird.`]], 'after a new page it opens the next');
    assert.deepEqual((await texts(`${head('Part One')}${p(draws('rId1'))}${head('Chapter One')}${p(says('First.'))}${p(says('THE END'), 'SceneBreak')}${p(draws('rId2'))}`)).all, [['Chapter One', `${one}\n\nFirst.\n\n${two}`]], 'under a part, and after the closing line that is not kept');
    assert.deepEqual((await texts(p(draws('rId1')))).all.map((c) => c[1]), [one], 'nothing but a picture');
  });
  await check('a list goes on counting after a picture, and a table keeps its own beside it', async () => {
    const step = (t) => p(says(t), '', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>'), cell = (x) => `<w:tc>${x}</w:tc>`, row = (...x) => `<w:tr>${x.map(cell).join('')}</w:tr>`;
    assert.equal((await texts(`${step('Light it.')}${p(draws('rId1'))}${step('Wait.')}${p(says('Done.'))}${step('Again.')}`)).chapters[0].text, `1. Light it.\n\n${one}\n\n2. Wait.\n\nDone.\n\n1. Again.`);
    const d = await texts(`<w:tbl>${row(p(says('Lamp')), p(draws('rId1')))}${row(p(says('Map')), p(says('Old')))}</w:tbl><w:tbl>${row(p(draws('rId1')) + under('Left'), p(draws('rId2')) + under('Right'))}</w:tbl>${p(says('After.'))}`);
    assert.equal(d.chapters[0].text, `| Lamp |  |\n| --- | --- |\n| Map | Old |\n\n${one}\n\n![Left](pictures/image1.png)\n\n![Right](pictures/image2.png)\n\nAfter.`);
  });
  await check('what Word cut off a picture is told, as it is looked at; one that cannot come is counted, and nothing is fetched', async () => {
    const cut = '<a:srcRect l="10000" t="20000" r="30000"/>', d = await texts(`${p(draws('rId1', { cut }))}${p(draws('rId1'))}${p(draws('rId3', { cut }))}${p(draws('rId4'))}${under('A chart')}${p(draws('', { link: 'rId9' }))}${p(says('End.'))}`);
    assert.equal(d.chapters[0].text, `${one}\n\n![](pictures/image1-2.png)\n\n![](pictures/image3.jpg)\n\nA chart\n\nEnd.`); assert.deepEqual(d.warnings, ['2 pictures could not be brought in.']);
    assert.deepEqual((await previewDraftBuffer(word(`${p(draws('rId1', { cut }))}${p(draws('rId3', { cut }))}`), 'a.docx')).pictures, [{ src: 'pictures/image1.png', width: 32, height: 20, cut: [0.1, 0.2, 0.3, 0] }, { src: 'pictures/image3.jpg', width: 60, height: 80, cut: [0, 0.1, 0.2, 0.3] }], 'a photograph held sideways, as it is looked at');
    assert.deepEqual((await previewDraftBuffer(word(`${p(draws('rId1', { lies: 'rot="16200000"' }))}${p(draws('rId3', { lies: 'rot="5400000"' }))}${p(draws('rId2', { lies: 'rot="120000"' }))}`), 'a.docx')).pictures, [{ src: 'pictures/image1.png', width: 32, height: 20, turn: 3 }, { src: 'pictures/image3.jpg', width: 60, height: 80 }, { src: 'pictures/image2.png', width: 60, height: 30 }], 'turned in Word, and not twice');
    const how = async (...all) => (await previewDraftBuffer(word(all.map((x) => p(x)).join('')), 'a.docx')).pictures.map(({ cut, mirror, turn }) => [cut || 0, !!mirror, turn || 0]);
    assert.deepEqual(await how(draws('rId1', { lies: 'flipH="1"' }), draws('rId1', { lies: 'flipV="true"' }), draws('rId1', { lies: 'flipH="1" flipV="1" rot="5400000"' }), draws('rId3', { lies: 'rot="10800000"' }), old('rId1', 'cropright="32768f" croptop=".25"')), [[0, true, 0], [0, true, 2], [0, false, 3], [0, false, 1], [[0, 0.25, 0.5, 0], false, 0]], 'mirrored, upside down, both and turned, a photograph turned further, and an older drawing');
    assert.deepEqual((await previewDraftBuffer(word(`${p(draws('rId5'))}${p(draws('rId5', { cut }))}`), 'a.docx')).pictures.map((x) => x.src), ['pictures/image5.gif', 'pictures/image5.png'], 'a page draws no GIF');
  });
  await check('older drawings, a text box with a caption, and what brings a picture of itself for older programs', async () => {
    const box = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>${under('In a box')}</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r>`;
    const d = await texts(`${p(old('rId1'))}${p(draws('rId2') + box)}${p(`<w:r><mc:AlternateContent><mc:Choice Requires="am3d"><w:drawing/></mc:Choice><mc:Fallback>${draws('rId1').slice(5, -6)}</mc:Fallback></mc:AlternateContent></w:r>`)}${p(says('End.'))}`);
    assert.equal(d.chapters[0].text, `${one}\n\n![In a box](pictures/image2.png)\n\n${one}\n\nEnd.`);
  });
  await check('a chart is counted, and the caption over a table stays the table\'s', async () => {
    const chart = '<w:r><w:drawing><wp:inline><a:graphic><a:graphicData><c:chart xmlns:c="urn:c" r:id="rId8"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>', row = (...x) => `<w:tr>${x.map((t) => `<w:tc>${p(says(t))}</w:tc>`).join('')}</w:tr>`, table = `<w:tbl>${row('A', 'B')}${row('1', '2')}</w:tbl>`;
    const d = await texts(`${p(says('One.'))}${p(chart)}${p(draws('rId1'))}${under('Table 1. Numbers')}${table}${p(draws('rId2'))}${under('The map')}${table}`), grid = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    assert.equal(d.chapters[0].text, `One.\n\n${one}\n\nTable 1. Numbers\n\n${grid}\n\n![The map](pictures/image2.png)\n\n${grid}`); assert.deepEqual(d.warnings, ['A picture could not be brought in.']);
  });
  await check('a caption that could not be read again stands under its picture as words, and its page still turns', async () => {
    const d = await texts(`${p(says('First.'))}${p(draws('rId1'))}${under('See](here')}${p(draws('rId2'))}${p(says('Kept') + TURN, 'Beschriftung')}${p(says('CHAPTER TWO'), '', '<w:jc w:val="center"/>')}${p(says('End.'))}`);
    assert.deepEqual(d.all.at(-1), ['CHAPTER TWO', 'End.']); assert.ok(d.all[0][1].includes('![Kept](pictures/image2.png)') && /image1\.png\)\n\nSee.*here/.test(d.all[0][1]), JSON.stringify(d.all));
  });

  await check('what leaves Alexandria with its pictures comes back with them, from Word and from Markdown', async () => {
    const TEXT = `Before.\n\n![The lamp, *lit* & waiting](pictures/image1.png)\n\nAfter.\n\n${two}\n\nThe end.`, first = await importDraftBuffer(dir, word(`${head('The Lamp')}${p(says('Before.'))}${p(draws('rId1'))}${p(says('After.'))}${p(draws('rId2'))}`), 'lamp.docx', { title: 'Lamp' }), id = first.manuscript.id;
    assert.deepEqual(await folder(id), ['image1.png', 'image2.png']); await fs.writeFile(path.join(dir, 'manuscripts', id, first.chapters[0].file), TEXT);
    for (const made of [await exportManuscriptDocx(dir, id, { smartTypography: false }), await exportManuscriptMarkdown(dir, id, {}), await exportManuscriptMarkdown(dir, id, { splitChapters: true, byChapter: true, mode: 'chapters' })]) {
      const back = await importDraftBuffer(dir, made.buffer, made.filename, { title: 'Back' }), text = back.chapters[0].text, lines = text.split('\n').filter((l) => l.startsWith('![')); assert.equal(lines.length, 2, `${made.filename}: ${text}`); assert.ok(lines[0].startsWith('![The lamp, *lit* & waiting]('), lines[0]);
      const names = lines.map((l) => /pictures\/([^)]+)/.exec(l)[1]); assert.ok((await inside(back.manuscript.id, names[0])).equals(LAMP) && (await inside(back.manuscript.id, names[1])).equals(MAP), made.filename);
    }
  });
  await check('a zip of texts: a picture is found from where its text lies, and one that is missing leaves the line as it was', async () => {
    const zip = new AdmZip(); for (const [n, s] of Object.entries({ 'book/one/01.md': '# One\n\n![Old map](../img/My%20map.png "as it was")\n\n![gone](../img/none.png)\n\n![away](https://example.org/a.png)', 'book/02.md': '# Two\n\n![](img/lamp.png)', 'book/img/My map.png': MAP, 'book/img/lamp.png': LAMP, 'book/img/plan.svg': '<svg/>' })) zip.addFile(n, Buffer.from(s));
    const d = await parseDraftBuffer(zip.toBuffer(), 'book.zip'), all = d.chapters.map((c) => c.text).join('\n'); for (const line of ['![Old map](pictures/my-map.png)', '![gone](../img/none.png)', '![away](https://example.org/a.png)', '![](pictures/lamp.png)']) assert.ok(all.includes(line), `${line}: ${all}`); assert.deepEqual(d.warnings, ['A picture could not be brought in.']);
    const two = new AdmZip(), TEXT = (a, b) => `Before.\n\n![real](${a})\n\n![missing](pictures/x.png)\n\n~~~\n![code](${b})\n~~~\n\nAfter.`; two.addFile('a.md', Buffer.from(TEXT('img/x.png', 'img/x.png'))); two.addFile('img/x.png', LAMP);
    assert.equal((await parseDraftBuffer(two.toBuffer(), 'two.zip')).chapters[0].text.trim(), TEXT('pictures/x-2.png', 'img/x.png'), 'a missing one does not show another, and code is left alone');
  });

  await check('they go to the page with the words and come back with them, and only those a chapter names are kept', async () => {
    const file = word(`${head('One')}${p(draws('rId3'))}${p(says('First.'))}${head('Two')}${p(draws('rId1'))}${p(says('Second.'))}`), ask = (accept) => fetch(`${base}/api/drafts/preview`, { method: 'POST', body: file, headers: { ...headers, accept, 'content-type': 'application/octet-stream', 'x-filename': 'draft.docx' } });
    const plain = await (await ask('*/*')).json(), form = await (await ask('multipart/form-data')).formData(), told = JSON.parse(form.get('draft')), files = form.getAll('picture'); assert.deepEqual(told, plain, 'the same words'); assert.deepEqual(files.map((f) => [f.name, f.type]), [['image3.jpg', 'image/jpeg'], ['image1.png', 'image/png']]);
    const give = (chapters, pictures) => { const f = new FormData(); f.append('draft', JSON.stringify({ title: 'Sent', chapters })); for (const [name, data] of pictures) f.append('picture', new Blob([data]), name); return fetch(`${base}/api/drafts/import`, { method: 'POST', body: f, headers }); };
    const sent = await give([told.chapters[0]], await Promise.all(files.map(async (f) => [f.name, Buffer.from(await f.arrayBuffer())]))), { manuscript } = await sent.json(); assert.equal(sent.status, 201); assert.deepEqual(await folder(manuscript.id), ['image3.jpg']); const photo = await inside(manuscript.id, 'image3.jpg'); assert.ok(photo.includes('Exif') && !photo.includes('GPS'), 'without where it was taken');
    const had = (await fs.readdir(path.join(dir, 'manuscripts'))).length; for (const [name, data] of [['image1.png', Buffer.from('no picture')]]) assert.equal((await give([{ title: 'A', text: one }], [[name, data]])).status, 415); assert.equal((await fetch(`${base}/api/drafts/import`, { method: 'POST', body: 'x', headers: { ...headers, 'content-type': 'multipart/form-data; boundary=a' } })).status, 400); assert.equal((await fs.readdir(path.join(dir, 'manuscripts'))).length, had, 'nothing half made');
  });
} finally {
  await app.close().catch(() => {});
  await fs.rm(dir, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
