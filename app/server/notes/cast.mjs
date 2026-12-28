// A folder of characters: who is in it, with the picture their note has, what they are, and how much of your writing
// leads to them. Read from the list of notes alone; nothing is written, and no picture is fetched from anywhere.
import { ensureNoteIndexReady, getCachedLookup, resolveLinkTarget } from './index-db.mjs';
import { validateRelPath } from './store.mjs';

const MOST = 1000,
  TOP = 40; // lines of a note in which its first picture is one of the person
const CALLED = /^(?:the )?(?:main |minor |side )?(?:characters?|people|cast|persons?|personae|dramatis personae|personnages|personajes|personagens|personaggi|figuren|charaktere|personen)$/i,
  TAG = /^(?:.*\/)?(?:characters?|persons?|people|protagonist|antagonist)$/i;
const PICTURE = ['portrait', 'picture', 'image', 'photo', 'avatar', 'cover', 'banner'],
  IS = ['role', 'occupation', 'profession', 'job', 'does', 'archetype'],
  KIND = ['type', 'kind', 'category', 'class'];

const json = (s, or) => {
  try {
    return JSON.parse(s) ?? or;
  } catch {
    return or;
  }
};
/** The first words a property has, whatever its letters are written in. */
function said(properties, names) {
  const own = new Map(Object.entries(properties).map(([k, v]) => [k.toLowerCase(), v]));
  for (const name of names) {
    const v = [own.get(name)].flat(3).find((x) => typeof x === 'string' && x.trim());
    if (v) return v.trim();
  }
  return '';
}
/** The file a property names, as it is written and as an address says it: [[Face.png]], ![](Face.png) or Face.png. An address in the web is none. */
function fileIn(value) {
  const wiki = /^!?\[\[([^\]|#]+)[^\]]*\]\]$/.exec(value),
    link = /^!?\[[^\]]*\]\(\s*(?:<([^>]+)>|(.+?))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)$/.exec(value),
    target = (wiki?.[1] || link?.[1] || link?.[2] || value).trim();
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(target)) return [];
  try {
    return [target, decodeURIComponent(target)];
  } catch {
    return [target];
  }
}

/** The picture of the one a note is about: (row of the note, with its path and frontmatter_json) → the path of the picture, or null. */
export function faces(archiveDir, db) {
  const kinds = db.prepare('SELECT kind FROM files WHERE path = ?'),
    isPicture = (path) => !!path && kinds.get(path)?.kind === 'image',
    shown = db.prepare(
      `SELECT l.resolved_path AS path FROM links l JOIN files f ON f.path = l.resolved_path
       WHERE l.source_path = ? AND f.kind = 'image' AND l.line <= ? ORDER BY l.line, l.id LIMIT 1`,
    );
  let lookup; // Only a named picture in the properties needs the link resolver.
  return (r) => {
    const properties = r.properties || json(r.frontmatter_json, {}),
      named = fileIn(said(properties, PICTURE))
        .filter(Boolean)
        .map((target) => resolveLinkTarget(lookup ||= getCachedLookup(archiveDir, db), { target }, r.path).resolvedPath)
        .find(isPicture),
      head = JSON.stringify(properties, null, 1).split('\n').length; // about as many lines as its properties take
    return named || shown.get(r.path, head + TOP)?.path || null;
  };
}

/** all: also when it is no folder of characters; otherwise that one has no notes.
    → { cast, notes: [{ path, title, opening, is, picture, from }] }. cast: this is a folder of characters by its name, or
    by what most of its notes say they are. from: how many of your other notes lead there; those with most stand first. */
export async function getCast(archiveDir, folder, { all = false } = {}) {
  const at = validateRelPath(folder);
  const { db } = await ensureNoteIndexReady(archiveDir);
  const inside = at + '/',
    rows = db
      .prepare(
        `SELECT path, folder, title, opening, tags_json, frontmatter_json FROM files
         WHERE kind IN ('markdown', 'text') AND substr(path, 1, ?) = ? ORDER BY path LIMIT ?`,
      )
      .all(inside.length, inside, MOST)
      .map((r) => ({ ...r, properties: json(r.frontmatter_json, {}) }));
  const isOne = (r) => json(r.tags_json, []).some((t) => TAG.test(t)) || TAG.test(said(r.properties, KIND)),
    here = rows.filter((r) => r.folder === at),
    cast = rows.length > 1 && (CALLED.test(at.split('/').pop()) || (here.length > 1 && here.filter(isOne).length * 2 >= here.length));
  if (!cast && !all) return { cast, notes: [] };
  const face = faces(archiveDir, db),
    leads = db.prepare('SELECT COUNT(DISTINCT source_path) AS n FROM links WHERE resolved_path = ? AND source_path <> ?');
  const notes = rows.map((r) => ({
    path: r.path,
    title: r.title,
    opening: r.opening,
    is: said(r.properties, IS),
    picture: face(r),
    from: leads.get(r.path, r.path).n,
  }));
  notes.sort((a, b) => b.from - a.from || a.title.localeCompare(b.title));
  return { cast, notes };
}
