#!/usr/bin/env node
// The titles in the pixel graph where there is no free paper for all of them: with five hundred books, and drawn nearer. Each
// stays by its own shape, or at the edge of the sheet if its shape lies beyond it, and none touches another.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let browser = null;

async function look(srv, [width, height], more = '') {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  try {
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(`${srv.baseUrl}/ui/graphs/pixelfield/index.html?embed=1&hosted=1${more}`);
    await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 3);
    const [titles, shapes] = await page.evaluate(() => [window.__pf.titles(), window.__pf.shapes()]);
    // tall: how far further up the land is seen where it stands up
    const far = ([x0, y0, x1, y1], [x, y, tall]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - tall - y1));
    // Its shape is not on the sheet: it stands where the sheet ends, on the way there.
    const beyond = titles.filter(({ of, stepped }) => !stepped && (([x, y]) => x < 0 || y < 0 || x > width || y > height)(shapes[of]));
    const inside = beyond.filter(({ box: [x0, y0, x1, y1] }) => Math.min(x0, y0, width - x1, height - y1) > 8).map(t => t.name);
    must(!inside.length, `these lead to a shape beyond the sheet and do not stand at its edge: ${inside.join(', ')}`);
    const away = titles
      .filter(t => !beyond.includes(t))
      .map(({ name, of, box }) => [name, far(box, shapes[of]), Math.min(...shapes.filter((_, i) => i !== of).map(at => far(box, at)))])
      .filter(([, own, other]) => own > other && own > 120);
    must(
      !away.length,
      `of ${titles.length} titles these stand by another shape: ${away.map(([name, own, other]) => `${name} (${Math.round(own)} px from its own, ${Math.round(other)} from another)`).join(', ')}`,
    );
    for (const [i, { name, box: a }] of titles.entries())
      for (const { name: other, box: b } of titles.slice(i + 1))
        must(a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3], `${name} and ${other} touch`);
  } finally {
    await ctx.close();
  }
}

try {
  browser = await launchBrowser();
  for (const [shelf, args, more, sizes] of [
    [
      'five hundred books',
      ['--books', '500'],
      '',
      [
        [1280, 800],
        [1920, 1080],
      ],
    ],
    [
      'ten books, nearer',
      [],
      '&zoom=mid',
      [
        [1280, 800],
        [1920, 1080],
      ],
    ],
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-names-many-'));
    execFileSync(process.execPath, ['scripts/seed.mjs', ...args, '--archive', dir], { stdio: 'ignore' });
    const srv = await startRealServer({ archiveDir: dir });
    try {
      for (const size of sizes)
        await runner.check(`${shelf} at ${size.join('×')}: every title stands by its own shape`, () => look(srv, size, more));
    } finally {
      await srv.stop(true);
    }
  }
} finally {
  if (browser) await browser.close();
}
process.exit(runner.finish() ? 1 : 0);
