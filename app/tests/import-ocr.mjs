import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startServer } from '../server/index.mjs';
import { importPdfBuffer } from '../server/import/pdf.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { trashWork } from '../server/import/works.mjs';
import {
  getOcrCapabilities,
  matchInstalledLanguage,
  buildBlocksFromOcrPage,
  resolveOcrHelperPath,
  getWorkOcrStatus,
  startWorkOcr,
  stopWorkOcr,
  shutdownAllOcrWorkers,
} from '../server/import/ocr.mjs';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}:`, err && err.stack ? err.stack : err);
    failed++;
  }
}

// Clean 5x7 uppercase bitmap font so we can render real rasterized image-only PDFs with zero dependencies
const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function renderLinesToRgb(lines, width = 900, height = 360, scale = 5) {
  const buf = Buffer.alloc(width * height * 3, 255); // solid white background
  const lineStep = 12 * scale;
  const charStep = 7 * scale;
  const startY = 48;
  const startX = 48;

  for (let li = 0; li < lines.length; li++) {
    const str = String(lines[li]).toUpperCase();
    const baseY = startY + li * lineStep;
    for (let ci = 0; ci < str.length; ci++) {
      const glyph = FONT_5X7[str[ci]] || FONT_5X7[' '];
      const baseX = startX + ci * charStep;
      for (let gy = 0; gy < 7; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          if (glyph[gy][gx] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            const py = baseY + gy * scale + sy;
            if (py < 0 || py >= height) continue;
            for (let sx = 0; sx < scale; sx++) {
              const px = baseX + gx * scale + sx;
              if (px < 0 || px >= width) continue;
              const off = (py * width + px) * 3;
              buf[off] = 15;
              buf[off + 1] = 15;
              buf[off + 2] = 15;
            }
          }
        }
      }
    }
  }
  return { width, height, rgb: buf };
}

function buildScannedImagePdf(pageLinesList, { title = 'Scanned Register' } = {}) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const pageIds = [];

  for (let i = 0; i < pageLinesList.length; i++) {
    const img = renderLinesToRgb(pageLinesList[i], 900, 360, 5);
    const compressed = zlib.deflateSync(img.rgb);
    const imgId = addObj(
      Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
          'ascii'
        ),
        compressed,
        Buffer.from('\nendstream', 'ascii'),
      ])
    );
    const content = `q 612 0 0 245 0 500 cm /Im0 Do Q`;
    const contentId = addObj(`<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`;
  const infoId = addObj(`<< /Title (${title}) >>`);

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets = [0];
  let pos = chunks[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pos);
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'ascii');
    const body = Buffer.isBuffer(objects[i]) ? objects[i] : Buffer.from(objects[i], 'ascii');
    const tail = Buffer.from('\nendobj\n', 'ascii');
    chunks.push(head, body, tail);
    pos += head.length + body.length + tail.length;
  }
  const xrefPos = pos;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, 'ascii'));
  return Buffer.concat(chunks);
}

function buildTextLayerPdf() {
  const content = 'BT /F1 12 Tf 72 720 Td (This PDF already has a real embedded text layer that must never be overwritten.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Title (Already Has Text) >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

async function main() {
  const cleanupDirs = [];
  const makeTmp = async (prefix) => {
    const d = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    cleanupDirs.push(d);
    return d;
  };

  try {
    await test('strict language matching refuses missing packs and never falls back French to English', async () => {
      const installed = [{ tag: 'en-US', name: 'English (United States)' }];
      const okEn = matchInstalledLanguage('en', installed, 'win32');
      assert.equal(okEn.ok, true);
      assert.equal(okEn.tag, 'en-US');

      const badFr = matchInstalledLanguage('fr', installed, 'win32');
      assert.equal(badFr.ok, false);
      assert.match(badFr.error, /French/i);
      assert.match(badFr.error, /not installed/i);

      const badFrName = matchInstalledLanguage('French', installed, 'win32');
      assert.equal(badFrName.ok, false);
      assert.match(badFrName.error, /French/i);
    });

    await test('refuses to recognise over a PDF that already has a text layer', async () => {
      const dir = await makeTmp('alex-ocr-textpdf-');
      const imp = await importPdfBuffer(dir, buildTextLayerPdf(), 'already-text.pdf');
      assert.equal(imp.work.scanned, false);
      assert.equal(imp.work.hasTextLayer, true);

      await assert.rejects(
        () => startWorkOcr(dir, imp.work.id),
        /already has a text layer/i
      );
    });

    await test('marks machine reading and uncertain spans honestly, streams page-by-page, stops, resumes, and preserves marks across re-recognition', async () => {
      const dir = await makeTmp('alex-ocr-flow-');
      const scannedPdf = buildScannedImagePdf([
        ['PAGE ONE'],
        ['PAGE TWO'],
        ['PAGE THREE'],
        ['PAGE FOUR'],
      ]);
      const imp = await importPdfBuffer(dir, scannedPdf, 'four-pages.pdf');
      assert.equal(imp.work.scanned, true);
      assert.equal(imp.work.pageCount, 4);

      const calledPages = [];
      let secondRunMode = false;
      let pauseAfterPage2 = true;

      const mockProvider = {
        getCapabilities: async () => ({
          available: true,
          engine: 'mock-ocr',
          platform: process.platform,
          languages: [{ tag: 'en-US', name: 'English (United States)' }],
          unavailableReason: null,
        }),
        createSession: () => {
          let closed = false;
          return {
            async recognizePdfPage(_pdf, pageNum) {
              if (closed) {
                const e = new Error('stopped');
                e.name = 'AbortError';
                throw e;
              }
              calledPages.push(pageNum);
              if (pageNum === 1) {
                if (secondRunMode) {
                  // Re-recognition shifts the marked sentence into block 2 after a heading
                  return {
                    lines: [
                      { text: 'CHAPTER ONE', x: 50, y: 40, w: 300, h: 32, confidence: 0.99 },
                      { text: 'The northern archive holds the ledger of lanterns.', x: 50, y: 120, w: 500, h: 16, confidence: 0.96 },
                    ],
                  };
                }
                return {
                  lines: [
                    { text: 'The northern archive holds the ledger of lanterns.', x: 50, y: 60, w: 500, h: 16, confidence: 0.96 },
                    { text: 'A smudged l;ght line with low confidence.', x: 50, y: 110, w: 450, h: 16, confidence: 0.54 },
                  ],
                };
              }
              if (pageNum === 2 && pauseAfterPage2) {
                // Slight delay so caller can inspect page 1 already readable while page 2 runs
                await new Promise((r) => setTimeout(r, 40));
              }
              return {
                lines: [
                  { text: `Recognised text for page ${pageNum} of the register.`, x: 50, y: 60, w: 480, h: 16, confidence: 0.95 },
                ],
              };
            },
            close() {
              closed = true;
            },
          };
        },
      };

      // 1. Start OCR and stop right after page 2 finishes; verify page 1 is readable immediately while rest run
      const run1 = await startWorkOcr(dir, imp.work.id, { _provider: mockProvider });
      let sawPage1ReadableEarly = false;
      await new Promise((resolve) => {
        run1._job.emitter.on('progress', async (snap) => {
          if (snap.done === 1) {
            const chEarly = JSON.parse(await fs.readFile(path.join(dir, 'books', imp.work.id, 'text', '001.json'), 'utf8'));
            const p1Blk = chEarly.blocks.find((b) => b.page === 1 && b.machineReading);
            const p4Placeholder = chEarly.blocks.find((b) => b.page === 4 && b.kind === 'pdf-page');
            if (p1Blk && p1Blk.text.includes('ledger of lanterns') && p4Placeholder) {
              sawPage1ReadableEarly = true;
            }
          }
          if (snap.done === 2) {
            await stopWorkOcr(dir, imp.work.id);
            resolve();
          }
        });
      });

      assert.equal(sawPage1ReadableEarly, true, 'Page 1 must be readable while later pages are still running');
      const statusPaused = await getWorkOcrStatus(dir, imp.work.id);
      assert.equal(statusPaused.ocr.status, 'paused');
      assert.deepEqual(statusPaused.ocr.completedPages, [1, 2]);

      // Check honest uncertainty marking on page 1
      const chMid = JSON.parse(await fs.readFile(path.join(dir, 'books', imp.work.id, 'text', '001.json'), 'utf8'));
      const uncertainBlk = chMid.blocks.find((b) => b.text.includes('smudged'));
      assert.ok(uncertainBlk && uncertainBlk.machineReading === true);
      assert.equal(uncertainBlk.ocr.uncertain, true, 'Low-confidence line must be flagged uncertain');
      assert.ok(uncertainBlk.ocr.uncertainSpans.length >= 1);

      // 2. Resume: pages 1 and 2 must NOT be re-run; only pages 3 and 4 run
      pauseAfterPage2 = false;
      calledPages.length = 0;
      const run2 = await startWorkOcr(dir, imp.work.id, { _provider: mockProvider });
      await run2._job.donePromise;
      assert.deepEqual(calledPages, [3, 4], `Resume should only process remaining pages [3,4], ran ${JSON.stringify(calledPages)}`);
      const statusDone = await getWorkOcrStatus(dir, imp.work.id);
      assert.equal(statusDone.ocr.status, 'done');
      assert.equal(statusDone.machineReading, true);

      // Verify source.pdf is preserved intact
      const pdfStat = await fs.stat(path.join(dir, 'books', imp.work.id, 'source.pdf'));
      assert.ok(pdfStat.size > 0);

      // 3. Place a mark and note on page 1 block 1, then re-recognise (force: true) with shifted blocks
      const chBefore = JSON.parse(await fs.readFile(path.join(dir, 'books', imp.work.id, 'text', '001.json'), 'utf8'));
      const origBlk = chBefore.blocks.find((b) => b.text.includes('ledger of lanterns'));
      assert.ok(origBlk);
      const quote = 'ledger of lanterns';
      const origStart = origBlk.text.indexOf(quote);
      await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
      const notesPath = path.join(dir, 'notes', `${imp.work.id}.jsonl`);
      await fs.writeFile(
        notesPath,
        JSON.stringify({
          id: 'a-ocr-1',
          kind: 'note',
          workId: imp.work.id,
          textId: chBefore.id,
          target: origBlk.id,
          targetType: 'block',
          start: origStart,
          end: origStart + quote.length,
          quote,
          note: 'Keep this note anchored after re-OCR.',
          date: '2026-01-01',
        }) + '\n',
        'utf8'
      );

      secondRunMode = true;
      const beside = JSON.stringify({ id: 'a-beside', kind: 'note', workId: imp.work.id, textId: chBefore.id, quote: 'elsewhere', note: 'Written in another program.' });
      let written = false;
      setAtomicFsHooks({
        open: async (file, ...how) => {
          if (!written && path.basename(file).startsWith(`.${imp.work.id}.jsonl.`)) {
            written = true;
            await fs.appendFile(notesPath, `${beside}\n`);
          }
          return fs.open(file, ...how);
        },
      });
      const run3 = await startWorkOcr(dir, imp.work.id, { force: true, _provider: mockProvider });
      await run3._job.donePromise;
      resetAtomicFsHooks();

      const chAfter = JSON.parse(await fs.readFile(path.join(dir, 'books', imp.work.id, 'text', '001.json'), 'utf8'));
      const savedNotes = (await fs.readFile(notesPath, 'utf8'))
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l));
      assert.ok(written);
      assert.deepEqual(savedNotes.map((n) => n.id), ['a-ocr-1', 'a-beside'], 'Neither the note nor what another program wrote meanwhile is lost on re-recognition');
      assert.equal(savedNotes[0].note, 'Keep this note anchored after re-OCR.');
      const anchoredBlk = chAfter.blocks.find((b) => b.id === savedNotes[0].target);
      assert.ok(anchoredBlk, 'Re-anchored block id must exist in updated chapter');
      assert.equal(
        anchoredBlk.text.slice(savedNotes[0].start, savedNotes[0].end),
        quote,
        'Note must stay locked to its exact quoted words after re-recognition'
      );

      // Also verify WinRT-style heuristic uncertainty (when engine omits float confidence)
      const heurBlocks = buildBlocksFromOcrPage(
        { lines: [{ text: 'The l;ght shone across th3 harbor.', x: 10, y: 10, w: 300, h: 16 }] },
        { textId: 't-x-1', pageNum: 1, pageLabel: '1', engine: 'windows-ocr', language: 'en-US' }
      );
      assert.equal(heurBlocks[0].ocr.uncertain, true);
      assert.ok(heurBlocks[0].ocr.uncertainSpans.length >= 2);
    });

    await test('double concurrent start creates only one job, and trashing mid-OCR never recreates the deleted book folder', async () => {
      const dir = await makeTmp('alex-ocr-races-');
      const scannedPdf = buildScannedImagePdf([['ONE'], ['TWO'], ['THREE']], { title: 'Race Guard Scan' });
      const imp = await importPdfBuffer(dir, scannedPdf, 'race-scan.pdf');

      let sessionsCreated = 0;
      const slowProvider = {
        getCapabilities: async () => {
          await new Promise((r) => setTimeout(r, 30));
          return {
            available: true,
            engine: 'mock-ocr',
            platform: process.platform,
            languages: [{ tag: 'en-US', name: 'English (United States)' }],
            unavailableReason: null,
          };
        },
        createSession: () => {
          sessionsCreated++;
          let closed = false;
          return {
            async recognizePdfPage(_pdf, pageNum) {
              await new Promise((r) => setTimeout(r, 60));
              if (closed) {
                const e = new Error('stopped');
                e.name = 'AbortError';
                throw e;
              }
              return { lines: [{ text: `Page ${pageNum} recognised.`, x: 10, y: 10, w: 200, h: 16, confidence: 0.95 }] };
            },
            close() {
              closed = true;
            },
          };
        },
      };

      // 1. Fire two concurrent starts before capabilities resolve -> strictly ONE session created
      const [s1, s2] = await Promise.all([
        startWorkOcr(dir, imp.work.id, { _provider: slowProvider }),
        startWorkOcr(dir, imp.work.id, { _provider: slowProvider }),
      ]);
      assert.equal(s1._job, s2._job, 'Concurrent starts must coalesce onto the same single OCR job');
      await stopWorkOcr(dir, imp.work.id);
      assert.equal(sessionsCreated, 1, `Expected 1 OCR session, saw ${sessionsCreated}`);
      const stAfterStop = await getWorkOcrStatus(dir, imp.work.id);
      assert.equal(stAfterStop.active, false);
      assert.equal(stAfterStop.ocr.status, 'paused');

      // 2. Start again and trash the book while OCR is actively running -> folder stays deleted and re-import reclaims ID
      const runAgain = await startWorkOcr(dir, imp.work.id, { _provider: slowProvider });
      await trashWork(dir, imp.work.id);
      if (runAgain._job && runAgain._job.donePromise) {
        await runAgain._job.donePromise.catch(() => {});
      }
      const existsAfterTrash = await fs.stat(path.join(dir, 'books', imp.work.id)).then(() => true, () => false);
      assert.equal(existsAfterTrash, false, 'Deleted book folder must never be recreated by an active OCR job');

      const reimp = await importPdfBuffer(dir, scannedPdf, 'race-scan.pdf');
      assert.equal(reimp.work.id, imp.work.id, 'Re-importing trashed PDF must reclaim its original workId');

      // 3. Packaged app.asar helper resolution picks app.asar.unpacked when present
      const fakeBase = await makeTmp('alex-asar-sim-');
      const unpackedFile = path.join(fakeBase, 'app.asar.unpacked', 'server', 'import', 'ocr-win.ps1');
      await fs.mkdir(path.dirname(unpackedFile), { recursive: true });
      await fs.writeFile(unpackedFile, '# helper\n', 'utf8');
      const resolved = await resolveOcrHelperPath(path.join(fakeBase, 'app.asar', 'server', 'import', 'ocr-win.ps1'));
      assert.equal(resolved, unpackedFile, 'Packaged helper path must resolve to app.asar.unpacked');
    });

    await test('damaged book with missing or corrupt 001.json refuses cleanly at start and fails mid-run without getting stuck in running', async () => {
      const dir = await makeTmp('alex-ocr-damaged-');
      const scannedPdf = buildScannedImagePdf([['ONE'], ['TWO']], { title: 'Damaged Scan' });
      const imp = await importPdfBuffer(dir, scannedPdf, 'damaged-scan.pdf');
      const chPath = path.join(dir, 'books', imp.work.id, 'text', '001.json');

      let removeChOnPage2 = false;
      const dmgProvider = {
        getCapabilities: async () => ({
          available: true,
          engine: 'mock-ocr',
          platform: process.platform,
          languages: [{ tag: 'en-US', name: 'English (United States)' }],
          unavailableReason: null,
        }),
        createSession: () => ({
          async recognizePdfPage(_pdf, pageNum) {
            if (removeChOnPage2 && pageNum === 2) {
              await fs.unlink(chPath).catch(() => {});
            }
            return { lines: [{ text: `Page ${pageNum} words.`, x: 10, y: 10, w: 200, h: 16, confidence: 0.95 }] };
          },
          close() {},
        }),
      };

      // 1. Mid-run missing 001.json: page 1 commits, page 2 fails cleanly with done=1 and status='failed' (never stuck running!)
      removeChOnPage2 = true;
      const runMid = await startWorkOcr(dir, imp.work.id, { _provider: dmgProvider });
      await runMid._job.donePromise;
      const stMid = await getWorkOcrStatus(dir, imp.work.id);
      assert.equal(stMid.active, false);
      assert.equal(stMid.ocr.status, 'failed', `Expected failed status when 001.json disappears mid-run, got ${JSON.stringify(stMid)}`);
      assert.equal(stMid.ocr.done, 1, 'Failed page 2 must not be counted as completed');
      assert.match(stMid.ocr.error || '', /Book files could not be found/i);

      // 2. Missing 001.json at start time with a stale 'running' ocr-state.json:
      //    refused cleanly with 404 AND clears stale 'running' state to 'failed'
      const statePath = path.join(dir, 'books', imp.work.id, 'ocr-state.json');
      await fs.writeFile(
        statePath,
        JSON.stringify({ workId: imp.work.id, status: 'running', done: 1, total: 2, completedPages: [1], error: null }),
        'utf8'
      );
      await assert.rejects(
        () => startWorkOcr(dir, imp.work.id, { force: true, _provider: dmgProvider }),
        (err) => err && err.statusCode === 404 && /Book files could not be found/i.test(err.message)
      );
      const stAfterStale = await getWorkOcrStatus(dir, imp.work.id);
      assert.equal(stAfterStale.ocr.status, 'failed', 'Stale running state must become failed when start refuses damaged book');

      // 3. Corrupt 001.json at start time: rejected cleanly with 422 instead of crashing
      await fs.writeFile(chPath, '{not valid json', 'utf8');
      await assert.rejects(
        () => startWorkOcr(dir, imp.work.id, { force: true, _provider: dmgProvider }),
        (err) => err && err.statusCode === 422 && /Book files could not be read/i.test(err.message)
      );
    });

    await test('real OS OCR end-to-end on Windows (WinRT) and macOS (Apple Vision) over HTTP routes', async () => {
      const caps = await getOcrCapabilities({ forceRefresh: true });
      if (process.platform === 'win32' || process.platform === 'darwin') {
        assert.equal(caps.available, true, `Expected built-in OS OCR available on ${process.platform}, got ${JSON.stringify(caps)}`);
        assert.ok(caps.languages.length >= 1, 'Expected at least 1 installed OCR language');
      } else if (!caps.available) {
        console.log('  (skipping live OS OCR test on Linux without tesseract-ocr installed)');
        return;
      }

      const dir = await makeTmp('alex-ocr-live-');
      const scannedPdf = buildScannedImagePdf([
        ['THE NORTHERN ARCHIVE', 'MEMORY AND LIGHT'],
        ['HARBOR RECORDS'],
      ], { title: 'Live Scan Proof' });
      const imp = await importPdfBuffer(dir, scannedPdf, 'live-scan.pdf');
      assert.equal(imp.work.scanned, true);

      const srv = await startServer({ archiveDir: dir, port: 0 });
      try {
        const baseUrl = srv.url || `http://127.0.0.1:${srv.port}`;
        const headers = { 'X-Alexandria-Token': srv.token };
        const postHeaders = { ...headers, 'Content-Type': 'application/json' };

        const capResp = await fetch(`${baseUrl}/api/ocr/capabilities`, { headers });
        assert.equal(capResp.status, 200);
        const capJson = await capResp.json();
        assert.equal(capJson.available, true);

        // If French is not installed on this machine, verify starting French OCR is refused cleanly
        const hasFrench = capJson.languages.some((l) => String(l.tag).toLowerCase().startsWith('fr'));
        if (!hasFrench) {
          const frResp = await fetch(`${baseUrl}/api/works/${encodeURIComponent(imp.work.id)}/ocr/start`, {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify({ language: 'fr' }),
          });
          assert.equal(frResp.status, 400);
          const frJson = await frResp.json();
          assert.match(frJson.error, /French/i);
        }

        const t0 = performance.now();
        const startResp = await fetch(`${baseUrl}/api/works/${encodeURIComponent(imp.work.id)}/ocr/start`, {
          method: 'POST',
          headers: postHeaders,
          body: JSON.stringify({ language: 'en' }),
        });
        assert.equal(startResp.status, 202);

        // Wait for live 2-page OCR to finish
        let finalStatus = null;
        for (const end = Date.now() + 30000; Date.now() < end;) {
          const stResp = await fetch(`${baseUrl}/api/works/${encodeURIComponent(imp.work.id)}/ocr`, { headers });
          finalStatus = await stResp.json();
          if (finalStatus.ocr && (finalStatus.ocr.status === 'done' || finalStatus.ocr.status === 'failed')) {
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }
        const elapsedMs = Math.round(performance.now() - t0);
        assert.ok(finalStatus && finalStatus.ocr, 'Missing OCR status');
        assert.equal(finalStatus.ocr.status, 'done', `Live OS OCR failed: ${JSON.stringify(finalStatus)}`);
        assert.equal(finalStatus.machineReading, true);

        const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', imp.work.id, 'text', '001.json'), 'utf8'));
        const allText = ch.blocks.map((b) => b.text || '').join(' ').toUpperCase();
        console.log(`  live ${caps.engine} (${elapsedMs}ms for 2 pages): ${JSON.stringify(allText)}`);
        assert.ok(
          allText.includes('NORTHERN') || allText.includes('ARCHIVE') || allText.includes('MEMORY') || allText.includes('HARBOR'),
          `Expected real OS OCR to recognise rendered words, got: ${allText}`
        );
        assert.ok(ch.blocks.every((b) => b.machineReading === true));
      } finally {
        await srv.close();
      }
    });
    await test('startWorkOcr with startPage begins on that page and wraps around to earlier pages', async () => {
      const dir = await makeTmp('alex-ocr-mid-');
      const scannedPdf = buildScannedImagePdf([['PAGE ONE'], ['PAGE TWO'], ['PAGE THREE'], ['PAGE FOUR']]);
      const imp = await importPdfBuffer(dir, scannedPdf, 'mid-start.pdf');
      const seenOrder = [];
      const mockProvider = {
        getCapabilities: async () => ({
          available: true,
          engine: 'mock-ocr',
          platform: process.platform,
          languages: [{ tag: 'en-US', name: 'English (United States)' }],
          unavailableReason: null,
        }),
        createSession: () => ({
          async recognizePdfPage(_pdf, pageNum) {
            seenOrder.push(pageNum);
            return { lines: [{ text: `Page ${pageNum} recognised text.`, x: 40, y: 60, w: 420, h: 16, confidence: 0.96 }] };
          },
          close() {},
        }),
      };
      const started = await startWorkOcr(dir, imp.work.id, { startPage: 3, _provider: mockProvider });
      await started._job.donePromise;
      assert.deepEqual(seenOrder, [3, 4, 1, 2], `Expected OCR to begin on page 3 and wrap, got ${JSON.stringify(seenOrder)}`);
    });

  } finally {
    shutdownAllOcrWorkers();
    for (const d of cleanupDirs) {
      await fs.rm(d, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log(`passed: ${passed}, failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
