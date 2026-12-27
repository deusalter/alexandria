// Turning leaf pictures: a half-turned page (and corner lift / fold crossing) on the full-window open book.
export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk');
  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.turned');
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 180)))));
  // Turn once so bars fade away and we are on a prose spread (pages 3-4).
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.body.classList.contains('book-away'));
  await page.waitForTimeout(420);
  // Hold the leaf at 28% lift, 50% half-turned, and 70% crossing the fold.
  await page.evaluate(() => { AX.state.page.flow.poseLeaf(0.28, 1); });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await shot('1-lift');
  await page.evaluate(() => { AX.state.page.flow.poseLeaf(0.50, 1); });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await shot('2-half');
  await page.evaluate(() => { AX.state.page.flow.poseLeaf(0.68, 1); });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // Final shot is captured automatically at 68% fold.
};
