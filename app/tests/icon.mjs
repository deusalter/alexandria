#!/usr/bin/env node
// The icon files are what Windows and macOS expect: every size is there, and every picture is the size it says it is.
import fs from 'node:fs';
import path from 'node:path';
import { createRunner, REPO_ROOT } from './ui-harness.mjs';

const runner = createRunner(), read = (f) => fs.readFileSync(path.join(REPO_ROOT, 'app', f));
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
const side = (png) => { same(png.subarray(1, 4).toString('latin1'), 'PNG', 'signature'); same(png.readUInt32BE(16), png.readUInt32BE(20), 'width and height'); return png.readUInt32BE(16); };
// A plain bitmap: its side, once its length, its header and its two ways of saying "empty" agree.
const bitmap = (b) => {
  const s = b.readInt32LE(4), row = Math.ceil(s / 32) * 4; let solid = 0;
  same([b.readUInt32LE(0), b.readInt32LE(8), b.readUInt16LE(12), b.readUInt16LE(14), b.readUInt32LE(16), b.length], [40, s * 2, 1, 32, 0, 40 + s * s * 4 + s * row], 'bitmap header');
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const a = b[40 + (y * s + x) * 4 + 3], empty = b[40 + s * s * 4 + y * row + (x >> 3)] >> (7 - (x & 7)) & 1; if (a > 200) solid++; same(empty, a ? 0 : 1, 'mask'); }
  if (solid < s * s * .3) throw new Error(`the ${s} pixel picture is nearly empty`); return s;
};
// macOS's four planes, unrolled.
const planes = (b) => {
  same(b.subarray(0, 4).toString('latin1'), 'ARGB', 'signature'); let n = 0;
  for (let i = 4; i < b.length;) { if (b[i] < 128) { n += b[i] + 1; i += b[i] + 2; } else { n += b[i] - 125; i += 2; } }
  return Math.sqrt(n / 4);
};

for (const f of ['app', 'book']) {
  await runner.check(`${f}.ico has every size Windows asks for`, () => {
    const b = read(`desktop/icons/${f}.ico`), n = b.readUInt16LE(4), sizes = []; same([b.readUInt16LE(0), b.readUInt16LE(2)], [0, 1], 'header');
    for (let i = 0; i < n; i++) { const o = 6 + 16 * i, s = b[o] || 256, at = b.readUInt32LE(o + 12); same((s < 256 ? bitmap : side)(b.subarray(at, at + b.readUInt32LE(o + 8))), s, 'picture'); sizes.push(s); }
    same(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256], 'sizes');
  });
  await runner.check(`${f}.icns has every size macOS asks for`, () => {
    const b = read(`desktop/icons/${f}.icns`), want = { ic04: 16, ic11: 32, ic05: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 }, got = {};
    same([b.toString('latin1', 0, 4), b.readUInt32BE(4)], ['icns', b.length], 'header');
    for (let at = 8; at < b.length; at += b.readUInt32BE(at + 4)) { const name = b.toString('latin1', at, at + 4); got[name] = (name === 'ic04' || name === 'ic05' ? planes : side)(b.subarray(at + 8, at + b.readUInt32BE(at + 4))); }
    same(got, want, 'pictures');
  });
}
await runner.check('app.png is 512 pixels', () => same(side(read('desktop/icons/app.png')), 512, 'side'));
await runner.check('the browser tab has its picture', () => { same(side(read('ui/icon.png')), 64, 'side'); if (!/<link rel="icon" href="icon\.png">/.test(read('ui/index.html').toString())) throw new Error('index.html does not name icon.png'); });
process.exit(runner.finish() ? 1 : 0);
