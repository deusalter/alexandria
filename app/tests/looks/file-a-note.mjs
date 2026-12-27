import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';

export const project = 'The North Passage';
export async function prepare(dir) {
  const ms = 'ms-north-passage', work = path.join(dir, 'manuscripts', ms);
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work,'manuscript.json'), JSON.stringify({ id: ms, title: project, kind: 'novel', chapters: [] }));
  fs.writeFileSync(path.join(work,'belongs.json'), JSON.stringify({ folders: [project], showFirst: true }));
  const put = (folder, name, text) => {
    const home = path.join(dir, 'memory/notes', project, folder);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, name + '.md'), text);
  };
  const first = 'Ada Ansel Arthur Cora Edie Ezra Finch Henry Ivo Jonas'.split(' '), last = 'Bell Crow Fell Gold Hart Keir Moss Rose'.split(' ');
  for (const folder of ['People','Places','Plot','History','Rules','Archive']) for (let i = 0; i < 50; i++) {
    const name = first[i % 10] + ' ' + last[Math.floor(i / 10)];
    put(folder, folder === 'People' ? name : folder === 'Places' ? name + ' Bay' : folder + ' ' + i, 'A winter on Greywater Sound.');
  }
  await syncNoteIndex(dir);
}

export default async function visit({ page }) {
  await page.evaluate(name => { location.hash = '#human-memory/new/' + name; }, project);
  await page.waitForSelector('textarea.ns-title:focus');
  await page.keyboard.insertText('Iris Venn');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.md-edit:focus');
  await page.keyboard.insertText('The last lighthouse keeper on Greywater Sound. The first to cross the ice in the winter of 1887. #character');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => decodeURIComponent(location.hash).includes('/People/Iris Venn.md') && document.querySelector('.ns-folder')?.textContent === 'People');
  await page.mouse.move(10,140);
}
