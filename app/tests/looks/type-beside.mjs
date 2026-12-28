export { prepare } from './team-against.mjs';

export default async ({ page }) => {
  await page.waitForFunction(() => window.AX?.state.page?.view);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => AX.state.page.view.focus());
  if (!await page.locator('.desk-beside').isVisible()) await page.keyboard.press('Alt+b');
  await page.waitForSelector('.beside-kinds:visible, .desk-beside .book .blk');
  if (await page.locator('.beside-kinds').isVisible()) {
    await page.click('.beside-kinds button:text-is("Books")');
    await page.fill('.desk-beside .pp-find', 'Phaedrus');
    await page.waitForSelector('.beside-book[aria-selected=true]:has-text("Phaedrus")');
    await page.keyboard.press('Enter');
  }
  await page.waitForSelector('.desk-beside .book .blk');
  await page.locator('.desk-beside .read-foot button:text-is("Type")').click();
  await page.waitForSelector('.desk-beside .faces-rule svg');
  await page.evaluate(() => document.fonts.ready);
};
