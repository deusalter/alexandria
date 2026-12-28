// Your marks on a book that was read in again. A mark whose paragraph still has its words is not touched. Where the paragraph
// says something else now, the mark goes where the book says that the paragraph went (keep-numbers.mjs), or else to its words if they
// stand in one place only, and keeps the place it had in `was`, so that one Step back returns it. Where they stand twice, or nowhere, nothing is guessed: it `waits`, and is shown among the
// highlights that wait. What you marked, what you wrote, its name and its date stay as they are.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, readJsonIfExists } from '../fs-atomic.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';
import { figureWords, ranges } from '../../ui/reader/annotation-ranges.js';
import { wordsOfBook } from './same-words.mjs';

/** What a paragraph says, as the Reader has it: a verse is its lines, and a printed note its paragraphs. */
export const wordsOf = (b) => { const many = b?.lines || b?.paragraphs; return Array.isArray(many) ? many.map((l) => (typeof l === 'string' ? l : l?.text || '')).join('\n') : String(b?.text || ''); };

export async function chaptersIn(dir) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const all = await Promise.all(names.map((f) => readJsonIfExists(path.join(dir, f), null).catch(() => null)));
  return all.filter((t) => typeof t?.id === 'string' && Array.isArray(t.blocks));
}

/** Rewrites the lines of your marks on this book that change(mark) gives anew. All others stay as they are, to the letter. */
async function eachMark(archiveDir, id, change) {
  const file = path.join(archiveDir, 'notes', id + '.jsonl');
  await enqueueWrite(archiveQueueKey(archiveDir, 'notes'), async () => {
    const raw = await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; }); let any = false;
    const lines = raw.split('\n').map((line) => {
      let a; try { a = JSON.parse(line); } catch { return line; }
      // Only one that names a paragraph has a place in the text.
      if (typeof a?.quote !== 'string' || !a.quote.trim() || !String(a.target || a.block || '').includes(':')) return line;
      const now = change(a); if (!now || now === a) return line; any = true; return JSON.stringify(now);
    });
    if (any) await atomicWriteFile(file, lines.join('\n'), 'utf8');
  });
}

const SHORT = 60; // a paragraph of so few signs may stand more than once, and its number be given to another
/** What is read, in its order, and then the printed notes. */
export const partsOf = (texts) => ['blocks', 'footnotes'].flatMap((part) => texts.flatMap((t) => (t[part] || []).map((b) => ({ textId: t.id, id: b.id, words: figureWords(b) ?? wordsOf(b), ...(b.kind === 'table' ? { table: true } : {}) })).filter((b) => b.id && b.words)));
const put = (a, p) => ({ ...a, ...(p.further ? { further: p.further } : {}), textId: p.textId, ...(a.target ? { target: p.target } : {}), ...(a.block ? { block: p.target } : {}), start: p.start, end: p.end, quote: p.quote });
/** The place of a mark, to be kept beside another; its quote only where that is written otherwise. */
const placeOf = (a, quote) => ({ textId: a.textId, target: a.target || a.block, start: a.start, end: a.end, ...(a.further ? { further: a.further } : {}), ...(a.quote !== quote ? { quote: a.quote } : {}) });

// Keep every part of a passage together. If any part is missing, ambiguous or out of order,
// the original line waits intact, with its quotation, instead of moving the note to a fragment.
export function passageIn(texts) {
  const byId = new Map(), all = [];
  for (const t of texts) for (const b of t.blocks || []) {
    const row = { block: b.id, textId: t.id, i: all.length, text: figureWords(b) ?? wordsOf(b) };
    byId.set(b.id, row); all.push(row);
  }
  return (a, moved = null) => {
    const parts = ranges(a); if (!parts) return null;
    const found = []; let prev;
    for (const { block, start, quote } of parts) {
      let row = byId.get(moved?.[block] || block), at = start;
      if (!row?.text.startsWith(quote, start)) {
        if (!moved) return null;
        if (!row?.text.includes(quote)) {
          const matches = all.filter(r => r.text.includes(quote));
          if (matches.length !== 1) return null;
          row = matches[0];
        }
        at = row.text.indexOf(quote);
        if (at !== row.text.lastIndexOf(quote)) return null;
      }
      if (prev && (prev.i >= row.i || prev.textId !== row.textId)) return null;
      found.push({ block: row.block, start: at, end: at + quote.length });
      prev = row;
    }
    const [first, ...further] = found;
    return { textId: prev.textId, target: first.block, start: first.start, end: first.end, further, quote: a.quote };
  };
}

