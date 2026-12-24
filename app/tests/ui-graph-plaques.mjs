#!/usr/bin/env node
// UI test: in Cloisonné the plaques with the names of the blooms keep room between them, also where small blooms lie side by
// side, and none is left out for it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner(),
  app = path.join(import.meta.dirname, '..'),
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-plaques-'));
let srv = null,
  browser = null;
try {
  execFileSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, stdio: 'ignore' });
  await filled.files(dir, app); // what an agent remembers and your own notes are small blooms beside the books
  srv = await startRealServer({ archiveDir: dir });
  await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers });
  browser = await launchBrowser();
  for (const [width, height] of [
    [1280, 736],
    [1920, 1005],
  ])
    await runner.check(`at ${width}×${height}`, async () => {
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
      try {
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(90000);
        await page.goto(`${srv.baseUrl}/ui/graphs/cloisonne/index.html?embed=1&hosted=1`);
        // It is still, and the plaques have stood where they are for a while.
        await page.waitForFunction(() => {
          if (!window.graph?.resting?.()) return false;
          const at = [...document.querySelectorAll('.bname')].map(e => e.style.transform + e.style.opacity).join();
          if (at !== window.stood?.at) window.stood = { at, since: performance.now() };
          return performance.now() - window.stood.since > 1200;
        });
        const { blooms, plaques } = await page.evaluate(() => ({
          blooms: window.__cloisonne.W.C,
          plaques: [...document.querySelectorAll('.bname')]
            .filter(e => +e.style.opacity > 0.5)
            .map(e => [e.textContent, e.getBoundingClientRect()])
            .map(([name, { left, top, right, bottom }]) => ({ name, left, top, right, bottom })),
        }));
        if (blooms < 12 || plaques.length < blooms) throw new Error(`${plaques.length} of ${blooms} are named`);
        const near = plaques.flatMap((a, i) =>
          plaques
            .slice(i + 1)
            .map(b => [Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom), a.name, b.name])
            .filter(([gap]) => gap < 16),
        );
        if (near.length) throw new Error(near.map(([gap, a, b]) => `${a} and ${b}: ${Math.round(gap)} px`).join(', '));
      } finally {
        await ctx.close();
      }
    });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
