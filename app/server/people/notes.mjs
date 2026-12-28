// Who in a draft has a note of yours, and in which chapters of your drafts somebody with a note comes. Tied by the whole
// name alone: the name of the note, or another name it says it has (aliases). Two notes with that name, two people it could
// be, and a name that is also a word of every day are left untied: nothing here is guessed. You tie them yourself by saying
// in People that somebody is also called [[that note]]. Nothing is written.
import fs from 'node:fs/promises';
import { ordinary } from '../dictionary/english.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { formatChapterKey, manuscriptDir } from '../manuscripts/paths.mjs';
import { safeResolve } from '../fs-atomic.mjs';
import { faces } from '../notes/cast.mjs';
import { ensureNoteIndexReady, getCachedLookup, resolveLinkTarget } from '../notes/index-db.mjs';
import { validateRelPath } from '../notes/store.mjs';
import { keyOf } from './cast.mjs';
import { castFor } from './index.mjs';

const LINK = /^\[\[([^\]|#]+)[^\]]*\]\]$/,
  bare = (s) => s.replace(/^The (?=\p{Lu})/u, '').trim(),
  escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** A word of the language, or one that this draft writes in small letters too: Will, Rose, the captain. */
function common(name, text) {
  const small = bare(name).toLowerCase();
  if (!small || ordinary(bare(name))) return true;
  if (small === bare(name)) return small !== small.toUpperCase(); // small letters where there are capitals are no name: the captain
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped(small)}(?![\\p{L}\\p{N}])`, 'u').test(text);
}
const names = (row) => [row.stem, row.title, ...JSON.parse(row.aliases_json || '[]')].filter((s) => typeof s === 'string' && s.trim());
/** Your notes by every name they have. */
async function called(archiveDir, people = null) {
  // A chapter asks only about these names. A note asking about all drafts
  // still needs the whole map. Keep every possible tie for ambiguous names.
  const wanted = people?.flatMap(l => [l.name, ...l.also]);
  const keys = wanted && new Set(wanted.map(keyOf));
  const links = !wanted || wanted.some(name => LINK.test(name));
  const { db } = await ensureNoteIndexReady(archiveDir),
    rows = db.prepare("SELECT path, name, title, aliases_json, frontmatter_json FROM files WHERE kind IN ('markdown', 'text')").all(),
    by = new Map(),
    notes = new Map();
  for (const row of rows) {
    row.stem = row.name.replace(/\.[^.]+$/, '');
    notes.set(row.path, row);
    for (const key of new Set(names(row).map(keyOf))) {
      if (keys && !keys.has(key)) continue;
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(row.path);
    }
  }
  return { by, notes, lookup: links ? getCachedLookup(archiveDir, db) : null, db };
}

/** name of a person → the note, for those lines of a draft that have one. */
function tied(lines, { by, notes, lookup }, text) {
  const out = new Map(),
    sure = new Set(),
    maybe = [];
  for (const l of lines) {
    if (l.kind !== 'people') continue;
    const all = [l.name, ...l.also],
      said = all.map((s) => LINK.exec(s)?.[1]).filter(Boolean).map((target) => resolveLinkTarget(lookup, { target: target.trim() }, '').resolvedPath).find((p) => notes.has(p));
    if (said) {
      out.set(l.name, said);
      sure.add(said);
      continue;
    }
    const found = new Set(all.filter((s) => by.has(keyOf(s)) && !common(s, text)).flatMap((s) => by.get(keyOf(s))));
    if (found.size === 1) maybe.push([l.name, [...found][0]]);
  }
  for (const [name, path] of maybe) if (!sure.has(path) && maybe.filter((m) => m[1] === path).length === 1) out.set(name, path);
  return out;
}
const linesOf = (s) => (s || '').replace(/\r\n?/g, '\n'); // as the names were counted in them (cast.mjs)
const textOf = ({ manuscript, texts }) => (manuscript.chapters || []).map((c) => linesOf(texts[formatChapterKey(c.n)]?.text)).join('\n\n');

/** → { notes: { [name]: { path, title, picture } } }, of the people as they were counted last. */
export async function notesOfPeople(archiveDir, id) {
  const cast = await castFor(archiveDir, id);
  const people = cast.lines.filter(l => l.kind === 'people');
  if (!people.length) return { notes: {} };
  const [draft, mine] = await Promise.all([getDraft(archiveDir, id), called(archiveDir, people)]),
    face = faces(archiveDir, mine.db);
  return {
    notes: Object.fromEntries([...tied(people, mine, textOf(draft))].map(([name, path]) => {
      const row = mine.notes.get(path);
      return [name, { path, title: row.title, picture: face(row) }];
    })),
  };
}

/** → { drafts: [{ id, title, name, chapters: [{ chapter, n, title, size, at }] }] }: every chapter of each draft in which the
    one this note is about comes. at: where in it they are named, in letters; words: what stands at the first of those places. */
export async function chaptersOfNote(archiveDir, notePath) {
  const path = validateRelPath(notePath),
    mine = await called(archiveDir),
    row = mine.notes.get(path),
    drafts = [];
  if (!row) return { drafts };
  const own = names(row).map(keyOf),
    ids = await fs.readdir(safeResolve(archiveDir, 'manuscripts'), { withFileTypes: true }).catch(() => []);
  for (const id of ids.filter((d) => d.isDirectory() && d.name.startsWith('ms-')).map((d) => d.name).sort()) {
    const draft = await getDraft(archiveDir, id).catch(() => null);
    if (!draft) continue;
    const text = textOf(draft);
    // Most notes are about nobody in a draft: those cost no counting.
    const read = keyOf(text);
    if (!own.some((s) => read.includes(s)) && !(await fs.readFile(safeResolve(manuscriptDir(archiveDir, id), 'people.json'), 'utf8').catch(() => '')).includes('[[')) continue;
    const cast = await castFor(archiveDir, id, { now: true }).catch(() => null),
      name = cast && [...tied(cast.lines, mine, text)].find(([, p]) => p === path)?.[0],
      line = name && cast.lines.find((l) => l.name === name);
    if (!line) continue;
    const chapters = cast.chapters.map((c, i) => {
      const at = line.at[c.n] || [],
        s = linesOf(draft.texts[c.n]?.text);
      return { chapter: c.n, n: i + 1, title: c.title, size: c.size, at, ...(at.length && { words: s.slice(at[0], at[0] + 80).split('\n')[0] }) };
    });
    if (chapters.some((c) => c.at.length)) drafts.push({ id, title: draft.manuscript.title, name, chapters });
  }
  return { drafts };
}
