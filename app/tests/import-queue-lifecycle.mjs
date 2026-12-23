#!/usr/bin/env node
// Tests for import queue server lifecycle:
// 1. Waiting items persisted in .alexandria/import-queue.json resume automatically on startServer()
//    without calling any import HTTP route.
// 2. server.close() automatically closes the archive's ImportQueue cleanly.
// 3. A corrupt import-queue.json backs up into .trash/ and preserves existing staged files even
//    after a new item is enqueued and the server restarts again.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { getImportQueue } from '../server/import/queue.mjs';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n`, err?.stack || err);
  }
}

async function waitFor(fn, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('Timed out waiting for condition');
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-queue-life-'));

  try {
    await check('persisted waiting items resume automatically on server boot without calling any import route, and server.close() closes the queue', async () => {
      const archiveDir = path.join(tmpRoot, 'boot-resume');
      const stageDir = path.join(archiveDir, '.alexandria', 'import-staging');
      await fs.mkdir(stageDir, { recursive: true });
      const stagedFile = path.join(stageDir, 'imp-boot-1.md');
      await fs.writeFile(
        stagedFile,
        '---\ntitle: Boot Resumed Book\nauthor: Ada Sterling\n---\n\n# Chapter 1\n\nResumed automatically on startup.\n',
        'utf8'
      );
      await fs.writeFile(
        path.join(archiveDir, '.alexandria', 'import-queue.json'),
        JSON.stringify({
          version: 1,
          items: [
            {
              id: 'imp-boot-1',
              filename: 'boot-resumed.md',
              state: 'waiting',
              stagedPath: '.alexandria/import-staging/imp-boot-1.md',
              sourcePath: null,
              sourceDir: null,
              collections: [],
              mode: 'normal',
              replaceWorkId: null,
            },
          ],
        }, null, 2),
        'utf8'
      );

      // Start server and DO NOT call any /api/import route — check books/ directly on disk!
      const srv = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
      try {
        const foundBook = await waitFor(async () => {
          const booksDir = path.join(archiveDir, 'books');
          const entries = await fs.readdir(booksDir).catch(() => []);
          for (const d of entries) {
            const meta = await fs.readFile(path.join(booksDir, d, 'meta.json'), 'utf8').catch(() => '');
            if (meta.includes('Boot Resumed Book')) return d;
          }
          return null;
        });
        assert.ok(foundBook, 'Expected waiting item to finish importing automatically after server boot');

        // Grab live queue instance BEFORE server.close(), then verify server.close() marks it closed!
        const liveQ = getImportQueue(archiveDir);
        assert.equal(liveQ.closed, false);
        await srv.close();
        assert.equal(liveQ.closed, true, 'server.close() must automatically close the archive import queue');
      } catch (err) {
        await srv.close().catch(() => {});
        throw err;
      }
    });

    await check('corrupt import-queue.json is backed up to .trash/ and its staged uploads survive a later enqueue and restart', async () => {
      const archiveDir = path.join(tmpRoot, 'corrupt-preserve');
      const alexDir = path.join(archiveDir, '.alexandria');
      const stageDir = path.join(alexDir, 'import-staging');
      await fs.mkdir(stageDir, { recursive: true });
      const priorStaged = path.join(stageDir, 'imp-prior-staged.md');
      await fs.writeFile(priorStaged, '# Preserved Upload\n\nDo not lose this staged file.\n', 'utf8');
      await fs.writeFile(path.join(alexDir, 'import-queue.json'), '{not valid json', 'utf8');

      // Boot 1: load corrupt queue -> backs up corrupt file, preserves priorStaged, then enqueue a new file
      const srv1 = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
      try {
        const headers = { 'X-Alexandria-Token': srv1.token, 'Content-Type': 'application/octet-stream', 'x-filename': 'fresh.md' };
        const res = await fetch(`http://127.0.0.1:${srv1.port}/api/import/queue`, {
          method: 'POST',
          headers,
          body: Buffer.from('# Fresh Book\n\nAdded after corrupt queue.\n', 'utf8'),
        });
        assert.equal(res.status, 202);
        await waitFor(async () => {
          const r = await fetch(`http://127.0.0.1:${srv1.port}/api/import`, { headers: { 'X-Alexandria-Token': srv1.token } });
          const j = await r.json();
          return j.items.some((x) => x.filename === 'fresh.md' && x.state === 'done');
        });
        const trashFiles = await fs.readdir(path.join(archiveDir, '.trash')).catch(() => []);
        assert.ok(
          trashFiles.some((f) => f.startsWith('import-queue.corrupt-')),
          `Expected corrupt queue backup in .trash/, got ${JSON.stringify(trashFiles)}`
        );
        assert.equal(await fs.stat(priorStaged).then(() => true, () => false), true, 'Prior staged file must survive boot 1');
      } finally {
        await srv1.close();
      }

      // Boot 2: import-queue.json is now valid JSON from the new enqueue; priorStaged must STILL NOT be swept!
      const srv2 = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
      try {
        await fetch(`http://127.0.0.1:${srv2.port}/api/import`, { headers: { 'X-Alexandria-Token': srv2.token } });
        assert.equal(
          await fs.stat(priorStaged).then(() => true, () => false),
          true,
          'Staged upload from corrupt queue must NOT be swept after a later enqueue and restart'
        );
      } finally {
        await srv2.close();
      }
    });
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`import-queue-lifecycle: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
