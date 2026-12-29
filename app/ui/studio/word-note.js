// A margin note stays on one line in the chapter. Keep the signature visible,
// and keep the two anchors separate so the text between them can be edited.
const safe = (s) => s.replace(/&(?=#\d+;)|<(?=!--)|(?<=--)>|[\r\n\t|`]/g, c => '&#' + c.charCodeAt(0) + ';');
const read = (s) => s.replace(/&#(38|60|62|13|10|9|96|124|8629);/g, (_, n) => String.fromCharCode(+n));
const dateOf = s => /^\d{4}-\d\d-\d\dT[\d:.+-]+Z?$/.test(s) ? s : '';
const signature = (author, date) => ['Word', author, date.slice(0, 10)].filter(Boolean).join(' · ') + ' — ';

export const wordText = text => safe(text).replaceAll('↵', '&#8629;').replaceAll('&#10;', ' ↵ ');

export function wordNote(id, name, when, text, parent = null) {
  const author = safe(name), date = dateOf(when);
  const content = wordText(text);
  return {
    start: `<!-- ax-word-start ${id} -->`,
    end: `<!-- ${signature(author, date)}${content} --><!-- ax-word-end ${id} ${date || '-'} ${encodeURIComponent(author)}${parent == null ? '' : ' reply=' + parent} -->`,
  };
}

export function signedNote(text, after) {
  const end = /^<!-- ax-word-end (\d+) (\S+) (\S*?)(?: reply=(\d+))? -->/.exec(after);
  if (!end || !text.startsWith('Word')) return null;
  let name;
  try { name = decodeURIComponent(end[3]); } catch { return null; }
  const date = dateOf(end[2]), prefix = signature(name, date);
  if (text === prefix.trimEnd()) text = prefix;
  if (!text.startsWith(prefix)) return null;
  return { key: end[1], endLength: end[0].length, parent: end[4], author: read(name), date, prefix, text: read(text.slice(prefix.length).replaceAll(' ↵ ', '\n')) };
}
