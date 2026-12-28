// Offsets in a chapter count the book's words, even where the type has
// changed or a paragraph is broken across two leaves.
import { wordsAt } from '../studio/count.js';
import { headOf, rangeOf } from './offsets.js';

const known = new WeakMap();
function index(P) {
  if (known.get(P)?.blocks === P.blocks) return known.get(P);
  const entries = [], leaves = [], byBlock = new Map();
  let length = 0;
  for (const block of P.blocks.values()) {
    const { el, b } = block;
    const starts = wordsAt(el._text || '').map(w => w.at);
    if (!starts.length) continue;
    // Marking resets the element in this entry without changing a word of it.
    const item = { get el() { return block.el; }, starts, offset: length };
    byBlock.set(b.id, item);
    entries.push(item);
    for (const x of [{ page: b.page, pageLabel: b.pageLabel, offset: 0 }, ...(b.pageBreaks || [])]) {
      const page = x.page || x.pageLabel;
      if (page && leaves.at(-1)?.page !== page)
        leaves.push({ page, from: length + lower(starts.length, i => starts[i] >= x.offset) });
    }
    length += starts.length;
  }
  const result = { entries, leaves, length, byBlock, blocks: P.blocks };
  known.set(P, result);
  return result;
}

// First element for which yes holds, or n.
function lower(n, yes) {
  let i = 0;
  while (i < n) { const mid = (i + n) >> 1; if (yes(mid)) n = mid; else i = mid + 1; }
  return i;
}

function printed({ leaves, length }, from, to) {
  let pages = 0;
  for (let i = 0; i < leaves.length && leaves[i].from < to; i++) {
    const start = leaves[i].from, end = leaves[i + 1]?.from ?? length;
    if (end > start && end > from) pages += (Math.min(to, end) - Math.max(from, start)) / (end - start);
  }
  return pages || undefined;
}

function chapterInSight(P, flow, sight, speaking = null) {
  if (!P || P.chapter.scan || !P.col.isConnected) return null;
  const idx = index(P), { entries, length } = idx;
  const result = (from, to) => to > from ? { chapter: P.id, from, to, length, pages: printed(idx, from, to) } : null;
  if (speaking) {
    const item = idx.byBlock.get(speaking.place.block);
    if (!item || speaking.place.textId !== P.id) return null;
    const at = speaking.word?.start ?? speaking.from;
    const from = item.offset + lower(item.starts.length, i => item.starts[i] >= at);
    return result(from, item.offset + item.starts.length);
  }
  const { left, right, top, bottom } = sight;
  const side = r => {
    if (!r) return 0;
    const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    if (flow.type.turned && (x < left || x > right)) return (x < left) !== flow.rtl ? -1 : 1;
    return y < top ? -1 : y > bottom ? 1 : 0;
  };
  const rects = ({ el }) => el.getClientRects();
  // Only the two edges need individual word ranges. The opening and the
  // furniture in the margins have no entry here.
  const first = lower(entries.length, i => {
    const boxes = rects(entries[i]), r = boxes[boxes.length - 1];
    return !r || (flow.type.turned ? side(r) >= 0 : r.bottom >= top);
  });
  let from, to;
  for (let j = first; j < entries.length; j++) {
    const entry = entries[j], { el, starts, offset } = entry, boxes = rects(entry);
    if (!boxes.length || el.classList.contains('shut')) { if (from != null) break; continue; }
    if (flow.type.turned ? side(boxes[0]) > 0 : boxes[0].top > bottom) break;
    const at = i => {
      const range = rangeOf(el, starts[i], starts[i] + 1);
      return side(range && headOf(range));
    };
    const a = lower(starts.length, i => at(i) >= 0), b = lower(starts.length, i => at(i) > 0);
    if (b <= a) continue;
    from ??= offset + a;
    to = offset + b;
    if (b < starts.length) break;
  }
  return result(from, to);
}

export function inSight(flow, sight, speaking = null) {
  const P = flow.active;
  if (!P || P.chapter.scan || !P.col.isConnected) return null;
  const main = chapterInSight(P, flow, sight, speaking);
  if (speaking || !flow.type.turned || !flow.paired?.col?.isConnected) return main;
  const other = chapterInSight(flow.paired, flow, flow.paired.col.getBoundingClientRect(), null);
  if (!other) return main;
  if (!main) return other;
  // Always keep the earlier chapter (left page in LTR / right page in RTL) first and the next chapter in `also`.
  return flow.pairSide === 'verso' ? { ...other, also: main } : { ...main, also: other };
}
