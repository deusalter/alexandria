// The month: a country in two inks. Every day another ridge is printed in front of the last, which goes further into the haze,
// and the sun stands a little higher. On a ridge where you wrote there is a light. On the last day the birds go over. Every month is
// another country, under another sky.
import { colours, dice, drift } from '../../js/nothing.js';
import { screen } from './nothing.js';

// What grows or stands there (1 firs, 2 roofs, 3 round trees, 4 nothing, 5 rock, 6 waves), what stands there now and then, and how the sky is printed: 0 rings, 1 bands of cloud, 2 darker as it rises. January first.
const LANDS = [[5, 1, 2], [1, 4, 0], [6, 5, 1], [3, 2, 0], [4, 3, 2], [3, 6, 1], [6, 6, 0], [2, 4, 1], [1, 3, 2], [5, 4, 1], [4, 2, 0], [1, 2, 2]];

export function month(el, { w, h, u, night, seed, day, days, month: m, left, free, rule, wrote }) {
  const [land, other, sky] = LANDS[m];
  const { W, H, s, print } = screen(el, { w, h, u, night }), r = dice(seed), n = drift(seed % 89), edge = (left ? free.x + 30 * u : free.w - 30 * u) * s / u, from = left ? edge : 0, to = left ? W : edge, wide = to - from;
  const q = (day - 1) / (days - 1), cx = from + wide * (.52 + (left ? .06 : -.06)), R = Math.min(wide * .43, H * .4), cy = H * (.6 - .22 * q), high = H * (.7 - .3 * q);
  // Each ridge has its own ground, and keeps it: what grows or stands on it is seen smaller as it goes away.
  const ridges = Array.from({ length: day }, (_, i) => { const id = i + 1, q1 = r(), kind = q1 < .62 ? land : q1 < .86 ? other : 1 + Math.floor(q1 * 97) % 4, back = day === 1 ? 0 : (day - id) / (day - 1), near = 1 - back, y = day === 1 ? H * .76 : high + (H * .88 - high) * near ** 1.5, size = .2 + .8 * near ** 1.4; return { id, back, y, size, kind, at: r() * 900, slope: (r() - .5) * (kind === 6 ? .06 : .5) }; });
  ridges.forEach((g, i) => { g.deep = i + 1 < day ? Math.max(5, (ridges[i + 1].y - g.y) * 2.1) : H * .3; });
  const crest = (g, x) => {
    const t = (x - from) / s / g.size + g.at * 40, big = g.kind === 6 ? 9 * Math.sin(t / 31) + (n(t / 60, g.id) - .5) * 26 : (n(t / 330, g.id) - .5) * 230 + (n(t / 120, g.id + 40) - .5) * 60, lie = g.y - (big + g.slope * (x - cx) / s * .6) * g.size * s - (n(t / 26, g.id + 9) - .5) * 9 * g.size * s; let up = 0;
    if (g.kind === 1) { const cell = 19 + 5 * n(Math.floor(t / 24), 3), i = Math.floor(t / 24), f = Math.abs((t / 24 - i) * 2 - 1); up = Math.max(0, Math.min(1, (n(t / 210, g.id + 77) - .3) * 7)) * (1 - f) * (34 + 46 * n(i * 3.7, g.id)) * cell / 21; }            // firs
    else if (g.kind === 2) { const i = Math.floor(t / 34), f = t / 34 - i, stand = n(i * 5.1, g.id + 5); if (n(t / 240, g.id + 50) > .5) up = 18 + 26 * stand + (stand > .5 ? Math.max(0, 12 - Math.abs(f - .5) * 34) : 0) + (stand > .82 ? Math.max(0, 40 - Math.abs(f - .5) * 260) : 0); }  // roofs
    else if (g.kind === 3) up = 15 * Math.abs(Math.sin(t / 21)) ** .6 * (n(t / 160, g.id + 31) > .4 ? 1.5 : .5);                                                                                                                                     // round trees
    else if (g.kind === 5) { const peak = (d, k) => { const i = Math.floor(t / d), f = t / d - i, a = n(i * 2.7 + k, g.id + 60), b = n((i + 1) * 2.7 + k, g.id + 60); return Math.max(a * (1 - f * (1.3 + a)), b * (1 - (1 - f) * (1.7 - b * .5)), 0); }; up = 150 * peak(190, 0) + 46 * peak(58, 5) + 12 * peak(17, 9); } // rock
    else if (g.kind === 6) up = 7 * Math.abs(Math.sin(t / 15.5 + g.id)) ** 3;
    return lie - up * g.size * s;
  };
  const line = ridges.map((g) => Float32Array.from({ length: W }, (_, x) => (x >= from && x <= to ? crest(g, x) : 1e9)));
  const lights = ridges.filter((g) => wrote.includes(g.id)).map((g) => { const x = Math.round(from + wide * (.12 + .76 * n(g.id * 3.3, 8))), k = Math.max(1, Math.round((1 + 3.4 * g.size) * s * 2.2)); return { x, y: Math.min(H - k - 2, line[g.id - 1][x] + (16 * g.size + 5) * s), k, id: g.id }; });
  const birds = day === days ? Array.from({ length: 9 }, (_, i) => ({ x: from + wide * (.2 + .055 * i + .05 * r()), y: H * (.13 + .035 * Math.abs(i - 4) + .02 * r()), k: (9 + 5 * r()) * s })) : [];
  print((x, y) => {
    if (x < from || x > to) return rule != null && Math.abs(y - rule * s / u) < .8 ? [1, 0] : null;
    const px = x - cx, py = y - cy, d = Math.hypot(px, py); let blue = 0, red = d < R ? 1 : 0;
    if (d > R) { const f = Math.max(0, 1 - (d - R) / (H * .62)); blue = sky === 0 ? f ** 1.4 * .34 * (.62 + .6 * Math.sin(d / (6.4 * s) * 1.1)) : sky === 1 ? Math.max(0, Math.min(1, (n(x / (150 * s) + 9, y / (17 * s)) - .5) * 5)) * .5 * (.35 + .65 * f) : .05 + .5 * Math.max(0, 1 - y / (H * .62)) ** 1.5; }
    for (const b of birds) { const bx = Math.abs(x - b.x) / b.k; if (bx < 1 && Math.abs(y - b.y - b.k * (-.5 * Math.sin(bx * 2.6) + .16)) < b.k * .15 * (1.3 - bx)) blue = 1; }
    for (let i = day - 1; i >= 0; i--) { const top = line[i][x]; if (y < top) continue; const g = ridges[i], down = (y - top) / g.deep, deep = 1 - g.back; blue = Math.max(.03, (.42 + .56 * deep) * (1 - (.94 - .5 * deep ** 3) * Math.min(1, down) ** .8) + (y - top < 1.2 ? .4 : 0)); red = d < R ? Math.max(0, .5 * g.back - down * .4) : 0; for (const l of lights) if (l.id === g.id && Math.abs(x - l.x) < l.k / 2 && y >= l.y && y < l.y + l.k) { blue = 0; red = 1; } break; }
    return [blue, red];
  });
}
