// Pixelfield under your hand (ui/graphs/pixelfield): what ui-graph-moved, -ten, -many and -apart check of it, each with its own shelves.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addStarter } from '../../server/starters.mjs';
import { authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from '../ui-harness.mjs';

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

/** What stands up is pressed where it is seen, and not where it lies on the map. */
async function pressed(srv) {
  const { page, close } = await open(srv);
  try {
    const [tall, wrong] = await page.evaluate(() => {
      const all = window.__pf.shapes(), own = i => window.__pf.pressed(all[i][0], all[i][1] - all[i][2]);
      // One that stands in front of another is pressed there itself.
      const before = i => all.some(([x, y, up], k) => k !== i && Math.abs(x - all[i][0]) < 40 && y > all[i][1] && y - up < all[i][1] - all[i][2] + 40);
      return [Math.max(...all.map(s => s[2])), all.map((_, i) => i).filter(i => own(i) !== i && !before(i))];
    });
    must(tall > 20, 'the land lies flat');
    must(!wrong.length, `the tips of the islands ${wrong} are another's, or nobody's`);
  } finally {
    await close();
  }
}
/** An agent may push the books apart until one stands at the edge of the window or beyond it: the page goes on, and one Step back is where it was. */
export async function parted(srv) {
  const { page, errors, rests, close } = await open(srv);
  try {
    const names = await page.evaluate(() => window.__pf.shapes().map((_, i) => window.__pf.titles().find(t => t.of === i)?.name).filter(Boolean));
    must(names.length > 5, 'too few names');
    for (const motif of names) for (const d of [0.2, 0.3, 0.4]) {
      await page.evaluate(([motif, d]) => window.graph.direct([{ verb: 'part', target: { motif }, params: { d } }]), [motif, d]);
      await page.waitForFunction(() => window.graph.resting(), null, { timeout: 20000 }).catch(() => { throw new Error(`parted from ${motif} by ${d}, the page answers no more`); });
    }
    must(!errors.length, errors.join('; '));
  } finally {
    await close();
  }
}

/** A shelf that scripts/seed.mjs fills: the ten classics, or as many made-up books as it is told. */
export const seed = (...more) => dir => (more.length ? execFileSync(process.execPath, ['scripts/seed.mjs', ...more, '--archive', dir], { stdio: 'ignore' }) : seedStarterArchive(dir));
export const starters = (...names) => async dir => {
  for (const name of names) await addStarter(dir, name);
};

/** shelves: [its name, what fills it, { what is checked: how }] of each, one after the other. */
export async function movedSuite(shelves) {
  const dirs = [];
  try {
    browser = await launchBrowser();
    for (const [name, fill, checks] of shelves) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-moved-'));
      dirs.push(dir);
      await fill(dir);
      const srv = await startRealServer({ archiveDir: dir });
      try {
        for (const [what, how] of Object.entries(checks)) await runner.check(`${name}: ${what}`, () => how(srv));
      } finally {
        await srv.stop();
      }
    }
  } finally {
    if (browser) await browser.close();
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(runner.finish() ? 1 : 0);
}

/** What holds however many books there are. */
export const ALWAYS = {
  'names and ways keep their places while it is dragged': dragged,
  'the land rises and sinks at different distances': nearer,
  'an island is pressed where it is seen': pressed,
};
