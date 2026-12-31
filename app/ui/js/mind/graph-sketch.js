/* What stands where a graph will be until it has been drawn for the first time: your books in light pencil, in the shape that
   graph gives them, all there at once. From then on its last picture stands there (first-sight.js). */
import { called } from '../byline.js';

const MOST = 14, // books; more would only be small
  NS = 'http://www.w3.org/2000/svg';
const round = v => Math.round(v * 10) / 10;
const dice = id => {
  let s = 7;
  for (const c of id) s = (s * 31 + c.charCodeAt(0)) >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
};
const el = (tag, attrs = {}, ...inside) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  e.append(...inside);
  return e;
};
const line = (points, closed = false) => 'M' + points.map(p => p.map(round).join()).join('L') + (closed ? 'Z' : '');
/** A line through all of them without a corner. */
const smooth = points => {
  const at = i => points[(i + points.length) % points.length],
    mid = i => [(at(i)[0] + at(i + 1)[0]) / 2, (at(i)[1] + at(i + 1)[1]) / 2].map(round).join();
  return `M${mid(-1)}` + points.map((p, i) => `Q${p.map(round).join()} ${mid(i)}`).join('') + 'Z';
};
const around = (x, y, r, n, how) => Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * 2 * Math.PI) * r * how(i), y + Math.sin((i / n) * 2 * Math.PI) * r * how(i)]);

const lettersOf = r => Math.round(Math.max(13, Math.min(26, r * 0.3)));
/** A title in lines of about so many letters. */
export const inLines = (title, most = 18) =>
  title.split(/\s+/).reduce((all, word) => (all.length && (all.at(-1) + ' ' + word).length <= most ? [...all.slice(0, -1), all.at(-1) + ' ' + word] : [...all, word]), []);

/** Where each of the books lies in the space w × h around (x, y), the first in the middle: [{ x, y, r, lines, letters }].
    None lies on another, nor on its name. */
export function laid(books, { x, y, w, h }) {
  const total = books.reduce((s, b) => s + b.size, 0) || 1,
    unit = Math.sqrt((0.2 * w * h) / Math.PI / total);
  const all = books.map((b, i) => {
    const far = Math.sqrt(i / books.length) * 0.9,
      r = Math.max(18, Math.min(h * 0.24, unit * Math.sqrt(b.size))),
      lines = inLines(b.title),
      letters = lettersOf(r);
    return {
      x: x + Math.cos(i * 2.4 + 0.5) * far * (w / 2),
      y: y + Math.sin(i * 2.4 + 0.5) * far * (h / 2),
      r,
      lines,
      letters,
      half: Math.max(r, Math.max(...lines.map(l => l.length)) * letters * 0.26) + 8,
      foot: r + letters * (0.6 + 1.1 * lines.length) + 8,
    };
  });
  for (let turn = 0; turn < 160; turn++) {
    all.forEach((a, i) =>
      all.slice(i + 1).forEach(b => {
        const over = a.half + b.half - Math.abs(b.x - a.x),
          deep = b.y >= a.y ? a.foot + b.r + 8 - (b.y - a.y) : b.foot + a.r + 8 - (a.y - b.y);
        if (over <= 0 || deep <= 0) return;
        if (over < deep) {
          const by = (Math.sign(b.x - a.x || 1) * over) / 2;
          ((a.x -= by), (b.x += by));
        } else {
          const by = ((b.y >= a.y ? 1 : -1) * deep) / 2;
          ((a.y -= by), (b.y += by));
        }
      }),
    );
    for (const o of all) {
      o.x = Math.max(x - w / 2 + o.half, Math.min(x + w / 2 - o.half, o.x));
      o.y = Math.max(y - h / 2 + o.r, Math.min(y + h / 2 - o.foot, o.y));
    }
  }
  // two or three lie about the middle too
  const middle = (from, to) => (Math.min(...all.map(from)) + Math.max(...all.map(to))) / 2,
    [aside, down] = all.length ? [x - middle(o => o.x - o.half, o => o.x + o.half), y - middle(o => o.y - o.r, o => o.y + o.foot)] : [0, 0];
  for (const o of all) ((o.x += aside), (o.y += down));
  return all;
}

