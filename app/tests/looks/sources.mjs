// The page of your sources with some on it: books you have, books you do not, several of one year, one very old. n: how many more (in the address, ?n=30).
import fs from 'node:fs';
import path from 'node:path';

const HAVE = [['phaedrus', 'Plato', '', -370, 'Phaedrus'], ['walden-and-on-the-duty-of-civil-disobedience', 'Thoreau', 'Henry David', 1854, 'Walden; or, Life in the Woods'], ['moby-dick', 'Melville', 'Herman', 1851, 'Moby-Dick'], ['divine-comedy-longfellow-s-translation-complete', 'Dante', '', 1321, 'The Divine Comedy']];
const NOT = [['Browne', 'Thomas', 1658, 'Hydriotaphia, Urn Burial'], ['Montaigne', 'Michel de', 1580, 'Essais'], ['Carson', 'Rachel', 1951, 'The Sea Around Us'], ['Nietzsche', 'Friedrich', 1883, 'Also sprach Zarathustra']];
export async function prepare(dir) {
  const at = path.join(dir, 'scholar', 'sources'); fs.rmSync(at, { recursive: true, force: true }); fs.mkdirSync(at, { recursive: true }); const n = Number(process.env.ALEX_LOOK_SOURCES || 6), books = fs.readdirSync(path.join(dir, 'books'));
  const put = (id, family, given, year, title, more) => fs.writeFileSync(path.join(at, id + '.json'), JSON.stringify({ id, type: 'book', title, author: [{ family, given }], issued: { 'date-parts': [[year]] }, publisher: 'Pike', 'publisher-place': 'Hull', ...more }));
  const all = [...HAVE.map(([book, f, g, y, t]) => [f, g, y, t, books.find((b) => b === 'w-' + book)]), ...NOT]; for (let i = 0; all.length < n; i++) all.push(['Author ' + String.fromCharCode(65 + i % 26) + (i > 25 ? i : ''), 'A.', 1500 + (i * 137) % 520, 'Work ' + i]);
  all.slice(0, n).forEach(([f, g, y, t, workId], i) => put('s' + i, f, g, y, t, workId && { 'x-alexandria': { workId } }));
}
export default async ({ page }) => { await page.waitForSelector('.src-drawn > *', { timeout: 6000 }).catch(() => {}); if (process.env.ALEX_LOOK_CHOOSE) { await page.focus('.pp-find'); for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown'); } };
