// What ui-graph-planet-books and -pressed share: eighty books on the Planet, in the app, and the way down over a land with several of them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT, startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';

const runner = createRunner();
export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-planet-books-')), 'archive');
const made = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '80'], { cwd: path.join(REPO_ROOT, 'app'), encoding: 'utf8' });
must(!made.status, made.stderr);

/** checks(t) does the checks, one after another: they are about one window. */
export async function planetBooksSuite(checks) {
  let srv = null,
    browser = null;
  try {
    srv = await startRealServer({ archiveDir: dir });
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'graph.of.habitus', value: 'planet' }),
    });
    browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage(),
      errors = [];
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#graph`);
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { state: 'attached' });
    const graph = page.frames().find(f => f.url().includes('/graphs/planet/'));
    const rest = () => graph.waitForFunction(() => window.graph?.resting?.());
    await rest();

    /** The names in sight, with their places in the window of the app. */
    const names = () =>
      graph.evaluate(() => {
        const f = window.frameElement.getBoundingClientRect();
        return [...window.__planet.L.shown.values()]
          .filter(r => +r.op > 0.4 && r.item.kind !== 'pass')
          .map(({ el, item }) => {
            const b = el.querySelector('.nm').getBoundingClientRect();
            return { text: el.querySelector('.nm').textContent.trim(), kind: item.kind, book: !!window.__planet.W.massifs[item.c]?.book, x: b.left + f.left, y: b.top + f.top, w: b.width, h: b.height };
          });
      });
    const depth = () => graph.evaluate(() => window.__planet.C.D);
    /** Down over a land with several books, a turn of the wheel at a time, of so many notches. Each time it has come to rest, look() is called. */
    const down = async (notches, look = null) => {
      const over = await graph.evaluate(() => {
        const { W } = window.__planet,
          f = window.frameElement.getBoundingClientRect();
        const near = W.massifs
          .map(m => [m, window.graph.at(m.top.node)])
          .filter(([m, at]) => at && Math.hypot(at[0] - innerWidth / 2, at[1] - innerHeight / 2) < 220)
          .sort(([a], [b]) => b.several - a.several || b.count - a.count)[0][1];
        return [near[0] + f.left, near[1] + f.top];
      });
      await page.mouse.move(...over);
      for (let turn = 0; turn < 12 && (await depth()) > 0.5; turn++) {
        for (let n = 0; n < notches; n++) await page.mouse.wheel(0, -420);
        await page.waitForTimeout(400); // a new turn of the wheel, not the same one going on
        await rest();
        await look?.(await depth());
      }
    };

    await checks({ check: runner.check, page, graph, rest, names, down });
    await runner.check('no errors', () => must(!errors.length, errors.join('\n')));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
  process.exit(runner.finish() ? 1 : 0);
}
