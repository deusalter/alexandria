/* A tag that you look for, #book or tag:book, is that tag, and the tags under it: not the word. */
const NAME = '[\\p{L}\\p{N}_/-]*[\\p{L}_/-][\\p{L}\\p{N}_/-]*',
  ASKED = new RegExp(`(?<![^\\s])(?:tag:\\s*#?|#)(${NAME})(?!\\S)`, 'giu'),
  WRITTEN = new RegExp(`(?<![\\p{L}\\p{N}_/&#])#(${NAME})`, 'gu');
const low = s => s.normalize('NFC').toLowerCase().replace(/\/+$/, '');

/** What is typed, as { tags: ['book'], rest: the other words }. */
export function tagsAsked(typed) {
  const tags = [];
  const rest = String(typed || '').replace(ASKED, (_, name) => (tags.push(low(name)), ' ')).replace(/\s+/g, ' ').trim();
  return { tags: tags.filter(Boolean), rest };
}
/** Whether a text has this tag, or one under it. */
export const hasTag = (text, tag) => [...String(text).matchAll(WRITTEN)].some(([, name]) => (name = low(name)) === tag || name.startsWith(tag + '/'));

const OPEN_TASK_ASKED = /(?:^|\s)(?:[-*+]\s+)?\[\s*\](?=$|\s)/;
const OPEN_TASK_LINE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[ \](?:[ \t]+(.*))?$/m;

/** Whether the query asks for open checkboxes (`- [ ]`, `[ ]`), returning `{ rest }` or `null`. */
export function openTaskQuery(typed) {
  const raw = String(typed || '').trim();
  const m = OPEN_TASK_ASKED.exec(raw);
  if (!m) return null;
  const rest = (raw.slice(0, m.index) + ' ' + raw.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return { rest };
}
/** The first open checkbox line's text in raw markdown, or null. */
export function openTaskLine(text) {
  const m = OPEN_TASK_LINE.exec(String(text || ''));
  return m ? (m[1] || '').trim() || '- [ ]' : null;
}
