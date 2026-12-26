#!/usr/bin/env node
// Many notes at once: a vault that has just moved in, a folder that a sync program filled. They are read beside the app,
// which answers meanwhile; their links are right when they stand there; and a reading that was cut short is made good.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { closeNoteIndex, ensureNoteIndexReady, noteIndexDbPath, openNoteIndex, syncNoteIndex } from '../server/notes/index-db.mjs';
import { resolveLink } from '../server/notes/store.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-many-'));
const archive = (name) => { const dir = path.join(tmp, name); fs.mkdirSync(path.join(dir, 'memory', 'notes'), { recursive: true }); return dir; };
const write = (dir, name, words) => fs.writeFileSync(path.join(dir, 'memory', 'notes', name), words);
const fill = (dir, from, to, words = '') => { for (let i = from; i < to; i++) write(dir, `Note ${i}.md`, `Beside [[Note ${i + 1}]] and [[Tides]].\n${words}`); };
const links = (db, from) => db.prepare('SELECT resolved_path FROM links WHERE source_path = ? ORDER BY id').all(from).map((r) => r.resolved_path);
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n${err.stack}`); }
}
/** Holds the file as somebody does who writes in it, until told to let go. */
async function hold(dir) {
  const file = path.join(tmp, 'holds.cjs');
  fs.writeFileSync(file, `
    const { DatabaseSync } = require('node:sqlite'), { parentPort, workerData } = require('node:worker_threads');
    const db = new DatabaseSync(workerData);
    db.exec('BEGIN IMMEDIATE');
    parentPort.postMessage('begun');
    parentPort.once('message', () => { db.exec('COMMIT'); db.close(); });`);
  const worker = new Worker(file, { workerData: noteIndexDbPath(dir) });
  const ended = new Promise((done) => worker.once('exit', done));
  await new Promise((done, not) => { worker.once('message', done); worker.once('error', not); });
  return () => { worker.postMessage('go'); return ended; };
}
const aside = (dir) => fs.readdirSync(path.join(dir, '.alexandria')).filter((n) => n.endsWith('.aside'));

try {
  await check('the app has its turn while many notes are read, and every link is right afterwards', async () => {
    const dir = archive('vault');
    fill(dir, 0, 700, 'Rope and lantern, garden and stone. '.repeat(80));
    write(dir, 'Tides.md', 'High at six.\n');
    await openNoteIndex(dir); // its file is made first: on a busy disk that takes a while, and nothing is read yet
    const began = performance.now();
    let last = began, longest = 0; // how long the app stood still
    const look = () => { longest = Math.max(longest, performance.now() - last); last = performance.now(); };
    const turn = setInterval(look, 1);
    const { db, addedOrUpdated } = await syncNoteIndex(dir);
    look();
    clearInterval(turn);
    assert.equal(addedOrUpdated, 701);
    assert.ok(longest < (last - began) * 0.25, `it stood still for ${Math.round(longest)} of ${Math.round(last - began)} ms`);
    assert.deepEqual(links(db, 'Note 5.md'), ['Note 6.md', 'Tides.md']);
    assert.deepEqual(links(db, 'Note 699.md'), [null, 'Tides.md']);
    assert.equal((await resolveLink(dir, 'Tides', 'Note 1.md')).resolvedPath, 'Tides.md');
  });

  await check('notes that were here lead to what has come with many others, and no longer to what went', async () => {
    const dir = archive('vault');
    fs.rmSync(path.join(dir, 'memory', 'notes', 'Tides.md'));
    fill(dir, 700, 1000);
    const { db } = await syncNoteIndex(dir);
    assert.deepEqual(links(db, 'Note 699.md'), ['Note 700.md', null]);
    assert.deepEqual(links(db, 'Note 5.md'), ['Note 6.md', null]);
    closeNoteIndex(dir);
  });

  await check('a reading that was cut short before the links were gone through is made good by the next one', async () => {
    const dir = archive('cut');
    fill(dir, 0, 3);
    const { db } = await syncNoteIndex(dir);
    assert.deepEqual(links(db, 'Note 0.md'), ['Note 1.md', null]);
    // As it is left: the files are written down, and what leads to them is not.
    write(dir, 'Tides.md', 'High at six.\n');
    await syncNoteIndex(dir);
    db.exec("UPDATE links SET resolved_path = NULL, status = 'unresolved'; INSERT INTO meta VALUES ('links_due', '1')");
    await syncNoteIndex(dir);
    assert.deepEqual(links(db, 'Note 0.md'), ['Note 1.md', 'Tides.md']);
    assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'links_due'").get(), undefined);
    closeNoteIndex(dir);
  });

  await check('an index that somebody writes in is opened all the same, and never set aside', async () => {
    const dir = archive('held');
    fill(dir, 0, 3);
    await syncNoteIndex(dir);
    closeNoteIndex(dir);
    const letGo = await hold(dir);
    const { db } = await ensureNoteIndexReady(dir);
    assert.deepEqual(links(db, 'Note 0.md'), ['Note 1.md', null]);
    await letGo();
    assert.deepEqual(aside(dir), []);
    closeNoteIndex(dir);
  });

  await check('one of an older version is made anew when the other has let go; until then the app goes on', async () => {
    const dir = archive('older');
    fill(dir, 0, 3);
    await syncNoteIndex(dir);
    closeNoteIndex(dir);
    const old = new DatabaseSync(noteIndexDbPath(dir));
    old.exec("UPDATE meta SET value = '1' WHERE key = 'schema_version'; UPDATE files SET title = 'as it was'");
    old.close();
    const letGo = await hold(dir);
    let turns = 0;
    const turn = setInterval(() => (turns += 1) === 12 && letGo(), 20);
    const [db, same] = await Promise.all([openNoteIndex(dir), openNoteIndex(dir)]);
    clearInterval(turn);
    await letGo();
    assert.equal(db, same, 'whoever asks meanwhile gets the same one');
    await syncNoteIndex(dir);
    assert.equal(db.prepare("SELECT title FROM files WHERE path = 'Note 0.md'").get().title, 'Note 0');
    assert.deepEqual(aside(dir), []);
    closeNoteIndex(dir);
  });
} finally {
  for (const name of fs.readdirSync(tmp)) closeNoteIndex(path.join(tmp, name));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
