/* A shelf for somebody who does not see it: one list, one Tab stop, and the book in hand is the one that is said.
   A theme draws the books, each with role=option and the id book-<id>, and may draw a row only when it comes near. */
import { announce } from './pieces.js';

/** now(): { id, ids, more } the book in hand, all of them in order, and what else to say of it. Returns { point(), told(title, by), stop() }. */
export function shelfSaid(shelf, name, now) {
  Object.assign(shelf, { tabIndex: 0, role: 'listbox', ariaLabel: name });
  const point = () => {
    shelf.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])').forEach(el => { el.tabIndex = -1; });
    shelf.querySelectorAll('canvas:not([aria-hidden])').forEach(el => el.setAttribute('aria-hidden', 'true'));
    const { id, ids, more } = now(), book = document.getElementById('book-' + id);
    if (!book || !shelf.contains(book)) return;
    for (const [key, value] of [['aria-posinset', ids.indexOf(id) + 1], ['aria-setsize', ids.length], ['aria-description', more || '']]) if (book.getAttribute(key) !== String(value)) book.setAttribute(key, value);
    if (shelf.getAttribute('aria-activedescendant') !== book.id) shelf.setAttribute('aria-activedescendant', book.id);
  };
  const watch = new MutationObserver(point);
  watch.observe(shelf, { childList: true, subtree: true });
  point();
  return {
    point,
    /** Another book was chosen from somewhere that does not say so by itself, such as the bar. The way in to a book has its title in its name. */
    told: (title, by) => { const at = document.activeElement; if (!shelf.contains(at) && !at?.ariaLabel?.endsWith(title)) announce([title, by].filter(Boolean).join(', ')); },
    stop: () => watch.disconnect(),
  };
}
