// The panel for a name you have met, for one that is new, and for one a dictionary has too.
const choose = (page, block, words) => page.evaluate(async ([id, w]) => { const { rangeOf } = await import('/ui/reader/offsets.js'); const el = document.querySelector(`[data-block="${id}"]`), s = el._text.indexOf(w); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rangeOf(el, s, s + w.length)); }, [block, words]);
const up = async (page, block, words) => { await page.waitForSelector(`[data-block="${block}"]`); await choose(page, block, words); await page.click('.selbar button:text-is("Look up")'); await page.waitForSelector('.word-panel .lw-far'); await page.waitForTimeout(500); };
export default async ({ page, shot, base }) => {
  const to = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(700); };
  await to('#reader/t-moby-dick-61?at=t-moby-dick-61:1'); await up(page, 't-moby-dick-61:1', 'Starbuck'); await shot('starbuck');
  await page.click('.lw-far .lw-all'); await page.waitForTimeout(300); await shot('all'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await to('#reader/t-moby-dick-112?at=t-moby-dick-112:1'); await up(page, 't-moby-dick-112:1', 'Perth');
};
