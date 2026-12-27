// Invented sessions only, in the temporary ten-book archive.
import fs from 'node:fs';
import path from 'node:path';
export function readings(dir, count, todayMinutes = 42) {
  const folder = path.join(dir, 'reading', 'sessions');
  fs.mkdirSync(folder, { recursive: true });
  const ids = fs.readdirSync(path.join(dir, 'books')).filter(k => k.startsWith('w-'));
  const books = ids.map(id => {
    const text = path.join(dir, 'books', id, 'text'), names = fs.readdirSync(text).filter(f => f.endsWith('.json'));
    return { id, chapters: names.map(name => JSON.parse(fs.readFileSync(path.join(text, name), 'utf8'))).filter(t => t.words > 100 || t.blocks?.length > 6) };
  });
  const files = new Map();
  for (let i = count - 1; i >= 0; i--) {
    if (count < 10 ? i === 4 : i >= 18 && (i === 18 || (i * 127 % 43) < 12 || i % 7 === 0)) continue;
    const d = new Date(Date.UTC(2026, 11, 26 - i, 19 + i % 4, (i * 43 + 14) % 60));
    const month = d.toISOString().slice(0, 7), file = files.get(month) || [];
    const b = books[i ? Math.floor(i / 38 + i % 3) % books.length : books.length - 1];
    const c = b.chapters.find(ch => !i && /economy/i.test(ch.title)) || b.chapters[i % b.chapters.length], seconds = 60 * (i ? 10 + i * 17 % 49 : todayMinutes);
    const words = Math.round(seconds / 60 * (216 + i * 19 % 41));
    file.push(JSON.stringify({ id: 'made-up-' + i, book: b.id, chapter: c.id, start: d.toISOString(), end: new Date(+d + seconds * 1000).toISOString(),
      kind: 'read', from: 0, to: words, seconds, words, paceWords: words, paceSeconds: seconds, pages: words / 250, printed: false }));
    files.set(month, file);
  }
  for (const [month, lines] of files) fs.writeFileSync(path.join(folder, month + '.jsonl'), lines.join('\n') + '\n');
}
export default async function ({ page, shot, dir }) {
  await page.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await shot('library');
  for (const count of [1, 7, 360]) {
    readings(dir, count);
    await page.evaluate(() => { location.hash = '#your-reading'; });
    await page.waitForSelector('.yr-mark');
    await page.waitForFunction(() => document.querySelector('.yr-detail > div:nth-child(2) > :last-child')?.textContent);
    if (await page.locator('.yr-orbit').count()) {
      const over = await page.locator('.yr-page').evaluate(el => el.scrollHeight - el.clientHeight);
      if (over > 1) throw new Error('Orbit overflows by ' + over);
    }
    await shot(count === 1 ? 'first-evening' : count === 7 ? 'first-week' : 'year');
    if (count < 360) {
      await page.evaluate(() => { location.hash = '#library'; });
      await page.waitForSelector('.lib-lead');
    }
  }
  await page.getByRole('button', { name: 'Books', exact: true }).click();
  await page.waitForSelector('.yr-trace');
  await shot('books');
  await page.locator('.yr-bindings a').filter({ hasText: 'Walden' }).click();
  await page.waitForSelector('.read-year');
}
