// A shelf with many books: one more is added without looking through all of them again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex, retainArchiveIndex } from '../server/archive.mjs';
import { closeImportQueue, getImportQueue } from '../server/import/queue.mjs';
import { startServer } from '../server/index.mjs';
import { createAnnotation } from '../server/writes.mjs';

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

// Every question to the disk about a book, by the book's folder.
const asked = new Map();
for (const op of ['readFile', 'open', 'stat', 'lstat', 'readdir']) {
  const was = fs[op];
  fs[op] = (at, ...rest) => {
    const book = /[\\/]books[\\/](w-[^\\/]+)/.exec(String(at))?.[1];
    if (book) asked.set(book, (asked.get(book) || 0) + 1);
    return was.call(fs, at, ...rest);
  };
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-many-'));
const archive = path.join(root, 'archive');
const HAVE = 24, MORE = 12;
const books = async () => (await fs.readdir(path.join(archive, 'books'))).filter((n) => n.startsWith('w-'));
const queue = getImportQueue(archive);
async function add(name, from, n) {
  const folder = path.join(root, name);
  await fs.mkdir(folder);
  for (let i = from; i < from + n; i++) await fs.writeFile(path.join(folder, `Log ${i}.md`), `# Log ${i}\n\nOn the ${i}th day the wind stood in the north, and lantern${i} was lit at noon.\n`);
  await queue.enqueueFolder(folder, { allowOutsideArchive: true });
  const end = Date.now() + 60000;
  while ((await queue.list()).items.some((x) => x.state === 'waiting' || x.state === 'reading') || queue.processing) {
    if (Date.now() > end) throw new Error('the books do not come');
    await new Promise((r) => setTimeout(r, 20));
  }
}

await check('books that are added do not have the ones that are there read again for each of them', async () => {
  const index = retainArchiveIndex(archive, { watch: false });
  await index.sync();
  await add('first', 1, HAVE);
  const old = await books();
  assert.equal(old.length, HAVE);
  asked.clear();
  await add('then', HAVE + 1, MORE);
  const all = await books();
  assert.equal(all.length, HAVE + MORE);
  const most = Math.max(...old.map((id) => asked.get(id) || 0));
  assert.ok(most <= 3, `a book that was there is asked for ${most} times while ${MORE} others are added`);
  // And the index has them all, with their chapters.
  assert.equal(index.db.prepare('SELECT COUNT(*) AS n FROM works').get().n, HAVE + MORE);
  assert.equal(index.db.prepare('SELECT COUNT(DISTINCT work_id) AS n FROM texts').get().n, HAVE + MORE);
});

await check('the same file is still known, whether it was there before or comes twice', async () => {
  const before = (await books()).length;
  const again = path.join(root, 'again');
  await fs.mkdir(again);
  await fs.copyFile(path.join(root, 'first', 'Log 3.md'), path.join(again, 'Another name.md'));
  const twice = '# Twice\n\nThe same words under two names.\n';
  for (const n of ['a.md', 'b.md']) await fs.writeFile(path.join(again, n), twice);
  await queue.enqueueFolder(again, { allowOutsideArchive: true });
  const states = async () => (await queue.list()).items.slice(-3).map((x) => x.state);
  const end = Date.now() + 20000;
  while ((await states()).some((s) => s === 'waiting' || s === 'reading')) { if (Date.now() > end) throw new Error('they are not settled'); await new Promise((r) => setTimeout(r, 20)); }
  assert.deepEqual((await states()).sort(), ['done', 'same', 'same']);
  assert.equal((await books()).length, before + 1);
});

await check('a file or a web page that you add, what you write and a book you remove ask for nothing but themselves', async () => {
  const srv = await startServer({ archiveDir: archive, port: 0 });
  const page = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>The harbour light</title><article><h1>The harbour light</h1>${'<p>The keeper went up at dusk, trimmed the wick, and wrote the weather in the book as it was, and nothing more than it was.</p>'.repeat(8)}</article>`);
  });
  await new Promise((r) => page.listen(0, '127.0.0.1', r));
  try {
    const call = async (method, url, body, headers = {}) => {
      const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, ...headers }, body });
      assert.ok(res.ok, `${method} ${url}: ${res.status}`);
      return res.json();
    };
    const send = (method, url, body) => call(method, url, JSON.stringify(body), { 'Content-Type': 'application/json' });
    const index = retainArchiveIndex(archive, { watch: false });
    // A server looks through all the books once by itself, and hears of changes in the folder. Here only what is told counts.
    clearTimeout(index._warmBgTimer);
    index.stopWatching();
    await index.sync();
    const comes = async (what, table, column, value, n) => {
      const end = Date.now() + 5000, count = () => index.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(value).n;
      while (count() !== n) { if (Date.now() > end) throw new Error(`the index does not have ${what}`); await new Promise((r) => setTimeout(r, 10)); }
    };
    const old = await books();
    const all = index._stmts.allFiles.all.bind(index._stmts.allFiles);
    let read = 0;
    index._stmts.allFiles = { all: () => { read += 1; return all(); } };
    await getImportQueue(archive).enqueueUrl(`http://127.0.0.1:${page.address().port}/light`, { _testNetwork: { allowHosts: ['127.0.0.1'] } });
    await comes('the web page', 'works', 'title', 'The harbour light', 1);
    // Whether the page was there before is asked of each book once, so what follows is counted by itself.
    await index.flushPendingSync();
    asked.clear();
    const { work } = await call('POST', '/api/import', '# By hand\n\nA lantern of its own.\n', { 'X-Filename': 'By hand.md' });
    const { id: textId } = index.db.prepare('SELECT id FROM texts WHERE work_id = ?').get(work.id);
    const { annotation } = await send('POST', '/api/annotations', { workId: work.id, textId, target: `${textId}:b1`, quote: 'lantern', start: 2, end: 9, note: 'Mine.' });
    await comes('the mark', 'annotations', 'id', annotation.id, 1);
    const made = await send('POST', '/api/manuscripts', { title: 'The Lamp' });
    const ms = made.manuscript?.id || made.id;
    await send('PUT', `/api/manuscripts/${ms}/chapters/1`, { title: 'One', text: 'It was lit.\n' });
    await comes('the chapter', 'manuscript_chapters', 'dir_name', ms, 1);
    await call('DELETE', `/api/works/${work.id}`);
    await comes('the book, away', 'works', 'id', work.id, 0);
    await index.flushPendingSync();
    // Once whether it is the book that comes, and once for each of the two requests whether its details are newer.
    const most = Math.max(...old.map((id) => asked.get(id) || 0));
    assert.ok(most <= 3, `a book that was there is asked for ${most} times`);
    assert.equal(read, 0, 'all the files are gone through for one of them');
  } finally {
    page.closeAllConnections();
    await new Promise((r) => page.close(r));
    await srv.close();
  }
});

