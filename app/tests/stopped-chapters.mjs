#!/usr/bin/env node
// The app is stopped before each single step of saving a draft and of going back to a version. Afterwards every chapter is
// there once, in one file, and sending the same once more ends as if nothing had happened.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { createNamedVersion, getDraft, noted, restoreVersion, saveDraft } from '../server/manuscripts/index.mjs';
import { createManuscript } from '../server/writes.mjs';
import { everyStep } from './helpers/every-step.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err)}`);
  }
}

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-stopped-chapters-'));
const seed = path.join(tmp, 'seed');
const files = async (dir, id) => (await fs.readdir(path.join(dir, 'manuscripts', id))).filter((f) => f.endsWith('.md')).sort();
const shown = (draft) => draft.manuscript.chapters.map((c) => [c.n, c.title, draft.texts[String(c.n).padStart(2, '0')].text]);
const baseOf = (draft) => Object.fromEntries(Object.entries(draft.texts).map(([nn, t]) => [nn, t.rev]));
const draftCall = (fn, ...args) => ({ module: 'server/manuscripts/index.mjs', fn, args });

try {
  await ensureArchiveLayout(seed);
  const { manuscript: { id } } = await createManuscript(seed, { title: 'The Salt Road' });
  await saveDraft(seed, id, { base: {}, order: [{ n: 1, title: 'Quay' }, { n: 2, title: 'Toll' }], texts: { '01': 'The quay.\n', '02': 'The toll.\n' } });
  const { version } = await createNamedVersion(seed, id, { name: 'Before' });
  const base = baseOf(await getDraft(seed, id));

  for (const [what, texts, now] of [['a new title', {}, 'The toll.\n'], ['a new title and new words', { '02': 'The toll, paid.\n' }, 'The toll, paid.\n']]) {
    await check(`a chapter with ${what} is in one file at every moment`, async () => {
      const body = { base, order: [{ n: 1, title: 'Quay' }, { n: 2, title: 'The Weighbridge' }], texts };
      await everyStep({ seed, call: draftCall('saveDraft', id, body), look: async (dir) => {
        assert.equal((await files(dir, id)).length, 2, String(await files(dir, id)));
        const [one, two, ...more] = shown(await getDraft(dir, id));
        assert.deepEqual([one, more], [[1, 'Quay', 'The quay.\n'], []]);
        assert.ok(['The toll.\n', now].includes(two[2]), two[2]);
        // The window did not hear that it was saved, and sends it again.
        await saveDraft(dir, id, body);
        const after = await getDraft(dir, id);
        assert.deepEqual(shown(after)[1], [2, 'The Weighbridge', now]);
        assert.deepEqual(await files(dir, id), ['01-quay.md', '02-the-weighbridge.md']);
        // Taken out later, in other words again, nothing of it comes back by itself.
        const { revs } = await saveDraft(dir, id, { base: baseOf(after), order: body.order, texts: { '02': 'Other words.\n' } });
        await saveDraft(dir, id, { base: revs, order: [{ n: 1, title: 'Quay' }], texts: {} });
        assert.deepEqual(shown(await getDraft(dir, id)), [[1, 'Quay', 'The quay.\n']]);
      } });
    });
  }

  await check('a chapter that goes on under its old title after such a stop is in one file too, also in a version', async () => {
    const order = [{ n: 1, title: 'Quay' }, { n: 2, title: 'Toll' }];
    await everyStep({ seed, call: draftCall('saveDraft', id, { base, order: [order[0], { n: 2, title: 'The Weighbridge' }], texts: {} }), look: async (dir) => {
      const back = `${dir}-back`;
      await fs.cp(dir, back, { recursive: true });
      const { revs } = await saveDraft(dir, id, { base: baseOf(await getDraft(dir, id)), order, texts: { '02': 'Written on.\n' } });
      assert.deepEqual(await files(dir, id), ['01-quay.md', '02-toll.md']);
      await saveDraft(dir, id, { base: revs, order: [order[0]], texts: {} });
      assert.deepEqual(shown(await getDraft(dir, id)), [[1, 'Quay', 'The quay.\n']]);
      for (const n of [2, undefined]) {
        await restoreVersion(back, id, version.id, n ? { n } : {});
        assert.deepEqual(await files(back, id), ['01-quay.md', '02-toll.md']);
      }
    } });
  });

  await check('words that are there already when they are sent again are no conflict, others are', async () => {
    const dir = path.join(tmp, 'again');
    await fs.cp(seed, dir, { recursive: true });
    const send = (text) => saveDraft(dir, id, { base, order: [{ n: 1, title: 'Quay' }, { n: 2, title: 'Toll' }], texts: { '01': text } });
    await send('The quay at night.\n');
    await send('The quay at night.\n');
    await assert.rejects(send('The quay by day.\n'), (err) => err.statusCode === 409);
  });

  await check('what another program writes in a chapter while a save is on its way is not written over', async () => {
    const dir = path.join(tmp, 'meanwhile');
    await fs.cp(seed, dir, { recursive: true });
    const file = path.join(dir, 'manuscripts', id, '01-quay.md');
    const body = { base, order: [{ n: 1, title: 'Quay' }, { n: 2, title: 'Toll' }], texts: { '01': 'Mine.\n' } };
    setAtomicFsHooks({ writeAll: async (fh, buf) => {
      if (buf.toString('utf8') === 'Mine.\n') await fs.writeFile(file, 'Theirs.\n');
      await fh.writeFile(buf);
    } });
    const err = await saveDraft(dir, id, body).then(() => null, (e) => e).finally(resetAtomicFsHooks);
    assert.equal(err?.statusCode, 409);
    assert.equal(err.payload.changed['01'].text, 'Theirs.\n');
    assert.equal(await fs.readFile(file, 'utf8'), 'Theirs.\n');
    await saveDraft(dir, id, { ...body, base: { ...base, '01': err.payload.changed['01'].rev } });
    assert.equal(await fs.readFile(file, 'utf8'), 'Mine.\n');
  });

  await check('going back to a version leaves each chapter in one file, and can be done again', async () => {
    const from = path.join(tmp, 'later');
    await fs.cp(seed, from, { recursive: true });
    await saveDraft(from, id, { base, order: [{ n: 1, title: 'Harbour' }, { n: 2, title: 'Toll' }], texts: { '01': 'The harbour.\n' } });
    await noted(); // the day it was written on is kept after the save, and the folder is copied next
    await everyStep({ seed: from, call: draftCall('restoreVersion', id, version.id, {}), look: async (dir) => {
      assert.equal((await files(dir, id)).length, 2, String(await files(dir, id)));
      const [one] = shown(await getDraft(dir, id));
      assert.ok(['The harbour.\n', 'The quay.\n'].includes(one[2]), one[2]);
      await restoreVersion(dir, id, version.id, {});
      assert.deepEqual(shown(await getDraft(dir, id)), [[1, 'Quay', 'The quay.\n'], [2, 'Toll', 'The toll.\n']]);
    } });
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
