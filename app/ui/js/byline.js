/** Who wrote a book, to stand beside its title: nothing when the title already begins with the name. */
const plain = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function byline(w) {
  const name = plain(w?.author);
  return name && !`${plain(w.short || w.title)} `.startsWith(name + ' ') ? w.author : '';
}
