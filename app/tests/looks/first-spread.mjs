// Open a long chapter in Pages directly, as from a reading day.
export default async ({ page }) => {
  await page.waitForSelector('.lib-lead');
  await page.evaluate(() => {
    AX.store.set('type', { turned: true });
    location.hash = '#reader/t-moby-dick-42';
  });
  await page.waitForSelector('.book.turned .blk');
  await page.waitForFunction(() => window.AX.state.page?.flow?.active?.id === 't-moby-dick-42');
  await page.evaluate(() => document.fonts.ready);
};
