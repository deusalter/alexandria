// How novelists keep a book in folders: one for each part or chapter, with an outline, the people in it and old drafts beside
// them. Which folder is the book, which of those in it are its parts, and which files beside them are no chapters.
import { posix } from 'node:path';
import { ONLY_CHAPTERS } from './chapter-names.mjs';

const PART = /^(?:\d+[\s._-]+)?(?:part|book|act|teil|buch|partie|livre|acte|parte|libro|acto|atto)[\s._-]*(?:\d+|[ivxl]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?![\p{L}\p{N}])/iu;
const CHAPTER = /^(?:\d+[\s._-]+)?(?:ch(?:apter)?|kapitel|chapitre|cap[ií]tulo|capitolo)[\s._-]*(?:\d+|[ivxl]+)(?![\p{L}\p{N}])/iu;
const COUNTED = /^\d{1,3}(?:\.\d+)*(?![\p{L}\p{N}])/u;
/** Folders in which there are several books, each in its own. */
const SEVERAL = /^(?:(?:my )?(?:novels|manuscripts|fiction|stories|essays|books|series|writing|writings|works|projects|romane|romans|novelas|romanzi))$/i;
const unnumbered = (name) => name.replace(/^\d+(?:\.\d+)*[\s._-]+/, '').trim();
export const isSeveralFolder = (name) => SEVERAL.test(unnumbered(name));

/** What is beside a book, and not in it. */
const ABOUT = /^(?:(?:story|book|novel|plot|world|character|chapter|scene|series) ?)?(?:characters?|people|cast|persons|world(?:[\s-]?building)?|places|locations?|settings?|lore|magic|maps?|research|references|sources|notes?|ideas?|brainstorm(?:ing)?|outlines?|synopsis|summary|summaries|plot|timeline|chronology|structure|beats?|beat sheet|themes?|moodboard|images|pictures|attachments|assets|media|templates?|snippets|fragments|scraps|feedback|beta ?readers?|submissions?|query(?: letters?)?|marketing|to ?do|tasks|index|readme|overview|style ?sheet|glossary|bible|log|journal|figuren|personen|orte|recherche|notizen|personnages|lieux|personajes|lugares|investigaci[oó]n|personaggi|luoghi)$/i;
const OLDER = /^(?:old|older|archived?|superseded|replaced|obsolete|deprecated|previous|former|backups?|cuts?|deleted|discarded|unused|alte|vieux|viejos)(?:$|[\s._-])/iu;
const REVIEW_OR_ADMIN = /^(?:(?:essay|chapter|book|novel|draft|peer|agent|editorial|line|copy|dev(?:elopmental)?|writing|story)[\s._-]+)?(?:reviews?|feedback|critiques?|audits?|reports?|evaluations?|assessments?|rounds?|beta[\s._-]?readers?|applications?|admissions?|coursework|classes?|lectures?|seminars?|homework|assignments?|exams?|syllab(?:us|i)|meetings?|admin|finance|personal|health)(?:[\s._-]*\d+)?$/i;
const DRAFT = /^(?:\d+[\s._-]+)?(?:(?:first|second|third|fourth|\d(?:st|nd|rd|th)|final|rough|new|latest)[\s_-]+(?:drafts?|version)|(?:draft|version|v)[\s._-]*\d+)$/i;
/** A folder in a book that holds none of its chapters: people, places, old drafts, review rounds. */
export const isAside = (name) => ABOUT.test(unnumbered(name)) || OLDER.test(unnumbered(name)) || REVIEW_OR_ADMIN.test(unnumbered(name));

/** What a book begins or ends with, or has between its parts. */
export const OF_THE_BOOK = /^(?:prologue?|prolog|preface|vorwort|foreword|avant-propos|introduction|einleitung|epigraphs?|dedication|widmung|title page|front ?matter|back ?matter|interludes?|intermezzo|intermission|epilogue?|epilog|afterword|nachwort|coda|postscript|appendix|appendices|acknowledge?ments|author.s note|about the author)(?![\p{L}])/iu;
export const isExplicitChapterName = (stem) => OF_THE_BOOK.test(unnumbered(stem)) || CHAPTER.test(stem) || /^scene[\s._-]*\d/i.test(stem);
const isNamedChapter = (stem) => isExplicitChapterName(stem) || PART.test(stem) || COUNTED.test(stem);
const BARE_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const leaf = (folder) => posix.basename(folder);
const isIn = (folder, of) => folder !== of && (!of || folder.startsWith(`${of}/`));

