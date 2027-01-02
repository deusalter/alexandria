import { ranges } from '../../ui/reader/annotation-ranges.js';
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

/**
 * Replay a single UTF-16 block offset (`place.*.at`, `mid.at`, `bookmarks[*].at`) through
 * chapter mend operations. Returns `{ block, at }` or `null` if the block was removed.
 */
export function replayOffsetOnChapter(id, at, { oldBlocksById, newBlocksById, ops }) {
  const original = oldBlocksById?.get(id)?.text;
  if (typeof original !== 'string') return null;
  const point = { id, pos: Number.isInteger(at) ? Math.max(0, Math.min(original.length, at)) : 0 };
  const live = new Map();
  const read = key => live.get(key) ?? oldBlocksById.get(key)?.text;
  for (const op of ops || []) {
    if (op.type === 'remove') {
      if (point.id === op.blockId) return null;
    } else if (op.type === 'edit') {
      const { text, mapOffset } = applyEdits(read(op.blockId), op.edits);
      live.set(op.blockId, text);
      if (point.id === op.blockId) {
        point.pos = Math.max(0, Math.min(text.length, mapOffset(point.pos, 'start')));
      }
    } else if (op.type === 'merge') {
      const separator = op.joinedWord === undefined ? ' ' : op.joinedWord ? '' : '-';
      const text = read(op.intoId).slice(0, op.clampPrev) + separator + read(op.fromId);
      live.set(op.intoId, text);
      if (point.id === op.fromId) {
        point.id = op.intoId;
        point.pos += op.offset;
      } else if (point.id === op.intoId) {
        point.pos = Math.min(point.pos, op.clampPrev);
      }
    } else return null;
  }
  const finalBlock = newBlocksById?.get(point.id);
  if (!finalBlock || read(point.id) !== finalBlock.text) return null;
  return { block: point.id, at: Math.max(0, Math.min(finalBlock.text.length, point.pos)) };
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

/**
 * Replay a multi-paragraph mark with `further: [{ block, start, end }]` through chapter mend operations.
 * Coalesces adjacent parts if a cut paragraph was rejoined into one block.
 */
export function replayFurtherOnChapter(rec, { oldBlocksById, newBlocksById, ops }) {
  const parts = ranges(rec);
  if (!parts || parts.length < 2) return null;
  const mapped = [];
  for (const part of parts) {
    const placed = replaySpanOnChapter(part.block, part.start, part.end, part.quote, {
      oldBlocksById, newBlocksById, ops,
    });
    if (!placed) return null;
    const prev = mapped.at(-1);
    if (prev && prev.block === placed.target) {
      const blkText = newBlocksById.get(prev.block)?.text;
      if (typeof blkText !== 'string') return null;
      const start = Math.min(prev.start, placed.start);
      const end = Math.max(prev.end, placed.end);
      prev.start = start;
      prev.end = end;
      prev.quote = blkText.slice(start, end);
    } else {
      mapped.push({ block: placed.target, start: placed.start, end: placed.end, quote: placed.quote });
    }
  }
  const [first, ...rest] = mapped;
  return {
    target: first.block,
    start: first.start,
    end: first.end,
    quote: mapped.map(p => p.quote).join('\n\n'),
    ...(rest.length
      ? { further: rest.map(({ block, start, end }) => ({ block, start, end })) }
      : { clearFurther: true }),
  };
}

/** Build sorted inverse edits and cumulative deltas for mapping post-edit offsets back to pre-edit offsets. */
function buildInverseEdits(beforeText, rawEdits) {
  const sorted = (rawEdits || []).slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const invEdits = [];
  const deltas = [0];
  let cursor = 0;
  let delta = 0;
  for (const e of sorted) {
    if (e.start < cursor || e.start > e.end || e.end > beforeText.length) continue;
    const newStart = e.start + delta;
    const newEnd = newStart + e.replace.length;
    const oldSlice = beforeText.slice(e.start, e.end);
    invEdits.push({ start: newStart, end: newEnd, replace: oldSlice });
    deltas.push(deltas[deltas.length - 1] + (oldSlice.length - (newEnd - newStart)));
    delta += e.replace.length - (e.end - e.start);
    cursor = e.end;
  }
  return { invEdits, deltas };
}

/**
 * Map a UTF-16 offset in `afterText` back to `beforeText` through inverse edits.
 * Zero-length insertions (`start === end`, e.g. restoring deleted `"¬ "`) keep `'end'` before
 * the restored gap and push `'start'` after it so halves like `"Wait"` and `"ing"` stay exact.
 * Offsets strictly inside a replaced span (`start < pos < end`, e.g. inside expanded `"fi"` <- `"ﬁ"`)
 * snap outward (`start` -> start of `replace`, `end` -> end of `replace`) so no mark collapses empty.
 */
function mapBackEdit(pos, side, invEdits, deltas) {
  let lo = 0;
  let hi = invEdits.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (invEdits[mid].start < pos) lo = mid + 1;
    else hi = mid;
  }
  // Handle zero-length insertion starting right at `pos`.
  if (lo < invEdits.length && invEdits[lo].start === pos && invEdits[lo].end === pos) {
    const e = invEdits[lo];
    const base = e.start + deltas[lo];
    return side === 'start' ? base + e.replace.length : base;
  }
  if (lo === 0) return pos;
  const idx = lo - 1;
  const e = invEdits[idx];
  if (pos >= e.end) return pos + deltas[lo];
  const base = e.start + deltas[idx];
  return side === 'end' ? base + e.replace.length : base;
}

