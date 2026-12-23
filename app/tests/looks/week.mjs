/** In the Reader an agent's remark comes in while the chapter is open; in Notes a page has lines in two scripts. */
import fs from 'node:fs';
import path from 'node:path';
let archive = '';
export async function prepare(dir) {
  archive = dir;
  const at = path.join(dir, 'memory', 'notes'); fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'Two scripts.md'), 'المترجم رجل يقف بين بيتين\nA translator stands between two houses.\nואף בעברית כך\n\nThe translator weighs his words.\nالمترجم يزن كلماته.\n\n- One line of a list\n- وسطر آخر منها\n');
}
export default async ({ page, place }) => {
  if (!place.startsWith('reader')) return;
  await page.waitForSelector('.page.reader [data-block]');
  const block = await page.evaluate(() => [...document.querySelectorAll('.page.reader p[data-block]')].filter((b) => b.textContent.length > 200)[1].dataset.block);
  const at = path.join(archive, 'memory', 'agents', 'claude'); fs.mkdirSync(at, { recursive: true });
  fs.appendFileSync(path.join(at, 'interpretations.jsonl'), JSON.stringify({ id: 'cl-i-look', agent: 'claude', kind: 'interpretation', date: '2026-01-02', target: block, title: 'A remark that came while you read', text: 'It stands beside the paragraph it is about, and the page has not moved.' }) + '\n');
  await page.locator('.gloss', { hasText: 'A remark that came' }).first().waitFor({ timeout: 12000 });
  await page.waitForTimeout(400);
};
