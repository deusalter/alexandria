// words.js — what a pane says of a note: its words, without the marks they were written with.

const MARKS = [
  [/^\uFEFF?---\n[\s\S]*?\n---(?:\n|$)/, ''], // front matter
  [/^ {0,3}(`{3,}|~{3,})[\s\S]*?(?:\n {0,3}\1[^\n]*$|$(?![\s\S]))/gm, ''], // code, and drawings made of it
  [/%%[\s\S]*?%%|<!--[\s\S]*?-->|<\/?[a-z][^<>\n]*>/gi, ''],
  [/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)|\[\^[^\]\s]+\]:?/g, ''], // pictures, and the numbers of footnotes
  [/^[ \t]*\|.*$/gm, ''],
  [/\[\[([^\]\n]*)\]\]/g, (_, to) => (to.includes('|') ? to.slice(to.indexOf('|') + 1) : to.replace(/^#+/, '').replace(/#\^?/g, ' · '))],
  [/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1'],
  [/^(?:[ \t]*>[ \t]?)+(?:\[![\w-]+\][+-]?[ \t]*)?/gm, ''],
  [/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\][ \t]+)?/gm, ''],
  [/^[ \t]*(?:[-*_][ \t]*){3,}$|[ \t]+\^[\w-]+$/gm, ''],
  [/(\*{1,3}|~~|==|`+)(?=\S)([^\n]*?\S)\1/g, '$2'],
  [/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)([^\n]*?\S)\1(?![\p{L}\p{N}_])/gu, '$2'],
];
const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const bare = (s) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The first words of a note, for beneath its name: a heading that only says the name again is left out. */
export function plainWords(text, name = '', most = 320) {
  let t = String(text || '').replace(/\r\n?/g, '\n');
  if (t.length > 4000) t = t.slice(0, 4000);
  for (const [mark, put] of MARKS) t = t.replace(mark, put);
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  const first = HEADING.exec(lines[0] || '');
  if (first && bare(first[1]) === bare(name)) lines.shift();
  const words = lines.map((l) => { const h = HEADING.exec(l); return h ? h[1] + (/[\p{L}\p{N}]$/u.test(h[1]) ? '.' : '') : l; }).join(' ').replace(/\s+/g, ' ').trim();
  return words.length > most ? words.slice(0, most).replace(/\s+\S*$/, '') + ' …' : words;
}
