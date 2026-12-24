// Search, with a name typed the way people type it.
export default async ({ page, shot }) => {
  await page.keyboard.press('Control+k'); await page.locator('#finder input').fill('caesar');
  await page.waitForSelector('#finder .fi-hit mark'); await page.waitForTimeout(1200); await shot('caesar');
  await page.locator('#finder input').fill('vertebrae'); await page.waitForSelector('#finder .fi-hit mark'); await page.waitForTimeout(1200);
};
