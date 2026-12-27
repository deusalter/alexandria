import { spoken } from '../ui/desk/names.js';

// A catalogue label, never a correction to the file, metadata, or duplicate fingerprint.
// Some importers turn the punctuation between an author and title into spaces.
const fold = s => s.normalize('NFC').replace(/[_\s‐‑–—-]+/gu, ' ').trim().toLowerCase();
const credit = /^(.+?)\s+[-–—]\s+(.+)$/u;
const inverted = /^([\p{Lu}\p{Lt}][\p{L}\p{M}'’.-]*),\s+([\p{Lu}\p{Lt}][\p{L}\p{M}'’.-]*(?:\s+[\p{Lu}\p{Lt}][\p{L}\p{M}'’.-]*){0,2})$/u;
export function displayBook(work) {
  if (!work || work.titleEdited || typeof work.title !== 'string') return work;
  const written = credit.exec(work.title);
  const author = [work.author, work.authorSort].filter(s => typeof s === 'string' && s.trim() && s !== 'Unknown');
  let split = written;
  // A named author can be checked against the title itself. Only the filename
  // can supply missing punctuation or support an otherwise unconfirmed credit.
  if (!written || !author.length) {
    if (typeof work.sourceFilename !== 'string') return work;
    const stem = work.sourceFilename.split(/[\\/]/).at(-1).replace(/\.[\w]+$/, '');
    if (fold(stem) !== fold(work.title)) return work;
    split = credit.exec(stem.replace(/_/g, ' '));
  }
  if (!split) return work;
  const who = split[1].trim();
  if (author.length ? !author.some(a => fold(spoken(a)) === fold(spoken(who))) : !inverted.test(who)) return work;
  const title = (written && fold(written[1]) === fold(who) ? written : split)[2].trim();
  if (!title || !/\p{L}/u.test(title)) return work;
  const shown = { ...work, title };
  if (!work.shortEdited && typeof work.short === 'string' && fold(work.short).startsWith(fold(who) + ' ')) {
    const tail = fold(work.short).slice(fold(who).length).trim();
    if (tail && fold(title).startsWith(tail)) {
      const cut = title.search(/\s+\/\s+|[;:(]|,\s+or\b/i);
      shown.short = cut > 0 && fold(title.slice(0, cut)) === tail ? title.slice(0, cut).trim() : title;
    }
  }
  return shown;
}
