/* What a graph writes beside a thing. */

/** The name of a chapter without its book's, for where it stands in the shape of that book: the shape has that name already. */
export const ownName = (label, shape) => (shape && label.startsWith(`${shape} · `) && label.slice(shape.length + 3).trim()) || label;

/** Split a disambiguated folder name ("Essays · Drafts") into { pre: 'Essays', main: 'Drafts' }, or { pre: '', main: name }. */
export function splitRegionName(name) {
  const s = String(name || '').trim();
  const at = s.indexOf(' · ');
  if (at <= 0) return { pre: '', main: s };
  return { pre: s.slice(0, at).trim(), main: s.slice(at + 3).trim() };
}

const SHORT =
  /(?:^|[\s(])(?:\p{Lu}|Dr|Mr|Mrs|Ms|St|Sr|Jr|Prof|Rev|Hon|Capt|Col|Gen|Lt|Sgt|Mt|Vol|No|Nos|Ch|Pt|pp?|cf|vs|etc|ca?|Bk|Fig|Sec|Op)$/u; // “Dr.” ends nothing
/** The longest beginning of a text, in `most` letters, that ends where one can stop: before a colon, a comma or a dash, or with a
    sentence. A question stays one. */
function ending(text, most) {
  let end = '';
  for (const m of text.matchAll(/[:;,]\s|\s*[—–]\s*|[.!?]\s/g)) {
    const till = text.slice(0, m.index + /^[!?]/.test(m[0]));
    if (till.length <= most && !(m[0][0] === '.' ? SHORT : /\s(?:or|and)$/i).test(till)) end = till; // nor does “Moby-Dick; or,”
  }
  return end.trim();
}
/** A text up to where its last word but one ends. */
const before = text => /^.*[\p{L}\p{N}\p{M})\]”’'"!?](?=[^\p{L}\p{N}\p{M}]*\s\S*$)/su.exec(text)?.[0] || '';
/** One text in the room for `most` letters: up to where it can end, if that is not far from the edge; else it is cut, and says so. */
function cut(text, most) {
  if (text.length <= most) return text;
  const end = ending(text.slice(0, most + 2), most);
  if (end.length >= most * 0.6) return end;
  const letters = text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '');
  const whole = before(text.slice(0, most));
  let words = whole;
  while (text[words.length] === '.' && SHORT.test(words)) words = before(words); // not “… and Mr”
  if (words.length < most / 2) words = whole; // unless there is too little without it
  return (words.length >= most / 2 && words.length < most ? words : letters.trimEnd()) + '…';
}
/** A name in the room for `most` letters. Of a chapter with its book both are named, the book without what stands behind its
    colon. A place in a text (¶ 12, note 3) stays too, as it is all that tells two of them apart. */
export function fitName(name, most) {
  if (name.length <= most) return name;
  const parts = name.split(' · ').filter(p => p.trim()),
    last = parts.length > 1 && parts.at(-1).length <= 11 && most >= 24 ? ` · ${parts.pop()}` : '',
    room = most - last.length;
  if (parts.length < 2 || room < 20) return cut(parts.join(' · '), room) + last;
  const [book, ...rest] = parts,
    chapter = rest.join(' · '),
    left = Math.max(room - 3 - chapter.length, Math.floor(room * 0.42)),
    head = book.length <= left ? book : cut(/^[^:;]{3,}(?=[:;]\s)/.exec(book)?.[0] || book, left);
  return `${head} · ${cut(chapter, room - 3 - head.length)}${last}`;
}
