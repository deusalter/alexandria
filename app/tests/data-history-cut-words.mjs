// Words you took out are found where they last stood, under the day the page came to be so, and only when they stand nowhere now.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { findCutWords } from '../server/history/cut-words.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths } from '../server/history/engine.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed += 1; console.log(`FAIL: ${name}\n  ${e.stack}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-cut-words-')), at = (rel) => path.join(dir, rel);
const put = (rel, v) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof v === 'string' ? v : JSON.stringify(v)); };
const day = (n) => captureArchiveSnapshot(dir, { auto: true, day: `2026-12-${n}`, now: Date.parse(`2026-12-${n}T10:00:00`) });
const find = (words) => findCutWords(dir, words, { lookAgain: 0 }), lines = async (words) => (await find(words)).map((f) => `${f.day} ${f.path}: ${f.passages[0]}`);
const draft = (...chapters) => put('manuscripts/ms-salt/manuscript.json', { id: 'ms-salt', title: 'Salt', chapters: chapters.map(([title, file], i) => ({ n: i + 1, title, file })) });
const entry = (words) => `---\nid: h-2026-12-10\ndate: 2026-12-10\ntitle: Fog\nkind: journal\nvoice: human\n---\n\n${words}\n`, one = 'manuscripts/ms-salt/01-low-water.md';
try {
  await ensureArchiveLayout(dir);
  draft(['Low water', '01-low-water.md'], ['Flood', '02-flood.md']);
  put(one, 'Sand as far as the post.\n\nThe widow kept a tin of buttons under the stair.\n\nNobody asked.\n'); put('manuscripts/ms-salt/02-flood.md', 'It came at noon, with cormorants.\n');
  put('memory/notes/Bar/Keepers.md', '# Keepers\n\nThree of them, and a mongoose.\n'); put('memory/notes/Lamps.md', 'Paraffin until 1890.\n'); put('memory/notes/Tar.md', 'Pitch from Riga.\n');
  put('memory/yours/2026-12-10-fog.md', entry('Fog until noon.\n\nA café in Trouville, shut.')); put('notes/w-tides.jsonl', '{"id":"a-1","workId":"w-tides","quote":"the ebb","note":"Compare the almanac."}\n');
  await day(10);

  await check('what still stands is not a find of an earlier day', async () => {
    for (const words of ['buttons', 'mongoose', 'almanac', 'trouville', 'cormorants', 'the']) assert.deepEqual(await find(words), [], words);
  });
  await check('a passage you cut is found with what followed it, under the name of its chapter', async () => {
    put(one, 'Sand as far as the post.\n\nThe widow kept a tin of brass buttons under the stair.\n\nNobody asked.\n'); await day(11);
    put(one, 'Sand as far as the post.\n\nNobody asked.\n');
    const [got, ...more] = await find('widow stair');
    assert.deepEqual([got, more], [{ path: one, domain: 'manuscript', name: 'Low water', of: 'Salt', gone: false, versionId: got.versionId, day: '2026-12-11', at: got.at, passages: ['The widow kept a tin of brass buttons under the stair.', 'Nobody asked.'] }, []]);
    assert.match(got.versionId, /^snap:2026-12-11-/);
    assert.deepEqual(await lines('but'), [`2026-12-11 ${one}: ${got.passages[0]}`], 'while you type');
    assert.deepEqual(await find('"tin of buttons"').then((f) => f.map((x) => x.day)), ['2026-12-10'], 'an older day, when only that one says it so');
    put('memory/notes/New.md', 'A widow on the stair, in another tale.\n'); assert.equal((await find('widow stair')).length, 1, 'another page that has the words is not where they went');
    assert.deepEqual(await find('nobody'), []); assert.deepEqual(await find('widow nobody'), [], 'they never stood in one passage');
  });
  await check('and not when it went to another chapter, or its chapter got another number', async () => {
    put('manuscripts/ms-salt/02-flood.md', 'It came at noon, with cormorants.\n\nThe widow kept a tin of brass buttons under the stair.\n');
    assert.deepEqual(await find('widow stair'), []);
    fs.renameSync(at('manuscripts/ms-salt/02-flood.md'), at('manuscripts/ms-salt/01-flood.md')); await day(12);
    assert.deepEqual(await find('cormorants'), []); assert.deepEqual(await find('widow stair'), []);
  });
  await check('a note you threw away is found, one that has another folder or name is not', async () => {
    fs.rmSync(at('memory/notes/Bar/Keepers.md')); fs.renameSync(at('memory/notes/Lamps.md'), at('memory/notes/Bar/Lamps.md')); fs.renameSync(at('memory/notes/Tar.md'), at('memory/notes/Pitch.md')); put('memory/notes/Pitch.md', 'Pitch from Riga.\n\nAnd oakum.\n');
    assert.deepEqual(await lines('mongoose'), ['2026-12-10 memory/notes/Bar/Keepers.md: Three of them, and a mongoose.']); assert.equal((await find('mongoose'))[0].gone, true);
    assert.deepEqual(await find('paraffin'), []); assert.deepEqual(await find('riga'), []);
    await day(13); put('memory/notes/Pitch.md', 'Pitch from Riga.\n\nAnd hemp.\n'); await day(14); // renamed a while ago, and written on since
    assert.deepEqual(await find('riga'), []); assert.deepEqual(await lines('oakum'), ['2026-12-13 memory/notes/Pitch.md: And oakum.']);
  });
  await check('nor what went to a note that was there before, in a chapter with a new name, or beside what went elsewhere', async () => {
    put('memory/notes/One.md', 'First.\n\nThe harbourmaster drank tea.\n\nThe harbourmaster had a parrot.\n'); put('memory/notes/Two.md', 'Second.\n'); put('manuscripts/ms-salt/03-dusk.md', 'Seven gannets over the mole.\n'); draft(['Low water', '01-low-water.md'], ['Flood', '01-flood.md'], ['Dusk', '03-dusk.md']); await day(15);
    put('memory/notes/One.md', 'First.\n\nThe harbourmaster had a parrot.\n'); put('memory/notes/Two.md', 'Second.\n\nThe harbourmaster drank tea.\n'); await day(16); put('memory/notes/Two.md', 'Second, again.\n\nThe harbourmaster drank tea.\n'); await day(17);
    assert.deepEqual(await find('tea'), [], 'days after');
    put('memory/notes/One.md', 'First.\n'); assert.deepEqual(await lines('harbourmaster'), ['2026-12-16 memory/notes/One.md: The harbourmaster had a parrot.'], 'one of two passages went elsewhere');
    fs.rmSync(at('manuscripts/ms-salt/03-dusk.md')); put('manuscripts/ms-salt/03-night.md', 'Eight gannets over the mole.\n'); put('manuscripts/ms-salt/manuscript.json', { id: 'ms-salt', title: 'Salt', chapters: [{ n: 1, title: 'Low water', file: '01-low-water.md' }, { n: 2, title: 'Flood', file: '01-flood.md' }, { n: 3, title: 'Night', file: '03-night.md', formerFiles: ['03-dusk.md'] }] });
    assert.deepEqual(await find('gannets'), []); assert.deepEqual(await lines('seven gannets'), ['2026-12-15 manuscripts/ms-salt/03-dusk.md: Seven gannets over the mole.']);
    put('memory/notes/Links.md', 'See [[Bar/Lighthouse|the tower]].\n\n灯台は暗い。\n'); await day(18); fs.rmSync(at('memory/notes/Links.md'));
    assert.deepEqual(await find('lighthouse'), [], 'a link is the words it shows'); assert.equal((await find('tower')).length, 1); assert.equal((await find('灯台')).length, 1);
  });
  await check('it says the day on which the page came to be so, and a page with a new name is there once', async () => {
    put('memory/notes/Pennant.md', 'The scarlet pennant tore free.\n\nWe sewed it by candle.\n'); await day(19); await day(20); fs.renameSync(at('memory/notes/Pennant.md'), at('memory/notes/Flag.md')); await day(21); await day(22); put('memory/notes/Flag.md', 'We sewed it by candle.\n');
    assert.deepEqual(await lines('scarlet'), ['2026-12-21 memory/notes/Flag.md: The scarlet pennant tore free.']); assert.match((await find('scarlet'))[0].versionId, /^snap:2026-12-22-/);
  });
  await check('nor what was copied to another note first, and taken out of this one on a later day', async () => {
    put('memory/notes/Copied.md', 'Third.\n'); put('memory/notes/From.md', 'Fourth.\n\nA sextant in the sink.\n'); await day(23);
    put('memory/notes/Copied.md', 'Third.\n\nA sextant in the sink.\n'); await day(24); put('memory/notes/From.md', 'Fourth.\n'); await day(25);
    assert.deepEqual(await find('sextant'), []);
  });
  await check('so are the words of a day, and what you wrote beside a book', async () => {
    put('memory/yours/2026-12-10-fog.md', entry('Fog until noon.')); put('notes/w-tides.jsonl', '{"id":"a-1","workId":"w-tides","quote":"the ebb","note":""}\n');
    assert.deepEqual(await lines('cafe trouville'), ['2026-12-10 memory/yours/2026-12-10-fog.md: A café in Trouville, shut.']);
    assert.deepEqual(await lines('almanac'), ['2026-12-10 notes/w-tides.jsonl: Compare the almanac.']);
    assert.deepEqual(await find('journal voice'), [], 'the lines at the top of the file are no words of yours'); assert.deepEqual(await find('ebb'), [], 'a passage of the book is the book’s');
  });
  await check('what you had forgotten on purpose is not found again', async () => {
    await forgetHistoryPaths(dir, { relPath: 'memory/notes/Bar/Keepers.md' }); assert.deepEqual(await find('mongoose'), []);
    assert.equal((await find('almanac')).length, 1);
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
