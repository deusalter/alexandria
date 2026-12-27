import fs from 'node:fs';
import path from 'node:path';
import { readings } from './reading-year.mjs';

export function prepare(dir) { readings(dir, 1); }
// Place five earlier evenings within the actual limits of the seeded chapters.
function week(dir) {
  const file = path.join(dir, 'reading', 'sessions', '2026-12.jsonl');
  const previous = ['frankenstein', 'heart-of-darkness', 'phaedrus', 'frankenstein', 'heart-of-darkness'];
  const rows = previous.map((name, i) => {
    const book = 'w-' + name, folder = path.join(dir, 'books', book, 'text');
    const chapters = fs.readdirSync(folder).filter(f => f.endsWith('.json'))
      .map(f => JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8'))).filter(c => c.words >= 1000);
    const chapter = chapters[Math.floor(chapters.length * (i + 1) / 6)];
    const words = Math.min(chapter.words, (i + 2) * 1100), seconds = Math.round(words * 60 / 220);
    const start = Date.UTC(2026, 11, 21 + i, 19, 15);
    return JSON.stringify({ id: 'earlier-' + i, book, chapter: chapter.id, start: new Date(start).toISOString(),
      end: new Date(start + seconds * 1000).toISOString(), kind: 'read', from: 0, to: words, seconds, words,
      paceWords: words, paceSeconds: seconds, pages: words / 250, printed: false });
  });
  fs.writeFileSync(file, rows.join('\n') + '\n' + fs.readFileSync(file, 'utf8'));
}

export default async function ({ page, dir, shot }) {
  await page.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await page.click('.lib-lead a[href="#your-reading"]');
  await page.waitForSelector('.yr-detail');
  await page.waitForFunction(() => document.querySelector('.yr-detail')?.innerText.includes('pages 1 to 37'));
  await page.waitForSelector('.yr-band');
  await shot('first-evening');
  await page.evaluate(() => { location.hash = '#library'; });
  await page.waitForSelector('.lib-lead');
  week(dir);
  await page.click('.lib-lead a[href="#your-reading"]');
  await page.waitForFunction(() => document.querySelectorAll('.yr-band').length === 4);
}
