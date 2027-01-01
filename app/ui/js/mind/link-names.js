/* The names that are offered after "[[", in a note and on a day. */
import { ask, isNote, lastNotes, stem } from './folders.js';

/** → Promise of [{ label, where, insert }] for the notes these words fit. but: the note you are in, which does not name itself. */
export async function noteNames(q, but = null) {
  const typed = String(q || '').trim();
  if (typed.includes('#')) return [];
  // Nothing typed yet: the notes you were in last, and if there are none, the first by name.
  if (!typed) {
    const last = (await lastNotes().catch(() => [])).filter(x => x.path !== but);
    const l = last.length ? { notes: last } : await ask('/api/notes/list', { q: '', limit: 40 }).catch(() => ({ notes: [] }));
    const all = (l.notes || []).filter(x => isNote(x.path)),
      same = x => x.shared || all.some(y => y !== x && stem(y.path).toLowerCase() === stem(x.path).toLowerCase());
    return all
      .filter(x => x.path !== but)
      .slice(0, 8)
      .map(x => ({
        label: x.title || stem(x.path),
        where: (x.folder || '').split('/').pop(),
        insert: same(x) && x.folder ? `${x.folder}/${stem(x.path)}|${stem(x.path)}` : stem(x.path),
      }));
  }
  // Typed words: look at names only (title, other names, folder), never at bodies.
  const l = await ask('/api/notes/list', { q: typed, names: 1, limit: 40 }).catch(() => null);
  if (!l) return []; // not known whether a note has this name: nothing is offered, least of all a new one
  const all = (l.notes || []).filter(x => isNote(x.path)),
    same = x => x.shared || all.some(y => y !== x && stem(y.path).toLowerCase() === stem(x.path).toLowerCase()); // then the folder says which
  const norm = s => String(s || '').normalize('NFC').toLowerCase();
  const selfExact = Boolean(
    but &&
      all.some(
        x =>
          x.path === but &&
          (norm(stem(x.path)) === norm(typed) ||
            norm(x.title) === norm(typed) ||
            norm(x.path.replace(/\.md$/i, '')) === norm(typed)),
      ),
  );
  const found = all
    .filter(x => x.path !== but)
    .slice(0, 8)
    .map(x => ({
      label: x.title || stem(x.path),
      where: (x.folder || '').split('/').pop(),
      insert: same(x) && x.folder ? `${x.folder}/${stem(x.path)}|${stem(x.path)}` : stem(x.path),
      folderOnly: Boolean(x.folderOnly),
    }));
  const hasNameMatch = found.some(x => !x.folderOnly);
  if (!hasNameMatch) {
    if (selfExact) return found;
    return [{ label: `New note: ${typed}`, where: '', insert: typed, isNew: true }, ...found.slice(0, 7)];
  }
  return found;
}
