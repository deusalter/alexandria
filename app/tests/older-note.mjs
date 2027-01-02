#!/usr/bin/env node
// Which of your older notes and days the morning page is offered: ones you wrote yourself, not what you were just in, each once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeAllArchiveIndexes } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { olderNotes } from '../server/older-note.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { failed += 1; console.log(`FAIL: ${name} — ${String(e?.message || e).replace(/\s+/g, ' ').slice(0, 600)}`); } };
const dirs = [], DAY = '2027-03-02', NOW = Date.parse(`${DAY}T08:00:00Z`), SAID = 'The keeper wrote down the weather, and under it, in a smaller hand, what he had been afraid of all night.';
/** An archive with these files, each { path: text } or { path: [text, days old] }. */
function archive(files, state = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-older-note-')); dirs.push(dir);
  for (const [f, x] of Object.entries({ ...files, 'state.json': JSON.stringify(state) })) {
    const p = path.join(dir, f), [text, old] = Array.isArray(x) ? x : [x, 90]; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text);
    const at = new Date(NOW - old * 86_400_000); fs.utimesSync(p, at, at);
  }
  return dir;
}
const ask = async (dir, day = DAY, o = {}) => (await olderNotes(dir, { day, now: NOW, ...o })).map((n) => n.id.replace('note:', ''));
const note = (n) => `memory/notes/${n}.md`, day = (d, text = SAID) => ({ [`memory/yours/${d}-a-day.md`]: `---\nid: h-${d}\ndate: ${d}\ntitle: A day\n---\n${text}\n` });

