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

// The lists in the properties of a note, `tags: [garden, "low, water"]`. The page and the server read them here.

/** Where the quote that opens at `i` closes, or -1 when it is an apostrophe: behind one that closes, the item is over. */
function closes(s, i) {
  const quote = s[i];
  for (let k = i + 1; k < s.length; k++) {
    if (quote === '"' && s[k] === '\\') k++;
    else if (s[k] !== quote) continue;
    else if (quote === "'" && s[k + 1] === quote) k++; // two of them are one apostrophe
    else {
      let z = k + 1;
      while (/\s/.test(s[z] || '')) z++;
      if (z >= s.length || ',]}:'.includes(s[z]) || (s[z] === '#' && z > k + 1)) return k;
    }
  }
  return -1;
}

/** The items of a list, as they are written. `inner`: what stands between its brackets. */
export function itemsOf(inner) {
  const out = [];
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i],
      z = (c === '"' || c === "'") && /(^|[{:,])\s*$/.test(cur) ? closes(inner, i) : -1;
    if (z > 0) (cur += inner.slice(i, z + 1)), (i = z);
    else if (c === ',') out.push(cur), (cur = '');
    else cur += c;
  }
  return [...out, cur].map(s => s.trim()).filter(Boolean);
}

/** A list from its bracket on, brought onto one line and without its remarks; null when it does not end, or more comes behind it. */
function whole(text) {
  let out = '',
    depth = 0,
    starts = false; // an item can start here
  for (let i = 0; i < text.length; i++) {
    const c = text[i],
      line = () => /[^\n]*/.exec(text.slice(i))[0];
    if (c === '\n') {
      while (/\s/.test(text[i + 1] || '')) i++;
      out = out.trimEnd() + ' ';
    } else if (c === '#' && /\s/.test(text[i - 1]) && (/^#(\s|$)/.test(line()) || !line().includes(']'))) i += line().length - 1; // a remark; `[#garden, #tide]` holds tags
    else {
      const z = starts && (c === '"' || c === "'") ? closes(text, i) : -1;
      if (z > 0) (out += text.slice(i, z + 1).replace(/\s*\n\s*/g, ' ')), (i = z), (starts = false);
      else {
        out += c;
        if (c === '[') depth++;
        else if (c === ']' && !--depth) return /^\s*(\s#.*)?$/.test(text.slice(i + 1).split('\n')[0]) ? { list: out, lines: text.slice(0, i).split('\n').length } : null;
        if (/\S/.test(c)) starts = '[,{:'.includes(c);
      }
    }
  }
  return null;
}

/** The lines of the properties, with every list in brackets on the line of its name, also one that goes on over several. */
export function wholeLists(lines) {
  const deep = s => s.length - s.trimStart().length,
    out = [];
  let prose = -1; // how far in the property stands whose lines are prose
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (prose >= 0 && (!line.trim() || deep(line) > prose)) {
      out.push(line);
      continue;
    }
    prose = /:[ \t]*[|>][+-]?\d*[ \t]*$/.test(line) ? deep(line) : -1;
    const name = /^\s*[^\s:#-][^:]*:(?=[ \t]*(#\s.*)?$)/.exec(line)?.[0]; // nothing behind it but a remark
    if (name) line = name;
    // Where its list may begin: behind the name, behind the dash of an item, or on the next line that says something.
    let from = i;
    if (name) while (from + 1 < lines.length && from - i < 20 && /^\s*(#.*)?$/.test(lines[from + 1])) from++;
    const below = name && /^\s*\[/.test(lines[from + 1] || '') && deep(lines[from + 1]) > deep(line),
      before = below ? line + ' ' : /^\s*(?:-[ \t]+|[^\s:#-][^:]*:[ \t]*)+(?=\[)/.exec(line)?.[0];
    if (before) {
      if (below) from++;
      // As far as the next property, and never so far that a list without an end costs time.
      const item = /^\s*-/.test(line),
        next = s => deep(s) <= deep(line) && (/^\s*[^\s#[\]{}'",:][^[\]{}",:]*:([ \t]|$)/.test(s) || (item && /^\s*-\s/.test(s)));
      let to = from + 1;
      while (to < lines.length && to - from < 1000 && !next(lines[to])) to++;
      const it = whole([below ? lines[from].trim() : line.slice(before.length), ...lines.slice(from + 1, to)].join('\n'));
      if (it) (line = before + it.list), (i = from + it.lines - 1); // one that never ends is read as it stands
    }
    out.push(line);
  }
  return out;
}
