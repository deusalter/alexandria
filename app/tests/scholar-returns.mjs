import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { performance } from 'node:perf_hooks';

import { startServer as startAppServer } from '../server/index.mjs';
import { createProject, createResearchNote, listResearchNotes } from '../server/scholar/notes.mjs';
import {
  actOnReturningMark,
  getReturningMarks,
  listLetGoMarks,
  readReturnsLogState,
  recordShownReturns,
  returnsLogPath,
  setPassageMatcher,
} from '../server/scholar/returns.mjs';
import { classifyArchiveFile } from '../server/sync/names.mjs';
import { mergeJsonlContent } from '../server/sync/merge.mjs';
import { reconcileSyncArchive, resolveSyncConflict } from '../server/sync/engine.mjs';
import { createAnnotation, deleteAnnotation, restoreAnnotation, updateAnnotation } from '../server/writes.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}

async function seedBook(dir, workId, meta, chapters) {
  await fs.mkdir(path.join(dir, 'books', workId, 'text'), { recursive: true });
  await fs.writeFile(path.join(dir, 'books', workId, 'meta.json'), JSON.stringify(meta, null, 2));
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const file = `${String(i + 1).padStart(3, '0')}.json`;
    await fs.writeFile(path.join(dir, 'books', workId, 'text', file), JSON.stringify(ch, null, 2));
  }
}

async function writeNotesFile(dir, workId, lines) {
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
  const content = lines.map((obj) => JSON.stringify(obj)).join('\n') + '\n';
  const filePath = path.join(dir, 'notes', `${workId}.jsonl`);
  await fs.writeFile(filePath, content, 'utf8');
  return filePath;
}

async function withTempArchive(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-returns-'));
  try {
    await seedBook(
      dir,
      'w-phaedrus',
      { id: 'w-phaedrus', title: 'Phaedrus', author: 'Plato', year: -370 },
      [
        {
          id: 't-phaedrus-1',
          workId: 'w-phaedrus',
          n: 1,
          title: 'Walk by the Ilissus',
          blocks: [
            { id: 't-phaedrus-1:0', page: '229a', text: 'Let us turn aside along the Ilissus and find a quiet spot under the plane tree.' },
            { id: 't-phaedrus-1:1', page: '229b', text: 'The cicadas sing overhead in the noon heat while cool spring water runs beneath.' },
          ],
        },
        {
          id: 't-phaedrus-2',
          workId: 'w-phaedrus',
          n: 2,
          title: 'The Myth of Theuth',
          blocks: [
            { id: 't-phaedrus-2:0', pageLabel: '274e', text: 'Theuth praised letters as an elixir of memory and wisdom for Egyptians.' },
            { id: 't-phaedrus-2:1', pageBreaks: [{ offset: 0, pageLabel: '275a' }], text: 'For this discovery of yours will create forgetfulness in learners because they rely on external characters.' },
            { id: 't-phaedrus-2:2', pageLabel: '275b', text: 'Written speeches seem to speak with intelligence, yet if questioned they repeat only one thing.' },
          ],
        },
      ]
    );

    await seedBook(
      dir,
      'w-charts',
      { id: 'w-charts', title: 'Northern Sea Charts', author: 'Eleanor Vance', year: 2024 },
      [
        {
          id: 't-charts-1',
          workId: 'w-charts',
          n: 1,
          title: 'Lead and Line',
          blocks: [
            { id: 't-charts-1:0', page: '14', text: 'Hydrographers carried tallow-armed lead lines to sample seabed shingle and shoals.' },
            { id: 't-charts-1:1', page: '15', text: 'Copperplates were corrected by hammering the reverse plate whenever winter gales shifted a sandbar.' },
            { id: 't-charts-1:2', page: '16', text: 'Marginal sounding ledgers kept the date, tide height, and compass bearings beside every anchorage.' },
          ],
        },
      ]
    );

    await seedBook(
      dir,
      'w-botany',
      { id: 'w-botany', title: 'Alpine Herbarium', author: 'Lukas Meyer', year: 1908 },
      [
        {
          id: 't-botany-1',
          workId: 'w-botany',
          n: 1,
          title: 'Pressed Lichens',
          blocks: [
            { id: 't-botany-1:0', page: '88', text: 'Pressed saxifrage specimens endure for centuries when dried swiftly between warm rag folios.' },
            { id: 't-botany-1:1', page: '89', text: 'Collectors inscribed altitude, glacier moraine, and gathering month in iron-gall ink.' },
            { id: 't-botany-1:2', page: '90', text: 'A herbarium cabinet acts as external memory and recollection for vanished alpine meadows.' },
          ],
        },
      ]
    );

    await fn(dir);
  } finally {
    setPassageMatcher(null);
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function httpRequest(port, method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...(token ? { 'X-Alexandria-Token': token } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, json, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// 1. Empty over filler, all four reasons in for=today, and book place context
// ---------------------------------------------------------------------------

await check('for=today returns empty when nothing qualifies, and surfaces writing/reading/question/unseen with full book place', async () => {
  await withTempArchive(async (dir) => {
    const now = new Date('2026-12-22T12:00:00.000Z');

    // No marks at all -> empty list, never filler
    const empty = await getReturningMarks(dir, { for: 'today', now });
    assert.equal(empty.surface, 'today');
    assert.deepEqual(empty.items, []);

    // Brand-new mark with no matching context -> still empty (never forces recent filler)
    await writeNotesFile(dir, 'w-botany', [
      {
        id: 'a-recent',
        date: '2026-12-21',
        kind: 'mark',
        workId: 'w-botany',
        textId: 't-botany-1',
        target: 't-botany-1:0',
        quote: 'Pressed saxifrage specimens endure for centuries',
        start: 0,
        end: 48,
        note: '',
      },
    ]);
    const stillEmpty = await getReturningMarks(dir, { for: 'today', now });
    assert.deepEqual(stillEmpty.items, []);

    // Add marks across three books + Studio draft + active reading chapter + open question
    await writeNotesFile(dir, 'w-phaedrus', [
      {
        id: 'a-phaedrus',
        date: '2026-12-20',
        kind: 'note',
        workId: 'w-phaedrus',
        textId: 't-phaedrus-2',
        target: 't-phaedrus-2:1',
        quote: 'this discovery of yours will create forgetfulness in learners',
        start: 4,
        end: 65,
        note: 'External characters vs lived recollection',
      },
    ]);
    await writeNotesFile(dir, 'w-charts', [
      {
        id: 'a-charts',
        date: '2026-10-01',
        kind: 'note',
        workId: 'w-charts',
        textId: 't-charts-1',
        target: 't-charts-1:1',
        quote: 'Copperplates were corrected by hammering the reverse plate',
        start: 0,
        end: 58,
        note: 'Physical revision of printed sea charts',
      },
    ]);
    await writeNotesFile(dir, 'w-botany', [
      {
        id: 'a-botany-old',
        date: '2026-09-15',
        kind: 'mark',
        workId: 'w-botany',
        textId: 't-botany-1',
        target: 't-botany-1:1',
        quote: 'Collectors inscribed altitude, glacier moraine, and gathering month in iron-gall ink.',
        start: 0,
        end: 85,
        note: '',
      },
    ]);

    // Active Studio draft echoing Phaedrus
    const msDir = path.join(dir, 'manuscripts', 'ms-memory');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-memory',
        title: 'On External Memory',
        chapters: [{ id: 'ms-memory/01', n: 1, title: 'Characters and Forgetfulness', file: '01-characters.md', lastEdited: '2026-12-22' }],
      })
    );
    await fs.writeFile(
      path.join(msDir, '01-characters.md'),
      'When learners trust external characters, forgetfulness replaces lived recollection.\n'
    );

    // Open research question echoing Sea Charts
    const project = await createProject(dir, { title: 'Cartography', manuscriptId: 'ms-memory' });
    await createResearchNote(dir, project.id, {
      kind: 'question',
      status: 'open',
      title: 'How were copperplates corrected after winter shoal revisions?',
      body: 'Looking into hammering reverse copperplates and physical revision of sea charts.',
    });

    await fs.writeFile(
      path.join(dir, 'state.json'),
      JSON.stringify({ 'last.studio': 'ms-memory/01', 'last.reader': 't-phaedrus-1' })
    );

    const res = await getReturningMarks(dir, { for: 'today', limit: 3, now });
    assert.equal(res.items.length, 3);

    const byId = new Map(res.items.map((x) => [x.annotationId, x]));
    const p = byId.get('a-phaedrus');
    assert.ok(p, 'Phaedrus mark should return');
    assert.equal(p.reason.kind, 'writing');
    assert.match(p.reason.label, /Characters and Forgetfulness/);
    assert.equal(p.reason.route, '#studio/ms-memory/01');
    assert.equal(p.work.title, 'Phaedrus');
    assert.equal(p.chapter.page, '275a');
    assert.equal(p.place.route, '#reader/t-phaedrus-2?at=t-phaedrus-2:1');
    assert.match(p.place.context.before, /elixir of memory/);
    assert.match(p.place.context.block, /create forgetfulness/);
    assert.match(p.place.context.after, /Written speeches/);
    // Zero numeric score, streak, or overdue fields anywhere
    assert.equal('score' in p, false);
    assert.equal('streak' in p, false);
    assert.equal('overdue' in p, false);
    assert.equal('score' in p.reason, false);

    const c = byId.get('a-charts');
    assert.ok(c, 'Sea Charts mark should return via open question');
    assert.equal(c.reason.kind, 'question');
    assert.equal(c.reason.projectId, project.id);

    const b = byId.get('a-botany-old');
    assert.ok(b, 'Old Alpine Herbarium mark should return as long unseen');
    assert.equal(b.reason.kind, 'unseen');
    // When it was marked, never how long it has waited
    assert.equal(b.reason.label, 'Marked in September');

    // Also verify `reading` reason in for=today when reading t-botany-1 (without Studio draft)
    await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ 'last.reader': 't-botany-1' }));
    const readToday = await getReturningMarks(dir, { for: 'today', limit: 3, now });
    const pReading = readToday.items.find((x) => x.annotationId === 'a-phaedrus');
    assert.ok(pReading, 'Phaedrus mark should echo t-botany-1 external memory in for=today');
    assert.equal(pReading.reason.kind, 'reading');
    assert.match(pReading.reason.label, /Alpine Herbarium/);
  });
});

