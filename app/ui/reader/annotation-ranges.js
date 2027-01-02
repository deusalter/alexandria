// Table cells and picture captions are also words one can select. The separators take one offset
// each, as between lines of verse. No figure, page number or ornamental text is added to a quote.
export function figureWords(b) {
  if (b.kind === 'image') return String(b.caption || '');
  if (b.kind === 'table') {
    const rows = [...(b.headers || []), ...(b.rows || [])].map(row => row.join('\t'));
    if (b.caption) rows.unshift(b.caption);
    return rows.join('\n');
  }
  return null;
}

// One quote, with a blank line between blocks. Count by offsets: a verse may itself contain blank lines.
export const span = ({ block, start, end }) => ({ block, start, end });
export const passage = (a) => ({ ...span(a), quote: a.quote, ...(a.further?.length ? { further: a.further } : {}) });
export const samePassage = (a, b) => a.block === b.block && a.start === b.start && a.end === b.end &&
  JSON.stringify(a.further || []) === JSON.stringify(b.further || []);

// A malformed extension must not lose the note or its words, or paint somebody else's paragraph.
export function ranges(a) {
  const first = { block: a.target || a.block, start: a.start, end: a.end };
  if (!a.further) return [{ ...first, quote: a.quote }];
  if (!Array.isArray(a.further) || !a.further.length || typeof a.quote !== 'string' || !a.textId) return null;
  const seen = new Set(), out = [];
  let at = 0;
  for (const part of [first, ...a.further]) {
    const { block, start, end } = part || {};
    if (typeof block !== 'string' || !block.startsWith(a.textId + ':') || seen.has(block) ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) return null;
    if (at && a.quote.slice(at, at + 2) !== '\n\n') return null;
    if (at) at += 2;
    const quote = a.quote.slice(at, at + end - start);
    if (quote.length !== end - start) return null;
    out.push({ block, start, end, quote });
    seen.add(block);
    at += quote.length;
  }
  return at === a.quote.length ? out : null;
}

// The page and the archive keep one note. Only the typesetter needs a mark in each block.
export function marksByBlock(marks) {
  const all = (marks || []).flatMap(m => m.further ? [m, ...m.further.map(p => ({ ...p, id: m.id, note: m.note, kind: m.kind, cont: true }))] : [m]);
  return Map.groupBy(all, m => m.target || m.block);
}
