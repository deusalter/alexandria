// The woven edge of a sheet in Notes. A selvedge says which loom a cloth is from: here the dyes are those of the folder,
// and the figure is that of the note, the same every time. The daybook and your marks are in raspberry and marigold.
const PAIRS = [['lapis', 'azur'], ['leaf', 'lime'], ['violet', 'sun'], ['scarlet', 'ink'], ['azur', 'scarlet'], ['ink', 'sun'], ['leaf', 'rose'], ['violet', 'azur']], YOURS = ['rose', 'sun'];
// Half of each figure, from the middle of the band outwards, and one repeat of it downwards. The other half mirrors it.
const FIGURES = [
  (c, r) => Math.abs(r % 8 - 4) === c || r % 8 === 4 && !c,   // lozenges
  (c, r) => (r + c) % 6 < 2,                                  // chevrons
  (c, r) => Math.abs(r % 12 - 6) <= 3 - c,                    // hearts of silk, set apart
  (c, r) => (c + (r >> 1)) % 4 === 0 || r % 12 === 0,         // a ladder of steps
  (c, r) => Math.abs(r % 6 - 3) === c || Math.abs(r % 12 - 6) === c + 3, // two waves
  (c, r) => r % 12 < 6 ? c === r % 6 >> 1 : c === 3 - (r % 6 >> 1), // a wide zigzag
];
const sum = (s) => { let n = 2166136261; for (const c of s) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0; return (n ^ n >>> 13) >>> 0; };

/** What the edge of an address in Notes is woven in: `n/Essays/On ponds.md` and every other note of Essays share their dyes. */
export function weave(arg) {
  const [kind, ...way] = (arg || '').split('/').map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  if (!['n', 'f', 'new'].includes(kind) || !way.length) return { dyes: YOURS, figure: 0 };
  const inFolder = kind !== 'n' || way.length > 1; // a new note is begun in its folder: new/Essays
  return { dyes: inFolder ? PAIRS[sum(way[0]) % PAIRS.length] : YOURS, figure: sum(way.join('/')) % FIGURES.length };
}

const woven = new Map();
/** One repeat of the band as a picture: threads turned over each other in pairs, a cord at either side. */
export function band(tint, { dyes, figure }, night) {
  const key = [...dyes, figure, night].join(); if (woven.has(key)) return woven.get(key);
  const cell = 2, rows = 24, step = 4, W = 20, H = rows * step, by = 3, canvas = document.createElement('canvas'); canvas.width = W * by; canvas.height = H * by;
  const c = canvas.getContext('2d', { willReadFrequently: true }); c.scale(by, by); c.lineCap = 'round';
  const lift = (dye) => night && dye === 'ink' ? .26 : 0;
  c.fillStyle = tint(dyes[0], .1 + lift(dyes[0])); c.fillRect(0, 0, W, H);
  for (let r = -1; r <= rows; r++) for (let i = 0; i < 8; i++) {
    const half = i < 4 ? 3 - i : i - 4, on = FIGURES[figure](half, (r + rows) % rows), dye = dyes[on ? 1 : 0], x = 2 + i * cell, y = r * step, way = i < 4 ? 1 : -1;
    for (const [off, tone, wide] of [[0, on ? .5 : .32, 1.9], [-.3, on ? .74 : .5, .7]]) { c.strokeStyle = tint(dye, tone + lift(dye)); c.lineWidth = wide; c.beginPath(); c.moveTo(x + (way > 0 ? .4 : 1.6), y + 3.4 + off); c.lineTo(x + (way > 0 ? 1.6 : .4), y + .6 + off); c.stroke(); }
  }
  for (const x of [1, W - 1]) for (let y = -step; y < H + step; y += step / 2) { c.strokeStyle = tint(dyes[1], (y / step) % 1 ? .34 : .6); c.lineWidth = 1.2; c.beginPath(); c.moveTo(x - .6, y + 1.7); c.lineTo(x + .6, y); c.stroke(); }
  const url = `url("${canvas.toDataURL()}")`; woven.set(key, url); return url;
}
