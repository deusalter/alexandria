/* Progressive Proof — theme manifest and slots. Ported from design/directions/01-dither,
   with a paginated press-galley library and night-aware Pixelfield registration. */
import * as kit from '../../js/theme-kit.js';
import { runs } from '../../js/script.js';

const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map(v => (v + .5) / 64);
export const bayer = (x, y) => B8[(y & 7) * 8 + (x & 7)];
const tok = (name, fb) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
const ink = () => tok('--p-you', '#2B3BD9');
const hex = v => [1, 3, 5].map(i => parseInt(v.slice(i, i + 2), 16));

// Bounded LRU cache of printed shelf plates (ImageData). Pixel-for-pixel identical to a fresh pull,
// keyed by source (book id or cover URL), pixel dimensions, light mode and ink tokens; cleared after leaving Library.
const MAX_PLATES = 240;
const PLATE_EVICT_MS = 60_000;
const plateCache = new Map();
const coverStatsCache = new Map();
let evictTimer = 0;

function getPlate(key) {
  const hit = plateCache.get(key);
  if (!hit) return null;
  plateCache.delete(key);
  plateCache.set(key, hit);
  return hit;
}

function setPlate(key, imageData) {
  if (plateCache.has(key)) plateCache.delete(key);
  plateCache.set(key, imageData);
  while (plateCache.size > MAX_PLATES) plateCache.delete(plateCache.keys().next().value);
}

export function clearPlateCache() {
  clearTimeout(evictTimer);
  evictTimer = 0;
  plateCache.clear();
  coverStatsCache.clear();
}

export function plateCacheSize() { return plateCache.size; }

kit.onRoute(r => {
  clearTimeout(evictTimer);
  evictTimer = 0;
  if (r?.surface && r.surface !== 'library' && plateCache.size) {
    evictTimer = setTimeout(() => { evictTimer = 0; plateCache.clear(); coverStatsCache.clear(); }, PLATE_EVICT_MS);
  }
});

function paletteOf(night) {
  const cs = getComputedStyle(document.documentElement);
  const paperHex = cs.getPropertyValue('--leaf').trim() || '#E9E9E3';
  const blueHex = cs.getPropertyValue('--p-you').trim() || '#2B3BD9';
  const redHex = cs.getPropertyValue('--s-claude').trim() || '#E03516';
  const paper = hex(paperHex), blue = hex(blueHex), red = hex(redHex);
  const both = night ? red : blue.map((v, i) => Math.round(v * red[i] / 255 * .7 + 14));
  return { paper, blue, red, both, key: `${night ? 1 : 0}|${paperHex}|${blueHex}|${redHex}` };
}

