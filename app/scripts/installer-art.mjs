// The installer's own pictures, drawn with Mordant's pen (ui/themes/mordant/grow.js) in Mordant's day colours: books on a
// shelf with a vine growing out of them and roots below. Plain Node, no browser: desktop/before-pack.cjs draws them into
// desktop/installer-art (not in git) just before the installer is built, and nobody has to keep a picture by hand.
//   node scripts/installer-art.mjs [folder]
// The wizard sizes its pictures in dialog units, and at a larger Windows scaling those do not grow in step: so each
// picture is drawn at exactly the size Windows gives it from 100 % to 200 %, and desktop/installer.nsh picks the one for
// the screen. Nothing is stretched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Grow as G } from '../ui/themes/mordant/grow.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop', 'installer-art');
export const SCALES = [100, 125, 150, 175, 200];
// Pixels at each of those: the side picture is 109 by 193 dialog units (MUI2's welcome and finish pages), the header's
// is 100 by 35 (control 1046 of NSIS's modern_headerbmpr). The wizard's dialogs ask for MS Shell Dlg 8 as shell
// dialogs, which Windows measures with Tahoma: a unit is 6 by 13 quarters and eighths at 100 %, then 7 by 16, 9 by 19,
// 10 by 23 and 12 by 25.
export const SIZES = {
  side: { 100: [164, 314], 125: [191, 386], 150: [245, 458], 175: [273, 555], 200: [327, 603] },
  head: { 100: [150, 57], 125: [175, 70], 150: [225, 83], 175: [250, 101], 200: [300, 109] },
};
// The box the drawing itself is made in, and where its spare room goes: the side picture stays in the middle, the
// header's keeps to the window's edge.
const ART = { side: { box: [164, 314], along: 0.5 }, head: { box: [150, 57], along: 1 } };

export const PAPER = '#F3EDDD';
const INK = { type: '#24201C', earth: '#3a1c0e' };
const CLOTH = { red: '#A3262F', blue: '#1F3F5F', ochre: '#C9952F', green: '#2F5443', earth: '#6b4226', plum: '#7E2A40' };
const GILT = '#EBCB82';
const WASH = { o: '#E2A52F', m: '#B94A5E', p: '#4A6E96', g: '#7A9260', r: '#C25B2C' };

const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

