#!/usr/bin/env node
// Moving in from Obsidian: a daily note is the day its name means, however people write a day, and links to it lead there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontMatter } from '../server/front-matter.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { daysHere } from '../server/notes/days-here.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { calledOf } from '../ui/js/mind/dates.js';
import { byFormat, dayAtHead, dayCalled, daysNamed } from '../ui/js/mind/day-names.js';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 900)}`);
  }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-days-named-'));
const vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive');
/** The name of each note -> the day it is. */
const DAYS = {
  'Compact/20240301.md': '2024-03-01', 'Compact/20240302.md': '2024-03-02', 'Compact/20240303.md': '2024-03-03',
  'Dots/01.03.2023.md': '2023-03-01', 'Dots/02.03.2023.md': '2023-03-02', 'Dots/28.03.2023.md': '2023-03-28',
  'American/03-04-2022.md': '2022-03-04', 'American/03-05-2022.md': '2022-03-05', 'American/03-25-2022.md': '2022-03-25',
  'American dots/03.04.2018.md': '2018-03-04', 'American dots/03.05.2018.md': '2018-03-05', 'American dots/03.25.2018.md': '2018-03-25',
  'Tag/01.02.2017.md': '2017-02-01',
  'Words/March 1st, 2021.md': '2021-03-01', 'Words/Tuesday, 2 March 2021.md': '2021-03-02', 'Words/3. März 2021.md': '2021-03-03',
  'Diary/2020/01/05.md': '2020-01-05', 'Diary/2020/01/06.md': '2020-01-06', 'Diary/2020/01/07.md': '2020-01-07',
  'Set/19/050319.md': '2019-03-05', 'Set/19/060319.md': '2019-03-06', 'Set/19/070319.md': '2019-03-07',
};
const OTHERS = {
  'Book/01 Morning.md': 'One.\n', 'Book/02 Noon.md': 'Two.\n', 'Book/03 Night.md': 'Three.\n',
  'Slips/202403011530.md': '# Frost\n', 'Slips/202403011531.md': '# Thaw\n', 'Slips/202403011532.md': '# Ice\n',
  'Home.md': '[[20240301]] [[Dots/02.03.2023|then]] [[03-04-2022]] [[March 1st, 2021]] [[Diary/2020/01/05#Evening]] ![[20240302]] [[3. März 2021]] [[03.04.2018]] [[03.05.2018]]\n\n[[20240309]] [[04-03-2022]] [[05]]\n',
};
const put = (f, text) => {
  fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
  fs.writeFileSync(path.join(vault, f), text);
};
for (const f of Object.keys(DAYS)) put(f, `What was on ${f}\n`);
for (const [f, text] of Object.entries(OTHERS)) put(f, text);
put('.obsidian/daily-notes.json', JSON.stringify({ folder: 'Set', format: 'YY/DDMMYY' }));
fs.mkdirSync(archive);
const said = async () => (await dryRunObsidianVault(archive, { vaultPath: vault })).folders.map(({ path: p, suggest }) => ({ path: p, action: suggest }));

try {
  await check('a day whose title is its date, in whatever words, has no other name; one that says more keeps it', () => {
    const only = {
      '9 June 2024': '2024-06-09T10:30:00', 'Sunday, June 9th, 2024': '2024-06-09 10:30', 'The 5th of May 2024': '2024-05-05', 20240505: '2024-05-05', '05.05.24': '2024-05-05', '5/14/24': '2024-05-14',
      'Montag, 13. Mai 2024': '2024-05-13', 'lundi 13 mai 2024': '2024-05-13', '13 de mayo de 2024': '2024-05-13', '3. März 2024': '2024-03-03', '2024-05-14T09:00': '2024-05-14', '2024-05-14 09:00:12': '2024-05-14', '2024-05-14T09:00:12.120Z': '2024-05-14',
    };
    for (const [title, date] of Object.entries(only)) assert.equal(calledOf({ title, date }), '', title);
    for (const title of ['May 2024', '13. Mai 2024: am See', 'Lamps/13 May 2024', '14. Mai 2024', '13.05.23', '13 lamps, 2024', '20240514', '2024-05-13 at 09:00', 'Das 13. Kapitel 2024', 'Winter']) assert.equal(calledOf({ title, date: '2024-05-13T08:00' }), title);
  });
  await check('names in many hands and languages, and what is no day', () => {
    const all = { '1er mars 2024': '2024-03-01', '1 de marzo de 2024': '2024-03-01', '2024_03_01': '2024-03-01', '2024年3月1日': '2024-03-01', 'Sat 2 Nov 2024': '2024-11-02', '2023/03-March/5 Sunday': '2023-03-05', '2023-03/05': '2023-03-05', '2023-03 March/05': '2023-03-05', '2023/3月/05': '2023-03-05', '2023-03月/05': '2023-03-05' };
    for (const [name, day] of Object.entries(all)) assert.deepEqual(daysNamed(name), [day], name);
    for (const name of ['202403011530', 'Book 7', 'v1.2 notes', '12.12.12', '2024-02-31', '2025-W05', '2025-01', 'March 2024', '05', '1/2/3', '2023/01/01 Lamp', '2024-11 Novel/01', '2024/11 Novel/01', 'Version 1.2.2024']) assert.deepEqual(daysNamed(name), [], name);
    assert.deepEqual([daysNamed('03-04-2024'), daysNamed('03-04-2024', true)], [['2024-04-03', '2024-03-04'], ['2024-03-04']]);
    assert.equal(byFormat('YYYY/MM-MMMM/[on] dddd, MMMM Do')('2024/03-March/on Friday, March 1st'), '2024-03-01');
    assert.deepEqual(['Wednesday', 'Friday', 'Wednesday market', 'Th'].map((title) => calledOf({ title, date: '2026-12-23' })), ['', 'Friday', 'Wednesday market', 'Th']);
    assert.equal(byFormat('gggg-[W]ww')('2024-W10'), null);
  });
  await check('a folder of them goes to the Daybook, and none of it is taken for a manuscript', async () => {
    const to = Object.fromEntries((await said()).map((f) => [f.path, f.action]));
    for (const f of Object.keys(DAYS)) assert.equal(to[path.posix.dirname(f)], 'daybook', f);
    assert.deepEqual([to.Book, to.Slips], ['manuscript', 'notes']);
  });
  await check('each comes as its own day, not as the day its file was written, and what links to it leads there', async () => {
    const report = await importObsidianVault(archive, { vaultPath: vault, folders: await said() });
    assert.deepEqual([report.daybookEntries, report.errors], [Object.keys(DAYS).length, []]);
    const dir = path.join(archive, 'memory', 'yours'), got = {};
    for (const name of fs.readdirSync(dir)) {
      const { fm, body } = parseFrontMatter(fs.readFileSync(path.join(dir, name), 'utf8'));
      got[body.trim().replace('What was on ', '')] = fm.date;
      assert.equal(fm.title, fm.date, 'called by its day');
    }
    assert.deepEqual(got, DAYS);
    assert.deepEqual(report.unresolved.map((x) => x.link).sort(), ['[[04-03-2022]]', '[[05]]', '[[20240309]]']);
    const leads = await daysHere(archive);
    const { dayCalled } = await import('../ui/js/mind/day-names.js'), days = fs.readdirSync(dir).map((source) => ({ source, date: source.slice(0, 10) }));
    assert.equal(dayCalled('03.04.2018', days).date, '2018-03-04');
    assert.deepEqual([leads('2024-03-01'), leads('01.03.2024'), leads('02.03.2024 Lamp')], [true, true, false]);
  });
  await check('a day whose name goes on after its date is that day, and only a link by its whole name leads there', async () => {
    for (const [name, day] of Object.entries({ '20240301 Lamp': '2024-03-01', '01.03.2024 Meeting': '2024-03-01', '1 March 2024 Lamp': '2024-03-01', 'March 1st, 2024 - Lamp': '2024-03-01', '2024_3_1 Lamp': '2024-03-01', '25-03-2024 Lamp': '2024-03-25' })) assert.equal(dayAtHead(name), day, name);
    for (const name of ['20240301', '202403011530 Lamp', '20240231 Lamp', '03-04-2024 Lamp', '12 Years 2024 Lamp', '12.03.2024 Tuesday', '1.2.3 Lamp', 'Chapter 1 2024 Lamp']) assert.equal(dayAtHead(name), null, name);
    const vault2 = path.join(tmp, 'vault-2'), third = path.join(tmp, 'third');
    fs.mkdirSync(path.join(vault2, 'Journal'), { recursive: true });
    fs.mkdirSync(third);
    for (const name of ['2024-02-27', '2024-02-28', '2024-02-29', '20240301 Lamp', '02.03.2024 Meeting']) fs.writeFileSync(path.join(vault2, 'Journal', name + '.md'), 'Rain.\n');
    fs.writeFileSync(path.join(vault2, 'Home.md'), '[[20240301 Lamp]] [[02.03.2024 Meeting]] [[20240301 Boat]] [[20240301 Lam]]\n');
    fs.writeFileSync(path.join(vault2, 'Journal', '03.04.2018 Lamp.md'), '---\ndate: 2018-03-04\n---\nWind.\n');
    const report = await importObsidianVault(third, { vaultPath: vault2, folders: [{ path: 'Journal', action: 'daybook' }, { path: '', action: 'notes' }] });
    const days = fs.readdirSync(path.join(third, 'memory', 'yours')).map((source) => ({ source, date: source.slice(0, 10) }));
    assert.deepEqual(days.map((d) => d.date).sort(), ['2018-03-04', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02']);
    assert.deepEqual([report.unresolved.map((x) => x.link), dayCalled('20240301 Lamp', days)?.date, dayCalled('20240301 Boat', days)], [['[[20240301 Boat]]', '[[20240301 Lam]]'], '2024-03-01', null]);
    const two = [{ date: '2024-03-02', source: '2024-03-02-20240302.md' }, { date: '2024-03-02', source: '2024-03-02-20240302-2.md' }];
    assert.deepEqual([dayCalled('20240302 Лампа', two), dayCalled('20240302', two)?.source], [null, two[0].source], 'names whose letters the file does not have');
    assert.equal(dayCalled('12.03.2024 Tuesday', [{ date: '2024-03-12', source: '2024-03-12-20240312.md' }])?.date, '2024-03-12');
    await closeNoteIndex(third);
    await closeArchiveIndex(third);
  });
  await check('those that came as notes with an earlier version do not come again as days', async () => {
    const second = path.join(tmp, 'second');
    fs.mkdirSync(second);
    const as = (action) => importObsidianVault(second, { vaultPath: vault, folders: [{ path: '', action: 'notes' }, { path: 'Compact', action }] });
    await as('notes');
    const dry = await dryRunObsidianVault(second, { vaultPath: vault });
    assert.equal(dry.folders.find((f) => f.path === 'Compact').suggest, 'notes');
    assert.equal(dry.totals.same, dry.totals.files);
    await closeNoteIndex(second);
    await closeArchiveIndex(second);
  });
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
