/* The little HTML a note may have. These few tags are drawn, without anything that stands in them; every other one is words. */
const TAGS = ['u', 'b', 'strong', 'i', 'em', 's', 'del', 'ins', 'sub', 'sup', 'kbd', 'mark', 'small', 'span'].map(t => t.replace(/./g, c => `[${c}${c.toUpperCase()}]`)).join('|');
/** For the pattern of what stands in a line. */
export const HTML = [
  /<!--(?<unseen>[\s\S]*?)-->/,
  /<(?<brk>[bB][rR])\s*\/?>/,
  /<(?<angle>https?:\/\/[^\s<>]+|(?:mailto:)?[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/,
  new RegExp(`<(?<html>${TAGS})(?<attrs>(?:\\s[^<>]*)?)>(?<within>(?:(?!<\\k<html>[\\s>])[\\s\\S])*?)<\\/\\k<html>\\s*>`),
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
/** The sign a name between & and ; stands for, or undefined. */
export function entity(name) {
  if (name[0] !== '#') return Object.hasOwn(SIGNS, name) ? SIGNS[name] : undefined;
  const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : undefined;
}
export const address = s => (/^(https?|mailto):/.test(s) ? s : 'mailto:' + s);

/** The last line of the <details> that begin on line i and stand by themselves, or -1. Their tags are whole, each on its
    line; one in code among their words is only a word. */
export function detailsEnd(lines, i) {
  if (!/^ {0,3}<details(?:\s[^<>]*)?>/i.test(lines[i].text)) return -1;
  for (let z = i, deep = 0, code = null; z < lines.length; z++) {
    const fence = /^\s*(`{3,}(?!.*`)|~{3,})/.exec(lines[z].text)?.[1];
    if (code) {
      if (fence?.startsWith(code) && lines[z].text.trim() === fence) code = null;
      continue;
    }
    if (fence) code = fence;
    for (const m of lines[z].text.matchAll(/<(?:details(?:\s[^<>]*)?|(\/)details\s*)>/gi)) {
      deep += m[1] ? -1 : 1;
      if (!deep) return m.index + m[0].length === lines[z].text.trimEnd().length ? z : -1;
    }
  }
  return -1;
}
