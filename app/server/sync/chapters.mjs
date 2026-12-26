// The list of a draft's chapters (`manuscript.json`), when two computers have written it apart. It is written with every save,
// so this happens whenever you wrote on both. Every chapter stays whose words are there: one that came on either computer
// stands behind the one it stood behind, and two that got the same number are two, the second under the next free one.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, copyToTrash } from '../fs-atomic.mjs';
import { MAX_CHAPTER_N, formatChapterId, formatChapterKey, hashBytes, lastNumberIn, listDiskChapterNs, manuscriptDir } from '../manuscripts/paths.mjs';
import { namesOf, withNames } from '../manuscripts/chapter-names.mjs';
import { joinShared, lentTwice } from '../manuscripts/shared-numbers.mjs';
import { listTrashedChapterNs, trashedChapters } from '../manuscripts/trash.mjs';

const PATIENCE_MS = 10 * 60 * 1000;
const given = (x) => x !== undefined && x !== null && x !== '' && !(Array.isArray(x) && !x.length);
const filled = (older, newer) => ({ ...older, ...Object.fromEntries(Object.entries(newer).filter(([key, value]) => given(value) || !given(older[key]))) });
const nameOf = (chapter) => String(chapter?.file || '').normalize('NFC').toLowerCase();
const day = (chapter) => String(chapter?.lastEdited || '');
const chaptersOf = (meta) => (Array.isArray(meta.chapters) ? meta.chapters : []).filter((c) => c && Number.isInteger(Number(c.n)) && typeof c.file === 'string' && c.file);
const plain = (title) => String(title || '').trim().toLowerCase();

/** The later of two lists last; the same on both computers. */
function inOrder(a, b) {
  const rank = (meta) => `${chaptersOf(meta).map(day).sort().at(-1) || ''} ${JSON.stringify(meta)}`;
  return rank(a) <= rank(b) ? [a, b] : [b, a];
}

/** One chapter as two lists have it: as the one that knows the words that are there, else the later one; with the title of the one that gave it another (`named`). */
function oneChapter(older, newer, rev, named) {
  const knows = (c) => c.rev && c.rev === rev;
  const [less, more] = knows(older) && !knows(newer) ? [newer, older] : [older, newer], out = filled(less, more);
  if (named && given(named.title)) out.title = named.title;
  const former = [...new Set([less, more].flatMap((c) => [...(Array.isArray(c.formerFiles) ? c.formerFiles : []), c.file]))].filter((name) => typeof name === 'string' && nameOf({ file: name }) !== nameOf(out));
  if (former.length) out.formerFiles = former;
  return out;
}

/** The parts of a draft are known by their titles, and count from 1. One that has another title on each is one when they hold a chapter in common. */
function bothParts(older, newer) {
  const list = (meta) => (Array.isArray(meta.parts) ? meta.parts : []).filter((p) => p && typeof p === 'object');
  const held = (meta, n) => chaptersOf(meta).filter((c) => c.part === n).map(nameOf), one = (x, y) => !x.length || !y.length || x.some((name) => y.includes(name));
  const parts = list(newer).map((p) => ({ ...p })), numbers = new Map();
  for (const p of list(older)) {
    const its = parts.find((x) => plain(x.title) === plain(p.title)) || parts.find((x) => x.n === p.n && !list(older).some((y) => plain(y.title) === plain(x.title)) && one(held(older, p.n), held(newer, x.n)));
    if (its) { numbers.set(p.n, its.n); continue; }
    const n = Math.max(0, ...parts.map((x) => Number(x.n) || 0)) + 1;
    parts.push({ ...p, n });
    numbers.set(p.n, n);
  }
  return { parts, numbers };
}

