#!/usr/bin/env node
// Where the pixel graph's titles step to (ui/graphs/pixelfield/js/aside.js): the same places as when every place around a
// shape is asked every question in turn, as it is written here, and far sooner.
import assert from 'node:assert/strict';
import { crossed, pieces, stepAside } from '../ui/graphs/pixelfield/js/aside.js';

let failed = 0;
const test = (name, fn) => {
  try {
    console.log(`PASS: ${name}${fn() || ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${e.message}`);
  }
};
const chance = seed => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** A sheet of land and roads, cell by cell, with shapes, their titles, boxes in the way and red traces. */
function sheet(seed, { wide, high, scale, shapes, blobs, roads }) {
  const r = chance(seed), side = 220, cell = 5, row = side + 1, from = -550;
  const spots = Array.from({ length: blobs }, () => [r() * side, r() * side, 4 + r() * 30]);
  const lines = Array.from({ length: roads }, () => [r() * side, r() * 6.3, 0.2 + r() * 0.8]).map(([at, turn, much]) => [at, Math.cos(turn), Math.sin(turn), much]);
  const sum = new Int32Array(row * row), ways = new Float64Array(row * row);
  for (let y = 0; y < side; y++)
    for (let x = 0, a = 0, b = 0; x < side; x++) {
      if (spots.some(([u, v, z]) => (x - u) ** 2 + (y - v) ** 2 < z * z)) a++;
      for (const [at, c, s, much] of lines) if (Math.abs((x - side / 2) * c + (y - side / 2) * s - at + side / 2) < 1.5) b += much;
      sum[(y + 1) * row + x + 1] = sum[y * row + x + 1] + a;
      ways[(y + 1) * row + x + 1] = ways[y * row + x + 1] + b;
    }
  const at = half => n => clamp(Math.round(((n - half) / scale - from) / cell), 0, side);
  const centers = Array.from({ length: shapes }, () => [Math.floor((r() * 1.4 - 0.2) * wide) + 0.5, Math.floor((r() * 1.4 - 0.2) * high) + 0.5]);
  const cores = centers.map(([x, y]) => [x - 9, y - 9, x + 9, y + 9]), taken = [[0, 0, 180, 60], [wide - 260, high - 90, wide, high]];
  const titles = [];
  for (const [of, [x, y]] of centers.entries()) {
    const w = 40 + Math.floor(r() * 160), h = 12 + Math.floor(r() * 22);
    const a = Math.round(x - w / 2 + (r() - 0.5) * w), b = Math.round(y + 12), q = [a, b, a + w, b + h];
    if (a < 2 || b < 2 || a + w > wide - 2 || b + h > high - 2 || taken.some(o => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1])) continue;
    taken.push(q);
    titles.push({ of, q, x, y });
  }
  const paths = Array.from({ length: 12 }, () => ({ n: Math.floor(r() * 4), verts: Array.from({ length: 6 }, () => [r() * wide, r() * high]) }));
  return { titles, taken, cores, centers, paths, wide, high, atX: at(wide / 2), atY: at(high / 2), side, sum, ways, scale, reach: centers.map(() => (28 + r() * 60) * scale) };
}

const again = s => {
  const titles = s.titles.map(t => ({ ...t, q: [...t.q] }));
  return { ...s, titles, taken: s.taken.map(o => titles[s.titles.findIndex(t => t.q === o)]?.q || o) };
};

