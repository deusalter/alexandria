export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk', { timeout: 15000 });
  await page.evaluate(async () => {
    const s = window.AX.store;
    s.set('nav', 'left', { immediate: true });
    s.set('nav.keep.reader', false, { immediate: true });
    s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: false }, { immediate: true });
    await s.settled();
  });
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('y');
  await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
  await page.locator('.type-sheet [data-k=turned] button:text-is("Turn")').click();
  await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
  await page.waitForTimeout(320);
  await shot('pages');
};
