export { prepare } from './team-against.mjs';

export default async ({ page }) => {
  await page.waitForFunction(() => window.AX?.state.page?.view);
  await page.getByRole('button', { name: 'Beside', exact: true }).click();
  await page.click('.beside-book:has-text("Phaedrus")');
  await page.waitForSelector('.desk-beside .book .blk');
  await page.locator('.desk-beside .read-foot button:text-is("Type")').click();
  await page.waitForSelector('.desk-beside .faces-rule svg');
  await page.evaluate(() => document.fonts.ready);
};
