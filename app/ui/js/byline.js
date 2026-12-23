/* How a book is named in a small place: its short name, and beside it who wrote it. */
const plain = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Its short name, unless nothing but the author is left of it: "Emerson: Essays" is not called "Emerson". */
export const called = w => (w.short && plain(w.short) !== plain(w.author) ? w.short : w.title);
/** Who wrote it, to stand beside the title: nothing when the title already begins with the name, whole
    or the family name alone. */
export function byline(w) {
  const name = plain(w?.author);
  const title = plain(called(w || {})) + ' ';
  return name && !title.startsWith(name + ' ') && !title.startsWith(name.split(' ').at(-1) + ' ') ? w.author : '';
}
