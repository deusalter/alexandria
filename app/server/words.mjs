import { displayBook } from './book-title.mjs';
// The words you looked up, each with the sentence it stood in: one line each in memory/yours/words.jsonl. They are for you
// alone. The index does not have them, so no search, no graph, no discovery and no agent comes upon one, whatever book it is from.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { chapterOf, lookUp, passageLanguage } from './dictionary/lookup.mjs';
import { atomicWriteFile, readJsonIfExists, safeResolve, stillHolds, untilKept } from './fs-atomic.mjs';
import { httpError } from './http.mjs';
import { wordsOf } from './import/place-marks.mjs';
import { bringingBack, removedWordName, WORDS } from './sync/removed.mjs';
import { archiveQueueKey, enqueueWrite } from './writes.mjs';

const ID = /^[^/\\.][^/\\]*$/;
const LONGEST = 320; // letters of a sentence; of a longer one, what stands about the word
const SHORT = /(?:^|[\s(“"‘'])(?:Mr|Mrs|Ms|Dr|St|Prof|Rev|Hon|Capt|Col|Gen|Lieut|Messrs|Mme|Mlle|viz|cf|vol|No|\p{Lu})\.\s*$/u; // no sentence ends here

const fileOf = (archiveDir) => safeResolve(archiveDir, ...WORDS.split('/'));
const read = (file) => fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
/** Every line, also one that cannot be read, which is kept as it is. */
const linesOf = (raw) => (raw || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map((line) => { let it = null; try { it = JSON.parse(line); } catch { /* it stays in the file */ } return { line, it: it && typeof it === 'object' ? it : null }; });
const write = (file, raw, lines) => atomicWriteFile(file, lines.length ? lines.join('\n') + '\n' : '', 'utf8', { beforeRename: () => stillHolds(file, raw) });
const change = (archiveDir, work) => enqueueWrite(archiveQueueKey(archiveDir, 'memory::yours'), () => untilKept(async () => { const file = fileOf(archiveDir), raw = await read(file); return work(file, raw, linesOf(raw)); }));

/** The sentence these letters stand in. Of a very long one the part about them, with … where it was cut. */
export function sentenceAround(words, start, end, language = 'en') {
  const flat = words.replace(/\n/g, ' '); // a verse goes on in its next line
  let from = 0, to = flat.length, first = 0, before = '';
  for (const { segment, index } of new Intl.Segmenter(language, { granularity: 'sentence' }).segment(flat)) {
    if (index && !SHORT.test(before)) { if (index <= start) first = index; else if (index >= end) { to = index; break; } }
    before = segment;
  }
  from = first; while (/\s/.test(flat[from])) from++; while (to > end && /\s/.test(flat[to - 1])) to--;
  if (to - from <= LONGEST) return words.slice(from, to);
  const room = Math.floor((LONGEST - (end - start)) / 2), space = (i, by) => { let at = i; while (at > from && at < to && !/\s/.test(flat[at])) at += by; return Math.abs(at - i) < 40 ? at : /[\uDC00-\uDFFF]/.test(flat[i]) ? i + by : i; }; // or between two letters, in a script that has no spaces
  let a = start - room, z = end + room; if (a < from) { z += from - a; a = from; } if (z > to) { a = Math.max(from, a - (z - to)); z = to; }
  a = a > from ? space(a, 1) : from; z = z < to ? space(z, -1) : to;
  return (a > from ? '… ' : '') + words.slice(a, z).trim() + (z < to ? ' …' : '');
}

/** The newest first. */
export async function listWords(archiveDir) {
  return linesOf(await read(fileOf(archiveDir))).map((l) => l.it).filter((w) => typeof w?.id === 'string' && typeof w.word === 'string').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

/**
 * Keeps the word that stands at these letters of a paragraph, once for each place, if a dictionary has a meaning for it.
 * What is kept is read from the book, not from who asks. Answers { word }, null when no dictionary knows it.
 */
export async function keepWord(archiveDir, { workId, textId, block, start, end } = {}) {
  if (![workId, textId].every((id) => typeof id === 'string' && ID.test(id)) || typeof block !== 'string' || !Number.isInteger(start) || !Number.isInteger(end)) throw httpError(400, 'Which word, and where?');
  const chapter = await chapterOf(safeResolve(archiveDir, 'books', workId, 'text'), textId), at = [...(chapter?.blocks || []), ...(chapter?.footnotes || [])].find((b) => b.id === block), words = wordsOf(at?.paragraphs ? { lines: at.paragraphs } : at); // a printed note is its paragraphs
  if (!at || start < 0 || end > words.length) throw httpError(404, 'That is not in the book.');
  const taken = words.slice(start, end); if (!/[\p{L}\p{N}]/u.test(taken)) throw httpError(400, 'Which word?');
  start += /^[^\p{L}\p{N}]*/u.exec(taken)[0].length; end -= /[^\p{L}\p{M}\p{N}]*$/u.exec(taken)[0].length; // a space or a quotation mark taken along
  const met = words.slice(start, end);
  if (met.length > 80) throw httpError(400, 'That is more than a word or a short phrase.');
  const { code } = await passageLanguage(archiveDir, { workId, textId, blockId: block }), quote = sentenceAround(words, start, end, code || 'en'), look = (word) => lookUp(archiveDir, { word, workId, textId, blockId: block, places: false });
  let said = await look(met), asked = met;
  if (!said.found) return { word: null };
  // The first word of a sentence has its capital from there: "Were" is looked up as "were". A name keeps it.
  const small = met.toLowerCase(), first = /^[^\p{L}\p{N}]*/u.exec(quote)[0].length;
  if (/^\p{Lu}[^\p{Lu}]*$/u.test(met) && quote.startsWith(met, first) && !said.entries.some((e) => e.word === met && !/^Webster/.test(e.source))) { const plain = await look(small); if (plain.found) { said = plain; asked = small; } }
  // The word it stands under in a dictionary: the one it is a form of. Webster's writes all of its own with a capital, and so does a sentence its first word.
  const form = said.entries.find((e) => e.form), as = (word) => said.entries.find((e) => e.word === word && !/^Webster/.test(e.source)), entry = as(asked) || as(asked.toLowerCase()) || said.entries.find((e) => e.word === asked) || form || said.entries[0], head = /^Webster/.test(entry.source) && asked === asked.toLowerCase() ? entry.word.toLowerCase() : entry.word;
  const book = displayBook(await readJsonIfExists(safeResolve(archiveDir, 'books', workId, 'meta.json'), {}).catch(() => ({})));
  const word = { id: 'word-' + crypto.randomBytes(5).toString('hex'), word: head, met: met.replace(/\s+/g, ' ').trim(), quote, workId, textId, target: block, start, end, title: book.title || '', date: new Date().toISOString() };
  return change(archiveDir, async (file, raw, lines) => {
    const same = lines.find(({ it }) => it?.target === block && it.start === start && it.end === end)?.it; if (same) return { word: same };
    await write(file, raw, [...lines.map((l) => l.line), JSON.stringify(word)]); return { word };
  });
}

/** Takes one out. Its line waits in the archive's trash, by the name that this answers. */
export const takeOutWord = (archiveDir, id) => change(archiveDir, async (file, raw, lines) => {
  const out = lines.find(({ it }) => it?.id === id); if (!out) throw httpError(404, 'That word is not here any more.');
  const { name, path } = removedWordName(archiveDir, id); await atomicWriteFile(path, out.line + '\n', 'utf8');
  try { await write(file, raw, lines.filter((l) => l !== out).map((l) => l.line)); } catch (e) { await fs.unlink(path).catch(() => {}); throw e; }
  return { trash: name };
});

/** Undo: its line comes back as it was. */
export const bringWordBack = (archiveDir, id, trash) => change(archiveDir, async (file, raw, lines) => {
  if (typeof trash !== 'string' || !/^[\w.-]+__removed\.jsonl$/.test(trash)) throw httpError(400, 'Which one of the trash?');
  const [back] = linesOf(await read(safeResolve(archiveDir, '.trash', trash))); if (!back?.it || back.it.id !== id) throw httpError(404, 'It is not in the trash.');
  const there = lines.find(({ it }) => it?.id === id); if (there) return { word: there.it };
  const said = await bringingBack(archiveDir, back.it);
  try { await write(file, raw, [...lines.map((l) => l.line), back.line]); } catch (e) { await fs.unlink(said).catch(() => {}); throw e; }
  return { word: back.it };
});
