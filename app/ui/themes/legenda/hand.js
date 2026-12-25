// A pen and coloured pencils in a hand, for the beasts drawn beside your words.
import { colours, dice, drift } from '../../js/nothing.js';

const sheets = new Map();
/** A piece of paper gone over with two pencils: strokes that lean one way, others across them, and the paper showing. It is
    kept, for so many strokes take longer than all the rest of a beast. */
function waxed(lead, over, u) {
  const fine = Math.min(2, devicePixelRatio || 1), key = [lead, over, u, fine].join(); if (sheets.has(key)) return sheets.get(key);
  if (sheets.size > 24) sheets.clear();
  const W = 190 * u, H = 250 * u, el = document.createElement('canvas'); el.width = Math.round(W * fine); el.height = Math.round(H * fine); el.fine = fine;
  const g = el.getContext('2d', { willReadFrequently: true }), r = dice(key.length + lead.length * 7), n = drift(23), long = Math.hypot(W, H); g.scale(fine, fine); g.lineCap = 'round';
  for (const [colour, lean, gap, alpha] of [[lead, -.85, 2.9, .92], [over, .45, 6.4, .8]]) {
    const dx = Math.cos(lean), dy = Math.sin(lean); g.strokeStyle = colour;
    for (let d = -long / 2; d < long / 2; d += gap * u * (.7 + .6 * r())) { let px = null, py; for (let t = -long / 2; t < long / 2; t += 9 * u) { const x = W / 2 - dy * d + dx * t + (r() - .5) * 1.4 * u, y = H / 2 + dx * d + dy * t + (r() - .5) * 1.4 * u; if (px !== null && Math.max(x, px) > 0 && Math.min(x, px) < W && Math.max(y, py) > 0 && Math.min(y, py) < H) { g.globalAlpha = alpha * (.35 + .65 * n(x / (26 * u), y / (26 * u))); g.lineWidth = (1.4 + 1.7 * n(x / (40 * u), d)) * u; g.beginPath(); g.moveTo(px, py); g.lineTo(x, y); g.stroke(); } px = x; py = y; } }
  }
  sheets.set(key, el); return el;
}

/** What there is to draw with on `to`, a sheet of nothing.js. u: one pixel, scaled. */
export function hand(el, to, u, seed) {
  const c = colours(el), r = dice(seed), n = drift(seed % 67); let turn = 0; to.lineCap = to.lineJoin = 'round';
  const shape = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; };
  return {
    c, r, n, shape,
    /** A line that presses, lifts and never runs quite true. at, from: two pieces with the same at, where one begins as the other ends, are one line. */
    line(pts, wide = 2.2, loose = 1, { at = turn++ * 7.3, from = 0, ink = c('--p-you') } = {}) {
      to.strokeStyle = ink; to.globalAlpha = 1; let px, py;
      pts.forEach(([x, y], i) => { const k = from + i, a = x + (n(k * .11, at) - .5) * loose * 2 * u, b = y + (n(k * .11, at + 3) - .5) * loose * 2 * u; if (i) { to.lineWidth = wide * u * (.55 + .8 * n(k * .09, at + 6)); to.beginPath(); to.moveTo(px, py); to.lineTo(a, b); to.stroke(); } px = a; py = b; });
    },
    curve(p, k = 16) { const out = []; for (let s = 0; s + 3 < p.length; s += 3) for (let i = s ? 1 : 0; i <= k; i++) { const t = i / k, q = 1 - t; out.push([0, 1].map((d) => q * q * q * p[s][d] + 3 * q * q * t * p[s + 1][d] + 3 * q * t * t * p[s + 2][d] + t * t * t * p[s + 3][d])); } return out; },
    ring: (x, y, q, k = 24) => Array.from({ length: k + 1 }, (_, i) => [x + Math.cos(i / k * Math.PI * 2) * q, y + Math.sin(i / k * Math.PI * 2) * q]),
    wipe(pts) { to.save(); to.globalAlpha = 1; to.globalCompositeOperation = 'destination-out'; to.fill(shape(pts)); to.restore(); },
    /** Many short strokes of one pen at once: quicker than so many lines. */
    lines(all, wide = 1.2) { const p = new Path2D(); for (const pts of all) pts.forEach(([x, y], i) => { const a = x + (r() - .5) * .7 * u, b = y + (r() - .5) * .7 * u; if (i) p.lineTo(a, b); else p.moveTo(a, b); }); to.strokeStyle = c('--p-you'); to.globalAlpha = 1; to.lineWidth = wide * u; to.stroke(p); },
    /** Pencil inside an outline, in the two colours of these names. */
    pencil(pts, lead, over) {
      const g = waxed(c(lead), c(over), u), x = Math.min(...pts.map((p) => p[0])), y = Math.min(...pts.map((p) => p[1])), way = to.createPattern(g, 'repeat');
      way.setTransform(new DOMMatrix().translate(x - r() * 14 * u, y - r() * 30 * u).scale(1 / g.fine)); to.globalAlpha = 1; to.fillStyle = way; to.fill(shape(pts));
    },
  };
}

/** Draws what comes near your sight, a few in each frame, and lets go of what is far from it. While the page flies past, more
    than 60 pixels a frame, nothing is drawn. root is what scrolls. draw(el), gone(el) */
export function inSight(root, draw, gone) {
  const near = new Set(), wait = new Set(), far = new Set(); let turn = 0, was = 0;
  const next = () => { if (wait.size || far.size) turn ||= requestAnimationFrame(work); };
  function work() {
    turn = 0; const now = root.scrollTop, flies = Math.abs(now - was) > 60; was = now;
    if (!flies) { const from = performance.now(); for (const el of wait) { wait.delete(el); draw(el); if (performance.now() - from > 4) break; } }
    if (far.size > 24 || (!flies && !wait.size)) { for (const el of far) gone(el); far.clear(); }
    next();
  }
  const seen = new IntersectionObserver((all) => { for (const { target: el, isIntersecting: is } of all) if (is) { near.add(el); far.delete(el); wait.add(el); } else if (near.delete(el)) { wait.delete(el); far.add(el); } next(); }, { root, rootMargin: '70% 0px' });
  return { watch: (el) => seen.observe(el), again(el) { if (near.has(el)) { wait.add(el); next(); } }, leave(el) { seen.unobserve(el); for (const s of [near, wait, far]) s.delete(el); }, stop() { seen.disconnect(); cancelAnimationFrame(turn); turn = 0; for (const s of [near, wait, far]) s.clear(); } };
}
