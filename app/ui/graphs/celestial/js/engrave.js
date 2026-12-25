// engrave.js — which figure a constellation is, where its stars stand on it, and the plate all the figures are cut into.
import { FIGURES } from './figures.js';

export const EXT = 1.55, ACROSS = 6, TILE = 384;     // a figure lies in a tile this much larger than itself; so many tiles in a row
const NAMES = Object.keys(FIGURES), MASK = 64;
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };

/** A figure for each: the one its title asks for, and for the others any that nobody has yet. A title has the same one as long as
    no other wants it. ids: what a cluster is called in the archive; yours have their own. */
export function figuresFor(titles, ids = []) {
  const got = titles.map(() => null), left = new Set(NAMES);
  const give = (k, name) => { got[k] = name; left.delete(name); if (!left.size) NAMES.forEach((n) => left.add(n)); };
  titles.forEach((_, k) => { if (/^c-manuscripts/.test(ids[k])) give(k, 'quill'); else if (/^c-memory/.test(ids[k])) give(k, 'lantern'); });
  titles.forEach((t, k) => { if (got[k]) return; let best = null, at = Infinity; for (const n of left) { const m = FIGURES[n].of.exec(t); if (m && m.index < at) { best = n; at = m.index; } } if (best) give(k, best); });
  titles.forEach((t, k) => { if (got[k]) return; const list = NAMES.filter((n) => left.has(n)); give(k, list[hash(t) % list.length]); });
  return got;
}
const paths = new Map();
const path = (name, what) => { const key = name + what; if (!paths.has(key)) paths.set(key, new Path2D(FIGURES[name][what])); return paths.get(key); };

/** What each figure covers: the places inside it, as [x, y] with y upwards, from -1 to 1; and whether one is in it, or as near
    as `by`. */
export function insides(names) {
  const kinds = [...new Set(names)], c = document.createElement('canvas'); c.width = MASK * kinds.length; c.height = MASK;
  const pen = c.getContext('2d', { willReadFrequently: true });
  kinds.forEach((name, k) => { pen.setTransform(MASK / 200, 0, 0, MASK / 200, MASK * (k + 0.5), MASK / 2); pen.fill(path(name, 'body'), 'evenodd'); });
  const { data } = pen.getImageData(0, 0, c.width, c.height), all = {};
  kinds.forEach((name, k) => {
    const list = [], full = new Uint8Array(MASK * MASK);
    for (let j = 0; j < MASK; j++) for (let i = 0; i < MASK; i++) if (data[4 * (j * c.width + k * MASK + i) + 3] > 200) { full[j * MASK + i] = 1; list.push([(i + 0.5) / MASK * 2 - 1, 1 - (j + 0.5) / MASK * 2]); }
    const at = (x, y) => { const i = Math.floor((x + 1) / 2 * MASK), j = Math.floor((1 - y) / 2 * MASK); return i >= 0 && j >= 0 && i < MASK && j < MASK && full[j * MASK + i]; };
    all[name] = { list: list.length ? list : [[0, 0]], holds: (x, y, by = 0) => !!(at(x, y) || (by && (at(x - by, y) || at(x + by, y) || at(x, y - by) || at(x, y + by)))) };
  });
  return all;
}

/** All the figures cut into one plate. Red: the body, its edge at one half. Green: how deep one is inside it, for the shading.
    Blue: the lines cut into it, 1 in the middle of a line and nothing three points beside it. The plate lies with its head down,
    as the graph counts upwards. */
export function plateOfFigures(names, flips) {
  const rows = Math.max(1, Math.ceil(names.length / ACROSS)), c = document.createElement('canvas'); c.width = ACROSS * TILE; c.height = rows * TILE;
  const pen = c.getContext('2d'), k = TILE / 2 / EXT / 100, soft = 'filter' in pen;
  pen.fillStyle = '#000'; pen.fillRect(0, 0, c.width, c.height); pen.globalCompositeOperation = 'lighter'; pen.lineJoin = pen.lineCap = 'round';
  names.forEach((name, q) => {
    const x = (q % ACROSS + 0.5) * TILE, y = (Math.floor(q / ACROSS) + 0.5) * TILE;
    pen.setTransform(flips[q] ? -k : k, 0, 0, -k, x, y);
    if (soft) pen.filter = 'blur(1.6px)'; pen.fillStyle = '#f00'; pen.fill(path(name, 'body'), 'evenodd');
    if (soft) pen.filter = 'blur(13px)'; pen.fillStyle = '#0f0'; pen.fill(path(name, 'body'), 'evenodd');
    if (soft) pen.filter = 'none'; pen.strokeStyle = 'rgb(0,0,43)';
    for (let w = 1; w <= 6; w++) { pen.lineWidth = w / k; pen.stroke(path(name, 'lines')); }
  });
  return { canvas: c, W: c.width, H: c.height, rows };
}
export const anchors = (name) => FIGURES[name].stars;
