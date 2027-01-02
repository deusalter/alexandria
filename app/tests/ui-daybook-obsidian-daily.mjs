// UI test: Obsidian's own daily notes (Daily/YYYY-MM-DD.md, Journal/YYYY/MM/DD.md, YYYYMMDD.md, etc.)
// appear on their day in the Daybook and open as notes; nothing is imported or merged by itself.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
const entriesDir = path.join(srv.archiveDir, 'memory', 'entries');
await fs.mkdir(path.join(notesDir, 'Daily'), { recursive: true });
await fs.mkdir(path.join(notesDir, 'Journal', '2026', '12'), { recursive: true });
await fs.mkdir(path.join(notesDir, 'Meetings'), { recursive: true });

await fs.writeFile(
  path.join(notesDir, 'Daily', '2026-12-28.md'),
  'Fog lifted after eight; finished the harbour soundings.\n',
  'utf8',
);
await fs.writeFile(
  path.join(notesDir, 'Journal', '2026', '12', '26.md'),
  'Low tide exposed the timber pilings near the south arch.\n',
  'utf8',
);
await fs.writeFile(
  path.join(notesDir, 'Daily', '20261224.md'),
  'Quiet watch before the winter gale arrived.\n',
  'utf8',
);
await fs.writeFile(
  path.join(notesDir, 'Meetings', '2026-12-27 Harbour Committee.md'),
  'This is a meeting note, not a daily note.\n',
  'utf8',
);
await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

const browser = await launchBrowser();

try {
  await runner.check('Daybook shows Obsidian daily notes on their days, opens them on click, and never imports or merges them', async () => {
    const entriesBefore = await fs.readdir(entriesDir).catch(() => []);

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(`${srv.baseUrl}/#human-memory/daybook`, { waitUntil: 'domcontentloaded' });
    await page.locator('.db-daily', { hasText: 'Daily/2026-12-28' }).waitFor({ state: 'visible', timeout: 10000 });

    // All three usual daily patterns appear on their own dates; the meeting note does not.
    const shown = await page.evaluate(() =>
      [...document.querySelectorAll('.db-day:has(.db-daily)')].map(row => ({
        date: row.dataset.date,
        path: row.querySelector('.db-daily-path')?.textContent?.trim(),
        say: row.querySelector('.db-daily-say')?.textContent?.trim(),
      })),
    );
    assert.deepEqual(
      shown.map(s => [s.date, s.path]),
      [
        ['2026-12-28', 'Daily/2026-12-28'],
        ['2026-12-26', 'Journal/2026/12/26'],
        ['2026-12-24', 'Daily/20261224'],
      ],
      `unexpected daily notes in Daybook: ${JSON.stringify(shown)}`,
    );
    assert.ok(shown[0].say.includes('Fog lifted after eight'), 'opening line should show calmly under the path');

    // Clicking the daily note opens the note itself without modifying or importing it.
    await page.locator('.db-daily', { hasText: 'Daily/2026-12-28' }).click();
    await page.locator('.sheet .md-block', { hasText: 'Fog lifted after eight; finished the harbour soundings.' }).waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await page.evaluate(() => location.hash)).includes('Daily/2026-12-28.md'));

    // Verify zero files were created in memory/entries/ and original daily files remain untouched.
    const entriesAfter = await fs.readdir(entriesDir).catch(() => []);
    assert.deepEqual(entriesAfter, entriesBefore, 'Daybook must never import or merge Obsidian daily notes into memory/entries');
    assert.equal(
      await fs.readFile(path.join(notesDir, 'Daily', '2026-12-28.md'), 'utf8'),
      'Fog lifted after eight; finished the harbour soundings.\n',
    );

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    await ctx.close();
  });
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
