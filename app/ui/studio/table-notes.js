// Keep dated runs and retired material together. Unfold working branches; group a root folder's loose notes by what they are (People, Places, Plot, History).
import { classifyLooseNote, LOOSE_GROUPS, LOOSE_GROUP_LABELS } from './loose-groups.js';

const old = /^(archive|old|trash|superseded|scrapped|backup)/i;
const dated = /^\d{4}[-_.]\d{2}[-_.]\d{2}/;
const leaf = path => path.split('/').pop();
const newest = (a,b) => b.mtime_ms - a.mtime_ms || a.path.localeCompare(b.path);

export function planningIndex(rows, folders, context = {}) {
  const roots = [...folders].sort((a,b) => b.length - a.length);
  const seen = new Set(), recent = [], forest = new Map();
  const skills = new Set(rows.filter(n => /^skill\.md$/i.test(leaf(n.path))).map(n => n.folder));
  for (const note of [...rows].sort(newest)) {
    const opening = note.opening?.trim();
    if (/^(index|readme|claude|agents|log)\.md$/i.test(leaf(note.path))) continue;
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
  const unfoldRoot = node => {
    const children = [...node.children.values()];
    if (!node.loose.length) return children;
    const byChildLabel = new Map(children.map(c => [leaf(c.path).toLowerCase(), c]));
    const buckets = new Map();
    const rest = [];
    for (const note of node.loose) {
      const kind = classifyLooseNote(note, context);
      if (!kind) { rest.push(note); continue; }
      const label = LOOSE_GROUP_LABELS[kind];
      const existing = byChildLabel.get(label.toLowerCase());
      if (existing) {
        existing.notes.push(note);
        existing.notes.sort(newest);
      } else {
        if (!buckets.has(kind)) buckets.set(kind, []);
        buckets.get(kind).push(note);
      }
    }
    for (const kind of LOOSE_GROUPS) {
      const list = buckets.get(kind);
      if (list?.length) {
        children.push({ path: node.path, label: LOOSE_GROUP_LABELS[kind], kind, notes: list, children: new Map(), old: false });
      }
    }
    if (rest.length) children.push({ path: node.path, notes: rest, children: new Map(), old: false });
    return children;
  };
  const unfold = node => {
    const children = [...node.children.values()];
    if (node.loose.length) children.push({ path: node.path, notes: node.loose, children: new Map(), old: false });
    return children;
  };
  function expand(node, depth) {
    const children = [...node.children.keys()];
    const undated = children.filter(path => !dated.test(leaf(path))).length;
    if (node.old || depth >= 3 || dated.test(leaf(node.path)) ||
        undated < 3 || undated * 2 < children.length) return [node];
    return unfold(node).flatMap(child => expand(child, depth + 1));
  }
  const groups = [...forest.values()].flatMap(unfoldRoot).flatMap(node => expand(node, 1));
  const tier = group => group.old ? 2 : group.notes.length >= 10 ? 0 : 1;
  groups.sort((a, b) => tier(a) - tier(b) || newest(a.notes[0], b.notes[0]));
  return { groups: groups.slice(0, 12), recent };
}

export function noteLabel(title) {
  const match = /^(\d{4}-\d{2}-\d{2})[\s\-_—–·:]+([^\s\-_—–·:].*)$/.exec(title);
  const name = match ? match[2] : title;
  return [/\s/.test(name) ? name : name.replace(/(?<=\p{L})[-_]+(?=\p{L})/gu, ' '), match?.[1] || ''];
}
