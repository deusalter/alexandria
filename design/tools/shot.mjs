#!/usr/bin/env node
// shot.mjs — screenshot / interaction / video / fps capture for Alexandria prototypes.
// Spins up its own ephemeral static server on the repo root and drives GPU-accelerated headless Edge.
//
//   node design/tools/shot.mjs <page> <out.png> [options]
//
//   <page>   path relative to the repo root (e.g. design/directions/foo/index.html#reader) or a full URL
//   <out>    PNG path (relative to cwd). Use "-" to skip the final screenshot (when steps take their own).
//
// Options
//   --w 1600 --h 1000      viewport size (default 1600x1000)
//   --scale 1              deviceScaleFactor (2 for retina-quality mockup renders)
//   --wait 1500            ms to wait after load before acting (default 1500)
//   --full                 full-page screenshot
//   --selector "css"       screenshot only this element
//   --steps '<json>'       JSON array of steps, or a path to a .json file containing one (see below)
//   --video out.webm       record the session as video (viewport-sized)
//   --duration 6000        with --video and no steps: how long to record (ms)
//   --fps 4000             measure requestAnimationFrame rate for N ms and print stats
//   --quiet                do not echo page console output (errors are always printed)
//
// Steps (executed in order):
//   {"click":"css"} {"dblclick":"css"} {"hover":"css"} {"clickAt":[x,y]} {"move":[x,y]}
//   {"drag":[[x1,y1],[x2,y2]],"ms":600}   {"wheel":[dx,dy],"at":[x,y]}   {"scrollTo":"css"}
//   {"type":"text","into":"css"}  {"key":"Escape"}  {"wait":500}  {"waitFor":"css"}
//   {"eval":"js expression"}  (result is printed)   {"goto":"path-or-url"}
//   {"shot":"name.png"}  {"shot":"name.png","selector":"css"}  {"shot":"name.png","full":true}
//   {"fps":3000}
//
// Exit code is non-zero if the page threw an uncaught error (pageerror), so agents notice breakage.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createStaticServer, listen, ROOT } from './static.mjs';

const argv = process.argv.slice(2);
const flags = {}; const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    if (['full', 'quiet'].includes(k)) flags[k] = true; else flags[k] = argv[++i];
  } else pos.push(a);
}
if (pos.length < 1) { console.error(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 30).join('\n')); process.exit(2); }

const [page0, out0 = '-'] = pos;
const W = parseInt(flags.w || '1600', 10), H = parseInt(flags.h || '1000', 10);
const scale = parseFloat(flags.scale || '1');
const wait = parseInt(flags.wait || '1500', 10);

let steps = [];
if (flags.steps) {
  const raw = flags.steps.trim().startsWith('[') ? flags.steps : fs.readFileSync(flags.steps, 'utf8');
  steps = JSON.parse(raw);
}

const server = createStaticServer(ROOT);
const port = await listen(server, 0);
const base = `http://127.0.0.1:${port}/`;
const toUrl = (p) => /^https?:\/\//.test(p) ? p : base + p.replace(/\\/g, '/').replace(/^\.?\//, '');

const ensureDir = (f) => fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });

const browser = await chromium.launch({
  channel: 'msedge', headless: true,
  args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu',
    '--force_high_performance_gpu', '--enable-features=Vulkan,WebGPU', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--hide-scrollbars',
    '--autoplay-policy=no-user-gesture-required'],
});
let videoDir = null;
const ctxOpts = { viewport: { width: W, height: H }, deviceScaleFactor: scale };
if (flags.video) {
  videoDir = fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '.', 'shotvid-'));
  ctxOpts.recordVideo = { dir: videoDir, size: { width: W, height: H } };
}
const ctx = await browser.newContext(ctxOpts);
const page = await ctx.newPage();
let pageErrors = 0;
page.on('pageerror', (e) => { pageErrors++; console.error('[pageerror]', e.message); });
page.on('console', (m) => {
  const t = m.type();
  if (t === 'error') { if (!/favicon|status of 404/.test(m.text())) console.error('[console.error]', m.text()); }
  else if (!flags.quiet && (t === 'warning' || t === 'log' || t === 'info')) console.log(`[console.${t}]`, m.text().slice(0, 400));
});
page.on('requestfailed', (r) => console.error('[requestfailed]', r.url().replace(base, ''), r.failure()?.errorText || ''));
page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.error(`[http ${r.status()}]`, r.url().replace(base, '')); });

