#!/usr/bin/env node
// sheet.mjs — labelled contact sheets for the Alexandria exhibition.
//
//   node design/tools/sheet.mjs <spec.json> <out.png> [--scale 1] [--keep-html]
//
// Renders a JSON spec to an HTML page (written next to the PNG as <out>.html, so the sheet can also be
// opened in a browser at full fidelity) and captures it as one PNG with headless Edge.
//
// Spec:
// {
//   "kicker": "Alexandria — design exploration",        small line above the title
//   "title": "Master contact sheet",
//   "subtitle": "Nine visual identities …",
//   "footer": "free text",
//   "theme": "dark" | "grey" | "paper",                  default dark
//   "width": 4800,                                       sheet width in CSS px
//   "columns": 3,                                        default column count
//   "aspect": "16/10",                                   default cell image aspect (images are fitted, never cropped)
//   "unit": 1,                                          type scale (default width/4800)
//   "sections": [
//     { "title": "01 · Progressive Proof", "note": "one or two sentences", "columns": 4, "aspect": "16/10",
//       "swatches": ["#111", …],                         optional palette strip
//       "items": [ { "src": "design/…/x.png", "label": "Library", "caption": "…", "tag": "PROTOTYPE", "span": 2, "aspect": "16/9" } ] }
//   ]
// }
// `src` is repo-relative. Every cell prints its label, caption, tag and source path, so nothing on a sheet is anonymous.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createStaticServer, listen, ROOT } from './static.mjs';

const argv = process.argv.slice(2);
const flags = {}; const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--keep-html') flags.keepHtml = true;
  else if (a.startsWith('--')) flags[a.slice(2)] = argv[++i];
  else pos.push(a);
}
if (pos.length < 2) { console.error('usage: node design/tools/sheet.mjs <spec.json> <out.png> [--scale 1]'); process.exit(2); }
const spec = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
const outPng = path.resolve(pos[1]);
const outHtml = outPng.replace(/\.png$/i, '.html');
let scale = parseFloat(flags.scale || spec.scale || '1');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const url = (p) => '/' + String(p).replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');

const themes = {
  dark: { bg: '#0d0d0e', fg: '#ecebe6', dim: '#8d8c86', rule: '#2c2c2e', cell: '#161617', tag: '#d9c27a' },
  grey: { bg: '#3a3a3b', fg: '#f3f2ee', dim: '#b3b2ac', rule: '#555557', cell: '#2f2f30', tag: '#f0d98c' },
  paper: { bg: '#eeeae0', fg: '#1b1a18', dim: '#6c6a63', rule: '#c9c4b6', cell: '#e2ddd0', tag: '#8a3a1c' },
};
const T = themes[spec.theme] || themes.dark;
const W = spec.width || 4800;
const U = spec.unit || W / 4800; // unit scale so type keeps proportion at any sheet width (override with spec.unit)

