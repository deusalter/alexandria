// Unit & index integration tests for discovered chapter headings in books whose stored contents
// are only synthetic page ranges ("Pages 1-40", "Pages 41-80", ...) or a single entry.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive, searchTextsByName } from '../server/archive.mjs';
import { chapterNameAt, collapseLetterspacing, detectBookHeadings, displayHeadingTitle } from '../server/book-headings.mjs';
import { chapterNameAt as uiChapterNameAt } from '../ui/js/found-headings.js';
import { gatherContext } from '../server/agents/knows.mjs';
import { formatPassageCitation } from '../server/export/markdown.mjs';
import { copyQuotationFromReader } from '../server/scholar/quotations.mjs';
import { mendBlockText } from '../server/import/mend-words.mjs';
import { searchArchive } from '../server/search.mjs';
import { addStarter, listStarters } from '../server/starters.mjs';

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL ${name}: ${err?.stack || err}`);
  }
}

const prose = (seed, n = 4) => {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(
      `In the harbour district of ${seed} section ${i + 1}, the tide rose steadily along the timber pilings while the surveyors checked their brass levels and compared the morning depth with the records kept in the boathouse ledger. Nothing moved across the quiet basin except a single lantern swaying on the mooring post as the mist cleared from the upper channel.`
    );
  }
  return out;
};

const makeBlocks = (textId, lines, pageStart = 1) =>
  lines.map((item, i) => {
    const obj = typeof item === 'string' ? { text: item } : item;
    return {
      id: `${textId}:${i + 1}`,
      n: i + 1,
      kind: obj.kind || 'p',
      text: obj.text,
      ...(obj.page != null ? { page: obj.page, pageLabel: String(obj.page) } : { page: pageStart + Math.floor(i / 4), pageLabel: String(pageStart + Math.floor(i / 4)) }),
      ...(obj.strong ? { strong: obj.strong } : {}),
    };
  });

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

console.log('book-headings tests');

await check('letterspace normalization collapses spaced capitals cleanly', async () => {
  assert.equal(collapseLetterspacing('C L A R A'), 'CLARA');
  assert.equal(collapseLetterspacing('T O M A S'), 'TOMAS');
  assert.equal(collapseLetterspacing('M A R Y  A N N'), 'MARY ANN');
  assert.equal(collapseLetterspacing('CLARA'), 'CLARA');
  assert.equal(collapseLetterspacing('A quiet line'), 'A quiet line');
});

await check('invented book 1: repeated names (including letterspaced) across page ranges + cache rebuild + untouched files + search + marks', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-names-'));
  try {
    await ensureArchiveLayout(dir);
    const workId = 'w-harbour-voices';
    const bookDir = path.join(dir, 'books', workId);
    await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });

    // Chapter 4 (ELIAS) starts near the end of Pages 1-40 and continues into Pages 41-80 before NORA starts.
    const ch1Lines = [
      'C L A R A', ...prose('clara-1', 4),
      'T O M A S', ...prose('tomas-1', 4),
      'N O R A', ...prose('nora-1', 4),
      'E L I A S', ...prose('elias-1-part1', 2),
    ];
    const ch2Lines = [
      ...prose('elias-1-part2', 3),
      'CLARA', 'The amber compass rested beside the tide chart in Clara second chapter.', ...prose('clara-2', 3),
      'TOMAS', ...prose('tomas-2', 4),
      'NORA', 'The copper sextant gleamed on the windowsill in Nora second chapter.', ...prose('nora-2', 3),
    ];

    const metaJson = JSON.stringify({
      id: workId,
      title: 'Harbour Voices',
      author: 'Martin Solberg',
      year: 1924,
      language: 'en',
      textIds: ['t-hv-1', 't-hv-2'],
    }, null, 2);
    const ch1Json = JSON.stringify({
      id: 't-hv-1',
      workId,
      n: 1,
      title: 'Pages 1-40',
      short: 'Pages 1-40',
      blocks: makeBlocks('t-hv-1', ch1Lines, 1),
      footnotes: [],
    }, null, 2);
    const ch2Json = JSON.stringify({
      id: 't-hv-2',
      workId,
      n: 2,
      title: 'Pages 41-80',
      short: 'Pages 41-80',
      blocks: makeBlocks('t-hv-2', ch2Lines, 41),
      footnotes: [],
    }, null, 2);

    await fs.writeFile(path.join(bookDir, 'meta.json'), metaJson);
    await fs.writeFile(path.join(bookDir, 'text', '001.json'), ch1Json);
    await fs.writeFile(path.join(bookDir, 'text', '002.json'), ch2Json);

    // Pre-existing mark anchored on block t-hv-1:2 (inside first CLARA chapter).
    const existingMark = {
      id: 'a-keep-1',
      workId,
      textId: 't-hv-1',
      target: 't-hv-1:2',
      start: 7,
      end: 23,
      quote: 'harbour district',
      note: 'Existing margin note',
      kind: 'mark',
      date: '2026-12-28',
    };
    await fs.writeFile(path.join(dir, 'notes', `${workId}.jsonl`), JSON.stringify(existingMark) + '\n');

    const beforeHashes = {
      meta: sha256(await fs.readFile(path.join(bookDir, 'meta.json'))),
      ch1: sha256(await fs.readFile(path.join(bookDir, 'text', '001.json'))),
      ch2: sha256(await fs.readFile(path.join(bookDir, 'text', '002.json'))),
    };

    const archive = await loadArchive(dir);
    const work = archive.works.find((w) => w.id === workId);
    assert.ok(work, 'work loaded');
    assert.ok(Array.isArray(work.foundHeadings), 'foundHeadings cached on work');
    assert.deepEqual(
      work.foundHeadings.map((h) => h.title),
      ['CLARA', 'TOMAS', 'NORA', 'ELIAS', 'CLARA', 'TOMAS', 'NORA'],
      'all 7 headings found with letterspacing normalized'
    );
    assert.equal(work.foundHeadings[0].textId, 't-hv-1');
    assert.equal(work.foundHeadings[0].blockId, 't-hv-1:1');
    assert.equal(work.foundHeadings[4].textId, 't-hv-2');
    assert.equal(work.foundHeadings[4].blockId, 't-hv-2:4');
    // ELIAS crosses from Pages 1-40 into Pages 41-80: its words sum both halves!
    assert.ok(work.foundHeadings[3].words > 200, `ELIAS spans both range files (words=${work.foundHeadings[3].words})`);

    // Stored files MUST remain bit-for-bit untouched!
    assert.equal(sha256(await fs.readFile(path.join(bookDir, 'meta.json'))), beforeHashes.meta, 'meta.json untouched');
    assert.equal(sha256(await fs.readFile(path.join(bookDir, 'text', '001.json'))), beforeHashes.ch1, '001.json untouched');
    assert.equal(sha256(await fs.readFile(path.join(bookDir, 'text', '002.json'))), beforeHashes.ch2, '002.json untouched');

    // Stored text block still keeps exact letterspaced words "C L A R A".
    const rawCh1 = JSON.parse(await fs.readFile(path.join(bookDir, 'text', '001.json'), 'utf8'));
    assert.equal(rawCh1.blocks[0].text, 'C L A R A');
    assert.equal(rawCh1.blocks[0].kind, 'p');

    // Existing mark stays anchored at its exact original textId/target/offsets.
    const mark = archive.annotations.find((a) => a.id === 'a-keep-1');
    assert.ok(mark, 'existing mark preserved');
    assert.equal(mark.textId, 't-hv-1');
    assert.equal(mark.target, 't-hv-1:2');
    assert.equal(mark.start, 7);
    assert.equal(mark.end, 23);

    // Search by chapter name returns both CLARA headings with distinct blockIds (never Pages 1-40).
    const nameHits = await searchTextsByName(dir, 'clara', { limit: 20 });
    assert.equal(nameHits.length, 2, `expected 2 CLARA chapter hits, got ${JSON.stringify(nameHits)}`);
    assert.deepEqual(nameHits.map((h) => h.blockId), ['t-hv-1:1', 't-hv-2:4']);

    // Full-text passage search labels the hit with the found heading, not "Pages 41-80".
    const res = await searchArchive(dir, { q: 'copper sextant', kind: 'passage' });
    assert.ok(res.hits.length >= 1, 'found copper sextant hit');
    assert.equal(res.hits[0].subtitle, 'NORA', `expected NORA subtitle, got ${res.hits[0].subtitle}`);
    assert.equal(res.hits[0].foundHeading, 'NORA');

    // Deleting .alexandria/index.db rebuilds identical foundHeadings from the unchanged book files.
    await fs.rm(path.join(dir, '.alexandria'), { recursive: true, force: true });
    const rebuilt = await loadArchive(dir);
    const rebuiltWork = rebuilt.works.find((w) => w.id === workId);
    assert.deepEqual(rebuiltWork.foundHeadings, work.foundHeadings, 'rebuilt cache matches exactly');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('invented book 2: Roman and Arabic numeral chapters (single entry and page ranges), rejecting printed page numbers', async () => {
  // Single-entry book with Roman numerals I..V
  const romanLines = ['I', ...prose('r1', 4), 'II', ...prose('r2', 4), 'III', ...prose('r3', 4), 'IV', ...prose('r4', 4), 'V', ...prose('r5', 4)];
  const romanFound = detectBookHeadings({
    work: { id: 'w-roman', title: 'Five Letters', author: 'A. Lind' },
    chapters: [{ id: 't-r-1', title: 'Five Letters', blocks: makeBlocks('t-r-1', romanLines, 1) }],
  });
  assert.deepEqual(romanFound.map((h) => h.title), ['I', 'II', 'III', 'IV', 'V']);

  // Page-range book with Arabic numerals 1..4 (NOT matching printed page numbers 10, 20, 30, 40)
  const arabicBlocks = [
    { id: 't-a-1:1', kind: 'p', text: '1', page: 10 }, ...prose('a1', 4).map((t, i) => ({ id: `t-a-1:${i + 2}`, kind: 'p', text: t, page: 10 + i })),
    { id: 't-a-1:6', kind: 'p', text: '2', page: 20 }, ...prose('a2', 4).map((t, i) => ({ id: `t-a-1:${i + 7}`, kind: 'p', text: t, page: 20 + i })),
    { id: 't-a-2:1', kind: 'p', text: '3', page: 30 }, ...prose('a3', 4).map((t, i) => ({ id: `t-a-2:${i + 2}`, kind: 'p', text: t, page: 30 + i })),
    { id: 't-a-2:6', kind: 'p', text: '4', page: 40 }, ...prose('a4', 4).map((t, i) => ({ id: `t-a-2:${i + 7}`, kind: 'p', text: t, page: 40 + i })),
  ];
  const arabicFound = detectBookHeadings({
    work: { id: 'w-arabic', title: 'Four Seasons', author: 'B. Vance' },
    chapters: [
      { id: 't-a-1', title: 'Pages 1-25', blocks: arabicBlocks.slice(0, 10) },
      { id: 't-a-2', title: 'Pages 26-50', blocks: arabicBlocks.slice(10) },
    ],
  });
  assert.deepEqual(arabicFound.map((h) => h.title), ['1', '2', '3', '4']);

  // Negative: Arabic numerals matching printed page numbers 1, 2, 3, 4, 5 MUST be rejected!
  const pageNumBlocks = [];
  for (let p = 1; p <= 6; p++) {
    pageNumBlocks.push({ id: `t-pn-1:${(p - 1) * 4 + 1}`, kind: 'p', text: String(p), page: p });
    for (let k = 0; k < 3; k++) {
      pageNumBlocks.push({ id: `t-pn-1:${(p - 1) * 4 + k + 2}`, kind: 'p', text: prose(`pn-${p}-${k}`, 1)[0], page: p });
    }
  }
  const pageNumFound = detectBookHeadings({
    work: { id: 'w-pn', title: 'Scanned Notes', author: 'C. Roe' },
    chapters: [{ id: 't-pn-1', title: 'Pages 1-40', blocks: pageNumBlocks }],
  });
  assert.deepEqual(pageNumFound, [], 'printed page numbers must not be mistaken for chapters');
});

await check('invented book 3: shouted dialogue in capitals is rejected and keeps page ranges', async () => {
  const shoutLines = [
    ...prose('s1', 3),
    'He leaned over the railing and shouted:',
    'HELP',
    '“Did anyone hear him?” she asked.',
    ...prose('s2', 3),
    '“Put the oar down!”',
    'STOP',
    '“Not another step,” the watchman warned.',
    ...prose('s3', 3),
    'She cried across the yard:',
    'CLARA',
    'He turned back at the gate.',
    ...prose('s4', 3),
    'WAIT!',
    ...prose('s5', 3),
    'NO',
    ...prose('s6', 3),
    'FIRE',
    ...prose('s7', 3),
  ];
  const found = detectBookHeadings({
    work: { id: 'w-shout', title: 'Night Watch', author: 'D. Hale' },
    chapters: [
      { id: 't-sh-1', title: 'Pages 1-40', blocks: makeBlocks('t-sh-1', shoutLines.slice(0, 15), 1) },
      { id: 't-sh-2', title: 'Pages 41-80', blocks: makeBlocks('t-sh-2', shoutLines.slice(15), 41) },
    ],
  });
  assert.deepEqual(found, [], 'shouted dialogue must not produce chapter headings');
});

await check('invented book 4: running titles on every page are rejected and keep page ranges', async () => {
  // Case A: book title & author alternating as verso/recto running headers on consecutive pages
  const runA = [];
  for (let p = 1; p <= 12; p++) {
    runA.push({ text: p % 2 === 1 ? 'THE SEA ROAD' : 'EVELYN HARPER', page: p });
    for (const para of prose(`run-a-${p}`, 3)) runA.push({ text: para, page: p });
  }
  const foundA = detectBookHeadings({
    work: { id: 'w-run-a', title: 'The Sea Road', author: 'Evelyn Harper' },
    chapters: [{ id: 't-ra-1', title: 'Pages 1-40', blocks: makeBlocks('t-ra-1', runA, 1) }],
  });
  assert.deepEqual(foundA, [], 'title/author running headers must be rejected');

  // Case B: unrelated running title repeating at the top of every page (or alternating verso/recto)
  const runB = [];
  for (let p = 1; p <= 12; p++) {
    runB.push({ text: p % 2 === 1 ? 'NORTHERN CHRONICLES' : 'WINTER PASSAGE', page: p });
    for (const para of prose(`run-b-${p}`, 3)) runB.push({ text: para, page: p });
  }
  const foundB = detectBookHeadings({
    work: { id: 'w-run-b', title: 'Collected Annals', author: 'R. Shaw' },
    chapters: [{ id: 't-rb-1', title: 'Pages 1-40', blocks: makeBlocks('t-rb-1', runB, 1) }],
  });
  assert.deepEqual(foundB, [], 'per-page alternating running headers must be rejected');

  // Case C: single repeating running title with no page metadata
  const runC = [];
  for (let p = 1; p <= 8; p++) {
    runC.push('NORTHERN CHRONICLES');
    runC.push(...prose(`run-c-${p}`, 3));
  }
  const foundC = detectBookHeadings({
    work: { id: 'w-run-c', title: 'Collected Annals', author: 'R. Shaw' },
    chapters: [{ id: 't-rc-1', title: 'Pages 1-40', blocks: makeBlocks('t-rc-1', runC, 1).map(({ page, pageLabel, ...b }) => b) }],
  });
  assert.deepEqual(foundC, [], 'single identical repeating running header must be rejected');
});

await check('unconvincing cases: fewer than 3 headings or many short stub chapters keep page ranges', async () => {
  // Only 2 headings -> rejected
  const twoFound = detectBookHeadings({
    work: { id: 'w-two', title: 'Short Pair', author: 'E. Fox' },
    chapters: [{ id: 't-two-1', title: 'Pages 1-40', blocks: makeBlocks('t-two-1', ['CLARA', ...prose('t1', 5), 'TOMAS', ...prose('t2', 5)], 1) }],
  });
  assert.deepEqual(twoFound, [], 'fewer than 3 headings must be rejected');

  // Many very short chapters (1 short line each) -> rejected
  const stubLines = [
    'CLARA', 'She walked home.',
    'TOMAS', 'He closed the door.',
    'NORA', 'The bell rang once.',
    'ELIAS', 'Rain fell on the slate.',
    'CLARA', ...prose('only-one-real', 4),
  ];
  const stubFound = detectBookHeadings({
    work: { id: 'w-stub', title: 'Brief Notes', author: 'E. Fox' },
    chapters: [{ id: 't-st-1', title: 'Pages 1-40', blocks: makeBlocks('t-st-1', stubLines, 1) }],
  });
  assert.deepEqual(stubFound, [], 'repeated tiny stub sections must be rejected');
});

await check('Shape A: PDF novel with book-title front entry, imprint lines, back entry, and mixed heading/letterspaced speaker chapters + agent context', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-shape-a-'));
  try {
    await ensureArchiveLayout(dir);
    const workId = 'w-ferry-years';
    const bookDir = path.join(dir, 'books', workId);
    await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });

    const frontLines = [
      { kind: 'h', text: 'THE FERRY YEARS', page: 1 },
      { kind: 'p', text: 'AVAILABLE FROM HARBOUR PRESS', page: 2 },
      { kind: 'p', text: 'ISBN 978-0-123456-78-9', page: 2 },
      { kind: 'p', text: "PUBLISHER'S NOTE", page: 2 },
      { kind: 'p', text: 'HARBOUR PRESS', page: 2 },
      { kind: 'p', text: 'First published in 1929. All rights reserved. Printed in Great Britain.', page: 2 },
    ];
    const r1Lines = [
      { kind: 'h', text: 'MARA', page: 5 },
      ...prose('mara-a', 5).map((t, i) => ({ kind: 'p', text: t, page: 5 + i })),
      { kind: 'p', text: 'J O N A S', page: 14 },
      ...prose('jonas-a', 5).map((t, i) => ({ kind: 'p', text: t, page: 14 + i })),
      { kind: 'h', text: 'ELENA', page: 24 },
      ...prose('elena-a', 5).map((t, i) => ({ kind: 'p', text: t, page: 24 + i })),
    ];
    const r2Lines = [
      { kind: 'p', text: 'M A R A', page: 41 },
      { kind: 'p', text: 'The brass ferry bell sounded twice across the fog-bound slipway in Mara second chapter.', page: 41 },
      ...prose('mara-b', 4).map((t, i) => ({ kind: 'p', text: t, page: 42 + i })),
      { kind: 'h', text: 'JONAS', page: 54 },
      ...prose('jonas-b', 5).map((t, i) => ({ kind: 'p', text: t, page: 54 + i })),
      { kind: 'p', text: 'E L E N A', page: 68 },
      ...prose('elena-b', 5).map((t, i) => ({ kind: 'p', text: t, page: 68 + i })),
    ];
    const backLines = [
      { kind: 'p', text: 'About the author: Martin Solberg lived on the coast.', page: 82 },
    ];

    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: workId,
      title: 'The Ferry Years',
      author: 'Martin Solberg',
      year: 1929,
      language: 'en',
      textIds: ['t-fy-0', 't-fy-1', 't-fy-2', 't-fy-3'],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '001.json'), JSON.stringify({
      id: 't-fy-0', workId, n: 1, title: 'The Ferry Years', short: 'The Ferry Years',
      blocks: makeBlocks('t-fy-0', frontLines, 1), footnotes: [],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '002.json'), JSON.stringify({
      id: 't-fy-1', workId, n: 2, title: 'Pages 1\u201340', short: 'Pages 1\u201340',
      blocks: makeBlocks('t-fy-1', r1Lines, 5), footnotes: [],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '003.json'), JSON.stringify({
      id: 't-fy-2', workId, n: 3, title: 'Pages 41\u201380', short: 'Pages 41\u201380',
      blocks: makeBlocks('t-fy-2', r2Lines, 41), footnotes: [],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '004.json'), JSON.stringify({
      id: 't-fy-3', workId, n: 4, title: 'About the author', short: 'About the author',
      blocks: makeBlocks('t-fy-3', backLines, 82), footnotes: [],
    }, null, 2));

    const archive = await loadArchive(dir);
    const work = archive.works.find((w) => w.id === workId);
    assert.ok(work?.foundHeadings?.length, 'Shape A foundHeadings discovered');
    assert.deepEqual(
      work.foundHeadings.map((h) => h.title),
      ['The Ferry Years', 'MARA', 'JONAS', 'ELENA', 'MARA', 'JONAS', 'ELENA'],
      'one opening book-title entry + all 6 real chapters, zero imprint lines'
    );
    assert.equal(work.foundHeadings[0].opening, true, 'first entry is marked opening');
    assert.equal(work.foundHeadings[1].opening, undefined, 'real chapters are not opening');

    // Passage search uses found heading MARA, never "Pages 41–80".
    const res = await searchArchive(dir, { q: 'brass ferry bell', kind: 'passage' });
    assert.ok(res.hits.length >= 1, 'found brass ferry bell');
    assert.equal(res.hits[0].subtitle, 'MARA');

    // Agent context tells the agent "Mara" (never "Pages 41–80") and stops chaptersUpToHorizon at the horizon!
    const ctx = await gatherContext(dir, {
      anchor: { workId, textId: 't-fy-2', block: 't-fy-2:2', quote: 'brass ferry bell' },
      prompt: 'What does the bell signal here?',
      mode: 'ask',
    });
    assert.equal(ctx.anchorChapTitle, 'Mara', `expected agent anchorChapTitle "Mara", got ${ctx.anchorChapTitle}`);
    assert.ok(!/Pages\s+41/i.test(ctx.title || ''), `agent title must not contain page range: ${ctx.title}`);
    assert.deepEqual(
      ctx.chaptersUpToHorizon.map((c) => c.title),
      ['The Ferry Years', 'Mara', 'Jonas', 'Elena', 'Mara'],
      'agent chaptersUpToHorizon stops strictly at current chapter without leaking later Jonas/Elena'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('Shape B: single-entry EPUB with standalone dates + APPENDIX, diary dates, negative letter dates in chaptered books, and agent context', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-shape-b-'));
  try {
    await ensureArchiveLayout(dir);
    const workId = 'w-april-chronicle';
    const bookDir = path.join(dir, 'books', workId);
    await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });

    const singleLines = [
      'April 7, 1928', ...prose('apr7', 8),
      'June 2, 1910', 'The silver pocket watch ticked loudly against the cedar desk in the June entry.', ...prose('jun2', 8),
      'April 6, 1928', ...prose('apr6', 8),
      'APPENDIX', ...prose('appx', 8),
    ];

    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: workId,
      title: 'April Chronicle',
      author: 'S. Lindholm',
      year: 1929,
      language: 'en',
      textIds: ['t-ac-1'],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '001.json'), JSON.stringify({
      id: 't-ac-1', workId, n: 1, title: 'Section 1', short: 'Section 1',
      blocks: makeBlocks('t-ac-1', singleLines, 1), footnotes: [],
    }, null, 2));

    const archive = await loadArchive(dir);
    const work = archive.works.find((w) => w.id === workId);
    assert.deepEqual(
      work.foundHeadings.map((h) => h.title),
      ['April 7, 1928', 'June 2, 1910', 'April 6, 1928', 'Appendix'],
      'all three date parts + Appendix discovered in single-entry EPUB with consistent case'
    );

    // Search labels hit with "June 2, 1910", never "Section 1".
    const res = await searchArchive(dir, { q: 'silver pocket watch', kind: 'passage' });
    assert.ok(res.hits.length >= 1);
    assert.equal(res.hits[0].subtitle, 'June 2, 1910');

    // Agent context knows we are in "June 2, 1910" (never "Section 1") and hides later parts.
    const ctx = await gatherContext(dir, {
      anchor: { workId, textId: 't-ac-1', block: 't-ac-1:11', quote: 'silver pocket watch' },
      prompt: 'Why does the watch matter here?',
      mode: 'ask',
    });
    assert.equal(ctx.anchorChapTitle, 'June 2, 1910');
    assert.ok(!/Section 1/i.test(ctx.title || ''), `agent title must not say Section 1: ${ctx.title}`);
    assert.deepEqual(
      ctx.chaptersUpToHorizon.map((c) => c.title),
      ['April 7, 1928', 'June 2, 1910'],
      'horizon hides April 6, 1928 and Appendix'
    );

    // Diary/letter date shape ("Tuesday, 4 March") in a single-entry book
    const diaryLines = [
      'Tuesday, 4 March', ...prose('d1', 8),
      'Thursday, 6 March', ...prose('d2', 8),
      'Sunday, 9 March', ...prose('d3', 8),
    ];
    const diaryFound = detectBookHeadings({
      work: { id: 'w-diary', title: 'Winter Journal', author: 'H. Meyer' },
      chapters: [{ id: 't-d-1', title: 'Section 1', blocks: makeBlocks('t-d-1', diaryLines, 1) }],
    });
    assert.deepEqual(diaryFound.map((h) => h.title), ['Tuesday, 4 March', 'Thursday, 6 March', 'Sunday, 9 March']);

    // Negative 1: dates over letters inside a book that already has stored chapters -> returns []
    const chapteredDates = detectBookHeadings({
      work: { id: 'w-ch-dates', title: 'Letters Home', author: 'E. Ward' },
      chapters: [
        { id: 't-cd-1', title: 'Chapter 1', blocks: makeBlocks('t-cd-1', ['April 7, 1928', ...prose('l1', 6)], 1) },
        { id: 't-cd-2', title: 'Chapter 2', blocks: makeBlocks('t-cd-2', ['June 2, 1910', ...prose('l2', 6)], 10) },
        { id: 't-cd-3', title: 'Chapter 3', blocks: makeBlocks('t-cd-3', ['April 6, 1928', ...prose('l3', 6)], 20) },
      ],
    });
    assert.deepEqual(chapteredDates, [], 'dates inside a book with real chapters must not trigger heading detection');

    // Negative 2: dates over letters inside a single-entry book that already has explicit chapters -> explicit chapters win, dates stay text
    const singleWithChaptersAndLetters = [
      'Chapter I', ...prose('c1a', 4), 'April 7, 1928', ...prose('c1b', 4), 'April 8, 1928', ...prose('c1c', 4),
      'Chapter II', ...prose('c2a', 4), 'May 1, 1928', ...prose('c2b', 4), 'May 2, 1928', ...prose('c2c', 4),
      'Chapter III', ...prose('c3a', 4), 'June 1, 1928', ...prose('c3b', 4), 'June 2, 1928', ...prose('c3c', 4),
    ];
    const chapWins = detectBookHeadings({
      work: { id: 'w-mix', title: 'Mixed Letters', author: 'E. Ward' },
      chapters: [{ id: 't-m-1', title: 'Section 1', blocks: makeBlocks('t-m-1', singleWithChaptersAndLetters, 1) }],
    });
    assert.deepEqual(chapWins.map((h) => h.title), ['Chapter I', 'Chapter II', 'Chapter III'], 'explicit chapters must beat dated letters inside them');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('Shape C: small-prefix ALL-CAPS ("MacHERON", "McBRIDE", "DeVRIES", "LaRUE", "O\'HARA"), spaced "O R I N" between dialogue at page top, and consistent case', async () => {
  // 1. ALL-CAPS speaker novel with small-prefix plain-paragraph headings at page tops + "O R I N" at page top between dialogue lines
  const lines = [
    { kind: 'h', text: 'ORIN', page: 1 },
    ...prose('orin-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
    { kind: 'p', text: 'MacHERON', page: 8 },
    ...prose('macheron-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 8 + i })),
    { kind: 'p', text: 'McBRIDE', page: 16 },
    ...prose('mcbride-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 16 + i })),
    { kind: 'p', text: 'DeVRIES', page: 24 },
    ...prose('devries-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 24 + i })),
    { kind: 'p', text: 'LaRUE', page: 32 },
    ...prose('larue-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 32 + i })),
    { kind: 'p', text: "O'HARA", page: 40 },
    ...prose('ohara-1', 4).map((t, i) => ({ kind: 'p', text: t, page: 40 + i })),
    // Page 44 ends with a short line of speech; page 45 opens with spaced "O R I N" followed by speech!
    { kind: 'p', text: '“We leave before daylight.”', page: 44 },
    { kind: 'p', text: 'O R I N', page: 45 },
    { kind: 'p', text: '“Bring the oilskin,” she said.', page: 45 },
    ...prose('orin-2', 5).map((t, i) => ({ kind: 'p', text: t, page: 45 + i })),
    // Negative 1: an UNKNOWN name between two lines of dialogue at page top must NOT be rescued
    { kind: 'p', text: '“Did you hear him?”', page: 52 },
    { kind: 'p', text: 'B R A M', page: 53 },
    { kind: 'p', text: '“Not a word,” she answered.', page: 53 },
    // Negative 2: known name shouted MID-PAGE (not at page top) between two lines of dialogue must NOT be rescued
    { kind: 'p', text: '“Look out!”', page: 54 },
    { kind: 'p', text: 'O R I N', page: 54 },
    { kind: 'p', text: '“Step back from the rail!”', page: 54 },
    ...prose('orin-2-tail', 3).map((t, i) => ({ kind: 'p', text: t, page: 54 + i })),
  ];
  const found = detectBookHeadings({
    work: { id: 'w-prefixed', title: 'The Salt Wharf', author: 'A. Ross' },
    chapters: [
      { id: 't-sw-1', title: 'Pages 1\u201330', blocks: makeBlocks('t-sw-1', lines.slice(0, 24), 1) },
      { id: 't-sw-2', title: 'Pages 31\u201360', blocks: makeBlocks('t-sw-2', lines.slice(24), 32) },
    ],
  });
  assert.deepEqual(
    found.map((h) => h.title),
    ['ORIN', 'MacHERON', 'McBRIDE', 'DeVRIES', 'LaRUE', "O'HARA", 'ORIN'],
    'all small-prefix caps and page-top known spaced "O R I N" between dialogue are found, while unknown/mid-page dialogue names stay out'
  );
  // Display formatting keeps one consistent case across all of them ("Orin", "MacHeron", "McBride", ...).
  assert.deepEqual(
    found.map((h) => displayHeadingTitle(h.title)),
    ['Orin', 'MacHeron', 'McBride', 'DeVries', 'LaRue', "O'Hara", 'Orin']
  );

  // 2. Mixed/Title-Case heading-block novel + spaced "O R I N" at page top between dialogue + "MacHERON" at page top -> all shown in ONE case!
  const mixedLines = [
    { kind: 'h', text: 'Orin', page: 1 },
    ...prose('m-orin-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
    { kind: 'h', text: 'Mara', page: 8 },
    ...prose('m-mara-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 8 + i })),
    { kind: 'h', text: 'Jonas', page: 16 },
    ...prose('m-jonas-1', 4).map((t, i) => ({ kind: 'p', text: t, page: 16 + i })),
    { kind: 'p', text: '“Stay on the ferry.”', page: 22 },
    { kind: 'p', text: 'O R I N', page: 23 },
    { kind: 'p', text: '“I will,” he said.', page: 23 },
    ...prose('m-orin-2', 5).map((t, i) => ({ kind: 'p', text: t, page: 23 + i })),
    { kind: 'p', text: 'MacHERON', page: 30 },
    ...prose('m-mac-1', 5).map((t, i) => ({ kind: 'p', text: t, page: 30 + i })),
  ];
  const mixedFound = detectBookHeadings({
    work: { id: 'w-mixed-voices', title: 'Mixed Voices', author: 'A. Ross' },
    chapters: [{ id: 't-mv-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-mv-1', mixedLines, 1) }],
  });
  assert.deepEqual(
    mixedFound.map((h) => h.title),
    ['Orin', 'Mara', 'Jonas', 'Orin', 'MacHeron'],
    'spaced "O R I N" and "MacHERON" adopt the same Title Case as the other headings in the book'
  );

  // 3. Multi-space single letters ("O  R  I  N") and prefixed spaced ("Mac H E R O N") collapse cleanly
  assert.equal(collapseLetterspacing('O  R  I  N'), 'ORIN');
  assert.equal(collapseLetterspacing('Mac H E R O N'), 'MacHERON');
});

await check('review mends: privacy exclusion on heading block, imprint-prefix chapter titles, closing THE END/FINIS, half title, mid-page La BELLE/De LUXE/Le MONDE, and 60-chapter novel with single-appearance speakers', async () => {
  // 1. Privacy exclusion on a heading block never leaks its words into any agent context label or chapter list
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-priv-'));
  try {
    await ensureArchiveLayout(dir);
    const workId = 'w-priv-voices';
    const bookDir = path.join(dir, 'books', workId);
    await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
    await fs.mkdir(path.join(dir, 'privacy'), { recursive: true });

    const r1 = [
      'ALDEN', ...prose('p-alden', 4),
      'BRIGID', ...prose('p-brigid', 4),
      'QUINTUS', 'The bronze barometer hung beside the chart table in the closed chapter.', ...prose('p-quintus', 3),
    ];
    const r2 = [
      'SABLE', 'The bronze barometer was mentioned again beside the quay.', ...prose('p-sable', 4),
      'ALDEN', ...prose('p-alden-2', 4),
      'BRIGID', ...prose('p-brigid-2', 4),
    ];
    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: workId, title: 'Harbour Watch', author: 'E. Lind', year: 1931, language: 'en',
      textIds: ['t-pw-1', 't-pw-2'],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '001.json'), JSON.stringify({
      id: 't-pw-1', workId, n: 1, title: 'Pages 1\u201340', short: 'Pages 1\u201340',
      blocks: makeBlocks('t-pw-1', r1, 1), footnotes: [],
    }, null, 2));
    await fs.writeFile(path.join(bookDir, 'text', '002.json'), JSON.stringify({
      id: 't-pw-2', workId, n: 2, title: 'Pages 41\u201380', short: 'Pages 41\u201380',
      blocks: makeBlocks('t-pw-2', r2, 41), footnotes: [],
    }, null, 2));

    // Mark the QUINTUS heading block (t-pw-1:11) private.
    await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({
      version: 1,
      updated: '2026-12-30T00:00:00.000Z',
      items: [{ ref: 't-pw-1:11', kind: 'block', label: 'Private heading', added: '2026-12-30' }],
    }, null, 2));

    // Context anchored inside QUINTUS chapter itself -> falls back to stored "Pages 1–40", never "Quintus".
    const insideCtx = await gatherContext(dir, {
      anchor: { workId, textId: 't-pw-1', block: 't-pw-1:12', quote: 'bronze barometer' },
      prompt: 'What is the barometer here?',
      mode: 'ask',
    });
    assert.ok(!/quintus/i.test(insideCtx.anchorChapTitle), `excluded heading leaked in anchorChapTitle: ${insideCtx.anchorChapTitle}`);
    assert.ok(!/quintus/i.test(insideCtx.title || ''), `excluded heading leaked in title: ${insideCtx.title}`);
    assert.ok(!insideCtx.chaptersUpToHorizon.some((c) => /quintus/i.test(c.title)), 'excluded heading leaked in chaptersUpToHorizon');
    assert.ok(!insideCtx.contextItems.some((it) => /quintus/i.test(`${it.title || ''} ${it.chapterTitle || ''} ${it.place || ''}`)), 'excluded heading leaked in contextItems');

    // Context anchored later in Pages 41-80 pulling earlier hits from t-pw-1 -> never leaks "Quintus".
    const laterCtx = await gatherContext(dir, {
      anchor: { workId, textId: 't-pw-2', block: 't-pw-2:2', quote: 'bronze barometer' },
      prompt: 'Where was the bronze barometer seen earlier?',
      mode: 'ask',
    });
    assert.ok(!laterCtx.chaptersUpToHorizon.some((c) => /quintus/i.test(c.title)), 'later chaptersUpToHorizon leaked Quintus');
    assert.ok(!laterCtx.contextItems.some((it) => /quintus/i.test(`${it.title || ''} ${it.chapterTitle || ''} ${it.place || ''}`)), 'later contextItems leaked Quintus');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }

  // 2. Chapters titled like the beginning of an imprint line ("SET IN STONE", "A NOVEL IDEA") stay chapters,
  // while frontmatter "A NOVEL", half-title on page 1, and closing "T H E  E N D" / "F I N I S" are ignored.
  const imprintChapLines = [
    { kind: 'p', text: 'HARBOUR EDITIONS', page: 1 },
    { kind: 'p', text: 'A NOVEL', page: 1 },
    { kind: 'p', text: 'SET IN STONE', page: 3 }, ...prose('set-stone', 5).map((t, i) => ({ kind: 'p', text: t, page: 3 + i })),
    { kind: 'p', text: 'A NOVEL IDEA', page: 10 }, ...prose('novel-idea', 5).map((t, i) => ({ kind: 'p', text: t, page: 10 + i })),
    { kind: 'p', text: 'HIGH WATER', page: 17 }, ...prose('high-water', 5).map((t, i) => ({ kind: 'p', text: t, page: 17 + i })),
    { kind: 'p', text: 'T H E  E N D', page: 23 },
  ];
  const imprintFound = detectBookHeadings({
    work: { id: 'w-imprint-titles', title: 'Stone and Tide', author: 'A. Wren' },
    chapters: [{ id: 't-it-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-it-1', imprintChapLines, 1) }],
  });
  assert.deepEqual(
    imprintFound.map((h) => h.title),
    ['Stone and Tide', 'SET IN STONE', 'A NOVEL IDEA', 'HIGH WATER'],
    'SET IN STONE and A NOVEL IDEA stay chapters while half-title/A NOVEL become one opening entry and T H E  E N D is excluded'
  );

  // 3. Unknown spaced name at page top in a heading-block book is NOT rescued, and mid-page La BELLE / De LUXE / Le MONDE are NOT headings.
  const guardedLines = [
    { kind: 'h', text: 'Orin', page: 1 },
    ...prose('g-o1', 3).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
    { kind: 'p', text: 'La BELLE', page: 3 },
    ...prose('g-o1b', 3).map((t, i) => ({ kind: 'p', text: t, page: 3 + i })),
    { kind: 'h', text: 'Mara', page: 8 },
    ...prose('g-m1', 3).map((t, i) => ({ kind: 'p', text: t, page: 8 + i })),
    { kind: 'p', text: 'De LUXE', page: 10 },
    ...prose('g-m1b', 3).map((t, i) => ({ kind: 'p', text: t, page: 10 + i })),
    { kind: 'h', text: 'Jonas', page: 15 },
    ...prose('g-j1', 3).map((t, i) => ({ kind: 'p', text: t, page: 15 + i })),
    { kind: 'p', text: 'Le MONDE', page: 17 },
    ...prose('g-j1b', 3).map((t, i) => ({ kind: 'p', text: t, page: 17 + i })),
    { kind: 'p', text: 'K E L V I N', page: 22 },
    ...prose('g-u1', 5).map((t, i) => ({ kind: 'p', text: t, page: 22 + i })),
  ];
  const guardedFound = detectBookHeadings({
    work: { id: 'w-guarded', title: 'Guarded Voices', author: 'A. Wren' },
    chapters: [{ id: 't-gv-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-gv-1', guardedLines, 1) }],
  });
  assert.deepEqual(
    guardedFound.map((h) => h.title),
    ['Orin', 'Mara', 'Jonas'],
    'mid-page La BELLE/De LUXE/Le MONDE and unknown page-top spaced name stay out of heading-block chapters'
  );

  // Also test a caps-only book (no heading blocks) with mid-page La BELLE / De LUXE / Le MONDE: none become chapters.
  const midPageCapsLines = [
    ...prose('mp-1', 3).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
    { kind: 'p', text: 'La BELLE', page: 3 },
    ...prose('mp-2', 3).map((t, i) => ({ kind: 'p', text: t, page: 3 + i })),
    { kind: 'p', text: 'De LUXE', page: 5 },
    ...prose('mp-3', 3).map((t, i) => ({ kind: 'p', text: t, page: 5 + i })),
    { kind: 'p', text: 'Le MONDE', page: 7 },
    ...prose('mp-4', 3).map((t, i) => ({ kind: 'p', text: t, page: 7 + i })),
  ];
  const midPageCapsFound = detectBookHeadings({
    work: { id: 'w-mid-caps', title: 'Midpage Notes', author: 'A. Wren' },
    chapters: [{ id: 't-mc-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-mc-1', midPageCapsLines, 1) }],
  });
  assert.deepEqual(midPageCapsFound, [], 'mid-page La BELLE / De LUXE / Le MONDE alone never become chapters');

  // 4. Sixty-chapter multi-voice novel: one speaker has 20 chapters, several appear once each (plus MacHERON at page top and FINIS at end) -> every chapter found.
  const sixtySpeakers = [
    ...Array.from({ length: 20 }, () => 'MARA'),
    ...Array.from({ length: 15 }, () => 'JONAS'),
    ...Array.from({ length: 15 }, () => 'ORIN'),
    'ELENA', 'TOMAS', 'CORA', 'HUGO', 'VERA', 'NILS', 'GRETA', 'SABLE', 'MacHERON', 'ASTRID',
  ];
  // Interleave so single-appearance speakers sit among repeating speakers across 6 page ranges.
  const interleaved = [];
  for (let i = 0; i < 20; i++) {
    interleaved.push(sixtySpeakers[i]);
    if (i < 15) interleaved.push(sixtySpeakers[20 + i]);
    if (i < 15) interleaved.push(sixtySpeakers[35 + i]);
    if (i < 10) interleaved.push(sixtySpeakers[50 + i]);
  }
  const sixtyBlocks = [];
  let pg = 1;
  for (let i = 0; i < interleaved.length; i++) {
    const sp = interleaved[i];
    sixtyBlocks.push({ kind: i % 3 === 0 ? 'h' : 'p', text: sp === 'ORIN' && i % 2 === 1 ? 'O R I N' : sp, page: pg });
    for (const p of prose(`s60-${i}`, 3)) sixtyBlocks.push({ kind: 'p', text: p, page: pg });
    pg += 4;
  }
  sixtyBlocks.push({ kind: 'p', text: 'F I N I S', page: pg });
  const sixtyChapters = [];
  const chunkSz = Math.ceil(sixtyBlocks.length / 6);
  for (let c = 0; c < 6; c++) {
    const slice = sixtyBlocks.slice(c * chunkSz, (c + 1) * chunkSz);
    const id = `t-s60-${c + 1}`;
    sixtyChapters.push({ id, title: `Pages ${c * 40 + 1}\u2013${(c + 1) * 40}`, blocks: makeBlocks(id, slice, c * 40 + 1) });
  }
  const sixtyFound = detectBookHeadings({
    work: { id: 'w-sixty', title: 'Sixty Voices', author: 'M. Solberg' },
    chapters: sixtyChapters,
  });
  assert.equal(sixtyFound.length, 60, `expected all 60 chapters (including single-appearance speakers), got ${sixtyFound.length}`);
  assert.deepEqual(sixtyFound.map((h) => h.title), interleaved, 'every single one of the 60 chapters matched in order without FINIS');
});

await check('play speaker names (HAMLET, HORATIO) and lone uppercase lines (SALT, NOTICE) are not taken for chapters, and "M A R Y  A N N" keeps its word space through mend-words', async () => {
  // 1. Play without kind: 'drama' — single-block speeches & stage directions
  const speech = (who) => `${who} spoke at length across the battlements, recounting how the watchmen had seen the cold mist rise over the moat and the guards whisper beneath the parapet while the bells of Elsinore struck the midnight hour and nobody dared stir until the dawn broke grey over the eastern wall of the castle.`;
  const playLines = [
    '[Enter Bernardo and Francisco.]',
    'HAMLET', speech('Hamlet'),
    'HORATIO', speech('Horatio'),
    '[Enter Ghost.]',
    'MARCELLUS', speech('Marcellus'),
    'HAMLET', speech('Hamlet again'),
    'HORATIO', speech('Horatio again'),
    'Exit.',
  ];
  const playFound = detectBookHeadings({
    work: { id: 'w-play', title: 'Tragedy of the Rampart', author: 'W. Quill' },
    chapters: [{ id: 't-pl-1', title: 'Pages 1-40', blocks: makeBlocks('t-pl-1', playLines, 1) }],
  });
  assert.deepEqual(playFound, [], 'play speaker names must not become chapters');

  // 2. Play with ACT headings AND many speaker names -> ACT headings win, speaker names ignored
  const actPlayLines = [
    'ACT I',
    'HAMLET', ...prose('act1-h', 2),
    'HORATIO', ...prose('act1-ho', 2),
    'MARCELLUS', ...prose('act1-m', 2),
    'ACT II',
    'HAMLET', ...prose('act2-h', 2),
    'HORATIO', ...prose('act2-ho', 2),
    'MARCELLUS', ...prose('act2-m', 2),
    'ACT III',
    'HAMLET', ...prose('act3-h', 2),
    'HORATIO', ...prose('act3-ho', 2),
    'MARCELLUS', ...prose('act3-m', 2),
  ];
  const actFound = detectBookHeadings({
    work: { id: 'w-act-play', title: 'Three Acts', author: 'W. Quill' },
    chapters: [{ id: 't-ap-1', title: 'Pages 1-40', blocks: makeBlocks('t-ap-1', actPlayLines, 1) }],
  });
  assert.deepEqual(actFound.map((h) => h.title), ['ACT I', 'ACT II', 'ACT III'], 'ACT headings win over speaker cues');

  // 3. Incidental lone uppercase signs/labels ("SALT", "NOTICE", "CLOSED", "HARBOUR OFFICE") mid-page in prose
  const signLines = [
    ...prose('p1', 5),
    'On the tin canister stood a single stenciled word.',
    { text: 'SALT', page: 3 },
    ...prose('p2', 5),
    'Nailed to the boathouse door was a weathered placard.',
    { text: 'NOTICE', page: 7 },
    ...prose('p3', 5),
    'Across the shuttered window hung a faded card.',
    { text: 'CLOSED', page: 11 },
    ...prose('p4', 5),
    'Above the stone archway was carved the name of the depot.',
    { text: 'CUSTOMS HOUSE', page: 15 },
    ...prose('p5', 5),
  ];
  const signFound = detectBookHeadings({
    work: { id: 'w-signs', title: 'Harbour Tales', author: 'M. Reed' },
    chapters: [
      { id: 't-sg-1', title: 'Pages 1-20', blocks: makeBlocks('t-sg-1', signLines, 1) },
    ],
  });
  assert.deepEqual(signFound, [], 'incidental lone uppercase signs/labels must not become chapters');

  // 4. Letterspaced two-word name "M A R Y  A N N" keeps its double space through mendBlockText -> "MARY ANN" (not "MARYANN")
  const mended = mendBlockText('M A R Y  A N N', {
    isEnglish: true,
    keepPunctSpace: false,
    bookWords: new Map(),
    bookHyphenated: new Map(),
    dict: { word: () => false, hyphenated: () => false, hasSyllableBreak: () => false },
  });
  assert.equal(mended.text, 'M A R Y  A N N', 'mendBlockText must preserve word-separating double space in letterspaced caps');
  assert.equal(collapseLetterspacing(mended.text), 'MARY ANN', 'collapseLetterspacing produces MARY ANN, not MARYANN');
});

await check('review follow-ups: Enter prose, short play-within-novel, verse poems, SALT/SUGAR/FLOUR essays, unique mid-page headings, late-opening headings, one-paragraph chapters, and prefixed signs atop heading-block pages', async () => {
  // 1a. Ordinary paragraphs starting "Enter the..." / "Enter any..." never turn off a novel's chapters
  const enterProseLines = [
    'MARA', 'Enter the new year, and the harbour ice already groans against the pilings before the tide turns toward the channel.', ...prose('ep-m1', 3),
    'ORIN', 'Enter any of those houses along the quay and you will smell pine resin, wet wool, and salt dried into the floorboards.', ...prose('ep-o1', 3),
    'TOBIN', ...prose('ep-t1', 4),
    'MARA', ...prose('ep-m2', 4),
    'ORIN', ...prose('ep-o2', 4),
    'TOBIN', ...prose('ep-t2', 4),
  ];
  const enterProseFound = detectBookHeadings({
    work: { id: 'w-enter-prose', title: 'Winter Quay', author: 'E. Lind' },
    chapters: [
      { id: 't-ep-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-ep-1', enterProseLines.slice(0, 15), 1) },
      { id: 't-ep-2', title: 'Pages 41\u201380', blocks: makeBlocks('t-ep-2', enterProseLines.slice(15), 41) },
    ],
  });
  assert.deepEqual(
    enterProseFound.map((h) => h.title),
    ['MARA', 'ORIN', 'TOBIN', 'MARA', 'ORIN', 'TOBIN'],
    'ordinary "Enter the..." / "Enter any..." paragraphs must not switch off chapters'
  );

  // 1b. A short play-within-a-novel scene ("Enter MARA with a lamp.", "Exit.") must not switch off chapters
  const sceneInNovelLines = [
    'MARA', ...prose('sn-m1', 4),
    'ORIN', 'Enter MARA with a lamp.', ...prose('sn-o1', 3), 'Exit.',
    'TOBIN', ...prose('sn-t1', 4),
    'MARA', ...prose('sn-m2', 4),
    'ORIN', ...prose('sn-o2', 4),
    'TOBIN', ...prose('sn-t2', 4),
  ];
  const sceneInNovelFound = detectBookHeadings({
    work: { id: 'w-scene-novel', title: 'The Lantern Play', author: 'E. Lind' },
    chapters: [
      { id: 't-sn-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-sn-1', sceneInNovelLines.slice(0, 16), 1) },
      { id: 't-sn-2', title: 'Pages 41\u201380', blocks: makeBlocks('t-sn-2', sceneInNovelLines.slice(16), 41) },
    ],
  });
  assert.deepEqual(
    sceneInNovelFound.map((h) => h.title),
    ['MARA', 'ORIN', 'TOBIN', 'MARA', 'ORIN', 'TOBIN'],
    'a short play-within-a-novel scene keeps the novel chapters'
  );

  // 1c. A full play with many stage directions spread across the book gets no speaker chapters
  const longPlayLines = [];
  for (let i = 0; i < 6; i++) {
    longPlayLines.push(`Enter ${i % 2 === 0 ? 'HAMLET' : 'HORATIO'} with a torch.`);
    longPlayLines.push('HAMLET', ...prose(`lp-h-${i}`, 2));
    longPlayLines.push('HORATIO', ...prose(`lp-ho-${i}`, 2));
    longPlayLines.push('Exit.');
  }
  const longPlayFound = detectBookHeadings({
    work: { id: 'w-long-play', title: 'The Night Watch', author: 'W. Quill' },
    chapters: [{ id: 't-lp-1', title: 'Pages 1\u201380', blocks: makeBlocks('t-lp-1', longPlayLines, 1) }],
  });
  assert.deepEqual(longPlayFound, [], 'full play with stage directions spread across the book gets no speaker chapters');

  // 1d. Verse play (repeating short speaker cues over verse blocks, no stage directions) gets no speaker chapters
  const shortVerse = (tag) => ({
    kind: 'verse',
    text: `Stand fast upon the rampart stone (${tag}),\nThe bell has struck the midnight hour,\nAnd cold wind blows across the tower,\nWhile shadows gather near the gate,\nAnd watchmen keep their quiet state,\nBeneath the clouds that hide the moon,\nAnd whisper that the dawn comes soon,\nAcross the iron sea.`,
  });
  const versePlayLines = [
    'HAMLET', shortVerse('1'), 'HORATIO', shortVerse('2'), 'MARCELLUS', shortVerse('3'),
    'HAMLET', shortVerse('4'), 'HORATIO', shortVerse('5'), 'MARCELLUS', shortVerse('6'),
    'HAMLET', shortVerse('7'), 'HORATIO', shortVerse('8'), 'MARCELLUS', shortVerse('9'),
  ];
  const versePlayFound = detectBookHeadings({
    work: { id: 'w-verse-play', title: 'Verse Watch', author: 'W. Quill' },
    chapters: [{ id: 't-vp-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-vp-1', versePlayLines, 1) }],
  });
  assert.deepEqual(versePlayFound, [], 'verse play with repeating short speaker turns gets no chapters');

  // 2a. Poems under capital titles set as verse keep their chapter list
  const stanza = (tag) => ({
    kind: 'verse',
    text: `Along the granite sea-wall where the tide comes slow (${tag}),\nThe mooring rings are rusted with the winter brine,\nA lantern swings above the steps and casts its glow,\nAcross the coiled and tarred and frozen harbour line,\nWhile distant buoys answer from the outer shoal,\nAnd gulls turn inland through the pale and salty mist.`,
  });
  const poemLines = [
    'HARBOUR', stanza('h1'), stanza('h2'), stanza('h3'),
    'THE LAMP', stanza('l1'), stanza('l2'), stanza('l3'),
    'WINTER', stanza('w1'), stanza('w2'), stanza('w3'),
    'SALT ROAD', stanza('s1'), stanza('s2'), stanza('s3'),
  ];
  const poemFound = detectBookHeadings({
    work: { id: 'w-poems', title: 'Coast Verses', author: 'C. Reid' },
    chapters: [{ id: 't-pm-1', title: 'Section 1', blocks: makeBlocks('t-pm-1', poemLines, 1) }],
  });
  assert.deepEqual(
    poemFound.map((h) => h.title),
    ['HARBOUR', 'THE LAMP', 'WINTER', 'SALT ROAD'],
    'poems under capital titles set as verse keep their list'
  );

  // 2b. Essays or parts called SALT, SUGAR, FLOUR (not preceded by jar/label prose) keep their list
  const essayLines = [
    'SALT', ...prose('es-salt', 4),
    'SUGAR', ...prose('es-sugar', 4),
    'FLOUR', ...prose('es-flour', 4),
  ];
  const essayFound = detectBookHeadings({
    work: { id: 'w-essays', title: 'Pantry Histories', author: 'H. Vance' },
    chapters: [{ id: 't-es-1', title: 'Section 1', blocks: makeBlocks('t-es-1', essayLines, 1) }],
  });
  assert.deepEqual(
    essayFound.map((h) => h.title),
    ['SALT', 'SUGAR', 'FLOUR'],
    'essays called SALT, SUGAR, FLOUR keep their list'
  );

  // 2c. Name or place headings that never repeat and never start a page keep their list
  const placeLines = [
    ...prose('pl-open', 1).map((t) => ({ text: t, page: 1 })),
    { text: 'LONDON', page: 1 }, ...prose('pl-lon', 4).map((t, i) => ({ text: t, page: 1 + i })),
    { text: 'PARIS', page: 4 }, ...prose('pl-par', 4).map((t, i) => ({ text: t, page: 4 + i })),
    { text: 'VIENNA', page: 7 }, ...prose('pl-vie', 4).map((t, i) => ({ text: t, page: 7 + i })),
    { text: 'ROME', page: 10 }, ...prose('pl-rom', 4).map((t, i) => ({ text: t, page: 10 + i })),
  ];
  const placeFound = detectBookHeadings({
    work: { id: 'w-places', title: 'Four Cities', author: 'H. Vance' },
    chapters: [{ id: 't-pl-c-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-pl-c-1', placeLines, 1) }],
  });
  assert.deepEqual(
    placeFound.map((h) => h.title),
    ['Four Cities', 'LONDON', 'PARIS', 'VIENNA', 'ROME'],
    'unique mid-page place headings keep their list'
  );

  // 2d. Headings that first appear after a long unheaded opening keep their list
  const lateOpenLines = [
    ...prose('lo-pre', 8),
    'NORTH', ...prose('lo-n', 5),
    'SOUTH', ...prose('lo-s', 5),
    'WEST', ...prose('lo-w', 5),
  ];
  const lateOpenFound = detectBookHeadings({
    work: { id: 'w-late-open', title: 'After the Crossing', author: 'H. Vance' },
    chapters: [{ id: 't-lo-1', title: 'Section 1', blocks: makeBlocks('t-lo-1', lateOpenLines, 1) }],
  });
  assert.deepEqual(
    lateOpenFound.map((h) => h.title),
    ['After the Crossing', 'NORTH', 'SOUTH', 'WEST'],
    'headings appearing after a long unheaded opening keep their list'
  );

  // 2e. Chapters of one long paragraph each keep their list
  const longPara = (tag) => Array.from({ length: 5 }, (_, k) =>
    `Through the winter watch (${tag}-${k}) the harbour master kept his notes on the tide tables, the drift of the channel buoys, and the slow approach of every coaster rounding the headland before dawn.`
  ).join(' ');
  const oneParaLines = [
    'MARA', longPara('m1'),
    'ORIN', longPara('o1'),
    'TOBIN', longPara('t1'),
    'MARA', longPara('m2'),
    'ORIN', longPara('o2'),
    'TOBIN', longPara('t2'),
  ];
  const oneParaFound = detectBookHeadings({
    work: { id: 'w-one-para', title: 'Single Breaths', author: 'H. Vance' },
    chapters: [{ id: 't-op-1', title: 'Section 1', blocks: makeBlocks('t-op-1', oneParaLines, 1) }],
  });
  assert.deepEqual(
    oneParaFound.map((h) => h.title),
    ['MARA', 'ORIN', 'TOBIN', 'MARA', 'ORIN', 'TOBIN'],
    'chapters of one long paragraph each keep their list'
  );

  // 3. Prefixed signs atop a page in a heading-block book ("McCAFFERTY'S", "De LUXE") are NOT chapters
  const prefixedSignLines = [
    { kind: 'h', text: 'Orin', page: 1 }, ...prose('ps-o', 4).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
    { kind: 'p', text: "McCAFFERTY'S", page: 6 }, ...prose('ps-o2', 3).map((t, i) => ({ kind: 'p', text: t, page: 6 + i })),
    { kind: 'h', text: 'Mara', page: 10 }, ...prose('ps-m', 4).map((t, i) => ({ kind: 'p', text: t, page: 10 + i })),
    { kind: 'p', text: 'De LUXE', page: 15 }, ...prose('ps-m2', 3).map((t, i) => ({ kind: 'p', text: t, page: 15 + i })),
    { kind: 'h', text: 'Jonas', page: 19 }, ...prose('ps-j', 4).map((t, i) => ({ kind: 'p', text: t, page: 19 + i })),
  ];
  const prefixedSignFound = detectBookHeadings({
    work: { id: 'w-pref-signs', title: 'Shop Fronts', author: 'H. Vance' },
    chapters: [{ id: 't-ps-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-ps-1', prefixedSignLines, 1) }],
  });
  assert.deepEqual(
    prefixedSignFound.map((h) => h.title),
    ['Orin', 'Mara', 'Jonas'],
    'McCAFFERTY\'S and De LUXE atop pages in a heading-block book do not become chapters'
  );
});

await check('shared chapterNameAt resolves found headings everywhere (server, UI, citations, quotations, privacy)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-name-at-'));
  try {
    await ensureArchiveLayout(dir);
    const workId = 'w-dated-shared';
    const bookDir = path.join(dir, 'books', workId);
    await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
    const lines = [
      'April 7, 1928', ...prose('sh-apr7', 6),
      'June 2, 1910', 'The brass barometer hung beside the study door on the second of June.', ...prose('sh-jun2', 6),
      'April 6, 1928', ...prose('sh-apr6', 6),
      'APPENDIX', ...prose('sh-appx', 6),
    ];
    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: workId, title: 'Dated Shared', author: 'E. Lind', year: 1929, textIds: ['t-ds-1'],
    }));
    await fs.writeFile(path.join(bookDir, 'text', '001.json'), JSON.stringify({
      id: 't-ds-1', workId, n: 1, title: 'Section 1', short: 'Section 1',
      blocks: makeBlocks('t-ds-1', lines, 1), footnotes: [],
    }));
    const archive = await loadArchive(dir);
    const work = archive.works.find((w) => w.id === workId);
    assert.ok(work?.foundHeadings?.length === 4, `expected 4 found headings, got ${JSON.stringify(work?.foundHeadings)}`);
    const fallbackText = { id: 't-ds-1', title: 'Section 1', label: 'Section 1' };

    // Both server & UI chapterNameAt resolve exact places to the found heading, never "Section 1"
    for (const fn of [chapterNameAt, uiChapterNameAt]) {
      assert.equal(fn(work, { textId: 't-ds-1', block: 't-ds-1:2' }, fallbackText), 'April 7, 1928');
      assert.equal(fn(work, { textId: 't-ds-1', block: 't-ds-1:9' }, fallbackText), 'June 2, 1910');
      assert.equal(fn(work, { textId: 't-ds-1', block: 't-ds-1:24' }, fallbackText), 'Appendix');
      assert.equal(fn(work, { bookFrac: 0.9 }, fallbackText), 'Appendix');
    }
    // Privacy callback hides an excluded heading block
    assert.equal(
      chapterNameAt(work, { textId: 't-ds-1', block: 't-ds-1:9' }, fallbackText, { isExcluded: (ref) => ref === 't-ds-1:8' }),
      'Section 1'
    );

    // Exported citation & copied quotation resolve the found chapter ("June 2, 1910"), never "Section 1"
    const cited = await formatPassageCitation(dir, {
      workId,
      textId: 't-ds-1',
      blockId: 't-ds-1:9',
      quote: 'The brass barometer hung beside the study door on the second of June.',
    });
    assert.equal(cited.source?.chapter, 'June 2, 1910', `exported citation must use found chapter: ${JSON.stringify(cited.source)}`);
    assert.ok(!/Section 1/i.test(cited.markdown || ''), `exported citation must not mention Section 1: ${cited.markdown}`);

    const quoted = await copyQuotationFromReader(dir, {
      workId,
      textId: 't-ds-1',
      blockId: 't-ds-1:9',
      quote: 'The brass barometer hung beside the study door on the second of June.',
      save: false,
    });
    assert.equal(quoted.quotation?.chapterTitle, 'June 2, 1910', `saved quotation must carry found chapter: ${JSON.stringify(quoted.quotation)}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('all public-domain starter books keep their exact original contents unchanged', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-headings-starters-'));
  try {
    await ensureArchiveLayout(dir);
    const starters = await listStarters(dir);
    assert.ok(starters.length >= 5, `expected starter classics, got ${starters.length}`);
    for (const s of starters) {
      await addStarter(dir, s.name);
    }
    const archive = await loadArchive(dir);
    assert.equal(archive.works.length, starters.length, 'all starter books loaded');
    for (const w of archive.works) {
      assert.equal(
        w.foundHeadings?.length || 0,
        0,
        `public-domain book "${w.title}" must keep its own contents unchanged (got ${JSON.stringify(w.foundHeadings?.slice(0, 3))})`
      );
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

console.log(`passed: ${passed}, failed: ${failed}`);
process.exit(failed ? 1 : 0);
