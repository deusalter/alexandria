export default async ({ page }) => {
  await page.waitForSelector('.writing-page .cm-content, .book .blk', { timeout: 15000 });
  if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', null, { timeout: 5000 });
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
};
