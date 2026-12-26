// A chapter is known by where its file is in the vault. Put one in the middle of a novel, and all later files get new
// numbers: each is then another file, or stands under the name that another chapter had. So before a second move, every
// chapter is looked for by its words, and takes along what is known of it. The order you gave the chapters here stays too.
import fs from 'node:fs/promises';
import { extname, posix } from 'node:path';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { numberingOf } from '../manuscripts/chapter-numbers.mjs';

const ENOUGH = 20; // so many runs of words say whose they are; fewer are alike by chance, or by a template
const ALIKE = 0.5;

const bodyOf = (text) => String(text || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\n---[ \t]*(?:\r?\n|$)/, '').replace(/^\s*#[^\n]*/, '');
/** The words of a chapter as runs of three, without its properties and its first heading. */
function runsOf(text) {
  const words = bodyOf(text).toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+/gu) || [];
  return new Set(words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`));
}
function alike(a, b) {
  if (a.size < ENOUGH || b.size < ENOUGH) return 0;
  let both = 0;
  for (const run of a) if (b.has(run)) both++;
  return (2 * both) / (a.size + b.size);
}

/** What a file is called without its number: "04 - Bell" and "5. Bell" are Bell, and "Chapter 3" has no name of its own. */
const nameOf = (rel) => posix.basename(rel, extname(rel)).normalize('NFC').toLowerCase()
  .replace(/^(?:(?:ch(?:apter)?|part|section|scene|act|canto|letter)[\s._-]*)?\d+(?:\.\d+)*(?![\p{L}\p{N}])[\s._:-]*/u, '').trim();

const textOf = async (c) => String(c.buf ?? (await fs.readFile(c.absPath).catch(() => '')));
const isOf = (rec, msId) => rec?.action === 'manuscript' && rec.manuscriptId === msId;

/** The words of a chapter as they are here, with those of the vault that were kept beside them. Nothing for one you took away. */
async function wordsHere(archiveDir, msId, rec) {
  const read = (rel) => (rel ? fs.readFile(safeResolve(archiveDir, ...rel.split('/')), 'utf8').catch(() => '') : '');
  const meta = await readJsonIfExists(safeResolve(archiveDir, 'manuscripts', msId, 'manuscript.json'), null).catch(() => null);
  const its = rec.chapterId && meta && numberingOf(rec) === numberingOf(meta) ? meta.chapters?.find((c) => c?.id === rec.chapterId)?.file : null;
  return (await read(rec.lastConflictCopy)) || read(its ? `manuscripts/${msId}/${its}` : rec.destRelPath);
}

/**
 * Which chapter of the last move each file is: `Map(relPath -> the relPath it had)`, for those that were there under any name.
 * `files`: what is known of the vault's files. `chapters`: `[{ relPath, srcHash, buf or absPath }]`, those of the manuscript
 * `msId` now. `there`: the names of all files in the vault: one that is no chapter now is still itself. `byWords`: only those
 * that have the same words, or most of them: every novel may have a Prologue.
 */
export async function whereTheyWere(archiveDir, msId, files, chapters, there, { byWords = false } = {}) {
  const now = new Set(chapters.map((c) => c.relPath));
  const known = Object.fromEntries(Object.entries(files).filter(([rel, rec]) => isOf(rec, msId) && (now.has(rel) || !there.has(rel))));
  const wordsNow = textOf, wordsThen = (rel) => wordsHere(archiveDir, msId, known[rel]);
  const was = new Map(), free = new Set(Object.keys(known)), left = new Set(chapters);
  const pair = (c, rel) => (was.set(c.relPath, rel), free.delete(rel), left.delete(c));
  for (const c of chapters) if (known[c.relPath]?.sourceSha256 === c.srcHash) pair(c, c.relPath);
  if (!free.size || !left.size) return was;

  const read = [new Map(), new Map()];
  const runs = async (map, key, words) => map.get(key) || (map.set(key, runsOf(await words(key))), map.get(key));
  const likeness = async (c, rel) => alike(await runs(read[0], c, wordsNow), await runs(read[1], rel, wordsThen));

  // One that you went on writing where it was is that one, also when a copy of how it was lies beside it.
  for (const c of [...left]) if (free.has(c.relPath) && (await likeness(c, c.relPath)) >= ALIKE) pair(c, c.relPath);

  // The same to the letter, elsewhere. Scenes without a word yet are all alike: there only its name says which one it is.
  const same = (c) => [...free].filter((rel) => known[rel].sourceSha256 === c.srcHash);
  for (const c of [...left]) {
    const name = nameOf(c.relPath), named = name && same(c).find((rel) => nameOf(rel) === name);
    if (named) pair(c, named);
  }
  for (const c of [...left]) {
    const [first] = same(c);
    if (first && /[\p{L}\p{N}]/u.test(bodyOf(await wordsNow(c)))) pair(c, first);
  }

  // Moved, and written on since: the most alike first.
  const near = [];
  for (const c of left) for (const rel of free) {
    const n = rel === c.relPath ? 0 : await likeness(c, rel);
    if (n >= ALIKE) near.push({ c, rel, n });
  }
  for (const { c, rel } of near.sort((a, b) => b.n - a.n)) if (left.has(c) && free.has(rel)) pair(c, rel);

  if (byWords) return was;

  // Written anew: the one that was at that place, else the only one of that name whose file is gone, when
  // it had no words yet or some of them are still there: a novel can lose one Interlude and get another.
  // But when others got new numbers, a "Chapter 4" with other words is another chapter: the one that was there stays here.
  const numbersMoved = [...was].some(([rel, before]) => rel !== before);
  const another = async (c) => numbersMoved && !nameOf(c.relPath) && [await runs(read[0], c, wordsNow), await runs(read[1], c.relPath, wordsThen)].every((x) => x.size >= ENOUGH) && (await likeness(c, c.relPath)) < 0.1;
  for (const c of [...left]) if (free.has(c.relPath) && !(await another(c))) pair(c, c.relPath);
  const names = [Object.keys(known), [...now]].map((list) => Map.groupBy(list, nameOf));
  for (const c of [...left]) {
    const name = nameOf(c.relPath), [rel] = names[0].get(name) || [];
    if (name && names.every((of) => of.get(name)?.length === 1) && free.has(rel) && !now.has(rel) && (!/[\p{L}\p{N}]/u.test(bodyOf(await wordsThen(rel))) || (await likeness(c, rel)) >= 0.1)) pair(c, rel);
  }
  return was;
}

/**
 * Chapters that are in a manuscript stay in it when you choose the folder round theirs this time, or one within it, and a
 * new one joins those it lies beside: `Map(relPath -> the folder their manuscript was made from)`, for one group of files.
 */
export async function homesOf(archiveDir, vaultEntry, folder, files) {
  const homes = new Map(), made = new Map(Object.entries(vaultEntry?.manuscriptsByFolder || {}).map(([from, msId]) => [msId, from]));
  const isHere = new Map();
  for (const f of files) {
    const rec = vaultEntry?.files?.[f.relPath], msId = rec?.action === 'manuscript' && made.has(rec.manuscriptId) ? rec.manuscriptId : null;
    if (!msId) continue;
    if (!isHere.has(msId)) isHere.set(msId, await fs.access(safeResolve(archiveDir, 'manuscripts', msId, 'manuscript.json')).then(() => true, () => false));
    if (isHere.get(msId)) homes.set(f.relPath, made.get(msId));
  }
  const most = (rels) => [...Map.groupBy(rels.filter((rel) => homes.has(rel)), (rel) => homes.get(rel))].sort((a, b) => b[1].length - a[1].length)[0]?.[0];
  const all = files.map((f) => f.relPath), anyway = most(all) ?? folder;
  const beside = new Map([...Map.groupBy(all, posix.dirname)].map(([dir, rels]) => [dir, most(rels) ?? anyway]));
  for (const rel of all) if (!homes.has(rel)) homes.set(rel, beside.get(posix.dirname(rel)));
  return homes;
}

/**
 * The folder whose manuscript lies in another one by now, or null: none of its chapters is where it was, and at least half
 * of them (or of those here now) are among `chapters`, by their words. An empty Epilogue or a short dedication, which may be
 * the same in two novels, says nothing.
 */
export async function movedFolder(archiveDir, vaultEntry, chapters, { folders, there }) {
  let best = null, telling = null;
  for (const [folder, msId] of Object.entries(vaultEntry.manuscriptsByFolder || {})) {
    const its = Object.keys(vaultEntry.files).filter((rel) => isOf(vaultEntry.files[rel], msId));
    if (folders.has(folder) || !its.length || its.some((rel) => there.has(rel))) continue;
    if (!telling) {
      telling = new Set();
      for (const c of chapters) if (runsOf(await textOf(c)).size >= ENOUGH) telling.add(c.relPath);
    }
    const was = await whereTheyWere(archiveDir, msId, vaultEntry.files, chapters, there, { byWords: true });
    const met = [...was.keys()].filter((rel) => telling.has(rel)).length;
    if (met * 2 >= Math.min(its.length, telling.size) && met > (best?.met || 0)) best = { folder, met };
  }
  return best?.folder ?? null;
}

/**
 * The chapters of a draft in their order after a move. `came` are those from the vault, in the order they have there, and
 * `before` all that the draft had; `now(old)` is the entry one of these has among `came`, or null, and `place(old)` which
 * place it had in the vault at the last move. One that is only here stands behind the one it stood behind. When you put
 * them in another order here since, that one stays, and what is new comes in behind the chapter before it in the vault, or
 * at the end when it is at the end there.
 */
export function inOrder(came, before, { now, place, own }) {
  const met = before.filter((old) => now(old)), places = met.map(place);
  const yours = places.every((n) => typeof n === 'number') && places.some((n, i) => i > 0 && n < places[i - 1]);
  const order = yours ? met.map(now) : [...came];
  const behind = (entry, other) => order.splice(other ? order.indexOf(other) + 1 : 0, 0, entry);
  if (yours) came.forEach((entry, i) => order.includes(entry) || (came.slice(i).some((x) => order.includes(x)) ? behind(entry, came[i - 1]) : order.push(entry)));
  before.forEach((old, i) => {
    const entry = now(old) ? null : own(old);
    if (!entry) return;
    const prev = before.slice(0, i).findLast((x) => order.includes(now(x) || own(x)));
    behind(entry, prev && (now(prev) || own(prev)));
  });
  return order;
}

/** The parts of a draft follow one another: a chapter that came between those of another part is in that one. */
export function inParts(chapters, parts) {
  const at = (c) => (c.part == null ? -1 : parts.findIndex((p) => p?.n === c.part));
  const rank = chapters.map(at), best = [];
  rank.forEach((r, i) => {
    let prev = null;
    for (let j = 0; j < i; j++) if (rank[j] <= r && (prev === null || best[j].n > best[prev].n)) prev = j;
    best.push({ n: prev === null ? 1 : best[prev].n + 1, prev });
  });
  const stays = new Set();
  let end = null;
  best.forEach((b, i) => { if (end === null || b.n > best[end].n) end = i; });
  for (let i = end; i !== null; i = best[i].prev) stays.add(i);
  chapters.forEach((c, i) => { if (!stays.has(i)) c.part = i ? chapters[i - 1].part : chapters.find((_, j) => stays.has(j)).part; });
}
