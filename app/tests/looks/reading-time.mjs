// Invented reading time for the two books used by the pictures and the foot test.
import fs from 'node:fs';
import path from 'node:path';

export function prepare(dir) {
  const folder = path.join(dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const books = ['moby-dick', 'divine-comedy-longfellow-s-translation-complete'];
  fs.writeFileSync(path.join(folder, '2026-01.jsonl'), books.map((slug, i) => JSON.stringify({
    id: 'sample-' + i, book: 'w-' + slug, chapter: 't-' + slug + '-1', kind: 'read',
    start: '2026-01-0' + (i + 1) + 'T18:00:00Z', end: '2026-01-0' + (i + 1) + 'T18:02:00Z',
    seconds: 120, words: 440, from: 0, to: 440, printed: false, pages: 1.76, paceWords: 440, paceSeconds: 120,
  })).join('\n') + '\n');
}

export default async function ({ page }) {
  await page.waitForSelector('.read-time');
}
