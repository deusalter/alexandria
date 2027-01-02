// UI test: Daily notes in Recent are named as days ("26 December", with the year when another year),
// while keeping their file names on disk.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
const thisYear = new Date().getFullYear();
const prevYear = thisYear - 1;

await fs.mkdir(path.join(notesDir, 'Daily'), { recursive: true });
await fs.mkdir(path.join(notesDir, 'Journal', String(thisYear), '12'), { recursive: true });

await fs.writeFile(path.join(notesDir, 'Daily', `${thisYear}-12-24.md`), 'Quiet watch.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Journal', String(thisYear), '12', '26.md'), 'Low tide.\n', 'utf8');
await fs.writeFile(path.join(notesDir, 'Daily', `${prevYear}-11-05.md`), 'Last autumn.\n', 'utf8');
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('daily notes in Recent show as calendar days (with year when another year) while files keep their names', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/daybook`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelectorAll('.nc-recent a').length === 3, null, { timeout: 10000 });

    const labels = await page.evaluate(() => [...document.querySelectorAll('.nc-recent a')].map(a => a.textContent.trim()).sort());
    assert.deepEqual(
      labels,
      ['24 December', '26 December', `5 November ${prevYear}`].sort(),
      `unexpected Recent labels: ${JSON.stringify(labels)}`,
    );

    // Clicking "26 December" opens the underlying Journal/<year>/12/26.md file, whose filename is unchanged.
    await page.locator('.nc-recent a', { hasText: '26 December' }).click();
    await page.locator('.sheet .md-block', { hasText: 'Low tide.' }).waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await page.evaluate(() => location.hash)).includes(`Journal/${thisYear}/12/26.md`));
    assert.equal(
      await fs.readFile(path.join(notesDir, 'Journal', String(thisYear), '12', '26.md'), 'utf8'),
      'Low tide.\n',
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
