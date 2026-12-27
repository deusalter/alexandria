import fs from 'node:fs';
import path from 'node:path';
export async function prepare(dir) {
  const to = path.join(dir, 'books', 'w-quay'); fs.mkdirSync(path.join(to, 'text'), { recursive: true });
  fs.writeFileSync(path.join(to, 'meta.json'), JSON.stringify({ id: 'w-quay', title: 'An Evening on the Quay', author: 'A. Writer', language: 'en', dir: 'ltr', kind: 'novel', acquired: '2026-01-02', status: 'unread', progress: 0, textIds: ['t-quay-1'] }));
  const says = (name, text) => ({ text: `${name}. ${text}`, sc: [[0, name.length + 1]] }), long = 'The wind had gone down with the sun, and nobody on the quay said a word about the boat, though everybody had seen it come round the light with its lamp out.';
  const blocks = ['A quay. Evening.', '[Enter Anna and Tom, with a rope.]', says('Anna', long + ' ' + long), says('Tom', 'Yes.'), says('Anna', 'Then hold it.'), says('Tom', long), says('Anna', 'It is wet.'), says('Tom', 'It is a rope.'), '[He puts it down.]', says('Anna', long), says('Tom', 'Now?'), says('Anna', 'Now. ' + long), says('Tom', long + ' ' + long)];
  fs.writeFileSync(path.join(to, 'text', '001.json'), JSON.stringify({ id: 't-quay-1', workId: 'w-quay', n: 1, title: 'Act I', lang: 'en', blocks: blocks.map((b, n) => ({ id: `t-quay-1:${n + 1}`, n: n + 1, kind: 'p', ...(typeof b === 'string' ? { text: b } : b) })), footnotes: [] }));
}
export default async ({ page }) => {
  await page.waitForSelector('.book .blk', { timeout: 8000 }); if (!/darkness/.test(page.url())) return;
  await page.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; }); await page.waitForFunction(() => document.querySelectorAll('.book-end .mn-plate.is-set').length >= 2, null, { timeout: 8000 }).catch(() => {}); await page.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; }); await page.waitForTimeout(500);
};
