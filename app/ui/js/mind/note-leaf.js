/* One of your notes as a page of a join. An agent names it 'note:<path>' and says where in its file the words stand;
   here the file is read and cut into its paragraphs. Nothing in it is changed: marks are drawn, not shown. */
import { api } from '../archive.js';
import { on } from '../bus.js';
import { h, lead } from '../dom.js';
import { blocksOf, headOf, inline } from './markdown.js';

const read = new Map(), // what has been read: its ref → { title, folder, content }
  old = new Set(); // of these, what may have been changed since: it stands until it has been read again
/** The notes may have been changed. */
export function readAgain() {
  for (const ref of read.keys()) old.add(ref);
}
on('archive:changed', readAgain);

export const isNote = ref => String(ref || '').startsWith('note:');
const pathOf = ref => String(ref).slice(5);

/** Reads the notes among these that have not been read, or not since they may have changed. True when one of them is new. */
export async function readNotes(refs) {
  const missing = [...new Set(refs)].filter(ref => isNote(ref) && (!read.has(ref) || old.has(ref)));
  const came = await Promise.all(
    missing.map(async ref => {
      const was = read.get(ref);
      old.delete(ref);
      try {
        const { note } = await api('GET', '/api/notes/file?path=' + encodeURIComponent(pathOf(ref)));
        if (typeof note?.content !== 'string') return false;
        read.set(ref, note);
        return !was || was.content !== note.content || was.title !== note.title || was.folder !== note.folder;
      } catch (e) {
        if (was && e.status === 404) return read.delete(ref); // it is gone
        if (was) old.add(ref); // not now: it is asked for again the next time
        return false;
      }
    }),
  );
  return came.some(Boolean);
}

/* On a page nothing can be pressed but its head: a link is its words. */
const still = {
  link: (_, shown) => shown,
  embed: () => '',
  address: (_, shown) => h('span', null, shown),
  tag: name => '#' + name,
};
const BESIDE = ['front', 'comment', 'rule', 'math', 'table', 'details'];
/** Marks at the start of a line are drawn as a page has them: a quotation without its arrows, a list with its points. */
const lines = text =>
  text
    .replace(/^ {0,3}(> ?)+(\[![^\]\n]+\][+-]? ?)?/gm, '')
    .replace(/^(\s*)[-*+] +(\[[ xX/-]\] +)?/gm, '$1• ')
    .replace(/(^| +)\^[\w-]+(?=\r?$)/gm, '');
/** Words of a note, as they are read. */
export const noteWords = text => inline(lines(text), still, true);
/** Words of a draft: headings without their signs, footnotes without their numbers, and no sources. */
export const HEADING = /^ {0,3}#{1,6}[ \t]+/;
export const draftWords = text =>
  noteWords(
    text
      .split('\n')
      .map(l => l.replace(HEADING, '').replace(/^\[\^[^\]\s]+\]:[ \t]*/, ''))
      .join('\n')
      .replace(/\s*(?<![\\[])\[(?:[^[\]]*?\s)?-?@[\p{L}\p{N}_{][^[\]]*\](?!\()/gu, ''),
  );
/** The same on one line. */
export const noteLine = text => inline(lines(text).replace(/\s*\n\s*/g, ' '), still);

export const noteTitle = n =>
  read.get(n.ref)?.title ||
  n.title ||
  pathOf(n.ref)
    .replace(/^.*\//, '')
    .replace(/\.\w+$/, '');

/** The first words of a note that say something, as its file has them: { start, end, quote }. Empty until it has been read. */
export function opening(ref) {
  const src = read.get(ref)?.content || '',
    title = noteTitle({ ref });
  const told = b =>
    src.slice(b.start, b.end).trim() &&
    !(b.kind === 'head' && headOf(b, src).words === title);
  const all = blocksOf(src).filter(b => !BESIDE.includes(b.kind) && told(b)),
    b = all.find(b => b.kind !== 'head') || all[0];
  if (!b) return { start: 0, end: 0, quote: '' };
  const quote = lead(src.slice(b.start, b.end), 34).lead,
    start = src.indexOf(quote, b.start);
  return { start, end: start + quote.length, quote };
}

/** The page n's words stand on, for join.js. If they are gone from the note, they stand alone. */
export function noteAsPage(n) {
  const note = read.get(n.ref),
    src = note?.content || '';
  let from = n.start;
  if (src.slice(n.start, n.end) !== n.quote) from = src.indexOf(n.quote);
  const all = src ? blocksOf(src).filter(b => !BESIDE.includes(b.kind)) : [];
  const at = from < 0 ? -1 : all.findIndex(b => b.start <= from && b.end >= from + n.quote.length);
  const title = noteTitle(n);
  const blocks = all.map(b => {
    const text = src.slice(b.start, b.end);
    return b.kind === 'head' ? { kind: 'h', text: headOf(b, src).words } : { kind: 'p', text };
  });
  const sign = at >= 0 && all[at].kind === 'head' ? headOf(all[at], src).at : 0;
  const start = at < 0 ? 0 : Math.max(0, from - all[at].start - sign);
  // Its own name at the top of the file is already at the head of the page.
  const named = at > 0 && blocks[0].kind === 'h' && blocks[0].text === title;
  return {
    name: title,
    chapter: (note ? note.folder : n.folder || '').split('/').filter(Boolean).join(' / '),
    cloth: 'var(--p-you)',
    text: at < 0 ? n.quote : blocks[at].text,
    start,
    end: start + n.quote.length,
    blocks: at < 0 ? [] : blocks.slice(named ? 1 : 0),
    at: at < 0 ? -1 : at - (named ? 1 : 0),
    yours: true,
    say: noteWords,
  };
}
