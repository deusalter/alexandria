// The Winter Post, a made-up novel. The note in the margin is also in the archive.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext } from '../ui-harness.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { startServer } from '../../server/index.mjs';

const id = 'ms-the-winter-post', title = 'The Winter Post', rel = title + '/People/Alma.md';
const chapter = `By four o’clock the river had been closed for an hour. A strip of black water lay between the ice and the bank. It was as wide as a doorstep and it was the only thing moving in the town.

Alma had turned the lamps down. Behind the grille she could see her own hands reflected in the glass, and beyond them, very faintly, the face of a man who had been waiting since three.

“Your name is on the list,” she said.

He shook his head. From the inside pocket of his coat he took a square of oilskin and unfolded it on the counter. A little water ran out.

Inside was the brass key to the ferry office. There was still a thread of scarlet wool in the bow.

Alma touched it with one finger. She had tied that thread herself, on a morning in May when the ferry was new and neither of them had thought to ask what would happen in winter.

“Where did you get this?”

The man looked past her at the pigeonholes, each with its little white number. He had come, he said, about a letter.`;
const excerpt = 'The brass key with the scarlet wool opens the ferry office on the far bank.';
const note = `Alma keeps the letters in order. She sorts them by street, but she knows them by the weight of the paper. She can tell a refusal without opening it.

At the counter

She turns the bell round so the dent faces her. Emil is the only one who turns it back.

Before the freeze

She tied scarlet wool through the brass key to the office on the far bank so Emil could find it in the dark.

What she wants

A crossing before the ice comes.`;

export async function winter(dir) {
  const root = path.join(dir, 'invented'), draft = path.join(root, 'manuscripts', id), people = path.join(root, 'memory/notes', rel);
  await ensureArchiveLayout(root);
  fs.mkdirSync(draft, { recursive: true });
  fs.mkdirSync(path.dirname(people), { recursive: true });
  fs.writeFileSync(people, note);
  fs.writeFileSync(path.join(root, 'memory/notes', title, 'The crossing.md'), excerpt + '\n\nThere is no lock on the town side. At night the watchman sleeps at his desk.');
  fs.writeFileSync(path.join(draft, '01.md'), chapter + '\n');
  fs.writeFileSync(path.join(draft, 'manuscript.json'), JSON.stringify({ id, title, kind: 'novel',
    chapters: [{ id: id + '/01', n: 1, title: 'The letter', file: '01.md' }] }));
  return { root, id, rel, chapter, note, excerpt };
}

export default async function show({ page, dir, theme, light, place, shot }) {
  const { root } = await winter(dir);
  const srv = await startServer({ archiveDir: root, port: 0 });
  try {
    const baseUrl = 'http://' + srv.host + ':' + srv.port;
    await authenticateContext(page.context(), { token: srv.token, baseUrl });
    await page.route('**/api/agents', r => r.fulfill({ json: [] }));
    const studio = place === 'studio';
    await page.goto(baseUrl + '/ui/index.html?nohint&fresh&theme=' + theme + '&light=' + light + (studio ? '#studio/' + id + '/01' : '#human-memory/n/' + encodeURI(rel)));
    if (studio) {
      await page.waitForFunction(() => window.AX?.state.page?.view?.state.doc.toString().includes('Inside was'));
      await page.evaluate(() => {
        const v = AX.state.page.view, pos = v.state.doc.toString().indexOf('Inside was');
        v.dispatch({ selection: { anchor: pos + 10 }, scrollIntoView: true }); v.focus(); v.scrollDOM.scrollTop += 260;
      });
    }
    await page.locator('.nearby-note').waitFor({ timeout: 12000 });
    await shot('beside');
    await page.click('button.nearby-note');
    await page.waitForSelector('.nearby-open mark');
    await page.mouse.move(300, 150);
  } finally { await srv.close(); }
}
