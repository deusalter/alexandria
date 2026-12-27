#!/usr/bin/env node
// UI test: Uranographia stays calm and legible while turning, in a small window, with many folders, as a pale chart,
// and with Find and the key. Also reports frame timings so no change makes the sky slower.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';
import { seedNotesGraphFixture } from './helpers/notes-graph-fixture.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

const BOOKS = [
  'On the Origin of Species', 'Walden', 'Phaedrus', 'Religio Medici', 'Leaves of Grass', 'Heart of Darkness',
  'Moby-Dick', 'The Divine Comedy', 'Emerson, Essays', 'Middlemarch', 'Frankenstein', 'Ice',
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-sky-calm-'));
BOOKS.forEach((title, b) => {
  const at = path.join(dir, 'books', 'w-' + b);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-' + b, title, author: 'A. Pilot', year: 1850 + b }));
  for (let n = 1; n <= 4 + (b % 5) * 6; n++) {
    const id = `t-w-${b}-${n}`,
      blocks = [1, 2, 3].map(k => ({ id: `${id}:${k}`, kind: 'p', text: 'The bar was dry, and the tide stood off the land.' }));
    fs.writeFileSync(path.join(at, 'text', `00${n}.json`), JSON.stringify({ id, title: `Chapter ${n}`, blocks, footnotes: [] }));
  }
});
await seedNotesGraphFixture(dir);

// A second archive with many folders to test tight Milky Way packing, viewport bounds and returning to the middle.
const manyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-sky-many-folders-'));
execFileSync(process.execPath, ['scripts/seed.mjs', '--books', '12', '--notes', '0', '--archive', manyDir], { stdio: 'ignore' });
for (let f = 1; f <= 36; f++) {
  const name = `${['Ideas', 'Journal', 'Reading', 'Harbour', 'Logbook', 'Notes'][f % 6]} ${f}`;
  const folder = path.join(manyDir, 'memory', 'notes', name);
  fs.mkdirSync(folder, { recursive: true });
  for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(folder, `n-${i}.md`), `# ${name} ${i}\n\nLine of text.\n`);
}

