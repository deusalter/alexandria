// What is pressed into the rock beside the trash: one drawing for each folder things came from, each about 100 units high.
import { Pen, along, clamp, dice, mix, polar, ring, spine } from './specimens.js';

const TAU = Math.PI * 2, { sin, cos, max, min, round, sqrt, abs } = Math;
const dark = (R, x = 0, y = 0) => (t) => { const a = .9 + (t * 977 % 1 - .5) * 2.8, r = R * (1 - .5 * (t * 131 % 1) ** 1.5); return [...polar(a, r, x, y), max(0, cos(a - .9)) * ((r / R - .4) * 1.6) ** 1.4]; };

/** A coil with ribs that part before the edge. */
function ammonite(pen, r) {
  const turns = 3.1, last = 5.6 + r() * .5, out = (a) => 46 * 2.05 ** ((a - last) / TAU), at = (a, t) => polar(a, mix(out(a - TAU), out(a), t)), end = last - turns * TAU, bold = pen.px < .45;
  pen.body(along(60, (t) => at(last - TAU + t * TAU, 1)).concat(along(8, (t) => at(last, 1 - t))), 2.2);
  pen.stipple(420, (t) => { const a = last - TAU * 1.7 * (t * 613 % 1) ** 1.3, q = t * 89 % 1; return [...at(a, q), .85 * Math.exp(-q / .16) + .7 * Math.exp(-(1 - q) / .14) * max(.1, .5 + .5 * cos(a - .9))]; });
  for (let a = last - .1; a > last - 2.5 * TAU; a -= bold ? .32 : .165) { const w = (out(a) - out(a - TAU)) / 26; if (w < (bold ? .3 : .14)) break; const lean = (t) => a + .16 * sin(t * 2.2); pen.line(along(9, (t) => at(lean(.06 + t * .88), .06 + t * .88)), (t) => (bold ? 4.4 : 2.1) * sqrt(w) * (.4 + .8 * t)); }
  pen.line(along(130, (t) => at(last - t * (last - end), 1)), (t) => 2.9 * (1 - t) + .8, true); pen.ink(ring(0, 0, 2.6));
  pen.body(ring(...at(last, .5), (out(last) - out(last - TAU)) * .5, 5.5, last, 22), 1.6); pen.ink(ring(...at(last, .5), (out(last) - out(last - TAU)) * .36, 2.8, last, 18));
}
/** Three lobes, a shield before, a shield behind. */
function trilobite(pen, r) {
  const n = 9 + round(r() * 4), fine = pen.px >= .4, half = (t) => 31 * (1 - (2 * t - .86) ** 2 * .26) * sqrt(max(0, 1 - max(0, (t - .42) / .58) ** 2.6)), y = (t) => -46 + 92 * t, from = .29, till = .82;
  const side = along(40, (t) => [t < .16 ? 31 * sqrt(1 - (1 - t / .16) ** 2) * .97 : half(t), y(t)]); pen.body([...side, ...side.map(([a, b]) => [-a, b]).reverse().slice(1, -1)], 2);
  for (const s of [-1, 1]) spine(pen, Math.PI / 2 - s * .16, .1, 40, 4.4, s * 28, y(.25));
  const head = along(16, (t) => { const s = 1 - 2 * t; return [s * half(from), y(from) + 4 * (1 - s * s) - 3]; }); pen.line(head, () => 1.8, true);
  pen.body(ring(0, y(.155), 10.5, 11, 0, 30), 1.6); for (const s of [-1, 1]) { pen.body(ring(s * 18, y(.16), 3.6, 6.4, s * .3, 18), 1.2); pen.ink(ring(s * 18.4, y(.16), 1.8, 4.4, s * .3, 14)); }
  for (let i = 0; i <= n; i++) { const t = mix(from, till, i / n), w = half(t), Y = y(t), lobe = 9.5 * (1 - .5 * (t - from)); if (i) pen.line(along(10, (q) => { const s = q * 2 - 1; return [s * lobe, Y - 3.2 * sqrt(1 - s * s)]; }), () => fine ? 1.5 : 2.6); for (const s of [-1, 1]) { pen.line(along(8, (q) => [s * mix(lobe, w * .985, q), Y + 5.5 * q * q]), (q) => (fine ? 1.6 : 2.6) * (1.1 - .5 * q)); if (fine && i < n) pen.line(along(6, (q) => [s * mix(lobe + 1, w * .8, q), Y + 3.4 + 4.4 * q * q]), () => .5); } }
  for (const s of [-1, 1]) pen.line(along(16, (t) => { const q = mix(.05, till + .09, t); return [s * 9.5 * (q < from ? 1 : 1 - .5 * (q - from)), y(q)]; }), () => 1.3);
  pen.stipple(260, (t) => { const q = t * 613 % 1, w = half(q), s = (t * 89 % 1) ** .4; return [w * s * .97, y(q), s ** 4 * .8]; }); pen.stipple(90, (t) => { const q = mix(from, till, t * 613 % 1); return [-9 + 3 * (t * 89 % 1), y(q), .5]; });
}
/** A frond. */
function fern(pen, r) {
  const n = pen.px < .4 ? 9 : 14, bend = (r() < .5 ? -1 : 1) * (7 + 8 * r()), stem = (t) => [bend * sin(t * 2.5) - bend * .5, 47 - 94 * t];
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
    const t = .1 + .86 * (i + (s > 0 ? .4 : 0)) / n, [x, y] = stem(t), long = 32 * (1 - t) ** .62 * min(1, .55 + t * 3.4), a = -Math.PI / 2 + s * (1.16 - .35 * t), k = max(3, round(long / 4.2));
    pen.line(along(6, (q) => polar(a - s * q * .12, long * q, x, y)), (q) => 1.4 * (1 - q) + .4);
    for (let j = 0; j < k; j++) for (const o of [-1, 1]) { const q = (j + .6) / k, [X, Y] = polar(a - s * q * .12, long * q, x, y), l = 4.9 * (1 - q * .55) * sqrt(long / 26), b = a + o * 1.05; pen.ink(ring(X + cos(b) * l * .6, Y + sin(b) * l * .6, l * .62, l * .27, b, 9)); }
  }
  pen.line(along(26, stem), (t) => 2.8 * (1 - t) + .7, true);
}
/** A fish: what is left of one. */
function fish(pen, r) {
  const n = pen.px < .4 ? 13 : 21, arc = (r() - .5) * 14, mid = (t) => [-47 + 94 * t, arc * sin(t * Math.PI) - 2], deep = (t) => 21 * sin(min(1, t * 1.12 + .1) * Math.PI) ** .8;
  for (let i = 0; i < n; i++) { const t = .27 + .56 * i / n, [x, y] = mid(t), d = deep(t); for (const s of [-1, 1]) pen.line(along(8, (q) => [x + (s > 0 ? 8 : 6) * q ** 1.5 + 1.4, y + s * d * q * (s > 0 ? 1 : .82)]), (q) => (pen.px < .4 ? 2.4 : 1.7) * (1 - q * .75)); pen.body(ring(x + 1.4, y, 1.6, 1.9, 0, 10), .8); }
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { const f = s * (.15 + .85 * i / 8), [x, y] = mid(.84); pen.line(along(7, (q) => [x + 15 * q * (.72 + .28 * abs(f)), y + f * 20 * q ** 1.15]), (q) => 1.5 * (1 - q) + .45); }
  for (let i = 0; i < 8; i++) { const t = .4 + .036 * i, [x, y] = mid(t), d = deep(t) * .82; pen.line(along(5, (q) => [x + 4 + 7 * q, y - d - (13 - i * 1.1) * q]), (q) => 1.3 * (1 - q) + .35); }
  for (let i = 0; i < 5; i++) { const [x, y] = mid(.35 + .02 * i); pen.line(along(5, (q) => [x + 9 * q, y + deep(.36) + (9 - i) * q]), (q) => 1.3 * (1 - q) + .35); }
  const [hx, hy] = mid(.17); pen.body(along(34, (t) => { const a = t * TAU, k = 1 - .24 * max(0, -cos(a)); return [hx + 16 * cos(a), hy + 14.5 * sin(a) * k]; }).slice(0, -1), 1.9); pen.body(ring(hx - 4, hy - 3.6, 4, 4, 0, 18), 1.1); pen.ink(ring(hx - 4, hy - 3.6, 1.8)); pen.line(along(8, (q) => [hx - 15.4 + 10 * q, hy + 3.6 + 2 * q]), () => 1.2); pen.line(along(10, (q) => polar(-1.2 + 2.4 * q, 10.5, hx + 1, hy)), (q) => .7 + 1.8 * sin(q * Math.PI)); pen.stipple(90, dark(15, hx, hy));
}
/** A fan: ribs from the hinge, and the years of its growth across them. */
function scallop(pen, r) {
  const n = (pen.px < .4 ? 7 : 11) + round(r() * 3), hinge = 40, R = (a) => 82 * (1 - .13 * (a / 1.12) ** 2), at = (a, q) => [sin(a) * R(a) * q * .82, hinge - cos(a) * R(a) * q], wide = 1.12;
  pen.body([[-15, hinge + 4], [-17, hinge - 8], [17, hinge - 8], [15, hinge + 4]], 1.5);
  const edge = along(n * 8, (t) => { const a = wide * (2 * t - 1); return at(a, 1 + .022 * abs(sin(t * n * Math.PI))); }); pen.body([[-3, hinge], ...edge, [3, hinge]], 2.1);
  for (let i = 0; i < n; i++) { const a = wide * (2 * (i + .5) / n - 1); pen.line(along(10, (q) => at(a * (1 + .02 * q), .1 + .86 * q)), (q) => (pen.px < .4 ? 4.6 : 3.4) * q ** .8 * (8 / n + .25)); if (pen.px >= .4) pen.line(along(8, (q) => at(a + .5 * wide / n, .35 + .6 * q)), (q) => .5 + .4 * q); }
  for (const q of [.42, .63, .79, .9]) pen.line(along(n * 6, (t) => { const a = wide * .98 * (2 * t - 1); return at(a, q + .012 * abs(sin(t * n * Math.PI))); }), () => 1);
  pen.stipple(200, (t) => { const a = wide * (2 * (t * 613 % 1) - 1), q = sqrt(t * 89 % 1); return [...at(a, q), max(0, a / wide) * q ** 2]; });
}
/** A heart of five petals. */
function urchin(pen, r) {
  const turn = -Math.PI / 2 + (r() - .5) * .5, k = pen.px < .4 ? 5 : 9, R = 42, rim = (a) => R * (1 + .035 * cos(5 * (a - turn))); pen.body(along(60, (t) => polar(t * TAU, rim(t * TAU))).slice(0, -1), 2.2); pen.stipple(360, dark(R));
  for (let i = 0; i < 5; i++) { const a = turn + i / 5 * TAU, half = (q) => 8.6 * sin(q * Math.PI * .86 + .2) ** .9; for (const s of [-1, 1]) { pen.line(along(14, (q) => { const p = 5 + 33 * q; return [cos(a) * p - sin(a) * s * half(q), sin(a) * p + cos(a) * s * half(q)]; }), () => 1.2); for (let j = 0; j < k; j++) { const q = (j + .5) / k, p = 5 + 33 * q; pen.line([.35, 1].map((f) => [cos(a) * p - sin(a) * s * half(q) * f, sin(a) * p + cos(a) * s * half(q) * f]), () => k > 5 ? 1.5 : 2.4); } }
    for (let j = 1; j < 5; j++) pen.pore(...polar(a + TAU / 10, 5 + j * 7.6), 1 + j * .42, 1 + j * .42, 0, false); }
  pen.body(ring(0, 0, 4.4, 4.4, 0, 20), 1.3); pen.ink(ring(0, 0, 1.6));
}
/** A lily: a stem of rings with a crown of arms. */
function lily(pen, r) {
  const n = pen.px < .4 ? 11 : 18, way = r() < .5 ? -1 : 1, stem = (t) => [way * (9 * sin(t * 2.7) - 5), 48 - 52 * t], [cx, cy] = stem(1);
  for (let i = -3; i <= 3; i++) { const a = -Math.PI / 2 + i * .24 + way * .1, arm = (q) => { const p = 46 * q, b = a - Math.sign(i || .001) * q * q * .5 * abs(i) / 3; return [cx + cos(b) * p * 1.05, cy - 5 + sin(b) * p]; }; pen.line(along(14, arm), (q) => 3.1 * (1 - q) + .7, true); if (pen.px >= .4) for (let j = 2; j < 13; j++) for (const o of [-1, 1]) { const q = j / 13, [x, y] = arm(q); pen.line(along(3, (z) => polar(a + o * .75, 6.5 * (1 - q * .5) * z, x, y)), (z) => .9 * (1 - z) + .3); } }
  for (let i = 0; i < n; i++) { const [x, y] = stem((i + .5) / n), w = i % 4 ? 3.3 : 4.6; pen.body(ring(x, y, w, 26 / n * .92, 0, 14), 1); }
  pen.body([[cx - 8.5, cy - 9], [cx - 6.5, cy], [cx - 2.5, cy + 4], [cx + 2.5, cy + 4], [cx + 6.5, cy], [cx + 8.5, cy - 9], [cx, cy - 11]], 1.6); pen.line([[cx, cy - 10], [cx, cy + 3]], () => 1); pen.line([[cx - 7.4, cy - 3], [cx, cy - 5], [cx + 7.4, cy - 3]], () => 1);
}
/** What walked here and will again: a template. */
function track(pen, r) {
  const lean = (r() - .5) * .4; for (const [a, l] of [[-.62, 44], [0, 58], [.62, 44]]) { const b = -Math.PI / 2 + a + lean, w = (t) => 5.6 * (.62 + .38 * abs(cos(t * Math.PI * 1.5))) * sqrt(max(0, 1 - max(0, (t - .72) / .28) ** 2)), at = (t, s) => { const p = 5 + l * t; return [cos(b) * p - sin(b) * s, 22 + sin(b) * p + cos(b) * s]; }; pen.body([...along(16, (t) => at(t, -w(t))), ...along(16, (t) => at(1 - t, w(1 - t)))], 2); pen.line(along(8, (t) => at(.12 + t * .66, w(.1 + t * .6) * .45)), (t) => 2.4 * sin(t * Math.PI) + .3); pen.ink([at(.98, -1.6), at(1.2, 0), at(.98, 1.6)]); }
  pen.body(ring(0, 24, 9, 8, 0, 24), 2); pen.stipple(60, dark(8, 0, 24));
}
/** A nest: an egg for each note that lay in the folder itself, up to eight. When there is none, nothing is said about what folders in it hold: it is covered. */
function nest(pen, r, holds) {
  const n = clamp(holds, 0, 8), from = r() * TAU, spots = n < 2 ? [[0, 0]] : Array.from({ length: n }, (_, i) => (n > 6 && !i ? [0, 0] : polar((i / (n > 6 ? n - 1 : n)) * TAU + from, n < 4 ? 17 : n < 7 ? 22 : 27)));
  for (let i = 0; i < 46; i++) { const a = i / 46 * TAU + r() * .1, q = 41 + 6 * r(); pen.line(along(5, (t) => polar(a + (t - .5) * .55, q + 2 * sin(t * 3))), (t) => 1.8 * sin(t * Math.PI) + .4); }
  if (!n) for (let i = 0; i < (pen.px < .4 ? 17 : 42); i++) { const a = r() * TAU, o = polar(r() * TAU, 29 * sqrt(r())), l = 15 + 9 * r(); pen.body([polar(a, l, ...o), polar(a + 1.45, 4.6, ...o), polar(a + 3.14, l, ...o), polar(a + 4.6, 4.6, ...o)], 1.3); if (pen.px >= .4) pen.line([polar(a, l * .85, ...o), polar(a + 3.14, l * .9, ...o)], () => 1); }
  if (n) for (const [x, y] of spots) { const turn = r() * 3, a = n < 4 ? 14 : 11; pen.body(ring(x, y, a, a * .74, turn, 28), 1.7); pen.stipple(70, dark(a * .74, x, y)); if (pen.px >= .4) for (let k = 0; k < 5; k++) pen.put('s', pen.path([polar(r() * TAU, a * .4 * r(), x, y)], false) + 'h0'); }
}
/** Any other file. */
function tooth(pen) { const at = (s) => along(16, (t) => [s * 27 * (1 - t) ** .72 + 5 * t * t, 18 - 62 * t]); pen.body([...at(1), ...at(-1).reverse().slice(1)], 2.1); pen.body([...along(12, (t) => [-30 + 60 * t, 17 + 5 * sin(t * Math.PI)]), ...along(20, (t) => [30 - 60 * t, 33 + 7 * abs(sin(t * TAU)) - 6 * sin(t * Math.PI) ** 8])], 1.9); for (let i = -3; i <= 3; i++) pen.line(along(8, (t) => [i * 6 * (1 - t) + 3 * t, 16 - 40 * t]), (t) => 1.3 * (1 - t) + .2); pen.stipple(120, (t) => { const q = t * 613 % 1; return [23 * (1 - q) ** .72 * (t * 89 % 1) ** .4, 18 - 60 * q, .6 * (t * 89 % 1)]; }); }