async function measureFps(ms) {
  const r = await page.evaluate((ms) => new Promise((res) => {
    const t = []; let last = performance.now(); const start = last;
    function f(now) { t.push(now - last); last = now; if (now - start < ms) requestAnimationFrame(f); else res(t); }
    requestAnimationFrame(f);
  }), ms);
  const s = [...r].sort((a, b) => a - b); const avg = r.reduce((a, b) => a + b, 0) / r.length;
  const p = (q) => s[Math.min(s.length - 1, Math.floor(s.length * q))];
  console.log(`[fps] frames=${r.length} avg=${(1000 / avg).toFixed(1)}fps avgFrame=${avg.toFixed(2)}ms p50=${p(0.5).toFixed(1)}ms p95=${p(0.95).toFixed(1)}ms worst=${s[s.length - 1].toFixed(1)}ms`);
}
async function shot(file, o = {}) {
  ensureDir(file);
  if (o.selector) await page.locator(o.selector).first().screenshot({ path: file });
  else await page.screenshot({ path: file, fullPage: !!o.full });
  console.log('[shot]', file);
}

try {
  await page.goto(toUrl(page0), { waitUntil: 'load', timeout: 45000 });
  await page.waitForTimeout(wait);
  for (const s of steps) {
    if (s.click) await page.locator(s.click).first().click({ timeout: 8000 });
    else if (s.dblclick) await page.locator(s.dblclick).first().dblclick({ timeout: 8000 });
    else if (s.hover) await page.locator(s.hover).first().hover({ timeout: 8000 });
    else if (s.clickAt) await page.mouse.click(s.clickAt[0], s.clickAt[1]);
    else if (s.move) await page.mouse.move(s.move[0], s.move[1], { steps: s.steps || 12 });
    else if (s.drag) {
      const [[x1, y1], [x2, y2]] = s.drag;
      await page.mouse.move(x1, y1); await page.mouse.down();
      await page.mouse.move(x2, y2, { steps: Math.max(4, Math.round((s.ms || 500) / 16)) }); await page.mouse.up();
    } else if (s.wheel) {
      const at = s.at || [W / 2, H / 2]; await page.mouse.move(at[0], at[1]); await page.mouse.wheel(s.wheel[0], s.wheel[1]);
    } else if (s.scrollTo) await page.locator(s.scrollTo).first().scrollIntoViewIfNeeded();
    else if (s.type !== undefined) { if (s.into) await page.locator(s.into).first().click(); await page.keyboard.type(s.type, { delay: s.delay ?? 25 }); }
    else if (s.key) await page.keyboard.press(s.key);
    else if (s.wait) await page.waitForTimeout(s.wait);
    else if (s.waitFor) await page.waitForSelector(s.waitFor, { timeout: 10000 });
    else if (s.eval) console.log('[eval]', JSON.stringify(await page.evaluate(s.eval)));
    else if (s.goto) { await page.goto(toUrl(s.goto), { waitUntil: 'load' }); await page.waitForTimeout(s.waitAfter ?? wait); }
    else if (s.shot) await shot(s.shot, s);
    else if (s.fps) await measureFps(s.fps);
    else console.error('[steps] unknown step', JSON.stringify(s));
  }
  if (flags.fps) await measureFps(parseInt(flags.fps, 10));
  if (flags.video && !steps.length) await page.waitForTimeout(parseInt(flags.duration || '6000', 10));
  if (out0 !== '-') await shot(out0, { full: flags.full, selector: flags.selector });
} catch (err) {
  console.error('[shot.mjs error]', err.message.split('\n')[0]);
  pageErrors++;
} finally {
  const video = flags.video ? page.video() : null;
  await ctx.close();
  if (video) { ensureDir(flags.video); const p = await video.path(); fs.copyFileSync(p, flags.video); console.log('[video]', flags.video); fs.rmSync(videoDir, { recursive: true, force: true }); }
  await browser.close();
  server.close();
}
process.exit(pageErrors ? 1 : 0);
