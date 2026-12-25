// The keyboard on the names: 'reader?2' for look-on-github.mjs, with an empty archive.
export default async ({ page, place }) => {
  await page.waitForSelector('.first-run:only-child:not(.coming) .blk', { timeout: 60000 }); for (let i = 0; i < Number(/\?(\d+)/.exec(place)?.[1] || 0); i++) await page.keyboard.press('ArrowDown'); await page.waitForTimeout(1800);
};
