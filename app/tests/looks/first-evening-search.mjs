// Follow a broad search beyond the first three notes.
export { prepare } from '../fixtures/tidal-atlas.mjs';
export default async function ({ page, shot }) {
  await page.keyboard.press('Control+k');
  await page.fill('#finder input', 'tide');
  await page.click('#hits[aria-busy=false] .fi-group[data-kind=notes]');
  const hits = page.locator('.fi-hit[data-id^="notes "]');
  await hits.first().waitFor();
  await page.mouse.move(1850, 950);
  await shot('tide-notes');
  for (let i = 0; i < 12; i++) await page.keyboard.press('PageDown');
  await page.waitForFunction(() => document.querySelectorAll('.fi-hit[data-id^="notes "]').length >= 100);
  const list = await hits.evaluateAll(all => all.map(a => a.dataset.id));
  const pdf = list.filter(id => id.includes('.pdf')).length;
  await shot('last-of-' + list.length + '-including-' + pdf + '-pdfs');
  await page.fill('#finder input', 'The river at half tide');
  await page.waitForSelector('#hits[aria-busy=false] .fi-hit[data-id*="The%20river%20at%20half%20tide"]');
}
