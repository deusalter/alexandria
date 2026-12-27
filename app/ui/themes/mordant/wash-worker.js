// Paints washes away from the page, hands the pictures over and is done.
import { Wash } from './wash.js';

/** Colour as it lies on the paper of the page, instead of on a white sheet: what is white, or black at night, lets it through. */
function bare(picture, night) {
  const c = new OffscreenCanvas(picture.width, picture.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(picture, 0, 0); picture.close();
  const all = g.getImageData(0, 0, c.width, c.height), d = all.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = night ? Math.max(d[i], d[i + 1], d[i + 2]) : 255 - Math.min(d[i], d[i + 1], d[i + 2]); if (a < 12) { d[i + 3] = 0; continue; }
    for (let k = i; k < i + 3; k++) d[k] = night ? d[k] * 255 / a : 255 - (255 - d[k]) * 255 / a;
    d[i + 3] = a;
  }
  g.putImageData(all, 0, 0); return c.transferToImageBitmap();
}

// A WebGL bitmap can reach the page before the graphics card has finished
// drawing it. Read it here so a pen or a glaze never waits on that card.
async function picture(o) {
  const p = await Wash.picture(o);
  if (!p) return null;
  if (o.bare) return bare(p, o.night);
  const c = new OffscreenCanvas(p.width, p.height);
  c.getContext('2d', { willReadFrequently: true }).drawImage(p, 0, 0);
  p.close();
  return c.transferToImageBitmap();
}
addEventListener('message', ({ data: { n, all, writing } }) => Wash.soon(async () => {
  const pictures = [], start = performance.now();
  try { for (const o of all) pictures.push(await picture(writing ? { ...o, writing } : o)); }
  catch { pictures.push(null); }
  postMessage({ n, pictures, painted: performance.now() - start }, pictures.filter(Boolean));
}));
