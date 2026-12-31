#!/usr/bin/env node
// UI test: "Bring them in" for the ten books goes on outside Setup when leaving at 0.3s, 1s, and 3s,
// and shows arriving progress in the Library. Failure retry and window-close resume are in ui-pharos-keep-books-b.mjs.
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

  await runner.check('Bring them in continues to all 10 books after leaving Setup at 0.3s, 1s, and 3s, and shows progress in Library', async () => {
    for (const delayMs of [300, 1000, 3000]) {
      const srv = await startRealServer();
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
        await authenticateContext(ctx, srv);
        const page = await ctx.newPage();
        page.setDefaultTimeout(process.env.CI ? 45000 : 25000);
        await emptySetupRoutes(page);

        await page.route('**/api/starters/*', async (route) => {
          if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 180));
          await route.continue();
        });

        await page.goto(`${srv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
        await page.waitForSelector('.ph-setup .ph-bring');
        await page.locator('.ph-bring', { hasText: 'Bring them in' }).click();
        await page.waitForTimeout(delayMs);
        const countAtLeave = await starterCount(srv);
        ok(countAtLeave < 10, `Expected mid-import when leaving at ${delayMs}ms, already had ${countAtLeave}`);

        await page.locator('.ph-open-lib').click();
        await page.waitForSelector('.page.library', { timeout: 10000 });
        await page.locator('.adding').first().waitFor({ state: 'visible', timeout: 6000 });
        const addingText = await page.locator('.adding').first().innerText();
        ok(/Adding/i.test(addingText), `Expected Library adding progress line after leaving at ${delayMs}ms, got: ${addingText}`);
        await page.unroute('**/api/starters/*');
        await waitForCondition(async () => (await starterCount(srv)) === 10, `Not all 10 arrived after leaving Setup at ${delayMs}ms`, 90000);
        await waitForCondition(async () => (await page.locator('.shelf [role="option"]').count()) >= 10, `Library shelf did not show all 10 books after leaving at ${delayMs}ms`, 20000);
        await ctx.close();
      } finally {
        await srv.stop(true).catch(() => {});
      }
    }
  });
} finally {
  await browser?.close().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