// ---------------------------------------------------------------------------
// 2. Reader margin (for=chapter): excludes open chapter, echoes across library
// ---------------------------------------------------------------------------

const ECONOMY = 'The rain fell on the roof all that week, and nobody came. In the long run men hit only what they aim at. Therefore, though they should fail immediately, they had better aim at something high.';
const seedEssays = (dir) => seedBook(dir, 'w-walden', { id: 'w-walden', title: 'Walden', author: 'Henry David Thoreau', year: 1854 }, [
  { id: 't-walden-1', workId: 'w-walden', n: 1, title: 'Economy', blocks: [
    { id: 't-walden-1:0', text: 'The day dawned over the pond, and the whole town was asleep in its houses until the bell rang.' },
    { id: 't-walden-1:1', text: ECONOMY },
    { id: 't-walden-1:2', lines: ['The wind that blows', 'is all that any body knows of the weather in these hills.'] },
    { id: 't-walden-1:3', text: 'I say this to nobody in particular, sitting by the door in the evening light.' },
  ] },
  { id: 't-walden-2', workId: 'w-walden', n: 2, title: 'Sounds', blocks: [{ id: 't-walden-2:0', text: 'The whistle of the locomotive penetrates my woods summer and winter, sounding like the scream of a hawk.' }] },
]);
const marked = (id, workId, textId, quote, more = {}) => ({ id, date: '2026-08-01', kind: 'mark', workId, textId, target: `${textId}:0`, quote, note: '', ...more });

