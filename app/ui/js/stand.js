/* A shelf of standing books, for a theme that draws them with elements and style sheets. shelf-plan.js decides
   where each stands and which face you; this measures the titles, puts the books there, follows the chosen one
   and draws a row when it comes near. The theme says how a book is bound.

     stand(el, ctx, { spine, cover, dress, air, apart, bend, row, lit })
     grid(el, ctx, { least, most, tall, grow, good, across, down, head, middle, title, spine, draw, row, lit })   books in equal cells, as large as the room allows
       spine, cover   the faces titles are set in: { font: 'italic 400 "IM Fell"', caps, track (em) }
       dress(book, w, b, look)  colours one: book is its element, b its place { w, h, face, px }, look { u, night, small, measure(text, px) along a spine }
       air, apart     the room above the books and between two groups, in units
       bend           a shelf that is an arc: its radius in widths of the page; look.arc(below) is that arc as a path
       row(at, look)  adds to a row what stands behind its books or under them; look also has floor, top, wide and runs [{ x, end }], one for a group
       lit(books, look)  after books were drawn or another was chosen: [{ el, w, b }] of those on the page
       title(w, h)    the room a title has in a cell, in units: { wide, high, sizes, leading, lines }; look.size(book) is then its size, the same for nearly all of a page, and look.name(book) its words
       draw(w, b, look)  what is in a cell b.w by b.h
   A page says in ctx: close, cells may be a little smaller, to be seen all at once; above, the room in units it needs over each for words of its own.
   Books are .st-book, .face when they face you; .st-title, .st-author and .st-spine hold their words. */
import { coverOf } from './archive.js';
import { onWhileThere } from './bus.js';
import { h, picture } from './dom.js';
import { scale, textZoom } from './scale.js';
import { runs } from './script.js';
import { boundMetrics, boundWidth, breakableParts, keepShortHyphens, layGrid, linesOf, longest, plan, restOnRows, safeTitleWords, seenAt, spineTitle, standAgain, standAt, verticalWalker } from './shelf-plan.js';

const pen = document.createElement('canvas').getContext('2d');
const units = () => scale * textZoom();
const rulerOffCache = new Map();
const rulerWordCache = new Map();
const groupPartsCache = new Map();
const groupWideCache = new Map();
const loadedFonts = new Set();
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener('loadingdone', () => {
    rulerOffCache.clear();
    rulerWordCache.clear();
    groupPartsCache.clear();
    groupWideCache.clear();
  });
}
/** Measures words in a face. A canvas knows neither `even` nor a face's optical sizes, so a line of the page at three sizes says how far it is off;
    where letters are set to whole pixels, the smallest are the widest. */
export function ruler({ font, caps = false, track = 0 }, el) {
  const cut = font.search(/"/), at = font.slice(0, cut) + '100px ' + font.slice(cut);
  const offKey = font + '|' + (caps ? 1 : 0);
  let known = rulerWordCache.get(offKey);
  if (!known) rulerWordCache.set(offKey, known = new Map());
  let off = null;
  const wide = text => { pen.font = at; return pen.measureText(caps ? text.toUpperCase() : text).width / 100; };
  return (text, px) => {
    if (!off) {
      off = rulerOffCache.get(offKey) || null;
      if (!off) {
        const say = 'The Anatomy of Melancholy, and other handsome books', base = wide(say), sizes = [12, 17, 57];
        const spans = sizes.map(size => h('span', { style: { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', font: font.slice(0, cut) + size + 'px ' + font.slice(cut), fontSizeAdjust: '.47', textTransform: caps ? 'uppercase' : 'none', letterSpacing: '0' } }, say));
        el.append(...spans);
        const ratios = spans.map((line, i) => line.getBoundingClientRect().width / sizes[i] / base * 1.02 || 1);
        for (const line of spans) line.remove();
        off = [ratios[0] * 1.01, ratios[1], ratios[2]];
        rulerOffCache.set(offKey, off);
      }
    }
    let w = known.get(text);
    if (w == null) {
      if (known.size > 20000) known.clear();
      known.set(text, w = wide(text));
    }
    const k = px < 17 ? off[1] + (off[0] - off[1]) * Math.min(1, (17 - px) / 5) : off[1] + (off[2] - off[1]) * Math.min(1, (px - 17) / 40);
    return (w * k + text.length * track) * px;
  };
}
const titleOf = w => w.short || w.title || 'Untitled';
/** A book you do not have, of which nothing is known but what it is called. The theme draws its place, and not the book. */
export const unknown = w => !!w.offered && !w.pages;
/** One you may add, as it would look were it yours: that is drawn, and is faint until it is chosen. */
export const asYours = w => (w.offered && !unknown(w) ? { ...w, offered: false } : w);
export const hasPicture = w => !!w.cover && !w.coverLost && w.binding !== 'cloth' && !w.offered;

/** Length in pages (best available estimate from the work's metadata), used to scale a bound book's page-block thickness. */
export function pagesOf(w) {
  if (w.pages > 0) return w.pages;
  if (w.spineMm > 0) return Math.round(w.spineMm * 16);
  if (w.words > 0) return Math.max(36, Math.round(w.words / 260));
  if (w.id?.startsWith('ms-')) return Math.max(48, (w.chapters?.length || 1) * 20);
  return 220;
}
/** Aspect ratio (width / height) of a work's cover picture when known, else 0. */
export function coverAspect(w) {
  const cw = Number(w?.cover?.width), ch = Number(w?.cover?.height);
  return cw > 0 && ch > 0 ? Math.max(.46, Math.min(1.12, cw / ch)) : 0;
}

const COVER_RGB_STORE = 'alexandria.cover-edge.v1';
const COVER_RGB_MAX = 400;
const coverRgbCache = new Map();
let coverRgbSaveTimer = 0;
try {
  const saved = JSON.parse(localStorage.getItem(COVER_RGB_STORE) || 'null');
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved)) {
      if (Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n))) {
        coverRgbCache.set(k, v);
      }
    }
  }
} catch {}
function persistCoverRgb() {
  coverRgbSaveTimer = 0;
  try {
    const entries = [...coverRgbCache.entries()].slice(-COVER_RGB_MAX);
    localStorage.setItem(COVER_RGB_STORE, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}
function rememberCoverRgb(key, rgb) {
  if (!key || !rgb) return;
  if (coverRgbCache.has(key)) coverRgbCache.delete(key);
  coverRgbCache.set(key, rgb);
  while (coverRgbCache.size > COVER_RGB_MAX) coverRgbCache.delete(coverRgbCache.keys().next().value);
  if (!coverRgbSaveTimer) {
    coverRgbSaveTimer = setTimeout(persistCoverRgb, scrollQuietAt > performance.now() ? 650 : 220);
  }
}
if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => {
    if (coverRgbSaveTimer) { clearTimeout(coverRgbSaveTimer); persistCoverRgb(); }
  });
}
let sampleCanvas = null, sampleCtx = null, scrollQuietAt = 0;
const sampleQueue = [];
let sampleScheduled = false;
export function noteShelfScroll() { scrollQuietAt = performance.now() + 650; }
const scheduleIdle = typeof globalThis.requestIdleCallback === 'function'
  ? (fn) => globalThis.requestIdleCallback(fn, { timeout: 600 })
  : (fn) => setTimeout(fn, 80);

