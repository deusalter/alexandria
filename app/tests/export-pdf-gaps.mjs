#!/usr/bin/env node
// Regression checks for Print PDF timeout scaling, detached worker cleanup, and pagination layout gaps (#32).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import {
  TRIM_SIZES,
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

async function makeMs(id, title, bodyMd, kind = 'novel', chapterTitle = 'Opening') {
  const dir = safeResolve(archiveDir, 'manuscripts', id);
  await fs.mkdir(dir, { recursive: true });
  await atomicWriteJson(safeResolve(dir, 'manuscript.json'), {
    id,
    title,
    kind,
    chapters: [{ n: 1, title: chapterTitle, file: '01-opening.md' }],
  });
  await fs.writeFile(safeResolve(dir, '01-opening.md'), bodyMd, 'utf8');
  return id;
}

let sharedBrowser = null;
async function withPage(html, fn) {
  if (!sharedBrowser) sharedBrowser = await launchBrowser();
  const page = await sharedBrowser.newPage({ viewport: { width: 1200, height: 1600 } });
  try {
    await page.emulateMedia({ media: 'print' });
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

  await check('List with many short footnotes packs multiple items per page without leaving blank holes on lists with a long footnote', async () => {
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

    // List where item 3 has a 450-word footnote must not leave a near-empty page before item 3
    const S = 'The northern charts were revised each autumn after the gales shifted the outer sandbars along the approaches. ';
    const words = (n) => Array.from({ length: n }, (_, i) => ['tide', 'harbour', 'ledger', 'granite', 'lantern', 'keeper'][i % 6]).join(' ') + '.';
    const ids = [1, 2, 3, 4, 5, 6, 7, 8];
    const longNoteMd = [
      ...Array(3).fill(S.repeat(3).trim()),
      ids.map((i) => `${i}. Item ${i} of the survey records the soundings taken off the pier.[^a${i}]`).join('\n'),
      ...Array(5).fill(S.repeat(3).trim()),
      ...ids.map((i) => `[^a${i}]: ` + (i === 3 ? words(450) : `Short note ${i}.`)),
    ].join('\n\n');
    const longNoteMs = await makeMs('ms-list-long-fn', 'Long Note In List', longNoteMd, 'essay');
    const longNoteBuilt = await buildBook(archiveDir, longNoteMs, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const longNoteCheck = await withPage(longNoteBuilt.html, async () => {
      await document.fonts.ready;
      const stats = window.__ALEX_PAGINATE__();
      const sheets = Array.from(document.querySelectorAll('#book-pages .book-sheet:not(.is-blank)'));
      const blankFractions = sheets.map((sh) => {
        const r = sh.getBoundingClientRect();
        const cs = getComputedStyle(sh);
        const top = r.top + (parseFloat(cs.paddingTop) || 72);
        const bottom = r.bottom - (parseFloat(cs.paddingBottom) || 72);
        const h = bottom - top;
        const bodyLast = sh.querySelector('.page-body')?.lastElementChild;
        const fnBox = sh.querySelector('.page-footnotes');
        const fnVisible = fnBox && fnBox.style.display !== 'none';
        const usedBody = bodyLast ? Math.max(0, bodyLast.getBoundingClientRect().bottom - top) : 0;
        const usedFn = fnVisible ? fnBox.getBoundingClientRect().height : 0;
        return Math.max(0, 1 - (usedBody + usedFn) / h);
      });
      return { stats, blankFractions };
    });
    assert.equal(longNoteCheck.stats.overflowSheets, 0);
    assert.equal(longNoteCheck.stats.footnoteOverlaps, 0);
    assert.ok(longNoteCheck.stats.bodyPages <= 4, `Expected <= 4 body pages with long list footnote, got ${longNoteCheck.stats.bodyPages}`);
    const nonFinalMaxBlank = Math.max(...longNoteCheck.blankFractions.slice(0, -1));
    assert.ok(nonFinalMaxBlank < 0.5, `Non-final page left ${(nonFinalMaxBlank * 100).toFixed(0)}% blank: ${JSON.stringify(longNoteCheck.blankFractions)}`);
  });

  await check('6x9 long nested multi-block quotation prints every word inside the real PDF bottom margin', async () => {
    const lines = [];
    for (let i = 0; i < 70; i++) {
      const base = i * 6;
      lines.push(`> > | q130x${base}z q130x${base + 1}z q130x${base + 2}z q130x${base + 3}z q130x${base + 4}z q130x${base + 5}z`);
    }
    const msId = await makeMs('ms-nested-quote-6x9', 'Nested Quote', lines.join('\n'), 'novel', '');
    const res = await exportManuscriptPdf(archiveDir, msId, {
      trimSize: '6x9',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    assert.equal(res.overflowSheets, 0, `Overflow sheets: ${res.overflowSheets}`);

    const minBodyY = TRIM_SIZES['6x9'].margin.bottom * 72; // 67.68pt from bottom of 6x9 sheet
    const pdfTask = getDocument({ data: new Uint8Array(res.buffer), disableWorker: true, verbosity: 0 });
    const pdfDoc = await pdfTask.promise;
    let foundTokens = 0;
    const belowMargin = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      for (const item of tc.items) {
        const str = String(item.str || '').trim();
        if (!str) continue;
        const y = item.transform?.[5];
        if (str.includes('q130x')) {
          foundTokens += (str.match(/q130x\d+z/g) || []).length;
          if (typeof y === 'number' && y < minBodyY - 4) {
            belowMargin.push({ page: p, y: Number(y.toFixed(1)), minBodyY: Number(minBodyY.toFixed(1)), str });
          }
        }
      }
    }
    await pdfTask.destroy();
    assert.equal(foundTokens, 70 * 6, `Lost tokens in 6x9 nested quotation PDF: got ${foundTokens} of ${70 * 6}`);
    assert.equal(belowMargin.length, 0, `Lines printed below 6x9 bottom margin: ${JSON.stringify(belowMargin.slice(0, 5))}`);
  });

  await check('Facing verso/recto spreads balance when verso ends one line short, without adding a sparse extra last page', async () => {
    // 1. Real spread balancing check using actual sheet padding bounds (not a nonexistent class).
    // Two-line paragraphs (~84 chars each) cannot split (orphans=2, widows=2). Placing one 1-line
    // paragraph on page 2 (verso) makes page 2 hold 31 of 32 lines (exactly 1 line short), while
    // long paragraphs run across page 3 (recto) and beyond so facing-page balance is exercised.
    const p1 = 'Short watch entry.';
    const p2 = 'The harbour lantern burned steadily through the fog while watchmen checked the moorings.';
    const pLong = 'Across the outer anchorage the winter swell broke in long ridges over the shoals and the harbour master entered every barometer reading into the bound ledger before the watch changed at midnight. '.repeat(9).trim();
    const spreadMd = [
      ...Array.from({ length: 15 }, (_, i) => `${p2} (${i + 1})`),
      p1,
      ...Array.from({ length: 18 }, (_, i) => `${p2} (${i + 16})`),
      ...Array.from({ length: 4 }, () => pLong),
    ].join('\n\n');
    const spreadMs = await makeMs('ms-spread-balance', 'Spread Balance', spreadMd);
    const spreadBuilt = await buildBook(archiveDir, spreadMs, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const spreadCheck = await withPage(spreadBuilt.html, async () => {
      await document.fonts.ready;
      const stats = window.__ALEX_PAGINATE__();
      const sheets = Array.from(document.querySelectorAll('#book-pages .book-sheet:not(.is-blank)'));
      const gapOf = (sh) => {
        const r = sh.getBoundingClientRect();
        const cs = getComputedStyle(sh);
        const top = r.top + (parseFloat(cs.paddingTop) || 72);
        const bottom = r.bottom - (parseFloat(cs.paddingBottom) || 72);
        const height = bottom - top;
        const last = sh.querySelector('.page-body')?.lastElementChild;
        if (!last || last.tagName !== 'P') return null;
        const lineH = parseFloat(getComputedStyle(last).lineHeight) || 18;
        const fullLines = Math.floor((height + 0.5) / lineH);
        const fullGap = Math.max(0, height - fullLines * lineH);
        const gap = bottom - last.getBoundingClientRect().bottom;
        return { gap: Number(gap.toFixed(1)), extraShort: Number((gap - fullGap).toFixed(1)), lineH: Number(lineH.toFixed(1)) };
      };
      let checkedSpreads = 0;
      let maxDiff = 0;
      const versos = [];
      for (let i = 0; i < sheets.length - 2; i++) {
        const v = sheets[i];
        const r = sheets[i + 1];
        if (v.dataset.side !== 'verso' || r.dataset.side !== 'recto') continue;
        if (v.querySelector('.chapter-opener') || r.querySelector('.chapter-opener')) continue;
        const gv = gapOf(v);
        const gr = gapOf(r);
        if (!gv || !gr) continue;
        versos.push({ page: i + 1, gv, gr });
        if (gv.extraShort >= gv.lineH * 0.6 && gv.extraShort <= gv.lineH * 1.45) {
          checkedSpreads++;
          const diff = Math.abs(gv.gap - gr.gap);
          if (diff > maxDiff) maxDiff = diff;
        }
      }
      return { stats, checkedSpreads, maxDiff, versos };
    });
    assert.equal(spreadCheck.stats.overflowSheets, 0);
    assert.ok(spreadCheck.checkedSpreads >= 1, `Test fixture must exercise at least one one-line-short verso spread: ${JSON.stringify(spreadCheck.versos)}`);
    assert.ok(spreadCheck.maxDiff <= 8, `Facing verso/recto spread differed by ${spreadCheck.maxDiff.toFixed(1)}px: ${JSON.stringify(spreadCheck.versos)}`);

    // 2. Generated book that fits cleanly in 5 full pages must NOT gain a sparse 6th page from facing-page balance
    let seed = 78 * 101 + 7;
    const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const V = 'the harbour keeper wrote of tide and weather in a ledger while gulls circled above granite steps where boats waited for morning light and an extraordinarily incomprehensible internationalisation'.split(' ');
    const sent = (n) => Array.from({ length: n }, () => V[rnd(V.length)]).join(' ') + '.';
    const para = () => sent(6 + rnd(90));
    const seedMd = Array.from({ length: 6 + rnd(20) }, () => (rnd(5) === 0 ? '> ' + para() : para())).join('\n\n');
    const seedMs = await makeMs('ms-spread-no-tail', 'No Sparse Tail', seedMd);
    const seedBuilt = await buildBook(archiveDir, seedMs, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const seedStats = await withPage(seedBuilt.html, async () => {
      await document.fonts.ready;
      return window.__ALEX_PAGINATE__();
    });
    assert.equal(seedStats.overflowSheets, 0);
    assert.ok(seedStats.bodyPages <= 5, `Facing-page balance added an extra trailing page (got ${seedStats.bodyPages} pages, expected <= 5)`);

    // 3. Long-paragraph variant (seed = 17) where the overflowing block exceeds both limits must also avoid a sparse extra 8th page
    let seed2 = 17 * 101 + 7;
    const rnd2 = (n) => { seed2 = (seed2 * 48271) % 2147483647; return seed2 % n; };
    const sent2 = (n) => Array.from({ length: n }, () => V[rnd2(V.length)]).join(' ') + '.';
    const para2 = () => sent2(6 + rnd2(90));
    const block2 = () => {
      const t = rnd2(10);
      if (t === 0) return '> ' + para2();
      if (t === 1) return '> ' + para2() + '\n>\n> ' + para2() + '\n>\n> ' + para2();
      if (t === 3) return Array.from({ length: 2 + rnd2(8) }, () => '- ' + sent2(3 + rnd2(60))).join('\n');
      if (t === 4) return '## ' + sent2(3);
      return para2();
    };
    const seed2Md = Array.from({ length: 6 + rnd2(26) }, block2).join('\n\n');
    const seed2Ms = await makeMs('ms-spread-no-tail-17', 'No Sparse Tail 17', seed2Md);
    const seed2Built = await buildBook(archiveDir, seed2Ms, {
      trimSize: '5x8',
      includeHalfTitle: false,
      rectoChapters: false,
    });
    const seed2Stats = await withPage(seed2Built.html, async () => {
      await document.fonts.ready;
      return window.__ALEX_PAGINATE__();
    });
    assert.equal(seed2Stats.overflowSheets, 0);
    assert.ok(seed2Stats.bodyPages <= 7, `Facing-page balance added a sparse 8th page on seed 17 (got ${seed2Stats.bodyPages} pages, expected <= 7)`);
  });

  await check('Single-line quoted paragraph is not orphaned at the foot of a page, and justified splits avoid stretched last lines', async () => {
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
      for (const sh of sheets) {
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
      }
      return { stats, singleLineQuotedOrphan, stretchedSplitLine };
    });
    assert.equal(checkRes.stats.overflowSheets, 0, `Overflow: ${checkRes.stats.overflowSheets}`);
    assert.equal(checkRes.singleLineQuotedOrphan, false, 'Single-line quoted paragraph was orphaned at the foot of a page');
    assert.equal(checkRes.stretchedSplitLine, false, 'Split paragraph justified a visibly short last line');
  });

  await check('Footnote split on a tight body page starts on its referencing page without leaving a single-line widow on the next page', async () => {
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
      let contWidowLines = null;
      for (let i = 0; i < sheets.length; i++) {
        if (sheets[i].querySelector('.page-body [data-fn-id]')) refPage = i;
        const fnItems = sheets[i].querySelectorAll('.page-footnotes .fn-item');
        for (const item of fnItems) {
          const clean = (item.textContent || '').replace(/\u00AD/g, '');
          if (clean.includes('Archival survey notes')) fnStartPage = i;
          else if (fnStartPage >= 0 && i > fnStartPage && item.querySelector('.fn-cont-para')) {
            const p = item.querySelector('.fn-cont-para');
            const range = document.createRange();
            range.selectNodeContents(p);
            const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
            const lines = [];
            for (const r of rects) {
              if (!lines.some((ln) => Math.abs(ln.top - r.top) < Math.max(r.height, ln.height) * 0.6)) lines.push(r);
            }
            contWidowLines = lines.length;
          }
        }
      }
      return { stats, refPage, fnStartPage, contWidowLines };
    });
    assert.equal(fnCheck.stats.overflowSheets, 0);
    assert.equal(fnCheck.stats.footnoteOverlaps, 0);
    assert.ok(fnCheck.refPage >= 0 && fnCheck.fnStartPage === fnCheck.refPage, `Footnote started on page ${fnCheck.fnStartPage} instead of ref page ${fnCheck.refPage}`);
    if (fnCheck.contWidowLines !== null) {
      assert.ok(fnCheck.contWidowLines >= 2, `Footnote continuation left a single-line widow (${fnCheck.contWidowLines} line)`);
    }
  });
} finally {
  if (sharedBrowser) await sharedBrowser.close().catch(() => {});
  await closePdfWorkers();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
