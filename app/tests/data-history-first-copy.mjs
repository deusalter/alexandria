#!/usr/bin/env node
// The copy of a day is made also when you write from the moment the app has opened. The clock here is moved by hand.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, listHistoryDays, recordHistoryActivity, startHistoryScheduler, stopHistoryScheduler } from '../server/history/engine.mjs';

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

const realWait = setTimeout;
const settled = () => new Promise((done) => realWait(done, 15)); // what it reads from the disk meanwhile
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-first-copy-'));
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2026-12-21T17:00:00Z') });

/** An archive that has just been opened. `pass(seconds, each)` lets time go by; `each` is asked every five seconds. */
async function opened(name, isBusy = null) {
  const dir = path.join(tmpRoot, name);
  await ensureArchiveLayout(dir);
  await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Harbour.md'), 'The harbour, as I left it.\n');
  startHistoryScheduler(dir, { isBusy });
  return {
    dir,
    writes: () => recordHistoryActivity(dir),
    /** How many copies there are; for as many as are expected it waits a little, for they are written meanwhile. */
    copies: async (expected = 0) => {
      let n = 0;
      for (let i = 0; i < 200; i++) {
        n = (await listHistoryDays(dir)).days.length;
        if (n >= expected) break;
        await settled();
      }
      return n;
    },
    pass: async (seconds, each = null) => {
      for (let s = 0; s < seconds; s += 5) {
        each?.();
        mock.timers.tick(5_000);
        await settled();
      }
    },
  };
}

try {
  await check('you write from the first minute on: it is made as soon as you pause, and once', async () => {
    const a = await opened('writing');
    await a.pass(100, a.writes);
    assert.equal(await a.copies(), 0, 'not in the middle of a word');
    await a.pass(30);
    assert.equal(await a.copies(1), 1, 'half a minute later');
    await a.pass(60, a.writes);
    await a.pass(30);
    assert.equal(await a.copies(1), 1);
    stopHistoryScheduler(a.dir);
  });

  await check('you write without a pause: it does not wait longer than some minutes', async () => {
    const a = await opened('no-pause');
    await a.pass(240, a.writes);
    assert.equal(await a.copies(), 0, 'it waits first');
    await a.pass(240, a.writes);
    assert.equal(await a.copies(1), 1, 'eight minutes after the start');
    stopHistoryScheduler(a.dir);
  });

  await check('a large archive is still being read when it is wanted: it is made when that is done', async () => {
    let busy = true;
    const a = await opened('busy', () => busy);
    await a.pass(120);
    assert.equal(await a.copies(), 0);
    busy = false;
    await a.pass(30);
    assert.equal(await a.copies(1), 1);
    stopHistoryScheduler(a.dir);
  });

  await check('nothing is made any more once the archive is closed', async () => {
    const a = await opened('closed');
    await a.pass(80, a.writes);
    stopHistoryScheduler(a.dir);
    await a.pass(60);
    assert.equal(await a.copies(), 0);
  });

  await check('auto snapshot stops cleanly when shouldStop triggers and succeeds gently across many notes', async () => {
    const dir = path.join(tmpRoot, 'gentle');
    await ensureArchiveLayout(dir);
    await Promise.all(Array.from({ length: 24 }, (_, i) => atomicWriteFile(path.join(dir, 'memory', 'notes', `Note-${i + 1}.md`), `Body ${i + 1}\n`)));
    const cancelled = await captureArchiveSnapshot(dir, { auto: true, day: '2026-12-21', machineTag: 'm-1', shouldStop: () => true });
    assert.equal(cancelled, null, 'stopped snapshot returns null without writing manifest');
    assert.equal((await listHistoryDays(dir)).days.length, 0);
    const done = await captureArchiveSnapshot(dir, { auto: true, day: '2026-12-21', machineTag: 'm-1' });
    assert.equal(done.day, '2026-12-21');
    assert.equal((await listHistoryDays(dir)).days.length, 1);
  });
} finally {
  mock.timers.reset();
  await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
