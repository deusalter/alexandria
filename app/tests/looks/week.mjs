// Three weeks of use behind the archive: days, a draft, notes, a question, marks, a book that was removed, two versions of one
// page. For look-on-github.mjs, from app/:
//   days settings/archive two mordant tacet day night 1280x800 1920x1080 do=tests/looks/week.mjs
import fs from 'node:fs';
import path from 'node:path';
import { captureArchiveSnapshot } from '../../server/history/engine.mjs';
import { trashWork } from '../../server/import/works.mjs';

export async function prepare(dir) {
  const DAY = 864e5, at = (n) => Date.now() - n * DAY, day = (n) => { const d = new Date(at(n)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const put = (rel, words) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof words === 'string' ? words : JSON.stringify(words, null, 2)); }, gone = (rel) => fs.rmSync(path.join(dir, rel));
  const take = (n) => captureArchiveSnapshot(dir, { auto: true, day: day(n), now: at(n) });
  const entry = (n, title, words) => put(`memory/yours/${day(n)}-${title.toLowerCase().replace(/\W+/g, '-')}.md`, `---\nid: h-${day(n)}\ndate: ${day(n)}\ntitle: ${title}\nkind: journal\nvoice: human\n---\n\n${words}\n`);
  const chapters = [['Low water', '01-low-water.md'], ['The keeper’s lamp', '02-the-keeper-s-lamp.md'], ['Flood', '03-flood.md']], draft = (n) => put('manuscripts/ms-bar/manuscript.json', { id: 'ms-bar', title: 'The Bar', kind: 'novel', chapters: chapters.slice(0, n).map(([title, file], i) => ({ id: `ms-bar/0${i + 1}`, n: i + 1, title, file })) });
  const line = (id, kind, title, more = '') => put(`scholar/projects/proj-light/notes/${id}.md`, `---\nid: ${id}\nprojectId: proj-light\nkind: ${kind}\ntitle: ${title}\nstatus: open\n${more}---\n`);
  const marks = (list) => put('notes/w-walden-and-on-the-duty-of-civil-disobedience.jsonl', list.map(([quote, note], i) => JSON.stringify({ id: `a-00${i + 1}`, date: day(20), kind: note ? 'note' : 'mark', workId: 'w-walden-and-on-the-duty-of-civil-disobedience', textId: 't-walden-and-on-the-duty-of-civil-disobedience-2', quote, note })).join('\n') + '\n');

  entry(22, 'Fog', 'Fog until noon. The lamp was lit at four.'); put('memory/notes/Harbour/Keepers.md', 'Three of them, by turns.\n\nThe eldest kept the book.\n'); put('memory/notes/Harbour/Lamps.md', 'Oil until 1890, then gas.\n'); marks([['The mass of men lead lives of quiet desperation.', 'Is it said of the mass, or of men?']]); await take(22);
  draft(1); put('manuscripts/ms-bar/01-low-water.md', 'Sand as far as the post.\n'); await take(19);
  put('scholar/projects/proj-light/project.json', { id: 'proj-light', title: 'Who kept the light?', created: day(18) }); line('rn-2612060358260732', 'question', 'Who lit the lamp in winter?'); put('scholar/sources/marsh-lights-1901.json', { id: 'marsh-lights-1901', type: 'book', title: 'Lights of the Coast', author: [{ family: 'Marsh', given: 'Owen' }], issued: { 'date-parts': [[1901]] } }); await take(18);
  draft(2); put('manuscripts/ms-bar/02-the-keeper-s-lamp.md', 'She counted the steps in the dark, and there were always ninety.\n'); entry(15, 'A letter', 'A letter from the keeper of the north light.'); await take(15);
  put('memory/notes/Harbour/Keepers.md', 'Two of them, by turns, and a boy.\n\nThe eldest kept the book.\n'); marks([['The mass of men lead lives of quiet desperation.', 'Of men.'], ['Simplify, simplify.', '']]); await take(11);
  draft(3); put('manuscripts/ms-bar/03-flood.md', 'It came at noon.\n'); put('templates/note/Reading note.md', 'What it says\n'); await take(8);
  put('manuscripts/ms-bar/03-flood.md', 'It came at dusk, and nobody had the lamp.\n'); gone('memory/notes/Harbour/Lamps.md'); line('rn-2612060358260732', 'question', 'Who lit it?'); await take(5);
  entry(3, 'Rain', 'Rain. Two pages all the same.'); put('templates/note/Reading note.md', 'What it says, and where\n'); await trashWork(dir, 'w-walden-and-on-the-duty-of-civil-disobedience'); await take(3);
  put('memory/notes/Harbour/Keepers.md', 'Two of them.\n\nThe eldest kept the book.\n'); put('memory/notes/Harbour/Keepers.sync-conflict-20261221-214205-LAPTOP7.md', 'Two of them, and a dog.\n\nThe eldest kept the book.\n'); put('manuscripts/ms-bar/02-the-keeper-s-lamp.md', 'She counted the steps in the dark, and there were always ninety.\n\nTonight there were ninety-one.\n');
}

export default async ({ page, place }) => {
  if (place !== 'days') return;
  await page.waitForSelector('.ad-text:not(.old) > *'); await page.locator('.eg-row').nth(3).click(); await page.waitForFunction(() => document.querySelectorAll('.ad-text:not(.old) .ad-row').length > 4);
};
