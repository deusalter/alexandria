import { parseFrontMatter } from '../notes/markdown.mjs';
import { validateRelPath } from '../notes/store.mjs';

export const skillFile = path => /\/[^/]+\/skill\.md$/i.test('/' + path);
const oneLine = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const handle = value => oneLine(value).toLowerCase().replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80);

// Read metadata from exactly the text that may leave the archive. Two skills can have
// the same name after a move from two tools. Give each one its own way to call it.
export function describeSkill(note, taken) {
  const { data } = parseFrontMatter(note.content);
  const base = handle(data.name) || handle(note.path.split('/').at(-2)) || 'skill';
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base + '-' + i;
  taken.add(name);
  return { name, description: (oneLine(data.description) || oneLine(note.opening)).slice(0, 240) };
}

export function requestedSkills(typed) {
  const names = String(typed).matchAll(/(?:^|\s)\/([\p{L}\p{M}\p{N}_-]+)(?=$|[\s.,!?;:)])/gu);
  return new Set(Array.from(names, m => m[1].toLowerCase()));
}

// Imported text examples such as scripts/count.py are stored as scripts/count.py.md.
// A companion is ordinary reading material, even when the skill refers to it.
export function companion(path, file) {
  if (!skillFile(path) || typeof file !== 'string' || file.length > 1000) return null;
  const rel = file.replace(/^\.\//, '');
  try {
    if (validateRelPath(rel) !== rel) return null;
    const target = path.slice(0, path.lastIndexOf('/') + 1) + rel;
    return /\.(?:md|markdown|txt)$/i.test(target) ? target : target + '.md';
  } catch { return null; }
}
