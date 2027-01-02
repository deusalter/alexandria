// Move non-note archive references (words looked up, proposed notes, scholar quotations, book story)
// along with stored-book scan mending, line by line, keeping other books byte-for-byte identical.
import { replayOffsetOnChapter, replaySpanOnChapter } from './mend-places.mjs';
import { wordsOfBook } from './same-words.mjs';
import { sentenceAround } from '../words.mjs';

function readerRoute(textId, blockId) {
  if (!textId) return null;
  if (!blockId) return `#reader/${encodeURIComponent(textId)}`;
  return `#reader/${encodeURIComponent(textId)}?at=${encodeURIComponent(blockId).replace(/%3A/gi, ':')}`;
}

/**
 * Transform selected lines of a JSONL file while keeping every untouched, empty, or
 * unparseable line byte-for-byte identical (including original LF/CRLF line endings).
 */
export function editJsonlLines(raw, transform) {
  const lines = raw.split('\n');
  const changedLines = {};
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    const cr = rawLine.endsWith('\r') ? '\r' : '';
    const body = cr ? rawLine.slice(0, -1) : rawLine;
    let obj;
    try { obj = JSON.parse(body); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    const res = transform(obj, i, body);
    if (!res || res.unchanged) continue;
    const nextBody = JSON.stringify(res.obj);
    if (nextBody === body) continue;
    lines[i] = nextBody + cr;
    changed = true;
    const key = typeof obj.id === 'string' && obj.id ? obj.id : `line:${i}`;
    changedLines[key] = { before: body, after: nextBody };
  }
  return { raw: changed ? lines.join('\n') : raw, changed, changedLines };
}

function belongsToBook(obj, textIdSet, workId) {
  const target = String(obj.target || obj.block || '');
  if (target.includes(':') && textIdSet.has(target.split(':')[0])) return true;
  if (obj.workId === workId && typeof obj.textId === 'string' && textIdSet.has(obj.textId)) return true;
  return false;
}

export function makeWordPlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, {
  unplaceableChapters = null, textIdSet, workId, newChaptersById = null,
}) {
  return (obj) => {
    if (!belongsToBook(obj, textIdSet, workId)) return { unchanged: true };
    const target = String(obj.target || obj.block || '');
    if (!target.includes(':')) return { unchanged: true };
    const chId = target.split(':')[0];
    if (!textIdSet.has(chId) || unplaceableChapters?.has(chId)) return { unchanged: true };
    const chOps = opsByChapter.get(chId);
    if (!chOps || !chOps.length) return { unchanged: true };
    if (/:fn\d+$/.test(target)) {
      const ch = newChaptersById?.get(chId);
      const fn = ch?.footnotes?.find((f) => f.id === target);
      if (!fn || (obj.met && !(fn.paragraphs || []).join('\n').includes(obj.met))) return null;
      return { unchanged: true };
    }
    const ctx = {
      oldBlocksById: oldBlocksByChapter.get(chId),
      newBlocksById: newBlocksByChapter.get(chId),
      ops: chOps,
    };
    if (!ctx.oldBlocksById || !ctx.newBlocksById) return { unchanged: true };
    const met = typeof obj.met === 'string' ? obj.met : obj.word;
    const placed = replaySpanOnChapter(target, obj.start, obj.end, met, ctx);
    if (!placed) return null;
    const newBlk = ctx.newBlocksById.get(placed.target);
    if (!newBlk || typeof newBlk.text !== 'string') return null;
    const nextQuote = sentenceAround(newBlk.text, placed.start, placed.end);
    const nextObj = {
      ...obj,
      ...(obj.target ? { target: placed.target } : { block: placed.target }),
      start: placed.start,
      end: placed.end,
      ...(typeof obj.met === 'string' ? { met: placed.quote } : {}),
      ...(typeof obj.quote === 'string' ? { quote: nextQuote } : {}),
    };
    const same =
      nextObj.target === obj.target &&
      nextObj.block === obj.block &&
      nextObj.start === obj.start &&
      nextObj.end === obj.end &&
      nextObj.met === obj.met &&
      nextObj.quote === obj.quote;
    return same ? { unchanged: true } : { obj: nextObj, chId };
  };
}

