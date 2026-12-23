// Pictures only: books on a disk that is no longer there wait for it.
import fs from 'node:fs/promises';
import path from 'node:path';
export async function prepare(dir) {
  const shelf = path.join(dir, 'Old laptop, books from the years in Lisbon and after');
  await fs.mkdir(shelf);
  for (let i = 1; i <= 240; i++) await fs.writeFile(path.join(shelf, `Log ${i}.md`), `# Log ${i}\n\n${`The tide of day ${i} came in and went out again. `.repeat(40)}\n`);
}
export default async ({ page, base, headers, dir }) => {
  const shelf = path.join(dir, 'Old laptop, books from the years in Lisbon and after');
  const asked = await fetch(`${base}/api/import/queue`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: 'Old laptop, books from the years in Lisbon and after' }) });
  if (asked.status !== 202) throw new Error(`The folder was not taken: ${asked.status}`);
  let gone = false;
  for (let n = 0; n < 400 && !gone; n++) { gone = await fs.rename(shelf, `${shelf} away`).then(() => true, () => false); if (!gone) await new Promise((done) => setTimeout(done, 25)); }
  if (!gone) throw new Error('The folder could not be taken away');
  for (let n = 0; ; n++) {
    const { away, items } = await (await fetch(`${base}/api/import`, { headers })).json();
    if (away?.length && !items.some((x) => x.state === 'reading')) break;
    if (n > 100) throw new Error(`Nothing waits: ${items.length} in the queue`);
    await new Promise((done) => setTimeout(done, 200));
  }
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => /cannot be found/.test(document.querySelector('.adding')?.innerText || ''), null, { timeout: 30000 });
};
