// Open book look: chapter 42 spread (or single page at 1280x800), plus chapter 1 start stacks.
export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk');
  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.turned');
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 150)))));
  await shot('1-open');
  await page.evaluate(() => AX.state.page.flow.go({ textId: AX.state.page.flow.order[0] }));
  await page.waitForFunction(() => AX.state.page.flow.active?.id === AX.state.page.flow.order[0]);
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 150)))));
};
