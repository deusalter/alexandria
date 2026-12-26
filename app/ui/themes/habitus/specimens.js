// What stands in the cabinet: every book an organism, engraved as on the plates of the 1880s, and grown from what is true of it.
// Its kind says which, its length how it is built and how large it is, its chapters how many rays, ribs or feet it has.
// Your marks make its spines longer. It is drawn in line until you read it: then it is inked, as far as you have come. Red in the middle: you opened it lately.
const TAU = Math.PI * 2, { sin, cos, max, min, round, hypot, abs } = Math;
const clamp = (v, a, b) => max(a, min(b, v)), mix = (a, b, t) => a + (b - a) * t;

export function dice(text) {
  let a = 2166136261; for (const c of String(text)) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ring = (x, y, a, b = a, turn = 0, n = 14) => Array.from({ length: n }, (_, i) => { const p = cos(i / n * TAU) * a, q = sin(i / n * TAU) * b; return [x + p * cos(turn) - q * sin(turn), y + p * sin(turn) + q * cos(turn)]; });
const polar = (a, r, x = 0, y = 0) => [x + cos(a) * r, y + sin(a) * r];
const along = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

/** A pen that swells. px: how many pixels a unit is; the drawing is about 100 units high. An outline draws only edges, in dots. */
class Pen {
  constructor(px, outline, rnd) { this.px = px; this.outline = outline; this.rnd = rnd; this.fine = px < 1.5; this.items = []; this.box = [1e9, 1e9, -1e9, -1e9]; }
  put(kind, d) { const last = this.items.at(-1); if (last?.[0] === kind) last[1] += d; else this.items.push([kind, d]); }
  path(pts, shut = true) { let d = ''; for (const [x, y] of pts) { const b = this.box; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; d += (d ? 'L' : 'M') + round(x * 10) / 10 + ' ' + round(y * 10) / 10; } return shut ? d + 'Z' : d; }
  ink(pts) { if (!this.outline) this.put('k', this.path(pts)); }
  paper(pts) { if (!this.outline) this.put('p', this.path(pts)); }
  dotted(pts, shut) { this.put('d', this.path(pts, shut)); }
  /** A line as wide as wide(t) units, never under half a pixel. A bearing line is part of the outline. */
  line(pts, wide, bearing) {
    if (this.outline) { if (bearing) this.dotted(pts, false); return; }
    const n = pts.length - 1, L = [], R = [];
    pts.forEach(([x, y], i) => { const a = pts[max(0, i - 1)], b = pts[min(n, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], k = max(.5 / this.px, wide(i / n)) / 2 / (hypot(dx, dy) || 1); L.push([x - dy * k, y + dx * k]); R.unshift([x + dy * k, y - dx * k]); });
    this.put('k', this.path([...L, ...R]));
  }
  /** A body: paper, and an edge that is heavy where it turns from the light. */
  body(pts, heavy = 1.7) {
    if (this.outline) { this.dotted(pts, true); return; }
    this.paper(pts); const n = pts.length, inner = pts.map(([x, y], i) => { const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = hypot(dx, dy) || 1, k = max(.8 / this.px, heavy * (.55 + .45 * (dy * .55 - dx * .83) / l)); return [x - dy / l * k, y + dx / l * k]; });
    this.put('k', this.path(pts) + this.path(inner.reverse()));
  }
  /** An oval as two arcs: a drawing has hundreds, and this is a third of the letters. */
  oval(x, y, a, b, turn) { const f = (v) => round(v * 10) / 10, c = cos(turn) * a, s = sin(turn) * a, arc = `a${f(a)} ${f(b)} ${round(turn * 57.3)} 1 0 `; return `M${f(x - c)} ${f(y - s)}${arc}${f(2 * c)} ${f(2 * s)}${arc}${f(-2 * c)} ${f(-2 * s)}Z`; }
  /** A pore: open, with the thickness of the shell on one side of it; or a hole in what is inked. */
  pore(x, y, a, b, turn, inked) {
    if (this.outline || b * this.px < .45) return;
    if (inked) { this.put('p', this.oval(x, y, a * .9, b * .9, turn)); return; }
    if (this.fine) { this.put('o', this.oval(x, y, a * .94, b * .94, turn)); return; } // too small for a shadow: one line round it
    const w = max(.5 / this.px, a * .13); this.put('k', this.oval(x, y, a, b, turn)); this.put('p', this.oval(x - w * .45, y - w * .55, max(.1, a - w), max(.1, b - w), turn));
  }
  /** Dots that make it round. at(): a place and how dark it is there, 0 to 1. */
  stipple(n, at) { if (this.outline) return; n = round(n * clamp(this.px, .5, 3.2)); for (let i = 0; i < n; i++) { const [x, y, dark] = at(this.rnd()); if (this.rnd() < dark) this.put('s', `M${round(x * 10) / 10} ${round(y * 10) / 10}h0`); } }
  heart(x, y, r) { if (!this.outline) { this.put('a', this.path(ring(x, y, r))); this.put('h', this.path(ring(x, y, r * .42))); } }
  svg(extent) {
    const pad = 2, [x0, y0, x1, y1] = this.box, x = min(x0 - pad, -extent), y = min(y0 - pad, -extent), w = max(x1 + pad, extent) - x, h = max(y1 + pad, extent) - y;
    return `<svg xmlns="http://www.w3.org/2000/svg" class="hb-sp" viewBox="${[x, y, w, h].map((v) => v.toFixed(1)).join(' ')}" style="--px:${(1 / this.px).toFixed(3)}px" aria-hidden="true">${this.items.map(([k, d]) => `<path class="hb-${k}" d="${d}"/>`).join('')}</svg>`;
  }
}

/** A spine: a blade with light on one side of its ridge. */
function spine(pen, a, from, long, wide, x = 0, y = 0) {
  pen.line(along(8, (t) => polar(a, from + long * t, x, y)), (t) => wide * (1 - t) ** 1.25 + .2, true);
  if (wide * pen.px > 2.4) pen.paper([polar(a - wide * .26 / from, from + long * .04, x, y), polar(a, from + long * .6, x, y), polar(a, from + long * .04, x, y)]);
}

/** Pores in rings on a globe, smaller and narrower towards its edge. */
function globe(pen, x, y, R, fold, rings, inked) {
  for (let k = rings; k >= 0; k--) {
    const th = (k + .25) / (rings + .55) * Math.PI / 2, m = k ? fold * k : 1, q = R * sin(th), gap = Math.PI / 2 / (rings + .55) * R, own = min(gap, k ? TAU * q / m : gap) * .43;
    for (let i = 0; i < m; i++) { const a = -Math.PI / 2 + (i + (k % 2) * .5) / m * TAU; pen.pore(...polar(a, q, x, y), own, own * max(.3, cos(th)), a + Math.PI / 2, inked(a)); }
  }
}
const shade = (R, x = 0, y = 0) => (t) => { const a = .95 + (t * 977 % 1 - .5) * 3, r = R * (1 - .45 * (t * 131 % 1) ** 1.6), lit = cos(a - .95); return [...polar(a, r - .8, x, y), max(0, lit) * ((r / R - .5) * 2) ** 1.6]; };
/** Whether a ray at this angle is among those you have read: they go round from the top. */
const reached = (far) => (a) => far > 0 && (((a + Math.PI / 2) % TAU + TAU) % TAU) / TAU <= far + 1e-6;
const wedge = (far, R) => [[0, 0], ...along(max(4, round(48 * far)), (t) => polar(-Math.PI / 2 + TAU * far * t, R))];

// ---------- novels, letters, travels ----------
/** The shortest: a flower of arms, one lattice each. */
function star(pen, { n, far, lately, marked }) {
  const R = 41, w = min(.42 * TAU / n, .5), on = (i) => far > 0 && (!i || (i + 1) / n <= far + .5 / n);
  for (let i = 0; i < n; i++) spine(pen, -Math.PI / 2 + (i + .5) / n * TAU, 13, (n < 7 ? 20 : 26) + marked, 2);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i / n * TAU, half = (t) => w * 25 * (.42 + .58 * sin(t * Math.PI * .62) ** 1.1) * (t > .72 ? Math.sqrt(max(0, 1 - ((t - .72) / .28) ** 2)) ** .8 : 1), at = (t, s) => { const r = 8 + (R - 8) * t; return [cos(a) * r - sin(a) * s, sin(a) * r + cos(a) * s]; };
    spine(pen, a, R - 1, 8, 2.2); const tip = (t) => 1 - (1 - t) ** 2, edge = [...along(18, (t) => at(tip(t), half(tip(t)))), ...along(18, (t) => at(tip(1 - t), -half(tip(1 - t))))]; pen.body(edge, 1.4); if (on(i)) pen.ink(edge);
    for (let k = 0; k < 5; k++) { const t = .2 + k * .15, h = half(t), wide = h > 4.2 ? 1 : 0, r = min(2.5, h * (wide ? .36 : .56)); for (const s of wide ? [-.45, .45] : [0]) pen.pore(...at(t, s * h), r, r * .86, a, on(i)); }
  }
  pen.body(ring(0, 0, 11, 11, 0, 40), 1.4); if (far >= .995) pen.ink(ring(0, 0, 9.6, 9.6, 0, 40)); globe(pen, 0, 0, 10, 6, 2, () => far >= .995); pen.stipple(60, shade(10.5)); if (lately) pen.heart(0, 0, 4);
}
/** A short one: a jellyfish. Its ribs are the parts, and one arm hangs for each. */
function medusa(pen, { n, far, lately, long, marked }) {
  const W = 34, H = 27 + 6 * long, y0 = -14, ribs = clamp(n + 3 | 1, 7, 17), rim = (a) => [W * cos(a), y0 + 7 * sin(a)], rib = (a) => along(12, (t) => { const s = sin(t * Math.PI / 2); return [W * s * cos(a) * (1 + .05 * sin(t * 9)), y0 - H * cos(t * Math.PI / 2) ** .9 + 7 * sin(a) * s]; });
  const hang = clamp(ribs, 6, 14);
  for (let i = 0; i < hang; i++) { const s = (i + .5) / hang * 2 - 1, x = s * W * .93, down = (28 + 15 * pen.rnd() + marked) * (1 - .28 * abs(s)), sway = (s < 0 ? -1 : 1) * (4 + 3 * abs(s)); pen.line(along(16, (t) => [x + sway * sin(t * 5.2) * t + s * 9 * t, y0 + 6 * Math.sqrt(1 - s * s) + down * t + 6 * t]), (t) => 1.25 * (1 - t) + .3, i % 2 === 0); }
  for (const side of [-1, 1]) for (const out of [1, 0]) for (let t = 0; t <= 1; t += .085) { if (pen.outline) break; const r = (4.6 - 2.7 * t) * (out ? .85 : 1); pen.body(ring(side * (3.2 + out * 6.5 + 3.4 * sin(t * 6 + out)), y0 + 7 + 34 * t * (out ? .72 : 1), r, r * .8, t * 3 * side, 12), .8); }
  const dome = [...along(20, (t) => rib(Math.PI)[round((1 - t) * 12)]).filter((p, i, all) => !i || p !== all[i - 1]), ...rib(0).slice(1), ...along(18, (t) => { const a = Math.PI * t, q = rim(a); return [q[0], q[1] + 1.8 * abs(sin(a * ribs))]; })]; pen.body(dome, 1.8);
  for (let i = 0; i < ribs; i++) {
    const a = Math.PI * (1 - (i + .5) / ribs), l = rib(Math.PI * (1 - i / ribs)), r = rib(Math.PI * (1 - (i + 1) / ribs)), on = far > 0 && (!i || (i + 1) / ribs <= far + .5 / ribs), m = rib(a);
    if (i) pen.line(l, (t) => .5 + .9 * t);
    if (on) pen.ink([...l.slice(3, 11).map((p, k) => p.map((v, j) => mix(m[k + 3][j], v, .74))), ...r.slice(3, 11).map((p, k) => p.map((v, j) => mix(m[k + 3][j], v, .74))).reverse()]);
    else pen.line(m.slice(5, 11), (t) => .3 + 1.5 * sin(t * Math.PI));
  }
  pen.stipple(300, (t) => { const a = Math.PI * (t * 613 % 1), s = .35 + .65 * Math.sqrt(t * 89 % 1), p = rib(a)[round(s * 12)]; return [p[0], p[1] - 1.5 * (t * 37 % 1), .15 + .75 * max(0, cos(a)) * s]; });
  for (let i = 0; i <= ribs; i++) pen.pore(...rim(Math.PI * i / ribs), 1.5, 1.4, 0, false);
  if (lately) pen.heart(0, y0 - H * .46, 5);
}
/** A long one: a globe of pores, with a ray for each part. The longest has a second globe in it. */
function radiolarian(pen, { n, far, lately, long, old, deep, marked }) {
  const R = 24 + 5 * long, inked = reached(far), full = far >= .995, reach = (old ? 19 : 14) + 5 * pen.rnd() + marked;
  for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + i / n / 2 * TAU, main = i % 2 === 0; if (main || n < 13) spine(pen, a, R - 1, main ? reach : reach * .42, main ? 5.4 - n * .16 : 2.4); }
  pen.body(ring(0, 0, R, R, 0, 60), 2); if (far > 0) pen.ink(full ? ring(0, 0, R, R, 0, 60) : wedge(far, R));
  if (deep) {
    globe(pen, 0, 0, R, n > 9 ? 9 : 8, 5, inked); const r = R * .56; pen.body(ring(0, 0, r + 1.5, r + 1.5, 0, 48), 1.5);
    for (let i = 0; i < n; i++) pen.line([polar(i / n * TAU - Math.PI / 2, r), polar(i / n * TAU - Math.PI / 2, R * .3)], () => 1.1); pen.body(ring(0, 0, R * .37, R * .37, 0, 40), 1.5); if (full) pen.ink(ring(0, 0, R * .34, R * .34, 0, 40)); globe(pen, 0, 0, R * .36, 6, 2, () => full);
  } else globe(pen, 0, 0, R, clamp(n, 5, 7), n > 9 ? 5 : 4, inked);
  pen.stipple(260, shade(R)); if (lately) pen.heart(0, 0, R * .2);
}

