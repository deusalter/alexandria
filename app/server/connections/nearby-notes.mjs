// For the writer alone. Closed notes can be shown to their writer. Nothing
// returned here is permission to use the passage in a request to an agent.
import fs from 'node:fs/promises';
import { readJob } from '../read-jobs.mjs';
import { ensureNoteIndexReady, getArchiveWriteGen, noteIndexDbPath, notesRootDir } from '../notes/index-db.mjs';
import { assertNoSymlinkEscape, validateRelPath } from '../notes/store.mjs';
import { chaptersOfTwo } from '../manuscripts/shared-numbers.mjs';
import { agentAccess } from '../notes/privacy.mjs';
import { exclusionsForAgents, matchExclusion } from '../memory/privacy.mjs';

// total_changes sees this connection's updates, data_version sees other
// connections, and the archive generation covers changes before indexing.
function revision(dir, db) {
  return [getArchiveWriteGen(dir), db.prepare('SELECT total_changes() AS n').get().n,
    db.prepare('PRAGMA data_version').get().data_version].join('/');
}

async function current(root, row) {
  try {
    const rel = validateRelPath(row.path);
    if (rel !== row.path) return false;
    const file = await assertNoSymlinkEscape(root, rel);
    const stat = await fs.lstat(file);
    return stat.isFile() && row.size === stat.size && row.mtime === Math.round(stat.mtimeMs);
  } catch {
    return false;
  }
}

export async function nearbyNotes(archiveDir, { text, ref, limit = 5, signal }) {
  signal?.throwIfAborted();
  if (typeof text !== 'string' || !text.trim() || typeof ref !== 'string' || !ref.trim()) return [];
  limit = Math.min(5, Math.floor(Number(limit)));
  if (!(limit > 0)) return [];
  ref = ref.trim();
  if (ref.startsWith('note:')) {
    const source = ref.slice(5).replace(/\.(md|markdown|txt)#.*$/i, '.$1');
    try {
      ref = 'note:' + validateRelPath(source);
    } catch { return []; }
  }
  const { db } = await ensureNoteIndexReady(archiveDir);
  const version = revision(archiveDir, db);
  const rows = await readJob(archiveDir, {
    kind: 'nearby', file: noteIndexDbPath(archiveDir), text: text.slice(0, 32768), ref, limit,
  }, { signal });
  if (!rows.length) return [];
  const valid = await Promise.all(rows.map(row => current(notesRootDir(archiveDir), row)));
  signal?.throwIfAborted();

  // Re-read the rules last, in the server. No awaits between the privacy
  // decision and returning the result. Discard it if the index was replaced.
  // Read the number history before the final rules, even if a chapter
  // rule was only just added. Two chapters can share the same old number.
  const draft = ref.startsWith('ms-');
  const chapters = draft ? await chaptersOfTwo(archiveDir) : null;
  const rules = await exclusionsForAgents(archiveDir);
  signal?.throwIfAborted();
  try {
    if (version !== revision(archiveDir, db)) return [];
  } catch { return []; } // the archive closed during the file checks
  const access = agentAccess(rules);
  const chapter = ref.split(':')[0];
  const privateSource = ref.startsWith('note:') ? !access(ref.slice(5)).allowed
    : !draft || Boolean(chapters.get(chapter)?.unsure || matchExclusion(rules, chapter, {}, { chapters })
      || matchExclusion(rules, ref, {}, { chapters }));
  return rows.filter((_, i) => valid[i]).map(({ path, title, excerpt, score, terms }) => ({
    ref: 'note:' + path, title, excerpt, score, terms, closed: privateSource || !access(path).allowed,
  }));
}
