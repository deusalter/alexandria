export default async ({ page, shot, size }) => {
  await page.waitForSelector('.book .blk', { timeout: 15000 });
  await page.evaluate(async () => {
    const s = window.AX.store;
    s.set('nav', 'left', { immediate: true });
    s.set('nav.keep.reader', false, { immediate: true });
    s.set('type', { ...(s.get('type', {}) || {}), size: 20, turned: true }, { immediate: true });
    await s.settled();
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.book.turned .blk', { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('y');
  await page.waitForSelector('.type-sheet:not([hidden]) .face-option b', { timeout: 8000 });
  await page.waitForTimeout(320);
  await shot('pages');
};
