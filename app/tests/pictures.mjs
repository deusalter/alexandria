#!/usr/bin/env node
// Pictures in a manuscript: how they are kept, and how they leave with it in Word, EPUB, PDF and Markdown.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import AdmZip from 'adm-zip';
import { XMLValidator } from 'fast-xml-parser';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { exportManuscriptDocx } from '../server/export/docx.mjs';
import { exportManuscriptEpub } from '../server/export/epub.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { buildBook, exportManuscriptPdf } from '../server/export/pdf.mjs';
import { previewExport } from '../server/export/preview.mjs';
import { parseMarkdown } from '../server/export/markdown-ast.mjs';
import { readPicture, sizeIn, withoutCameraNotes } from '../server/manuscripts/pictures.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { hiddenIn, pictureIn, turned } from '../ui/studio/picture.js';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 600)}`); }
}

const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
function png(w, h, ink = [40, 80, 120]) {
  const part = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), ...Array(w).fill(Buffer.from(ink))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), part('IEND', Buffer.alloc(0))]);
}
// A photograph's shell: what the camera wrote, a size, and no picture.
function jpeg(orientation) {
  const seg = (mark, body) => { const l = Buffer.alloc(2); l.writeUInt16BE(body.length + 2); return Buffer.concat([Buffer.from([0xff, mark]), l, body]); };
  const tiff = Buffer.alloc(26); tiff.write('II*\0', 0, 'latin1'); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(orientation, 18);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff, Buffer.from('GPS 47.1 N')])), seg(0xe2, Buffer.from('ICC_PROFILE')), seg(0xc0, Buffer.from([8, 0, 60, 0, 80, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0])), Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-pictures-'));
await ensureArchiveLayout(dir);
const ms = await createManuscript(dir, { title: 'The Lamp Room', kind: 'essay', author: 'A. Writer' }), id = ms.id || ms.manuscript?.id;
const app = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
const base = app.origin || app.url || `http://127.0.0.1:${app.port}`, headers = app.token ? { 'x-alexandria-token': app.token } : {};
const send = (bytes, name = '', to = id) => fetch(`${base}/api/manuscripts/${to}/pictures?name=${encodeURIComponent(name)}`, { method: 'POST', body: bytes, headers: { ...headers, 'content-type': 'application/octet-stream' } });
const lamp = png(320, 200), tall = png(60, 3000, [90, 30, 30]);
const TEXT = `Before the picture there is a sentence.

![The lamp, *lit* & waiting.[^1]](pictures/the-lamp.png)

After it the text goes on.

![](pictures/tall.png)

![A picture nobody has](pictures/gone.png)

The end.

[^1]: Seen from the yard.
`;

