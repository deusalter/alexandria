/* What somebody sees of a vault before it is copied: how old each folder is, and what was written in it last. */
import { copyOfNote } from '../sync/pages.mjs';
import { ANY_DATE_IN_NAME_RE, isValidIsoDate, mtimeToIsoDate } from './obsidian-scan.mjs';

const LATEST = 4;
const OLDEST = '1985'; // a note named after a day in 1863 was not written on it, and a clock that was never set says 1970

const written = (day) => (day && isValidIsoDate(day) && day.slice(0, 4) >= OLDEST ? day : null);

/** The days a file was begun and last written on, as well as anybody can tell: a day in its name or its head goes before the clock's. */
export function daysOf(file) {
  const said = written(file.day) || written(ANY_DATE_IN_NAME_RE.exec(file.name)?.[1]) || written(file.fmDate);
  const clock = file.mtimeMs > 0 ? written(mtimeToIsoDate(file.mtimeMs)) : null;
  const born = file.bornMs > 0 ? written(mtimeToIsoDate(file.bornMs)) : null;
  const first = [said, clock, born].filter(Boolean).sort()[0] || null;
  return { first, last: said || clock };
}

/** Of the files that lie in one folder, and not in one deeper: its first day, its last, and the notes written last. */
export function agesOf(files) {
  let since = null;
  let until = null;
  const notes = [];
  const names = files.map((f) => f.name);
  for (const file of files) {
    const { first, last } = daysOf(file);
    if (first && (!since || first < since)) since = first;
    if (last && (!until || last > until)) until = last;
    // A second copy that a sync program made is not listed as a note of yours, here or anywhere.
    if (file.isNote && !file.name.toLowerCase().endsWith('.excalidraw.md') && !copyOfNote(file.name, names)) notes.push({ title: file.title, at: last || '', begins: file.opening || '', ms: file.mtimeMs });
  }
  notes.sort((a, b) => b.at.localeCompare(a.at) || b.ms - a.ms);
  return { since, until, latest: notes.slice(0, LATEST).map(({ title, at, begins }) => ({ title, at, begins })) };
}
