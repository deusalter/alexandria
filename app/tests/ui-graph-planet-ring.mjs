#!/usr/bin/env node
// UI test: Planet frames the note ring cleanly inside the viewport at both 1280x800 and 1920x1080
// with the left bar docked, keeping ring folder labels unclipped and visible.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-planet-ring-'));
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  for (const [slug, title] of [
    ['north-soundings', 'Northern Soundings'],
    ['salt-marsh', 'Salt Marsh Letters'],
    ['winter-almanac', 'Winter Almanac'],
  ]) {
    const p = path.join(epubDir, `${slug}.epub`);
    fs.writeFileSync(p, createSampleEpub({ title, author: 'A. Writer', year: '1908' }));
    await importEpubApi(srv.baseUrl, fs.readFileSync(p), `${slug}.epub`, srv.token);
  }
  const folders = ['Plot', 'Characters', 'Chapters', 'Research', 'Places', 'World', 'Drafts', 'Themes'];
  for (const f of folders) {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', f);
    await fsp.mkdir(dir, { recursive: true });
    for (let i = 1; i <= 12; i++) {
      const title = `${f} Note ${i}`;
      await fsp.writeFile(
        path.join(dir, `${title}.md`),
        `---\ntitle: "${title}"\ncreated: 2026-12-10\n---\n\n# ${title}\n\nNote body.\n`,
        'utf8',
      );
    }
  }
  await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });

  browser = await launchBrowser();

  for (const cfg of [
    { label: '1280x800 day (Mordant)', width: 1280, height: 800, theme: 'mordant', light: 'day' },
    { label: '1920x1080 night (Proof)', width: 1920, height: 1080, theme: 'proof', light: 'night' },
  ]) {
    await runner.check(`Planet keeps ring folder labels inside viewport at ${cfg.label}`, async () => {
      const ctx = await browser.newContext({ viewport: { width: cfg.width, height: cfg.height } });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=${cfg.theme}&light=${cfg.light}&nohint#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
      const cur = await page.evaluate(() => document.getElementById('graph-host')?.dataset.graph);
      if (cur !== 'planet') {
        const railBtn = page.locator('#rail-here button').filter({ hasText: 'Planet' }).first();
        if (await railBtn.isVisible().catch(() => false)) await railBtn.click();
        else {
          await page.locator('.gfoot-which').click();
          await page.locator('.menu-list button').filter({ hasText: 'Planet' }).first().click();
        }
        await page.waitForFunction(
          () => document.getElementById('graph-host')?.dataset.graph === 'planet' && document.getElementById('graph-host')?.dataset.state === 'ready',
          null,
          { timeout: 30000 },
        );
      }
      await page.waitForTimeout(550);

      const metrics = await page.evaluate(() => {
        const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
        const w = f?.contentWindow;
        const S = w?.__planet?.S;
        const written = w?.graph?.written?.() || {};
        const folders = written.folders || [];
        const ringed = S?.ringed || [];
        const clipped = ringed.filter(b => b[0] < 0 || b[1] < 0 || b[2] > S.W || b[3] > S.H);
        return { folders, count: folders.length, clippedCount: clipped.length, W: S?.W, H: S?.H };
      });
      await ctx.close();

      if (metrics.count < 5) {
        throw new Error(`Expected >=5 visible ring folders at ${cfg.label}, got ${metrics.count}: ${JSON.stringify(metrics.folders)}`);
      }
      if (metrics.clippedCount > 0) {
        throw new Error(`Expected 0 clipped ring glyph boxes at ${cfg.label}, got ${metrics.clippedCount}`);
      }
    });
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  fs.rmSync(epubDir, { recursive: true, force: true });
}

runner.finish();