/** The folders in `folder` that are its parts, or its chapters with scenes in them: none unless there are two of a kind. */
function partsIn(folder, { folders, notesIn, isBook }) {
  const kids = folders.filter((f) => f && (posix.dirname(f) === folder || (!folder && !f.includes('/'))) && !isAside(leaf(f)) && notesIn(f).length);
  const deeper = (f) => folders.some((x) => isIn(x, f) && !isAside(leaf(x)) && notesIn(x).length);
  const parts = kids.filter((f) => PART.test(leaf(f)));
  if (parts.length >= 2 && !(parts.every((f) => /^(?:\d+[\s._-]+)?(?:book|buch|livre|libro)/i.test(leaf(f))) && parts.some(deeper))) return parts;
  if (!folder) return []; // "10 Projects" beside "20 Areas" is how people keep a whole vault
  const counted = kids.filter((f) => CHAPTER.test(leaf(f)) || COUNTED.test(leaf(f)));
  // Numbered children (not explicitly named Chapter N) that each hold their own Draft/Manuscript/Chapters folder are separate works.
  const hasOwnBookFolder = (f) => !CHAPTER.test(leaf(f)) && folders.some((x) => isIn(x, f) && !/^scenes?$/i.test(leaf(x)) && (ONLY_CHAPTERS.test(leaf(x)) || DRAFT.test(leaf(x))) && notesIn(x).length);
  if (counted.some(hasOwnBookFolder)) return [];
  // "01 Alpha" and "02 Beta" may be projects or planning folders: it takes scenes ("1.2 Quay" or "Scene 2") or explicit Chapter N folders to say this is a book.
  const explicitChapterFolders = counted.some((f) => CHAPTER.test(leaf(f)));
  const said = explicitChapterFolders ? isNamedChapter : (stem) => /^(?:\d+\.\d|scene[\s._-]*\d)/i.test(stem);
  const all = counted.flatMap(notesIn), written = all.filter((f) => said(f.stem));
  return counted.length >= 2 && written.length * 2 >= all.length ? counted : [];
}

/**
 * Which folders are a book in parts, `Map(folder -> its parts)`: the outermost of them. `notesIn(folder)`: the notes in it,
 * however deep. `isBook(folder)`: whether its name says that it is one. `isReading(folder)`: it holds what others wrote.
 */
export function booksInParts(folders, { notesIn, isBook, isReading }) {
  const books = new Map();
  for (const folder of ['', ...folders].sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1))) {
    if ([...books.keys()].some((b) => isIn(folder, b)) || books.has(folder) || isReading(folder) || folder.split('/').some((name) => name && isAside(name))) continue;
    const parts = partsIn(folder, { folders, notesIn, isBook });
    if (parts.length) books.set(folder, parts);
  }
  return books;
}

/** The parts of a book lie at the top of the vault: the vault is the book. */
export const isPart = (folder) => PART.test(leaf(folder));

/**
 * Whether what is in a folder without notes of its own is a book by itself, and not the chapters or parts of one: the only
 * folder there ("Writing/The Bell"), several in "Novels", or one draft after another. `kids`: those with notes in them.
 */
export function holdsBooks(folder, kids) {
  const own = kids.filter((f) => !isAside(leaf(f)) && !PART.test(leaf(f)) && !CHAPTER.test(leaf(f)) && !COUNTED.test(leaf(f)));
  if (own.filter((f) => DRAFT.test(leaf(f))).length >= 2) return true;
  const named = own.filter((f) => !ONLY_CHAPTERS.test(leaf(f)));
  return named.length > 0 && named.length === kids.filter((f) => !isAside(leaf(f))).length && (named.length === 1 || SEVERAL.test(unnumbered(leaf(folder))));
}

/**
 * The notes in the folder of a manuscript that are no chapters of it: an outline, a list of people, and beside folders for
 * the parts whatever is neither numbered nor called as something that begins or ends a book. None when nothing else is there.
 */
export function besideChapters(owner, files) {
  const inside = (f) => (owner ? f.relPath.slice(owner.length + 1) : f.relPath);
  const loose = files.filter((f) => !inside(f).includes('/')), inFolders = [...new Set(files.map(inside).filter((x) => x.includes('/')).map((x) => x.split('/')[0]))];
  const parted = inFolders.length >= 2 && inFolders.filter((name) => PART.test(name) || CHAPTER.test(name) || COUNTED.test(name)).length >= 2;
  const numbered = files.filter((f) => isNamedChapter(f.stem)).length * 2 >= files.length;
  const aside = loose.filter((f) => BARE_ISO_DATE.test(f.stem.trim()) || (!isNamedChapter(f.stem) && (parted || (numbered && ABOUT.test(f.stem)))));
  return new Set(aside.length < files.length ? aside : []);
}
