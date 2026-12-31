/* What an agent may lay out for you beyond type and order, each a verb of the hand (hand.js): passages side by side,
   a path through your books, a chapter folded to its argument, your desk with what you need for a chapter, books
   shelved by an idea, and the page the day begins with. The server has checked every reference; they are looked at once more here, because
   anything outside may call window.alexandria.direct. What each is for is in docs/design/mind.md. */
import { A, chapterOf, isChapter } from '../archive.js';
import { dayOf } from '../day-of.js';
import { workOf, bookName } from './work-of.js';
import { known } from './compositions.js';
import { hrefFor } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';

const KINDS = ['writing', 'reading', 'marked', 'question'];
const isNote = ref => String(ref || '').startsWith('note:');

const whole = id => String(id || '').split('/')[0];

/** Whether the page you are on is the one the desk was set for: any chapter of that manuscript, or that chapter of a book. */
export const atDesk = p => {
  const { surface, arg } = state.route;
  return surface === 'studio' ? !!arg && whole(arg) === whole(p.chapter) : surface === 'reader' && arg === p.chapter;
};

/** A new desk is seen at once: the book that stood open beside that draft gives way to it, and stands there again when the
    desk is stepped back (yes). Says whether there was one. */
export function book(p, yes) {
  const id = whole(p.chapter),
    key = 'beside.' + id;
  if (A.typeOf(id) !== 'manuscript' || store.get(key, false) === yes) return false;
  if (!(atDesk(p) && state.place?.desk?.stand(yes, true))) store.set(key, yes);
  return true;
}

const real = ref => typeof ref === 'string' && !!hrefFor(ref) && (isNote(ref) || !!workOf(ref).id); // an address that opens, in a book you have or among your notes
const PAGE = ['text', 'chapter', 'memory', 'annotation']; // what has words of its own to show, and what is in one
const aPage = ref => real(ref) && (isNote(ref) || !!chapterOf(ref) || PAGE.includes(A.typeOf(ref)) || isChapter(ref));
const refs = list => (Array.isArray(list) ? list.map(x => x?.ref) : list);
/** Whether a list of refs is as long as it may be, and each of them opens a page. */
const oneOf = (list, least, most, what) => {
  if (!Array.isArray(list) || list.length < least || list.length > most) return `That needs ${least} to ${most} ${what}.`;
  const at = list.findIndex(ref => !aPage(ref)),
    gone = list[at];
  if (at < 0) return null;
  if (typeof gone !== 'string') return 'One of them names nothing.';
  return real(gone) ? `“${gone}” is not a page.` : `“${gone}” is not in your archive.`;
};
const titled = p => (typeof p.title === 'string' && p.title.trim() ? null : 'It needs a title.');
const here = text => state.route.surface === 'reader' && state.route.arg === text;
const isDay = s => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const aimed = p => [p.words && `${p.words.toLocaleString('en')} words${p.until ? ' by ' + new Date(p.until + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(p.until.slice(0, 4) !== String(new Date().getFullYear()) && { year: 'numeric' }) }) : ''}`, p.day && `${p.day.toLocaleString('en')} a day`].filter(Boolean);
const n = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;

/* as: its name in hand.layout.laid. check: why it cannot be done, or null. said: in the list of what was done.
   short: beside the signature, in at most six words. goes: where it is seen. in: whether you are there.
   way: what gives way to it (false), and comes back when it is stepped back (true); says whether anything did.
   over: for something that stands for one day, whether that day is gone. It is signed on its own page only, and is not kept. */
