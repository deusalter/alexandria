#!/usr/bin/env node
// Regression checks for Print PDF timeout scaling, detached worker cleanup, and pagination layout gaps (#32).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import {
  buildBook,
  closePdfWorkers,
  exportManuscriptPdf,
  resolvePdfTimeoutMs,
} from '../server/export/pdf.mjs';
import { launchBrowser } from './ui-harness.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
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
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!isPidAlive(pid)) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.fail(`Process ${pid} stayed alive after cleanup`);
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-pdf-gaps-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);

async function makeMs(id, title, bodyMd, kind = 'novel') {
  const dir = safeResolve(archiveDir, 'manuscripts', id);
  await fs.mkdir(dir, { recursive: true });
  await atomicWriteJson(safeResolve(dir, 'manuscript.json'), {
    id,
    title,
    kind,
    chapters: [{ n: 1, title: 'Opening', file: '01-opening.md' }],
  });
  await fs.writeFile(safeResolve(dir, '01-opening.md'), bodyMd, 'utf8');
  return id;
}

let sharedBrowser = null;
async function withPage(html, fn) {
  if (!sharedBrowser) sharedBrowser = await launchBrowser();
  const page = await sharedBrowser.newPage({ viewport: { width: 1200, height: 1600 } });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return await page.evaluate(fn);
  } finally {
    await page.close();
  }
}

