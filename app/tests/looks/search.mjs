// Search with something in it. For look-on-github.mjs, from app/:  library mordant day 1280x800 do=tests/looks/search.mjs
// A picture for each thing you may look for: words in books and in what you wrote, a slip of the finger, nothing.
export { prepare } from './week.mjs';

const LOOK = ['lamp', 'the keeper', 'quiet desperation', 'whale', 'wahle', 'marsh', 'who lit', 'xqzv', '14 december', ''];
export default async ({ page, shot }) => {
  for (const words of LOOK) {
    if (!(await page.locator('#find').count())) { await page.getByRole('button', { name: 'Search' }).or(page.getByRole('link', { name: 'Search' })).first().click(); await page.waitForTimeout(400); }
    const box = page.locator('input[type=search]:visible, [role=combobox]:visible, .fi-in:visible').first();
    await box.fill(words); await page.waitForTimeout(1500); await shot('search-' + (words.replace(/\W+/g, '-') || 'empty'));
  }
};
