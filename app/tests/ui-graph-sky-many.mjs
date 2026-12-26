#!/usr/bin/env node
// UI test: with hundreds of books and thousands of ties between them Uranographia is still a sky with figures in it, not a
// disc of light: from afar the strongest ties are drawn and the faint stars of a crowded constellation step back; nearer, and
// with a star you have chosen, the others are there.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const SIZE = { width: 640, height: 480 };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-sky-many-'));
let srv = null,
  browser = null;
try {
  execFileSync(process.execPath, ['scripts/seed.mjs', '--books', '400', '--notes', '600', '--archive', dir], { stdio: 'ignore' });
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: SIZE, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  // The arcs between constellations have 98 points while the sky rests.
  await page.addInitScript(() => {
    const real = WebGL2RenderingContext.prototype.drawArraysInstanced;
    WebGL2RenderingContext.prototype.drawArraysInstanced = function (kind, first, points, many) {
      if (points === 98) window.arcs = many;
      return real.call(this, kind, first, points, many);
    };
  });
  await page.goto(`${srv.baseUrl}/ui/graphs/celestial/index.html?embed=1&hosted=1&calm=0`, { waitUntil: 'commit' });
  const rests = () => page.waitForFunction(() => window.graph?.resting?.());
  const control = async (op, more) => {
    await page.evaluate(m => postMessage(m, location.origin), { type: 'graph.control', op, ...more });
    await page.waitForTimeout(80);
    await rests();
  };
  await rests();
  const ties = await page.evaluate(() => window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }).edges.filter(e => e.kind === 'bridges').length);
  must(ties > 1500, `there are only ${ties} ties between constellations`);

  /** How much of the sky's disc is burnt out: nearly white. */
  const burnt = async () => {
    const png = (await page.screenshot()).toString('base64');
    return page.evaluate(async data => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]));
      const pen = new OffscreenCanvas(img.width, img.height).getContext('2d');
      pen.drawImage(img, 0, 0);
      const px = pen.getImageData(0, 0, img.width, img.height).data,
        r = img.height * 0.36;
      let all = 0,
        white = 0;
      for (let y = 0; y < img.height; y++)
        for (let x = 0; x < img.width; x++) {
          if (Math.hypot(x - img.width / 2, y - img.height / 2) > r) continue;
          all++;
          const at = (y * img.width + x) * 4;
          if (Math.min(px[at], px[at + 1], px[at + 2]) > 185) white++;
        }
      return (white / all) * 100;
    }, png);
  };
  await runner.check('from afar the figures are not drowned in light', async () => {
    const white = await burnt();
    must(white < 12, `${white.toFixed(1)} % of the sky is burnt out`);
    const arcs = await page.evaluate(() => window.arcs);
    must(arcs > 20 && arcs < 150, `${arcs} of ${ties} ties are drawn`);
  });
  await runner.check('nearer there are more of them', async () => {
    for (let i = 0; i < 6; i++) await control('nearer');
    const arcs = await page.evaluate(() => window.arcs);
    must(arcs === ties, `${arcs} of ${ties} ties are drawn`);
    await control('whole');
  });
  await runner.check('and a star you have chosen shows its own, the weak ones too', async () => {
    const id = await page.evaluate(() => {
      const g = window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 }),
        weakest = g.edges.filter(e => e.kind === 'bridges').sort((a, b) => a.weight - b.weight)[0];
      return g.nodes[weakest.source].id;
    });
    await control('go', { id });
    must((await page.evaluate(() => window.arcs)) === ties, 'some of its ties are left out');
  });
  await runner.check('on a day gone by the strongest of that day are drawn, not of today', async () => {
    await control('clear');
    await control('whole');
    const now = await page.evaluate(() => window.arcs);
    // Every second constellation came on the first day, the others on the next: about a quarter of the ties were there.
    await page.evaluate(() => {
      const g = window.ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 });
      window.graph.came({ days: 2, nodes: g.nodes.map(n => [n.id, n.cluster % 2]), edges: g.edges.map(e => Math.max(g.nodes[e.source].cluster % 2, g.nodes[e.target].cluster % 2)) });
      window.graph.moment(1);
    });
    await page.waitForFunction(now => window.arcs > now * 2, now, { timeout: 15000 }).catch(() => {});
    const then = await page.evaluate(() => window.arcs);
    must(then > now * 2, `it looks through ${then} ties for those that were there, today through ${now}`);
  });
} finally {
  await browser?.close();
  await srv?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
