// What the suites of finding your way in Murmuration share (ui-murmuration, -under-hand and -near): six books, and a page that says
// where its names and its birds are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';

export const SIZE = { width: 1000, height: 660 };
export const SIGNS = 'Ice & <b>Fire</b>';
const runner = createRunner();
export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
export const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'alex-murmuration-'));
const few = temporary();
[SIGNS, 'The Northern Soundings', 'A Book of Tides', 'Lamplight', 'Salt', 'Harbour Lights'].forEach((title, k) => {
  const id = `w-${k}`,
    at = path.join(few, 'books', id);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title, author: `Pilot ${k}`, year: 1700 + k * 50 }));
  for (let n = 1; n < 7; n++) {
    const blocks = [{ id: `t-${id}-${n}:1`, kind: 'p', text: 'The bar was dry.' }];
    fs.writeFileSync(path.join(at, 'text', `00${n}.json`), JSON.stringify({ id: `t-${id}-${n}`, title: `Chapter ${n}`, blocks, footnotes: [] }));
  }
});

let browser = null;
const servers = [];
async function open(archiveDir, existingSrv = null) {
  const srv = existingSrv || await startRealServer({ archiveDir });
  if (!existingSrv) servers.push(srv);
  const context = await browser.newContext({ viewport: SIZE, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/graphs/murmuration/index.html?embed=1&hosted=1&calm=0`, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.graph?.resting?.());
  // window.chosen: what was pressed.
  await page.evaluate(() =>
    addEventListener('message', e => {
      if (e.data?.type !== 'graph.select') return;
      window.chosen = e.data.node;
      // As the app does it: its card opens on the right.
      if (e.data.node) postMessage({ type: 'graph.control', op: 'room', right: 340, bottom: 60 }, location.origin);
    }),
  );
  // Two pictures later it rests again: what was pressed has been answered.
  page.rests = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.waitForFunction(() => window.graph.resting());
  };
  page.names = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.cap')].flatMap((cap, c) => {
        const box = cap.firstChild.getBoundingClientRect();
        return +cap.firstChild.style.opacity > 0.5 ? [{ c, name: cap.firstChild.textContent, x: box.x, y: box.y, w: box.width, h: box.height }] : [];
      }),
    );
  /** How far each name and the end of its line are from the birds of its flock, those of them that can be seen. */
  page.gaps = () =>
    page.evaluate(() => {
      const M = window.MURM,
        lines = document.querySelectorAll('.lead');
      return [...document.querySelectorAll('.cap')].flatMap((cap, c) => {
        if (+cap.firstChild.style.opacity <= 0.5) return [];
        const box = cap.firstChild.getBoundingClientRect(),
          birds = M.members(c).map(i => window.graph.at(i));
        if (birds.includes(null)) return []; // some of it is out of sight
        const from = (x, y, w = 0, h = 0) =>
          Math.min(...birds.map(([a, b]) => Math.hypot(Math.max(x - a, 0, a - x - w), Math.max(y - b, 0, b - y - h))));
        const line = lines[c],
          drawn = +line.style.opacity > 0.05 && parseFloat(line.style.width) < 129;
        const [, x, y, turn] = /translate3d\(([-\d.]+)px, ([-\d.]+)px.*rotate\(([-\d.]+)rad/.exec(line.style.transform) || [];
        const end = drawn ? from(+x + parseFloat(line.style.width) * Math.cos(turn), +y + parseFloat(line.style.width) * Math.sin(turn)) : 0;
        return [{ name: cap.textContent, gap: from(box.x, box.y, box.width, box.height), end }];
      });
    });
  page.inSight = () =>
    page.evaluate(() => Array.from({ length: window.MURM.N }, (_, i) => window.MURM.screenOf(i)).filter(([x, y]) => x > 0 && y > 0 && x < innerWidth && y < innerHeight).length);
  return page;
}

/** checks(t) does the checks. page: the six books; open(dir): another archive. */
export async function murmurationSuite(checks) {
  try {
    const [b, firstSrv] = await Promise.all([launchBrowser(), startRealServer({ archiveDir: few })]);
    browser = b;
    servers.push(firstSrv);
    const page = await open(few, firstSrv);
    await checks({ check: runner.check, page, open });
    must(!page.errors.length, page.errors.join(' | '));
  } catch (e) {
    await runner.check('it runs', () => {
      throw e;
    });
  } finally {
    await browser?.close();
    for (const srv of servers) await srv.stop();
    fs.rmSync(few, { recursive: true, force: true });
  }
  process.exit(runner.finish() ? 1 : 0);
}
