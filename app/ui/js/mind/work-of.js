/* Resolving a work or display name from an archive ref without loading mind/note-leaf.js or markdown.js. */
import { A, chapterOf, known } from '../archive.js';
import { stem } from './note-ref.js';

export function workOf(ref) {
  const id = chapterOf(ref) || ref,
    x = A.get(ref) || known(id) || {};
  return (
    A.get(x.workId || x.manuscriptId || (A.get(x.textId || id) || {}).workId) ||
    A.works.find(w => id.startsWith('t-' + w.id.slice(2) + '-')) ||
    x
  );
}

export function bookName(ref) {
  if (String(ref || '').startsWith('note:')) return stem(String(ref).slice(5));
  const w = workOf(ref);
  return w.short || w.title || '';
}
