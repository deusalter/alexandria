// Books read from where they lie: the disk is unplugged half way, and is back later. And a book in Calibre whose best
// format cannot be read.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { runCalibreImport } from '../server/import/calibre.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';
import { trashWork, updateWorkMeta } from '../server/import/works.mjs';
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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-disk-away-'));
const states = async (queue) => (await queue.list()).items.map((i) => i.state);
async function until(said, test, ms = 20000) {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`waited in vain: ${said}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const unplug = async (dir) => { await until('the folder can be taken away', () => fs.rename(dir, `${dir} (away)`).then(() => true, () => false)); };
const plugIn = async (dir) => { await until('the folder can be put back', () => fs.rename(`${dir} (away)`, dir).then(() => true, () => false)); };
const close = async (archive) => { await getImportQueue(archive).saveChain; closeImportQueue(archive); };
const queueOf = (archive) => { const q = getImportQueue(archive); q.awayLookMs = 50; return q; };
const meta = async (archive) => Promise.all((await fs.readdir(path.join(archive, 'books'))).filter((n) => !n.startsWith('.')).map(async (id) => JSON.parse(await fs.readFile(path.join(archive, 'books', id, 'meta.json'), 'utf8'))));

await check('the books of a disk that is gone wait for it, also over a restart, and come when it is back', async () => {
  const archive = path.join(root, 'one'), library = path.join(root, 'Calibre Library');
  await calibreLibrary(library, Array.from({ length: 12 }, (_, i) => ({ title: `Harbour ${i + 1}`, author: 'Ada Tester', tags: ['Sea'], cover: true, files: { txt: `Harbour ${i + 1}\nby Ada Tester\n\nChapter 1\n\nThe tide was ${i + 1} feet high, and nobody on the quay had seen it so.\n` } })));
  let queue = queueOf(archive);
  const heard = [];
  queue.on('change', (e) => { if (e.type === 'away') heard.push(e.away); });
  await runCalibreImport(archive, { folder: library });
  await until('the first ones', async () => (await states(queue)).filter((s) => s === 'done').length >= 2);
  await unplug(library);
  await until('the rest waits', async () => (await queue.list()).away.length === 1 && !(await states(queue)).includes('reading'));
  let { items, away } = await queue.list();
  const left = items.filter((i) => i.state === 'waiting').length;
  assert.ok(left > 0 && items.every((i) => i.state === 'done' || i.state === 'waiting'), 'none of them failed');
  assert.deepEqual(away, [{ name: 'Calibre Library', count: left, books: true }]);
  await until('the window is told', () => heard.at(-1)?.[0]?.count === left);
  // What you add from elsewhere meanwhile comes at once.
  await queue.enqueueBuffer(Buffer.from('# Inland\n\nNo tide here at all, only wheat and the road to the mill.\n'), 'inland.md');
  await until('the other book', async () => (await queue.list()).items.at(-1).state === 'done');
  await queue._persist();
  await close(archive);

  queue = queueOf(archive);
  await until('it waits again', async () => (await queue.list()).away[0]?.count === left);
  await plugIn(library);
  await until('all have come', async () => (await states(queue)).every((s) => s === 'done'));
  assert.deepEqual((await queue.list()).away, []);
  const books = (await meta(archive)).filter((m) => m.author === 'Ada Tester');
  assert.equal(books.length, 12, 'each once');
  assert.ok(books.every((m) => m.calibreKey && m.cover && m.tags.includes('Sea')), 'with their covers and tags');
  await close(archive);
});

await check('you can let go of those that wait, and a single file that was deleted is said to be gone', async () => {
  const archive = path.join(root, 'two'), folder = path.join(root, 'Papers');
  await fs.mkdir(folder);
  for (const n of [1, 2]) await fs.writeFile(path.join(folder, `Paper ${n}.md`), `# Paper ${n}\n\nWhat was found in the year ${1900 + n}, and by whom.\n`);
  const queue = queueOf(archive);
  await queue.ensureLoaded();
  const release = queue._processOne;
  queue._processOne = async () => { throw new Error('held'); };
  queue.processing = true;
  await queue.enqueueFolder(folder, { allowOutsideArchive: true });
  await fs.rm(path.join(folder, 'Paper 1.md'));
  queue._processOne = release; queue.processing = false; queue._kickWorker();
  await until('both are looked at', async () => !(await states(queue)).some((s) => s === 'waiting' || s === 'reading'));
  assert.deepEqual((await queue.list()).items.map((i) => [i.state, i.error]), [['failed', 'File could not be found. Check that it was not moved.'], ['done', undefined]]);
  await unplug(folder);
  await queue.act((await queue.list()).items[0].id, 'retry');
  await until('it waits', async () => (await queue.list()).away[0]?.count === 1);
  await queue.cancelAllWaiting();
  assert.deepEqual([(await queue.list()).away, await states(queue)], [[], ['cancelled', 'done']]);
  await close(archive);
});

