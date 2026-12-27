import { familyOf, peopleIn, spoken } from '../ui/desk/names.js';

// Only compare labels. Keep the spelling and punctuation of the actual title.
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const fileWords = s => fold(s.replace(/[_‐‑–—-]/gu, ' '));

function samePerson(author, credit) {
  if (fold(author) === fold(credit)) return true;
  if (author.split(',').length > 3 || credit.split(',').length > 3) return false;
  const name = spoken(author), given = spoken(credit);
  if (fold(name) === fold(given) || fold(author) === fold(credit.replace(',', ' '))) return true;
  // For a credit with the family name first but no comma, move the complete
  // family name rather than accepting any permutation of the words.
  const family = familyOf(author);
  if (!name.endsWith(family) || family === name) return false;
  return fold(family + ' ' + name.slice(0, -family.length)) === fold(credit);
}

function titleOf(label, matches) {
  const breaks = [...label.matchAll(/\s+[-–—]\s+/gu)];
  if (breaks.length) {
    const first = breaks[0], last = breaks.at(-1);
    if (matches(label.slice(0, first.index))) return label.slice(first.index + first[0].length).trim();
    if (matches(label.slice(last.index + last[0].length))) return label.slice(0, last.index).trim();
  }
  const end = /\s+\(([^()]+)\)$/u.exec(label);
  if (end && matches(end[1])) return label.slice(0, end.index).trim();
}

// A catalogue label, never a correction to the file, metadata, or duplicate fingerprint.
export function displayBook(work) {
  if (!work || work.titleEdited || typeof work.title !== 'string' || typeof work.author !== 'string') return work;
  if (!work.author.trim() || /^unknown(?: author)?$/i.test(work.author.trim())) return work;
  const authors = peopleIn(work.author);
  if (!authors.length) return work;
  // A sort name can tell us where a compound family name starts, but only
  // when turning it back around gives exactly the book's own author.
  const sort = typeof work.authorSort === 'string' && /^[^,]+,[^,]+$/.test(work.authorSort) &&
    fold(spoken(work.authorSort)) === fold(work.author) ? work.authorSort : '';
  const matches = credit => {
    if (fold(credit) === fold(work.author)) return true;
    if (sort && fold(credit.replace(',', ' ')) === fold(sort.replace(',', ' '))) return true;
    const names = peopleIn(credit);
    return names.length === authors.length && names.every((name, i) => samePerson(authors[i], name));
  };
  let title = titleOf(work.title.trim(), matches);
  // Some importers turn a dash into a space. A matching filename can supply
  // the lost punctuation, but it can never supply the author's identity.
  if (!title && typeof work.sourceFilename === 'string') {
    const stem = work.sourceFilename.split(/[\\/]/).at(-1).replace(/\.[\w]+$/, '').replace(/_/g, ' ');
    if (fileWords(stem) === fileWords(work.title)) title = titleOf(stem, matches);
  }
  if (!title || !/[\p{L}\p{N}]/u.test(title)) return work;
  const shown = { ...work, title };
  if (!work.shortEdited && typeof work.short === 'string' && work.short) {
    if (work.short === work.title) shown.short = title;
    else if (work.short === computeShortTitle(work.title)) shown.short = computeShortTitle(title);
    else {
      const short = titleOf(work.short, matches);
      if (short && fold(title).startsWith(fold(short))) shown.short = short;
    }
  }
  return shown;
}

// Single-chapter imports sometimes use the book's title for the chapter too.
export function displayChapter(ch, work) {
  if (!ch.title || (ch.title !== work?.title && ch.title !== work?.short)) return ch;
  const shown = displayBook(work);
  if (shown === work) return ch;
  const title = ch.title === work.title ? shown.title : shown.short;
  return { ...ch, title, label: ch.label === ch.title ? title : ch.label, short: ch.short === ch.title ? title : ch.short };
}

export function computeShortTitle(title) {
  const s = String(title || '').replace(/\s+/g, ' ').trim();
  if (!s) return 'Untitled';
  let short = s;
  const slashIdx = short.indexOf(' / ');
  if (slashIdx > 3) short = short.slice(0, slashIdx);
  const idx = short.search(/[;:(]/);
  if (idx > 2) short = short.slice(0, idx);
  const orIdx = short.search(/,\s+or\b/i);
  if (orIdx > 3) short = short.slice(0, orIdx);
  return short.replace(/[\s,;:–—-]+$/, '').trim() || s;
}
