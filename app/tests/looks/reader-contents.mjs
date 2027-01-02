// Look at the same Contents after reading on, with the new progress and page numbers.
export default async ({ page }) => {
  await page.waitForSelector('.book .blk');
  await page.keyboard.press('Alt+c');
  await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.page-panel', { state: 'hidden' });
  await page.keyboard.press('Alt+]');
  await page.waitForFunction(() => Number(document.querySelector('.read-thread')?.style.getPropertyValue('--at')) > 0);
  await page.keyboard.press('Alt+c');
  await page.waitForSelector('.page-panel:not([hidden]) .pp-row.here .pp-p');
};
