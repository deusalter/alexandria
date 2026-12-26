// The ten public-domain books in starter-library/, offered to an empty archive and added one at a time.
// library.json corrects what the files themselves get wrong or leave out, and says how each book is bound.
import { createHash } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importEpubBuffer } from './epub.mjs';
import { atomicWriteJson, readJsonIfExists } from './fs-atomic.mjs';
import { httpError } from './http.mjs';

const DEV_SHELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'starter-library');

export function resolveStarterLibraryPath({
  envDir = process.env.ALEXANDRIA_STARTER_LIBRARY,
  resourcesPath = process.resourcesPath,
  devDir = DEV_SHELF,
  existsSync = fsSync.existsSync,
} = {}) {
  if (typeof envDir === 'string' && envDir.trim()) {
    const custom = path.resolve(envDir.trim());
    if (existsSync(path.join(custom, 'library.json'))) return custom;
  }
  if (typeof resourcesPath === 'string' && resourcesPath.trim()) {
    const packaged = path.join(path.resolve(resourcesPath.trim()), 'starter-library');
    if (existsSync(path.join(packaged, 'library.json'))) return packaged;
  }
  return devDir;
}

const shelfDir = () => resolveStarterLibraryPath();
const catalogue = async () => JSON.parse(await fs.readFile(path.join(shelfDir(), 'library.json'), 'utf8'));

let files = null; // the hash of each file → its name
let filesShelf = null;
const known = () => {
  const dir = shelfDir();
  if (files && filesShelf === dir) return files;
  filesShelf = dir;
  files = catalogue()
    .then(async (all) => new Map(await Promise.all(Object.keys(all).map(async (f) => [createHash('sha256').update(await fs.readFile(path.join(dir, f))).digest('hex'), f]))))
    .catch((e) => {
      files = null;
      filesShelf = null;
      throw e;
    });
  return files;
};

/** Which of them are in the archive, however they came there: a map from file name to work id. */
async function added(archiveDir) {
  const books = path.join(archiveDir, 'books'), out = new Map(), byHash = await known();
  for (const dir of await fs.readdir(books).catch(() => [])) {
    const meta = await readJsonIfExists(path.join(books, dir, 'meta.json'), null).catch(() => null);
    const file = meta && (meta.starter || byHash.get(meta.sourceHash));
    if (file) out.set(file, meta.id || dir);
  }
  return out;
}

/** [{ name, title, short, author, authorSort, translator, year, yearLabel, heightMm, spineMm, spineColor, kind, pages, workId }], oldest first. */
export async function listStarters(archiveDir) {
  const have = await added(archiveDir);
  return Object.entries(await catalogue()).map(([file, b]) => ({
    name: file.replace(/\.epub$/, ''), title: b.title, short: b.short, author: b.author, authorSort: b.authorSort, translator: b.translator, year: b.year, yearLabel: b.yearLabel,
    heightMm: b.heightMm, spineMm: b.spineMm, spineColor: b.spineColor, kind: b.kind, pages: b.pages, workId: have.get(file) || null,
  })).sort((a, b) => a.year - b.year);
}

/** What a book is opened at before you have it: as much of it as a tall window shows, letter for letter, from this chapter on (a poem may be over sooner than the page). What only leads elsewhere, its notes and the printed pages, is left out. */
export function firstPage(chapters, from) {
  const out = []; let room = 3200;
  for (const chapter of chapters.slice(chapters.findIndex((t) => endOf(t) === from))) {
    if (room <= 0) break; const blocks = []; out.push({ text: endOf(chapter), title: chapter.title, label: chapter.label, blocks });
    for (const { id, n, fn, refs, page, pageLabel, pageBreaks, ...block } of chapter.blocks) { if (room <= 0) break; blocks.push(block); room -= (block.text || '').length + 40 * ((block.text || '').split('\n').length - 1); }
  }
  return out;
}
const endOf = (t) => /(?:pre-)?\d+$/.exec(t.id)[0];
/** Those of the ten: { name: [{ text: the end of the chapter's id, title, label, blocks }, …] }. scripts/first-pages.mjs writes them. */
export const firstPages = async () => readJsonIfExists(path.join(shelfDir(), 'first-pages.json'), {});

const under = new Map(); // archive and book → the adding that is under way, so that two requests add one book
/** Adds one. One that is there already is answered, not added again. */
export function addStarter(archiveDir, name) {
  const key = archiveDir + '\n' + name;
  if (!under.has(key)) under.set(key, add(archiveDir, name).finally(() => under.delete(key)));
  return under.get(key);
}
async function add(archiveDir, name) {
  const file = name + '.epub', all = await catalogue();
  if (!Object.hasOwn(all, file)) throw httpError(404, 'There is no such book here.');
  const have = (await added(archiveDir)).get(file);
  if (have) return { work: await readJsonIfExists(path.join(archiveDir, 'books', have, 'meta.json'), null), texts: [] };
  const { work, texts } = await importEpubBuffer(archiveDir, await fs.readFile(path.join(shelfDir(), file)), file);
  const metaPath = path.join(archiveDir, 'books', work.id, 'meta.json');
  const meta = { ...await readJsonIfExists(metaPath, {}), ...all[file], starter: file };
  await atomicWriteJson(metaPath, meta);
  return { work: meta, texts };
}
