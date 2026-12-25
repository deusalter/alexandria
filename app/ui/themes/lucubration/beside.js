// A drawing in the empty room to the right of a page among your notes. It is drawn once, and again only when the room, the light or
// what stands on the page is another. Where there is no room there is none.
import * as kit from '../../js/theme-kit.js';

const LONG = { January: 0, February: 1, March: 2, April: 3, May: 4, June: 5, July: 6, August: 7, September: 8, October: 9, November: 10, December: 11 };
const DAY = 864e5;
/** How many days ago a row's date is: '25 December' is of this year, 'December 2025' is a whole month, of which the middle counts. null when it is no date. */
export function daysAgo(said, now = new Date()) {
  const [a, b] = said.trim().split(/\s+/), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = b in LONG ? new Date(now.getFullYear(), LONG[b], +a) : a in LONG ? new Date(+b, LONG[a], 15) : null;
  return at && !isNaN(at) ? Math.max(0, Math.round((today - at) / DAY)) : null;
}
/** The rows of the page with the days they are old. A row without a date is of the same day as the one above it. */
export function rowsOf(leaf, which) {
  let last = null;
  return [...leaf.querySelectorAll(which)].map((el) => { const said = el.querySelector('.fp-when')?.textContent; if (said) last = daysAgo(said); return { el, days: last }; });
}

/** which: the rows that are meant. draw(el, { w, h, u, night, rows }) draws them; it may give a function that is told of the row you point at, or null. */
export function beside(main, which, draw) {
  const page = main.querySelector('.nts'), leaf = page?.querySelector('.nt-leaf'), side = page?.querySelector('.nt-side'); if (!side) return;
  const art = kit.h('div', { class: 'luc-beside', 'aria-hidden': 'true', style: { position: 'absolute', pointerEvents: 'none', overflow: 'clip' } }); let drawn = '', point = null, on = null;
  const now = () => {
    if (!page.isConnected || !leaf.firstElementChild) return;
    const u = kit.scale, a = leaf.getBoundingClientRect(), s = side.getBoundingClientRect(), p = page.getBoundingClientRect(), left = a.right + 1, w = Math.round(p.right - left), h = Math.round(p.bottom - a.top + 28 * u), rows = rowsOf(leaf, which), night = kit.state.light === 'night';
    art.hidden = !s.width || w < 170 * u || h < 340 * u || !rows.length; if (art.hidden) { drawn = ''; point = null; art.replaceChildren(); return; }
    Object.assign(art.style, { left: left - s.left + 'px', top: p.bottom - h - s.top + 'px', width: w + 'px', height: h + 'px' });
    const key = [w, h, u, night, ...rows.map((r) => r.days)].join(); if (key === drawn) return;
    drawn = key; on = null; art.replaceChildren(); point = draw(art, { w, h, u, night, rows }) || null;
  };
  let soon = 0; const again = () => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; now(); }); };
  const at = (e) => { const row = e.type === 'pointerleave' || e.type === 'focusout' ? null : e.target.closest?.(which); if (row === on || !point) return; on = row; point(row ? rowsOf(leaf, which).findIndex((r) => r.el === row) : null); };
  for (const what of ['pointerover', 'pointerleave', 'focusin', 'focusout']) leaf.addEventListener(what, at);
  // They end with the page, which is all they hold.
  const size = new ResizeObserver(again); size.observe(page); size.observe(leaf); new MutationObserver(again).observe(leaf, { childList: true, subtree: true });
  side.append(art); now();
}