const OF_FOLDERS = [ammonite, trilobite, fern, scallop, fish, urchin, lily];
/** Which drawing each folder has, the one from which something was thrown away first choosing first: another folder that joins them changes none that is there. */
export function kinds(folders) {
  const got = new Map(), taken = new Set();
  for (const f of new Set(folders)) { let k = Math.floor(dice('bed ' + f)() * OF_FOLDERS.length); for (let i = 0; i < OF_FOLDERS.length && taken.has(k); i++) k = (k + 1) % OF_FOLDERS.length; taken.add(k); got.set(f, k); if (taken.size === OF_FOLDERS.length) taken.clear(); }
  return got;
}
/** One of them as the inside of an SVG, high pixels high. what: { id, kind: 'note' | 'folder' | 'template' | 'file', folder: its number from kinds(), holds } */
export function fossil(what, high) {
  const r = dice(what.id), pen = new Pen(high / 104, false, r);
  if (what.kind === 'folder') nest(pen, r, what.holds); else if (what.kind === 'template') track(pen, r); else if (what.kind === 'file') tooth(pen); else OF_FOLDERS[what.folder](pen, r);
  return pen.items.map(([k, d]) => `<path class="hb-${k}" d="${d}"/>`).join('');
}

// ---------- where things lie ----------
const DAY = 864e5, { floor, ceil, log1p } = Math;
const day = (t) => { const d = new Date(t); return d.getFullYear() * 1e4 + (d.getMonth() + 1) * 100 + d.getDate(); };