const pencil = (d, attrs) => el('path', { d, ...attrs });
/* The lines are lighter, not see-through as a group: a browser without a graphics card tears a large group apart.
   frame(w, h): what is always there, and the space the books have in it. book(o, roll): the marks of one. */
const FORMS = {
  celestial: {
    frame(w, h) {
      const x = w / 2, y = h / 2, R = Math.min(w, h) * 0.46, g = el('g', { 'stroke-opacity': 0.6 });
      for (const [r, wide] of [[1, 1.6], [0.965, 0.6], [0.72, 0.4], [0.48, 0.4], [0.24, 0.4]]) g.append(el('circle', { cx: x, cy: y, r: R * r, 'stroke-width': wide }));
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), from = i % 6 ? 0.24 : 0;
        g.append(pencil(line([[x + c * R * from, y + s * R * from], [x + c * R * 0.965, y + s * R * 0.965]]), { 'stroke-width': 0.35 }));
      }
      return { marks: g, x, y, w: R * 1.62, h: R * 1.56 };
    },
    book({ x, y, r }, roll) {
      const stars = around(x, y, r, Math.max(4, Math.min(9, Math.round(r / 9))), () => 0.35 + roll() * 0.65);
      return [pencil(line(stars), { 'stroke-width': 0.7 }), ...stars.map(([a, b]) => el('circle', { cx: round(a), cy: round(b), r: round(1.4 + roll() * 2.2), fill: 'currentColor', stroke: 'none' }))];
    },
  },
  cloisonne: {
    frame: (w, h) => ({ marks: el('rect', { x: w * 0.03, y: h * 0.035, width: w * 0.94, height: h * 0.93, 'stroke-width': 1.4, 'stroke-opacity': 0.6 }), x: w / 2, y: h / 2, w: w * 0.84, h: h * 0.86 }),
    book({ x, y, r }, roll) {
      const n = Math.max(6, Math.round(r / 9)), rim = around(x, y, r, n, () => 0.9 + roll() * 0.16), out = [pencil(line(rim, true), { 'stroke-width': 2 })];
      // panes, ring within ring, each corner of one led to the next
      for (let k = 1, last = rim; k * 22 < r; k++) {
        const next = around(x, y, r - k * 22, n, () => 0.92 + roll() * 0.16);
        out.push(pencil(line(next, true) + last.map((p, i) => line([p, next[i]])).join(''), { 'stroke-width': 0.8 }));
        last = next;
      }
      return out;
    },
  },
  murmuration: {
    frame(w, h) {
      const at = h * 0.79, g = el('g', { 'stroke-opacity': 0.6 }, pencil(line([[0, at], [w, at]]), { 'stroke-width': 1.2 }));
      for (let i = 1; i < 7; i++) g.append(pencil(line([[w * (0.5 - 0.09 * i), at + i * i * h * 0.004 + 6], [w * (0.5 + 0.075 * i), at + i * i * h * 0.004 + 6]]), { 'stroke-width': 0.5 }));
      return { marks: g, x: w / 2, y: h * 0.41, w: w * 0.84, h: h * 0.66 };
    },
    book({ x, y, r }, roll) {
      const lean = roll() * 1.6 - 0.8, c = Math.cos(lean), s = Math.sin(lean), dots = [];
      for (let i = 0, n = Math.round(r * 3.2); i < n; i++) {
        const t = roll() * 2 - 1, wide = (1 - t * t) * 0.42 * (roll() + roll() - 1), bow = 0.3 * t * t - 0.12;
        const a = x + (t * c - (wide + bow) * s) * r * 1.1, b = y + (t * s + (wide + bow) * c) * r * 1.1;
        dots.push(`M${round(a)},${round(b)}l${round(1 + roll() * 2)},${round(roll() * 1.6 - 0.8)}`);
      }
      return [pencil(dots.join(''), { 'stroke-width': 1.1, 'stroke-opacity': 0.85 })];
    },
  },
  pixelfield: {
    frame: (w, h) => ({ marks: el('g'), x: w / 2, y: h / 2, w: w * 0.86, h: h * 0.86 }),
    book({ x, y, r }, roll) {
      const form = Array.from({ length: 11 }, () => 0.82 + roll() * 0.3), steps = Math.max(2, Math.min(6, Math.round(r / 13)));
      return Array.from({ length: steps }, (_, k) =>
        pencil(smooth(around(x, y - k * r * 0.13, r * (1 - (k / steps) * 0.86), 11, i => form[i])), { 'stroke-width': k ? 0.9 : 0.7, 'stroke-dasharray': k ? 'none' : '1.5 3' }),
      );
    },
  },
  planet: {
    frame(w, h) {
      const x = w / 2, y = h * 0.505, R = Math.min(w, h) * 0.415, g = el('g', { 'stroke-opacity': 0.6 }, el('circle', { cx: x, cy: y, r: R, 'stroke-width': 1.6 }));
      for (const t of [0.34, 0.72]) g.append(el('ellipse', { cx: x, cy: y, rx: R * t, ry: R, 'stroke-width': 0.4 }), ...[-1, 1].map(s => pencil(`M${round(x - R * Math.sqrt(1 - t * t))},${round(y + s * R * t)}Q${x},${round(y + s * R * t + R * 0.14)} ${round(x + R * Math.sqrt(1 - t * t))},${round(y + s * R * t)}`, { 'stroke-width': 0.4 })));
      return { marks: g, x, y, w: R * 1.5, h: R * 1.6 };
    },
    book({ x, y, r }, roll) {
      const form = Array.from({ length: 9 }, () => 0.72 + roll() * 0.42);
      return [1, 0.66, 0.34].map((k, i) => pencil(smooth(around(x, y, r * k, 9, j => form[j])), { 'stroke-width': i ? 0.6 : 1.1 }));
    },
  },
};

