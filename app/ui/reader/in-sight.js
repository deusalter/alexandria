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

export function inSight(flow, sight, speaking = null) {
  const P = flow.active;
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
  // When a long scrolled chapter is banded with content-visibility:auto, locate the visible
  // band via outer band boxes first so probing off-screen blocks never forces band layout.
  let lo = 0, hi = entries.length;
  if (!flow.type.turned && P._bands?.length) {
    const bands = P._bands;
    const headCount = P._bandHeadCount || 0;
    const headLast = headCount > 0 ? entries.findLastIndex((e) => !e.el.parentElement?.classList.contains('blk-band')) : -1;
    let firstBandEl = null;
    if (headLast >= 0) {
      const hr = entries[headLast].el.getBoundingClientRect();
      if (hr.bottom >= top) {
        hi = Math.min(entries.length, headLast + 1);
      } else {
        lo = headLast + 1;
      }
    }
    if (lo < hi && hi === entries.length) {
      const bi = lower(bands.length, (k) => bands[k].el.getBoundingClientRect().bottom >= top);
      if (bi < bands.length) {
        firstBandEl = bands[bi].el;
        const firstInBand = entries.findIndex((e, idx) => idx >= lo && e.el.parentElement === firstBandEl);
        if (firstInBand >= 0) {
          lo = firstInBand;
          let lastBand = bi;
          while (lastBand + 1 < bands.length && bands[lastBand + 1].el.getBoundingClientRect().top <= bottom) lastBand++;
          const lastBandEl = bands[lastBand].el;
          let endIdx = lo;
          while (endIdx < entries.length && (entries[endIdx].el.parentElement === firstBandEl || entries[endIdx].el.parentElement === lastBandEl || (lastBand > bi && bands.slice(bi, lastBand + 1).some((b) => b.el === entries[endIdx].el.parentElement)))) endIdx++;
          hi = Math.max(lo, endIdx);
        }
      } else {
        lo = hi;
      }
    }
  }
  const first = lo + lower(hi - lo, i => {
    const boxes = rects(entries[lo + i]), r = boxes[boxes.length - 1];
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
