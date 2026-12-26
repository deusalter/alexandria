// Whether everything that can be pressed on a page can be come to, by scrolling down at most: nothing beyond the side,
// nothing in a box that is cut and does not scroll, nothing under something else. And no word cut at the side.
export const outOfReach = (page) => page.evaluate(() => {
  const out = new Set(), name = (e) => `“${(e.getAttribute('aria-label') || e.textContent || e.placeholder || e.className).trim().replace(/\s+/g, ' ').slice(0, 30)}”`;
  const seen = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('[aria-hidden=true], [inert], .sr-only, svg, .shelf, #skip, #graph-host');
  const boxes = (e) => { const all = []; for (let x = e.parentElement; x; x = x.parentElement) all.push([x, x.scrollLeft, x.scrollTop]); return all; };
  for (const e of document.querySelectorAll('button, a[href], input, select, textarea, [role=radio], [role=option]')) {
    if (!seen(e) || e.getBoundingClientRect().width < 2) continue;
    const was = boxes(e); e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const r = e.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    const forced = was.find(([b, left, top]) => Math.abs(b.scrollLeft - left) > 2 || (Math.abs(b.scrollTop - top) > 2 && !/auto|scroll/.test(getComputedStyle(b).overflowY)));
    const at = document.elementFromPoint(x, y);
    if (r.left < -2 || r.right > innerWidth + 2) out.add(`${name(e)} runs out at the side`);
    else if (forced) out.add(`${name(e)} cannot be scrolled to`);
    else if (!at) out.add(`${name(e)} is outside the window`);
    else if (at !== e && !e.contains(at) && !at.contains(e)) out.add(`${name(e)} lies under ${at.className || at.tagName}`);
    for (const [b, left, top] of was) { b.scrollLeft = left; b.scrollTop = top; }
  }
  const range = document.createRange(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    if (!n.data.trim() || !seen(n.parentElement)) continue;
    range.selectNodeContents(n); const r = range.getBoundingClientRect(); if (r.width < 2 || r.bottom < 0 || r.top > innerHeight || getComputedStyle(n.parentElement).writingMode !== 'horizontal-tb') continue;
    const cut = r.right > innerWidth + 2 || r.left < -2, softly = (() => { for (let x = n.parentElement, i = 0; x && i < 4; x = x.parentElement, i++) if (/ellipsis/.test(getComputedStyle(x).textOverflow) || getComputedStyle(x).maskImage !== 'none') return true; })(); // it says itself that there is more
    if (cut && !softly) out.add(`“${n.data.trim().slice(0, 30)}” is cut at the side`);
  }
  return [...out].slice(0, 12);
});