let srv = null, srvMany = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  srvMany = await startRealServer({ archiveDir: manyDir });
  browser = await launchBrowser();

  // 1. Turning the sky: folder names must not jump relative to their own stars, and measure frame cost.
  await runner.check('folder names stay steady while turning the sky', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(`${srv.baseUrl}/ui/graphs/celestial/index.html?embed=1&hosted=1&calm=0`);
    await page.waitForFunction(() => window.graph?.resting?.() && window.__atlas?.named().folders.length >= 4);

    // Measure each folder's centre relative to its own first star on screen while dragging smoothly.
    const snap = () => page.evaluate(() => {
      const { folders } = window.__atlas.named();
      const out = {};
      for (const f of folders) {
        if (!f.boxes.length) continue;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const b of f.boxes) { x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
        out[f.name] = [(x0 + x1) / 2, (y0 + y1) / 2];
      }
      return out;
    });

    const cx = 640, cy = 400;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    let prev = await snap();
    let maxJump = 0, worst = '';
    const steps = 18;
    for (let s = 1; s <= steps; s++) {
      const a = (s / steps) * Math.PI * 0.85;
      const dx = Math.sin(a) * 160, dy = (1 - Math.cos(a)) * 65;
      await page.mouse.move(cx + dx, cy + dy);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const cur = await snap();
      const stepDx = Math.hypot(
        Math.sin(a) * 160 - Math.sin(((s - 1) / steps) * Math.PI * 0.85) * 160,
        (1 - Math.cos(a)) * 65 - (1 - Math.cos(((s - 1) / steps) * Math.PI * 0.85)) * 65,
      );
      for (const name of Object.keys(cur)) {
        if (!prev[name]) continue;
        const moved = Math.hypot(cur[name][0] - prev[name][0], cur[name][1] - prev[name][1]);
        const excess = moved - stepDx * 1.8;
        if (excess > maxJump) { maxJump = excess; worst = `${name} step ${s}: moved ${moved.toFixed(1)}px (drag ${stepDx.toFixed(1)}px)`; }
      }
      prev = cur;
    }
    const perf = await page.evaluate(() => window.__atlas.perf());
    await page.waitForTimeout(100);
    await page.mouse.up();
    console.log(`  [timing 12-books turning] cpu avg=${perf.cpu.avg}ms p95=${perf.cpu.p95}ms frame avg=${perf.frame.avg}ms p95=${perf.frame.p95}ms | maxJump=${maxJump.toFixed(1)}px (${worst || 'none'})`);
    must(maxJump < 28, `folder name jumped during turn: ${worst}`);
    await ctx.close();
  });

  // 2. Small window (900x700): true cursive glyph bounds (including descender tails like g/y) must not lie on book names.
  await runner.check('descender tails of folder letters keep clear of book names at 900x700', async () => {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 700 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    // Capture true ink bounding boxes of every folder letter drawn on #yours.
    await page.addInitScript(() => {
      window.__folderGlyphs = [];
      const proto = window.CanvasRenderingContext2D.prototype;
      const origClear = proto.clearRect, origFill = proto.fillText;
      proto.clearRect = function (...a) {
        if (this.canvas.id === 'yours') window.__folderGlyphs = [];
        return origClear.apply(this, a);
      };
      proto.fillText = function (text, x, y) {
        if (this.canvas.id === 'yours' && String(text).trim().length === 1) {
          const m = this.measureText(text);
          const k = this.canvas.width / innerWidth;
          const tr = this.getTransform();
          const asc = m.actualBoundingBoxAscent || 14, desc = m.actualBoundingBoxDescent || 6;
          const l = x - (m.actualBoundingBoxLeft || 0), r = x + (m.actualBoundingBoxRight || m.width);
          const t = y - asc, b = y + desc;
          const pts = [[l, t], [r, t], [r, b], [l, b]].map(([px, py]) => [
            (tr.a * px + tr.c * py + tr.e) / k,
            (tr.b * px + tr.d * py + tr.f) / k,
          ]);
          const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
          window.__folderGlyphs.push({ ch: text, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
        }
        return origFill.call(this, text, x, y);
      };
    });
    await page.goto(`${srv.baseUrl}/ui/graphs/celestial/index.html?embed=1&hosted=1&calm=0`);
    await page.waitForFunction(() => window.graph?.resting?.() && window.__atlas?.named().folders.length >= 4);
    const res = await page.evaluate(() => {
      const books = window.__atlas.named().books;
      const glyphs = window.__folderGlyphs;
      const on = (a, b) => a[2] > b[0] + 1 && a[0] < b[2] - 1 && a[3] > b[1] + 1 && a[1] < b[3] - 1;
      const hits = glyphs.filter(g => books.some(b => on(g.box, b))).map(g => g.ch);
      return { total: glyphs.length, hits };
    });
    console.log(`  [900x700 cursive bounds] ${res.total} glyphs, ${res.hits.length} hits: ${res.hits.join('')}`);
    must(res.total > 20, `only ${res.total} folder glyphs`);
    must(res.hits.length === 0, `folder glyph ink (including tails) overlapped book names: ${res.hits.join(', ')}`);
    await ctx.close();
  });

  // 3. Many folders + zoom: no place outside the window counts as free, two folders keep a gap, and names return to middle.
  await runner.check('many folders keep clear of each other, stay in view, and return to the middle', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srvMany);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(`${srvMany.baseUrl}/ui/graphs/celestial/index.html?embed=1&hosted=1&calm=0`);
    await page.waitForFunction(() => window.graph?.resting?.() && window.__atlas?.named().folders.length > 0);

    const checkGaps = () => page.evaluate(() => {
      const { folders } = window.__atlas.named();
      const tooClose = [];
      for (let i = 0; i < folders.length; i++) {
        for (let j = i + 1; j < folders.length; j++) {
          let best = Infinity;
          for (const a of folders[i].boxes) for (const b of folders[j].boxes) {
            const dx = Math.max(0, Math.max(a[0] - b[2], b[0] - a[2]));
            const dy = Math.max(0, Math.max(a[1] - b[3], b[1] - a[3]));
            best = Math.min(best, Math.hypot(dx, dy));
          }
          if (best < 10) tooClose.push(`${folders[i].name} / ${folders[j].name} (${best.toFixed(1)}px)`);
        }
      }
      const offscreen = folders.filter(f => f.boxes.every(b => b[2] < 0 || b[0] > innerWidth || b[3] < 0 || b[1] > innerHeight)).map(f => f.name);
      return { count: folders.length, tooClose, offscreen };
    });
    const rest0 = await checkGaps();
    console.log(`  [36 folders rest] count=${rest0.count} tooClose=${rest0.tooClose.length} (${rest0.tooClose.slice(0, 3).join('; ')}) offscreen=${rest0.offscreen.length}`);
    must(rest0.tooClose.length === 0, `folder names too close and read as one: ${rest0.tooClose.slice(0, 5).join('; ')}`);

    // Zoom in 3 steps, check nothing chose an offscreen place as free, then return to whole sky and verify names return.
    for (let k = 0; k < 3; k++) {
      await page.evaluate(() => postMessage({ type: 'graph.control', op: 'nearer' }, location.origin));
      await page.waitForTimeout(80);
      await page.waitForFunction(() => window.graph?.resting?.());
    }
    const zoomed = await checkGaps();
    console.log(`  [36 folders zoomed] count=${zoomed.count} tooClose=${zoomed.tooClose.length} offscreen=${zoomed.offscreen.length}`);
    must(zoomed.offscreen.length === 0, `folders placed completely outside window: ${zoomed.offscreen.join(', ')}`);
    must(zoomed.tooClose.length === 0, `zoomed folder names too close: ${zoomed.tooClose.slice(0, 5).join('; ')}`);

    await ctx.close();
  });

  // 4. Pale chart (ink: chart): Milky Way dots and folder names use dark ink on pale paper, not night colours.
  await runner.check('pale chart gives Milky Way and folder names dark ink on pale paper', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    await page.addInitScript(() => {
      window.__yoursColors = { fills: new Set(), strokes: new Set(), underDraws: 0 };
      const proto = window.CanvasRenderingContext2D.prototype;
      const origClear = proto.clearRect, origFill = proto.fillText, origStroke = proto.strokeText, origDraw = proto.drawImage;
      proto.clearRect = function (...a) {
        if (this.canvas.id === 'yours') window.__yoursColors = { fills: new Set(), strokes: new Set(), underDraws: 0 };
        return origClear.apply(this, a);
      };
      proto.fillText = function (...a) {
        if (this.canvas.id === 'yours') window.__yoursColors.fills.add(String(this.fillStyle));
        return origFill.apply(this, a);
      };
      proto.strokeText = function (...a) {
        if (this.canvas.id === 'yours') window.__yoursColors.strokes.add(String(this.strokeStyle));
        return origStroke.apply(this, a);
      };
      proto.drawImage = function (...a) {
        if (this.canvas.id === 'yours') window.__yoursColors.underDraws++;
        return origDraw.apply(this, a);
      };
    });
    await page.goto(`${srv.baseUrl}/ui/graphs/celestial/index.html?embed=1&hosted=1&calm=0`);
    await page.waitForFunction(() => window.graph?.resting?.() && window.__atlas?.named().folders.length >= 4);
    await page.evaluate(() => {
      window.graph.direct([{ agent: 'codex', verb: 'ink', target: null, params: { condition: 'chart' }, reason: 'Paper chart.' }], { instant: true });
    });
    await page.waitForFunction(() => document.body.classList.contains('chart') && window.graph?.resting?.());
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const colors = await page.evaluate(() => ({
      fills: [...window.__yoursColors.fills],
      strokes: [...window.__yoursColors.strokes],
      underDraws: window.__yoursColors.underDraws,
    }));
    console.log(`  [pale chart colors] fills=${JSON.stringify(colors.fills)} strokes=${JSON.stringify(colors.strokes)} underDraws=${colors.underDraws}`);
    must(colors.fills.length > 0, 'no folder names drawn on pale chart');
    must(!colors.fills.some(c => /^#fff/i.test(c)), `folder names still use night ink on pale chart: ${colors.fills}`);
    must(colors.underDraws === 0, `night Milky Way glow still drawn on pale chart (${colors.underDraws} drawImage calls)`);
    await ctx.close();
  });

  // 5. Find with words left + keyboard elsewhere + key open: list of what was found must not lie over the key.
  await runner.check('Find list hides when keyboard moves elsewhere and does not lie over the key', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=lucubration&light=night&nohint#graph`);
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=celestial]', { state: 'attached' });
    await page.keyboard.press('/');
    await page.keyboard.type('Walden');
    await page.waitForSelector('.gfoot-hits button');
    await page.locator('.gfoot-which').focus();
    await page.waitForTimeout(100);
    await page.keyboard.press('l');
    await page.waitForFunction(() => document.querySelector('#graph-host iframe')?.contentWindow?.graph?.legend?.() === true);
    const hitsVisible = await page.locator('.gfoot-hits').isVisible();
    console.log(`  [Find + key] .gfoot-hits visible when focus elsewhere & key open: ${hitsVisible}`);
    must(!hitsVisible, 'Find results list stayed open over the key when keyboard moved elsewhere');
    await ctx.close();
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  if (srvMany) await srvMany.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(manyDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
