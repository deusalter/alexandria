// Which other name another program gave a note while the app is open: a page that has it open goes on there, and who comes by
// the old name gets to it. It is only remembered, and not written down: a computer that finds the files afterwards does not
// know who renamed one, or when (history/renamed.mjs is of the renames that the app made itself).
import path from 'node:path';

const seen = new Map(); // the archive -> Map(a name -> { to, at, wrote })
const base = (p) => p.slice(p.lastIndexOf('/') + 1);

/**
 * One went and one came between two looks, with the very time and size it had. Of several that are alike, the one that is
 * called the same is meant. One that is not found again went nowhere, and its name does not lead to an older note.
 * before: `Map(path in the notes -> { mtimeMs, size })`, now: `[{ path, mtimeMs, size }]`.
 */
export function noticeRenames(archiveDir, before, now) {
  const here = new Set(now.map((f) => f.path)), alike = new Map();
  const of = (f) => alike.get(`${f.mtimeMs} ${f.size}`) || alike.set(`${f.mtimeMs} ${f.size}`, { gone: [], come: [] }).get(`${f.mtimeMs} ${f.size}`);
  for (const f of now) if (!before.has(f.path) && f.size) of(f).come.push(f.path);
  const key = path.resolve(archiveDir), names = seen.get(key) || new Map(), at = new Date().toISOString();
  for (const [p, f] of before) {
    if (here.has(p)) continue;
    if (f.size) of(f).gone.push(p);
    names.set(p, { to: null, at, wrote: new Date(f.mtimeMs).toISOString() });
  }
  for (const { gone, come } of alike.values()) {
    for (const to of come) {
      const alone = gone.length === 1 && come.length === 1, its = alone ? gone : gone.filter((p) => base(p) === base(to));
      if (its.length !== 1 || (!alone && come.filter((p) => base(p) === base(to)).length > 1)) continue;
      for (const [was, x] of names) if (x.to === its[0]) names.set(was, { ...x, to });
      names.set(its[0], { ...names.get(its[0]), to, at });
      names.delete(to);
    }
  }
  if (names.size) seen.set(key, names);
}

/** The last note of this name that another program took away, or null. to: its name now, null when it went nowhere. wrote: when it was last written. */
export const renamedOutside = (archiveDir, notePath) => seen.get(path.resolve(archiveDir))?.get(notePath) ?? null;
