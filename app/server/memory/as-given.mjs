// Your own words in an archive as an agent is given them: without your notes to yourself. What a book says stays as it is.
// Every tool and every prompt that reads them from the archive takes them from here; linked notes are read in linked-notes.mjs.
import { given } from '../../ui/desk/withheld.js';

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
asGiven.day = (m) => words(m, 'title', 'text');
