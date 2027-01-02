// Mordant's shelf: books bound in painted cloth, standing on an inked line, with a plant grown from what you did to each.
// js/shelf-plan.js decides where a book stands; this draws it. grow.js is the pen, wash.js the colour.
import { bookCloth, boundCover, coverAspect, coverOf, h, noteShelfScroll, onBoard, onRailLayout, pagesOf, scale, state, textZoom } from '../../js/theme-kit.js';
import { Grow as G } from './grow.js';
import { Wash } from './wash.js';
import { boundWidth, breakableParts, keepShortHyphens, longest, plan, restOnRows, safeTitleWords, seenAt, spineTitle, standAgain, standAt, verticalWalker } from '../../js/shelf-plan.js';
import { runs } from '../../js/script.js';

const INK = { day: { type: '#1f1b17', earth: '#4a2412' }, night: { type: '#6d5a48', earth: '#cdb48e' } }, PALE = '#f3eddd', DRY = { day: { ...INK.day, [PALE]: INK.day.type }, night: INK.night }; // on a board without its colour yet, pale lettering is dark too
const PIGMENT = { a: [.93, .66, .12], b: [.86, .24, .12], c: [.62, .28, .1], d: [.95, .5, .08], e: [.5, .42, .12] };
const LIGHT = '#F6F0E2', DARK = '#1D1814';
const LIFT = 12;            // the chosen book is drawn up from the shelf
const HEAD = 30;            // room above a canvas for a plant that outgrows its row
const SIDE = 70;            // and beside it for one that leans

