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

    // Full-text passage search labels the hit with the found heading in page case, not "Pages 41-80".
    const res = await searchArchive(dir, { q: 'copper sextant', kind: 'passage' });
    assert.ok(res.hits.length >= 1, 'found copper sextant hit');
    assert.equal(res.hits[0].subtitle, 'Nora', `expected Nora subtitle, got ${res.hits[0].subtitle}`);
    assert.equal(res.hits[0].foundHeading, 'Nora');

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

    // Passage search uses found heading Mara, never "Pages 41–80".
    const res = await searchArchive(dir, { q: 'brass ferry bell', kind: 'passage' });
    assert.ok(res.hits.length >= 1, 'found brass ferry bell');
    assert.equal(res.hits[0].subtitle, 'Mara');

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
    { kind: 'h', text: 'SET IN STONE', page: 3 }, ...prose('set-stone', 5).map((t, i) => ({ kind: 'p', text: t, page: 3 + i })),
    { kind: 'h', text: 'A NOVEL IDEA', page: 10 }, ...prose('novel-idea', 5).map((t, i) => ({ kind: 'p', text: t, page: 10 + i })),
    { kind: 'h', text: 'HIGH WATER', page: 17 }, ...prose('high-water', 5).map((t, i) => ({ kind: 'p', text: t, page: 17 + i })),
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

    // Later 1 & 2: trailing "Notes" text after the last found chapter keeps "Notes" (not "Tobin"),
    // and ALL-CAPS speaker names resolve to page-case ("Piet", "Tobin") everywhere by default.
    const rangeId = 'w-trailing-notes';
    const rangeDir = path.join(dir, 'books', rangeId);
    await fs.mkdir(path.join(rangeDir, 'text'), { recursive: true });
    const rangeCh1 = ['PIET', ...prose('tn-piet-1', 6), 'TOBIN', ...prose('tn-tobin-1', 6)];
    const rangeCh2 = ['PIET', ...prose('tn-piet-2', 6), 'TOBIN', ...prose('tn-tobin-2', 6)];
    const notesLines = ['On page 12 the tide table refers to the winter chart.', 'On page 48 the ferry bell is the old harbour bell.'];
    await fs.writeFile(path.join(rangeDir, 'meta.json'), JSON.stringify({
      id: rangeId,
      title: 'Harbour Notes Test',
      author: 'E. Lind',
      year: 1930,
      textIds: ['t-tn-1', 't-tn-2', 't-tn-3'],
      toc: [
        { textId: 't-tn-1', title: 'Pages 1-40' },
        { textId: 't-tn-2', title: 'Pages 41-80' },
        { textId: 't-tn-3', title: 'Notes' },
      ],
    }));
    await fs.writeFile(path.join(rangeDir, 'text', '001.json'), JSON.stringify({
      id: 't-tn-1', workId: rangeId, n: 1, title: 'Pages 1-40', short: 'Pages 1-40',
      blocks: makeBlocks('t-tn-1', rangeCh1, 1), footnotes: [],
    }));
    await fs.writeFile(path.join(rangeDir, 'text', '002.json'), JSON.stringify({
      id: 't-tn-2', workId: rangeId, n: 2, title: 'Pages 41-80', short: 'Pages 41-80',
      blocks: makeBlocks('t-tn-2', rangeCh2, 41), footnotes: [],
    }));
    await fs.writeFile(path.join(rangeDir, 'text', '003.json'), JSON.stringify({
      id: 't-tn-3', workId: rangeId, n: 3, title: 'Notes', short: 'Notes',
      blocks: makeBlocks('t-tn-3', notesLines, 81), footnotes: [],
    }));
    const archive2 = await loadArchive(dir);
    const rangeWork = archive2.works.find((w) => w.id === rangeId);
    assert.ok(rangeWork?.foundHeadings?.length === 4, `expected 4 speaker headings, got ${JSON.stringify(rangeWork?.foundHeadings)}`);
    for (const fn of [chapterNameAt, uiChapterNameAt]) {
      assert.equal(fn(rangeWork, { textId: 't-tn-1', block: 't-tn-1:2' }, { title: 'Pages 1-40' }), 'Piet');
      assert.equal(fn(rangeWork, { textId: 't-tn-2', block: 't-tn-2:9' }, { title: 'Pages 41-80' }), 'Tobin');
      assert.equal(fn(rangeWork, { textId: 't-tn-3', block: 't-tn-3:1' }, { title: 'Notes' }), 'Notes');
      assert.equal(fn(rangeWork, { textId: 't-tn-3', block: 't-tn-3:2' }, null), 'Notes');
    }
    const notesQuoted = await copyQuotationFromReader(dir, {
      workId: rangeId,
      textId: 't-tn-3',
      blockId: 't-tn-3:1',
      quote: 'the tide table refers to the winter chart',
      save: false,
    });
    assert.equal(notesQuoted.quotation?.chapterTitle, 'Notes', `quotation in trailing Notes must stay "Notes": ${JSON.stringify(notesQuoted.quotation)}`);

    // Cold work: anchorTexts only holds the first text while toc carries all three texts.
    // A chapter carrying across a page range break (Nora from t-tn-1 into t-tn-2) and trailing Notes (t-tn-3)
    // must both resolve without loading texts, and an unknown textId falls back to its own title (never '').
    const coldWork = {
      ...rangeWork,
      anchorTexts: ['t-tn-1'],
      textIds: undefined,
      toc: [
        { textId: 't-tn-1', label: 'Pages 1-40' },
        { textId: 't-tn-2', label: 'Pages 41-80' },
        { textId: 't-tn-3', label: 'Notes' },
      ],
    };
    const crossRangeWork = {
      ...coldWork,
      foundHeadings: [
        { textId: 't-tn-1', blockId: 't-tn-1:1', blockIndex: 0, title: 'ALPHA', frac: 0, bookFrac: 0 },
        { textId: 't-tn-1', blockId: 't-tn-1:9', blockIndex: 8, title: 'BETA', frac: 0.5, bookFrac: 0.25 },
        { textId: 't-tn-2', blockId: 't-tn-2:7', blockIndex: 6, title: 'GAMMA', frac: 0.4, bookFrac: 0.65 },
      ],
    };
    for (const fn of [chapterNameAt, uiChapterNameAt]) {
      assert.equal(fn(crossRangeWork, { textId: 't-tn-1', block: 't-tn-1:2' }, 'Pages 1-40'), 'Alpha');
      assert.equal(fn(crossRangeWork, { textId: 't-tn-2', block: 't-tn-2:2' }, 'Pages 41-80'), 'Beta');
      assert.equal(fn(crossRangeWork, { textId: 't-tn-2', block: 't-tn-2:9' }, 'Pages 41-80'), 'Gamma');
      assert.equal(fn(crossRangeWork, { textId: 't-tn-3', block: 't-tn-3:1' }, 'Notes'), 'Notes');
      assert.equal(fn(crossRangeWork, { textId: 't-tn-3', block: 't-tn-3:1' }, null), 'Notes');
      // Unknown textId falls back to its own title rather than returning '' and silently merging under the previous chapter
      assert.equal(fn(crossRangeWork, { textId: 't-tn-unknown', block: 't-tn-unknown:1' }, 'Appendix B'), 'Appendix B');
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await check('review shapes table: every shape from both reviews keeps its exact expected chapter list', async () => {
  const pageTopCaps = (titles, prefix, parasPer = 5) => {
    const out = [];
    let pg = 1;
    for (let i = 0; i < titles.length; i++) {
      out.push({ kind: 'p', text: titles[i], page: pg });
      for (const p of prose(`${prefix}-${i}`, parasPer)) out.push({ kind: 'p', text: p, page: pg++ });
      pg++;
    }
    return out;
  };

  const make24Names = (prefix, extra = () => []) => {
    const names = ['MARA', 'ORIN', 'TOBIN'];
    const out = [];
    let pg = 1;
    for (let i = 0; i < 24; i++) {
      const name = names[i % names.length];
      for (const pre of extra(i, 'before', pg)) out.push({ ...pre, page: pre.page ?? pg++ });
      out.push({ kind: 'p', text: name, page: pg });
      for (const p of prose(`${prefix}-${i}`, 3)) out.push({ kind: 'p', text: p, page: pg++ });
      for (const mid of extra(i, 'inside', pg)) out.push({ ...mid, page: mid.page ?? pg });
      pg++;
    }
    for (const end of extra(24, 'after', pg)) out.push({ ...end, page: end.page ?? pg++ });
    return out;
  };

  const names24 = Array.from({ length: 24 }, (_, i) => ['MARA', 'ORIN', 'TOBIN'][i % 3]);
  const fourHeadsWithSigns = [
    { kind: 'h', text: 'The Ford', page: 1 }, ...prose('fh-1', 4).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
    { kind: 'p', text: 'NOTICE', page: 4 }, ...prose('fh-1b', 5).map((t, i) => ({ kind: 'p', text: t, page: 4 + i })),
    { kind: 'h', text: 'The Mill', page: 9 }, ...prose('fh-2', 4).map((t, i) => ({ kind: 'p', text: t, page: 9 + i })),
    { kind: 'p', text: 'THE ANCHOR', page: 12 }, ...prose('fh-2b', 5).map((t, i) => ({ kind: 'p', text: t, page: 12 + i })),
    { kind: 'h', text: 'The Weir', page: 15 }, ...prose('fh-3', 4).map((t, i) => ({ kind: 'p', text: t, page: 15 + i })),
    { kind: 'p', text: 'CLOSED', page: 17 }, ...prose('fh-3b', 5).map((t, i) => ({ kind: 'p', text: t, page: 17 + i })),
    { kind: 'h', text: 'The Lock', page: 19 }, ...prose('fh-4', 9).map((t, i) => ({ kind: 'p', text: t, page: 19 + i })),
  ];
  const diaryWithSigns = [];
  let dp = 1;
  for (let d = 6; d <= 13; d++) {
    diaryWithSigns.push({ kind: 'p', text: `April ${d}, 1928`, page: dp });
    for (const p of prose(`dy-${d}`, 5)) diaryWithSigns.push({ kind: 'p', text: p, page: dp++ });
    if (d === 7) diaryWithSigns.push({ kind: 'p', text: 'NOTICE', page: dp });
    if (d === 9) diaryWithSigns.push({ kind: 'p', text: 'THE ANCHOR', page: dp });
    if (d === 11) diaryWithSigns.push({ kind: 'p', text: 'CLOSED', page: dp });
  }
  const eightHeads = ['The Ford', 'The Mill', 'The Weir', 'The Lock', 'The Pier', 'The Quay', 'The Cove', 'The Reef'];
  const fiveSigns = ['NOTICE', 'THE ANCHOR', 'CLOSED', 'PRIVATE', 'THE CROWN'];
  const eightWithFive = [];
  let ep = 1;
  for (let i = 0; i < eightHeads.length; i++) {
    eightWithFive.push({ kind: 'h', text: eightHeads[i], page: ep });
    for (const p of prose(`eh-${i}`, 4)) eightWithFive.push({ kind: 'p', text: p, page: ep++ });
    if (i < fiveSigns.length) {
      eightWithFive.push({ kind: 'p', text: fiveSigns[i], page: ep });
      for (const p of prose(`eh-b-${i}`, 4)) eightWithFive.push({ kind: 'p', text: p, page: ep++ });
    }
  }
  const makeSignsBook = (signs, atTop) => {
    const lines = [...prose('ss-0', 4).map((t) => ({ text: t, page: 1 }))];
    let pg = 1;
    for (let i = 0; i < signs.length; i++) {
      if (atTop) pg += 4;
      lines.push({ text: signs[i], page: pg });
      for (const p of prose(`ss-${i + 1}`, 4)) lines.push({ text: p, page: pg });
      if (!atTop) pg += 4;
    }
    return lines;
  };
  const cast = ['HAMLET', 'HORATIO', 'MARCELLUS', 'BERNARDO'];
  const noActPlay = [];
  for (let i = 0; i < 24; i++) {
    if (i % 6 === 0) noActPlay.push(`Enter ${i % 12 === 0 ? 'Hamlet' : 'Horatio'}.`);
    noActPlay.push(cast[i % cast.length], ...prose(`nap-${i}`, 2));
    if (i % 6 === 5) noActPlay.push('Exit.');
  }
  const actPlay = [];
  for (let a = 1; a <= 4; a++) {
    actPlay.push(`ACT ${['I', 'II', 'III', 'IV'][a - 1]}`);
    for (let i = 0; i < 4; i++) actPlay.push(cast[i % cast.length], ...prose(`ap-${a}-${i}`, 2));
  }
  const longSpeech = (tag) => Array.from({ length: 5 }, (_, k) =>
    `Upon the cold battlements (${tag}-${k}) the watchmen spoke of the drifting fog, the rusted cannon, the muffled oars below the moat, and the slow approach of dawn across the eastern ramparts.`
  ).join(' ');
  const oneParaPlay = [];
  for (let i = 0; i < 12; i++) oneParaPlay.push(cast[i % cast.length], longSpeech(`sp-${i}`));
  const enterProseLines = [
    'MARA', 'Enter the new year, and the harbour ice already groans against the pilings before the tide turns toward the channel.', ...prose('ep-m1', 3),
    'ORIN', 'Enter any of those houses along the quay and you will smell pine resin, wet wool, and salt dried into the floorboards.', ...prose('ep-o1', 3),
    'TOBIN', ...prose('ep-t1', 4),
    'MARA', ...prose('ep-m2', 4),
    'ORIN', ...prose('ep-o2', 4),
    'TOBIN', ...prose('ep-t2', 4),
  ];
  const sceneInNovelLines = [
    'MARA', ...prose('sn-m1', 4),
    'ORIN', 'Enter MARA with a lamp.', ...prose('sn-o1', 3), 'Exit.',
    'TOBIN', ...prose('sn-t1', 4),
    'MARA', ...prose('sn-m2', 4),
    'ORIN', ...prose('sn-o2', 4),
    'TOBIN', ...prose('sn-t2', 4),
  ];
  const fivePageTopWithFourSigns = [];
  const fiveTitles = ['THE FORD', 'THE MILL', 'THE WEIR', 'THE LOCK', 'THE BRIDGE'];
  const fourMidSigns = ['THE ANCHOR', 'THE LANTERN', 'THE COMPASS', 'THE CROWN'];
  let fp = 1;
  for (let i = 0; i < fiveTitles.length; i++) {
    fivePageTopWithFourSigns.push({ kind: 'p', text: fiveTitles[i], page: fp });
    for (const p of prose(`ft-${i}a`, 3)) fivePageTopWithFourSigns.push({ kind: 'p', text: p, page: fp++ });
    if (i < fourMidSigns.length) {
      // Mid-page sign (same page as previous prose block)
      fivePageTopWithFourSigns.push({ kind: 'p', text: fourMidSigns[i], page: fp - 1 });
      for (const p of prose(`ft-${i}b`, 3)) fivePageTopWithFourSigns.push({ kind: 'p', text: p, page: fp++ });
    }
    fp++;
  }
  const sixNamesWithFourSigns = [];
  const sixNames = ['MARA', 'ORIN', 'TOBIN', 'MARA', 'ORIN', 'TOBIN'];
  let sp = 1;
  for (let i = 0; i < sixNames.length; i++) {
    sixNamesWithFourSigns.push({ kind: 'p', text: sixNames[i], page: sp });
    for (const p of prose(`sn4-${i}a`, 3)) sixNamesWithFourSigns.push({ kind: 'p', text: p, page: sp++ });
    if (i < 4) {
      sixNamesWithFourSigns.push({ kind: 'p', text: ['THE ANCHOR', 'NOTICE', 'CLOSED', 'THE CROWN'][i], page: sp - 1 });
      for (const p of prose(`sn4-${i}b`, 3)) sixNamesWithFourSigns.push({ kind: 'p', text: p, page: sp++ });
    }
    sp++;
  }

  const reviewShapes = [
    // --- Shapes from review 1 (761b89ea3f) ---
    {
      title: 'page-range book: 4 heading blocks + 3 signs keeps the 4 heading blocks',
      work: { id: 'w-lower-reach', title: 'The Lower Reach', author: 'E. Marsh' },
      chapters: [{ id: 't-lr-1', title: 'Pages 1-20', blocks: makeBlocks('t-lr-1', fourHeadsWithSigns, 1) }],
      want: ['The Ford', 'The Mill', 'The Weir', 'The Lock'],
    },
    {
      title: 'dated diary: 8 dates + 3 signs keeps all 8 dates',
      work: { id: 'w-diary-signs', title: 'April Ledger', author: 'E. Marsh' },
      chapters: [{ id: 't-ds-1', title: 'Section 1', blocks: makeBlocks('t-ds-1', diaryWithSigns, 1) }],
      want: Array.from({ length: 8 }, (_, k) => `April ${6 + k}, 1928`),
    },
    {
      title: 'page-range book: 8 heading blocks + 5 signs keeps the 8 heading blocks',
      work: { id: 'w-eight-five', title: 'Eight Reaches', author: 'E. Marsh' },
      chapters: [{ id: 't-ef-1', title: 'Pages 1-40', blocks: makeBlocks('t-ef-1', eightWithFive, 1) }],
      want: eightHeads,
    },
    {
      title: 'three mid-page shop signs give no list',
      work: { id: 'w-signs-mid', title: 'Plain Novel', author: 'E. Marsh' },
      chapters: [{ id: 't-ssm-1', title: 'Pages 1-40', blocks: makeBlocks('t-ssm-1', makeSignsBook(['THE ANCHOR', 'THE CROWN', 'THE BELL'], false), 1) }],
      want: [],
    },
    {
      title: 'three page-top shop signs after opening prose give no list',
      work: { id: 'w-signs-top', title: 'Plain Novel', author: 'E. Marsh' },
      chapters: [{ id: 't-sst-1', title: 'Pages 1-40', blocks: makeBlocks('t-sst-1', makeSignsBook(['THE ANCHOR', 'THE CROWN', 'THE BELL'], true), 1) }],
      want: [],
    },
    {
      title: 'three page-top NOTICE / CLOSED / PRIVATE give no list',
      work: { id: 'w-signs-ncp', title: 'Plain Novel', author: 'E. Marsh' },
      chapters: [{ id: 't-ncp-1', title: 'Pages 1-40', blocks: makeBlocks('t-ncp-1', makeSignsBook(['NOTICE', 'CLOSED', 'PRIVATE'], true), 1) }],
      want: [],
    },
    {
      title: 'telegrams in capitals give no list',
      work: { id: 'w-telegrams', title: 'Wire Dispatches', author: 'E. Marsh' },
      chapters: [{
        id: 't-tg-1', title: 'Section 1',
        blocks: makeBlocks('t-tg-1', [...prose('tg-0', 4), 'ARRIVED LONDON STOP', ...prose('tg-1', 4), 'SHIP SAILS FRIDAY STOP', ...prose('tg-2', 4), 'RETURN AT ONCE STOP', ...prose('tg-3', 4)], 1),
      }],
      want: [],
    },
    {
      title: 'newspaper headlines in capitals (mid-page) give no list',
      work: { id: 'w-headlines', title: 'City Papers', author: 'E. Marsh' },
      chapters: [{
        id: 't-hl-1', title: 'Section 1',
        blocks: makeBlocks('t-hl-1', [...prose('hl-0', 4), 'MINISTER RESIGNS TODAY', ...prose('hl-1', 4), 'RAIL STRIKE BEGINS', ...prose('hl-2', 4), 'STORM HITS COAST', ...prose('hl-3', 4)], 1),
      }],
      want: [],
    },
    {
      title: 'play without acts using "Enter Hamlet" (24 speakers) gives no list',
      work: { id: 'w-noact-play', title: 'Elsinore Watch', author: 'W. Quill' },
      chapters: [{ id: 't-nap-1', title: 'Pages 1-40', blocks: makeBlocks('t-nap-1', noActPlay, 1) }],
      want: [],
    },
    {
      title: 'play with [_Enter Ghost._] and [Enter Bernardo] gives no list',
      work: { id: 'w-italic-dir-play', title: 'Rampart Night', author: 'W. Quill' },
      chapters: [{
        id: 't-bip-1', title: 'Pages 1-40',
        blocks: makeBlocks('t-bip-1', ['[_Enter Ghost._]', 'HAMLET', ...prose('bip-1', 2), 'HORATIO', ...prose('bip-2', 2), '[Enter Bernardo]', 'MARCELLUS', ...prose('bip-3', 2), 'HAMLET', ...prose('bip-4', 2), '[_Exit Ghost._]', 'HORATIO', ...prose('bip-5', 2)], 1),
      }],
      want: [],
    },
    {
      title: 'play without directions made of long one-paragraph speeches gives no list',
      work: { id: 'w-onepara-play', title: 'Long Speeches', author: 'W. Quill' },
      chapters: [{ id: 't-opp-1', title: 'Section 1', blocks: makeBlocks('t-opp-1', oneParaPlay, 1) }],
      want: [],
    },
    {
      title: 'play with ACT I..IV + speakers lists the acts',
      work: { id: 'w-act-play', title: 'Four Acts', author: 'W. Quill' },
      chapters: [{ id: 't-ap-1', title: 'Pages 1-40', blocks: makeBlocks('t-ap-1', actPlay, 1) }],
      want: ['ACT I', 'ACT II', 'ACT III', 'ACT IV'],
    },
    {
      title: 'ordinary "Enter the..." / "Enter any..." prose keeps real chapters',
      work: { id: 'w-enter-prose', title: 'Winter Quay', author: 'E. Lind' },
      chapters: [
        { id: 't-ep-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-ep-1', enterProseLines.slice(0, 15), 1) },
        { id: 't-ep-2', title: 'Pages 41\u201380', blocks: makeBlocks('t-ep-2', enterProseLines.slice(15), 41) },
      ],
      want: ['MARA', 'ORIN', 'TOBIN', 'MARA', 'ORIN', 'TOBIN'],
    },
    {
      title: 'short play scene inside a novel keeps real chapters',
      work: { id: 'w-scene-novel', title: 'The Lantern Play', author: 'E. Lind' },
      chapters: [
        { id: 't-sn-1', title: 'Pages 1\u201340', blocks: makeBlocks('t-sn-1', sceneInNovelLines.slice(0, 16), 1) },
        { id: 't-sn-2', title: 'Pages 41\u201380', blocks: makeBlocks('t-sn-2', sceneInNovelLines.slice(16), 41) },
      ],
      want: ['MARA', 'ORIN', 'TOBIN', 'MARA', 'ORIN', 'TOBIN'],
    },
    {
      title: 'prefixed signs (McCAFFERTY\'S, De LUXE) atop pages in a heading-block book do not become chapters',
      work: { id: 'w-pref-signs', title: 'Shop Fronts', author: 'H. Vance' },
      chapters: [{
        id: 't-ps-1', title: 'Pages 1\u201340',
        blocks: makeBlocks('t-ps-1', [
          { kind: 'h', text: 'Orin', page: 1 }, ...prose('ps-o', 4).map((t, i) => ({ kind: 'p', text: t, page: 1 + i })),
          { kind: 'p', text: "McCAFFERTY'S", page: 6 }, ...prose('ps-o2', 3).map((t, i) => ({ kind: 'p', text: t, page: 6 + i })),
          { kind: 'h', text: 'Mara', page: 10 }, ...prose('ps-m', 4).map((t, i) => ({ kind: 'p', text: t, page: 10 + i })),
          { kind: 'p', text: 'De LUXE', page: 15 }, ...prose('ps-m2', 3).map((t, i) => ({ kind: 'p', text: t, page: 15 + i })),
          { kind: 'h', text: 'Jonas', page: 19 }, ...prose('ps-j', 4).map((t, i) => ({ kind: 'p', text: t, page: 19 + i })),
        ], 1),
      }],
      want: ['Orin', 'Mara', 'Jonas'],
    },

    // --- Shapes from review 2 (7bbb25d1ed) ---
    {
      title: '4 unique ALL-CAPS chapters at page tops (THE FORD, THE MILL, THE WEIR, THE LOCK) keep their list',
      work: { id: 'w-4-top-caps', title: 'The Lower Reach', author: 'E. Marsh' },
      chapters: [
        { id: 't-4c-1', title: 'Pages 1-12', blocks: makeBlocks('t-4c-1', pageTopCaps(['THE FORD', 'THE MILL'], 'c4a', 5), 1) },
        { id: 't-4c-2', title: 'Pages 13-24', blocks: makeBlocks('t-4c-2', pageTopCaps(['THE WEIR', 'THE LOCK'], 'c4b', 5), 13) },
      ],
      want: ['THE FORD', 'THE MILL', 'THE WEIR', 'THE LOCK'],
    },
    {
      title: '8 unique ALL-CAPS titles at page tops keep all 8 chapters',
      work: { id: 'w-8-top-caps', title: 'Eight Reaches', author: 'E. Marsh' },
      chapters: [{
        id: 't-8c-1', title: 'Pages 1-40',
        blocks: makeBlocks('t-8c-1', pageTopCaps(['THE FORD', 'THE MILL', 'THE WEIR', 'THE LOCK', 'THE PIER', 'THE QUAY', 'THE COVE', 'THE REEF'], 'c8', 4), 1),
      }],
      want: ['THE FORD', 'THE MILL', 'THE WEIR', 'THE LOCK', 'THE PIER', 'THE QUAY', 'THE COVE', 'THE REEF'],
    },
    {
      title: '6 character names used once each at page tops keep all 6 chapters',
      work: { id: 'w-6-once-names', title: 'Six Voices', author: 'E. Marsh' },
      chapters: [{
        id: 't-6n-1', title: 'Pages 1-40',
        blocks: makeBlocks('t-6n-1', pageTopCaps(['ELENA', 'MARCUS', 'CLARA', 'HENRIK', 'SOFIA', 'TOMAS'], 'n6', 4), 1),
      }],
      want: ['ELENA', 'MARCUS', 'CLARA', 'HENRIK', 'SOFIA', 'TOMAS'],
    },
    {
      title: '4 story titles at page tops keep all 4 stories',
      work: { id: 'w-4-stories', title: 'Harbour Stories', author: 'E. Marsh' },
      chapters: [{
        id: 't-4s-1', title: 'Pages 1-40',
        blocks: makeBlocks('t-4s-1', pageTopCaps(['WINTER SOUNDINGS', 'THE GLASS BUOY', 'NORTH JETTY', 'LOW TIDE'], 's4', 5), 1),
      }],
      want: ['WINTER SOUNDINGS', 'THE GLASS BUOY', 'NORTH JETTY', 'LOW TIDE'],
    },
    {
      title: '24 capital-name chapters + PART ONE / PART TWO / PART THREE stand together in book order',
      work: { id: 'w-24-parts', title: 'Three Parts', author: 'E. Marsh' },
      chapters: [{
        id: 't-24p-1', title: 'Pages 1-120',
        blocks: makeBlocks('t-24p-1', make24Names('p24', (i, where) => {
          if (where === 'before' && i === 0) return [{ kind: 'p', text: 'PART ONE' }];
          if (where === 'before' && i === 8) return [{ kind: 'p', text: 'PART TWO' }];
          if (where === 'before' && i === 16) return [{ kind: 'p', text: 'PART THREE' }];
          return [];
        }), 1),
      }],
      want: ['PART ONE', ...names24.slice(0, 8), 'PART TWO', ...names24.slice(8, 16), 'PART THREE', ...names24.slice(16)],
    },
    {
      title: '24 capital-name chapters + PROLOGUE / INTERLUDE / EPILOGUE stand together in book order',
      work: { id: 'w-24-pie', title: 'Framed Voices', author: 'E. Marsh' },
      chapters: [{
        id: 't-24pie-1', title: 'Pages 1-120',
        blocks: makeBlocks('t-24pie-1', make24Names('pie24', (i, where) => {
          if (where === 'before' && i === 0) return [{ kind: 'p', text: 'PROLOGUE' }, ...prose('pie-pro', 3).map((t) => ({ kind: 'p', text: t }))];
          if (where === 'before' && i === 12) return [{ kind: 'p', text: 'INTERLUDE' }, ...prose('pie-int', 3).map((t) => ({ kind: 'p', text: t }))];
          if (where === 'after' && i === 24) return [{ kind: 'p', text: 'EPILOGUE' }, ...prose('pie-epi', 3).map((t) => ({ kind: 'p', text: t }))];
          return [];
        }), 1),
      }],
      want: ['PROLOGUE', ...names24.slice(0, 12), 'INTERLUDE', ...names24.slice(12), 'EPILOGUE'],
    },
    {
      title: '24 capital-name chapters + 3 dated lines inside letters keep all 24 names',
      work: { id: 'w-24-dates', title: 'Letters Inside', author: 'E. Marsh' },
      chapters: [{
        id: 't-24d-1', title: 'Pages 1-120',
        blocks: makeBlocks('t-24d-1', make24Names('d24', (i, where) => {
          if (where === 'inside' && i === 3) return [{ kind: 'p', text: 'May 4, 1922' }, ...prose('d24-l1', 3).map((t) => ({ kind: 'p', text: t }))];
          if (where === 'inside' && i === 11) return [{ kind: 'p', text: 'June 12, 1922' }, ...prose('d24-l2', 3).map((t) => ({ kind: 'p', text: t }))];
          if (where === 'inside' && i === 19) return [{ kind: 'p', text: 'July 8, 1922' }, ...prose('d24-l3', 3).map((t) => ({ kind: 'p', text: t }))];
          return [];
        }), 1),
      }],
      want: names24,
    },
    {
      title: '24 capital-name chapters + 3 heading-block letterheads keep all 24 names',
      work: { id: 'w-24-letterheads', title: 'Board Letters', author: 'E. Marsh' },
      chapters: [{
        id: 't-24lh-1', title: 'Pages 1-120',
        blocks: makeBlocks('t-24lh-1', make24Names('lh24', (i, where) => {
          if (where === 'inside' && i === 2) return [{ kind: 'h', text: 'Harbour Board' }, ...prose('lh-1', 3).map((t) => ({ kind: 'p', text: t }))];
          if (where === 'inside' && i === 10) return [{ kind: 'h', text: 'Survey Office' }, ...prose('lh-2', 3).map((t) => ({ kind: 'p', text: t }))];
          if (where === 'inside' && i === 18) return [{ kind: 'h', text: 'Customs House' }, ...prose('lh-3', 3).map((t) => ({ kind: 'p', text: t }))];
          return [];
        }), 1),
      }],
      want: names24,
    },
    {
      title: '24 capital-name chapters + I / II / III inside one chapter keep all 24 names',
      work: { id: 'w-24-roman', title: 'Subsections Inside', author: 'E. Marsh' },
      chapters: [{
        id: 't-24r-1', title: 'Pages 1-120',
        blocks: makeBlocks('t-24r-1', make24Names('r24', (i, where) => {
          if (where === 'inside' && i === 5) {
            return [
              { kind: 'p', text: 'I' }, ...prose('r24-1', 2).map((t) => ({ kind: 'p', text: t })),
              { kind: 'p', text: 'II' }, ...prose('r24-2', 2).map((t) => ({ kind: 'p', text: t })),
              { kind: 'p', text: 'III' }, ...prose('r24-3', 2).map((t) => ({ kind: 'p', text: t })),
            ];
          }
          return [];
        }), 1),
      }],
      want: names24,
    },
    {
      title: '5 page-top capital-title chapters + 4 mid-page signs keep all 5 chapters and drop all 4 signs',
      work: { id: 'w-5-titles-4-signs', title: 'Five Reaches', author: 'E. Marsh' },
      chapters: [{ id: 't-5t4s-1', title: 'Pages 1-40', blocks: makeBlocks('t-5t4s-1', fivePageTopWithFourSigns, 1) }],
      want: fiveTitles,
    },
    {
      title: '6 repeating capital-name chapters + 4 mid-page signs keep all 6 names and drop all 4 signs',
      work: { id: 'w-6-names-4-signs', title: 'Six Harbour Voices', author: 'E. Marsh' },
      chapters: [{ id: 't-6n4s-1', title: 'Pages 1-40', blocks: makeBlocks('t-6n4s-1', sixNamesWithFourSigns, 1) }],
      want: sixNames,
    },
  ];

  for (const row of reviewShapes) {
    const got = detectBookHeadings({ work: row.work, chapters: row.chapters }).map((h) => h.title);
    assert.deepEqual(got, row.want, `${row.title}: got ${JSON.stringify(got)}`);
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
