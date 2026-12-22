#!/usr/bin/env node
// Behaviour walk: remaining 5 themes draw all 7 places without page errors.
import fs from 'node:fs';
import path from 'node:path';
import {
  createSampleEpub,
  startRealServer,
  launchBrowser,
  createRunner,
  ALL_THEMES,
  ALL_PLACES,
  importEpubApi,
  authenticateContext,
} from './ui-harness.mjs';

const THEMES = ALL_THEMES.slice(6);
const runner = createRunner();
let srv = null;
let browser = null;

const epubBuf = createSampleEpub({
  title: 'The Northern Soundings',
  author: 'Clara Fenwick',
  year: '1894',
});

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, epubBuf, 'northern-soundings.epub');
  const ch1Id = imported.texts[0];

  await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({
      textId: ch1Id,
      block: `${ch1Id}:1`,
      start: 22,
      end: 41,
      quote: 'mark cut into stone',
      kind: 'note',
      note: 'Datum mark.',
    }),
  });
  await fetch(`${srv.baseUrl}/api/manuscripts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ title: 'Field Notes', kind: 'essay' }),
  });
  await fetch(`${srv.baseUrl}/api/memory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ title: 'First Entry', body: 'Calm morning on the pier.' }),
  });
  const claudeDir = path.join(srv.archiveDir, 'memory', 'agents', 'claude');
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, 'understanding.jsonl'),
    JSON.stringify({ id: 'cl-u-01', kind: 'understanding', title: 'Coastal datums', text: 'Notes tide marks.' }) + '\n'
  );

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const PLACE_SELECTORS = {
    '#library': '.page.library',
    '#reader': '.page.reader',
    '#studio': '.page.studio',
    '#human-memory': '.page.memory.her, .page.memory.you',
    '#agent-memory': '.page.memory.agents',
    '#discovery': '.page.discovery',
    '#graph': '.page.graph',
  };

  for (const theme of THEMES) {
    await runner.check(`Theme "${theme}" draws all 7 places without errors`, async () => {
      const errors = [];
      const onErr = e => errors.push(e.message);
      page.on('pageerror', onErr);
      try {
        for (const hash of ALL_PLACES) {
          await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&nohint${hash}`, { waitUntil: 'load' });
          await page.waitForSelector(PLACE_SELECTORS[hash], { timeout: 6000 });
          const errCount = await page.locator('#main .err').count();
          if (errCount > 0) {
            const msg = await page.locator('#main .err').first().innerText();
            throw new Error(`${theme} ${hash} rendered .err: ${msg}`);
          }
          const appliedTheme = await page.evaluate(() => document.documentElement.dataset.theme);
          if (appliedTheme !== theme) {
            throw new Error(`Expected data-theme="${theme}" at ${hash}, got "${appliedTheme}"`);
          }
        }
        if (errors.length) throw new Error(errors.join(' | '));
      } finally {
        page.off('pageerror', onErr);
      }
    });
  }

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
}

process.exit(runner.finish() ? 1 : 0);
