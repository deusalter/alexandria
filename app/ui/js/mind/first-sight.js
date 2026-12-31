/* What you see of a graph while it is being drawn: its picture as it was the last time in this theme and light,
   or your books in pencil when there is none yet (or when the window shape differs too much). */
import { A, api } from '../archive.js';
import { booksOf, sketch } from './graph-sketch.js';

export const SIGHT_VERSION = 2;
const SHAPE_TOLERANCE = 1.18; // reject cached pictures whose aspect ratio differs by more than 18% from the live stage
const theme = () => document.documentElement.dataset.theme || 'mordant';
const light = () => (document.documentElement.dataset.light === 'night' ? 'night' : 'day');
export const addressOf = graph =>
  `/api/graph/sight?graph=${encodeURIComponent(graph)}&theme=${encodeURIComponent(theme())}&light=${light()}&v=${SIGHT_VERSION}`;
const wait = ms => new Promise(done => setTimeout(done, ms));
const REST = 60; // seconds a slow computer may take until everything has its place

/** Shows it on the veil while waits(). hang(src) hangs a picture there. False: there is nothing of it to show yet, and no book. */
export async function show(veil, graph, waits, hang) {
  const want = addressOf(graph);
  const res = await fetch(want, { cache: 'no-store' }).catch(() => null),
    last = res?.status === 200 ? await res.blob() : null;
  if (!waits() || addressOf(graph) !== want) return true;
  if (last) {
    const src = URL.createObjectURL(last);
    const probe = new Image();
    probe.src = src;
    const decoded = await probe.decode().then(() => true, () => false);
    if (!waits() || addressOf(graph) !== want) {
      URL.revokeObjectURL(src);
      return true;
    }
    const { width, height } = veil.getBoundingClientRect();
    const rImg = probe.naturalWidth / Math.max(1, probe.naturalHeight);
    const rVeil = width / Math.max(1, height);
    const fits = decoded && probe.naturalWidth > 0 && probe.naturalHeight > 0 &&
      (!(width > 0 && height > 0) || Math.max(rImg / rVeil, rVeil / rImg) <= SHAPE_TOLERANCE);
    if (fits) {
      const pic = hang(src);
      if (pic) {
        pic.addEventListener('load', () => URL.revokeObjectURL(src), { once: true });
        await pic.decode().catch(() => {});
      } else {
        URL.revokeObjectURL(src);
      }
      return true;
    }
    URL.revokeObjectURL(src);
  }
  const books = booksOf(A);
  if (books.length) {
    const { width, height } = veil.getBoundingClientRect();
    if (width && height) veil.append(sketch(graph, books, Math.round(width), Math.round(height)));
  }
  return books.length > 0;
}

/** Takes its picture once it rests, if you have touched nothing by then: the next time it opens, it looks like that. */
export async function keep(graph, page, plain) {
  if (!page || !page.graph?.resting) return;
  let touched = false;
  const touch = () => (touched = true);
  for (const what of ['pointerdown', 'wheel', 'keydown']) page.addEventListener(what, touch, { once: true, capture: true, passive: true });
  const as = addressOf(graph),
    good = () => !touched && plain() && as === addressOf(graph);
  for (let i = 0; i < REST && good(); i++) {
    await wait(1000);
    if (good() && page.graph?.resting?.()) break;
  }
  if (!good() || !page.graph?.resting?.()) return;
  const picture = await page.graph.picture({ width: Math.min(1600, page.innerWidth), quality: 0.8 });
  if (good()) await api('POST', as, picture, { raw: true, headers: { 'Content-Type': 'image/jpeg' } });
}
