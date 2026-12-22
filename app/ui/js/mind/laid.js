/* What an agent may lay out for you beyond type and order, each a verb of the hand (hand.js): passages side by side,
   and books shelved by an idea. The server has checked every reference; they are looked at once more here, because
   anything outside may call window.alexandria.direct. What each is for is in docs/design/mind.md. */
import { A, chapterOf, isChapter } from '../archive.js';
import { workOf } from './things.js';
import { hrefFor } from '../router.js';
import { state } from '../state.js';

const real = ref => typeof ref === 'string' && !!hrefFor(ref) && !!workOf(ref).id; // an address that opens, in a book you have
const PAGE = ['text', 'chapter', 'memory', 'annotation']; // what has words of its own to show, and what is in one
const aPage = ref => real(ref) && (!!chapterOf(ref) || PAGE.includes(A.typeOf(ref)) || isChapter(ref));
/** Whether a list is as long as it may be, and each ref in it opens a page. */
const oneOf = (list, least, most, what) => {
  if (!Array.isArray(list) || list.length < least || list.length > most) return `That needs ${least} to ${most} ${what}.`;
  const refs = list.map(x => x?.ref),
    at = refs.findIndex(ref => !aPage(ref));
  if (at < 0) return null;
  return real(refs[at])
    ? `“${refs[at]}” is not a page.`
    : refs[at]
      ? `“${refs[at]}” is not in your archive.`
      : 'One of them names nothing.';
};
const titled = p => (typeof p.title === 'string' && p.title.trim() ? null : 'It needs a title.');
const n = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

/* as: its name in hand.layout.laid. check: why it cannot be done, or null. said: in the list of what was done.
   short: beside the signature, in at most six words. goes: where it is seen. in: whether you are there. */
export const LAID = {
  'passages.gather': {
    as: 'gathered',
    check: p => titled(p) || oneOf(p.passages, 2, 6, 'passages'),
    said: p => `laid ${n(p.passages.length, 'passage')} side by side: “${p.title}”`,
    short: p => `${n(p.passages.length, 'passage')} side by side`,
    goes: () => '#gathered',
    in: () => state.route.surface === 'gathered',
  },
  'library.group': {
    as: 'shelves',
    check: p => {
      if (titled(p)) return titled(p);
      if (!Array.isArray(p.groups) || p.groups.length < 2 || p.groups.length > 8) return 'That needs 2 to 8 shelves.';
      const ids = p.groups.flatMap(g => (g && Array.isArray(g.ids) ? g.ids : [null]));
      if (p.groups.some(g => !g || !String(g.name || '').trim())) return 'Every shelf needs a name.';
      if (p.groups.some(g => !g.ids || !g.ids.length)) return 'Every shelf needs a book.';
      const gone = ids.find(id => !['work', 'manuscript'].includes(A.typeOf(id)));
      if (gone !== undefined) return `“${gone}” is not a book of yours.`;
      return new Set(ids).size < ids.length ? 'A book can stand on one shelf only.' : null;
    },
    said: p => `shelved your books on ${n(p.groups.length, 'shelf').replace('shelfs', 'shelves')}: “${p.title}”`,
    short: p => `${p.groups.length} shelves`,
    goes: () => (state.route.surface === 'library' ? null : '#library'),
    in: () => state.route.surface === 'library',
  },
};
/** The verbs this interface can carry out that name things in the archive: told to the server with every question. */
export const LAID_VERBS = Object.keys(LAID);
