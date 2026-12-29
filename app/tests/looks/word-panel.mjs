// Word lookup panel open in facing pages.
export default async ({ page }) => {
  await page.waitForSelector('.book .blk');
  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.turned');
  await page.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const el = document.querySelector('[data-block="t-moby-dick-1:2"]');
    const word = 'insular', s = el._text.indexOf(word);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(rangeOf(el, s, s + word.length));
  });
  await page.waitForSelector('.selbar:not([hidden])');
  await page.click('.selbar .sel-more');
  await page.click('.selbar button:text-is("Look up")');
  await page.waitForSelector('.word-panel:not([hidden]) .lw-entry');
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 320))));
};
