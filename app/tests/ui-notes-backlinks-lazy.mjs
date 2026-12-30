#!/usr/bin/env node
// A note with many backlinks does not populate hidden inline backlink DOM on desktop,
// and populates it on demand when revealed on narrow viewports.
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

try {
  const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
  await fs.mkdir(notesDir, { recursive: true });
  const writes = [
    fs.writeFile(path.join(notesDir, 'Hub Note.md'), '# Hub Note\n\nCentral hub with many incoming links.\n', 'utf8'),
  ];
  for (let i = 1; i <= 120; i++) {
    const num = String(i).padStart(3, '0');
    writes.push(fs.writeFile(
      path.join(notesDir, `Spoke ${num}.md`),
      `# Spoke ${num}\n\nPoints back to [[Hub Note]] with context ${num}.\n`,
      'utf8',
    ));
  }
  await Promise.all(writes);
  await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

  await runner.check('Desktop keeps hidden .ns-backlinks empty while narrow viewport builds them on demand', async () => {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint#human-memory/n/Hub%20Note.md`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelectorAll('.nt-side a, .nt-side button').length > 0);
    const desktop = await page.evaluate(() => ({
      hidden: document.querySelector('.ns-backlinks')?.hidden,
      inlineChildren: document.querySelector('.ns-backlinks')?.childElementCount ?? -1,
      backCount: document.querySelector('.ns-back-count')?.textContent?.trim(),
    }));
    ok(desktop.hidden === true, 'inline backlinks stay hidden on desktop');
    ok(desktop.inlineChildren === 0, `expected 0 DOM children inside hidden .ns-backlinks on desktop, got ${desktop.inlineChildren}`);
    ok(desktop.backCount === '120 backlinks', `expected "120 backlinks", got "${desktop.backCount}"`);

    // Narrow viewport where margin collapses: clicking the backlinks button builds them lazily.
    await page.setViewportSize({ width: 820, height: 800 });
    await page.waitForFunction(() => !document.querySelector('.nt-side')?.offsetWidth);
    await page.locator('.ns-back-count').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('.ns-backlinks');
      return el && !el.hidden && el.querySelectorAll('a').length === 120;
    });
    await context.close();
  });

  await runner.check('No uncaught page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
