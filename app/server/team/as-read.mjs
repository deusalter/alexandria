// Words as a person reads them, to compare them with others: without the signs, the addresses, the numbers and the remarks that a
// text carries between its words, and with a word that is broken by them whole again. It has to know all that the page of notes and
// the page of the novel can draw (tests/team-as-read.mjs goes through that), and what an agent makes of it when it says it again. It
// is only for comparing: what stands on both sides may be missing on both, and what is taken out is given back beside the text. A small number is none of the words, whether it is the number of a footnote or not.
import { formulas } from '../../ui/js/formula.js';
import { entity } from '../../ui/js/mind/html.js';

const BLOCK = /^(?:br|hr|p|div|h[1-6]|[uod]l|li|d[td]|table|caption|thead|tbody|tfoot|t[rdh]|blockquote|pre|details|summary|figure|figcaption|section|article|aside|header|footer|center|iframe)$/i;
const IN_LINE = /^(?:a|abbr|audio|b|bd[io]|big|cite|code|data|del|dfn|em|embed|font|i|img|input|ins|kbd|label|mark|math|nobr|object|picture|q|ruby|r[tpb]|s|samp|small|source|span|strike|strong|su[bp]|svg|time|tt|u|var|video|wbr)$/i;       // what stands between < and > and is no tag is words
const ACCENT = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', macr: '\u0304', breve: '\u0306', uml: '\u0308', ring: '\u030a', caron: '\u030c', cedil: '\u0327', ogon: '\u0328' }, ACCENTED = new RegExp(`^([A-Za-z])(${Object.keys(ACCENT).join('|')})$`);
const signOf = (_, name) => { const a = ACCENTED.exec(name); return entity(name) ?? (a ? a[1] + ACCENT[a[2]] : ' '); };
const named = (target) => target.replace(/#?\^[\w-]+\s*$/, '').replace(/^[^#]*\//, '').replace(/\.(?:md|markdown|txt)(?=#|\s*$)/i, '').replace(/#/g, ' ');        // a link without words of its own, as the page says it: without its folders
const decoded = (s) => s.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch { return x; } });
const TO = String.raw`\(((?:[^()\n]|\n(?!\s*\n)|\([^()\n]*\))*)\)`, WIKI = /(!?)\[\[([^\[\]|]*?)(?:\\?\|([^\[\]]*))?\]\]/g, LINK = new RegExp(String.raw`(!?)\[([^\[\]]*)\]${TO}`, 'g'), TAIL = new RegExp(String.raw`\]${TO}`, 'g'), LONE = /\[([^\[\]]*)\](?!\()/g, lone = (all, words, at, s) => (s[at - 1] === '[' && s[at + all.length] === ']' ? all : words);        // two on each side are a link
const TAG = /(?<=^|[\s([{"'“‘.,;:!?])#(?=[\p{N}_/-]*\p{L})[\p{L}\p{M}\p{N}_/-]+/gmu, SMALL = /(?<!\p{Nd})\p{Nd}{1,3}(?![\p{L}\p{N}])/gu, HYPHEN = /(?<=\p{L}\p{M}*)[-\u2010\u2011]\s+(?=\p{L})/gu, MORE = /~~|<(?:del|s|strike)\b|!\[|::/i;

// Marks that lead to a footnote: a number, a letter or a sign, linked, right behind a word.
const NOTED = String.raw`(?:\p{Nd}{1,4}|[ivxlc]{1,5}|\p{L}|[*†‡§¶]{1,3})\.?`, MARK = String.raw`(?:\[\^?\[?${NOTED}\]?\^?\]\([^()\s]*#[^()\n]*\)(?:\{[^{}\n]*\})?|<a\b[^<>]*#[^<>]*>\s*\[?${NOTED}\]?\s*<\/a\s*>)`, MARKED = new RegExp(String.raw`(?=[[<])(?<=[\p{L}\p{M}\p{N}][.,;:!?…"”’»)\]*_]{0,6})${MARK}(?:,?${MARK})*`, 'giu');
const RAISED = /<sup\b[^<>]*>((?:(?!<\/?sup\b)[^])*)<\/sup\s*>/gi, small = (all, x) => (/^(?:\P{L}*\p{L}?\P{L}*|\P{L}*[ivxlc]{2,5}\P{L}*)$/iu.test(x.replace(/<[^<>]*>/g, '')) ? '' : all), DOUBLE = new RegExp(String.raw`\[\[([^\[\]|\n]*)\]\]${TO}`, 'g');

/** kept: what counts as words of the text although it may be none. -> [the text, ...what stood in it beside its words] */
function once(text, kept) {
  const aside = [], away = (s) => { aside.push(s); return ''; }, sign = (s) => away(decoded(s).replace(/[[\]<>@:]+/g, ' ')); let s = formulas(text.replace(/\r\n?/g, '\n')).replace(/\p{DI}+(?!\s*\n)/gu, ''), was;
  do { was = s; const end = Math.max(s.lastIndexOf('-->') + 3, s.lastIndexOf('%%') + 2); s = s.slice(0, end).replace(/<!--([^]*?)-->|%%([^]*?)%%/g, (_, x, y) => away(x ?? y)) + s.slice(end); } while (s !== was);       // two halves of a mark may come together when one is gone
  s = s.replace(/<(r[tp])\b[^<>]*>[^<]*<\/\1\s*>|<sup\b[^<>]*>\s*(?:\d+|[a-z])\s*<\/sup\s*>/gi, ''); if (!kept.more && /~~|<\/(?:del|s|strike)\s*>/i.test(s)) s = s.replace(/<(del|s|strike)\b[^<>]*>([^]*?)<\/\1\s*>|(?<!~)~~(?=[^\s~])([^]*?)~~(?!~)/gi, (_, tag, x, y) => away(x ?? y));        // how it is said, the number of a footnote, what is struck out
  // The beginnings of lines: code, where links by a name lead, quotations, boxes, lists and tasks; and the names of paragraphs and fields.
  s = s.replace(/^([ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?)(?:`{3,}|~{3,})[^`\n]*$/gm, '$1').replace(/^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]+(?:<[^>\n]*>|\S+).*$/gm, sign);
  s = s.replace(/^[ \t]*(?:>[ \t]*)+/gm, '').replace(/^\[![^\]\n]+\][+-]?/gm, '').replace(/^(?:[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)+(?:\[[^\]\n]\](?=\s))?/gm, '').replace(/(^|\s)\^[\w-]+(?![\w-])/g, '$1'); if (!kept.more) s = s.replace(/(^|[\[(])[ \t]*[*_~]*[\p{L}\p{N}][-\p{L}\p{N}_ /]{0,80}?[*_~]*::(?=\s|$)/gmu, '$1');
  // Footnotes, whom you cite, numbers in brackets, the names of links and of looks; then links, pictures and shown pages, the innermost first.
  s = s.replace(/\\[[\]]/g, '').replace(MARKED, sign).replace(/\^\[((?:\\.|\[\[[^\]\n]+\]\]|\[[^\[\]\n]*\](?:\([^)\n]*\))?|[^\[\]\\])*)\]/g, (_, x) => away(x)).replace(/\[\^[^\[\]\n]+\]:?/g, '').replace(/\[(?:[^\[\]]*?[\s;-])?@[^\[\]]+\]|(?<![\p{L}\p{N}])@[\p{L}\p{N}_][\p{L}\p{N}_:.-]*/gu, sign).replace(/(?<!\[)\[\d{1,3}(?:\s?[,–-]\s?\d{1,3})*\](?!\()/g, '').replace(/\]\[[^\[\]\n]*\](?!\()/g, ']').replace(/\{[#.:][^{}\n]*\}/g, '');
  for (let n = 0; n < 9 && (n < 1 || s !== was); n++) { was = s; s = s.replace(DOUBLE, (_, words, to) => { sign(to); return named(words); }).replace(WIKI, (_, shows, to, words) => { sign(to); return shows && !kept.more ? '' : words || named(to); }).replace(LINK, (_, shows, words, to) => { sign(to); return shows && !kept.more ? away(words) : words; }).replace(LONE, lone); }
  s = s.replace(TAIL, (_, to) => { sign(to); return ']'; }).replace(/<?\b(?:https?:\/\/|mailto:)(?:(?!&(?!amp;)#?\w+;)[^\s<>])+>?|<[\w.+-]+@[\w.-]+>/gi, sign);
  s = s.replace(RAISED, small).replace(/<\/?([a-z][\w-]*)(?:\s[^<>]*)?\/?>/gi, (all, tag) => (BLOCK.test(tag) ? ' ' : IN_LINE.test(tag) ? '' : all)).replace(/&(#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/gi, signOf); if (!kept.tags) s = s.replace(TAG, '');
  s = s.replace(/[\p{No}\p{Nl}]+|\(\d{1,3}(?:\s?[,–-]\s?\d{1,3})*\)/gu, '').replace(/\\[nrt]/g, ' ').replace(/\\(?=[^\p{L}\p{N}\s])/gu, '').replace(/[*~=`]+/g, '').replace(/\u00ad\s*/g, ''); if (!kept.hyphens) s = s.replace(HYPHEN, '');
  return [s.replace(/\p{DI}+/gu, '').replace(SMALL, ''), ...aside.filter((x) => /[\p{L}\p{N}]/u.test(x))];
}
/**
 * A text as it can be read: { text, aside }, each a list. A tag may be a word of its sentence or not, a hyphen at the end of a line
 * may belong to the word or not, and so may what is struck out, the name of a field and what stands under a picture: where a text
 * has such things it is read in every one of these ways. aside: what stood in it that is no part of its sentences.
 */
export function asRead(text) {
  const out = { text: new Set(), aside: new Set() }, two = (is) => (is ? [false, true] : [false]);
  for (const tags of two(/(?<![\p{L}\p{N}])#[\p{L}\p{N}_/-]/u.test(text))) for (const hyphens of two(/\p{L}\p{M}*[-\u2010\u2011]\s/u.test(text))) for (const more of two(MORE.test(text))) { const kept = { tags, hyphens, more }, [own, ...first] = once(text, kept), rest = new Set(first); out.text.add(own); for (const s of rest) { const [x, ...deep] = once(s, kept); out.aside.add(x); for (const d of deep) rest.add(d); } }
  return { text: [...out.text], aside: [...out.aside] };
}
