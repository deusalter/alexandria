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
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'graph.of.proof', value: 'pixelfield' }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('Pixelfield uses >=2 columns and draws all 8 crisp folder headings at 1280x800 with left bar open', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.graph === 'pixelfield' && document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    await page.waitForTimeout(600);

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
      const plotIdx = (written.folders || []).indexOf('Plot');
      const plotBox = plotIdx >= 0 ? boxes[plotIdx] : null;
      // Check that the rendered heading on canvas#yours has crisp whole-pixel binary strokes (no fractional 1.5x blur).
      const overlay = f?.contentDocument?.getElementById('yours');
      let softAlpha = 0, solidInk = 0;
      if (overlay && plotBox) {
        const dpr = Math.min(w.devicePixelRatio || 1, 2);
        const ctx = overlay.getContext('2d');
        const x0 = Math.max(0, Math.floor(plotBox[0] * dpr)), y0 = Math.max(0, Math.floor(plotBox[1] * dpr));
        const bw = Math.min(overlay.width - x0, Math.ceil((plotBox[2] - plotBox[0]) * dpr));
        const bh = Math.min(overlay.height - y0, Math.ceil((plotBox[3] - plotBox[1]) * dpr));
        if (bw > 0 && bh > 0) {
          const d = ctx.getImageData(x0, y0, bw, bh).data;
          for (let i = 3; i < d.length; i += 4) {
            if (d[i] >= 240) solidInk++;
            else if (d[i] > 15) softAlpha++;
          }
        }
      }
      return {
        foldersCount: (written.folders || []).length,
        distinctCols: cols.size,
        rowHeight,
        rowsInPlot: ys.length,
        plotGap: plotBox && ys.length ? +(ys[0] - plotBox[3]).toFixed(1) : null,
        solidInk,
        softAlpha,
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
    if (metrics.plotGap == null || metrics.plotGap < 0) {
      throw new Error(`Folder heading overlaps its own note rows (plotGap=${metrics.plotGap})`);
    }
    if (metrics.solidInk < 40 || metrics.softAlpha > 0) {
      throw new Error(`Folder heading should render crisp binary Tiny5 pixels (solidInk=${metrics.solidInk}, softAlpha=${metrics.softAlpha})`);
    }
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  fs.rmSync(epubDir, { recursive: true, force: true });
}

runner.finish();