/**
 * Once this book says what `texts` say. before: its chapters as they were, where they are known: then a mark goes to the very
 * words it was on, by what stands around them, also where others say the same. moved: where its paragraphs went.
 * again: also those that you took a step back with.
 * Returns how many went to another paragraph, and how many wait since.
 */
export async function placeMarks(archiveDir, id, texts, { again = false, moved = {}, before = null } = {}) {
  const told = { moved: 0, waiting: 0 }; let book = null, old = null, locate;
  await eachMark(archiveDir, id, (one) => {
    // Where a mark had gone before a step back is of the edition from before.
    const { to: gone, ...kept } = one, a = before && gone ? kept : one, same = a === one ? null : a;
    if (a.further) {
      locate ||= passageIn(texts);
      const { waits, was, to, ...mark } = a;
      const on = again && to?.further && locate({ ...to, quote: a.quote });
      if (!on && locate(a)) return waits ? { ...mark, ...(was && { was }) } : same;
      const back = was?.further && locate({ ...was, quote: a.quote });
      const next = on || back || locate(a, moved);
      if (!next) { if (!waits) told.waiting++; return waits ? same : { ...a, waits: 'gone' }; }
      told.moved++;
      return { ...put(mark, next), ...(next !== back && { was: placeOf(a, a.quote) }) };
    }
    book ||= wordsOfBook(partsOf(texts)); old ||= before && wordsOfBook(partsOf(before));
    const { waits, was, to, ...mark } = a, at = a.target || a.block, stands = (id, start, quote) => !!book.wordsAt(id)?.startsWith(quote, start);
    const on = again && to && { ...to, quote: to.quote ?? a.quote }; // where it was before the step back
    if (on && stands(on.target, on.start, on.quote)) { told.moved++; return { ...put(mark, on), was: placeOf(a, on.quote) }; }
    // Where it is now, as the Reader shows it: at its place, or else at the first of its words in that paragraph.
    const said = waits ? null : old?.wordsAt(at), start = said == null ? -1 : said.startsWith(a.quote, a.start) ? a.start : said.indexOf(a.quote);
    const back = was && { textId: was.textId, target: was.target, start: was.start, end: was.end, quote: was.quote ?? a.quote }, home = back && stands(back.target, back.start, back.quote);
    if (start < 0) { // what stood around it is not known
      if (home && !(waits === 'back')) { if (was.target !== at) told.moved++; return put(mark, back); } // the book is again what it was
      if (book.wordsAt(at)?.includes(a.quote)) return waits ? { ...mark, ...(was ? { was } : {}) } : same;
      if (waits === 'back' && !again) return same;
    } else if (said.length > SHORT && said === book.wordsAt(at)) return same;
    const p = book.find(a.quote, moved?.[at] || at, start < 0 ? null : old.around(at, start, start + a.quote.length), start >= 0 && old.once(a.quote));
    if (p.why) { if (!waits) told.waiting++; return waits === p.why ? same : { ...a, waits: p.why }; }
    if (p.target !== at) told.moved++; if (home && p.target === back.target && p.start === back.start) return put(mark, back);
    if (p.target === at && p.start === a.start && p.quote === a.quote) return waits ? { ...mark, ...(was ? { was } : {}) } : same;
    return { ...put(mark, p), was: placeOf(a, p.quote) };
  });
  return told;
}

/** One Step back: each mark that went to another paragraph is where it was, and waits there if its words stand there no more. */
export async function marksBack(archiveDir, id) {
  const texts = await chaptersIn(path.join(archiveDir, 'books', id, 'text')); let n = 0, book = null, locate;
  await eachMark(archiveDir, id, (a) => {
    if (a.further && a.was?.further) {
      locate ||= passageIn(texts);
      const { was, waits, ...mark } = a, back = put(mark, { ...was, quote: a.quote });
      n++;
      return { ...back, ...(!locate(back) && { waits: 'back' }), to: placeOf(a, a.quote) };
    }
    if (!a.was || a.was.target === (a.target || a.block)) return null; book ||= wordsOfBook(partsOf(texts)); n++; const { was, waits, ...mark } = a, back = put(mark, { ...was, quote: was.quote ?? a.quote });
    return { ...back, ...(book.wordsAt(was.target)?.includes(back.quote) ? {} : { waits: 'back' }), to: placeOf(a, back.quote) };
  });
  return n;
}

/** The marks of a book whose chapters have changed on disk: as placeMarks, with what is there. */
export async function placeMarksIn(archiveDir, id, options) {
  const dir = path.join(archiveDir, 'books', id), { moved } = await readJsonIfExists(path.join(dir, 'meta.json'), null).catch(() => null) || {};
  return placeMarks(archiveDir, id, await chaptersIn(path.join(dir, 'text')), { ...options, moved });
}
