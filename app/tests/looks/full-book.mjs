// Full-window open book pictures: bars gone (reading) and bars back (hovering top edge),
// in Mordant day and Legenda night, at 1920x1080 and 1280x800.
export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk');
  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.turned');
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 150)))));
  // Turn one page so the bars go away cleanly on the first turn, leaving nothing but the book.
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.body.classList.contains('book-away'));
  await page.waitForTimeout(320);
  await shot('1-reading');
  // Bring the bars back over the paper (Escape) without moving the text by a pixel.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.body.classList.contains('book-away'));
  await page.waitForTimeout(320);
  // Final shot is captured automatically by look.mjs after this script returns (bars back).
};
