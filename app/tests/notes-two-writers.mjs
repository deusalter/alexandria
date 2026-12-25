#!/usr/bin/env node
// The list of your notes is kept by the server and by its worker, each with the same file open. What one of them has
// written down the other knows, and when both write at once neither gives up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { closeNoteIndex, noteIndexDbPath, syncNoteIndex } from '../server/notes/index-db.mjs';
import { resolveLink } from '../server/notes/store.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-two-writers-')), root = path.join(dir, 'memory', 'notes');
const write = (name, words) => fs.writeFileSync(path.join(root, name), words);
const leads = async (to) => (await resolveLink(dir, to, 'Harbour.md')).resolvedPath;
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n${err.stack}`); }
}

try {
  fs.mkdirSync(root, { recursive: true });
  write('Harbour.md', 'See [[Tides]].\n');
  await syncNoteIndex(dir);

  await check('a link finds a note that the other one wrote down first, and no longer one that it took out', async () => {
    assert.equal(await leads('Tides'), null);
    // This process stands still meanwhile, so its own watching cannot help it.
    const other = (then) => execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `
      import fs from 'node:fs';
      const { closeNoteIndex, syncNoteIndex } = await import(process.argv[1]);
      ${then}
      await syncNoteIndex(process.argv[2]);
      closeNoteIndex(process.argv[2]);
      process.exit(0);`, new URL('../server/notes/index-db.mjs', import.meta.url).href, dir, path.join(root, 'Tides.md')]);
    other("fs.writeFileSync(process.argv[3], 'High at six.\\n');");
    assert.equal(await leads('Tides'), 'Tides.md');
    other('fs.rmSync(process.argv[3]);');
    assert.equal(await leads('Tides'), null);
  });

  await check('while the other one is writing it waits, and then has the new note', async () => {
    const holds = path.join(dir, 'holds.cjs');
    fs.writeFileSync(holds, `
      const { DatabaseSync } = require('node:sqlite'), { parentPort, workerData } = require('node:worker_threads');
      const db = new DatabaseSync(workerData);
      db.exec('BEGIN IMMEDIATE');
      parentPort.postMessage('begun');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);`);
    const busy = new Worker(holds, { workerData: noteIndexDbPath(dir) });
    const ended = new Promise((done) => busy.once('exit', done));
    await new Promise((done, not) => { busy.once('message', done); busy.once('error', not); });
    write('Rope.md', 'Coiled.\n');
    await syncNoteIndex(dir);
    assert.equal(await leads('Rope'), 'Rope.md');
    await ended;
  });
} finally {
  closeNoteIndex(dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
