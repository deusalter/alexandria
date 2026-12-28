// A note lists its parts. A question may cross chapters. A citation names the two
// ends in one chapter whose paragraphs need not be numbered consecutively.
import { figureWords, ranges } from '../ui/reader/annotation-ranges.js';

export const bookWords = b => figureWords(b) ?? (Array.isArray(b.lines)
  ? b.lines.map(l => typeof l === 'string' ? l : l?.text || '').join('\n') : String(b.text || ''));

// Keep even an unplaced passage distinct from an ordinary one-paragraph note.
export function notePlace(a) {
  if (a.further === undefined) return {};
  if (ranges(a)) return { further: a.further };
  return { unplacedBlocks: Array.isArray(a.further) ? a.further.map(p => p?.block).filter(id => typeof id === 'string') : [] };
}

const flat = text => String(text).replaceAll('\u00ad', '').replace(/\s+/g, ' ').trim();
const name = id => typeof id === 'string' && id.trim() === id && !!id;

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
  if (!quote || start.includes(quote)) return [first];
  const lines = [start], ids = [first];
  let length = start.length;
  for (let i = at + 1; i < blocks.length && length < start.length + quote.length; i++) {
    const text = flat(bookWords(blocks[i]));
    if (!text) continue;
    if (!name(blocks[i].id)) return null;
    ids.push(blocks[i].id); lines.push(text); length += text.length + 1;
  }
  const joined = lines.join(' '), i = joined.indexOf(quote);
  if (i < 0 || i >= start.length) return null;
  let end = 0;
  for (let j = 0; j < lines.length; j++) {
    end += lines[j].length + (j ? 1 : 0);
    if (end >= i + quote.length) return ids.slice(0, j + 1);
  }
  return null;
}
