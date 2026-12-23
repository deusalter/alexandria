// Pictures only: books that lost chapters, one of them with a long title.
import fs from 'node:fs/promises';
import path from 'node:path';
export async function prepare(dir) {
  const books = (await fs.readdir(path.join(dir, 'books'))).sort();
  let n = 0;
  for (const book of books) {
    const at = path.join(dir, 'books', book), text = (await fs.readdir(path.join(at, 'text')).catch(() => [])).filter((f) => f.endsWith('.json')).sort();
    if (text.length < 4 || n > 2) continue;
    if (n === 0) {
      const meta = JSON.parse(await fs.readFile(path.join(at, 'meta.json'), 'utf8'));
      meta.title = 'The Strange and Surprising History of the Tides, Their Causes, Their Seasons and Their Many Admirers on Every Shore';
      await fs.writeFile(path.join(at, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
    }
    for (const f of text.slice(1, n === 1 ? 4 : 2)) await fs.rm(path.join(at, 'text', f));
    n += 1;
  }
}
export default async ({ page, shot, base, headers }) => {
  await fetch(`${base}/api/archive/check`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"full":true}' });
  await page.reload();
  await page.waitForSelector('.set-wrong .set-line');
  await shot('list');
  await page.getByRole('button', { name: 'Leave it' }).first().click();
  await page.waitForSelector('#toast:not([hidden])');
};
