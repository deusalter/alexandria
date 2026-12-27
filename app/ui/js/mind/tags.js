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
