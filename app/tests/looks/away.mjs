// Pictures only: books on a disk that is no longer there wait for it.
import fs from 'node:fs/promises';
import path from 'node:path';
let shelf;
export async function prepare(dir) {
  shelf = path.join(dir, 'Calibre Library');
  await fs.mkdir(shelf);
  for (let i = 1; i <= 240; i++) await fs.writeFile(path.join(shelf, `Log ${i}.md`), `# Log ${i}\n\n${`The tide of day ${i} came in and went out again. `.repeat(40)}\n`);
}
export default async ({ page, shot, base, headers }) => {
  await fetch(`${base}/api/import/queue`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: 'Calibre Library' }) });
  for (let n = 0; n < 200; n++) if (await fs.rename(shelf, `${shelf} away`).then(() => true, () => false)) break; else await page.waitForTimeout(50);
  await page.reload();
  await page.waitForFunction(() => /is not there/.test(document.querySelector('.adding')?.innerText || ''), null, { timeout: 20000 });
  await shot('away');
};
