#!/usr/bin/env node
// UI test: what you press in Cloisonné is in sight and stands out. If the card that opens would lie over it the window moves
// aside, and when you let go it is exactly where it was. Among your white notes the chosen one is by far the brightest.
import fs from 'node:fs';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const SIZE = { width: 1000, height: 640 },
  CARD = 360;
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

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
  await open(3);
  await rests();
  // The app says how much its card covers once something is chosen, and that it is gone afterwards.
  const press = async i => {
    const [x, y] = await page.evaluate(i => window.graph.at(i), i);
    await page.mouse.click(x, y);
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

  await runner.check('what you press under the card comes out from under it, and the window goes back', async () => {
    const before = await view();
    must((await page.evaluate(i => window.graph.at(i), ends.right))[0] > SIZE.width - CARD, 'the pane was not where the card is');
    await press(ends.right);
    const [x] = await page.evaluate(i => window.graph.at(i), ends.right);
    must(x < SIZE.width - CARD, `it is at ${Math.round(x)}, under the card`);
    await letGo();
    must(JSON.stringify(await view()) === JSON.stringify(before), 'the window is somewhere else');
  });
  await runner.check('what you press beside the card stays where you pressed it', async () => {
    const before = await view();
    await press(ends.left);
    must(JSON.stringify(await view()) === JSON.stringify(before), 'the window moved');
    await letGo();
  });
  // The window has the light of the hour: the noon sun must not drown what the lamp at night shows.
  for (const hour of [3, 12])
    await runner.check(`the chosen note is by far the brightest at ${hour}:00`, async () => {
      await open(hour);
      await rests();
      await press(ends.left);
      const shot = (await page.screenshot()).toString('base64');
      const [chosen, others] = await page.evaluate(
        async ([shot, chosen]) => {
          const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), c => c.charCodeAt(0))])),
            ctx = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
          ctx.drawImage(picture, 0, 0);
          const { W, state } = window.__cloisonne;
          // the glass to both sides of the middle, where nothing is written
          const light = i => {
            const [x, y] = window.graph.at(i), off = W.incR[i] * state.zoom * 0.6;
            const at = [[0, off], [-off * 0.7, off * 0.7], [off * 0.7, off * 0.7]].map(([dx, dy]) => { const d = ctx.getImageData(x + dx, y + dy, 1, 1).data; return (d[0] + d[1] + d[2]) / 3; });
            return Math.max(...at); // a name may lie over one of them
          };
          const tied = new Set([chosen, ...W.g.edges.flatMap(e => (e.source === chosen ? [e.target] : e.target === chosen ? [e.source] : []))]);
          const rest = W.g.nodes.map((_, i) => i).filter(i => !tied.has(i) && window.graph.at(i)).map(light).sort((a, b) => a - b);
          return [light(chosen), rest[rest.length >> 1]];
        },
        [shot, ends.left],
      );
      must(chosen > others * 1.32, `it is ${Math.round(chosen)} bright and the others ${Math.round(others)}`);
      await letGo();
    });
  await runner.check('a second press while the window moves aside does not lose the place to go back to', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(3);
    await rests();
    for (let i = 0; i < 2; i++) await control({ op: 'nearer' }); // the whole window would come back to the middle by itself
    await rests();
    const before = await view(),
      pane = await page.evaluate(w => {
        const x = i => window.graph.at(i)?.[0] ?? 0;
        return window.__cloisonne.W.g.nodes.map((_, i) => i).filter(i => x(i) < w - 60).sort((a, b) => x(b) - x(a))[0];
      }, SIZE.width),
      there = () => page.evaluate(i => window.graph.at(i), pane);
    await page.mouse.click(...(await there()));
    await control({ op: 'room', left: 0, top: 0, right: CARD, bottom: 0 });
    // slowly, so that the press comes midway on any computer
    await page.waitForFunction(() => {
      const { fly } = window.__cloisonne.state;
      if (fly) fly.T = 8;
      return fly?.t > 0.35;
    });
    await page.mouse.down();
    const [x] = await there();
    must(x > SIZE.width - CARD && JSON.stringify(await view()) !== JSON.stringify(before), 'the press did not hold it midway');
    await page.mouse.up();
    await control({ op: 'room', left: 0, top: 0, right: CARD, bottom: 0 });
    await rests();
    await letGo();
    const now = await view(),
      off = Math.hypot(now.cx - before.cx, now.cy - before.cy) * before.zoom;
    must(off < 2, `the window is ${Math.round(off)} px from where it was`);
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