/** The list, or null while the words of a chapter have not come yet. */
export async function bothDrafts(base, id, a, b, { patient = true } = {}) {
  const named = a.ownNames || b.ownNames;
  const [older, newer] = inOrder(a, b).map((meta) => (named ? withNames(meta) : meta)), dir = manuscriptDir(base, id), revs = new Map();
  for (const name of await fs.readdir(dir)) if (/\.md$/i.test(name)) revs.set(name.normalize('NFC').toLowerCase(), hashBytes(await fs.readFile(path.join(dir, name))));
  const trash = await trashedChapters(base, id), { parts, numbers } = bothParts(older, newer);
  const revOf = (c) => revs.get(nameOf(c)), here = (c) => revs.has(nameOf(c)), was = (x, c) => (Array.isArray(c.formerFiles) ? c.formerFiles : []).some((name) => nameOf({ file: name }) === nameOf(x));
  const mine = chaptersOf(newer).map((c) => ({ ...c })), theirs = chaptersOf(older).map((c) => (numbers.has(c.part) ? { ...c, part: numbers.get(c.part) } : { ...c }));
  const out = [], pairs = new Map(); // of each chapter of the older list, where it stands in the new one
  let late = false;
  const stays = (c) => {
    if (here(c)) {
      if (trash.get(nameOf(c))?.has(revOf(c))) late = true; // it was thrown away on the other computer, and its file is just going
      return true;
    }
    if (trash.has(nameOf(c))) return false;
    late = true; // its file is still on the way
    return true;
  };
  for (const c of mine) {
    const other = theirs.find((x) => !pairs.has(x) && nameOf(x) !== nameOf(c) && Number(x.n) === Number(c.n));
    // One of them has another title since: the file it had before is going, or is gone.
    if (other && here(other) && here(c) && (was(other, c) || was(c, other))) late = true;
    const alike = theirs.find((x) => !pairs.has(x) && nameOf(x) === nameOf(c)) || (other && (here(other) && here(c) ? revOf(other) === revOf(c) : was(other, c) || was(c, other)) ? other : null);
    if (alike) {
      const file = here(alike) && (!here(c) || was(c, alike)) ? alike : c, named = was(c, alike) === was(alike, c) ? null : was(c, alike) ? alike : c, one = oneChapter(alike, c, revOf(file), named);
      const entry = { ...one, file: file.file, n: c.n, id: c.id || formatChapterId(id, c.n) };
      // Each computer may have given it a name of its own: then it has both, and is open when both are.
      const also = [...new Set([...namesOf(newer, c), ...namesOf(older, alike)])].filter((x) => x !== namesOf(newer, entry)[0]);
      if (also.length && (entry.own || named)) entry.also = also;
      if (Array.isArray(entry.formerFiles)) entry.formerFiles = [...new Set([...entry.formerFiles, alike.file, c.file])].filter((name) => nameOf({ file: name }) !== nameOf(entry));
      if (!here(entry)) late = true;
      out.push(entry);
      pairs.set(alike, entry);
    } else if (stays(c)) out.push(c);
  }
  const extra = theirs.filter((c) => !pairs.has(c) && stays(c));
  if (late && patient) return null;
  // Two under one number: the one whose file has the first name keeps it, on both computers.
  // Its new number is one that no chapter has or had, also none that you put into the folder yourself.
  let next = Math.max(lastNumberIn(a), lastNumberIn(b), ...(await listDiskChapterNs(dir)), ...(await listTrashedChapterNs(base, id))) + 1;
  let shared = joinShared(older.shared, newer.shared);
  const clash = (c) => out.find((x) => Number(x.n) === Number(c.n));
  for (const c of [...extra].sort((x, y) => (nameOf(x) < nameOf(y) ? -1 : 1))) {
    const other = clash(c);
    if (other) {
      const second = nameOf(c) < nameOf(other) ? other : c;
      if (next > MAX_CHAPTER_N) return null;
      // What you said to agents of either stays said of both.
      const [was, now] = [Number(second.n), next].map(formatChapterKey);
      shared = lentTwice(shared, was, now, c, other);
      Object.assign(second, { n: next, id: formatChapterId(id, next) });
      next += 1;
    }
    const before = theirs.slice(0, theirs.indexOf(c)).reverse().map((x) => pairs.get(x)).find(Boolean);
    if (before && !given(c.part) && given(before.part)) c.part = before.part;
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, c);
    pairs.set(c, c);
  }
  // The chapters of a part stand together, and those of none before the first.
  const inPart = [...new Set(out.map((c) => c.part ?? null))].sort((x, y) => (x === null ? -1 : y === null ? 1 : 0)).flatMap((n) => out.filter((c) => (c.part ?? null) === n));
  const meta = { ...filled(older, newer), parts, chapters: inPart, nextN: next, ...(Object.keys(shared).length ? { shared } : {}) };
  if (out.every((c) => typeof c.words === 'number')) meta.words = out.reduce((sum, c) => sum + c.words, 0);
  return meta;
}

/** Makes the draft's list right. False while something has not come yet. */
export async function settleDraft(base, file, mine, theirs, id, copyName) {
  if (theirs.id !== id || (mine && mine.id !== id)) return false;
  if (!mine) {
    await atomicWriteJson(file, theirs);
    return true;
  }
  const since = copyName ? (await fs.stat(path.join(path.dirname(file), copyName))).ctimeMs : 0;
  const both = await bothDrafts(base, id, mine, theirs, { patient: Date.now() - since < PATIENCE_MS });
  if (!both) return false;
  if (JSON.stringify(both) === JSON.stringify(mine)) return true;
  await copyToTrash(base, file);
  await atomicWriteJson(file, both);
  return true;
}
