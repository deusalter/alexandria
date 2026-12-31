#!/usr/bin/env node
// UI test: Readable code and data files (.py, .json) in Notes render in a scrollable code view, update live, and fall back safely on binary content.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, data) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
  };

  put('Scripts/tide_calc.py', 'def tide_height(hour):\n    return 2.4\n');
  put('Scripts/lens_table.json', '{"order": 3, "focalMm": 500}\n');
  put('Scripts/corrupt.json', Buffer.from([0x7b, 0x00, 0x7d]));

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('Python and JSON files render cleanly in Notes with Copy and Save a copy, and follow external edits', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Scripts/tide_calc.py')}`);
    await page.waitForSelector('.ns-code code');
    await waitForCondition(async () => (await page.textContent('.ns-code code')).includes('def tide_height'), 'Python code not shown');
    must((await page.textContent('.is-pdf .ns-title')).trim() === 'tide_calc.py', 'filename title missing');
    must((await page.locator('.is-pdf .ns-head').getByRole('button', { name: 'Copy', exact: true }).count()) === 1, 'Copy button missing');
    must((await page.locator('.is-pdf .ns-head').getByRole('button', { name: 'Save a copy', exact: true }).count()) === 1, 'Save a copy button missing');

    // Follows edit on disk when revisited or signalled
    put('Scripts/tide_calc.py', 'def tide_height(hour):\n    return 3.1\n');
    await page.reload();
    await page.waitForSelector('.ns-code code');
    await waitForCondition(async () => (await page.textContent('.ns-code code')).includes('return 3.1'), 'updated Python code did not show');

    // JSON file renders cleanly, updates live without reload when edited outside, and Copy copies the updated text
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Scripts/lens_table.json')}`);
    await page.waitForSelector('.ns-code code');
    await waitForCondition(async () => (await page.textContent('.ns-code code')).includes('"focalMm": 500'), 'JSON content not shown');

    const updatedJson = '{"order": 4, "focalMm": 750}\n';
    await page.evaluate(() => {
      window.__copiedText = null;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: t => { window.__copiedText = t; return Promise.resolve(); } },
      });
    });
    put('Scripts/lens_table.json', updatedJson);
    await waitForCondition(
      async () => (await page.textContent('.ns-code code'))?.includes('"focalMm": 750'),
      'open JSON file did not refresh live after external edit',
      10000,
    );
    await page.locator('.is-pdf .ns-head').getByRole('button', { name: 'Copy', exact: true }).click();
    await waitForCondition(
      async () => (await page.evaluate(() => window.__copiedText)) === updatedJson,
      'Copy did not copy the updated JSON text',
      5000,
    );

    // Binary / NUL file falls back safely to Save a copy without rendering garbage
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Scripts/corrupt.json')}`);
    await page.waitForSelector('.nt-leaf .mind-empty');
    must((await page.locator('.ns-code').count()) === 0, 'binary NUL file rendered as code');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
