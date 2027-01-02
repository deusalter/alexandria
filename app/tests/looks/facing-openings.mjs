// Openings of facing pages in which one chapter ends and the next begins, brought for a picture.
//   node scripts/look-on-github.mjs '#reader/t-moby-dick-pre-1' mordant proof glossa day night 1280x800 1920x1080 do=tests/looks/facing-openings.mjs
export default async ({ page, shot }) => {
  await page.waitForSelector('.book .blk');
  if (!await page.locator('.book.turned').count()) { await page.keyboard.press('p'); await page.waitForSelector('.book.turned .blk'); }
  await page.waitForTimeout(8000);   // the first chapters are counted while nobody is doing anything
  let shared = 0;
  for (let i = 0; i < 40 && shared < 2; i++) {
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700);
    if (await page.locator('.book.partner:not(.off)').count()) { await shot(`shared-${++shared}`); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700); i++; }
  }
};