/** The sketch, w × h. books: [{ id, title, size }]. Returns null if this graph has no book-based sketch form (never falls back to Planet's globe). */
export function sketch(graph, books, w, h) {
  const form = FORMS[graph];
  if (!form || !books?.length) return null;
  const room = form.frame(w, h),
    some = [...books].sort((a, b) => b.size - a.size || (a.id < b.id ? -1 : 1)).slice(0, MOST),
    spots = laid(some, room);
  const svg = el('svg', { class: 'gv-sketch', 'data-graph': graph, viewBox: `0 0 ${w} ${h}`, fill: 'none', stroke: 'currentColor', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, room.marks);
  some.forEach((b, i) => {
    const o = spots[i],
      hit = el('circle', { cx: round(o.x), cy: round(o.y), r: round(Math.max(o.r, 20)), fill: 'transparent', stroke: 'none' }),
      name = el('text', { 'text-anchor': 'middle', 'font-size': o.letters, fill: 'currentColor', stroke: 'none' });
    o.lines.forEach((words, k) => name.append(el('tspan', { x: round(o.x), y: round(o.y + o.r + o.letters * (1.25 + k * 1.1)) }, words)));
    svg.append(el('g', { class: 'gv-hit', 'data-id': b.id }, hit, ...form.book(o, dice(b.id)), name));
  });
  return svg;
}

/** The Atlas in pencil: its lands and their names at their real places, framed with the same viewport math,
    font-size cap, and coast scale as live Atlas so nothing moves or grows when the graph takes over.
    lands: [{ id, name, depth?, parentId?, settled?, x, y, r, inner?, em?, minX?, minY?, maxX?, maxY?, count?, wide?, tx?, ty? }].
    Returns null when no layout is known yet. */
export function sketchAtlas(lands, w, h, { bottom = 64 } = {}) {
  if (!Array.isArray(lands) || !lands.length || !(w > 0 && h > 0)) return null;
  const foot = Math.max(0, Math.min(h * 0.3, Number(bottom) || 0));
  const free = { x: 28, y: 26, w: Math.max(80, w - 56), h: Math.max(80, h - foot - 52) };
  const unit = Math.max(1, Math.min(1.35, h / 950));
  const items = lands
    .filter(l => l && Number.isFinite(l.x) && Number.isFinite(l.y))
    .map(l => {
      const depth = Number(l.depth) || 0;
      const settled = l.settled !== false;
      const r = Math.max(16, Number.isFinite(l.r) ? l.r : 60);
      const minX = settled && Number.isFinite(l.minX) ? l.minX : l.x - r;
      const maxX = settled && Number.isFinite(l.maxX) ? l.maxX : l.x + r;
      const minY = settled && Number.isFinite(l.minY) ? l.minY : l.y - r;
      const maxY = settled && Number.isFinite(l.maxY) ? l.maxY : l.y + r;
      const count = Math.max(1, Number(l.count) || 1);
      const shore = depth ? 10 : Math.max(22, Math.min(58, 16 + Math.sqrt(count) * 9));
      const coast = depth ? 8 : Math.max(20, Math.min(54, 14 + Math.sqrt(count) * 8.2));
      const name = String(l.name || '');
      const wide = Number.isFinite(l.wide) && l.wide > 0 ? l.wide : 0.56 * Math.max(3, name.length);
      return {
        id: String(l.id || ''),
        name,
        depth,
        parentId: l.parentId || null,
        settled,
        x: l.x,
        y: l.y,
        r,
        inner: Math.max(14, Number.isFinite(l.inner) ? l.inner : r * 0.72),
        em: Number.isFinite(l.em) ? l.em : Math.max(14, r * 0.2),
        minX,
        maxX,
        minY,
        maxY,
        count,
        shore,
        coast,
        wide,
        side: l.side || 'top',
      };
    });
  if (!items.length) return null;
  const topItems = items.filter(o => o.depth === 0);
  const frameItems = topItems.length ? topItems : items;
  const labelWorldPos = (o, px, k) => {
    const tw = o.name ? (o.wide * px) / k : 0;
    const midX = (o.minX + o.maxX) / 2;
    const midY = (o.minY + o.maxY) / 2;
    if (o.side === 'bottom') return { tx: midX, ty: o.maxY + o.shore + (px * 0.55) / k, tw };
    if (o.side === 'right') return { tx: o.maxX + o.shore + tw / 2, ty: midY, tw };
    if (o.side === 'left') return { tx: o.minX - o.shore - tw / 2, ty: midY, tw };
    return { tx: midX, ty: o.minY - o.shore - (px * 0.55) / k, tw };
  };

  // Match Atlas whole_() framing (three iterations as title world-height depends on zoom).
  let cx = 0, cy = 0, k = 0.6;
  for (let turn = 0; turn < 3; turn++) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const o of frameItems) {
      const px = o.name ? Math.max(14 * unit, Math.min(Math.min(o.em, (1.7 * o.inner) / o.wide) * k, 92)) : 0;
      const { tx, ty, tw } = labelWorldPos(o, px, k);
      l = Math.min(l, o.minX - 55, tx - tw / 2);
      r = Math.max(r, o.maxX + 55, tx + tw / 2);
      t = Math.min(t, o.minY - 55, o.name ? ty - (px * 0.6) / k : Infinity);
      b = Math.max(b, o.maxY + 55, o.name ? ty + (px * 0.6) / k : -Infinity);
    }
    if (l <= r && t <= b) {
      k = Math.max(0.02, Math.min(3.2, Math.min(free.w / (r - l + 1), free.h / (b - t + 1))));
      cx = (l + r) / 2 + (w / 2 - free.x - free.w / 2) / k;
      cy = (t + b) / 2 + (h / 2 - free.y - free.h / 2) / k;
    }
  }

  const X = wx => (wx - cx) * k + w / 2;
  const Y = wy => (wy - cy) * k + h / 2;
  const svg = el('svg', {
    class: 'gv-sketch',
    'data-graph': 'atlas',
    viewBox: `0 0 ${w} ${h}`,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  });
  const placed = [];
  const overlaps = box => placed.some(b => box[0] < b[2] + 6 && box[2] + 6 > b[0] && box[1] < b[3] + 4 && box[3] + 4 > b[1]);

  // Draw top-level lands first (largest first), then nested child lands inside them.
  const ordered = [...items].sort((a, b) => a.depth - b.depth || b.count - a.count || (a.id < b.id ? -1 : 1));
  for (const o of ordered) {
    if (!o.name) continue;
    const roll = dice(o.id || o.name || 'land');
    const nested = o.depth > 0;
    const sx = o.settled ? X((o.minX + o.maxX) / 2) : X(o.x);
    const sy = o.settled ? Y((o.minY + o.maxY) / 2) : Y(o.y);
    const rx = o.settled
      ? Math.max(12, ((o.maxX - o.minX) / 2 + o.coast) * k)
      : Math.max(10, o.r * k);
    const ry = o.settled
      ? Math.max(12, ((o.maxY - o.minY) / 2 + o.coast) * k)
      : Math.max(10, o.r * k);
    if (sx + rx < -20 || sx - rx > w + 20 || sy + ry < -20 || sy - ry > h + 20) continue;
    if (nested && Math.min(rx, ry) < 10) continue;

    // Gentle cartographic shore contour matching the live Atlas coast radius (no jump when live Atlas arrives).
    const pts = Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2;
      const wav = 0.96 + roll() * 0.08;
      return [sx + Math.cos(a) * rx * wav, sy + Math.sin(a) * ry * wav];
    });
    const innerPts = pts.map(([px, py]) => [sx + (px - sx) * 0.66, sy + (py - sy) * 0.66]);
    const g = el('g', { class: 'gv-hit', 'data-land': o.id, ...(nested ? { 'data-depth': String(o.depth) } : {}) });
    g.append(
      pencil(smooth(pts), { 'stroke-width': nested ? 0.85 : 1.1, 'stroke-opacity': nested ? 0.34 : 0.52, fill: 'transparent' }),
    );
    if (!nested) {
      g.append(pencil(smooth(innerPts), { 'stroke-width': 0.55, 'stroke-opacity': 0.24 }));
    }
    if (o.settled) {
      const dots = nested
        ? Math.min(6, Math.max(2, Math.round(Math.sqrt(o.count))))
        : Math.min(14, Math.max(2, Math.round(Math.sqrt(o.count) * 1.6)));
      for (let d = 0; d < dots; d++) {
        const a = d * 2.399963 + roll() * 0.4;
        const f = dots === 1 ? 0 : Math.sqrt((d + 0.5) / dots) * 0.56;
        g.append(el('circle', {
          cx: round(sx + Math.cos(a) * rx * f),
          cy: round(sy + Math.sin(a) * ry * f),
          r: round(1.1 + (d === 0 ? 0.8 : roll() * 0.7)),
          fill: 'currentColor',
          'fill-opacity': nested ? 0.28 : 0.42,
          stroke: 'none',
        }));
      }
    }

    const showNestedName = !nested || (Math.min(rx, ry) > 24);
    if (o.name && showNestedName) {
      const least = (nested ? 11.5 : 14) * unit;
      const px = Math.round(Math.max(least, Math.min(Math.min(o.em, (1.7 * o.inner) / o.wide) * k, 92)));
      const estW = o.wide * px;
      const wp = labelWorldPos(o, px, k);
      const rawTx = o.settled ? X(wp.tx) : sx;
      const rawTy = o.settled ? Y(wp.ty) : sy - ry - px * 0.55;
      const tx = Math.max(10 + estW / 2, Math.min(w - 10 - estW / 2, rawTx));
      const ty = Math.max(10 + px * 0.6, Math.min(h - foot - 10 - px * 0.4, rawTy));
      const box = [tx - estW / 2, ty - px * 0.6, tx + estW / 2, ty + px * 0.5];
      if (!overlaps(box)) {
        placed.push(box);
        const small = px < 19;
        const name = el('text', {
          x: round(tx),
          y: round(ty),
          'text-anchor': 'middle',
          'dominant-baseline': 'middle',
          'font-size': px,
          'font-family': small ? 'var(--f-you, serif)' : 'var(--f-display, serif)',
          'letter-spacing': nested ? '0.02em' : '0.09em',
          fill: 'currentColor',
          'fill-opacity': nested ? 0.72 : 0.92,
          stroke: 'none',
        }, o.name);
        g.append(name);
      }
    }
    svg.append(g);
  }
  return svg.childNodes.length ? svg : null;
}
/** Your books as far as they are known without asking: how large one is goes by its chapters. */
export function booksOf(A) {
  const many = new Map();
  for (const t of A.texts || []) many.set(t.workId, (many.get(t.workId) || 0) + 1);
  return (A.works || []).map(w => ({ id: w.id, title: called(w), size: Math.max(1, many.get(w.id) || 1) }));
}