// ---------- essays, philosophy, theology, criticism ----------
/** A bell in storeys, more of them the longer it is, with a horn and a foot for each part. It is inked from the top. */
function bell(pen, { n, far, lately, long, old, century, marked }) {
  const first = century < 500, S = 2 + first + round(long * 2.4), H = 48 + 6 * long, top = -27 - 3 * long, wide = first ? 15 : old ? 19 : 23, cut = [0]; for (let i = 0; i < S; i++) cut.push(cut[i] + 1 + i * (old ? .1 : .45)); cut.forEach((_, i) => { cut[i] /= cut[S]; });
  const half = (t) => { let i = 0; while (i < S - 1 && t > cut[i + 1]) i++; const q = (t - cut[i]) / (cut[i + 1] - cut[i]), grow = (k) => wide * (old ? .5 + .62 * sin(clamp(k / S, 0, 1) * 2.35) : .4 + .68 * (k / S) ** .9), from = i ? grow(i) * .93 : 0; return i ? mix(from, grow(i + 1), q ** .8) + 2.6 * sin(q * Math.PI) : grow(1) * Math.sqrt(1 - (1 - q) ** 2); };
  const y = (t) => top + H * t, foot = y(1), hw = half(1), feet = clamp(n, 3, 9);
  for (let i = 0; i < feet; i++) { const f = i / (feet - 1) * 2 - 1, L = 17 - 5 * abs(f) + 3 * long; pen.line(along(10, (t) => [f * hw * .86 + f * (old ? -3 : 9) * t * t + (old ? f * 6 * sin(t * 3) : 0), foot - 1 + L * t]), (t) => 3.1 * (1 - t) ** .9 + .3, true); }
  spine(pen, -Math.PI / 2 + .1, .1, 15 + marked, 3.6, 0, top + 1);
  const side = along(44, (t) => [half(t), y(t)]); pen.body([...side, ...along(10, (t) => { const s = 1 - 2 * t; return [s * hw, foot + 3 * Math.sqrt(1 - s * s)]; }).slice(1, -1), ...side.map(([a, b]) => [-a, b]).reverse()], 1.9);
  if (far > 0) { const got = along(40, (t) => [half(t * far), y(t * far)]), sag = far > .98 ? 3 : 2; pen.ink([...got, ...along(8, (t) => { const s = 1 - 2 * t; return [s * half(far), y(far) + sag * Math.sqrt(1 - s * s)]; }), ...got.map(([a, b]) => [-a, b]).reverse()]); }
  for (let i = 0; i < S; i++) {
    const rows = clamp(round((cut[i + 1] - cut[i]) * H / 5.6), 1, 5);
    for (let k = 0; k < rows; k++) { const t = mix(cut[i], cut[i + 1], (k + .62) / (rows + .3)), h = half(t), m = max(3, round(h / 2.1) + S % 2), sag = 2.6; for (let j = 0; j < m; j++) { const a = ((j + .5 + (k % 2) * .5) / m - .5) * Math.PI; if (abs(a) > (i && k ? 1.36 : 1.1)) continue; const r = min(2.3, h * 1.25 / m); pen.pore(h * sin(a), y(t) + sag * cos(a) - 1.4, max(.3, r * cos(a)), r, 0, t <= far); } }
    if (i) { const t = cut[i], h = half(t), arc = along(14, (q) => { const s = q * 2 - 1; return [s * h, y(t) + 2.8 * Math.sqrt(1 - s * s)]; }); if (t <= far && !pen.outline) { pen.line(arc, () => 2.8); pen.items.push(['p', '']); pen.paper([...arc, ...arc.map(([a, b]) => [a, b - .8]).reverse()]); } else pen.line(arc, (q) => .8 + 1.6 * q, true); }
  }
  pen.stipple(320, (q) => { const t = q * 613 % 1, s = (q * 89 % 1) ** .4, h = half(t); return [h * s * .97, y(t) + 2 * (1 - s), s ** 3 * .85]; }); if (lately) pen.heart(0, y(cut[1] * .62), 3.6);
}

