#!/usr/bin/env node
// Verifies small mind & data mends:
// 1. Open and embedded CSV/TSV tables (>300 rows) preserve expanded all-rows state, focus and scroll on disk reload.
// 2. Search matches daybook entries typed as ordinal dates without a year ("June 2nd", "2nd of June", "21st May").
// 3. Underscore block IDs (^pond_1) are hidden in note prose, and space-in-field-name lists keep their opening in asRead.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { asPrinted } from '../server/export/markdown-ast.mjs';
import { parseMarkdown } from '../server/notes/markdown.mjs';
import { authenticateContext, createRunner, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-mind-csv-day-'));
let srv = null;
let browser = null;

function makeCsv(rowCount, marker) {
  const lines = ['Index,Note'];
  for (let i = 1; i <= rowCount; i++) lines.push(`${i},${marker}-${i}`);
  return lines.join('\n') + '\n';
}

try {
  const notesRoot = path.join(archiveDir, 'memory', 'notes');
  fs.mkdirSync(notesRoot, { recursive: true });

  const csvPath = path.join(notesRoot, 'ledger.csv');
  fs.writeFileSync(csvPath, makeCsv(340, 'before'));
  fs.writeFileSync(path.join(notesRoot, 'EmbedLedger.md'), '# Embed Ledger\n\n![[ledger.csv]]\n');
  fs.writeFileSync(path.join(notesRoot, 'BlockIds.md'), '# Pond\n\nStill water in the reeds. ^pond_1\n\n^pond_2\n');

  srv = await startServer({ archiveDir, port: 0 });
  const baseUrl = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };
  assert.ok((await fetch(`${baseUrl}/api/notes/tree?sync=1`, { headers })).ok);
  for (const entry of [
    { title: '2 June 2026', date: '2026-06-02', body: 'Walked along the sea wall after rain.' },
    { title: '21 May 2026', date: '2026-05-21', body: 'Planted rosemary by the south steps.' },
  ]) {
    const r = await fetch(`${baseUrl}/api/memory`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    assert.ok(r.ok, `create memory ${entry.date} should succeed`);
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { baseUrl, token: srv.token });
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: [] }));

  await runner.check('Open CSV >300 rows keeps expanded rows, focus and scroll when updated on disk', async () => {
    await page.goto(`${baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/ledger.csv`, { waitUntil: 'load' });
    await page.waitForSelector('.md-table .md-more');
    assert.equal(await page.locator('.md-table tbody tr').count(), 300, 'Initially shows 300 rows');
    await page.locator('.md-table .md-more').click();
    await page.waitForFunction(() => document.querySelectorAll('.md-table tbody tr').length === 340);

    // Scroll down and focus the table region before the file changes on disk.
    await page.evaluate(() => {
      const scroller = document.querySelector('.ns.scroller');
      if (scroller) scroller.scrollTop = 900;
      document.querySelector('.md-table')?.focus();
    });
    const beforeScroll = await page.evaluate(() => document.querySelector('.ns.scroller')?.scrollTop || 0);
    assert.ok(beforeScroll > 200, `Expected scrolled table before update, got ${beforeScroll}`);

    fs.writeFileSync(csvPath, makeCsv(345, 'after'));
    await page.waitForFunction(() => document.querySelectorAll('.md-table tbody tr').length === 345 && (document.querySelector('.md-table tbody tr:last-child')?.textContent || '').includes('after-345'));

    const after = await page.evaluate(() => ({
      rows: document.querySelectorAll('.md-table tbody tr').length,
      moreCount: document.querySelectorAll('.md-table .md-more').length,
      focusedInTable: Boolean(document.querySelector('.md-table')?.contains(document.activeElement)),
      scrollTop: document.querySelector('.ns.scroller')?.scrollTop || 0,
    }));
    assert.equal(after.rows, 345, 'All rows stay expanded after disk update');
    assert.equal(after.moreCount, 0, 'More button stays gone when already expanded');
    assert.equal(after.focusedInTable, true, 'Keyboard focus stays in the table across reload');
    assert.ok(Math.abs(after.scrollTop - beforeScroll) <= 40, `Scroll position should stay near ${beforeScroll}, got ${after.scrollTop}`);
  });

  await runner.check('Embedded CSV >300 rows keeps expanded rows, vertical scroll and focus when updated on disk', async () => {
    await page.goto(`${baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/EmbedLedger.md`, { waitUntil: 'load' });
    await page.waitForSelector('.md-embed .md-table .md-more');
    await page.locator('.md-embed .md-table .md-more').click();
    await page.waitForFunction(() => document.querySelectorAll('.md-embed .md-table tbody tr').length === 345);
    await page.evaluate(() => {
      const tbl = document.querySelector('.md-embed .md-table');
      if (tbl) { tbl.scrollTop = 2400; tbl.focus(); }
    });
    const beforeScrollTop = await page.evaluate(() => document.querySelector('.md-embed .md-table')?.scrollTop || 0);
    assert.ok(beforeScrollTop > 400, `Expected embedded table to scroll vertically, got ${beforeScrollTop}`);

    fs.writeFileSync(csvPath, makeCsv(348, 'embed-after'));
    await page.waitForFunction(() => document.querySelectorAll('.md-embed .md-table tbody tr').length === 348 && (document.querySelector('.md-embed .md-table tbody tr:last-child')?.textContent || '').includes('embed-after-348'));

    const after = await page.evaluate(() => ({
      rows: document.querySelectorAll('.md-embed .md-table tbody tr').length,
      moreCount: document.querySelectorAll('.md-embed .md-table .md-more').length,
      focusedInTable: Boolean(document.querySelector('.md-embed .md-table')?.contains(document.activeElement)),
      scrollTop: document.querySelector('.md-embed .md-table')?.scrollTop || 0,
    }));
    assert.equal(after.rows, 348, 'Embedded CSV keeps all rows expanded');
    assert.equal(after.moreCount, 0, 'Embedded CSV does not re-collapse');
    assert.equal(after.focusedInTable, true, 'Embedded CSV keeps keyboard focus');
    assert.ok(Math.abs(after.scrollTop - beforeScrollTop) <= 40, `Embedded CSV vertical scroll should stay near ${beforeScrollTop}, got ${after.scrollTop}`);
  });

  await runner.check('Search matches daybook entries typed as ordinal dates without a year', async () => {
    await page.goto(`${baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library');
    await page.keyboard.press('/');
    const input = page.locator('#finder:not([hidden]) input');
    await input.waitFor();

    for (const [query, expected] of [
      ['June 2nd', 'sea wall'],
      ['2nd of June', 'sea wall'],
      ['the 2nd of June', 'sea wall'],
      ['21st May', 'rosemary'],
    ]) {
      await input.fill(query);
      await page.waitForFunction((want) => {
        const opts = [...document.querySelectorAll('#finder [role="option"]')].map(el => el.textContent || '');
        return opts.some(t => t.toLowerCase().includes(want));
      }, expected);
    }

    // Ordinal day alone ("2nd") or wrong day ("June 22nd") must not match June 2nd.
    await input.fill('June 22nd');
    await page.waitForTimeout(200);
    const wrongMatch = await page.evaluate(() =>
      [...document.querySelectorAll('#finder [role="option"]')].some(el => (el.textContent || '').toLowerCase().includes('sea wall')));
    assert.equal(wrongMatch, false, 'June 22nd must not match 2 June');
    await page.keyboard.press('Escape');
  });

  await runner.check('Underscore block IDs are hidden in note view and space-in-field-name lists stay intact in asRead', async () => {
    await page.goto(`${baseUrl}/ui/index.html?theme=mordant&light=day&nohint#human-memory/n/BlockIds.md`, { waitUntil: 'load' });
    await page.waitForFunction(() => (document.querySelector('.sheet')?.innerText || '').includes('Still water in the reeds.'));
    const shownText = await page.evaluate(() => {
      const root = document.querySelector('.sheet') || document.querySelector('.nt-leaf');
      return root ? root.innerText : '';
    });
    assert.ok(shownText.includes('Still water in the reeds.'), `Expected note prose, got ${JSON.stringify(shownText)}`);
    assert.equal(shownText.includes('^pond_1'), false, `Trailing underscore block ID should be hidden: ${JSON.stringify(shownText)}`);
    assert.equal(shownText.includes('^pond_2'), false, `Standalone underscore block ID should be hidden: ${JSON.stringify(shownText)}`);

    const readChecks = await page.evaluate(async () => {
      const { asRead } = await import('/ui/js/mind/folders.js');
      return {
        spacedField: asRead('my tags: [one, two'),
        plainField: asRead('tags: [one, two'),
        cutLink: asRead('See the map [broken'),
      };
    });
    assert.equal(readChecks.spacedField, 'my tags: [one, two', 'Space-in-field-name list opening should not be stripped');
    assert.equal(readChecks.plainField, 'tags: [one, two', 'Plain field list opening stays intact');
    assert.equal(readChecks.cutLink, 'See the map', 'Cut-off markdown link opening is still stripped');

    assert.equal(asPrinted('Still water in the reeds. ^pond_1\n'), 'Still water in the reeds.\n', 'asPrinted strips underscore block IDs');
    const parsed = parseMarkdown('Still water in the reeds. ^pond_1\nSee [[BlockIds#^pond_1]].\n');
    assert.ok(parsed.blocks.some(b => b.id === 'pond_1'), 'parseMarkdown recognizes underscore block ID');
    assert.ok(parsed.links.some(l => l.blockId === 'pond_1'), 'parseMarkdown recognizes underscore block link');
  });

  await runner.check('No page errors', async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(archiveDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
