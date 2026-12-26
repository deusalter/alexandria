// Knows nothing of the page or the server: both cite a chapter the same way.
// Where a book has no pages, the place is its chapter: by the number the book itself prints, or by its heading, as one cites
// it. A number or heading that stands over several chapters, one that is the book's own name, and one of bare numerals say nothing.
const SMALL = /^(a|an|and|as|at|but|by|for|from|in|into|nor|of|on|or|the|to|with)$/, ROMAN = /^C{0,3}(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/, YEAR = /^(?=.{4})M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
// Where a sentence begins within a heading: after a colon or a full stop, but not the one of "Mr." or "U.S."
const BEGINS = /[:.!?]\s*$/, SHORT = /(^|[^\p{L}])((MR|MRS|DR|ST|MESSRS|REV|HON|CAPT|PROF)|\p{L}\.\s?\p{L})\.\s*$/u;
export function chapterOf(t, all = [], names = []) {
  const [, unit = '', n] = /^(chapter|section)\s+([\divxlc]+)$/i.exec(t?.label || '') || [], bare = (x) => String(x || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (n && all.filter((x) => x.label === t.label).length < 2) return (/^c/i.test(unit) ? 'chap. ' : 'sec. ') + n;
  const title = String(t?.title || '').replace(/\s+/g, ' ').trim().replace(/;\s+or\b.*$/i, ''); if (!title || title.length > 80 || /[[\]@;“”"<>]/.test(title) || /^(chapter|section)\s+[\divxlc]+\.?$/i.test(title) || /^[\dIVXLC]+\.?$/.test(title) || names.some((x) => bare(x) === bare(title)) || all.filter((x) => bare(x.title) === bare(t.title)).length > 1) return '';
  const loud = title === title.toUpperCase() && title !== title.toLowerCase(), said = loud ? title.replace(/\p{L}[\p{L}\p{M}'’]*/gu, (w, i) => ROMAN.test(w) || YEAR.test(w) ? w : i && (!BEGINS.test(title.slice(0, i)) || SHORT.test(title.slice(0, i))) && SMALL.test(w.toLowerCase()) ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase().replace(/^['’]\p{L}(?=\p{L}{2})/u, (x) => (/[DLO]/.test(w[0]) ? x.toUpperCase() : x))) : title; return `“${said}”`;
}
