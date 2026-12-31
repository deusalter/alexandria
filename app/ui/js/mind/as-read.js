/* Stripping Markdown source marks from opening lines and draft excerpts without loading mind/folders.js. */
import { putAway } from '../formula.js';

const TAG = /(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)|<\/?(?:details|summary|div|span|p|br|hr|u|b|i|em|strong|s|del|ins|sub|sup|kbd|mark|small|font|center|a|img|iframe|h[1-6]|[uod]l|li|table|thead|tbody|t[rdh]|blockquote)(?=[\s/>])[^<>]*(?:>|$)/gis;
const INLINE = /^<\/?(?:span|u|b|i|em|strong|s|del|ins|sub|sup|kbd|mark|small|font|a|img)\b/i; // the others end a line
/* The line under a table's head tells that it is one, with bars at its sides or without. Its cells stand behind each other. */
const BAR = /(?<!\S)\|?[ \t]*(?:-{3,}:?|:-+:?|-+:)[ \t]*(?:\|[ \t]*(?:-{3,}:?|:-+:?|-+:)[ \t]*)+\|?(?!\S)/;
const RULE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
  cells = row => row.split(/(?<!\\)\|/).map(c => c.trim()).filter(Boolean).join(' \u00b7 ');

function tabled(s) {
  const lines = s.split('\n'), rule = l => !!l && l.includes('|') && RULE.test(l);
  if (lines.length < 2) {
    const bar = BAR.exec(s); // the first words of a note come in one line
    return bar ? cells(s.slice(0, bar.index) + '|' + s.slice(bar.index + bar[0].length)) : s;
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    // Rows that were found far down in a table: its head and the line under it are not here, and the first of them may be cut.
    const row = k => !!lines[k] && (/^[ \t]*\|.*\|/.test(lines[k]) || (!k && /\|[ \t]*$/.test(lines[0]) && /^[ \t]*\|/.test(lines[1])) || (k > 0 && k === lines.length - 1 && /^[ \t]*\|/.test(lines[k]) && row(k - 1)));
    if (row(i) && !rule(lines[i]) && !rule(lines[i + 1])) { const rows = [lines[i]]; while (row(i + 1)) rows.push(lines[++i]); out.push(rows.length > 1 ? cells(rows.join('|')) : rows[0]); continue; }
    const cut = !i && rule(lines[0]); // its head is above what was found
    if (!cut && !(lines[i].includes('|') && rule(lines[i + 1]))) { out.push(lines[i]); continue; }
    const rows = cut ? [] : [lines[i++]];
    while (lines[i + 1]?.includes('|')) rows.push(lines[++i]); // the rule is passed over, and the page ends a table at a line without bars
    out.push(cells(rows.join('|')));
  }
  return out.join('\n');
}

const EMPHASIS = /(^|[\s(“"‘'—–-])([*_])(?=\S)([^*_]*[^\s*_])\2(?![\p{L}\p{N}])/gu;

export const withoutMarks = s =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/%%.*?(?:%%|$)|<!--.*?(?:-->|$)|\[\^[^\]\s]+\]:?|\^\[(?:\[\[?[^\]]*\]\]?|[^[\]])*(?:\]|\[[^\]]*$|$)/gs, '') // a comment, a footnote or its number
    .replace(TAG, (all, code) => (code ? all : INLINE.test(all) ? '' : ' '))
    .replace(/!\[\[[^\]]*\.(?:png|jpe?g|gif|webp|avif|svg|bmp)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\([^)]*\)/gi, '') // a picture
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (all, target, shown) => shown || target.replace(/^.*\//, '').replace(/#\^?/, ' › ').replace(/^ › /, '')) // as the page names it
    .replace(/\[([^\]]+)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s"[^"]*")?(?:\)|$)/g, '$1')
    .replace(/,?\s*(?:!\[|\[\[|(?<!(?:^|\n)[\p{L}\w-]+:[ \t]*)\[)[^\]]*$/u, '') // a link the opening was cut off in; tags: [one, two is none
    .replace(/^[^]*$/, tabled)
    .replace(/^[ \t]*(?:(?:[-*+]|\d+[.)]|#{1,6}|>)(?:[ \t]+|$)(?:\[[ xX/-]\](?:[ \t]+|$)|\[![\w-]+\][+-]?[ \t]*)?)+/gm, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[*_=~]{2}|`/g, '')
    .replace(EMPHASIS, '$1$3')
    .replace(/^[ \t]*\|.*/gm, row => row.split('|').map(c => c.trim()).filter(c => c && !/^:?-+:?$/.test(c)).join(' · '))
    .replace(/(?:^|\s)\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\|?(?=\s|$)/g, ' ')
    .replace(/\\(?:([*_`~=#[\]()+.!|$<>-])|(?=\s|$))/g, '$1')
    .replace(/&(nbsp|amp|lt|gt|quot);/g, (all, name) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"' })[name]);

/** An opening line without the marks that only mean something in the source. */
export const asRead = s => {
  const [away, back] = putAway(s);
  return back(withoutMarks(away));
};

// A paragraph of verse can keep its emphasis across line breaks. Keep every line in its place.
export function asReadLines(lines) {
  if (lines.length < 2) return lines.map(asRead);
  // Pair signs before unescaping. A star between spaces or an underscore
  // inside a word can be part of the verse itself.
  const text = lines.join('\n'), open = new Map(), drop = new Set();
  for (const { 0: sign, index: i } of text.matchAll(/\\.|[*_]+/gu)) {
    if (sign.length !== 1) continue; // escapes and strong marks stay for asRead
    const before = text[i - 1] || ' ', after = text[i + 1] || ' ';
    if (open.has(sign) && /\S/.test(before) && !/[\p{L}\p{N}]/u.test(after)) {
      drop.add(open.get(sign)); drop.add(i); open.delete(sign);
    } else if (/[\s(“"‘'—–-]/.test(before) && /\S/.test(after)) open.set(sign, i);
  }
  return text.replace(/[*_]/g, (sign, i) => drop.has(i) ? '' : sign).split('\n').map(asRead);
}