// A book as a press would print it: two screens, blue and vermilion. tone(x, y) says how much of each there is.
// At night the inks are the light, and blue makes room for vermilion: the two together would be pink.
function print(c, tone, night, pal = paletteOf(night), cacheKey = null) {
  const { width: W, height: H } = c;
  if (!W || !H) return;
  const g = c.getContext('2d');
  const key = cacheKey ? `${cacheKey}|${W}x${H}|${pal.key}` : null;
  if (key) {
    const cached = getPlate(key);
    if (cached) { g.putImageData(cached, 0, 0); return; }
  }
  const out = g.createImageData(W, H), { paper, blue, red, both } = pal;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [dark, warm] = tone(x, y), a = (night ? dark * Math.max(0, 1 - warm * 1.4) : dark) > bayer(x, y), b = warm > bayer(x + 3, y + 5), v = a && b ? both : a ? blue : b ? red : paper, i = (y * W + x) * 4;
    out.data[i] = v[0]; out.data[i + 1] = v[1]; out.data[i + 2] = v[2]; out.data[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  if (key) setPlate(key, out);
}
/** Compute luminance bounds once per cover image at a canonical size so inks never shift when covers resize. */
function coverStatsOf(img, coverKey) {
  const key = coverKey || img.currentSrc || img.src || '';
  if (key && coverStatsCache.has(key)) return coverStatsCache.get(key);
  const sw = 96, sh = 144;
  const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
  const sg = sc.getContext('2d', { willReadFrequently: true });
  const k = Math.max(sw / img.naturalWidth, sh / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
  sg.imageSmoothingQuality = 'high'; sg.drawImage(img, (sw - w) / 2, (sh - h) / 2, w, h);
  const d = sg.getImageData(0, 0, sw, sh).data, l = new Float32Array(sw * sh);
  for (let i = 0; i < l.length; i++) l[i] = (d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11) / 255;
  const by = [...l].sort((a, b) => a - b);
  const lo = by[Math.floor(by.length * .03)], hi = Math.max(lo + .15, by[Math.floor(by.length * .97)]);
  const stats = { lo, hi };
  if (key) {
    coverStatsCache.set(key, stats);
    while (coverStatsCache.size > MAX_PLATES) coverStatsCache.delete(coverStatsCache.keys().next().value);
  }
  return stats;
}

/** The tones of a cover, its own black and white taken as the ends of the scale: blue for the dark (at night for the light) and vermilion for the warm. */
export function tonesOf(img, W, H, night, coverKey = '') {
  const { lo, hi } = coverStatsOf(img, coverKey);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }), k = Math.max(W / img.naturalWidth, H / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
  g.imageSmoothingQuality = 'high'; g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  const d = g.getImageData(0, 0, W, H).data, l = new Float32Array(W * H);
  for (let i = 0; i < l.length; i++) l[i] = (d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11) / 255;
  return (x, y) => { const i = y * W + x, v = Math.max(0, Math.min(1, (l[i] - lo) / (hi - lo))); const warm = Math.max(0, (d[i * 4] - (d[i * 4 + 1] + d[i * 4 + 2]) / 2) / 255 * 1.5); return night ? [v, warm * (.4 + .6 * v)] : [1 - v, warm]; };
}

/** Paint a book or manuscript's drawn Proof plate into any canvas (used by the Library details flap too). */
export function paintCoverPlate(canvas, w, night = document.documentElement.dataset.light === 'night') {
  if (!canvas || !w) return;
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 128;
  const cssH = canvas.clientHeight || Math.round(cssW * 1.5);
  const dotPx = Math.max(2, Math.round(2 * dpr));
  const q = Math.round(dpr * 4), gcd = (a, z) => (z ? gcd(z, a % z) : a), step = Math.abs(dpr - q / 4) < .01 ? q / gcd(q, dotPx * 4) : 1;
  const fit = px => Math.max(step, Math.round(px / step) * step);
  canvas.width = fit(cssW * dpr / dotPx);
  canvas.height = fit(cssH * dpr / dotPx);
  const seedId = w.offered ? w.id + ' pull' : w.id;
  print(canvas, sheet(seedId, canvas.width, canvas.height), night, paletteOf(night), `sheet:${seedId}`);
}
/** A book without a picture gets a sheet of its own by its name: a coast, hills, rings on water, rain or a rising sun. */
export function sheet(id, W, H) {
  let n = [...id].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261) ^ 0x5bd1e995; const r = () => ((n = Math.imul(n ^ n >>> 15, 2246822507) >>> 0) / 4294967296); r(); r();
  const kind = Math.floor(r() * 5), x0 = W * (.2 + r() * .6), y0 = H * (.2 + r() * .55), R = W * (.13 + r() * .16), k = 5 + Math.floor(r() * 5), p = r() * 6, lean = (r() - .5) * .9, flip = r() < .5;
  if (kind === 1) {
    const row = Math.floor(k * .8), ridges = new Float64Array(W * row);
    for (let x = 0; x < W; x++) {
      const xw = x / W;
      for (let i = 0; i < row; i++) ridges[x * row + i] = H * (.34 + .66 * i / row) + Math.sin(xw * (3 + i) + p + i * 2.1) * H * .07 + Math.sin(xw * 11 + i) * H * .015;
    }
    return (x, y) => {
      let at = 0; const base = x * row;
      for (let i = 0; i < row; i++) if (y > ridges[base + i]) at++;
      return [at ? .1 + .8 * at / row : .04, !at && Math.hypot(x - x0, y - H * .2) < R ? 1 : at === 1 ? .35 : 0];
    };
  }
  if (kind === 2) return (x, y) => { const d = Math.hypot(x - x0, (y - y0) * 1.15); return [d < R * .9 ? 0 : .34 + .36 * Math.sin(d / W * k * 5 + p) + .12 * y / H, d < R * .9 ? 1 : 0]; };
  if (kind === 3) {
    const wave = new Float64Array(W);
    for (let x = 0; x < W; x++) wave[x] = y0 + Math.sin(x / W * 5 + p) * H * .05;
    return (x, y) => { const s = x + y * lean, band = Math.abs(y - wave[x]) < H * .09; return [(Math.floor(s / W * k * 2.2) % 2 ? .82 : .12) * (band ? .25 : 1), band ? .85 : 0]; };
  }
  if (kind === 4) return (x, y) => { const hy = H * (flip ? .74 : .62), a = Math.atan2(hy - y, x - x0), d = Math.hypot(x - x0, y - hy); return y > hy ? [.72 + .2 * Math.sin(y * .7), Math.abs(x - x0) < R * .8 && y % 5 < 2 ? .8 : 0] : [d < R ? 0 : Math.floor((a / Math.PI + 1) * k * 2) % 2 ? .5 : .08, d < R ? 1 : 0]; };
  return coast(id, W, H);
}
/** A coast by a book's name. */
function coast(id, W, H) {
  let n = [...id].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261); const r = () => ((n = Math.imul(n ^ n >>> 15, 2246822507) >>> 0) / 4294967296);
  const sea = H * (.38 + r() * .3), sx = W * (.2 + r() * .6), sy = sea * (.35 + r() * .5), sr = W * (.1 + r() * .2), f = .05 + r() * .09, p = r() * 6, side = r() < .5, reach = .35 + r() * .5, big = H * (.08 + r() * .22);
  const landTop = new Float64Array(W);
  for (let x = 0; x < W; x++) {
    const q = (side ? x : W - x) / W;
    landTop[x] = q < reach ? sea - big * Math.max(0, 1 - q / reach) * (.8 + .2 * Math.sin(q * 23 + p)) : Infinity;
  }
  return (x, y) => {
    const sun = Math.hypot(x - sx, y - sy) < sr;
    if (y > landTop[x] && y < sea + 1) return [.86, 0];
    if (y < sea) return [.06 + .3 * (1 - y / sea), sun ? .95 : .1 * y / sea];
    const t = (y - sea) / (H - sea); return [.26 + .5 * t + .26 * Math.sin(x * f + p + Math.sin(y * .31) * 2) * Math.sin(y * (.9 - .5 * t)), Math.abs(x - sx) < sr * (.35 + t) && Math.sin(y * 1.7) > .1 ? .6 : 0];
  };
}