await check('for=chapter: a mark comes back beside the one paragraph that answers it, with its place to the letter, and else nothing does', async () => {
  await withTempArchive(async (dir) => {
    const now = new Date('2026-12-22T12:00:00.000Z');
    await seedEssays(dir);
    await writeNotesFile(dir, 'w-botany', [
      marked('a-answer', 'w-botany', 't-botany-1', 'We aim above the mark, to hit the mark.'),
      // Two words that go together in any book, one shared word, and the words of the chapter scattered over it
      marked('a-dawn', 'w-botany', 't-botany-1', 'Only that day dawns to which we are awake.'),
      marked('a-one', 'w-botany', 't-botany-1', 'The hawk is aerial brother of the wave which he sails over and surveys.'),
      marked('a-strewn', 'w-botany', 't-botany-1', 'Rain, a pond, a bell, the wind, a door and the evening, and something high above the town.'),
    ]);
    await writeNotesFile(dir, 'w-walden', [marked('a-self', 'w-walden', 't-walden-1', 'In the long run men hit only what they aim at.')]);

    for (const model of [undefined, null]) {
      const res = await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now, model });
      assert.equal(res.surface, 'chapter');
      assert.deepEqual(res.items.map((x) => x.annotationId), ['a-answer']);
      const { at, reason } = res.items[0];
      assert.equal(at.blockId, 't-walden-1:1');
      assert.equal(ECONOMY.slice(at.start, at.end), 'In the long run men hit only what they aim at.');
      assert.deepEqual(at.words.map(([a, b]) => ECONOMY.slice(a, b)), ['hit', 'aim']);
      assert.deepEqual(reason.sharedWords, ['hit', 'aim']);
      assert.equal(reason.kind, 'reading');
      assert.equal(reason.label, 'Echoes this chapter');
      for (const textId of ['t-walden-2', 't-phaedrus-1', 't-phaedrus-2', 't-charts-1']) {
        assert.deepEqual((await getReturningMarks(dir, { for: 'chapter', textId, now, model })).items, [], textId);
      }
    }
    assert.equal((await getReturningMarks(dir, { for: 'today', now })).items.some((x) => 'at' in x), false);

    // The words in the chapter change: the place is found again, or the mark stays away
    const file = path.join(dir, 'books', 'w-walden', 'text', '001.json');
    const chapter = JSON.parse(await fs.readFile(file, 'utf8'));
    chapter.blocks[1].text = `Once more. ${ECONOMY}`;
    await fs.writeFile(file, JSON.stringify(chapter));
    const moved = (await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now })).items[0].at;
    assert.equal(chapter.blocks[1].text.slice(moved.start, moved.end), 'In the long run men hit only what they aim at.');
    chapter.blocks[1].text = 'Nothing of the kind is said here any more, and the page goes on about the price of nails and boards.';
    await fs.writeFile(file, JSON.stringify(chapter));
    assert.deepEqual((await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now })).items, []);
    // The lines of a table of contents say nothing, whatever words stand in them
    chapter.blocks[1].text = 'Causes of the general belief. Difficulties in the long run. The mark at which men aim, and hit. Transitions. Summary of the chapter. Conclusion.';
    await fs.writeFile(file, JSON.stringify(chapter));
    assert.deepEqual((await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now })).items, []);
    // A poem has few verbs too, and says something
    chapter.blocks[1].text = 'Up, archer, up! The bow, the string! Higher thy aim, to hit the mark! O arrow over the hill! O long evening, and the bell! The feather, the wind!';
    await fs.writeFile(file, JSON.stringify(chapter));
    const sung = (await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now })).items;
    assert.deepEqual(sung.map((x) => [x.annotationId, chapter.blocks[1].text.slice(x.at.start, x.at.end)]), [['a-answer', 'Higher thy aim, to hit the mark!']]);
  });
});

await check('for=chapter: what you linked to a paragraph stands beside it, two at the most, and it all stays until you let it go', async () => {
  await withTempArchive(async (dir) => {
    const now = new Date('2026-12-22T12:00:00.000Z');
    await seedEssays(dir);
    const say = 'We aim above the mark, to hit the mark.';
    await writeNotesFile(dir, 'w-botany', [
      marked('a-linked', 'w-botany', 't-botany-1', 'Pressed saxifrage specimens endure for centuries', { links: ['t-walden-1:2'] }),
      marked('a-book', 'w-botany', 't-botany-1', 'gathering month in iron-gall ink', { links: ['w-walden'] }),
    ]);
    await writeNotesFile(dir, 'w-charts', [marked('a-1', 'w-charts', 't-charts-1', say), marked('a-2', 'w-charts', 't-charts-1', say)]);
    await writeNotesFile(dir, 'w-phaedrus', [marked('a-3', 'w-phaedrus', 't-phaedrus-1', '', { note: say })]);
    const ids = async (options = {}) => (await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now, limit: 5, ...options })).items.map((x) => x.annotationId);
    const first = await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now, limit: 5 });
    assert.equal(first.items.length, 2);
    assert.equal(first.items[0].annotationId, 'a-linked');
    const whole = 'The wind that blows\nis all that any body knows of the weather in these hills.';
    assert.deepEqual(first.items[0].at, { blockId: 't-walden-1:2', start: 0, end: whole.length, words: [] });
    assert.deepEqual(await ids({ limit: 1 }), ['a-linked']);
    // What was shown, here or in the morning, or kept, still stands in the margin, in the same order
    const before = await ids();
    for (const surface of ['today', 'chapter']) await recordShownReturns(dir, { surface, items: [{ annotationId: before[0], lead: true }, { annotationId: before[1] }] }, { now });
    assert.deepEqual(await ids(), before);
    await actOnReturningMark(dir, 'a-linked', { action: 'keep' }, { now });
    assert.deepEqual(await ids(), before);
    assert.deepEqual((await getReturningMarks(dir, { for: 'today', now, limit: 5 })).items.filter((x) => before.includes(x.annotationId)), [], 'and rests in the morning');
    await actOnReturningMark(dir, 'a-linked', { action: 'let-go' }, { now });
    for (const id of ['a-1', 'a-2']) await actOnReturningMark(dir, id, { action: 'let-go' }, { now });
    assert.deepEqual(await ids(), ['a-3'], 'a note answers as a mark does');
    // What you linked yourself comes before any echo, also from the same book, and when that book came first the last time
    await writeNotesFile(dir, 'w-walden', [marked('a-own', 'w-walden', 't-walden-2', 'An iron stove and an axe', { links: ['t-walden-1:2'] })]);
    await writeNotesFile(dir, 'w-charts', [marked('a-4', 'w-charts', 't-charts-1', say)]);
    const own = await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now, recordShown: true });
    assert.deepEqual([own.items.length, own.items[0].annotationId, own.items[0].reason.label], [2, 'a-own', 'Elsewhere in this book']);
    const later = new Date(now.getTime() + 30 * 864e5);
    assert.equal((await getReturningMarks(dir, { for: 'chapter', textId: 't-walden-1', now: later })).items[0].annotationId, 'a-own');
    // Two from one book, both linked here by you, come before an echo from another
    const link = (id) => marked(id, 'w-walden', 't-walden-2', 'An iron stove and an axe ' + id, { links: ['t-walden-1:2'] });
    await writeNotesFile(dir, 'w-walden', [link('a-own'), link('a-own-2')]);
    assert.deepEqual(await ids(), ['a-own', 'a-own-2']);
  });
});

