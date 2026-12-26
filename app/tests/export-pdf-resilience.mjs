#!/usr/bin/env node
// Provokes and verifies Print PDF resilience: parallel saves side by side, stdout pipe flood,
// a browser that never answers (Electron worker + grandchild & real Playwright Chromium),
// a browser that dies half way, dropped/cancelled HTTP requests, and immediate retry after failure.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { choosePlaywrightLaunchCandidates, exportManuscriptPdf, raceWithDeadline } from '../server/export/pdf.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL ${name} — ${msg}`);
  }
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function waitForFileText(filePath, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const txt = await fs.readFile(filePath, 'utf8');
      if (txt.trim()) return txt.trim();
    } catch {
      // Wait for file to appear
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

async function waitForPidDead(pid, timeoutMs = 15_000) {
  assert.ok(Number.isInteger(pid) && pid > 0, `Expected a real OS PID, got ${pid}`);
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!isPidAlive(pid)) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.fail(`Process ${pid} stayed alive after termination`);
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-pdf-resilience-'));
const archiveDir = path.join(tmpRoot, 'archive');
const workersDir = path.join(tmpRoot, 'workers');
await fs.mkdir(workersDir, { recursive: true });
await ensureArchiveLayout(archiveDir);

const { manuscript: ms } = await createManuscript(archiveDir, {
  title: 'Harbour Soundings',
  kind: 'novel',
  byline: 'A. Writer',
});
const para = 'The tide ran clear past the stone breakwater while the bell buoy marked the outer shoal. '.repeat(8);
await saveManuscriptChapter(archiveDir, ms.id, 1, {
  title: 'First Light',
  text: [para, para, para, para].join('\n\n'),
});
await saveManuscriptChapter(archiveDir, ms.id, 2, {
  title: 'Slack Water',
  text: [para, para, para].join('\n\n'),
});

// Helper worker scripts run with process.execPath (real OS processes, cross-platform)
const hangWorkerPath = path.join(workersDir, 'hang-worker.cjs');
await fs.writeFile(
  hangWorkerPath,
  `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const pidFile = process.env.ALEX_TEST_PID_FILE;
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000);'], { stdio: 'ignore' });
if (pidFile) {
  fs.writeFileSync(pidFile, JSON.stringify({ workerPid: process.pid, grandchildPid: child.pid }), 'utf8');
}
setInterval(() => {}, 10000);
`,
  'utf8'
);

const crashWorkerPath = path.join(workersDir, 'crash-worker.cjs');
await fs.writeFile(
  crashWorkerPath,
  `
const fs = require('node:fs');
const pdfPath = process.argv[3];
if (pdfPath) fs.writeFileSync(pdfPath, 'PARTIAL');
console.error('Simulated browser crash mid-print');
process.exit(1);
`,
  'utf8'
);

const corruptWorkerPath = path.join(workersDir, 'corrupt-worker.cjs');
await fs.writeFile(
  corruptWorkerPath,
  `
const fs = require('node:fs');
const pdfPath = process.argv[3];
if (pdfPath) fs.writeFileSync(pdfPath, 'NOT-A-PDF');
process.exit(0);
`,
  'utf8'
);

const chattyWorkerPath = path.join(workersDir, 'chatty-worker.cjs');
await fs.writeFile(
  chattyWorkerPath,
  `
const fs = require('node:fs');
const pdfPath = process.argv[3];
const statsPath = process.argv[4];
const profileDir = process.argv[5];
// Write 256 KiB to stdout (larger than OS pipe buffers) to prove stdout cannot deadlock the worker.
const chunk = 'x'.repeat(8192) + '\\n';
for (let i = 0; i < 32; i++) process.stdout.write(chunk);
if (!profileDir) {
  console.error('Missing isolated profileDir argument');
  process.exit(2);
}
fs.writeFileSync(pdfPath, '%PDF-1.4\\n%EOF\\n');
if (statsPath) fs.writeFileSync(statsPath, JSON.stringify({ totalPages: 2, chapterStarts: [], overflowSheets: 0, placedWords: 100 }));
process.exit(0);
`,
  'utf8'
);

try {
  await check('Work that fails after its time is up does not fail the whole process', async () => {
    const unheard = [], hear = (reason) => unheard.push(reason);
    process.on('unhandledRejection', hear);
    try {
      let fail;
      const late = new Promise((_, reject) => { fail = reject; });
      await assert.rejects(raceWithDeadline(late, { deadline: Date.now() - 1 }), { code: 'PDF_TIMEOUT' });
      fail(new Error('the browser never came'));
      await new Promise((done) => setTimeout(done, 20));
      assert.deepEqual(unheard, []);
    } finally {
      process.off('unhandledRejection', hear);
    }
  });

  await check('Playwright prefers bundled Chromium over slow system browsers and disables /dev/shm', () => {
    const candidates = choosePlaywrightLaunchCandidates();
    assert.equal(candidates[0].channel, undefined, 'bundled Chromium should be tried first');
    assert.equal(candidates[1].channel, 'msedge', 'falls back to Edge next');
    assert.equal(candidates[2].channel, 'chrome', 'falls back to Chrome last');
    assert.ok(candidates.every((c) => c.args.includes('--disable-dev-shm-usage')), 'every candidate disables /dev/shm');
  });

  await check('Worker writing > 256 KiB to stdout succeeds without pipe deadlock and receives an isolated profileDir', async () => {
    const res = await exportManuscriptPdf(archiveDir, ms.id, {
      engine: 'electron',
      electronBin: process.execPath,
      electronWorker: chattyWorkerPath,
      timeoutMs: 15_000,
    });
    assert.equal(res.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.equal(res.pageCount, 2);
  });

  await check('Electron worker that never answers times out with plain-English 504, kills its process tree, and allows retry', async () => {
    const pidFile = path.join(tmpRoot, 'hang-electron.pids.json');
    process.env.ALEX_TEST_PID_FILE = pidFile;
    let err = null;
    const t0 = Date.now();
    try {
      await exportManuscriptPdf(archiveDir, ms.id, {
        engine: 'electron',
        electronBin: process.execPath,
        electronWorker: hangWorkerPath,
        timeoutMs: 600,
      });
    } catch (e) {
      err = e;
    } finally {
      delete process.env.ALEX_TEST_PID_FILE;
    }
    const elapsed = Date.now() - t0;
    assert.ok(err, 'Expected hung worker to fail');
    assert.equal(err.code, 'PDF_TIMEOUT');
    assert.equal(err.statusCode, 504);
    assert.match(err.message, /took too long.*Press Save to try again/i);
    assert.ok(elapsed < 15_000, `Expected prompt timeout, took ${elapsed}ms`);

    const { workerPid, grandchildPid } = JSON.parse(await waitForFileText(pidFile, 15_000));
    await waitForPidDead(workerPid);
    await waitForPidDead(grandchildPid);

    // Pressing Save again works right away
    const retry = await exportManuscriptPdf(archiveDir, ms.id, { includeHalfTitle: false, rectoChapters: false });
    assert.equal(retry.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(retry.pageCount >= 2);
  });

  await check('Electron worker that dies half way (crash or invalid output) returns plain-English 502 and allows retry', async () => {
    for (const workerPath of [crashWorkerPath, corruptWorkerPath]) {
      let err = null;
      try {
        await exportManuscriptPdf(archiveDir, ms.id, {
          engine: 'electron',
          electronBin: process.execPath,
          electronWorker: workerPath,
          timeoutMs: 15_000,
        });
      } catch (e) {
        err = e;
      }
      assert.ok(err, `Expected failure for ${path.basename(workerPath)}`);
      assert.equal(err.code, 'PDF_BROWSER_CRASHED');
      assert.equal(err.statusCode, 502);
      assert.match(err.message, /stopped before finishing your PDF.*Press Save to try again/i);
    }

    const retry = await exportManuscriptPdf(archiveDir, ms.id, { includeHalfTitle: false, rectoChapters: false });
    assert.equal(retry.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  });

  await check('Real Playwright Chromium that freezes during print times out cleanly, kills Chromium, and allows retry', async () => {
    let browserPid = 0;
    let err = null;
    const t0 = Date.now();
    try {
      await exportManuscriptPdf(archiveDir, ms.id, {
        engine: 'playwright',
        includeHalfTitle: false,
        rectoChapters: false,
        timeoutMs: 12_000,
        onBeforePdf: async ({ page, pid }) => {
          browserPid = pid;
          assert.ok(browserPid > 0, 'Expected real Chromium PID');
          // Freeze the real Chromium renderer right before page.pdf() so Page.printToPDF never answers.
          await page.evaluate(() => {
            setTimeout(() => {
              // eslint-disable-next-line no-constant-condition
              while (true) {}
            }, 0);
          });
          await new Promise((r) => setTimeout(r, 40));
        },
      });
    } catch (e) {
      err = e;
    }
    const elapsed = Date.now() - t0;
    assert.ok(err, 'Expected frozen Playwright browser to time out');
    assert.equal(err.code, 'PDF_TIMEOUT', `Expected PDF_TIMEOUT, got ${err.code} (${err.cause?.message || err.message})`);
    assert.equal(err.statusCode, 504);
    assert.match(err.message, /took too long.*Press Save to try again/i);
    assert.ok(elapsed < 45_000, `Expected frozen browser timeout without hanging, took ${elapsed}ms`);
    assert.ok(browserPid > 0, 'Expected real Chromium PID');
    await waitForPidDead(browserPid);

    const retry = await exportManuscriptPdf(archiveDir, ms.id, {
      engine: 'playwright',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    assert.equal(retry.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(retry.pageCount >= 2);
  });

  await check('Real Playwright Chromium killed half way rejects immediately with plain-English 502 and allows retry', async () => {
    let browserPid = 0;
    let err = null;
    let tKill = 0;
    try {
      await exportManuscriptPdf(archiveDir, ms.id, {
        engine: 'playwright',
        includeHalfTitle: false,
        rectoChapters: false,
        timeoutMs: 30000,
        onBeforePdf: ({ pid }) => {
          browserPid = pid;
          assert.ok(browserPid > 0, 'Expected real Chromium PID');
          tKill = Date.now();
          process.kill(browserPid, 'SIGKILL');
        },
      });
    } catch (e) {
      err = e;
    }
    const elapsed = tKill ? Date.now() - tKill : Infinity;
    assert.ok(err, 'Expected killed Chromium to reject');
    assert.equal(err.code, 'PDF_BROWSER_CRASHED');
    assert.equal(err.statusCode, 502);
    assert.match(err.message, /stopped before finishing your PDF.*Press Save to try again/i);
    assert.ok(elapsed < 20_000, `Killed browser should fail before the 30s timeout, took ${elapsed}ms`);
    await waitForPidDead(browserPid);

    const retry = await exportManuscriptPdf(archiveDir, ms.id, {
      engine: 'playwright',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    assert.equal(retry.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
  });

  await check('Six parallel PDF saves side by side over HTTP all succeed cleanly', async () => {
    const srv = await startServer({ archiveDir, port: 0 });
    const baseUrl = `http://${srv.host}:${srv.port}`;
    const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
    try {
      const saves = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              format: 'pdf',
              trimSize: i % 2 === 0 ? '6x9' : '5x8',
              includeHalfTitle: false,
              rectoChapters: false,
              // Verify HTTP callers cannot inject internal process controls
              electronBin: hangWorkerPath,
              timeoutMs: 1,
            }),
          }).then(async (r) => ({
            status: r.status,
            pages: Number(r.headers.get('x-export-page-count')),
            buf: Buffer.from(await r.arrayBuffer()),
          }))
        )
      );
      for (const s of saves) {
        assert.equal(s.status, 200);
        assert.equal(s.buf.subarray(0, 5).toString('latin1'), '%PDF-');
        assert.ok(s.pages >= 2);
      }
    } finally {
      await srv.close();
    }
  });

  await check('Dropped HTTP save cancels the print browser immediately, leaves no process behind, and HTTP timeout/crash return 504/502 JSON', async () => {
    const srv = await startServer({ archiveDir, port: 0 });
    const baseUrl = `http://${srv.host}:${srv.port}`;
    const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
    const prevEngine = process.env.ALEXANDRIA_PDF_ENGINE;
    const prevBin = process.env.ALEXANDRIA_ELECTRON_PATH;
    const prevWorker = process.env.ALEXANDRIA_PDF_WORKER;
    const prevTimeout = process.env.ALEXANDRIA_PDF_TIMEOUT_MS;
    const prevPidFile = process.env.ALEX_TEST_PID_FILE;

    try {
      // 1. Dropped / Stop-cancelled request kills worker + grandchild immediately
      const abortPidFile = path.join(tmpRoot, 'abort-http.pids.json');
      process.env.ALEXANDRIA_PDF_ENGINE = 'electron';
      process.env.ALEXANDRIA_ELECTRON_PATH = process.execPath;
      process.env.ALEXANDRIA_PDF_WORKER = hangWorkerPath;
      process.env.ALEXANDRIA_PDF_TIMEOUT_MS = '20000';
      process.env.ALEX_TEST_PID_FILE = abortPidFile;

      const ac = new AbortController();
      const pending = fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ format: 'pdf' }),
        signal: ac.signal,
      }).catch((e) => e);

      const { workerPid, grandchildPid } = JSON.parse(await waitForFileText(abortPidFile, 15_000));
      ac.abort();
      await pending;
      await waitForPidDead(workerPid);
      await waitForPidDead(grandchildPid);

      // 2. Timeout over HTTP returns 504 with plain-English error JSON
      const timeoutPidFile = path.join(tmpRoot, 'timeout-http.pids.json');
      process.env.ALEXANDRIA_PDF_TIMEOUT_MS = '3000';
      process.env.ALEX_TEST_PID_FILE = timeoutPidFile;
      const tRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ format: 'pdf' }),
      });
      assert.equal(tRes.status, 504);
      const tBody = await tRes.json();
      assert.match(tBody.error, /took too long.*Press Save to try again/i);
      const tPids = JSON.parse(await waitForFileText(timeoutPidFile, 15_000));
      await waitForPidDead(tPids.workerPid);
      await waitForPidDead(tPids.grandchildPid);

      // 3. Crash over HTTP returns 502 with plain-English error JSON
      process.env.ALEXANDRIA_PDF_WORKER = crashWorkerPath;
      process.env.ALEXANDRIA_PDF_TIMEOUT_MS = '15000';
      const cRes = await fetch(`${baseUrl}/api/export/manuscript/${ms.id}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ format: 'pdf' }),
      });
      assert.equal(cRes.status, 502);
      const cBody = await cRes.json();
      assert.match(cBody.error, /stopped before finishing your PDF.*Press Save to try again/i);
    } finally {
      if (prevEngine === undefined) delete process.env.ALEXANDRIA_PDF_ENGINE;
      else process.env.ALEXANDRIA_PDF_ENGINE = prevEngine;
      if (prevBin === undefined) delete process.env.ALEXANDRIA_ELECTRON_PATH;
      else process.env.ALEXANDRIA_ELECTRON_PATH = prevBin;
      if (prevWorker === undefined) delete process.env.ALEXANDRIA_PDF_WORKER;
      else process.env.ALEXANDRIA_PDF_WORKER = prevWorker;
      if (prevTimeout === undefined) delete process.env.ALEXANDRIA_PDF_TIMEOUT_MS;
      else process.env.ALEXANDRIA_PDF_TIMEOUT_MS = prevTimeout;
      if (prevPidFile === undefined) delete process.env.ALEX_TEST_PID_FILE;
      else process.env.ALEX_TEST_PID_FILE = prevPidFile;
      await srv.close();
    }
  });
} finally {
  await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
