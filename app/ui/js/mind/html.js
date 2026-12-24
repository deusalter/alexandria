/* The HTML people write among their Markdown. Only what is known here is taken over, and only how it looks: no page of
   somebody else's making runs in yours. */
import { h } from '../dom.js';

const NAMES = 'u|sub|sup|kbd|mark|b|strong|i|em|cite|dfn|var|s|strike|del|ins|small|big|abbr|q|span|font|a|code|samp|center|label|time|bdi|bdo|p|div',
  ATTRS = /(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>]+))?)*\s*/.source;
/** For the pattern of what stands in a line. */
export const HTML = [
  /<!--(?<unseen>[\s\S]*?)-->/,
  /<(?<brk>[bB][rR])\s*\/?>/,
  /<(?<angle>https?:\/\/[^\s<>]+|(?:mailto:)?[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/,
  /<img(?<picture>\s[^<>]*)>/,
  /<iframe\s[^<>]*?\bsrc\s*=\s*["']?(?<frame>[^"'\s<>]+)[^<>]*>(?:\s*<\/iframe>)?/,
  new RegExp(`<(?<html>${NAMES})(?<attrs>${ATTRS})>(?<within>(?:(?!<\\k<html>[\\s>])[\\s\\S])*?)<\\/\\k<html>\\s*>`),
  new RegExp(`<(?<alone>(?:span|font|div|p)${ATTRS}|\\/(?:span|font|div|p|center|details|summary))>`), // one without its other half
  /&(?<entity>#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z\d]{1,31});/,
];

const SIGNS = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', shy: '\u00AD', zwnj: '\u200C', zwj: '\u200D',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', divide: '÷', middot: '·', bull: '•', sect: '§', para: '¶', dagger: '†', Dagger: '‡', permil: '‰', prime: '′', Prime: '″',
  frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³', micro: 'µ', euro: '€', pound: '£', yen: '¥', cent: '¢', iexcl: '¡', iquest: '¿',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', lArr: '⇐', rArr: '⇒', hArr: '⇔', ne: '≠', le: '≤', ge: '≥', asymp: '≈', equiv: '≡', infin: '∞', minus: '−', radic: '√', sum: '∑', prod: '∏', int: '∫', part: '∂', nabla: '∇',
  isin: '∈', notin: '∉', cap: '∩', cup: '∪', sub: '⊂', sup: '⊃', forall: '∀', exist: '∃', empty: '∅', and: '∧', or: '∨', not: '¬',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', aacute: 'á', acirc: 'â', ccedil: 'ç', ntilde: 'ñ', iacute: 'í', oacute: 'ó', ocirc: 'ô', uacute: 'ú', aring: 'å', aelig: 'æ', oslash: 'ø', oelig: 'œ',
};
/** The sign a name between & and ; stands for, or undefined. all: every one in some words. */
export function entity(name, all) {
  if (all) return name.replace(/&(#?\w+);/g, (whole, x) => entity(x) ?? whole);
  if (name[0] !== '#') return Object.hasOwn(SIGNS, name) ? SIGNS[name] : undefined;
  const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : undefined;
}
export const address = s => (/^(https?|mailto):/.test(s) ? s : 'mailto:' + s);

const COLOUR = '(#[\\da-f]{3,8}|[a-z]{3,20}|(?:rgb|hsl)a?\\([\\d.,%\\s/]+\\))(?=\\s*(?:!important)?\\s*(?:[;"\']|$))',
  INK = new RegExp(`(?:^|[\\s;"'])color\\s*[:=]\\s*["']?${COLOUR}`, 'i'),
  GROUND = new RegExp(`background(?:-color)?\\s*:\\s*${COLOUR}`, 'i');
/** Words between two tags. A colour stays a colour, but is mixed into the ink and the paper of the theme, so that it can be read. */
export function tinted({ html, attrs }, kids, ctx, opens) {
  const to = html === 'a' && entity(/\shref\s*=\s*["']?([^"'<>\s]+)/.exec(attrs)?.[1] || '', true);
  if (to && opens(to)) return ctx.address(to, kids);
  const ink = INK.exec(attrs)?.[1],
    ground = GROUND.exec(attrs)?.[1],
    tag = { font: 'span', a: 'span', center: 'span', p: 'span', div: 'span', strike: 's', big: 'span', label: 'span' }[html] || html;
  return h(tag, { class: [ink && 'md-ink', ground && 'md-ground'].filter(Boolean).join(' ') || null, title: html === 'abbr' ? entity(/\stitle\s*=\s*"([^"]*)"/.exec(attrs)?.[1] || '', true) || null : null, style: ink || ground ? { '--said': ink, '--on': ground } : null }, kids);
}

const BLOCK = /^ {0,3}<(details|div|center|p|section|article|aside|table|ul|ol|dl|blockquote|pre|figure|h[1-6])(?=[\s>])/i;
/** The last line of the HTML that begins on line i and stands by itself, or -1. */
export function htmlBlock(lines, i) {
  const tag = BLOCK.exec(lines[i].text)?.[1];
  if (!tag) return -1;
  const both = new RegExp(`<(/?)${tag}(?=[\\s>])[^<>]*>`, 'gi');
  for (let z = i, deep = 0; z < lines.length; z++) {
    for (const m of lines[z].text.matchAll(both)) {
      deep += m[1] ? -1 : 1;
      if (!deep) return m.index + m[0].length === lines[z].text.trimEnd().length ? z : -1;
    }
  }
  return -1;
}
