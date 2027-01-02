#!/usr/bin/env node
// Library two-press open & book details flap:
// - First press chooses a book and opens its details flap without leaving Library; second press (or Read/Continue) opens it.
// - Double-click opens at once; switching books updates the flap softly without shifting the shelf.
// - EPUB dc:description & PDF Subject extracted & cleaned at import; existing books backfilled once without altering text.
// - Shared facts with #library/<id>/details; no bottom .lib-hand strip; keyboard Enter/Enter/Esc; responsive 1100–1920.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { cleanDescription, backfillBookDescription, extractDescriptionFromEpubBuffer } from '../server/import/description.mjs';
import { ALL_THEMES, REPO_ROOT, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, seedStarterArchive, startRealServer, waitForCondition } from './ui-harness.mjs';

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

  seedStarterArchive(dir);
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
  const { work: shortDescWork } = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'Harbour Notes', author: 'E. Finch', year: '', description: '<p>A concise description with no More link.</p>' }),
    'harbour-notes.epub',
  );

  await runner.check('EPUB description is extracted at import and background backfill preserves existing text untouched', async () => {
    const metaPath = path.join(dir, 'books', descWork.id, 'meta.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.ok(meta.description.includes('A survey of northern waters'), 'import extracted dc:description');
    assert.ok(!/<strong|<p>/i.test(meta.description), 'HTML tags stripped from dc:description');

    // Simulate an older archive book on an isolated copy (so we do not race the running server's watcher)
    // that has source.epub on disk but no description/descriptionChecked yet.
    const backfillDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lib-backfill-'));
    try {
      const bookCopy = path.join(backfillDir, 'books', descWork.id);
      fs.cpSync(path.join(dir, 'books', descWork.id), bookCopy, { recursive: true });
      const copyMetaPath = path.join(bookCopy, 'meta.json');
      const copyMeta = JSON.parse(fs.readFileSync(copyMetaPath, 'utf8'));
      const textDir = path.join(bookCopy, 'text');
      const chFile = path.join(textDir, fs.readdirSync(textDir).find(f => f.endsWith('.json')));
      const chBefore = fs.readFileSync(chFile, 'utf8');
      const savedDesc = copyMeta.description;
      delete copyMeta.description;
      delete copyMeta.descriptionChecked;
      fs.writeFileSync(copyMetaPath, JSON.stringify(copyMeta, null, 2));

      const res = await backfillBookDescription(backfillDir, descWork.id);
      assert.equal(res.changed, true, 'backfill read description from kept source.epub');
      const afterMeta = JSON.parse(fs.readFileSync(copyMetaPath, 'utf8'));
      assert.equal(afterMeta.description, savedDesc, 'backfilled description matches original');
      assert.equal(afterMeta.descriptionChecked, true, 'backfill marks book checked');
      assert.equal(fs.readFileSync(chFile, 'utf8'), chBefore, 'backfill must never alter any word of the book');
    } finally {
      fs.rmSync(backfillDir, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  const bringBook = async (id) => {
    const loc = page.locator(`#book-${id}`);
    if (await loc.isVisible().catch(() => false)) return loc;
    const found = await page.evaluate((bookId) => {
      const shelf = document.querySelector('.shelf');
      if (!shelf) return false;
      const rowsInfo = shelf._rows?.();
      const rows = rowsInfo?.p?.rows || [];
      const rowIdx = rows.findIndex(r => r.books.some(b => b.id === bookId));
      if (rowIdx >= 0 && rowsInfo.p.rowH) {
        shelf.scrollTop = Math.max(0, (rowsInfo.p.over || 0) + rowIdx * rowsInfo.p.rowH);
        shelf.dispatchEvent(new Event('scroll'));
        return true;
      }
      return false;
    }, id);
    if (found) await loc.waitFor({ state: 'visible', timeout: 8000 });
    return loc;
  };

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

    // Switching to another visible book updates the flap softly without moving the shelf by a pixel.
    const beforeBoxes = await page.evaluate(() => [...document.querySelectorAll('.shelf [role=option]')].slice(0, 6).map(el => {
      const r = el.getBoundingClientRect();
      return [el.id, Math.round(r.left), Math.round(r.top)];
    }));
    const otherVisible = await page.evaluate((mobyId) => {
      const shelf = document.querySelector('.shelf'), sr = shelf.getBoundingClientRect();
      const flap = document.querySelector('.lib-flap:not([hidden])')?.getBoundingClientRect();
      const maxX = flap ? Math.min(sr.right, flap.left) : sr.right;
      const hit = [...shelf.querySelectorAll('[role=option]')].find(el => {
        if (el.id === 'book-w-' + mobyId) return false;
        const r = el.getBoundingClientRect();
        return r.width > 10 && r.height > 10 && r.left >= sr.left + 2 && r.right <= maxX - 2 && r.top >= sr.top + 2 && r.bottom <= sr.bottom - 2;
      });
      return hit ? hit.id : null;
    }, MOBY);
    assert.ok(otherVisible, 'expected another visible book beside Moby-Dick');
    await page.mouse.move(10, 10);
    await page.locator(`#${otherVisible}`).click();
    await page.waitForFunction((id) => document.querySelector('.shelf [aria-selected=true]')?.id === id, otherVisible);
    const afterBoxes = await page.evaluate(() => [...document.querySelectorAll('.shelf [role=option]')].slice(0, 6).map(el => {
      const r = el.getBoundingClientRect();
      return [el.id, Math.round(r.left), Math.round(r.top)];
    }));
    assert.deepEqual(afterBoxes, beforeBoxes, 'switching books in the flap must not move the shelf');

    // Bring Walden into view, select it if not already chosen, and verify second press on the same book opens it where you stopped.
    const waldenLoc = await bringBook(`w-${WALDEN}`);
    if (otherVisible !== `book-w-${WALDEN}`) {
      await waldenLoc.click();
      await page.waitForFunction(() => /Walden/i.test(document.querySelector('.lib-flap-title')?.textContent || ''));
    }
    await waldenLoc.click();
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

    // A book with a short description (no More toggle) and no rights/series/subjects/year never shows "null", "undefined", or empty lines.
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#library/${shortDescWork.id}`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-desc');
    const shortFlapText = await page.locator('.lib-flap').innerText();
    assert.ok(shortFlapText.includes('A concise description with no More link.'), 'short description rendered');
    assert.ok(!/\b(?:null|undefined)\b/i.test(shortFlapText), `flap must never show null/undefined: ${JSON.stringify(shortFlapText)}`);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.lib-flap-desc p')].some(p => !p.textContent.trim())), false, 'no empty paragraph in flap description');
    await page.locator('.lib-flap .lib-about').click();
    await page.waitForSelector('.page.book-sheet .bs-desc');
    const shortSheetText = await page.locator('.bs-desc').innerText();
    assert.ok(!/\b(?:null|undefined)\b/i.test(shortSheetText), `book page must never show null/undefined: ${JSON.stringify(shortSheetText)}`);
  });

  await runner.check('double-click opens at once; keyboard arrows follow in flap, Enter opens, Back keeps book chosen, Esc closes first', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    assert.equal(await page.locator('.lib-flap[hidden]').count(), 1, 'fresh Library starts with flap closed');

    // Quick double-click from closed state opens the book at once.
    await page.locator(`#book-w-${MOBY}`).dblclick();
    await page.waitForFunction((id) => location.hash.startsWith(`#reader/t-${id}`), MOBY);

    // Browser Back from the book returns to Library with that book chosen in the flap.
    await page.goBack();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    assert.ok((await page.locator('.lib-flap-title').innerText()).includes('Moby'), 'Back from book keeps that book chosen in flap');

    // While flap is open, arrows move along the shelf and the details flap follows in place.
    await page.locator('.shelf').focus();
    const firstTitle = (await page.locator('.lib-flap-title').innerText()).trim();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((prev) => {
      const cur = document.querySelector('.lib-flap-title')?.textContent?.trim();
      return Boolean(cur && cur !== prev);
    }, firstTitle);
    const arrowTitle = (await page.locator('.lib-flap-title').innerText()).trim();
    assert.notEqual(arrowTitle, firstTitle, 'ArrowRight updated the flap to the next book');

    // Esc closes the details flap first without leaving Library.
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lib-flap', { state: 'hidden' });
    assert.ok((await page.evaluate(() => location.hash)).startsWith('#library'), 'Esc closes flap first and stays on Library');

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

    // Second Enter opens it; Back returns with that book chosen.
    await page.locator('.shelf').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/') || location.hash.startsWith('#studio/'));
    await page.goBack();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    assert.equal((await page.locator('.lib-flap-title').innerText()).trim(), chosenTitle, 'Back after Enter keeps book chosen');
  });

  await runner.check('Proof covers keep their inks when the shelf shrinks, and manuscripts show their drawn cover in the flap', async () => {
    // Upload colourful cover photo onto shortDescWork so we verify both photographic and drawn Proof plates.
    const pngB64 = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 300; c.height = 450;
      const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 300, 450);
      gr.addColorStop(0, '#c43'); gr.addColorStop(0.5, '#e94'); gr.addColorStop(1, '#246');
      g.fillStyle = gr; g.fillRect(0, 0, 300, 450);
      return c.toDataURL('image/png').split(',')[1];
    });
    const put = await fetch(`${srv.baseUrl}/api/works/${shortDescWork.id}/cover`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'image/png' },
      body: Buffer.from(pngB64, 'base64'),
    });
    assert.ok(put.ok, 'cover upload succeeded');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load' });
    await page.waitForSelector('.st-book .p-plate');
    await page.waitForTimeout(400);

    const measurePlate = (sel) => page.evaluate((s) => {
      const c = document.querySelector(s);
      if (!c) return null;
      const r = c.getBoundingClientRect();
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let warm = 0, cool = 0, total = c.width * c.height;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > d[i + 2] + 80) warm++;
        else if (d[i + 2] > d[i] + 60) cool++;
      }
      return { dotX: +(r.width / c.width).toFixed(2), warmPct: +(warm * 100 / total).toFixed(1), coolPct: +(cool * 100 / total).toFixed(1) };
    }, sel);

    const photoSel = `#book-${shortDescWork.id} .p-plate`;
    const drawnSel = `#book-w-${WALDEN} .p-plate`;
    const photoBefore = await measurePlate(photoSel);
    const drawnBefore = await measurePlate(drawnSel);
    assert.ok(photoBefore && photoBefore.warmPct > 15, `photo cover before must have warm ink: ${JSON.stringify(photoBefore)}`);

    // Open flap on a manuscript: shelf shrinks, Proof plates keep the same screen grain and colour balance,
    // and the manuscript flap displays the drawn Proof plate (not an empty black board).
    const msBook = page.locator('.st-book.yours').first();
    await msBook.click();
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-plate');
    await page.waitForTimeout(400);

    const photoAfter = await measurePlate(photoSel);
    const drawnAfter = await measurePlate(drawnSel);
    const msFlapPlate = await measurePlate('.lib-flap .lib-flap-plate');
    assert.ok(Math.abs(photoAfter.dotX - photoBefore.dotX) < 0.05, `photo dot size shifted on shrink: ${JSON.stringify({ photoBefore, photoAfter })}`);
    assert.ok(Math.abs(photoAfter.warmPct - photoBefore.warmPct) < 5 && Math.abs(photoAfter.coolPct - photoBefore.coolPct) < 5, `photo colours shifted: ${JSON.stringify({ photoBefore, photoAfter })}`);
    assert.ok(Math.abs(drawnAfter.dotX - drawnBefore.dotX) < 0.05, `drawn cover dot size shifted: ${JSON.stringify({ drawnBefore, drawnAfter })}`);
    assert.ok(msFlapPlate && (msFlapPlate.warmPct + msFlapPlate.coolPct) > 15, `manuscript flap must draw the theme cover plate: ${JSON.stringify(msFlapPlate)}`);
    assert.equal(await page.locator('.lib-flap .lib-flap-board').count(), 0, 'manuscript in Proof must not show plain board');

    // A book WITH a cover picture in Proof also renders Proof's halftone plate in the details panel (day and night),
    // matching the shelf's ink separation instead of showing a raw undithered <img>.
    await page.locator(`#book-${shortDescWork.id}`).click();
    await page.waitForFunction(() => /Harbour Notes/.test(document.querySelector('.lib-flap-title')?.textContent || ''));
    await page.waitForSelector('.lib-flap .lib-flap-plate');
    await page.waitForFunction((sel) => {
      const c = document.querySelector(sel);
      if (!c || !c.width || !c.height) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let warm = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 2] + 80) warm++;
      return warm * 100 / (c.width * c.height) > 15;
    }, '.lib-flap .lib-flap-plate', { timeout: 6000 });
    const photoFlapNight = await measurePlate('.lib-flap .lib-flap-plate');
    assert.equal(await page.locator('.lib-flap .lib-flap-img').count(), 0, 'book with picture in Proof must not show raw <img> in details');
    assert.ok(Math.abs(photoFlapNight.warmPct - photoAfter.warmPct) < 8 && Math.abs(photoFlapNight.coolPct - photoAfter.coolPct) < 8,
      `Proof night flap cover should match shelf halftone colours: ${JSON.stringify({ photoAfter, photoFlapNight })}`);
    await page.evaluate(() => window.AX.setLight('day', { transient: true }));
    await page.waitForTimeout(250);
    const photoFlapDay = await measurePlate('.lib-flap .lib-flap-plate');
    const photoShelfDay = await measurePlate(photoSel);
    assert.equal(await page.locator('.lib-flap .lib-flap-img').count(), 0, 'book with picture in Proof day must not show raw <img> in details');
    assert.ok(photoFlapDay && photoShelfDay && Math.abs(photoFlapDay.warmPct - photoShelfDay.warmPct) < 8 && Math.abs(photoFlapDay.coolPct - photoShelfDay.coolPct) < 8,
      `Proof day flap cover should match shelf halftone colours: ${JSON.stringify({ photoShelfDay, photoFlapDay })}`);
    await page.evaluate(() => window.AX.setLight('night', { transient: true }));
    await page.waitForTimeout(150);

    // A regular book without a picture also shows Proof's drawn plate in the details (not a plain board).
    await (await bringBook(noDescWork.id)).click();
    await page.waitForFunction(() => /Plain Soundings/.test(document.querySelector('.lib-flap-title')?.textContent || ''));
    await page.waitForSelector('.lib-flap .p-plate');
    await page.waitForTimeout(200);
    const bareBookPlate = await measurePlate('.lib-flap .p-plate');
    assert.ok(bareBookPlate && (bareBookPlate.warmPct + bareBookPlate.coolPct) > 15, `book without picture in Proof must show Proof's drawn plate: ${JSON.stringify(bareBookPlate)}`);
    assert.equal(await page.locator('.lib-flap .lib-flap-board').count(), 0, 'book without picture in Proof must not show plain board');

    // In Mordant, a book with a cover picture still renders its photographic cover image (untouched by Proof's plate flag).
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library/${shortDescWork.id}`, { waitUntil: 'load' });
    await page.waitForSelector(`.page.library .shelf #book-${shortDescWork.id}`);
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-img');
    assert.equal(await page.locator('.lib-flap .lib-flap-plate').count(), 0, 'Mordant photo cover in flap must stay photographic');

    // In Mordant, a book without a picture shows Mordant's painted cover canvas (and no duplicate #book- IDs).
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library/${noDescWork.id}`, { waitUntil: 'load' });
    await page.waitForSelector(`.page.library .shelf #book-${noDescWork.id}`);
    await page.waitForSelector('.lib-flap:not([hidden]) .m-shelf.cover-only .m-paint');
    assert.equal(await page.locator(`#book-${noDescWork.id}`).count(), 1, 'details cover must not duplicate #book- id');
    assert.equal(await page.locator('.lib-flap .lib-flap-board').count(), 0, 'book without picture in Mordant must not show plain board');

    // In Legenda, a book without a picture shows Legenda's dressed .st-book.face cover.
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=legenda&light=night#library/${noDescWork.id}`, { waitUntil: 'load' });
    await page.waitForSelector(`.page.library .shelf #book-${noDescWork.id}`);
    await page.waitForSelector('.lib-flap:not([hidden]) .stand.cover-only .st-book.face .lg-head');
    assert.equal(await page.locator(`#book-${noDescWork.id}`).count(), 1, 'Legenda details cover must not duplicate #book- id');
  });

  await runner.check('All aligns flush with chapter page numbers, wrapped facts/status never leave a trailing dot, and small windows never cover the chosen book', async () => {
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
      await page.waitForTimeout(80);
      const check = await page.evaluate(() => {
        const shelf = document.querySelector('.shelf')?.getBoundingClientRect();
        const flap = document.querySelector('.lib-flap')?.getBoundingClientRect();
        const book = document.querySelector('.shelf [aria-selected=true]')?.getBoundingClientRect();
        const allLink = document.querySelector('.lib-flap-chapters .lib-flap-more')?.getBoundingClientRect();
        const pg = document.querySelector('.lib-flap-chapters .lib-flap-ch-pg')?.getBoundingClientRect();
        const splitBits = [...document.querySelectorAll('.lib-flap-bit')].filter(el => el.getClientRects().length > 1).map(el => el.textContent);
        const badDots = [];
        for (const row of document.querySelectorAll('.lib-flap-facts, .lib-flap-status')) {
          const bits = [...row.querySelectorAll('.lib-flap-bit')];
          for (let i = 1; i < bits.length; i++) {
            const sep = bits[i].querySelector('.sep');
            if (!sep) continue;
            const sepHidden = getComputedStyle(sep).display === 'none';
            if (bits[i].offsetTop > bits[i - 1].offsetTop + 2 && !sepHidden) badDots.push('leading dot: ' + bits[i].textContent);
            if (Math.abs(bits[i].offsetTop - bits[i - 1].offsetTop) <= 2 && sepHidden) badDots.push('missing dot: ' + bits[i].textContent);
          }
          if (/·\s*$/.test(row.innerText.trim())) badDots.push('trailing dot: ' + row.innerText);
        }
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          flapOverflow: document.querySelector('.lib-flap').scrollWidth > document.querySelector('.lib-flap').clientWidth + 2,
          overlapBook: Boolean(book && flap && book.right > flap.left + 2 && book.bottom > flap.top + 2),
          sideBySide: Boolean(shelf && flap && flap.left >= shelf.right - 4),
          allAlignDiff: allLink && pg ? Math.abs(allLink.right - pg.right) : 0,
          splitBits,
          badDots,
        };
      });
      assert.equal(check.overflowX, false, `${theme} ${width}x${height}: page horizontal overflow`);
      assert.equal(check.flapOverflow, false, `${theme} ${width}x${height}: flap horizontal overflow`);
      assert.equal(check.overlapBook, false, `${theme} ${width}x${height}: flap covers chosen book`);
      assert.equal(check.sideBySide, true, `${theme} ${width}x${height}: flap sits beside shelf`);
      assert.ok(check.allAlignDiff <= 2, `${theme} ${width}x${height}: All stands ${check.allAlignDiff}px off page numbers`);
      assert.deepEqual(check.splitBits, [], `${theme} ${width}x${height}: status bit wrapped mid-phrase`);
      assert.deepEqual(check.badDots, [], `${theme} ${width}x${height}: stray dot on wrapped line: ${JSON.stringify(check.badDots)}`);
    }

    // Sweeping the flap width through every wrap boundary must never leave two adjacent items on one line without a dot.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#library/w-${WALDEN}`, { waitUntil: 'load' });
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-status');
    const sweepBad = await page.evaluate(async () => {
      const flap = document.querySelector('.lib-flap');
      const status = flap.querySelector('.lib-flap-status');
      const labels = ['16% read', 'Last read yesterday', '20 marks', '1 note'];
      status.replaceChildren(...labels.map((t, i) => {
        const bit = document.createElement('span');
        bit.className = 'lib-flap-bit';
        if (i) { const sep = document.createElement('span'); sep.className = 'sep'; sep.setAttribute('aria-hidden', 'true'); sep.textContent = '·'; bit.append(sep); }
        const s = document.createElement('span'); s.textContent = t; bit.append(s);
        return bit;
      }));
      const bad = [];
      for (let w = 200; w <= 460; w += 4) {
        flap.style.flex = `0 0 ${w}px`;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const bits = [...status.querySelectorAll('.lib-flap-bit')];
        for (let i = 1; i < bits.length; i++) {
          const sep = bits[i].querySelector('.sep');
          const hidden = getComputedStyle(sep).display === 'none';
          const sameLine = Math.abs(bits[i].offsetTop - bits[i - 1].offsetTop) <= 2;
          if (sameLine && hidden) bad.push(`w=${w}: missing dot before ${bits[i].textContent}`);
          if (!sameLine && !hidden) bad.push(`w=${w}: leading dot before ${bits[i].textContent}`);
        }
      }
      flap.style.flex = '';
      return bad;
    });
    assert.deepEqual(sweepBad, [], `status line lost or misplaced a dot at boundary width: ${JSON.stringify(sweepBad.slice(0, 5))}`);
  });

  await runner.check('no "null" or "undefined" in flap across all 11 themes for manuscript and bare book, close button clears one-line title, and Mordant cover title clears long author', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    const msId = await page.evaluate(() => ALEXANDRIA.manuscripts[0]?.id || null);
    assert.ok(msId, 'archive must have a manuscript');

    for (const theme of ALL_THEMES) {
      await page.evaluate((t) => window.AX.userSetTheme(t), theme);
      for (const targetId of [msId, noDescWork.id]) {
        await page.evaluate((id) => window.AX.go('#library/' + id), targetId);
        await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
        await page.waitForFunction(() => !!document.querySelector('.lib-flap .lib-flap-cover .stand.cover-only .st-book, .lib-flap .lib-flap-cover .m-shelf.cover-only .m-book, .lib-flap .lib-flap-cover img'));
        const text = await page.locator('.lib-flap').innerText();
        assert.ok(!/\b(?:null|undefined)\b/i.test(text), `${theme} (${targetId}) showed null/undefined in flap: ${JSON.stringify(text)}`);
      }
    }

    // × close button must never overlap a one-line title in Proof or Mordant.
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day']]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${light}#library/${noDescWork.id}`, { waitUntil: 'load' });
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      const overlap = await page.evaluate(() => {
        const title = document.querySelector('.lib-flap-title');
        title.textContent = 'Orchard of Bridge 19';
        const r = document.createRange();
        r.selectNodeContents(title);
        const tr = r.getBoundingClientRect();
        const cr = document.querySelector('.lib-flap-close').getBoundingClientRect();
        return { titleRight: tr.right, closeLeft: cr.left, titleTop: tr.top, closeBottom: cr.bottom, overlaps: tr.right > cr.left - 1 && tr.top < cr.bottom };
      });
      assert.equal(overlap.overlaps, false, `${theme}: close × overlaps one-line title: ${JSON.stringify(overlap)}`);
    }

    // Mordant small cover in flap: very long title must never overlap a long author's first line.
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf [role=option]');
    await page.evaluate((id) => {
      const w = ALEXANDRIA.get(id);
      w.title = 'A Remarkably Long and Comprehensive Treatise on Maritime Navigation, Coastal Soundings, Tides, Lighthouses, and Winter Fog in the Northern Archipelagos';
      w.short = '';
      w.author = 'Bartholomew Cornelius Featherstonehaugh-Montgomery';
    }, noDescWork.id);
    await page.evaluate((id) => window.AX.go('#library/' + id), noDescWork.id);
    await page.waitForSelector('.lib-flap .m-shelf.cover-only .m-title');
    await page.waitForSelector('.lib-flap .m-shelf.cover-only .m-author');
    const coverCheck = await page.evaluate(() => {
      const t = document.querySelector('.lib-flap .m-shelf.cover-only .m-title').getBoundingClientRect();
      const a = document.querySelector('.lib-flap .m-shelf.cover-only .m-author').getBoundingClientRect();
      return { titleBottom: t.bottom, authorTop: a.top, overlaps: t.bottom > a.top + 1 };
    });
    assert.equal(coverCheck.overlaps, false, `Mordant small flap cover title overlaps author: ${JSON.stringify(coverCheck)}`);
  });

  await runner.check('still hand second press opens shown book after 0.2s, 0.6s, 2s and 5s on first, middle and last book across By shelf, Author and Title', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const cases = [
      ['room', 'first', 200],
      ['room', 'middle', 600],
      ['room', 'last', 2000],
      ['author', 'first', 600],
      ['author', 'middle', 2000],
      ['author', 'last', 5000],
      ['title', 'first', 200],
      ['title', 'middle', 600],
      ['title', 'last', 2000],
    ];
    for (let ci = 0; ci < cases.length; ci++) {
      const [orderKey, pos, delayMs] = cases[ci];
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&c=${ci}#library`, { waitUntil: 'load' });
      await page.waitForSelector('.page.library .shelf [role=option]');
      await page.evaluate(async (k) => {
        window.__oldShelf = document.querySelector('.page.library .shelf');
        const { store } = await import('/ui/js/store.js');
        const { redraw } = await import('/ui/js/router.js');
        store.set('libSort', k);
        redraw({ keepScroll: false });
      }, orderKey);
      await page.waitForFunction(() => {
        const s = document.querySelector('.page.library .shelf');
        return Boolean(s && s !== window.__oldShelf && s.querySelector('[role=option]'));
      });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      assert.equal(await page.locator('.lib-flap[hidden]').count(), 1, `${orderKey}/${pos}: starts with flap closed`);
      const target = await page.evaluate((p) => {
        const shelf = document.querySelector('.shelf');
        const sr = shelf.getBoundingClientRect();
        const opts = [...shelf.querySelectorAll('[role=option]')].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 12 && r.height > 20 && r.top >= sr.top - 2 && r.bottom <= sr.bottom + 2 && !el.id.startsWith('book-ms-');
        });
        const rows = [];
        for (const el of opts) {
          const r = el.getBoundingClientRect();
          let row = rows.find(x => Math.abs(x.top - r.top) < 30);
          if (!row) { row = { top: r.top, els: [] }; rows.push(row); }
          row.els.push({ id: el.id.slice(5), r });
        }
        for (const row of rows) row.els.sort((a, b) => a.r.left - b.r.left);
        const pickedRow = rows.find(r => r.els.length >= 3) || rows[0];
        const idx = p === 'first' ? 0 : p === 'last' ? pickedRow.els.length - 1 : Math.floor(pickedRow.els.length / 2);
        const chosen = pickedRow.els[idx];
        return { id: chosen.id, r: { left: chosen.r.left, top: chosen.r.top, width: chosen.r.width, height: chosen.r.height }, x: chosen.r.left + chosen.r.width / 2, y: chosen.r.top + chosen.r.height / 2 };
      }, pos);
      assert.ok(target?.id, `${orderKey}/${pos}: found target book`);

      // When delayMs >= 500 on a right-edge book, the flap slides over it; pick a point inside the book's rect
      // that will not land on a flap link/button (which keep their own press after 500 ms, verified in the next check).
      if (delayMs >= 500 && pos === 'last') {
        await page.locator(`#book-${target.id}`).click();
        await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
        const safe = await page.evaluate((r) => {
          for (const yf of [0.5, 0.25, 0.75, 0.1, 0.9, 0.04, 0.96]) {
            for (const xf of [0.5, 0.2, 0.8, 0.08, 0.92]) {
              const x = r.left + r.width * xf, y = r.top + r.height * yf;
              const el = document.elementFromPoint(x, y);
              if (el && !el.closest('.lib-flap button, .lib-flap a, .lib-flap input, .lib-flap [role="button"]')) return { x, y };
            }
          }
          return null;
        }, target.r);
        if (safe) { target.x = safe.x; target.y = safe.y; }
        await page.locator('.lib-flap-close').click();
        await page.waitForFunction(() => Boolean(document.querySelector('.lib-flap')?.hidden));
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      }

      // Press 1: shows details flap for target without leaving Library.
      await page.mouse.click(target.x, target.y);
      await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      assert.ok((await page.evaluate(() => location.hash)).startsWith('#library'), `${orderKey}/${pos}: first press stayed in Library`);

      // Wait with a still hand (no mouse movement), then press 2 at the exact same spot.
      await page.waitForTimeout(delayMs);
      const under = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}` : 'none';
      }, target);
      await page.mouse.click(target.x, target.y);
      try {
        await page.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 8000 });
      } catch (err) {
        const hash = await page.evaluate(() => location.hash);
        throw new Error(`${orderKey}/${pos} (${delayMs}ms) under=${under} hash=${hash}: ${err.message}`);
      }
      const openedWork = await page.evaluate(() => {
        const arg = location.hash.replace(/^#reader\//, '').split('?')[0];
        const obj = ALEXANDRIA.get(arg);
        return obj?.workId || obj?.id || arg;
      });
      assert.equal(openedWork, target.id, `${orderKey}/${pos} (${delayMs}ms): still-hand second press opened ${openedWork} instead of ${target.id}`);
    }
  });

  await runner.check('By shelf follows the book to its new shelf when returning via Back', async () => {
    const p2 = await ctx.newPage();
    p2.on('pageerror', e => errors.push('byshelf-back: ' + e.message));
    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const expanded = corpus + `;(() => { const A = ALEXANDRIA, one = A.works.find(w => w.id === 'w-${WALDEN}') || A.works[0], get = A.get;
      const more = Array.from({ length: 180 }, (_, i) => ({ ...one, id: 'extra-' + i, title: 'Archive Volume ' + i, short: '', author: 'Author ' + (i % 20), authorSort: 'Author ' + (i % 20), year: 1800 + i, progress: 0, status: 'unread', lastOpened: null, timesRead: 0, acquired: '2025-01-01' }));
      A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
    await p2.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: expanded }));
    await p2.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load' });
    await p2.waitForSelector('.page.library .shelf [role=option]');
    await p2.locator('.shelf').focus();
    await p2.keyboard.press('End');
    await p2.waitForFunction(() => document.querySelector('.shelf').scrollTop > 200);
    const farId = await p2.evaluate(() => document.querySelector('.shelf [data-cursor=true]')?.id?.slice(5));
    assert.ok(farId, `expected a far-down book, got ${farId}`);
    await p2.keyboard.press('Enter');
    await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open');
    await p2.locator('.lib-flap-open').click();
    await p2.waitForFunction(() => location.hash.startsWith('#reader/'));
    // Simulate reading progress moving this book to the Reading shelf at the top.
    await p2.evaluate((id) => { const w = ALEXANDRIA.get(id); if (w) { w.progress = 0.25; w.status = 'reading'; } }, farId);
    await p2.goBack();
    await p2.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
    await p2.waitForFunction((id) => {
      const shelf = document.querySelector('.shelf'), el = document.getElementById('book-' + id);
      if (!shelf || !el) return false;
      const sr = shelf.getBoundingClientRect(), br = el.getBoundingClientRect();
      return br.top >= sr.top - 2 && br.bottom <= sr.bottom + 2;
    }, farId, { timeout: 6000 });
    await p2.close();
  });

  await runner.check('still-hand second press opens the shown book even over a flap link, and moving away ends that so the link works', async () => {
    const p3 = await ctx.newPage();
    await p3.setViewportSize({ width: 1920, height: 1080 });
    p3.on('pageerror', e => errors.push('flap-still: ' + e.message));
    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const hundred = corpus + `;(() => { const A = ALEXANDRIA, one = A.works.find(w => w.id === 'w-${WALDEN}') || A.works[0], get = A.get;
      const more = Array.from({ length: 95 }, (_, i) => ({ ...one, id: 'h-' + i, title: 'Harbour Soundings Volume ' + i, short: '', author: 'Author ' + (i % 18), authorSort: 'Author ' + (i % 18), year: 1850 + i, progress: i < 8 ? 0.25 : 0, status: i < 8 ? 'reading' : 'unread', lastOpened: i < 8 ? '2026-01-01T00:00:00Z' : null, timesRead: 0, acquired: '2025-01-01' }));
      A.works.push(...more); A.get = (id) => more.find((w) => w.id === id) || get(id); })();`;
    await p3.route('**/api/corpus.js*', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: hundred }));

    // Discover where the flap's title link (.lib-flap-name) lands at 1920x1080 in Proof, then find a right-hand book at that spot.
    await p3.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&s=0#library`, { waitUntil: 'load' });
    await p3.waitForSelector('.page.library .shelf [role=option]');
    await p3.locator('.page.library .shelf [role=option]').last().click();
    await p3.waitForSelector('.lib-flap:not([hidden]) .lib-flap-name');
    const titleBox = await p3.locator('.lib-flap .lib-flap-name').boundingBox();
    assert.ok(titleBox && titleBox.width > 10, 'flap title link must be visible');

    // Reload fresh so flap is closed, and find the point inside a right-hand book that aligns with the flap's title link.
    await p3.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&s=1#library`, { waitUntil: 'load' });
    await p3.waitForSelector('.page.library .shelf [role=option]');
    await p3.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const spot = await p3.evaluate((tb) => {
      for (let x = tb.x + 6; x <= tb.x + tb.width - 6; x += 14) {
        for (const y of [tb.y + 8, tb.y + tb.height * 0.5, tb.y + tb.height - 8]) {
          const opt = document.elementFromPoint(x, y)?.closest?.('.shelf [role=option]');
          if (opt && !opt.id.startsWith('book-ms-')) return { id: opt.id.slice(5), x, y };
        }
      }
      return null;
    }, titleBox);
    assert.ok(spot?.id, `expected a right-hand book behind the flap title area (${JSON.stringify(titleBox)})`);

    // 1. Wait 1.2s with still pointer (even over where the flap's title link slid in) -> still opens the shown book.
    await p3.mouse.move(spot.x, spot.y);
    await p3.mouse.click(spot.x, spot.y);
    await p3.waitForSelector('.lib-flap:not([hidden]) .lib-flap-name');
    await p3.waitForTimeout(1200);
    await p3.mouse.click(spot.x + 3, spot.y - 2);
    try {
      await p3.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 8000 });
    } catch (err) {
      throw new Error(`1.2s still press expected #reader/, got ${await p3.evaluate(() => location.hash)}: ${err.message}`);
    }

    // 2. Moving the pointer away ends the still-press hold, so returning onto the flap title link opens About.
    await p3.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&s=2#library`, { waitUntil: 'load' });
    await p3.waitForSelector('.page.library .shelf [role=option]');
    await p3.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await p3.mouse.move(spot.x, spot.y);
    await p3.mouse.click(spot.x, spot.y);
    await p3.waitForSelector('.lib-flap:not([hidden]) .lib-flap-name');
    await p3.mouse.move(spot.x - 40, spot.y);
    await p3.mouse.move(spot.x, spot.y);
    const underAfterMove = await p3.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest?.('.lib-flap-name')), spot);
    assert.equal(underAfterMove, true, 'after moving away, flap title link must be directly under the pointer');
    await p3.mouse.click(spot.x, spot.y);
    try {
      await p3.waitForFunction((id) => location.hash === `#library/${id}/details`, spot.id, { timeout: 8000 });
    } catch (err) {
      throw new Error(`click after move expected #library/${spot.id}/details, got ${await p3.evaluate(() => location.hash)}: ${err.message}`);
    }
    await p3.waitForSelector('.page.book-sheet');

    // 3. Quick press within 150 ms at the exact same spot -> the book opens in Reader.
    await p3.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night&s=3#library`, { waitUntil: 'load' });
    await p3.waitForSelector('.page.library .shelf [role=option]');
    await p3.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await p3.mouse.click(spot.x, spot.y);
    await p3.waitForTimeout(150);
    await p3.mouse.click(spot.x, spot.y);
    try {
      await p3.waitForFunction(() => location.hash.startsWith('#reader/'), null, { timeout: 8000 });
    } catch (err) {
      throw new Error(`150ms press expected #reader/, got ${await p3.evaluate(() => location.hash)}: ${err.message}`);
    }
    await p3.close();
  });

  await runner.check('flap cover disconnects data-light observers, snaps Proof box to exact plate width, sizes Habitus titles cleanly, and first arrow key shows focus ring', async () => {
    const p4 = await ctx.newPage();
    p4.on('pageerror', e => errors.push(e.message));
    await p4.addInitScript(() => {
      const activeLightObservers = new Set();
      const origObs = MutationObserver.prototype.observe;
      const origDisc = MutationObserver.prototype.disconnect;
      MutationObserver.prototype.observe = function (target, opts) {
        if (target === document.documentElement && opts?.attributeFilter?.length === 1 && opts.attributeFilter[0] === 'data-light') {
          activeLightObservers.add(this);
        }
        return origObs.call(this, target, opts);
      };
      MutationObserver.prototype.disconnect = function () {
        activeLightObservers.delete(this);
        return origDisc.call(this);
      };
      window.__activeLightObservers = () => activeLightObservers.size;
    });

    // 1. Proof exact integer-dot cover box width (1920 & 1280) and data-light observer cleanup across book switches.
    for (const [w, h] of [[1920, 1080], [1280, 800]]) {
      await p4.setViewportSize({ width: w, height: h });
      await p4.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#library/${shortDescWork.id}`, { waitUntil: 'load' });
      await p4.waitForSelector('.lib-flap:not([hidden]) .lib-flap-plate');
      await p4.waitForTimeout(200);
      const pm = await p4.evaluate(() => {
        const box = document.querySelector('.lib-flap-cover')?.getBoundingClientRect();
        const plate = document.querySelector('.lib-flap-plate');
        const pr = plate?.getBoundingClientRect();
        return {
          boxW: box ? +box.width.toFixed(2) : 0,
          plateW: pr ? +pr.width.toFixed(2) : 0,
          dotX: plate && pr ? +(pr.width / plate.width).toFixed(4) : 0,
          obs: window.__activeLightObservers(),
        };
      });
      assert.ok(Math.abs(pm.boxW - pm.plateW) < 0.2, `Proof ${w}x${h} box must match plate width: ${JSON.stringify(pm)}`);
      assert.ok(Math.abs(pm.dotX - Math.round(pm.dotX)) < 0.01, `Proof ${w}x${h} plate must not stretch dots: ${JSON.stringify(pm)}`);
      assert.ok(pm.obs <= 1, `Proof ${w}x${h} should keep at most 1 cover light observer: ${pm.obs}`);
    }
    await p4.setViewportSize({ width: 1920, height: 1080 });
    for (const id of [noDescWork.id, descWork.id, `w-${WALDEN}`, shortDescWork.id]) {
      await p4.locator(`#book-${id}`).click();
      await p4.waitForTimeout(120);
    }
    const obsAfterSwitches = await p4.evaluate(() => window.__activeLightObservers());
    assert.ok(obsAfterSwitches <= 1, `switching books must disconnect old cover observers, got ${obsAfterSwitches}`);
    await p4.locator('.lib-flap-close').click();
    await p4.waitForFunction(() => document.querySelector('.lib-flap')?.hidden === true);
    const obsAfterClose = await p4.evaluate(() => window.__activeLightObservers());
    assert.equal(obsAfterClose, 0, `closing flap must disconnect cover observer, got ${obsAfterClose}`);

    // 2. Habitus flap title sizing: short stays large, 143-char longest stays small (Read stays high), medium word never splits.
    const LONG143 = 'The Ingenious Gentleman Don Quixote of La Mancha, Containing All His Extraordinary Adventures, Discourses, and Travels Across the Broad Plains';
    for (const [w, h] of [[1920, 1080], [1280, 800]]) {
      await p4.setViewportSize({ width: w, height: h });
      await p4.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=habitus&light=day#library/${noDescWork.id}`, { waitUntil: 'load' });
      await p4.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      const measureTitle = async (text) => {
        await p4.evaluate(async ([id, otherId, t]) => {
          const { A } = await import('/ui/js/archive.js');
          A.get(id).title = t;
          window.AX.go(`#library/${otherId}`);
          await new Promise(r => setTimeout(r, 60));
          window.AX.go(`#library/${id}`);
        }, [noDescWork.id, descWork.id, text]);
        await p4.waitForFunction((t) => (document.querySelector('.lib-flap-title')?.textContent || '').trim() === t, text, { timeout: 6000 });
        await p4.waitForTimeout(150);
        return p4.evaluate(() => {
          const h2 = document.querySelector('.lib-flap-title');
          const link = h2.querySelector('a') || h2;
          const cs = getComputedStyle(h2);
          const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
          const readTop = Math.round(document.querySelector('.lib-flap-open')?.getBoundingClientRect().top || 0);
          let brokeWord = '';
          const rg = document.createRange();
          const tn = link.firstChild;
          if (tn && tn.nodeType === 3) {
            for (const m of tn.data.matchAll(/[^\s-]+/g)) {
              rg.setStart(tn, m.index);
              rg.setEnd(tn, m.index + m[0].length);
              const rects = [...rg.getClientRects()].filter(q => q.width > 0.5);
              if (rects.length > 1 && Math.abs(rects.at(-1).top - rects[0].top) > lh * 0.45) brokeWord = m[0];
            }
          }
          return { fs: +parseFloat(cs.fontSize).toFixed(1), readTop, brokeWord };
        });
      };
      const emma = await measureTitle('Emma');
      const frank = await measureTitle('Frankenstein');
      const hyphen = await measureTitle('The Counter-Revolution');
      const long = await measureTitle(LONG143);
      assert.ok(emma.fs >= (w === 1920 ? 38 : 34), `Habitus ${w} short title must stay large: ${JSON.stringify(emma)}`);
      assert.equal(frank.brokeWord, '', `Habitus ${w} single word must not break mid-word: ${JSON.stringify(frank)}`);
      assert.ok(hyphen.fs >= emma.fs * .8 && !hyphen.brokeWord, `Habitus ${w}: a title with a hyphen stays large, on two lines or three: ${JSON.stringify({ hyphen, emma })}`);
      assert.ok(long.fs <= (w === 1920 ? 22 : 18) && long.readTop < (w === 1920 ? 480 : 420), `Habitus ${w} 143-char title must stay compact: ${JSON.stringify(long)}`);
      assert.equal(long.brokeWord, '', `Habitus ${w} 143-char title must not break mid-word: ${JSON.stringify(long)}`);
    }

    // 3. Arriving in Library shows no focus ring before a key, and shows the ring on the very first arrow press.
    await p4.setViewportSize({ width: 1920, height: 1080 });
    for (const [theme, light] of [['mordant', 'day'], ['proof', 'night'], ['habitus', 'day']]) {
      await p4.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=${theme}&light=${light}#library`, { waitUntil: 'load' });
      await p4.waitForSelector('.page.library .shelf [role=option]');
      await p4.waitForTimeout(150);
      const before = await p4.evaluate(() => {
        const shelf = document.querySelector('.page.library .shelf');
        const cur = shelf?.querySelector('[role=option][data-cursor=true]');
        return { fv: Boolean(shelf?.matches(':focus-visible')), outline: cur ? getComputedStyle(cur).outlineStyle : '' };
      });
      assert.equal(before.fv, false, `${theme}: shelf must not show focus ring before key press`);
      assert.equal(before.outline, 'none', `${theme}: book must not have focus ring before key press`);
      await p4.keyboard.press('ArrowRight');
      await p4.waitForTimeout(100);
      const after = await p4.evaluate(() => {
        const shelf = document.querySelector('.page.library .shelf');
        const cur = shelf?.querySelector('[role=option][data-cursor=true]');
        return {
          active: document.activeElement === shelf,
          fv: Boolean(shelf?.matches(':focus-visible')),
          outline: cur ? getComputedStyle(cur).outlineStyle : '',
        };
      });
      assert.deepEqual(after, { active: true, fv: true, outline: 'solid' }, `${theme}: first arrow press must focus shelf and show ring at once`);
      const button = p4.locator('.lib-flap-open').first(); if (await button.isVisible()) { await button.focus(); await p4.keyboard.press('ArrowRight'); await p4.waitForTimeout(150); assert.equal(await p4.evaluate(() => document.activeElement?.matches('.page.library .shelf')), false, `${theme}: an arrow pressed on Read does not take the keyboard to the shelf`); }
    }
    await p4.close();
  });

  await runner.check('low windows (700×500, 600×480) keep the chosen book visible beside its panel side by side', async () => {
    for (const [w, h] of [[700, 500], [600, 480]]) {
      const c = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
      await authenticateContext(c, srv);
      const pl = await c.newPage();
      pl.on('pageerror', e => errors.push(`low-${w}x${h}: ` + e.message));
      await pl.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { waitUntil: 'load' });
      await pl.waitForSelector('.page.library .shelf [role=option]');
      await pl.locator('.page.library .shelf [role=option]').first().click();
      await pl.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
      await pl.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const box = await pl.evaluate(() => {
        const pane = document.querySelector('.lib-shelf-pane').getBoundingClientRect();
        const shelf = document.querySelector('.shelf').getBoundingClientRect();
        const flap = document.querySelector('.lib-flap').getBoundingClientRect();
        const sel = document.querySelector('.shelf [aria-selected=true]')?.getBoundingClientRect();
        const title = document.querySelector('.lib-flap .lib-title')?.getBoundingClientRect();
        return {
          sideBySide: flap.left >= pane.right - 2,
          bookHeight: sel ? Math.round(sel.height) : 0,
          bookVisible: Boolean(sel && sel.height >= 60 && sel.top >= shelf.top - 4 && sel.bottom <= shelf.bottom + 4 && sel.right <= flap.left + 2),
          titleOk: Boolean(title && title.width > 40 && title.right <= flap.right + 2),
        };
      });
      assert.equal(box.sideBySide, true, `${w}×${h}: flap should stand beside the shelf: ${JSON.stringify(box)}`);
      assert.equal(box.bookVisible, true, `${w}×${h}: chosen book must be clearly visible beside its panel: ${JSON.stringify(box)}`);
      assert.equal(box.titleOk, true, `${w}×${h}: flap title must fit cleanly: ${JSON.stringify(box)}`);
      await c.close();
    }
  });

  await runner.check('activating Still reading by keyboard moves focus to the Continue button that takes its place', async () => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(c, srv);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push('still-reading: ' + e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load' });
    await p.waitForSelector('.page.library .shelf [role=option]');
    await p.evaluate(async (id) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.' + id, { book: 1 });
      store.set('said.' + id, { status: 'read', fromLastLine: true, at: 1 });
    }, 'w-' + WALDEN);
    await p.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#library/w-${WALDEN}`, { waitUntil: 'load' });
    await p.waitForSelector('.lib-flap button.still-reading');
    await p.locator('.lib-flap button.still-reading').focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.querySelectorAll('.lib-flap button.still-reading').length === 0);
    const active = await p.evaluate(() => ({
      tag: document.activeElement?.tagName,
      isOpenBtn: Boolean(document.activeElement?.matches('.lib-flap .lib-flap-open')),
      text: document.activeElement?.textContent?.trim() || '',
    }));
    assert.equal(active.isOpenBtn, true, `expected focus on replacement Continue button, got ${JSON.stringify(active)}`);
    await c.close();
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