// ---------- verse and plays ----------
/** A diatom: a boat of ribs either side of a seam, its form that of its century. Read from the top. */
function boat(pen, { far, lately, long, century, ribs, marked }) {
  const L = 41 + 5 * long, W = 14 + 4 * long, form = century < 1500 ? 0 : century < 1800 ? 1 : century < 1900 ? 2 : 3, half = (t) => { const a = abs(t); return W * [(1 - a ** 3.4) ** .5 * (1 - .1 * cos(t * 6)), (1 - a ** 2.3) ** .66 * (1 + .3 * t), (1 - a ** 2) ** .85 * 1.06, (1 - a ** 2.2) ** .7 * .82 + (a > .5 ? .3 * sin((a - .5) * TAU) * (1 - a ** 6) : 0)][form]; };
  const side = along(44, (t) => { const q = -cos(t * Math.PI); return [max(0, half(q)), q * L]; }), whole = [...side, ...side.map(([a, b]) => [-a, b]).reverse().slice(1, -1)]; if (marked) for (const s of [-1, 1]) spine(pen, s * Math.PI / 2, L - 1, 2 + marked, 2.6);
  pen.body(whole, 1.8); const till = far * 2 - 1;
  for (let i = 0; i < ribs; i++) {
    const t = -.93 + 1.86 * (i + .5) / ribs, h = half(t), on = far > 0 && (!i || t <= till), mid = 1.8 + (abs(t) < .13 ? 4.4 * (1 - abs(t) / .13) : 0), lean = -5.4 * t; if (h - mid < 1.6) continue;
    for (const s of [-1, 1]) {
      const at = (q) => [s * mix(mid, h - 1.6, q), t * L + lean * q * q]; pen.line(along(6, at), (q) => 74 / ribs * (on ? .7 : .3) * (.35 + .65 * q));
      if (!pen.fine && !pen.outline && !on && ribs < 26) for (let k = 1; k < 4; k++) { const [x, y] = at(.25 * k + .1); pen.put('s', `M${round(x * 10) / 10} ${round((y + L * .93 / ribs) * 10) / 10}h0`); }
    }
  }
  for (const s of [-1, 1]) pen.line(along(12, (t) => [.7 * sin(t * 3), s * mix(L * .07, L * .92, t)]), (t) => 1.9 - 1.2 * t, true); pen.pore(0, 0, 2.9, 2.5, 0, false);
  pen.stipple(200, (q) => { const t = (q * 613 % 1) * 1.9 - .95, s = (q * 89 % 1) ** .35, h = half(t); return [h * s * .96, t * L, s ** 5 * .9]; }); if (lately) pen.heart(0, 0, 4.2);
}
/** A play: three sides, or four, or five, by how many parts it has, with an eye in every corner. */
function gem(pen, { n, far, lately, long, marked }) {
  const k = n % 3 + 3, R = 40 + 5 * long, bow = .3 / k, r = (a) => R * (1 - bow + bow * cos(k * (a + Math.PI / 2))), edge = (s) => along(90, (t) => polar(-Math.PI / 2 + t * TAU, r(t * TAU - Math.PI / 2) * s)).slice(0, -1), inked = reached(far);
  if (marked) for (let i = 0; i < k; i++) spine(pen, -Math.PI / 2 + i / k * TAU, R - 1, 2 + marked, 3);
  pen.body(edge(1), 2); if (far > 0) pen.ink([[0, 0], ...along(80, (t) => { const a = -Math.PI / 2 + t * TAU * far; return polar(a, r(a) * .93); })]);
  for (let q = 1; q < 7; q++) { const m = 6 * q; for (let i = 0; i < m; i++) { const a = -Math.PI / 2 + (i + (q % 2) * .5) / m * TAU, s = (q + .15) / 7.3; pen.pore(...polar(a, r(a) * s * .95), 2.4 - q * .1, 2.2 - q * .1, a, inked(a)); } }
  for (let i = 0; i < k; i++) { const a = -Math.PI / 2 + i / k * TAU, [x, y] = polar(a, R * .8); pen.body(ring(x, y, 5.4, 5.4, 0, 24), 1.3); pen.pore(x, y, 3, 3, 0, false); }
  pen.stipple(180, (q) => { const a = q * 977 % TAU, s = 1 - .3 * (q * 131 % 1) ** 2; return [...polar(a, r(a) * s * .97), max(0, cos(a - .95)) * .9]; }); if (lately) pen.heart(0, 0, 5);
}

