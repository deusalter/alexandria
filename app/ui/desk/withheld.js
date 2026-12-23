// What stays with you when words of a draft go to an agent: notes to self and the marks of quotations, which are both
// <!-- … -->, over as many lines as they have, and to the end where one was never closed; and footnotes, which stand in the margin.
// Used by the page and by the server.
const NOTE = '<!--[\\s\\S]*?(?:-->|(?![\\s\\S]))', LINE = `(?:${NOTE}|[^\\n])*`;
export const NOTES = new RegExp(NOTE, 'g'), HELD = new RegExp(`${NOTE}|^\\[\\^[^\\]\\s]+\\]:${LINE}(?:\\n(?:[ \\t]*\\n)*[ \\t]+(?=\\S)${LINE})*`, 'gm');
// They are struck from a whole text before anything is cut out of it, for half a note no longer looks like one. Every other
// sign keeps its place; what is cut out then is closed up.
export const struck = (text, what = HELD) => text.replace(what, (m) => '\0'.repeat(m.length));
export const closed = (text) => text.replace(/\0+/g, '');
/** The notes as spaces and line ends, for whoever counts places in the text: they and the paragraphs stay as they were. */
export const blank = (text, keeps = () => false) => text.replace(NOTES, (m, at) => (keeps(at, at + m.length) ? m : m.replace(/[^\n]/g, ' ')));
