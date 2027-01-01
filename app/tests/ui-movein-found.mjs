#!/usr/bin/env node
// UI test: Move in shows found Obsidian vaults prominently, Enter opens a single found vault,
// and the manual path field steps back behind "Another folder" without a fake example path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-movein-found-'));
const vault = path.join(root, 'Marrow Sound');
const cfg = path.join(root, 'obsidian.json');
fs.mkdirSync(path.join(vault, 'Tides'), { recursive: true });
fs.writeFileSync(path.join(vault, 'Tides', 'Low water.md'), 'The salt pans dry.\n');
fs.writeFileSync(cfg, JSON.stringify({ vaults: { a: { path: vault, ts: 1700000000000, open: true } } }));

const prevCfg = process.env.ALEXANDRIA_OBSIDIAN_CONFIG;
process.env.ALEXANDRIA_OBSIDIAN_CONFIG = cfg;
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('found Obsidian vault stands first, manual path steps back behind Another folder, and Enter takes the only vault', async () => {
    const requested = [];
    page.on('request', (req) => { if (req.url().includes('/api/import/found')) requested.push(req.url()); });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/movein`);
    const row = page.locator('.mv-found-row', { hasText: 'Marrow Sound' });
    await row.waitFor();
    if (!requested.some((u) => u.includes('only=obsidian'))) throw new Error('Move in should ask only for Obsidian: ' + requested.join(', '));
    const manualHidden = await page.locator('.mv-manual').isHidden();
    if (!manualHidden) throw new Error('manual path field should be tucked behind Another folder when vaults are found');
    await page.locator('.mv-other', { hasText: 'Another folder' }).click();
    await page.locator('.mv-where').waitFor({ state: 'visible' });
    const ph = await page.locator('.mv-where').getAttribute('placeholder');
    if (ph && /[\\/]|Users|Documents|Obsidian/i.test(ph)) throw new Error('path field should not show a fake example path: ' + ph);

    // Reload: pressing Enter with one found vault opens it directly
    await page.reload();
    await row.waitFor();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.nb [role=option][aria-label^="Tides"]');
    if (errors.length) throw new Error('page errors: ' + errors.join('; '));
  });

  await runner.check('25 found vaults scroll cleanly at 1280x800 without collapsing path lines', async () => {
    const many = {};
    for (let i = 1; i <= 25; i += 1) {
      const dir = path.join(root, `Vault-${String(i).padStart(2, '0')}`);
      fs.mkdirSync(dir, { recursive: true });
      many[`v${i}`] = { path: dir, ts: 1700000000000 + i };
    }
    fs.writeFileSync(cfg, JSON.stringify({ vaults: many }));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&many=25#human-memory/movein`);
    await page.locator('.mv-found-row').nth(24).waitFor({ state: 'attached' });
    await page.locator('.mv-found-row').nth(24).scrollIntoViewIfNeeded();
    await page.locator('.mv-found-row').nth(24).waitFor({ state: 'visible' });
    const metrics = await page.evaluate(() => {
      const box = document.querySelector('.mv-found');
      const rows = [...document.querySelectorAll('.mv-found-row')];
      const paths = [...document.querySelectorAll('.mv-found-path')];
      const minPathH = Math.min(...paths.map((el) => el.getBoundingClientRect().height));
      const minRowH = Math.min(...rows.map((el) => el.getBoundingClientRect().height));
      const otherBtn = document.querySelector('.mv-other').getBoundingClientRect();
      return {
        scrolls: box.scrollHeight > box.clientHeight,
        count: rows.length,
        minPathH,
        minRowH,
        otherVisible: otherBtn.bottom <= window.innerHeight && otherBtn.height > 0,
      };
    });
    if (!metrics.scrolls || metrics.count !== 25) throw new Error('expected 25 scrolling vaults: ' + JSON.stringify(metrics));
    if (metrics.minPathH < 12) throw new Error('vault path line collapsed: ' + JSON.stringify(metrics));
    if (!metrics.otherVisible) throw new Error('Another folder button pushed off-screen: ' + JSON.stringify(metrics));
  });
} finally {
  if (prevCfg === undefined) delete process.env.ALEXANDRIA_OBSIDIAN_CONFIG;
  else process.env.ALEXANDRIA_OBSIDIAN_CONFIG = prevCfg;
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
