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
  try { await page.locator('.gloss', { hasText: 'A remark that came' }).first().waitFor({ timeout: 12000 }); } catch {
    await page.evaluate((block) => { const A = window.AX.A || window.AX.archive, all = [...document.querySelectorAll('.gloss')], g = all.filter((e) => e.textContent.includes('A remark that came')), r = g[0]?.getBoundingClientRect(), known = JSON.stringify(A ? Object.values(A).filter(Array.isArray).flat().filter((x) => x?.id === 'cl-i-look') : 'no A').slice(0, 300);
      document.body.append(Object.assign(document.createElement('div'), { textContent: `wanted at ${block} · in the page ${g.length} of ${all.length} · ${r ? [r.left, r.top, r.width, r.height].map(Math.round) : ''} · classes ${g[0]?.className} · folded ${document.querySelector('.reading-body')?.className} · here ${location.hash} · chapters ${[...document.querySelectorAll('.book')].map((b) => b.dataset.text)} · known ${known}`, style: 'position:fixed;left:0;top:0;z-index:999;background:#c00;color:#fff;font:15px/1.4 monospace;padding:8px;max-width:80vw' })); }, block);
  }
  await page.waitForTimeout(400);
};
