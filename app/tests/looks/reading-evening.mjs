import { readings } from './reading-year.mjs';

export function prepare(dir) { readings(dir, 1); }
export default async function ({ page }) {
  await page.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await page.click('.lib-lead a[href="#your-reading"]');
  await page.waitForSelector('.yr-detail');
  await page.waitForFunction(() => document.querySelector('.yr-detail')?.innerText.includes('pages 1 to 37'));
}