function drainCoverSamples() {
  sampleScheduled = false;
  while (sampleQueue.length && !sampleQueue[0].root?.isConnected) sampleQueue.shift();
  if (!sampleQueue.length) return;
  const wait = scrollQuietAt - performance.now();
  if (wait > 0) {
    sampleScheduled = true;
    setTimeout(() => scheduleIdle(drainCoverSamples), wait + 40);
    return;
  }
  const job = sampleQueue.shift();
  if (job?.root?.isConnected) {
    const sampled = sampleCoverEdge(job.img, job.src);
    if (sampled && job.root.isConnected) {
      const curNight = document.documentElement.dataset.light === 'night';
      const curTheme = document.documentElement.dataset.theme || '';
      job.root.style.setProperty('--bk-book-spine', boundClothCss(sampled, { night: curNight, theme: curTheme }));
      job.root.dataset.colorSource = 'picture';
    }
  }
  if (sampleQueue.length) { sampleScheduled = true; scheduleIdle(drainCoverSamples); }
}

function queueCoverSample(img, src, root) {
  sampleQueue.push({ img, src, root });
  if (!sampleScheduled) { sampleScheduled = true; scheduleIdle(drainCoverSamples); }
}

function parseHexRgb(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return null;
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = l > .5 ? d / (2 - max - min) : d / (max + min);
  const h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  return [h, s, l];
}
function hslToRgb(h, s, l) {
  if (!s) return [l, l, l];
  const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hue = t => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return x < 1 / 6 ? p + (q - p) * 6 * x : x < .5 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
  };
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
}

/** Sample the outer ring of a decoded cover picture (inset ~3% to skip stray scanner borders)
    so photographs of old bindings, modern paperbacks, and scans bind in their own true colour. */
function sampleCoverEdge(img, cacheKey) {
  const key = cacheKey || img.currentSrc || img.src;
  if (key && coverRgbCache.has(key)) return coverRgbCache.get(key);
  if (!img.naturalWidth || !img.naturalHeight) return null;
  try {
    const W = 32, H = 48;
    if (!sampleCanvas) {
      sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = W; sampleCanvas.height = H;
      sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!sampleCtx) return null;
    sampleCtx.clearRect(0, 0, W, H);
    sampleCtx.drawImage(img, 0, 0, W, H);
    const data = sampleCtx.getImageData(0, 0, W, H).data;
    const ring = [], nonWhite = [];
    let totalSlots = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        if (y > 1 && y < H - 2 && x > 1 && x < W - 2) continue;
        totalSlots++;
        const i = (y * W + x) * 4;
        if (data[i + 3] < 128) continue;
        const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        const l = .2126 * r + .7152 * g + .0722 * b;
        ring.push([r, g, b]);
        if (l < .92) nonWhite.push([r, g, b]);
      }
    }
    if (!ring.length || ring.length < totalSlots * .35) return null;
    const pool = nonWhite.length >= ring.length * .35 ? nonWhite : ring;
    if (!pool.length) return null;
    const med = ch => { const a = pool.map(p => p[ch]).sort((x, y) => x - y); return a[a.length >> 1]; };
    const rgb = [med(0), med(1), med(2)];
    if (key) rememberCoverRgb(key, rgb);
    return rgb;
  } catch {
    return null;
  }
}

