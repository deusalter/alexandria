// Two computers can give one number to two new chapters. When they meet, one of the two gets another number, and what you
// said to agents under the first one may have been about either. So the draft's list keeps, under `shared`, which numbers
// were lent twice: `{ "<nn>": ["<nn lent>-<6 hex>"] }`, for both chapters. What was closed under such a number closes
// both; what was opened before they met opens neither. It holds whenever a rule arrives, on whichever computer.
import fs from 'node:fs/promises';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';

const MARK = /^(\d{2,})-[0-9a-f]{6}$/;
const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const marksIn = (list) => [...new Set((Array.isArray(list) ? list : []).filter((m) => typeof m === 'string' && MARK.test(m)))].sort();

export const isChapterRef = (ref) => /^ms-[^/]+\/./i.test(ref);

/** What two lists of one draft know of shared numbers, together. */
export function joinShared(a, b) {
  const out = {};
  for (const shared of [a, b]) if (isObject(shared)) for (const nn of Object.keys(shared)) out[nn] = marksIn([...(out[nn] || []), ...marksIn(shared[nn])]);
  return Object.fromEntries(Object.keys(out).filter((nn) => out[nn].length).sort().map((nn) => [nn, out[nn]]));
}

/** Of every chapter that shared a number: `ref -> { marks, from }`, `from` being the refs under which it may have been meant. */
export async function chaptersOfTwo(archiveDir) {
  const out = new Map();
  const root = safeResolve(archiveDir, 'manuscripts');
  for (const dir of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    const meta = await readJsonIfExists(safeResolve(root, dir.name, 'manuscript.json'), null).catch(() => null);
    const id = typeof meta?.id === 'string' && meta.id ? meta.id : dir.name;
    for (const [nn, marks] of Object.entries(joinShared(meta?.shared))) out.set(`${id}/${nn}`, { marks, from: [...new Set(marks.map((m) => `${id}/${MARK.exec(m)[1]}`))] });
  }
  return out;
}

/** Whether what you opened to agents is this chapter, and not the other one that had its number. */
export const isOpenedAs = (rule, chapter) => !chapter || JSON.stringify(marksIn(rule.shared)) === JSON.stringify(chapter.marks);
