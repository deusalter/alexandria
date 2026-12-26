// The month: one cloth on the loom, with a band for every day, each in its own weave. On the 1st it is seen so near that you can
// count the threads; as it grows it is seen from further off. Today's weft has not been cut: it leaves the cloth at its edge and
// runs on as the line under your words. A day on which you wrote ends in a gold thread. On the last day it comes off the loom
// and hangs before you, the end of the month below and the rest going out of the picture at the top.
import { dice, drift, sheet } from '../../js/nothing.js';

// The dye of the warp and of the wefts, January first.
const DYES = [['ink', 'azur', 'lapis', 'violet', 'sun'], ['violet', 'rose', 'azur', 'scarlet', 'ink'], ['leaf', 'lime', 'sun', 'azur', 'lapis'], ['lapis', 'rose', 'lime', 'azur', 'sun'], ['leaf', 'rose', 'lime', 'scarlet', 'azur'], ['lapis', 'azur', 'sun', 'lime', 'rose'],
  ['scarlet', 'sun', 'rose', 'lapis', 'azur'], ['violet', 'sun', 'scarlet', 'rose', 'azur'], ['ink', 'sun', 'violet', 'scarlet', 'leaf'], ['violet', 'scarlet', 'sun', 'leaf', 'rose'], ['ink', 'rose', 'scarlet', 'sun', 'lapis'], ['lapis', 'scarlet', 'leaf', 'sun', 'rose']];
const mod = (a, b) => ((a % b) + b) % b;
// What a weaver lays in by hand, a row for a pick.
const MOTIFS = [
  ['....#....', '...###...', '#..###..#', '.#######.', '..##.##..', '.#######.', '#..###..#', '...###...', '....#....'],
  ['...........', '.##......##', '####...####', '#.########.', '..#######..', '...#####...', '....#.#....', '...##.##...', '...........'],
  ['....#....', '...#.#...', '..#.#.#..', '.#.###.#.', '#.#####.#', '.#.###.#.', '..#.#.#..', '...#.#...', '....#....'],
  ['...#.....#...', '..###...###..', '.#####.#####.', '.###########.', '..#########..', '...#######...', '....#####....', '.....###.....', '......#......'],
  ['..##....##..', '.####..####.', '.####..####.', '..##.##.##..', '....####....', '..##.##.##..', '.####..####.', '.####..####.', '..##....##..'],
];
/** Whether the weft lies on top at a warp x and a pick y, in so many weaves. */
const WEAVES = [
  { picks: 8, over: (x, y) => mod(x + y, 4) < 3 },
  { picks: 10, over: (x, y) => mod((mod(x, 12) < 6 ? x : 11 - mod(x, 12)) + y, 4) < 2 },
  { picks: 11, over: (x, y) => mod(Math.abs(mod(x, 16) - 8) + Math.abs(y - 5), 4) < 2 },
  { picks: 8, over: (x, y) => (mod(Math.floor(x / 4) + Math.floor(y / 4), 2) ? mod(x * 2 + y, 5) !== 0 : mod(x * 2 + y, 5) === 0) },
  { picks: 6, over: (x, y) => mod(x * 2 + y, 5) !== 0 },
  { picks: 9, over: (x, y) => { const d = Math.abs(mod(x, 14) - 7) + Math.abs(y - 4) * 1.4; return d < 6 ? d > 2.2 || mod(x + y, 2) === 0 : mod(x + y, 2) === 0; } },
  { picks: 7, over: (x, y) => mod(x + (y < 3.5 ? y : 6 - y) * 2, 8) < 4 },
  ...MOTIFS.map((rows) => ({ picks: rows.length + 2, motif: true, over: (x, y) => { const wide = rows[0].length + 3, line = rows[y - 1]; return line ? line[mod(x, wide)] === '#' || (line[mod(x, wide)] !== '#' && mod(x + y * 2, 7) === 0) : mod(x + y, 2) === 0; } })),
];

