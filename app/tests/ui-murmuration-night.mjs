#!/usr/bin/env node
// UI test: an hour after sunset the birds of Murmuration can still be seen: they have the last of the sun, brighter than the
// sky behind them and lit from below. By day they are dark, as before.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-night-birds-'));
['Lamplight', 'Salt', 'Tides'].forEach((title, k) => {
  const id = `w-${k}`,
    at = path.join(dir, 'books', id);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title, author: 'A. Pilot', year: 1700 + k * 90 }));
  for (let n = 1; n < 25; n++) {
    const blocks = [{ id: `t-${id}-${n}:1`, kind: 'p', text: 'The bar was dry.' }];
    fs.writeFileSync(path.join(at, 'text', `${100 + n}.json`), JSON.stringify({ id: `t-${id}-${n}`, title: `Chapter ${n}`, blocks, footnotes: [] }));
  }
});
let srv = null,
  browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  /** How light it is where birds fly, and close beside, where none do. */
  const seen = async night => {
    const context = await browser.newContext({ viewport: { width: 900, height: 600 }, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(`${srv.baseUrl}/ui/graphs/murmuration/index.html?embed=1&hosted=1&calm=0${night ? '&theme=night' : ''}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.graph?.resting?.());
    await page.addStyleTag({ content: '#captions, #labels, #years { visibility: hidden }' });
    const birds = await page.evaluate(() => Array.from({ length: window.MURM.N }, (_, i) => window.graph.at(i)).filter(Boolean));
    const picture = (await page.screenshot()).toString('base64');
    const light = await page.evaluate(
      async ([picture, birds]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${picture}`;
        await image.decode();
        const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
        c.drawImage(image, 0, 0);
        const around = (x, y, r) => {
          const { data } = c.getImageData(Math.round(x) - r, Math.round(y) - r, 2 * r + 1, 2 * r + 1);
          let sum = 0;
          for (let k = 0; k < data.length; k += 4) sum += 0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2];
          return sum / (data.length / 4);
        };
        // As high in the sky, and as far from every bird as there is room for.
        const beside = y => {
          const free = Array.from({ length: 44 }, (_, k) => 10 + k * 20).sort(
            (a, b) => Math.min(...birds.map(p => Math.hypot(p[0] - b, p[1] - y))) - Math.min(...birds.map(p => Math.hypot(p[0] - a, p[1] - y))),
          );
          return around(free[0], y, 5);
        };
        const mean = all => all.reduce((a, b) => a + b, 0) / all.length;
        return { birds: mean(birds.map(([x, y]) => around(x, y, 2))), sky: mean(birds.map(([, y]) => beside(y))) };
      },
      [picture, birds],
    );
    await context.close();
    return light;
  };
  await runner.check('by night the birds stand out from the sky', async () => {
    const { birds, sky } = await seen(true);
    must(birds > sky * 1.35, `the birds are ${birds.toFixed(0)} and the sky ${sky.toFixed(0)}`);
  });
  await runner.check('by day they are darker than it', async () => {
    const { birds, sky } = await seen(false);
    must(birds < sky * 0.92, `the birds are ${birds.toFixed(0)} and the sky ${sky.toFixed(0)}`);
  });
} finally {
  await browser?.close();
  await srv?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
