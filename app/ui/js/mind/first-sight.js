/* What you see of a graph while it is being drawn: its picture as it was the last time, or your books in pencil when there is
   none yet. The server keeps the pictures beside its other caches, one for each graph by day and by night. */
import { A, api } from '../archive.js';
import { booksOf, sketch } from './graph-sketch.js';

const light = () => (document.documentElement.dataset.light === 'night' ? 'night' : 'day');
const addressOf = graph => `/api/graph/sight?graph=${graph}&light=${light()}`;
const wait = ms => new Promise(done => setTimeout(done, ms));
const REST = 60; // seconds a slow computer may take until everything has its place

/** Shows it on the veil while waits(). hang(src) hangs a picture there. False: there is nothing of it to show yet, and no book. */
export async function show(veil, graph, waits, hang) {
  const res = await fetch(addressOf(graph), { cache: 'no-store' }).catch(() => null),
    last = res?.status === 200 ? await res.blob() : null;
  if (!waits()) return true;
  const books = last ? [] : booksOf(A);
  if (last) {
    const src = URL.createObjectURL(last),
      pic = hang(src);
    pic.addEventListener('load', () => URL.revokeObjectURL(src), { once: true });
    await pic.decode().catch(() => {});
  } else if (books.length) {
    const { width, height } = veil.getBoundingClientRect();
    if (width && height) veil.append(sketch(graph, books, Math.round(width), Math.round(height), { still: matchMedia('(prefers-reduced-motion: reduce)').matches }));
  }
  return !!last || books.length > 0;
}

/** Takes its picture once it rests, if you have touched nothing by then: the next time it opens, it looks like that. */
export async function keep(graph, page, plain) {
  let touched = false;
  const touch = () => (touched = true);
  for (const what of ['pointerdown', 'wheel', 'keydown']) page.addEventListener(what, touch, { once: true, capture: true, passive: true });
  const as = addressOf(graph),
    good = () => !touched && plain() && as === addressOf(graph);
  for (let i = 0; i < REST && good(); i++) {
    await wait(1000);
    if (good() && page.graph.resting()) break;
  }
  if (!good() || !page.graph.resting()) return;
  const picture = await page.graph.picture({ width: Math.min(1600, page.innerWidth), quality: 0.8 });
  if (good()) await api('POST', as, picture, { raw: true, headers: { 'Content-Type': 'image/jpeg' } });
}
