#!/usr/bin/env node
// The icon files are what Windows and macOS expect: every size is there, and every picture is the size it says it is.
import fs from 'node:fs';
import path from 'node:path';
import { createRunner, REPO_ROOT } from './ui-harness.mjs';

const runner = createRunner(), read = (f) => fs.readFileSync(path.join(REPO_ROOT, 'app', f));
const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
const side = (png) => { same(png.subarray(1, 4).toString('latin1'), 'PNG', 'signature'); same(png.readUInt32BE(16), png.readUInt32BE(20), 'width and height'); return png.readUInt32BE(16); };

for (const f of ['app', 'book']) {
  await runner.check(`${f}.ico has every size Windows asks for`, () => {
    const b = read(`desktop/icons/${f}.ico`), n = b.readUInt16LE(4), sizes = [];
    for (let i = 0; i < n; i++) { const o = 6 + 16 * i, s = b[o] || 256, at = b.readUInt32LE(o + 12); same(side(b.subarray(at, at + b.readUInt32LE(o + 8))), s, 'picture'); sizes.push(s); }
    same(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256], 'sizes');
  });
  await runner.check(`${f}.icns has every size macOS asks for`, () => {
    const b = read(`desktop/icons/${f}.icns`), want = { icp4: 16, ic11: 32, icp5: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 }, got = {};
    same(b.readUInt32BE(4), b.length, 'length');
    for (let at = 8; at < b.length; at += b.readUInt32BE(at + 4)) got[b.toString('latin1', at, at + 4)] = side(b.subarray(at + 8, at + b.readUInt32BE(at + 4)));
    same(got, want, 'pictures');
  });
}
await runner.check('the picture for the browser tab is square', () => same(side(read('ui/icon.png')), 64, 'side'));
process.exit(runner.finish() ? 1 : 0);