function titleMetrics() {
  const s = Math.min(kit.scale || 1, 1.3);
  if (innerWidth <= 1160) return { size: 50, cell: 2, pad: 3 };
  if (innerWidth <= 1360) return { size: 62, cell: 2, pad: 4 };
  if (innerWidth <= 1680) return { size: 76, cell: 3, pad: 5 };
  return { size: Math.round(78 * s), cell: 3, pad: 6 };
}

// Deterministic screen threshold per voice: Bayer for press/blue, dots/diagonal/checker for the three machines.
function screenThresh(mode, cx, cy) {
  if (mode === 'claude') {
    const dx = (cx % 3) - 1, dy = (cy % 3) - 1;
    return Math.min(0.92, (dx * dx + dy * dy) / 2.6 + 0.08);
  }
  if (mode === 'codex') {
    const d = Math.abs(((cx + cy) % 4) - 1.5) / 1.5;
    return 0.08 + d * 0.82;
  }
  if (mode === 'antigravity') {
    return ((cx ^ cy) & 1) ? 0.22 : 0.72;
  }
  return bayer(cx, cy) * .92 + .04;
}

function ditherTitle(h1) {
  // Your memory is the H separation alone: continuous tone, never dithered by a machine.
  if (h1.closest('.page.memory.you')) return;
  const text = h1.dataset.text || h1.textContent; if (!text) return;
  const ep = h1.querySelector('.ep');
  const agPage = h1.closest('.page.memory.agents');
  const mode = agPage ? (agPage.dataset.agent || 'claude') : 'bayer';
  const { size, cell, pad } = titleMetrics();
  const dpr = window.devicePixelRatio || 1;
  const cellPx = Math.max(1, Math.round(cell * dpr)), cellCss = cellPx / dpr;
  const key = `${size}:${cellPx}:${dpr}:${mode}:${document.documentElement.dataset.light || 'day'}`;
  if (h1.dataset.ditherKey === key && h1.querySelector('canvas')) return;
  h1.dataset.ditherKey = key;
  const fill = agPage
    ? (getComputedStyle(agPage).getPropertyValue('--am-hi').trim() || tok('--s-' + mode, '#FF7A59'))
    : ink();
  document.fonts.load(`400 ${size}px Newsreader`).then(() => {
    if (!h1.isConnected || h1.dataset.ditherKey !== key) return;
    const m = document.createElement('canvas').getContext('2d'); m.font = `400 ${size}px Newsreader`;
    const W = Math.ceil(m.measureText(text).width) + pad * 2, H = Math.ceil(size * 1.05);
    const src = document.createElement('canvas'); src.width = W; src.height = H;
    const s = src.getContext('2d'); s.font = `400 ${size}px Newsreader`; s.fillStyle = '#000'; s.textBaseline = 'alphabetic'; s.fillText(text, pad, size * .86);
    const data = s.getImageData(0, 0, W, H).data;
    const cols = Math.ceil(W / cellCss), rows = Math.ceil(H / cellCss);
    const out = document.createElement('canvas');
    out.width = cols * cellPx; out.height = rows * cellPx;
    out.style.width = +(out.width / dpr).toFixed(4) + 'px'; out.style.height = +(out.height / dpr).toFixed(4) + 'px';
    const o = out.getContext('2d'); o.fillStyle = fill;
    for (let cy = 0; cy < rows; cy++) {
      const y0 = Math.floor(cy * cellCss), y1 = Math.min(H, Math.max(y0 + 1, Math.floor((cy + 1) * cellCss)));
      for (let cx = 0; cx < cols; cx++) {
        const x0 = Math.floor(cx * cellCss), x1 = Math.min(W, Math.max(x0 + 1, Math.floor((cx + 1) * cellCss)));
        let a = 0, n = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { a += data[(yy * W + xx) * 4 + 3]; n++; }
        if (n && a / n / 255 > screenThresh(mode, cx, cy)) o.fillRect(cx * cellPx, cy * cellPx, cellPx, cellPx);
      }
    }
    h1.textContent = ''; const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = text;
    h1.append(sr, out); if (ep) h1.append(ep);
    h1.style.display = 'flex'; h1.style.alignItems = 'flex-end'; h1.style.gap = '14px';
  });
}

