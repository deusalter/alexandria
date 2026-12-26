/* An Excalidraw drawing, drawn here: the same shapes with the same unsteady hand, in the ink of the theme. It is only looked
   at, and its file is never written. What it holds is read in drawing-read.js. */
import { on } from '../bus.js';
import { h, shape } from '../dom.js';
import { leadsTo, readDrawing } from './drawing-read.js';

const PAD = 16;
const INK = /^#(?:0{3}|0{6}|1e1e1e|1b1b1f)(?:ff)?$|^black$/i;
const LEAF = /^#(?:f{3}|f{6})(?:ff)?$|^white$/i;
const NONE = /^transparent$|^#(?:[\da-f]{3}0|[\da-f]{6}00)$/i;
const COLOUR = /^#[\da-f]{3,8}$|^[a-z]+$|^(?:rgb|hsl|oklch)a?\([\d.,%/\s a-z-]*\)$/i; // and nothing that would fetch something
const FACES = { 2: 'plain', 3: 'code', 6: 'plain', 7: 'plain', 8: 'code', 9: 'plain' }; // the rest is written by hand

/** Always the same numbers for the same seed, so that a drawing stands still. */
const dice = seed => {
  let s = Math.abs(Math.trunc(seed)) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const n1 = v => Math.round(v * 10) / 10;
const at = ([x, y]) => n1(x) + ' ' + n1(y);
const far = ([a, b], [c, d]) => Math.hypot(c - a, d - b);

/* ---------- lines, as a hand draws them ---------- */
/** From one point to the next: straight, or a little bent and a little beside it. */
function stretch(a, b, rough, roll, off) {
  const long = far(a, b);
  if (!rough || long < 1) return `M${at(a)}L${at(b)}`;
  const by = Math.min(2, long / 10) * rough * off * (long < 200 ? 1 : long > 500 ? 0.4 : 1.4 - long / 500),
    j = ([x, y]) => [x + (roll() * 2 - 1) * by, y + (roll() * 2 - 1) * by],
    bend = ((roll() * 2 - 1) * rough * long) / 100,
    [nx, ny] = [(b[1] - a[1]) / long, (a[0] - b[0]) / long],
    along = t => j([a[0] + (b[0] - a[0]) * t + nx * bend, a[1] + (b[1] - a[1]) * t + ny * bend]),
    t = 0.2 + roll() * 0.2;
  return `M${at(j(a))}C${at(along(t))} ${at(along(2 * t))} ${at(j(b))}`;
}
/** A soft line through all the points. */
function through(points, closed) {
  if (points.length < 3) return `M${at(points[0])}L${at(points.at(-1))}`;
  const p = i => (closed ? points[(i + points.length) % points.length] : points[Math.max(0, Math.min(points.length - 1, i))]);
  let d = 'M' + at(points[0]);
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const [a, b, c, e] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
    d += `C${at([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6])} ${at([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6])} ${at(c)}`;
  }
  return d;
}
const shaken = (points, by, roll) => points.map(([x, y]) => [x + (roll() * 2 - 1) * by, y + (roll() * 2 - 1) * by]);

/** How round the corners of it are. */
function corner(e) {
  if (!e.roundness) return 0;
  const small = Math.min(Math.abs(e.width), Math.abs(e.height));
  return e.roundness.type === 3 && small > 128 ? e.roundness.value || 32 : small * 0.25;
}
/** The corners of a shape, one after the other. */
const cornersOf = e =>
  e.type === 'diamond'
    ? [[e.width / 2, 0], [e.width, e.height / 2], [e.width / 2, e.height], [0, e.height / 2]]
    : [[0, 0], [e.width, 0], [e.width, e.height], [0, e.height]];
