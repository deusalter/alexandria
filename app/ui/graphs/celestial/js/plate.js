// plate.js — the sky as a plate over two pages of an atlas: where each constellation stands in the window, its name under it,
// and the bed of the river that your notes are. All of it is laid in points of the window, from its middle, y downwards, and
// then put on the sphere, so that one can still turn it and come nearer.
const { hypot, min, max, abs, sin, cos, sqrt } = Math;
const clamp = (v, lo, hi) => max(lo, min(hi, v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** So much of the sky is seen from the head of the window to its foot. */
export const TALL = (52 * Math.PI) / 180;
export const FRAME = 26;   // the engraved frame, at a window a thousand points high

/** A place in the window, from its middle, as a direction of the sky. per: points for one radian. */
export function toSky(dx, dy, per) {
  const d = hypot(dx, dy); if (d < 1e-9) return [0, 0, 1];
  const s = sin(d / per) / d; return [dy * s, -dx * s, cos(d / per)];
}
/** The same with what is right and what is up there, turned by `tilt`: [centre, right, up]. */
export function stand(dx, dy, per, tilt = 0) {
  const c = toSky(dx, dy, per), r = toSky(dx + 1, dy, per), k = dot(r, c), right = norm([0, 1, 2].map((q) => r[q] - k * c[q])), up = cross(right, c);
  const a = cos(tilt), b = sin(tilt); return [c, right.map((v, q) => a * v + b * up[q]), up.map((v, q) => a * v - b * right[q])];
}

/** The river: from the lower left to the upper right, a slow S. t from 0 to 1 goes from one edge of the window to the other. */
export const riverAt = (t, w, h) => { const u = clamp(2 * t - 1, -1.2, 1.2); return [u * w * 0.53, -h * 0.31 * (1.5 * u - 0.5 * u * u * u)]; };
/** The same on the sphere, for a window of w by h: half its width in radians, how long it is, and the direction at t from one
    edge of the window to the other, `off` half widths beside its middle. */
export function riverOf(w, h, wide, per = h / TALL) {
  const at = (t, off = 0) => { const [x, y] = riverAt(t, w, h), [p, q] = riverAt(t + 0.004, w, h), l = hypot(p - x, q - y); return toSky(x + ((q - y) / l) * off * wide, y - ((p - x) / l) * off * wide, per); };
  return { half: wide / per, long: (w * 1.13) / per, at };
}
const riverY = (x, w, h) => riverAt((x / (w * 0.53) + 1) / 2, w, h)[1];

/** The lines of a name no wider than `wide`: as few as will do, and about as long as each other. A word is never cut. */
export function linesOf(text, size, wide, measure) {
  const words = text.split(/\s+/).filter(Boolean), of = (list) => size * measure(list.join(' '));
  const wrap = (room) => { const out = [[]]; for (const w of words) { const last = out.at(-1); if (last.length && of([...last, w]) > room) out.push([w]); else last.push(w); } return out; };
  let best = wrap(wide); const many = best.length;
  if (many > 1) for (let room = wide * 0.94; room > wide * 0.4; room *= 0.94) { const next = wrap(room); if (next.length > many) break; best = next; }
  return best.map((l) => l.join(' '));
}
/** How large a name is written under a figure of this radius. */
export const sizeOf = (r, us = 1) => clamp((5.6 + 0.155 * r) , 10 * us, 25 * us);
export const LEAD = 1.2;   // from one line of a name to the next

const rnd = (k, salt) => { const x = sin(k * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };

/** Where they all stand: { unit, at: [{ x, y, r, size, wide, foot }] }. of: [{ weight, name, up, down, side }], the last three how
    far the figure reaches from its middle, 1 being its radius; foot: where its name begins under it; order: which comes first, from the left;
    river: half its width, or 0; foot: { w, h }, what lies over the lower left corner; unit: a size that is kept. */
export function layOut({ w, h, of, order, river = 0, foot = { w: 0, h: 0 }, measure = (s) => 0.7 * s.length, us = 1, unit = 0, own = null }) {
  const n = of.length; if (!n) return { unit: 1, at: [] };
  const typical = of.map((o) => o.weight).sort((a, b) => a - b)[n >> 1] || 1, big = of.map((o) => clamp((max(1, o.weight) / typical) ** 0.24, 0.74, 1.42));
  const edge = FRAME * us + 8, L = -w / 2 + edge, R = w / 2 - edge, T = -h / 2 + edge, B = h / 2 - edge;
  const more = new Float64Array(n).fill(1), reach = of.map((o) => [o.up ?? 1.04, o.down ?? 1.02, o.side ?? 1.04]);
  const box = (k, u) => {
    const r = u * big[k] * more[k], size = sizeOf(r, us), lines = linesOf(of[k].name, size, max(2.5 * r, 12 * size), measure), wide = max(...lines.map((l) => size * measure(l))), gap = 4 + 0.05 * r;
    return { r, size, wide, hw: max(r * reach[k][2], wide / 2) + gap, up: r * reach[k][0] + gap, down: r * reach[k][1] + size * (0.45 + LEAD * lines.length) + gap };
  };
  /** Where they start: spread evenly over what is free, on each side of the river as many as there is room for, taken from the left. */
  const starts = () => {
    const step = sqrt(((R - L) * (B - T)) / 900), sides = [[], []];
    for (let y = T + step; y < B - step / 2; y += step) for (let x = L + step / 2; x < R; x += step) {
      if (x < L + foot.w && y > B - foot.h) continue;
      const off = river ? y - riverY(x, w, h) : -1; if (!river || abs(off) > river) sides[off < 0 ? 0 : 1].push([x, y]);
    }
    const first = clamp(Math.round((n * sides[0].length) / (sides[0].length + sides[1].length) + 0.01), 0, n), out = [];
    [first, n - first].forEach((many, side) => {
      const all = sides[side], mids = Array.from({ length: many }, (_, k) => all[Math.floor(((k + 0.5) / many) * all.length * 0.999)].slice());
      for (let it = 0; it < 24 && many; it++) {
        const sum = mids.map(() => [0, 0, 0]);
        for (const p of all) { let q = 0, d = Infinity; for (let k = 0; k < many; k++) { const e = (p[0] - mids[k][0]) ** 2 * 0.8 + (p[1] - mids[k][1]) ** 2; if (e < d) { d = e; q = k; } } sum[q][0] += p[0]; sum[q][1] += p[1]; sum[q][2]++; }
        sum.forEach((s, k) => s[2] && (mids[k] = [s[0] / s[2], s[1] / s[2]]));
      }
      for (const m of mids) out.push([...m, side]);
    });
    return out.sort((p, q) => p[0] - q[0]);
  };
  const x = new Float64Array(n), y = new Float64Array(n), below = new Uint8Array(n), s0 = starts();
  order.forEach((k, q) => { [x[k], y[k], below[k]] = s0[q]; x[k] += (rnd(k, 3) - 0.5) * 14; y[k] += (rnd(k, 4) - 0.5) * 14; });
  /** Moves them apart until none lies on another. What is left of it: how far the two that lie on each other most still do. */
  const settle = (b, times) => {
    let worst = 0;
    for (let it = 0; it < times; it++) {
      worst = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const p = b[i], q = b[j], dx = x[j] - x[i], dy = y[j] - y[i], ox = p.hw + q.hw - abs(dx), oy = (dy > 0 ? p.down + q.up : p.up + q.down) - abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        worst = max(worst, min(ox, oy));
        if (ox < oy * 1.2) { const m = (dx < 0 ? -1 : 1) * (ox + 0.4) * 0.4; x[i] -= m; x[j] += m; } else { const m = (dy < 0 ? -1 : 1) * (oy + 0.4) * 0.4; y[i] -= m; y[j] += m; }
      }
      for (let k = 0; k < n; k++) {
        const q = b[k];
        if (river) { const bank = riverY(x[k] + (below[k] ? -0.75 : 0.75) * q.hw, w, h), over = below[k] ? bank + river + q.up - y[k] : y[k] + q.down + river - bank; if (over > 0) { worst = max(worst, over * 0.7); y[k] += (below[k] ? 0.7 : -0.7) * over; x[k] += (below[k] ? 0.45 : -0.45) * over; } }
        if (x[k] - q.hw < L + foot.w && y[k] + q.down > B - foot.h) { const rise = y[k] + q.down - (B - foot.h), side = L + foot.w - (x[k] - q.hw); if (rise < side) y[k] -= rise; else x[k] += side; }
        x[k] = clamp(x[k], L + q.hw, R - q.hw); y[k] = clamp(y[k], T + q.up, B - q.down);
      }
      if (worst < 1) break;
    }
    return worst;
  };
  const boxes = (u) => of.map((_, k) => box(k, u)), said = (u, b, worst, px = x, py = y) => ({ unit: u, worst, at: b.map((q, k) => ({ x: px[k], y: py[k], r: q.r, size: q.size, wide: q.wide, foot: reach[k][1] })) });
  if (unit) { if (own) more.set(own); const b = boxes(unit), worst = settle(b, 900); return said(unit, b, worst); }
  // They grow where they stand, all together, as long as they find room.
  const most = (h * 0.235) / big.reduce((a, b) => max(a, b), 0); let u = min(most, 12), b = boxes(u), left = settle(b, 400), best = said(u, b, left, x.slice(), y.slice());
  for (let fails = 0; u < most && fails < 2;) {
    const next = min(most, u * 1.05), c = boxes(next), kept = [x.slice(), y.slice()], over = settle(c, fails ? 700 : 260);
    if (over < 1.6) { u = next; fails = 0; best = said(u, c, over, x.slice(), y.slice()); } else { x.set(kept[0]); y.set(kept[1]); fails++; }
  }
  // Then each for itself, where there is still room around it: the sky is to be full, with four books as with forty.
  x.set(best.at.map((p) => p.x)); y.set(best.at.map((p) => p.y));
  for (let round = 0, grew = n <= 16; grew && round < 12; round++) {
    grew = false;
    for (const k of order) {
      if (more[k] > 1.62 || u * big[k] * more[k] * 1.06 > most * 1.2) continue;
      const kept = [x.slice(), y.slice()]; more[k] *= 1.06; const c = boxes(u), over = settle(c, 160);
      if (over < 1.6) { grew = true; best = said(u, c, over, x.slice(), y.slice()); } else { more[k] /= 1.06; x.set(kept[0]); y.set(kept[1]); }
    }
  }
  return { ...best, own: more.slice() };
}
