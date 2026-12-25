#!/usr/bin/env node
// Another name that differs only in its capitals. Where capitals make another file (Linux), a second note may have it.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { moveNoteOrFolder } from '../server/notes/store.mjs';
import { createManuscript } from '../server/writes.mjs';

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
      await assert.rejects(moveNoteOrFolder(dir, 'oil.md', 'Oil.md'), /locked by another program/);
      await assert.rejects(moveNoteOrFolder(dir, 'ropes', 'Ropes'), /locked by another program/);
    } finally {
      fs.rename = rename;
    }
    assert.deepEqual((await names()).filter((n) => /^(oil|ropes)/i.test(n)), ['oil.md', 'ropes']);
    assert.deepEqual([await read('oil.md'), await read('ropes/one.md')], ['Colza.\n', 'Sisal.\n']);
  });

  await check('nor is a chapter of a draft gone, whose file has capitals of yours', async () => {
    const { manuscript: { id } } = await createManuscript(dir, { title: 'Tides' }), rename = fs.rename;
    const folder = path.join(dir, 'manuscripts', id), list = path.join(folder, 'manuscript.json');
    const save = async (title) => saveDraft(dir, id, { base: Object.fromEntries(Object.entries((await getDraft(dir, id)).texts).map(([k, v]) => [k, v.rev])), order: [{ n: 1, title }], texts: { '01': 'High water.\n' } });
    await save('Low');
    const own = '01-LOW.md', { chapters: [{ file }] } = JSON.parse(await fs.readFile(list, 'utf8'));
    await rename(path.join(folder, file), path.join(folder, own));
    await fs.writeFile(list, (await fs.readFile(list, 'utf8')).replace(file, own));
    fs.rename = (from, to) => (path.basename(from).startsWith('.case-') && path.basename(to) !== own ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : rename(from, to));
    try {
      await save('Low!').catch((err) => assert.match(err.message, /locked by another program/)); // elsewhere it is another file, and nothing fails
    } finally {
      fs.rename = rename;
    }
    const { chapters: [{ file: now }] } = JSON.parse(await fs.readFile(list, 'utf8'));
    assert.equal(await fs.readFile(path.join(folder, now), 'utf8').catch(() => fs.readdir(folder).then(String)), 'High water.\n');
    // Another program that reads it lets go of it a moment later: then it gets its name.
    let held = 0;
    fs.rename = (from, to) => (path.basename(from).startsWith('.case-') && ++held < 5 ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : rename(from, to));
    try {
      await save('Low!');
    } finally {
      fs.rename = rename;
    }
    const { chapters } = await getDraft(dir, id).then((d) => d.manuscript || d);
    assert.equal(chapters.length, 1);
    assert.equal(await fs.readFile(path.join(folder, chapters[0].file), 'utf8'), 'High water.\n');
    assert.deepEqual((await fs.readdir(folder)).filter((n) => n.startsWith('.case-')), []);
    if (!apart) assert.deepEqual([held, chapters[0].file], [5, '01-low.md']);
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
  closeAllArchiveIndexes();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
