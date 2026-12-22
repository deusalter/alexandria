/* A thing in the archive that an agent has pointed at, as a passage that can be shown: in a book, on a page of
   yours, or a note. ref may name a paragraph, a chapter, a note in a margin, or something you wrote. */
import { A, chapterOf, known } from '../archive.js';
import { lead } from '../dom.js';
import { hrefFor } from '../router.js';
import { isNote, noteTitle, opening } from './note-leaf.js';

/** The work a thing is in, or the thing itself when it stands alone. A chapter nothing is known of yet is its book's by name. */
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
  if (isNote(ref)) return noteTitle({ ref });
  const w = workOf(ref);
  return w.short || w.title || '';
}
/** The chapter whose words have to be here before a thing can be shown, or null. */
export const chapterFor = ref =>
  chapterOf(ref) || (A.typeOf(ref) === 'annotation' ? A.get(ref).textId : A.typeOf(ref) === 'text' ? ref : null);

/** What leaf() takes, { ref, start, end, quote }, with words to lift when the agent named none; your note on it; where it opens. */
export function passageOf({ ref, start, end, quote }) {
  if (isNote(ref)) return { ref, ...(quote ? { start, end, quote } : opening(ref)), yours: true };
  const x = A.get(ref) || {},
    type = A.typeOf(ref);
  if (type === 'annotation')
    return { ref: x.target, start: x.start, end: x.end, quote: quote || x.quote || '', note: x.note || '', href: hrefFor(ref) };
  const blocks = type === 'text' ? x.blocks || [] : [],
    block = (quote && blocks.find(b => A.textOf(b.id).includes(quote))) || blocks.find(b => A.textOf(b.id).length > 40),
    own = A.textOf(block ? block.id : ref) || '';
  // Words the agent named are shown only if they are there; until the chapter has come, they are what there is.
  const all = type === 'text' && x.blocks ? x.blocks.map(b => A.textOf(b.id)).join('\n\n') : own;
  const say =
      (quote && (!all || all.includes(quote)) && quote) || (end > start ? own.slice(start, end) : lead(own.split('\n\n')[0], 34).lead),
    from = Math.max(0, own.indexOf(say));
  return {
    ref: block ? block.id : ref,
    start: from,
    end: from + say.length,
    quote: say,
    title: x.title || '',
    href: hrefFor(ref),
    yours: ['memory', 'chapter'].includes(type),
  };
}
