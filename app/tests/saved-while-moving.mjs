// While thousands of files come in, as when you move in from another program, what you write does not wait for them.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { beginArchiveMutation, endArchiveMutation, getActiveArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn) => { let last; for (let i = 0; i < 400; i++) { if (last = await fn()) return last; await sleep(25); } throw new Error(`it did not come: ${what} (${last})`); };

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-while-moving-'));
const notes = path.join(root, 'memory', 'notes');
await fs.mkdir(path.join(notes, 'Year'), { recursive: true });
for (let i = 1; i <= 120; i++) await fs.writeFile(path.join(notes, 'Year', `Day ${i}.md`), `# Day ${i}\n\nThe ferry left at ${i}.\n`);
await fs.writeFile(path.join(notes, 'Harbour.md'), '# Harbour\n\nStill.\n');

const srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
const api = async (method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'X-Alexandria-Client': 'window-1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  assert.ok(res.ok, `${method} ${url}: ${res.status}`);
  return res.json();
};
const index = () => getActiveArchiveIndex(root);
const row = (rel) => index().db.prepare('SELECT title, size FROM linked_notes WHERE rel_path = ?').get(rel);

try {
  await api('GET', '/api/search?q=ferry');
  await until('the notes in the index', () => index()?.db.prepare('SELECT count(*) AS n FROM linked_notes').get().n === 121);
  await sleep(1500); // the look at everything after a start
  const { entry } = await api('POST', '/api/memory', { title: 'A day', body: 'Fog.' });
  const { manuscript } = await api('POST', '/api/manuscripts', { title: 'The Pilot' });
  await api('PUT', `/api/manuscripts/${manuscript.id}/chapters/1`, { title: 'The Quay', text: 'The pilot slept.' });
  const heard = [];
  index().on('change', (e) => heard.push(e));

  await check('a note, a new note, a day and a chapter are saved while the index is busy with other files', async () => {
    await index().flushWatchChanges();
    let free;
    const busy = new Promise((r) => { free = r; });
    index()._syncQueue = index()._syncQueue.then(() => busy); // a long look at files that come in
    await fs.writeFile(path.join(notes, 'Year', 'Day 5.md'), '# Day 5\n\nWritten by another program.\n');
    const saves = {
      'a note': async () => { const { note } = await api('GET', '/api/notes/file?path=Harbour.md'); await api('PUT', '/api/notes/file', { path: 'Harbour.md', content: `${note.content}\nThe tide was in.\n`, expectedRev: note.rev }); return (await fs.readFile(path.join(notes, 'Harbour.md'), 'utf8')).includes('The tide was in.'); },
      'a new note': async () => { await api('POST', '/api/notes/file', { path: 'Quay.md', content: '# Quay\n\nNew.\n' }); return (await fs.readFile(path.join(notes, 'Quay.md'), 'utf8')).includes('New.'); },
      'a day': async () => { await api('PUT', `/api/memory/${entry.id}`, { body: 'Fog. And lamps.', was: 'Fog.' }); return (await api('GET', `/api/memory/${entry.id}`)).body === 'Fog. And lamps.'; },
      'a chapter': async () => { await api('PUT', `/api/manuscripts/${manuscript.id}/chapters/1`, { text: 'The pilot was awake.' }); const dir = path.join(root, 'manuscripts', manuscript.id); return (await Promise.all((await fs.readdir(dir)).filter((f) => f.endsWith('.md')).map((f) => fs.readFile(path.join(dir, f), 'utf8')))).join().includes('The pilot was awake.'); },
    };
    const waited = [];
    try {
      await Promise.all(Object.entries(saves).map(async ([what, save]) => { if (await Promise.race([save(), sleep(6000).then(() => 'waited')]) !== true) waited.push(what); }));
    } finally { free(); }
    assert.deepEqual(waited, []);
  });

  await check('what was saved meanwhile is in the index after it, each change told as its writer\'s', async () => {
    const { size } = await fs.stat(path.join(notes, 'Harbour.md'));
    await until('all of them', () => row('Harbour.md')?.size === size && row('Quay.md')?.title === 'Quay' && row('Year/Day 5.md')?.size === Buffer.byteLength('# Day 5\n\nWritten by another program.\n'));
    await until('the news of the other program', () => heard.some((e) => e.changes.some((c) => /Day 5/.test(JSON.stringify(c)))));
    for (const e of heard) if (e.clientId) assert.ok(!e.changes.some((c) => /Day 5/.test(JSON.stringify(c))), `told as the window's own: ${JSON.stringify(e).slice(0, 300)}`);
  });

  await check('while a request brings files for long, a question does not look through all notes each time', async () => {
    beginArchiveMutation(root, ['memory/notes']);
    try {
      for (const m of index()._recentMutations) m.until = 0; // it has been running for a while
      const seen = new Set(), was = {};
      for (const name of ['stat', 'lstat']) { was[name] = fs[name]; fs[name] = function look(file, ...more) { const rel = path.relative(notes, String(file)); if (/^Year.*\.md$/.test(rel)) seen.add(rel); return was[name].call(this, file, ...more); }; }
      try { await api('GET', '/api/search?q=ferry'); } finally { Object.assign(fs, was); }
      assert.ok(seen.size < 10, `${seen.size} notes were looked at`); // one that was written just now may be among them
      await fs.writeFile(path.join(notes, 'Brought.md'), '# Brought\n\nThe lamplighter came.\n');
      await until('what it brought', async () => row('Brought.md')?.title === 'Brought');
      assert.ok((await api('GET', '/api/search?q=lamplighter')).total > 0, 'and Search finds it');
    } finally { await endArchiveMutation(root, ['memory/notes']); }
  });

  await check('among many files that come at once, the one with two versions in it is found', async () => {
    const day = (await fs.readdir(path.join(root, 'memory', 'yours'))).find((f) => f.endsWith('.md'));
    await Promise.all([...Array.from({ length: 80 }, (_, i) => fs.writeFile(path.join(notes, `Came ${i + 10}.md`), `# Came ${i}\n`)),
      fs.writeFile(path.join(root, 'memory', 'yours', day.replace(/\.md$/, '.sync-conflict-20261224-101010-ABCDEFG.md')), '---\nid: other\n---\n\nAnother day.\n')]);
    await until('the second version', async () => (await api('GET', '/api/sync/conflicts')).conflicts.length === 1);
    await until('all of them', () => row('Came 89.md') && row('Came 10.md'));
  });
} finally {
  await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`\nfailed: ${failed}`);
process.exit(failed ? 1 : 0);