// ---------- cloth and lettering ----------
const rgb = (c) => { const n = parseInt(c.slice(1).padEnd(6, '7'), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map((v) => v / 255); };
const lum = (c) => { const [r, g, b] = c.map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
/** The cloth as painted, and whether its lettering is dark. A cloth on which neither reads is dyed a little further. */
export function clothOf(colour, night) {
  let c = rgb(/^#[0-9a-f]{6}$/i.test(colour || '') ? colour : '#7a6a58');
  if (night) { // by lamplight every cloth is dark enough for light lettering (#D8C8AC >= 4.5:1)
    let k = .74; const at = () => c.map((v) => Math.min(1, v * k + .035));
    while (k > .15 && lum(at()) > .085) k -= .03;
    return { c: at(), dark: false };
  }
  const light = rgb(LIGHT), dark = rgb(DARK), isDark = contrast(c, dark) * 1.15 > contrast(c, light);
  for (let i = 0; i < 20 && contrast(c, isDark ? dark : light) < 5.6; i++) c = c.map((v) => (isDark ? v + (1 - v) * .06 : v * .94));
  // Keep light day cloths visibly dyed against the #F3EDDD rag paper so no book vanishes into the ground.
  if (isDark && lum(c) > .64) {
    const paper = rgb(PALE);
    const dist = Math.hypot(c[0] - paper[0], c[1] - paper[1], c[2] - paper[2]);
    if (dist < .16 || lum(c) > .72) {
      const target = lum(c) > .72 ? .58 : .62;
      const scaleK = Math.max(.72, Math.sqrt(target / Math.max(.01, lum(c))));
      c = [c[0] * scaleK, c[1] * scaleK * .97, c[2] * scaleK * .93];
      for (let i = 0; i < 10 && contrast(c, dark) < 5.6; i++) c = c.map((v) => v + (1 - v) * .05);
    }
  }
  return { c, dark: isDark };
}

// ---------- measuring ----------
// Under `even` a face is drawn so that its x is .47 of the size. A canvas is not, so its size is corrected here.
const pen = document.createElement('canvas').getContext('2d');
const widths = new Map();
const nameWidths = new Map();
let facesLoaded = false;
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener('loadingdone', () => { widths.clear(); nameWidths.clear(); });
}
function widthOf(text, px, face = 'spine') {
  const key = face + text; let w = widths.get(key);
  if (w == null) {
    if (widths.size > 20000) widths.clear();
    pen.font = face === 'spine' ? `${100 * .47 / .531}px "Libre Caslon Text"` : face === 'author' ? `italic 100px "Alegreya"` : `italic ${100 * .47 / .44}px "IM Fell Double Pica"`;
    widths.set(key, w = pen.measureText(text).width / 100);
  }
  return w * px;
}
const FACES = ['17px "Libre Caslon Text"', 'italic 28px "IM Fell Double Pica"', '17px Alegreya', 'italic 17px Alegreya'];

// ---------- one book ----------
/** The title on a cover: the largest size at which every word fits and it takes three lines at most; a very long one
    is set small, in as many lines as there is height for. */
function coverType(title, room, height, u) {
  const words = breakableParts(title); let px = 40, lines = 1;
  for (px of [40, 34, 28, 24, 21, 18, 16, 14]) {
    let x = 0; lines = 1;
    for (const w of words) { const m = widthOf(w.text, px * u, 'cover'), gap = w.gap ? .22 * px * u : 0; if (x && x + gap + m > room) { lines++; x = m; } else x += m + (x ? gap : 0); }
    if ((lines <= 3 || px < 21) && lines * px * 1.08 * u <= height && words.every((w) => widthOf(w.text, px * u, 'cover') <= room)) break;
  }
  return { px: px * u, lines };
}

/** Counts wrapped lines conservatively so cover drawings always keep clear of titles and multi-line authors. */
function wrappedLines(text, px, room, face) {
  const s = String(text || '').trim();
  if (!s || room <= 0) return 0;
  const words = s.split(/\s+/), limit = room * .9;
  let x = 0, lines = 1;
  for (const word of words) {
    const m = widthOf(word, px, face), gap = .24 * px;
    if (m > limit) {
      if (x) { lines++; x = 0; }
      const chunks = Math.max(1, Math.ceil(m / limit));
      lines += chunks - 1;
      x = m - (chunks - 1) * limit;
    } else if (x && x + gap + m > limit) {
      lines++; x = m;
    } else {
      x += m + (x ? gap : 0);
    }
  }
  return lines;
}

const hasDraftLine = (w) => Boolean(w?.id?.startsWith('ms-') && (w._hasInk || w.words > 0 || (w.chapters || []).some((c) => String(c?.rawText || '').trim() || (c?.text || []).length > 0)));

/** What a binder stamps on a board: four antique copperplate bindings with a botanical vignette wherever the title leaves room. */
function stamp(b, cover, colour, u, w, noSprig = false) {
  const r = G.rng('board' + b.id), kind = G.hashStr(b.id) % 4, m = 22 * u, L = m, R = b.w - m * .7, T = m - b.h, B = -m, out = [];
  const rule = (x0, y0, x1, y1, w = .9, a = .55) => out.push({ ...G.line(x0, y0, x1, y1, w * u, w * .9 * u, colour), a });
  // Hinge groove beside the spine
  out.push({ ...G.line(11 * u, 3 * u - b.h, 11 * u, -3 * u, u, u, colour), a: .34 });
  if (kind === 1) {
    for (const [q, w] of [[0, 2.2], [6 * u, .8]]) { rule(L, T + q, R, T + q, w); rule(L, B - q, R, B - q, w); }
  } else if (kind === 3) {
    rule(L, T, R, T, 1.1); rule(L, B, R, B, 1.1);
    rule(L + 4 * u, T + 5 * u, R - 4 * u, T + 5 * u, .65, .36);
    rule(L + 4 * u, B - 5 * u, R - 4 * u, B - 5 * u, .65, .36);
    rule(L + 4 * u, T + 5 * u, L + 4 * u, B - 5 * u, .65, .32);
    rule(R - 4 * u, T + 5 * u, R - 4 * u, B - 5 * u, .65, .32);
  } else {
    rule(L, T, R, T); rule(L, B, R, B);
    if (kind === 0) {
      rule(L, T, L, B); rule(R, T, R, B);
      const q = 9 * u;
      for (const [cx, dx] of [[L, 1], [R, -1]]) for (const [cy, dy] of [[T, 1], [B, -1]]) {
        rule(cx + dx * 4 * u, cy + dy * 4 * u, cx + dx * q, cy + dy * 4 * u, .75, .42);
        rule(cx + dx * 4 * u, cy + dy * 4 * u, cx + dx * 4 * u, cy + dy * q, .75, .42);
      }
    }
  }
  if (noSprig) return { strokes: out, sprigBox: null };

  // Open vertical band between title (plus any label border) and author (which may wrap onto multiple lines).
  const textRoom = Math.max(40 * u, b.w - 60 * u);
  const shownTitle = onBoard(titleOf(w), b.w - 62 * u, b.h - 100 * u, u, cover.px, (text, px) => widthOf(text, px, 'cover'));
  const tLines = Math.max(cover.lines, wrappedLines(shownTitle, cover.px, textRoom, 'cover'));
  const authorText = !w.id.startsWith('ms-') ? String(w.author || '').trim() : '';
  const aLines = authorText ? wrappedLines(authorText, 15 * u, textRoom, 'author') : 0;
  const clearTop = 38 * u + tLines * cover.px * 1.15 + 24 * u;
  const clearBotFromBottom = aLines ? (34 * u + aLines * 22 * u + 16 * u) : 36 * u;
  const topY = -(b.h - clearTop);
  const botY = -clearBotFromBottom;
  const avail = botY - topY;
  if (avail < 52 * u || R - L < 56 * u) return { strokes: out, sprigBox: null };

  const cx = (L + R) / 2;
  const tipPad = Math.min(16 * u, (R - L) * .2);
  const basePad = 4 * u;
  const stemAvail = avail - tipPad - basePad;
  if (stemAvail < 32 * u) return { strokes: out, sprigBox: null };
  const span = Math.min(stemAvail * .88, (R - L) * .72);
  const midBand = (topY + tipPad + botY - basePad) / 2;
  const foot = midBand + span * .5, top = midBand - span * .5, sprig = [];
  if (kind === 1) {
    // Antique binder's botanical cartouche: curved double-arched leaves flanking a delicate vertical stem
    const mid = (foot + top) / 2, rY = span * .44, leafL = Math.min(20 * u, (R - L) * .22);
    sprig.push(G.line(cx, mid + rY, cx, mid - rY, 1.15 * u, .75 * u, colour));
    for (const s of [-1, 1]) {
      sprig.push(...G.leaf(r, cx + s * 2 * u, mid + rY * .32, -Math.PI / 2 + s * .72, leafL, { ink: colour, w: .9 * u, mis: 0 }).strokes);
      sprig.push(...G.leaf(r, cx + s * 2 * u, mid - rY * .18, -Math.PI / 2 + s * .58, leafL * .82, { ink: colour, w: .85 * u, mis: 0 }).strokes);
    }
    sprig.push(...G.leaf(r, cx, mid - rY, -Math.PI / 2, Math.min(tipPad * .9, leafL * .58), { ink: colour, w: .8 * u, mis: 0 }).strokes);
  } else {
    // Etched botanical sprig (paired leaves, alternating branch, or tall frond)
    const steps = 20, stem = [];
    const sway = (kind === 3 ? 8 : 5) * u;
    for (let i = 0; i <= steps; i++) stem.push(cx + Math.sin(i / steps * 2.4 + kind) * sway, foot - (foot - top) * i / steps, (1.65 - i / steps * .95) * u);
    sprig.push(G.S(new Float32Array(stem), colour));
    const leaves = kind === 0 ? 4 : 5 + Math.floor(r() * 3);
    const maxL = Math.min(24 * u, (R - L) * .28);
    for (let i = 0; i < leaves; i++) {
      const t = .18 + .68 * i / leaves, k = Math.floor(t * steps) * 3;
      const sides = kind === 3 ? [i % 2 ? 1 : -1] : [1, -1];
      for (const s of sides) sprig.push(...G.leaf(r, stem[k], stem[k + 1], -Math.PI / 2 + s * (.92 - t * .32), maxL * (1 - t * .45), { ink: colour, w: .95 * u, mis: 0 }).strokes);
    }
    sprig.push(...G.leaf(r, stem[steps * 3], stem[steps * 3 + 1], -Math.PI / 2, Math.min(tipPad * .9, maxL * .65), { ink: colour, w: .9 * u }).strokes);
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of sprig) {
    const p = s.p;
    for (let i = 0; i < p.length; i += 3) {
      const sx = p[i], sy = p[i + 1] + b.h, sw = p[i + 2] * .6;
      if (sx - sw < minX) minX = sx - sw;
      if (sx + sw > maxX) maxX = sx + sw;
      if (sy - sw < minY) minY = sy - sw;
      if (sy + sw > maxY) maxY = sy + sw;
    }
  }
  if (!Number.isFinite(minY) || minY < clearTop - 2 || maxY > b.h - clearBotFromBottom + 2) {
    return { strokes: out, sprigBox: null };
  }
  return { strokes: [...out, ...sprig.map((s) => ({ ...s, a: .58 }))], sprigBox: { top: minY, bottom: maxY, left: minX, right: maxX } };
}

/** What you did to a book, as a plant on its top edge. Unmarked, it is a seedling; every reading is a blossom. */
function plant(w, b, room, u, small) {
  const r = G.rng(w.id), n = w.annotationCount || 0, z = room / 130, blobs = [], strokes = [], nodes = [], pts = [];
  const height = n ? Math.min(room * (small ? .72 : .86), (24 * Math.log2(1 + n) + 14) * z * (.85 + r() * .3)) : (16 + r() * 16) * Math.max(.7, z) * (small ? 1 : u);
  const seed = r() * 100, steps = Math.max(5, Math.round(height / 3)), thick = (n ? 1.5 + Math.min(2.4, n / 70) : 1.2) * (small ? .7 : 1) * u, L = (small ? .62 : 1) * u;
  let x = b.w * (.32 + r() * .36), y = -b.h, ang = -Math.PI / 2 + (r() - .5) * .4;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; ang += (G.n1(i * .09, seed) - .5) * .12 + (-Math.PI / 2 - ang) * .02;
    x += Math.cos(ang) * 3; y += Math.sin(ang) * 3; pts.push(x, y, thick * (1 - t * .72) + .45 * u); nodes.push([x, y, ang]);
  }
  strokes.push(G.S(new Float32Array(pts), 'earth'));
  const add = (g) => { strokes.push(...(g.strokes || [g.stroke])); blobs.push(...(g.blobs || [])); };
  const leaves = n ? Math.min(9, Math.max(2, Math.round(n / 14))) : 2;
  for (let i = 0; i < leaves; i++) {
    const at = nodes[Math.min(steps, n ? Math.floor((.14 + .72 * (i + r() * .6) / leaves) * steps) : steps - i)], side = i % 2 ? 1 : -1;
    add(G.leaf(r, at[0], at[1], at[2] + side * (n ? .8 + r() * .5 : .55 + r() * .3), (n ? 11 + r() * 9 + Math.min(8, n / 30) : 10 + r() * 6) * L, { pig: n ? 'abcd'[Math.floor(i / leaves * 4 * r() + .3 * i) % 4] : 'e', w: 1.05 * L, mis: 3 * L }));
  }
  const tip = nodes[steps], times = n ? Math.min(7, w.timesRead || 0) : 0;
  for (let i = 0; i < times; i++) {
    const t = G.tendril(r, tip[0], tip[1], tip[2] + (i - (times - 1) / 2) * (times > 4 ? .5 : .72), (20 + r() * 20 + i % 2 * 10) * L * (small ? .5 : .8), { w0: 1.3 * L, w1: .5 * L, wander: .05, curl: .5 / L, curlAt: .45, dir: i % 2 ? 1 : -1 });
    add(t); blobs.push([t.x, t.y, 2, 2, (8 + r() * 5) * L, 0, 1, 'abcd'[i % 4] + '+']);
  }
  return { strokes, blobs };
}

/** How far above the shelf a plant reaches. */
function highest({ strokes, blobs }) {
  let y = 0; for (const { p } of strokes) for (let i = 1; i < p.length; i += 3) y = Math.min(y, p[i]);
  for (const b of blobs) y = Math.min(y, b[1] - b[3] - b[4]); return -y;
}

/** A manuscript is not bound yet: loose leaves, tied with a red cord above the foot and once more below its name. A name that takes up the spine leaves it the foot alone. */
function bundle(w, b, u) {
  const r = G.rng(w.id), out = [];
  for (let x = 3 * u; x < b.w - 2 * u; x += (2.6 + r() * 1.6) * u) out.push({ ...G.line(x, -2 * u, x + (r() - .5) * u, 2 * u - b.h, .7 * u, .5 * u, 'type'), a: .28 + r() * .2 });
  const name = Math.min(1, (widthOf(spineTitle(titleOf(w)), b.px) / Math.max(1, b.lines || 1) + 32 * u) / b.h), high = 1 - Math.max(.16, name);
  for (const at of high > .28 ? [.16, high] : [.05, .08]) out.push(G.line(-1.5 * u, -b.h * at, b.w + 1.5 * u, -b.h * at + (r() - .5) * 3 * u, 2.4 * u, 2.2 * u, '#A3262F'));
  return out;
}

/** Everything painted for one book, with its lower left corner at 0, 0. */
function drawing(w, b, p, { u, night, small, noPlant = false }) {
  let over = 0; const strokes = [], blobs = [], j = () => (r() - .5) * 1.2 * u, r = G.rng('edge' + w.id), H = b.h, W = b.w;
  const mine = w.id.startsWith('ms-'), offered = !!w.offered, full = offered ? 0 : w.filled ?? 1;
  const bc = mine ? null : bookCloth(w, { night, theme: 'mordant' });
  const fallbackColor = hasPicture(w) && w.coverEdgeColor === null ? (w.arrivalSpineColor || '#7a6a58') : w.spineColor;
  const cloth = mine ? { c: night ? [.36, .32, .26] : [.93, .88, .76], dark: !night } : clothOf(bc ? bc.raw : fallbackColor, night);
  const line = offered && night ? 'earth' : 'type', edge = (...a) => strokes.push({ ...G.line(...a, night ? 'earth' : 'type'), a: offered ? .5 : night ? .62 : 1 });
  const picFace = b.face && hasPicture(w);
  if (!picFace) {
    if (full > 0 || offered) { const f = full || 1; blobs.push([W / 2, -H * f / 2, W / 2 - 2.2 * u, H * f / 2 - 2.4 * u, 5 * u, 0, 1, offered ? cloth.c.map((v) => (night ? .085 + v * .42 : 1 - (1 - v) * .24)) : cloth.c]); } // one you may add has a breath of its colour
    edge(j(), 0, j(), -H, 1.1 * u, .9 * u); edge(W + j(), 0, W + j(), -H + j(), 1.1 * u, .9 * u);
    edge(-u, -H + j(), W + u, -H + j(), u, .8 * u); edge(-u, 0, W + u, 0, u, .8 * u);
  }
  const bare = full < 1, dark = bare ? null : cloth.dark, lettering = bare ? line : dark ? DARK : PALE;
  if (mine && !b.face) strokes.push(...bundle(w, b, u));
  // Subtle binder's head-and-tail raised spine bands on bound standing spines
  if (!b.face && !b.flat && !mine && !bare && W >= 14 * u && H >= 64 * u) {
    for (const y of [-H + 5 * u, -H + 8 * u, -8 * u, -5 * u]) {
      strokes.push({ ...G.line(2.2 * u, y, W - 2.2 * u, y, .75 * u, .7 * u, lettering), a: .36 });
    }
  }
  const cover = b.face ? coverType(titleOf(w), W - 62 * u, H - 100 * u, u) : null;
  let sprigBox = null;
  if (cover && !hasPicture(w)) {
    const stamped = stamp(b, cover, lettering, u, w, hasDraftLine(w));
    sprigBox = stamped.sprigBox;
    strokes.push(...stamped.strokes.map((s) => (offered ? { ...s, a: s.a * .6 } : s)));
  }
  if (!noPlant && !b.flat && !bare && !mine && (!small || w.annotationCount)) { const g = plant(w, b, p.growth, u, small); strokes.push(...g.strokes); blobs.push(...g.blobs); over = highest(g) - H; }
  return { strokes, blobs, bare, dark, cover, cloth, over, sprigBox };
}
const titleOf = (w) => w.short || w.title || 'Untitled';
const hasPicture = (w) => !!w.cover && !w.coverLost && w.binding !== 'cloth' && !w.offered && (w.filled ?? 1) === 1;

// ---------- painting ----------
function layersOf(blobs, { u, night, small }) {
  const by = new Map();
  for (const b of blobs) { const k = typeof b[7] === 'string' ? b[7] : b[7].join(); if (!by.has(k)) by.set(k, { pig: b[7], blobs: [] }); by.get(k).blobs.push(b); }
  return [...by.values()].map(({ pig, blobs: list }) => (typeof pig === 'string'
    ? { color: PIGMENT[pig[0]], night: PIGMENT[pig[0]].map((v) => v * .88 + .06), blobs: list, dens: pig[1] ? .95 : .72, edge: .5, gran: .55, bloom: .25, wob: small ? 4 : 8, soft: .035, seed: pig.charCodeAt(0) }
    : { color: pig.map((v) => Math.min(.97, v)), night: pig, blobs: list, dens: 1, edge: .3, gran: .5, bloom: .12, wob: 1.6 * u, soft: .03, seed: 3 }));
}
// The coloured sheet only, before the pen. A remounted shelf can reuse it
// even if its lettering has changed. Bound the retained pixels in this window.
const sheets = new Map();
let pixels = 0;
function remember(key, picture) {
  const area = picture.width * picture.height, limit = 4 * 1024 * 1024;
  if (area > limit || sheets.has(key)) return;
  while (pixels + area > limit) {
    const [old, sheet] = sheets.entries().next().value;
    sheets.delete(old);
    pixels -= sheet.width * sheet.height;
    sheet.close();
  }
  sheets.set(key, picture);
  pixels += area;
}

/** Paints on a canvas whose top left corner is at x, y of the drawing. Without WebGL2 the shapes are filled flat.
    While the colours are still being made, the first time, the drawing stands there in ink alone and they come to it. */
function paint(canvas, what) {
  const { x, y, w, h: height, strokes, blobs, look, seed } = what, dpr = Math.min(2, devicePixelRatio || 1), { night } = look;
  canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(height * dpr));
  Object.assign(canvas.style, { width: w + 'px', height: height + 'px' });
  const g = canvas.getContext('2d'), plain = () => { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = night ? '#000' : '#fff'; g.fillRect(0, 0, w, height); };
  const ink = (pen, inks) => { pen.setTransform(dpr, 0, 0, dpr, 0, 0); G.draw(pen, strokes, { inks: inks[night ? 'night' : 'day'], ox: x, oy: y, h: height }); };
  const mine = canvas._paint = { from: performance.now() };
  if (!blobs.length) { plain(); ink(g, INK); canvas.removeAttribute('data-dry'); return; }
  const job = { x, y, w, h: height, dpr, night, seed, shelf: true, sheet: night ? [0, 0, 0] : [1, 1, 1], layers: layersOf(blobs, look) };
  const key = JSON.stringify(job);
  const reuse = () => {
    const sheet = sheets.get(key);
    if (!sheet) return false;
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(sheet, 0, 0);
    ink(g, INK);
    canvas.removeAttribute('data-dry');
    return true;
  };
  if (reuse()) return;
  canvas.dataset.dry = ''; plain(); ink(g, DRY);
  const wanted = () => canvas._paint === mine && canvas.isConnected;
  const failed = () => {
    if (!wanted()) return;
    plain(); g.translate(-x, -y);
    for (const b of blobs) {
      const c = typeof b[7] === 'string' ? PIGMENT[b[7][0]] : b[7]; g.fillStyle = `rgb(${c.map((v) => Math.round(v * 255))})`;
      if (typeof b[7] !== 'string') g.fillRect(b[0] - b[2] - 2 * look.u, b[1] - b[3] - 2 * look.u, 2 * b[2] + 4 * look.u, 2 * b[3] + 4 * look.u);
      else { g.save(); g.translate(b[0], b[1]); g.rotate(b[5]); g.beginPath(); g.ellipse(0, 0, b[2] + b[4] * .6, b[3] + b[4] * .5, 0, 0, 7); g.fill(); g.restore(); }
    }
    ink(g, INK); canvas.removeAttribute('data-dry');
  };
  // A whole row shares the wait. A slow card can answer every request and
  // still take many seconds to reach the last spine. Use the flat colours
  // for boards still in line, without giving up a sheet already painted.
  const before = look.painted;
  const needed = () => {
    if (!wanted() || reuse()) return false;
    // Only time spent drawing earlier boards counts, not startup or a pause behind Search.
    if (look.painted - before < 4000) return true;
    failed(); return false;
  };
  mine.stop = Wash.away([job], ([picture], painted) => {
    look.painted += painted;
    remember(key, picture);
    if (wanted()) {
      const wet = h('canvas', { width: canvas.width, height: canvas.height }), pen = wet.getContext('2d');
      pen.drawImage(picture, 0, 0); ink(pen, INK);
      soak(canvas, wet);
    }
    if (sheets.get(key) !== picture) picture.close();
  }, { wanted: needed, failed });
}
function clearSheets() {
  for (const sheet of sheets.values()) sheet.close();
  sheets.clear();
  pixels = 0;
}
function releaseCanvas(cv) {
  if (!cv) return;
  cv._paint?.stop?.();
  cv._paint = null;
  cv.width = 0;
  cv.height = 0;
}

