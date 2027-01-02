// What stands in a draft, for agents that are asked about it and have no way to look for themselves.
import { loadArchive } from '../archive.mjs';
import { blank, closed, given, placeOfWords } from '../../ui/desk/withheld.js';

const LONG = 3_000; // of a longer paragraph only what stands around the words

/** Words without the marks of the page, which are not there where they are read. */
const flat = (words) => words.replace(/\[\^[^\]\s]+\]|[*_~`=\\]/g, '').replace(/\s+/g, ' ').trim();

/** The paragraphs of a chapter with their numbers as they are, and without your notes to yourself: one may run over several. */
const open = (paragraphs) => blank(paragraphs.join('\n\n'), undefined, '\0').split('\n\n').map((p) => closed(p).trim());

/** A whole draft as a book is read ({ work, texts }): its chapters in order, every paragraph under its own number, without
    your notes to yourself. Null when it is not there. What is private in it is for whoever sends it to leave out. */
export async function draftAsBook(archiveDir, id) {
  const { manuscripts } = await loadArchive(archiveDir, { includeBlocks: false, includeTexts: false });
  const draft = manuscripts.find((m) => m.id === id);
  if (!draft) return null;
  const texts = (draft.chapters || []).map((c) => ({ id: c.id, title: given(c.title), blocks: open(c.text || []).map((text, i) => ({ id: `${c.id}:${i + 1}`, text })).filter((b) => b.text) }));
  return { work: { id, title: given(draft.title) || id, author: '' }, texts };
}

/** Which paragraphs hold the words, [first, last], or null. They may run over several. */
function placeOf(paragraphs, quote) {
  const lines = quote.split(/\n+/).map(flat).filter(Boolean);
  if (!lines.length) return null;
  const all = paragraphs.map(flat), first = all.findIndex((p) => p.includes(lines[0].slice(0, 60)));
  if (first < 0) return null;
  const last = lines.length > 1 ? all.findIndex((p, i) => i > first && p.includes(lines.at(-1).slice(-60))) : first;
  return [first, last < 0 ? first : last];
}

/** Blanks link targets in place so character offsets stay intact when matching plain words. */
const unmarkLinks = (s) => s
  .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, (m, label) => ' ' + label + ' '.repeat(m.length - label.length - 1))
  .replace(/\[\[[^\]|\n]+\|([^\]\n]+)\]\]/g, (m, label) => ' '.repeat(m.length - label.length - 2) + label + '  ');

/** Of a long paragraph, where the words stand in it: { from, to }. */
function part(words, quote) {
  if (words.length <= LONG) return { from: 0, to: words.length };
  if (!quote.trim()) return { from: words.indexOf(' ', words.length - LONG) + 1, to: words.length }; // you write on after it
  // Told by the beginning of the words, letter by letter: footnotes and marks may stand between them here.
  const first = unmarkLinks(quote.trim().split('\n')[0]), bare = unmarkLinks(words);
  const hit = placeOfWords(bare, first) || placeOfWords(bare, first.slice(0, 60));
  const at = hit ? hit.start : -1;
  let from = Math.max(0, at - LONG / 4), to = Math.min(words.length, from + LONG);
  if (from > 0) from = words.indexOf(' ', from) + 1;
  if (to < words.length) to = Math.max(from + 1, words.lastIndexOf(' ', to));
  return { from, to };
}

/**
 * The paragraphs of a draft around the words that are asked about ({ ref, title, from, to, long, whole }), in their order:
 * those words first, then what stands before and after them in turns, for as long as `fits(passage)` says so. Nothing of
 * a chapter that is private. Words that are not in the file yet go alone; without any, it is the end
 * of the chapter.
 */
export async function draftNear(archiveDir, anchor, hidden, fits) {
  const [id, block] = String(anchor?.ref || '').split(':'), msId = id.split('/')[0];
  if (!/^ms-[^/]+\/./.test(id) || hidden(id, { manuscriptId: msId, kind: 'chapter' })) return [];
  const { manuscripts } = await loadArchive(archiveDir, { includeBlocks: false, includeTexts: false });
  const draft = manuscripts.find((m) => m.id === msId), chapter = draft?.chapters?.find((c) => c.id === id);
  if (!chapter) return [];
  const title = [draft.title, chapter.title].map(given).filter(Boolean).join(', '), quote = anchor.quote || '', all = open(chapter.text || []);
  // With no words and no paragraph you are on an empty line, and that is most often the one you were about to write.
  const n = Number(block) - 1 in all ? Number(block) - 1 : quote.trim() ? -1 : all.length - 1, at = placeOf(all, quote) || (n >= 0 ? [n, n] : null);
  if (!at) return [{ ref: id, title, from: 0, to: quote.length, long: quote.length, whole: quote }];
  const out = [];
  const add = (i) => {
    if (!(i in all)) return false;
    if (!all[i]) return true; // a note to yourself and nothing else
    const { from, to } = part(all[i], quote), p = { ref: `${id}:${i + 1}`, title, from, to, long: all[i].length, whole: all[i].slice(from, to) };
    return fits(p) && Boolean(out.push(p));
  };
  for (let i = at[0]; i <= at[1] && add(i);) i += 1;
  for (let k = 1, before = true, after = true; before || after; k += 1) {
    before &&= add(at[0] - k);
    after &&= add(at[1] + k);
  }
  return out.sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }));
}
