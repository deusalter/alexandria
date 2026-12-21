// lab helper: crop a PNG.  node crop.mjs in.png out.png x y w h   (source pixels)
import { chromium } from 'playwright-core';
import fs from 'fs';
const [inp, out, x, y, w, h] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'msedge', headless: true });
const p = await b.newPage({ viewport: { width: +w, height: +h } });
const src = 'data:image/png;base64,' + fs.readFileSync(inp).toString('base64');
await p.setContent(`<body style="margin:0;overflow:hidden"><img style="position:absolute;left:${-x}px;top:${-y}px">`);
await p.evaluate((s) => new Promise((r) => { const i = document.images[0]; i.onload = r; i.src = s; }), src);
await p.screenshot({ path: out }); await b.close();
