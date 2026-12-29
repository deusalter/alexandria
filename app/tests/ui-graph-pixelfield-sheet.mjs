#!/usr/bin/env node
// UI test: Pixelfield keeps a legible multi-column note sheet at 1280x800 with the left bar docked
// instead of collapsing many folders into one crushed column of 1px bars.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-pf-sheet-'));
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  // Import 4 small books so Pixelfield reserves a sheet beside books (the real novel + library layout).
  for (const [slug, title] of [
    ['north-soundings', 'Northern Soundings'],
    ['salt-marsh', 'Salt Marsh Letters'],
    ['winter-almanac', 'Winter Almanac'],
    ['tidal-chart', 'Tidal Chart'],
  ]) {
    const p = path.join(epubDir, `${slug}.epub`);
    fs.writeFileSync(p, createSampleEpub({ title, author: 'A. Writer', year: '1908' }));
    await importEpubApi(srv.baseUrl, fs.readFileSync(p), `${slug}.epub`, srv.token);
  }

  // Create 8 folders with ~320 notes total (matching a novel's top-level folder sheet).
  const folders = ['Plot', 'Characters', 'Chapters', 'Research', 'Places', 'World', 'Drafts', 'Themes'];
  for (const f of folders) {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', f);
    await fsp.mkdir(dir, { recursive: true });
    for (let i = 1; i <= 40; i++) {
      const title = `${f} Note ${String(i).padStart(2, '0')} Long Title`;
      await fsp.writeFile(
        path.join(dir, `${title}.md`),
        `---\ntitle: "${title}"\ncreated: 2026-12-10\n---\n\n# ${title}\n\nBody text.\n`,
        'utf8',
      );
    }
  }
  await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('Pixelfield uses >=2 columns and draws all 8 folder headings at 1280x800 with left bar open', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    const cur = await page.evaluate(() => document.getElementById('graph-host')?.dataset.graph);
    if (cur !== 'pixelfield') {
      const railBtn = page.locator('#rail-here button').filter({ hasText: 'Pixelfield' }).first();
      if (await railBtn.isVisible().catch(() => false)) await railBtn.click();
      else {
        await page.locator('.gfoot-which').click();
        await page.locator('.menu-list button').filter({ hasText: 'Pixelfield' }).first().click();
      }
      await page.waitForFunction(
        () => document.getElementById('graph-host')?.dataset.graph === 'pixelfield' && document.getElementById('graph-host')?.dataset.state === 'ready',
        null,
        { timeout: 30000 },
      );
    }
    await page.waitForTimeout(500);

    const metrics = await page.evaluate(() => {
      const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
      const w = f?.contentWindow;
      const written = w?.graph?.written?.() || {};
      const boxes = written.others || [];
      const cols = new Set(boxes.map(b => Math.round(b[0] / 30)));
      // Measure vertical spacing between notes in the first folder
      const g = w.ALEXANDRIA.makeGraph();
      const firstFolderNotes = g.nodes
        .map((n, i) => ({ n, pt: n.id.startsWith('note:Plot/') ? w.graph.at(i) : null }))
        .filter(x => x.pt);
      const ys = [...new Set(firstFolderNotes.map(x => Math.round(x.pt[1] * 10) / 10))].sort((a, b) => a - b);
      const rowHeight = ys.length >= 2 ? ys[1] - ys[0] : 0;
      return {
        foldersCount: (written.folders || []).length,
        distinctCols: cols.size,
        rowHeight,
        rowsInPlot: ys.length,
      };
    });

    if (metrics.foldersCount < 8) {
      throw new Error(`Expected all 8 folder headings drawn, got ${metrics.foldersCount}`);
    }
    if (metrics.distinctCols < 2) {
      throw new Error(`Expected >=2 columns in Pixelfield at 1280x800, got ${metrics.distinctCols} (${JSON.stringify(metrics)})`);
    }
    if (metrics.rowsInPlot < 2 || metrics.rowHeight < 1.8) {
      throw new Error(`Notes collapsed into crushed lines (rowHeight=${metrics.rowHeight.toFixed(2)}px, rows=${metrics.rowsInPlot})`);
    }
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  fs.rmSync(epubDir, { recursive: true, force: true });
}

runner.finish();
