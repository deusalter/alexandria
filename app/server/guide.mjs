// The guide: a short book about Alexandria, the only place that explains. Its chapters are the plain files in guide/, set as an
// EPUB when it is asked for and taken in like any other book, so it is read, marked, searched and removed like one.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importEpubBuffer } from './epub.mjs';
import { buildZip } from './export/zip.mjs';
import { atomicWriteJson, readJsonIfExists } from './fs-atomic.mjs';
import { trashWork } from './import/works.mjs';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'guide');
/** What stands on its spine. Its cloth is no other starter book's. */
const BOOK = { title: 'The Guide', short: 'The Guide', author: 'Alexandria', authorSort: 'Alexandria', edition: '', heightMm: 190, spineMm: 11, spineColor: '#1F3A5F', binding: 'cloth', kind: 'essays' };

const plain = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A paragraph: *the names of things on the screen* in italics, `keys` as they are. */
const words = (s) => plain(s).replace(/`([^`]+)`/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
/** One chapter file: { title, body, pictures }. A paragraph, a heading or a picture to each block. */
export function setChapter(text) {
  const pictures = [], blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/), title = blocks.shift().replace(/^# /, '');
  const body = blocks.map((b) => {
    const pic = /^!\[([^\]]*)\]\(([\w/.-]+)\)$/.exec(b);
    if (!pic) return `<p>${words(b.replace(/\n/g, ' '))}</p>`;
    pictures.push(pic[2]);
    return `<p><img src="${pic[2]}" alt="${plain(pic[1])}"/></p>`;
  }).join('\n');
  return { title, body, pictures };
}

async function chapters() {
  const names = (await fs.readdir(DIR)).filter((n) => /^\d\d-.*\.md$/.test(n)).sort();
  return Promise.all(names.map(async (n) => setChapter(await fs.readFile(path.join(DIR, n), 'utf8'))));
}
/** The whole book as an EPUB. The same files give the same bytes, so an edition is known by its hash. */
export async function buildGuide() {
  const all = await chapters(), pictures = [...new Set(all.flatMap((c) => c.pictures))], date = new Date(2026, 11, 1), file = (i) => `c${String(i + 1).padStart(2, '0')}.xhtml`;
  const page = (title, body) => `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en"><head><title>${plain(title)}</title></head><body>\n${body}\n</body></html>`;
  const items = all.map((_, i) => `<item id="c${i + 1}" href="${file(i)}" media-type="application/xhtml+xml"/>`).concat(pictures.map((p, i) => `<item id="p${i + 1}" href="${p}" media-type="image/${path.extname(p).slice(1).replace('jpg', 'jpeg')}"/>`));
  return buildZip([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
    { name: 'book/book.opf', data: `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">alexandria-guide</dc:identifier><dc:title>${BOOK.title}</dc:title><dc:creator>${BOOK.author}</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items.join('')}</manifest><spine>${all.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>` },
    { name: 'book/nav.xhtml', data: page(BOOK.title, `<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol>${all.map((c, i) => `<li><a href="${file(i)}">${plain(c.title)}</a></li>`).join('')}</ol></nav>`) },
    ...all.map((c, i) => ({ name: 'book/' + file(i), data: page(c.title, `<h1>${plain(c.title)}</h1>\n${c.body}`) })),
    ...await Promise.all(pictures.map(async (p) => ({ name: 'book/' + p, data: await fs.readFile(path.join(DIR, p)) }))),
  ].map((e) => ({ ...e, date })));
}

/** The guide as the first shelf draws it, before it is in the archive and after. */
export const guideFor = async (archiveDir) => ({ name: 'guide', ...BOOK, workId: (await there(archiveDir))?.id || null });

/** The guide in an archive: { id, edition }, or null. */
async function there(archiveDir) {
  const books = path.join(archiveDir, 'books');
  for (const dir of await fs.readdir(books).catch(() => [])) {
    const meta = await readJsonIfExists(path.join(books, dir, 'meta.json'), null).catch(() => null);
    if (meta?.guide) return { id: meta.id || dir, edition: meta.guide };
  }
  return null;
}

const under = new Map(); // asked for twice at once, it is added once
/** Puts it on the shelf unless it is there: { work }. A newer edition takes the place of one you have written nothing in. */
export function addGuide(archiveDir) {
  if (!under.has(archiveDir)) under.set(archiveDir, add(archiveDir).finally(() => under.delete(archiveDir)));
  return under.get(archiveDir);
}
const marked = async (archiveDir, id) => (await fs.readFile(path.join(archiveDir, 'notes', id + '.jsonl'), 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; })).trim() !== '';
async function add(archiveDir) {
  const have = await there(archiveDir), metaOf = (id) => path.join(archiveDir, 'books', id, 'meta.json');
  const bytes = await buildGuide(), edition = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  if (have && (have.edition === edition || await marked(archiveDir, have.id))) return { work: await readJsonIfExists(metaOf(have.id), null) };
  if (have) await trashWork(archiveDir, have.id);
  const { work } = await importEpubBuffer(archiveDir, bytes, 'the-guide.epub', { workIdOverride: have?.id }); // your place in it and links to it stay good
  const meta = { ...await readJsonIfExists(metaOf(work.id), {}), ...BOOK, guide: edition };
  await atomicWriteJson(metaOf(work.id), meta);
  return { work: meta };
}