// ---- as much of a canvas as the pen needs: paths filled with a colour, smooth at their edges --------
export function sheet(w, h, scale, ox = 0, oy = 0) {
  const px = new Float32Array(w * h * 3), paper = rgb(PAPER);
  for (let i = 0; i < w * h; i++) px.set(paper, i * 3);
  let parts = [], part = null, state = { fill: '#000000', alpha: 1, dx: 0, dy: 0 };
  const kept = [];
  const point = (x, y) => [(x + state.dx) * scale + ox, (y + state.dy) * scale + oy];
  const g = {
    w, h, px, scale, ox, oy,
    set fillStyle(c) { state.fill = c; }, get fillStyle() { return state.fill; },
    set globalAlpha(a) { state.alpha = a; }, get globalAlpha() { return state.alpha; },
    save() { kept.push({ ...state }); }, restore() { state = kept.pop() || state; },
    translate(x, y) { state.dx += x; state.dy += y; },
    beginPath() { parts = []; part = null; },
    moveTo(x, y) { part = [point(x, y)]; parts.push(part); },
    lineTo(x, y) { if (!part) return g.moveTo(x, y); part.push(point(x, y)); },
    closePath() { part = null; },
    arc(x, y, r, from, to, back) {
      const turn = 2 * Math.PI; let d = to - from;
      if (back) { if (d <= -turn) d = -turn; else { d %= turn; if (d > 0) d -= turn; } } else if (d >= turn) d = turn; else { d %= turn; if (d < 0) d += turn; }
      const n = Math.max(3, Math.ceil(Math.abs(d) * Math.max(1, r * scale)));
      for (let i = 0; i <= n; i++) { const a = from + d * i / n; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    },
    // Non-zero winding; four lines through each pixel, and along each line the exact share of the pixel that is inside.
    fill() {
      const edges = []; let top = h, bottom = 0;
      for (const p of parts) for (let i = 0; i < p.length; i++) {
        const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
        top = Math.min(top, y0); bottom = Math.max(bottom, y0);
        if (y0 !== y1) edges.push([x0, y0, x1, y1]);
      }
      const colour = rgb(state.fill), cover = new Float32Array(w);
      for (let y = Math.max(0, Math.floor(top)); y < Math.min(h, Math.ceil(bottom)); y++) {
        cover.fill(0); let any = false;
        for (let s = 0; s < 4; s++) {
          const at = y + (s + 0.5) / 4, cross = [];
          for (const [x0, y0, x1, y1] of edges) if ((y0 <= at) !== (y1 <= at)) cross.push([x0 + (x1 - x0) * (at - y0) / (y1 - y0), y1 > y0 ? 1 : -1]);
          cross.sort((a, b) => a[0] - b[0]);
          for (let i = 0, wind = 0; i < cross.length - 1; i++) {
            wind += cross[i][1]; if (!wind) continue;
            const a = Math.max(0, cross[i][0]), b = Math.min(w, cross[i + 1][0]);
            for (let x = Math.floor(a); x < b; x++) { cover[x] += (Math.min(b, x + 1) - Math.max(a, x)) / 4; any = true; }
          }
        }
        if (any) for (let x = 0; x < w; x++) if (cover[x]) {
          const k = Math.min(1, cover[x]) * state.alpha, at = (y * w + x) * 3;
          for (let c = 0; c < 3; c++) px[at + c] += (colour[c] - px[at + c]) * k;
        }
      }
    },
  };
  return g;
}

// Smooth noise over the plane, 0 to 1: the same at every scaling, because it is asked in the picture's own units.
function noise(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (a, b) => (Math.imul(Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(seed + 1, 2246822519), 1274126177) >>> 0) / 4294967295;
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

// Colour put on wet: it darkens what is under it, its edge wanders, and it lies a little unevenly.
function wash(g, cx, cy, hw, hh, soft, turn, colour, strength, seed) {
  const k = g.scale, c = Math.cos(turn), s = Math.sin(turn), dye = rgb(colour), reach = Math.hypot(hw, hh) + soft * 2;
  for (let y = Math.max(0, Math.floor((cy - reach) * k + g.oy)); y < Math.min(g.h, (cy + reach) * k + g.oy); y++) {
    for (let x = Math.max(0, Math.floor((cx - reach) * k + g.ox)); x < Math.min(g.w, (cx + reach) * k + g.ox); x++) {
      const X = (x + 0.5 - g.ox) / k - cx, Y = (y + 0.5 - g.oy) / k - cy, u = X * c + Y * s, v = -X * s + Y * c;
      const wobble = (noise(X * 0.13 + 40, Y * 0.13 + 40, seed) - 0.5 + (noise(X * 0.4 + 40, Y * 0.4 + 40, seed + 3) - 0.5) * 0.4) * soft * 1.3;
      const out = Math.hypot(Math.max(0, Math.abs(u) - hw), Math.max(0, Math.abs(v) - hh)) + wobble;
      if (out >= soft) continue;
      const t = Math.min(1, (soft - out) / (soft * 0.45)), edge = out > soft * 0.55 ? 1.15 : 1;
      const grain = 0.8 + 0.4 * noise(X * 0.3 + 80, Y * 0.3 + 80, seed + 5);
      const a = Math.min(1, strength * t * t * (3 - 2 * t) * edge * grain), at = (y * g.w + x) * 3;
      for (let i = 0; i < 3; i++) g.px[at + i] *= 1 - a * (1 - dye[i] / 255);
    }
  }
}

// ---- what stands on the shelf and grows from it -----------------------------------------------------
const pen = (g, strokes) => G.draw(g, strokes, { inks: INK });
function shape(g, points, colour) {
  g.beginPath(); points.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...p)); g.closePath(); g.fillStyle = colour; g.fill();
}
// A spine, standing on its foot at (x, floor) and leaning by `lean` radians.
function book(g, { x, floor, wide, tall, cloth, lean = 0, bands = [0.12, 0.17, 0.84], line = 1.5, seed = 1 }) {
  const c = Math.cos(lean), s = Math.sin(lean), at = (u, v) => [x + u * c + v * s, floor + u * s - v * c];
  shape(g, [at(0, 0), at(wide, 0), at(wide, tall), at(0, tall)], CLOTH[cloth]);
  // The spine is round: darker to the sides, a little light left of the middle.
  const strip = (a, b, colour, alpha) => { g.globalAlpha = alpha; shape(g, [at(wide * a, 0), at(wide * b, 0), at(wide * b, tall), at(wide * a, tall)], colour); g.globalAlpha = 1; };
  strip(0, 0.16, '#000000', 0.2); strip(0.8, 1, '#000000', 0.26); strip(0.24, 0.42, '#ffffff', 0.09);
  wash(g, ...at(wide * 0.5, tall * (0.3 + 0.4 * G.n1(seed * 1.7, seed))), wide * 0.2, tall * 0.18, wide * 0.3, lean, CLOTH[cloth], 0.35, seed);
  pen(g, bands.map((v) => G.line(...at(1, tall * v), ...at(wide - 1, tall * v), 1.5, 1.2, GILT)));
  const l = (a, b, w0, w1) => G.line(...a, ...b, w0, w1, 'type');
  pen(g, [l(at(0, -0.5), at(0, tall + 0.5), line, line * 0.8), l(at(wide, -0.5), at(wide, tall + 0.5), line * 0.85, line),
    l(at(-0.5, tall), at(wide + 0.5, tall), line, line * 0.8), l(at(-0.5, 0), at(wide + 0.5, 0), line * 0.8, line)]);
}
// Leaves, curls and flowers along a stem: the pen's strokes are kept, and the colour is laid under all of them after.
function garden(seed) {
  const r = G.rng(seed), strokes = [], blobs = [];
  const add = (leaf) => { strokes.push(...leaf.strokes); blobs.push(...leaf.blobs); };
  return {
    r, strokes, blobs,
    stem(x0, y0, x1, y1, x2, y2, x3, y3, w0, w1) {
      strokes.push(G.bez(x0, y0, x1, y1, x2, y2, x3, y3, w0, w1, 'earth'));
      const at = (t) => { const u = 1 - t, f = (a, b, c, d) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d, d = (a, b, c, e) => 3 * u * u * (b - a) + 6 * u * t * (c - b) + 3 * t * t * (e - c);
        return [f(x0, x1, x2, x3), f(y0, y1, y2, y3), Math.atan2(d(y0, y1, y2, y3), d(x0, x1, x2, x3))]; };
      return at;
    },
    leaf(x, y, angle, len, pig = 'g', more) { add(G.leaf(r, x, y, angle, len, { pig, w: 0.9, mis: 1.8, fat: 0.34, ...more })); },
    flower(x, y, size, pig) {
      const n = 5, a0 = r() * 6.283;
      for (let i = 0; i < n; i++) add(G.leaf(r, x, y, a0 + i * 6.283 / n, size, { pig, w: 0.8, mis: 1, fat: 0.52, rib: false }));
      blobs.push([x, y, 0.4, 0.4, size * 0.22, 0, 1, 'o']);
      for (let i = 0; i < 3; i++) strokes.push(G.line(x - 1.2 + i * 1.2, y - 0.6 + (i % 2), x - 1 + i * 1.2, y - 0.4 + (i % 2), 1.3, 1.3, 'earth'));
    },
    curl(x, y, angle, len, o) { strokes.push(G.tendril(r, x, y, angle, len, { w0: 1.3, w1: 0.45, curl: 0.2, step: 1.5, ...o }).stroke); },
    paint(g) {
      blobs.forEach(([x, y, hw, hh, soft, turn, strength, pig], i) => wash(g, x, y, hw, hh, soft, turn, WASH[pig] || WASH.g, 0.72 * strength, i + 2));
      pen(g, strokes);
    },
  };
}
function pool(g, x, y, hw, hh, colour, strength, seed) { wash(g, x, y, hw, hh, Math.max(hw, hh) * 1.5, 0.35, colour, strength, seed); }