// ---------- natural history, papers ----------
/** A wheel: a sector for each part, every other one of pores, the rest of rays; more rings the longer it is. */
function wheel(pen, { n, far, lately, long, seed, deep, marked }) {
  const m = clamp(n, 5, 13) * 2, R = 35 + 7 * long, hub = 7.5 + 4 * (seed % 3) / 2, on = (i) => far > 0 && (!i || (i + 1) / m <= far + .5 / m), out = R * .87, half = Math.PI / m, bands = deep ? [[hub, mix(hub, out, .52)], [mix(hub, out, .52), out]] : [[hub, out]];
  for (let i = 0; i < m; i++) { const [x, y] = polar(-Math.PI / 2 + i / m * TAU, R + 1.2); pen.body(ring(x, y, 2.3, 2.3, 0, 12), .9); }
  if (marked) for (let i = 0; i < m; i++) spine(pen, -Math.PI / 2 + (i + .5) / m * TAU, R - 1, 2 + marked, 2);
  pen.body(ring(0, 0, R, R, 0, 72), 1.9);
  for (let i = 0; i < m; i++) {
    const a = -Math.PI / 2 + i / m * TAU, mid = a + half, arc = (r, s) => polar(mid + half * s, r), read = on(i);
    if (read) pen.ink([...along(6, (t) => arc(out, t * 1.7 - .85)), ...along(4, (t) => arc(hub * 1.2, .8 - t * 1.6))]);
    pen.line([polar(a, hub), polar(a, out)], (t) => .6 + 1.1 * t);
    bands.forEach(([from, to], band) => {
      if ((i + band) % 2) {
        const rings = max(2, round((to - from) / 5.6)); for (let k = 0; k < rings; k++) { const r = mix(from + 2.2, to - 2, (k + .5) / rings), w = r * half * 2, two = w > 7.4 ? [-.42, .42] : [0], s = min(2.7, w * (two[1] ? .19 : .33), (to - from) / rings * .44); for (const q of two) pen.pore(...arc(r, q), s, s, mid, read); }
      } else if (read) for (const q of from * half > 2 ? [-.35, .35] : [0]) pen.paper([arc(mix(from, to, .1), q), arc(mix(from, to, .65), q - .13), arc(mix(from, to, .92), q), arc(mix(from, to, .65), q + .13)]);
      else for (const q of pen.fine ? [0] : [-.5, 0, .5]) pen.line([arc(mix(from, to, q && from === hub ? .28 : .1), q), arc(mix(from, to, .92), q)], (t) => .25 + 2.6 * t * (1 - t));
    });
  }
  if (deep) pen.line(ring(0, 0, bands[1][0], bands[1][0], 0, 60).concat([[bands[1][0], 0]]), () => 1.3, true);
  pen.line(ring(0, 0, out, out, 0, 60).concat([[out, 0]]), () => 1); pen.body(ring(0, 0, hub, hub, 0, 40), 1.4); if (far >= .995) pen.ink(ring(0, 0, hub * .92, hub * .92, 0, 40)); globe(pen, 0, 0, hub * .92, 5, 2, () => far >= .995); pen.stipple(140, shade(R)); pen.stipple(40, shade(hub)); if (lately) pen.heart(0, 0, hub * .46);
}

