// A note or a folder that you give another name, or put elsewhere, is still the note that a discovery was found in and that a
// conversation is about. Those name it by its place, `note:<path>`, so that is written anew. What anybody said is not touched.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, safeResolve } from '../fs-atomic.mjs';
import { invalidateDiscoveryCache } from '../connections/store.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { followAtlasFolderRename } from '../graph-places.mjs';
import { updateStateKey } from '../writes.mjs';

const NAMES = new Set(['ref', 'refs', 'sourceRefs', 'sourceWorks', 'workId', 'textId', 'target', 'targetRef', 'anchorRef', 'from', 'to', 'here', 'there']); // the fields that name a place

/** The same thing with the new names in it; itself when there are none. */
export function renamedIn(x, nameOf, key = '') {
  if (typeof x === 'string') return NAMES.has(key) ? nameOf(x) ?? x : x;
  if (!x || typeof x !== 'object') return x;
  let any = false; const each = (v, k) => { const now = renamedIn(v, nameOf, k); if (now !== v) any = true; return now; };
  const out = Array.isArray(x) ? x.map((v) => each(v, key)) : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, each(v, k)])); return any ? out : x;
}

const called = (rel) => path.posix.basename(rel).replace(/\.(?:md|markdown|txt)$/i, ''), folderOf = (rel) => (path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel));

const foldCase = process.platform === 'win32' || process.platform === 'darwin';
const sameSeg = (a, b) => (foldCase ? a.toLowerCase() === b.toLowerCase() : a === b);
const startsSeg = (s, prefix) => (foldCase ? s.toLowerCase().startsWith(prefix.toLowerCase()) : s.startsWith(prefix));

/** moved: { from, to, isDir }. Returns the files that were written, below the archive. */
export async function refsFollow(archiveDir, { from, to, isDir, filing }) {
  const mapPath = (rel) => {
    if (filing) return filing.has(rel) ? filing.get(rel) : null;
    if (sameSeg(rel, from)) return to;
    if (isDir && startsSeg(rel, `${from}/`)) return `${to}${rel.slice(from.length)}`;
    return null;
  };
  const nameOf = (s) => {
    if (s.startsWith('note:')) {
      const mapped = mapPath(s.slice(5));
      return mapped ? `note:${mapped}` : null;
    }
    if (s.startsWith('note-folder:')) {
      const mapped = mapPath(s.slice('note-folder:'.length));
      return mapped ? `note-folder:${mapped}` : null;
    }
    return null;
  };
  const wrote = [];
  /** A passage of a discovery says what its note is called, and in which folder it is; a title that the note gives itself stays. */
  const passages = (doc) => (Array.isArray(doc.nodes) ? { ...doc, nodes: doc.nodes.map((n) => {
    const now = typeof n?.ref === 'string' && nameOf(n.ref); if (!now || !now.startsWith('note:')) return n; const [was, is] = [n.ref.slice(5), now.slice(5)];
    return { ...n, ...(n.title === called(was) ? { title: called(is) } : {}), ...(n.folder === folderOf(was) ? { folder: folderOf(is) } : {}) };
  }) } : doc);
  for (const [folder, name, lock] of [['discoveries', /^d-.*\.json$/i, 'connections'], ['summons', /^s-.*\.json$/i, 'summons']]) {
    const dir = safeResolve(archiveDir, folder), files = (await fs.readdir(dir).catch(() => [])).filter((f) => name.test(f)); if (!files.length) continue;
    await withArchiveLock(path.resolve(archiveDir), lock, async () => {
      for (const f of files) {
        try {
          const file = path.join(dir, f), raw = await fs.readFile(file, 'utf8'); if (!raw.includes('note:') && !raw.includes('note-folder:')) continue;
          const doc = JSON.parse(raw), now = renamedIn(doc, nameOf); if (now === doc) continue;
          await atomicWriteJson(file, renamedIn(passages(doc), nameOf)); wrote.push(`${folder}/${f}`);
        } catch { /* one that cannot be read stays as it is, and the others go on */ }
      }
      if (folder === 'discoveries' && wrote.length) invalidateDiscoveryCache(archiveDir); // read anew when they are asked for
    });
  }
  if (isDir && from && to) {
    if (await followAtlasFolderRename(archiveDir, from, to).catch(() => false)) wrote.push('state.json');
  }
  const noteDraftPrefix = 'human-memory:note:';
  const folderDraftPrefix = 'human-memory:note-folder:';
  const moveSlotMap = (cur) => {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return cur;
    let changed = false;
    const next = {};
    const moved = [];
    for (const [k, v] of Object.entries(cur)) {
      let dest = null;
      if (k.startsWith(noteDraftPrefix)) {
        const mapped = nameOf(`note:${k.slice(noteDraftPrefix.length)}`);
        if (mapped && mapped.startsWith('note:')) dest = noteDraftPrefix + mapped.slice(5);
      } else if (isDir && from && to && k.startsWith(folderDraftPrefix)) {
        const f = k.slice(folderDraftPrefix.length);
        if (f === from) dest = folderDraftPrefix + to;
        else if (f.startsWith(`${from}/`)) dest = folderDraftPrefix + to + f.slice(from.length);
      }
      if (dest && dest !== k) {
        changed = true;
        moved.push([dest, v]);
      } else {
        next[k] = v;
      }
    }
    if (!changed) return cur;
    for (const [k, v] of moved) next[k] = v;
    return next;
  };
  const draftMoved = await updateStateKey(archiveDir, 'ask.drafts', moveSlotMap).catch(() => null);
  const failedMoved = await updateStateKey(archiveDir, 'ask.failed', moveSlotMap).catch(() => null);
  if ((draftMoved?.changed || failedMoved?.changed) && !wrote.includes('state.json')) wrote.push('state.json');
  return wrote;
}
