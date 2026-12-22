/* A PDF kept among your notes: its pages one under another, each drawn when it comes near. */
import { h } from '../dom.js';

const LIB = '/ui/vendor/pdfjs/';
let library = null;
const pdfjs = () =>
  (library ??= import(LIB + 'pdf.min.mjs').then(
    lib => {
      lib.GlobalWorkerOptions.workerSrc = LIB + 'pdf.worker.min.mjs';
      return lib;
    },
    e => {
      library = null; // the next one asks again
      throw e;
    },
  ));

/** The pages of the PDF at `url`, for the page P. Fails when it cannot be read. */
export async function pages(P, url) {
  const got = await fetch(url);
  if (!got.ok) throw new Error('This file could not be read.');
  const [lib, data] = await Promise.all([pdfjs(), got.arrayBuffer()]);
  const task = lib.getDocument({
    data,
    cMapUrl: LIB + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: LIB + 'standard_fonts/',
    wasmUrl: LIB + 'wasm/',
  });
  const stop = () => task.destroy().catch(() => {});
  if (!P.page.isConnected) return void stop();
  P.stop.push(stop);
  const doc = await task.promise,
    one = (await doc.getPage(1)).getViewport({ scale: 1 }),
    el = h('div', { class: 'ns-pdf' });
  const paint = async (box, n) => {
    const page = await doc.getPage(n),
      size = page.getViewport({ scale: 1 }),
      sharp = Math.min(devicePixelRatio || 1, 2),
      viewport = page.getViewport({ scale: (box.clientWidth / size.width) * sharp }),
      canvas = h('canvas', { width: Math.floor(viewport.width), height: Math.floor(viewport.height), 'aria-hidden': 'true' });
    box.style.aspectRatio = `${size.width} / ${size.height}`;
    await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport }).promise;
    if (box.isConnected && box.near) box.replaceChildren(canvas);
  };
  // A page far from view gives its picture back, so a long book stays light.
  const near = new IntersectionObserver(
    seen => {
      for (const { target, isIntersecting } of seen) {
        if (isIntersecting === !!target.near) continue;
        target.near = isIntersecting;
        if (isIntersecting) paint(target, Number(target.dataset.page)).catch(() => {});
        else target.replaceChildren();
      }
    },
    { root: P.leaf, rootMargin: '100% 0px' },
  );
  P.stop.push(() => near.disconnect());
  for (let n = 1; n <= doc.numPages; n++) {
    const box = h('div', {
      class: 'ns-page',
      role: 'img',
      'aria-label': `Page ${n} of ${doc.numPages}`,
      'data-page': n,
      style: { aspectRatio: `${one.width} / ${one.height}` },
    });
    el.append(box);
    near.observe(box);
  }
  return el;
}