try {
  await check('with no note and no day there is nothing, and no list of notes is begun', async () => {
    const dir = archive({}); assert.deepEqual(await ask(dir), []); assert.ok(!fs.existsSync(path.join(dir, '.alexandria/notes.db')), 'a list of notes was made'); assert.deepEqual(await ask(dir, 'today'), []);
  });

  await check('it is what you wrote: not a clipping, a template, a drawing or a stub', async () => {
    const dir = archive({ [note('Sea/The second book')]: SAID, [note('Sea/tide-tables')]: `---\ntitle: Tide Tables of the North Coast\n---\n\n${SAID}`, [note('Clippings/Tides')]: `---\nsource: "https://example.org/tides"\n---\n${SAID}`, [note('By another')]: `---\nauthor: Ann Pell\n---\n${SAID}`, [note('Empty field')]: `---\nauthor:\n---\n${SAID}`, [note('Templates/Day')]: SAID, [note('_templates/Person')]: SAID,
      [note('Board')]: `---\nkanban-plugin: basic\n---\n${SAID}`, [note('Stub')]: 'Only a few words.', 'memory/notes/chart.canvas': '{}', ...day('2026-10-03'), 'memory/letters/2026-10-01-from-ann.md': `---\nid: h-letter\ndate: 2026-10-01\nkind: letter\nvoice: correspondent\n---\n${SAID}\n` });
    assert.deepEqual((await ask(dir)).sort(), ['Empty field.md', 'Sea/The second book.md', 'Sea/tide-tables.md', 'h-2026-10-03']);
    const [got] = (await olderNotes(dir, { day: DAY, now: NOW, id: 'note:Sea/The second book.md' })); assert.deepEqual(got, { id: 'note:Sea/The second book.md', date: null, title: 'The second book', content: SAID });
    const [titled] = (await olderNotes(dir, { day: DAY, now: NOW, id: 'note:Sea/tide-tables.md' })); assert.equal(titled.title, 'Tide Tables of the North Coast');
    assert.deepEqual((await olderNotes(dir, { day: DAY, id: 'h-2026-10-03' })).map((n) => [n.date, n.title, n.content.trim()]), [['2026-10-03', 'A day', SAID]]);
    assert.deepEqual(await ask(dir, DAY, { id: 'note:../../state.json' }), [], 'a file that is no note was read');
  });

  await check('what you wrote this week, were just in, or had on an earlier page is left out', async () => {
    const files = Object.fromEntries(['One', 'Two', 'Three', 'Four', 'Five'].map((n) => [note(n), SAID]));
    const dir = archive({ ...files, [note('New')]: [SAID, 2], ...day('2027-02-27'), ...day('2027-01-09'), ...day('2027-01-08') }, { lately: ['One.md', '#reader/t-1'], 'last.note': { path: 'Two.md', at: 3 }, morning: { page: { day: '2027-03-01', note: 'note:Three.md' }, past: [{ day: '2027-02-28', note: 'note:Four.md' }, { day: '2027-02-27', question: 'h-2027-01-09' }] } });
    assert.deepEqual((await ask(dir)).sort(), ['Five.md', 'h-2027-01-08']);
  });

  await check('where your notes have just come in, all their files are new, and they come all the same', async () => {
    const dir = archive(Object.fromEntries([...['One', 'Two', 'Three'].map((n) => [note(n), [SAID, 1]]), [note('Four'), SAID]]));
    assert.equal((await ask(dir)).length, 4);
  });

  await check('what you wrote on this day of another year comes first, and the rest in another order each day', async () => {
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [note(`Note ${i}`), SAID])), dir = archive({ ...many, [note('2025-03-02 At the pier')]: SAID, ...day('2024-03-02') });
    const got = await ask(dir); assert.deepEqual(got.slice(0, 2).sort(), ['2025-03-02 At the pier.md', 'h-2024-03-02']); assert.equal(got.length, 8);
    assert.deepEqual(await ask(dir), got, 'another order on the same day'); assert.ok(new Set(await Promise.all(Array.from({ length: 9 }, async (_, i) => (await ask(dir, `2027-04-0${i + 1}`))[0]))).size > 4, 'the same one day after day');
  });

  await check('what you keep from agents comes only when nothing else does', async () => {
    const rules = (...refs) => ({ 'privacy/exclusions.json': JSON.stringify({ version: 1, items: refs.map((ref) => ({ ref, kind: 'x', label: '' })) }) }), files = { [note('Own/A')]: SAID, [note('Own/B')]: SAID, [note('Open')]: SAID, ...day('2026-10-03') };
    for (const d of ['2027-04-01', '2027-04-02', '2027-04-03']) { const got = await ask(archive({ ...files, ...rules('note-folder:Own', 'h-2026-10-03') }), d); assert.equal(got[0], 'Open.md'); assert.equal(got.length, 4); }
  });

  await check('words in a script without spaces are as long as others, a plain text is a note too, and tasks and links do not stand in the way', async () => {
    const ja = '風の強い夜、灯台守は二冊目の帳面を開き、海が彼に言ったことを書いた。それは多くはなかったが、灯が冷える前に覚えてしまった。', th = 'คืนที่ลมแรงนั้นคนเฝ้าประภาคารเปิดสมุดเล่มที่สองแล้วเขียนสิ่งที่ทะเลบอกเขาไว้ในนั้น';
    const dir = archive({ [note('Ja')]: ja, [note('Th')]: th, 'memory/notes/Plain.txt': SAID, [note('Kurz')]: '灯台', ...day('2026-10-03', ja), ...day('2026-10-04', '海') }); assert.deepEqual((await ask(dir)).sort(), ['Ja.md', 'Plain.txt', 'Th.md', 'h-2026-10-03']);
    const tasks = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [note(`Tasks ${i}`), i % 2 ? '- [ ] ask the harbourmaster about the boat and the oil\n'.repeat(4) : '- [How lighthouses work, from the beginning](https://example.org/a)\n- [[A long name of another note about the sea]]\n'.repeat(3)])), many = archive({ ...tasks, [note('One')]: SAID, [note('Two')]: `- [ ] a task\n\n${SAID}` });
    for (let i = 1; i < 9; i++) assert.deepEqual((await ask(many, `2027-04-0${i}`)).sort(), ['One.md', 'Two.md']);
  });

  await check('notes of short lines and fields do not stand in the way, however many there are', async () => {
    const list = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [note(`List ${i}`), [`- bread and milk and eggs for week ${i}\n`.repeat(6), `Status:: draft for the second part of the book, begun in the spring.\nWith:: the harbourmaster and his two brothers from the island\n`, 'the boat again\nnobody at the pier\nask Ann'][i % 3]]));
    const dir = archive({ ...list, [note('One')]: SAID, [note('Two')]: `Status:: draft\n\n- ${SAID} #sea` }); for (let i = 10; i < 30; i++) assert.deepEqual((await ask(dir, `2027-04-${i}`)).sort(), ['One.md', 'Two.md'], String(i));
  });

  await check('what a reading app wrote out of a book is not yours', async () => {
    const line = 'I went to the woods because I wished to live deliberately, to front only the essential facts of life.', dir = archive({ [note('Books/Walden')]: `# Walden\n\n## Metadata\n- Author: [[Henry David Thoreau]]\n- Category: #books\n\n## Highlights\n- ${line} ([Location 12](https://example.org/12))\n`, [note('Books/Walden 2')]: `---\nkindle-sync:\n  title: Walden\n  author: Henry David Thoreau\n---\n## Highlights\n${line}\n`, [note('Books/Walden 3')]: `**Author:** Henry David Thoreau\n\n${line}\n`,
      'memory/notes/My Clippings.txt': SAID, 'memory/notes/from the reader.txt': `Walden (Thoreau)\r\n- Your Highlight on page 5 | Location 60-62 | Added on Monday, March 1, 2027\r\n\r\n${line}\r\n==========\r\n`.repeat(3), [note('Own')]: `## Highlights\n\n${SAID}`, [note('Drawn')]: `The pier\n==========\n\n${SAID}` });
    assert.deepEqual((await ask(dir)).sort(), ['Drawn.md', 'Own.md']); assert.deepEqual(await ask(dir, DAY, { id: 'note:Books/Walden.md' }), []);
  });

  await check('the page asks for them over the wire, and a note that is gone is none', async () => {
    const dir = archive({ [note('One')]: SAID }), srv = await startServer({ archiveDir: dir, port: 0 }), get = async (q) => (await (await fetch(`http://127.0.0.1:${srv.port}/api/morning/note?${q}`, { headers: { 'X-Alexandria-Token': srv.token } })).json()).notes;
    try { assert.deepEqual((await get(`day=${DAY}`)).map((n) => n.content), [SAID]); fs.rmSync(path.join(dir, note('One'))); assert.deepEqual(await get(`day=${DAY}&id=note:One.md`), []); } finally { await srv.close(); }
  });
} finally {
  closeAllNoteIndexes(); await closeAllArchiveIndexes();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
console.log(failed ? `failed: ${failed}` : 'all passed'); process.exit(failed ? 1 : 0);
