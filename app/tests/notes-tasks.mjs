#!/usr/bin/env node
// What a note asks in the words of Tasks is read by rules: which tasks, in what order, under what, and what is said when a line
// is not known. And a tag that is looked for is the tag, with those under it, and not the word.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { listNotes } from '../server/notes/store.mjs';
import { Unknown } from '../ui/js/mind/base-read.js';
import { hasTag, tagsAsked } from '../ui/js/mind/tags.js';
import { readTasks, tasksIn, theTasks } from '../ui/js/mind/tasks-read.js';

let failed = 0;
const check = async (name, f) => { try { await f(); console.log('PASS ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ' — ' + e.message); } };
const NOW = new Date(2026, 2, 18, 9); // a Wednesday
const rows = [
  { path: 'Boats/Marten.md', tasks: tasksIn('- [ ] Tar the hull 📅 2026-03-20 #yard\n- [x] Mend the net ✅ 2026-03-01\n* [ ] Ask about the rope [due:: 2026-03-17] ⏫\n```\n- [ ] not one\n```\n> 1. [ ] Count the oars 🔁 every week 📅 2026-04-02') },
  { path: 'Yard.md', tasks: tasksIn('- [ ] Sweep 🔽\n- [-] Sell the old sail 📅 2026-03-19\n- [/] Paint 🛫 2026-05-01 #yard/shed') },
  { path: '2026-03-18.md', name: '18 March 2026', href: '#x', tasks: tasksIn('- [ ] Buy bread') },
];
const of = text => theTasks(readTasks(text, NOW), rows), says = text => of(text).groups.flatMap(g => g.tasks.map(t => t.text.split(' ')[0])).join();
const unknown = (text, line = text) => assert.throws(() => readTasks(text, NOW), e => e instanceof Unknown && e.message === line, text);

await check('a text has its tasks, on their lines, and none out of code', () => assert.deepEqual(rows[0].tasks.map(t => [t.line, t.status, t.done]), [[1, ' ', false], [2, 'x', true], [3, ' ', false], [7, ' ', false]]));
await check('what is done, what is not, and what was given up', () => {
  assert.equal(says('not done'), 'Ask,Tar,Count,Buy,Paint,Sweep'); // by the day it is due, then by how much it matters
  assert.equal(says('done\nsort by path'), 'Mend,Sell');
});
await check('days, as they are written and as people say them', () => {
  for (const [ask, want] of [['due before today', 'Ask'], ['due on or before 2026-03-20', 'Ask,Tar'], ['due after tomorrow', 'Tar,Count'], ['due this week', 'Ask,Tar'], ['due before next week', 'Ask,Tar'], ['due next month', 'Count'], ['due 2026-03-20', 'Tar'], ['due before in 2 weeks', 'Ask,Tar'], ['due in 2 days', 'Tar'], ['due after 1 week ago', 'Ask,Tar,Count'], ['due 2026-03-17 2026-03-20', 'Ask,Tar'], ['no due date', 'Buy,Paint,Sweep'], ['has due date', 'Ask,Tar,Count'], ['starts before tomorrow\nhas start date', ''], ['starts after today\nhas start date', 'Paint']]) assert.equal(says('not done\n' + ask), want, ask);
});
await check('words, tags, folders, how much it matters', () => {
  for (const [ask, want] of [['path includes boats', 'Ask,Tar,Count'], ['path does not include Boats', 'Buy,Paint,Sweep'], ['folder includes Boats', 'Ask,Tar,Count'], ['description includes ROPE', 'Ask'], ['tags include #yard', 'Tar,Paint'], ['tag does not include #yard', 'Ask,Count,Buy,Sweep'], ['has tags', 'Tar,Paint'], ['priority is high', 'Ask'], ['priority below none', 'Sweep'], ['is recurring', 'Count']]) assert.equal(says('not done\n' + ask), want, ask);
});
await check('how much it matters, in the words of Dataview; and OR among words that are looked for', () => {
  const its = text => theTasks(readTasks(text, NOW), [{ path: 'A.md', tasks: tasksIn('- [ ] One [priority:: high]\n- [ ] Now OR never') }]).groups.flatMap(g => g.tasks.map(t => t.text.split(' ')[0])).join();
  assert.deepEqual([its('priority is high'), its('description includes now OR never')], ['One', 'Now']);
});
await check('lines in brackets, with AND, OR and NOT', () => {
  assert.equal(says('not done\n(due before tomorrow) OR (description includes bread)'), 'Ask,Buy');
  assert.equal(says('(not done) AND (path includes Boats) AND NOT (is recurring)'), 'Ask,Tar');
  assert.equal(says('NOT ((done) OR (path includes Boats))'), 'Buy,Paint,Sweep');
});
await check('their order, their groups, and how many; how it looks is passed over', () => {
  assert.equal(says('# all of it\nnot done\nsort by priority\nsort by due reverse\nlimit 2\nhide backlink\nshort mode'), 'Ask,Buy');
  assert.deepEqual(of('not done\ngroup by filename\nlimit to 5 tasks').groups.map(g => [g.name, g.tasks.length]), [['18 March 2026', 1], ['Marten', 3], ['Yard', 1]]);
  assert.deepEqual(of('not done\ngroup by due').groups.map(g => g.name), ['17 March 2026', '20 March 2026', '2 April 2026', 'No date']);
  assert.equal(of('not done').groups[0].name, null);
});
await check('what is not known here is named', () => { for (const line of ['filter by function task.done', 'due before someday', 'sort by moonlight', '(done) XOR (not done)', 'heading includes Yard', 'path includes {{query.file.path}}', 'description includes rope OR description includes oars', 'group by constructor', 'sort by constructor']) unknown(line); unknown('not done\npath regex matches /x/', 'path regex matches /x/'); });

await check('what is typed is a tag where it is written as one', () => {
  assert.deepEqual(tagsAsked('#Book emma'), { tags: ['book'], rest: 'emma' });
  assert.deepEqual(tagsAsked('tag:#harbour/boats tag:x'), { tags: ['harbour/boats', 'x'], rest: '' });
  for (const s of ['C# notes', '#1', 'tags', 'a#b', '']) assert.deepEqual(tagsAsked(s).tags, [], s);
  assert.deepEqual([hasTag('Out. #walk/far', 'walk'), hasTag('#walking', 'walk'), hasTag('a walk', 'walk'), hasTag('(#日記)', '日記')], [true, false, false, true]);
});
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-tags-')), put = (name, text) => { const f = path.join(root, 'memory', 'notes', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put('Emma.md', '---\ntags: [book]\n---\nA matchmaker.\n'); put('Stoner.md', 'A teacher. #book/american\n'); put('The book of hours.md', 'A book, and no tag.\n'); put('Bookish.md', '#bookish\n'); put('Harbour.canvas', '{"nodes":[],"edges":[]}');
const names = async q => { const got = await listNotes(root, { q }); assert.equal(got.total, got.notes.length); return got.notes.map(n => n.path).sort().join(); };
await check('the notes with a tag are found by it, not those that say the word', async () => {
  assert.equal(await names('#book'), 'Emma.md,Stoner.md');
  assert.equal(await names('tag:book teacher'), 'Stoner.md');
  assert.equal(await names('#booki'), 'Bookish.md', 'while it is still typed');
  assert.match(await names('#hours'), /The book of hours/, 'where nothing has the tag it is a word');
  assert.equal((await names('book')).split(',').length, 4, 'the word finds all that say it');
});
await closeNoteIndex(root);
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