/**
 * Deterministic edit script turning `fromText` into `toText` (used for footnotes and legacy backups
 * that predate stored `opsByChapter`). Trims common prefix/suffix, then runs bounded DP over tokens.
 */
export function diffTextsToEdits(fromText, toText) {
  if (fromText === toText) return [];
  let p = 0;
  const minLen = Math.min(fromText.length, toText.length);
  while (p < minLen && fromText.charCodeAt(p) === toText.charCodeAt(p)) p++;
  let s = 0;
  while (
    s < minLen - p &&
    fromText.charCodeAt(fromText.length - 1 - s) === toText.charCodeAt(toText.length - 1 - s)
  ) s++;
  const midA = fromText.slice(p, fromText.length - s);
  const midB = toText.slice(p, toText.length - s);
  if (!midA && !midB) return [];

  // Prefer exact character-level alignment for typical footnotes/paragraphs (keeps ligature +
  // soft-hyphen edits like "ﬁ" / "¬ " exact inside words); fall back to word tokens for huge blocks.
  const tokenize = (str) => str.match(/\p{L}+|\p{N}+|[ \t]+|[\s\S]/gu) || [];
  let tokA;
  let tokB;
  if (midA.length * midB.length <= 120000) {
    tokA = Array.from(midA);
    tokB = Array.from(midB);
  } else {
    tokA = tokenize(midA);
    tokB = tokenize(midB);
  }
  const n = tokA.length;
  const m = tokB.length;
  if (n * m > 120000) {
    return [{ start: p, end: fromText.length - s, replace: midB }];
  }

  const dp = new Uint32Array((n + 1) * (m + 1));
  const cols = m + 1;
  for (let i = n - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    const a = tokA[i];
    for (let j = m - 1; j >= 0; j--) {
      if (a === tokB[j]) dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      else {
        const down = dp[nextOff + j];
        const right = dp[rowOff + j + 1];
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  const edits = [];
  let i = 0;
  let j = 0;
  let offA = p;
  let curStart = -1;
  let curEnd = -1;
  let curRep = '';
  const flush = () => {
    if (curStart >= 0) {
      edits.push({ start: curStart, end: curEnd, replace: curRep });
      curStart = -1; curEnd = -1; curRep = '';
    }
  };
  while (i < n || j < m) {
    if (i < n && j < m && tokA[i] === tokB[j]) {
      flush();
      offA += tokA[i].length;
      i++;
      j++;
    } else if (i < n && (j === m || dp[(i + 1) * cols + j] >= dp[i * cols + j + 1])) {
      if (curStart < 0) { curStart = offA; curEnd = offA; }
      offA += tokA[i].length;
      curEnd = offA;
      i++;
    } else {
      if (curStart < 0) { curStart = offA; curEnd = offA; }
      curRep += tokB[j];
      j++;
    }
  }
  flush();
  return edits;
}

/**
 * Forward-simulate `ops` on `oldBlocksById` to produce both the exact post-mend blocks map
 * (`newBlocksById`) and the reversible `steps` stack for carrying post-mend marks back by position.
 */
export function buildChapterReplay(oldBlocksById, ops) {
  const live = new Map();
  const removed = new Set();
  const steps = [];
  const read = (key) => live.get(key) ?? oldBlocksById.get(key)?.text;

  for (const op of ops || []) {
    if (op.type === 'remove') {
      removed.add(op.blockId);
      steps.push({ type: 'remove', blockId: op.blockId });
    } else if (op.type === 'edit') {
      const beforeText = read(op.blockId);
      if (typeof beforeText !== 'string') return null;
      const { text: afterText } = applyEdits(beforeText, op.edits);
      const { invEdits, deltas } = buildInverseEdits(beforeText, op.edits);
      live.set(op.blockId, afterText);
      steps.push({ type: 'edit', blockId: op.blockId, beforeText, afterText, invEdits, deltas });
    } else if (op.type === 'merge') {
      const prevText = read(op.intoId);
      const nextText = read(op.fromId);
      if (typeof prevText !== 'string' || typeof nextText !== 'string') return null;
      const separator = op.joinedWord === undefined ? ' ' : op.joinedWord ? '' : '-';
      const mergedText = prevText.slice(0, op.clampPrev) + separator + nextText;
      live.set(op.intoId, mergedText);
      removed.add(op.fromId);
      steps.push({
        type: 'merge',
        intoId: op.intoId,
        fromId: op.fromId,
        offset: op.offset,
        clampPrev: op.clampPrev,
        joinedWord: op.joinedWord,
        prevText,
        nextText,
      });
    } else {
      return null;
    }
  }

  const newBlocksById = new Map();
  for (const [id, b] of oldBlocksById) {
    if (removed.has(id)) continue;
    newBlocksById.set(id, { id, text: read(id) });
  }
  return { newBlocksById, steps };
}

/**
 * Map a post-mend span `[start, end]` back onto `beforeText` using the exact sequential forward
 * edit passes applied during mending (inverse of `applyEdits`). Accepts either an array of passes
 * (`Array<Array<Edit>>`) or a single pass (`Array<Edit>`). Returns `{ start, end, quote }` or `null`.
 */
export function reverseSpanByEdits(beforeText, rawPasses, start, end) {
  if (typeof beforeText !== 'string' || !Array.isArray(rawPasses) || !rawPasses.length) return null;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
  const passes = Array.isArray(rawPasses[0]) ? rawPasses : [rawPasses];
  const steps = [];
  let cur = beforeText;
  for (const edits of passes) {
    if (!Array.isArray(edits) || !edits.length) continue;
    const { text: afterText } = applyEdits(cur, edits);
    const { invEdits, deltas } = buildInverseEdits(cur, edits);
    steps.push({ beforeText: cur, invEdits, deltas });
    cur = afterText;
  }
  let s = start;
  let e = end;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    s = Math.max(0, Math.min(step.beforeText.length, mapBackEdit(s, 'start', step.invEdits, step.deltas)));
    e = Math.max(0, Math.min(step.beforeText.length, mapBackEdit(e, 'end', step.invEdits, step.deltas)));
  }
  if (e <= s) return null;
  const quote = beforeText.slice(s, e);
  return quote.trim() ? { start: s, end: e, quote } : null;
}

/** Map a span `[start, end]` in `fromText` to `toText` using a diff edit script. */
export function mapSpanByDiff(fromText, toText, start, end) {
  if (typeof fromText !== 'string' || typeof toText !== 'string') return null;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > fromText.length) return null;
  if (fromText === toText) return { start, end, quote: toText.slice(start, end) };
  const rawEdits = diffTextsToEdits(fromText, toText);
  const deltas = [0];
  for (const e of rawEdits) deltas.push(deltas[deltas.length - 1] + (e.replace.length - (e.end - e.start)));
  const s = Math.max(0, Math.min(toText.length, mapBackEdit(start, 'start', rawEdits, deltas)));
  const e = Math.max(0, Math.min(toText.length, mapBackEdit(end, 'end', rawEdits, deltas)));
  if (e <= s) return null;
  const quote = toText.slice(s, e);
  return quote.trim() ? { start: s, end: e, quote } : null;
}

/**
 * Carry a post-mend note/mark back to pre-mend block coordinates purely by its place in the text.
 * - Untouched paragraphs stay untouched.
 * - Changed paragraphs replay `steps` in reverse (or diff-align for legacy backups without `ops`).
 * - Returns `{ unchanged: true }`, `{ placed: { target, start, end, quote, ... } }`, or `null` if
 *   placing an inline span is genuinely impossible (caller keeps it as a paragraph note with its words).
 */
export function reverseNoteOnChapter(note, { oldBlocksById, newBlocksById, steps }) {
  const key = note.target ? 'target' : 'block';
  const id = note[key];
  if (!id || !oldBlocksById?.has(id)) return null;

  // Paragraph-level note with no quoted words and no inline offsets: stays right on its paragraph.
  const hasQuote = typeof note.quote === 'string' && note.quote.trim().length > 0;
  const hasStartEnd = Number.isInteger(note.start) && Number.isInteger(note.end) && note.start >= 0 && note.end > note.start;
  if (!hasQuote && !hasStartEnd) {
    return { unchanged: true };
  }
  if (!hasQuote) {
    return null;
  }

  // Build initial post-mend segment list in `newBlocksById`.
  const chId = id.split(':')[0];
  let mode = 'single';
  let segments = null;
  if (Array.isArray(note.further) && note.further.length) {
    mode = 'further';
    const parts = ranges({ ...note, target: id, textId: note.textId || chId });
    if (!parts) return null;
    segments = parts.map((p) => ({ id: p.block, start: p.start, end: p.end }));
  } else if (typeof note.to === 'string' && Number.isInteger(note.until)) {
    mode = 'to';
    if (!Number.isInteger(note.start) || !newBlocksById?.has(id) || !newBlocksById.has(note.to)) return null;
    segments = [];
    let inside = false;
    for (const [bid, blk] of newBlocksById) {
      if (bid === id) {
        inside = true;
        segments.push({ id: bid, start: note.start, end: blk.text.length });
        if (bid === note.to) break;
      } else if (inside) {
        if (bid === note.to) {
          segments.push({ id: bid, start: 0, end: note.until });
          break;
        }
        if (blk.text.length) segments.push({ id: bid, start: 0, end: blk.text.length });
      }
    }
    if (!segments.length || segments[segments.length - 1].id !== note.to) return null;
  } else if (hasStartEnd) {
    const newBlk = newBlocksById?.get(id);
    if (!newBlk || note.end > newBlk.text.length) return null;
    segments = [{ id, start: note.start, end: note.end }];
  } else {
    // No offsets: if untouched paragraph, leave untouched; else locate uniquely in new block and map back.
    const oldText = oldBlocksById.get(id)?.text;
    const newText = newBlocksById?.get(id)?.text;
    if (typeof oldText === 'string' && oldText === newText) return { unchanged: true };
    if (typeof newText === 'string') {
      const at = newText.indexOf(note.quote);
      if (at >= 0 && newText.indexOf(note.quote, at + 1) < 0) {
        segments = [{ id, start: at, end: at + note.quote.length }];
      }
    }
    if (!segments) return null;
  }

  // Fast path: if every referenced block has identical text before and after, keep the mark exactly as it is.
  if (segments.every((seg) => {
    const o = oldBlocksById.get(seg.id)?.text;
    const n = newBlocksById?.get(seg.id)?.text;
    return typeof o === 'string' && o === n;
  })) {
    return { unchanged: true };
  }

  // Replay chapter steps in reverse (or fall back to diff-alignment on legacy backups without `steps`).
  let cur = segments.map((s) => ({ ...s }));
  if (Array.isArray(steps)) {
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i];
      if (step.type === 'remove') continue;
      if (step.type === 'edit') {
        for (const seg of cur) {
          if (seg.id !== step.blockId) continue;
          seg.start = Math.max(0, Math.min(step.beforeText.length, mapBackEdit(seg.start, 'start', step.invEdits, step.deltas)));
          seg.end = Math.max(0, Math.min(step.beforeText.length, mapBackEdit(seg.end, 'end', step.invEdits, step.deltas)));
        }
        cur = cur.filter((seg) => seg.end > seg.start);
      } else if (step.type === 'merge') {
        const nextSegs = [];
        for (const seg of cur) {
          if (seg.id !== step.intoId) { nextSegs.push(seg); continue; }
          if (seg.start < step.clampPrev) {
            const leftEnd = seg.end <= step.clampPrev
              ? seg.end
              : (seg.end > step.offset && step.joinedWord !== undefined ? step.prevText.length : step.clampPrev);
            if (leftEnd > seg.start) nextSegs.push({ id: step.intoId, start: seg.start, end: Math.min(step.prevText.length, leftEnd) });
          }
          if (seg.end > step.offset) {
            const rightStart = seg.start >= step.offset ? seg.start - step.offset : 0;
            const rightEnd = Math.min(step.nextText.length, seg.end - step.offset);
            if (rightEnd > rightStart) nextSegs.push({ id: step.fromId, start: rightStart, end: rightEnd });
          }
        }
        cur = nextSegs;
      }
    }
  } else {
    const mapped = [];
    for (const seg of cur) {
      const oldText = oldBlocksById.get(seg.id)?.text;
      const newText = newBlocksById?.get(seg.id)?.text;
      if (typeof oldText !== 'string' || typeof newText !== 'string') return null;
      const m = mapSpanByDiff(newText, oldText, seg.start, seg.end);
      if (!m) return null;
      mapped.push({ id: seg.id, start: m.start, end: m.end });
    }
    cur = mapped;
  }

  // Coalesce any adjacent segments on the same block and validate every segment against `oldBlocksById`.
  const merged = [];
  for (const seg of cur) {
    const blk = oldBlocksById.get(seg.id);
    if (!blk || seg.start < 0 || seg.end > blk.text.length || seg.end <= seg.start) continue;
    const prev = merged.at(-1);
    if (prev && prev.id === seg.id) {
      prev.start = Math.min(prev.start, seg.start);
      prev.end = Math.max(prev.end, seg.end);
    } else {
      merged.push({ ...seg });
    }
  }
  if (!merged.length) return null;

  const texts = merged.map((seg) => oldBlocksById.get(seg.id).text.slice(seg.start, seg.end));
  if (!texts.join('').trim()) return null;

  const first = merged[0];
  if (merged.length === 1) {
    return {
      placed: {
        key,
        target: first.id,
        start: first.start,
        end: first.end,
        quote: texts[0],
        clearTo: true,
        clearFurther: true,
      },
    };
  }
  if (mode === 'to') {
    const last = merged[merged.length - 1];
    return {
      placed: {
        key,
        target: first.id,
        start: first.start,
        end: oldBlocksById.get(first.id).text.length,
        to: last.id,
        until: last.end,
        quote: texts.join('\n'),
        clearFurther: true,
      },
    };
  }
  return {
    placed: {
      key,
      target: first.id,
      textId: note.textId || chId,
      start: first.start,
      end: first.end,
      further: merged.slice(1).map((seg) => ({ block: seg.id, start: seg.start, end: seg.end })),
      quote: texts.join('\n\n'),
      clearTo: true,
    },
  };
}
