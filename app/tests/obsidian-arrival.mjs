#!/usr/bin/env node
// Moving in from Obsidian: how old a folder is before anything is copied, and what there is to see of it afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { whatArrived } from '../server/notes/arrival.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 700)}`);
  }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-obsidian-arrival-'));
/** [name, words, the day its file was last written on] */
const put = (dir, files) => {
  for (const [f, text, day] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
    fs.utimesSync(path.join(dir, f), new Date(day + 'T12:00:00Z'), new Date(day + 'T12:00:00Z'));
  }
  return dir;
};
const PICTURE = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(6000, 7)]);
const vault = put(path.join(tmp, 'vault'), [
  ['.obsidian/app.json', '{}', '2025-01-01'],
  ['Garden/Beans.md', '---\ntags: [bed]\n---\n# Beans\n\nSow in May, not before the thorn is out.\n', '2021-05-01'],
  ['Garden/Leeks.md', 'They stand the whole winter beside [[Beans]].\n', '2024-11-20'],
  ['Garden/The wall.md', 'It keeps the frost off [[Beans]] by a week.\n\n![[coast.png]]\n', '2025-02-10'],
  ['Garden/coast.png', PICTURE, '2025-02-10'],
  ['Garden/dot.png', PICTURE.subarray(0, 200), '2025-03-10'],
  ['Garden/Old/Thorn 1863.md', '---\ndate: 2019-04-02\n---\nIt flowered late.\n', '2025-06-01'],
  ['Days/2025-03-07.md', 'Rain all day.\n', '2025-06-01'],
  ['Days/2025-03-08.md', 'Sun, and the first bee.\n', '2025-06-01'],
  ['Never set.md', 'The clock of that computer said nothing.\n', '1970-01-01'],
]);
const archive = path.join(tmp, 'archive');
fs.mkdirSync(archive);
const mine = path.join(tmp, 'mine'), // another archive, with notes of its own
  without = path.join(tmp, 'without'); // and one that gets no notes
const notes = p => path.join(archive, 'memory', 'notes', ...p.split('/'));

