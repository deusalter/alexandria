// The openings of chapters, in the Reader and in the Studio: waits until the theme has drawn them.
import path from 'node:path';
import fs from 'node:fs';

const ch = [
 { n: 1, title: 'The Coast', text: `The coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. Everything that came inland came past it: the barrels, the news, and in the fourth winter the woman who counted for the harbour and had never once been wrong.\n\nShe kept her book under her coat. In it stood each cart that had taken the road since the bridge was mended, its load and its driver, and beside some of them, in a smaller hand, what the driver had said about the weather.\n\n“You write down the weather,” said the boy at the gate.\n\n“I write down what they say about it. That is another thing.”\n\nThe road went up from there in long bends, white at the edges where the sacks had leaked for two hundred years. Nothing grew within a yard of it. Beyond that yard the grass was thick and dark, as if it had been waiting for something and had decided to stop.\n` },
 { n: 2, title: 'What the ledger leaves out of the winter in which the bridge was mended', text: `That winter has eleven entries. For any other year there are three hundred, and the clerk who bound the volumes left the gap as he found it, with a strip of blue paper to say that nothing had been torn out.\n\nI have held the strip to the light. There is nothing on it.\n` },
 { n: 3, title: 'Salt', text: `*For whoever keeps the gate.*\n\nWhite on the sleeve,\nwhite on the sill,\nand the road gone up\nwithout us, still.\n` }];
export async function prepare(dir) {
  const at = path.join(dir, 'manuscripts', 'ms-the-salt-road'); fs.mkdirSync(at, { recursive: true });
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/-$/, '');
const list = ch.map(({ text, ...c }) => { const file = `${String(c.n).padStart(2, '0')}-${slug(c.title)}.md`; fs.writeFileSync(path.join(at, file), text); return { ...c, file }; });
fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-the-salt-road', title: 'The Salt Road', kind: 'novel', parts: [], chapters: list.map((c) => ({ id: 'ms-the-salt-road/' + String(c.n).padStart(2, '0'), ...c })) }, null, 2));
}
export default async ({ page }) => {
  await page.waitForSelector('.opens > *, .cm-content', { state: 'attached', timeout: 12000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(1500); await page.waitForFunction(() => ![...document.querySelectorAll('.m-colour')].some((c) => !c.classList.contains('is-wet')), null, { timeout: 25000 }).catch(() => {}); await page.waitForTimeout(900);
};
