/* The lines of a note as they are read where the note is not open: without the marks that mean something only in what is
   typed, and with every word, number and dash of yours. */

/** What stands before a line: the signs of a quotation, of a list or a task, of a heading. A year that begins one is a word. */
const BEFORE = /^[ \t]*(?:>[ \t]*)*(?:\[![\w-]+\][+-]?[ \t]*|(?:[-*+]|\d{1,2}[.)]|#{1,6})[ \t]+(?:\[[ xX/-]\][ \t]+)?)?/gm;
/** The server gives the lines a note opens with in one, a space between them: a list that begins there goes on in it. */
function goesOn(s) {
  const first = /^[ \t]*(?:([-*+>])|(\d{1,2})([.)]))[ \t]/.exec(s);
  if (!first || s.includes('\n')) return s;
  const next = new RegExp(`(?<=\\S)[ \\t]+(${first[1] ? '\\' + first[1] : `\\d{1,2}(?=\\${first[3]})`})[.)]?[ \\t]+(?:\\[[ xX/-]\\][ \\t]+)?`, 'g');
  let n = Number(first[2]);
  return s.replace(next, (all, mark) => (mark === '>' ? ' ' : first[2] && Number(mark) !== n + 1 ? all : (n++, ' · ')));
}
/** What a link says: its own words, or the name of the note and the part of it. The number of a paragraph says nothing. */
export function linkSays(inner) {
  const [to, ...words] = inner.split(/\\?\|/),
    own = words.filter(w => !/^\d+(x\d+)?$/.test(w.trim())).pop(); // the width of a picture is no word
  if (own) return own;
  const [file, ...part] = to.split('#'),
    name = file.split('/').pop().trim(),
    view = part.join(' › ').trim();
  if (/\.(canvas|base)$/i.test(name)) return name.replace(/\.\w+$/, '') + (view ? ', ' + view : '');
  return [name, view[0] === '^' ? '' : view].filter(Boolean).join(' › ');
}
/** Without comments, pictures and the numbers of footnotes; links as they read. */
const linked = s =>
  s
    .replace(/%%[^%]*(?:%%|$)|\[\^[^\]\s]+\]:?/g, '')
    .replace(/!\[\[[^\]]*\.(?:png|jpe?g|gif|webp|avif|svg|bmp)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\([^)]*\)/gi, '')
    .replace(/!?\[\[([^\]]+)\]\]/g, (_, inner) => linkSays(inner))
    .replace(/\[([^\]]+)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s"[^"]*")?(?:\)|$)/g, '$1');
/** Without the marks round words in bold, in italics, in colour. A sign that stands by itself, as in a == b, is yours. */
const plain = s =>
  s
    .replace(/(?<!\s)[*_=~]{2}|[*_=~]{2}(?!\s)|`/g, '')
    .replace(/(^|[\s(“"‘'—–-])([*_])(?=\S)([^*_]*[^\s*_])\2(?![\p{L}\p{N}])/gu, '$1$3');
const cells = s => s.split('|').map(c => c.trim()).filter(c => c && !/^:?-+:?$/.test(c));

/** An opening line, or a whole passage. */
export const asRead = s =>
  plain(
    goesOn(linked(s).replace(/,?\s*(?:!\[|\[\[|(?<!(?:^|\n)[\p{L}\w-]+:[ \t]*)\[)[^\]]*$/u, '')) // a link the opening was cut off in; tags: [one, two is none
      .replace(BEFORE, ''),
  ).replace(/^\s*\|.*/s, row => cells(row).join(' · '));

/* A sentence that has ended, with the quotation marks that close it in any language: “…” „…“ »…« « … » 「…」 */
const ENDED = /[.!?…。！？؟۔।](?:["'”’“‘»«›‹)\]）」』】》]|\s[»›])*$/;
/** How a note begins, as read. The server keeps its first 140 letters: a word or a link that was cut there is left out. */
export const opening = s => {
  if (s.length < 139 || /[.!?…"”’)]$/.test(s)) return asRead(s);
  const whole = asRead(s.replace(/,?\s*(!?\[\[?[^\]]*|\s\S{1,30})$/, '')).replace(/(\s[«“„‘"'([]*)+$/, ''); // nor a quotation that only begins there
  if (!whole || ENDED.test(whole)) return whole; // the words it had ended there
  return whole.replace(/[\s,;:，、；：،؛–—-]+$/, '') + '…';
};

/** One sentence in three: what stands before the words from `start` to `stop`, those, and what stands after them. */
export function inThree(text, start, stop) {
  let [before, after] = [text.slice(0, start), text.slice(stop)].map(linked),
    words = text.slice(start, stop);
  const to = /^!?\[\[([^\]]+)\]\]$/.exec(words);
  words = to ? linkSays(to[1]) : /^!?\[([^\]]*)\]\(/.exec(words)?.[1] ?? words;
  if (/^\s*\|/.test(text)) {
    // A row of a table: its cells beside each other.
    const own = before.slice(before.lastIndexOf('|') + 1).trimStart(),
      rest = after.indexOf('|');
    before = [...cells(before.slice(0, before.lastIndexOf('|') + 1)), own].join(' · ');
    after = rest < 0 ? after : [after.slice(0, rest).trimEnd(), ...cells(after.slice(rest))].join(' · ');
  } else before = before.replace(BEFORE, '');
  const mark = /(?:^|[\s(“"‘'—–-])([*_])[^*_]*$/.exec(before)?.[1]; // begun before the words, closed after them
  if (mark && new RegExp(`^[^*_]*\\${mark}(?![\\p{L}\\p{N}])`, 'u').test(after)) {
    const at = before.lastIndexOf(mark);
    before = before.slice(0, at) + before.slice(at + 1);
    after = after.replace(mark, '');
  }
  return [before, words, after].map(plain);
}