/** The colour spreads in the drawing that already stands there: softly when it was long in coming, quickly when it was all but there. */
function soak(canvas, wet) {
  const g = canvas.getContext('2d');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(wet, 0, 0); wet.width = wet.height = 0; canvas.removeAttribute('data-dry'); return; }
  const dry = h('canvas', { width: canvas.width, height: canvas.height }), from = performance.now(), mine = canvas._paint, long = from - mine.from > 400 ? 700 : 240; canvas.dataset.dry = long > 400 ? 'wet' : 'damp'; dry.getContext('2d').drawImage(canvas, 0, 0);
  const done = () => { wet.width = wet.height = 0; dry.width = dry.height = 0; };
  const step = (now) => { if (canvas._paint !== mine || !canvas.isConnected) { done(); return; } const t = Math.max(0, Math.min(1, (now - from) / long)); g.setTransform(1, 0, 0, 1, 0, 0); if (t < 1) g.drawImage(dry, 0, 0); g.globalAlpha = t * (2 - t); g.drawImage(wet, 0, 0); g.globalAlpha = 1; if (t < 1) requestAnimationFrame(step); else { done(); canvas.removeAttribute('data-dry'); } }; requestAnimationFrame(step);
}

// ---------- the shelf ----------
/** ctx: { all, groups: [{ name, ids }], selected, still, bare, select(id), open(id), room() }. room() gives the height for
    one row and for a case: { row, case }. Without it the shelf has the height it was given. index(on) shows the letters or
    years beside a shelf that scrolls, and gives the width they take. first: the chosen book goes to the top.
    el gets _update(ctx), _beside(id, -1 or 1) for the arrow keys, and data-mode: faces, row or case. */
