/* What stands where a graph will be until it has been drawn for the first time: your books, the large ones first, in light
   pencil and in the shape that graph gives them. From then on its last picture stands there (first-sight.js). */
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
/* frame(w, h): what is always there, and the space the books have in it. book(o, roll): the marks of one. */
const FORMS = {
  celestial: {
    frame(w, h) {
      const x = w / 2, y = h / 2, R = Math.min(w, h) * 0.46, g = el('g', { opacity: 0.6 });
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
    frame: (w, h) => ({ marks: el('rect', { x: w * 0.03, y: h * 0.035, width: w * 0.94, height: h * 0.93, 'stroke-width': 1.4, opacity: 0.6 }), x: w / 2, y: h / 2, w: w * 0.84, h: h * 0.86 }),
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
      const at = h * 0.79, g = el('g', { opacity: 0.6 }, pencil(line([[0, at], [w, at]]), { 'stroke-width': 1.2 }));
      for (let i = 1; i < 7; i++) g.append(pencil(line([[w * (0.5 - 0.09 * i), at + i * i * h * 0.004 + 6], [w * (0.5 + 0.075 * i), at + i * i * h * 0.004 + 6]]), { 'stroke-width': 0.5 }));
      return { marks: g, x: w / 2, y: h * 0.41, w: w * 0.84, h: h * 0.66 };
    },
    book({ x, y, r }, roll) {
      const lean = roll() * 1.6 - 0.8, c = Math.cos(lean), s = Math.sin(lean), dots = [];
      for (let i = 0, n = Math.round(r * 3.2); i < n; i++) {
        const t = roll() * 2 - 1, wide = (1 - t * t) * 0.42 * (roll() + roll() - 1), bow = 0.3 * t * t - 0.12;
        const a = x + (t * c - (wide + bow) * s) * r * 1.25, b = y + (t * s + (wide + bow) * c) * r * 1.25;
        dots.push(`M${round(a)},${round(b)}l${round(1 + roll() * 2)},${round(roll() * 1.6 - 0.8)}`);
      }
      return [pencil(dots.join(''), { 'stroke-width': 1.1, opacity: 0.85 })];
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
      const x = w / 2, y = h * 0.505, R = Math.min(w, h) * 0.415, g = el('g', { opacity: 0.6 }, el('circle', { cx: x, cy: y, r: R, 'stroke-width': 1.6 }));
      for (const t of [0.34, 0.72]) g.append(el('ellipse', { cx: x, cy: y, rx: R * t, ry: R, 'stroke-width': 0.4 }), ...[-1, 1].map(s => pencil(`M${round(x - R * Math.sqrt(1 - t * t))},${round(y + s * R * t)}Q${x},${round(y + s * R * t + R * 0.14)} ${round(x + R * Math.sqrt(1 - t * t))},${round(y + s * R * t)}`, { 'stroke-width': 0.4 })));
      return { marks: g, x, y, w: R * 1.5, h: R * 1.6 };
    },
    book({ x, y, r }, roll) {
      const form = Array.from({ length: 9 }, () => 0.72 + roll() * 0.42);
      return [1, 0.66, 0.34].map((k, i) => pencil(smooth(around(x, y, r * k, 9, j => form[j])), { 'stroke-width': i ? 0.6 : 1.1 }));
    },
  },
};

/** The sketch, w × h. books: [{ id, title, size }]. */
export function sketch(graph, books, w, h, { still = false } = {}) {
  const form = FORMS[graph] || FORMS.planet,
    room = form.frame(w, h),
    some = [...books].sort((a, b) => b.size - a.size || (a.id < b.id ? -1 : 1)).slice(0, MOST),
    spots = laid(some, room);
  const svg = el('svg', { class: 'gv-sketch', viewBox: `0 0 ${w} ${h}`, fill: 'none', stroke: 'currentColor', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, room.marks);
  some.forEach((b, i) => {
    const o = spots[i],
      name = el('text', { 'text-anchor': 'middle', 'font-size': o.letters, fill: 'currentColor', stroke: 'none' });
    o.lines.forEach((words, k) => name.append(el('tspan', { x: round(o.x), y: round(o.y + o.r + o.letters * (1.25 + k * 1.1)) }, words)));
    const g = el('g', { 'data-id': b.id }, ...form.book(o, dice(b.id)), name);
    svg.append(g);
    if (!still && i) g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, delay: 70 * i, fill: 'backwards', easing: 'ease-out' });
  });
  return svg;
}
/** Your books as far as they are known without asking: how large one is goes by its chapters. */
export function booksOf(A) {
  const many = new Map();
  for (const t of A.texts || []) many.set(t.workId, (many.get(t.workId) || 0) + 1);
  return (A.works || []).map(w => ({ id: w.id, title: called(w), size: Math.max(1, many.get(w.id) || 1) }));
}
