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

const png = (set, size) => Buffer.from(set[size].split(',')[1], 'base64');
// Windows: a directory of pictures, each a PNG.
function ico(set) {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256], pics = sizes.map((s) => png(set, s)), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length; sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pics[i].length, o + 8); head.writeUInt32LE(at, o + 12); at += pics[i].length; });
  return Buffer.concat([head, ...pics]);
}
// macOS: named blocks. The second name of a size is the same picture for a sharper screen.
function icns(set) {
  const blocks = [['icp4', 16], ['ic11', 32], ['icp5', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]].map(([name, s]) => { const p = png(set, s), h = Buffer.alloc(8); h.write(name, 0, 'latin1'); h.writeUInt32BE(p.length + 8, 4); return Buffer.concat([h, p]); });
  const head = Buffer.alloc(8); head.write('icns', 0, 'latin1'); head.writeUInt32BE(8 + blocks.reduce((n, b) => n + b.length, 0), 4); return Buffer.concat([head, ...blocks]);
}
fs.mkdirSync(OUT, { recursive: true });
const files = { 'desktop/icons/app.ico': ico(icons.windows), 'desktop/icons/app.icns': icns(icons.mac), 'desktop/icons/app.png': png(icons.windows, 512), 'desktop/icons/book.ico': ico(icons.file), 'desktop/icons/book.icns': icns(icons.file), 'ui/icon.png': png(icons.windows, 64) };
for (const [f, data] of Object.entries(files)) { fs.writeFileSync(path.join(APP, f), data); console.log(f, Math.round(data.length / 1024) + ' KB'); }
