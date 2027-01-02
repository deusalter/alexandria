import { applyEdits } from './mend-words.mjs';

// Offsets are UTF-16 positions in the block as it stood at each operation.
// A mark ending on "Wait" or starting on "ing" should keep the whole word.
function edge(text, pos, side) {
  const letter = i => /\p{L}/u.test(text[i] || '');
  if (letter(pos - 1) && letter(pos)) {
    if (side === 'start') while (letter(pos - 1)) pos--;
    else while (letter(pos)) pos++;
  }
  return pos;
}

function excerpt(blocks, first, last) {
  const a = blocks.get(first.id), b = blocks.get(last.id);
  if (!a || !b || first.pos < 0 || last.pos < 0 || first.pos > a.text.length || last.pos > b.text.length) return null;
  if (a === b) return a.text.slice(first.pos, last.pos);
  const parts = [];
  for (const block of blocks.values()) {
    if (block === a) parts.push(a.text.slice(first.pos));
    else if (block === b) return parts.length ? [...parts, b.text.slice(0, last.pos)].join('\n') : null;
    else if (parts.length && block.text) parts.push(block.text);
  }
  return null;
}

// Refuse a stale, ambiguous or deleted anchor. No nearest-match fallback.
export function replaySpanOnChapter(id, start, end, quote, {
  oldBlocksById, newBlocksById, ops, toId = null, until = null,
}) {
  const original = oldBlocksById.get(id)?.text;
  if (typeof original !== 'string' || typeof quote !== 'string' || !quote.trim()) return null;
  const first = { id, pos: start }, last = { id: toId || id, pos: toId ? until : end };
  if (toId) {
    if (!Number.isInteger(start) || !Number.isInteger(until)) return null;
    const a = original.slice(start), b = oldBlocksById.get(toId)?.text?.slice(0, until);
    if (!a || !b || !quote.startsWith(a) || !quote.endsWith(b) || until > b.length) return null;
    const removed = new Set(ops.filter(op => op.type === 'remove').map(op => op.blockId));
    const retained = new Map([...oldBlocksById].filter(([key]) => !removed.has(key)));
    const normalize = value => value?.replace(/\s+/gu, ' ').trim();
    if (![oldBlocksById, retained].some(blocks => normalize(excerpt(blocks, first, last)) === normalize(quote))) return null;
  } else if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 ||
             end > original.length || original.slice(start, end) !== quote) {
    const at = original.indexOf(quote);
    if (at < 0 || original.indexOf(quote, at + 1) >= 0) return null;
    first.pos = at;
    last.pos = at + quote.length;
  }

  const live = new Map();
  const read = key => live.get(key) ?? oldBlocksById.get(key)?.text;
  for (const op of ops) {
    if (op.type === 'remove') {
      if (first.id === op.blockId || last.id === op.blockId) return null;
    } else if (op.type === 'edit') {
      const { text, mapOffset } = applyEdits(read(op.blockId), op.edits);
      live.set(op.blockId, text);
      for (const point of [first, last]) {
        if (point.id !== op.blockId) continue;
        const side = point === first ? 'start' : 'end';
        const touched = op.edits.some(e => point.pos >= e.start && point.pos <= e.end);
        point.pos = mapOffset(point.pos, side);
        if (touched) point.pos = edge(text, point.pos, side);
      }
    } else if (op.type === 'merge') {
      const separator = op.joinedWord === undefined ? ' ' : op.joinedWord ? '' : '-';
      const text = read(op.intoId).slice(0, op.clampPrev) + separator + read(op.fromId);
      live.set(op.intoId, text);
      for (const point of [first, last]) {
        if (point.id === op.fromId) {
          point.id = op.intoId;
          point.pos += op.offset;
        } else if (point.id === op.intoId) point.pos = Math.min(point.pos, op.clampPrev);
        else continue;
        if (op.joinedWord && point.pos === op.offset) {
          point.pos = edge(text, point.pos, point === first ? 'start' : 'end');
        }
      }
    } else return null;
  }
  for (const point of [first, last]) {
    if (read(point.id) !== newBlocksById.get(point.id)?.text) return null;
  }
  const next = excerpt(newBlocksById, first, last);
  if (!next?.trim()) return null;
  return {
    target: first.id, start: first.pos, quote: next,
    end: first.id === last.id ? last.pos : read(first.id).length,
    ...(first.id === last.id ? { clearTo: Boolean(toId) } : { to: last.id, until: last.pos }),
  };
}
