// The guide: a short book about Alexandria, the only place that explains. Its chapters are the plain files in guide/, set as an
// EPUB when it is asked for and taken in like any other book, so it is read, marked, searched and removed like one.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { passageIn } from './import/place-marks.mjs';
import { importEpubBuffer } from './epub.mjs';
import { buildZip } from './export/zip.mjs';
import { atomicWriteFile, atomicWriteJson, readJsonIfExists } from './fs-atomic.mjs';
import { VERSION } from './version.mjs';
import { archiveQueueKey, enqueueWrite } from './writes.mjs';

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
  return Promise.all(names.map(async (n) => ({ name: n.slice(3, -3), ...setChapter(await fs.readFile(path.join(DIR, n), 'utf8')) })));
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

/** The words of a paragraph set above, and where they are italic or a key. */
function read(html) {
  const out = { kind: 'p', text: '' }, open = {}, as = { i: 'em', b: 'strong' }, sign = { amp: '&', lt: '<', gt: '>', quot: '"' };
  for (const [, end, tag, entity, plainly] of html.matchAll(/<(\/?)([ib])>|&(amp|lt|gt|quot);|([^<&]+)/g)) if (!tag) out.text += entity ? sign[entity] : plainly; else if (end) (out[as[tag]] ||= []).push([open[tag], out.text.length]); else open[tag] = out.text.length;
  return out;
}
/** Its first chapter, as firstPage() in starters.mjs gives those of the ten. */
export async function guideOpens() { const [{ title, body }] = await chapters(); return [{ text: '1', title, blocks: [...body.matchAll(/^<p>(?!<img)(.*)<\/p>$/gm)].map(([, html]) => read(html)) }]; }

/** The guide as the first shelf draws it, before it is in the archive and after. newer: there is one, and yours stays as you changed it. */
export async function guideFor(archiveDir) {
  const have = await there(archiveDir), all = await chapters(), long = all.reduce((n, c) => n + c.body.split(/\s+/).length, 0);
  return { name: 'guide', ...BOOK, pages: Math.ceil(long / 300), chapterCount: all.length, workId: have?.id || null, newer: !!have && !have.later && have.edition !== (await edition()).name && await changed(archiveDir, have) };
}

