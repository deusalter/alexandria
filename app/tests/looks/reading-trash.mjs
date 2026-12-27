// Only the temporary archive has these invented sittings.
import { readings } from './reading-year.mjs';

export default async function ({ page, shot, dir }) {
  await page.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  readings(dir, 7);
  const press = name => page.locator('.yr-page').getByRole('button', { name, exact: true }).click();
  await page.click('.lib-lead a[href="#your-reading"]');
  await press('Edit');
  await shot('edit');
  await press('Remove all reading time');
  await shot('confirm');
  await press('Move all');
  await page.waitForSelector('.yr-page .nothing');
}