// ---------------------------------------------------------------------------
// 3. Lead rotation, never accumulating while away, and let-go never used again
// ---------------------------------------------------------------------------

await check('same book/passage never leads twice in a row, never accumulates while away, and let-go marks never return or act as reasons', async () => {
  await withTempArchive(async (dir) => {
    const day1 = new Date('2026-12-01T10:00:00.000Z');
    const day10 = new Date('2026-12-10T10:00:00.000Z');
    const day100 = new Date('2027-03-10T10:00:00.000Z');

    // 30 old marks across 3 books (simulating months away: must never grow into a duty queue)
    const mkLines = (workId, textId, count) =>
      Array.from({ length: count }, (_, i) => ({
        id: `a-${workId}-${i + 1}`,
        date: '2026-06-01',
        kind: 'note',
        workId,
        textId,
        target: `${textId}:0`,
        quote: `Passage ${i + 1} from ${workId}`,
        note: `Observation ${i + 1}`,
      }));
    await writeNotesFile(dir, 'w-phaedrus', mkLines('w-phaedrus', 't-phaedrus-2', 10));
    await writeNotesFile(dir, 'w-charts', mkLines('w-charts', 't-charts-1', 10));
    await writeNotesFile(dir, 'w-botany', mkLines('w-botany', 't-botany-1', 10));

    const batch1 = await getReturningMarks(dir, { for: 'today', limit: 3, now: day1, recordShown: true });
    assert.equal(batch1.items.length, 3);
    const firstLeadWork = batch1.items[0].work.id;
    const firstLeadId = batch1.items[0].annotationId;
    // Distinct books in the batch
    assert.equal(new Set(batch1.items.map((x) => x.work.id)).size, 3);

    // Immediately after recording shown, those 3 marks rest (7-day passive cooldown)
    const sameDay = await getReturningMarks(dir, { for: 'today', limit: 3, now: day1 });
    assert.equal(sameDay.items.some((x) => x.annotationId === firstLeadId), false);
    // And the same book must NOT lead twice in a row!
    assert.notEqual(sameDay.items[0].work.id, firstLeadWork);

    // After 10 days (past cooldown), same book STILL must not lead twice in a row
    const batch2 = await getReturningMarks(dir, { for: 'today', limit: 3, now: day10, recordShown: true });
    assert.notEqual(batch2.items[0].work.id, firstLeadWork);
    assert.notEqual(batch2.items[0].annotationId, firstLeadId);

    // After 90+ days away: still returns at most 3 (no accumulated backlog!)
    const afterAway = await getReturningMarks(dir, { for: 'today', now: day100 });
    assert.equal(afterAway.items.length, 3);

    // Let go of a mark: stops returning, appears in let-go list, and never alters notes/*.jsonl
    const notesPath = path.join(dir, 'notes', `${firstLeadWork}.jsonl`);
    const beforeBytes = await fs.readFile(notesPath, 'utf8');
    await actOnReturningMark(dir, firstLeadId, { action: 'let-go' }, { now: day10 });
    const afterBytes = await fs.readFile(notesPath, 'utf8');
    assert.equal(afterBytes, beforeBytes, 'notes/*.jsonl must never be modified by let-go');

    const letGoList = await listLetGoMarks(dir);
    assert.deepEqual(letGoList.items.map((x) => x.annotationId), [firstLeadId]);

    // Even after 100 days, let-go mark never returns
    const neverBack = await getReturningMarks(dir, { for: 'today', limit: 5, now: day100 });
    assert.equal(neverBack.items.some((x) => x.annotationId === firstLeadId), false);

    // Restore brings it back out of let-go
    await actOnReturningMark(dir, firstLeadId, { action: 'restore' }, { now: day100 });
    const letGoAfterRestore = await listLetGoMarks(dir);
    assert.deepEqual(letGoAfterRestore.items, []);
  });
});

// ---------------------------------------------------------------------------
// 4. Keep, Answer (Your memory + open question), and verbatim preservation
// ---------------------------------------------------------------------------

await check('keep rests calmly, answer saves verbatim to memory or question, and notes/*.jsonl stays byte-identical', async () => {
  await withTempArchive(async (dir) => {
    const day1 = new Date('2026-12-01T12:00:00.000Z');
    const day30 = new Date('2026-12-31T12:00:00.000Z');
    const day50 = new Date('2027-01-20T12:00:00.000Z');

    const notesFile = await writeNotesFile(dir, 'w-phaedrus', [
      {
        id: 'a-keep',
        date: '2026-09-01',
        kind: 'note',
        workId: 'w-phaedrus',
        textId: 't-phaedrus-2',
        target: 't-phaedrus-2:1',
        quote: 'this discovery of yours will create forgetfulness',
        start: 4,
        end: 54,
        note: 'Original note untouched',
      },
    ]);
    const originalBytes = await fs.readFile(notesFile, 'utf8');

    // Keep rests for 45 days
    const kept = await actOnReturningMark(dir, 'a-keep', { action: 'keep' }, { now: day1 });
    assert.equal(kept.event.restDays, 45);
    assert.deepEqual((await getReturningMarks(dir, { for: 'today', now: day30 })).items, []);
    const afterRest = await getReturningMarks(dir, { for: 'today', now: day50 });
    assert.deepEqual(afterRest.items.map((x) => x.annotationId), ['a-keep']);

    // Answer to Your memory preserves text verbatim
    const verbatimMemory = 'Reading this again in winter: external tools free attention only when we still revisit what we kept.\n\nSecond paragraph intact.';
    const memAns = await actOnReturningMark(dir, 'a-keep', {
      action: 'answer',
      title: 'Revisiting Thamus',
      text: verbatimMemory,
    }, { now: day50 });
    assert.equal(memAns.answer.kind, 'memory');
    const savedMd = await fs.readFile(path.join(dir, 'memory', 'yours', memAns.answer.entry.source), 'utf8');
    assert.equal(memAns.answer.entry.links.length, 1, 'the answer knows its passage');
    assert.ok(savedMd.includes(`\nlinks:\n  - ${JSON.stringify(memAns.answer.entry.links[0])}\n`), 'and its file says so');
    assert.ok(savedMd.endsWith(verbatimMemory), 'Memory entry must keep the person’s exact words verbatim');

    // Answer under an open research question creates linked evidence note verbatim
    const project = await createProject(dir, { title: 'Orality' });
    const question = await createResearchNote(dir, project.id, {
      kind: 'question',
      title: 'Does writing weaken memory?',
    });
    const verbatimEvidence = 'Plato distinguishes reminding from living memory — revisit alongside sea-chart ledgers.';
    const qAns = await actOnReturningMark(dir, 'a-keep', {
      action: 'answer',
      text: verbatimEvidence,
      projectId: project.id,
      questionId: question.id,
      relation: 'supports',
    }, { now: day50 });
    assert.equal(qAns.answer.kind, 'question');
    const notes = await listResearchNotes(dir, project.id, { kind: 'evidence' });
    assert.equal(notes.length, 1);
    assert.equal(notes[0].parentId, question.id);
    assert.equal(notes[0].body.trim(), verbatimEvidence);
    assert.equal(notes[0].links[0].blockId, 't-phaedrus-2:1');
    assert.equal(notes[0].links[0].quote, 'this discovery of yours will create forgetfulness');

    // Original notes/*.jsonl is completely untouched byte-for-byte
    assert.equal(await fs.readFile(notesFile, 'utf8'), originalBytes);
  });
});

