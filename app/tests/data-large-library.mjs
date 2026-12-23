#!/usr/bin/env node
// A large library opens without making anybody wait: the quiet sweep after a warm start gives way to
// what is asked for, a chapter that was only read is not a changed one, and looking for conflict
// copies does not cost the square of a folder.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ArchiveIndex } from '../server/index-db.mjs';
import { parseConflictFilename } from '../server/sync/names.mjs';

const BOOKS = 12;
const CHAPTERS = 3;

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

async function until(what, test, ms = 15000) {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`Waited ${ms} ms for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-large-'));
const book = (b) => `w-shelf-${String(b).padStart(2, '0')}`;
const chapterFile = (b, c) => path.join(archive, 'books', book(b), 'text', `${String(c).padStart(3, '0')}.json`);
const chapterId = (b, c) => `t-shelf-${b}-${c}`;
const WHOLE_SECOND = new Date('2025-03-01T10:00:00Z');

async function writeChapter(b, c, text, when = WHOLE_SECOND) {
  await fs.writeFile(
    chapterFile(b, c),
    JSON.stringify({ id: chapterId(b, c), n: c, title: `Chapter ${c}`, blocks: [{ id: `${chapterId(b, c)}:1`, n: 1, text }] })
  );
  await fs.utimes(chapterFile(b, c), when, when);
}

for (let b = 1; b <= BOOKS; b++) {
  await fs.mkdir(path.join(archive, 'books', book(b), 'text'), { recursive: true });
  await fs.writeFile(
    path.join(archive, 'books', book(b), 'meta.json'),
    JSON.stringify({ id: book(b), title: `Shelf ${b}`, author: 'Nobody', year: 1900 })
  );
  for (let c = 1; c <= CHAPTERS; c++) await writeChapter(b, c, `Plain words number ${b} and ${c}.`);
}
await fs.mkdir(path.join(archive, 'memory', 'yours'), { recursive: true });
await fs.writeFile(path.join(archive, 'state.json'), '{}');

async function open({ beforeSweep = null } = {}) {
  const idx = new ArchiveIndex(archive);
  if (beforeSweep) beforeSweep(idx);
  await idx.warmStart({ watch: true });
  return idx;
}

/** Holds the sweep at every book until `let go`, and counts the books it has looked at. */
function slowly(idx) {
  const seen = { books: 0, hold: 25 };
  const sweep = idx._sweepBook.bind(idx);
  idx._sweepBook = async (dirName, found) => {
    await new Promise((r) => setTimeout(r, seen.hold));
    await sweep(dirName, found);
    seen.books += 1;
  };
  return seen;
}

try {
  const first = new ArchiveIndex(archive);
  await first.sync({ force: true });
  assert.ok(first.getTextById(chapterId(BOOKS, CHAPTERS)), 'The library is indexed before it is opened again');
  first.close();

  await check('What is saved or asked for during the sweep does not wait for the whole library', async () => {
    let seen;
    const idx = await open({ beforeSweep: (i) => { seen = slowly(i); } });
    try {
      await until('the sweep to begin', () => seen.books >= 1);
      const before = seen.books;
      idx._watchDirtyPaths.add('state.json');
      await idx.sync();
      const during = seen.books - before;
      assert.ok(seen.books < BOOKS, `The answer came after all ${BOOKS} books had been looked at`);
      assert.ok(during <= 2, `The answer waited for ${during} books`);
      seen.hold = 0;
      await until('the sweep to look at every book', () => seen.books === BOOKS);
    } finally {
      idx.close();
    }
  });

  await check('What changed while the app was closed is found by the sweep', async () => {
    await writeChapter(3, 2, 'Rewritten somewhere else, with a heron in it.', new Date('2025-03-02T10:00:00Z'));
    await fs.rm(chapterFile(4, 3));
    await fs.mkdir(path.join(archive, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(archive, 'memory', 'notes', 'Harbour.md'), 'Written while it was closed.\n');
    const idx = await open();
    const changes = [];
    idx.on('change', (c) => changes.push(...c.changes));
    try {
      await until('the rewritten chapter', () => JSON.stringify(idx.getTextById(chapterId(3, 2))).includes('heron'));
      await until('the removed chapter to go', () => !idx.getTextById(chapterId(4, 3)));
      await until('the new note', () => changes.some((c) => JSON.stringify(c).includes('Harbour')));
      assert.ok(idx.getTextById(chapterId(4, 2)), 'The other chapters of that book stay');
      assert.ok(changes.some((c) => c.id === chapterId(3, 2)), 'The window hears of the rewritten chapter');
    } finally {
      idx.close();
    }
  });

  await check('Many changed books: the marks are matched once, and the window hears of the books together', async () => {
    await fs.mkdir(path.join(archive, 'notes'), { recursive: true });
    for (const b of [1, 2]) {
      const lines = [1, 2, 3].map((n) => JSON.stringify({ id: `m-${b}-${n}`, date: '2025-03-01', kind: 'note', target: `${chapterId(b, CHAPTERS + 1)}:1`, quote: 'Plain', start: 0, end: 5, note: `Kestrel ${n}` }));
      await fs.writeFile(path.join(archive, 'notes', `${book(b)}.jsonl`), `${lines.join('\n')}\n`);
    }
    const marks = (idx) => idx.db.prepare('SELECT text_id FROM annotations').all();
    const before = await open();
    try {
      await until('the marks', () => marks(before).length === 6);
      assert.ok(marks(before).every((m) => m.text_id === null), 'Their chapter is not there yet');
    } finally {
      before.close();
    }

    for (let b = 1; b <= BOOKS; b++) await writeChapter(b, CHAPTERS + 1, 'Plain words that came while it was closed.');
    let matched = 0;
    const heard = [];
    const watchMarks = (i) => { const match = i._reconcileAnnotationsIfNeeded.bind(i); i._reconcileAnnotationsIfNeeded = () => { matched += 1; return match(); }; };
    let seen;
    let idx = await open({ beforeSweep: (i) => { watchMarks(i); seen = slowly(i); i.on('change', (c) => { if (c.changes.some((x) => x.kind === 'work' || x.kind === 'text')) heard.push(c); }); } });
    try {
      // Closed before the end: the books looked at are up to date, their marks not yet.
      await until('some of the books', () => seen.books >= 4);
      idx.close();
      assert.equal(matched, 0, 'Not after every book');
      idx = await open({ beforeSweep: (i) => { watchMarks(i); seen = slowly(i); seen.hold = 0; i.on('change', (c) => { if (c.changes.some((x) => x.kind === 'work' || x.kind === 'text')) heard.push(c); }); } });
      await until('the marks to follow their books', () => marks(idx).every((m) => m.text_id !== null));
      await until('the sweep to end', () => !idx._warmReconciling);
      assert.equal(matched, 1, `The marks were matched ${matched} times`);
      assert.ok(heard.length >= 1 && heard.length <= 2, `The window heard of ${BOOKS} books ${heard.length} times`);
      assert.equal(marks(idx).length, 6);
    } finally {
      idx.close();
    }
  });

  for (const [what, cut] of [
    ['between a book and its marks', (i) => { const apply = i._applyPreparedBookSliced.bind(i); i._applyPreparedBookSliced = async (p) => { await apply(p); i.close(); return { updated: 0, removed: 0, changes: [] }; }; }],
    ['with only the marks left to match', (i) => { i._reconcileAnnotationsIfNeeded = () => { i.close(); return []; }; }],
  ]) {
    await check(`Closed ${what}, the next opening matches them, and tells a window that is open`, async () => {
      const n = what.startsWith('between') ? CHAPTERS + 2 : CHAPTERS + 3;
      const mark = { id: `m-cut-${n}`, date: '2025-03-01', kind: 'note', target: `${chapterId(3, n)}:1`, quote: 'Plain', start: 0, end: 5, note: 'Heron' };
      await fs.appendFile(path.join(archive, 'notes', `${book(3)}.jsonl`), `${JSON.stringify(mark)}\n`);
      const textOf = (idx) => idx.db.prepare('SELECT text_id FROM annotations WHERE id = ?').get(mark.id)?.text_id;
      let idx = await open();
      await until('the mark', () => textOf(idx) === null);
      await until('the sweep to end', () => !idx._warmReconciling && !idx._warmBgTimer);
      idx.close();
      await writeChapter(3, n, 'Plain words of a heron.');
      idx = await open({ beforeSweep: cut });
      await until('the app to close', () => idx.closed);
      const heard = [];
      idx = await open({ beforeSweep: (i) => i.on('change', (c) => heard.push(c)) });
      try {
        const revision = idx.getRevision();
        await until('the mark to find its chapter', () => textOf(idx) === chapterId(3, n));
        await until('the window to hear of it', () => heard.some((c) => c.changes.some((x) => x.kind === 'annotation' && x.id === mark.id)));
        assert.ok(idx.getRevision() > revision, 'What is kept by revision is made again');
      } finally {
        idx.close();
      }
    });
  }

  await check('A chapter that was only read is not a changed one, and a rewritten one is', async () => {
    const idx = await open();
    try {
      await until('the watcher', () => idx.watching);
      const noted = [];
      const add = idx._watchDirtyPaths.add.bind(idx._watchDirtyPaths);
      idx._watchDirtyPaths.add = (rel) => { noted.push(rel); return add(rel); };
      // Windows moves the time a file was last opened, and the watcher calls that a change.
      await fs.utimes(chapterFile(5, 1), new Date(), WHOLE_SECOND);
      await writeChapter(6, 1, 'Now it speaks of a lighthouse.', new Date('2025-03-03T10:00:00Z'));
      await until('the rewritten chapter', () => JSON.stringify(idx.getTextById(chapterId(6, 1))).includes('lighthouse'));
      assert.ok(noted.some((rel) => rel.includes(book(6))), 'The rewritten chapter is noticed');
      assert.deepEqual(noted.filter((rel) => rel.includes(book(5))), [], 'The read chapter is left alone');
    } finally {
      idx.close();
    }
  });

  await check('The neighbours of a file are only read when its name looks like a conflict copy', async () => {
    const names = Array.from({ length: 400 }, (_, i) => `${String(i + 1).padStart(3, '0')}.json`);
    let read = 0;
    const siblings = { *[Symbol.iterator]() { for (const n of names) { read += 1; yield n; } } };
    for (const name of names) assert.equal(parseConflictFilename(name, siblings, { allowAmbiguous: true }), null);
    assert.equal(read, 0, `${read} neighbours were read for ${names.length} ordinary files`);
    const copy = parseConflictFilename('012.sync-conflict-20250301-101112-ABCDEFG.json', siblings, { allowAmbiguous: true });
    assert.equal(copy?.matchedSibling, '012.json');
    assert.ok(read > 0);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nAll passed');