export function wordAlreadyMatchesNew(obj, newBlocksByChapter) {
  const target = String(obj.target || obj.block || '');
  const chId = target.split(':')[0];
  const blk = newBlocksByChapter.get(chId)?.get(target);
  if (!blk || typeof blk.text !== 'string') return false;
  const met = typeof obj.met === 'string' ? obj.met : obj.word;
  if (!Number.isInteger(obj.start) || !Number.isInteger(obj.end) || blk.text.slice(obj.start, obj.end) !== met) {
    return false;
  }
  if (typeof obj.quote === 'string' && obj.quote !== sentenceAround(blk.text, obj.start, obj.end)) {
    return false;
  }
  return true;
}

export function makeProposalPlacer(opsByChapter, oldBlocksByChapter, newBlocksByChapter, {
  unplaceableChapters = null, textIdSet, workId, oldChaptersById = null, newChaptersById = null,
}) {
  return (obj) => {
    if (!belongsToBook(obj, textIdSet, workId)) return { unchanged: true };
    const target = String(obj.target || '');
    if (!target.includes(':')) return { unchanged: true };
    const chId = target.split(':')[0];
    if (!textIdSet.has(chId) || unplaceableChapters?.has(chId)) return { unchanged: true };
    const chOps = opsByChapter.get(chId);
    if (!chOps || !chOps.length) return { unchanged: true };
    if (/:fn\d+$/.test(target)) {
      const oldFn = oldChaptersById?.get(chId)?.footnotes?.find((f) => f.id === target);
      const newFn = newChaptersById?.get(chId)?.footnotes?.find((f) => f.id === target);
      if (!newFn) return null;
      const oldText = (oldFn?.paragraphs || []).join('\n');
      const newText = (newFn.paragraphs || []).join('\n');
      if (obj.quote && oldText.includes(obj.quote) && !newText.includes(obj.quote)) return null;
      return { unchanged: true };
    }
    const ctx = {
      oldBlocksById: oldBlocksByChapter.get(chId),
      newBlocksById: newBlocksByChapter.get(chId),
      ops: chOps,
    };
    if (!ctx.oldBlocksById || !ctx.newBlocksById) return { unchanged: true };
    const oldBlk = ctx.oldBlocksById.get(target);
    if (!oldBlk || typeof oldBlk.text !== 'string') return null;

    let nextTarget = target;
    let nextStart = obj.start;
    let nextEnd = obj.end;
    let nextQuote = obj.quote;

    if (Number.isInteger(obj.start) && Number.isInteger(obj.end) && typeof obj.quote === 'string' && obj.quote.trim()) {
      const placed = replaySpanOnChapter(target, obj.start, obj.end, obj.quote, ctx);
      if (!placed) return null;
      nextTarget = placed.target;
      nextStart = placed.start;
      nextEnd = placed.end;
      nextQuote = placed.quote;
    } else if (typeof obj.quote === 'string' && obj.quote.trim()) {
      const firstIdx = oldBlk.text.indexOf(obj.quote);
      if (firstIdx >= 0) {
        const secondIdx = oldBlk.text.indexOf(obj.quote, firstIdx + 1);
        if (secondIdx < 0) {
          const placed = replaySpanOnChapter(target, firstIdx, firstIdx + obj.quote.length, obj.quote, ctx);
          if (!placed) return null;
          nextTarget = placed.target;
          nextQuote = placed.quote;
        } else {
          // Repeated verbatim substring: replay every occurrence and require identical target & resulting quote.
          const seenTargets = new Set();
          const seenQuotes = new Set();
          for (let at = firstIdx; at >= 0; at = oldBlk.text.indexOf(obj.quote, at + 1)) {
            const placed = replaySpanOnChapter(target, at, at + obj.quote.length, obj.quote, ctx);
            if (!placed) return null;
            seenTargets.add(placed.target);
            seenQuotes.add(placed.quote);
          }
          if (seenTargets.size !== 1 || seenQuotes.size !== 1) return null;
          nextTarget = [...seenTargets][0];
          nextQuote = [...seenQuotes][0];
        }
      } else {
        // Non-verbatim / elided proposal quote: move only the block pointer if its paragraph merged.
        const mapped = replayOffsetOnChapter(target, 0, ctx);
        if (!mapped) return null;
        nextTarget = mapped.block;
      }
    } else {
      const mapped = replayOffsetOnChapter(target, 0, ctx);
      if (!mapped) return null;
      nextTarget = mapped.block;
    }

    const nextObj = {
      ...obj,
      target: nextTarget,
      ...(Number.isInteger(obj.start) ? { start: nextStart } : {}),
      ...(Number.isInteger(obj.end) ? { end: nextEnd } : {}),
      ...(typeof obj.quote === 'string' ? { quote: nextQuote } : {}),
    };
    const same =
      nextObj.target === obj.target &&
      nextObj.start === obj.start &&
      nextObj.end === obj.end &&
      nextObj.quote === obj.quote;
    return same ? { unchanged: true } : { obj: nextObj, chId };
  };
}