await check('a text among them may be a list of highlights, so they are not called books; back on their disk, they go on by themselves', async () => {
  const archive = path.join(root, 'some'), folder = path.join(root, 'Mixed');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'Paper.md'), '# Paper\n\nWhat was found, and by whom.\n');
  await fs.writeFile(path.join(folder, 'Plain.txt'), 'A plain text, with nothing in it but a few words.\n');
  const queue = queueOf(archive);
  await queue.ensureLoaded();
  queue.processing = true;
  await queue.enqueueFolder(folder, { allowOutsideArchive: true });
  await unplug(folder);
  queue.processing = false; queue._kickWorker();
  await until('they wait', async () => (await queue.list()).away.length === 1);
  assert.deepEqual((await queue.list()).away, [{ name: 'Mixed', count: 2, books: false }]);
  await plugIn(folder);
  await until('both have come', async () => (await states(queue)).every((s) => s === 'done'));
  assert.deepEqual((await queue.list()).away, []);
  await close(archive);
});

/** A book from Calibre that is here with its details, and whose disk went just before its cover was read. */
async function coverWaits(archive, library) {
  await calibreLibrary(library, [{ title: 'Harbour One', author: 'Ada Tester', tags: ['Sea'], cover: true, files: { txt: 'Harbour 1\nby nobody\n\nChapter 1\n\nThe tide was one foot high.\n' } }]);
  const queue = queueOf(archive);
  await queue.ensureLoaded();
  queue.processing = true;
  await runCalibreImport(archive, { folder: library });
  const cover = 'Ada Tester/Harbour One (1)/cover.png', bytes = await fs.readFile(path.join(library, cover));
  await fs.rm(path.join(library, cover)); // so that the disk goes when the cover is asked for, and not before
  const waits = queue._coverWaits;
  queue._coverWaits = async (rec) => { queue._coverWaits = waits; await unplug(library); return waits.call(queue, rec); };
  queue.processing = false; queue._kickWorker();
  await until('it waits', async () => (await queue.list()).away[0]?.count === 1);
  await fs.writeFile(path.join(`${library} (away)`, cover), bytes);
  return queue;
}

await check('the cover of a book whose disk goes just then comes later; its details are there at once, and what you change stays', async () => {
  const archive = path.join(root, 'three'), library = path.join(root, 'Cover Library');
  const queue = await coverWaits(archive, library);
  const [then] = await meta(archive);
  assert.deepEqual([then.title, then.tags, then.cover || null], ['Harbour One', ['Sea'], null]);
  await updateWorkMeta(archive, then.id, { title: 'My Harbour', tags: [] });
  await plugIn(library);
  await until('it is done', async () => (await states(queue))[0] === 'done');
  const [now] = await meta(archive);
  assert.deepEqual([now.title, now.tags, Boolean(now.cover), now.coverCustom], ['My Harbour', [], true, undefined]);
  await close(archive);
});