const DM_X = 6 / 11; // Departure Mono native grid: 11 device px (1100 UPEM, 100 units/dot, x-height 6/11)
function snapPixel(want, dpr, least = 13, maxUp = .12) {
  const base = Math.max(least, want), k = Math.max(1, Math.round(base * dpr / 11)), cand = (k * 11) / dpr;
  return cand >= least && (cand - base) / base <= maxUp && (base - cand) / base <= .12 ? +cand.toFixed(4) : +base.toFixed(2);
}
function syncPixelType() {
  const root = document.documentElement;
  if (root.dataset.theme !== 'proof') {
    for (const p of ['--pf-t1', '--pf-t2', '--pf-t3', '--pf-t4', '--pf-rt1', '--pf-rt2', '--pf-rt3']) root.style.removeProperty(p);
    return;
  }
  const u = kit.scale || 1, dpr = window.devicePixelRatio || 1, k = .47 / DM_X;
  root.style.setProperty('--pf-t1', snapPixel(13 * u * k, dpr, 13, .005) + 'px');
  root.style.setProperty('--pf-t2', snapPixel(15 * u * k, dpr, 13, .005) + 'px');
  root.style.setProperty('--pf-t3', snapPixel(17 * u * k, dpr, Math.max(15, 17 * u * k), .005) + 'px');
  root.style.setProperty('--pf-t4', snapPixel(21 * u * k, dpr, 13, .12) + 'px');
  root.style.setProperty('--pf-rt1', snapPixel(13 * k, dpr, 13, .005) + 'px');
  root.style.setProperty('--pf-rt2', snapPixel(15 * k, dpr, 13, .005) + 'px');
  root.style.setProperty('--pf-rt3', snapPixel(17 * k, dpr, 13, .005) + 'px');
}
syncPixelType();
new MutationObserver(syncPixelType).observe(document.documentElement, { attributeFilter: ['data-theme'] });

let resizeTimer = null;
addEventListener('resize', () => {
  syncPixelType();
  if (document.documentElement.dataset.theme !== 'proof') return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    document.querySelectorAll('#main .place-title').forEach(ditherTitle);
  }, 120);
});

// The colour bar at a press sheet's edge: each ink, solid and in two tints. A patch is printed as you come to it.
const INKS = ['--ink', '--p-you', '--s-claude', '--s-codex', '--s-antigravity'], TINTS = [100, 62, 30];
function colourBar() {
  const bar = document.createElement('div'); bar.className = 'p-bar'; bar.setAttribute('aria-hidden', 'true');
  for (const ink of INKS) for (const tint of TINTS) {
    const patch = document.createElement('i');
    patch.style.setProperty('--patch', `color-mix(in srgb, var(${ink}) ${tint}%, var(--leaf))`);
    bar.append(patch);
  }
  return bar;
}


