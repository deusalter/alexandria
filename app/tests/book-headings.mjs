// Unit & index integration tests for discovered chapter headings in books whose stored contents
// are only synthetic page ranges ("Pages 1-40", "Pages 41-80", ...) or a single entry.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive, searchTextsByName } from '../server/archive.mjs';
import { collapseLetterspacing, detectBookHeadings } from '../server/book-headings.mjs';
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