/** Its sides, each drawn on its own, with round corners between them when it has some. */
function sides(corners, r, rough, roll, off) {
  const out = [],
    count = corners.length,
    cut = corners.map((c, i) => {
      const [before, after] = [corners[(i + count - 1) % count], corners[(i + 1) % count]],
        to = q => {
          const long = far(c, q) || 1,
            k = Math.min(r, long / 2) / long;
          return [c[0] + (q[0] - c[0]) * k, c[1] + (q[1] - c[1]) * k];
        };
      return { in: to(before), out: to(after) };
    });
  corners.forEach((c, i) => {
    if (r) out.push(`M${at(cut[i].in)}Q${at(c)} ${at(cut[i].out)}`);
    out.push(stretch(cut[i].out, cut[(i + 1) % count].in, rough, roll, off));
  });
  return out.join('');
}
/** The exact outline of it, for its colour and to cut by. */
function outline(e) {
  if (e.type === 'ellipse') {
    const [a, b] = [Math.abs(e.width) / 2, Math.abs(e.height) / 2];
    return `M0 ${n1(b)}A${n1(a)} ${n1(b)} 0 1 1 ${n1(2 * a)} ${n1(b)}A${n1(a)} ${n1(b)} 0 1 1 0 ${n1(b)}Z`;
  }
  if (e.points) return (e.roundness ? through(e.points) : 'M' + e.points.map(at).join('L')) + 'Z';
  const corners = cornersOf(e),
    r = corner(e);
  if (!r) return 'M' + corners.map(at).join('L') + 'Z';
  return sides(corners, r, 0, null, 1).replace(/(?!^)M[\d.-]+ [\d.-]+(?=[LQ])/g, '') + 'Z';
}
/** The line of it by hand, drawn over twice as one does. */
function lineOf(e, roll) {
  const rough = Math.max(0, Math.min(3, e.roughness ?? 1)),
    twice = rough && (e.strokeStyle || 'solid') === 'solid' ? [1, 0.5] : [rough ? 1 : 0];
  return twice
    .map(off => {
      const by = rough * 0.9 * (off || 1);
      if (e.type === 'ellipse') {
        const [a, b] = [Math.abs(e.width) / 2, Math.abs(e.height) / 2];
        if (!rough) return outline(e);
        const count = Math.max(8, Math.min(28, Math.round(Math.sqrt(a + b) * 1.1))),
          turn = roll() * 6.28,
          some = Math.min(by, Math.min(a, b) / 8);
        // It ends a little after where it began.
        const ring = shaken(Array.from({ length: count + 2 }, (_, i) => [a + Math.cos(turn + (i / count) * 6.2832) * a, b + Math.sin(turn + (i / count) * 6.2832) * b]), some, roll);
        return through(ring);
      }
      if (e.points) {
        if (e.roundness && e.points.length > 2 && !e.elbowed) return through(rough ? shaken(e.points, by, roll) : e.points);
        if (e.elbowed) return elbow(e.points);
        return e.points.slice(1).map((p, i) => stretch(e.points[i], p, rough, roll, off || 1)).join('');
      }
      return sides(cornersOf(e), corner(e), rough, roll, off || 1);
    })
    .join('');
}
/** An arrow that goes round corners. */
function elbow(points) {
  let d = 'M' + at(points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]],
      r = Math.min(16, far(a, b) / 2, far(b, c) / 2),
      to = q => {
        const k = r / (far(b, q) || 1);
        return [b[0] + (q[0] - b[0]) * k, b[1] + (q[1] - b[1]) * k];
      };
    d += `L${at(to(a))}Q${at(b)} ${at(to(c))}`;
  }
  return d + 'L' + at(points.at(-1));
}

/** The head of an arrow at one of its ends: { d, full } */
function headAt(e, start) {
  const kind = start ? e.startArrowhead : e.endArrowhead,
    points = start ? [...e.points].reverse() : e.points;
  if (!kind || points.length < 2) return null;
  const tip = points.at(-1),
    long = far(points.at(-2), tip),
    // A bent line comes in from where it was a moment before, not from its last corner.
    [a, b] = [points.at(-3), points.at(-2)],
    from = e.roundness && !e.elbowed && a ? [b[0] + (tip[0] - a[0]) / 12, b[1] + (tip[1] - a[1]) / 12] : b,
    way = Math.atan2(tip[1] - from[1], tip[0] - from[0]),
    size = Math.min(kind === 'arrow' ? 30 : kind.startsWith('diamond') ? 12 : kind.startsWith('crowfoot') || kind.startsWith('cardinality') ? 20 : 15, long / 2),
    spread = kind === 'arrow' ? 20 : 25,
    by = (deg, s = size, p = tip) => [p[0] - Math.cos(way + (deg * Math.PI) / 180) * s, p[1] - Math.sin(way + (deg * Math.PI) / 180) * s],
    full = !/_outline$/.test(kind);
  if (kind === 'arrow') return { d: `M${at(by(-spread))}L${at(tip)}L${at(by(spread))}` };
  if (kind === 'bar') return { d: `M${at(by(-90, size / 2))}L${at(by(90, size / 2))}` };
  if (/^(?:dot|circle)/.test(kind)) {
    const r = size / 2.6 + (e.strokeWidth || 1) / 2,
      [x, y] = by(0, r);
    return { d: `M${n1(x - r)} ${n1(y)}a${n1(r)} ${n1(r)} 0 1 0 ${n1(2 * r)} 0a${n1(r)} ${n1(r)} 0 1 0 ${n1(-2 * r)} 0Z`, full };
  }
  if (kind.startsWith('diamond')) return { d: `M${at(tip)}L${at(by(-30, size))}L${at(by(0, size * 1.73))}L${at(by(30, size))}Z`, full };
  if (kind.startsWith('triangle')) return { d: `M${at(tip)}L${at(by(-spread))}L${at(by(spread))}Z`, full };
  const foot = by(0, size),
    side = d => [tip[0] + Math.cos(way + (d * Math.PI) / 2) * size * 0.45, tip[1] + Math.sin(way + (d * Math.PI) / 2) * size * 0.45],
    one = p => `M${at(by(-90, size * 0.45, p))}L${at(by(90, size * 0.45, p))}`;
  return { d: (/many/.test(kind) ? `M${at(side(-1))}L${at(foot)}L${at(side(1))}` : '') + (/one/.test(kind) ? one(by(0, size * (/many/.test(kind) ? 1.2 : 0.6))) : '') };
}