// ---------- what you write ----------
/** A colony on one stem, swum by its bells: a polyp for each chapter, as long as the chapter is. One you have not written yet is only dotted. */
function colony(pen, chapters) {
  const all = chapters.length ? chapters : [{}], N = min(all.length, 16), some = Array.from({ length: N }, (_, i) => all[Math.floor(i * all.length / N)]), most = max(1, ...some.map((c) => c.words || 0)), stem = (t) => [4.5 * sin(t * 5.4 + .5), -31 + 78 * t], from = .24;
  const last = some.findLastIndex((c) => c.status !== 'unwritten'), till = last < 0 ? from : mix(from, 1, (last + 1) / N);
  pen.line(along(24, (t) => stem(t * till)), (t) => 2.3 - .9 * t, true); if (till < 1) pen.dotted(along(12, (t) => stem(mix(till, 1, t))), false);
  some.map((c, i) => [c, i]).reverse().forEach(([c, i]) => {
    const t = mix(from + .06, .95, N > 1 ? i / (N - 1) : .3), [x, y] = stem(t), s = i % 2 ? 1 : -1, long = c.words ? 13 + 13 * Math.sqrt(c.words / most) : 13, w = min(long * .36, 34 / N + 1.6), turn = .72 + .25 * t, at = (q, k) => [x + s * (cos(turn) * q * long + sin(turn) * k), y + sin(turn) * q * long - cos(turn) * k];
    const cup = (q) => (q < .3 ? .7 + 2.4 * q * q : .7 + .216 + (w - .9) * sin((q - .3) / .7 * 2) ** .8), edge = [...along(18, (q) => at(q, -cup(q))), ...along(18, (q) => at(1 - q, cup(1 - q)))]; if (c.status === 'unwritten') { pen.dotted(edge, true); return; }
    for (const f of [-.7, 0, .7]) pen.line(along(12, (q) => { const [a, b] = at(1, f * w); return [a + s * 2.4 * sin(q * 5 + i + f) * q + s * 2 * q, b + (8 + long * .4 + 3 * f) * q]; }), (q) => 1 * (1 - q) + .25);
    pen.body(s > 0 ? edge : [...edge].reverse(), 1.4); for (const k of [-.45, .05, .5]) pen.line(along(8, (q) => at(.4 + q * .5, k * cup(.4 + q * .5))), (q) => .2 + .9 * sin(q * Math.PI)); const [a, b] = at(1, 0), lip = cup(1); pen.body(ring(a, b, lip * .42, lip * 1.08, s * (turn), 20), .9); pen.ink(ring(a, b, lip * .24, lip * .78, s * turn, 16));
  });
  for (let i = 2; i >= 0; i--) for (const s of [-1, 1]) { const [x, y] = stem(.03 + i * .07), X = x + s * 8, Y = y + 1; pen.body(ring(X, Y, 8 - i * .6, 5.4, s * .62, 28), 1.3); pen.body(ring(X + s * 5, Y + 3.5, 1.7, 3.1, s * .62, 16), .8); pen.ink(ring(X + s * 5.2, Y + 3.7, .8, 2, s * .62, 12)); for (const k of [-2, 0, 2]) pen.line(along(5, (q) => [X + s * (q * 7 - 5) - s * k * .5, Y + k + (q * 7 - 5) * .7]), (q) => .3 + .6 * q); }
  const [x, y] = stem(0); pen.body(along(30, (t) => { const a = t * TAU; return [x + 6.2 * cos(a) * (1 - .22 * sin(a)), y - 10 + 10 * sin(a)]; }).slice(0, -1), 1.4); pen.stipple(70, (q) => { const a = q * 977 % TAU, r = Math.sqrt(q * 131 % 1); return [x + 5.4 * r * cos(a), y - 10 + 9 * r * sin(a), .15 + .8 * max(0, cos(a - .6)) * r]; }); pen.ink(ring(x, y - 17.2, 2, 1.1));
}