const CLOTH_LIGHT_INK = [250, 247, 240], CLOTH_DARK_INK = [18, 16, 13];
const chanLin = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const rgbLum = rgb => 0.2126 * chanLin(rgb[0]) + 0.7152 * chanLin(rgb[1]) + 0.0722 * chanLin(rgb[2]);
const rgbContrast = (a, b) => { const x = rgbLum(a), y = rgbLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** Single source of truth for whether the person explicitly chose a spine/cloth colour for a book. */
export function isSpineChosen(w) {
  if (!w?.spineColorEdited || !w.spineColor || !parseHexRgb(w.spineColor)) return false;
  if (w.chosenSpineColor && parseHexRgb(w.chosenSpineColor)) {
    return w.chosenSpineColor.toLowerCase() === w.spineColor.toLowerCase();
  }
  return true;
}

/** Picture edge colour when known (from server indexing or cached client edge sampling), or null
    when the book has no picture, or its picture has a see-through / unreadable edge. */
export function pictureEdgeOf(w) {
  if (!hasPicture(w)) return null;
  if (typeof w.coverEdgeColor === 'string' && parseHexRgb(w.coverEdgeColor)) return w.coverEdgeColor.toLowerCase();
  if (w.coverEdgeColor === null) return null;
  const src = coverOf(w);
  return (src && coverRgbCache.get(src)) || null;
}

/** One shared cloth recipe across all themes: turns a chosen or picture-sampled colour into cloth
    (bg) with WCAG-readable title ink (>= 4.9:1 on every cloth swatch day and night) and trim.
    When chosen is true, the person's hue wins in every theme; otherwise picture edges are brought
    gently into the theme's day/night range. */
export function clothTone(rgbOrHex, { night = false, theme = '', chosen = false } = {}) {
  const src = Array.isArray(rgbOrHex) ? rgbOrHex : parseHexRgb(rgbOrHex) || [.30, .27, .23];
  const raw = typeof rgbOrHex === 'string' && /^#[0-9a-f]{6}$/i.test(rgbOrHex.trim())
    ? rgbOrHex.trim().toLowerCase()
    : `#${src.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
  let out;
  if (chosen) {
    out = night
      ? src.map(v => Math.round(Math.max(0, Math.min(1, v * 0.82)) * 255))
      : src.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255));
  } else {
    let [h, s, l] = rgbToHsl(src[0], src[1], src[2]);
    if (theme === 'zwischenraum') {
      h = 40 / 360;
      s = .04;
      l = night ? (.13 + Math.min(.14, l * .18)) : (l < .45 ? (.16 + (l / .45) * .22) : (.64 + ((l - .45) / .55) * .10));
    } else if (theme === 'engine') {
      s = Math.min(.22, s * .55);
      l = night ? (.13 + Math.min(.15, l * .18)) : (l > .56 ? .52 + Math.min(.18, (l - .50) * .38) : Math.max(.16, l));
    } else {
      if (night) {
        s = s > .26 ? Math.min(.38, .26 + (s - .26) * .22) : s;
        l = .13 + Math.min(.16, l * .22);
      } else {
        s = s > .36 ? Math.min(.48, .36 + (s - .36) * .24) : s;
        l = l > .56 ? .52 + Math.min(.18, (l - .50) * .38) : Math.max(.15, l);
      }
    }
    out = hslToRgb(h, s, l).map(v => Math.round(Math.max(0, Math.min(1, v)) * 255));
  }
  const cL = rgbContrast(out, CLOTH_LIGHT_INK), cD = rgbContrast(out, CLOTH_DARK_INK);
  const goDark = cL >= cD;
  const minContrast = goDark ? 4.9 : 5.15;
  if (Math.max(cL, cD) < minContrast) {
    let [ch, cs, cl] = rgbToHsl(out[0] / 255, out[1] / 255, out[2] / 255);
    for (let i = 0; i < 30 && Math.max(rgbContrast(out, CLOTH_LIGHT_INK), rgbContrast(out, CLOTH_DARK_INK)) < minContrast; i++) {
      cl = goDark ? Math.max(.04, cl - .015) : Math.min(.94, cl + .015);
      out = hslToRgb(ch, cs, cl).map(v => Math.round(Math.max(0, Math.min(1, v)) * 255));
    }
  }
  const bg = `#${out.map(v => v.toString(16).padStart(2, '0')).join('')}`;
  const lightInk = rgbContrast(out, CLOTH_LIGHT_INK) >= rgbContrast(out, CLOTH_DARK_INK);
  return {
    bg,
    ink: lightInk ? '#FAF7F0' : '#12100D',
    trim: lightInk ? '#E2C98A' : '#4E3F2C',
    lightInk,
    raw,
    rgb: out,
  };
}

/** Single source of truth for a book's binding cloth across standing spines, cloth covers, and bound
    pictured covers: (1) person's chosen colour -> (2) picture's edge colour -> (3) null (theme dye). */
export function bookCloth(w, { night = false, theme = '' } = {}) {
  if (isSpineChosen(w)) {
    return { ...clothTone(w.spineColor, { night, theme, chosen: true }), source: 'chosen' };
  }
  const edge = pictureEdgeOf(w);
  if (edge) {
    return { ...clothTone(edge, { night, theme, chosen: false }), source: 'picture' };
  }
  return null;
}

/** Chosen spine colour as cloth + readable title ink, or null when the book uses its picture or theme dye. */
export function chosenSpine(w, night = false, theme = '') {
  return isSpineChosen(w) ? clothTone(w.spineColor, { night, theme, chosen: true }) : null;
}

/** One shared cloth CSS colour string for bound pictured volumes. */
export function boundClothCss(rgb, opts = {}) {
  return clothTone(rgb, opts).bg;
}

/** Wraps a cover picture inside a real bound volume: spine strip with pressed hinge at the left,
    hardcover board frame (precedence: person's chosen spine colour -> colour sampled from the cover
    picture's edge -> theme's own dye, brought into the theme's day/night range), and a stepped page
    block at the right scaled to book length. */
export function boundCover(w, b, u = 1, { onerror, onaspect, dye } = {}) {
  const m = boundMetrics(pagesOf(w), b.h, u);
  const src = coverOf(w);
  const night = document.documentElement.dataset.light === 'night';
  const theme = document.documentElement.dataset.theme || '';
  const cloth = bookCloth(w, { night, theme });
  const canClientSample = !cloth && w.coverEdgeColor === undefined;
  const style = {
    '--bk-spine-w': m.spineW + 'px',
    '--bk-block-w': m.blockW + 'px',
    '--bk-board-y': m.boardY + 'px',
    '--bk-pad-x': m.pad + 'px',
    '--bk-pad-y': m.pad + 'px',
  };
  if (dye) style['--bk-dye'] = dye;
  if (cloth) {
    style['--bk-book-spine'] = cloth.bg;
    if (cloth.source === 'chosen') style['--bk-own-mix'] = '100%';
  }
  let root = null;
  const applySampled = (imgEl) => {
    if (!canClientSample || !root) return;
    if (coverRgbCache.has(src)) {
      const curNight = document.documentElement.dataset.light === 'night';
      const curTheme = document.documentElement.dataset.theme || '';
      root.style.setProperty('--bk-book-spine', boundClothCss(coverRgbCache.get(src), { night: curNight, theme: curTheme }));
      root.dataset.colorSource = 'picture';
      return;
    }
    if (scrollQuietAt <= performance.now()) {
      const sampled = sampleCoverEdge(imgEl, src);
      if (sampled && root) {
        const curNight = document.documentElement.dataset.light === 'night';
        const curTheme = document.documentElement.dataset.theme || '';
        root.style.setProperty('--bk-book-spine', boundClothCss(sampled, { night: curNight, theme: curTheme }));
        root.dataset.colorSource = 'picture';
      }
    } else {
      queueCoverSample(imgEl, src, root);
    }
  };
  const img = picture(src, {
    class: 'st-bound-img',
    draggable: 'false',
    onerror,
    onload() {
      applySampled(img);
      if (img.naturalWidth > 0 && img.naturalHeight > 0 && w.cover && (!w.cover.width || !w.cover.height)) {
        w.cover.width = img.naturalWidth;
        w.cover.height = img.naturalHeight;
        onaspect?.();
      }
    },
  });
  const innerW = b.w - m.spineW - m.blockW;
  const titleText = titleOf(w);
  const rawAuthor = !w.id?.startsWith('ms-') && w.author && !/^unknown$/i.test(String(w.author).trim()) ? w.author : '';
  let band = null;
  if (innerW >= 84 * u) {
    const titlePx = Math.round(Math.max(11.5, Math.min(16, innerW * .068)));
    const authorPx = Math.round(Math.max(10.5, Math.min(12.5, innerW * .052)));
    band = h('div', { class: 'st-bound-band', 'aria-hidden': 'true' },
      h('div', { class: 'st-bound-title', ...runs(titleText, w.lang), style: { fontSize: titlePx + 'px' } }, titleText),
      rawAuthor ? h('div', { class: 'st-bound-author', ...runs(rawAuthor, w.lang), style: { fontSize: authorPx + 'px' } }, rawAuthor) : null);
  }
  root = h('div', {
    class: 'st-bound',
    'data-pages': String(m.pages),
    'data-color-source': cloth ? cloth.source : 'theme',
    style,
  },
    h('i', { class: 'st-bound-spine', 'aria-hidden': 'true' }),
    h('div', { class: 'st-bound-board' }, img),
    h('i', { class: 'st-bound-pages', 'aria-hidden': 'true' }),
    band);
  if (canClientSample && img.complete && img.naturalWidth > 0) applySampled(img);
  return root;
}

/** Measures where a standing spine's lettering reaches (in px from the top of the book) so themes
    with bands, rules, or stitches draw ONLY in the free vertical space below it, or draw none when
    no room is free. */
export function spineFreeBand(book, b, { u = 1, measure } = {}, { padY = 0, bottomReserve = 10 * u, gap = 10 * u } = {}) {
  const spine = book.querySelector('.st-spine');
  const span = spine?.querySelector(':scope > span');
  const text = span?.textContent?.trim() || '';
  if (!spine || !span || !text || !b.h) {
    return { textTop: 0, textBot: b.h || 0, freeTop: b.h || 0, freeBot: b.h || 0, freeH: 0, bands: () => [] };
  }
  const px = parseFloat(spine.style.fontSize) || b.px || 14 * u;
  const insetTop = b.label ? b.h * .205 : Math.max(11 * u, b.h * .046);
  const insetBot = b.label ? b.h * .275 : Math.max(11 * u, b.h * .046);
  const avail = Math.max(12, b.h - insetTop - insetBot);
  let reach = 0;
  const explicitH = parseFloat(span.style.height);
  if (explicitH > 0) {
    reach = explicitH;
  } else if (spine.style.whiteSpace === 'nowrap' || b.lines === 1) {
    const raw = measure ? measure(text, px) : text.length * px * .56;
    reach = Math.min(avail, raw * 1.09 + 4 + 2 * padY);
  } else {
    const words = text.split(/\s+/).filter(Boolean);
    const space = measure ? measure(' ', px) : px * .26;
    let cur = 0, maxLine = 0;
    for (const wd of words) {
      const w = measure ? measure(wd, px) : wd.length * px * .56;
      if (w > avail) { maxLine = avail; cur = 0; continue; }
      if (cur && cur + space + w > avail * .95) { maxLine = Math.max(maxLine, cur); cur = w; }
      else cur = cur ? cur + space + w : w;
    }
    maxLine = Math.max(maxLine, cur);
    reach = Math.min(avail, maxLine * 1.14 + 6 + 2 * padY);
  }
  const textTop = b.label ? insetTop + Math.max(0, (avail - reach) / 2) : insetTop;
  const textBot = Math.min(b.h - insetBot, textTop + reach);
  const freeTop = textBot + gap;
  const freeBot = b.h - bottomReserve;
  const freeH = Math.max(0, freeBot - freeTop);
  const bands = (maxCount = 3, minStep = 16 * u) => {
    if (freeH < minStep) return [];
    const count = Math.min(maxCount, Math.max(1, Math.floor(freeH / minStep)));
    if (count === 1) return [Math.round((freeTop + freeBot) / 2)];
    const step = freeH / (count + 1);
    return Array.from({ length: count }, (_, i) => Math.round(freeTop + step * (i + 1)));
  };
  return { textTop, textBot, freeTop, freeBot, freeH, bands };
}

/** Sizes for a title in a cell this many units wide: near one another, so that a page of them is even. */
export const sizesFor = (width, low = 13) => { const top = Math.round(Math.max(15, Math.min(24, width / 8.5))); return Array.from({ length: Math.max(1, top - low + 1) }, (_, i) => top - i); };
/** The largest of the sizes at which every word of a title fits a width and it takes three lines at most; a very long one is smaller. */
export function fitTitle(title, room, height, u, measure, sizes = [40, 34, 28, 24, 21, 18, 16, 14], leading = 1.12, most = 3, breakLong = false) {
  const words = breakableParts(title); room *= .97; // letters are cut a little differently at every size
  for (const px of sizes) {
    let x = 0, lines = 1;
    for (const w of words) { const m = measure(w.text, px * u), gap = w.gap ? .26 * px * u : 0; if (x && x + gap + m > room) { lines++; x = m; } else x += m + (x ? gap : 0); }
    if ((lines <= most || px < 21) && lines * px * leading * u <= height && words.every(w => measure(w.text, px * u) <= room)) return px * u;
  }
  if (breakLong) {
    for (const px of sizes) {
      let x = 0, lines = 1;
      for (const w of words) {
        const m = measure(w.text, px * u), gap = w.gap ? .26 * px * u : 0;
        if (m > room) {
          if (x) { lines++; x = 0; }
          const extra = Math.max(1, Math.ceil(m / room));
          lines += extra - 1;
          x = m - (extra - 1) * room;
        } else if (x && x + gap + m > room) { lines++; x = m; }
        else x += m + (x ? gap : 0);
      }
      if ((lines <= most || px < 21) && lines * px * leading * u <= height) return px * u;
    }
  }
  return sizes.at(-1) * u;
}
/** A title too long for its room even when small: up to its colon if that is enough, or as many words as fit and three dots. */
export function shorten(title, room, height, px, measure, leading = 1.12) {
  const most = Math.max(1, Math.floor(height / (px * leading) + .05)), fits = text => linesOf(text, px, room * .92, measure) <= most;
  if (fits(title)) return title;
  const head = title.split(/\s*[:;(]\s*/)[0]; if (head.length > 3 && fits(head)) return head;
  const words = title.split(/\s+/);
  if (words.length > 1) {
    while (words.length > 1 && !fits(words.join(' ') + '…')) words.pop();
    return words.join(' ').replace(/[\s,;:.–—-]+$/, '') + '…';
  }
  const parts = breakableParts(title);
  if (parts.length > 1) {
    const out = parts.map(p => p.text);
    while (out.length > 1 && !fits(out.join('') + '…')) out.pop();
    return out.join('').replace(/[\s,;:.–—-]+$/, '') + '…';
  }
  return title;
}

/** The words of a title on a cover, where it is set at this size: at the smallest it takes less than half of the board. */
export const onBoard = (title, room, height, u, px, measure) => (px > 14 * u ? title : shorten(title, room, Math.min(height, (height + 110 * u) * .42), px, measure));

export function grid(el, ctx, { least, most, tall, grow, good, across, down, head, middle, title, ...how }) {
  // One size for a page of titles: the largest that all but the longest can have. Those are set smaller.
  const sizing = (p, look, all) => {
    const b = p.rows[0].books[0], { u } = look, at = title(b.w / u, b.h / u), list = at.sizes || sizesFor(b.w / u), least = list.at(-1) * u;
    const fit = (w, brk) => fitTitle(titleOf(w), at.wide * u, at.high * u, u, look.measure, list, at.leading, at.lines, brk);
    const ownCache = new WeakMap();
    const own = w => { let v = ownCache.get(w); if (v === undefined) ownCache.set(w, v = fit(w, at.breakLong)); return v; };
    let sample = all;
    if (all.length > 240) {
      const step = all.length / 240;
      sample = Array.from({ length: 240 }, (_, i) => all[Math.floor(i * step)]);
    }
    const pool = at.each ? sample.filter(w => titleOf(w).split(/\s+/).every(wd => look.measure(wd, least) <= at.wide * u * .97)) : sample;
    const sizes = (pool.length ? pool : sample).map(own).sort((a, b) => a - b), most = sizes[sizes.length > 12 ? Math.floor(sizes.length * .15) : 0], usual = Math.max(most, sizes[sizes.length >> 1] * .72);
    look.size = at.keepSize ? () => usual : w => Math.min(usual, own(w));
    look.name = at.cssClamp ? titleOf : w => (own(w) > least ? titleOf(w) : shorten(titleOf(w), at.wide * u, at.high * u, least, look.measure, at.leading));
  };
  const low = o => (ctx.close ? { least: least * .84 } : ctx.alone ? { H: Math.min(o.H, 350 * o.u), caseH: Math.min(o.caseH, 350 * o.u), most: Math.min(most, 400), middle: false } : {}); // beside its details
  stand(el, ctx, { ...how, ready: title && sizing, lay: o => layGrid({ ...o, least, most, tall, grow, good, across, down, head, middle, ...low(o) }) });
}

export function stand(el, ctx, { spine = { font: '400 "Alegreya"' }, cover, dress = () => {}, air = 60, apart, bend = 0, lay = plan, ready, draw: inside, row: behind = () => {}, lit = () => {} }) {
  if (ctx.coverOnly) {
    const w = ctx.all?.[0];
    if (!w) return;
    el.classList.add('stand', 'even', 'cover-only');
    el.classList.toggle('cells', !!inside);
    const onSpine = ruler(spine, el), onCover = ruler(cover || spine, el);
    const night = () => document.documentElement.dataset.light === 'night';
    let dead = false, raf = 0;
    const paintCover = () => {
      if (dead || !el.isConnected) return;
      const box = el.closest('.lib-flap-cover');
      if (box) { box.style.width = ''; box.style.height = ''; box.style.aspectRatio = ''; }
      const W = el.clientWidth || 128, H = el.clientHeight || Math.round(W * 1.5);
      const u = units(), cu = inside ? u : u * Math.min(1, W / (180 * u));
      const b = { id: w.id, x: 0, w: W, h: H, px: 0, lines: 1, face: true, flat: false };
      const look = { u: cu, night: night(), small: false, paired: false, width: W, measure: onSpine, sag: 0, size: () => 16 * cu, name: book => titleOf(book) };
      const it = h('div', {
        class: 'st-book face' + (w.id.startsWith('ms-') ? ' yours' : ''),
        style: { width: '100%', height: '100%' },
      });
      let plateNode = null;
      if (inside) {
        const nodes = [inside(w, b, look)].flat().filter(Boolean);
        for (const n of nodes) if (n?.classList?.contains('p-plate')) { n.classList.add('lib-flap-plate'); plateNode = n; }
        it.append(...nodes);
      } else if (hasPicture(w)) {
        const ratio = coverAspect(w);
        if (box && ratio > 0) {
          const bw = boundWidth({ pages: pagesOf(w), aspect: ratio }, H, cu);
          box.style.aspectRatio = `${bw} / ${H}`;
          b.h = Math.round(W * H / Math.max(1, bw));
        }
        it.classList.add('st-has-pic');
        it.append(boundCover(w, b, cu, { onerror: () => { w.coverLost = true; paintCover(); }, onaspect: () => paintCover() }));
      } else {
        const room = Math.max(36, W - 26 * u), high = Math.max(44, H - 54 * u);
        const px = fitTitle(titleOf(w), room, high, u, onCover, [20, 18, 16, 14, 12.5, 11, 10, 9]);
        const rawAuthor = !w.id.startsWith('ms-') && w.author && !/^unknown$/i.test(String(w.author).trim()) ? w.author : '';
        const shownTitle = safeTitleWords(onBoard(titleOf(w), room, high, u, px, onCover), room * 1.03, px, onCover);
        it.append(h('span', { class: 'st-title', ...runs(titleOf(w), w.lang), style: { fontSize: px + 'px' } },
          keepShortHyphens(shownTitle, room, px, onCover)));
        if (rawAuthor) it.append(h('span', { class: 'st-author', ...runs(rawAuthor, w.lang) }, rawAuthor));
      }
      dress(it, w, b, look);
      if (!inside) ctx.bind?.(it, w, b);
      el.replaceChildren(it);
      if (box && plateNode && plateNode.style.width && plateNode.style.height) {
        box.style.width = plateNode.style.width;
        box.style.height = plateNode.style.height;
        box.style.aspectRatio = 'auto';
      }
      lit([{ el: it, w, b }], look, w.id);
    };
    raf = requestAnimationFrame(() => { raf = 0; paintCover(); });
    const hostRef = new WeakRef(el);
    const lightWatch = new MutationObserver(() => {
      const host = hostRef.deref();
      if (dead || !host || !host.isConnected) { lightWatch.disconnect(); return; }
      paintCover();
    });
    lightWatch.observe(document.documentElement, { attributeFilter: ['data-light'] });
    el._leave = () => {
      dead = true;
      cancelAnimationFrame(raf);
      lightWatch.disconnect();
    };
    return;
  }
  el.classList.add('stand', 'even'); el.classList.toggle('cells', !!inside);
  const stage = h('div', { class: 'st-stage' });
  const pan = h('div', { class: 'shelf-pan' }, stage);
  const pinName = h('span', { class: 'shelf-pin-name' });
  const pin = h('div', { class: 'shelf-pin', 'aria-hidden': 'true', hidden: true }, pinName);
  if (bend) el.append(h('i', { class: 'st-frame', 'aria-hidden': 'true' }));
  el.append(pin, pan);
  const onSpine = ruler(spine, el), onCover = ruler(cover || spine, el), inSmall = ruler({ font: '400 ' + getComputedStyle(document.documentElement).getPropertyValue('--f-label').trim() }, el);
  const name = h('span', { class: 'st-group', 'aria-hidden': 'true', style: { visibility: 'hidden', top: '0' } });
  let groupFont = '';
  const groupKey = t => groupFont + '|' + units() + '|' + t;
  /** What the browser keeps together of a group's name: set in no room at all, each part has a line of its own. */
  function partsOf(t) {
    const k = groupKey(t);
    if (groupPartsCache.has(k)) return groupPartsCache.get(k);
    const r = runs(t);
    if (r.lang) name.lang = r.lang; else name.removeAttribute('lang');
    if (r.dir) name.dir = r.dir; else name.removeAttribute('dir');
    el.append(name); name.textContent = t;
    const segments = [...new Intl.Segmenter().segment(t)];
    let parts;
    if (segments.length <= 1) {
      const w = name.getBoundingClientRect().width;
      parts = segments.length && segments[0].segment.trim() ? [[[0, w]]] : [];
    } else {
      const range = document.createRange(), box = (a, b) => { range.setStart(name.firstChild, a); range.setEnd(name.firstChild, b); return range.getBoundingClientRect(); }, half = 10 * units(); let x = 0;
      parts = [];
      const letters = segments.map(({ segment, index }) => { const end = index + segment.length, from = x; x += box(index, end).width; return { index, end, at: [from, x], blank: !segment.trim() }; }).filter(g => !g.blank); // one after the other as they are read, whichever way they run
      name.classList.add('apart'); let top = -Infinity;
      for (const g of letters) { const y = box(g.index, g.end).top; if (y > top + half) { parts.push([]); top = y; } parts.at(-1).push(g.at); }
      name.classList.remove('apart');
    }
    name.remove();
    if (groupPartsCache.size > 2000) groupPartsCache.clear();
    groupPartsCache.set(k, parts); return parts;
  }
  function nameWide(t) {
    const k = groupKey(t);
    if (groupWideCache.has(k)) return groupWideCache.get(k);
    if (groupPartsCache.has(k)) { const w = Math.ceil(groupPartsCache.get(k).at(-1)?.at(-1)[1] || 0); groupWideCache.set(k, w); return w; }
    const r = runs(t);
    if (r.lang) name.lang = r.lang; else name.removeAttribute('lang');
    if (r.dir) name.dir = r.dir; else name.removeAttribute('dir');
    el.append(name); name.textContent = t;
    const w = Math.ceil(name.getBoundingClientRect().width);
    name.remove();
    if (groupWideCache.size > 2000) groupWideCache.clear();
    groupWideCache.set(k, w); return w;
  }
  let now = { ...ctx }, p = null, look = null, size = '', lastU = 0, rows = [], rowByEl = new WeakMap(), rowByBook = new Map(), watch = null, shown = new Map(); // id → { el, w, b, key }
  const walk = verticalWalker(() => p);
  const night = () => document.documentElement.dataset.light === 'night';
  const roomNow = () => {
    const base = now.room ? now.room() : { row: el.clientHeight, case: el.clientHeight };
    if (now.flapLock?.width > 0 && now.flapLock.height > 0) {
      return { row: now.flapLock.rowHeight || base.row, case: now.flapLock.height };
    }
    return base;
  };
  const width = () => { const css = getComputedStyle(el); return el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight); };
  const lockedWidth = () => {
    const w = width();
    return now.flapLock?.width > w + 1 ? now.flapLock.width : w;
  };
  let stood = 0; // where you left it. In a larger window the browser pulls it up before it is laid out again
  const syncPin = () => {
    if (!p || p.mode !== 'case' || !p.scrolls || !now.groups || now.groups.length < 2 || !p.rows.length) {
      pin.hidden = true;
      return;
    }
    const over = p.over || 0;
    const topIdx = Math.max(0, Math.min(p.rows.length - 1, Math.floor((el.scrollTop - over + p.rowH * 0.15) / p.rowH)));
    const r = p.rows[topIdx];
    if (!r?.group) { pin.hidden = true; return; }
    const gRow = r.groupRow ?? topIdx;
    const headOutY = p.nameY != null
      ? over + gRow * p.rowH + Math.min(p.growth || 24, 24 * look.u)
      : over + gRow * p.rowH + (p.rowH - p.base) + 14 * look.u;
    if (el.scrollTop < headOutY) { pin.hidden = true; return; }
    if (pinName.textContent !== r.group) {
      const rr = runs(r.group);
      if (rr.lang) pinName.lang = rr.lang; else pinName.removeAttribute('lang');
      if (rr.dir) pinName.dir = rr.dir; else pinName.removeAttribute('dir');
      pinName.textContent = r.group;
    }
    const pinTop = (bend ? look.sag : 0) + 4 * look.u;
    pinName.style.top = pinTop + 'px';
    let cap = '';
    if (p.nameY != null) {
      const nextHead = r.names.find(n => n.x > 4);
      if (nextHead) {
        const pinY = el.scrollTop + pinTop;
        const headTop = over + topIdx * p.rowH + p.nameY + (nextHead.y || 0);
        const headBot = over + topIdx * p.rowH + (p.growth || 24 * look.u);
        if (pinY < headBot && pinY + 26 * look.u > headTop) cap = Math.max(72, nextHead.x - 14 * look.u) + 'px';
      }
    }
    pinName.style.maxWidth = cap;
    pin.hidden = false;
  };
  el.addEventListener('scroll', () => { noteShelfScroll(); if (sizeNow() === size) stood = el.scrollTop; syncPin(); }, { passive: true });
  const sizeNow = () => [lockedWidth(), width(), roomNow().row, roomNow().case, units(), night()].join();

  // On a bent shelf x is measured along the arc.
  const bent = x => { const W = look.width, r = bend * W, a = (x - W / 2) / r; return { x: W / 2 + r * Math.sin(a), y: r * (1 - Math.cos(a)), deg: a * 180 / Math.PI }; };
  const place = (b, floor) => { if (!bend) return `translate(${b.x}px, ${floor - b.h - (b.rise || 0)}px)`; const q = bent(b.x + b.w / 2); return `translate(${q.x - b.w / 2}px, ${floor - b.h - (b.rise || 0) + q.y}px) rotate(${q.deg}deg)`; };
  const arcOf = floor => (below, from = 0, to = look.width) => { const a = bent(from), b = bent(to), r = bend * look.width - below, at = q => `${(q.x - below * Math.sin(-q.deg * Math.PI / 180) * -1).toFixed(1)} ${(floor + q.y + below * Math.cos(q.deg * Math.PI / 180)).toFixed(1)}`; return `M${at(a)}A${r} ${r} 0 0 1 ${at(b)}`; };

  // A bent shelf that scrolls is seen through a window with the same bend, so that no other row looks in above or below.
  const pane = () => {
    const x0 = parseFloat(getComputedStyle(el).paddingLeft), x1 = x0 * 1.5 + look.width, px = n => n.toFixed(1) + 'px';
    const arc = [[0, look.sag], ...Array.from({ length: 25 }, (_, i) => bent(look.width * i / 24)).map(q => [x0 + q.x, q.y]), [x1, look.sag]];
    el.style.setProperty('--pane', `polygon(${[...arc.map(([x, y]) => `${px(x)} ${px(y)}`), `${px(x1)} 0`, '100% 0', '100% 100%', ...[...arc].reverse().map(([x, y]) => `${px(x)} calc(100% - ${px(look.sag - y)})`)].join()})`);
    // The band the frame is drawn in and what the bend shows, without what lies between them. The frame lies above the books there.
    const f = 3 * look.u, o = px(f - 2), O = `calc(100% - ${o})`, edge = `calc(100% - ${px(f)})`, foot = y => `calc(100% - ${px(Math.max(f, look.sag - y))})`, up = arc.map(([x, y]) => `${px(Math.max(f, x))} ${px(Math.max(f, y))}`), low = arc.map(([x, y]) => `${px(Math.max(f, x))} ${foot(y)}`);
    el.style.setProperty('--pane-framed', `polygon(evenodd, ${[`${o} ${o}`, `${O} ${o}`, `${O} ${O}`, `${o} ${O}`, `${o} ${o}`, `${px(f)} ${px(f)}`, ...up, `${px(x1)} ${px(f)}`, `${px(f)} ${px(f)}`, `${o} ${o}`, `${o} ${O}`, `${px(f)} ${edge}`, ...low, `${px(x1)} ${edge}`, `${px(f)} ${edge}`, `${o} ${O}`, `${o} ${o}`].join()})`);
  };

  function layout() {
    const u = units(), visW = width(), W = lockedWidth(), room = roomNow(), sag = bend ? bend * W * (1 - Math.cos(.5 / bend)) : 0;
    lastU = u;
    const books = now.all.map(w => {
      const pic = !inside && hasPicture(w);
      let leastVal = inside || pic ? 0 : -1;
      return {
        id: w.id, title: spineTitle(titleOf(w)),
        mm: w.heightMm || (w.id.startsWith('ms-') ? 240 : 0),
        thick: w.spineMm || (w.id.startsWith('ms-') ? 30 : 0),
        pic, pages: pic ? pagesOf(w) : 0, aspect: pic ? coverAspect(w) : 0,
        reading: /reading/i.test(w.status || ''), marks: w.annotationCount, times: w.timesRead, came: w.lastOpened || w.acquired,
        get least() {
          if (leastVal < 0) leastVal = 48 * u + Math.max(longest(titleOf(w), word => onCover(word, 16 * u)), longest(w.author || '', word => Math.max(onCover(word, 15 * u), inSmall(word, 15 * u))));
          return leastVal;
        },
      };
    });
    const widthLocked = Boolean(now.flapLock?.width > 0);
    const at = wide => lay({ books, groups: now.groups || [{ name: '', ids: books.map(b => b.id) }], W: wide, H: room.row - sag, caseH: room.case - sag, u, room: now.roomOrder, journal: !!now.bind, preview: now.preview, chosen: now.selected, still: now.still, air, apart, measure: onSpine, nameWide, partsOf, preferRow: now.flapLock?.mode === 'row', preferCols: widthLocked ? 0 : (now.flapLock?.cols || 0), preferRowH: (!inside || !widthLocked) ? (now.flapLock?.rowH || 0) : 0, preferCellW: widthLocked ? 0 : (now.flapLock?.cellW || 0), preferCellH: widthLocked ? 0 : (now.flapLock?.cellH || 0) });
    const paired = inside && now.preview && W >= 880 * u && room.row >= 350 * u;
    let across = paired ? W * .49 : W; p = at(across);
    if (paired && p.scrolls) { across = W; p = at(W); }
    else if (paired) p.paired = true;
    if (now.index) { const wide = now.index(!!p.scrolls); if (wide) p = at(across = W - wide); }
    if (bend && !p.paired && p.rows.length === 1) { const r = p.rows[0], by = Math.max(0, Math.min((across - r.end) / 2, across - p.width)); for (const x of [...r.books, ...r.names, ...r.runs]) { x.x += by; if (x.end) x.end += by; } r.end += by; } // in the middle of its arc
    look = { u, night: night(), small: p.mode === 'case', paired: p.paired, width: across, measure: onSpine, sag, bent };
    if (ready && books.length) ready(p, look, now.all);
    el.classList.toggle('lib-paired', !!p.paired);
    const panning = W > visW + 1 && Math.max(p.width, ...(p.rows || []).map(r => r.end || 0)) > visW + 1;
    el.dataset.pan = String(panning);
    stage.style.width = panning ? Math.ceil(Math.max(p.width, ...(p.rows || []).map(r => r.end || 0))) + 'px' : '';
    if (!panning && pan.scrollLeft) pan.scrollLeft = 0;
    size = sizeNow(); el.dataset.mode = p.mode; el.dataset.scrolls = !!p.scrolls; el.style.setProperty('--floor', p.base + 'px'); for (const k of ['--pane', '--pane-framed']) el.style.removeProperty(k); if (bend && p.scrolls && !panning) pane();
  }
  let workList = null, workById = new Map();
  const workOf = id => {
    if (workList !== now.all) {
      workList = now.all;
      workById = new Map(workList.map(w => [w.id, w]));
    }
    return workById.get(id);
  };
  const keyOf = (w, b) => [b.w.toFixed(1), b.h.toFixed(1), b.face, look.night, w.spineColor, w.spineColorEdited ? 1 : 0, w.chosenSpineColor || '', w.coverEdgeColor ?? '', w.offered, titleOf(w), w.author, w.binding, hasPicture(w) && coverOf(w), w.progress, w.status, w.annotationCount].join('|');
  function book(w, b) {
    const { u } = look, it = h('div', { class: 'st-book' + (b.face ? ' face' : '') + (w.offered ? ' offered' : '') + (unknown(w) ? ' unknown' : '') + (w.id.startsWith('ms-') ? ' yours' : ''), id: 'book-' + w.id, role: 'option', 'aria-label': [w.title, w.author].filter(Boolean).join(', '), 'data-cursor': w.id === (now.selected || now.cursor) ? 'true' : null,
      style: { width: b.w + 'px', height: b.h + 'px' },
      onclick: e => (now.press ? now.press(w.id, e) : now.select(w.id)),
      ondblclick: () => { if (!now.press) now.open(w.id); },
      oncontextmenu: e => now.menu?.(w.id, e) });
    if (inside) it.append(...[inside(w, b, look)].flat());
    else if (b.flat) it.append(h('span', { class: 'lib-flat', ...runs(titleOf(w), w.lang) }, titleOf(w)));
    else if (b.face && hasPicture(w)) {
      it.classList.add('st-has-pic');
      it.append(boundCover(w, b, u, { onerror: () => lost(w), onaspect: () => { if (el.isConnected) draw(false, true); } }));
    }
    else if (b.face) {
      const room = b.w - 52 * u, high = b.h - 110 * u, px = fitTitle(titleOf(w), room, high, u, onCover);
      const shownTitle = safeTitleWords(onBoard(titleOf(w), room, high, u, px, onCover), room * 1.04, px, onCover);
      it.append(h('span', { class: 'st-title', ...runs(titleOf(w), w.lang), style: { fontSize: px + 'px' } }, keepShortHyphens(shownTitle, room, px, onCover)), h('span', { class: 'st-author', ...runs(w.author || '', w.lang) }, w.author || ''));
    }
    else {
      const avail = b.label ? b.h * .44 : b.h - Math.max(26 * u, b.h * .092);
      const text = safeTitleWords(spineTitle(titleOf(w)), avail, b.px, onSpine);
      it.append(h('span', { class: 'st-spine', style: { fontSize: b.px + 'px', whiteSpace: b.lines === 1 ? 'nowrap' : '' } }, h('span', {}, text)));
    }
    dress(it, w, b, look);
    if (!inside) now.bind?.(it, w, b);
    return it;
  }
  const names = (r, under) => {
    if (!now.groups || now.groups.length < 2) return [];
    return r.names.map(n => { const q = bend ? bent(n.x) : { x: n.x, y: 0, deg: 0 }; return h('span', { class: 'st-group' + (n.cut ? ' cut' : ''), ...runs(n.name), title: n.cut ? n.name : null, style: { left: q.x + 'px', top: (p.nameY ?? under) + (n.y || 0) + q.y + 'px', width: n.w ? n.w + 'px' : '', whiteSpace: n.w ? 'normal' : '', transform: q.deg ? `rotate(${q.deg}deg)` : '' } }, n.name); });
  };
  const mark = () => { const cur = now.selected || now.cursor; for (const [id, s] of shown) { const on = id === now.selected; s.el.setAttribute('aria-selected', String(on)); if (id === cur) s.el.dataset.cursor = 'true'; else s.el.removeAttribute('data-cursor'); s.el.classList.toggle('dim', !on && !!now.matches && !now.matches.has(id)); } lit([...shown.values()], look, now.selected, cur); };

  // One row: a book keeps its element, so that it can move when another turns to face you.
  function drawRow() {
    const floor = p.rowH - p.base, keep = new Map(), r = p.rows[0];
    stage.style.height = p.rowH + look.sag + 'px';
    stage.querySelectorAll('.st-group, .st-behind').forEach(n => n.remove());
    const back = h('div', { class: 'st-behind', style: { width: look.width + 'px', height: p.rowH + 'px' } }); stage.prepend(back); behind(back, { ...look, arc: arcOf(floor), floor, top: floor - Math.max(...r.books.map(b => b.h)), wide: r.end, runs: r.runs });
    stage.append(...names(r, floor + 9 * look.u));
    for (const b of r.books) {
      const w = workOf(b.id), key = keyOf(w, b); let s = shown.get(b.id);
      if (!s || s.key !== key) { const it = book(w, b); if (s) { it.classList.add('turned'); it.style.transform = s.el.style.transform; s.el.replaceWith(it); it.getBoundingClientRect(); } else stage.append(it); s = { el: it, key }; }
      s.w = w; s.b = b; s.el.style.transform = place(b, floor) + (p.paired && b.face && w.id === now.selected ? " rotate(-2deg)" : ""); keep.set(b.id, s);
    }
    for (const [id, s] of shown) if (!keep.has(id)) s.el.remove();
    shown = keep; mark();
  }
  // A case: the books of a row are drawn when it comes near.
  function fill(row) {
    const floor = p.rowH - p.base, back = h('div', { class: 'st-behind', style: { width: look.width + 'px', height: p.rowH + 'px' } });
    behind(back, { ...look, arc: arcOf(floor), floor, top: floor - Math.max(...row.plan.books.map(b => b.h)), wide: row.plan.end, runs: row.plan.runs, last: row.i === rows.length - 1 });
    row.el.replaceChildren(back, ...row.plan.books.map(b => { const w = workOf(b.id), it = book(w, b); it.style.transform = place(b, floor) + (b.lean && !bend ? ' skewX(2.5deg)' : ''); shown.set(b.id, { el: it, w, b }); return it; }), ...names(row.plan, floor + 7 * look.u));
    row.done = true;
  }
  function drawCase(was, s, bring) {
    if (watch) watch.disconnect();
    stage.style.height = ''; shown.clear();
    rowByEl = new WeakMap(); rowByBook = new Map();
    rows = p.rows.map((r, i) => {
      const row = { i, plan: r, done: false, el: h('div', { class: 'st-row', style: { height: p.rowH + 'px' } }) };
      rowByEl.set(row.el, row);
      for (const b of r.books) rowByBook.set(b.id, row);
      return row;
    });
    stage.replaceChildren(h('div', { style: { height: (p.over || 0) + 'px' } }), ...rows.map(r => r.el), h('div', { style: { height: look.sag + 'px' } }));
    const anchorId = now.selected || now.cursor;
    const sameAnchorRow = !anchorId || was?.rows?.findIndex(r => r.books.some(b => b.id === anchorId)) === rowByBook.get(anchorId)?.i;
    const sameGrid = was
      && p.rows.length === was.rows.length
      && Math.abs(p.rowH - was.rowH) < 1
      && sameAnchorRow
      && p.rows[0]?.books?.length === was.rows[0]?.books?.length
      && p.rows[0]?.books?.[0]?.id === was.rows[0]?.books?.[0]?.id;
    let top = sameGrid ? s : standAgain(p, was, s);
    if (p.scrolls && typeof now.restoreScrollTop === 'number') {
      top = now.restoreScrollTop;
    } else if (p.scrolls && !sameGrid && typeof now.anchorY === 'number') {
      const anchorId = now.selected || now.cursor;
      const r = rowByBook.get(anchorId);
      if (r) {
        const floor = p.rowH - p.base;
        const bk = r.plan.books.find(x => x.id === anchorId);
        const bookY = bk ? floor - bk.h - (bk.rise || 0) : 0;
        const bookInStage = (p.over || 0) + r.i * p.rowH + bookY;
        const shownRows = Math.max(1, p.shown || 1);
        const minRow = Math.max(0, r.i - shownRows + 1);
        const maxRow = Math.min(r.i, Math.max(0, p.rows.length - shownRows));
        const wantRow = Math.round((bookInStage - now.anchorY - (p.over || 0)) / p.rowH);
        const targetRow = Math.max(minRow, Math.min(maxRow, wantRow));
        top = targetRow > 0 ? (p.over || 0) + targetRow * p.rowH : 0;
      }
    } else if (bring && p.scrolls) {
      const r = rowByBook.get(now.selected || now.cursor);
      if (r) { const to = standAt(p, r.i, top, now.first); if (to != null) top = to; }
    }
    const viewH = roomNow().case || el.clientHeight;
    const totalH = (p.over || 0) + p.rows.length * p.rowH + (look.sag || 0);
    top = Math.max(0, Math.min(top, Math.max(0, totalH - viewH)));
    el.scrollTop = top; holdStill();
    watch = new IntersectionObserver(seen => { if (el.scrollTop > 0) noteShelfScroll(); let some = false; for (const s of seen) { const r = rowByEl.get(s.target); if (s.isIntersecting && r && !r.done) { fill(r); some = true; } } if (some) mark(); }, { root: el, rootMargin: '240px 0px' });
    rows.forEach(r => watch.observe(r.el)); fillNear(top, viewH);
    syncPin();
    return top;
  }
  const fillNear = (from = el.scrollTop, H = el.clientHeight) => {
    const over = p.over || 0;
    const lo = Math.max(0, Math.floor((from - 100 - over) / p.rowH));
    const hi = Math.min(rows.length - 1, Math.ceil((from + H + 100) / p.rowH));
    for (let i = lo; i <= hi; i++) if (!rows[i].done) fill(rows[i]);
    mark();
  };
  const holdStill = restOnRows(el, () => p);
  function panToBook(id, smooth = false) {
    if (!p || !id) return;
    if (el.dataset.pan !== 'true' || pan.scrollWidth <= pan.clientWidth + 1) {
      if (pan.scrollLeft) pan.scrollLeft = 0;
      return;
    }
    let b = null;
    for (const r of p.rows || []) {
      b = r.books.find(x => x.id === id);
      if (b) break;
    }
    if (!b) return;
    const padL = parseFloat(getComputedStyle(pan).paddingLeft) || 0;
    const bLeft = padL + b.x;
    const bRight = bLeft + b.w;
    const sL = pan.scrollLeft;
    const cW = pan.clientWidth;
    const maxL = Math.max(0, pan.scrollWidth - cW);
    const gap = Math.min(20 * look.u, cW * 0.08);
    if (bLeft >= sL + 2 && bRight <= sL + cW - 2) return;
    let target = sL;
    if (bRight > sL + cW - 2) {
      target = Math.min(maxL, Math.ceil(bRight + gap - cW));
      if (b.w + 8 <= cW && bLeft < target + 4) target = Math.max(0, Math.floor(bLeft - 4));
    } else if (bLeft < sL + 2) {
      target = Math.max(0, Math.floor(bLeft - gap));
    }
    if (Math.abs(target - sL) <= 1) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    pan.scrollTo({ left: target, behavior: smooth && !calm ? 'smooth' : 'auto' });
  }
  function bringIn(id, smooth, first) { // a long way is a jump: nobody can read what flies past
    panToBook(id, smooth);
    if (!p.scrolls) return;
    const r = rowByBook.get(id); if (!r) return;
    const s = el.scrollTop, H = el.clientHeight, calm = matchMedia('(prefers-reduced-motion: reduce)').matches, to = standAt(p, r.i, s, first);
    if (to == null || Math.abs(to - s) <= 1) return;
    const glide = smooth && !calm && Math.abs(to - s) < H * 1.5;
    stood = Math.min(to, el.scrollHeight - el.clientHeight); el.scrollTo({ top: to, behavior: glide ? 'smooth' : 'auto' }); holdStill(); if (!glide) fillNear(stood, H); // no empty shelf for a moment after a jump
  }
  function draw(first, resized, keepView = false) { // in a window of another size you go on seeing what you saw, and the chosen book too if you saw it
    const focusId = now.selected || now.cursor;
    const was = p, mode = p && p.mode, s = resized ? stood : el.scrollTop, bring = keepView ? false : (was ? !resized || seenAt(was, focusId, s) : focusId !== now.unseen);
    layout();
    if (p.mode === 'case') stood = drawCase(was, s, bring);
    else { if (watch) { watch.disconnect(); watch = null; rows = []; rowByEl = new WeakMap(); rowByBook = new Map(); } if (mode === 'case' || first) { stage.replaceChildren(); shown.clear(); } drawRow(); stood = el.scrollTop; pin.hidden = true; }
    now.restoreScrollTop = null;
    if (typeof now.restorePanLeft === 'number') {
      const saved = now.restorePanLeft;
      now.restorePanLeft = null;
      if (el.dataset.pan === 'true' && pan.scrollWidth > pan.clientWidth + 1) {
        pan.scrollLeft = Math.max(0, Math.min(saved, pan.scrollWidth - pan.clientWidth));
      }
    } else if (!keepView) {
      panToBook(focusId, false);
    }
    const strip = p.roomy ? 'row' : p.mode; if (strip !== el._strip && now.onMode) now.onMode(el._strip = strip);
  }
  // A cover whose file has gone: the book is drawn again without one.
  function lost(w) {
    w.coverLost = true; const r = p.mode === 'case' && rowByBook.get(w.id);
    if (r) { fill(r); mark(); } else if (el.isConnected) draw(false, false, true);
  }
  el._update = c => {
    const keepView = Boolean(c.keepView);
    const same = c.all === now.all && c.groups === now.groups && c.preview === now.preview; now = c;
    const focusId = c.selected || c.cursor;
    walk.sync(focusId);
    if (!p) return;
    if (p.mode === 'case' && same && !c.alone && sizeNow() === size) {
      const r = rowByBook.get(focusId); if (r && !r.done) fill(r);
      mark();
      if (!keepView) bringIn(focusId, true, c.first);
    } else if (p.mode !== 'case' && same && !c.alone && sizeNow() === size) {
      drawRow();
      if (!keepView) panToBook(focusId, true);
    } else draw(false, false, keepView); // alone: the book beside its details, which change
  };
  let dead = false, measure = null, wait = 0, frame = 0, railAt = -Infinity, offRail = null;
  el._leave = () => {
    dead = true;
    clearTimeout(wait);
    cancelAnimationFrame(frame);
    if (offRail) { offRail(); offRail = null; }
    if (watch) { watch.disconnect(); watch = null; }
    if (measure) { measure.disconnect(); measure = null; }
    rows = [];
    rowByEl = new WeakMap();
    rowByBook.clear();
    shown.clear();
  };
  el._beside = (id, by) => walk.step(id, by);
  el._rows = () => (p && p.mode === 'case' ? { p, rowH: p.rowH, over: p.over || 0 } : null);
  el._rowH = () => p?.rowH || 0;

  const faces = [spine, cover || spine].map(f => f.font.replace(/^(.*?)(")/, '$117px $2')); faces.push('17px ' + getComputedStyle(el).getPropertyValue('--f-label')); // the letters or years beside it are set in that
  el.append(name); { const css = getComputedStyle(name); groupFont = `${document.documentElement.dataset.theme || ''}|${css.fontStyle}|${css.fontSize}|${css.fontFamily}`; pinName.style.fontFamily = css.fontFamily; pinName.style.fontStyle = css.fontStyle; faces.push(css.fontStyle + ' 17px ' + css.fontFamily); } name.remove();
  const missing = faces.filter(f => !loadedFonts.has(f));
  const readyFonts = missing.length && document.fonts
    ? Promise.all(missing.map(f => document.fonts.load(f))).then(() => { for (const f of missing) loadedFonts.add(f); }).catch(() => {})
    : Promise.resolve();
  readyFonts.then(() => {
    if (dead || !el.isConnected) return;
    if (width() > 0) draw(true); // not shown by now: it is drawn when there is room for it again
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('live')));
    const redraw = () => { wait = 0; frame = 0; if (!ctx.flapLock && now.flapLock) now.flapLock = null; if (!dead && el.isConnected && width() > 0 && sizeNow() !== size) draw(!p, true); };
    const redrawSoon = () => { clearTimeout(wait); wait = 0; cancelAnimationFrame(frame); frame = requestAnimationFrame(redraw); };
    offRail = onWhileThere(el, 'rail:layout', () => { railAt = performance.now(); if (!dead) redrawSoon(); });
    measure = new ResizeObserver(() => {
      if (dead || !el.isConnected) { measure?.disconnect(); measure = null; return; }
      clearTimeout(wait); cancelAnimationFrame(frame);
      if (units() !== lastU || performance.now() - railAt < 400) frame = requestAnimationFrame(redraw);
      else wait = setTimeout(redraw, 90);
    });
    measure.observe(el);
  });
}
