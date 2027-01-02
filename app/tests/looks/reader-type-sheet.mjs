export default async ({ page, shot, size }) => {
  await page.waitForSelector('.book .blk', { timeout: 15000 });
  await page.evaluate(async () => {
    const s = window.AX.store;
    s.set('nav', 'left', { immediate: true });
    s.set('nav.keep.reader', false, { immediate: true });
    s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: false }, { immediate: true });
    await s.settled();
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('y');
  await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
  await page.waitForTimeout(300);
  await shot('scroll');

  // Switch to Pages / Facing while Type is open
  await page.locator('.type-sheet [data-k=turned] button:text-is("Turn")').click();
  await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
  await page.waitForTimeout(300);
  await shot('pages');

  // On 1920x1080 also capture Scroll with left bar open
  if (size === '1920x1080') {
    await page.locator('.type-sheet [data-k=turned] button:text-is("Scroll")').click();
    await page.waitForSelector('.book.scrolled .blk', { timeout: 15000 });
    await page.keyboard.press('Control+\\');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true', null, { timeout: 5000 });
    await page.waitForTimeout(300);
    await shot('scroll-bar-open');
  }
};
