// A book read again from the file it came from, which is kept beside it: its chapters, its pictures and its cover. It is
// taken only when it is the same book as the one that stands there, so that your marks are where they were.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { atomicWriteFile, safeResolve } from '../fs-atomic.mjs';
import { takeFromBackup } from './backups.mjs';
import { addedTo, chapterIds, chapterPlaces, coverFile, hashOf, isChapter, readChapter, tocOf } from './books.mjs';
import { isFull, isOnlineOnly, isSyncedFolder, statOrNull } from './files.mjs';

const MOST_BYTES = 1024 * 1024 * 1024;
const SAMPLE = 8;
// A saved web page is not among them: its pictures would have to be fetched again.
const FORMATS = new Set(['epub', 'mobi', 'azw3', 'pdf', 'docx', 'md', 'html', 'txt']);

const words = (data) => JSON.stringify(data.blocks.map((b) => [b.id, b.text]));

/**
 * A book read from its own file as it would come in today, beside its details as they stand: { folder, meta, ids, built }.
 * Null when there is no such file, or it is not the one the book was made from. `only`: of these kinds.
 */
export async function readOwnFile(base, dir, { inCloud = isSyncedFolder(base), only = FORMATS } = {}) {
  const folder = path.join(base, ...dir.split('/'));
  const meta = JSON.parse(await fs.readFile(path.join(folder, 'meta.json'), 'utf8'));
  const format = String(meta.sourceFormat || '').toLowerCase();
  const ids = chapterIds(meta);
  if (!only.has(format) || !ids.length) return null;
  // The words of a scanned book were read from its pages by a machine; its file has only the pages.
  if (meta.machineReading || meta.ocrProgress || await statOrNull(path.join(folder, 'ocr-state.json'))) return null;
  const names = await fs.readdir(folder);
  const kept = names.filter((n) => /^source\.[a-z0-9]+$/i.test(n));
  if (kept.length !== 1) return null;
  const stat = await statOrNull(path.join(folder, kept[0]));
  if (!stat?.isFile() || !stat.size || stat.size > MOST_BYTES || isOnlineOnly(stat, inCloud)) return null;
  const buffer = await fs.readFile(path.join(folder, kept[0]));
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  if (hashOf(meta) && hashOf(meta) !== hash) return null;
  // Pictures that lay beside such a file when it was brought in are not in it, and every paragraph after one would move.
  if ((format === 'md' || format === 'html') && /<img\b|!\[|<image\b/i.test(buffer.toString('utf8'))) return null;

  const { importBuffer } = await import('../import/index.mjs');
  const ext = path.extname(kept[0]).toLowerCase();
  const name = String(meta.sourceFilename || '').toLowerCase().endsWith(ext) ? meta.sourceFilename : kept[0];
  const built = await importBuffer(base, buffer, name, { builtOnly: true, workIdOverride: typeof meta.id === 'string' && meta.id ? meta.id : path.basename(folder) });
  return { folder, meta, ids, built };
}

/**
 * What the book's own file gives for it: a map from the paths in the archive to their bytes. Null when the file cannot be
 * read as above, or no longer gives the same book.
 */
export async function fromOwnFile(base, dir, { inCloud = isSyncedFolder(base) } = {}) {
  const own = await readOwnFile(base, dir, { inCloud });
  if (!own) return null;
  const { folder, meta, ids, built } = own;
  const made = new Map((built?.builtTexts || []).map((t) => [t.data.id, t.data]));
  if (made.size !== ids.length || !ids.every((id) => made.has(id))) return null;

  // The chapters that still stand there say whether it is read as it was then.
  const here = new Map();
  let same = 0;
  let others = 0;
  for (const file of await fs.readdir(path.join(folder, 'text')).catch(() => [])) {
    if (!isChapter(`${dir}/text/${file}`)) continue;
    const at = path.join(folder, 'text', file);
    const its = await statOrNull(at);
    if (!its || isOnlineOnly(its, inCloud)) continue;
    const chapter = readChapter(await fs.readFile(at).catch(() => Buffer.alloc(0)));
    if (!chapter || !made.has(chapter.id)) continue;
    const again = [...here.values()].includes(chapter.id); // a second copy says nothing more
    here.set(file, chapter.id);
    if (again || same + others >= SAMPLE) continue;
    if (words(chapter.data) === words(made.get(chapter.id))) same++;
    else others++;
  }
  if (others > same) return null;

  const toc = tocOf(meta);
  const place = chapterPlaces(ids, here, addedTo(meta));
  const out = new Map();
  for (const [id, data] of made) {
    const letters = toc.get(id)?.chars || [];
    if (letters.length && !letters.includes(data.chars)) continue; // not the chapter you had
    out.set(`${dir}/text/${place.get(id)}`, Buffer.from(JSON.stringify(data, null, 2) + '\n'));
  }
  for (const a of built.assets || []) out.set(`${dir}/assets/${a.filename}`, Buffer.from(a.buffer));
  const { cover } = built;
  if (cover?.buffer && !meta.coverCustom && coverFile(meta) === `cover${cover.ext.startsWith('.') ? '' : '.'}${cover.ext}` &&
    (!meta.cover.width || (meta.cover.width === cover.width && meta.cover.height === cover.height))) out.set(`${dir}/${coverFile(meta)}`, Buffer.from(cover.buffer));
  return out;
}

/** The file a book came from as it lies there now, to know whether it changed since it was tried. */
export async function ownFileStamp(base, dir) {
  const folder = path.join(base, ...dir.split('/'));
  const names = (await fs.readdir(folder).catch(() => [])).filter((n) => /^source\.[a-z0-9]+$/i.test(n)).sort();
  const stats = await Promise.all(names.map((n) => statOrNull(path.join(folder, n))));
  return names.map((n, i) => [n, stats[i]?.size, stats[i]?.mtimeMs, stats[i]?.blocks > 0].join()).join('|'); // one brought down from the cloud has the same size and time
}

/** The chapters of a book that stand in its folder, by path, and the path each belongs at. */
async function chaptersIn(base, dir) {
  const folder = path.join(base, ...dir.split('/'));
  const inCloud = isSyncedFolder(base);
  const meta = JSON.parse(await fs.readFile(path.join(folder, 'meta.json'), 'utf8'));
  const ids = chapterIds(meta);
  const here = new Map();
  const standing = new Map();
  for (const name of await fs.readdir(path.join(folder, 'text')).catch(() => [])) {
    const rel = `${dir}/text/${name}`;
    const stat = isChapter(rel) && await statOrNull(path.join(folder, 'text', name));
    if (!stat) continue;
    const bytes = isOnlineOnly(stat, inCloud) ? Buffer.alloc(0) : await fs.readFile(path.join(folder, 'text', name)).catch(() => Buffer.alloc(0));
    const id = readChapter(bytes)?.id;
    here.set(name, id);
    if (ids.includes(id)) standing.set(rel, { id, bytes, words: crypto.createHash('sha256').update(bytes).digest('hex') });
  }
  const place = chapterPlaces(ids, here, addedTo(meta));
  return { standing, placeOf: new Map(ids.map((id) => [id, `${dir}/text/${place.get(id)}`])) };
}

/** Chapters that only changed places, by the path each belongs at: they go back as they are, word for word. */
function straying({ standing, placeOf }, rels) {
  const out = new Map();
  for (const [id, rel] of placeOf) {
    const copies = [...standing.values()].filter((c) => c.id === id);
    if (rels.includes(rel) && copies.length && standing.get(rel)?.id !== id && copies.every((c) => c.words === copies[0].words)) out.set(rel, copies[0].bytes);
  }
  return out;
}

/** Without those that would write over a chapter of the same book that stands nowhere else, word for word, and does not go back to its place. */
function sparing({ standing, placeOf }, rels) {
  const given = [...rels];
  const lost = (rel) => {
    const it = standing.get(rel);
    if (!it || given.includes(placeOf.get(it.id))) return false;
    return ![...standing].some(([other, { words }]) => words === it.words && !given.includes(other));
  };
  for (let at; (at = given.findIndex(lost)) >= 0;) given.splice(at, 1);
  return given;
}
export const sparedIn = async (base, dir, rels) => sparing(await chaptersIn(base, dir), rels);

const stagingDir = (base) => safeResolve(base, '.alexandria', 'check-staging');
/** What a stopped mending left there. It is only ever a copy of what a book's own file or a backup gives. */
export const clearStaging = (base) => fs.rm(stagingDir(base), { recursive: true, force: true }).catch(() => {});

/**
 * Which of these parts the book itself can bring back: chapters that lie in another's place, and what its own file
 * gives. With `write`, they are written ready to be put in place, and a chapter brings the pictures it shows that are
 * no longer there; one that is not to be had is `lost`.
 */
export async function rebuildParts(archiveDir, { dir, rels, write = false }) {
  const base = path.resolve(archiveDir);
  const chapters = await chaptersIn(base, dir);
  const own = straying(chapters, rels);
  if (rels.some((rel) => !own.has(rel))) {
    for (const [rel, bytes] of await fromOwnFile(base, dir).catch(() => null) || []) if (!own.has(rel)) own.set(rel, bytes);
  }
  const out = [];
  const stage = path.join(stagingDir(base), crypto.randomBytes(6).toString('hex'));
  const wanted = new Set(sparing(chapters, rels.filter((rel) => own.has(rel))));
  for (const rel of write ? [...wanted] : []) {
    for (const name of (isChapter(rel) && readChapter(own.get(rel))?.pictures) || []) {
      const picture = `${dir}/assets/${name}`;
      if (!(await statOrNull(path.join(base, ...picture.split('/'))))) wanted.add(picture);
    }
  }
  for (const rel of wanted) {
    const bytes = own.get(rel);
    if (!bytes) { out.push({ rel, lost: true }); continue; }
    const file = path.join(stage, String(out.length));
    if (write) await atomicWriteFile(file, bytes);
    out.push({ rel, ...(write ? { file, put: crypto.createHash('sha256').update(bytes).digest('hex') } : {}) });
  }
  return out;
}

/**
 * Everything asked for, ready to be put in place, one book after the other: from its own file, from the backups named
 * in `from`, or its whole folder from the backup `whole`, but for what cannot be read there, and with the
 * `details` the history has, when those are newer. A book that fails gives
 * nothing, or `{ full: true }` when there was no room for it.
 */
export async function rebuildBooks(archiveDir, books) {
  const out = [];
  const stage = () => path.join(stagingDir(path.resolve(archiveDir)), crypto.randomBytes(6).toString('hex'));
  for (const { dir, rels = [], from = {}, whole, without, details } of books) {
    const made = [];
    try {
      if (whole) {
        const folder = stage();
        const files = await takeFromBackup(folder, whole, dir, null, { without });
        const newest = details && await (await import('../history/engine.mjs')).readHistoryObject(path.resolve(archiveDir), details.obj, details.sha).catch(() => null);
        if (newest) {
          await atomicWriteFile(path.join(folder, 'meta.json'), newest);
          files.find((f) => f.rel === `${dir}/meta.json`).put = crypto.createHash('sha256').update(newest).digest('hex');
        }
        out.push({ folder, files });
        continue;
      }
      const own = rels.filter((rel) => !from[rel]);
      if (own.length) made.push(...await rebuildParts(archiveDir, { dir, rels: own, write: true }));
      for (const file of new Set(Object.values(from))) made.push(...await takeFromBackup(stage(), file, dir, rels.filter((rel) => from[rel] === file), { base: path.resolve(archiveDir) }).catch((err) => { if (isFull(err)) throw err; return []; }));
      const good = new Set(await sparedIn(path.resolve(archiveDir), dir, made.map((m) => m.rel)));
      out.push(made.filter((m) => good.has(m.rel) && m === (made.find((o) => o.rel === m.rel && !o.lost) || made.find((o) => o.rel === m.rel))));
      continue;
    } catch (err) { // full, or it changed, or the backup is no longer there
      if (isFull(err)) { out.push({ full: true }); continue; }
    }
    out.push([]);
  }
  return out;
}
