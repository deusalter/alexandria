#!/usr/bin/env node
// Auto-settlement of Studio `asked/a-*.json` records when two computers sync via OneDrive/Syncthing:
// two distinct questions colliding on `a-0001.json` both stay (second gets a deterministic `a-...` id),
// while two copies of the same question keep the further-along state with seen flags from either.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeAllArchiveIndexes, ensureArchiveLayout } from '../server/archive.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { listAsked } from '../server/team/asked.mjs';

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

const MS_ID = 'ms-salt';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ax-asked-twice-'));

async function setupNovel(dir) {
  await ensureArchiveLayout(dir);
  const msDir = path.join(dir, 'manuscripts', MS_ID);
  await fs.mkdir(path.join(msDir, 'asked'), { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id: MS_ID,
    title: 'The Salt Assize',
    kind: 'novel',
    chapters: [{ id: `${MS_ID}/01`, n: 1, title: 'The Tally', file: '01-the-tally.md' }],
  });
  await atomicWriteFile(path.join(msDir, '01-the-tally.md'), 'Ines counted the baskets.\n', 'utf8');
  return path.join(msDir, 'asked');
}

try {
  await check('two different asked records colliding on a-0001.json both stay with zero conflicts', async () => {
    const dir = path.join(root, 'distinct');
    const askedDir = await setupNovel(dir);
    await atomicWriteJson(path.join(askedDir, 'a-0001.json'), {
      id: 'a-0001',
      agent: 'claude',
      ask: 'Tighten the ending of Chapter 1.',
      started: '2026-12-28T20:00:00.000Z',
      at: '2026-12-28T20:01:00.000Z',
      state: 'done',
      about: { n: 1 },
      changes: [{ id: 'c1', n: 1, words: 'baskets', instead: 'crates', state: 'made' }],
      pages: [],
      gone: [],
    });
    await atomicWriteJson(path.join(askedDir, 'a-0001-MacBook-Pro.json'), {
      id: 'a-0001',
      agent: 'claude',
      ask: 'Check pacing in Chapter 1.',
      started: '2026-12-28T20:05:00.000Z',
      at: '2026-12-28T20:06:00.000Z',
      state: 'done',
      about: { n: 1 },
      changes: [],
      pages: [],
      gone: [],
    });

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(conflicts.length, 0, 'no raw JSON conflict surfaced to the user');

    const files = (await fs.readdir(askedDir)).sort();
    assert.equal(files.length, 2, `both records kept: ${files.join(', ')}`);
    assert.ok(files.every((f) => /^a-\d{4,}\.json$/.test(f)), 'both filenames match asked ID pattern');

    const listed = await listAsked(dir, MS_ID);
    assert.deepEqual(listed.map((r) => r.ask).sort(), ['Check pacing in Chapter 1.', 'Tighten the ending of Chapter 1.']);
  });

  await check('two copies of the same asked record keep the further-along state and seen flags', async () => {
    const dir = path.join(root, 'same');
    const askedDir = await setupNovel(dir);
    await atomicWriteJson(path.join(askedDir, 'a-0001.json'), {
      id: 'a-0001',
      agent: 'claude',
      ask: 'Tighten the ending of Chapter 1.',
      started: '2026-12-28T20:00:00.000Z',
      at: '2026-12-28T20:00:30.000Z',
      state: 'running',
      seen: true,
      about: { n: 1 },
      changes: [],
      pages: [],
      gone: [],
    });
    await atomicWriteJson(path.join(askedDir, 'a-0001-MacBook-Pro.json'), {
      id: 'a-0001',
      agent: 'claude',
      ask: 'Tighten the ending of Chapter 1.',
      started: '2026-12-28T20:00:00.000Z',
      at: '2026-12-28T20:01:30.000Z',
      state: 'done',
      about: { n: 1 },
      changes: [{ id: 'c1', n: 1, words: 'baskets', instead: 'crates', state: 'made' }],
      pages: [],
      gone: [],
    });

    const { conflicts } = await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false, force: true });
    assert.equal(conflicts.length, 0);
    const files = await fs.readdir(askedDir);
    assert.deepEqual(files, ['a-0001.json']);
    const merged = JSON.parse(await fs.readFile(path.join(askedDir, 'a-0001.json'), 'utf8'));
    assert.equal(merged.state, 'done');
    assert.equal(merged.changes.length, 1);
    assert.equal(merged.seen, true);
  });
} finally {
  closeAllNoteIndexes();
  closeAllArchiveIndexes();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