// ---------------------------------------------------------------------------
// 5. Two-computer sync merge (PR #232) + swappable one-line passage matcher
// ---------------------------------------------------------------------------

await check('scholar/returns.jsonl auto-merges cleanly across two computers via #232 and supports swappable matcher', async () => {
  await withTempArchive(async (dir) => {
    assert.equal(classifyArchiveFile('scholar/returns.jsonl').isAppendOnlyJsonl, true);
    assert.equal(classifyArchiveFile('scholar/sources/foo.json').isAppendOnlyJsonl, false);

    await writeNotesFile(dir, 'w-phaedrus', [
      { id: 'a-1', date: '2026-08-01', kind: 'mark', workId: 'w-phaedrus', textId: 't-phaedrus-2', target: 't-phaedrus-2:1', quote: 'forgetfulness in learners', note: '' },
    ]);
    await writeNotesFile(dir, 'w-charts', [
      { id: 'a-2', date: '2026-08-01', kind: 'mark', workId: 'w-charts', textId: 't-charts-1', target: 't-charts-1:1', quote: 'hammering the reverse plate', note: '' },
    ]);

    // Simulate two offline computers writing independent events to scholar/returns.jsonl
    const evA = (await actOnReturningMark(dir, 'a-1', { action: 'keep' }, { now: new Date('2026-12-20T09:00:00.000Z') })).event;
    const rawCompA = await fs.readFile(returnsLogPath(dir), 'utf8');
    assert.match(evA.id, /^ret-\d+-[a-f0-9]{8}$/);

    // Reset log and simulate Computer B acting on a-1 (later) and a-2 offline
    await fs.unlink(returnsLogPath(dir));
    await actOnReturningMark(dir, 'a-2', { action: 'let-go' }, { now: new Date('2026-12-20T09:05:00.000Z') });
    await actOnReturningMark(dir, 'a-1', { action: 'let-go' }, { now: new Date('2026-12-20T10:00:00.000Z') });
    const rawCompB = await fs.readFile(returnsLogPath(dir), 'utf8');

    // Merge with #232's real mergeJsonlContent: zero conflicts!
    const merged = mergeJsonlContent(rawCompA, rawCompB, { domain: 'scholar' });
    assert.equal(merged.recordConflicts.length, 0, 'Two-computer merge must have zero record conflicts');

    // Write merged content in reverse order + a half-written trailing line; fold must stay deterministic
    const reversedLines = merged.mergedText.trim().split('\n').reverse().join('\n') + '\n{"id":"broken-partial\n';
    await fs.writeFile(returnsLogPath(dir), reversedLines, 'utf8');

    const folded = await readReturnsLogState(dir);
    assert.equal(folded.byMark.get('w-phaedrus/a-1')?.letGo, true);
    assert.equal(folded.byMark.get('w-charts/a-2')?.letGo, true);
    assert.equal(folded.byMark.get('w-phaedrus/a-1')?.keepCount, 1);

    // One-line swappable matcher hook
    await actOnReturningMark(dir, 'a-1', { action: 'restore' }, { now: new Date('2026-12-21T09:00:00.000Z') });
    setPassageMatcher((_anchor, cand) => ({
      matched: cand.includes('forgetfulness'),
      weight: 5,
      sharedWords: ['memory'],
    }));
    const swapped = await getReturningMarks(dir, {
      for: 'today',
      textId: 't-charts-1',
      now: new Date('2026-12-22T12:00:00.000Z'),
    });
    assert.deepEqual(swapped.items.map((x) => x.annotationId), ['a-1']);
    assert.deepEqual(swapped.items[0].reason.sharedWords, ['memory']);
    setPassageMatcher(null);
  });
});

// ---------------------------------------------------------------------------
// 6. History belongs to the passage, not to an id that is reused or renamed
// ---------------------------------------------------------------------------

const LATER = new Date(Date.now() + 200 * 24 * 60 * 60 * 1000);
const mark = (dir, quote, more = {}) =>
  createAnnotation(dir, { textId: 't-charts-1', block: '0', start: 0, end: quote.length, quote, kind: 'mark', ...more })
    .then((r) => r.annotation);
const quotes = (r) => r.items.map((x) => x.quote).sort();
/** Gives a note the id of another one, as happened before ids were given once only. */
const giveId = async (dir, note, id) => {
  const file = path.join(dir, 'notes', `${note.workId}.jsonl`);
  const raw = await fs.readFile(file, 'utf8');
  assert.ok(raw.includes(`"${note.id}"`));
  await fs.writeFile(file, raw.replace(`"${note.id}"`, `"${id}"`));
  return { ...note, id };
};