const bookDir = (archiveDir, id) => path.join(archiveDir, 'books', id);
const later = (a, b) => { const [x, y] = [a, b].map((v) => String(v || '0').split('.').map((n) => parseInt(n, 10) || 0)), i = [0, 1, 2].find((n) => (x[n] || 0) !== (y[n] || 0)); return i !== undefined && x[i] > y[i]; };
/** The guide in an archive: { id, edition, said, later }, or null. later: it came with a later app, on another of your computers. */
async function there(archiveDir) {
  for (const dir of await fs.readdir(path.join(archiveDir, 'books')).catch(() => [])) {
    const meta = await readJsonIfExists(path.join(bookDir(archiveDir, dir), 'meta.json'), null).catch(() => null);
    if (meta?.guide) return { id: meta.id || dir, edition: meta.guide, said: meta.guideText, later: later(meta.guideApp, VERSION) };
  }
  return null;
}
async function edition() {
  const bytes = await buildGuide();
  return { bytes, name: createHash('sha256').update(bytes).digest('hex').slice(0, 12) };
}
const chapterFiles = async (archiveDir, id) => { const dir = path.join(bookDir(archiveDir, id), 'text'); return Promise.all((await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort().map((n) => fs.readFile(path.join(dir, n), 'utf8'))); };
const said = async (archiveDir, id) => createHash('sha256').update((await chapterFiles(archiveDir, id)).join('\n')).digest('hex').slice(0, 12);
/** Whether somebody has written in the files of its chapters since they were put there. */
const changed = async (archiveDir, have) => await said(archiveDir, have.id).catch(() => '') !== have.said;
const blocksOf = async (archiveDir, id) => (await chapterFiles(archiveDir, id)).map((t) => JSON.parse(t)).sort((a, b) => a.n - b.n);

const under = new Map(); // asked for twice at once, it is added once
/** Puts it on the shelf unless it is there: { work, chapters, newer?, moved? }. A newer edition takes the place of the older one, and your
    marks stay at their words. If you have changed its files, yours stays as it is, until you ask for the new one beside it. */
export function addGuide(archiveDir, { beside = false } = {}) {
  if (!under.has(archiveDir)) under.set(archiveDir, add(archiveDir, beside).finally(() => under.delete(archiveDir)));
  return under.get(archiveDir);
}
async function add(archiveDir, beside) {
  let have = await there(archiveDir);
  const now = await edition(), metaOf = (id) => path.join(bookDir(archiveDir, id), 'meta.json'), order = (await chapters()).map((c) => c.name);
  const answer = async (id, more = {}) => { const work = await readJsonIfExists(metaOf(id), null); return { work, chapters: Object.fromEntries((work?.toc || []).slice(0, order.length).map((t, i) => [order[i], t.textId])), ...more }; };
  if (have && (have.later || have.edition === now.name)) return answer(have.id);
  if (have && await changed(archiveDir, have)) {
    if (!beside) return answer(have.id, { newer: true });
    const { guide, guideText, guideApp, ...meta } = await readJsonIfExists(metaOf(have.id), {}); // from now on it is a book like any other
    if (meta.title === BOOK.title) meta.title = BOOK.title + ', as you changed it';
    await atomicWriteJson(metaOf(have.id), meta); have = null;
  }
  const before = have && await blocksOf(archiveDir, have.id);
  const { work } = await importEpubBuffer(archiveDir, now.bytes, 'the-guide.epub', { ...(have ? { replaceWorkId: have.id } : {}), onBeforeWrite: (meta) => Object.assign(meta, BOOK, { guide: now.name }) });
  await atomicWriteJson(metaOf(work.id), { ...await readJsonIfExists(metaOf(work.id), {}), guideText: await said(archiveDir, work.id), guideApp: VERSION });
  return answer(work.id, before ? { moved: await follow(archiveDir, work.id, before, await blocksOf(archiveDir, work.id)) } : {});
}

/** Takes your marks along to the new edition, each to its words. One whose words are gone is kept with them, in the chapter it was in.
    Returns where every paragraph went, for the bookmarks and the place you were at, which the window keeps: { old id: new id }. */
async function follow(archiveDir, id, before, after) {
  // A chapter that has another name now is the one that says the most of the same paragraphs, before it is the one in the same place.
  const same = (t, x) => x.blocks.filter((b) => b.text && t.blocks.some((o) => o.text === b.text)).length, home = (t) => after.find((x) => x.title === t.title)
    || after.map((x) => [same(t, x), x]).filter(([n]) => n).sort((a, b) => b[0] - a[0])[0]?.[1] || after[Math.min(before.indexOf(t), after.length - 1)], went = {};
  for (const t of before) {
    const to = home(t), all = [to, ...after.filter((x) => x !== to)].flatMap((x) => x.blocks); went[t.id] = to.id;
    for (const b of t.blocks) went[b.id] = (all.find((x) => x.text && x.text === b.text) || likest(b, to.blocks) || to.blocks[0]).id;
  }
  const file = path.join(archiveDir, 'notes', id + '.jsonl');
  await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const lines = (await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; })).split(/\r?\n/).filter((l) => l.trim());
    let locate;
    const kept = lines.map((line) => {
      let a; try { a = JSON.parse(line); } catch { return line; }
      if (a.further) {
        locate ||= passageIn(after);
        const next = locate(a, went);
        if (!next) return JSON.stringify({ ...a, waits: 'gone' });
        const { waits, ...mark } = a;
        return JSON.stringify({ ...mark, ...next, ...(a.block && { block: next.target }) });
      }
      const at = [a.target, a.block, a.textId].find((x) => went[x]); if (!at) return line;
      const to = after.find((t) => t.id === went[a.textId]) || after.find((t) => went[at].startsWith(t.id)), all = [...to.blocks.filter((b) => b.id === went[at]), ...to.blocks, ...after.flatMap((t) => t.blocks)];
      const found = a.quote ? all.find((b) => b.text?.includes(a.quote)) : null;
      if (!found) return JSON.stringify({ ...a, textId: to.id, target: to.id, targetType: 'text', ...(a.block ? { block: to.id } : {}) });
      const start = found.text.startsWith(a.quote, a.start) ? a.start : found.text.indexOf(a.quote), text = after.find((t) => t.blocks.includes(found));
      return JSON.stringify({ ...a, textId: text.id, target: found.id, targetType: 'block', ...(a.block ? { block: found.id } : {}), start, end: start + a.quote.length });
    });
    if (kept.join() !== lines.join()) await atomicWriteFile(file, kept.join('\n') + '\n', 'utf8');
  });
  return went;
}
/** The paragraph that says most of the same words, if it says half of them. */
function likest(b, all) {
  const bag = (s) => new Set(String(s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu)), mine = bag(b.text); let best = null, most = mine.size / 2;
  for (const x of all) { const n = [...bag(x.text)].filter((w) => mine.has(w)).length; if (n > most) { most = n; best = x; } }
  return best;
}
