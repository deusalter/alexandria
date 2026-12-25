/* A rearrangement is watched, not found afterwards: what stays on the screen travels to its new place, all at once,
   so that you can follow any one thing with your eye. What is new fades in. Books, notes, passages and paragraphs
   are known by their data-id or data-block, a book on a shelf by its id. Without View Transitions, or when you want less motion, it just happens. */
import { graphHost } from '../places/graph.js';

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

const still = () => !document.startViewTransition || graphHost.shown || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Another place comes in the manner of the theme: --laid runs from 0 to 1, and the theme's mask says what of the page is seen meanwhile
    (css/mind.css). The page is there at once, where it belongs, and can be used. */
export function comes(...layers) {
  const time = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--m-2')); if (!time || document.hidden) return;
  for (const el of layers) {
    el.classList.add('comes'); const run = (el._comes = el.animate([{ '--laid': 0 }, { '--laid': 1 }], { duration: time * 1.25, easing: 'cubic-bezier(.3, .5, .4, 1)' }));
    run.finished.catch(() => {}).then(() => { if (el._comes === run) el.classList.remove('comes'); });
  }
}
/** The page of a book you open grows out of the place where the book stands. */
export async function opens(book, change) {
  if (!book || still() || !seen(book)) return change();
  const html = document.documentElement, r = book.getBoundingClientRect(); going?.skipTransition();
  html.dataset.moves = 'book'; html.style.setProperty('--book', [r.top, innerWidth - r.right, innerHeight - r.bottom, r.left].map(x => Math.max(0, x) + 'px').join(' '));
  const move = (going = document.startViewTransition(async () => {
    await change();
    // Its words, if they are here in a moment; not longer.
    for (const until = performance.now() + 240; performance.now() < until && !document.querySelector('#main .book, #main .cm-content');) await new Promise(done => setTimeout(done, 16));
  }));
  move.ready.catch(() => {});
  move.finished.catch(() => {}).finally(() => { if (going === move) { going = null; delete html.dataset.moves; html.style.removeProperty('--book'); } });
  return move.updateCallbackDone;
}

let going = null;
/** Makes a change to the page so that it can be watched. Resolves with what change returned, once it is made: going back takes a moment. */
export async function travel(change) {
  if (still()) return change();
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