function side(g) {
  const floor = 222;
  pool(g, 34, 44, 14, 9, WASH.o, 0.2, 2); pool(g, 128, 268, 16, 12, WASH.g, 0.18, 9);

  // Roots first: they go down from the shelf.
  const r = G.rng('roots'), roots = [];
  for (const [x, a, len, w] of [[46, 1.75, 62, 2.6], [78, 1.52, 80, 3], [104, 1.3, 56, 2.2], [62, 2.15, 40, 1.6], [96, 0.95, 36, 1.4]]) G.root(r, x, floor + 2, a, len, w, 2, 'earth', roots);
  pen(g, roots);

  // The vine comes up from behind the books, turns twice and curls at the top.
  const v = garden('vine');
  const low = v.stem(92, floor - 50, 146, 160, 134, 112, 90, 98, 3.4, 2.4);
  const high = v.stem(90, 98, 38, 82, 40, 44, 92, 30, 2.4, 1.1);
  v.curl(92, 30, -0.25, 58, { dir: 1, curlAt: 0.3 });
  const along = (at, t, turn, len, pig) => { const [x, y, a] = at(t); v.leaf(x, y, a + turn, len, pig); };
  along(low, 0.2, -1.05, 25, 'g'); along(low, 0.34, 1.0, 21, 'o'); along(low, 0.52, -0.95, 23, 'g'); along(low, 0.7, 1.15, 22, 'g'); along(low, 0.88, -1.1, 19, 'g');
  along(high, 0.14, 1.05, 22, 'g'); along(high, 0.3, -0.95, 20, 'o'); along(high, 0.52, 1.1, 18, 'g'); along(high, 0.7, -1.0, 15, 'g'); along(high, 0.86, 0.95, 12, 'o');
  { const [x, y, a] = low(0.62); v.curl(x, y, a - 1.5, 36, { dir: -1 }); }
  { const [x, y, a] = high(0.42); v.curl(x, y, a + 1.6, 30, { dir: 1 }); }
  { const [x, y] = low(0.44); v.stem(x, y, x - 14, y - 6, x - 26, y - 4, 80, 122, 1.3, 0.8); v.flower(78, 123, 12, 'm'); }
  { const [x, y] = high(0.62); v.stem(x, y, x + 8, y + 12, x + 18, y + 16, x + 26, y + 14, 1.1, 0.7); v.flower(x + 28, y + 13, 9, 'p'); }
  v.paint(g);

  // Five books, the last one leaning on its neighbour.
  book(g, { x: 27, floor, wide: 21, tall: 74, cloth: 'blue', seed: 3 });
  book(g, { x: 48, floor, wide: 16, tall: 62, cloth: 'ochre', bands: [0.1, 0.9], seed: 4 });
  book(g, { x: 64, floor, wide: 24, tall: 86, cloth: 'red', bands: [0.1, 0.15, 0.7, 0.75], seed: 6 });
  book(g, { x: 88, floor, wide: 15, tall: 56, cloth: 'green', bands: [0.14, 0.86], seed: 8 });
  book(g, { x: 121, floor, wide: 17, tall: 72, cloth: 'earth', lean: -0.34, seed: 11 });
  pen(g, [G.line(12, floor + 1.5, 84, floor + 0.8, 2.6, 3, 'type'), G.line(84, floor + 0.8, 153, floor + 1.8, 3, 1.6, 'type')]);
}

