// Your own words in an archive as an agent is given them: without your notes to yourself. What a book says stays as it is.
// Every tool and every prompt takes them so where it reads them; linked notes are read in linked-notes.mjs. withoutNotes() stands
// where a prompt or an answer leaves, for whatever was forgotten before it.
import { ensureNoteIndexReady } from '../notes/index-db.mjs';
import { given, placesOf } from '../../ui/desk/withheld.js';

const words = (x, ...keys) => {
  if (!x) return x;
  const out = { ...x };
  for (const k of keys) {
    if (typeof out[k] === 'string') out[k] = given(out[k]);
    // Several paragraphs: a note to yourself may run over them.
    else if (Array.isArray(out[k]) && out[k].every((p) => typeof p === 'string')) out[k] = given(out[k].join('\n\n')).split('\n\n').filter((p) => p.trim());
  }
  return out;
};

/** The archive as loadArchive() has it, with your margin notes, days and drafts as they are given, and what you wrote of a book. */
export function asGiven(archive) {
  const each = (list, as) => (Array.isArray(list) ? list.map(as) : list);
  return {
    ...archive,
    works: each(archive.works, asGiven.work),
    annotations: each(archive.annotations, (a) => words(a, 'note')),
    memories: each(archive.memories, asGiven.day),
    manuscripts: each(archive.manuscripts, (m) => ({ ...words(m, 'title', 'premise', 'synopsis'), chapters: each(m.chapters, (c) => words(c, 'title', 'summary', 'rawText', 'text')) })),
  };
}
asGiven.work = (w) => words(w, 'note');
asGiven.day = (m) => { const day = words(m, 'title', 'text'); return Array.isArray(day?.turns) ? { ...day, turns: day.turns.map((t) => words(t, 'text')) } : day; };

/** What you pointed at: in your own writing without your notes to yourself, in a book as it is printed there. */
export function pointedAt(anchor) {
  const refs = Array.isArray(anchor?.refs) ? anchor.refs : [anchor?.ref || anchor?.textId || ''];
  return !anchor?.quote || refs.every((r) => /^[tw]-/.test(r)) ? anchor : { ...anchor, quote: given(anchor.quote) };
}
/** What a page says of itself, its titles and the words chosen on it, as an agent is told it. */
export const saidByPage = (x) => (typeof x === 'string' ? given(x) : Array.isArray(x) ? x.map(saidByPage) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, saidByPage(v)])) : x);

const marked = (text) => text.includes('<!--') || text.includes('%%');
/** Every note to yourself in the archive, as it is written there, the longest first. */
async function notesToYourself(archiveDir) {
  const out = new Set(), of = (text) => { if (typeof text === 'string' && marked(text)) for (const [from, to] of placesOf(text)) if (/[\p{L}\p{N}]/u.test(text.slice(from, to))) out.add(text.slice(from, to)); };
  const every = (x) => { if (typeof x === 'string') of(x); else if (Array.isArray(x)) { x.forEach(every); if (x.every((p) => typeof p === 'string')) of(x.join('\n\n')); } else if (x && typeof x === 'object') Object.values(x).forEach(every); };
  const { loadArchive } = await import('../archive.mjs'); // here and not above: the archive needs the agents, and they need this
  const archive = await loadArchive(archiveDir, { includeBlocks: false, includeTexts: false });
  for (const w of archive.works || []) of(w.note);
  for (const a of archive.annotations || []) of(a.note);
  every(archive.memories); every(archive.manuscripts);
  const { db } = await ensureNoteIndexReady(archiveDir);
  for (const { text } of db.prepare("SELECT n.title || char(10) || char(10) || coalesce(n.said, n.body) AS text FROM notes_fts n JOIN files f ON f.path = n.path WHERE f.kind <> 'table' AND (instr(n.body, '<!--') OR instr(n.body, '%%') OR instr(n.title, '%%') OR instr(n.title, '<!--'))").all()) text.split(/\n\n/, 1).concat(text.slice(text.indexOf('\n\n') + 2)).forEach(of);
  return [...out].sort((a, b) => b.length - a.length);
}

/**
 * A prompt or an answer as it may leave: a note to yourself that still stands in it, word for word as in the archive, goes. What a
 * book prints between such marks stays. typed: what you typed to the agent in this very question, which goes as you typed it.
 */
export async function withoutNotes(archiveDir, text, { typed = '' } = {}) {
  if (typeof text !== 'string' || !marked(typed ? text.replace(typed, '') : text)) return text;
  const all = await notesToYourself(archiveDir), at = typed ? text.lastIndexOf(typed) : -1;
  const clear = (s) => { let out = s; for (const n of all) for (const as of new Set([n, n.replace(/\s+/g, ' '), JSON.stringify(n).slice(1, -1)])) out = out.split(as).join(''); return out; };
  return at < 0 ? clear(text) : clear(text.slice(0, at)) + typed + clear(text.slice(at + typed.length));
}
