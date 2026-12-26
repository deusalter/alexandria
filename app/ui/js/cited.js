/* What you cite, drawn on the page of your sources (#sources) by a theme that has something to say about it: how old each is, whether
   you have the book, which one is chosen. The drawing lies under the list, over the whole width of the page, while the list is short;
   beside the list, under its buttons, when it is long; and nowhere when neither has room. It never takes a word's place. */
import { A } from './archive.js';
import { h } from './dom.js';
import { scale } from './scale.js';
import { state } from './state.js';

/** The first year in what the list says of when: "1658", "370 BC", "c. 1321". One without a year has no place in time. */
export function yearOf(words) { // a day may stand before it, and a century is no year
  const y = /century|cent\.|\d{5}/i.test(words) ? null : /(?<!\d)\d{4}(?!\d)/.exec(words)?.[0] || words.match(/\d{1,4}/g)?.at(-1); return y ? (/\bB\.?C/.test(words) ? -y : +y) : null;
}
/** The years between two of them: there was no year 0. */
export const between = (a, b) => Math.max(0, b - a - (a < 0 && b > 0 ? 1 : 0));

/** What you cite, the oldest first. The books of your Library that stand under it are no sources yet. */
function sources(list) {
  return [...list.querySelectorAll('.src.one:not(.shelf, .src-shelf ~ .src)')].map((row) => ({ row, id: row.dataset.source, type: row.dataset.type, year: yearOf(row.querySelector('.src-when')?.textContent || ''), work: A.get(row.dataset.work) || null, on: row.getAttribute('aria-selected') === 'true' }))
    .filter((s) => s.year !== null).sort((a, b) => a.year - b.year);
}

const drawn = new WeakMap(); // a page, and what draws on it now
/** Keeps a drawing on this page of sources while the theme is worn. draw(el, all, { w, h, u, night, under }): el is empty, all as above, under: it lies under the list and not beside it. */
export function cited(page, theme, draw) {
  const list = page?.querySelector('.pp-list'), side = page?.querySelector('.src-side'); if (!list || !side) return; if (drawn.get(page)?.theme === theme) return void drawn.get(page).later(); drawn.get(page)?.end();
  const el = h('div', { class: 'src-drawn', 'aria-hidden': 'true' }); let was = '', soon = 0;
  /** Where there is room: { x, y, w, h, under }. */
  const room = (u) => {
    const box = page.getBoundingClientRect(), rows = [...list.children].filter((x) => !x.matches('.src-axis')).map((x) => x.getBoundingClientRect()), foot = Math.max(...[...side.children].map((x) => x.getBoundingClientRect().bottom)) - box.top + 22 * u, beside = side.offsetWidth; if (!rows.length || getComputedStyle(page).display !== 'grid') return null;
    const air = getComputedStyle(list), need = rows.at(-1).bottom - rows[0].top + parseFloat(air.paddingTop) + parseFloat(air.paddingBottom), high = Math.min(box.height - need - 4 * u, box.height * .6, 560 * u);
    if (high >= 210 * u && box.width - beside > 420 * u) { const y = box.height - high, x = y > foot ? 0 : beside; return { x, y, w: box.width - x, h: high, under: true }; }
    return box.height - foot >= 200 * u ? { x: 0, y: foot, w: beside, h: box.height - foot, under: false } : null;
  };
  const again = () => {
    soon = 0; if (!page.isConnected) return end(); if (state.theme !== theme) return end();
    const u = scale, all = sources(list), at = all.length ? room(u) : null, night = state.light === 'night'; if (!at) { was = ''; el.remove(); list.style.marginBottom = ''; return; }
    const key = JSON.stringify([Object.values(at).map((v) => (v === !!v ? v : Math.round(v))), u, night, all.map((s) => [s.id, s.type, s.year, s.on, s.work && [s.work.progress, s.work.spineColor, s.work.annotationCount]])]); if (key === was && el.isConnected) return; was = key;
    list.style.marginBottom = at.under ? at.h + 'px' : ''; Object.assign(el.style, { left: at.x + 'px', top: at.y + 'px', width: at.w + 'px', height: at.h + 'px' }); el.dataset.under = at.under; el.replaceChildren(); page.append(el); draw(el, all, { ...at, u, night });
  }, later = () => { soon ||= requestAnimationFrame(again); };
  const rows = new MutationObserver(later), size = new ResizeObserver(later), worn = new MutationObserver(later);
  function end() { cancelAnimationFrame(soon); for (const o of [rows, size, worn]) o.disconnect(); el.remove(); list.style.marginBottom = ''; if (drawn.get(page)?.later === later) drawn.delete(page); }
  rows.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected', 'class'] }); size.observe(page); for (const x of side.children) size.observe(x); worn.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-light'] });
  drawn.set(page, { theme, later, end }); later();
}
