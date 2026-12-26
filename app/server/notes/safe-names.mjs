// A Mac and Linux let a note be called "What is time?". Windows does not, and an archive goes from one computer to another:
// such a note has the nearest name that all of them take, and a link by the old one finds it.

const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i;

function safeName(name) {
  let safe = name;
  if (/[<>:"|?*\x00-\x1f]/.test(name)) safe = name.replace(/[<>:"|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/ (\.[^. ]+)$/, '$1');
  if (safe !== name && /^(?:\.|$)/.test(safe)) safe = 'Untitled' + safe;
  return safe.replace(RESERVED, '$&_');
}

/** The same path, with a name for each folder and file that every computer takes. One that they all take stays as it is. */
export const safePath = (rel) => rel.split('/').map(safeName).join('/');

/**
 * Puts on each file of a vault where among the notes it goes, `at`: the same path, unless a name in it had to change. Two
 * never go to one place. `known`: what came in earlier moves, which stays where it is.
 */
export function placeAmongNotes(files, known = {}) {
  const key = (rel) => rel.normalize('NFC').toLowerCase();
  const taken = new Set(files.filter((f) => safePath(f.relPath) === f.relPath).map((f) => key(f.relPath)));
  const others = files.filter((f) => safePath(f.relPath) !== f.relPath);
  const before = (f) => (known[f.relPath]?.action === 'notes' && known[f.relPath].destRelPath?.startsWith('memory/notes/') ? known[f.relPath].destRelPath.slice('memory/notes/'.length) : null);
  for (const f of files) f.at = f.relPath;
  for (const f of others) if (before(f)) taken.add(key((f.at = before(f))));
  for (const f of others) {
    if (before(f)) continue;
    const safe = safePath(f.relPath), stem = f.ext && safe.toLowerCase().endsWith(f.ext) ? safe.slice(0, -f.ext.length) : safe;
    f.at = safe;
    for (let n = 2; taken.has(key(f.at)); n++) f.at = `${stem}, ${n}${safe.slice(stem.length)}`;
    taken.add(key(f.at));
  }
}
