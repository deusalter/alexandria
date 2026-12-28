// Keep dated runs and retired material together. Unfold the largest working
// branch first, keeping a folder's loose notes under its own name.
const old = /^(archive|old|trash|superseded|scrapped|backup)/i;
const dated = /^\d{4}[-_.]\d{2}[-_.]\d{2}/;
const leaf = path => path.split('/').pop();
const newest = (a,b) => b.mtime_ms - a.mtime_ms || a.path.localeCompare(b.path);

export function planningIndex(rows, folders) {
  const roots = [...folders].sort((a,b) => b.length - a.length);
  const seen = new Set(), recent = [], forest = new Map();
  const skills = new Set(rows.filter(n => /^skill\.md$/i.test(leaf(n.path))).map(n => n.folder));
  for (const note of [...rows].sort(newest)) {
    const opening = note.opening?.trim();
    if (!opening || /^<!--\s*[^>]*:/i.test(opening) || !/\.md$/i.test(note.path)) continue;
    if (/(^|\/)(skills|rules)\//i.test(note.path) || /(^|\/)skill\.md$/i.test(note.path)) continue;
    const base = roots.find(f => note.path.toLowerCase().startsWith(f.toLowerCase() + '/'));
    if (!base) continue;
    const dirs = note.folder.slice(base.length).split('/').filter(Boolean);
    let path = base;
    if (dirs.some(name => skills.has(path += '/' + name))) continue;
    const key = JSON.stringify([note.title, opening, note.words]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!dirs.some(name => old.test(name))) recent.push(note);
    let children = forest;
    path = base;
    for (const name of ['', ...dirs]) {
      if (name) path += '/' + name;
      if (!children.has(path)) children.set(path, { path, notes: [], loose: [], children: new Map(), old: old.test(name) });
      const node = children.get(path);
      node.notes.push(note);
      if (path.toLowerCase() === note.folder.toLowerCase()) node.loose.push(note);
      children = node.children;
    }
  }
  const unfold = node => {
    const children = [...node.children.values()];
    if (node.loose.length) children.push({ path: node.path, notes: node.loose, children: new Map(), old: false });
    return children;
  };
  const groups = [...forest.values()].flatMap(unfold);
  while (groups.length < 12) {
    const next = groups.filter(g => !g.old && g.children.size &&
      [...g.children.keys()].filter(k => dated.test(leaf(k))).length * 2 <= g.children.size)
      .sort((a,b) => b.notes.length - a.notes.length)[0];
    if (!next) break;
    groups.splice(groups.indexOf(next), 1, ...unfold(next));
  }
  groups.sort((a,b) => Number(a.old) - Number(b.old) || newest(a.notes[0], b.notes[0]));
  return { groups, recent };
}

export function noteLabel(title) {
  const match = /^(\d{4}-\d{2}-\d{2})[-_ ]+(.+)$/.exec(title);
  return match ? [match[2].replace(/[-_]+/g, ' '), match[1]] : [title, ''];
}
