#!/usr/bin/env node
// The app is stopped before each single step of bringing back a backup. When it starts again the archive is as it was, or
// as the backup has it, and never empty.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { createArchiveBackup } from '../server/export/backup.mjs';
import { startServer } from '../server/index.mjs';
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

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-stopped-restore-'));
const seed = path.join(tmp, 'seed');
const marker = (dir) => path.join(dir, '.trash', '.restore-in-progress.json');
const put = (dir, rel, text) => fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true }).then(() => fs.writeFile(path.join(dir, rel), text));
const PAGES = { 'memory/notes/Quay.md': 'The quay.\n', 'memory/yours/2026-12-01-day.md': '---\nid: h-2026-12-01\ndate: 2026-12-01\ntitle: Day\n---\n\nA day.\n', 'state.json': '{"k":1}\n' };
const pagesIn = async (dir) => Object.fromEntries(await Promise.all([...Object.keys(PAGES), 'memory/notes/Later.md'].map(async (rel) => [rel, await fs.readFile(path.join(dir, rel), 'utf8').catch(() => null)])));
const started = async (dir) => { const srv = await startServer({ archiveDir: dir, port: 0 }); await srv.close(); };

try {
  await ensureArchiveLayout(seed);
  for (const [rel, text] of Object.entries(PAGES)) await put(seed, rel, text);
  const { path: zip } = await createArchiveBackup(seed, { destDir: path.join(tmp, 'backups') });
  const backedUp = await pagesIn(seed);
  await put(seed, 'memory/notes/Quay.md', 'The quay, since.\n');
  await put(seed, 'memory/notes/Later.md', 'Written later.\n');
  const before = await pagesIn(seed);
  const call = { module: 'server/export/backup.mjs', fn: 'restoreArchiveBackup', args: [zip] };

  await check('wherever it stops, the next start has all of the archive', async () => {
    const ends = new Set();
    await everyStep({ seed, call, look: async (dir) => {
      await started(dir);
      const now = await pagesIn(dir);
      assert.deepEqual(now, now['memory/notes/Later.md'] === null ? backedUp : before);
      ends.add(now['memory/notes/Later.md'] === null);
      assert.equal(await fs.stat(marker(dir)).catch(() => null), null, 'it is ended');
    } });
    assert.equal(ends.size, 2);
  });

  await check('a restore that another computer, or a process that is still there, has begun is left to them', async () => {
    for (const [i, by] of [{ computer: 'another00000', process: 999999999 }, { computer: crypto.createHash('sha256').update(os.hostname()).digest('hex').slice(0, 12), process: process.pid, at: new Date().toISOString() }, undefined].entries()) {
      const dir = path.join(tmp, `theirs-${i}`);
      await fs.cp(seed, dir, { recursive: true });
      const text = JSON.stringify({ version: 1, phase: 'applying', preservedName: null, stagingName: null, by });
      await put(dir, '.trash/.restore-in-progress.json', text);
      await started(dir);
      assert.equal(await fs.readFile(marker(dir), 'utf8'), text);
      assert.deepEqual(await pagesIn(dir), before);
    }
  });

  const me = { computer: crypto.createHash('sha256').update(os.hostname()).digest('hex').slice(0, 12), process: process.pid };
  const half = async (name, more) => {
    const dir = path.join(tmp, name);
    await fs.cp(seed, dir, { recursive: true });
    const preservedName = 'pre-restore-2026-12-01-00-00-00-000-00000000';
    await put(dir, `.trash/${preservedName}/state.json`, '{"k":0}\n');
    await put(dir, '.trash/.restore-in-progress.json', JSON.stringify({ version: 1, preservedName, stagingName: null, ...more }));
    return dir;
  };

  await check('a restore that came to its end is not taken back when its marker was left behind', async () => {
    const dir = await half('done', { phase: 'done', by: { ...me, process: 999999999, at: new Date().toISOString() } });
    await started(dir);
    assert.deepEqual(await pagesIn(dir), before);
    assert.equal(await fs.stat(marker(dir)).catch(() => null), null);
  });

  await check('a process from before the computer was started is gone, whoever has its number now', async () => {
    const dir = await half('number', { phase: 'recovering', by: { ...me, at: '2020-01-01T00:00:00.000Z' } });
    await started(dir);
    assert.equal(await fs.readFile(path.join(dir, 'state.json'), 'utf8'), '{"k":0}\n');
    assert.equal(await fs.stat(marker(dir)).catch(() => null), null);
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
