// The details of a book that got the preface it lacked: the made-up book of the checks, as an earlier version left it.
import { hillAsBefore } from '../helpers/hill-book.mjs';
export async function prepare(dir) { await hillAsBefore(dir); }
export default async ({ page, shot }) => {
  const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
  await go('#library'); await page.waitForFunction(() => ALEXANDRIA.works.find((w) => w.id === 'w-the-hill')?.addedLater?.texts?.length, null, { timeout: 45000 });
  await go('#library/w-the-hill/details'); await page.locator('.det-row:not([hidden])').filter({ hasText: 'Added later' }).waitFor({ timeout: 8000 }); await page.waitForTimeout(400); await shot('details');
};
