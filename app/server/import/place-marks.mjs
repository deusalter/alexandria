// Your marks on a book that was read in again. A mark whose paragraph still has its words is not touched. Where the paragraph
// says something else now, the mark goes where the book says that the paragraph went (keep-numbers.mjs), or else to its words if they
// stand in one place only, and keeps the place it had in `was`, so that one Step back returns it. Where they stand twice, or nowhere, nothing is guessed: it `waits`, and is shown among the
// highlights that wait. What you marked, what you wrote, its name and its date stay as they are.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, readJsonIfExists } from '../fs-atomic.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';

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

/** What a book says, to look a mark's words up in. */
function look(texts) {
  const said = (part) => texts.flatMap((t) => (t[part] || []).map((b) => ({ textId: t.id, id: b.id, words: wordsOf(b) })).filter((b) => b.id && b.words));
  const all = said('blocks'), notes = said('footnotes'), by = new Map([...notes, ...all].map((b) => [b.id, b]));
  const startIn = (b, quote, start) => (b.words.startsWith(quote, start) ? start : b.words.indexOf(quote));
  return {
    has: (at, quote) => !!by.get(at)?.words.includes(quote),
    /** Every place these words stand in, but no more than two are looked for: in the text, or for a mark in a printed note among those, and in the others only when they stand nowhere there. */
    places(quote, at) {
      const out = [];
      for (const some of /:fn\d+$/.test(at) ? [notes, all] : [all, notes]) {
        for (const b of some) for (let i = b.words.indexOf(quote); i >= 0; i = b.words.indexOf(quote, i + 1)) { out.push({ textId: b.textId, target: b.id, start: i }); if (out.length > 1) return out; }
        if (out.length) break;
      }
      return out;
    },
    place: (at, quote, start) => { const b = by.get(at); return { textId: b.textId, target: at, start: startIn(b, quote, start) }; },
  };
}
const put = (a, p) => ({ ...a, textId: p.textId, ...(a.target ? { target: p.target } : {}), ...(a.block ? { block: p.target } : {}), start: p.start, end: p.start + a.quote.length });

/**
 * Once this book says what `texts` say. moved: where its paragraphs went. again: also those that you took a step back with.
 * Returns how many went to another place, and how many wait since.
 */
export async function placeMarks(archiveDir, id, texts, { again = false, moved = {} } = {}) {
  const told = { moved: 0, waiting: 0 }; let book = null;
  await eachMark(archiveDir, id, (a) => {
    book ||= look(texts); const { waits, was, ...mark } = a, at = a.target || a.block;
    if (book.has(at, a.quote)) return waits ? { ...mark, ...(was ? { was } : {}) } : null;
    if (was && book.has(was.target, a.quote)) { told.moved++; return put(mark, book.place(was.target, a.quote, was.start)); } // the book is again what it was
    if (waits === 'back' && !again) return null;
    const to = moved?.[at], places = to && book.has(to, a.quote) ? [book.place(to, a.quote, a.start)] : book.places(a.quote, at);
    if (places.length === 1) { told.moved++; return { ...put(mark, places[0]), was: { textId: a.textId, target: at, start: a.start, end: a.end } }; }
    const why = places.length ? 'twice' : 'gone'; if (!waits) told.waiting++;
    return waits === why ? null : { ...a, waits: why };
  });
  return told;
}

/** One Step back: each mark that went to its words is where it was, and waits there if they stand there no more. */
export async function marksBack(archiveDir, id) {
  const texts = await chaptersIn(path.join(archiveDir, 'books', id, 'text')); let n = 0, book = null;
  await eachMark(archiveDir, id, (a) => {
    if (!a.was) return null; book ||= look(texts); n++; const { was, waits, ...mark } = a, at = was.target;
    return { ...mark, textId: was.textId, ...(a.target ? { target: at } : {}), ...(a.block ? { block: at } : {}), start: was.start, end: was.end, ...(book.has(at, a.quote) ? {} : { waits: 'back' }) };
  });
  return n;
}

/** The marks of a book whose chapters have changed on disk: as placeMarks, with what is there. */
export async function placeMarksIn(archiveDir, id, options) {
  const dir = path.join(archiveDir, 'books', id), { moved } = await readJsonIfExists(path.join(dir, 'meta.json'), null).catch(() => null) || {};
  return placeMarks(archiveDir, id, await chaptersIn(path.join(dir, 'text')), { ...options, moved });
}
