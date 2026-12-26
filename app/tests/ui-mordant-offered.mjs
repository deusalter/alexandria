// Mordant's first shelf at night: a book you may add is seen as a book in its cloth, not as an empty outline on the dark.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, launchBrowser, startRealServer } from './ui-harness.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-offered-')), srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser(); let failed = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv); const p = await ctx.newPage();
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=mordant&light=night#library`); await p.waitForFunction(() => document.querySelectorAll('.m-book.offered').length >= 10 && document.querySelectorAll('.m-paint').length >= 10 && !document.querySelector('.m-paint[data-dry]')); await p.waitForTimeout(900); // the colours are made after the shelf stands, and come in within 700 ms
  // The painting lies before its book: how light the cloth is in the middle of the lower half, where nothing is written.
  const cloths = await p.evaluate(() => [...document.querySelectorAll('.m-book.offered')].map((b) => {
    const c = b.previousElementSibling, k = c.width / c.offsetWidth, B = b.getBoundingClientRect(), C = c.getBoundingClientRect(), w = Math.round(B.width * .4 * k), d = c.getContext('2d').getImageData(Math.round((B.left - C.left + B.width * .3) * k), Math.round((B.top - C.top + B.height * .84) * k), w, Math.round(B.height * .05 * k)).data;
    let sum = 0; for (let i = 0; i < d.length; i += 4) sum += Math.max(d[i], d[i + 1], d[i + 2]); return [b.id, Math.round(sum / (d.length / 4))];
  }));
  const dark = cloths.filter(([, v]) => v < 20); // the ground is 16 at its lightest
  if (dark.length) { failed++; console.log('FAIL no cloth to be seen: ' + JSON.stringify(dark)); } else console.log('PASS every book you may add has its cloth at night: ' + cloths.map((c) => c[1]).join(' '));
} catch (err) { failed++; console.log('FAIL ' + (err.stack || err)); } finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
