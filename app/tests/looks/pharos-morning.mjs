// Visual inspection captures for The Pharos Sunrise and "Make it yours" (Wish: 1).
export default async ({ page, shot }) => {
  await page.evaluate(() => { location.hash = '#pharos?station=4'; });
  await page.waitForSelector('.ph-sunrise .ph-sunrise-canvas', { timeout: 10000 });
  await page.waitForTimeout(450);
  await shot('pharos-sunrise-live');

  await page.evaluate(() => { location.hash = '#pharos?station=5'; });
  await page.waitForSelector('.ph-setup .ph-win-frame', { timeout: 10000 });
  // Give the six live theme preview iframes a moment to paint their shelves
  await page.waitForTimeout(1800);
  await shot('pharos-setup-live');
};
