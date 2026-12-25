// Search with something in it. For look-on-github.mjs, from app/:  library mordant day 1280x800 do=tests/looks/search.mjs
// A picture for each thing you may look for: words in books and in what you wrote, a slip of the finger, nothing.
export { prepare } from './week.mjs';

const LOOK = ['who lit', 'marsh', 'lamp', 'whale', 'wahle', 'xqzv', ''];
export default async ({ page, shot }) => {
  for (const words of LOOK) {
    if (!(await page.locator('#finder').isVisible())) await page.keyboard.press('Control+k');
    await page.locator('#finder input').fill(words); await page.waitForTimeout(1500); await shot('search-' + (words.replace(/\W+/g, '-') || 'empty'));
  }
};
