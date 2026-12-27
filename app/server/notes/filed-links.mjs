// Filing leaves the words in Markdown alone. Read the old addresses from the
// signed moves in the bindings, including when the entire index is rebuilt.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';

const lower = s => s.normalize('NFC').toLowerCase();
const current = new WeakMap();
export const filed = db => current.get(db);
export async function readFiled(dir, db) {
  const home = safeResolve(dir, 'manuscripts'), moved = new Map(), before = new Map();
  for (const e of await fs.readdir(home, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || !/^ms-[a-z0-9-]+$/i.test(e.name)) continue;
    const doc = await readJsonIfExists(safeResolve(home, e.name, 'belongs.json')).catch(() => null);
    if (!Array.isArray(doc?.putAway)) continue;
    for (const step of doc.putAway) {
      if (step?.back || !Array.isArray(step?.moves)) continue;
      for (const m of step.moves) {
        if (typeof m?.from !== 'string' || typeof m.to !== 'string' || !m.to.startsWith(path.posix.dirname(m.from) + '/') || path.posix.basename(m.to) !== path.posix.basename(m.from)) continue;
        moved.set(lower(m.from), m);
        moved.set(lower(m.from.replace(/\.(?:md|markdown)$/i, '')), m);
        before.set(m.to, m.from);
      }
    }
  }
  current.set(db, moved.size ? { moved, before } : null);
}

export function filedTarget(lookup, target, source) {
  if (!lookup.filed || !target) return null;
  const { moved, before } = lookup.filed;
  const prior = before.get(source), was = prior && !lookup.byPath.has(prior) ? prior : source;
  const raw = target.trim().replace(/\\/g, '/'), relative = path.posix.join(path.posix.dirname(was), raw);
  const direct = key => lookup.byPathLower.get(key) || lookup.byPathNoExtLower.get(key);
  for (const p of /^\.\.?\//.test(raw) ? [relative] : [raw.replace(/^\/+/, ''), relative]) {
    const key = lower(p), real = direct(key);
    if (real) return was !== source && p === relative ? real : null;
    const m = moved.get(key);
    if (m && !lookup.byPath.has(m.from) && lookup.byPath.has(m.to)) return m.to;
  }
  return null;
}

// Replaying a move after an interruption must not sign it twice.
export async function signFiling(dir, { project, roots, step }) {
  const { manuscriptDir, withManuscriptLock } = await import('../manuscripts/paths.mjs');
  await withManuscriptLock(dir, project, async () => {
    const file = safeResolve(manuscriptDir(dir, project), 'belongs.json');
    const doc = await readJsonIfExists(file, { folders: roots, showFirst: false });
    const steps = doc.putAway ?? [], index = steps.findIndex(s => s.id === step.id);
    if (index < 0) steps.push(step);
    else if (step.back || step.returned) steps[index] = step;
    else return;
    await atomicWriteJson(file, { ...doc, putAway: steps });
  });
}
