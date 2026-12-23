// The earlier days of a chapter under every name it had: also when it is no longer in the manuscript, and when you put its
// file there yourself. What its history lists is what is forgotten.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, listPageHistory } from '../server/history/engine.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { createManuscript } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('PASS: ' + name);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name}\n  ${err.stack}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-names-'));
async function archive(name) {
  const dir = path.join(root, name);
  await ensureArchiveLayout(dir);
  const { manuscript } = await createManuscript(dir, { title: 'The Salt Road' });
  const id = manuscript.id, at = path.join(dir, 'manuscripts', id);
  const a = {
    dir,
    at,
    rel: (file) => `manuscripts/${id}/${file}`,
    files: async () => (await fs.readdir(at)).filter((f) => f.endsWith('.md')).sort(),
    /** Saves as the Studio does: order: [[n, title]], texts: { n: words }. */
    async save(order, texts = {}) {
      const { texts: seen } = await getDraft(dir, id);
      return saveDraft(dir, id, {
        base: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.rev])),
        order: order.map(([n, title]) => ({ n, title })),
        texts: Object.fromEntries(Object.entries(texts).map(([n, t]) => ['0' + n, t])),
      });
    },
    day: (n) => captureArchiveSnapshot(dir, { auto: true, day: `2026-12-0${n}`, now: Date.parse(`2026-12-0${n}T10:00:00Z`), machineTag: 'm-one' }),
    forget: (file) => forgetHistoryPaths(dir, { relPath: a.rel(file) }),
    listed: async (file) => (await listPageHistory(dir, { relPath: a.rel(file) })).versions.filter((v) => v.source === 'snapshot').map((v) => v.day).sort(),
    // Every text that the days still hold.
    async held() {
      const out = [];
      for (const f of await fs.readdir(path.join(dir, 'history', 'objects'), { recursive: true, withFileTypes: true })) {
        if (f.isFile() && f.name.endsWith('.md')) out.push(await fs.readFile(path.join(f.parentPath, f.name), 'utf8'));
      }
      return out.sort();
    },
  };
  return a;
}
const DAYS = [1, 2, 3, 4].map((n) => `2026-12-0${n}`);

try {
  await check('a chapter that had three names and was removed: all its days are listed, and all are forgotten', async () => {
    for (const by of ['02-the-toll-house.md', '02-toll.md']) {
      const a = await archive('removed-' + by.slice(3, -3));
      await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
      await a.day(1);
      await a.save([[1, 'Quay'], [2, 'Toll House']], { 2: 'Second wording.\n' });
      await a.day(2);
      await a.save([[1, 'Quay'], [2, 'The Toll House']], { 2: 'Third wording.\n' });
      await a.day(3);
      await a.save([[1, 'Quay']]);
      await a.day(4);
      assert.deepEqual(await a.files(), ['01-quay.md']);
      assert.deepEqual(await a.listed(by), DAYS.slice(0, 3));
      const res = await a.forget(by);
      assert.deepEqual([res.removedEntries, await a.held(), await a.listed(by)], [3, ['The quay.\n'], []]);
      assert.deepEqual(await a.listed('01-quay.md'), DAYS);
    }
  });

  await check('a file you added, renamed in the app before it was ever saved there: its day under the first name is its own', async () => {
    const a = await archive('by-hand');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'The Weighbridge']]);
    await a.day(2);
    assert.deepEqual(await a.files(), ['01-quay.md', '02-the-weighbridge.md']);
    assert.deepEqual(await a.listed('02-the-weighbridge.md'), DAYS.slice(0, 2));
    // The day view asks by the name of that day.
    assert.deepEqual(await a.listed('02-by-hand.md'), DAYS.slice(0, 2));
    await a.forget('02-the-weighbridge.md');
    assert.deepEqual(await a.held(), ['The quay.\n']);
  });

  await check('another file of yours that has such a name later is not taken for the chapter', async () => {
    const a = await archive('own');
    await a.save([[1, 'Quay']], { 1: 'The quay.\n' });
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Written by hand.\n');
    await a.day(1);
    await a.save([[1, 'Quay'], [2, 'The Weighbridge']]);
    await fs.writeFile(path.join(a.at, '02-by-hand.md'), 'Something else of mine.\n');
    await a.day(2);
    await fs.unlink(path.join(a.at, '02-by-hand.md'));
    await a.day(3);
    await a.forget('02-the-weighbridge.md');
    assert.deepEqual(await a.held(), ['Something else of mine.\n', 'The quay.\n']);
  });

  await check('a removed chapter whose number another has now: each has its own days, and only those are forgotten', async () => {
    const a = await archive('number');
    await a.save([[1, 'Quay'], [2, 'Toll']], { 1: 'The quay.\n', 2: 'First wording.\n' });
    await a.day(1);
    await a.save([[1, 'Quay']]);
    await a.day(2);
    const meta = JSON.parse(await fs.readFile(path.join(a.at, 'manuscript.json'), 'utf8'));
    meta.chapters.push(null, { ...meta.chapters[0], id: 'x/02', n: 2, title: 'Other', file: '02-other.md' });
    await fs.writeFile(path.join(a.at, '02-other.md'), 'Another chapter.\n');
    await fs.writeFile(path.join(a.at, 'manuscript.json'), JSON.stringify(meta));
    await a.day(3);
    assert.deepEqual([await a.listed('02-toll.md'), await a.listed('02-other.md')], [DAYS.slice(0, 1), DAYS.slice(2, 3)]);
    await a.forget('02-other.md');
    assert.deepEqual(await a.held(), ['First wording.\n', 'The quay.\n']);
    await a.forget('02-toll.md');
    assert.deepEqual(await a.held(), ['The quay.\n']);
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