await check('a book you delete while its cover waits does not come again with the disk', async () => {
  const archive = path.join(root, 'six'), library = path.join(root, 'Left Library');
  const queue = await coverWaits(archive, library);
  await trashWork(archive, (await meta(archive))[0].id);
  await plugIn(library);
  await until('it is settled', async () => !(await states(queue)).some((s) => s === 'waiting' || s === 'reading'));
  assert.deepEqual([await queue.list(), await meta(archive)], [{ items: [], away: [] }, []]);
  await close(archive);
});

await check('when a book is replaced, tags that are new in Calibre come, and those you took away do not', async () => {
  const archive = path.join(root, 'five'), library = path.join(root, 'Tagged Library');
  await calibreLibrary(library, [{ title: 'Harbour One', author: 'Ada Tester', tags: ['Nature', 'Sea'], files: { txt: 'Harbour 1\nby nobody\n\nChapter 1\n\nThe tide was one foot high.\n' } }]);
  const queue = queueOf(archive);
  const tagIt = (dir) => { const db = new DatabaseSync(path.join(dir, 'metadata.db')); db.exec("INSERT INTO tags (id, name) VALUES (9, 'Harbours'); INSERT INTO books_tags_link (book, tag) VALUES (1, 9)"); db.close(); };
  const replaced = async () => {
    await runCalibreImport(archive, { folder: library, skipAlreadyHere: false });
    await until('it is asked', async () => (await states(queue)).at(-1) === 'same');
    await queue.act((await queue.list()).items.at(-1).id, 'replace');
    await until('it is replaced', async () => (await states(queue)).at(-1) === 'done');
    return (await meta(archive)).map((m) => m.tags);
  };
  await runCalibreImport(archive, { folder: library });
  await until('it has come', async () => (await states(queue))[0] === 'done');
  const [{ id, tags }] = await meta(archive);
  assert.deepEqual(tags, ['Nature', 'Sea']);
  await updateWorkMeta(archive, id, { tags: ['mine', 'Sea'] });
  assert.deepEqual(await replaced(), [['mine', 'Sea']]);
  tagIt(library);
  assert.deepEqual(await replaced(), [['mine', 'Sea', 'Harbours']]);
  await updateWorkMeta(archive, id, { tags: ['mine'] });
  assert.deepEqual(await replaced(), [['mine']]);
  await close(archive);

  // One that had no tag at first.
  const bare = path.join(root, 'five-bare'), plain = path.join(root, 'Plain Library');
  await calibreLibrary(plain, [{ title: 'Harbour One', author: 'Ada Tester', files: { txt: 'Harbour 1\nby nobody\n\nChapter 1\n\nThe tide was one foot high.\n' } }]);
  const other = queueOf(bare);
  await runCalibreImport(bare, { folder: plain });
  await until('it has come', async () => (await states(other))[0] === 'done');
  tagIt(plain);
  await runCalibreImport(bare, { folder: plain, skipAlreadyHere: false });
  await until('it is asked', async () => (await states(other)).at(-1) === 'same');
  await other.act((await other.list()).items.at(-1).id, 'replace');
  await until('it is replaced', async () => (await states(other)).at(-1) === 'done');
  assert.deepEqual((await meta(bare)).map((m) => m.tags), [['Harbours']]);
  await close(bare);
});

