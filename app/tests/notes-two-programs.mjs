#!/usr/bin/env node
// Another program writes among your notes at the very moment the app moves, renames, links, adds or brings something back:
// what it wrote stays, whichever of the two was first.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { createNote, getNote, moveNoteOrFolder, restoreTrash, saveAttachment, saveNote, trashPath } from '../server/notes/store.mjs';
import { startServer } from '../server/index.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-two-programs-')), root = path.join(dir, 'memory', 'notes');
fs.mkdirSync(root, { recursive: true });
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n${err.stack}`); } finally { resetAtomicFsHooks(); }
}
const at = (name) => path.join(root, name), put = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); }, says = (name) => fs.readFileSync(at(name), 'utf8');
/** Does this while the app has its words written out beside `name`, and has not yet put them in its place: `times` times. */
function meanwhile(name, act, times = 1) {
  setAtomicFsHooks({ sync: async (fh) => { await fh.sync(); if (times > 0 && fs.readdirSync(path.dirname(at(name))).some((n) => n.startsWith(`.${path.basename(name)}.`))) { times -= 1; act(); } } });
}
const refused = (work) => assert.rejects(work, (e) => e.statusCode === 409);

try {
  await check('links that follow a moved note are changed in what another program has just written', async () => {
    put('Mill.md', 'By the bar.\n'); put('Ways.md', 'See [[Mill]].\n');
    meanwhile('Ways.md', () => put('Ways.md', 'See [[Mill]].\n\nTheirs, a moment later.\n'));
    const got = await moveNoteOrFolder(dir, 'Mill.md', 'Weir.md');
    assert.equal(says('Ways.md'), 'See [[Weir]].\n\nTheirs, a moment later.\n');
    assert.deepEqual(got.updatedFiles, [{ path: 'Ways.md', count: 1 }]);
  });

  await check('so is a canvas', async () => {
    const canvas = (x) => JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Lamp.md', x, y: 0, width: 10, height: 10 }], edges: [] });
    put('Lamp.md', 'Lit at dusk.\n'); put('Map.canvas', canvas(0));
    meanwhile('Map.canvas', () => put('Map.canvas', canvas(440)));
    await moveNoteOrFolder(dir, 'Lamp.md', 'Lantern.md');
    assert.equal(says('Map.canvas'), canvas(440).replace('Lamp.md', 'Lantern.md'));
  });

  await check('a file that is written in without a pause keeps its links, and the note is moved all the same', async () => {
    put('Pier.md', 'Stone.\n'); put('Busy.md', 'To [[Pier]].\n'); let n = 0;
    meanwhile('Busy.md', () => put('Busy.md', `To [[Pier]].\n${++n}\n`), Infinity);
    const got = await moveNoteOrFolder(dir, 'Pier.md', 'Quay.md');
    assert.equal(says('Busy.md'), `To [[Pier]].\n${n}\n`); assert.equal(says('Quay.md'), 'Stone.\n');
    assert.deepEqual(got.skippedFiles, [{ path: 'Busy.md', reason: 'busy' }]);
  });

  await check('a note or a picture does not go over one that came under its name meanwhile', async () => {
    meanwhile('New.md', () => put('New.md', 'Theirs.\n')); await refused(createNote(dir, { title: 'New', content: 'Yours.\n' })); assert.equal(says('New.md'), 'Theirs.\n');
    meanwhile('Tide.txt', () => put('Tide.txt', 'Theirs.\n')); await refused(saveAttachment(dir, 'Tide.txt', Buffer.from('Yours.\n'))); assert.equal(says('Tide.txt'), 'Theirs.\n');
  });

  await check('a note that is moved or brought back does not go over one that came there meanwhile', async () => {
    const { mkdir } = fsp;
    for (const work of [(from, to) => moveNoteOrFolder(dir, from, to), async (from, to) => { const { trashed } = await trashPath(dir, from); return restoreTrash(dir, trashed.id, { targetPath: to }); }]) {
      put('From.md', 'Yours.\n'); fs.rmSync(at('To.md'), { force: true });
      // The last thing before the file takes its place is that its folder is made sure of.
      fsp.mkdir = async (folder, ...more) => { const got = await mkdir(folder, ...more); if (folder === root) put('To.md', 'Theirs.\n'); return got; };
      try { await refused(work('From.md', 'To.md')); } finally { fsp.mkdir = mkdir; }
      assert.equal(says('To.md'), 'Theirs.\n');
      const all = fs.readdirSync(dir, { recursive: true }).filter((n) => path.basename(n) === 'From.md'); assert.equal(all.length, 1, 'yours is where it was');
    }
  });

  await check('a save that meets another tells what is there now, and leaves it', async () => {
    put('Log.md', 'One.\n'); const { rev } = await getNote(dir, 'Log.md');
    meanwhile('Log.md', () => put('Log.md', 'Theirs.\n'));
    await assert.rejects(saveNote(dir, 'Log.md', 'Yours.\n', { expectedRev: rev }), (e) => e.conflict && e.currentContent === 'Theirs.\n');
    assert.equal(says('Log.md'), 'Theirs.\n');
  });
  closeNoteIndex(dir);

  await check('a day of yours that another program writes in while it is saved is left to it', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-two-days-')), yours = path.join(home, 'memory', 'yours'), file = path.join(yours, '2026-12-14-monday.md'), HEAD = '---\nvoice: human\ndate: 2026-12-14\ntitle: Monday\n---\n\n';
    fs.mkdirSync(yours, { recursive: true }); fs.writeFileSync(file, HEAD + 'Rain.\n');
    const srv = await startServer({ port: 0, archiveDir: home });
    try {
      const api = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
      const { id } = Object.values(await api('GET', '/api/corpus.json')).filter(Array.isArray).flat().find((m) => m?.title === 'Monday');
      let once = true;
      setAtomicFsHooks({ sync: async (fh) => { await fh.sync(); if (once && fs.readdirSync(yours).some((n) => n.startsWith('.2026'))) { once = false; fs.writeFileSync(file, HEAD + 'Rain, and theirs.\n'); } } });
      const got = await api('PUT', `/api/memory/${encodeURIComponent(id)}`, { body: 'Rain, and yours.\n', was: 'Rain.\n' });
      assert.equal(once, false, 'they never met'); assert.equal(got.status, 409); assert.equal(fs.readFileSync(file, 'utf8'), HEAD + 'Rain, and theirs.\n');
    } finally { resetAtomicFsHooks(); await srv.close(); fs.rmSync(home, { recursive: true, force: true }); }
  });
} finally {
  closeNoteIndex(dir); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
