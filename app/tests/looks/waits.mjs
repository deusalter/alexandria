// Marks on two books that were read in again: one went to its words, some wait. The marks are made up; the words are the books'.
import fs from 'node:fs';
import path from 'node:path';

const mark = (n, workId, ch, p, quote, note, more = {}) => ({ id: `a-${900 + n}-look`, date: `2026-11-${10 + n}`, kind: note ? 'note' : 'highlight', workId, textId: `t-${workId.slice(2)}-${ch}`, target: `t-${workId.slice(2)}-${ch}:${p}`, targetType: 'block', quote, start: 0, end: quote.length, note, motifs: [], links: [], ...more });
const M = 'w-moby-dick', W = 'w-walden-and-on-the-duty-of-civil-disobedience';
export async function prepare(dir) {
  const put = (id, marks) => { fs.mkdirSync(path.join(dir, 'notes'), { recursive: true }); fs.appendFileSync(path.join(dir, 'notes', id + '.jsonl'), marks.map((m) => JSON.stringify(m) + '\n').join('')); };
  put(M, [mark(1, M, 12, 1, 'It is not down on any map; true places never are.', 'Say this of Kokovoko only, or of every place?', { waits: 'gone' }), mark(2, M, 42, 1, 'as yet remains unsaid', '', { waits: 'twice' }), mark(3, M, 1, 1, 'Call me Ishmael.', '', { was: { textId: 't-moby-dick-2', target: 't-moby-dick-2:1', start: 0, end: 16 } })]);
  put(W, [mark(4, W, 5, 2, 'I did not read books the first summer; I hoed beans, and was the richer for it.', 'My copy has more here than the new one.', { waits: 'gone' })]);
}
export default async ({ page, shot }) => { await page.waitForTimeout(500); await shot('page'); };