export const month = (tint) => (el, { w, h, u, night, seed, day, days, month: m, left, free, rule, wrote }) => {
  const r = dice(seed), far = drift(seed % 89), pen = sheet(el, { w, h }), [warp, ...wefts] = DYES[m], last = day === days, dir = left ? 1 : -1;
  // The bands: no weave twice in a row, nor a dye.
  const bands = []; let weave = -1, dye = -1; for (let i = 0; i < days; i++) { let a, b; do a = Math.floor(r() * WEAVES.length); while (a === weave || (WEAVES[a].motif && WEAVES[weave]?.motif)); do b = Math.floor(r() ** 1.25 * wefts.length); while (b === dye); if (!i) a = 7 + seed % MOTIFS.length; weave = a; dye = b; bands.push({ ...WEAVES[a], dye: wefts[b], shift: Math.floor(r() * 9), gold: wrote.includes(i + 1) }); }
  const picks = []; bands.slice(0, day).forEach((b, i) => { for (let y = 0; y < b.picks; y++) picks.push({ b, y, day: i + 1 }); picks.push({ b, y: -1, day: i + 1, line: true }); if (b.gold) picks.push({ b, y: -2, day: i + 1, gold: true }); }); if (last) { picks.reverse(); picks.length = Math.min(picks.length, picks.findIndex((p) => p.day === days - 9)); }
  // How near: the cloth reaches higher every day, and the threads are finer.
  const fringe = last ? 58 * u : 0, high = last ? h - fringe + 6 * u : h * (.43 + .43 * ((day - 1) / (days - 1)) ** .8), g = high / picks.length, x0 = left ? free.x + 46 * u : free.w - 46 * u, foot = h - fringe, wide = left ? w - x0 : x0, count = Math.ceil(wide / g) + 1, fell = foot - high;
  const X = (i) => x0 + dir * i * g, mixed = new Map(), tone = (c, t) => { const q = Math.round(Math.max(.04, Math.min(.98, t)) * 60), k = c + q; if (!mixed.has(k)) mixed.set(k, tint(c, q / 60)); return mixed.get(k); }, edge = (k) => (far(k * .21) - .5) * Math.min(g, 5 * u) * .9;
  // The warp is mostly one dye, with narrow stripes; those next to the edge stand close and dark.
  const plan = Array.from({ length: count + 2 }, (_, i) => (i < 3 ? 'ink' : mod(i, 23) === 9 || mod(i, 23) === 11 ? wefts[0] : mod(i, 23) === 10 ? 'sun' : warp));
  pen.lineCap = 'round';
  if (!last) for (let i = 0; i <= count; i++) {
    const x = X(i + .5), lift = i % 2 ? 0 : .1, shine = fell * (.42 + .16 * far(i * g / (90 * u))), c = pen.createLinearGradient(0, 0, 0, fell); for (let q = 0; q <= 8; q++) c.addColorStop(q / 8, tone(plan[i], (night ? .3 : .34) + lift + .42 * Math.exp(-(((q / 8 * fell - shine) / (fell * .2)) ** 2)) + (r() - .5) * .04));
    pen.fillStyle = c; pen.fillRect(x - g * .32, -4, g * .64, fell + g);
  }
  // Every thread that lies on top is one long bead, brightest in its middle.
  const bead = (x, y, long, across, c, t, flat) => {
    const W = across ? long : g * .92, H = across ? g * .92 : long, cx = x + (across ? long / 2 : g / 2), cy = y + (across ? g / 2 : long / 2);
    // From far off it is three flat pieces: there are many thousand of them.
    if (g < 5 * u) { for (const [q, d] of long > g * 1.5 ? [[1, -.1], [.72, .03], [.36, .15]] : [[1, 0]]) { pen.fillStyle = tone(c, t + d); pen.fillRect(cx - W / 2 * (across ? q : 1), cy - H / 2 * (across ? 1 : q), W * (across ? q : 1), H * (across ? 1 : q)); } return; }
    const grad = across ? pen.createLinearGradient(0, cy - H / 2, 0, cy + H / 2) : pen.createLinearGradient(cx - W / 2, 0, cx + W / 2, 0); [[0, -.2], [.22, .04], [.42, .24], [.62, .06], [1, -.24]].forEach(([q, d]) => grad.addColorStop(q, tone(c, t + d)));
    pen.fillStyle = grad; pen.beginPath(); const R = Math.min(W, H) * (flat ? .3 : .46); pen.roundRect(cx - W / 2 - g * .06, cy - H / 2 - g * .06, W + g * .12, H + g * .12, R); pen.fill();
    // The fibres of the thread, when it is seen from near.
    if (g > 11 * u) { pen.lineWidth = .8 * u; for (let k = 0; k < 4; k++) { const q = (k + .7) / 4.4 - .5; pen.strokeStyle = tone(c, t + (k % 2 ? .3 : -.22)); pen.globalAlpha = .4; pen.beginPath(); if (across) { pen.moveTo(cx - W * .44, cy + H * q); pen.quadraticCurveTo(cx, cy + H * (q - .08), cx + W * .44, cy + H * q); } else { pen.moveTo(cx + W * q, cy - H * .44); pen.quadraticCurveTo(cx + W * (q - .08), cy, cx + W * q, cy + H * .44); } pen.stroke(); } pen.globalAlpha = 1; }
  };
  const over = picks.map((p) => Array.from({ length: count + 1 }, (_, i) => (p.y < 0 ? mod(i + p.y, 4) !== 0 : i < 3 ? mod(i + p.y, 2) === 0 : p.b.over(i + p.b.shift, p.y))));
  // Behind the threads it is dark.
  pen.fillStyle = tone('ink', night ? .1 : .12); pen.fillRect(Math.min(x0, X(count)), fell, Math.abs(X(count) - x0), high);
  const light = (x, y) => (far(x / (260 * u), y / (150 * u)) - .5) * .3;
  // The warp where it lies on top, from pick to pick.
  for (let i = 0; i <= count; i++) for (let k = 0; k < picks.length;) { if (over[k][i]) { k++; continue; } let n = k; while (n < picks.length && !over[n][i]) n++; const y = foot - n * g, x = Math.min(X(i), X(i + 1)); bead(x, y, (n - k) * g, false, plan[i], (night ? .42 : .38) + light(x, y)); k = n; }
  picks.forEach((p, k) => {
    const y = foot - (k + 1) * g, c = p.gold ? 'sun' : p.line ? 'ink' : p.b.dye, t = p.gold ? .82 : p.line ? (night ? .5 : .2) : (night ? .58 : .6);
    for (let i = 0; i <= count;) { if (!over[k][i]) { i++; continue; } let n = i; while (n <= count && over[k][n]) n++; const a = X(i) + (i ? 0 : dir * edge(k)), b = X(n); bead(Math.min(a, b), y, Math.abs(b - a), true, c, t + light(a, y)); i = n; }
    // It turns at the edge, and goes back as the next pick.
    if (k % 2 && !p.line) { const prev = foot - k * g; pen.strokeStyle = tone(c, t - .04); for (const [wd, d] of g > 5 * u ? [[.74, -.3], [.5, -.04], [.16, .24]] : [[.7, -.04]]) { pen.strokeStyle = tone(c, t + d); pen.lineWidth = Math.max(1, g * wd); pen.beginPath(); pen.arc(x0 + dir * edge(k), prev, g * .5, left ? Math.PI * .5 : -Math.PI / 2, left ? Math.PI * 1.5 : Math.PI / 2); pen.stroke(); } }
  });
  // The shadow of the reed on the last picks; or the end of the month: the warp is cut and knotted.
  if (last) {
    const tie = Math.max(3, Math.round(15 * u / g));
    for (let i = 0; i < count; i += tie) { const x = X(i + tie / 2), s = tie * g; for (let k = 0; k < tie; k++) { pen.strokeStyle = tone(plan[i + k] || warp, .3 + .4 * r()); pen.lineWidth = Math.max(1, g * .6); const from = X(i + k + .5), sway = (far(i * .3, 5) - .5) * 10 * u; pen.beginPath(); pen.moveTo(from, foot - 1); pen.quadraticCurveTo(x, foot + 4 * u, x, foot + 11 * u); pen.quadraticCurveTo(x + (k / tie - .5) * s * .4, foot + 22 * u, x + (k / tie - .5) * s * .9 + sway, foot + (40 + 9 * far(i + k * .7)) * u); pen.stroke(); } pen.fillStyle = tone(plan[i] || warp, .24); pen.beginPath(); pen.ellipse(x, foot + 11 * u, Math.min(4.4 * u, s * .3), 3.4 * u, 0, 0, 7); pen.fill(); }
   
  }
  // Today's thread, out of the cloth and on under your words.
  if (rule == null) return;
  // Between the cloth and the words it hangs, or climbs, to the height of the line.
  const c = bands[day - 1].dye, y0 = last ? foot - g * 1.5 : fell + g * 1.5, thread = new Path2D(), far0 = left ? -20 : w + 20, path = [], down = rule > y0 ? 1 : -1, tall = Math.abs(rule - y0), turn = Math.min(26 * u, tall / 2), hang = x0 - dir * 24 * u;
  const bend = (P) => { for (let i = path.length ? 1 : 0; i <= 24; i++) { const t = i / 24, q = 1 - t; path.push([0, 1].map((k) => q * q * q * P[0][k] + 3 * q * q * t * P[1][k] + 3 * q * t * t * P[2][k] + t * t * t * P[3][k])); } };
  const P = [0, 0, 0, [hang - dir * 60 * u, rule]]; bend([[x0 + dir * g * .4, y0], [hang + dir * 6 * u, y0 - down * 5 * u], [hang - dir * 3 * u, y0 + down * turn * .4], [hang, y0 + down * turn]]);
  if (tall > turn * 2 + 1) bend([[hang, y0 + down * turn], [hang + dir * 5 * u, y0 + down * tall * .35], [hang - dir * 5 * u, y0 + down * tall * .65], [hang, rule - down * turn]]); bend([[hang, rule - down * turn], [hang, rule], [hang - dir * 20 * u, rule], P[3]]);
  for (let x = P[3][0] - dir * 12 * u; dir > 0 ? x > far0 : x < far0; x -= dir * 12 * u) path.push([x, rule + (far(x / (120 * u), 9) - .5) * 5 * u * Math.min(1, Math.abs(x - P[3][0]) / (120 * u))]);
  path.forEach(([x, y], i) => thread[i ? 'lineTo' : 'moveTo'](x, y)); pen.lineCap = 'butt'; pen.lineJoin = 'round';
  for (const [wd, t] of [[4.4, .34], [3, .56], [1.1, .84]]) { pen.strokeStyle = tone(c, t); pen.lineWidth = wd * u; pen.stroke(thread); }
  pen.strokeStyle = tone(c, .3); pen.lineWidth = .8 * u; pen.beginPath(); for (let i = 1; i < path.length; i++) { const [ax, ay] = path[i - 1], [bx, by] = path[i], l = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(l / (6 * u))); for (let k = 0; k < n; k++) { const q = k / n, x = ax + (bx - ax) * q, y = ay + (by - ay) * q, tx = (bx - ax) / l, ty = (by - ay) / l; pen.moveTo(x - ty * 1.9 * u - tx * 1.6 * u, y + tx * 1.9 * u - ty * 1.6 * u); pen.lineTo(x + ty * 1.9 * u + tx * 1.6 * u, y - tx * 1.9 * u + ty * 1.6 * u); } } pen.stroke();
};
