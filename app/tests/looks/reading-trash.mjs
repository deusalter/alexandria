// Only the temporary archive has these invented sittings.
import { readings } from './reading-year.mjs';

export default async function ({ page, shot, dir }) {
  await page.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  readings(dir, 7);
  await page.click('.lib-lead a[href="#your-reading"]');
  await page.waitForSelector('.cd-hit');
  await page.locator('.cd-hit').last().click();
  await page.waitForSelector('.cd-pop');
  await shot('edit');
}
