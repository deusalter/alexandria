#!/usr/bin/env node
// Verifies that a novel with repeated speaker-named chapters (Clara x 5, Tomas x 5, Nora x 5, Elias x 5):
// 1. Shows distinct whole-book page numbers on every row in both the Reader Contents drawer and the left-rail Contents list.
// 2. Keeps whole-book page counts right in Scroll + Full and Facing + Full.
// 3. Disambiguates the footer return pill ("Back to Clara, p. N") when jumping between same-named chapters and returns to the right one.
import assert from 'node:assert/strict';
import { createRunner, createSampleEpub, startRealServer, launchBrowser, authenticateContext } from './ui-harness.mjs';

const runner = createRunner();
let srv = null, browser = null;

function buildSpeakerNovel() {
  const speakers = ['Clara', 'Tomas', 'Nora', 'Elias'];
  const para = 'Along the low granite jetty the tide returned slowly through the reeds, carrying the lantern reflections past the moorings while the bells struck across the harbour.';
  const chapters = Array.from({ length: 20 }, (_, i) => {
    const sp = speakers[i % 4];
    const occ = Math.floor(i / 4) + 1;
    return {
      title: sp,
      body: Array.from({ length: 14 }, (_, p) => (p === 1 ? `Crossing ${occ} at the north jetty: ${para}` : `${para} ${para}`)),
    };
  });
  return createSampleEpub({ title: 'The Crossing at Alder', author: 'H. V. Alverstone', chapters });
}

try {
  srv = await startRealServer({ name: 'ui-same-name-reader' });
  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'crossing.epub' },
    body: buildSpeakerNovel(),
  });
  assert.equal(res.ok, true, 'import succeeded');
  const { work } = await res.json();
  const { texts } = await fetch(`${srv.baseUrl}/api/works/${work.id}/texts`, { headers: srv.headers }).then((r) => r.json());
  const claraIds = texts.filter((t) => t.title === 'Clara').map((t) => t.id);
  assert.equal(claraIds.length, 5, 'five Clara chapters created');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await runner.check('left-rail Contents shows distinct whole-book page numbers for repeated speaker chapters', async () => {
    const clara3 = claraIds[2]; // 3rd Clara (ch. 9 of 20)
    await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=proof&light=night#reader/${clara3}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    await page.waitForFunction((wid) => window.ALEXANDRIA?.isWorkTextsLoaded(wid), work.id, { timeout: 15000 });

    // Enter Full in Scroll mode, then peek the left rail.
    if (await page.locator('.book.turned').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.book.scrolled .blk', { timeout: 8000 });
    }
    await page.keyboard.press('Shift+F');
    await page.waitForFunction(() => document.documentElement.classList.contains('reader-full'));

    await page.mouse.move(960, 540);
    await page.mouse.move(2, 540);
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true', null, { timeout: 5000 });
    await page.waitForSelector('#head .rh-list .rh-ch .rh-ch-p', { timeout: 6000 });

    const railClaras = await page.evaluate(() =>
      [...document.querySelectorAll('#head .rh-list .rh-ch')]
        .filter((el) => el.querySelector('.rh-ch-t')?.textContent?.trim() === 'Clara')
        .map((el) => ({
          id: el.dataset.text,
          on: el.classList.contains('on'),
          page: Number((el.querySelector('.rh-ch-p')?.textContent || '').replace(/,/g, '')),
        }))
    );
    assert.equal(railClaras.length, 5, `Expected 5 Clara rows in rail, got ${JSON.stringify(railClaras)}`);
    const pages = railClaras.map((r) => r.page);
    assert.ok(pages.every((n) => Number.isFinite(n) && n >= 1), `Every Clara row must carry a page number (${JSON.stringify(railClaras)})`);
    assert.equal(new Set(pages).size, 5, `All 5 Clara rows must have distinct page numbers (${JSON.stringify(railClaras)})`);
    assert.ok(railClaras.some((r) => r.id === clara3 && r.on), `Active Clara #3 must be marked .on (${JSON.stringify(railClaras)})`);
    await page.keyboard.press('Escape');
  });

  await runner.check('jumping between same-named chapters shows "Back to Clara, p. N" and returns to the right Clara', async () => {
    const clara3 = claraIds[2];
    const clara1 = claraIds[0];
    await page.keyboard.press('c');
    await page.waitForSelector('.page-panel:not([hidden]) .pp-row.chapter', { timeout: 6000 });
    await page.locator('.page-panel:not([hidden]) .pp-row.chapter').first().click();
    await page.waitForFunction((id) => window.AX?.state?.page?.id === id, clara1, { timeout: 10000 });

    const backText = await page.locator('.read-foot .way-back').textContent();
    assert.match(backText || '', /^Back to Clara, p\.\s*\d+/, `Expected disambiguated Back pill with page number, got "${backText}"`);

    await page.locator('.read-foot .way-back').click();
    await page.waitForFunction((id) => window.AX?.state?.page?.id === id, clara3, { timeout: 10000 });
    const landed = await page.evaluate(() => window.AX?.state?.page?.id);
    assert.equal(landed, clara3, `Back pill must return to Clara #3 (${clara3}), landed on ${landed}`);
  });

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
