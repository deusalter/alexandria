// What a theme draws before an agent's words (a band, a bracket, a thread) must keep clear of the first letter.
import fs from 'node:fs';

const THEMES = fs.readdirSync(new URL('../../ui/themes/', import.meta.url), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);

/** The marks that reach the words in `selector`, over all themes: [theme, which mark, where it ends, where the words begin]. */
export async function marksOnWords(open, page, selector) {
  const all = [];
  for (const theme of THEMES) {
    await open(theme);
    await page.locator(selector).first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    all.push(...(await page.locator(selector).evaluateAll((els, name) => els.flatMap(el => {
      const words = document.createRange();
      words.selectNodeContents(el);
      const box = el.getBoundingClientRect(), begin = words.getBoundingClientRect().left - box.left - parseFloat(getComputedStyle(el).borderLeftWidth);
      return ['::before', '::after'].flatMap(which => {
        const s = getComputedStyle(el, which), px = k => parseFloat(s[k]) || 0;
        if (s.content === 'none' || s.display === 'none' || s.position !== 'absolute') return [];
        const wide = px('width') + (s.boxSizing === 'border-box' ? 0 : px('paddingLeft') + px('paddingRight') + px('borderLeftWidth') + px('borderRightWidth'));
        const end = px('left') + wide;
        // A wash behind the whole claim, or a mark at its other end, is not one that stands before the words.
        return wide > 60 || px('left') > begin ? [] : end + 2 > begin ? [[name, which, Math.round(end), Math.round(begin)]] : [];
      });
    }), theme)));
  }
  return all;
}
