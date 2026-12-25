/* A book as the theme binds it, standing alone: on the morning page, and beside its entry among the sources. */
import { h } from '../dom.js';
import { currentTheme, slot } from '../themes.js';
import { plainBook } from './details.js';

/** Where a drawing is, without the empty paper round it. */
function inkOf(el) {
  const r = [...el.querySelectorAll('path, ellipse, circle, line, rect')].map(x => x.getBoundingClientRect()).filter(q => q.width || q.height);
  if (!r.length) return el.getBoundingClientRect();
  const left = Math.min(...r.map(q => q.left)), top = Math.min(...r.map(q => q.top));
  return { left, top, width: Math.max(...r.map(q => q.right)) - left, height: Math.max(...r.map(q => q.bottom)) - top };
}
export function plate(work) {
  const shelf = h('div', { class: 'shelf' }), stage = h('div', { class: 'page library even' }, shelf), el = h('div', { class: 'mn-plate', 'aria-hidden': 'true', inert: true }, stage);
  const room = () => ({ row: shelf.clientHeight, case: shelf.clientHeight }), noop = () => {};
  const ctx = { all: [work], works: [work], groups: [{ name: '', ids: [work.id] }], selected: null, matches: null, plate: true, select: noop, open: noop, room, onMode: noop, index: () => 0 };
  // A theme draws a book with air around it, for a shelf. It is given more room than there is, and what it drew is brought down to it.
  // data-over says how far something of the book stands above it.
  el._draw = () => {
    if (currentTheme().outlines) slot('shelf', shelf, ctx, plainBook); else plainBook(shelf, ctx);
    new MutationObserver((_, watch) => { if (!el.isConnected) watch.disconnect(); else el._settle(); }).observe(shelf, { childList: true, subtree: true });
    el._settle();
  };
  el._settle = () => {
    const book = shelf.querySelector('[data-picture]') || shelf.querySelector('[role=option], .det-book'); if (!book) return;
    stage.style.transform = '';
    const r = book.dataset.picture == null ? book.getBoundingClientRect() : inkOf(book), over = Number(book.dataset.over) || 0, b = { left: r.left, top: r.top - over, width: r.width, height: r.height + over }, s = stage.getBoundingClientRect(), W = el.clientWidth, H = el.clientHeight, k = Math.min(1.45, (W * .94) / b.width, (H * .9) / b.height), low = el.parentNode.matches('.mn-sheet');
    // It stands on the foot of the page. What is much lower than the page would leave a hole above it: that stands level with the first words.
    const words = low && b.height * k < H * .45 && el.parentNode.querySelector('.mn-lead .mn-words'), head = words ? words.getBoundingClientRect().top - el.getBoundingClientRect().top : low ? H * .97 - b.height * k : H * .05;
    const x = (W - b.width * k) / 2 - (b.left - s.left) * k, y = head - (b.top - s.top) * k;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${k})`; el.classList.add('is-set');
  };
  return el;
}
