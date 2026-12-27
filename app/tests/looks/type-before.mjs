export default async ({ page, shot }) => {
  await page.keyboard.press('Alt+y');
  await page.locator('.type-line:not([hidden])').waitFor();
  await shot('type');
  await page.evaluate(() => { location.hash = '#settings/look'; });
  await page.locator('.looks').waitFor();
};