/** The same, with every question put to every place, one after the other. */
function plainly({ titles, taken, cores, centers, paths, wide, high, atX, atY, side, sum, ways, reach }, pad, beside, fewest) {
  const under = (q, of) => {
    const w = side + 1, x0 = atX(q[0]), x1 = Math.max(x0 + 1, atX(q[2]) + 1), y0 = atY(q[1]), y1 = Math.max(y0 + 1, atY(q[3]) + 1);
    if (x0 >= side || y0 >= side) return [0, 1];
    const X1 = Math.min(side, x1), Y1 = Math.min(side, y1);
    return [of[Y1 * w + X1] - of[y0 * w + X1] - of[Y1 * w + x0] + of[y0 * w + x0], (X1 - x0) * (Y1 - y0)];
  };
  const landUnder = q => under(q, sum)[0], roadUnder = q => { const [much, cells] = under(q, ways); return much / cells; };
  const tracesUnder = q => {
    let hits = 0, long = 0;
    for (const p of paths)
      if (p.n >= fewest)
        for (let i = 0; i + 1 < p.verts.length; i++) {
          const [ax, ay] = p.verts[i], [bx, by] = p.verts[i + 1];
          const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
          if (x1 >= q[0] - pad && x0 <= q[2] + pad && y1 >= q[1] - pad && y0 <= q[3] + pad) hits++;
          const ox = Math.min(x1, q[2]) - Math.max(x0, q[0]), oy = Math.min(y1, q[3]) - Math.max(y0, q[1]);
          if (ox >= 0 && oy >= 0) long += Math.max(ox, oy, 1);
        }
    return [hits, long];
  };
  const hit = (r, list) => list.some(o => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
  const away = (r, x, y) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - y, 0, y - r[3]));
  const WAYS = [4, 12, 0, 8, 2, 6, 14, 10, 3, 5, 13, 11, 1, 7, 15, 9].map(k => [Math.cos((k * Math.PI) / 8), Math.sin((k * Math.PI) / 8)]);
  return titles.map(({ of, q, x: bx, y: by }) => {
    const w = q[2] - q[0], h = q[3] - q[1], covered = r => roadUnder(r) + tracesUnder(r)[1] / (w * h), ashore = landUnder(q) > 0;
    if (!ashore && roadUnder(q) <= 0.02 && covered(q) <= 0.04) return null;
    const dx = (q[0] + q[2]) / 2 - bx, dy = (q[1] + q[3]) / 2 - by, red = tracesUnder(q)[0], others = taken.filter(o => o !== q);
    const open = r => r[0] >= 2 && r[1] >= 2 && r[2] <= wide - 2 && r[3] <= high - 2 && !hit([r[0] - 3, r[1] - 2, r[2] + 3, r[3] + 2], others) && !hit(r, cores);
    let little = 0, roads = true, loose = false;
    const edge = (k, d) => Math.max(0, d - reach[k]);
    const nearest = r => { const own = away(r, bx, by); return centers.every(([x, y], k) => { const d = k === of ? Infinity : away(r, x, y); return d > own || (loose && own <= beside && edge(k, d) * 1.3 > edge(of, own)); }); };
    const free = (r, most) => { const o = [r[0] - 1, r[1] - 1, r[2] + 1, r[3] + 1]; return open(r) && !landUnder(o) && !(roads && (roadUnder(o) > (little || 0.02) || covered(o) > (little || 0.04))) && nearest(r) && (most === Infinity || tracesUnder(r)[0] <= most); };
    const go = r => { r.forEach((n, k) => { q[k] = n; }); return r; };
    const far = ashore ? Math.max(wide, high) : h * 5, off = (step, places, most = red) => {
      for (let s = step; s <= far; s += step) for (const [x, y] of places(s)) { const r = [x, y, x + w, y + h]; if (free(r, most)) return go(r); }
      return null;
    };
    const x0 = Math.round(bx - w / 2), y0 = Math.round(by - h / 2);
    const between = () => {
      loose = true;
      for (let s = 2, on = true, end = far; on && s <= end; s += 2) {
        on = false;
        for (let d = 0; d <= s; d = d > 0 ? -d : 2 - d) for (const [x, y] of [[x0 + s, y0 + d], [x0 - s, y0 + d], [x0 + d, y0 + s], [x0 + d, y0 - s]]) {
          const r = [x, y, x + w, y + h];
          if (!nearest(r)) continue;
          on = true;
          if (landUnder(r)) continue;
          end = Math.min(end, s + h * 6);
          if (free(r, Infinity)) return go(r);
        }
      }
      loose = false;
      return null;
    };
    const least = () => {
      let most = landUnder(q) / 4, to = null;
      for (let s = 0, on = true; on && s <= far; s += 4) {
        on = false;
        for (let d = -s; d <= s; d += 4) for (const [x, y] of [[x0 + d, y0 - s], [x0 + d, y0 + s], [x0 - s, y0 + d], [x0 + s, y0 + d]]) {
          const r = [x, y, x + w, y + h];
          if (r[0] < 2 || r[1] < 2 || r[2] > wide - 2 || r[3] > high - 2 || !nearest(r)) continue;
          on = true;
          const much = landUnder(r);
          if (much < most && open(r)) { most = much; to = r; }
        }
      }
      return to && go(to);
    };
    const ahead = [...(Math.abs(dy) > h / 2 ? [[0, Math.sign(dy)]] : []), ...(Math.abs(dx) > w / 2 ? [[Math.sign(dx), 0]] : [])];
    const around = s => WAYS.map(([ux, uy]) => [Math.round(bx + ux * (s + w / 2) - w / 2), Math.round(by + uy * (s + h / 2) - h / 2)]);
    const straight = () => off(1, s => ahead.map(([ux, uy]) => [q[0] + ux * s, q[1] + uy * s]));
    if (!ashore) {
      const aside = () => roadUnder(q) <= 0.02 && off(1, s => [[q[0], q[1] - s], [q[0], q[1] + s]]), to = aside() || straight();
      loose = true;
      return to || aside() || straight() || off(2, around);
    }
    const steps = () => straight() || off(2, around) || off(2, around, Infinity);
    const to = straight() || off(2, around) || between() || ((little = 0.08), between());
    roads = false;
    return to || steps() || least();
  });
}

const quickly = (s, pad, beside, fewest) =>
  stepAside(s.titles, { sheet: s, land: s, taken: s.taken, cores: s.cores, centers: s.centers, reach: s.reach, red: pieces(s.paths, fewest, s.wide, s.high, p => p), pad, beside });
