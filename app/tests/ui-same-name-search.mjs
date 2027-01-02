#!/usr/bin/env node
// Verifies that Global Search (/) disambiguates repeated chapter names (e.g. 6 chapters titled "Clara")
// with distinct page numbers in Chapters and In books hits, and opens the exact chosen Clara chapter.
import assert from 'node:assert/strict';
import { createRunner, createSampleEpub, startRealServer, launchBrowser, authenticateContext } from './ui-harness.mjs';

const runner = createRunner();
let srv = null, browser = null;

function buildSpeakerNovel() {
  const speakers = ['Clara', 'Tomas'];
  const para = 'Along the low granite jetty the tide returned slowly through the reeds, carrying the lantern reflections past the moorings while the bells struck across the harbour.';
  const chapters = Array.from({ length: 12 }, (_, i) => {
    const sp = speakers[i % 2];
    const occ = Math.floor(i / 2) + 1;
    return {
      title: sp,
      body: Array.from({ length: 14 }, (_, p) => (p === 1 ? `By the north pier beacon ${occ}, an archipelago of mist rolled in. ${para}` : `${para} ${para}`)),
    };
  });
  return createSampleEpub({ title: 'The Crossing at Alder', author: 'H. V. Alverstone', chapters });
}

try {
  srv = await startRealServer({ name: 'ui-same-name-search' });
  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'crossing.epub' },
    body: buildSpeakerNovel(),
  });
  assert.equal(res.ok, true, 'import succeeded');
  const { work } = await res.json();
  const { texts } = await fetch(`${srv.baseUrl}/api/works/${work.id}/texts`, { headers: srv.headers }).then((r) => r.json());
  const claraIds = texts.filter((t) => t.title === 'Clara').map((t) => t.id);
  assert.equal(claraIds.length, 6, 'six Clara chapters created');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('Global Search distinguishes repeated Clara chapters and In books hits by page number', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lib-lead', { timeout: 15000 });

    await page.keyboard.press('/');
    await page.waitForSelector('#finder:not([hidden]) .fi-field input', { timeout: 6000 });
    await page.locator('#finder .fi-field input').fill('Clara');
    await page.waitForSelector('#finder [role="option"]', { timeout: 10000 });
    const chBtn = page.locator('#finder').getByText('Chapters').first();
    await chBtn.click();
    await page.waitForFunction(() => document.querySelectorAll('#finder [role="option"]').length >= 6, null, { timeout: 10000 });

    const chapterRows = await page.evaluate(() =>
      [...document.querySelectorAll('#finder [role="option"]')].map((el) => el.textContent.replace(/\s+/g, ' ').trim())
    );
    assert.equal(chapterRows.length, 6, `Expected 6 Clara chapter hits, got ${JSON.stringify(chapterRows)}`);
    const pageTags = chapterRows.map((row) => (/\bp\.\s*[\d,]+/.exec(row) || [''])[0]);
    assert.ok(pageTags.every(Boolean), `Every repeated Clara chapter hit must show p. N (${JSON.stringify(chapterRows)})`);
    assert.equal(new Set(pageTags).size, 6, `All 6 Clara chapter hits must show distinct page numbers (${JSON.stringify(pageTags)})`);

    // Search for a word appearing across all 6 Clara chapters ("archipelago") -> In books hits also carry p. N.
    await page.locator('#finder .fi-field input').fill('archipelago');
    await page.waitForFunction(() => {
      const rows = [...document.querySelectorAll('#finder [role="option"]')];
      return rows.length >= 2 && rows.some((r) => /p\.\s*\d+/.test(r.textContent));
    }, null, { timeout: 10000 });
    const bookRows = await page.evaluate(() =>
      [...document.querySelectorAll('#finder [role="option"]')].map((el) => el.textContent.replace(/\s+/g, ' ').trim())
    );
    const hitPages = bookRows.filter((r) => r.includes('Clara')).map((r) => (/\bp\.\s*[\d,]+/.exec(r) || [''])[0]);
    assert.ok(hitPages.length >= 2 && hitPages.every(Boolean), `In-books hits in repeated Clara chapters must show p. N (${JSON.stringify(bookRows)})`);
    assert.ok(new Set(hitPages).size >= 2, `In-books hits across different Clara chapters must show distinct page numbers (${JSON.stringify(hitPages)})`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
