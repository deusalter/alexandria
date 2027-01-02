// What you marked in Calibre's own viewer comes with its books.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { dryRunCalibreLibrary, runCalibreImport } from '../server/import/calibre.mjs';
import { importHighlightsBuffer, listWaitingHighlights } from '../server/import/highlights.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';
import { updateWorkMeta } from '../server/import/works.mjs';
import { calibreLibrary } from './helpers/calibre-library.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-calibre-marks-'));
const LINE = 'The harbour was quiet when the last boat came in.';
const book = (title, more) => ({ title, author: 'Ada Tester', files: { txt: `${title}\nby Ada Tester\n\nChapter 1\n\n${LINE}\n\nNobody on the quay asked where she had been, in ${title}.\n` }, ...more });
const MARKS = [{ text: LINE, note: 'Too quiet.' }, { text: 'Nobody on the quay asked' }, { text: 'where she had been', user: '*' }, { text: 'the last boat', user: 'somebody else' }];

async function over(archive) {
  const queue = getImportQueue(archive);
  for (const end = Date.now() + 20000; ;) {
    const { items } = await queue.list();
    if (!items.some((i) => i.state === 'waiting' || i.state === 'reading')) { await queue.saveChain; return items; }
    if (Date.now() > end) throw new Error('it does not end');
    await new Promise((r) => setTimeout(r, 25));
  }
}
const marksOf = async (archive) => (await Promise.all((await fs.readdir(path.join(archive, 'notes')).catch(() => [])).map((n) => fs.readFile(path.join(archive, 'notes', n), 'utf8')))).join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));

const archive = path.join(root, 'archive'), library = path.join(root, 'library');
await calibreLibrary(library, [book('Harbour Light', { marks: MARKS }), book('Tide Bell'), { title: 'Only for the old Reader', author: 'Ben Tester', files: { lit: 'x' }, marks: [{ text: 'It cannot be read here.' }] }]);

await check('they are counted before, and stand in the book after, with your notes', async () => {
  const plan = await dryRunCalibreLibrary(archive, { folder: library });
  assert.deepEqual(plan.books.map((b) => b.highlights), [3, 0, 1]);
  assert.ok(!JSON.stringify(plan).includes(LINE), 'the words themselves are not in the plan');
  const run = await runCalibreImport(archive, { folder: library });
  assert.deepEqual([run.enqueued, run.highlights], [2, 3], 'not those of a book that does not come, nor of another person');
  const items = await over(archive);
  assert.deepEqual(items.map((i) => i.state), ['done', 'done', 'done']);
  assert.deepEqual((await marksOf(archive)).map((m) => [m.quote, m.note || '', m.source]), [[LINE, 'Too quiet.', 'calibre'], ['Nobody on the quay asked', '', 'calibre'], ['where she had been', '', 'calibre']]);
  assert.equal((await listWaitingHighlights(archive)).total, 0);
});

await check('later only what is new comes, also when the book is here already, and only of the books you chose', async () => {
  await fs.rm(library, { recursive: true });
  await calibreLibrary(library, [book('Harbour Light', { marks: [...MARKS, { text: 'was quiet when' }] }), book('Tide Bell', { marks: [{ text: LINE }] })]);
  const fresh = async () => (await dryRunCalibreLibrary(archive, { folder: library })).books.map((b) => b.newHighlights);
  assert.deepEqual(await fresh(), [1, 1], 'and they are counted before');
  await runCalibreImport(archive, { folder: library, bookIds: [1] });
  assert.equal((await over(archive)).at(-1).highlights.placed, 1);
  assert.equal((await marksOf(archive)).length, 4);
  const none = await runCalibreImport(archive, { folder: library, bookIds: [] });
  assert.deepEqual([none.enqueued, none.highlights], [0, 0]);
  assert.deepEqual(await fresh(), [0, 1]);
});

await check('short Calibre highlights match after renaming the book in Alexandria or when the file had another embedded title', async () => {
  const renamedArchive = path.join(root, 'archive-renamed'), renamedLib = path.join(root, 'library-renamed');
  const prose = 'The salt wind rose before dawn along the pier.';
  const diffTitleBook = (marks) => ({
    title: 'Harbour Light',
    author: 'Ada Tester',
    files: { txt: `Different Embedded Title\nby Ada Tester\n\nChapter 1\n\n${prose}\n` },
    marks,
  });

  // 1. A short highlight already waiting reconciles as soon as the Calibre book arrives with its Calibre title & key.
  const preFile = Buffer.from(JSON.stringify({
    version: 1,
    type: 'calibre_annotation_collection',
    annotations: [{ title: 'Harbour Light', authors: ['Ada Tester'], annotation: { type: 'highlight', highlighted_text: 'salt wind', timestamp: '2024-03-05T12:00:00Z' } }],
  }));
  assert.equal((await importHighlightsBuffer(renamedArchive, preFile, 'Highlights from Calibre.json')).waiting, 1);

  await calibreLibrary(renamedLib, [diffTitleBook([{ text: 'salt wind' }])]);
  await runCalibreImport(renamedArchive, { folder: renamedLib });
  await over(renamedArchive);
  assert.equal((await listWaitingHighlights(renamedArchive)).total, 0, 'waiting short highlight reconciled after Calibre metadata applied');

  // 2. Rename the imported book inside Alexandria, then sync a new short (<6 word) highlight from Calibre.
  const [workId] = await fs.readdir(path.join(renamedArchive, 'books'));
  await updateWorkMeta(renamedArchive, workId, { title: 'My Completely Renamed Edition' });
  await fs.rm(renamedLib, { recursive: true, force: true });
  await calibreLibrary(renamedLib, [diffTitleBook([{ text: 'salt wind' }, { text: 'before dawn' }])]);
  await runCalibreImport(renamedArchive, { folder: renamedLib, bookIds: [1] });
  await over(renamedArchive);
  assert.equal((await listWaitingHighlights(renamedArchive)).total, 0, 'short highlight placed into renamed book via calibreKey');
  assert.deepEqual((await marksOf(renamedArchive)).map((m) => m.quote).sort(), ['before dawn', 'salt wind']);
  closeImportQueue(renamedArchive);
});

closeImportQueue(archive);
await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