/** Layers from the top: { items, at }. As fine as there is room for: by day, else by month, else by year. */
export function layers(items, most = 7) {
  const by = (cut) => { const all = []; for (const it of items) { const key = floor(day(it.at) / cut); if (all.at(-1)?.key !== key) all.push({ key, items: [], at: it.at }); const l = all.at(-1); l.items.push(it); l.till = it.at; } return all; };
  for (const cut of [1, 100]) { const got = by(cut); if (got.length <= most) return got; }
  const years = by(1e4); while (years.length > most) { const last = years.pop(), l = years.at(-1); l.items.push(...last.items); l.till = last.till; } return years;
}
/** Where everything lies in w by h: { size, beds: [{ top, foot, items: [{ it, x, y }] }], foot }. */
export function lay(items, { w, h, u, now }) {
  const beds = layers(items), pad = 16 * u, bare = 13 * u, top = 34 * u, wide = w - pad * 2, room = h - top - bare * beds.length - 40 * u;
  const tall = (s) => beds.reduce((sum, b) => sum + ceil(b.items.length / max(1, floor(wide / s))) * s * .98 + 10 * u, 0); let size = 104 * u; while (size > 9 * u && tall(size) > room * .74) size *= .97;
  // What is left over is shared out by how long nothing was thrown away: before the first, and between each two.
  const cols = max(1, floor(wide / size)), gaps = beds.map((b, i) => log1p(max(0, (i ? beds[i - 1].till : now) - b.at) / DAY)), over = max(0, room - tall(size)), all = gaps.reduce((a, b) => a + b, 0) + 1.6;
  let y = top;
  const at = beds.map((b, i) => {
    y += (i ? bare : 0) + over * gaps[i] / all; const from = y, r = dice(b.items[0].id + b.items.length), rows = ceil(b.items.length / cols); y += rows * size * .98 + 10 * u;
    return { top: from, foot: y, items: b.items.map((it, k) => { const row = floor(k / cols), n = min(cols, b.items.length - row * cols), step = wide / n, slack = max(0, step - size); return { it, x: pad + step * (k % cols + .5) + (rows > 1 ? (row % 2 ? .17 : -.17) * size : 0) + (slack * .7 + size * .16) * (r() - .5), y: from + 5 * u + size * (.98 * (row + .5) + (rows > 1 ? .24 * (r() - .5) : 0)) }; }) };
  });
  return { size, beds: at, foot: y };
}
