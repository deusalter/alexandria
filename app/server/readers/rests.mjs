// What a piece of work rests on. A letter says things about chapters, about what was planned for them, about what you marked in
// books, and about everything that an earlier letter was told; none of that can be read off its words. So each letter keeps a
// list of what went into it, and is looked at again before anything made of it leaves: one thing on the list closed since, and
// none of it goes out any more, however it was put.
//
//   { kind: 'chapter', ref: 'ms-x/03' }
//   { kind: 'plan', ref: 'kind:plan' }                          what was planned for the chapters
//   { kind: 'after', ref: 'ms-x:after' }                       what you said the work is after
//   { kind: 'mark', ref: 'a-…', work, text, blocks: [...] }     a passage you marked while you read
//   { kind: 'note', ref: 'note:…' }                            a page of yours that holds as a rule for this work
import { formatChapterId } from '../manuscripts/paths.mjs';
import { numberingOf } from '../manuscripts/chapter-numbers.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import { filterOutboundItems } from '../memory/privacy.mjs';
import { noteThatWas } from '../history/engine.mjs';
import { isFiledRefPresent, isNoteAllowedForAgents } from '../notes/privacy.mjs';

export const ofChapter = (ms, n) => ({ kind: 'chapter', ref: formatChapterId(ms, n) });
export const PLANNED = { kind: 'plan', ref: 'kind:plan' };
export const afterIt = (ms) => ({ kind: 'after', ref: `${ms}:after` });
export const ofMark = (s) => ({ kind: 'mark', ref: s.ref, work: s.workId, text: s.textId, blocks: s.blocks || [] });

export const ofNote = (ref) => ({ kind: 'note', ref });

/** Several lists as one, each thing once. */
export const together = (...lists) => [...new Map(lists.flat().filter(Boolean).map((r) => [`${r.kind} ${r.ref}`, r])).values()];
/** What a letter rests on; the chapters it is about are always among it. */
export const restsOf = (ms, letter) => together(letter.about.chapters.map((n) => ofChapter(ms, n)), letter.rests || []);

/** The same work under other chapter numbers (a second move from Obsidian can give them): then nobody can say which chapter a number meant. */
export const sameNumbers = (manuscript, it) => (it.numbering || numberingOf({})) === numberingOf(manuscript);
export const numbersOf = (manuscript) => (numberingOf(manuscript) === numberingOf({}) ? {} : { numbering: numberingOf(manuscript) });

const isText = (x) => typeof x === 'string' && x !== '';
/** -> async (rests): whether all of them may be read by agents at this moment. Ask for a new one at every look: it remembers the rules. */
export function lookAgain(archiveDir, ms) {
  const allows = new Map(), known = new Map(), allowOf = (work) => { if (!allows.has(work)) allows.set(work, bookAllowance(archiveDir, work)); return allows.get(work); };
  const one = async (r) => {
    if (r?.kind === 'plan') return (await allowOf(ms)).mayGo('kind:plan', 'plan');
    if (r?.kind === 'after') return (await allowOf(ms)).mayGo(`${ms}:after`, 'after');
    if (r?.kind === 'chapter' && isText(r.ref)) return (await allowOf(ms)).mayGo(r.ref, 'chapter') && passes([{ ref: r.ref, manuscriptId: ms, kind: 'chapter', text: '' }]);
    if (r?.kind === 'note' && isText(r.ref)) {
      // Under the name it has now. Where it went nobody knows when it is gone altogether: then it counts as closed.
      const was = r.ref.slice('note:'.length), is = await isFiledRefPresent(archiveDir, r.ref) ? was : await noteThatWas(archiveDir, was).catch(() => null), ref = `note:${is}`;
      return is !== null && await isNoteAllowedForAgents(archiveDir, is) && (await allowOf(ms)).mayGo(ref, 'note') && passes([{ ref, kind: 'linked-note', manuscriptId: ms, text: '' }]);
    }
    if (r?.kind !== 'mark' || ![r.ref, r.work, r.text].every(isText)) return false; // nobody knows what it was
    // To the reader's settings of a book a mark is one of your notes in it. The book it stands in may have been left out of this work too.
    const its = await allowOf(r.work), here = await allowOf(ms), blocks = (Array.isArray(r.blocks) ? r.blocks : []).filter(isText), at = { workId: r.work, textId: r.text, text: '' };
    if ([its, here].some((a) => !a.mayGo(r.ref, 'note') || !a.mayGo(r.text, 'chapter') || !a.mayGo(r.work, 'book') || blocks.some((b) => !a.mayGo(b, 'block')))) return false;
    return passes([{ ref: r.ref, kind: 'mark', ...at }, ...blocks.map((ref) => ({ ref, kind: 'block', ...at }))]);
  };
  const passes = async (items) => !(await filterOutboundItems(archiveDir, items)).excluded.length;
  return async (rests) => {
    for (const r of rests) { const key = JSON.stringify(r); if (!known.has(key)) known.set(key, one(r)); if (!await known.get(key)) return false; }
    return true;
  };
}