const KINDS = { essays: bell, philosophy: bell, theology: bell, criticism: bell, poetry: boat, scripture: boat, drama: gem, 'natural history': wheel, article: wheel, novel: null, letters: null, travel: null, 'history of science': null };
/** The drawing of a book, as SVG. A kind this list does not know is always drawn as the same one of its families. high: about how many pixels high it will be; chapters: how many it has; days: since you opened it. */
export function specimen(w, { high = 200, chapters = 0, days = 1e5 } = {}) {
  const pages = w.pages || 260, long = clamp((pages - 110) / 620, 0, 1), far = w.offered ? 0 : clamp(w.progress || 0, 0, 1), rnd = dice(w.id.replace(/^classic-/, '')), seed = Math.floor(rnd() * 997), pen = new Pen(high / 104, !!w.offered, rnd);
  // Four chapters or four hundred: each doubling is two rays more, and a book whose chapters are not known goes by its length.
  const n = clamp(round(1.9 * Math.log2(1 + (chapters || pages / 22))), 3, 14), as = { n, long, far: far && max(far, .03), lately: !w.offered && days <= 21, old: w.year < 1700, century: w.year ?? 1850, marked: min(9, Math.sqrt(w.annotationCount || 0) * 1.3), ribs: clamp(round(14 + pages / 40), 15, 28), deep: pages > 520, seed };
  const draw = KINDS[w.kind] || (w.kind in KINDS || !w.kind ? (pages < 170 ? star : pages < 300 ? medusa : radiolarian) : [wheel, gem, bell, boat, wheel][Math.floor(dice(w.kind)() * 5)]);
  draw(pen, as); return pen.svg(48);
}
export function manuscript(ms, high = 200) { const pen = new Pen(high / 104, false, dice(ms.id)); colony(pen, ms.chapters || []); return pen.svg(48); }
export { Pen, along, clamp, mix, polar, ring, spine };
