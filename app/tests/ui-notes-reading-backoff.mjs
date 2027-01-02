#!/usr/bin/env node
// When a partial `reading: true` reply arrives after the event stream already said idle,
// Notes asks at most once immediately and then backs off with a growing wait — never spinning —
// and still fills the page once reading ends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(path.join(root, 'Garden'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Garden', 'Hedges.md'), '# Hedges\n\nCut back hard in spring.\n');
  fs.writeFileSync(path.join(root, 'Garden', 'Pear.md'), '# Pear\n\nLate blossom on the south wall.\n');
  const syncRes = await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
  assert.equal(syncRes.status, 200);

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain {
      constructor(...a) {
        super(...a);
        this.addEventListener('ready', () => { window.__sseReady = true; });
      }
    };
  });

  await runner.check('forced reading:true after idle backs off instead of spinning, then fills the folder once reading ends', async () => {
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
    page.on('pageerror', e => errors.push(e.message));

    let forceReading = true;
    const folderListTimes = [];
    let allListHits = 0;
    let treeHits = 0;

    await page.route((url) => url.pathname === '/api/notes/tree' || url.pathname === '/api/notes/list', async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === '/api/notes/tree') treeHits++;
      if (u.pathname === '/api/notes/list') {
        allListHits++;
        if (u.searchParams.get('folder') === 'Garden') folderListTimes.push(Date.now());
      }
      const resp = await route.fetch();
      if (!forceReading) return route.fulfill({ response: resp });
      const data = await resp.json();
      if (u.pathname === '/api/notes/list') {
        data.notes = [];
        data.total = 0;
      }
      data.reading = true;
      return route.fulfill({
        status: resp.status(),
        contentType: 'application/json',
        body: JSON.stringify(data),
      });
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/f/Garden`);
    await page.waitForFunction(() => window.__sseReady && document.querySelector('.fp[data-held="folder Garden"]'));

    // Hold forced reading:true for 3 seconds after the stream is already idle.
    const startCount = folderListTimes.length;
    await page.waitForTimeout(3000);
    const totalFolderList = folderListTimes.length;
    const totalAllList = allListHits;
    const totalTreeDuringForce = treeHits;

    // Must never spin (before this fix: hundreds of requests in 3-4 s).
    // Expected: initial + 1 immediate retry + at most 3 backoff retries (~400ms, 1000ms, 2500ms).
    assert.ok(totalFolderList >= startCount + 2, `expected backoff retries to keep checking (got ${totalFolderList} folder list requests from ${startCount})`);
    assert.ok(totalFolderList <= 6, `noteReading spun instead of backing off: ${totalFolderList} folder list requests, ${totalAllList} total list, ${totalTreeDuringForce} tree in 3s`);
    assert.ok(totalAllList <= 16 && totalTreeDuringForce <= 20, `too many requests during forced reading: list=${totalAllList}, tree=${totalTreeDuringForce}`);

    // Intervals between successive folder list retries should grow (~immediate -> ~400ms -> ~1000ms).
    const gaps = [];
    for (let i = 1; i < folderListTimes.length; i++) gaps.push(folderListTimes[i] - folderListTimes[i - 1]);
    assert.ok(gaps.length >= 2 && gaps.at(-1) > gaps[0] && gaps.at(-1) >= 800, `expected growing wait between retries, got gaps=${JSON.stringify(gaps)}`);

    // Once reading ends, the next backoff tick fills the folder page automatically and stops polling.
    forceReading = false;
    await page.waitForFunction(() => document.querySelectorAll('a.fp-row').length === 2, null, { timeout: 8000 });
    const names = await page.$$eval('a.fp-row b', els => els.map(e => e.textContent.trim()).sort());
    assert.deepEqual(names, ['Hedges', 'Pear'], 'folder should fill itself once reading ends');

    const settledListCount = allListHits;
    await page.waitForTimeout(1200);
    assert.equal(allListHits, settledListCount, 'no further list requests after reading ends');
    await page.close();
  });

  await runner.check('no page errors', async () => { assert.deepEqual(errors, []); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
