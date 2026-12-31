#!/usr/bin/env node
// Your reading at 2-year scale: monthly session files are cached by (size, mtime, ctime)
// and invalidated on mutation or external edits; opening Your reading in Proof coalesces
// initial canvas renders so putImageData runs once on warm opens.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sessions, trimReading, removeReading, restoreReading } from '../server/reading/sessions.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

function makeRow(id, book, chapter, isoStart, seconds = 1800) {
  const startMs = Date.parse(isoStart);
  const end = new Date(startMs + seconds * 1000).toISOString();
  return {
    id, book, chapter, start: isoStart, end, kind: 'read',
    from: 0, to: 420, seconds, words: 420, pages: 2, printed: false,
    paceWords: 420, paceSeconds: seconds,
  };
}

// 1. Server cache hit & invalidation test (24 months, 480 rows)
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-sess-cache-'));
try {
  const dir = path.join(tmp, 'reading', 'sessions');
  await fs.mkdir(dir, { recursive: true });
  for (let m = 0; m < 24; m++) {
    const yr = 2025 + Math.floor(m / 12);
    const mo = String((m % 12) + 1).padStart(2, '0');
    const lines = [];
    for (let d = 1; d <= 20; d++) {
      const day = String(d).padStart(2, '0');
      lines.push(JSON.stringify(makeRow(`s-${yr}-${mo}-${day}`, 'w1', 't1', `${yr}-${mo}-${day}T20:00:00.000Z`)));
    }
    await fs.writeFile(path.join(dir, `${yr}-${mo}.jsonl`), lines.join('\n') + '\n', 'utf8');
  }

  await runner.check('sessions() caches unchanged monthly files and invalidates on edit, trim, remove, and restore', async () => {
    let readCalls = 0;
    const origReadFile = fs.readFile;
    fs.readFile = function (...args) {
      if (String(args[0]).endsWith('.jsonl')) readCalls++;
      return origReadFile.apply(this, args);
    };
    try {
      const first = await sessions(tmp);
      ok(first.length === 480, `expected 480 sessions, got ${first.length}`);
      ok(readCalls === 24, `cold read should read 24 files, read ${readCalls}`);

      readCalls = 0;
      const second = await sessions(tmp);
      ok(second.length === 480, 'cached read returns all 480 sessions');
      ok(readCalls === 0, `warm read should read 0 files from disk, read ${readCalls}`);

      // External append to one month re-reads only that single file.
      const extra = JSON.stringify(makeRow('s-2026-12-25', 'w1', 't1', '2026-12-25T20:00:00.000Z'));
      await fs.appendFile(path.join(dir, '2026-12.jsonl'), extra + '\n', 'utf8');
      readCalls = 0;
      const third = await sessions(tmp);
      ok(third.length === 481, `expected 481 sessions after external append, got ${third.length}`);
      ok(readCalls === 1, `only the modified month should be re-read, read ${readCalls}`);

      // trimReading invalidates its month cleanly.
      await trimReading(tmp, { id: 's-2026-12-25', seconds: 600 });
      const trimmed = (await sessions(tmp)).find(r => r.id === 's-2026-12-25');
      ok(trimmed && trimmed.seconds === 600, `trim did not update cached session: ${trimmed?.seconds}`);

      // removeReading and restoreReading invalidate cleanly.
      const { trash } = await removeReading(tmp, { id: 's-2026-12-25' });
      ok((await sessions(tmp)).length === 480, 'removeReading reflected immediately');
      await restoreReading(tmp, trash);
      ok((await sessions(tmp)).length === 481, 'restoreReading reflected immediately');
    } finally {
      fs.readFile = origReadFile;
    }
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}

// 2. UI check: Proof coalesces initial candle canvas render on warm open
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];
try {
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const chId = work.anchorTexts?.[0] || 't-ch1';
  const dir = path.join(srv.archiveDir, 'reading', 'sessions');
  await fs.mkdir(dir, { recursive: true });
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const lines = [];
  for (let d = 1; d <= 5; d++) {
    const day = String(Math.min(d, now.getUTCDate())).padStart(2, '0');
    lines.push(JSON.stringify(makeRow(`s-ui-${d}`, work.id, chId, `${ym}-${day}T18:${String(d).padStart(2, '0')}:00.000Z`)));
  }
  await fs.writeFile(path.join(dir, `${ym}.jsonl`), lines.join('\n') + '\n', 'utf8');

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await runner.check('Opening Your reading in Proof paints the candle canvas once on warm open', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint#your-reading`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.yr-page canvas')?.width > 0);
    await page.waitForTimeout(150);

    // Leave to blank, install putImageData counter, and return for a warm open.
    await page.evaluate(() => { location.hash = '#nowhere'; });
    await page.waitForFunction(() => !document.querySelector('.yr-page'));
    await page.evaluate(() => {
      window.__putCount = 0;
      const orig = window.CanvasRenderingContext2D.prototype.putImageData;
      window.CanvasRenderingContext2D.prototype.putImageData = function (...a) {
        window.__putCount++;
        return orig.apply(this, a);
      };
    });

    await page.evaluate(() => { location.hash = '#your-reading'; });
    await page.waitForFunction(() => document.querySelector('.yr-page canvas')?.width > 0);
    await page.waitForTimeout(200);
    const count = await page.evaluate(() => window.__putCount);
    ok(count === 1, `expected 1 candle canvas putImageData pass on warm Proof open, got ${count}`);
  });

  await runner.check('No uncaught page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
  await context.close();
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
