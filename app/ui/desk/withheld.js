// What stays with you when words of a draft go to an agent: notes to self and the marks of quotations, which are both
// <!-- … -->, over as many lines as they have, and to the end where one was never closed; and footnotes, which stand in the margin.
// Used by the page and by the server.
const NOTE = '<!--[\\s\\S]*?(?:-->|(?![\\s\\S]))', LINE = `(?:${NOTE}|[^\\n])*`;
export const NOTES = new RegExp(NOTE, 'g'), HELD = new RegExp(`${NOTE}|^\\[\\^[^\\]\\s]+\\]:${LINE}(?:\\n(?:[ \\t]*\\n)*[ \\t]+(?=\\S)${LINE})*`, 'gm');
// They are struck from a whole text before anything is cut out of it, for half a note no longer looks like one. Every other
// sign keeps its place; what is cut out then is closed up.
export const struck = (text, what = HELD) => text.replace(what, (m) => '\0'.repeat(m.length));
export const closed = (text) => text.replace(/\0+/g, '');
/** The paragraphs of a draft without its notes, each in its place: one that was nothing but a note is empty. */
export function apart(paragraphs) {
  if (!paragraphs.some((p) => p.includes('<!--'))) return paragraphs;
  const all = struck(paragraphs.join('\n\n'), NOTES); // a note may run over several of them
  let at = 0;
  return paragraphs.map((p) => { const own = all.slice(at, at + p.length); at += p.length + 2; return own.includes('\0') ? closed(own).trim() : own; });
}
/**
 * Where words of a draft stand in it, as { start, end }, or null: told by their letters alone. A quotation has lost the marks, the
 * notes and the numbers of footnotes that stand between them in the text. before: what stands in front of them, where they stand twice.
 */
export function placeOfWords(text, quote, before = '') {
  const at = [], letters = (t, keep) => { let out = ''; for (const m of struck(t.replace(/\[\^[^\]\s]+\]/g, (n) => '\0'.repeat(n.length)), NOTES).matchAll(/[\p{L}\p{N}]/gu)) { out += m[0]; if (keep) for (let i = 0; i < m[0].length; i += 1) at.push([m.index, m.index + m[0].length]); } return out; };
  const all = letters(text, true), its = letters(quote), then = its && before ? all.indexOf(its, letters(before).length) : -1, k = then < 0 && its ? all.indexOf(its) : then;
  return k < 0 ? null : { start: at[k][0], end: at[k + its.length - 1][1] };
}
/** The notes as spaces and line ends, for whoever counts places in the text: they and the paragraphs stay as they were. */
export const blank = (text, keeps = () => false) => text.replace(NOTES, (m, at) => (keeps(at, at + m.length) ? m : m.replace(/[^\n]/g, ' ')));
