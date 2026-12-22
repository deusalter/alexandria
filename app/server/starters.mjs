// The ten public-domain books in starter-library/, offered to an empty archive and added one at a time.
// library.json corrects what the files themselves get wrong or leave out, and says how each book is bound.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importEpubBuffer } from './epub.mjs';
import { atomicWriteJson, readJsonIfExists } from './fs-atomic.mjs';
import { httpError } from './http.mjs';

const SHELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'starter-library');
const catalogue = async () => JSON.parse(await fs.readFile(path.join(SHELF, 'library.json'), 'utf8'));

let files = null; // the hash of each file → its name
const known = () => (files ??= catalogue().then(async (all) => new Map(await Promise.all(Object.keys(all).map(async (f) => [createHash('sha256').update(await fs.readFile(path.join(SHELF, f))).digest('hex'), f])))).catch((e) => { files = null; throw e; }));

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
  const { work, texts } = await importEpubBuffer(archiveDir, await fs.readFile(path.join(SHELF, file)), file);
  const metaPath = path.join(archiveDir, 'books', work.id, 'meta.json');
  const meta = { ...await readJsonIfExists(metaPath, {}), ...all[file], starter: file };
  await atomicWriteJson(metaPath, meta);
  return { work: meta, texts };
}
