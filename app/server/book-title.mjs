// A catalogue label, never a correction to the file, metadata, or duplicate fingerprint.
// Some importers turn the punctuation between an author and title into spaces.
const fold = s => s.normalize('NFC').replace(/[_\s‐‑–—-]+/gu, ' ').trim().toLowerCase();
const inverted = /^([\p{Lu}\p{Lt}][\p{L}\p{M}'’.-]*),\s+([\p{Lu}\p{Lt}][\p{L}\p{M}'’.-]*(?:\s+[\p{Lu}\p{Lt}][\p{L}\p{M}'’.-]*){0,2})$/u;
export function displayBook(work) {
  if (!work || work.titleEdited || typeof work.title !== 'string' || typeof work.sourceFilename !== 'string') return work;
  const stem = work.sourceFilename.split(/[\\/]/).at(-1).replace(/\.[\w]+$/, '');
  const split = /^(.+?)\s+[-–—]\s+(.+)$/u.exec(stem.replace(/_/g, ' '));
  if (!split || fold(stem) !== fold(work.title)) return work;
  const [, prefix, rest] = split, who = prefix.trim(), name = inverted.exec(who);
  const author = [work.author, work.authorSort].filter(s => typeof s === 'string' && s.trim() && s !== 'Unknown');
  if (author.length ? !author.some(a => fold(a) === fold(who) || (name && fold(a) === fold(name[2] + ' ' + name[1]))) : !name) return work;
  const title = rest.trim();
  if (!title || !/\p{L}/u.test(title)) return work;
  const shown = { ...work, title };
  if (!work.shortEdited && typeof work.short === 'string' && fold(work.short).startsWith(fold(who) + ' ')) {
    const end = fold(work.short).slice(fold(who).length).trim();
    if (fold(title).startsWith(end)) shown.short = fold(title) === end ? title : work.short.replace(/^.*?\s+[-–—]\s+/u, '').trim();
    if (shown.short === work.short) shown.short = title;
  }
  return shown;
}
