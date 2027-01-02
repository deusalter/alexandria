// A note lists its parts. A question may cross chapters. A citation names the two
// ends in one chapter whose paragraphs need not be numbered consecutively.
import { figureWords, ranges } from '../ui/reader/annotation-ranges.js';

export const bookWords = b => figureWords(b) ?? (Array.isArray(b.lines)
  ? b.lines.map(l => typeof l === 'string' ? l : l?.text || '').join('\n') : String(b.text || ''));

// Keep even an unplaced passage distinct from an ordinary one-paragraph note.
export function notePlace(a) {
  if (a.unplacedBlocks) return { unplacedBlocks: a.unplacedBlocks };
  if (a.further === undefined) return {};
  if (ranges(a)) return { further: a.further };
  return { unplacedBlocks: Array.isArray(a.further) ? a.further.map(p => p?.block).filter(id => typeof id === 'string') : [] };
}

const flat = text => String(text).replaceAll('\u00ad', '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replaceAll('–', '-').replace(/\s+/g, ' ').trim();
const name = id => typeof id === 'string' && id.trim() === id && !!id;

// Each paragraph belongs to its own chapter, even if the question starts in another.
export function anchorPlaces(anchor, first, archiveMap) {
  const isBookBlock = Boolean(first && !/^(?:note|note-folder|all):|^ms-/.test(first) && first.includes(':') && (/^t-[^:]+:/.test(first) || archiveMap?.textToWork?.has(first.split(':')[0])));
  if ((!anchor?.quote && anchor?.blockRefs === undefined) || !isBookBlock) {
    return first ? [{ ref: first, textId: anchor?.textId }] : [];
  }
  const foot = archiveMap?.anchorFootnotes?.get(first);
  const blocks = !anchor.blockRefs && archiveMap ? (foot ? [foot] : archiveMap.anchorBlocks || []) : null;
  const ids = passageBlocks({ ...anchor, ref: first }, blocks);
  return ids?.map(ref => ({ ref, textId: ref.split(':')[0] })) ?? null;
}

// null means that the passage cannot be placed as a whole.
export function passageBlocks(a, blocks) {
  const first = a.target || a.blockId || a.ref || a.block;
  if (a.unplacedBlocks || !name(first)) return null;
  if (a.further !== undefined) {
    const more = Array.isArray(a.further) && a.further.map(p => p?.block);
    return more?.length && more.every(name) ? [first, ...more] : null;
  }
  if (a.blockRefs !== undefined) {
    const ids = a.blockRefs;
    return Array.isArray(ids) && ids[0] === first && ids.every(name) ? ids : null;
  }
  if (!a.endBlockId && !blocks) return [first];
  const at = blocks?.findIndex(b => b.id === first) ?? -1;
  if (at < 0) return null;
  if (a.endBlockId) {
    const to = blocks.findIndex(b => b.id === a.endBlockId);
    if (to <= at) return null;
    const ids = blocks.slice(at, to + 1).map(b => b.id);
    return ids.every(name) ? ids : null;
  }
  // Earlier questions and errands kept just the first address and sometimes
  // folded all the line breaks to spaces. Find the words in reading order.
  const quote = flat(a.quote).replace(/ …$/, ''), start = flat(bookWords(blocks[at]));
  if (!quote) return [first];
  const lines = [start], ids = [first];
  let length = start.length;
  for (let i = at + 1; i < blocks.length && length < start.length + quote.length; i++) {
    const text = flat(bookWords(blocks[i]));
    if (!text) continue;
    if (!name(blocks[i].id)) return null;
    ids.push(blocks[i].id); lines.push(text); length += text.length + 1;
  }
  // All readings begin in the same paragraph. The last possible start reaches
  // furthest and includes every paragraph touched by the earlier readings too.
  const joined = lines.join(' '), last = joined.lastIndexOf(quote, start.length - 1);
  if (last < 0 || last >= start.length) return null;
  const stops = [];
  let end = 0;
  for (const line of lines) { end += line.length; stops.push(end); end++; }
  const cut = /\n\s*\n/.exec(a.quote);
  if (cut) {
    const boundary = flat(a.quote.slice(0, cut.index)).length;
    const expected = start.length - boundary;
    // A stanza can itself contain a blank line.
    if (expected < 0 || (!joined.startsWith(quote, expected) && !/\n\s*\n/.test(bookWords(blocks[at])))) return null;
  }
  return ids.slice(0, stops.findIndex(pos => pos >= last + quote.length) + 1);
}
