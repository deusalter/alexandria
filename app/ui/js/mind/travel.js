/* A rearrangement is watched, not found afterwards: what stays on the screen travels to its new place, all at once,
   so that you can follow any one thing with your eye. What is new fades in. Books, notes, passages and paragraphs
   are known by their data-id or data-block, a book on a shelf by its id. Without View Transitions, or when you want less motion, it just happens. */
import { graphHost } from '../places/graph.js';
import { moves, quick, watched } from '../themes.js';

const seen = el => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
};
/** Names what is on screen, so the browser can pair it with itself in the next drawing. */
function name(only) {
  const named = new Map();
  for (const el of document.querySelectorAll('#main [data-id], #main [data-block], #main [id^="book-"]')) {
    const id = el.dataset.id || el.dataset.block || el.id.slice(5);
    if (named.size >= 48) break;
    if (named.has(id) || (only && !only.has(id)) || !seen(el) || el.closest('.is-named')) continue;
    el.style.viewTransitionName = 'ax-' + id.replace(/[^\w-]/g, c => '_' + c.charCodeAt(0));
    el.classList.add('is-named');
    named.set(id, el);
  }
  return named;
}
const unname = named =>
  named.forEach(el => {
    el.style.viewTransitionName = '';
    el.classList.remove('is-named');
  });

/** Another place comes in the manner of the theme: --laid runs from 0 to 1, and the theme's mask says what of the page is seen meanwhile
    (css/mind.css). The page is there at once, where it belongs, and can be used. */
export function comes(...layers) {
  const time = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--m-2')); if (!time || document.hidden || !quick()) return [];
  return layers.map(el => {
    el.classList.add('comes'); const run = (el._comes = el.animate([{ '--laid': 0 }, { '--laid': 1 }], { duration: time * 1.25, easing: 'cubic-bezier(.3, .5, .4, 1)' }));
    run.finished.catch(() => {}).then(() => { if (el._comes === run) el.classList.remove('comes'); });
    return run;
  });
}
/** The page of a book you open grows out of the place where the book stands. If you ask for another place before it has begun, that is where you go. */
export async function opens(book, change) {
  if (!book || graphHost.shown || !moves() || !seen(book)) return change();
  const r = book.getBoundingClientRect(), css = document.documentElement.style, px = (...all) => all.map(x => Math.round(x) + 'px').join(' ');
  css.setProperty('--book-at', px(r.left, r.top)); css.setProperty('--book-size', px(r.width, r.height)); css.setProperty('--book-mid', px(r.left + r.width / 2, r.top + r.height / 2));
  const from = location.hash; return watched('book', () => (location.hash === from ? change() : undefined));
}

let going = null;
/** Makes a change to the page so that it can be watched. Resolves with what change returned, once it is made: going back takes a moment. */
export async function travel(change) {
  if (!document.startViewTransition || graphHost.shown || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  if (going) going.skipTransition();
  const before = name();
  let after = new Map(),
    result;
  const move = (going = document.startViewTransition(async () => {
    unname(before);
    result = await change();
    after = name(new Set(before.keys()));
  }));
  move.ready.catch(() => {}); // skipped, because another change came
  move.finished
    .catch(() => {})
    .finally(() => {
      unname(after);
      if (going === move) going = null;
    });
  await move.updateCallbackDone;
  return result;
}
