export default async ({ page, shot, theme, light, base }) => {
  await page.goto(`${base}/ui/index.html?nav=left&theme=${theme}&light=${light}&nohint#reader/t-walden-and-on-the-duty-of-civil-disobedience-5`); await page.waitForTimeout(4000);
  await page.keyboard.press('Alt+y'); await page.waitForSelector('.type-sheet .dial-track'); await page.waitForTimeout(1200); await shot('type');
};