const kinds = {
  'much land': { wide: 640, high: 400, scale: 0.6, shapes: 14, blobs: 26, roads: 8 },
  'free paper between the shapes': { wide: 720, high: 420, scale: 0.7, shapes: 9, blobs: 9, roads: 14 },
  'drawn near': { wide: 900, high: 560, scale: 2.4, shapes: 6, blobs: 22, roads: 5 },
  'little land and many roads': { wide: 700, high: 420, scale: 0.5, shapes: 16, blobs: 4, roads: 40 },
  'two shapes': { wide: 500, high: 360, scale: 1.2, shapes: 2, blobs: 30, roads: 3 },
};
let slow = 0, quick = 0;
for (const [kind, size] of Object.entries(kinds))
  test(`${kind}: every title goes where it went when each place was asked everything`, () => {
    let went = 0, all = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const pad = seed % 2 ? 1 : 2, beside = 40 + (seed % 5) * 30, was = sheet(seed * 7919, size), now = again(was);
      let t = performance.now();
      const a = plainly(was, pad, beside, 1 + (seed % 3));
      slow += performance.now() - t;
      t = performance.now();
      const b = quickly(now, pad, beside, 1 + (seed % 3));
      quick += performance.now() - t;
      assert.deepEqual(b, a, `sheet ${seed}`);
      assert.deepEqual(now.taken, was.taken, `sheet ${seed}: those that come after it see something else`);
      went += a.filter(Boolean).length;
      all += a.length;
    }
    assert.ok(went > 3, `only ${went} of ${all} had to go anywhere`);
    return ` (${went} of ${all} stepped aside)`;
  });
test('and it is known several times sooner', () => {
  assert.ok(quick * 4 < slow, `${quick.toFixed(0)} ms, ${slow.toFixed(0)} when each was asked everything`);
  return ` (${quick.toFixed(0)} ms, ${slow.toFixed(0)} when each was asked everything)`;
});
test('a trace is crossed where it comes as near as the drawing is coarse', () => {
  const red = pieces([{ n: 2, verts: [[10, 10], [10, 50], [90, 50]] }, { n: 1, verts: [[0, 0], [5, 5]] }], 2, 100, 100, p => p);
  assert.equal(red.length, 8, 'one that carries too little is not drawn');
  assert.deepEqual([[12, 20, 30, 30], [13, 20, 30, 30], [0, 40, 95, 60]].map(q => crossed(red, q, 2)), [1, 0, 2]);
});
test('a title stays where it stood beside its shape while the sheet is moved', () => {
  let held = 0;
  for (const [kind, size] of Object.entries(kinds))
    for (let seed = 1; seed <= 12; seed++) {
      const base = sheet(seed * 7919, size), was = again(base), [dx, dy] = [(seed % 7) - 3, (seed % 5) - 2];
      const to = quickly(was, 1, 90, 1);
      const moved = q => [q[0] + dx, q[1] + dy, q[2] + dx, q[3] + dy];
      const titles = base.titles.map(({ of, q, x, y }, i) => ({ of, q: moved(q), x: x + dx, y: y + dy, held: { w: q[2] - q[0], h: q[3] - q[1], by: 1, at: to[i] && [(to[i][0] + to[i][2]) / 2 - x, (to[i][1] + to[i][3]) / 2 - y] } }));
      const fixed = base.taken.slice(0, 2), now = { ...base, titles, taken: [...fixed, ...titles.map(t => t.q)], centers: base.centers.map(([x, y]) => [x + dx, y + dy]), cores: base.cores.map(moved), atX: n => base.atX(n - dx), atY: n => base.atY(n - dy), paths: base.paths.map(p => ({ n: p.n, verts: p.verts.map(([x, y]) => [x + dx, y + dy]) })) };
      const next = quickly(now, 1, 90, 1);
      for (const [i, q] of to.entries()) {
        const want = moved(q || base.titles[i].q), clear = want[0] >= 2 && want[1] >= 2 && want[2] <= size.wide - 2 && want[3] <= size.high - 2 && !fixed.some(o => want[0] - 3 < o[2] + 3 && want[2] + 3 > o[0] - 3 && want[1] - 3 < o[3] + 3 && want[3] + 3 > o[1] - 3);
        if (q && !clear) break; // the edge is in its way, and those after it see where it went
        assert.deepEqual(next[i] || titles[i].q, want, `${kind}, sheet ${seed}: title ${i} hops`);
        held++;
      }
    }
  assert.ok(held > 60, `only ${held}`);
  return ` (${held})`;
});
test('where land stands up, a title goes away from the tip of the shape below it', () => {
  const none = new Int32Array(101 * 101), box = [150, 150, 250, 170];
  const ask = rise => stepAside([{ of: 0, q: [...box], x: 200, y: 100 }], { sheet: { wide: 500, high: 400, atX: n => clamp(Math.round(n / 5), 0, 100), atY: n => clamp(Math.round(n / 5), 0, 100) }, land: { side: 100, sum: none, ways: none }, taken: [], cores: [], centers: [[200, 100], [200, 270]], reach: [40, 40], rise, red: new Float64Array(0), pad: 1, beside: 90 })[0];
  assert.equal(ask(null), null, 'on flat land it stands well');
  const [x0, y0, x1, y1] = ask([60, 80]), far = (x, y, up) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - up - y1));
  assert.ok(far(200, 100, 60) < far(200, 270, 80), `it stands at ${[x0, y0, x1, y1]}`);
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
