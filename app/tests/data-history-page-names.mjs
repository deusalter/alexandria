// What the pages of an earlier day are called: as they are called now, or as they were on that day when they are gone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, getHistoryDay, listHistoryDays, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { nameOfCopyBefore, nameOfPage, withNames } from '../server/history/page-names.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed += 1; console.log(`FAIL: ${name}\n  ${e.stack}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-page-names-')), at = (rel) => path.join(dir, rel);
const put = (rel, v) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof v === 'string' ? v : JSON.stringify(v)); };
const gone = (rel) => fs.rmSync(at(rel), { recursive: true });
try {
  await ensureArchiveLayout(dir);
  const line = (title) => `---\nid: rn-1\nkind: question\ntitle: "${title}"\n---\n\nWords.\n`;
  put('books/w-tides/meta.json', { id: 'w-tides', title: 'A Year of Tides', author: 'Owen Marsh' });
  put('books/w-bar/meta.json', { id: 'w-bar', title: 'The Bar: a Survey', author: 'Unknown' });
  put('notes/w-tides.jsonl', '{"id":"a-1","quote":"x"}\n'); put('notes/w-old-pilot.jsonl', '{"id":"a-2","quote":"x"}\n'); put('notes/w-lights.jsonl', '{"id":"a-3","quote":"x"}\n');
  put('trash/books/w-lights-1-ab/trash-meta.json', { id: 'w-lights-1-ab', originalId: 'w-lights', title: 'Lights & Lamps', author: 'Unknown', trashedAt: '2026-12-01T00:00:00Z' });
  put('scholar/sources/marsh-1901.json', { id: 'marsh-1901', title: 'Lights of the Coast', author: [{ family: 'Marsh', given: 'Owen' }], issued: { 'date-parts': [[1901]] } });
  put('scholar/quotations/q-1.json', { id: 'q-1', quote: 'The lamp was lit at four, and nobody came to see it burn.', workTitle: 'A Year of Tides' });
  put('scholar/projects/proj-light/project.json', { id: 'proj-light', title: 'Who kept the light?' });
  put('scholar/projects/proj-light/notes/rn-1.md', line('Who lit it?')); put('scholar/projects/proj-light/notes/rn-2.md', line('Who paid?'));
  put('summons/s-1.json', { id: 's-1', turns: [{ by: 'claude', text: 'No.' }, { by: 'you', text: 'Who came before?' }] }); put('summons/s-2.json', '{"half');
  put('discoveries/d-1.json', { id: 'd-1', title: 'Two lamps, one keeper' });
  put('manuscripts/ms-salt/manuscript.json', { id: 'ms-salt', title: 'Salt', chapters: [{ n: 1, title: 'The keeper’s lamp', file: '01-the-keeper-s-lamp.md' }, { n: 2, title: 'Où ?', file: '02-ou.md' }] });
  put('manuscripts/ms-salt/01-the-keeper-s-lamp.md', 'One.'); put('manuscripts/ms-salt/02-ou.md', 'Two.'); put('manuscripts/ms-salt/spare.md', 'Loose.');
  put('memory/notes/Bar/Keepers.md', 'Three.\n');
  const { id } = await captureArchiveSnapshot(dir, { auto: true, day: '2026-12-10' });
  const names = async () => Object.fromEntries((await withNames(dir, id, (await getHistoryDay(dir, id)).files)).map((f) => [f.path, 'name' in f ? [f.name, f.of] : null]));

  await check('what is as it was needs no name', async () => assert.ok(Object.values(await names()).every((n) => n === null)));
  // One thing changes in each place, or goes.
  gone('books/w-tides'); gone('books/w-bar'); for (const b of ['w-tides', 'w-old-pilot', 'w-lights']) put(`notes/${b}.jsonl`, '');
  put('scholar/sources/marsh-1901.json', { id: 'marsh-1901', title: 'Lights of the North Coast', author: [{ literal: 'The Board' }] }); gone('scholar/quotations/q-1.json');
  put('scholar/projects/proj-light/notes/rn-1.md', line('Who lit it in winter?')); gone('scholar/projects/proj-light/notes/rn-2.md');
  gone('summons'); gone('discoveries/d-1.json'); put('memory/notes/Bar/Keepers.md', 'Two.\n'); put('manuscripts/ms-salt/spare.md', 'Loose words.');
  put('manuscripts/ms-salt/manuscript.json', { id: 'ms-salt', title: 'Salt and Rope', chapters: [{ n: 1, title: 'The keeper’s two lamps', file: '01-the-keeper-s-lamp.md' }] }); put('manuscripts/ms-salt/01-the-keeper-s-lamp.md', 'One, two.'); gone('manuscripts/ms-salt/02-ou.md');
  const now = await names();
  const is = (rel, name, of = null) => assert.deepEqual(now[rel], [name, of], rel);
  await check('a book and its marks go by its title, also when it is gone, and when only the trash knows it', () => {
    is('books/w-tides/meta.json', 'A Year of Tides', 'Owen Marsh'); is('notes/w-tides.jsonl', 'A Year of Tides', 'Owen Marsh'); is('books/w-bar/meta.json', 'The Bar: a Survey');
    is('notes/w-lights.jsonl', 'Lights & Lamps'); is('notes/w-old-pilot.jsonl', 'Old pilot');
  });
  await check('a source, a question and a quotation are called by their words', () => {
    is('scholar/sources/marsh-1901.json', 'Lights of the North Coast', 'The Board'); is('scholar/quotations/q-1.json', '“The lamp was lit at four, and nobody came…”', 'A Year of Tides');
    is('scholar/projects/proj-light/notes/rn-1.md', 'Who lit it in winter?', 'Who kept the light?'); is('scholar/projects/proj-light/notes/rn-2.md', 'Who paid?', 'Who kept the light?');
  });
  await check('a conversation, a discovery and a chapter too; one that cannot be read still says what it is', () => {
    is('summons/s-1.json', '“Who came before?”'); is('summons/s-2.json', 'A conversation'); is('discoveries/d-1.json', 'Two lamps, one keeper');
    is('manuscripts/ms-salt/01-the-keeper-s-lamp.md', 'The keeper’s two lamps', 'Salt and Rope'); is('manuscripts/ms-salt/02-ou.md', 'Où ?', 'Salt and Rope'); is('manuscripts/ms-salt/manuscript.json', 'Salt and Rope');
  });
  await check('a note, and a file of yours in a draft, keep the names of their files', () => { assert.equal(now['memory/notes/Bar/Keepers.md'], null); assert.equal(now['manuscripts/ms-salt/spare.md'], null); });
  await check('a chapter without a title goes by its place in the draft, not by the number of its file; in an essay it has none', async () => {
    const chapters = [{ n: 3, title: '', file: '03-chapter.md' }, { n: 1, title: '', file: '01-chapter.md' }];
    for (const [id, kind] of [['ms-weir', 'novel'], ['ms-ferry', 'essay']]) { put(`manuscripts/${id}/manuscript.json`, { id, kind, title: 'Weir', chapters }); for (const c of chapters) put(`manuscripts/${id}/${c.file}`, 'Words.'); }
    assert.deepEqual(await nameOfPage(dir, 'manuscripts/ms-weir/03-chapter.md'), { name: 'Chapter 1', of: 'Weir' }); assert.equal((await nameOfPage(dir, 'manuscripts/ms-weir/01-chapter.md')).name, 'Chapter 2');
    assert.equal((await nameOfPage(dir, 'manuscripts/ms-ferry/03-chapter.md')).name, 'Untitled');
    assert.match(await nameOfCopyBefore(dir, '2026-12-10', 'manuscripts/ms-weir/03-chapter.md'), /^Before Chapter 1 came back/);
    gone('manuscripts/ms-weir'); gone('manuscripts/ms-ferry');
  });
  await check('one page by itself is called the same, and nothing is written', async () => {
    assert.deepEqual(await nameOfPage(dir, 'notes/w-lights.jsonl'), { name: 'Lights & Lamps', of: null }); assert.equal(await nameOfPage(dir, 'memory/notes/Bar/Keepers.md'), null);
    assert.deepEqual(await nameOfPage(dir, 'manuscripts/ms-salt/02-ou.md', id), { name: 'Où ?', of: 'Salt and Rope' }, 'one that is gone, as on its last day'); assert.equal(await nameOfPage(dir, 'manuscripts/ms-salt/02-ou.md'), null);
    assert.ok(!fs.existsSync(at('books/w-tides')));
  });
  await check('the copy that is kept before something comes back says so as you would', async () => {
    put('memory/yours/2026-12-09.md', 'One.\n'); const day = (await captureArchiveSnapshot(dir, { auto: true, day: '2026-12-11' })).id;
    put('memory/yours/2026-12-09.md', 'Two.\n'); put('memory/notes/Bar/Keepers.md', 'Four.\n'); put('manuscripts/ms-salt/01-the-keeper-s-lamp.md', 'One, two, three.');
    const back = async (relPath) => restorePageVersion(dir, { relPath, versionId: 'snap:' + day });
    for (const rel of ['memory/yours/2026-12-09.md', 'memory/notes/Bar/Keepers.md', 'manuscripts/ms-salt/01-the-keeper-s-lamp.md']) await back(rel);
    await restoreArchiveToDaySafe(dir, id, { keepNewerFiles: false });
    const said = (await listHistoryDays(dir)).days.map((d) => d.name).filter(Boolean).sort();
    assert.deepEqual(said, ['Before 9 December 2026 came back from 11 December 2026', 'Before Keepers came back from 11 December 2026', 'Before The keeper’s two lamps came back from 11 December 2026', 'Before going back to 10 December 2026']);
    const draft = (await listPageHistory(dir, { relPath: 'manuscripts/ms-salt/01-the-keeper-s-lamp.md' })).versions.map((v) => v.name || '');
    assert.ok(!draft.some((n) => /restor|\d{4}-\d{2}/i.test(n)), draft.join(' / '));
  });
  await check('and so for every day of the daybook that the app wrote, and for what has no title', async () => {
    const entry = (title) => `---\nid: h-1\ndate: 2026-12-08\ntitle: ${title}\n---\n\nMist.\n`, long = 'Of the keepers who came before, and of what each of them wrote down in the winter when nobody came to read it';
    const is = async (rel, name) => assert.equal(await nameOfCopyBefore(dir, '2026-12-11', rel), `Before ${name} came back from 11 December 2026`);
    put('memory/yours/2026-12-08-8-december-2026.md', entry('8 December 2026')); await is('memory/yours/2026-12-08-8-december-2026.md', '8 December 2026');
    put('memory/yours/2026-12-08-winter-walk.md', entry('Winter walk')); await is('memory/yours/2026-12-08-winter-walk.md', 'Winter walk');
    put('memory/yours/2026-12-07-2026-12-07.md', entry('2026-12-07')); await is('memory/yours/2026-12-07-2026-12-07.md', '7 December 2026');
    await is('memory/yours/2026-12-06-6-december-2026.md', '6 December 2026'); await is('memory/yours/2026-12-06-a-gale.md', 'A gale'); // gone since
    await is('memory/yours/words.jsonl', 'Words you looked up'); await is('manuscripts/ms-salt/03-chapter.md', 'Chapter 3'); await is('manuscripts/ms-salt/spare.md', 'spare');
    put('memory/notes/2026-12-09.md', 'A note.\n'); await is('memory/notes/2026-12-09.md', '2026-12-09');
    const cut = await nameOfCopyBefore(dir, '2026-12-11', `memory/notes/${long}.md`);
    assert.ok(cut.length <= 120 && cut.endsWith('… came back from 11 December 2026'), cut);
    assert.equal(await nameOfCopyBefore(dir, '2026-12-11', null, { undo: true }), 'Before going back was undone');
  });
  await check('a day kept before a page came back does not say its name once the page is forgotten', async () => {
    const said = async () => (await listHistoryDays(dir)).days.map((d) => d.name).filter(Boolean).sort();
    const days = () => fs.readdirSync(at('history/days')).map((f) => fs.readFileSync(at(`history/days/${f}`), 'utf8')).join('\n');
    const was = await said();
    assert.ok(was.includes('Before 9 December 2026 came back from 11 December 2026') && was.includes('Before Keepers came back from 11 December 2026'), was.join(' / '));
    // Two that an earlier version of the app kept: of the same page, and of one that is not forgotten.
    const some = fs.readdirSync(at('history/days')).map((f) => JSON.parse(fs.readFileSync(at(`history/days/${f}`), 'utf8'))).find((d) => d.name?.startsWith('Before Keepers'));
    const { namedAfter, ...plain } = some;
    put('history/days/2026-12-11T01-00-00Z-old.json', { ...plain, id: '2026-12-11T01-00-00Z-old', name: 'Before restoring Keepers.md (2026-12-10)' });
    put('history/days/2026-12-11T02-00-00Z-old.json', { ...plain, id: '2026-12-11T02-00-00Z-old', name: 'Before restoring 2026-12-09.md (2026-12-10)' });
    const long = `${'Salt and rope '.repeat(9)}.md`, one = plain.files.find((f) => f.path === 'memory/yours/2026-12-09.md');
    put('history/days/2026-12-11T02-30-00Z-old.json', { ...plain, id: '2026-12-11T02-30-00Z-old', name: `Before restoring ${long} (2026-12-10)`.slice(0, 120), files: [...plain.files, { ...one, path: `memory/notes/${long}` }] });
    put('history/days/2026-12-11T02-40-00Z-old.json', { ...plain, id: '2026-12-11T02-40-00Z-old', name: 'Before restoring archive to 2026-12-10' });
    await forgetHistoryPaths(dir, { relPath: 'memory/notes/Bar/Keepers.md' });
    assert.deepEqual(await said(), [...was.map((n) => (n.startsWith('Before Keepers') ? 'Before a page came back from 11 December 2026' : n)), 'Before a page came back', 'Before restoring 2026-12-09.md (2026-12-10)', `Before restoring ${long}`.slice(0, 120), 'Before restoring archive to 2026-12-10'].sort());
    assert.ok(!days().includes('Keepers'));
    // One that comes only now, from another computer.
    put('history/days/2026-12-11T03-00-00Z-far.json', { ...some, id: '2026-12-11T03-00-00Z-far' });
    assert.ok(!(await said()).some((n) => n.includes('Keepers')));
    // The page may be made anew: what comes back of it then has its name again.
    assert.equal(await nameOfCopyBefore(dir, '2026-12-11', 'memory/notes/Bar/Keepers.md'), 'Before Keepers came back from 11 December 2026');
  });
} finally { closeAllNoteIndexes(); fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