export function proposalAlreadyMatchesNew(obj, newBlocksByChapter) {
  const target = String(obj.target || '');
  const chId = target.split(':')[0];
  const blk = newBlocksByChapter.get(chId)?.get(target);
  if (!blk || typeof blk.text !== 'string') return false;
  if (Number.isInteger(obj.start) && Number.isInteger(obj.end)) {
    return blk.text.slice(obj.start, obj.end) === obj.quote;
  }
  if (typeof obj.quote === 'string' && obj.quote.trim()) {
    return blk.text.includes(obj.quote);
  }
  return true;
}

function joinedBlockSlice(blocks, startId, endId) {
  const i0 = blocks.findIndex((b) => b.id === startId);
  const i1 = blocks.findIndex((b) => b.id === endId);
  if (i0 < 0 || i1 < i0) return null;
  const slice = blocks.slice(i0, i1 + 1);
  return { slice, text: slice.map((b) => b.text || '').join('\n\n') };
}

export function makeQuotationPlacer(opsByChapter, oldChaptersById, newChaptersById, oldBlocksByChapter, newBlocksByChapter, {
  unplaceableChapters = null, textIdSet,
}) {
  return (q) => {
    const blockId = typeof q?.blockId === 'string' ? q.blockId : '';
    const chId = blockId.includes(':') ? blockId.split(':')[0] : q?.textId;
    if (!chId || !textIdSet.has(chId) || unplaceableChapters?.has(chId)) return { unchanged: true };
    const chOps = opsByChapter.get(chId);
    if (!chOps || !chOps.length) return { unchanged: true };
    if (/:fn\d+$/.test(blockId)) {
      const fn = newChaptersById.get(chId)?.footnotes?.find((f) => f.id === blockId);
      const fnText = (fn?.paragraphs || []).join('\n\n');
      if (!fn || (q.quote && !fnText.includes(q.quote))) return null;
      return { unchanged: true };
    }
    const ctx = {
      oldBlocksById: oldBlocksByChapter.get(chId),
      newBlocksById: newBlocksByChapter.get(chId),
      ops: chOps,
    };
    if (!ctx.oldBlocksById || !ctx.newBlocksById) return { unchanged: true };

    let nextObj;
    if (typeof q.endBlockId === 'string' && q.endBlockId && q.endBlockId !== blockId) {
      const oldBlocks = oldChaptersById.get(chId)?.blocks || [];
      const newBlocks = newChaptersById.get(chId)?.blocks || [];
      const oldSpan = joinedBlockSlice(oldBlocks, blockId, q.endBlockId);
      if (!oldSpan || !Number.isInteger(q.start) || !Number.isInteger(q.end)) return null;
      if (oldSpan.text.slice(q.start, q.end) !== q.quote) return null;
      const prefixLen = oldSpan.slice.slice(0, -1).reduce((n, b) => n + (b.text || '').length + 2, 0);
      const untilInLast = q.end - prefixLen;
      const firstLen = (oldSpan.slice[0]?.text || '').length;
      if (q.start < 0 || q.start > firstLen || untilInLast < 0) return null;
      const placed = replaySpanOnChapter(blockId, q.start, null, q.quote, {
        ...ctx,
        toId: q.endBlockId,
        until: untilInLast,
      });
      if (!placed) return null;
      const endTarget = placed.to || placed.target;
      const newSpan = joinedBlockSlice(newBlocks, placed.target, endTarget);
      if (!newSpan) return null;
      const newStart = placed.start;
      const newPrefixLen = newSpan.slice.slice(0, -1).reduce((n, b) => n + (b.text || '').length + 2, 0);
      const newEnd = placed.to ? newPrefixLen + placed.until : placed.end;
      const newQuote = newSpan.text.slice(newStart, newEnd);
      if (!newQuote.trim()) return null;
      nextObj = { ...q, blockId: placed.target, start: newStart, end: newEnd, quote: newQuote };
      if (placed.clearTo || endTarget === placed.target) delete nextObj.endBlockId;
      else nextObj.endBlockId = endTarget;
      if (q.route) nextObj.route = readerRoute(q.textId || chId, placed.target);
    } else {
      const placed = replaySpanOnChapter(blockId, q.start, q.end, q.quote, ctx);
      if (!placed) return null;
      nextObj = {
        ...q,
        blockId: placed.target,
        start: placed.start,
        end: placed.end,
        quote: placed.quote,
        ...(q.route ? { route: readerRoute(q.textId || chId, placed.target) } : {}),
      };
    }

    const same =
      nextObj.blockId === q.blockId &&
      nextObj.endBlockId === q.endBlockId &&
      nextObj.start === q.start &&
      nextObj.end === q.end &&
      nextObj.quote === q.quote &&
      nextObj.route === q.route;
    return same ? { unchanged: true } : { obj: nextObj, chId };
  };
}