/** What was drawn with the pen: thin where it went fast, as wide as the pen where it went slowly. */
function pen(e) {
  const points = e.points || [];
  if (!points.length) return '';
  const wide = (e.strokeWidth || 1) * 4.25,
    felt = !e.simulatePressure && e.pressures?.length ? e.pressures : null;
  if (points.length < 3 && points.every(p => far(p, points[0]) < 1)) {
    const r = n1(wide / 2.6);
    return `M${n1(points[0][0] - r)} ${n1(points[0][1])}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
  }
  const way = [points[0]];
  for (const p of points) if (far(p, way.at(-1)) > 0.6) way.push([way.at(-1)[0] + (p[0] - way.at(-1)[0]) * 0.6, way.at(-1)[1] + (p[1] - way.at(-1)[1]) * 0.6]);
  way.push(points.at(-1));
  let press = 0.35;
  const [left, right] = [[], []];
  way.forEach((p, i) => {
    const [a, b] = [way[Math.max(0, i - 1)], way[Math.min(way.length - 1, i + 1)]],
      long = far(a, b) || 1;
    press += ((felt ? felt[Math.min(felt.length - 1, Math.round((i / way.length) * felt.length))] : Math.max(0.2, 1 - far(a, p) / wide)) - press) * 0.28;
    const r = (wide / 2) * (0.4 + 0.6 * Math.min(1, press)) * Math.min(1, 0.35 + Math.min(i, way.length - 1 - i) / 4),
      [nx, ny] = [((b[1] - a[1]) / long) * r, ((a[0] - b[0]) / long) * r];
    left.push([p[0] + nx, p[1] + ny]);
    right.push([p[0] - nx, p[1] - ny]);
  });
  return through([...left, ...right.reverse()], true) + 'Z';
}

/* ---------- colours ---------- */
/** Black is the ink of the theme and white its leaf; any other colour is yours, by night a lighter one for lines and a darker one for grounds (mind.css). */
function dye(el, what, colour, ground = false) {
  const kind = what === 'fill' ? 'f' : 's';
  if (!COLOUR.test(colour || '') || NONE.test(colour)) return el.style.setProperty(what, 'none'), el;
  if (INK.test(colour)) return el.style.setProperty(what, 'var(--ink)'), el;
  if (LEAF.test(colour)) return el.style.setProperty(what, 'var(--leaf)'), el;
  el.style.removeProperty(what);
  el.style.setProperty('--x' + kind, colour);
  el.classList.add('x' + kind + (ground ? 'g' : ''));
  return el;
}
/** Is the page dark that it stands on? Read from its ink. */
function byNight(el) {
  const at = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  at.fillStyle = getComputedStyle(el).color;
  at.fillRect(0, 0, 1, 1);
  const [r, g, b] = at.getImageData(0, 0, 1, 1).data;
  return r * 0.3 + g * 0.59 + b * 0.11 > 128;
}
on('theme', () => requestAnimationFrame(() => document.querySelectorAll('.xd').forEach(el => el.light?.())));

/* ---------- the whole of it ---------- */
/** Where it lies seen from its own beginning: [left, top, right, bottom] */
function own(e) {
  if (!e.points?.length) return [0, 0, e.width, e.height];
  const [xs, ys] = [0, 1].map(k => e.points.map(p => p[k]));
  return [xs, ys].map(l => l.reduce((a, b) => Math.min(a, b))).concat([xs, ys].map(l => l.reduce((a, b) => Math.max(a, b))));
}
const middle = e => (([a, b, c, d]) => [(a + c) / 2, (b + d) / 2])(own(e));
/** Where it lies, turned as it is: [left, top, right, bottom] */
function reach(e) {
  const box = own(e),
    mid = middle(e),
    [cos, sin] = [Math.cos(e.angle), Math.sin(e.angle)],
    all = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => [e.x + mid[0] + (x - mid[0]) * cos - (y - mid[1]) * sin, e.y + mid[1] + (x - mid[0]) * sin + (y - mid[1]) * cos]);
  return [Math.min(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[0])), Math.max(...all.map(p => p[1]))];
}
const together = boxes => boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);
/** A part of it, as Obsidian names one: #^group=…, #^frame=…, #^area=…, or one thing by its name. */
function partOf(elements, name) {
  const [, kind, id] = /^\^?(?:(group|frame|clippedframe|area|taskbone)=)?([\w-]+)$/.exec(name || '') || [],
    one = id && elements.find(e => e.id === id || e.id.startsWith(id));
  if (!one) return null;
  const near = e => e === one || e.containerId === one.id || (one.groupIds?.length && e.groupIds?.includes(one.groupIds.at(-1))) || (/frame$/.test(kind || '') && e.frameId === one.id);
  return { only: kind === 'area' ? elements : elements.filter(near), box: together((kind === 'area' || /frame$/.test(kind || '') ? [one] : elements.filter(near)).map(reach)) };
}

let ids = 0;
const measure = document.createElement('canvas').getContext('2d');

/**
 * The drawing in a text, as an element, or null when it cannot be read.
 * picture(path): an <img> of a file; find(target): resolves to the path of the file that a link means, or null;
 * to(target): what a link leads to, { href, away } or null. part: only a part of it.
 */
export function drawing(text, { picture, find, to, part = null }) {
  const it = readDrawing(text);
  if (!it) return null;
  const { files, ground } = it,
    some = part && partOf(it.elements, part),
    elements = some?.only || it.elements;
  if (!elements.length) return { el: h('p', { class: 'md-embed-lost' }, 'Nothing is drawn on it.'), words: it.words, box: null };
  const box = some?.box || together(elements.map(reach)),
    [left, top] = [Math.floor(box[0] - PAD), Math.floor(box[1] - PAD)],
    [wide, high] = [Math.ceil(box[2] + PAD) - left, Math.ceil(box[3] + PAD) - top],
    svg = shape('svg', { viewBox: `${left} ${top} ${wide} ${high}`, role: 'img', 'aria-label': 'Drawing' }),
    defs = shape('defs'),
    byId = new Map(it.elements.map(e => [e.id, e])),
    mine = ++ids,
    lines = []; // the words, whose letters are fitted once their typeface is there
  let named = 0;
  const cut = d => {
    const id = `xd-${mine}-${++named}`,
      clip = shape('clipPath', { id });
    clip.append(shape('path', { d }));
    defs.append(clip);
    return `url(#${id})`;
  };
  const stroke = (el, e, width = e.strokeWidth || 1) => {
    dye(el, 'stroke', e.strokeColor || '#1e1e1e');
    el.style.fill = 'none';
    el.setAttribute('stroke-width', width);
    if (e.strokeStyle === 'dashed') el.setAttribute('stroke-dasharray', `8 ${8 + width}`);
    if (e.strokeStyle === 'dotted') el.setAttribute('stroke-dasharray', `1.5 ${6 + width}`);
    return el;
  };
  /** Its colour: all of it, or lines drawn across it. */
  const filled = (e, roll) => {
    const colour = e.backgroundColor;
    if (!colour || NONE.test(colour)) return [];
    const d = outline(e);
    if ((e.fillStyle || 'hachure') === 'solid') return [dye(shape('path', { d }), 'fill', colour, true)];
    const [x0, y0, x1, y1] = own(e),
      mid = middle(e),
      half = Math.hypot(x1 - x0, y1 - y0) / 2,
      gap = Math.max((e.strokeWidth || 1) * 4, half / 200),
      rough = Math.min(2, e.roughness ?? 1);
    let across = '';
    for (const deg of e.fillStyle === 'cross-hatch' ? [-41, 49] : [-41]) {
      const [cos, sin] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)],
        put = (u, v) => [mid[0] + u * cos - v * sin, mid[1] + u * sin + v * cos];
      let last = null;
      for (let v = -half; v <= half; v += gap) {
        const u = Math.sqrt(Math.max(0, half * half - v * v)),
          [a, b] = [put(-u, v), put(u, v + (roll() - 0.5) * rough)];
        across += stretch(a, b, Math.min(1, rough), roll, 0.6);
        if (e.fillStyle === 'zigzag' && last) across += `M${at(last)}L${at(a)}`;
        last = b;
      }
    }
    const el = dye(shape('path', { d: across, 'stroke-width': Math.max(0.5, (e.strokeWidth || 1) / 2) }), 'stroke', colour, true);
    el.style.fill = 'none';
    const inside = shape('g', { 'clip-path': cut(d) });
    inside.append(el);
    return [inside];
  };
  const written = e => {
    const size = e.fontSize || 20,
      face = FACES[e.fontFamily] || 'hand',
      tall = size * (e.lineHeight || 1.25),
      el = dye(shape('text', { class: 'xt ' + face, 'font-size': n1(size) }), 'fill', e.strokeColor || '#1e1e1e'),
      side = e.textAlign === 'center' ? 'middle' : e.textAlign === 'right' ? 'end' : 'start',
      x = side === 'middle' ? e.width / 2 : side === 'end' ? e.width : 0,
      rows = String(e.text || '').replace(/!?\[\[([^\]\n|]+)(?:\|([^\]\n]*))?\]\]/g, (_, target, said) => said || target).replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').split(/\r?\n/);
    if (e.fontFamily === 7) el.style.fontWeight = 700;
    rows.forEach((row, i) => el.append(Object.assign(shape('tspan', { x: n1(x), y: n1(i * tall + tall / 2 + size * 0.33) }), { textContent: row || ' ' })));
    el.setAttribute('text-anchor', side);
    el.setAttribute('direction', /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(rows.join(' ')) ? 'rtl' : 'ltr');
    lines.push({ el, rows, size, width: e.width });
    return [el];
  };
  const shown = e => {
    const file = files.get(e.fileId) || '',
      inside = shape('foreignObject', { width: Math.abs(e.width), height: Math.abs(e.height) }),
      room = h('div', { class: 'xd-file' }),
      [sx, sy] = Array.isArray(e.scale) ? e.scale : [1, 1],
      sum = /^\$\$([\s\S]*)\$\$/.exec(file),
      target = /\[\[([^\]|]+)/.exec(file)?.[1];
    if (sx < 0 || sy < 0) room.style.transform = `scale(${sx < 0 ? -1 : 1}, ${sy < 0 ? -1 : 1})`;
    if (sum) {
      const math = h('span', { class: 'md-math' }, sum[1].trim());
      room.append(math);
      import('./enhance.js').then(m => m.enhance(room)).catch(() => {});
    } else if (target)
      Promise.resolve(find(target)).then(path => {
        if (!path || !/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(path)) return room.append(h('span', { class: 'xd-lost' }, target.split('/').pop()));
        const img = picture(path);
        img.alt = path.split('/').pop();
        if (e.crop?.width) {
          const k = Math.abs(e.width) / e.crop.width;
          Object.assign(img.style, { position: 'absolute', maxWidth: 'none', width: e.crop.naturalWidth * k + 'px', height: e.crop.naturalHeight * k + 'px', left: -e.crop.x * k + 'px', top: -e.crop.y * k + 'px' });
        }
        room.append(img);
      });
    else room.append(h('span', { class: 'xd-lost' }, file.replace(/^https?:\/\//, '')));
    inside.append(room);
    return [inside];
  };
  const drawn = e => {
    const roll = dice(e.seed || 1),
      line = d => stroke(shape('path', { d }), e);
    if (e.type === 'text') return written(e);
    if (e.type === 'image') return shown(e);
    if (e.type === 'freedraw') return [dye(shape('path', { d: pen(e) }), 'fill', e.strokeColor || '#1e1e1e')];
    if (e.type === 'line' || e.type === 'arrow') {
      if (!e.points?.length) return [];
      const closed = e.type === 'line' && e.points.length > 2 && far(e.points[0], e.points.at(-1)) < 8,
        out = [...(closed ? filled(e, roll) : []), line(lineOf(e, roll))],
        said = e.boundElements?.map(b => byId.get(b.id)).find(b => b?.type === 'text');
      if (said) {
        // The line leaves room for the words on it.
        const id = `xd-${mine}-${++named}`,
          mask = shape('mask', { id, maskUnits: 'userSpaceOnUse', x: left - e.x, y: top - e.y, width: wide, height: high });
        mask.append(shape('rect', { x: left - e.x, y: top - e.y, width: wide, height: high, fill: '#fff' }), shape('rect', { x: said.x - e.x - 4, y: said.y - e.y, width: said.width + 8, height: said.height, fill: '#000' }));
        defs.append(mask);
        out.at(-1).setAttribute('mask', `url(#${id})`);
      }
      for (const start of e.type === 'arrow' ? [true, false] : []) {
        const head = headAt(e, start);
        if (!head) continue;
        const el = stroke(shape('path', { d: head.d }), { ...e, strokeStyle: 'solid' });
        if (head.full) dye(el, 'fill', e.strokeColor || '#1e1e1e');
        out.push(el);
      }
      return out;
    }
    if (e.type === 'frame' || e.type === 'magicframe') {
      const name = shape('text', { class: 'xt plain xd-frame-name', x: 2, y: -7, 'font-size': 14 });
      name.textContent = e.name || '';
      return [shape('rect', { class: 'xd-frame', width: e.width, height: e.height, rx: 8 }), name];
    }
    const out = [...filled(e, roll), line(lineOf(e, roll))];
    if (e.type === 'embeddable' || e.type === 'iframe') {
      const inside = shape('foreignObject', { width: e.width, height: e.height });
      inside.append(h('div', { class: 'xd-file' }, h('span', { class: 'xd-lost' }, String(e.link || '').replace(/^\[\[|\]\]$|^https?:\/\/(?:www\.)?/g, ''))));
      out.push(inside);
    }
    return out;
  };
  const frames = new Map();
  svg.append(defs);
  if (ground && !NONE.test(ground) && !LEAF.test(ground)) svg.append(dye(shape('rect', { x: left - 1e5, y: top - 1e5, width: 2e5 + wide, height: 2e5 + high }), 'fill', ground, true)); // as far as you go
  for (const e of elements) {
    const g = shape('g', { transform: `translate(${n1(e.x)} ${n1(e.y)})` + (e.angle ? ` rotate(${n1((e.angle * 180) / Math.PI)} ${at(middle(e))})` : '') });
    if (Number.isFinite(e.opacity) && e.opacity < 100) g.setAttribute('opacity', Math.max(0, e.opacity / 100));
    try {
      g.append(...drawn(e));
    } catch {
      continue; // one thing that cannot be drawn takes nothing else with it
    }
    const goal = leadsTo(e),
      way = goal && to(goal);
    let el = g;
    if (way) {
      el = shape('a', { href: way.href, class: 'xd-to' });
      if (way.away) el.setAttribute('target', '_blank'), el.setAttribute('rel', 'noreferrer noopener');
      el.setAttribute('aria-label', e.type === 'text' ? String(e.text).replace(/\s+/g, ' ') : goal);
      el.append(g);
    }
    const frame = e.frameId && byId.get(e.frameId);
    if (frame) {
      if (!frames.has(frame.id)) {
        const inside = shape('g', { 'clip-path': cut(`M${n1(frame.x)} ${n1(frame.y)}h${n1(frame.width)}v${n1(frame.height)}h${n1(-frame.width)}Z`) });
        frames.set(frame.id, inside);
        svg.append(inside);
      }
      frames.get(frame.id).append(el);
    } else svg.append(el);
  }
  const el = h('div', { class: 'xd', style: { '--xd-wide': wide + 'px', aspectRatio: `${wide} / ${high}` } }, svg);
  el.light = () => el.isConnected && el.classList.toggle('night', byNight(el));
  /** Our letters are not as wide as those it was written in: each piece of writing takes the room it had. */
  const fit = () => {
    for (const { el: t, rows, size, width } of lines) {
      const css = getComputedStyle(t);
      measure.font = `${css.fontWeight} ${size}px ${css.fontFamily}`;
      const is = Math.max(1, ...rows.map(r => measure.measureText(r).width)),
        k = Math.max(0.6, Math.min(1.5, width / is));
      if (width > 0) t.setAttribute('font-size', n1(size * k));
    }
  };
  const seen = new ResizeObserver(() => {
    if (!el.isConnected) return;
    seen.disconnect();
    el.light();
    const faces = [...new Set(lines.map(l => getComputedStyle(l.el).fontFamily))];
    Promise.all(faces.map(f => document.fonts.load(`20px ${f}`))).then(fit, fit);
  });
  seen.observe(el);
  return { el, svg, words: it.words, box: { left, top, wide, high } };
}
