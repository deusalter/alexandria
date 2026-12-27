// Two computers can give one number to two new chapters. When they meet, one of the two gets another number, and what you
// said to agents under the first one may have been about either. So the draft's list keeps, under `shared`, which numbers
// were lent twice: `{ "<nn>": ["<nn lent>-<6 hex>"] }`, for both chapters. What was closed under such a number closes
// both; what was opened before they met opens neither. It holds whenever a rule arrives, on whichever computer.
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../fs-atomic.mjs';
import { hashOf } from '../given-ids.mjs';
import { detectGitConflictMarkers, parseConflictFilename } from '../sync/names.mjs';

const MARK = /^(\d{2,})-[0-9a-f]{6}$/;
const NAME = 'manuscript.json';
const keyOf = (n) => String(Number(n)).padStart(2, '0');
const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const marksIn = (list) => [...new Set((Array.isArray(list) ? list : []).filter((m) => typeof m === 'string' && MARK.test(m)))].sort();

export const isChapterRef = (ref) => /^ms-[^/]+\/./i.test(ref);

/** What two lists of one draft know of shared numbers, together. */
export function joinShared(a, b) {
  const out = {};
  for (const shared of [a, b]) if (isObject(shared)) for (const nn of Object.keys(shared)) out[nn] = marksIn([...(out[nn] || []), ...marksIn(shared[nn])]);
  return Object.fromEntries(Object.keys(out).filter((nn) => out[nn].length).sort().map((nn) => [nn, out[nn]]));
}

const nameOf = (chapter) => String(chapter?.file || '').normalize('NFC').toLowerCase();

const markOf = (nn, one, other) => `${nn}-${hashOf([nameOf(one), nameOf(other)].sort()).slice(0, 6)}`;

/** What two chapters that got the number `nn` leave in `shared`, the first of them lent it and the other going on as `now`. */
export const lentTwice = (shared, nn, now, one, other) => { const marks = [...(shared[nn] || []), markOf(nn, one, other)]; return joinShared(shared, { [nn]: marks, [now]: marks }); };

/** The lists of a draft: `manuscript.json` and every other computer's beside it, two where git wrote two into one. `unread` is the text of those nobody can read now. */
export async function listsOf(dir) {
  const lists = [], unread = [], names = await fs.readdir(dir).catch(() => []);
  for (const name of names) {
    if (name !== NAME && (!name.endsWith('.json') || parseConflictFilename(name, [...names, NAME], { allowAmbiguous: true })?.originalName !== NAME)) continue;
    const text = await fs.readFile(path.join(dir, name), 'utf8').catch((err) => (err.code === 'ENOENT' ? null : ''));
    if (text === null) continue;
    const { oursText, theirsText } = detectGitConflictMarkers(text) || { oursText: text };
    try {
      const its = [oursText, theirsText].filter((x) => x !== undefined).map((x) => JSON.parse(x.replace(/^\uFEFF/, '')));
      if (!its.every(isObject)) throw new Error('not a list');
      lists.push(...its);
    } catch {
      unread.push(text);
    }
  }
  return { lists, unread, names };
}

/**
 * Of every chapter that shared a number: `ref -> { marks, from, unsure }`, `from` being the refs under which it may have been meant.
 * Until the lists of both computers are one, nobody knows which of two chapters will have the number: it is `unsure`, and
 * nothing opens it, neither what was said before nor what is said now. While a list cannot be read, that is so for all of
 * the draft, and what is closed in it closes all.
 */
export async function chaptersOfTwo(archiveDir) {
  const out = new Map();
  const root = safeResolve(archiveDir, 'manuscripts');
  for (const dir of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    const { lists, unread, names } = await listsOf(safeResolve(root, dir.name));
    const id = lists.map((meta) => meta.id).find((x) => typeof x === 'string' && x) || dir.name;
    let shared = {};
    const held = new Map(); // of each number, the files that have it
    for (const meta of lists) {
      shared = joinShared(shared, meta.shared);
      for (const c of Array.isArray(meta.chapters) ? meta.chapters : []) {
        if (!Number.isInteger(Number(c?.n)) || !nameOf(c)) continue;
        const nn = keyOf(c.n);
        held.set(nn, new Set(held.get(nn)).add(nameOf(c)));
      }
    }
    for (const [nn, marks] of Object.entries(shared)) out.set(`${id}/${nn}`, { marks, from: [...new Set(marks.map((m) => `${id}/${MARK.exec(m)[1]}`))] });
    if (lists.length > 1) for (const [nn, files] of held) if (files.size > 1) out.set(`${id}/${nn}`, { marks: [], from: [`${id}/${nn}`], ...out.get(`${id}/${nn}`), unsure: true });
    if (!unread.length) continue;
    const written = unread.flatMap((text) => [...text.matchAll(/"(ms-[^"/\s]+\/\d{2,})"/g)].map((m) => m[1]));
    const onDisk = names.map((name) => /^(\d{1,3})(?:-.*)?\.md$/i.exec(name)?.[1]).filter(Boolean).map((n) => `${id}/${keyOf(n)}`);
    const all = [...new Set([...written, ...onDisk, ...[...held.keys(), ...Object.keys(shared)].map((nn) => `${id}/${nn}`)])];
    for (const ref of all) out.set(ref, { marks: [], from: all, unsure: true });
  }
  return out;
}

/** Whether what you opened to agents is this chapter, and not the other one that had its number. */
export const isOpenedAs = (rule, chapter) => !chapter || (!chapter.unsure && JSON.stringify(marksIn(rule.shared)) === JSON.stringify(chapter.marks));