try {
  await check('nothing has come: there is nothing to see, and nothing fails', async () => {
    assert.deepEqual(await whatArrived(archive), { days: [], linked: null, picture: null, latest: [], manuscripts: [], books: [], templates: [] });
  });

  let dry;
  await check('each folder says from when to when what lies in it was written, and what was written last', async () => {
    dry = await dryRunObsidianVault(archive, { vaultPath: vault });
    const of = p => dry.folders.find(f => f.path === p), garden = of('Garden');
    // The day a file was made on is today, for these were made a moment ago: only what is older counts.
    assert.deepEqual([garden.since, garden.until], ['2021-05-01', '2025-03-10']);
    assert.deepEqual(garden.latest.map(n => [n.title, n.at]), [['The wall', '2025-02-10'], ['Leeks', '2024-11-20'], ['Beans', '2021-05-01']]);
    assert.equal(garden.latest[2].begins, 'Sow in May, not before the thorn is out.');
    assert.deepEqual([of('Garden/Old').since, of('Garden/Old').until], ['2019-04-02', '2019-04-02'], 'the day in its head goes before the clock');
    assert.deepEqual([of('Days').since, of('Days').until], ['2025-03-07', '2025-03-08'], 'the day in its name goes before the clock');
    const loose = of('');
    assert.notEqual(loose.since?.slice(0, 4), '1970', 'a clock that was never set is believed');
  });

  await check('afterwards: the days written last, the note the others lead to, a picture that stands in a note, and the latest notes', async () => {
    await importObsidianVault(archive, { vaultPath: vault, folders: dry.folders.map(f => ({ path: f.path, action: f.suggest })) });
    const got = await whatArrived(archive);
    assert.deepEqual(got.days.map(d => [d.date, d.begins]), [['2025-03-08', 'Sun, and the first bee.'], ['2025-03-07', 'Rain all day.']]);
    assert.deepEqual([got.linked.path, got.linked.title, got.linked.count, got.linked.begins], ['Garden/Beans.md', 'Beans', 2, 'Sow in May, not before the thorn is out.']);
    assert.deepEqual(got.linked.from.map(f => [f.title, f.sentence]), [['The wall', 'It keeps the frost off [[Beans]] by a week.'], ['Leeks', 'They stand the whole winter beside [[Beans]].']]);
    assert.deepEqual(got.picture, { path: 'Garden/coast.png', note: { path: 'Garden/The wall.md', title: 'The wall' } });
    assert.ok(!got.latest.some(n => n.path === 'Garden/Beans.md') && got.latest.some(n => n.path === 'Garden/The wall.md' && n.begins.startsWith('It keeps')), JSON.stringify(got.latest));
  });

  await check('a note of yours whose name the vault has too is not shown as if it had come: the one beside it is', async () => {
    put(path.join(mine, 'memory', 'notes'), [['Rope.md', 'Mine, and written here.\n', '2026-01-05'], ['Salt.md', 'The same in both.\n', '2026-01-04']]);
    const theirs = put(path.join(tmp, 'theirs'), [['Rope.md', 'Coiled in the boat house.\n', '2024-05-01'], ['Salt.md', 'The same in both.\n', '2024-05-02'], ['Tar.md', 'Two tins.\n', '2024-05-03']]);
    await importObsidianVault(mine, { vaultPath: theirs, folders: [{ path: '', action: 'notes' }] });
    const { latest } = await whatArrived(mine);
    assert.deepEqual(latest.map(n => n.begins).sort(), ['Coiled in the boat house.', 'The same in both.', 'Two tins.'], JSON.stringify(latest));
  });

  await check('of a vault without notes there is what did come: a manuscript as it begins, a book, a template', async () => {
    const novel = put(path.join(tmp, 'novel'), [
      ['The mill/02 The yard.md', 'It stood there for forty years.\n', '2024-05-02'],
      ['The mill/01 The wheel.md', '# The wheel\n\nIt was brought by water.\n', '2024-05-01'],
      ['Forms/Walk.md', '## Seen\n\nWhat was new\n', '2024-05-01'],
      ['Shelf/On walking.md', '# On walking\n\nOne foot, and then the other.\n', '2024-05-01'],
    ]);
    fs.mkdirSync(without);
    await importObsidianVault(without, { vaultPath: novel, folders: [{ path: '', action: 'notes' }, { path: 'The mill', action: 'manuscript' }, { path: 'Forms', action: 'templates' }, { path: 'Shelf', action: 'sources' }] });
    const got = await whatArrived(without);
    assert.deepEqual([got.days, got.linked, got.picture, got.latest], [[], null, null, []]);
    assert.deepEqual(got.manuscripts.map(m => [/^ms-/.test(m.id), m.title, m.begins]), [[true, 'The mill', 'It was brought by water.']]);
    assert.deepEqual([got.books.map(b => b.title), got.templates.map(t => [t.id, t.title])], [['On walking'], [['note/Walk.md', 'Walk']]]);
    const at = path.join(without, 'manuscripts', got.manuscripts[0].id);
    fs.rmSync(path.join(at, fs.readdirSync(at).find(f => /^01-/.test(f))));
    assert.deepEqual((await whatArrived(without)).manuscripts.map(m => m.begins), ['It stood there for forty years.'], 'its first chapter was taken away since');
  });
  await check('a note whose letters cannot be read is not shown', async () => {
    fs.writeFileSync(path.join(tmp, 'novel', 'Odd.md'), Buffer.from([0xff, 0xfe, 0x41, 0x42]));
    await importObsidianVault(without, { vaultPath: path.join(tmp, 'novel'), folders: [{ path: '', action: 'notes' }] });
    assert.ok(fs.existsSync(path.join(without, 'memory/notes/Odd.md')));
    assert.deepEqual((await whatArrived(without)).latest.filter(n => n.path === 'Odd.md'), []);
  });

  await check('a note is as old here as it was there', () => {
    for (const f of ['Garden/Beans.md', 'Garden/The wall.md', 'Garden/coast.png']) assert.equal(Math.round(fs.statSync(notes(f)).mtimeMs / 1000), Math.round(fs.statSync(path.join(vault, f)).mtimeMs / 1000), f);
  });

  await check('what was thrown away since is not shown', async () => {
    fs.rmSync(notes('Garden/The wall.md'));
    fs.rmSync(notes('Garden/coast.png'));
    const got = await whatArrived(archive);
    assert.deepEqual([got.linked, got.picture], [null, null], 'one note leads to it now, and the picture is gone');
    assert.ok(got.latest.some(n => n.path === 'Garden/Beans.md') && !got.latest.some(n => /wall/.test(n.path)), JSON.stringify(got.latest));
  });
} finally {
  for (const dir of [archive, mine, without]) {
    await closeNoteIndex(dir);
    await closeArchiveIndex(dir);
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
