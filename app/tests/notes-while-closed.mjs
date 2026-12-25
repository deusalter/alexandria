#!/usr/bin/env node
// What another program did among your notes while Alexandria was not running is known when you open the first of them.
// When there is so much that you would have to wait, what was known last time is shown, and the page is told after it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeEventStreams, subscribeArchiveEvents } from '../server/events.mjs';
import { closeNoteIndex, enqueueArchiveOp, syncNoteIndex } from '../server/notes/index-db.mjs';
import { getNote, getNotesTree, listNotes } from '../server/notes/store.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-while-closed-')), root = path.join(dir, 'memory', 'notes');
const at = (name) => path.join(root, name), write = (name, words) => fs.writeFileSync(at(name), words);
const leadHere = async (name) => (await getNote(dir, name)).backlinks.map((b) => b.path).sort();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n${err.stack}`); }
}
/** Alexandria is closed, somebody else is at work, and it begins again. */
const closed = (work) => { closeNoteIndex(dir); work(); };

try {
  fs.mkdirSync(at('Boats'), { recursive: true });
  write('Harbour.md', 'Low at six.\n'); write('Ferry.md', 'Leaves from [[Harbour]].\n'); write('Boats/Tug.md', 'Sleeps in [[Harbour]].\n');
  await syncNoteIndex(dir);
  assert.deepEqual(await leadHere('Harbour.md'), ['Boats/Tug.md', 'Ferry.md']);

  await check('the first note you open names what leads to it by the names it has now', async () => {
    closed(() => { fs.renameSync(at('Ferry.md'), at('Night ferry.md')); fs.rmSync(at('Boats/Tug.md')); write('Pilot.md', 'Knows [[Harbour]].\n'); });
    assert.deepEqual(await leadHere('Harbour.md'), ['Night ferry.md', 'Pilot.md']);
  });

  await check('and the first list and the first folder have them', async () => {
    closed(() => { fs.renameSync(at('Pilot.md'), at('Old pilot.md')); fs.mkdirSync(at('Charts')); write('Charts/North.md', 'Sand.\n'); });
    const [{ notes }, tree] = await Promise.all([listNotes(dir, { folder: '', recursive: true }), getNotesTree(dir, { folder: '' })]);
    assert.deepEqual(notes.map((n) => n.path).sort(), ['Charts/North.md', 'Harbour.md', 'Night ferry.md', 'Old pilot.md']);
    assert.ok(tree.folders.some((f) => f.path === 'Charts'), 'the new folder');
  });

  await check('when looking takes long you do not wait for it, and the page is told of it once it is known', async () => {
    const told = [], res = { writeHead() {}, write: (s) => told.push(String(s)), on() {}, end() {} };
    subscribeArchiveEvents(dir, { on() {}, headers: {} }, res);
    closed(() => write('Buoy.md', 'North of [[Harbour]].\n'));
    let go; const busy = enqueueArchiveOp(dir, () => new Promise((r) => { go = r; })); // something else has the notes for a while
    const begun = performance.now(), first = await leadHere('Harbour.md'), took = performance.now() - begun;
    assert.deepEqual(first, ['Night ferry.md', 'Old pilot.md']); assert.ok(took < 3000, `it took ${Math.round(took)} ms`);
    const again = performance.now(); for (let i = 0; i < 12; i++) await leadHere('Harbour.md'); assert.ok(performance.now() - again < 3000, 'it waits once, not each time');
    const about = () => told.some((s) => s.startsWith('event: change') && s.includes('"note-doc"') && !s.includes('"relPath"'));
    assert.equal(about(), false); go(); await busy;
    for (let i = 0; i < 200 && !about(); i++) await wait(25);
    assert.ok(about(), 'nothing was told: ' + told.join('')); assert.deepEqual(await leadHere('Harbour.md'), ['Buoy.md', 'Night ferry.md', 'Old pilot.md']);
  });
} finally {
  closeEventStreams(dir); closeNoteIndex(dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
