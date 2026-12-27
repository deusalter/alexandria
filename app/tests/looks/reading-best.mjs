import { readings } from './reading-year.mjs';

export function prepare(dir) { readings(dir, 360, 120); }

export default async function ({ page, shot }) {
  await page.clock.setFixedTime(new Date('2026-12-26T23:00:00Z'));
  await page.click('.lib-lead a[href="#your-reading"]');
  await page.waitForSelector('.yr-mark');
  await shot('today');
  await page.clock.setFixedTime(new Date('2027-01-06T12:00:00Z'));
  await page.reload();
  await page.waitForSelector('.yr-mark');
  await shot('longest');
  await page.getByRole('button', { name: 'Books', exact: true }).click();
  await page.locator('.yr-trace button').first().focus();
}
