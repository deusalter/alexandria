#!/usr/bin/env node
// Where your notes and the names of their folders stand in the sky and on the water, when there are few and when there are many.
import assert from 'node:assert/strict';
import { milkyWay } from '../ui/graphs/celestial/js/yours.js';
import { lanterns } from '../ui/graphs/murmuration/js/yours.js';
import { page } from '../ui/graphs/pixelfield/js/yours.js';

const W = 1280, H = 800, CORNER = [370, 72];
let written = [];
const pen = new Proxy({}, {
  get: (_, what) => {
    if (what === 'measureText') return (s) => ({ width: 9 * s.length });
    if (/^create/.test(what)) return () => ({ addColorStop() {} });
    if (what === 'translate') return (x, y) => written.push([x, y]); // the sky writes letter by letter
    if (what === 'strokeText') return (s, x, y) => s.length > 1 && written.push([x, y]);
    return () => {};
  },
  set: () => true,
});
globalThis.document = { createElement: () => ({ getContext: () => pen }) };

const tanH = Math.tan((19.5 * Math.PI) / 180), tilt = Math.atan(tanH / 2), up = Math.sin(tilt), on = Math.cos(tilt);
const camera = () => ({ fwd: [0, up, -on], right: [1, 0, 0], up: [0, on, up], tanH, horizon: H * 0.75 });
const project = (x, y, z, out) => {
  const th = Math.acos(z), a = Math.atan2(y, x);
  return Object.assign(out, { x: W / 2 + 230 * th * Math.cos(a), y: H / 2 + 230 * th * Math.sin(a), th });
};
const GRAPHS = {
  celestial: milkyWay({ sky: { C: 0 }, project, edge: () => 2, view: () => ({ key: '', scale: 230, zoom: 1 }), bring() {} }),
  murmuration: lanterns({ sky: camera, home: camera, reduced: true, corner: CORNER }),
};
/** The notes and the middle of each folder's name in the window; folders: how many notes there are in each. */
function drawn(graph, folders) {
  let count = 0;
  const all = folders.map((n, k) => ({ name: `Folder ${k}`, notes: Array.from({ length: n }, () => count++) }));
  const of = () => new Float32Array(count), notes = { count, folders: all, weight: of().fill(0.5), x: of(), y: of(), r: of(), seen: new Uint8Array(count) };
  const place = GRAPHS[graph](notes);
  place.step(0, 0, { w: W, h: H });
  const names = all.map((_, k) => {
    written = [];
    place.names(pen, (f) => (f === k ? 1 : 0));
    const mine = graph === 'celestial' ? written.slice((written.length / all.length) * k, (written.length / all.length) * (k + 1)) : [written[k]];
    return [0, 1].map((q) => mine.reduce((sum, p) => sum + p[q], 0) / mine.length);
  });
  return { names, notes: all.map((f) => f.notes.map((n) => [notes.x[n], notes.y[n]])) };
}

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL: ${name} — ${e.message}`);
  }
};
for (const graph of Object.keys(GRAPHS))
  test(`${graph}: a note or two alone stand near the name of their folder, and not under it`, () => {
    for (const folders of [[1], [2], [1, 1]]) {
      const at = drawn(graph, folders);
      at.names.forEach((name, k) => {
        for (const note of at.notes[k]) {
          const far = Math.hypot(note[0] - name[0], note[1] - name[1]);
          assert.ok(far < 190 && far > 12, `${folders} notes: one stands ${Math.round(far)} from its name`);
        }
      });
    }
  });
test('murmuration: no name of a folder lies under the bar at the foot', () => {
  for (const folders of [[40, 30, 60, 20, 30, 40, 20, 10], [5, 9, 3], [300, 4]])
    for (const [x, y] of drawn('murmuration', folders).names) assert.ok(x - 36 > CORNER[0] || y + 12 < H - CORNER[1], `one at ${Math.round(x)}, ${Math.round(y)}`);
});
test('celestial: many notes go all along the stretch of their folder', () => {
  const { notes } = drawn('celestial', [200]), turn = notes[0].map(([x, y]) => Math.floor(((Math.atan2(y - H / 2, x - W / 2) + Math.PI) / Math.PI / 2) * 11.999));
  assert.equal(new Set(turn).size, 12);
});
test('pixelfield: what is written stands in the middle of the paper, however little it is', () => {
  for (const names of [['Garden'], ['A long name for a folder'], ['Garden', 'Kitchen']]) {
    const eye = { x: 0, y: 0, z: 1, w: W, h: H, home: 1 }, papers = [], drawn = [], count = names.length;
    const pad = { fillRect: (x, y, w, h) => papers.push([x + w / 2, y + h / 2]), drawImage: (_, x, y, w, h) => drawn.push([x, x + w, y + h / 2]) };
    const of = () => new Float32Array(count), notes = { count, folders: names.map((name, k) => ({ name, notes: [k] })), title: () => 'Leaf mould', x: of(), y: of(), r: of(), seen: new Uint8Array(count), begun: of().fill(1) };
    const letters = () => ({ font: '', measureText(s) { return { width: parseFloat(/([\d.]+)px/.exec(this.font)[1]) * 0.45 * s.length }; }, fillText() {}, strokeText() {}, putImageData() {}, getImageData: () => ({ data: [] }) });
    globalThis.document = { createElement: () => ({ getContext: letters }) };
    const sheet = page({ eye: () => eye, clouds: () => [], ink: () => ({ id: 'x', ink: '', paper: '' }), bring() {} })(notes);
    sheet.step(0, 0, {}); sheet.under(pad); sheet.names(pad, () => 1);
    const lines = [...drawn, ...[...notes.x].map((x, k) => [x - notes.r[k], x + notes.r[k], notes.y[k]])];
    const middle = (from, to) => (Math.min(...from) + Math.max(...to)) / 2, x = middle(lines.map((l) => l[0]), lines.map((l) => l[1])), y = middle(lines.map((l) => l[2]), lines.map((l) => l[2]));
    assert.ok(Math.abs(x - W / 2) < 12 && Math.abs(y - H / 2) < 30, `${names}: it stands around ${Math.round(x)}, ${Math.round(y)}`);
    assert.ok(Math.abs(papers[0][0] - x) < 30 && Math.abs(papers[0][1] - y) < 30, `${names}: its paper lies around ${papers[0].map(Math.round)}`);
  }
});
test('pixelfield: between a few books your page lies in the window, and not on the way from one to another', () => {
  const eye = { x: 0, y: 0, z: 1, w: W, h: H, home: 1 }, letters = () => ({ font: '', measureText(s) { return { width: parseFloat(/([\d.]+)px/.exec(this.font)[1]) * 0.45 * s.length }; }, fillText() {}, strokeText() {}, putImageData() {}, getImageData: () => ({ data: [] }) });
  globalThis.document = { createElement: () => ({ getContext: letters }) };
  for (const books of [[[-420, 0], [420, 0]], [[-300, -200], [300, 200]], [[-400, 0], [0, -200], [0, 200], [300, 0]]]) {
    const clouds = books.map(([x, y]) => ({ x, y, r: 90 })), ways = clouds.slice(1).map((c) => [clouds[0], c]), papers = [];
    const notes = { count: 2, folders: [{ name: 'Ideas', notes: [0, 1] }], title: () => 'Leaf mould', x: new Float32Array(2), y: new Float32Array(2), r: new Float32Array(2), seen: new Uint8Array(2), begun: new Float32Array(1).fill(1) };
    const sheet = page({ eye: () => eye, clouds: () => clouds, sea: () => ({ x: 0, y: 0, w: W - 60, h: H - 60, ways }), ink: () => ({ id: 'x', ink: '', paper: '' }), bring() {} })(notes);
    sheet.step(0, 0, {}); sheet.under({ fillRect: (...r) => papers.push(r), drawImage() {} });
    const [x, y, w, h] = papers[0], inside = ([a, b]) => a > x && a < x + w && b > y && b < y + h;
    assert.ok(x >= 0 && y >= 0 && x + w <= W && y + h <= H, `${books}: it lies at ${papers[0].map(Math.round)}, beyond the window`);
    for (const [a, b] of ways) for (let t = 0; t <= 1; t += 0.01) assert.ok(!inside([W / 2 + a.x + (b.x - a.x) * t, H / 2 + a.y + (b.y - a.y) * t]), `${books}: a way runs through it, at ${papers[0].map(Math.round)}`);
  }
});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
