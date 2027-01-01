// Temporary look script for 1, 3, 7 and 30 reading days with one half-read book.
import fs from 'node:fs';
import path from 'node:path';

function clearSessions(dir) {
  const folder = path.join(dir, 'reading', 'sessions');
  if (fs.existsSync(folder)) {
    for (const f of fs.readdirSync(folder)) {
      if (f.endsWith('.jsonl')) fs.rmSync(path.join(folder, f), { force: true });
    }
  }
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function bookChapters(dir, id) {
  const text = path.join(dir, 'books', id, 'text');
  return fs.readdirSync(text)
    .filter(f => f.endsWith('.json'))
    .map(name => JSON.parse(fs.readFileSync(path.join(text, name), 'utf8')))
    .filter(t => (t.words || 0) > 120 || (t.blocks?.length || 0) > 6)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function seedDays(dir, daysCount) {
  const folder = clearSessions(dir);
  const bookId = 'w-moby-dick';
  const chs = bookChapters(dir, bookId);
  const midIdx = Math.max(0, Math.min(chs.length - 1, Math.floor(chs.length * 0.48)));
  const durations = [44, 32, 58, 26, 48, 36, 62, 22, 52, 40, 34, 68, 28, 46, 30, 56, 38, 42, 24, 54, 48, 32, 60, 29, 45, 36, 50, 27, 41, 44];
  const files = new Map();

  for (let i = daysCount - 1; i >= 0; i--) {
    // Realistic reading cadence for 30 days (a few quiet evenings, no gaps on 1 or 3 days)
    if (daysCount === 7 && i === 4) continue;
    if (daysCount >= 20 && (i === 5 || i === 12 || i === 19 || i === 25)) continue;
    const d = new Date(Date.UTC(2026, 11, 26 - i, 20, (i * 19 + 10) % 50));
    const month = d.toISOString().slice(0, 7);
    const list = files.get(month) || [];
    const mins = durations[i % durations.length];
    const seconds = mins * 60;
    const words = Math.round(mins * (224 + (i * 17) % 36));
    const ch = chs[Math.max(0, midIdx - Math.min(midIdx, Math.floor(i / 2)))] || chs[0];
    list.push(JSON.stringify({
      id: `few-${daysCount}-${i}`,
      book: bookId,
      chapter: ch.id,
      start: d.toISOString(),
      end: new Date(+d + seconds * 1000).toISOString(),
      kind: 'read',
      from: 0,
      to: words,
      seconds,
      words,
      paceWords: words,
      paceSeconds: seconds,
      pages: words / 250,
      printed: false,
    }));
    files.set(month, list);
  }
  for (const [month, lines] of files) {
    fs.writeFileSync(path.join(folder, month + '.jsonl'), lines.join('\n') + '\n');
  }
  return { bookId, midChapter: chs[midIdx]?.id || chs[0]?.id };
}

export async function prepare(dir) {
  seedDays(dir, 1);
}

export default async function ({ page, shot, dir }) {
  await page.clock.setFixedTime(new Date('2026-12-26T22:15:00Z'));
  const { bookId, midChapter } = seedDays(dir, 1);

  await page.evaluate(async ({ bookId, midChapter }) => {
    const { store } = await import('/ui/js/store.js');
    store.set('nav', 'left');
    store.set('nav.folded', false);
    store.set('type', { ...(store.get('type', {}) || {}), size: 20 });
    store.set('place.' + bookId, { textId: midChapter, book: 0.48, at: Date.now() });
    store.set('last.' + bookId, midChapter);
  }, { bookId, midChapter });

  const openAndWait = async (days) => {
    seedDays(dir, days);
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.lib-lead');
    await page.evaluate(() => { location.hash = '#your-reading'; });
    await page.waitForSelector('.cd-hit');
    await page.waitForFunction(() => document.querySelector('.cd-book-left')?.textContent?.includes('left')).catch(() => {});
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  };

  await openAndWait(1);
  await shot('1-day');

  await openAndWait(3);
  await shot('3-days');

  await openAndWait(7);
  await shot('7-days');

  await openAndWait(30);
}
