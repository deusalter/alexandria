// The cover of a book that has no picture: the night over a hill, with the shutter left open. Every few pages are a star, and the stars
// turn about their pole; they shine as far out as you have read. The more you have marked, the longer it was open. A light binding is the negative.
import { drift } from '../../js/nothing.js';
import { rng } from '../../js/opening.js';

/** What the picture says: how many stars, how many of them shine, and how far they have turned, in degrees. */
export function sky(w) {
  const pages = w.pages || 260, stars = Math.max(36, Math.min(240, Math.round(pages / 2))), far = Math.max(0, Math.min(1, w.progress || 0)); return { stars, shine: Math.round(stars * far), turned: Math.min(150, 46 + 13 * Math.sqrt(w.annotationCount || 0)) };
}
export function trails(c, w, b, { u, dark, ground, clear, low = 1e9 }) {
  const fine = Math.min(2, devicePixelRatio || 1), W = b.w, H = b.h, g = c.getContext('2d'), r = rng(w.id), n = drift(Math.floor(r() * 97)), { stars, shine, turned } = sky(w), px = W * (.26 + .48 * r()), py = H * .66, light = dark ? '255,251,240' : '20,19,17', reach = Math.hypot(Math.max(px, W - px), py) * .92;
  c.width = Math.round(W * fine); c.height = Math.round(H * fine); g.scale(fine, fine); Object.assign(c.dataset, { stars, shine, turned: Math.round(turned) });
  // It is lighter over the hill than above, where the title stands.
  const air = g.createLinearGradient(0, H * .3, 0, H * .9); air.addColorStop(0, `rgba(${light},0)`); air.addColorStop(1, `rgba(${light},${dark ? .2 : .16})`); g.fillStyle = air; g.fillRect(0, 0, W, H);
  // The light of the oldest pages is nearest to the pole. Trails keep clear of the title above and the hill below.
  const trailTop = clear + 6 * u;
  const hill = Math.min(H * .86, low - 6 * u + H * .02);
  c.dataset.artTop = String(Math.round(trailTop));
  c.dataset.artBot = String(Math.round(Math.min(H, low - 2 * u)));
  for (let i = 0; i < stars; i++) {
    const q = Math.sqrt((i + .4 + .5 * r()) / stars), radius = 5 * u + q * (reach - 5 * u), long = turned * Math.PI / 180, from = -Math.PI / 2 + (r() - .5) * Math.PI * 1.5 - long / 2, on = i < shine, wide = (.55 + 1.15 * r() ** 2) * u * (on ? 1.35 : 1), a = (on ? .95 : .42) * (.6 + .4 * r());
    for (let k = 0, steps = Math.max(4, Math.ceil(radius * long / (7 * u))); k < steps; k++) { const a0 = from + long * k / steps, a1 = from + long * (k + 1) / steps, y = py + radius * Math.sin((a0 + a1) / 2); if (y < trailTop || y > H) continue; const words = Math.min(1, Math.max(0, (y - trailTop) / (28 * u))); g.strokeStyle = `rgba(${light},${(a * words).toFixed(3)})`; g.lineWidth = wide; g.beginPath(); g.arc(px, py, radius, a0, a1 + .004); g.stroke(); }
  }
  // The hill, with a few trees on it, is the book's own cloth again, so that who wrote it can be read there.
  const line = (x) => hill - H * .075 * n(x / (W * .42), 3) - H * .02 * n(x / (W * .09), 8), tree = W * (.12 + .76 * r()); g.fillStyle = ground; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W + 2; x += 2 * u) { let y = line(x); for (const [at, high, wide] of [[tree, .075, .02], [tree + W * .05, .05, .016], [tree - W * .13, .04, .014]]) { const d = Math.abs(x - at) / (W * wide); if (d < 1) y -= H * high * (1 - d) * (.82 + .18 * Math.sin(x / u * 1.9)); } g.lineTo(x, y); } g.lineTo(W, H); g.fill();
  g.globalAlpha = dark ? .32 : .2; g.fillStyle = dark ? '#000' : '#fff'; g.fill(); g.globalAlpha = 1;
  // The grain of the film.
  for (let i = 0; i < W * H / (22 * u * u); i++) { g.fillStyle = `rgba(${r() > .5 ? '255,255,255' : '0,0,0'},${.03 + .06 * r()})`; g.fillRect(r() * W, r() * H, 1.2 * u, 1.2 * u); }
}
