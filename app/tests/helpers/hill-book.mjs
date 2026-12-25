// A small made-up e-book with its contents and its preface in one file, and that book as the app brought it in before
// 23 December 2026, when such a preface was left out with the contents (what it wrote then, copied from that version).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';

const LEAF = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); LEAF.writeUInt32BE(300, 16); LEAF.writeUInt32BE(120, 20);   // one of a single dot is left out
export const FOR = 'For the people of the valley, who kept the road.';
export const ROAD = 'The road over the hill was old, and the people of the valley kept it, each family its own part, from one spring to the next.';
export const WATER = 'Water comes down on both sides of the hill, and nobody has ever said to whom it belongs before it reaches the first garden.';
export const WHY = ['This book was written because nobody else would write it, and because the road will not be there much longer for anybody to walk.',
  'What is said here of the stones was told to me by those who laid them, or by their children, and where two of them told it differently both are given.',
  'I have measured every wall myself, in the dry months, and the numbers are in feet. Where a wall has fallen since, the reader will find the hill as it was, which is all that a book can do for a hill.',
  'My thanks go to the family at the upper mill, who lent me a room, a table and, for two winters, their only lamp.'];

/** The file it came in. */
export function hillFile() {
  const zip = new AdmZip(), add = (name, text) => zip.addFile(name, Buffer.from(text, 'utf8')), link = (to, said) => `<p><a href="${to}">${said}</a></p>`;
  const files = { 'for.xhtml': `<p>${FOR}</p>`, 'front.xhtml': `<h2 id="contents">Contents</h2>${link('stones.xhtml', 'On Stones')}${link('water.xhtml', 'On Water')}<h2>Preface</h2>${WHY.map((p) => `<p>${p}</p>`).join('')}<p><img src="leaf.png" alt="A leaf"/></p>`, 'stones.xhtml': `<h2>On Stones</h2><p>${ROAD}</p>`, 'water.xhtml': `<h2>On Water</h2><p>${WATER}</p>` }, names = Object.keys(files);
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('book.opf', `<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">hill</dc:identifier><dc:title>The Hill</dc:title><dc:creator>A. Maker</dc:creator><dc:language>en</dc:language></metadata>
    <manifest>${names.map((n, i) => `<item id="f${i}" href="${n}" media-type="application/xhtml+xml"/>`).join('')}<item id="pic" href="leaf.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
    <spine toc="ncx">${names.map((_, i) => `<itemref idref="f${i}"/>`).join('')}</spine><guide><reference type="toc" title="Contents" href="front.xhtml#contents"/></guide></package>`);
  add('toc.ncx', `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>${[['For the valley', 'for.xhtml'], ['On Stones', 'stones.xhtml'], ['On Water', 'water.xhtml']].map(([label, src], i) => `<navPoint id="n${i}" playOrder="${i + 1}"><navLabel><text>${label}</text></navLabel><content src="${src}"/></navPoint>`).join('')}</navMap></ncx>`);
  zip.addFile('leaf.png', LEAF);
  for (const n of names) add(n, `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>The Hill</title></head><body>${files[n]}</body></html>`);
  return zip.toBuffer();
}

/** Puts the book into an archive as that version left it. Its own words stand there, not what today's importer makes of them. */
export async function hillAsBefore(archive) {
  const buffer = hillFile(), dir = path.join(archive, 'books', 'w-the-hill'), text = (n, title, words, said) => ({ id: `t-the-hill-${n}`, workId: 'w-the-hill', n, title, short: title, matter: 'body', depth: 0, tocPath: [title], form: 'prose', words, chars: said.length, blocks: [{ id: `t-the-hill-${n}:1`, n: 1, kind: 'p', text: said, type: 'para' }], footnotes: [] });
  const texts = [text(1, 'For the valley', 10, FOR), text(2, 'On Stones', 26, ROAD), text(3, 'On Water', 24, WATER)];
  await fs.mkdir(path.join(dir, 'text'), { recursive: true }); await fs.mkdir(path.join(dir, 'assets'), { recursive: true });
  for (const [i, t] of texts.entries()) await fs.writeFile(path.join(dir, 'text', `00${i + 1}.json`), JSON.stringify(t, null, 2) + '\n');
  await fs.writeFile(path.join(dir, 'assets', '001-leaf.png'), LEAF); await fs.writeFile(path.join(dir, 'source.epub'), buffer);
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({
    id: 'w-the-hill', title: 'The Hill', short: 'The Hill', author: 'A. Maker', authorSort: 'Maker, A.', year: null, yearLabel: '', language: 'English', originalLanguage: 'English', dir: 'ltr', kind: 'novel', subjects: [], tags: [], collections: [], motifs: [], acquired: '2026-12-22', lastOpened: null, status: 'unread', progress: 0, timesRead: 0, note: '', edition: 'EPUB', sourceFormat: 'epub', sourceFilename: 'the-hill.epub',
    sourceHash: crypto.createHash('sha256').update(buffer).digest('hex'), fingerprint: 'the hill::a maker', pages: 20, format: 'slim paperback', spineColor: '#354659', heightMm: 205, spineMm: 8, rights: 'public domain', quotable: true, startTextId: 't-the-hill-1',
    toc: texts.map((t) => ({ label: t.title, textId: t.id, chars: t.chars, depth: 0 })), textIds: texts.map((t) => t.id), addedAt: '2026-12-22T18:28:48.117Z',
  }, null, 2) + '\n');
  return { dir, id: 'w-the-hill' };
}
