#!/usr/bin/env node
// Another name that differs only in its capitals. Where capitals make another file (Linux), a second note may have it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { moveNoteOrFolder } from '../server/notes/store.mjs';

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

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-capitals-'));
await ensureArchiveLayout(dir);
const at = (rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
const put = async (rel, text) => { await fs.mkdir(path.dirname(at(rel)), { recursive: true }); await fs.writeFile(at(rel), text); };
const read = (rel) => fs.readFile(at(rel), 'utf8');
const names = async (folder = '') => (await fs.readdir(folder ? at(folder) : path.join(dir, 'memory', 'notes'))).filter((n) => !n.startsWith('.')).sort();

try {
  await put('probe.md', 'one');
  const apart = !(await fs.stat(at('PROBE.md')).catch(() => null)); // whether capitals make another file here
  await fs.unlink(at('probe.md'));
  console.log(apart ? 'capitals make another file here' : 'capitals make no difference here');

  await check('a note and a folder get other capitals', async () => {
    await put('rope.md', 'Hemp.\n');
    await put('things/bell.md', 'Bronze.\n');
    await moveNoteOrFolder(dir, 'rope.md', 'Rope.md');
    await moveNoteOrFolder(dir, 'things', 'Things');
    assert.deepEqual(await names(), ['Rope.md', 'Things']);
    assert.deepEqual([await read('Rope.md'), await read('Things/bell.md')], ['Hemp.\n', 'Bronze.\n']);
  });

  await check('when it fails halfway, all of it is where it was', async () => {
    const rename = fs.rename;
    fs.rename = (from, to) => (/\.rename-\w+\.tmp$/.test(from) && /(Oil\.md|Ropes)$/.test(to) ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : rename(from, to));
    try {
      await put('oil.md', 'Colza.\n');
      await put('ropes/one.md', 'Sisal.\n');
      await assert.rejects(moveNoteOrFolder(dir, 'oil.md', 'Oil.md'), /busy/);
      await assert.rejects(moveNoteOrFolder(dir, 'ropes', 'Ropes'), /busy/);
    } finally {
      fs.rename = rename;
    }
    assert.deepEqual((await names()).filter((n) => /^(oil|ropes)/i.test(n)), ['oil.md', 'ropes']);
    assert.deepEqual([await read('oil.md'), await read('ropes/one.md')], ['Colza.\n', 'Sisal.\n']);
  });

  if (apart) {
    await check('another note that has this name is not written over', async () => {
      await put('wick.md', 'Cotton.\n');
      await put('Wick.md', 'Flax.\n');
      await assert.rejects(moveNoteOrFolder(dir, 'wick.md', 'Wick.md'), (err) => err.statusCode === 409 && /already a note called Wick/.test(err.message));
      assert.deepEqual([await read('wick.md'), await read('Wick.md')], ['Cotton.\n', 'Flax.\n']);
    });
    await check('nor is what is in another folder of this name', async () => {
      await put('letters/one.md', 'To Ann.\n');
      await put('Letters/one.md', 'To Ben.\n');
      await assert.rejects(moveNoteOrFolder(dir, 'letters', 'Letters'), (err) => err.statusCode === 409);
      assert.deepEqual([await read('letters/one.md'), await read('Letters/one.md')], ['To Ann.\n', 'To Ben.\n']);
    });
  }
} finally {
  closeAllNoteIndexes();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
