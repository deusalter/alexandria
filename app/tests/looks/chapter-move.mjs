// The picker of "Move to another book" in a chapter's card, over a second book with two parts.
export default async ({ page, shot, theme, light, base, headers }) => {
  await page.goto(`${base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#studio/ms-the-pond-in-winter/02`);
  await page.waitForSelector('.cm-content');
  await page.waitForTimeout(1500);
  const panel = page.locator('.pp-toc');
  for (let i = 0; i < 3 && !(await panel.isVisible()); i++) { await page.keyboard.press('Alt+c'); await page.waitForTimeout(900); }
  await shot('contents');
  const more = panel.getByRole('button', { name: 'Edit chapter' });
  if (!(await more.count())) return;
  await more.nth(1).evaluate((b) => b.click());
  await shot('card');
  await page.getByRole('button', { name: 'Move to another book' }).click();
  await page.waitForSelector('.pp-away [role=option]');
  await shot('books');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  await shot('next');
};