kit.registerTheme({
  id: 'proof', name: 'Progressive Proof', short: 'Proof', origin: '01-dither',
  tagline: 'A press sheet in pen blue and three risograph spot drums; each machine prints through its own screen and face.',
  conditions: ['day', 'night'], conditionNames: { day: 'positive', night: 'negative' },
  epithets: { library: 'galley 1', reader: 'sig. 2', studio: 'sig. 3', 'human-memory': 'sig. 4', graph: 'sig. 5' },
  outlines: true,
  printsCovers: true,
  swatch: { ground: '#E9E9E3', leaf: '#E9E9E3', ink: '#22232A', accent: '#2B3BD9', chips: ['#E9E9E3', '#2B3BD9', '#E03516'] },
  graph: 'pixelfield',
  reading: 'The book is printed in carbon. Your hand is pen blue — continuous tone, never dithered, including your memory. Each machine prints in its own risograph spot ink, screen, and typeface: Claude Code in vermilion halftone dots and Redaction serif, Codex in teal diagonal lines and Commit Mono, Antigravity in plum cross-dither and Space Grotesk. Inferred lines are marked as inferred beside each machine’s name. The colour bar at the right edge prints itself as you read.',
  slots: {
    bar: kit.later(() => import('./bar.js').then((m) => m.bar)),
    nothing: kit.later(() => import('./nothing.js').then((m) => m.nothing)),
    month: kit.later(() => import('./month.js').then((m) => m.month)),
    day: kit.later(() => Promise.all([import('./number.js'), document.fonts.load('700 100px "Newsreader"', '0123456789')]).then(([m]) => m.day)),
    opening: kit.later(() => import('./opening.js').then((m) => m.opening)),
    strand: kit.later(() => import('./strand.js').then((m) => m.strand)),
    here: kit.later(() => import('./strand.js').then((m) => m.here)),
    // A press sheet of bound books: every cover pulled in two inks on a real volume with spine, hinge,
    // ruled page-block thickness proportional to pages, halftone shadow on the galley ledge, and its own
    // letterpress title plate (no side label at any library size).
    shelf(el, ctx) {
      const { h } = kit, coverOnly = !!ctx.coverOnly, few = !coverOnly && (ctx.all?.length || 0) >= 1 && ctx.all.length <= 4;
      el.classList.remove('p-few');
      const pagesOf = w => {
        if (w.pages > 0) return w.pages;
        if (w.spineMm > 0) return Math.round(w.spineMm * 16);
        if (w.words > 0) return Math.max(36, Math.round(w.words / 260));
        if (w.id.startsWith('ms-')) return Math.max(48, (w.chapters?.length || 1) * 20);
        return 220;
      };
      const measureLines = (words, px, maxW, measure) => {
        const k = 1.08;
        const space = measure(' ', px) * k;
        let lines = 1, x = 0, allFit = true;
        for (const wd of words) {
          const m = measure(wd, px) * k;
          if (m > maxW) {
            allFit = false;
            if (x) { lines++; x = 0; }
            const span = Math.max(1, Math.ceil(m / Math.max(16, maxW)));
            lines += span - 1;
            x = m - (span - 1) * maxW;
          } else if (x && x + space + m > maxW) {
            lines++;
            x = m;
          } else {
            x += (x ? space : 0) + m;
          }
        }
        return { lines, allFit };
      };
      const pickAuthor = (w, mine, textW, basePx, measure, forceShort = false) => {
        if (mine || !w.author || /^unknown$/i.test(String(w.author).trim())) return { text: '', px: basePx };
        const full = String(w.author).trim();
        if (!forceShort && measure(full, basePx) * 1.04 <= textW) return { text: full, px: basePx };
        if (!forceShort && /\b(?:of|de|da|du|von|van|ibn|al-)\b/i.test(full) && !w.authorSort?.includes(',')) {
          return { text: full, px: Math.max(10.5, basePx - 0.5) };
        }
        const sortPart = w.authorSort ? String(w.authorSort).split(',')[0].trim() : '';
        const parts = full.split(/\s+/);
        const short = sortPart && sortPart.length < full.length ? sortPart : (parts.length > 1 ? parts.at(-1) : full);
        for (let px = basePx; px >= 10.5; px -= 0.5) {
          if (measure(short, px) * 1.04 <= textW) return { text: short, px };
        }
        return { text: short, px: Math.max(10.5, basePx - 1) };
      };
      const shortenAtWord = (words, px, maxW, maxH, measure) => {
        const lineH = px * 1.22;
        const maxLines = Math.max(1, Math.floor((maxH - 6) / lineH));
        const fits = (list) => measureLines(list, px, maxW, measure).lines <= maxLines;
        if (fits(words)) return { text: words.join(' '), cut: false };
        if (words.length > 1) {
          const kept = [...words];
          while (kept.length > 1) {
            kept.pop();
            const tail = kept.at(-1).replace(/[\s,;:.–—-]+$/, '') + '…';
            const trial = [...kept.slice(0, -1), tail];
            if (fits(trial)) return { text: trial.join(' '), cut: true };
          }
        }
        // Single giant token: trim characters cleanly with ellipsis so it fits inside maxLines
        const tok = words[0] || '';
        let lo = 1, hi = Math.max(1, tok.length - 1), best = 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (fits([tok.slice(0, mid).replace(/[\s,;:.–—-]+$/, '') + '…'])) { best = mid; lo = mid + 1; }
          else hi = mid - 1;
        }
        return { text: tok.slice(0, best).replace(/[\s,;:.–—-]+$/, '') + '…', cut: true };
      };
      let pal = null, palTag = '';
      const palette = night => {
        const tag = `${night ? 1 : 0}|${document.documentElement.dataset.light || ''}|${document.documentElement.dataset.theme || ''}`;
        if (pal && palTag === tag) return pal;
        palTag = tag;
        return (pal = paletteOf(night));
      };
      kit.grid(el, ctx, {
        spine: { font: '400 "Newsreader"' },
        least: 136, most: few ? 236 : 198, across: few ? 28 : 16, down: few ? 18 : 10, head: 2, grow: 1,
        tall: w => Math.round(w * 1.32 + 9),
        good: (w, high) => Math.min(w, high / 1.32),
        row(at, { floor, wide, runs: segs, u }) {
          if (coverOnly || !wide) return;
          const foot = Math.round(4 * u);
          const y = Math.round(floor - foot);
          const rail = h('div', { class: 'p-rail', 'aria-hidden': 'true', style: { top: y + 'px', width: Math.ceil(wide) + 'px' } });
          for (const seg of segs || []) {
            rail.append(h('i', { class: 'p-rail-tick', style: { left: Math.round(seg.x) + 'px' } }));
          }
          at.append(rail);
        },
        draw(w, b, { u, night, measure }) {
          const dpr = window.devicePixelRatio || 1;
          const mine = w.id.startsWith('ms-'), slotW = b.w;
          const bulk = Math.max(0, Math.min(1, (Math.sqrt(pagesOf(w)) - Math.sqrt(55)) / (Math.sqrt(850) - Math.sqrt(55))));
          const footPad = coverOnly ? 0 : Math.round(4 * u);
          const maxEdge = coverOnly ? 0 : Math.round(Math.max(8 * u, Math.min(20 * u, slotW * .115)));
          const thick = coverOnly ? 0 : Math.max(Math.round(4 * u), Math.min(maxEdge, Math.round((4 + bulk * 16) * (slotW / (155 * u)) * u)));
          const rise = coverOnly ? 0 : Math.max(3, Math.round(thick * .38));
          const headPad = coverOnly ? 0 : Math.round(Math.max(3 * u, Math.min(8 * u, maxEdge * .35)));
          const mm = w.heightMm || (mine ? 232 : 212);
          const hScale = coverOnly ? 1 : Math.max(.96, Math.min(1, .96 + ((mm - 180) / 65) * .04));
          const maxCoverH = coverOnly ? slotW * 1.5 : Math.max(60, b.h - footPad - headPad);
          const maxCoverW = coverOnly ? slotW : Math.max(40, slotW - maxEdge - Math.round(1 * u));
          const rawH = coverOnly ? slotW * 1.5 : Math.min(maxCoverH, maxCoverW * 1.5) * hScale;
          const rawW = coverOnly ? slotW : Math.min(maxCoverW, rawH / 1.5);
          // Keep the press screen grain stable when the shelf makes room for book details so covers keep their colours.
          const dotPx = rawW >= 56 * u ? Math.max(2, Math.round(2 * dpr)) : Math.max(1, Math.floor(dpr));
          const q = Math.round(dpr * 4), g = (a, z) => (z ? g(z, a % z) : a), step = Math.abs(dpr - q / 4) < .01 ? q / g(q, dotPx * 4) : 1;
          const fit = (px) => Math.max(step, Math.round(px / step) * step);
          const c = h('canvas', { class: 'p-plate', 'data-picture': true, width: fit(rawW * dpr / dotPx), height: fit(rawH * dpr / dotPx) });
          const cssW = +(c.width * dotPx / dpr).toFixed(4), cssH = +(c.height * dotPx / dpr).toFixed(4);
          Object.assign(c.style, { width: cssW + 'px', height: cssH + 'px' });
          const baseP = palette(night);
          const chosen = kit.chosenSpine(w, night);
          const p = chosen ? (() => {
            const c = hex(chosen.raw);
            return { ...baseP, blue: c, both: night ? baseP.red : c.map((v, i) => Math.round(v * baseP.red[i] / 255 * .7 + 14)), key: `${baseP.key}|c:${chosen.raw}` };
          })() : baseP;
          const seedId = w.offered ? w.id + ' pull' : w.id;
          const hasPic = kit.hasPicture(w);
          const coverUrl = hasPic ? kit.coverOf(w) : null;
          const coverKey = coverUrl ? `cover:${coverUrl}` : null;
          const cachedCover = !w.offered && coverKey ? getPlate(`${coverKey}|${c.width}x${c.height}|${p.key}`) : null;
          let own = null;
          const getOwn = () => (own ||= sheet(seedId, c.width, c.height));
          // A book you may add is a first pull, thin and in one ink. The one you choose is printed. Of one nobody knows there is only the plate.
          if (w.offered && !kit.unknown(w)) {
            let was = null;
            c.pull = (full) => {
              if (full !== was) {
                was = full;
                print(c, full ? getOwn() : (x, y) => [getOwn()(x, y)[0] * .42, 0], night, p, `sheet:${seedId}:${full ? 'full' : 'dim'}`);
              }
            };
          } else if (cachedCover) {
            c.getContext('2d').putImageData(cachedCover, 0, 0);
          } else if (!w.offered) {
            print(c, getOwn(), night, p, `sheet:${seedId}`);
          }
          if (hasPic && !cachedCover) {
            let painted = false;
            const paintImg = img => {
              if (painted || !el.isConnected || !img.naturalWidth) return;
              painted = true;
              print(c, tonesOf(img, c.width, c.height, night, coverKey), night, p, coverKey);
            };
            const img = kit.picture(coverUrl, { onload: () => paintImg(img) });
            if (img.complete && img.naturalWidth > 0) paintImg(img);
          }
          const titleText = w.short || w.title || 'Untitled';
          const hingeW = coverOnly ? 0 : (mine ? 10 : 8);
          const bandW = cssW - hingeW - (coverOnly ? 0 : 1);
          let titleCut = false;
          const makeCoverBand = () => {
            if (w.offered && kit.unknown(w)) return null;
            if (bandW < 56) return null;
            const padX = bandW >= 135 ? 10 : 8;
            const textW = Math.max(48, bandW - padX * 2);
            const baseAuthorPx = Math.round(Math.max(11, Math.min(13.5, textW * .095)) * 2) / 2;
            const authorMetrics = (a) => {
              const lines = a.text ? measureLines(a.text.split(/\s+/), a.px, textW, measure).lines : 0;
              return lines ? Math.ceil(lines * a.px * 1.24) + 5 : 0;
            };
            let author = pickAuthor(w, mine, textW, baseAuthorPx, measure, false);
            let authorH = authorMetrics(author);
            const words = String(titleText).trim().split(/\s+/).filter(Boolean);
            const maxPx = Math.round(Math.max(13, Math.min(21, textW * (hasPic ? .115 : .135))));
            const minPx = 12;
            const preferLines = hasPic ? 3 : 4;
            const padY = hasPic ? 15 : 20;
            const preferH = cssH * (hasPic ? .46 : .56) - padY - authorH;
            let maxH = Math.max(24, cssH - (hasPic ? 12 : 8) - padY - authorH);
            let titlePx = minPx, chosen = false, shownTitle = titleText, tallPic = false;
            for (let px = maxPx; px >= minPx; px -= 0.5) {
              const m = measureLines(words, px, textW, measure);
              if (m.allFit && m.lines <= preferLines && m.lines * px * 1.18 <= preferH) { titlePx = px; chosen = true; break; }
            }
            if (!chosen) {
              for (let px = Math.min(maxPx, 14); px >= minPx; px -= 0.5) {
                const m = measureLines(words, px, textW, measure);
                if (m.allFit && m.lines * px * 1.18 <= maxH) { titlePx = px; chosen = true; tallPic = hasPic; break; }
              }
            }
            if (!chosen) {
              // Long title near cover height: prefer compact surname so author stays on one clear line, then let plate grow or shorten cleanly with "…"
              author = pickAuthor(w, mine, textW, baseAuthorPx, measure, true);
              authorH = authorMetrics(author);
              maxH = Math.max(24, cssH - (hasPic ? 12 : 8) - padY - authorH);
              const atMin = measureLines(words, minPx, textW, measure);
              if (atMin.lines * minPx * 1.18 <= maxH) {
                titlePx = minPx;
                tallPic = hasPic;
              } else {
                const clipped = shortenAtWord(words, minPx, textW, maxH, measure);
                titlePx = minPx;
                shownTitle = clipped.text;
                titleCut = clipped.cut;
                tallPic = hasPic;
              }
            }
            const titleRun = runs(shownTitle, w.lang);
            if (!titleRun.lang) titleRun.lang = w.lang || 'en';
            return h('div', {
              class: 'p-cover-band' + (hasPic ? ' is-pic' : ' is-bare') + (tallPic ? ' is-tall' : '') + (coverOnly ? ' is-flap' : '') + (mine ? ' is-ms' : ''),
              style: { '--pf-band-pad': padX + 'px' },
              'aria-hidden': 'true',
            },
              h('span', { class: 'p-cov-title', ...titleRun, style: { fontSize: titlePx + 'px' } }, shownTitle),
              author.text ? h('span', { class: 'p-cov-author', ...runs(author.text, w.lang), style: { fontSize: author.px + 'px' } }, author.text) : null,
            );
          };
          const coverBand = makeCoverBand();
          if (coverOnly) return coverBand ? [c, coverBand] : c;
          const status = String(w.status || '').trim();
          const done = (w.progress || 0) >= 1 || /^(read|finished)$/i.test(status);
          const reading = !w.offered && !done && ((w.progress || 0) > 0 || /reading/i.test(status));
          const vol = h('div', {
            class: 'p-vol' + (mine ? ' is-ms' : '') + (reading ? ' is-reading' : ''),
            style: {
              '--pf-w': cssW + 'px',
              '--pf-h': cssH + 'px',
              '--pf-t': thick + 'px',
              '--pf-rise': rise + 'px',
              '--pf-foot': footPad + 'px',
            },
          },
            h('i', { class: 'p-cast', 'aria-hidden': 'true' }),
            h('i', { class: 'p-head', 'aria-hidden': 'true' }),
            h('i', { class: 'p-pages', 'aria-hidden': 'true' }),
            h('div', { class: 'p-face' },
              c,
              coverBand,
              h('i', { class: 'p-hinge', 'aria-hidden': 'true' }),
            ),
            h('i', { class: 'p-crops', 'aria-hidden': 'true' }),
            reading ? h('i', { class: 'p-ribbon', 'aria-hidden': 'true' }) : null,
          );
          return h('div', {
            class: 'p-book',
            title: titleCut ? titleText : null,
            style: { width: Math.ceil(slotW) + 'px', height: Math.floor(b.h) + 'px', paddingBottom: footPad + 'px' },
          }, vol);
        },
        lit: (books, look, chosen) => { for (const { el: it, w } of books) it.querySelector('.p-plate').pull?.(w.id === chosen); },
      });
    },
    ornament(el, { surface }) {
      [['l', 't', 't'], ['r', 't', 't'], ['l', 'b', 'b'], ['r', 'b', 'b']].forEach(([x, y, pos]) => {
        const m = document.createElement('i'); m.className = 'p-reg ' + pos;
        m.style[x === 'r' ? 'right' : 'left'] = '20px'; // clear of the bar that scrolls
        if (y === 'b') m.style.bottom = '10px'; else m.style.top = 'calc(var(--bar-h) + 10px)';
        el.append(m);
      });
    },
    furniture(el, ctx) {
      const P = ctx.page; if (!P) return;
      const bar = colourBar(); el.append(bar);
      const print = p => { const n = Math.ceil((p || 0) * bar.children.length); [...bar.children].forEach((patch, i) => patch.classList.toggle('on', i < n)); };
      print(P.progress);
      P.onProgress = print;
    },
  },
  decorate(main) {
    syncPixelType();
    if (/^f\//.test(kit.state.route?.arg || '')) import('./range.js').then((m) => m.range(main), () => {});
    main.querySelectorAll('.place-title').forEach(ditherTitle);
    if (main.querySelector('.nts.days')) import('./halftone.js').then((m) => m.halftone(main), () => {});
  },
});
