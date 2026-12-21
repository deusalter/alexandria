// Draw the icon at every size and write app/desktop/icons and app/ui/icon.png.   node scripts/icon/make.mjs
// Needs Microsoft Edge and a graphics card that has WebGL2. The results are in git, so nobody has to run this to build the app.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), OUT = path.join(APP, 'desktop', 'icons');
const serve = { '/draw.js': 'scripts/icon/draw.js', '/ui/themes/mordant/grow.js': 'ui/themes/mordant/grow.js', '/ui/themes/mordant/wash.js': 'ui/themes/mordant/wash.js' };
const server = http.createServer((q, r) => { const f = serve[q.url]; r.setHeader('content-type', f ? 'text/javascript' : 'text/html'); r.end(f ? fs.readFileSync(path.join(APP, f)) : '<!doctype html><script type="module" src="/draw.js"></script>'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=default', '--ignore-gpu-blocklist'] });
let icons;
try {
  const page = await browser.newPage(); page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
  await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => window.ICONS, null, { timeout: 60000 });
  icons = await page.evaluate(() => window.ICONS);
} finally { await browser.close(); server.close(); }

const png = (set, size) => Buffer.from(set[size].png, 'base64'), rgba = (set, size) => Buffer.from(set[size].rgba, 'base64');
// Below 256 pixels some Windows programs only read a plain bitmap: blue green red alpha from the bottom row up, then one bit a pixel for what is empty.
function dib(set, s) {
  const from = rgba(set, s), row = Math.ceil(s / 32) * 4, b = Buffer.alloc(40 + s * s * 4 + row * s);
  b.writeUInt32LE(40, 0); b.writeInt32LE(s, 4); b.writeInt32LE(s * 2, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(32, 14); b.writeUInt32LE(b.length - 40, 20);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const p = (y * s + x) * 4, up = s - 1 - y, q = 40 + (up * s + x) * 4;
    b[q] = from[p + 2]; b[q + 1] = from[p + 1]; b[q + 2] = from[p]; b[q + 3] = from[p + 3];
    if (!from[p + 3]) b[40 + s * s * 4 + up * row + (x >> 3)] |= 128 >> (x & 7);
  }
  return b;
}
// macOS keeps 16 and 32 pixels as four planes, alpha red green blue, each with its runs counted.
function argb(set, s) {
  const from = rgba(set, s), out = [];
  for (const c of [3, 0, 1, 2]) {
    const v = Array.from({ length: s * s }, (_, i) => from[i * 4 + c]), run = (i) => { let n = 1; while (n < 130 && i + n < v.length && v[i + n] === v[i]) n++; return n; };
    for (let i = 0; i < v.length;) {
      const n = run(i); if (n > 2) { out.push(n + 125, v[i]); i += n; continue; }
      const start = i; while (i < v.length && i - start < 128 && run(i) < 3) i++; out.push(i - start - 1, ...v.slice(start, i));
    }
  }
  return Buffer.concat([Buffer.from('ARGB', 'latin1'), Buffer.from(out)]);
}
// Windows: a directory of pictures.
function ico(set) {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256], pics = sizes.map((s) => (s < 256 ? dib(set, s) : png(set, s))), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length; sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pics[i].length, o + 8); head.writeUInt32LE(at, o + 12); at += pics[i].length; });
  return Buffer.concat([head, ...pics]);
}
// macOS: named blocks. The second name of a size is the same picture for a sharper screen.
function icns(set) {
  const blocks = [['ic04', 16], ['ic11', 32], ['ic05', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]].map(([name, s]) => { const p = name === 'ic04' || name === 'ic05' ? argb(set, s) : png(set, s), h = Buffer.alloc(8); h.write(name, 0, 'latin1'); h.writeUInt32BE(p.length + 8, 4); return Buffer.concat([h, p]); });
  const head = Buffer.alloc(8); head.write('icns', 0, 'latin1'); head.writeUInt32BE(8 + blocks.reduce((n, b) => n + b.length, 0), 4); return Buffer.concat([head, ...blocks]);
}
fs.mkdirSync(OUT, { recursive: true });
const files = { 'desktop/icons/app.ico': ico(icons.windows), 'desktop/icons/app.icns': icns(icons.mac), 'desktop/icons/app.png': png(icons.windows, 512), 'desktop/icons/book.ico': ico(icons.file), 'desktop/icons/book.icns': icns(icons.file), 'ui/icon.png': png(icons.windows, 64) };
for (const [f, data] of Object.entries(files)) { fs.writeFileSync(path.join(APP, f), data); console.log(f, Math.round(data.length / 1024) + ' KB'); }
