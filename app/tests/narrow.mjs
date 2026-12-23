// In a window too narrow for its layout, words are the first to show it: they stand one letter to a line, or run out of
// their place. This finds both, so that a suite can look at its own page in the smallest window the app opens (600 wide).
/** What is broken inside a word, or cut at the side, under `sel` in the page as it stands. */
export const brokenWords = (page, sel) => page.evaluate((sel) => {
  const out = new Set(), root = document.querySelector(sel); if (!root) return [`${sel} is not there`];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n; (n = walk.nextNode());) {
    const el = n.parentElement; if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('[aria-hidden=true], [inert], .sr-only, svg') || getComputedStyle(el).writingMode !== 'horizontal-tb') continue;
    for (const m of n.data.matchAll(/[\p{L}\p{M}’']{3,}/gu)) {
      range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
      const r = [...range.getClientRects()].filter((q) => q.width), lines = new Set(r.map((q) => Math.round(q.top / 4)));
      if (lines.size > 1) out.add(`${m[0]} is broken`); else if (r.length && (r[0].left < -1 || r.at(-1).right > innerWidth + 1)) out.add(`${m[0]} is cut`);
    }
  }
  return [...out].slice(0, 12);
}, sel);
