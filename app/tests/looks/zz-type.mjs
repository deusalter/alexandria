// Scratch: the Type panel and the lower half of Settings, Look.
export default async ({ page, shot, theme, light, place, base }) => {
  const url = (hash) => `${base}/ui/index.html?nav=left&theme=${theme}&light=${light}&nohint${hash}`;
  await page.goto(url('#library')); await page.waitForTimeout(2000);
  if (place === 'reader') {
    await page.getByText('Walden').first().click(); await page.waitForTimeout(1000); await page.getByText('Walden').last().click().catch(() => {}); await page.waitForTimeout(2000);
    await page.getByText('Sounds').first().click(); await page.waitForTimeout(3000);
    await page.keyboard.press('Alt+y'); await page.waitForSelector('.type-sheet .dial-track'); await page.waitForTimeout(1200); await shot('type');
  } else { await page.goto(url('#settings/look')); await page.waitForTimeout(3000); await shot('look'); }
};
