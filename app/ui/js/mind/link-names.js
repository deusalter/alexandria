/* The names that are offered after "[[", in a note and on a day. */
import { ask, isNote, lastNotes, stem } from './folders.js';

/** → Promise of [{ label, where, insert }] for the notes these words fit. but: the note you are in, which does not name itself. */
export async function noteNames(q, but = null) {
  // Nothing typed yet: the notes you were in last, and if there are none, the first by name.
  const last = q.trim() ? [] : (await lastNotes().catch(() => [])).filter(x => x.path !== but);
  const l = last.length ? { notes: last } : await ask('/api/notes/list', { q, limit: 40 }).catch(() => ({ notes: [] }));
  const all = (l.notes || []).filter(x => isNote(x.path)),
    same = x => x.shared || all.some(y => y !== x && stem(y.path).toLowerCase() === stem(x.path).toLowerCase()); // then the folder says which
  return all
    .filter(x => x.path !== but)
    .slice(0, 8)
    .map(x => ({
      label: x.title || stem(x.path),
      where: (x.folder || '').split('/').pop(),
      insert: same(x) && x.folder ? `${x.folder}/${stem(x.path)}|${stem(x.path)}` : stem(x.path),
    }));
}
