export default async ({ page, shot }) => {
  await page.click('#to-search');
  await page.locator('#finder input').fill('t');
  await page.waitForSelector('#hits .fi-hit mark');
  await shot('first-letter');
};