await check('a new mark never inherits the history of a removed one, and undo brings its own history back', async () => {
  await withTempArchive(async (dir) => {
    const first = await mark(dir, 'first');
    await actOnReturningMark(dir, first.id, { action: 'let-go' });
    const removed = await deleteAnnotation(dir, first.id);

    // A note from before may have the id of a removed one, here even on the same passage
    const again = await mark(dir, 'first');
    assert.notEqual(again.id, first.id);
    await giveId(dir, again, first.id);
    assert.deepEqual((await listLetGoMarks(dir)).items, []);
    assert.deepEqual(quotes(await getReturningMarks(dir, { for: 'today', now: LATER })), ['first']);

    // Editing and undoing a removal keep the history
    const { annotation } = await restoreAnnotation(dir, first.id, { trash: removed.trash, workId: removed.workId });
    await updateAnnotation(dir, annotation.id, { note: 'my words, later' });
    const letGo = (await listLetGoMarks(dir)).items;
    assert.deepEqual(letGo.map((x) => [x.annotationId, x.note]), [[annotation.id, 'my words, later']]);
  });
});

await check('what you answer to a returned note reaches that very note or none', async () => {
  await withTempArchive(async (dir) => {
    const first = await mark(dir, 'first', { note: 'the note on the screen' });
    const [item] = (await getReturningMarks(dir, { for: 'today', now: LATER })).items;
    assert.deepEqual(item.uids, first.uids);

    // While it stands there the note is removed elsewhere, and its id went to another one, as before
    const removed = await deleteAnnotation(dir, first.id);
    const other = await giveId(dir, await mark(dir, 'second', { note: 'another note' }), first.id);
    const said = { workId: item.work.id, uids: item.uids };
    for (const action of ['let-go', 'keep', 'restore']) {
      await assert.rejects(actOnReturningMark(dir, item.annotationId, { action, ...said }), { statusCode: 404 });
    }
    await assert.rejects(actOnReturningMark(dir, item.annotationId, { action: 'answer', text: 'my answer', ...said }), { statusCode: 404 });
    await assert.rejects(recordShownReturns(dir, { surface: 'today', items: [{ annotationId: item.annotationId, ...said }] }), { statusCode: 404 });
    await assert.rejects(fs.stat(returnsLogPath(dir)), { code: 'ENOENT' });

    // Brought back it has another id, and is still the note that was shown
    const { annotation } = await restoreAnnotation(dir, first.id, { trash: removed.trash, workId: removed.workId });
    assert.notEqual(annotation.id, first.id);
    const done = await actOnReturningMark(dir, item.annotationId, { action: 'let-go', ...said });
    assert.equal(done.annotationId, annotation.id);
    const letGo = (await listLetGoMarks(dir)).items;
    assert.deepEqual(letGo.map((x) => [x.annotationId, x.uids, x.note]), [[annotation.id, first.uids, 'the note on the screen']]);

    for (const uids of [[], 'a', [1], null]) {
      await assert.rejects(actOnReturningMark(dir, other.id, { action: 'keep', uids }), { statusCode: 400 });
    }
  });
});

/** Two copies of an archive; `sync` brings B's notes and history to A as conflicted copies and merges them. */
async function withTwoComputers(shared, fn) {
  await withTempArchive(async (dirA) => {
    const dirB = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-returns-b-'));
    try {
      const before = await shared(dirA);
      await fs.cp(dirA, dirB, { recursive: true });
      const sync = async () => {
        for (const rel of ['notes/w-charts', 'scholar/returns']) {
          const from = path.join(dirB, `${rel}.jsonl`);
          if (!await fs.stat(from).catch(() => null)) continue;
          await fs.mkdir(path.dirname(path.join(dirA, rel)), { recursive: true });
          await fs.copyFile(from, path.join(dirA, `${rel} (Other's conflicted copy 2026-12-22).jsonl`));
        }
        return (await reconcileSyncArchive(dirA, { autoMerge: true, force: true })).conflicts;
      };
      await fn(dirA, dirB, sync, before);
    } finally {
      await fs.rm(dirB, { recursive: true, force: true }).catch(() => {});
    }
  });
}
const notesOf = (r) => r.items.map((x) => x.note).sort();
const back = (dir) => getReturningMarks(dir, { for: 'today', limit: 5, now: LATER });

for (const [passage, sameId] of [['the same sentence', true], ['', true], ['the same sentence', false], ['', false]]) {
  await check(`two notes on ${passage ? 'one sentence' : 'one chapter'}, made on two computers and both kept: only the one let go stays away${sameId ? ' (with one id, as before)' : ''}`, async () => {
    await withTwoComputers(async () => {}, async (dirA, dirB, sync) => {
      const a = await mark(dirA, passage, { note: 'A note', kind: 'note' });
      let b = await mark(dirB, passage, { note: 'B note', kind: 'note' });
      if (sameId) b = await giveId(dirB, b, a.id);
      await actOnReturningMark(dirB, b.id, { action: 'let-go' });
      const conflicts = await sync();
      assert.equal(conflicts.length, sameId ? 1 : 0, 'Two ids are two notes, and nothing is asked');
      if (sameId) {
        assert.deepEqual((await listLetGoMarks(dirA)).items, []);
        await resolveSyncConflict(dirA, conflicts[0].id, { choice: 'keep-both' });
      }
      assert.deepEqual(notesOf(await back(dirA)), ['A note']);
      assert.deepEqual(notesOf(await listLetGoMarks(dirA)), ['B note']);
    });
  });
}

for (const old of [false, true]) {
  await check(`a mark let go on one computer and edited on the other stays away when both are kept${old ? ' (a mark from before uids)' : ''}`, async () => {
    const shared = async (dir) => {
      const m = await mark(dir, 'on both');
      if (old) {
        const { uids, rev, ...plain } = m;
        await writeNotesFile(dir, 'w-charts', [plain]);
      }
      return m;
    };
    await withTwoComputers(shared, async (dirA, dirB, sync, m) => {
      await actOnReturningMark(dirA, m.id, { action: 'let-go' });
      await updateAnnotation(dirB, m.id, { note: 'added later' });
      const [conflict] = await sync();
      await resolveSyncConflict(dirA, conflict.id, { choice: 'keep-both' });
      assert.deepEqual(notesOf(await back(dirA)), []);
      assert.deepEqual(notesOf(await listLetGoMarks(dirA)), ['', 'added later']);

      // From here on they are two marks: bringing one back leaves the other
      await actOnReturningMark(dirA, m.id, { action: 'restore' }, { now: new Date(Date.now() + 1000) });
      assert.deepEqual(notesOf(await back(dirA)), ['']);
      assert.deepEqual(notesOf(await listLetGoMarks(dirA)), ['added later']);
    });
  });
}

