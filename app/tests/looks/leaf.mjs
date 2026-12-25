import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const LONG = 'moss-garden-first-maple';
export function prepare(dir) {
  const from = fileURLToPath(new URL('./kept', import.meta.url)), to = path.join(dir, 'compositions');
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) fs.copyFileSync(path.join(from, f), path.join(to, f));
  const file = path.join(to, LONG + '.json'), made = JSON.parse(fs.readFileSync(file, 'utf8'));
  made.title = 'What the Lamp Leaves on the Water When the Last Boat Has Gone Out Past the Bar';
  made.reason = 'Everything you wrote yourself is the moss, and it is darkest where you have not been for a long time. The books are the stones under it, and only the one you are reading now has turned, like a first maple in September. What an agent supposed lies as thin mist over the water between the islands, so far.';
  fs.writeFileSync(file, JSON.stringify(made));
}
export default async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => (location.hash = '#graph/pictures'));
  await page.waitForSelector('.pictures[data-ready]', { timeout: 90000 });
  await page.waitForTimeout(500);
  for (let i = 0; i < 9 && (await page.getAttribute('.sh[data-here]', 'data-id')) !== LONG; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400); }
  await page.waitForSelector('.sh[data-here] .sh-pic[src^="blob:"]', { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1500);
};