await check('a folder you add again is there again, at once; and the window hears of each that you let go', async () => {
  const archive = path.join(root, 'seven'), folder = path.join(root, 'Letters');
  await fs.mkdir(folder);
  for (const n of [1, 2, 3]) await fs.writeFile(path.join(folder, `Letter ${n}.md`), `# Letter ${n}\n\nWritten in the year ${1900 + n}, and never sent.\n`);
  const queue = queueOf(archive), heard = [];
  queue.awayLookMs = 600000; // so that nothing but the adding can find the folder
  queue.on('change', (e) => { if (e.type === 'away') heard.push(e.away.map((x) => x.count)); });
  const add = (dir = folder, recursive = true) => queue.enqueueFolder(dir, { recursive, allowOutsideArchive: true });
  const goneWith = async (n, dir = folder) => {
    await queue.ensureLoaded();
    await until('it rests', async () => !queue.processing);
    queue.processing = true;
    await add(dir); await unplug(dir);
    queue.processing = false; queue._kickWorker();
    await until('they wait', async () => (await queue.list()).away[0]?.count === n && !(await states(queue)).includes('reading'));
  };
  await goneWith(3);
  await queue.act((await queue.list()).items[0].id, 'dismiss');
  assert.deepEqual(heard.at(-1), [2]);
  await queue.cancelAllWaiting();
  assert.deepEqual(heard.at(-1), []);
  await queue.cancelAllWaiting({ dismiss: true });
  await plugIn(folder);
  await add();
  await until('they come after a stop', async () => (await states(queue)).join() === 'done,done,done');
  await queue.cancelAllWaiting({ dismiss: true });
  await fs.writeFile(path.join(folder, 'Letter 4.md'), '# Letter 4\n\nThe last one, sent after all.\n');
  await goneWith(4);
  await plugIn(folder);
  await add();
  await until('those that waited go on too', async () => !(await states(queue)).some((s) => s === 'waiting' || s === 'reading'));
  assert.equal((await meta(archive)).length, 4);

  // A folder with nothing new in it, and one that is only tried again.
  const rest = () => until('all of them go on', async () => !(await states(queue)).some((s) => s === 'waiting' || s === 'reading'));
  const shelf = path.join(root, 'Shelf');
  await fs.mkdir(path.join(shelf, 'deeper'), { recursive: true });
  for (const n of [1, 2]) await fs.writeFile(path.join(shelf, 'deeper', `Log ${n}.md`), `# Log ${n}\n\nThe wind was ${n} all day, and the glass fell.\n`);
  await goneWith(2, shelf);
  await plugIn(shelf);
  assert.equal((await add(shelf, false)).total, 0);
  await rest();
  await goneWith(2, shelf);
  for (const { id, state } of (await queue.list()).items) if (state === 'waiting') await queue.act(id, 'cancel');
  await plugIn(shelf);
  await queue.act((await queue.list()).items.at(-1).id, 'retry');
  await rest();
  await close(archive);
});

await check('when the best format of a book cannot be read the next one is, and when none can the first is said', async () => {
  const archive = path.join(root, 'four'), library = path.join(root, 'Broken Library');
  const text = 'Salt Notes\nby Owen Marsh\n\nChapter 1\n\nGranite walls hold the quiet tide all winter.\n';
  await calibreLibrary(library, [
    { title: 'Salt Notes', author: 'Owen Marsh', files: { epub: 'not a book at all', txt: text } },
    { title: 'Lost Notes', author: 'Owen Marsh', files: { epub: 'not a book either', pdf: 'nor this' } },
  ]);
  const queue = queueOf(archive);
  await runCalibreImport(archive, { folder: library });
  await until('both are tried', async () => !(await states(queue)).some((s) => s === 'waiting' || s === 'reading'));
  const { items } = await queue.list();
  assert.deepEqual(items.map((i) => i.state), ['done', 'failed']);
  assert.deepEqual((await meta(archive)).map((m) => [m.title, m.author]), [['Salt Notes', 'Owen Marsh']]);
  assert.match(items[1].filename, /\.epub$/);
  assert.ok(!/pdf/i.test(items[1].error), items[1].error);
  await queue.act(items[1].id, 'retry');
  await until('tried once more', async () => (await states(queue))[1] === 'failed');
  assert.deepEqual((await queue.list()).items[1], items[1]);
  await close(archive);
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