export const LAID = {
  'passages.gather': {
    as: 'gathered',
    check: p => titled(p) || oneOf(refs(p.passages), 2, 6, 'passages'),
    said: p => `laid ${n(p.passages.length, 'passage')} side by side: “${p.title}”`,
    short: p => `${n(p.passages.length, 'passage')} side by side`,
    goes: () => '#gathered',
    in: () => state.route.surface === 'gathered',
  },
  'thread.follow': {
    as: 'path',
    check: p => titled(p) || oneOf(refs(p.stops), 3, 24, 'stops'),
    said: p => `laid a path of ${n(p.stops.length, 'page')}: “${p.title}”`,
    short: p => `a path of ${n(p.stops.length, 'page')}`,
    goes: p => hrefFor(p.stops[0].ref),
    in: p => p.stops.some(s => hrefFor(s.ref).split('?')[0] === state.route.hash.split('?')[0]),
  },
  'page.fold': {
    as: 'fold',
    check: p =>
      !real(p.text)
        ? `“${p.text}” is not in your archive.`
        : oneOf(p.keep, 1, 4000, 'paragraphs') ||
          (p.keep.every(id => chapterOf(id) === p.text) ? null : 'Those paragraphs are not all in that chapter.'),
    said: p => `folded ${bookName(p.text)} to ${n(new Set(p.keep).size, 'paragraph')}`,
    short: p => `folded to ${n(new Set(p.keep).size, 'paragraph')}`,
    goes: p => (here(p.text) ? null : hrefFor(p.text)),
    in: p => here(p.text),
  },
  'desk.set': {
    as: 'desk',
    check: p =>
      !['text', 'chapter'].includes(A.typeOf(p.chapter)) && !isChapter(p.chapter)
        ? `“${p.chapter}” is not a chapter in your archive.`
        : oneOf(p.beside, 1, 5, 'things'),
    said: p => `set your desk for “${A.get(p.chapter)?.title || bookName(p.chapter)}”`,
    short: p => `${n(p.beside.length, 'leaf').replace('leafs', 'leaves')} on your desk`,
    goes: p => (atDesk(p) && state.route.arg === p.chapter ? null : hrefFor(p.chapter)),
    in: atDesk,
    way: book,
  },
  'draft.aim': {
    as: 'aim',
    check: p => {
      const count = x => x === undefined || (Number.isInteger(x) && x > 0);
      if (A.typeOf(p.manuscript) !== 'manuscript') return `“${p.manuscript}” is not a manuscript in your archive.`;
      if (!count(p.words) || !count(p.day) || !(p.words || p.day)) return 'It needs a number of words.';
      return p.until === undefined || (p.words && isDay(p.until)) ? null : 'It needs a length and a day.';
    },
    said: p => `set a target for “${A.get(p.manuscript)?.title || 'your manuscript'}”: ${aimed(p).join(', ')}`,
    short: p => aimed(p)[0],
    goes: p => (LAID['draft.aim'].in(p) ? null : '#studio/' + p.manuscript),
    in: p => state.route.surface === 'studio' && (state.route.arg || '').split('/')[0] === p.manuscript,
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
  // A picture of the graph (mind/pictures.js): { id }, or 'none'. graph, title and its maker are filled in here.
  'graph.wear': {
    as: 'worn',
    check: p => {
      if (p.id === 'none') p.id = null;
      const c = p.id && known().find(x => x.id === p.id);
      if (c) Object.assign(p, { graph: c.graph, title: c.title, maker: c.agent, made: c.made });
      return p.id === null || p.title ? null : 'There is no such picture of your graph.';
    },
    said: p => (p.id ? `put “${p.title}” on your graph` : 'took the picture off your graph'),
    // whoever painted it signs it at the foot of the graph: beside another name it says what that one did
    short: (p, by) => (p.id ? `${p.maker && by && p.maker !== by ? 'put on ' : ''}“${p.title}”` : 'your graph as it is'),
    goes: () => '#graph',
    in: () => state.route.surface === 'graph' && !state.route.arg,
  },
  'morning.compose': {
    as: 'morning',
    check: p => {
      p.day ||= dayOf(); // asked for here, it is for today
      const kinds = [...KINDS, 'passage'], { lead, order = [], passage: s, question: q } = p;
      if (!kinds.includes(lead) || !Array.isArray(order) || order.length > 3 || order.some(k => !kinds.includes(k))) return `The page holds up to four of these: ${kinds.join(', ')}.`;
      if (s ? !real(s.ref) || !String(s.quote || '').trim() : lead === 'passage') return 'That passage is not in your archive.';
      return q && !(String(q.text || '').trim() && String(q.words || '').trim() && hrefFor(q.about)) ? 'That question is about nothing in your archive.' : null;
    },
    said: () => 'composed the morning page',
    short: () => 'the morning page',
    goes: () => (state.route?.surface === 'morning' ? null : '#morning'),
    in: () => state.route?.surface === 'morning',
    over: p => p.day !== dayOf(),
  },
};
/** The verbs this interface can carry out that name things in the archive: told to the server with every question. */
export const LAID_VERBS = Object.keys(LAID);
