export default async ({ page }) => {
  await page.locator('.read-foot button:text-is("Type")').click();
  await page.waitForSelector('.faces-rule svg');
  await page.evaluate(() => document.fonts.ready);
};
