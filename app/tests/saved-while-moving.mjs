// While thousands of files come in, as when you move in from another program, what you write does not wait for them.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { beginArchiveMutation, endArchiveMutation, getActiveArchiveIndex } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { closeNoteIndex, enqueueArchiveOp, ensureNoteIndexReady, openNoteIndex, syncNoteIndex, walkNotesRoot } from '../server/notes/index-db.mjs';
import { createNote, getNote, moveNoteOrFolder, saveNote, trashPath } from '../server/notes/store.mjs';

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

  await check('of a folder that comes or goes only its own notes are looked at', async () => {
    await sleep(500);
    const it = index(), was = it._syncLinkedNotes;
    let all = 0;
    it._syncLinkedNotes = function look(files, only) { if (!only) all++; return was.call(this, files, only); };
    try {
      await fs.mkdir(path.join(root, 'Elsewhere', 'Inner'), { recursive: true });
      for (const name of ['One', 'Inner/Two']) await fs.writeFile(path.join(root, 'Elsewhere', `${name}.md`), `# ${name}\n`);
      await fs.rename(path.join(root, 'Elsewhere'), path.join(notes, 'Town'));
      await until('the notes in it', () => row('Town/One.md') && row('Town/Inner/Two.md'));
      await fs.rename(path.join(notes, 'Town'), path.join(root, 'Elsewhere'));
      await until('that they are gone', () => !row('Town/One.md') && !row('Town/Inner/Two.md'));
      // Another name for Windows is the same with other capitals; the old one still finds it there.
      await fs.rename(path.join(root, 'Elsewhere'), path.join(notes, 'Town'));
      await until('the notes in it', () => row('Town/One.md') && row('Town/Inner/Two.md'));
      await fs.rename(path.join(notes, 'Town'), path.join(notes, 'town'));
      await until('each of them once', () => row('town/One.md') && row('town/Inner/Two.md') && !row('Town/One.md') && !row('Town/Inner/Two.md'));
      await fs.rename(path.join(notes, 'town', 'One.md'), path.join(notes, 'town', 'one.md'));
      await until('this one too', () => row('town/one.md') && !row('town/One.md'));
      await fs.rm(path.join(notes, 'town'), { recursive: true });
      await until('that they are gone again', () => !row('town/one.md') && !row('town/Inner/Two.md'));
      assert.equal(all, 0, 'all notes were looked through');
    } finally { delete it._syncLinkedNotes; }
  });
} finally {
  await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

// The notes' own index, without the app around it.
const alone = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-while-looking-'));
const place = (...at) => path.join(alone, 'memory', 'notes', ...at);
const rows = async () => (await openNoteIndex(alone)).prepare('SELECT path, mtime_ms, size FROM files ORDER BY path').all().map((r) => `${r.path} ${r.mtime_ms} ${r.size}`);
const onDisk = async () => (await walkNotesRoot(alone)).files.map((x) => `${x.path} ${x.mtimeMs} ${x.size}`).sort();
const sorted = async () => (await rows()).sort();
try {
  await fs.mkdir(place('Old'), { recursive: true });
  for (let i = 0; i < 20; i++) await fs.writeFile(place('Old', `Leaf ${i}.md`), `# Leaf ${i}\n`);
  await syncNoteIndex(alone);
  const bring = async (folder) => { await fs.mkdir(place(folder), { recursive: true }); await Promise.all(Array.from({ length: 300 }, (_, i) => fs.writeFile(place(folder, `Page ${i}.md`), `# Page ${i}\n\nTo [[Leaf ${i % 20}]].\n`))); };

  await check('a write does not wait until hundreds of files are in the index of the notes', async () => {
    await bring('New');
    let then = 0;
    await Promise.all([syncNoteIndex(alone), enqueueArchiveOp(alone, async () => { then = (await rows()).length; })]);
    assert.ok(then < 320, 'it came after all of them');
    assert.deepEqual(await sorted(), await onDisk());
  });

  await check('what you write, move and remove during that look is in the index as you left it', async () => {
    await bring('More');
    await fs.writeFile(place('Old', 'Leaf 3.md'), '# Leaf 3\n\nWritten by another program.\n');
    let looking = true;
    const look = syncNoteIndex(alone).finally(() => { looking = false; });
    let { content, rev } = await getNote(alone, 'Old/Leaf 1.md');
    let saves = 0;
    const writing = (async () => { while (looking || saves < 3) { const text = `${content}\nLine ${++saves}.\n`; ({ content, rev } = await saveNote(alone, 'Old/Leaf 1.md', text, { expectedRev: rev })); } })();
    await Promise.all([look, writing, createNote(alone, { path: 'Old/Leaf 40.md', content: 'New.\n' }), trashPath(alone, 'More/Page 7.md'), moveNoteOrFolder(alone, 'Old/Leaf 9.md', 'Old/Leaf 99.md'), trashPath(alone, 'Old/Leaf 2.md')]);
    assert.deepEqual(await sorted(), await onDisk());
    assert.ok(content.includes(`Line ${saves}.`) && (await fs.readFile(place('Old', 'Leaf 1.md'), 'utf8')) === content, 'the words you wrote');
  });

  await check('links lead where they should after that look, also to what you made, moved and removed while it lasted', async () => {
    const links = async (dir) => (await openNoteIndex(dir)).prepare('SELECT source_path, target_path_raw, resolved_path, status FROM links ORDER BY 1, 2').all().map((r) => Object.values(r).join(' | '));
    await fs.mkdir(place('Many'), { recursive: true });
    await Promise.all(Array.from({ length: 900 }, (_, i) => fs.writeFile(place('Many', `Sheet ${i}.md`), `# Sheet ${i}\n\nTo [[Rock ${i % 30}]].\n`)));
    let looking = true;
    const look = syncNoteIndex(alone).finally(() => { looking = false; });
    let made = 0;
    while (looking && made < 30) { await createNote(alone, { path: `Old/Rock ${made}.md`, content: `To [[Sheet ${made}]].\n` }); if (made % 5 === 4) await trashPath(alone, `Old/Rock ${made - 1}.md`); made++; }
    await look;
    assert.ok(made >= 3, `only ${made} notes were made meanwhile`);
    const anew = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-anew-'));
    await fs.cp(path.join(alone, 'memory'), path.join(anew, 'memory'), { recursive: true, preserveTimestamps: true });
    await syncNoteIndex(anew);
    const should = await links(anew);
    await closeNoteIndex(anew);
    await fs.rm(anew, { recursive: true, force: true, maxRetries: 5 });
    assert.deepEqual(await links(alone), should);
  });

  await check('a folder that moves during that look leaves nothing behind in the index', async () => {
    await bring('Third');
    await Promise.all([syncNoteIndex(alone), moveNoteOrFolder(alone, 'New', 'Elsewhere')]);
    await syncNoteIndex(alone);
    assert.deepEqual(await sorted(), await onDisk());
    const folders = (await openNoteIndex(alone)).prepare('SELECT path FROM folders ORDER BY path').all().map((r) => r.path);
    assert.deepEqual(folders.sort(), ['Elsewhere', 'Many', 'More', 'Old', 'Third']);
  });

  await check('while a note is renamed among many that come, what you save does not wait for it', async () => {
    await bring('Fourth');
    await bring('Fifth');
    const done = [];
    const { content, rev } = await getNote(alone, 'Old/Leaf 4.md');
    await Promise.all([
      moveNoteOrFolder(alone, 'Old/Leaf 5.md', 'Old/Leaf 55.md').then(() => done.push('renamed')),
      new Promise((go) => setImmediate(go)).then(() => saveNote(alone, 'Old/Leaf 4.md', content + 'More.\n', { expectedRev: rev })).then(() => done.push('saved')),
    ]);
    assert.deepEqual(done, ['saved', 'renamed']);
    assert.match(await fs.readFile(place('Fifth', 'Page 5.md'), 'utf8'), /Leaf 55/, 'a note that has just come leads to the new name');
    await syncNoteIndex(alone);
    assert.deepEqual(await sorted(), await onDisk());
  });

  await check('a big folder that is renamed only in its capitals stands there once, whoever does it', async () => {
    const folders = async () => (await openNoteIndex(alone)).prepare('SELECT path FROM folders ORDER BY path').all().map((r) => r.path).filter((p) => /^fifth$/i.test(p));
    await moveNoteOrFolder(alone, 'Fifth', 'fifth'); // 300 notes
    assert.deepEqual(await sorted(), await onDisk());
    assert.deepEqual(await folders(), ['fifth']);
    await fs.rename(place('fifth'), place('Fifth')); // another program
    await syncNoteIndex(alone);
    assert.deepEqual(await sorted(), await onDisk());
    assert.deepEqual(await folders(), ['Fifth']);
    await Promise.all(Array.from({ length: 180 }, (_, i) => fs.rm(place('Fifth', `Page ${i + 100}.md`)))); // fewer: no worker
    await syncNoteIndex(alone);
    await moveNoteOrFolder(alone, 'Fifth', 'fifth');
    assert.deepEqual(await sorted(), await onDisk());
    await moveNoteOrFolder(alone, 'fifth', 'Fifth');
    assert.deepEqual(await folders(), ['Fifth']);
  });

  await check('a big folder that is renamed while many notes come: what leads there follows', async () => {
    await fs.mkdir(place('Harbour'), { recursive: true });
    await Promise.all(Array.from({ length: 250 }, (_, i) => fs.writeFile(place('Harbour', `Boat ${i}.md`), `# Boat ${i}\n`)));
    await Promise.all(Array.from({ length: 300 }, (_, i) => fs.writeFile(place('Many', `Crew ${i}.md`), `To [[Boat ${i % 250}]].\n`)));
    await syncNoteIndex(alone);
    const move = moveNoteOrFolder(alone, 'Harbour', 'Port');
    await fs.mkdir(place('Seventh'), { recursive: true });
    await Promise.all(Array.from({ length: 300 }, (_, i) => fs.writeFile(place('Seventh', `Late ${i}.md`), `To [[Boat ${i % 250}]].\n`)));
    await Promise.all([move, syncNoteIndex(alone)]);
    await syncNoteIndex(alone);
    const there = (await openNoteIndex(alone)).prepare("SELECT resolved_path FROM links WHERE target_path_raw LIKE '%Boat %'").all().map((r) => r.resolved_path);
    assert.equal(there.length, 600);
    assert.deepEqual(there.filter((p) => !p?.startsWith('Port/')), []);
    assert.deepEqual(await sorted(), await onDisk());
  });

  await check('who waits for a look goes on when the index is closed meanwhile', async () => {
    await bring('Eighth');
    const { db } = await ensureNoteIndexReady(alone);
    assert.ok(db);
    const waits = [ensureNoteIndexReady(alone, { upToDate: true }), moveNoteOrFolder(alone, 'Old/Leaf 6.md', 'Old/Leaf 66.md')].map((x) => x.catch(() => null));
    await new Promise((go) => setTimeout(go, 40));
    await closeNoteIndex(alone);
    await Promise.race([Promise.all(waits), new Promise((_, no) => setTimeout(no, 20_000, new Error('it still waits')))]);
    await syncNoteIndex(alone);
    assert.deepEqual(await sorted(), await onDisk());
  });

  await check('a folder can be moved while a note in it is being read', async () => {
    const open = await fs.open(place('Fifth', 'Page 1.md'));
    setTimeout(() => open.close(), 1200);
    await moveNoteOrFolder(alone, 'Fifth', 'Sixth');
    assert.equal((await fs.readdir(place('Sixth'))).length, 120);
  });
} finally {
  await closeNoteIndex(alone);
  await fs.rm(alone, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`\nfailed: ${failed}`);
process.exit(failed ? 1 : 0);
