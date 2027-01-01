// The picker of "Move to another book" in a chapter's card.
export default async ({ page, shot, theme, light, base }) => {
  await page.goto(`${base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#studio/ms-the-pond-in-winter/02`);
  await page.waitForSelector('.cm-content');
  await page.waitForTimeout(1500);
  const panel = page.locator('.pp-toc');
  for (let i = 0; i < 3 && !(await panel.isVisible()); i++) { await page.keyboard.press('Alt+c'); await page.waitForTimeout(800); }
  const row = panel.locator('.pp-row.chapter:visible').nth(1);
  await row.hover();
  await row.locator('.pp-more').click();
  await shot('card');
  await page.getByRole('button', { name: 'Move to another book' }).click();
  await page.waitForSelector('.pp-away [role=option]');
  await shot('books');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[aria-label="To which part"], .pp-away-says:not([hidden])').catch(() => {});
  await shot('next');
};