try {
  await check('a picture is kept as a plain file under a plain name, and given back as it was', async () => {
    const r = await send(lamp, 'The Lämp.PNG'), kept = await r.json(); assert.equal(r.status, 201); assert.deepEqual(kept, { src: 'pictures/the-lamp.png', name: 'the-lamp.png', width: 320, height: 200 });
    assert.ok((await fs.readFile(path.join(dir, 'manuscripts', id, 'pictures', 'the-lamp.png'))).equals(lamp));
    const got = await fetch(`${base}/api/manuscripts/${id}/${kept.src}`, { headers }); assert.equal(got.headers.get('content-type'), 'image/png'); assert.ok(Buffer.from(await got.arrayBuffer()).equals(lamp));
  });
  await check('the same picture is kept once; another under the same name does not take its place', async () => {
    assert.equal((await (await send(lamp, 'the-lamp.png')).json()).src, 'pictures/the-lamp.png');
    assert.equal((await (await send(png(10, 10), 'the-lamp.png')).json()).src, 'pictures/the-lamp-2.png');
    assert.ok((await fs.readFile(path.join(dir, 'manuscripts', id, 'pictures', 'the-lamp.png'))).equals(lamp));
    assert.equal((await (await send(tall, 'tall.png')).json()).src, 'pictures/tall.png');
    assert.equal((await (await send(png(9, 9), 'con.png')).json()).src, 'pictures/picture.png');
  });
  await check('how large they are can be asked without fetching them', async () => {
    const { pictures } = await (await fetch(`${base}/api/manuscripts/${id}/pictures`, { headers })).json(); assert.deepEqual(pictures.find((x) => x.name === 'tall.png'), { name: 'tall.png', width: 60, height: 3000 }); assert.equal(pictures.length, 4);
  });
  await check('a picture changed or moved away by hand is seen to be, at once', async () => {
    const file = path.join(dir, 'manuscripts', id, 'pictures', 'the-lamp-2.png'), get = () => fetch(`${base}/api/manuscripts/${id}/pictures/the-lamp-2.png`, { headers }); assert.equal((await get()).headers.get('cache-control'), 'no-store');
    await fs.writeFile(file, lamp); assert.ok(Buffer.from(await (await get()).arrayBuffer()).equals(lamp)); await fs.rename(file, file + '.away'); assert.equal((await get()).status, 404); await fs.rename(file + '.away', file); assert.equal((await get()).status, 200);
  });
  await check('what is not a picture is refused, and nothing outside the folder can be asked for', async () => {
    for (const bad of [Buffer.from('<svg onload="x()"/>'), Buffer.from('hello'), lamp.subarray(0, 9)]) assert.equal((await send(bad, 'a.png')).status, 415);
    assert.equal((await send(lamp, 'a.png', 'ms-no-such')).status, 404);
    for (const name of ['gone.png', '..%2Fmanuscript.json', 'manuscript.json', '%2e%2e']) assert.ok([400, 404].includes((await fetch(`${base}/api/manuscripts/${id}/pictures/${name}`, { headers })).status), name);
  });
  await check('a photograph loses what the camera wrote about it, and keeps only which way up it is', async () => {
    const plain = withoutCameraNotes(jpeg(1)); assert.ok(!plain.includes('GPS') && plain.includes('ICC_PROFILE')); assert.deepEqual(readPicture(plain), { ext: '.jpg', mime: 'image/jpeg', width: 80, height: 60 });
    const on = withoutCameraNotes(jpeg(6)); assert.ok(!on.includes('GPS') && turned(on) && !turned(plain)); assert.deepEqual(readPicture(on), readPicture(plain)); assert.ok(withoutCameraNotes(on).equals(on)); assert.ok(withoutCameraNotes(lamp).equals(lamp));
  });
  await check('only a line of its own that names the folder is a picture', async () => {
    assert.deepEqual(pictureIn('![A [b] c](pictures/x-1.png)'), { caption: 'A [b] c', src: 'pictures/x-1.png', name: 'x-1.png', a: 2, b: 9 });
    for (const no of ['![a](https://example.org/a.png)', 'See ![a](pictures/a.png)', '![a](pictures/../a.png)', '![a](pictures/a.svg)', '![a](pictures/a.png) ![b](pictures/b.png)']) assert.equal(pictureIn(no), null, no);
    const pictures = new Map([['pictures/a.png', {}]]), kinds = (t) => parseMarkdown(t, { pictures }).blocks.map((b) => b.type);
    assert.deepEqual(kinds('One\n![a](pictures/a.png)\nTwo'), ['paragraph', 'figure', 'paragraph']); assert.deepEqual(kinds('![a](pictures/b.png)'), ['paragraph']);
    assert.deepEqual(sizeIn({ width: 9600, height: 4800 }, 5, 9), { w: 5, h: 2.5 }); assert.deepEqual(sizeIn({ width: 96, height: 96 }, 5, 9), { w: 1, h: 1 });
  });

  await check('a caption may hold a link, and only the caption is seen', async () => {
    assert.equal(pictureIn('![See [1920](https://example.org) too](pictures/a.png)').caption, 'See [1920](https://example.org) too');
    const text = 'One\n![Two](pictures/a.png)\n![Far](https://example.org/a.png)'; assert.deepEqual(hiddenIn(text).map(([a, b]) => text.slice(a, b)), ['![', '](pictures/a.png)']);
  });

  await saveManuscriptChapter(dir, id, 1, { title: 'One', text: TEXT });
  const missing = (warnings) => assert.ok(warnings.some((w) => /1 image was exported as alt text/.test(w)), JSON.stringify(warnings));

  await check('Word holds the pictures, their captions and notes, no larger than the page', async () => {
    for (const preset of ['essay', 'manuscript']) {
      const { buffer, warnings } = await exportManuscriptDocx(dir, id, { preset }), zip = new AdmZip(buffer), read = (f) => zip.readAsText(f), doc = read('word/document.xml'), rels = read('word/_rels/document.xml.rels');
      for (const f of ['word/document.xml', 'word/_rels/document.xml.rels', '[Content_Types].xml', 'word/styles.xml']) assert.equal(XMLValidator.validate(read(f)), true, f);
      const embeds = [...doc.matchAll(/r:embed="([^"]+)"/g)].map((m) => new RegExp(`Id="${m[1]}"[^>]*Target="([^"]+)"`).exec(rels)[1]); assert.equal(embeds.length, 2);
      assert.ok(zip.readFile('word/' + embeds[0]).equals(lamp)); assert.ok(zip.readFile('word/' + embeds[1]).equals(tall)); assert.match(read('[Content_Types].xml'), /Extension="png" ContentType="image\/png"/);
      assert.match(doc, /w:val="Caption"\/>[\s\S]*The lamp, [\s\S]*<w:i\/>[\s\S]*lit[\s\S]* &amp; waiting\.[\s\S]*footnoteReference/); assert.equal((doc.match(/w:val="Caption"/g) || []).length, 1);
      const [, cx, cy] = [...doc.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)][1].map(Number); assert.ok(cy <= 9 * 914400 && Math.abs(cy / cx - 50) < 1); missing(warnings);
    }
  });
  await check('an e-book holds them as figures, each file once and listed', async () => {
    const { buffer, warnings } = await exportManuscriptEpub(dir, id, {}), zip = new AdmZip(buffer), names = zip.getEntries().map((e) => e.entryName), page = zip.readAsText('OEBPS/ch001.xhtml'), opf = zip.readAsText('OEBPS/content.opf');
    assert.equal(XMLValidator.validate(page), true); assert.match(page, /<figure class="picture"><img src="pictures\/the-lamp\.png" alt="The lamp, lit &amp; waiting\."\/><figcaption>The lamp, <em>lit<\/em> &amp; waiting\.<sup/); assert.match(page, /alt=""\/><\/figure>/);
    assert.ok(zip.readFile('OEBPS/pictures/the-lamp.png').equals(lamp)); assert.equal(names.filter((n) => /pictures\//.test(n)).length, 2); assert.equal((opf.match(/href="pictures\//g) || []).length, 2); missing(warnings);
  });
  await check('the printed book holds them, whole, on their pages', async () => {
    const { html, warnings } = await buildBook(dir, id, { trimSize: '5x8' }); assert.equal((html.match(/<figure class="flow-block flow-figure"><img src="data:image\/png/g) || []).length, 2); missing(warnings);
    const sizes = [...html.matchAll(/style="width:([\d.]+)in;height:([\d.]+)in"/g)].map((m) => [+m[1], +m[2]]); assert.ok(sizes.every(([w, h]) => w <= 3.65 && h <= 4.7), JSON.stringify(sizes));
    const { buffer } = await exportManuscriptPdf(dir, id, { trimSize: '5x8' }); assert.ok((buffer.toString('latin1').match(/\/Subtype\s*\/Image/g) || []).length >= 2);
  });
  await check('Markdown brings its pictures along, by chapter or in one', async () => {
    for (const layout of ['single', 'chapters']) { const r = await exportManuscriptMarkdown(dir, id, { layout }), zip = new AdmZip(r.buffer), names = zip.getEntries().map((e) => e.entryName); assert.match(r.filename, /\.zip$/); assert.ok(names.includes('the-lamp-room/pictures/the-lamp.png') && names.some((n) => /^the-lamp-room\/[^/]+\.md$/.test(n)), names.join()); }
  });
  await check('and each of them is seen before it is saved', async () => {
    for (const format of ['pdf', 'epub', 'docx']) { const { html, policy } = await previewExport(dir, id, format, {}); assert.equal((html.match(/<img[^>]+src="data:image\/png;base64,iVBOR/g) || []).length, 2, format); assert.match(policy, /img-src data:/); }
  });
  await check('a caption that cites keeps its picture, and the note stands inside the caption', async () => {
    await fs.mkdir(path.join(dir, 'sources'), { recursive: true }); await fs.writeFile(path.join(dir, 'sources', 'melville1851.json'), JSON.stringify({ id: 'melville1851', type: 'book', title: 'The Whale', author: [{ family: 'Melville', given: 'Herman' }], issued: { 'date-parts': [[1851]] } }));
    const lines = ['![At the harbor [@melville1851, 42].](pictures/the-lamp.png)', '![“By [@melville1851, 43].”](pictures/tall.png)', '![[@melville1851]](pictures/the-lamp.png)\n[@melville1851, 44]', '> ![Held [@melville1851, 45]!](pictures/tall.png)'];
    await saveManuscriptChapter(dir, id, 1, { title: 'One', text: lines.join('\n\n') + '\n' });
    for (const citationStyle of ['chicago-note-bibliography', 'apa']) {
      const book = (await buildBook(dir, id, { trimSize: '5x8', citationStyle })).html, epub = new AdmZip((await exportManuscriptEpub(dir, id, { citationStyle })).buffer).readAsText('OEBPS/ch001.xhtml'), word = new AdmZip((await exportManuscriptDocx(dir, id, { citationStyle })).buffer).readAsText('word/document.xml');
      assert.equal((epub.match(/<figure class="picture">/g) || []).length, 4, citationStyle + ' e-book'); assert.equal((word.match(/r:embed=/g) || []).length, 4, citationStyle + ' Word'); assert.equal((book.match(/<img src="data:image\/png/g) || []).length, 4, citationStyle + ' print');
      for (const x of [book, epub, word]) assert.ok(!x.includes('](') && !x.includes('![') && !x.includes('AXCITE'), citationStyle + ': no signs left');
      if (citationStyle !== 'apa') assert.match(epub, /<figcaption>At the harbor\.<sup/); else assert.match(epub, /<figcaption>At the harbor \(Melville, 1851, p\. 42\)\./);
    }
  });
} finally { await app.close?.(); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
