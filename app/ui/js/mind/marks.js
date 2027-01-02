/* Finding what you marked in your books: by the words of the book, by your note beside them, by both together, and by the book. */
import { A } from '../archive.js';
import { chapterNameAt } from '../found-headings.js';
import { fold, holds, marked, seek, termsOf } from '../match.js';

export const counted = new Intl.Collator('en', { numeric: true }); // a-1000 comes after a-999
/** Every place you marked, with your note or without one, the newest first, also within a day. */
export const allMarks = () => A.annotations.filter(a => a.date && (a.quote || a.note)).sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : counted.compare(y.id, x.id)));

const own = new WeakMap(); // what each says, as it is compared: a note you change stays the same object
function said(a) {
  let had = own.get(a);
  if (!had || had.note !== a.note || had.quote !== a.quote) own.set(a, (had = { note: a.note, quote: a.quote, text: fold((a.note || '') + ' \n ' + (a.quote || '')) }));
  return had.text;
}
/** Whether a mark is meant by these words: each stands in it, in your note or in the book's words. The book's name and its
    author's find all that you marked there; beside other words they, and the name of the chapter, count too. */
export function finder(typed) {
  const terms = termsOf(typed), books = new Map(),
    book = id => {
      if (!books.has(id)) { const w = A.get(id) || {}; books.set(id, fold([w.short, w.title, w.author].filter(Boolean).join(' \n '))); }
      return books.get(id);
    };
  return a => {
    const text = said(a);
    if (!terms.length || holds(text, terms)) return true;
    const names = book(a.workId);
    if (holds(names, terms)) return true;
    const rest = terms.filter(t => seek(text, t) < 0);
    const chName = chapterNameAt(A.get(a.workId), { textId: a.textId, block: a.target || a.block }, A.get(a.textId));
    return rest.length < terms.length && holds(names + ' \n ' + fold(chName), rest);
  };
}
/** The books among these marks, the one you marked last first: [{ id, name, count }]. */
export function booksOf(marks) {
  const books = new Map();
  for (const a of marks) {
    const w = A.get(a.workId);
    if (w) books.has(a.workId) ? books.get(a.workId).count++ : books.set(a.workId, { id: a.workId, name: w.short || w.title, count: 1 });
  }
  return [...books.values()];
}
/** A text in pieces, [[words, whether they were looked for], …], about as long as a line in the column, with dots where it was cut. */
export function pieces(text, typed) {
  const some = marked(text, termsOf(typed), 120), all = some.map(p => p[0]).join('');
  return [...(text.startsWith(all) ? [] : [['…\u00a0', false]]), ...some, ...(text.endsWith(all) ? [] : [['\u00a0…', false]])];
}

/** Marks the words that were looked for in these elements, each of which holds one text. It adds nothing to the page. */
export function light(els, typed) {
  if (typeof Highlight !== 'function') return;
  const terms = termsOf(typed), found = new Highlight();
  if (terms.length)
    for (const el of els) {
      const node = el.firstChild;
      if (node?.nodeType !== 3) continue;
      let at = 0;
      for (const [words, is] of marked(node.data, terms)) {
        if (is) { const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + words.length); found.add(r); }
        at += words.length;
      }
    }
  if (found.size) CSS.highlights.set('marks-found', found);
  else CSS.highlights.delete('marks-found');
}
