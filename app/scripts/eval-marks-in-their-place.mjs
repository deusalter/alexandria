// How many chapters of the starter books get one of twenty marks back, and what stands beside it. Read each answer yourself.
//   npm run seed && npm run prepare:vectors && node scripts/eval-marks-in-their-place.mjs [--all] [--words]
// --all: in every book, not only the three the marks are from. --words: without the model for meaning.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseArchiveIndex, retainArchiveIndex } from '../server/index-db.mjs';
import { answersIn } from '../server/scholar/answers.mjs';
import { isBoilerplateChapter } from '../server/connections/text-utils.mjs';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { readIn, marks } = JSON.parse(await fs.readFile(path.join(app, 'docs/quality-eval/marks-in-their-place.json'), 'utf8'));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-marks-'));
try {
  await fs.cp(path.join(app, 'dev-archive/books'), path.join(dir, 'books'), { recursive: true });
  const index = retainArchiveIndex(dir);
  await index.sync();
  let chapters = 0;
  const flat = (s) => String(s || '').replace(/\s+/g, ' ');
  for (const m of marks) { // the chapter a mark is from is found by its words
    const texts = path.join(dir, 'books', m.workId, 'text');
    for (const file of await fs.readdir(texts)) {
      const chapter = JSON.parse(await fs.readFile(path.join(texts, file), 'utf8'));
      if (chapter.blocks.some((b) => flat(b.text || (b.lines || []).map((l) => l.text ?? l).join(' ')).includes(flat(m.quote)))) { m.textId = chapter.id; break; }
    }
    if (!m.textId) throw new Error('Not in the book: ' + m.quote);
  }
  const found = [];
  for (const work of await fs.readdir(path.join(dir, 'books'))) {
    if (!process.argv.includes('--all') && !readIn.includes(work)) continue;
    const texts = path.join(dir, 'books', work, 'text');
    for (const file of await fs.readdir(texts)) {
      const chapter = JSON.parse(await fs.readFile(path.join(texts, file), 'utf8'));
      if (isBoilerplateChapter(chapter)) continue;
      chapters++;
      const others = marks.map((m, i) => ({ ...m, key: String(i) })).filter((m) => m.textId !== chapter.id);
      const got = [...await answersIn(dir, chapter, others, process.argv.includes('--words') ? { model: null } : {})].sort((a, b) => b[1].score - a[1].score);
      if (got.length) found.push({ work, chapter, got: got.slice(0, 2) });
    }
  }
  console.log(`${marks.length} marks, ${chapters} chapters, ${found.length} with a mark beside them`);
  for (const { work, chapter, got } of found) {
    for (const [key, { at }] of got) {
      const block = chapter.blocks.find((b) => b.id === at.blockId);
      const text = Array.isArray(block.lines) ? block.lines.map((l) => (typeof l === 'string' ? l : l.text)).join('\n') : block.text;
      console.log(`\n${work}, ${chapter.title}\n  you marked: ${marks[key].quote}\n  it says:    ${text.slice(at.start, at.end).replace(/\s+/g, ' ')}`);
    }
  }
} finally {
  releaseArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true });
}
