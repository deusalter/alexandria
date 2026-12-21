// textures.js — CPU-side helpers shared by the studies: blue noise, a tiny typesetter for canvas masks,
// seeded randomness, and the public-domain passages the specimens are set in.

/** mulberry32 — small seeded PRNG (Tommy Ettinger's public-domain mixer). */
export function rng(seed = 1) {
  let a = (seed * 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const blueCache = new Map();
/**
 * Tiling blue-noise threshold map by greedy void-and-cluster (after Ulichney, "The void-and-cluster method
 * for dither array generation", 1993): each successive rank goes into the emptiest spot of a toroidal
 * Gaussian energy field. Returns Float32Array(n*n) of ranks in [0,1). 64×64 takes ≈30 ms; cached.
 * This is the real thing, not a hash approximation; it is the generator tested in research dossier 01 §3.3.
 */
export function blueNoise(n = 64, sigma = 1.9, seed = 1) {
  const key = `${n}:${sigma}:${seed}`;
  if (blueCache.has(key)) return blueCache.get(key);
  const N = n * n, rank = new Float32Array(N).fill(-1), energy = new Float32Array(N);
  const rnd = rng(seed);
  for (let i = 0; i < N; i++) energy[i] = rnd() * 1e-6;
  const R = Math.ceil(sigma * 4), kern = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) kern.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))]);
  let next = Math.floor(rnd() * N);
  for (let r = 0; r < N; r++) {
    rank[next] = r / N;
    const px = next % n, py = (next / n) | 0;
    for (const [dx, dy, k] of kern) energy[((py + dy + n) % n) * n + ((px + dx + n) % n)] += k;
    let best = Infinity;
    for (let i = 0; i < N; i++) if (rank[i] < 0 && energy[i] < best) { best = energy[i]; next = i; }
  }
  blueCache.set(key, rank);
  return rank;
}

// Public-domain passages (Project Gutenberg editions), used wherever a specimen needs real words.
export const PASSAGES = {
  whiteness: 'Is it that by its indefiniteness it shadows forth the heartless voids and immensities of the universe, and thus stabs us from behind with the thought of annihilation, when beholding the white depths of the milky way? Or is it, that as in essence whiteness is not so much a colour as the visible absence of colour, and at the same time the concrete of all colours; is it for these reasons that there is such a dumb blankness, full of meaning, in a wide landscape of snows — a colourless, all-colour of atheism from which we shrink?',
  urn: 'What Song the Syrens sang, or what name Achilles assumed when he hid himself among women, though puzling Questions, are not beyond all conjecture. What time the persons of these Ossuaries entred the famous Nations of the dead, and slept with Princes and Counsellours, might admit a wide solution. But who were the proprietaries of these bones, or what bodies these ashes made up, were a question above Antiquarism.',
  oblivion: 'But the iniquity of oblivion blindely scattereth her poppy, and deals with the memory of men without distinction to merit of perpetuity.',
  antiquities: 'Time which antiquates Antiquities, and hath an art to make dust of all things, hath yet spared these minor Monuments.',
  memory: 'And I come to the fields and spacious palaces of my memory, where are the treasures of innumerable images, brought into it from things of all sorts perceived by the senses. There is stored up, whatsoever besides we think, either by enlarging or diminishing, or any other way varying those things which the sense hath come to; and whatever else hath been committed and laid up, which forgetfulness hath not yet swallowed up and buried.',
  phaedrus: 'For this discovery of yours will create forgetfulness in the learners’ souls, because they will not use their memories; they will trust to the external written characters and not remember of themselves. The specific which you have discovered is an aid not to memory, but to reminiscence, and you give your disciples not truth, but only the semblance of truth.',
  circles: 'The eye is the first circle; the horizon which it forms is the second; and throughout nature this primary figure is repeated without end. It is the highest emblem in the cipher of the world.',
  inferno: 'Midway upon the journey of our life I found myself within a forest dark, for the straightforward pathway had been lost.',
};
export const SOURCES = {
  whiteness: 'Herman Melville, Moby-Dick, ch. 42', urn: 'Sir Thomas Browne, Hydriotaphia, ch. 5', oblivion: 'Browne, Hydriotaphia, ch. 5',
  antiquities: 'Browne, Hydriotaphia, ch. 5', memory: 'Augustine, Confessions X (tr. Pusey)', phaedrus: 'Plato, Phaedrus 275a (tr. Jowett)',
  circles: 'R. W. Emerson, Circles', inferno: 'Dante, Inferno I (tr. Longfellow)',
};

/**
 * Minimal greedy typesetter for 2D-canvas masks. Coordinates are CSS px (the runtime has already scaled the context).
 *   typeset(ctx, text, { x, y, width, size, leading, family, weight, style, color, align, maxLines, tracking })
 * `y` is the top of the first line box. Returns { lines, height, bottom, widest }.
 */
export function typeset(ctx, text, o) {
  const size = o.size, leading = o.leading ?? size * 1.5;
  ctx.font = `${o.style || 'normal'} ${o.weight || 400} ${size}px ${o.family || 'serif'}`;
  ctx.fillStyle = o.color || '#fff';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = (o.tracking || 0) + 'px';
  if ('fontKerning' in ctx) ctx.fontKerning = 'normal';
  const space = ctx.measureText(' ').width;
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = [], curW = 0;
  for (const w of words) {
    const ww = ctx.measureText(w).width;
    if (cur.length && curW + space + ww > o.width) { lines.push({ words: cur, w: curW }); cur = []; curW = 0; }
    curW += (cur.length ? space : 0) + ww; cur.push({ t: w, w: ww });
  }
  if (cur.length) lines.push({ words: cur, w: curW, last: true });
  const n = Math.min(lines.length, o.maxLines || 1e9);
  let widest = 0;
  for (let i = 0; i < n; i++) {
    const L = lines[i], by = o.y + i * leading + size * 0.82 + (leading - size) * 0.5;
    widest = Math.max(widest, L.w);
    let x = o.x, gap = space;
    if (o.align === 'center') x = o.x + (o.width - L.w) / 2;
    else if (o.align === 'right') x = o.x + o.width - L.w;
    else if (o.align === 'justify' && !L.last && L.words.length > 1 && i < n - 1) gap = space + (o.width - L.w) / (L.words.length - 1);
    for (const w of L.words) { if (!o.dry) ctx.fillText(w.t, x, by); x += w.w + gap; }
  }
  return { lines: n, height: n * leading, bottom: o.y + n * leading, widest };
}

/** Largest font size (within [min,max]) at which `text` sets in at most `maxLines` lines of `width`. */
export function fitSize(ctx, text, o, min, max) {
  let lo = min, hi = max;
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    const r = typeset(ctx, text, { ...o, size: mid, leading: mid * (o.lead || 1.25), dry: true, maxLines: undefined });
    if (r.lines <= o.maxLines && r.widest <= o.width) lo = mid; else hi = mid;
  }
  return lo;
}

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
