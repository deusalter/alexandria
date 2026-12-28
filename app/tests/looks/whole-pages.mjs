// Captures scrolled, facing pages, full screen (quiet bars with whole-book count), and Contents for visual review.
export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('.read-n')?.textContent || ''));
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
