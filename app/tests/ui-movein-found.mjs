#!/usr/bin/env node
// UI test: Move in shows found Obsidian vaults as pressable lines instead of only an empty path field.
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

  await runner.check('found Obsidian vault stands as a line to press and opens the vault directly', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/movein`);
    const row = page.locator('.mv-found-row', { hasText: 'Marrow Sound' });
    await row.waitFor();
    await row.click();
    await page.waitForSelector('.nb [role=option][aria-label^="Tides"]');
    if (errors.length) throw new Error('page errors: ' + errors.join('; '));
  });
} finally {
  if (prevCfg === undefined) delete process.env.ALEXANDRIA_OBSIDIAN_CONFIG;
  else process.env.ALEXANDRIA_OBSIDIAN_CONFIG = prevCfg;
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