function head(g) {
  const floor = 47;
  pool(g, 118, 20, 14, 5, WASH.o, 0.16, 4);
  const v = garden('sprig');
  const stem = v.stem(96, floor - 14, 72, 6, 48, 50, 26, 28, 2, 0.8);
  v.curl(26, 28, -2.6, 24, { dir: 1, curlAt: 0.25 });
  const along = (t, turn, len, pig) => { const [x, y, a] = stem(t); v.leaf(x, y, a + turn, len, pig, { w: 0.75, mis: 1.2 }); };
  along(0.16, 1.0, 13, 'g'); along(0.34, -1.0, 12, 'o'); along(0.5, 1.05, 13, 'g'); along(0.66, -0.95, 11, 'g'); along(0.84, 0.9, 9, 'g');
  { const [x, y] = stem(0.42); v.flower(x - 1, y - 9, 6, 'm'); }
  v.paint(g);
  book(g, { x: 88, floor, wide: 10, tall: 33, cloth: 'blue', line: 1.1, seed: 3 });
  book(g, { x: 98, floor, wide: 8, tall: 27, cloth: 'ochre', bands: [0.14, 0.86], line: 1.1, seed: 4 });
  book(g, { x: 106, floor, wide: 11, tall: 38, cloth: 'red', line: 1.1, seed: 6 });
  book(g, { x: 117, floor, wide: 8, tall: 25, cloth: 'green', bands: [0.14, 0.86], line: 1.1, seed: 8 });
  book(g, { x: 134, floor, wide: 8, tall: 31, cloth: 'earth', lean: -0.36, line: 1.1, seed: 11 });
  pen(g, [G.line(78, floor + 0.8, 146, floor + 1, 1.8, 1.1, 'type')]);
}

/** One picture at one scaling: `{ width, height, px }`, red green blue from the top row down. */
export function draw(name, percent) {
  const [w, h] = SIZES[name][percent], { box, along } = ART[name], k = Math.min(w / box[0], h / box[1]);
  const g = sheet(w, h, k, (w - box[0] * k) * along, (h - box[1] * k) / 2);
  ({ side, head })[name](g);
  return { width: g.w, height: g.h, px: Uint8Array.from(g.px, (v) => Math.round(Math.min(255, Math.max(0, v)))) };
}

// The plain bitmap an installer reads: 24 bits, the bottom row first, rows filled out to four bytes.
export function bmp({ width, height, px }) {
  const row = Math.ceil(width * 3 / 4) * 4, b = Buffer.alloc(54 + row * height);
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(width, 18); b.writeInt32LE(height, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * height, 34); b.writeInt32LE(3780, 38); b.writeInt32LE(3780, 42);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = (y * width + x) * 3, to = 54 + (height - 1 - y) * row + x * 3;
    b[to] = px[from + 2]; b[to + 1] = px[from + 1]; b[to + 2] = px[from];
  }
  return b;
}

/** Writes every picture at every scaling into `folder`, and says which files it wrote. */
export function writeInstallerArt(folder = OUT) {
  fs.mkdirSync(folder, { recursive: true });
  return Object.keys(SIZES).flatMap((name) => SCALES.map((percent) => {
    const file = path.join(folder, `${name}-${percent}.bmp`);
    fs.writeFileSync(file, bmp(draw(name, percent)));
    return file;
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const f of writeInstallerArt(process.argv[2] ? path.resolve(process.argv[2]) : OUT)) console.log(f);
}
