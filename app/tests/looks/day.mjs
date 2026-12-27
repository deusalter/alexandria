// The month the day is picked from, in the Studio's list of chapters. For look-on-github.mjs, from app/:
//   studio mordant zwischenraum tacet day night 1280x800 1920x1080 do=tests/looks/day.mjs
import fs from 'node:fs';
import path from 'node:path';

export async function prepare(dir) {
  const at = path.join(dir, 'manuscripts/ms-the-salt-road'), chapters = ['Toll', 'The Ferry', 'Low Water'].map((title, i) => ({ n: i + 1, title, file: `0${i + 1}-${title.toLowerCase().replaceAll(' ', '-')}.md` }));
  fs.mkdirSync(at, { recursive: true });
  for (const c of chapters) fs.writeFileSync(path.join(at, c.file), 'The road ran down to the water, and there it waited for the tide. '.repeat(12) + '\n');
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-the-salt-road', title: 'The Salt Road', kind: 'novel', parts: [], chapters, targetWords: 90000, targetDate: '2027-03-31' }));
}
export default async ({ page, shot, theme, light, base }) => {
  await page.goto(`${base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#studio/ms-the-salt-road/01`);
  await page.waitForFunction(() => window.AX?.state.page?.view && document.querySelector('.read-n')?.textContent);
  await page.keyboard.press('Alt+c');
  await page.click('.pp-date');
  await page.waitForSelector('.day-leaf [aria-selected=true]');
  await shot('month');
  await page.keyboard.press('Escape');
  await shot('field');
};
