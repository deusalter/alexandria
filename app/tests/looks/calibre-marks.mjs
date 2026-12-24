// A Calibre library of which some books are here already, with highlights that are new.
export default async ({ page, shot }) => {
  const own = await page.evaluate(async () => (await import('/ui/js/archive.js')).A.works?.slice(0, 2).map((w) => [w.id, w.title, w.author]) || []);
  const tags = [], book = (id, title, author, more) => ({ id, title, author, authorSort: author.split(' ').reverse().join(', '), year: 1890 + id, series: null, seriesIndex: null, tags, format: 'EPUB', availableFormats: ['EPUB'], cover: false, state: 'ready', spineColor: ['#6b2a2a', '#2c4a5e', '#4a5a3a', '#6d5a2f', '#3c3556'][id % 5], heightMm: 190 + (id * 7) % 40, highlights: 0, ...more });
  const books = [book(1, 'Harbour Light', 'Clara Fenwick'), book(2, 'Tide Bell', 'Clara Fenwick'), book(3, 'Salt Notes', 'Owen Marsh'),
    ...own.map(([workId, title, author], i) => book(4 + i, title, author || 'Nobody', { state: 'here', workId, highlights: 9, newHighlights: 7 + 5 * i }))];
  await page.route('**/api/import/calibre/dry-run', (r) => r.fulfill({ json: { folder: '/Calibre Library', books, tags } }));
  await page.route('**/api/import/calibre/colours', (r) => r.fulfill({ json: { colours: {} } }));
  await page.getByLabel('Where your Calibre library is').fill('/Calibre Library'); await page.keyboard.press('Enter');
  await page.waitForSelector('.lib-go .primary'); await page.waitForTimeout(900); await shot('to bring in');
  await page.getByRole('button', { name: /^Which books/ }).first().click(); await page.locator('.menu-list button', { hasText: 'Here already' }).click(); await page.waitForTimeout(900);
};
