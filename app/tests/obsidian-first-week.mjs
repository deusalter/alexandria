#!/usr/bin/env node
// What somebody with years of notes sees first after moving in from Obsidian: meetings and notes on books stay notes, a day begins
// with its words, and a note shows the days that lead to it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, withArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { getDaysLeading } from '../server/notes/in-days.mjs';
import { whatArrived } from '../server/notes/arrival.mjs';
import { extractOpening } from '../server/notes/markdown.mjs';
import { dryRunObsidianVault, importObsidianVault } from '../server/notes/obsidian.mjs';

let failed = 0;
const check = async (name, f) => { try { await f(); console.log('PASS ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ' — ' + e.message); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-first-week-')), vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive');
fs.mkdirSync(archive);
const put = (rel, text, root = vault) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put('.obsidian/daily-notes.json', JSON.stringify({ folder: 'Journal', format: 'YYYY-MM-DD' }));
const near = '<< [[2026-03-01]] | [[2026-03-03]] >>\n\n## Notes\n\n';
put('Journal/2026-03-02.md', near + 'Rowed out. Met [[Ana Duarte]] about [[The harbour wall|the wall]].\n\nAgain [[Ana Duarte]].\n');
put('Journal/2026-03-04.md', near + '- [ ] Write to [her](../People/Ana%20Duarte.md) today\n');
put('Journal/2026-03-05.md', near + 'Nothing but `[[Ana Duarte]]` in code.\n\n```\n[[Ana Duarte]]\n```\n');
put('Journal/2026-03-06.md', near + 'Asked [[Ana]] and [[Bram]].\n');
for (const [n, who] of ['Ana', 'Bram', 'Chloe'].entries()) put(`Work/Meetings/2026-03-0${n + 2} Budget with ${who}.md`, 'We spoke.\n');
for (const b of ['Emma', 'Stoner', 'Villette']) put(`Reading/${b}.md`, `---\nauthor: Somebody\nstatus: read\n---\nWhat I thought of it. [[Ana Duarte]] lent it to me.\n`);
put('Library/Tides, a treatise.txt', 'The moon draws the sea. '.repeat(900));
put('Sources/Pilot book.md', '---\nsource: https://example.org\n---\nWords of others.\n');
put('People/Ana Duarte.md', '---\naliases: [Ana]\n---\nKeeps the bell.\n'); put('The harbour wall.md', 'Stone.\n');
const to = async (dir = vault) => Object.fromEntries((await dryRunObsidianVault(archive, { vaultPath: dir })).folders.map((f) => [f.path, f.suggest]));

await check('meetings with a day in their names stay notes where Obsidian keeps the days elsewhere; notes on books stay notes, books are books', async () => {
  const all = await to();
  assert.deepEqual([all.Journal, all.Work, all['Work/Meetings'], all.Reading, all.Library, all.Sources], ['daybook', 'notes', 'notes', 'notes', 'sources', 'sources']);
});
await check('where nothing says where the days are, or a folder is called a diary, they go to the daybook as before', async () => {
  const other = path.join(tmp, 'other');
  for (const n of [1, 2, 3]) { put(`Days out/2026-03-0${n} Rain.md`, 'Wet.\n', other); put(`Plain/2026-03-0${n}.md`, 'Wet.\n', other); }
  assert.deepEqual([(await to(other))['Days out'], (await to(other)).Plain], ['daybook', 'daybook']);
  put('.obsidian/daily-notes.json', JSON.stringify({ folder: 'Plain' }), other); put('Diary/2026-03-01 Rain.md', 'Wet.\n', other); put('Weekdays/2026-03-02 Monday.md', 'Wet.\n', other);
  const all = await to(other);
  assert.deepEqual([all['Days out'], all.Plain, all.Diary, all.Weekdays], ['notes', 'daybook', 'daybook', 'daybook']);
});
await check('a way on to the days beside it is not how a day begins', () => {
  for (const way of ['<< [[2026-03-01]] | [[2026-03-03]] >>', '← [[a|Yesterday]] · [[b]] →', '[back](a.md) | [on](b.md)']) assert.equal(extractOpening(way + '\n\nRain.\n'), 'Rain.', way);
  for (const kept of ['[[The harbour wall]]', 'See [[a]] | [[b]]', '> [[a]] and more']) assert.equal(extractOpening(kept + '\n\nRain.\n').split('\n')[0], kept);
});
await check('a note tells the days that lead to it, the last first, each with its sentence; what stands in code leads nowhere', async () => {
  const { folders } = await dryRunObsidianVault(archive, { vaultPath: vault });
  await importObsidianVault(archive, { vaultPath: vault, folders: folders.map((f) => ({ path: f.path, action: f.suggest })) });
  await withArchiveIndex(archive, (index) => index.sync());
  const { days } = await getDaysLeading(archive, 'People/Ana Duarte.md');
  assert.deepEqual(days.map((d) => [d.date, d.text, d.text.slice(d.start, d.end)]), [
    ['2026-03-06', 'Asked [[Ana]] and [[Bram]].', '[[Ana]]'],
    ['2026-03-04', '- [ ] Write to [her](../People/Ana%20Duarte.md) today', '[her](../People/Ana%20Duarte.md)'],
    ['2026-03-02', 'Met [[Ana Duarte]] about [[The harbour wall|the wall]].', '[[Ana Duarte]]'],
  ]);
  assert.deepEqual((await getDaysLeading(archive, 'The harbour wall.md')).days.map((d) => d.date), ['2026-03-02']);
  assert.deepEqual(await getDaysLeading(archive, 'Nobody.md'), { days: [] });
});
await check('what is seen first of the vault: the words of its days, and sentences that say something', async () => {
  const seen = await whatArrived(archive);
  assert.ok(seen.days.length && seen.days.every((d) => !d.begins.includes('<<')), JSON.stringify(seen.days));
  assert.equal(seen.linked.path, 'People/Ana Duarte.md');
  assert.ok(seen.linked.from.every((f) => /lent it to me/.test(f.sentence)), JSON.stringify(seen.linked.from));
});
await closeNoteIndex(archive); closeArchiveIndex(archive);
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
