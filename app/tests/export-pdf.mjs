#!/usr/bin/env node
// Tests for print PDF exporter and English hyphenation engine.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { exportManuscriptPdf, TRIM_SIZES } from '../server/export/pdf.mjs';
import { hyphenateText, hyphenateWord } from '../server/export/hyphenate.mjs';
import { getExportOptions } from '../server/export/options.mjs';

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

function parsePdfMediaBoxes(buffer) {
  const raw = buffer.toString('latin1');
  assert.ok(raw.startsWith('%PDF-'), 'Output buffer is not a valid PDF');
  const boxes = [];
  for (const m of raw.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)) {
    boxes.push({
      x: parseFloat(m[1]),
      y: parseFloat(m[2]),
      w: parseFloat(m[3]),
      h: parseFloat(m[4]),
    });
  }
  return boxes;
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-export-pdf-'));

try {
  await ensureArchiveLayout(tmpDir);

  await atomicWriteJson(safeResolve(tmpDir, 'scholar', 'sources', 'plato.json'), {
    id: 'plato-phaedrus',
    type: 'book',
    title: 'Phaedrus',
    author: [{ literal: 'Plato' }],
    publisher: 'Oxford University Press',
    issued: { 'date-parts': [[2002]] },
  });

  const msId = 'ms-print-test';
  const msDir = safeResolve(tmpDir, 'manuscripts', msId);
  await atomicWriteJson(safeResolve(msDir, 'manuscript.json'), {
    id: msId,
    title: 'The Northern Soundings',
    subtitle: 'Notes on Charts and Memory',
    byline: 'Clara Fenwick',
    kind: 'novel',
    epigraph: {
      text: 'Nothing on a nautical chart speaks louder than an empty bay.',
      source: 'Admiralty Manual, 1857',
    },
    parts: [{ n: 1, title: 'Outer Skerries' }],
    chapters: [
      { n: 2, title: 'Benchmarks', part: 1, file: '02-benchmarks.md' },
      { n: 1, title: 'White Paper', part: 1, file: '01-white-paper.md' },
    ],
  });

  const longParagraph =
    'In 1894 the extraordinary hydrographical expedition measured the northern coastline through wintertime squalls and phosphorescent meteorological disturbances, recording every depth with unhurried precision. '.repeat(14);

  await fs.writeFile(
    safeResolve(msDir, '02-benchmarks.md'),
    [
      'Every coast begins with a mark cut into stone above the highest tide.[^1]',
      '',
      '<!-- private note to self: never print -->',
      '',
      longParagraph + ' [@plato-phaedrus, 274b]',
      '',
      '> What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet remains unsaid.',
      '',
      '***',
      '',
      '## On Doubts Kept Visible',
      '',
      'By noon the mist lifted across the firth, clearing the granite coping along the harbour wall.',
      '',
      '[^1]: First cut into granite in 1894; see *Admiralty Ledger* (1895).',
    ].join('\n'),
    'utf8'
  );

  await fs.writeFile(
    safeResolve(msDir, '01-white-paper.md'),
    [
      '| Midway upon the journey of our life',
      '| I found myself within a forest dark,',
      '| For the straightforward pathway had been lost.',
      '',
      'When fog settled over the outer skerries, the chart held nothing but white paper and a date in pencil.',
    ].join('\n'),
    'utf8'
  );

  const { manuscript: emptyMs } = await createManuscript(tmpDir, { title: 'Empty Print Book', kind: 'essay' });

  await check('options catalog includes pdf format with trim sizes and bundled book typefaces', async () => {
    const opts = getExportOptions();
    const pdfOpt = opts.formats.find((f) => f.id === 'pdf');
    assert.ok(pdfOpt, 'Missing pdf entry in export options');
    assert.equal(pdfOpt.mimeType, 'application/pdf');
    const trims = pdfOpt.options.find((o) => o.id === 'trimSize').choices.map((c) => c.id);
    assert.ok(trims.includes('6x9') && trims.includes('5x8') && trims.includes('trade-uk') && trims.includes('a5'));
  });

  await check('English hyphenator inserts valid soft hyphens without breaking short words, acronyms, digraphs, or URLs', async () => {
    assert.equal(hyphenateWord('short'), 'short');
    assert.equal(hyphenateWord('HTML'), 'HTML');
    const hyd = hyphenateWord('hydrographical');
    assert.ok(hyd.includes('\u00AD'), `Expected soft hyphens in ${hyd}`);
    assert.equal(hyd.replace(/\u00AD/g, ''), 'hydrographical');
    // Must not split inside digraphs like `th` or `ch`
    for (const w of ['weather', 'nothing', 'merchant', 'benchmark', 'measurements']) {
      const h = hyphenateWord(w);
      assert.equal(h.replace(/\u00AD/g, ''), w);
      assert.ok(!/(?:t\u00ADh|c\u00ADh|s\u00ADh|p\u00ADh)/i.test(h), `Split digraph in ${w}: ${h}`);
    }
    const line = hyphenateText('Visit https://example.org/extraordinary for extraordinary measurements.');
    assert.ok(line.includes('https://example.org/extraordinary'), 'URL was corrupted by hyphenation');
    assert.ok(line.includes('ex\u00ADtraor'), 'Long prose word was not hyphenated');
  });

  await check('Print PDF (6x9 trade, EB Garamond) renders exact trim MediaBox, recto chapter openings, and footnotes', async () => {
    const res = await exportManuscriptPdf(tmpDir, msId, {
      trimSize: '6x9',
      font: 'EB Garamond',
      publisher: 'Leith Press',
      rectoChapters: true,
    });

    assert.equal(res.filename, 'the-northern-soundings.pdf');
    assert.equal(res.contentType, 'application/pdf');
    assert.equal(res.trimSize, '6x9');
    assert.equal(res.chapterCount, 2);
    assert.equal(res.footnoteCount, 2);
    assert.ok(res.buffer.length > 20000, `PDF unexpectedly small: ${res.buffer.length} bytes`);

    const boxes = parsePdfMediaBoxes(res.buffer);
    assert.equal(boxes.length, res.pageCount, `MediaBox count (${boxes.length}) != reported pageCount (${res.pageCount})`);
    for (const box of boxes) {
      assert.ok(Math.abs(box.w - 432) < 1.5 && Math.abs(box.h - 648) < 1.5, `Expected 6x9in (432x648pt), got ${box.w}x${box.h}`);
    }

    // Every chapter and Bibliography must open on a recto (odd physical page)
    assert.equal(res.chapterStarts.length, 3, `Expected 2 chapters + Bibliography, got ${JSON.stringify(res.chapterStarts)}`);
    assert.equal(res.chapterStarts[0].title, 'Benchmarks', 'Array chapter order was not honored');
    assert.equal(res.chapterStarts[1].title, 'White Paper');
    assert.equal(res.chapterStarts[2].title, 'Bibliography');
    for (const st of res.chapterStarts) {
      assert.equal(st.side, 'recto', `${st.title} opened on ${st.side} instead of recto`);
      assert.equal(st.physicalPage % 2, 1, `${st.title} physicalPage ${st.physicalPage} is not odd`);
    }
  });

  await check('Print PDF supports alternate trim sizes (5x8 pocket trade) and Libertinus Serif without half-title', async () => {
    const res = await exportManuscriptPdf(tmpDir, emptyMs.id, {
      trimSize: '5x8',
      font: 'Libertinus Serif',
      includeHalfTitle: false,
      rectoChapters: false,
    });

    const boxes = parsePdfMediaBoxes(res.buffer);
    assert.equal(boxes.length, 1);
    assert.ok(Math.abs(boxes[0].w - 360) < 1.5 && Math.abs(boxes[0].h - 576) < 1.5, `Expected 5x8in (360x576pt), got ${boxes[0].w}x${boxes[0].h}`);
  });

  await check('Print PDF rejects invalid path traversal manuscript id', async () => {
    await assert.rejects(
      () => exportManuscriptPdf(tmpDir, '../books/w-moby-dick'),
      (err) => err && err.statusCode === 400
    );
  });
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