export function quotationAlreadyMatchesNew(q, newChaptersById, newBlocksByChapter) {
  const blockId = typeof q?.blockId === 'string' ? q.blockId : '';
  const chId = blockId.includes(':') ? blockId.split(':')[0] : q?.textId;
  if (!chId) return true;
  if (typeof q.endBlockId === 'string' && q.endBlockId && q.endBlockId !== blockId) {
    const span = joinedBlockSlice(newChaptersById.get(chId)?.blocks || [], blockId, q.endBlockId);
    return Boolean(span && Number.isInteger(q.start) && Number.isInteger(q.end) && span.text.slice(q.start, q.end) === q.quote);
  }
  const blk = newBlocksByChapter.get(chId)?.get(blockId);
  return Boolean(blk && Number.isInteger(q.start) && Number.isInteger(q.end) && blk.text.slice(q.start, q.end) === q.quote);
}

export function placeStoryEntries(storyObj, {
  opsByChapter, oldChaptersById, newChaptersById, oldBlocksByChapter, newBlocksByChapter,
  unplaceableChapters = null, textIdSet,
}) {
  if (!storyObj || !Array.isArray(storyObj.entries)) return { unchanged: true, unplaceable: [] };
  const unplaceable = [];
  let changed = false;
  const nextEntries = storyObj.entries.map((entry) => {
    const h = entry?.horizon;
    if (!h || typeof h !== 'object' || !textIdSet.has(h.textId)) return entry;
    const chId = h.textId;
    if (unplaceableChapters?.has(chId)) return entry;
    const chOps = opsByChapter.get(chId);
    if (!chOps || !chOps.length) return entry;
    const oldBlocks = oldChaptersById.get(chId)?.blocks || [];
    const newBlocks = newChaptersById.get(chId)?.blocks || [];
    const ctx = {
      oldBlocksById: oldBlocksByChapter.get(chId),
      newBlocksById: newBlocksByChapter.get(chId),
      ops: chOps,
    };
    const origId = typeof h.blockId === 'string' && h.blockId
      ? h.blockId
      : (Number.isInteger(h.blockIdx) ? oldBlocks[h.blockIdx]?.id || null : null);
    if (!origId) return entry;
    const mapped = replayOffsetOnChapter(origId, 0, ctx);
    if (!mapped) { unplaceable.push(chId); return entry; }
    const nextIdx = newBlocks.findIndex((b) => b.id === mapped.block);
    if (nextIdx < 0) { unplaceable.push(chId); return entry; }
    const nextBlockId = typeof h.blockId === 'string' && h.blockId ? mapped.block : h.blockId;
    if (nextBlockId === h.blockId && nextIdx === h.blockIdx) return entry;
    changed = true;
    return { ...entry, horizon: { ...h, blockId: nextBlockId, blockIdx: nextIdx } };
  });
  if (!changed) return { unchanged: true, unplaceable };
  return { obj: { ...storyObj, entries: nextEntries }, unchanged: false, unplaceable };
}

