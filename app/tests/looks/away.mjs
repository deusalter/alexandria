// Pictures only: books on a disk that is no longer there wait for it.
import fs from 'node:fs/promises';
import path from 'node:path';
const books = async (dir) => (await fs.readdir(path.join(dir, 'books'))).filter((n) => n.startsWith('w-')).length;
/** The folder goes as soon as the first of it has come. Several pictures are made at once, so each keeps to its own. */
async function takeAway(dir, shelf, had) {
  for (let n = 0; n < 2400; n++) {
    if (await books(dir) > had && await fs.rename(shelf, `${shelf} away`).then(() => true, () => false)) return;
    await new Promise((done) => setTimeout(done, 25));
  }
}
export async function prepare(dir) {
  const shelf = path.join(dir, 'Calibre Library'), had = await books(dir);
  await fs.mkdir(shelf);
  for (let i = 1; i <= 240; i++) await fs.writeFile(path.join(shelf, `Log ${i}.md`), `# Log ${i}\n\n${`The tide of day ${i} came in and went out again. `.repeat(40)}\n`);
  takeAway(dir, shelf, had).catch(() => {});
}
export default async ({ page, base, headers }) => {
  await fetch(`${base}/api/import/queue`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: 'Calibre Library' }) });
  await page.waitForFunction(() => /is not there/.test(document.querySelector('.adding')?.innerText || ''), null, { timeout: 30000 });
};
