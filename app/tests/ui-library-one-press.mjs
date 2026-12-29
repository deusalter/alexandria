#!/usr/bin/env node
// Library two-press open & book details flap:
// - First press chooses a book and opens its details flap without leaving Library; second press (or Read/Continue) opens it.
// - Double-click opens at once; switching books updates the flap softly without shifting the shelf.
// - EPUB dc:description & PDF Subject extracted & cleaned at import; existing books backfilled once without altering text.
// - Shared facts with #library/<id>/details; no bottom .lib-hand strip; keyboard Enter/Enter/Esc; responsive 1100–1920.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { cleanDescription, backfillBookDescription, extractDescriptionFromEpubBuffer } from '../server/import/description.mjs';
import { REPO_ROOT, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lib-flap-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MOBY = 'moby-dick';
const errors = [];
let srv = null, browser = null;

try {
  await runner.check('description cleaner strips HTML markup, keeps paragraphs, and ignores junk', () => {
    const html = '<p>A <b>quiet</b> chronicle of <em>winter tides</em> &amp; soundings.</p><p>Measured across twelve fathoms.<br/>Kept in ink.</p>';
    assert.equal(cleanDescription(html), 'A quiet chronicle of winter tides & soundings.\n\nMeasured across twelve fathoms. Kept in ink.');
    assert.equal(cleanDescription('   '), '');
    const epubWithDesc = createSampleEpub({
      title: 'Tide Ledger',
      author: 'Clara Fenwick',
      description: '<p>First paragraph on the estuary.</p><p>Second paragraph on the shoals.</p>',
    });
    assert.equal(extractDescriptionFromEpubBuffer(epubWithDesc), 'First paragraph on the estuary.\n\nSecond paragraph on the shoals.');
  });

  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });

  // Import an EPUB with a rich multi-paragraph HTML description and one without any description.
  const longDesc = [
    '<p><strong>A survey of northern waters</strong> written along the winter coast between the lighthouse and the outer skerries.</p>',
    '<p>Every sounding was taken twice at slack water and entered by hand while the lantern held steady in the cabin.</p>',
    '<p>The third paragraph records the drift of pack ice past the headland when the wind backed into the east.</p>',
    '<p>The fourth paragraph lies behind More so the flap keeps to three paragraphs at first sight.</p>',
  ].join('');
  const { work: descWork } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'Northern Almanac', author: 'Clara Fenwick', year: '1894', description: longDesc }),
    'northern-almanac.epub',
  );
  const { work: noDescWork } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'Plain Soundings', author: 'Unknown', year: '', chapters: [{ title: 'Chapter I', body: ['The harbour bar lay quiet under fog before the morning bell.'] }] }),
    'plain-soundings.epub',
  );

  await runner.check('EPUB description is extracted at import and background backfill preserves existing text untouched', async () => {
    const metaPath = path.join(dir, 'books', descWork.id, 'meta.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.ok(meta.description.includes('A survey of northern waters'), 'import extracted dc:description');
    assert.ok(!/<strong|<p>/i.test(meta.description), 'HTML tags stripped from dc:description');

    // Simulate an older archive book that has source.epub on disk but no description/descriptionChecked yet.
    const textDir = path.join(dir, 'books', descWork.id, 'text');
    const chFile = path.join(textDir, fs.readdirSync(textDir).find(f => f.endsWith('.json')));
    const chBefore = fs.readFileSync(chFile, 'utf8');
    const savedDesc = meta.description;
    delete meta.description;
    delete meta.descriptionChecked;
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

    const res = await backfillBookDescription(dir, descWork.id);
    assert.equal(res.changed, true, 'backfill read description from kept source.epub');
    const afterMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.equal(afterMeta.description, savedDesc, 'backfilled description matches original');
    assert.equal(afterMeta.descriptionChecked, true, 'backfill marks book checked');
    assert.equal(fs.readFileSync(chFile, 'utf8'), chBefore, 'backfill must never alter any word of the book');
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('first press shows the details flap without leaving Library; second press opens at your place; returning keeps it chosen', async () => {
    // Read partway into Walden so there is a stopped place to resume.
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#reader/t-${WALDEN}-2`, { waitUntil: 'load' });
    await page.waitForFunction((id) => AX.state.page?.id === id && AX.state.page?.flow?.place(), `t-${WALDEN}-2`);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, 700);
    await page.waitForFunction(() => AX.state.page.flow.place().block != null);
    await page.waitForTimeout(300);
    const stopped = await page.evaluate(() => AX.state.page.flow.place());

    // Returning from a book chooses that book in the flap.
    await nav.place(page, '#library');
    await page.waitForSelector('.page.library .lib-flap:not([hidden]) .lib-flap-title');
    assert.equal(await page.locator('.lib-hand').count(), 0, 'Bottom .lib-hand strip is gone on main Library');
    assert.equal(await page.locator('.lib-passage').count(), 0, 'Giant .lib-passage is gone on main Library');
    assert.ok((await page.locator('.lib-flap-title').innerText()).includes('Walden'), 'returning from Walden keeps Walden chosen');
    assert.ok(/^Continue/i.test((await page.locator('.lib-flap-open').innerText()).trim()), 'action button says Continue');

    // Esc closes the flap to nothing chosen.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lib-flap', { state: 'hidden' });
    assert.equal(await page.locator('.shelf [aria-selected=true]').count(), 0, 'Esc clears selection');

    // First press on Moby-Dick opens its flap without leaving Library.
    await page.locator(`#book-w-${MOBY}`).click();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    assert.ok((await page.evaluate(() => location.hash)).startsWith('#library'), 'first press stays in Library');
    assert.ok((await page.locator('.lib-flap-title').innerText()).includes('Moby'), 'flap shows Moby-Dick');

    // Switching to Walden updates the flap softly without moving the shelf by a pixel.
    const beforeBoxes = await page.evaluate(() => [...document.querySelectorAll('.shelf [role=option]')].slice(0, 6).map(el => {
      const r = el.getBoundingClientRect();
      return [el.id, Math.round(r.left), Math.round(r.top)];
    }));
    await page.locator(`#book-w-${WALDEN}`).click();
    await page.waitForFunction(() => /Walden/i.test(document.querySelector('.lib-flap-title')?.textContent || ''));
    const afterBoxes = await page.evaluate(() => [...document.querySelectorAll('.shelf [role=option]')].slice(0, 6).map(el => {
      const r = el.getBoundingClientRect();
      return [el.id, Math.round(r.left), Math.round(r.top)];
    }));
    assert.deepEqual(afterBoxes, beforeBoxes, 'switching books in the flap must not move the shelf');

    // Second press on the same book opens it where you stopped.
    await page.locator(`#book-w-${WALDEN}`).click();
    await page.waitForFunction((s) => AX.state.page?.id === s.textId && AX.state.page?.flow?.place()?.block === s.block, stopped);

    // Rail Continue stays one press from another place.
    await nav.place(page, '#library');
    await page.waitForSelector('.lib-flap:not([hidden])');
    const railContinue = page.locator('#rail-continue a, #rail-here a[href^="#reader/"]').first();
    if (await railContinue.count()) {
      await railContinue.click();
      await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    }
  });

  await runner.check('description, More toggle, First lines fallback, omitted unknowns, and shared facts with About page', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#library/${descWork.id}`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-desc');
    const descText = await page.locator('.lib-flap-desc').innerText();
    assert.ok(descText.includes('A survey of northern waters'), 'flap renders cleaned EPUB description');
    assert.ok(!descText.includes('lies behind More'), 'fourth paragraph folded behind More');
    await page.locator('.lib-flap-desc .bk-desc-more').click();
    assert.ok((await page.locator('.lib-flap-desc').innerText()).includes('lies behind More'), 'More expands full description');

    // Book without description shows honest First lines and omits Unknown author.
    await page.locator(`#book-${noDescWork.id}`).click();
    await page.waitForFunction(() => /Plain Soundings/.test(document.querySelector('.lib-flap-title')?.textContent || ''));
    await page.waitForSelector('.lib-flap-excerpt-text');
    const noDescInfo = await page.evaluate(() => ({
      flapText: document.querySelector('.lib-flap')?.innerText || '',
      kicker: document.querySelector('.lib-flap-kicker')?.textContent?.trim() || '',
      excerpt: document.querySelector('.lib-flap-excerpt-text')?.textContent?.trim() || '',
    }));
    assert.equal(noDescInfo.kicker, 'First lines', 'book without description marks excerpt honestly');
    assert.ok(noDescInfo.excerpt.includes('harbour bar lay quiet'), 'shows opening sentence of the book');
    assert.ok(!/\bUnknown\b/i.test(noDescInfo.flapText), 'Unknown author must be omitted');

    // Shared facts with #library/<id>/details match (pages, description).
    await page.locator(`#book-${descWork.id}`).click();
    await page.waitForFunction(() => /Northern Almanac/.test(document.querySelector('.lib-flap-title')?.textContent || ''));
    const flapFacts = await page.locator('.lib-flap-facts').innerText();
    const pagesMatch = flapFacts.match(/~?[\d,]+\s+pages?/);
    assert.ok(pagesMatch, `flap should show page count: ${flapFacts}`);
    // Title is the largest typography on the right side.
    const largest = await page.evaluate(() => {
      const titleSize = parseFloat(getComputedStyle(document.querySelector('.lib-flap-title')).fontSize);
      const maxOther = Math.max(...[...document.querySelectorAll('.lib-flap *')].filter(el => !el.closest('.lib-flap-title') && el.textContent.trim()).map(el => parseFloat(getComputedStyle(el).fontSize) || 0));
      return { titleSize, maxOther };
    });
    assert.ok(largest.titleSize > largest.maxOther, `title must be largest text in flap: ${JSON.stringify(largest)}`);

    // Clicking title or About opens #library/<id>/details with the same description and page count.
    await page.locator('.lib-flap .lib-about').click();
    await page.waitForSelector('.page.book-sheet .bs-desc');
    assert.ok((await page.locator('.bs-desc').innerText()).includes('A survey of northern waters'), 'book page shows the same description');
    assert.ok((await page.locator('.bs-facts').innerText()).includes(pagesMatch[0]), `book page agrees on pages (${pagesMatch[0]})`);
  });

  await runner.check('double-click opens at once; keyboard Enter shows then opens, Esc closes, E opens About', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    assert.equal(await page.locator('.lib-flap[hidden]').count(), 1, 'fresh Library starts with flap closed');

    // Quick double-click from closed state opens the book at once.
    await page.locator(`#book-w-${MOBY}`).dblclick();
    await page.waitForFunction((id) => location.hash.startsWith(`#reader/t-${id}`), MOBY);

    // Return to Library (Moby-Dick chosen), press Esc to close flap, then Enter shows and Enter again opens.
    await nav.place(page, '#library');
    await page.waitForSelector('.lib-flap:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lib-flap', { state: 'hidden' });

    await page.locator('.shelf').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.lib-flap[hidden]').count(), 1, 'arrows alone keep closed flap closed');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    assert.ok((await page.evaluate(() => location.hash)).startsWith('#library'), 'first Enter shows flap');

    // E opens About, Esc comes back with same book chosen.
    const chosenTitle = (await page.locator('.lib-flap-title').innerText()).trim();
    await page.keyboard.press('e');
    await page.waitForSelector('.page.book-sheet .bs-title');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    assert.equal((await page.locator('.lib-flap-title').innerText()).trim(), chosenTitle, 'Esc from About returns to same chosen book');

    // Second Enter opens it.
    await page.locator('.shelf').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
  });

  await runner.check('All aligns flush with chapter page numbers, status bits break only at dots, and small windows never cover the chosen book', async () => {
    for (const [theme, light, width, height] of [
      ['selvedge', 'day', 1280, 800],
      ['proof', 'night', 1100, 700],
      ['proof', 'night', 1440, 900],
      ['legenda', 'night', 1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${light}#library/w-${WALDEN}`, { waitUntil: 'load' });
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await page.evaluate(() => document.fonts.ready);
      const check = await page.evaluate(() => {
        const shelf = document.querySelector('.shelf')?.getBoundingClientRect();
        const flap = document.querySelector('.lib-flap')?.getBoundingClientRect();
        const book = document.querySelector('.shelf [aria-selected=true]')?.getBoundingClientRect();
        const allLink = document.querySelector('.lib-flap-chapters .lib-flap-more')?.getBoundingClientRect();
        const pg = document.querySelector('.lib-flap-chapters .lib-flap-ch-pg')?.getBoundingClientRect();
        const splitBits = [...document.querySelectorAll('.lib-flap-bit')].filter(el => el.getClientRects().length > 1).map(el => el.textContent);
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          flapOverflow: document.querySelector('.lib-flap').scrollWidth > document.querySelector('.lib-flap').clientWidth + 2,
          overlapBook: Boolean(book && flap && book.right > flap.left + 2 && book.bottom > flap.top + 2),
          sideBySide: Boolean(shelf && flap && flap.left >= shelf.right - 4),
          allAlignDiff: allLink && pg ? Math.abs(allLink.right - pg.right) : 0,
          splitBits,
        };
      });
      assert.equal(check.overflowX, false, `${theme} ${width}x${height}: page horizontal overflow`);
      assert.equal(check.flapOverflow, false, `${theme} ${width}x${height}: flap horizontal overflow`);
      assert.equal(check.overlapBook, false, `${theme} ${width}x${height}: flap covers chosen book`);
      assert.equal(check.sideBySide, true, `${theme} ${width}x${height}: flap sits beside shelf`);
      assert.ok(check.allAlignDiff <= 2, `${theme} ${width}x${height}: All stands ${check.allAlignDiff}px off page numbers`);
      assert.deepEqual(check.splitBits, [], `${theme} ${width}x${height}: status bit wrapped mid-phrase`);
    }
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