await check('of two versions kept since you were shown a note, neither is taken for it', async () => {
  for (const removed of [false, true]) {
    await withTwoComputers((dir) => mark(dir, 'on both', { note: 'as shown' }), async (dirA, dirB, sync, m) => {
      const [item] = (await back(dirA)).items;
      await updateAnnotation(removed ? dirB : dirA, m.id, { note: 'other words' });
      if (removed) await updateAnnotation(dirA, m.id, { note: 'as shown, and more' });
      else await updateAnnotation(dirB, m.id, { note: 'as shown, and more' });
      const [conflict] = await sync();
      await resolveSyncConflict(dirA, conflict.id, { choice: 'keep-both' });
      if (removed) await deleteAnnotation(dirA, m.id);
      const said = { workId: item.work.id, uids: item.uids };
      await assert.rejects(actOnReturningMark(dirA, item.annotationId, { action: 'let-go', ...said }), { statusCode: 409 });
      await assert.rejects(recordShownReturns(dirA, { surface: 'today', items: [{ annotationId: item.annotationId, ...said }] }), { statusCode: 409 });
      assert.deepEqual((await listLetGoMarks(dirA)).items, []);

      // The list read again says which
      const now = (await back(dirA)).items[0];
      const done = await actOnReturningMark(dirA, now.annotationId, { action: 'let-go', workId: now.work.id, uids: now.uids });
      assert.equal(done.annotationId, now.annotationId);
      assert.deepEqual(notesOf(await listLetGoMarks(dirA)), [now.note]);
    });
  }
});

await check('two notes joined by a sync are still found by the name one of them had', async () => {
  await withTwoComputers(async () => {}, async (dirA, dirB, sync) => {
    const a = await mark(dirA, 'the same sentence');
    const b = await giveId(dirB, await mark(dirB, 'the same sentence'), a.id);
    assert.deepEqual(await sync(), []);
    await actOnReturningMark(dirA, b.id, { action: 'let-go', uids: b.uids });
    assert.deepEqual(quotes(await listLetGoMarks(dirA)), ['the same sentence']);
  });
});

await check('the same words marked on two computers under one id, as before, become one mark with the history of both', async () => {
  await withTwoComputers(async () => {}, async (dirA, dirB, sync) => {
    const a = await mark(dirA, 'the same sentence');
    const b = await giveId(dirB, await mark(dirB, 'the same sentence'), a.id);
    await actOnReturningMark(dirB, b.id, { action: 'let-go' });
    assert.deepEqual(await sync(), []);
    assert.deepEqual(quotes(await listLetGoMarks(dirA)), ['the same sentence']);
    assert.deepEqual((await back(dirA)).items, []);
  });
});

await check('after two computers sync, what was let go stays let go and the other mark still returns', async () => {
  await withTempArchive(async (dirA) => {
    const dirB = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-returns-b-'));
    try {
      await mark(dirA, 'on both');
      await fs.cp(dirA, dirB, { recursive: true });

      // Offline, both computers gave the same id to different passages before, in one book and in two
      const aKeeps = await mark(dirA, 'A keeps this');
      const bLets = await giveId(dirB, await mark(dirB, 'B let this go'), aKeeps.id);
      await actOnReturningMark(dirA, aKeeps.id, { action: 'keep' });
      await actOnReturningMark(dirB, bLets.id, { action: 'let-go' });
      const aBook = await mark(dirA, 'A in Phaedrus', { textId: 't-phaedrus-2' });
      const bBook = await giveId(dirB, await mark(dirB, 'B in the herbarium', { textId: 't-botany-1' }), aBook.id);
      await actOnReturningMark(dirB, bBook.id, { action: 'let-go' });

      // A Dropbox-style sync brings B's files to A
      const copy = (from, to) => fs.copyFile(path.join(dirB, ...from.split('/')), path.join(dirA, ...to.split('/')));
      await copy('notes/w-botany.jsonl', 'notes/w-botany.jsonl');
      await copy('notes/w-charts.jsonl', "notes/w-charts (Other's conflicted copy 2026-12-22).jsonl");
      await copy('scholar/returns.jsonl', "scholar/returns (Other's conflicted copy 2026-12-22).jsonl");
      const { conflicts, status } = await reconcileSyncArchive(dirA, { autoMerge: true });
      assert.deepEqual(conflicts, []);
      assert.equal(status.autoMerged, 2);

      const letGo = await listLetGoMarks(dirA);
      assert.deepEqual(quotes(letGo), ['B in the herbarium', 'B let this go']);
      assert.match(letGo.items.find((x) => x.quote === 'B let this go').annotationId, new RegExp(`^${bLets.id}-`));
      assert.deepEqual(
        quotes(await getReturningMarks(dirA, { for: 'today', limit: 5, now: LATER })),
        ['A in Phaedrus', 'A keeps this', 'on both']
      );

      // One id in two books: the book says which
      await assert.rejects(actOnReturningMark(dirA, bBook.id, { action: 'restore' }), { statusCode: 409 });
      await actOnReturningMark(dirA, bBook.id, { action: 'restore', workId: 'w-botany' });
      assert.deepEqual(quotes(await listLetGoMarks(dirA)), ['B let this go']);
    } finally {
      await fs.rm(dirB, { recursive: true, force: true }).catch(() => {});
    }
  });
});

await check('only restore brings back what was let go', async () => {
  await withTempArchive(async (dir) => {
    const m = await mark(dir, 'let go once');
    await actOnReturningMark(dir, m.id, { action: 'let-go' });
    // As from a computer that had not heard of it yet
    await actOnReturningMark(dir, m.id, { action: 'keep' }, { now: new Date(Date.now() + 1000) });
    await actOnReturningMark(dir, m.id, { action: 'answer', text: 'still true' }, { now: new Date(Date.now() + 2000) });
    assert.deepEqual(quotes(await listLetGoMarks(dir)), ['let go once']);
    assert.deepEqual((await getReturningMarks(dir, { for: 'today', now: LATER })).items, []);
    await actOnReturningMark(dir, m.id, { action: 'restore' }, { now: new Date(Date.now() + 3000) });
    assert.deepEqual(quotes(await getReturningMarks(dir, { for: 'today', now: LATER })), ['let go once']);
  });
});