export function undoWordsLines(currentRaw, backup) {
  if (!currentRaw || !backup.wordsLines || !Object.keys(backup.wordsLines).length) return currentRaw;
  const chapters = new Map(Object.values(backup.chaptersBefore || {}).map((raw) => {
    const ch = JSON.parse(raw);
    return [ch.id, ch.blocks.map((b) => ({ id: b.id, textId: ch.id, words: b.text || '' }))];
  }));
  const lines = currentRaw.split('\n');
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    const cr = rawLine.endsWith('\r') ? '\r' : '';
    const body = cr ? rawLine.slice(0, -1) : rawLine;
    let obj;
    try { obj = JSON.parse(body); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    const saved = obj.id && backup.wordsLines[obj.id];
    if (saved) {
      if (body === saved.after) {
        lines[i] = saved.before + cr;
        changed = true;
      }
      continue;
    }
    const target = String(obj.target || obj.block || '');
    const parts = chapters.get(target.split(':')[0]);
    if (!parts) continue;
    const met = typeof obj.met === 'string' ? obj.met : obj.word;
    if (!met) continue;
    const oldPart = parts.find((p) => p.id === target);
    let hit = null;
    if (oldPart && Number.isInteger(obj.start) && Number.isInteger(obj.end) && oldPart.words.slice(obj.start, obj.end) === met) {
      hit = { target, start: obj.start, end: obj.end, quote: met };
    } else {
      const index = wordsOfBook(parts);
      if (index.once(met)) {
        const found = index.find(met, target);
        if (found && !found.why && found.target) hit = found;
      }
    }
    if (!hit) continue;
    const oldBlkText = parts.find((p) => p.id === hit.target)?.words || '';
    const restored = {
      ...obj,
      ...(obj.target ? { target: hit.target } : { block: hit.target }),
      start: hit.start,
      end: hit.end,
      ...(typeof obj.met === 'string' ? { met: hit.quote } : {}),
      ...(typeof obj.quote === 'string' ? { quote: sentenceAround(oldBlkText, hit.start, hit.end) } : {}),
    };
    lines[i] = JSON.stringify(restored) + cr;
    changed = true;
  }
  return changed ? lines.join('\n') : currentRaw;
}

const PROPOSAL_ANCHOR_KEYS = ['target', 'textId', 'start', 'end', 'quote'];

export function undoProposalLines(currentRaw, backup) {
  if (!currentRaw || !backup.proposalsLines || !Object.keys(backup.proposalsLines).length) return currentRaw;
  const lines = currentRaw.split('\n');
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    const cr = rawLine.endsWith('\r') ? '\r' : '';
    const body = cr ? rawLine.slice(0, -1) : rawLine;
    let obj;
    try { obj = JSON.parse(body); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    const saved = obj.id && backup.proposalsLines[obj.id];
    if (!saved) continue;
    if (body === saved.after) {
      lines[i] = saved.before + cr;
      changed = true;
      continue;
    }
    try {
      const beforeObj = JSON.parse(saved.before);
      const afterObj = JSON.parse(saved.after);
      if (PROPOSAL_ANCHOR_KEYS.every((k) => JSON.stringify(obj[k]) === JSON.stringify(afterObj[k]))) {
        const merged = { ...obj };
        for (const k of PROPOSAL_ANCHOR_KEYS) {
          if (k in beforeObj) merged[k] = beforeObj[k];
          else delete merged[k];
        }
        lines[i] = JSON.stringify(merged) + cr;
        changed = true;
      }
    } catch {}
  }
  return changed ? lines.join('\n') : currentRaw;
}

export function undoStoryJson(currentRaw, storyBefore) {
  if (!currentRaw || !storyBefore) return currentRaw;
  if (currentRaw === storyBefore.afterRaw) return storyBefore.beforeRaw;
  try {
    const cur = JSON.parse(currentRaw);
    const before = JSON.parse(storyBefore.beforeRaw);
    const after = JSON.parse(storyBefore.afterRaw);
    if (!Array.isArray(cur?.entries) || !Array.isArray(before?.entries) || !Array.isArray(after?.entries)) return currentRaw;
    const byKey = (e) => `${e.threadId || ''}|${e.updatedAt || ''}|${e.summary || ''}`;
    const beforeMap = new Map(before.entries.map((e) => [byKey(e), e]));
    const afterMap = new Map(after.entries.map((e) => [byKey(e), e]));
    let changed = false;
    const nextEntries = cur.entries.map((e) => {
      const k = byKey(e);
      const b = beforeMap.get(k);
      const a = afterMap.get(k);
      if (b && a && JSON.stringify(e.horizon) === JSON.stringify(a.horizon)) {
        changed = true;
        return { ...e, horizon: b.horizon };
      }
      return e;
    });
    return changed ? JSON.stringify({ ...cur, entries: nextEntries }, null, 2) + '\n' : currentRaw;
  } catch {
    return currentRaw;
  }
}
