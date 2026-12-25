// What an earlier version of this app left out of a book that is still on the shelf: until 23 December 2026 a preface that
// stood in one file with the contents went with them. The file the book came from is kept beside it, so what is lacking can
// be read there. It is added as a chapter of its own, once for each book, and nothing that is there changes: no chapter, no
// number, no mark. Only what that version never brought is added; a chapter you took out stays out. A title page, or a
// word on the edition, is not.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { chapterIds, isChapter, readChapter } from '../check/books.mjs';
import { isOnlineOnly, isSyncedFolder } from '../check/files.mjs';
import { readOwnFile } from '../check/rebuild.mjs';
import { atomicWriteFile, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { naturalSort } from '../sync/pages.mjs';
import { countTextWords, withWorkLock } from './common.mjs';

const SEEN = ['.alexandria', 'left-out.json'];   // which books were looked at: a cache, for looking again gives the same
const VERSION = 1, SOME_WORDS = 100, MOST = 26;   // a title page is not worth a chapter in a book you know
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const parse = (buf) => { try { return JSON.parse(buf.toString('utf8')); } catch { return null; } };
const folderOf = (base, dir) => path.join(base, ...dir.split('/'));

/** The paragraphs of a chapter that are long enough to be known by. */
const known = (data) => new Set([...(data.blocks || []).map((b) => b.text), ...(data.footnotes || []).flatMap((f) => f.paragraphs || [])]
  .map((s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).filter((s) => s.length >= 20));
const wordsOf = (data) => (data.blocks || []).filter((b) => b.kind !== 'h').reduce((n, b) => n + countTextWords(b.text), 0);

/** The chapters of a book as they lie there, in the order they are read, or null when one of them cannot be read. */
async function chaptersOf(folder, ids) {
  const out = [];
  for (const file of (await fs.readdir(path.join(folder, 'text'))).filter((f) => isChapter(`books/x/text/${f}`)).sort(naturalSort)) {
    const chapter = readChapter(await fs.readFile(path.join(folder, 'text', file)));
    if (!chapter) return null;
    if (ids.includes(chapter.id)) out.push({ file, id: chapter.id, n: chapter.data.n, known: known(chapter.data) });   // another is a copy, or was being added when the app was closed
  }
  return out.length === ids.length ? out : null;
}

/** The same chapter under another id: its paragraphs, its notes and what leads to them. */
function called(it, from, to, key = '') {
  if (typeof it === 'string') return /^(?:id|block|fn)$/.test(key) && (it === from || it.startsWith(from + ':')) ? to + it.slice(from.length) : it;
  if (Array.isArray(it)) return it.map((x) => called(x, from, to, key));
  return it && typeof it === 'object' ? Object.fromEntries(Object.entries(it).map(([k, x]) => [k, called(x, from, to, k)])) : it;
}

/** Whether every file of a book is on this computer, and not only its name. */
async function isHere(base, folder) {
  const inCloud = isSyncedFolder(base);
  for (const [dir, is] of [[folder, /^source\./i], [path.join(folder, 'text'), /\.json$/i]])
    for (const name of (await fs.readdir(dir)).filter((n) => is.test(n))) if (isOnlineOnly(await fs.lstat(path.join(dir, name)), inCloud)) return false;
  return true;
}

/**
 * What one book lacks: { dir, meta (the hash of its details), texts: [{ file, after, before, data }], assets }; null when
 * that is nothing, undefined when it cannot be said today.
 */
export async function findLeftOut(base, dir) {
  const folder = folderOf(base, dir), was = await fs.readFile(path.join(folder, 'meta.json'));
  if (parse(was)?.addedLater) return null;
  if (!await isHere(base, folder)) return undefined;
  const own = await readOwnFile(base, dir, { only: new Set(['epub']) }), built = own?.built?.builtTexts || [];
  if (!built.some((t) => t.leftOut)) return null;
  const here = await chaptersOf(own.folder, own.ids); if (!here) return undefined;
  const everything = new Set(here.flatMap((c) => [...c.known]));
  // Where each chapter of the file stands in the book: the one that has most of its paragraphs.
  const at = built.map((t) => { const mine = known(t.data); let best = -1, most = 0; here.forEach((c, i) => { const n = [...mine].filter((x) => c.known.has(x)).length; if (n > most) { most = n; best = i; } }); return best; });
  const texts = [], taken = new Set([...own.ids]), slug = own.meta.id.replace(/^w-/, '');
  built.forEach((t, i) => {
    const mine = known(t.data);
    if (!t.leftOut || t.data.matter === 'back' || !mine.size || wordsOf(t.data) < SOME_WORDS || [...mine].some((x) => everything.has(x))) return;
    const next = at.slice(i + 1).find((x) => x >= 0) ?? here.length, last = at.slice(0, i).findLast((x) => x >= 0) ?? -1;
    if (last >= next || (last < 0 && next >= here.length)) return;   // not the order the book is in
    const place = texts.length && texts.at(-1).next === next ? texts.at(-1).place : next - 1, before = here[place], stem = before ? /^(\d+)\.json$/.exec(before.file)?.[1] : '000', letter = texts.filter((x) => x.place === place).length;
    if (!stem || letter >= MOST || (!before && here[0].file <= '000.json')) return;
    let k = 1; while (taken.has(`t-${slug}-pre-${k}`)) k++;
    const id = `t-${slug}-pre-${k}`; taken.add(id);
    texts.push({ place, next, file: `${stem}${String.fromCharCode(97 + letter)}.json`, after: before?.id || null, before: here[next]?.id || null, data: { ...called(t.data, t.data.id, id), n: before?.n || 0 } });
  });
  if (!texts.length) return null;
  const shown = new Set(texts.flatMap((t) => readChapter(Buffer.from(JSON.stringify(t.data)))?.pictures || []));
  return { dir, meta: sha(was), texts: texts.map(({ place, next, ...t }) => t), assets: (own.built.assets || []).filter((a) => shown.has(a.filename)).map((a) => ({ name: a.filename, buffer: a.buffer })) };
}

/** Looks at a few books that were not looked at before, or at these: { found, more, unsure }. `skip`: not at those. */
export async function lookForLeftOut(archiveDir, { few = 8, dirs = null, skip = [] } = {}) {
  const base = path.resolve(archiveDir), file = path.join(base, ...SEEN), kept = parse(await fs.readFile(file).catch(() => Buffer.from(''))), seen = kept?.version === VERSION ? kept.books : {};
  const found = [], unsure = [], books = dirs || (await fs.readdir(path.join(base, 'books'), { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => `books/${e.name}`);
  let looked = 0, more = false;
  for (const dir of books) {
    const meta = parse(await fs.readFile(path.join(folderOf(base, dir), 'meta.json')).catch(() => Buffer.from(''))), key = meta?.sourceHash || 'none';
    if (!dirs && (seen[dir] === key || skip.includes(dir) || !meta || meta.addedLater || meta.sourceFormat !== 'epub')) continue;
    if (looked++ >= few) { more = true; break; }
    const it = await findLeftOut(base, dir).catch(() => undefined);
    if (it) found.push(it); else if (it === null) seen[dir] = key; else unsure.push(dir);
  }
  if (looked && !dirs) await atomicWriteFile(file, JSON.stringify({ version: VERSION, books: Object.fromEntries(Object.entries(seen).filter(([dir]) => books.includes(dir))) }) + '\n');
  return { found, more, unsure };
}

/** Puts an entry into the contents: before the chapter that comes next, and over the part that begins with it. */
function listed(toc, entry, before, after) {
  const has = (n, id) => n?.textId === id || (n?.children || []).some((c) => has(c, id)), first = (n, id) => n.textId === id || (!n.textId && n.children?.length > 0 && first(n.children[0], id));
  const go = (nodes, depth) => {
    const i = before ? nodes.findIndex((n) => has(n, before)) : -1;
    if (i < 0) { const j = after ? nodes.findLastIndex((n) => has(n, after)) : -1; return j < 0 ? (after ? [...nodes, { ...entry, depth }] : [{ ...entry, depth }, ...nodes]) : nodes.toSpliced(j + 1, 0, { ...entry, depth }); }
    return first(nodes[i], before) ? nodes.toSpliced(i, 0, { ...entry, depth }) : nodes.with(i, { ...nodes[i], children: go(nodes[i].children, depth + 1) });
  };
  return go(toc, 0);
}
const unlisted = (toc, ids) => toc.filter((n) => !ids.has(n.textId)).map((n) => (n.children ? { ...n, children: unlisted(n.children, ids) } : n));
const written = (meta) => JSON.stringify(meta, null, 2) + '\n';

/** Adds to a book what was found of it. False when the book is no longer as it was looked at. */
export async function addLeftOut(archiveDir, { dir, meta: hash, texts, assets }) {
  const base = path.resolve(archiveDir), folder = folderOf(base, dir), file = path.join(folder, 'meta.json');
  return withWorkLock(path.resolve(folder), async () => {
    const was = await fs.readFile(file).catch(() => null); if (!was || sha(was) !== hash) return false;
    const meta = parse(was), ids = chapterIds(meta), brought = []; let toc = Array.isArray(meta.toc) ? meta.toc : null;
    for (const a of assets) {
      const to = path.join(folder, 'assets', path.basename(a.name));
      if (await fs.stat(to).catch(() => null)) continue;
      await fs.mkdir(path.dirname(to), { recursive: true }); await atomicWriteFile(to, Buffer.from(a.buffer)); brought.push(path.basename(a.name));
    }
    for (const { file: name, before, after, data } of texts) {
      await atomicWriteFile(path.join(folder, 'text', name), JSON.stringify(data, null, 2) + '\n');
      const i = before ? ids.indexOf(before) : -1; ids.splice(i < 0 ? ids.length : i, 0, data.id);
      if (toc?.length) toc = listed(toc, { label: data.title, textId: data.id, chars: data.chars }, before, after);
    }
    // The details come last: until they name it, a chapter that was only half added is none.
    await atomicWriteFile(file, written({ ...meta, textIds: ids, ...(toc ? { toc } : {}), addedLater: { texts: texts.map((t) => ({ id: t.data.id, title: t.data.title, file: t.file })), ...(brought.length ? { pictures: brought } : {}) } }));
    return true;
  });
}

function bookFolder(base, workId) {
  const books = safeResolve(base, 'books'), folder = safeResolve(books, String(workId || ''));
  if (path.dirname(folder) !== books) throw httpError(400, 'Invalid work id.');
  return folder;
}

/** Takes it away again. The chapters go to the trash, and the book is not asked a second time. */
export async function takeLeftOut(archiveDir, workId) {
  const base = path.resolve(archiveDir), folder = bookFolder(base, workId), file = path.join(folder, 'meta.json');
  return withWorkLock(path.resolve(folder), async () => {
    const meta = parse(await fs.readFile(file).catch(() => Buffer.from(''))), added = meta?.addedLater?.texts || [];
    if (!added.length) throw httpError(404, 'Nothing was added to this book.');
    const ids = new Set(added.map((t) => t.id));
    await atomicWriteFile(file, written({ ...meta, textIds: chapterIds(meta).filter((id) => !ids.has(id)), ...(Array.isArray(meta.toc) ? { toc: unlisted(meta.toc, ids) } : {}), addedLater: { texts: [] } }));
    for (const t of added) if (/^\d+[a-z]\.json$/.test(t.file)) await moveToTrash(base, path.join(folder, 'text', t.file));
    for (const name of meta.addedLater.pictures || []) if (name === path.basename(name)) await moveToTrash(base, path.join(folder, 'assets', name));
    return { ok: true };
  });
}

/** The book is asked again, after you took back that you took it away. */
export async function askAgain(archiveDir, workId) {
  const folder = bookFolder(path.resolve(archiveDir), workId), file = path.join(folder, 'meta.json');
  return withWorkLock(path.resolve(folder), async () => {
    const meta = parse(await fs.readFile(file).catch(() => Buffer.from('')));
    if (!meta?.addedLater || meta.addedLater.texts?.length) throw httpError(404, 'Nothing was taken out of this book.');
    const { addedLater, ...rest } = meta; await atomicWriteFile(file, written(rest));
  });
}

/** It could not be had this time: it stays taken out, as you left it. */
export async function leaveOut(archiveDir, workId) {
  const folder = bookFolder(path.resolve(archiveDir), workId), file = path.join(folder, 'meta.json');
  return withWorkLock(path.resolve(folder), async () => {
    const meta = parse(await fs.readFile(file).catch(() => Buffer.from('')));
    if (meta && !meta.addedLater) await atomicWriteFile(file, written({ ...meta, addedLater: { texts: [] } }));
  });
}