await check('the marks of a page or a file that you add again are found where they went to, and when their words are back', async () => {
  const queue = getImportQueue(archive), index = retainArchiveIndex(archive, { watch: false });
  const TIDE = 'The tide left a green bottle on the lowest step.', words = (first) => [first, 'The keeper went up at dusk, and trimmed the wick with care.', 'He wrote the weather in the book as it was, and nothing more than it was.'];
  const FIRST = words(TIDE), MOVED = [...words('Nobody had been there that day.'), `Much later somebody put it down in another hand, and added what was thought of it. ${TIDE} Nobody has said since whose bottle it had been, or why it was green.`], GONE = words('Nobody had been there that day.');
  let shown = FIRST;
  const page = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>The lowest step</title><article><h1>The lowest step</h1>${[...shown, ...Array(16).fill(FIRST[2])].map((p) => `<p>${p}</p>`).join('')}</article>`);
  });
  await new Promise((r) => page.listen(0, '127.0.0.1', r));
  const file = path.join(root, 'The upper step.md');
  try {
    for (const add of [
      async () => (await queue.enqueueUrl(`http://127.0.0.1:${page.address().port}/step`, { _testNetwork: { allowHosts: ['127.0.0.1'] } })).id,
      async () => { await fs.writeFile(file, `---\ntitle: The upper step\nauthor: A Keeper\n---\n\n# The upper step\n\n${shown.join('\n\n')}\n`); return (await queue.enqueuePath(file, { allowOutsideArchive: true }))[0].id; },
    ]) {
      const settled = async (id, state) => { const end = Date.now() + 15000; for (;;) { const it = (await queue.list()).items.find((x) => x.id === id); if (it?.state === state) return it; if (Date.now() > end) throw new Error(`${it?.state} ${it?.error || ''}, not ${state}`); await new Promise((r) => setTimeout(r, 10)); } };
      const again = async (what) => { shown = what; const id = await add(); await settled(id, 'same'); await queue.act(id, 'replace'); await settled(id, 'done'); await index.flushPendingSync(); };
      shown = FIRST;
      const { work } = await settled(await add(), 'done');
      const block = index.db.prepare('SELECT id FROM texts WHERE work_id = ?').get(work.id), text = JSON.parse(await fs.readFile(path.join(archive, 'books', work.id, 'text', (await fs.readdir(path.join(archive, 'books', work.id, 'text')))[0]), 'utf8'));
      const at = text.blocks.find((b) => JSON.stringify(b).includes(TIDE));
      const { annotation } = await createAnnotation(archive, { workId: work.id, textId: block.id, block: at.id, quote: TIDE, start: 0, end: TIDE.length, note: 'Green.' });
      await index.sync();
      const same = async (what) => {
        const onDisk = (await fs.readFile(path.join(archive, 'notes', `${work.id}.jsonl`), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).find((a) => a.id === annotation.id);
        const { target, data_json: data } = index.db.prepare('SELECT target, data_json FROM annotations WHERE id = ?').get(annotation.id);
        assert.deepEqual([target, JSON.parse(data).waits], [onDisk.target, onDisk.waits], what);
        return onDisk;
      };
      assert.notEqual((await again(MOVED), await same('its words went elsewhere')).target, annotation.target);
      assert.equal((await again(GONE), await same('its words are gone')).waits, 'gone');
      assert.equal((await again(MOVED), await same('its words are back')).waits, undefined);
    }
  } finally {
    page.closeAllConnections();
    await new Promise((r) => page.close(r));
  }
});

await check('an index that is closed while it reads what changed says nothing, and no folder is made up', async () => {
  const other = path.join(root, 'other');
  for (const d of ['books', 'notes']) await fs.mkdir(path.join(other, d), { recursive: true });
  await fs.writeFile(path.join(other, 'notes', 'w-a.jsonl'), '{"id":"a-1","workId":"w-a","textId":"t","target":"t:1","quote":"q","note":"n"}\n');
  const index = retainArchiveIndex(other, { watch: false });
  await index.sync();
  const known = index._knownFiles();
  index.db.prepare("INSERT INTO files (rel_path, kind, entity_id, mtime_ms, size) VALUES ('books/stray.json', 'x', 'x', 1, 1)").run();
  assert.deepEqual(index._stmts.foldersOfBooks.all(), []);
  await closeArchiveIndex(other);
  assert.equal(known.get('notes/w-a.jsonl'), undefined);
  assert.deepEqual([...known.keys()], []);
});

await closeImportQueue(archive);
await closeArchiveIndex(archive);
await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
