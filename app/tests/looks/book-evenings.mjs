// Invented sittings in the temporary seed. Six evenings of 25 minutes.
import fs from 'node:fs';
import path from 'node:path';

export const book = 'w-heart-of-darkness', last = 't-heart-of-darkness-3';
export function prepare(dir) {
  const folder = path.join(dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const rows = [13, 14, 17, 18, 19, 21, 22].map((day, i) => {
    const d = +new Date(2026, 9, day, 19, 30), part = Math.min(3, 1 + Math.floor(i / 2)), from = i % 2 * 4500;
    return { id: 'made-up-' + day, book: i < 6 ? book : 'w-phaedrus', chapter: i < 6 ? 't-heart-of-darkness-' + part : 't-phaedrus-1',
      kind: 'read', start: new Date(d).toISOString(), end: new Date(d + 1500000).toISOString(),
      from, to: from + 4500, seconds: 1500, words: 4500, paceWords: 4500, paceSeconds: 1500, pages: 18, printed: false };
  });
  // A brief return at noon must not turn six evenings into seven days.
  const noon = +new Date(2026, 9, 23, 12);
  rows.push({ ...rows[5], id: 'brief-return', start: new Date(noon).toISOString(), end: new Date(noon + 20000).toISOString(),
    from: 0, to: 60, seconds: 20, words: 60, paceSeconds: 20, paceWords: 60, pages: .24 });
  fs.writeFileSync(path.join(folder, '2026-10.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
}

export async function finish(page) {
  await page.keyboard.press('End');
  await page.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; });
  await page.waitForSelector('.book-end:not([inert]) .mn-plate.is-set');
}

export default async function ({ page }) {
  // Keep the invented dates fixed while the pictures are being made.
  await page.route('**/api/reading/clock', r => r.fulfill({ json: { pace: 180 } }));
  await page.evaluate(id => { location.hash = '#reader/' + id; }, last);
  await page.waitForFunction(() => window.AX?.state.page?.flow?.place());
  await page.evaluate(() => document.fonts.ready);
  await finish(page);
  await page.waitForSelector('.be-time:not(:empty)');
  await page.evaluate(() => { const s = document.querySelector('.page-run'); s.scrollTop = s.scrollHeight; });
}
