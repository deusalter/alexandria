export { prepare } from './team-against.mjs';

export default async ({ page }) => {
  await page.waitForFunction(() => window.AX?.state.page?.view);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => AX.state.place.desk.readAt('w-phaedrus'));
  await page.waitForSelector('.desk-beside .book .blk');
  await page.locator('.desk-beside .read-foot button:text-is("Type")').click();
  await page.waitForSelector('.desk-beside .faces-rule svg');
  await page.evaluate(() => document.fonts.ready);
};
