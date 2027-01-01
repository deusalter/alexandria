/* Your marks as a file you keep: Markdown, each book under its name, its marks in the order of the book. Only what you marked
   and what you wrote beside it; what an agent answered is not among the marks and is not here. Made here, and sent nowhere. */
import { A, openBook, openChapter } from '../archive.js';
import { chapterNameAt, textOrderOf } from '../found-headings.js';
import { toast } from '../pieces.js';
import { longDate } from './dates.js';
import { allMarks, booksOf } from './marks.js';

// The book's words and names stay words in Markdown: a star or a bracket of theirs is not a sign.
const plain = s => String(s ?? '').replace(/[\\`*_[\]<]/g, '\\$&').replace(/^(\s*)([#>+-]|\d+(?=[.)]))/gm, (_, space, sign) => space + (/\d/.test(sign) ? sign + '\\' : '\\' + sign));
const oneLine = s => plain(String(s ?? '').replace(/\s+/g, ' ').trim());

/** The marks of one book, as its lines. */
async function bookLines(work, marks, level) {
  const { pageOf } = await import('../../desk/quoting.js');
  await openBook(work.id).catch(() => {});
  const order = textOrderOf(work), texts = new Map();
  for (const id of new Set(marks.map(a => a.textId).filter(Boolean))) texts.set(id, await openChapter(id).catch(() => null));
  const placed = marks.map(a => {
    const text = texts.get(a.textId), at = text?.blocks?.findIndex(b => b.id === (a.target || a.block) || b.id === a.block) ?? -1;
    const chapter = order.indexOf(a.textId);
    return { a, text, block: at < 0 ? null : text.blocks[at], key: [chapter < 0 ? Infinity : chapter, at < 0 ? Infinity : at, a.start ?? 0] };
  });
  placed.sort((x, y) => x.key.reduce((d, k, i) => d || (k === y.key[i] ? 0 : k < y.key[i] ? -1 : 1), 0) || (x.a.date < y.a.date ? -1 : x.a.date > y.a.date ? 1 : 0));
  const lines = [`${'#'.repeat(level)} ${oneLine(work.title || work.short)}`, ''];
  if (work.author) lines.push(oneLine(work.author), '');
  for (const { a, text, block } of placed) {
    const quote = String(a.quote || '').trim(), note = String(a.note || '').trim();
    const chapter = chapterNameAt(work, { textId: a.textId, block: a.target || a.block }, text), page = block ? pageOf(block, a.start || 0, a.end || 0) : '';
    const where = [chapter && chapter !== work.title && chapter !== work.short ? oneLine(chapter) : '', page ? (page.includes('–') ? 'pp. ' : 'p. ') + page : '', a.date ? longDate(a.date) : ''].filter(Boolean).join(' · ');
    if (quote) lines.push(...plain(quote).split(/\r?\n/).map(l => ('> ' + l).trimEnd()), '');
    if (where) lines.push(where, '');
    if (note) lines.push(note, ''); // your words, as you wrote them
    lines.push('---', '');
  }
  return lines;
}

/** The marks of one book, or of all: { name, text, count }, or null when there is none. */
const cleanPart = s => String(s ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
export async function marksFile(bookId = null, subset = null) {
  const marks = Array.isArray(subset) ? subset : allMarks(), books = bookId ? [{ id: bookId }] : booksOf(marks).sort((x, y) => x.name.localeCompare(y.name));
  const lines = bookId ? [] : ['# Marks', ''];
  let count = 0;
  for (const { id } of books) {
    const work = A.get(id), own = marks.filter(a => a.workId === id);
    if (!work || !own.length) continue;
    lines.push(...await bookLines(work, own, bookId ? 1 : 2));
    count += own.length;
  }
  if (!count) return null;
  while (lines.at(-1) === '' || lines.at(-1) === '---') lines.pop();
  const work = bookId && A.get(bookId), stem = work ? cleanPart(work.short || work.title) : '', title = stem ? `${stem} marks` : 'Marks';
  return { name: title.slice(0, 120).trim() + '.md', text: lines.join('\n') + '\n', count };
}

/** Saves the file as the other exports do: the desktop says where it went, a browser downloads it. */
let saving = false;
export async function saveMarks(bookId = null, subset = null) {
  if (saving) return;
  saving = true;
  let file;
  try {
    try { file = await marksFile(bookId, subset); } catch (e) { toast('Your marks could not be saved. ' + e.message, 6000); return; }
    if (!file) return;
    const url = URL.createObjectURL(new Blob([file.text], { type: 'text/markdown;charset=utf-8' })), a = document.createElement('a'), desktop = window.alexandriaDesktop;
    Object.assign(a, { href: url, download: file.name, hidden: true });
    if (desktop?.onExportFinished && desktop.revealExport) {
      const off = desktop.onExportFinished(url, actual => {
        off?.();
        if (!actual) toast('The file was not saved.', 6000);
        else toast('Saved ' + actual, 9000, { label: 'Show in folder', run: () => desktop.revealExport(url).then(ok => ok || toast('The folder could not be shown.'), () => toast('The folder could not be shown.')) });
      });
    } else toast('Saved ' + file.name, 6000);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } finally {
    saving = false;
  }
}
