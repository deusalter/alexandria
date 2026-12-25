// A note or a folder that you give another name, or put elsewhere, is still the note that a discovery was found in and that a
// conversation is about. Those name it by its place, `note:<path>`, so that is written anew. What anybody said is not touched.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, safeResolve } from '../fs-atomic.mjs';
import { updateDiscovery } from '../connections/store.mjs';
import { withArchiveLock } from '../memory/lock.mjs';

const NAMES = new Set(['ref', 'refs', 'sourceRefs', 'sourceWorks', 'workId', 'textId', 'target', 'targetRef', 'anchorRef', 'from', 'to', 'here', 'there']); // the fields that name a place

/** The same thing with the new names in it; itself when there are none. */
export function renamedIn(x, nameOf, key = '') {
  if (typeof x === 'string') return NAMES.has(key) ? nameOf(x) ?? x : x;
  if (!x || typeof x !== 'object') return x;
  let any = false; const each = (v, k) => { const now = renamedIn(v, nameOf, k); if (now !== v) any = true; return now; };
  const out = Array.isArray(x) ? x.map((v) => each(v, key)) : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, each(v, k)])); return any ? out : x;
}

/** moved: { from, to, isDir }. Returns the files that were written, below the archive. */
export async function refsFollow(archiveDir, { from, to, isDir }) {
  const nameOf = (s) => (s === `note:${from}` ? `note:${to}` : isDir && s.startsWith(`note:${from}/`) ? `note:${to}${s.slice(5 + from.length)}` : null), wrote = [];
  const those = async (folder, name, write) => {
    const dir = safeResolve(archiveDir, folder);
    for (const f of await fs.readdir(dir).catch(() => [])) {
      if (!name.test(f)) continue; const read = async () => { const raw = await fs.readFile(path.join(dir, f), 'utf8'); return raw.includes('note:') ? JSON.parse(raw) : null; };
      try { const doc = await read(); if (doc && renamedIn(doc, nameOf) !== doc) { await write(path.join(dir, f), f, read); wrote.push(`${folder}/${f}`); } } catch { /* one that cannot be read stays as it is, and the others go on */ }
    }
  };
  await those('discoveries', /^d-.*\.json$/i, (_file, f) => updateDiscovery(archiveDir, f.slice(0, -5), (d) => renamedIn(d, nameOf)));
  await those('summons', /^s-.*\.json$/i, (file, _f, read) => withArchiveLock(path.resolve(archiveDir), 'summons', async () => atomicWriteJson(file, renamedIn(await read(), nameOf))));
  return wrote;
}
