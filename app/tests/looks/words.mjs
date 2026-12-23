// A common word, an old one and a Latin one, each looked up where it stands in a book.
const AT = { 'moby': ['t-moby-dick-1:2', 'long precisely', 'long'], 'religio': ['t-religio-medici-hydriotaphia-and-the-letter-to-a-friend-4:2', 'hath left an inscription', 'hath'], 'comedy': ['t-divine-comedy-longfellow-s-translation-complete-63:1', 'peccata', 'peccata'] };
export default async ({ page, shot }) => {
  const [block, near, word] = AT[Object.keys(AT).find((k) => page.url().includes(k))];
  await page.waitForSelector('.book .blk');
  await page.evaluate(async ([id, near, w]) => {
    const { rangeOf } = await import('/ui/reader/offsets.js'); let el = document.querySelector(`[data-block="${id}"]`), s = el?._text.indexOf(near) ?? -1;
    if (s < 0) { el = [...document.querySelectorAll('.book .blk')].find((b) => b._text?.includes(near)); s = el._text.indexOf(near); }
    s += near.indexOf(w); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rangeOf(el, s, s + w.length));
  }, [block, near, word]);
  await page.click('.selbar button:text-is("Look up")');
  await page.waitForSelector('.word-panel:not([hidden]) .lw-entry, .word-panel:not([hidden]) .lw-none');
  await page.waitForTimeout(500); await shot(word);
};