// ---------------------------------------------------------------------------
// 7. HTTP routes end-to-end + validation + 1,000-mark performance (< 50 ms)
// ---------------------------------------------------------------------------

await check('HTTP routes work end-to-end and choosing among 1,000 marks is not felt', async () => {
  await withTempArchive(async (dir) => {
    await writeNotesFile(dir, 'w-phaedrus', [
      {
        id: 'a-http-1',
        date: '2026-09-01',
        kind: 'note',
        workId: 'w-phaedrus',
        textId: 't-phaedrus-2',
        target: 't-phaedrus-2:1',
        quote: 'this discovery of yours will create forgetfulness',
        start: 4,
        end: 54,
        note: 'Memory warning',
      },
    ]);

    const srv = await startAppServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
    try {
      const r1 = await httpRequest(srv.port, 'GET', '/api/scholar/returns?for=today', undefined, srv.token);
      assert.equal(r1.status, 200);
      assert.equal(r1.json.surface, 'today');
      assert.deepEqual(r1.json.items.map((x) => x.annotationId), ['a-http-1']);

      // POST /api/scholar/returns/shown
      const rShown = await httpRequest(
        srv.port,
        'POST',
        '/api/scholar/returns/shown',
        { surface: 'today', items: [{ annotationId: 'a-http-1', lead: true, reasonKind: 'unseen' }] },
        srv.token
      );
      assert.equal(rShown.status, 200);
      assert.equal(rShown.json.recorded, 1);

      // Now resting -> empty list
      const rAfterShown = await httpRequest(srv.port, 'GET', '/api/scholar/returns?for=today', undefined, srv.token);
      assert.equal(rAfterShown.status, 200);
      assert.deepEqual(rAfterShown.json.items, []);

      // POST action let-go + GET let-go + restore
      const rLetGo = await httpRequest(srv.port, 'POST', '/api/scholar/returns/a-http-1/action', { action: 'let-go' }, srv.token);
      assert.equal(rLetGo.status, 200);
      const rListLetGo = await httpRequest(srv.port, 'GET', '/api/scholar/returns/let-go', undefined, srv.token);
      assert.equal(rListLetGo.status, 200);
      assert.deepEqual(rListLetGo.json.items.map((x) => x.annotationId), ['a-http-1']);

      // The archive answers with the note exactly as saving and editing it did, and an old note without uids as before
      const made = await httpRequest(srv.port, 'POST', '/api/annotations', { textId: 't-charts-1', block: '0', quote: 'lead lines', kind: 'mark' }, srv.token);
      const { id, rev } = made.json.annotation;
      const edited = await httpRequest(srv.port, 'PATCH', '/api/annotations/' + id, { note: 'mine', kind: 'note', rev }, srv.token);
      const lean = await httpRequest(srv.port, 'GET', '/api/corpus.json?mode=lean', undefined, srv.token);
      assert.equal(made.json.annotation.uids.length, 1);
      assert.equal(JSON.stringify(lean.json.annotations.find((x) => x.id === id)), JSON.stringify(edited.json.annotation));
      assert.equal('uids' in lean.json.annotations.find((x) => x.id === 'a-http-1'), false);
      await httpRequest(srv.port, 'DELETE', '/api/annotations/' + id, undefined, srv.token);

      // A request cannot date its own history
      for (const now of [8.64e15, '2001-01-01T00:00:00.000Z']) {
        const rNow = await httpRequest(srv.port, 'POST', '/api/scholar/returns/a-http-1/action', { action: 'restore', now }, srv.token);
        assert.equal(rNow.status, 200);
        assert.ok(Math.abs(Date.parse(rNow.json.event.at) - Date.now()) < 60_000);
      }

      // Validation checks
      const rBad = await httpRequest(srv.port, 'GET', '/api/scholar/returns?for=invalid', undefined, srv.token);
      assert.equal(rBad.status, 400);
      const rMissing = await httpRequest(srv.port, 'POST', '/api/scholar/returns/a-nope/action', { action: 'keep' }, srv.token);
      assert.equal(rMissing.status, 404);
    } finally {
      await srv.close();
    }

    // 1,000-mark speed benchmark (< 50 ms warm)
    const now = new Date('2026-12-22T12:00:00.000Z');
    for (let b = 0; b < 20; b++) {
      const workId = `w-scale-${b}`;
      const textId = `t-scale-${b}-1`;
      await seedBook(dir, workId, { id: workId, title: `Volume ${b}`, author: `Author ${b}`, year: 1900 + b }, [
        { id: textId, workId, n: 1, title: `Chapter ${b}`, blocks: [{ id: `${textId}:0`, text: `Unique motif${b} botanical maritime navigation observation.` }] },
      ]);
      const lines = [];
      for (let i = 0; i < 50; i++) {
        lines.push({
          id: `a-sc-${b}-${i}`,
          date: '2026-08-01',
          kind: 'note',
          workId,
          textId,
          target: `${textId}:0`,
          quote: `Unique motif${b} passage ${i} on maritime navigation and memory.`,
          note: `Scale note ${b}-${i}`,
        });
      }
      await writeNotesFile(dir, workId, lines);
    }

    // Warm cache once, then measure both surfaces
    await getReturningMarks(dir, { for: 'today', now });
    // The best of five: one reading measures whatever else the computer is doing
    const timed = async (options) => {
      let ms = Infinity, answer;
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        answer = await getReturningMarks(dir, { ...options, now });
        ms = Math.min(ms, performance.now() - t0);
      }
      return [answer, ms];
    };
    const [fastToday, todayMs] = await timed({ for: 'today' });
    const [fastChapter, chapterMs] = await timed({ for: 'chapter', textId: 't-phaedrus-2' });

    assert.equal(fastToday.items.length, 3);
    assert.ok(Array.isArray(fastChapter.items));
    assert.ok(todayMs < 50, `Expected for=today < 50ms over 1,000 marks, got ${todayMs.toFixed(1)}ms`);
    // This one reads the chapter against every mark: some 45 ms on a quiet computer, up to three times that on a full one
    assert.ok(chapterMs < 250, `Expected for=chapter < 250ms over 1,000 marks, got ${chapterMs.toFixed(1)}ms`);
    console.log(`  [timing] 1,000 marks: for=today=${todayMs.toFixed(1)}ms, for=chapter=${chapterMs.toFixed(1)}ms`);
  });
});

if (failed > 0) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
