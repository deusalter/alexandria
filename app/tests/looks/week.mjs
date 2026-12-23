/** In the Reader an agent's remark comes in while the chapter is open; in Notes a page has lines in two scripts. */
import fs from 'node:fs';
import path from 'node:path';
const archives = [];
export async function prepare(dir) {
  archives.push(dir);
  const at = path.join(dir, 'memory', 'notes'); fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'Two scripts.md'), 'المترجم رجل يقف بين بيتين\nA translator stands between two houses.\nואף בעברית כך\n\nThe translator weighs his words.\nالمترجم يزن كلماته.\n\n- One line of a list\n- وسطر آخر منها\n');
}
export default async ({ page, place }) => {
  if (!place.startsWith('reader')) return;
  await page.waitForSelector('.page.reader [data-block]');
  const block = await page.evaluate(() => { const seen = [...document.querySelectorAll('.page.reader .column [data-block]')].filter((b) => { const r = b.getBoundingClientRect(); return r.top > 160 && r.bottom < innerHeight - 200 && b.textContent.trim().length > 20; }); return (seen[1] || seen[0]).dataset.block; });
  for (const at of archives.map((dir) => path.join(dir, 'memory', 'agents', 'claude'))) if (!fs.existsSync(path.join(at, 'interpretations.jsonl')) || !fs.readFileSync(path.join(at, 'interpretations.jsonl'), 'utf8').includes('cl-i-look')) fs.mkdirSync(at, { recursive: true }), fs.appendFileSync(path.join(at, 'interpretations.jsonl'), JSON.stringify({ id: 'cl-i-look', agent: 'claude', kind: 'interpretation', date: '2026-01-02', target: block, title: 'A remark that came while you read', text: 'It stands beside the paragraph it is about, and the page has not moved.' }) + '\n');
  await page.locator('.gloss', { hasText: 'A remark that came' }).first().waitFor({ timeout: 12000 });
  await page.waitForTimeout(400);
};