try {
  await check('resolvePdfTimeoutMs scales deadline for very long manuscripts while honoring explicit overrides', () => {
    const prevEnv = process.env.ALEXANDRIA_PDF_TIMEOUT_MS;
    delete process.env.ALEXANDRIA_PDF_TIMEOUT_MS;
    try {
      assert.equal(resolvePdfTimeoutMs({}, 10_000), 45_000);
      assert.equal(resolvePdfTimeoutMs({}, 50_000), 45_000);
      const t500k = resolvePdfTimeoutMs({}, 500_000);
      const t1m = resolvePdfTimeoutMs({}, 1_000_000);
      assert.ok(t500k > 100_000, `500k words timeout too small: ${t500k}`);
      assert.ok(t1m >= 200_000 && t1m <= 300_000, `1M words timeout out of range: ${t1m}`);
      assert.equal(resolvePdfTimeoutMs({ timeoutMs: 2500 }, 1_000_000), 2500);
    } finally {
      if (prevEnv !== undefined) process.env.ALEXANDRIA_PDF_TIMEOUT_MS = prevEnv;
    }
  });

  await check('closePdfWorkers terminates an in-flight Electron PDF worker cleanly', async () => {
    const msId = await makeMs('ms-worker-kill', 'Worker Test', 'A short paragraph for worker testing.');
    const workerScript = path.join(root, 'hang-worker.cjs');
    const pidFile = path.join(root, 'worker.pid');
    await fs.writeFile(
      workerScript,
      `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000);'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify({ workerPid: process.pid, grandchildPid: child.pid }), 'utf8');
setInterval(() => {}, 10000);
`,
      'utf8'
    );

    const exportPromise = exportManuscriptPdf(archiveDir, msId, {
      engine: 'electron',
      electronBin: process.execPath,
      electronWorker: workerScript,
      timeoutMs: 30_000,
    }).catch((err) => err);

    const { workerPid, grandchildPid } = JSON.parse(await waitForFileText(pidFile));
    assert.ok(isPidAlive(workerPid), 'Worker should be running before closePdfWorkers');

    await closePdfWorkers();
    await waitForPidDead(workerPid);
    await waitForPidDead(grandchildPid);

    const result = await exportPromise;
    assert.ok(result instanceof Error, 'Export promise must reject after worker termination');
  });

  if (process.platform !== 'win32') {
    await check('Detached Electron PDF worker is killed when parent server receives SIGINT on POSIX', async () => {
      const msId = await makeMs('ms-sigint', 'Signal Test', 'Paragraph for SIGINT cleanup.');
      const workerScript = path.join(root, 'sigint-worker.cjs');
      const pidFile = path.join(root, 'sigint-worker.pid');
      await fs.writeFile(
        workerScript,
        `
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid), 'utf8');
setInterval(() => {}, 10000);
`,
        'utf8'
      );
      const runnerScript = path.join(root, 'sigint-runner.mjs');
      const pdfModUrl = new URL('../server/export/pdf.mjs', import.meta.url).href;
      await fs.writeFile(
        runnerScript,
        `
import { exportManuscriptPdf } from ${JSON.stringify(pdfModUrl)};
exportManuscriptPdf(${JSON.stringify(archiveDir)}, ${JSON.stringify(msId)}, {
  engine: 'electron',
  electronBin: process.execPath,
  electronWorker: ${JSON.stringify(workerScript)},
  timeoutMs: 30000,
}).catch(() => {});
`,
        'utf8'
      );
      const parent = spawn(process.execPath, [runnerScript], { stdio: 'ignore' });
      const workerPid = Number(await waitForFileText(pidFile));
      assert.ok(isPidAlive(workerPid), 'Detached worker must be alive before SIGINT');
      parent.kill('SIGINT');
      await new Promise((resolve) => parent.once('exit', resolve));
      await waitForPidDead(workerPid);
    });
  }

  await check('Chapter opening with a single list item longer than a page places list lines on page 1 instead of leaving only the title', async () => {
    const longItem = Array.from({ length: 55 }, (_, i) =>
      `Sentence ${i + 1} of an unusually long opening list item describing the northern estuary, its beacons, and the winter tides.`
    ).join(' ');
    const msId = await makeMs('ms-giant-li', 'Giant Opening List', `- ${longItem}\n- Second brief item.`);
    const { html } = await buildBook(archiveDir, msId, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
      smallCapsLeadIn: false,
    });
    const firstPageInfo = await withPage(html, async () => {
      await document.fonts.ready;
      const stats = window.__ALEX_PAGINATE__();
      const first = document.querySelector('#book-pages .book-sheet');
      const li = first?.querySelector('li');
      return {
        stats,
        hasListOnFirstPage: Boolean(li),
        firstPageTextLen: (li?.textContent || '').trim().length,
      };
    });
    assert.equal(firstPageInfo.stats.overflowSheets, 0, `Overflow sheets: ${firstPageInfo.stats.overflowSheets}`);
    assert.equal(firstPageInfo.hasListOnFirstPage, true, 'First chapter page left only the chapter title without list content');
    assert.ok(firstPageInfo.firstPageTextLen > 120, `Too little list text on first page: ${firstPageInfo.firstPageTextLen}`);
  });

  await check('List with many footnotes packs multiple items per page, and 6x9 long multi-block quotations stay inside the bottom margin', async () => {
    const items = [];
    const defs = [];
    for (let i = 1; i <= 14; i++) {
      items.push(`${i}. Harbour record ${i} notes the soundings off the eastern pier.[^f${i}]`);
      defs.push(`[^f${i}]: Archive ledger entry ${i}, recorded at low water by the quay clerk.`);
    }
    const listMs = await makeMs('ms-list-fns', 'Footnoted List', `${items.join('\n')}\n\n${defs.join('\n\n')}`, 'essay');
    const listBuilt = await buildBook(archiveDir, listMs, {
      trimSize: '6x9',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const listStats = await withPage(listBuilt.html, async () => {
      await document.fonts.ready;
      return window.__ALEX_PAGINATE__();
    });
    assert.equal(listStats.overflowSheets, 0, `List overflow: ${listStats.overflowSheets}`);
    assert.equal(listStats.footnoteOverlaps, 0, `List footnote overlaps: ${listStats.footnoteOverlaps}`);
    assert.ok(listStats.bodyPages <= 4, `14 short footnoted list items took too many body pages (${listStats.bodyPages})`);

    const qPara = 'The lighthouse keeper wrote each watch in a bound ledger, noting the barometer, the wind direction, and the height of the swell against the granite steps. '.repeat(5).trim();
    const quoteBody = [
      'Opening narrative paragraph introducing the long archival quotation that spans multiple pages.',
      '',
      Array.from({ length: 12 }, (_, i) => `> Block ${i + 1}. ${qPara}`).join('\n>\n'),
      '',
      'Closing narrative paragraph after the long quotation.',
    ].join('\n');
    const quoteMs = await makeMs('ms-long-quote-6x9', 'Long Quote', quoteBody);
    const quoteBuilt = await buildBook(archiveDir, quoteMs, {
      trimSize: '6x9',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const quoteCheck = await withPage(quoteBuilt.html, async () => {
      await document.fonts.ready;
      const stats = window.__ALEX_PAGINATE__();
      let maxOverBottom = 0;
      for (const sh of document.querySelectorAll('#book-pages .book-sheet')) {
        const area = sh.querySelector('.type-area');
        const body = sh.querySelector('.page-body');
        if (!area || !body?.lastElementChild) continue;
        const areaBottom = area.getBoundingClientRect().bottom;
        const over = body.lastElementChild.getBoundingClientRect().bottom - areaBottom;
        if (over > maxOverBottom) maxOverBottom = over;
      }
      return { stats, maxOverBottom };
    });
    assert.equal(quoteCheck.stats.overflowSheets, 0, `6x9 multi-block quotation overflowed ${quoteCheck.stats.overflowSheets} sheet(s)`);
    assert.ok(quoteCheck.maxOverBottom <= 2, `6x9 quotation sat ${quoteCheck.maxOverBottom.toFixed(1)}px past bottom margin`);
  });

  await check('Single-line quoted paragraph is not orphaned, justified split lines avoid wide rivers, and facing spreads stay balanced', async () => {
    const filler = 'Along the outer harbour the bell buoy rang steadily through the rising fog while the watchmen checked the moorings. '.repeat(4).trim();
    const longWord = 'Supercalifragilisticexpialidociousnessunbreakableword';
    const md = [
      filler,
      filler,
      filler,
      filler,
      `Short closing prose right before a very long unhyphenatable token ${longWord} that forces an early break on the preceding justified line while more words continue after it across several additional lines of ordinary prose so the paragraph splits cleanly across the turn.`,
      '',
      '> One brief quoted line.',
      '>',
      `> Second quoted paragraph that runs on across multiple lines: ${filler}`,
      '',
      filler,
      filler,
      filler,
      filler,
      filler,
      filler,
    ].join('\n\n');
    const msId = await makeMs('ms-quote-orphan-justify', 'Quote And Justify', md);
    const { html } = await buildBook(archiveDir, msId, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
      hyphenate: false,
    });
    const checkRes = await withPage(html, async () => {
      await document.fonts.ready;
      const stats = window.__ALEX_PAGINATE__();
      const sheets = Array.from(document.querySelectorAll('#book-pages .book-sheet'));
      let singleLineQuotedOrphan = false;
      let stretchedSplitLine = false;
      let maxSpreadDiff = 0;

      for (let i = 0; i < sheets.length; i++) {
        const sh = sheets[i];
        const last = sh.querySelector('.page-body')?.lastElementChild;
        if (last && last.tagName === 'BLOCKQUOTE') {
          const p = last.children.length === 1 && last.children[0].tagName === 'P' ? last.children[0] : null;
          if (p && p.textContent.trim() === 'One brief quoted line.') singleLineQuotedOrphan = true;
        }
        if (last && last.tagName === 'P' && last.classList.contains('split-para')) {
          const range = document.createRange();
          range.selectNodeContents(last);
          const rects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
          const lastRect = rects[rects.length - 1];
          if (lastRect && lastRect.width < last.clientWidth * 0.85) stretchedSplitLine = true;
        }
        // Check facing verso/recto body spreads that are both full prose pages (not opener, not last page)
        if (sh.dataset.side === 'verso' && i + 1 < sheets.length - 1 && sheets[i + 1].dataset.side === 'recto') {
          const next = sheets[i + 1];
          if (!sh.querySelector('.chapter-opener') && !next.querySelector('.chapter-opener')) {
            const b1 = sh.querySelector('.page-body')?.lastElementChild;
            const b2 = next.querySelector('.page-body')?.lastElementChild;
            const a1 = sh.querySelector('.type-area');
            const a2 = next.querySelector('.type-area');
            if (b1?.tagName === 'P' && b2?.tagName === 'P' && a1 && a2) {
              const g1 = a1.getBoundingClientRect().bottom - b1.getBoundingClientRect().bottom;
              const g2 = a2.getBoundingClientRect().bottom - b2.getBoundingClientRect().bottom;
              const lineH = parseFloat(getComputedStyle(b1).lineHeight) || 18;
              if (g1 >= lineH * 0.6 && g1 <= lineH * 1.45) {
                const diff = Math.abs(g1 - g2);
                if (diff > maxSpreadDiff) maxSpreadDiff = diff;
              }
            }
          }
        }
      }
      return { stats, singleLineQuotedOrphan, stretchedSplitLine, maxSpreadDiff };
    });
    assert.equal(checkRes.stats.overflowSheets, 0, `Overflow: ${checkRes.stats.overflowSheets}`);
    assert.equal(checkRes.singleLineQuotedOrphan, false, 'Single-line quoted paragraph was orphaned at the foot of a page');
    assert.equal(checkRes.stretchedSplitLine, false, 'Split paragraph justified a visibly short last line');
    assert.ok(checkRes.maxSpreadDiff <= 12, `Facing verso/recto pages differed by ${checkRes.maxSpreadDiff.toFixed(1)}px`);
  });

  await check('Footnote split on a tight body page relaxes orphan rule instead of pushing the whole note to the next page', async () => {
    const para = 'The northern charts were revised each autumn after the equinoctial gales shifted the outer sandbars along the approaches. '.repeat(3).trim();
    const longNote = 'Archival survey notes from the Hydrographic Office record fourteen separate soundings taken between October and December, each corrected for barometric tide and verified against the headland transit bearings.';
    const md = [
      para,
      para,
      para,
      `${para} Final claim referencing a three-line note.[^fn1]`,
      '',
      para,
      '',
      `[^fn1]: ${longNote}`,
    ].join('\n\n');
    const msId = await makeMs('ms-fn-relax', 'Footnote Split', md, 'essay');
    const { html } = await buildBook(archiveDir, msId, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const fnCheck = await withPage(html, async () => {
      await document.fonts.ready;
      const stats = window.__ALEX_PAGINATE__();
      const sheets = Array.from(document.querySelectorAll('#book-pages .book-sheet'));
      let refPage = -1;
      let fnStartPage = -1;
      for (let i = 0; i < sheets.length; i++) {
        if (sheets[i].querySelector('.page-body [data-fn-id]')) refPage = i;
        const fnItems = sheets[i].querySelectorAll('.page-footnotes .fn-item');
        for (const item of fnItems) {
          const clean = (item.textContent || '').replace(/\u00AD/g, '');
          if (clean.includes('Archival survey notes')) fnStartPage = i;
        }
      }
      return { stats, refPage, fnStartPage };
    });
    assert.equal(fnCheck.stats.overflowSheets, 0);
    assert.equal(fnCheck.stats.footnoteOverlaps, 0);
    assert.ok(fnCheck.refPage >= 0 && fnCheck.fnStartPage === fnCheck.refPage, `Footnote started on page ${fnCheck.fnStartPage} instead of ref page ${fnCheck.refPage}`);
  });
} finally {
  if (sharedBrowser) await sharedBrowser.close().catch(() => {});
  await closePdfWorkers();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
