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
    const busy = () => Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })), its = (p) => path.dirname(p) === folder && /^(?:\.case-.*)?01-low\.md$/i.test(path.basename(p));
    const during = async (turn, work) => { fs.rename = (from, to) => (its(from) && turn(path.basename(from), path.basename(to))) || rename(from, to); try { return await work(); } finally { fs.rename = rename; } };
    const chapter = async () => {
      const { chapters: all } = JSON.parse(await fs.readFile(list, 'utf8')), there = (await fs.readdir(folder)).filter((n) => /low/i.test(n));
      assert.equal(await fs.readFile(path.join(folder, all[0].file), 'utf8').catch(() => String(there)), 'High water.\n');
      if (!apart) assert.deepEqual([all.length, there], [1, [all[0].file]]); // elsewhere your own file stays beside that of the draft
      return all[0].file;
    };
    // Another program holds the file for good: it keeps its name, and you are told.
    await during(busy, () => save('Low!')).catch((err) => assert.match(err.message, /locked by another program/));
    const kept = await chapter();
    if (!apart) assert.equal(kept, own);
    // It lets go of it a moment later: then the file gets its name, and no other one on the way.
    const seen = [];
    await during((from, to) => (seen.push(to), seen.length < 5 && busy()), () => save('Low!'));
    await chapter();
    if (!apart) assert.deepEqual(seen, Array(5).fill('01-low.md'));
    // On a disk where other capitals are no other name, it goes by way of a hidden one, and comes back when that fails.
    if (!apart) {
      await rename(path.join(folder, '01-low.md'), path.join(folder, own));
      await fs.writeFile(list, (await fs.readFile(list, 'utf8')).replace('01-low.md', own));
      const nothing = (from, to) => (from === own && to === '01-low.md' ? Promise.resolve() : null);
      await assert.rejects(during((from, to) => nothing(from, to) || (from.startsWith('.case-') && to !== own && busy()), () => save('Low')), /locked by another program/);
      assert.equal(await chapter(), own);
      await during(nothing, () => save('Low'));
      assert.equal(await chapter(), '01-low.md');
    }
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
