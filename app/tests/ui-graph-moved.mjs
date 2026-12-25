#!/usr/bin/env node
// Pixelfield under your hand (ui/graphs/pixelfield): while you drag it, every name keeps its place beside its island and every way
// lies as it lay; and the land that sinks when you come nearer does not rise again before you are a good deal farther off.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addStarter } from '../server/starters.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const SIZE = { width: 1280, height: 800 };
let browser = null;

async function open(srv) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(90000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1&deco=0`);
  const rests = () => page.waitForFunction(() => window.graph?.resting?.());
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 1);
  return { page, errors, rests, close: () => context.close() };
}
/** Where each name stands from the middle of its island, and each way from the island it begins at. */
const lie = page =>
  page.evaluate(() => {
    const shapes = window.__pf.shapes(), name = i => window.__pf.titles().find(t => t.of === i);
    return {
      names: shapes.map((s, i) => name(i) && { name: name(i).name, box: name(i).box, by: [name(i).box[0] - s[0], name(i).box[1] - s[1]], at: s }),
      ways: window.__pf.ways().filter(w => w.way).map(w => w.way.map(p => [p[0] - shapes[0][0], p[1] - shapes[0][1]])),
      high: window.__pf.high(),
      zoom: window.__pf.state.zoom,
    };
  });
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const inside = ({ box: [x0, y0, x1, y1] }) => Math.min(x0, y0, SIZE.width - x1, SIZE.height - y1) > 30;

async function dragged(srv) {
  const { page, errors, rests, close } = await open(srv);
  try {
    let was = await lie(page);
    must(was.high > 0 && was.ways.length, 'the land lies flat, or there is no way');
    const free = [640, 730];
    for (const [dx, dy] of [[-9, 0], [0, -7], [11, 3], [5, 9]]) {
      let [x, y] = free;
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let step = 0; step < 6; step++) {
        await page.mouse.move((x += dx), (y += dy));
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const now = await lie(page);
        must(now.high === was.high, 'the land rises or sinks while it is dragged');
        for (const [i, a] of was.names.entries()) {
          const b = now.names[i];
          if (!a || !b || !inside(a) || !inside(b)) continue; // at the edge of the window a name stays in it
          must(far(a.by, b.by) < 6, `${a.name} hops by ${far(a.by, b.by).toFixed(1)} px while it is dragged, from ${a.box.map(Math.round)} to ${b.box.map(Math.round)}`);
        }
        must(now.ways.length === was.ways.length && now.ways.every((w, k) => w.length === was.ways[k].length && w.every((p, q) => far(p, was.ways[k][q]) < 5)), 'a way lies otherwise than before');
        was = now;
      }
      await page.mouse.up();
      await rests();
      const now = await lie(page);
      for (const [i, a] of was.names.entries()) if (a && now.names[i] && inside(a) && inside(now.names[i])) must(far(a.by, now.names[i].by) < 6, `${a.name} hops when it is let go`);
      was = now;
    }
    must(!errors.length, errors.join('; '));
  } finally {
    await close();
  }
}
async function nearer(srv) {
  const { page, errors, rests, close } = await open(srv);
  try {
    await page.mouse.move(640, 420);
    const turn = async by => {
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(80);
      await rests();
      return lie(page);
    };
    const heights = [];
    for (const by of [-120, -120, -120, 120, 120, 120]) heights.push(await turn(by));
    const say = heights.map(h => `${h.zoom.toFixed(2)}: ${Math.round(h.high)}`).join(', ');
    must(heights[0].high > 0 && heights[2].high === 0, `it does not sink when you come nearer (${say})`);
    must(heights[4].zoom < 1.3 && heights[4].high === 0, `it rises again where it stood up before, so it would flicker there (${say})`);
    must(heights[5].high > 0, `it does not rise again (${say})`);
    must(!errors.length, errors.join('; '));
  } finally {
    await close();
  }
}

const dirs = [];
try {
  browser = await launchBrowser();
  const shelf = async (name, fill) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-moved-'));
    dirs.push(dir);
    await fill(dir);
    const srv = await startRealServer({ archiveDir: dir });
    try {
      await runner.check(`${name}: names and ways keep their places while it is dragged`, () => dragged(srv));
      await runner.check(`${name}: the land rises and sinks at different distances`, () => nearer(srv));
    } finally {
      await srv.stop();
    }
  };
  const seed = (...more) => dir => execFileSync(process.execPath, ['scripts/seed.mjs', ...more, '--archive', dir], { stdio: 'ignore' });
  await shelf('four books', async dir => {
    for (const name of ['walden', 'moby-dick', 'frankenstein', 'emerson-essays']) await addStarter(dir, name);
  });
  await shelf('ten books', seed());
  await shelf('four hundred books', seed('--books', '400'));
} finally {
  if (browser) await browser.close();
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
