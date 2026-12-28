#!/usr/bin/env node
// UI test: opening the Daybook never puts the caret into today unasked; pressing letters or numbers
// never writes into a page you did not choose to write in; clicking today lets you write normally.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-ready-')), yours = path.join(dir, 'memory', 'yours');
fs.mkdirSync(yours, { recursive: true });
fs.writeFileSync(path.join(yours, '2025-03-04.md'), '---\nid: h-2025-03-04\ndate: 2025-03-04\ntitle: 4 March 2025\n---\n\nFog on the estuary.\n');
const files = () => fs.readdirSync(yours).filter((f) => f.endsWith('.md') && !f.startsWith('2025')), today = () => files().map((f) => fs.readFileSync(path.join(yours, f), 'utf8').split('---').pop().trim()).join('|');

let srv, browser;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  const open = (hash) => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${hash}`).then(() => page.reload()), surface = (name) => page.waitForFunction((n) => document.documentElement.dataset.surface === n, name);
  const none = () => page.evaluate(() => !document.activeElement.matches('textarea, input'));
  const post = (body) => fetch(srv.baseUrl + '/api/memory', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

  await runner.check('opening Notes or Daybook leaves the caret out of today so stray letters never write', async () => {
    await open('#library');
    await surface('library');
    await page.keyboard.press('4');
    await page.waitForSelector('.db-day.today');
    await page.waitForTimeout(200);
    must(await none(), 'opening Notes put the caret in an input/textarea');
    await page.keyboard.press('x');
    await page.keyboard.press('q');
    await page.waitForTimeout(250);
    must(!files().length, 'stray letters wrote a daybook file: ' + files());
    await page.keyboard.press('1');
    await surface('library');
  });

  await runner.check('choosing today by clicking lets you write and saves to disk', async () => {
    await open('#human-memory/daybook');
    await page.waitForSelector('.today .db-write');
    must(await none(), 'daybook route auto-focused today');
    await page.locator('.today .db-write').click();
    await page.keyboard.type('The lamps are lit.');
    await waitForCondition(async () => today() === 'The lamps are lit.', 'it is not in its file');
  });

  await runner.check('what comes from elsewhere is shown while reading and kept while writing', async () => {
    await open('#human-memory/daybook');
    await page.waitForSelector('.today .sheet');
    must(await none(), 'existing today entry auto-focused');
    await post({ date: '2025-05-06', title: 'From the slip', body: 'Bring rope.' });
    await page.locator('.db-day', { hasText: 'Bring rope.' }).waitFor();
    await page.locator('.today .sheet p').click();
    await page.waitForSelector('.today textarea:focus');
    await page.keyboard.press('End');
    await page.keyboard.type(' And counted.');
    await post({ date: '2025-05-07', title: 'Another', body: 'Bring oil.' });
    await page.waitForTimeout(400);
    must(await page.evaluate(() => document.activeElement.matches('.today textarea') && document.activeElement.value.endsWith('And counted.')), 'taken out from under your hands');
    await waitForCondition(async () => today().includes('And counted.'), 'not saved: ' + today());
  });

  await runner.check('an agent shows your notes instead of your days', async () => {
    await open('#human-memory/daybook');
    await page.waitForSelector('.db');
    const status = await page.evaluate(() => window.alexandria.direct([{ agent: 'claude', verb: 'list.arrange', target: { surface: 'human-memory' }, params: { list: 'notes' }, reason: 'You asked for it.' }])[0].status);
    must((await status) === 'applied', 'not arranged: ' + status);
    await page.waitForFunction(() => document.querySelector('.days') && !document.querySelector('.db-day.today'));
    must(!(await page.locator('#main', { hasText: 'failed to draw' }).count()), 'the page failed');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