const missing = [];
function cell(it, sec) {
  const abs = path.join(ROOT, it.src || '');
  const ok = it.src && fs.existsSync(abs);
  if (!ok) missing.push(it.src);
  const aspect = it.aspect || sec.aspect || spec.aspect || '16/10';
  const span = it.span ? ` style="grid-column: span ${it.span}"` : '';
  const media = ok
    ? `<img src="${url(it.src)}" alt="${esc(it.label)}">`
    : `<div class="missing">missing: ${esc(it.src)}</div>`;
  return `<figure${span}>
    <div class="frame" style="aspect-ratio:${aspect}">${media}</div>
    <figcaption>
      <div class="l1">${it.tag ? `<span class="tag">${esc(it.tag)}</span>` : ''}<span class="label">${esc(it.label)}</span></div>
      ${it.caption ? `<div class="cap">${esc(it.caption)}</div>` : ''}
      ${it.src ? `<div class="path">${esc(it.src)}</div>` : ''}
    </figcaption>
  </figure>`;
}
function section(sec) {
  const cols = sec.columns || spec.columns || 3;
  const sw = (sec.swatches || []).map((h) => `<i style="background:${esc(h)}"></i>`).join('');
  return `<section>
    ${sec.title || sec.note ? `<header class="sh">
      ${sec.title ? `<h2>${esc(sec.title)}</h2>` : ''}
      ${sec.tagline ? `<p class="tagline">${esc(sec.tagline)}</p>` : ''}
      ${sec.note ? `<p class="note">${esc(sec.note)}</p>` : ''}
      ${sw ? `<div class="sw">${sw}</div>` : ''}
    </header>` : ''}
    <div class="grid" style="grid-template-columns: repeat(${cols}, minmax(0, 1fr))">
      ${(sec.items || []).map((it) => cell(it, sec)).join('\n')}
    </div>
  </section>`;
}

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(spec.title || 'Contact sheet')}</title>
<link rel="stylesheet" href="/design/shared/fonts/fonts.css">
<style>
  :root { --u: ${U}px; }
  * { box-sizing: border-box; margin: 0; }
  html { background: ${T.bg}; }
  body { width: ${W}px; margin: 0 auto; padding: calc(96 * var(--u)) calc(96 * var(--u)) calc(72 * var(--u)); background: ${T.bg}; color: ${T.fg};
         font-family: 'Archivo', 'IBM Plex Sans', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  .mast { display: grid; grid-template-columns: 1fr auto; align-items: end; gap: calc(64 * var(--u)); padding-bottom: calc(40 * var(--u)); border-bottom: calc(3 * var(--u)) solid ${T.fg}; }
  .kicker { font: 500 calc(26 * var(--u))/1.2 'Commit Mono', 'JetBrains Mono', monospace; letter-spacing: .14em; text-transform: uppercase; color: ${T.dim}; margin-bottom: calc(18 * var(--u)); }
  h1 { font: 400 calc(132 * var(--u))/0.98 'Newsreader', 'Source Serif 4', serif; letter-spacing: -0.015em; }
  .subtitle { font: 400 calc(40 * var(--u))/1.35 'Newsreader', 'Source Serif 4', serif; color: ${T.dim}; max-width: 62em; margin-top: calc(22 * var(--u)); }
  .stamp { font: 400 calc(24 * var(--u))/1.5 'Commit Mono', monospace; color: ${T.dim}; text-align: right; white-space: pre-line; }
  section { margin-top: calc(84 * var(--u)); }
  .sh { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); column-gap: calc(64 * var(--u)); align-items: baseline; padding-bottom: calc(22 * var(--u)); margin-bottom: calc(30 * var(--u)); border-bottom: calc(1.5 * var(--u)) solid ${T.rule}; }
  h2 { font: 500 calc(64 * var(--u))/1.05 'Newsreader', serif; letter-spacing: -0.01em; grid-column: 1; }
  .tagline { font: italic 400 calc(34 * var(--u))/1.3 'Newsreader', serif; color: ${T.fg}; grid-column: 2; }
  .note { font: 400 calc(27 * var(--u))/1.45 'Archivo', sans-serif; color: ${T.dim}; grid-column: 2; margin-top: calc(10 * var(--u)); max-width: 70em; }
  .sw { grid-column: 1; display: flex; gap: 0; margin-top: calc(18 * var(--u)); height: calc(26 * var(--u)); }
  .sw i { flex: 1; max-width: calc(90 * var(--u)); border: calc(1 * var(--u)) solid ${T.rule}; }
  .grid { display: grid; gap: calc(44 * var(--u)) calc(36 * var(--u)); }
  figure { min-width: 0; }
  .frame { width: 100%; background: ${T.cell}; outline: calc(1.5 * var(--u)) solid ${T.rule}; display: grid; place-items: center; overflow: hidden; }
  .frame img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .missing { font: 400 calc(22 * var(--u))/1.3 'Commit Mono', monospace; color: #e0664a; padding: 1em; word-break: break-all; }
  figcaption { padding-top: calc(14 * var(--u)); }
  .l1 { display: flex; align-items: baseline; gap: calc(14 * var(--u)); }
  .label { font: 600 calc(30 * var(--u))/1.2 'Archivo', sans-serif; letter-spacing: .005em; }
  .tag { font: 500 calc(19 * var(--u))/1 'Commit Mono', monospace; letter-spacing: .12em; text-transform: uppercase; color: ${T.tag}; border: calc(1.5 * var(--u)) solid currentColor; padding: calc(5 * var(--u)) calc(8 * var(--u)) calc(4 * var(--u)); white-space: nowrap; position: relative; top: calc(-3 * var(--u)); }
  .cap { font: 400 calc(24 * var(--u))/1.4 'Archivo', sans-serif; color: ${T.dim}; margin-top: calc(6 * var(--u)); }
  .path { font: 400 calc(17 * var(--u))/1.3 'Commit Mono', monospace; color: ${T.dim}; opacity: .75; margin-top: calc(7 * var(--u)); word-break: break-all; }
  footer { margin-top: calc(90 * var(--u)); padding-top: calc(24 * var(--u)); border-top: calc(1.5 * var(--u)) solid ${T.rule}; font: 400 calc(22 * var(--u))/1.5 'Commit Mono', monospace; color: ${T.dim}; white-space: pre-line; }
</style></head><body>
<div class="mast">
  <div>
    ${spec.kicker ? `<div class="kicker">${esc(spec.kicker)}</div>` : ''}
    <h1>${esc(spec.title || '')}</h1>
    ${spec.subtitle ? `<p class="subtitle">${esc(spec.subtitle)}</p>` : ''}
  </div>
  ${spec.stamp ? `<div class="stamp">${esc(spec.stamp)}</div>` : ''}
</div>
${(spec.sections || []).map(section).join('\n')}
${spec.footer ? `<footer>${esc(spec.footer)}</footer>` : ''}
</body></html>`;

fs.mkdirSync(path.dirname(outPng), { recursive: true });
fs.writeFileSync(outHtml, html);
if (missing.length) console.error(`sheet: ${missing.length} missing image(s):\n  ` + missing.join('\n  '));

const server = createStaticServer(ROOT);
const port = await listen(server, 0);
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] });
try {
  const rel = path.relative(ROOT, outHtml).replace(/\\/g, '/');
  let ctx = await browser.newContext({ viewport: { width: W, height: 1200 }, deviceScaleFactor: 1 });
  let page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/${rel}`, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((im) => (im.decode ? im.decode().catch(() => {}) : null)));
  });
  const height = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
  const LIMIT = 16000; // Chromium cannot reliably capture surfaces beyond ~16384 device px
  const maxScale = Math.min(LIMIT / height, LIMIT / W);
  if (scale > maxScale) { console.error(`sheet: scale ${scale} would exceed capture limits (${W}x${height}); using ${maxScale.toFixed(3)}`); scale = Math.floor(maxScale * 1000) / 1000; }
  if (scale !== 1) {
    await ctx.close();
    ctx = await browser.newContext({ viewport: { width: W, height: 1200 }, deviceScaleFactor: scale });
    page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/${rel}`, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((im) => (im.decode ? im.decode().catch(() => {}) : null)));
    });
  }
  await page.screenshot({ path: outPng, fullPage: true });
  console.log(`sheet: ${path.relative(process.cwd(), outPng)}  ${Math.round(W * scale)}x${Math.round(height * scale)}  (${(fs.statSync(outPng).size / 1e6).toFixed(1)} MB)`);
} finally {
  await browser.close();
  server.close();
}
