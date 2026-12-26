// What the suites about choosing a sentence by keyboard share (ui-reader-sentence and -themes).
import { patient } from '../ui-harness.mjs';

export const until = async (fn, what) => { for (const end = Date.now() + patient(6000); Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await fn()) return; throw new Error('never: ' + what); };
// What is chosen, in the book's own words, and whether all of it, or its beginning, can be seen.
export const chosen = (p) => p.evaluate(async () => {
  const { selected } = await import('/ui/reader/offsets.js'), s = selected(document.querySelector('.page-run')); if (!s) return null;
  const r = s.range.getClientRects()[0], c = document.querySelector('.page-run').getBoundingClientRect(), f = document.querySelector('.read-foot').getBoundingClientRect();
  return { text: s.quote, block: s.parts[0].block, start: s.parts[0].start, book: s.parts[0].el.closest('.book').dataset.text, seen: r.top >= c.top && r.bottom <= f.top && r.left >= c.left && r.right <= c.right };
});
export const press = async (p, key) => { const was = JSON.stringify(await chosen(p)); await p.keyboard.press(key); await until(async () => JSON.stringify(await chosen(p)) !== was, key + ' chose nothing new'); return chosen(p); };
