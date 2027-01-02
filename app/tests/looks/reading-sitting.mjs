// Twelve minutes in Moby-Dick, turning back and stopping to write notes.
import fs from 'node:fs';
import path from 'node:path';

export function sitting() {
  const start = Date.UTC(2026, 11, 26, 19);
  return Array.from({ length: 48 }, (_, i) => {
    const aside = i % 8 === 6, words = aside ? 0 : 50, from = (i % 5) * 50;
    const measured = !aside && i < 12;
    return {
      id: 'stretch-' + i, book: 'w-moby-dick', chapter: 't-moby-dick-42', kind: aside ? 'aside' : 'read',
      start: new Date(start + i * 15000).toISOString(), end: new Date(start + (i + 1) * 15000).toISOString(),
      seconds: 15, from, to: from + words, words, pages: words / 250, printed: false,
      paceSeconds: measured ? 15 : 0, paceWords: measured ? words : 0,
    };
  });
}

export function prepare(dir) {
  const folder = path.join(dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, '2026-12.jsonl'), sitting().map(r => JSON.stringify(r)).join('\n') + '\n');
}

export default async function openSitting({ page }) {
  await page.clock.setFixedTime(new Date('2026-12-26T19:30:00Z'));
  await page.evaluate(() => { location.hash = '#your-reading'; });
  await page.locator('.cd-hit').click();
  await page.waitForSelector('.cd-pop-row');
}
