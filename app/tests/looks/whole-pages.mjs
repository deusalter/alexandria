// Captures scrolled, facing pages, full screen (outer-foot folios with nothing across the spine), and Contents for visual review.
export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => /^[\d,]+ of ~?[\d,]+$/.test(document.querySelector('.read-n')?.textContent || ''));
  // Let idle count finish and reload from cache so exact certain counts (no ~) are shown in both scrolled and facing.
  await page.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 15000 }).catch(() => {});
  await page.reload();
  await page.waitForSelector('.book .blk');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => /^[\d,]+ of ~?[\d,]+$/.test(document.querySelector('.read-n')?.textContent || ''));
  await shot('scrolled');

  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.turned.spread');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(120);
  await shot('facing');

  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.body.classList.contains('book-away'));
  await page.evaluate(() => { document.documentElement.classList.add('reader-full'); });
  await page.waitForTimeout(320);
  await shot('fullscreen');

  await page.evaluate(() => { document.documentElement.classList.remove('reader-full'); });
  await page.keyboard.press('c');
  await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter .pp-p');
  await page.waitForTimeout(140);
};
