// The novelist, the chapter and the quotations are invented.
import fs from 'node:fs';
import path from 'node:path';
import { chapterFileName } from '../../server/manuscripts/paths.mjs';

const id = 'ms-the-winter-post', title = 'The Winter Post', head = 'The letter';
const chapter = `By four o’clock the river had been closed for an hour. A strip of black water lay between the ice and the bank. It was as wide as a doorstep and it was the only thing moving in the town.

Alma had turned the lamps down. Behind the grille she could see her own hands reflected in the glass, and beyond them, very faintly, the face of a man who had been waiting since three.

“Your name is on the list,” she said.

He shook his head. From the inside pocket of his coat he took a square of oilskin and unfolded it on the counter. A little water ran out.

Inside was the brass key to the ferry office. There was still a thread of scarlet wool in the bow.

Alma touched it with one finger. She had tied that thread herself, on a morning in May when the ferry was new and neither of them had thought to ask what would happen in winter.

“Where did you get this?”

The man looked past her at the pigeonholes, each with its little white number. He had come, he said, about a letter.`;
const notes = {
  'The crossing': 'The ferry office has no lock. The brass key opens the post office across the river.',
  'Alma': 'Alma first came to town in October, after the ferry had stopped running.',
  'The post office': 'At the counter she turns the bell round so the dent faces her.',
};
export function prepare(dir) {
  const ms = path.join(dir, 'manuscripts', id), folder = path.join(dir, 'memory/notes', title);
  fs.mkdirSync(ms, { recursive: true }); fs.mkdirSync(folder, { recursive: true });
  const file = chapterFileName(1, head);
  fs.writeFileSync(path.join(ms, file), chapter + '\n');
  fs.writeFileSync(path.join(ms, 'manuscript.json'), JSON.stringify({ id, title, kind: 'novel', chapters: [{ id: id + '/01', n: 1, title: head, file }] }));
  for (const [name, text] of Object.entries(notes)) fs.writeFileSync(path.join(folder, name + '.md'), text);
  return path.join(ms, file);
}
export default async function show({ page, shot, empty = false }) {
  const file = key => title + '/' + key + '.md';
  const found = ['Inside was the brass key to the ferry office.', 'She had tied that thread herself, on a morning in May when the ferry was new'].map((words, i) => {
    const name = Object.keys(notes)[i], path = file(name);
    return { id: 'f' + (i + 1), by: 'claude', kind: 'contradiction', state: 'open',
      first: { ref: id + '/01', n: 1, at: chapter.indexOf(words), words, before: '', after: '' },
      second: { ref: 'note:' + path, title: name, path, words: notes[name], at: 0, before: '', after: '' } };
  });
  const back = { id: 'a-0001', agent: 'claude', checkNotes: true, noteCount: empty ? 3 : 59, state: 'done', found: empty ? [] : found, calls: 1, changes: [], pages: [], gone: [],
    ask: 'Does this chapter contradict my notes?', about: { n: 1 }, reads: { chapters: [1], notes: Object.keys(notes).map(file).concat(empty ? [] : Array.from({ length: 21 }, (_, i) => file('Letter ' + (i + 1)))) }, thread: { hits: [.5], from: 0, to: 1 } };
  let asked = [];
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
  await page.route('**/asked', r => {
    const write = r.request().method() === 'POST';
    if (write) asked = [back];
    return r.fulfill({ json: { asked: write ? back : asked } });
  });
  await page.reload();
  await page.waitForFunction(() => window.AX?.state.page?.view);
  await page.evaluate(() => {
    const v = AX.state.page.view;
    v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Alma had') + 5 } }); v.focus();
  });
  await page.keyboard.press('Alt+k');
  await page.waitForSelector('.thr-check-notes');
  await page.waitForSelector('.thr-who .mk-name');
  await page.evaluate(() => document.fonts.ready);
  if (!empty) await shot('ask');
  await page.click('.thr-check-notes');
  if (empty) { await page.waitForSelector('.thr-read-notes'); return; }
  await page.waitForSelector('.thr-pair', { state: 'attached' });
  if (!await page.locator('.thr-pair').first().isVisible()) await page.locator('.said-spot').first().click();
  await page.mouse.move(1, 1);
  await page.locator('.thr-pair-open').first().focus();
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))));
}
