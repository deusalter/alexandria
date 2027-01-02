#!/usr/bin/env node
// Notes Find: more than 60 matching notes stay reachable via "N more" pagination,
// while small result sets show no extra button.
import fs from 'node:fs/promises';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };

const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

try {
  // Seed 75 notes containing "meridian" plus 2 notes containing "solstice".
  const notesDir = path.join(srv.archiveDir, 'memory', 'notes');
  await fs.mkdir(notesDir, { recursive: true });
  const writes = [];
  for (let i = 1; i <= 75; i++) {
    const num = String(i).padStart(3, '0');
    writes.push(fs.writeFile(
      path.join(notesDir, `Meridian Note ${num}.md`),
      `# Meridian Note ${num}\n\nField observations along meridian ${num}.\n`,
      'utf8',
    ));
  }
  for (let i = 1; i <= 2; i++) {
    writes.push(fs.writeFile(
      path.join(notesDir, `Solstice ${i}.md`),
      `# Solstice ${i}\n\nShort solstice record ${i}.\n`,
      'utf8',
    ));
  }
  await Promise.all(writes);
  await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  await runner.check('Notes Find paginates past 60 hits with a More button and reaches every note', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint#human-memory`, { waitUntil: 'load' });
    await page.waitForSelector('input.nc-find');

    const find = page.locator('input.nc-find').first();
    await find.fill('meridian');
    await page.waitForFunction(() => document.querySelectorAll('.nc-hit').length === 60);

    const more = page.locator('button.nc-more-hits');
    ok(await more.isVisible(), 'More button must appear when more than 60 notes match');
    const label = (await more.textContent()).trim();
    ok(label === '15 more', `expected "15 more", got "${label}"`);

    await more.click();
    await page.waitForFunction(() => document.querySelectorAll('.nc-hit').length === 75);
    ok(await more.count() === 0, 'More button disappears once all matching notes are shown');

    const lastHit = page.locator('.nc-hit', { hasText: 'Meridian Note 075' });
    ok(await lastHit.count() === 1, '75th matching note is now reachable');
    await lastHit.click();
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Meridian Note 075'));
  });

  await runner.check('Notes Find with 60 or fewer matches shows no More button', async () => {
    const find = page.locator('input.nc-find').first();
    await find.fill('solstice');
    await page.waitForFunction(() => document.querySelectorAll('.nc-hit').length === 2);
    ok(await page.locator('button.nc-more-hits').count() === 0, 'no More button when all matches fit on the first page');
  });

  await runner.check('No uncaught page errors', () => ok(!pageErrors.length, pageErrors.join('; ')));
  await context.close();
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