export function shelf(el, ctx) {
  if (ctx.coverOnly) {
    const w = ctx.all?.[0];
    if (!w) return;
    el.classList.add('m-shelf', 'even', 'cover-only');
    const night = () => document.documentElement.dataset.light === 'night';
    const unit = () => scale * textZoom();
    const paintCover = () => {
      if (!el.isConnected) return;
      const W = el.clientWidth || 128, H = el.clientHeight || Math.round(W * 1.5);
      const u = unit(), cu = u * Math.min(1, W / (180 * u));
      const b = { id: w.id, x: 0, w: W, h: H, px: 0, lines: 1, face: true, flat: false };
      const look = { u: cu, night: night(), index: 0, painted: 0, small: true, noPlant: true };
      const d = drawing(w, b, { growth: 0 }, look);
      const bare = d.bare ? ' bare' : d.dark ? ' dark' : '';
      const cv = h('canvas', { class: 'm-paint', 'aria-hidden': 'true' });
      const it = h('div', { class: 'm-book face' + bare, style: { width: '100%', height: '100%' } });
      const box = el.closest('.lib-flap-cover');
      if (box) { box.style.aspectRatio = ''; }
      if (hasPicture(w)) {
        const ratio = coverAspect(w);
        if (box && ratio > 0) {
          const bw = boundWidth({ pages: pagesOf(w), aspect: ratio }, H, cu);
          box.style.aspectRatio = `${bw} / ${H}`;
        }
        const dye = `rgb(${d.cloth.c.map((v) => Math.round(v * 255)).join(',')})`;
        it.classList.add('st-has-pic');
        it.append(boundCover(w, b, cu, { onerror: () => { w.coverLost = true; paintCover(); }, onaspect: () => paintCover(), dye }));
      } else {
        const rawAuthor = !w.id.startsWith('ms-') && w.author && !/^unknown$/i.test(String(w.author).trim()) ? w.author : '';
        const room = Math.max(36, W - 26 * u);
        const authorReserve = rawAuthor ? Math.min(2, Math.max(1, Math.ceil(rawAuthor.length / 15))) * 15 * u + 12 * u : 0;
        const high = Math.max(36, H - 34 * u - authorReserve);
        const measureCov = (text, sz) => widthOf(text, sz, 'cover');
        let px = Math.max(9 * u, Math.min(d.cover.px, 16 * u));
        for (const sz of [16, 14, 12.5, 11, 10, 9]) {
          const cand = sz * u;
          if (cand > px) continue;
          const words = breakableParts(titleOf(w));
          if (words.every(wd => measureCov(wd.text, cand) <= room * .95)) { px = cand; break; }
          px = cand;
        }
        const shown = safeTitleWords(onBoard(titleOf(w), room, high, u, px, measureCov), room, px, measureCov);
        it.append(h('span', { class: 'm-title', ...runs(titleOf(w), w.lang), style: { fontSize: px + 'px' } },
          keepShortHyphens(shown, room, px, measureCov)));
        if (rawAuthor) it.append(h('span', { class: 'm-author', ...runs(rawAuthor, w.lang) }, rawAuthor));
      }
      ctx.bind?.(it, w, b);
      el.replaceChildren(cv, it);
      paint(cv, { x: 0, y: -H, w: W, h: H, strokes: d.strokes, blobs: d.blobs, look, seed: G.hashStr(w.id) % 97 });
    };
    const runCover = () => {
      if (!el.isConnected) return;
      if (el.clientWidth > 0 && el.clientHeight > 0) paintCover();
      else requestAnimationFrame(() => { if (el.isConnected) paintCover(); });
    };
    if (el.isConnected && el.clientWidth > 0 && el.clientHeight > 0) paintCover();
    else queueMicrotask(runCover);
    return;
  }
  el.classList.add('m-shelf', 'even');
  const line = h('canvas', { class: 'm-line' }), under = h('i', { class: 'm-under' }), stage = h('div', { class: 'm-stage' });
  const pan = h('div', { class: 'shelf-pan' }, stage);
  const pinName = h('span', { class: 'shelf-pin-name' });
  const pin = h('div', { class: 'shelf-pin', 'aria-hidden': 'true', hidden: true }, pinName);
  el.append(pin, pan);
  let now = { ...ctx }, p = null, look = null, size = '', rows = [], rowByEl = new WeakMap(), rowByBook = new Map(), shown = new Map(), watch = null;
  const night = () => document.documentElement.dataset.light === 'night';
  const unit = () => scale * textZoom();

  const visWidth = () => { const css = getComputedStyle(el); return el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight); };
  const lockedWidth = () => { const w = visWidth(); return now.flapLock?.width > w + 1 ? now.flapLock.width : w; };
  const roomNow = () => {
    const base = now.room ? now.room() : { row: el.clientHeight, case: el.clientHeight };
    if (now.flapLock?.width > 0 && now.flapLock.height > 0) {
      return { row: now.flapLock.rowHeight || base.row, case: now.flapLock.height };
    }
    return base;
  };
  const sizeNow = () => { const room = roomNow(); return [lockedWidth(), visWidth(), room.row, room.case, unit(), night()].join(); };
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
    const headOutY = over + gRow * p.rowH + (p.rowH - p.base) + 14 * look.u;
    if (el.scrollTop < headOutY) { pin.hidden = true; return; }
    if (pinName.textContent !== r.group) {
      const rr = runs(r.group);
      if (rr.lang) pinName.lang = rr.lang; else pinName.removeAttribute('lang');
      if (rr.dir) pinName.dir = rr.dir; else pinName.removeAttribute('dir');
      pinName.textContent = r.group;
    }
    pinName.style.top = 4 * look.u + 'px';
    pin.hidden = false;
  };
  el.addEventListener('scroll', () => { noteShelfScroll(); if (sizeNow() === size) stood = el.scrollTop; syncPin(); }, { passive: true });
  const name = h('span', { class: 'm-name', 'aria-hidden': 'true', style: { visibility: 'hidden', top: '0' } });
  const nameWide = (t) => {
    const k = unit() + '|' + t;
    if (nameWidths.has(k)) return nameWidths.get(k);
    const r = runs(t);
    if (r.lang) name.lang = r.lang; else name.removeAttribute('lang');
    if (r.dir) name.dir = r.dir; else name.removeAttribute('dir');
    el.append(name); name.textContent = t;
    const w = name.offsetWidth;
    name.remove();
    if (nameWidths.size > 2000) nameWidths.clear();
    nameWidths.set(k, w);
    return w;
  };
  function layout() {
    const u = unit(), visW = visWidth(), W = lockedWidth(), room = roomNow();
    const books = now.all.map((w) => {
      const pic = hasPicture(w);
      let leastVal = pic ? 0 : -1;
      return {
        id: w.id, title: spineTitle(titleOf(w)),
        mm: w.heightMm || (w.id.startsWith('ms-') ? 240 : 0),
        thick: w.spineMm || (w.id.startsWith('ms-') ? 30 : 0),
        pic, pages: pic ? pagesOf(w) : 0, aspect: pic ? coverAspect(w) : 0,
        reading: /reading/i.test(w.status || ''), marks: w.annotationCount, times: w.timesRead, came: w.lastOpened || w.acquired,
        get least() {
          if (leastVal < 0) leastVal = 62 * u + Math.max(longest(titleOf(w), (word) => widthOf(word, 16 * u, 'cover')), longest(w.author || '', (word) => widthOf(word, 15 * u, 'cover')));
          return leastVal;
        },
      };
    });
    look = { u, night: night(), index: 0, painted: 0 };
    const at = (wide) => plan({ books, groups: now.groups || [{ name: '', ids: books.map((b) => b.id) }], W: wide, H: room.row, caseH: room.case, u, room: now.roomOrder, journal: !!now.bind, preview: now.preview, chosen: now.selected, still: now.still, air: now.bare ? 60 : 130, measure: widthOf, nameWide, preferRow: now.flapLock?.mode === 'row', preferRowH: now.flapLock?.rowH || 0 });
    p = at(W);
    if (now.index) { look.index = now.index(!!p.scrolls); if (look.index) p = at(W - look.index); }
    el.classList.toggle('lib-paired', !!p.paired);
    look.small = p.mode === 'case';
    const maxEnd = Math.max(p.width || 0, ...(p.rows || []).map(r => r.end || 0));
    const panning = W > visW + 1 && maxEnd > visW + 1;
    el.dataset.pan = String(panning);
    stage.style.width = panning ? Math.ceil(Math.max(maxEnd, W)) + 'px' : '';
    if (!panning && pan.scrollLeft) pan.scrollLeft = 0;
    size = sizeNow();
    el.dataset.mode = p.mode;
    el.dataset.scrolls = String(!!p.scrolls);
  }
  let workList = null, workById = new Map();
  const workOf = (id) => {
    if (workList !== now.all) { workList = now.all; workById = new Map(workList.map((w) => [w.id, w])); }
    return workById.get(id);
  };

  const isDim = (id) => id !== now.selected && !!now.matches && !now.matches.has(id);
  function buttonOf(w, b, d) {
    const u = look.u, bare = d.bare ? ' bare' : d.dark ? ' dark' : '';
    const it = h('div', { class: 'm-book' + (b.face ? ' face' : '') + (b.flat ? ' flat' : '') + bare + (w.offered ? ' offered' : '') + (isDim(w.id) ? ' dim' : ''), role: 'option', id: 'book-' + w.id, 'aria-label': [w.title, w.author].filter(Boolean).join(', '), 'aria-selected': String(w.id === now.selected), 'data-cursor': w.id === (now.selected || now.cursor) ? 'true' : null,
      style: { width: b.w + 'px', height: b.h + 'px' },
      onclick: e => (now.press ? now.press(w.id, e) : now.select(w.id)),
      ondblclick: () => { if (!now.press) now.open(w.id); },
      oncontextmenu: e => now.menu?.(w.id, e) });
    if (b.flat) it.append(h('span', { class: 'lib-flat', ...runs(titleOf(w), w.lang) }, titleOf(w)));
    else if (b.face && hasPicture(w)) {
      const dye = `rgb(${d.cloth.c.map((v) => Math.round(v * 255)).join(',')})`;
      it.classList.add('st-has-pic');
      it.append(boundCover(w, b, u, { onerror: () => lost(w), onaspect: () => { if (el.isConnected) draw(false, true); }, dye }));
    }
    else if (b.face) {
      const measureCov = (text, px) => widthOf(text, px, 'cover');
      const room = b.w - 62 * u;
      const shown = safeTitleWords(onBoard(titleOf(w), room, b.h - 100 * u, u, d.cover.px, measureCov), room * 1.04, d.cover.px, measureCov);
      it.append(h('span', { class: 'm-title', ...runs(titleOf(w), w.lang), style: { fontSize: d.cover.px + 'px' } }, keepShortHyphens(shown, room, d.cover.px, measureCov)), h('span', { class: 'm-author', ...runs(w.author || '', w.lang) }, w.author || ''));
    }
    else {
      const avail = b.label ? b.h * .44 : b.h - Math.max(26 * u, b.h * .092);
      const text = safeTitleWords(spineTitle(titleOf(w)), avail, b.px, widthOf);
      it.append(h('span', { class: 'm-spine', style: { fontSize: b.px + 'px' } }, text));
    }
    if (d.sprigBox) it.dataset.artBox = [d.sprigBox.top, d.sprigBox.bottom, d.sprigBox.left, d.sprigBox.right].map((n) => Math.round(n)).join(',');
    it._onInk = () => {
      if (!w._hasInk && d.sprigBox) {
        w._hasInk = true;
        if (p?.mode === 'case') { const r = rowOf(w.id); if (r) paintCase(r); }
        else if (el.isConnected) draw(false, false, true);
      }
    };
    now.bind?.(it, w, b);
    return it;
  }
  function ground(canvas, W, seed, u, small, edge) {
    const pts = [], from = edge * .4, to = small ? W - edge : W - edge * .4;
    for (let x = from; x < to; x += 7) pts.push(x, 8 * u + Math.sin(x / 61) * 1.1 + G.n1(x * .05, 3 + seed) * 1.4, (1.1 + G.n1(x * .03, 9) * 1.3) * u);
    return { stroke: G.S(new Float32Array(pts), 'earth') };
  }
  const names = (row, top) => (now.groups && now.groups.length > 1 ? row.names.map((n) => h('span', { class: 'm-name', ...runs(n.name), style: { left: n.x + 'px', top: top + 'px' } }, n.name)) : []);

  // One row: each book has its own canvas, so that it can move when another turns to face you.
  function drawRow() {
    const { u } = look, floor = p.rowH - p.base, css = getComputedStyle(el), edge = parseFloat(css.paddingLeft), edgeR = parseFloat(css.paddingRight), row = p.rows[0], keep = new Map();
    const fullW = el.dataset.pan === 'true' ? Math.max(el.clientWidth, Math.ceil((parseFloat(stage.style.width) || row.end || 0) + edge + edgeR)) : el.clientWidth;
    stage.style.height = p.rowH + 'px';
    if (!line.isConnected) { stage.replaceChildren(line, under); shown.clear(); }
    paint(line, { x: 0, y: 0, w: fullW, h: 16 * u, strokes: [ground(line, fullW, row.books.length, u, false, edge).stroke], blobs: [], look, seed: 1 });
    line.style.transform = `translate(${-edge}px, ${floor - 6.5 * u}px)`;
    stage.querySelectorAll('.m-name').forEach((n) => n.remove());
    stage.append(...names(row, floor + 7 * u));
    for (const b of row.books) {
      const w = workOf(b.id), key = [b.w.toFixed(1), b.h.toFixed(1), b.face, look.night, w.spineColor, w.spineColorEdited ? 1 : 0, w.chosenSpineColor || '', w.coverEdgeColor ?? '', w.offered, w.filled, w.annotationCount, w.timesRead, titleOf(w), w.author, w.binding, hasPicture(w) && coverOf(w)].join('|');
      let s = shown.get(b.id);
      if (!s || s.key !== key) {
        const d = drawing(w, b, p, look), it = buttonOf(w, b, d), cv = h('canvas', { 'aria-hidden': 'true' }), side = Math.min(SIDE * u, edge - 1), head = Math.min(floor, b.h + p.growth + HEAD * u);
        paint(cv, { x: -side, y: -head, w: b.w + 2 * side, h: head + 4 * u, strokes: d.strokes, blobs: d.blobs, look, seed: G.hashStr(b.id) % 97 });
        cv.className = 'm-paint'; // beside its book, not inside it: what is moved by itself cannot be laid on the paper
        if (s) { for (const [now, was] of [[it, s.it], [cv, s.cv]]) { now.classList.add('turned'); now.style.transform = was.style.transform; was.replaceWith(now); } it.getBoundingClientRect(); } else stage.append(cv, it);
        if (s) { releaseCanvas(s.cv); } s = { key, it, cv, side, head }; /* what was taken away gets no colour any more */
      }
      const at = floor - (b.id === now.selected ? LIFT * u : 0);
      const lean = p.paired && b.face && b.id === now.selected ? ' rotate(-2deg)' : '';
      s.cv.style.transformOrigin = '50% ' + (s.head - b.h / 2) + 'px'; // the cover centre, below the painted stem
      s.cv.style.transform = `translate(${b.x - s.side}px, ${at - s.head}px)` + lean;
      s.it.style.transform = `translate(${b.x}px, ${at - b.h}px)` + lean;
      s.it.setAttribute('aria-selected', String(b.id === now.selected));
      if (b.id === (now.selected || now.cursor)) s.it.dataset.cursor = 'true'; else s.it.removeAttribute('data-cursor');
      const dim = isDim(b.id);
      s.it.classList.toggle('dim', dim);
      s.cv.classList.toggle('dim', dim);
      keep.set(b.id, s);
    }
    for (const [id, s] of shown) if (!keep.has(id)) { s.it.remove(); s.cv.remove(); releaseCanvas(s.cv); }
    shown = keep;
    const c = row.books.find((b) => b.id === now.selected);
    under.hidden = !c;
    if (c) { under.style.transform = `translate(${c.x}px, ${floor}px)`; under.style.width = c.w + 'px'; }
  }

  // A case: one canvas to a row, painted when the row comes near.
  function paintCase(row) {
    const { u } = look, css = getComputedStyle(el), edge = parseFloat(css.paddingLeft), edgeR = parseFloat(css.paddingRight), floor = p.rowH - p.base;
    const W = (el.dataset.pan === 'true' ? Math.max(el.clientWidth, Math.ceil((parseFloat(stage.style.width) || row.plan.end || 0) + edge + edgeR)) : el.clientWidth) - look.index;
    const strokes = [], blobs = [], items = [];
    for (const b of row.plan.books) {
      const w = workOf(b.id); if (!w) continue;
      const lift = b.id === now.selected && !b.flat ? LIFT * u : 0, d = drawing(w, b, p, look), dx = edge + b.x, dy = floor - lift - (b.rise || 0);
      for (const s of d.strokes) { const q = new Float32Array(s.p); for (let i = 0; i < q.length; i += 3) { q[i] += dx + (b.lean ? .044 * q[i + 1] : 0); q[i + 1] += dy; } strokes.push({ ...s, p: q }); }
      for (const o of d.blobs) blobs.push([o[0] + dx + (b.lean ? .044 * o[1] : 0), o[1] + dy, ...o.slice(2)]);
      const it = buttonOf(w, b, d); it.style.transform = `translate(${b.x}px, ${dy - b.h}px)` + (b.lean ? ' skewX(2.5deg)' : ''); items.push(it);
      if (lift) items.push(h('i', { class: 'm-under', style: { transform: `translate(${b.x}px, ${floor}px)`, width: b.w + 'px' } }));
    }
    const g = ground(null, W, row.i, u, true, edge).stroke; for (let i = 1; i < g.p.length; i += 3) g.p[i] += floor - 6.5 * u; strokes.push(g);
    const cv = h('canvas', { 'aria-hidden': 'true', style: { left: -edge + 'px', top: -HEAD * u + 'px' } });
    paint(cv, { x: 0, y: -HEAD * u, w: W, h: p.rowH + HEAD * u, strokes, blobs, look, seed: row.i * 3 });
    if (row.cv) { releaseCanvas(row.cv); } row.cv = cv; row.el.replaceChildren(cv, ...items, ...names(row.plan, floor + 7 * u)); row.done = true;
  }
  function drawCase(was, s, bring) {
    if (watch) watch.disconnect();
    stage.style.height = ''; for (const o of [...shown.values(), ...rows]) if (o.cv) { releaseCanvas(o.cv); } shown.clear();
    rowByEl = new WeakMap(); rowByBook = new Map();
    rows = p.rows.map((r, i) => {
      const row = { i, plan: r, done: false, el: h('div', { class: 'm-row', style: { height: p.rowH + 'px' } }) };
      rowByEl.set(row.el, row);
      for (const b of r.books) rowByBook.set(b.id, row);
      return row;
    });
    stage.replaceChildren(h('div', { style: { height: (p.over || 0) + 'px' } }), ...rows.map((r) => r.el));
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
    const viewH = (now.room ? now.room().case : el.clientHeight) || el.clientHeight;
    const totalH = (p.over || 0) + p.rows.length * p.rowH;
    top = Math.max(0, Math.min(top, Math.max(0, totalH - viewH)));
    el.scrollTop = top; holdStill();
    watch = new IntersectionObserver((seen) => { if (el.scrollTop > 0) noteShelfScroll(); for (const s of seen) { const r = rowByEl.get(s.target); if (s.isIntersecting && r && !r.done) paintCase(r); } }, { root: el, rootMargin: '240px 0px' });
    rows.forEach((r) => watch.observe(r.el));
    paintNear(top, viewH);
    syncPin();
    return top;
  }
  const paintNear = (from = el.scrollTop, H = el.clientHeight) => {
    const over = p.over || 0;
    const lo = Math.max(0, Math.floor((from - 100 - over) / p.rowH));
    const hi = Math.min(rows.length - 1, Math.ceil((from + H + 100) / p.rowH));
    for (let i = lo; i <= hi; i++) if (!rows[i].done) paintCase(rows[i]);
  };
  const rowOf = (id) => rowByBook.get(id);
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
  function bringIn(id, smooth, first) {
    panToBook(id, smooth);
    const r = rowOf(id); if (!r) return;
    const s = el.scrollTop, H = el.clientHeight, calm = matchMedia('(prefers-reduced-motion: reduce)').matches, to = standAt(p, r.i, s, first);
    if (to == null || Math.abs(to - s) <= 1) return;
    const glide = smooth && !calm && Math.abs(to - s) < H * 1.5; // a long way is a jump: nobody can read what flies past, and it would all be painted
    stood = Math.min(to, el.scrollHeight - el.clientHeight); el.scrollTo({ top: to, behavior: glide ? 'smooth' : 'auto' }); holdStill(); if (!glide) paintNear(stood, H); // no empty shelf for a moment after a jump
  }

  function draw(first, resized, keepView = false) { // in a window of another size you go on seeing what you saw, and the chosen book too if you saw it
    const focusId = now.selected || now.cursor;
    const was = p, mode = p && p.mode, s = resized ? stood : el.scrollTop, bring = keepView ? false : (was ? !resized || seenAt(was, focusId, s) : focusId !== now.unseen);
    layout();
    if (p.mode === 'case') stood = drawCase(was, s, bring);
    else { if (watch) { watch.disconnect(); watch = null; rows = []; rowByEl = new WeakMap(); rowByBook = new Map(); } if (mode === 'case' || first) stage.replaceChildren(); drawRow(); stood = el.scrollTop; pin.hidden = true; }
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
    if (p.mode !== mode && now.onMode) now.onMode(p.mode);
  }
  // A cover whose file has gone: the book is drawn again without one.
  function lost(w) { w.coverLost = true; const r = p.mode === 'case' && rowOf(w.id); if (r) paintCase(r); else if (el.isConnected) draw(false, false, true); }
  const syncDim = () => {
    if (p?.mode === 'case') {
      for (const r of rows) if (r.done) for (const it of r.el.querySelectorAll('.m-book')) it.classList.toggle('dim', isDim(it.id.slice(5)));
    } else {
      for (const [id, s] of shown) { const dim = isDim(id); s.it.classList.toggle('dim', dim); s.cv.classList.toggle('dim', dim); }
    }
  };
  const walk = verticalWalker(() => p);
  el._update = (c) => {
    const keepView = Boolean(c.keepView);
    const was = now, same = c.all === was.all && c.groups === was.groups && c.preview === was.preview;
    const before = el._chosen, beforeCursor = el._cursor;
    const focusId = c.selected || c.cursor;
    now = c; el._chosen = c.selected; el._cursor = c.cursor;
    walk.sync(focusId);
    if (!p) return;
    if (same && before === c.selected && beforeCursor === c.cursor && c.matches === was.matches && c.bind && !c.first && sizeNow() === size) return;
    if (p.mode === 'case' && same && sizeNow() === size) {
      if (before !== c.selected) for (const id of new Set([before, c.selected])) { const r = rowOf(id); if (r && (r.done || id === c.selected)) paintCase(r); }
      const r = rowOf(focusId); if (r && !r.done) paintCase(r);
      syncDim();
      if (!keepView) bringIn(focusId, true, c.first);
    } else if (p.mode !== 'case' && same && sizeNow() === size) {
      drawRow();
      if (!keepView) panToBook(focusId, true);
    } else draw(false, false, keepView);
  };
  let dead = false, measure = null, wait = 0, frame = 0, railAt = -Infinity, offRail = null;
  el._leave = () => {
    dead = true;
    clearTimeout(wait);
    cancelAnimationFrame(frame);
    if (offRail) { offRail(); offRail = null; }
    if (watch) { watch.disconnect(); watch = null; }
    if (measure) { measure.disconnect(); measure = null; }
    for (const o of [...shown.values(), ...rows]) if (o.cv) releaseCanvas(o.cv);
    releaseCanvas(line);
    for (const c of stage.querySelectorAll('canvas')) releaseCanvas(c);
    if (state.route?.surface !== 'library') clearSheets();
    rows = [];
    rowByEl = new WeakMap();
    rowByBook.clear();
    shown.clear();
  };
  el._chosen = ctx.selected;
  el._cursor = ctx.cursor;
  el._beside = (id, by) => walk.step(id, by);
  el._rows = () => (p && p.mode === 'case' ? { p, rowH: p.rowH, over: p.over || 0 } : null);
  el._rowH = () => p?.rowH || 0;

  const ready = facesLoaded || !document.fonts ? Promise.resolve() : Promise.all(FACES.map((f) => document.fonts.load(f))).catch(() => {});
  ready.then(() => {
    if (dead || !el.isConnected) return;
    if (!facesLoaded) { facesLoaded = true; widths.clear(); nameWidths.clear(); }
    draw(true); requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('live')));
    const redraw = () => { wait = 0; frame = 0; if (!ctx.flapLock && now.flapLock) now.flapLock = null; if (!dead && el.isConnected && sizeNow() !== size) draw(false, true); };
    const redrawSoon = () => { clearTimeout(wait); wait = 0; cancelAnimationFrame(frame); frame = requestAnimationFrame(redraw); };
    offRail = onRailLayout(el, () => { railAt = performance.now(); if (!dead) redrawSoon(); });
    measure = new ResizeObserver(() => {
      if (dead || !el.isConnected) { measure?.disconnect(); measure = null; return; }
      clearTimeout(wait); cancelAnimationFrame(frame);
      if (performance.now() - railAt < 400) frame = requestAnimationFrame(redraw); // the bar moved: at once; a window being dragged is drawn when it rests
      else wait = setTimeout(redraw, 90);
    });
    measure.observe(el);
  });
}
