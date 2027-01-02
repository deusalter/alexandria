#!/usr/bin/env node
// UI test: "Bring them in" reports a failed book and allows retry, and resumes after closing the window mid-import.
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
let browser = null;

async function starterCount(srv) {
  const res = await fetch(`${srv.baseUrl}/api/starters`, { headers: srv.headers });
  const data = await res.json();
  return (data.books || []).filter((b) => b.workId).length;
}
async function emptySetupRoutes(page) {
  await page.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));
  await page.route('**/api/agents', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

try {
  browser = await launchBrowser();

  await runner.check('Bring them in reports a failed book and allows retry, and closing the window mid-import resumes on next start', async () => {
    {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await emptySetupRoutes(page);

        let failOnce = true;
        await page.route('**/api/starters/walden', async (route) => {
          if (route.request().method() === 'POST' && failOnce) {
            failOnce = false;
            await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Disk temporarily busy.' }) });
            return;
          }
          await route.continue();
        });

        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint#pharos?station=5`);
        await page.waitForSelector('.ph-setup .ph-bring');
        await page.locator('.ph-bring', { hasText: 'Bring them in' }).click();
        await waitForCondition(async () => /not added|Disk temporarily busy/i.test(await page.locator('#toast').innerText().catch(() => '')), 'Failure toast did not appear for failed starter book', 40000);
        await waitForCondition(async () => (await starterCount(srv)) === 9, 'Expected 9 of 10 books after 1 failure', 15000);

        await page.waitForFunction(() => {
          const b = document.querySelector('.ph-ten-row .ph-bring');
          return Boolean(b && !b.disabled);
        }, null, { timeout: 10000 });
        await page.locator('.ph-ten-row .ph-bring').click();
        await waitForCondition(async () => (await starterCount(srv)) === 10, 'Retry did not bring in the failed 10th book', 30000);
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }

    {
      const srv = await startRealServer();
      try {
        const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx1, srv);
        const p1 = await ctx1.newPage();
        p1.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await emptySetupRoutes(p1);

        await p1.route('**/api/starters/*', async (route) => {
          if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 420));
          await route.continue();
        });
        await p1.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
        await p1.waitForSelector('.ph-setup .ph-bring');
        await p1.locator('.ph-bring', { hasText: 'Bring them in' }).click();
        await waitForCondition(async () => (await starterCount(srv)) >= 2, 'Expected at least 2 books before closing window', 20000);
        const beforeClose = await starterCount(srv);
        ok(beforeClose < 10, `Expected partial import before close, got ${beforeClose}`);
        await ctx1.close();

        const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx2, srv);
        const p2 = await ctx2.newPage();
        p2.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await p2.goto(`${srv.baseUrl}/ui/index.html?nohint#library`);
        await p2.waitForSelector('.page.library');
        await waitForCondition(async () => (await starterCount(srv)) === 10, 'Restarted window did not finish all 10 books', 90000);
        await waitForCondition(async () => (await p2.locator('.shelf [role="option"]').count()) >= 10, 'Restarted Library shelf did not show all 10 books', 15000);
        await ctx2.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }
  });
} finally {
  await browser?.close().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
