// library empty day night do=tests/looks/library-first.mjs
export default async ({ page, shot }) => {
  await page.waitForSelector('.lib-start .lib-title');
  await shot('empty');
  await page.locator('.shelf').focus();
  await page.keyboard.press('ArrowRight');
  await page.locator('.lib-act').click();
  await page.waitForFunction(() => document.querySelector('.lib-act')?.innerText === 'Read');
  await page.evaluate(() => { location.hash = '#library'; });
  await page.waitForSelector('.lib-find input');
  await page.waitForFunction(() => document.querySelectorAll('.shelf [role=option]').length === 1);
};
