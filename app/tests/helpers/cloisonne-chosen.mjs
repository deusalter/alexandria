// What ui-cloisonne-chosen and -bright share: sixty white notes in Cloisonné, pressed as the app does it, with its card over the window.
import fs from 'node:fs';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from '../ui-harness.mjs';

export const SIZE = { width: 1000, height: 640 };
export const CARD = 360;
const runner = createRunner();
export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

/** hour: by whose light it is opened first. checks(t) does the checks, one after another. */
export async function chosenSuite(hour, checks) {
  try {
    srv = await startRealServer();
    const folder = path.join(srv.archiveDir, 'memory', 'notes', 'Harbour');
    fs.mkdirSync(folder, { recursive: true });
    for (let i = 1; i <= 60; i++) fs.writeFileSync(path.join(folder, `Tide ${i}.md`), `Set down on the quay. See [[Tide ${(i % 60) + 1}]].\n`);
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(90000);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
    const open = hour => page.goto(`${srv.baseUrl}/ui/graphs/cloisonne/index.html?embed=1&hosted=1&calm=0&hour=${hour}`, { waitUntil: 'commit' });
    const control = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, location.origin), m);
    const rests = async () => {
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.waitForFunction(() => window.isReady && window.graph?.resting?.());
    };
    await open(hour);
    await rests();
    // The app says how much its card covers once something is chosen, and that it is gone afterwards.
    const press = async i => {
      const [x, y] = await page.evaluate(i => window.graph.at(i), i);
      await page.mouse.click(x, y, { button: 'right' });
      await page.waitForFunction(i => window.__cloisonne.state.selected === i, i);
      await control({ op: 'room', left: 0, top: 0, right: CARD, bottom: 0 });
      await page.mouse.move(2, 2);
      await rests();
    };
    const letGo = async () => {
      await control({ op: 'clear', back: true });
      await control({ op: 'room', left: 0, top: 0, right: 0, bottom: 0 });
      await rests();
    };
    const view = () => page.evaluate(() => window.graph.view()),
      ends = await page.evaluate(() => {
        const all = window.__cloisonne.W.g.nodes.map((_, i) => [i, window.graph.at(i)[0]]).sort((a, b) => a[1] - b[1]);
        return { left: all[0][0], right: all.at(-1)[0] };
      });

    await checks({ check: runner.check, page, open, control, rests, press, letGo, view, ends });
    must(!errors.length, errors.join(' | '));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}
